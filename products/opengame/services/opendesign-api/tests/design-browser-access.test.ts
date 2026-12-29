import { browserPilotCredential } from '../src/auth/pilot.js';
import { request as httpRequest } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Client, Pool } from 'pg';
import { createDesignIntegration } from '../src/auth/integration.js';
import { createPgDatabase } from '../src/db/types.js';
import { migrate } from '../src/db/migrate.js';
import { postgresSessions } from '../src/auth/session.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { SignJWT } from 'jose';
import { createApp } from '../src/app.js';
import { randomToken } from '../src/auth/common.js';
import { authRoutes } from '../src/auth/routes.js';
import type { Session, Sessions } from '../src/auth/session.js';
import { createRuntimeAuthorizer } from '../src/runtime.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const origin = 'https://design.test';
const issuer = 'https://issuer.test';
const env = {
  NODE_ENV: 'test', AUTH_MODE: 'oidc', APP_PUBLIC_ORIGIN: origin,
  OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'design', OIDC_CLIENT_SECRET: randomToken(),
  OIDC_CALLBACK_URL: origin + '/auth/callback', AMR_API_INTERNAL_URL: 'https://amr.test',
  OPENDESIGN_INTERNAL_API_TOKEN: randomToken(),
};

function memorySessions(): Sessions {
  const sessions = new Map<string, Session>();
  return {
    async create(user) {
      const id = randomToken();
      sessions.set(id, {
        id, appUserId: user.appUserId, authUserId: user.authUserId, email: user.email, name: user.name,
        avatarUrl: user.image, activeWorkspaceId: user.workspace?.workspaceId ?? null, credentialRevision: randomToken(),
      });
      return id;
    },
    async read(token) { return sessions.get(token) ?? null; },
    async select(id, workspaceId) { sessions.get(id)!.activeWorkspaceId = workspaceId; },
    async revoke(id) { sessions.delete(id); },
    async close() { sessions.clear(); },
  };
}

async function browser(t: TestContext, db = createSqlitePgDb(t), sessions = memorySessions()) {
  const localFetch = globalThis.fetch;
  const team = {
    workspaceId: 'team', workspaceName: 'Team', workspaceType: 'team', workspaceMemberId: 'team-member',
    lifecycleState: 'active', role: 'member', effectiveWriteAccess: 'writable',
  };
  const personal = {
    ...team, workspaceId: 'personal', workspaceMemberId: 'personal-owner',
    workspaceName: 'Personal', workspaceType: 'personal', role: 'owner',
  };
  const state = { team, removed: false, wrongWorkspace: false, removalReads: 0, confirmed: false };
  let nonce = '';
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    if (url.href === issuer + '/.well-known/openid-configuration') {
      return Response.json({ issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token' });
    }
    if (url.href === issuer + '/token') {
      const token = await new SignJWT({ nonce }).setProtectedHeader({ alg: 'HS256' })
        .setSubject('subject').setIssuer(issuer).setAudience(env.OIDC_CLIENT_ID).setExpirationTime('2m')
        .sign(Buffer.from(env.OIDC_CLIENT_SECRET));
      return Response.json({ id_token: token });
    }
    if (url.pathname === '/api/internal/billing/summary/alice') {
      assert.equal(url.searchParams.get('workspaceId'), 'team');
      assert.equal(new Headers(init.headers).get('x-workspace-member-id'), 'team-member');
      return Response.json({ balanceUsd: '0', billingScopeVersion: 2 });
    }
    assert.equal(url.origin + url.pathname, env.AMR_API_INTERNAL_URL + '/api/internal/identity/subject');
    assert.equal(new Headers(init.headers).get('x-internal-token'), env.OPENDESIGN_INTERNAL_API_TOKEN);
    const workspaceId = url.searchParams.get('workspaceId') ?? 'personal';
    const workspaces = state.removed ? [personal] : [personal, team];
    const workspace = workspaces.find(row => row.workspaceId === workspaceId);
    if (!workspace) return Response.json({ error: 'workspace_not_found' }, { status: 404 });
    const reconcile = url.searchParams.get('includeMemberRemovals') === '1';
    if (reconcile) state.removalReads++;
    return Response.json({
      ...(reconcile && { memberRemovals: state.confirmed ? [{ workspaceId: 'team', removedMemberId: 'gone',
        ownerMemberId: 'team-member', removedAt: '2026-12-17T01:00:00.000Z' }] : [] }),
      active: true, status: 'active', authUserId: 'subject', appUserId: 'alice', workspaces,
      workspace: state.wrongWorkspace ? personal : workspace,
    });
  });

  let cookie = '';
  const integration = createDesignIntegration({ ...env, DESIGN_PRIVATE_PREVIEW_SECRET: randomToken() }, db);
  const server = createApp('https://preview.test', { postgres: undefined, redis: undefined, storage: undefined }, {
    db, shelf: createMemoryShelf(), bindAuthorize: createRuntimeAuthorizer(env, db), appPublicOrigin: origin,
    integration,
  }, authRoutes(env, sessions));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const call = (path: string, body?: object, headers = {}, method = 'POST') => localFetch('http://127.0.0.1:' + addr.port + path, {
    redirect: 'manual', headers: { cookie, origin, 'content-type': 'application/json', ...headers },
    ...(body && { method, body: JSON.stringify(body) }),
  });
  const login = await call('/auth/login');
  assert.equal(login.status, 302);
  const query = new URL(login.headers.get('location')!).searchParams;
  nonce = query.get('nonce')!;
  cookie = login.headers.getSetCookie()[0]!.split(';')[0]!;
  const callback = await call('/auth/callback?code=test&state=' + query.get('state'));
  assert.equal(callback.status, 302);
  cookie = callback.headers.getSetCookie().find(value => value.startsWith('od_session='))!.split(';')[0]!;
  const created = await call('/api/design/workspaces/team/projects', {
    templateId: 'portfolio', title: 'Team project', visibility: 'private', requestId: 'create',
  });
  assert.equal(created.status, 201);
  const { projectId } = await created.json();
  const path = '/api/design/projects/' + projectId;
  return {
    state, call, path, projectId, integration, port: addr.port,
    currentSession: () => sessions.read(cookie.slice('od_session='.length)),
    read: (space = 'team') => call(path + '/state?workspaceId=' + space),
    write: (workspaceId = 'team', revision = '1', headers = {}) => call(path + '/snapshot', {
      workspaceId, requestId: 'write-' + revision, expectedRevision: revision, source: 'visual',
      puts: [{ path: 'index.html', contentType: 'text/html', content: '<main>Updated team project</main>' }],
    }, headers),
    download: (format: 'html' | 'zip') => call(path + '/export?workspaceId=team&format=' + format),
  };
}

