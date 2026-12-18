// Same-origin W3C traceparent, x-request-id, and Tracert propagation header
// injector for OpenDesign Cloud Web (both standalone and od-platform shell).
//
// Security invariant: NEVER attach tracing or session headers to third-party
// origins, S3 presigned uploads, previewOrigin ticket URLs, or telemetry
// collector endpoints. Only same-origin `/api/*` and `/auth/*` (or their
// shell-prefixed `${apiPrefix}/api/*` and `${apiPrefix}/auth/*` counterparts)
// are eligible.

import {
  ANONYMOUS_ID_HEADER,
  REQUEST_ID_HEADER,
  SESSION_ID_HEADER,
  TRACEPARENT_HEADER,
  isCollectorIngestUrl,
} from '@powerformer/lens';
import { randomUUID } from '../utils/uuid';

export {
  ANONYMOUS_ID_HEADER,
  REQUEST_ID_HEADER,
  SESSION_ID_HEADER,
  TRACEPARENT_HEADER,
};

export interface CloudTraceTargetOptions {
  /** Optional shell API prefix (e.g. `'/api/design'` or `'/studio/api/design'`). */
  apiPrefix?: string | null;
  /** Optional base origin override (defaults to `window.location.origin`). */
  baseOrigin?: string | null;
  /** Optional explicit collector / preview URLs to exclude. */
  excludeUrls?: ReadonlyArray<string | RegExp>;
}

export interface CloudTraceHeaderOptions extends CloudTraceTargetOptions {
  /** Returns active Tracert session / anonymous propagation headers when available. */
  getPropagationHeaders?: () => Record<string, string>;
  /** Optional explicit request id to attach when caller did not supply one. */
  requestId?: string | null;
}

const TRACE_FETCH_MARKER = Symbol.for('@open-design/web/cloud-trace-fetch');
const HEX_CHARS = '0123456789abcdef';
const pendingCloudRequestIds: string[] = [];

/**
 * Queues a one-shot `x-request-id` for the immediately following same-origin
 * cloud `fetch` within the current synchronous turn (auto-expires on next
 * microtask so unconsumed IDs never leak onto unrelated later requests).
 */
export function queuePendingCloudRequestId(requestId: string | null | undefined): void {
  const trimmed = requestId?.trim();
  if (!trimmed) return;
  pendingCloudRequestIds.push(trimmed);
  queueMicrotask(() => {
    const idx = pendingCloudRequestIds.indexOf(trimmed);
    if (idx !== -1) pendingCloudRequestIds.splice(idx, 1);
  });
}

function randomHexBytes(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (c?.getRandomValues) {
    c.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  // W3C Trace Context forbids all-zero trace-id / parent-id.
  if (bytes.every((byte) => byte === 0)) {
    bytes[byteLength - 1] = 1;
  }
  let out = '';
  for (let i = 0; i < byteLength; i += 1) {
    const byte = bytes[i]!;
    out += HEX_CHARS[byte >> 4]! + HEX_CHARS[byte & 0x0f]!;
  }
  return out;
}

/** Generate a W3C Trace Context v00 `traceparent` header (`00-<32hex>-<16hex>-01`). */
export function generateW3cTraceparent(): string {
  return `00-${randomHexBytes(16)}-${randomHexBytes(8)}-01`;
}

function normalizeApiPrefix(prefix: string | null | undefined): string | null {
  if (!prefix) return null;
  const trimmed = prefix.trim().replace(/\/+$/, '');
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  return trimmed;
}

/**
 * Returns true when running inside an isolated public share route (`/s/`, `/p/`)
 * or an opaque/sandboxed iframe origin where telemetry must remain silent no-op.
 */
export function isIsolatedPublicOrPreviewLocation(
  loc?: { origin?: string; protocol?: string; pathname?: string } | null,
): boolean {
  const target =
    loc ?? (typeof window !== 'undefined' ? window.location : null);
  if (!target) return false;
  const origin = target.origin ?? '';
  const protocol = target.protocol ?? '';
  if (
    origin === 'null' ||
    protocol === 'about:' ||
    protocol === 'data:' ||
    protocol === 'blob:'
  ) {
    return true;
  }
  const pathname = target.pathname ?? '';
  return (
    pathname === '/s' ||
    pathname.startsWith('/s/') ||
    pathname === '/p' ||
    pathname.startsWith('/p/')
  );
}

function matchesAnyExclude(
  url: string,
  excludeUrls: ReadonlyArray<string | RegExp> | undefined,
): boolean {
  if (!excludeUrls || excludeUrls.length === 0) return false;
  for (const pattern of excludeUrls) {
    if (typeof pattern === 'string') {
      if (pattern && url.includes(pattern)) return true;
    } else if (pattern.test(url)) {
      return true;
    }
  }
  return false;
}

function isSameOriginCloudPath(pathname: string, apiPrefix: string | null): boolean {
  if (pathname.startsWith('/api/') || pathname.startsWith('/auth/')) {
    return true;
  }
  if (
    apiPrefix &&
    (pathname.startsWith(`${apiPrefix}/api/`) ||
      pathname.startsWith(`${apiPrefix}/auth/`))
  ) {
    return true;
  }
  return false;
}

/**
 * Strict allowlist check: returns true ONLY for same-origin `/api/*` and `/auth/*`
 * (or `${apiPrefix}/api/*` and `${apiPrefix}/auth/*`), never for third-party
 * origins, S3 presigned URLs, preview origins, or collector endpoints.
 */
export function isAllowedCloudTraceTarget(
  rawUrl: unknown,
  options: CloudTraceTargetOptions = {},
): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  const baseOrigin =
    options.baseOrigin ??
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : null);
  if (!baseOrigin || baseOrigin === 'null') return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl, baseOrigin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.origin !== baseOrigin) return false;
  if (isCollectorIngestUrl(parsed.href, options.excludeUrls)) return false;
  if (matchesAnyExclude(parsed.href, options.excludeUrls)) return false;
  const normalizedPrefix = normalizeApiPrefix(options.apiPrefix);
  return isSameOriginCloudPath(parsed.pathname, normalizedPrefix);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Build strict same-origin RegExp patterns for Sentry `tracePropagationTargets` / `captureHttpErrors`. */
