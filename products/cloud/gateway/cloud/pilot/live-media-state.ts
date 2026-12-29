/**
 * Pure monotonic state machine for live Super Agent media job cards (OPEND-7941).
 *
 * Enforces:
 * - Honest initial state (`state: 'running', stage: 'submitting'`) without faking `generating` or
 *   falsely showing `queued` on HTTP 202 acceptance before the confirmation grace window elapses.
 * - Immediate (`0ms`) transition to `queued_concurrency` / `queued_busy` on explicit queue reasons.
 * - Authority precedence (`pilot_settled` / `pilot_progress` / `gateway_live` > `amr_poll` > `started`).
 * - Monotonic stage progression with explicit exceptions (same-rank lateral transitions, 3D multi-step
 *   overrides from `remote_ready`, explicit requeue, and authoritative recovery from `failed`).
 * - Structural no-op detection so redundant ticks never trigger persistence or SSE amplification.
 */
import type {
  SuperAgentLiveMediaJob,
  SuperAgentLiveMediaModality,
  SuperAgentLiveMediaState,
} from '../../../shared/super-agent.ts';

export const CLOUD_QUEUE_CONFIRM_GRACE_MS = 2_000;
export const LOCAL_QUEUE_CONFIRM_GRACE_MS = 1_500;

export type LiveMediaUpdateSource = 'started' | 'amr_poll' | 'pilot_progress' | 'pilot_settled' | 'gateway_live';

export type LiveMediaJobPatch = Partial<SuperAgentLiveMediaJob> & {
  modality?: SuperAgentLiveMediaModality;
  title?: string;
  attemptNo?: number;
  phase?: string;
};

export type MergeLiveMediaJobOptions = {
  source: LiveMediaUpdateSource;
  nowMs?: number;
  queueGraceMs?: number;
};

export type MergeLiveMediaJobResult = {
  job: SuperAgentLiveMediaJob;
  changed: boolean;
  stageOrStateChanged: boolean;
};

const THREE_D_SPECIALIZED_STAGES = new Set(['base', 'world', 'rig', 'retarget', 'postprocess']);

function liveMediaStageRank(state: SuperAgentLiveMediaState, stage?: string): number {
  if (state === 'completed' || state === 'failed') return 10;
  switch (stage) {
    case 'submitting':
      return 0;
    case 'queued':
    case 'queued_busy':
    case 'queued_concurrency':
      return 1;
    case 'uploading':
      return 2;
    case 'generating':
    case 'base':
    case 'world':
    case 'reconnecting':
      return 3;
    case 'rig':
      return 4;
    case 'retarget':
      return 5;
    case 'postprocess':
      return 6;
    case 'remote_ready':
      return 7;
    case 'downloading':
      return 8;
    case 'saving':
      return 9;
    case 'completed':
    case 'failed':
    case 'cancelled':
      return 10;
    default:
      return state === 'queued' ? 1 : 3;
  }
}

function defaultQueueGraceMs(source: LiveMediaUpdateSource): number {
  return source === 'gateway_live' ? LOCAL_QUEUE_CONFIRM_GRACE_MS : CLOUD_QUEUE_CONFIRM_GRACE_MS;
}

function resolveIncomingQueueReason(
  patch: LiveMediaJobPatch,
  source: LiveMediaUpdateSource,
): SuperAgentLiveMediaJob['queueReason'] {
  if (source === 'started') return undefined;
  if (patch.queueReason === 'concurrency_limit' || patch.queueReason === 'server_busy') {
    return patch.queueReason;
  }
  if (patch.stage === 'queued_concurrency') return 'concurrency_limit';
  if (patch.stage === 'queued_busy') return 'server_busy';
  return undefined;
}

function normalizeIncomingStage(
  state: SuperAgentLiveMediaState,
  rawStage: string | undefined,
  queueReason: SuperAgentLiveMediaJob['queueReason'],
): string {
  if (state === 'completed') return 'completed';
  if (state === 'failed') return rawStage === 'cancelled' ? 'cancelled' : 'failed';
  if (queueReason === 'concurrency_limit') return 'queued_concurrency';
  if (queueReason === 'server_busy') return 'queued_busy';
  if (rawStage) return rawStage;
  return state === 'queued' ? 'queued' : 'generating';
}

