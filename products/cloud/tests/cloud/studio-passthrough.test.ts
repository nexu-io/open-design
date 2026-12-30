import assert from 'node:assert/strict';
import { cp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { serve } from '@hono/node-server';
import { it } from 'node:test';
import { Hono } from 'hono';
import { LEGACY_API_PREFIX } from '../../shared/api-paths.ts';
import { apiPath, assetPath, fromPublic, toPublic } from '../../shared/public-base.ts';
import { publicBillingReturn } from '../../src/auth/merged-site-auth.ts';
import { legacyHandoffReturnTo } from '../../src/auth/legacy-host-handoff.ts';
import { resolveApiCorsAllowedOrigins } from '../../src/entrypoints/api-origins.ts';
import { installMergedSite } from '../../src/entrypoints/merged-site-middleware.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { configuredMergedSiteBase } from '../../src/infra/merged-site.ts';
import {
  MERGED_ORIGIN, MERGED_SITE_BASE_ENV, SNAPSHOT_REQUESTS, captureResponse,
  createMergedSiteTestApp, createMergedSiteTestRuntime, studioHttpRequest,
} from './merged-site-harness.ts';

const gateway = 'gateway.example.test';
const env = { APP_MERGED_SITE_GATEWAY_HOST: gateway, APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN, APP_MERGED_SITE_PASSTHROUGH: 'true' };
const headers = { 'x-forwarded-host': gateway, 'x-od-public-origin': MERGED_ORIGIN };
const config = parseConfig({ ...MERGED_SITE_BASE_ENV, ...env });

it('shares one prefix without treating API and asset paths as handoff destinations', () => {
  const base = configuredMergedSiteBase(config)!;
  for (const path of ['/motion', '/studios/game?game=a', '/editor/p1', '/settings/subscription']) {
    assert.equal(fromPublic(toPublic(path, base), base), path);
    assert.equal(legacyHandoffReturnTo('/studio' + path, base), '/studio' + path);
  }
  const apiExample = '/studio/api/x'.slice(base.pagePrefix.length);
  for (const path of [apiExample, '/cloud-api/x', LEGACY_API_PREFIX + '/x', '/auth/login', '/editor-assets/a.js']) {
    assert.equal(apiPath(path, base), '/studio' + path);
    assert.equal(legacyHandoffReturnTo('/studio' + path, base), null);
  }
  assert.equal(assetPath('/editor-assets/locales/en.hash.js', base), '/studio/editor-assets/locales/en.hash.js');
});

it('dispatches only trusted requests and preserves query and body', async () => {
  const app = new Hono();
  installMergedSite(app, config);
  const echo = '/studio/api/echo'.slice(configuredMergedSiteBase(config)!.pagePrefix.length);
  app.post(echo, async c => c.text(c.req.path + '?' + c.req.query('id') + ':' + await c.req.text()));
  const post = { method: 'POST', headers, body: 'data' };
  assert.equal(await (await app.request('/studio/api/echo?id=42', post)).text(), echo + '?42:data');
  assert.equal((await app.request('/studio/api/echo', { ...post, headers: {} })).status, 404);
  assert.equal((await app.request('/studioX/api/echo', post)).status, 404);
  assert.equal((await app.request('/studio//api/echo', post)).status, 400);
});

it('serves Studio, Motion, assets and OIDC on one prefix and keeps legacy response bytes', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(new URL('../../studio/public/short-drama-preview/', import.meta.url),
    root + '/studio/build/short-drama-preview', { recursive: true });
  const app = createMergedSiteTestApp(root, env);
  const legacy = createMergedSiteTestApp(root);
  for (const req of SNAPSHOT_REQUESTS) {
    const actual = await captureResponse(app, req, {});
    const expected = await captureResponse(legacy, req, {});
    assert.equal(actual.body, expected.body, req.name);
    assert.equal(actual.status, expected.status, req.name);
    assert.deepEqual(actual.setCookie, expected.setCookie, req.name);
    assert.equal(actual.location, expected.location, req.name);
    t.diagnostic(`legacy ${req.path} ${actual.status} identical body, cookies and location`);
  }
  for (const path of ['/studio', '/studio/', '/studio/motion', '/studio/short-drama', '/studio/game/', '/studio/editor/p1']) {
    const res = await app.request(path, { headers });
    t.diagnostic(`GET ${path} ${res.status}`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /od-disable-draft-carry/);
    assert.match(html, /data-api="\/studio" data-auth="\/studio" data-assets="\/studio"/);
    assert.match(html, /\/studio\/editor-assets\/index-fixture.js/);
  }
  const preview = new URL('/studio/short-drama-preview/index.html', MERGED_ORIGIN);
  const frame = await app.request(preview.pathname, { headers });
  assert.equal(frame.status, 200);
  const markup = await frame.text();
  for (const file of ['opentv.css', 'features.js']) {
    assert.ok(markup.includes('"./' + file + '"'));
    const resource = await app.request(new URL('./' + file, preview).pathname, { headers });
    assert.equal(resource.status, 200);
    assert.match(resource.headers.get('content-type') ?? '', file.endsWith('.css') ? /text\/css/ : /javascript/);
  }
  const start = await app.request('/studio/auth/legacy-handoff/start?returnTo=%2Fstudio%2Fmotion', {
    headers: { ...headers, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' },
  });
  const target = new URL(start.headers.get('location')!);
  assert.equal(target.pathname, '/auth/legacy-handoff');
  assert.equal(target.searchParams.get('returnTo'), '/studio/motion');
  assert.match(start.headers.get('set-cookie')!, /Path=\/studio\/auth\/legacy-handoff/);
  t.diagnostic(`GET /studio/auth/legacy-handoff/start (document navigation) ${start.status} to legacy host`);
  // Studio's reachability check is a fetch: it gets the same kind of redirect, without any hand-off state.
  const check = await app.request('/studio/auth/legacy-handoff/start?check=1&returnTo=%2Fstudio%2Fmotion', {
    headers: { ...headers, 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' },
  });
  assert.equal(check.status, 302);
  // The site router drops any other location: same page, a 64-hex `sh`, a Studio `returnTo` and nothing else.
  assert.equal(check.headers.get('location'), target.origin + '/auth/legacy-handoff?sh=' + '0'.repeat(64) + '&returnTo=%2Fstudio%2Fmotion');
  assert.deepEqual([...new URL(check.headers.get('location')!).searchParams.keys()], [...target.searchParams.keys()]);
  assert.equal(check.headers.get('set-cookie'), null);
  const asset = await app.request('/studio/editor-assets/index-fixture.js', { headers });
  assert.equal(await asset.text(), 'console.log("fixture");');
  const login = await app.request('/studio/auth/login?returnTo=%2Fstudio%2Fmotion', { headers });
  const location = new URL(login.headers.get('location')!);
  assert.equal(location.searchParams.get('redirect_uri'), MERGED_ORIGIN + '/studio/auth/callback');
  assert.equal(location.searchParams.get('return'), '/motion');
  assert.match(login.headers.get('set-cookie')!, /Path=\/studio/);
  t.diagnostic(`GET /studio/auth/login ${login.status} callback ${location.searchParams.get('redirect_uri')}`);
});

it('signs the public billing destination and measures its full length', () => {
  const req = new Request('https://app.example.test/auth/upgrade-handoff', { headers });
  for (const [input, expected] of [
    ['/motion', '/motion'],
    ['/studios/game', '/game/'],
    ['/studios/game/play/a', '/game/play/a'],
    ['/editor/b', '/editor/b'],
  ] as const) {
    assert.equal(publicBillingReturn(config, req, '/studio' + input + '?task=t&token=x'),
      MERGED_ORIGIN + '/studio' + expected + '?task=t&billingReturn=1');
  }
  const max = 512 - (MERGED_ORIGIN + '/studio/game/?billingReturn=1').length;
  assert.equal(publicBillingReturn(config, req, '/game/' + 'a'.repeat(max))?.length, 512);
  assert.equal(publicBillingReturn(config, req, '/game/' + 'a'.repeat(max + 1)),
    MERGED_ORIGIN + '/studio/settings/subscription?billingReturn=1');
});

it('accepts lazy requests from the Node HTTP adapter', async t => {
  const app = new Hono();
  installMergedSite(app, config);
  app.post('/api/echo', async c => c.text(await c.req.text()));
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const response = await studioHttpRequest(address.port, '/studio/api/echo', 'POST', headers, 'payload');
  assert.equal(response.status, 200);
  assert.equal(response.body, 'payload');
});

it('requires a distinct gateway and a single exact public origin before translating paths', async () => {
  const legacy = new URL(config.APP_PUBLIC_ORIGIN).host;
  const marker = { 'x-od-public-origin': MERGED_ORIGIN };
  for (const host of [undefined, legacy, 'https://gateway.example.test/path']) {
    assert.throws(() => parseConfig({ ...MERGED_SITE_BASE_ENV, ...env, APP_MERGED_SITE_GATEWAY_HOST: host }),
      /APP_MERGED_SITE_GATEWAY_HOST/);
  }
  const app = new Hono();
  installMergedSite(app, { ...config, TRUST_PROXY_HOPS: 3 });
  app.get('/motion', c => c.text('internal'));
  app.get('/studios/motion', c => c.text('canonical-internal'));
  app.get('/studio/motion', c => c.text('untranslated'));
  for (const incoming of [
    { ...marker, host: legacy },
    { ...headers, host: legacy.toUpperCase() + ':443' },
    { ...marker, 'x-forwarded-host': legacy },
    { ...marker, host: 'unrelated.example.test' },
    { ...marker, 'x-forwarded-host': gateway + ', ' + legacy },
    { ...marker, 'x-forwarded-host': legacy + ', ' + gateway },
  ]) {
    const response = await app.request('/studio/motion', { headers: incoming });
    assert.equal(await response.text(), 'untranslated');
    assert.equal(await (await app.request('/motion', { headers: incoming })).text(), 'internal');
  }
  for (const incoming of [headers, { ...marker, host: gateway.toUpperCase() + ':443' }]) {
    assert.equal(await (await app.request('/studio/motion', { headers: incoming })).text(), 'canonical-internal');
  }
  for (const origin of [undefined, 'https://wrong.example.test', MERGED_ORIGIN + '/', MERGED_ORIGIN + ', ' + MERGED_ORIGIN]) {
    const incoming = new Headers({ host: gateway });
    if (origin) incoming.set('x-od-public-origin', origin);
    assert.equal((await app.request('/studio/motion', { headers: incoming })).status, 403);
  }
});

it('keeps isolated previews frameable by merged Studio without rewriting legacy CSP', async () => {
  const preview = 'https://preview.example.test';
  const app = new Hono();
  installMergedSite(app, { ...config, PREVIEW_PUBLIC_ORIGIN: preview });
  const policy = 'frame-ancestors ' + config.APP_PUBLIC_ORIGIN;
  app.get('/play', () => new Response('ok', { headers: { 'content-security-policy': policy } }));
  const framed = await app.request(preview + '/play');
  assert.equal(framed.headers.get('content-security-policy'), policy + ' ' + MERGED_ORIGIN);
  const legacy = await app.request(config.APP_PUBLIC_ORIGIN + '/play', {
    headers: { 'x-od-public-origin': MERGED_ORIGIN },
  });
  assert.equal(legacy.headers.get('content-security-policy'), policy);
});

it('validates every exact origin and selects one for documents, login and billing', async t => {
  const other = 'https://second.example.test';
  const list = MERGED_ORIGIN + ', ' + other + '/';
  const multi = { ...env, APP_MERGED_SITE_ORIGIN: list };
  const settings = parseConfig({ ...MERGED_SITE_BASE_ENV, ...multi });
  assert.equal(configuredMergedSiteBase(settings), null);
  assert.deepEqual(resolveApiCorsAllowedOrigins(settings), [settings.APP_PUBLIC_ORIGIN, MERGED_ORIGIN, other]);
  const preview = new Hono();
  installMergedSite(preview, { ...settings, PREVIEW_PUBLIC_ORIGIN: 'https://isolated.example.test' });
  const policy = 'frame-ancestors ' + settings.APP_PUBLIC_ORIGIN;
  preview.get('/play', () => new Response('ok', { headers: { 'content-security-policy': policy } }));
  const framed = await preview.request('https://isolated.example.test/play');
  assert.equal(framed.headers.get('content-security-policy'), [policy, MERGED_ORIGIN, other].join(' '));
  for (const invalid of ['', ' ', MERGED_ORIGIN, MERGED_ORIGIN + '/', 'https://*.example.test',
    'https://user@host.example.test', other + '/path', other + '?q=x', other + '#test', config.APP_PUBLIC_ORIGIN]) {
    assert.throws(() => parseConfig({ ...MERGED_SITE_BASE_ENV, ...env,
      APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN + ',' + invalid }), /APP_MERGED_SITE_ORIGIN/);
  }
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = createMergedSiteTestApp(root, multi);
  for (const origin of [MERGED_ORIGIN, other]) {
    const selected = { ...headers, 'x-od-public-origin': origin };
    const page = await app.request('/studio/motion', { headers: selected });
    assert.ok((await page.text()).includes('data-origin="' + origin + '"'));
    const login = await app.request('/studio/auth/login?returnTo=' + encodeURIComponent(origin + '/studio/motion'),
      { headers: selected });
    const url = new URL(login.headers.get('location')!);
    assert.equal(url.searchParams.get('redirect_uri'), origin + '/studio/auth/callback');
    assert.equal(url.searchParams.get('return'), '/motion');
    assert.doesNotMatch(login.headers.get('set-cookie')!, /domain=/i);
    const req = new Request('https://gateway.example.test/auth/upgrade-handoff', { headers: selected });
    assert.equal(publicBillingReturn(settings, req, origin + '/studio/motion?task=t'),
      origin + '/studio/motion?task=t&billingReturn=1');
    const foreign = origin === other ? MERGED_ORIGIN : other;
    assert.equal(publicBillingReturn(settings, req, foreign + '/studio/motion'),
      origin + '/studio/settings/subscription?billingReturn=1');
  }
  for (const value of [list, other + '/', other + '.invalid', 'https://outside.example.test']) {
    assert.equal((await app.request('/studio/auth/login', {
      headers: { ...headers, 'x-od-public-origin': value },
    })).status, 403);
  }
});

it('ignores multiple origins without passthrough and on direct application requests', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const origins = [MERGED_ORIGIN, 'https://second.example.test'];
  const list = { APP_MERGED_SITE_ORIGIN: origins.join(',') };
  const plain = createMergedSiteTestApp(root);
  const legacy = new URL(config.APP_PUBLIC_ORIGIN);
  const login = { path: '/auth/login?returnTo=%2Fmotion', name: 'legacy login' };
  const baseline = await captureResponse(plain, login, { host: legacy.host });
  for (const mode of [undefined, 'false', 'true']) {
    const opts = { ...list, APP_MERGED_SITE_PASSTHROUGH: mode,
      APP_MERGED_SITE_GATEWAY_HOST: mode === 'true' ? gateway : undefined };
    const app = createMergedSiteTestApp(root, opts);
    for (const origin of origins) {
      const forged = { host: legacy.host, 'x-od-public-origin': origin, 'x-forwarded-host': gateway };
      assert.deepEqual(await captureResponse(app, login, forged), baseline, String(mode));
      const direct = (from: string) => app.request('/auth/logout', {
        method: 'POST', headers: { ...forged, origin: from },
      });
      assert.equal((await direct(origin)).status, 403);
      assert.equal((await direct(legacy.origin)).status, 200);
    }
    if (mode !== 'true') {
      const settings = parseConfig({ ...MERGED_SITE_BASE_ENV, ...opts });
      assert.equal(settings.APP_MERGED_SITE_ORIGIN, undefined);
      assert.deepEqual(resolveApiCorsAllowedOrigins(settings), [legacy.origin]);
    }
  }
});

it('requires the selected origin for passthrough logout before translating request headers', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = createMergedSiteTestApp(root, env);
  for (const origin of [config.APP_PUBLIC_ORIGIN, 'null', MERGED_ORIGIN + '/path', '']) {
    const response = await app.request('/studio/auth/logout', {
      method: 'POST', headers: { ...headers, origin, 'sec-fetch-site': 'same-origin', referer: MERGED_ORIGIN + '/studio/' },
    });
    assert.equal(response.status, 403);
    assert.equal(response.headers.has('set-cookie'), false);
  }
});

