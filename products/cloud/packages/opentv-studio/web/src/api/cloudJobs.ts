import type { AdaptSessionDetail, RemakeLibraryItem } from '../../../../../packages/opentv-shared/remake-types.ts';
import type { JobStatus } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import { isSettledTransferPending, SETTLED_MEDIA_PERSIST_FAILED } from '../../../../../packages/opentv-shared/generation-outcome.ts';
import type { AssetItem, WorkflowJob } from '../../../../../packages/opentv-shared/types.ts';
export { SETTLED_MEDIA_PERSIST_FAILED };
import { cloudEn, cloudZh } from '../i18n/cloud.ts';
import type { Locale } from '../i18n/locale.ts';
import { ApiError, JobCancelledError } from './job-poll.ts';
import type { CloudRequest } from './cloudCanvas.ts';

export interface CloudJobMeta {
  runCreatedAt?: string;
  runId?: string;
  cloudStatus?: JobStatus;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt?: string | null;
  upstreamTaskId?: string | null;
  upstreamStatus?: string | null;
}

export type TaskQueueJob = WorkflowJob & CloudJobMeta;
export type CloudJob = TaskQueueJob;

export type JobRow = Pick<WorkflowJob, 'id' | 'projectId' | 'canvasId'> & {
  nodeId?: string | null;
  kind?: WorkflowJob['kind'];
  status: JobStatus | WorkflowJob['status'];
  runId?: string;
  cloudStatus?: JobStatus;
  errorCode?: string | null;
  errorMessage?: string | null;
  createdAt?: string | null;
  runCreatedAt?: string | null;
  startedAt?: string;
  finishedAt?: string;
  runningStartedAt?: string;
  progress?: number;
  message?: string;
  error?: string;
  cancellable?: boolean;
  seq?: number;
  queueAhead?: number;
  queueReason?: WorkflowJob['queueReason'];
  workflowJobId?: string;
  upstreamTaskId?: string | null;
  upstreamStatus?: string | null;
};

const CLOUD_JOB_STATUSES = new Set<JobStatus>([
  'queued',
  'submitting',
  'running',
  'cancelling',
  'succeeded',
  'failed',
  'cancelled',
  'skipped_upstream_failed',
]);

const TERMINAL_WORKFLOW_STATUSES = new Set<WorkflowJob['status']>(['completed', 'error', 'cancelled', 'waiting']);

function validIsoString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return Number.isFinite(Date.parse(trimmed)) ? trimmed : undefined;
}

function isStitchSentinelNodeId(nodeId: string | null | undefined): boolean {
  return nodeId === '__stitch__' || nodeId === '';
}

export function getJobCloudMeta(job: WorkflowJob): CloudJobMeta {
  const candidate = job as Partial<TaskQueueJob>;
  return {
    ...(typeof candidate.runId === 'string' && candidate.runId ? { runId: candidate.runId } : {}),
    ...(candidate.cloudStatus && CLOUD_JOB_STATUSES.has(candidate.cloudStatus)
      ? { cloudStatus: candidate.cloudStatus }
      : {}),
    ...(candidate.errorCode !== undefined ? { errorCode: candidate.errorCode } : {}),
    ...(candidate.errorMessage !== undefined ? { errorMessage: candidate.errorMessage } : {}),
    ...(candidate.createdAt !== undefined ? { createdAt: candidate.createdAt } : {}),
    ...(candidate.upstreamTaskId !== undefined ? { upstreamTaskId: candidate.upstreamTaskId } : {}),
    ...(candidate.upstreamStatus !== undefined ? { upstreamStatus: candidate.upstreamStatus } : {}),
  };
}

/**
 * Defensively normalizes any WorkflowJob (local, SSE, or cloud stitch poll) so timestamps,
 * terminal `finishedAt`, `cancellable`, and sentinel `'__stitch__'` node IDs are always valid.
 */
