import { deploymentOrigin } from '../src/origins.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import test, { type TestContext } from 'node:test';
import type { Pool } from 'pg';
import { AuthError } from '../src/auth/common.js';
import type { Identity } from '../src/auth/identity.js';
import type { Queryable, QueryResultRow } from '../src/db/types.js';
import { createApp } from '../src/app.js';
import { createMemoryUploadTokenStore, finalizeArchiveImport, negotiateArchiveImport } from '../src/archive/index.js';
import { createProbes } from '../src/health.js';
import type { ArchiveDependencies } from '../src/archive/index.js';
import { createPgDesignDatabase, createRuntimeAuthorizer, createRuntimeFromEnv } from '../src/runtime.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const dev = { AUTH_MODE: 'dev', ALLOW_INSECURE_DEV_AUTH: 'true' };
const configured = { DATABASE_URL: 'postgres://localhost/db', SHELF_INTERNAL_URL: 'http://localhost' };
const request = (headers: Record<string, string> = {}) => ({ headers }) as IncomingMessage;
const ws = { workspaceId: 'w' };
const read = { ...ws, operation: 'workspace.read' } as const;
const project = { ownerMemberId: 'u', visibility: 'team' } as const;

async function listen(t: TestContext, server: Server) {
  server.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  return 'http://127.0.0.1:' + address.port;
}

test('dev requires explicit opt-in and rejects protected hosts before bootstrapping dependencies', () => {
  assert.throws(() => createRuntimeFromEnv({ AUTH_MODE: 'dev' }), /ALLOW_INSECURE/);
  for (const origin of ['https://open-design.ai', 'https://a.b.OPEN-DESIGN.ai.:1234',
    deploymentOrigin('cloud'), 'bad']) {
    assert.throws(() => createRuntimeFromEnv({ ...dev, APP_PUBLIC_ORIGIN: origin }), /APP_PUBLIC_ORIGIN/);
  }
  assert.throws(() => createRuntimeAuthorizer({ AUTH_MODE: 'test' }), /AUTH_MODE/);
});

test('dev enforces role, workspace and expected member constraints through Contract A', async () => {
  const bind = createRuntimeAuthorizer(dev);
  const owner = await bind(request());
  assert.equal((await owner(read)).context.appUserId, 'user_dev_lane');
  await owner({ ...ws, operation: 'billing.manage' });
  const viewer = await bind(request({ 'x-dev-user-id': 'u', 'x-dev-role': 'viewer' }));
  for (const operation of ['project.read', 'project.export', 'project.preview'] as const) {
    await viewer({ ...ws, operation, project });
  }
  const editor = await bind(request({ 'x-dev-role': 'editor', 'x-dev-workspace-id': 'w' }));
  for (const operation of ['project.write', 'project.create', 'project.fork', 'project.comment', 'project.publish'] as const) {
    const input = { ...ws, project, operation, targetWorkspaceId: 'w' };
    await assert.rejects(viewer(input), { status: 403 });
    await editor(input);
  }
  await assert.rejects(viewer({ ...ws, project, operation: 'share.stop' }), { status: 403 });
  await assert.rejects(editor({ ...ws, operation: 'billing.manage' }), { status: 403 });
  await assert.rejects(editor({ ...read, expectedMemberId: 'other' }), { status: 403 });
  await assert.rejects(editor({ ...ws, project, operation: 'project.fork', targetWorkspaceId: 'other' }), { status: 403 });
  await assert.rejects(editor({ ...ws, operation: 'project.write', project: { ...project, projectMode: 'archived' } }), { status: 403 });
});

test('OIDC internal calls require the token and explicit actor scope', async () => {
  const bind = createRuntimeAuthorizer({ OPENDESIGN_INTERNAL_API_TOKEN: 'token' });
  const headers = { 'x-od-user-id': 'u', 'x-od-workspace-id': 'w', 'x-od-workspace-role': 'viewer' };
  for (const h of [{ authorization: 'Bearer token' }, { 'x-internal-api-token': 'token' }] as const) {
    const authorize = await bind(request({ ...headers, ...h }));
    assert.equal((await authorize(read)).context.appUserId, 'u');
    await assert.rejects(authorize({ ...read, workspaceId: 'other' }), { status: 403 });
    await assert.rejects(authorize({ ...ws, operation: 'project.create' }), { status: 403 });
  }
  for (const h of [headers, { authorization: 'Bearer token' }, { ...headers, authorization: 'Bearer wrong' }, { 'x-dev-role': 'owner' }] as const) {
    await assert.rejects(async () => bind(request(h)), { status: 401 });
  }
});

