import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Hono } from 'hono';
import { JSDOM } from 'jsdom';
import { parseConfig } from '../src/infra/config.ts';
import {
  GAME_RUNTIME_ANALYTICS_RELAY_PATH,
  GAME_SHARE_CACHE_HEADERS,
  publicPreviewRoutes,
  tracertRelayRoutes,
} from '../src/routes/games/publication.ts';
import { GameWebPublishService } from '../src/services/game-web-publish.ts';

test('parseConfig validates GAME_RUNTIME_TRACERT_SPM_A and GAME_RUNTIME_TRACERT_ENDPOINT', () => {
  const baseEnv = {
    NODE_ENV: 'test',
    AUTH_MODE: 'dev',
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379',
  };
  const valid = parseConfig({
    ...baseEnv,
    GAME_RUNTIME_TRACERT_SPM_A: '5',
    GAME_RUNTIME_TRACERT_ENDPOINT: 'https://tracert-analytics.com/t/events',
    GAME_RUNTIME_TRACERT_ENVIRONMENT: 'test',
  });
  assert.equal(valid.GAME_RUNTIME_TRACERT_SPM_A, '5');
  assert.equal(valid.GAME_RUNTIME_TRACERT_ENDPOINT, 'https://tracert-analytics.com/t/events');
  assert.equal(valid.GAME_RUNTIME_TRACERT_ENVIRONMENT, 'test');

  const emptyEnv = parseConfig({
    ...baseEnv,
    GAME_RUNTIME_TRACERT_ENVIRONMENT: '',
  });
  assert.equal(emptyEnv.GAME_RUNTIME_TRACERT_ENVIRONMENT, undefined);

  assert.throws(
    () =>
      parseConfig({
        ...baseEnv,
        GAME_RUNTIME_TRACERT_SPM_A: 'abc',
      }),
    /GAME_RUNTIME_TRACERT_SPM_A/,
  );

  assert.throws(
    () =>
      parseConfig({
        ...baseEnv,
        GAME_RUNTIME_TRACERT_ENDPOINT: '/t/events',
      }),
    /GAME_RUNTIME_TRACERT_ENDPOINT/,
  );
});

test('parseConfig keeps the game runtime Tracert site separate from the creator site', () => {
  const baseEnv = {
    NODE_ENV: 'test',
    AUTH_MODE: 'dev',
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379',
  };
  // The built-in creator site (3) is never a valid player-runtime site.
  assert.throws(
    () => parseConfig({ ...baseEnv, GAME_RUNTIME_TRACERT_SPM_A: '3' }),
    /GAME_RUNTIME_TRACERT_SPM_A must differ from the creator Tracert site/,
  );
  // An operator-configured creator site is rejected as well.
  assert.throws(
    () => parseConfig({ ...baseEnv, APP_TRACERT_SPM_A: '7', GAME_RUNTIME_TRACERT_SPM_A: '7' }),
    /GAME_RUNTIME_TRACERT_SPM_A must differ from the creator Tracert site/,
  );
  const split = parseConfig({ ...baseEnv, APP_TRACERT_SPM_A: '3', GAME_RUNTIME_TRACERT_SPM_A: '5' });
  assert.equal(split.APP_TRACERT_SPM_A, '3');
  assert.equal(split.GAME_RUNTIME_TRACERT_SPM_A, '5');
});

test('Tracert site constants match the bundled creator config and stay disjoint', async () => {
  const sites = await import('../shared/tracking-runtime-config.ts') as Record<string, unknown>;
  const bundled = JSON.parse(
    readFileSync(new URL('../shared/tracking-config.json', import.meta.url), 'utf8'),
  ) as { tracert?: { spmA?: number } };
  assert.equal(sites.CREATOR_TRACERT_SPM_A, 3);
  assert.equal(sites.GAME_RUNTIME_TRACERT_SPM_A, 5);
  assert.equal(bundled.tracert?.spmA, sites.CREATOR_TRACERT_SPM_A);
});

