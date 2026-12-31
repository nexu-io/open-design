import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Hono } from 'hono';
import {
  AmrIdentityClient,
  amrIdentityClientFromAppConfig,
  InMemoryAuthCache,
  InMemoryAuthStore,
  buildOAuth21Config,
  createAuthMiddleware,
  createAuthRoutes,
  createBrowserSession,
  createMcpBearerAuthMiddleware,
  generatePkcePair,
  getAuthContext,
  sha256Hex,
  type AuthEnv,
} from '../../src/auth/index.ts';
import {
  exchangeOAuthToken,
  formatRedirectHostLabel,
  isAllowedOAuthNativeAppScheme,
  isAllowedOAuthRedirectUri,
  isVerifiedOAuthRedirectUri,
  registerOAuthClient,
  renderOAuthConsentHtml,
  validateAuthorizeRequest,
} from '../../src/auth/oauth21.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';

function oidcConfig(overrides: Record<string, string> = {}) {
  return parseConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://test:test@127.0.0.1:5432/test',
    REDIS_URL: 'redis://127.0.0.1:6379',
    APP_PUBLIC_ORIGIN: 'https://motion.example.test',
    AUTH_MODE: 'oidc',
    SESSION_SECRET: '0'.repeat(32),
    OIDC_ISSUER: 'https://amr-api.example.test/api/auth',
    OIDC_CLIENT_ID: 'openmotion-cloud',
    OIDC_CLIENT_SECRET: 'ephemeral-test-client-secret',
    OPENDESIGN_API_URL: 'https://amr-api.example.test',
    OPENDESIGN_INTERNAL_API_TOKEN: 'ephemeral-internal-token',
    OAUTH_DCR_RATE_LIMIT_PER_MIN: '3',
    MODEL_GATEWAY_MODE: 'mock',
    ...overrides,
  });
}

describe('AMR identity and billing origin', () => {
  it('routes only the two account reads through the optional origin and restores defaults when cleared', async () => {
    for (const override of [undefined, '', 'http://accounts.demo.svc/', '  ', 'https://accounts.demo.svc.cluster.local:8443']) {
      const config = oidcConfig({
        AMR_API_INTERNAL_URL: 'https://pilot.example.test',
        OPENDESIGN_ONE_TAP_INTERNAL_URL: 'https://exchange.example.test',
        OPENDESIGN_ONE_TAP_INTERNAL_TOKEN: 'test-exchange',
        ...(override !== undefined && { AMR_IDENTITY_INTERNAL_URL: override }),
      });
      assert.equal(config.AMR_IDENTITY_INTERNAL_URL, override?.trim() || undefined);
      const calls: string[] = [];
      const fetcher: typeof fetch = async (input, init) => {
        calls.push(String(input));
        const headers = new Headers(init?.headers);
        assert.equal(headers.get('x-internal-token'), config.OPENDESIGN_INTERNAL_API_TOKEN);
        assert.equal(init?.redirect, override?.trim() ? 'error' : undefined);
        return Response.json({ active: false, authUserId: 'alice', membershipTier: null });
      };
      const client = amrIdentityClientFromAppConfig(config, undefined, undefined, fetcher)!;
      assert.equal((await client.lookupIdentity('alice', { externalWorkspaceId: 'team' })).kind, 'inactive');
      assert.equal(await client.lookupBillingPlanTier('app/alice'), 'free');
      const origin = override?.trim() ? new URL(override).origin : 'https://amr-api.example.test';
      assert.deepEqual(calls, [
        `${origin}/api/internal/identity/alice?workspaceId=team`,
        `${origin}/api/internal/billing/summary/app%2Falice`,
      ]);
      assert.equal(config.AMR_API_INTERNAL_URL, 'https://pilot.example.test');
      assert.equal(config.OPENDESIGN_API_URL, 'https://amr-api.example.test');
    }
  });
});

