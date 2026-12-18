// Unified browser observability layer for OpenDesign Cloud Web.
//
// Design invariants (aligned with OPEND-7622 / Feishu M3 spec):
//   1. Cloud mode (`identityMode === 'browser'` or `lens` config present) runs
//      exclusively on `@powerformer/lens/web` — PostHog is NOT loaded or written.
//   2. Local daemon / desktop mode (no `lens` and not `'browser'`) leaves Lens
//      completely dormant so existing PostHog + daemon telemetry has zero regression.
//   3. Without `WEB_SENTRY_DSN`, Sentry stays silent no-op while:
//      - W3C `traceparent` + `x-request-id` + `X-Tracert-*` still propagate on
//        strictly same-origin `/api/*` and `/auth/*` requests;
//      - React ErrorBoundary and uncaught browser errors emit a scrubbed,
//        deduplicated, session-capped `web_client_exception` event to Tracert.
//   4. `od-platform` shell mode is idempotent, never overwrites host globals,
//      never duplicates automatic PV/click tracking, and tears down cleanly.

import {
  sanitizeText,
  sanitizeUrl,
  shouldDropBrowserEvent,
  type ConsentState,
  type Properties,
  type SentryLikeEvent,
  type SentryLikeEventHint,
} from '@powerformer/lens';
import { createPostHogCompat, type PostHogCompatClient } from '@powerformer/lens/compat/posthog';
import { createWebLens, type WebLensClient, type WebLensConfig } from '@powerformer/lens/web';
import type { AnalyticsConfigResponse, WebLensPublicConfig } from '@open-design/contracts/analytics';
import {
  buildSameOriginCloudTargetRegexes,
  installCloudTraceFetch,
  isIsolatedPublicOrPreviewLocation,
  type CloudTraceHeaderOptions,
} from './cloud-trace';
import { scrubFilePath } from './scrub';
import { setCloudExceptionForwarder } from './error-tracking';
import { workbenchPathname } from '../platform/hosted-runtime';

export const WEB_CLIENT_EXCEPTION_EVENT = 'web_client_exception';
export const MAX_FALLBACK_EXCEPTIONS_PER_SESSION = 20;
export const FALLBACK_EXCEPTION_DEDUPE_WINDOW_MS = 60_000;

export type CloudExceptionSource =
  | 'react_error_boundary'
  | 'window_error'
  | 'unhandled_rejection'
  | 'handled_exception';

export interface WebClientExceptionPayload {
  readonly error_source: CloudExceptionSource;
  readonly error_name: string;
  readonly error_message: string;
  readonly route_path: string;
  readonly component_hint?: string;
  readonly app_release: string;
}

export interface CloudLensContextPatch {
  workspaceId?: string | null;
  workspaceRole?: string | null;
  projectId?: string | null;
  authMode?: string | null;
  hostKind?: 'desktop' | 'connect-script' | 'web' | null;
  shellMode?: 'standalone' | 'od-platform';
  locale?: string | null;
}

export interface CloudAuthSessionSync {
  authenticated: boolean;
  mode: string;
  credentialRevision?: string | null;
  /** Non-PII canonical app user ID supplied directly by a hosted shell, if available. */
  hostUserId?: string | null;
  /** Lazy resolver for the canonical cross-workspace `appUserId` (never `workspaceMemberId`). */
  resolveAppUserId?: () => Promise<string | null>;
}

export interface InitCloudWebLensOptions {
  appVersion?: string;
  locale?: string;
  hosted?: boolean;
  apiPrefix?: string | null;
  previewOrigin?: string | null;
  /** Optional host shell tracking callback used for hosted fallback exceptions without instantiating a second Tracert SDK. */
  hostedTrack?: (event: string, properties: Record<string, string>) => void;
  /** Optional custom factory for deterministic unit tests. */
  createLensImpl?: (config: WebLensConfig) => WebLensClient;
  /** Optional custom compat factory for deterministic unit tests. */
  createCompatImpl?: (lens: WebLensClient) => PostHogCompatClient;
}

// Keys that must NEVER be forwarded by automatic or manual cloud tracking
// (covers snake_case, kebab-case, and camelCase variants).
const SENSITIVE_PROP_KEY_RE =
  /(?:token|secret|password|passwd|authorization|cookie|api[_-]?key|access[_-]?key|private[_-]?key|write[_-]?key|credential|signature|email|prompt|raw[_-]?html|raw[_-]?body|input[_-]?value|text[_-]?content|el[_-]?text|\$el_text|attr__value|^(?:body|content)$)/i;

const TOKEN_END = '(?=$|[^A-Za-z0-9_-])';
const JWE_5_PART_RE = new RegExp(
  `\\beyJ[\\w-]+\\.[\\w-]*\\.[\\w-]+\\.[\\w-]+\\.[\\w-]+${TOKEN_END}`,
  'g',
);
const AMR_GRANT_RE = new RegExp(`\\bamr-grant-[A-Za-z0-9_-]+${TOKEN_END}`, 'g');

