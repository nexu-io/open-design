import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { amrPilotSessionCacheKey } from '../../src/auth/session.ts';
import { createAuthRoutes } from '../../src/auth/routes.ts';
import { InMemoryAuthCache, InMemoryAuthStore, type AuthKeyValueCache } from '../../src/auth/store.ts';
import { createAuthMiddleware, type AuthEnv } from '../../src/auth/middleware.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createAccountRoutes } from '../../src/routes/account.ts';
import { amrPilotSession, canUseBrowserPilotSession, resolveCloudPilotWriteAccess } from '../../src/auth/cloud-pilot-session.ts';
import { createApiApp, type CreateApiAppDeps } from '../../src/entrypoints/api.ts';
import { createPat } from '../../src/auth/pat.ts';
import { CLOUD_API_PREFIX } from '../../shared/api-paths.ts';

function oidcConfig(extra: Record<string, string> = {}) {
  return parseConfig({
    NODE_ENV: 'test',
    APP_DEPLOYMENT_MODE: 'cloud',
    AUTH_MODE: 'oidc',
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://localhost:5432/openmotion_test',
    REDIS_URL: 'redis://localhost:6379',
    APP_PUBLIC_ORIGIN: 'https://motion.example.com',
    PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.com',
    SESSION_SECRET: 's'.repeat(48),
    OIDC_ISSUER: 'https://amr.example.com',
    OIDC_CLIENT_ID: 'test-client',
    OIDC_CLIENT_SECRET: 'test-secret',
    OAUTH_MODE: 'proxy',
    ...extra,
  });
}

