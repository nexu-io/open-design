import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import test, { type TestContext } from 'node:test';
import type { Pool } from 'pg';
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
    'https://open-design-cloud.powerformer.net', 'bad']) {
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
  const original = process.env;
  try {
    process.env = { ...original, ...dev, ALLOW_INSECURE_DEV_AUTH: 'false' };
    assert.equal((await fetch(session, { headers })).status, 404);
    process.env.ALLOW_INSECURE_DEV_AUTH = 'true';
    assert.equal((await fetch(session)).status, 404);
    assert.deepEqual(await (await fetch(session, { headers })).json(), { authenticated: true, mode: 'dev' });
    const context = base + '/api/workspace/context';
    assert.deepEqual(await (await fetch(context, { headers })).json(), { context: ws });
    assert.equal((await fetch(context, { headers: { ...headers, 'x-dev-auth': 'deny' } })).status, 403);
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