it('allows originless logout only for same-origin fetches and checks the selected host with multiple origins', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const second = 'https://second.example.test';
  const single = createMergedSiteTestApp(root, env);
  const multi = createMergedSiteTestApp(root, { ...env, APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN + ',' + second });
  const request = async (app: typeof single, selected: string, host: string, site: string, status: number) => {
    const res = await app.request('/studio/auth/logout', {
      method: 'POST',
      headers: { ...headers, host, 'x-od-public-origin': selected, 'sec-fetch-site': site, referer: selected + '/studio/' },
    });
    assert.equal(res.status, status);
    if (status === 200) assert.deepEqual(await res.json(), { ok: true });
    else assert.equal(res.headers.has('set-cookie'), false);
  };
  await request(single, MERGED_ORIGIN, gateway, 'same-origin', 200);
  await request(single, MERGED_ORIGIN, gateway, 'cross-site', 403);
  for (const selected of [MERGED_ORIGIN, second]) {
    const host = new URL(selected).host;
    const other = new URL(selected === MERGED_ORIGIN ? second : MERGED_ORIGIN).host;
    await request(multi, selected, host, 'same-origin', 200);
    await request(multi, selected, other, 'same-origin', 403);
    await request(multi, selected, gateway, 'same-origin', 403);
    for (const site of ['same-site', 'cross-site', 'none', '']) {
      await request(multi, selected, host, site, 403);
    }
  }
});

