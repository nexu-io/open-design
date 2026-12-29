import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import type { Pool } from 'pg';
import {
  HOST_SESSION_RESOLVE_PATH,
  INTERNAL_SERVICE_TOKEN_HEADER,
} from '../../../../../packages/opentv-contracts/index.ts';
import { workspaceHeader } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import {
  createOpengameSessionResolver,
  IdentityResolutionError,
  verifySameOriginCsrf,
} from './identityResolver.ts';
import { requireWorkspace, resolveSessionSecret, sessionCookie, type CloudEnv } from './session.ts';
import { resolveSessionResolveToken } from '../routes/index.ts';

test('verifySameOriginCsrf allows safe methods and matching origins, rejects cross-origin writes', async () => {
  const app = new Hono();
  app.all('*', c => c.json({ ok: verifySameOriginCsrf(c, ['https://apps.example.test']) }));

  const getRes = await app.request('https://apps.example.test/api/opentv/projects');
  assert.deepEqual(await getRes.json(), { ok: true });

  const postNoOrigin = await app.request('https://apps.example.test/api/opentv/projects', { method: 'POST' });
  assert.deepEqual(await postNoOrigin.json(), { ok: false });

  const postBadOrigin = await app.request('https://apps.example.test/api/opentv/projects', {
    method: 'POST',
    headers: { origin: 'https://evil.example.test' },
  });
  assert.deepEqual(await postBadOrigin.json(), { ok: false });

  const postGoodOrigin = await app.request('https://apps.example.test/api/opentv/projects', {
    method: 'POST',
    headers: { origin: 'https://apps.example.test' },
  });
  assert.deepEqual(await postGoodOrigin.json(), { ok: true });
});

