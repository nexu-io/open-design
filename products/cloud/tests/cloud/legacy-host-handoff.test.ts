/**
 * Merged-site sign-in hand-off from the application host: the three routes, their security checks, the sign-in
 * lineage the handed-off session joins, and the server-side capabilities (billing proof, sign-out id_token) it carries.
 */
import { registerConsoleLogoutCases } from './console-logout-cases.ts';
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import { generateKeyPair, SignJWT } from 'jose';
import { oidcConfigFromAppConfig } from '../../src/auth/oidc.ts';
import { Hono } from 'hono';
import {
  AmrIdentityClient,
  createAuthRoutes,
  createBrowserSession,
  InMemoryAuthCache,
  InMemoryAuthStore,
  SESSION_COOKIE_NAME,
  type AuthEnv,
  OidcService,
} from '../../src/auth/index.ts';
import {
  createLegacyHostHandoffRoutes,
  legacyHandoffCodeKey,
  legacyHandoffReturnTo,
  legacyHandoffStateCookieValue,
  LEGACY_HANDOFF_STATE_COOKIE,
  mountLegacyHostHandoff,
  renderLegacyHandoffPage,
} from '../../src/auth/legacy-host-handoff.ts';
import {
  amrPilotSessionCacheKey,
  oidcEndSessionOnLogoutCacheKeyForHash,
  oidcIdTokenCacheKeyForHash,
  oneTapSessionBindingCacheKey,
  oneTapSessionProofCacheKey,
  resolveBrowserSession,
  revokeBrowserSession,
  sessionCacheKey,
} from '../../src/auth/session.ts';
import {
  copySessionCapabilities,
  MAX_SESSION_LINEAGE_MEMBERS,
  revokeSessionLineage,
  sessionProofExpiresAtMs,
  stopLineagePilotSessions,
  stopPilotSessionsOnLogout,
} from '../../src/auth/session-lineage.ts';
import { sha256Hex } from '../../src/auth/store.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import { configuredMergedSiteBase, MERGED_SITE_ORIGIN_HEADER } from '../../src/infra/merged-site.ts';
import { installMergedSite } from '../../src/entrypoints/merged-site-middleware.ts';
import { LEGACY_HANDOFF_CARRY_MAX_CHARS } from '../../src/auth/legacy-handoff-carry.ts';
import { DRAFT_CARRY_COLLECTOR_SOURCE, decodeDraftCarry } from '../../shared/draft-carry.ts';
import { sessionLineageRoot } from '../../src/auth/session-lineage-store.ts';
import {
  captureResponse,
  createMergedSiteTestApp,
  createMergedSiteTestRuntime,
  OLD_HOST_HEADER_VARIANTS,
} from './merged-site-harness.ts';

const APP = 'https://apps.example.test';
const SITE = 'https://site.example.test';
const AMR_API_URL = 'https://amr-api.example.test';
const AMR_ONE_TAP_URL = 'http://amr-api.internal.example.test:8080';
const GATEWAY = { [MERGED_SITE_ORIGIN_HEADER]: SITE, 'x-forwarded-host': 'gateway.example.test' };
const NAV = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
const COMPLETE = `${SITE}/studio/_api/game/auth/legacy-handoff/complete`;
const HOUR = 3600;

function makeConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: APP,
    APP_MERGED_SITE_ORIGIN: SITE,
    TRUST_PROXY_HOPS: '1',
    AUTH_MODE: 'oidc',
    OIDC_ISSUER: 'https://idp.example.test/oauth',
    OIDC_CLIENT_ID: 'handoff-test-client',
    OIDC_CLIENT_SECRET: 'handoff-test-secret',
    SESSION_SECRET: '0'.repeat(32),
    MODEL_GATEWAY_MODE: 'mock',
    OPENDESIGN_API_URL: AMR_API_URL,
    OPENDESIGN_ONE_TAP_INTERNAL_URL: AMR_ONE_TAP_URL,
    OPENDESIGN_ONE_TAP_INTERNAL_TOKEN: 'one-tap-internal-token',
    OPENDESIGN_INTERNAL_API_TOKEN: 'internal-token',
    OPENDESIGN_CONSOLE_URL: 'https://site.example.test/cloud',
    OPENDESIGN_PRICING_URL: 'https://site.example.test/pricing',
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/handoff',
    REDIS_URL: 'redis://127.0.0.1:6379',
    ...overrides,
  });
}

/** A proof shaped like AMR's (`otsp_<base64url JSON>.<sig>`); only AMR checks the signature. */
function proof(expMs: number, authUserId = 'ba_usr_1', appUserId = 'usr_app_1'): string {
  const payload = Buffer.from(JSON.stringify({ v: 1, authUserId, appUserId, iat: expMs - 7 * 86_400_000, exp: expMs })).toString('base64url');
  return `otsp_${payload}.c2ln`;
}

export interface Fixture {
  readonly store: InMemoryAuthStore;
  readonly cache: InMemoryAuthCache;
  readonly app: Hono<AuthEnv>;
  readonly ticketProofs: string[];
  readonly endSessionHints: string[];
  readonly stoppedPilotSessions: string[];
  nonce?: string;
  offline?: boolean;
  amrStatus: 'active' | 'banned';
  user(sub?: string): Promise<{ userId: string; workspaceId: string }>;
}

async function fixture(options: {
  config?: AppConfig;
  withoutAmr?: boolean;
  mountLikeApi?: boolean;
  now?: () => number;
  cache?: InMemoryAuthCache;
} = {}): Promise<Fixture> {
  const config = options.config ?? makeConfig();
  const store = new InMemoryAuthStore();
  const cache = options.cache ?? new InMemoryAuthCache();
  const state: Fixture = {
    store,
    cache,
    app: new Hono<AuthEnv>(),
    ticketProofs: [],
    endSessionHints: [],
    stoppedPilotSessions: [],
    amrStatus: 'active',
    async user(sub = 'ba_usr_1') {
      const projected = await store.projectAmrUserAndWorkspace({
        oidcSub: sub,
        appUserId: sub === 'ba_usr_1' ? 'usr_app_1' : `app_${sub}`,
        email: `${sub}@example.test`,
        displayName: sub,
        avatarUrl: null,
        externalWorkspaceId: `ws_${sub}`,
        workspaceName: 'Personal',
        role: 'owner',
      });
      return { userId: projected.user.id, workspaceId: projected.workspace.id };
    },
  };
  const amrIdentity = options.withoutAmr ? undefined : new AmrIdentityClient({
    apiUrl: AMR_API_URL,
    internalToken: 'internal-token',
    oneTapApiUrl: AMR_ONE_TAP_URL,
    oneTapInternalToken: 'one-tap-internal-token',
    cache,
    fetcher: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const identity = /\/api\/internal\/identity\/([^/?]+)/.exec(url);
      if (identity) {
        const sub = decodeURIComponent(identity[1]!);
        if (state.amrStatus === 'banned') return Response.json({ active: false, status: 'banned', authUserId: sub });
        return Response.json({
          active: true, status: 'active', authUserId: sub, appUserId: sub === 'ba_usr_1' ? 'usr_app_1' : `app_${sub}`,
          email: `${sub}@example.test`, name: sub, image: null,
          workspace: {
            workspaceId: `ws_${sub}`, workspaceName: 'Personal', workspaceType: 'personal', workspaceMemberId: 'wm',
            role: 'owner', lifecycleState: 'active', effectiveWriteAccess: 'writable',
          },
        });
      }
      if (url === `${AMR_ONE_TAP_URL}/api/internal/auth/one-tap/handoff-ticket`) {
        state.ticketProofs.push(String((JSON.parse(String(init?.body)) as { sessionProof: string }).sessionProof));
        return Response.json({ ticket: 'ht_1', handoffUrl: `${AMR_API_URL}/api/auth/one-tap/handoff?ticket=ht_1`, expiresAt: '2099-01-01T00:00:00.000Z' });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch,
  });
  const oidc = config.APP_MERGED_SITE_PASSTHROUGH ? await offlineOidc(config, state) : {
    async endSession(idToken: string) {
      state.endSessionHints.push(idToken);
      return { ended: true };
    },
  } as unknown as OidcService;
  installMergedSite(state.app, config);
  if (options.mountLikeApi) {
    // As the API entrypoint mounts it, with the application's page hooks.
    mountLegacyHostHandoff(state.app, { config, store, cache, amrIdentity, oidc, now: options.now });
  } else {
    const handoff = createLegacyHostHandoffRoutes({ config, store, cache, amrIdentity, now: options.now });
    if (handoff) state.app.route('/', handoff);
  }
  state.app.route('/', createAuthRoutes({
    config, store, cache, amrIdentity, oidc,
    // Wired like the API entrypoint: the bridge stops the signed-out session's turns, then its lineage's.
    onBrowserLogout: stopPilotSessionsOnLogout(
      () => Promise.resolve({ stopPilotSession: async (key: string) => { state.stoppedPilotSessions.push(key); } }),
      store,
    ),
  }));
  return state;
}

function cookieValue(response: Response, name: string): { value: string; header: string } | null {
  for (const header of response.headers.getSetCookie()) {
    const match = new RegExp(`^${name}=([^;]*)`).exec(header);
    if (match) return { value: decodeURIComponent(match[1]!), header };
  }
  return null;
}

/** Runs start → application-host page → complete like a browser; each step can be altered. */
interface HandOffOptions {
  passthrough?: boolean;
  attempt?: string;
  returnTo?: string;
  startCookie?: string;
  mergedCookies?: string[];
  alterCode?: (code: string) => string;
  alterStateCookie?: (value: string) => string | null;
  beforeComplete?: () => Promise<void>;
}

async function startHandOff(f: Fixture, oldToken: string | null, options: HandOffOptions = {}) {
  const prefix = options.passthrough ? '/studio' : '';
  const start = await f.app.request(`${prefix}/auth/legacy-handoff/start?returnTo=${encodeURIComponent(options.returnTo ?? '/studio/editor/p1?tab=2')}${options.attempt ? '&attempt=' + options.attempt : ''}`, {
    headers: { ...GATEWAY, ...NAV, ...(options.startCookie ? { cookie: options.startCookie } : {}) },
  });
  assert.equal(start.status, 302);
  const stateName = start.headers.getSetCookie().find(h => h.startsWith(LEGACY_HANDOFF_STATE_COOKIE))!.split('=')[0]!;
  const state = cookieValue(start, stateName)!;
  const pageUrl = new URL(start.headers.get('location')!);
  const page = await f.app.request(pageUrl.pathname + pageUrl.search, {
    headers: { ...NAV, ...(oldToken ? { cookie: `${SESSION_COOKIE_NAME}=${oldToken}` } : {}) },
  });
  let completeUrl: URL;
  let html = '';
  if (page.status === 302) {
    completeUrl = new URL(page.headers.get('location')!);
  } else {
    assert.equal(page.status, 200);
    html = await page.text();
    completeUrl = new URL(/var target = "([^"]+)"/.exec(html)![1]!);
  }
  const code = completeUrl.searchParams.get('code');
  return { prefix, stateName, start, state, pageUrl, page, html, code, completeUrl };
}

