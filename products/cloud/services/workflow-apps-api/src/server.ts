import { serve } from '@hono/node-server';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import {
  createAmrClient,
  createDevSessionResolver,
  createHostSessionResolver,
  createMockAmrClient,
} from '@open-design/cloud-amr-kit';
import { createWorkflowAppsHttpApp } from './app.ts';
import { loadServiceConfig } from './config.ts';
import { createMemoryWorkflowAppsStore, createPgWorkflowAppsStore } from './db/store.ts';
import { createReadinessProbes } from './health.ts';
import { createStandaloneStitcher } from './media/stitcher.ts';
import { createWorkflowAppsMetrics } from './metrics.ts';
import { StandaloneWorkflowRunner } from './orchestrator/runner.ts';
import { createMemoryObjectStorage, createS3ObjectStorage } from './storage/s3.ts';

export async function startApiServer() {
  const config = loadServiceConfig();
  if (config.authMode !== 'dev') {
    const missing: string[] = [];
    if (!config.databaseUrl) missing.push('DATABASE_URL');
    if (!config.s3Bucket) missing.push('S3_BUCKET');
    if (!config.hostInternalBaseUrl) missing.push('OPENGAME_INTERNAL_BASE_URL');
    if (!config.hostSessionResolveToken) missing.push('OPENGAME_SESSION_RESOLVE_TOKEN');
    if (config.allowedOrigins.length === 0) missing.push('APP_PUBLIC_ORIGIN');
    if (missing.length > 0) {
      throw new Error(`Missing required production workflow-apps-api config: ${missing.join(', ')}`);
    }
  }
  const pool = config.databaseUrl ? new Pool({ connectionString: config.databaseUrl, max: 15 }) : undefined;
  const store = pool ? createPgWorkflowAppsStore(pool) : createMemoryWorkflowAppsStore();
  const storage = config.s3Bucket
    ? createS3ObjectStorage({
        endpoint: config.s3Endpoint,
        region: config.s3Region,
        bucket: config.s3Bucket,
        accessKeyId: config.s3AccessKeyId,
        secretAccessKey: config.s3SecretAccessKey,
        forcePathStyle: config.s3ForcePathStyle,
      })
    : createMemoryObjectStorage();

  const sessionResolver =
    config.authMode === 'dev'
      ? createDevSessionResolver()
      : createHostSessionResolver({
          baseUrl: config.hostInternalBaseUrl ?? '',
          serviceToken: config.hostSessionResolveToken ?? '',
        });

  const amr =
    config.modelGatewayMode === 'mock'
      ? createMockAmrClient()
      : createAmrClient({
          apiInternalUrl: config.amrApiInternalUrl ?? '',
          linkInternalUrl: config.amrLinkInternalUrl,
          internalToken: config.amrInternalToken ?? '',
        });

  const metrics = createWorkflowAppsMetrics();
  const readiness = createReadinessProbes({
    pool,
    redisUrl: config.redisUrl,
    requirePostgres: config.authMode !== 'dev',
  });
  const inlineRunner = config.inlineWorker
    ? new StandaloneWorkflowRunner({
        store,
        storage,
        amr,
        stitcher: createStandaloneStitcher(storage, { allowMockFallback: config.modelGatewayMode === 'mock' }),
        defaultLlmModel: config.defaultLlmModel,
        concurrencyLimit: config.concurrencyLimit,
        metrics,
        pollIntervalMs: config.workerPollIntervalMs,
        idleIntervalMs: config.workerIdleIntervalMs,
      })
    : null;

  const { app, uiMounted } = createWorkflowAppsHttpApp({
    store,
    storage,
    amr,
    sessionResolver,
    allowedOrigins: config.allowedOrigins,
    concurrencyLimit: config.concurrencyLimit,
    readiness,
    metrics,
    webDistDir: config.webDistDir,
    onRunCancelled: inlineRunner ? (wsId, runId) => inlineRunner.abortRun(wsId, runId) : undefined,
  });

  const httpServer = serve({ fetch: app.fetch, hostname: config.bindHost, port: config.port });
  const metricsServer = createServer(async (req, res) => {
    if (req.url === '/metrics') {
      res.writeHead(200, { 'Content-Type': metrics.registry.contentType });
      res.end(await metrics.registry.metrics());
      return;
    }
    res.writeHead(404).end('not found');
  });
  metricsServer.listen(config.metricsPort, config.metricsHost);

  const stopWorker = inlineRunner ? inlineRunner.startLoop() : null;

  console.log(
    JSON.stringify({
      service: 'workflow-apps-api',
      status: 'listening',
      http: `http://${config.bindHost}:${config.port}`,
      metrics: `http://${config.metricsHost}:${config.metricsPort}/metrics`,
      uiMounted,
      inlineWorker: config.inlineWorker,
      authMode: config.authMode,
      modelGatewayMode: config.modelGatewayMode,
    }),
  );

  const shutdown = async () => {
    if (stopWorker) await stopWorker();
    await readiness.close();
    httpServer.close();
    metricsServer.close();
    await pool?.end();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  startApiServer().catch((err) => {
    console.error('[workflow-apps-api] fatal startup error:', err);
    process.exit(1);
  });
}
