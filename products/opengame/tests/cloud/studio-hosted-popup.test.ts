import { amrAccountResolveUrl } from '../../shared/api-paths.ts';
import { hostedPopup } from '../../src/auth/hosted-popup.ts';
import { createRedisAuthCache } from '../../src/auth/key-value-cache.ts';
import { InMemoryAuthStore } from '../../src/auth/store.ts';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { it } from 'node:test';
import { parseConfig } from '../../src/infra/config.ts';
import { createMergedSiteTestApp, createMergedSiteTestRuntime, MERGED_ORIGIN, MERGED_SITE_BASE_ENV, PUBLIC_ORIGIN } from './merged-site-harness.ts';

const other = 'https://second.example.test';
const api = 'https://idp.example.test';
const host = 'gateway.example.test';
const settings = {
  APP_MERGED_SITE_ORIGIN: [other, MERGED_ORIGIN].join(','), APP_MERGED_SITE_GATEWAY_HOST: host,
  APP_MERGED_SITE_PASSTHROUGH: 'true', TRUST_PROXY_HOPS: '1', PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test',
  STUDIO_CSP_ENFORCE_ORIGIN: MERGED_ORIGIN, OPENDESIGN_API_URL: api,
};
const enabled = { ...settings, STUDIO_HOSTED_POPUP_ORIGIN: MERGED_ORIGIN };
const merged = { host, 'x-od-public-origin': MERGED_ORIGIN };

it('requires a single registered HTTPS passthrough site with enforced CSP and its trusted public issuer', () => {
  const parse = (overrides: NodeJS.ProcessEnv) => parseConfig({ ...MERGED_SITE_BASE_ENV, ...enabled, ...overrides });
  for (const patch of [
    { STUDIO_CSP_ENFORCE_ORIGIN: undefined }, { STUDIO_CSP_ENFORCE_ORIGIN: other },
    { STUDIO_HOSTED_POPUP_ORIGIN: PUBLIC_ORIGIN }, { STUDIO_HOSTED_POPUP_ORIGIN: other + ',' + MERGED_ORIGIN },
    { STUDIO_HOSTED_POPUP_ORIGIN: 'https://unknown.example.test' }, { AUTH_MODE: 'dev' },
    { APP_MERGED_SITE_PASSTHROUGH: 'false' }, { TRUST_PROXY_HOPS: '0' },
    { AMR_EMBEDDED_AUTH_ENABLED: 'true' },
  ]) assert.throws(() => parse(patch), /INVALID_CONFIG/);
  assert.equal(parse({}).AMR_EMBEDDED_AUTH_ENABLED, false);
  assert.equal(parse({ STUDIO_CSP_ENFORCE_ORIGIN: undefined, STUDIO_CSP_ENFORCE: 'true' }).STUDIO_HOSTED_POPUP_ORIGIN, MERGED_ORIGIN);
  assert.equal(parse({ STUDIO_HOSTED_POPUP_ORIGIN: undefined }).STUDIO_HOSTED_POPUP_ORIGIN, undefined);
});

it('keeps hosted navigation when the explicit API is missing, insecure or outside the issuer allowlist', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const defaultIssuer = parseConfig(MERGED_SITE_BASE_ENV).OPENDESIGN_API_URL;
  for (const address of [undefined, api + '/path', 'http://idp.example.test', other, 'https://wrong.example.test']) {
    const app = createMergedSiteTestApp(root, {
      ...enabled, OPENDESIGN_API_URL: address, ...(!address && { OIDC_ISSUER: defaultIssuer }),
    });
    const response = await app.request('/studio/agent', { headers: merged });
    assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), /data-hosted-popup-/);
    assert.doesNotMatch(response.headers.get('content-security-policy') ?? '', /challenges\.cloudflare\.com/);
  }
});

