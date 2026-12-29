import { renderMergedSiteDocument, type MergedSiteConfig } from '../infra/merged-site.ts';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Hono } from 'hono';
import {
  DEFAULT_PROD_ERROR_SAMPLE_RATE,
  RUNTIME_CONFIG_GLOBAL_KEY,
  type BrowserObservabilityConfig,
} from '../../packages/observability/config.ts';
import { OPENTV_APP_PREFIX } from '../../packages/opentv-contracts/index.ts';

export const DEFAULT_OPENTV_SENTRY_ERROR_SAMPLE_RATE = DEFAULT_PROD_ERROR_SAMPLE_RATE;
export const DEFAULT_OPENTV_SENTRY_MAX_TRACES_SAMPLE_RATE = 0.05;
const DEFAULT_TRACERT_ENDPOINT = 'https://tracert-analytics.com/t/events';
const OPENTV_TRACKING_CONFIG_ELEMENT_ID = 'opentv-tracking-config' as const;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const NUMERIC_PROJECT_ID_RE = /^\d+$/;
const POSITIVE_INT_RE = /^[1-9]\d*$/;
const INTEGER_STRING_RE = /^-?\d+$/;

export interface HostTrackingConfigLike {
  readonly reason?: string | null;
  readonly tracert?: {
    readonly spmA?: string | number | null;
    readonly endpoint?: string | null;
    readonly environment?: string | null;
    readonly appVersion?: string | null;
  } | null;
}

export interface OpentvBrowserTrackingConfig {
  readonly enabled: boolean;
  readonly locked: boolean;
  readonly reason: 'environment' | 'unconfigured' | 'dev_mode' | null;
  readonly tracert: {
    readonly spmA: string | number;
    readonly endpoint: string;
    readonly environment: 'prod' | 'test';
    readonly appVersion: string;
  } | null;
}

export interface OpentvStaticAppOptions {
  readonly runtimeRoot: string;
  readonly mergedSite?: MergedSiteConfig;
  readonly documentHeaders: Readonly<Record<string, string>>;
  readonly observabilityConfig?: BrowserObservabilityConfig | null;
  readonly getTrackingConfig?: () => HostTrackingConfigLike | null | undefined;
  readonly allowSourcemaps?: boolean;
  readonly errorSampleRate?: number;
  readonly maxTracesSampleRate?: number;
}

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.m4a': 'audio/mp4',
};

function safeResolve(rootDir: string, relPath: string): string | null {
  const cleaned = relPath.replace(/^\/+/, '');
  const full = path.resolve(rootDir, cleaned);
  if (full !== rootDir && !full.startsWith(rootDir + path.sep)) return null;
  return full;
}

function clampRate(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

function parseSpmA(raw: unknown): string | number | null {
  if (typeof raw === 'number') return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 256) return null;
  if (INTEGER_STRING_RE.test(trimmed)) {
    if (!POSITIVE_INT_RE.test(trimmed)) return null;
    const num = Number(trimmed);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  }
  return trimmed;
}

function parseSafeSentryDsn(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    // fail-open: invalid Sentry DSN disables browser reporting cleanly
    return null;
  }
  const isHttps = parsed.protocol === 'https:';
  const isLoopbackHttp = parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  if (!isHttps && !isLoopbackHttp) return null;
  // Reject password-bearing DSNs so credentials are never serialized into browser HTML.
  if (!parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  const projectId = parsed.pathname.split('/').filter(Boolean).at(-1);
  if (!projectId || !NUMERIC_PROJECT_ID_RE.test(projectId)) return null;
  return parsed.toString();
}

