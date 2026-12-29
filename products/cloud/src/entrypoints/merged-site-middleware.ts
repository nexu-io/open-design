/**
 * Request and response translation for the merged host. Requests the gateway forwards from the merged host see their
 * same-origin `Origin`/`Referer` as the application origin; their redirects, cookie paths, CSP report endpoints and
 * sign-in page links move under the public prefixes. While the merged origin is configured, documents that let the
 * application frame them also let the merged host frame them. With the switches off it is not installed at all.
 */
import {
  isDeprecatedMergedStudioPath,
  isDeprecatedMergedStudioSegment,
  isStudioDesignHtmlScenarioPath,
} from '../../shared/legacy-redirects.ts';
import { internalStudioPath, mergedStudioPath } from '../../shared/merged-studio-path.ts';
import { normalizeHostForOrigin, resolveIncomingRequestHost } from '../infra/request-host.ts';
import type { HttpBindings } from '@hono/node-server';
import type { Context, Env, Hono, MiddlewareHandler } from 'hono';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import { fromPublic, isAuthPath, type PublicBase } from '../../shared/public-base.ts';
import {
  MERGED_SITE_KEEP_LOCATION_HEADER,
  directApplicationHost,
  isPassthroughGateway,
  legacyLogoutBase,
  mergedSiteOrigins,
  publicLocation,
  publicServerPath,
  publicSetCookie,
  resolveMergedSiteBase,
  rewriteMergedSitePage,
  type MergedSiteConfig,
} from '../infra/merged-site.ts';


const WRITABILITY_PROBE = 'x-merged-site-writable';
const CSP_HEADERS = ['Content-Security-Policy', 'Content-Security-Policy-Report-Only'] as const;

// Accessing the Node adapter's body starts draining IncomingMessage. Leave it untouched
// until a Fetch consumer reads it, since the Cloud Bridge reads the Node stream directly.
function translatedRequest(request: Request, url: string | URL, headers: Headers): Request {
  const { method, signal } = request;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const body = method === 'GET' || method === 'HEAD' ? null : new ReadableStream<Uint8Array>({
    async pull(controller) {
      reader ??= request.body?.getReader();
      const chunk = await reader?.read();
      if (!chunk || chunk.done) controller.close();
      else controller.enqueue(chunk.value);
    },
    cancel(reason) {
      return reader ? reader.cancel(reason) : request.body?.cancel(reason);
    },
  }, { highWaterMark: 0 });
  const init = { method, headers, body, signal, duplex: 'half' as const };
  return new Request(url, init);
}

/** Moves `report-uri` paths and same-origin `Reporting-Endpoints` URLs under the API prefix. */
function publicReportEndpoints(headers: Headers, base: PublicBase, appOrigin: string): void {
  for (const name of CSP_HEADERS) {
    const policy = headers.get(name);
    if (!policy) continue;
    const next = policy.replace(/(\breport-uri\s+)(\/[^\s;]*)/gi, (_, lead: string, path: string) => lead + publicServerPath(path, base));
    if (next !== policy) headers.set(name, next);
  }
  const endpoints = headers.get('Reporting-Endpoints');
  if (endpoints) {
    headers.set('Reporting-Endpoints', endpoints.replace(/"([^"]*)"/g, (match, value: string) => {
      const target = publicLocation(value, base, appOrigin);
      return target === value ? match : `"${target}"`;
    }));
  }
}

/** Adds the merged origin wherever a policy already lets the application origin frame the response. */
function allowMergedHostFraming(headers: Headers, appOrigin: string, mergedOrigin: string): void {
  for (const name of CSP_HEADERS) {
    const policy = headers.get(name);
    if (!policy) continue;
    const next = policy.replace(/(\bframe-ancestors\b)([^;]*)/gi, (directive: string, keyword: string, sources: string) => {
      const list = sources.trim().split(/\s+/);
      return list.includes(appOrigin) && !list.includes(mergedOrigin) ? `${keyword}${sources.trimEnd()} ${mergedOrigin}` : directive;
    });
    if (next !== policy) headers.set(name, next);
  }
}

/**
 * Headers of the final response that can be changed in place. Responses with immutable headers (fetched ones) are
 * replaced by a copy; the context is cleared first because Hono would otherwise copy the old headers back.
 */
function writableHeaders(c: Context): Headers {
  try {
    // Throws on immutable headers; leaves writable ones as they were.
    c.res.headers.delete(WRITABILITY_PROBE);
    return c.res.headers;
  } catch {
    // fail-open: the immutable original is replaced by an identical, writable copy.
    const copy = new Response(c.res.body, c.res);
    c.res = undefined;
    c.res = copy;
    return copy.headers;
  }
}

/**
 * The gateway already presents the application host to this server (it rewrites Host). For a trusted merged-host
 * request this also presents a same-origin `Origin`/`Referer` from the merged host as the application origin, so every
 * existing same-origin check (CSRF, logout, One Tap, uploads, tracking, CSP reports) accepts the merged host without a
 * second allow-list. Any other origin, including the application's own, is passed on unchanged and still rejected.
 */
