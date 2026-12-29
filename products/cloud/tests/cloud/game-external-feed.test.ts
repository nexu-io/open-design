import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it, type TestContext } from 'node:test';
import {
  InMemoryAuthCache,
  InMemoryAuthStore,
  OidcService,
  SESSION_COOKIE_NAME,
  SILENT_SESSION_COOKIE_NAME,
  createBrowserSession,
  silentSessionBinding,
} from '../../src/auth/index.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import type { Database } from '../../src/db/client.ts';
import {
  createApiApp,
  type ApiEventBusPort,
  type ApiQueuesPort,
} from '../../src/entrypoints/api.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { GameCommunityService } from '../../src/services/game-community.ts';
import { MockModelGateway } from '../../src/services/mock-model-adapter.ts';

async function mockCommunityFeed(t: TestContext, name: string) {
  const endpoint = `https://feed.example.test/${name}.json`;
  const previous = process.env;
  process.env = { ...previous, APP_COMMUNITY_FEED_URL: endpoint, APP_FEEDS_OFFLINE: '0' };
  t.after(() => { process.env = previous; });
  const [post] = JSON.parse(await readFile(new URL('../../shared/game-community-feed.json', import.meta.url), 'utf8'));
  const state = { ids: [name] };
  const upstream = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, endpoint);
    return Response.json(state.ids.map(id => ({ ...post, id })));
  });
  return { state, upstream };
}

function createOidcTestApi(
  runtimeRoot: string,
  envOverrides: Record<string, string | undefined> = {},
  db = {} as Database,
) {
  const config = parseConfig({
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PRODUCT: 'opengame',
    APP_PUBLIC_ORIGIN: 'https://opengame.example.test',
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: 'https://amr-api.example.test/oauth',
    OIDC_CLIENT_ID: 'opengame-test-client',
    OIDC_CLIENT_SECRET: 'opengame-test-secret',
    SESSION_SECRET: 'a'.repeat(32),
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
    S3_ENDPOINT: 'http://127.0.0.1:9000',
    S3_BUCKET: 'openmotion',
    ...envOverrides,
  });

  const storage = {} as unknown as StoragePort;
  const queues = {} as unknown as ApiQueuesPort;
  const authStore = new InMemoryAuthStore();
  const eventBus = {
    publish: async () => {},
    subscribe: () => () => {},
    checkHealth: async () => true,
  } as unknown as ApiEventBusPort;

  return {
    ...createApiApp({
      config,
      db,
      storage,
      queues,
      eventBus,
      authStore,
      authCache: new InMemoryAuthCache(),
      gateway: new MockModelGateway(),
      runtimeRoot,
      disableWelcomeBootstrap: true,
    }),
    // The seeded in-memory store stays available so tests can create and revoke real sessions.
    authStore,
  };
}