test('tracertRelayRoutes relays valid Collector v1 batches without Origin: null and blocks abuse', async () => {
  const upstreamCalls: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
  let upstreamStatus = 200;
  let upstreamBodyCancelled = false;

  const app = new Hono().route(
    GAME_RUNTIME_ANALYTICS_RELAY_PATH,
    tracertRelayRoutes({
      spmA: 5,
      upstreamEndpoint: 'https://tracert-analytics.com/t/events',
      fetchFn: async (input, init) => {
        upstreamCalls.push({
          url: String(input),
          headers: new Headers(init?.headers),
          body: JSON.parse(String(init?.body)),
        });
        const status = upstreamStatus;
        upstreamStatus = 200;
        if (status === 429) {
          upstreamBodyCancelled = false;
          const bodyStream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('rate limited'));
            },
            cancel() {
              upstreamBodyCancelled = true;
            },
          });
          return new Response(bodyStream, { status: 429 });
        }
        return new Response(null, { status });
      },
    }),
  );

  // 1. Preflight OPTIONS
  const optRes = await app.request('https://play.open-design.app/t/events', {
    method: 'OPTIONS',
    headers: { Origin: 'null' },
  });
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get('access-control-allow-origin'), '*');

  // 2. Valid POST with Origin: null + text/plain + top-level scope_id (sandboxed game share)
  const validPayload = {
    schema_version: 1,
    spmA: 5,
    scope_id: 'g-1',
    batch: [
      {
        schema_version: 1,
        type: 'capture',
        id: '11111111-1111-4111-8111-111111111111',
        occurred_at: '2026-12-08T12:00:00.000Z',
        identity: { anonymous_id: '22222222-2222-4222-8222-222222222222', user_id: null, session_id: '33333333-3333-4333-8333-333333333333' },
        context: { environment: 'test', sdk: { name: 'opengame-sdk', version: '0.0.1', behavior_version: '1' } },
        event: 'game_boot',
        event_version: 1,
        properties: { product: 'opengame_runtime', game_id: 'g-1' },
      },
    ],
  };
  const okRes = await app.request('https://play.open-design.app/t/events', {
    method: 'POST',
    headers: {
      Origin: 'null',
      Cookie: 'session=secret',
      'Content-Type': 'text/plain;charset=UTF-8',
    },
    body: JSON.stringify(validPayload),
  });
  assert.equal(okRes.status, 204);
  assert.equal(okRes.headers.get('access-control-allow-origin'), '*');
  assert.equal(upstreamCalls.length, 1);
  assert.equal(upstreamCalls[0].url, 'https://tracert-analytics.com/t/events');
  assert.equal(upstreamCalls[0].headers.get('origin'), null, 'must not forward Origin: null to Tracert');
  assert.equal(upstreamCalls[0].headers.get('cookie'), null, 'must not forward cookies to Tracert');
  assert.equal(upstreamCalls[0].body.spmA, 5);
  assert.equal(upstreamCalls[0].body.scope_id, 'g-1', 'must forward top-level CollectRequest.scope_id');

  // 2b. Rejects malformed top-level scope_id (400)
  for (const badScope of ['', '   ', 123, 'x'.repeat(129), 'bad\nscope']) {
    const badScopeRes = await app.request('https://play.open-design.app/t/events', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ ...validPayload, scope_id: badScope }),
    });
    assert.equal(badScopeRes.status, 400);
  }
  assert.equal(upstreamCalls.length, 1);

  // 2c. Client-asserted scope_id distinct from event properties.game_id is forwarded verbatim without DB lookup
  const mismatchRes = await app.request('https://play.open-design.app/t/events', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify({ ...validPayload, scope_id: 'other-client-scope' }),
  });
  assert.equal(mismatchRes.status, 204);
  assert.equal(upstreamCalls.length, 2);
  assert.equal(upstreamCalls[1].body.scope_id, 'other-client-scope');
  assert.equal((upstreamCalls[1].body.batch as Array<Record<string, any>>)[0].properties.game_id, 'g-1');
  upstreamCalls.pop();

  // 3. Rejects mismatched spmA (403)
  const badSpm = await app.request('https://play.open-design.app/t/events', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify({ ...validPayload, spmA: 3 }),
  });
  assert.equal(badSpm.status, 403);
  assert.equal(upstreamCalls.length, 1);

  // 4. Rejects > 48 KiB payload (413), including streaming bodies without Content-Length
  const oversized = await app.request('https://play.open-design.app/t/events', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: 'x'.repeat(50 * 1024),
  });
  assert.equal(oversized.status, 413);
  assert.equal(oversized.headers.get('access-control-allow-origin'), '*');

  let chunksEmitted = 0;
  let streamCancelled = false;
  const chunkedOversized = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksEmitted += 1;
      controller.enqueue(new Uint8Array(16 * 1024));
    },
    cancel() {
      streamCancelled = true;
    },
  });
  const streamed413 = await app.request(
    new Request('https://play.open-design.app/t/events', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: chunkedOversized,
      // @ts-expect-error duplex is required by Node fetch Request for streaming bodies
      duplex: 'half',
    }),
  );
  assert.equal(streamed413.status, 413);
  assert.equal(streamed413.headers.get('access-control-allow-origin'), '*');
  assert.equal(streamCancelled, true, 'oversized streaming body must be cancelled immediately');
  assert.equal(chunksEmitted <= 5, true);

  // 5. Rejects invalid JSON (400) and GET (405)
  const badJson = await app.request('https://play.open-design.app/t/events', {
    method: 'POST',
    body: '{not-json',
  });
  assert.equal(badJson.status, 400);
  const getRes = await app.request('https://play.open-design.app/t/events', { method: 'GET' });
  assert.equal(getRes.status, 405);

  // 6. Propagates upstream 429 (cancelling body) and maps upstream 500 to 502
  upstreamStatus = 429;
  const r429 = await app.request('https://play.open-design.app/t/events', {
    method: 'POST',
    body: JSON.stringify(validPayload),
  });
  assert.equal(r429.status, 429);
  assert.equal(upstreamBodyCancelled, true, 'upstream 429 body must be cancelled to release keep-alive socket');

  upstreamStatus = 500;
  const r502 = await app.request('https://play.open-design.app/t/events', {
    method: 'POST',
    body: JSON.stringify(validPayload),
  });
  assert.equal(r502.status, 502);
});