const SECRET_VALUE_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bod_mcp_[\w-]{16,}/g, '[REDACTED_MCP_TOKEN]'],
  [JWE_5_PART_RE, '[REDACTED_JWE]'],
  [/\/private\/[^\s"'<>?#]+/g, '/private/[REDACTED]'],
  [AMR_GRANT_RE, '[REDACTED_GRANT]'],
  [/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, '[REDACTED_JWT]'],
  [
    /\b(?:sk|pk|phc|phs|phx|pha|phr|ghp|gho|ghu|ghs|glpat|om_pat|sntrys|sntryu)_[A-Za-z0-9_-]{8,}\b/g,
    '[REDACTED_KEY]',
  ],
  [/\b(?:sk-[\w-]{8,}|github_pat_[\w]{12,}|AKIA[A-Z0-9]{16}|ASIA[A-Z0-9]{16})\b/g, '[REDACTED_KEY]'],
  [/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]'],
];

function redactCloudSecretsOnly(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRET_VALUE_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function stripUrlQueryAndHash(raw: string): string {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return redactCloudSecretsOnly(`${parsed.origin}${parsed.pathname}`);
    }
  } catch {
    // Fall through to sanitized strip below.
  }
  const clean = sanitizeUrl(raw);
  const stripped = clean.split('?', 1)[0]?.split('#', 1)[0] ?? clean;
  return redactCloudSecretsOnly(stripped);
}

const UUID_SEGMENT_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPAQUE_ID_SEGMENT_RE = /^[A-Za-z0-9_-]{16,}$/;
const NOISE_MESSAGE_RE = /ResizeObserver loop|AbortError|Script error\.?/i;
const EXTENSION_URL_RE = /^(?:chrome|moz|safari|safari-web|edge)-extension:\/\//i;
const STACK_URL_RE =
  /(?:https?|chrome-extension|moz-extension|safari-extension|safari-web-extension|edge-extension):\/\/[^\s)]+/gi;

interface CloudLensRuntime {
  lens: WebLensClient | null;
  compat: PostHogCompatClient | null;
  hostedTrack: ((event: string, properties: Record<string, string>) => void) | null;
  hasTracker: boolean;
  hasMonitor: boolean;
  hosted: boolean;
  apiPrefix: string | null;
  previewOrigin: string | null;
  release: string;
  configKey: string;
  excludeUrls: Array<string | RegExp>;
  userId: string | null;
  consent: ConsentState;
  fallbackCount: number;
  fallbackDedupe: Map<string, number>;
}

let runtime: CloudLensRuntime | null = null;
let isolatedOriginLatched = false;
let cloudModeDetected = false;
let pendingPreviewOrigin: string | null = null;
let pendingUserId: string | null | undefined = undefined;
let pendingContext: CloudLensContextPatch = {};
let pendingConsent: ConsentState | null = null;
let pendingAuthSession: CloudAuthSessionSync | null = null;
let resolvedAuthRevision: string | null = null;
let authResolveGeneration = 0;
let isCapturingCloudException = false;
let activeHostedListenersTeardown: (() => void) | null = null;
let hostedMountCount = 0;
let activeForwarderTeardown: (() => void) | null = null;
let activeForwarderCount = 0;
let standaloneTeardown: (() => void) | null = null;
let standaloneConfigKey: string | null = null;
let standaloneMountCount = 0;
let standaloneEverMounted = false;
let cachedStandaloneConfig: {
  cfg: AnalyticsConfigResponse;
  options: Omit<InitCloudWebLensOptions, 'hosted'>;
} | null = null;

/**
 * Returns true when `/api/analytics/config` indicates OpenDesign Cloud Web
 * (`identityMode === 'browser'` or explicit `lens` config).
 */
export function isCloudAnalyticsConfig(
  cfg: AnalyticsConfigResponse | null | undefined,
): boolean {
  if (!cfg) return false;
  return cfg.identityMode === 'browser' || Boolean(cfg.lens);
}

/** True once the current browser session has been identified as cloud mode. */
export function isCloudLensModeActive(): boolean {
  return cloudModeDetected;
}

/** Latches silent isolation (e.g. `403 PREVIEW_ORIGIN_ISOLATED`). */
export function markCloudObservabilityIsolated(): void {
  isolatedOriginLatched = true;
  disposeCloudWebLens();
}

export function isCloudObservabilityIsolated(): boolean {
  return isolatedOriginLatched || isIsolatedPublicOrPreviewLocation();
}

/**
 * Checks whether a 403 `/api/analytics/config` response indicates preview-origin
 * isolation (failing closed when body has no explicit non-preview error code).
 */
export async function isPreviewOriginIsolatedResponse(res: Response): Promise<boolean> {
  if (res.status !== 403) return false;
  try {
    const body = (await res.clone().json()) as { error?: unknown; code?: unknown } | null;
    const code = typeof body?.error === 'string'
      ? body.error
      : typeof body?.code === 'string'
        ? body.code
        : null;
    if (code && code !== 'PREVIEW_ORIGIN_ISOLATED') return false;
  } catch {
    // Non-JSON or empty 403 body on `/api/analytics/config` fails closed to isolated.
  }
  return true;
}

