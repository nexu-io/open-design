import type { Context, MiddlewareHandler } from 'hono';
import { prefersHtmlResponse } from '../auth/browser-notices.ts';
import type { AuthEnv } from '../auth/middleware.ts';
import { assertSafeReturnTo } from '../auth/store.ts';

const NOTICE_STATUSES = new Set([401, 403, 404]);

function isBrowserAssetNavigation(c: Context<AuthEnv>): boolean {
  if (c.req.method !== 'GET') return false;
  if (c.req.header('authorization') !== undefined) return false;
  if (!prefersHtmlResponse(c.req.header('accept'))) return false;
  const fetchMode = c.req.header('sec-fetch-mode')?.trim().toLowerCase();
  if (fetchMode && fetchMode !== 'navigate') return false;
  const fetchDest = c.req.header('sec-fetch-dest')?.trim().toLowerCase();
  if (fetchDest && fetchDest !== 'document') return false;
  return true;
}

function safeCurrentReturnTo(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return assertSafeReturnTo(`${parsed.pathname}${parsed.search}`);
  } catch {
    return '/';
  }
}

export function buildAssetAccessRedirectLocation(status: 401 | 403 | 404, rawUrl: string): string {
  const params = new URLSearchParams();
  if (status === 401) {
    params.set('reason', 'signin');
    params.set('returnTo', safeCurrentReturnTo(rawUrl));
  } else {
    // Never include assetId or versionId on 403/404 redirects to avoid leaking cross-tenant state.
    params.set('reason', 'unavailable');
  }
  return `/asset-access?${params.toString()}`;
}

/**
 * Redirects interactive top-level browser navigations that hit JSON 401/403/404 responses on
 * asset download links to the Studio `/asset-access` page (rendered with `open-design-ui`).
 * API, `<img>`, `fetch()`, HEAD, and Bearer requests keep their raw JSON responses untouched,
 * and workspace isolation is never relaxed.
 */
export const assetDownloadBrowserNoticeMiddleware: MiddlewareHandler<AuthEnv> = async (c, next) => {
  await next();
  if (!isBrowserAssetNavigation(c)) return;
  const status = c.res.status;
  if (!NOTICE_STATUSES.has(status)) return;
  const contentType = c.res.headers.get('content-type') ?? '';
  if (!/\bapplication\/json\b/i.test(contentType)) return;

  const location = buildAssetAccessRedirectLocation(status as 401 | 403 | 404, c.req.url);
  const headers = new Headers(c.res.headers);
  headers.delete('content-type');
  headers.delete('content-length');
  headers.delete('content-encoding');
  headers.delete('content-disposition');
  headers.delete('etag');
  headers.delete('www-authenticate');
  headers.set('location', location);
  headers.set('cache-control', 'no-store');
  headers.set('pragma', 'no-cache');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('vary', 'Accept, Cookie, Authorization');

  await c.res.body?.cancel().catch(() => {
    // fail-open: body may already be consumed or locked; safe to ignore before replacing response.
  });

  c.res = undefined;
  c.res = new Response(null, { status: 302, headers });
};