function parseEndpoint(raw: unknown): string | null {
  if (raw === undefined || raw === null) return DEFAULT_TRACERT_ENDPOINT;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_TRACERT_ENDPOINT;
  if (/\s/.test(trimmed)) return null;
  if (trimmed.startsWith('/')) {
    return trimmed.startsWith('//') || trimmed.includes('?') || trimmed.includes('#') ? null : trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    const isHttps = parsed.protocol === 'https:';
    const isLoopbackHttp = parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname);
    return isHttps || isLoopbackHttp ? parsed.toString() : null;
  } catch {
    // fail-open: invalid optional Tracert endpoint URL disables client tracking
    return null;
  }
}

function parseEnvironment(raw: unknown): 'prod' | 'test' | null {
  if (raw === undefined || raw === null) return 'prod';
  if (typeof raw !== 'string') return null;
  const lower = raw.trim().toLowerCase();
  if (!lower || lower === 'prod' || lower === 'production') return 'prod';
  if (lower === 'test') return 'test';
  return null;
}

function escapeJsonForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function injectHeadScript(html: string, scriptTag: string): string {
  const headCloseIdx = html.search(/<\/head>/i);
  if (headCloseIdx === -1) return `${scriptTag}${html}`;
  return `${html.slice(0, headCloseIdx)}${scriptTag}\n${html.slice(headCloseIdx)}`;
}

/**
 * Builds the cloud observability payload injected into `/opentv-app/` HTML
 * (`window.__OPENMOTION_OBSERVABILITY__`) with unified `errorSampleRate` inherited
 * from the host `studioWebObservability` config and strict `product="opentv"` / `surface="cloud"` tags.
 */
export function buildOpentvCloudObservabilityConfig(
  base: BrowserObservabilityConfig | null | undefined,
  options: { readonly errorSampleRate?: number; readonly maxTracesSampleRate?: number } = {},
) {
  const safeDsn = parseSafeSentryDsn(base?.dsn);
  if (!base || !safeDsn) return null;
  const maxTracesRate = clampRate(
    options.maxTracesSampleRate,
    DEFAULT_OPENTV_SENTRY_MAX_TRACES_SAMPLE_RATE,
  );
  const envDefaultErrorRate =
    base.environment?.trim().toLowerCase() === 'production'
      ? DEFAULT_OPENTV_SENTRY_ERROR_SAMPLE_RATE
      : 1;
  const errorSampleRate = clampRate(
    options.errorSampleRate ?? base.errorSampleRate,
    envDefaultErrorRate,
  );
  return Object.freeze({
    ...base,
    dsn: safeDsn,
    tracesSampleRate: Math.min(clampRate(base.tracesSampleRate, 0), maxTracesRate),
    errorSampleRate,
    sampleRate: errorSampleRate,
    product: 'opentv' as const,
    surface: 'cloud' as const,
    app: 'opentv-cloud-web' as const,
  });
}

/**
 * Adapts the host Studio Tracert runtime config (e.g. `spmA=3`) into OpenTV's
 * `<script type="application/json" id="opentv-tracking-config">` contract.
 * Keeps `locked: false` when active so OpenTV's `shouldCollectNow()` gate enables collection.
 */
export function buildOpentvCloudTrackingConfig(
  hostConfig: HostTrackingConfigLike | null | undefined,
): OpentvBrowserTrackingConfig | null {
  if (!hostConfig) return null;
  const raw = hostConfig.tracert;
  if (!raw) {
    return Object.freeze({
      enabled: false,
      locked: true,
      reason: hostConfig.reason === 'environment' ? 'environment' : 'unconfigured',
      tracert: null,
    });
  }
  const spmA = parseSpmA(raw.spmA);
  const endpoint = parseEndpoint(raw.endpoint);
  const environment = parseEnvironment(raw.environment);
  if (spmA === null || endpoint === null || environment === null) {
    return Object.freeze({
      enabled: false,
      locked: true,
      reason: 'unconfigured',
      tracert: null,
    });
  }
  const appVersion =
    typeof raw.appVersion === 'string' && raw.appVersion.trim()
      ? raw.appVersion.trim().slice(0, 128)
      : '0.1.0';
  return Object.freeze({
    enabled: true,
    locked: false,
    reason: null,
    tracert: Object.freeze({
      spmA,
      endpoint,
      environment,
      appVersion,
    }),
  });
}

