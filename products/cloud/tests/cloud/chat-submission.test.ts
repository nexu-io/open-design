import { rm } from 'node:fs/promises';
import { apiUrl } from '../../shared/api-paths.ts';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { Hono } from 'hono';
import {
  createAuthMiddleware, createBrowserSession, createMcpBearerAuthMiddleware, createPat,
  InMemoryAuthStore, SESSION_COOKIE_NAME, type AuthEnv,
} from '../../src/auth/index.ts';
import { resolveBrowserSession } from '../../src/auth/session.ts';
import { createPhase1CallHandler } from '../../src/entrypoints/api.ts';
import { installMergedSite } from '../../src/entrypoints/merged-site-middleware.ts';
import { mountCloudBridgeRoutes } from '../../src/routes/cloud-bridge.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { MERGED_SITE_ORIGIN_HEADER } from '../../src/infra/merged-site.ts';
import { createMergedSiteTestApp, createMergedSiteTestRuntime, MERGED_ORIGIN, MERGED_SITE_BASE_ENV, PUBLIC_ORIGIN } from './merged-site-harness.ts';

async function fixture(mode: 'single' | 'split' | 'legacy') {
  const merged = mode !== 'legacy';
  const env = {
    ...MERGED_SITE_BASE_ENV, PAT_AUTH_ENABLED: 'true', APP_MERGED_SITE_GATEWAY_HOST: 'gateway.example.test',
    APP_MERGED_SITE_ORIGIN: merged ? MERGED_ORIGIN : undefined,
    APP_MERGED_SITE_PASSTHROUGH: String(mode === 'single'),
  };
  const config = parseConfig(env);
  const store = new InMemoryAuthStore();
  const member = (id: string, workspace: string) => store.projectAmrUserAndWorkspace({
    oidcSub: id, appUserId: 'external-' + id, email: id + '@example.test', displayName: id,
    avatarUrl: null, externalWorkspaceId: workspace, workspaceName: workspace, role: 'owner',
  });
  const a = await member('alice', 'shared');
  const b = await member('bob', 'shared');
  const other = await member('alice', 'second');
  const switched = await member('bob', 'second');
  assert.equal(switched.workspace.id, other.workspace.id);
  assert.equal(a.workspace.id, b.workspace.id);
  assert.equal(a.user.id, other.user.id);
  const session = (account: typeof a) => createBrowserSession(store, {
    userId: account.user.id, workspaceId: account.workspace.id,
  });
  const app = new Hono<AuthEnv>();
  installMergedSite(app, config);
  const calls: string[] = [];
  app.post('/mcp', createMcpBearerAuthMiddleware({ config, store }), c => c.json({ ok: true }));
  const auth = createAuthMiddleware({ config, store });
  mountCloudBridgeRoutes(app, auth, async c => {
    calls.push('create task', 'charge');
    return c.json({ user: c.get('auth').userId, workspace: c.get('auth').workspaceId });
  });
  app.post(apiUrl('phase1/call'), auth, createPhase1CallHandler({
    getAuth: c => c.get('auth'),
    resolveActiveProjectId: async () => '',
    dispatch: async (_name, args, { auth }) => {
      const { action, modality } = args as { action: string; modality: string };
      calls.push(action + ' ' + modality, 'charge');
      return { content: [], structuredContent: { user: auth.userId, workspace: auth.workspaceId } };
    },
  }));
  const post = async (account: typeof a, path: string, headers: Record<string, string> = {},
    router: Pick<typeof app, 'request'> = app, body: unknown = {}) => {
    const { token } = await session(account);
    return router.request(mode === 'single' ? '/studio' + path : path, { method: 'POST', body: JSON.stringify(body), headers: {
      host: mode === 'single' ? 'gateway.example.test' : new URL(PUBLIC_ORIGIN).host,
      cookie: SESSION_COOKIE_NAME + '=' + token, 'content-type': 'application/json',
      origin: merged ? MERGED_ORIGIN : PUBLIC_ORIGIN, ...(merged ? { [MERGED_SITE_ORIGIN_HEADER]: MERGED_ORIGIN } : {}),
      ...headers,
    } });
  };
  return { a, b, switched, other, post, calls, store, session, app, env };
}

