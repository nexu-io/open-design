import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { createS3Client, s3Options } from './storage/s3.js';
import { Redis } from 'ioredis';
import { Client } from 'pg';
import { readFileSync } from 'node:fs';

export const { version }: { version: string } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const timeout = 3000;
type Probe = (signal: AbortSignal) => Promise<void>;
export type Probes = Record<'postgres' | 'redis' | 'storage', Probe | undefined>;

export function createProbes(env: NodeJS.ProcessEnv): Probes {
  const { DATABASE_URL, REDIS_URL, REDIS_HOST, REDIS_PASSWORD, S3_BUCKET, S3_REGION } = env;
  const configured = env.S3_ENDPOINT || (S3_BUCKET && (env.S3_ACCESS_KEY_ID || env.AWS_ACCESS_KEY_ID || env.AWS_ROLE_ARN));
  const custom = configured ? createS3Client(s3Options(env)) : undefined;
  const s3 = !custom && S3_BUCKET && S3_REGION ? new S3Client({ region: S3_REGION, maxAttempts: 1 }) : undefined;
  return {
    postgres: DATABASE_URL ? async () => {
      const client = new Client({
        connectionString: DATABASE_URL, connectionTimeoutMillis: timeout, query_timeout: timeout,
      });
      // A dropped socket can also emit an error outside the query promise.
      client.on('error', () => console.error('PostgreSQL probe connection lost'));
      try {
        await client.connect();
        await client.query('SELECT 1');
      } finally {
        await client.end();
      }
    } : undefined,
    redis: REDIS_URL || REDIS_HOST ? async () => {
      const options = {
        lazyConnect: true, connectTimeout: timeout, commandTimeout: timeout,
        retryStrategy: () => null, enableReadyCheck: false,
      };
      const redis = REDIS_URL ? new Redis(REDIS_URL, options)
        : new Redis({ ...options, host: REDIS_HOST, password: REDIS_PASSWORD });
      // ioredis otherwise prints the raw connection error in addition to rejecting.
      redis.on('error', () => console.error('Redis probe connection failed'));
      try {
        await redis.connect();
        if (await redis.ping() !== 'PONG') throw new Error('Unexpected PING response');
      } finally {
        redis.disconnect();
      }
    } : undefined,
    storage: custom ? async signal => {
      if (!await custom.headBucket(signal)) throw new Error('Missing storage bucket');
    } : s3 && S3_BUCKET ? async (signal) => {
      await s3.send(new HeadBucketCommand({ Bucket: S3_BUCKET }), { abortSignal: signal });
    } : undefined,
  };
}

async function check(probe: Probe | undefined, timeoutMs: number) {
  if (!probe) return 'unconfigured';
  const signal = AbortSignal.timeout(timeoutMs);
  // Credential resolution can outlive the S3 request timeout. Bound the entire probe.
  try {
    await Promise.race([
      probe(signal),
      new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
    ]);
    return null;
  } catch {
    // Driver messages may include hostnames, credentials or other private configuration.
    return signal.aborted ? 'timeout' : 'failed';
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