export function normalizeWorkflowJob(job: WorkflowJob, nowIso = new Date().toISOString()): TaskQueueJob {
  const meta = getJobCloudMeta(job);
  const sentinelStitch = isStitchSentinelNodeId(job.nodeId);
  const kind: WorkflowJob['kind'] = sentinelStitch ? 'stitch' : (job.kind ?? 'node');
  const nodeId = sentinelStitch ? undefined : (job.nodeId || undefined);
  const isTerminal = TERMINAL_WORKFLOW_STATUSES.has(job.status);
  const startedAt =
    validIsoString(job.startedAt) ??
    validIsoString(meta.createdAt) ??
    nowIso;
  const finishedAt = isTerminal
    ? (validIsoString(job.finishedAt) ?? validIsoString(meta.createdAt) ?? validIsoString(job.startedAt) ?? nowIso)
    : undefined;
  const progress =
    typeof job.progress === 'number' && Number.isFinite(job.progress)
      ? Math.max(0, Math.min(100, job.progress))
      : job.status === 'completed'
        ? 100
        : job.status === 'queued'
          ? 0
          : 1;
  const runningStartedAt =
    validIsoString(job.runningStartedAt) ??
    (job.status === 'running' ? startedAt : undefined);

  return {
    ...job,
    ...meta,
    kind,
    nodeId,
    startedAt,
    finishedAt,
    ...(runningStartedAt ? { runningStartedAt } : {}),
    progress: job.status === 'completed' ? 100 : progress,
    cancellable: isTerminal ? false : (job.cancellable ?? true),
  };
}

/**
 * Maps a cloud `JobRow` (or an already-mapped `WorkflowJob` idempotently) into a normalized
 * `TaskQueueJob`, preserving server `createdAt`, `runId`, structured `errorCode`/`errorMessage`,
 * and normalizing `'__stitch__'` / `''` sentinel node IDs into `kind: 'stitch'`.
 */
