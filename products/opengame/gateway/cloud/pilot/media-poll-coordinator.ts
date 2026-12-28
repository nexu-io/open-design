/**
 * Pod-wide shared concurrency cap and upstream transient-error circuit breaker
 * for read-only AMR media task polling (OPEND-7941).
 *
 * Keeps multi-turn bursts bounded per pod and smoothly pauses/probes during
 * shared upstream 429/5xx/network incidents without allowing a single tenant's
 * 401/403/404 to impact other turns.
 */

const DEFAULT_POD_MAX_CONCURRENCY = 32;
const DEFAULT_POD_CIRCUIT_THRESHOLD = 12;
const DEFAULT_POD_COOLDOWN_BASE_MS = 5_000;
const DEFAULT_POD_COOLDOWN_MAX_MS = 30_000;
const HALF_OPEN_WAIT_MS = 1_000;

export interface PilotMediaPollPermit {
  readonly isHalfOpenProbe: boolean;
  release(): void;
}

export type PilotMediaPollAdmission =
  | { readonly kind: 'deferred'; readonly deferUntilMs: number }
  | { readonly kind: 'granted'; readonly permit: PilotMediaPollPermit };

export interface PilotMediaPollCoordinator {
  acquire(nowMs: number, signal?: AbortSignal): Promise<PilotMediaPollAdmission>;
  cooldownUntilMs(nowMs: number): number;
  recordSuccess(): void;
  recordTransientFailure(nowMs: number, retryAfterMs?: number): number;
  getStats(): {
    readonly inFlight: number;
    readonly queuedWaiters: number;
    readonly consecutiveFailures: number;
    readonly cooldownUntil: number;
    readonly halfOpenProbeActive: boolean;
  };
}

export interface PilotMediaPollCoordinatorOptions {
  readonly maxConcurrency?: number;
  readonly circuitThreshold?: number;
  readonly cooldownBaseMs?: number;
  readonly cooldownMaxMs?: number;
}

interface SlotWaiter {
  settled: boolean;
  resolve: (granted: boolean) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
}

function makeAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) return signal.reason;
  const err = new Error('Media poll coordinator acquire aborted');
  err.name = 'AbortError';
  return err;
}

