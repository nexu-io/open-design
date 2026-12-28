import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { SignJWT, createLocalJWKSet, exportJWK } from 'jose';
import {
  InMemoryAuthCache,
  InMemoryAuthStore,
  OidcService,
  SESSION_COOKIE_NAME,
  createAuthRoutes,
  createBrowserSession,
  oneTapSessionProofCacheKey,
  type AuthEnv,
} from '../../src/auth/index.ts';
import { AmrOneTapError, type AmrIdentityClient } from '../../src/auth/amr-identity.ts';
import { resolveBrowserSession } from '../../src/auth/session.ts';
import { sha256Hex } from '../../src/auth/store.ts';
import { parseConfig } from '../../src/infra/config.ts';

// OPEND-7768: a signed-in user whose session has no usable AMR session proof (embedded email sign-in,
// an OIDC login without motion_session_proof, an expired or rejected One Tap proof) must reach billing
// without a dead-end notice, in the same workspace and on the same target.

const ORIGIN = 'https://app.example.test';
const IDP = 'https://idp.example.test';
const CONSOLE = 'https://console.example.test';
const SUB = 'auth-user-1';
const APP_USER = 'app-user-1';

function cookieValue(response: Response, name: string): string | null {
  for (const header of response.headers.getSetCookie()) {
    const match = new RegExp(`^${name}=([^;]*)`).exec(header.trim());
    if (match) return decodeURIComponent(match[1]);
  }
  return null;
}

function cookiesStartingWith(response: Response, prefix: string): string[] {
  return response.headers.getSetCookie()
    .map(header => header.split(';')[0]!.trim())
    .filter(pair => pair.startsWith(prefix) && pair.split('=')[1]);
}

function relative(location: string): string {
  const url = new URL(location, ORIGIN);
  return url.pathname + url.search;
}