it('grants the challenge only on the selected top-level Studio document and partitions 304s', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const before = createMergedSiteTestApp(root, settings);
  const app = createMergedSiteTestApp(root, enabled);
  for (const [path, headers, direct] of [
    ['/studio/agent', merged, true], ['/studio/motion', merged, true], ['/studio/', merged, true],
    ['/studio/agent?embed=1', merged, false], ['/studio/motion?preview=1', merged, false],
    ['/studio/game/', merged, true], ['/studio/game/?game=sample', merged, false],
    ['/studio/studios/unknown', merged, false], ['/studio/agent?share=1', merged, false],
    ['/studio/agent?work=sample', merged, false], ['/studio/agent?page=play', merged, false],
    ['/studio/agent?hostChrome=1', merged, false], ['/studio/agent?embed=0', merged, false],
    ['/studio/404', merged, false], ['/studio/no-such-page', merged, false],
    ['/studio/games/example/play', merged, false], ['/studio/preview/example', merged, false],
    ['/studio/agent', { ...merged, 'x-od-public-origin': other }, false],
    ['/agent', { host: new URL(PUBLIC_ORIGIN).host }, false],
    ['/agent', { host: new URL(PUBLIC_ORIGIN).host, 'x-forwarded-host': host, 'x-od-public-origin': MERGED_ORIGIN }, false],
  ] as const) {
    const old = await before.request(path, { headers });
    const res = await app.request(path, { headers });
    const body = await res.text();
    assert.equal(res.status, old.status, path);
    assert.equal(body.includes(`data-hosted-popup-origin="${api}"`), direct, path);
    assert.equal(body.includes(`data-hosted-popup-issuer="${api}"`), direct, path);
    assert.doesNotMatch(body, /data-embedded-auth="1"/);
    const policy = res.headers.get('content-security-policy') ?? '';
    const challenge = 'https://challenges.cloudflare.com';
    const changes = policy.split('; ').filter(value => value.includes(challenge)).map(value => value.split(' ')[0]);
    assert.deepEqual(changes, direct ? ['script-src', 'frame-src'] : [], path);
    const previous = old.headers.get('content-security-policy') ?? '';
    const beacon = ' https://static.cloudflareinsights.com/beacon.min.js';
    if (direct) {
      assert.ok(previous.includes(beacon + ' ') && previous.includes(beacon + '/'), path);
      assert.equal(policy.includes('static.cloudflareinsights.com'), false, path);
    }
    const expected = direct ? previous.replace(beacon + '/', '').replace(beacon, '') : previous;
    assert.equal(policy.replaceAll(' ' + challenge, ''), expected, path);
    assert.equal(res.headers.get('content-security-policy-report-only'), old.headers.get('content-security-policy-report-only'));
    if (!direct) {
      assert.equal(body, await old.text());
      assert.equal(res.headers.get('etag'), old.headers.get('etag'));
      continue;
    }
    const tag = res.headers.get('etag')!;
    const recheck = { headers: { ...headers, 'if-none-match': tag } };
    const cached = await app.request(path, recheck);
    assert.equal(cached.status, 304);
    assert.equal(cached.headers.get('content-security-policy'), policy);
    assert.equal((await before.request(path, recheck)).status, 200);
    assert.equal((await app.request(path, { headers: { ...headers, 'if-none-match': old.headers.get('etag')! } })).status, 200);
    assert.equal((await app.request(path, { headers: { ...recheck.headers, 'x-od-public-origin': other } })).status, 200);
  }
});

