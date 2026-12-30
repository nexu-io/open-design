import { and, eq, isNull, or } from 'drizzle-orm';
import type { Database } from '../db/client.ts';
import { asUpdate } from '../db/helpers.ts';
import { assetVersions } from '../db/schema/blobs-assets.ts';
import { jobs } from '../db/schema/jobs.ts';
import type { Logger } from '../infra/logger.ts';
import { recordMediaSavePendingRetry } from '../observability/metrics.ts';
import type { LibraryFileLocation, LibraryFileStore } from '../services/shelf-asset-store.ts';
import {
  buildSavePendingRetryMatchWhere,
  matchesExpectedSavePendingRetry,
  type ExpectedSavePendingRetryMatch,
  type PersistedSavePendingRetry,
} from './media-queue-policy.ts';

export type SavePendingRetryScheduler = (params: {
  jobId: string;
  workspaceId: string;
  saveRetryCount: number;
  saveRetryCycle?: number;
  saveRetryToken?: string;
  delayMs: number;
  claimToken: string;
}) => Promise<void>;

/**
 * Fail-closed cleanup of partial Shelf uploads that were not committed in PostgreSQL.
 * Each delete uses an attempt-scoped `requestId` so Shelf idempotency never replays a stale
 * delete receipt across retries.
 */
export async function cleanupUncommittedShelfLocations(params: {
  db: Database;
  library: LibraryFileStore;
  workspaceId: string;
  claimToken: string;
  placements: ReadonlyArray<{ assetId: string; versionId: string }>;
  locations: Array<LibraryFileLocation | null>;
  onRemovalError?: (index: number) => void;
}): Promise<void> {
  const { db, library, workspaceId, claimToken, placements, locations } = params;
  if (locations.length === 0) return;
  const toClean = locations.splice(0, locations.length);
  for (const [index, location] of toClean.entries()) {
    const versionId = placements[index]?.versionId;
    if (!location || !versionId) continue;
    // Fail-closed: only remove a partial Shelf file after verifying PG has no committed asset_version referencing it.
    let hasCommittedRef = true;
    try {
      const refQuery = db
        .select({ id: assetVersions.id })
        .from(assetVersions)
        .where(
          and(
            eq(assetVersions.workspaceId, workspaceId),
            or(
              eq(assetVersions.id, versionId),
              and(
                eq(assetVersions.shelfProjectId, location.projectId),
                eq(assetVersions.shelfPath, location.path),
              ),
            ),
          ),
        );
      const rows = typeof refQuery?.limit === 'function' ? await refQuery.limit(1) : await refQuery;
      hasCommittedRef = Array.isArray(rows)
        && rows.some((row) => Boolean(row && typeof (row as { id?: unknown }).id === 'string' && ((row as { id: string }).id).length > 0));
    } catch {
      hasCommittedRef = true;
    }
    if (hasCommittedRef) continue;
    await library
      .remove(workspaceId, location, versionId, { requestId: `og-library-delete:${versionId}:${claimToken}` })
      .catch(() => {
        // fail-open: partial Shelf file cleanup is best effort.
        params.onRemovalError?.(index);
      });
  }
}

/**
 * Self-heals crash-after-commit-before-enqueue: when a redelivered earlier job is skipped because
 * PG already holds a persisted queued auto-retry, re-enqueue that attempt using its deterministic
 * cycle+attempt BullMQ jobId (idempotent when already queued in BullMQ).
 * If recovery enqueue fails (e.g. Redis transient outage under BullMQ `attempts: 1`), atomically
 * transitions that exact pending attempt (`state='queued' AND claim_token IS NULL AND <cycle/attempt/token>`)
 * to `state='failed', failureStage='saving', savePending=true` so manual `retry_save` accepts it
 * instead of returning 409 on a permanently wedged queued row.
 */
