import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { createS3Client, s3Options } from './storage/s3.js';
import type { Queryable } from './db/types.js';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { readFileSync } from 'node:fs';

export const { version }: { version: string } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const timeout = 3000;
const defaultRedisCommandTimeout = 1000;
type Probe = (signal: AbortSignal) => Promise<void>;
export type Probes = Record<'postgres' | 'redis' | 'storage', Probe | undefined>;
export type ManagedProbes = Probes & { close(): Promise<void> };
export interface ProbeOptions {
  postgres?: Queryable;
  redisCommandTimeoutMs?: number;
}

function createPostgresProbe(env: NodeJS.ProcessEnv, shared?: Queryable): { probe?: Probe; close(): Promise<void> } {
  if (shared) {
    return {
      probe: async () => {
        await shared.query('SELECT 1');
      },
      close: async () => {},
    };
  }
  const { DATABASE_URL } = env;
  if (!DATABASE_URL) return { close: async () => {} };
  let pool: Pool | undefined;
  let closed = false;
  const getPool = () => {
    if (!pool) {
      pool = new Pool({
        connectionString: DATABASE_URL,
        max: 1,
        idleTimeoutMillis: 60_000,
        connectionTimeoutMillis: timeout,
        query_timeout: timeout,
      });
      // A dropped idle socket can also emit an error outside an active query.
      pool.on('error', () => console.error('PostgreSQL probe connection lost'));
    }
    return pool;
  };
  return {
    probe: async () => {
      if (closed) throw new Error('PostgreSQL probe closed');
      await getPool().query('SELECT 1');
    },
    async close() {
      closed = true;
      const current = pool;
      pool = undefined;
      await current?.end();
    },
  };
}

function createRedisProbe(env: NodeJS.ProcessEnv, commandTimeout = defaultRedisCommandTimeout): { probe?: Probe; close(): void } {
  const { REDIS_URL, REDIS_HOST, REDIS_PASSWORD } = env;
  if (!REDIS_URL && !REDIS_HOST) return { close() {} };
  let client: Redis | undefined;
  let connecting: Promise<void> | undefined;
  let closed = false;

  const reset = (target: Redis) => {
    if (client === target) {
      client = undefined;
      connecting = undefined;
    }
    target.disconnect();
  };

  const getClient = () => {
    if (client && client.status !== 'end' && client.status !== 'close') return client;
    if (client) reset(client);
    const options = {
      lazyConnect: true,
      connectTimeout: timeout,
      commandTimeout,
      keepAlive: 10_000,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
      autoResendUnfulfilledCommands: false,
      retryStrategy: () => null,
      enableReadyCheck: false,
      ...(REDIS_PASSWORD && { password: REDIS_PASSWORD }),
    };
    const next = REDIS_URL
      ? new Redis(REDIS_URL, options)
      : new Redis({ ...options, host: REDIS_HOST });
    // ioredis otherwise prints the raw connection error in addition to rejecting.
    next.on('error', () => console.error('Redis probe connection failed'));
    client = next;
    return next;
  };

  const ping = async (target: Redis, signal: AbortSignal) => {
    if (signal.aborted) throw signal.reason;
    const onAbort = () => reset(target);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      if (target.status !== 'ready') {
        const pending = client === target
          ? (connecting ??= target.connect().finally(() => {
              if (client === target) connecting = undefined;
            }))
          : target.connect();
        await pending;
      }
      if (signal.aborted) throw signal.reason;
      if (await target.ping() !== 'PONG') throw new Error('Unexpected PING response');
    } catch (error) {
      reset(target);
      throw error;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  };

  return {
    probe: async (signal) => {
      if (closed) throw new Error('Redis probe closed');
      const target = getClient();
      const reused = target.status === 'ready';
      try {
        await ping(target, signal);
      } catch (error) {
        // A pooled TCP socket can go stale across idle windows or a Redis restart.
        // Retry once on a fresh connection within the same probe timeout budget.
        if (!reused || closed || signal.aborted) throw error;
        await ping(getClient(), signal);
      }
    },
    close() {
      closed = true;
      const current = client;
      client = undefined;
      connecting = undefined;
      current?.disconnect();
    },
  };
}

export function createProbes(env: NodeJS.ProcessEnv, options: ProbeOptions = {}): ManagedProbes {
  const { S3_BUCKET, S3_REGION } = env;
  const configured = env.S3_ENDPOINT || (S3_BUCKET && (env.S3_ACCESS_KEY_ID || env.AWS_ACCESS_KEY_ID || env.AWS_ROLE_ARN));
  const custom = configured ? createS3Client(s3Options(env)) : undefined;
  const s3 = !custom && S3_BUCKET && S3_REGION ? new S3Client({ region: S3_REGION, maxAttempts: 1 }) : undefined;
  const postgres = createPostgresProbe(env, options.postgres);
  const redis = createRedisProbe(env, options.redisCommandTimeoutMs);
  return {
    postgres: postgres.probe,
    redis: redis.probe,
    storage: custom ? async signal => {
      if (!await custom.headBucket(signal)) throw new Error('Missing storage bucket');
    } : s3 && S3_BUCKET ? async (signal) => {
      await s3.send(new HeadBucketCommand({ Bucket: S3_BUCKET }), { abortSignal: signal });
    } : undefined,
    async close() {
      redis.close();
      s3?.destroy();
      await postgres.close();
    },
  };
}

async function check(probe: Probe | undefined, timeoutMs: number) {
  if (!probe) return 'unconfigured';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), timeoutMs);
  timer.unref?.();
  // Credential resolution can outlive the S3 request timeout. Bound the entire probe.
  try {
    await Promise.race([
      probe(controller.signal),
      new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true })),
    ]);
    return null;
  } catch {
    // Driver messages may include hostnames, credentials or other private configuration.
    return controller.signal.aborted ? 'timeout' : 'failed';
  } finally {
    clearTimeout(timer);
  }
}

export async function readiness(probes: Probes, timeoutMs = timeout) {
  const [postgres, redis, storage] = await Promise.all([
    check(probes.postgres, timeoutMs), check(probes.redis, timeoutMs), check(probes.storage, timeoutMs),
  ]);
  const checks = { postgres: !postgres, redis: !redis, storage: !storage };
  const ok = Object.values(checks).every(Boolean);
  return {
    ok, status: ok ? 'ready' : 'unavailable', version, checks,
    ...(!ok && { errors: { postgres, redis, storage } }),
  };
}
