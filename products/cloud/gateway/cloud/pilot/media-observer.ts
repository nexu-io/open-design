/**
 * Turn-scoped BFF AMR media task observer for Cloud Pilot turns (OPEND-7941).
 *
 * Lazily polls read-only AMR media task endpoints (`audio`, `images`, `videos`, `3d`, `worlds`)
 * while a Pilot turn has in-flight remote media tasks, decoupling live progress cards from the
 * Agent's eventual `opendesign_job_read(wait_all)` call.
 *
 * Dispatches tasks slot-by-slot (no batch head-of-line blocking), coalesces same-tick updates
 * via microtask, and coordinates through a pod-wide concurrency cap + shared upstream cooldown.
 */
import path from 'node:path';
import type {
  ObservedRemoteMediaTask,
  SuperAgentLiveMediaRemoteEndpoint,
} from '../../../shared/live-media-types.ts';
import type { SuperAgentLiveMediaState } from '../../../shared/super-agent.ts';
import {
  defaultPilotMediaPollCoordinator,
  type PilotMediaPollCoordinator,
} from './media-poll-coordinator.ts';

export type { ObservedRemoteMediaTask };

export type PilotMediaTaskObserver = (input: {
  endpoint: SuperAgentLiveMediaRemoteEndpoint;
  remoteTaskId: string;
  signal?: AbortSignal;
}) => Promise<ObservedRemoteMediaTask | null>;

export interface ObservedMediaJobEvent {
  readonly jobKey: string;
  readonly remoteTaskId: string;
  readonly state: SuperAgentLiveMediaState;
  readonly stage: string;
  readonly queueReason?: 'concurrency_limit' | 'server_busy';
  readonly progress?: number;
  readonly remoteCompletedAt?: number;
  readonly observedAcceptedAtMs?: number;
  readonly exactFromAmr?: boolean;
  readonly superseded?: boolean;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

export interface WatchMediaTaskInput {
  readonly jobKey: string;
  readonly remoteTaskId: string;
  readonly endpoint: SuperAgentLiveMediaRemoteEndpoint;
  readonly acceptedAt?: number;
}

export interface PilotMediaTurnObserver {
  watch(input: WatchMediaTaskInput): void;
  unwatch(jobKey: string): void;
  stop(): void;
  hasTasks(): boolean;
  isStopped(): boolean;
  isDisabled(): boolean;
}

export interface PilotMediaTurnObserverOptions {
  readonly observeTask: PilotMediaTaskObserver;
  readonly onUpdates: (updates: readonly ObservedMediaJobEvent[]) => void;
  readonly coordinator?: PilotMediaPollCoordinator;
  readonly maxConcurrency?: number;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly warn?: (message: string, meta?: Record<string, unknown>) => void;
}

const DEFAULT_MAX_CONCURRENCY = 4;
const FAST_FIRST_POLL_MS = 1_000;
const SLOW_FIRST_POLL_MS = 2_000;
const SLOW_BASE_POLL_MS = 4_000;
const SLOW_MIN_RETRY_AFTER_MS = 2_000;
const SLOW_MAX_RETRY_AFTER_MS = 8_000;
const MAX_BACKOFF_MS = 15_000;
const MAX_NOT_FOUND_PER_TASK = 2;
const CIRCUIT_BREAKER_THRESHOLD = 10;

const boundObservers = new Map<string, PilotMediaTaskObserver>();

/** Binds a per-workspace-directory AMR media task observer; pass `undefined` on bridge close to clear. */
export function setPilotMediaTaskObserver(
  directory: string,
  observer: PilotMediaTaskObserver | undefined,
): void {
  const resolved = path.resolve(directory);
  if (observer) boundObservers.set(resolved, observer);
  else boundObservers.delete(resolved);
}

export function getPilotMediaTaskObserver(directory: string): PilotMediaTaskObserver | undefined {
  return boundObservers.get(path.resolve(directory));
}

function isFastEndpoint(endpoint: SuperAgentLiveMediaRemoteEndpoint): boolean {
  return endpoint === 'audio' || endpoint === 'images';
}

function jitteredMs(baseMs: number, random: () => number): number {
  const sample = Math.max(0, Math.min(1, random()));
  return Math.max(100, Math.round(baseMs * (0.85 + sample * 0.30)));
}

export function computeMediaPollIntervalMs(
  endpoint: SuperAgentLiveMediaRemoteEndpoint,
  elapsedMs: number,
  retryAfterMs: number | undefined,
  random: () => number = Math.random,
): number {
  const validRetryAfterMs =
    typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0
      ? Math.round(retryAfterMs)
      : undefined;
  if (isFastEndpoint(endpoint)) {
    const baseMs = elapsedMs < 15_000 ? 1_500 : elapsedMs < 60_000 ? 3_000 : 5_000;
    const cadenceMs = jitteredMs(baseMs, random);
    if (validRetryAfterMs !== undefined) {
      return Math.min(SLOW_MAX_RETRY_AFTER_MS, Math.max(cadenceMs, validRetryAfterMs));
    }
    return cadenceMs;
  }
  if (validRetryAfterMs !== undefined) {
    return Math.min(SLOW_MAX_RETRY_AFTER_MS, Math.max(SLOW_MIN_RETRY_AFTER_MS, validRetryAfterMs));
  }
  return jitteredMs(SLOW_BASE_POLL_MS, random);
}

function errorStatusOf(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' && Number.isInteger(status) ? status : undefined;
}

function errorRetryAfterOf(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const value = (error as { retryAfterMs?: unknown }).retryAfterMs;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: unknown }).name;
  return name === 'AbortError';
}

