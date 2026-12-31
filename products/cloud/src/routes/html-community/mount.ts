import { publicServerPath, resolveMergedSiteBase, type MergedSiteConfig } from '../../infra/merged-site.ts';
import type { Redis } from 'ioredis';
import { createSeoQuota } from '../../services/html-community/seo-quota.ts';
import type { PublishApprovals } from '../../../shared/publish-approval.ts';
import type { AuthContext } from '../../contracts/auth.ts';
import { createHtmlApprovalGate } from '../../services/html-community/agent-approval.ts';
import { createHtmlAgentUploads } from '../../services/html-community/agent-upload.ts';
import { resolveHtmlCloudViewer } from '../../services/html-community/viewer.ts';
import type { Hono, MiddlewareHandler } from 'hono';
import { isVisibleInPublicHtmlCommunity } from '../../../shared/html-community.ts';
import { parseLocalizedHtmlCommunityPath } from '../../../shared/localized-html-community.ts';
import { createMcpBearerAuthMiddleware, type AuthEnv, type AuthMiddlewareDeps } from '../../auth/middleware.ts';
import { createHtmlAgentUploadRoutes } from './agent-upload.ts';
import type { AuthStore } from '../../auth/store.ts';
import type { Database } from '../../db/client.ts';
import type { WindowedRateLimiter } from '../../infra/request-rate-limit.ts';
import { createCloudHtmlArtifactPublisher } from '../../services/html-community/cloud-publisher.ts';
import { createPgHtmlCommunityStore } from '../../services/html-community/pg-store.ts';
import { createHtmlCommunityPolicy } from '../../services/html-community/policy.ts';
import { createHtmlExploreCatalog, type PrismHtmlEnvironment } from '../../services/html-community/prism-catalog.ts';
import {
  extractHtmlCommunityCategoryParam,
  extractHtmlCommunityItemParam,
  getItemIndexableLocales,
  injectHtmlCommunitySeo,
  isHtmlCommunitySeoPath,
  isProductionSeoOrigin,
  renderHtmlCommunitySitemapXml,
  resolveHtmlCommunityLegacyRedirect,
} from '../../services/html-community/seo.ts';
import { HtmlCommunityService } from '../../services/html-community/service.ts';
import { createFeishuReviewRoutes } from './feishu-review.ts';
import type { ReviewConfig } from '../../services/html-community/review-card.ts';
import { applyReviewAction, retryReviewCard } from '../../services/html-community/review-queue.ts';
import { createHtmlCommunityCmsRoutes } from './cms-admin.ts';
import { createHtmlCommunityRoutes } from './index.ts';
import { createHtmlSnapshotHostRoutes } from './snapshot-host.ts';

export { resolveHtmlCommunityLegacyRedirect };

type HtmlMountConfig = ReviewConfig & MergedSiteConfig & {
  PREVIEW_PUBLIC_ORIGIN?: string;
  objectStorageConfigured?: boolean;
  APP_DATA_DIR?: string;
  TRUST_PROXY_HOPS: number;
  APP_PUBLIC_ORIGIN: string;
  HTML_COMMUNITY_ENABLED?: boolean;
  HTML_COMMUNITY_REVIEW_PREVIEW_SECRET?: string;
  OPENDESIGN_HTML_MODERATION_TOKEN?: string;
  OPENDESIGN_HTML_COMMUNITY_ADMIN_TOKEN?: string;
  HTML_COMMUNITY_AUTO_APPROVE?: boolean;
  HTML_COMMUNITY_FREE_MAX_BYTES?: number;
  HTML_COMMUNITY_PAID_MAX_BYTES?: number;
  HTML_COMMUNITY_FREE_DAILY_DEPLOYS?: number;
  HTML_COMMUNITY_FREE_MAX_PUBLIC_LINKS?: number;
  HTML_COMMUNITY_AUTO_APPROVE_MIN_SCORE?: number;
  PRISM_CONTENT_ENV?: PrismHtmlEnvironment;
  PRISM_PUBLIC_ORIGIN?: string;
  HTML_COMMUNITY_SEO_LLM_ENABLED?: boolean;
  HTML_COMMUNITY_SEO_LLM_USER_DAILY_LIMIT?: number;
  HTML_COMMUNITY_SEO_LLM_SITE_DAILY_LIMIT?: number;
  HTML_COMMUNITY_SEO_LLM_BASE_URL?: string;
  HTML_COMMUNITY_SEO_LLM_API_KEY?: string;
  HTML_COMMUNITY_SEO_LLM_PROVIDER_ID?: string;
  HTML_COMMUNITY_SEO_LLM_FORMAT?: 'json_schema' | 'json_object' | 'off';
  HTML_COMMUNITY_SEO_LLM_TIMEOUT_MS?: number;
  HTML_COMMUNITY_SEO_LLM_MODEL?: string;
};

