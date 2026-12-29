/**
 * Upstream completion timing attribution helpers for Pilot media generation telemetry (OPEND-7941).
 */
import { readPilotRecordString as readStringField } from './media-tracking-errors.ts';

export interface PilotObservedRemoteCompletion {
  readonly completedAtMs: number;
  readonly observedAcceptedAtMs?: number;
  readonly exactFromAmr?: boolean;
}

const MAX_NEGATIVE_CLOCK_SKEW_MS = 5_000;

function readPilotTimestampMs(obj: Record<string, unknown> | null, key: string): number | null {
  if (!obj) return null;
  const val = obj[key];
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) return val;
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val.trim());
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

export function resolvePilotMediaDurationMs(input: {
  job: Record<string, unknown>;
  outputObj: Record<string, unknown> | null;
  jobCount: number;
  fallbackDurationMs: number;
  failureStage?: string;
  knownRemoteCompletedAtByTaskId?: ReadonlyMap<string, PilotObservedRemoteCompletion>;
}): number {
  const createdAt = readPilotTimestampMs(input.job, 'createdAt');
  const updatedAt = readPilotTimestampMs(input.job, 'updatedAt');
  const waitBoundDurationMs =
    createdAt !== null && updatedAt !== null && updatedAt >= createdAt
      ? updatedAt - createdAt
      : input.fallbackDurationMs;

  const remoteTaskId =
    readStringField(input.job, 'remoteTaskId')
    ?? readStringField(input.job, 'taskId')
    ?? (input.jobCount === 1 ? readStringField(input.outputObj, 'taskId') : undefined);
  const observedRemote = remoteTaskId ? input.knownRemoteCompletedAtByTaskId?.get(remoteTaskId) : undefined;
  const directRemoteEndAt =
    readPilotTimestampMs(input.job, 'remoteCompletedAt')
    ?? readPilotTimestampMs(input.job, 'completedAt');
  const remoteEndAt = directRemoteEndAt ?? (observedRemote ? observedRemote.completedAtMs : null);

  if (createdAt === null || input.failureStage === 'save' || remoteEndAt === null) {
    return waitBoundDurationMs;
  }

  let candidateDurationMs: number | null = null;
  if (remoteEndAt >= createdAt) {
    candidateDurationMs = remoteEndAt - createdAt;
  } else if (createdAt - remoteEndAt <= MAX_NEGATIVE_CLOCK_SKEW_MS) {
    // Bounded negative skew between BFF and Pilot clocks: fall back to same-clock BFF elapsed
    // (or 0 when acceptance timestamp is unavailable) rather than wait_all latency.
    candidateDurationMs =
      observedRemote?.observedAcceptedAtMs !== undefined
      && observedRemote.completedAtMs >= observedRemote.observedAcceptedAtMs
        ? observedRemote.completedAtMs - observedRemote.observedAcceptedAtMs
        : 0;
  }
  if (candidateDurationMs === null) {
    return waitBoundDurationMs;
  }
  return updatedAt !== null && updatedAt >= createdAt
    ? Math.min(candidateDurationMs, updatedAt - createdAt)
    : candidateDurationMs;
}
