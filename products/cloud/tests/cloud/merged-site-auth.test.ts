import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { Hono } from 'hono';
import {
  InMemoryAuthCache,
  InMemoryAuthStore,
  OidcService,
  SESSION_COOKIE_NAME,
  createAuthMiddleware,
  createBrowserSession,
  verifyCsrfOrigin,
  type AuthEnv,
} from '../../src/auth/index.ts';
import { studioOwner } from '../../src/auth/studio-owner.ts';
import { resolveBrowserSession } from '../../src/auth/session.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { internalReturnTo, mergedSiteCallbackUrl, publicAppUrl, publicPageFor, requestAppOrigin } from '../../src/auth/merged-site-auth.ts';
import { OidcAttempt } from '../../src/auth/oidc-diagnostics.ts';
import { billingReturnUrl } from '../../shared/billing-return-page.ts';
import { installMergedSite } from '../../src/entrypoints/merged-site-middleware.ts';
import {
  MERGED_SITE_ORIGIN_HEADER,
  publicSetCookie,
  resolveMergedSiteBase,
  rewriteMergedSitePage,
  type MergedSiteConfig,
} from '../../src/infra/merged-site.ts';
import {
  MERGED_ORIGIN,
  MERGED_SITE_BASE_ENV,
  PUBLIC_ORIGIN,
  createMergedSiteTestApp,
  createMergedSiteTestRuntime,
} from './merged-site-harness.ts';

const CALLBACK = `${MERGED_ORIGIN}/studio/_api/game/auth/callback`;
const GATEWAY = { [MERGED_SITE_ORIGIN_HEADER]: MERGED_ORIGIN };

const config: MergedSiteConfig = {
  APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
  APP_COMMIT: 'abcdef0',
  TRUST_PROXY_HOPS: 1,
  APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN,
  APP_MERGED_SITE_PAGE_PREFIX: '/studio',
  APP_MERGED_SITE_API_PREFIX: '/studio/_api/site',
  APP_MERGED_SITE_AUTH_PREFIX: '/studio/_api/game',
  APP_MERGED_SITE_ASSET_PREFIX: '/studio-assets/game',
  APP_MERGED_SITE_SESSION_PATH: '/studio',
};
const off: MergedSiteConfig = { ...config, APP_MERGED_SITE_ORIGIN: undefined };
const merged = (headers: Record<string, string> = {}) => new Request('http://internal.test/auth/login', { headers: { ...GATEWAY, ...headers } });
const plain = new Request('http://internal.test/auth/login');
const base = resolveMergedSiteBase(config, merged())!;