test('AMR verification forwards only session credentials and denies missing, expired or unverified memberships', async t => {
  let data: unknown = { user: { id: 'u' }, session: { userId: 'u' }, memberships: [
    { workspaceId: 'w', memberId: 'm', role: 'editor' }, { workspaceId: 'other', role: 'viewer' },
  ] };
  const server = createServer((req, res) => {
    assert.equal(req.url, '/verify');
    assert.equal(req.headers.cookie, 'session=ok');
    assert.equal(req.headers.authorization, 'Bearer browser');
    assert.equal(req.headers['x-od-workspace-role'], undefined);
    res.end(JSON.stringify(data));
  });
  const bind = createRuntimeAuthorizer({ AMR_API_INTERNAL_URL: await listen(t, server), AMR_AUTH_VERIFY_PATH: '/verify' });
  const req = request({ cookie: 'session=ok', authorization: 'Bearer browser', 'x-od-workspace-role': 'owner' });
  const authorize = await bind(req);
  assert.equal((await authorize(read)).context.workspaceMemberId, 'm');
  await authorize({ ...ws, operation: 'project.create' });
  await assert.rejects(authorize({ ...ws, operation: 'project.fork', targetWorkspaceId: 'other' }), { status: 403 });
  await assert.rejects(authorize({ ...read, workspaceId: 'unknown' }), { status: 403 });
  await assert.rejects(authorize({ ...ws, operation: 'project.read', project: { ...project, visibility: 'private' } }), { status: 403 });
  data = { user: { id: 'u' } };
  await assert.rejects((await bind(req))(read), { status: 403 });
  data = { user: { id: 'u' }, session: { id: 'w', role: 'owner' } };
  await assert.rejects((await bind(req))(read), { status: 403 });
  data = { user: { id: 'u' }, memberships: [{ workspaceId: 'w', role: 'owner', status: 'revoked' }] };
  await assert.rejects((await bind(req))(read), { status: 403 });
  data = { user: { id: 'u' }, session: { expiresAt: '2020-01-01' } };
  await assert.rejects(async () => bind(req), { status: 401 });
  data = null;
  await assert.rejects(async () => bind(req), { status: 401 });
  server.close();
  await once(server, 'close');
  await assert.rejects(async () => bind(req), { status: 401 });
});

test('runtime mounts design routes only with DB and Shelf, including dev denial paths and Shelf fallback token', async t => {
  for (const env of [{}, { DATABASE_URL: configured.DATABASE_URL }, { SHELF_BASE_URL: configured.SHELF_INTERNAL_URL }]) {
    const runtime = createRuntimeFromEnv(env);
    assert.equal(runtime.design, undefined);
    await runtime.close();
  }
  const shelf = await listen(t, createServer((req, res) => {
    assert.equal(req.headers.authorization, 'Bearer shelf');
    res.end();
  }));
  const runtime = createRuntimeFromEnv({ ...dev, ...configured, SHELF_INTERNAL_URL: shelf, APP_SHELF_SERVICE_TOKEN: 'shelf' });
  t.after(runtime.close);
  assert(await runtime.design!.shelf.headBlob({ sha256: 'a'.repeat(64) }));
  const base = await listen(t, createApp(undefined, createProbes({}), runtime.design));
  assert(runtime.design!.tokenStore);
  assert.equal(runtime.design!.requireUploadToken, false);
  const url = base + '/api/design/templates';
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await fetch(url, { headers: { 'x-dev-auth': 'deny' } })).status, 403);
  assert.equal((await fetch(url, { headers: { 'x-dev-unauthenticated': '1' } })).status, 401);
});

