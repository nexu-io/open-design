import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.ts';
import { asInsert, asUpdate } from '../../db/helpers.ts';
import { htmlReviewCards as cards, htmlReviewReceipts as receipts } from '../../db/schema/html-review.ts';
import { createPgHtmlCommunityStore, createTransactionalHtmlCommunityStore } from './pg-store.ts';
import { snapshotTarget } from './policy.ts';
import { isPendingTarget, type ReviewAction, type ReviewResult, type ReviewTarget } from './review-card.ts';
import type { HtmlCommunityService } from './service.ts';

export async function retryReviewCard(db: Database, target: ReviewTarget) {
  const result = await db.update(cards).set(asUpdate(cards, {
    status: 'ready', attempts: 0, nextAttemptAt: sql`now()`,
  })).where(and(eq(cards.submissionId, target.submissionId), eq(cards.version, target.version),
    inArray(cards.status, ['ready', 'failed'])));
  if (result.rowCount) return true;
  // Only an explicit CMS request can pick up a submission saved while delivery was disabled.
  const item = await createPgHtmlCommunityStore(db).getSubmission(target.submissionId);
  if (!isPendingTarget(item, target) || !item.snapshotRevision || !item.entryPath || !item.preflight?.fileCount) return false;
  const inserted = await db.insert(cards).values(asInsert(cards, target))
    .onConflictDoNothing({ target: [cards.submissionId, cards.version] });
  return Boolean(inserted.rowCount);
}

export async function applyReviewAction(db: Database, service: HtmlCommunityService, input: ReviewAction) {
  const outcome = await db.transaction(async tx => {
    await tx.execute(sql`SET LOCAL statement_timeout = '1200ms'`);
    const [row] = await tx.select().from(cards).where(and(
      eq(cards.submissionId, input.submissionId), eq(cards.version, input.version), eq(cards.messageId, input.messageId),
    )).for('update');
    if (!row) return { status: 'invalid' } as const;
    // A delayed click from the pending card must not override a concurrent approval.
    const approvedTakedown = row.result?.decision === 'approved' && input.fromApproved && input.decision === 'taken_down';
    if (row.result && !approvedTakedown) return { status: row.result.decision === 'expired' ? 'expired' : 'processed' } as const;
    if (!row.result && (input.fromApproved || row.status !== 'sent')) return { status: 'invalid' } as const;

    const [receipt] = await tx.insert(receipts).values({ eventId: input.eventId, nonce: input.nonce })
      .onConflictDoNothing().returning();
    if (!receipt) return { status: 'replay' } as const;
    const store = createTransactionalHtmlCommunityStore(tx);
    const approvedSnapshot = row.result?.approvedSnapshot;
    const updated = input.decision === 'refresh' || (approvedTakedown && !approvedSnapshot) ? null
      : await service.moderateReviewCard(store, { ...input, decision: input.decision, approvedSnapshot });
    const refresh = input.decision === 'refresh' && isPendingTarget(await store.getSubmission(input.submissionId), input);
    // A job with an existing message and no decision refreshes the original pending card.
    const result: ReviewResult | null = refresh ? null : {
      decision: updated && input.decision !== 'refresh' ? input.decision : 'expired',
      actorId: input.actorId, at: updated?.updatedAt ?? Date.now(),
      ...(updated?.snapshotRevision && updated.entryPath && input.decision === 'approved' && {
        approvedSnapshot: { revision: updated.snapshotRevision, entryPath: updated.entryPath, target: snapshotTarget(updated) },
      }),
      ...(updated && { work: { title: updated.title, authorName: updated.authorName, category: updated.category } }),
    };
    await tx.update(cards).set(asUpdate(cards, {
      status: 'ready', attempts: 0, nextAttemptAt: sql`now()`, result,
    })).where(eq(cards.id, row.id));
    return { status: refresh ? 'refresh' : updated ? 'accepted' : 'expired', updated } as const;
  });
  if (outcome.updated) service.afterModeration(outcome.updated);
  return outcome.status;
}
