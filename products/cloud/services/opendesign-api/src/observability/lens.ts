import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import * as promClient from 'prom-client';
import type { CaptureErrorContext, PrimitiveTagValue } from '@powerformer/lens';
import {
  createNodeLens,
  createPromClientAdapter,
  parseTraceparent,
  type NodeLensClient,
  type NodePropagatingFetchOptions,
  type PromClientLike,
  type StructuredLogEntry,
} from '@powerformer/lens/node';
import {
  readCloudAnalyticsConfig,
  type CloudAnalyticsConfigResponse,
  type CloudWebLensPublicConfig,
} from './analytics-config.js';
import {
  firstNonEmpty,
  isSensitiveKey,
  sanitizeSensitiveRecord,
  sanitizeSensitiveText,
  scrubCloudApiText,
} from './sanitize.js';
import { createCloudSentryReporter, type CloudSentryTransport } from './sentry.js';
import { createCloudTracertTracker } from './tracert.js';
import { createDesignBackendMetrics, type DesignBackendMetrics } from './metrics.js';

export { scrubCloudApiText, readCloudAnalyticsConfig };
export type { CloudAnalyticsConfigResponse, CloudWebLensPublicConfig, DesignBackendMetrics };

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version?: string };

const METRIC_PREFIX = 'opendesign_cloud_api';
const OTLP_IGNORE_PATHS = ['/api/health/live', '/api/health/ready', '/metrics'] as const;
const HEALTH_SILENT_PATHS = new Set<string>(OTLP_IGNORE_PATHS);
const W3C_TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;
const SENTRY_TRACE_RE = /^([0-9a-f]{32})-([0-9a-f]{16})(?:-([01]))?$/i;

export function promoteSentryDisabledTraceparent(
  traceparent: string | undefined,
  sentryTrace: string | undefined,
  baggage: string | undefined,
  otlpSampleRate: number,
  randomFn: () => number = Math.random,
): string | undefined {
  if (!traceparent || !sentryTrace) return undefined;
  const tpMatch = W3C_TRACEPARENT_RE.exec(traceparent.trim());
  const traceId = tpMatch?.[1];
  const spanId = tpMatch?.[2];
  const tpFlags = tpMatch?.[3];
  if (!traceId || !spanId || !tpFlags || tpFlags.toLowerCase() !== '00') return undefined;
  const stMatch = SENTRY_TRACE_RE.exec(sentryTrace.trim());
  const stTraceId = stMatch?.[1];
  const stSpanId = stMatch?.[2];
  if (
    !stTraceId ||
    !stSpanId ||
    stTraceId.toLowerCase() !== traceId.toLowerCase() ||
    stSpanId.toLowerCase() !== spanId.toLowerCase()
  ) {
    return undefined;
  }
  const sampledFlag = stMatch[3];
  const isDisabledBrowserTrace =
    sampledFlag === undefined ||
    (sampledFlag === '0' &&
      Boolean(
        baggage &&
          baggage.split(',').some((part) => {
            const [rawKey, rawVal] = part.split('=', 2);
            if (rawKey?.trim() !== 'sentry-sample_rate' || rawVal === undefined) return false;
            const rate = Number(rawVal.trim());
            return Number.isFinite(rate) && rate === 0;
          }),
      ));
  if (!isDisabledBrowserTrace) return undefined;
  if (!(Number.isFinite(otlpSampleRate) && otlpSampleRate > 0)) return undefined;
  if (otlpSampleRate < 1 && randomFn() >= otlpSampleRate) return undefined;
  return `00-${traceId.toLowerCase()}-${spanId.toLowerCase()}-01`;
}
const MIN_METRICS_TOKEN_BYTES = 16;
const ALLOWED_HTTP_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);

const STATIC_EXACT_ROUTES = new Set([
  '/api/health/live',
  '/api/health/ready',
  '/api/analytics/config',
  '/metrics',
  '/mcp',
  '/api/design/templates',
  '/api/design/design-systems',
  '/api/design/trash',
  '/api/workspace/active',
  '/api/workspace/context',
  '/api/workspace/directory',
  '/api/workspace/billing',
  '/api/workspace/billing/preflight',
  '/api/workspace/billing/request-concurrency',
  '/api/workspace/members',
  '/api/workspace/members/console',
  '/api/design/workspace/members/console',
  '/api/workspace/invite',
  '/api/workspace/invite/check',
  '/api/workspace/invite/resend',
  '/api/workspace/invite/revoke',
  '/api/workspace/invite/accept',
  '/api/integrations/vela/login',
  '/api/integrations/vela/login/cancel',
  '/api/integrations/vela/logout',
  '/api/integrations/vela/status',
  '/api/integrations/vela/wallet',
  '/auth/login',
  '/auth/callback',
  '/auth/logout',
  '/auth/session',
  '/auth/me',
]);