export async function ensurePersistedSavePendingRetryDelivery(params: {
  db: Database;
  scheduleSavePendingRetry: SavePendingRetryScheduler;
  logger: Logger;
  jobId: string;
  workspaceId: string;
  pending: PersistedSavePendingRetry;
  savePendingRetryDelays: readonly number[];
  defaultDelayMs: number;
  publishFailed?: (errorCode: string, errorMessage: string) => Promise<void>;
  now?: Date;
}): Promise<boolean> {
  const { db, scheduleSavePendingRetry, logger, jobId, workspaceId, pending, savePendingRetryDelays, defaultDelayMs } = params;
  const recoveryDelayMs =
    savePendingRetryDelays[Math.max(0, pending.saveRetryCount - 1)]
    ?? savePendingRetryDelays[savePendingRetryDelays.length - 1]
    ?? defaultDelayMs;
  try {
    await scheduleSavePendingRetry({
      jobId,
      workspaceId,
      saveRetryCount: pending.saveRetryCount,
      saveRetryCycle: pending.saveRetryCycle,
      saveRetryToken: pending.saveRetryToken,
      delayMs: recoveryDelayMs,
      claimToken: pending.saveRetryToken,
    });
    return false;
  } catch (ensureErr) {
    const errorMessage =
      ensureErr instanceof Error ? ensureErr.message : 'Failed to enqueue persisted savePending retry';
    logger.warn(
      'Failed to ensure delayed delivery for persisted savePending retry on skipped job; moving exact pending attempt to failed for manual recovery',
      {
        jobId,
        workspaceId,
        attempt: pending.saveRetryCount,
        cycle: pending.saveRetryCycle,
        error: ensureErr,
      },
    );
    const ts = params.now ?? new Date();
    const expectedPending: ExpectedSavePendingRetryMatch = {
      expectedSaveRetryCount: pending.saveRetryCount,
      expectedSaveRetryCycle: pending.saveRetryCycle,
      expectedSaveRetryToken: pending.saveRetryToken,
    };
    const updated = await db
      .update(jobs)
      .set(
        asUpdate(jobs, {
          state: 'failed',
          stage: 'failed',
          failureStage: 'saving',
          savePending: true,
          errorCode: 'RETRY_ENQUEUE_FAILED',
          errorMessage,
          workerId: null,
          claimToken: null,
          terminalAt: ts,
          updatedAt: ts,
        }),
      )
      .where(
        and(
          eq(jobs.id, jobId),
          eq(jobs.workspaceId, workspaceId),
          eq(jobs.state, 'queued'),
          isNull(jobs.claimToken),
          eq(jobs.savePending, true),
          buildSavePendingRetryMatchWhere(expectedPending),
        ),
      )
      .returning();
    if (updated.length > 0 && params.publishFailed) {
      await params.publishFailed('RETRY_ENQUEUE_FAILED', errorMessage);
    }
    return updated.length > 0;
  }
}

export type SavePendingRequeueOutcome =
  | { kind: 'cancelled' }
  | { kind: 'requeued'; nextSaveRetryCount: number; delayMs: number; nextAttemptAt: number }
  | {
      kind: 'fallback_terminal';
      failedScheduleExpectedRetry: ExpectedSavePendingRetryMatch | null;
      failedScheduleRestoredInputPayload: Record<string, unknown> | null;
    };

/**
 * Transitions a `running` media job into a persisted `queued` `savePending` retry attempt and
 * guarantees delivery even when the DB reply is lost and verification read fails.
 */
