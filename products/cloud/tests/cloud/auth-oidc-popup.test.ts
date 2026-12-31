import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createRequire } from 'node:module';
import { describe, it, type TestContext } from 'node:test';
import { runInNewContext } from 'node:vm';
import { Hono } from 'hono';
import { SignJWT, createLocalJWKSet, exportJWK } from 'jose';
import {
  AUTH_POPUP_CHANNEL_NAME,
  AUTH_POPUP_MESSAGE_TYPE,
  AUTH_POPUP_STORAGE_KEY,
} from '../../shared/auth-popup.ts';
import {
  InMemoryAuthCache,
  InMemoryAuthStore,
  OidcService,
  SESSION_COOKIE_NAME,
  createAuthRoutes,
  type AuthEnv,
} from '../../src/auth/index.ts';
import type { CloudTrackingHandle } from '../../src/cloud-tracking.ts';
import type { V2AuthJourneyStageProps } from '../../tracking/v2/auth-journey.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';

function makeConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: 'https://motion.example.test',
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: 'https://idp.example.test',
    OIDC_CLIENT_ID: 'openmotion-cloud-client',
    OIDC_CLIENT_SECRET: 'ephemeral-test-client-secret',
    SESSION_SECRET: '0'.repeat(32),
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
    REDIS_URL: 'redis://127.0.0.1:6379',
    ...overrides,
  });
}

async function createOidcHarness(options: {
  cloudTracking?: Pick<CloudTrackingHandle, 'trackAuthJourneyStage'>;
  gateway?: Record<string, string>;
  motionLane?: boolean;
  failTokenExchange?: boolean;
  rejection?: () => Response | undefined;
  configOverrides?: Record<string, string | undefined>;
} = {}) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicJwk = await exportJWK(publicKey);
  const kid = 'popup-test-kid-1';
  publicJwk.kid = kid;
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';
  const jwks = createLocalJWKSet({ keys: [publicJwk] });

  let subject = 'popup-user-sub-1';
  let latestNonce = '';
  let latestIdToken = '';
  const config = makeConfig(options.configOverrides);
  const store = new InMemoryAuthStore();
  const cache = new InMemoryAuthCache();
  const oidc = new OidcService(
    {
      issuer: 'https://idp.example.test',
      clientId: 'openmotion-cloud-client',
      clientSecret: 'ephemeral-test-client-secret',
      callbackUrl: 'https://motion.example.test/auth/callback',
      scopes: 'openid profile email',
      claimSub: 'sub',
      claimEmail: 'email',
      claimName: 'name',
      discovery: {
        issuer: 'https://idp.example.test',
        authorization_endpoint: 'https://idp.example.test/authorize',
        token_endpoint: 'https://idp.example.test/token',
        jwks_uri: 'https://idp.example.test/jwks.json',
      },
      jwks,
      fetcher: async () => {
        const rejection = options.rejection?.();
        if (rejection) return rejection;
        if (options.failTokenExchange) {
          return new Response(JSON.stringify({ error: 'temporarily_unavailable' }), { status: 500 });
        }
        latestIdToken = await new SignJWT({
          sub: subject,
          email: 'player@example.test',
          name: 'Popup Player',
          nonce: latestNonce,
        })
          .setProtectedHeader({ alg: 'RS256', kid })
          .setIssuedAt()
          .setIssuer('https://idp.example.test')
          .setAudience('openmotion-cloud-client')
          .setExpirationTime('1h')
          .sign(privateKey);
        return Response.json({ id_token: latestIdToken });
      },
    },
    cache,
  );

  const app = new Hono<AuthEnv>();
  app.route('/', createAuthRoutes({
    config, store, cache, oidc, motionLane: options.motionLane,
    cloudTracking: options.cloudTracking as CloudTrackingHandle | undefined,
  }));

  async function authorizeLogin(path: string, run?: (res: Response) => Promise<string>, cookie?: string) {
    const res = await app.request(path, { headers: { ...options.gateway, ...(cookie && { Cookie: cookie }) } });
    assert.equal(res.status, run ? 200 : 302);
    const location = run ? await run(res) : res.headers.get('location')!;
    const authorize = new URL(location);
    latestNonce = authorize.searchParams.get('nonce') ?? '';
    const state = authorize.searchParams.get('state') ?? '';
    return { res, authorize, state };
  }

  async function startLogin(path: string, run?: (res: Response) => Promise<string>, cookie?: string) {
    const { res, authorize, state } = await authorizeLogin(path, run, cookie);
    const txCookie = extractCookieValue(res.headers.getSetCookie(), 'om_oidc_tx');
    assert.ok(txCookie, 'om_oidc_tx cookie must be set');
    return { state, txCookie, authorize };
  }

  return {
    app, config, store, cache, startLogin, authorizeLogin, getLatestIdToken: () => latestIdToken,
    selectSubject(value: string) { subject = value; },
  };
}

function extractCookieValue(setCookieHeaders: string[], name: string): string | null {
  for (const header of setCookieHeaders) {
    const match = new RegExp(`^${name}=([^;]*)`).exec(header.trim());
    if (match) return decodeURIComponent(match[1]);
  }
  return null;
}