const SCOPE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const SAFE_ERROR_CODE_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;
const SYNTHETIC_HEADER_NAMES = ['x-od-synthetic', 'x-synthetic', 'x-is-synthetic', 'x-vision-synthetic'] as const;
const SYNTHETIC_COOKIE_NAMES = new Set(['od_synthetic', 'is_synthetic']);
const PROXY_FORWARD_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'forwarded', 'cf-connecting-ip'] as const;

const isTruthySyntheticFlag = (raw: string | undefined): boolean => ['1', 'true'].includes(raw?.trim().toLowerCase() ?? '');

const readSingleHeaderValue = (req: IncomingMessage, name: string): string | undefined => {
  const raw = req.headers[name];
  return Array.isArray(raw) ? raw.join(', ') : typeof raw === 'string' ? raw : undefined;
};

function isInternalSocketAddress(rawIp: string | undefined): boolean {
  if (!rawIp) return false;
  const ip = rawIp.trim().toLowerCase().replace(/^::ffff:/, '');
  if (ip === '::1' || ip.startsWith('127.') || ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  const second = ip.startsWith('172.') ? Number(ip.split('.')[1]) : NaN;
  return Number.isInteger(second) && second >= 16 && second <= 31;
}

/** True only when a synthetic marker is present AND trusted (token, non-prod, or direct non-proxied internal socket). */
export function isSyntheticRequest(req: IncomingMessage,
  options: { readonly syntheticToken?: string; readonly allowUntrustedMarkers?: boolean } = {}): boolean {
  const rawUrl = req.url ?? '';
  const q = rawUrl.indexOf('?');
  const h = q >= 0 ? rawUrl.indexOf('#', q + 1) : -1;
  const query = q >= 0 ? (h >= 0 ? rawUrl.slice(q + 1, h) : rawUrl.slice(q + 1)) : '';
  const hasMarker =
    Boolean(query && new URLSearchParams(query).getAll('is_synthetic').some(isTruthySyntheticFlag)) ||
    SYNTHETIC_HEADER_NAMES.some(name => isTruthySyntheticFlag(readSingleHeaderValue(req, name))) ||
    Boolean(readSingleHeaderValue(req, 'cookie')?.split(';').some(pair => {
      const eq = pair.indexOf('=');
      return eq > 0 && SYNTHETIC_COOKIE_NAMES.has(pair.slice(0, eq).trim()) && isTruthySyntheticFlag(pair.slice(eq + 1));
    }));
  if (!hasMarker) return false;
  const presented = readSingleHeaderValue(req, 'x-od-synthetic-token')?.trim() || readSingleHeaderValue(req, 'x-synthetic-token')?.trim();
  if (options.syntheticToken && presented && timingSafeTokenMatch(presented, options.syntheticToken)) return true;
  if (options.allowUntrustedMarkers) return true;
  return !PROXY_FORWARD_HEADERS.some(name => readSingleHeaderValue(req, name) !== undefined) && isInternalSocketAddress(req.socket?.remoteAddress);
}

function normalizeHttpStatus(status: number): string {
  return Number.isInteger(status) && status >= 100 && status <= 599 ? String(status) : 'unknown';
}

// Lens runs before mounted authentication. Discard ambiguous correlation data
// before it can be echoed, logged or propagated. Never change headersDistinct.
export function filterMountedTelemetry(req: IncomingMessage) {
  const trace = req.headersDistinct.traceparent;
  if (trace && (trace.length !== 1 || trace[0]?.length !== 55 || parseTraceparent(trace[0])?.version !== '00')) {
    delete req.headers.traceparent;
  }
  for (const name of ['x-request-id', 'x-tracert-session-id', 'x-tracert-anonymous-id']) {
    const values = req.headersDistinct[name];
    if (!values) continue;
    const value = values[0];
    const limit = name === 'x-request-id' ? 128 : 256;
    if (values.length !== 1 || !value || value.length > limit || !/^[A-Za-z0-9._:-]+$/.test(value)) {
      delete req.headers[name];
    }
  }
}

function normalizeHttpMethod(rawMethod: string | undefined): string {
  const upper = (rawMethod || 'GET').toUpperCase();
  return ALLOWED_HTTP_METHODS.has(upper) ? upper : 'OTHER';
}

/**
 * Normalizes dynamic request paths into a bounded, low-cardinality route template
 * for Prometheus labels, OTLP span names, and structured access logs.
 */
export function normalizeHttpRoute(rawPath: string): string {
  const path = (rawPath.split(/[?#]/, 1)[0] || '/').replace(/\/{2,}/g, '/');
  if (STATIC_EXACT_ROUTES.has(path)) return path;

  if (path.startsWith('/private/')) return '/private/:token';
  if (path === '/s' || path.startsWith('/s/')) return '/s/:slug';
  if (path === '/p' || path.startsWith('/p/')) return '/p/:slug';
  if (/^(?:\/cloud)?\/artifact\/[^/]+\/[^/]+\/?$/.test(path)) return '/artifact/:projectId/:slug';
  if (/^\/api\/design\/share-auth\/(start|callback|dev-callback|session|logout)$/.test(path)) return path;
  if (/^\/api\/design\/shares\/[^/]+\/meta$/.test(path)) return '/api/design/shares/:token/meta';
  if (/^\/api\/design\/shares\/[^/]+\/comments$/.test(path)) return '/api/design/shares/:token/comments';

  if (/^\/api\/design\/templates\/[^/]+\/preview$/.test(path)) {
    return '/api/design/templates/:templateId/preview';
  }
  if (/^\/api\/design\/design-systems\/[^/]+\/preview\/[^/]+$/.test(path)) {
    return '/api/design/design-systems/:designSystemId/preview/:page';
  }
  if (/^\/api\/design\/design-systems\/[^/]+$/.test(path)) {
    return '/api/design/design-systems/:designSystemId';
  }
  if (/^\/api\/design\/workspaces\/[^/]+\/projects$/.test(path)) {
    return '/api/design/workspaces/:workspaceId/projects';
  }

  const projectMatch = /^\/api\/design\/projects\/[^/]+(.*)$/.exec(path);
  if (projectMatch) {
    const rest = projectMatch[1] ?? '';
    if (!rest) return '/api/design/projects/:projectId';
    if (/^\/(visibility|fork|move|export|snapshot|state|agent-changes|preview-token|trash|restore|delete|versions|file|publication)$/.test(rest)) {
      return `/api/design/projects/:projectId${rest}`;
    }
    if (/^\/versions\/[^/]+\/restore$/.test(rest)) {
      return '/api/design/projects/:projectId/versions/:versionId/restore';
    }
    if (rest === '/comments') return '/api/design/projects/:projectId/comments';
    if (rest === '/comments/batch-status') return '/api/design/projects/:projectId/comments/batch-status';
    if (/^\/comments\/[^/]+\/preview$/.test(rest)) {
      return '/api/design/projects/:projectId/comments/:commentId/preview';
    }
    if (/^\/comments\/[^/]+$/.test(rest)) {
      return '/api/design/projects/:projectId/comments/:commentId';
    }
    if (rest === '/pilot/runs') return '/api/design/projects/:projectId/pilot/runs';
    if (/^\/pilot\/runs\/[^/]+\/cancel$/.test(rest)) {
      return '/api/design/projects/:projectId/pilot/runs/:runId/cancel';
    }
    if (/^\/pilot\/runs\/[^/]+$/.test(rest)) {
      return '/api/design/projects/:projectId/pilot/runs/:runId';
    }
    return '/api/design/projects/:projectId/:unmatched';
  }

  const archiveMatch = /^(\/api(?:\/design)?)\/workspaces\/[^/]+\/archives\/(.+)$/.exec(path);
  if (archiveMatch) {
    const prefix = archiveMatch[1]!;
    const sub = archiveMatch[2]!;
    if (sub === 'negotiate' || sub === 'finalize' || sub === 'tokens' || sub === 'tokens/revoke') {
      return `${prefix}/workspaces/:workspaceId/archives/${sub}`;
    }
    if (/^blobs\/[^/]+$/.test(sub)) return `${prefix}/workspaces/:workspaceId/archives/blobs/:sha256`;
    if (/^projects\/[^/]+$/.test(sub)) return `${prefix}/workspaces/:workspaceId/archives/projects/:projectId`;
    return `${prefix}/workspaces/:workspaceId/archives/:unmatched`;
  }

  if (/^\/api\/workspace\/members\/[^/]+\/role$/.test(path)) {
    return '/api/workspace/members/:memberId/role';
  }
  if (/^\/api\/workspace\/members\/[^/]+$/.test(path)) {
    return '/api/workspace/members/:memberId';
  }
  const INTERNAL_DESIGN_ACTIONS = new Set([
    'projects/list',
    'projects/get',
    'projects/create',
    'projects/save',
    'projects/delete',
    'projects/commit',
    'projects/files/snapshot',
    'projects/files/read',
    'projects/versions/add',
    'projects/versions/current',
    'projects/comments/review',
    'projects/comments/sync',
    'projects/share-source',
    'receipts/get',
    'receipts/put',
    'exports/save',
    'exports/read',
    'exports/latest',
    'exports/remove-project',
  ]);
  if (path.startsWith('/api/internal/design/')) {
    const action = path.slice('/api/internal/design/'.length);
    return INTERNAL_DESIGN_ACTIONS.has(action)
      ? `/api/internal/design/${action}`
      : '/api/internal/design/:unmatched';
  }
  if (path.startsWith('/api/workspaces/')) return '/api/workspaces/:workspaceId/:unmatched';
  if (path.startsWith('/auth/')) return '/auth/:unmatched';
  if (path.startsWith('/api/')) return '/api/:unmatched';
  return '/static';
}

export function resolveOtlpTracesEndpoint(env: NodeJS.ProcessEnv): string | undefined {
  const explicit = env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim();
  if (explicit) {
    try {
      const parsed = new URL(explicit);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
      return parsed.toString();
    } catch {
      return undefined;
    }
  }
  const base = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (!base) return undefined;
  try {
    const parsed = new URL(base);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    parsed.pathname = cleanPath.endsWith('/v1/traces') ? cleanPath : `${cleanPath}/v1/traces`;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function parseOtlpHeaders(raw: string | undefined): Record<string, string> | undefined {
  if (!raw?.trim()) return undefined;
  const headers: Record<string, string> = {};
  for (const pair of raw.split(',')) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (!key || !val) continue;
    try {
      headers[key] = decodeURIComponent(val);
    } catch {
      headers[key] = val;
    }
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

function parseSampleRate(env: NodeJS.ProcessEnv): number {
  const raw = firstNonEmpty(env.LENS_OTLP_SAMPLE_RATE, env.OTEL_TRACES_SAMPLER_ARG);
  if (!raw) return 1;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.min(1, Math.max(0, parsed)) : 1;
}

function timingSafeTokenMatch(actual: string, expected: string): boolean {
  const digestA = createHash('sha256').update(actual).digest();
  const digestB = createHash('sha256').update(expected).digest();
  return timingSafeEqual(digestA, digestB);
}

function extractMetricsToken(req: IncomingMessage): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]) return match[1].trim();
  }
  const direct = req.headers['x-metrics-token'];
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  return undefined;
}

function toSafeError(
  error: unknown,
  safeMessage?: string,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): Error {
  if (safeMessage) {
    const safe = new Error(safeMessage);
    safe.name = 'Error';
    delete safe.stack;
    return safe;
  }
  if (error instanceof Error) {
    const cloned = new Error(sanitizeSensitiveText(error.message || ''));
    cloned.name = sanitizeSensitiveText(error.name || 'Error');
    if (error.stack) {
      cloned.stack = sanitizeSensitiveText(error.stack);
    } else {
      delete cloned.stack;
    }
    if (depth < 4 && 'cause' in error && error.cause !== undefined) {
      seen.add(error);
      if (typeof error.cause !== 'object' || error.cause === null || !seen.has(error.cause)) {
        cloned.cause = toSafeError(error.cause, undefined, depth + 1, seen);
      }
    }
    return cloned;
  }
  let fallbackText: string;
  if (typeof error === 'string') {
    fallbackText = error;
  } else {
    try {
      fallbackText = String(error);
    } catch {
      fallbackText = '[unprintable error]';
    }
  }
  const fallback = new Error(sanitizeSensitiveText(fallbackText));
  fallback.name = 'UnknownError';
  delete fallback.stack;
  return fallback;
}

function sanitizeTags(
  raw: Record<string, PrimitiveTagValue> | undefined,
  errorCode: string | undefined,
): Record<string, PrimitiveTagValue> | undefined {
  if (!raw && !errorCode) return undefined;
  const out: Record<string, PrimitiveTagValue> = {};
  if (raw) {
    for (const [key, value] of Object.entries(raw)) {
      if (isSensitiveKey(key)) continue;
      out[key] = typeof value === 'string' ? sanitizeSensitiveText(value) : value;
    }
  }
  if (errorCode) {
    out.error_code = errorCode;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface SafeCaptureOptions {
  /** Replace raw error message/stack with a fixed non-sensitive summary (for auth/upstream boundaries). */
  readonly safeMessage?: string;
}

export interface CloudObservabilityOptions {
  /** Enable Node default process metrics (GC, heap, event loop). Default `false` to keep unit tests timer-free. */
  readonly collectDefaultMetrics?: boolean;
  /** Emit sanitized structured JSON access logs for completed HTTP requests. Default `true`. */
  readonly accessLogs?: boolean;
  /** Optional custom log sink (defaults to stdout JSON lines in `@powerformer/lens/node`). */
  readonly logSink?: (entry: StructuredLogEntry) => void;
  /** Optional custom fetch implementation for OTLP trace export tests. */
  readonly otlpFetch?: typeof fetch;
  /** Optional flush interval override for OTLP trace exporter. */
  readonly otlpFlushIntervalMs?: number;
  /** Optional custom fetch implementation for Tracert node ingestion tests. */
  readonly tracertFetch?: typeof fetch;
  /** Optional flush interval override for Tracert batch transport. */
  readonly tracertFlushIntervalMs?: number;
  /** Optional custom Sentry transport factory for unit/integration tests. */
  readonly sentryTransport?: CloudSentryTransport;
  /** Optional token override for inline `/metrics` auth (min 16 bytes). */
  readonly metricsToken?: string;
}

export interface CloudObservability {
  readonly lens: NodeLensClient;
  readonly registry: promClient.Registry;
  readonly metrics: DesignBackendMetrics;
  readonly tracertEnabled: boolean;
  readonly sentryEnabled: boolean;
  createFetch(options?: NodePropagatingFetchOptions): typeof fetch;
  captureError(error: unknown, context?: CaptureErrorContext, options?: SafeCaptureOptions): void;
  getAnalyticsConfig(): CloudAnalyticsConfigResponse;
  renderMetrics(): Promise<{ contentType: string; body: string }>;
  canServeInlineMetrics(req: IncomingMessage): boolean;
  instrument(req: IncomingMessage, res: ServerResponse, run: () => Promise<unknown> | unknown): void;
  createMetricsServer(env?: NodeJS.ProcessEnv): { server: Server; host: string; port: number } | undefined;
  flush(timeoutMs?: number): Promise<{ ok: boolean }>;
  shutdown(timeoutMs?: number): Promise<{ ok: boolean }>;
}

export function createCloudObservability(
  env: NodeJS.ProcessEnv = process.env,
  options: CloudObservabilityOptions = {},
): CloudObservability {
  const registry = new promClient.Registry();
  const syntheticContext = new AsyncLocalStorage<boolean>();
  const metrics = createDesignBackendMetrics(registry, {
    isSynthetic: () => syntheticContext.getStore() === true,
  });
  if (options.collectDefaultMetrics) {
    promClient.collectDefaultMetrics({ register: registry, prefix: `${METRIC_PREFIX}_` });
  }

  const app = firstNonEmpty(env.LENS_APP_NAME) ?? 'open-design-cloud-api';
  const product = firstNonEmpty(env.APP_PRODUCT)?.toLowerCase() ?? 'opendesign';
  const environment = firstNonEmpty(env.LENS_ENVIRONMENT, env.NODE_ENV) ?? 'production';
  const release = firstNonEmpty(env.LENS_RELEASE, env.APP_VERSION) ?? pkg.version;
  const rawScopeId = firstNonEmpty(env.LENS_SCOPE_ID, env.TRACERT_SCOPE_ID);
  const scopeId = rawScopeId && SCOPE_ID_PATTERN.test(rawScopeId) ? rawScopeId : undefined;
  const scopeIdInvalid = Boolean(rawScopeId && !scopeId);
  const tracesEndpoint = resolveOtlpTracesEndpoint(env);
  const otlpHeaders = parseOtlpHeaders(env.OTEL_EXPORTER_OTLP_HEADERS);
  const sampleRate = parseSampleRate(env);
  const accessLogs = options.accessLogs ?? env.LENS_ACCESS_LOG !== 'false';
  const rawMetricsToken = firstNonEmpty(options.metricsToken, env.METRICS_TOKEN);
  const metricsTokenTooShort = Boolean(rawMetricsToken && Buffer.byteLength(rawMetricsToken) < MIN_METRICS_TOKEN_BYTES);
  const metricsToken = rawMetricsToken && !metricsTokenTooShort ? rawMetricsToken : undefined;
  const rawSyntheticToken = firstNonEmpty(env.SYNTHETIC_PROBE_TOKEN);
  const syntheticToken = rawSyntheticToken && Buffer.byteLength(rawSyntheticToken) >= MIN_METRICS_TOKEN_BYTES ? rawSyntheticToken : undefined;

  const configWarnings: string[] = [];
  if (scopeIdInvalid) {
    configWarnings.push('invalid_scope_id');
  }
  const analyticsConfig = readCloudAnalyticsConfig(env, {
    ...(release && { release }),
    onConfigWarning: reason => configWarnings.push(reason),
  });
  let lensRef: NodeLensClient | undefined;
  const tracertHandle = createCloudTracertTracker(env, {
    environment,
    ...(release && { release }),
    ...(scopeId && { scopeId }),
    ...(scopeIdInvalid && { scopeIdInvalid: true }),
    ...(options.tracertFetch && { fetchImpl: options.tracertFetch }),
    ...(options.tracertFlushIntervalMs !== undefined && { flushIntervalMs: options.tracertFlushIntervalMs }),
    onConfigWarning: reason => configWarnings.push(reason),
    onEventDropped: reason => lensRef?.log('warn', 'tracert_event_dropped', { reason }),
  });
  const sentryReporter = createCloudSentryReporter(env, {
    app,
    environment,
    ...(release && { release }),
    ...(scopeId && { scopeId }),
    ...(options.sentryTransport && { transport: options.sentryTransport }),
    onConfigWarning: reason => configWarnings.push(reason),
  });

  const lens = createNodeLens({
    app,
    environment,
    ...(release && { release }),
    ...(scopeId && { scopeId }),
    ...(tracertHandle && { tracker: tracertHandle.tracker }),
    prometheus: createPromClientAdapter(promClient as unknown as PromClientLike, {
      register: registry,
      prefix: METRIC_PREFIX,
    }),
    ...(tracesEndpoint && {
      otlp: {
        tracesEndpoint,
        ...(otlpHeaders && { headers: otlpHeaders }),
        sampleRate,
        ignorePaths: [...OTLP_IGNORE_PATHS],
        ...(options.otlpFlushIntervalMs !== undefined && { flushIntervalMs: options.otlpFlushIntervalMs }),
        ...(options.otlpFetch && { fetchImpl: options.otlpFetch }),
        onError(error) {
          lensRef?.log('warn', 'otlp_export_failed', {
            reason: sanitizeSensitiveText(error instanceof Error ? error.message : 'export_error'),
          });
        },
      },
    }),
    ...(sentryReporter && {
      onShutdown: async timeoutMs => {
        const closed = await sentryReporter.close(timeoutMs);
        if (!closed) {
          throw new Error('sentry_shutdown_timeout');
        }
      },
    }),
    ...(options.logSink && { logSink: options.logSink }),
  });
  lensRef = lens;

  if (metricsTokenTooShort) {
    lens.log('warn', 'metrics_token_too_short', { min_bytes: MIN_METRICS_TOKEN_BYTES });
  }
  for (const reason of configWarnings) {
    lens.log('warn', 'observability_config_warning', { reason });
  }

  const middleware = lens.httpMiddleware();
  let shutdownPromise: Promise<{ ok: boolean }> | undefined;

  function captureError(error: unknown, context?: CaptureErrorContext, captureOptions?: SafeCaptureOptions): void {
    const safeError = toSafeError(error, captureOptions?.safeMessage);
    const rawCode =
      error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
        ? error.code.trim()
        : undefined;
    const errorCode =
      rawCode && SAFE_ERROR_CODE_PATTERN.test(rawCode) && sanitizeSensitiveText(rawCode) === rawCode
        ? rawCode
        : undefined;
    const safeTags = sanitizeTags(context?.tags, errorCode);
    const safeExtra = context?.extra ? sanitizeSensitiveRecord(context.extra) : undefined;
    const mergedContext: CaptureErrorContext | undefined =
      context || safeTags || safeExtra
        ? {
            ...(context?.level && { level: context.level }),
            ...(context?.area && { area: sanitizeSensitiveText(context.area) }),
            ...(context?.feature && { feature: sanitizeSensitiveText(context.feature) }),
            ...(safeTags && { tags: safeTags }),
            ...(safeExtra && { extra: safeExtra }),
          }
        : undefined;
    lens.captureError(safeError, mergedContext);
    if (sentryReporter) {
      const snapshot = lens.getContext();
      if (snapshot.consent !== 'denied') {
        sentryReporter.captureException({
          error: safeError,
          ...(mergedContext?.level && { level: mergedContext.level }),
          ...(mergedContext?.area && { area: mergedContext.area }),
          ...(mergedContext?.feature && { feature: mergedContext.feature }),
          ...(safeTags && { tags: safeTags }),
          ...(safeExtra && { extra: safeExtra }),
          snapshot,
        });
      }
    }
  }

  async function renderMetrics() {
    return {
      contentType: registry.contentType,
      body: await registry.metrics(),
    };
  }

  function canServeInlineMetrics(req: IncomingMessage): boolean {
    if (!metricsToken) return false;
    const candidate = extractMetricsToken(req);
    return candidate !== undefined && timingSafeTokenMatch(candidate, metricsToken);
  }

  function instrument(req: IncomingMessage, res: ServerResponse, run: () => Promise<unknown> | unknown): void {
    const method = normalizeHttpMethod(req.method);
    const route = normalizeHttpRoute(req.url ?? '/');
    const synthetic = isSyntheticRequest(req, {
      ...(syntheticToken ? { syntheticToken } : {}), allowUntrustedMarkers: /^(development|dev|test|local)$/i.test(environment),
    });
    // Pass normalized route to Lens httpMiddleware so OTLP span names/paths stay low-cardinality
    // and never expose bearer capability paths such as `/private/<JWE>`.
    // Re-sample browser `traceparent: ...-00` emitted when Sentry performance is disabled so
    // backend Tempo OTLP traces stay active with the same browser trace_id.
    const promotedTraceparent = promoteSentryDisabledTraceparent(
      typeof req.headers.traceparent === 'string' ? req.headers.traceparent : undefined,
      typeof req.headers['sentry-trace'] === 'string' ? req.headers['sentry-trace'] : undefined,
      typeof req.headers.baggage === 'string' ? req.headers.baggage : undefined,
      sampleRate,
    );
    const sanitizedReq = {
      headers: promotedTraceparent ? { ...req.headers, traceparent: promotedTraceparent } : req.headers,
      method,
      url: route,
    } as IncomingMessage;

    middleware(sanitizedReq, res, () => {
      const startedNs = process.hrtime.bigint();
      let recorded = false;

      // Run before Lens's own `close` listener so pre-header client disconnects
      // record HTTP 499 (not default statusCode 200) on the exported OTLP SERVER span.
      res.prependOnceListener('close', () => {
        if (!res.writableFinished && !res.headersSent) {
          res.statusCode = 499;
        }
      });

      // Bind to the active AsyncLocalStorage store so trace_id/span_id/request_id remain
      // intact even when `finish` or `close` fires from an async libuv socket callback.
      const recordCompletion = AsyncLocalStorage.bind(() => {
        if (recorded) return;
        recorded = true;
        try {
          const durationSec = Number(process.hrtime.bigint() - startedNs) / 1e9;
          const aborted = !res.writableFinished;
          const status = aborted && !res.headersSent
            ? 499
            : (typeof res.statusCode === 'number' ? res.statusCode : 500);
          // Emit exact bounded HTTP status (not folded status_class) so 501/402 are separable
          // while keeping HTTP histogram labels strictly bounded to method/route/status.
          const tags = { method, route, status: normalizeHttpStatus(status) };

          if (route !== '/metrics' && !synthetic) {
            lens.recordMetric('http_requests_total', 1, { unit: 'count', tags });
            lens.recordMetric('http_request_duration_seconds', durationSec, { unit: 's', tags });
            if (status >= 500 && status !== 501) {
              lens.recordMetric('http_server_errors_total', 1, { unit: 'count', tags });
            }
          }

          if (accessLogs && !(HEALTH_SILENT_PATHS.has(route) && status < 400 && !aborted)) {
            const level = status >= 500 ? 'error' : (status >= 400 || aborted) ? 'warn' : 'info';
            lens.log(level, 'http_request', {
              product,
              method,
              route,
              status,
              duration_ms: Math.round(durationSec * 1000 * 100) / 100,
              ...(aborted && { aborted: true }),
              ...(synthetic && { is_synthetic: true }),
            });
          }
        } catch {
          // Never allow telemetry bookkeeping to raise an uncaughtException from socket callbacks.
        }
      });

      res.once('finish', recordCompletion);
      res.once('close', recordCompletion);

      syntheticContext.run(synthetic, () => Promise.resolve().then(run)).catch(error => {
        captureError(error, { area: 'http', tags: { method, route } });
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'INTERNAL_ERROR' }));
        } else if (!res.writableEnded) {
          res.destroy();
        }
      });
    });
  }

  function createMetricsServer(serverEnv: NodeJS.ProcessEnv = env) {
    const rawPort = serverEnv.METRICS_PORT?.trim();
    if (!rawPort) return undefined;
    const port = Number(rawPort);
    const host = serverEnv.METRICS_HOST?.trim() || '127.0.0.1';
    const mainPort = Number(serverEnv.PORT ?? 4173);
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || port === mainPort) {
      throw new Error('Invalid METRICS_HOST or METRICS_PORT');
    }

    const server = createServer(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const path = req.url?.split(/[?#]/, 1)[0] ?? '';
      if (path !== '/metrics') {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'NOT_FOUND' }));
        return;
      }
      if (req.method !== 'GET') {
        res.statusCode = 405;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'METHOD_NOT_ALLOWED' }));
        return;
      }
      try {
        const rendered = await renderMetrics();
        res.statusCode = 200;
        res.setHeader('Content-Type', rendered.contentType);
        res.end(rendered.body);
      } catch (error) {
        captureError(error, { area: 'metrics' });
        if (!res.headersSent) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: 'METRICS_UNAVAILABLE' }));
        }
      }
    });

    return { server, host, port };
  }

  const guardedLens: NodeLensClient = {
    ...lens,
    identify(userId, traits) {
      lens.identify(userId, traits ? sanitizeSensitiveRecord(traits) : traits);
    },
    track(event, properties, trackOptions) {
      lens.track(event, properties ? sanitizeSensitiveRecord(properties) : properties, trackOptions);
    },
    captureError(error, context) {
      captureError(error, context);
    },
    log(level, message, fields) {
      lens.log(level, sanitizeSensitiveText(message), fields ? sanitizeSensitiveRecord(fields) : fields);
    },
    shutdown(timeoutMs) {
      return shutdown(timeoutMs);
    },
  };

  async function shutdown(timeoutMs = 5000): Promise<{ ok: boolean }> {
    if (!shutdownPromise) {
      shutdownPromise = lens.shutdown(timeoutMs);
      return shutdownPromise;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        shutdownPromise,
        new Promise<{ ok: boolean }>(resolve => {
          timer = setTimeout(() => resolve({ ok: false }), Math.max(0, timeoutMs));
          timer.unref();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  return {
    lens: guardedLens,
    registry,
    metrics,
    tracertEnabled: Boolean(tracertHandle),
    sentryEnabled: Boolean(sentryReporter),
    createFetch(fetchOptions) {
      return lens.createFetch(fetchOptions);
    },
    captureError,
    getAnalyticsConfig() {
      return analyticsConfig;
    },
    renderMetrics,
    canServeInlineMetrics,
    instrument,
    createMetricsServer,
    async flush(timeoutMs = 2000) {
      const [lensResult, sentryOk] = await Promise.all([
        lens.flush({ timeoutMs }),
        sentryReporter ? sentryReporter.flush(timeoutMs) : Promise.resolve(true),
      ]);
      return { ok: lensResult.ok && sentryOk };
    },
    shutdown,
  };
}
