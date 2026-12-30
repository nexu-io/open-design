import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type { HttpBindings } from '@hono/node-server';

export interface RateLimitDecision {
  readonly allowed: boolean;
}

/** Shared limiter contract (the Redis-backed limiter implements this). */
export interface RateLimitConsumer {
  consume(key: string, limit: number, windowMs: number): Promise<RateLimitDecision>;
}

/**
 * Inspect only the configured number of entries at the right of X-Forwarded-For,
 * preserving empty slots so a malformed hop cannot shift the boundary to the left.
 * Socketless adapters keep the caller's fallback when no trusted address is available.
 */
export function resolveTrustedClientIp(
  c: { req: { raw: Request }; env?: unknown },
  trustProxyHops: number,
  fallback = 'local',
): string {
  if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) {
    const entries = c.req.raw.headers.get('x-forwarded-for')?.split(',');
    if (entries && entries.length >= trustProxyHops) {
      const trusted = entries.slice(-trustProxyHops).map(entry => entry.trim());
      if (trusted.every(entry => isIP(entry))) return trusted[0]!;
    }
  }
  const bindings = c.env as Partial<HttpBindings> | undefined;
  return bindings?.incoming?.socket?.remoteAddress ?? fallback;
}

export interface WindowedRateLimitPolicy {
  readonly perKeyLimit: number;
  /** Optional shared budget across every key in the namespace. */
  readonly globalLimit?: number;
  readonly windowMs?: number;
}

export interface WindowedRateLimiterOptions {
  readonly rateLimiter?: RateLimitConsumer;
  readonly now?: () => number;
  /** Upper bound for process-local buckets before expired entries are swept. */
  readonly maxLocalEntries?: number;
}

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_LOCAL_ENTRIES = 10_000;
const GLOBAL_BUCKET = '__global__';

interface LocalBucket {
  count: number;
  resetAt: number;
}

/**
 * Sliding window limiter with a distributed fast path.
 *
 * `namespace` isolates unrelated budgets (`tracking`, `game-play`), `rawKey` is hashed before it
 * reaches the shared limiter or the local map, and the optional global budget keeps a single
 * noisy client from exhausting the shared backend. When the distributed limiter is missing or
 * fails transiently, the same policy is evaluated with a bounded process-local window.
 */
export class WindowedRateLimiter {
  private readonly rateLimiter: RateLimitConsumer | undefined;
  private readonly now: () => number;
  private readonly maxLocalEntries: number;
  private readonly localBuckets = new Map<string, LocalBucket>();

  constructor(options: WindowedRateLimiterOptions = {}) {
    this.rateLimiter = options.rateLimiter;
    this.now = options.now ?? (() => Date.now());
    this.maxLocalEntries = Math.max(1, options.maxLocalEntries ?? DEFAULT_MAX_LOCAL_ENTRIES);
  }

  async allow(
    namespace: string,
    rawKey: string,
    policy: WindowedRateLimitPolicy,
  ): Promise<boolean> {
    const windowMs = Math.max(1, policy.windowMs ?? DEFAULT_WINDOW_MS);
    const trimmed = rawKey.trim() || 'unknown';
    const keyHash = createHash('sha256').update(trimmed).digest('hex').slice(0, 24);

    if (this.rateLimiter) {
      try {
        // Resolve the per-key decision before the shared budget is touched. Consuming both at once let a
        // client that is already throttled on its own key keep spending `${namespace}:global`, so one
        // abusive client could exhaust the global allowance that every other client depends on.
        const perKey = await this.rateLimiter.consume(`${namespace}:${keyHash}`, policy.perKeyLimit, windowMs);
        if (!perKey.allowed) return false;
        if (policy.globalLimit === undefined) return true;
        const globalBudget = await this.rateLimiter.consume(`${namespace}:global`, policy.globalLimit, windowMs);
        return globalBudget.allowed;
      } catch {
        // Fall through to the process-local window if the shared limiter is briefly unavailable.
      }
    }

    // Match the short-circuit order of the distributed check: a throttled key never spends the
    // shared budget, so one noisy client cannot starve everybody else's global allowance.
    if (!this.consumeLocal(`${namespace}:${keyHash}`, policy.perKeyLimit, windowMs)) return false;
    if (policy.globalLimit === undefined) return true;
    return this.consumeLocal(`${namespace}:${GLOBAL_BUCKET}`, policy.globalLimit, windowMs);
  }

  private consumeLocal(key: string, limit: number, windowMs: number): boolean {
    const nowMs = this.now();
    const entry = this.localBuckets.get(key);
    if (!entry || entry.resetAt <= nowMs) {
      if (this.localBuckets.size >= this.maxLocalEntries) this.sweepLocalBuckets(nowMs);
      this.localBuckets.set(key, { count: 1, resetAt: nowMs + windowMs });
      return true;
    }
    if (entry.count >= limit) return false;
    entry.count += 1;
    return true;
  }

  private sweepLocalBuckets(nowMs: number): void {
    for (const [key, entry] of this.localBuckets) {
      if (entry.resetAt <= nowMs) this.localBuckets.delete(key);
    }
    if (this.localBuckets.size < this.maxLocalEntries) return;
    // Still full of live buckets: drop the oldest window so memory stays bounded.
    const oldestKey = this.localBuckets.keys().next().value;
    if (oldestKey !== undefined) this.localBuckets.delete(oldestKey);
  }
}
