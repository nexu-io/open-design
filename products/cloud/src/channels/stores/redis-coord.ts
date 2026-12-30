import { randomUUID } from 'node:crypto';
import type { ChannelCoordinatorPort, ChannelSyncMessage, InboundChannelEvent } from '../types.ts';

const SYNC_CHANNEL = 'og:channel:sync';
const LEASE_RENEW_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
else
  return 0
end
`;
const LEASE_RELEASE_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
else
  return 0
end
`;

export type ChannelRedisLike = {
  set(key: string, value: string, expiryMode: 'PX', time: number, setMode: 'NX'): Promise<string | null>;
  set(key: string, value: string, expiryMode: 'EX', time: number, setMode: 'NX'): Promise<string | null>;
  set(key: string, value: string, expiryMode: 'PX', time: number): Promise<string | null>;
  get(key: string): Promise<string | null>;
  del(key: string): Promise<number>;
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
};

export type ChannelEventBusLike = {
  publish: (channel: string, event: unknown) => Promise<unknown>;
  subscribe: (channel: string, listener: (payload: unknown) => void) => Promise<() => Promise<void>>;
};

export function createRedisChannelCoordinator(
  redis: ChannelRedisLike,
  eventBus: ChannelEventBusLike,
  instanceId = `ch-${randomUUID()}`,
): ChannelCoordinatorPort {
  const leaseKey = (channelId: string) => `og:channel:lease:${channelId}`;
  const dedupKey = (channelId: string, eventId: string) => `og:channel:dedup:${channelId}:${eventId}`;

  return {
    instanceId,

    async saveRequest(key, event, ttlSeconds) {
      return await redis.set(`og:channel:request:${key}`, JSON.stringify(event), 'EX', ttlSeconds, 'NX') === 'OK';
    },
    async takeRequest(key) {
      const raw = await redis.eval(
        'local v = redis.call("GET",KEYS[1]); redis.call("DEL",KEYS[1]); return v',
        1, `og:channel:request:${key}`,
      );
      return typeof raw === 'string' ? JSON.parse(raw) as InboundChannelEvent : null;
    },

    async acquireLease(channelId: string, ttlMs = 45_000): Promise<boolean> {
      const result = await redis.set(leaseKey(channelId), instanceId, 'PX', ttlMs, 'NX');
      return result === 'OK';
    },

    async renewLease(channelId: string, ttlMs = 45_000): Promise<boolean> {
      const result = await redis.eval(LEASE_RENEW_LUA, 1, leaseKey(channelId), instanceId, ttlMs);
      return Number(result) === 1;
    },

    async releaseLease(channelId: string): Promise<void> {
      await redis.eval(LEASE_RELEASE_LUA, 1, leaseKey(channelId), instanceId).catch(() => {
        // fail-open: lease expires via Redis TTL if explicit release fails.
      });
    },

    async claimEventDedup(channelId: string, eventId: string, ttlSec = 300): Promise<boolean> {
      const result = await redis.set(dedupKey(channelId, eventId), '1', 'EX', ttlSec, 'NX');
      return result === 'OK';
    },

    async releaseEventDedup(channelId: string, eventId: string): Promise<void> {
      await redis.del(dedupKey(channelId, eventId)).catch(() => {
        // fail-open: dedup expires via Redis TTL if explicit release fails.
      });
    },

    async publishSync(msg: ChannelSyncMessage): Promise<void> {
      await eventBus.publish(SYNC_CHANNEL, msg).catch(() => {
        // fail-open: periodic reconcile loop converges even if a sync broadcast drops.
      });
    },

    async subscribeSync(handler: (msg: ChannelSyncMessage) => void): Promise<() => Promise<void>> {
      return eventBus.subscribe(SYNC_CHANNEL, (raw) => {
        try {
          const parsed = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Partial<ChannelSyncMessage>;
          if (parsed && typeof parsed.channelId === 'string' && (parsed.action === 'start' || parsed.action === 'stop' || parsed.action === 'restart' || parsed.action === 'reload' || parsed.action === 'revoke')) {
            handler({ channelId: parsed.channelId, action: parsed.action, workspaceId: parsed.workspaceId, principal: parsed.principal });
          }
        } catch {
          // fail-open: ignore malformed sync packets.
        }
      });
    },
  };
}

/**
 * Single-process coordinator for local / desktop mode and deterministic unit tests.
 */
