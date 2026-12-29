import { cloudErrorCode, failureMessage, sameRunOutcomePriority } from './cloudFailures.ts';
import { isUnconfirmedGeneration } from '../../../../../packages/opentv-shared/generation-outcome.ts';
import { mediaLimitMessage } from '../../../../../packages/opentv-shared/media-limit.ts';
import type {
  CanvasDocument,
  CanvasNode,
  CanvasNodeData,
  NodeStatus,
  WorkflowJob,
} from '../../../../../packages/opentv-shared/types.ts';
import {
  getJobCloudMeta,
  normalizeWorkflowJob,
  type TaskQueueJob,
} from '../api/cloudJobs.ts';
import { unconfirmedResult } from '../i18n/cloud.ts';
import { outputPolicyNotice } from '../i18n/content-policy.ts';
import type { Locale } from '../i18n/locale.ts';
import { getTaskQueueCopy } from '../i18n/task-queue.ts';
import { formatUserError, type UserErrorCode } from '../utils/errorDisplay.ts';
import { resolveCloudSelectionBatch } from './cloudBatchSelection.ts';

export type { TaskQueueJob };

export type QueueMediaType = 'image' | 'video' | 'audio' | '3d' | 'other';
export type QueueStatusFilter = 'all' | 'active' | 'completed' | 'failed';
export type QueueMediaFilter = 'all' | QueueMediaType;

export const QUEUE_MEDIA_ORDER: readonly QueueMediaType[] = ['image', 'video', 'audio', '3d', 'other'];
export const MAX_FINISHED_JOBS_RETAINED = 200;

export const SMOOTH_PROGRESS_TAU_MS: Record<QueueMediaType, number> = {
  image: 12_000,
  audio: 10_000,
  video: 45_000,
  '3d': 20_000,
  other: 15_000,
};

const TERMINAL_STATUSES = new Set<WorkflowJob['status']>(['completed', 'error', 'cancelled', 'waiting']);

