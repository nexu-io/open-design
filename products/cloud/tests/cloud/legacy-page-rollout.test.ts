import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { after, before, it } from 'node:test';
import { InMemoryAuthCache, InMemoryAuthStore, createBrowserSession, oidcEndSessionOnLogoutCacheKey } from '../../src/auth/index.ts';
import { renderPrometheusMetrics } from '../../src/observability/metrics.ts';
import { createMergedSiteTestApp, createMergedSiteTestRuntime, PROJECT_ID } from './merged-site-harness.ts';

const apps = 'apps.open-design.ai';
const site = 'https://open-design.ai';
const env = {
  APP_PUBLIC_ORIGIN: 'https://' + apps, APP_MERGED_SITE_ORIGIN: site,
  APP_MERGED_SITE_GATEWAY_HOST: 'gateway.example.test', APP_MERGED_SITE_PASSTHROUGH: 'true',
};
const nav = { host: apps, accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
const viaC = { ...nav, 'x-forwarded-host': apps, 'x-forwarded-proto': 'https' };
const gateway = { ...nav, host: 'open-design.ai', 'x-forwarded-host': env.APP_MERGED_SITE_GATEWAY_HOST, 'x-od-public-origin': site };
const key = 'om:rollout:apps-pages:v1';
const guest = (n: number) => '__Host-om_apps_rollout=' + n.toString(16).padStart(32, '0');
let root: string;
before(async () => { root = await createMergedSiteTestRuntime(); });
after(() => rm(root, { recursive: true, force: true }));

function replicas() {
  const cache = new InMemoryAuthCache();
  const store = new InMemoryAuthStore();
  const app = () => createMergedSiteTestApp(root, env, store, cache);
  let revision = 0;
  return { b: app(), c: app(), cache, store, switchTo: (percent: number) => cache.set(key, `v1:${++revision}:${percent}`, 60) };
}

it('defaults off and sends confirmed browser cohorts through the same cumulative steps in both directions', async () => {
  const { b, c, switchTo } = replicas();
  assert.equal((await b.request('/agent', { headers: nav })).status, 200);
  assert.equal((await c.request('/super-agent', { headers: viaC })).status, 302);
  for (const step of [5, 20, 50, 100, 50, 20, 5, 0]) {
    await switchTo(step);
    // Fixed SHA-256 vectors exercise every cohort across paths, revisions and replicas.
    for (const [id, threshold] of [[2, 5], [7, 20], [8, 50], [0, 100]]) {
      const cookie = guest(id);
      const expected = step >= threshold ? 302 : 200;
      const first = await b.request('/explore', { headers: { ...nav, cookie } });
      const second = await c.request('/studios/game?tag=two', { headers: { ...viaC, cookie } });
      for (const response of [first, second]) {
        assert.equal(response.status, expected);
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
        for (const header of ['Accept', 'Cookie', 'Authorization', 'Sec-Fetch-Mode', 'Sec-Fetch-Dest', 'X-OD-Public-Origin', 'Accept-Encoding']) {
          assert.ok(response.headers.get('vary')?.split(', ').includes(header), header);
        }
      }
    }
  }
});

it('keeps unconfirmed guests local, preserves other cookies and uses the returned host-only cookie', async () => {
  const { b, c, switchTo } = replicas();
  await switchTo(50);
  const alias = await c.request('/super-agent', { headers: viaC });
  assert.equal(alias.status, 302);
  assert.equal(alias.headers.has('set-cookie'), false);
  const first = await b.request('/agent', { headers: { ...nav, cookie: 'om_oidc_probe=interactive.x.0.y' } });
  assert.equal(first.status, 200);
  const cookies = first.headers.getSetCookie();
  const issued = cookies.find(value => value.startsWith('__Host-om_apps_rollout='));
  assert.ok(issued);
  assert.match(issued, /^__Host-om_apps_rollout=[a-f0-9]{32}; Path=\/; Max-Age=604800; HttpOnly; SameSite=Lax; Secure$/);
  assert.ok(cookies.some(value => value.startsWith('om_oidc_probe=')));
  const cookie = issued.split(';')[0];
  const repeat = await c.request('/agent', { headers: { ...viaC, cookie } });
  assert.equal(repeat.headers.has('set-cookie'), false);
  assert.equal((await b.request('/studios/motion', { headers: { ...nav, cookie } })).status, repeat.status);
  assert.equal((await b.request('/agent', { headers: nav })).status, 200);
  await switchTo(100);
  assert.equal((await b.request('/agent', { headers: nav })).status, 302);
});

async function accountIds(store: InMemoryAuthStore) {
  const { user, workspace } = await store.projectAmrUserAndWorkspace({
    oidcSub: 'fixture', appUserId: 'fixture', email: 'fixture@example.test', displayName: 'Fixture',
    avatarUrl: null, externalWorkspaceId: 'fixture', workspaceName: 'Fixture', role: 'owner',
  });
  return { userId: user.id, workspaceId: workspace.id };
}

it('prefers a verified explicit or silent identity and never falls back on auth errors or desktop sessions', async () => {
  const { b, c, cache, store, switchTo } = replicas();
  const ids = await accountIds(store);
  const explicit = await createBrowserSession(store, ids);
  const silent = await createBrowserSession(store, { ...ids, token: 'binding.intent.' + 'x'.repeat(32) });
  const inGroup = createHash('sha256').update('apps-pages:v1:user:' + ids.userId).digest().readUInt32BE(0) % 10000 < 5000;
  const other = guest(inGroup ? 0 : 2);
  const cookie = 'om_session=' + explicit.token + '; ' + other;
  const find = store.findMembership.bind(store);
  let lookups = 0;
  store.findMembership = (...args) => { lookups++; return find(...args); };
  await switchTo(50);
  const response = await b.request('/agent', { headers: { ...nav, cookie } });
  assert.equal(response.status, inGroup ? 302 : 200);
  if (!inGroup) assert.match(await response.text(), /name="openmotion-auth" content="session"/);
  const silentCookie = 'om_sso_session=' + silent.token + '; ' + other;
  assert.equal((await c.request('/game', { headers: { ...viaC, cookie: silentCookie } })).status, response.status);
  assert.equal(lookups, 2);
  await switchTo(100);
  await cache.set(oidcEndSessionOnLogoutCacheKey(explicit.token), '1', 60);
  assert.equal((await b.request('/agent', { headers: { ...nav, cookie } })).status, 200);
  store.findMembership = async () => { throw new Error('Synthetic lookup failure'); };
  const failure = await c.request('/agent', { headers: { ...viaC, cookie: silentCookie } });
  assert.equal(failure.status, 200);
  assert.equal(failure.headers.has('set-cookie'), false);
  assert.match(await failure.text(), /name="openmotion-auth" content="unknown"/);
});

it('keeps old documents on malformed, deleted, failed and stalled reads after a positive result', async () => {
  const { b, cache, switchTo } = replicas();
  const load = () => b.request('/agent', { headers: nav });
  await switchTo(100);
  assert.equal((await load()).status, 302);
  for (const value of ['v1:1:99', 'v1:0:100', 'v2:42:100', 'v1:02:100', '100', 'v1:3:100:extra']) {
    await cache.set(key, value, 60);
    assert.equal((await load()).status, 200);
  }
  await cache.del(key);
  assert.equal((await load()).status, 200);
  cache.get = async () => { throw new Error('Synthetic read failure'); };
  assert.equal((await load()).status, 200);
  cache.get = () => new Promise(() => {});
  assert.equal((await load()).status, 200);
});

it('redirects to corresponding trusted pages once, retaining the exact query and canonical slash', async () => {
  const { b, c, switchTo } = replicas();
  await switchTo(100);
  const attribution = 'utm_source=a&utm_source=B&x=%2b&y=a+b&&lang=zh&empty=&next=https://example.test/';
  for (const [source, destination] of [
    ['/', '/'], ['/?page=game&game=demo', '/?page=game&game=demo'], ['/agent', '/agent/'], ['/agent/', '/agent/'],
    ['/super-agent', '/agent/'], ['/super-agent/chat', '/agent/chat'], ['/studios/game?game=x&tag=a&tag=b', '/game/?game=x&tag=a&tag=b'],
    ['/game', '/game/'], ['/studios/game/play/x', '/game/play/x'], ['/studios/game/editor/x', '/game/editor/x'],
    ['/studios/tv', '/tv/'], ['/studios/tv/projects/p1/canvas/c1', '/tv/projects/p1/canvas/c1'],
    ['/motion', '/motion/'], ['/studios/motion', '/motion/'], ['/mcp-setup', '/mcp/'], ['/assets', '/assets'],
    ['/editor/a%20b', '/editor/a%20b'], ['/settings/subscription', '/settings/subscription'],
    ['/zh/models/nano-banana-3', '/zh/models/nano-banana-3'], ['/open?type=game&slug=demo', '/open?type=game&slug=demo'],
    ['/open?type=motion&slug=demo', '/open?type=motion&slug=demo'],
  ]) {
    const suffix = (source.includes('?') ? '&' : '?') + attribution;
    const result = await b.request(source + suffix, { headers: nav });
    assert.equal(result.status, 302, source);
    assert.equal(result.headers.get('location'), site + '/studio' + destination + suffix);
    const landed = await c.request('/studio' + destination + suffix, { headers: gateway });
    assert.equal(landed.status, 200, source);
    assert.equal(landed.headers.has('location'), false);
  }
  const metrics = (await renderPrometheusMetrics()).split('\n').filter(line => /^opengame_(apps|rollout)_/.test(line));
  assert.ok(metrics.some(line => line.includes('decision="redirect"')));
  assert.ok(metrics.some(line => line.includes('site="studio"') && line.includes('status="200"')));
  assert.doesNotMatch(metrics.join('\n'), /utm_source|nano-banana|fixture|om_session|example\.test/);
});

it('redirects /short-drama directly to /studio/tv/ during rollout when OpenTV Cloud is enabled', async () => {
  const cache = new InMemoryAuthCache();
  const store = new InMemoryAuthStore();
  const tvApp = createMergedSiteTestApp(root, {
    ...env,
    OPENTV_INTERNAL_BASE_URL: 'https://tv.example.test',
    OPENTV_SUPERAGENT_SERVICE_TOKEN: 'test-tv-service-token',
  }, store, cache);
  await cache.set(key, 'v1:1:100', 60);
  const res = await tvApp.request('/short-drama?utm_source=rollout', { headers: nav });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), site + '/studio/tv/?utm_source=rollout');
  assert.match(res.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(res.headers.has('set-cookie'), false);
});