it('serves active merged studio homes without redirect loops and redirects deprecated studios in one hop', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = createMergedSiteTestApp(root, {
    ...env,
    APP_DATA_DIR: root,
    OPENDESIGN_INTERNAL_BASE_URL: 'https://design.example.test',
    OPENDESIGN_SUPERAGENT_SERVICE_TOKEN: 'test-design-service-token',
    OPENTV_INTERNAL_BASE_URL: 'https://tv.example.test',
    OPENTV_SUPERAGENT_SERVICE_TOKEN: 'test-tv-service-token',
  });
  const query = '?src=a%20b&src=c';

  // Active canonical studios (including /studio/motion/ and /studio/design/) must return 200 with 0 redirects.
  for (const id of ['motion', 'game', 'tv', 'design', 'audio', 'ads', 'mcp']) {
    const path = '/studio/' + id + '/';
    const page = await app.request(path, { headers });
    assert.equal(page.status, 200, path);
    assert.equal(page.headers.has('location'), false, path);
    assert.match(await page.text(), /od-public-base/);
    if (id === 'mcp') continue;
    for (const prefix of ['/studios/', '/studio/studios/']) {
      const redirect = await app.request(prefix + id + query, { headers });
      assert.equal(redirect.status, 302, prefix + id);
      assert.equal(redirect.headers.get('cache-control'), 'no-store');
      assert.equal(redirect.headers.get('location'), path + query);
    }
  }

  // Deprecated studios must redirect in a single hop (301) across /studio/<id>/, /studio/studios/<id>, and /studios/<id>.
  for (const [id, canonicalPath] of [
    ['3d', '/studio/explore/3d-motion'],
    ['shorts', '/studio/motion/'],
    ['explainer', '/studio/motion/'],
    ['marketing', '/studio/ads/'],
    ['cinema', '/studio/create/text-to-video'],
    ['sound', '/studio/audio/'],
  ] as const) {
    for (const source of ['/studio/' + id + '/', '/studio/studios/' + id, '/studios/' + id]) {
      const redirect = await app.request(source + query, { headers });
      assert.equal(redirect.status, 301, source);
      assert.equal(redirect.headers.get('location'), canonicalPath + query, source);
      const headRes = await app.request(source + query, { method: 'HEAD', headers });
      assert.equal(headRes.status, 301, `HEAD ${source}`);
      assert.equal(headRes.headers.get('location'), canonicalPath + query, `HEAD ${source}`);
    }
  }

  // Single-hop merged redirect for Tier B /studio/design/deck and /studio/studios/design/deck -> /studio/design/?scene=deck (landing 200).
  for (const source of ['/studio/design/deck?utm=1', '/studio/studios/design/deck?utm=1']) {
    const designDeck = await app.request(source, { headers });
    assert.equal(designDeck.status, 302, source);
    assert.equal(designDeck.headers.get('cache-control'), 'no-store', source);
    assert.equal(designDeck.headers.get('location'), '/studio/design/?utm=1&scene=deck', source);
    const designLanded = await app.request(designDeck.headers.get('location')!, { headers });
    assert.equal(designLanded.status, 200, source);
    assert.equal(designLanded.headers.has('location'), false, source);
  }
  const designProto = await app.request('/studio/studios/design/prototype?utm=1', { headers });
  assert.equal(designProto.status, 302);
  assert.equal(designProto.headers.get('cache-control'), 'no-store');
  assert.equal(designProto.headers.get('location'), '/studio/design/?utm=1');

  // Arbitrary-depth deprecated /studios/* paths must NEVER bypass the /studio prefix gate.
  for (const invalidUnprefixed of ['/studios/3d/unknown', '/studios/shorts/a/b', '/studios/cinema/a/b', '/studios/sound/a/b', '/studios/marketing/foo']) {
    const res = await app.request(invalidUnprefixed, { headers });
    assert.equal(res.status, 404, `unprefixed ${invalidUnprefixed}`);
  }

  // Tier A 301 responses vary on X-OD-Public-Origin when APP_MERGED_SITE_ORIGIN is configured.
  const gameScene = await app.request('/studio/studios/game/text-to-video?utm=1', { headers });
  assert.equal(gameScene.status, 301);
  assert.equal(gameScene.headers.get('location'), '/studio/create/text-to-video?utm=1');
  assert.match(gameScene.headers.get('vary') ?? '', /\bX-OD-Public-Origin\b/i);

  const directMergedConfigured = await app.request('/studios/shorts');
  assert.equal(directMergedConfigured.status, 301);
  assert.equal(directMergedConfigured.headers.get('location'), '/studios/motion');
  assert.match(directMergedConfigured.headers.get('vary') ?? '', /\bX-OD-Public-Origin\b/i);

  const designProject = await app.request('/studio/design/projects/proj-1', { headers });
  assert.equal(designProject.status, 200);
  assert.equal(designProject.headers.has('location'), false);

  const nestedTv = await app.request('/studio/tv/projects/p1/canvas/c1', { headers });
  assert.equal(nestedTv.status, 200);
  const nestedTvRedirect = await app.request('/studio/studios/tv/projects/p1/canvas/c1?mode=edit', { headers });
  assert.equal(nestedTvRedirect.status, 302);
  assert.equal(nestedTvRedirect.headers.get('cache-control'), 'no-store');
  assert.equal(nestedTvRedirect.headers.get('location'), '/studio/tv/projects/p1/canvas/c1?mode=edit');
  for (const method of ['GET', 'POST', 'DELETE']) {
    assert.equal((await app.request('/studio/mcp', { headers, method })).status, 401);
  }
});

