import { failScopedRecording, pgTrailerJournal, type TrailerJournal } from '../services/trailer-journal.ts';
import { consumeScopedTrailer } from './scoped-trailer.ts';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import { dedicatedRenderTmp, measureRenderDelivery, runWithRenderScratch, RENDER_DELAYED } from './render-scratch.ts';
import { DelayedError, Worker, type Job } from 'bullmq';
import { VERSION } from '../../shared/version.ts';
import { WorkUsableMilestoneService } from '../services/work-usable-milestones.ts';
import { createCloudTracking, type CloudTrackingHandle } from '../cloud-tracking.ts';
import { QUEUE_NAMES, type BlobGcJobName, type MediaGenerateJobName, type MediaIngestJobName, type RenderExportJobName } from '../contracts/jobs.ts';
import type { StoragePort } from '../contracts/storage.ts';
import { createDbHandle, type Database } from '../db/client.ts';
import type { AppConfig } from '../infra/config.ts';
import type { NodeLensClient } from '@powerformer/lens/node';
import { createLogger, type Logger } from '../infra/logger.ts';
import {
  createCloudNodeLens,
  lensLogContextProvider,
  lensRequestContextProvider,
} from '../infra/node-lens.ts';
import { registerGameRequestContextBridge } from '../../gateway/cloud/shelf/request-context.ts';
import {
  METRICS_CONTENT_TYPE,
  initMotionExportMetrics,
  instrumentBullMqWorker,
  isMetricsScrapeAuthorized,
  normalizeStabilitySurface,
  registerBullMqQueuesForMetrics,
  renderPrometheusMetrics,
  runWithBullMqJobDuration,
  type BullMqQueueCollectorTarget,
} from '../observability/metrics.ts';
import {
  gameTrailerRecordJobId,
  QueueService,
  extractTraceCarrier,
  hasWaitingUserRenderWork,
  uploadDelivery,
  validateBlobGcPayload,
  validateMediaGeneratePayload,
  validateMediaIngestPayload,
  validateRenderExportPayload,
} from '../infra/queues.ts';
import { RedisPrismPublicationIndex } from '../services/prism-publication-index.ts';
import { setMediaBalanceCircuitRedis } from '../services/media-balance-circuit.ts';
import { mcpRecoveryRelayReporter } from '../services/mcp-recovery-reporter.ts';
import { RedisEventBus, gameTrailerRecordChannel, createRedisClient } from '../infra/redis.ts';
import { ShutdownCoordinator } from '../infra/shutdown.ts';
import { StorageService } from '../infra/storage.ts';
import { startWorkflowAppStitchRunner } from '../services/workflow-app-runtime.ts';
import { RedisCatalogFilmstripBakeState } from '../services/catalog-filmstrip-autobake.ts';
import { startFeedbackSync } from './feedback-sync.ts';
import { processBlobGcJob } from './blob-gc.ts';
import {
  buildSavePendingRetryJobId, createMediaDownloadSemaphore,
  processMediaGenerateJob,
  RedisMediaQueueCoordinationStore,
  type GatewayCallContext,
  type GatewaySubmitInput,
  type GatewayTaskOutput,
  type GatewayTaskPollResult,
  type PlatformModelGateway,
} from './media-generate.ts';
import { processMediaIngestJob } from './media-ingest.ts';
import {
  attachMediaWorkerFailureHandlers,
  runWorkerJobWithLens,
} from './media-worker-logging.ts';
import { gameShelf } from '../../gateway/cloud/shelf/client.ts';
import { ShelfLibraryFileStore } from '../services/shelf-asset-store.ts';
import { createLibraryQuotaGuard } from '../services/library-quota-ledger.ts';
import {
  processRenderExportQueueJob,
  reconcileStalledExportRenderFailure,
  startRenderHealthHeartbeat,
  sweepStaleRenderTempDirs,
  type RenderHealthHeartbeatHandle,
} from './render-export.ts';
import { RenderEgressDnsCache } from './render-egress-proxy.ts';
export interface WorkerRuntimeHandle {
  readonly role: 'media' | 'render';
  readonly workerId: string;
  readonly workers: readonly Worker[];
  readonly metricsPort: number | null;
  readonly shutdown: ShutdownCoordinator;
  close(reason?: string): Promise<boolean>;
}
export interface StartWorkerRuntimeOptions {
  readonly config: AppConfig;
  readonly logger?: Logger;
  readonly lens?: NodeLensClient;
  readonly workerId?: string;
  readonly metricsHost?: string;
  readonly metricsPort?: number;
  readonly modelGateway?: PlatformModelGateway;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly shutdownCoordinator?: ShutdownCoordinator;
  readonly installSignals?: boolean;
  readonly onShutdownComplete?: (clean: boolean) => void;
}
export interface WorkerMetricsServerHandle {
  readonly server: http.Server;
  readonly port: number;
  close(): Promise<void>;
}
/**
 * Starts a lightweight HTTP server exposing Prometheus `/metrics` and `/healthz` for worker processes.
 * Pass `port: 0` (e.g. `WORKER_METRICS_PORT=0`) to disable binding in tests.
 */
