/**
 * Turn-scoped live media coordination helpers extracted from `SuperAgentConversations`
 * (local gateway progress wiring, grace timers, and Cloud Pilot AMR observation) (OPEND-7941).
 */
import { assetMediaUrl } from '../../../shared/asset-library.ts';
import type { GenerationJob } from '../../../shared/gateway.ts';
import type {
  MediaDebitReference,
  SuperAgentLiveMediaJob,
  SuperAgentLiveMediaModality,
  SuperAgentLiveMediaState,
} from '../../../shared/super-agent.ts';
import {
  LOCAL_QUEUE_CONFIRM_GRACE_MS,
  mergeLiveMediaJob,
  type LiveMediaJobPatch,
  type LiveMediaUpdateSource,
} from './live-media-state.ts';
import {
  createPilotMediaTurnObserver,
  getPilotMediaTaskObserver,
  type ObservedMediaJobEvent,
  type PilotMediaTurnObserver,
} from './media-observer.ts';
import type { PilotObservedRemoteCompletion } from './media-timing.ts';

export interface LiveMediaTurnState {
  stopped?: boolean;
  deleted?: boolean;
  runtimeId?: string;
  chat: { runtimeId?: string };
  pilotGrant?: unknown;
  liveMediaJobs?: Map<string, SuperAgentLiveMediaJob>;
  mediaJobAliases?: Map<string, string>;
  lastMediaCompletionAt?: number;
  watchedGatewayJobIds?: Set<string>;
  liveMediaTimers?: Map<string, ReturnType<typeof setTimeout>>;
  pilotMediaObserver?: PilotMediaTurnObserver;
  unsubscribeGatewayJobs?: () => void;
  unsubscribeMediaProgress?: () => void;
  persistTimer?: ReturnType<typeof setTimeout>;
  persistDirty?: boolean;
  v2PilotJobRemoteCompletedAt?: Map<string, PilotObservedRemoteCompletion>;
}

// Image billing retains the full task ID. Both queued and wallet video tasks
// wrap the same AMR submission UUID. Provider-native IDs cannot be matched by suffix.
export function completedMediaRequests(jobs: Iterable<SuperAgentLiveMediaJob>): MediaDebitReference[] {
  const requests = new Map<string, MediaDebitReference>();
  for (const job of jobs) {
    const upstream = job.provider === 'opendesign' || (!job.provider && job.remoteEndpoint);
    if (job.modality !== 'image' && job.modality !== 'video') continue;
    if (!upstream || job.state !== 'completed' || job.superseded || !job.remoteTaskId) continue;
    let requestId = job.remoteTaskId;
    const task = job.remoteTaskId;
    if (job.modality === 'video' && /^(mvt|vwt)_/.test(task)) {
      const uuid = task.slice(4);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) {
        console.warn('Media debit reference skipped', { reason: 'invalid_video_task_uuid' });
        continue;
      }
      requestId = uuid;
    }
    const existing = requests.get(requestId);
    if (!existing) {
      requests.set(requestId, { requestId, modality: job.modality, artifactId: job.artifactId });
    } else if (existing.artifactId !== job.artifactId) {
      // A batch debit cannot be attributed to one of several different works.
      delete existing.artifactId;
    }
  }
  return [...requests.values()];
}

export function cleanupActiveLiveMediaResources(active: LiveMediaTurnState): void {
  active.pilotMediaObserver?.stop();
  active.pilotMediaObserver = undefined;
  active.unsubscribeGatewayJobs?.();
  active.unsubscribeGatewayJobs = undefined;
  active.unsubscribeMediaProgress?.();
  active.unsubscribeMediaProgress = undefined;
  if (active.liveMediaTimers) {
    for (const timer of active.liveMediaTimers.values()) clearTimeout(timer);
    active.liveMediaTimers.clear();
  }
  if (active.persistTimer) {
    clearTimeout(active.persistTimer);
    active.persistTimer = undefined;
  }
  active.persistDirty = false;
}

function clearLiveMediaGraceTimerForKey(active: LiveMediaTurnState, key: string): void {
  const existingTimer = active.liveMediaTimers?.get(key);
  if (!existingTimer) return;
  clearTimeout(existingTimer);
  active.liveMediaTimers!.delete(key);
}

