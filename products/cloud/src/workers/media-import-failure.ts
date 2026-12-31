import { TerminalMediaJobError } from './media-job-failure.ts';
import { cleanupTerminalUpload } from './upload-cleanup.ts';
import { DelayedError } from 'bullmq';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { isTransientNetworkError } from '../../gateway/network.ts';
import { isCloudError } from '../contracts/errors.ts';
import type { JobProgressEvent, ProjectEvent } from '../contracts/events.ts';
import type { MediaIngestPayloadMap } from '../contracts/jobs.ts';
import { asUpdate } from '../db/helpers.ts';
import { uploadTickets } from '../db/schema/blobs-assets.ts';
import { jobs } from '../db/schema/jobs.ts';
import { retryUploadTransaction, uploadDelivery } from '../infra/queues.ts';
import { jobChannel, projectChannel } from '../infra/redis.ts';
import type { MediaIngestDeps } from './media-ingest.ts';

export { TerminalMediaJobError as TerminalMediaImportError } from './media-job-failure.ts';

export function isTransientStatus(status: number | undefined): boolean {
  return status === 408 || status === 425 || status === 429 || (status !== undefined && status >= 500 && status < 600);
}

type ImportFailureKind = 'rejected' | 'transient' | 'internal';

function classifyImportFailure(error: unknown, downloading: boolean): ImportFailureKind {
  if (isCloudError(error)) {
    if (error.retryable === true) return 'transient';
    if (isTransientStatus(error.status) || error.code === 'BLOB_GC_IN_PROGRESS') {
      return error.retryable === false ? 'internal' : 'transient';
    }
    switch (error.code) {
      case 'INVALID_ARGUMENT':
      case 'INVALID_PATH':
      case 'SSRF_BLOCKED':
      case 'ASSET_TOO_LARGE':
      case 'LIBRARY_STORAGE_LIMIT':
      case 'LIBRARY_QUOTA_EXCEEDED':
      case 'NOT_FOUND':
      case 'PROJECT_NOT_FOUND':
      case 'PROJECT_TRASHED':
      case 'ASSET_NOT_FOUND':
      case 'ASSET_VERSION_UNAVAILABLE':
      case 'WORKSPACE_FORBIDDEN':
        return 'rejected';
      default:
        return 'internal';
    }
  }

  // ENOTFOUND for the supplied URL is permanent. DNS failures reaching our own storage or DB are operational.
  const err = error as {
    code?: string;
    cause?: { code?: string };
    status?: number;
    $metadata?: { httpStatusCode?: number };
  } | undefined;
  const code = err?.code ?? err?.cause?.code;
  if (downloading && (code === 'ENOTFOUND' || code === 'ERR_TLS_CERT_ALTNAME_INVALID')) return 'rejected';
  if (isTransientStatus(err?.status ?? err?.$metadata?.httpStatusCode) || isTransientNetworkError(error)) {
    return 'transient';
  }
  return 'internal';
}

type FailureDeps = Pick<MediaIngestDeps, 'db' | 'eventBus' | 'isFinalAttempt' | 'logger'> & {
  storage: Pick<MediaIngestDeps['storage'], 'deleteObject'>;
  claimToken?: string | null;
};
type ImportPayload = MediaIngestPayloadMap['upload_commit' | 'url_fetch'];

// Lock the live ticket as part of the guarded jobs UPDATE. Once it matches,
// both rows stay locked through the ticket write. Only acquisition omits the
// token check. A null token explicitly requires an unclaimed job.
export function activeUploadJob(
  payload: { jobId: string; workspaceId: string; uploadId: string },
  claimToken: string | null | undefined,
) {
  return and(
    eq(jobs.id, payload.jobId), eq(jobs.workspaceId, payload.workspaceId),
    eq(jobs.kind, 'media_ingest'), inArray(jobs.state, ['queued', 'running']),
    claimToken === undefined ? undefined : sql`${jobs.claimToken} IS NOT DISTINCT FROM ${claimToken}::uuid`,
    sql`EXISTS (
      SELECT 1 FROM upload_tickets t
      WHERE t.id = ${payload.uploadId} AND t.workspace_id = ${payload.workspaceId}
        AND t.state IN ('uploaded', 'processing')
        AND (t.result_payload->>'jobId' IS NULL OR t.result_payload->>'jobId' = ${payload.jobId})
      FOR UPDATE
    )`,
  );
}

