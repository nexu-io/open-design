/**
 * Deterministic cadence calculator for Personal Agent scheduled tasks ("Follow up").
 *
 * In cloud mode, local 30s polling intervals are intentionally disabled to avoid
 * duplicate execution across multi-replica pods; schedule CRUD and cadence math
 * stay clean for future distributed lease scheduling.
 */
import type { PersonalAgentScheduleCadence } from '../../shared/personal-agent.ts';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

export function formatScheduleLabel(cadence: PersonalAgentScheduleCadence): string {
  switch (cadence) {
    case 'once':
      return 'One-time';
    case 'hourly':
      return 'Every hour';
    case 'weekly':
      return 'Every week';
    case 'daily':
    default:
      return 'Every day';
  }
}

/**
 * Computes the next trigger ISO timestamp.
 *
 * When `isInitial` is true, `'once'` schedules 10 minutes out so it can run
 * automatically later (or immediately via Run now). After a `'once'` run
 * executes (`isInitial = false`), it returns `null`.
 */
export function computeNextRunAt(
  cadence: PersonalAgentScheduleCadence,
  from: Date = new Date(),
  isInitial = false,
): string | null {
  const base = from.getTime();
  switch (cadence) {
    case 'once':
      return isInitial ? new Date(base + 10 * MINUTE_MS).toISOString() : null;
    case 'hourly':
      return new Date(base + HOUR_MS).toISOString();
    case 'weekly':
      return new Date(base + WEEK_MS).toISOString();
    case 'daily':
    default:
      return new Date(base + DAY_MS).toISOString();
  }
}

export type PersonalAgentScheduler = {
  start: () => void;
  stop: () => void;
  tickNow: () => Promise<void>;
};

export function createPersonalAgentScheduler(options: {
  tickMs?: number;
  onTick: () => Promise<void>;
}): PersonalAgentScheduler {
  const tickMs = options.tickMs ?? 30_000;
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight = false;

  async function tickNow(): Promise<void> {
    if (inFlight) return;
    inFlight = true;
    try {
      await options.onTick();
    } catch (err) {
      // Fail-open: background scheduler tick errors must never crash the host process.
      void err;
    } finally {
      inFlight = false;
    }
  }

  function start(): void {
    if (timer) return;
    timer = setInterval(() => {
      void tickNow();
    }, tickMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  function stop(): void {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  return { start, stop, tickNow };
}
