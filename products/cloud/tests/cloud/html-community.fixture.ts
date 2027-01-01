import type { HtmlSeoLlmConfig } from '../../src/services/html-community/seo-enrichment.ts';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono, type MiddlewareHandler } from 'hono';
import { apiUrl } from '../../shared/api-paths.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { AuthEnv } from '../../src/auth/middleware.ts';
import { WindowedRateLimiter } from '../../src/infra/request-rate-limit.ts';
import { createInMemoryHtmlCommunityStore } from './html-community-test-store.ts';
import { createCloudHtmlArtifactPublisher } from '../../src/services/html-community/cloud-publisher.ts';
import { createHtmlCommunityPolicy } from '../../src/services/html-community/policy.ts';
import { HtmlCommunityService } from '../../src/services/html-community/service.ts';
import { createHtmlCommunityRoutes } from '../../src/routes/html-community/index.ts';
import { createHtmlCommunityCmsRoutes } from '../../src/routes/html-community/cms-admin.ts';
import { createHtmlSnapshotHostRoutes } from '../../src/routes/html-community/snapshot-host.ts';

export function makeAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    authMode: 'oidc',
    authMethod: 'session_cookie',
    userId: 'user-free-1',
    appUserId: 'user-free-1',
    workspaceId: 'ws-1',
    role: 'viewer',
    scopes: ['projects:read', 'projects:write', 'mcp:tools'],
    email: 'creator@example.com',
    displayName: 'Alice Creator',
    ...overrides,
  };
}

export async function createHarness(options?: {
  authenticate?: MiddlewareHandler<AuthEnv>;
  catalog?: import('../../src/services/html-community/ports.ts').HtmlCatalogPort;
  reviewConfig?: import('../../src/services/html-community/review-card.ts').ReviewConfig;
  store?: ReturnType<typeof createInMemoryHtmlCommunityStore>;
  seoLlmConfig?: HtmlSeoLlmConfig;
  billing?: { plan: string; unavailable?: boolean };
  autoApproveEnabled?: boolean;
  freeDailyDeployLimit?: number;
  freeMaxPublicLinks?: number;
  freeMaxBundleBytes?: number;
}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'html-explore-cloud-'));
  const shareOrigin = 'https://share.open-design.ai';
  const appOrigin = 'https://open-design.ai';
  const adminToken = randomUUID();

  const users = new Map<string, { id: string; appUserId: string; displayName: string; email: string; planTier: string | null }>([
    ['user-free-1', { id: 'user-free-1', appUserId: 'user-free-1', displayName: 'Alice Free', email: 'alice@example.com', planTier: 'free' }],
    ['user-plus-1', { id: 'user-plus-1', appUserId: 'user-plus-1', displayName: 'Bob Plus', email: 'bob@example.com', planTier: 'plus' }],
  ]);

  const store = options?.store ?? createInMemoryHtmlCommunityStore();
  const publisher = createCloudHtmlArtifactPublisher({
    shareOrigin,
    trustedOrigins: [shareOrigin, appOrigin],
    dataDir: dir,
  });
  const service = new HtmlCommunityService({
    catalog: options?.catalog,
    reviewConfig: options?.reviewConfig,
    seoLlmConfig: options?.seoLlmConfig,
    store,
    publisher,
    policy: createHtmlCommunityPolicy({
      freeDailyDeployLimit: options?.freeDailyDeployLimit ?? 10,
      freeMaxPublicLinks: options?.freeMaxPublicLinks ?? 30,
      freeMaxBundleBytes: options?.freeMaxBundleBytes ?? 20 * 1024 * 1024,
      autoApproveEnabled: options?.autoApproveEnabled ?? false,
    }),
    adminToken,
  });

  const authenticate: MiddlewareHandler<AuthEnv> = options?.authenticate ?? (async (c, next) => {
    const uid = c.req.header('x-test-user');
    if (!uid) return c.json({ error: { code: 'UNAUTHORIZED', message: 'Sign in required' } }, 401);
    const role = (c.req.header('x-test-role') as 'viewer' | 'editor' | 'owner') || 'viewer';
    c.set('auth', makeAuth({ userId: uid, appUserId: uid, role }));
    return next();
  });

  const app = new Hono<AuthEnv>();
  app.route(
    apiUrl('html-community'),
    createHtmlCommunityRoutes({
      service,
      authenticate,
      publicUrl: (_request, path) => appOrigin + path,
      gateway: options?.billing ? { getBillingSummary: async () => ({ ...options.billing!, mediaEntitlement: 'unknown' as const }) } : {},
      authStore: {
        findUserById: async (id) => (users.get(id) as never) ?? null,
      },
      limiter: new WindowedRateLimiter(),
      trustProxyHops: 0,
      playOrigin: shareOrigin,
      frameAncestors: `'self' ${appOrigin}`,
      isolatedPreview: true,
    }),
  );
  app.route('/internal/cms/html-explore', createHtmlCommunityCmsRoutes({
    service, authenticate, publicOrigin: appOrigin, reviewerAccounts: JSON.stringify([{ userId: 'user-free-1' }, { userId: 'reviewer' }]),
  }));
  app.route('/share/html', createHtmlSnapshotHostRoutes({ service, shareOrigin, appOrigin }));

  return {
    app,
    authenticate,
    publisher,
    store,
    service,
    adminToken,
    dataDir: dir,
    shareOrigin,
    appOrigin,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

export const uncertainSeoStyles = [
  '<link rel="stylesheet" href="theme.css">',
  '<style>@import "theme.css";</style>',
  '<style>@media screen{@media (min-width:1px){.tour{display:none}}}</style>',
  '<style media="print">main{visibility:hidden}</style>',
  '<style>.TOUR{DISPLAY:NONE}</style>',
  '<style>.tour{display:none}.tour{display:block}</style>',
  '<style>.tour{display:none}.broken{</style>',
  '<style>.tour{display:grid</style>',
  '<style>.tour{display:flex}',
  '<style>.tour{display:grid}' + ' '.repeat(128 * 1024) + '.tour{display:none}</style>',
  ...['display:', 'display:var(--mode)', 'display:inherit', 'display:bogus', 'display:n\\6f ne',
    'd\\69 splay:none', 'visibility:collapse', 'opacity:0', 'opacity:0%', 'opacity:calc(0)',
    'content-visibility:auto', 'content-visibility:hidden', 'font-size:0px',
  ].map(rule => '<style>.tour{' + rule + '}</style>'),
];
