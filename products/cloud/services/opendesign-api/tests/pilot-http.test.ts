import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { randomToken } from '../src/auth/common.js';
import { createOpenGameIdentityResolver } from '../src/auth/opengame-resolver.js';
import { authRoutes } from '../src/auth/routes.js';
import type { Sessions } from '../src/auth/session.js';
import type { PilotHttpService, PilotRunInput, PilotRunView } from '../src/pilot/http.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const base = '/api/design/projects/project/pilot/runs';
const origin = 'https://design.test';
const start = { requestId: 'req', text: 'Save this layout' };
const scope = { 'x-od-workspace-id': 'team', 'x-od-workspace-member-id': 'member' };

async function fixture(t: TestContext, enabled = true, unified = false) {
  const env = {
    NODE_ENV: 'test', APP_PUBLIC_ORIGIN: origin, OIDC_ISSUER: 'https://issuer.test',
    OIDC_CLIENT_ID: 'design', OIDC_CLIENT_SECRET: randomToken(), OIDC_CALLBACK_URL: origin + '/auth/callback',
    AMR_API_INTERNAL_URL: 'https://amr.test', OPENDESIGN_INTERNAL_API_TOKEN: randomToken(),
  };
  const token = randomToken();
  const workspace = {
    workspaceId: 'team', workspaceMemberId: 'member', workspaceType: 'team', workspaceName: 'Team',
    lifecycleState: 'active', effectiveWriteAccess: 'writable', role: 'member',
  };
  const state = { live: true, workspace, appUserId: 'actor', resultId: 'req' };
  const sessions: Sessions = {
    async read(cookie) {
      return cookie === token && state.live ? {
        id: 'session', credentialRevision: 'v1', appUserId: 'actor', authUserId: 'sub',
        activeWorkspaceId: 'personal', email: '', name: null, avatarUrl: null,
      } : null;
    },
    async create() { throw Error('unexpected login'); },
    async select() { throw Error('must not switch the session'); },
    async revoke() { state.live = false; },
    async close() {},
  };
  const client = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    assert.equal(url.origin + url.pathname, 'https://amr.test/api/internal/identity/sub');
    assert.equal(url.searchParams.get('workspaceId'), 'team');
    return Response.json({ active: true, status: 'active', authUserId: 'sub', appUserId: state.appUserId,
      workspace, workspaces: [workspace] });
  });
  const calls: Array<PilotRunInput & { text?: string }> = [];
  const pilotRuns: PilotHttpService = {
    async start(input) {
      calls.push(input);
      return { requestId: state.resultId, state: 'queued', credential: input.actor };
    },
    async get(input) {
      calls.push(input);
      const result = { requestId: state.resultId, state: 'completed', text: 'Done',
        usage: { input: 3, output: 5, total: 8, cost: 0.002, grant: 'private' }, sealedGrant: 'private' } as const;
      return result;
    },
    async cancel(input) {
      calls.push(input);
      return { requestId: state.resultId, state: 'cancelled' };
    },
  };
  const server = createApp('https://preview.test', { postgres: undefined, redis: undefined, storage: undefined }, {
    db: { async query() { throw Error('unexpected query'); }, async withTransaction() { throw Error('unexpected transaction'); } },
    shelf: createMemoryShelf(), appPublicOrigin: origin, ...(enabled && { pilotRuns }),
    ...(unified && { identityResolver: createOpenGameIdentityResolver({
      baseUrl: 'https://host.test', serviceToken: randomToken(), appPublicOrigin: origin,
      async fetcher(_, init) {
        const { cookie } = JSON.parse(String(init?.body));
        if (cookie !== 'om_session=' + token) return Response.json({ authenticated: false }, { status: 401 });
        return Response.json({
          authenticated: true, sessionId: 'session', credentialRevision: 'v1',
          user: { authUserId: 'sub', appUserId: 'actor' }, activeWorkspaceId: 'team', workspaces: [workspace],
        });
      },
    }) }),
    bindAuthorize() { throw Error('Pilot requires the browser credential'); },
  }, unified ? undefined : authRoutes(env, sessions));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert(address && typeof address !== 'string');
  const port = address.port;
  function request(path: string, body?: unknown, extra: Record<string, string> = {}) {
    return client('http://127.0.0.1:' + port + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { origin, cookie: (unified ? 'om_session=' : 'od_session=') + token, ...scope, 'content-type': 'application/json', ...extra },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
  }
  return { request, calls, state };
}