describe('merged-site sign-in values', () => {
  it('use the merged host only for its own requests', () => {
    assert.equal(mergedSiteCallbackUrl(config, merged()), CALLBACK);
    assert.equal(mergedSiteCallbackUrl(config, plain), undefined);
    assert.equal(mergedSiteCallbackUrl(off, merged()), undefined);
    assert.equal(requestAppOrigin(config, merged()), MERGED_ORIGIN);
    assert.equal(requestAppOrigin(config, plain), PUBLIC_ORIGIN);
    assert.equal(publicPageFor(config, merged())('/agent?x=1'), '/studio/agent?x=1');
    assert.equal(publicPageFor(config, plain)('/agent?x=1'), '/agent?x=1');
    // Sign-in and API returns keep their own prefixes on the merged host.
    assert.equal(publicPageFor(config, merged())('/auth/upgrade-handoff?targetPath=%2Fpricing'), '/studio/_api/game/auth/upgrade-handoff?targetPath=%2Fpricing');
    assert.equal(publicPageFor(config, plain)('/auth/upgrade-handoff?targetPath=%2Fpricing'), '/auth/upgrade-handoff?targetPath=%2Fpricing');
    assert.equal(publicAppUrl(config, merged(), `${PUBLIC_ORIGIN}/settings/subscription?b=1`), `${MERGED_ORIGIN}/studio/settings/subscription?b=1`);
    assert.equal(publicAppUrl(config, plain, `${PUBLIC_ORIGIN}/settings/subscription?b=1`), `${PUBLIC_ORIGIN}/settings/subscription?b=1`);
    assert.equal(publicAppUrl(config, merged(), undefined), undefined);
    // The billing return keeps the merged-host page the upgrade started from.
    const billingReturn = (request: Request, page: string) =>
      publicAppUrl(config, request, billingReturnUrl(PUBLIC_ORIGIN, internalReturnTo(config, request, page)));
    assert.equal(new URL(billingReturn(merged(), '/studio/agent')!).origin + new URL(billingReturn(merged(), '/studio/agent')!).pathname, `${MERGED_ORIGIN}/studio/agent`);
    assert.equal(new URL(billingReturn(plain, '/agent')!).origin + new URL(billingReturn(plain, '/agent')!).pathname, `${PUBLIC_ORIGIN}/agent`);
  });

  it('read public return paths as internal ones on the merged host only', () => {
    assert.equal(internalReturnTo(config, merged(), '/studio/agent?x=1#y'), '/agent?x=1#y');
    assert.equal(internalReturnTo(config, merged(), '/studio'), '/');
    assert.equal(internalReturnTo(config, merged(), `${MERGED_ORIGIN}/studio/editor/p1`), '/editor/p1');
    assert.equal(internalReturnTo(config, merged(), '/agent'), '/agent');
    assert.equal(internalReturnTo(config, merged(), undefined), undefined);
    assert.equal(internalReturnTo(config, plain, '/studio/agent'), '/studio/agent');
    assert.equal(internalReturnTo(config, merged(), 'https://evil.example.test/studio/x'), 'https://evil.example.test/studio/x');
  });

  it('scope cookies to the public paths', () => {
    for (const [cookie, expected] of [
      ['om_session=x; Path=/; Max-Age=60; HttpOnly; SameSite=Lax; Secure', 'om_session=x; Path=/studio; Max-Age=60; HttpOnly; SameSite=Lax; Secure'],
      ['om_oidc_tx=x; Path=/auth; Max-Age=600; HttpOnly', 'om_oidc_tx=x; Path=/studio/_api/game/auth; Max-Age=600; HttpOnly'],
      ['om_onetap_ctx=; Path=/auth/one-tap; Max-Age=0', 'om_onetap_ctx=; Path=/studio/_api/game/auth/one-tap; Max-Age=0'],
      ['a=b; path=/motion-api/x', 'a=b; path=/studio/_api/site/motion-api/x'],
      ['a=b; HttpOnly', 'a=b; HttpOnly'],
    ] as const) assert.equal(publicSetCookie(cookie, base, '/studio'), expected);
  });

  it('rewrite links, files and refresh targets of server pages', () => {
    const page = '<link rel="stylesheet" href="/design-system/ui.css"><a href="/agent">Back</a><a href="/auth/login?returnTo=%2F">Sign in</a>' +
      '<a href="https://idp.example.test/x">IdP</a><meta http-equiv="refresh" content="0;url=/editor/p1"><a href="/studio/agent">Same</a>';
    assert.equal(rewriteMergedSitePage(page, base),
      '<link rel="stylesheet" href="/studio-assets/game/abcdef0/design-system/ui.css"><a href="/studio/agent">Back</a>' +
      '<a href="/studio/_api/game/auth/login?returnTo=%2F">Sign in</a><a href="https://idp.example.test/x">IdP</a>' +
      '<meta http-equiv="refresh" content="0;url=/studio/editor/p1"><a href="/studio/agent">Same</a>');
  });
});