interface WatchedTaskState {
  readonly jobKey: string;
  readonly remoteTaskId: string;
  readonly endpoint: SuperAgentLiveMediaRemoteEndpoint;
  readonly acceptedAt: number;
  nextPollAt: number;
  inFlight: boolean;
  notFoundCount: number;
}

function mapObservedToEvent(
  task: WatchedTaskState,
  observed: ObservedRemoteMediaTask,
  observedAtMs: number,
): ObservedMediaJobEvent {
  if (observed.status === 'succeeded') {
    return {
      jobKey: task.jobKey,
      remoteTaskId: task.remoteTaskId,
      state: 'running',
      stage: 'remote_ready',
      remoteCompletedAt: observed.completedAtMs ?? observedAtMs,
      observedAcceptedAtMs: task.acceptedAt,
      exactFromAmr: observed.completedAtMs !== undefined,
      ...(observed.progress !== undefined ? { progress: observed.progress } : {}),
    };
  }
  if (observed.status === 'cancelled') {
    return {
      jobKey: task.jobKey,
      remoteTaskId: task.remoteTaskId,
      state: 'failed',
      stage: 'cancelled',
      superseded: true,
      remoteCompletedAt: observed.completedAtMs ?? observedAtMs,
      observedAcceptedAtMs: task.acceptedAt,
      exactFromAmr: observed.completedAtMs !== undefined,
      errorCode: observed.errorCode,
      errorMessage: 'Cancelled',
    };
  }
  if (observed.status === 'failed') {
    return {
      jobKey: task.jobKey,
      remoteTaskId: task.remoteTaskId,
      state: 'failed',
      stage: 'failed',
      remoteCompletedAt: observed.completedAtMs ?? observedAtMs,
      observedAcceptedAtMs: task.acceptedAt,
      exactFromAmr: observed.completedAtMs !== undefined,
      errorCode: observed.errorCode,
      errorMessage: observed.errorMessage ?? observed.errorCode ?? 'Generation failed',
    };
  }
  if (observed.status === 'queued') {
    const stage =
      observed.queueReason === 'concurrency_limit'
        ? 'queued_concurrency'
        : observed.queueReason === 'server_busy'
          ? 'queued_busy'
          : observed.stage === 'queued_concurrency' || observed.stage === 'queued_busy'
            ? observed.stage
            : 'queued';
    return {
      jobKey: task.jobKey,
      remoteTaskId: task.remoteTaskId,
      state: 'queued',
      stage,
      ...(observed.queueReason ? { queueReason: observed.queueReason } : {}),
    };
  }
  return {
    jobKey: task.jobKey,
    remoteTaskId: task.remoteTaskId,
    state: 'running',
    stage: observed.stage && observed.stage !== 'queued' && observed.stage !== 'submitting'
      ? observed.stage
      : 'generating',
    ...(observed.progress !== undefined ? { progress: observed.progress } : {}),
  };
}