export async function attemptSavePendingRetryRequeue(params: {
  db: Database;
  logger: Logger;
  workerId: string;
  jobId: string;
  workspaceId: string;
  claimToken: string;
  now: Date;
  rawInputRecord: Record<string, unknown>;
  currentSaveRetryCount: number;
  retryCycle: number;
  savePendingRetryDelays: readonly number[];
  defaultDelayMs: number;
  scheduleSavePendingRetry?: SavePendingRetryScheduler;
  delayJob?: (delayMs: number) => Promise<void>;
  metricCtx: { product: string; surface?: string; isSynthetic: boolean };
}): Promise<SavePendingRequeueOutcome> {
  const {
    db,
    logger,
    workerId,
    jobId,
    workspaceId,
    claimToken,
    now,
    rawInputRecord,
    currentSaveRetryCount,
    retryCycle,
    savePendingRetryDelays,
    defaultDelayMs,
    scheduleSavePendingRetry,
    delayJob,
    metricCtx,
  } = params;

  const nextSaveRetryCount = currentSaveRetryCount + 1;
  const retryToken = claimToken;
  const delayMs = savePendingRetryDelays[currentSaveRetryCount] ?? defaultDelayMs;
  const nextAttemptAt = now.getTime() + delayMs;
  const nextInputPayload: Record<string, unknown> = {
    ...rawInputRecord,
    attemptNo: retryCycle,
    __savePendingRetryCount: nextSaveRetryCount,
    __savePendingRetryToken: retryToken,
  };
  const expectedQueuedRetry: ExpectedSavePendingRetryMatch = {
    expectedSaveRetryCount: nextSaveRetryCount,
    expectedSaveRetryCycle: retryCycle,
    expectedSaveRetryToken: retryToken,
  };
  const buildRestoredInputPayload = (): Record<string, unknown> => {
    const restored: Record<string, unknown> = {
      ...rawInputRecord,
      attemptNo: retryCycle,
      __savePendingRetryCount: currentSaveRetryCount,
    };
    delete restored.__savePendingRetryToken;
    return restored;
  };

  let requeuedRow = false;
  let requeueOutcomeInconclusive = false;
  let cancelledRow = false;
  try {
    const updatedQueued = await db
      .update(jobs)
      .set(
        asUpdate(jobs, {
          state: 'queued',
          stage: 'saving',
          savePending: true,
          failureStage: null,
          errorCode: null,
          errorMessage: null,
          deadlineAt: null,
          workerId: null,
          claimToken: null,
          inputPayload: nextInputPayload,
          updatedAt: now,
        }),
      )
      .where(
        and(
          eq(jobs.id, jobId),
          eq(jobs.workspaceId, workspaceId),
          eq(jobs.claimToken, claimToken),
          eq(jobs.state, 'running'),
        ),
      )
      .returning({ id: jobs.id });
    if (updatedQueued.length > 0) {
      requeuedRow = true;
    } else {
      const updatedCancelled = await db
        .update(jobs)
        .set(
          asUpdate(jobs, {
            state: 'cancelled',
            stage: 'cancelled',
            savePending: false,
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
            eq(jobs.claimToken, claimToken),
            eq(jobs.state, 'cancelling'),
          ),
        )
        .returning({ id: jobs.id });
      if (updatedCancelled.length > 0) {
        cancelledRow = true;
      }
    }
  } catch (requeueDbErr) {
    // Re-read DB to disambiguate a committed write whose reply was lost from a rolled-back write.
    let verifiedCommitted = false;
    let verifyFailed = false;
    try {
      const verifyQuery = db
        .select({
          state: jobs.state,
          savePending: jobs.savePending,
          claimToken: jobs.claimToken,
          inputPayload: jobs.inputPayload,
        })
        .from(jobs)
        .where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId)));
      const verifyRows = typeof verifyQuery?.limit === 'function' ? await verifyQuery.limit(1) : await verifyQuery;
      const verified = Array.isArray(verifyRows)
        ? (verifyRows[0] as
            | { state?: unknown; savePending?: unknown; claimToken?: unknown; inputPayload?: unknown }
            | undefined)
        : undefined;
      if (
        verified
        && verified.state === 'queued'
        && verified.savePending === true
        && verified.claimToken === null
        && matchesExpectedSavePendingRetry(verified.inputPayload, expectedQueuedRetry)
      ) {
        verifiedCommitted = true;
        requeuedRow = true;
      }
    } catch (verifyErr) {
      verifyFailed = true;
      logger.warn('Failed to verify ambiguous savePending requeue write state', {
        jobId,
        attempt: nextSaveRetryCount,
        error: verifyErr,
      });
    }
    if (verifiedCommitted) {
      logger.warn('Confirmed ambiguous savePending requeue commit in DB; proceeding to enqueue retry', {
        jobId,
        attempt: nextSaveRetryCount,
        cycle: retryCycle,
        error: requeueDbErr,
      });
    } else if (verifyFailed) {
      requeueOutcomeInconclusive = true;
      logger.warn(
        'SavePending requeue write and verification read both failed; scheduling deterministic retry delivery defensively',
        {
          jobId,
          attempt: nextSaveRetryCount,
          cycle: retryCycle,
          error: requeueDbErr,
        },
      );
    } else {
      logger.warn('Failed to persist queued state for savePending retry; falling back to terminal failure', {
        jobId,
        attempt: nextSaveRetryCount,
        error: requeueDbErr,
      });
    }
  }

  if (cancelledRow) {
    return { kind: 'cancelled' };
  }

  let failedScheduleExpectedRetry: ExpectedSavePendingRetryMatch | null = null;
  let failedScheduleRestoredInputPayload: Record<string, unknown> | null = null;

  if (requeuedRow || (requeueOutcomeInconclusive && Boolean(scheduleSavePendingRetry))) {
    let scheduled = false;
    try {
      if (scheduleSavePendingRetry) {
        await scheduleSavePendingRetry({
          jobId,
          workspaceId,
          saveRetryCount: nextSaveRetryCount,
          saveRetryCycle: retryCycle,
          saveRetryToken: retryToken,
          delayMs,
          claimToken,
        });
      } else if (delayJob) {
        await delayJob(delayMs);
      }
      scheduled = true;
    } catch (scheduleErr) {
      // Scope rollback strictly to this exact queued recovery transition so we never clobber a newer claim/attempt.
      const restoredInputPayload = buildRestoredInputPayload();
      failedScheduleExpectedRetry = expectedQueuedRetry;
      failedScheduleRestoredInputPayload = restoredInputPayload;
      try {
        await db
          .update(jobs)
          .set(
            asUpdate(jobs, {
              state: 'running',
              stage: 'saving',
              workerId,
              claimToken,
              inputPayload: restoredInputPayload,
              updatedAt: new Date(),
            }),
          )
          .where(
            and(
              eq(jobs.id, jobId),
              eq(jobs.workspaceId, workspaceId),
              eq(jobs.state, 'queued'),
              isNull(jobs.claimToken),
              buildSavePendingRetryMatchWhere(expectedQueuedRetry),
            ),
          );
      } catch (rollbackErr) {
        logger.warn('Failed to reclaim running state after savePending retry schedule failure', {
          jobId,
          error: rollbackErr,
        });
      }
      logger.warn('Failed to schedule delayed savePending retry; falling back to terminal failure', {
        jobId,
        attempt: nextSaveRetryCount,
        delayMs,
        error: scheduleErr,
      });
    }

    if (scheduled && requeuedRow) {
      if (currentSaveRetryCount >= 1) {
        recordMediaSavePendingRetry({
          attempt: currentSaveRetryCount,
          outcome: 'failed',
          ...metricCtx,
        });
      }
      recordMediaSavePendingRetry({
        attempt: nextSaveRetryCount,
        outcome: 'scheduled',
        ...metricCtx,
      });
      logger.warn('media_save_pending_retry_scheduled', {
        jobId,
        workspaceId,
        attempt: nextSaveRetryCount,
        maxRetries: savePendingRetryDelays.length,
        delayMs,
      });
      return { kind: 'requeued', nextSaveRetryCount, delayMs, nextAttemptAt };
    }
  } else if (requeueOutcomeInconclusive) {
    failedScheduleExpectedRetry = expectedQueuedRetry;
    failedScheduleRestoredInputPayload = buildRestoredInputPayload();
  }

  return {
    kind: 'fallback_terminal',
    failedScheduleExpectedRetry,
    failedScheduleRestoredInputPayload,
  };
}