test('dev browser bootstrap requires explicit identity and workspace authorization', async t => {
  const runtime = createRuntimeFromEnv({ ...dev, ...configured });
  t.after(runtime.close);
  const headers = { 'x-dev-user-id': 'u', 'x-dev-workspace-id': 'w', 'x-dev-role': 'viewer' };
  const base = await listen(t, createApp(undefined, createProbes({}), runtime.design));
  const session = base + '/auth/session';
  const context = base + '/api/workspace/context';
  for (const url of [session, context]) {
    assert.equal((await fetch(url)).status, 404);
    assert.equal((await fetch(url, { headers: { 'x-dev-user-id': 'u' } })).status, 404);
    assert.equal((await fetch(url, { headers: { 'x-dev-workspace-id': 'w' } })).status, 404);
    assert.equal((await fetch(url, { headers: { ...headers, 'x-dev-auth': 'deny' } })).status, 403);
  }
  assert.deepEqual(await (await fetch(session, { headers })).json(), { authenticated: true, mode: 'dev' });
  assert.deepEqual(await (await fetch(context, { headers })).json(), { context: ws });
});

test('OIDC runtime ignores dev browser headers even when the process enables dev auth', async t => {
  const runtime = createRuntimeFromEnv(configured);
  t.after(runtime.close);
  const base = await listen(t, createApp(undefined, createProbes({}), runtime.design));
  const headers = { 'x-dev-user-id': 'u', 'x-dev-workspace-id': 'w' };
  const original = process.env;
  try {
    process.env = { ...original, ...dev };
    for (const path of ['/auth/session', '/api/workspace/context']) {
      assert.equal((await fetch(base + path, { headers })).status, 404);
    }
  } finally {
    process.env = original;
  }
});

test('PG runtime uses one client per transaction and releases after commit or rollback', async () => {
  const events: string[] = [];
  const db = createPgDesignDatabase({ connect: async () => ({
    query: async (sql: string) => events.push(sql), release: () => events.push('release'),
  }) } as unknown as Pool);
  await db.withTransaction(tx => tx.query('SELECT 1'));
  await assert.rejects(db.withTransaction(async () => { throw new Error('fail'); }), /fail/);
  assert.deepEqual(events, ['BEGIN', 'SELECT 1', 'COMMIT', 'release', 'BEGIN', 'ROLLBACK', 'release']);
});

test('archive signs a scoped staging key and verifies size and digest before importing into Shelf', async t => {
  let body = 'bad';
  let path = '';
  const endpoint = await listen(t, createServer((req, res) => {
    assert.equal(req.url, path);
    assert(req.headers.authorization);
    res.writeHead(200, { 'Content-Length': body.length }).end(body);
  }));
  const runtime = createRuntimeFromEnv({ ...dev, ...configured, S3_ENDPOINT: endpoint, S3_PUBLIC_ENDPOINT: 'https://s3.example',
    S3_ACCESS_KEY_ID: 'access', S3_SECRET_ACCESS_KEY: 'secret' });
  t.after(runtime.close);
  const shelf = createMemoryShelf();
  const deps: ArchiveDependencies = { shelf, authorize: await runtime.design!.bindAuthorize(request()), storage: runtime.design!.archiveStorage!,
    db: { ...runtime.design!.db, async query() { return { rows: [], rowCount: 0 }; },
      async withTransaction(fn) { return fn({ async query() { return { rows: [], rowCount: 1 }; } }); } } };
  const sha256 = createHash('sha256').update('hello').digest('hex');
  const input = { ...ws, title: 'Hello', sourceProjectId: 'desktop', files: [{ path: 'index.html', sizeBytes: 5, blobSha256: sha256 }] };
  const negotiated = await negotiateArchiveImport(deps, input);
  assert('uploadUrls' in negotiated && negotiated.uploadUrls);
  const url = new URL(negotiated.uploadUrls[sha256]!);
  assert.equal(url.host, 's3.example');
  path = url.pathname;
  assert.match(path, /^\/opendesign\/archives\/[a-f\d]{64}\/[a-f\d]{64}$/);
  await assert.rejects(finalizeArchiveImport(deps, input), /size mismatch/);
  body = 'bogus';
  await assert.rejects(finalizeArchiveImport(deps, input), /SHA-256 mismatch/);
  assert.equal(await shelf.headBlob({ sha256 }), false);
  body = 'hello';
  assert.equal((await finalizeArchiveImport(deps, input)).status, 'imported');
  assert.equal(await shelf.headBlob({ sha256 }), true);
});

function identity(overrides: Partial<NonNullable<Identity['workspace']>> = {}): Identity {
  return {
    authUserId: 'subject', appUserId: 'user', email: '', name: null, image: null, workspaces: [],
    workspace: {
      workspaceId: 'w', workspaceMemberId: 'm', workspaceName: 'Team', workspaceType: 'team',
      role: 'member', effectiveWriteAccess: 'writable', lifecycleState: 'active', ...overrides,
    },
  };
}