export function createPilotMediaTurnObserver(
  options: PilotMediaTurnObserverOptions,
): PilotMediaTurnObserver {
  const maxConcurrency = Math.max(1, Math.floor(options.maxConcurrency ?? DEFAULT_MAX_CONCURRENCY));
  const coordinator = options.coordinator ?? defaultPilotMediaPollCoordinator;
  const now = options.now ?? (() => Date.now());
  const random = options.random ?? Math.random;
  const warn = options.warn ?? ((message, meta) => console.warn(message, meta));

  const tasks = new Map<string, WatchedTaskState>();
  const abortController = new AbortController();
  let stopped = false;
  let disabled = false;
  let warnedDisable = false;
  let consecutiveFailures = 0;
  let inFlightCount = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timerDueAt: number | undefined;
  const pendingUpdates: ObservedMediaJobEvent[] = [];
  let flushScheduled = false;

  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
      timerDueAt = undefined;
    }
  };

  const flushUpdates = () => {
    flushScheduled = false;
    if (stopped || pendingUpdates.length === 0) {
      pendingUpdates.length = 0;
      return;
    }
    const batch = pendingUpdates.splice(0, pendingUpdates.length);
    try {
      options.onUpdates(batch);
    } catch (error) {
      warn('[pilot-media-observer] onUpdates handler threw', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const enqueueUpdate = (event: ObservedMediaJobEvent) => {
    if (stopped) return;
    pendingUpdates.push(event);
    if (!flushScheduled) {
      flushScheduled = true;
      queueMicrotask(flushUpdates);
    }
  };

  const disableObserver = (reason: string, meta?: Record<string, unknown>) => {
    disabled = true;
    if (!warnedDisable) {
      warnedDisable = true;
      warn(`[pilot-media-observer] Disabled for active turn: ${reason}`, meta);
    }
    stop();
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimer();
    tasks.clear();
    pendingUpdates.length = 0;
    if (!abortController.signal.aborted) {
      abortController.abort();
    }
  };

  const deferIdleTasks = (deferUntil: number) => {
    for (const other of tasks.values()) {
      if (!other.inFlight) {
        other.nextPollAt = Math.max(other.nextPollAt, deferUntil);
      }
    }
  };

  const scheduleNextTick = () => {
    if (stopped || disabled) {
      clearTimer();
      return;
    }
    if (inFlightCount >= maxConcurrency) return;
    let earliest: number | undefined;
    for (const task of tasks.values()) {
      if (task.inFlight) continue;
      if (earliest === undefined || task.nextPollAt < earliest) {
        earliest = task.nextPollAt;
      }
    }
    if (earliest === undefined) {
      clearTimer();
      return;
    }
    const currentNow = now();
    const podCooldownUntil = coordinator.cooldownUntilMs(currentNow);
    const targetAt = podCooldownUntil > earliest ? podCooldownUntil : earliest;
    const delayMs = Math.max(0, targetAt - currentNow);
    if (timer && timerDueAt !== undefined && timerDueAt <= targetAt) {
      return;
    }
    clearTimer();
    timerDueAt = targetAt;
    timer = setTimeout(() => {
      timer = undefined;
      timerDueAt = undefined;
      pump();
    }, delayMs);
    timer.unref?.();
  };

  const launchTask = (task: WatchedTaskState): void => {
    task.inFlight = true;
    inFlightCount += 1;
    // Rotate selected task to the back of Map insertion order for round-robin fairness.
    tasks.delete(task.jobKey);
    tasks.set(task.jobKey, task);

    void (async () => {
      let permit: { release(): void } | undefined;
      try {
        const admission = await coordinator.acquire(now(), abortController.signal);
        if (stopped || disabled || abortController.signal.aborted) {
          if (admission.kind === 'granted') admission.permit.release();
          return;
        }
        if (admission.kind === 'deferred') {
          task.nextPollAt = Math.max(task.nextPollAt, admission.deferUntilMs);
          deferIdleTasks(admission.deferUntilMs);
          return;
        }
        permit = admission.permit;

        const observed = await options.observeTask({
          endpoint: task.endpoint,
          remoteTaskId: task.remoteTaskId,
          signal: abortController.signal,
        });
        if (stopped || disabled || abortController.signal.aborted) return;

        if (observed === null) {
          // Definitive workspace/auth mismatch: per-turn fail-closed, does not affect pod circuit.
          disableObserver('media task observer unavailable or unauthorized for workspace', {
            endpoint: task.endpoint,
          });
          return;
        }

        coordinator.recordSuccess();
        consecutiveFailures = 0;
        task.notFoundCount = 0;

        // Ignore stale poll if this job was unwatched or switched to a newer remoteTaskId while in flight.
        const current = tasks.get(task.jobKey);
        if (!current || current !== task) return;

        const observedAtMs = now();
        const event = mapObservedToEvent(task, observed, observedAtMs);
        enqueueUpdate(event);

        if (
          observed.status === 'succeeded'
          || observed.status === 'failed'
          || observed.status === 'cancelled'
        ) {
          tasks.delete(task.jobKey);
        } else {
          const elapsedMs = Math.max(0, observedAtMs - task.acceptedAt);
          const intervalMs = computeMediaPollIntervalMs(
            task.endpoint,
            elapsedMs,
            observed.retryAfterMs,
            random,
          );
          task.nextPollAt = observedAtMs + intervalMs;
        }
      } catch (error) {
        if (stopped || disabled || abortController.signal.aborted || isAbortError(error)) return;
        const current = tasks.get(task.jobKey);
        if (!current || current !== task) return;

        const status = errorStatusOf(error);
        if (status === 401 || status === 403) {
          // Per-tenant authorization rejection must never trip pod-wide circuit breaker.
          disableObserver(`AMR returned HTTP ${status}`, {
            status,
            endpoint: task.endpoint,
          });
          return;
        }

        if (status === 404) {
          task.notFoundCount += 1;
          if (task.notFoundCount >= MAX_NOT_FOUND_PER_TASK) {
            tasks.delete(task.jobKey);
            return;
          }
          const observedAtMs = now();
          const elapsedMs = Math.max(0, observedAtMs - task.acceptedAt);
          task.nextPollAt = observedAtMs + computeMediaPollIntervalMs(task.endpoint, elapsedMs, undefined, random);
          return;
        }

        if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
          // Non-retryable 4xx (e.g. 400 malformed task ID, 422 invalid request) is a per-task
          // permanent error: stop watching this task without tripping turn or pod transient breakers.
          warn(`AMR returned non-retryable HTTP ${status}; dropping media task`, {
            status,
            endpoint: task.endpoint,
          });
          tasks.delete(task.jobKey);
          return;
        }

        const failureNow = now();
        const retryAfterMs = errorRetryAfterOf(error);
        const podDeferUntil = coordinator.recordTransientFailure(failureNow, retryAfterMs);

        consecutiveFailures += 1;
        if (consecutiveFailures >= CIRCUIT_BREAKER_THRESHOLD) {
          disableObserver(`circuit breaker tripped after ${consecutiveFailures} consecutive poll failures`, {
            status,
            endpoint: task.endpoint,
          });
          return;
        }

        const exponentialMs = 1_500 * 2 ** Math.min(consecutiveFailures - 1, 4);
        const backoffMs = Math.min(MAX_BACKOFF_MS, Math.max(retryAfterMs ?? 0, exponentialMs));
        const deferUntil = Math.max(failureNow + backoffMs, podDeferUntil);
        task.nextPollAt = Math.max(task.nextPollAt, deferUntil);
        deferIdleTasks(deferUntil);
      } finally {
        permit?.release();
        task.inFlight = false;
        inFlightCount = Math.max(0, inFlightCount - 1);
        if (!stopped && !disabled) {
          pump();
        }
      }
    })();
  };

  const pump = (): void => {
    if (stopped || disabled) return;
    const capacity = maxConcurrency - inFlightCount;
    if (capacity <= 0) return;

    const currentNow = now();
    const podCooldownUntil = coordinator.cooldownUntilMs(currentNow);
    if (podCooldownUntil > currentNow) {
      deferIdleTasks(podCooldownUntil);
      scheduleNextTick();
      return;
    }

    const due: WatchedTaskState[] = [];
    for (const task of tasks.values()) {
      if (task.inFlight) continue;
      if (task.nextPollAt <= currentNow) {
        due.push(task);
        if (due.length >= capacity) break;
      }
    }

    for (const task of due) {
      launchTask(task);
    }
    scheduleNextTick();
  };

  return {
    watch(input) {
      if (stopped || disabled) return;
      const remoteTaskId = input.remoteTaskId.trim();
      if (!remoteTaskId) return;
      const existing = tasks.get(input.jobKey);
      if (existing && existing.remoteTaskId === remoteTaskId && existing.endpoint === input.endpoint) {
        return;
      }
      const currentNow = now();
      const acceptedAt = input.acceptedAt ?? currentNow;
      const firstDelayMs = isFastEndpoint(input.endpoint) ? FAST_FIRST_POLL_MS : SLOW_FIRST_POLL_MS;
      tasks.set(input.jobKey, {
        jobKey: input.jobKey,
        remoteTaskId,
        endpoint: input.endpoint,
        acceptedAt,
        nextPollAt: currentNow + firstDelayMs,
        inFlight: false,
        notFoundCount: 0,
      });
      scheduleNextTick();
    },
    unwatch(jobKey) {
      if (!tasks.delete(jobKey)) return;
      if (tasks.size === 0) clearTimer();
      else scheduleNextTick();
    },
    stop,
    hasTasks: () => tasks.size > 0,
    isStopped: () => stopped,
    isDisabled: () => disabled,
  };
}
