import type { AssetModality } from '../db/schema/blobs-assets.ts';
import {
  CLOUD_MEDIA_MODALITY_POLL_TIMEOUT_MS,
  DEFAULT_CONCURRENCY_COOLDOWN_MS,
  isMediaJobCancelledError,
  MediaJobCancelledError,
  resolveCloudMediaPollTimeoutMs,
} from './media-queue-policy.ts';

export {
  CLOUD_MEDIA_MODALITY_POLL_TIMEOUT_MS,
  DEFAULT_CONCURRENCY_COOLDOWN_MS,
  isMediaJobCancelledError,
  MediaJobCancelledError,
  resolveCloudMediaPollTimeoutMs,
};

export interface BalanceCircuitBlock {
  readonly accountWide: boolean;
  readonly errorCode: string;
  readonly errorMessage: string;
}

export interface MediaQueueCoordinationStore {
  getConcurrencyCooldownUntil(workspaceId: string, modality: AssetModality, nowMs?: number): Promise<number | null>;
  setConcurrencyCooldown(workspaceId: string, modality: AssetModality, ttlMs: number, nowMs?: number): Promise<void>;
  clearConcurrencyCooldown(workspaceId: string, modality: AssetModality): Promise<void>;
  tryAcquireConcurrencyProbe?(workspaceId: string, modality: AssetModality, ttlMs?: number, nowMs?: number): Promise<boolean>;
  clearConcurrencyProbe?(workspaceId: string, modality: AssetModality): Promise<void>;
  getBalanceBlock(params: {
    workspaceId: string;
    actorId: string;
    modality: AssetModality;
    modelId: string;
    nowMs?: number;
  }): Promise<BalanceCircuitBlock | null>;
  setBalanceBlock(params: {
    workspaceId: string;
    actorId: string;
    modality?: AssetModality;
    modelId?: string;
    errorCode: string;
    errorMessage: string;
    ttlMs: number;
    nowMs?: number;
  }): Promise<void>;
}

export interface MediaDownloadSemaphore {
  run<T>(fn: () => Promise<T>): Promise<T>;
  readonly activeCount: number;
  readonly maxPermits: number;
}

export const DEFAULT_MEDIA_DOWNLOAD_CONCURRENCY = 5;
export const DEFAULT_POLL_INTERVAL_MS = 2_000;
export const DEFAULT_COOPERATIVE_POLL_INTERVAL_MS = 4_000;
export const DEFAULT_STALE_CLAIM_TIMEOUT_MS = 90_000;
export const DEFAULT_CONCURRENCY_PROBE_TTL_MS = 6_000;
export const DEFAULT_BALANCE_CIRCUIT_TTL_MS = 45_000;

const FREE_GRANT_EXEMPT_MODEL_ID = 'nano-banana-3-lite';

export function createMediaDownloadSemaphore(
  maxPermits = DEFAULT_MEDIA_DOWNLOAD_CONCURRENCY,
): MediaDownloadSemaphore {
  const limit = Math.max(1, Math.floor(maxPermits));
  let active = 0;
  const waiters: Array<() => void> = [];

  const release = () => {
    const next = waiters.shift();
    if (next) {
      // Transfer permit atomically to the awakened waiter so microtask arrivals cannot exceed `limit`.
      next();
      return;
    }
    active = Math.max(0, active - 1);
  };

  return {
    get activeCount() {
      return active;
    },
    get maxPermits() {
      return limit;
    },
    async run<T>(fn: () => Promise<T>): Promise<T> {
      if (active >= limit) {
        await new Promise<void>((resolve) => {
          waiters.push(resolve);
        });
      } else {
        active += 1;
      }
      try {
        return await fn();
      } finally {
        release();
      }
    },
  };
}

function paceKey(workspaceId: string, modality: AssetModality): string {
  return `om:media:pace:${workspaceId}:${modality}`;
}

function probeKey(workspaceId: string, modality: AssetModality): string {
  return `om:media:pace_probe:${workspaceId}:${modality}`;
}

function accountBalanceBlockKey(workspaceId: string, actorId: string): string {
  return `om:media:bal_acct:${workspaceId}:${actorId}`;
}