async function harness() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const idp = { nonce: '', subject: SUB, proof: 'fresh-proof' as string | null };
  const config = parseConfig({
    NODE_ENV: 'test', WORKER_ROLE: 'api', APP_PUBLIC_ORIGIN: ORIGIN, AUTH_MODE: 'oidc',
    OIDC_ISSUER: IDP, OIDC_CLIENT_ID: 'client', OIDC_CLIENT_SECRET: 'client-secret',
    SESSION_SECRET: '0'.repeat(32), MODEL_GATEWAY_MODE: 'mock', OPENDESIGN_CONSOLE_URL: CONSOLE,
    DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion', REDIS_URL: 'redis://127.0.0.1:6379',
  });
  const store = new InMemoryAuthStore();
  const cache = new InMemoryAuthCache();
  const oidc = new OidcService({
    issuer: IDP, clientId: 'client', clientSecret: 'client-secret', callbackUrl: `${ORIGIN}/auth/callback`,
    scopes: 'openid profile email', claimSub: 'sub', claimEmail: 'email', claimName: 'name',
    discovery: {
      issuer: IDP, authorization_endpoint: `${IDP}/authorize`, token_endpoint: `${IDP}/token`, jwks_uri: `${IDP}/jwks.json`,
    },
    jwks: createLocalJWKSet({ keys: [jwk] }),
    fetcher: async () => Response.json({
      id_token: await new SignJWT({
        sub: idp.subject, email: 'player@example.test', name: 'Player', nonce: idp.nonce,
        ...(idp.proof ? { motion_session_proof: idp.proof } : {}),
      }).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuedAt().setIssuer(IDP).setAudience('client')
        .setExpirationTime('1h').sign(privateKey),
    }),
  }, cache);

  const projectWorkspace = (externalWorkspaceId: string, workspaceType: 'personal' | 'team', oidcSub = SUB, appUserId = APP_USER) =>
    store.projectAmrUserAndWorkspace({
      oidcSub, appUserId, email: `${oidcSub}@example.test`, displayName: 'Player',
      externalWorkspaceId, workspaceName: externalWorkspaceId, workspaceType, role: 'owner',
    });
  const tickets: Array<{ sessionProof: string; targetPath: string }> = [];
  const rejectedProofs = new Set<string>();
  const amrIdentity = {
    isOneTapConfigured: () => true,
    // A sign-in always lands in the personal workspace, like a default AMR workspace.
    resolveAndProjectLogin: async (_store: unknown, input: { authUserId: string }) => {
      const membership = await projectWorkspace('ws_personal', 'personal', input.authUserId, `app-${input.authUserId}`);
      return { membership, identity: { authUserId: input.authUserId, appUserId: membership.user.appUserId } };
    },
    verifyAndEnrichAuthContext: async (_store: unknown, auth: { userId: string }) => {
      const user = await store.findUserById(auth.userId);
      return { ...auth, authUserId: user?.oidcSub, appUserId: user?.appUserId };
    },
    createOneTapHandoffTicket: async (input: { sessionProof: string; targetPath: string }) => {
      if (rejectedProofs.has(input.sessionProof)) {
        throw new AmrOneTapError(401, 'SESSION_PROOF_INVALID', 'Session proof expired');
      }
      tickets.push({ sessionProof: input.sessionProof, targetPath: input.targetPath });
      return { handoffUrl: `${CONSOLE}/handoff?ticket=${tickets.length}` };
    },
  } as unknown as AmrIdentityClient;
  const app = new Hono<AuthEnv>();
  app.route('/', createAuthRoutes({ config, store, cache, oidc, amrIdentity }));

  // The original session has the team workspace selected and no stored proof.
  await projectWorkspace('ws_personal', 'personal');
  const team = await projectWorkspace('ws_team', 'team');
  const original = await createBrowserSession(store, { userId: team.user.id, workspaceId: team.workspace.id });

  /** What Studio's Manage subscription link opens for the signed-in team workspace. */
  const manageSubscription = '/auth/upgrade-handoff?' + new URLSearchParams({
    billing: 'plan', od_entry_source: 'openmotion_manage_subscription', od_entry_id: 'entry-1',
    targetPath: '/dashboard', requireAuth: '1', expectedAppUserId: APP_USER, expectedExternalWorkspaceId: 'ws_team',
  }).toString();

  const html = (path: string, cookie: string) =>
    app.request(path, { headers: { Accept: 'text/html', Cookie: cookie } });

  /** Follows /auth/login to the identity provider and returns the callback cookies for this attempt. */
  async function authorize(loginPath: string, cookie: string) {
    const start = await app.request(loginPath, { headers: { Cookie: cookie } });
    assert.equal(start.status, 302);
    const authorizeUrl = new URL(start.headers.get('location')!);
    assert.equal(authorizeUrl.origin, IDP);
    idp.nonce = authorizeUrl.searchParams.get('nonce') ?? '';
    const attemptCookies = [
      ...cookiesStartingWith(start, 'om_oidc_silent_'),
      ...cookiesStartingWith(start, 'om_oidc_tx='),
    ];
    return { state: authorizeUrl.searchParams.get('state')!, prompt: authorizeUrl.searchParams.get('prompt'), attemptCookies };
  }

  async function callback(query: string, cookies: string[]) {
    return app.request(`/auth/callback?${query}`, { headers: { Accept: 'text/html', Cookie: cookies.join('; ') } });
  }

  async function sessionWorkspace(token: string) {
    return (await resolveBrowserSession(store, token, { authMode: 'oidc', cache }))?.auth.externalWorkspaceId;
  }

  return {
    app, store, cache, idp, tickets, rejectedProofs, original, manageSubscription, html, authorize, callback,
    sessionWorkspace, projectWorkspace,
  };
}

