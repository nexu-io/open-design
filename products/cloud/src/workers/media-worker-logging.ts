import { reconcileUploadDeliveries, type UploadDeliveryDeps } from './upload-delivery.ts';
import type { NodeLensClient } from '@powerformer/lens/node';
import { DelayedError, type Job, type Worker } from 'bullmq';
import { and, eq, inArray } from 'drizzle-orm';
import { sanitizeV2UpstreamErrorCode } from '../../tracking/v2/contract.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { isCloudError } from '../contracts/errors.ts';
import { QUEUE_NAMES } from '../contracts/jobs.ts';
import { asUpdate } from '../db/helpers.ts';
import { jobs } from '../db/schema/jobs.ts';
import type { Logger } from '../infra/logger.ts';
import { extractTraceCarrier, trackUploadDelivery, uploadDelivery, validateMediaIngestPayload } from '../infra/queues.ts';
import { jobChannel } from '../infra/redis.ts';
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

// Loudness-only consumers do not need upload storage or queue reconciliation.
type MediaFailureDeps = Omit<UploadDeliveryDeps, 'storage' | 'queues'> & {
  readonly storage?: UploadDeliveryDeps['storage'];
  readonly queues?: UploadDeliveryDeps['queues'];
};

function requireUploadDeps(deps: MediaFailureDeps): asserts deps is UploadDeliveryDeps {
  if (!deps.storage || !deps.queues) throw new Error('Upload failure handling requires storage and queues');
}

// BullMQ emits active before the processor runs and failed only after the
// token-checked moveToFailed. A stalled job may never have run the processor.
async function finalizeUploadFailure(deps: MediaFailureDeps, job: Job, error: Error) {
  requireUploadDeps(deps);
  const claimToken = uploadDelivery(job.data)?.claimToken;
  if (!claimToken) return reconcileUploadDeliveries(deps, job.id);
  const cause = error instanceof TerminalMediaJobError && error.cause instanceof Error ? error.cause : error;
  await settleMediaImportFailure({ ...deps, claimToken }, validateMediaIngestPayload('upload_commit', job.data), cause);
}

const publicLoudnessReasons = new Set(['FFmpeg did not report integrated loudness for this audio stream']);

async function finalizeLoudnessFailure(
  { db, eventBus, jobId, workspaceId, error }: Parameters<typeof finalizeStalledMediaGenerateRow>[0],
): Promise<void> {
  if (!jobId || !workspaceId) return;
  const now = new Date();
  const reason = error instanceof Error ? error.message : '';
  const errorMessage = publicLoudnessReasons.has(reason) ? reason : 'Could not measure this clip';
  const failure = {
    state: 'failed', stage: 'failed', errorCode: 'LOUDNESS_MEASUREMENT_FAILED', errorMessage,
  } as const;
  // Unlike generation, loudness has no cooperative polling or save recovery to protect.
  const [settled] = await db.update(jobs)
    .set(asUpdate(jobs, { ...failure, terminalAt: now, updatedAt: now }))
    .where(and(
      eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId),
      eq(jobs.kind, 'media_ingest'), eq(jobs.stage, 'loudness_normalize'),
      inArray(jobs.state, ['queued', 'running']),
    ))
    .returning({ projectId: jobs.projectId });
  if (!settled) return;
  await eventBus.publish(jobChannel(jobId), {
    ...failure, jobId, workspaceId, projectId: settled.projectId, kind: 'media_ingest', progress: 0, ts: now.getTime(),
  });
}

export function attachMediaWorkerFailureHandlers(params: MediaFailureDeps & {
  readonly workers: readonly Worker[];
  readonly cloudTracking?: CloudTrackingHandle;
  readonly lens?: NodeLensClient;
}): Set<Promise<void>> {
  const { workers, db, eventBus, cloudTracking, logger, lens } = params;
  if (workers.some(worker => worker.name === QUEUE_NAMES.mcpImageIngest)) requireUploadDeps(params);
  const pendingFailures = new Set<Promise<void>>();
  for (const worker of workers) {
    instrumentBullMqWorker(worker.name, worker);
    const ingest = worker.name === QUEUE_NAMES.mediaIngest || worker.name === QUEUE_NAMES.mcpImageIngest;
    if (ingest) worker.on('active', job => trackUploadDelivery(job, worker.opts.lockDuration));
    worker.on('failed', (job, error) => {
      if (error instanceof DelayedError) return;
      const upload = ingest && job?.name === 'upload_commit' && job.id;
      const loudness = worker.name === QUEUE_NAMES.mediaIngest && job?.name === 'loudness_normalize';
      if (job?.finishedOn && (worker.name === QUEUE_NAMES.mediaGenerate || loudness || upload)) {
        const raw = extractTraceCarrier(job.data).payload as { jobId?: unknown; workspaceId?: unknown } | null;
        const failedJobId = typeof raw?.jobId === 'string' ? raw.jobId : '';
        const failedWorkspaceId = typeof raw?.workspaceId === 'string' ? raw.workspaceId : '';
        const finalize = loudness ? finalizeLoudnessFailure : finalizeStalledMediaGenerateRow;
        const settlement = (upload ? finalizeUploadFailure(params, job, error) : finalize({
          db,
          eventBus,
          cloudTracking,
          jobId: failedJobId,
          workspaceId: failedWorkspaceId,
          error,
        })).catch((settleErr) => {
          const message = loudness
            ? 'Failed to finalize terminal BullMQ loudness failure'
            : upload
              ? 'Failed to finalize terminal BullMQ upload failure in PG'
              : 'Failed to finalize terminal BullMQ media-generate failure in PG';
          logger.error(message, {
            queue: worker.name,
            bullJobId: job.id,
            error: settleErr,
          });
        });
        pendingFailures.add(settlement);
        void settlement.finally(() => pendingFailures.delete(settlement));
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