async function handOff(f: Fixture, oldToken: string | null, options: HandOffOptions = {}) {
  const { prefix, stateName, start, state, pageUrl, page, html, code, completeUrl } = await startHandOff(f, oldToken, options);
  if (code && options.alterCode) completeUrl.searchParams.set('code', options.alterCode(code));
  await options.beforeComplete?.();
  const stateValue = options.alterStateCookie ? options.alterStateCookie(state.value) : state.value;
  const cookies = [...(options.mergedCookies ?? []), ...(stateValue ? [`${stateName}=${encodeURIComponent(stateValue)}`] : [])];
  assert.equal(completeUrl.origin + completeUrl.pathname, options.passthrough ? SITE + prefix + '/auth/legacy-handoff/complete' : COMPLETE);
  const complete = await f.app.request(`${prefix}/auth/legacy-handoff/complete${completeUrl.search}`, {
    headers: { ...GATEWAY, ...NAV, ...(cookies.length ? { cookie: cookies.join('; ') } : {}) },
  });
  return { start, state, pageUrl, page, html, code, completeUrl, complete, session: cookieValue(complete, SESSION_COOKIE_NAME) };
}

async function signedIn(f: Fixture, token: string): Promise<string | null> {
  const resolved = await resolveBrowserSession(f.store, token, { authMode: 'oidc', cache: f.cache });
  return resolved?.auth.userId ?? null;
}

