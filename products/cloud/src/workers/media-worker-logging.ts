import { reconcileUploadDeliveries, type UploadDeliveryDeps } from './upload-delivery.ts';
import type { NodeLensClient } from '@powerformer/lens/node';
import { DelayedError, type Job, type Worker } from 'bullmq';
import { sanitizeV2UpstreamErrorCode } from '../../tracking/v2/contract.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { isCloudError } from '../contracts/errors.ts';
import { QUEUE_NAMES } from '../contracts/jobs.ts';
import type { Database } from '../db/client.ts';
import type { Logger } from '../infra/logger.ts';
import { extractTraceCarrier, trackUploadDelivery, uploadDelivery, validateMediaIngestPayload } from '../infra/queues.ts';
import { instrumentBullMqWorker } from '../observability/metrics.ts';
import { finalizeStalledMediaGenerateRow } from '../services/media-job-telemetry.ts';
import { GatewayError } from '../services/model-gateway.ts';
import { settleMediaImportFailure } from './media-import-failure.ts';
import { TerminalMediaJobError } from './media-job-failure.ts';

type FailedJob = Pick<Job, 'id' | 'name'> & { data?: unknown };

export function buildMediaWorkerFailureLogFields(
  queue: string,
  job: FailedJob | undefined,
  error: unknown,
): Record<string, unknown> {
  const payload = extractTraceCarrier(job?.data).payload as { jobId?: unknown; requestId?: unknown } | null;
  const errorCode = error instanceof Error && 'code' in error ? error.code : undefined;
  const upstreamErrorCode =
    error instanceof GatewayError && typeof error.upstreamCode === 'string'
      ? sanitizeV2UpstreamErrorCode(error.upstreamCode)
      : undefined;
  const quotaReason =
    isCloudError(error) && typeof error.details?.quotaReason === 'string'
      ? error.details.quotaReason
      : undefined;
  return {
    queue,
    bullJobId: job?.id,
    jobName: job?.name,
    jobId: typeof payload?.jobId === 'string' ? payload.jobId : job?.id,
    requestId: typeof payload?.requestId === 'string' ? payload.requestId : job?.id,
    ...(typeof errorCode === 'string' ? { errorCode } : {}),
    ...(upstreamErrorCode ? { upstreamErrorCode } : {}),
    ...(quotaReason ? { quotaReason } : {}),
    error,
  };
}

export function logMediaWorkerFailure(
  logger: Logger,
  queue: string,
  job: FailedJob | undefined,
  error: unknown,
): void {
  const terminal = error instanceof TerminalMediaJobError;
  const fields = buildMediaWorkerFailureLogFields(queue, job, terminal ? error.cause : error);
  if (terminal && error.code) fields.errorCode = error.code;
  const level = terminal && error.rejected ? 'warn' : 'error';
  logger[level]('Media worker job failed', fields);
}

export function runWorkerJobWithLens<T>(
  lens: NodeLensClient | undefined,
  queue: string,
  job: Job,
  fn: () => Promise<T>,
): Promise<T> {
  if (!lens) return fn();
  const { carrier } = extractTraceCarrier(job.data);
  return lens.withCarrier(carrier, fn, {
    requestId: job.id ? String(job.id) : undefined,
    // Keep 4-ID log correlation while suppressing high-frequency 5s repeatable housekeeping root spans.
    disableSpan: job.name === 'create_text_checkpoints',
    spanName: `bullmq.${queue}.${job.name}`,
    spanAttributes: {
      'messaging.system': 'bullmq',
      'messaging.destination.name': queue,
      'messaging.operation.name': job.name,
      ...(job.id ? { 'messaging.message.id': String(job.id) } : {}),
    },
  });
}

// BullMQ emits active before the processor runs and failed only after the
// token-checked moveToFailed. A stalled job may never have run the processor.
async function finalizeUploadFailure(deps: UploadDeliveryDeps, job: Job, error: Error) {
  const claimToken = uploadDelivery(job.data)?.claimToken;
  if (!claimToken) return reconcileUploadDeliveries(deps, job.id);
  const cause = error instanceof TerminalMediaJobError && error.cause instanceof Error ? error.cause : error;
  await settleMediaImportFailure({ ...deps, claimToken }, validateMediaIngestPayload('upload_commit', job.data), cause);
}

export function attachMediaWorkerFailureHandlers(params: {
  readonly workers: readonly Worker[];
  readonly storage: UploadDeliveryDeps['storage'];
  readonly queues: UploadDeliveryDeps['queues'];
  readonly db: Database;
  readonly eventBus: UploadDeliveryDeps['eventBus'];
  readonly cloudTracking?: CloudTrackingHandle;
  readonly logger: Logger;
  readonly lens?: NodeLensClient;
}): Set<Promise<void>> {
  const { workers, db, eventBus, cloudTracking, logger, lens } = params;
  const pendingFailures = new Set<Promise<void>>();
  for (const worker of workers) {
    instrumentBullMqWorker(worker.name, worker);
    const ingest = worker.name === QUEUE_NAMES.mediaIngest || worker.name === QUEUE_NAMES.mcpImageIngest;
    if (ingest) worker.on('active', job => trackUploadDelivery(job, worker.opts.lockDuration));
    worker.on('failed', (job, error) => {
      if (error instanceof DelayedError) return;
      const upload = ingest && job?.name === 'upload_commit' && job.id;
      if (job?.finishedOn && (worker.name === QUEUE_NAMES.mediaGenerate || upload)) {
        const raw = extractTraceCarrier(job.data).payload as { jobId?: unknown; workspaceId?: unknown } | null;
        const failedJobId = typeof raw?.jobId === 'string' ? raw.jobId : '';
        const failedWorkspaceId = typeof raw?.workspaceId === 'string' ? raw.workspaceId : '';
        const finalizeStalledRow = (upload ? finalizeUploadFailure(params, job, error) : finalizeStalledMediaGenerateRow({
          db,
          eventBus,
          cloudTracking,
          jobId: failedJobId,
          workspaceId: failedWorkspaceId,
          error,
        })).catch((settleErr) => {
          logger.error('Failed to finalize terminal BullMQ media failure in PG', {
            queue: worker.name,
            bullJobId: job.id,
            error: settleErr,
          });
        });
        pendingFailures.add(finalizeStalledRow);
        void finalizeStalledRow.finally(() => pendingFailures.delete(finalizeStalledRow));
      }
      const logFailure = () => logMediaWorkerFailure(logger, worker.name, job, error);
      if (lens) {
        lens.withCarrier(extractTraceCarrier(job?.data).carrier, logFailure, {
          requestId: job?.id ? String(job.id) : undefined,
          disableSpan: true,
        });
      } else {
        logFailure();
      }
    });
    worker.on('error', (error) => {
      logger.error('Media worker runtime error', { queue: worker.name, error });
    });
  }
  return pendingFailures;
}
