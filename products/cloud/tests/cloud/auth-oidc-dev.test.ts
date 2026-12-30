import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { SignJWT, createLocalJWKSet, exportJWK } from 'jose';
import {
  DEFAULT_PAT_SCOPES,
  PAT_SCOPES,
  hasScope,
} from '../../src/contracts/auth.ts';
import { SILENT_SESSION_COOKIE_NAME, amrPilotSessionCacheKey } from '../../src/auth/session.ts';
import { parseConfig, type AppConfig } from '../../src/infra/config.ts';
import {
  InMemoryAuthCache,
  InMemoryAuthStore,
  OidcService,
  SESSION_COOKIE_NAME,
  buildOAuth21Config,
  createAuthMiddleware,
  createAuthRoutes,
  createBrowserSession,
  createMcpBearerAuthMiddleware,
  createPat,
  exchangeOAuthToken,
  generatePkcePair,
  getAuthContext,
  oidcEndSessionOnLogoutCacheKey,
  oidcIdTokenCacheKey,
  registerOAuthClient,
  requireScope,
  revokeOAuthToken,
  sha256Hex,
  verifyPat,
  type AuthEnv,
} from '../../src/auth/index.ts';

// ---------------------------------------------------------------------------
// Test Config & Ephemeral RSA Keypair Helpers (Zero Static Keys on Disk!)
// ---------------------------------------------------------------------------

function makeConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
  return parseConfig({
    APP_PRODUCT: 'openmotion',
    NODE_ENV: 'test',
    WORKER_ROLE: 'api',
    APP_PUBLIC_ORIGIN: 'https://motion.example.test',
    AUTH_MODE: 'oidc',
    PAT_AUTH_ENABLED: 'true',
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

async function createEphemeralOidcFixture() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicJwk = await exportJWK(publicKey);
  const kid = 'ephemeral-test-kid-1';
  publicJwk.kid = kid;
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';
  const jwks = createLocalJWKSet({ keys: [publicJwk] });

  async function signJwt(
    claims: Record<string, unknown>,
    options: { issuer?: string; audience?: string; expiresIn?: string } = {},
  ): Promise<string> {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid })
      .setIssuedAt()
      .setIssuer(options.issuer ?? 'https://idp.example.test')
      .setAudience(options.audience ?? 'openmotion-cloud-client')
      .setExpirationTime(options.expiresIn ?? '1h')
      .sign(privateKey);
  }

  return { jwks, signJwt };
}

function extractCookieValue(setCookieHeaders: string[], name: string): string | null {
  for (const header of setCookieHeaders) {
    const match = new RegExp(`^${name}=([^;]+)`).exec(header.trim());
    if (match) return decodeURIComponent(match[1]);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Test Suites
// ---------------------------------------------------------------------------

describe('AUTH_MODE=dev Auto-Provisioning & /mcp Bearer Isolation', () => {
  it('auto-provisions deterministic dev tenant for browser API and enforces DEV_PAT / no-cookie rules on /mcp', async () => {
    const config = makeConfig({
      APP_PUBLIC_ORIGIN: 'http://127.0.0.1:4173',
      AUTH_MODE: 'dev',
      DEV_PAT: 'om_pat_devlocal_123456789012345678901234',
    });
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache }));
    app.post('/mcp', createMcpBearerAuthMiddleware({ config, store, cache }), (c) => {
      const auth = getAuthContext(c);
      return c.json({ ok: true, workspaceId: auth.workspaceId, authMethod: auth.authMethod });
    });

    // Browser API auto-provisions deterministic DEV_WORKSPACE_ID + DEV_USER_ID
    const meRes = await app.request('/auth/me');
    assert.equal(meRes.status, 200);
    const me = (await meRes.json()) as {
      authMode: string;
      authMethod: string;
      activeWorkspaceId: string;
      user: { id: string };
    };
    assert.equal(me.authMode, 'dev');
    assert.equal(me.authMethod, 'dev_bypass');
    assert.equal(me.activeWorkspaceId, config.DEV_WORKSPACE_ID);
    assert.equal(me.user.id, config.DEV_USER_ID);

    // /mcp accepts DEV_PAT Bearer token
    const devPatRes = await app.request('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.DEV_PAT}` },
    });
    assert.equal(devPatRes.status, 200);

    // /mcp rejects invalid Bearer token even in dev mode
    const badBearer = await app.request('/mcp', {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-token' },
    });
    assert.equal(badBearer.status, 401);
    assert.match(
      badBearer.headers.get('www-authenticate') ?? '',
      /resource_metadata="http:\/\/127\.0\.0\.1:4173\/\.well-known\/oauth-protected-resource\/mcp"/,
    );

    // /mcp NEVER accepts browser om_session cookie even in dev mode
    const session = await createBrowserSession(store, {
      userId: config.DEV_USER_ID,
      workspaceId: config.DEV_WORKSPACE_ID,
    });
    const cookieOnMcp = await app.request('/mcp', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
    });
    assert.equal(cookieOnMcp.status, 401);
  });
});