test('publicPreviewRoutes allows analytics relay in game CSP connect-src and completes sandbox-to-relay E2E', async () => {
  const slug = '11111111-1111-4111-8111-111111111111';
  const shareOrigin = 'https://play.open-design.app';
  const relayUrl = `${shareOrigin}${GAME_RUNTIME_ANALYTICS_RELAY_PATH}`;

  const row = {
    id: 'pub-row-1',
    gameId: 'game-uuid-42',
    ownerId: 'user-1',
    workspaceId: 'ws-1',
    targetKind: 'game' as const,
    title: 'Test Game',
    shelfProjectId: null,
    slug,
    frozenRevision: 'rev-1',
    webSdkFallback: true,
    status: 'published' as const,
    publishedAt: new Date(),
    updatedAt: new Date(),
    version: 3,
    fileCount: 1,
    totalBytes: 64,
  };

  const publication = new GameWebPublishService({
    origin: shareOrigin,
    analytics: {
      endpoint: relayUrl,
      spmA: 5,
      environment: 'test',
    },
    files: {
      read: async () => Buffer.from('<!doctype html><html><head><title>Game</title></head><body><canvas></canvas></body></html>'),
    } as never,
    projects: {} as never,
    store: {
      bySlug: async (s: string) => (s === slug ? row : null),
    } as never,
  });

  const upstreamBatches: Array<Record<string, unknown>> = [];
  const app = new Hono()
    .route(
      GAME_RUNTIME_ANALYTICS_RELAY_PATH,
      tracertRelayRoutes({
        spmA: 5,
        upstreamEndpoint: 'https://tracert-analytics.com/t/events',
        fetchFn: async (_url, init) => {
          upstreamBatches.push(JSON.parse(String(init?.body)));
          return new Response(null, { status: 204 });
        },
      }),
    )
    .route('/share/game', publicPreviewRoutes('game', publication, 'https://apps.open-design.ai', undefined, { analyticsEndpoint: relayUrl }))
    .route('/share/motion', publicPreviewRoutes('motion', publication, 'https://apps.open-design.ai', undefined, { analyticsEndpoint: relayUrl }));

  // 1. Verify CSP on game share allows exact relay URL, while motion share does NOT
  const shareRes = await app.request(`${shareOrigin}/share/game/${slug}/index.html`);
  assert.equal(shareRes.status, 200);
  const csp = shareRes.headers.get('content-security-policy') ?? '';
  assert.equal(csp.includes(`connect-src blob: data: ${shareOrigin}/share/game/${slug}/`), true);
  assert.equal(csp.includes(relayUrl), true, 'game share CSP connect-src must include analytics relay URL');

  const motionRes = await app.request(`${shareOrigin}/share/motion/${slug}/index.html`);
  const motionCsp = motionRes.headers.get('content-security-policy') ?? '';
  assert.equal(motionCsp.includes(relayUrl), false, 'motion share CSP must not include game analytics relay URL');

  // 2. Evaluate actual served share HTML in JSDOM, post to relay with Origin: null, verify upstream delivery
  const html = await shareRes.text();
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: `${shareOrigin}/share/game/${slug}/index.html` });
  try {
    const win = dom.window as unknown as Record<string, any>;
    win.fetch = async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      headers.set('Origin', 'null'); // Simulate sandboxed opaque-origin browser request
      const res = await app.request(url, { method: init.method, headers, body: init.body });
      return { ok: res.ok, status: res.status };
    };

    assert.equal(win.OpenDesignGameSDK.analytics.provider, 'tracert');
    win.OpenDesignGameSDK.analytics.track('tutorial_completed', { step: 3, ownerMemberId: 'secret-leak' });
    await win.OpenDesignGameSDK.analytics.flush({ urgent: true });

    assert.equal(upstreamBatches.length >= 1, true);
    assert.equal(upstreamBatches[0].spmA, 5);
    assert.equal(upstreamBatches[0].scope_id, 'game-uuid-42', 'public share relay must receive top-level scope_id === gameId');
    const allEvents = upstreamBatches.flatMap((b) => (b.batch as Array<Record<string, any>>));
    const tut = allEvents.find((e) => e.event === 'tutorial_completed');
    assert.ok(tut, 'tutorial_completed must arrive at upstream Tracert via relay');
    assert.equal('scope_id' in tut, false, 'scope_id must not be on individual event envelope');
    assert.equal('scope_id' in tut.context, false, 'scope_id must not be in context');
    assert.equal('scope_id' in tut.properties, false, 'scope_id must not be in properties');
    assert.equal(tut.properties.game_id, 'game-uuid-42');
    assert.equal(tut.properties.publication_id, slug);
    assert.equal(tut.properties.publish_version, 'v3');
    assert.equal(tut.properties.step, 3);
    assert.equal(tut.properties.ownerMemberId, undefined);
  } finally {
    dom.window.close();
  }
});

