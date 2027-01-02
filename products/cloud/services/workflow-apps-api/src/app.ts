import { Hono } from 'hono';
import type { CloudAmrClient, CloudSessionResolver } from '@open-design/cloud-amr-kit';
import type { WorkflowAppsStore } from './db/store.ts';
import type { ReadinessProbes } from './health.ts';
import type { WorkflowAppsMetrics } from './metrics.ts';
import { mountWorkflowAppsRoutes, type AppsEnv } from './routes/apps.ts';
import type { WorkflowObjectStorage } from './storage/s3.ts';
import type { WorkflowAppsTrackingSink } from './tracking.ts';
import { mountSelfHostedUi } from './ui-host.ts';

export interface WorkflowAppsAppDeps {
  readonly store: WorkflowAppsStore;
  readonly storage: WorkflowObjectStorage;
  readonly amr: CloudAmrClient;
  readonly sessionResolver: CloudSessionResolver;
  readonly allowedOrigins: readonly string[];
  readonly concurrencyLimit: number;
  readonly readiness: ReadinessProbes;
  readonly metrics?: WorkflowAppsMetrics;
  readonly trackingSink?: WorkflowAppsTrackingSink;
  readonly webDistDir?: string;
  readonly onRunCancelled?: (workspaceId: string, runId: string) => void;
}

export function createWorkflowAppsHttpApp(deps: WorkflowAppsAppDeps): {
  readonly app: Hono<AppsEnv>;
  readonly uiMounted: boolean;
} {
  const app = new Hono<AppsEnv>();

  if (deps.metrics) {
    const metrics = deps.metrics;
    app.use('*', async (c, next) => {
      const start = performance.now();
      await next();
      const durationSec = (performance.now() - start) / 1000;
      const route = c.req.path.startsWith('/api/workflow-apps')
        ? '/api/workflow-apps'
        : c.req.path.startsWith('/workflow-apps-ui')
          ? '/workflow-apps-ui'
          : c.req.path;
      metrics.httpRequestsTotal.inc({ method: c.req.method, route, status: String(c.res.status) });
      metrics.httpDurationSeconds.observe({ method: c.req.method, route }, durationSec);
    });
  }

  app.get('/api/health/live', (c) => c.json({ ok: true, status: 'live', service: 'workflow-apps-api' }));

  app.get('/api/health/ready', async (c) => {
    const status = await deps.readiness.checkReady();
    return c.json(
      { ok: status.ok, status: status.ok ? 'ready' : 'degraded', service: 'workflow-apps-api', checks: status.checks },
      status.ok ? 200 : 503,
    );
  });

  mountWorkflowAppsRoutes(app, {
    store: deps.store,
    storage: deps.storage,
    amr: deps.amr,
    sessionResolver: deps.sessionResolver,
    allowedOrigins: deps.allowedOrigins,
    concurrencyLimit: deps.concurrencyLimit,
    metrics: deps.metrics,
    trackingSink: deps.trackingSink,
    onRunCancelled: deps.onRunCancelled,
  });

  const ui = mountSelfHostedUi(app as unknown as Hono, deps.webDistDir);

  app.notFound((c) => c.json({ code: 'NOT_FOUND', error: `Route not found: ${c.req.path}` }, 404));

  return { app, uiMounted: ui.enabled };
}
