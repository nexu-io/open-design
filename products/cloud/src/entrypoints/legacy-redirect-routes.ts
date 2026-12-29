import type { Hono } from 'hono';
import { mergedStudioPath } from '../../shared/merged-studio-path.ts';
import type { AuthEnv } from '../auth/middleware.ts';
import type { AppConfig } from '../infra/config.ts';
import { resolveMergedSiteBase } from '../infra/merged-site.ts';
import { externalOpenTvConfigured } from './api-origins.ts';
import type { createPageRollout } from './legacy-page-rollout.ts';

export interface LegacyPageRedirectDeps {
  config: AppConfig;
  preparePage: ReturnType<typeof createPageRollout>;
}

export function registerLegacyPageRedirects(app: Hono<AuthEnv>, deps: LegacyPageRedirectDeps): void {
  const { config, preparePage } = deps;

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
}