export async function startWorkerMetricsServer(options: {
  readonly host: string;
  readonly port: number;
  readonly role: 'media' | 'render';
  readonly workerId: string;
  readonly queues?: readonly BullMqQueueCollectorTarget[];
  readonly logger?: Logger;
}): Promise<WorkerMetricsServerHandle | null> {
  if (!Number.isInteger(options.port) || options.port <= 0) {
    return null;
  }
  const unregisterQueues = options.queues?.length
    ? registerBullMqQueuesForMetrics(options.queues)
    : undefined;
  const server = http.createServer((req, res) => {
    void (async () => {
      const method = (req.method ?? 'GET').toUpperCase();
      const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
      if (method === 'GET' && pathname === '/metrics') {
        if (
          !isMetricsScrapeAuthorized({
            headers: req.headers,
            requestUrl: req.url ?? '/',
            remoteAddress: req.socket?.remoteAddress,
          })
        ) {
          res.writeHead(403, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          });
          res.end(
            JSON.stringify({
              code: 'FORBIDDEN',
              error: 'Worker metrics endpoint is restricted to direct internal network scraping.',
            }),
          );
          return;
        }
        const body = await renderPrometheusMetrics();
        res.writeHead(200, {
          'Content-Type': METRICS_CONTENT_TYPE,
          'Cache-Control': 'no-store',
        });
        res.end(body);
        return;
      }

      if (method === 'GET' && pathname === '/healthz') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        });
        res.end(
          JSON.stringify({
            ok: true,
            status: 'live',
            service: `worker-${options.role}`,
            role: options.role,
            workerId: options.workerId,
            version: VERSION,
            ts: Date.now(),
          }),
        );
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not Found' }));
    })().catch((error) => {
      options.logger?.error('Worker metrics HTTP handler failed', { error });
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Internal server error' }));
      } else {
        res.end();
      }
    });
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error) => {
        server.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(options.port, options.host);
    });
  } catch (error) {
    unregisterQueues?.();
    throw error;
  }

  const address = server.address();
  const boundPort = address && typeof address === 'object' ? address.port : options.port;
  options.logger?.info('Worker metrics HTTP server listening', {
    host: options.host,
    port: boundPort,
    role: options.role,
    workerId: options.workerId,
  });

  return {
    server,
    port: boundPort,
    async close(): Promise<void> {
      unregisterQueues?.();
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}

const MINIMAL_MOCK_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8cfc000000301010018dd8db00000000049454e44ae426082',
  'hex',
);

/**
 * Built-in fallback `PlatformModelGateway` used only when `startWorkerRuntime` is launched
 * without an externally injected gateway (e.g. standalone `MODEL_GATEWAY_MODE=mock` boot).
 * Wave 2C injects the full `OpenDesignModelGateway` / `MockModelGateway` from `auth-mcp-gateway`.
 */
function createFallbackWorkerModelGateway(config: AppConfig): PlatformModelGateway {
  if (config.MODEL_GATEWAY_MODE === 'mock') {
    return {
      providerId: 'opendesign',
      async listMediaModels() {
        return [];
      },
      async uploadReference(_ctx: GatewayCallContext, _input) {
        return { remoteAssetId: `mock_ref_${randomUUID().slice(0, 8)}` };
      },
      async submitTask(_ctx: GatewayCallContext, input: GatewaySubmitInput) {
        return { remoteTaskId: `mock_task_${input.jobId.slice(0, 8)}` };
      },
      async pollTask(_ctx: GatewayCallContext, input): Promise<GatewayTaskPollResult> {
        return {
          remoteTaskId: input.remoteTaskId,
          status: 'succeeded',
          outputs: [
            {
              inlineBytes: MINIMAL_MOCK_PNG,
              mimeType: 'image/png',
              sizeBytes: MINIMAL_MOCK_PNG.byteLength,
            },
          ],
        };
      },
      async downloadOutput(_ctx: GatewayCallContext, output: GatewayTaskOutput) {
        const bytes = output.inlineBytes ?? MINIMAL_MOCK_PNG;
        return new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(bytes));
            controller.close();
          },
        });
      },
    };
  }

  // Fail loudly if opendesign live mode runs without Wave 2C injecting OpenDesignModelGateway.
  return {
    providerId: 'opendesign',
    async listMediaModels() {
      throw new Error('MODEL_GATEWAY_UNWIRED: Inject OpenDesignModelGateway into startWorkerRuntime()');
    },
    async uploadReference() {
      throw new Error('MODEL_GATEWAY_UNWIRED: Inject OpenDesignModelGateway into startWorkerRuntime()');
    },
    async submitTask() {
      throw new Error('MODEL_GATEWAY_UNWIRED: Inject OpenDesignModelGateway into startWorkerRuntime()');
    },
    async pollTask() {
      throw new Error('MODEL_GATEWAY_UNWIRED: Inject OpenDesignModelGateway into startWorkerRuntime()');
    },
    async downloadOutput() {
      throw new Error('MODEL_GATEWAY_UNWIRED: Inject OpenDesignModelGateway into startWorkerRuntime()');
    },
  };
}

