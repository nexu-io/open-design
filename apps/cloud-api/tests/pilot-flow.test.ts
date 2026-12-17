import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { Client, Pool } from 'pg';
import { createApp } from '../src/app.js';
import { randomToken } from '../src/auth/common.js';
import { createDesignIntegration } from '../src/auth/integration.js';
import { authRoutes } from '../src/auth/routes.js';
import { postgresSessions } from '../src/auth/session.js';
import { migrate } from '../src/db/migrate.js';
import { createPgDatabase } from '../src/db/types.js';
import { pilotRuntime } from '../src/pilot/runtime.js';
import { createRuntimeAuthorizer } from '../src/runtime.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const database = process.env.TEST_DATABASE_URL;
const origin = 'https://design.test';
const workspace = {
  workspaceId: 'team', workspaceMemberId: 'member', workspaceName: 'Team', workspaceType: 'team',
  role: 'member', lifecycleState: 'active', effectiveWriteAccess: 'writable',
} as const;
const teamB = { ...workspace, workspaceId: 'team-b', workspaceMemberId: 'member-b', workspaceName: 'Team B' };
const usage = { input: 6, output: 3, total: 9, cost: 0.012 };

async function fixture(t: TestContext) {
  const schema = 'pilot_flow_' + randomUUID().replaceAll('-', '');
  const admin = new Client({ connectionString: database! });
  await admin.connect();
  await admin.query('CREATE SCHEMA ' + schema);
  const url = new URL(database!);
  url.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: url.href });
  const env = {
    NODE_ENV: 'test', DATABASE_URL: url.href, AUTH_MODE: 'oidc', APP_PUBLIC_ORIGIN: origin,
    OIDC_ISSUER: 'https://issuer.test', OIDC_CLIENT_ID: 'design', OIDC_CLIENT_SECRET: randomToken(),
    OIDC_CALLBACK_URL: origin + '/auth/callback', AMR_API_INTERNAL_URL: 'https://amr.test',
    OPENDESIGN_INTERNAL_API_TOKEN: randomToken(), OPENDESIGN_PILOT_SERVICE_TOKEN: randomToken(),
    DESIGN_PILOT_SEAL_SECRET: randomToken(), PILOT_URLS: 'https://pilot.test',
  };
  const sessions = postgresSessions(env);
  let runtime: ReturnType<typeof pilotRuntime>;
  let server: ReturnType<typeof createApp> | undefined;
  t.after(async () => {
    await runtime?.close();
    if (server) {
      const closed = once(server, 'close');
      server.closeAllConnections();
      server.close();
      await closed;
    } else await sessions.close();
    await pool.end();
    try { await admin.query('DROP SCHEMA ' + schema + ' CASCADE'); }
    finally { await admin.end(); }
  });
  await admin.query('SET search_path TO ' + schema);
  await migrate(admin);
  const identity = (id: string, selected = 'team') => ({
    appUserId: id, authUserId: 'sub-' + id, name: null, image: null, email: id + '@example.test',
    workspace: selected === teamB.workspaceId ? teamB :
      { ...workspace, workspaceMemberId: id === 'alice' ? 'member' : 'other' },
    workspaces: id === 'alice' ? [workspace, teamB] : [workspace],
  });
  const alice = await sessions.create(identity('alice'));
  const bob = await sessions.create(identity('bob'));
  const client = globalThis.fetch;
  const grant = { id: 'od_test', token: 'amr-grant-' + randomToken(), actor: 'alice', workspace: 'team',
    expires: new Date(Date.now() + 600000).toISOString() };
  const sessionId = randomUUID();
  const root = '/v1/sessions/' + sessionId;
  let inputId = '';
  const calls: string[] = [];
  const remote = {
    status: 'completed', funding: 200, lostInput: false, revokeFailure: false, cancelId: '',
    shortLease: false, async onInput() {}, async onRenew() {}, async onStatus() {},
  };
  const grants = '/api/internal/pilot/authorizations';
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    const headers = new Headers(init.headers);
    const path = url.pathname;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (url.origin === env.AMR_API_INTERNAL_URL) {
      if (path.startsWith('/api/internal/identity/')) {
        const selected = url.searchParams.get('workspaceId');
        assert.ok(selected === 'team' || selected === teamB.workspaceId);
        const person = path.endsWith('/sub-alice') ? 'alice' : 'bob';
        assert.equal(path, '/api/internal/identity/sub-' + person);
        return Response.json({ active: true, status: 'active', ...identity(person, selected) });
      }
      if (path === '/api/internal/billing/summary/alice') {
        assert.equal(headers.get('x-workspace-member-id'), 'member');
        assert.equal(url.searchParams.get('workspaceId'), 'team');
        if (remote.funding !== 200) return new Response(null, { status: remote.funding });
        return Response.json({ balanceUsd: '1', billingScopeVersion: 2 });
      }
      calls.push(init.method + ' ' + path);
      assert.equal(headers.get('x-opendesign-pilot-service-token'), env.OPENDESIGN_PILOT_SERVICE_TOKEN);
      if (path === grants && init.method === 'POST') {
        assert.deepEqual(body, { actor: 'alice', workspace: 'team' });
        return Response.json(remote.shortLease ? { ...grant, expires: new Date(Date.now() + 60000).toISOString() }
          : grant, { status: 201 });
      }
      if (path === grants + '/' + grant.id + '/renew') {
        assert.equal(init.method, 'POST');
        assert.deepEqual(body, { actor: 'alice' });
        await remote.onRenew();
        return Response.json(grant);
      }
      assert.equal(path, grants + '/' + grant.id);
      assert.equal(init.method, 'DELETE');
      assert.deepEqual(body, { actor: 'alice' });
      if (remote.revokeFailure) return new Response(null, { status: 503 });
      return new Response(null, { status: 204 });
    }
    assert.equal(url.origin, env.PILOT_URLS);
    calls.push(init.method + ' ' + path);
    assert.equal(headers.get('authorization'), 'Bearer ' + grant.token);
    if (path === '/v1/models') return Response.json({ models: [{ provider: 'vela', id: 'eligible', default: true }] });
    if (path === '/v1/sessions') {
      assert.equal(body.projects, undefined);
      return Response.json({ sessionId });
    }
    if (path === root + '/inputs' && init.method === 'POST') {
      inputId = body.requestId;
      assert.match(inputId, /^input-/);
      assert.match(body.text, /Review the layout/);
      assert.match(body.text, /Updated team project/);
      await remote.onInput();
      if (remote.lostInput) throw new Error('lost upstream receipt');
      return Response.json({ commandId: 'command' });
    }
    if (path === root + '/cancel') {
      assert.notEqual(body.requestId, inputId);
      if (remote.cancelId) assert.equal(body.requestId, remote.cancelId);
      remote.cancelId = body.requestId;
      return Response.json({ commandId: 'stop' });
    }
    const cursor = sessionId + '.1';
    if (path === root + '/inputs') {
      assert.equal(url.searchParams.get('requestId'), inputId);
      await remote.onStatus();
      return Response.json({ requestId: inputId, state: remote.status, finalCursor: cursor,
        ...(remote.status === 'failed' && { reason: 'quota_exceeded', error: { message: 'private detail' } }) });
    }
    assert.equal(path, root + '/history');
    return Response.json({ items: [{ v: 1, cursor, type: 'assistant', text: 'Reviewed', usage }] });
  });

  const db = createPgDatabase(pool);
  const shelf = createMemoryShelf();
  const integration = createDesignIntegration(env, db);
  runtime = pilotRuntime(env, db, shelf, integration.pilot);
  assert(runtime);
  server = createApp('https://preview.test', { postgres: undefined, redis: undefined, storage: undefined }, {
    db, shelf, appPublicOrigin: origin, integration, pilotRuns: runtime.service, bindAuthorize: createRuntimeAuthorizer(env, db),
  }, authRoutes(env, sessions));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const request = (path: string, body?: object, token = alice, member = 'member', team = 'team') =>
    client('http://127.0.0.1:' + addr.port + path, {
      headers: { origin, cookie: 'od_session=' + token, 'content-type': 'application/json',
        'x-od-workspace-id': team, 'x-od-workspace-member-id': member },
      ...(body && { method: path === '/api/workspace/active' ? 'PUT' : 'POST', body: JSON.stringify(body) }),
    });
  const created = await request('/api/design/workspaces/team/projects', {
    templateId: 'portfolio', title: 'Team project', visibility: 'private', requestId: 'create',
  });
  assert.equal(created.status, 201);
  const { projectId } = await created.json();
  const path = '/api/design/projects/' + projectId;
  const write = await request(path + '/snapshot', {
    workspaceId: 'team', requestId: 'write', expectedRevision: '1', source: 'visual',
    puts: [{ path: 'index.html', contentType: 'text/html', content: '<main>Updated team project</main>' }],
  });
  assert.equal(write.status, 200);
  async function recover() {
    const worker = pilotRuntime(env, db, shelf, createDesignIntegration(env, db).pilot);
    assert(worker);
    try { await worker.reconcile(); }
    finally { await worker.close(); }
  }
  return { request, recover, base: path + '/pilot/runs', bob, calls, pool, grants, root, runtime, remote };
}