function scrubStringValue(raw: string): string {
  let text = sanitizeText(raw);
  const pathScrubbed = scrubFilePath(text);
  if (typeof pathScrubbed === 'string') text = pathScrubbed;
  for (const [pattern, replacement] of SECRET_VALUE_PATTERNS) {
    text = text.replace(pattern, replacement);
  }
  // Strip query strings and hash fragments from any embedded URLs or rewritten app:// paths.
  text = text.replace(/https?:\/\/[^\s"'<>()]+/gi, (match: string) =>
    stripUrlQueryAndHash(match),
  );
  text = text.replace(/(app:\/\/[^\s"'<>()?#]+)[?#][^\s"'<>()]*/gi, '$1');
  return text;
}

/**
 * Recursively strips sensitive keys, URL query strings, credentials, and local
 * filesystem paths from outgoing Tracert event properties (important when
 * Lens auto-tracking is enabled globally).
 */
export function scrubCloudProperties(
  input: Record<string, unknown> | undefined,
  depth = 0,
): Record<string, unknown> | undefined {
  if (!input || depth > 4) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (
      key === '$el_text' ||
      key === 'el_text' ||
      key === 'attr__value' ||
      SENSITIVE_PROP_KEY_RE.test(key)
    ) {
      continue;
    }
    if (typeof value === 'string') {
      out[key] = /^https?:\/\//i.test(value)
        ? stripUrlQueryAndHash(value)
        : scrubStringValue(value);
    } else if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
      out[key] = value;
    } else if (Array.isArray(value)) {
      const cleaned = value
        .slice(0, 20)
        .map((item) => {
          if (typeof item === 'string') return scrubStringValue(item);
          if (typeof item === 'number' || typeof item === 'boolean' || item === null) {
            return item;
          }
          if (item && typeof item === 'object') {
            return scrubCloudProperties(item as Record<string, unknown>, depth + 1);
          }
          return undefined;
        })
        .filter((item) => item !== undefined);
      out[key] = cleaned;
    } else if (typeof value === 'object') {
      const nested = scrubCloudProperties(value as Record<string, unknown>, depth + 1);
      if (nested && Object.keys(nested).length > 0) {
        out[key] = nested;
      }
    }
  }
  return out;
}

/** Normalizes browser pathname for low-cardinality, token-free exception reporting. */
export function normalizeRoutePath(pathname?: string | null): string {
  let raw = pathname ?? null;
  if (raw == null && typeof window !== 'undefined') {
    try {
      raw = workbenchPathname();
    } catch {
      raw = window.location?.pathname ?? '/';
    }
  }
  raw = raw ?? '/';
  const withoutQuery = raw.split('?', 1)[0]?.split('#', 1)[0] ?? '/';
  if (!withoutQuery || withoutQuery === '/') return '/';
  const rawSegments = withoutQuery.split('/').filter(Boolean).slice(0, 12);
  const segments: string[] = [];
  for (let i = 0; i < rawSegments.length; i += 1) {
    const segment = rawSegments[i]!;
    if (segments[i - 1] === 'private') {
      segments.push(':token');
      continue;
    }
    if (
      UUID_SEGMENT_RE.test(segment) ||
      /^\d{4,}$/.test(segment) ||
      OPAQUE_ID_SEGMENT_RE.test(segment) ||
      segment.startsWith('eyJ') ||
      (segment.length >= 24 && segment.split('.').length >= 3)
    ) {
      segments.push(':id');
      continue;
    }
    segments.push(segment.slice(0, 48));
  }
  return `/${segments.join('/')}`;
}

function extractComponentHint(componentStack: string | undefined): string | undefined {
  if (!componentStack) return undefined;
  const match = /^\s*at\s+([A-Za-z0-9_$.]{1,64})\b/m.exec(componentStack);
  return match?.[1];
}

function extractErrorDetails(error: unknown, fallbackMessage?: string): {
  name: string;
  message: string;
  stack: string;
} {
  if (error instanceof Error) {
    return {
      name: (error.name || 'Error').slice(0, 64),
      message: error.message || fallbackMessage || 'Unknown error',
      stack: typeof error.stack === 'string' ? error.stack : '',
    };
  }
  if (typeof error === 'string') {
    return {
      name: 'Error',
      message: error || fallbackMessage || 'Unknown error',
      stack: '',
    };
  }
  return {
    name: 'NonError',
    message: fallbackMessage || 'Unknown error',
    stack: '',
  };
}

function isUrlFromOrigin(rawUrl: string, targetOrigin: string): boolean {
  try {
    return new URL(rawUrl).origin === targetOrigin;
  } catch {
    return false;
  }
}

function isIgnorableCloudException(
  error: unknown,
  details: { name: string; message: string; stack: string },
  previewOrigin: string | null,
  filename?: string,
): boolean {
  if (details.name === 'AbortError' || NOISE_MESSAGE_RE.test(details.message)) {
    return true;
  }
  if (filename) {
    if (EXTENSION_URL_RE.test(filename)) return true;
    if (previewOrigin && isUrlFromOrigin(filename, previewOrigin)) return true;
  }
  if (details.stack) {
    const urls = details.stack.match(STACK_URL_RE) ?? [];
    if (urls.length > 0 && urls.every((url) => EXTENSION_URL_RE.test(url))) {
      return true;
    }
    if (previewOrigin && urls.length > 0 && urls.every((url) => isUrlFromOrigin(url, previewOrigin))) {
      return true;
    }
  }
  return shouldDropBrowserEvent(
    {
      message: details.message,
      exception: { values: [{ type: details.name, value: details.message }] },
    },
    { originalException: error },
    { previewOrigin },
  );
}

function scrubSentryEventInPlace(
  event: SentryLikeEvent,
  hint?: SentryLikeEventHint,
): SentryLikeEvent | null {
  const activePreviewOrigin = runtime?.previewOrigin ?? pendingPreviewOrigin;
  if (
    shouldDropBrowserEvent(event, hint, {
      previewOrigin: activePreviewOrigin,
      extraIgnoreUrls: runtime?.excludeUrls,
    })
  ) {
    return null;
  }
  if (typeof event.message === 'string') {
    event.message = scrubStringValue(event.message);
  }
  if (typeof event.transaction === 'string') {
    event.transaction = normalizeRoutePath(event.transaction);
  }
  if (typeof event.culprit === 'string') {
    event.culprit = scrubStringValue(event.culprit);
  }
  if (event.exception?.values) {
    for (const item of event.exception.values) {
      if (typeof item.type === 'string') item.type = scrubStringValue(item.type);
      if (typeof item.value === 'string') item.value = scrubStringValue(item.value);
      if (item.stacktrace?.frames) {
        for (const frame of item.stacktrace.frames) {
          if (typeof frame.filename === 'string') frame.filename = scrubStringValue(frame.filename);
          if (typeof frame.abs_path === 'string') frame.abs_path = scrubStringValue(frame.abs_path);
        }
      }
    }
  }
  if (event.request) {
    if (typeof event.request.url === 'string') {
      event.request.url = stripUrlQueryAndHash(event.request.url);
    }
    if (event.request.query_string !== undefined) {
      delete event.request.query_string;
    }
  }
  if (Array.isArray(event.breadcrumbs)) {
    for (const crumb of event.breadcrumbs) {
      if (typeof crumb.message === 'string') crumb.message = scrubStringValue(crumb.message);
      if (crumb.data && typeof crumb.data === 'object') {
        crumb.data = scrubCloudProperties(crumb.data) ?? {};
      }
    }
  }
  if (event.tags && typeof event.tags === 'object') {
    event.tags = scrubCloudProperties(event.tags) ?? {};
  }
  if (event.extra && typeof event.extra === 'object') {
    event.extra = scrubCloudProperties(event.extra) ?? {};
  }
  return event;
}

function buildConfigKey(
  lensCfg: WebLensPublicConfig | undefined,
  hosted: boolean,
  apiPrefix: string | null,
): string {
  return JSON.stringify({
    hosted,
    apiPrefix,
    app: lensCfg?.app ?? null,
    env: lensCfg?.environment ?? null,
    release: lensCfg?.release ?? null,
    scopeId: lensCfg?.scopeId ?? null,
    spmA: lensCfg?.tracker?.spmA ?? null,
    endpoint: lensCfg?.tracker?.endpoint ?? null,
    dsn: lensCfg?.monitor?.dsn ?? null,
    tracesSampleRate: lensCfg?.monitor?.tracesSampleRate ?? null,
  });
}

function resolveTraceHeaderOptions(): CloudTraceHeaderOptions {
  return {
    apiPrefix: runtime?.apiPrefix ?? null,
    excludeUrls: runtime?.excludeUrls ?? [],
    getPropagationHeaders: () => {
      if (!runtime?.lens || runtime.consent === 'denied') return {};
      return runtime.lens.getPropagationHeaders();
    },
  };
}

/** Exposes active cloud trace header options (used by `shell/frame-runtime.ts`). */
export function getCloudTraceHeaderOptions(
  overrides: Partial<CloudTraceHeaderOptions> = {},
): CloudTraceHeaderOptions {
  const base = resolveTraceHeaderOptions();
  return {
    ...base,
    ...overrides,
    apiPrefix: overrides.apiPrefix ?? base.apiPrefix,
  };
}

function acquireCloudExceptionForwarder(): () => void {
  activeForwarderCount += 1;
  if (!activeForwarderTeardown) {
    activeForwarderTeardown = setCloudExceptionForwarder((error, meta) =>
      captureCloudException(error, meta),
    );
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeForwarderCount = Math.max(0, activeForwarderCount - 1);
    if (activeForwarderCount === 0 && activeForwarderTeardown) {
      activeForwarderTeardown();
      activeForwarderTeardown = null;
    }
  };
}

/**
 * Initializes (or updates idempotently) the Cloud Web Lens runtime from the
 * runtime `/api/analytics/config` payload. Safe to call in both standalone
 * cloud web and `od-platform` shell modes; returns a teardown callback that
 * cleanly unregisters consumers when a hosted mount unmounts.
 */
export function initCloudWebLens(
  cfg: AnalyticsConfigResponse | null | undefined,
  options: InitCloudWebLensOptions = {},
): () => void {
  if (isCloudObservabilityIsolated()) {
    return () => undefined;
  }
  if (!isCloudAnalyticsConfig(cfg)) {
    return () => undefined;
  }

  cloudModeDetected = true;
  const hosted = options.hosted === true;
  const apiPrefix = options.apiPrefix ?? null;
  const effectivePreviewOrigin = options.previewOrigin ?? pendingPreviewOrigin ?? null;
  const lensCfg = cfg?.lens;
  const release = lensCfg?.release || options.appVersion || '0.0.0';
  const nextKey = buildConfigKey(lensCfg, hosted, apiPrefix);

  if (runtime && runtime.configKey === nextKey) {
    if (options.hostedTrack) {
      runtime.hostedTrack = options.hostedTrack;
    }
    if (effectivePreviewOrigin && runtime.previewOrigin !== effectivePreviewOrigin) {
      registerCloudPreviewOrigin(effectivePreviewOrigin);
    }
    if (options.locale) {
      syncCloudLensContext({ locale: options.locale });
    }
    const releaseTrace = installCloudTraceFetch(resolveTraceHeaderOptions);
    const releaseForwarder = acquireCloudExceptionForwarder();
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      releaseForwarder();
      releaseTrace();
    };
  }

  const excludeUrls: Array<string | RegExp> = [];
  if (lensCfg?.tracker?.endpoint) excludeUrls.push(lensCfg.tracker.endpoint);
  if (effectivePreviewOrigin) excludeUrls.push(effectivePreviewOrigin);

  // In od-platform hosted shell mode, the parent shell owns both Tracert and
  // Sentry SDK lifecycles; do NOT instantiate a second Tracert or Sentry SDK
  // inside the iframe (which would duplicate tracking and install unremovable
  // window.fetch / XHR / PerformanceObserver / pagehide hooks). Hosted mode
  // uses ref-counted trace propagation + removable error listeners -> host.track.
  const hasTracker = !hosted && Boolean(lensCfg?.tracker?.spmA);
  const hasMonitor = !hosted && Boolean(lensCfg?.monitor?.dsn);
  let lens: WebLensClient | null = null;
  let compat: PostHogCompatClient | null = null;

  if (hasTracker || hasMonitor) {
    const createLens = options.createLensImpl ?? createWebLens;
    const createCompat =
      options.createCompatImpl ??
      ((instance: WebLensClient) => createPostHogCompat(instance, { attachToWindow: false }));
    const sameOriginTargets = buildSameOriginCloudTargetRegexes({ apiPrefix });

    const webLensConfig: WebLensConfig = {
      app: lensCfg?.app || 'open-design-cloud-web',
      environment: lensCfg?.environment || cfg?.env || 'production',
      release,
      ...(lensCfg?.scopeId ? { scopeId: lensCfg.scopeId } : {}),
      consent: 'granted',
      tracker: hasTracker
        ? {
            spmA: lensCfg!.tracker!.spmA,
            ...(lensCfg!.tracker!.endpoint ? { endpoint: lensCfg!.tracker!.endpoint } : {}),
            features: {
              pageViews: { mode: 'history' },
              webPerformance: true,
              // Centralized in `installCloudTraceFetch` to emit W3C traceparent
              // + x-request-id + X-Tracert-* in one same-origin allowlist pass.
              httpPropagation: false,
              autoClick: true,
              autoExpo: true,
              autoSubmit: true,
              autoChange: true,
              autoDeadClick: true,
              spmPre: true,
            },
            // Scrub native Tracert auto-instrumentation events (autoClick text,
            // autoDeadClick, page_view URLs/paths) in addition to Lens beforeTrack.
            extraConfig: {
              beforeSend: (draft: {
                properties?: Record<string, unknown>;
                context?: {
                  page?: { url?: string; path?: string; canonicalPath?: string };
                };
              }) => {
                if (!draft || typeof draft !== 'object') return draft;
                const next = { ...draft };
                if (next.properties && typeof next.properties === 'object') {
                  next.properties = scrubCloudProperties(next.properties) ?? {};
                }
                if (next.context?.page) {
                  const page = { ...next.context.page };
                  if (typeof page.url === 'string') page.url = stripUrlQueryAndHash(page.url);
                  if (typeof page.path === 'string') page.path = normalizeRoutePath(page.path);
                  if (typeof page.canonicalPath === 'string') {
                    page.canonicalPath = normalizeRoutePath(page.canonicalPath);
                  }
                  next.context = { ...next.context, page };
                }
                return next;
              },
            },
          }
        : false,
      monitor: hasMonitor
        ? {
            dsn: lensCfg!.monitor!.dsn,
            tracesSampleRate: lensCfg!.monitor!.tracesSampleRate ?? 0.1,
            replay: false,
            tracePropagationTargets: sameOriginTargets,
            extraIgnoreUrls: excludeUrls,
            captureHttpErrors: {
              enabled: true,
              targets: sameOriginTargets,
              statusCodes: [[500, 599]],
              excludeUrls: [/\/auth\/session(?:$|\?)/, /\/api\/auth\/session(?:$|\?)/],
            },
            beforeSend: (event, hint) => scrubSentryEventInPlace(event, hint),
            ...(effectivePreviewOrigin ? { previewOrigin: effectivePreviewOrigin } : {}),
          }
        : false,
      beforeTrack: (event, props) => ({
        event,
        properties: scrubCloudProperties(props as Record<string, unknown> | undefined) as
          | Properties
          | undefined,
      }),
    };

    try {
      lens = createLens(webLensConfig);
      compat = createCompat(lens);
      lens.setContext(
        {
          hostKind: 'web',
          shellMode: 'standalone',
          ...(options.locale ? { locale: options.locale } : {}),
        },
        { scope: 'session' },
      );
    } catch {
      lens = null;
      compat = null;
    }
  }

  const initialConsent = pendingConsent ?? runtime?.consent ?? 'granted';
  const initialUserId = pendingUserId !== undefined ? pendingUserId : (runtime?.userId ?? null);

  runtime = {
    lens,
    compat,
    hostedTrack: hosted ? (options.hostedTrack ?? null) : null,
    hasTracker: Boolean(lens && hasTracker),
    hasMonitor: Boolean(lens && hasMonitor),
    hosted,
    apiPrefix,
    previewOrigin: effectivePreviewOrigin,
    release,
    configKey: nextKey,
    excludeUrls,
    userId: initialUserId,
    consent: initialConsent,
    fallbackCount: runtime?.fallbackCount ?? 0,
    fallbackDedupe: runtime?.fallbackDedupe ?? new Map(),
  };

  if (runtime.consent === 'denied' && lens) {
    lens.setConsent('denied');
  }
  if (runtime.userId && lens) {
    lens.identify(runtime.userId);
  }
  if (lens && Object.keys(pendingContext).length > 0) {
    applyContextPatchToLens(lens, pendingContext);
  }
  maybeResolveStandaloneAppUserId();

  // Always install ref-counted lightweight W3C traceparent + x-request-id +
  // X-Tracert-* propagation on same-origin `/api/` and `/auth/` even when
  // WEB_SENTRY_DSN (or WEB_TRACERT_SPMA) is not configured.
  const releaseTrace = installCloudTraceFetch(resolveTraceHeaderOptions);
  const releaseForwarder = acquireCloudExceptionForwarder();

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    releaseForwarder();
    releaseTrace();
  };
}