it('serves already stripped split-prefix documents only for the merged host and redirects deprecated ones', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = createMergedSiteTestApp(root, { APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN });
  const headers = { 'x-od-public-origin': MERGED_ORIGIN };
  for (const id of ['tv', 'ads', 'motion', 'design', 'mcp']) {
    const path = '/' + id + '/';
    const page = await app.request(path, { headers });
    assert.equal(page.status, 200, path);
    assert.match(await page.text(), /od-public-base/);
    assert.equal((await app.request(path, { method: 'HEAD', headers })).status, 200);
    if (id !== 'motion' && id !== 'design') {
      assert.equal((await app.request(path)).status, 404, `direct ${path}`);
    }
  }
  for (const [id, expected] of [
    ['shorts', '/studio/motion/'],
    ['marketing', '/studio/ads/'],
    ['explainer', '/studio/motion/'],
    ['3d', '/studio/explore/3d-motion'],
  ] as const) {
    const res = await app.request('/' + id + '/', { headers });
    assert.equal(res.status, 301, id);
    assert.equal(res.headers.get('location'), expected, id);
    assert.match(res.headers.get('vary') ?? '', /\bX-OD-Public-Origin\b/i, id);
  }
  assert.equal((await app.request('/tv/projects/p1/canvas/c1', { headers })).status, 200);
  for (const method of ['GET', 'POST', 'DELETE']) {
    assert.equal((await app.request('/mcp', { method, headers })).status, 401);
  }
});

