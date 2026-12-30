import type {
  CaptureErrorContext,
  ConsentState,
  InternalBreadcrumb,
  LensContextPatch,
  PrimitiveTagValue,
  WebMonitorPlugin,
} from '@powerformer/lens';
import {
  getLatestMemorySnapshot,
  sanitizeMemoryRouteTemplate,
} from '../../../../observability/memory.ts';

export const CLOUD_OBSERVABILITY_GLOBAL_KEY = '__OPENMOTION_OBSERVABILITY__' as const;
export const DEFAULT_CLOUD_SENTRY_SAMPLE_RATE = 0.1;
const CRITICAL_RENDER_CRASH_KINDS = new Set<CloudExceptionMeta['kind']>([
  'route_boundary',
  'react_uncaught',
]);
const MAX_EVENTS_PER_SESSION = 20;
const DEDUPE_WINDOW_MS = 60_000;
const MAX_BREADCRUMBS = 20;
const QUOTA_STORAGE_PREFIX = 'opentv.cloud.sentry.quota.v1:';
const REDACTED = '[redacted]';
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const NUMERIC_PROJECT_ID_RE = /^\d+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORKSPACE_ID_RE = /^[\w-]{1,64}$/;
const EXTENSION_URL_RE = /\b(?:chrome|moz|safari|safari-web)-extension:\/\//i;
const STACK_FRAME_RE = /:\d+:\d+\)?\s*$/;
const PREVIEW_ROUTE_RE = /(?:\/api\/projects\/[^/]+\/preview(?:\/|$|\?)|\/r\/[^/]+(?:\/|$|\?))/i;
const PREVIEW_CREDENTIAL_RE = /(?:om_pt_[\w-]+\.[\w-]+|om_pl_[\w-]{43})/g;
const SENSITIVE_KEY_RE =
  /(?:token|secret|password|passwd|authorization|cookie|api.?key|private.?key|signature|credential)/i;
