import { createHash } from 'node:crypto';
import { GameError } from '../shared/game-error.ts';
import { GameRuntime } from './game-vm-runtime.ts';

/** Structural contract matching `RateLimitConsumer` (`src/infra/request-rate-limit.ts`) / Redis `RateLimiter`. */
export interface SharedRateLimitConsumer {
  consume(key: string, limit: number, windowMs: number): Promise<{ readonly allowed: boolean }>;
}

export type GameLogicExecutionLimiterOptions = {
  /** Sliding window duration in ms for per-tenant and global execution rate limits. */
  windowMs?: number;
  /** Maximum simulate/validate executions allowed per tenant within `windowMs`. */
  maxPerTenantPerWindow?: number;
  /** Maximum simulate/validate executions allowed globally within `windowMs`. */
  maxGlobalPerWindow?: number;
  /** Maximum concurrent in-flight simulate/validate executions per tenant on this process. */
  maxConcurrentPerTenant?: number;
  /** Maximum concurrent in-flight simulate/validate executions globally on this process. */
  maxConcurrentGlobal?: number;
  /** Maximum number of tracked local tenant buckets retained before pruning idle entries. */
  maxTrackedTenants?: number;
  /** Optional shared distributed rate-limit store (e.g. Redis `RateLimiter` in cloud deployments). */
  rateLimiter?: SharedRateLimitConsumer;
  /** Namespace prefix for shared distributed rate-limit keys. */
  namespace?: string;
  /** Injectable clock for deterministic unit tests. */
  now?: () => number;
};

type LocalTenantTimestamps = {
  timestamps: number[];
};

function pruneExpiredTimestamps(timestamps: number[], cutoff: number): void {
  let drop = 0;
  while (drop < timestamps.length && timestamps[drop] <= cutoff) drop += 1;
  if (drop > 0) timestamps.splice(0, drop);
}

/**
 * Concurrency and rolling-window rate guard for `simulate` and `validate`.
 *
 * - Per-process concurrency counters protect the local Node.js event loop from concurrent spinning runs.
 * - Rolling-window quotas use the shared distributed `SharedRateLimitConsumer` (Redis `RateLimiter`) when
 *   configured in cloud mode, falling back to bounded process-local sliding windows in standalone/local mode
 *   or during transient shared-store outages.
 */
export class GameLogicExecutionLimiter {
  private readonly windowMs: number;
  private readonly maxPerTenantPerWindow: number;
  private readonly maxGlobalPerWindow: number;
  private readonly maxConcurrentPerTenant: number;
  private readonly maxConcurrentGlobal: number;
  private readonly maxTrackedTenants: number;
  private readonly namespace: string;
  private readonly now: () => number;
  private rateLimiter: SharedRateLimitConsumer | undefined;
  private globalActive = 0;
  private readonly activeByTenant = new Map<string, number>();
  private readonly globalTimestamps: number[] = [];
  private readonly localTenantWindows = new Map<string, LocalTenantTimestamps>();

  constructor(options: GameLogicExecutionLimiterOptions = {}) {
    this.windowMs = options.windowMs ?? 60_000;
    this.maxPerTenantPerWindow = options.maxPerTenantPerWindow ?? 30;
    this.maxGlobalPerWindow = options.maxGlobalPerWindow ?? 200;
    this.maxConcurrentPerTenant = options.maxConcurrentPerTenant ?? 4;
    this.maxConcurrentGlobal = options.maxConcurrentGlobal ?? 16;
    this.maxTrackedTenants = options.maxTrackedTenants ?? 2048;
    this.namespace = options.namespace ?? 'game-logic';
    this.now = options.now ?? Date.now;
    this.rateLimiter = options.rateLimiter;
  }

  /** Attaches or clears the shared distributed rate-limit consumer (used by cloud startup/shutdown). */
  setRateLimiter(rateLimiter: SharedRateLimitConsumer | undefined): void {
    this.rateLimiter = rateLimiter;
  }

  /** Returns the currently attached shared rate-limit consumer, if any. */
  getRateLimiter(): SharedRateLimitConsumer | undefined {
    return this.rateLimiter;
  }

  private evictStaleLocalTenants(cutoff: number): void {
    for (const [key, bucket] of this.localTenantWindows) {
      pruneExpiredTimestamps(bucket.timestamps, cutoff);
      if (bucket.timestamps.length === 0) {
        this.localTenantWindows.delete(key);
      }
    }
    if (this.localTenantWindows.size < this.maxTrackedTenants) return;
    for (const key of this.localTenantWindows.keys()) {
      this.localTenantWindows.delete(key);
      if (this.localTenantWindows.size < this.maxTrackedTenants) break;
    }
  }