const edit = { ...ws, operation: 'project.write', project: { ...project, projectId: 'p', ownerMemberId: 'm' } } as const;

function records(ownerMemberId: string, visibility = 'private'): Queryable {
  return {
    async query<R extends QueryResultRow>(sql: string, args?: readonly unknown[]) {
      assert.match(sql, /FROM design_projects WHERE workspace_id = \$1 AND project_id = \$2 AND deleted_at IS NULL/);
      assert.deepEqual(args, ['w', 'p']);
      return { rows: [{ ownerMemberId, visibility, mode: 'editable' } as unknown as R], rowCount: 1 };
    },
  };
}

test('OIDC resolves each operation once and checks the project owner again on the lock connection', async () => {
  let calls = 0;
  let active = true;
  const authorize = await createRuntimeAuthorizer({}, records('m'))(request(), async id => {
    assert.equal(id, 'w');
    calls++;
    if (!active) throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
    return identity();
  });
  await authorize(edit);
  assert.equal(calls, 1);
  await assert.rejects(authorize({ ...edit, db: records('different') }), { code: 'PROJECT_NOT_FOUND' });
  await assert.rejects(authorize({ ...edit, db: records('different', 'team') }), { code: 'FORBIDDEN' });
  await assert.rejects(authorize({ ...edit, expectedMemberId: 'former' }), { code: 'WORKSPACE_FORBIDDEN' });
  active = false;
  await assert.rejects(authorize({ ...edit, db: records('m') }), { code: 'WORKSPACE_FORBIDDEN', status: 403 });
  assert.equal(calls, 5);
});

test('OIDC respects AMR grace, freeze, unknown write access and deleted memberships', async () => {
  const bind = createRuntimeAuthorizer({}, records('m'));
  const grace = await bind(request(), async () => identity({ lifecycleState: 'billing_past_due' }));
  await grace(edit);
  const frozen = await bind(request(), async () => identity({ lifecycleState: 'locked' }));
  await frozen({ ...edit, operation: 'project.export' });
  await assert.rejects(frozen(edit), { code: 'FORBIDDEN' });
  const unknown = await bind(request(), async () => identity({ effectiveWriteAccess: 'unknown' }));
  await unknown(read);
  await assert.rejects(unknown(edit), { code: 'AUTH_UNAVAILABLE', status: 503 });
  for (const lifecycleState of ['deleting', 'deleted'] as const) {
    const authorize = await bind(request(), async () => identity({ lifecycleState }));
    await assert.rejects(authorize(read), { code: 'WORKSPACE_FORBIDDEN' });
  }
});

test('OIDC checks each fork destination using the same account', async () => {
  const calls: string[] = [];
  let dest = identity({ workspaceId: 'd', workspaceMemberId: 'dest', workspaceType: 'personal' });
  const authorize = await createRuntimeAuthorizer({}, records('m'))(request(), async id => {
    calls.push(id);
    if (id === 'missing') throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
    return id === 'w' ? identity() : dest;
  });
  const fork = { ...edit, operation: 'project.fork', targetWorkspaceId: 'd' } as const;
  assert.equal((await authorize(fork)).targetContext?.workspaceMemberId, 'dest');
  assert.deepEqual(calls, ['w', 'd']);
  await assert.rejects(authorize({ ...fork, targetWorkspaceId: 'missing' }), { status: 403 });
  dest = identity({ workspaceId: 'd', lifecycleState: 'locked' });
  await assert.rejects(authorize(fork), { code: 'FORBIDDEN' });
  dest = { ...identity({ workspaceId: 'd' }), appUserId: 'different' };
  await assert.rejects(authorize(fork), { code: 'WORKSPACE_FORBIDDEN' });
});

test('OIDC emergency share stop uses the stored owner and team role while frozen', async () => {
  const stop = { ...edit, operation: 'share.stop' } as const;
  const bind = createRuntimeAuthorizer({}, records('different'));
  const member = await bind(request(), async () => identity({ lifecycleState: 'locked' }));
  await assert.rejects(member(stop), { code: 'FORBIDDEN' });
  await member({ ...stop, db: records('m') });
  const admin = await bind(request(), async () => identity({ role: 'admin', lifecycleState: 'locked' }));
  await admin(stop);
  await assert.rejects(admin(edit), { code: 'FORBIDDEN' });
  const unknown = await bind(request(), async () => identity({ role: 'owner', effectiveWriteAccess: 'unknown' }));
  await assert.rejects(unknown(stop), { code: 'FORBIDDEN' });
});