describe('Signed-in billing recovery without a session proof (OPEND-7768)', () => {
  it('recovers the proof silently on the same session and continues to billing in the selected workspace', async () => {
    const h = await harness();
    const cookie = `${SESSION_COOKIE_NAME}=${h.original.token}`;

    const first = await h.html(h.manageSubscription, cookie);
    assert.equal(first.status, 302, 'no Sign in required notice');
    const silentLogin = new URL(first.headers.get('location')!, ORIGIN);
    assert.equal(silentLogin.pathname, '/auth/login');
    assert.equal(silentLogin.searchParams.get('prompt'), 'none');
    const silentReturn = new URL(silentLogin.searchParams.get('returnTo')!, ORIGIN);
    assert.equal(silentReturn.pathname, '/auth/upgrade-handoff');
    assert.equal(silentReturn.searchParams.get('reproof'), 'silent');
    assert.equal(silentReturn.searchParams.get('targetPath'), '/dashboard');
    assert.equal(silentReturn.searchParams.get('expectedExternalWorkspaceId'), 'ws_team');
    assert.equal(silentReturn.searchParams.get('od_entry_id'), 'entry-1');

    const attempt = await h.authorize(relative(silentLogin.href), cookie);
    assert.equal(attempt.prompt, 'none');
    const landed = await h.callback(`code=ok&state=${encodeURIComponent(attempt.state)}`, [cookie, ...attempt.attemptCookies]);
    assert.equal(landed.status, 302);
    assert.equal(cookieValue(landed, SESSION_COOKIE_NAME), null, 'the existing session is kept');
    assert.equal(landed.headers.get('location'), relative(silentReturn.href));
    assert.equal(await h.cache.get(oneTapSessionProofCacheKey(h.original.tokenHash)), 'fresh-proof');

    const billing = await h.html(landed.headers.get('location')!, cookie);
    assert.equal(billing.status, 302);
    assert.equal(new URL(billing.headers.get('location')!).origin, CONSOLE);
    assert.deepEqual(h.tickets.map(ticket => ticket.sessionProof), ['fresh-proof']);
    const target = new URL(h.tickets[0]!.targetPath, CONSOLE);
    assert.equal(target.pathname, '/dashboard');
    assert.equal(target.searchParams.get('workspaceId'), 'ws_team');
    assert.equal(await h.sessionWorkspace(h.original.token), 'ws_team');
  });

  it('signs in once with the hosted page when no OpenDesign session exists, then restores the target and workspace', async () => {
    const h = await harness();
    const cookie = `${SESSION_COOKIE_NAME}=${h.original.token}`;
    const silentLogin = (await h.html(h.manageSubscription, cookie)).headers.get('location')!;
    const silent = await h.authorize(silentLogin, cookie);
    // Embedded email sign-in leaves no AMR browser session, so prompt=none cannot succeed.
    const miss = await h.callback(`error=login_required&state=${encodeURIComponent(silent.state)}`, [cookie, ...silent.attemptCookies]);
    assert.equal(miss.status, 302);

    const afterMiss = await h.html(miss.headers.get('location')!, cookie);
    assert.equal(afterMiss.status, 302, 'no Sign in required notice');
    const hostedLogin = new URL(afterMiss.headers.get('location')!, ORIGIN);
    assert.equal(hostedLogin.pathname, '/auth/login');
    assert.equal(hostedLogin.searchParams.get('prompt'), 'login');
    const resume = new URL(hostedLogin.searchParams.get('returnTo')!, ORIGIN);
    assert.equal(resume.pathname, '/auth/upgrade-handoff', 'never the hardcoded /settings/subscription');
    assert.equal(resume.searchParams.get('reproof'), 'login');
    assert.equal(resume.searchParams.get('targetPath'), '/dashboard');
    assert.equal(resume.searchParams.get('expectedExternalWorkspaceId'), 'ws_team');
    assert.equal(resume.searchParams.has('od_sso'), false);

    const interactive = await h.authorize(relative(hostedLogin.href), cookie);
    assert.equal(interactive.prompt, 'login');
    const signedIn = await h.callback(`code=ok&state=${encodeURIComponent(interactive.state)}`, interactive.attemptCookies);
    assert.equal(signedIn.headers.get('location'), relative(resume.href));
    const newToken = cookieValue(signedIn, SESSION_COOKIE_NAME)!;
    assert.ok(newToken);
    assert.equal(await h.sessionWorkspace(newToken), 'ws_personal', 'a new sign-in opens the default workspace');

    const billing = await h.html(signedIn.headers.get('location')!, `${SESSION_COOKIE_NAME}=${newToken}`);
    assert.equal(billing.status, 302);
    assert.equal(new URL(billing.headers.get('location')!).origin, CONSOLE);
    assert.equal(await h.sessionWorkspace(newToken), 'ws_team', 'the original workspace is selected again');
    const target = new URL(h.tickets.at(-1)!.targetPath, CONSOLE);
    assert.equal(target.pathname, '/dashboard');
    assert.equal(target.searchParams.get('workspaceId'), 'ws_team');
  });

  it('stops at one notice when sign-in still yields no proof, without redirecting again', async () => {
    const h = await harness();
    h.idp.proof = null;
    const cookie = `${SESSION_COOKIE_NAME}=${h.original.token}`;
    const silentLogin = (await h.html(h.manageSubscription, cookie)).headers.get('location')!;
    const silent = await h.authorize(silentLogin, cookie);
    const landed = await h.callback(`code=ok&state=${encodeURIComponent(silent.state)}`, [cookie, ...silent.attemptCookies]);
    assert.equal(await h.cache.get(oneTapSessionProofCacheKey(h.original.tokenHash)), null);

    const hostedLogin = (await h.html(landed.headers.get('location')!, cookie)).headers.get('location')!;
    const interactive = await h.authorize(hostedLogin, cookie);
    const signedIn = await h.callback(`code=ok&state=${encodeURIComponent(interactive.state)}`, interactive.attemptCookies);
    const newCookie = `${SESSION_COOKIE_NAME}=${cookieValue(signedIn, SESSION_COOKIE_NAME)}`;

    for (let reload = 0; reload < 2; reload += 1) {
      const notice = await h.html(signedIn.headers.get('location')!, newCookie);
      assert.equal(notice.status, 401);
      assert.equal(notice.headers.get('location'), null);
      const text = await notice.text();
      assert.match(text, /Sign in required to continue/);
      assert.doesNotMatch(text, /select the intended workspace/);
      const retry = new URL(text.match(/href="(\/auth\/login\?[^"]+)"/)![1]!.replaceAll('&amp;', '&'), ORIGIN);
      const retryReturn = new URL(retry.searchParams.get('returnTo')!, ORIGIN);
      assert.equal(retryReturn.searchParams.get('reproof'), 'login');
      assert.equal(retryReturn.searchParams.get('targetPath'), '/dashboard');
    }
    assert.equal(h.tickets.length, 0);
  });

  it('keeps the recovery target when the hosted sign-in is cancelled', async () => {
    const h = await harness();
    const cookie = `${SESSION_COOKIE_NAME}=${h.original.token}`;
    const silentLogin = (await h.html(h.manageSubscription, cookie)).headers.get('location')!;
    const silent = await h.authorize(silentLogin, cookie);
    const miss = await h.callback(`error=login_required&state=${encodeURIComponent(silent.state)}`, [cookie, ...silent.attemptCookies]);
    const hostedLogin = (await h.html(miss.headers.get('location')!, cookie)).headers.get('location')!;
    const interactive = await h.authorize(hostedLogin, cookie);
    const cancelled = await h.callback(`error=access_denied&state=${encodeURIComponent(interactive.state)}`, interactive.attemptCookies);
    const notice = await h.html(cancelled.headers.get('location')!, cookie);
    assert.equal(notice.status, 401);
    const text = await notice.text();
    assert.match(text, /Sign-in was cancelled/);
    const retry = new URL(text.match(/href="(\/auth\/login\?[^"]+)"/)![1]!.replaceAll('&amp;', '&'), ORIGIN);
    assert.equal(retry.searchParams.get('prompt'), 'login');
    const retryReturn = new URL(retry.searchParams.get('returnTo')!, ORIGIN);
    assert.equal(retryReturn.pathname, '/auth/upgrade-handoff');
    assert.equal(retryReturn.searchParams.get('reproof'), 'login');
    assert.equal(retryReturn.searchParams.get('expectedExternalWorkspaceId'), 'ws_team');
    assert.equal(retryReturn.searchParams.has('auth_cancelled'), false);
    assert.ok(retryReturn.searchParams.get('reproofGrant'));
  });

  it('stops on a 401 notice when a guest requireAuth=1 upgrade sign-in is cancelled without prompt=login', async () => {
    const h = await harness();
    const guestHandoff = '/auth/upgrade-handoff?' + new URLSearchParams({
      targetPath: '/dashboard', billing: 'plan', requireAuth: '1', studioReturnPage: '/explore',
      hook_id: 'header_pricing', entry_id: '11111111-2222-4333-8444-555555555555',
    }).toString();

    const first = await h.html(guestHandoff, '');
    assert.equal(first.status, 302);
    const loginUrl = new URL(first.headers.get('location')!, ORIGIN);
    assert.equal(loginUrl.pathname, '/auth/login');
    assert.equal(loginUrl.searchParams.has('prompt'), false);

    const attempt = await h.authorize(relative(loginUrl.href), '');
    assert.equal(attempt.prompt, null);
    const cancelled = await h.callback(`error=access_denied&state=${encodeURIComponent(attempt.state)}`, attempt.attemptCookies);
    assert.equal(cancelled.status, 302);
    const cancelledReturn = new URL(cancelled.headers.get('location')!, ORIGIN);
    assert.equal(cancelledReturn.pathname, '/auth/upgrade-handoff');
    assert.equal(cancelledReturn.searchParams.get('requireAuth'), '1');
    assert.equal(cancelledReturn.searchParams.get('auth_cancelled'), '1');
    assert.equal(cancelledReturn.searchParams.has('prompt'), false);

    // Must stop at 401 instead of 302 looping back to /auth/login.
    const notice = await h.html(relative(cancelledReturn.href), '');
    assert.equal(notice.status, 401);
    assert.equal(notice.headers.get('location'), null);
    const html = await notice.text();
    assert.match(html, /Sign-in was cancelled/);
    assert.match(html, /<a class="ui-button" href="\/">Back to Studio<\/a>/);
    const retry = new URL(html.match(/href="(\/auth\/login\?[^"]+)"/)![1]!.replaceAll('&amp;', '&'), ORIGIN);
    assert.equal(retry.searchParams.has('prompt'), false);
    assert.equal(retry.searchParams.get('hook_id'), 'pricing_cta');
    assert.equal(retry.searchParams.get('entry_id'), '11111111-2222-4333-8444-555555555555');
    const retryReturn = new URL(retry.searchParams.get('returnTo')!, ORIGIN);
    assert.equal(retryReturn.pathname, '/auth/upgrade-handoff');
    assert.equal(retryReturn.searchParams.get('requireAuth'), '1');
    assert.equal(retryReturn.searchParams.get('targetPath'), '/dashboard');
    assert.equal(retryReturn.searchParams.get('studioReturnPage'), '/explore');
    assert.equal(retryReturn.searchParams.has('auth_cancelled'), false);

    // Retrying from the 401 notice completes sign-in and resumes billing cleanly.
    const retryAttempt = await h.authorize(relative(retry.href), '');
    const signedIn = await h.callback(`code=ok&state=${encodeURIComponent(retryAttempt.state)}`, retryAttempt.attemptCookies);
    assert.equal(signedIn.status, 302);
    const newCookie = `${SESSION_COOKIE_NAME}=${cookieValue(signedIn, SESSION_COOKIE_NAME)}`;
    const billing = await h.html(signedIn.headers.get('location')!, newCookie);
    assert.equal(billing.status, 302);
    assert.equal(new URL(billing.headers.get('location')!).origin, CONSOLE);
  });

  it('starts the same recovery when AMR rejects an expired One Tap proof', async () => {
    const h = await harness();
    await h.cache.set(oneTapSessionProofCacheKey(h.original.tokenHash), 'expired-proof', 3600);
    h.rejectedProofs.add('expired-proof');
    const cookie = `${SESSION_COOKIE_NAME}=${h.original.token}`;
    const first = await h.html(h.manageSubscription, cookie);
    assert.equal(first.status, 302);
    assert.equal(new URL(first.headers.get('location')!, ORIGIN).searchParams.get('prompt'), 'none');
    assert.equal(await h.cache.get(oneTapSessionProofCacheKey(h.original.tokenHash)), null);
    const silent = await h.authorize(first.headers.get('location')!, cookie);
    const landed = await h.callback(`code=ok&state=${encodeURIComponent(silent.state)}`, [cookie, ...silent.attemptCookies]);
    const billing = await h.html(landed.headers.get('location')!, cookie);
    assert.equal(new URL(billing.headers.get('location')!).origin, CONSOLE);
    assert.deepEqual(h.tickets.map(ticket => ticket.sessionProof), ['fresh-proof']);
  });

  it('restores the workspace only for the user and workspace the grant was minted for, and only before it expires', async t => {
    const h = await harness();
    const cookie = `${SESSION_COOKIE_NAME}=${h.original.token}`;
    const silentLogin = (await h.html(h.manageSubscription, cookie)).headers.get('location')!;
    const silent = await h.authorize(silentLogin, cookie);
    const miss = await h.callback(`error=login_required&state=${encodeURIComponent(silent.state)}`, [cookie, ...silent.attemptCookies]);
    const hostedLogin = new URL((await h.html(miss.headers.get('location')!, cookie)).headers.get('location')!, ORIGIN);
    const resume = new URL(hostedLogin.searchParams.get('returnTo')!, ORIGIN);
    await h.projectWorkspace('ws_other_team', 'team');

    const freshSession = async () => {
      const personal = await h.store.findWorkspaceByExternalId('ws_personal');
      const user = await h.store.findUserByOidcSub(SUB);
      const session = await createBrowserSession(h.store, { userId: user!.id, workspaceId: personal!.id });
      await h.cache.set(oneTapSessionProofCacheKey(session.tokenHash), 'fresh-proof', 3600);
      return session;
    };

    // A workspace the grant does not name is never selected, even when the user belongs to it.
    const tampered = new URL(resume);
    tampered.searchParams.set('expectedExternalWorkspaceId', 'ws_other_team');
    const tamperedSession = await freshSession();
    const tamperedResult = await h.html(relative(tampered.href), `${SESSION_COOKIE_NAME}=${tamperedSession.token}`);
    assert.equal(tamperedResult.status, 409);
    assert.equal(await h.sessionWorkspace(tamperedSession.token), 'ws_personal');

    // Another account that signs in at the hosted page keeps its own workspace.
    const otherUser = await h.projectWorkspace('ws_team', 'team', 'auth-user-2', 'app-user-2');
    const otherSession = await createBrowserSession(h.store, {
      userId: otherUser.user.id,
      workspaceId: (await h.projectWorkspace('ws_personal_2', 'personal', 'auth-user-2', 'app-user-2')).workspace.id,
    });
    await h.cache.set(oneTapSessionProofCacheKey(otherSession.tokenHash), 'other-proof', 3600);
    assert.equal((await h.html(relative(resume.href), `${SESSION_COOKIE_NAME}=${otherSession.token}`)).status, 409);
    assert.equal(await h.sessionWorkspace(otherSession.token), 'ws_personal_2');

    // An expired grant no longer selects the workspace.
    const lateSession = await freshSession();
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 31 * 60 * 1000 });
    assert.equal((await h.html(relative(resume.href), `${SESSION_COOKIE_NAME}=${lateSession.token}`)).status, 409);
    t.mock.timers.reset();
    assert.equal(await h.sessionWorkspace(lateSession.token), 'ws_personal');
    assert.equal(h.tickets.length, 0);
  });

  it('adopts a silent proof only for the same user and otherwise keeps silent sign-in unchanged', async () => {
    const h = await harness();
    const cookie = `${SESSION_COOKIE_NAME}=${h.original.token}`;
    const start = (returnTo: string) => h.authorize(`/auth/login?prompt=none&returnTo=${encodeURIComponent(returnTo)}`, cookie);

    // Another OpenDesign account in the identity provider: the existing session is not given its proof.
    h.idp.subject = 'auth-user-2';
    const other = await start('/explore');
    const otherResult = await h.callback(`code=ok&state=${encodeURIComponent(other.state)}`, [cookie, ...other.attemptCookies]);
    assert.equal(otherResult.headers.get('location'), '/explore?od_sso=miss');
    assert.equal(await h.cache.get(oneTapSessionProofCacheKey(h.original.tokenHash)), null);

    // The same account without a proof claim: the same landing, nothing stored.
    h.idp.subject = SUB;
    h.idp.proof = null;
    const noClaim = await start('/explore');
    const noClaimResult = await h.callback(`code=ok&state=${encodeURIComponent(noClaim.state)}`, [cookie, ...noClaim.attemptCookies]);
    assert.equal(noClaimResult.headers.get('location'), '/explore');
    assert.equal(cookieValue(noClaimResult, SESSION_COOKIE_NAME), null);
    assert.equal(await h.cache.get(oneTapSessionProofCacheKey(h.original.tokenHash)), null);

    // The same account with a claim: the same landing, and the proof is stored on the existing session.
    h.idp.proof = 'fresh-proof';
    const same = await start('/explore');
    const sameResult = await h.callback(`code=ok&state=${encodeURIComponent(same.state)}`, [cookie, ...same.attemptCookies]);
    assert.equal(sameResult.headers.get('location'), '/explore');
    assert.equal(cookieValue(sameResult, SESSION_COOKIE_NAME), null);
    assert.equal(await h.cache.get(oneTapSessionProofCacheKey(h.original.tokenHash)), 'fresh-proof');
  });

  it('keeps JSON callers on a 401 whose loginUrl returns to the original target and workspace', async () => {
    const h = await harness();
    const response = await h.app.request(h.manageSubscription, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${h.original.token}` },
    });
    assert.equal(response.status, 401);
    const body = await response.json() as { code: string; loginUrl: string };
    assert.equal(body.code, 'REAUTH_REQUIRED');
    const login = new URL(body.loginUrl, ORIGIN);
    assert.equal(login.searchParams.get('prompt'), 'login');
    const resume = new URL(login.searchParams.get('returnTo')!, ORIGIN);
    assert.equal(resume.pathname, '/auth/upgrade-handoff');
    assert.equal(resume.searchParams.get('targetPath'), '/dashboard');
    assert.equal(resume.searchParams.get('expectedExternalWorkspaceId'), 'ws_team');
    assert.equal(sha256Hex(h.original.token), h.original.tokenHash);
  });

  it('preserves the active team workspace on interactive callback when the browser sends an existing same-user session cookie (OPEND-8380)', async () => {
    const h = await harness();
    const cookie = `${SESSION_COOKIE_NAME}=${h.original.token}`;
    const silentLogin = (await h.html(h.manageSubscription, cookie)).headers.get('location')!;
    const silent = await h.authorize(silentLogin, cookie);
    const miss = await h.callback(`error=login_required&state=${encodeURIComponent(silent.state)}`, [cookie, ...silent.attemptCookies]);
    const hostedLogin = (await h.html(miss.headers.get('location')!, cookie)).headers.get('location')!;
    const interactive = await h.authorize(hostedLogin, cookie);

    // Real browsers send the existing SameSite=Lax `om_session` cookie on top-level GET /auth/callback.
    const signedIn = await h.callback(
      `code=ok&state=${encodeURIComponent(interactive.state)}`,
      [cookie, ...interactive.attemptCookies],
    );
    const newToken = cookieValue(signedIn, SESSION_COOKIE_NAME)!;
    assert.ok(newToken);
    assert.equal(
      await h.sessionWorkspace(newToken),
      'ws_team',
      'same-user interactive callback must keep the active team workspace instead of resetting concurrent tabs to personal',
    );

    const billing = await h.html(signedIn.headers.get('location')!, `${SESSION_COOKIE_NAME}=${newToken}`);
    assert.equal(billing.status, 302);
    const target = new URL(h.tickets.at(-1)!.targetPath, CONSOLE);
    assert.equal(target.searchParams.get('workspaceId'), 'ws_team');
    assert.equal(await h.sessionWorkspace(newToken), 'ws_team');
  });

  it('forwards aligned checkout plan and interval parameters alongside od_placement_id', async () => {
    const h = await harness();
    await h.cache.set(oneTapSessionProofCacheKey(h.original.tokenHash), 'fresh-proof', 3600);
    const cookie = `${SESSION_COOKIE_NAME}=${h.original.token}`;
    const url = '/auth/upgrade-handoff?billing=plan&plan=plus&plan_id=plus&interval=monthly&billing_interval=monthly&billing_cycle=monthly&checkout=auto&od_placement_id=cloud_web__balance_gate__super_agent__all__e07_plus_monthly';
    const res = await h.html(url, cookie);
    assert.equal(res.status, 302);
    const target = new URL(h.tickets.at(-1)!.targetPath, CONSOLE);
    assert.equal(target.searchParams.get('plan'), 'plus');
    assert.equal(target.searchParams.get('plan_id'), 'plus');
    assert.equal(target.searchParams.get('interval'), 'monthly');
    assert.equal(target.searchParams.get('billing_interval'), 'monthly');
    assert.equal(target.searchParams.get('billing_cycle'), 'monthly');
    assert.equal(target.searchParams.get('checkout'), 'auto');
    assert.equal(target.searchParams.get('od_placement_id'), 'cloud_web__balance_gate__super_agent__all__e07_plus_monthly');
  });
});
