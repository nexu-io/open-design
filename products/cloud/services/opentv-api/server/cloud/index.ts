import { serve } from '@hono/node-server';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { amr } from './auth/amr.ts';
import { resolvePgPoolMax } from './auth/sessionCoalesce.ts';
import { metrics } from './metrics.ts';
import { cloudApp } from './routes/index.ts';
import { redis, runtime } from './runtime.ts';
import { CloudShutdownRegistry, createCloudShutdown } from './shutdown.ts';
import { storage } from './storage/index.ts';

const { env, connectionString } = runtime(process);
const db = new Pool({
  connectionString,
  max: resolvePgPoolMax(env),
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 30_000,
});
const store = storage(env);
const connection = env.REDIS_URL ? redis(env) : undefined;
const probe = connection && new Redis(connection.url, {
  password: connection.password,
  enableOfflineQueue: false,
  commandTimeout: 1000,
  maxRetriesPerRequest: 0,
});
const monitor = metrics(env, { role: 'api' });
const amrClient = amr(env, monitor.createFetch({ spanNamePrefix: 'amr' }), monitor);
const registry = new CloudShutdownRegistry();
const shutdownController = new AbortController();
const app = cloudApp(
  db,
  amrClient,
  store,
  env,
  undefined,
  probe,
  monitor,
  undefined,
  shutdownController.signal,
  registry,
);
probe?.on('error', monitor.error);
db.on('error', monitor.error);
const server = serve({
  fetch: app.fetch,
  hostname: env.BIND_HOST || env.HOST || '0.0.0.0',
  port: Number(env.PORT || 4173),
});
const rawGraceMs = Number(env.OPENTV_SHUTDOWN_GRACE_MS);
const totalGraceMs = Number.isFinite(rawGraceMs) && rawGraceMs > 0 ? rawGraceMs : 34_000;
const { shutdown } = createCloudShutdown(server, shutdownController, async () => {
  probe?.disconnect();
  store.client.destroy();
  const results = await Promise.allSettled([db.end(), monitor.close()]);
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}, { registry, totalGraceMs });
const handleSignal = () => {
  void shutdown().catch(error => {
    process.exitCode = 1;
    monitor.error(error);
  });
};
process.once('SIGTERM', handleSignal);
process.once('SIGINT', handleSignal);