describe('merged-host requests through the translation middleware', () => {
  function app() {
    const hono = new Hono();
    installMergedSite(hono, config);
    hono.post('/write-check', async c => c.json({
      csrf: verifyCsrfOrigin(c.req.raw, PUBLIC_ORIGIN),
      origin: c.req.header('origin') ?? null,
      referer: c.req.header('referer') ?? null,
      body: await c.req.json(),
    }));
    hono.get('/auth/notice', c => c.html('<a href="/agent">Back</a>'));
    hono.get('/agent', c => c.html('<a href="/agent">Back</a>'));
    return hono;
  }
  const post = async (headers: Record<string, string>) => {
    const response = await app().request('/write-check', {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ n: 1 }),
    });
    return await response.json() as { csrf: boolean; origin: string | null; referer: string | null; body: unknown };
  };

  it('present a same-origin merged-host request as the application origin and keep its body', async () => {
    assert.deepEqual(await post({ ...GATEWAY, origin: MERGED_ORIGIN, referer: `${MERGED_ORIGIN}/studio/editor/p1?x=1` }), {
      csrf: true, origin: PUBLIC_ORIGIN, referer: `${PUBLIC_ORIGIN}/editor/p1?x=1`, body: { n: 1 },
    });
    assert.equal((await post({ ...GATEWAY, referer: `${MERGED_ORIGIN}/studio/agent` })).csrf, true);
  });

  it('leave every other origin for the same-origin checks to reject', async () => {
    for (const headers of [
      { origin: MERGED_ORIGIN },
      { ...GATEWAY, origin: 'https://other.example.test' },
      { ...GATEWAY, origin: 'null' },
      { [MERGED_SITE_ORIGIN_HEADER]: 'https://other.example.test', origin: 'https://other.example.test' },
      { referer: `${MERGED_ORIGIN}/studio/agent` },
    ] as Record<string, string>[]) {
      const result = await post(headers);
      assert.equal(result.csrf, false, JSON.stringify(headers));
      assert.equal(result.origin, headers.origin ?? null);
    }
    assert.equal((await post({ ...GATEWAY, origin: PUBLIC_ORIGIN })).csrf, true, 'the application origin is still itself');
  });

  it('rewrite only sign-in pages for the merged host', async () => {
    const notice = await app().request('/auth/notice', { headers: GATEWAY });
    const body = await notice.text();
    assert.equal(body, '<a href="/studio/agent">Back</a>');
    assert.equal(notice.headers.get('content-length'), String(Buffer.byteLength(body)));
    assert.equal(await (await app().request('/auth/notice')).text(), '<a href="/agent">Back</a>');
    assert.equal(await (await app().request('/agent', { headers: GATEWAY })).text(), '<a href="/agent">Back</a>');
  });
});

describe('merged-host sign-in routes', () => {
  let runtimeRoot = '';
  before(async () => { runtimeRoot = await createMergedSiteTestRuntime(); });
  after(() => rm(runtimeRoot, { recursive: true, force: true }));

  it('start sign-in with the merged callback, public cookie paths and an internal return path', async () => {
    const api = createMergedSiteTestApp(runtimeRoot, { APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN });
    const login = await api.request('/auth/login?returnTo=%2Fstudio%2Feditor%2Fp1', { headers: GATEWAY });
    assert.equal(login.status, 302);
    const location = new URL(login.headers.get('location')!);
    assert.equal(location.searchParams.get('redirect_uri'), CALLBACK);
    assert.equal(location.searchParams.get('return'), '/editor/p1');
    const cookies = login.headers.getSetCookie();
    assert.ok(cookies.some(cookie => cookie.startsWith('om_oidc_tx=fixed-transaction; Path=/studio/_api/game/auth;')), cookies.join('\n'));
    assert.ok(cookies.every(cookie => /; Path=\/studio(?:;|\/_api\/game\/auth)/.test(cookie)), cookies.join('\n'));

    const old = await api.request('/auth/login?returnTo=%2Feditor%2Fp1');
    assert.equal(new URL(old.headers.get('location')!).searchParams.get('redirect_uri'), null);
    assert.ok(old.headers.getSetCookie().some(cookie => cookie.startsWith('om_oidc_tx=fixed-transaction; Path=/auth;')));
  });

  it('preserves studio modes and rejects off-site sign-in destinations on both hosts', async () => {
    const api = createMergedSiteTestApp(runtimeRoot, { APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN });
    for (const headers of [GATEWAY, undefined]) {
      for (const [path, expected, mergedExpected] of [
        ['/agent?mode=motion', '/agent?mode=motion', '/studio/agent?mode=motion'],
        ['/studios/game', '/studios/game', '/studio/game/'],
        ['/agent?mode=design&scene=prototype', '/agent?mode=design&scene=prototype', '/studio/agent?mode=design&scene=prototype'],
        ['//outside.test', '/', '/studio/'],
        ['https://outside.test', '/', '/studio/'],
      ] as const) {
        const login = await api.request('/auth/login?' + new URLSearchParams({ returnTo: path }), { headers });
        assert.equal(login.status, 302);
        const destination = new URL(login.headers.get('location')!).searchParams.get('return');
        assert.equal(destination, expected);
        assert.equal(publicPageFor(config, headers ? merged() : plain)(destination), headers ? mergedExpected : expected);
      }
    }
  });

  it('accept merged-host logout and clear its session path; refuse it without the gateway', async () => {
    const api = createMergedSiteTestApp(runtimeRoot, { APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN });
    const viaGateway = await api.request('/auth/logout', { method: 'POST', headers: { ...GATEWAY, origin: MERGED_ORIGIN } });
    assert.equal(viaGateway.status, 200);
    assert.equal(viaGateway.headers.get('clear-site-data'), '"cache"');
    assert.ok(viaGateway.headers.getSetCookie().includes('om_session=; Path=/studio; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax; Secure'));
    const direct = await api.request('/auth/logout', { method: 'POST', headers: { origin: MERGED_ORIGIN } });
    assert.equal(direct.status, 403);
    assert.equal(direct.headers.get('clear-site-data'), null);
    // The OpenDesign site on the merged origin (/cloud) signs Studio out with a same-origin call; others are refused.
    const fromSite = await api.request('/auth/logout', {
      method: 'POST', headers: { ...GATEWAY, origin: MERGED_ORIGIN, referer: `${MERGED_ORIGIN}/cloud/settings`, 'sec-fetch-site': 'same-origin' },
    });
    assert.equal(fromSite.status, 200);
    assert.equal(fromSite.headers.get('clear-site-data'), '"cache"');
    const idempotentNoSession = await api.request('/auth/logout', {
      method: 'POST', headers: { ...GATEWAY, origin: MERGED_ORIGIN, 'x-expected-app-user-id': 'usr_expired' },
    });
    assert.equal(idempotentNoSession.status, 200);
    assert.equal(idempotentNoSession.headers.get('clear-site-data'), '"cache"');
    const foreign = await api.request('/auth/logout', { method: 'POST', headers: { ...GATEWAY, origin: 'https://other.example.test' } });
    assert.equal(foreign.status, 403);
    assert.equal(foreign.headers.get('clear-site-data'), null);
  });
});

