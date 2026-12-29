import { configuredPlatform } from './auth/platform.js';
import { createApp } from './app.js';
import { createProbes } from './health.js';
import { createCloudObservability } from './observability/lens.js';
import { createRuntimeFromEnv } from './runtime.js';

const host = process.env.BIND_HOST ?? '0.0.0.0';
const port = Number(process.env.PORT ?? 4173);
if (!host.trim() || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Invalid BIND_HOST or PORT');
}

const observability = createCloudObservability(process.env, {
  collectDefaultMetrics: true,
});
const metrics = observability.createMetricsServer(process.env);
const runtime = createRuntimeFromEnv(process.env, observability);
const probes = createProbes(process.env, {
  ...(runtime.healthDb && { postgres: runtime.healthDb }),
});
const platform = configuredPlatform(process.env, runtime.design);
const mounted = platform && createApp(process.env.PREVIEW_PUBLIC_ORIGIN, probes,
  runtime.design, undefined, observability, undefined, platform.boundary);
if (platform) mounted?.listen(platform.port, platform.host, () => {
  observability.lens.log('info', 'cloud_api_platform_listening', { host: platform.host, port: platform.port });
});
const server = createApp(
  process.env.PREVIEW_PUBLIC_ORIGIN,
  probes,
  runtime.design,
  undefined,
  observability,
  {
    ...(process.env.OPENDESIGN_SUPERAGENT_SERVICE_TOKEN && {
      superAgentServiceToken: process.env.OPENDESIGN_SUPERAGENT_SERVICE_TOKEN,
    }),
  },
);
server.listen(port, host, () => {
  observability.lens.log('info', 'cloud_api_listening', {
    host,
    port,
    tracert_enabled: observability.tracertEnabled,
    sentry_enabled: observability.sentryEnabled,
  });
});
metrics?.server.listen(metrics.port, metrics.host, () => {
  observability.lens.log('info', 'cloud_api_metrics_listening', { host: metrics.host, port: metrics.port });
});

let closing = false;
function shutdown(signal: NodeJS.Signals) {
  if (closing) return;
  closing = true;
  observability.lens.log('info', 'cloud_api_shutdown_started', { signal });

  const closeServer = (target: typeof server | undefined) => new Promise<void>(resolve => {
    if (!target || !target.listening) return resolve();
    target.close(() => resolve());
    target.closeIdleConnections();
  });

  void Promise.all([closeServer(server), closeServer(metrics?.server), closeServer(mounted)])
    .then(() => Promise.all([probes.close(), platform?.close(), runtime.close()]))
    .catch(error => {
      observability.captureError(error, { area: 'shutdown' });
      process.exitCode = 1;
    })
    .finally(() => observability.shutdown(5000).catch(() => {}));

  setTimeout(() => {
    server.closeAllConnections();
    mounted?.closeAllConnections();
    metrics?.server.closeAllConnections();
  }, 5000).unref();
}
let fatalExiting = false;
function fatalShutdown(mechanism: 'uncaughtException' | 'unhandledRejection', error: unknown) {
  if (fatalExiting) return;
  fatalExiting = true;
  closing = true;
  process.exitCode = 1;
  try {
    observability.captureError(error, {
      area: 'process',
      level: 'fatal',
      tags: { mechanism },
    });
  } catch {
    // Ignore secondary telemetry failures while tearing down a fatal process error.
  }
  if (server.listening) server.close();
  if (mounted?.listening) mounted.close();
  if (metrics?.server.listening) metrics.server.close();
  const hardExit = setTimeout(() => process.exit(1), 2500);
  hardExit.unref();
  void observability.shutdown(2000).finally(() => {
    clearTimeout(hardExit);
    process.exit(1);
  });
}

process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', reason => fatalShutdown('unhandledRejection', reason));
process.on('uncaughtException', error => fatalShutdown('uncaughtException', error));