/**
 * Ref-counted standalone mount handle used by `AnalyticsProvider`. Ensures
 * React StrictMode / layout unmount-and-remount cleanly restores `window.fetch`
 * tracing and cloud exception forwarding from the cached cloud config.
 */
export function acquireStandaloneCloudMount(): () => void {
  standaloneEverMounted = true;
  standaloneMountCount += 1;
  if (cachedStandaloneConfig && !standaloneTeardown && !isCloudObservabilityIsolated()) {
    const { cfg, options } = cachedStandaloneConfig;
    standaloneTeardown = initCloudWebLens(cfg, { ...options, hosted: false });
    standaloneConfigKey = buildConfigKey(cfg.lens, false, options.apiPrefix ?? null);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    standaloneMountCount = Math.max(0, standaloneMountCount - 1);
    if (standaloneMountCount === 0) {
      releaseStandaloneCloudLens();
    }
  };
}

/**
 * Idempotent standalone initializer called from `analytics/client.ts` so both
 * `bootstrapExceptionTracking` and `getAnalyticsClient` share one active mount
 * handle without inflating ref-counts, while `AnalyticsProvider` manages mount
 * lifecycle via `acquireStandaloneCloudMount()`.
 */
export function registerStandaloneCloudLens(
  cfg: AnalyticsConfigResponse | null | undefined,
  options: Omit<InitCloudWebLensOptions, 'hosted'> = {},
): void {
  if (isCloudObservabilityIsolated() || !isCloudAnalyticsConfig(cfg) || !cfg) return;
  cachedStandaloneConfig = { cfg, options };
  if (standaloneEverMounted && standaloneMountCount === 0) {
    // Provider already unmounted while `/api/analytics/config` was in flight;
    // keep config cached so a subsequent remount activates immediately.
    return;
  }
  const nextKey = buildConfigKey(cfg.lens, false, options.apiPrefix ?? null);
  if (standaloneTeardown && standaloneConfigKey === nextKey) {
    if (options.locale) syncCloudLensContext({ locale: options.locale });
    return;
  }
  if (standaloneTeardown) {
    standaloneTeardown();
    standaloneTeardown = null;
    standaloneConfigKey = null;
  }
  standaloneTeardown = initCloudWebLens(cfg, { ...options, hosted: false });
  standaloneConfigKey = nextKey;
}

