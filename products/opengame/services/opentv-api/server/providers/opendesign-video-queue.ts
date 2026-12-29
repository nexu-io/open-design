export interface OpenDesignVideoQueueConfig {
  initialLimit?: number;
  minLimit?: number;
  maxLimit?: number;
  recoveryIdleTtlMs?: number;
  cloudLagWindowMs?: number;
  cloudLagBackoffsMs?: readonly number[];
  cloudLagMaxTotalMs?: number;
  maxRetryAfterMs?: number;
  maxRequeuesPerRequest?: number;
  now?: () => number;
}

export interface VideoQueueWaitInfo {
  /** Number of unfinished videos ahead of this waiter (`activeCount + waiterIndex`). */
  aheadCount: number;
  /** Number of videos currently holding an active slot in this workspace bucket. */
  activeCount: number;
  /** 1-based position among waiting items (`waiterIndex + 1`). */
  position: number;
}

export interface VideoQueueAcquireOptions {
  bucketKey: string;
  /** Existing FIFO ticket when re-enqueueing after 429 or continuing `batchCount > 1`. */
  ticket?: number;
  /** Optional per-caller concurrency ceiling (e.g. explicit workflow `concurrency`). */
  maxConcurrency?: number;
  /** Preserve local-release cloud-lag grace context across a grace retry. */
  preserveLocalReleaseGrace?: boolean;
  /** Full cancellation signal (user cancel or shutdown). */
  signal?: AbortSignal;
  /** Secondary signal that cancels ONLY while waiting in the queue (e.g. workflow `stopOnError`). */
  queueAbortSignal?: AbortSignal;
  /** Called immediately when waiting and whenever ahead counts shift while waiting. */
  onWaiting?: (info: VideoQueueWaitInfo) => void;
  /** Called synchronously as soon as this request claims a slot or enters the waiter queue. */
  onEntered?: () => void;
}

export type Concurrency429Decision =
  | {
      action: 'requeue';
      delayMs: number;
      reason: 'local_overlap' | 'cloud_lag_grace';
      preserveLocalReleaseGrace: boolean;
    }
  | { action: 'fail_fast' };

export interface VideoQueuePermit {
  readonly bucketKey: string;
  readonly ticket: number;
  readonly wokenByLocalRelease: boolean;
  readonly attemptStartCompletionSeq: number;
  /** Record that the gateway accepted this submission (`task_id` assigned). */
  markAccepted(): void;
  /** Release the slot on normal settlement, non-429 error, or abort. Idempotent. */
  release(): void;
  /**
   * Atomically release the slot on confirmed HTTP 429 `video_concurrency_limit_exceeded`
   * and decide whether to re-enqueue or fail fast (external occupancy).
   */
  handleConcurrency429(opts?: {
    retryAfterMs?: number;
    graceAttempt?: number;
    graceElapsedMs?: number;
  }): Concurrency429Decision;
}

interface QueueWaiter {
  ticket: number;
  maxConcurrency?: number;
  preserveLocalReleaseGrace: boolean;
  onWaiting?: (info: VideoQueueWaitInfo) => void;
  lastAheadCount?: number;
  settled: boolean;
  resolve: (permit: VideoQueuePermit) => void;
  reject: (error: unknown) => void;
  cleanup: () => void;
}

interface WorkspaceBucket {
  key: string;
  activeCount: number;
  learnedLimit: number;
  learnedAt?: number;
  completionSeq: number;
  lastAcceptedReleaseAt?: number;
  cooldownUntil: number;
  idleSince?: number;
  pendingLocalReleaseWake: boolean;
  waiters: QueueWaiter[];
  cooldownTimer?: NodeJS.Timeout;
}

