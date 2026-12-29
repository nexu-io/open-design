import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { parseAccept } from 'hono/utils/accept';
import { matchStudioLocale } from '../../../packages/design-system/metadata.js';
import { apiUrl } from '../../../shared/api-paths.ts';
import type { PublicBase } from '../../../shared/public-base.ts';
import type { BrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { NO_STORE_HEADERS } from '../../../shared/http-header.ts';
import type { AuthContext } from '../../contracts/auth.ts';
import {
  configuredMergedSiteBase,
  mergedSiteOrigins,
  publicServerPath,
  resolveMergedSiteBase,
  type MergedSiteConfig,
} from '../../infra/merged-site.ts';
import type { GameWebPublishService } from '../../services/game-web-publish.ts';
import shareShellCopyCatalog from './share-shell-copy.json' with { type: 'json' };
import {
  buildGameShareShellHtml,
  type GameShareShellRenderParams,
  type ShareShellCopyLocale,
} from './share-shell-html.ts';

export { buildGameShareShellHtml, type GameShareShellRenderParams };

const TRACKING_API_PATH = apiUrl('tracking');

function resolveShellLocale(acceptLanguage: string | undefined): ShareShellCopyLocale {
  const preferred = parseAccept(acceptLanguage ?? '')
    .filter(({ q }) => q > 0)
    .map(({ type }) => type);
  const matched = matchStudioLocale(preferred);
  if (matched && Object.hasOwn(shareShellCopyCatalog, matched)) {
    return matched as ShareShellCopyLocale;
  }
  return 'en';
}

/**
 * Resolves the canonical first-party base URL for cloud game public share shell pages
 * when a merged-site origin (`APP_MERGED_SITE_ORIGIN`) is configured:
 * - On merged-site requests (`https://open-design.ai/studio/*`), returns `https://open-design.ai/studio/g`.
 * - On direct/non-request calls with merged-site configured, uses the primary configured merged-site origin.
 * - When merged-site is not configured, returns `undefined` so existing preview share URLs remain unchanged.
 */
export function resolveGameShareShellBaseUrl(
  config: MergedSiteConfig,
  request?: Request,
): string | undefined {
  const requestBase = request ? resolveMergedSiteBase(config, request) : null;
  if (requestBase) {
    return `${requestBase.origin}${requestBase.pagePrefix}/g`;
  }
  const primaryBase =
    configuredMergedSiteBase(config)
    ?? (() => {
      const firstOrigin = mergedSiteOrigins(config.APP_MERGED_SITE_ORIGIN)[0];
      return firstOrigin ? configuredMergedSiteBase(config, firstOrigin) : null;
    })();
  if (primaryBase) {
    return `${primaryBase.origin}${primaryBase.pagePrefix}/g`;
  }
  return undefined;
}

function isOwnerMatch(ownerUserId: string, auth: AuthContext | null): boolean {
  if (!auth || !ownerUserId) return false;
  return ownerUserId === auth.userId || (Boolean(auth.appUserId) && ownerUserId === auth.appUserId);
}

export interface GameShareShellRouteOptions {
  publication: Pick<GameWebPublishService, 'origin' | 'getShareSnapshot'>;
  config: MergedSiteConfig;
  resolveOptionalAuth?: (request: Request) => Promise<AuthContext | null>;
  getTrackingConfig?: () => BrowserTrackingRuntimeConfig | null;
}

function buildPublicUrls(
  config: MergedSiteConfig,
  request: Request,
  slug: string,
  workId: string | null,
): {
  base: PublicBase | null;
  shareUrl: string;
  brandHref: string;
  makeHref: string;
  trackingUrl: string;
  faviconAssetBase: string;
} {
  const base = resolveMergedSiteBase(config, request);
  const shellOrigin = base?.origin ?? new URL(config.APP_PUBLIC_ORIGIN).origin;
  const pagePrefix = base?.pagePrefix ?? '';
  const shareUrl = `${shellOrigin}${pagePrefix}/g/${encodeURIComponent(slug)}`;
  const refParams = new URLSearchParams({ od_ref_share: slug });
  if (workId) refParams.set('od_ref_work', workId);
  const brandPath = base ? publicServerPath('/studios/game', base) : '/studios/game';
  const agentPath = base ? publicServerPath('/agent', base) : '/agent';
  const trackingUrl = base ? publicServerPath(TRACKING_API_PATH, base) : TRACKING_API_PATH;
  const faviconAssetBase = base ? publicServerPath('/design-system', base) : '/design-system';
  return {
    base,
    shareUrl,
    brandHref: `${shellOrigin}${brandPath}?${refParams.toString()}`,
    makeHref: `${shellOrigin}${agentPath}?mode=game&${refParams.toString()}`,
    trackingUrl,
    faviconAssetBase,
  };
}

export function gameShareShellRoutes(options: GameShareShellRouteOptions): Hono {
  const router = new Hono();
  const embedOrigin = new URL(options.publication.origin).origin;

  router.get('/api/public/game-shares/:slug', async (c) => {
    const slug = c.req.param('slug');
    const snapshot = await options.publication.getShareSnapshot(slug);
    if (!snapshot) {
      return c.json({ code: 'NOT_FOUND', error: 'Game share was not found.' }, 404, NO_STORE_HEADERS);
    }
    const auth = (await options.resolveOptionalAuth?.(c.req.raw).catch(() => {
      // fail-open: optional browser session lookup never blocks public share metadata
      return null;
    })) ?? null;
    const isOwnerView = isOwnerMatch(snapshot.location.ownerUserId, auth);
    const { shareUrl } = buildPublicUrls(options.config, c.req.raw, slug, snapshot.gameId);
    const embedUrl = snapshot.status === 'active'
      ? `${embedOrigin}/share/game/${encodeURIComponent(slug)}/index.html?od_shell=1`
      : null;
    return c.json(
      {
        slug: snapshot.slug,
        workId: snapshot.gameId,
        title: snapshot.title,
        status: snapshot.status,
        coverUrl: snapshot.coverUrl,
        shareUrl,
        embedUrl,
        isOwnerView,
      },
      200,
      {
        ...NO_STORE_HEADERS,
        Vary: 'Cookie, Authorization',
      },
    );
  });

  router.get('/g/:slug', async (c) => {
    const slug = c.req.param('slug');
    const snapshot = await options.publication.getShareSnapshot(slug);
    const auth = (await options.resolveOptionalAuth?.(c.req.raw).catch(() => {
      // fail-open: optional browser session lookup never blocks public share page
      return null;
    })) ?? null;
    const isOwnerView = snapshot ? isOwnerMatch(snapshot.location.ownerUserId, auth) : false;
    const status: 'active' | 'revoked' = snapshot?.status === 'active' ? 'active' : 'revoked';
    const embedUrl = status === 'active'
      ? `${embedOrigin}/share/game/${encodeURIComponent(slug)}/index.html?od_shell=1`
      : null;
    const urls = buildPublicUrls(options.config, c.req.raw, slug, snapshot?.gameId ?? null);
    const nonce = randomBytes(16).toString('base64');
    const rawTheme = c.req.query('theme')?.trim().toLowerCase();
    const initialTheme: 'dark' | 'paper' | null =
      rawTheme === 'paper' || rawTheme === 'light' ? 'paper' : rawTheme === 'dark' ? 'dark' : null;
    const html = buildGameShareShellHtml({
      slug,
      workId: snapshot?.gameId ?? null,
      title: snapshot?.title ?? '',
      status,
      embedUrl,
      shareUrl: urls.shareUrl,
      coverUrl: snapshot?.coverUrl ?? null,
      isOwnerView,
      locale: resolveShellLocale(c.req.header('accept-language')),
      initialTheme,
      nonce,
      brandHref: urls.brandHref,
      makeHref: urls.makeHref,
      trackingUrl: urls.trackingUrl,
      trackingConfig: options.getTrackingConfig?.() ?? null,
      faviconAssetBase: urls.faviconAssetBase,
    });
    const csp = [
      "default-src 'none'",
      `script-src 'nonce-${nonce}'`,
      `style-src 'nonce-${nonce}'`,
      "img-src 'self' data: https:",
      `frame-src ${embedOrigin}`,
      "connect-src 'self'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'self'",
    ].join('; ');
    return new Response(c.req.method === 'HEAD' ? null : html, {
      status: status === 'active' ? 200 : 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': csp,
        ...NO_STORE_HEADERS,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        Vary: 'Accept-Language, Cookie',
      },
    });
  });

  return router;
}