test('a team owner recovers a private project only after AMR confirms console removal', async t => {
  const db = createSqlitePgDb(t);
  const { state, call, path, projectId } = await browser(t, db);
  await db.query(`UPDATE design_projects SET owner_member_id='gone',owner_app_user_id='former'
    WHERE project_id=$1`, [projectId]);
  const list = '/api/design/workspaces/team/projects';
  const detail = path + '?workspaceId=team';
  assert.equal((await call(detail)).status, 404);
  assert.equal(state.removalReads, 0);
  state.team.role = 'owner';
  assert.equal((await call(detail)).status, 404);
  assert.equal(state.removalReads, 1);
  state.confirmed = true;
  assert.equal((await call(list, undefined, { 'x-od-workspace-member-id': 'stale' })).status, 403);
  assert.equal(state.removalReads, 1);
  const projects = await call(list);
  assert.equal(projects.status, 200);
  assert.match(await projects.text(), new RegExp(projectId));
  const project = await (await call(detail)).json();
  assert.equal(project.isOwner, true);
  assert.equal(project.visibility, 'private');
  assert.equal(project.headRevision, '1');
  assert.equal(state.removalReads, 2);
  state.removed = true;
  assert.equal((await call(detail)).status, 404);
  assert.equal(state.removalReads, 2);
});

test('OIDC project follows the selected team, allows frozen exports and refuses writes', async t => {
  const { state, read, write, download } = await browser(t);
  const result = await write();
  assert.equal(result.status, 200);
  assert.equal((await result.json()).revision, '2');
  state.team.lifecycleState = 'locked';
  const current = await read();
  assert.equal(current.status, 200);
  assert.equal((await current.json()).capabilities.canWrite, false);
  assert.equal((await write('team', '2')).status, 403);
  assert.equal((await (await read()).json()).headRevision, '2');
  const html = await download('html');
  assert.equal(html.status, 200);
  assert.match(await html.text(), /Updated team project/);
  const zip = await download('zip');
  assert.equal(zip.status, 200);
  assert.equal(Buffer.from(await zip.arrayBuffer()).subarray(0, 4).toString('binary'), 'PK\x03\x04');
});