test('private project Pilot run binds the browser, dispatches once and revokes before returning the result',
  { skip: !database }, async t => {
    const { request, base, bob, calls, pool, grants, root } = await fixture(t);
    const start = { requestId: 'run', text: 'Review the layout' };
    assert.equal((await request(base, start, bob)).status, 403);
    assert.equal((await request(base, start, bob, 'other')).status, 404);
    assert.deepEqual(calls, []);
    assert.equal((await pool.query('SELECT 1 FROM design_pilot_runs')).rowCount, 0);
    const submitted = await request(base, start);
    assert.equal(submitted.status, 200);
    assert.deepEqual(await submitted.json(), { requestId: 'run', state: 'queued' });
    const dispatched = ['POST ' + grants, 'GET /v1/models', 'POST /v1/sessions', 'POST ' + root + '/inputs'];
    assert.deepEqual(calls, dispatched);
    const path = base + '/run';
    assert.equal((await request(path, undefined, bob, 'other')).status, 404);
    assert.equal((await request(path + '/cancel', {}, bob, 'other')).status, 404);
    assert.deepEqual(calls, dispatched);
    const result = { requestId: 'run', state: 'completed', text: 'Reviewed', usage };
    assert.deepEqual(await (await request(path)).json(), result);
    const terminal = [...dispatched, 'GET ' + root + '/inputs', 'GET ' + root + '/history', 'DELETE ' + grants + '/od_test'];
    assert.deepEqual(calls, terminal);
    assert.deepEqual((await pool.query('SELECT state, sealed_grant, grant_expires_at FROM design_pilot_runs')).rows,
      [{ state: 'completed', sealed_grant: null, grant_expires_at: null }]);
    assert.equal((await request(path, undefined, bob, 'other')).status, 404);
    assert.deepEqual(await (await request(base, start)).json(), result);
    assert.deepEqual(await (await request(path)).json(), result);
    assert.deepEqual(calls, terminal);
  });

