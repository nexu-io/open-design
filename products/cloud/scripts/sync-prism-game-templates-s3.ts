import { isMain } from '../shared/entry.ts';
import { isGamePublicationId } from '../shared/prism-game-templates.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import { createLogger } from '../src/infra/logger.ts';
import { createRedisClient } from '../src/infra/redis.ts';
import { RedisPrismPublicationIndex } from '../src/services/prism-publication-index.ts';
import { StorageService } from '../src/infra/storage.ts';
import { createStoragePrismGameObjectStore } from '../src/services/prism-game-s3-store.ts';
import {
  syncPrismGameTemplatesToS3,
  type SyncPrismGameS3Deps,
  type SyncPrismGameS3Failure,
  type SyncPrismGameS3Options,
  type SyncPrismGameS3Summary,
} from '../src/services/prism-game-s3-sync.ts';

export {
  syncPrismGameTemplatesToS3,
  type SyncPrismGameS3Deps,
  type SyncPrismGameS3Failure,
  type SyncPrismGameS3Options,
  type SyncPrismGameS3Summary,
};

const DEFAULT_CONCURRENCY = 4;
const MAX_CONCURRENCY = 16;

function envBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

export function parseSyncPrismGameS3Args(
  argv: readonly string[],
  defaultEnv: string | undefined = runtimeEnv.raw('prismEnv'),
): SyncPrismGameS3Options {
  let environment = (defaultEnv?.trim() || 'prod') as string;
  let publicationId: string | undefined;
  let concurrency = DEFAULT_CONCURRENCY;
  let dryRun = false;
  let force = false;
  const gameIds: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--force') {
      force = true;
    } else if (arg === '--env' || arg.startsWith('--env=')) {
      environment = (arg.includes('=') ? arg.slice('--env='.length) : argv[++i] ?? '').trim();
    } else if (arg === '--publication' || arg.startsWith('--publication=')) {
      publicationId = (arg.includes('=') ? arg.slice('--publication='.length) : argv[++i] ?? '').trim();
      if (!isGamePublicationId(publicationId)) {
        throw new Error(`Invalid --publication UUID: ${publicationId}`);
      }
    } else if (arg === '--concurrency' || arg.startsWith('--concurrency=')) {
      const raw = arg.includes('=') ? arg.slice('--concurrency='.length) : argv[++i];
      const parsed = Number(raw);
      if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > MAX_CONCURRENCY) {
        throw new Error(`Invalid --concurrency value (expected 1..${MAX_CONCURRENCY}): ${String(raw)}`);
      }
      concurrency = parsed;
    } else if (arg === '--game' || arg.startsWith('--game=')) {
      const raw = arg.includes('=') ? arg.slice('--game='.length) : argv[++i];
      if (!raw) throw new Error('Missing value for --game');
      for (const id of raw.split(',').map(s => s.trim()).filter(Boolean)) {
        gameIds.push(id);
      }
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (environment !== 'dev' && environment !== 'prod') {
    throw new Error(`Invalid --env value (expected dev|prod): ${environment}`);
  }

  return {
    environment,
    ...(publicationId ? { publicationId } : {}),
    ...(gameIds.length ? { gameIds: [...new Set(gameIds)] } : {}),
    concurrency,
    dryRun,
    force,
  };
}

async function main(): Promise<void> {
  const options = parseSyncPrismGameS3Args(process.argv.slice(2));
  const bucket = process.env.S3_BUCKET?.trim();
  const region = process.env.S3_REGION?.trim() || 'us-east-1';
  if (!bucket) {
    throw new Error('S3_BUCKET environment variable is required');
  }
  const rawLogLevel = process.env.LOG_LEVEL?.trim();
  const level =
    rawLogLevel === 'debug' || rawLogLevel === 'info' || rawLogLevel === 'warn' || rawLogLevel === 'error'
      ? rawLogLevel
      : 'info';
  const logger = createLogger({
    level,
    bindings: { service: 'games-sync-s3' },
  });
  const storage = new StorageService({
    bucket,
    region,
    endpoint: process.env.S3_ENDPOINT?.trim() || undefined,
    publicEndpoint: process.env.S3_PUBLIC_ENDPOINT?.trim() || undefined,
    accessKeyId: process.env.S3_ACCESS_KEY_ID?.trim() || undefined,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY?.trim() || undefined,
    forcePathStyle: envBoolean(process.env.S3_FORCE_PATH_STYLE, Boolean(process.env.S3_ENDPOINT?.trim())),
  });
  const store = createStoragePrismGameObjectStore(storage);
  const redisUrl = process.env.REDIS_URL;
  const publicationIndex = redisUrl ? {
    async lookup(environment: string, publicationId: string) {
      const redis = createRedisClient(redisUrl);
      try {
        return await new RedisPrismPublicationIndex(redis).lookup(environment, publicationId);
      } finally {
        redis.disconnect();
      }
    },
  } : undefined;
  const summary = await syncPrismGameTemplatesToS3({ store, logger, publicationIndex }, options);
  console.log(JSON.stringify(summary, null, 2));
  if (summary.failures.length > 0) {
    process.exitCode = 1;
  }
}

if (isMain(import.meta.url)) {
  main().catch(error => {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exitCode = 1;
  });
}