it('returns a sessionless, origin-scoped dismissal page for provider cancellations and failures', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const app = createMergedSiteTestApp(root, enabled);
  const path = '/studio/auth/popup-error/studio_current_attempt';
  for (const [error, expected] of [['access_denied', 'cancelled'], ['user_cancelled_authorize', 'cancelled'], ['unknown', 'provider-error']]) {
    const response = await app.request(path + '?error=' + error + '&error_description=private-detail&returnTo=/auth/login&status=success', {
      headers: merged,
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.equal(response.headers.get('location'), null);
    assert.match(response.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    const body = await response.text();
    assert.ok(body.includes('status: "' + expected + '"'));
    assert.ok(body.includes('attemptId: "studio_current_attempt"'));
    assert.ok(body.includes('const targetOrigin = "' + MERGED_ORIGIN + '"'));
    assert.match(body, /window\.close\(\)/);
    assert.doesNotMatch(body, /private-detail|\/auth\/login|status: "success"/);
  }
  for (const response of [
    await createMergedSiteTestApp(root, settings).request(path, { headers: merged }),
    await app.request(path, { headers: { ...merged, 'x-od-public-origin': other } }),
    await app.request(path.replace('studio_current_attempt', 'incorrect'), { headers: merged }),
    await app.request('/auth/popup-error/studio_current_attempt', { headers: { host: new URL(PUBLIC_ORIGIN).host } }),
  ]) assert.doesNotMatch(await response.text(), /om:auth-popup-result/);
});

it('requires atomic consumption before registering a popup proof with a Redis adapter', async () => {
  const config = parseConfig({ ...MERGED_SITE_BASE_ENV, ...enabled });
  const store = new InMemoryAuthStore();
  const data = new Map<string, string>();
  const adapter = {
    async get(key: string) { return data.get(key) ?? null; },
    async set(key: string, value: string) { data.set(key, value); },
    async del(key: string) { data.delete(key); },
  };
  const popup = (redis: Parameters<typeof createRedisAuthCache>[0]) => hostedPopup({
    config, store, cache: createRedisAuthCache(redis),
  }, MERGED_ORIGIN, { om_oidc_intent: 'current' });
  const id = 'studio_test_atomic';
  const destination = '/auth/silent-complete?popup_id=' + id;
  assert.equal(await popup(adapter).record(id, 'user'), false);
  assert.equal(data.size, 0);
  const unavailable = popup({ ...adapter, async getdel() { throw new Error('Unavailable'); } });
  assert.equal(await unavailable.record(id, 'user'), true);
  await assert.rejects(unavailable.allows(destination, 'user'), /Unavailable/);
  assert.equal(data.size, 1);
  const scripted = popup({
    ...adapter,
    async eval(script, count, key) {
      assert.match(script, /redis.call\('GET'.+redis.call\('DEL'/);
      assert.equal(count, 1);
      const result = data.get(key);
      data.delete(key);
      return result;
    },
  });
  assert.equal(await scripted.record(id, 'user'), true);
  assert.equal(await scripted.allows(destination, 'user'), true);
  assert.equal(await scripted.allows(destination, 'user'), false);
});

for (const gameShell of [undefined, 'true']) {
  it(`resolves only hosted social accounts with the game shell ${gameShell ? 'enabled' : 'unset'}`, async t => {
    const root = await createMergedSiteTestRuntime();
    t.after(() => rm(root, { recursive: true, force: true }));
    const app = createMergedSiteTestApp(root, {
      ...enabled, APP_PRODUCT: 'opengame', APP_GAME_SHELL_ENABLED: gameShell,
      APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN, APP_MERGED_SITE_AMR_SIGNOUT: 'true',
    });
    const login = '/studio/auth/login?prompt=none&popup=1&popup_id=studio_current_attempt';
    const response = await app.request(login, { headers: merged });
    assert.equal(response.status, 200);
    assert.ok(response.headers.get('content-security-policy')?.includes('connect-src ' + api + ';'));
    const html = await response.text();
    assert.ok(html.includes(amrAccountResolveUrl(api)));
    assert.ok(html.includes('/studio/auth/popup-error/studio_current_attempt'));
    assert.equal(html.includes('window.localStorage'), Boolean(gameShell));
    const ordinary = [
      '/studio/auth/login', '/studio/auth/login?prompt=none', login.replace('studio_', 'other_'),
      login.replace('popup=1&', ''), login.replace('prompt=none', 'prompt=login'), login + '&switch=1',
    ];
    const responses = await Promise.all(ordinary.map(path => app.request(path, { headers: merged })));
    responses.push(await app.request(login.slice('/studio'.length), { headers: { host: new URL(PUBLIC_ORIGIN).host } }));
    for (const result of responses) {
      assert.doesNotMatch(await result.text(), /account\/resolve/);
      assert.doesNotMatch(result.headers.get('content-security-policy') ?? '', /connect-src/);
    }
  });
}

it('can dismiss a pending provider window on the single merged host after disabling login', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const scope of [MERGED_ORIGIN, undefined]) {
    const app = createMergedSiteTestApp(root, {
      ...settings, APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN, STUDIO_CSP_ENFORCE_ORIGIN: scope,
    });
    const page = await app.request('/studio/agent', { headers: merged });
    assert.doesNotMatch(await page.text(), /data-hosted-popup-/);
    assert.doesNotMatch(page.headers.get('content-security-policy') ?? '', /challenges\.cloudflare\.com/);
    const stale = await app.request('/studio/auth/login?popup=1&prompt=none&popup_id=studio_pending', { headers: merged });
    assert.doesNotMatch(await stale.text(), /account\/resolve/);
    assert.doesNotMatch(stale.headers.get('content-security-policy') ?? '', /connect-src/);
    const path = '/studio/auth/popup-error/studio_pending';
    for (const [reason, status] of [['access_denied', 'cancelled'], ['server_error', 'provider-error']]) {
      const result = await app.request(path + '?error=' + reason + '&status=success&returnTo=/auth/login', { headers: merged });
      assert.equal(result.status, 200);
      assert.equal(result.headers.get('cache-control'), 'no-store');
      assert.equal(result.headers.get('set-cookie'), null);
      assert.equal(result.headers.get('location'), null);
      const html = await result.text();
      assert.ok(html.includes('status: "' + status + '"'));
      assert.match(html, /window\.close\(\)/);
      assert.doesNotMatch(html, /status: "success"|\/auth\/login/);
    }
    const session = await app.request('/studio/auth/session', { headers: { ...merged, 'x-studio-popup-id': 'studio_pending' } });
    assert.deepEqual(await session.json(), { authenticated: false, authMode: 'oidc' });
    for (const response of [
      await app.request(path.replace('studio_pending', 'ordinary'), { headers: merged }),
      await app.request('/auth/popup-error/studio_pending', { headers: { host: new URL(PUBLIC_ORIGIN).host } }),
    ]) assert.equal(response.status, 404);
  }
});