const question = { requestId: 'run', text: 'Review the layout' };

test('ambiguous dispatch, busy cancellation and eventual cancellation preserve one remote input',
  { skip: !database }, async t => {
    const { request, base, calls, root, remote } = await fixture(t);
    remote.lostInput = true;
    remote.status = 'processing';
    assert.equal((await request(base, question)).status, 200);
    assert.equal((await request(base, { ...question, text: 'changed' })).status, 409);
    assert.equal((await request(base, question)).status, 200);
    assert.equal((await (await request(base + '/run/cancel', {})).json()).state, 'running');
    remote.status = 'cancelled';
    assert.equal((await (await request(base + '/run')).json()).state, 'cancelled');
    assert.equal(calls.filter(x => x === 'POST ' + root + '/inputs').length, 1);
    assert.ok(remote.cancelId);
  });

test('failed grant cleanup recovers the sealed result without executing again', { skip: !database }, async t => {
  const { request, base, calls, root, pool, runtime, remote } = await fixture(t);
  assert.equal((await request(base, question)).status, 200);
  remote.revokeFailure = true;
  assert.equal((await request(base + '/run')).status, 503);
  const row = (await pool.query('SELECT * FROM design_pilot_runs')).rows[0];
  assert.equal(row.state, 'settling');
  assert.doesNotMatch(JSON.stringify(row), /Reviewed|Review the layout|amr-grant-/);
  remote.revokeFailure = false;
  await runtime.reconcile();
  assert.equal((await (await request(base + '/run')).json()).text, 'Reviewed');
  assert.equal(calls.filter(x => x === 'GET ' + root + '/history').length, 1);
});

