import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { buildBrowserTrackingRuntimeConfig } from '../../shared/tracking-runtime-config.ts';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { installMergedSite } from '../../src/entrypoints/merged-site-middleware.ts';
import { MERGED_SITE_ORIGIN_HEADER, type MergedSiteConfig } from '../../src/infra/merged-site.ts';
import { publicPreviewRoutes } from '../../src/routes/games/publication.ts';
import {
  gameShareShellRoutes,
  resolveGameShareShellBaseUrl,
} from '../../src/routes/games/share-shell.ts';
import { publicationRecord } from '../../src/services/game-web-publish.ts';

const TEST_SLUG = 'ef2d05a4-8621-4365-982c-140ec5bdd10e';
const TEST_GAME_ID = '5590c90d-85be-54d5-8879-b0e73f9f5d0f';
const OWNER_USER_ID = 'user_owner_secret_123';
const OTHER_USER_ID = 'user_other_visitor_456';

function mergedConfig(): MergedSiteConfig {
  return {
    APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
    APP_MERGED_SITE_ORIGIN: 'https://open-design.ai',
    APP_MERGED_SITE_PASSTHROUGH: true,
    APP_MERGED_SITE_GATEWAY_HOST: 'gw.open-design.ai',
    APP_MERGED_SITE_PAGE_PREFIX: '/studio',
    APP_MERGED_SITE_API_PREFIX: '/studio/_api/site',
    APP_MERGED_SITE_AUTH_PREFIX: '/studio/_api/game',
    APP_MERGED_SITE_ASSET_PREFIX: '/studio-assets/game',
    APP_MERGED_SITE_SESSION_PATH: '/studio',
    TRUST_PROXY_HOPS: 1,
  };
}

function fakePublication(status: 'active' | 'revoked' | 'missing' = 'active') {
  return {
    origin: 'https://preview.open-design.app',
    async getShareSnapshot(slug: string) {
      if (status === 'missing' || slug !== TEST_SLUG) return null;
      return {
        slug,
        gameId: TEST_GAME_ID,
        title: '捏捏研究所',
        description: '',
        coverUrl: null,
        revision: 'rev-1',
        version: 1,
        webSdkFallback: true,
        status,
        updatedAt: '2026-12-29T00:00:00.000Z',
        location: {
          id: TEST_GAME_ID,
          ownerUserId: OWNER_USER_ID,
          workspaceId: 'ws_secret_999',
          shelfProjectId: null,
        },
      };
    },
  };
}

function makeAuth(userId: string): AuthContext {
  return {
    userId,
    appUserId: userId,
    workspaceId: 'ws_test',
    externalWorkspaceId: 'ws_test',
    workspaceType: 'personal',
    role: 'owner',
    scopes: ['projects:read', 'projects:write'],
    authMode: 'oidc',
    authMethod: 'session_cookie',
    email: `${userId}@example.com`,
  };
}