describe('AUTH_MODE=oidc Authorization Code + PKCE, Browser Sessions, CSRF & JWKS Bearer', () => {
  it('resolves the verified OIDC subject in AMR before issuing a browser session', async t => {
    const serviceToken = 'dummy-service-token-'.repeat(2);
    const config = makeConfig({
      AMR_API_INTERNAL_URL: 'https://amr.example.test',
      OPENGAME_INTERNAL_API_TOKEN: serviceToken,
    });
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const { jwks, signJwt } = await createEphemeralOidcFixture();
    let nonce = '';
    let status = 'inactive';
    let responseStatus = 200;
    const reasons: string[] = [];
    t.mock.method(process.stderr, 'write', (line: string) => {
      if (line.includes('oidc_client_failure')) reasons.push(JSON.parse(line).reason);
      return true;
    });

    const resolve = t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
      assert.equal(url.href, 'https://amr.example.test/api/internal/opengame/resolve-identity');
      assert.equal(init.method, 'POST');
      assert.equal(new Headers(init.headers).get('x-opengame-service-token'), serviceToken);
      assert.deepEqual(JSON.parse(String(init.body)), { authUserId: 'verified-subject' });
      return Response.json({ actor: 'amr-actor', workspace: 'amr-default-workspace', status }, { status: responseStatus });
    });
    const oidc = new OidcService({
      issuer: 'https://idp.example.test',
      clientId: 'openmotion-cloud-client',
      clientSecret: 'dummy-oidc-secret',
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
      fetcher: async () => Response.json({
        id_token: await signJwt({ sub: 'verified-subject', email: 'pilot@example.test', nonce }),
      }),
    }, cache);
    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache, oidc }));
    const login = async (accept?: string) => {
      const redirect = await app.request('/auth/login?returnTo=/studio');
      const authorize = new URL(redirect.headers.get('location')!);
      nonce = authorize.searchParams.get('nonce')!;
      const tx = extractCookieValue(redirect.headers.getSetCookie(), 'om_oidc_tx')!;
      return app.request(`/auth/callback?code=dummy&state=${authorize.searchParams.get('state')}`, {
        headers: { Cookie: `om_oidc_tx=${encodeURIComponent(tx)}`, ...(accept ? { Accept: accept } : {}) },
      });
    };

    const denied = await login();
    assert.equal(denied.status, 403);
    assert.equal(extractCookieValue(denied.headers.getSetCookie(), SESSION_COOKIE_NAME), null);
    // A browser whose account AMR rejects is sent back to the identity provider's sign-in page, keeping its destination
    // (OPEND-6602).
    const deniedPage = await login('text/html');
    assert.equal(deniedPage.status, 403);
    assert.match(deniedPage.headers.get('content-type') ?? '', /^text\/html/);
    assert.equal(extractCookieValue(deniedPage.headers.getSetCookie(), SESSION_COOKIE_NAME), null);
    assert.ok(deniedPage.headers.getSetCookie().some((cookie) => cookie.startsWith('om_oidc_tx=;') && cookie.includes('Max-Age=0')));
    assert.match(await deniedPage.text(), /href="\/auth\/login\?prompt=login&amp;returnTo=%2Fstudio&amp;hook_id=other_hook&amp;entry_id=[a-f0-9-]{36}"/);
    responseStatus = 404;
    const missing = await login();
    assert.equal(missing.status, 403);
    assert.equal(extractCookieValue(missing.headers.getSetCookie(), SESSION_COOKIE_NAME), null);
    responseStatus = 503;
    const unavailable = await login();
    assert.equal(unavailable.status, 503);
    assert.equal(extractCookieValue(unavailable.headers.getSetCookie(), SESSION_COOKIE_NAME), null);
    assert.deepEqual(reasons, Array(4).fill('identity_failed'));

    responseStatus = 200;
    status = 'active';
    const accepted = await login();
    assert.equal(accepted.status, 302, await accepted.clone().text());
    assert.equal(resolve.mock.callCount(), 5);
    const session = extractCookieValue(accepted.headers.getSetCookie(), SESSION_COOKIE_NAME);
    assert.ok(session);
    const key = amrPilotSessionCacheKey(sha256Hex(session));
    assert.deepEqual(JSON.parse((await cache.get(key))!), {
      actor: 'amr-actor',
      workspace: 'amr-default-workspace',
    });
    const logout = await app.request('/auth/logout', {
      method: 'POST',
      headers: { Origin: config.APP_PUBLIC_ORIGIN, Cookie: `${SESSION_COOKIE_NAME}=${session}` },
    });
    assert.ok(logout.ok);
    assert.equal(await cache.get(key), null);
  });

  it('completes OIDC Auth Code + PKCE login, sets Secure HttpOnly cookie, enforces CSRF Origin, and revokes authoritatively on logout', async () => {
    const config = makeConfig();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const { jwks, signJwt } = await createEphemeralOidcFixture();

    let capturedCodeVerifier = '';
    let capturedNonce = '';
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
          end_session_endpoint: 'https://idp.example.test/logout',
        },
        jwks,
        fetcher: async (_url, init) => {
          const body = new URLSearchParams(String(init?.body ?? ''));
          capturedCodeVerifier = body.get('code_verifier') ?? '';
          const idToken = await signJwt({
            sub: 'opendesign-user-42',
            email: 'alice@example.test',
            name: 'Alice Motion',
            nonce: capturedNonce,
          });
          return new Response(JSON.stringify({ id_token: idToken, access_token: 'ext_at' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      },
      cache,
    );

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache, oidc }));
    app.post('/mcp', createMcpBearerAuthMiddleware({ config, store, cache, oidc }), (c) => {
      const auth = getAuthContext(c);
      return c.json({ ok: true, userId: auth.userId, authMethod: auth.authMethod });
    });

    // Step 1: Start login -> redirects to IdP with S256 PKCE + state + nonce + HttpOnly tx cookie
    const loginRes = await app.request('/auth/login?returnTo=/projects');
    assert.equal(loginRes.status, 302);
    const location = new URL(loginRes.headers.get('location')!);
    assert.equal(location.origin, 'https://idp.example.test');
    assert.equal(location.searchParams.get('code_challenge_method'), 'S256');
    const state = location.searchParams.get('state')!;
    capturedNonce = location.searchParams.get('nonce')!;
    const setCookies = loginRes.headers.getSetCookie();
    const txCookie = extractCookieValue(setCookies, 'om_oidc_tx');
    assert.ok(txCookie);

    // Step 2: Callback exchanges code + PKCE verifier, verifies id_token via JWKS, creates PG session
    const cbRes = await app.request(`/auth/callback?code=auth-code-123&state=${encodeURIComponent(state)}`, {
      headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` },
    });
    assert.equal(cbRes.status, 302);
    assert.equal(cbRes.headers.get('location'), '/projects');
    assert.ok(capturedCodeVerifier.length >= 43);

    const sessionCookies = cbRes.headers.getSetCookie();
    const rawSessionCookieHeader = sessionCookies.find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`))!;
    assert.ok(rawSessionCookieHeader.includes('HttpOnly'));
    assert.ok(rawSessionCookieHeader.includes('SameSite=Lax'));
    assert.ok(rawSessionCookieHeader.includes('Secure'));
    const sessionToken = extractCookieValue(sessionCookies, SESSION_COOKIE_NAME)!;

    // Step 3: Authenticated /auth/me works via cookie
    const meRes = await app.request('/auth/me', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    });
    assert.equal(meRes.status, 200);
    const me = (await meRes.json()) as {
      user: { email: string; displayName: string };
      authMethod: string;
    };
    assert.equal(me.authMethod, 'session_cookie');
    assert.equal(me.user.email, 'alice@example.test');
    assert.equal(me.user.displayName, 'Alice Motion');

    // Step 4: Browser cookie is STRICTLY REJECTED on /mcp with RFC 9728 WWW-Authenticate
    const mcpCookieRes = await app.request('/mcp', {
      method: 'POST',
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    });
    assert.equal(mcpCookieRes.status, 401);
    assert.match(
      mcpCookieRes.headers.get('www-authenticate') ?? '',
      /resource_metadata="https:\/\/motion\.example\.test\/\.well-known\/oauth-protected-resource\/mcp"/,
    );

    // Step 5: Direct OIDC Bearer JWT verified via JWKS works on /mcp
    const directJwt = await signJwt({
      sub: 'opendesign-user-42',
      email: 'alice@example.test',
      name: 'Alice Motion',
    });
    const mcpJwtRes = await app.request('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${directJwt}` },
    });
    assert.equal(mcpJwtRes.status, 200);
    assert.equal(((await mcpJwtRes.json()) as { authMethod: string }).authMethod, 'oidc_jwt');

    // Step 5b: Direct OIDC Bearer JWT validates X-OpenMotion-Workspace-Id strictly (400 invalid UUID, 403 non-member)
    const invalidWsRes = await app.request('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${directJwt}`,
        'X-OpenMotion-Workspace-Id': 'not-a-uuid',
      },
    });
    assert.equal(invalidWsRes.status, 400);
    assert.equal(((await invalidWsRes.json()) as { code: string }).code, 'INVALID_ARGUMENT');

    const foreignWsRes = await app.request('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${directJwt}`,
        'X-OpenMotion-Workspace-Id': randomUUID(),
      },
    });
    assert.equal(foreignWsRes.status, 403);
    assert.equal(((await foreignWsRes.json()) as { code: string }).code, 'WORKSPACE_FORBIDDEN');

    // Brand-new OIDC user specifying an unowned workspace UUID must also be rejected with 403 (never auto-provisioned into wrong workspace)
    const brandNewJwt = await signJwt({
      sub: 'opendesign-brand-new-99',
      email: 'bob@example.test',
      name: 'Bob New',
    });
    const brandNewForbidden = await app.request('/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${brandNewJwt}`,
        'X-OpenMotion-Workspace-Id': randomUUID(),
      },
    });
    assert.equal(brandNewForbidden.status, 403);
    assert.equal(((await brandNewForbidden.json()) as { code: string }).code, 'WORKSPACE_FORBIDDEN');
    assert.equal(await store.findUserByOidcSub('opendesign-brand-new-99'), null);

    // Step 6: CSRF Origin defense blocks cross-origin and null-origin cookie mutations
    const badOriginLogout = await app.request('/auth/logout', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        Origin: 'https://evil.example.net',
      },
    });
    assert.equal(badOriginLogout.status, 403);

    const nullOriginPat = await app.request('/motion-api/tokens', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        Origin: 'null',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'csrf-attempt' }),
    });
    assert.equal(nullOriginPat.status, 403);

    // Step 7: Same-origin logout revokes session authoritatively and evicts Redis cache immediately
    const logoutRes = await app.request('/auth/logout', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        Origin: 'https://motion.example.test',
      },
    });
    assert.equal(logoutRes.status, 200);
    const logoutBody = (await logoutRes.json()) as { ok: boolean; endSessionUrl?: string };
    assert.equal(logoutBody.ok, true);
    assert.equal(logoutBody.endSessionUrl, undefined);

    const afterLogoutMe = await app.request('/auth/me', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    });
    assert.equal(afterLogoutMe.status, 401);
  });

  it('keeps the OpenDesign session on a hosted Studio logout, and ends it server-side only for desktop-client sessions (OPEND-6189 / OPEND-5726)', async () => {
    const config = makeConfig();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'logout-key-1';
    jwk.alg = 'RS256';
    jwk.use = 'sig';

    let currentNonce = '';
    let issuedIdToken = '';
    const endSessionRequests: URL[] = [];
    let endSessionStatus = 200;

    const oidc = new OidcService(
      {
        issuer: 'https://idp.example.test',
        clientId: 'openmotion-web',
        clientSecret: 'super-secret-client',
        callbackUrl: 'https://motion.example.test/auth/callback',
        scopes: 'openid profile email',
        claimSub: 'sub',
        claimEmail: 'email',
        claimName: 'name',
        discovery: {
          issuer: 'https://idp.example.test',
          authorization_endpoint: 'https://idp.example.test/authorize',
          token_endpoint: 'https://idp.example.test/token',
          jwks_uri: 'https://idp.example.test/jwks',
          end_session_endpoint: 'https://idp.example.test/oauth2/end-session',
        },
        jwks: createLocalJWKSet({ keys: [jwk] }),
        fetcher: async (input) => {
          const url = new URL(String(input));
          if (url.pathname === '/token') {
            issuedIdToken = await new SignJWT({
              sub: 'opendesign-logout-user',
              email: 'logout@example.test',
              name: 'Logout User',
              nonce: currentNonce,
              sid: 'upstream-session-1',
            })
              .setProtectedHeader({ alg: 'RS256', kid: 'logout-key-1' })
              .setIssuer('https://idp.example.test')
              .setAudience('openmotion-web')
              .setIssuedAt()
              .setExpirationTime('10m')
              .sign(privateKey);
            return new Response(
              JSON.stringify({ id_token: issuedIdToken, access_token: 'opaque' }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          if (url.pathname === '/oauth2/end-session') {
            endSessionRequests.push(url);
            return new Response(null, { status: endSessionStatus });
          }
          return new Response('not found', { status: 404 });
        },
      },
      cache,
    );

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache, oidc }));

    async function loginAndGetSession() {
      const loginRes = await app.request('/auth/login?returnTo=/explore');
      const authUrl = new URL(loginRes.headers.get('location')!);
      currentNonce = authUrl.searchParams.get('nonce')!;
      const txCookie = extractCookieValue(loginRes.headers.getSetCookie(), 'om_oidc_tx')!;
      const cbRes = await app.request(
        `/auth/callback?code=code-1&state=${encodeURIComponent(authUrl.searchParams.get('state')!)}`,
        { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` } },
      );
      assert.equal(cbRes.status, 302);
      return extractCookieValue(cbRes.headers.getSetCookie(), SESSION_COOKIE_NAME)!;
    }

    // 1. A hosted Studio logout revokes the local session and drops the cached id_token, but keeps the
    //    OpenDesign session: the OpenDesign website stays signed in (OPEND-6189 REQ-03).
    const session0 = await loginAndGetSession();
    const logout0 = await app.request('/auth/logout', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${session0}`,
        Origin: 'https://motion.example.test',
      },
    });
    assert.equal(logout0.status, 200);
    assert.deepEqual(await logout0.json(), { ok: true });
    assert.equal(endSessionRequests.length, 0);
    assert.equal(await cache.get(oidcIdTokenCacheKey(session0)), null);
    const afterLogout0 = await app.request('/auth/me', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session0}` },
    });
    assert.equal(afterLogout0.status, 401);

    // 2. A desktop-client session (marked by the desktop handoff exchange) still ends the upstream session
    //    server-side with id_token_hint and never exposes an endSessionUrl to the client (OPEND-5726).
    const session1 = await loginAndGetSession();
    const idToken1 = issuedIdToken;
    await cache.set(oidcEndSessionOnLogoutCacheKey(session1), '1', 600);
    const logout1 = await app.request('/auth/logout', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${session1}`,
        Origin: 'https://motion.example.test',
      },
    });
    assert.equal(logout1.status, 200);
    const body1 = (await logout1.json()) as { ok: boolean; endSessionUrl?: string };
    assert.equal(body1.ok, true);
    assert.equal(body1.endSessionUrl, undefined);
    assert.equal(endSessionRequests.length, 1);
    assert.equal(endSessionRequests[0]!.searchParams.get('id_token_hint'), idToken1);
    assert.equal(endSessionRequests[0]!.searchParams.get('client_id'), 'openmotion-web');
    assert.equal(await cache.get(oidcEndSessionOnLogoutCacheKey(session1)), null);

    // 3. Upstream end-session failure does NOT fail local logout or return a broken browser redirect.
    endSessionStatus = 500;
    const session2 = await loginAndGetSession();
    await cache.set(oidcEndSessionOnLogoutCacheKey(session2), '1', 600);
    const logout2 = await app.request('/auth/logout', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${session2}`,
        Origin: 'https://motion.example.test',
      },
    });
    assert.equal(logout2.status, 200);
    assert.deepEqual(await logout2.json(), { ok: true });
    assert.equal(endSessionRequests.length, 2);
    const afterLogout2 = await app.request('/auth/me', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session2}` },
    });
    assert.equal(afterLogout2.status, 401);
  });
});

describe('PAT Lifecycle & Strict Scope Non-Escalation', () => {
  it('hashes PAT with SHA-256, uses #11 default scopes, and NEVER elevates a restricted owner PAT', async () => {
    const config = makeConfig();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const seeded = store.seedWorkspace({ role: 'owner', displayName: 'Owner Alice' });

    const ownerBrowserAuth = {
      workspaceId: seeded.workspace.id,
      userId: seeded.user.id,
      role: 'owner' as const,
      scopes: [...PAT_SCOPES],
      authMode: 'oidc' as const,
      authMethod: 'session_cookie' as const,
    };

    // Default PAT gets exact #11 default scopes (excluding workspace:admin)
    const defaultPat = await createPat(store, ownerBrowserAuth, { name: 'CI Default' });
    assert.match(defaultPat.token, /^om_pat_[a-f0-9]{8}_[A-Za-z0-9_-]+$/);
    assert.deepEqual(defaultPat.scopes, [...DEFAULT_PAT_SCOPES]);
    assert.equal(defaultPat.scopes.includes('workspace:admin'), false);

    // Raw secret is NEVER persisted — only SHA-256 hash
    const storedRow = store.pats.get(defaultPat.id)!;
    assert.equal(storedRow.tokenHash, sha256Hex(defaultPat.token));
    assert.notEqual(storedRow.tokenHash, defaultPat.token);

    // Restricted PAT owned by an `owner` with ONLY `projects:read` MUST NOT escalate
    const restrictedPat = await createPat(store, ownerBrowserAuth, {
      name: 'Read Only Audit',
      scopes: ['projects:read'],
    });
    const verifiedRestricted = await verifyPat(store, restrictedPat.token, {
      authMode: 'oidc',
      cache,
    });
    assert.ok(verifiedRestricted);
    assert.equal(verifiedRestricted.role, 'owner');
    assert.equal(hasScope(verifiedRestricted, 'projects:read'), true);
    assert.equal(hasScope(verifiedRestricted, 'projects:write'), false);
    assert.equal(hasScope(verifiedRestricted, 'workspace:admin'), false);

    // Verify Hono middleware rejects restricted PAT on protected route
    const app = new Hono<AuthEnv>();
    app.use('/protected/*', createAuthMiddleware({ config, store, cache }));
    app.post('/protected/admin', requireScope('workspace:admin'), (c) => c.json({ ok: true }));
    app.get('/protected/read', requireScope('projects:read'), (c) => c.json({ ok: true }));

    const readOk = await app.request('/protected/read', {
      headers: { Authorization: `Bearer ${restrictedPat.token}` },
    });
    assert.equal(readOk.status, 200);

    const adminBlocked = await app.request('/protected/admin', {
      method: 'POST',
      headers: { Authorization: `Bearer ${restrictedPat.token}` },
    });
    assert.equal(adminBlocked.status, 403);
    assert.equal(((await adminBlocked.json()) as { code: string }).code, 'INSUFFICIENT_SCOPE');

    // Live demotion to viewer immediately strips write scopes from an existing default PAT
    store.setRole(seeded.workspace.id, seeded.user.id, 'viewer');
    const afterDemotion = await verifyPat(store, defaultPat.token, { authMode: 'oidc', cache });
    assert.ok(afterDemotion);
    assert.equal(hasScope(afterDemotion, 'projects:read'), true);
    assert.equal(hasScope(afterDemotion, 'projects:write'), false);
    assert.equal(hasScope(afterDemotion, 'exports:write'), false);
  });
});

