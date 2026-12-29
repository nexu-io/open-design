import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { Client, Pool } from 'pg';
import { createApp } from '../src/app.js';
import { randomToken } from '../src/auth/common.js';
import { createDesignIntegration } from '../src/auth/integration.js';
import { amr } from '../src/auth/identity.js';
import { browserPilotCredential } from '../src/auth/pilot.js';
import { platformSessions, type CheckPlatformSource } from '../src/auth/platform-session.js';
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

async function fixture(t: TestContext, options: { writable?: boolean; checkPlatform?: CheckPlatformSource } = {}) {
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
    removed: false, shortLease: false, mountedProjects: undefined as unknown, committedRevisions: undefined as Record<string, string> | undefined,
    async onInput() {}, async onRenew() {}, async onStatus() {},
  };
  const grants = '/api/internal/pilot/authorizations';
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    const headers = new Headers(init.headers);
    const path = url.pathname;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (url.origin === env.AMR_API_INTERNAL_URL) {
      if (path.startsWith('/api/internal/identity/')) {
        if (remote.removed) return Response.json({ error: 'workspace_not_found' }, { status: 404 });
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
      remote.mountedProjects = body.projects;
      if (!options.writable) assert.equal(body.projects, undefined);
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
        ...(remote.status === 'completed' && remote.committedRevisions && { revisions: remote.committedRevisions }),
        ...(remote.status === 'failed' && { reason: 'quota_exceeded', error: { message: 'private detail' } }) });
    }
    assert.equal(path, root + '/history');
    return Response.json({ items: [{ v: 1, cursor, type: 'assistant', text: 'Reviewed', usage }] });
  });

  const db = createPgDatabase(pool);
  const shelf = createMemoryShelf();
  const integration = createDesignIntegration(env, db, undefined, options.checkPlatform);
  runtime = pilotRuntime(env, db, shelf, integration.pilot, undefined,
    options.writable ? integration.bindBuiltinTool : undefined);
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
    const worker = pilotRuntime(env, db, shelf, createDesignIntegration(env, db, undefined, options.checkPlatform).pilot);
    assert(worker);
    try { await worker.reconcile(); }
    finally { await worker.close(); }
  }
  return { db, env, request, recover, base: path + '/pilot/runs', projectId, shelf, bob, calls, pool, grants, root, runtime, remote };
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

test('writable Pilot mounts Shelf rw, backfills committed agent revision into PG and replays idempotently',
  { skip: !database }, async t => {
    const { request, base, projectId, shelf, pool, remote } = await fixture(t, { writable: true });
    const { rows: [proj] } = await pool.query<{ shelf_project_id: string; head_revision: string }>(
      'SELECT shelf_project_id, head_revision FROM design_projects WHERE project_id = $1', [projectId]);
    assert.equal(proj!.head_revision, '2');

    const started = await request(base, question);
    assert.equal(started.status, 200);
    assert.deepEqual(remote.mountedProjects, [{ shelfProjectId: proj!.shelf_project_id, name: 'design', access: 'rw' }]);

    // Simulate Pilot editing index.html on the mounted Shelf workspace -> revision 3
    const committed = await shelf.commit({
      projectId: proj!.shelf_project_id,
      requestId: 'pilot-shelf-edit-3',
      baseRevision: '2',
      puts: [{ path: 'index.html', data: Buffer.from('<main style="color:blue">AI Edited</main>'), contentType: 'text/html' }],
    });
    assert.equal(committed.revision, '3');
    remote.committedRevisions = { [proj!.shelf_project_id]: '3' };

    const done = await (await request(base + '/run')).json();
    assert.equal(done.state, 'completed');
    assert.equal(done.text, 'Reviewed');
    assert.equal(done.revision, '3');
    assert.ok(done.versionId);

    // Idempotent replay returns identical revision and versionId
    assert.deepEqual(await (await request(base + '/run')).json(), done);

    // PG head_revision & versions table updated with source='agent'
    const { rows: [updated] } = await pool.query<{ head_revision: string; current_version_id: string }>(
      'SELECT head_revision, current_version_id FROM design_projects WHERE project_id = $1', [projectId]);
    assert.equal(updated!.head_revision, '3');
    assert.equal(updated!.current_version_id, done.versionId);
    const { rows: [ver] } = await pool.query<{ source: string; shelf_revision: string }>(
      'SELECT source, shelf_revision FROM design_project_versions WHERE version_id = $1', [done.versionId]);
    assert.deepEqual(ver, { source: 'agent', shelf_revision: '3' });
  });

test('writable Pilot pure question without a new Shelf commit does not create a spurious version',
  { skip: !database }, async t => {
    const { request, base, projectId, pool } = await fixture(t, { writable: true });
    assert.equal((await request(base, question)).status, 200);
    const done = await (await request(base + '/run')).json();
    assert.equal(done.state, 'completed');
    assert.equal(done.revision, undefined);
    assert.equal(done.versionId, undefined);
    const { rows: [updated] } = await pool.query<{ head_revision: string }>(
      'SELECT head_revision FROM design_projects WHERE project_id = $1', [projectId]);
    assert.equal(updated!.head_revision, '2');
  });