export function createHtmlCommunityRuntime(deps: {
  logger: Pick<import('../../infra/logger.ts').Logger, 'warn'>;
  redis?: Pick<Redis, 'eval'>;
  db: Database;
  storage: import('../../contracts/storage.ts').StoragePort;
  tickets?: Parameters<typeof createHtmlAgentUploads>[0]['tickets'];
  authStore: AuthStore;
  gateway: import('../../services/account-plan.ts').AccountPlanSource['gateway'];
  publishApprovals: PublishApprovals;
  limiter: WindowedRateLimiter;
  config: HtmlMountConfig;
  shareOrigin: string;
  appOrigin: string;
}) {
  const enabled = deps.config.HTML_COMMUNITY_ENABLED === true;
  const publisher = createCloudHtmlArtifactPublisher({
    shareOrigin: deps.shareOrigin,
    trustedOrigins: [
      deps.shareOrigin,
      ...(deps.config.PREVIEW_PUBLIC_ORIGIN ? [deps.config.PREVIEW_PUBLIC_ORIGIN] : []),
      deps.appOrigin,
    ],
    storage: deps.config.objectStorageConfigured ? deps.storage : undefined,
    dataDir: deps.config.APP_DATA_DIR,
  });
  const policy = createHtmlCommunityPolicy({
    freeMaxBundleBytes: deps.config.HTML_COMMUNITY_FREE_MAX_BYTES,
    paidMaxBundleBytes: deps.config.HTML_COMMUNITY_PAID_MAX_BYTES,
    freeDailyDeployLimit: deps.config.HTML_COMMUNITY_FREE_DAILY_DEPLOYS,
    freeMaxPublicLinks: deps.config.HTML_COMMUNITY_FREE_MAX_PUBLIC_LINKS,
    autoApproveEnabled: deps.config.HTML_COMMUNITY_AUTO_APPROVE,
    autoApproveMinScore: deps.config.HTML_COMMUNITY_AUTO_APPROVE_MIN_SCORE,
  });
  const catalog = createHtmlExploreCatalog({
    prismEnv: deps.config.PRISM_CONTENT_ENV,
    prismPublicOrigin: deps.config.PRISM_PUBLIC_ORIGIN,
  });
  const service = new HtmlCommunityService({
    store: createPgHtmlCommunityStore(deps.db),
    publisher,
    policy,
    catalog,
    reviewConfig: enabled ? deps.config : undefined,
    reviewLogger: deps.logger,
    adminToken: deps.config.OPENDESIGN_HTML_MODERATION_TOKEN || deps.config.OPENDESIGN_HTML_COMMUNITY_ADMIN_TOKEN,
    seoLlmConfig: {
      enabled: deps.config.HTML_COMMUNITY_SEO_LLM_ENABLED && Boolean(deps.config.HTML_COMMUNITY_SEO_LLM_PROVIDER_ID?.trim()),
      ...(deps.redis ? createSeoQuota(deps.redis, deps.config.HTML_COMMUNITY_SEO_LLM_USER_DAILY_LIMIT,
        deps.config.HTML_COMMUNITY_SEO_LLM_SITE_DAILY_LIMIT) : {}),
      baseUrl: deps.config.HTML_COMMUNITY_SEO_LLM_BASE_URL,
      apiKey: deps.config.HTML_COMMUNITY_SEO_LLM_API_KEY,
      providerId: deps.config.HTML_COMMUNITY_SEO_LLM_PROVIDER_ID,
      format: deps.config.HTML_COMMUNITY_SEO_LLM_FORMAT,
      timeoutMs: deps.config.HTML_COMMUNITY_SEO_LLM_TIMEOUT_MS,
      model: deps.config.HTML_COMMUNITY_SEO_LLM_MODEL,
    },
  });
  const htmlAgent = enabled && deps.config.objectStorageConfigured && deps.tickets
    ? createHtmlAgentRuntime({
        origin: deps.appOrigin, storage: deps.storage, tickets: deps.tickets, policy,
        authStore: deps.authStore, gateway: deps.gateway, publishApprovals: deps.publishApprovals, limiter: deps.limiter,
      })
    : undefined;
  return { enabled, service, htmlAgent };
}