export function mapLocalGatewayPhaseToStage(
  state: SuperAgentLiveMediaState,
  rawPhase: unknown,
  queueReason?: SuperAgentLiveMediaJob['queueReason'],
  rawState?: string,
): string {
  if (rawState === 'cancelled') return 'cancelled';
  if (state === 'completed') return 'completed';
  if (state === 'failed') return 'failed';
  const phase = typeof rawPhase === 'string' ? rawPhase.trim().toLowerCase() : '';
  if (state === 'queued') {
    if (queueReason === 'concurrency_limit' || phase === 'queued_concurrency') return 'queued_concurrency';
    if (queueReason === 'server_busy' || phase === 'queued_busy') return 'queued_busy';
    return 'queued';
  }
  switch (phase) {
    case 'starting':
    case 'submitting':
    case 'resuming':
      return 'submitting';
    case 'uploading':
    case 'uploading_refs':
      return 'uploading';
    case 'submitted':
    case 'generating':
    case 'polling':
      return 'generating';
    case 'downloading':
    case 'decoding':
      return 'downloading';
    case 'saving':
      return 'saving';
    case 'reconnecting':
      return 'reconnecting';
    case 'base':
    case 'rig':
    case 'retarget':
    case 'postprocess':
    case 'world':
      return phase;
    default:
      return 'generating';
  }
}

export function scheduleLocalQueueGraceTimer(input: {
  active: LiveMediaTurnState;
  key: string;
  jobId: string;
  acceptedAt: number;
  isUuid: boolean;
  getJob: (jobId: string) => Promise<GenerationJob>;
  onJob: (fresh: GenerationJob) => void;
  onFallbackQueued: () => void;
}): void {
  const { active, key, jobId, acceptedAt } = input;
  if (active.stopped || active.deleted) return;
  const timers = (active.liveMediaTimers ??= new Map());
  if (timers.has(key)) return;
  const schedule = (remaining: number) => {
    // A large clock rollback can overflow Node's timer and turn the wait into a 1 ms retry loop.
    const delay = Math.min(LOCAL_QUEUE_CONFIRM_GRACE_MS, Math.max(1, remaining));
    const timer = setTimeout(() => {
      if (timers.get(key) !== timer) return;
      timers.delete(key);
      checkGrace();
    }, delay);
    timer.unref?.();
    timers.set(key, timer);
  };
  const checkGrace = () => {
    if (active.stopped || active.deleted) return;
    const current = active.liveMediaJobs?.get(key);
    if (!current || current.stage !== 'submitting') return;
    // The timer can beat the wall clock, or acceptance can move while it is pending.
    const remaining = LOCAL_QUEUE_CONFIRM_GRACE_MS - (Date.now() - (current.acceptedAt ?? acceptedAt));
    if (remaining > 0) {
      schedule(remaining);
      return;
    }
    if (input.isUuid) {
      void input.getJob(jobId).then(
        fresh => {
          if (active.stopped || active.deleted) return;
          input.onJob(fresh);
        },
        () => {
          // fail-open: local job refresh failed after grace window; fall back to queued display.
          if (active.stopped || active.deleted) return;
          const latest = active.liveMediaJobs?.get(key);
          if (!latest || latest.stage !== 'submitting') return;
          input.onFallbackQueued();
        },
      );
      return;
    }
    input.onFallbackQueued();
  };
  schedule(LOCAL_QUEUE_CONFIRM_GRACE_MS - (Date.now() - acceptedAt));
}

