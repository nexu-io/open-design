import type * as SentryTypes from '@sentry/react';
import { AUTH_REQUEST, authSurfaceMounted, canShowAuthForm, protectAuthFetch } from './auth-privacy.ts';
import { cleanBrowserEnvelope, cleanRequestUrls, excludedSpan } from './browser-urls.ts';
import { createPageBundleFilter, PAGE_BUNDLE } from './page-bundles.ts';
import { renderCrashTags } from './render-crash.ts';
import type { ErrorInfo } from 'react';
import { sentryPlugin, type SentryBrowserSdkLike as LensSentrySdkLike } from '@powerformer/lens/plugins/sentry';
import {
  readBrowserObservabilityConfig,
  type BrowserObservabilityConfig,
} from './config.ts';
import {
  sanitizeText,
  shouldDropBrowserEvent,
  type SentryLikeEvent,
  type SentryLikeEventHint,
} from './sanitize.ts';

const MAX_QUEUED_BOOT_OPERATIONS = 50;
/** Per-session Sentry error cap tuned for Team-plan quota headroom without hiding real crashes. */
export const DEFAULT_MAX_ERRORS_PER_SESSION = 15;
/** Capture only unexpected 5xx server failures (excluding 4xx client states and 501 noise). */
export const SENTRY_CAPTURED_HTTP_STATUS_CODES: Array<[number, number]> = [[500, 500], [502, 599]];
// These API families can redirect to presigned storage. Trace headers attached
// on the first hop travel to the bucket and turn a simple GET into a preflight.
const storageRoutes = [
  /projects\/[^/?#]+\/(?:preview|sprite-sheet|image-thumbnail|thumbnail|renders\/file)/,
  /assets\/[^/?#]+\/versions\/[^/?#]+\/(?:file|thumbnail)/,
  /(?:render|exports)\/[^/?#]+\/(?:view|download)/,
  /project-archives\/[^/?#]+\/file/,
  /templates\/[^/?#]+\/(?:source|poster|preview)/,
  /template-source/,
].map(route => route.source).join('|');
const apiPrefix = '/(?:api|motion-api)/';
const storagePath = `${apiPrefix}(?:${storageRoutes})(?=[/?#]|$)`;
/** Shared RegExp matching API paths that redirect to presigned object storage (must not receive custom trace/session headers). */
export const PRESIGNED_STORAGE_REDIRECT_PATH_PATTERN = new RegExp(
  `^(?:https?://[^/?#]+)?${storagePath}`,
  'i',
);

export interface SentryBrowserSdkLike {
  init: typeof SentryTypes.init;
  breadcrumbsIntegration?: typeof SentryTypes.breadcrumbsIntegration;
  browserTracingIntegration: typeof SentryTypes.browserTracingIntegration;
  captureException: typeof SentryTypes.captureException;
  captureReactException: typeof SentryTypes.captureReactException;
  reactErrorHandler: typeof SentryTypes.reactErrorHandler;
  setUser: typeof SentryTypes.setUser;
  setTag: typeof SentryTypes.setTag;
  setContext: typeof SentryTypes.setContext;
  addBreadcrumb: typeof SentryTypes.addBreadcrumb;
  flush: typeof SentryTypes.flush;
  metrics: typeof SentryTypes.metrics;
  getIsolationScope?: typeof SentryTypes.getIsolationScope;
  withScope?: typeof SentryTypes.withScope;
}

export interface InitBrowserObservabilityOptions {
  readonly publicBase?: { readonly assetPrefix: string; readonly pagePrefix: string } | null;
  readonly config?: BrowserObservabilityConfig | null;
  readonly sdk?: SentryBrowserSdkLike;
  readonly loader?: () => Promise<SentryBrowserSdkLike>;
}

export type ProductDomain =
  | 'opentv'
  | 'game'
  | 'design'
  | 'motion'
  | 'agent'
  | 'media'
  | 'platform';

export interface ObservabilityContextPatch {
  readonly userId?: string | null;
  readonly workspaceId?: string | null;
  readonly workspaceRole?: string | null;
  readonly projectId?: string | null;
  readonly sessionId?: string | null;
  readonly tracertSessionId?: string | null;
  readonly scopeId?: string | null;
  readonly page?: string | null;
  readonly domain?: ProductDomain | null;
  readonly authMode?: string | null;
  readonly hostKind?: 'desktop' | 'connect-script' | 'web' | null;
  readonly shellVersion?: string | null;
  readonly hostPlatform?: string | null;
  readonly releaseChannel?: string | null;
}

export interface CaptureExceptionContext {
  readonly area?: string;
  readonly tags?: Record<string, string>;
  readonly extra?: Record<string, unknown>;
}

export interface PerformanceMetricOptions {
  readonly unit?: 'millisecond' | 'second' | 'none' | 'ratio';
  readonly attributes?: Record<string, string | number | boolean>;
}

export interface ObservabilityBreadcrumbInput {
  readonly category: string;
  readonly message?: string;
  readonly level?: 'info' | 'warning' | 'error';
  readonly data?: Record<string, string | number | boolean>;
}

type QueuedOperation =
  | { readonly kind: 'exception'; readonly error: unknown; readonly context: CaptureExceptionContext }
  | { readonly kind: 'render_crash'; readonly event: SentryTypes.ErrorEvent }
  | {
      readonly kind: 'react_boundary';
      readonly error: Error;
      readonly componentStack?: string;
      readonly boundaryName: string;
    }
  | { readonly kind: 'metric'; readonly name: string; readonly value: number; readonly options: PerformanceMetricOptions }
  | { readonly kind: 'breadcrumb'; readonly breadcrumb: ObservabilityBreadcrumbInput };

let activeSdk: SentryBrowserSdkLike | null = null;
let studioBase: InitBrowserObservabilityOptions['publicBase'];
let renderCrashClient: ReturnType<typeof SentryTypes.init>;
let activeMonitorReset: (() => void) | null = null;
let activeConfig: BrowserObservabilityConfig | null = null;
let enabled = false;
let loadPromise: Promise<boolean> | null = null;
let pendingContext: ObservabilityContextPatch = {};
let queuedOperations: QueuedOperation[] = [];
let removeEarlyBootListeners: (() => void) | null = null;
let bootEpoch = 0;
let liveIdentityProvider: (() => { userId: string | null; sessionId: string | null; anonymousId: string | null }) | null = null;
let currentStudioPage: string | null = null;
let currentProductDomain: ProductDomain | null = null;

const UUID_SEGMENT_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const PREVIEW_CREDENTIAL_RE = /(?:om_pt_[\w-]+\.[\w-]+|om_pl_[\w-]{43})/g;
const EMAIL_SEGMENT_RE = /\/[^/?#]*(?:@|%40)[^/?#]*/gi;
const DYNAMIC_ROUTE_SEGMENT_RE =
  /\/(projects|canvases|canvas|storyboard|interactive|stories|releases|remake|adapt|materials|jobs|sessions|nodes|assets|templates|skills|plugins|agent|super-agent|chats|runs|games|brand-kit|editor|play|versions|r|scenarios|model-hub|model-overview|creators|collections|auth)\/(?!:id(?:\/|$))[^/?#]+/gi;
const KNOWN_STUDIO_ROUTE_SEGMENTS = new Set([
  'design',
  'motion',
  'cinema',
  'sound',
  'shorts',
  'marketing',
  'ads',
  'explainer',
  '3d',
  'game',
  'tv',
]);
const KNOWN_DESIGN_ROUTE_SEGMENTS = new Set([
  'projects',
  'raw',
  'editor',
  'prototype',
  'mobile-app',
  'deck',
  'document',
  'poster',
  'web-clone',
  'live-artifact',
  'webgl',
]);
const KNOWN_EXPLORE_SUBROUTES = new Set([
  'community',
  'product',
  'templates',
  'all',
  'motion',
  'game',
  'design',
  'tv',
  'video',
  'image',
  'audio',
]);
const KNOWN_SETTINGS_SUBROUTES = new Set([
  'account',
  'subscription',
  'providers',
  'models',
  'local',
  'general',
  'appearance',
  'privacy',
  'about',
  'help',
  'mcp',
  'channels',
  'brand-kit',
]);
const KNOWN_ROUTE_ROOTS = new Set([
  '',
  'studios',
  'apps',
  'opentv',
  'opentv-app',
  'tv',
  'game',
  'design',
  'motion',
  'agent',
  'super-agent',
  'odi',
  'channels',
  'create',
  'cinema',
  'sound',
  'audio',
  'open',
  'explore',
  'settings',
  'mcp-setup',
  'brand-kit',
  'assets',
  'skills',
  'plugins',
  'templates',
  'models',
  'model-hub',
  'model-overview',
  'scenarios',
  'workflows',
  'editor',
  'short-drama',
  'auth',
  'r',
  '404',
]);
const MAX_OBSERVABILITY_ROUTE_LENGTH = 120;

function extractRawPathname(rawPath?: string | null): string | undefined {
  if (typeof rawPath !== 'string') return undefined;
  const trimmed = rawPath.trim();
  if (!trimmed) return undefined;
  let pathname = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      pathname = new URL(trimmed).pathname;
    } catch {
      pathname = trimmed.split(/[?#]/, 1)[0];
    }
  } else {
    pathname = trimmed.split(/[?#]/, 1)[0];
  }
  if (!pathname.startsWith('/')) return undefined;
  return pathname.replace(/\/{2,}/g, '/');
}

/**
 * Strips origins, queries, fragments, emails, preview credentials, UUIDs, and
 * dynamic entity slugs, folding unknown/404 paths so route tags stay low-cardinality
 * and strictly free of PII or user-defined identifiers.
 */
export function normalizeObservabilityRoute(
  rawPath?: string | null,
  options?: { readonly surface?: string | null },
): string | undefined {
  if (options?.surface?.trim().toLowerCase() === 'not_found') return '/404';
  const pathname = extractRawPathname(rawPath);
  if (!pathname) return undefined;
  // On merged-site deployments all Studio paths are mounted under `/studio/...`;
  // validate the actual application root after stripping the optional `/studio` prefix
  // so unknown paths like `/studio/<arbitrary-404>` fold cleanly to `/:unknown`.
  const effectivePath = pathname.replace(/^\/studio(?=\/|$)/i, '') || '/';
  const effectiveFirstSegment = effectivePath.split('/')[1]?.toLowerCase() ?? '';
  if (!KNOWN_ROUTE_ROOTS.has(effectiveFirstSegment)) return '/:unknown';
  let normalized = pathname
    .replace(PREVIEW_CREDENTIAL_RE, ':id')
    .replace(EMAIL_SEGMENT_RE, '/:id')
    .replace(UUID_SEGMENT_RE, ':id')
    .replace(
      /^((?:\/studio)?\/explore)\/([^/?#]+)/i,
      (_match, prefix: string, seg: string) =>
        KNOWN_EXPLORE_SUBROUTES.has(seg.toLowerCase()) ? `${prefix}/${seg}` : `${prefix}/:id`,
    )
    .replace(
      /^((?:\/studio)?\/settings)\/([^/?#]+)/i,
      (_match, prefix: string, seg: string) =>
        KNOWN_SETTINGS_SUBROUTES.has(seg.toLowerCase()) ? `${prefix}/${seg}` : `${prefix}/:id`,
    )
    .replace(
      /^((?:\/studio)?\/studios)\/([^/?#]+)((?:\/[^?#]*)?)/i,
      (_match, prefix: string, seg: string, rest: string) =>
        KNOWN_STUDIO_ROUTE_SEGMENTS.has(seg.toLowerCase())
          ? `${prefix}/${seg}${rest}`
          : `${prefix}/:id`,
    )
    .replace(
      /^((?:\/studio)?\/design)\/([^/?#]+)((?:\/[^?#]*)?)/i,
      (_match, prefix: string, seg: string, rest: string) => {
        if (!KNOWN_DESIGN_ROUTE_SEGMENTS.has(seg.toLowerCase())) return `${prefix}/:id`;
        const tail = rest.replace(/^\//, '');
        if (!tail) return `${prefix}/${seg}`;
        const [, ...remaining] = tail.split('/');
        return remaining.length > 0
          ? `${prefix}/${seg}/:id/${remaining.join('/')}`
          : `${prefix}/${seg}/:id`;
      },
    )
    // Studio model hub routes keep the literal `hub` segment while redacting the model slug:
    // `/studio/models/hub/<slug>` -> `/studio/models/hub/:id`.
    .replace(
      /^((?:\/studio)?\/models\/hub)(?:\/([^?#]+))?/i,
      (_match, prefix: string, tail: string | undefined) => (tail ? `${prefix}/:id` : prefix),
    )
    // Direct model overview routes (`/models/<slug>`, `/studio/models/<slug>`) redact the model segment.
    .replace(
      /^((?:\/studio)?\/models)\/(?!hub(?:\/|$))[^/?#]+/i,
      (_match, prefix: string) => `${prefix}/:id`,
    );
  // Loop so adjacent dynamic segments (e.g. /editor/my-proj/versions/v2) both normalize.
  for (let i = 0; i < 4; i += 1) {
    const next = normalized.replace(DYNAMIC_ROUTE_SEGMENT_RE, '/$1/:id');
    if (next === normalized) break;
    normalized = next;
  }
  const trimmed = normalized.replace(/\/+$/, '') || '/';
  return trimmed.slice(0, MAX_OBSERVABILITY_ROUTE_LENGTH);
}

function domainFromPathname(rawPath?: string | null): ProductDomain | null {
  const pathname = extractRawPathname(rawPath)?.toLowerCase();
  if (!pathname) return null;
  const stripped = pathname.replace(/^\/studio(?=\/|$)/, '') || '/';
  if (/^\/(?:tv|studios\/tv|opentv(?:-app)?|short-drama|apps\/drama-ad|api\/opentv)(?:\/|$)/.test(stripped)) {
    return 'opentv';
  }
  if (/^\/(?:game|studios\/game|apps\/game)(?:\/|$)/.test(stripped)) {
    return 'game';
  }
  if (/^\/(?:design|studios\/design|brand-kit|settings\/brand-kit|motion-api\/design|create\/(?:text-to-image|image-[^/]+))(?:\/|$)/.test(stripped)) {
    return 'design';
  }
  if (/^\/(?:motion|studios\/motion|editor)(?:\/|$)/.test(stripped)) {
    return 'motion';
  }
  if (/^\/(?:agent|super-agent|odi)(?:\/|$)/.test(stripped)) {
    return 'agent';
  }
  if (/^\/(?:create|cinema|sound|audio|ads|studios\/ads)(?:\/|$)/.test(stripped)) {
    return 'media';
  }
  if (/^\/(?:explore|settings|channels|assets|skills|plugins|templates|models|model-hub|model-overview|scenarios|workflows|mcp-setup|404)(?:\/|$)/.test(stripped)) {
    return 'platform';
  }
  return null;
}

function explicitDomainFromSurface(rawSurface?: string | null): ProductDomain | null {
  const surface = rawSurface?.trim().toLowerCase() ?? '';
  if (!surface) return null;
  if (surface === 'tv' || surface === 'opentv' || surface === 'short_drama') return 'opentv';
  if (surface === 'game' || surface === 'game_studio') return 'game';
  if (surface === 'design' || surface === 'design_scene' || surface === 'brand-kit' || surface === 'settings:brand-kit') {
    return 'design';
  }
  if (surface === 'motion' || surface === 'editor') return 'motion';
  if (surface === 'agent' || surface === 'super_agent' || surface === 'odi') return 'agent';
  if (surface === 'creative_studio' || surface === 'cinema' || surface === 'ads') return 'media';
  return null;
}

function platformDomainFromSurface(rawSurface?: string | null): ProductDomain | null {
  const surface = rawSurface?.trim().toLowerCase() ?? '';
  if (!surface) return null;
  if (
    surface === 'explore' ||
    surface === 'not_found' ||
    surface === 'assets' ||
    surface === 'skills' ||
    surface === 'plugins' ||
    surface === 'mcp' ||
    surface === 'model_hub' ||
    surface === 'model_overview' ||
    surface === 'scenario_hub' ||
    surface === 'scenario' ||
    surface === 'apps' ||
    surface.startsWith('settings:')
  ) {
    return 'platform';
  }
  return null;
}

function domainFromPage(rawPage?: string | null): ProductDomain | null {
  const page = rawPage?.trim().toLowerCase() ?? '';
  if (!page) return null;
  if (page === 'tv' || page === 'short_drama' || page === 'opentv') return 'opentv';
  if (page === 'game' || page === 'game_studio') return 'game';
  if (page === 'design_scene' || page === 'design' || page === 'settings:brand-kit') return 'design';
  if (page === 'motion' || page === 'editor') return 'motion';
  if (page === 'agent' || page === 'super_agent' || page === 'odi') return 'agent';
  if (page === 'creative_studio' || page === 'cinema') return 'media';
  return 'platform';
}

/**
 * Maps Studio / mounted-app routes, boundary surfaces, and pages onto a fixed
 * low-cardinality business-domain enum for single-project Sentry routing.
 * Precedence:
 * 1. Explicit domain-owned boundary surface (keeps KeepAlive background slots accurate).
 * 2. Live pathname (beats stale scope/page state during route transitions & shared chrome).
 * 3. Explicit platform-owned boundary surface (e.g. explore/settings/not_found).
 * 4. Page state fallback, defaulting to `platform`.
 */
export function resolveProductDomain(hints?: {
  readonly page?: string | null;
  readonly pathname?: string | null;
  readonly surface?: string | null;
}): ProductDomain {
  const byOwnedSurface = explicitDomainFromSurface(hints?.surface);
  if (byOwnedSurface) return byOwnedSurface;
  const byPath = domainFromPathname(hints?.pathname);
  if (byPath) return byPath;
  const byPlatformSurface = platformDomainFromSurface(hints?.surface);
  if (byPlatformSurface) return byPlatformSurface;
  const byPage = domainFromPage(hints?.page);
  if (byPage) return byPage;
  return 'platform';
}

export function registerObservabilityIdentityProvider(
  provider: (() => { userId: string | null; sessionId: string | null; anonymousId: string | null }) | null,
): void {
  liveIdentityProvider = provider;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Keep the i flag so Sentry uses this target directly instead of rebuilding it from source.
class TraceTarget extends RegExp {
  override test(url: string): boolean {
    return !AUTH_REQUEST.test(url) && super.test(url);
  }
}

function resolveTracePropagationTargets(
  config: BrowserObservabilityConfig,
): Array<string | RegExp> {
  if (config.tracePropagationTargets && config.tracePropagationTargets.length > 0) {
    // Sentry tests custom strings as substrings, against the full URL and,
    // for same-origin requests, the pathname. Exclude redirects in both forms.
    return config.tracePropagationTargets.map(target => new TraceTarget(
      `^(?!(?:https?://[^/?#]+)?${storagePath}).*${escapeRegExp(target)}`, 'i',
    ));
  }
  // A pathname target matches only same-origin requests in the browser SDK.
  return [new TraceTarget(`^(?!${storagePath})${apiPrefix}`, 'i')];
}

function resolveBrowserAppName(): string {
  const rawProduct =
    typeof globalThis !== 'undefined'
      ? (globalThis as { __OM_SOURCE_PRODUCT__?: unknown }).__OM_SOURCE_PRODUCT__
      : undefined;
  const sourceProduct = typeof rawProduct === 'string' ? rawProduct.trim() : '';
  const product = sourceProduct === 'openmotion' || sourceProduct === 'opengame' ? sourceProduct : 'opengame';
  return `${product}-cloud-web`;
}

function isEmbeddedPresentation(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('embed') === '1';
  } catch {
    return false;
  }
}

function enqueueOperation(op: QueuedOperation): void {
  if (authSurfaceMounted() || queuedOperations.length >= MAX_QUEUED_BOOT_OPERATIONS) return;
  queuedOperations.push(op);
}

function applyContextToSdk(sdk: SentryBrowserSdkLike, patch: ObservabilityContextPatch): void {
  if ('userId' in patch) {
    const id = patch.userId?.trim();
    sdk.setUser(id ? { id } : null);
  }
  if ('workspaceId' in patch) {
    sdk.setTag('workspace_id', patch.workspaceId?.trim() || undefined);
  }
  if ('workspaceRole' in patch) {
    sdk.setTag('workspace_role', patch.workspaceRole?.trim() || undefined);
  }
  if ('projectId' in patch) {
    sdk.setTag('project_id', patch.projectId?.trim() || undefined);
  }
  if ('authMode' in patch) {
    sdk.setTag('auth_mode', patch.authMode?.trim() || undefined);
  }
  if ('page' in patch) {
    const normalizedPage = patch.page?.trim() || undefined;
    currentStudioPage = normalizedPage ?? null;
    sdk.setTag('studio_page', normalizedPage);
    if (!('domain' in patch)) {
      const pathname = typeof window !== 'undefined' ? window.location?.pathname : undefined;
      currentProductDomain = resolveProductDomain({ page: normalizedPage, pathname });
      sdk.setTag('product_domain', currentProductDomain);
    }
  }
  if ('domain' in patch) {
    currentProductDomain = patch.domain ?? null;
    sdk.setTag('product_domain', patch.domain ?? undefined);
  }
  if ('hostKind' in patch) {
    sdk.setTag('host_kind', patch.hostKind?.trim() || undefined);
  }
  if ('shellVersion' in patch) {
    sdk.setTag('shell_version', patch.shellVersion?.trim() || undefined);
  }
  if ('hostPlatform' in patch) {
    sdk.setTag('host_platform', patch.hostPlatform?.trim() || undefined);
  }
  if ('releaseChannel' in patch) {
    sdk.setTag('release_channel', patch.releaseChannel?.trim() || undefined);
  }
  if ('sessionId' in patch) {
    sdk.setContext(
      'studio_session',
      patch.sessionId?.trim() ? { session_id: patch.sessionId.trim() } : null,
    );
  }
  if ('tracertSessionId' in patch) {
    sdk.setTag('session_id', patch.tracertSessionId?.trim() || undefined);
  }
  if ('scopeId' in patch) {
    sdk.setTag('scope_id', patch.scopeId?.trim() || undefined);
  }
}

function captureScopedReactBoundaryException(
  sdk: SentryBrowserSdkLike,
  error: Error,
  componentStack: string | undefined,
  boundaryName: string,
): string | undefined {
  if (typeof sdk.withScope === 'function') {
    let eventId: string | undefined;
    sdk.withScope((scope) => {
      scope.setTag('error_boundary', boundaryName);
      eventId = sdk.captureReactException(error, { componentStack });
    });
    return eventId;
  }
  // Fallback for minimal SDK stubs without `withScope`: clear the global tag in `finally`
  // so subsequent unrelated events never inherit `error_boundary` and bypass noise filters.
  sdk.setTag('error_boundary', boundaryName);
  try {
    return sdk.captureReactException(error, { componentStack });
  } finally {
    sdk.setTag('error_boundary', undefined);
  }
}

function replayQueuedOperations(sdk: SentryBrowserSdkLike): void {
  const contextSnapshot = pendingContext;
  pendingContext = {};
  if (Object.keys(contextSnapshot).length > 0) {
    applyContextToSdk(sdk, contextSnapshot);
  }

  const pending = queuedOperations;
  queuedOperations = [];
  for (const op of pending) {
    try {
      if (op.kind === 'breadcrumb') {
        sdk.addBreadcrumb({
          category: op.breadcrumb.category,
          ...(op.breadcrumb.message ? { message: sanitizeText(op.breadcrumb.message) } : {}),
          ...(op.breadcrumb.level ? { level: op.breadcrumb.level } : {}),
          ...(op.breadcrumb.data ? { data: op.breadcrumb.data } : {}),
        });
      } else if (op.kind === 'metric') {
        sdk.metrics.distribution(op.name, op.value, {
          ...(op.options.unit ? { unit: op.options.unit } : {}),
          ...(op.options.attributes ? { attributes: op.options.attributes } : {}),
        });
      } else if (op.kind === 'render_crash') {
        void sendRenderCrash(op.event);
      } else if (op.kind === 'react_boundary') {
        captureScopedReactBoundaryException(sdk, op.error, op.componentStack, op.boundaryName);
      } else if (op.kind === 'exception') {
        captureSdkException(sdk, op.error, op.context);
      }
    } catch {
      // Never allow buffered telemetry replay to throw.
    }
  }
}

function installEarlyBootListeners(): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const onError = (event: ErrorEvent) => {
    const err = event.error instanceof Error ? event.error : new Error(event.message || 'Unhandled error');
    enqueueOperation({ kind: 'exception', error: err, context: { area: 'early_boot_error' } });
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    const err = event.reason instanceof Error ? event.reason : new Error(String(event.reason));
    enqueueOperation({ kind: 'exception', error: err, context: { area: 'early_boot_rejection' } });
  };
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}

function initializeSdkInstance(
  sdk: SentryBrowserSdkLike,
  config: BrowserObservabilityConfig,
  allowEvent: ReturnType<typeof createPageBundleFilter>,
): boolean {
  try {
    // Delegate Sentry initialization to Lens `sentryPlugin` so `propagateTraceparent: true`,
    // `/t/events` anti-loop filtering, PII scrubbing, session error quota, and live `session_id`
    // linkage are enabled uniformly by default, while also preserving OpenGame's preview-path
    // suppression on transactions (`beforeSendTransaction`).
    const privateDocument = typeof document !== 'undefined' && canShowAuthForm(document);
    const wrappedSdk: SentryBrowserSdkLike = {
      ...sdk,
      browserTracingIntegration(options) {
        // These Sentry metrics include DOM selectors. Tracert keeps the numeric vitals.
        return sdk.browserTracingIntegration(privateDocument
          ? { ...options, webVitals: { ignore: ['inp', 'lcp', 'cls'] } }
          : options);
      },
      init(initOptions) {
        const prevBeforeSendTransaction = initOptions.beforeSendTransaction;
        const resolvedErrorSampleRate =
          typeof config.errorSampleRate === 'number' && Number.isFinite(config.errorSampleRate)
            ? Math.min(1, Math.max(0, config.errorSampleRate))
            : undefined;
        // Perform non-fatal error sampling before Lens's `initOptions.beforeSend` charges its
        // per-session error quota (`maxErrorsPerSession = 15`), and keep SDK `sampleRate` at 1
        // when enabled so Sentry v11 (`Client._processEvent` when `session.status === "ok"`)
        // neither double-samples nor burns session quota on sampled-out handled errors.
        const sdkSampleRate =
          resolvedErrorSampleRate !== undefined ? (resolvedErrorSampleRate <= 0 ? 0 : 1) : undefined;
        renderCrashClient = sdk.init({
          ...initOptions,
          ...(sdkSampleRate !== undefined ? { sampleRate: sdkSampleRate } : {}),
          dataCollection: { ...initOptions.dataCollection, urlQueryParams: false },
          beforeSendSpan(span) {
            const accepted = initOptions.beforeSendSpan ? initOptions.beforeSendSpan(span) : span;
            if (!accepted) {
              Object.assign(span, { [excludedSpan]: true });
              return accepted;
            }
            return cleanRequestUrls(accepted);
          },
          beforeBreadcrumb(crumb, hint) {
            if (authSurfaceMounted()) return null;
            return cleanRequestUrls(initOptions.beforeBreadcrumb ? initOptions.beforeBreadcrumb(crumb, hint) : crumb);
          },
          beforeSend(event, hint) {
            // Drop auth surfaces, browser noise, and duplicate bundle failures before Lens charges its session quota.
            if (authSurfaceMounted() || AUTH_REQUEST.test(event.request?.url ?? '') ||
                (typeof event.extra?.url === 'string' && AUTH_REQUEST.test(event.extra.url))) {
              return null;
            }
            if (shouldDropBrowserEvent(
              event as unknown as SentryLikeEvent,
              hint as SentryLikeEventHint,
              { previewOrigin: config.previewOrigin },
            )) {
              return null;
            }
            if (!allowEvent(event)) return null;
            const bypassSampling =
              Boolean(
                hint &&
                  typeof hint === 'object' &&
                  '__bypassErrorSampleRate' in hint &&
                  (hint as { __bypassErrorSampleRate?: unknown }).__bypassErrorSampleRate === true,
              );
            if (!bypassSampling && resolvedErrorSampleRate !== undefined) {
              if (
                resolvedErrorSampleRate <= 0 ||
                (resolvedErrorSampleRate < 1 && Math.random() >= resolvedErrorSampleRate)
              ) {
                return null;
              }
            }
            try {
              const existingTags = (event.tags ?? {}) as Record<string, unknown>;
              const hasExplicitBoundary =
                typeof existingTags.error_boundary === 'string' && existingTags.error_boundary.trim().length > 0;
              const livePathname = typeof window !== 'undefined' ? window.location?.pathname : undefined;
              const livePathDomain = !hasExplicitBoundary ? domainFromPathname(livePathname) : null;
              const hasProductDomain =
                typeof existingTags.product_domain === 'string' && existingTags.product_domain.trim().length > 0;
              // During React `startRouteTransition`, global scope tags can still hold the previous route's
              // domain while the next route's chunks or API requests fail; prefer live pathname domain then.
              if (livePathDomain && existingTags.product_domain !== livePathDomain) {
                event.tags = { ...event.tags, product_domain: livePathDomain };
              } else if (!hasProductDomain) {
                const pathname =
                  typeof event.transaction === 'string' && event.transaction.startsWith('/')
                    ? event.transaction
                    : typeof event.request?.url === 'string'
                      ? event.request.url
                      : livePathname;
                const derivedDomain =
                  currentProductDomain ?? resolveProductDomain({ page: currentStudioPage, pathname });
                event.tags = { ...event.tags, product_domain: derivedDomain };
              }
            } catch {
              // Domain enrichment must never disrupt event delivery.
            }
            const accepted = initOptions.beforeSend ? initOptions.beforeSend(event, hint) : event;
            const message = event.exception?.values?.[0]?.value;
            if (!isPreviewDiagnostic(event.tags?.area, message)) {
              return accepted;
            }
            // Rebuild after Lens so scope, stack URLs and envelope trace metadata stay out.
            return Promise.resolve(accepted).then(result => result && ({
              type: result.type,
              event_id: result.event_id,
              timestamp: result.timestamp,
              exception: { values: [{ type: 'Error', value: message }] },
              tags: { stage: result.tags?.stage },
              extra: { elapsedMs: result.extra?.elapsedMs },
            }));
          },
          beforeSendTransaction(event, hint) {
            if (AUTH_REQUEST.test(event.request?.url ?? '') || AUTH_REQUEST.test(event.transaction ?? '')) return null;
            if (shouldDropBrowserEvent(
              event as unknown as SentryLikeEvent,
              hint as SentryLikeEventHint,
              { previewOrigin: config.previewOrigin },
            )) {
              return null;
            }
            return typeof prevBeforeSendTransaction === 'function'
              ? prevBeforeSendTransaction(event, hint)
              : event;
          },
        });
        renderCrashClient?.on?.('beforeEnvelope', cleanBrowserEnvelope);
        return renderCrashClient;
      },
    };
    const previewExcludeUrls: Array<string | RegExp> = config.previewOrigin
      ? [config.previewOrigin]
      : [];
    const monitor = sentryPlugin({
      sdk: wrappedSdk as unknown as LensSentrySdkLike,
      dsn: config.dsn,
      tracesSampleRate: config.tracesSampleRate,
      maxErrorsPerSession: DEFAULT_MAX_ERRORS_PER_SESSION,
      tracePropagationTargets: resolveTracePropagationTargets(config),
      storageRedirectPaths: [PRESIGNED_STORAGE_REDIRECT_PATH_PATTERN],
      previewOrigin: config.previewOrigin ?? null,
      replay: false,
      extraIgnoreUrls: [AUTH_REQUEST],
      // Avoid installing the keypress listener in the first place.
      extraIntegrations: privateDocument && sdk.breadcrumbsIntegration
        ? [sdk.breadcrumbsIntegration({ dom: false })] : [],
      captureHttpErrors: {
        enabled: true,
        statusCodes: SENTRY_CAPTURED_HTTP_STATUS_CODES,
        ...(previewExcludeUrls.length > 0 ? { excludeUrls: previewExcludeUrls } : {}),
      },
      captureResourceErrors: {
        enabled: true,
        targets: [PAGE_BUNDLE],
        ...(previewExcludeUrls.length > 0 ? { excludeUrls: previewExcludeUrls } : {}),
      },
    });

    const previous = globalThis.window?.fetch;
    monitor.init({
      app: resolveBrowserAppName(),
      environment: config.environment,
      ...(config.release ? { release: config.release } : {}),
      consent: 'granted',
      getIdentity: () =>
        liveIdentityProvider?.() ?? { userId: null, sessionId: null, anonymousId: null },
    });

    protectAuthFetch(previous);
    sdk.setTag('app_surface', 'studio-web');
    sdk.setTag('deployment_mode', config.deploymentMode ?? 'cloud-container');
    if (config.appVersion) sdk.setTag('app_version', config.appVersion);
    sdk.setTag('embedded', isEmbeddedPresentation() ? 'true' : 'false');
    const initialPathname = typeof window !== 'undefined' ? window.location?.pathname : undefined;
    currentProductDomain = resolveProductDomain({ page: currentStudioPage, pathname: initialPathname });
    sdk.setTag('product_domain', currentProductDomain);

    activeSdk = sdk;
    activeMonitorReset = () => monitor.setConsent('denied');
    removeEarlyBootListeners?.();
    removeEarlyBootListeners = null;
    replayQueuedOperations(sdk);
    return true;
  } catch {
    removeEarlyBootListeners?.();
    removeEarlyBootListeners = null;
    enabled = false;
    activeConfig = null;
    activeSdk = null;
    renderCrashClient = undefined;
    activeMonitorReset = null;
    pendingContext = {};
    queuedOperations = [];
    return false;
  }
}

/**
 * Initializes Web Sentry from runtime-injected config (`window.__OPENMOTION_OBSERVABILITY__`)
 * or an explicitly supplied config object.
 *
 * When unconfigured (no DSN), returns `false` synchronously and never imports `@sentry/react`,
 * guaranteeing zero bundle download and zero network overhead for local/self-hosted users.
 * When configured, lazily code-splits and loads `@sentry/react` while buffering any early
 * errors, context tags, or metrics until initialization finishes.
 */
export function initBrowserObservability(
  options: InitBrowserObservabilityOptions = {},
): boolean {
  if (enabled) return true;
  studioBase = options.publicBase;

  const config =
    options.config !== undefined ? options.config : readBrowserObservabilityConfig();
  if (!config) return false;

  enabled = true;
  activeConfig = config;
  const currentEpoch = ++bootEpoch;
  const allowEvent = createPageBundleFilter();

  if (options.sdk) {
    const ok = initializeSdkInstance(options.sdk, config, allowEvent);
    loadPromise = Promise.resolve(ok);
    return ok;
  }

  removeEarlyBootListeners = installEarlyBootListeners();
  const loadSdk = options.loader ?? (() => import('@sentry/react'));
  let sdkPromise: Promise<SentryBrowserSdkLike>;
  try {
    sdkPromise = Promise.resolve(loadSdk());
  } catch (error) {
    sdkPromise = Promise.reject(error);
  }
  loadPromise = sdkPromise
    .then((sdk) => {
      if (currentEpoch !== bootEpoch || !enabled) return false;
      return initializeSdkInstance(sdk, config, allowEvent);
    })
    .catch(() => {
      if (currentEpoch !== bootEpoch) return false;
      removeEarlyBootListeners?.();
      removeEarlyBootListeners = null;
      enabled = false;
      activeConfig = null;
      activeSdk = null;
      pendingContext = {};
      queuedOperations = [];
      return false;
    });

  return true;
}

export function isBrowserObservabilityEnabled(): boolean {
  return enabled;
}

export function getActiveBrowserObservabilityConfig(): BrowserObservabilityConfig | null {
  return activeConfig;
}

export async function waitForBrowserObservabilityReady(): Promise<boolean> {
  if (!loadPromise) return activeSdk !== null;
  return loadPromise;
}

function isPreviewDiagnostic(area: unknown, message: unknown): message is string {
  return area === 'motion-preview' &&
    (message === 'Preview readiness timeout' || message === 'Preview first-frame media error');
}

function captureSdkException(sdk: SentryBrowserSdkLike, error: unknown, context: CaptureExceptionContext): string {
  const tags: Record<string, string> = { ...(context.tags ?? {}) };
  if (context.area) tags.area = context.area;
  const capture = () => sdk.captureException(error, {
    ...(Object.keys(tags).length > 0 ? { tags } : {}),
    ...(context.extra ? { extra: context.extra } : {}),
  });
  if (!(error instanceof Error && isPreviewDiagnostic(tags.area, error.message)) ||
      !sdk.withScope || !sdk.getIsolationScope) {
    return capture();
  }

  // Sentry v11 reads both scopes synchronously before beforeSend. The browser
  // shares its isolation scope, so restore its session as soon as capture returns.
  const isolation = sdk.getIsolationScope();
  return sdk.withScope(scope => {
    scope.setSession(undefined);
    const session = isolation.getSession();
    isolation.setSession(undefined);
    try {
      return capture();
    } finally {
      isolation.setSession(session);
    }
  });
}

export function captureBrowserException(
  error: unknown,
  context: CaptureExceptionContext = {},
): string | undefined {
  if (!enabled || authSurfaceMounted()) return undefined;
  if (!activeSdk) {
    enqueueOperation({ kind: 'exception', error, context });
    return undefined;
  }
  try {
    return captureSdkException(activeSdk, error, context);
  } catch {
    return undefined;
  }
}

function isStudioModule(url: string): boolean {
  return performance.getEntriesByName(url, 'resource').some(entry => {
    const { initiatorType, responseStatus } = entry as PerformanceResourceTiming;
    if (responseStatus && responseStatus !== 200 && responseStatus !== 304) return false;
    // An ordinary preload also produces a timing entry. Vite uses modulepreload.
    if (initiatorType === 'link') {
      return Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]'))
        .some(link => link.href === url);
    }
    // Dynamic imports have no script element. Exclude classic scripts.
    return initiatorType === 'script' && !Array.from(document.scripts)
      .some(script => script.src === url && script.type !== 'module');
  });
}

const MAX_STUDIO_CRASH_FRAMES = 5;
const STUDIO_MODULE_PATH_RE =
  /^(?:(?:\/studio|\/studio-assets\/game\/[\w.-]+)?\/(editor-assets)\/|(?:\/studio)?\/(opentv-app\/assets)\/)([\w.-]+-[\w-]{8}\.js)$/;
const DEBUG_ID_STACK_ASSET_RE =
  /(?:https?:\/\/[^/\s)]+)?(?:(?:\/studio|\/studio-assets\/game\/[\w.-]+)?\/(editor-assets)\/|(?:\/studio)?\/(opentv-app\/assets)\/)([\w.-]+\.js)/;
const BOUNDARY_SURFACE_RE = /^[a-z0-9][a-z0-9:_-]{0,63}$/i;
const COMPONENT_STACK_NAME_RE = /^\s*(?:at|in)\s+([A-Z][A-Za-z0-9_$]{0,63})(?:\s|$|\()/;
const REACT_MINIFIED_ERROR_RE = /\bMinified React error #(\d{1,4})\b/;

// A formatted stack can contain a previous, longer message. Even a matching
// header cannot distinguish that text from frames. Only use native call sites.
function nativeCrashSites(error: Error): NodeJS.CallSite[] {
  const readStack = Object.getOwnPropertyDescriptor(new Error(), 'stack')?.get;
  if (!readStack || Object.getOwnPropertyDescriptor(error, 'stack')?.get !== readStack) return [];
  const previous = Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace');
  if (previous && (!previous.configurable || !('value' in previous))) return [];
  if (Error.prepareStackTrace !== undefined) return [];

  let sites: NodeJS.CallSite[] = [];
  function restore() {
    if (previous) Object.defineProperty(Error, 'prepareStackTrace', previous);
    else Reflect.deleteProperty(Error, 'prepareStackTrace');
  }
  // V8 calls the formatter synchronously, only on the first stack read.
  // Restore it before delegating to V8's built-in string formatting.
  const collect = (value: Error, frames: NodeJS.CallSite[]) => {
    restore();
    if (value === error) sites = frames;
    return readStack.call(value);
  };
  Object.defineProperty(Error, 'prepareStackTrace', { configurable: true, value: collect });
  try {
    readStack.call(error);
  } finally {
    if (Object.getOwnPropertyDescriptor(Error, 'prepareStackTrace')?.value === collect) restore();
  }
  return sites;
}

interface StudioCrashFrame {
  readonly filename: string;
  readonly abs_path: string;
  readonly lineno: number;
  readonly colno: number;
  readonly in_app: true;
}

interface StudioCrashCapture {
  readonly site: string;
  readonly frames: readonly StudioCrashFrame[];
}

export interface StudioRenderCrashMeta {
  readonly surface?: string;
  readonly routeTemplate?: string;
  readonly keepAlive?: boolean;
  readonly componentStack?: string | null;
  readonly domain?: ProductDomain;
}

const studioCrashFrames = new WeakMap<object, StudioCrashCapture>();

/** Read before React logs the error. Only report once componentDidCatch commits. */
export function rememberStudioCrashFrame(error: unknown): void {
  try {
    if (!(error instanceof Error) || studioCrashFrames.has(error)) return;
    const sites = nativeCrashSites(error);
    if (sites.length === 0) return;
    const verified: StudioCrashFrame[] = [];
    let primarySite: string | undefined;
    for (const site of sites) {
      if (verified.length >= MAX_STUDIO_CRASH_FRAMES) break;
      if (!site || site.isEval() || site.isNative()) continue;
      const url = site.getFileName();
      const lineno = site.getLineNumber();
      const colno = site.getColumnNumber();
      if (!url || !lineno || !colno || !url.startsWith(location.origin + '/')) continue;
      const pathname = url.slice(location.origin.length);
      const match = STUDIO_MODULE_PATH_RE.exec(pathname);
      if (!match || !isStudioModule(url)) continue;
      const assetBucket = match[1] ?? match[2];
      const basename = match[3];
      if (!assetBucket || !basename) continue;
      // Canonicalize to `~/editor-assets/<file>` or `~/opentv-app/assets/<file>` so
      // frames align with `web-sourcemaps` (`--url-prefix "~"`) across root, `/studio`,
      // and split-prefix deploys without leaking host origin or mount paths.
      const canonicalPath = `~/${assetBucket}/${basename}`;
      if (!primarySite) primarySite = `${basename}:${lineno}:${colno}`;
      verified.push({
        filename: canonicalPath,
        abs_path: canonicalPath,
        lineno,
        colno,
        in_app: true,
      });
    }
    if (verified.length === 0 || !primarySite) return;
    // Sentry expects stacktrace frames oldest-first (throwing frame last).
    studioCrashFrames.set(error, {
      site: primarySite,
      frames: verified.reverse(),
    });
  } catch {
    // Unsupported engines, inaccessible stacks and unverified sites stay unknown.
  }
}

function collectStudioDebugMetaImages(
  frames: readonly StudioCrashFrame[],
): Array<{ readonly type: 'sourcemap'; readonly code_file: string; readonly debug_id: string }> | undefined {
  const debugMap = (globalThis as { _sentryDebugIds?: Record<string, string> })._sentryDebugIds;
  if (!debugMap || typeof debugMap !== 'object') return undefined;

  const idByPath = new Map<string, string>();
  const idByBasename = new Map<string, string>();
  for (const [stackText, debugId] of Object.entries(debugMap)) {
    if (typeof debugId !== 'string' || !debugId.trim()) continue;
    // The debug ID footer executes `(new Error()).stack` at module evaluation time,
    // so the topmost frame line in `stackText` identifies the owning chunk.
    let matchedPath: string | undefined;
    let matchedBasename: string | undefined;
    for (const line of stackText.split('\n')) {
      const m = DEBUG_ID_STACK_ASSET_RE.exec(line);
      const bucket = m?.[1] ?? m?.[2];
      const base = m?.[3];
      if (bucket && base) {
        matchedPath = `~/${bucket}/${base}`;
        matchedBasename = base;
        break;
      }
    }
    if (!matchedPath || !matchedBasename) continue;
    const trimmedId = debugId.trim();
    if (!idByPath.has(matchedPath)) idByPath.set(matchedPath, trimmedId);
    if (!idByBasename.has(matchedBasename)) idByBasename.set(matchedBasename, trimmedId);
  }
  if (idByPath.size === 0) return undefined;

  const seen = new Set<string>();
  const images: Array<{ readonly type: 'sourcemap'; readonly code_file: string; readonly debug_id: string }> = [];
  for (const frame of frames) {
    const codeFile = frame.abs_path;
    if (seen.has(codeFile)) continue;
    const basename = codeFile.slice(codeFile.lastIndexOf('/') + 1);
    const debugId = idByPath.get(codeFile) ?? idByBasename.get(basename);
    if (!debugId) continue;
    seen.add(codeFile);
    images.push({ type: 'sourcemap', code_file: codeFile, debug_id: debugId });
  }
  return images.length > 0 ? images : undefined;
}

function extractReactMinifiedErrorCode(error: unknown): string | undefined {
  try {
    if (error instanceof Error && typeof error.message === 'string') {
      return REACT_MINIFIED_ERROR_RE.exec(error.message)?.[1];
    }
  } catch {
    // Ignore hostile error getters.
  }
  return undefined;
}

function sanitizeBoundarySurface(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return BOUNDARY_SURFACE_RE.test(trimmed) ? trimmed : undefined;
}

function extractSafeComponentNames(componentStack: string | null | undefined): string[] {
  if (typeof componentStack !== 'string' || !componentStack) return [];
  const names: string[] = [];
  for (const line of componentStack.split('\n')) {
    if (names.length >= 8) break;
    const match = COMPONENT_STACK_NAME_RE.exec(line);
    if (match?.[1]) names.push(match[1]);
  }
  return names;
}

async function sendRenderCrash(event: SentryTypes.ErrorEvent): Promise<void> {
  try {
    const client = renderCrashClient;
    if (!client) return;
    const options = client.getOptions();
    // Fatal React render-boundary crashes capture at 100% whenever error reporting is enabled
    // (unified with OpenTV cloudSentry), while preserving errorSampleRate <= 0 as a hard kill-switch
    // and still enforcing Lens consent + session error quota via beforeSend.
    const rawSampleRate = activeConfig?.errorSampleRate ?? options.sampleRate;
    if (typeof rawSampleRate === 'number' && Number.isFinite(rawSampleRate) && rawSampleRate <= 0) {
      return;
    }
    // Sentry 11 runs beforeSend in captureEvent, upstream of sendEvent.
    // Apply Lens consent and quota once (bypassing non-fatal error sampling), then send only
    // the prepared event without scope attachments, session updates or consecutive deduplication.
    const allowed = await options.beforeSend?.(event, { __bypassErrorSampleRate: true } as never);
    if (allowed && client === renderCrashClient) client.sendEvent(event);
  } catch {
    // Reporting must never interrupt recovery or trigger another exception.
  }
}

/** Returns the same verified location for local diagnostics, even without a DSN. */
export function captureStudioRenderCrash(
  error: unknown,
  boundary: 'RouteErrorBoundary' | 'SettingsSurfaceBoundary' | 'SectionErrorBoundary',
  meta?: StudioRenderCrashMeta,
): string {
  const captured = error && typeof error === 'object' ? studioCrashFrames.get(error) : undefined;
  const site = captured ? captured.site : 'unknown';
  if (!enabled || !activeConfig) return site;
  try {
    const surface = sanitizeBoundarySurface(meta?.surface);
    const crash = renderCrashTags(error, studioBase?.pagePrefix);
    const errorName = crash.error_name === 'unknown' ? 'Error' : crash.error_name;
    const reactErrorCode = extractReactMinifiedErrorCode(error);
    const rawPathname = meta?.routeTemplate ?? (typeof window !== 'undefined' ? window.location?.pathname : undefined);
    // Preserve mounted route transactions and explicit boundary metadata.
    // Unscoped section failures use the generic route allowlist.
    const routeTemplate = meta?.routeTemplate || surface || (boundary === 'RouteErrorBoundary' && !studioBase?.pagePrefix)
      ? normalizeObservabilityRoute(rawPathname, { surface })
      : crash.route_template;
    const domain =
      meta?.domain ??
      resolveProductDomain({
        page: currentStudioPage,
        surface,
        pathname: rawPathname,
      });
    const componentNames = extractSafeComponentNames(meta?.componentStack);
    const debugImages = captured ? collectStudioDebugMetaImages(captured.frames) : undefined;
    const fingerprint = ['StudioRenderError', boundary];
    if (surface) fingerprint.push(surface);
    if (errorName !== 'Error') fingerprint.push(errorName);
    if (reactErrorCode) fingerprint.push(`react-${reactErrorCode}`);
    fingerprint.push(site);

    const detailSuffix =
      errorName !== 'Error' || reactErrorCode
        ? ` (${errorName}${reactErrorCode ? ` #${reactErrorCode}` : ''})`
        : '';
    const exceptionValue = `${boundary}${surface ? `:${surface}` : ''}${detailSuffix}`;

    const event: SentryTypes.ErrorEvent = {
      type: undefined,
      event_id: crypto.randomUUID().replaceAll('-', ''),
      timestamp: Date.now() / 1000,
      platform: 'javascript',
      level: 'error',
      environment: activeConfig.environment,
      release: activeConfig.release,
      ...(routeTemplate ? { transaction: routeTemplate } : {}),
      tags: {
        app: resolveBrowserAppName(),
        app_surface: 'studio-web',
        error_boundary: boundary,
        product_domain: domain,
        error_name: crash.error_name,
        error_category: crash.error_category,
        ...(surface ? { boundary_surface: surface } : {}),
        ...(routeTemplate ? { route_template: routeTemplate } : {}),
        ...(typeof meta?.keepAlive === 'boolean' ? { keep_alive: meta.keepAlive ? 'true' : 'false' } : {}),
        ...(reactErrorCode ? { react_error_code: reactErrorCode } : {}),
      },
      fingerprint,
      exception: { values: [{
        type: 'StudioRenderError',
        value: exceptionValue,
        mechanism: { type: 'react', handled: true },
        ...(captured && { stacktrace: { frames: [...captured.frames] } }),
      }] },
      ...(debugImages ? { debug_meta: { images: debugImages } } : {}),
      ...(componentNames.length > 0
        ? { contexts: { react_boundary: { component_names: componentNames } } }
        : {}),
    };
    if (activeSdk) void sendRenderCrash(event);
    else enqueueOperation({ kind: 'render_crash', event });
  } catch {
    // Even during lazy initialization, never queue the original exception.
  }
  return site;
}

/**
 * Intentionally reports through `sdk.captureReactException` so non-fatal
 * `config.errorSampleRate` sampling runs in `beforeSend` ahead of Lens's
 * per-session error quota rather than bypassing sampling like
 * `captureStudioRenderCrash`: all Studio routes and sections are already
 * covered by privacy-isolated `captureStudioRenderCrash`
 * (`RouteErrorBoundary` / `SettingsSurfaceBoundary` / `SectionErrorBoundary`),
 * which reports at 100% whenever `errorSampleRate > 0`. Keeping this boundary on
 * `captureReactException` preserves the full React `componentStack`, scope and
 * breadcrumbs, and pre-quota error sampling protection (notably for noisy
 * `ReactRootRecoverable` hydration/transition loops) while keeping SDK
 * `sampleRate: 1` when enabled (`0` when kill-switched) so Sentry v11 does not
 * burn session quota on sampled-out events.
 */
export function captureReactBoundaryError(
  error: Error,
  info: Pick<ErrorInfo, 'componentStack'>,
  boundaryName = 'StudioErrorBoundary',
): string | undefined {
  if (!enabled || authSurfaceMounted()) return undefined;
  if (!activeSdk) {
    enqueueOperation({
      kind: 'react_boundary',
      error,
      componentStack: info.componentStack ?? undefined,
      boundaryName,
    });
    return undefined;
  }
  try {
    return captureScopedReactBoundaryException(
      activeSdk,
      error,
      info.componentStack ?? undefined,
      boundaryName,
    );
  } catch {
    return undefined;
  }
}

/**
 * Returns React 19 `createRoot` callbacks for uncaught/recoverable errors.
 * Intentionally omits `onCaughtError` so errors already handled by `StudioErrorBoundary`
 * are reported once via `captureReactBoundaryError`.
 */
export function createReactRootErrorHandlers(): {
  onUncaughtError?: (error: unknown, errorInfo: ErrorInfo) => void;
  onRecoverableError?: (error: unknown, errorInfo: ErrorInfo) => void;
} {
  if (!enabled) return {};
  return {
    onUncaughtError(error: unknown, errorInfo: ErrorInfo) {
      const normalized = error instanceof Error ? error : new Error(String(error));
      captureReactBoundaryError(normalized, errorInfo, 'ReactRootUncaught');
    },
    onRecoverableError(error: unknown, errorInfo: ErrorInfo) {
      const normalized = error instanceof Error ? error : new Error(String(error));
      captureReactBoundaryError(normalized, errorInfo, 'ReactRootRecoverable');
    },
  };
}

/**
 * Updates non-PII contextual tags (never email, display name, or tokens).
 */
export function setObservabilityContext(patch: ObservabilityContextPatch): void {
  if (!enabled) return;
  if ('page' in patch) {
    const normalizedPage = patch.page?.trim() || undefined;
    currentStudioPage = normalizedPage ?? null;
    if (!('domain' in patch)) {
      const pathname = typeof window !== 'undefined' ? window.location?.pathname : undefined;
      currentProductDomain = resolveProductDomain({ page: normalizedPage, pathname });
    }
  }
  if ('domain' in patch) {
    currentProductDomain = patch.domain ?? null;
  }
  if (!activeSdk) {
    if ('page' in patch && !('domain' in patch)) {
      const { domain: _staleDomain, ...restPending } = pendingContext;
      pendingContext = { ...restPending, ...patch };
    } else {
      pendingContext = { ...pendingContext, ...patch };
    }
    return;
  }
  try {
    applyContextToSdk(activeSdk, patch);
  } catch {
    // Observability context updates must never disrupt editor execution.
  }
}

export function recordPerformanceMetric(
  name: string,
  value: number,
  options: PerformanceMetricOptions = {},
): void {
  if (!enabled || !Number.isFinite(value) || value < 0) return;
  if (!activeSdk) {
    enqueueOperation({ kind: 'metric', name, value, options });
    return;
  }
  try {
    activeSdk.metrics.distribution(name, value, {
      ...(options.unit ? { unit: options.unit } : {}),
      ...(options.attributes ? { attributes: options.attributes } : {}),
    });
  } catch {
    // Performance measurement must never break the caller.
  }
}

export function addObservabilityBreadcrumb(breadcrumb: ObservabilityBreadcrumbInput): void {
  if (!enabled || authSurfaceMounted()) return;
  if (!activeSdk) {
    enqueueOperation({ kind: 'breadcrumb', breadcrumb });
    return;
  }
  try {
    activeSdk.addBreadcrumb({
      category: breadcrumb.category,
      ...(breadcrumb.message ? { message: sanitizeText(breadcrumb.message) } : {}),
      ...(breadcrumb.level ? { level: breadcrumb.level } : {}),
      ...(breadcrumb.data ? { data: breadcrumb.data } : {}),
    });
  } catch {
    // Breadcrumbs are best effort.
  }
}

export async function flushBrowserObservability(timeoutMs = 2000): Promise<boolean> {
  if (!enabled) return false;
  try {
    if (loadPromise && !activeSdk) {
      await Promise.race([
        loadPromise,
        new Promise<void>((resolve) => {
          setTimeout(resolve, timeoutMs);
        }),
      ]);
    }
    if (!activeSdk) return false;
    return await activeSdk.flush(timeoutMs);
  } catch {
    return false;
  }
}

export function resetBrowserObservabilityForTests(): void {
  bootEpoch += 1;
  activeMonitorReset?.();
  activeMonitorReset = null;
  removeEarlyBootListeners?.();
  removeEarlyBootListeners = null;
  activeSdk = null;
  renderCrashClient = undefined;
  studioBase = undefined;
  activeConfig = null;
  enabled = false;
  loadPromise = null;
  pendingContext = {};
  queuedOperations = [];
  liveIdentityProvider = null;
  currentStudioPage = null;
  currentProductDomain = null;
}