test('a confirmed removal between polls invalidates only the original member and suppresses late results',
  { skip: !database }, async t => {
    const { request, base, calls, root, pool, runtime } = await fixture(t);
    assert.equal((await request(base, question)).status, 200);
    const event = { memberChange: 'removed', memberId: 'member', appUserId: 'alice', workspaceId: 'team' } as const;
    await runtime.reconcile({ ...event, memberId: 'unrelated' });
    assert.ok(!calls.includes('POST ' + root + '/cancel'));
    await runtime.reconcile(event);
    assert.equal(calls.filter(x => x === 'POST ' + root + '/cancel').length, 1);
    assert.equal(calls.filter(x => x.startsWith('DELETE ')).length, 1);
    assert.equal((await request(base + '/run')).status, 403);
    assert.equal((await pool.query('SELECT sealed_grant FROM design_pilot_runs')).rows[0].sealed_grant, null);
    assert.ok(!calls.includes('GET ' + root + '/history'));
  });

test('funding denial cannot prevent stopping an already running input', { skip: !database }, async t => {
  const { request, base, calls, root, pool, remote } = await fixture(t);
  assert.equal((await request(base, question)).status, 200);
  remote.funding = 402;
  assert.equal((await request(base + '/run/cancel', {})).status, 402);
  assert.equal(calls.filter(x => x === 'POST ' + root + '/cancel').length, 1);
  assert.equal(calls.filter(x => x.startsWith('DELETE ')).length, 1);
  assert.deepEqual((await pool.query('SELECT state, sealed_grant FROM design_pilot_runs')).rows,
    [{ state: 'failed', sealed_grant: null }]);
});

test('async quota rejection survives settlement and replay without exposing provider details', { skip: !database }, async t => {
  const { request, base, remote, calls, grants } = await fixture(t);
  remote.status = 'failed';
  assert.equal((await request(base, { requestId: 'run', text: 'Review the layout' })).status, 200);
  const result = { requestId: 'run', state: 'failed', reason: 'quota_exceeded' };
  assert.deepEqual(await (await request(base + '/run')).json(), result);
  assert.deepEqual(await (await request(base + '/run')).json(), result);
  assert.equal(calls.filter(call => call === 'DELETE ' + grants + '/od_test').length, 1);
});