const DYNAMIC_ROUTE_SEGMENT_RE =
  /\/(projects|canvases|canvas|storyboard|interactive|stories|releases|remake|adapt|materials|jobs|sessions|nodes|templates|skills|r)\/[^/?#]+/gi;

export const CLOUD_HTTP_PROPAGATION_EXCLUDE_RE =
  /\/api\/opentv\/(?:assets\/(?!uploads(?:\/|$)|sign(?:\/|$)|adapt-sources(?:\/|$))[^/?#]+\/[^/?#]+(?:\/(?:file|thumb))?(?:[?#]|$)|projects\/[^/?#]+\/assets\/|materials\/|adapt\/(?:sample-media\/|library\/[^/?#]+\/image)|remake\/(?:sample-media\/|library\/[^/?#]+\/image))|\/r\//i;

export interface CloudBrowserSentryConfig {
  readonly dsn: string;
  readonly environment: string;
  readonly release?: string;
  readonly sampleRate: number;
  readonly previewOrigin?: string | null;
  readonly product: 'opentv';
  readonly surface: 'cloud';
  readonly app: string;
}

export interface CloudExceptionMeta {
  readonly kind:
    | 'window_error'
    | 'unhandled_rejection'
    | 'route_boundary'
    | 'react_uncaught'
    | 'react_caught'
    | 'api_error'
    | 'lens_error';
  readonly routeTemplate?: string;
  readonly status?: number;
  readonly code?: string;
  readonly feature?: string;
  readonly area?: string;
  readonly level?: 'info' | 'warning' | 'error' | 'fatal';
  readonly tags?: Record<string, PrimitiveTagValue>;
  readonly extra?: Record<string, unknown>;
}

const HANDLED_EXCEPTION_KINDS = new Set<CloudExceptionMeta['kind']>([
  'route_boundary',
  'react_caught',
  'api_error',
  'lens_error',
]);

export interface ParsedSentryDsn {
  readonly dsn: string;
  readonly envelopeUrl: string;
  readonly dsnOrigin: string;
}

export interface CloudSentryStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface CloudSentryDeps {
  readonly fetchImpl?: typeof fetch;
  readonly random?: () => number;
  readonly now?: () => number;
  readonly isDnt?: () => boolean;
  readonly getLocationUrl?: () => string | undefined;
  readonly getRouteTemplate?: () => string | undefined;
  readonly getSessionId?: () => string | null | undefined;
  readonly getMemorySnapshot?: () => Record<string, unknown> | null;
  readonly storage?: CloudSentryStorageLike | null;
}

export interface CloudSentryContextPatch {
  readonly workspaceId?: string | null;
  readonly sessionId?: string | null;
  readonly embedded?: boolean;
  readonly userId?: string | null;
}

interface StoredBreadcrumb {
  readonly timestamp: number;
  readonly category: string;
  readonly message: string;
  readonly level: 'info' | 'warning' | 'error';
  readonly data?: Record<string, PrimitiveTagValue>;
}

interface PersistedQuotaState {
  count: number;
  fingerprints: Record<string, number>;
}

// Shared in-memory fallback so multiple instances sharing a sessionId share quota even without DOM storage.
const inMemoryQuotaBySession = new Map<string, PersistedQuotaState>();

function defaultStorage(): CloudSentryStorageLike | null {
  try {
    if (typeof window === 'undefined') return null;
    // Match Tracert's browser-scoped localStorage session so multiple tabs share one 20-event cap.
    return window.localStorage ?? window.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function loadQuotaState(storage: CloudSentryStorageLike | null, key: string): PersistedQuotaState {
  if (storage) {
    try {
      const raw = storage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as { count?: unknown; fingerprints?: unknown };
        const count = typeof parsed.count === 'number' && Number.isFinite(parsed.count) && parsed.count >= 0
          ? Math.floor(parsed.count)
          : 0;
        const fingerprints: Record<string, number> = {};
        if (parsed.fingerprints && typeof parsed.fingerprints === 'object' && !Array.isArray(parsed.fingerprints)) {
          for (const [fp, ts] of Object.entries(parsed.fingerprints as Record<string, unknown>)) {
            if (typeof ts === 'number' && Number.isFinite(ts)) fingerprints[fp] = ts;
          }
        }
        return { count, fingerprints };
      }
    } catch {
      // Fall back to in-memory state if sessionStorage is corrupted or unavailable.
    }
  }
  const existing = inMemoryQuotaBySession.get(key);
  if (existing) return existing;
  const fresh: PersistedQuotaState = { count: 0, fingerprints: {} };
  inMemoryQuotaBySession.set(key, fresh);
  return fresh;
}

function saveQuotaState(storage: CloudSentryStorageLike | null, key: string, state: PersistedQuotaState): void {
  inMemoryQuotaBySession.set(key, state);
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(state));
  } catch {
    // Ignore storage quota / private-mode write errors.
  }
}

export function parseCloudSentryDsn(raw: unknown): ParsedSentryDsn | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const isHttps = parsed.protocol === 'https:';
  const isLoopbackHttp =
    parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  if (!isHttps && !isLoopbackHttp) return null;
  // Reject password-bearing DSNs so credentials are never accepted or sent in headers.
  if (!parsed.username || parsed.password || parsed.search || parsed.hash) return null;

  const segments = parsed.pathname.split('/').filter(Boolean);
  const projectId = segments.at(-1);
  if (!projectId || !NUMERIC_PROJECT_ID_RE.test(projectId)) return null;
  const pathPrefix = segments.length > 1 ? `/${segments.slice(0, -1).join('/')}` : '';
  const dsnOrigin = parsed.origin;
  const envelopeUrl = `${dsnOrigin}${pathPrefix}/api/${projectId}/envelope/?sentry_key=${encodeURIComponent(parsed.username)}&sentry_version=7`;
  return { dsn: parsed.toString(), envelopeUrl, dsnOrigin };
}

const OPENTV_KNOWN_ROUTE_ROOTS = new Set([
  '',
  'opentv',
  'opentv-app',
  'tv',
  'studios',
  'projects',
  'canvases',
  'canvas',
  'storyboard',
  'interactive',
  'stories',
  'releases',
  'remake',
  'adapt',
  'materials',
  'jobs',
  'sessions',
  'nodes',
  'assets',
  'templates',
  'skills',
  'plugins',
  'mcp-hub',
  'usage',
  'pricing',
  'academy',
  'featured',
  'challenge',
  'settings',
  'auth',
  'api',
  'r',
  '404',
]);
const UUID_SEGMENT_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

function normalizeRouteFromPathname(pathname: string | undefined): string {
  if (!pathname || !pathname.startsWith('/')) return '/';
  const cleaned = pathname.split('?')[0].split('#')[0].replace(/\/{2,}/g, '/');
  let normalized = cleaned
    .replace(PREVIEW_CREDENTIAL_RE, ':id')
    .replace(/\/[^/?#]*(?:@|%40)[^/?#]*/gi, '/:id')
    .replace(UUID_SEGMENT_RE, ':id')
    .replace(/\/assets\/(?!index-|vendor-|main-|app\.|[\w.-]+\.(?:m?js|css|map)$)[^/?#]+(?:\/[^/?#]+)?/gi, '/assets/:id');
  for (let i = 0; i < 4; i += 1) {
    const next = normalized.replace(DYNAMIC_ROUTE_SEGMENT_RE, '/$1/:id');
    if (next === normalized) break;
    normalized = next;
  }
  return normalized.slice(0, 120);
}

export function normalizeRouteTag(pathname: string | undefined): string {
  if (!pathname || !pathname.startsWith('/')) return '/';
  const cleaned = pathname.split('?')[0].split('#')[0].replace(/\/{2,}/g, '/');
  const effectivePath = cleaned.replace(/^\/studio(?=\/|$)/i, '') || '/';
  const effectiveFirstSegment = effectivePath.split('/')[1]?.toLowerCase() ?? '';
  if (!OPENTV_KNOWN_ROUTE_ROOTS.has(effectiveFirstSegment)) return '/:unknown';
  return normalizeRouteFromPathname(cleaned);
}

/**
 * Strips credentials, query parameters, and fragments from URLs and normalizes dynamic
 * application route segments so PII, tokens, and custom project slugs never enter Sentry.
 */
export function sanitizeCloudUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  const trimmed = rawUrl.trim().replace(PREVIEW_CREDENTIAL_RE, REDACTED);
  const isRelative = trimmed.startsWith('/');
  try {
    const parsed = new URL(trimmed, isRelative ? 'https://opentv.invalid' : undefined);
    parsed.username = '';
    parsed.password = '';
    parsed.search = '';
    parsed.hash = '';
    const safePath = normalizeRouteFromPathname(parsed.pathname);
    return isRelative ? safePath : `${parsed.origin}${safePath}`;
  } catch {
    const withoutQueryOrHash = trimmed.split(/[?#]/, 1)[0];
    return withoutQueryOrHash.replace(DYNAMIC_ROUTE_SEGMENT_RE, '/$1/:id');
  }
}

/**
 * Sanitizes the outgoing `request.url` with the same unknown-root route boundary as
 * `normalizeRouteTag`, so unknown paths become `/:unknown` instead of leaking raw slugs.
 */
function sanitizeCloudRequestUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  const trimmed = rawUrl.trim();
  const isRelative = trimmed.startsWith('/');
  try {
    const parsed = new URL(trimmed, isRelative ? 'https://opentv.invalid' : undefined);
    parsed.username = '';
    parsed.password = '';
    parsed.search = '';
    parsed.hash = '';
    const safePath = normalizeRouteTag(parsed.pathname);
    return isRelative ? safePath : `${parsed.origin}${safePath}`;
  } catch {
    return sanitizeCloudUrl(rawUrl);
  }
}

export function sanitizeCloudText(value: string): string {
  return String(value)
    .replace(PREVIEW_CREDENTIAL_RE, REDACTED)
    .replace(/((?:set-cookie|cookie|authorization|proxy-authorization)\s*:\s*)[^\r\n]+/gi, `$1${REDACTED}`)
    .replace(/\b(?:Bearer|Basic)\s+[^\s"',;}]+/gi, '[redacted-auth]')
    .replace(
      /([\w-]*(?:token|secret|password|passwd|authorization|cookie|api.?key|signature)[\w-]*["']?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'[^']*'|[^\s,&;}]+)/gi,
      `$1${REDACTED}`,
    )
    .replace(
      /\b(?:sk-[\w-]{8,}|om_pat_[\w-]{8,}|sntry[su]_[\w-]{8,}|ph[cx]_[\w-]{8,}|gh[pousr]_[\w]{12,}|github_pat_[\w]{12,}|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)\b/g,
      '[redacted-token]',
    )
    .replace(/https?:\/\/[^\s<>"')]+/gi, (match) => sanitizeCloudUrl(match))
    .replace(
      /(^|[\s"'(\[=])(\/(?!\/)[^\s<>"')?#]+)(?:[?#][^\s<>"')]+)?/g,
      (match, lead: string, pathPart: string) => {
        const trailing = /[.,;:]+$/.exec(match)?.[0] ?? '';
        const pathWithoutTrailing =
          trailing && pathPart.endsWith(trailing) ? pathPart.slice(0, -trailing.length) : pathPart;
        return `${lead}${sanitizeCloudUrl(pathWithoutTrailing)}${trailing}`;
      },
    )
    .replace(/\b[A-Z0-9._%+-]+(?:@|%40)[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[redacted-email]')
    .slice(0, 1024);
}

function sanitizeRecord(
  record: Record<string, unknown> | undefined,
  depth = 0,
): Record<string, unknown> | undefined {
  if (!record || depth > 3) return undefined;
  const out: Record<string, unknown> = {};
  let count = 0;
  for (const [key, value] of Object.entries(record)) {
    if (count >= 32) break;
    if (SENSITIVE_KEY_RE.test(key)) {
      out[key] = REDACTED;
      count += 1;
      continue;
    }
    if (typeof value === 'string') {
      out[key] =
        key === 'url' || key === 'from' || key === 'to'
          ? sanitizeCloudUrl(value)
          : key === 'route_template'
            ? sanitizeMemoryRouteTemplate(value)
            : sanitizeCloudText(value);
      count += 1;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      out[key] = value;
      count += 1;
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      const nested = sanitizeRecord(value as Record<string, unknown>, depth + 1);
      if (nested && Object.keys(nested).length > 0) {
        out[key] = nested;
        count += 1;
      }
    }
  }
  return out;
}

function extractStackFrameUrls(stack: string | undefined): string[] {
  if (!stack) return [];
  const urls: string[] = [];
  for (const line of stack.split('\n')) {
    if (!STACK_FRAME_RE.test(line)) continue;
    const match = /(?:https?|chrome-extension|moz-extension|safari-extension|safari-web-extension):\/\/[^\s)]+/i.exec(
      line,
    );
    if (match?.[0]) urls.push(match[0]);
  }
  return urls;
}

function isPreviewSource(value: string | undefined, previewOrigin?: string | null): boolean {
  if (!value) return false;
  if (PREVIEW_ROUTE_RE.test(value)) return true;
  if (!previewOrigin) return false;
  try {
    return new URL(value).origin === previewOrigin;
  } catch {
    return value.startsWith(previewOrigin);
  }
}

export function shouldDropCloudBrowserError(
  name: string,
  message: string,
  stack: string | undefined,
  options: { readonly previewOrigin?: string | null; readonly locationUrl?: string } = {},
): boolean {
  if (/ResizeObserver loop/i.test(message)) return true;
  if (name === 'AbortError') return true;
  if (message.includes('Error fetching') && (message.includes('404') || message.includes('Not Found'))) {
    return true;
  }
  if (name === 'EncodingError' || message.includes('unsupported or unrecognizable format')) {
    return true;
  }
  if (message.includes('MEDIA_ERR_SRC_NOT_SUPPORTED')) return true;

  const frameLines = stack?.split('\n').filter((line) => STACK_FRAME_RE.test(line)) ?? [];
  if (frameLines.length > 0 && frameLines.every((line) => EXTENSION_URL_RE.test(line))) {
    return true;
  }
  const frameUrls = extractStackFrameUrls(stack);
  if (frameUrls.length > 0 && frameUrls.every((url) => isPreviewSource(url, options.previewOrigin))) {
    return true;
  }
  if (frameUrls.length === 0 && isPreviewSource(options.locationUrl, options.previewOrigin)) {
    return true;
  }
  return false;
}

function generateEventId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID().replaceAll('-', '');
    }
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // Fall back to Math.random if Web Crypto is unavailable.
  }
  return Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
}

function defaultIsDnt(): boolean {
  if (typeof navigator === 'undefined') return false;
  const winDnt = typeof window !== 'undefined' ? (window as { doNotTrack?: string }).doNotTrack : undefined;
  return (
    navigator.doNotTrack === '1' ||
    winDnt === '1' ||
    (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true
  );
}

const V8_STACK_FRAME_RE = /^at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?$/;
const GECKO_WEBKIT_STACK_FRAME_RE =
  /^(?:([^@]*)@)?((?:https?|chrome-extension|moz-extension|safari-extension|safari-web-extension):\/\/.+?|\/.+?):(\d+):(\d+)$/;

interface CloudSentryStackFrame {
  readonly function: string;
  readonly filename?: string;
  readonly abs_path?: string;
  readonly lineno?: number;
  readonly colno?: number;
  readonly in_app?: boolean;
}

function parseSingleStackFrame(line: string): CloudSentryStackFrame | null {
  const v8Match = V8_STACK_FRAME_RE.exec(line);
  if (v8Match) {
    const sanitizedUrl = sanitizeCloudUrl(v8Match[2]);
    return {
      function: sanitizeCloudText(v8Match[1] ?? '<anonymous>'),
      filename: sanitizedUrl,
      abs_path: sanitizedUrl,
      lineno: Number(v8Match[3]),
      colno: Number(v8Match[4]),
      in_app: true,
    };
  }
  const geckoMatch = GECKO_WEBKIT_STACK_FRAME_RE.exec(line);
  if (geckoMatch) {
    const sanitizedUrl = sanitizeCloudUrl(geckoMatch[2]);
    return {
      function: sanitizeCloudText(geckoMatch[1] || '<anonymous>'),
      filename: sanitizedUrl,
      abs_path: sanitizedUrl,
      lineno: Number(geckoMatch[3]),
      colno: Number(geckoMatch[4]),
      in_app: true,
    };
  }
  return null;
}

function parseStackFrames(stack: string | undefined): CloudSentryStackFrame[] | undefined {
  if (!stack) return undefined;
  const rawLines = stack
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (rawLines.length === 0) return undefined;

  const frames: CloudSentryStackFrame[] = [];
  for (let i = 0; i < rawLines.length && frames.length < 25; i += 1) {
    const line = rawLines[i];
    const parsed = parseSingleStackFrame(line);
    if (parsed) {
      frames.push(parsed);
      continue;
    }
    // Skip error header line ("TypeError: ...") only when line 0 is not itself a stack frame (V8 vs Safari/Firefox).
    if (i === 0) continue;
    frames.push({ function: sanitizeCloudText(line) });
  }
  return frames.length > 0 ? frames.reverse() : undefined;
}

function collectDebugMetaImages(
  frames: readonly CloudSentryStackFrame[] | undefined,
): Array<{
  readonly type: 'sourcemap';
  readonly code_file: string;
  readonly debug_id: string;
}> | undefined {
  if (!frames || frames.length === 0) return undefined;
  const debugMap = (globalThis as { _sentryDebugIds?: Record<string, string> })._sentryDebugIds;
  if (!debugMap || typeof debugMap !== 'object') return undefined;

  const debugIdByCodeFile = new Map<string, string>();
  for (const [stackText, debugId] of Object.entries(debugMap)) {
    if (typeof debugId !== 'string' || !debugId.trim()) continue;
    const parsedFrames = parseStackFrames(stackText);
    // `parseStackFrames` returns frames oldest-first (Sentry order), so the
    // evaluating chunk that registered `_sentryDebugIds` is the LAST frame.
    let framePath: string | undefined;
    if (parsedFrames) {
      for (let i = parsedFrames.length - 1; i >= 0; i -= 1) {
        if (parsedFrames[i]?.abs_path) {
          framePath = parsedFrames[i].abs_path;
          break;
        }
      }
    }
    const rawUrl = framePath ?? extractStackFrameUrls(stackText)[0]?.replace(/:\d+:\d+$/, '');
    if (!rawUrl) continue;
    const codeFile = framePath ?? sanitizeCloudUrl(rawUrl);
    if (codeFile && !debugIdByCodeFile.has(codeFile)) {
      debugIdByCodeFile.set(codeFile, debugId.trim());
    }
  }
  if (debugIdByCodeFile.size === 0) return undefined;

  const seen = new Set<string>();
  const images: Array<{ readonly type: 'sourcemap'; readonly code_file: string; readonly debug_id: string }> = [];
  for (const frame of frames) {
    const codeFile = frame.abs_path ?? frame.filename;
    if (!codeFile || seen.has(codeFile)) continue;
    const debugId = debugIdByCodeFile.get(codeFile);
    if (!debugId) continue;
    seen.add(codeFile);
    images.push({ type: 'sourcemap', code_file: codeFile, debug_id: debugId });
  }
  return images.length > 0 ? images : undefined;
}

export function readCloudBrowserSentryConfig(
  win: unknown = typeof window !== 'undefined' ? window : undefined,
): CloudBrowserSentryConfig | null {
  if (!win || typeof win !== 'object') return null;
  const raw = (win as Record<string, unknown>)[CLOUD_OBSERVABILITY_GLOBAL_KEY];
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const parsed = parseCloudSentryDsn(record.dsn);
  if (!parsed) return null;
  const environment =
    typeof record.environment === 'string' && record.environment.trim()
      ? record.environment.trim().slice(0, 64)
      : 'production';
  const rawRateCandidate =
    record.errorSampleRate !== undefined && record.errorSampleRate !== null && record.errorSampleRate !== ''
      ? record.errorSampleRate
      : record.sampleRate !== undefined && record.sampleRate !== null && record.sampleRate !== ''
        ? record.sampleRate
        : undefined;
  const rawRate =
    rawRateCandidate === undefined
      ? Number.NaN
      : typeof rawRateCandidate === 'number'
        ? rawRateCandidate
        : Number(rawRateCandidate);
  const defaultRate = environment.toLowerCase() === 'production' ? DEFAULT_CLOUD_SENTRY_SAMPLE_RATE : 1;
  const sampleRate = Number.isFinite(rawRate) ? Math.min(1, Math.max(0, rawRate)) : defaultRate;
  const release =
    typeof record.release === 'string' && record.release.trim()
      ? record.release.trim().slice(0, 128)
      : undefined;
  const previewOrigin =
    typeof record.previewOrigin === 'string' && record.previewOrigin.trim()
      ? record.previewOrigin.trim()
      : null;
  const app =
    typeof record.app === 'string' && record.app.trim()
      ? record.app.trim().slice(0, 64)
      : 'opentv-cloud-web';
  return Object.freeze({
    dsn: parsed.dsn,
    environment,
    ...(release ? { release } : {}),
    sampleRate,
    previewOrigin,
    product: 'opentv',
    surface: 'cloud',
    app,
  });
}

let liveSessionIdProvider: (() => string | null | undefined) | null = null;

export function setCloudSessionIdProvider(provider: (() => string | null | undefined) | null): void {
  liveSessionIdProvider = provider;
}

export function createCloudSentryReporter(
  config: CloudBrowserSentryConfig,
  deps: CloudSentryDeps = {},
) {
  const parsed = parseCloudSentryDsn(config.dsn);
  if (!parsed) return null;
  const parsedDsn: ParsedSentryDsn = parsed;

  const fetchImpl = deps.fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);
  const random = deps.random ?? Math.random;
  const now = deps.now ?? Date.now;
  const isDnt = deps.isDnt ?? defaultIsDnt;
  const storage = deps.storage !== undefined ? deps.storage : defaultStorage();
  const getLocationUrl =
    deps.getLocationUrl ?? (() => (typeof window !== 'undefined' ? window.location?.href : undefined));
  const getRouteTemplate =
    deps.getRouteTemplate ??
    (() => (typeof window !== 'undefined' ? normalizeRouteFromPathname(window.location?.pathname) : '/'));
  const getMemorySnapshot =
    deps.getMemorySnapshot ??
    (() => {
      const snapshot = getLatestMemorySnapshot();
      return snapshot ? { ...snapshot } : null;
    });

  let consent: ConsentState = 'granted';
  let embedded = false;
  let workspaceId: string | undefined;
  let sessionId: string | undefined;
  let userId: string | undefined;
  const seenObjects = new WeakSet<object>();
  const breadcrumbs: StoredBreadcrumb[] = [];

  function resolveLiveSessionId(): string | undefined {
    const candidate = deps.getSessionId?.() ?? liveSessionIdProvider?.() ?? sessionId;
    if (typeof candidate === 'string' && UUID_RE.test(candidate.trim())) {
      return candidate.trim();
    }
    return undefined;
  }

  function setContext(patch: CloudSentryContextPatch): void {
    if (typeof patch.embedded === 'boolean') embedded = patch.embedded;
    if (patch.workspaceId !== undefined) {
      workspaceId =
        typeof patch.workspaceId === 'string' && WORKSPACE_ID_RE.test(patch.workspaceId.trim())
          ? patch.workspaceId.trim()
          : undefined;
    }
    if (patch.sessionId !== undefined) {
      sessionId =
        typeof patch.sessionId === 'string' && UUID_RE.test(patch.sessionId.trim())
          ? patch.sessionId.trim()
          : undefined;
    }
    if (patch.userId !== undefined) {
      userId =
        typeof patch.userId === 'string' && /^[\w-]{1,64}$/.test(patch.userId.trim())
          ? patch.userId.trim()
          : undefined;
    }
  }

  function addBreadcrumb(crumb: InternalBreadcrumb): void {
    const url = typeof crumb.data?.url === 'string' ? crumb.data.url : undefined;
    if (url) {
      try {
        if (new URL(url).origin === parsedDsn.dsnOrigin) return;
      } catch {
        // Relative URL is safe to keep after sanitization.
      }
    }
    const cleanData = crumb.data
      ? (sanitizeRecord(crumb.data as Record<string, unknown>) as Record<string, PrimitiveTagValue> | undefined)
      : undefined;
    breadcrumbs.push({
      timestamp: Math.floor(now() / 1000),
      category: sanitizeCloudText(crumb.category).slice(0, 64),
      message: sanitizeCloudText(crumb.message).slice(0, 256),
      level: crumb.level ?? 'info',
      ...(cleanData && Object.keys(cleanData).length > 0 ? { data: cleanData } : {}),
    });
    if (breadcrumbs.length > MAX_BREADCRUMBS) {
      breadcrumbs.splice(0, breadcrumbs.length - MAX_BREADCRUMBS);
    }
  }

  function capture(error: unknown, meta: CloudExceptionMeta): boolean {
    if (!fetchImpl || consent === 'denied' || isDnt()) return false;
    if (error && typeof error === 'object' && seenObjects.has(error)) return false;

    const rawName =
      error instanceof Error
        ? error.name || 'Error'
        : meta.kind === 'api_error'
          ? 'ApiError'
          : 'Error';
    const rawMessage =
      error instanceof Error
        ? error.message || rawName
        : typeof error === 'string'
          ? error
          : meta.code
            ? `${meta.kind}:${meta.code}`
            : String(error ?? meta.kind);
    const rawStack = error instanceof Error ? error.stack : undefined;
    const locationUrl = getLocationUrl();

    if (
      shouldDropCloudBrowserError(rawName, rawMessage, rawStack, {
        previewOrigin: config.previewOrigin,
        locationUrl,
      })
    ) {
      return false;
    }

    const activeSessionId = resolveLiveSessionId();
    const quotaKey = `${QUOTA_STORAGE_PREFIX}${activeSessionId ?? 'default'}`;
    const quota = loadQuotaState(storage, quotaKey);
    if (quota.count >= MAX_EVENTS_PER_SESSION) return false;

    const route = normalizeRouteTag(meta.routeTemplate ?? getRouteTemplate());
    const safeName = sanitizeCloudText(rawName).slice(0, 128);
    const safeMessage = sanitizeCloudText(rawMessage);
    const fingerprint = `${safeName}|${route}|${safeMessage.slice(0, 80)}`;
    const ts = now();
    const lastSeen = quota.fingerprints[fingerprint];
    if (lastSeen !== undefined && ts - lastSeen < DEDUPE_WINDOW_MS) {
      return false;
    }

    // Fatal render-boundary / uncaught React crashes bypass sub-1 random sampling while
    // respecting sampleRate=0 as a hard disable and still obeying session quota + 60s dedupe.
    const isCriticalRenderCrash = CRITICAL_RENDER_CRASH_KINDS.has(meta.kind);
    if (
      config.sampleRate <= 0 ||
      (!isCriticalRenderCrash && config.sampleRate < 1 && random() >= config.sampleRate)
    ) {
      return false;
    }

    quota.fingerprints[fingerprint] = ts;
    for (const [k, v] of Object.entries(quota.fingerprints)) {
      if (ts - v >= DEDUPE_WINDOW_MS) delete quota.fingerprints[k];
    }

    if (error && typeof error === 'object') {
      seenObjects.add(error);
    }
    quota.count += 1;
    saveQuotaState(storage, quotaKey, quota);

    const eventId = generateEventId();
    const sentAt = new Date(ts).toISOString();
    const frames = parseStackFrames(rawStack);
    const debugImages = collectDebugMetaImages(frames);
    const memorySnapshot = getMemorySnapshot();
    const mergedExtra =
      memorySnapshot && !(meta.extra && 'browser_memory' in meta.extra)
        ? { ...meta.extra, browser_memory: memorySnapshot }
        : meta.extra;
    const safeExtra = sanitizeRecord(mergedExtra);
    const safeCustomTags = meta.tags
      ? (sanitizeRecord(meta.tags as Record<string, unknown>) as Record<string, PrimitiveTagValue> | undefined)
      : undefined;

    const eventPayload = {
      event_id: eventId,
      timestamp: ts / 1000,
      platform: 'javascript',
      level: meta.level ?? 'error',
      environment: config.environment,
      ...(config.release ? { release: config.release } : {}),
      transaction: route,
      exception: {
        values: [
          {
            type: safeName,
            value: safeMessage,
            ...(frames ? { stacktrace: { frames } } : {}),
            mechanism: { type: meta.kind, handled: HANDLED_EXCEPTION_KINDS.has(meta.kind) },
          },
        ],
      },
      ...(debugImages ? { debug_meta: { images: debugImages } } : {}),
      ...(locationUrl ? { request: { url: sanitizeCloudRequestUrl(locationUrl) } } : {}),
      ...(userId ? { user: { id: userId } } : {}),
      tags: {
        ...safeCustomTags,
        product: config.product,
        product_domain: 'opentv',
        surface: config.surface,
        app: config.app,
        embedded: embedded ? 'true' : 'false',
        kind: meta.kind,
        route,
        ...(workspaceId ? { workspace_id: workspaceId } : {}),
        ...(activeSessionId ? { session_id: activeSessionId } : {}),
        ...(meta.feature ? { feature: sanitizeCloudText(meta.feature).slice(0, 64) } : {}),
        ...(meta.area ? { area: sanitizeCloudText(meta.area).slice(0, 64) } : {}),
        ...(typeof meta.status === 'number' ? { http_status: String(meta.status) } : {}),
        ...(meta.code ? { error_code: sanitizeCloudText(meta.code).slice(0, 64) } : {}),
      },
      ...(safeExtra && Object.keys(safeExtra).length > 0 ? { extra: safeExtra } : {}),
      ...(breadcrumbs.length > 0 ? { breadcrumbs: { values: [...breadcrumbs] } } : {}),
    };

    const envelope = [
      JSON.stringify({
        event_id: eventId,
        sent_at: sentAt,
        dsn: parsedDsn.dsn,
        sdk: { name: 'opentv.cloud.sentry', version: '1.0.0' },
      }),
      JSON.stringify({ type: 'event', content_type: 'application/json' }),
      JSON.stringify(eventPayload),
    ].join('\n');

    try {
      void Promise.resolve(
        fetchImpl(parsedDsn.envelopeUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
          body: envelope,
          keepalive: true,
          mode: 'cors',
          credentials: 'omit',
        }),
      ).catch(() => {
        // Never disrupt user workflows on telemetry transport failures.
      });
    } catch {
      // Ignore synchronous transport failures.
    }
    return true;
  }

  return {
    config,
    setContext,
    setConsent(next: ConsentState) {
      consent = next;
    },
    addBreadcrumb,
    capture,
  };
}

export type CloudSentryReporter = NonNullable<ReturnType<typeof createCloudSentryReporter>>;

let activeReporter: CloudSentryReporter | null = null;
const pendingContext: CloudSentryContextPatch = {};

export function initCloudBrowserObservability(
  initialContext: CloudSentryContextPatch = {},
): CloudSentryReporter | null {
  Object.assign(pendingContext, initialContext);
  if (activeReporter) {
    activeReporter.setContext(initialContext);
    return activeReporter;
  }
  const config = readCloudBrowserSentryConfig();
  if (!config) return null;
  const reporter = createCloudSentryReporter(config);
  if (!reporter) return null;
  reporter.setContext(pendingContext);
  activeReporter = reporter;
  return reporter;
}

export function setCloudObservabilityContext(patch: CloudSentryContextPatch): void {
  Object.assign(pendingContext, patch);
  activeReporter?.setContext(patch);
}

export function captureCloudException(error: unknown, meta: CloudExceptionMeta): boolean {
  return activeReporter ? activeReporter.capture(error, meta) : false;
}

/**
 * Returns React 19 `createRoot` callbacks aligned with the host Studio root.
 * `onCaughtError` stays a no-op to satisfy `WebMonitorPlugin.createReactErrorHandlers`:
 * `RouteErrorBoundary` / `RootRouteErrorBoundary` already report caught render crashes
 * once with `kind: 'route_boundary'`, so reporting here would duplicate events.
 */
export function createCloudReactErrorHandlers() {
  return {
    onUncaughtError(error: unknown, errorInfo?: { componentStack?: string }) {
      console.error(error);
      captureCloudException(error, {
        kind: 'react_uncaught',
        extra: errorInfo?.componentStack ? { componentStack: errorInfo.componentStack.slice(0, 512) } : undefined,
      });
    },
    onCaughtError(_error: unknown) {
      // No-op: ErrorBoundaries report caught render crashes once with route_boundary.
    },
    onRecoverableError() {
      // Skip recoverable hydration/transition warnings to protect Sentry quota.
    },
  };
}

export function createCloudSentryMonitorPlugin(
  reporterOverride?: CloudSentryReporter | null,
): WebMonitorPlugin {
  let getIdentity: (() => { userId: string | null; sessionId: string | null; anonymousId: string | null }) | null =
    null;
  const resolve = () => reporterOverride ?? activeReporter;

  return {
    name: 'opentv-cloud-sentry',
    init(host) {
      getIdentity = host.getIdentity;
      if (!reporterOverride) {
        setCloudSessionIdProvider(() => host.getIdentity().sessionId);
      }
      const reporter = resolve();
      if (!reporter) return;
      reporter.setConsent(host.consent);
      const id = host.getIdentity();
      reporter.setContext({
        ...(id.userId ? { userId: id.userId } : {}),
        ...(id.sessionId ? { sessionId: id.sessionId } : {}),
      });
    },
    setUser(userId) {
      resolve()?.setContext({ userId });
    },
    setContext(patch: LensContextPatch) {
      const reporter = resolve();
      if (!reporter) return;
      if (typeof patch.workspaceId === 'string' || patch.workspaceId === null) {
        reporter.setContext({ workspaceId: patch.workspaceId });
      }
    },
    setConsent(consent) {
      resolve()?.setConsent(consent);
    },
    captureError(error: unknown, context?: CaptureErrorContext) {
      const reporter = resolve();
      if (!reporter) return;
      const id = getIdentity?.();
      if (id?.sessionId) reporter.setContext({ sessionId: id.sessionId });
      if (id?.userId) reporter.setContext({ userId: id.userId });
      reporter.capture(error, {
        kind: 'lens_error',
        ...(context?.feature ? { feature: context.feature } : {}),
        ...(context?.area ? { area: context.area } : {}),
        ...(context?.level ? { level: context.level } : {}),
        ...(context?.tags ? { tags: context.tags } : {}),
        ...(context?.extra ? { extra: context.extra } : {}),
      });
    },
    addPrivateBreadcrumb(breadcrumb) {
      resolve()?.addBreadcrumb(breadcrumb);
    },
    startReplay() {
      // Session replay is intentionally disabled in OpenTV iframe to keep Sentry Team quota bounded.
    },
    stopReplay() {},
    async flush() {},
    createReactErrorHandlers: createCloudReactErrorHandlers,
  };
}