describe('OAuth 2.1 Proxy & Delegated Modes (RFC 9728, RFC 8414, DCR, PKCE S256, Rotation, Revoke)', () => {
  it('keeps OpenDesign image upload consent in Chinese regardless of Accept-Language', async () => {
    const config = makeConfig({ APP_PRODUCT: 'opengame', MCP_OAUTH_MODE: 'proxy' });
    const store = new InMemoryAuthStore();
    const { user, workspace } = store.seedWorkspace({ role: 'editor' });
    const session = await createBrowserSession(store, { userId: user.id, workspaceId: workspace.id });
    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache: new InMemoryAuthCache() }));

    const redirectUri = 'https://chatgpt.com/connector_platform_oauth_redirect';
    const registration = await app.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'Test Client', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' }),
    });
    assert.equal(registration.status, 201);
    const client = (await registration.json()) as { client_id: string };
    const query = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: redirectUri,
      response_type: 'code',
      code_challenge: generatePkcePair().codeChallenge,
      code_challenge_method: 'S256',
      scope: 'mcp:tools assets:write',
      resource: 'https://motion.example.test/mcp',
    });

    for (const language of ['en-US,en;q=0.9,zh-CN;q=0.8', 'zh-CN', undefined]) {
      const headers = new Headers({ Cookie: `${SESSION_COOKIE_NAME}=${session.token}` });
      if (language) headers.set('Accept-Language', language);
      const response = await app.request(`/oauth/authorize?${query}`, { headers });
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.doesNotMatch(html, /Upload images to this workspace|Images use workspace storage/, language);
      assert.match(html, /上传图片到此工作区的素材库/, language);
      assert.match(html, /上传的图片会占用工作区存储空间，在团队工作区中默认对团队可见。不支持动态 WebP。GIF 最多 120 帧，所有帧合计不超过 6400 万像素。/, language);
    }
  });

  it('completes full DCR -> PKCE authorize -> token exchange -> refresh rotation -> revocation flow', async () => {
    const config = makeConfig({ MCP_OAUTH_MODE: 'proxy' });
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const seeded = store.seedWorkspace({ role: 'editor', displayName: 'Editor Bob' });
    const session = await createBrowserSession(store, {
      userId: seeded.user.id,
      workspaceId: seeded.workspace.id,
    });

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache }));
    app.post('/mcp', createMcpBearerAuthMiddleware({ config, store, cache }), (c) => {
      const auth = getAuthContext(c);
      return c.json({
        workspaceId: auth.workspaceId,
        scopes: auth.scopes,
        authMethod: auth.authMethod,
      });
    });

    // RFC 9728 Protected Resource Metadata
    const prmRes = await app.request('/.well-known/oauth-protected-resource/mcp');
    assert.equal(prmRes.status, 200);
    const prm = (await prmRes.json()) as { resource: string; authorization_servers: string[] };
    assert.equal(prm.resource, 'https://motion.example.test/mcp');
    assert.deepEqual(prm.authorization_servers, ['https://motion.example.test']);

    // RFC 8414 Authorization Server Metadata
    const asmRes = await app.request('/.well-known/oauth-authorization-server');
    assert.equal(asmRes.status, 200);
    const asm = (await asmRes.json()) as {
      code_challenge_methods_supported: string[];
      registration_endpoint: string;
    };
    assert.deepEqual(asm.code_challenge_methods_supported, ['S256']);
    assert.equal(asm.registration_endpoint, 'https://motion.example.test/oauth/register');

    // RFC 7591 DCR rejects non-HTTPS non-loopback redirect URI
    const badDcr = await app.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Unsafe Client',
        redirect_uris: ['http://evil.example.com/callback'],
      }),
    });
    assert.equal(badDcr.status, 400);

    // Valid DCR registration
    const dcrRes = await app.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'ChatGPT Cloud',
        redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
        token_endpoint_auth_method: 'none',
      }),
    });
    assert.equal(dcrRes.status, 201);
    const client = (await dcrRes.json()) as { client_id: string };
    assert.ok(client.client_id.startsWith('om_client_'));

    // PKCE S256 Authorization GET -> Consent HTML -> POST approve
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const authQuery = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      response_type: 'code',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      scope: 'mcp:tools projects:read',
      state: 'st-xyz',
      resource: 'https://motion.example.test/mcp',
    });

    const guest = await app.request(`/oauth/authorize?${authQuery}`);
    const login = new URL(guest.headers.get('location')!, config.APP_PUBLIC_ORIGIN);
    assert.equal(login.searchParams.get('hook_id'), 'cli_login');
    assert.match(login.searchParams.get('entry_id')!, /^[a-f0-9-]{36}$/);
    assert.equal(login.searchParams.get('returnTo'), `/oauth/authorize?${authQuery}`);

    const consentRes = await app.request(`/oauth/authorize?${authQuery.toString()}`, {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${session.token}` },
    });
    assert.equal(consentRes.status, 200);
    const consentHtml = await consentRes.text();
    const switchHref = consentHtml.match(/class="ui-text-link switch-link" href="([^"]+)"/)?.[1];
    assert.ok(switchHref);
    const switchLogin = new URL(switchHref.replaceAll('&amp;', '&'), config.APP_PUBLIC_ORIGIN);
    assert.equal(switchLogin.searchParams.get('switch'), '1');
    assert.equal(switchLogin.searchParams.get('hook_id'), 'cli_login');
    assert.notEqual(switchLogin.searchParams.get('entry_id'), login.searchParams.get('entry_id'));
    const consentTokenMatch = /name="consent_token" value="([^"]+)"/.exec(consentHtml);
    assert.ok(consentTokenMatch);

    // Omitting consent_token when cache is active MUST be rejected (prevents CSRF bypass)
    const missingConsentBody = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      response_type: 'code',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      scope: 'mcp:tools projects:read',
      state: 'st-xyz',
      resource: 'https://motion.example.test/mcp',
      decision: 'approve',
    });
    const missingConsentRes = await app.request('/oauth/authorize', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
        Origin: 'https://motion.example.test',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: missingConsentBody.toString(),
    });
    assert.equal(missingConsentRes.status, 400);

    const approveBody = new URLSearchParams({
      consent_token: consentTokenMatch[1],
      client_id: client.client_id,
      redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
      response_type: 'code',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      scope: 'mcp:tools projects:read',
      state: 'st-xyz',
      resource: 'https://motion.example.test/mcp',
      decision: 'approve',
    });

    const approveRes = await app.request('/oauth/authorize', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
        Origin: 'https://motion.example.test',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: approveBody.toString(),
    });
    assert.equal(approveRes.status, 302);
    const redirectUrl = new URL(approveRes.headers.get('location')!);
    const authCode = redirectUrl.searchParams.get('code')!;
    assert.equal(redirectUrl.searchParams.get('state'), 'st-xyz');
    assert.ok(authCode.length > 20);

    // Replaying the same single-use consent_token MUST fail with 400
    const replayConsentRes = await app.request('/oauth/authorize', {
      method: 'POST',
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${session.token}`,
        Origin: 'https://motion.example.test',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: approveBody.toString(),
    });
    assert.equal(replayConsentRes.status, 400);

    // Wrong PKCE verifier fails (and single-use code is consumed!)
    // First test fresh code with valid verifier:
    const tokenRes = await app.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: authCode,
        redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
        client_id: client.client_id,
        code_verifier: codeVerifier,
      }).toString(),
    });
    assert.equal(tokenRes.status, 200);
    const tokens = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      scope: string;
    };
    assert.equal(tokens.scope, 'mcp:tools projects:read');

    // Replaying the same authorization code fails
    const replayRes = await app.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: authCode,
        redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
        client_id: client.client_id,
        code_verifier: codeVerifier,
      }).toString(),
    });
    assert.equal(replayRes.status, 400);

    // Access token authenticates /mcp with exact granted scopes
    const mcpOk = await app.request('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(mcpOk.status, 200);
    const mcpData = (await mcpOk.json()) as {
      authMethod: string;
      scopes: string[];
      workspaceId: string;
    };
    assert.equal(mcpData.authMethod, 'oauth_bearer');
    assert.equal(mcpData.workspaceId, seeded.workspace.id);
    assert.deepEqual(mcpData.scopes, ['mcp:tools', 'projects:read']);

    // Concurrent refresh token rotation race: even when both callers read the same active row
    // simultaneously before revocation, strictly ONE succeeds and the other fails with 400.
    const origFindByRefresh = store.findActiveOAuthTokenByRefreshHash.bind(store);
    let releaseBarrier!: () => void;
    let arrived = 0;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    store.findActiveOAuthTokenByRefreshHash = async (hash) => {
      const found = await origFindByRefresh(hash);
      arrived += 1;
      if (arrived === 2) releaseBarrier();
      await barrier;
      return found;
    };

    const [raceA, raceB] = await Promise.all([
      app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token,
          client_id: client.client_id,
        }).toString(),
      }),
      app.request('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: tokens.refresh_token,
          client_id: client.client_id,
        }).toString(),
      }),
    ]);
    store.findActiveOAuthTokenByRefreshHash = origFindByRefresh;

    const statuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 400]);
    const winnerRes = raceA.status === 200 ? raceA : raceB;
    const rotated = (await winnerRes.json()) as { access_token: string; refresh_token: string };
    assert.notEqual(rotated.access_token, tokens.access_token);

    const oldRefreshReplay = await app.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: tokens.refresh_token,
        client_id: client.client_id,
      }).toString(),
    });
    assert.equal(oldRefreshReplay.status, 400);

    // RFC 7009 revocation immediately invalidates rotated access token on /mcp
    const revokeRes = await app.request('/oauth/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: rotated.access_token }).toString(),
    });
    assert.equal(revokeRes.status, 200);

    const mcpAfterRevoke = await app.request('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${rotated.access_token}` },
    });
    assert.equal(mcpAfterRevoke.status, 401);
  });

  it('revokes every live token of the connection when a rotated refresh token is replayed after the grace window', async () => {
    const config = makeConfig();
    const oauthCfg = buildOAuth21Config(config);
    const store = new InMemoryAuthStore();
    const seeded = store.seedWorkspace({
      email: 'reuse@example.test',
      displayName: 'Reuse',
    });
    const client = await registerOAuthClient(store, {
      client_name: 'Reuse probe',
      redirect_uris: ['http://127.0.0.1:53682/callback'],
    });
    const seedRefresh = async (fill: string) => {
      const refreshToken = `om_ort_${fill.repeat(48)}`;
      await store.createOAuthToken({
        clientId: client.client_id,
        userId: seeded.user.id,
        workspaceId: seeded.workspace.id,
        accessTokenHash: sha256Hex(`om_oat_${fill.repeat(48)}`),
        refreshTokenHash: sha256Hex(refreshToken),
        scope: 'projects:read mcp:tools',
        resource: null,
        accessExpiresAt: new Date(Date.now() + 3600_000),
        refreshExpiresAt: new Date(Date.now() + 86_400_000),
      });
      return refreshToken;
    };
    const refresh = (refreshToken: string) =>
      exchangeOAuthToken(store, oauthCfg, { grantType: 'refresh_token', refreshToken, clientId: client.client_id });
    const isLive = async (accessToken: string) =>
      (await store.findActiveOAuthTokenByAccessHash(sha256Hex(accessToken))) !== null;

    // Explicit revocation (RFC 7009 / disconnect) is not rotation: replaying that token revokes nothing else.
    const explicitlyRevoked = await seedRefresh('e');
    const other = await refresh(await seedRefresh('o'));
    await revokeOAuthToken(store, explicitlyRevoked);
    const explicitRow = [...store.oauthTokens.values()].find(t => t.accessTokenHash === sha256Hex(`om_oat_${'e'.repeat(48)}`));
    explicitRow!.revokedAt = new Date(Date.now() - 31_000);
    await assert.rejects(refresh(explicitlyRevoked), /invalid_grant/);
    assert.equal(await isLive(other.access_token), true);

    const original = await seedRefresh('r');
    const rotated = await refresh(original);
    // A replay inside the grace window (e.g. a concurrent refresh) only fails; the winner stays valid.
    await assert.rejects(refresh(original), /invalid_grant/);
    assert.equal(await isLive(rotated.access_token), true);

    // Outside the window the replay is treated as theft and the connection's live tokens are revoked.
    const originalRow = await store.findOAuthTokenByRefreshHash(sha256Hex(original));
    originalRow!.revokedAt = new Date(Date.now() - 31_000);
    await assert.rejects(refresh(original), /invalid_grant/);
    assert.equal(await isLive(rotated.access_token), false);
    assert.equal(await isLive(other.access_token), false);
    await assert.rejects(refresh(rotated.refresh_token), /invalid_grant/);
  });

  it('advertises external issuer in MCP_OAUTH_MODE=delegated and disables proxy DCR endpoints', async () => {
    const config = makeConfig({
      MCP_OAUTH_MODE: 'delegated',
      OIDC_ISSUER: 'https://auth.open-design.ai',
    });
    const store = new InMemoryAuthStore();
    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store }));

    const prmRes = await app.request('/.well-known/oauth-protected-resource/mcp');
    assert.equal(prmRes.status, 200);
    const prm = (await prmRes.json()) as { authorization_servers: string[] };
    assert.deepEqual(prm.authorization_servers, ['https://auth.open-design.ai']);

    const asmRes = await app.request('/.well-known/oauth-authorization-server');
    assert.equal(asmRes.status, 404);
  });
});