  private acquireConcurrency(key: string): () => void {
    if (this.globalActive >= this.maxConcurrentGlobal) {
      throw new GameError('Too many concurrent game logic executions; retry shortly', 429, 'GAME_LOGIC_RATE_LIMITED', false);
    }
    const tenantActive = this.activeByTenant.get(key) ?? 0;
    if (tenantActive >= this.maxConcurrentPerTenant) {
      throw new GameError('Too many concurrent game logic executions for this workspace; retry shortly', 429, 'GAME_LOGIC_RATE_LIMITED', false);
    }
    this.globalActive += 1;
    this.activeByTenant.set(key, tenantActive + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.globalActive = Math.max(0, this.globalActive - 1);
      const remaining = (this.activeByTenant.get(key) ?? 1) - 1;
      if (remaining <= 0) this.activeByTenant.delete(key);
      else this.activeByTenant.set(key, remaining);
    };
  }

  private checkLocalRateWindow(key: string): void {
    const currentTime = this.now();
    const cutoff = currentTime - this.windowMs;

    // Evaluate per-tenant quota BEFORE spending the shared global window so an already-throttled
    // tenant cannot exhaust the global budget for healthy tenants.
    let bucket = this.localTenantWindows.get(key);
    if (bucket) {
      pruneExpiredTimestamps(bucket.timestamps, cutoff);
      this.localTenantWindows.delete(key);
      this.localTenantWindows.set(key, bucket);
    } else {
      if (this.localTenantWindows.size >= this.maxTrackedTenants) {
        this.evictStaleLocalTenants(cutoff);
      }
      bucket = { timestamps: [] };
    }
    if (bucket.timestamps.length >= this.maxPerTenantPerWindow) {
      throw new GameError('Game logic execution rate limit exceeded; retry shortly', 429, 'GAME_LOGIC_RATE_LIMITED', false);
    }

    pruneExpiredTimestamps(this.globalTimestamps, cutoff);
    if (this.globalTimestamps.length >= this.maxGlobalPerWindow) {
      if (bucket.timestamps.length === 0) this.localTenantWindows.delete(key);
      throw new GameError('Too many game logic executions; retry shortly', 429, 'GAME_LOGIC_RATE_LIMITED', false);
    }

    bucket.timestamps.push(currentTime);
    this.localTenantWindows.set(key, bucket);
    this.globalTimestamps.push(currentTime);
  }

  private async checkRateWindow(key: string): Promise<void> {
    if (this.rateLimiter) {
      const keyHash = createHash('sha256').update(key).digest('hex').slice(0, 24);
      let perTenantAllowed: boolean;
      let globalAllowed = true;
      let usedShared = false;
      try {
        // Check per-tenant budget first so a throttled tenant never spends `${namespace}:global`.
        const perTenant = await this.rateLimiter.consume(
          `${this.namespace}:${keyHash}`,
          this.maxPerTenantPerWindow,
          this.windowMs,
        );
        perTenantAllowed = perTenant.allowed;
        if (perTenantAllowed) {
          const globalBudget = await this.rateLimiter.consume(
            `${this.namespace}:global`,
            this.maxGlobalPerWindow,
            this.windowMs,
          );
          globalAllowed = globalBudget.allowed;
        }
        usedShared = true;
      } catch {
        // Fall through to the bounded process-local window if the shared limiter is briefly unavailable.
        usedShared = false;
        perTenantAllowed = true;
      }
      if (usedShared) {
        if (!perTenantAllowed) {
          throw new GameError('Game logic execution rate limit exceeded; retry shortly', 429, 'GAME_LOGIC_RATE_LIMITED', false);
        }
        if (!globalAllowed) {
          throw new GameError('Too many game logic executions; retry shortly', 429, 'GAME_LOGIC_RATE_LIMITED', false);
        }
        return;
      }
    }
    this.checkLocalRateWindow(key);
  }

  async run<T>(tenantKey: string, task: () => Promise<T>): Promise<T> {
    const key = tenantKey.trim() || 'default';
    const releaseConcurrency = this.acquireConcurrency(key);
    try {
      await this.checkRateWindow(key);
      return await task();
    } finally {
      releaseConcurrency();
    }
  }
}

export const gameLogicExecutionLimiter = new GameLogicExecutionLimiter();

export function setGameLogicExecutionRateLimiter(rateLimiter: SharedRateLimitConsumer | undefined): void {
  gameLogicExecutionLimiter.setRateLimiter(rateLimiter);
}

/** Executes the standard 50-tick deterministic validation check inside a bounded QuickJS runtime. */
export function validateGameLogicInSandbox(logic: string, multiplayer: boolean): string | null {
  try {
    const runtime = new GameRuntime(logic, 'validation', { totalBudgetMs: 1000 });
    try {
      const players = multiplayer
        ? ['one', 'two']
        : Array.from({ length: Math.max(1, runtime.meta.minPlayers) }, (_, i) => 'player-' + (i + 1));
      runtime.setup(players);
      for (let tick = 0; tick < 50; tick++) {
        runtime.tick(tick);
        for (const player of players) {
          runtime.apply(player, { type: 'noop' }, multiplayer);
          runtime.view(player);
        }
        if (runtime.over().over) break;
      }
    } finally {
      runtime.dispose();
    }
    return null;
  } catch (error) {
    return error instanceof GameError ? error.message : 'logic.js validation failed';
  }
}
