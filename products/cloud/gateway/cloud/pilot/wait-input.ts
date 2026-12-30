import { setTimeout as delay } from 'node:timers/promises';
import type { PilotClient } from '@powerformer-internal/pilot-sdk';
import { observePilotRequest } from '../../../src/observability/gateway-metrics.ts';

const PILOT_QUEUE_CHECK_MS = 5_000;
const UNKNOWN_APPROVAL_PROBE_RETRY_CAP_MS = 30_000;
const MAX_CONSECUTIVE_UNKNOWN_APPROVAL_PROBES = 3;

const DEFINITIVE_NO_APPROVAL_CODES = new Set([
  'not_found',
  'approval_actor_forbidden',
  'workspace_forbidden',
  'invalid_request',
  'invalid_media_policy',
  'session_expired',
]);

const DEFINITIVE_NO_APPROVAL_STATUSES = new Set([400, 403, 404, 410]);

/**
 * Max silence (no substantive SSE progress and no pending user approval) while an input is `processing`
 * before probing/cancelling. Kept strictly above `LONG_MCP_TOOL_TIMEOUT_MS` (10m) so a timed-out
 * synchronous Cloud MCP tool can return its structured 504 error to Pilot in-turn before cancellation.
 */
export const PILOT_PROCESSING_IDLE_TIMEOUT_MS = 12 * 60_000;

export class PilotQueueTimeout extends Error {}
export class PilotProcessingTimeout extends Error {}

type PilotWaitClient = Pick<PilotClient, 'getInput' | 'waitForInput'>
  & Partial<Pick<PilotClient, 'getTurnApprovals'>>;

export type FinalPilotInput = Awaited<ReturnType<PilotWaitClient['waitForInput']>>;

type StreamProgressUpdate =
  | { kind: 'settled' }
  | { kind: 'draft'; text: string; thinking?: string; thinkingComplete?: boolean; tools: readonly unknown[]; reset?: boolean };

export function createStreamActivityTracker() {
  let lastActivityAt = Date.now();
  let lastDraftSignature = '';
  const markActivity = () => {
    lastActivityAt = Date.now();
  };
  const recordStreamProgress = (update: StreamProgressUpdate) => {
    if (update.kind === 'settled') {
      lastDraftSignature = '';
      markActivity();
      return;
    }
    if (update.reset && !update.text && !update.thinking && !update.thinkingComplete && update.tools.length === 0) {
      // Pilot SDK yields synthetic empty reset drafts on every 15s SSE idle reconnect;
      // ignore empty reconnect resets so the processing idle watchdog still fires on stalled turns.
      return;
    }
    const signature = JSON.stringify([update.text, update.thinking, update.thinkingComplete === true, update.tools]);
    if (signature !== lastDraftSignature) {
      lastDraftSignature = signature;
      markActivity();
    }
  };
  return {
    getLastActivityAt: () => lastActivityAt,
    markActivity,
    recordStreamProgress,
  };
}

function parseExpiresAtMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

async function probePendingApproval(
  client: PilotWaitClient,
  sessionId: string,
  requestId: string,
  waitSignal: AbortSignal,
): Promise<'pending' | 'none' | 'unknown'> {
  if (typeof client.getTurnApprovals !== 'function') return 'none';
  try {
    const res = await client.getTurnApprovals(sessionId, requestId, {
      signal: AbortSignal.any([waitSignal, AbortSignal.timeout(PILOT_QUEUE_CHECK_MS)]),
    });
    const approvals = (res as { approvals?: unknown } | null)?.approvals;
    if (!Array.isArray(approvals)) return 'none';
    const now = Date.now();
    const hasActivePending = approvals.some((item) => {
      const rec = item as { status?: unknown; expiresAt?: unknown } | null;
      if (rec?.status !== 'pending') return false;
      const expiresAtMs = parseExpiresAtMs(rec.expiresAt);
      return expiresAtMs === null || expiresAtMs > now;
    });
    return hasActivePending ? 'pending' : 'none';
  } catch (error) {
    if (waitSignal.aborted) throw error;
    const rec = error && typeof error === 'object' ? (error as Record<string, unknown>) : null;
    const code = typeof rec?.code === 'string' ? rec.code.trim().toLowerCase() : '';
    const status = typeof rec?.status === 'number'
      ? rec.status
      : typeof rec?.httpStatus === 'number'
        ? rec.httpStatus
        : undefined;
    if (status === 401 || code === 'authentication' || code === 'unauthorized') {
      return 'unknown';
    }
    if (
      DEFINITIVE_NO_APPROVAL_CODES.has(code)
      || (status !== undefined && DEFINITIVE_NO_APPROVAL_STATUSES.has(status))
      || (code === 'http_error' && rec?.retryable === false)
    ) {
      return 'none';
    }
    return 'unknown';
  }
}