test('OIDC project denies a different selected workspace, an AMR fallback and lost membership', async t => {
  const { state, read, write, download } = await browser(t);
  assert.equal((await read('personal')).status, 404);
  assert.equal((await write('personal')).status, 404);
  assert.equal((await write('team', '1', { 'x-od-workspace-id': 'personal' })).status, 403);
  assert.equal((await write('team', '1', { 'x-od-workspace-member-id': 'personal-owner' })).status, 403);
  state.wrongWorkspace = true;
  assert.equal((await read()).status, 403);
  state.wrongWorkspace = false;
  assert.equal((await (await read()).json()).headRevision, '1');
  state.removed = true;
  assert.equal((await read()).status, 403);
  assert.equal((await write()).status, 403);
  // A private export deliberately conceals the existence of the project.
  for (const format of ['html', 'zip'] as const) {
    const response = await download(format);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error.code, 'PROJECT_NOT_FOUND');
  }
});

test('rejoining the team in the same browser does not recover a private project from the prior membership', async t => {
  const { state, read, write, download } = await browser(t);
  assert.equal((await read()).status, 200);
  state.team.workspaceMemberId = 'replacement-member';
  assert.equal((await read()).status, 404);
  assert.equal((await write()).status, 404);
  assert.equal((await download('html')).status, 404);
});

test('canonical tab headers and legacy workspace cannot silently override each other', async t => {
  const { call, path, state } = await browser(t);
  const scope = { 'x-od-workspace-id': 'team', 'x-od-workspace-member-id': 'team-member' };
  assert.equal((await call(path + '/state', undefined, scope)).status, 200);
  assert.equal((await call(path + '/state', undefined, { ...scope, 'x-workspace-id': 'personal' })).status, 403);
  assert.equal((await call(path + '/state?workspaceId=team&workspaceId=personal')).status, 403);
  const move = { destinationWorkspaceId: 'personal', requestId: 'move' };
  state.team.lifecycleState = 'locked';
  assert.equal((await call(path + '/move', move, scope)).status, 403);
  state.team.lifecycleState = 'billing_past_due';
  const result = await call(path + '/move', move, scope);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).idempotentReplay, false);
  assert.equal((await (await call(path + '/move', move, scope)).json()).idempotentReplay, true);
  assert.equal((await call(path + '/state', undefined, scope)).status, 404);
  assert.equal((await call(path + '/state?workspaceId=personal')).status, 200);
});

function preview(port: number, path: string) {
  return new Promise<{ status: number; text: string }>((resolve, reject) => {
    httpRequest({ hostname: '127.0.0.1', port, path, headers: { host: 'preview.test' } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('end', () => {
        if (res.headers['set-cookie'] || !res.headers['cache-control']?.includes('no-store')) {
          reject(new Error('Private response must not create a session or cache content'));
        }
        resolve({ status: res.statusCode!, text });
      });
    }).on('error', reject).end();
  });
}

const database = process.env.TEST_DATABASE_URL;
test('private preview rechecks a real PG session, version and membership on every isolated read',
  { skip: !database }, async t => {
    const schema = 'preview_' + randomUUID().replaceAll('-', '');
    const admin = new Client({ connectionString: database! });
    await admin.connect();
    await admin.query('CREATE SCHEMA ' + schema);
    const url = new URL(database!);
    url.searchParams.set('options', '-c search_path=' + schema);
    const pool = new Pool({ connectionString: url.href });
    try {
      await admin.query('SET search_path TO ' + schema);
      await migrate(admin);
      const sessions = postgresSessions({ DATABASE_URL: url.href });
      const { state, call, port, path, read, write } = await browser(t, createPgDatabase(pool), sessions);
      const { versionId } = await (await write()).json();
      assert.equal((await (await read()).json()).currentVersionId, versionId);
      const scope = { 'x-od-workspace-id': 'team', 'x-od-workspace-member-id': 'team-member' };
      const ticket = () => call(path + '/preview-token', { versionId, path: 'index.html' }, scope);
      const issued = await ticket();
      assert.equal(issued.status, 200);
      const target = new URL((await issued.json()).url);
      assert.equal(target.origin, 'https://preview.test');
      assert.equal((await call(target.pathname)).status, 404);
      const opened = await preview(port, target.pathname);
      assert.equal(opened.status, 200);
      assert.match(opened.text, /Updated team project/);
      state.removed = true;
      assert.equal((await preview(port, target.pathname)).status, 404);
      state.removed = false;
      await call('/api/integrations/vela/logout', {});
      assert.equal((await preview(port, target.pathname)).status, 404);
      assert.equal((await ticket()).status, 401);
    } finally {
      await pool.end();
      await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await admin.end();
    }
  });