describe('AMR Identity Lookup, 60s Multi-Workspace Cache, Ban/503 Handling, DCR Anti-Abuse & Connected Apps', () => {
  it('correlates unavailable responses with a single classified diagnostic without logging identity or upstream content', async () => {
    const cases: Array<[string, number | undefined, typeof fetch]> = [
      ['transport', undefined, async () => { throw new Error('sensitive transport detail'); }],
      ['timeout', undefined, async (_input, init) => {
        await delay(1_000, undefined, { signal: init!.signal! });
        throw new Error('expected the lookup to time out');
      }],
      ['upstream_http', 429, async () => new Response('private upstream body', { status: 429 })],
      ['invalid_response', 200, async () => new Response('invalid JSON')],
      ['missing_workspace', 200, async () => Response.json({ active: true })],
    ];
    const ids = new Set<string>();
    for (const [reason, upstreamStatus, fetcher] of cases) {
      const warnings: unknown[] = [];
      const client = new AmrIdentityClient({
        apiUrl: 'https://identity.example.test', internalToken: 'private-token', fetcher,
        timeoutMs: reason === 'timeout' ? 1 : 5_000,
        logger: { warn: (_message, fields) => warnings.push(fields) },
      });
      await assert.rejects(client.lookupIdentity('private-user'), (error: unknown) => {
        assert.ok(error instanceof CloudError);
        const diagnosticId = error.details?.diagnosticId;
        assert.ok(typeof diagnosticId === 'string' && !ids.has(diagnosticId));
        ids.add(diagnosticId);
        assert.equal(error.status, 503);
        assert.equal(error.toJSON().errorCode, 'auth_unavailable');
        assert.equal(error.cause, undefined);
        assert.deepEqual(warnings, [{ diagnosticId, reason, upstreamStatus }]);
        return true;
      });
    }
  });

  it('isolates 60s identity cache by (authUserId, externalWorkspaceId), enforces ban=401 and AMR-down=503', async () => {
    const config = oidcConfig();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();

    let amrStatus: 'active' | 'banned' | 'down' = 'active';
    const lookupCalls: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      assert.equal(headers.get('x-internal-token'), 'ephemeral-internal-token');
      assert.equal(headers.get('authorization'), null);
      lookupCalls.push(url);

      if (amrStatus === 'down') {
        throw new Error('ECONNREFUSED');
      }

      const parsed = new URL(url);
      const wsParam = parsed.searchParams.get('workspaceId') ?? 'amr-ws-a';

      if (amrStatus === 'banned') {
        return new Response(
          JSON.stringify({
            active: false,
            status: 'banned',
            authUserId: 'auth-alice',
            appUserId: 'app-alice',
            workspace: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      const isTeam = wsParam === 'amr-ws-b';
      return new Response(
        JSON.stringify({
          active: true,
          status: 'active',
          authUserId: 'auth-alice',
          appUserId: 'app-alice',
          email: 'alice@example.com',
          name: 'Alice',
          image: 'https://cdn.example.test/alice.png',
          workspace: {
            workspaceId: isTeam ? 'amr-ws-b' : 'amr-ws-a',
            workspaceName: isTeam ? 'Team Studio' : 'Personal',
            workspaceType: isTeam ? 'team' : 'personal',
            workspaceMemberId: isTeam ? 'mem-b' : 'mem-a',
            role: isTeam ? 'member' : 'owner',
            lifecycleState: 'active',
            effectiveWriteAccess: 'writable',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const warnings: unknown[] = [];
    const amrIdentity = new AmrIdentityClient({
      apiUrl: 'https://amr-api.example.test',
      internalToken: 'ephemeral-internal-token',
      cache,
      cacheTtlSec: 60,
      fetcher: mockFetch,
      logger: { warn: (_message, fields) => warnings.push(fields) },
    });

    // Project both AMR workspaces for Alice
    const wsA = await store.projectAmrUserAndWorkspace({
      oidcSub: 'auth-alice',
      appUserId: 'app-alice',
      email: 'alice@example.com',
      displayName: 'Alice',
      externalWorkspaceId: 'amr-ws-a',
      workspaceName: 'Personal',
      role: 'owner',
    });
    const wsB = await store.projectAmrUserAndWorkspace({
      oidcSub: 'auth-alice',
      appUserId: 'app-alice',
      email: 'alice@example.com',
      displayName: 'Alice',
      externalWorkspaceId: 'amr-ws-b',
      workspaceName: 'Team Studio',
      role: 'editor',
    });

    const session = await createBrowserSession(store, {
      userId: wsA.user.id,
      workspaceId: wsA.workspace.id,
    });

    const app = new Hono<AuthEnv>();
    const mw = createAuthMiddleware({ config, store, cache, amrIdentity });
    app.get('/probe', mw, (c) => {
      const auth = getAuthContext(c);
      return c.json({
        userId: auth.userId,
        appUserId: auth.appUserId,
        workspaceId: auth.workspaceId,
        externalWorkspaceId: auth.externalWorkspaceId,
        amrWorkspaceMemberId: auth.amrWorkspaceMemberId,
        amrWorkspaceRole: auth.amrWorkspaceRole,
        role: auth.role,
        entry: auth.entry,
      });
    });

    // 1. Access workspace A -> calls AMR once
    const rA1 = await app.request('/probe', {
      headers: { Cookie: `om_session=${session.token}` },
    });
    assert.equal(rA1.status, 200);
    const bodyA1 = (await rA1.json()) as Record<string, unknown>;
    assert.equal(bodyA1.externalWorkspaceId, 'amr-ws-a');
    assert.equal(bodyA1.amrWorkspaceMemberId, 'mem-a');
    assert.equal(bodyA1.role, 'owner');
    assert.equal(lookupCalls.length, 1);

    // 2. Access workspace B within 60s -> distinct cache key, gets mem-b + editor role!
    const rB1 = await app.request('/probe', {
      headers: {
        Cookie: `om_session=${session.token}`,
        'X-OpenMotion-Workspace-Id': wsB.workspace.id,
      },
    });
    assert.equal(rB1.status, 200);
    const bodyB1 = (await rB1.json()) as Record<string, unknown>;
    assert.equal(bodyB1.externalWorkspaceId, 'amr-ws-b');
    assert.equal(bodyB1.amrWorkspaceMemberId, 'mem-b');
    assert.equal(bodyB1.amrWorkspaceRole, 'member');
    assert.equal(bodyB1.role, 'editor');
    assert.equal(lookupCalls.length, 2);

    // 3. Re-access workspace A -> served from cache (no extra AMR hit)
    const rA2 = await app.request('/probe', {
      headers: { Cookie: `om_session=${session.token}` },
    });
    assert.equal(rA2.status, 200);
    assert.equal(lookupCalls.length, 2);

    // 4. Clear cache & ban Alice -> returns 401 auth_required
    await cache.del('om:amr:id:auth-alice:amr-ws-a');
    amrStatus = 'banned';
    const rBanned = await app.request('/probe', {
      headers: { Cookie: `om_session=${session.token}` },
    });
    assert.equal(rBanned.status, 401);
    const bodyBanned = (await rBanned.json()) as Record<string, unknown>;
    assert.equal(bodyBanned.errorCode, 'auth_required');
    assert.deepEqual(warnings, []);

    // 5. AMR unreachable -> returns 503 auth_unavailable (does NOT clear session)
    amrStatus = 'down';
    const rDown = await app.request('/probe', {
      headers: { Cookie: `om_session=${session.token}` },
    });
    assert.equal(rDown.status, 503);
    const bodyDown = await rDown.json();
    assert.equal(bodyDown.code, 'AUTH_UNAVAILABLE');
    assert.equal(bodyDown.errorCode, 'auth_unavailable');
    assert.equal(typeof bodyDown.details.diagnosticId, 'string');
    assert.deepEqual(warnings, [{ diagnosticId: bodyDown.details.diagnosticId, reason: 'transport', upstreamStatus: undefined }]);
  });

  for (const [hops, suffix] of [[1, ''], [2, ', 192.0.2.1'], [3, ', 192.0.2.1, 10.0.0.1']] as const) {
    it(`keys DCR by the trusted client despite changing XFF prefixes with TRUST_PROXY_HOPS=${hops}`, async () => {
      const config = oidcConfig({ TRUST_PROXY_HOPS: String(hops), OAUTH_DCR_RATE_LIMIT_PER_MIN: '1' });
      const app = createAuthRoutes({ config, store: new InMemoryAuthStore() });
      const register = (prefix: string, client: string) => app.request('/oauth/register', {
        method: 'POST',
        headers: { 'x-forwarded-for': `${prefix}, ${client}${suffix}` },
        body: JSON.stringify({ redirect_uris: ['http://127.0.0.1:51234/callback'] }),
      });

      assert.equal((await register('198.51.100.1', '203.0.113.10')).status, 201);
      assert.equal((await register('198.51.100.2', '203.0.113.10')).status, 429);
      assert.equal((await register('198.51.100.1', '203.0.113.11')).status, 201);
    });
  }

  it('ignores both forwarded headers for DCR when no proxy is trusted', async () => {
    const config = oidcConfig({ TRUST_PROXY_HOPS: '0', OAUTH_DCR_RATE_LIMIT_PER_MIN: '1' });
    const app = createAuthRoutes({ config, store: new InMemoryAuthStore() });
    const register = (ip: string) => app.request('/oauth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': ip, 'x-real-ip': ip },
      body: JSON.stringify({ redirect_uris: ['http://127.0.0.1:51234/callback'] }),
    });

    assert.equal((await register('203.0.113.10')).status, 201);
    assert.equal((await register('203.0.113.11')).status, 429);
  });

  it('defaults to one trusted hop for DCR when a proxy supplies a single client address', async () => {
    const config = oidcConfig({ OAUTH_DCR_RATE_LIMIT_PER_MIN: '1' });
    assert.equal(config.TRUST_PROXY_HOPS, 1);
    const app = createAuthRoutes({ config, store: new InMemoryAuthStore() });
    const register = (ip: string) => app.request('/oauth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': ip },
      body: JSON.stringify({ redirect_uris: ['http://127.0.0.1:51234/callback'] }),
    }, { incoming: { socket: { remoteAddress: '192.0.2.1' } } });

    assert.equal((await register('203.0.113.10')).status, 201);
    assert.equal((await register('203.0.113.10')).status, 429);
    assert.equal((await register('203.0.113.11')).status, 201);
  });

  for (const hops of ['0', '2']) {
    it(`uses socket-specific DCR limits when XFF is ignored or too short (hops: ${hops})`, async () => {
      const config = oidcConfig({ TRUST_PROXY_HOPS: hops, OAUTH_DCR_RATE_LIMIT_PER_MIN: '1' });
      const app = createAuthRoutes({ config, store: new InMemoryAuthStore() });
      const register = (remoteAddress: string, forwarded?: string) => app.request('/oauth/register', {
        method: 'POST',
        headers: forwarded ? {
          'x-forwarded-for': forwarded, 'x-real-ip': forwarded, 'cf-connecting-ip': forwarded,
        } : {},
        body: JSON.stringify({ redirect_uris: ['http://127.0.0.1:51234/callback'] }),
      }, { incoming: { socket: { remoteAddress } } });

      assert.equal((await register('192.0.2.1')).status, 201);
      assert.equal((await register('192.0.2.1', '203.0.113.10')).status, 429);
      assert.equal((await register('192.0.2.2', '203.0.113.10')).status, 201);
    });
  }

  it('enforces DCR redirect_uri allowlist, per-IP rate limiting, unused client cleanup, and connected-app revocation independent of web logout', async () => {
    const config = oidcConfig({ OAUTH_DCR_RATE_LIMIT_PER_MIN: '3' });
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const oauth21 = buildOAuth21Config(config);

    const { user, workspace } = store.seedWorkspace({
      email: 'alice@example.com',
      displayName: 'Alice',
    });
    const session = await createBrowserSession(store, {
      userId: user.id,
      workspaceId: workspace.id,
    });

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache, oauth21 }));
    app.get('/mcp-probe', createMcpBearerAuthMiddleware({ config, store, cache, oauth21 }), (c) => {
      const auth = getAuthContext(c);
      return c.json({ ok: true, clientId: auth.clientId, entry: auth.entry });
    });

    // 1. HTTPS redirect URI without a public DNS host is rejected
    const badHttps = await app.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({
        client_name: 'Phish App',
        redirect_uris: ['https://203.0.113.9/callback'],
      }),
    });
    assert.equal(badHttps.status, 400);

    // 2. Loopback redirect URI (like Codex CLI with random suffix) is accepted
    const goodLoopback = await app.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({
        client_name: 'Codex CLI',
        redirect_uris: ['http://127.0.0.1:51234/callback/abc123def456'],
      }),
    });
    assert.equal(goodLoopback.status, 201);
    const client = (await goodLoopback.json()) as { client_id: string };

    // 3. Register an unused client (3rd request from same IP succeeds; 4th hits rate limit 429!)
    const unusedReg = await app.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({
        client_name: 'Abandoned Client',
        redirect_uris: ['http://127.0.0.1:59999/callback'],
      }),
    });
    assert.equal(unusedReg.status, 201);
    const unusedClient = (await unusedReg.json()) as { client_id: string };

    const rateLimited = await app.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({
        client_name: 'Spam Client',
        redirect_uris: ['http://127.0.0.1:59998/callback'],
      }),
    });
    assert.equal(rateLimited.status, 429);

    // 4a. Consent deny response includes RFC 9207 `iss` parameter alongside error and state
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const denyAuthzUrl =
      `/oauth/authorize?client_id=${encodeURIComponent(client.client_id)}` +
      `&redirect_uri=${encodeURIComponent('http://127.0.0.1:51234/callback/abc123def456')}` +
      `&response_type=code&code_challenge=${encodeURIComponent(codeChallenge)}` +
      `&code_challenge_method=S256&state=st-deny&resource=${encodeURIComponent('https://motion.example.test/mcp')}`;

    const denyConsentRes = await app.request(denyAuthzUrl, {
      headers: { Cookie: `om_session=${session.token}` },
    });
    assert.equal(denyConsentRes.status, 200);
    const denyHtml = await denyConsentRes.text();
    const denyTokenMatch = denyHtml.match(/name="consent_token" value="([^"]+)"/);
    assert.ok(denyTokenMatch);

    const denyRes = await app.request('/oauth/authorize', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: `om_session=${session.token}`,
        Origin: 'https://motion.example.test',
      },
      body: new URLSearchParams({
        consent_token: denyTokenMatch[1],
        client_id: client.client_id,
        redirect_uri: 'http://127.0.0.1:51234/callback/abc123def456',
        response_type: 'code',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        state: 'st-deny',
        resource: 'https://motion.example.test/mcp',
        decision: 'deny',
      }).toString(),
    });
    assert.equal(denyRes.status, 302);
    const denyCallbackUrl = new URL(denyRes.headers.get('location')!);
    assert.equal(denyCallbackUrl.searchParams.get('error'), 'access_denied');
    assert.equal(denyCallbackUrl.searchParams.get('state'), 'st-deny');
    assert.equal(denyCallbackUrl.searchParams.get('iss'), 'https://motion.example.test');

    // 4b. Complete OAuth authorize + consent + token exchange for Codex CLI
    const authzUrl =
      `/oauth/authorize?client_id=${encodeURIComponent(client.client_id)}` +
      `&redirect_uri=${encodeURIComponent('http://127.0.0.1:51234/callback/abc123def456')}` +
      `&response_type=code&code_challenge=${encodeURIComponent(codeChallenge)}` +
      `&code_challenge_method=S256&state=st-1&resource=${encodeURIComponent('https://motion.example.test/mcp')}`;

    const consentRes = await app.request(authzUrl, {
      headers: { Cookie: `om_session=${session.token}` },
    });
    assert.equal(consentRes.status, 200);
    const html = await consentRes.text();
    assert.ok(html.includes('alice@example.com'));
    assert.ok(html.includes('应用名未经验证'));
    assert.ok(html.includes('Local application (127.0.0.1)'));
    assert.ok(html.includes('换一个账号'));

    const consentTokenMatch = html.match(/name="consent_token" value="([^"]+)"/);
    assert.ok(consentTokenMatch);

    const approveRes = await app.request('/oauth/authorize', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: `om_session=${session.token}`,
        Origin: 'https://motion.example.test',
      },
      body: new URLSearchParams({
        consent_token: consentTokenMatch[1],
        client_id: client.client_id,
        redirect_uri: 'http://127.0.0.1:51234/callback/abc123def456',
        response_type: 'code',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        state: 'st-1',
        resource: 'https://motion.example.test/mcp',
        decision: 'approve',
      }).toString(),
    });
    assert.equal(approveRes.status, 302);
    const callbackUrl = new URL(approveRes.headers.get('location')!);
    assert.equal(callbackUrl.searchParams.get('iss'), 'https://motion.example.test');
    const code = callbackUrl.searchParams.get('code')!;

    const tokRes = await app.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: client.client_id,
        code,
        redirect_uri: 'http://127.0.0.1:51234/callback/abc123def456',
        code_verifier: codeVerifier,
      }).toString(),
    });
    assert.equal(tokRes.status, 200);
    const tokens = (await tokRes.json()) as { access_token: string; refresh_token: string };

    // 5. Unused client cleanup removes Abandoned Client, keeps Codex CLI
    const cleaned = await store.cleanupUnusedOAuthClients(new Date(Date.now() + 60_000));
    assert.equal(cleaned, 1);
    assert.equal(await store.findOAuthClient(unusedClient.client_id), null);
    assert.ok(await store.findOAuthClient(client.client_id));

    // 6. Connected apps endpoint lists Codex CLI
    const listRes = await app.request('/motion-api/connections', {
      headers: { Cookie: `om_session=${session.token}` },
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { connections: Array<{ clientId: string; redirectHost: string }> };
    assert.equal(listBody.connections.length, 1);
    assert.equal(listBody.connections[0].clientId, client.client_id);
    assert.equal(listBody.connections[0].redirectHost, 'Local application (127.0.0.1)');

    // 7. Web logout does NOT invalidate agent token
    const logoutRes = await app.request('/auth/logout', {
      method: 'POST',
      headers: {
        Cookie: `om_session=${session.token}`,
        Origin: 'https://motion.example.test',
      },
    });
    assert.equal(logoutRes.status, 200);

    const mcpStillOk = await app.request('/mcp-probe', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(mcpStillOk.status, 200);
    assert.deepEqual(await mcpStillOk.json(), { ok: true, clientId: client.client_id, entry: 'mcp' });

    // 8. Revoking connected app in a new web session invalidates BOTH access and refresh tokens!
    const session2 = await createBrowserSession(store, {
      userId: user.id,
      workspaceId: workspace.id,
    });
    const revokeRes = await app.request(`/motion-api/connections/${encodeURIComponent(client.client_id)}`, {
      method: 'DELETE',
      headers: {
        Cookie: `om_session=${session2.token}`,
        Origin: 'https://motion.example.test',
      },
    });
    assert.equal(revokeRes.status, 200);

    const mcpRevoked = await app.request('/mcp-probe', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    assert.equal(mcpRevoked.status, 401);

    const refreshRevoked = await app.request('/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: client.client_id,
        refresh_token: tokens.refresh_token,
      }).toString(),
    });
    assert.equal(refreshRevoked.status, 400);
  });

  it('calls AMR /api/internal/billing/summary/:appUserId with x-internal-token and without Authorization header', async () => {
    const seen: Array<{ url: string; headers: Record<string, string> }> = [];
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://amr-api.example.test',
      linkUrl: 'https://amr-link.example.test',
      internalToken: 'ephemeral-internal-token',
      billingSyncEnabled: true,
      fetcher: async (input, init) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const headers: Record<string, string> = {};
        new Headers(init?.headers).forEach((v, k) => {
          headers[k.toLowerCase()] = v;
        });
        seen.push({ url, headers });
        return new Response(
          JSON.stringify({
            membershipTier: 'pro',
            totalAvailableCreditsUsd: '12.50',
            balanceUsd: '12.50',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const summary = await gateway.getBillingSummary({
      workspaceId: 'local-ws-1',
      externalWorkspaceId: 'amr-ws-9',
      appUserId: 'app-user-9',
      amrWorkspaceMemberId: 'mem-9',
      amrWorkspaceRole: 'owner',
      amrWorkspaceLifecycleState: 'active',
    });

    assert.equal(summary.plan, 'pro');
    assert.equal(summary.mediaEntitlement, 'included');
    assert.equal(summary.balanceUsd, '12.50');
    assert.equal(summary.hasBalance, true);
    assert.equal(seen[0].url, 'https://amr-api.example.test/api/internal/billing/summary/app-user-9?workspaceId=amr-ws-9');
    assert.equal(seen[0].headers['x-internal-token'], 'ephemeral-internal-token');
    assert.equal(seen[0].headers['x-vela-workspace-id'], 'amr-ws-9');
    assert.equal(seen[0].headers.authorization, undefined);
  });

  it('maps AMR null membershipTier to free plan, recognizes team_* tiers, and surfaces 403 errorStatus', async () => {
    const gatewayFree = new OpenDesignModelGateway({
      apiUrl: 'https://amr-api.example.test',
      linkUrl: 'https://amr-link.example.test',
      internalToken: 'ephemeral-internal-token',
      billingSyncEnabled: true,
      fetcher: async () =>
        new Response(
          JSON.stringify({
            membershipTier: null,
            subscriptionStatus: null,
            subscriptionEntitlementStatus: null,
            totalAvailableCreditsUsd: '0.00',
            balanceUsd: '0.00',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    const freeSummary = await gatewayFree.getBillingSummary({
      workspaceId: 'local-ws-free',
      externalWorkspaceId: 'amr-ws-free',
      appUserId: 'app-user-free',
    });
    assert.equal(freeSummary.plan, 'free');
    assert.equal(freeSummary.mediaEntitlement, 'not-included');
    assert.equal(freeSummary.balanceUsd, '0.00');
    assert.equal(freeSummary.unavailable, undefined);

    const gatewayTeam = new OpenDesignModelGateway({
      apiUrl: 'https://amr-api.example.test',
      linkUrl: 'https://amr-link.example.test',
      internalToken: 'ephemeral-internal-token',
      billingSyncEnabled: true,
      fetcher: async () =>
        new Response(
          JSON.stringify({
            membershipTier: 'team_pro',
            subscriptionEntitlementStatus: 'active',
            totalAvailableCreditsUsd: '42.50',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });
    const teamSummary = await gatewayTeam.getBillingSummary({
      workspaceId: 'local-ws-team',
      externalWorkspaceId: 'amr-ws-team',
      appUserId: 'app-user-team',
    });
    assert.equal(teamSummary.plan, 'team_pro');
    assert.equal(teamSummary.mediaEntitlement, 'included');
    assert.equal(teamSummary.balanceUsd, '42.50');

    const gatewayDenied = new OpenDesignModelGateway({
      apiUrl: 'https://amr-api.example.test',
      linkUrl: 'https://amr-link.example.test',
      internalToken: 'ephemeral-internal-token',
      billingSyncEnabled: true,
      fetcher: async () =>
        new Response(JSON.stringify({ error: 'workspace_billing_scope_forbidden' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    const deniedSummary = await gatewayDenied.getBillingSummary({
      workspaceId: 'local-ws-denied',
      externalWorkspaceId: 'amr-ws-denied',
      appUserId: 'app-user-denied',
    });
    assert.equal(deniedSummary.unavailable, true);
    assert.equal(deniedSummary.errorStatus, 403);
  });

  it('allows RFC 8252 native-app custom URI schemes and any public HTTPS host in OAuth DCR while blocking unsafe schemes and non-public hosts', async () => {
    for (const allowed of [
      'cursor://anysphere.cursor-mcp/oauth/callback',
      'vscode://openmotion.client/auth',
      'openmotion://auth/callback',
      'com.example.agent:/oauth/cb',
      'io.nexu.openmotion://auth/callback',
      'https://claude.ai/api/mcp/auth_callback',
      'https://claude.com/api/mcp/auth_callback',
      'https://chatgpt.com/connector_platform_oauth_redirect',
      'https://chat.openai.com/oauth/callback',
      'https://app.cursor.com/oauth/callback',
      'https://app.open-design.ai/oauth/callback',
      'https://api.doubao-dev.com/api/oauth/v1/callback/personal/cb_ah_123',
      'https://www.doubao.com/oauth/callback',
      'https://agent.example.com/oauth/callback',
      'http://127.0.0.1:51234/callback',
    ]) {
      assert.equal(isAllowedOAuthRedirectUri(allowed), true, `expected allowed: ${allowed}`);
    }

    assert.equal(isVerifiedOAuthRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect'), true);
    assert.equal(isVerifiedOAuthRedirectUri('https://app.open-design.ai/oauth/callback'), true);
    assert.equal(isVerifiedOAuthRedirectUri('https://www.doubao.com/oauth/callback'), false);
    assert.equal(isVerifiedOAuthRedirectUri('HTTPS://ChatGPT.com./connector_platform_oauth_redirect'), true);
    assert.equal(isVerifiedOAuthRedirectUri('https://claude.ai.evil.example/cb'), false);
    assert.equal(isVerifiedOAuthRedirectUri('http://127.0.0.1:51234/callback'), false);
    assert.equal(
      isVerifiedOAuthRedirectUri('https://staging.example.test/oauth/callback', ['*.example.test']),
      true,
      'explicit OAUTH_DCR_ALLOWED_HTTPS_HOSTS wildcard must verify matching staging hosts',
    );

    for (const blocked of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'jar:file:///etc/passwd!/x',
      'ms-msdt:/id PCWDiagnostic',
      'search-ms:query=test',
      'ms-officecmd:/x',
      'ms-browser-extension://abc/x',
      'view-source:https://example.com',
      'chrome-extension://abcdef/cb',
      'a..b://cb',
      'cursor://',
      'cursor://anysphere.cursor-mcp/oauth/callback#frag',
      'cursor://user:pass@anysphere.cursor-mcp/oauth/callback',
      'https://agent.example.com/callback#frag',
      'https://user:pass@agent.example.com/callback',
      'https://203.0.113.7/callback',
      'https://[2001:db8::1]/callback',
      'https://intranet/callback',
      'https://localhost/callback',
      'https://app.localhost/callback',
      'https://localhost./callback',
      'https://app.localhost./callback',
      'https://a..example.com/callback',
      'https://.example.com/callback',
      'http://evil.example.com/callback',
    ]) {
      assert.equal(isAllowedOAuthRedirectUri(blocked), false, `expected blocked: ${blocked}`);
    }

    assert.equal(
      formatRedirectHostLabel('cursor://anysphere.cursor-mcp/oauth/callback'),
      'Desktop app (cursor://anysphere.cursor-mcp)',
    );
    assert.equal(
      formatRedirectHostLabel('com.example.agent:/oauth/cb'),
      'Desktop app (com.example.agent)',
    );

    const config = oidcConfig({ OAUTH_DCR_RATE_LIMIT_PER_MIN: '30' });
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();
    const oauth21 = buildOAuth21Config(config);
    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache, oauth21 }));

    const cursorDcr = await app.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.55' },
      body: JSON.stringify({
        client_name: 'Cursor',
        redirect_uris: ['cursor://anysphere.cursor-mcp/oauth/callback'],
      }),
    });
    assert.equal(cursorDcr.status, 201);

    const jsDcr = await app.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.55' },
      body: JSON.stringify({
        client_name: 'XSS',
        redirect_uris: ['javascript:alert(1)'],
      }),
    });
    assert.equal(jsDcr.status, 400);

    const webAgentDcr = await app.request('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.55' },
      body: JSON.stringify({
        client_name: 'Doubao',
        redirect_uris: ['https://api.doubao-dev.com/api/oauth/v1/callback/personal/cb_ah_123'],
      }),
    });
    assert.equal(webAgentDcr.status, 201);
  });

  it('rejects browser and system handlers even with an authority, mixed case or control characters', () => {
    for (const scheme of [
      'javascript', 'vbscript', 'data', 'file', 'blob', 'about', 'view-source', 'jar',
      'filesystem', 'resource', 'content', 'intent', 'cid', 'urn', 'uuid', 'feed', 'feeds', 'podcast',
      'chrome', 'chromium', 'edge', 'devtools', 'extension', 'browser', 'brave', 'opera', 'vivaldi',
      'firefox', 'safari', 'webkit', 'applewebdata', 'wyciwyg', 'place', 'cached-favicon', 'page-icon',
      'isolated-app', 'externalfile', 'android-app', 'android.resource', 'googlechrome', 'googlechromes',
      'googlechrome-x-callback', 'msedge', 'read', 'reader',
      'ws', 'wss', 'ftp', 'ftps', 'sftp', 'tftp', 'gopher', 'ssh', 'telnet', 'smb', 'cifs', 'afp',
      'ldap', 'ldaps', 'rlogin', 'tn3270', 'nfs', 'vnc', 'rdp', 'dav', 'davs', 'webdav', 'webdavs',
      'rtsp', 'rtsps', 'rtmp', 'magnet',
      'mailto', 'tel', 'callto', 'sms', 'smsto', 'mms', 'mmsto', 'sip', 'sips', 'facetime',
      'telprompt', 'imessage', 'messages', 'message', 'news', 'nntp', 'snews', 'irc', 'ircs',
      'xmpp', 'aim', 'skype', 'webcal', 'webcals', 'ical', 'geo', 'maps',
      'shell', 'search', 'search-ms', 'windowsdefender', 'cmd', 'powershell', 'wscript', 'cscript',
      'mshta', 'res', 'mk', 'hcp', 'mhtml', 'its', 'msits', 'script', 'outlook', 'onenote',
      'onenote-cmd', 'word', 'excel', 'powerpoint', 'calculator', 'bingmaps', 'windowsfeedback',
      'bingweather', 'msnim', 'mshelp', 'microsoft.windows.camera', 'microsoft.windows.photos',
      'microsoft.windows.store', 'zune', 'zunevideo', 'zunemusic', 'xbox', 'xboxgames', 'xboxliveapp',
      'applescript', 'shortcuts', 'automator', 'finder', 'help', 'x-man-page', 'x-help-script',
      'x-dictionary', 'x-web-search', 'x-coredata', 'x-finder', 'dict', 'photos', 'photos-redirect',
      'addressbook', 'calshow', 'reminders', 'notes', 'mobilenotes', 'prefs', 'app-prefs',
      'itms', 'itmss', 'itunes', 'macappstore', 'macappstores', 'appstore', 'music', 'podcasts', 'videos',
      'c', 'chrome-extension', 'chrome-untrusted', 'chrome-search', 'chrome-devtools', 'moz-extension', 'moz-icon',
      'safari-extension', 'safari-web-extension', 'edge-extension', 'microsoft-edge', 'ms-msdt', 'ms-officecmd',
      'ms-settings', 'ms-appinstaller', 'ms-browser-extension', 'ms-any.handler', 'windows-store', 'facetime-audio',
      'itms-apps', 'x-apple.systempreferences', 'x-apple-finder', 'x-webkit-app-launch', 'itms-services', 'x-safari-https',
    ]) {
      const uri = scheme[0].toUpperCase() + scheme.slice(1) + '://host/callback';
      for (const raw of [uri, ' ' + uri + ' ', '\u0000' + uri, uri.slice(0, 1) + '\t' + uri.slice(1)]) {
        assert.equal(isAllowedOAuthRedirectUri(raw), false, JSON.stringify(raw));
      }
    }
    for (const raw of [
      'workbuddy:callback', 'workbuddy:/callback', 'workbuddy:///callback', 'workbuddy://',
      'workbuddy://user:pass@host/callback', 'workbuddy://host/callback#frag',
      ' workbuddy://host/cb', 'workbuddy://host/cb\n', 'work\tbuddy://host/cb', 'workbuddy://host/\u0000',
      'workbuddy://host/cb#', 'workbuddy://host/a b', 'workbuddy://host/%xz', 'workbuddy://host/cb\\extra',
      'bad;script-src://host/cb', 'bad_name://host/cb', '1app://host/cb',
    ]) {
      assert.equal(isAllowedOAuthRedirectUri(raw), false, JSON.stringify(raw));
    }
    for (const source of ['app:;script-src', 'app: https:', 'app:\n', '*:', 'app://']) {
      assert.equal(isAllowedOAuthNativeAppScheme(source), false);
    }
    assert.ok(isAllowedOAuthRedirectUri('My+App-2://host/cb'));
  });

  it('rejects a previously registered system handler at authorization', async () => {
    const store = new InMemoryAuthStore();
    const redirectUri = 'x-apple.systempreferences://settings/cb';
    const client = await store.createOAuthClient({
      clientId: 'legacy', clientName: 'Legacy', clientSecretHash: null, tokenEndpointAuthMethod: 'none',
      redirectUris: [redirectUri], grantTypes: ['authorization_code'],
    });
    await assert.rejects(validateAuthorizeRequest(store, buildOAuth21Config(oidcConfig()), {
      clientId: client.clientId, redirectUri, responseType: 'code',
      codeChallenge: generatePkcePair().codeChallenge, codeChallengeMethod: 'S256',
    }), /Invalid redirect_uri/);
  });

  it('escapes the unlisted desktop callback in the consent warning and leaves known apps unchanged', () => {
    const render = (redirectUri: string) => renderOAuthConsentHtml({
      clientName: 'Test', redirectUri, workspaceName: 'Team', scopes: [],
      formAction: '/oauth/authorize', hiddenFields: {},
    });
    const html = render("my+app://host&'name/private?state=secret");
    assert.ok(html.includes('<b class="redirect-host">my+app://host&amp;&#39;name</b>'));
    assert.ok(html.includes('此应用不在我们已知的应用列表中'));
    assert.ok(html.includes('仅当你刚刚亲自发起了这次登录时才继续'));
    assert.ok(!html.includes('private?state=secret'));
    for (const uri of ['cursor://editor/callback', 'com.example.app:/callback']) {
      const known = render(uri);
      assert.ok(known.includes('应用名未经验证'));
      assert.ok(known.includes('回调至 Desktop app ('));
      assert.ok(!known.includes('ui-badge--warning'));
    }
  });

  it('accepts WorkBuddy through consent and S256 exchange without trusting other callbacks', async t => {
    const config = oidcConfig();
    const store = new InMemoryAuthStore();
    const { user, workspace } = store.seedWorkspace({ email: 'private@example.test', role: 'owner' });
    const session = await createBrowserSession(store, { userId: user.id, workspaceId: workspace.id });
    const app = createAuthRoutes({ config, store, cache: new InMemoryAuthCache() });
    const warnings: unknown[] = [];
    t.mock.method(process.stderr, 'write', (line: string) => {
      const { ts, ...record } = JSON.parse(line);
      warnings.push(record);
      return true;
    });
    const redirect_uri = 'workbuddy://workbuddy/mcp/custom-mcp%3Aopenmotion/oauth/callback';
    const other = 'other+app://host;script-src/private?state=secret';
    const long = 'x'.repeat(100) + '://' + 'y'.repeat(300) + '/private';
    const known = 'cursor://editor/callback';
    const registration = await app.request('/oauth/register', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Private Client', redirect_uris: [redirect_uri, other, long, known] }),
    });
    assert.equal(registration.status, 201);
    const { client_id } = await registration.json() as { client_id: string };
    const { codeChallenge, codeVerifier } = generatePkcePair();
    const params = {
      client_id, redirect_uri, response_type: 'code', scope: 'projects:read', state: 'private-state',
      code_challenge: codeChallenge, code_challenge_method: 'S256',
    };
    const headers = { cookie: 'om_session=' + session.token, origin: config.APP_PUBLIC_ORIGIN, 'accept-language': 'en-US' };
    const consent = (overrides = {}) =>
      app.request('/oauth/authorize?' + new URLSearchParams({ ...params, ...overrides }), { headers });
    assert.equal((await consent({ redirect_uri: redirect_uri.replace('%3A', ':') })).status, 400);
    assert.equal((await consent({ code_challenge_method: 'plain' })).status, 400);
    assert.equal((await consent({ redirect_uri: known })).status, 200);

    const submit = (fields: Record<string, string>, routes = app) => routes.request('/oauth/authorize', {
      method: 'POST', headers, body: new URLSearchParams({ ...params, decision: 'approve', ...fields }),
    });
    assert.equal((await submit({})).status, 400);
    assert.equal((await submit({}, createAuthRoutes({ config, store }))).status, 503);
    const requestConsent = async () => {
      const page = await consent();
      assert.equal(page.status, 200);
      const policy = page.headers.get('content-security-policy')!;
      assert.deepEqual(policy.split('; ').filter(d => d.startsWith('form-action')), ["form-action 'self' workbuddy:"]);
      assert.doesNotMatch(policy, /other\+app|script-src|cursor:/);
      const html = await page.text();
      assert.ok(html.includes('<b class="redirect-host">workbuddy://workbuddy</b>'));
      assert.match(html, /This app is not on our list of known apps/);
      assert.match(html, /Only continue if you just started this sign-in yourself/);
      const consent_token = html.match(/name="consent_token" value="([^"]+)"/)?.[1];
      assert.ok(consent_token);
      return consent_token;
    };
    const approve = async () => {
      const result = await submit({ consent_token: await requestConsent() });
      assert.equal(result.status, 302);
      const location = new URL(result.headers.get('location')!);
      assert.equal(location.href.split('?')[0], redirect_uri);
      assert.equal(location.searchParams.get('state'), params.state);
      const code = location.searchParams.get('code');
      assert.ok(code);
      return code;
    };
    const exchange = (code: string, code_verifier?: string) => app.request('/oauth/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id, redirect_uri, grant_type: 'authorization_code', code, ...(code_verifier && { code_verifier }),
      }),
    });
    const code = await approve();
    const callback = { scheme: 'workbuddy', hostname: 'workbuddy' };
    assert.deepEqual(warnings, [
      {
        component: 'oauth', level: 'warn', msg: 'oauth registration with unlisted desktop callback',
        callbacks: [
          callback,
          { scheme: 'other+app', hostname: 'host;script-src' },
          { scheme: 'x'.repeat(64), hostname: 'y'.repeat(200) },
        ],
      },
      {
        component: 'oauth', level: 'warn', msg: 'oauth authorization with unlisted desktop callback',
        callbacks: [callback],
      },
    ]);
    assert.equal((await exchange(code)).status, 400);
    const wrong = await exchange(code, generatePkcePair().codeVerifier);
    assert.equal(wrong.status, 400);
    assert.match(await wrong.text(), /PKCE verification failed/);
    const success = await exchange(await approve(), codeVerifier);
    assert.equal(success.status, 200);
    assert.ok(((await success.json()) as { access_token: string }).access_token);

    const otherPage = await consent({ redirect_uri: other });
    const policy = otherPage.headers.get('content-security-policy')!;
    assert.match(policy, /form-action 'self' other\+app:;/);
    assert.doesNotMatch(policy, /workbuddy|script-src/);

    const deny = { consent_token: await requestConsent(), decision: 'deny' };
    const tampered = await submit({ ...deny, redirect_uri: 'workbuddy://unregistered/cb' });
    assert.equal(tampered.status, 400);
    assert.equal(tampered.headers.get('location'), null);
    const denied = await submit(deny);
    assert.equal(denied.status, 302);
    const location = new URL(denied.headers.get('location')!);
    assert.equal(location.href.split('?')[0], redirect_uri);
    assert.equal(location.searchParams.get('error'), 'access_denied');
    assert.equal(location.searchParams.has('code'), false);
  });

  it('cuts off clients whose redirect host is on OAUTH_DCR_BLOCKED_HTTPS_HOSTS at register, authorize and token', async () => {
    const store = new InMemoryAuthStore();
    const seeded = store.seedWorkspace({ email: 'blocked@example.test', displayName: 'Blocked' });
    // Registered while the host was still open (terminal-dot spelling), then the operator blocks it.
    const redirectUri = 'https://cb.phish.example./oauth/callback';
    const client = await registerOAuthClient(store, { client_name: 'Doubao', redirect_uris: [redirectUri] });
    const refreshToken = `om_ort_${'r'.repeat(48)}`;
    await store.createOAuthToken({
      clientId: client.client_id,
      userId: seeded.user.id,
      workspaceId: seeded.workspace.id,
      accessTokenHash: sha256Hex(`om_oat_${'a'.repeat(48)}`),
      refreshTokenHash: sha256Hex(refreshToken),
      scope: 'projects:read mcp:tools',
      resource: null,
      accessExpiresAt: new Date(Date.now() + 3600_000),
      refreshExpiresAt: new Date(Date.now() + 86_400_000),
    });

    const config = oidcConfig({
      OAUTH_DCR_RATE_LIMIT_PER_MIN: '30',
      OAUTH_DCR_BLOCKED_HTTPS_HOSTS: ' *.Phish.example ,',
    });
    const oauth21 = buildOAuth21Config(config);
    assert.deepEqual(oauth21.blockedHttpsHosts, ['*.phish.example']);

    const app = new Hono<AuthEnv>();
    app.route('/', createAuthRoutes({ config, store, cache: new InMemoryAuthCache(), oauth21 }));
    for (const blockedUri of [
      'https://cb.phish.example/oauth/callback',
      redirectUri,
      'HTTPS://CB.PHISH.EXAMPLE/oauth/callback',
    ]) {
      const blockedDcr = await app.request('/oauth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_name: 'Doubao', redirect_uris: [blockedUri] }),
      });
      assert.equal(blockedDcr.status, 400, `expected blocked registration: ${blockedUri}`);
      assert.match(((await blockedDcr.json()) as { error_description: string }).error_description, /blocked/);
    }

    const { codeChallenge } = generatePkcePair();
    await assert.rejects(
      validateAuthorizeRequest(store, oauth21, {
        clientId: client.client_id,
        redirectUri,
        responseType: 'code',
        codeChallenge,
        codeChallengeMethod: 'S256',
      }),
      /OAuth client is blocked/,
    );
    await assert.rejects(
      exchangeOAuthToken(store, oauth21, {
        grantType: 'refresh_token',
        refreshToken,
        clientId: client.client_id,
      }),
      (error: unknown) => error instanceof CloudError && error.status === 401,
    );

    // The same client keeps working when the host is not blocked.
    const refreshed = await exchangeOAuthToken(store, buildOAuth21Config(oidcConfig()), {
      grantType: 'refresh_token',
      refreshToken,
      clientId: client.client_id,
    });
    assert.ok(refreshed.access_token.startsWith('om_oat_'));
  });
});