test('publicPreviewRoutes keeps CDN no-store on motion shares and stopped 404s, while enabling bounded edge cache and ETag/304 on active game shares (OPEND-6426 / OPEND-6387)', async () => {
  const slug = '22222222-2222-4222-8222-222222222222';
  const shareOrigin = 'https://play.open-design.app';
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let published = true;

  const stubService = {
    origin: shareOrigin,
    async readShare(requestedSlug: string, name: string) {
      if (!published || requestedSlug !== slug) {
        const { CloudError } = await import('../src/contracts/errors.ts');
        throw new CloudError('NOT_FOUND', 'Share not found');
      }
      if (name === 'assets/poster.png') return pngBytes;
      return Buffer.from('<!doctype html><html><body>share</body></html>');
    },
  };

  const app = new Hono()
    .route('/share/motion', publicPreviewRoutes('motion', stubService, 'https://apps.open-design.ai'))
    .route('/share/game', publicPreviewRoutes('game', stubService, 'https://apps.open-design.ai'));

  for (const url of [
    `${shareOrigin}/share/motion/${slug}/index.html`,
    `${shareOrigin}/share/motion/${slug}/assets/poster.png`,
  ]) {
    const res = await app.request(url);
    assert.equal(res.status, 200, url);
    assert.equal(res.headers.get('cache-control'), 'no-store', url);
    assert.equal(res.headers.get('cdn-cache-control'), 'no-store', url);
    assert.equal(res.headers.get('cloudflare-cdn-cache-control'), 'no-store', url);
  }

  for (const url of [
    `${shareOrigin}/share/game/${slug}/index.html`,
    `${shareOrigin}/share/game/${slug}/assets/poster.png`,
  ]) {
    const res = await app.request(url);
    assert.equal(res.status, 200, url);
    assert.equal(res.headers.get('cache-control'), GAME_SHARE_CACHE_HEADERS['Cache-Control'], url);
    assert.equal(res.headers.get('cdn-cache-control'), GAME_SHARE_CACHE_HEADERS['CDN-Cache-Control'], url);
    assert.equal(
      res.headers.get('cloudflare-cdn-cache-control'),
      GAME_SHARE_CACHE_HEADERS['Cloudflare-CDN-Cache-Control'],
      url,
    );
    const etag = res.headers.get('etag');
    assert.match(etag ?? '', /^"sha256:[a-f0-9]{64}"$/, url);

    const notModified = await app.request(url, { headers: { 'If-None-Match': etag! } });
    assert.equal(notModified.status, 304, `${url} exact ETag`);
    assert.equal(notModified.headers.get('etag'), etag);
    assert.equal(notModified.headers.get('cdn-cache-control'), GAME_SHARE_CACHE_HEADERS['CDN-Cache-Control']);
    assert.equal(await notModified.text(), '');

    const weakMatch = await app.request(url, { headers: { 'If-None-Match': `"other", W/${etag!}` } });
    assert.equal(weakMatch.status, 304, `${url} weak ETag list`);

    const mismatch = await app.request(url, { headers: { 'If-None-Match': '"sha256:0000"' } });
    assert.equal(mismatch.status, 200, `${url} mismatched ETag`);
  }

  published = false;
  for (const url of [
    `${shareOrigin}/share/motion/${slug}/assets/poster.png`,
    `${shareOrigin}/share/game/${slug}/assets/poster.png`,
    `${shareOrigin}/share/game/${slug}/index.html`,
  ]) {
    const stoppedRes = await app.request(url);
    assert.equal(stoppedRes.status, 404, url);
    assert.equal(stoppedRes.headers.get('cache-control'), 'no-store', url);
    assert.equal(stoppedRes.headers.get('cdn-cache-control'), 'no-store', url);
    assert.equal(stoppedRes.headers.get('cloudflare-cdn-cache-control'), 'no-store', url);
  }
});