export function buildWorkerId(role: 'media' | 'render'): string {
  const host = os.hostname().replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 48) || 'worker';
  return `${role}-${host}-${process.pid}-${randomUUID().slice(0, 8)}`;
}

export interface MediaWorkerDeps {
  readonly config: AppConfig;
  readonly db: Database;
  readonly storage: StoragePort;
  readonly eventBus: RedisEventBus;
  readonly queues: QueueService;
  readonly logger: Logger;
  readonly lens?: NodeLensClient;
  readonly workerId: string;
  readonly modelGateway: PlatformModelGateway;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly workUsableMilestones?: WorkUsableMilestoneService;
  readonly shutdown: ShutdownCoordinator;
}

export { buildMediaWorkerFailureLogFields, logMediaWorkerFailure } from './media-worker-logging.ts';

/**
 * Start BullMQ consumers for `WORKER_ROLE=media`:
 * - `media-ingest` (`concurrency = config.MEDIA_CONCURRENCY`)
 * - `media-generate` (`concurrency = config.MEDIA_CONCURRENCY`, `attempts: 1`)
 * - `blob-gc` (`concurrency = 1`, repeatable schedulers)
 */
export async function startMediaWorker(deps: MediaWorkerDeps): Promise<Worker[]> {
  const { config, db, storage, eventBus, queues, logger, lens, workerId, modelGateway, cloudTracking, workUsableMilestones, shutdown } = deps;
  const ingestConcurrency = config.MEDIA_INGEST_CONCURRENCY ?? config.MEDIA_CONCURRENCY;
  const generateConcurrency = config.MEDIA_GENERATE_CONCURRENCY ?? Math.max(config.MEDIA_CONCURRENCY, 40);
  // Library files live in Shelf (OPEND-6234); the media process needs SHELF_BASE_URL and its service token.
  const library = new ShelfLibraryFileStore({ db, client: gameShelf });
  const libraryQuota = createLibraryQuotaGuard({ db, gateway: modelGateway, config, logger });

  const ingestConn = createRedisClient(config.REDIS_URL, 'bullmq');
  const prismPublicationIndex = new RedisPrismPublicationIndex(ingestConn);
  const generateConn = createRedisClient(config.REDIS_URL, 'bullmq');
  const generateStateConn = createRedisClient(config.REDIS_URL, 'command');
  setMediaBalanceCircuitRedis(generateStateConn);
  const mcpRecovery = mcpRecoveryRelayReporter({ redis: generateStateConn, eventBus, logger });
  const gcConn = createRedisClient(config.REDIS_URL, 'bullmq');
  const coordination = new RedisMediaQueueCoordinationStore(generateStateConn);
  const downloadSemaphore = createMediaDownloadSemaphore();

  const ingestWorker = (queue: typeof QUEUE_NAMES.mediaIngest | typeof QUEUE_NAMES.mcpImageIngest, concurrency: number) =>
    new Worker(
      queue,
      async (job: Job) =>
        runWorkerJobWithLens(lens, queue, job, () =>
          runWithBullMqJobDuration(queue, async () => {
            const name = job.name as MediaIngestJobName;
            const validated = validateMediaIngestPayload(name, job.data);
            if (name === 'upload_commit' && !uploadDelivery(validated)) {
              throw new Error('Missing BullMQ upload delivery');
            }
            return processMediaIngestJob(
              {
                db,
                storage,
                eventBus,
                queues,
                library,
                libraryQuota,
                ...(name === 'index_chat_outputs' || name === 'shelf_index' ? { shelf: gameShelf() } : {}),
                prismPublicationIndex,
                logger: logger.child({ queue, bullJobId: job.id, jobName: name }),
                workerId,
                allowDohFakeIpFallback: config.ALLOW_DOH_FAKEIP_FALLBACK,
                libraryQuotaReservationTtlSec: config.LIBRARY_QUOTA_RESERVATION_TTL_SEC, libraryQuotaHardBlockEnabled: config.LIBRARY_QUOTA_HARD_BLOCK_ENABLED, libraryQuotaFailOpen: config.LIBRARY_QUOTA_BILLING_UNAVAILABLE_POLICY === 'fail_open',
                isFinalAttempt: (job.attemptsMade + 1) >= (job.opts?.attempts ?? 1),
              },
              name,
              validated,
            );
          }),
        ),
      {
        connection: ingestConn,
        concurrency,
        lockDuration: 120_000,
      },
    );

  const mediaIngestWorker = ingestWorker(QUEUE_NAMES.mediaIngest, ingestConcurrency);
  const mcpImageWorker = ingestWorker(QUEUE_NAMES.mcpImageIngest, 1);

  const MEDIA_GENERATE_REQUEUED = Symbol('media-generate-requeued');
  const mediaGenerateWorker = new Worker(
    QUEUE_NAMES.mediaGenerate,
    async (job: Job, token?: string) => {
      let scheduledDelay = false;
      const outcome = await runWorkerJobWithLens(lens, QUEUE_NAMES.mediaGenerate, job, () =>
        runWithBullMqJobDuration(
          QUEUE_NAMES.mediaGenerate,
          async () => {
            const name = job.name as MediaGenerateJobName;
            const validated = validateMediaGeneratePayload(name, job.data);
            const result = await processMediaGenerateJob(
              {
                db, storage, eventBus, workerId, gateway: modelGateway, library, cloudTracking,
                libraryQuota, libraryQuotaHardBlockEnabled: config.LIBRARY_QUOTA_HARD_BLOCK_ENABLED,
                libraryQuotaReservationTtlSec: config.LIBRARY_QUOTA_RESERVATION_TTL_SEC,
                libraryQuotaFailOpen: config.LIBRARY_QUOTA_BILLING_UNAVAILABLE_POLICY === 'fail_open',
                balanceCircuitRedis: generateStateConn, mcpRecovery, coordination, downloadSemaphore,
                logger: logger.child({ queue: QUEUE_NAMES.mediaGenerate, bullJobId: job.id, jobName: name }),
                product: config.APP_PRODUCT,
                surface: 'cloud',
                savePendingRetryDelaysMs: config.MEDIA_SAVE_PENDING_RETRY_DELAYS_MS,
                scheduleSavePendingRetry: async ({
                  jobId: retryJobId,
                  workspaceId: retryWorkspaceId,
                  saveRetryCount,
                  saveRetryCycle,
                  saveRetryToken,
                  delayMs,
                }) => {
                  await queues.enqueueMediaGenerate(
                    'retry_save_generation',
                    {
                      jobId: retryJobId,
                      workspaceId: retryWorkspaceId,
                      saveRetryCount,
                      ...(saveRetryCycle !== undefined ? { saveRetryCycle } : {}),
                      ...(saveRetryToken ? { saveRetryToken } : {}),
                    },
                    {
                      jobId: buildSavePendingRetryJobId(retryJobId, saveRetryCycle ?? 1, saveRetryCount),
                      delay: delayMs,
                    },
                  );
                },
                maxRunningPerWorkspace: config.APP_MEDIA_RUNNING_CAP_PER_WORKSPACE,
                videoBusyQueueWindowMs: config.APP_MEDIA_BUSY_QUEUE_WINDOW_MS,
                promoteToInFlightPriority: () => job.changePriority({ priority: 0 }),
                ...(token
                  ? {
                      delayJob: async (delayMs: number) => {
                        await job.moveToDelayed(Date.now() + delayMs, token);
                        scheduledDelay = true;
                      },
                    }
                  : {}),
              },
              name,
              validated,
            );
            return scheduledDelay ? MEDIA_GENERATE_REQUEUED : result;
          },
          { isYieldResult: (res) => res === MEDIA_GENERATE_REQUEUED },
        ),
      );
      if (outcome === MEDIA_GENERATE_REQUEUED) throw new DelayedError();
      return outcome;
    },
    {
      connection: generateConn,
      concurrency: generateConcurrency,
      lockDuration: 120_000,
      maxStalledCount: 5,
    },
  );

  const blobGcWorker = new Worker(
    QUEUE_NAMES.blobGc,
    async (job: Job) =>
      runWorkerJobWithLens(lens, QUEUE_NAMES.blobGc, job, () =>
        runWithBullMqJobDuration(QUEUE_NAMES.blobGc, async () => {
          const name = job.name as BlobGcJobName;
          return processBlobGcJob({ db, storage, queues, eventBus, logger: logger.child({ queue: QUEUE_NAMES.blobGc, bullJobId: job.id, jobName: name }) }, name, validateBlobGcPayload(name, job.data));
        }),
      ),
    {
      connection: gcConn,
      concurrency: 1,
      lockDuration: 120_000,
    },
  );

  const allWorkers = [mediaIngestWorker, mcpImageWorker, mediaGenerateWorker, blobGcWorker];
  const pendingMediaFailures = attachMediaWorkerFailureHandlers({
    workers: allWorkers,
    storage,
    queues,
    db,
    eventBus,
    cloudTracking,
    logger,
    lens,
  });

  await queues.scheduleBlobGcRepeatable(config.BLOB_GC_GRACE_SECONDS);
  const workflowStitch = startWorkflowAppStitchRunner({ config, db, storage, queues, eventBus, library, libraryQuota, logger, workerId, cloudTracking, workUsableMilestones, shutdown });

  // Register LIFO drain hooks: close BullMQ workers cleanly before quitting Redis connections.
  shutdown.register('bullmq-media-connections', async () => {
    await Promise.allSettled(pendingMediaFailures);
    await Promise.allSettled([ingestConn.quit(), generateConn.quit(), generateStateConn.quit(), gcConn.quit()]);
  });
  shutdown.register('mcp-recovery-reporter', () => mcpRecovery.drain(3000));
  shutdown.register('bullmq-media-workers', async () => {
    await Promise.allSettled(allWorkers.map((worker) => worker.close()));
  });

  logger.info('worker-media started', {
    workerId,
    ingestConcurrency,
    generateConcurrency,
    ...workflowStitch,
    queues: [QUEUE_NAMES.mediaIngest, QUEUE_NAMES.mcpImageIngest, QUEUE_NAMES.mediaGenerate, QUEUE_NAMES.blobGc],
    blobGcGraceSeconds: config.BLOB_GC_GRACE_SECONDS,
  });

  return allWorkers;
}