describe('legacy host hand-off', () => {
  it('signs the visitor in on the merged host with a new session that expires with the original one', async () => {
    const f = await fixture();
    const { userId, workspaceId } = await f.user();
    const original = await createBrowserSession(f.store, { userId, workspaceId, ttlSec: 3 * HOUR });
    const run = await handOff(f, original.token);

    // Start: state cookie scoped to the public hand-off path, fixed application-host target, nothing cached.
    assert.equal(run.pageUrl.origin, APP);
    assert.equal(run.pageUrl.pathname, '/auth/legacy-handoff');
    assert.equal(run.pageUrl.searchParams.get('returnTo'), '/studio/editor/p1?tab=2');
    assert.match(run.pageUrl.searchParams.get('sh')!, /^[a-f0-9]{64}$/);
    assert.match(run.state.header, /; Path=\/studio\/_api\/game\/auth\/legacy-handoff; Max-Age=120; HttpOnly; SameSite=Lax; Secure$/);
    assert.equal(run.start.headers.get('cache-control'), 'no-store');
    assert.equal(run.start.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(run.start.headers.get('x-merged-site-keep-location'), null);

    // Application-host page: a nonce CSP page (not a redirect) that cannot be framed and leaks no referrer.
    const csp = run.page.headers.get('content-security-policy')!;
    const nonce = /'nonce-([^']+)'/.exec(csp)![1]!;
    assert.match(csp, /default-src 'none'; script-src 'nonce-[^']+'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'/);
    assert.ok(run.html.includes(`<script nonce="${nonce}">`));
    assert.equal(run.page.headers.get('x-frame-options'), 'DENY');
    assert.equal(run.page.headers.get('cache-control'), 'no-store');
    assert.equal(run.page.headers.get('referrer-policy'), 'no-referrer');
    assert.match(run.code!, /^[A-Za-z0-9_-]{43}$/);

    // Complete: new token on the merged host's session path, no-store and no-referrer, back to returnTo.
    assert.equal(run.complete.status, 302);
    assert.equal(run.complete.headers.get('location'), '/studio/editor/p1?tab=2');
    assert.equal(run.complete.headers.get('cache-control'), 'no-store');
    assert.equal(run.complete.headers.get('referrer-policy'), 'no-referrer');
    assert.match(cookieValue(run.complete, LEGACY_HANDOFF_STATE_COOKIE)!.header, /Path=\/studio\/_api\/game\/auth\/legacy-handoff; Max-Age=0/);
    const issued = run.session!;
    assert.notEqual(issued.value, original.token);
    assert.match(issued.header, /; Path=\/studio; Max-Age=(\d+); HttpOnly; SameSite=Lax; Secure$/);
    const maxAge = Number(/Max-Age=(\d+)/.exec(issued.header)![1]);
    assert.ok(maxAge <= 3 * HOUR && maxAge >= 3 * HOUR - 5, `Max-Age ${maxAge} inherits the remaining lifetime`);
    const row = await f.store.findActiveSessionByTokenHash(sha256Hex(issued.value));
    assert.ok(row && row.expiresAt.getTime() <= original.expiresAt.getTime());
    assert.equal(sessionLineageRoot(row), original.sessionId);
    assert.equal(sessionLineageRoot((await f.store.findActiveSessionByTokenHash(original.tokenHash))!), original.sessionId);
    assert.equal(await signedIn(f, issued.value), userId);
    // The original session keeps working (application-host tabs keep saving).
    assert.equal(await signedIn(f, original.token), userId);
  });

  it('consumes a code once, within 60 seconds, only with the matching state cookie', async () => {
    const f = await fixture();
    const { userId, workspaceId } = await f.user();
    const original = await createBrowserSession(f.store, { userId, workspaceId });

    const first = await handOff(f, original.token);
    assert.ok(first.session);
    const replay = await f.app.request(`/auth/legacy-handoff/complete${first.completeUrl.search}`, {
      headers: { ...GATEWAY, ...NAV, cookie: `${LEGACY_HANDOFF_STATE_COOKIE}=${encodeURIComponent(first.state.value)}` },
    });
    assert.equal(replay.status, 302);
    assert.equal(cookieValue(replay, SESSION_COOKIE_NAME), null, 'a replayed code creates no session');

    const expired = await handOff(f, original.token, {
      beforeComplete: async () => {
        // The code record carries its own deadline; simulate the 60 seconds passing.
        const key = [...(f.cache as unknown as { store: Map<string, { value: string }> }).store.keys()].find(k => k.startsWith('om:auth:legacy-handoff:'))!;
        const record = JSON.parse((await f.cache.get(key))!);
        await f.cache.set(key, JSON.stringify({ ...record, expiresAt: Date.now() - 1 }), 60);
      },
    });
    assert.equal(expired.session, null, 'an expired code creates no session');

    const otherState = await handOff(f, original.token, {
      alterStateCookie: value => value.replace(/^[^.]+/, 'B'.repeat(43)),
    });
    assert.equal(otherState.session, null, 'a different state cookie creates no session');
    assert.equal(otherState.complete.headers.get('location'), '/studio/editor/p1?tab=2#', 'failures drop the carried fragment');

    const noState = await handOff(f, original.token, { alterStateCookie: () => null });
    assert.equal(noState.session, null, 'a code redeemed in another browser (no state cookie) creates no session');
    assert.equal(noState.complete.headers.get('location'), '/studio#');

    const otherReturn = await handOff(f, original.token, {
      alterStateCookie: value => legacyHandoffStateCookieValue(value.split('.')[0]!, '/studio/other'),
    });
    assert.equal(otherReturn.session, null, 'a code bound to another returnTo creates no session');

    const unused = await handOff(f, original.token, { alterCode: () => 'D'.repeat(43) });
    assert.ok(await f.cache.get(legacyHandoffCodeKey(sha256Hex(unused.code!))));
    const withError = await f.app.request(`/auth/legacy-handoff/complete?code=${unused.code}&error=no_session`, {
      headers: { ...GATEWAY, ...NAV, cookie: `${LEGACY_HANDOFF_STATE_COOKIE}=${encodeURIComponent(unused.state.value)}` },
    });
    assert.equal(cookieValue(withError, SESSION_COOKIE_NAME), null);
    assert.equal(await f.cache.get(legacyHandoffCodeKey(sha256Hex(unused.code!))), null, 'a code sent with error is still consumed');

    const forged = await handOff(f, original.token, { alterCode: () => 'C'.repeat(43) });
    assert.equal(forged.session, null);
    const pending = await f.cache.get(legacyHandoffCodeKey(sha256Hex(forged.code!)));
    assert.ok(pending, 'a guessed code redeems nothing; the issued one simply expires');
    assert.ok(JSON.parse(pending).expiresAt <= Date.now() + 60_000);
  });

  it('rejects frames, fetches and non-GET methods, and serves each route on its own host only', async () => {
    const f = await fixture();
    const sh = 'a'.repeat(64);
    for (const [path, headers] of [
      ['/auth/legacy-handoff/start', GATEWAY],
      [`/auth/legacy-handoff?sh=${sh}`, {}],
      ['/auth/legacy-handoff/complete?code=x', GATEWAY],
    ] as const) {
      const framed = await f.app.request(path, { headers: { ...headers, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' } });
      assert.equal(framed.status, 403, `${path} in a frame`);
      assert.match(framed.headers.get('content-security-policy')!, /frame-ancestors 'none'/);
      const fetched = await f.app.request(path, { headers: { ...headers, 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty' } });
      assert.equal(fetched.status, 403, `${path} fetched`);
      const posted = await f.app.request(path, { method: 'POST', headers: { ...headers, ...NAV, origin: SITE } });
      assert.equal(posted.status, 405, `${path} posted`);
      assert.equal(posted.headers.get('allow'), 'GET');
    }
    assert.equal((await f.app.request('/auth/legacy-handoff/start', { headers: NAV })).status, 404, 'start without the gateway');
    assert.equal((await f.app.request('/auth/legacy-handoff/complete?code=x', { headers: NAV })).status, 404, 'complete without the gateway');
    assert.equal((await f.app.request(`/auth/legacy-handoff?sh=${sh}`, { headers: { ...GATEWAY, ...NAV } })).status, 404, 'page through the merged host');
    assert.equal((await f.app.request('/auth/legacy-handoff?sh=nope', { headers: NAV })).status, 403, 'page without a state hash');
  });

  it('accepts only relative paths under /studio as returnTo, before and after redemption', async () => {
    const base = configuredMergedSiteBase(makeConfig())!;
    for (const ok of ['/studio', '/studio/', '/studio/editor/p1?tab=2&x=%20']) assert.equal(legacyHandoffReturnTo(ok, base), ok);
    for (const bad of [
      'https://evil.example.test/studio/x', '//evil.example.test/studio', '/\\evil.example.test', '/studio/../auth/logout',
      '/studio/%2e%2e/x', '/studio%2fx', '/studio/x#frag', '/other', '/studioX', '/studio/_api/game/auth/logout',
      '/studio/_api/site/motion-api/x', '/studio/x\n', 'studio/x', '', null,
    ]) {
      assert.equal(legacyHandoffReturnTo(bad, base), null, String(bad));
    }
    const f = await fixture();
    const { userId, workspaceId } = await f.user();
    const original = await createBrowserSession(f.store, { userId, workspaceId });
    const outside = await handOff(f, original.token, { returnTo: 'https://evil.example.test/studio' });
    assert.equal(outside.pageUrl.searchParams.get('returnTo'), '/studio');
    assert.equal(outside.complete.headers.get('location'), '/studio', 'a successful hand-off keeps the fragment');
    // The application-host page re-validates its own returnTo parameter.
    const tampered = await f.app.request(`/auth/legacy-handoff?sh=${'a'.repeat(64)}&returnTo=${encodeURIComponent('//evil.example.test')}`, {
      headers: { ...NAV, cookie: `${SESSION_COOKIE_NAME}=${original.token}` },
    });
    const record = JSON.parse((await f.cache.get(legacyHandoffCodeKey(sha256Hex(
      new URL(/var target = "([^"]+)"/.exec(await tampered.text())![1]!).searchParams.get('code')!,
    ))))!) as { returnTo: string };
    assert.equal(record.returnTo, '/studio');
  });

  it('keeps an existing merged-host session, whether it is the same person or another', async () => {
    const f = await fixture();
    const alice = await f.user('ba_usr_1');
    const bob = await f.user('ba_usr_2');
    const original = await createBrowserSession(f.store, { ...alice });
    const aliceMerged = await createBrowserSession(f.store, { ...alice });
    const bobMerged = await createBrowserSession(f.store, { ...bob });

    const same = await handOff(f, original.token, { mergedCookies: [`${SESSION_COOKIE_NAME}=${aliceMerged.token}`] });
    assert.equal(same.session, null);
    assert.equal(same.complete.headers.get('location'), '/studio/editor/p1?tab=2', 'the same person keeps the carried drafts');
    const other = await handOff(f, original.token, { mergedCookies: [`${SESSION_COOKIE_NAME}=${bobMerged.token}`] });
    assert.equal(other.session, null);
    assert.equal(other.complete.headers.get('location'), '/studio/editor/p1?tab=2#', "another person's page never inherits the fragment");
    assert.equal(await signedIn(f, bobMerged.token), bob.userId, 'the other person stays signed in on the merged host');
    assert.equal(sessionLineageRoot((await f.store.findActiveSessionByTokenHash(original.tokenHash))!), null, 'nothing linked');
  });

  it('ends in normal sign-in when the application host has no session or the account is inactive', async () => {
    const f = await fixture();
    const none = await handOff(f, null);
    assert.equal(none.page.status, 302);
    assert.equal(none.page.headers.get('location'), `${COMPLETE}?error=no_session`);
    assert.equal(none.complete.headers.get('location'), '/studio/editor/p1?tab=2#');
    assert.equal(none.session, null);

    const { userId, workspaceId } = await f.user();
    const revoked = await createBrowserSession(f.store, { userId, workspaceId });
    await revokeBrowserSession(f.store, { tokenHash: revoked.tokenHash }, f.cache);
    assert.equal((await handOff(f, revoked.token)).page.headers.get('location'), `${COMPLETE}?error=no_session`);

    const active = await createBrowserSession(f.store, { userId, workspaceId });
    f.amrStatus = 'banned';
    assert.equal((await handOff(f, active.token)).page.headers.get('location'), `${COMPLETE}?error=no_session`);

    // Banned between the page and the redemption: re-checked at completion without the identity cache.
    f.amrStatus = 'active';
    const late = await handOff(f, active.token, { beforeComplete: async () => { f.amrStatus = 'banned'; } });
    assert.equal(late.session, null);

    // Signed out on the application host between the page and the redemption.
    f.amrStatus = 'active';
    const signedOut = await handOff(f, active.token, {
      beforeComplete: async () => { await revokeBrowserSession(f.store, { tokenHash: active.tokenHash }, f.cache); },
    });
    assert.equal(signedOut.session, null);
  });

  it('carries the billing proof and sign-out id_token server-side so billing and sign-out need no new sign-in', async () => {
    const f = await fixture();
    const { userId, workspaceId } = await f.user();
    const original = await createBrowserSession(f.store, { userId, workspaceId, ttlSec: 5 * HOUR });
    const proofValue = proof(Date.now() + 2 * HOUR * 1000);
    await f.cache.set(oneTapSessionProofCacheKey(original.tokenHash), proofValue, 5 * HOUR);
    await f.cache.set(oidcIdTokenCacheKeyForHash(original.tokenHash), 'id-token-1', 5 * HOUR);
    await f.cache.set(oidcEndSessionOnLogoutCacheKeyForHash(original.tokenHash), '1', 5 * HOUR);
    await f.cache.set(amrPilotSessionCacheKey(original.tokenHash), '{"authUserId":"ba_usr_1"}', 5 * HOUR);

    const run = await handOff(f, original.token);
    const token = run.session!.value;
    const tokenHash = sha256Hex(token);
    assert.equal(await f.cache.get(oneTapSessionProofCacheKey(tokenHash)), proofValue);
    assert.equal(await f.cache.get(oidcIdTokenCacheKeyForHash(tokenHash)), 'id-token-1');
    assert.equal(run.html.includes(proofValue) || run.html.includes('id-token-1'), false, 'nothing reaches the browser');

    // Billing on the merged host: the AMR hand-off ticket is minted with the carried proof, no fresh sign-in.
    const billing = await f.app.request('/auth/upgrade-handoff?billing=plan', {
      headers: { ...GATEWAY, cookie: `${SESSION_COOKIE_NAME}=${token}` },
    });
    assert.equal(billing.status, 302);
    assert.equal(billing.headers.get('location'), `${AMR_API_URL}/api/auth/one-tap/handoff?ticket=ht_1`);
    assert.deepEqual(f.ticketProofs, [proofValue]);

    // Sign-out on the merged host: end-session with the carried id_token hint, and the original session ends too.
    const logout = await f.app.request('/auth/logout', {
      method: 'POST', headers: { ...GATEWAY, origin: SITE, cookie: `${SESSION_COOKIE_NAME}=${token}` },
    });
    assert.equal(logout.status, 200);
    assert.deepEqual(f.endSessionHints, ['id-token-1']);
    assert.equal(await signedIn(f, token), null);
    assert.equal(await signedIn(f, original.token), null, 'one sign-in: the application-host session ends with it');
    assert.equal(await f.cache.get(oneTapSessionProofCacheKey(original.tokenHash)), null);
    assert.deepEqual(new Set(f.stoppedPilotSessions), new Set([tokenHash, original.tokenHash]), 'Pilot turns of both sessions stop');
  });

  it('carries no proof when the original has none or it expired, and still signs in', async () => {
    const f = await fixture();
    const { userId, workspaceId } = await f.user();
    const original = await createBrowserSession(f.store, { userId, workspaceId });
    const run = await handOff(f, original.token);
    assert.ok(run.session);
    assert.equal(await f.cache.get(oneTapSessionProofCacheKey(sha256Hex(run.session.value))), null);
    const billing = await f.app.request('/auth/upgrade-handoff?billing=plan', {
      headers: { ...GATEWAY, cookie: `${SESSION_COOKIE_NAME}=${run.session.value}`, accept: 'application/json' },
    });
    assert.equal((await billing.json() as { code: string }).code, 'REAUTH_REQUIRED', 'same as any session without a proof');

    const cache = new InMemoryAuthCache();
    await cache.set(oneTapSessionProofCacheKey('old'), proof(Date.now() - 1000), 60);
    assert.deepEqual(await copySessionCapabilities(cache, 'old', 'new', HOUR), []);
    await cache.set(oneTapSessionProofCacheKey('old'), proof(Date.now() + 120_000), 60);
    await cache.set(oneTapSessionBindingCacheKey('old'), '{"bindingHash":"b"}', 60);
    assert.deepEqual(await copySessionCapabilities(cache, 'old', 'new', HOUR), ['session_proof', 'one_tap_binding']);
    assert.equal(sessionProofExpiresAtMs('not-a-proof'), null);
  });

  it('ends the whole lineage when either side signs out, switches accounts or is revoked in the database', async () => {
    const f = await fixture();
    const { userId, workspaceId } = await f.user();

    // Sign-out on the application host ends the merged-host session.
    const a = await createBrowserSession(f.store, { userId, workspaceId });
    const aMerged = (await handOff(f, a.token)).session!.value;
    const logout = await f.app.request('/auth/logout', { method: 'POST', headers: { origin: APP, cookie: `${SESSION_COOKIE_NAME}=${a.token}` } });
    assert.equal(logout.status, 200);
    assert.equal(await signedIn(f, aMerged), null);
    assert.ok(f.stoppedPilotSessions.includes(sha256Hex(aMerged)));

    // Account switch on the merged host ends the application-host session.
    const b = await createBrowserSession(f.store, { userId, workspaceId });
    const bMerged = (await handOff(f, b.token)).session!.value;
    await f.cache.set(sessionCacheKey(b.tokenHash), JSON.stringify({ id: 'stale' }), 60);
    await revokeBrowserSession(f.store, { rawToken: bMerged }, f.cache);
    assert.equal(await f.cache.get(sessionCacheKey(b.tokenHash)), null, 'the partner cache entry is evicted');
    assert.equal(await signedIn(f, b.token), null);

    // Revoked directly in the database: the partner notices at its next authoritative lookup.
    const c = await createBrowserSession(f.store, { userId, workspaceId });
    const cMerged = (await handOff(f, c.token)).session!.value;
    f.store.sessions.get(c.sessionId)!.revokedAt = new Date();
    await f.cache.del(sessionCacheKey(sha256Hex(cMerged)));
    assert.equal(await signedIn(f, cMerged), null);

    // Two hand-offs from one session share the lineage; natural expiry of a member does not end the others.
    const d = await createBrowserSession(f.store, { userId, workspaceId });
    const d1 = (await handOff(f, d.token)).session!.value;
    const d2 = (await handOff(f, d.token)).session!.value;
    f.store.sessions.get((await f.store.findActiveSessionByTokenHash(sha256Hex(d1)))!.id)!.expiresAt = new Date(Date.now() - 1);
    await f.cache.del(sessionCacheKey(d.tokenHash));
    assert.equal(await signedIn(f, d.token), userId);
    assert.deepEqual(new Set(await revokeSessionLineage(f.store, f.cache, { tokenHash: d.tokenHash })), new Set([sha256Hex(d1), sha256Hex(d2)]));
    assert.equal(await signedIn(f, d2), null);

    // A session outside any lineage revokes only itself.
    const lone = await createBrowserSession(f.store, { userId, workspaceId });
    const other = await createBrowserSession(f.store, { userId, workspaceId });
    assert.deepEqual(await revokeSessionLineage(f.store, f.cache, { tokenHash: lone.tokenHash }), []);
    assert.equal(await signedIn(f, other.token), userId);
  });

  it('caps a lineage at 16 active sessions', async () => {
    const f = await fixture();
    const { userId, workspaceId } = await f.user();
    const original = await createBrowserSession(f.store, { userId, workspaceId });
    for (let i = 1; i < MAX_SESSION_LINEAGE_MEMBERS; i += 1) assert.ok((await handOff(f, original.token)).session, `member ${i + 1}`);
    assert.equal((await handOff(f, original.token)).session, null);
    assert.equal(await f.store.sessionLineage.countActive(original.sessionId), MAX_SESSION_LINEAGE_MEMBERS);
  });

  it('enforces the cap when several joins race', async () => {
    const store = new InMemoryAuthStore();
    const { user, workspace } = await store.projectAmrUserAndWorkspace({
      oidcSub: 'ba_usr_race', appUserId: 'app_race', email: null, displayName: 'Race', avatarUrl: null,
      externalWorkspaceId: 'ws_race', workspaceName: 'Personal', role: 'owner',
    });
    const ids = { userId: user.id, workspaceId: workspace.id };
    const root = await createBrowserSession(store, ids);
    await store.sessionLineage.markRoot(root.sessionId);
    const joiners = await Promise.all(Array.from({ length: 5 }, () => createBrowserSession(store, ids)));
    const results = await Promise.all(joiners.map(s => store.sessionLineage.link(s.sessionId, root.sessionId, 3)));
    assert.equal(results.filter(Boolean).length, 2);
    assert.equal(await store.sessionLineage.countActive(root.sessionId), 3);
  });

  it('does not write the code to the access log', async () => {
    const f = await fixture();
    const { userId, workspaceId } = await f.user();
    const original = await createBrowserSession(f.store, { userId, workspaceId });
    const lines: string[] = [];
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; }) as typeof process.stdout.write;
    let code: string | null = null;
    try {
      code = (await handOff(f, original.token)).code;
    } finally {
      process.stdout.write = write;
    }
    assert.ok(code);
    assert.ok(lines.some(line => line.includes('Legacy sign-in hand-off finished')));
    assert.ok(!lines.join('').includes(code));
  });
});

interface HandoffLog {
  outcome?: string;
  reason?: string;
  issuedMinute?: number;
  elapsedMs?: number;
}

async function handoffLogs(run: () => Promise<void>): Promise<HandoffLog[]> {
  const lines: string[] = [];
  const write = process.stdout.write;
  process.stdout.write = ((chunk: string | Uint8Array) => { lines.push(String(chunk)); return true; }) as typeof write;
  try {
    await run();
  } finally {
    process.stdout.write = write;
  }
  return lines.filter(line => line.includes('"component":"legacy-handoff"')).map(line => {
    const { ts, level, component, msg, ...fields } = JSON.parse(line);
    assert.equal(new Date(ts).toISOString(), ts);
    assert.equal(level, 'info');
    assert.equal(component, 'legacy-handoff');
    assert.equal(msg, 'Legacy sign-in hand-off ' + (fields.reason ? 'found no session' :
      fields.outcome === 'issued' ? 'issued' : 'finished'));
    return fields;
  });
}

describe('legacy hand-off issuance metrics', () => {
  const issuedMinute = Math.floor(Date.now() / 60_000);
  const start = issuedMinute * 60_000 + 59_900;
  const issued = { outcome: 'issued', issuedMinute };

  it('counts one stored code before navigation and one real completion across minutes, with no private fields', async () => {
    let clock = start;
    const f = await fixture({ now: () => clock });
    const original = await createBrowserSession(f.store, await f.user());
    const logs = await handoffLogs(async () => {
      const result = await handOff(f, original.token, { beforeComplete: async () => { clock += 59_999; } });
      assert.ok(result.session);
      assert.equal(await signedIn(f, result.session.value), (await f.user()).userId);
      const replay = await f.app.request('/auth/legacy-handoff/complete' + result.completeUrl.search, {
        headers: { ...GATEWAY, ...NAV, cookie: result.state.header.split(';')[0]! },
      });
      assert.equal(cookieValue(replay, SESSION_COOKIE_NAME), null);
    });
    assert.deepEqual(logs, [issued, { outcome: 'signed_in', issuedMinute, elapsedMs: 59_999 }, { outcome: 'invalid_code' }]);
  });

  it('counts a missing return as a failure and excludes immature minutes from a 20-code sample', async () => {
    let clock = start;
    const f = await fixture({ now: () => clock });
    const original = await createBrowserSession(f.store, await f.user());
    const merged = await createBrowserSession(f.store, await f.user());
    const mergedCookies = [SESSION_COOKIE_NAME + '=' + merged.token];
    const logs = await handoffLogs(async () => {
      for (let i = 0; i < 19; i++) await handOff(f, original.token, { mergedCookies });
      assert.ok((await startHandOff(f, original.token)).code);
      clock += 60_000;
      await handOff(f, original.token, { mergedCookies });
    });
    const rate = (at: number) => {
      const mature = logs.filter(row => row.issuedMinute !== undefined && (row.issuedMinute + 1) * 60_000 + 60_000 <= at);
      const total = mature.filter(row => row.outcome === 'issued').length;
      const successes = mature.filter(row => (row.outcome === 'signed_in' || row.outcome === 'already_signed_in')
        && row.elapsedMs !== undefined && row.elapsedMs >= 0 && row.elapsedMs < 60_000);
      return total >= 20 ? successes.length / total : null;
    };
    assert.equal(rate(clock), null);
    assert.equal(rate(clock + 100), 19 / 20);
    assert.equal(rate(clock + 60_100), 20 / 21);
  });

  it('separates matching, mismatched and guest accounts on the passthrough redirect', async () => {
    const f = await fixture({ mountLikeApi: true, now: () => start, config: makeConfig({
      APP_MERGED_SITE_PASSTHROUGH: 'true', APP_MERGED_SITE_GATEWAY_HOST: 'gateway.example.test',
    }) });
    const original = await createBrowserSession(f.store, await f.user());
    const same = await createBrowserSession(f.store, await f.user());
    const other = await createBrowserSession(f.store, await f.user('another'));
    const options = (token: string) => {
      const cookie = SESSION_COOKIE_NAME + '=' + token;
      return { passthrough: true, startCookie: cookie, mergedCookies: [cookie] };
    };
    const logs = await handoffLogs(async () => {
      await handOff(f, original.token, options(same.token));
      await handOff(f, original.token, options(other.token));
      await handOff(f, null, options(same.token));
    });
    assert.deepEqual(logs, [
      issued, { outcome: 'already_signed_in', issuedMinute, elapsedMs: 0 },
      issued, { outcome: 'account_mismatch', issuedMinute, elapsedMs: 0 },
      { reason: 'no_session' }, { outcome: 'no_session_already_signed_in' },
    ]);
  });

  it('rejects an expired code and reports the actual finish time if validation runs past expiry', async () => {
    let clock = start;
    const f = await fixture({ now: () => clock });
    const original = await createBrowserSession(f.store, await f.user());
    const logs = await handoffLogs(async () => {
      const expired = await handOff(f, original.token, { beforeComplete: async () => { clock += 60_000; } });
      assert.equal(expired.session, null);
      clock = start;
      const create = f.store.createSession.bind(f.store);
      f.store.createSession = async row => {
        clock += 60_001;
        return create(row);
      };
      assert.ok((await handOff(f, original.token)).session);
    });
    assert.deepEqual(logs, [
      issued, { outcome: 'invalid_code', issuedMinute, elapsedMs: 60_000 },
      issued, { outcome: 'signed_in', issuedMinute, elapsedMs: 60_001 },
    ]);
  });

  it('does not count failed or expired writes, or leak cache errors', async () => {
    let clock = start;
    const f = await fixture({ now: () => clock });
    const original = await createBrowserSession(f.store, await f.user());
    const set = f.cache.set.bind(f.cache);
    let fail = true;
    f.cache.set = async (key, value, ttl) => {
      if (key.startsWith('om:auth:legacy-handoff:')) {
        if (fail) throw new Error('private cache details');
        clock += 60_000;
      }
      await set(key, value, ttl);
    };
    const logs = await handoffLogs(async () => {
      assert.equal((await handOff(f, original.token)).code, null);
      fail = false;
      assert.equal((await handOff(f, original.token)).code, null);
    });
    assert.deepEqual(logs, [
      { reason: 'code_store_failed' }, { outcome: 'no_session' },
      { reason: 'code_expired' }, { outcome: 'no_session' },
    ]);
  });

  it('keeps the issuance but adds no success when atomic redemption fails', async () => {
    const cache = new InMemoryAuthCache();
    cache.getdel = async () => { throw new Error('private cache details'); };
    const f = await fixture({ cache, now: () => start });
    const original = await createBrowserSession(f.store, await f.user());
    const logs = await handoffLogs(async () => {
      assert.equal((await handOff(f, original.token)).session, null);
    });
    assert.deepEqual(logs, [issued, { outcome: 'invalid_code' }]);
  });

  it('redeems a pre-metrics record without attributing it to a measured minute', async () => {
    const f = await fixture();
    const original = await createBrowserSession(f.store, await f.user());
    const pending = await startHandOff(f, original.token);
    const key = legacyHandoffCodeKey(sha256Hex(pending.code!));
    const record = JSON.parse((await f.cache.get(key))!);
    delete record.issuedAt;
    await f.cache.set(key, JSON.stringify(record), 60);
    const logs = await handoffLogs(async () => {
      const result = await f.app.request('/auth/legacy-handoff/complete' + pending.completeUrl.search, {
        headers: { ...GATEWAY, ...NAV, cookie: pending.state.header.split(';')[0]! },
      });
      assert.ok(cookieValue(result, SESSION_COOKIE_NAME));
      assert.equal(await f.cache.get(key), null);
    });
    assert.deepEqual(logs, [{ outcome: 'signed_in' }]);
  });
});

describe('sign-out hook for Pilot turns', () => {
  it('stops the session itself, then its lineage only when given a lineage store, and nothing without a bridge', async () => {
    const store = new InMemoryAuthStore();
    const { user, workspace } = await store.projectAmrUserAndWorkspace({
      oidcSub: 'ba_usr_hook', appUserId: 'app_hook', email: null, displayName: 'Hook', avatarUrl: null,
      externalWorkspaceId: 'ws_hook', workspaceName: 'Personal', role: 'owner',
    });
    const root = await createBrowserSession(store, { userId: user.id, workspaceId: workspace.id });
    const child = await createBrowserSession(store, { userId: user.id, workspaceId: workspace.id });
    await store.sessionLineage.link(child.sessionId, (await store.sessionLineage.markRoot(root.sessionId))!, 16);
    const stopped: string[] = [];
    const bridge = () => Promise.resolve({ stopPilotSession: async (key: string) => { stopped.push(key); } });
    await stopPilotSessionsOnLogout(bridge)(child.tokenHash);
    assert.deepEqual(stopped, [child.tokenHash], 'merged site off: only the signed-out session, as before');
    stopped.length = 0;
    await stopPilotSessionsOnLogout(bridge, store)(child.tokenHash);
    assert.deepEqual(stopped, [child.tokenHash, root.tokenHash]);
    stopped.length = 0;
    await stopPilotSessionsOnLogout(() => null, store)(child.tokenHash);
    await stopPilotSessionsOnLogout(() => Promise.resolve(null), store)(child.tokenHash);
    assert.equal(stopped.length, 0);
    // The signed-out session's own stop failing still stops the linked sessions, then reports the failure.
    const failingOwn = () => Promise.resolve({ stopPilotSession: async (key: string) => {
      stopped.push(key);
      if (key === child.tokenHash) throw new Error('bridge down');
    } });
    await assert.rejects(stopPilotSessionsOnLogout(failingOwn, store)(child.tokenHash), /bridge down/);
    assert.deepEqual(stopped, [child.tokenHash, root.tokenHash]);
    stopped.length = 0;
    // One failing stop does not skip the others.
    const third = await createBrowserSession(store, { userId: user.id, workspaceId: workspace.id });
    await store.sessionLineage.link(third.sessionId, root.sessionId, 16);
    const partners = await stopLineagePilotSessions(store, root.tokenHash, async key => {
      stopped.push(key);
      if (key === child.tokenHash) throw new Error('bridge down');
    });
    assert.deepEqual(new Set(partners), new Set([child.tokenHash, third.tokenHash]));
    assert.equal(stopped.length, 2);
  });
});

/**
 * Stand-in with the contract of B's `DRAFT_CARRY_COLLECTOR_SOURCE` (`shared/draft-carry.ts`, #1241):
 * `(win, { products }) => { value }`, the value being base64url of `{ v: 1, drafts, products? }`.
 */
const CONTRACT_COLLECTOR_SOURCE = `function collectOgCarry(win, options) {
  var drafts = {};
  var scope = win.localStorage.getItem('om:swr:v1:private-scope');
  if (scope) drafts['om:swr:v1:private-scope'] = scope;
  var home = win.localStorage.getItem('motion.home.draft.v1');
  if (home) drafts['motion.home.draft.v1'] = home;
  var payload = { v: 1, drafts: drafts };
  if (options.products.length) payload.products = options.products;
  if (!home && !options.products.length) return { value: '' };
  var bytes = new TextEncoder().encode(JSON.stringify(payload));
  var binary = '';
  for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return { value: btoa(binary).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '') };
}`;

function runPage(html: string, storage: Record<string, string>): string {
  const script = /<script nonce="[^"]+">([\s\S]*)<\/script>/.exec(html)![1]!;
  const store = { getItem: (key: string) => storage[key] ?? null };
  let navigated = '';
  new Function('window', script)({ localStorage: store, sessionStorage: store, location: { replace: (url: string) => { navigated = url; } } });
  return navigated;
}