export const DEFAULT_INITIAL_VIDEO_LIMIT = 3;
export const DEFAULT_MIN_VIDEO_LIMIT = 1;
export const DEFAULT_MAX_VIDEO_LIMIT = 4;
export const DEFAULT_RECOVERY_IDLE_TTL_MS = 5 * 60_000;
export const DEFAULT_CLOUD_LAG_WINDOW_MS = 10_000;
export const DEFAULT_CLOUD_LAG_BACKOFFS_MS: readonly number[] = [1_500, 3_000];
export const DEFAULT_CLOUD_LAG_MAX_TOTAL_MS = 8_000;
export const DEFAULT_MAX_RETRY_AFTER_MS = 30_000;
export const DEFAULT_MAX_REQUEUES_PER_REQUEST = 16;

export function buildOpenDesignVideoQueueKey(input: {
  apiUrl: string;
  workspaceId?: string;
  accountHash?: string;
}): string {
  const base = input.apiUrl.trim().replace(/\/+$/, '').toLowerCase();
  const ws = input.workspaceId?.trim();
  if (ws) return `${base}|ws:${ws}`;
  const acct = input.accountHash?.trim() || 'default';
  return `${base}|acct:${acct}`;
}

export function parseRetryAfterMs(
  header: string | null | undefined,
  maxMs = DEFAULT_MAX_RETRY_AFTER_MS,
  nowMs = Date.now(),
): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return undefined;
    return Math.max(0, Math.min(maxMs, Math.ceil(seconds * 1000)));
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isFinite(dateMs)) return undefined;
  return Math.max(0, Math.min(maxMs, dateMs - nowMs));
}

export class OpenDesignVideoQueue {
  private readonly initialLimit: number;
  private readonly minLimit: number;
  private readonly maxLimit: number;
  private readonly recoveryIdleTtlMs: number;
  private readonly cloudLagWindowMs: number;
  private readonly cloudLagBackoffsMs: readonly number[];
  private readonly cloudLagMaxTotalMs: number;
  private readonly maxRetryAfterMs: number;
  readonly maxRequeuesPerRequest: number;
  private readonly now: () => number;

  private readonly buckets = new Map<string, WorkspaceBucket>();
  private nextTicketSeq = 1;

  constructor(config: OpenDesignVideoQueueConfig = {}) {
    this.minLimit = Math.max(1, Math.floor(config.minLimit ?? DEFAULT_MIN_VIDEO_LIMIT));
    this.maxLimit = Math.max(this.minLimit, Math.floor(config.maxLimit ?? DEFAULT_MAX_VIDEO_LIMIT));
    this.initialLimit = Math.max(
      this.minLimit,
      Math.min(this.maxLimit, Math.floor(config.initialLimit ?? DEFAULT_INITIAL_VIDEO_LIMIT)),
    );
    this.recoveryIdleTtlMs = Math.max(0, config.recoveryIdleTtlMs ?? DEFAULT_RECOVERY_IDLE_TTL_MS);
    this.cloudLagWindowMs = Math.max(0, config.cloudLagWindowMs ?? DEFAULT_CLOUD_LAG_WINDOW_MS);
    this.cloudLagBackoffsMs = config.cloudLagBackoffsMs ?? DEFAULT_CLOUD_LAG_BACKOFFS_MS;
    this.cloudLagMaxTotalMs = Math.max(0, config.cloudLagMaxTotalMs ?? DEFAULT_CLOUD_LAG_MAX_TOTAL_MS);
    this.maxRetryAfterMs = Math.max(0, config.maxRetryAfterMs ?? DEFAULT_MAX_RETRY_AFTER_MS);
    this.maxRequeuesPerRequest = Math.max(
      1,
      Math.floor(config.maxRequeuesPerRequest ?? DEFAULT_MAX_REQUEUES_PER_REQUEST),
    );
    this.now = config.now ?? (() => Date.now());
  }

  allocateTicket(): number {
    return this.nextTicketSeq++;
  }

