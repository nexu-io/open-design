import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  AmrIdentityClient, InMemoryAuthCache, InMemoryAuthStore, createAuthRoutes,
  oneTapChallengeCookieName, SESSION_COOKIE_NAME,
} from '../../src/auth/index.ts';
import { AmrPilotAuthClient } from '../../src/auth/amr-pilot-auth.ts';
import type { AppConfig } from '../../src/infra/config.ts';

function oneTapSessionFixture(config: AppConfig, lifetimeMs = 300_000) {
  const consumed = new Set<string>();
  const invitations: unknown[] = [];
  const store = new InMemoryAuthStore();
  const cache = new InMemoryAuthCache();
  let attempt = 0;
  const amrIdentity = new AmrIdentityClient({
    apiUrl: config.OPENDESIGN_API_URL!, internalToken: config.OPENDESIGN_INTERNAL_API_TOKEN!,
    oneTapApiUrl: config.OPENDESIGN_ONE_TAP_INTERNAL_URL!, oneTapInternalToken: config.OPENDESIGN_ONE_TAP_INTERNAL_TOKEN!,
    cache,
    fetcher: async (input, init) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/challenge')) return Response.json({
        challengeId: `fixture-${++attempt}`, nonce: 'fixture-nonce', clientId: 'fixture-client', expiresAt: new Date(Date.now() + lifetimeMs).toISOString(),
      });
      if (pathname.endsWith('/exchange')) {
        const { challengeId, referralCode, attribution } = JSON.parse(String(init?.body));
        if (consumed.has(challengeId)) return Response.json({ code: 'CHALLENGE_INVALID' }, { status: 400 });
        consumed.add(challengeId);
        invitations.push({ referralCode, attribution });
        return Response.json({
          ok: true, authUserId: 'ba_fixture', appUserId: 'app_fixture', email: 'fixture@example.test',
          name: 'Fixture', image: null, isNewUser: false, planTier: 'free',
        });
      }
      if (pathname.endsWith('/identity/ba_fixture')) return Response.json({
        active: true, status: 'active', authUserId: 'ba_fixture', appUserId: 'app_fixture', email: 'fixture@example.test',
        name: 'Fixture', image: null, workspace: { workspaceId: 'ws_fixture', workspaceName: 'Fixture', workspaceType: 'personal', workspaceMemberId: 'wm_fixture', role: 'owner', lifecycleState: 'active', effectiveWriteAccess: 'writable' },
      });
      return new Response(null, { status: 404 });
    },
  });
  const pilot = new AmrPilotAuthClient({
    baseUrl: config.OPENDESIGN_API_URL!, serviceToken: 'fixture-service',
    fetch: async () => Response.json({ actor: 'actor_fixture', workspace: 'ws_fixture', status: 'active' }),
  });
  const app = createAuthRoutes({ config, store, cache, amrIdentity, amrPilotAuth: pilot });
  const post = (path: string, body: object, cookie = '', challengeId?: string) =>
    app.request(path, { method: 'POST', headers: {
      Origin: config.APP_PUBLIC_ORIGIN, 'content-type': 'application/json', Cookie: cookie,
      ...(challengeId ? { 'x-one-tap-challenge': challengeId } : {}),
    }, body: JSON.stringify(body) });

  return { app, cache, post, consumed, invitations };
}

export async function checkExplicitSessions(
  config: AppConfig, extractCookieValue: (headers: string[], name: string) => string | null,
) {
  const { app, post } = oneTapSessionFixture(config, 900_000);
  let previousSession = '';
  for (const terminal of ['cancel', 'finish', 'switch'] as const) {
    const challenge = await post('/auth/one-tap/challenge', { explicit: true }, previousSession);
    assert.equal(challenge.status, 200);
    const { challengeId } = await challenge.json() as { challengeId: string };
    const name = oneTapChallengeCookieName(challengeId);
    const value = extractCookieValue(challenge.headers.getSetCookie(), name)!;
    const exchange = await post('/auth/one-tap', { challengeId, idToken: 'fixture-token' }, `${name}=${value}; ${previousSession}`);
    assert.equal(exchange.status, 200);
    const issuedContext = exchange.headers.getSetCookie().find(header => header.startsWith(name + '='));
    assert.ok(issuedContext?.includes('Max-Age=300'), 'Explicit context survives exchange until account confirmation');
    const session = extractCookieValue(exchange.headers.getSetCookie(), SESSION_COOKIE_NAME)!;
    const cookie = `${name}=${value}; ${SESSION_COOKIE_NAME}=${session}`;
    const action = terminal === 'switch' ? 'finish' : terminal;
    assert.equal((await post(`/auth/one-tap/${action}`, {}, cookie, challengeId)).status, 204);
    if (terminal === 'finish') {
      // Stale modal cleanup must not revoke a session whose confirmation completed.
      assert.equal((await post('/auth/one-tap/cancel', {}, cookie, challengeId)).status, 204);
    }
    const probe = await app.request('/auth/session', { headers: { Cookie: `${SESSION_COOKIE_NAME}=${session}` } });
    const status = await probe.json() as { authenticated: boolean };
    assert.equal(status.authenticated, terminal !== 'cancel');
    if (terminal === 'finish') previousSession = `${SESSION_COOKIE_NAME}=${session}`;
  }
}