describe('legacy host hand-off page hooks', () => {
  it('transfers only the session without reading browser storage in passthrough mode', async () => {
    const f = await fixture({ mountLikeApi: true, config: makeConfig({ APP_MERGED_SITE_PASSTHROUGH: 'true', APP_MERGED_SITE_GATEWAY_HOST: 'gateway.example.test' }) });
    const original = await createBrowserSession(f.store, await f.user());
    const result = await handOff(f, original.token, { passthrough: true });
    assert.equal(result.page.status, 302);
    assert.equal(await result.page.text(), '');
    assert.ok(result.session);
    assert.equal(result.complete.headers.get('location'), '/studio/editor/p1?tab=2#');
  });

  it('carries the drafts when mounted like the API entrypoint', async () => {
    const f = await fixture({ mountLikeApi: true });
    const { userId, workspaceId } = await f.user();
    const original = await createBrowserSession(f.store, { userId, workspaceId });
    const { html } = await handOff(f, original.token);
    const navigated = new URL(runPage(html, { 'motion.home.draft.v1': 'carried home draft' }));
    assert.equal(navigated.pathname, '/studio/_api/game/auth/legacy-handoff/complete');
    const payload = decodeDraftCarry(navigated.hash.slice('#og_carry='.length));
    assert.equal(payload?.drafts['motion.home.draft.v1'], 'carried home draft');
  });

  it('inlines the draft collector source and the product reader and appends their fragment', async () => {
    const response = renderLegacyHandoffPage(`${COMPLETE}?code=abc`, {
      carryCollectorSource: CONTRACT_COLLECTOR_SOURCE,
      collectProducts: function collect(local: Storage) { return JSON.parse(local.getItem('products') || '[]'); },
    });
    const navigated = runPage(await response.text(), {
      'motion.home.draft.v1': '你好 draft', 'om:swr:v1:private-scope': 'u1:w1', products: '[{"id":"p1"}]',
    });
    assert.ok(navigated.startsWith(`${COMPLETE}?code=abc#og_carry=`));
    const carried = JSON.parse(Buffer.from(new URL(navigated).hash.slice('#og_carry='.length), 'base64url').toString('utf8'));
    assert.deepEqual(carried, {
      v: 1, drafts: { 'om:swr:v1:private-scope': 'u1:w1', 'motion.home.draft.v1': '你好 draft' }, products: [{ id: 'p1' }],
    });
  });

  it('carries real drafts with the draft collector the application wires in', async () => {
    const response = renderLegacyHandoffPage(`${COMPLETE}?code=abc`, {
      carryCollectorSource: DRAFT_CARRY_COLLECTOR_SOURCE,
      collectProducts: function collect() { return [{ id: 'p1' }]; },
    });
    const navigated = runPage(await response.text(), {
      'motion.home.draft.v1': '你好 draft',
      'om:swr:v1:private-scope': 'u1:w1',
      'om:sa-guest-send-draft': JSON.stringify({ text: 'game idea', savedAt: 1, preview: 'data:image/png;base64,AAAA' }),
    });
    assert.ok(navigated.startsWith(`${COMPLETE}?code=abc#og_carry=`));
    const payload = decodeDraftCarry(new URL(navigated).hash.slice('#og_carry='.length));
    assert.ok(payload, 'the merged host accepts the fragment the page appends');
    assert.equal(payload.drafts['motion.home.draft.v1'], '你好 draft');
    assert.equal(payload.drafts['om:swr:v1:private-scope'], 'u1:w1');
    assert.deepEqual(JSON.parse(payload.drafts['om:sa-guest-send-draft']!), { text: 'game idea', savedAt: 1 });
    assert.deepEqual(payload.products, [{ id: 'p1' }]);
  });

  it('still navigates without a fragment when a hook throws or returns something unusable', async () => {
    for (const carryCollectorSource of [
      'function collect() { throw new Error("storage blocked"); }',
      'function collect() { return { value: "not base64url!" }; }',
      `function collect() { return { value: "${'a'.repeat(LEGACY_HANDOFF_CARRY_MAX_CHARS + 1)}" }; }`,
      'function collect() { return null; }',
    ]) {
      const response = renderLegacyHandoffPage(`${COMPLETE}?code=abc`, {
        carryCollectorSource,
        collectProducts: function collect() { throw new Error('blocked'); },
      });
      assert.equal(runPage(await response.text(), {}), `${COMPLETE}?code=abc`, carryCollectorSource.slice(0, 40));
    }
  });

  it('carries browser products with their owner even without drafts', async () => {
    const f = await fixture();
    const { userId, workspaceId } = await f.user();
    const original = await createBrowserSession(f.store, { userId, workspaceId });
    const { html } = await handOff(f, original.token);
    const product = { id: 'mug', name: 'Mug', images: [] };
    const scope = `${userId}:${workspaceId}`;
    const navigated = new URL(runPage(html, {
      'om:swr:v1:private-scope': scope,
      'openmotion.studio.products.v1': JSON.stringify([product]),
    }));
    const payload = decodeDraftCarry(navigated.hash.slice('#og_carry='.length));
    assert.deepEqual(payload?.products, [product]);
    assert.equal(payload?.drafts['om:swr:v1:private-scope'], scope);
    const stale = new URL(runPage(html, {
      'om:swr:v1:private-scope': `${userId}:another-workspace`,
      'openmotion.studio.products.v1': JSON.stringify([product]),
    }));
    assert.equal(stale.hash, '');
  });
});

