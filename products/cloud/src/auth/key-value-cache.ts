export interface AuthKeyValueCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  del(key: string): Promise<void>;
  /** Delete the whole set atomically only if every live key has the expected value. */
  consumeMatching?(keys: string[], expected: string): Promise<boolean>;
  /** Atomically read and delete a key (e.g. Redis GETDEL) for single-use tokens. */
  getdel?(key: string): Promise<string | null>;
}

export class InMemoryAuthCache implements AuthKeyValueCache {
  private readonly store = new Map<string, { value: string; expiresAt: number }>();

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async set(key: string, value: string, ttlSec: number): Promise<void> {
    this.store.set(key, { value, expiresAt: Date.now() + Math.max(1, ttlSec) * 1000 });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async consumeMatching(keys: string[], expected: string): Promise<boolean> {
    const now = Date.now();
    for (const key of keys) {
      const entry = this.store.get(key);
      if (!entry || entry.expiresAt <= now || entry.value !== expected) return false;
    }
    for (const key of keys) this.store.delete(key);
    return keys.length > 0;
  }

  async getdel(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    this.store.delete(key);
    if (Date.now() >= entry.expiresAt) {
      return null;
    }
    return entry.value;
  }
}

export function createRedisAuthCache(redis: {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', duration: number): Promise<unknown>;
  del(key: string): Promise<unknown>;
  getdel?(key: string): Promise<string | null>;
  eval?(script: string, numkeys: number, ...args: string[]): Promise<unknown>;
}): AuthKeyValueCache {
  const evaluate = redis.eval?.bind(redis);
  return {
    async get(key: string) {
      return redis.get(key);
    },
    async set(key: string, value: string, ttlSec: number) {
      await redis.set(key, value, 'EX', Math.max(1, Math.floor(ttlSec)));
    },
    async del(key: string) {
      await redis.del(key);
    },
    async consumeMatching(keys, expected) {
      if (!redis.eval || !keys.length) return false;
      const result = await redis.eval(`
        for _, key in ipairs(KEYS) do
          if redis.call('GET', key) ~= ARGV[1] then return 0 end
        end
        redis.call('DEL', unpack(KEYS))
        return 1
      `, keys.length, ...keys, expected);
      return result === 1;
    },
    // A split read and delete cannot enforce single use.
    getdel: redis.getdel?.bind(redis) ?? (evaluate && (async (key: string) => {
      const res = await evaluate(
        "local v = redis.call('GET', KEYS[1]); if v then redis.call('DEL', KEYS[1]); end; return v",
        1,
        key,
      );
      return typeof res === 'string' ? res : null;
    })),
  };
}