function testBothModes(name: string, run: (t: TestContext, unified: boolean) => Promise<void>) {
  test('standalone: ' + name, t => run(t, false));
  test('unified: ' + name, t => run(t, true));
}

testBothModes('Pilot binds the selected workspace to the authenticated browser and returns public fields only', async (t, unified) => {
  const { request, calls } = await fixture(t, true, unified);
  const submitted = await request(base, start, { 'x-dev-user-id': 'other', 'x-od-workspace-role': 'owner' });
  assert.equal(submitted.status, 200);
  assert.equal(submitted.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await submitted.json(), { requestId: 'req', state: 'queued' });
  assert.deepEqual(await (await request(base + '/req')).json(), {
    requestId: 'req', state: 'completed', text: 'Done', usage: { input: 3, output: 5, total: 8, cost: 0.002 },
  } satisfies PilotRunView);
  assert.deepEqual(await (await request(base + '/req/cancel', {})).json(), { requestId: 'req', state: 'cancelled' });
  assert.equal(calls.length, 3);
  assert.equal(calls[0]?.text, start.text);
  for (const { actor, workspaceId, expectedMemberId, projectId, requestId } of calls) {
    assert.deepEqual([workspaceId, expectedMemberId, projectId, requestId], ['team', 'member', 'project', 'req']);
    assert.deepEqual([actor.credentialKind, actor.credentialId, actor.credentialRevision, actor.authUserId, actor.appUserId],
      ['session', unified ? 'opengame:session' : 'session', 'v1', 'sub', 'actor']);
    assert.equal(actor.allows({ workspaceId: 'personal', action: 'pilot.start', projectId, requestId }), false);
  }
});

testBothModes('writes require a browser session and same origin even if other credentials are presented', async (t, unified) => {
  const { request, calls } = await fixture(t, true, unified);
  for (const path of [base, base + '/req/cancel']) {
    for (const source of ['', 'null', 'https://other.test']) {
      assert.equal((await request(path, {}, { origin: source })).status, 403);
    }
    assert.equal((await request(path, {}, { cookie: '', authorization: 'Bearer untrusted' })).status, 401);
  }
  assert.equal((await request(base + '/req', undefined, { cookie: '', 'x-dev-user-id': 'other' })).status, 401);
  assert.equal(calls.length, 0);
});

test('conflicting selectors, revoked sessions and replaced memberships never reach the service', async t => {
  const { request, calls, state } = await fixture(t);
  assert.equal((await request(base + '?workspaceId=other', start)).status, 403);
  assert.equal((await request(base + '/req?workspaceMemberId=other')).status, 403);
  assert.equal((await request(base, start, { 'x-od-workspace-member-id': '' })).status, 400);
  state.workspace.effectiveWriteAccess = 'read_only';
  assert.equal((await request(base, start)).status, 403);
  state.workspace.effectiveWriteAccess = 'writable';
  state.workspace.workspaceMemberId = 'replacement';
  assert.equal((await request(base + '/req')).status, 403);
  assert.equal((await request(base + '/req/cancel', {})).status, 403);
  state.live = false;
  assert.equal((await request(base, start)).status, 401);
  assert.equal(calls.length, 0);
});

test('rejects malformed, oversized and authority-bearing inputs before dispatch', async t => {
  const { request, calls } = await fixture(t);
  for (const body of [null, [], { ...start, actor: 'forged' }, { ...start, requestId: '../id' },
    { ...start, text: '   ' }, { ...start, text: 'x'.repeat(32769) }, { ...start, grant: 'forged' }]) {
    assert.equal((await request(base, body)).status, 400);
  }
  assert.equal((await request(base, { ...start, text: 'x'.repeat(262144) })).status, 413);
  assert.equal((await request(base, start, { 'content-type': 'text/plain' })).status, 400);
  assert.equal((await request(base + '/req/cancel', { requestId: 'other' })).status, 400);
  assert.equal((await request(base + '/invalid%2Fsegment')).status, 400);
  assert.equal((await request(base + '/req/cancel')).status, 405);
  assert.equal(calls.length, 0);
});

test('mismatched service receipts fail closed', async t => {
  const { request, state } = await fixture(t);
  state.resultId = 'another';
  assert.equal((await request(base + '/req')).status, 503);
});

test('disabled Pilot does not dispatch a run', async t => {
  const disabled = await fixture(t, false);
  assert.equal((await disabled.request(base, start)).status, 503);
});