test('team B cannot read or cancel team A after a switch, and recovery renews only the original lost input',
  { skip: !database }, async t => {
    const { request, recover, base, calls, pool, grants, root, remote } = await fixture(t);
    remote.lostInput = true;
    remote.shortLease = true;
    remote.status = 'processing';
    assert.equal((await request(base, question)).status, 200);
    assert.equal((await pool.query('SELECT state FROM design_pilot_runs')).rows[0].state, 'unknown');
    const asB = (path: string, body?: object) =>
      request(path, body, undefined, teamB.workspaceMemberId, teamB.workspaceId);
    const switched = await asB('/api/workspace/active', {
      workspaceId: teamB.workspaceId, workspaceMemberId: teamB.workspaceMemberId,
    });
    assert.equal((await switched.json()).activeWorkspaceId, teamB.workspaceId);
    const path = base + '/run';
    assert.equal((await asB(path)).status, 404);
    assert.equal((await asB(path + '/cancel', {})).status, 404);
    assert.equal((await asB(base, question)).status, 404);
    const issued = ['POST ' + grants, 'GET /v1/models', 'POST /v1/sessions', 'POST ' + root + '/inputs'];
    assert.deepEqual(calls, issued);
    await recover();
    const polling = [...issued, 'POST ' + grants + '/od_test/renew', 'GET ' + root + '/inputs'];
    assert.deepEqual(calls, polling);
    assert.equal((await (await request(base, question)).json()).state, 'running');
    remote.status = 'completed';
    await recover();
    const result = { requestId: 'run', state: 'completed', text: 'Reviewed', usage };
    assert.deepEqual(await (await request(base, question)).json(), result);
    assert.deepEqual(await (await request(path)).json(), result);
    assert.equal((await asB(path)).status, 404);
    assert.deepEqual(calls, [...polling, 'GET ' + root + '/inputs', 'GET ' + root + '/history',
      'DELETE ' + grants + '/od_test']);
    assert.deepEqual((await pool.query(
      'SELECT workspace_id, workspace_member_id, state, sealed_grant FROM design_pilot_runs')).rows,
    [{ workspace_id: 'team', workspace_member_id: 'member', state: 'completed', sealed_grant: null }]);
    assert.equal((await pool.query("SELECT active_workspace_id FROM design_auth_sessions WHERE app_user_id='alice'"))
      .rows[0].active_workspace_id, teamB.workspaceId);
  });

for (const phase of ['lost input', 'renew', 'status'] as const) {
  test('confirmed removal during ' + phase + ' stops the active input despite a stale authority response',
    { skip: !database }, async t => {
      const { request, recover, base, calls, root, grants, pool, runtime, remote } = await fixture(t);
      remote.shortLease = phase === 'renew';
      remote.status = 'processing';
      // Another worker can persist removal while the polling worker holds the run lock.
      const remove = () => runtime.reconcile({
        memberChange: 'removed', memberId: 'member', appUserId: 'alice', workspaceId: 'team',
      });
      if (phase === 'lost input') {
        remote.lostInput = true;
        remote.onInput = remove;
        assert.equal((await request(base, question)).status, 403);
      } else {
        assert.equal((await request(base, question)).status, 200);
        if (phase === 'renew') remote.onRenew = remove;
        else remote.onStatus = remove;
        assert.equal((await request(base + '/run')).status, 403);
      }
      assert.deepEqual((await pool.query('SELECT state, invalidated, sealed_grant FROM design_pilot_runs')).rows,
        [{ state: 'failed', invalidated: true, sealed_grant: null }]);
      await recover();
      assert.deepEqual(calls.slice(4), [
        ...(phase === 'renew' ? ['POST ' + grants + '/od_test/renew'] : []),
        ...(phase === 'status' ? ['GET ' + root + '/inputs'] : []),
        'POST ' + root + '/cancel', 'DELETE ' + grants + '/od_test',
      ]);
      assert.equal((await request(base, question)).status, 403);
    });
}

test('removal racing a terminal receipt hides the answer without trying to cancel an already settled run',
  { skip: !database }, async t => {
    const { request, base, runtime, remote, calls, root, grants } = await fixture(t);
    assert.equal((await request(base, question)).status, 200);
    remote.onStatus = () => runtime.reconcile({
      memberChange: 'removed', memberId: 'member', appUserId: 'alice', workspaceId: 'team',
    });
    assert.equal((await request(base + '/run')).status, 403);
    assert.equal((await request(base + '/run')).status, 403);
    assert.equal(calls.filter(call => call === 'DELETE ' + grants + '/od_test').length, 1);
    assert.ok(!calls.includes('POST ' + root + '/cancel'));
  });