describe('Same-origin account switch handoff', () => {
  const origin = 'https://game-ogsd.example.test';
  const pending = 'om:account-switch-pending';
  const completed = 'om:account-change';
  const lane = { motionLane: true, configOverrides: { APP_PUBLIC_ORIGIN: origin } };

  // The pinned jsdom package ships no declarations. Keep its test adapter local to this suite.
  const { JSDOM }: {
    JSDOM: new (html: string, options: { url: string }) => {
      window: Pick<Window, 'close' | 'frames' | 'addEventListener'> & { StorageEvent: typeof StorageEvent };
    };
  } = createRequire(import.meta.url)('jsdom');

  function browser(t: TestContext) {
    const dom = new JSDOM('<iframe></iframe>', { url: origin });
    t.after(() => dom.window.close());
    const other = dom.window;
    const sender = other.frames[0];
    const storage = sender.localStorage;
    const changes: StorageEvent[] = [];
    const messages: { type: string }[] = [];
    const remote: string[] = [];
    sender.addEventListener('storage', event => changes.push(event));
    other.addEventListener('storage', event => remote.push(event.key!));
    async function run(response: Response) {
      const nonce = /script-src 'nonce-([^']+)'/.exec(response.headers.get('content-security-policy') ?? '')?.[1];
      assert.ok(nonce);
      const source = /<script nonce="([^"]+)">([\s\S]*?)<\/script>/.exec(await response.text());
      assert.ok(source);
      assert.equal(source[1], nonce);
      let destination = '';
      const window = {
        localStorage: storage, dispatchEvent: sender.dispatchEvent.bind(sender),
        location: { origin, replace(url: string) { destination = url; } },
        opener: { postMessage(data: { type: string }) { messages.push(data); } },
      };
      runInNewContext(source[2], { crypto, window, StorageEvent: other.StorageEvent });
      return destination;
    }
    return { run, storage, changes, remote, other, messages };
  }

  it('signals both documents, then writes the completed revision before removing the matching pending id', async t => {
    const { app, startLogin } = await createOidcHarness(lane);
    const { run, storage, changes, other, remote } = browser(t);
    const { state, txCookie, authorize } = await startLogin('/auth/login?switch=1&returnTo=%2Fexplore%23work', run);
    assert.equal(authorize.searchParams.get('prompt'), 'login');
    const raw = storage.getItem(pending)!;
    const { id, at } = JSON.parse(raw);
    assert.ok(id && id !== state && Number.isSafeInteger(at));
    assert.deepEqual(JSON.parse(raw), { v: 1, id, at, via: 'switch' });
    assert.equal(storage.getItem(completed), null);
    const response = await app.request(`/auth/callback?code=ok&state=${state}`, {
      headers: { Cookie: `om_oidc_tx=${txCookie}` },
    });
    assert.ok(extractCookieValue(response.headers.getSetCookie(), SESSION_COOKIE_NAME));
    const delivered = new Promise<void>(resolve => other.addEventListener('storage', e => {
      if (e.key === pending && e.newValue === null) resolve();
    }));
    assert.equal(await run(response), '/explore#work');
    assert.equal(changes.length, 3);
    const refreshed = changes[1].newValue!;
    assert.equal(JSON.parse(refreshed).via, 'login');
    assert.equal(JSON.parse(refreshed).id, id);
    assert.deepEqual(changes.map(e => [e.key, e.oldValue, e.newValue, e.storageArea === storage]), [
      [pending, null, raw, true], [pending, raw, refreshed, true], [pending, refreshed, null, true],
    ]);
    const revision = JSON.parse(storage.getItem(completed)!);
    assert.ok(revision.revision);
    assert.deepEqual(revision, { revision: revision.revision, signedOut: false });
    assert.equal(storage.getItem(pending), null);
    await delivered;
    assert.deepEqual(remote, [pending, pending, completed, pending]);
  });

  it('handles direct login and removes only the pending signal on a same-user switch after revocation', async t => {
    const { app, startLogin, selectSubject } = await createOidcHarness(lane);
    const { run, storage, messages, changes } = browser(t);
    const first = await startLogin('/auth/login', run);
    assert.equal(JSON.parse(storage.getItem(pending)!).via, 'login');
    storage.removeItem(pending);
    const initial = await app.request(`/auth/callback?code=ok&state=${first.state}`, {
      headers: { Cookie: `om_oidc_tx=${first.txCookie}` },
    });
    const token = extractCookieValue(initial.headers.getSetCookie(), SESSION_COOKIE_NAME);
    await run(initial);
    const revision = storage.getItem(completed);
    assert.ok(revision);
    const retry = await startLogin('/auth/login?switch=1', run, `${SESSION_COOKIE_NAME}=${token}`);
    assert.ok(storage.getItem(pending));
    const same = await app.request(`/auth/callback?code=ok&state=${retry.state}`, {
      headers: { Cookie: `om_oidc_tx=${retry.txCookie}` },
    });
    const beforeRetry = changes.length;
    await run(same);
    assert.deepEqual(changes.slice(beforeRetry).map(e => e.newValue), [null]);
    assert.equal(storage.getItem(pending), null);
    assert.equal(storage.getItem(completed), revision);

    const nextToken = extractCookieValue(same.headers.getSetCookie(), SESSION_COOKIE_NAME);
    selectSubject('popup-user-sub-2');
    const popup = await startLogin('/auth/login?popup=1&popup_id=attempt_1234', run, `${SESSION_COOKIE_NAME}=${nextToken}`);
    await run(await app.request(`/auth/callback?code=ok&state=${popup.state}`, {
      headers: { Cookie: `om_oidc_tx=${popup.txCookie}` },
    }));
    assert.equal(storage.getItem(pending), null);
    assert.ok(storage.getItem(completed));
    assert.notEqual(storage.getItem(completed), revision);
    assert.deepEqual(messages.map(m => m.type), ['om:account-switch-start', AUTH_POPUP_MESSAGE_TYPE]);
  });

  it('cleans up cancelled and failed browser and popup callbacks without announcing an account change', async t => {
    const { app, startLogin } = await createOidcHarness({ ...lane, failTokenExchange: true });
    const { run, storage, messages, changes } = browser(t);
    for (const path of ['/auth/login', '/auth/login?popup=1&popup_id=attempt_1234']) {
      for (const result of ['error=access_denied', 'error=server_error', 'code=failed']) {
        const { state, txCookie } = await startLogin(path, run);
        assert.ok(storage.getItem(pending));
        const response = await app.request(`/auth/callback?${result}&state=${state}`, {
          headers: { Accept: 'text/html', Cookie: `om_oidc_tx=${txCookie}` },
        });
        const before = changes.length;
        const target = await run(response);
        assert.deepEqual(changes.slice(before).map(e => e.newValue), [null]);
        if (path === '/auth/login' && result === 'error=access_denied') assert.equal(target, '/?auth_cancelled=1');
        assert.equal(storage.getItem(pending), null);
        assert.equal(storage.getItem(completed), null);
      }
    }
    assert.equal(messages.filter(m => m.type === 'om:account-switch-start').length, 3);
  });

  it('ignores stale callback writes and deletions, skips silent login, and keeps navigation working without storage', async t => {
    const { app, startLogin } = await createOidcHarness(lane);
    const { run, storage, changes } = browser(t);
    for (const result of ['code=ok', 'error=access_denied']) {
      const { state, txCookie } = await startLogin('/auth/login', run);
      const late = await app.request(`/auth/callback?${result}&state=${state}`, {
        headers: { Cookie: `om_oidc_tx=${txCookie}` },
      });
      await startLogin('/auth/login?switch=1', run);
      const current = storage.getItem(pending);
      const count = changes.length;
      assert.equal(await run(late.clone()), result === 'code=ok' ? '/' : '/?auth_cancelled=1');
      assert.equal(storage.getItem(pending), current);
      assert.equal(storage.getItem(completed), null);
      assert.equal(changes.length, count);
      const source = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(await late.text())![1];
      let redirected = false;
      runInNewContext(source, { window: {
        get localStorage() { throw Error('blocked'); },
        location: { replace() { redirected = true; } },
      } });
      assert.ok(redirected);
    }
    assert.equal((await app.request('/auth/login?prompt=none')).status, 302);
  });
});