  getBucketSnapshot(bucketKey: string): {
    activeCount: number;
    learnedLimit: number;
    waiterCount: number;
    completionSeq: number;
  } {
    const bucket = this.buckets.get(bucketKey);
    if (!bucket) {
      return {
        activeCount: 0,
        learnedLimit: this.initialLimit,
        waiterCount: 0,
        completionSeq: 0,
      };
    }
    return {
      activeCount: bucket.activeCount,
      learnedLimit: bucket.learnedLimit,
      waiterCount: bucket.waiters.length,
      completionSeq: bucket.completionSeq,
    };
  }

  reset(bucketKey?: string): void {
    if (bucketKey) {
      const bucket = this.buckets.get(bucketKey);
      if (bucket) {
        this.clearCooldownTimer(bucket);
        if (bucket.activeCount === 0 && bucket.waiters.length === 0) {
          this.buckets.delete(bucketKey);
        } else {
          bucket.learnedLimit = this.initialLimit;
          bucket.learnedAt = undefined;
          bucket.cooldownUntil = 0;
          bucket.idleSince = undefined;
          this.drain(bucket, false);
        }
      }
      return;
    }
    for (const [key, bucket] of this.buckets) {
      this.clearCooldownTimer(bucket);
      if (bucket.activeCount === 0 && bucket.waiters.length === 0) {
        this.buckets.delete(key);
      } else {
        bucket.learnedLimit = this.initialLimit;
        bucket.learnedAt = undefined;
        bucket.cooldownUntil = 0;
        bucket.idleSince = undefined;
        this.drain(bucket, false);
      }
    }
  }

  private clearCooldownTimer(bucket: WorkspaceBucket): void {
    if (bucket.cooldownTimer) {
      clearTimeout(bucket.cooldownTimer);
      bucket.cooldownTimer = undefined;
    }
  }

  private getOrCreateBucket(bucketKey: string): WorkspaceBucket {
    let bucket = this.buckets.get(bucketKey);
    if (!bucket) {
      this.pruneStaleBuckets();
      bucket = {
        key: bucketKey,
        activeCount: 0,
        learnedLimit: this.initialLimit,
        completionSeq: 0,
        cooldownUntil: 0,
        pendingLocalReleaseWake: false,
        waiters: [],
      };
      this.buckets.set(bucketKey, bucket);
    }
    return bucket;
  }

  private pruneStaleBuckets(): void {
    if (this.buckets.size < 32) return;
    const cutoff = this.now() - Math.max(this.recoveryIdleTtlMs * 2, 60_000);
    for (const [key, bucket] of this.buckets) {
      if (
        bucket.activeCount === 0 &&
        bucket.waiters.length === 0 &&
        bucket.idleSince !== undefined &&
        bucket.idleSince < cutoff
      ) {
        this.clearCooldownTimer(bucket);
        this.buckets.delete(key);
      }
    }
  }

  private maybeRecoverIdleLimit(bucket: WorkspaceBucket): void {
    if (
      bucket.activeCount === 0 &&
      bucket.waiters.length === 0 &&
      bucket.idleSince !== undefined &&
      bucket.learnedLimit < this.maxLimit &&
      this.now() - bucket.idleSince >= this.recoveryIdleTtlMs
    ) {
      bucket.learnedLimit = Math.min(this.maxLimit, bucket.learnedLimit + 1);
      bucket.learnedAt = this.now();
      bucket.idleSince = undefined;
    }
  }

  private effectiveLimitFor(bucket: WorkspaceBucket, maxConcurrency?: number): number {
    if (maxConcurrency !== undefined && Number.isFinite(maxConcurrency)) {
      return Math.max(1, Math.min(bucket.learnedLimit, Math.floor(maxConcurrency)));
    }
    return bucket.learnedLimit;
  }

  private canDispatchImmediately(bucket: WorkspaceBucket, maxConcurrency?: number): boolean {
    if (bucket.waiters.length > 0) return false;
    if (this.now() < bucket.cooldownUntil) return false;
    return bucket.activeCount < this.effectiveLimitFor(bucket, maxConcurrency);
  }

