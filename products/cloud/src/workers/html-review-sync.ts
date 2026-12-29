import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import { htmlReviewCards as cards, htmlReviewReceipts as receipts } from '../db/schema/html-review.ts';
import type { AppConfig } from '../infra/config.ts';
import type { Logger } from '../infra/logger.ts';
import { createPgHtmlCommunityStore } from '../services/html-community/pg-store.ts';
import { createCardSender, reviewSettings, type CreateReviewerPreviewUrl } from '../services/html-community/review-card.ts';
import { startDeliveryLoop, retryDelay } from './delivery-loop.ts';

export async function syncNextReview(db: Database, send: ReturnType<typeof createCardSender>, logger: Logger) {
  // Reclaim interrupted sends with their original UUID and a conservative uncertainty window.
  const [job] = await db.update(cards).set(asUpdate(cards, {
    status: 'sending', lease: sql`gen_random_uuid()`, attempts: sql`attempts + 1`,
    uncertainSince: sql`CASE WHEN status = 'sending' AND message_id IS NULL
      THEN coalesce(uncertain_since, next_attempt_at - interval '2 minutes') ELSE uncertain_since END`,
    nextAttemptAt: sql`now() + interval '2 minutes'`,
  })).where(eq(cards.id, sql`(
    SELECT id FROM html_review_cards WHERE status IN ('ready', 'sending', 'screening')
      AND next_attempt_at <= now() ORDER BY next_attempt_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
  )`)).returning();
  if (!job) return false;
  const fence = and(eq(cards.id, job.id), eq(cards.status, 'sending'), eq(cards.lease, job.lease));
  // Do not repeat an ambiguous create outside the provider's UUID deduplication window.
  if (job.uncertainSince && Date.now() - job.uncertainSince.getTime() >= 40 * 60_000) {
    await db.update(cards).set(asUpdate(cards, { status: 'unknown' })).where(fence);
    logger.error('HTML review message needs reconciliation', { id: job.id });
    return true;
  }
  const item = job.result ? null : await createPgHtmlCommunityStore(db).getSubmission(job.submissionId);
  const result = await send(job, item);
  if (result.status !== 'retry') {
    await db.update(cards).set(asUpdate(cards, {
      status: result.status, messageId: result.messageId ?? job.messageId, uncertainSince: null,
    })).where(fence);
  } else {
    const status = job.attempts < 5 ? 'ready' : 'failed';
    await db.update(cards).set(asUpdate(cards, {
      status, nextAttemptAt: retryDelay(job.attempts),
      uncertainSince: job.uncertainSince ?? (result.ambiguous ? sql`next_attempt_at - interval '2 minutes'` : null),
    })).where(fence);
    logger.warn('HTML review delivery deferred', { id: job.id, status, attempt: job.attempts });
  }
  return true;
}

export function startReviewSync(config: AppConfig, db: Database, logger: Logger, preview?: CreateReviewerPreviewUrl) {
  const settings = reviewSettings(config);
  if (!config.HTML_COMMUNITY_ENABLED || !settings) return;
  if (!preview) {
    logger.warn('HTML review delivery requires a reviewer preview provider');
    return;
  }
  const send = createCardSender(settings, preview);
  let cleanupAt = 0;
  return startDeliveryLoop(async () => {
    if (Date.now() >= cleanupAt) {
      await db.delete(receipts).where(sql`received_at < now() - interval '1 day'`);
      cleanupAt = Date.now() + 3600_000;
    }
    return syncNextReview(db, send, logger);
  }, () => logger.error('HTML review delivery operation failed'));
}
