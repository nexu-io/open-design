export interface WorkflowAppsServiceConfig {
  readonly bindHost: string;
  readonly port: number;
  readonly metricsHost: string;
  readonly metricsPort: number;
  readonly databaseUrl?: string;
  readonly redisUrl?: string;
  readonly s3Endpoint?: string;
  readonly s3Region: string;
  readonly s3Bucket?: string;
  readonly s3AccessKeyId?: string;
  readonly s3SecretAccessKey?: string;
  readonly s3ForcePathStyle: boolean;
  readonly authMode: 'host' | 'dev';
  readonly hostInternalBaseUrl?: string;
  readonly hostSessionResolveToken?: string;
  readonly allowedOrigins: readonly string[];
  readonly modelGatewayMode: 'amr' | 'mock';
  readonly amrApiInternalUrl?: string;
  readonly amrLinkInternalUrl?: string;
  readonly amrInternalToken?: string;
  readonly defaultLlmModel: string;
  readonly webDistDir?: string;
  readonly inlineWorker: boolean;
  readonly concurrencyLimit: number;
  readonly workerPollIntervalMs: number;
  readonly workerIdleIntervalMs: number;
}

function parsePort(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) && n >= 0 && n <= 65535 ? n : fallback;
}

function parseOrigins(env: NodeJS.ProcessEnv): string[] {
  const raw = [env.APP_PUBLIC_ORIGIN, env.WORKFLOW_APPS_ALLOWED_ORIGINS]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(',');
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      out.push(new URL(trimmed).origin);
    } catch {
      // fail-open: ignore malformed origin entry in env list.
    }
  }
  return [...new Set(out)];
}

export function loadServiceConfig(env: NodeJS.ProcessEnv = process.env): WorkflowAppsServiceConfig {
  const authMode = env.AUTH_MODE === 'dev' ? 'dev' : 'host';
  const modelGatewayMode = env.MODEL_GATEWAY_MODE === 'mock' ? 'mock' : 'amr';
  return {
    bindHost: env.BIND_HOST?.trim() || '0.0.0.0',
    port: parsePort(env.PORT, 4173),
    metricsHost: env.METRICS_HOST?.trim() || '0.0.0.0',
    metricsPort: parsePort(env.METRICS_PORT, 9090),
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    redisUrl: env.REDIS_URL?.trim() || undefined,
    s3Endpoint: env.S3_ENDPOINT?.trim() || undefined,
    s3Region: env.S3_REGION?.trim() || 'us-east-1',
    s3Bucket: env.S3_BUCKET?.trim() || undefined,
    s3AccessKeyId: env.S3_ACCESS_KEY_ID?.trim() || undefined,
    s3SecretAccessKey: env.S3_SECRET_ACCESS_KEY?.trim() || undefined,
    s3ForcePathStyle: env.S3_FORCE_PATH_STYLE !== 'false',
    authMode,
    hostInternalBaseUrl: env.HOST_INTERNAL_BASE_URL?.trim() || env['OPENGAME_INTERNAL_BASE_URL']?.trim() || undefined,
    hostSessionResolveToken: env.HOST_SESSION_RESOLVE_TOKEN?.trim() || env['OPENGAME_SESSION_RESOLVE_TOKEN']?.trim() || undefined,
    allowedOrigins: parseOrigins(env),
    modelGatewayMode,
    amrApiInternalUrl: env.AMR_API_INTERNAL_URL?.trim() || undefined,
    amrLinkInternalUrl: env.AMR_LINK_INTERNAL_URL?.trim() || undefined,
    amrInternalToken: env.AMR_INTERNAL_TOKEN?.trim() || undefined,
    defaultLlmModel: env.WORKFLOW_APPS_LLM_MODEL?.trim() || 'gemini-3.8-flash',
    webDistDir: env.WORKFLOW_APPS_WEB_DIST_DIR?.trim() || undefined,
    inlineWorker: env.WORKFLOW_APPS_INLINE_WORKER === 'true' || env.WORKFLOW_APPS_INLINE_WORKER === '1',
    concurrencyLimit: Math.max(1, Math.min(20, Number.parseInt(env.WORKFLOW_APPS_CONCURRENCY_LIMIT ?? '3', 10) || 3)),
    workerPollIntervalMs: Math.max(500, Number.parseInt(env.WORKFLOW_APPS_POLL_MS ?? '1500', 10) || 1500),
    workerIdleIntervalMs: Math.max(1000, Number.parseInt(env.WORKFLOW_APPS_IDLE_MS ?? '3000', 10) || 3000),
  };
}