it('uses 302 no-store on rollout-eligible deprecated aliases during holdout and single-hop canonical targets at 100%', async () => {
  const { b, c, switchTo } = replicas();
  const cases = [
    ['/studios/3d?utm_source=rollout', '/explore/3d-motion?utm_source=rollout', '/studio/explore/3d-motion?utm_source=rollout'],
    ['/studios/shorts?utm_source=rollout', '/studios/motion?utm_source=rollout', '/studio/motion/?utm_source=rollout'],
    ['/studios/marketing?utm_source=rollout', '/studios/ads?utm_source=rollout', '/studio/ads/?utm_source=rollout'],
    ['/cinema?utm_source=rollout', '/create/text-to-video?utm_source=rollout', '/studio/create/text-to-video?utm_source=rollout'],
    ['/sound/sfx?utm_source=rollout', '/audio/sfx?utm_source=rollout', '/studio/audio/sfx?utm_source=rollout'],
    ['/scenarios?utm_source=rollout', '/studios/ads?utm_source=rollout', '/studio/ads/?utm_source=rollout'],
    ['/design/projects?utm_source=rollout', '/assets?utm_source=rollout', '/studio/assets?utm_source=rollout'],
  ] as const;

  // Holdout (0%): rollout-eligible requests emit 302 (never cached 301) to the local canonical path without setting guest cookies.
  await switchTo(0);
  for (const [source, localTarget] of cases) {
    const hold = await b.request(source, { headers: nav });
    assert.equal(hold.status, 302, `hold ${source}`);
    assert.equal(hold.headers.get('location'), localTarget, `hold ${source}`);
    assert.match(hold.headers.get('cache-control') ?? '', /no-store/, `hold ${source}`);
    assert.equal(hold.headers.has('set-cookie'), false, `hold ${source}`);
  }

  // Full rollout (100%): single-hop 302 directly to the canonical merged-site URL; landing returns 200 with 0 extra redirects.
  await switchTo(100);
  for (const [source, , mergedTarget] of cases) {
    const rolled = await b.request(source, { headers: nav });
    assert.equal(rolled.status, 302, `rollout ${source}`);
    assert.equal(rolled.headers.get('location'), site + mergedTarget, `rollout ${source}`);
    assert.match(rolled.headers.get('cache-control') ?? '', /no-store/, `rollout ${source}`);
    const landed = await c.request(mergedTarget, { headers: gateway });
    assert.equal(landed.status, 200, `landed ${mergedTarget}`);
    assert.equal(landed.headers.has('location'), false, `no double-redirect ${mergedTarget}`);
  }

  // Non-eligible requests (explicit port): Tier A emits true 301 while Tier B stays 302 no-store.
  const directPort = { ...nav, host: apps + ':443' };
  const perm = await c.request('/studios/3d', { headers: directPort });
  assert.equal(perm.status, 301);
  assert.equal(perm.headers.get('location'), '/explore/3d-motion');
  const temp = await c.request('/motion', { headers: directPort });
  assert.equal(temp.status, 302);
  assert.equal(temp.headers.get('cache-control'), 'no-store');
  assert.equal(temp.headers.get('location'), '/studios/motion');
});

