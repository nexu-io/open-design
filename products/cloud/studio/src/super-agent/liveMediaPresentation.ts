/**
 * Pure presentation helpers for live Super Agent media job cards (OPEND-7941).
 */
import type { SuperAgentArtifact, SuperAgentLiveMediaJob } from '../../../shared/super-agent.ts';
import { isUncommittedMidTurnPilotMedia } from './imagePreviewReadiness.ts';

/**
 * Normalizes uncommitted mid-turn Cloud Pilot visual jobs to quiet `remote_ready` before priority
 * ordering so card rank and rendered presentation stay aligned (OPEND-6755, OPEND-8621).
 */
export function normalizeDisplayLiveVisualJobs(
  jobs: readonly SuperAgentLiveMediaJob[],
  completedArtifactByJobId: ReadonlyMap<string, SuperAgentArtifact>,
): SuperAgentLiveMediaJob[] {
  return jobs
    .filter(job => job.modality !== 'audio')
    .map(job => {
      if (job.state !== 'completed') return job;
      const art = completedArtifactByJobId.get(job.id);
      if (!art || !isUncommittedMidTurnPilotMedia(art, true)) return job;
      return {
        ...job,
        state: 'running' as const,
        stage: 'remote_ready',
        remoteCompletedAt: job.remoteCompletedAt ?? job.finishedAt ?? job.updatedAt,
      };
    });
}

type TranslateFn = (key: string) => string;

export function resolveFrozenRemoteElapsedMs(job: SuperAgentLiveMediaJob): number | undefined {
  if (
    typeof job.remoteCompletedAt !== 'number'
    || !Number.isFinite(job.remoteCompletedAt)
    || typeof job.startedAt !== 'number'
    || !Number.isFinite(job.startedAt)
  ) {
    return undefined;
  }
  return Math.max(0, job.remoteCompletedAt - job.startedAt);
}

export function isRemoteReadyLiveJob(job: SuperAgentLiveMediaJob): boolean {
  return job.state === 'running' && job.stage === 'remote_ready';
}

const GENERIC_FAILURE_SUMMARIES = new Set([
  'generation failed',
  'generation failed.',
  'failed',
  'error',
  'unknown error',
  'cancelled',
  'canceled',
]);

export function resolveLiveMediaFailureReason(
  t: TranslateFn,
  job: SuperAgentLiveMediaJob,
): string | undefined {
  if (job.state !== 'failed' || job.superseded) return undefined;
  const raw = typeof job.errorSummary === 'string' ? job.errorSummary.replace(/\s+/g, ' ').trim() : '';
  const localizedGeneric = t('Generation failed').trim().toLowerCase();
  if (raw) {
    const lower = raw.toLowerCase();
    if (!GENERIC_FAILURE_SUMMARIES.has(lower) && lower !== localizedGeneric) {
      return raw;
    }
  }
  return t('No error details returned. Try again or switch model.');
}

export function formatLiveMediaStageLabel(
  t: TranslateFn,
  job: SuperAgentLiveMediaJob,
  includeProgress = true,
): string {
  if (job.state === 'completed') return t('Ready');
  if (job.state === 'failed') {
    return job.superseded ? t('Switched approach') : t('Generation failed');
  }
  const stage = job.stage || (job.state === 'queued' ? 'queued' : 'generating');
  let base: string;
  switch (stage) {
    case 'uploading':
      base = t('Uploading reference…');
      break;
    case 'submitting':
      base = job.modality === '3d' ? t('Starting 3D model…') : t('Starting generation…');
      break;
    case 'queued_concurrency':
      base = t('Queued · waiting for slot…');
      break;
    case 'queued_busy':
      base = job.queueReason === 'concurrency_limit'
        ? t('Queued · waiting for slot…')
        : t('Service busy · retrying automatically…');
      break;
    case 'queued':
      base = job.queueReason === 'concurrency_limit'
        ? t('Queued · waiting for slot…')
        : t('Queued…');
      break;
    case 'base':
      base = t('Building 3D mesh…');
      break;
    case 'rig':
      base = t('Rigging skeleton…');
      break;
    case 'retarget':
      base = t('Retargeting animations…');
      break;
    case 'postprocess':
      base = t('Optimizing 3D textures…');
      break;
    case 'world':
      base = t('Building 3D scene…');
      break;
    case 'remote_ready':
      base = t('Generated · waiting to save…');
      break;
    case 'downloading':
      base = job.modality === '3d' ? t('Downloading 3D model…') : t('Downloading asset…');
      break;
    case 'saving':
      base = t('Saving asset…');
      break;
    case 'reconnecting':
      base = t('Reconnecting…');
      break;
    default:
      if (job.modality === '3d') base = t('Generating 3D model…');
      else if (job.modality === 'video') base = t('Generating video…');
      else if (job.modality === 'audio') {
        if (job.capabilityId === 'music') base = t('Generating music…');
        else if (job.capabilityId === 'sound-effects') base = t('Generating sound effect…');
        else if (job.capabilityId === 'speech') base = t('Generating voiceover…');
        else base = t('Generating audio…');
      } else {
        base = t('Generating image…');
      }
      break;
  }
  if (
    includeProgress
    && stage !== 'remote_ready'
    && typeof job.progress === 'number'
    && job.progress > 0
    && job.progress < 100
  ) {
    return `${base} ${job.progress}%`;
  }
  return base;
}

export function formatLiveMediaElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}
