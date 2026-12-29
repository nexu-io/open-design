import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createInternalSessionRoutes } from '../../src/routes/internal-session.ts';
import { AmrIdentityClient, InMemoryAuthCache, InMemoryAuthStore, createBrowserSession } from '../../src/auth/index.ts';
import { parseConfig } from '../../src/infra/config.ts';

function oidcConfig(overrides: Record<string, string> = {}) {
  return parseConfig({
    NODE_ENV: 'test',
    OPENGAME_SESSION_RESOLVE_TOKEN: 'session-fixture-internal',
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

async function setup() {
  const store = new InMemoryAuthStore();
  const cache = new InMemoryAuthCache();
  const project = (id: string, type: 'team' | 'personal') => store.projectAmrUserAndWorkspace({
    oidcSub: 'subject', appUserId: 'app', displayName: 'Tester',
    workspaceName: id, externalWorkspaceId: id, role: 'owner', workspaceType: type,
  });
  const personal = await project('home', 'personal');
  const team = await project('removed', 'team');
  const other = await project('other', 'team');
  const session = await createBrowserSession(store, { userId: team.user.id, workspaceId: team.workspace.id });
  const state = { removed: true, lifecycleState: 'active', appUserId: 'app', unavailable: false, race: false };
  const amrIdentity = new AmrIdentityClient({
    apiUrl: 'https://identity.example.test', internalToken: 'fixture', cache, cacheTtlSec: 60,
    fetcher: async url => {
      const target = new URL(String(url)).searchParams.get('workspaceId');
      if (state.unavailable) return Response.json({}, { status: 503 });
      if (state.removed && target === 'removed') return Response.json({ error: 'workspace_not_found' }, { status: 404 });
      if (state.race) await store.updateSessionWorkspace(session.sessionId, other.workspace.id);
      return Response.json({
        active: true, status: 'active', authUserId: 'subject', appUserId: state.appUserId,
        workspace: { workspaceId: target, workspaceName: target, workspaceType: target === 'home' ? 'personal' : 'team',
          workspaceMemberId: 'member', role: 'owner', lifecycleState: state.lifecycleState, effectiveWriteAccess: 'writable' },
        workspaces: [{ workspaceId: 'home' }, { workspaceId: 'other' }],
      });
    },
  });
  const app = createInternalSessionRoutes({ config: oidcConfig(), store, cache, amrIdentity, db: {} as never });
  const read = (body: Record<string, unknown> = { allowPersonalRecovery: true }, route = 'resolve') =>
    app.request('/api/internal/session/' + route, {
      method: 'POST', headers: { 'x-internal-service-token': 'session-fixture-internal' },
      body: JSON.stringify({ cookie: 'om_session=' + session.token, ...body }),
    });
  const selected = async () => (await store.findActiveSessionByTokenHash(session.tokenHash))?.workspaceId;
  return { read, selected, state, team, personal, other, session, store };
}

it('refreshes stale AMR membership, repairs the session and drops the cached team', async () => {
  const f = await setup();
  f.state.removed = false;
  assert.equal((await f.read()).status, 200);
  f.state.removed = true;
  const payload = await (await f.read()).json();
  assert.equal(payload.activeWorkspaceId, 'home');
  assert.deepEqual(payload.workspaces.map((w: { workspaceId: string }) => w.workspaceId).sort(), ['home', 'other']);
  assert.equal(await f.selected(), f.personal.workspace.id);
  assert.equal((await (await f.read({})).json()).activeWorkspaceId, 'home');
  assert.equal((await f.read({ workspaceId: 'removed' })).status, 403);
  assert.equal((await f.read({ workspaceId: 'removed' }, 'workspace')).status, 403);
  assert.equal(await f.selected(), f.personal.workspace.id);
});

it('recovers when the local team membership has already disappeared', async () => {
  const f = await setup();
  f.store.memberships.delete(f.team.workspace.id + ':' + f.team.user.id);
  assert.equal((await f.read()).status, 200);
  assert.equal(await f.selected(), f.personal.workspace.id);
});

it('never repairs explicit scopes, ordinary project requests or unrelated login routes', async () => {
  for (const body of [{}, { workspaceId: 'removed', allowPersonalRecovery: true },
    { authorization: 'explicit', allowPersonalRecovery: true }]) {
    const f = await setup();
    assert.equal((await f.read(body)).status, 403);
    assert.equal(await f.selected(), f.team.workspace.id);
  }
});

it('fails closed on upstream errors, account mismatch, or a locked personal workspace', async () => {
  for (const patch of [{ unavailable: true }, { appUserId: 'different' }, { lifecycleState: 'locked' }]) {
    const f = await setup();
    Object.assign(f.state, patch);
    assert.ok((await f.read()).status >= 400);
    assert.equal(await f.selected(), f.team.workspace.id);
  }
});

it('does not overwrite another tab or revive a signed-out session', async () => {
  const f = await setup();
  f.state.race = true;
  assert.equal((await f.read()).status, 403);
  assert.equal(await f.selected(), f.other.workspace.id);
  await f.store.revokeSessionById(f.session.sessionId);
  assert.equal((await (await f.read()).json()).authenticated, false);
});

it('accepts two tabs repairing the same session to the same personal workspace', { timeout: 5000 }, async () => {
  const f = await setup();
  const update = f.store.updateSessionWorkspace.bind(f.store);
  const both = Promise.withResolvers<void>();
  let arrivals = 0;
  f.store.updateSessionWorkspace = async (...args) => {
    if (++arrivals === 2) both.resolve();
    await both.promise;
    return update(...args);
  };
  const responses = await Promise.all([f.read(), f.read()]);
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.equal((await response.json()).activeWorkspaceId, 'home');
  }
  assert.equal(await f.selected(), f.personal.workspace.id);
});

it('rejects a session revoked between verification and the guarded repair', async () => {
  const f = await setup();
  f.store.updateSessionWorkspace = async id => {
    await f.store.revokeSessionById(id);
    return false;
  };
  assert.equal((await f.read()).status, 403);
  assert.equal(await f.selected(), undefined);
});