describe('legacy host hand-off switched off', () => {
  let runtimeRoot = '';
  before(async () => { runtimeRoot = await createMergedSiteTestRuntime(); });
  after(() => rm(runtimeRoot, { recursive: true, force: true }));

  it('registers nothing: the hand-off paths answer exactly as on the base commit', async () => {
    const expected = JSON.parse(await readFile(new URL('./fixtures/merged-site/legacy-handoff-default-off.snapshot.json', import.meta.url), 'utf8')) as Record<string, unknown>;
    const app = createMergedSiteTestApp(runtimeRoot);
    const cookie = `${SESSION_COOKIE_NAME}=${'x'.repeat(43)}`;
    const requests = [
      { name: 'legacy hand-off start', path: '/auth/legacy-handoff/start?returnTo=%2Fstudio%2Fagent', headers: NAV },
      { name: 'legacy hand-off page', path: `/auth/legacy-handoff?sh=${'a'.repeat(64)}&returnTo=%2Fstudio%2Fagent`, headers: { ...NAV, cookie } },
      { name: 'legacy hand-off complete', path: `/auth/legacy-handoff/complete?code=${'b'.repeat(43)}`, headers: { ...NAV, cookie: 'om_legacy_handoff=x' } },
      { name: 'legacy hand-off complete without a session', path: '/auth/legacy-handoff/complete?error=no_session', headers: NAV },
    ];
    const actual: Record<string, unknown> = {};
    for (const request of requests) {
      for (const [variant, extra] of Object.entries(OLD_HOST_HEADER_VARIANTS)) {
        actual[`${request.name} (${variant})`] = await captureResponse(app, request, extra);
      }
    }
    assert.deepEqual(actual, expected);
  });

  it('creates no routes without the merged origin or an atomic cache', () => {
    const store = new InMemoryAuthStore();
    assert.equal(createLegacyHostHandoffRoutes({ config: makeConfig({ APP_MERGED_SITE_ORIGIN: undefined }), store, cache: new InMemoryAuthCache() }), null);
    const noGetdel = { get: async () => null, set: async () => {}, del: async () => {} };
    assert.equal(createLegacyHostHandoffRoutes({ config: makeConfig(), store, cache: noGetdel }), null);
  });
});