export function registerOneTapInvitationTests(
  makeConfig: () => AppConfig, extractCookieValue: (headers: string[], name: string) => string | null,
) {
  for (const privacyHeader of ['DNT', 'Sec-GPC']) {
    it(`drops top-level and nested One Tap invitation fields under ${privacyHeader}`, async () => {
      const config = makeConfig();
      const { app, post, invitations } = oneTapSessionFixture(config);
      const issue = await post('/auth/one-tap/challenge', {});
      const { challengeId } = await issue.json() as { challengeId: string };
      const name = oneTapChallengeCookieName(challengeId);
      const invitation = { referralCode: 'REF42', shareId: 'clip.1', channel: 'qr' };
      const exchange = await app.request('/auth/one-tap', {
        method: 'POST',
        headers: {
          Origin: config.APP_PUBLIC_ORIGIN, 'content-type': 'application/json', [privacyHeader]: '1',
          Cookie: name + '=' + extractCookieValue(issue.headers.getSetCookie(), name),
        },
        body: JSON.stringify({
          challengeId, idToken: 'fixture', ...invitation,
          attribution: { ...invitation, utmSource: 'stream', firstTouch: invitation, lastTouch: invitation },
        }),
      });
      assert.equal(exchange.status, 200);
      assert.deepEqual(invitations, [{ referralCode: undefined, attribution: undefined }]);
    });
  }
}

export function registerOneTapBindingTests(
  makeConfig: () => AppConfig, extractCookieValue: (headers: string[], name: string) => string | null,
) {
  for (const minutes of [6, 14, 15]) {
    it(`checks the One Tap binding after ${minutes} minutes`, async t => {
      t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
      const { post, consumed, cache } = oneTapSessionFixture(makeConfig(), 900_000);
      const writes = t.mock.method(cache, 'set');
      const issue = await post('/auth/one-tap/challenge', {});
      const { challengeId } = await issue.json() as { challengeId: string };
      const name = oneTapChallengeCookieName(challengeId);
      const cookie = name + '=' + extractCookieValue(issue.headers.getSetCookie(), name);
      const exchange = (binding = cookie) => post('/auth/one-tap', { challengeId, idToken: 'fixture' }, binding);
      t.mock.timers.tick(minutes * 60_000);
      assert.equal((await exchange(name + '=other')).status, 400);
      assert.equal(consumed.size, 0);
      const result = await exchange();
      assert.equal(result.status, minutes < 15 ? 200 : 400);
      assert.equal(consumed.size, minutes < 15 ? 1 : 0);
      assert.match(issue.headers.get('set-cookie')!, /Max-Age=900\b/);
      if (minutes === 15) return;
      assert.equal((await exchange()).status, 400, 'AMR refuses a consumed challenge');
      const session = extractCookieValue(result.headers.getSetCookie(), SESSION_COOKIE_NAME);
      const other = await post('/auth/one-tap/challenge', {});
      const otherId = (await other.json() as { challengeId: string }).challengeId;
      const otherName = oneTapChallengeCookieName(otherId);
      const otherCookie = otherName + '=' + extractCookieValue(other.headers.getSetCookie(), otherName);
      assert.equal((await post('/auth/logout', {}, `${SESSION_COOKIE_NAME}=${session}; ${otherCookie}`)).status, 200);
      const barrier = writes.mock.calls.find(call => call.arguments[0].startsWith('om:onetap:logout-user:'));
      assert.equal(barrier?.arguments[2], 900);
      t.mock.timers.tick(360_000);
      assert.equal((await post('/auth/one-tap', { challengeId: otherId, idToken: 'fixture' }, otherCookie)).status, 409);
      assert.equal(consumed.size, 1);
    });
  }

  it('caps long challenges, rounds partial seconds down and refuses expired challenges', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    for (const [ms, seconds] of [[1_800_000, 900], [43_900, 43], [0, 0]] as const) {
      const { post, cache } = oneTapSessionFixture(makeConfig(), ms);
      const writes = t.mock.method(cache, 'set');
      const result = await post('/auth/one-tap/challenge', {});
      if (!seconds) {
        assert.equal(result.status, 400);
        assert.equal(result.headers.has('set-cookie'), false);
        assert.equal(writes.mock.callCount(), 0);
        continue;
      }
      assert.ok(result.headers.get('set-cookie')?.includes('Max-Age=' + seconds));
      assert.equal(writes.mock.calls[0].arguments[2], seconds);
    }
  });
}