/** An HTTP acceptance is only a queue receipt, not proof that a worker has started the input. */
export async function waitForPilotInput(input: {
  client: PilotWaitClient;
  sessionId: string;
  requestId: string;
  signal: AbortSignal;
  queueDeadlineMs?: number;
  processingIdleTimeoutMs?: number;
  getLastActivityAt?: () => number;
  markActivity?: () => void;
  hasStarted?: () => boolean;
  onProcessing?: () => void | Promise<void>;
}): Promise<FinalPilotInput> {
  const { client, sessionId, requestId, signal, queueDeadlineMs, processingIdleTimeoutMs } = input;
  const wait = (waitSignal: AbortSignal) =>
    observePilotRequest('wait_for_input', () => client.waitForInput(sessionId, requestId, waitSignal));
  const hasIdleWatchdog =
    typeof processingIdleTimeoutMs === 'number' && Number.isFinite(processingIdleTimeoutMs) && processingIdleTimeoutMs > 0;
  if (queueDeadlineMs === undefined && !hasIdleWatchdog) return wait(signal);
  const stopCheck = new AbortController();
  const waitSignal = AbortSignal.any([signal, stopCheck.signal]);
  const pending = wait(waitSignal);
  const racers: Promise<FinalPilotInput>[] = [pending];

  if (queueDeadlineMs !== undefined) {
    const checkQueue = async (): Promise<FinalPilotInput> => {
      await delay(queueDeadlineMs, undefined, { signal: waitSignal });
      if (input.hasStarted?.()) return pending;
      const status = await observePilotRequest('get_input', () =>
        client.getInput(sessionId, requestId, AbortSignal.any([waitSignal, AbortSignal.timeout(PILOT_QUEUE_CHECK_MS)])));
      waitSignal.throwIfAborted();
      if (status.state === 'completed' || status.state === 'failed' || status.state === 'cancelled') return status;
      if (status.state === 'queued') throw new PilotQueueTimeout();
      if (status.state !== 'processing') throw new Error('Unknown Pilot input state');
      // Processing can legitimately take much longer, including waiting for approval or media generation.
      input.markActivity?.();
      await input.onProcessing?.();
      return pending;
    };
    racers.push(checkQueue());
  }

  if (hasIdleWatchdog) {
    const checkProcessingIdle = async (): Promise<FinalPilotInput> => {
      let consecutiveUnknownProbes = 0;
      let lastKnownActivityAt = input.getLastActivityAt ? input.getLastActivityAt() : Date.now();
      while (!waitSignal.aborted) {
        const lastAt = input.getLastActivityAt ? input.getLastActivityAt() : Date.now();
        if (lastAt > lastKnownActivityAt) {
          consecutiveUnknownProbes = 0;
          lastKnownActivityAt = lastAt;
        }
        const remaining = lastAt + processingIdleTimeoutMs - Date.now();
        if (remaining > 0) {
          await delay(remaining, undefined, { signal: waitSignal });
          continue;
        }
        const observedActivityAt = lastAt;
        const status = await observePilotRequest('get_input', () =>
          client.getInput(sessionId, requestId, AbortSignal.any([waitSignal, AbortSignal.timeout(PILOT_QUEUE_CHECK_MS)])));
        waitSignal.throwIfAborted();
        if (status.state === 'completed' || status.state === 'failed' || status.state === 'cancelled') {
          return status;
        }
        if (status.state === 'processing') {
          const approvalState = await probePendingApproval(client, sessionId, requestId, waitSignal);
          waitSignal.throwIfAborted();
          if (approvalState === 'pending') {
            consecutiveUnknownProbes = 0;
            input.markActivity?.();
            continue;
          }
          // Re-check SSE activity after async probes so a turn that emitted progress
          // during the probe is never cancelled as stalled.
          if ((input.getLastActivityAt?.() ?? observedActivityAt) > observedActivityAt) {
            consecutiveUnknownProbes = 0;
            continue;
          }
          if (approvalState === 'unknown') {
            consecutiveUnknownProbes += 1;
            if (consecutiveUnknownProbes >= MAX_CONSECUTIVE_UNKNOWN_APPROVAL_PROBES) {
              throw new PilotProcessingTimeout();
            }
            await delay(
              Math.min(processingIdleTimeoutMs, UNKNOWN_APPROVAL_PROBE_RETRY_CAP_MS),
              undefined,
              { signal: waitSignal },
            );
            continue;
          }
          throw new PilotProcessingTimeout();
        }
        // Still queued (owned by queueDeadlineMs) or unrecognized: reset activity window and wait.
        consecutiveUnknownProbes = 0;
        input.markActivity?.();
      }
      return pending;
    };
    racers.push(checkProcessingIdle());
  }

  try {
    return await Promise.race(racers);
  } finally {
    stopCheck.abort();
  }
}