describe('transition: one backend serves both hosts', () => {
  let runtimeRoot = '';
  before(async () => { runtimeRoot = await createMergedSiteTestRuntime(); });
  after(() => rm(runtimeRoot, { recursive: true, force: true }));

  it('lets signed-in tabs on the old and the merged host both write through the CSRF check', async () => {
    const appConfig = parseConfig({ ...MERGED_SITE_BASE_ENV, APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN });
    const store = new InMemoryAuthStore();
    const account = await store.projectAmrUserAndWorkspace({
      oidcSub: 'sub_transition', appUserId: 'usr_transition', email: 'transition@example.test', displayName: 'Transition',
      avatarUrl: null, externalWorkspaceId: 'ws_transition', workspaceName: 'Transition', role: 'owner',
    });
    const oldTab = await createBrowserSession(store, { userId: account.user.id, workspaceId: account.workspace.id });
    const mergedTab = await createBrowserSession(store, { userId: account.user.id, workspaceId: account.workspace.id });
    const hono = new Hono<AuthEnv>();
    installMergedSite(hono, appConfig);
    hono.use('*', createAuthMiddleware({ config: appConfig, store, cache: new InMemoryAuthCache() }));
    hono.post('/write-check', c => c.json({ user: c.get('auth')?.userId ?? null }));
    const write = (token: string, headers: Record<string, string>) => hono.request('/write-check', {
      method: 'POST', headers: { cookie: `${SESSION_COOKIE_NAME}=${token}`, 'content-type': 'application/json', ...headers }, body: '{}',
    });

    const fromOld = await write(oldTab.token, { origin: PUBLIC_ORIGIN });
    const fromMerged = await write(mergedTab.token, { ...GATEWAY, origin: MERGED_ORIGIN });
    assert.equal(fromOld.status, 200);
    assert.equal(fromMerged.status, 200);
    assert.deepEqual(await fromOld.json(), { user: account.user.id });
    assert.deepEqual(await fromMerged.json(), { user: account.user.id });
    // The merged origin is accepted only on requests the gateway marks; other origins stay rejected on both hosts.
    assert.equal((await write(oldTab.token, { origin: MERGED_ORIGIN })).status, 403);
    assert.equal((await write(mergedTab.token, { ...GATEWAY, origin: 'https://other.example.test' })).status, 403);
    assert.equal((await write(oldTab.token, { origin: 'https://other.example.test' })).status, 403);
  });

  it('keeps OAuth metadata, the MCP resource and /oauth on the application origin', async () => {
    const before = createMergedSiteTestApp(runtimeRoot);
    const merged = createMergedSiteTestApp(runtimeRoot, { APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN });
    for (const route of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server']) {
      const expected = await before.request(route);
      const body = await expected.text();
      assert.equal(expected.status, 200, route);
      assert.ok(!body.includes(MERGED_ORIGIN), route);
      for (const headers of [{}, GATEWAY] as Record<string, string>[]) {
        const actual = await merged.request(route, { headers });
        assert.equal(actual.status, expected.status, route);
        assert.equal(await actual.text(), body, route);
      }
    }
    const resource = await (await merged.request('/.well-known/oauth-protected-resource/mcp', { headers: GATEWAY })).json() as { resource?: string };
    assert.equal(resource.resource, `${PUBLIC_ORIGIN}/mcp`);
  });
});