export function buildSameOriginCloudTargetRegexes(
  options: Pick<CloudTraceTargetOptions, 'apiPrefix' | 'baseOrigin'> = {},
): RegExp[] {
  const baseOrigin =
    options.baseOrigin ??
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : null);
  const prefix = normalizeApiPrefix(options.apiPrefix);
  const pathAlts = prefix
    ? `(?:${escapeRegex(prefix)})?\\/(?:api|auth)\\/`
    : '\\/(?:api|auth)\\/';
  const patterns: RegExp[] = [new RegExp(`^${pathAlts}`)];
  if (baseOrigin && baseOrigin !== 'null') {
    patterns.push(new RegExp(`^${escapeRegex(baseOrigin)}${pathAlts}`));
  }
  return patterns;
}

/**
 * Computes augmented request headers for an allowed same-origin cloud request.
 * Returns `null` when the URL is not eligible or no new headers are needed.
 */
export function buildCloudTraceHeaders(
  rawUrl: string,
  existingHeaders: HeadersInit | undefined,
  options: CloudTraceHeaderOptions = {},
): Headers | null {
  if (!isAllowedCloudTraceTarget(rawUrl, options)) return null;
  const merged = new Headers(existingHeaders);
  let changed = false;

  if (!merged.has(TRACEPARENT_HEADER)) {
    merged.set(TRACEPARENT_HEADER, generateW3cTraceparent());
    changed = true;
  }
  if (!merged.has(REQUEST_ID_HEADER)) {
    const reqId = options.requestId?.trim() || pendingCloudRequestIds.shift() || randomUUID();
    merged.set(REQUEST_ID_HEADER, reqId);
    changed = true;
  }
  if (options.getPropagationHeaders) {
    try {
      const prop = options.getPropagationHeaders();
      for (const [key, value] of Object.entries(prop)) {
        if (!value || !value.trim()) continue;
        // Never allow untrusted arbitrary headers from propagation helpers;
        // restrict to the standardized Tracert / trace headers.
        const lower = key.toLowerCase();
        if (
          lower !== SESSION_ID_HEADER.toLowerCase() &&
          lower !== ANONYMOUS_ID_HEADER.toLowerCase() &&
          lower !== TRACEPARENT_HEADER.toLowerCase() &&
          lower !== REQUEST_ID_HEADER.toLowerCase()
        ) {
          continue;
        }
        if (!merged.has(key)) {
          merged.set(key, value);
          changed = true;
        }
      }
    } catch {
      // Propagation header errors must never block product requests.
    }
  }
  return changed ? merged : null;
}

function extractFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function applyHeadersToFetchArgs(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  options: CloudTraceHeaderOptions,
): [RequestInfo | URL, RequestInit | undefined] {
  const url = extractFetchUrl(input);
  const baseHeaders =
    init?.headers ?? (input instanceof Request ? input.headers : undefined);
  const merged = buildCloudTraceHeaders(url, baseHeaders, options);
  if (!merged) return [input, init];
  return [input, { ...(init ?? {}), headers: merged }];
}