export function resolveLocalGatewayJobPatch(input: {
  active: LiveMediaTurnState;
  updated: GenerationJob;
  inferModality: (
    fields: { capabilityId?: string; modality?: string },
    fallback?: SuperAgentLiveMediaModality,
  ) => SuperAgentLiveMediaModality | undefined;
  sanitizeError: (error: unknown) => string | undefined;
}): {
  key: string;
  patch: LiveMediaJobPatch;
  aliases: string[];
  rawState: string;
  queueReason?: SuperAgentLiveMediaJob['queueReason'];
} | undefined {
  const { active, updated } = input;
  if (active.stopped || active.deleted) return undefined;
  const key =
    active.mediaJobAliases?.get(updated.id)
    ?? (updated.idempotencyKey ? active.mediaJobAliases?.get(updated.idempotencyKey) : undefined)
    ?? (active.liveMediaJobs?.has(updated.id) ? updated.id : undefined)
    ?? (updated.idempotencyKey && active.liveMediaJobs?.has(updated.idempotencyKey) ? updated.idempotencyKey : undefined)
    ?? (active.watchedGatewayJobIds?.has(updated.id) ? updated.id : undefined);
  if (!key) return undefined;

  const existing = active.liveMediaJobs?.get(key);
  const resolvedModality = input.inferModality(
    { capabilityId: updated.capabilityId, modality: updated.modality },
    existing?.modality,
  ) ?? existing?.modality ?? 'image';
  const rawState = String(updated.state ?? '').toLowerCase();
  const state: SuperAgentLiveMediaState =
    rawState === 'completed'
      ? 'completed'
      : rawState === 'failed' || rawState === 'cancelled'
        ? 'failed'
        : rawState === 'queued'
          ? 'queued'
          : 'running';
  const queueReason: SuperAgentLiveMediaJob['queueReason'] =
    updated.queueReason === 'concurrency_limit' || updated.queueReason === 'server_busy'
      ? updated.queueReason
      : undefined;
  const concurrencyLimit =
    typeof updated.concurrencyLimit === 'number' && Number.isFinite(updated.concurrencyLimit) && updated.concurrencyLimit > 0
      ? Math.floor(updated.concurrencyLimit)
      : undefined;
  const stage = mapLocalGatewayPhaseToStage(state, updated.phase, queueReason, rawState);
  const firstRef = Array.isArray(updated.libraryAssets) ? updated.libraryAssets[0] : undefined;
  const artifactId = firstRef?.assetId && firstRef?.versionId
    ? `asset:${firstRef.assetId}:${firstRef.versionId}`
    : undefined;
  const previewUrl = resolvedModality !== '3d' && firstRef?.assetId && firstRef?.versionId
    ? assetMediaUrl(firstRef.assetId, firstRef.versionId)
    : undefined;
  const attemptNo =
    typeof updated.attemptCount === 'number' && Number.isSafeInteger(updated.attemptCount) && updated.attemptCount > 0
      ? updated.attemptCount
      : undefined;

  return {
    key,
    rawState,
    queueReason,
    aliases: [updated.id, ...(updated.idempotencyKey ? [updated.idempotencyKey] : [])],
    patch: {
      modality: resolvedModality,
      ...(updated.capabilityId ? { capabilityId: updated.capabilityId } : {}),
      ...(updated.model?.provider ? { provider: updated.model.provider } : {}),
      ...(updated.model?.provider === 'opendesign' && updated.remoteId ? { remoteTaskId: updated.remoteId } : {}),
      ...(updated.idempotencyKey ? { requestId: updated.idempotencyKey } : {}),
      state,
      stage,
      phase: updated.phase,
      ...(attemptNo !== undefined ? { attemptNo } : {}),
      ...(queueReason ? { queueReason } : {}),
      ...(concurrencyLimit !== undefined ? { concurrencyLimit } : {}),
      ...(artifactId ? { artifactId } : {}),
      ...(firstRef?.assetId ? { assetId: firstRef.assetId } : {}),
      ...(firstRef?.versionId ? { versionId: firstRef.versionId } : {}),
      ...(previewUrl ? { previewUrl } : {}),
      ...(rawState === 'cancelled'
        ? { superseded: true, errorSummary: 'Cancelled' }
        : state === 'failed'
          ? { errorSummary: input.sanitizeError(updated.error) }
          : {}),
    },
  };
}

export function recordObservedRemoteCompletionOnTurn(
  active: LiveMediaTurnState,
  remoteTaskId: string | undefined,
  completion: PilotObservedRemoteCompletion,
): void {
  if (!remoteTaskId?.trim()) return;
  (active.v2PilotJobRemoteCompletedAt ??= new Map()).set(remoteTaskId.trim(), completion);
}