test('OIDC metered start preflights the selected membership without a second identity lookup', async t => {
  let calls = 0;
  const origin = await listen(t, createServer((req, res) => {
    calls++;
    assert.equal(req.url, '/api/internal/billing/summary/user?workspaceId=w');
    assert.equal(req.headers['x-vela-workspace-id'], 'w');
    assert.equal(req.headers['x-workspace-member-id'], 'm');
    assert.equal(req.headers['x-opendesign-user-id'], 'subject');
    assert.equal(req.headers.cookie, undefined);
    if (calls > 1) res.writeHead(402);
    res.end(JSON.stringify({ workspaceId: 'w', appUserId: 'user', balanceUsd: '0' }));
  }));
  let lookups = 0;
  const bind = createRuntimeAuthorizer({ AMR_API_INTERNAL_URL: origin, OPENDESIGN_INTERNAL_API_TOKEN: 'internal' }, records('m'));
  const authorize = await bind(request(), async () => { lookups++; return identity(); });
  const start = { ...edit, operation: 'pilot.start', requestId: 'turn' } as const;
  assert.deepEqual((await authorize(start)).billingScope,
    { workspaceId: 'w', appUserId: 'user', workspaceMemberId: 'm', requestId: 'turn' });
  assert.equal(lookups, 1);
  await assert.rejects(authorize(start), { code: 'QUOTA_EXCEEDED', status: 402 });
  assert.equal(calls, 2);
});

test('OIDC does not use a supplied owner or default identity when authority is missing', async () => {
  const bind = createRuntimeAuthorizer({});
  const noStore = await bind(request(), async () => identity());
  await assert.rejects(noStore(edit), { code: 'SERVICE_UNAVAILABLE' });
  const wrongSpace = await bind(request(), async () => identity({ workspaceId: 'personal' }));
  await assert.rejects(wrongSpace(read), { code: 'WORKSPACE_FORBIDDEN' });
  const expired = await bind(request(), async () => { throw new AuthError(401, 'UNAUTHORIZED'); });
  await assert.rejects(expired(read), { code: 'UNAUTHORIZED' });
  const unavailable = await bind(request(), async () => { throw new AuthError(502, 'AMR_UNAVAILABLE'); });
  await assert.rejects(unavailable(read), { code: 'AUTH_UNAVAILABLE' });
});

test('archive issuance requires authenticated project creation and bounds the ticket lifetime', async t => {
  const runtime = createRuntimeFromEnv({ ...dev, ...configured });
  t.after(runtime.close);
  const base = await listen(t, createApp(undefined, createProbes({}), {
    ...runtime.design!, tokenStore: createMemoryUploadTokenStore(),
  }));
  const url = base + '/api/workspaces/w/archives/tokens';
  const issue = (headers: Record<string, string>, body = '') => fetch(url, { method: 'POST', headers, body });
  assert.equal((await issue({ 'x-dev-unauthenticated': '1' })).status, 401);
  assert.equal((await issue({ 'x-dev-role': 'viewer' })).status, 403);
  assert.equal((await issue({}, '{"ttlSeconds":"60"}')).status, 400);
  for (const [role, body, ttl] of [
    ['owner', '', 900], ['editor', '{"ttlSeconds":1}', 60], ['editor', '{"ttlSeconds":8000}', 3600],
  ] as const) {
    const before = Date.now();
    const response = await issue({ 'x-dev-role': role }, body);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const ticket = await response.json();
    assert.match(ticket.uploadToken, /^[\w-]{43}$/);
    assert.equal(ticket.ttlSeconds, ttl);
    const issuedAt = Date.parse(ticket.expiresAt) - ttl * 1000;
    assert(issuedAt >= before && issuedAt <= Date.now());
  }
});

test('the external MCP origin stays pinned to the exact cloud HTTPS host', () => {
  const url = new URL(deploymentOrigin('cloud'));
  assert.equal(url.protocol, 'https:');
  assert.equal(url.host, 'open-design-cloud.powerformer.net');
  assert.equal(url.origin, deploymentOrigin('cloud'));
});