describe('Popup OIDC Login & Callback Flow', () => {
  it('binds a Studio return to the same tab and verified transaction without exposing the owner or accepting replay', async () => {
    const { app, startLogin } = await createOidcHarness({ gateway: { 'sec-fetch-site': 'same-origin' } });
    const id = crypto.randomUUID();
    const storage = new Map<string, string>([['om:studio-login-start', id]]);
    const run = async (response: Response) => {
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const html = await response.text();
      const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)![1];
      let next = '';
      const sessionStorage = {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      };
      runInNewContext(script, { window: { sessionStorage, location: { hash: '#' + id, replace(url: string) { next = url; } } } });
      assert.ok(!next.includes(id));
      return next;
    };
    await startLogin('/auth/login?surface=cloud_web&hook_id=header_signin&returnTo=/agent');
    const start = () => startLogin('/auth/login?surface=cloud_web&hook_id=onboarding_signin&returnTo=/agent', run);
    const { state, txCookie, authorize } = await start();
    assert.ok(!authorize.href.includes(id));
    const finish = () => app.request('/auth/callback?code=ok&state=' + state, { headers: { Cookie: 'om_oidc_tx=' + txCookie } });
    const other = new Map(storage);
    storage.clear();
    const response = await finish();
    assert.equal(await run(response.clone()), '/agent');
    assert.equal(storage.size, 0);
    storage.set('om:studio-login-transaction', JSON.stringify({ id, transaction: 'different' }));
    assert.equal(await run(response.clone()), '/agent');
    assert.equal(storage.size, 0);
    for (const [name, value] of other) storage.set(name, value);
    assert.equal(await run(response.clone()), '/agent');
    const receipt = JSON.parse(storage.get('om:studio-login-success')!);
    assert.equal(receipt.id, id);
    assert.match(receipt.owner, /^[a-f0-9]{64}$/);
    assert.ok(!JSON.stringify(receipt).includes(state));
    assert.deepEqual(Object.keys(receipt).sort(), ['id', 'owner', 'transaction']);
    storage.clear();
    await run(response);
    assert.equal(storage.size, 0);
    assert.doesNotMatch(await (await finish()).text(), /om:studio-login-success/);
    storage.set('om:studio-login-start', id);
    const cancelled = await startLogin('/auth/login?surface=cloud_web&tracking=off&returnTo=/agent', run);
    const denied = await app.request('/auth/callback?error=access_denied&state=' + cancelled.state, {
      headers: { Cookie: 'om_oidc_tx=' + cancelled.txCookie },
    });
    assert.doesNotMatch(await denied.text(), /om:studio-login-success/);
  });

  it('preserves the same-origin subscription handoff after fresh full-page sign-in', async () => {
    const { app, startLogin } = await createOidcHarness();
    const returnTo = '/auth/upgrade-handoff?targetPath=%2Fdashboard&requireAuth=1&od_entry_source=header_pricing&prompt=login';
    const { state, txCookie, authorize } = await startLogin(
      `/auth/login?prompt=login&returnTo=${encodeURIComponent(returnTo)}`,
    );
    assert.equal(authorize.searchParams.get('prompt'), 'login');
    const response = await app.request(`/auth/callback?code=auth-code-123&state=${encodeURIComponent(state)}`, {
      headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` },
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), returnTo);
    assert.ok(extractCookieValue(response.headers.getSetCookie(), SESSION_COOKIE_NAME));

    const cancelledAttempt = await startLogin(
      `/auth/login?prompt=login&returnTo=${encodeURIComponent(returnTo)}`,
    );
    const cancelled = await app.request(
      `/auth/callback?error=access_denied&state=${encodeURIComponent(cancelledAttempt.state)}`,
      { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(cancelledAttempt.txCookie)}` } },
    );
    assert.equal(cancelled.status, 302);
    assert.equal(cancelled.headers.get('location'), `${returnTo}&auth_cancelled=1`);
    assert.equal(extractCookieValue(cancelled.headers.getSetCookie(), SESSION_COOKIE_NAME), null);
  });

  it('returns hardened CSP-nonce popup completion HTML with HttpOnly session cookie, attemptId correlation, unsafe-none COOP, and zero token leaks', async () => {
    const { app, startLogin, getLatestIdToken } = await createOidcHarness();
    const attemptId = 'attempt_abc12345';
    const { state, txCookie, authorize } = await startLogin(
      `/auth/login?prompt=login&popup=1&popup_id=${attemptId}&returnTo=%2Fgame%3Fgame%3Dcomet-guard`,
    );
    assert.equal(authorize.searchParams.get('prompt'), 'login');

    const res = await app.request(`/auth/callback?code=auth-code-123&state=${encodeURIComponent(state)}`, {
      headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` },
    });

    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/html/i);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    // Must stay unsafe-none so returning from an unsafe-none cross-origin IdP preserves window.opener.
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'unsafe-none');

    const csp = res.headers.get('content-security-policy') ?? '';
    const nonceMatch = /script-src 'nonce-([^']+)'/.exec(csp);
    assert.ok(nonceMatch, `expected CSP script nonce, got: ${csp}`);

    const setCookies = res.headers.getSetCookie();
    const sessionToken = extractCookieValue(setCookies, SESSION_COOKIE_NAME);
    assert.ok(sessionToken && sessionToken.length > 16, 'session cookie must be issued');
    assert.ok(setCookies.some((cookie) => cookie.startsWith(`${SESSION_COOKIE_NAME}=`) && /HttpOnly/i.test(cookie)));
    assert.equal(extractCookieValue(setCookies, 'om_oidc_tx'), '');

    const html = await res.text();
    assert.ok(html.includes(`<script nonce="${nonceMatch[1]}">`));
    assert.ok(html.includes(AUTH_POPUP_MESSAGE_TYPE));
    assert.ok(html.includes(AUTH_POPUP_CHANNEL_NAME));
    assert.ok(html.includes(AUTH_POPUP_STORAGE_KEY));
    assert.ok(html.includes('"status": "success"') || html.includes('status: "success"'));
    assert.ok(html.includes(`attemptId: "${attemptId}"`));
    assert.ok(html.includes('"https://motion.example.test"'));
    assert.ok(html.includes('href="/game?game=comet-guard"'));
    // Never leak credentials or tokens in the popup document.
    assert.equal(html.includes(sessionToken), false);
    assert.equal(html.includes(getLatestIdToken()), false);
  });

  it('renders cancelled popup HTML only for verified popup transactions and preserves redirect fallback for forged ones', async () => {
    const { app, startLogin } = await createOidcHarness();
    const { state, txCookie, authorize } = await startLogin('/auth/login?prompt=login&popup=1&returnTo=%2Fgame%3Fgame%3Dcomet-guard');
    assert.equal(authorize.searchParams.get('prompt'), 'login');

    const cancelled = await app.request(
      `/auth/callback?error=access_denied&state=${encodeURIComponent(state)}`,
      { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` } },
    );
    assert.equal(cancelled.status, 200);
    const html = await cancelled.text();
    assert.ok(html.includes('status: "cancelled"'));
    assert.equal(extractCookieValue(cancelled.headers.getSetCookie(), SESSION_COOKIE_NAME), null);

    // Forged / replayed cancellation without valid state cookie must NOT render popup HTML.
    const forged = await app.request(
      `/auth/callback?error=access_denied&state=${encodeURIComponent(state)}`,
    );
    assert.equal(forged.status, 302);
    assert.equal(forged.headers.get('location'), '/?auth_cancelled=1');
  });

  it('renders popup error HTML when downstream token exchange fails on a verified popup tx, but keeps JSON 401 on invalid state', async () => {
    const { app, startLogin } = await createOidcHarness({ failTokenExchange: true });
    const { state, txCookie } = await startLogin('/auth/login?popup=1&returnTo=%2Fgame%3Fgame%3Dcomet-guard');

    const failed = await app.request(`/auth/callback?code=auth-code-123&state=${encodeURIComponent(state)}`, {
      headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` },
    });
    assert.equal(failed.status, 502);
    assert.match(failed.headers.get('content-type') ?? '', /text\/html/i);
    const html = await failed.text();
    assert.ok(html.includes('status: "error"'));

    // Unverified/forged callback stays JSON 401 and must NOT clear a victim's om_oidc_tx cookie.
    const invalid = await app.request('/auth/callback?code=auth-code-123&state=forged-state', {
      headers: { Cookie: 'om_oidc_tx=bad-cookie' },
    });
    assert.equal(invalid.status, 401);
    assert.match(invalid.headers.get('content-type') ?? '', /application\/json/i);
    assert.equal(extractCookieValue(invalid.headers.getSetCookie(), 'om_oidc_tx'), null);
  });

  it('renders popup error HTML when IdP returns a non-cancellation error (server_error) on a verified popup tx', async () => {
    const { app, startLogin } = await createOidcHarness();
    const attemptId = 'attempt_err98765';
    const { state, txCookie } = await startLogin(
      `/auth/login?popup=1&popup_id=${attemptId}&returnTo=%2Fgame%3Fgame%3Dcomet-guard`,
    );

    const res = await app.request(
      `/auth/callback?error=server_error&state=${encodeURIComponent(state)}`,
      { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` } },
    );
    assert.equal(res.status, 401);
    assert.match(res.headers.get('content-type') ?? '', /text\/html/i);
    const html = await res.text();
    assert.ok(html.includes('status: "error"'));
    assert.ok(html.includes(`attemptId: "${attemptId}"`));
  });

  it('supports AUTH_MODE=dev popup completion and neutralizes unsafe returnTo payloads', async () => {
    const config = makeConfig({
      APP_PUBLIC_ORIGIN: 'http://127.0.0.1:4173',
      AUTH_MODE: 'dev',
    });
    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store: new InMemoryAuthStore(), cache: new InMemoryAuthCache() }));

    const malicious = encodeURIComponent('//evil.test/"</script><img src=x onerror=alert(1)>');
    const res = await app.request(`http://127.0.0.1:51234/auth/login?popup=1&returnTo=${malicious}`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('status: "success"'));
    assert.ok(html.includes('"http://127.0.0.1:51234"'));
    assert.ok(html.includes('href="/"'));
    assert.equal(html.includes('evil.test'), false);
    assert.equal(html.includes('onerror=alert'), false);
  });

  it('ignores popup=1 for desktop handoff returnTo paths so desktop auth redirects stay intact', async () => {
    const { app, startLogin } = await createOidcHarness();
    const desktopReturn = '/auth/desktop/start?redirect_uri=http%3A%2F%2F127.0.0.1%3A9999%2Fcb&code_challenge=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&code_challenge_method=S256';
    const { state, txCookie } = await startLogin(
      `/auth/login?popup=1&returnTo=${encodeURIComponent(desktopReturn)}`,
    );

    const res = await app.request(`/auth/callback?code=auth-code-123&state=${encodeURIComponent(state)}`, {
      headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` },
    });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), desktopReturn);
  });

  it('serves GET /auth/session as HTTP 200 for guests, stale cookies, active sessions, post-logout, and dev mode', async () => {
    const { app, startLogin } = await createOidcHarness();

    // Guest without cookie: HTTP 200 (never 401) with strict private cache headers.
    const guestRes = await app.request('/auth/session');
    assert.equal(guestRes.status, 200);
    assert.equal(guestRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(guestRes.headers.get('vary'), 'Cookie, Authorization');
    assert.deepEqual(await guestRes.json(), { authenticated: false, authMode: 'oidc' });

    // Stale/forged cookie still resolves cleanly to authenticated: false with HTTP 200.
    const staleRes = await app.request('/auth/session', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=stale-revoked-token-value-1234567890` },
    });
    assert.equal(staleRes.status, 200);
    assert.deepEqual(await staleRes.json(), { authenticated: false, authMode: 'oidc' });

    // Complete popup login to obtain a valid session cookie.
    const { state, txCookie } = await startLogin('/auth/login?popup=1&returnTo=%2Fstudios%2Fgame');
    const cb = await app.request(`/auth/callback?code=auth-code-123&state=${encodeURIComponent(state)}`, {
      headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` },
    });
    assert.equal(cb.status, 200);
    const sessionCookie = extractCookieValue(cb.headers.getSetCookie(), SESSION_COOKIE_NAME);
    assert.ok(sessionCookie);

    const activeRes = await app.request('/auth/session', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionCookie)}` },
    });
    assert.equal(activeRes.status, 200);
    assert.deepEqual(await activeRes.json(), { authenticated: true, authMode: 'oidc' });

    // After logout, the same cookie resolves back to authenticated: false without 401.
    const logoutRes = await app.request('/auth/logout', {
      method: 'POST',
      headers: {
        Origin: 'https://motion.example.test',
        Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionCookie)}`,
      },
    });
    assert.equal(logoutRes.status, 200);

    const afterLogoutRes = await app.request('/auth/session', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(sessionCookie)}` },
    });
    assert.equal(afterLogoutRes.status, 200);
    assert.deepEqual(await afterLogoutRes.json(), { authenticated: false, authMode: 'oidc' });

    // Dev mode always reports authenticated: true.
    const devApp = new Hono<AuthEnv>();
    devApp.route('/', createAuthRoutes({
      config: makeConfig({ APP_PUBLIC_ORIGIN: 'http://127.0.0.1:4173', AUTH_MODE: 'dev' }),
      store: new InMemoryAuthStore(),
      cache: new InMemoryAuthCache(),
    }));
    const devRes = await devApp.request('/auth/session');
    assert.equal(devRes.status, 200);
    assert.deepEqual(await devRes.json(), { authenticated: true, authMode: 'dev' });
  });
});

