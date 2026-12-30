import { and, eq, isNull, lte } from 'drizzle-orm';
import type { MediaGenerateJobName } from '../contracts/jobs.ts';
import type { Database } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import { jobs } from '../db/schema/jobs.ts';
import type { GatewaySubmissionKey } from '../services/model-gateway.ts';

export const MAX_RECEIPT_RECOVERIES = 3;
export type SubmissionCheckpoint = GatewaySubmissionKey & { attemptNo: number; accountId?: string; recoveries?: number };

function readSubmissionCheckpoint(row: typeof jobs.$inferSelect): SubmissionCheckpoint | undefined {
  const saved = row.inputPayload?.__velaSubmission as Partial<SubmissionCheckpoint> | undefined;
  if (!saved || typeof saved.idempotencyKey !== 'string' || !saved.idempotencyKey
    || saved.idempotencyKey !== row.inputPayload.__submitIdempotencyKey
    || typeof saved.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(saved.fingerprint)
    || typeof saved.binding !== 'string' || !/^[a-f0-9]{64}$/.test(saved.binding)
    || (saved.operation !== 'videos.tasks' && saved.operation !== 'images.generations' && saved.operation !== 'images.edits')
    || (saved.recoveries !== undefined && (!Number.isSafeInteger(saved.recoveries) || saved.recoveries < 0))
    || typeof saved.attemptNo !== 'number' || !Number.isSafeInteger(saved.attemptNo) || saved.attemptNo < 1) return;
  return saved as SubmissionCheckpoint;
}

interface SubmissionLease {
  db: Database;
  jobId: string;
  workspaceId: string;
  claimToken: string;
}

/** Only called for a running or cancelling job without a remote ID. */
export async function claimInterruptedSubmission(
  params: SubmissionLease & {
    workerId: string;
    name: MediaGenerateJobName;
    staleClaimTimeoutMs: number;
    canDeferPollWakeup?: boolean;
  },
  snapshot: typeof jobs.$inferSelect,
  now: Date,
  stale: boolean,
) {
  const { db, jobId, workspaceId, claimToken, workerId, name, staleClaimTimeoutMs } = params;
  // BullMQ may redeliver before the database lease expires. Keep that wakeup
  // without taking the lease or changing the original submission timestamp.
  const checkpoint = name === 'generate_media'
    && (snapshot.stage === 'submitting' || snapshot.state === 'cancelling')
    ? readSubmissionCheckpoint(snapshot) : undefined;
  if (checkpoint && params.canDeferPollWakeup && snapshot.claimToken && snapshot.updatedAt instanceof Date
    && !stale) {
    return { kind: 'submission_leased', delayMs: Math.max(10, snapshot.updatedAt.getTime() + staleClaimTimeoutMs - now.getTime()) } as const;
  }

  if (!stale) return;
  // Acquire the stale lease before looking up the receipt. A second interruption
  // leaves the same checkpoint eligible for another GET, never another POST.
  if (checkpoint && snapshot.state === 'running') {
    // Advance the recovery budget with the lease, before the next receipt write can fail.
    const recovering = { ...checkpoint, recoveries: (checkpoint.recoveries ?? 0) + 1 };
    const [claimed] = await db.update(jobs)
      .set(asUpdate(jobs, {
        workerId, claimToken, updatedAt: now,
        inputPayload: { ...snapshot.inputPayload, __velaSubmission: recovering },
      }))
      .where(and(
        eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId), eq(jobs.state, 'running'),
        eq(jobs.claimToken, snapshot.claimToken!), isNull(jobs.remoteId), eq(jobs.updatedAt, snapshot.updatedAt),
      ))
      .returning();
    return claimed ? { kind: 'claimed', row: claimed, recovering } as const : { kind: 'skipped' } as const;
  }
  const unknownMsg =
    'Worker interrupted before upstream task confirmation; check workspace assets before retrying';
  const failedUnknown = await db
    .update(jobs)
    .set(
      asUpdate(jobs, {
        state: 'failed',
        stage: 'failed',
        failureStage: 'generate',
        remoteTerminal: false,
        savePending: false,
        errorCode: 'request_state_unknown',
        errorMessage: unknownMsg,
        workerId: null,
        claimToken: null,
        terminalAt: now,
        updatedAt: now,
      }),
    )
    .where(
      and(
        eq(jobs.id, jobId),
        eq(jobs.workspaceId, workspaceId),
        eq(jobs.state, snapshot.state),
        eq(jobs.claimToken, snapshot.claimToken!),
        isNull(jobs.remoteId),
        // SQL now() on cancellation can retain microseconds lost in JS Date.
        snapshot.state === 'cancelling'
          ? lte(jobs.updatedAt, new Date(now.getTime() - staleClaimTimeoutMs))
          : eq(jobs.updatedAt, snapshot.updatedAt),
      ),
    )
    .returning();
  if (failedUnknown.length > 0) {
    return { kind: 'crashed_pre_submit', row: snapshot, message: unknownMsg } as const;
  }
}

export async function saveSubmissionCheckpoint(
  { db, jobId, workspaceId, claimToken }: SubmissionLease,
  rawInputRecord: Record<string, unknown>,
  activeSubmitIdempotencyKey: string,
  checkpoint: SubmissionCheckpoint,
) {
  const [saved] = await db.update(jobs)
    .set(asUpdate(jobs, {
      stage: 'submitting',
      inputPayload: {
        ...rawInputRecord,
        __submitIdempotencyKey: activeSubmitIdempotencyKey,
        __velaSubmission: checkpoint,
      },
      updatedAt: new Date(),
    }))
    .where(and(
      eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId), eq(jobs.claimToken, claimToken),
      eq(jobs.state, 'running'), isNull(jobs.remoteId),
    ))
    .returning({ id: jobs.id });
  if (!saved) throw new Error('CLAIM_TOKEN_LOST');
}
