import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runtimeEnv, type EnvSource } from '../../shared/runtime-env.ts';
import { VERSION } from '../../shared/version.ts';
import { createRedisAuthCache } from '../auth/index.ts';
import { getConfig } from '../infra/config.ts';
import { createLogger } from '../infra/logger.ts';
import { createCloudNodeLens, lensLogContextProvider } from '../infra/node-lens.ts';
import { createRedisClient } from '../infra/redis.ts';
import { ShutdownCoordinator } from '../infra/shutdown.ts';
import { createPlatformModelGateway } from '../services/model-gateway.ts';
import { startWorkerRuntime, type WorkerRuntimeHandle } from '../workers/worker.ts';
import { bootstrapChannelsWorkerFromEnv } from './worker-channels.ts';

export interface ChannelsWorkerEntrypointHandle {
  readonly role: 'channels';
  readonly workerId: string;
  readonly port: number;
  readonly shutdown: ShutdownCoordinator;
  close(reason?: string): Promise<boolean>;
}

export type WorkerEntrypointHandle = WorkerRuntimeHandle | ChannelsWorkerEntrypointHandle;

export async function runWorkerEntrypoint(env: EnvSource = runtimeEnv.source): Promise<WorkerEntrypointHandle> {
  if ((env.WORKER_ROLE ?? '').trim().toLowerCase() === 'channels') {
    const logger = createLogger({
      level: (env.LOG_LEVEL as 'debug' | 'info' | 'warn' | 'error' | undefined) ?? 'info',
      bindings: { service: 'worker-channels', role: 'channels' },
    });
    logger.info('Booting cloud channels worker entrypoint', {
      role: 'channels',
      nodeEnv: env.NODE_ENV ?? 'production',
    });
    const shutdownCoordinator = new ShutdownCoordinator({
      logger,
      timeoutMs: 30_000,
    });
    const handle = await bootstrapChannelsWorkerFromEnv(env);
    shutdownCoordinator.register('worker-channels', async () => {
      await handle.shutdown();
    });
    return {
      role: 'channels',
      workerId: handle.instanceId,
      port: handle.port,
      shutdown: shutdownCoordinator,
      close: (reason = 'manual') => shutdownCoordinator.shutdown(reason),
    };
  }

  const config = getConfig();
  const role = config.WORKER_ROLE === 'render' ? 'worker-render' : 'worker-media';
  let logger: ReturnType<typeof createLogger> | undefined;
  const lens = createCloudNodeLens({
    role,
    config,
    version: VERSION,
    getLogger: () => logger,
  });
  logger = createLogger({
    level: config.LOG_LEVEL,
    bindings: { service: role, role: config.WORKER_ROLE },
    contextProvider: lensLogContextProvider(lens),
  });
  logger.info('Booting OpenMotion cloud worker entrypoint', {
    role: config.WORKER_ROLE,
    nodeEnv: config.NODE_ENV,
    mediaConcurrency: config.MEDIA_CONCURRENCY,
    renderConcurrency: config.RENDER_CONCURRENCY,
    renderCaptureWorkers: config.RENDER_CAPTURE_WORKERS,
    modelGatewayMode: config.MODEL_GATEWAY_MODE,
    otlpTracesEnabled: role === 'worker-media' && Boolean(config.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT),
  });
  const shutdownTimeoutMs = config.WORKER_ROLE === 'render' ? 1_700_000 : 90_000;
  const shutdownCoordinator = new ShutdownCoordinator({
    logger,
    timeoutMs: shutdownTimeoutMs,
  });
  const redisCacheClient =
    config.WORKER_ROLE === 'media' && config.MODEL_GATEWAY_MODE === 'opendesign'
      ? createRedisClient(config.REDIS_URL, 'command')
      : undefined;
  if (redisCacheClient) {
    shutdownCoordinator.register('redis-model-cache', async () => {
      await redisCacheClient.quit();
    });
  }
  try {
    const modelGateway =
      config.WORKER_ROLE === 'media'
        ? createPlatformModelGateway(config, {
            opendesign: {
              wrapFetcher: (base, targets) =>
                lens.createFetch({
                  fetchImpl: base as typeof fetch,
                  targets,
                  spanNamePrefix: 'opendesign-gateway',
                }),
              ...(redisCacheClient ? { cache: createRedisAuthCache(redisCacheClient) } : {}),
            },
          })
        : undefined;
    return await startWorkerRuntime({
      config,
      logger,
      lens,
      modelGateway,
      shutdownCoordinator,
      installSignals: true,
    });
  } catch (error) {
    if (redisCacheClient && !shutdownCoordinator.isShuttingDown()) {
      await redisCacheClient.quit().catch(() => {
        // fail-open: redis cleanup during startup failure is best-effort.
      });
    }
    throw error;
  }
}

function isDirectEntry(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(path.resolve(entry)).href;
}

if (isDirectEntry()) {
  runWorkerEntrypoint().catch((error) => {
    const logger = createLogger({ level: 'error', bindings: { service: 'worker-entrypoint' } });
    logger.error('Fatal worker startup failure', { error });
    process.exit(1);
  });
}