export interface RenderWorkerDeps {
  readonly trailerJournal?: Pick<TrailerJournal, 'resolve' | 'update'>;
  readonly config: AppConfig;
  readonly db: Database;
  readonly storage: StoragePort;
  readonly eventBus: RedisEventBus;
  readonly queues?: Pick<QueueService, 'renderExport' | 'enqueueMediaIngest'>;
  readonly logger: Logger;
  readonly lens?: NodeLensClient;
  readonly workerId: string;
  readonly cloudTracking?: CloudTrackingHandle;
  readonly workUsableMilestones?: WorkUsableMilestoneService;
  readonly shutdown: ShutdownCoordinator;
}

const CATALOG_BAKE_YIELD_DELAY_MS = 2_000;

function isYieldedCatalogBakeResult(value: unknown): boolean {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'status' in value &&
      (value as { status?: unknown }).status === 'yielded',
  );
}

export function registerRenderWorkerShutdownHooks(params: {
  shutdown: ShutdownCoordinator;
  heartbeat: RenderHealthHeartbeatHandle;
  renderWorker: Pick<Worker, 'close'>;
  closeConnections: () => Promise<void>;
}): void {
  const { shutdown, heartbeat, renderWorker, closeConnections } = params;
  // Register LIFO drain hooks:
  // 1) Mark heartbeat draining and drain active renders cleanly via renderWorker.close()
  //    while keeping RenderWorkerHealth pulsing for the entire drain window.
  // 2) Stop heartbeat only after renderWorker.close() resolves.
  // 3) Quit BullMQ / bake-state Redis connections.
  shutdown.register('bullmq-render-connection', closeConnections);
  shutdown.register('render-health-heartbeat', () => {
    heartbeat.stop();
  });
  shutdown.register('bullmq-render-worker', async () => {
    heartbeat.setDraining(true);
    void heartbeat.pulse().catch(() => {});
    await renderWorker.close();
  });
}