export function syncPilotMediaObserverForJob(input: {
  active: LiveMediaTurnState;
  job: SuperAgentLiveMediaJob;
  pilotRuntimeId: string;
  directory: string;
  onUpdates: (updates: readonly ObservedMediaJobEvent[]) => void;
}): void {
  const { active, job, pilotRuntimeId, directory, onUpdates } = input;
  if (active.stopped || active.deleted) return;
  const isPilotTurn =
    active.runtimeId === pilotRuntimeId
    || active.chat.runtimeId === pilotRuntimeId
    || Boolean(active.pilotGrant);
  if (!isPilotTurn) return;
  if (
    job.state === 'completed'
    || job.state === 'failed'
    || job.stage === 'remote_ready'
    || job.stage === 'downloading'
    || job.stage === 'saving'
  ) {
    active.pilotMediaObserver?.unwatch(job.id);
    return;
  }
  if (!job.remoteTaskId || !job.remoteEndpoint) return;
  if (!active.pilotMediaObserver) {
    const observeTask = getPilotMediaTaskObserver(directory);
    if (!observeTask) return;
    active.pilotMediaObserver = createPilotMediaTurnObserver({ observeTask, onUpdates });
  }
  active.pilotMediaObserver.watch({
    jobKey: job.id,
    remoteTaskId: job.remoteTaskId,
    endpoint: job.remoteEndpoint,
    acceptedAt: job.acceptedAt ?? job.startedAt,
  });
}

export function applyObservedPilotMediaBatch(input: {
  active: LiveMediaTurnState;
  updates: readonly ObservedMediaJobEvent[];
  sanitizeError: (error: unknown) => string | undefined;
  upsert: (
    key: string,
    patch: LiveMediaJobPatch,
    options: { source: LiveMediaUpdateSource; skipPublish: boolean },
  ) => { changed: boolean; stageOrStateChanged: boolean } | undefined;
  publish: (immediate: boolean) => void;
}): void {
  const { active, updates, sanitizeError, upsert, publish } = input;
  if (active.stopped || active.deleted || !updates.length) return;
  let anyChanged = false;
  let anyImmediate = false;
  for (const ev of updates) {
    if (ev.remoteCompletedAt !== undefined) {
      recordObservedRemoteCompletionOnTurn(active, ev.remoteTaskId, {
        completedAtMs: ev.remoteCompletedAt,
        ...(ev.observedAcceptedAtMs !== undefined ? { observedAcceptedAtMs: ev.observedAcceptedAtMs } : {}),
        ...(ev.exactFromAmr ? { exactFromAmr: true } : {}),
      });
    }
    const res = upsert(
      ev.jobKey,
      {
        provider: 'opendesign',
        state: ev.state,
        stage: ev.stage,
        remoteTaskId: ev.remoteTaskId,
        ...(ev.queueReason ? { queueReason: ev.queueReason } : {}),
        ...(ev.progress !== undefined ? { progress: ev.progress } : {}),
        ...(ev.remoteCompletedAt !== undefined ? { remoteCompletedAt: ev.remoteCompletedAt } : {}),
        ...(ev.superseded ? { superseded: true } : {}),
        ...(ev.state === 'failed'
          ? {
              errorSummary: ev.stage === 'cancelled'
                ? 'Cancelled'
                : sanitizeError(ev.errorMessage ?? ev.errorCode ?? 'Generation failed'),
            }
          : {}),
      },
      { source: 'amr_poll', skipPublish: true },
    );
    if (res?.changed) {
      anyChanged = true;
      if (res.stageOrStateChanged) anyImmediate = true;
    }
  }
  if (anyChanged) {
    publish(anyImmediate);
  }
}

export function seedPilotMediaObserverFromLiveJobs(input: {
  active: LiveMediaTurnState;
  persistedJobs: readonly SuperAgentLiveMediaJob[] | undefined;
  syncJob: (job: SuperAgentLiveMediaJob) => void;
}): void {
  const { active, persistedJobs, syncJob } = input;
  if (!Array.isArray(persistedJobs) || persistedJobs.length === 0) return;
  active.liveMediaJobs = new Map();
  active.mediaJobAliases = new Map();
  for (const job of persistedJobs) {
    const cloned = structuredClone(job);
    active.liveMediaJobs.set(cloned.id, cloned);
    active.mediaJobAliases.set(cloned.id, cloned.id);
    if (cloned.requestId) active.mediaJobAliases.set(cloned.requestId, cloned.id);
    if (cloned.remoteTaskId) active.mediaJobAliases.set(cloned.remoteTaskId, cloned.id);
    if (cloned.remoteTaskId && cloned.remoteCompletedAt !== undefined) {
      recordObservedRemoteCompletionOnTurn(active, cloned.remoteTaskId, {
        completedAtMs: cloned.remoteCompletedAt,
        ...(cloned.acceptedAt !== undefined ? { observedAcceptedAtMs: cloned.acceptedAt } : {}),
      });
    }
    syncJob(cloned);
  }
}