describe('Hosted OIDC attribution and client diagnostics', () => {
  it('forwards the Agent campaign to the provider and keeps the return path local through sign-in', async () => {
    const { app, startLogin } = await createOidcHarness();
    const campaign = new URLSearchParams({
      utm_source: 'x',
      utm_medium: 'creator',
      utm_campaign: 'launch',
      utm_content: 'clip',
      utm_term: 'demo',
      ref: 'invite_1', shareId: 'clip.1', channel: 'social',
    });
    const returnTo = `/agent?${campaign}#compose`;
    const { state, txCookie, authorize } = await startLogin(
      `/auth/login?returnTo=${encodeURIComponent(returnTo)}&${campaign}`,
    );
    for (const [key, value] of campaign) {
      assert.deepEqual(authorize.searchParams.getAll(key), [value]);
    }
    assert.equal(authorize.searchParams.has('returnTo'), false);

    const response = await app.request(`/auth/callback?code=ok&state=${encodeURIComponent(state)}`, {
      headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` },
    });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), returnTo);
    assert.ok(extractCookieValue(response.headers.getSetCookie(), SESSION_COOKIE_NAME));
  });

  it('omits unknown, orphaned and privacy-suppressed entry pairs at the authorization boundary', async () => {
    const { app } = await createOidcHarness();
    for (const [query, headers] of [
      ['hook_id=unknown&entry_id=orphan&shareId=orphan&channel=qr', {}],
      ['hook_id=constructor&entry_id=orphan&ref=one&ref=two&shareId=post&channel=copy', {}],
      ['hook_id=settings_signin&entry_id=clicked&ref=one&shareId=post&channel=copy', { DNT: '1' }],
      ['hook_id=header_signin&ref=one&shareId=post&channel=copy', { 'Sec-GPC': '1' }],
      ['hook_id=header_signin&tracking=off&ref=one&shareId=post&channel=copy', { Cookie: 'od_device_id=11111111-1111-4111-8111-111111111111' }],
    ] as const) {
      const res = await app.request('/auth/login?' + query, { headers });
      const params = new URL(res.headers.get('location')!).searchParams;
      for (const key of ['hook_id', 'entry_id', 'device_id', 'attempt_id', 'ref', 'shareId', 'channel']) {
        assert.equal(params.has(key), false, key);
      }
    }
  });

  function retryLink(html: string) {
    const href = html.match(/href="(\/auth\/login\?[^"]+)"/)![1]!.replaceAll('&amp;', '&');
    return new URL(href, 'https://motion.example.test');
  }

  for (const status of [401, 502]) {
    it(`keeps tracking off across a ${status} retry despite a stale device cookie`, async () => {
      const { app, cache } = await createOidcHarness({ failTokenExchange: true });
      const device = 'od_device_id=11111111-1111-4111-8111-111111111111';
      const first = await app.request('/auth/login?tracking=off&hook_id=header_signin&entry_id=click&returnTo=/motion', {
        headers: { Cookie: device },
      });
      const authorize = new URL(first.headers.get('location')!);
      const state = authorize.searchParams.get('state')!;
      if (status === 401) await cache.del('om:oidc:tx:' + state);
      const Cookie = [device, ...first.headers.getSetCookie().map(h => h.split(';')[0])].join('; ');
      const failure = await app.request('/auth/callback?code=bad&tracking=on&hook_id=header_signin&state=' + state, {
        headers: { Cookie, Accept: 'text/html' },
      });
      assert.equal(failure.status, status);
      const retry = retryLink(await failure.text());
      const next = await app.request(retry.pathname + retry.search, { headers: { Cookie: device } });
      const handoff = new URL(next.headers.get('location')!);
      for (const url of [authorize, retry, handoff]) {
        for (const key of ['hook_id', 'entry_id', 'device_id', 'attempt_id', 'trace_id']) {
          assert.equal(url.searchParams.has(key), false, key);
        }
      }
      assert.equal(retry.searchParams.get('tracking'), 'off');
      assert.equal(retry.searchParams.get('returnTo'), status === 401 ? '/' : '/motion');
    });
  }

  for (const silent of [false, true]) {
    it(`keeps the normalized ${silent ? 'silent miss' : 'cancellation'} Location on the application origin`, async () => {
      const { app, authorizeLogin } = await createOidcHarness();
      const target = '/motion/%2e%2e//outside.example.test/path';
      const { res, state } = await authorizeLogin('/auth/login?returnTo=' + encodeURIComponent(target) + (silent ? '&prompt=none' : ''));
      const callback = await app.request('/auth/callback?error=access_denied&state=' + state, {
        headers: { Cookie: res.headers.getSetCookie().map(h => h.split(';')[0]).join('; ') },
      });
      assert.equal(callback.status, 302);
      const location = callback.headers.get('location')!;
      const origin = 'https://motion.example.test';
      assert.equal(new URL(location, origin).origin, origin);
      assert.match(location, /^\/(?!\/)/);
    });
  }

  it('recovers only the bound Studio destination between ten and thirty minutes, never the old authorization', async t => {
    const { app, authorizeLogin, startLogin } = await createOidcHarness();
    const now = Date.now();
    let clock = now;
    t.mock.method(Date, 'now', () => clock);
    const target = '/editor/abc?view=preview#project/abc';
    const first = await authorizeLogin('/auth/login?hook_id=header_signin&returnTo=' + encodeURIComponent(target));
    const bookmark = first.res.headers.getSetCookie().find(h => h.startsWith('om_oidc_restart='));
    assert.match(bookmark ?? '', /Max-Age=1800; HttpOnly; SameSite=Lax; Secure/);
    assert.match(bookmark!, /^om_oidc_restart=[\w-]{32};/);
    const replay = async (cookie: string, state = first.state) => {
      const cb = await app.request('/auth/callback?code=stale&returnTo=/settings&tracking=on&state=' + state, {
        headers: { Cookie: cookie, Accept: 'text/html' },
      });
      assert.equal(cb.status, 401);
      assert.equal(extractCookieValue(cb.headers.getSetCookie(), SESSION_COOKIE_NAME), null);
      return retryLink(await cb.text());
    };
    const cookie = bookmark!.split(';')[0]!;
    clock = now + 600_000;
    assert.equal((await replay(cookie + 'x')).searchParams.get('returnTo'), '/');
    assert.equal((await replay(cookie, 'different')).searchParams.get('returnTo'), '/');
    const retry = await replay(cookie);
    assert.equal(retry.searchParams.get('returnTo'), target);
    assert.equal(retry.searchParams.get('tracking'), 'off');
    // Same as before this change: only a rejected account forces the sign-in page.
    assert.equal(retry.searchParams.has('prompt'), false);
    assert.equal((await replay(cookie)).searchParams.get('returnTo'), '/');
    const next = await startLogin(retry.pathname + retry.search);
    assert.equal(next.authorize.searchParams.has('hook_id'), false);
    assert.equal(next.authorize.searchParams.has('attempt_id'), false);
    for (const field of ['state', 'nonce', 'code_challenge']) {
      assert.notEqual(next.authorize.searchParams.get(field), first.authorize.searchParams.get(field));
    }
    const done = await app.request('/auth/callback?code=fresh&state=' + next.state, {
      headers: { Cookie: 'om_oidc_tx=' + next.txCookie },
    });
    assert.equal(done.status, 302);
    assert.equal(done.headers.get('location'), target);
    assert.ok(extractCookieValue(done.headers.getSetCookie(), SESSION_COOKIE_NAME));

    const late = await authorizeLogin('/auth/login?returnTo=/motion');
    clock += 1_800_000;
    const lateCookie = late.res.headers.getSetCookie().find(h => h.startsWith('om_oidc_restart='))!.split(';')[0]!;
    assert.equal((await replay(lateCookie, late.state)).searchParams.get('returnTo'), '/');
  });

  it('restricts delayed restarts to Studio pages and consumes the bookmark on cancellation', async t => {
    const { app, authorizeLogin } = await createOidcHarness();
    const now = Date.now();
    for (const destination of ['/auth/login', '/auth/upgrade-handoff', '/motion/..//outside.example.test', '/api/projects']) {
      const { res } = await authorizeLogin('/auth/login?returnTo=' + encodeURIComponent(destination));
      assert.equal(extractCookieValue(res.headers.getSetCookie(), 'om_oidc_restart'), null);
    }
    const { res, state, authorize } = await authorizeLogin('/auth/login?returnTo=/settings&hook_id=other_hook&entry_id=drawer');
    assert.equal(authorize.searchParams.get('hook_id'), 'other_hook');
    assert.equal(authorize.searchParams.get('entry_id'), 'drawer');
    const cookies = res.headers.getSetCookie();
    const bookmark = cookies.find(h => h.startsWith('om_oidc_restart='))!;
    const cancelled = await app.request('/auth/callback?error=access_denied&state=' + state, {
      headers: { Cookie: cookies.map(h => h.split(';')[0]).join('; ') },
    });
    assert.equal(cancelled.headers.get('location'), '/settings?auth_cancelled=1');
    assert.equal(extractCookieValue(cancelled.headers.getSetCookie(), 'om_oidc_restart'), '');
    t.mock.method(Date, 'now', () => now + 1_200_000);
    const replay = await app.request('/auth/callback?code=stale&state=' + state, {
      headers: { Cookie: bookmark.split(';')[0]!, Accept: 'text/html' },
    });
    assert.equal(retryLink(await replay.text()).searchParams.get('returnTo'), '/');
  });

  it('restarts expired attempts from home with fresh PKCE, state and nonce even with stale cookies', async () => {
    const { app, cache, startLogin } = await createOidcHarness();
    const first = await startLogin('/auth/login?returnTo=%2Fprivate&hook_id=settings_signin&entry_id=old');
    const key = 'om:oidc:tx:' + first.state;
    const tx = JSON.parse((await cache.get(key))!);
    await cache.set(key, JSON.stringify({ ...tx, createdAt: Date.now() - 601_000 }), 60);
    const res = await app.request('/auth/callback?code=stale&returnTo=/unsafe&state=' + first.state, {
      headers: { Cookie: 'om_oidc_tx=' + first.txCookie, Accept: 'text/html' },
    });
    assert.equal(res.status, 401);
    const html = await res.text();
    assert.doesNotMatch(html, /private|unsafe|settings_signin|stale/);
    const href = html.match(/href="(\/auth\/login\?[^"]+)"/)![1]!.replaceAll('&amp;', '&');
    const retry = new URL(href, 'https://motion.example.test');
    assert.equal(retry.searchParams.get('returnTo'), '/');
    // Same as before this change: only a rejected account forces the sign-in page.
    assert.equal(retry.searchParams.has('prompt'), false);
    const next = await startLogin(href);
    for (const param of ['state', 'nonce', 'code_challenge']) {
      assert.notEqual(next.authorize.searchParams.get(param), first.authorize.searchParams.get(param));
    }
  });

  it('retries a token endpoint outage with the verified entry and a fresh attempt without forcing login', async () => {
    const { app, startLogin } = await createOidcHarness({ failTokenExchange: true });
    const first = await startLogin('/auth/login?returnTo=/studio&hook_id=bf_banner&entry_id=clicked&attempt_id=forged');
    const res = await app.request('/auth/callback?code=bad&hook_id=header_signin&state=' + first.state, {
      headers: { Cookie: 'om_oidc_tx=' + first.txCookie, Accept: 'text/html' },
    });
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.status, 502);
    const html = await res.text();
    assert.match(html, /Try again/);
    const href = html.match(/href="(\/auth\/login\?[^"]+)"/)![1]!.replaceAll('&amp;', '&');
    const retry = await startLogin(href);
    assert.equal(retry.authorize.searchParams.has('prompt'), false);
    assert.equal(retry.authorize.searchParams.get('entry_id'), 'clicked');
    assert.equal(retry.authorize.searchParams.get('hook_id'), 'campaign_cta');
    const attempt = first.authorize.searchParams.get('attempt_id');
    assert.match(attempt!, /^[a-f0-9-]{36}$/);
    assert.notEqual(attempt, retry.authorize.searchParams.get('attempt_id'));
  });

  it('ties a silent return to the summary probe and ignores unrelated guest requests', async t => {
    const { app, authorizeLogin } = await createOidcHarness();
    app.get('/motion-api/account/summary', c => c.json({ authenticated: false }, 401));
    const { res, state, authorize } = await authorizeLogin('/auth/login?prompt=none&returnTo=/auth/silent-complete');
    assert.equal(authorize.searchParams.has('attempt_id'), false);
    const callback = await app.request('/auth/callback?code=ok&state=' + state, {
      headers: { Cookie: res.headers.getSetCookie().map(h => h.split(';')[0]).join('; ') },
    });
    assert.equal(callback.headers.get('location'), '/auth/silent-complete');
    const marker = callback.headers.getSetCookie().find(h => h.startsWith('om_oidc_probe='));
    assert.ok(marker);
    assert.match(marker, /Max-Age=60; HttpOnly; SameSite=Lax; Secure/);
    const failures: Record<string, string>[] = [];
    t.mock.method(process.stderr, 'write', (line: string) => {
      if (line.includes('oidc_client_failure')) failures.push(JSON.parse(line));
      return true;
    });
    await app.request('/motion-api/account/summary');
    const probe = await app.request('/motion-api/account/summary', { headers: { Cookie: marker.split(';')[0]! } });
    assert.equal(probe.status, 401);
    assert.match(probe.headers.get('set-cookie')!, /Max-Age=0/);
    assert.deepEqual(failures.map(f => [f.mode, f.reason]), [['silent', 'return_probe_failed']]);
  });

  it('records only bounded reasons, mode and random ids, excluding normal cancellations and guest probes', async t => {
    const { app, store, startLogin, cache } = await createOidcHarness();
    const failures: Record<string, string>[] = [];
    t.mock.method(process.stderr, 'write', (line: string) => {
      if (line.includes('oidc_client_failure')) failures.push(JSON.parse(line));
      return true;
    });
    const callback = async (opts: { silent?: boolean; missing?: boolean; mismatch?: boolean; cancel?: boolean } = {}) => {
      const res = await app.request('/auth/login?' + (opts.silent ? 'prompt=none' : ''));
      const state = new URL(res.headers.get('location')!).searchParams.get('state')!;
      const Cookie = opts.mismatch ? 'om_oidc_tx=wrong' : res.headers.getSetCookie().map(h => h.split(';')[0]).join('; ');
      if (opts.missing) await cache.del('om:oidc:tx:' + state);
      const query = opts.cancel ? 'error=login_required' : 'code=sensitive';
      return app.request(`/auth/callback?${query}&state=${state}`, { headers: { Cookie } });
    };
    await callback({ silent: true, cancel: true });
    await app.request('/auth/session');
    assert.equal(failures.length, 0);
    await app.request('/auth/callback?code=sensitive');
    await callback({ silent: true, missing: true });
    await callback({ mismatch: true });
    const failed = await createOidcHarness({ failTokenExchange: true });
    const exchange = await failed.startLogin('/auth/login?hook_id=header_signin&entry_id=clicked');
    await failed.app.request('/auth/callback?code=sensitive&state=' + exchange.state, {
      headers: { Cookie: 'om_oidc_tx=' + exchange.txCookie },
    });
    assert.equal(failures.at(-1)?.attempt_id, exchange.authorize.searchParams.get('attempt_id'));
    const finish = async () => {
      const { state, txCookie } = await startLogin('/auth/login');
      return app.request('/auth/callback?code=sensitive&state=' + state, {
        headers: { Cookie: 'om_oidc_tx=' + txCookie, Accept: 'text/html' },
      });
    };
    const success = await finish();
    const marker = success.headers.getSetCookie().find(h => h.startsWith('om_oidc_probe='))?.split(';')[0];
    assert.ok(marker);
    const session = success.headers.getSetCookie().find(h => h.startsWith(SESSION_COOKIE_NAME + '='))!.split(';')[0];
    const active = await app.request('/auth/session', { headers: { Cookie: marker + '; ' + session } });
    assert.equal((await active.json() as { authenticated: boolean }).authenticated, true);
    assert.match(active.headers.get('set-cookie')!, /Max-Age=0/);
    await app.request('/auth/session', { headers: { Cookie: marker + 'tampered' } });
    const probe = await app.request('/auth/session', { headers: { Cookie: marker } });
    assert.match(probe.headers.get('set-cookie')!, /Max-Age=0/);
    t.mock.method(store, 'createSession', async () => { throw new Error('sensitive'); });
    assert.equal((await finish()).status, 500);
    assert.deepEqual(failures.map(f => [f.mode, f.reason]), [
      ['interactive', 'state_failed'], ['silent', 'transaction_missing_or_expired'], ['interactive', 'binding_failed'],
      ['interactive', 'exchange_failed'], ['interactive', 'return_probe_failed'], ['interactive', 'session_write_failed'],
    ]);
    for (const f of failures) {
      assert.deepEqual(Object.keys(f).sort(), ['attempt_id', 'level', 'mode', 'msg', 'reason', 'ts']);
      assert.match(f.attempt_id!, /^[a-f0-9-]{36}$/);
    }
    assert.equal(new Set(failures.map(f => f.attempt_id)).size, failures.length);
  });
});
describe('Hosted OIDC retries keep a tracking opt-out across hops and unconfirmed records', () => {
  const STALE_DEVICE = 'od_device_id=11111111-1111-4111-8111-111111111111';
  const APP_ORIGIN = 'https://motion.example.test';
  const retryHref = (html: string) => html.match(/href="(\/auth\/login\?[^"]+)"/)![1]!.replaceAll('&amp;', '&');
  const assertUntracked = (authorize: URL) => {
    for (const param of ['hook_id', 'entry_id', 'device_id', 'attempt_id']) {
      assert.equal(authorize.searchParams.has(param), false, `${param} must stay off after an opt-out`);
    }
  };

  it('carries a tracking opt-out through repeated token endpoint failures despite a stale device cookie', async () => {
    const { app, startLogin } = await createOidcHarness({ failTokenExchange: true });
    let href = '/auth/login?tracking=off&hook_id=settings_signin&returnTo=%2Fstudio';
    for (let hop = 0; hop < 3; hop += 1) {
      const res = await app.request(href, { headers: { Cookie: STALE_DEVICE } });
      const authorize = new URL(res.headers.get('location')!);
      assertUntracked(authorize);
      const state = authorize.searchParams.get('state')!;
      const txCookie = extractCookieValue(res.headers.getSetCookie(), 'om_oidc_tx')!;
      const callback = await app.request('/auth/callback?code=bad&hook_id=header_signin&state=' + state, {
        headers: { Cookie: `om_oidc_tx=${txCookie}; ${STALE_DEVICE}`, Accept: 'text/html' },
      });
      assert.equal(callback.status, 502);
      href = retryHref(await callback.text());
      const retry = new URL(href, APP_ORIGIN);
      assert.equal(retry.searchParams.get('tracking'), 'off');
      assert.equal(retry.searchParams.get('returnTo'), '/studio');
      assert.equal(retry.searchParams.has('hook_id'), false);
      assert.equal(retry.searchParams.has('entry_id'), false);
    }
    // The tracked control still restores its verified entry, so the opt-out is what removes attribution.
    const tracked = await startLogin('/auth/login?hook_id=settings_signin&entry_id=clicked');
    const res = await app.request('/auth/callback?code=bad&state=' + tracked.state, {
      headers: { Cookie: 'om_oidc_tx=' + tracked.txCookie, Accept: 'text/html' },
    });
    assert.match(retryHref(await res.text()), /hook_id=settings_signin&entry_id=clicked/);
  });

  it('does not recover a device or attribution when an expired, lost or legacy transaction cannot confirm the preference', async () => {
    const { app, cache, startLogin } = await createOidcHarness({ failTokenExchange: true });
    const lost = await startLogin('/auth/login?tracking=off&hook_id=settings_signin');
    await cache.del('om:oidc:tx:' + lost.state);
    const expired = await startLogin('/auth/login?hook_id=settings_signin&entry_id=clicked');
    const expiredKey = 'om:oidc:tx:' + expired.state;
    const expiredTx = JSON.parse((await cache.get(expiredKey))!);
    await cache.set(expiredKey, JSON.stringify({ ...expiredTx, createdAt: Date.now() - 601_000 }), 60);
    // A record written before the suppression bit existed is bound but cannot say whether tracking was off.
    const legacy = await startLogin('/auth/login?tracking=off&returnTo=%2Fstudio');
    const legacyKey = 'om:oidc:tx:' + legacy.state;
    const { trackingSuppressed: _dropped, ...legacyTx } = JSON.parse((await cache.get(legacyKey))!);
    await cache.set(legacyKey, JSON.stringify(legacyTx), 60);
    for (const [attempt, status] of [[lost, 401], [expired, 401], [legacy, 502]] as const) {
      const res = await app.request('/auth/callback?code=bad&hook_id=header_signin&state=' + attempt.state, {
        headers: { Cookie: `om_oidc_tx=${attempt.txCookie}; ${STALE_DEVICE}`, Accept: 'text/html' },
      });
      assert.equal(res.status, status);
      const href = retryHref(await res.text());
      assert.equal(new URL(href, APP_ORIGIN).searchParams.get('tracking'), 'off');
      const next = await app.request(href, { headers: { Cookie: STALE_DEVICE } });
      assertUntracked(new URL(next.headers.get('location')!));
    }
  });
});

describe('GitHub email verification recovery', () => {
  const hint = { error: 'invalid_grant', signInHint: 'github_email_unverified' };
  const english = "Your GitHub email isn't verified yet. Verify it on GitHub and sign in again, or sign in with a code sent to that email.";
  const chinese = '你的 GitHub 邮箱还没验证。请先在 GitHub 验证邮箱，再重新登录；也可以改用这个邮箱收验证码登录。';

  it('shows localized recovery only for an authenticated invalid_grant hint and preserves the retry destination', async () => {
    const { app, startLogin, store } = await createOidcHarness({ rejection: () => Response.json(hint, { status: 400 }) });
    for (const [language, copy] of [['en', english], ['fr;q=0.2,zh;q=0.8', chinese]]) {
      const { state, txCookie } = await startLogin('/auth/login?returnTo=%2Fstudio');
      const res = await app.request('/auth/callback?code=rejected&state=' + state, {
        headers: { Accept: 'text/html', 'Accept-Language': language, Cookie: 'om_oidc_tx=' + txCookie },
      });
      assert.equal(res.status, 401);
      const html = await res.text();
      assert.ok(html.replaceAll('&#39;', "'").includes(copy));
      assert.match(html, /prompt=login&amp;returnTo=%2Fstudio/);
      assert.equal(store.sessions.size, 0);
    }
  });

  it('keeps generic errors for legacy, malformed, unrelated and query-supplied hints', async () => {
    let response: Response;
    const { app, startLogin } = await createOidcHarness({ rejection: () => response });
    for (response of [
      Response.json({ error: 'invalid_grant', error_description: 'Email verification is required.' }, { status: 400 }),
      Response.json({ ...hint, error: 'invalid_client' }, { status: 400 }),
      new Response('not JSON', { status: 400 }),
      Response.json(hint, { status: 503 }),
    ]) {
      const { state, txCookie } = await startLogin('/auth/login');
      const res = await app.request('/auth/callback?code=bad&signInHint=github_email_unverified&state=' + state, {
        headers: { Accept: 'text/html', Cookie: 'om_oidc_tx=' + txCookie },
      });
      const html = await res.text();
      assert.match(html, response.status === 503 ? /Please try again in a moment/ : /We could not sign you in/);
      assert.doesNotMatch(html, /GitHub|github_email_unverified/);
    }
  });

  it('carries only the recovery hint through a bound popup error', async () => {
    const { app, startLogin } = await createOidcHarness({
      rejection: () => Response.json({ ...hint, email: 'private@example.test' }, { status: 400 }),
    });
    const { state, txCookie } = await startLogin('/auth/login?popup=1&popup_id=popup_example');
    const res = await app.request('/auth/callback?code=bad&state=' + state, { headers: { Cookie: 'om_oidc_tx=' + txCookie } });
    const html = await res.text();
    assert.match(html, /status: "error", attemptId: "popup_example", signInHint: "github_email_unverified"/);
    assert.doesNotMatch(html, /private@example/);
  });

  it('cancels only the matching hosted transaction once and never clears another login', async () => {
    const site = 'https://studio.example.test';
    const gateway = { host: 'gateway.example.test', 'x-od-public-origin': site };
    const { app, config, store } = await createOidcHarness({ gateway, configOverrides: {
      APP_MERGED_SITE_ORIGIN: site, APP_MERGED_SITE_GATEWAY_HOST: gateway.host, APP_MERGED_SITE_PASSTHROUGH: 'true',
      STUDIO_CSP_ENFORCE_ORIGIN: site, STUDIO_HOSTED_POPUP_ORIGIN: site, TRUST_PROXY_HOPS: '1',
      PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test', OPENDESIGN_API_URL: 'https://idp.example.test',
    } });
    const start = async (id: string) => {
      const res = await app.request('/auth/login?popup=1&prompt=none&popup_id=' + id, { headers: gateway });
      const tx = extractCookieValue(res.headers.getSetCookie(), 'om_oidc_tx');
      assert.ok(tx);
      return 'om_oidc_tx=' + tx;
    };
    const cancel = (id: string, cookie: string, origin = config.APP_PUBLIC_ORIGIN) =>
      app.request('/auth/popup-cancel', {
        method: 'POST', headers: { ...gateway, cookie, origin, 'x-studio-popup-id': id },
      });
    const first = await start('studio_first');
    const next = await start('studio_next');
    assert.equal((await cancel('studio_next', next, 'https://other.example.test')).status, 403);
    assert.equal((await cancel('studio_first', next)).headers.has('set-cookie'), false);
    assert.equal((await cancel('studio_next', first)).headers.has('set-cookie'), false);
    const result = await cancel('studio_next', next);
    assert.equal(result.status, 204);
    assert.equal(extractCookieValue(result.headers.getSetCookie(), 'om_oidc_tx'), '');
    assert.equal(extractCookieValue(result.headers.getSetCookie(), SESSION_COOKIE_NAME), null);
    assert.equal((await cancel('studio_next', next)).headers.has('set-cookie'), false);
    assert.equal(store.sessions.size, 0);
  });

  it('reports a confirmed hosted rejection before OIDC and keeps missing accounts generic', async () => {
    const site = 'https://studio.example.test';
    const gateway = { host: 'gateway.example.test', 'x-od-public-origin': site };
    const { app, store } = await createOidcHarness({ gateway, configOverrides: {
      APP_MERGED_SITE_ORIGIN: site, APP_MERGED_SITE_GATEWAY_HOST: gateway.host, APP_MERGED_SITE_PASSTHROUGH: 'true',
      STUDIO_CSP_ENFORCE_ORIGIN: site, STUDIO_HOSTED_POPUP_ORIGIN: site, TRUST_PROXY_HOPS: '1',
      PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test', OPENDESIGN_API_URL: 'https://idp.example.test',
    } });
    const res = await app.request('/auth/login?popup=1&prompt=none&popup_id=studio_example', { headers: gateway });
    const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(await res.text())![1];
    for (const signInHint of [hint.signInHint, undefined]) {
      const events: string[] = [];
      await runInNewContext(script, {
        AbortSignal,
        fetch: async () => Response.json({ current: null, signInHint }),
        window: {
          location: { replace(url: string) { events.push(url); } },
          opener: { postMessage(msg: { signInHint: string; attemptId: string }, origin: string) {
            events.push(origin, msg.attemptId, msg.signInHint);
          } },
        },
      });
      if (signInHint) assert.deepEqual(events, [site, 'studio_example', signInHint]);
      else assert.match(events[0], /auth\/popup-error\/studio_example$/);
      assert.equal(store.sessions.size, 0);
    }
  });
});

describe('Hosted OIDC failure responses stay as users saw them before diagnostics', () => {
  it('restarts an expired attempt like an ordinary sign-in, without forcing the identity provider login page', async () => {
    const { app, cache, startLogin } = await createOidcHarness();
    const first = await startLogin('/auth/login?hook_id=header_signin');
    await cache.del('om:oidc:tx:' + first.state);
    const res = await app.request('/auth/callback?code=late&state=' + first.state, {
      headers: { Cookie: 'om_oidc_tx=' + first.txCookie, Accept: 'text/html' },
    });
    assert.equal(res.status, 401);
    const href = (await res.text()).match(/href="(\/auth\/login\?[^"]+)"/)![1]!.replaceAll('&amp;', '&');
    assert.equal(new URL(href, 'https://motion.example.test').searchParams.has('prompt'), false);
    const next = await startLogin(href);
    assert.equal(next.authorize.searchParams.has('prompt'), false);
  });

  it('keeps the unchanged server error when starting sign-in fails, for interactive and silent attempts', async t => {
    const { app } = await createOidcHarness();
    t.mock.method(OidcService.prototype, 'startLogin', async () => { throw new Error('discovery down'); });
    t.mock.method(process.stderr, 'write', () => true);
    for (const path of ['/auth/login?returnTo=%2Fstudio', '/auth/login?prompt=none&returnTo=/auth/silent-complete']) {
      const res = await app.request(path);
      assert.equal(res.status, 500);
      assert.equal(res.headers.get('location'), null);
      assert.equal(await res.text(), 'Internal Server Error');
    }
  });
});


async function createHostedPopupHarness(cloudTracking?: Pick<CloudTrackingHandle, 'trackAuthJourneyStage'>) {
  const site = 'https://studio.example.test';
  const gateway = { host: 'gateway.example.test', 'x-od-public-origin': site };
  const harness = await createOidcHarness({ gateway, cloudTracking, configOverrides: {
    APP_MERGED_SITE_ORIGIN: site, APP_MERGED_SITE_GATEWAY_HOST: gateway.host, APP_MERGED_SITE_PASSTHROUGH: 'true',
    STUDIO_CSP_ENFORCE_ORIGIN: site, STUDIO_HOSTED_POPUP_ORIGIN: site, TRUST_PROXY_HOPS: '1',
    PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test', OPENDESIGN_API_URL: 'https://idp.example.test',
  } });
  const { app } = harness;
  const resolveAccount = async (response: Response) => {
    const source = /<script nonce="([^"]+)">([\s\S]*?)<\/script>/.exec(await response.text());
    assert.ok(source);
    assert.ok(response.headers.get('content-security-policy')?.includes(`script-src 'nonce-${source[1]}'`));
    const events: string[] = [];
    await runInNewContext(source[2], {
      AbortSignal,
      fetch: async (url: string, options: RequestInit) => {
        assert.equal(options.credentials, 'include');
        events.push(url);
        return Response.json({ current: { appUserId: 'profile' } });
      },
      window: { location: { replace(url: string) { events.push(url); } } },
    });
    assert.equal(events.length, 2);
    assert.equal(events[0], 'https://idp.example.test/api/auth/account/resolve');
    return events[1];
  };
  const complete = async (state: string, cookie: string) => app.request('/auth/callback?code=fixture&state=' + encodeURIComponent(state), {
    headers: { ...gateway, cookie },
  });
  const cookiePair = (res: Response, prefix: string) => {
    const pair = res.headers.getSetCookie().find(value => value.startsWith(prefix))?.split(';')[0];
    assert.ok(pair);
    return pair;
  };
  const probe = async (id: string, cookie: string, merged = true) => {
    const response = await app.request('/auth/session', { headers: { ...(merged && gateway), cookie, 'x-studio-popup-id': id } });
    return response.json() as Promise<{ authenticated: boolean; popupReady?: boolean }>;
  };
  return { ...harness, site, gateway, resolveAccount, complete, cookiePair, probe };
}

it('keeps the hosted window sessionless and only lets the same account complete one bound silent exchange', async () => {
  const harness = await createHostedPopupHarness();
  const { app, authorizeLogin, selectSubject, site, gateway, resolveAccount, complete, cookiePair, probe } = harness;
  for (const [error, status] of [['login_required', 'error'], ['access_denied', 'cancelled']] as const) {
    const popup = await authorizeLogin('/auth/login?popup=1&prompt=none&popup_id=studio_cancel', resolveAccount);
    const response = await app.request('/auth/callback?error=' + error + '&state=' + encodeURIComponent(popup.state), {
      headers: { ...gateway, cookie: cookiePair(popup.res, 'om_oidc_tx=') },
    });
    assert.ok((await response.text()).includes('status: "' + status + '"'));
    assert.equal(harness.store.sessions.size, 0);
  }
  for (const scenario of ['match', 'switched', 'signed-out']) {
    const id = 'studio_' + scenario;
    selectSubject('first');
    const interactive = await authorizeLogin('/auth/login?popup=1&prompt=none&popup_id=' + id, resolveAccount);
    const intent = cookiePair(interactive.res, 'om_oidc_intent=');
    assert.equal(interactive.authorize.searchParams.get('redirect_uri'), site + '/studio/auth/callback');
    const response = await complete(interactive.state, intent + '; ' + cookiePair(interactive.res, 'om_oidc_tx='));
    assert.equal(response.status, 200);
    assert.equal(harness.store.sessions.size, 0);
    assert.equal((await probe(id, intent)).popupReady, true);
    assert.equal((await probe(id, '')).popupReady, false);
    assert.equal((await probe(id + 'other', intent)).popupReady, false);
    assert.equal((await probe(id, intent, false)).popupReady, undefined);
    const exchange = async () => {
      const returnTo = '/auth/silent-complete?popup_id=' + id;
      const silent = await authorizeLogin('/auth/login?prompt=none&returnTo=' + encodeURIComponent(returnTo), undefined, intent);
      if (scenario === 'switched') selectSubject('other');
      const binding = scenario === 'signed-out' ? 'om_oidc_intent=changed' : intent;
      return complete(silent.state, binding + '; ' + cookiePair(silent.res, 'om_oidc_silent_'));
    };
    const result = await exchange();
    if (scenario === 'match') {
      assert.equal(result.headers.get('location'), '/auth/silent-complete?popup_id=' + id);
      const session = cookiePair(result, 'om_sso_session_');
      assert.equal((await probe(id, intent + '; ' + session)).authenticated, true);
      assert.match((await exchange()).headers.get('location') ?? '', /od_sso=miss/);
      harness.store.sessions.clear();
    } else {
      assert.match(result.headers.get('location') ?? '', /od_sso=miss/);
      assert.equal(harness.store.sessions.size, 0);
    }
  }
});

const deviceCookie = 'od_device_id=22222222-2222-4222-8222-222222222222';

it('honors tracking=off from a silent frame through an authenticated probe without privacy headers', async () => {
  const stages: V2AuthJourneyStageProps[] = [];
  const { authorizeLogin, complete, cookiePair, probe } = await createHostedPopupHarness({
    trackAuthJourneyStage(_actor, props) { stages.push(props); return true; },
  });
  const frame = '/auth/login?prompt=none&hook_id=silent_sync&returnTo=/auth/silent-complete&tracking=off';
  const silent = await authorizeLogin(frame, undefined, deviceCookie);
  const result = await complete(silent.state, deviceCookie + '; ' + cookiePair(silent.res, 'om_oidc_silent_'));
  assert.equal(result.headers.get('location'), '/auth/silent-complete');
  const cookie = deviceCookie + '; ' + cookiePair(result, 'om_sso_session=');
  assert.equal((await probe('', cookie)).authenticated, true);
  assert.deepEqual(stages, []);
});

for (const scenario of ['attributed', 'malformed ids', 'tracking off', 'opt out at confirmation', 'cache failure']) {
  it(`keeps hosted popup completion on one journey (${scenario})`, async t => {
    const stages: V2AuthJourneyStageProps[] = [];
    const { authorizeLogin, resolveAccount, complete, cookiePair, probe, cache } = await createHostedPopupHarness({
      trackAuthJourneyStage(_actor, props) { stages.push(props); return true; },
    });
    if (scenario === 'cache failure') {
      const getdel = cache.getdel.bind(cache);
      t.mock.method(cache, 'getdel', async (key: string) => {
        if (key.startsWith('om:journey:')) throw new Error('Telemetry cache unavailable');
        return getdel(key);
      });
    }
    const id = 'studio_journey';
    const journeyId = '11111111-1111-4111-8111-111111111111';
    const params = new URLSearchParams({
      popup: '1', prompt: 'none', popup_id: id, hook_id: 'header_signin',
      journey_id: scenario === 'malformed ids' ? 'bad id' : journeyId,
      entry_id: scenario === 'malformed ids' ? 'bad entry' : 'campaign_entry',
    });
    if (scenario === 'tracking off') params.set('tracking', 'off');
    const popup = await authorizeLogin('/auth/login?' + params, resolveAccount, deviceCookie);
    const intent = deviceCookie + '; ' + cookiePair(popup.res, 'om_oidc_intent=');
    const response = await complete(popup.state, intent + '; ' + cookiePair(popup.res, 'om_oidc_tx='));
    assert.equal(response.status, 200);
    assert.equal((await probe(id, intent)).popupReady, true);

    const returnTo = '/auth/silent-complete?popup_id=' + id;
    const frame = new URLSearchParams({ prompt: 'none', hook_id: 'silent_sync', returnTo });
    if (scenario === 'opt out at confirmation') frame.set('tracking', 'off');
    const silent = await authorizeLogin('/auth/login?' + frame, undefined, intent);
    const result = await complete(silent.state, intent + '; ' + cookiePair(silent.res, 'om_oidc_silent_'));
    assert.equal(result.headers.get('location'), returnTo);
    const cookie = intent + '; ' + cookiePair(result, 'om_sso_session_');
    assert.equal((await probe(id, cookie)).authenticated, true);
    assert.equal((await probe(id, cookie)).authenticated, true);

    const expected = ['entry_start', 'oidc_begin', 'callback_received', 'code_exchanged'];
    if (scenario === 'tracking off') return assert.deepEqual(stages, []);
    if (scenario !== 'cache failure' && scenario !== 'opt out at confirmation') expected.push('session_established', 'first_probe_succeeded');
    assert.deepEqual(stages.map(event => event.stage), expected);
    const first = stages[0];
    if (scenario === 'malformed ids') {
      assert.match(first.journey_id, /^[0-9a-f-]{36}$/);
      assert.match(first.entry_id!, /^[0-9a-f-]{36}$/);
    } else {
      assert.equal(first.journey_id, journeyId);
      assert.equal(first.entry_id, 'campaign_entry');
    }
    assert.equal(first.hook_id, 'header_signin');
    assert.equal(first.transport, 'oidc_popup');
    for (const event of stages) assert.deepEqual(event, { ...first, stage: event.stage });
  });
}

it('closes a confirmed Studio popup without creating a session or reporting a failure on a disabled instance', async t => {
  const failures: string[] = [];
  t.mock.method(process.stderr, 'write', (line: string) => {
    if (line.includes('oidc_client_failure')) failures.push(JSON.parse(line).reason);
    return true;
  });
  const site = 'https://studio.example.test';
  const gateway = { host: 'gateway.example.test', 'x-od-public-origin': site };
  const { app, store, startLogin } = await createOidcHarness({ gateway, configOverrides: {
    APP_MERGED_SITE_ORIGIN: site, APP_MERGED_SITE_GATEWAY_HOST: gateway.host, APP_MERGED_SITE_PASSTHROUGH: 'true',
    TRUST_PROXY_HOPS: '1',
  } });
  const { state, txCookie } = await startLogin('/auth/login?popup=1&prompt=none&popup_id=studio_pending');
  const result = await app.request('/auth/callback?code=fixture&state=' + encodeURIComponent(state), {
    headers: { ...gateway, cookie: 'om_oidc_tx=' + txCookie },
  });
  assert.equal(result.status, 200);
  assert.equal(store.users.size, 0);
  assert.equal(store.sessions.size, 0);
  assert.equal(extractCookieValue(result.headers.getSetCookie(), SESSION_COOKIE_NAME), null);
  const html = await result.text();
  assert.match(html, /status: "error"/);
  assert.match(html, /window\.close\(\)/);
  assert.doesNotMatch(html, /status: "success"/);
  assert.deepEqual(failures, []);
  const next = await startLogin('/auth/login?popup=1&prompt=none&popup_id=studio_pending');
  await app.request('/auth/callback?code=fixture&state=' + next.state, {
    headers: { ...gateway, cookie: 'om_oidc_tx=wrong' },
  });
  assert.deepEqual(failures, ['binding_failed']);
});
