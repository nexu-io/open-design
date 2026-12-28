/**
 * Single-shot read-only observation parser and validator for AMR media tasks
 * across all 5 endpoints (`audio`, `images`, `videos`, `3d`, `worlds`) (OPEND-7941).
 */
import { CONCURRENCY_GATE_ERROR_CODES } from '../../shared/monetization-gate.ts';
import {
  GatewayError,
  type GatewayMediaTaskEndpoint,
  type GatewayObservedMediaTask,
} from './model-gateway.ts';

export const MEDIA_TASK_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._~:-]{0,179}$/;
export const OBSERVE_MEDIA_ENDPOINTS = new Set<GatewayMediaTaskEndpoint>(['audio', 'images', 'videos', '3d', 'worlds']);
export const OBSERVE_MEDIA_TIMEOUT_MS = 5_000;

const MAX_RETRY_AFTER_PARSE_MS = 24 * 60 * 60_000;
const RESET_INSTANT_RE = /\b(?:resets?(?:\s+at)?|try again after)\s+(\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:?\d{2}))/i;

export function parseGatewayRetryAfterMs(headerValue: string | null | undefined, nowMs = Date.now()): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const sec = Number(trimmed);
    if (!Number.isFinite(sec) || sec <= 0) return undefined;
    return Math.min(MAX_RETRY_AFTER_PARSE_MS, Math.max(1, Math.round(sec * 1000)));
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isFinite(dateMs)) return undefined;
  const deltaMs = Math.round(dateMs - nowMs);
  return deltaMs > 0 ? Math.min(MAX_RETRY_AFTER_PARSE_MS, deltaMs) : undefined;
}

export function readBodyRetryAfterMs(body: Record<string, unknown>, error?: Record<string, unknown>, nowMs = Date.now()): number | undefined {
  const rawMs = error?.retry_after_ms ?? error?.retryAfterMs ?? body.retry_after_ms ?? body.retryAfterMs;
  if (typeof rawMs === 'number' && Number.isFinite(rawMs) && rawMs > 0) {
    return Math.min(MAX_RETRY_AFTER_PARSE_MS, Math.round(rawMs));
  }
  const rawSec = error?.retry_after ?? body.retry_after;
  if (typeof rawSec === 'number' && Number.isFinite(rawSec) && rawSec > 0) {
    return Math.min(MAX_RETRY_AFTER_PARSE_MS, Math.round(rawSec * 1000));
  }
  const message = [error?.message, body.message, typeof body.error === 'string' ? body.error : undefined].find(
    (item): item is string => typeof item === 'string' && item.trim().length > 0,
  );
  if (message) {
    const match = RESET_INSTANT_RE.exec(message);
    if (match?.[1]) {
      const resetMs = Date.parse(match[1]);
      if (Number.isFinite(resetMs) && resetMs > nowMs) {
        return Math.min(MAX_RETRY_AFTER_PARSE_MS, Math.round(resetMs - nowMs));
      }
    }
  }
  return undefined;
}

