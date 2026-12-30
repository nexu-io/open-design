import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { Context, MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import {
  createNodeLens,
  parseTraceparent,
  type HonoContextLike,
  type LensSerializedContext,
  type NodeCarrierOptions,
  type NodeLensClient,
  type NodeOtlpTracesConfig,
  type NodePropagatingFetchOptions,
  type StructuredLogEntry,
} from '@powerformer/lens/node';
import * as prometheus from 'prom-client';
import type { ZodError } from 'zod';
import { OPENTV_INTERNAL_PREFIX, OPENTV_PREVIEW_PREFIX } from '../../../../packages/opentv-contracts/index.ts';
import { isContentPolicyCode } from '../../../../packages/opentv-shared/content-policy.ts';
import { mediaSubmissionFailure } from '../../../../tracking/v2/media-failure.ts';
import { cloudPrefix } from '../../../../packages/opentv-shared/cloud-contracts.ts';
import { setActiveTraceContextProvider, type ExternalTraceContext } from '../providers/amr-request.ts';

export { isContentPolicyCode };

export type OpenTvServiceRole = 'api' | 'worker-gen' | 'worker-media';
export type OpenTvSurface = 'cloud' | 'desktop';
export type OpenTvCallerSource = 'external_mcp' | 'internal_pilot' | 'web' | 'other';
export type OpenTvMcpCallerSource = 'external_mcp' | 'internal_pilot';
export type OpenTvModality = 'video' | 'image' | 'audio' | 'text' | 'catalog' | 'estimate' | 'other';
export type OpenTvFailureCode =
  | 'none' | 'invalid_input' | 'content_policy' | 'unauthorized' | 'forbidden' | 'insufficient_balance'
  | 'quote_required' | 'not_found' | 'conflict' | 'concurrency_limit_exceeded' | 'rate_limited' | 'timeout'
  | 'request_state_unknown' | 'server_busy' | 'upstream_error' | 'service_unavailable' | 'other';

export interface MultimodalFailureLogParams {
  readonly event?: string;
  readonly callerSource?: OpenTvCallerSource;
  readonly modality: OpenTvModality | string;
  readonly failureCode: OpenTvFailureCode;
  readonly upstreamErrorCode?: string | null;
  readonly httpStatus?: number;
  readonly jobId?: string | null;
  readonly attempt?: number;
  readonly workspaceId?: string | null;
  readonly phase?: 'submit' | 'poll';
  readonly action?: 'requeue' | 'fail';
  readonly retryDelayMs?: number;
}

export interface OpenTvTraceCarrier extends LensSerializedContext {
  readonly is_synthetic?: boolean;
  readonly caller_source?: OpenTvCallerSource;
}

const STANDARD_HTTP_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const ALLOWED_CALLER_SOURCES = new Set<string>(['external_mcp', 'internal_pilot', 'web', 'other']);
const ALLOWED_MODALITIES = new Set<string>(['video', 'image', 'audio', 'text', 'catalog', 'estimate', 'other']);
const ALLOWED_FAILURE_CODES = new Set<string>([
  'none', 'invalid_input', 'content_policy', 'unauthorized', 'forbidden', 'insufficient_balance',
  'quote_required', 'not_found', 'conflict', 'concurrency_limit_exceeded', 'rate_limited', 'timeout',
  'request_state_unknown', 'server_busy', 'upstream_error', 'service_unavailable', 'other',
]);
const CONCURRENCY_LIMIT_CODES = new Set<string>([
  'concurrency_limit_exceeded',
  'media_concurrency_limit_exceeded',
  'model_concurrency_limit_exceeded',
  'video_concurrency_limit_exceeded',
  'image_concurrency_limit_exceeded',
  'audio_concurrency_limit_exceeded',
  'quota_concurrency_limit',
]);
const WARN_MULTIMODAL_FAILURE_CODES = new Set<OpenTvFailureCode>([
  'concurrency_limit_exceeded',
  'content_policy',
  'insufficient_balance',
  'quote_required',
  'invalid_input',
  'forbidden',
  'not_found',
  'conflict',
]);
const SAFE_UPSTREAM_ERROR_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
const CLOUD_SEGMENTS = new Set([
  'projects', 'assets', 'generation', 'materials', 'adapt', 'remake',
  '3d', 'quotes', 'interactive', 'pilot', 'models', 'features', 'account',
]);
const OTLP_IGNORE_PATHS = [
  '/metrics', '/api/health/live', '/api/health/ready',
  `${cloudPrefix}/health/live`, `${cloudPrefix}/health/ready`,
  `${OPENTV_INTERNAL_PREFIX}/health`,
] as const;
const HEALTH_SILENT_ROUTES = new Set<string>(OTLP_IGNORE_PATHS);
const DEFAULT_OTLP_ERROR_LOG_INTERVAL_MS = 60_000;
const SAFE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_REQ_ID_RE = /^req_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_HEX32_RE = /^[0-9a-f]{32}$/i;
const SAFE_USER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SECRET_ID_PREFIX_RE = /^(?:sk-|om_pat_|om_pl_|om_pt_|sntry[su]_|ph[cx]_|gh[pousr]_|github_pat_|AKIA|eyJ)/i;
const RAW_BASE64URL_PAT_RE = /^[A-Za-z0-9_-]{43}$/;

interface ActiveExecutionContext {
  readonly synthetic: boolean;
  readonly getCallerSource: () => OpenTvCallerSource | undefined;
  readonly exportCarrier: () => OpenTvTraceCarrier;
  readonly traceContext: () => ExternalTraceContext | undefined;
}

const activeExecutionStorage = new AsyncLocalStorage<ActiveExecutionContext>();

export function getActiveTraceCarrier(): OpenTvTraceCarrier | undefined {
  const carrier = activeExecutionStorage.getStore()?.exportCarrier();
  return carrier && Object.keys(carrier).length > 0 ? carrier : undefined;
}

export interface MetricsOptions {
  readonly role?: OpenTvServiceRole;
  readonly listen?: boolean;
  readonly collectDefaultMetrics?: boolean;
  readonly accessLogs?: boolean;
  readonly logSink?: (entry: StructuredLogEntry) => void;
  readonly otlpOverrides?: Partial<NodeOtlpTracesConfig>;
}

export function normalizeSurface(raw?: string): OpenTvSurface {
  return raw?.trim().toLowerCase() === 'desktop' ? 'desktop' : 'cloud';
}

export function normalizeHttpMethod(method: string): string {
  const upper = method.trim().toUpperCase();
  return STANDARD_HTTP_METHODS.has(upper) ? upper : 'OTHER';
}

export function normalizeHttpStatus(status: number): string {
  return Number.isInteger(status) && status >= 100 && status <= 599 ? String(status) : 'unknown';
}

export function sanitizeCorrelationId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (SAFE_UUID_RE.test(trimmed) || SAFE_REQ_ID_RE.test(trimmed) || SAFE_HEX32_RE.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

function sanitizeUserId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!SAFE_USER_ID_RE.test(trimmed)) return undefined;
  if (SECRET_ID_PREFIX_RE.test(trimmed)) return undefined;
  if (RAW_BASE64URL_PAT_RE.test(trimmed) && !SAFE_UUID_RE.test(trimmed) && !SAFE_HEX32_RE.test(trimmed)) {
    return undefined;
  }
  return trimmed;
}