function presentAsApplicationOrigin(c: Context, base: PublicBase, appOrigin: string): void {
  const origin = c.req.raw.headers.get('origin')?.trim();
  const referer = c.req.raw.headers.get('referer');
  let refererUrl: URL | null = null;
  try {
    refererUrl = referer ? new URL(referer) : null;
  } catch {
    // fail-open: a malformed Referer is left for the same-origin checks to reject.
    refererUrl = null;
  }
  const fromMergedOrigin = origin === base.origin;
  const refererFromMergedOrigin = refererUrl?.origin === base.origin;
  if (!fromMergedOrigin && !refererFromMergedOrigin) return;
  const headers = new Headers(c.req.raw.headers);
  if (fromMergedOrigin) headers.set('origin', appOrigin);
  if (refererUrl && refererFromMergedOrigin) {
    headers.set('referer', appOrigin + fromPublic(refererUrl.pathname + refererUrl.search, base));
  }
  c.req.raw = translatedRequest(c.req.raw, c.req.raw.url, headers);
}

/** Server-rendered sign-in pages carry their own links; the Studio document is rewritten where it is rendered. */
async function rewriteSignInPage(c: Context, base: PublicBase): Promise<void> {
  const type = c.res.headers.get('content-type') ?? '';
  if (!/^text\/html\b/i.test(type) || !isAuthPath(new URL(c.req.url).pathname) || !c.res.body) return;
  const html = await c.res.text();
  const headers = new Headers(c.res.headers);
  const body = rewriteMergedSitePage(html, base);
  headers.set('content-length', String(Buffer.byteLength(body)));
  const response = new Response(body, { status: c.res.status, statusText: c.res.statusText, headers });
  c.res = undefined;
  c.res = response;
}

function acceptsLogoutOrigin(request: Request, base: PublicBase, multiple: boolean): boolean {
  const origin = request.headers.get('origin');
  if (origin !== null) return origin === base.origin;
  if (request.headers.get('sec-fetch-site')?.trim().toLowerCase() !== 'same-origin') return false;
  if (!multiple) return true;
  // The trusted forwarded host identifies the gateway. Check the original Host independently.
  const selected = new URL(base.origin);
  const host = request.headers.get('host');
  return host !== null && normalizeHostForOrigin(host, selected) === selected.host;
}

/** A missing merged base alone does not identify the application listener in scoped mode. */
export function studioDocumentOrigin(c: Context, app: URL, scoped: boolean): string | null {
  const base: PublicBase | undefined = c.get('mergedSiteBase');
  if (base) return base.origin;
  const incoming = (c.env as Partial<HttpBindings> | undefined)?.incoming;
  return !scoped || directApplicationHost(c.req.raw, app.host, incoming) ? app.origin : null;
}

export function mergedSiteMiddleware(config: MergedSiteConfig): MiddlewareHandler {
  const appOrigin = new URL(config.APP_PUBLIC_ORIGIN).origin;
  const origins = mergedSiteOrigins(config.APP_MERGED_SITE_ORIGIN);
  const preview = config.PREVIEW_PUBLIC_ORIGIN ? new URL(config.PREVIEW_PUBLIC_ORIGIN) : null;
  return async (c, next) => {
    const base = origins.length ? resolveMergedSiteBase(config, c.req.raw) : null;
    // Only the legacy application's account-checked logout may cross origins.
    const logout = base && config.APP_MERGED_SITE_PASSTHROUGH && c.req.path === '/auth/logout';
    const legacy = logout && c.req.header('origin') === appOrigin && legacyLogoutBase(config)?.origin === base.origin;
    if (legacy && c.req.method === 'OPTIONS') {
      if (c.req.header('access-control-request-method') !== 'POST' ||
          c.req.header('access-control-request-headers')?.toLowerCase() !== 'x-expected-app-user-id') return c.body(null, 403);
      return c.body(null, 204, {
        'Access-Control-Allow-Origin': appOrigin, 'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'x-expected-app-user-id',
        Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
      });
    }
    if (logout && c.req.method === 'POST' && !(legacy && c.req.header('x-expected-app-user-id')?.trim()) &&
        !acceptsLogoutOrigin(c.req.raw, base, origins.length > 1)) {
      return c.json({ code: 'FORBIDDEN', error: 'CSRF Origin check failed on logout' }, 403);
    }
    if (base) {
      c.set('mergedSiteBase', base);
      presentAsApplicationOrigin(c, base, appOrigin);
    }
    await next();
    // Streamed responses were written to the socket already; the shared sentinel must never be changed.
    if (!origins.length || c.res === RESPONSE_ALREADY_SENT) return;
    if (!base && config.APP_MERGED_SITE_PASSTHROUGH) {
      if (!preview || preview.origin === appOrigin) return;
      const host = resolveIncomingRequestHost(c.req.raw, config.TRUST_PROXY_HOPS);
      if (normalizeHostForOrigin(host, preview) !== preview.host) return;
    }
    const framing = CSP_HEADERS.some(name => /\bframe-ancestors\b/i.test(c.res.headers.get(name) ?? ''));
    if (!base && !framing) return;
    if (base) await rewriteSignInPage(c, base);
    const headers = writableHeaders(c);
    if (legacy && c.req.method === 'POST') {
      headers.set('Access-Control-Allow-Origin', appOrigin);
      headers.set('Access-Control-Allow-Credentials', 'true');
      headers.append('Vary', 'Origin');
    }
    for (const origin of base ? [base.origin] : origins) allowMergedHostFraming(headers, appOrigin, origin);
    if (!base) return;
    const location = headers.get('Location');
    const keepLocation = headers.has(MERGED_SITE_KEEP_LOCATION_HEADER);
    headers.delete(MERGED_SITE_KEEP_LOCATION_HEADER);
    if (location && !keepLocation) headers.set('Location', publicLocation(location, base, appOrigin));
    publicReportEndpoints(headers, base, appOrigin);
    const cookies = headers.getSetCookie();
    if (cookies.length > 0) {
      headers.delete('Set-Cookie');
      for (const cookie of cookies) headers.append('Set-Cookie', publicSetCookie(cookie, base, config.APP_MERGED_SITE_PASSTHROUGH ? base.pagePrefix : config.APP_MERGED_SITE_SESSION_PATH));
    }
  };
}