function modelBalanceBlockKey(
  workspaceId: string,
  actorId: string,
  modality: AssetModality,
  modelId: string,
): string {
  return `om:media:bal:${workspaceId}:${actorId}:${modality}:${modelId}`;
}

function parseBalanceBlockJson(raw: string | null, accountWide: boolean): BalanceCircuitBlock | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { errorCode?: unknown; errorMessage?: unknown };
    if (typeof parsed.errorCode === 'string' && typeof parsed.errorMessage === 'string') {
      return { accountWide, errorCode: parsed.errorCode, errorMessage: parsed.errorMessage };
    }
  } catch {
    // fail-open: ignore malformed cached JSON in balance circuit-breaker key.
  }
  return null;
}

function parseCooldownUntil(raw: string | null, nowMs: number): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > nowMs ? parsed : null;
}

function resolveBalanceWriteTarget(params: {
  workspaceId: string;
  actorId: string;
  modality?: AssetModality;
  modelId?: string;
  errorCode: string;
  errorMessage: string;
  ttlMs: number;
}): { key: string; payload: string; roundedTtl: number } | null {
  const roundedTtl = Math.round(params.ttlMs);
  if (roundedTtl <= 0) return null;
  if (params.modelId === FREE_GRANT_EXEMPT_MODEL_ID) return null;
  const key =
    params.modality && params.modelId
      ? modelBalanceBlockKey(params.workspaceId, params.actorId, params.modality, params.modelId)
      : accountBalanceBlockKey(params.workspaceId, params.actorId);
  return {
    key,
    payload: JSON.stringify({ errorCode: params.errorCode, errorMessage: params.errorMessage }),
    roundedTtl,
  };
}

export class InMemoryMediaQueueCoordinationStore implements MediaQueueCoordinationStore {
  private readonly entries = new Map<string, { value: string; expiresAt: number }>();

  private read(key: string, nowMs: number): string | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= nowMs) {
      this.entries.delete(key);
      return null;
    }
    return entry.value;
  }

  async getConcurrencyCooldownUntil(
    workspaceId: string,
    modality: AssetModality,
    nowMs = Date.now(),
  ): Promise<number | null> {
    return parseCooldownUntil(this.read(paceKey(workspaceId, modality), nowMs), nowMs);
  }

  async setConcurrencyCooldown(
    workspaceId: string,
    modality: AssetModality,
    ttlMs: number,
    nowMs = Date.now(),
  ): Promise<void> {
    const roundedTtl = Math.round(ttlMs);
    if (roundedTtl <= 0) return;
    const until = nowMs + roundedTtl;
    this.entries.set(paceKey(workspaceId, modality), { value: String(until), expiresAt: until });
  }

  async clearConcurrencyCooldown(workspaceId: string, modality: AssetModality): Promise<void> {
    this.entries.delete(paceKey(workspaceId, modality));
    this.entries.delete(probeKey(workspaceId, modality));
  }

  async tryAcquireConcurrencyProbe(
    workspaceId: string,
    modality: AssetModality,
    ttlMs = DEFAULT_CONCURRENCY_PROBE_TTL_MS,
    nowMs = Date.now(),
  ): Promise<boolean> {
    const key = probeKey(workspaceId, modality);
    if (this.read(key, nowMs) !== null) return false;
    const roundedTtl = Math.max(10, Math.round(ttlMs));
    this.entries.set(key, { value: '1', expiresAt: nowMs + roundedTtl });
    return true;
  }

  async clearConcurrencyProbe(workspaceId: string, modality: AssetModality): Promise<void> {
    this.entries.delete(probeKey(workspaceId, modality));
  }

  async getBalanceBlock(params: {
    workspaceId: string;
    actorId: string;
    modality: AssetModality;
    modelId: string;
    nowMs?: number;
  }): Promise<BalanceCircuitBlock | null> {
    const nowMs = params.nowMs ?? Date.now();
    const accountRaw = this.read(accountBalanceBlockKey(params.workspaceId, params.actorId), nowMs);
    const modelRaw =
      !accountRaw && params.modelId !== FREE_GRANT_EXEMPT_MODEL_ID
        ? this.read(modelBalanceBlockKey(params.workspaceId, params.actorId, params.modality, params.modelId), nowMs)
        : null;
    return parseBalanceBlockJson(accountRaw ?? modelRaw, accountRaw !== null);
  }

  async setBalanceBlock(params: {
    workspaceId: string;
    actorId: string;
    modality?: AssetModality;
    modelId?: string;
    errorCode: string;
    errorMessage: string;
    ttlMs: number;
    nowMs?: number;
  }): Promise<void> {
    const target = resolveBalanceWriteTarget(params);
    if (!target) return;
    const nowMs = params.nowMs ?? Date.now();
    this.entries.set(target.key, { value: target.payload, expiresAt: nowMs + target.roundedTtl });
  }
}