describe('Cloud guest public external playable routes, HTML auth hints, and auth isolation', () => {
  it('serves market and trend boards to guests under both game prefixes', async (t) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'opengame-market-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const { app } = createOidcTestApi(dir);
    for (const prefix of ['/cloud-api/games', '/motion-api/games']) {
      const market = await app.request(prefix + '/market-trends');
      const board = await app.request(prefix + '/trend-board');
      assert.equal(market.status, 200);
      assert.equal(board.status, 200);
      assert.ok((await market.json()).regions.global.length);
      assert.ok(Array.isArray((await board.json()).items));
    }
  });

  it('coalesces guest mark queries, refreshes expired counts, and retries failed reads', async t => {
    const handle = createDbHandle({ connectionString: 'postgres://localhost/unused' });
    t.after(() => handle.close());
    const service = new GameCommunityService(handle.db);
    let fail = false;
    const query = t.mock.method(handle.pool, 'query', async () => {
      if (fail) throw new Error('Temporary database failure');
      return { rows: [] };
    });
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });

    await Promise.all(Array.from({ length: 8 }, () => service.snapshot(null)));
    await service.snapshot(null);
    assert.equal(query.mock.callCount(), 1);

    t.mock.timers.tick(10_001);
    fail = true;
    await assert.rejects(() => service.snapshot(null));
    fail = false;
    await service.snapshot(null);
    assert.equal(query.mock.callCount(), 3);
  });

  it('persists account marks across two API instances and leaves guest reads public', {
    skip: !process.env.OPENMOTION_TEST_DATABASE_URL,
  }, async t => {
    const { state, upstream } = await mockCommunityFeed(t, 'remote-account-post');
    const connectionString = process.env.OPENMOTION_TEST_DATABASE_URL!;
    await runMigrations({ connectionString });
    const handle = createDbHandle({ connectionString });
    const dir = await mkdtemp(path.join(tmpdir(), 'opengame-community-'));
    const accounts: string[] = [];
    t.after(async () => {
      await handle.pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [accounts]);
      await handle.close();
      await rm(dir, { recursive: true, force: true });
    });
    const client = async () => {
      const { app, authStore } = createOidcTestApi(dir, {}, handle.db);
      const { user, workspace } = authStore.seedWorkspace({ role: 'owner', name: 'Community reader' });
      await handle.pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES ($1,$2,$2)', [user.id, user.id]);
      accounts.push(user.id);
      const session = await createBrowserSession(authStore, { userId: user.id, workspaceId: workspace.id });
      const headers = { cookie: `${SESSION_COOKIE_NAME}=${session.token}`, origin: 'https://opengame.example.test', 'content-type': 'application/json' };
      return {
        app,
        get: async () => (await app.request('/motion-api/games/community-feed', { headers })).json(),
        put: async (target: string, body: object) => {
          const res = await app.request('/cloud-api/games/' + target, { method: 'PUT', headers, body: JSON.stringify(body) });
          assert.equal(res.status, 200, await res.text());
        },
      };
    };
    const a = await client(), b = await client();
    const guest = await a.app.request('/cloud-api/games/community-feed');
    assert.equal(guest.status, 200);
    assert.match(guest.headers.get('cache-control') ?? '', /no-store/);
    const feed = await guest.json(), id = feed.items[0].id;
    assert.equal(feed.source, 'remote');
    assert.equal(id, 'remote-account-post');
    const base = feed.recorded[id]?.likes ?? 0;
    const mark = `community-feed/${id}/like`;
    const reaction = `community-feed/${id}/reactions`;
    assert.equal((await a.app.request('/cloud-api/games/' + mark, { method: 'PUT' })).status, 401);
    await Promise.all([a.put(mark, { liked: true }), a.put(mark, { liked: true }), a.put(reaction, { reaction: 'fire', on: true })]);
    await a.put('community-follows', { communities: ['steam'], topics: [] });
    const guestAfterWrite = await (await a.app.request('/cloud-api/games/community-feed')).json();
    assert.equal(guestAfterWrite.recorded[id].likes, base + 1);
    assert.deepEqual(guestAfterWrite.viewer.liked, []);
    const [first, second] = await Promise.all([a.get(), b.get()]);
    assert.equal(second.recorded[id].likes, base + 1);
    assert.deepEqual(first.viewer.reactions[id], ['fire']);
    assert.deepEqual(first.viewer.follows.communities, ['steam']);
    assert.deepEqual(second.viewer, { liked: [], reactions: {}, follows: { communities: [], topics: [] } });
    await b.put(mark, { liked: true });
    await a.put(mark, { liked: false });
    const reloaded = await a.get();
    assert.deepEqual(reloaded.viewer.liked, []);
    assert.equal(reloaded.recorded[id].likes, base + 1);

    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    state.ids = [];
    t.mock.timers.tick(300_001);
    const removed = await b.get();
    assert.equal(removed.source, 'remote');
    assert.deepEqual([removed.items, removed.viewer.liked, removed.totals, removed.recorded], [[], [], {}, {}]);
    assert.deepEqual((await a.get()).viewer.follows.communities, ['steam']);
    state.ids = [id];
    t.mock.timers.tick(300_001);
    const restored = await b.get();
    assert.deepEqual(restored.viewer.liked, [id]);
    assert.equal(restored.recorded[id].likes, base + 1);
    assert.equal(upstream.mock.callCount(), 3);
  });

  it('shares remote replacements between guest feed routes and the authenticated Community MCP dispatcher', async t => {
    const { state, upstream } = await mockCommunityFeed(t, 'remote-parity');
    const handle = createDbHandle({ connectionString: 'postgres://localhost/unused' });
    t.after(() => handle.close());
    t.mock.method(handle.pool, 'query', async () => ({ rows: [] }));
    const dir = await mkdtemp(path.join(tmpdir(), 'opengame-community-parity-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const { app, authStore } = createOidcTestApi(dir, {}, handle.db);
    const { user, workspace } = authStore.seedWorkspace({ role: 'owner', name: 'Community reader' });
    const session = await createBrowserSession(authStore, { userId: user.id, workspaceId: workspace.id });
    const headers = { cookie: `${SESSION_COOKIE_NAME}=${session.token}`, origin: 'https://opengame.example.test', 'content-type': 'application/json' };
    const query = (args: object) => app.request('/motion-api/phase1/call', {
      method: 'POST', headers, body: JSON.stringify({ name: 'openmotion_game_community', arguments: args }),
    });
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    for (const prefix of ['/cloud-api', '/motion-api']) {
      const res = await app.request(prefix + '/games/community-feed', { headers: { cookie: `${SESSION_COOKIE_NAME}=expired-session-token` } });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('cache-control') ?? '', /no-store/);
      const feed = await res.json();
      assert.equal(feed.authenticated, false);
      assert.deepEqual(feed.items.map((entry: { id: string }) => entry.id), state.ids);
      const paged = await app.request(prefix + '/games/community-feed?limit=1&locale=ja');
      assert.equal(paged.status, 200);
      assert.match(paged.headers.get('cache-control') ?? '', /no-store/);
      const page = await paged.json();
      assert.equal(page.authenticated, false);
      assert.equal(page.translations.locale, 'ja');
      assert.deepEqual(page.items, feed.items);
      const denied = await app.request(prefix + '/games/community-feed?limit=1', { headers: { authorization: 'Bearer invalid-token' } });
      assert.equal(denied.status, 401);
      const result = await query({});
      assert.equal(result.status, 200);
      const mcp = await result.json();
      assert.equal(mcp.dataSource.kind, 'remote');
      assert.equal(mcp.dataSource.kind, feed.source);
      assert.deepEqual(mcp.items.map((entry: { id: string }) => entry.id), state.ids);
      if (prefix === '/cloud-api') {
        state.ids = ['remote-replacement'];
        t.mock.timers.tick(300_001);
      }
    }
    assert.equal((await query({ id: 'remote-parity' })).status, 404);
    const write = await app.request('/cloud-api/games/community-feed/remote-parity/like', {
      method: 'PUT', headers, body: JSON.stringify({ liked: true }),
    });
    assert.equal(write.status, 404);
    const invalidToken = await app.request('/cloud-api/games/community-feed', { headers: { authorization: 'Bearer invalid-token' } });
    assert.equal(invalidToken.status, 401);
    assert.equal(upstream.mock.callCount(), 2);
  });

  it('serves a sparse verified remote feed to guests and reuses it across both route prefixes', async t => {
    const dir = await mkdtemp(path.join(tmpdir(), 'opengame-sparse-feed-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const { app } = createOidcTestApi(dir);
    const endpoint = 'https://feed.example.test/sparse.json';
    const previousEnv = process.env;
    process.env = { ...previousEnv, APP_EXTERNAL_FEED_URL: endpoint, APP_FEEDS_OFFLINE: 'false' };
    t.after(() => { process.env = previousEnv; });
    const game = {
      id: 'ext-onlinegames-arcade', title: 'Arcade', provider: 'onlinegames',
      sourceUrl: 'https://www.onlinegames.io/arcade/',
      embedUrl: 'https://cloud.onlinegames.io/arcade/index.html',
      coverUrl: 'https://cloud.onlinegames.io/arcade/cover.webp',
      ipClean: true, probe: { passed: true }, allowRemix: true,
    };
    const upstream = t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
      assert.equal(String(input), endpoint);
      return Response.json({ schemaVersion: 1, games: [game, { ...game, id: 'ext-rejected', probe: { passed: false } }] });
    });
    for (const prefix of ['/cloud-api', '/motion-api']) {
      const response = await app.request(prefix + '/games/external-feed');
      assert.equal(response.status, 200);
      const { games } = await response.json();
      assert.deepEqual(games.map((entry: typeof game) => entry.id), [game.id]);
      assert.equal(games[0].coverUrl, game.coverUrl);
      assert.equal(games[0].allowRemix, false);
    }
    assert.equal(upstream.mock.callCount(), 1);
  });

  it('serves external-feed and allowlisted external-cover publicly under /cloud-api and /motion-api without auth', async (t) => {
    const runtimeRoot = await mkdtemp(path.join(tmpdir(), 'om-guest-ext-'));
    t.after(() => rm(runtimeRoot, { recursive: true, force: true }));

    const { app } = createOidcTestApi(runtimeRoot);

    let sampleWithCover: { id: string; coverUrl: string } | undefined;
    for (const endpoint of ['/cloud-api/games/external-feed', '/motion-api/games/external-feed']) {
      const res = await app.request(endpoint);
      assert.equal(res.status, 200, `expected 200 for guest ${endpoint}`);
      assert.match(res.headers.get('cache-control') ?? '', /public/);
      const feed = (await res.json()) as {
        schemaVersion: number;
        sourceMode: string;
        games: Array<{ id: string; coverUrl: string | null; allowRemix: boolean; ipClean: boolean }>;
      };
      assert.equal(feed.schemaVersion, 1);
      assert.equal(feed.sourceMode, 'external-embed');
      assert.ok(Array.isArray(feed.games) && feed.games.length > 0, 'expected non-empty verified external feed');
      assert.ok(feed.games.every((item) => item.allowRemix === false && item.ipClean === true));
      sampleWithCover ??= feed.games.find((item): item is { id: string; coverUrl: string; allowRemix: boolean; ipClean: boolean } => Boolean(item.coverUrl));
    }
    assert.ok(sampleWithCover, 'expected at least one external feed game with an allowlisted coverUrl');

    // Unknown, traversal, and route-collision IDs fail closed with 404 (never 401 or SSRF fetch).
    const originalFetch = globalThis.fetch;
    const fetchedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      fetchedUrls.push(url);
      if (url === sampleWithCover!.coverUrl) {
        return new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x01, 0x02]), {
          status: 200,
          headers: { 'content-type': 'image/webp' },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
    });

    for (const badId of ['unknown-nonexistent-id', 'files', 'export', 'https%3A%2F%2Fevil.invalid']) {
      const badRes = await app.request(`/cloud-api/games/external-cover/${badId}`);
      assert.equal(badRes.status, 404, `expected 404 for unknown cover id ${badId}`);
    }
    assert.equal(fetchedUrls.length, 0, 'unknown cover IDs must never trigger upstream fetches');

    for (const prefix of ['/cloud-api/games/external-cover', '/motion-api/games/external-cover']) {
      const coverRes = await app.request(`${prefix}/${encodeURIComponent(sampleWithCover.id)}`);
      assert.equal(coverRes.status, 200, `expected 200 for allowlisted guest cover on ${prefix}`);
      assert.equal(coverRes.headers.get('content-type'), 'image/webp');
      assert.equal(coverRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(coverRes.headers.get('content-security-policy'), "default-src 'none'; sandbox");
      assert.deepEqual(new Uint8Array(await coverRes.arrayBuffer()), new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x01, 0x02]));
    }
    assert.deepEqual(fetchedUrls, [sampleWithCover.coverUrl], 'allowlisted cover should be fetched once and cached');
  });

  it('preserves strict 401 auth isolation on protected APIs while degrading stale cookies on public model catalog/status', async (t) => {
    const runtimeRoot = await mkdtemp(path.join(tmpdir(), 'om-guest-auth-'));
    t.after(() => rm(runtimeRoot, { recursive: true, force: true }));

    const { app } = createOidcTestApi(runtimeRoot);

    for (const [method, url] of [
      ['GET', '/motion-api/account/summary'],
      ['GET', '/motion-api/projects'],
      ['GET', '/motion-api/project/status?view=summary'],
      ['GET', '/cloud-api/super-agent/chats'],
      ['GET', '/cloud-api/super-agent/resources?limit=48'],
      ['PUT', '/cloud-api/agent-runtimes/default'],
      ['GET', '/cloud-api/agent-runtimes/bridge/script'],
      ['GET', '/cloud-api/settings/agents'],
      ['POST', '/motion-api/diagnostics/events'],
      ['POST', '/motion-api/phase1/call'],
      ['POST', '/cloud-api/games/ball-match/reaction'],
    ] as const) {
      const res = await app.request(url, {
        method,
        ...(method === 'POST' || method === 'PUT' ? { headers: { 'content-type': 'application/json' }, body: '{}' } : {}),
      });
      assert.equal(res.status, 401, `expected 401 for unauthenticated ${method} ${url}`);
    }

    // Expired/revoked om_session cookies degrade cleanly to guest read on public model catalog/status and
    // public cloud runtime directory, while explicit invalid Bearer headers remain strictly 401.
    for (const url of [
      '/motion-api/models/catalog',
      '/motion-api/models/status',
      '/cloud-api/agent-runtimes',
      '/motion-api/agent-runtimes',
    ]) {
      const guestRes = await app.request(url);
      assert.equal(guestRes.status, 200, `expected guest 200 for ${url}`);

      const expiredCookieRes = await app.request(url, {
        headers: { cookie: `${SESSION_COOKIE_NAME}=expired-session-token` },
      });
      assert.equal(expiredCookieRes.status, 200, `expected expired cookie fallback 200 for ${url}`);

      const invalidBearerRes = await app.request(url, {
        headers: { authorization: 'Bearer invalid-token' },
      });
      assert.equal(invalidBearerRes.status, 401, `expected invalid Bearer 401 for ${url}`);
    }
  });

  for (const [host, flag, mounted, product = 'opengame', lane] of [
    ['app.example.test', undefined, false],
    ['app.example.test', 'false', false],
    ['app.example.test', 'true', true],
    ['app.example.test', 'true', false, 'opengame', 'false'],
    ['app.example.test', 'false', false, 'opengame', 'false'],
    ['app.example.test', 'false', true, 'opengame', 'true'],
    ['opengame-ogsd.example.test', 'true', true, 'opengame', 'false'],
    ['opengame-ogsd.example.test', 'false', true],
    ['opengame-ogsd.example.test', 'true', true],
    ['sub.opengame-ogsd.example.test', undefined, false],
    ['app.example.test', 'true', false, 'openmotion'],
  ] as const) {
    it(`keeps Studio and interactive auth aligned for ${product} on ${host} with shell=${flag ?? 'unset'} and lane=${lane ?? 'inherit'}`, async t => {
      const dir = await mkdtemp(path.join(tmpdir(), 'om-shell-'));
      t.after(() => rm(dir, { recursive: true, force: true }));
      await mkdir(path.join(dir, 'studio/build'), { recursive: true });
      await writeFile(path.join(dir, 'studio/build/index.html'), '<html><head></head><body></body></html>');
      t.mock.method(OidcService.prototype, 'discover', async () => ({
        issuer: 'https://amr-api.example.test/oauth',
        authorization_endpoint: 'https://amr-api.example.test/authorize',
        token_endpoint: 'https://amr-api.example.test/token',
      }));
      const { app } = createOidcTestApi(dir, {
        APP_PRODUCT: product, APP_PUBLIC_ORIGIN: `https://${host}`, APP_GAME_SHELL_ENABLED: flag,
        APP_MOTION_LANE_ENABLED: lane,
      });
      const motion = await app.request('/motion');
      // Without its own Motion lane, the host sends the legacy path to the canonical Studio page.
      assert.equal(motion.status, mounted ? 200 : 302);
      assert.equal(motion.headers.get('location'), mounted ? null : '/studios/motion');
      const page = mounted ? motion : await app.request('/studios/motion');
      assert.equal(page.status, 200);
      const html = await page.text();
      const runtime = html.match(/<meta name="openmotion-runtime" [^>]*>/)?.[0];
      assert.ok(runtime);
      assert.equal(runtime.includes('data-motion-lane="1"'), mounted);
      assert.equal(runtime.includes('data-game-shell="1"'), flag === 'true');
      const login = await app.request('/auth/login');
      assert.equal(login.status, mounted ? 200 : 302);
      if (mounted) assert.match(await login.text(), /om:account-switch-pending/);
    });
  }

  it('serves and revalidates Studio SPA HTML by country and authentication state', { timeout: 10_000 }, async (t) => {
    const runtimeRoot = await mkdtemp(path.join(tmpdir(), 'om-guest-html-'));
    t.after(() => rm(runtimeRoot, { recursive: true, force: true }));
    await mkdir(path.join(runtimeRoot, 'studio/build'), { recursive: true });
    await writeFile(
      path.join(runtimeRoot, 'studio/build/index.html'),
      '<!doctype html><html><head><title>Studio</title></head><body><div id="root"></div></body></html>',
      'utf8',
    );

    const config = { APP_DATA_DIR: runtimeRoot, PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test' };
    const { app, authStore } = createOidcTestApi(runtimeRoot, config);
    const projectId = '10000000-0000-4000-8000-000000000001';
    const requestPage = (headers: Record<string, string>) => app.request(`/editor/${projectId}`, { headers });
    const us = { 'CF-IPCountry': 'us' };

    const guestRes = await requestPage(us);
    assert.equal(guestRes.status, 200);
    assert.equal(guestRes.headers.get('cache-control'), 'private, no-cache');
    assert.deepEqual(new Set(guestRes.headers.get('vary')?.toLowerCase().split(/,\s*/)), new Set([
      'cookie', 'authorization', 'accept-encoding', 'accept-language', 'cf-ipcountry', 'x-vercel-ip-country', 'cloudfront-viewer-country', 'x-country-code',
    ]));
    const guestHtml = await guestRes.text();
    assert.ok(!guestHtml.includes('data-motion-lane'));
    assert.ok(guestHtml.includes('<script type="application/json" id="__OM_IP_COUNTRY__">"US"</script>'));
    assert.ok(guestHtml.includes('<script type="application/json" id="__OM_SOURCE_PRODUCT__">"opengame"</script>'));
    const guestTag = guestRes.headers.get('etag') ?? '';
    const guestDigest = createHash('sha256').update(guestHtml).digest('hex');
    assert.match(guestTag, new RegExp(`^"sha256:${guestDigest}:[A-Za-z0-9_-]{43}"$`));
    const enforcing = createOidcTestApi(runtimeRoot, { ...config, STUDIO_CSP_ENFORCE: 'true' });
    const switched = await enforcing.app.request(`/editor/${projectId}`, { headers: { ...us, 'If-None-Match': guestTag } });
    assert.equal(switched.status, 200);
    assert.equal(await switched.text(), guestHtml);
    assert.notEqual(switched.headers.get('etag'), guestTag);
    assert.equal(switched.headers.get('content-security-policy'), guestRes.headers.get('content-security-policy-report-only'));
    assert.ok(guestHtml.includes('<meta name="cloud-features" content="gameStudio">'));
    assert.ok(guestHtml.includes('<meta name="openmotion-runtime" content="cloud-diskless" data-editor-open="1" data-file-source="query" data-html-community-disabled="1">'));
    assert.ok(guestHtml.includes('<meta name="openmotion-auth" content="guest" data-one-tap="0" data-embedded-auth="0">'));
    assert.ok(!guestHtml.includes('data-editor-bootstrap'), 'guests must not receive authenticated editor fetch preloads');

    const cn = await requestPage({ 'CF-IPCountry': 'XX', 'X-Vercel-IP-Country': 'cn', 'If-None-Match': guestTag });
    assert.equal(cn.status, 200);
    assert.equal(await cn.text(), guestHtml.replace('<script type="application/json" id="__OM_IP_COUNTRY__">"US"</script>', '<script type="application/json" id="__OM_IP_COUNTRY__">"CN"</script>'));
    assert.notEqual(cn.headers.get('etag'), guestTag);
    const missing = await requestPage({ 'If-None-Match': guestTag });
    assert.equal(missing.status, 200);
    assert.doesNotMatch(await missing.text(), /id="__OM_IP_COUNTRY__"/);
    const missingTag = missing.headers.get('etag');
    assert.ok(missingTag);
    const invalid = await requestPage({ 'X-Country-Code': 'INVALID', 'If-None-Match': missingTag });
    assert.equal(invalid.status, 304);

    // A verified om_session cookie receives content="session" and a distinct ETag.
    const ws = authStore.seedWorkspace({ role: 'owner', name: 'Hint Workspace' });
    const session = await createBrowserSession(authStore, {
      userId: ws.user.id,
      workspaceId: ws.workspace.id,
    });
    const sessionHeaders = { ...us, cookie: `${SESSION_COOKIE_NAME}=${session.token}` };
    const sessionRes = await requestPage({ ...sessionHeaders, 'If-None-Match': guestTag });
    assert.equal(sessionRes.status, 200);
    assert.notEqual(sessionRes.headers.get('etag'), guestRes.headers.get('etag'));
    const sessionHtml = await sessionRes.text();
    assert.ok(sessionHtml.includes('<script type="application/json" id="__OM_IP_COUNTRY__">"US"</script>'));
    assert.ok(sessionHtml.includes('<meta name="openmotion-auth" content="session" data-one-tap="0" data-embedded-auth="0">'));
    assert.ok(sessionHtml.includes('data-editor-bootstrap'));

    const silentSession = await createBrowserSession(authStore, {
      userId: ws.user.id, workspaceId: ws.workspace.id, token: `${silentSessionBinding({})}.${session.token}`,
    });
    const silentCookie = `${SILENT_SESSION_COOKIE_NAME}=${silentSession.token}`;
    const silentPage = await requestPage({ ...us, cookie: silentCookie });
    assert.equal(silentPage.status, 200);
    assert.equal(await silentPage.text(), sessionHtml);
    for (const endpoint of ['/motion-api/models/catalog', '/cloud-api/games/community-feed']) {
      const response = await app.request(endpoint, {
        headers: { cookie: silentCookie, 'X-OpenMotion-Workspace-Id': 'not-a-uuid' },
      });
      assert.equal(response.status, 400, `${endpoint} should validate the signed-in user's workspace`);
      assert.equal((await response.json()).code, 'INVALID_ARGUMENT');
    }

    for (const [headers, response] of [[us, guestRes], [sessionHeaders, sessionRes]] as const) {
      const tag = response.headers.get('etag');
      assert.ok(tag);
      const cached = await requestPage({ ...headers, 'If-None-Match': tag });
      assert.equal(cached.status, 304);
      assert.equal(await cached.text(), '');
      assert.ok(cached.headers.get('content-security-policy-report-only'));
      for (const name of ['etag', 'cache-control', 'vary', 'content-security-policy-report-only']) {
        assert.equal(cached.headers.get(name), response.headers.get(name));
      }
    }

    // Expired and revoked cookies receive the guest shell without editor preloads.
    const revokedSession = await createBrowserSession(authStore, {
      userId: ws.user.id,
      workspaceId: ws.workspace.id,
    });
    await authStore.revokeSessionByTokenHash(revokedSession.tokenHash);
    for (const staleToken of ['expired-session-token-value-1234', revokedSession.token]) {
      const staleRes = await app.request(`/editor/${projectId}`, {
        headers: { ...us, cookie: `${SESSION_COOKIE_NAME}=${staleToken}` },
      });
      assert.equal(staleRes.status, 200);
      const staleHtml = await staleRes.text();
      assert.ok(
        staleHtml.includes('<meta name="openmotion-auth" content="guest" data-one-tap="0" data-embedded-auth="0">'),
        'stale or revoked om_session cookies must degrade to the guest shell',
      );
      assert.ok(!staleHtml.includes('data-editor-bootstrap'), 'stale cookies must not receive editor preloads');
      assert.equal(staleRes.headers.get('etag'), guestRes.headers.get('etag'));
    }

    // OIDC deployment with One Tap configured advertises data-one-tap="1".
    const { app: oneTapApp } = createOidcTestApi(runtimeRoot, {
      OPENDESIGN_API_URL: 'https://amr-api.example.test',
      OPENDESIGN_INTERNAL_API_TOKEN: 'test-internal-token',
      OPENDESIGN_ONE_TAP_INTERNAL_URL: 'http://amr-api.internal:8080',
      OPENDESIGN_ONE_TAP_INTERNAL_TOKEN: 'test-onetap-token',
    });
    const oneTapHtml = await (await oneTapApp.request('/agent?mode=game')).text();
    assert.ok(oneTapHtml.includes('<meta name="openmotion-auth" content="guest" data-one-tap="1" data-embedded-auth="0" data-one-tap-account-origin="https://amr-api.example.test">'));

    // AUTH_MODE=dev advertises content="dev".
    const { app: devApp } = createOidcTestApi(runtimeRoot, { AUTH_MODE: 'dev' });
    const devHtml = await (await devApp.request('/agent?mode=game')).text();
    assert.ok(devHtml.includes('<meta name="openmotion-auth" content="dev" data-one-tap="0" data-embedded-auth="0">'));
  });
});