function resolvePlainQueuedStateAndStage(
  state: SuperAgentLiveMediaState,
  stage: string,
  explicitQueueReason: SuperAgentLiveMediaJob['queueReason'],
  nowMs: number,
  graceAnchor: number,
  queueGraceMs: number,
): { state: SuperAgentLiveMediaState; stage: string } {
  const isPlainQueued =
    state === 'queued'
    && !explicitQueueReason
    && (stage === 'queued' || stage === 'submitting');
  if (!isPlainQueued) {
    return { state, stage };
  }
  return nowMs - graceAnchor < queueGraceMs
    ? { state: 'running', stage: 'submitting' }
    : { state: 'queued', stage: 'queued' };
}

function isSameLiveMediaJob(a: SuperAgentLiveMediaJob, b: SuperAgentLiveMediaJob): boolean {
  return (
    a.id === b.id
    && a.modality === b.modality
    && a.title === b.title
    && a.capabilityId === b.capabilityId
    && a.provider === b.provider
    && a.state === b.state
    && a.stage === b.stage
    && a.queueReason === b.queueReason
    && a.concurrencyLimit === b.concurrencyLimit
    && a.progress === b.progress
    && a.remoteTaskId === b.remoteTaskId
    && a.remoteEndpoint === b.remoteEndpoint
    && a.requestId === b.requestId
    && a.acceptedAt === b.acceptedAt
    && a.remoteCompletedAt === b.remoteCompletedAt
    && a.startedAt === b.startedAt
    && a.finishedAt === b.finishedAt
    && a.artifactId === b.artifactId
    && a.assetId === b.assetId
    && a.versionId === b.versionId
    && a.previewUrl === b.previewUrl
    && a.mimeType === b.mimeType
    && a.superseded === b.superseded
    && a.errorSummary === b.errorSummary
  );
}

function isAuthoritativeSource(source: LiveMediaUpdateSource): boolean {
  return source === 'pilot_settled' || source === 'pilot_progress' || source === 'gateway_live';
}

function isReconnectingSwap(existingStage: string | undefined, incomingStage: string): boolean {
  if (existingStage === 'reconnecting') {
    return incomingStage === 'generating' || incomingStage === 'base' || incomingStage === 'world';
  }
  if (incomingStage === 'reconnecting') {
    return existingStage === 'generating' || existingStage === 'base' || existingStage === 'world';
  }
  return false;
}