it('enforces Tier A 301 vs Tier B 302 no-store redirects and all server-side exemptions', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const fullEnv = {
    APP_DATA_DIR: root,
    OPENDESIGN_INTERNAL_BASE_URL: 'https://design.example.test',
    OPENDESIGN_SUPERAGENT_SERVICE_TOKEN: 'test-design-service-token',
    OPENTV_INTERNAL_BASE_URL: 'https://tv.example.test',
    OPENTV_SUPERAGENT_SERVICE_TOKEN: 'test-tv-service-token',
  };
  const app = createMergedSiteTestApp(root, fullEnv);

  // Tier A permanent redirects (301 on GET and HEAD)
  for (const [source, expected] of [
    ['/studios/marketing?utm=1', '/studios/ads?utm=1'],
    ['/studios/marketing?skill=openmotion-growth-teardown', '/skills/openmotion-growth-teardown'],
    ['/studios/3d?utm=1', '/explore/3d-motion?utm=1'],
    ['/studios/3d?skill=three-js&utm=1', '/skills/three-js?utm=1'],
    ['/studios/shorts', '/studios/motion'],
    ['/studios/explainer', '/studios/motion'],
    ['/cinema?model=v1', '/create/text-to-video?model=v1'],
    ['/cinema/image-to-video?cinemaTemplate=t1', '/create/image-to-video?cinemaTemplate=t1'],
    ['/studios/cinema/unknown', '/create/text-to-video'],
    ['/scenarios?category=campaign', '/studios/ads?category=campaign'],
    ['/sound', '/audio'],
    ['/sound?home=1&model=m1', '/audio?home=1&model=m1'],
    ['/sound/sfx?utm=1', '/audio/sfx?utm=1'],
    ['/studios/sound/unknown', '/audio'],
    ['/models/hub/seedance-2-5?utm=1', '/model-hub/seedance-2-5?utm=1'],
    ['/design/projects', '/assets'],
    ['/design/projects?designProject=proj-9&utm=1', '/design/projects/proj-9?utm=1'],
    ['/design/image-edit?model=img1', '/create/image-edit?model=img1'],
    ['/studios/game/text-to-video?utm=1', '/create/text-to-video?utm=1'],
  ] as const) {
    for (const method of ['GET', 'HEAD'] as const) {
      const res = await app.request(source, { method });
      assert.equal(res.status, 301, `${method} ${source}`);
      assert.equal(res.headers.get('location'), expected, `${method} ${source}`);
    }
  }

  // Tier B temporary redirects (302 + Cache-Control: no-store)
  for (const [source, expected] of [
    ['/design?utm=1', '/studios/design?utm=1'],
    ['/design/prototype?utm=1', '/studios/design?utm=1'],
    ['/design/slides?utm=1', '/studios/design?utm=1&scene=deck'],
    ['/studios/design/prototype?utm=1', '/studios/design?utm=1'],
    ['/studios/design/deck?utm=1', '/studios/design?utm=1&scene=deck'],
    ['/studios/design/slides?utm=1', '/studios/design?utm=1&scene=deck'],
    ['/motion?template=promo', '/studios/motion?template=promo'],
    ['/agent?mode=design&scene=deck&utm=1', '/studios/design?utm=1&scene=deck'],
    ['/agent?mode=design&scene=prototype', '/studios/design'],
    ['/agent?mode=motion&template=promo', '/studios/motion?template=promo'],
    ['/agent?mode=game&game=g1&view=templates', '/studios/game?game=g1&view=templates'],
    ['/agent?mode=tv&utm=1', '/studios/tv?utm=1'],
  ] as const) {
    for (const method of ['GET', 'HEAD'] as const) {
      const res = await app.request(source, { method });
      assert.equal(res.status, 302, `${method} ${source}`);
      assert.equal(res.headers.get('cache-control'), 'no-store', `${method} ${source}`);
      assert.equal(res.headers.get('location'), expected, `${method} ${source}`);
    }
  }

  // Exemptions that must return 200 HTML (zero redirects)
  for (const exempt of [
    '/design/projects/proj-9',
    '/studios/design/projects/proj-9',
    '/scenarios/black-friday?mode=agent',
    '/studios/tv/projects/p1/canvas/c1',
    '/studios/game/play/lantern',
    '/agent',
    '/agent/chat-42?mode=game',
    '/agent?mode=game&chat=chat-42',
    '/agent?mode=game&chat=&chat=chat-42',
    '/agent?mode=game&prompt=build+a+game',
    '/agent?mode=game&prompt=&prompt=build+a+game',
    '/agent?mode=design&scene=image',
    '/agent?mode=research',
  ]) {
    const res = await app.request(exempt);
    assert.equal(res.status, 200, exempt);
    assert.equal(res.headers.has('location'), false, exempt);
  }

  // Feature flags disabled, motionLane enabled, and APP_GAME_SHELL_ENABLED exemptions
  const flagsOffApp = createMergedSiteTestApp(root);
  for (const path of ['/design', '/design/deck', '/studios/design/prototype', '/studios/design/deck', '/agent?mode=design', '/agent?mode=game', '/agent?mode=tv']) {
    const res = await flagsOffApp.request(path);
    assert.equal(res.status, 200, `flagsOff ${path}`);
    assert.equal(res.headers.has('location'), false, `flagsOff ${path}`);
  }

  // When flags are disabled on merged host, unprefixed /studios/design/deck must NOT serve 200 HTML outside /studio/.
  const flagsOffMergedApp = createMergedSiteTestApp(root, env);
  const unprefixedDesignDeck = await flagsOffMergedApp.request('/studios/design/deck', { headers });
  assert.equal(unprefixedDesignDeck.status, 302);
  assert.equal(unprefixedDesignDeck.headers.get('location'), '/studio/design/deck');

  const gameShellApp = createMergedSiteTestApp(root, {
    ...env,
    ...fullEnv,
    APP_GAME_SHELL_ENABLED: 'true',
    APP_MOTION_LANE_ENABLED: 'true',
  });
  for (const path of ['/agent?mode=game&game=g1', '/motion?template=promo', '/agent?mode=motion']) {
    const res = await gameShellApp.request(path);
    assert.equal(res.status, 200, `direct gameShell/motionLane ${path}`);
    assert.equal(res.headers.has('location'), false, `direct gameShell/motionLane ${path}`);
  }
  // On the merged host, APP_GAME_SHELL_ENABLED and APP_MOTION_LANE_ENABLED do not block server-side /studio/agent redirects.
  const mergedGameAgent = await gameShellApp.request('/studio/agent?mode=game&game=g1', { headers });
  assert.equal(mergedGameAgent.status, 302);
  assert.equal(mergedGameAgent.headers.get('cache-control'), 'no-store');
  assert.equal(mergedGameAgent.headers.get('location'), '/studio/game/?game=g1');
  const mergedMotionAgent = await gameShellApp.request('/studio/agent?mode=motion&template=promo', { headers });
  assert.equal(mergedMotionAgent.status, 302);
  assert.equal(mergedMotionAgent.headers.get('cache-control'), 'no-store');
  assert.equal(mergedMotionAgent.headers.get('location'), '/studio/motion/?template=promo');
});

