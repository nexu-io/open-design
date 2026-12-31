import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

export interface WorkflowAppsMetrics {
  readonly registry: Registry;
  readonly httpRequestsTotal: Counter<'method' | 'route' | 'status'>;
  readonly httpDurationSeconds: Histogram<'method' | 'route'>;
  readonly runsSubmittedTotal: Counter<'slug' | 'mode'>;
  readonly runsCompletedTotal: Counter<'slug' | 'status'>;
  readonly subtitleBurnTotal: Counter<'outcome'>;
}

export function createWorkflowAppsMetrics(): WorkflowAppsMetrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry, prefix: 'workflow_apps_' });

  const httpRequestsTotal = new Counter({
    name: 'workflow_apps_http_requests_total',
    help: 'Total HTTP requests served by workflow-apps-api',
    labelNames: ['method', 'route', 'status'],
    registers: [registry],
  });

  const httpDurationSeconds = new Histogram({
    name: 'workflow_apps_http_duration_seconds',
    help: 'HTTP request latency in seconds',
    labelNames: ['method', 'route'],
    buckets: [0.01, 0.05, 0.2, 0.5, 1, 3, 10],
    registers: [registry],
  });

  const runsSubmittedTotal = new Counter({
    name: 'workflow_apps_runs_submitted_total',
    help: 'Total workflow app runs submitted',
    labelNames: ['slug', 'mode'],
    registers: [registry],
  });

  const runsCompletedTotal = new Counter({
    name: 'workflow_apps_runs_completed_total',
    help: 'Total workflow app runs reaching terminal state',
    labelNames: ['slug', 'status'],
    registers: [registry],
  });

  const subtitleBurnTotal = new Counter({
    name: 'workflow_apps_subtitle_burn_total',
    help: 'Outcome counts for FFmpeg subtitle burn-in',
    labelNames: ['outcome'],
    registers: [registry],
  });

  return {
    registry,
    httpRequestsTotal,
    httpDurationSeconds,
    runsSubmittedTotal,
    runsCompletedTotal,
    subtitleBurnTotal,
  };
}