test('createOpengameSessionResolver forwards om_session cookie + internal service token to Contract 1 endpoint', async () => {
  let capturedUrl = '';
  let capturedToken = '';
  let capturedCookie = '';

  const resolver = createOpengameSessionResolver({
    baseUrl: 'http://opengame-api.internal:4173',
    serviceToken: 'tok_test_resolve_123',
    allowedOrigins: ['https://apps.example.test'],
    fetchImpl: async (input, init) => {
      capturedUrl = String(input);
      const headers = new Headers(init?.headers);
      capturedToken = headers.get(INTERNAL_SERVICE_TOKEN_HEADER) ?? '';
      capturedCookie = headers.get('cookie') ?? '';
      return new Response(
        JSON.stringify({
          identity: {
            authenticated: true,
            authUserId: 'auth-u1',
            appUserId: 'app-u1',
            activeWorkspaceId: 'ws-1',
            workspaces: [{ workspaceId: 'ws-1', memberId: 'mem-1', role: 'owner', writable: true }],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  const app = new Hono();
  app.get('/test', async c => c.json(await resolver.resolve(c, 'ws-1')));

  const res = await app.request('https://apps.example.test/test', {
    headers: { cookie: 'om_session=abc123' },
  });
  assert.equal(capturedUrl, `http://opengame-api.internal:4173${HOST_SESSION_RESOLVE_PATH}`);
  assert.equal(capturedToken, 'tok_test_resolve_123');
  assert.equal(capturedCookie, 'om_session=abc123');
  assert.deepEqual(await res.json(), {
    actor: {
      appUserId: 'app-u1',
      workspaceId: 'ws-1',
      workspaceType: 'personal',
      memberId: 'mem-1',
      role: 'owner',
      writable: true,
    },
    authUserId: 'auth-u1',
    sessionSecret: 'om-session:abc123',
  });
});

test('createOpengameSessionResolver parses canonical unified Contract 1 OpenGameSessionResolveResponse', async () => {
  let capturedBody: Record<string, unknown> = {};

  const resolver = createOpengameSessionResolver({
    baseUrl: 'http://opengame-api.internal:4173',
    serviceToken: 'tok_test_resolve_123',
    allowedOrigins: ['https://apps.example.test'],
    fetchImpl: async (_input, init) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}'));
      return new Response(
        JSON.stringify({
          authenticated: true,
          mode: 'oidc',
          sessionId: 'sess-canonical-1',
          credentialRevision: 'rev-1',
          user: {
            authUserId: 'auth-u2',
            appUserId: 'app-u2',
            displayName: 'Unified User',
            email: 'u2@example.test',
            avatarUrl: 'https://cdn.example.test/u2.png',
          },
          activeWorkspaceId: 'ws-team-1',
          workspaces: [
            {
              workspaceId: 'ws-team-1',
              workspaceName: 'Team 1',
              workspaceType: 'team',
              workspaceMemberId: 'mem-team-1',
              role: 'member',
              lifecycleState: 'active',
              effectiveWriteAccess: 'writable',
              isDefault: false,
              planTier: 'pro',
            },
            {
              workspaceId: 'ws-locked-1',
              workspaceName: 'Locked Team',
              workspaceType: 'team',
              workspaceMemberId: 'mem-locked-1',
              role: 'owner',
              lifecycleState: 'locked',
              effectiveWriteAccess: 'read_only',
              isDefault: false,
              planTier: 'free',
            },
          ],
          canSwitchWorkspace: true,
          amrConsoleUrl: null,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  const app = new Hono();
  app.get('/team', async c => c.json(await resolver.resolve(c, 'ws-team-1')));
  app.get('/locked', async c => c.json(await resolver.resolve(c, 'ws-locked-1')));

  const teamRes = await app.request('https://apps.example.test/team', {
    headers: { cookie: 'om_session=xyz789' },
  });
  assert.deepEqual(capturedBody, { cookie: 'om_session=xyz789', workspaceId: 'ws-team-1' });
  assert.deepEqual(await teamRes.json(), {
    actor: {
      appUserId: 'app-u2',
      workspaceId: 'ws-team-1',
      workspaceType: 'team',
      memberId: 'mem-team-1',
      role: 'member',
      writable: true,
      displayName: 'Unified User',
      avatarUrl: 'https://cdn.example.test/u2.png',
    },
    authUserId: 'auth-u2',
    sessionSecret: 'om-session:sess-canonical-1',
  });

  const lockedRes = await app.request('https://apps.example.test/locked', {
    headers: { cookie: 'om_session=xyz789' },
  });
  assert.deepEqual(await lockedRes.json(), {
    actor: {
      appUserId: 'app-u2',
      workspaceId: 'ws-locked-1',
      workspaceType: 'team',
      memberId: 'mem-locked-1',
      role: 'owner',
      writable: false,
      displayName: 'Unified User',
      avatarUrl: 'https://cdn.example.test/u2.png',
    },
    authUserId: 'auth-u2',
    sessionSecret: 'om-session:sess-canonical-1',
  });
});

test('createOpengameSessionResolver supports silent SSO (om_sso_session) and cookie-less dev sessions', async () => {
  const seenPayloads: Array<Record<string, unknown>> = [];

  const resolver = createOpengameSessionResolver({
    baseUrl: 'http://opengame-api.internal:4173',
    serviceToken: 'tok_test_resolve_123',
    allowedOrigins: ['https://apps.example.test'],
    fetchImpl: async (_input, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      seenPayloads.push(parsed);
      return new Response(
        JSON.stringify({
          authenticated: true,
          mode: parsed.cookie ? 'oidc' : 'dev',
          sessionId: parsed.cookie ? 'sso-sess-1' : 'dev-session',
          user: { authUserId: 'auth-sso', appUserId: 'app-sso' },
          activeWorkspaceId: 'ws-default',
          workspaces: [
            {
              workspaceId: 'ws-default',
              workspaceMemberId: 'mem-default',
              role: 'owner',
              lifecycleState: 'active',
              effectiveWriteAccess: 'writable',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  const app = new Hono();
  app.get('/probe', async c => c.json(await resolver.resolve(c)));

  const ssoRes = await app.request('https://apps.example.test/probe', {
    headers: { cookie: 'om_sso_session=binding.intent.secret' },
  });
  assert.equal((await ssoRes.json()).sessionSecret, 'om-session:sso-sess-1');

  const devRes = await app.request('https://apps.example.test/probe');
  assert.equal((await devRes.json()).sessionSecret, 'om-session:dev-session');

  assert.deepEqual(seenPayloads, [
    { cookie: 'om_sso_session=binding.intent.secret' },
    {},
  ]);
});

test('createOpengameSessionResolver rejects archived, deleted, and unknown lifecycles even when effectiveWriteAccess is writable', async () => {
  const resolver = createOpengameSessionResolver({
    baseUrl: 'http://opengame-api.internal:4173',
    serviceToken: 'test-opentv-resolve-token-0000',
    allowedOrigins: ['https://apps.example.test'],
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          authenticated: true,
          sessionId: 'sess-life-1',
          user: { authUserId: 'auth-life', appUserId: 'app-life' },
          activeWorkspaceId: 'ws-archived',
          workspaces: [
            {
              workspaceId: 'ws-archived',
              workspaceMemberId: 'mem-1',
              role: 'owner',
              lifecycleState: 'archived',
              effectiveWriteAccess: 'writable',
            },
            {
              workspaceId: 'ws-deleted',
              workspaceMemberId: 'mem-2',
              role: 'owner',
              lifecycleState: 'deleted',
              effectiveWriteAccess: 'writable',
            },
            {
              workspaceId: 'ws-unknown',
              workspaceMemberId: 'mem-3',
              role: 'owner',
              lifecycleState: 'suspended_unknown',
              effectiveWriteAccess: 'writable',
            },
            {
              workspaceId: 'ws-frozen',
              workspaceMemberId: 'mem-4',
              role: 'owner',
              lifecycleState: 'frozen',
              effectiveWriteAccess: 'writable',
            },
            {
              workspaceId: 'ws-locked',
              workspaceMemberId: 'mem-5',
              role: 'owner',
              lifecycleState: 'locked',
              effectiveWriteAccess: 'writable',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
  });

  let dbQueries = 0;
  const fakeDb = {
    query: async () => {
      dbQueries += 1;
      return { rows: [{ auth_user_id: 'legacy-auth', app_user_id: 'legacy-app' }] };
    },
  } as unknown as Pool;
  const fakeAmr = {
    membership: async (_authUserId: string, workspaceId: string) => ({
      appUserId: 'legacy-app',
      workspaceId,
      memberId: 'legacy-mem',
      role: 'owner',
      writable: true,
    }),
  };

  const app = new Hono<CloudEnv>();
  app.use('*', requireWorkspace(fakeDb, fakeAmr, [resolver]));
  app.get('/items', c => c.json({ actor: c.get('actor') }));
  app.post('/items', c => c.json({ ok: true }));

  for (const wsId of ['ws-archived', 'ws-deleted', 'ws-unknown']) {
    const getRes = await app.request('https://apps.example.test/items', {
      headers: {
        cookie: `om_session=sess1; ${sessionCookie}=legacy-cookie-secret`,
        [workspaceHeader]: wsId,
      },
    });
    assert.equal(getRes.status, 403, `GET should reject ${wsId}`);

    const postRes = await app.request('https://apps.example.test/items', {
      method: 'POST',
      headers: {
        origin: 'https://apps.example.test',
        cookie: `om_session=sess1; ${sessionCookie}=legacy-cookie-secret`,
        [workspaceHeader]: wsId,
      },
    });
    assert.equal(postRes.status, 403, `POST should reject ${wsId}`);
  }
  assert.equal(dbQueries, 0, 'rejected lifecycles must never fall through to legacy cookie lookup');

  for (const wsId of ['ws-frozen', 'ws-locked']) {
    const getRes = await app.request('https://apps.example.test/items', {
      headers: {
        cookie: 'om_session=sess1',
        [workspaceHeader]: wsId,
      },
    });
    assert.equal(getRes.status, 200, `GET should remain read-only allowed for ${wsId}`);
    const body = (await getRes.json()) as { actor: { writable: boolean } };
    assert.equal(body.actor.writable, false, `${wsId} must be forced read-only`);

    const postRes = await app.request('https://apps.example.test/items', {
      method: 'POST',
      headers: {
        origin: 'https://apps.example.test',
        cookie: 'om_session=sess1',
        [workspaceHeader]: wsId,
      },
    });
    assert.equal(postRes.status, 403, `POST should be blocked for read-only lifecycle ${wsId}`);
  }
});

test('createOpengameSessionResolver sets redirect:error + AbortSignal and surfaces 403/503 without falling through', async () => {
  type ProbeMode = '401' | 'unauth200' | '403' | '500' | 'network' | 'badjson' | 'malformed200';
  let capturedRedirect: RequestRedirect | undefined;
  let capturedSignal: AbortSignal | null | undefined;
  let mode: ProbeMode = '401';

  const resolver = createOpengameSessionResolver({
    baseUrl: 'http://opengame-api.internal:4173',
    serviceToken: 'test-opentv-resolve-token-0000',
    allowedOrigins: ['https://apps.example.test'],
    timeoutMs: 2500,
    fetchImpl: async (_input, init) => {
      capturedRedirect = init?.redirect;
      capturedSignal = init?.signal;
      if (mode === 'network') throw new Error('ECONNREFUSED');
      if (mode === '401') return new Response(null, { status: 401 });
      if (mode === '403') return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 });
      if (mode === '500') return new Response(JSON.stringify({ error: 'boom' }), { status: 500 });
      if (mode === 'badjson') return new Response('not-json', { status: 200 });
      if (mode === 'malformed200') return new Response(JSON.stringify({ unexpected: true }), { status: 200 });
      return new Response(JSON.stringify({ authenticated: false }), { status: 200 });
    },
  });

  let dbQueries = 0;
  const fakeDb = {
    query: async () => {
      dbQueries += 1;
      return { rows: [] };
    },
  } as unknown as Pool;
  const fakeAmr = {
    membership: async () => null,
  };

  const probeApp = new Hono();
  probeApp.get('/probe', async c => c.json({ resolved: await resolver.resolve(c, 'ws-1') }));

  mode = '401';
  const r401 = await probeApp.request('https://apps.example.test/probe', { headers: { cookie: 'om_session=a' } });
  assert.equal(r401.status, 200);
  assert.deepEqual(await r401.json(), { resolved: null });
  assert.equal(capturedRedirect, 'error');
  assert.ok(capturedSignal instanceof AbortSignal);

  mode = 'unauth200';
  const rUnauth = await probeApp.request('https://apps.example.test/probe', { headers: { cookie: 'om_session=a' } });
  assert.deepEqual(await rUnauth.json(), { resolved: null });

  const mwApp = new Hono<CloudEnv>();
  mwApp.use('*', requireWorkspace(fakeDb, fakeAmr, [resolver]));
  mwApp.get('/items', c => c.json({ ok: true, actor: c.get('actor') }));

  const cases: Array<[ProbeMode, 403 | 503]> = [
    ['403', 403],
    ['500', 503],
    ['network', 503],
    ['badjson', 503],
    ['malformed200', 503],
  ];
  for (const [caseMode, expectedStatus] of cases) {
    mode = caseMode;
    const res = await mwApp.request('https://apps.example.test/items', {
      headers: {
        cookie: `om_session=a; ${sessionCookie}=legacy-cookie-secret`,
        [workspaceHeader]: 'ws-1',
      },
    });
    assert.equal(res.status, expectedStatus, `mode=${caseMode} should return HTTP ${expectedStatus}`);
  }
  assert.equal(dbQueries, 0, '403/503 resolver errors must never fall through to legacy cookie lookup');
  assert.equal(new IdentityResolutionError(503, 'test').status, 503);
});

test('resolveSessionResolveToken prefers OPENGAME_SESSION_RESOLVE_TOKEN over legacy APP_SESSION_RESOLVE_TOKEN', () => {
  assert.equal(
    resolveSessionResolveToken({
      OPENGAME_SESSION_RESOLVE_TOKEN: '  primary-token-0000  ',
      APP_SESSION_RESOLVE_TOKEN: 'legacy-token-0000',
    }),
    'primary-token-0000',
  );
  assert.equal(
    resolveSessionResolveToken({
      OPENGAME_SESSION_RESOLVE_TOKEN: '   ',
      APP_SESSION_RESOLVE_TOKEN: 'legacy-token-0000',
    }),
    'legacy-token-0000',
  );
  assert.equal(resolveSessionResolveToken({}), undefined);
});

test('createOpengameSessionResolver forwards Bearer PAT without CSRF Origin and refuses cross-workspace AMR widening', async () => {
  let capturedAuth = '';
  let amrCalled = false;

  const resolver = createOpengameSessionResolver({
    baseUrl: 'http://opengame-api.internal:4173',
    serviceToken: 'tok_test_resolve_123',
    allowedOrigins: ['https://apps.example.test'],
    sessionSecretKey: 'test-server-hmac-key',
    amr: {
      async membership() {
        amrCalled = true;
        return { appUserId: 'app-u1', workspaceId: 'ws-other', memberId: 'mem-other', role: 'owner', writable: true };
      },
    },
    fetchImpl: async (_input, init) => {
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get('authorization') ?? '';
      return new Response(
        JSON.stringify({
          authenticated: true,
          authUserId: 'auth-u1',
          appUserId: 'app-u1',
          activeWorkspaceId: 'ws-1',
          sessionId: 'pat:tok-42',
          workspaces: [{ workspaceId: 'ws-1', memberId: 'mem-1', role: 'editor', writable: true }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  });

  const app = new Hono();
  app.post('/ok', async c => c.json(await resolver.resolve(c, 'ws-1')));
  app.post('/cross', async c => c.json(await resolver.resolve(c, 'ws-other')));

  // POST without Origin/Referer succeeds for Bearer PAT and derives an unguessable HMAC sessionSecret (never pat:<id>)
  const testBearer = `Bearer om_pat_${'test'.repeat(3)}`;
  const okRes = await app.request('https://apps.example.test/ok', {
    method: 'POST',
    headers: { authorization: testBearer },
  });
  assert.equal(capturedAuth, testBearer);
  const okBody = (await okRes.json()) as {
    actor: Record<string, unknown>;
    authUserId: string;
    sessionSecret?: string;
  };
  assert.deepEqual(okBody.actor, {
    appUserId: 'app-u1',
    workspaceId: 'ws-1',
    workspaceType: 'personal',
    memberId: 'mem-1',
    role: 'editor',
    writable: true,
  });
  assert.equal(okBody.authUserId, 'auth-u1');
  assert.match(okBody.sessionSecret ?? '', /^om-pat:[0-9a-f]{64}$/);
  assert.notEqual(okBody.sessionSecret, 'om-pat:pat:tok-42');

  // Cross-workspace request with PAT must NEVER widen via AMR fallback
  const crossRes = await app.request('https://apps.example.test/cross', {
    method: 'POST',
    headers: { authorization: testBearer },
  });
  assert.equal(await crossRes.json(), null);
  assert.equal(amrCalled, false);
});

test('read-only PAT cannot seed tv_auth_sessions or escalate to writes through __Host-opentv fallback cookie', async () => {
  const insertedSessions: Array<{ sha: string; workspaceId: string }> = [];
  const fakeDb = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('INSERT INTO tv_auth_sessions')) {
        insertedSessions.push({ sha: String(params[0]), workspaceId: String(params[3]) });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('FROM tv_auth_sessions')) {
        const hit = insertedSessions.find(s => s.sha === params[0] && s.workspaceId === params[1]);
        return hit ? { rows: [{ auth_user_id: 'auth-u1', app_user_id: 'app-u1' }], rowCount: 1 } : { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const resolver = createOpengameSessionResolver({
    baseUrl: 'http://opengame-api.internal:4173',
    serviceToken: 'tok_test_resolve_123',
    allowedOrigins: ['https://apps.example.test'],
    sessionSecretKey: 'test-server-hmac-key',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          authenticated: true,
          authUserId: 'auth-u1',
          appUserId: 'app-u1',
          activeWorkspaceId: 'ws-1',
          sessionId: 'pat:tok-ro-99',
          workspaces: [{ workspaceId: 'ws-1', memberId: 'mem-1', role: 'owner', writable: false }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
  });

  const app = new Hono<CloudEnv>();
  app.use(
    '*',
    requireWorkspace(
      fakeDb,
      {
        async membership() {
          return { appUserId: 'app-u1', workspaceId: 'ws-1', memberId: 'mem-1', role: 'owner', writable: true };
        },
      },
      [resolver],
    ),
  );
  app.get('/items', c => c.json({ ok: true, writable: c.get('actor').writable }));
  app.post('/items', c => c.json({ ok: true }));

  const roBearer = `Bearer om_pat_${'read'.repeat(3)}`;
  const getRes = await app.request('https://apps.example.test/items', {
    method: 'GET',
    headers: { authorization: roBearer },
  });
  assert.equal(getRes.status, 200);
  assert.equal(insertedSessions.length, 0);

  // Direct POST with read-only PAT fails 403.
  const postPatRes = await app.request('https://apps.example.test/items', {
    method: 'POST',
    headers: { authorization: roBearer },
  });
  assert.equal(postPatRes.status, 403);

  // Forging __Host-opentv=om-pat:pat:<tokenId> against cookie fallback also fails 403.
  const forgedCookieRes = await app.request('https://apps.example.test/items', {
    method: 'POST',
    headers: {
      cookie: `${sessionCookie}=om-pat:pat:tok-ro-99`,
      'x-workspace-id': 'ws-1',
    },
  });
  assert.equal(forgedCookieRes.status, 403);
});

test('read-only browser om_session GET preserves sessionSecret binding for cookieHash routes', async () => {
  const insertedSessions: Array<{ sha: string; workspaceId: string }> = [];
  const fakeDb = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('INSERT INTO tv_auth_sessions')) {
        insertedSessions.push({ sha: String(params[0]), workspaceId: String(params[3]) });
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const resolver = createOpengameSessionResolver({
    baseUrl: 'http://opengame-api.internal:4173',
    serviceToken: 'tok_test_resolve_123',
    allowedOrigins: ['https://apps.example.test'],
    sessionSecretKey: 'test-server-hmac-key',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          authenticated: true,
          authUserId: 'auth-u1',
          appUserId: 'app-u1',
          activeWorkspaceId: 'ws-1',
          sessionId: 'sess-ro-1',
          workspaces: [{ workspaceId: 'ws-1', memberId: 'mem-1', role: 'viewer', writable: false }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
  });

  const app = new Hono<CloudEnv>();
  app.use(
    '*',
    requireWorkspace(
      fakeDb,
      {
        async membership() {
          return { appUserId: 'app-u1', workspaceId: 'ws-1', memberId: 'mem-1', role: 'viewer', writable: false };
        },
      },
      [resolver],
    ),
  );
  app.get('/session-bound', c => c.json({ secret: resolveSessionSecret(c), writable: c.get('actor').writable }));
  app.post('/projects', c => c.json({ ok: true }, 201));

  const res = await app.request('https://apps.example.test/session-bound', {
    method: 'GET',
    headers: { cookie: 'om_session=browser-ro-cookie' },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { secret: 'om-session:sess-ro-1', writable: false });
  assert.equal(insertedSessions.length, 1);

  const writeRes = await app.request('https://apps.example.test/projects', {
    method: 'POST',
    headers: {
      cookie: 'om_session=browser-ro-cookie',
      origin: 'https://apps.example.test',
    },
  });
  assert.equal(writeRes.status, 403);
  const writeBody = (await writeRes.json()) as { error?: string; code?: string };
  assert.equal(writeBody.error, 'read_only');
  assert.equal(writeBody.code, 'WORKSPACE_READ_ONLY');
});