describe('Step 2 P0 Cloud Security Hardening (R2-H1, R2-H2, R2-H3)', () => {
  it('R2-H1: resolveCloudPilotWriteAccess fails closed when AMR effectiveWriteAccess is read_only or role is downgraded', async () => {
    const store = new InMemoryAuthStore();
    const { user, workspace } = store.seedWorkspace({
      email: 'editor@example.com',
      displayName: 'Editor',
      role: 'editor',
      oidcSub: 'oidc-sub-editor',
    });
    workspace.externalWorkspaceId = 'ext-ws-frozen';

    // 1. AMR reports read_only -> must deny rw even though local PG role is editor
    const frozenAllowed = await resolveCloudPilotWriteAccess(
      store,
      { workspaceId: workspace.id, userId: user.id },
      {
        authMode: 'oidc',
        amrIdentity: {
          lookupIdentity: async () => ({
            kind: 'ok' as const,
            data: {
              workspace: {
                workspaceId: 'ext-ws-frozen',
                role: 'member' as const,
                effectiveWriteAccess: 'read_only' as const,
              },
            },
          }) as never,
        },
      },
    );
    assert.equal(frozenAllowed, false);

    // 2. AMR reports inactive/missing workspace -> must deny rw
    const downgradedAllowed = await resolveCloudPilotWriteAccess(
      store,
      { workspaceId: workspace.id, userId: user.id },
      {
        authMode: 'oidc',
        amrIdentity: {
          lookupIdentity: async () => ({
            kind: 'inactive' as const,
            status: 'suspended',
          }),
        },
      },
    );
    assert.equal(downgradedAllowed, false);

    // 3. AMR lookup throws -> must fail closed (false)
    const errorAllowed = await resolveCloudPilotWriteAccess(
      store,
      { workspaceId: workspace.id, userId: user.id },
      {
        authMode: 'oidc',
        amrIdentity: {
          lookupIdentity: async () => {
            throw new Error('AMR unreachable');
          },
        },
      },
    );
    assert.equal(errorAllowed, false);

    // 4. AMR reports writable + editor -> allows rw
    const writableAllowed = await resolveCloudPilotWriteAccess(
      store,
      { workspaceId: workspace.id, userId: user.id },
      {
        authMode: 'oidc',
        amrIdentity: {
          lookupIdentity: async () => ({
            kind: 'ok' as const,
            data: {
              workspace: {
                workspaceId: 'ext-ws-frozen',
                role: 'member' as const,
                effectiveWriteAccess: 'writable' as const,
              },
            },
          }) as never,
        },
      },
    );
    assert.equal(writableAllowed, true);
  });

  it('refreshes Design review access with the existing AMR writable lifecycle rules', async () => {
    const store = new InMemoryAuthStore();
    const { user, workspace } = store.seedWorkspace({ role: 'editor', oidcSub: 'editor' });
    user.appUserId = 'app-editor';
    workspace.externalWorkspaceId = 'team';
    for (const [lifecycleState, effectiveWriteAccess, allowed] of [
      ['active', 'writable', true],
      ['billing_past_due', 'writable', true],
      ['billing_past_due', 'read_only', false],
      ['locked', 'writable', false],
      ['deleting', 'writable', false],
      ['deleted', 'writable', false],
    ] as const) {
      let bypassed = false;
      const result = await resolveCloudPilotWriteAccess(store, { userId: user.id, workspaceId: workspace.id }, {
        authMode: 'oidc',
        fresh: true,
        amrIdentity: {
          lookupIdentity: async (_subject, options) => {
            bypassed = options?.bypassCache === true && options.externalWorkspaceId === 'team';
            return {
              kind: 'ok',
              data: {
                active: true, status: 'active', authUserId: 'editor', appUserId: 'app-editor',
                email: null, name: null, image: null,
                workspace: {
                  workspaceId: 'team', workspaceName: 'Team', workspaceType: 'team', workspaceMemberId: 'member',
                  role: 'member', lifecycleState, effectiveWriteAccess,
                },
              },
            };
          },
        },
      });
      assert.equal(bypassed, true);
      assert.equal(result, allowed, lifecycleState + '/' + effectiveWriteAccess);
    }
  });

  it('R2-H2: amrPilotSession aligns workspace to active request or switched DB workspace, and /workspaces/switch updates cached AMR Pilot workspace', async () => {
    const config = oidcConfig();
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();

    const { user, workspace: personalWs } = store.seedWorkspace({
      email: 'alice@example.com',
      displayName: 'Alice',
      role: 'owner',
      oidcSub: 'oidc-sub-alice',
    });
    personalWs.externalWorkspaceId = 'ext-personal-ws';
    const { workspace: teamWs } = store.seedWorkspace({
      userId: user.id,
      email: 'alice@example.com',
      displayName: 'Alice',
      role: 'editor',
      oidcSub: 'oidc-sub-alice',
      name: 'Team Workspace',
      slug: 'team-ws',
    });
    teamWs.externalWorkspaceId = 'ext-team-ws';

    const rawToken = 'sess-token-switch-test-1234567890';
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    await store.createSession({
      workspaceId: personalWs.id,
      userId: user.id,
      tokenHash,
      csrfTokenHash: createHash('sha256').update('csrf-alice').digest('hex'),
      expiresAt: new Date(Date.now() + 3600_000),
    });

    // Seed login-time AMR Pilot identity pointing to personal workspace
    await cache.set(
      amrPilotSessionCacheKey(tokenHash),
      JSON.stringify({ actor: 'amr-actor-alice', workspace: 'ext-personal-ws' }),
      3600,
    );

    // 1. Explicit request externalWorkspaceId (e.g. X-OpenMotion-Workspace-Id) overrides login-time workspace
    const explicitSession = amrPilotSession(tokenHash, cache, store, { externalWorkspaceId: 'ext-team-ws' });
    assert.deepEqual(await explicitSession.readIdentity(), {
      actor: 'amr-actor-alice',
      workspace: 'ext-team-ws',
    });

    // 2. POST /account/workspaces/switch updates both PG session and cached AMR Pilot workspace
    const app = new Hono<AuthEnv>();
    const authMw = createAuthMiddleware({ config, store, cache });
    app.use('/account/*', authMw);
    app.route(
      '/account',
      createAccountRoutes({
        config,
        cloudTools: [],
        authStore: store,
        cache,
        gateway: { listMediaModels: async () => [] } as never,
      }),
    );

    const switchRes = await app.request('/account/workspaces/switch', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `om_session=${rawToken}`,
        origin: 'https://motion.example.com',
      },
      body: JSON.stringify({ workspaceId: teamWs.id }),
    });
    assert.equal(switchRes.status, 200);

    // Cached Pilot identity must now point to ext-team-ws (not deleted to 'unknown', not stale personal)
    const cachedAfter = JSON.parse((await cache.get(amrPilotSessionCacheKey(tokenHash))) ?? '{}');
    assert.deepEqual(cachedAfter, { actor: 'amr-actor-alice', workspace: 'ext-team-ws' });

    // 3. Detached recovery without explicit externalWorkspaceId reads DB session's switched workspace
    await cache.set(
      amrPilotSessionCacheKey(tokenHash),
      JSON.stringify({ actor: 'amr-actor-alice', workspace: 'ext-personal-ws' }),
      3600,
    );
    const detachedSession = amrPilotSession(tokenHash, cache, store);
    assert.deepEqual(await detachedSession.readIdentity(), {
      actor: 'amr-actor-alice',
      workspace: 'ext-team-ws',
    });

    // 3b. Owner-scoped bridge recovery resolves the turn owner's workspace even after session switches to another linked workspace
    await cache.set(
      amrPilotSessionCacheKey(tokenHash),
      JSON.stringify({ actor: 'amr-actor-alice', workspace: 'ext-team-ws' }),
      3600,
    );
    const ownerScopedSession = amrPilotSession(tokenHash, cache, store, { workspaceId: personalWs.id });
    assert.deepEqual(await ownerScopedSession.readIdentity(), {
      actor: 'amr-actor-alice',
      workspace: 'ext-personal-ws',
    });

    // 4. Request targeting an unlinked workspace (externalWorkspaceId: null) must NOT fall back to session workspace
    const { workspace: unlinkedWs } = store.seedWorkspace({
      userId: user.id,
      email: 'alice@example.com',
      displayName: 'Alice',
      role: 'editor',
      oidcSub: 'oidc-sub-alice',
      name: 'Unlinked Workspace',
      slug: 'unlinked-ws',
    });
    unlinkedWs.externalWorkspaceId = null;
    const unlinkedReqSession = amrPilotSession(tokenHash, cache, store, {
      workspaceId: unlinkedWs.id,
      externalWorkspaceId: null,
    });
    assert.equal(await unlinkedReqSession.readIdentity(), 'unknown');

    // 5. Switching to an unlinked workspace clears cached Pilot identity and resolves as 'unknown'
    const switchUnlinkedRes = await app.request('/account/workspaces/switch', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `om_session=${rawToken}`,
        origin: 'https://motion.example.com',
      },
      body: JSON.stringify({ workspaceId: unlinkedWs.id }),
    });
    assert.equal(switchUnlinkedRes.status, 200);
    assert.equal(await cache.get(amrPilotSessionCacheKey(tokenHash)), null);
    assert.equal(await amrPilotSession(tokenHash, cache, store).readIdentity(), 'unknown');

    // 6. Removed membership on detached turn recovery must fail closed with null
    const removedStore = {
      findActiveSessionByTokenHash: (h: string) => store.findActiveSessionByTokenHash(h),
      findMembership: async () => null,
    };
    await cache.set(
      amrPilotSessionCacheKey(tokenHash),
      JSON.stringify({ actor: 'amr-actor-alice', workspace: 'ext-team-ws' }),
      3600,
    );
    assert.equal(await amrPilotSession(tokenHash, cache, removedStore).readIdentity(), null);
  });

  it('R2-H1 wiring: createApiApp blocks cloud bridge mutations for AMR read_only sessions and missing projects:write PATs', async () => {
    const config = oidcConfig({ PAT_AUTH_ENABLED: 'true' });
    const store = new InMemoryAuthStore();
    const cache = new InMemoryAuthCache();

    const { user, workspace } = store.seedWorkspace({
      email: 'frozen@example.com',
      displayName: 'Frozen Editor',
      role: 'editor',
      oidcSub: 'oidc-sub-frozen',
    });
    workspace.externalWorkspaceId = 'ext-ws-frozen';

    const rawSession = 'frozen-session-token-1234567890';
    const sessionHash = createHash('sha256').update(rawSession).digest('hex');
    await store.createSession({
      workspaceId: workspace.id,
      userId: user.id,
      tokenHash: sessionHash,
      csrfTokenHash: createHash('sha256').update('csrf-frozen').digest('hex'),
      expiresAt: new Date(Date.now() + 3600_000),
    });

    const readOnlyPat = await createPat(
      store,
      {
        workspaceId: workspace.id,
        userId: user.id,
        role: 'editor',
        scopes: ['assets:read', 'projects:read', 'projects:write'],
        authMode: 'oidc',
        authMethod: 'session_cookie',
        effectiveWriteAccess: 'writable',
      },
      {
        name: 'assets-only',
        scopes: ['assets:read'],
      },
    );

    const { app } = createApiApp({
      config,
      authStore: store,
      authCache: cache,
      disableWelcomeBootstrap: true,
      db: {} as CreateApiAppDeps['db'],
      storage: {} as CreateApiAppDeps['storage'],
      queues: {} as CreateApiAppDeps['queues'],
      eventBus: {} as CreateApiAppDeps['eventBus'],
      amrIdentity: {
        isOneTapConfigured: () => false,
        lookupIdentity: async () => ({
          kind: 'ok' as const,
          data: {
            active: true,
            status: 'active',
            authUserId: 'oidc-sub-frozen',
            appUserId: user.id,
            email: user.email,
            name: user.displayName,
            image: null,
            workspace: {
              workspaceId: 'ext-ws-frozen',
              workspaceName: 'Frozen WS',
              workspaceType: 'team' as const,
              workspaceMemberId: 'mem-1',
              role: 'member' as const,
              lifecycleState: 'suspended',
              effectiveWriteAccess: 'read_only' as const,
            },
          },
        }),
        verifyAndEnrichAuthContext: async (_s: unknown, auth: { workspaceId: string; userId: string }) => ({
          ...auth,
          role: 'editor' as const,
          scopes: ['projects:read', 'assets:read'],
          authMode: 'oidc' as const,
          authMethod: 'session_cookie' as const,
          externalWorkspaceId: 'ext-ws-frozen',
          effectiveWriteAccess: 'read_only' as const,
        }),
      } as never,
    });

    // Browser session in AMR read_only workspace is rejected on cloud bridge mutation
    const frozenRes = await app.request(`${CLOUD_API_PREFIX}/super-agent/chats`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `om_session=${rawSession}`,
        'x-csrf-token': 'csrf-frozen',
        origin: 'https://motion.example.com',
      },
      body: JSON.stringify({ prompt: 'should be blocked' }),
    });
    assert.equal(frozenRes.status, 403);
    const frozenBody = await frozenRes.text();
    assert.doesNotMatch(frozenBody, /csrf/i);

    // PAT without projects:write is rejected on cloud bridge mutation
    const patRes = await app.request(`${CLOUD_API_PREFIX}/games`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${readOnlyPat.token}`,
      },
      body: JSON.stringify({ prompt: 'should be blocked' }),
    });
    assert.equal(patRes.status, 403);

    // canUseBrowserPilotSession fails closed on read_only or missing projects:write
    assert.equal(
      canUseBrowserPilotSession(
        {
          workspaceId: workspace.id,
          userId: user.id,
          role: 'editor',
          scopes: ['projects:write'],
          authMode: 'oidc',
          authMethod: 'session_cookie',
          effectiveWriteAccess: 'read_only',
        },
        sessionHash,
      ),
      false,
    );
  });

  it('R2-H3: OAuth 2.1 /oauth/authorize enforces anti-clickjacking headers, binds consent_token to authorize params, and consumes atomically via getdel', async () => {
    const config = oidcConfig({ OAUTH_DCR_RATE_LIMIT_PER_MIN: '10' });
    const store = new InMemoryAuthStore();
    const baseCache = new InMemoryAuthCache();
    let getdelCalls = 0;
    const cache: AuthKeyValueCache = {
      get: (k) => baseCache.get(k),
      set: (k, v, ttl) => baseCache.set(k, v, ttl),
      del: (k) => baseCache.del(k),
      getdel: async (k) => {
        getdelCalls += 1;
        const val = await baseCache.get(k);
        await baseCache.del(k);
        return val;
      },
    };

    const { user, workspace } = store.seedWorkspace({
      email: 'bob@example.com',
      displayName: 'Bob',
      role: 'owner',
      oidcSub: 'oidc-sub-bob',
    });
    const rawSession = 'bob-session-token-1234567890';
    await store.createSession({
      workspaceId: workspace.id,
      userId: user.id,
      tokenHash: createHash('sha256').update(rawSession).digest('hex'),
      csrfTokenHash: createHash('sha256').update('csrf-bob').digest('hex'),
      expiresAt: new Date(Date.now() + 3600_000),
    });

    const app = createAuthRoutes({ config, store, cache });

    // Register an OAuth 2.1 client with two redirect_uris
    const regRes = await app.request('/oauth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Test Client',
        redirect_uris: ['http://127.0.0.1:51234/cb1', 'http://127.0.0.1:51234/cb2'],
      }),
    });
    assert.equal(regRes.status, 201);
    const { client_id: clientId } = (await regRes.json()) as { client_id: string };

    const codeChallenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
    const authorizeQuery = new URLSearchParams({
      client_id: clientId,
      redirect_uri: 'http://127.0.0.1:51234/cb1',
      response_type: 'code',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      scope: 'projects:read',
      state: 'state-123',
    });

    // 1. GET /oauth/authorize must emit anti-clickjacking, no-store, and preserve the same-origin POST Origin
    const getRes = await app.request(`/oauth/authorize?${authorizeQuery.toString()}`, {
      method: 'GET',
      headers: { cookie: `om_session=${rawSession}` },
    });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.headers.get('x-frame-options'), 'DENY');
    assert.match(getRes.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
    assert.equal(getRes.headers.get('cache-control'), 'no-store, no-transform');
    assert.equal(getRes.headers.get('referrer-policy'), 'same-origin');

    const html = await getRes.text();
    const tokenMatch = html.match(/name="consent_token"\s+value="([^"]+)"/);
    assert.ok(tokenMatch?.[1], 'consent_token must be rendered in consent form');
    const consentToken1 = tokenMatch[1];

    // 2. Tampering redirect_uri or scope in POST /oauth/authorize must fail closed with 403
    const tamperedRes = await app.request('/oauth/authorize', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: `om_session=${rawSession}`,
        origin: 'https://motion.example.com',
        'sec-fetch-site': 'same-origin',
      },
      body: new URLSearchParams({
        consent_token: consentToken1,
        client_id: clientId,
        redirect_uri: 'http://127.0.0.1:51234/cb2', // tampered!
        response_type: 'code',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        scope: 'projects:read',
        state: 'state-123',
        decision: 'approve',
      }).toString(),
    });
    assert.equal(tamperedRes.status, 403);
    assert.equal(getdelCalls, 1, 'consent_token must be consumed atomically via getdel');

    // 3. Reusing the already-consumed consent_token must return 400
    const replayRes = await app.request('/oauth/authorize', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: `om_session=${rawSession}`,
        origin: 'https://motion.example.com',
        'sec-fetch-site': 'same-origin',
      },
      body: new URLSearchParams({
        consent_token: consentToken1,
        client_id: clientId,
        redirect_uri: 'http://127.0.0.1:51234/cb1',
        response_type: 'code',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        scope: 'projects:read',
        state: 'state-123',
        decision: 'approve',
      }).toString(),
    });
    assert.equal(replayRes.status, 400);

    // 4. Fresh unmodified consent submission succeeds with no-store & no-referrer
    const getRes2 = await app.request(`/oauth/authorize?${authorizeQuery.toString()}`, {
      method: 'GET',
      headers: { cookie: `om_session=${rawSession}` },
    });
    const html2 = await getRes2.text();
    const consentToken2 = html2.match(/name="consent_token"\s+value="([^"]+)"/)?.[1];
    assert.ok(consentToken2);

    const okRes = await app.request('/oauth/authorize', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        cookie: `om_session=${rawSession}`,
        origin: 'https://motion.example.com',
        'sec-fetch-site': 'same-origin',
      },
      body: new URLSearchParams({
        consent_token: consentToken2,
        client_id: clientId,
        redirect_uri: 'http://127.0.0.1:51234/cb1',
        response_type: 'code',
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        scope: 'projects:read',
        state: 'state-123',
        decision: 'approve',
      }).toString(),
    });
    assert.equal(okRes.status, 302);
    assert.equal(okRes.headers.get('cache-control'), 'no-store, no-transform');
    assert.equal(okRes.headers.get('referrer-policy'), 'no-referrer');
    assert.match(okRes.headers.get('location') ?? '', /^http:\/\/127\.0\.0\.1:51234\/cb1\?code=/);
  });

  for (const [redirectUri, source] of [
    ['https://CLIENT.example.org:8443/cb?next=1', 'https://client.example.org:8443'],
    ['http://127.0.0.1:49317/callback', 'http://127.0.0.1:49317'],
    ['com.example.app:/oauth/callback', 'com.example.app:'],
    ['https://*.example.org/cb', ''],
    ['https://bad;host.example.org/cb', ''],
  ] as const) {
    it(`restricts consent form redirects for ${redirectUri}`, async () => {
      const config = oidcConfig();
      const store = new InMemoryAuthStore();
      const cache = new InMemoryAuthCache();
      const { user, workspace } = store.seedWorkspace({
        email: 'owner@example.com', displayName: 'Owner', role: 'owner', oidcSub: 'oidc-owner',
      });
      const session = 'owner-test-session-1234567890';
      await store.createSession({
        workspaceId: workspace.id,
        userId: user.id,
        tokenHash: createHash('sha256').update(session).digest('hex'),
        csrfTokenHash: createHash('sha256').update('csrf-owner').digest('hex'),
        expiresAt: new Date(Date.now() + 3600_000),
      });
      const app = createAuthRoutes({ config, store, cache });
      const registration = await app.request('/oauth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Consent Test',
          redirect_uris: [redirectUri, 'https://other.example.org/cb'],
        }),
      });
      assert.equal(registration.status, 201);
      const { client_id } = await registration.json() as { client_id: string };
      const query = new URLSearchParams({
        client_id, redirect_uri: redirectUri, response_type: 'code',
        code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
        code_challenge_method: 'S256', scope: 'projects:read', state: 'bound',
      });
      const cookie = `om_session=${session}`;
      for (const decision of ['approve', 'deny']) {
        const page = await app.request(`/oauth/authorize?${query}`, { headers: { cookie } });
        assert.equal(page.status, 200);
        const policy = page.headers.get('content-security-policy') ?? '';
        assert.equal(policy.split('; ').find(d => d.startsWith('form-action ')),
          source ? `form-action 'self' ${source}` : "form-action 'self'");
        assert.ok(!policy.includes('other.example.org'));
        if (!source) return;
        const token = (await page.text()).match(/name="consent_token"\s+value="([^"]+)"/)?.[1];
        assert.ok(token);
        const submit = (origin: string) => app.request('/oauth/authorize', {
          method: 'POST',
          headers: { cookie, origin, 'sec-fetch-site': 'same-origin' },
          body: new URLSearchParams({ ...Object.fromEntries(query), consent_token: token, decision }),
        });
        assert.equal((await submit('null')).status, 403);
        const response = await submit('https://motion.example.com');
        assert.equal(response.status, 302);
        assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
        const location = new URL(response.headers.get('location')!);
        assert.ok(location.href.startsWith(new URL(redirectUri).href));
        assert.equal(location.searchParams.get('state'), 'bound');
        assert.equal(location.searchParams.has('code'), decision === 'approve');
        assert.equal(location.searchParams.get('error'), decision === 'deny' ? 'access_denied' : null);
      }
    });
  }
});
