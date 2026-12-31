import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import { createAmrClient, createMockAmrClient } from '@open-design/cloud-amr-kit';
import { loadServiceConfig } from './config.ts';
import { createPgWorkflowAppsStore } from './db/store.ts';
import { createReadinessProbes } from './health.ts';
import { createStandaloneStitcher } from './media/stitcher.ts';
import { createWorkflowAppsMetrics } from './metrics.ts';
import { StandaloneWorkflowRunner } from './orchestrator/runner.ts';
import { createMemoryObjectStorage, createS3ObjectStorage } from './storage/s3.ts';

export async function startWorkerProcess() {
  const config = loadServiceConfig();
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL is required for dedicated workflow-apps-worker');
  }
  if (config.authMode !== 'dev' && !config.s3Bucket) {
    throw new Error('S3_BUCKET is required for dedicated workflow-apps-worker in production mode');
  }
  const pool = new Pool({ connectionString: config.databaseUrl, max: 10 });
  const store = createPgWorkflowAppsStore(pool);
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

  const amr =
    config.modelGatewayMode === 'mock'
      ? createMockAmrClient()
      : createAmrClient({
          apiInternalUrl: config.amrApiInternalUrl ?? '',
          linkInternalUrl: config.amrLinkInternalUrl,
          internalToken: config.amrInternalToken ?? '',
        });

  const metrics = createWorkflowAppsMetrics();
  const readiness = createReadinessProbes({ pool, redisUrl: config.redisUrl, requirePostgres: true });
  const runner = new StandaloneWorkflowRunner({
    store,
    storage,
    amr,
    stitcher: createStandaloneStitcher(storage, { allowMockFallback: config.modelGatewayMode === 'mock' }),
    workerId: process.env.WORKFLOW_APPS_WORKER_ID?.trim() || os.hostname(),
    defaultLlmModel: config.defaultLlmModel,
    concurrencyLimit: config.concurrencyLimit,
    metrics,
    pollIntervalMs: config.workerPollIntervalMs,
    idleIntervalMs: config.workerIdleIntervalMs,
  });

  const stopLoop = runner.startLoop();
  const healthMetricsServer = createServer(async (req, res) => {
    if (req.url === '/metrics') {
      res.writeHead(200, { 'Content-Type': metrics.registry.contentType });
      res.end(await metrics.registry.metrics());
      return;
    }
    if (req.url === '/healthz' || req.url === '/api/health/ready') {
      const status = await readiness.checkReady();
      res.writeHead(status.ok ? 200 : 503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(status));
      return;
    }
    res.writeHead(404).end('not found');
  });
  healthMetricsServer.listen(config.metricsPort, config.metricsHost);

  console.log(
    JSON.stringify({
      service: 'workflow-apps-worker',
      status: 'running',
      metrics: `http://${config.metricsHost}:${config.metricsPort}/metrics`,
      modelGatewayMode: config.modelGatewayMode,
    }),
  );

  const shutdown = async () => {
    await stopLoop();
    await readiness.close();
    healthMetricsServer.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  startWorkerProcess().catch((err) => {
    console.error('[workflow-apps-worker] fatal startup error:', err);
    process.exit(1);
  });
}