const RECOGNIZED_MEDIA_STAGES = new Set([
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

function parseTimestampMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.round(value);
  if (typeof value === 'string' && value.trim()) {
    const ms = Date.parse(value.trim());
    if (Number.isFinite(ms) && ms > 0) return Math.round(ms);
  }
  return undefined;
}

export function buildObserveMediaTaskUrl(
  apiUrl: string,
  input: { endpoint: GatewayMediaTaskEndpoint; remoteTaskId: string },
): string {
  if (!OBSERVE_MEDIA_ENDPOINTS.has(input.endpoint)) {
    throw new GatewayError('invalid_request', 'Invalid OpenDesign media endpoint', { status: 400 });
  }
  if (!MEDIA_TASK_ID_PATTERN.test(input.remoteTaskId)) {
    throw new GatewayError('invalid_request', 'Invalid OpenDesign media task ID', { status: 400 });
  }
  return `${apiUrl}/api/v1/media/${input.endpoint}/tasks/${encodeURIComponent(input.remoteTaskId)}`;
}

export function parseObservedMediaTaskBody(
  remoteTaskId: string,
  body: Record<string, unknown>,
  retryAfterMs?: number,
): GatewayObservedMediaTask {
  const rawStatus = typeof body.status === 'string' ? body.status.trim().toLowerCase() : '';
  let status: GatewayObservedMediaTask['status'];
  if (rawStatus === 'queued' || rawStatus === 'pending' || rawStatus === 'submitted') {
    status = 'queued';
  } else if (rawStatus === 'running' || rawStatus === 'processing' || rawStatus === 'in_progress') {
    status = 'running';
  } else if (rawStatus === 'succeeded' || rawStatus === 'completed' || rawStatus === 'done') {
    status = 'succeeded';
  } else if (rawStatus === 'cancelled' || rawStatus === 'canceled') {
    status = 'cancelled';
  } else if (rawStatus === 'failed' || rawStatus === 'error' || rawStatus === 'timed_out') {
    status = 'failed';
  } else {
    throw new GatewayError('provider_error', `Unknown OpenDesign media task status: ${rawStatus || '<empty>'}`);
  }

  const rawStage = typeof body.stage === 'string'
    ? body.stage.trim().toLowerCase()
    : typeof body.phase === 'string'
      ? body.phase.trim().toLowerCase()
      : '';
  const mappedStage =
    rawStage === 'rigging'
      ? 'rig'
      : rawStage === 'retargeting'
        ? 'retarget'
        : rawStage === 'postprocessing'
          ? 'postprocess'
          : rawStage;
  const normalizedStage = RECOGNIZED_MEDIA_STAGES.has(mappedStage) ? mappedStage : undefined;

  const rawProgress = typeof body.progress === 'number' && Number.isFinite(body.progress)
    ? Math.max(0, Math.min(100, Math.round(body.progress)))
    : undefined;

  const errorObj = body.error && typeof body.error === 'object' && !Array.isArray(body.error)
    ? body.error as Record<string, unknown>
    : undefined;
  const errorCode = [errorObj?.code, errorObj?.error_code, body.error_code, body.errorCode, body.code].find(
    (item): item is string => typeof item === 'string' && item.trim().length > 0,
  )?.trim();
  const errorMessage = [
    errorObj?.message,
    body.error_message,
    body.errorMessage,
    typeof body.error === 'string' ? body.error : undefined,
    body.message,
  ].find((item): item is string => typeof item === 'string' && item.trim().length > 0)?.trim();
  const retryable = typeof errorObj?.retryable === 'boolean'
    ? errorObj.retryable
    : typeof body.retryable === 'boolean'
      ? body.retryable
      : undefined;

  const rawQueueReason = typeof body.queue_reason === 'string'
    ? body.queue_reason.trim().toLowerCase()
    : typeof body.queueReason === 'string'
      ? body.queueReason.trim().toLowerCase()
      : '';
  const queueReason: GatewayObservedMediaTask['queueReason'] =
    rawQueueReason === 'concurrency_limit' || rawQueueReason === 'server_busy'
      ? rawQueueReason
      : status === 'queued' && (
          normalizedStage === 'queued_concurrency'
          || (errorCode !== undefined && CONCURRENCY_GATE_ERROR_CODES.has(errorCode.toLowerCase()))
        )
        ? 'concurrency_limit'
        : status === 'queued' && normalizedStage === 'queued_busy'
          ? 'server_busy'
          : undefined;

  const createdAtMs = parseTimestampMs(body.created_at ?? body.createdAt);
  const startedAtMs = parseTimestampMs(body.started_at ?? body.startedAt);
  const completedAtMs = parseTimestampMs(body.completed_at ?? body.completedAt);

  return {
    remoteTaskId,
    status,
    ...(normalizedStage ? { stage: normalizedStage } : {}),
    ...(rawProgress !== undefined ? { progress: rawProgress } : {}),
    ...(queueReason ? { queueReason } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(createdAtMs !== undefined ? { createdAtMs } : {}),
    ...(startedAtMs !== undefined ? { startedAtMs } : {}),
    ...(completedAtMs !== undefined ? { completedAtMs } : {}),
    ...(status === 'failed' || status === 'cancelled'
      ? {
          ...(errorCode ? { errorCode } : {}),
          ...(errorMessage ? { errorMessage } : {}),
          ...(retryable !== undefined ? { retryable } : {}),
        }
      : {}),
  };
}