export function buildRetainedLiveMediaList(
  allJobs: readonly SuperAgentLiveMediaJob[],
  maxJobs: number,
): SuperAgentLiveMediaJob[] {
  const activeJobs = allJobs.filter(item => item.state === 'running' || item.state === 'queued');
  const settledBudget = Math.max(0, maxJobs - activeJobs.length);
  const settledJobs = settledBudget > 0
    ? allJobs.filter(item => item.state !== 'running' && item.state !== 'queued').slice(-settledBudget)
    : [];
  const retainedIds = new Set([...activeJobs, ...settledJobs].map(item => item.id));
  return allJobs.filter(item => retainedIds.has(item.id));
}

export function upsertLiveMediaJobOnTurn(input: {
  active: LiveMediaTurnState;
  rawKey: string;
  patch: LiveMediaJobPatch;
  source: LiveMediaUpdateSource;
  immediate?: boolean;
  aliases?: string[];
  skipPublish?: boolean;
  publish: (immediate: boolean) => void;
}): { job: SuperAgentLiveMediaJob; changed: boolean; stageOrStateChanged: boolean } | undefined {
  const { active, rawKey, patch, source, immediate, aliases, skipPublish, publish } = input;
  if (active.stopped || active.deleted) return undefined;
  active.liveMediaJobs ??= new Map();
  active.mediaJobAliases ??= new Map();
  const key = active.mediaJobAliases.get(rawKey) ?? rawKey;
  if (aliases) {
    for (const alias of aliases) {
      if (alias) active.mediaJobAliases.set(alias, key);
    }
  }
  const existing = active.liveMediaJobs.get(key);
  const nowMs = Date.now();
  const merged = mergeLiveMediaJob(key, existing, patch, { source, nowMs });
  if (!merged.changed) return merged;

  const nextJob = merged.job;
  if (nextJob.state === 'completed' && existing?.state !== 'completed') {
    active.lastMediaCompletionAt = nowMs;
  }
  active.liveMediaJobs.set(key, nextJob);
  if (nextJob.stage !== 'submitting') {
    clearLiveMediaGraceTimerForKey(active, key);
  }
  // Only a genuinely newer non-amr_poll follow-up job started at or after an earlier failure
  // supersedes that prior failed attempt; concurrent siblings never supersede each other.
  if (
    source !== 'amr_poll'
    && !existing
    && (nextJob.state === 'running' || nextJob.state === 'queued' || nextJob.state === 'completed')
  ) {
    for (const [otherKey, otherJob] of active.liveMediaJobs.entries()) {
      if (
        otherKey !== key
        && otherJob.state === 'failed'
        && !otherJob.superseded
        && nextJob.startedAt >= (otherJob.finishedAt ?? otherJob.updatedAt)
      ) {
        active.liveMediaJobs.set(otherKey, { ...otherJob, superseded: true });
      }
    }
  }
  if (!skipPublish) {
    publish(Boolean(immediate || merged.stageOrStateChanged));
  }
  return merged;
}

export function removeLiveMediaJobsFromTurn(input: {
  active: LiveMediaTurnState;
  rawKeys: readonly (string | undefined)[];
  immediate: boolean;
  publish: (immediate: boolean) => void;
}): void {
  const { active, rawKeys, immediate, publish } = input;
  if (active.stopped || active.deleted || !active.liveMediaJobs?.size) return;
  const keysToDelete = new Set<string>();
  for (const raw of rawKeys) {
    if (!raw) continue;
    keysToDelete.add(raw);
    const aliased = active.mediaJobAliases?.get(raw);
    if (aliased) keysToDelete.add(aliased);
  }
  let removed = false;
  for (const key of keysToDelete) {
    clearLiveMediaGraceTimerForKey(active, key);
    active.pilotMediaObserver?.unwatch(key);
    if (active.liveMediaJobs.delete(key)) removed = true;
  }
  if (active.mediaJobAliases) {
    for (const [alias, target] of active.mediaJobAliases.entries()) {
      if (keysToDelete.has(alias) || keysToDelete.has(target)) {
        active.mediaJobAliases.delete(alias);
      }
    }
  }
  if (removed) publish(immediate);
}