test('the same OIDC owner can trash and restore a project, while stale selections cannot delete it', async t => {
  const { path, call, read, state } = await browser(t);
  const headers = { 'x-od-workspace-id': 'team', 'x-od-workspace-member-id': 'team-member' };
  assert.equal((await call(path + '/state?workspaceId=team&workspaceMemberId=old')).status, 403);
  const trash = await call(path + '/trash', {}, headers);
  assert.equal(trash.status, 200);
  const { deletedAt } = await trash.json();
  assert.ok(deletedAt);
  assert.equal((await read()).status, 404);
  const list = await call('/api/design/trash', undefined, headers);
  assert.equal((await list.json()).projects[0].deletedAt, deletedAt);
  state.team.lifecycleState = 'locked';
  assert.equal((await call(path + '/restore', { deletedAt }, headers)).status, 403);
  state.team.lifecycleState = 'active';
  assert.equal((await call(path + '/restore', { deletedAt }, headers)).status, 200);
  assert.equal((await call(path + '/delete', { deletedAt }, headers)).ok, false);
  assert.equal((await read()).status, 200);
});

test('the worker keeps its original OIDC membership and stops before owner transfer on confirmed removal',
  { skip: !database }, async t => {
    const schema = 'handoff_' + randomUUID().replaceAll('-', '');
    const admin = new Client({ connectionString: database! });
    await admin.connect();
    await admin.query('CREATE SCHEMA ' + schema);
    const url = new URL(database!);
    url.searchParams.set('options', '-c search_path=' + schema);
    const pool = new Pool({ connectionString: url.href });
    try {
      await admin.query('SET search_path TO ' + schema);
      await migrate(admin);
      const sessions = postgresSessions({ DATABASE_URL: url.href });
      const { integration, currentSession, state, projectId } = await browser(t, createPgDatabase(pool), sessions);
      const session = await currentSession();
      assert.ok(session);
      const pilot = integration.pilot;
      assert.ok(pilot);
      const actor = browserPilotCredential(session, 'team');
      const task = await pilot.prepare(actor, { projectId, workspaceId: 'team', action: 'pilot.start', requestId: 'one' });
      let stopped = 0;
      const tracked = pilot.revocation.track(task, () => { stopped++; });
      await sessions.select(session.id, 'personal');
      await tracked.check();
      state.removed = true;
      const change = {
        memberChange: 'removed' as const, memberId: 'team-member', workspaceId: 'team', appUserId: 'alice',
        ownerMemberId: 'owner', ownerAppUserId: 'bob',
      };
      await integration.onMemberChange(change);
      await integration.onMemberChange(change);
      assert.equal(stopped, 1);
      await assert.rejects(tracked.check(), { status: 403 });
      const result = await admin.query(
        'SELECT owner_member_id, owner_app_user_id, visibility FROM design_projects WHERE project_id = $1', [projectId]);
      assert.deepEqual(result.rows, [{ owner_member_id: 'owner', owner_app_user_id: 'bob', visibility: 'private' }]);
    } finally {
      await pool.end();
      await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await admin.end();
    }
  });

test('concurrent project creation and fork retries share a single PostgreSQL receipt',
  { skip: !database }, async t => {
    const schema = 'replay_' + randomUUID().replaceAll('-', '');
    const admin = new Client({ connectionString: database! });
    await admin.connect();
    await admin.query('CREATE SCHEMA ' + schema);
    const url = new URL(database!);
    url.searchParams.set('options', '-c search_path=' + schema);
    const pool = new Pool({ connectionString: url.href });
    try {
      await admin.query('SET search_path TO ' + schema);
      await migrate(admin);
      const { path, call } = await browser(t, createPgDatabase(pool));
      for (const [endpoint, body] of [
        ['/api/design/workspaces/team/projects', { templateId: 'blank', requestId: 'same-create' }],
        [path + '/fork', { workspaceId: 'team', requestId: 'same-fork' }],
      ] as const) {
        const results = await Promise.all([call(endpoint, body), call(endpoint, body)]);
        const receipts = await Promise.all(results.map(async response => {
          assert.equal(response.status, 201);
          return response.json();
        }));
        assert.ok(receipts[0].projectId);
        assert.deepEqual(receipts[0], receipts[1]);
      }
      assert.equal((await admin.query('SELECT project_id FROM design_projects')).rowCount, 3);
      assert.equal((await admin.query('SELECT version_id FROM design_project_versions')).rowCount, 3);
    } finally {
      await pool.end();
      await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await admin.end();
    }
  });