// Cloud Bridge routes on the Node request. Reuse Hono's trusted translation without replacing the body stream.
export function mergedSiteBridgeRequest<T extends { url?: string; headers: { origin?: string; referer?: string } }>(config: MergedSiteConfig, request: Request, incoming: T): T {
  const base = resolveMergedSiteBase(config, request);
  if (base) {
    // Reuse the validated browser headers without undoing bearer-specific normalization.
    if (incoming.headers.origin === base.origin) {
      incoming.headers.origin = request.headers.get('origin') ?? incoming.headers.origin;
    }
    const referer = request.headers.get('referer');
    if (referer && incoming.headers.referer) incoming.headers.referer = referer;
  }
  if (config.APP_MERGED_SITE_PASSTHROUGH && base) {
    const url = new URL(request.url);
    incoming.url = url.pathname + url.search;
  }
  return incoming;
}

/** Registers the translation ahead of every other middleware so it sees each final response; nothing when unset. */
export function installMergedSite<E extends Env>(app: Hono<E>, config: MergedSiteConfig): void {
  if (!config.APP_MERGED_SITE_ORIGIN) return;
  // Translate before Hono matches routes so both c.req.path and raw URL consumers see the internal path.
  const dispatch = app.fetch;
  app.fetch = (request, ...args) => {
    const base = resolveMergedSiteBase(config, request);
    if (!base) {
      if (config.APP_MERGED_SITE_PASSTHROUGH && isPassthroughGateway(config, request)) return new Response(null, { status: 403 });
      return dispatch(request, ...args);
    }
    const url = new URL(request.url);
    const prefix = base.pagePrefix;
    const documentRequest = request.method === 'GET' || request.method === 'HEAD';
    // Split-prefix gateways already removed the page prefix. Only translate Studio documents.
    if (!config.APP_MERGED_SITE_PASSTHROUGH) {
      if (!documentRequest) return dispatch(request, ...args);
      const internal = internalStudioPath(url.pathname);
      if (internal === url.pathname) return dispatch(request, ...args);
      url.pathname = internal;
      return dispatch(translatedRequest(request, url, request.headers), ...args);
    }
    const isPrefixed = url.pathname.startsWith(prefix + '/');
    const relative = isPrefixed ? url.pathname.slice(prefix.length) : url.pathname;
    if (documentRequest && relative.startsWith('/studios/')) {
      // Skip the pre-Hono /studios/* rewrite for unconditional Tier A deprecated/legacy studio redirects
      // (and prefixed /studio/studios/design/<htmlScenario>) so Hono resolves them in a single hop.
      if (isDeprecatedMergedStudioPath(relative)) {
        if (!isPrefixed) {
          if (relative.startsWith('//')) return new Response(null, { status: 400 });
          url.pathname = relative;
          return dispatch(translatedRequest(request, url, request.headers), ...args);
        }
      } else if (isPrefixed && isStudioDesignHtmlScenarioPath(relative)) {
        // Fall through to the prefixed dispatch below so Hono redirects in 1 hop when design flags are enabled.
      } else {
        const studioSeg = relative.slice('/studios/'.length).split('/', 1)[0];
        if (!isDeprecatedMergedStudioSegment(studioSeg)) {
          const canonical = mergedStudioPath(relative);
          if (canonical !== relative) {
            return new Response(null, { status: 302, headers: { Location: prefix + canonical + url.search, 'Cache-Control': 'no-store' } });
          }
        }
      }
    }
    if (url.pathname !== prefix && !url.pathname.startsWith(prefix + '/')) return new Response(null, { status: 404 });
    const path = url.pathname.slice(prefix.length) || '/';
    if (path.startsWith('//')) return new Response(null, { status: 400 });
    url.pathname = documentRequest ? internalStudioPath(path) : path;
    return dispatch(translatedRequest(request, url, request.headers), ...args);
  };
  app.use('*', mergedSiteMiddleware(config));
}