for (const fromLegacy of [true, false]) {
  it('revokes both linked sessions after a checked logout from ' + (fromLegacy ? 'legacy' : 'merged') + ' Studio', async () => {
    const host = 'gateway.example.test';
    const f = await fixture({ config: makeConfig({
      APP_MERGED_SITE_PASSTHROUGH: 'true', APP_MERGED_SITE_GATEWAY_HOST: host,
    }) });
    const user = await f.user();
    const legacy = await createBrowserSession(f.store, user);
    const merged = (await handOff(f, legacy.token, { passthrough: true })).session!.value;
    assert.equal(await signedIn(f, legacy.token), user.userId);
    assert.equal(await signedIn(f, merged), user.userId);
    const response = await f.app.request(fromLegacy ? '/auth/logout' : '/studio/auth/logout', {
      method: 'POST', headers: {
        ...(fromLegacy ? { origin: APP, host: new URL(APP).host } : { ...GATEWAY, origin: SITE, host }),
        cookie: SESSION_COOKIE_NAME + '=' + (fromLegacy ? legacy.token : merged),
        'x-expected-app-user-id': 'usr_app_1',
      },
    });
    assert.equal(response.status, 200);
    assert.equal(await signedIn(f, legacy.token), null);
    assert.equal(await signedIn(f, merged), null);
  });
}

describe('console logout account binding', () => {
  const gateway = 'gateway.example.test';
  registerConsoleLogoutCases(
    () => fixture({ config: makeConfig({
      APP_MERGED_SITE_PASSTHROUGH: 'true', APP_MERGED_SITE_GATEWAY_HOST: gateway,
    }) }),
    signedIn,
    { ...GATEWAY, host: gateway, origin: SITE },
  );

  for (const prefix of ['', '/studio']) {
    it('checks the expected account before any logout side effects at ' + prefix + '/auth/logout', async () => {
      const gateway = 'gateway.example.test';
      const f = await fixture({ config: makeConfig({
        APP_MERGED_SITE_PASSTHROUGH: 'true', APP_MERGED_SITE_GATEWAY_HOST: gateway,
      }) });
      const user = await f.user('account+two');
      const session = await createBrowserSession(f.store, user);
      const expected = encodeURIComponent('app_account+two');
      const logout = (id?: string, token = session.token) => f.app.request(prefix + '/auth/logout', {
        method: 'POST',
        headers: {
          ...(prefix ? { ...GATEWAY, host: gateway, origin: SITE } : { host: new URL(APP).host, origin: APP }),
          cookie: token ? SESSION_COOKIE_NAME + '=' + token : '',
          ...(id === undefined ? {} : { 'X-Expected-App-User-Id': id }),
        },
      });
      for (const wrong of ['usr_app_1', user.userId, '', '%ZZ', expected + ', ' + expected]) {
        const response = await logout(wrong);
        assert.equal(response.status, 409);
        assert.equal(response.headers.has('set-cookie'), false);
        assert.deepEqual(await response.json(), { ok: false, code: 'ACCOUNT_MISMATCH' });
        assert.equal(await signedIn(f, session.token), user.userId);
        assert.deepEqual(f.stoppedPilotSessions, []);
      }
      const guest = await logout(expected, '');
      assert.deepEqual([guest.status, await guest.json()], [200, { ok: true, status: 'no_session' }]);
      assert.equal(guest.headers.has('set-cookie'), false);
      const matched = await logout(expected);
      assert.equal(matched.status, 200);
      assert.deepEqual(await matched.json(), { ok: true });
      assert.ok(cookieValue(matched, SESSION_COOKIE_NAME));
      assert.equal(await signedIn(f, session.token), null);
      const legacy = await createBrowserSession(f.store, user);
      const unbound = await logout(undefined, legacy.token);
      assert.equal(unbound.status, 200);
      assert.deepEqual(await unbound.json(), { ok: true });
      assert.equal(await signedIn(f, legacy.token), null);
    });
  }
});

it('binds the application-host hop, code, session cookie and logout to each initiating origin', async () => {
  const origins = [SITE, 'https://second.example.test'];
  const gateway = 'gateway.example.test';
  const f = await fixture({ mountLikeApi: true, config: makeConfig({
    APP_MERGED_SITE_ORIGIN: origins.join(', '), APP_MERGED_SITE_PASSTHROUGH: 'true', APP_MERGED_SITE_GATEWAY_HOST: gateway,
  }) });
  const user = await f.user();
  for (const origin of origins) {
    const other = origins.find(value => value !== origin)!;
    const headers = { ...NAV, host: gateway, [MERGED_SITE_ORIGIN_HEADER]: origin };
    const original = await createBrowserSession(f.store, user);
    const start = await f.app.request('/studio/auth/legacy-handoff/start?returnTo=%2Fstudio%2Fmotion', { headers });
    const stateName = start.headers.getSetCookie().find(h => h.startsWith(LEGACY_HANDOFF_STATE_COOKIE))!.split('=')[0]!;
    const state = cookieValue(start, stateName)!;
    assert.match(state.header, /Path=\/studio\/auth\/legacy-handoff/);
    assert.doesNotMatch(state.header, /domain=/i);
    const old = new URL(start.headers.get('location')!);
    assert.equal(old.origin, APP);
    const page = await f.app.request(old.href, {
      headers: { ...NAV, cookie: SESSION_COOKIE_NAME + '=' + original.token },
    });
    const target = new URL(page.headers.get('location')!);
    assert.equal(target.origin, origin);
    assert.equal(target.pathname, '/studio/auth/legacy-handoff/complete');
    assert.ok(target.searchParams.get('code'));
    const complete = (site: string) => f.app.request(target.pathname + target.search, {
      headers: { ...headers, [MERGED_SITE_ORIGIN_HEADER]: site,
        cookie: stateName + '=' + encodeURIComponent(state.value) },
    });
    // Even copying the state cookie and code together cannot redeem them at the other host.
    assert.equal(cookieValue(await complete(other), SESSION_COOKIE_NAME), null);
    const done = await complete(origin);
    assert.equal(done.headers.get('location'), '/studio/motion#');
    const session = cookieValue(done, SESSION_COOKIE_NAME)!;
    assert.doesNotMatch(session.header, /domain=/i);
    assert.match(session.header, /Path=\/studio;/);
    assert.equal(await signedIn(f, session.value), user.userId);
    const logout = (from: string) => f.app.request('/studio/auth/logout', {
      method: 'POST', headers: { ...headers, origin: from, cookie: SESSION_COOKIE_NAME + '=' + session.value,
        'x-expected-app-user-id': 'usr_app_1' },
    });
    for (const from of [other, APP]) {
      const rejected = await logout(from);
      assert.equal(rejected.status, 403);
      assert.equal(rejected.headers.has('set-cookie'), false);
      assert.equal(await signedIn(f, session.value), user.userId);
    }
    const response = await logout(origin);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(await signedIn(f, session.value), null);
  }
});


async function offlineOidc(config: AppConfig, f: Fixture) {
  const cfg = oidcConfigFromAppConfig(config);
  const keys = await generateKeyPair('RS256');
  return new OidcService({
    ...cfg,
    discovery: {
      issuer: cfg.issuer,
      authorization_endpoint: cfg.issuer + '/authorize',
      token_endpoint: cfg.issuer + '/token',
    },
    jwks: async () => keys.publicKey,
    fetcher: async () => {
      if (f.offline) throw new TypeError('Simulated network interruption');
      const token = await new SignJWT({ sub: 'ba_usr_1', nonce: f.nonce, email: 'ba_usr_1@example.test' })
        .setProtectedHeader({ alg: 'RS256' }).setIssuer(cfg.issuer).setAudience(cfg.clientId)
        .setIssuedAt().setExpirationTime('1h').sign(keys.privateKey);
      return Response.json({ id_token: token });
    },
  }, f.cache);
}