function resolveNormalizedProgress(value: number | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function buildJobRecord(fields: SuperAgentLiveMediaJob): SuperAgentLiveMediaJob {
  return {
    id: fields.id,
    modality: fields.modality,
    title: fields.title,
    ...(fields.capabilityId ? { capabilityId: fields.capabilityId } : {}),
    ...(fields.provider ? { provider: fields.provider } : {}),
    state: fields.state,
    ...(fields.stage ? { stage: fields.stage } : {}),
    ...(fields.state === 'queued' && fields.queueReason ? { queueReason: fields.queueReason } : {}),
    ...(fields.concurrencyLimit !== undefined ? { concurrencyLimit: fields.concurrencyLimit } : {}),
    ...(fields.progress !== undefined ? { progress: fields.progress } : {}),
    ...(fields.remoteTaskId ? { remoteTaskId: fields.remoteTaskId } : {}),
    ...(fields.remoteEndpoint ? { remoteEndpoint: fields.remoteEndpoint } : {}),
    ...(fields.requestId ? { requestId: fields.requestId } : {}),
    ...(fields.acceptedAt !== undefined ? { acceptedAt: fields.acceptedAt } : {}),
    ...(fields.remoteCompletedAt !== undefined ? { remoteCompletedAt: fields.remoteCompletedAt } : {}),
    startedAt: fields.startedAt,
    updatedAt: fields.updatedAt,
    ...(fields.finishedAt !== undefined ? { finishedAt: fields.finishedAt } : {}),
    ...(fields.artifactId ? { artifactId: fields.artifactId } : {}),
    ...(fields.assetId ? { assetId: fields.assetId } : {}),
    ...(fields.versionId ? { versionId: fields.versionId } : {}),
    ...(fields.previewUrl ? { previewUrl: fields.previewUrl } : {}),
    ...(fields.mimeType ? { mimeType: fields.mimeType } : {}),
    ...(fields.superseded ? { superseded: true } : {}),
    ...(fields.errorSummary ? { errorSummary: fields.errorSummary } : {}),
  };
}

/**
 * Merges a live media job update into the current job snapshot (or creates a new snapshot)
 * according to the monotonic authority rules and queue-confirmation grace window.
 */
export function mergeLiveMediaJob(
  key: string,
  existing: SuperAgentLiveMediaJob | undefined,
  patch: LiveMediaJobPatch,
  options: MergeLiveMediaJobOptions,
): MergeLiveMediaJobResult {
  const source = options.source;
  const nowMs = options.nowMs ?? Date.now();
  const queueGraceMs = options.queueGraceMs ?? defaultQueueGraceMs(source);
  const authoritative = isAuthoritativeSource(source);
  const advisory = source === 'amr_poll';
  const started = source === 'started';

  const explicitQueueReason = resolveIncomingQueueReason(patch, source);
  const incomingRawState: SuperAgentLiveMediaState =
    started
      ? 'running'
      : explicitQueueReason
        ? 'queued'
        : (patch.state ?? existing?.state ?? 'running');
  const incomingRawStage =
    started
      ? 'submitting'
      : normalizeIncomingStage(incomingRawState, patch.stage, explicitQueueReason);
  const incomingProgress = resolveNormalizedProgress(patch.progress);

  // First creation of a job card in this turn.
  if (!existing) {
    const startedAt = patch.startedAt ?? nowMs;
    const acceptedAt =
      patch.acceptedAt
      ?? (patch.remoteTaskId || (!started && (incomingRawState === 'queued' || incomingRawStage === 'submitting'))
        ? nowMs
        : undefined);
    const graceAnchor = acceptedAt ?? startedAt;
    const resolved = resolvePlainQueuedStateAndStage(
      incomingRawState,
      incomingRawStage,
      explicitQueueReason,
      nowMs,
      graceAnchor,
      queueGraceMs,
    );
    const finalState = resolved.state;
    const finalStage = resolved.stage;
    const finalFinishedAt =
      patch.finishedAt
      ?? (finalState === 'completed' || finalState === 'failed' ? nowMs : undefined);
    const finalProgress =
      incomingProgress !== undefined
        ? incomingProgress
        : finalState === 'completed'
          ? 100
          : undefined;
    const job = buildJobRecord({
      id: key,
      modality: patch.modality ?? 'image',
      title: patch.title?.trim() || 'Media asset',
      capabilityId: patch.capabilityId,
      provider: patch.provider,
      state: finalState,
      stage: finalStage,
      queueReason: finalState === 'queued' ? explicitQueueReason : undefined,
      concurrencyLimit: patch.concurrencyLimit,
      progress: finalProgress,
      remoteTaskId: patch.remoteTaskId,
      remoteEndpoint: patch.remoteEndpoint,
      requestId: patch.requestId,
      acceptedAt,
      remoteCompletedAt: patch.remoteCompletedAt,
      startedAt,
      updatedAt: nowMs,
      finishedAt: finalFinishedAt,
      artifactId: patch.artifactId,
      assetId: patch.assetId,
      versionId: patch.versionId,
      previewUrl: patch.previewUrl,
      mimeType: patch.mimeType,
      superseded: patch.superseded,
      errorSummary: finalState === 'failed' ? patch.errorSummary : undefined,
    });
    return { job, changed: true, stageOrStateChanged: true };
  }

  // Merge non-destructive metadata according to source authority.
  const remoteTaskChanged = Boolean(
    authoritative && patch.remoteTaskId && existing.remoteTaskId && patch.remoteTaskId !== existing.remoteTaskId,
  );
  const nextRemoteTaskId =
    patch.remoteTaskId
      ? (authoritative || !existing.remoteTaskId ? patch.remoteTaskId : existing.remoteTaskId)
      : existing.remoteTaskId;
  const nextRemoteEndpoint =
    patch.remoteEndpoint
      ? (authoritative || !existing.remoteEndpoint ? patch.remoteEndpoint : existing.remoteEndpoint)
      : existing.remoteEndpoint;
  const nextRequestId = patch.requestId ?? existing.requestId;
  const nextModality =
    authoritative && patch.modality ? patch.modality : existing.modality;
  const patchTitle = patch.title?.trim();
  const nextTitle =
    patchTitle && (authoritative || existing.title === 'Media asset' || !existing.title)
      ? patchTitle
      : existing.title;
  const nextCapabilityId =
    patch.capabilityId && (authoritative || !existing.capabilityId)
      ? patch.capabilityId
      : existing.capabilityId;
  const nextProvider =
    patch.provider && (authoritative || !existing.provider)
      ? patch.provider
      : existing.provider;
  const nextConcurrencyLimit = patch.concurrencyLimit ?? existing.concurrencyLimit;
  const nextArtifactId = authoritative && patch.artifactId ? patch.artifactId : existing.artifactId;
  const nextAssetId = authoritative && patch.assetId ? patch.assetId : existing.assetId;
  const nextVersionId = authoritative && patch.versionId ? patch.versionId : existing.versionId;
  const nextPreviewUrl = authoritative && patch.previewUrl ? patch.previewUrl : existing.previewUrl;
  const nextMimeType = authoritative && patch.mimeType ? patch.mimeType : existing.mimeType;

  // Record acceptance time once when HTTP 202 / remoteTaskId / local submit arrives, or reset on a new 3D step task.
  let nextAcceptedAt = existing.acceptedAt;
  if (remoteTaskChanged) {
    nextAcceptedAt = patch.acceptedAt ?? nowMs;
  } else if (nextAcceptedAt === undefined) {
    if (patch.acceptedAt !== undefined) {
      nextAcceptedAt = patch.acceptedAt;
    } else if (patch.remoteTaskId || (!started && (incomingRawState === 'queued' || incomingRawStage === 'submitting'))) {
      nextAcceptedAt = nowMs;
    }
  }

  const existingRank = liveMediaStageRank(existing.state, existing.stage);
  const existingTerminal = existing.state === 'completed' || existing.state === 'failed';
  const incomingRank = liveMediaStageRank(incomingRawState, incomingRawStage);

  let nextState: SuperAgentLiveMediaState = existing.state;
  let nextStage: string | undefined = existing.stage;
  let nextQueueReason: SuperAgentLiveMediaJob['queueReason'] = existing.queueReason;
  let nextProgress: number | undefined = existing.progress;
  let nextRemoteCompletedAt: number | undefined = remoteTaskChanged
    ? patch.remoteCompletedAt
    : (patch.remoteCompletedAt ?? existing.remoteCompletedAt);
  let nextFinishedAt: number | undefined = existing.finishedAt;
  let nextSuperseded: boolean | undefined = existing.superseded;
  let nextErrorSummary: string | undefined = existing.errorSummary;

  const applyProgress = (stageChanged: boolean) => {
    if (nextState === 'completed') {
      nextProgress = 100;
      return;
    }
    if (incomingProgress === undefined) return;
    if (stageChanged || existing.progress === undefined || incomingProgress >= existing.progress) {
      nextProgress = incomingProgress;
    }
  };

  const applyPlainQueuedOrAdvance = () => {
    if (incomingRawState === 'queued') {
      // Plain queued (no explicit queueReason): only advance from `submitting` (rank 0) once grace window elapses.
      if (existingRank === 0 && nowMs - (nextAcceptedAt ?? existing.startedAt) >= queueGraceMs) {
        nextState = 'queued';
        nextStage = 'queued';
        nextQueueReason = undefined;
      }
      return true;
    }
    if (incomingRank > existingRank) {
      nextState = incomingRawState;
      nextStage = incomingRawStage;
      nextQueueReason = undefined;
      applyProgress(true);
      return true;
    }
    return false;
  };

  if (started) {
    // A late `started` event never downgrades or mutates state/stage/progress; metadata enrichment only.
  } else if (existingTerminal) {
    if (advisory) {
      // Advisory AMR polling never resurrects or mutates a terminal job.
    } else if (existing.state === 'failed') {
      const normalizedPhase = typeof patch.phase === 'string' ? patch.phase.trim().toLowerCase() : '';
      const isRetriedAttempt = remoteTaskChanged || (patch.attemptNo !== undefined && patch.attemptNo > 1);
      const explicitRecovery =
        incomingRawState !== 'failed'
        && (
          incomingRawState === 'completed'
          || isRetriedAttempt
          || normalizedPhase === 'resuming'
          || normalizedPhase === 'saving'
          || incomingRawStage === 'saving'
          || incomingRawStage === 'downloading'
          || (source === 'pilot_settled' && existing.remoteCompletedAt !== undefined)
        );

      if (explicitRecovery) {
        if (explicitQueueReason) {
          nextState = 'queued';
          nextStage = incomingRawStage;
          nextQueueReason = explicitQueueReason;
          nextRemoteCompletedAt = undefined;
          nextFinishedAt = undefined;
          nextSuperseded = undefined;
          nextErrorSummary = undefined;
          nextProgress = incomingProgress;
        } else if (incomingRawState === 'completed') {
          nextState = 'completed';
          nextStage = 'completed';
          nextQueueReason = undefined;
          nextProgress = 100;
          nextFinishedAt = patch.finishedAt ?? nowMs;
          nextSuperseded = undefined;
          nextErrorSummary = undefined;
        } else {
          const resolved = resolvePlainQueuedStateAndStage(
            incomingRawState, incomingRawStage, explicitQueueReason, nowMs, nextAcceptedAt ?? nowMs, queueGraceMs,
          );
          nextState = resolved.state;
          nextStage = resolved.stage;
          nextQueueReason = undefined;
          nextFinishedAt = undefined;
          nextSuperseded = undefined;
          nextErrorSummary = undefined;
          if (incomingRank < 8) nextRemoteCompletedAt = remoteTaskChanged ? undefined : patch.remoteCompletedAt;
          nextProgress = incomingProgress;
        }
      } else if (incomingRawState === 'failed' && (source === 'pilot_settled' || isRetriedAttempt)) {
        // Authoritative failure refines advisory AMR details or records a retried attempt's new failure metadata.
        nextState = 'failed';
        nextStage = incomingRawStage;
        nextQueueReason = undefined;
        nextFinishedAt = patch.finishedAt ?? (isRetriedAttempt ? nowMs : existing.finishedAt ?? nowMs);
        if (patch.superseded !== undefined) nextSuperseded = patch.superseded;
        else if (incomingRawStage === 'cancelled') nextSuperseded = true;
        else if (isRetriedAttempt) nextSuperseded = undefined;
        if (patch.errorSummary !== undefined) nextErrorSummary = patch.errorSummary;
        if (isRetriedAttempt) nextProgress = incomingProgress;
      }
    }
    // `completed` is strictly terminal; metadata enrichment already ran above.
  } else if (advisory) {
    // Advisory AMR polling cannot mutate jobs already in downloading/saving/terminal.
    if (existingRank < 8) {
      if (explicitQueueReason) {
        nextState = 'queued';
        nextStage = incomingRawStage;
        nextQueueReason = explicitQueueReason;
        nextRemoteCompletedAt = undefined;
        applyProgress(nextStage !== existing.stage);
      } else if (incomingRawState === 'failed') {
        nextState = 'failed';
        nextStage = incomingRawStage;
        nextQueueReason = undefined;
        nextRemoteCompletedAt = patch.remoteCompletedAt ?? existing.remoteCompletedAt ?? nowMs;
        nextFinishedAt = patch.finishedAt ?? existing.finishedAt ?? nowMs;
        if (incomingRawStage === 'cancelled' || patch.superseded) nextSuperseded = true;
        nextErrorSummary = patch.errorSummary ?? (incomingRawStage === 'cancelled' ? 'Cancelled' : existing.errorSummary);
      } else if (incomingRawStage === 'remote_ready') {
        nextState = 'running';
        nextStage = 'remote_ready';
        nextQueueReason = undefined;
        nextRemoteCompletedAt = patch.remoteCompletedAt ?? existing.remoteCompletedAt ?? nowMs;
        applyProgress(false);
      } else if (applyPlainQueuedOrAdvance()) {
        // Handled plain queued grace check or higher-rank progression.
      } else if (incomingRank === existingRank) {
        // Preserve existing specialized 3D stage (e.g. `base`/`world`) when AMR poll reports generic `generating`.
        const preserveSpecialized3d =
          incomingRawStage === 'generating' && existing.stage !== undefined && THREE_D_SPECIALIZED_STAGES.has(existing.stage);
        if (!preserveSpecialized3d && incomingRawStage !== existing.stage && existing.stage === 'generating' && THREE_D_SPECIALIZED_STAGES.has(incomingRawStage)) {
          nextStage = incomingRawStage;
        }
        applyProgress(nextStage !== existing.stage);
      }
    }
  } else {
    // Authoritative update (`pilot_progress`, `pilot_settled`, `gateway_live`) on a non-terminal job.
    if (explicitQueueReason) {
      nextState = 'queued';
      nextStage = incomingRawStage;
      nextQueueReason = explicitQueueReason;
      nextRemoteCompletedAt = undefined;
      if (remoteTaskChanged) nextProgress = incomingProgress;
      else applyProgress(nextStage !== existing.stage);
    } else if (incomingRawState === 'completed') {
      nextState = 'completed';
      nextStage = 'completed';
      nextQueueReason = undefined;
      nextProgress = 100;
      nextFinishedAt = patch.finishedAt ?? existing.finishedAt ?? nowMs;
      nextErrorSummary = undefined;
    } else if (incomingRawState === 'failed') {
      nextState = 'failed';
      nextStage = incomingRawStage;
      nextQueueReason = undefined;
      nextFinishedAt = patch.finishedAt ?? existing.finishedAt ?? nowMs;
      if (incomingRawStage === 'cancelled' || patch.superseded) nextSuperseded = true;
      nextErrorSummary = patch.errorSummary ?? existing.errorSummary;
    } else if (existing.stage === 'remote_ready') {
      // Advisory `remote_ready` is overridden by authoritative active/downloading/saving/3D next-step updates,
      // while late plain `queued`/`submitting` (rank <= 1) for the same remote task cannot downgrade it.
      if (incomingRank >= 8) {
        nextState = incomingRawState;
        nextStage = incomingRawStage;
        nextQueueReason = undefined;
        if (remoteTaskChanged) nextProgress = incomingProgress;
        else applyProgress(true);
      } else if (remoteTaskChanged || incomingRank >= 3) {
        const resolved = resolvePlainQueuedStateAndStage(
          incomingRawState, incomingRawStage, explicitQueueReason, nowMs, nextAcceptedAt ?? nowMs, queueGraceMs,
        );
        nextState = resolved.state;
        nextStage = resolved.stage;
        nextQueueReason = undefined;
        nextRemoteCompletedAt = undefined;
        if (remoteTaskChanged) nextProgress = incomingProgress;
        else applyProgress(true);
      }
    } else if (remoteTaskChanged) {
      // A brand-new upstream task ID from an authoritative source (e.g. retried base/generating or 3D next step) starts fresh.
      const resolved = resolvePlainQueuedStateAndStage(
        incomingRawState, incomingRawStage, explicitQueueReason, nowMs, nextAcceptedAt ?? nowMs, queueGraceMs,
      );
      nextState = resolved.state;
      nextStage = resolved.stage;
      nextQueueReason = undefined;
      nextRemoteCompletedAt = incomingRank >= 8 ? patch.remoteCompletedAt : undefined;
      nextProgress = incomingProgress;
    } else if (applyPlainQueuedOrAdvance()) {
      // Handled plain queued grace check or higher-rank progression.
    } else if (incomingRank === existingRank) {
      if (isReconnectingSwap(existing.stage, incomingRawStage)) {
        nextState = 'running';
        nextStage = incomingRawStage;
        nextQueueReason = undefined;
        applyProgress(false);
      } else if (existing.stage === 'generating' && THREE_D_SPECIALIZED_STAGES.has(incomingRawStage)) {
        nextState = 'running';
        nextStage = incomingRawStage;
        nextQueueReason = undefined;
        applyProgress(false);
      } else {
        applyProgress(false);
      }
    }
  }

  const candidate = buildJobRecord({
    id: key,
    modality: nextModality,
    title: nextTitle,
    capabilityId: nextCapabilityId,
    provider: nextProvider,
    state: nextState,
    stage: nextStage,
    queueReason: nextState === 'queued' ? nextQueueReason : undefined,
    concurrencyLimit: nextConcurrencyLimit,
    progress: nextProgress,
    remoteTaskId: nextRemoteTaskId,
    remoteEndpoint: nextRemoteEndpoint,
    requestId: nextRequestId,
    acceptedAt: nextAcceptedAt,
    remoteCompletedAt: nextRemoteCompletedAt,
    startedAt: existing.startedAt,
    updatedAt: existing.updatedAt,
    finishedAt: nextFinishedAt,
    artifactId: nextArtifactId,
    assetId: nextAssetId,
    versionId: nextVersionId,
    previewUrl: nextPreviewUrl,
    mimeType: nextMimeType,
    superseded: nextSuperseded,
    errorSummary: nextState === 'failed' ? nextErrorSummary : undefined,
  });

  if (isSameLiveMediaJob(existing, candidate)) {
    return { job: existing, changed: false, stageOrStateChanged: false };
  }

  const nextJob: SuperAgentLiveMediaJob = {
    ...candidate,
    updatedAt: nowMs,
  };
  return {
    job: nextJob,
    changed: true,
    stageOrStateChanged: existing.state !== nextJob.state || existing.stage !== nextJob.stage,
  };
}