it('serves HTTP 200 SPA HTML for pricing and localized studio redirect paths while keeping invalid subpaths 404', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = createMergedSiteTestApp(root);
  for (const path of ['/pricing', '/pricing/', '/ja/pricing', '/zh/pricing', '/zh-cn/pricing', '/pt-br/pricing', '/ja/studios/game', '/zh-cn/studios/game', '/zh/studios/tv', '/en/studios/agent']) {
    const res = await app.request(path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type') ?? '', /^text\/html/);
  }
  for (const path of ['/pricing/extra', '/pricing/team', '/ja/pricing/extra', '/xx/pricing', '/Pricing', '/JA/pricing', '/ja/studios/unknown', '/ja/studios', '/xx/studios/game', '/JA/studios/game']) {
    const res = await app.request(path);
    assert.equal(res.status, 404, path);
  }
});

it('redirects /short-drama with 302 no-store only when OpenTV Cloud is configured, respecting merged-site paths', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const tvEnv = {
    OPENTV_INTERNAL_BASE_URL: 'https://tv.example.test',
    OPENTV_SUPERAGENT_SERVICE_TOKEN: 'test-tv-service-token',
  };

  // Disabled: preserves 200 SPA HTML on direct and merged hosts
  const disabledDirect = createMergedSiteTestApp(root);
  assert.equal((await disabledDirect.request('/short-drama?utm=1')).status, 200);
  assert.equal((await disabledDirect.request('/short-drama/')).status, 200);

  // Enabled on direct host: 302 with Cache-Control: no-store to /studios/tv preserving query string
  const enabledDirect = createMergedSiteTestApp(root, tvEnv);
  for (const path of ['/short-drama', '/short-drama/', '/short-drama?utm=1&a=b', '/short-drama/?utm=1&a=b']) {
    const res = await enabledDirect.request(path);
    const search = path.includes('?') ? path.slice(path.indexOf('?')) : '';
    assert.equal(res.status, 302, path);
    assert.equal(res.headers.get('cache-control'), 'no-store', path);
    assert.equal(res.headers.get('location'), '/studios/tv' + search, path);
  }

  // Enabled on merged passthrough host: single-hop 302 to /studio/tv/ preserving query string
  const enabledMerged = createMergedSiteTestApp(root, { ...env, ...tvEnv });
  for (const path of ['/studio/short-drama', '/studio/short-drama/', '/studio/short-drama?utm=1&a=b', '/studio/short-drama/?utm=1']) {
    const res = await enabledMerged.request(path, { headers });
    const search = path.includes('?') ? path.slice(path.indexOf('?')) : '';
    assert.equal(res.status, 302, path);
    assert.equal(res.headers.get('cache-control'), 'no-store', path);
    assert.equal(res.headers.get('location'), '/studio/tv/' + search, path);
  }

  // Enabled on split-prefix merged host: 302 to /studio/tv/ preserving query string
  const enabledSplit = createMergedSiteTestApp(root, { APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN, ...tvEnv });
  const splitRes = await enabledSplit.request('/short-drama?utm=split', {
    headers: { 'x-od-public-origin': MERGED_ORIGIN },
  });
  assert.equal(splitRes.status, 302);
  assert.equal(splitRes.headers.get('cache-control'), 'no-store');
  assert.equal(splitRes.headers.get('location'), '/studio/tv/?utm=split');
});