test('GameWebPublishService coalesces concurrent frozen asset reads and serves hot cache while enforcing immediate revocation (OPEND-6387)', async () => {
  const slug = '33333333-3333-4333-8333-333333333333';
  const html = Buffer.from('<!doctype html><html><body>cached-game</body></html>');
  let status: 'published' | 'stopped' = 'published';
  let shelfReads = 0;

  const store = {
    async bySlug(requestedSlug: string) {
      if (requestedSlug !== slug) return null;
      return {
        id: 'pub-1',
        targetKind: 'game' as const,
        gameId: 'game-hot-1',
        ownerId: 'user-1',
        workspaceId: 'ws-1',
        title: 'Hot Game',
        shelfProjectId: 'shelf-proj-1',
        slug,
        frozenRevision: 'rev-immutable-1',
        webSdkFallback: false,
        status,
        version: 1,
        fileCount: 1,
        totalBytes: html.byteLength,
        publishedAt: new Date(),
        updatedAt: new Date(),
      };
    },
    async byGame() { return null; },
    async mutate() { throw new Error('unused'); },
  };

  const files = {
    shelf: {},
    async read() {
      shelfReads += 1;
      await new Promise((resolve) => setTimeout(resolve, 25));
      return html;
    },
  };

  const { GameWebPublishService } = await import('../src/services/game-web-publish.ts');
  const service = new GameWebPublishService({
    files: files as never,
    projects: {} as never,
    store: store as never,
    origin: 'https://play.open-design.app',
  });

  // 1. Burst of 10 concurrent reads coalesces into a single underlying Shelf read.
  const burst = await Promise.all(
    Array.from({ length: 10 }, () => service.readShare(slug, 'index.html')),
  );
  assert.equal(shelfReads, 1);
  for (const buf of burst) {
    assert.equal(buf.toString('utf8'), html.toString('utf8'));
  }

  // 2. Subsequent hot reads hit the in-process LRU cache without touching Shelf and return a precomputed ETag.
  const hot = await service.readShareWithEtag(slug, 'index.html');
  assert.equal(shelfReads, 1);
  assert.equal(hot.data.toString('utf8'), html.toString('utf8'));
  assert.match(hot.etag ?? '', /^"sha256:[a-f0-9]{64}"$/);

  // 3. Revoking the publication immediately blocks access despite the warm asset cache.
  status = 'stopped';
  await assert.rejects(
    () => service.readShare(slug, 'index.html'),
    (error: unknown) => (error as { code?: unknown } | null)?.code === 'NOT_FOUND',
  );
});

