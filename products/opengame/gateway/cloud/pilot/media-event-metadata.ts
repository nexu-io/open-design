/**
 * Pure media job field normalization helpers for Pilot event translation (OPEND-7941).
 */
import type {
  SuperAgentLiveMediaModality,
  SuperAgentLiveMediaRemoteEndpoint,
} from '../../../shared/super-agent.ts';

export type PilotMediaJobState = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export function parsePilotEventTimestampMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return undefined;
}

export function resolvePilotRemoteMediaEndpoint(
  modality: SuperAgentLiveMediaModality,
  capabilityId?: string,
  rawKind?: string,
): SuperAgentLiveMediaRemoteEndpoint {
  const cap = (capabilityId ?? '').trim().toLowerCase();
  const kind = (rawKind ?? '').trim().toLowerCase();
  if (cap === '3d-world' || kind === 'world_generations' || kind === '3d-world' || kind === 'world') {
    return 'worlds';
  }
  if (modality === '3d') return '3d';
  if (modality === 'audio') return 'audio';
  if (modality === 'video') return 'videos';
  return 'images';
}

export function normalizePilotMediaState(rawState: unknown): PilotMediaJobState | undefined {
  const state = typeof rawState === 'string' ? rawState.trim().toLowerCase() : '';
  if (state === 'queued' || state === 'pending') return 'queued';
  if (state === 'running' || state === 'processing' || state === 'in_progress' || state === 'saving' || state === 'downloading') {
    return 'running';
  }
  if (state === 'completed' || state === 'succeeded' || state === 'done') return 'completed';
  if (state === 'cancelled' || state === 'canceled') return 'cancelled';
  if (state === 'failed' || state === 'error' || state === 'timed_out') return 'failed';
  return undefined;
}

const KNOWN_PILOT_MEDIA_STAGES = new Set([
  'queued',
  'queued_busy',
  'queued_concurrency',
  'submitting',
  'uploading',
  'generating',
  'downloading',
  'saving',
  'reconnecting',
  'base',
  'rig',
  'retarget',
  'postprocess',
  'world',
]);

export function normalizePilotMediaStage(
  state: PilotMediaJobState,
  phase: unknown,
  modality: SuperAgentLiveMediaModality,
  context?: { capabilityId?: string; kind?: string },
): string {
  if (state === 'completed') return 'completed';
  if (state === 'cancelled') return 'cancelled';
  if (state === 'failed') return 'failed';
  const raw = typeof phase === 'string' ? phase.trim().toLowerCase() : '';
  if (raw === 'rigging') return 'rig';
  if (raw === 'retargeting') return 'retarget';
  if (raw === 'postprocessing') return 'postprocess';
  if (KNOWN_PILOT_MEDIA_STAGES.has(raw)) {
    return raw;
  }
  if (state === 'queued') return 'queued';
  if (modality === '3d') {
    const cap = context?.capabilityId?.trim().toLowerCase() ?? '';
    const kind = context?.kind?.trim().toLowerCase() ?? '';
    if (cap === '3d-world' || kind === 'world_generations') return 'world';
    return 'base';
  }
  return 'generating';
}