/** Re-activates cached standalone Cloud Lens if settled (e.g. after remount). */
export function ensureStandaloneCloudLensActive(locale?: string): void {
  if (isCloudObservabilityIsolated() || !cachedStandaloneConfig) return;
  if (standaloneEverMounted && standaloneMountCount === 0) return;
  if (!standaloneTeardown) {
    const { cfg, options } = cachedStandaloneConfig;
    const mergedOptions = locale ? { ...options, locale } : options;
    cachedStandaloneConfig = { cfg, options: mergedOptions };
    standaloneTeardown = initCloudWebLens(cfg, { ...mergedOptions, hosted: false });
    standaloneConfigKey = buildConfigKey(cfg.lens, false, mergedOptions.apiPrefix ?? null);
    return;
  }
  if (locale) syncCloudLensContext({ locale });
}

/** Tears down the active standalone Cloud Lens handle (called on provider unmount). */
export function releaseStandaloneCloudLens(): void {
  if (!standaloneTeardown) return;
  const teardown = standaloneTeardown;
  standaloneTeardown = null;
  standaloneConfigKey = null;
  teardown();
}

/**
 * Installs idempotent, ref-counted `window.error` & `unhandledrejection`
 * listeners for `od-platform` shell iframe mounts (which bypass `client-app.tsx`)
 * and removes them completely when the last hosted mount unmounts.
 */