test('PATCH renames only live editable projects in the verified owner membership', async t => {
  const db = createSqlitePgDb(t);
  const { path, call, state } = await browser(t, db);
  const headers = { 'x-od-workspace-id': 'team', 'x-od-workspace-member-id': 'team-member' };
  const patch = (body: object, scope = headers) => call(path, body, scope, 'PATCH');
  for (const body of [{}, { title: '  ' }, { title: 42 }, { title: 'x'.repeat(201) },
    { title: 'new', visibility: 'team' }]) {
    assert.equal((await patch(body)).status, 400);
  }
  const valid = { title: '  作品集  ' };
  assert.equal((await patch(valid, { ...headers, 'x-od-workspace-member-id': 'old' })).status, 404);
  assert.equal((await patch({ ...valid, workspaceId: 'personal' })).status, 403);
  state.team.lifecycleState = 'locked';
  assert.equal((await patch(valid)).status, 403);
  state.team.lifecycleState = 'active';
  const original = await (await call(path, undefined, headers)).json();
  assert.equal(original.title, 'Team project');
  const result = await patch(valid);
  assert.equal(result.status, 200);
  assert.equal((await result.json()).title, '作品集');
  const saved = await (await call(path, undefined, headers)).json();
  assert.deepEqual(saved, { ...original, title: '作品集', updatedAt: saved.updatedAt });
  await db.query("UPDATE design_projects SET owner_member_id='other', visibility='team'");
  assert.equal((await patch(valid)).status, 403);
  await db.query("UPDATE design_projects SET owner_member_id='team-member', project_mode='archived'");
  assert.equal((await patch(valid)).status, 403);
  assert.equal((await call(path + '/trash', {}, headers)).status, 200);
  assert.equal((await patch(valid)).status, 404);
});

test('a rename rechecks ownership and the original title after waiting for the project lock', async t => {
  const db = createSqlitePgDb(t);
  const { path, call } = await browser(t, db);
  const patch = () => call(path, { title: 'New', workspaceId: 'team' }, {}, 'PATCH');
  const transaction = db.withTransaction.bind(db);
  let mutation = "UPDATE design_projects SET title='Concurrent'";
  db.withTransaction = async action => {
    await db.query(mutation);
    return transaction(action);
  };
  assert.equal((await patch()).status, 409);
  mutation = "UPDATE design_projects SET owner_app_user_id='another'";
  assert.equal((await patch()).status, 404);
  assert.equal((await db.query('SELECT title FROM design_projects')).rows[0]?.title, 'Concurrent');
});

test('concurrent PostgreSQL renames from the same title cannot overwrite one another',
  { skip: !database, timeout: 10000 }, async t => {
    const schema = 'rename_' + randomUUID().replaceAll('-', '');
    const admin = new Client({ connectionString: database! });
    await admin.connect();
    await admin.query('CREATE SCHEMA ' + schema);
    const url = new URL(database!);
    url.searchParams.set('options', '-c search_path=' + schema);
    const pool = new Pool({ connectionString: url.href });
    try {
      await admin.query('SET search_path TO ' + schema);
      await migrate(admin);
      const db = createPgDatabase(pool);
      const { path, call } = await browser(t, db);
      // Start both transactions only once both requests have read the original title.
      const transaction = db.withTransaction.bind(db);
      let release!: () => void;
      const ready = new Promise<void>(resolve => { release = resolve; });
      let arrivals = 0;
      db.withTransaction = async action => {
        if (++arrivals === 2) release();
        await ready;
        return transaction(action);
      };
      const results = await Promise.all(['First', 'Second'].map(title =>
        call(path, { title, workspaceId: 'team' }, {}, 'PATCH')));
      assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
      const winner = await results.find(result => result.ok)!.json();
      assert.equal((await admin.query('SELECT title FROM design_projects')).rows[0].title, winner.title);
    } finally {
      await pool.end();
      await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      await admin.end();
    }
  });