export function createPilotMediaPollCoordinator(
  options: PilotMediaPollCoordinatorOptions = {},
): PilotMediaPollCoordinator {
  const maxConcurrency = Math.max(1, Math.floor(options.maxConcurrency ?? DEFAULT_POD_MAX_CONCURRENCY));
  const circuitThreshold = Math.max(1, Math.floor(options.circuitThreshold ?? DEFAULT_POD_CIRCUIT_THRESHOLD));
  const cooldownBaseMs = Math.max(500, Math.floor(options.cooldownBaseMs ?? DEFAULT_POD_COOLDOWN_BASE_MS));
  const cooldownMaxMs = Math.max(cooldownBaseMs, Math.floor(options.cooldownMaxMs ?? DEFAULT_POD_COOLDOWN_MAX_MS));

  let inFlight = 0;
  const waiters: SlotWaiter[] = [];
  let consecutiveFailures = 0;
  let tripCount = 0;
  let cooldownUntil = 0;
  let halfOpenProbeActive = false;

  const releaseSlot = (wasProbe: boolean) => {
    if (wasProbe) {
      halfOpenProbeActive = false;
    }
    while (waiters.length > 0) {
      const next = waiters.shift()!;
      if (next.settled) continue;
      next.settled = true;
      next.cleanup();
      // Atomic slot handoff: keep `inFlight` steady so concurrent bursts cannot overshoot `maxConcurrency`.
      next.resolve(true);
      return;
    }
    inFlight = Math.max(0, inFlight - 1);
  };

  const makePermit = (isHalfOpenProbe: boolean): PilotMediaPollPermit => {
    let released = false;
    return {
      isHalfOpenProbe,
      release() {
        if (released) return;
        released = true;
        releaseSlot(isHalfOpenProbe);
      },
    };
  };

  const waitForSlot = (signal?: AbortSignal): Promise<void> => {
    if (signal?.aborted) {
      return Promise.reject(makeAbortError(signal));
    }
    if (inFlight < maxConcurrency) {
      inFlight += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: SlotWaiter = {
        settled: false,
        resolve: () => resolve(),
        reject,
        cleanup: () => {
          if (signal && onAbort) {
            signal.removeEventListener('abort', onAbort);
          }
        },
      };
      const onAbort = signal
        ? () => {
            if (waiter.settled) return;
            waiter.settled = true;
            const idx = waiters.indexOf(waiter);
            if (idx >= 0) waiters.splice(idx, 1);
            reject(makeAbortError(signal));
          }
        : undefined;
      if (signal && onAbort) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      waiters.push(waiter);
    });
  };

  return {
    cooldownUntilMs(nowMs: number): number {
      if (cooldownUntil > nowMs) return cooldownUntil;
      if (halfOpenProbeActive) return nowMs + HALF_OPEN_WAIT_MS;
      return 0;
    },

    async acquire(nowMs: number, signal?: AbortSignal): Promise<PilotMediaPollAdmission> {
      if (signal?.aborted) {
        throw makeAbortError(signal);
      }
      if (cooldownUntil > nowMs) {
        return { kind: 'deferred', deferUntilMs: cooldownUntil };
      }
      if (halfOpenProbeActive) {
        return { kind: 'deferred', deferUntilMs: nowMs + HALF_OPEN_WAIT_MS };
      }

      const needsProbe = cooldownUntil > 0 && nowMs >= cooldownUntil;
      if (needsProbe) {
        // Reserve single half-open probe before awaiting slot to avoid post-cooldown stampede.
        halfOpenProbeActive = true;
      }

      try {
        await waitForSlot(signal);
      } catch (error) {
        if (needsProbe) halfOpenProbeActive = false;
        throw error;
      }

      // Re-check circuit state in case another request tripped cooldown while we queued for a slot.
      if (!needsProbe && cooldownUntil > nowMs) {
        releaseSlot(false);
        return { kind: 'deferred', deferUntilMs: cooldownUntil };
      }
      if (!needsProbe && halfOpenProbeActive) {
        releaseSlot(false);
        return { kind: 'deferred', deferUntilMs: nowMs + HALF_OPEN_WAIT_MS };
      }

      return { kind: 'granted', permit: makePermit(needsProbe) };
    },

    recordSuccess(): void {
      consecutiveFailures = 0;
      tripCount = 0;
      cooldownUntil = 0;
      halfOpenProbeActive = false;
    },

    recordTransientFailure(nowMs: number, retryAfterMs?: number): number {
      consecutiveFailures += 1;
      const boundedRetryAfter =
        typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
          ? Math.min(cooldownMaxMs, Math.round(retryAfterMs))
          : 0;

      if (halfOpenProbeActive || consecutiveFailures >= circuitThreshold) {
        tripCount += 1;
        halfOpenProbeActive = false;
        const expCooldown = Math.min(cooldownMaxMs, cooldownBaseMs * 2 ** Math.min(tripCount - 1, 3));
        const durationMs = Math.max(expCooldown, boundedRetryAfter);
        cooldownUntil = Math.max(cooldownUntil, nowMs + durationMs);
        return cooldownUntil;
      }

      if (boundedRetryAfter >= 2_000) {
        cooldownUntil = Math.max(cooldownUntil, nowMs + boundedRetryAfter);
        return cooldownUntil;
      }

      return 0;
    },

    getStats() {
      return {
        inFlight,
        queuedWaiters: waiters.length,
        consecutiveFailures,
        cooldownUntil,
        halfOpenProbeActive,
      };
    },
  };
}

export const defaultPilotMediaPollCoordinator: PilotMediaPollCoordinator = createPilotMediaPollCoordinator();