describe('AUTH_MODE=oidc HS256 ID Token Interop (OpenDesign / Vela Better Auth) & Security Guards', () => {
  const VELA_ISSUER = 'https://amr-api.open-design.ai/api/auth';
  const VELA_CLIENT_ID = 'openmotion-first-party';
  const VELA_CLIENT_SECRET = 'vela-hs256-client-secret-minimum-32-chars';

  async function signHs256Jwt(
    claims: Record<string, unknown>,
    options: { secret?: string; issuer?: string; audience?: string } = {},
  ): Promise<string> {
    return new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuedAt()
      .setIssuer(options.issuer ?? VELA_ISSUER)
      .setAudience(options.audience ?? VELA_CLIENT_ID)
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(options.secret ?? VELA_CLIENT_SECRET));
  }

  function makeVelaConfig(overrides: Record<string, string | undefined> = {}): AppConfig {
    return makeConfig({
      OIDC_ISSUER: VELA_ISSUER,
      OIDC_CLIENT_ID: VELA_CLIENT_ID,
      OIDC_CLIENT_SECRET: VELA_CLIENT_SECRET,
      ...overrides,
    });
  }

  it('completes OIDC Auth Code + PKCE using dynamic discovery without jwks_uri and verifies HS256 id_token with RFC 9207 iss', async () => {
    const config = makeVelaConfig();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();

    let discoveredUrl = '';
    let capturedNonce = '';
    let capturedTokenParams: URLSearchParams | null = null;

    const oidc = new OidcService(
      {
        issuer: VELA_ISSUER,
        clientId: VELA_CLIENT_ID,
        clientSecret: VELA_CLIENT_SECRET,
        callbackUrl: 'https://motion.example.test/auth/callback',
        scopes: 'openid profile email',
        claimSub: 'sub',
        claimEmail: 'email',
        claimName: 'name',
        fetcher: async (url, init) => {
          const target = String(url);
          if (target.endsWith('/.well-known/openid-configuration')) {
            discoveredUrl = target;
            return new Response(
              JSON.stringify({
                issuer: VELA_ISSUER,
                authorization_endpoint: `${VELA_ISSUER}/oauth2/authorize`,
                token_endpoint: `${VELA_ISSUER}/oauth2/token`,
                userinfo_endpoint: `${VELA_ISSUER}/oauth2/userinfo`,
                end_session_endpoint: `${VELA_ISSUER}/oauth2/end-session`,
                id_token_signing_alg_values_supported: ['HS256'],
                authorization_response_iss_parameter_supported: true,
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          if (target === `${VELA_ISSUER}/oauth2/token`) {
            capturedTokenParams = new URLSearchParams(String(init?.body ?? ''));
            const idToken = await signHs256Jwt({
              sub: 'vela_user_001',
              email: 'vela.alice@example.test',
              name: 'Alice Vela',
              picture: 'https://cdn.open-design.test/avatar.png',
              sid: 'vela_session_001',
              nonce: capturedNonce,
            });
            return new Response(
              JSON.stringify({ id_token: idToken, access_token: 'opaque_vela_at', token_type: 'Bearer' }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            );
          }
          return new Response('Not Found', { status: 404 });
        },
      },
      cache,
    );

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache, oidc }));

    const loginRes = await app.request('/auth/login?returnTo=/create');
    assert.equal(loginRes.status, 302);
    assert.equal(discoveredUrl, `${VELA_ISSUER}/.well-known/openid-configuration`);
    const authorizeUrl = new URL(loginRes.headers.get('location')!);
    assert.equal(authorizeUrl.origin + authorizeUrl.pathname, `${VELA_ISSUER}/oauth2/authorize`);
    const state = authorizeUrl.searchParams.get('state')!;
    capturedNonce = authorizeUrl.searchParams.get('nonce')!;
    const txCookie = extractCookieValue(loginRes.headers.getSetCookie(), 'om_oidc_tx')!;

    const cbRes = await app.request(
      `/auth/callback?code=vela-code-1&state=${encodeURIComponent(state)}&iss=${encodeURIComponent(VELA_ISSUER)}`,
      { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` } },
    );
    assert.equal(cbRes.status, 302);
    assert.equal(cbRes.headers.get('location'), '/create');
    assert.equal(capturedTokenParams!.get('client_id'), VELA_CLIENT_ID);
    assert.equal(capturedTokenParams!.get('client_secret'), VELA_CLIENT_SECRET);
    assert.equal(capturedTokenParams!.get('redirect_uri'), 'https://motion.example.test/auth/callback');
    assert.ok((capturedTokenParams!.get('code_verifier') ?? '').length >= 43);

    const sessionToken = extractCookieValue(cbRes.headers.getSetCookie(), SESSION_COOKIE_NAME)!;
    const meRes = await app.request('/auth/me', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionToken}` },
    });
    assert.equal(meRes.status, 200);
    const me = (await meRes.json()) as {
      authenticated: boolean;
      user: { email: string; displayName: string };
    };
    assert.equal(me.authenticated, true);
    assert.equal(me.user.email, 'vela.alice@example.test');
    assert.equal(me.user.displayName, 'Alice Vela');
  });

  it('signs in silently with prompt=none and returns quietly with od_sso=miss when no OpenDesign session exists', async t => {
    const config = makeVelaConfig();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    let capturedNonce = '';
    let tokenMode: 'ok' | 'fail' = 'ok';
    const oidc = new OidcService(
      {
        issuer: VELA_ISSUER,
        clientId: VELA_CLIENT_ID,
        clientSecret: VELA_CLIENT_SECRET,
        callbackUrl: 'https://motion.example.test/auth/callback',
        scopes: 'openid profile email',
        claimSub: 'sub',
        claimEmail: 'email',
        claimName: 'name',
        discovery: {
          issuer: VELA_ISSUER,
          authorization_endpoint: `${VELA_ISSUER}/oauth2/authorize`,
          token_endpoint: `${VELA_ISSUER}/oauth2/token`,
          id_token_signing_alg_values_supported: ['HS256'],
        },
        fetcher: async (url, init) => {
          if (String(url) !== `${VELA_ISSUER}/oauth2/token`) return new Response('Not Found', { status: 404 });
          if (tokenMode === 'fail') return new Response('upstream down', { status: 500 });
          const account = new URLSearchParams(String(init?.body)).get('code') === 'account-b' ? 'b' : 'a';
          const idToken = await signHs256Jwt({
            sub: `vela_user_${account}`, email: `${account}@example.test`, nonce: capturedNonce,
          });
          return Response.json({ id_token: idToken, access_token: 'opaque_at', token_type: 'Bearer' });
        },
      },
      cache,
    );
    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache, oidc }));
    app.post('/mcp', createMcpBearerAuthMiddleware({ config, store, cache }), c => c.json({ ok: true }));

    const isSilentCookie = (c: string) => c.startsWith('om_oidc_silent_');
    const touchesInteractiveCookies = (setCookies: string[]) =>
      setCookies.some((c) => c.startsWith('om_oidc_tx=') || c.startsWith('om_auth_attr='));

    async function startSilent(returnTo: string) {
      const res = await app.request(`/auth/login?returnTo=${encodeURIComponent(returnTo)}&prompt=none&hook_id=silent_sync`);
      assert.equal(res.status, 302);
      const authorizeUrl = new URL(res.headers.get('location')!);
      assert.equal(authorizeUrl.searchParams.get('prompt'), 'none');
      const state = authorizeUrl.searchParams.get('state')!;
      assert.ok(state.startsWith('s.'), 'silent attempts carry a recognizable state prefix');
      const setCookies = res.headers.getSetCookie();
      // Silent attempts never write or clear the shared interactive transaction/attribution cookies.
      assert.equal(touchesInteractiveCookies(setCookies), false);
      const silentHeader = setCookies.find(isSilentCookie);
      assert.ok(silentHeader, 'silent attempt sets its own state-named transaction cookie');
      assert.match(silentHeader!, /HttpOnly/i);
      assert.match(silentHeader!, /Path=\/auth/i);
      assert.match(silentHeader!, /Max-Age=120/i);
      const [nameValue] = silentHeader!.split(';');
      return { state, nonce: authorizeUrl.searchParams.get('nonce')!, cookie: nameValue!, cookieName: nameValue!.split('=')[0]! };
    }

    async function startInteractive(returnTo: string) {
      const res = await app.request(`/auth/login?returnTo=${encodeURIComponent(returnTo)}&hook_id=header_signin`);
      assert.equal(res.status, 302);
      const authorizeUrl = new URL(res.headers.get('location')!);
      assert.equal(authorizeUrl.searchParams.get('prompt'), null);
      const setCookies = res.headers.getSetCookie();
      assert.equal(setCookies.some(isSilentCookie), false);
      return {
        state: authorizeUrl.searchParams.get('state')!,
        nonce: authorizeUrl.searchParams.get('nonce')!,
        cookie: [
          `om_oidc_tx=${encodeURIComponent(extractCookieValue(setCookies, 'om_oidc_tx')!)}`,
          `om_auth_attr=${encodeURIComponent(extractCookieValue(setCookies, 'om_auth_attr')!)}`,
        ].join('; '),
      };
    }

    // The hidden-frame landing page is tiny, uncached and frameable only by Studio itself.
    const landing = await app.request('/auth/silent-complete?od_sso=miss');
    assert.equal(landing.status, 200);
    assert.equal(landing.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.match(landing.headers.get('content-security-policy') ?? '', /frame-ancestors 'self'/);
    assert.equal(landing.headers.get('cache-control'), 'no-store');

    // Interactive sign-in never sends prompt=none and never uses the silent prefix or cookie.
    {
      const interactive = await startInteractive('/create');
      assert.ok(!interactive.state.startsWith('s.'));
    }
    // A hosted sign-in after logout requests fresh authentication without switching
    // or revoking an unrelated session. Both browser presentations forward the prompt.
    const existing = store.seedWorkspace({ role: 'owner' });
    const existingSession = await createBrowserSession(store, {
      userId: existing.user.id,
      workspaceId: existing.workspace.id,
    });
    const existingHeaders = { Cookie: `${SESSION_COOKIE_NAME}=${existingSession.token}` };
    for (const popup of ['', '&popup=1']) {
      const interactive = await app.request(`/auth/login?returnTo=%2Fcreate&prompt=login${popup}`, {
        headers: existingHeaders,
      });
      assert.equal(interactive.status, 302);
      const authorizeUrl = new URL(interactive.headers.get('location')!);
      assert.equal(authorizeUrl.searchParams.get('prompt'), 'login');
      assert.ok(!authorizeUrl.searchParams.get('state')!.startsWith('s.'));
      const setCookies = interactive.headers.getSetCookie();
      assert.equal(setCookies.some(isSilentCookie), false);
      assert.ok(extractCookieValue(setCookies, 'om_oidc_tx'));
      assert.equal(setCookies.some((cookie) => cookie.startsWith(`${SESSION_COOKIE_NAME}=`)), false);
      const session = await app.request('/auth/session', { headers: existingHeaders });
      assert.equal(session.status, 200);
      assert.equal((await session.json() as { authenticated: boolean }).authenticated, true);
    }
    // switch=1 always forces an interactive login, even when prompt=none is supplied.
    {
      const switching = await app.request('/auth/login?returnTo=%2Fcreate&switch=1&prompt=none');
      const switchingUrl = new URL(switching.headers.get('location')!);
      assert.equal(switchingUrl.searchParams.get('prompt'), 'login');
      assert.ok(!switchingUrl.searchParams.get('state')!.startsWith('s.'));
      assert.ok(switching.headers.getSetCookie().some((c) => c.startsWith('om_oidc_tx=') && !c.startsWith('om_oidc_tx=;')));
    }

    // 1. Existing OpenDesign session: the IdP returns a code and the user lands signed in on the original page.
    {
      const attempt = await startSilent('/create/image?tab=draft');
      capturedNonce = attempt.nonce;
      const cb = await app.request(
        `/auth/callback?code=silent-code&state=${encodeURIComponent(attempt.state)}&iss=${encodeURIComponent(VELA_ISSUER)}`,
        { headers: { Cookie: attempt.cookie } },
      );
      assert.equal(cb.status, 302);
      assert.equal(cb.headers.get('location'), '/create/image?tab=draft');
      const setCookies = cb.headers.getSetCookie();
      assert.ok(extractCookieValue(setCookies, SILENT_SESSION_COOKIE_NAME));
      assert.ok(setCookies.some((c) => c.startsWith(`${attempt.cookieName}=;`)));
      assert.equal(touchesInteractiveCookies(setCookies), false);
    }

    // 2. No OpenDesign session: login_required returns with od_sso=miss (not auth_cancelled) and no session.
    {
      const attempt = await startSilent('/auth/silent-complete');
      const cb = await app.request(
        `/auth/callback?error=login_required&state=${encodeURIComponent(attempt.state)}&iss=${encodeURIComponent(VELA_ISSUER)}`,
        { headers: { Cookie: attempt.cookie } },
      );
      assert.equal(cb.status, 302);
      assert.equal(cb.headers.get('location'), '/auth/silent-complete?od_sso=miss');
      const setCookies = cb.headers.getSetCookie();
      assert.ok(!setCookies.some((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`) && !c.startsWith(`${SESSION_COOKIE_NAME}=;`)));
      assert.ok(setCookies.some((c) => c.startsWith(`${attempt.cookieName}=;`)));
      assert.equal(touchesInteractiveCookies(setCookies), false);
    }

    // 3. Any other failure during a silent attempt returns quietly instead of rendering an error page.
    {
      tokenMode = 'fail';
      const attempt = await startSilent('/explore');
      const cb = await app.request(
        `/auth/callback?code=silent-code-2&state=${encodeURIComponent(attempt.state)}&iss=${encodeURIComponent(VELA_ISSUER)}`,
        { headers: { Cookie: attempt.cookie } },
      );
      assert.equal(cb.status, 302);
      assert.equal(cb.headers.get('location'), '/explore?od_sso=miss');
      assert.equal(touchesInteractiveCookies(cb.headers.getSetCookie()), false);
      tokenMode = 'ok';
    }

    // 4. Tab A starts an interactive sign-in, then an ordinary Studio visit in tab B runs a silent attempt that
    //    misses. Tab A's callback must still complete with its own transaction and attribution.
    {
      const tabA = await startInteractive('/assets');
      const tabB = await startSilent('/auth/silent-complete');
      const browserCookies = `${tabA.cookie}; ${tabB.cookie}`;
      const miss = await app.request(
        `/auth/callback?error=login_required&state=${encodeURIComponent(tabB.state)}&iss=${encodeURIComponent(VELA_ISSUER)}`,
        { headers: { Cookie: browserCookies } },
      );
      assert.equal(miss.headers.get('location'), '/auth/silent-complete?od_sso=miss');
      assert.equal(touchesInteractiveCookies(miss.headers.getSetCookie()), false);

      capturedNonce = tabA.nonce;
      const cb = await app.request(
        `/auth/callback?code=interactive-code&state=${encodeURIComponent(tabA.state)}&iss=${encodeURIComponent(VELA_ISSUER)}`,
        { headers: { Cookie: tabA.cookie } },
      );
      assert.equal(cb.status, 302);
      assert.equal(cb.headers.get('location'), '/assets');
      assert.ok(extractCookieValue(cb.headers.getSetCookie(), SESSION_COOKIE_NAME));
    }

    await t.test('keeps explicit account changes and logout across tabs and delayed silent responses', async () => {
      const jar = new Map<string, string>();
      const cookieHeader = () => [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
      function apply(res: Response) {
        for (const line of res.headers.getSetCookie()) {
          const [pair] = line.split(';');
          const i = pair.indexOf('=');
          const name = pair.slice(0, i);
          if (line.includes('Max-Age=0;')) jar.delete(name);
          else jar.set(name, pair.slice(i + 1));
        }
        return res;
      }
      function issuedSilentToken(res: Response) {
        const header = res.headers.getSetCookie().find(line => line.startsWith(SILENT_SESSION_COOKIE_NAME));
        assert.ok(header);
        return header.split(';')[0].split('=')[1];
      }
      async function begin(query: string) {
        const res = apply(await app.request(`/auth/login?returnTo=/library&${query}`, { headers: { Cookie: cookieHeader() } }));
        return new URL(res.headers.get('location')!).searchParams;
      }
      function finish(attempt: URLSearchParams, code: string) {
        capturedNonce = attempt.get('nonce')!;
        return app.request(`/auth/callback?code=${code}&state=${attempt.get('state')}`, { headers: { Cookie: cookieHeader() } });
      }
      async function who() {
        const me = await app.request('/auth/me', { headers: { Cookie: cookieHeader() } });
        if (me.status === 401) return null;
        assert.equal(me.status, 200);
        return (await me.json() as { user: { email: string } }).user.email;
      }
      async function logout() {
        const res = apply(await app.request('/auth/logout', {
          method: 'POST', headers: { Cookie: cookieHeader(), Origin: config.APP_PUBLIC_ORIGIN },
        }));
        assert.equal(res.status, 200);
      }

      const pending = await begin('prompt=none');
      const lateA = await finish(pending, 'account-a');
      const silentA = issuedSilentToken(lateA);
      assert.ok(await store.findActiveSessionByTokenHash(sha256Hex(silentA)));
      const explicit = await begin('switch=1');
      assert.equal(await store.findActiveSessionByTokenHash(sha256Hex(silentA)), null);
      apply(await finish(explicit, 'account-b'));
      const chosenB = jar.get(SESSION_COOKIE_NAME)!;
      apply(lateA);
      assert.equal(await who(), 'b@example.test');
      assert.equal(jar.get(SESSION_COOKIE_NAME), chosenB);

      for (const [code, location] of [['account-a', '/library?od_sso=miss'], ['account-b', '/library']]) {
        const count = store.sessions.size;
        const silent = await begin('prompt=none');
        const cb = apply(await finish(silent, code));
        assert.equal(cb.headers.get('location'), location);
        assert.equal(store.sessions.size, count);
        assert.equal(await who(), 'b@example.test');
      }

      await logout();
      assert.equal(await who(), null);
      assert.equal(await store.findActiveSessionByTokenHash(sha256Hex(chosenB)), null);

      const beforeLogout = await begin('prompt=none');
      const delayed = await finish(beforeLogout, 'account-a');
      const delayedToken = issuedSilentToken(delayed);
      await logout();
      apply(delayed);
      assert.equal(await who(), null);
      assert.equal(await store.findActiveSessionByTokenHash(sha256Hex(delayedToken)), null);

      // The callback has already consumed its OIDC state when logout wins the DB insert race.
      const duringInsert = await begin('prompt=none');
      const insert = store.createSession.bind(store);
      let attemptedHash = '';
      store.createSession = async input => {
        attemptedHash = input.tokenHash;
        await logout();
        return insert(input);
      };
      try {
        const cb = apply(await finish(duringInsert, 'account-a'));
        assert.equal(cb.headers.get('location'), '/library?od_sso=miss');
        assert.ok(attemptedHash);
        assert.equal(await store.findActiveSessionByTokenHash(attemptedHash), null);
        assert.equal(await who(), null);
      } finally {
        store.createSession = insert;
      }

      const superseded = await begin('prompt=none');
      const manual = await begin('');
      apply(await finish(manual, 'account-b'));
      const count = store.sessions.size;
      const cb = apply(await finish(superseded, 'account-a'));
      assert.equal(cb.headers.get('location'), '/library?od_sso=miss');
      assert.equal(store.sessions.size, count);
      assert.equal(await who(), 'b@example.test');
      await logout();
      const fresh = await begin('prompt=none');
      apply(await finish(fresh, 'account-a'));
      apply(delayed);
      assert.equal(await who(), 'a@example.test');
      const mcp = await app.request('/mcp', { method: 'POST', headers: { Cookie: cookieHeader() } });
      assert.equal(mcp.status, 401);
      assert.match(await mcp.text(), /Browser session cookies are not accepted/);

      const cancelled = await begin('');
      apply(await app.request(`/auth/callback?error=access_denied&state=${cancelled.get('state')}`, {
        headers: { Cookie: cookieHeader() },
      }));
      assert.equal(await who(), 'a@example.test');
      await logout();
      assert.equal(await who(), null);
    });

    // 6. Another tab's interactive cancellation keeps auth_cancelled even while a silent attempt is pending.
    {
      const silentAttempt = await startSilent('/explore');
      const tabA = await startInteractive('/assets');
      const cb = await app.request(
        `/auth/callback?error=access_denied&state=${encodeURIComponent(tabA.state)}`,
        { headers: { Cookie: `${tabA.cookie}; ${silentAttempt.cookie}` } },
      );
      assert.equal(cb.status, 302);
      assert.equal(cb.headers.get('location'), '/assets?auth_cancelled=1');
      assert.equal(cb.headers.getSetCookie().some(isSilentCookie), false);
    }

    // 7. A silent callback whose cookie expired (or was never set) stays silent and never touches interactive cookies.
    {
      const attempt = await startSilent('/explore');
      const tabA = await startInteractive('/assets');
      const cb = await app.request(
        `/auth/callback?code=late-code&state=${encodeURIComponent(attempt.state)}&iss=${encodeURIComponent(VELA_ISSUER)}`,
        { headers: { Cookie: tabA.cookie } },
      );
      assert.equal(cb.status, 302);
      assert.equal(cb.headers.get('location'), '/auth/silent-complete?od_sso=miss');
      assert.equal(touchesInteractiveCookies(cb.headers.getSetCookie()), false);
    }

    // 8. A tampered cookie cannot select the return destination, even on the same origin.
    {
      const attempt = await startSilent('/explore');
      const forged = encodeURIComponent(JSON.stringify({ tx: 'forged', returnTo: 'https://evil.example.net/' }));
      const cb = await app.request(
        `/auth/callback?error=login_required&state=${encodeURIComponent(attempt.state)}`,
        { headers: { Cookie: `${attempt.cookieName}=${forged}` } },
      );
      assert.equal(cb.status, 302);
      assert.equal(cb.headers.get('location'), '/auth/silent-complete?od_sso=miss');
    }
  });


  it('rejects wrong HS256 secret, algorithm confusion against RS256 JWKS IdP, RFC 9207 iss mismatch, OAuth error, and missing jwks_uri/secret discovery', async () => {
    const config = makeVelaConfig();

    // 1. Wrong HS256 secret -> 401
    {
      const store = new InMemoryAuthStore();
      const cache = new InMemoryAuthCache();
      let nonce = '';
      const oidc = new OidcService(
        {
          issuer: VELA_ISSUER,
          clientId: VELA_CLIENT_ID,
          clientSecret: VELA_CLIENT_SECRET,
          callbackUrl: 'https://motion.example.test/auth/callback',
          scopes: 'openid profile email',
          claimSub: 'sub',
          claimEmail: 'email',
          claimName: 'name',
          discovery: {
            issuer: VELA_ISSUER,
            authorization_endpoint: `${VELA_ISSUER}/oauth2/authorize`,
            token_endpoint: `${VELA_ISSUER}/oauth2/token`,
            id_token_signing_alg_values_supported: ['HS256'],
          },
          fetcher: async () =>
            new Response(
              JSON.stringify({
                id_token: await signHs256Jwt(
                  { sub: 'u1', email: 'u1@example.test', nonce },
                  { secret: 'wrong-client-secret-not-matching-configured' },
                ),
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
        },
        cache,
      );
      const app = new Hono<AuthEnv>();
      app.route('/', createAuthRoutes({ config, store, cache, oidc }));
      const loginRes = await app.request('/auth/login');
      const authUrl = new URL(loginRes.headers.get('location')!);
      nonce = authUrl.searchParams.get('nonce')!;
      const txCookie = extractCookieValue(loginRes.headers.getSetCookie(), 'om_oidc_tx')!;
      const cbRes = await app.request(
        `/auth/callback?code=c1&state=${encodeURIComponent(authUrl.searchParams.get('state')!)}`,
        { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` } },
      );
      assert.equal(cbRes.status, 401);
    }

    // 2. Asymmetric RS256+JWKS IdP receiving HS256 token signed with clientSecret -> 401 (anti alg-confusion)
    {
      const store = new InMemoryAuthStore();
      const cache = new InMemoryAuthCache();
      const { jwks } = await createEphemeralOidcFixture();
      let nonce = '';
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
            id_token_signing_alg_values_supported: ['RS256'],
          },
          jwks,
          fetcher: async () =>
            new Response(
              JSON.stringify({
                id_token: await signHs256Jwt(
                  { sub: 'attacker', email: 'attacker@example.test', nonce },
                  {
                    secret: 'ephemeral-test-client-secret',
                    issuer: 'https://idp.example.test',
                    audience: 'openmotion-cloud-client',
                  },
                ),
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
        },
        cache,
      );
      const app = new Hono<AuthEnv>();
      app.route('/', createAuthRoutes({ config: makeConfig(), store, cache, oidc }));
      const loginRes = await app.request('/auth/login');
      const authUrl = new URL(loginRes.headers.get('location')!);
      nonce = authUrl.searchParams.get('nonce')!;
      const txCookie = extractCookieValue(loginRes.headers.getSetCookie(), 'om_oidc_tx')!;
      const cbRes = await app.request(
        `/auth/callback?code=c2&state=${encodeURIComponent(authUrl.searchParams.get('state')!)}`,
        { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` } },
      );
      assert.equal(cbRes.status, 401);
    }

    // 3. RFC 9207 iss mismatch AND OAuth error param (consumes tx state on error)
    {
      const store = new InMemoryAuthStore();
      const cache = new InMemoryAuthCache();
      let tokenCalls = 0;
      const oidc = new OidcService(
        {
          issuer: VELA_ISSUER,
          clientId: VELA_CLIENT_ID,
          clientSecret: VELA_CLIENT_SECRET,
          callbackUrl: 'https://motion.example.test/auth/callback',
          scopes: 'openid profile email',
          claimSub: 'sub',
          claimEmail: 'email',
          claimName: 'name',
          discovery: {
            issuer: VELA_ISSUER,
            authorization_endpoint: `${VELA_ISSUER}/oauth2/authorize`,
            token_endpoint: `${VELA_ISSUER}/oauth2/token`,
            id_token_signing_alg_values_supported: ['HS256'],
          },
          fetcher: async () => {
            tokenCalls += 1;
            return new Response('should not be called', { status: 500 });
          },
        },
        cache,
      );
      const app = new Hono<AuthEnv>();
      app.route('/', createAuthRoutes({ config, store, cache, oidc }));

      const login1 = await app.request('/auth/login');
      const state1 = new URL(login1.headers.get('location')!).searchParams.get('state')!;
      const tx1 = extractCookieValue(login1.headers.getSetCookie(), 'om_oidc_tx')!;
      const mismatchIss = await app.request(
        `/auth/callback?code=c3&state=${encodeURIComponent(state1)}&iss=${encodeURIComponent('https://evil.example.net/api/auth')}`,
        { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(tx1)}` } },
      );
      assert.equal(mismatchIss.status, 401);
      assert.equal(tokenCalls, 0);

      const login2 = await app.request('/auth/login?returnTo=%2Fcreate%2Fimage%3Ftab%3Ddraft&hook_id=header_signin&entry_id=entry-1');
      const state2 = new URL(login2.headers.get('location')!).searchParams.get('state')!;
      const tx2 = extractCookieValue(login2.headers.getSetCookie(), 'om_oidc_tx')!;
      const attr2 = extractCookieValue(login2.headers.getSetCookie(), 'om_auth_attr')!;
      const errorCb = await app.request(
        `/auth/callback?error=login_required&state=${encodeURIComponent(state2)}`,
        { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(tx2)}; om_auth_attr=${encodeURIComponent(attr2)}` } },
      );
      // User cancellation (login_required / access_denied) with verified state + tx cookie
      // redirects back to the originating page instead of exposing raw 401 JSON,
      // clears om_oidc_tx and om_auth_attr, never sets a session cookie, and consumes the single-use transaction.
      assert.equal(errorCb.status, 302);
      assert.equal(errorCb.headers.get('location'), '/create/image?tab=draft&auth_cancelled=1');
      const cancelSetCookies = errorCb.headers.getSetCookie();
      assert.ok(cancelSetCookies.some((c) => c.startsWith('om_oidc_tx=;')));
      assert.ok(cancelSetCookies.some((c) => c.startsWith('om_auth_attr=;')));
      assert.ok(!cancelSetCookies.some((c) => c.startsWith('om_session=') && !c.startsWith('om_session=;')));
      // Consumed transaction cannot be replayed with a code
      const replayAfterError = await app.request(
        `/auth/callback?code=c4&state=${encodeURIComponent(state2)}`,
        { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(tx2)}` } },
      );
      assert.equal(replayAfterError.status, 401);
      // Reloading or revisiting a consumed cancellation callback falls back safely to /?auth_cancelled=1
      const replayCancelAfterError = await app.request(
        `/auth/callback?error=login_required&state=${encodeURIComponent(state2)}`,
        { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(tx2)}` } },
      );
      assert.equal(replayCancelAfterError.status, 302);
      assert.equal(replayCancelAfterError.headers.get('location'), '/?auth_cancelled=1');
      assert.equal(replayCancelAfterError.headers.getSetCookie().length, 0);
      // Fatal non-cancel OIDC errors and mismatched issuer on cancel still return 401.
      const login3 = await app.request('/auth/login?returnTo=%2Fexplore');
      const state3 = new URL(login3.headers.get('location')!).searchParams.get('state')!;
      const tx3 = extractCookieValue(login3.headers.getSetCookie(), 'om_oidc_tx')!;
      const serverErrCb = await app.request(
        `/auth/callback?error=server_error&state=${encodeURIComponent(state3)}`,
        { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(tx3)}` } },
      );
      assert.equal(serverErrCb.status, 401);
      const login3b = await app.request('/auth/login?returnTo=%2Fexplore');
      const state3b = new URL(login3b.headers.get('location')!).searchParams.get('state')!;
      const tx3b = extractCookieValue(login3b.headers.getSetCookie(), 'om_oidc_tx')!;
      const mismatchIssCancel = await app.request(
        `/auth/callback?error=login_required&state=${encodeURIComponent(state3b)}&iss=${encodeURIComponent('https://evil.example.net/api/auth')}`,
        { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(tx3b)}` } },
      );
      assert.equal(mismatchIssCancel.status, 401);
      // Known cancellation error with missing or cross-tab-overwritten tx cookie falls back safely
      // to /?auth_cancelled=1 without honoring unverified returnTo, setting a session, or clearing another tab's cookie.
      const login4 = await app.request('/auth/login?returnTo=%2Fexplore');
      const state4 = new URL(login4.headers.get('location')!).searchParams.get('state')!;
      const missingTxCb = await app.request(
        `/auth/callback?error=login_required&state=${encodeURIComponent(state4)}`,
      );
      assert.equal(missingTxCb.status, 302);
      assert.equal(missingTxCb.headers.get('location'), '/?auth_cancelled=1');
      assert.equal(missingTxCb.headers.getSetCookie().length, 0);
      // State4 was still consumed so it cannot be replayed with a code
      const replayState4 = await app.request(
        `/auth/callback?code=c5&state=${encodeURIComponent(state4)}`,
      );
      assert.equal(replayState4.status, 401);
      // Cross-tab scenario: Tab 2 starts a newer login overwriting om_oidc_tx; cancelling Tab 1
      // falls back to /?auth_cancelled=1 without clearing Tab 2's om_oidc_tx cookie.
      const tab1Login = await app.request('/auth/login?returnTo=%2Fcreate%2Fimage');
      const tab1State = new URL(tab1Login.headers.get('location')!).searchParams.get('state')!;
      const tab2Login = await app.request('/auth/login?returnTo=%2Fassets');
      const tab2Tx = extractCookieValue(tab2Login.headers.getSetCookie(), 'om_oidc_tx')!;
      const tab1Cancel = await app.request(
        `/auth/callback?error=login_required&state=${encodeURIComponent(tab1State)}`,
        { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(tab2Tx)}` } },
      );
      assert.equal(tab1Cancel.status, 302);
      assert.equal(tab1Cancel.headers.get('location'), '/?auth_cancelled=1');
      assert.equal(tab1Cancel.headers.getSetCookie().length, 0);
      assert.equal(tokenCalls, 0);
    }

    // 4. Discovery omitting both jwks_uri and clientSecret fails with 502 SERVICE_UNAVAILABLE
    {
      const cache = new InMemoryAuthCache();
      const oidcNoSecret = new OidcService(
        {
          issuer: VELA_ISSUER,
          clientId: VELA_CLIENT_ID,
          callbackUrl: 'https://motion.example.test/auth/callback',
          scopes: 'openid profile email',
          claimSub: 'sub',
          claimEmail: 'email',
          claimName: 'name',
          fetcher: async () =>
            new Response(
              JSON.stringify({
                issuer: VELA_ISSUER,
                authorization_endpoint: `${VELA_ISSUER}/oauth2/authorize`,
                token_endpoint: `${VELA_ISSUER}/oauth2/token`,
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
        },
        cache,
      );
      await assert.rejects(
        () => oidcNoSecret.discover(),
        (err: unknown) =>
          Boolean(err && typeof err === 'object' && 'status' in err && (err as { status: number }).status === 502),
      );
    }
  });

  it('rejects HS256 JWTs on /mcp and /auth/me when IdP omits jwks_uri and isolates multi-tenant workspaces across HS256 OIDC users', async () => {
    const config = makeVelaConfig();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();

    let activeSub = 'vela_alice';
    let activeEmail = 'alice.vela@example.test';
    let activeName = 'Alice Vela';
    let currentNonce = '';

    const oidc = new OidcService(
      {
        issuer: VELA_ISSUER,
        clientId: VELA_CLIENT_ID,
        clientSecret: VELA_CLIENT_SECRET,
        callbackUrl: 'https://motion.example.test/auth/callback',
        scopes: 'openid profile email',
        claimSub: 'sub',
        claimEmail: 'email',
        claimName: 'name',
        discovery: {
          issuer: VELA_ISSUER,
          authorization_endpoint: `${VELA_ISSUER}/oauth2/authorize`,
          token_endpoint: `${VELA_ISSUER}/oauth2/token`,
          id_token_signing_alg_values_supported: ['HS256'],
        },
        fetcher: async () =>
          new Response(
            JSON.stringify({
              id_token: await signHs256Jwt({
                sub: activeSub,
                email: activeEmail,
                name: activeName,
                nonce: currentNonce,
              }),
              access_token: 'opaque_at',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      },
      cache,
    );

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache, oidc }));
    app.post('/mcp', createMcpBearerAuthMiddleware({ config, store, cache, oidc }), (c) => {
      return c.json({ ok: true, workspaceId: getAuthContext(c).workspaceId });
    });

    // Even a validly-signed HS256 JWT (with clientSecret!) is NEVER accepted as a Bearer token on /mcp or /auth/me
    const hs256Bearer = await signHs256Jwt({
      sub: 'vela_alice',
      email: 'alice.vela@example.test',
      name: 'Alice Vela',
    });
    const mcpBearerRes = await app.request('/mcp', {
      method: 'POST',
      headers: { Authorization: `Bearer ${hs256Bearer}` },
    });
    assert.equal(mcpBearerRes.status, 401);

    const meBearerRes = await app.request('/auth/me', {
      headers: { Authorization: `Bearer ${hs256Bearer}` },
    });
    assert.equal(meBearerRes.status, 401);

    // Multi-tenant isolation across two HS256 OIDC users (Alice & Bob)
    async function signInUser(sub: string, email: string, name: string) {
      activeSub = sub;
      activeEmail = email;
      activeName = name;
      const loginRes = await app.request('/auth/login');
      const authUrl = new URL(loginRes.headers.get('location')!);
      currentNonce = authUrl.searchParams.get('nonce')!;
      const txCookie = extractCookieValue(loginRes.headers.getSetCookie(), 'om_oidc_tx')!;
      const cbRes = await app.request(
        `/auth/callback?code=code-${sub}&state=${encodeURIComponent(authUrl.searchParams.get('state')!)}&iss=${encodeURIComponent(VELA_ISSUER)}`,
        { headers: { Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}` } },
      );
      assert.equal(cbRes.status, 302);
      const sessionCookie = extractCookieValue(cbRes.headers.getSetCookie(), SESSION_COOKIE_NAME)!;
      const meRes = await app.request('/auth/me', {
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${sessionCookie}` },
      });
      assert.equal(meRes.status, 200);
      const me = (await meRes.json()) as { activeWorkspaceId: string; user: { id: string } };
      return { sessionCookie, workspaceId: me.activeWorkspaceId, userId: me.user.id };
    }

    const alice = await signInUser('vela_alice', 'alice.vela@example.test', 'Alice Vela');
    const bob = await signInUser('vela_bob', 'bob.vela@example.test', 'Bob Vela');
    assert.notEqual(alice.userId, bob.userId);
    assert.notEqual(alice.workspaceId, bob.workspaceId);

    // Cross-workspace access attempt via X-OpenMotion-Workspace-Id is rejected with 403 WORKSPACE_FORBIDDEN
    const crossTenant = await app.request('/auth/me', {
      headers: {
        Cookie: `${SESSION_COOKIE_NAME}=${bob.sessionCookie}`,
        'X-OpenMotion-Workspace-Id': alice.workspaceId,
      },
    });
    assert.equal(crossTenant.status, 403);
    assert.equal(((await crossTenant.json()) as { code: string }).code, 'WORKSPACE_FORBIDDEN');
  });

  it('persists device_id and v2 attribution in om_auth_attr cookie on /auth/login and forwards v2 handoff params to AMR OIDC authorize URL', async () => {
    const config = makeConfig();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const { jwks, signJwt } = await createEphemeralOidcFixture();

    let capturedNonce = '';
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
          const idToken = await signJwt({
            sub: 'opendesign-device-user',
            email: 'dev@example.test',
            name: 'Dev User',
            nonce: capturedNonce,
          });
          return new Response(JSON.stringify({ id_token: idToken, access_token: 'ext_at' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      },
      cache,
    );

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache, oidc }));

    // 1. Tracking v2 handoff: GET /auth/login forwards surface=cloud_web, device_id, attribution params to AMR authorize URL
    //    and preserves deviceId in om_auth_attr without emitting legacy web_sign_in_result (AMR owns signin_finished).
    const browserDeviceId = '11111111-2222-4333-8444-555555555555';
    const loginRes = await app.request(
      `/auth/login?returnTo=/studio&device_id=${encodeURIComponent(browserDeviceId)}&od_ref_share=share_abc&od_ref_work=work_xyz&utm_source=x`,
    );
    assert.equal(loginRes.status, 302);
    const authUrl = new URL(loginRes.headers.get('location')!);
    assert.equal(authUrl.searchParams.get('surface'), 'cloud_web');
    assert.equal(authUrl.searchParams.get('device_id'), browserDeviceId);
    assert.equal(authUrl.searchParams.get('od_ref_share'), 'share_abc');
    assert.equal(authUrl.searchParams.get('od_ref_work'), 'work_xyz');
    assert.equal(authUrl.searchParams.get('utm_source'), 'x');
    capturedNonce = authUrl.searchParams.get('nonce')!;
    const loginCookies = loginRes.headers.getSetCookie();
    const txCookie = extractCookieValue(loginCookies, 'om_oidc_tx');
    const attrCookieRaw = extractCookieValue(loginCookies, 'om_auth_attr');
    assert.ok(txCookie);
    assert.ok(attrCookieRaw);
    const parsedAttr = JSON.parse(decodeURIComponent(attrCookieRaw)) as { deviceId?: string };
    assert.equal(parsedAttr.deviceId, browserDeviceId);

    const cbRes = await app.request(
      `/auth/callback?code=ok-code&state=${encodeURIComponent(authUrl.searchParams.get('state')!)}`,
      {
        headers: {
          Cookie: `om_oidc_tx=${encodeURIComponent(txCookie)}; om_auth_attr=${encodeURIComponent(attrCookieRaw)}`,
        },
      },
    );
    assert.equal(cbRes.status, 302);
    assert.equal(cbRes.headers.get('location'), '/studio');
    assert.ok(extractCookieValue(cbRes.headers.getSetCookie(), SESSION_COOKIE_NAME));

    // 2. Cancelled callback also carries v2 hook_id/entry_id/device_id into AMR authorize URL and redirects cleanly.
    const entryId = '22222222-3333-4444-8555-666666666666';
    const cancelLoginRes = await app.request(
      `/auth/login?returnTo=/studio&hook_id=bf_banner&entry_id=${entryId}&device_id=${encodeURIComponent(browserDeviceId)}`,
    );
    assert.equal(cancelLoginRes.status, 302);
    const cancelAuthUrl = new URL(cancelLoginRes.headers.get('location')!);
    assert.equal(cancelAuthUrl.searchParams.get('surface'), 'cloud_web');
    assert.equal(cancelAuthUrl.searchParams.get('hook_id'), 'campaign_cta');
    assert.equal(cancelAuthUrl.searchParams.get('entry_id'), entryId);
    assert.equal(cancelAuthUrl.searchParams.get('device_id'), browserDeviceId);
    const cancelCookies = cancelLoginRes.headers.getSetCookie();
    const cancelTx = extractCookieValue(cancelCookies, 'om_oidc_tx')!;
    const cancelAttr = extractCookieValue(cancelCookies, 'om_auth_attr')!;
    const cancelCbRes = await app.request(
      `/auth/callback?error=access_denied&state=${encodeURIComponent(cancelAuthUrl.searchParams.get('state')!)}`,
      {
        headers: {
          Cookie: `om_oidc_tx=${encodeURIComponent(cancelTx)}; om_auth_attr=${encodeURIComponent(cancelAttr)}`,
        },
      },
    );
    assert.equal(cancelCbRes.status, 302);
    assert.match(cancelCbRes.headers.get('location') ?? '', /auth_cancelled=1/);
  });

  it('keeps silent sync out of active login attribution and handles callback failures and forged callbacks', async () => {
    const config = makeConfig({
      APP_PUBLIC_ORIGIN: 'http://127.0.0.1:4173',
      OIDC_CLIENT_SECRET: 'hs256-client-secret-32-bytes-minimum!',
    });
    const hsSecretBytes = new TextEncoder().encode(config.OIDC_CLIENT_SECRET!);
    const signHs256Jwt = (claims: Record<string, unknown>) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setIssuer(config.OIDC_ISSUER!)
        .setAudience(config.OIDC_CLIENT_ID!)
        .setExpirationTime('10m')
        .sign(hsSecretBytes);

    let failTokenExchangeStatus: number | null = null;
    let throwTokenExchange = false;
    let currentNonce = '';
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const oidcCfg = {
      issuer: config.OIDC_ISSUER!,
      clientId: config.OIDC_CLIENT_ID!,
      clientSecret: config.OIDC_CLIENT_SECRET!,
      callbackUrl: 'http://127.0.0.1:4173/auth/callback',
      scopes: 'openid profile email',
      claimSub: 'sub',
      claimEmail: 'email',
      claimName: 'name',
    };
    const oidc = new OidcService(
      {
        ...oidcCfg,
        fetcher: async (input) => {
          const target = String(input);
          if (target.endsWith('/.well-known/openid-configuration')) {
            return new Response(
              JSON.stringify({
                issuer: config.OIDC_ISSUER,
                authorization_endpoint: 'https://idp.example.test/authorize',
                token_endpoint: 'https://idp.example.test/token',
                id_token_signing_alg_values_supported: ['HS256'],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }
          if (target === 'https://idp.example.test/token') {
            if (throwTokenExchange) throw new TypeError('fetch failed');
            if (failTokenExchangeStatus !== null) {
              return new Response('token error', { status: failTokenExchangeStatus });
            }
            const idToken = await signHs256Jwt({
              sub: 'od-user-silent-1',
              email: 'silent@example.test',
              nonce: currentNonce,
            });
            return new Response(JSON.stringify({ id_token: idToken }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            });
          }
          return new Response('unexpected', { status: 500 });
        },
      },
      cache,
    );

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache, oidc }));

    const deviceId = '33333333-4444-4555-8666-777777777777';

    // Silent sync must not enter the active sign-in funnel, even if a link supplied attribution.
    const missLogin = await app.request(
      `/auth/login?returnTo=${encodeURIComponent('/auth/silent-complete')}&prompt=none&hook_id=silent_sync&device_id=${encodeURIComponent(deviceId)}`,
    );
    assert.equal(missLogin.status, 302);
    const missAuthUrl = new URL(missLogin.headers.get('location')!);
    assert.equal(missAuthUrl.searchParams.get('prompt'), 'none');
    for (const key of ['surface', 'device_id', 'hook_id', 'entry_id']) {
      assert.equal(missAuthUrl.searchParams.get(key), null);
    }
    const missState = missAuthUrl.searchParams.get('state')!;
    const missCookies = missLogin.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const missCb = await app.request(
      `/auth/callback?error=login_required&state=${encodeURIComponent(missState)}`,
      { headers: { Cookie: missCookies } },
    );
    assert.equal(missCb.status, 302);
    assert.equal(missCb.headers.get('location'), '/auth/silent-complete?od_sso=miss');

    // 2. silent_sync success -> establishes silent session cookie cleanly on first & repeat logins
    const okLogin1 = await app.request(
      `/auth/login?returnTo=${encodeURIComponent('/auth/silent-complete')}&prompt=none&hook_id=silent_sync&device_id=${encodeURIComponent(deviceId)}`,
    );
    const okAuth1 = new URL(okLogin1.headers.get('location')!);
    assert.equal(okAuth1.searchParams.get('surface'), null);
    assert.equal(okAuth1.searchParams.get('device_id'), null);
    currentNonce = okAuth1.searchParams.get('nonce')!;
    const okCookies1 = okLogin1.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const okCb1 = await app.request(
      `/auth/callback?code=c1&state=${encodeURIComponent(okAuth1.searchParams.get('state')!)}&iss=${encodeURIComponent(config.OIDC_ISSUER!)}`,
      { headers: { Cookie: okCookies1 } },
    );
    assert.equal(okCb1.status, 302);
    assert.equal(okCb1.headers.get('location'), '/auth/silent-complete');

    const okLogin2 = await app.request(
      `/auth/login?returnTo=${encodeURIComponent('/auth/silent-complete')}&prompt=none&hook_id=silent_sync&device_id=${encodeURIComponent(deviceId)}`,
    );
    const okAuth2 = new URL(okLogin2.headers.get('location')!);
    currentNonce = okAuth2.searchParams.get('nonce')!;
    const okCookies2 = okLogin2.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const okCb2 = await app.request(
      `/auth/callback?code=c2&state=${encodeURIComponent(okAuth2.searchParams.get('state')!)}&iss=${encodeURIComponent(config.OIDC_ISSUER!)}`,
      { headers: { Cookie: okCookies2 } },
    );
    assert.equal(okCb2.status, 302);
    assert.equal(okCb2.headers.get('location'), '/auth/silent-complete');

    // 3. silent_sync downstream 5xx token exchange failure -> quiet 302 miss
    const failLogin = await app.request(
      `/auth/login?returnTo=${encodeURIComponent('/auth/silent-complete')}&prompt=none&hook_id=silent_sync&device_id=${encodeURIComponent(deviceId)}`,
    );
    const failState = new URL(failLogin.headers.get('location')!).searchParams.get('state')!;
    const failCookies = failLogin.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    failTokenExchangeStatus = 502;
    const failCb = await app.request(
      `/auth/callback?code=bad&state=${encodeURIComponent(failState)}&iss=${encodeURIComponent(config.OIDC_ISSUER!)}`,
      { headers: { Cookie: failCookies } },
    );
    failTokenExchangeStatus = null;
    assert.equal(failCb.status, 302);
    assert.equal(failCb.headers.get('location'), '/auth/silent-complete?od_sso=miss');

    // 3b. interactive 400 token endpoint rejection -> 401
    const rejectLogin = await app.request(
      `/auth/login?returnTo=/studio&hook_id=header_signin&device_id=${encodeURIComponent(deviceId)}`,
    );
    const rejectState = new URL(rejectLogin.headers.get('location')!).searchParams.get('state')!;
    const rejectCookies = rejectLogin.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    failTokenExchangeStatus = 400;
    const rejectCb = await app.request(
      `/auth/callback?code=bad_code&state=${encodeURIComponent(rejectState)}&iss=${encodeURIComponent(config.OIDC_ISSUER!)}`,
      { headers: { Cookie: rejectCookies } },
    );
    failTokenExchangeStatus = null;
    assert.equal(rejectCb.status, 401);

    // 4. Interactive /auth/callback identity verification mismatch -> 401
    const intLogin = await app.request(
      `/auth/login?returnTo=/studio&hook_id=header_signin&device_id=${encodeURIComponent(deviceId)}`,
    );
    const intState = new URL(intLogin.headers.get('location')!).searchParams.get('state')!;
    const intCookies = intLogin.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    currentNonce = 'wrong-nonce';
    const intCb = await app.request(
      `/auth/callback?code=c3&state=${encodeURIComponent(intState)}&iss=${encodeURIComponent(config.OIDC_ISSUER!)}`,
      { headers: { Cookie: intCookies } },
    );
    assert.equal(intCb.status, 401);

    // 5. /auth/login discovery 503 -> 500
    const oidcFresh = new OidcService(
      { ...oidcCfg, fetcher: async () => new Response('down', { status: 503 }) },
      cache,
    );
    const appDown = new Hono<AuthEnv>();
    appDown.route('/', createAuthRoutes({ config, store, cache, oidc: oidcFresh }));
    const downRes = await appDown.request(
      `/auth/login?returnTo=/studio&hook_id=header_signin&device_id=${encodeURIComponent(deviceId)}`,
    );
    assert.equal(downRes.status, 500);

    // 6. Expired silent_sync transaction with valid silent cookie -> quiet 302 miss
    const expiredLogin = await app.request(
      `/auth/login?returnTo=${encodeURIComponent('/auth/silent-complete')}&prompt=none&hook_id=silent_sync&device_id=${encodeURIComponent(deviceId)}`,
    );
    const expiredState = new URL(expiredLogin.headers.get('location')!).searchParams.get('state')!;
    const expiredCookies = expiredLogin.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    await cache.del(`om:oidc:tx:${expiredState}`);
    const expiredCb = await app.request(
      `/auth/callback?code=stale&state=${encodeURIComponent(expiredState)}&iss=${encodeURIComponent(config.OIDC_ISSUER!)}`,
      { headers: { Cookie: expiredCookies } },
    );
    assert.equal(expiredCb.status, 302);
    assert.equal(expiredCb.headers.get('location'), '/auth/silent-complete?od_sso=miss');

    // 7. Unattributed /auth/callback and forged silent-prefixed callbacks without cookies return safe status
    const forgedCb = await app.request('/auth/callback?code=bad&state=unattributed');
    assert.equal(forgedCb.status, 401);
    const forgedSilentCb = await app.request('/auth/callback?code=bad&state=s.forged_without_cookie');
    assert.equal(forgedSilentCb.status, 302);
    assert.equal(forgedSilentCb.headers.get('location'), '/auth/silent-complete?od_sso=miss');

    // 8. Expired or already-used interactive sign-in (OPEND-6602): a browser gets a sign-in page, API clients keep JSON
    const staleLogin = await app.request(`/auth/login?switch=1&returnTo=/studio`);
    const staleState = new URL(staleLogin.headers.get('location')!).searchParams.get('state')!;
    const staleCookies = staleLogin.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    await cache.del(`om:oidc:tx:${staleState}`);
    const staleCbUrl = `/auth/callback?code=stale&state=${encodeURIComponent(staleState)}&iss=${encodeURIComponent(config.OIDC_ISSUER!)}`;
    const staleBrowserCb = await app.request(staleCbUrl, {
      headers: { Cookie: staleCookies, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8' },
    });
    assert.equal(staleBrowserCb.status, 401);
    assert.match(staleBrowserCb.headers.get('content-type') ?? '', /^text\/html/);
    assert.equal(staleBrowserCb.headers.get('cache-control'), 'no-store');
    assert.match(staleBrowserCb.headers.get('content-security-policy') ?? '', /default-src 'none'/);
    const staleHtml = await staleBrowserCb.text();
    assert.match(staleHtml, /Sign-in did not finish/);
    assert.match(staleHtml, /href="\/auth\/login\?returnTo=%2F&amp;tracking=off"/);
    assert.match(staleHtml, /href="\/"/);
    assert.doesNotMatch(staleHtml, /OIDC login session expired/);
    const staleApiCb = await app.request(staleCbUrl, {
      headers: { Cookie: staleCookies, Accept: 'application/json' },
    });
    assert.equal(staleApiCb.status, 401);
    assert.equal((await staleApiCb.json() as { error: string }).error, 'OIDC login session expired or invalid state');

    const browserAccept = 'text/html,application/xhtml+xml,*/*;q=0.8';
    const startInteractive = async () => {
      const res = await app.request('/auth/login?returnTo=/studio');
      const authorize = new URL(res.headers.get('location')!);
      currentNonce = authorize.searchParams.get('nonce')!;
      return {
        url: `/auth/callback?code=c&state=${encodeURIComponent(authorize.searchParams.get('state')!)}&iss=${encodeURIComponent(config.OIDC_ISSUER!)}`,
        cookies: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '),
      };
    };

    // 9. A repeated callback after sign-in already succeeded continues into the app instead of a failure page
    const done = await startInteractive();
    const doneCb = await app.request(done.url, { headers: { Cookie: done.cookies, Accept: browserAccept } });
    assert.equal(doneCb.status, 302);
    const doneSession = extractCookieValue(doneCb.headers.getSetCookie(), SESSION_COOKIE_NAME);
    assert.ok(doneSession);
    const replayCb = await app.request(done.url, {
      headers: { Cookie: `${done.cookies}; ${SESSION_COOKIE_NAME}=${doneSession}`, Accept: browserAccept },
    });
    assert.equal(replayCb.status, 302);
    assert.equal(replayCb.headers.get('location'), '/');

    // 10. A verified attempt the token endpoint rejects returns to the identity provider's sign-in page, keeping the
    // destination
    const rejected = await startInteractive();
    failTokenExchangeStatus = 400;
    const rejectedCb = await app.request(rejected.url, { headers: { Cookie: rejected.cookies, Accept: browserAccept } });
    failTokenExchangeStatus = null;
    assert.equal(rejectedCb.status, 401);
    assert.match(await rejectedCb.text(), /href="\/auth\/login\?prompt=login&amp;returnTo=%2Fstudio&amp;hook_id=other_hook&amp;entry_id=[a-f0-9-]{36}"/);

    // 11. An unexpected failure (here the token request itself throws) asks to try again instead of a raw error body
    const thrown = await startInteractive();
    throwTokenExchange = true;
    const thrownCb = await app.request(thrown.url, { headers: { Cookie: thrown.cookies, Accept: browserAccept } });
    throwTokenExchange = false;
    assert.equal(thrownCb.status, 500);
    assert.match(thrownCb.headers.get('content-type') ?? '', /^text\/html/);
    assert.match(await thrownCb.text(), /Try again/);
  });
});