  private scheduleDeferredDrain(bucket: WorkspaceBucket, wokenByLocalRelease: boolean): void {
    bucket.pendingLocalReleaseWake = bucket.pendingLocalReleaseWake || wokenByLocalRelease;
    const remaining = Math.max(0, bucket.cooldownUntil - this.now());
    if (bucket.cooldownTimer) return;
    bucket.cooldownTimer = setTimeout(() => {
      bucket.cooldownTimer = undefined;
      const wakeFromRelease = bucket.pendingLocalReleaseWake;
      bucket.pendingLocalReleaseWake = false;
      this.drain(bucket, wakeFromRelease);
    }, remaining);
    bucket.cooldownTimer.unref();
  }

  private scheduleCooldownDrain(bucket: WorkspaceBucket, wokenByLocalRelease: boolean): void {
    bucket.pendingLocalReleaseWake = bucket.pendingLocalReleaseWake || wokenByLocalRelease;
    const remaining = bucket.cooldownUntil - this.now();
    if (remaining <= 0) {
      this.clearCooldownTimer(bucket);
      const wakeFromRelease = bucket.pendingLocalReleaseWake;
      bucket.pendingLocalReleaseWake = false;
      this.drain(bucket, wakeFromRelease);
      return;
    }
    this.scheduleDeferredDrain(bucket, wokenByLocalRelease);
  }

  private notifyWaiters(bucket: WorkspaceBucket): void {
    for (let i = 0; i < bucket.waiters.length; i++) {
      const waiter = bucket.waiters[i];
      if (waiter.settled || !waiter.onWaiting) continue;
      const aheadCount = bucket.activeCount + i;
      if (waiter.lastAheadCount === aheadCount) continue;
      waiter.lastAheadCount = aheadCount;
      try {
        waiter.onWaiting({
          aheadCount,
          activeCount: bucket.activeCount,
          position: i + 1,
        });
      } catch {
        // Listener errors must never corrupt queue state.
      }
    }
  }

  private insertWaiterSorted(bucket: WorkspaceBucket, waiter: QueueWaiter): void {
    let idx = bucket.waiters.length;
    while (idx > 0 && bucket.waiters[idx - 1].ticket > waiter.ticket) {
      idx -= 1;
    }
    bucket.waiters.splice(idx, 0, waiter);
  }

