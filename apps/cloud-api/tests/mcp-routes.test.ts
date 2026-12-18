import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { get } from 'node:http';
import { test, type TestContext } from 'node:test';
import { Client, Pool } from 'pg';
import { createApp, type DesignRuntime } from '../src/app.js';
import { randomToken } from '../src/auth/common.js';
import { createDesignIntegration } from '../src/auth/integration.js';
import { authRoutes } from '../src/auth/routes.js';
import { CloudError } from '../src/contracts/errors.js';
import { ExternalMcpError } from '../src/contracts/external-mcp.js';
import { migrate } from '../src/db/migrate.js';
import { createPgDatabase, type TransactionalDb } from '../src/db/types.js';
import { createRuntimeAuthorizer } from '../src/runtime.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const origin = 'https://design.test';
const project = '/api/design/projects/p';
const path = project + '/mcp-tokens';
const read = { scopes: ['project.read'] };
const write = { scopes: ['project.read', 'project.write'] };
const unexpected = async () => assert.fail('Unexpected database access');

async function fixture(t: TestContext, db: TransactionalDb = { query: unexpected, withTransaction: unexpected }, withAuth = true) {
  const env = {
    NODE_ENV: 'test', AUTH_MODE: 'oidc', DESIGN_EXTERNAL_MCP_ENABLED: 'true', APP_PUBLIC_ORIGIN: origin,
    OIDC_ISSUER: 'https://issuer.test', OIDC_CLIENT_ID: 'design', OIDC_CLIENT_SECRET: randomToken(),
    OIDC_CALLBACK_URL: origin + '/auth/callback', AMR_API_INTERNAL_URL: 'https://amr.test',
    OPENDESIGN_INTERNAL_API_TOKEN: randomToken(),
  };
  const session = randomToken();
  const current = { appUserId: 'actor', authUserId: 'user', active: true, status: 'active', workspaces: [],
    workspace: { workspaceId: 'team', workspaceMemberId: 'member', workspaceType: 'team', workspaceName: 'Team',
      lifecycleState: 'active', effectiveWriteAccess: 'writable', role: 'member' } };
  const client = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    assert.equal(url.origin, 'https://amr.test');
    assert.equal(url.searchParams.get('workspaceId'), 'team');
    return Response.json(current);
  });
  const auth = authRoutes(env, {
    async read(cookie) {
      return cookie === session ? {
        id: 'session', credentialRevision: '1', appUserId: current.appUserId, authUserId: current.authUserId,
        activeWorkspaceId: 'personal', email: '', name: null, avatarUrl: null,
      } : null;
    },
    create: unexpected, revoke: unexpected, select: unexpected, async close() {},
  });
  const integration = createDesignIntegration(env, db);
  const service = integration.mcpCredentials!;
  const runtime: DesignRuntime = {
    db, integration, shelf: createMemoryShelf(), appPublicOrigin: origin, bindAuthorize: createRuntimeAuthorizer(env, db),
    mcp: { credentials: service, bindTool: integration.bindTool, handlers: {},
      allowsProject: (workspace: string, id: string) => workspace === 'team' && ['p', 'q'].includes(id) },
  };
  const server = createApp('https://preview.test', { postgres: undefined, redis: undefined, storage: undefined }, runtime, withAuth ? auth : undefined);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert(address && typeof address !== 'string');
  const port = address.port;
  async function request(route = path, method = 'GET', body?: unknown, extra: Record<string, string> = {}) {
    const headers = new Headers({ cookie: 'od_session=' + session, 'content-type': 'application/json',
      'x-od-workspace-id': 'team', 'x-od-workspace-member-id': 'member', ...(method !== 'GET' && { origin }), ...extra });
    for (const [key, value] of Object.entries(extra)) if (!value) headers.delete(key);
    const result = await client('http://127.0.0.1:' + port + route, {
      method, headers, ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    assert.equal(result.headers.get('cache-control'), 'no-store');
    return result;
  }
  return { current, request, runtime, service, port };
}

test('management fails closed before any credential operation without admission or the endpoint', async t => {
  const { request, runtime, service } = await fixture(t);
  const create = t.mock.method(service, 'create');
  assert.equal((await request(path.replace('/p/', '/other/'), 'POST', read)).status, 404);
  delete runtime.mcp!.allowsProject;
  assert.equal((await request(path, 'POST', read)).status, 404);
  delete runtime.mcp;
  assert.equal((await request(path, 'POST', read)).status, 404);
  assert.equal(create.mock.callCount(), 0);
});

test('management rejects preview, internal authentication and missing dependencies', async t => {
  const { request, port, runtime } = await fixture(t);
  const preview = await new Promise<number | undefined>((resolve, reject) => {
    get({ hostname: '127.0.0.1', port, path, headers: { host: 'preview.test' } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(preview, 403);
  assert.equal((await request(path, 'GET', undefined, { 'x-internal-api-token': randomToken() })).status, 401);
  delete runtime.integration!.mcpCredentials;
  assert.equal((await request()).status, 404);
});

test('management stays unavailable without browser authentication', async t => {
  const noAuth = await fixture(t, undefined, false);
  assert.equal((await noAuth.request()).status, 404);
});

test('authentication precedes admission even for conflicting selectors and invalid input', async t => {
  const { request, runtime } = await fixture(t);
  const allows = t.mock.fn(runtime.mcp!.allowsProject!);
  runtime.mcp!.allowsProject = allows;
  for (const route of [path, path.replace('/p/', '/other/')]) {
    for (const extra of [{ cookie: '' }, { cookie: 'od_session=' + randomToken(), origin: 'https://evil.test' },
      { authorization: 'Bearer ' + randomToken() }]) {
      assert.equal((await request(route + '?workspaceId=other', 'POST', {}, extra)).status, 401);
    }
  }
  assert.equal(allows.mock.callCount(), 0);
});

test('non-admitted projects return 404 before workspace selection and body parsing', async t => {
  const { request } = await fixture(t);
  const other = path.replace('/p/', '/other/');
  assert.equal((await request(other, 'GET', undefined, { 'x-od-workspace-id': '' })).status, 404);
  assert.equal((await request(other + '?workspaceId=other')).status, 404);
  assert.equal((await request(other, 'POST', { extra: 'x'.repeat(9000) })).status, 404);
});

test('management rejects PAT even with a cookie, stale selectors, foreign origins and invalid bodies', async t => {
  const { request, current } = await fixture(t);
  const check = async (status: number, response: Promise<Response>) => {
    const result = await response;
    assert.equal(result.status, status);
    const { error } = await result.json();
    assert.deepEqual(Object.keys(error).sort(), ['code', 'message', 'retryable']);
    assert.equal(error.retryable, false);
  };
  await check(401, request(path, 'GET', undefined, { authorization: 'Bearer ' + randomToken() }));
  await check(401, request(path, 'POST', read, { cookie: '' }));
  await check(401, request(path, 'POST', read, { authorization: 'Bearer ' + randomToken() }));
  await check(401, request(path + '/id', 'DELETE', undefined, { authorization: 'Bearer ' + randomToken() }));
  await check(403, request(path, 'GET', undefined, { referer: 'https://evil.test/projects/p' }));
  await check(403, request(path, 'GET', undefined, { origin: 'https://evil.test' }));
  await check(403, request(path, 'POST', read, { origin: '' }));
  await check(403, request(path + '/id', 'DELETE', undefined, { origin: 'https://evil.test' }));
  await check(403, request(path + '?workspaceId=other'));
  await check(403, request(path + '?workspaceMemberId=peer'));
  await check(403, request(path, 'POST', read, { 'x-workspace-id': 'other' }));
  await check(403, request(path, 'POST', { ...read, workspaceId: 'other' }));
  await check(400, request(path, 'POST', read, { 'content-type': 'text/plain' }));
  await check(400, request(path + '/%2F', 'DELETE'));
  await check(400, request(path + '/id', 'DELETE', read));
  await check(400, request(path + '?projectId=q'));
  for (const body of [null, [], { ...read, projectId: 'q' }, { ...read, workspaceId: 'team' },
    { scopes: ['project.write'] }, { scopes: [...write.scopes, 'admin'] }]) {
    await check(400, request(path, 'POST', body));
  }
  await check(413, request(path, 'POST', { extra: 'x'.repeat(9000) }));
  current.workspace.workspaceMemberId = 'replacement';
  await check(403, request());
});

test('only safe failure fields cross the management boundary', async t => {
  const { service, request } = await fixture(t);
  for (const [cause, status, code, retryable] of [
    [new Error('private'), 503, 'SERVICE_UNAVAILABLE', false],
    [new CloudError('CONFLICT', 'private'), 409, 'RECONCILIATION_REQUIRED', false],
    [new CloudError('PROJECT_BUSY', 'private', { details: { retryAfterMs: 25, body: 'private' } }), 423, 'PROJECT_BUSY', true],
    [new ExternalMcpError({ error: { code: 'INSUFFICIENT_SCOPE', message: 'private', retryable: true } }),
      403, 'INSUFFICIENT_SCOPE', false],
  ] as const) {
    service.list = async () => { throw cause; };
    const response = await request();
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: { code, message: code.replaceAll('_', ' ').toLowerCase(),
      retryable, ...(retryable && { retryAfterMs: 25 }) } });
  }
});

test('owner manages real one-hour tokens, including repeated revocation while locked', {
  skip: !process.env.TEST_DATABASE_URL,
}, async t => {
  const schema = 'test_' + randomUUID().replaceAll('-', '');
  const url = new URL(process.env.TEST_DATABASE_URL!);
  const admin = new Client({ connectionString: url.href });
  await admin.connect();
  url.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: url.href });
  t.after(async () => {
    await pool.end();
    await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
    await admin.end();
  });
  await admin.query('CREATE SCHEMA ' + schema);
  await admin.query('SET search_path TO ' + schema);
  await migrate(admin);
  await pool.query(`INSERT INTO design_projects (project_id, workspace_id, owner_member_id, owner_app_user_id,
    visibility, title, shelf_project_id, shelf_scope_path, head_revision, current_version_id)
    SELECT id,'team','member','actor','team','Title',id,'',1,id FROM unnest(ARRAY['p','q','other']) id;
    INSERT INTO design_project_versions (version_id, project_id, shelf_revision, source, created_by_app_user_id, created_by_member_id)
    SELECT project_id, project_id, 1, 'init', 'actor', 'member' FROM design_projects`);
  const { request, current, runtime } = await fixture(t, createPgDatabase(pool));
  const header = 'x-od-mcp-enabled';
  assert.equal((await request(project)).headers.get(header), '1');
  assert.equal((await request('/api/design/projects/other')).headers.get(header), null);
  current.workspace.workspaceMemberId = 'peer';
  const shared = await request(project, 'GET', undefined, { 'x-od-workspace-member-id': 'peer' });
  assert.equal(shared.status, 200);
  assert.equal((await shared.json()).isOwner, false);
  assert.equal(shared.headers.get(header), null);
  current.workspace.workspaceMemberId = 'member';
  const created = await request(path, 'POST', write);
  assert.equal(created.status, 201);
  const { token, bearer } = await created.json();
  assert.ok(/^od_mcp_[\w-]{43}$/.test(bearer));
  assert.equal(Date.parse(token.expiresAt) - Date.parse(token.createdAt), 3600_000);
  assert.deepEqual(Object.keys(token).sort(), ['createdAt', 'credentialId', 'expiresAt', 'projectId', 'revokedAt', 'scopes', 'workspaceId']);
  assert.deepEqual(await (await request()).json(), { tokens: [token] });
  const item = path + '/' + token.credentialId;
  assert.equal((await request(item.replace('/p/', '/q/'), 'DELETE')).status, 404);
  current.appUserId = 'another';
  assert.equal((await request()).status, 404);
  assert.equal((await request(item, 'DELETE')).status, 404);
  current.appUserId = 'actor';
  current.workspace.lifecycleState = 'billing_past_due';
  current.workspace.effectiveWriteAccess = 'read_only';
  assert.equal((await request(path, 'POST', write)).status, 403);
  current.workspace.effectiveWriteAccess = 'writable';
  current.workspace.lifecycleState = 'active';
  await pool.query("UPDATE design_projects SET project_mode = 'archived' WHERE project_id = 'p'");
  assert.equal((await request(path, 'POST', write)).status, 403);
  await pool.query("UPDATE design_projects SET project_mode = 'editable' WHERE project_id = 'p'");
  current.workspace.lifecycleState = 'locked';
  assert.equal((await request(path, 'POST', write)).status, 403);
  assert.equal((await request(path, 'POST', read)).status, 201);
  const first = await (await request(item, 'DELETE')).json();
  assert.ok(first.token.revokedAt);
  assert.deepEqual(first.token, { ...token, revokedAt: first.token.revokedAt });
  assert.deepEqual(await (await request(item, 'DELETE')).json(), first);
  assert.equal((await pool.query('SELECT count(*) FROM design_project_versions')).rows[0].count, '3');
  delete runtime.mcp;
  assert.equal((await request(project)).headers.get(header), null);
});
