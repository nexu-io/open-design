import type { Hono } from 'hono';
import { resolveLegacyRedirect, type LegacyRedirectFlags } from '../../shared/legacy-redirects.ts';
import { mergedStudioPath } from '../../shared/merged-studio-path.ts';
import type { AuthEnv } from '../auth/middleware.ts';
import type { AppConfig } from '../infra/config.ts';
import { resolveMergedSiteBase } from '../infra/merged-site.ts';
import { externalOpenDesignConfigured, externalOpenTvConfigured } from './api-origins.ts';
import type { createPageRollout } from './legacy-page-rollout.ts';
import { appendVary } from './static-compression.ts';

export interface LegacyPageRedirectDeps {
  config: AppConfig;
  preparePage: ReturnType<typeof createPageRollout>;
  designStudioEnabled: boolean;
  gameStudioEnabled: boolean;
  motionLane: boolean;
}

const LEGACY_REDIRECT_PATHS = [
  '/studios/marketing', '/studios/marketing/',
  '/studios/3d', '/studios/3d/',
  '/studios/shorts', '/studios/shorts/',
  '/studios/explainer', '/studios/explainer/',
  '/cinema', '/cinema/', '/cinema/*',
  '/studios/cinema', '/studios/cinema/', '/studios/cinema/*',
  '/scenarios', '/scenarios/',
  '/sound', '/sound/', '/sound/*',
  '/studios/sound', '/studios/sound/', '/studios/sound/*',
  '/models/hub/*',
  '/design', '/design/', '/design/*',
  '/studios/design/*',
  '/studios/:studioId/:scene', '/studios/:studioId/:scene/',
  '/motion', '/motion/',
  '/agent', '/agent/',
];

export function registerLegacyPageRedirects(app: Hono<AuthEnv>, deps: LegacyPageRedirectDeps): void {
  const { config, preparePage, designStudioEnabled, gameStudioEnabled, motionLane } = deps;

  // Preserve legacy `/super-agent` bookmarks from OpenMotion by redirecting to `/agent`.
  app.on('GET', ['/super-agent', '/super-agent/*'], async (c) => {
    const page = await preparePage(c, true);
    if (page.redirect) return page.redirect;
    const reqUrl = new URL(c.req.url);
    const suffix = reqUrl.pathname.slice('/super-agent'.length);
    // A cached alias could bypass later rollout or rollback decisions.
    return page.finish(c.redirect(`/agent${suffix}${reqUrl.search}`, page.eligible ? 302 : 301));
  });

  // Redirect `/short-drama` to `/studios/tv` (or `/tv/` on the merged host) with a non-cacheable
  // 302 while OpenTV Cloud is configured, because routing is feature-flag gated.
  app.on(['GET', 'HEAD'], ['/short-drama', '/short-drama/'], async (c, next) => {
    if (!externalOpenTvConfigured(config)) return next();
    const page = await preparePage(c, true);
    if (page.redirect) {
      const location = page.redirect.headers.get('location');
      if (location) {
        const target = new URL(location);
        if (target.pathname === '/studio/short-drama' || target.pathname === '/studio/short-drama/') {
          target.pathname = '/studio/tv/';
          const headers = new Headers(page.redirect.headers);
          headers.set('Location', target.href);
          return new Response(null, { status: 302, headers });
        }
      }
      return page.redirect;
    }
    const reqUrl = new URL(c.req.url);
    const mergedBase = resolveMergedSiteBase(config, c.req.raw);
    const destination = mergedBase ? mergedStudioPath('/studios/tv') : '/studios/tv';
    return page.finish(new Response(null, {
      status: 302,
      headers: {
        Location: `${destination}${reqUrl.search}`,
        'Cache-Control': 'no-store',
      },
    }));
  });

  // Converge legacy and deprecated Studio routes onto canonical destinations (OPEND-9244 PR 3).
  const legacyRedirectFlags: LegacyRedirectFlags = {
    designStudioEnabled,
    opendesignCloudEnabled: externalOpenDesignConfigured(config),
    gameStudioEnabled,
    opentvCloudEnabled: externalOpenTvConfigured(config),
    motionLane,
    gameShellEnabled: Boolean(config.APP_GAME_SHELL_ENABLED),
  };

  app.on(['GET', 'HEAD'], LEGACY_REDIRECT_PATHS, async (c, next) => {
    const reqUrl = new URL(c.req.url);
    const mergedBase = resolveMergedSiteBase(config, c.req.raw);
    const match = resolveLegacyRedirect(reqUrl.pathname, reqUrl.search, '', {
      ...legacyRedirectFlags,
      // On the merged host, Game Shell and Motion Lane stay disabled just like the client router.
      motionLane: Boolean(legacyRedirectFlags.motionLane) && !mergedBase,
      gameShellEnabled: Boolean(legacyRedirectFlags.gameShellEnabled) && !mergedBase,
    });
    if (!match) return next();
    const page = await preparePage(c, true);
    if (page.redirect) {
      const location = page.redirect.headers.get('location');
      if (location) {
        const rolloutUrl = new URL(location);
        const pagePrefix = config.APP_MERGED_SITE_PAGE_PREFIX;
        if (rolloutUrl.pathname === pagePrefix || rolloutUrl.pathname.startsWith(pagePrefix + '/')) {
          const mergedTarget = mergedStudioPath(match.target);
          const headers = new Headers(page.redirect.headers);
          headers.set('Location', `${rolloutUrl.origin}${pagePrefix}${mergedTarget}`);
          return new Response(null, { status: 302, headers });
        }
      }
      return page.redirect;
    }
    const destination = mergedBase ? mergedStudioPath(match.target) : match.target;
    const status = match.tier === 'permanent' && !page.eligible ? 301 : 302;
    const headers = new Headers({ Location: destination });
    if (status === 302) {
      headers.set('Cache-Control', 'no-store');
    }
    if (config.APP_MERGED_SITE_ORIGIN) {
      headers.set('Vary', appendVary(headers.get('Vary'), 'X-OD-Public-Origin'));
    }
    return page.finish(new Response(null, { status, headers }));
  });
}