export function injectOpentvCloudRuntimeConfigs(
  html: string,
  options: Pick<OpentvStaticAppOptions, 'observabilityConfig' | 'getTrackingConfig' | 'errorSampleRate' | 'maxTracesSampleRate'>,
): string {
  let result = html;
  const obsConfig = buildOpentvCloudObservabilityConfig(options.observabilityConfig, {
    errorSampleRate: options.errorSampleRate,
    maxTracesSampleRate: options.maxTracesSampleRate,
  });
  if (obsConfig) {
    const script = `<script>window.${RUNTIME_CONFIG_GLOBAL_KEY}=Object.freeze(${escapeJsonForInlineScript(obsConfig)});</script>`;
    result = injectHeadScript(result, script);
  }
  const trackingConfig = buildOpentvCloudTrackingConfig(options.getTrackingConfig?.());
  if (trackingConfig) {
    const tag = `<script type="application/json" id="${OPENTV_TRACKING_CONFIG_ELEMENT_ID}">${escapeJsonForInlineScript(trackingConfig)}</script>`;
    result = injectHeadScript(result, tag);
  }
  return result;
}

/**
 * Serves the static OpenTV Studio SPA (`/opentv-app/*`) hosted alongside the unified `studio/` SPA.
 * Backend business routes (`/api/opentv/*`) live strictly in the independent `services/opentv-api` service.
 */
export function mountOpentvStaticApp<TEnv extends { Variables: Record<string, unknown> }>(
  app: Hono<TEnv>,
  options: OpentvStaticAppOptions,
): void {
  const distDir = path.join(options.runtimeRoot, 'packages', 'opentv-studio', 'web', 'dist');

  app.on(['GET', 'HEAD'], [OPENTV_APP_PREFIX, `${OPENTV_APP_PREFIX}/*`], async (c) => {
    if (!existsSync(distDir)) return c.notFound();
    const pathname = new URL(c.req.url).pathname;
    const rawSub = pathname.slice(OPENTV_APP_PREFIX.length);
    const subPath = rawSub && rawSub !== '/' ? rawSub : '/index.html';
    const candidate = safeResolve(distDir, subPath);
    const indexFile = path.join(distDir, 'index.html');

    let targetFile: string | null = null;
    if (candidate) {
      try {
        const info = await stat(candidate);
        if (info.isFile()) targetFile = candidate;
      } catch {
        // fail-open: SPA routes without a static file fall back to index.html
      }
    }
    if (!targetFile && !path.extname(subPath) && existsSync(indexFile)) {
      targetFile = indexFile;
    }
    if (!targetFile) return c.notFound();

    const ext = path.extname(targetFile).toLowerCase();
    if (ext === '.map' && !options.allowSourcemaps) return c.notFound();
    const contentType = MIME_BY_EXT[ext] ?? 'application/octet-stream';
    const isHtml = ext === '.html';
    const headers: Record<string, string> = {
      'content-type': contentType,
      'cache-control': isHtml ? 'no-cache' : 'public, max-age=31536000, immutable',
      ...(isHtml ? options.documentHeaders : {}),
    };
    if (isHtml && options.mergedSite?.APP_MERGED_SITE_ORIGIN) {
      headers.vary = 'X-OD-Public-Origin';
    }
    if (c.req.method === 'HEAD') return new Response(null, { status: 200, headers });
    if (isHtml) {
      const rawHtml = await readFile(targetFile, 'utf8');
      const injected = injectOpentvCloudRuntimeConfigs(rawHtml, options);
      return new Response(options.mergedSite ? renderMergedSiteDocument(injected, options.mergedSite, c.req.raw) : injected, { status: 200, headers });
    }
    const bytes = await readFile(targetFile);
    return new Response(new Uint8Array(bytes), { status: 200, headers });
  });
}