export interface MinimalRedisCommandClient {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'PX', ttlMs: number, nx?: 'NX'): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
}

export class RedisMediaQueueCoordinationStore implements MediaQueueCoordinationStore {
  private readonly redis: MinimalRedisCommandClient;

  constructor(redis: MinimalRedisCommandClient) {
    this.redis = redis;
  }

  async getConcurrencyCooldownUntil(
    workspaceId: string,
    modality: AssetModality,
    nowMs = Date.now(),
  ): Promise<number | null> {
    try {
      return parseCooldownUntil(await this.redis.get(paceKey(workspaceId, modality)), nowMs);
    } catch {
      // fail-open: Redis transient error falls back to normal AMR submission check.
      return null;
    }
  }

  async setConcurrencyCooldown(
    workspaceId: string,
    modality: AssetModality,
    ttlMs: number,
    nowMs = Date.now(),
  ): Promise<void> {
    const roundedTtl = Math.round(ttlMs);
    if (roundedTtl <= 0) return;
    try {
      await this.redis.set(paceKey(workspaceId, modality), String(nowMs + roundedTtl), 'PX', roundedTtl);
    } catch {
      // fail-open: best-effort pacing cooldown hint.
    }
  }

  async clearConcurrencyCooldown(workspaceId: string, modality: AssetModality): Promise<void> {
    try {
      await this.redis.del(paceKey(workspaceId, modality), probeKey(workspaceId, modality));
    } catch {
      // fail-open: cooldown expires naturally within 12s if Redis del fails.
    }
  }

  async tryAcquireConcurrencyProbe(
    workspaceId: string,
    modality: AssetModality,
    ttlMs = DEFAULT_CONCURRENCY_PROBE_TTL_MS,
  ): Promise<boolean> {
    const roundedTtl = Math.max(10, Math.round(ttlMs));
    try {
      const res = await this.redis.set(probeKey(workspaceId, modality), '1', 'PX', roundedTtl, 'NX');
      return res !== null;
    } catch {
      // fail-open: allow probe on Redis error so queued jobs never stall.
      return true;
    }
  }

  async clearConcurrencyProbe(workspaceId: string, modality: AssetModality): Promise<void> {
    try {
      await this.redis.del(probeKey(workspaceId, modality));
    } catch {
      // fail-open: probe key expires naturally within 6s.
    }
  }

  async getBalanceBlock(params: {
    workspaceId: string;
    actorId: string;
    modality: AssetModality;
    modelId: string;
  }): Promise<BalanceCircuitBlock | null> {
    try {
      const accountRaw = await this.redis.get(accountBalanceBlockKey(params.workspaceId, params.actorId));
      const modelRaw =
        !accountRaw && params.modelId !== FREE_GRANT_EXEMPT_MODEL_ID
          ? await this.redis.get(
              modelBalanceBlockKey(params.workspaceId, params.actorId, params.modality, params.modelId),
            )
          : null;
      return parseBalanceBlockJson(accountRaw ?? modelRaw, accountRaw !== null);
    } catch {
      // fail-open: best-effort balance circuit-breaker lookup.
      return null;
    }
  }

  async setBalanceBlock(params: {
    workspaceId: string;
    actorId: string;
    modality?: AssetModality;
    modelId?: string;
    errorCode: string;
    errorMessage: string;
    ttlMs: number;
  }): Promise<void> {
    const target = resolveBalanceWriteTarget(params);
    if (!target) return;
    try {
      await this.redis.set(target.key, target.payload, 'PX', target.roundedTtl);
    } catch {
      // fail-open: best-effort balance circuit-breaker write.
    }
  }
}