describe('OPEND-9857: Cloud Game Public Share Minimal Shell & Read-Only Meta', () => {
  it('resolves merged-site share shell URL to https://open-design.ai/studio/g/<slug> for games only', () => {
    const config = mergedConfig();
    const shellBase = resolveGameShareShellBaseUrl(config);
    assert.equal(shellBase, 'https://open-design.ai/studio/g');
    assert.equal(
      resolveGameShareShellBaseUrl({
        ...config,
        APP_MERGED_SITE_ORIGIN: undefined,
      }),
      undefined,
    );

    const now = new Date('2026-12-29T00:00:00.000Z');
    const row = {
      id: 'pub-1',
      gameId: TEST_GAME_ID,
      ownerId: OWNER_USER_ID,
      workspaceId: 'ws-1',
      targetKind: 'game' as const,
      title: '捏捏研究所',
      shelfProjectId: null,
      slug: TEST_SLUG,
      frozenRevision: 'rev-1',
      webSdkFallback: true,
      status: 'published' as const,
      publishedAt: now,
      updatedAt: now,
      version: 1,
      fileCount: 3,
      totalBytes: 1024,
    };

    const gamePub = publicationRecord(row, 'game', 'https://preview.open-design.app', row.gameId, 'index.html', shellBase);
    assert.equal(gamePub.url, `https://open-design.ai/studio/g/${TEST_SLUG}`);

    // Motion and Design MUST keep their existing preview URL unchanged even if shellBase is passed.
    const motionPub = publicationRecord(row, 'motion', 'https://preview.open-design.app', row.gameId, 'index.html', shellBase);
    assert.equal(motionPub.url, `https://preview.open-design.app/share/motion/${TEST_SLUG}/index.html`);

    const designPub = publicationRecord(row, 'design', 'https://preview.open-design.app', row.gameId, 'index.html', shellBase);
    assert.equal(designPub.url, `https://preview.open-design.app/share/design/${TEST_SLUG}/index.html`);
  });

  it('serves minimal 44px shell at /studio/g/:slug with official OpenDesign logo, Make a Game CTA, sandboxed iframe, OG tags, zero PII, and accurate is_owner_view', async () => {
    const config = mergedConfig();
    let currentAuth: AuthContext | null = null;
    const app = new Hono();
    installMergedSite(app, config);
    app.route(
      '/',
      gameShareShellRoutes({
        publication: fakePublication('active'),
        config,
        resolveOptionalAuth: async () => currentAuth,
        getTrackingConfig: () =>
          buildBrowserTrackingRuntimeConfig({
            protocol: 'v2',
            posthogEnabled: true,
            allowlistEnabled: true,
            env: 'test',
            appVersion: '0.1.0',
            appCommit: 'abcdef1',
          }),
      }),
    );

    const reqHeaders = {
      host: 'gw.open-design.ai',
      [MERGED_SITE_ORIGIN_HEADER]: 'https://open-design.ai',
      'accept-language': 'zh-CN,zh;q=0.9',
    };

    // 1. Guest visitor (Chinese)
    const guestRes = await app.fetch(
      new Request(`https://open-design.ai/studio/g/${TEST_SLUG}`, { headers: reqHeaders }),
    );
    assert.equal(guestRes.status, 200);
    const guestHtml = await guestRes.text();
    assert.match(guestHtml, /M145\.5 0C225\.857 0 291 65\.1426 291 145\.5/); // Official OpenDesign logo path
    assert.match(guestHtml, />去做游戏</);
    assert.match(guestHtml, /捏捏研究所/);
    assert.match(guestHtml, /property="og:title" content="捏捏研究所 · OpenDesign"/);
    assert.match(guestHtml, /property="og:url" content="https:\/\/open-design\.ai\/studio\/g\/ef2d05a4-8621-4365-982c-140ec5bdd10e"/);
    assert.match(
      guestHtml,
      /src="https:\/\/preview\.open-design\.app\/share\/game\/ef2d05a4-8621-4365-982c-140ec5bdd10e\/index\.html\?od_shell=1"/,
    );
    assert.match(guestHtml, /sandbox="allow-scripts allow-pointer-lock"/);
    assert.match(guestHtml, /"isOwnerView":false/);
    assert.match(guestHtml, /https:\/\/open-design\.ai\/studio\/agent\?mode=game&amp;od_ref_share=/);
    assert.match(guestHtml, /"trackingUrl":"\/studio\/motion-api\/tracking"/);
    // Zero creator PII leakage in HTML/script
    assert.doesNotMatch(guestHtml, new RegExp(OWNER_USER_ID));
    assert.doesNotMatch(guestHtml, /ws_secret_999/);
    assert.doesNotMatch(guestHtml, /@example\.com/);
    const csp = guestRes.headers.get('content-security-policy') ?? '';
    assert.match(csp, /frame-src https:\/\/preview\.open-design\.app/);
    assert.match(csp, /script-src 'nonce-/);
    assert.doesNotMatch(guestHtml, /backdrop-filter/);
    assert.doesNotMatch(guestHtml, /load_failed/);
    assert.match(guestHtml, /'network_error'/);
    assert.match(guestHtml, /var canTrack=!dnt&&Boolean\(C\.trackingEnabled\);/);
    assert.match(guestHtml, /if\(C\.workId\)\{/);

    // 2. Owner visitor (English)
    currentAuth = makeAuth(OWNER_USER_ID);
    const ownerRes = await app.fetch(
      new Request(`https://open-design.ai/studio/g/${TEST_SLUG}`, {
        headers: { ...reqHeaders, 'accept-language': 'en-US,en;q=0.9' },
      }),
    );
    assert.equal(ownerRes.status, 200);
    const ownerHtml = await ownerRes.text();
    assert.match(ownerHtml, />Make a Game</);
    assert.match(ownerHtml, /"isOwnerView":true/);
    assert.doesNotMatch(ownerHtml, new RegExp(OWNER_USER_ID));

    // 3. Other signed-in visitor -> isOwnerView=false on JSON metadata endpoint
    currentAuth = makeAuth(OTHER_USER_ID);
    const metaRes = await app.fetch(
      new Request(`https://open-design.ai/studio/api/public/game-shares/${TEST_SLUG}`, { headers: reqHeaders }),
    );
    assert.equal(metaRes.status, 200);
    const metaJson = (await metaRes.json()) as Record<string, unknown>;
    assert.equal(metaJson.slug, TEST_SLUG);
    assert.equal(metaJson.workId, TEST_GAME_ID);
    assert.equal(metaJson.title, '捏捏研究所');
    assert.equal(metaJson.status, 'active');
    assert.equal(metaJson.isOwnerView, false);
    assert.equal('ownerId' in metaJson, false);
    assert.equal('ownerUserId' in metaJson, false);
    assert.equal('email' in metaJson, false);
  });

  it('renders friendly 404 fallback with CTA when share is revoked or missing (never raw JSON)', async () => {
    const config = mergedConfig();
    const app = new Hono();
    installMergedSite(app, config);
    app.route('/', gameShareShellRoutes({ publication: fakePublication('revoked'), config }));

    const res = await app.fetch(
      new Request(`https://open-design.ai/studio/g/${TEST_SLUG}`, {
        headers: {
          host: 'gw.open-design.ai',
          [MERGED_SITE_ORIGIN_HEADER]: 'https://open-design.ai',
          'accept-language': 'zh-CN',
        },
      }),
    );
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type') ?? '', /text\/html/);
    const html = await res.text();
    assert.match(html, /该游戏已停止分享/);
    assert.match(html, />去做游戏</);
    assert.doesNotMatch(html, /<iframe/);
  });

  it('allows merged-site origin in preview frame-ancestors and suppresses duplicate v2 snippet when od_shell=1', async () => {
    const tracking = createCloudTracking(
      '0.1.0',
      {
        APP_TRACKING_ENABLED: '1',
        APP_TRACKING_ENV: 'production',
        APP_POSTHOG_TOKEN: 'phc_prod_key',
        APP_POSTHOG_HOST: 'https://us.i.posthog.com',
      },
      { posthogFetch: async () => Response.json({ status: 1 }) },
    );

    const app = new Hono();
    app.route(
      '/share/game',
      publicPreviewRoutes(
        'game',
        {
          origin: 'https://preview.open-design.app',
          readShare: async () => Buffer.from('<!doctype html><html><body><h1>Game</h1></body></html>'),
          getShareTrackingMeta: async () => ({ workId: TEST_GAME_ID, ownerId: OWNER_USER_ID }),
        },
        'https://apps.open-design.ai',
        {
          cloudTracking: tracking,
          extraFrameAncestors: ['https://open-design.ai'],
        },
      ),
    );

    const res = await app.fetch(
      new Request(`https://preview.open-design.app/share/game/${TEST_SLUG}/index.html`),
    );
    assert.equal(res.status, 200);
    const csp = res.headers.get('content-security-policy') ?? '';
    assert.match(csp, /frame-ancestors 'self' https:\/\/apps\.open-design\.ai https:\/\/open-design\.ai/);
    const html = await res.text();
    assert.match(html, /data-od-tracking-v2="1"/);
    assert.match(html, /if\(qs\.get\("od_shell"\)==="1"\)return;/);
  });
});