it('keeps the original response for explicit ports and credential query names even at 100%', async () => {
  const { b, c, switchTo } = replicas();
  await switchTo(100);
  for (const headers of [{ ...nav, host: apps + ':443' }, { ...viaC, 'x-forwarded-host': apps + ':443' }]) {
    assert.equal((await b.request('/agent', { headers })).status, 200);
    assert.equal((await c.request('/super-agent', { headers })).status, 301);
  }
  for (const name of ['token', 'AUTHORIZATION_code', 'authorization%2DCode', 'authTicket', 'IDToken']) {
    const query = '?tag=one&' + name + '=&tag=two';
    const page = await b.request('/agent' + query, { headers: nav });
    assert.equal(page.status, 200);
    assert.equal(page.headers.has('location'), false);
    const alias = await c.request('/super-agent' + query, { headers: viaC });
    assert.equal(alias.status, 301);
    assert.equal(alias.headers.get('location'), '/agent' + query);
  }
});

it('includes first-time guests only at full rollout on both replicas and restores holdout on downgrade', async () => {
  const { b, c, switchTo } = replicas();
  for (const percent of [0, 5, 20, 50, 100, 50, 0]) {
    await switchTo(percent);
    for (const [app, headers] of [[b, nav], [c, viaC]] as const) {
      const page = await app.request('/game', { headers });
      assert.equal(page.status, percent === 100 ? 302 : 200);
      assert.equal(page.headers.has('set-cookie'), percent > 0 && percent < 100);
      const alias = await app.request('/super-agent', { headers });
      assert.equal(alias.status, 302);
      assert.equal(alias.headers.get('location'), percent === 100 ? site + '/studio/agent/' : '/agent');
      assert.match(alias.headers.get('cache-control') ?? '', /no-store/);
      assert.equal(alias.headers.has('set-cookie'), false);
    }
  }
});