export function createHtmlAgentRuntime(deps: Parameters<typeof createHtmlAgentUploads>[0] & {
  authStore: Pick<AuthStore, 'findUserById'>;
  gateway?: import('../../services/account-plan.ts').AccountPlanSource['gateway'];
  publishApprovals: PublishApprovals;
}) {
  return {
    uploads: createHtmlAgentUploads(deps),
    resolveViewer: (auth: AuthContext) => resolveHtmlCloudViewer(auth, deps),
    requireApproval: createHtmlApprovalGate(deps.publishApprovals, deps.origin),
  };
}

export function mountHtmlCommunityShareRoutes(
  app: Hono<AuthEnv>,
  deps: { service: HtmlCommunityService; shareOrigin: string; appOrigin: string },
): void {
  app.route('/share/html', createHtmlSnapshotHostRoutes(deps));
}

export function mountHtmlCommunityApiRoutes(
  app: Hono<AuthEnv>,
  deps: {
    service: HtmlCommunityService;
    db: Database;
    authenticate: MiddlewareHandler<AuthEnv>;
    htmlAgent?: ReturnType<typeof createHtmlAgentRuntime>;
    authDeps: AuthMiddlewareDeps;
    authStore: AuthStore;
    gateway: import('../../services/model-gateway.ts').PlatformModelGateway;
    limiter: WindowedRateLimiter;
    config: HtmlMountConfig;
    shareOrigin: string;
    appOrigin: string;
    previewHostIsolationEnabled: boolean;
  },
): void {
  if (deps.htmlAgent) {
    app.route('/', createHtmlAgentUploadRoutes({
      ...deps.htmlAgent,
      authDeps: deps.authDeps,
      authenticate: createMcpBearerAuthMiddleware(deps.authDeps),
    }));
  }
  app.route(
    '/motion-api/html-community',
    createHtmlCommunityRoutes({
      service: deps.service,
      authenticate: deps.authenticate,
      publicUrl: (request, path) => {
        const base = resolveMergedSiteBase(deps.config, request);
        return base ? base.origin + publicServerPath(path, base) : new URL(path, deps.config.APP_PUBLIC_ORIGIN).href;
      },
      authStore: deps.authStore,
      gateway: deps.gateway,
      limiter: deps.limiter,
      trustProxyHops: deps.config.TRUST_PROXY_HOPS,
      playOrigin: deps.shareOrigin,
      frameAncestors: `'self' ${deps.config.APP_PUBLIC_ORIGIN}`,
      isolatedPreview: deps.previewHostIsolationEnabled || deps.shareOrigin !== deps.appOrigin,
    }),
  );
  if (deps.service.reviewerPreview) {
    app.route('/motion-api/html-review', createFeishuReviewRoutes(deps.config,
      input => applyReviewAction(deps.db, deps.service, input)));
  }
  app.route('/internal/cms/html-explore', createHtmlCommunityCmsRoutes({
    service: deps.service, authenticate: deps.authenticate, publicOrigin: deps.config.APP_PUBLIC_ORIGIN,
    reviewerAccounts: deps.config.HTML_COMMUNITY_REVIEWER_ACCOUNTS,
    retryCard: deps.service.reviewerPreview ? target => retryReviewCard(deps.db, target) : undefined,
  }));

  const serveHtmlSitemap = async (c: { req: { raw: Request } }) => {
    let items;
    try {
      items = await deps.service.listPublicSeoItems({ requireComplete: true });
    } catch {
      return new Response('HTML Explore catalog temporarily unavailable', {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': '30',
        },
      });
    }
    const seoOrigin = resolveHtmlExploreSeoOrigin(deps.config, c.req.raw);
    const xml = renderHtmlCommunitySitemapXml(seoOrigin, items);
    return new Response(xml, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  };
  app.get('/sitemap-html-explore.xml', serveHtmlSitemap);
  app.get('/html-explore/sitemap.xml', serveHtmlSitemap);
}