for (const mode of ['single', 'split', 'legacy'] as const) {
  for (const kind of ['chats', 'turn', 'uploads', 'image', 'audio'] as const) {
    it(mode + ' checks ' + kind + ' ownership before dispatch and preserves untagged callers', async t => {
      const { a, b, switched, other, post, calls, store, env, app } = await fixture(mode);
      const root = await createMergedSiteTestRuntime();
      t.after(() => rm(root, { recursive: true, force: true }));
      const api = createMergedSiteTestApp(root, { ...env, APP_DATA_DIR: root }, store);
      const owner = {
        'x-studio-draft-state': 'owned', 'x-studio-draft-user-id': a.user.id, 'x-studio-draft-workspace-id': a.workspace.id,
      };
      const media = kind === 'image' || kind === 'audio';
      const path = apiUrl(media ? 'phase1/call' : kind === 'turn' ? 'super-agent/chats/id/turn' : `super-agent/${kind}`);
      const turn = { text: 'Test message', requestId: 'test-turn' };
      const body = media ? {
        name: 'openmotion_assets_use', channel: 'gui',
        arguments: { action: 'generate', modality: kind, prompt: 'Test prompt', requestId: 'test-' + kind },
      } : kind === 'chats' ? { turn } : turn;
      // Check the installed API routes as well as the same handlers with observable dispatchers.
      for (const router of [api, app]) {
        for (const current of [switched, b, other]) {
          const response = await post(current, path, owner, router, body);
          assert.equal(response.status, 409);
          assert.equal((await response.json()).code, current === other ? 'DRAFT_WORKSPACE_MISMATCH' : 'DRAFT_OWNER_MISMATCH');
          assert.deepEqual(calls, []);
        }
      }
      for (const current of [a, b, other]) {
        const response = await post(current, path, current === a ? owner : {}, app, body);
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { user: current.user.id, workspace: current.workspace.id });
        assert.deepEqual(calls.splice(0), [media ? 'generate ' + kind : 'create task', 'charge']);
      }
    });
  }
  it(mode + ' rejects stale Studio writes before task creation or billing, including in a shared workspace', async t => {
    const { a, b, other, post, calls, store, env } = await fixture(mode);
    const root = await createMergedSiteTestRuntime();
    t.after(() => rm(root, { recursive: true, force: true }));
    const api = createMergedSiteTestApp(root, { ...env, APP_DATA_DIR: root }, store);
    const owner = { 'x-studio-draft-user-id': a.user.id, 'x-studio-draft-workspace-id': a.workspace.id };
    for (const path of [apiUrl('super-agent/chats'), apiUrl('super-agent/chats/id/turn'),
      apiUrl('super-agent/chats/id/queue'), apiUrl('super-agent/chats/id/queue/item')]) {
      for (const current of [b, other]) {
        const actual = await post(current, path, owner, api);
        assert.equal(actual.status, 409, path + ' ' + actual.status);
        assert.equal((await actual.json()).code, current === b ? 'DRAFT_OWNER_MISMATCH' : 'DRAFT_WORKSPACE_MISMATCH');
        const response = await post(current, path, owner);
        assert.equal(response.status, 409, path);
        const denial = await response.json();
        assert.equal(denial.code, current === b ? 'DRAFT_OWNER_MISMATCH' : 'DRAFT_WORKSPACE_MISMATCH');
        assert.deepEqual(denial.current, { user: current.user.id, workspace: current.workspace.id, label: current.user.email });
      }
    }
    assert.equal((await post(other, apiUrl('super-agent/chats'), { ...owner, 'x-openmotion-workspace-id': a.workspace.id })).status, 409);
    assert.equal((await post(a, apiUrl('super-agent/chats'), { 'x-studio-draft-user-id': a.user.id })).status, 409);
    assert.deepEqual(calls, []);
    assert.equal((await post(a, apiUrl('super-agent/chats'), owner)).status, 200);
    assert.deepEqual(calls, ['create task', 'charge']);
  });
  it(mode + ' compares the known user for a host without a workspace', async () => {
    const { a, b, post, calls } = await fixture(mode);
    const path = apiUrl('super-agent/chats');
    const owner = { 'x-studio-draft-state': 'user-only', 'x-studio-draft-user-id': a.user.id };
    assert.equal((await post(b, path, owner)).status, 409);
    assert.equal((await post(a, path, { ...owner, 'x-openmotion-workspace-id': 'other' })).status, 409);
    assert.deepEqual(calls, []);
    assert.equal((await post(a, path, owner)).status, 200);
    assert.deepEqual(calls, ['create task', 'charge']);
  });
  it(mode + ' keeps untagged writes from older Studio pages working', async () => {
    const { a, post } = await fixture(mode);
    assert.equal((await post(a, apiUrl('super-agent/chats'))).status, 200);
  });
}

for (const client of ['external MCP', 'Agent']) {
  it('preserves untagged bearer requests from ' + client, async () => {
    const { app, a, session, store } = await fixture('legacy');
    const { token } = await session(a);
    const resolved = await resolveBrowserSession(store, token, { authMode: 'oidc' });
    const pat = await createPat(store, resolved!.auth, { name: client });
    const response = await app.request(client === 'Agent' ? apiUrl('super-agent/chats') : '/mcp', {
      method: 'POST', headers: { authorization: 'Bearer ' + pat.token },
    });
    assert.equal(response.status, 200);
  });
}
