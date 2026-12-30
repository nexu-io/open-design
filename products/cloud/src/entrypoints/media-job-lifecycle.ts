import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { isUuid, validateStableRequestId } from '../../shared/project-validation.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import { readRetrySaveRequestId } from '../contracts/jobs.ts';
import type { Database } from '../db/client.ts';
import { asInsert, asUpdate } from '../db/helpers.ts';
import { jobs } from '../db/schema/jobs.ts';
import type { QueueService } from '../infra/queues.ts';
import { cancelChannel, jobChannel } from '../infra/redis.ts';
import { findWorkspaceMediaRequest } from '../services/media-job-lookup.ts';
import { emitUnclaimedMediaJobTelemetry } from '../services/media-job-telemetry.ts';
import { settleLibraryQuotaReservation } from '../services/library-quota-ledger.ts';
import { hasSettledAudioOutcome, serializeJob } from './media-job-response.ts';

export const MAX_ACTIVE_MEDIA_GENERATIONS = 100;
const ACTIVE_MEDIA_JOB_STATES = ['queued', 'running', 'cancelling'] as const;

export function requireMediaRequestId(value: unknown): string {
  try {
    return validateStableRequestId(value);
  } catch {
    throw new CloudError('INVALID_ARGUMENT', 'Stable requestId required', { status: 400, applied: false });
  }
}

export interface MediaJobLifecycleDeps {
  readonly db: Database;
  readonly queues: Pick<QueueService, 'enqueueMediaGenerate'> & {
    readonly mediaGenerate?: {
      getJob?: (id: string) => Promise<{ remove?: () => Promise<unknown> } | null | undefined>;
    };
  };
  readonly eventBus: {
    publish: (channel: string, payload: unknown) => Promise<unknown>;
  };
  readonly cloudTracking?: CloudTrackingHandle;
  readonly libraryQuotaHardBlockEnabled?: boolean;
  readonly assertOAuthProjectAccess: (auth: AuthContext, projectId: string) => Promise<void>;
}

async function loadWorkspaceMediaJobOrThrow(
  deps: MediaJobLifecycleDeps,
  auth: AuthContext,
  jobId: string,
): Promise<typeof jobs.$inferSelect> {
  if (!isUuid(jobId)) {
    throw new CloudError('NOT_FOUND', `Media job '${jobId}' not found`, { status: 404, applied: false });
  }
  const [existing] = await deps.db
    .select()
    .from(jobs)
    .where(and(eq(jobs.workspaceId, auth.workspaceId), eq(jobs.id, jobId), eq(jobs.kind, 'media_generate')))
    .limit(1);
  if (!existing) {
    throw new CloudError('NOT_FOUND', `Media job '${jobId}' not found`, { status: 404, applied: false });
  }
  if (existing.projectId && auth.authMethod === 'oauth_bearer') {
    await deps.assertOAuthProjectAccess(auth, existing.projectId);
  }
  return existing;
}

function buildRecoveredAttemptPayload(rawPayload: unknown): Record<string, unknown> {
  const existingInput =
    rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
      ? (rawPayload as Record<string, unknown>)
      : {};
  const currentAttemptNo =
    typeof existingInput.attemptNo === 'number' && Number.isInteger(existingInput.attemptNo) && existingInput.attemptNo >= 1
      ? existingInput.attemptNo
      : 1;
  const nextPayload: Record<string, unknown> = {
    ...existingInput,
    attemptNo: currentAttemptNo + 1,
    __attemptQueuedAtMs: Date.now(),
    __pollAttempts: 0,
    __transientPollErrors: 0,
    __savePendingRetryCount: 0,
  };
  delete nextPayload.__savePendingRetryToken;
  return nextPayload;
}

export { findWorkspaceMediaRequest };