export function resolveHtmlExploreSeoOrigin(config: MergedSiteConfig, request?: Request): string {
  const base = request ? resolveMergedSiteBase(config, request) : null;
  if (base) return `${base.origin.replace(/\/+$/, '')}${base.pagePrefix.replace(/\/+$/, '')}`;
  return config.APP_PUBLIC_ORIGIN.replace(/\/+$/, '');
}

export async function applyHtmlCommunitySeoToDocument(deps: {
  service: HtmlCommunityService;
  html: string;
  pathname: string;
  appPublicOrigin: string;
}): Promise<Response | { html: string; notFound: boolean; robotsHeaders: Record<string, string> }> {
  if (!isHtmlCommunitySeoPath(deps.pathname)) {
    return { html: deps.html, notFound: false, robotsHeaders: {} };
  }
  const itemParam = extractHtmlCommunityItemParam(deps.pathname);
  const categoryParam = extractHtmlCommunityCategoryParam(deps.pathname);
  const htmlRoute = parseLocalizedHtmlCommunityPath(deps.pathname);
  const seoItem = itemParam
    ? await deps.service.findSeoItem(itemParam).catch(() => new Response('HTML Explore temporarily unavailable', {
        status: 503, headers: { 'Retry-After': '5', 'Cache-Control': 'no-store' },
      }))
    : null;
  if (seoItem instanceof Response) return seoItem;
  const missingItem = Boolean(itemParam && !seoItem);
  const allPublicItems = !missingItem
    ? await deps.service.listPublicSeoItems().catch(() => {
        // fail-open: fall back to empty item list for SSR links
        return [];
      })
    : [];
  const tagParam = htmlRoute?.tag ?? null;
  const listItems = !itemParam
    ? (tagParam
        ? allPublicItems.filter((entry) => entry.tags.some((t) => t.toLowerCase() === tagParam))
        : categoryParam
          ? allPublicItems.filter((entry) => entry.category === categoryParam)
          : allPublicItems)
    : undefined;
  const relatedItems = seoItem
    ? allPublicItems
        .filter((entry) => entry.id !== seoItem.id)
        .sort((a, b) => Number(b.category === seoItem.category) - Number(a.category === seoItem.category) || b.stats.likes - a.stats.likes)
        .slice(0, 6)
    : undefined;
  const activeCategory = seoItem ? seoItem.category : categoryParam;
  const seoOverrides = deps.service.getLocalizedSeoOverrides(htmlRoute?.locale ?? 'en', activeCategory);
  const html = injectHtmlCommunitySeo(deps.html, deps.pathname, deps.appPublicOrigin, seoItem, {
    listItems,
    relatedItems,
    notFound: missingItem,
    ...seoOverrides,
  });
  const itemHasLocale = !seoItem || !htmlRoute || getItemIndexableLocales(seoItem).includes(htmlRoute.locale);
  const itemIndexable = !seoItem || isVisibleInPublicHtmlCommunity(seoItem);
  const robotsHeaders: Record<string, string> =
    missingItem || !isProductionSeoOrigin(deps.appPublicOrigin) || !itemHasLocale || !itemIndexable
      ? { 'X-Robots-Tag': 'noindex, nofollow' }
      : {};
  return { html, notFound: missingItem, robotsHeaders };
}