/**
 * Start BullMQ consumer for `WORKER_ROLE=render`:
 * - Sweeps stale `/tmp/om-render-*`, `/tmp/om-thumb-*`, and `/tmp/om-filmstrip-*` directories left by prior crashes.
 * - Starts periodic Redis heartbeat on `om:workers:render:health`.
 * - Consumes `render-export` (`concurrency = config.RENDER_CONCURRENCY`, default 1, `attempts: 1`).
 * - Registers LIFO drain on `ShutdownCoordinator` so in-flight renders finish cleanly on `SIGTERM`.
 */
export async function startRenderWorker(deps: RenderWorkerDeps): Promise<{
  workers: Worker[];
  heartbeat: RenderHealthHeartbeatHandle;
}> {
  const { config, db, storage, eventBus, queues, logger, lens, workerId, cloudTracking, workUsableMilestones, shutdown } = deps;
  const concurrency = config.RENDER_CONCURRENCY;
  const stabilitySurface = normalizeStabilitySurface(config.APP_DEPLOYMENT_MODE === 'cloud' ? 'cloud' : 'desktop');
  initMotionExportMetrics(stabilitySurface, { includeQueueWait: true });

  const exclusive = Boolean(config.KUBERNETES_SERVICE_HOST) && await dedicatedRenderTmp(config.WORKER_ROLE, os.tmpdir(), logger);
  const swept = await sweepStaleRenderTempDirs(os.tmpdir(), logger, exclusive);
  if (swept > 0) {
    logger.info('Swept stale ephemeral render temp directories', { count: swept });
  }

  const heartbeat = startRenderHealthHeartbeat({
    eventBus,
    logger,
    workerId,
    concurrency,
  });

  const renderConn = createRedisClient(config.REDIS_URL, 'bullmq');
  const bakeStateConn = createRedisClient(config.REDIS_URL, 'command');
  const bakeState = new RedisCatalogFilmstripBakeState(bakeStateConn);
  const egressDnsCache = new RenderEgressDnsCache();
  const shouldYieldCatalogBake = queues
    ? () => hasWaitingUserRenderWork(queues.renderExport)
    : undefined;
  let activeJobs = 0;

  const renderWorker = new Worker(
    QUEUE_NAMES.renderExport,
    async (job: Job, token?: string) => {
      const execute = () =>
        measureRenderDelivery(async () => {
          const name = job.name as RenderExportJobName;
          activeJobs += 1;
          heartbeat.setActiveJobs(activeJobs);
          void heartbeat.pulse().catch(() => {});
          try {
            return await runWithRenderScratch(job, token, activeJobs, logger, async (tmpBaseDir) => {
              if (name === 'game_trailer_scoped') {
                return await consumeScopedTrailer(validateRenderExportPayload(name, job.data), job.id, token, config.TRAILER_BROKER_ORIGIN, { tmpDir: tmpBaseDir });
              }
              const validated = validateRenderExportPayload(name, job.data);
              const result = await processRenderExportQueueJob(
                {
                  db, storage, queues, eventBus,
                  logger: logger.child({ queue: QUEUE_NAMES.renderExport, bullJobId: job.id, jobName: name }),
                  workerId, surface: stabilitySurface, cloudTracking, workUsableMilestones, concurrency, tmpBaseDir,
                  captureWorkers: config.RENDER_CAPTURE_WORKERS,
                  egressDnsCache,
                  bakeState,
                  shouldYieldCatalogBake,
                },
                name,
                validated,
              );
              if (name === 'bake_catalog_filmstrips' && isYieldedCatalogBakeResult(result) && token) {
                await job.moveToDelayed(Date.now() + CATALOG_BAKE_YIELD_DELAY_MS, token);
                return RENDER_DELAYED;
              }
              return result;
            }, Boolean(config.KUBERNETES_SERVICE_HOST));
          } finally {
            activeJobs = Math.max(0, activeJobs - 1);
            heartbeat.setActiveJobs(activeJobs);
            void heartbeat.pulse().catch(() => {});
          }
        });
      const outcome = !lens
        ? await execute()
        : await lens.withCarrier(extractTraceCarrier(job.data).carrier, execute, {
            requestId: job.id ? String(job.id) : undefined,
            spanName: `bullmq.${QUEUE_NAMES.renderExport}.${job.name}`,
            spanAttributes: {
              'messaging.system': 'bullmq',
              'messaging.destination.name': QUEUE_NAMES.renderExport,
              'messaging.operation.name': job.name,
              ...(job.id ? { 'messaging.message.id': String(job.id) } : {}),
            },
          });
      if (outcome === RENDER_DELAYED) {
        // Throw BullMQ's cooperative yield signal outside `withCarrier` so it is not recorded as an error span.
        throw new DelayedError();
      }
      return outcome;
    },
    {
      connection: renderConn,
      concurrency,
      lockDuration: 120_000,
      stalledInterval: 30_000,
      maxStalledCount: 1,
    },
  );

  instrumentBullMqWorker(QUEUE_NAMES.renderExport, renderWorker);
  const pendingFailures = new Set<Promise<void>>();
  renderWorker.on('failed', (job, error) => {
    // BullMQ also emits failed for retries. Only moveToFinished sets finishedOn.
    if (job?.name === 'export_render' && job.finishedOn) {
      const pending = (async () => {
        const exportPayload = validateRenderExportPayload('export_render', job.data);
        await reconcileStalledExportRenderFailure({
          db,
          eventBus,
          jobId: exportPayload.jobId,
          workspaceId: exportPayload.workspaceId,
          projectId: exportPayload.projectId,
          surface: stabilitySurface,
          isSynthetic: exportPayload.isSynthetic,
        });
      })().catch((reconcileErr) => {
        logger.error('Could not reconcile stalled export_render failure', {
          bullJobId: job.id,
          error: reconcileErr,
        });
      });
      pendingFailures.add(pending);
      void pending.finally(() => pendingFailures.delete(pending));
    }
    if (job?.name === 'game_trailer_scoped' && job.finishedOn) {
      const pending = (async () => {
        const delivery = validateRenderExportPayload('game_trailer_scoped', job.data);
        if (job.id !== gameTrailerRecordJobId(delivery.runId)) return;
        if (await failScopedRecording(deps.trailerJournal ?? pgTrailerJournal(db), delivery)) {
          await eventBus.publish(gameTrailerRecordChannel(delivery.runId), { state: 'failed' });
        }
      })().catch(error => {
        logger.error('Could not finalize scoped recording', { bullJobId: job.id, error });
      });
      pendingFailures.add(pending);
      void pending.finally(() => pendingFailures.delete(pending));
    }
    const logFailure = () => {
      logger.error('Render worker job failed', {
        queue: QUEUE_NAMES.renderExport,
        bullJobId: job?.id,
        jobName: job?.name,
        error,
      });
    };
    if (lens) {
      lens.withCarrier(extractTraceCarrier(job?.data).carrier, logFailure, {
        requestId: job?.id ? String(job.id) : undefined,
        disableSpan: true,
      });
    } else {
      logFailure();
    }
  });
  renderWorker.on('error', (error) => {
    logger.error('Render worker runtime error', { queue: QUEUE_NAMES.renderExport, error });
  });

  registerRenderWorkerShutdownHooks({
    shutdown,
    heartbeat,
    renderWorker,
    closeConnections: async () => {
      await Promise.allSettled(pendingFailures);
      await Promise.allSettled([renderConn.quit(), bakeStateConn.quit()]);
    },
  });

  logger.info('worker-render started', {
    workerId,
    concurrency,
    captureWorkers: config.RENDER_CAPTURE_WORKERS,
    queue: QUEUE_NAMES.renderExport,
  });

  return { workers: [renderWorker], heartbeat };
}