  private createPermit(
    bucket: WorkspaceBucket,
    ticket: number,
    wokenByLocalRelease: boolean,
  ): VideoQueuePermit {
    bucket.activeCount += 1;
    bucket.idleSince = undefined;
    const attemptStartCompletionSeq = bucket.completionSeq;
    let released = false;
    let accepted = false;

    const finalizeIdle = () => {
      if (bucket.activeCount === 0 && bucket.waiters.length === 0) {
        bucket.idleSince = this.now();
      }
    };

    return {
      bucketKey: bucket.key,
      ticket,
      wokenByLocalRelease,
      attemptStartCompletionSeq,
      markAccepted() {
        accepted = true;
      },
      release: () => {
        if (released) return;
        released = true;
        bucket.activeCount = Math.max(0, bucket.activeCount - 1);
        const releasedAccepted = accepted;
        if (releasedAccepted) {
          bucket.completionSeq += 1;
          bucket.lastAcceptedReleaseAt = this.now();
        }
        if (bucket.waiters.length > 0) {
          this.drain(bucket, releasedAccepted);
        } else {
          finalizeIdle();
        }
      },
      handleConcurrency429: (opts = {}) => {
        if (released) return { action: 'fail_fast' };
        released = true;
        bucket.activeCount = Math.max(0, bucket.activeCount - 1);
        const otherActive = bucket.activeCount;
        const nowMs = this.now();
        const clampedRetryAfter =
          opts.retryAfterMs !== undefined && Number.isFinite(opts.retryAfterMs)
            ? Math.max(0, Math.min(this.maxRetryAfterMs, opts.retryAfterMs))
            : undefined;

        // Case A: Another local in-process video holds a slot on this workspace right now.
        if (otherActive > 0) {
          bucket.learnedLimit = Math.min(bucket.learnedLimit, Math.max(this.minLimit, otherActive));
          bucket.learnedAt = nowMs;
          if (clampedRetryAfter !== undefined && clampedRetryAfter > 0) {
            bucket.cooldownUntil = Math.max(bucket.cooldownUntil, nowMs + clampedRetryAfter);
          }
          if (bucket.waiters.length > 0 && bucket.activeCount < bucket.learnedLimit) {
            this.scheduleDeferredDrain(bucket, false);
          }
          this.notifyWaiters(bucket);
          return {
            action: 'requeue',
            delayMs: clampedRetryAfter ?? 0,
            reason: 'local_overlap',
            preserveLocalReleaseGrace: false,
          };
        }

        // Case B: A local accepted video completed while our POST was in flight.
        if (bucket.completionSeq > attemptStartCompletionSeq) {
          bucket.learnedLimit = this.minLimit;
          bucket.learnedAt = nowMs;
          const microBackoff =
            clampedRetryAfter !== undefined
              ? Math.min(clampedRetryAfter, this.cloudLagMaxTotalMs)
              : Math.min(250, this.cloudLagBackoffsMs[0] ?? 250);
          if (microBackoff > 0) {
            bucket.cooldownUntil = Math.max(bucket.cooldownUntil, nowMs + microBackoff);
          }
          // Defer drain so a synchronous caller re-enqueue keeps its FIFO ticket at head,
          // while an aborted/exhausted caller never strands remaining waiters.
          if (bucket.waiters.length > 0) {
            this.scheduleDeferredDrain(bucket, true);
          } else {
            finalizeIdle();
          }
          return {
            action: 'requeue',
            delayMs: microBackoff,
            reason: 'local_overlap',
            preserveLocalReleaseGrace: true,
          };
        }

        // Case C: Zero local active videos & no completion during POST.
        // Only grant bounded cloud-lag grace if this waiter was specifically woken
        // by a recent local accepted task's release.
        const graceAttempt = opts.graceAttempt ?? 0;
        const graceElapsedMs = opts.graceElapsedMs ?? 0;
        const withinReleaseWindow =
          wokenByLocalRelease &&
          bucket.lastAcceptedReleaseAt !== undefined &&
          nowMs - bucket.lastAcceptedReleaseAt <= this.cloudLagWindowMs;

        if (withinReleaseWindow && graceAttempt < this.cloudLagBackoffsMs.length) {
          const remaining = this.cloudLagMaxTotalMs - graceElapsedMs;
          if (remaining > 0) {
            const baseDelay = this.cloudLagBackoffsMs[graceAttempt];
            const delayMs = Math.max(
              0,
              Math.min(clampedRetryAfter ?? baseDelay, remaining),
            );
            bucket.learnedLimit = this.minLimit;
            bucket.learnedAt = nowMs;
            if (delayMs > 0) {
              bucket.cooldownUntil = Math.max(bucket.cooldownUntil, nowMs + delayMs);
            }
            if (bucket.waiters.length > 0) {
              this.scheduleDeferredDrain(bucket, true);
            } else {
              finalizeIdle();
            }
            return {
              action: 'requeue',
              delayMs,
              reason: 'cloud_lag_grace',
              preserveLocalReleaseGrace: true,
            };
          }
        }

        // Pure external occupancy (or grace exhausted) -> fail fast.
        if (bucket.waiters.length > 0) {
          this.drain(bucket, false);
        } else {
          finalizeIdle();
        }
        return { action: 'fail_fast' };
      },
    };
  }