export function safeTimestampMs(iso: string | null | undefined): number {
  if (typeof iso !== 'string' || !iso) return 0;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function compareIsoDesc(a: string | null | undefined, b: string | null | undefined): number {
  const diff = safeTimestampMs(b) - safeTimestampMs(a);
  if (diff !== 0) return diff;
  return (b ?? '').localeCompare(a ?? '');
}

export function compareIsoAsc(a: string | null | undefined, b: string | null | undefined): number {
  const diff = safeTimestampMs(a) - safeTimestampMs(b);
  if (diff !== 0) return diff;
  return (a ?? '').localeCompare(b ?? '');
}

export function jobStatusRank(status: WorkflowJob['status']): number {
  switch (status) {
    case 'queued':
      return 0;
    case 'waiting':
      return 1;
    case 'running':
      return 2;
    case 'completed':
    case 'error':
    case 'cancelled':
      return 3;
  }
}

export function isActiveJobStatus(status: WorkflowJob['status']): boolean {
  return status === 'running' || status === 'queued';
}

export function isSkippedUpstreamJob(job: WorkflowJob): boolean {
  return getJobCloudMeta(job).cloudStatus === 'skipped_upstream_failed';
}

function nodeScopeKey(projectId: string, canvasId: string, nodeId: string): string {
  return `${projectId}\u0000${canvasId}\u0000${nodeId}`;
}

function terminalRecencyIso(job: TaskQueueJob): string {
  const meta = getJobCloudMeta(job);
  return job.finishedAt ?? meta.createdAt ?? job.startedAt;
}

function compareTerminalJobsNewestFirst(a: TaskQueueJob, b: TaskQueueJob): number {
  const recencyDiff = compareIsoDesc(terminalRecencyIso(a), terminalRecencyIso(b));
  if (recencyDiff !== 0) return recencyDiff;
  const createdDiff = compareIsoDesc(
    getJobCloudMeta(a).createdAt ?? a.startedAt,
    getJobCloudMeta(b).createdAt ?? b.startedAt,
  );
  if (createdDiff !== 0) return createdDiff;
  return a.id.localeCompare(b.id);
}

function retainFinishedJobs(finished: TaskQueueJob[]): TaskQueueJob[] {
  const sorted = [...finished].sort(compareTerminalJobsNewestFirst);

  if (sorted.length <= MAX_FINISHED_JOBS_RETAINED) return sorted;

  const kept = new Set<string>();
  const result: TaskQueueJob[] = [];

  // Always retain the latest terminal job per node so 30+ node canvases never drop failure markers.
  const latestPerNode = new Set<string>();
  for (const job of sorted) {
    if (!job.nodeId) continue;
    const key = nodeScopeKey(job.projectId, job.canvasId, job.nodeId);
    if (!latestPerNode.has(key)) {
      latestPerNode.add(key);
      kept.add(job.id);
      result.push(job);
    }
  }

  for (const job of sorted) {
    if (result.length >= MAX_FINISHED_JOBS_RETAINED) break;
    if (kept.has(job.id)) continue;
    kept.add(job.id);
    result.push(job);
  }

  return result.sort(compareTerminalJobsNewestFirst);
}

function mergeTwoJobVersions(
  previous: TaskQueueJob,
  incoming: TaskQueueJob,
  nowIso: string,
): TaskQueueJob | null {
  const hasSeq = typeof incoming.seq === 'number' && typeof previous.seq === 'number';
  if (hasSeq) {
    if (incoming.seq! < previous.seq!) return null;
    if (previous.finishedAt && !incoming.finishedAt) return null;
  } else {
    const prevRank = jobStatusRank(previous.status);
    const nextRank = jobStatusRank(incoming.status);
    // Never regress a terminal job to an active one.
    if (previous.finishedAt && !incoming.finishedAt) return null;
    // Never drop a strictly higher status rank (e.g. queued@10% -> running@1%, or running -> error@0%).
    if (nextRank < prevRank) return null;
    if (nextRank === prevRank && !incoming.finishedAt && previous.progress > incoming.progress) {
      return null;
    }
  }

  const prevMeta = getJobCloudMeta(previous);
  const nextMeta = getJobCloudMeta(incoming);

  // Preserve the earliest valid startedAt so poll/SSE ticks never reset elapsed timers.
  const serverCreated = nextMeta.createdAt ?? prevMeta.createdAt;
  const startedCandidates = [serverCreated, previous.startedAt, incoming.startedAt]
    .filter((v): v is string => typeof v === 'string' && safeTimestampMs(v) > 0);
  const startedAt =
    startedCandidates.length > 0
      ? startedCandidates.reduce((earliest, cur) =>
          safeTimestampMs(cur) < safeTimestampMs(earliest) ? cur : earliest,
        )
      : previous.startedAt || incoming.startedAt || nowIso;

  // Sticky runningStartedAt: once a job enters running, keep its original running timestamp.
  let runningStartedAt = previous.runningStartedAt ?? incoming.runningStartedAt;
  if (incoming.status === 'running') {
    if (previous.status === 'queued' && !previous.runningStartedAt) {
      runningStartedAt = nowIso;
    } else if (!runningStartedAt) {
      runningStartedAt = startedAt;
    }
  }

  const isTerminal = TERMINAL_STATUSES.has(incoming.status);
  const finishedAt = isTerminal
    ? (previous.finishedAt ?? incoming.finishedAt ?? nowIso)
    : undefined;

  return {
    ...previous,
    ...incoming,
    kind: previous.kind === 'stitch' && incoming.kind === 'node' ? 'stitch' : incoming.kind,
    nodeId: incoming.nodeId ?? previous.nodeId,
    startedAt,
    finishedAt,
    ...(runningStartedAt ? { runningStartedAt } : {}),
    runId: nextMeta.runId ?? prevMeta.runId,
    createdAt: serverCreated ?? undefined,
    cloudStatus: nextMeta.cloudStatus ?? prevMeta.cloudStatus,
    errorCode:
      incoming.status === 'error'
        ? (nextMeta.errorCode ?? prevMeta.errorCode)
        : incoming.status === 'running'
          ? (nextMeta.errorCode !== undefined ? nextMeta.errorCode : (nextMeta.cloudStatus ? undefined : prevMeta.errorCode))
          : undefined,
    errorMessage:
      incoming.status === 'error'
        ? (nextMeta.errorMessage ?? prevMeta.errorMessage)
        : incoming.status === 'running'
          ? (nextMeta.errorMessage !== undefined ? nextMeta.errorMessage : (nextMeta.cloudStatus ? undefined : prevMeta.errorMessage))
          : undefined,
    upstreamTaskId: nextMeta.upstreamTaskId ?? prevMeta.upstreamTaskId,
    upstreamStatus: nextMeta.upstreamStatus ?? prevMeta.upstreamStatus,
    cancellable: isTerminal ? false : incoming.cancellable,
  };
}

/**
 * Pure atomic single-job update used by `useAppStore.updateJob`.
 */
export function mergeJobUpdate(
  existingJobs: readonly WorkflowJob[],
  rawIncoming: WorkflowJob,
  expired = false,
  nowIso = new Date().toISOString(),
): TaskQueueJob[] {
  if (!rawIncoming || typeof rawIncoming.id !== 'string') {
    return existingJobs.map((j) => normalizeWorkflowJob(j, nowIso));
  }
  if (expired) {
    return existingJobs
      .filter((j) => j.id !== rawIncoming.id)
      .map((j) => normalizeWorkflowJob(j, nowIso));
  }

  const previousRaw = existingJobs.find((j) => j.id === rawIncoming.id);
  const incomingWithLiveFinish =
    previousRaw &&
    !previousRaw.finishedAt &&
    TERMINAL_STATUSES.has(rawIncoming.status) &&
    !rawIncoming.finishedAt
      ? { ...rawIncoming, finishedAt: nowIso }
      : rawIncoming;
  const incoming = normalizeWorkflowJob(incomingWithLiveFinish, nowIso);
  const merged = previousRaw
    ? mergeTwoJobVersions(normalizeWorkflowJob(previousRaw, nowIso), incoming, nowIso)
    : incoming;

  if (!merged) {
    return existingJobs.map((j) => normalizeWorkflowJob(j, nowIso));
  }

  const others = existingJobs
    .filter((j) => j.id !== incoming.id)
    .map((j) => normalizeWorkflowJob(j, nowIso));
  const combined = [merged, ...others];
  const sameProject = combined.filter((j) => j.projectId === merged.projectId);
  const otherProjects = combined.filter((j) => j.projectId !== merged.projectId);
  const active = sameProject.filter((j) => !j.finishedAt);
  const finished = retainFinishedJobs(sameProject.filter((j) => Boolean(j.finishedAt)));
  return [...active, ...finished, ...otherProjects];
}

/**
 * Pure atomic snapshot merge for `api.listJobs(projectId)` so 500-row hydrations execute
 * in a single Zustand `setState`, preserve sticky `runningStartedAt` / `startedAt`, and
 * keep unrelated project jobs intact.
 */
export function mergeJobSnapshot(
  existingJobs: readonly WorkflowJob[],
  projectId: string,
  incomingRows: readonly WorkflowJob[],
  nowIso = new Date().toISOString(),
): TaskQueueJob[] {
  const otherProjects: TaskQueueJob[] = [];
  const existingForProject = new Map<string, TaskQueueJob>();
  for (const job of existingJobs) {
    const normalized = normalizeWorkflowJob(job, nowIso);
    if (normalized.projectId !== projectId) {
      otherProjects.push(normalized);
    } else {
      existingForProject.set(normalized.id, normalized);
    }
  }

  const incomingIds = new Set<string>();
  const mergedProjectJobs: TaskQueueJob[] = [];
  for (const raw of incomingRows) {
    if (!raw || typeof raw.id !== 'string') continue;
    const normalized = normalizeWorkflowJob(raw, nowIso);
    if (incomingIds.has(normalized.id)) continue;
    incomingIds.add(normalized.id);
    const prev = existingForProject.get(normalized.id);
    if (prev) {
      const merged = mergeTwoJobVersions(prev, normalized, nowIso);
      mergedProjectJobs.push(merged ?? prev);
    } else {
      mergedProjectJobs.push(normalized);
    }
  }

  // Keep in-flight local/client-polled stitch or export jobs that may not be present in `/generation/jobs` yet.
  for (const prev of existingForProject.values()) {
    if (incomingIds.has(prev.id)) continue;
    if (!prev.finishedAt && (prev.kind === 'stitch' || prev.kind === 'export')) {
      mergedProjectJobs.push(prev);
    }
  }

  const active = mergedProjectJobs.filter((j) => !j.finishedAt);
  const finished = retainFinishedJobs(mergedProjectJobs.filter((j) => Boolean(j.finishedAt)));
  return [...active, ...finished, ...otherProjects];
}

/**
 * Classifies a job into a user-facing media type (`image` | `video` | `audio` | `3d` | `other`).
 */
export function classifyJobMediaType(
  job: WorkflowJob,
  node?: Pick<CanvasNode, 'type'>,
): QueueMediaType {
  if (node) {
    switch (node.type) {
      case 'image':
        return 'image';
      case 'video':
      case 'editor':
        return 'video';
      case 'audio':
        return 'audio';
      case 'stage3d':
        return '3d';
      case 'text':
      case 'script':
      case 'director':
        return 'other';
    }
  }
  if (
    job.kind === 'stitch' ||
    job.kind === 'export' ||
    Boolean(job.videoTask) ||
    Boolean(job.videoDispatch) ||
    job.queueReason === 'video_slot'
  ) {
    return 'video';
  }
  if (job.kind === 'director' || job.kind === 'sculta-build' || job.kind === 'sculta-render') {
    return '3d';
  }
  return 'other';
}

export interface SmoothProgressResult {
  percent: number;
  isSimulated: boolean;
  stage: 'queued' | 'running' | 'completed' | 'error' | 'cancelled';
}

/**
 * Pure deterministic smooth progress engine (testable with fake clocks).
 * - `queued` -> 0%
 * - `completed` -> 100%
 * - `error` / `cancelled` -> 0% (stops immediately)
 * - `running`:
 *   - Real granular backend progress (`1 < raw < 100`): trusts real progress monotonically up to 99%.
 *   - Sentinel progress (`raw <= 1`): asymptotic ease-out curve 1% -> 95%, monotonic >= highWater.
 */
export function computeSmoothProgress(input: {
  job: Pick<WorkflowJob, 'status' | 'progress' | 'startedAt' | 'runningStartedAt'>;
  mediaType: QueueMediaType;
  nowMs: number;
  highWater?: number;
}): SmoothProgressResult {
  const { job, mediaType, nowMs, highWater } = input;
  if (job.status === 'completed') {
    return { percent: 100, isSimulated: false, stage: 'completed' };
  }
  if (job.status === 'error') {
    return { percent: 0, isSimulated: false, stage: 'error' };
  }
  if (job.status === 'cancelled') {
    return { percent: 0, isSimulated: false, stage: 'cancelled' };
  }
  if (job.status === 'queued' || job.status === 'waiting') {
    return { percent: 0, isSimulated: false, stage: 'queued' };
  }

  const raw = typeof job.progress === 'number' && Number.isFinite(job.progress) ? job.progress : 0;
  const floorWater =
    typeof highWater === 'number' && Number.isFinite(highWater)
      ? Math.min(99, Math.max(1, Math.floor(highWater)))
      : 1;

  if (raw > 1 && raw < 100) {
    const pct = Math.min(99, Math.max(floorWater, Math.round(raw)));
    return { percent: pct, isSimulated: false, stage: 'running' };
  }

  const startMs =
    safeTimestampMs(job.runningStartedAt) ||
    safeTimestampMs(job.startedAt) ||
    nowMs;
  const elapsedMs = Math.max(0, nowMs - startMs);
  const tauMs = SMOOTH_PROGRESS_TAU_MS[mediaType] ?? SMOOTH_PROGRESS_TAU_MS.other;
  const eased = 1 + 94 * (1 - Math.exp(-elapsedMs / tauMs));
  const simulated = Math.min(95, Math.max(1, Math.floor(eased)));
  const monotonic = Math.min(99, Math.max(floorWater, simulated));
  return { percent: monotonic, isSimulated: true, stage: 'running' };
}

export function normalizeCloudErrorCode(job: WorkflowJob): string | undefined {
  return cloudErrorCode(getJobCloudMeta(job));
}

export function extractActionableErrorCode(job: WorkflowJob): UserErrorCode | undefined {
  const code = normalizeCloudErrorCode(job);
  switch (code) {
    case 'insufficient_balance':
    case 'tier_limit_exceeded':
    case 'auth_expired':
    case 'rate_limited':
    case 'video_concurrency_limit_exceeded':
      return code;
    default:
      return undefined;
  }
}

export function formatQueueJobError(job: WorkflowJob, locale: Locale): string {
  const copy = getTaskQueueCopy(locale);
  const isZh = locale === 'zh-CN';
  if (isSkippedUpstreamJob(job)) {
    return copy.skippedUpstream;
  }
  const code = normalizeCloudErrorCode(job);
  const limit = mediaLimitMessage(code, isZh);
  if (limit) return limit;

  switch (code) {
    case 'generation_result_unconfirmed':
      return unconfirmedResult[locale];
    case 'content_policy':
      return copy.errors.contentPolicy;
    case 'input_policy_rejected':
      return copy.errors.inputPolicy;
    case 'output_policy_rejected':
      return outputPolicyNotice[locale];
    case 'invalid_resolution':
      return copy.errors.invalidResolution;
    case 'model_unpriced':
      return copy.errors.modelUnpriced;
    case 'missing_upstream_canvas':
    case 'editor_canvas_not_found':
      return copy.errors.missingCanvas;
    case 'missing_upstream_asset':
    case 'upstream_asset_not_found':
    case 'editor_no_video_clips':
    case 'editor_missing_upstream_media':
      return copy.errors.missingAsset;
    case 'quote_spec_unavailable':
      return failureMessage(getJobCloudMeta(job), locale);
    case 'quote_invalid':
      return copy.errors.quoteExpired;
    case 'membership_revoked':
      return copy.errors.accessLost;
    case 'auth_expired':
      return copy.errors.sessionExpired;
    case 'media_worker_unavailable':
    case 'media_stitch_enqueue_failed':
    case 'media_stitch_failed':
      return copy.errors.stitchFailed;
    case 'upstream_media_upload_failed':
      return copy.errors.uploadFailed;
    case 'generation_plan_missing':
      return copy.errors.planExpired;
  }

  const meta = getJobCloudMeta(job);
  if (meta.cloudStatus === 'failed') return copy.errors.generationFailed;
  const raw = meta.errorMessage || job.error || job.message || '';
  if (!raw) return copy.errors.generationFailed;
  return formatUserError(raw, locale, {
    errorCode: extractActionableErrorCode(job),
    context: 'node',
  });
}

function compareNodeJobsNewestFirst(a: TaskQueueJob, b: TaskQueueJob): number {
  const aMeta = getJobCloudMeta(a);
  const bMeta = getJobCloudMeta(b);
  // Use the same outcome priority as the canvas before breaking ties by ID.
  if (aMeta.runId && bMeta.runId && aMeta.runId === bMeta.runId) {
    const rankDiff = sameRunOutcomePriority(b) - sameRunOutcomePriority(a);
    if (rankDiff !== 0) return rankDiff;
    return a.id.localeCompare(b.id);
  }
  const aTime = aMeta.createdAt ?? a.finishedAt ?? a.startedAt;
  const bTime = bMeta.createdAt ?? b.finishedAt ?? b.startedAt;
  const timeDiff = compareIsoDesc(aTime, bTime);
  if (timeDiff !== 0) return timeDiff;
  const finishDiff = compareIsoDesc(a.finishedAt ?? a.startedAt, b.finishedAt ?? b.startedAt);
  if (finishDiff !== 0) return finishDiff;
  return a.id.localeCompare(b.id);
}

/**
 * Checks whether a failed job on a node has been superseded by a strictly newer completed
 * take or completed job.
 * Safeguard: NEVER treats `node.data.lastJobId !== failedJob.id` alone as resolved, because
 * retrying a node that already has an earlier completed take leaves `lastJobId` pointing to
 * the OLD completed job when the new retry fails!
 */
function isFailedJobSupersededByNodeOutput(
  node: CanvasNode,
  failedJob: TaskQueueJob,
  nodeJobs: readonly TaskQueueJob[],
): boolean {
  const failedMeta = getJobCloudMeta(failedJob);
  const failedServerTs = safeTimestampMs(failedMeta.createdAt ?? failedJob.finishedAt ?? failedJob.startedAt);
  const failedRunId = failedMeta.runId;

  const sameRunSiblingExists = Boolean(
    failedRunId &&
      nodeJobs.some((j) => {
        if (j.id === failedJob.id) return false;
        return getJobCloudMeta(j).runId === failedRunId;
      }),
  );

  // (1) If node.data.lastJobId points to a completed job in `nodeJobs` from a strictly newer run.
  const lastJobId = node.data.lastJobId;
  const matchedLastJob = lastJobId ? nodeJobs.find((j) => j.id === lastJobId) : undefined;
  if (matchedLastJob) {
    if (matchedLastJob.id === failedJob.id) return false;
    const lastMeta = getJobCloudMeta(matchedLastJob);
    // Never let a sibling job from the same batch run hide a partial batch failure.
    if (failedRunId && lastMeta.runId && lastMeta.runId === failedRunId) {
      return false;
    }
    if (matchedLastJob.status === 'completed') {
      const lastTs = safeTimestampMs(lastMeta.createdAt ?? matchedLastJob.finishedAt ?? matchedLastJob.startedAt);
      if (lastTs > 0 && failedServerTs > 0 && lastTs > failedServerTs) {
        return true;
      }
    }
    // `lastJobId` resolves to an older (or non-completed) known job; do not let older takes supersede.
    return false;
  }

  // (2) Never let a same-run sibling take (whose `take.createdAt` is always after run-level `r.created_at`)
  // supersede an active partial batch failure unless an unseen strictly newer `lastJobId` is present.
  const hasUnseenNewLastJobId = Boolean(lastJobId && lastJobId !== failedJob.id && !matchedLastJob);
  if (sameRunSiblingExists && !hasUnseenNewLastJobId) {
    return false;
  }

  // (3) Server-to-server ISO comparison when canvas output arrived ahead of the jobs list refresh.
  const takes = node.data.takeHistory ?? [];
  if (takes.length > 0 && failedMeta.createdAt) {
    let newestTakeMs = 0;
    for (const take of takes) {
      const ms = safeTimestampMs(take.createdAt);
      if (ms > newestTakeMs) newestTakeMs = ms;
    }
    if (newestTakeMs > 0 && failedServerTs > 0 && newestTakeMs > failedServerTs) {
      return true;
    }
  }

  return false;
}

export function nodeHasValidOutput(data: Pick<CanvasNodeData, 'outputAssets' | 'outputText' | 'scriptShots'>): boolean {
  return Boolean(
    (data.outputAssets && data.outputAssets.length > 0) ||
      (typeof data.outputText === 'string' && data.outputText.trim().length > 0) ||
      (data.scriptShots && data.scriptShots.length > 0),
  );
}

function persistedFailureMessage(data: CanvasNodeData, locale: Locale) {
  if (isUnconfirmedGeneration(data.errorCode)) return unconfirmedResult[locale];
  return data.errorMessage
    ? formatUserError(data.errorMessage, locale, { errorCode: data.errorCode, context: 'node' })
    : getTaskQueueCopy(locale).errors.generationFailed;
}

export function canRetryNode(params: {
  failedJob?: TaskQueueJob;
  node: Pick<CanvasNode, 'type' | 'data'> | undefined;
  effectiveStatus: NodeStatus;
  errorCode?: string;
  workspaceReadOnly?: boolean;
  isCloudMode?: boolean;
  canRunDirector?: boolean;
}): boolean {
  const { node, effectiveStatus, errorCode, workspaceReadOnly, isCloudMode, canRunDirector } = params;
  if (!node) return false;
  if (workspaceReadOnly) return false;
  if (effectiveStatus === 'running' || effectiveStatus === 'queued') return false;
  if (errorCode === 'auth_expired') return false;
  // A refreshed job can supersede an older unconfirmed code on the canvas.
  if (isUnconfirmedGeneration(params.failedJob ? params.failedJob.errorCode : errorCode)) return false;
  if (node.type === 'stage3d') return false;
  if (node.type === 'director' && isCloudMode && !canRunDirector) return false;
  return true;
}

export interface ProjectedNodeTaskState {
  nodeId: string;
  effectiveStatus: NodeStatus;
  activeJob?: TaskQueueJob;
  failedJob?: TaskQueueJob;
  errorMessage?: string;
  errorCode?: CanvasNodeData['errorCode'];
  hasPriorOutput: boolean;
  canRetry: boolean;
}

export interface UnresolvedFailureItem {
  key: string;
  jobId: string;
  nodeId: string;
  projectId: string;
  canvasId: string;
  mediaType: QueueMediaType;
  title: string;
  errorMessage: string;
  errorCode?: CanvasNodeData['errorCode'];
  timestamp: string;
  canRetry: boolean;
  synthetic: boolean;
  job?: TaskQueueJob;
}

export interface CanvasTaskProjection {
  nodeStates: Record<string, ProjectedNodeTaskState>;
  unresolvedFailures: UnresolvedFailureItem[];
  unresolvedFailedCount: number;
  activeJobCount: number;
  runningJobCount: number;
  queuedJobCount: number;
}

export interface ProjectCanvasTaskStateInput {
  projectId: string | null | undefined;
  canvasId: string | null | undefined;
  canvas: Pick<CanvasDocument, 'nodes' | 'edges'> | undefined;
  jobs: readonly WorkflowJob[];
  locale: Locale;
  workspaceReadOnly?: boolean;
  isCloudMode?: boolean;
  canRunDirector?: boolean;
}

export interface ProjectNodeTaskStateInput {
  node: Pick<CanvasNode, 'id' | 'type' | 'data'>;
  projectId: string | null | undefined;
  canvasId: string | null | undefined;
  jobs: readonly WorkflowJob[];
  locale: Locale;
  workspaceReadOnly?: boolean;
  isCloudMode?: boolean;
  canRunDirector?: boolean;
}

/**
 * Single-node O(jobs) projection sharing the exact SSOT precedence rules of
 * `projectCanvasTaskState` so individual `NodeFrame` instances avoid O(N^2) work
 * on 30+ node canvases.
 */
export function projectNodeTaskState(input: ProjectNodeTaskStateInput): ProjectedNodeTaskState {
  const {
    node,
    projectId,
    canvasId,
    jobs,
    locale,
    workspaceReadOnly = false,
    isCloudMode = false,
    canRunDirector = true,
  } = input;

  const hasPriorOutput = nodeHasValidOutput(node.data);

  if (!projectId || !canvasId) {
    const fallbackStatus = node.data.status ?? 'idle';
    const isErr = fallbackStatus === 'error';
    const actionableCode = isErr ? node.data.errorCode : undefined;
    return {
      nodeId: node.id,
      effectiveStatus: fallbackStatus,
      ...(isErr && (node.data.errorMessage || isUnconfirmedGeneration(actionableCode))
        ? { errorMessage: persistedFailureMessage(node.data, locale) }
        : {}),
      ...(actionableCode ? { errorCode: actionableCode } : {}),
      hasPriorOutput,
      canRetry: isErr
        ? canRetryNode({
            node,
            effectiveStatus: 'error',
            errorCode: actionableCode,
            workspaceReadOnly,
            isCloudMode,
            canRunDirector,
          })
        : false,
    };
  }

  const directJobs: TaskQueueJob[] = [];
  const canvasStitchJobs: TaskQueueJob[] = [];
  for (const raw of jobs) {
    if (raw.projectId !== projectId || raw.canvasId !== canvasId || raw.status === 'waiting') continue;
    const normalized = normalizeWorkflowJob(raw);
    if (normalized.nodeId === node.id) {
      directJobs.push(normalized);
    } else if (!normalized.nodeId && normalized.kind === 'stitch' && node.type === 'editor') {
      canvasStitchJobs.push(normalized);
    }
  }

  const candidateActiveJobs =
    node.type === 'editor' && canvasStitchJobs.length > 0
      ? [...directJobs, ...canvasStitchJobs]
      : directJobs;

  const activeJob =
    candidateActiveJobs.find((j) => !j.finishedAt && j.status === 'running') ??
    candidateActiveJobs.find((j) => !j.finishedAt && j.status === 'queued');

  if (activeJob) {
    return {
      nodeId: node.id,
      effectiveStatus: activeJob.status === 'queued' ? 'queued' : 'running',
      activeJob,
      hasPriorOutput,
      canRetry: false,
    };
  }

  const sortedHistory = [...directJobs].sort(compareNodeJobsNewestFirst);
  const latestJob = sortedHistory[0];

  if (latestJob && latestJob.status === 'error' && !isSkippedUpstreamJob(latestJob)) {
    const superseded = isFailedJobSupersededByNodeOutput(
      node as CanvasNode,
      latestJob,
      sortedHistory,
    );
    if (!superseded) {
      const actionableCode = extractActionableErrorCode(latestJob) ?? node.data.errorCode;
      const localizedError = formatQueueJobError(latestJob, locale);
      return {
        nodeId: node.id,
        effectiveStatus: 'error',
        failedJob: latestJob,
        errorMessage: localizedError,
        errorCode: actionableCode,
        hasPriorOutput,
        canRetry: canRetryNode({
          failedJob: latestJob,
          node,
          effectiveStatus: 'error',
          errorCode: actionableCode,
          workspaceReadOnly,
          isCloudMode,
          canRunDirector,
        }),
      };
    }
  }

  if (node.data.status === 'error' && !latestJob) {
    const actionableCode = node.data.errorCode;
    const localizedError = persistedFailureMessage(node.data, locale);
    return {
      nodeId: node.id,
      effectiveStatus: 'error',
      errorMessage: localizedError,
      errorCode: actionableCode,
      hasPriorOutput,
      canRetry: canRetryNode({
        node,
        effectiveStatus: 'error',
        errorCode: actionableCode,
        workspaceReadOnly,
        isCloudMode,
        canRunDirector,
      }),
    };
  }

  const fallbackStatus: NodeStatus =
    node.data.status === 'running' || node.data.status === 'queued'
      ? node.data.status
      : latestJob?.status === 'completed' || hasPriorOutput
        ? 'completed'
        : node.data.status ?? 'idle';

  return {
    nodeId: node.id,
    effectiveStatus: fallbackStatus,
    hasPriorOutput,
    canRetry: false,
  };
}

/**
 * Single Source of Truth (SSOT) projecting canvas node states, pinned failure items,
 * and SubBar queue indicator counts from `(canvas, jobs)`.
 */
export function projectCanvasTaskState(input: ProjectCanvasTaskStateInput): CanvasTaskProjection {
  const {
    projectId,
    canvasId,
    canvas,
    jobs,
    locale,
    workspaceReadOnly = false,
    isCloudMode = false,
    canRunDirector = true,
  } = input;

  const nodeStates: Record<string, ProjectedNodeTaskState> = {};
  const unresolvedFailures: UnresolvedFailureItem[] = [];

  if (!projectId) {
    return {
      nodeStates,
      unresolvedFailures,
      unresolvedFailedCount: 0,
      activeJobCount: 0,
      runningJobCount: 0,
      queuedJobCount: 0,
    };
  }

  const projectJobs = jobs
    .filter((j) => j.projectId === projectId && j.status !== 'waiting')
    .map((j) => normalizeWorkflowJob(j));

  const activeProjectJobs = projectJobs.filter((j) => isActiveJobStatus(j.status) && !j.finishedAt);
  const activeWorkflowIdsWithChildren = new Set<string>();
  for (const j of activeProjectJobs) {
    if (j.workflowJobId) activeWorkflowIdsWithChildren.add(j.workflowJobId);
  }
  const countedActiveJobs = activeProjectJobs.filter(
    (j) => !(j.kind === 'workflow' && activeWorkflowIdsWithChildren.has(j.id)),
  );
  const runningJobCount = countedActiveJobs.filter((j) => j.status === 'running').length;
  const queuedJobCount = countedActiveJobs.filter((j) => j.status === 'queued').length;
  const activeJobCount = countedActiveJobs.length;

  if (!canvas || !canvasId) {
    return {
      nodeStates,
      unresolvedFailures,
      unresolvedFailedCount: 0,
      activeJobCount,
      runningJobCount,
      queuedJobCount,
    };
  }

  const canvasJobs = projectJobs.filter((j) => j.canvasId === canvasId);
  const jobsByNode = new Map<string, TaskQueueJob[]>();
  const canvasLevelStitchJobs: TaskQueueJob[] = [];

  for (const job of canvasJobs) {
    if (job.nodeId) {
      const list = jobsByNode.get(job.nodeId);
      if (list) list.push(job);
      else jobsByNode.set(job.nodeId, [job]);
    } else if (job.kind === 'stitch') {
      canvasLevelStitchJobs.push(job);
    }
  }

  const activeCanvasStitch =
    canvasLevelStitchJobs.find((j) => !j.finishedAt && j.status === 'running') ??
    canvasLevelStitchJobs.find((j) => !j.finishedAt && j.status === 'queued');

  for (const node of canvas.nodes) {
    const directJobs = jobsByNode.get(node.id) ?? [];
    const nodeJobs =
      node.type === 'editor' && canvasLevelStitchJobs.length > 0
        ? [...directJobs, ...canvasLevelStitchJobs]
        : directJobs;

    const activeJob =
      nodeJobs.find((j) => !j.finishedAt && j.status === 'running') ??
      nodeJobs.find((j) => !j.finishedAt && j.status === 'queued') ??
      (node.type === 'editor' ? activeCanvasStitch : undefined);

    const hasPriorOutput = nodeHasValidOutput(node.data);

    if (activeJob) {
      const effectiveStatus: NodeStatus = activeJob.status === 'queued' ? 'queued' : 'running';
      nodeStates[node.id] = {
        nodeId: node.id,
        effectiveStatus,
        activeJob,
        hasPriorOutput,
        canRetry: false,
      };
      continue;
    }

    const sortedHistory = [...directJobs].sort(compareNodeJobsNewestFirst);
    const latestJob = sortedHistory[0];

    if (latestJob && latestJob.status === 'error' && !isSkippedUpstreamJob(latestJob)) {
      const superseded = isFailedJobSupersededByNodeOutput(node, latestJob, sortedHistory);
      if (!superseded) {
        const actionableCode = extractActionableErrorCode(latestJob) ?? node.data.errorCode;
        const localizedError = formatQueueJobError(latestJob, locale);
        const retryable = canRetryNode({
          failedJob: latestJob,
          node,
          effectiveStatus: 'error',
          errorCode: actionableCode,
          workspaceReadOnly,
          isCloudMode,
          canRunDirector,
        });
        nodeStates[node.id] = {
          nodeId: node.id,
          effectiveStatus: 'error',
          failedJob: latestJob,
          errorMessage: localizedError,
          errorCode: actionableCode,
          hasPriorOutput,
          canRetry: retryable,
        };
        unresolvedFailures.push({
          key: `job:${latestJob.id}`,
          jobId: latestJob.id,
          nodeId: node.id,
          projectId,
          canvasId,
          mediaType: classifyJobMediaType(latestJob, node),
          title: (node.data.label || node.id).trim(),
          errorMessage: localizedError,
          errorCode: actionableCode,
          timestamp: latestJob.finishedAt ?? latestJob.startedAt,
          canRetry: retryable,
          synthetic: false,
          job: latestJob,
        });
        continue;
      }
    }

    // Fallback to persisted node status (local mode, cold load before jobs hydrate, or persisted error).
    if (node.data.status === 'error' && !latestJob) {
      const actionableCode = node.data.errorCode;
      const localizedError = persistedFailureMessage(node.data, locale);
      const retryable = canRetryNode({
        node,
        effectiveStatus: 'error',
        errorCode: actionableCode,
        workspaceReadOnly,
        isCloudMode,
        canRunDirector,
      });
      nodeStates[node.id] = {
        nodeId: node.id,
        effectiveStatus: 'error',
        errorMessage: localizedError,
        errorCode: actionableCode,
        hasPriorOutput,
        canRetry: retryable,
      };
      unresolvedFailures.push({
        key: `node-err:${node.id}`,
        jobId: `node-err:${node.id}`,
        nodeId: node.id,
        projectId,
        canvasId,
        mediaType: classifyJobMediaType(
          {
            id: `node-err:${node.id}`,
            projectId,
            canvasId,
            nodeId: node.id,
            kind: 'node',
            status: 'error',
            progress: 0,
            startedAt: '',
          },
          node,
        ),
        title: (node.data.label || node.id).trim(),
        errorMessage: localizedError,
        errorCode: actionableCode,
        timestamp: '',
        canRetry: retryable,
        synthetic: true,
      });
      continue;
    }

    const fallbackStatus: NodeStatus =
      node.data.status === 'running' || node.data.status === 'queued'
        ? node.data.status
        : latestJob?.status === 'completed' || hasPriorOutput
          ? 'completed'
          : node.data.status ?? 'idle';

    nodeStates[node.id] = {
      nodeId: node.id,
      effectiveStatus: fallbackStatus,
      hasPriorOutput,
      canRetry: false,
    };
  }

  unresolvedFailures.sort((a, b) => compareIsoDesc(a.timestamp, b.timestamp) || a.nodeId.localeCompare(b.nodeId));

  return {
    nodeStates,
    unresolvedFailures,
    unresolvedFailedCount: unresolvedFailures.length,
    activeJobCount,
    runningJobCount,
    queuedJobCount,
  };
}

export interface RetryableFailedBatch {
  allIds: string[];
  billableIds: string[];
  editorIds: string[];
  skippedNonRetryableIds: string[];
}

/**
 * Collects retryable unresolved failed node IDs on the active canvas and classifies them
 * into billable vs 0-credit editor nodes so batch retry always preserves billing confirmation
 * for paid nodes and avoids blocking on multi-editor stitches.
 */
export function collectRetryableFailedNodeIds(
  projection: CanvasTaskProjection,
  canvas: Pick<CanvasDocument, 'nodes'> | undefined,
): RetryableFailedBatch {
  if (!canvas || projection.unresolvedFailures.length === 0) {
    return { allIds: [], billableIds: [], editorIds: [], skippedNonRetryableIds: [] };
  }

  const retryableIds: string[] = [];
  const skippedNonRetryableIds: string[] = [];
  const seen = new Set<string>();

  for (const failure of projection.unresolvedFailures) {
    if (seen.has(failure.nodeId)) continue;
    seen.add(failure.nodeId);
    if (failure.canRetry) {
      retryableIds.push(failure.nodeId);
    } else {
      skippedNonRetryableIds.push(failure.nodeId);
    }
  }

  if (retryableIds.length === 0) {
    return { allIds: [], billableIds: [], editorIds: [], skippedNonRetryableIds };
  }

  const batch = resolveCloudSelectionBatch(canvas.nodes, retryableIds);
  if (batch.kind === 'single-editor') {
    return {
      allIds: [batch.editorId],
      billableIds: [],
      editorIds: [batch.editorId],
      skippedNonRetryableIds,
    };
  }
  if (batch.kind === 'quote') {
    const nodeById = new Map(canvas.nodes.map((n) => [n.id, n]));
    const billableIds = batch.billableNodeIds.filter((id) => {
      const node = nodeById.get(id);
      return Boolean(node && typeof node.data.model === 'string' && node.data.model.trim().length > 0);
    });
    const missingModelIds = batch.billableNodeIds.filter((id) => !billableIds.includes(id));
    const editorIds = batch.editorNodeIds;
    const allIds = [...billableIds, ...editorIds];
    return {
      allIds,
      billableIds,
      editorIds,
      skippedNonRetryableIds: [...skippedNonRetryableIds, ...missingModelIds],
    };
  }

  // `no-billable`: may still contain 2+ failed `editor` nodes (0-credit stitch) plus unrunnable nodes.
  const nodeById = new Map(canvas.nodes.map((n) => [n.id, n]));
  const editorIds = retryableIds.filter((id) => nodeById.get(id)?.type === 'editor');
  const otherSkipped = retryableIds.filter((id) => nodeById.get(id)?.type !== 'editor');
  return {
    allIds: editorIds,
    billableIds: [],
    editorIds,
    skippedNonRetryableIds: [...skippedNonRetryableIds, ...otherSkipped],
  };
}

export interface QueueRowEntry {
  key: string;
  job: TaskQueueJob;
  mediaType: QueueMediaType;
  title: string;
  isUnresolvedFailure: boolean;
  canRetry: boolean;
  canFocusNode: boolean;
  isOnActiveCanvas: boolean;
}

export interface QueueDisplayModel {
  statusCounts: Record<QueueStatusFilter, number>;
  presentMediaTypes: QueueMediaType[];
  pinnedFailures: UnresolvedFailureItem[];
  filteredRows: QueueRowEntry[];
  totalUnfilteredCount: number;
}

export interface BuildQueueDisplayModelInput {
  projectId: string;
  activeCanvasId: string | null;
  loadedCanvases: Record<string, CanvasDocument>;
  jobs: readonly WorkflowJob[];
  projection: CanvasTaskProjection;
  statusFilter: QueueStatusFilter;
  mediaFilter: QueueMediaFilter;
  resolveJobTitle: (job: TaskQueueJob, node?: CanvasNode) => string;
}

/**
 * Pure filtering, media-type classification, and pinning model for `TaskQueuePopover`.
 */
export function buildQueueDisplayModel(input: BuildQueueDisplayModelInput): QueueDisplayModel {
  const {
    projectId,
    activeCanvasId,
    loadedCanvases,
    jobs,
    projection,
    statusFilter,
    mediaFilter,
    resolveJobTitle,
  } = input;

  const projectJobs = jobs
    .filter((j) => j.projectId === projectId && j.status !== 'waiting')
    .map((j) => normalizeWorkflowJob(j));

  const activeWorkflowIds = new Set(
    projectJobs
      .filter((j) => j.kind === 'workflow' && isActiveJobStatus(j.status) && !j.finishedAt)
      .map((j) => j.id),
  );

  const unresolvedFailedJobIds = new Set(
    projection.unresolvedFailures.filter((f) => !f.synthetic).map((f) => f.jobId),
  );

  const allEntries: QueueRowEntry[] = [];
  for (const job of projectJobs) {
    if (activeWorkflowIds.has(job.id)) continue;
    const doc =
      loadedCanvases[`${job.projectId}:${job.canvasId}`] ??
      (activeCanvasId ? loadedCanvases[`${projectId}:${activeCanvasId}`] : undefined);
    const node = job.nodeId ? doc?.nodes.find((n) => n.id === job.nodeId) : undefined;
    const isOnActiveCanvas = Boolean(activeCanvasId && job.canvasId === activeCanvasId);
    const canFocusNode = Boolean(isOnActiveCanvas && node && job.nodeId);
    const mediaType = classifyJobMediaType(job, node);
    const isUnresolvedFailure = unresolvedFailedJobIds.has(job.id);
    const nodeState = job.nodeId && isOnActiveCanvas ? projection.nodeStates[job.nodeId] : undefined;
    const canRetry = Boolean(
      isUnresolvedFailure &&
        job.status === 'error' &&
        !isSkippedUpstreamJob(job) &&
        isOnActiveCanvas &&
        node &&
        nodeState?.canRetry,
    );

    allEntries.push({
      key: job.id,
      job,
      mediaType,
      title: resolveJobTitle(job, node),
      isUnresolvedFailure,
      canRetry,
      canFocusNode,
      isOnActiveCanvas,
    });
  }

  // Sort: running (oldest first), queued (queueAhead/startedAt asc), terminal (newest first).
  allEntries.sort((a, b) => {
    const groupOf = (j: TaskQueueJob) =>
      !j.finishedAt && j.status === 'running'
        ? 0
        : !j.finishedAt && j.status === 'queued'
          ? 1
          : 2;
    const ga = groupOf(a.job);
    const gb = groupOf(b.job);
    if (ga !== gb) return ga - gb;
    if (ga === 0) return compareIsoAsc(a.job.startedAt, b.job.startedAt) || a.key.localeCompare(b.key);
    if (ga === 1) {
      const aAhead = typeof a.job.queueAhead === 'number' ? a.job.queueAhead : Number.MAX_SAFE_INTEGER;
      const bAhead = typeof b.job.queueAhead === 'number' ? b.job.queueAhead : Number.MAX_SAFE_INTEGER;
      if (aAhead !== bAhead) return aAhead - bAhead;
      return compareIsoAsc(a.job.startedAt, b.job.startedAt) || a.key.localeCompare(b.key);
    }
    return compareTerminalJobsNewestFirst(a.job, b.job);
  });

  const syntheticFailures = projection.unresolvedFailures.filter((f) => f.synthetic);

  const matchesStatus = (entry: QueueRowEntry, filter: QueueStatusFilter): boolean => {
    switch (filter) {
      case 'all':
        return true;
      case 'active':
        return !entry.job.finishedAt && isActiveJobStatus(entry.job.status);
      case 'completed':
        return entry.job.status === 'completed';
      case 'failed':
        return entry.job.status === 'error' && !isSkippedUpstreamJob(entry.job);
    }
  };

  const mediaSet = new Set<QueueMediaType>();
  for (const entry of allEntries) mediaSet.add(entry.mediaType);
  for (const synth of syntheticFailures) mediaSet.add(synth.mediaType);
  const presentMediaTypes = QUEUE_MEDIA_ORDER.filter((m) => mediaSet.has(m));

  const statusCounts: Record<QueueStatusFilter, number> = {
    all: allEntries.length + syntheticFailures.length,
    active: allEntries.filter((e) => matchesStatus(e, 'active')).length,
    completed: allEntries.filter((e) => matchesStatus(e, 'completed')).length,
    failed: allEntries.filter((e) => matchesStatus(e, 'failed')).length + syntheticFailures.length,
  };

  const showPinnedSection = statusFilter === 'all' || statusFilter === 'failed';
  const pinnedFailures = showPinnedSection
    ? projection.unresolvedFailures.filter(
        (f) => mediaFilter === 'all' || f.mediaType === mediaFilter,
      )
    : [];
  const pinnedJobIdSet = new Set(pinnedFailures.filter((f) => !f.synthetic).map((f) => f.jobId));

  const filteredRows = allEntries.filter((entry) => {
    if (!matchesStatus(entry, statusFilter)) return false;
    if (mediaFilter !== 'all' && entry.mediaType !== mediaFilter) return false;
    // Avoid duplicating items that are already pinned at the top of the popover.
    if (pinnedJobIdSet.has(entry.job.id)) return false;
    return true;
  });

  return {
    statusCounts,
    presentMediaTypes,
    pinnedFailures,
    filteredRows,
    totalUnfilteredCount: statusCounts.all,
  };
}

export function formatRelativeJobTime(
  iso: string | null | undefined,
  nowMs: number,
  locale: Locale,
): string {
  const ts = safeTimestampMs(iso);
  if (!ts) return '';
  const copy = getTaskQueueCopy(locale);
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 15) return copy.justNow;
  if (diffSec < 60) return copy.secondsAgo(diffSec);
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return copy.minutesAgo(diffMin);
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return copy.hoursAgo(diffHr);
  return copy.daysAgo(Math.floor(diffHr / 24));
}
