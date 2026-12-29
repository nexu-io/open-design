import { setTimeout as delay } from 'node:timers/promises';
import type { Logger } from '../infra/logger.ts';

export class WorkflowAppLeaseLostError extends Error {
  constructor() {
    super('Workflow run lease lost or run cancelled during LLM script planning');
    this.name = 'WorkflowAppLeaseLostError';
  }
}

export function formatPilotFailureMessage(code: string | undefined, fallback: string): string {
  switch (code) {
    case 'quota_exceeded':
    case 'insufficient_balance':
      return 'Insufficient balance to analyze the script with LLM. Please top up credits and retry.';
    case 'model_not_entitled':
      return 'Current workspace plan does not include an eligible text LLM model for script planning.';
    case 'unauthorized':
    case 'workspace_forbidden':
    case 'ticket_expired':
      return 'Workspace authorization failed while calling text LLM for script planning.';
    case 'rate_limited':
      return 'Text LLM is temporarily rate-limited. Please retry in a moment.';
    default:
      return fallback;
  }
}

interface TurnStatus {
  requestId?: string;
  state?: string;
  reason?: string | null;
  error?: { code?: string; message?: string };
}

interface StoryboardTurn {
  requestId: string;
  onHeartbeat?: () => Promise<boolean | void>;
  pollInitialMs?: number;
  pollMaxMs?: number;
  heartbeatIntervalMs?: number;
  timeoutMs?: number;
  logger?: Logger;
  submit: (timeoutMs: number) => Promise<unknown>;
  status: (timeoutMs: number) => Promise<TurnStatus>;
  history: (timeoutMs: number) => Promise<{ items?: Array<{ type?: string; text?: string }> }>;
  cancel: () => Promise<void>;
}

const QUEUE_MS = 90_000;
const PROCESSING_MS = 180_000;
const RESULT_MS = 15_000;
const MAX_READ_FAILURES = 5;
const RESULT_UNAVAILABLE = 'The script analysis result is not available yet. No new model request was sent.';

function transient(error: unknown, reading: boolean): boolean {
  const status = (error as { status?: number } | undefined)?.status;
  return status === undefined || status === 408 || status >= 500 || (reading && status === 429);
}

type Phase = 'confirming' | 'queued' | 'processing' | 'completed';

function timeoutMessage(phase: Phase): string {
  if (phase === 'processing') return 'Script analysis timed out waiting for LLM response';
  if (phase === 'queued') return 'Script analysis timed out in the LLM queue';
  return RESULT_UNAVAILABLE;
}

async function submitOnce(turn: StoryboardTurn, timeoutMs: number): Promise<'queued' | 'confirming'> {
  try {
    await turn.submit(timeoutMs);
    return 'queued';
  } catch (error) {
    if (!transient(error, false)) throw error;
    // A lost receipt may hide a paid turn. Only read the original input by request ID.
    turn.logger?.warn('Checking unacknowledged Pilot storyboard input', { requestId: turn.requestId });
    return 'confirming';
  }
}

export async function runStoryboardTurn(turn: StoryboardTurn): Promise<string> {
  const startedAt = Date.now();
  const hardStop = startedAt + (turn.timeoutMs ?? QUEUE_MS + PROCESSING_MS + RESULT_MS);
  const heartbeatMs = turn.heartbeatIntervalMs ?? 5_000;
  const initialMs = turn.pollInitialMs ?? 400;
  let pollMs = initialMs;
  let renewedAt: number | undefined;
  let phase: Phase = 'queued';
  let deadline = hardStop;
  let failures = 0;
  let pending = false;
  const heartbeat = async () => {
    if (!turn.onHeartbeat || (renewedAt !== undefined && Date.now() - renewedAt < heartbeatMs)) return;
    if (await turn.onHeartbeat() === false) throw new WorkflowAppLeaseLostError();
    renewedAt = Date.now();
  };
  const remaining = () => {
    const ms = deadline - Date.now();
    if (ms > 0) return ms;
    throw new Error(timeoutMessage(phase));
  };
  const backoff = async () => {
    await delay(Math.min(pollMs, remaining()));
    pollMs = Math.min(turn.pollMaxMs ?? 2_000, Math.round(pollMs * 1.6));
  };

  try {
    await heartbeat();
    phase = await submitOnce(turn, Math.min(20_000, remaining()));
    pending = true;
    deadline = Math.min(hardStop, Date.now() + QUEUE_MS);
    for (;;) {
      await heartbeat();
      const timeoutMs = Math.min(8_000, remaining());
      let status: TurnStatus;
      try {
        if (phase === 'completed') {
          const { items } = await turn.history(timeoutMs);
          const answer = items?.findLast(item => item.type === 'assistant' && typeof item.text === 'string' && item.text.trim());
          if (answer?.text) return answer.text.trim();
          // A completed input can become visible before its assistant history is replicated.
          throw new Error(RESULT_UNAVAILABLE);
        }
        status = await turn.status(timeoutMs);
        if (phase === 'confirming' && status.state === 'unknown') throw new Error(RESULT_UNAVAILABLE);
        failures = 0;
      } catch (error) {
        const reconciling = phase === 'confirming' || phase === 'completed';
        const notFound = (error as { status?: number })?.status === 404;
        if (!transient(error, true) && !(notFound && reconciling)) throw error;
        if (++failures > MAX_READ_FAILURES) {
          if (reconciling) throw new Error(RESULT_UNAVAILABLE, { cause: error });
          throw error;
        }
        await backoff();
        continue;
      }
      if (status.requestId && status.requestId !== turn.requestId) throw new Error('Unexpected Pilot input ID');
      if (status.state === 'completed') {
        pending = false;
        phase = 'completed';
        deadline = Math.min(hardStop, Date.now() + RESULT_MS);
        pollMs = initialMs;
        continue;
      }
      if (status.state === 'failed' || status.state === 'cancelled') {
        pending = false;
        throw new Error(formatPilotFailureMessage(
          status.error?.code ?? status.reason ?? undefined,
          status.error?.message || status.reason || `Script analysis ${status.state}`,
        ));
      }
      if (status.state === 'processing') {
        // Repeated processing snapshots and stale queue reads must not reset the deadline.
        if (phase !== 'processing') {
          phase = 'processing';
          deadline = Math.min(hardStop, Date.now() + PROCESSING_MS);
          turn.logger?.info('Pilot storyboard input started processing', {
            requestId: turn.requestId, elapsedMs: Date.now() - startedAt,
          });
        }
      } else if (status.state === 'queued') {
        if (phase === 'confirming') phase = 'queued';
      } else {
        throw new Error(`Script analysis returned unexpected state: ${String(status.state ?? 'unknown')}`);
      }
      await backoff();
    }
  } catch (error) {
    if (pending || (phase !== 'completed' && error instanceof WorkflowAppLeaseLostError)) await turn.cancel();
    throw error;
  }
}