describe('OIDC transactions started on the merged host', () => {
  const discovery = {
    issuer: 'https://idp.example.test',
    authorization_endpoint: 'https://idp.example.test/authorize',
    token_endpoint: 'https://idp.example.test/token',
    jwks_uri: 'https://idp.example.test/jwks',
  };
  function service(exchanges: URLSearchParams[]) {
    return new OidcService({
      issuer: discovery.issuer,
      clientId: 'client',
      callbackUrl: `${PUBLIC_ORIGIN}/auth/callback`,
      scopes: 'openid',
      claimSub: 'sub',
      claimEmail: 'email',
      claimName: 'name',
      discovery,
      fetcher: (async (_url: string, init?: RequestInit) => {
        exchanges.push(new URLSearchParams(String(init?.body)));
        return new Response('{"error":"invalid_grant"}', { status: 400, headers: { 'content-type': 'application/json' } });
      }) as typeof fetch,
    }, new InMemoryAuthCache());
  }

  it('rejects an OIDC transaction at a different callback before exchanging the code', async () => {
    const exchanges: URLSearchParams[] = [];
    const oidc = service(exchanges);
    const login = await oidc.startLogin('/agent', { callbackUrl: CALLBACK });
    await assert.rejects(oidc.completeCallback({} as never, {
      code: 'code', state: login.state, txCookieValue: login.txCookieValue, iss: null, attempt: new OidcAttempt(false),
      expectedCallbackUrl: 'https://second.example.test/studio/auth/callback',
    }), /invalid state/);
    assert.equal(exchanges.length, 0);
  });

  for (const [setting, callbackUrl, expected] of [
    ['the first public host', MERGED_ORIGIN + '/studio/auth/callback', MERGED_ORIGIN + '/studio/auth/callback'],
    ['the second public host', 'https://second.example.test/studio/auth/callback', 'https://second.example.test/studio/auth/callback'],
    ['the merged host', CALLBACK, CALLBACK],
    ['the application host', undefined, `${PUBLIC_ORIGIN}/auth/callback`],
    ['an explicit default', `${PUBLIC_ORIGIN}/auth/callback`, `${PUBLIC_ORIGIN}/auth/callback`],
  ] as const) {
    it(`send and exchange with the redirect URI of ${setting}`, async () => {
      const exchanges: URLSearchParams[] = [];
      const oidc = service(exchanges);
      const login = await oidc.startLogin('/agent', callbackUrl ? { callbackUrl } : {});
      assert.equal(new URL(login.authorizationUrl).searchParams.get('redirect_uri'), expected);
      await assert.rejects(oidc.completeCallback({} as never, {
        expectedCallbackUrl: expected, code: 'code', state: login.state, txCookieValue: login.txCookieValue, iss: null, attempt: new OidcAttempt(false),
      }));
      assert.equal(exchanges.length, 1);
      assert.equal(exchanges[0].get('redirect_uri'), expected);
    });
  }
});