  private drain(bucket: WorkspaceBucket, wokenByLocalRelease: boolean): void {
    if (bucket.waiters.length === 0) {
      if (bucket.activeCount === 0) bucket.idleSince = this.now();
      return;
    }
    const nowMs = this.now();
    if (nowMs < bucket.cooldownUntil) {
      this.scheduleCooldownDrain(bucket, wokenByLocalRelease);
      this.notifyWaiters(bucket);
      return;
    }
    this.clearCooldownTimer(bucket);

    while (bucket.waiters.length > 0) {
      const head = bucket.waiters[0];
      if (head.settled) {
        bucket.waiters.shift();
        continue;
      }
      if (bucket.activeCount >= this.effectiveLimitFor(bucket, head.maxConcurrency)) {
        break;
      }
      bucket.waiters.shift();
      head.settled = true;
      head.cleanup();
      const permit = this.createPermit(
        bucket,
        head.ticket,
        wokenByLocalRelease || head.preserveLocalReleaseGrace,
      );
      head.resolve(permit);
    }

    this.notifyWaiters(bucket);
  }

  acquire(options: VideoQueueAcquireOptions): Promise<VideoQueuePermit> {
    options.signal?.throwIfAborted();
    options.queueAbortSignal?.throwIfAborted();

    const bucket = this.getOrCreateBucket(options.bucketKey);
    this.maybeRecoverIdleLimit(bucket);
    const ticket = options.ticket ?? this.allocateTicket();

    if (this.canDispatchImmediately(bucket, options.maxConcurrency)) {
      const permit = this.createPermit(
        bucket,
        ticket,
        Boolean(options.preserveLocalReleaseGrace),
      );
      options.onEntered?.();
      return Promise.resolve(permit);
    }

    return new Promise<VideoQueuePermit>((resolve, reject) => {
      const signals: AbortSignal[] = [];
      if (options.signal) signals.push(options.signal);
      if (options.queueAbortSignal && options.queueAbortSignal !== options.signal) {
        signals.push(options.queueAbortSignal);
      }

      const waiter: QueueWaiter = {
        ticket,
        maxConcurrency: options.maxConcurrency,
        preserveLocalReleaseGrace: Boolean(options.preserveLocalReleaseGrace),
        onWaiting: options.onWaiting,
        settled: false,
        resolve,
        reject,
        cleanup: () => {
          for (const sig of signals) sig.removeEventListener('abort', onAbort);
        },
      };

      const onAbort = () => {
        if (waiter.settled) return;
        waiter.settled = true;
        waiter.cleanup();
        const idx = bucket.waiters.indexOf(waiter);
        if (idx !== -1) bucket.waiters.splice(idx, 1);
        const abortedSignal = signals.find((sig) => sig.aborted);
        const reason = abortedSignal?.reason ?? new DOMException('Aborted', 'AbortError');
        if (bucket.waiters.length > 0) {
          this.drain(bucket, false);
        } else if (bucket.activeCount === 0) {
          bucket.idleSince = this.now();
        }
        reject(reason);
      };

      for (const sig of signals) {
        if (sig.aborted) {
          onAbort();
          return;
        }
        sig.addEventListener('abort', onAbort, { once: true });
      }

      this.insertWaiterSorted(bucket, waiter);
      if (this.now() < bucket.cooldownUntil) {
        this.scheduleCooldownDrain(bucket, waiter.preserveLocalReleaseGrace);
        this.notifyWaiters(bucket);
      } else if (
        bucket.waiters.length > 0 &&
        bucket.activeCount < this.effectiveLimitFor(bucket, bucket.waiters[0].maxConcurrency)
      ) {
        const wakeFromRelease = bucket.pendingLocalReleaseWake || waiter.preserveLocalReleaseGrace;
        bucket.pendingLocalReleaseWake = false;
        this.drain(bucket, wakeFromRelease);
      } else {
        this.notifyWaiters(bucket);
      }
      options.onEntered?.();
    });
  }
}

let defaultQueue: OpenDesignVideoQueue | null = null;

export function getOpenDesignVideoQueue(): OpenDesignVideoQueue {
  if (!defaultQueue) {
    defaultQueue = new OpenDesignVideoQueue();
  }
  return defaultQueue;
}

export function resetOpenDesignVideoQueue(): void {
  defaultQueue?.reset();
}