describe('L17 passthrough top-level silent sign-in', () => {
  const fresh = () => fixture({ mountLikeApi: true, config: makeConfig({
    APP_MERGED_SITE_PASSTHROUGH: 'true', APP_MERGED_SITE_GATEWAY_HOST: 'gateway.example.test',
  }) });
  const returnTo = '/studio/motion?templates=1';
  const attempt = 'a'.repeat(32);
  async function begin(f: Fixture, target = returnTo) {
    const result = await handOff(f, null, { passthrough: true, returnTo: target, attempt });
    assert.equal(result.completeUrl.searchParams.get('error'), 'no_session');
    const authorize = new URL(result.complete.headers.get('location')!, SITE);
    assert.equal(authorize.pathname, '/oauth/authorize');
    assert.equal(authorize.searchParams.get('prompt'), 'none');
    assert.equal(authorize.searchParams.get('redirect_uri'), SITE + '/studio/auth/callback');
    f.nonce = authorize.searchParams.get('nonce')!;
    const tx = result.complete.headers.getSetCookie().find(h => h.startsWith('om_oidc_silent_'))!;
    assert.match(tx, /Path=\/studio\/auth;/);
    const callback = (query: string, extra = '', origin = SITE) => {
      const path = origin === APP ? '/auth/callback' : '/studio/auth/callback';
      return f.app.request(path + '?state=' + authorize.searchParams.get('state') + '&' + query, {
        headers: { ...(origin === APP ? {} : { ...GATEWAY, [MERGED_SITE_ORIGIN_HEADER]: origin }), ...NAV, cookie: tx.split(';')[0] + extra },
      });
    };
    return { result, callback, cookie: tx.split(';')[0]! };
  }

  it('returns to the original query and creates only one session for concurrent callbacks', async () => {
    const f = await fresh();
    const { callback } = await begin(f);
    const responses = await Promise.all([callback('code=test'), callback('code=test')]);
    const issued = responses.filter(r => cookieValue(r, 'om_sso_session'));
    assert.equal(issued.length, 1);
    for (const response of responses) assert.equal(cookieValue(response, 'om_handoff_failed_' + attempt), null);
    assert.equal(issued[0]!.headers.get('location'), returnTo);
    assert.equal(await signedIn(f, cookieValue(issued[0]!, 'om_sso_session')!.value), (await f.user()).userId);
  });

  it('returns login_required to the guest page and consumes the guest proof once', async () => {
    const f = await fresh();
    const { result, callback, cookie } = await begin(f);
    const replay = await f.app.request(result.completeUrl.pathname + result.completeUrl.search, {
      headers: { ...GATEWAY, ...NAV, cookie: result.state.header.split(';')[0]! },
    });
    assert.equal(replay.headers.get('location'), returnTo + '#');
    const otherTab = await handOff(f, null, { passthrough: true, returnTo, mergedCookies: [cookie] });
    assert.equal(otherTab.complete.headers.get('location'), returnTo + '#');
    const guest = await callback('error=login_required');
    assert.equal(guest.status, 302);
    assert.equal(guest.headers.get('location'), returnTo);
    assert.match(cookieValue(guest, 'om_handoff_failed_' + attempt)!.header, /Path=\/studio; Max-Age=120; SameSite=Lax; Secure/);
    assert.equal(cookieValue(guest, 'om_sso_session'), null);
    assert.equal(cookieValue(await callback('code=test'), 'om_sso_session'), null);
  });

  for (const fault of ['session write', 'network interruption', 'temporarily_unavailable']) {
    it(`allows a successful retry after a transient ${fault}`, async () => {
      const f = await fresh();
      const first = await begin(f);
      const create = f.store.createSession.bind(f.store);
      let writes = 0;
      if (fault === 'session write') {
        f.store.createSession = async () => {
          writes++;
          throw new Error('Simulated session write failure');
        };
      }
      f.offline = fault === 'network interruption';
      const failed = await first.callback(fault === 'temporarily_unavailable' ? 'error=temporarily_unavailable' : 'code=test');
      assert.equal(writes, fault === 'session write' ? 1 : 0);
      assert.equal(failed.headers.get('location'), returnTo);
      assert.equal(cookieValue(failed, 'om_sso_session'), null);
      assert.equal(cookieValue(failed, 'om_handoff_failed_' + attempt), null);
      f.store.createSession = create;
      f.offline = false;
      const retry = await begin(f);
      const success = await retry.callback('code=test');
      assert.equal(success.headers.get('location'), returnTo);
      assert.equal(await signedIn(f, cookieValue(success, 'om_sso_session')!.value), (await f.user()).userId);
    });
  }

  async function sharedBrowser(dual: boolean) {
    const f = await fixture({ mountLikeApi: true, config: makeConfig({
      APP_MERGED_SITE_ORIGIN: dual ? SITE + ', https://second.example.test' : SITE,
      APP_MERGED_SITE_PASSTHROUGH: 'true', APP_MERGED_SITE_GATEWAY_HOST: 'gateway.example.test',
    }) });
    const jar = new Map<string, string>();
    const request = async (path: string, beforeCookieWrite = false) => {
      const url = new URL(path, SITE);
      const cookie = [...jar].filter(([key]) => !beforeCookieWrite || !key.startsWith('om_oidc_silent_'))
        .map(([key, value]) => key + '=' + value).join('; ');
      const response = await f.app.request(url.pathname + url.search, {
        headers: url.origin === SITE ? { ...GATEWAY, ...NAV, cookie } : NAV,
      });
      assert.equal(response.status, 302);
      return () => {
        for (const header of response.headers.getSetCookie()) {
          const [key, value] = header.split(';')[0]!.split('=');
          if (value) jar.set(key!, value);
          else jar.delete(key!);
        }
        return new URL(response.headers.get('location')!, url);
      };
    };
    const step = async (path: string, beforeCookieWrite = false) => (await request(path, beforeCookieWrite))();
    const start = async (page: string, id: string) => {
      const params = new URLSearchParams({ returnTo: page, attempt: id });
      return step((await step('/studio/auth/legacy-handoff/start?' + params)).href);
    };
    return { start, step, jar, request, f };
  }

  it('ODSM-064 leaves no partial session after an interrupted legacy hop and signs in once on re-entry', async t => {
    const { f, step, jar } = await sharedBrowser(false);
    const account = await f.user();
    const original = await createBrowserSession(f.store, account);
    const created = t.mock.method(f.store, 'createSession');
    const issueTicket = async (id: string) => {
      const params = new URLSearchParams({ returnTo, attempt: id });
      const old = await step('/studio/auth/legacy-handoff/start?' + params);
      assert.equal(old.origin + old.pathname, APP + '/auth/legacy-handoff');
      const page = await f.app.request(old.pathname + old.search, {
        headers: { ...NAV, cookie: SESSION_COOKIE_NAME + '=' + original.token },
      });
      assert.equal(page.status, 302);
      assert.equal(await page.text(), '');
      const next = new URL(page.headers.get('location')!);
      assert.equal(next.origin + next.pathname, SITE + '/studio/auth/legacy-handoff/complete');
      assert.ok(next.searchParams.get('code'));
      assert.ok(next.href.endsWith('#'));
      return next;
    };

    // Close the tab after the old host issues the ticket, before requesting complete.
    const abandoned = await issueTicket(attempt);
    const probe = await f.app.request('/studio/auth/session', {
      headers: { ...GATEWAY, cookie: [...jar].map(([key, value]) => key + '=' + value).join('; ') },
    });
    assert.equal(probe.status, 200);
    assert.equal((await probe.json()).authenticated, false);
    assert.equal(created.mock.callCount(), 0);

    const retry = await issueTicket('b'.repeat(32));
    assert.ok(retry.searchParams.get('code') !== abandoned.searchParams.get('code'));
    assert.notEqual(retry.searchParams.get('sh'), abandoned.searchParams.get('sh'));
    assert.equal((await step(retry.href)).href, SITE + returnTo + '#');
    const token = jar.get(SESSION_COOKIE_NAME)!;
    const session = await f.store.findActiveSessionByTokenHash(sha256Hex(token));
    assert.equal(session?.userId, account.userId);
    assert.equal(session?.workspaceId, account.workspaceId);
    assert.equal(await signedIn(f, original.token), account.userId);
    assert.equal(created.mock.callCount(), 1);

    // Even a delayed delivery from the closed tab must leave the new session intact.
    assert.equal((await step(abandoned.href)).href, SITE + returnTo + '#');
    assert.ok(jar.get(SESSION_COOKIE_NAME) === token);
    assert.equal(await signedIn(f, token), account.userId);
    assert.equal(created.mock.callCount(), 1);
  });

  for (const dual of [false, true]) {
    it(`reconciles independent starts before overlapping completions (dual=${dual})`, async t => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const { request, step, start } = await sharedBrowser(dual);
      const launch = (target: string, id: string) => request('/studio/auth/legacy-handoff/start?' +
        new URLSearchParams({ returnTo: target, attempt: id }));
      const deliverA = await launch(returnTo, attempt);
      t.mock.timers.tick(16000);
      const deliverB = await launch('/studio/game', 'b'.repeat(32));
      const b = await step(deliverB().href);
      const a = await step(deliverA().href);
      const responses = await Promise.all([request(a.href), request(b.href)]);
      const destinations = responses.map(deliver => deliver());
      assert.equal(destinations.filter(url => url.searchParams.get('prompt') === 'none').length, 1);
      for (const [index, url] of destinations.entries()) {
        const back = url.searchParams.has('prompt')
          ? await step('/studio/auth/callback?error=login_required&state=' + url.searchParams.get('state'))
          : url;
        assert.equal(back.pathname + back.search, index === 0 ? returnTo : '/studio/game');
      }
      const retry = await step((await start('/studio/sound', 'c'.repeat(32))).href);
      assert.equal(retry.searchParams.get('prompt'), 'none');
    });

    for (const delay of [14000, 16000]) {
      for (const success of [true, false]) {
        it(`keeps one authorization while complete is in transit (dual=${dual}, delay=${delay}, success=${success})`, async t => {
          t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
          const { start, step, request, jar, f } = await sharedBrowser(dual);
          const deliver = await request((await start(returnTo, attempt)).href);
          t.mock.timers.tick(delay);
          const b = await start('/studio/sound', 'b'.repeat(32));
          const c = await start('/studio/game', 'c'.repeat(32));
          assert.equal((await step(c.href)).pathname, '/studio/game');
          assert.equal((await step(b.href)).pathname, '/studio/sound');
          assert.equal([...jar.keys()].some(key => key.startsWith('om_handoff_failed_')), false);
          const auth = deliver();
          assert.equal(auth.searchParams.get('prompt'), 'none');
          f.nonce = auth.searchParams.get('nonce')!;
          const outcome = success ? 'code=test' : 'error=login_required';
          const back = await step('/studio/auth/callback?' + outcome + '&state=' + auth.searchParams.get('state'));
          assert.equal(back.pathname + back.search, returnTo);
          assert.equal(jar.has('om_sso_session'), success);
          assert.equal(jar.has('om_handoff_failed_' + attempt), !success);
        });
      }
    }

    it(`recovers after closing a tab before delivery of complete (dual=${dual})`, async t => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const { start, step, request } = await sharedBrowser(dual);
      await request((await start(returnTo, attempt)).href);
      t.mock.timers.tick(16000);
      assert.equal((await step((await start('/studio/game', 'b'.repeat(32))).href)).pathname, '/studio/game');
      t.mock.timers.tick(105000);
      const retry = await step((await start('/studio/game', 'c'.repeat(32))).href);
      assert.equal(retry.searchParams.get('prompt'), 'none');
    });

    for (const outcome of ['success', 'denied', 'delayed', 'closed']) {
      it(`preserves a new target when a stale completion arrives first (dual=${dual}, ${outcome})`, async t => {
        t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
        const { start, step, request, jar, f } = await sharedBrowser(dual);
        const a = await start('/studio/game', attempt);
        t.mock.timers.tick(16000);
        const b = await step((await start('/studio/sound', 'b'.repeat(32))).href);
        await step('/studio/auth/callback?error=login_required&state=' + b.searchParams.get('state'));
        t.mock.timers.tick(16000);
        const c = await start(returnTo, 'c'.repeat(32));
        const stale = await request(a.href);
        if (outcome !== 'delayed') assert.equal(stale().pathname, '/studio/game');
        const deliver = await request(c.href);
        if (outcome === 'closed') {
          t.mock.timers.tick(121000);
          const retry = await step((await start(returnTo, 'd'.repeat(32))).href);
          assert.equal(retry.searchParams.get('prompt'), 'none');
          return;
        }
        if (outcome === 'delayed') {
          t.mock.timers.tick(16000);
          assert.equal(stale().pathname, '/studio/game');
        }
        const auth = deliver();
        assert.equal(auth.searchParams.get('prompt'), 'none');
        f.nonce = auth.searchParams.get('nonce')!;
        const result = outcome === 'denied' ? 'error=login_required' : 'code=test';
        const back = await step('/studio/auth/callback?' + result + '&state=' + auth.searchParams.get('state'));
        assert.equal(back.pathname + back.search, returnTo);
        assert.equal(jar.has('om_sso_session'), outcome !== 'denied');
        assert.equal(jar.has('om_handoff_failed_' + 'c'.repeat(32)), outcome === 'denied');
      });
    }

    it(`ignores an abandoned state after another tab consumed its claim (dual=${dual})`, async t => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const { start, step } = await sharedBrowser(dual);
      const abandoned = await start('/studio/game', attempt);
      t.mock.timers.tick(16000);
      const b = await step((await start(returnTo, 'b'.repeat(32))).href);
      assert.equal(b.searchParams.get('prompt'), 'none');
      const back = await step('/studio/auth/callback?error=login_required&state=' + b.searchParams.get('state'));
      assert.equal(back.pathname + back.search, returnTo);
      t.mock.timers.tick(16000);
      const c = await start('/studio/editor/c?file=another%2Ftarget', 'c'.repeat(32));
      const d = await start('/studio/sound', 'd'.repeat(32));
      const winner = await step(c.href);
      assert.equal(winner.searchParams.get('prompt'), 'none');
      assert.equal((await step(d.href, true)).pathname, '/studio/sound');
      assert.equal((await step(abandoned.href, true)).pathname, '/studio/game');
      const result = await step('/studio/auth/callback?error=interaction_required&state=' + winner.searchParams.get('state'));
      assert.equal(result.pathname + result.search, '/studio/editor/c?file=another%2Ftarget');
    });

    it(`preserves both slow tab destinations and skips an abandoned transaction without a cooldown (dual=${dual})`, async t => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const { start, step, jar } = await sharedBrowser(dual);
      const a = await start('/studio/game', attempt);
      t.mock.timers.tick(16000);
      const b = await start(returnTo, 'b'.repeat(32));
      const authorize = await step(a.href);
      assert.equal(authorize.searchParams.get('prompt'), 'none');
      // B's request left the browser before A's authorization cookie was received.
      const skipped = await step(b.href, true);
      assert.equal(skipped.pathname + skipped.search, returnTo);
      assert.equal([...jar.keys()].some(key => key.startsWith('om_handoff_failed_')), false);
      const back = await step('/studio/auth/callback?error=login_required&state=' + authorize.searchParams.get('state'));
      assert.equal(back.pathname, '/studio/game');
      assert.ok(jar.has('om_handoff_failed_' + attempt));
      assert.equal(jar.has('om_handoff_failed_' + 'b'.repeat(32)), false);
    });
  }

  it('does not start after a state, intent or account change', async () => {
    const f = await fresh();
    const user = await f.user('other');
    const active = await createBrowserSession(f.store, user);
    for (const changes of [
      { alterStateCookie: (value: string) => (value.startsWith('A') ? 'B' : 'A') + value.slice(1) },
      { mergedCookies: ['om_oidc_intent=changed'] },
      { mergedCookies: [SESSION_COOKIE_NAME + '=' + active.token] },
      { mergedCookies: ['om_oidc_tx=interactive'] },
    ]) {
      const { complete } = await handOff(f, null, { passthrough: true, returnTo, ...changes });
      assert.equal(complete.headers.get('location'), 'alterStateCookie' in changes ? '/studio#' : returnTo + '#');
    }
    assert.equal(await signedIn(f, active.token), user.userId);
  });

  it('preserves another account and rejects a callback after logout or on the original host', async () => {
    const f = await fresh();
    const other = await f.user('other');
    const session = await createBrowserSession(f.store, other);
    const first = await begin(f);
    const kept = await first.callback('code=test', '; ' + SESSION_COOKIE_NAME + '=' + session.token);
    assert.equal(cookieValue(kept, 'om_sso_session'), null);
    assert.equal(await signedIn(f, session.token), other.userId);
    const second = await begin(f);
    const logout = await f.app.request('/studio/auth/logout', {
      method: 'POST', headers: { ...GATEWAY, origin: SITE, cookie: second.cookie },
    });
    assert.equal(logout.status, 200);
    assert.equal(cookieValue(await second.callback('code=test'), 'om_sso_session'), null);
    const third = await begin(f);
    const wrong = await third.callback('code=test', '', APP);
    assert.equal(cookieValue(wrong, 'om_sso_session'), null);
  });

  it('accepts only the initiating origin even with two configured gateways', async () => {
    const other = 'https://second.example.test';
    const f = await fixture({ mountLikeApi: true, config: makeConfig({
      APP_MERGED_SITE_ORIGIN: other + ', ' + SITE,
      APP_MERGED_SITE_PASSTHROUGH: 'true', APP_MERGED_SITE_GATEWAY_HOST: 'gateway.example.test',
    }) });
    const { callback } = await begin(f);
    const wrong = await callback('code=test', '', other);
    assert.equal(wrong.status, 302);
    assert.equal(cookieValue(wrong, 'om_sso_session'), null);
    assert.notEqual(wrong.headers.get('location'), returnTo);
  });

  it('keeps revoked or suspended legacy accounts and unverified guest errors out of silent authorization', async () => {
    const f = await fresh();
    const session = await createBrowserSession(f.store, await f.user());
    f.amrStatus = 'banned';
    for (const revoked of [false, true]) {
      if (revoked) await revokeBrowserSession(f.store, { sessionId: session.sessionId });
      const result = await handOff(f, session.token, { passthrough: true, returnTo });
      assert.equal(result.completeUrl.searchParams.has('miss'), false);
      assert.equal(result.complete.headers.get('location'), returnTo + '#');
    }
    const start = await f.app.request('/studio/auth/legacy-handoff/start?returnTo=' + encodeURIComponent(returnTo), {
      headers: { ...GATEWAY, ...NAV },
    });
    const cookie = start.headers.getSetCookie()[0]!.split(';')[0]!;
    const guest = await f.app.request('/studio/auth/legacy-handoff/complete?error=no_session&sh=' + new URL(start.headers.get('location')!).searchParams.get('sh'), {
      headers: { ...GATEWAY, ...NAV, cookie },
    });
    assert.equal(guest.headers.get('location'), returnTo + '#');
  });

  it('preserves encoded query data on both outcomes without accepting traversal or foreign targets', async () => {
    const f = await fresh();
    for (const query of ['file=a%2Fb', 'path=C%3A%5Cwork', 'file=C%3A%5cwork', 'name=a%2Eb', 'od_entry_id=q%2Fr', 'next=%2Fstudio%2Fgame', 'utm_source=a%2Fb&tag=a&tag=b']) {
      const target = '/studio/editor/p1?' + query;
      const { result, callback } = await begin(f, target);
      assert.equal(result.pageUrl.searchParams.get('returnTo'), target);
      const response = await callback(query.startsWith('file') ? 'code=test' : 'error=login_required');
      assert.equal(response.headers.get('location'), target);
    }
    for (const bad of ['/studio/a%2Fb', '/studio/a%5Cb', '/studio/a%2Eb', '/studio/a/../b', '/studio/%2e%2e/x',
      '/studio/auth/logout', '/studio/api/x', '//elsewhere.test/studio', 'https://elsewhere.test/studio']) {
      const { pageUrl } = await handOff(f, null, { passthrough: true, returnTo: bad });
      assert.equal(pageUrl.searchParams.get('returnTo'), '/studio');
    }
  });
});