interface ActiveTraceConsumer {
  getOptions: () => CloudTraceHeaderOptions;
}

interface InstalledTraceFetch {
  originalFetch: typeof fetch;
  wrappedFetch: typeof fetch & { [TRACE_FETCH_MARKER]?: boolean };
  consumers: Set<ActiveTraceConsumer>;
}

let installedFetch: InstalledTraceFetch | null = null;

function resolveMergedOptions(consumers: Set<ActiveTraceConsumer>): CloudTraceHeaderOptions | null {
  if (consumers.size === 0) return null;
  let apiPrefix: string | null = null;
  let baseOrigin: string | null = null;
  const excludeUrls: Array<string | RegExp> = [];
  const propagationProviders: Array<() => Record<string, string>> = [];

  for (const consumer of consumers) {
    const opts = consumer.getOptions();
    if (!apiPrefix && opts.apiPrefix) apiPrefix = opts.apiPrefix;
    if (!baseOrigin && opts.baseOrigin) baseOrigin = opts.baseOrigin;
    if (opts.excludeUrls) excludeUrls.push(...opts.excludeUrls);
    if (opts.getPropagationHeaders) propagationProviders.push(opts.getPropagationHeaders);
  }

  return {
    apiPrefix,
    baseOrigin,
    excludeUrls,
    getPropagationHeaders:
      propagationProviders.length > 0
        ? () => {
            const combined: Record<string, string> = {};
            for (const provider of propagationProviders) {
              Object.assign(combined, provider());
            }
            return combined;
          }
        : undefined,
  };
}

/**
 * Installs a single, ref-counted `window.fetch` wrapper that attaches W3C
 * `traceparent`, `x-request-id`, and Tracert propagation headers on allowed
 * same-origin cloud endpoints. Calling the returned cleanup function detaches
 * the consumer and restores `window.fetch` once the last consumer unmounts.
 */
export function installCloudTraceFetch(
  getOptions: () => CloudTraceHeaderOptions,
): () => void {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') {
    return () => undefined;
  }

  const consumer: ActiveTraceConsumer = { getOptions };

  if (!installedFetch) {
    const originalFetch = window.fetch;
    const consumers = new Set<ActiveTraceConsumer>();
    const wrappedFetch = function cloudTracedFetch(
      this: unknown,
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> {
      const mergedOpts = resolveMergedOptions(consumers);
      if (!mergedOpts) {
        return originalFetch.call(this, input, init);
      }
      try {
        const [nextInput, nextInit] = applyHeadersToFetchArgs(input, init, mergedOpts);
        return originalFetch.call(this, nextInput, nextInit);
      } catch {
        return originalFetch.call(this, input, init);
      }
    } as typeof fetch & { [TRACE_FETCH_MARKER]?: boolean };
    wrappedFetch[TRACE_FETCH_MARKER] = true;
    window.fetch = wrappedFetch;
    installedFetch = { originalFetch, wrappedFetch, consumers };
  }

  installedFetch.consumers.add(consumer);
  let disposed = false;

  return () => {
    if (disposed) return;
    disposed = true;
    if (!installedFetch) return;
    installedFetch.consumers.delete(consumer);
    if (installedFetch.consumers.size === 0) {
      const current = installedFetch;
      installedFetch = null;
      if (typeof window !== 'undefined' && window.fetch === current.wrappedFetch) {
        window.fetch = current.originalFetch;
      }
    }
  };
}

/**
 * Wraps a hosted `WorkbenchHost['fetch']` function so direct shell API calls
 * (`design-cloud-client.ts`, `useCloudWorkspaceSession.ts`) also carry the same
 * same-origin trace headers without mutating host-owned globals.
 */
export function wrapHostedCloudFetch(
  hostFetch: typeof fetch,
  getOptions: () => CloudTraceHeaderOptions,
): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const [nextInput, nextInit] = applyHeadersToFetchArgs(input, init, getOptions());
      return hostFetch(nextInput, nextInit);
    } catch {
      return hostFetch(input, init);
    }
  };
}

/** Test-only reset helper to guarantee clean module state across isolated tests. */
export function resetCloudTraceFetchForTests(): void {
  pendingCloudRequestIds.length = 0;
  if (installedFetch) {
    const current = installedFetch;
    installedFetch = null;
    if (typeof window !== 'undefined' && window.fetch === current.wrappedFetch) {
      window.fetch = current.originalFetch;
    }
  }
}