export function sanitizeTraceCarrier(
  raw: LensSerializedContext | Record<string, unknown> | null | undefined,
): OpenTvTraceCarrier {
  if (!raw || typeof raw !== 'object') return {};
  const record = raw as Record<string, unknown>;
  const tp = typeof record.traceparent === 'string' && parseTraceparent(record.traceparent)
    ? record.traceparent.trim().toLowerCase()
    : undefined;
  const requestId = sanitizeCorrelationId(record.request_id);
  const sessionId = sanitizeCorrelationId(record.session_id);
  const anonymousId = sanitizeCorrelationId(record.anonymous_id);
  const userId = sanitizeUserId(record.user_id);
  const isSynthetic = record.is_synthetic === true;
  const callerSource =
    typeof record.caller_source === 'string' && ALLOWED_CALLER_SOURCES.has(record.caller_source)
      ? (record.caller_source as OpenTvCallerSource)
      : undefined;
  return {
    ...(tp ? { traceparent: tp } : {}),
    ...(requestId ? { request_id: requestId } : {}),
    ...(sessionId ? { session_id: sessionId } : {}),
    ...(anonymousId ? { anonymous_id: anonymousId } : {}),
    ...(userId ? { user_id: userId } : {}),
    ...(isSynthetic ? { is_synthetic: true } : {}),
    ...(callerSource ? { caller_source: callerSource } : {}),
  };
}