export async function admitWorkspaceMediaGeneration(params: {
  db: Database;
  workspaceId: string;
  jobId: string;
  projectId: string | null;
  requestId: string;
  requestHash: string;
  inputPayload: Record<string, unknown>;
  maxActiveGenerations?: number;
}): Promise<{
  replayedRow: typeof jobs.$inferSelect | null;
  insertedRow: typeof jobs.$inferSelect | null;
  activeCount: number;
}> {
  const { db, workspaceId, jobId, projectId, requestId, requestHash, inputPayload } = params;
  const maxActive = params.maxActiveGenerations ?? MAX_ACTIVE_MEDIA_GENERATIONS;
  const hasRealTx = typeof db.transaction === 'function';
  const runAdmissionTx = hasRealTx
    ? db.transaction.bind(db)
    : async <T>(fn: (tx: Database) => Promise<T>): Promise<T> => fn(db);

  return runAdmissionTx(async (tx) => {
    if (hasRealTx && typeof tx.execute === 'function') {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`media-generate:${workspaceId}`}, 0))`,
      );
    }

    if (hasRealTx) {
      const racedExisting = await findWorkspaceMediaRequest(tx, workspaceId, requestId);
      if (racedExisting) {
        if (racedExisting.requestHash && racedExisting.requestHash !== requestHash) {
          throw new CloudError(
            'REQUEST_ID_CONFLICT',
            'requestId was already used for a different generation request',
            { status: 409, applied: false },
          );
        }
        return { replayedRow: racedExisting, insertedRow: null, activeCount: 0 };
      }
    }

    const activeRows = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(
        and(
          eq(jobs.workspaceId, workspaceId),
          eq(jobs.kind, 'media_generate'),
          inArray(jobs.state, [...ACTIVE_MEDIA_JOB_STATES]),
        ),
      );
    if (activeRows.length >= maxActive) {
      return { replayedRow: null, insertedRow: null, activeCount: activeRows.length };
    }

    const [created] = await tx
      .insert(jobs)
      .values(
        asInsert(jobs, {
          id: jobId,
          workspaceId,
          projectId,
          kind: 'media_generate',
          state: 'queued',
          stage: 'queued',
          requestId,
          idempotencyKey: requestId,
          requestHash,
          inputPayload,
        }),
      )
      .returning();

    return { replayedRow: null, insertedRow: created ?? null, activeCount: activeRows.length };
  });
}

export async function cancelWorkspaceMediaJob(
  deps: MediaJobLifecycleDeps,
  auth: AuthContext,
  jobId: string,
): Promise<Record<string, unknown>> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const existing = await loadWorkspaceMediaJobOrThrow(deps, auth, jobId);
    if (['completed', 'failed', 'cancelled'].includes(existing.state)) {
      return { job: serializeJob(existing) };
    }
    if (existing.state === 'cancelling') {
      await deps.eventBus.publish(cancelChannel(jobId), {
        jobId,
        workspaceId: auth.workspaceId,
        requestedAt: Date.now(),
      });
      return { job: serializeJob(existing) };
    }
    const existingClaimToken = existing.claimToken;
    const isUnlocked = existingClaimToken === null;
    const nextState =
      existing.state === 'queued' || (existing.state === 'running' && isUnlocked)
        ? 'cancelled'
        : 'cancelling';
    const [updated] = await deps.db
      .update(jobs)
      .set(
        asUpdate(jobs, {
          state: nextState,
          stage: nextState,
          ...(nextState === 'cancelled'
            ? { savePending: false, claimToken: null, workerId: null, terminalAt: sql`now()` }
            : {}),
          updatedAt: sql`now()`,
        }),
      )
      .where(
        and(
          eq(jobs.workspaceId, auth.workspaceId),
          eq(jobs.id, jobId),
          eq(jobs.kind, 'media_generate'),
          eq(jobs.state, existing.state),
          existingClaimToken === null ? isNull(jobs.claimToken) : eq(jobs.claimToken, existingClaimToken),
        ),
      )
      .returning();

    if (updated) {
      if (nextState === 'cancelled') {
        if (deps.libraryQuotaHardBlockEnabled) {
          // fail-open: cancellation must not fail because cleanup could not reach the ledger.
          await settleLibraryQuotaReservation(deps.db, auth.workspaceId, `generation:${jobId}`, 'released').catch(() => {});
        }
        if (typeof deps.queues.mediaGenerate?.getJob === 'function') {
          const queuedJob = await deps.queues.mediaGenerate.getJob(jobId).catch(() => {
            // fail-open: BullMQ lookup failure does not revert PG terminal cancellation.
            return undefined;
          });
          if (queuedJob && typeof queuedJob.remove === 'function') {
            await queuedJob.remove().catch(() => {
              // fail-open: claim_token CAS prevents a lingering delayed BullMQ entry from re-claiming.
            });
          }
        }
        await deps.eventBus
          .publish(jobChannel(jobId), {
            jobId,
            workspaceId: auth.workspaceId,
            projectId: updated.projectId ?? null,
            kind: 'media_generate',
            state: 'cancelled',
            stage: 'cancelled',
            progress: 0,
            ts: Date.now(),
          })
          .catch(() => {
            // fail-open: best-effort terminal SSE cancellation broadcast.
          });
        emitUnclaimedMediaJobTelemetry({
          cloudTracking: deps.cloudTracking,
          row: updated,
          outcome: 'cancelled',
          fallbackAuth: auth,
        });
      }
      await deps.eventBus.publish(cancelChannel(jobId), {
        jobId,
        workspaceId: auth.workspaceId,
        requestedAt: Date.now(),
      });
      return { job: serializeJob(updated) };
    }
  }

  const latest = await loadWorkspaceMediaJobOrThrow(deps, auth, jobId);
  return { job: serializeJob(latest) };
}

/**
 * Resumes polling for an already-submitted upstream job (`remoteId != null`) whose local poll
 * window expired. Recovery of already-billed upstream work is intentionally exempt from the
 * 100-slot new-job admission cap so paid outputs are never stranded behind queued bursts.
 */
export async function resumeWorkspaceMediaJob(
  deps: MediaJobLifecycleDeps,
  auth: AuthContext,
  jobId: string,
  requestId: string,
): Promise<Record<string, unknown>> {
  requireMediaRequestId(requestId);
  const existing = await loadWorkspaceMediaJobOrThrow(deps, auth, jobId);
  if (!existing.remoteId || existing.remoteTerminal || hasSettledAudioOutcome(existing) || existing.savePending || existing.state !== 'failed') {
    throw new CloudError(
      'INVALID_ARGUMENT',
      'Only failed media jobs with an active upstream remoteId can be resumed without re-submitting.',
      { status: 409, applied: false },
    );
  }

  const [updated] = await deps.db
    .update(jobs)
    .set(
      asUpdate(jobs, {
        state: 'queued',
        stage: 'resuming',
        failureStage: null,
        errorCode: null,
        errorMessage: null,
        workerId: null,
        claimToken: null,
        deadlineAt: null,
        startedAt: null,
        inputPayload: buildRecoveredAttemptPayload(existing.inputPayload),
        terminalAt: null,
        updatedAt: sql`now()`,
      }),
    )
    .where(
      and(
        eq(jobs.workspaceId, auth.workspaceId),
        eq(jobs.id, jobId),
        eq(jobs.kind, 'media_generate'),
        eq(jobs.state, 'failed'),
        isNotNull(jobs.remoteId),
        eq(jobs.remoteTerminal, false),
        // Do not resume a different failure that settled after the eligibility check.
        existing.errorCode === null ? isNull(jobs.errorCode) : eq(jobs.errorCode, existing.errorCode),
        eq(jobs.savePending, false),
      ),
    )
    .returning();

  if (!updated) {
    throw new CloudError(
      'INVALID_ARGUMENT',
      'Only failed media jobs with an active upstream remoteId can be resumed without re-submitting.',
      { status: 409, applied: false },
    );
  }

  try {
    await deps.queues.enqueueMediaGenerate(
      'resume_generation',
      { jobId, workspaceId: auth.workspaceId, remoteId: existing.remoteId },
      { jobId: `${jobId}__resume__${requestId}`, priority: 0 },
    );
  } catch (error) {
    await deps.db
      .update(jobs)
      .set(
        asUpdate(jobs, {
          state: 'failed',
          stage: existing.stage ?? 'failed',
          failureStage: existing.failureStage ?? 'generating',
          remoteTerminal: false,
          savePending: false,
          errorCode: existing.errorCode,
          errorMessage: existing.errorMessage,
          terminalAt: existing.terminalAt ?? sql`now()`,
          updatedAt: sql`now()`,
        }),
      )
      .where(
        and(
          eq(jobs.workspaceId, auth.workspaceId),
          eq(jobs.id, jobId),
          eq(jobs.state, 'queued'),
          eq(jobs.stage, 'resuming'),
        ),
      )
      .catch(() => {
        // fail-open: best-effort PG rollback when BullMQ resume enqueue fails.
      });
    throw error;
  }

  return { job: serializeJob(updated) };
}

/**
 * Retries Shelf/PG persistence for an already-completed upstream generation (`savePending = true`).
 * Like `resumeWorkspaceMediaJob`, saving an already-billed output is intentionally exempt from the
 * 100-slot new-job admission cap so users can always recover paid assets.
 */
export async function retrySaveWorkspaceMediaJob(
  deps: MediaJobLifecycleDeps,
  auth: AuthContext,
  jobId: string,
  requestId: string,
): Promise<Record<string, unknown>> {
  try {
    validateStableRequestId(requestId);
  } catch {
    throw new CloudError(
      'INVALID_ARGUMENT',
      requestId.trim().length === 0
        ? 'requestId is required for retry_save'
        : 'Valid stable requestId is required for retry_save',
      { status: 400, applied: false },
    );
  }
  const existing = await loadWorkspaceMediaJobOrThrow(deps, auth, jobId);
  const buildRetrySaveQueueJobId = (row: typeof jobs.$inferSelect): string =>
    `${jobId}__retry_save__${row.claimToken ?? 'init'}__${requestId}`;

  const replayRetrySave = async (row: typeof jobs.$inferSelect): Promise<Record<string, unknown> | null> => {
    if (readRetrySaveRequestId(row.resultJson) !== requestId) return null;
    if (row.state === 'completed') return { job: serializeJob(row) };
    if (!row.savePending || !row.remoteId) return null;
    if (row.state === 'running') return { job: serializeJob(row) };
    if (row.state !== 'queued' || row.stage !== 'saving') return null;
    await deps.queues.enqueueMediaGenerate(
      'retry_save_generation',
      { jobId, workspaceId: auth.workspaceId },
      { jobId: buildRetrySaveQueueJobId(row) },
    );
    return { job: serializeJob(row) };
  };

  const replayed = await replayRetrySave(existing);
  if (replayed) return replayed;
  if (!existing.savePending || !existing.remoteId || existing.state !== 'failed') {
    throw new CloudError('INVALID_ARGUMENT', 'Media job does not have a pending save to retry.', {
      status: 409,
      applied: false,
    });
  }
  const existingResultJson =
    existing.resultJson && typeof existing.resultJson === 'object' && !Array.isArray(existing.resultJson)
      ? (existing.resultJson as Record<string, unknown>)
      : {};
  const [updated] = await deps.db
    .update(jobs)
    .set(
      asUpdate(jobs, {
        state: 'queued',
        stage: 'saving',
        failureStage: null,
        errorCode: null,
        errorMessage: null,
        deadlineAt: null,
        startedAt: null,
        inputPayload: buildRecoveredAttemptPayload(existing.inputPayload),
        resultJson: { ...existingResultJson, retrySaveRequestId: requestId },
        terminalAt: null,
        updatedAt: sql`now()`,
      }),
    )
    .where(
      and(
        eq(jobs.workspaceId, auth.workspaceId),
        eq(jobs.id, jobId),
        eq(jobs.kind, 'media_generate'),
        eq(jobs.state, 'failed'),
        eq(jobs.savePending, true),
        isNotNull(jobs.remoteId),
      ),
    )
    .returning();
  if (!updated) {
    const current = await loadWorkspaceMediaJobOrThrow(deps, auth, jobId);
    const replayedCurrent = await replayRetrySave(current);
    if (replayedCurrent) return replayedCurrent;
    throw new CloudError('INVALID_ARGUMENT', 'Media job does not have a pending save to retry.', {
      status: 409,
      applied: false,
    });
  }
  try {
    await deps.queues.enqueueMediaGenerate(
      'retry_save_generation',
      { jobId, workspaceId: auth.workspaceId },
      { jobId: buildRetrySaveQueueJobId(updated) },
    );
  } catch (error) {
    await deps.db
      .update(jobs)
      .set(
        asUpdate(jobs, {
          state: 'failed',
          stage: existing.stage ?? 'failed',
          failureStage: existing.failureStage ?? 'saving',
          savePending: true,
          errorCode: existing.errorCode,
          errorMessage: existing.errorMessage,
          resultJson: existing.resultJson ?? null,
          terminalAt: existing.terminalAt ?? sql`now()`,
          updatedAt: sql`now()`,
        }),
      )
      .where(
        and(
          eq(jobs.workspaceId, auth.workspaceId),
          eq(jobs.id, jobId),
          eq(jobs.state, 'queued'),
          eq(jobs.stage, 'saving'),
        ),
      )
      .catch(() => {
        // fail-open: best-effort PG rollback when BullMQ retry_save enqueue fails.
      });
    throw error;
  }
  return { job: serializeJob(updated) };
}