export function workflowJob(row: JobRow, nowIso?: string): TaskQueueJob {
  const effectiveNow = typeof nowIso === 'string' && nowIso ? nowIso : new Date().toISOString();
  const rawStatus = row.status;
  const cloudStatus: JobStatus | undefined =
    row.cloudStatus && CLOUD_JOB_STATUSES.has(row.cloudStatus)
      ? row.cloudStatus
      : CLOUD_JOB_STATUSES.has(rawStatus as JobStatus)
        ? (rawStatus as JobStatus)
        : undefined;

  let mappedStatus: WorkflowJob['status'];
  switch (rawStatus) {
    case 'succeeded':
    case 'completed':
      mappedStatus = 'completed';
      break;
    case 'failed':
    case 'error':
      mappedStatus = 'error';
      break;
    case 'cancelled':
    case 'skipped_upstream_failed':
      mappedStatus = 'cancelled';
      break;
    case 'queued':
      mappedStatus = 'queued';
      break;
    case 'waiting':
      mappedStatus = 'waiting';
      break;
    case 'submitting':
    case 'running':
    case 'cancelling':
    default:
      mappedStatus = 'running';
      break;
  }

  const finished = TERMINAL_WORKFLOW_STATUSES.has(mappedStatus);
  const createdAt = validIsoString(row.createdAt) ?? validIsoString(row.runCreatedAt);
  const startedAt = validIsoString(row.startedAt) ?? createdAt ?? effectiveNow;
  // Preserve server recency when `/generation/jobs` omits `finishedAt` so reload history
  // never stamps older rows with later client clock times.
  const finishedAt = finished
    ? (validIsoString(row.finishedAt) ?? createdAt ?? validIsoString(row.startedAt) ?? effectiveNow)
    : undefined;
  const sentinelStitch = isStitchSentinelNodeId(row.nodeId);
  const kind: WorkflowJob['kind'] = sentinelStitch ? 'stitch' : (row.kind ?? 'node');
  const nodeId = sentinelStitch ? undefined : (row.nodeId || undefined);

  const errorCode = typeof row.errorCode === 'string' && row.errorCode.trim().length > 0
    ? row.errorCode.trim()
    : null;
  const errorMessage = typeof row.errorMessage === 'string' && row.errorMessage.trim().length > 0
    ? row.errorMessage.trim()
    : null;
  const detail = [errorCode, errorMessage].filter((v): v is string => Boolean(v)).join(': ');
  const existingError = typeof row.error === 'string' && row.error.trim().length > 0 ? row.error.trim() : undefined;
  const error = mappedStatus === 'error' ? (existingError ?? (detail || undefined)) : undefined;

  const progress =
    mappedStatus === 'completed'
      ? 100
      : typeof row.progress === 'number' && Number.isFinite(row.progress)
        ? Math.max(0, Math.min(100, row.progress))
        : finished
          ? 0
          : mappedStatus === 'queued'
            ? 0
            : 1;

  const cancellable =
    typeof row.cancellable === 'boolean'
      ? (finished ? false : row.cancellable)
      : (!finished && rawStatus !== 'cancelling' && rawStatus !== 'submitting');

  const runningStartedAt =
    validIsoString(row.runningStartedAt) ??
    (mappedStatus === 'running' ? startedAt : undefined);

  return {
    id: row.id,
    projectId: row.projectId,
    canvasId: row.canvasId,
    nodeId,
    kind,
    status: mappedStatus,
    progress,
    startedAt,
    finishedAt,
    ...(runningStartedAt ? { runningStartedAt } : {}),
    cancellable,
    ...(row.seq !== undefined ? { seq: row.seq } : {}),
    ...(row.queueAhead !== undefined ? { queueAhead: row.queueAhead } : {}),
    ...(row.queueReason !== undefined ? { queueReason: row.queueReason } : {}),
    ...(row.workflowJobId !== undefined ? { workflowJobId: row.workflowJobId } : {}),
    ...(row.message !== undefined ? { message: row.message } : finished ? {} : { message: rawStatus }),
    ...(error ? { error } : {}),
    ...(row.runCreatedAt ? { runCreatedAt: row.runCreatedAt } : {}),
    ...(row.runId ? { runId: row.runId } : {}),
    ...(cloudStatus ? { cloudStatus } : {}),
    ...(errorCode ? { errorCode } : {}),
    ...(errorMessage ? { errorMessage } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(row.upstreamTaskId ? { upstreamTaskId: row.upstreamTaskId } : {}),
    ...(row.upstreamStatus ? { upstreamStatus: row.upstreamStatus } : {}),
  };
}

export function isTerminalWorkflowJobStatus(status: WorkflowJob['status']): boolean {
  return status === 'completed' || status === 'error' || status === 'cancelled' || status === 'waiting';
}

export function isSettledTransferPendingJob(
  job: Pick<TaskQueueJob, 'status' | 'errorCode' | 'cloudStatus'> | undefined | null,
): boolean {
  if (!job || job.status !== 'running') return false;
  return isSettledTransferPending(job.errorCode, job.cloudStatus ?? job.status);
}

export function normalizeCloudStitchJob(
  raw: Partial<WorkflowJob> & Pick<WorkflowJob, 'id' | 'projectId' | 'canvasId' | 'status'>,
  fallback: { startedAt: string; nodeId?: string },
  nowIso = new Date().toISOString(),
): WorkflowJob {
  const startedAt = typeof raw.startedAt === 'string' && raw.startedAt.trim()
    ? raw.startedAt
    : fallback.startedAt || nowIso;
  const terminal = isTerminalWorkflowJobStatus(raw.status);
  const finishedAt = typeof raw.finishedAt === 'string' && raw.finishedAt.trim()
    ? raw.finishedAt
    : terminal
      ? nowIso
      : undefined;
  const candidateNodeId = raw.nodeId ?? fallback.nodeId;
  const nodeId = isStitchSentinelNodeId(candidateNodeId) ? undefined : candidateNodeId;
  return {
    ...raw,
    nodeId,
    kind: raw.kind ?? 'stitch',
    progress: typeof raw.progress === 'number' ? raw.progress : raw.status === 'completed' ? 100 : 0,
    startedAt,
    ...(finishedAt ? { finishedAt } : {}),
    cancellable: terminal ? false : (raw.cancellable ?? true),
  };
}

// Exceeds worker-media's default OPENTV_FFMPEG_TIMEOUT_MS (15 min) with headroom for queue/I/O.
export const DEFAULT_CLOUD_STITCH_TIMEOUT_MS = 20 * 60_000;

function pause(signal: AbortSignal, delay: number) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(done, delay);
    function done() {
      signal.removeEventListener('abort', done);
      clearTimeout(timer);
      if (signal.aborted) reject(signal.reason);
      else resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

function isRetryablePollError(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof ApiError && error.status >= 500);
}

export async function pollCloudStitch(
  read: CloudRequest,
  statusPath: string,
  initialJob: WorkflowJob,
  opts: {
    signal?: AbortSignal;
    reportJob?: (job: WorkflowJob, expired?: boolean) => void;
    locale?: Locale;
    intervalMs?: number;
    timeoutMs?: number;
    maxTransientFailures?: number;
  } = {},
): Promise<{ job: WorkflowJob; asset?: AssetItem }> {
  const {
    signal,
    reportJob,
    intervalMs = 1200,
    timeoutMs = DEFAULT_CLOUD_STITCH_TIMEOUT_MS,
    maxTransientFailures = 5,
  } = opts;
  const fallback = { startedAt: initialJob.startedAt, nodeId: initialJob.nodeId };
  const deadline = new AbortController();
  const timeoutError = new ApiError('Cloud stitch timed out', 504);
  const timer = timeoutMs > 0
    ? setTimeout(() => deadline.abort(timeoutError), timeoutMs)
    : (deadline.abort(timeoutError), undefined);
  const pollSignal = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
  let lastJob = initialJob;
  let consecutiveFailures = 0;

  try {
    for (;;) {
      if (signal?.aborted) throw signal.reason;
      if (deadline.signal.aborted) {
        reportJob?.(lastJob, true);
        throw timeoutError;
      }
      try {
        await pause(pollSignal, Math.min(intervalMs * (1 + consecutiveFailures), 10_000));
      } catch (error) {
        if (signal?.aborted) throw error;
        if (deadline.signal.aborted) {
          reportJob?.(lastJob, true);
          throw timeoutError;
        }
        throw error;
      }
      if (signal?.aborted) throw signal.reason;
      if (deadline.signal.aborted) {
        reportJob?.(lastJob, true);
        throw timeoutError;
      }

      let snap: { job: WorkflowJob; asset?: AssetItem };
      try {
        snap = await read<{ job: WorkflowJob; asset?: AssetItem }>(statusPath, {
          cache: 'no-store',
          signal: pollSignal,
        });
        if (signal?.aborted) throw signal.reason;
        consecutiveFailures = 0;
      } catch (error) {
        if (signal?.aborted) throw error;
        if (deadline.signal.aborted) {
          reportJob?.(lastJob, true);
          throw timeoutError;
        }
        if (error instanceof Error && error.name === 'AbortError') throw error;
        if (error instanceof ApiError && error.status === 404) {
          reportJob?.(lastJob, true);
          throw error;
        }
        if (isRetryablePollError(error) && ++consecutiveFailures <= maxTransientFailures) {
          continue;
        }
        // Evict the unconfirmed local entry instead of synthesizing a sticky terminal error
        // with finishedAt, so a still-running server stitch is not permanently masked by
        // updateJob's previous.finishedAt guard when later SSE/listJobs snapshots arrive.
        reportJob?.(lastJob, true);
        throw error;
      }

      const normalizedJob = normalizeCloudStitchJob(snap.job, fallback);
      if (normalizedJob.status === 'error') {
        normalizedJob.error = (opts.locale === 'zh-CN' ? cloudZh : cloudEn).stitchFailed;
      }
      lastJob = normalizedJob;
      reportJob?.(normalizedJob);
      if (normalizedJob.status === 'completed') {
        return { job: normalizedJob, asset: snap.asset };
      }
      if (normalizedJob.status === 'error') {
        throw new ApiError(normalizedJob.error ?? cloudEn.stitchFailed, 500, { code: 'MEDIA_STITCH_FAILED' });
      }
      if (normalizedJob.status === 'cancelled') {
        throw new JobCancelledError(normalizedJob.error || 'Export cancelled');
      }
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export type Submission = {
  jobId: string; kind?: string; analysisId?: string; runId?: string;
  itemId?: string; modelUsed?: string; description?: string;
};

// A status-only snapshot must be resolved against the exact submitted material,
// proposal or run, even if a different one is already the most recent.
async function readAdaptResult(read: CloudRequest, submission: Submission, signal: AbortSignal) {
  const { kind, jobId, itemId, analysisId, runId } = submission;
  if (kind === 'adapt_cast_generate') {
    if (!itemId || itemId !== 'cast-' + jobId) return;
    const { items } = await read<{ items: RemakeLibraryItem[] }>('/remake/library?itemId=' + encodeURIComponent(itemId),
      { signal, cache: 'no-store' });
    signal.throwIfAborted();
    const item = items?.find(i => i.id === itemId && i.materialId === itemId);
    if (!item?.imageUrl) return;
    const description = submission.description ?? '';
    return {
      item: { ...item, prompt: description }, modelUsed: submission.modelUsed ?? '',
      member: { id: itemId, libraryItemId: itemId, name: item.name, description, photoUrl: item.imageUrl,
        source: 'generated', createdAt: new Date().toISOString() },
    };
  }
  if (kind === 'adapt_revise_shot' && analysisId && runId) {
    const path = '/remake/adapt/' + encodeURIComponent(analysisId) + '/runs/' + encodeURIComponent(runId)
      + '/proposals/' + encodeURIComponent(jobId);
    const result = await read<Submission & { proposal: { summary: string; action: string; prompt: string } }>(
      path, { signal, cache: 'no-store' });
    signal.throwIfAborted();
    if (result.jobId !== jobId || result.analysisId !== analysisId || result.runId !== runId) return;
    const { proposal } = result;
    if (proposal?.summary && proposal.action && proposal.prompt) return { proposal };
    return;
  }
  if (!analysisId || !runId || !kind || ![
    'adapt_analyze', 'adapt_regenerate_suggestions', 'adapt_draft_script', 'adapt_replan',
  ].includes(kind)) return;
  const path = '/remake/adapt/' + encodeURIComponent(analysisId) + '?runId=' + encodeURIComponent(runId);
  const { analysis, draft, activeRunId } = await read<AdaptSessionDetail>(path, { signal, cache: 'no-store' });
  signal.throwIfAborted();
  if (analysis?.id !== analysisId || activeRunId !== runId) return;
  if (kind === 'adapt_analyze') return { analysis, reused: false };
  if (kind === 'adapt_regenerate_suggestions') {
    if (Array.isArray(analysis.suggestions)) return { suggestions: analysis.suggestions, modelUsed: analysis.modelUsed };
    return;
  }
  if (draft?.runId === runId && draft.analysisId === analysisId) return { draft };
}

type Snapshot<T> = { status: JobStatus; errorCode?: string | null; errorMessage?: string | null; result?: T; result_payload?: T; job?: JobRow };

// Adapt screens translate terminal failures from codes only, including legacy snapshots.
export class AdaptJobError extends ApiError {
  constructor(kind?: string, code?: string | null) {
    const videoOnly = code === 'ADAPT_ANALYSIS_FAILED' && kind !== 'adapt_analyze';
    super('', 500, { code: videoOnly || !code ? 'GENERATION_FAILED' : code });
  }
}

export async function pollCloudResult<T>(
  read: CloudRequest, submission: Submission, signal: AbortSignal, interval = 1000, onTerminal?: () => void,
) {
  if (!submission?.jobId) throw new Error('Missing job ID');
  const path = '/generation/jobs/' + encodeURIComponent(submission.jobId);
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(60 * 60 * 1000)]);
  // Project SSE is advisory. Recover the accepted job and its exact result via GET
  // even when a gateway restart drops the stream and an in-flight read together.
  const retryRead: CloudRequest = async <T>(path: string, init?: RequestInit) => {
    for (let attempt = 0; ; attempt++) {
      init?.signal?.throwIfAborted();
      try {
        return await read<T>(path, init);
      } catch (error) {
        const transient = error instanceof TypeError || (error instanceof ApiError && error.status >= 500);
        if (!transient || attempt >= 3 || init?.signal?.aborted) throw error;
        await pause(lifetime, interval * (attempt + 1));
      }
    }
  };
  for (;;) {
    lifetime.throwIfAborted();
    const snapshot = await retryRead<Snapshot<T>>(path, { signal: lifetime, cache: 'no-store' });
    lifetime.throwIfAborted();
    const status = snapshot.job?.status ?? snapshot.status;
    if (status === 'cancelled' || status === 'failed' || status === 'skipped_upstream_failed') onTerminal?.();
    if (status === 'cancelled') throw new JobCancelledError();
    if (status === 'succeeded') {
      const result = snapshot.result ?? snapshot.result_payload ?? await readAdaptResult(retryRead, submission, lifetime);
      if (result === undefined) throw new Error('Missing job result');
      if (submission.kind === 'adapt_draft_script') {
        const draft = (result as Pick<AdaptSessionDetail, 'draft'>)?.draft;
        if (!draft || draft.analysisId !== submission.analysisId || draft.runId !== submission.runId) {
          throw new Error('Mismatched draft result');
        }
      }
      onTerminal?.();
      return result as T;
    }
    if (!['queued', 'running', 'submitting', 'cancelling'].includes(status)) {
      throw new AdaptJobError(submission.kind, snapshot.errorCode ?? snapshot.job?.errorCode);
    }
    await pause(lifetime, interval);
  }
}

// A lost GET does not imply a failed draft. Retain the accepted job across
// reloads and user retries, without storing prompts or replaying its POST.
export function draftTracker(
  read: CloudRequest, workspace: string, analysisId: string, from: string | null, signal: AbortSignal, interval = 1000,
) {
  const key = (run: string | null) => JSON.stringify(['opentv-draft', workspace, analysisId, run]);
  type Ticket = Submission & { from: string | null; expires: number };
  function watch<T>(ticket: Ticket, save: boolean) {
    const { kind, jobId, runId } = ticket;
    if (kind !== 'adapt_draft_script' || ticket.analysisId !== analysisId || !runId ||
        ![jobId, runId].every(id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id))) return;
    const keys = new Set([key(ticket.from), key(runId)]);
    if (save) {
      try {
        for (const k of keys) sessionStorage.setItem(k, JSON.stringify(ticket));
      } catch { /* Polling still works without storage. */ }
    }
    return pollCloudResult<T>(read, ticket, signal, interval, () => {
      try {
        for (const k of keys) {
          if (JSON.parse(sessionStorage.getItem(k) ?? 'null')?.jobId === jobId) sessionStorage.removeItem(k);
        }
      } catch { /* Optional storage. */ }
    });
  }
  return {
    accept<T>(job: Submission) {
      const { kind, jobId, runId, analysisId } = job;
      return watch<T>({ kind, jobId, runId, analysisId, from, expires: Date.now() + 3600000 }, true);
    },
    resume<T>() {
      if (signal.aborted) return;
      try {
        const ticket: Ticket | null = JSON.parse(sessionStorage.getItem(key(from)) ?? 'null');
        if (ticket && (ticket.from === from || ticket.runId === from) && ticket.expires > Date.now()) {
          return watch<T>(ticket, false);
        }
      } catch { /* Optional storage. */ }
    },
  };
}

export type CloudQuoteBatch = {
  canvasId: string;
  expectedRevision: string;
  batchId: string;
  nodeId?: string;
  nodeIds?: string[];
};
export type CloudQuoteCard = {
  quoteId: string;
  baselineCost: string;
  baselineCostUsd?: number;
  retakeCap: string;
  retakeCapUsd?: number;
  usageBilledTextNodeCount?: number;
  nodeId?: string;
  nodeIds?: string[];
  pricedNodeIds?: string[];
};
export async function previewQuote(
  request: CloudRequest, project: string, batch: CloudQuoteBatch, signal: AbortSignal,
) {
  const path = '/projects/' + encodeURIComponent(project) + '/quote-confirmations';
  const card = await request<CloudQuoteCard>(path, { method: 'POST', body: JSON.stringify(batch), signal });
  signal.throwIfAborted();
  if (!card.quoteId || !/^\d+$/.test(card.baselineCost) || !/^\d+$/.test(card.retakeCap)) throw new Error('Invalid quote');
  return card;
}

export async function quoteBatch(
  request: CloudRequest, project: string, batch: CloudQuoteBatch, signal: AbortSignal,
  approve: (card: CloudQuoteCard) => Promise<boolean>,
) {
  const path = '/projects/' + encodeURIComponent(project) + '/quote-confirmations';
  const init = { method: 'POST', body: JSON.stringify(batch), signal };
  const card = await previewQuote(request, project, batch, signal);
  if (!await approve(card)) return;
  signal.throwIfAborted();
  // Confirmation creates the run. Never submit another paid run on a lost acknowledgement.
  return request<{ executedRunId: string }>(path + '/' + encodeURIComponent(card.quoteId) + '/confirm', init);
}