/**
 * Unified cloud worker runtime switched by `config.WORKER_ROLE` (`media` | `render`).
 * Connects DB, Storage, RedisEventBus, QueueService, installs graceful SIGTERM drain via
 * `ShutdownCoordinator`, and launches role-specific BullMQ workers.
 */
export async function startWorkerRuntime(options: StartWorkerRuntimeOptions): Promise<WorkerRuntimeHandle> {
  const { config } = options;
  if (config.WORKER_ROLE !== 'media' && config.WORKER_ROLE !== 'render') {
    throw new Error(
      `INVALID_WORKER_ROLE: src/entrypoints/worker.ts requires WORKER_ROLE=media or WORKER_ROLE=render (received "${config.WORKER_ROLE}")`,
    );
  }
  const role: 'media' | 'render' = config.WORKER_ROLE;
  const workerId = options.workerId ?? buildWorkerId(role);
  let resolvedLogger: Logger | undefined = options.logger;
  const lens =
    options.lens ??
    createCloudNodeLens({
      role: role === 'media' ? 'worker-media' : 'worker-render',
      config,
      version: VERSION,
      getLogger: () => resolvedLogger,
    });
  const logger =
    options.logger ??
    createLogger({
      level: config.LOG_LEVEL,
      bindings: { service: `worker-${role}`, role, workerId },
      contextProvider: lensLogContextProvider(lens),
    });
  resolvedLogger = logger;
  const unregisterShelfBridge =
    role === 'media'
      ? registerGameRequestContextBridge({
          fetchImpl: lens.createFetch({
            fetchImpl: (input, init) => globalThis.fetch(input, init),
            spanNamePrefix: 'shelf',
          }),
          hasActiveContext: () => Boolean(lens.getContext().traceId),
        })
      : null;

  // Give render workers enough drain grace to finish an in-flight export (aligned with K8s 1800s grace).
  const shutdownTimeoutMs = role === 'render' ? 1_700_000 : 90_000;
  const shutdown =
    options.shutdownCoordinator ??
    new ShutdownCoordinator({
      logger,
      timeoutMs: shutdownTimeoutMs,
    });

  const dbHandle = createDbHandle({
    connectionString: config.DATABASE_URL,
    max: Math.min(config.PG_POOL_MAX, role === 'render' ? 5 : 30),
    statementTimeoutMs: config.PG_STATEMENT_TIMEOUT_MS,
  });
  const presignCacheWindowSec = (config as { S3_PRESIGN_CACHE_WINDOW_SEC?: number })
    .S3_PRESIGN_CACHE_WINDOW_SEC;
  const storage = new StorageService({
    textRevisionDb: dbHandle.db,
    bucket: config.S3_BUCKET,
    region: config.S3_REGION,
    endpoint: config.S3_ENDPOINT,
    publicEndpoint: config.S3_PUBLIC_ENDPOINT,
    accessKeyId: config.S3_ACCESS_KEY_ID,
    secretAccessKey: config.S3_SECRET_ACCESS_KEY,
    forcePathStyle: config.S3_FORCE_PATH_STYLE,
    defaultPresignPutTtlSec: config.S3_PRESIGN_PUT_TTL_SEC,
    defaultPresignGetTtlSec: config.S3_PRESIGN_GET_TTL_SEC,
    ...(typeof presignCacheWindowSec === 'number'
      ? { defaultPresignCacheWindowSec: presignCacheWindowSec }
      : {}),
    publicOrigin: config.APP_PUBLIC_ORIGIN,
  });
  const eventBus = new RedisEventBus(config.REDIS_URL);
  const queues = new QueueService(config.REDIS_URL, {
    getTraceCarrier: () => lens.exportContext(),
  });
  const effectiveTrackingEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...(config.APP_TRACERT_SPM_A ? { APP_TRACERT_SPM_A: config.APP_TRACERT_SPM_A } : {}),
    ...(config.APP_TRACERT_ENDPOINT ? { APP_TRACERT_ENDPOINT: config.APP_TRACERT_ENDPOINT } : {}),
  };
  const cloudTracking =
    options.cloudTracking ??
    createCloudTracking(VERSION, effectiveTrackingEnv, {
      serviceEntrypoint: role === 'media' ? 'worker-media' : 'worker-render',
      getRequestContext: lensRequestContextProvider(lens),
    });
  const workUsableMilestones = new WorkUsableMilestoneService(dbHandle.db);

  // Register base infrastructure close hooks first (so LIFO shuts workers down -> flushes tracking/traces -> closes DB/S3/Redis!).
  shutdown.register('db-pool', async () => {
    await dbHandle.close();
  });
  shutdown.register('storage-s3', () => {
    storage.close();
  });
  shutdown.register('redis-event-bus', async () => {
    await eventBus.close();
  });
  shutdown.register('bullmq-queues', async () => {
    await queues.close();
  });
  shutdown.register('node-lens', async () => {
    unregisterShelfBridge?.();
    await lens.shutdown(3000);
  });
  shutdown.register('cloud-tracking', async () => {
    await cloudTracking.shutdown({ timeoutMs: 3000 });
  });

  const metricsQueues =
    role === 'media'
      ? [queues.mediaIngest, queues.mcpImageIngest, queues.mediaGenerate, queues.blobGc]
      : [queues.renderExport];
  let metricsServer: WorkerMetricsServerHandle | null = null;

  if (options.installSignals !== false) {
    shutdown.installSignalHandlers(options.onShutdownComplete);
  }

  let workers: Worker[] = [];
  try {
    metricsServer = await startWorkerMetricsServer({
      host: options.metricsHost ?? config.BIND_HOST,
      port: options.metricsPort ?? config.WORKER_METRICS_PORT,
      role,
      workerId,
      queues: metricsQueues,
      logger,
    });
    if (metricsServer) {
      shutdown.register('worker-metrics-server', () => metricsServer!.close());
    }

    if (role === 'media') {
      const gateway = options.modelGateway ?? createFallbackWorkerModelGateway(config);
      workers = await startMediaWorker({
        config,
        db: dbHandle.db,
        storage,
        eventBus,
        queues,
        logger,
        lens,
        workerId,
        modelGateway: gateway,
        cloudTracking,
        workUsableMilestones,
        shutdown,
      });
      const stopFeedbackSync = startFeedbackSync(config, dbHandle.db, logger);
      if (stopFeedbackSync) shutdown.register('feedback-sync', stopFeedbackSync);
    } else {
      const started = await startRenderWorker({
        config,
        db: dbHandle.db,
        storage,
        eventBus,
        queues,
        logger,
        lens,
        workerId,
        cloudTracking,
        workUsableMilestones,
        shutdown,
      });
      workers = started.workers;
    }
  } catch (error) {
    logger.error('Failed to boot worker runtime; cleaning up resources', { role, error });
    await shutdown.shutdown('startup_error');
    throw error;
  }

  return {
    role,
    workerId,
    workers,
    metricsPort: metricsServer?.port ?? null,
    shutdown,
    close: (reason = 'manual_close') => shutdown.shutdown(reason),
  };
}