test('mounted writable Pilot revalidates the source for rw mount and persists the Shelf revision',
  { skip: !database }, async t => {
    const sid = randomToken();
    const checkPlatform: CheckPlatformSource = async binding => binding.sid === sid && binding.writable;
    const { db, env, projectId, shelf, remote, runtime } = await fixture(t, { writable: true, checkPlatform });
    const { session } = await platformSessions(db, amr(env).lookup, checkPlatform).exchange({
      iss: 'od-platform:local:design', sid, sub: 'alice', wid: 'team', mid: 'member',
      iat: Math.floor(Date.now() / 1000), writable: true, role: 'editor',
    }, () => {});
    const input = { ...question, actor: browserPilotCredential(session, 'team'), workspaceId: 'team',
      expectedMemberId: 'member', projectId };
    const { shelf_project_id: shelfProjectId } = (await db.query(
      'SELECT shelf_project_id FROM design_projects WHERE project_id = $1', [projectId])).rows[0]!;
    await runtime.service.start(input);
    assert.deepEqual(remote.mountedProjects, [{ shelfProjectId, name: 'design', access: 'rw' }]);
    const { revision } = await shelf.commit({ projectId: shelfProjectId, requestId: 'edit', baseRevision: '2',
      puts: [{ path: 'index.html', data: Buffer.from('Edited'), contentType: 'text/html' }] });
    remote.committedRevisions = { [shelfProjectId]: revision };
    const done = await runtime.service.get(input);
    assert.equal(done.state, 'completed');
    assert.equal(done.revision, revision);
    assert.deepEqual((await db.query('SELECT source, created_by_member_id FROM design_project_versions WHERE version_id = $1',
      [done.versionId])).rows, [{ source: 'agent', created_by_member_id: 'member' }]);
  });

test('mounted builtin tools require live write access and the exact member at attachment',
  { skip: !database }, async t => {
    let active = true;
    const checkPlatform = async () => active;
    const { db, env, projectId } = await fixture(t, { writable: true, checkPlatform });
    const sessions = platformSessions(db, amr(env).lookup, checkPlatform);
    const claims = { iss: 'od-platform:local:design', sid: randomToken(), sub: 'alice', wid: 'team', mid: 'member',
      iat: Math.floor(Date.now() / 1000), writable: true, role: 'editor' as const };
    const { session } = await sessions.exchange(claims, () => {});
    const binding = { credentialKind: 'session', credentialId: session.id, credentialRevision: session.credentialRevision,
      authUserId: session.authUserId, appUserId: session.appUserId, workspaceId: 'team', workspaceMemberId: 'member',
      source: 'builtin', tool: 'design_pilot_write', action: 'project.write', projectId } as const;
    const { bindBuiltinTool } = createDesignIntegration(env, db, undefined, checkPlatform);
    const allow = () => true;
    assert.equal(await createDesignIntegration(env, db).bindBuiltinTool(binding, allow).visible(), false);
    assert.equal(await bindBuiltinTool({ ...binding, workspaceMemberId: 'other' }, allow).visible(), false);
    assert.equal(await bindBuiltinTool({ ...binding, credentialRevision: 'old' }, allow).visible(), false);
    const viewer = await sessions.exchange({ ...claims, sid: randomToken(), writable: false, role: 'viewer' }, () => {});
    assert.equal(await bindBuiltinTool({ ...binding, credentialId: viewer.session.id,
      credentialRevision: viewer.session.credentialRevision }, allow).visible(), false);
    const tool = bindBuiltinTool(binding, allow);
    assert.equal(await tool.visible(), true);
    active = false;
    await assert.rejects(tool.mount('rw', async () => assert.fail('revoked source attached')), { code: 'UNAUTHORIZED' });
  });

for (const denial of ['logout', 'account switch', 'workspace switch', 'removed'] as const) {
  test('mounted Pilot survives assertion expiry and cancels on ' + denial, { skip: !database }, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    let sourceUser = 'alice';
    const { db, env, projectId, calls, pool, grants, root, runtime, recover, remote } =
      await fixture(t, { checkPlatform: async binding => binding.appUserId === sourceUser && binding.workspaceId === 'team' });
    const mount = platformSessions(db, amr(env).lookup);
    const claims = { iss: 'od-platform:local:design', sid: randomToken(), sub: 'alice', wid: 'team', mid: 'member',
      iat: Math.floor(Date.now() / 1000), writable: true, role: 'editor' as const };
    const expiry = (claims.iat + 30) * 1000;
    const { session } = await mount.exchange(claims, () => assert.ok(Date.now() < expiry));
    remote.status = 'processing';
    remote.shortLease = true;
    const actor = browserPilotCredential(session, 'team');
    await runtime.service.start({ ...question, actor, workspaceId: 'team', expectedMemberId: 'member', projectId });
    t.mock.timers.tick(31_000);
    assert.ok(Date.now() > expiry);
    // A replacement worker has only persisted state. It must renew through AMR without the original assertion.
    await recover();
    assert.ok(calls.includes('POST ' + grants + '/od_test/renew'));
    assert.equal((await pool.query('SELECT state FROM design_pilot_runs')).rows[0].state, 'running');
    if (denial === 'logout') await mount.logout(claims);
    if (denial === 'account switch') sourceUser = 'bob';
    if (denial === 'workspace switch') {
      await mount.exchange({ ...claims, iat: claims.iat + 1, wid: 'team-b', mid: 'member-b' }, () => {});
    }
    if (denial === 'removed') remote.removed = true;
    await recover();
    assert.deepEqual(calls.slice(-2), ['POST ' + root + '/cancel', 'DELETE ' + grants + '/od_test']);
    assert.deepEqual((await pool.query('SELECT state, sealed_grant FROM design_pilot_runs')).rows,
      [{ state: 'failed', sealed_grant: null }]);
  });
}