export function attachHostedCloudErrorListeners(): () => void {
  if (typeof window === 'undefined' || isCloudObservabilityIsolated()) {
    return () => undefined;
  }
  hostedMountCount += 1;
  if (!activeHostedListenersTeardown) {
    const onError = (event: ErrorEvent) => {
      captureCloudException(event.error ?? event.message, {
        source: 'window_error',
        message: event.message || 'Uncaught error',
        filename: typeof event.filename === 'string' ? event.filename : undefined,
      });
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      captureCloudException(event.reason, {
        source: 'unhandled_rejection',
        message:
          typeof event.reason === 'string'
            ? event.reason
            : 'Unhandled promise rejection',
      });
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    activeHostedListenersTeardown = () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    hostedMountCount = Math.max(0, hostedMountCount - 1);
    if (hostedMountCount === 0 && activeHostedListenersTeardown) {
      activeHostedListenersTeardown();
      activeHostedListenersTeardown = null;
    }
  };
}

/** Routes a legacy product event through the Cloud Lens compat shim (Tracert-only). */
export function captureCloudEvent(
  event: string,
  properties: Record<string, unknown>,
  options?: { insertId?: string; requestId?: string | null },
): boolean {
  if (!cloudModeDetected || isCloudObservabilityIsolated()) return false;
  if (!runtime?.compat || !runtime.hasTracker || runtime.consent === 'denied') {
    return true; // Claimed by cloud mode; silently no-op when tracker is unconfigured.
  }
  const scrubbed = scrubCloudProperties({
    ...properties,
    ...(options?.insertId ? { event_id: options.insertId } : {}),
    ...(options?.requestId ? { request_id: options.requestId } : {}),
  });
  try {
    runtime.compat.capture(event, scrubbed as Properties | undefined);
  } catch {
    // Telemetry must never break product code.
  }
  return true;
}

function applyContextPatchToLens(lens: WebLensClient, patch: CloudLensContextPatch): void {
  const clean: Record<string, unknown> = {};
  if (patch.workspaceId !== undefined) clean.workspaceId = patch.workspaceId;
  if (patch.workspaceRole !== undefined) clean.workspaceRole = patch.workspaceRole;
  if (patch.projectId !== undefined) clean.projectId = patch.projectId;
  if (patch.authMode !== undefined) clean.authMode = patch.authMode;
  if (patch.hostKind !== undefined) clean.hostKind = patch.hostKind;
  if (patch.shellMode !== undefined) clean.shellMode = patch.shellMode;
  if (patch.locale !== undefined) clean.locale = patch.locale;
  if (Object.keys(clean).length === 0) return;
  try {
    lens.setContext(clean, { scope: 'session' });
  } catch {
    // Best-effort.
  }
}

/** Updates cloud consent state (`granted` | `denied`) across Lens tracker & monitor. */
export function setCloudLensConsent(granted: boolean): void {
  const next: ConsentState = granted ? 'granted' : 'denied';
  pendingConsent = next;
  if (!runtime) return;
  runtime.consent = next;
  try {
    if (runtime.compat) {
      if (granted) runtime.compat.opt_in_capturing();
      else runtime.compat.opt_out_capturing();
    } else {
      runtime.lens?.setConsent(next);
    }
  } catch {
    // Best-effort.
  }
}

function maybeResolveStandaloneAppUserId(): void {
  const session = pendingAuthSession;
  if (!session || !session.authenticated || session.mode !== 'oidc') return;
  if (isCloudObservabilityIsolated()) return;
  if (!runtime || runtime.hosted || (!runtime.hasTracker && !runtime.hasMonitor)) return;
  const revKey = session.credentialRevision?.trim() || '__oidc__';
  if (resolvedAuthRevision === revKey) return;
  if (resolvedAuthRevision !== null) {
    // Credential changed; clear stale account identity before resolving the new one.
    setCloudLensUserId(null);
  }
  if (!session.resolveAppUserId) return;
  const gen = ++authResolveGeneration;
  void session
    .resolveAppUserId()
    .then((appUserId) => {
      if (gen !== authResolveGeneration || isCloudObservabilityIsolated()) return;
      resolvedAuthRevision = revKey;
      setCloudLensUserId(appUserId?.trim() || null);
    })
    .catch(() => {
      // Best-effort: never fail product auth flow if status lookup fails.
    });
}

/**
 * Synchronizes cloud authentication state to canonical `appUserId` (never
 * workspace-scoped `workspaceMemberId`, so switching personal/team workspaces
 * keeps one continuous user identity matching desktop and backend `cloud-api`).
 *
 * Only invokes `resolveAppUserId` when standalone Cloud Lens is actively
 * enabled, avoiding unnecessary network requests in uninstrumented builds/tests.
 */
export function syncCloudAuthSession(session: CloudAuthSessionSync): void {
  pendingAuthSession = session;
  if (!session.authenticated || session.mode !== 'oidc') {
    authResolveGeneration += 1;
    resolvedAuthRevision = null;
    setCloudLensUserId(null);
    return;
  }
  const hostUserId = session.hostUserId?.trim() || null;
  if (hostUserId) {
    authResolveGeneration += 1;
    resolvedAuthRevision = session.credentialRevision?.trim() || '__host__';
    setCloudLensUserId(hostUserId);
    return;
  }
  maybeResolveStandaloneAppUserId();
}

/** Synchronizes non-PII opaque user identity with Cloud Lens (resets on logout). */
export function setCloudLensUserId(userId: string | null): void {
  const normalized = userId?.trim() || null;
  pendingUserId = normalized;
  if (!runtime) return;
  if (runtime.userId === normalized) return;
  runtime.userId = normalized;
  try {
    if (normalized) {
      runtime.compat?.identify(normalized);
    } else {
      runtime.compat?.reset();
    }
  } catch {
    // Best-effort.
  }
}

/** Synchronizes low-cardinality, non-PII workspace / route context with Cloud Lens. */
export function syncCloudLensContext(patch: CloudLensContextPatch): void {
  pendingContext = { ...pendingContext, ...patch };
  if (!runtime?.lens) return;
  applyContextPatchToLens(runtime.lens, patch);
}

/** Records a dynamically observed preview origin so Sentry/fallback filters ignore it. */
export function registerCloudPreviewOrigin(origin: string | null | undefined): void {
  const trimmed = origin?.trim();
  if (!trimmed) return;
  pendingPreviewOrigin = trimmed;
  if (!runtime) return;
  runtime.previewOrigin = trimmed;
  if (!runtime.excludeUrls.includes(trimmed)) {
    runtime.excludeUrls.push(trimmed);
  }
}

/**
 * Captures a cloud frontend exception:
 * - When Sentry monitor is configured: forwards to `lens.captureError` (no Tracert duplicate).
 * - When Sentry DSN is absent and Tracert is configured: emits strictly scrubbed,
 *   deduplicated (60s), session-capped (20) `web_client_exception` event to Tracert.
 * - Returns `true` when cloud mode owns this exception (suppressing legacy PostHog fallback).
 */
export function captureCloudException(
  error: unknown,
  meta: {
    source: CloudExceptionSource;
    message?: string;
    componentStack?: string;
    filename?: string;
    nowMs?: number;
  },
): boolean {
  if (!cloudModeDetected) return false;
  if (isCapturingCloudException) return true;
  if (isCloudObservabilityIsolated() || !runtime || runtime.consent === 'denied') {
    return true;
  }

  isCapturingCloudException = true;
  try {
    const details = extractErrorDetails(error, meta.message);
    if (isIgnorableCloudException(error, details, runtime.previewOrigin, meta.filename)) {
      return true;
    }

    if (runtime.hasMonitor && runtime.lens) {
      // When Sentry monitor is active, `@sentry/browser`'s default
      // `globalHandlersIntegration` already captures `window.onerror` and
      // `window.onunhandledrejection` directly; avoid sending duplicates.
      if (meta.source === 'window_error' || meta.source === 'unhandled_rejection') {
        return true;
      }
      try {
        const componentHint = extractComponentHint(meta.componentStack);
        if (meta.source === 'react_error_boundary') {
          runtime.lens
            .createReactErrorHandlers()
            .onCaughtError(error, { componentStack: meta.componentStack });
        } else {
          runtime.lens.captureError(error, {
            area: meta.source,
            tags: {
              error_source: meta.source,
              ...(componentHint ? { component_hint: componentHint } : {}),
            },
          });
        }
      } catch {
        // Best-effort.
      }
      return true;
    }

    // Fallback path when WEB_SENTRY_DSN is not configured: emit scrubbed & bounded
    // summary to Tracert (or via the parent shell host in hosted mode) so
    // frontend crashes are never completely invisible.
    const canEmitViaLens = Boolean(runtime.hasTracker && runtime.lens);
    const canEmitViaHost = Boolean(runtime.hosted && runtime.hostedTrack);
    if (!canEmitViaLens && !canEmitViaHost) {
      return true;
    }

    if (runtime.fallbackCount >= MAX_FALLBACK_EXCEPTIONS_PER_SESSION) {
      return true;
    }

    const scrubbedName = scrubStringValue(details.name).slice(0, 64) || 'Error';
    const scrubbedMessage = scrubStringValue(details.message).slice(0, 200) || 'Unknown error';
    const routePath = normalizeRoutePath();
    const componentHint = extractComponentHint(meta.componentStack);
    const signature = `${meta.source}|${scrubbedName}|${scrubbedMessage}|${routePath}`;
    const now = meta.nowMs ?? Date.now();
    const lastSeen = runtime.fallbackDedupe.get(signature);
    if (lastSeen !== undefined && now - lastSeen < FALLBACK_EXCEPTION_DEDUPE_WINDOW_MS) {
      return true;
    }

    // Keep dedupe map bounded so pathological unique messages cannot leak memory.
    if (runtime.fallbackDedupe.size >= 100) {
      const oldestKey = runtime.fallbackDedupe.keys().next().value;
      if (oldestKey !== undefined) runtime.fallbackDedupe.delete(oldestKey);
    }
    runtime.fallbackDedupe.set(signature, now);
    runtime.fallbackCount += 1;

    const payload: WebClientExceptionPayload = {
      error_source: meta.source,
      error_name: scrubbedName,
      error_message: scrubbedMessage,
      route_path: routePath,
      ...(componentHint ? { component_hint: componentHint } : {}),
      app_release: runtime.release,
    };

    try {
      if (canEmitViaLens && runtime.lens) {
        runtime.lens.track(
          WEB_CLIENT_EXCEPTION_EVENT,
          payload as unknown as Properties,
        );
      } else if (canEmitViaHost && runtime.hostedTrack) {
        const activeWorkspaceId =
          typeof pendingContext.workspaceId === 'string' && pendingContext.workspaceId.trim()
            ? pendingContext.workspaceId.trim()
            : undefined;
        const hostProps: Record<string, string> = {
          error_source: payload.error_source,
          error_name: payload.error_name,
          error_message: payload.error_message,
          route_path: payload.route_path,
          app_release: payload.app_release,
          ...(payload.component_hint ? { component_hint: payload.component_hint } : {}),
          ...(activeWorkspaceId ? { workspace_id: activeWorkspaceId } : {}),
        };
        runtime.hostedTrack(WEB_CLIENT_EXCEPTION_EVENT, hostProps);
      }
    } catch {
      // Best-effort.
    }
    return true;
  } finally {
    isCapturingCloudException = false;
  }
}

/** Releases active Cloud Lens runtime & hosted error listeners. */
export function disposeCloudWebLens(): void {
  if (standaloneTeardown) {
    const teardown = standaloneTeardown;
    standaloneTeardown = null;
    standaloneConfigKey = null;
    teardown();
  }
  if (activeHostedListenersTeardown) {
    activeHostedListenersTeardown();
    activeHostedListenersTeardown = null;
  }
  hostedMountCount = 0;
  if (activeForwarderTeardown) {
    activeForwarderTeardown();
    activeForwarderTeardown = null;
  }
  activeForwarderCount = 0;
  runtime = null;
}

/** Test-only reset helper. */
export function resetCloudWebLensForTests(): void {
  disposeCloudWebLens();
  pendingPreviewOrigin = null;
  pendingUserId = undefined;
  pendingContext = {};
  pendingConsent = null;
  pendingAuthSession = null;
  resolvedAuthRevision = null;
  authResolveGeneration += 1;
  isCapturingCloudException = false;
  standaloneMountCount = 0;
  standaloneEverMounted = false;
  cachedStandaloneConfig = null;
  isolatedOriginLatched = false;
  cloudModeDetected = false;
}