export function createLocalChannelCoordinator(instanceId = `local-${randomUUID()}`): ChannelCoordinatorPort {
  const requests = new Map<string, { event: InboundChannelEvent; timer: NodeJS.Timeout }>();
  const dedup = new Map<string, number>();
  const listeners = new Set<(msg: ChannelSyncMessage) => void>();
  const leases = new Map<string, string>();

  const pruneDedup = (now: number) => {
    if (dedup.size < 1800) return;
    for (const [k, exp] of dedup.entries()) {
      if (exp <= now) dedup.delete(k);
    }
    while (dedup.size >= 2000) {
      const oldest = dedup.keys().next().value;
      if (!oldest) break;
      dedup.delete(oldest);
    }
  };

  return {
    instanceId,

    async saveRequest(key, event, ttlSeconds) {
      if (requests.has(key) || requests.size >= 2000) return false;
      const timer = setTimeout(() => requests.delete(key), ttlSeconds * 1000);
      timer.unref();
      requests.set(key, { event, timer });
      return true;
    },
    async takeRequest(key) {
      const pending = requests.get(key);
      if (!pending) return null;
      requests.delete(key);
      clearTimeout(pending.timer);
      return pending.event;
    },

    async acquireLease(channelId: string) {
      const existing = leases.get(channelId);
      if (existing && existing !== instanceId) return false;
      leases.set(channelId, instanceId);
      return true;
    },

    async renewLease(channelId: string) {
      return leases.get(channelId) === instanceId;
    },

    async releaseLease(channelId: string) {
      if (leases.get(channelId) === instanceId) leases.delete(channelId);
    },

    async claimEventDedup(channelId: string, eventId: string, ttlSec = 300) {
      const now = Date.now();
      pruneDedup(now);
      const key = `${channelId}:${eventId}`;
      const existing = dedup.get(key);
      if (existing && existing > now) return false;
      dedup.set(key, now + ttlSec * 1000);
      return true;
    },

    async releaseEventDedup(channelId: string, eventId: string) {
      dedup.delete(`${channelId}:${eventId}`);
    },

    async publishSync(msg: ChannelSyncMessage) {
      for (const listener of listeners) {
        listener(msg);
      }
    },

    async subscribeSync(handler: (msg: ChannelSyncMessage) => void) {
      listeners.add(handler);
      return async () => {
        listeners.delete(handler);
      };
    },
  };
}


export type ChannelRateLimitDimension = 'sender' | 'chat' | 'channel' | 'workspace';
export type ChannelRateLimiter = { consume: (dimension: ChannelRateLimitDimension, value: string, max: number, windowMs: number) => Promise<{ allowed: boolean; remaining: number }> };

/** Shared four-dimensional L1 limiter. Redis remains the source of truth across replicas. */
export function createRedisChannelRateLimiter(redis: ChannelRedisLike): ChannelRateLimiter {
  const extended = redis as ChannelRedisLike & { incr?: (key: string) => Promise<number>; pexpire?: (key: string, ms: number) => Promise<number> };
  return {
    async consume(dimension, value, max, windowMs) {
      if (!extended.incr || !extended.pexpire) return { allowed: true, remaining: max };
      const key = `og:channel:limit:${dimension}:${value}`;
      const count = await extended.incr(key);
      if (count === 1) await extended.pexpire(key, Math.max(1, windowMs));
      return { allowed: count <= max, remaining: Math.max(0, max - count) };
    },
  };
}

const SESSION_CONCURRENCY_ACQUIRE_LUA = `
local current = tonumber(redis.call("GET", KEYS[1]) or "0")
local limit = tonumber(ARGV[1])
if current >= limit then
  return 0
end
local nextVal = redis.call("INCR", KEYS[1])
redis.call("PEXPIRE", KEYS[1], ARGV[2])
return nextVal
`;

const SESSION_CONCURRENCY_RELEASE_LUA = `
local current = tonumber(redis.call("GET", KEYS[1]) or "0")
if current <= 1 then
  redis.call("DEL", KEYS[1])
  return 0
end
return redis.call("DECR", KEYS[1])
`;

export type ChannelSessionConcurrency = { acquire: (channelId: string, chatId: string, limit?: number) => Promise<boolean>; release: (channelId: string, chatId: string) => Promise<void> };
/** L2 cross-replica session concurrency gate backed by Redis. */
export function createRedisChannelSessionConcurrency(redis: ChannelRedisLike): ChannelSessionConcurrency {
  const heldCounts = new Map<string, number>();
  const ttlMs = 15 * 60_000;
  return {
    async acquire(channelId, chatId, limit = 1) {
      const safeLimit = Math.max(1, Math.floor(limit));
      const key = `og:channel:session:${channelId}:${chatId}`;
      if (safeLimit === 1) {
        const result = await redis.set(key, '1', 'PX', ttlMs, 'NX');
        if (result === 'OK') {
          heldCounts.set(key, (heldCounts.get(key) ?? 0) + 1);
          return true;
        }
        return false;
      }
      const nextVal = Number(await redis.eval(SESSION_CONCURRENCY_ACQUIRE_LUA, 1, key, safeLimit, ttlMs));
      if (nextVal > 0) {
        heldCounts.set(key, (heldCounts.get(key) ?? 0) + 1);
        return true;
      }
      return false;
    },
    async release(channelId, chatId) {
      const key = `og:channel:session:${channelId}:${chatId}`;
      const count = heldCounts.get(key) ?? 0;
      if (count <= 0) return;
      if (count === 1) heldCounts.delete(key);
      else heldCounts.set(key, count - 1);
      await redis.eval(SESSION_CONCURRENCY_RELEASE_LUA, 1, key).catch(async () => {
        // fail-open: fallback to direct DEL if Lua release fails transiently.
        await redis.del(key).catch(() => {
          // fail-open: session lock expires via TTL if explicit release fails.
        });
      });
    },
  };
}