it('bounds each migration read and preserves known and unknown document state across failures', { timeout: 5000 }, async () => {
  const { b, c, store, cache, switchTo } = replicas();
  const session = await createBrowserSession(store, await accountIds(store));
  const cookie = 'om_session=' + session.token + '; ' + guest(2) + '; om_oidc_probe=interactive.x.0.y';
  const desktopKey = oidcEndSessionOnLogoutCacheKey(session.token);
  const originalGet = cache.get.bind(cache);
  const originalFind = store.findMembership.bind(store);
  const load = () => Promise.all([
    b.request('/editor/' + PROJECT_ID, { headers: { ...nav, cookie } }),
    c.request('/editor/' + PROJECT_ID, { headers: { ...viaC, cookie } }),
  ]);
  await switchTo(100);
  for (const response of await load()) assert.equal(response.status, 302);
  for (const source of ['control', 'session', 'desktop']) {
    for (const reason of ['error', 'timeout']) {
      const fail = async (): Promise<never> => {
        if (reason === 'error') throw new Error('Synthetic dependency error');
        return new Promise(() => {});
      };
      cache.get = name => (source === 'control' && name === key) || (source === 'desktop' && name === desktopKey)
        ? fail() : originalGet(name);
      store.findMembership = source === 'session' ? fail : originalFind;
      for (const response of await load()) {
        assert.equal(response.status, 200);
        assert.equal(response.headers.has('location'), false);
        const html = await response.text();
        const verified = source !== 'session';
        assert.ok(html.includes('name="openmotion-auth" content="' + (verified ? 'session' : 'unknown') + '"'));
        assert.equal(html.includes('data-editor-bootstrap'), verified);
        const cookies = response.headers.getSetCookie();
        assert.equal(cookies.some(value => value.startsWith('om_oidc_probe=')), verified);
        assert.equal(cookies.some(value => value.startsWith('__Host-om_apps_rollout=')), false);
      }
      const metrics = await renderPrometheusMetrics();
      const label = 'opengame_apps_navigation_read_errors_total{source="' + source + '",reason="' + reason + '"}';
      const sample = metrics.split('\n').find(line => line.startsWith(label + ' '));
      assert.ok(sample && Number(sample.slice(label.length)) >= 2, label);
    }
  }
  cache.get = originalGet;
  store.findMembership = originalFind;
  await switchTo(0);
  for (const response of await load()) assert.match(await response.text(), /name="openmotion-auth" content="session"/);
});