it('restricts legacy logout to the configured origin and matching Studio account', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new InMemoryAuthStore();
  const host = 'gateway.example.test';
  const app = createMergedSiteTestApp(root, {
    APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN, APP_MERGED_SITE_GATEWAY_HOST: host,
    APP_MERGED_SITE_PASSTHROUGH: 'true', APP_MERGED_SITE_AMR_SIGNOUT: 'true',
    OPENDESIGN_API_URL: 'https://vela-api.example.test',
  }, store);
  const html = await (await app.request('/studios/motion', { headers: { host: new URL(PUBLIC_ORIGIN).host } })).text();
  const path = '/studio/auth/logout';
  assert.ok(html.includes(`data-merged-studio-logout="${MERGED_ORIGIN}${path}"`));
  const headers = { host, 'x-od-public-origin': MERGED_ORIGIN, origin: PUBLIC_ORIGIN };
  const preflight = await app.request(path, { method: 'OPTIONS', headers: {
    ...headers, 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-expected-app-user-id',
  } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), PUBLIC_ORIGIN);
  assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
  const { user, workspace } = await store.projectAmrUserAndWorkspace({
    oidcSub: 'subject', appUserId: 'app-1', email: 'person@example.test', displayName: 'Person', avatarUrl: null,
    externalWorkspaceId: 'workspace', workspaceName: 'Personal', role: 'owner',
  });
  const session = await createBrowserSession(store, { userId: user.id, workspaceId: workspace.id });
  const logout = (extra: Record<string, string>) => app.request(path, {
    method: 'POST', headers: { ...headers, cookie: SESSION_COOKIE_NAME + '=' + session.token, ...extra },
  });
  const expected = { 'x-expected-app-user-id': 'app-1' };
  assert.equal((await logout({})).status, 403);
  assert.equal((await logout({ ...expected, origin: 'https://other.example.test' })).status, 403);
  const mismatch = await logout({ 'x-expected-app-user-id': 'app-2' });
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.headers.has('set-cookie'), false);
  assert.ok(await resolveBrowserSession(store, session.token, { authMode: 'oidc' }));
  const response = await logout(expected);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('access-control-allow-origin'), PUBLIC_ORIGIN);
  assert.match(response.headers.get('set-cookie') ?? '', /Path=\/studio/);
  assert.equal(await resolveBrowserSession(store, session.token, { authMode: 'oidc' }), null);
  const repeated = await logout(expected);
  assert.equal(repeated.status, 200);
  assert.deepEqual(await repeated.json(), { ok: true, status: 'no_session' });
  assert.equal(repeated.headers.has('set-cookie'), false);
});

for (const passthrough of [false, true]) it(`checks the owner before direct and merged writes (passthrough: ${passthrough})`, async () => {
  const gateway = 'gateway.example.test';
  const config = parseConfig({
    ...MERGED_SITE_BASE_ENV, APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN,
    APP_MERGED_SITE_PASSTHROUGH: String(passthrough), APP_MERGED_SITE_GATEWAY_HOST: gateway,
  });
  const store = new InMemoryAuthStore();
  const app = new Hono<AuthEnv>();
  installMergedSite(app, config);
  app.use('*', studioOwner);
  app.use('*', createAuthMiddleware({ config, store }));
  let writes = 0;
  const path = '/cloud-api/super-agent/chats';
  app.get(path, c => c.json({}));
  app.post(path, c => c.json({ writes: ++writes }));
  const session = async (user: string, workspace: string) => {
    const account = await store.projectAmrUserAndWorkspace({
      oidcSub: user, appUserId: user, email: user + '@example.test', displayName: user,
      avatarUrl: null, externalWorkspaceId: workspace, workspaceName: workspace, role: 'owner',
    });
    const browser = await createBrowserSession(store, { userId: account.user.id, workspaceId: account.workspace.id });
    return `${SESSION_COOKIE_NAME}=${browser.token}`;
  };
  const cookie = await session('first', 'one');
  const label = (await app.request(path, { headers: { cookie } })).headers.get('X-Studio-Owner')!;
  const other = [await session('first', 'two'), await session('second', 'one')];
  assert.equal((await app.request(path, { method: 'POST', headers: { 'X-Studio-Owner': label } })).status, 401);
  assert.equal(writes, 0);
  for (const host of [{ origin: PUBLIC_ORIGIN }, { ...GATEWAY, origin: MERGED_ORIGIN, 'x-forwarded-host': gateway }]) {
    const route = passthrough && host.origin === MERGED_ORIGIN ? '/studio' + path : path;
    const write = (cookie: string, owner?: string) => app.request(route, {
      method: 'POST', headers: { ...host, cookie, ...(owner && { 'X-Studio-Owner': owner }) },
    });
    const before: number = writes;
    for (const changed of other) {
      const rejected = await write(changed, label);
      assert.equal(rejected.status, 409);
      assert.equal((await rejected.json() as { errorCode: string }).errorCode, 'studio_owner_changed');
    }
    assert.equal(writes, before);
    assert.equal((await write(cookie, label)).status, 200);
    assert.equal((await write(other[0])).status, 200);
    assert.equal(writes, before + 2);
  }
});
