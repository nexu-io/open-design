import { it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AmrIdentityClient, InMemoryAuthCache, InMemoryAuthStore, createAuthRoutes,
  oneTapChallengeCookieName, SESSION_COOKIE_NAME,
} from '../../src/auth/index.ts';
import { AmrPilotAuthClient } from '../../src/auth/amr-pilot-auth.ts';
import type { AppConfig } from '../../src/infra/config.ts';

function oneTapSessionFixture(config: AppConfig) {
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
        challengeId: `fixture-${++attempt}`, nonce: 'fixture-nonce', clientId: 'fixture-client', expiresAt: new Date(Date.now() + 300_000).toISOString(),
      });
      if (pathname.endsWith('/exchange')) {
        const { referralCode, attribution } = JSON.parse(String(init?.body));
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

  return { app, post, invitations };
}

export async function checkExplicitSessions(
  config: AppConfig, extractCookieValue: (headers: string[], name: string) => string | null,
) {
  const { app, post } = oneTapSessionFixture(config);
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
    assert.ok(issuedContext && !issuedContext.includes('Max-Age=0'), 'Explicit context survives exchange until account confirmation');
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