export async function failMediaImport(
  deps: FailureDeps, payload: ImportPayload, error: unknown, downloading = false,
): Promise<Record<string, unknown>> {
  if (error instanceof DelayedError) throw error;
  const kind = classifyImportFailure(error, downloading);
  const retry = kind === 'transient' && deps.isFinalAttempt === false;
  const cause = error instanceof Error ? error : new Error('uploadId' in payload ? 'Upload commit failed' : 'URL import failed');
  const delivery = uploadDelivery(payload);
  // A worker cannot atomically check Redis and commit a failure in PG. Let
  // BullMQ accept the terminal transition first, then settle from failed.
  await delivery?.assertLock();
  const defer = delivery && !retry;
  const settled = !defer && await settleMediaImportFailure(deps, payload, cause, retry);
  // A replacement's successful commit must not mask this attempt's quota rejection.
  const quotaRejected = isCloudError(error) && error.code === 'LIBRARY_QUOTA_EXCEEDED';
  if (!settled && 'uploadId' in payload && !quotaRejected) {
    const [ticket] = await deps.db.select().from(uploadTickets).where(and(
      eq(uploadTickets.id, payload.uploadId), eq(uploadTickets.workspaceId, payload.workspaceId),
    )).limit(1);
    if (ticket?.state === 'committed' && ticket.resultPayload) return ticket.resultPayload;
    if (!defer) throw error;
  }
  if (kind === 'transient') throw error;
  throw new TerminalMediaJobError(cause.message, error, kind === 'rejected');
}

export async function settleMediaImportFailure(
  deps: FailureDeps, payload: ImportPayload, error: Error, retry = false,
): Promise<boolean> {
  const now = new Date();
  const upload = 'uploadId' in payload;
  const jobScope = upload ? activeUploadJob(payload, deps.claimToken ?? null)
    : and(eq(jobs.id, payload.jobId), eq(jobs.workspaceId, payload.workspaceId));
  const message = error.message;
  const errorCode = isCloudError(error) ? error.code : upload ? 'UPLOAD_COMMIT_FAILED' : 'URL_FETCH_FAILED';
  const outcome = await retryUploadTransaction(() => deps.db.transaction(async tx => {
    const updated = await tx.update(jobs).set(asUpdate(jobs, retry ? {
      state: 'queued', stage: 'queued', ...(upload ? { claimToken: null } : {}), updatedAt: now,
    } : {
      state: 'failed', stage: 'failed', failureStage: upload ? 'upload_commit' : 'url_fetch',
      errorCode, errorMessage: message, terminalAt: now, updatedAt: now,
    })).where(jobScope);
    if (updated.rowCount === 0) return null;
    const [failedTicket] = upload && !retry ? await tx.update(uploadTickets)
      .set(asUpdate(uploadTickets, {
        state: 'failed', error: message, updatedAt: now,
        ...(errorCode === 'LIBRARY_QUOTA_EXCEEDED' ? {
          resultPayload: sql`coalesce(${uploadTickets.resultPayload}, '{}'::jsonb) || jsonb_build_object('errorCode', ${errorCode}::text)`,
        } : {}),
      }))
      .where(and(eq(uploadTickets.id, payload.uploadId), eq(uploadTickets.workspaceId, payload.workspaceId)))
      .returning() : [];
    if (retry) await uploadDelivery(payload)?.assertLock(true);
    return { failedTicket };
  }));
  if (!outcome) return false;
  if (retry) return true;
  const { failedTicket } = outcome;
  if (failedTicket) {
    await cleanupTerminalUpload(deps, failedTicket).catch(error => {
      deps.logger.warn('Staging cleanup deferred to upload sweep', { uploadId: failedTicket.id, error });
    });
  }
  // A notification outage must not retry a job whose terminal state is already committed.
  await Promise.allSettled([
    deps.eventBus.publish(jobChannel(payload.jobId), {
      jobId: payload.jobId,
      workspaceId: payload.workspaceId,
      projectId: payload.targetProjectId ?? null,
      kind: 'media_ingest',
      state: 'failed',
      stage: 'failed',
      progress: 0,
      errorCode,
      errorMessage: message,
      ts: Date.now(),
    } satisfies JobProgressEvent),
    ...(payload.targetProjectId
      ? [
          deps.eventBus.publish(projectChannel(payload.workspaceId, payload.targetProjectId), {
            type: 'media-ingest-status',
            workspaceId: payload.workspaceId,
            projectId: payload.targetProjectId,
            ...(upload ? { ticketId: payload.uploadId } : {}),
            jobId: payload.jobId,
            filename: payload.name,
            ...(payload.targetPath ? { targetPath: payload.targetPath } : {}),
            source: upload ? 'web_upload' : 'mcp_url',
            state: 'failed',
            stage: 'failed',
            error: message,
            ts: Date.now(),
          } satisfies ProjectEvent),
        ]
      : []),
  ]);
  return true;
}