export function extractErrorCodeFromJson(body: unknown): string | undefined {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const record = body as Record<string, unknown>;
  const nested =
    record.error && typeof record.error === 'object' && !Array.isArray(record.error)
      ? (record.error as Record<string, unknown>)
      : undefined;
  for (const candidate of [nested?.code, record.code, record.error_code, record.error]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  return undefined;
}

const PARTIAL_ERROR_CODE_RE =
  /"(?:code|error_code)"\s*:\s*"([^"\\]{1,128})"|"error"\s*:\s*"([^"\\]{1,128})"/;

/**
 * Best-effort error-code extraction from a bounded, possibly truncated JSON prefix.
 * Large non-2xx bodies are sniffed up to a byte cap, so `JSON.parse` may fail on the truncation;
 * this still recovers the leading structured code without reading or forwarding the whole body.
 */
export function extractErrorCodeFromPartialJson(text: string): string | undefined {
  const match = PARTIAL_ERROR_CODE_RE.exec(text);
  const candidate = (match?.[1] ?? match?.[2])?.trim();
  return candidate ? candidate : undefined;
}

export function isConcurrencyLimitCode(raw?: string | null): boolean {
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return CONCURRENCY_LIMIT_CODES.has(normalized);
}

export function sanitizeUpstreamErrorCode(raw?: string | null): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || SECRET_ID_PREFIX_RE.test(trimmed)) return undefined;
  if (!SAFE_UPSTREAM_ERROR_CODE_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function normalizeFailureCode(raw?: string | null): OpenTvFailureCode {
  if (!raw) return 'other';
  const normalized = raw.trim().toLowerCase();
  const submission = mediaSubmissionFailure(normalized);
  if (submission) return submission.failureCode;
  if (ALLOWED_FAILURE_CODES.has(normalized)) return normalized as OpenTvFailureCode;
  if (isContentPolicyCode(normalized)) return 'content_policy';
  if (isConcurrencyLimitCode(normalized)) return 'concurrency_limit_exceeded';
  if (normalized.includes('timeout')) return 'timeout';
  if (normalized.includes('upstream')) return 'upstream_error';
  if (normalized.includes('invalid') || normalized.includes('bad_request')) return 'invalid_input';
  if (normalized.includes('quote')) return 'quote_required';
  if (normalized.includes('balance')) return 'insufficient_balance';
  if (normalized.includes('unauth')) return 'unauthorized';
  if (normalized.includes('forbid') || normalized.includes('revoked') || normalized.includes('denied')) return 'forbidden';
  if (normalized.includes('not_found')) return 'not_found';
  if (normalized.includes('conflict') || normalized.includes('duplicate') || normalized.includes('stale')) return 'conflict';
  if (normalized.includes('rate') || normalized.includes('limit')) return 'rate_limited';
  if (normalized.includes('unavailable')) return 'service_unavailable';
  return 'other';
}

export function mapStatusToFailureCode(status: number, rawCode?: string): OpenTvFailureCode {
  if (status < 400) return 'none';
  const submission = mediaSubmissionFailure(rawCode);
  if (submission) return submission.failureCode;
  if (status === 400 || status === 422) {
    return isContentPolicyCode(rawCode) ? 'content_policy' : 'invalid_input';
  }
  if (status === 415) return 'invalid_input';
  if (status === 401) return 'unauthorized';
  if (status === 402) {
    const lowered = rawCode?.trim().toLowerCase() ?? '';
    if (lowered === 'quote_required' || lowered.includes('quote')) return 'quote_required';
    return 'insufficient_balance';
  }
  if (status === 403) {
    return isContentPolicyCode(rawCode) ? 'content_policy' : 'forbidden';
  }
  if (status === 423) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 409) return 'conflict';
  if (status === 429) {
    return isConcurrencyLimitCode(rawCode) ? 'concurrency_limit_exceeded' : 'rate_limited';
  }
  if (status === 502) return 'upstream_error';
  if (status >= 500) {
    const lowered = rawCode?.trim().toLowerCase() ?? '';
    if (lowered.includes('timeout')) return 'timeout';
    if (lowered.includes('upstream')) return 'upstream_error';
    return 'service_unavailable';
  }
  const lowered = rawCode?.trim().toLowerCase();
  if (lowered && ALLOWED_FAILURE_CODES.has(lowered)) return lowered as OpenTvFailureCode;
  return 'other';
}

function isWildcardPattern(pattern: string): boolean {
  return !pattern || pattern === '*' || pattern === '/*' ||
    pattern === `${cloudPrefix}/*` || pattern === `${OPENTV_INTERNAL_PREFIX}/*` || pattern === '/api/*';
}

/**
 * Resolves a bounded, low-cardinality route template for Prometheus labels and Loki metadata.
 * Never emits dynamic IDs, tokens, or arbitrary paths into Prometheus.
 */
export function normalizeHttpRoute(matchedPattern: string | undefined, requestPathname: string, status: number): string {
  const raw = (matchedPattern ?? '').trim().replace(/\/{2,}/g, '/');
  if (!isWildcardPattern(raw)) {
    return raw.length > 1 && raw.endsWith('/') ? raw.slice(0, -1) : raw;
  }
  const pathname = (requestPathname.split(/[?#]/, 1)[0] || '/').replace(/\/{2,}/g, '/');
  if (HEALTH_SILENT_ROUTES.has(pathname)) return pathname;
  if (pathname === `${cloudPrefix}/mcp`) return `${cloudPrefix}/mcp`;
  if (pathname.startsWith(`${OPENTV_PREVIEW_PREFIX}/`)) return `${OPENTV_PREVIEW_PREFIX}/:slug`;
  if (pathname.startsWith(`${OPENTV_INTERNAL_PREFIX}/`)) return `${OPENTV_INTERNAL_PREFIX}/*`;
  if (pathname.startsWith(`${cloudPrefix}/`)) {
    const seg = pathname.slice(cloudPrefix.length + 1).split('/', 1)[0];
    return seg && CLOUD_SEGMENTS.has(seg) ? `${cloudPrefix}/${seg}/*` : `${cloudPrefix}/*`;
  }
  return status === 404 ? 'unmatched' : '/other';
}

function safeTokenEqual(provided: string, expected: string): boolean {
  const providedDigest = createHash('sha256').update(provided).digest();
  const expectedDigest = createHash('sha256').update(expected).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

const LENS_STATIC_ROUTES = new Set<string>([
  '/',
  '/metrics',
  '/api/health/live',
  '/api/health/ready',
  `${cloudPrefix}/health/live`,
  `${cloudPrefix}/health/ready`,
  `${OPENTV_INTERNAL_PREFIX}/health`,
  `${cloudPrefix}/features`,
  `${cloudPrefix}/pilot/sessions`,
  `${cloudPrefix}/pilot/status`,
  `${cloudPrefix}/models`,
  `${cloudPrefix}/account/status`,
  `${cloudPrefix}/mcp`,
  `${cloudPrefix}/catalog`,
  `${cloudPrefix}/skills`,
  `${cloudPrefix}/templates`,
  `${cloudPrefix}/assets`,
  `${cloudPrefix}/materials`,
  `${cloudPrefix}/quotes`,
  `${cloudPrefix}/jobs`,
  `${cloudPrefix}/generation/events`,
  `${cloudPrefix}/generation/jobs`,
  `${cloudPrefix}/interactive/templates`,
  `${cloudPrefix}/interactive/stories`,
  `${cloudPrefix}/interactive/stories/import-canvas`,
  `${cloudPrefix}/interactive/stories/import-manifest`,
  `${cloudPrefix}/3d/sculta/health`,
  `${cloudPrefix}/projects`,
  `${cloudPrefix}/projects/import`,
  `${cloudPrefix}/projects/templates`,
  `${cloudPrefix}/projects/from-template`,
]);
const LENS_AUTH_STATIC = new Set(['login', 'callback', 'logout', 'session', 'me']);
const PROJECT_STATIC_SUBRESOURCES = new Set([
  '/canvases', '/canvas', '/jobs', '/assets', '/quote-confirmations', '/quotes',
  '/releases', '/interactive', '/stories', '/episodes', '/nodes', '/export',
  '/snapshot', '/state', '/members', '/share',
]);
const ADAPT_STATIC_SUBROUTES = new Set([
  '/capabilities', '/samples', '/library', '/sessions', '/lookup', '/analyze',
  '/cast/generate', '/draft-script', '/replan', '/revise-shot', '/build-workflow',
]);
const INTERNAL_STATIC_SUBROUTES = new Set([
  '/projects', '/canvases', '/adapt', '/jobs', '/sculta/health',
]);

/**
 * Normalizes any OpenTV request pathname into a bounded, low-cardinality route
 * template for Lens OTLP SERVER span names, span attributes, and error tags.
 * Never emits dynamic IDs, slugs, or query strings into traces or logs.
 */
export function normalizeLensPathname(rawPath: string): string {
  const raw = (rawPath.split(/[?#]/, 1)[0] || '/').replace(/\/{2,}/g, '/');
  const path = raw.length > 1 && raw.endsWith('/') ? raw.slice(0, -1) : raw;
  if (!path || path === '/') return '/';
  if (LENS_STATIC_ROUTES.has(path)) return path;

  if (path === OPENTV_PREVIEW_PREFIX || path.startsWith(`${OPENTV_PREVIEW_PREFIX}/`)) {
    return `${OPENTV_PREVIEW_PREFIX}/:slug`;
  }

  if (path.startsWith(`${cloudPrefix}/auth/`)) {
    const rest = path.slice(`${cloudPrefix}/auth/`.length);
    return LENS_AUTH_STATIC.has(rest) ? `${cloudPrefix}/auth/${rest}` : `${cloudPrefix}/auth/:unmatched`;
  }
  if (path.startsWith('/auth/')) {
    const rest = path.slice('/auth/'.length);
    return LENS_AUTH_STATIC.has(rest) ? `/auth/${rest}` : '/auth/:unmatched';
  }

  if (path === `${cloudPrefix}/pilot/sessions`) return path;
  if (path.startsWith(`${cloudPrefix}/pilot/`)) {
    if (/^\/api\/opentv\/pilot\/sessions\/[^/]+\/turns$/.test(path)) {
      return `${cloudPrefix}/pilot/sessions/:session/turns`;
    }
    if (/^\/api\/opentv\/pilot\/sessions\/[^/]+$/.test(path)) {
      return `${cloudPrefix}/pilot/sessions/:session`;
    }
    return `${cloudPrefix}/pilot/:unmatched`;
  }

  if (path.startsWith(`${cloudPrefix}/projects/`)) {
    const rest = path.slice(`${cloudPrefix}/projects/`.length);
    if (rest === 'import' || rest === 'templates' || rest === 'from-template') {
      return `${cloudPrefix}/projects/${rest}`;
    }
    const segments = rest.split('/');
    if (segments.length === 1) return `${cloudPrefix}/projects/:projectId`;
    const sub = segments.slice(1);
    const subPath = '/' + sub.join('/');
    if (sub.length === 1) {
      if (PROJECT_STATIC_SUBRESOURCES.has(subPath)) {
        return `${cloudPrefix}/projects/:projectId${subPath}`;
      }
      return `${cloudPrefix}/projects/:projectId/:unmatched`;
    }
    if (sub[0] === 'canvases') {
      if (sub.length === 2 && sub[1] === 'from-template') {
        return `${cloudPrefix}/projects/:projectId/canvases/from-template`;
      }
      if (sub.length === 2) return `${cloudPrefix}/projects/:projectId/canvases/:canvas`;
      if (sub.length === 3 && (sub[2] === 'duplicate' || sub[2] === 'positions')) {
        return `${cloudPrefix}/projects/:projectId/canvases/:canvas/${sub[2]}`;
      }
    }
    if (sub[0] === 'assets') {
      if (sub.length === 1) return `${cloudPrefix}/projects/:projectId/assets`;
      if (sub.length === 2 && sub[1] === 'copy') {
        return `${cloudPrefix}/projects/:projectId/assets/copy`;
      }
      if (sub.length === 2 && (sub[1] === 'file' || sub[1] === 'thumb')) {
        return `${cloudPrefix}/projects/:projectId/assets/${sub[1]}`;
      }
      if (sub.length === 2) return `${cloudPrefix}/projects/:projectId/assets/:assetId`;
      if (sub.length === 3 && (sub[2] === 'file' || sub[2] === 'thumb')) {
        return `${cloudPrefix}/projects/:projectId/assets/:assetId/${sub[2]}`;
      }
    }
    if (sub[0] === 'quote-confirmations') {
      if (sub.length === 1) return `${cloudPrefix}/projects/:projectId/quote-confirmations`;
      if (sub.length === 3) {
        return `${cloudPrefix}/projects/:projectId/quote-confirmations/:quote/:action`;
      }
    }
    if (sub[0] === 'mcp-tokens') {
      if (sub.length === 1) return `${cloudPrefix}/projects/:projectId/mcp-tokens`;
      if (sub.length === 2) return `${cloudPrefix}/projects/:projectId/mcp-tokens/:credentialId`;
    }
    if (sub[0] === 'quotes') {
      if (sub.length === 2 && sub[1] === 'preview') {
        return `${cloudPrefix}/projects/:projectId/quotes/preview`;
      }
      if (sub.length === 2) return `${cloudPrefix}/projects/:projectId/quotes/:quoteId`;
    }
    if (sub[0] === 'stories' && sub.length === 2) {
      return `${cloudPrefix}/projects/:projectId/stories/:storyId`;
    }
    if (sub[0] === 'releases' && sub.length === 2) {
      return `${cloudPrefix}/projects/:projectId/releases/:releaseId`;
    }
    if (sub[0] === 'jobs' && sub.length === 2) {
      return `${cloudPrefix}/projects/:projectId/jobs/:jobId`;
    }
    if (sub[0] === 'nodes' && sub.length === 2) {
      return `${cloudPrefix}/projects/:projectId/nodes/:nodeId`;
    }
    return `${cloudPrefix}/projects/:projectId/:unmatched`;
  }

  if (path === `${cloudPrefix}/assets` || path.startsWith(`${cloudPrefix}/assets/`)) {
    const rest = path.slice(`${cloudPrefix}/assets`.length);
    if (!rest) return `${cloudPrefix}/assets`;
    if (rest === '/uploads/init') return `${cloudPrefix}/assets/uploads/init`;
    if (/^\/uploads\/[^/]+\/commit$/.test(rest)) {
      return `${cloudPrefix}/assets/uploads/:uploadId/commit`;
    }
    if (rest === '/sign' || rest === '/adapt-sources') return `${cloudPrefix}/assets${rest}`;
    const seg = rest.split('/').filter(Boolean);
    if (seg.length === 2) return `${cloudPrefix}/assets/:projectId/:assetId`;
    if (seg.length === 3 && (seg[2] === 'file' || seg[2] === 'thumb')) {
      return `${cloudPrefix}/assets/:projectId/:assetId/${seg[2]}`;
    }
    return `${cloudPrefix}/assets/:unmatched`;
  }

  if (path === `${cloudPrefix}/materials` || path.startsWith(`${cloudPrefix}/materials/`)) {
    const rest = path.slice(`${cloudPrefix}/materials`.length);
    if (!rest) return `${cloudPrefix}/materials`;
    if (/^\/[^/]+$/.test(rest)) return `${cloudPrefix}/materials/:id`;
    if (/^\/[^/]+\/file$/.test(rest)) return `${cloudPrefix}/materials/:id/file`;
    return `${cloudPrefix}/materials/:unmatched`;
  }

  if (path === `${cloudPrefix}/interactive` || path.startsWith(`${cloudPrefix}/interactive/`)) {
    const rest = path.slice(`${cloudPrefix}/interactive`.length);
    if (!rest) return `${cloudPrefix}/interactive/:unmatched`;
    if (rest === '/templates' || rest === '/stories') return `${cloudPrefix}/interactive${rest}`;
    if (/^\/stories\/(import-canvas|import-manifest)$/.test(rest)) {
      return `${cloudPrefix}/interactive${rest}`;
    }
    const projectMatch = /^\/projects\/[^/]+\/stories(\/.*)?$/.exec(rest);
    if (projectMatch) {
      const tail = projectMatch[1] ?? '';
      if (!tail) return `${cloudPrefix}/interactive/projects/:projectId/stories`;
      const parts = tail.split('/').filter(Boolean);
      if (parts.length === 1) return `${cloudPrefix}/interactive/projects/:projectId/stories/:storyId`;
      if (parts.length === 2) {
        return `${cloudPrefix}/interactive/projects/:projectId/stories/:storyId/:action`;
      }
      if (parts.length === 3) {
        return `${cloudPrefix}/interactive/projects/:projectId/stories/:storyId/:action/:itemId`;
      }
      if (parts.length === 4) {
        return `${cloudPrefix}/interactive/projects/:projectId/stories/:storyId/:action/:itemId/:subAction`;
      }
      return `${cloudPrefix}/interactive/projects/:projectId/stories/:storyId/:unmatched`;
    }
    const seg = rest.split('/').filter(Boolean);
    if (seg.length === 1) return `${cloudPrefix}/interactive/:canvasId`;
    if (seg.length === 2) return `${cloudPrefix}/interactive/:canvasId/:action`;
    if (seg.length === 3) return `${cloudPrefix}/interactive/:canvasId/:action/:itemId`;
    if (seg.length === 4) return `${cloudPrefix}/interactive/:canvasId/:action/:itemId/:subAction`;
    return `${cloudPrefix}/interactive/:canvasId/:unmatched`;
  }

  if (path === `${cloudPrefix}/generation` || path.startsWith(`${cloudPrefix}/generation/`)) {
    if (path === `${cloudPrefix}/generation/events` || path === `${cloudPrefix}/generation/jobs`) return path;
    if (/^\/api\/opentv\/generation\/jobs\/[^/]+\/cancel$/.test(path)) {
      return `${cloudPrefix}/generation/jobs/:jobId/cancel`;
    }
    if (/^\/api\/opentv\/generation\/jobs\/[^/]+$/.test(path)) {
      return `${cloudPrefix}/generation/jobs/:jobId`;
    }
    if (/^\/api\/opentv\/generation\/projects\/[^/]+\/canvases\/[^/]+\/nodes\/[^/]+\/run$/.test(path)) {
      return `${cloudPrefix}/generation/projects/:projectId/canvases/:canvasId/nodes/:nodeId/run`;
    }
    if (/^\/api\/opentv\/generation\/projects\/[^/]+\/canvases\/[^/]+\/run$/.test(path)) {
      return `${cloudPrefix}/generation/projects/:projectId/canvases/:canvasId/run`;
    }
    if (/^\/api\/opentv\/generation\/[^/]+$/.test(path)) return `${cloudPrefix}/generation/:jobId`;
    return `${cloudPrefix}/generation/:unmatched`;
  }

  for (const prefix of [`${cloudPrefix}/adapt`, `${cloudPrefix}/remake`]) {
    if (path === prefix || path.startsWith(`${prefix}/`)) {
      const rest = path.slice(prefix.length);
      if (!rest) return prefix;
      if (ADAPT_STATIC_SUBROUTES.has(rest)) return `${prefix}${rest}`;
      if (/^\/library\/[^/]+\/image$/.test(rest)) return `${prefix}/library/:itemId/image`;
      if (/^\/sample-media\/[^/]+\/[^/]+$/.test(rest)) return `${prefix}/sample-media/:id/:kind`;
      if (/^\/[^/]+$/.test(rest)) return `${prefix}/:action`;
      if (/^\/[^/]+\/(draft|upload-cast|regenerate-suggestions)$/.test(rest)) {
        return `${prefix}/:action/${rest.slice(rest.lastIndexOf('/') + 1)}`;
      }
      if (/^\/[^/]+\/runs\/[^/]+\/duplicate$/.test(rest)) {
        return `${prefix}/:action/runs/:runId/duplicate`;
      }
      if (/^\/[^/]+\/media\/[^/]+$/.test(rest)) return `${prefix}/:action/media/:filename`;
      return `${prefix}/:unmatched`;
    }
  }

  if (path === `${cloudPrefix}/quotes` || path.startsWith(`${cloudPrefix}/quotes/`)) {
    const rest = path.slice(`${cloudPrefix}/quotes`.length);
    if (!rest) return `${cloudPrefix}/quotes`;
    if (/^\/[^/]+$/.test(rest)) return `${cloudPrefix}/quotes/:quoteId`;
    return `${cloudPrefix}/quotes/:unmatched`;
  }

  if (/^\/api\/opentv\/(?:stills|covers)\/[^/]+$/.test(path)) {
    return path.replace(/^(\/api\/opentv\/(?:stills|covers))\/[^/]+$/, '$1/:file');
  }

  if (path === `${cloudPrefix}/3d/sculta/health`) return path;
  if (path.startsWith(`${cloudPrefix}/3d/sculta/`)) return `${cloudPrefix}/3d/sculta/:unmatched`;

  if (path === `${cloudPrefix}/jobs` || path.startsWith(`${cloudPrefix}/jobs/`)) {
    const rest = path.slice(`${cloudPrefix}/jobs`.length);
    if (!rest) return `${cloudPrefix}/jobs`;
    if (/^\/[^/]+$/.test(rest)) return `${cloudPrefix}/jobs/:jobId`;
    return `${cloudPrefix}/jobs/:unmatched`;
  }

  if (path === OPENTV_INTERNAL_PREFIX || path.startsWith(`${OPENTV_INTERNAL_PREFIX}/`)) {
    const rest = path.slice(OPENTV_INTERNAL_PREFIX.length);
    if (!rest) return `${OPENTV_INTERNAL_PREFIX}/:unmatched`;
    if (INTERNAL_STATIC_SUBROUTES.has(rest)) return `${OPENTV_INTERNAL_PREFIX}${rest}`;
    if (/^\/projects\/[^/]+$/.test(rest)) return `${OPENTV_INTERNAL_PREFIX}/projects/:projectId`;
    if (/^\/projects\/[^/]+\/(canvas|produce|adapt|sculta|interactive)$/.test(rest)) {
      return `${OPENTV_INTERNAL_PREFIX}/projects/:projectId/${rest.slice(rest.lastIndexOf('/') + 1)}`;
    }
    if (/^\/projects\/[^/]+\/canvas\/author$/.test(rest)) {
      return `${OPENTV_INTERNAL_PREFIX}/projects/:projectId/canvas/author`;
    }
    if (/^\/projects\/[^/]+\/quotes\/preview$/.test(rest)) {
      return `${OPENTV_INTERNAL_PREFIX}/projects/:projectId/quotes/preview`;
    }
    if (/^\/projects\/[^/]+\/quotes\/[^/]+$/.test(rest)) {
      return `${OPENTV_INTERNAL_PREFIX}/projects/:projectId/quotes/:quoteId`;
    }
    if (/^\/jobs\/[^/]+\/cancel$/.test(rest)) return `${OPENTV_INTERNAL_PREFIX}/jobs/:jobId/cancel`;
    if (/^\/jobs\/[^/]+$/.test(rest)) return `${OPENTV_INTERNAL_PREFIX}/jobs/:jobId`;
    return `${OPENTV_INTERNAL_PREFIX}/:unmatched`;
  }

  if (path === cloudPrefix || path.startsWith(`${cloudPrefix}/`)) return `${cloudPrefix}/:unmatched`;
  if (path === '/api' || path.startsWith('/api/')) return '/api/:unmatched';
  return '/unmatched';
}

export function isSyntheticRequest(c: Pick<Context, 'req'>, env?: NodeJS.ProcessEnv): boolean {
  const marked =
    c.req.header('x-od-synthetic') === '1' || c.req.query('is_synthetic') === '1';
  if (!marked) return false;
  const pathname = (c.req.path || '/').split(/[?#]/, 1)[0]!.replace(/\/{2,}/g, '/');
  const configuredToken = env?.OPENTV_SYNTHETIC_PROBE_TOKEN?.trim() || env?.SYNTHETIC_PROBE_TOKEN?.trim();
  if (configuredToken) {
    const providedToken = c.req.header('x-od-synthetic-token')?.trim();
    if (providedToken && safeTokenEqual(providedToken, configuredToken)) return true;
  }
  return HEALTH_SILENT_ROUTES.has(pathname);
}

export function extractRejectedField(error: ZodError): string | undefined {
  const joined = error.issues[0]?.path.map(String).join('.') ?? '';
  const cleaned = joined.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 128);
  return cleaned || undefined;
}

export function sanitizeErrorText(value: string): string {
  return String(value)
    .replace(/\b(?:Bearer|Basic)\s+[^\s"',;}]+/gi, '[redacted-auth]')
    .replace(
      /([\w-]*(?:token|secret|password|passwd|authorization|cookie|api.?key|signature)[\w-]*["']?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'[^']*'|[^\s,&;}]+)/gi,
      '$1[redacted]',
    )
    .replace(
      /\b(?:sk-[\w-]{8,}|om_pat_[\w-]{8,}|om_pt_[\w-]+\.[\w-]+|om_pl_[\w-]{43}|sntry[su]_[\w-]{8,}|ph[cx]_[\w-]{8,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,}|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g,
      '[redacted-token]',
    )
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted-email]')
    .slice(0, 512);
}

function scrubLogValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return sanitizeErrorText(value);
  if (depth >= 4 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => scrubLogValue(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = scrubLogValue(v, depth + 1);
  }
  return out;
}

function scrubLogEntry(entry: StructuredLogEntry): StructuredLogEntry {
  return scrubLogValue(entry, 0) as StructuredLogEntry;
}

function toSafeError(error: unknown): Error {
  if (error instanceof Error) {
    const safe = new Error(sanitizeErrorText(error.message || 'Unhandled error'));
    safe.name = sanitizeErrorText(error.name || 'Error');
    if (error.stack) safe.stack = sanitizeErrorText(error.stack);
    return safe;
  }
  const safe = new Error(sanitizeErrorText(String(error ?? 'Unknown error')));
  safe.name = 'UnknownError';
  delete safe.stack;
  return safe;
}

function createSanitizedLensContext(c: Context): HonoContextLike {
  const normalizedPath = normalizeLensPathname(c.req.path);
  let origin = 'http://localhost';
  try {
    origin = new URL(c.req.url).origin;
  } catch {
    // fall back to a local origin when the raw URL is not parseable
  }
  const sanitizedUrl = `${origin}${normalizedPath}`;
  return {
    req: {
      method: c.req.method,
      path: normalizedPath,
      url: sanitizedUrl,
      header(name: string): string | undefined {
        const raw = c.req.header(name);
        if (!raw) return undefined;
        const lower = name.toLowerCase();
        if (lower === 'traceparent') {
          return parseTraceparent(raw) ? raw.trim().toLowerCase() : undefined;
        }
        if (
          lower === 'x-request-id' ||
          lower === 'x-tracert-session-id' ||
          lower === 'x-tracert-anonymous-id'
        ) {
          return sanitizeCorrelationId(raw);
        }
        return raw;
      },
    },
    get res() {
      return c.res;
    },
    header(name: string, value: string) {
      c.header(name, value);
    },
  };
}

async function resolveResponseFailureCode(c: Context, status: number): Promise<OpenTvFailureCode> {
  const res = c.res;
  if (!res || !(res.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) {
    return mapStatusToFailureCode(status);
  }
  try {
    const body = await res.clone().json();
    return mapStatusToFailureCode(status, extractErrorCodeFromJson(body));
  } catch {
    return mapStatusToFailureCode(status);
  }
}

export function resolveOtlpTracesEndpoint(env: NodeJS.ProcessEnv): string | undefined {
  const raw = env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim() || env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    if (!env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim()) {
      const cleanPath = parsed.pathname.replace(/\/+$/, '');
      parsed.pathname = cleanPath.endsWith('/v1/traces') ? cleanPath : `${cleanPath}/v1/traces`;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function resolveRole(env: NodeJS.ProcessEnv, explicit?: OpenTvServiceRole): OpenTvServiceRole {
  if (explicit) return explicit;
  const raw = env.OPENTV_SERVICE_ROLE?.trim();
  return raw === 'worker-gen' || raw === 'worker-media' ? raw : 'api';
}

export function metrics(env: NodeJS.ProcessEnv, options: MetricsOptions = {}) {
  const role = resolveRole(env, options.role);
  const product = 'opentv' as const;
  const surface = normalizeSurface(env.APP_SURFACE);
  const app = role === 'api' ? 'opentv-api' : `opentv-${role}`;
  const environment = env.LENS_ENVIRONMENT?.trim() || env.NODE_ENV?.trim() || 'local';
  const release = env.LENS_RELEASE?.trim() || env.APP_VERSION?.trim() || undefined;
  const accessLogs = options.accessLogs ?? env.LENS_ACCESS_LOG !== 'false';

  const register = new prometheus.Registry();
  if (options.collectDefaultMetrics !== false) {
    prometheus.collectDefaultMetrics({ register, prefix: 'opentv_' });
  }

  // Base HTTP metrics: strictly capped at 5 low-cardinality labels (Prometheus 70GB guard).
  const httpRequestsTotal = new prometheus.Counter({
    name: 'opentv_http_requests_total',
    help: 'Total HTTP requests served by opentv-api.',
    labelNames: ['method', 'route', 'status', 'product', 'surface'] as const,
    registers: [register],
  });
  const httpRequestDurationSeconds = new prometheus.Histogram({
    name: 'opentv_http_request_duration_seconds',
    help: 'HTTP request latency in seconds for opentv-api.',
    labelNames: ['method', 'route', 'status', 'product', 'surface'] as const,
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
    registers: [register],
  });
  const httpInFlight = new prometheus.Gauge({
    name: 'opentv_http_in_flight',
    help: 'Current number of in-flight HTTP requests in opentv-api.',
    labelNames: ['product', 'surface'] as const,
    registers: [register],
  });
  // Dedicated business counters (strictly without `route` label).
  const mcpRequestsTotal = new prometheus.Counter({
    name: 'opentv_mcp_requests_total',
    help: 'Total OpenTV MCP and Pilot requests by caller source, outcome, and bounded failure code.',
    labelNames: ['product', 'surface', 'caller_source', 'outcome', 'failure_code'] as const,
    registers: [register],
  });
  const multimodalRequestsTotal = new prometheus.Counter({
    name: 'opentv_multimodal_requests_total',
    help: 'Total OpenTV upstream multimodal AMR requests by caller source, modality, outcome, and failure code.',
    labelNames: ['product', 'surface', 'caller_source', 'modality', 'outcome', 'failure_code'] as const,
    registers: [register],
  });
  const multimodalAsyncContentPolicyTotal = new prometheus.Counter({
    name: 'opentv_multimodal_async_content_policy_total',
    help: 'Total OpenTV async multimodal tasks that terminated with upstream content safety policy rejection.',
    labelNames: ['product', 'surface', 'caller_source', 'modality'] as const,
    registers: [register],
  });
  const serviceErrorsTotal = new prometheus.Counter({
    name: 'opentv_service_errors_total',
    help: 'Total unhandled runtime and dependency errors in OpenTV services.',
    labelNames: ['product', 'surface'] as const,
    registers: [register],
  });

  const configuredOtlp = options.otlpOverrides?.tracesEndpoint !== undefined
    ? options.otlpOverrides.tracesEndpoint
    : role === 'worker-media' ? undefined : resolveOtlpTracesEndpoint(env);
  const rawSample = Number(env.OTEL_TRACES_SAMPLE_RATE?.trim() || env.LENS_OTLP_SAMPLE_RATE?.trim() || '1');
  const sampleRate = Number.isFinite(rawSample) ? Math.min(1, Math.max(0, rawSample)) : 1;

  let lastOtlpWarnAt = 0;
  let lensRef: NodeLensClient | undefined;
  const otlp: NodeOtlpTracesConfig | undefined = configuredOtlp
    ? {
        tracesEndpoint: configuredOtlp,
        sampleRate: options.otlpOverrides?.sampleRate ?? sampleRate,
        ignorePaths: options.otlpOverrides?.ignorePaths ?? [...OTLP_IGNORE_PATHS],
        onError(err) {
          const now = Date.now();
          if (lastOtlpWarnAt > 0 && now - lastOtlpWarnAt < DEFAULT_OTLP_ERROR_LOG_INTERVAL_MS) return;
          lastOtlpWarnAt = now;
          lensRef?.log('warn', 'otlp_export_failed', {
            product, surface,
            reason: sanitizeErrorText(err instanceof Error ? err.message : 'export_error'),
          });
        },
        ...options.otlpOverrides,
        resourceAttributes: {
          product,
          surface,
          ...options.otlpOverrides?.resourceAttributes,
        },
      }
    : undefined;

  const baseLogSink = options.logSink ?? ((entry: StructuredLogEntry) => {
    process.stdout.write(`${JSON.stringify(entry)}\n`);
  });
  const lens = createNodeLens({
    app, environment, ...(release ? { release } : {}), scopeId: product,
    ...(otlp ? { otlp } : {}),
    logSink(entry) {
      baseLogSink(scrubLogEntry(entry));
    },
  });
  lensRef = lens;

  // Bind AMR traceparent continuity via per-async-request ALS (no cross-instance collision).
  setActiveTraceContextProvider(() => activeExecutionStorage.getStore()?.traceContext());

  const server = createServer(async (req, res) => {
    if (req.url !== '/metrics' || req.method !== 'GET') return res.writeHead(404).end();
    res.setHeader('Content-Type', register.contentType);
    res.end(await register.metrics());
  });
  if (options.listen !== false && env.METRICS_PORT) {
    server.listen(Number(env.METRICS_PORT), env.METRICS_HOST);
  }

  function isSyntheticContext(): boolean {
    return activeExecutionStorage.getStore()?.synthetic === true;
  }

  function readActiveTraceContext(): ExternalTraceContext | undefined {
    const snap = lens.getContext();
    if (!snap.traceId) return undefined;
    const rawTp = lens.exportContext().traceparent;
    const parsed = parseTraceparent(rawTp);
    const sampled = parsed ? (Number.parseInt(parsed.traceFlags, 16) & 1) === 1 : true;
    return { traceId: snap.traceId, sampled };
  }

  function exportContext(): OpenTvTraceCarrier {
    const validated = sanitizeTraceCarrier(lens.exportContext());
    const callerSource = activeExecutionStorage.getStore()?.getCallerSource();
    return {
      ...validated,
      ...(isSyntheticContext() ? { is_synthetic: true } : {}),
      ...(callerSource ? { caller_source: callerSource } : {}),
    };
  }

  function captureError(
    error: unknown,
    context: {
      readonly area: string;
      readonly feature?: string;
      readonly method?: string;
      readonly route?: string;
      readonly callerSource?: OpenTvCallerSource;
      readonly failureCode?: OpenTvFailureCode;
    },
  ): void {
    const synthetic = isSyntheticContext();
    if (!synthetic) serviceErrorsTotal.inc({ product, surface });
    const safe = toSafeError(error);
    const normalizedRoute = context.route ? normalizeLensPathname(context.route) : undefined;
    lens.captureError(safe, {
      area: context.area,
      ...(context.feature ? { feature: context.feature } : {}),
      tags: {
        product,
        surface,
        ...(synthetic ? { is_synthetic: true } : {}),
        ...(context.method ? { method: normalizeHttpMethod(context.method) } : {}),
        ...(normalizedRoute ? { route: normalizedRoute } : {}),
        ...(context.callerSource ? { caller_source: context.callerSource } : {}),
        ...(context.failureCode ? { failure_code: context.failureCode } : {}),
      },
    });
  }

  function honoMiddleware(): MiddlewareHandler {
    const lensHono = lens.honoMiddleware();
    return async (c, next) => {
      c.set('monitor', monitor);
      const synthetic = isSyntheticRequest(c, env);
      const sanitizedCtx = createSanitizedLensContext(c);
      await activeExecutionStorage.run(
        {
          synthetic,
          getCallerSource: () => (c.get('callerSource') as OpenTvCallerSource | undefined),
          exportCarrier: exportContext,
          traceContext: readActiveTraceContext,
        },
        () =>
          lensHono(sanitizedCtx, async () => {
            const startNs = process.hrtime.bigint();
            if (!synthetic) httpInFlight.inc({ product, surface });
            try {
              await next();
            } finally {
              if (!synthetic) httpInFlight.dec({ product, surface });
              const durationSec = Math.max(0, Number(process.hrtime.bigint() - startNs) / 1e9);
              const status = c.res?.status ?? 500;
              const method = normalizeHttpMethod(c.req.method);
              const leafRoute = [...matchedRoutes(c)].reverse().find(r => r.method !== 'ALL' && !isWildcardPattern(r.path))?.path;
              const route = normalizeHttpRoute(leafRoute, c.req.path, status);

              if (!synthetic && route !== '/metrics') {
                const labels = { method, route, status: normalizeHttpStatus(status), product, surface };
                httpRequestsTotal.inc(labels);
                httpRequestDurationSeconds.observe(labels, durationSec);
              }

              if (accessLogs && !(HEALTH_SILENT_ROUTES.has(route) && status < 400)) {
                const callerSource = c.get('callerSource') as OpenTvCallerSource | undefined;
                let failureCode = c.get('failureCode') as OpenTvFailureCode | undefined;
                if (!failureCode && status >= 400) {
                  failureCode =
                    status === 400 || status === 402 || status === 403 || status === 422 || status === 429
                      ? await resolveResponseFailureCode(c, status)
                      : mapStatusToFailureCode(status);
                }
                const rejectedField = c.get('rejectedField') as string | undefined;
                const actor = c.get('actor') as { workspaceId?: string } | undefined;
                lens.log(status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info', 'http_request', {
                  product, surface, method, route, status,
                  duration_ms: Math.round(durationSec * 1000 * 100) / 100,
                  ...(synthetic ? { is_synthetic: true } : {}),
                  ...(callerSource ? { caller_source: callerSource } : {}),
                  ...(actor?.workspaceId ? { workspace_id: actor.workspaceId } : {}),
                  ...(failureCode && failureCode !== 'none' ? { failure_code: failureCode } : {}),
                  ...(rejectedField ? { rejected_field: rejectedField } : {}),
                });
              }
            }
          }),
      );
    };
  }

  const monitor = {
    product, surface, lens, register,
    identify(userId: string, workspaceId?: string) {
      const safeUserId = sanitizeUserId(userId);
      if (safeUserId) lens.identify(safeUserId);
      if (workspaceId) lens.setContext({ workspaceId });
    },
    error(err?: unknown) {
      captureError(err ?? new Error('Service dependency error'), { area: role, failureCode: 'service_unavailable' });
    },
    captureError,
    recordMcpRequest(params: { readonly callerSource: OpenTvMcpCallerSource; readonly outcome: 'ok' | 'error'; readonly failureCode?: OpenTvFailureCode }) {
      if (isSyntheticContext()) return;
      mcpRequestsTotal.inc({
        product, surface, caller_source: params.callerSource, outcome: params.outcome,
        failure_code: params.outcome === 'ok' ? 'none' : (params.failureCode ?? 'other'),
      });
    },
    recordMultimodal(params: { readonly callerSource?: OpenTvCallerSource; readonly modality: OpenTvModality | string; readonly outcome: 'ok' | 'error'; readonly failureCode?: OpenTvFailureCode }) {
      if (isSyntheticContext()) return;
      const callerSource = params.callerSource ?? activeExecutionStorage.getStore()?.getCallerSource() ?? 'web';
      multimodalRequestsTotal.inc({
        product, surface, caller_source: callerSource,
        modality: ALLOWED_MODALITIES.has(params.modality) ? params.modality : 'other',
        outcome: params.outcome, failure_code: params.outcome === 'ok' ? 'none' : (params.failureCode ?? 'other'),
      });
    },
    logMultimodalFailure(params: MultimodalFailureLogParams) {
      const synthetic = isSyntheticContext();
      const callerSource = params.callerSource ?? activeExecutionStorage.getStore()?.getCallerSource() ?? 'web';
      const modality = ALLOWED_MODALITIES.has(params.modality) ? params.modality : 'other';
      const failureCode = ALLOWED_FAILURE_CODES.has(params.failureCode) ? params.failureCode : 'other';
      const upstreamErrorCode = mediaSubmissionFailure(params.upstreamErrorCode)?.failureCode
        ?? sanitizeUpstreamErrorCode(params.upstreamErrorCode);
      const httpStatus =
        typeof params.httpStatus === 'number' && Number.isInteger(params.httpStatus) && params.httpStatus >= 100 && params.httpStatus <= 599
          ? params.httpStatus
          : undefined;
      const jobId = sanitizeUserId(params.jobId);
      const workspaceId = sanitizeUserId(params.workspaceId);
      const attempt =
        typeof params.attempt === 'number' && Number.isInteger(params.attempt) && params.attempt > 0
          ? params.attempt
          : undefined;
      const retryDelayMs =
        typeof params.retryDelayMs === 'number' && Number.isFinite(params.retryDelayMs) && params.retryDelayMs >= 0
          ? Math.round(params.retryDelayMs)
          : undefined;
      const event = params.event?.trim() || 'multimodal_upstream_failure';
      const level: 'warn' | 'error' =
        synthetic || WARN_MULTIMODAL_FAILURE_CODES.has(failureCode) ? 'warn' : 'error';
      lens.log(level, event, {
        event,
        product,
        surface,
        caller_source: callerSource,
        modality,
        failure_code: failureCode,
        ...(upstreamErrorCode ? { upstream_error_code: upstreamErrorCode } : {}),
        ...(httpStatus !== undefined ? { http_status: httpStatus } : {}),
        ...(jobId ? { job_id: jobId } : {}),
        ...(attempt !== undefined ? { attempt } : {}),
        ...(workspaceId ? { workspace_id: workspaceId } : {}),
        ...(params.phase ? { phase: params.phase } : {}),
        ...(params.action ? { action: params.action } : {}),
        ...(retryDelayMs !== undefined ? { retry_delay_ms: retryDelayMs } : {}),
        ...(synthetic ? { is_synthetic: true } : {}),
      });
    },
    recordMultimodalAsyncContentPolicy(params: { readonly callerSource?: OpenTvCallerSource; readonly modality: OpenTvModality | string }) {
      if (isSyntheticContext()) return;
      const callerSource = params.callerSource ?? activeExecutionStorage.getStore()?.getCallerSource() ?? 'web';
      multimodalAsyncContentPolicyTotal.inc({
        product, surface, caller_source: callerSource,
        modality: ALLOWED_MODALITIES.has(params.modality) ? params.modality : 'other',
      });
    },
    honoMiddleware,
    createFetch(fetchOptions?: NodePropagatingFetchOptions) { return lens.createFetch(fetchOptions); },
    exportContext,
    withCarrier<T>(
      carrier: OpenTvTraceCarrier | LensSerializedContext | Record<string, unknown> | null | undefined,
      fn: () => T,
      overrides?: NodeCarrierOptions,
    ): T {
      const validated = sanitizeTraceCarrier(carrier);
      const synthetic = validated.is_synthetic === true;
      const callerSource = validated.caller_source;
      const { is_synthetic: _ignoreSyn, caller_source: _ignoreCaller, ...lensCarrier } = validated;
      const hasCarrier = Object.keys(lensCarrier).length > 0;
      return activeExecutionStorage.run(
        {
          synthetic,
          getCallerSource: () => callerSource,
          exportCarrier: exportContext,
          traceContext: readActiveTraceContext,
        },
        () => lens.withCarrier(hasCarrier ? lensCarrier : undefined, fn, overrides),
      );
    },
    renderMetrics() { return register.metrics(); },
    async close() { if (server.listening) server.close(); await lens.shutdown(); },
  };
  return monitor;
}

export type CloudMonitor = ReturnType<typeof metrics>;