test('publicPreviewRoutes falls back to no-store when share tracking metadata times out (OPEND-6387)', async () => {
  const slug = '44444444-4444-4444-8444-444444444444';
  const shareOrigin = 'https://play.open-design.app';
  const stubService = {
    origin: shareOrigin,
    async readShare() {
      return Buffer.from('<!doctype html><html><body>game</body></html>');
    },
    async getShareTrackingMeta() {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return { workId: 'game-1', ownerId: 'owner-1' };
    },
  };
  const app = new Hono().route(
    '/share/game',
    publicPreviewRoutes('game', stubService, 'https://apps.open-design.ai', {
      cloudTracking: { isEnabled: () => true } as never,
    }),
  );

  const res = await app.request(`${shareOrigin}/share/game/${slug}/index.html`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('cdn-cache-control'), 'no-store');
  assert.equal(res.headers.get('cloudflare-cdn-cache-control'), 'no-store');
  assert.equal(res.headers.get('etag'), null);
});

test('publicPreviewRoutes renders friendly unavailable HTML page instead of raw JSON when a game share is disabled (OPEND-6686)', async () => {
  const slug = '33333333-3333-4333-8333-333333333333';
  const shareOrigin = 'https://play.open-design.app';
  let published = true;

  const stubService = {
    origin: shareOrigin,
    async readShare(requestedSlug: string, name: string) {
      if (!published || requestedSlug !== slug) {
        const { CloudError } = await import('../src/contracts/errors.ts');
        throw new CloudError('NOT_FOUND', 'Game share was not found.');
      }
      if (name === 'game.js') return Buffer.from('console.log("ok");');
      return Buffer.from('<!doctype html><html><body>playable-game</body></html>');
    },
  };

  const app = new Hono().route('/share/game', publicPreviewRoutes('game', stubService, 'https://apps.open-design.ai'));

  // Active share still plays normally.
  const activeRes = await app.request(`${shareOrigin}/share/game/${slug}/index.html`, {
    headers: { Accept: 'text/html,application/xhtml+xml' },
  });
  assert.equal(activeRes.status, 200);
  assert.match(await activeRes.text(), /playable-game/);

  // Author disables link access -> visitor opening old link sees friendly HTML, never raw JSON.
  published = false;
  for (const target of [
    `${shareOrigin}/share/game/${slug}/index.html`,
    `${shareOrigin}/share/game/${slug}`,
  ]) {
    const zhRes = await app.request(target, {
      headers: {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        'Sec-Fetch-Dest': 'document',
      },
    });
    assert.equal(zhRes.status, 404, target);
    assert.match(zhRes.headers.get('content-type') ?? '', /^text\/html/i);
    assert.equal(zhRes.headers.get('cache-control'), 'no-store');
    assert.equal(zhRes.headers.get('cdn-cache-control'), 'no-store');
    assert.equal(zhRes.headers.get('content-security-policy'), "sandbox; default-src 'none'; style-src 'unsafe-inline'");
    const zhBody = await zhRes.text();
    assert.match(zhBody, /游戏链接不可用/);
    assert.doesNotMatch(zhBody, /Game share was not found|"code":"NOT_FOUND"|playable-game/);
  }

  const enRes = await app.request(`${shareOrigin}/share/game/${slug}/index.html`, {
    headers: { Accept: 'text/html', 'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8' },
  });
  assert.equal(enRes.status, 404);
  assert.match(await enRes.text(), /This game link is unavailable/);

  // Explicit JSON API callers, lower-weighted HTML, q=0 HTML, and non-HTML subresources still receive 404 JSON.
  for (const accept of [
    'application/json',
    'application/json, text/html;q=0.8',
    'text/html;q=0, */*;q=0.5',
    'text/html;q=0',
  ]) {
    const jsonRes = await app.request(`${shareOrigin}/share/game/${slug}/index.html`, {
      headers: { Accept: accept },
    });
    assert.equal(jsonRes.status, 404, accept);
    assert.match(jsonRes.headers.get('content-type') ?? '', /^application\/json/i, accept);
  }

  const assetRes = await app.request(`${shareOrigin}/share/game/${slug}/game.js`, {
    headers: { Accept: '*/*' },
  });
  assert.equal(assetRes.status, 404);
  assert.match(assetRes.headers.get('content-type') ?? '', /^application\/json/i);
});
