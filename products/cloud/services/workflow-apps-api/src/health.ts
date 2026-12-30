import { Redis } from 'ioredis';
import type { Pool } from 'pg';

export interface ReadinessProbes {
  checkReady(): Promise<{ ok: boolean; checks: Record<string, boolean> }>;
  close(): Promise<void>;
}

/**
 * Persistent-connection readiness probe helper (avoids per-probe connection churn).
 */
export function createReadinessProbes(options: {
  readonly pool?: Pool;
  readonly redisUrl?: string;
  readonly requirePostgres?: boolean;
}): ReadinessProbes {
  let redis: Redis | undefined;
  if (options.redisUrl) {
    redis = new Redis(options.redisUrl, {
      lazyConnect: true,
      connectTimeout: 3_000,
      commandTimeout: 1_500,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
      retryStrategy: () => null,
    });
    redis.on('error', () => {
      // fail-open: readiness check reports false without crashing process on transient Redis errors.
    });
  }

  return {
    async checkReady() {
      const checks: Record<string, boolean> = {};
      if (options.pool) {
        try {
          await options.pool.query('SELECT 1');
          checks.postgres = true;
        } catch {
          // fail-open: report unhealthy check status cleanly.
          checks.postgres = false;
        }
      } else {
        checks.postgres = !options.requirePostgres;
      }
      if (redis) {
        try {
          if (redis.status === 'wait') await redis.connect();
          const pong = await redis.ping();
          checks.redis = pong === 'PONG';
        } catch {
          // fail-open: report unhealthy check status cleanly.
          checks.redis = false;
        }
      }
      const ok = Object.values(checks).every(Boolean);
      return { ok, checks };
    },
    async close() {
      if (redis) {
        redis.disconnect();
        redis = undefined;
      }
    },
  };
}
