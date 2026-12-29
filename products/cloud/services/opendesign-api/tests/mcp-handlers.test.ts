import { hashMigrations } from './helpers/migrations.js';
import { deploymentOrigin } from '../src/origins.js';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { BlockList } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Client, Pool } from 'pg';
import { createApp } from '../src/app.js';
import { randomToken } from '../src/auth/common.js';
import type { Identity } from '../src/auth/identity.js';
import { listMigrationFiles, migrate } from '../src/db/migrate.js';
import type { Queryable } from '../src/db/types.js';
import { createRuntimeFromEnv } from '../src/runtime.js';
import { saveSnapshot } from '../src/write/index.js';

const env = {
  NODE_ENV: 'test', OIDC_ISSUER: 'https://issuer.test', OIDC_CLIENT_ID: 'design', OIDC_CLIENT_SECRET: randomToken(),
  OIDC_CALLBACK_URL: new URL('/auth/callback', deploymentOrigin('cloud')).href,
  AUTH_MODE: 'oidc', APP_PUBLIC_ORIGIN: deploymentOrigin('cloud'),
  DESIGN_EXTERNAL_MCP_ENABLED: 'true', DESIGN_EXTERNAL_MCP_PROJECT_IDS: 'p, q',
  DATABASE_URL: 'postgres://localhost/unused', SHELF_BASE_URL: 'https://shelf.test', SHELF_SERVICE_TOKEN: randomToken(),
  AMR_API_INTERNAL_URL: 'https://amr.test', OPENDESIGN_INTERNAL_API_TOKEN: randomToken(),
};
const pg = { skip: !process.env.TEST_DATABASE_URL, timeout: 15000 };
const workspace = { workspaceId: 'team', workspaceName: 'Team', workspaceType: 'team', role: 'member',
  lifecycleState: 'active', workspaceMemberId: 'member', effectiveWriteAccess: 'writable' } as const;
const identity: Identity = { authUserId: 'sub', appUserId: 'user', email: '', name: null, image: null,
  workspaces: [], workspace };
const initial = '\uFEFF一😀\r\n';
const entry = (path: string, data: Uint8Array) => ({
  path, sizeBytes: data.length, blobSha256: createHash('sha256').update(data).digest('hex'),
});
const write = (path = 'index.html') => ({ path, requestId: randomUUID(), expectedRevision: '1', content: '二😀\r\n' });

test('10-01 explicit OIDC Test runtime provides exactly three tools and the management admission predicate', async t => {
  for (const override of [{}, { DESIGN_EXTERNAL_MCP_TRUSTED_PROXY_CIDRS: '10.1.2.0/24, 2001:db8::/64' }]) {
    const runtime = createRuntimeFromEnv({ ...env, ...override });
    t.after(runtime.close);
    const endpoint = runtime.design?.mcp;
    assert.ok(endpoint);
    assert.deepEqual(Object.keys(endpoint.handlers).sort(), ['design_get_state', 'design_read_entry', 'design_write_entry']);
    assert.deepEqual(endpoint.trustedProxyCidrs ?? [], override.DESIGN_EXTERNAL_MCP_TRUSTED_PROXY_CIDRS
      ? ['10.1.2.0/24', '2001:db8::/64'] : []);
    assert.ok('allowsProject' in endpoint && typeof endpoint.allowsProject === 'function');
    assert.equal(endpoint.allowsProject('team', 'q'), true);
    assert.equal(endpoint.allowsProject('team', 'other'), false);
    assert.equal(endpoint.allowsProject('', 'p'), false);
  }
});

test('10-01 default off ignores malformed settings and missing dependencies never expose tools', async t => {
  const errors = t.mock.method(console, 'error', () => {});
  for (const flag of ['', 'false', '1', 'TRUE']) {
    const runtime = createRuntimeFromEnv({ ...env, DESIGN_EXTERNAL_MCP_ENABLED: flag,
      DESIGN_EXTERNAL_MCP_PROJECT_IDS: '', DESIGN_EXTERNAL_MCP_TRUSTED_PROXY_CIDRS: 'bad' });
    t.after(runtime.close);
    assert.equal(runtime.design?.mcp, undefined);
  }
  assert.equal(errors.mock.callCount(), 0);
  for (const override of [{ AUTH_MODE: '' }, { OIDC_CLIENT_SECRET: '' }, { OIDC_ISSUER: 'invalid' },
    { NODE_ENV: 'production' }, { APP_PUBLIC_ORIGIN: env.APP_PUBLIC_ORIGIN + '/' },
    { APP_PUBLIC_ORIGIN: 'https://open-design.ai' }, { OPENDESIGN_INTERNAL_API_TOKEN: '' },
    { DATABASE_URL: '' }, { SHELF_BASE_URL: '' }, { SHELF_BASE_URL: 'bad' }]) {
    const runtime = createRuntimeFromEnv({ ...env, ...override });
    t.after(runtime.close);
    assert.equal(runtime.design?.mcp, undefined);
  }
});

test('10-01 invalid admission, limits and proxy CIDRs disable only MCP with one redacted diagnostic', async t => {
  const messages: string[] = [];
  t.mock.method(console, 'error', (...args: unknown[]) => messages.push(args.join(' ')));
  for (const [key, values] of Object.entries({
    DESIGN_EXTERNAL_MCP_PROJECT_IDS: ['', ' ', 'p,,q', '*', '../p'],
    DESIGN_EXTERNAL_MCP_MAX_CONCURRENT_WRITES: ['0', '-1', '1.5', '1e3', '5', '9007199254740992'],
    DESIGN_EXTERNAL_MCP_TRUSTED_PROXY_CIDRS: ['private', '192.0.2.0/33', '::/0', '::1/129',
      '::/1,8000::/1', '::/2,4000::/2,8000::/2,c000::/2',
      '::1%lo/128', '192.0.2.0/24,', '::ffff:0.0.0.0/96', '0.0.0.0/1,128.0.0.0/1'],
  })) {
    for (const value of values) {
      const runtime = createRuntimeFromEnv({ ...env, [key]: value });
      t.after(runtime.close);
      assert.ok(runtime.design);
      assert.equal(runtime.design.mcp, undefined);
      assert.equal(messages.length, 1);
      assert.equal(messages.pop(), 'External MCP disabled: missing or invalid ' + key);
    }
  }
});

test('10-01 IPv6 catch-all rejection does not depend on IPv4-mapped matching', t => {
  // Node also matches IPv4 probes against ::/1. Exercise the IPv6 check independently.
  const check = BlockList.prototype.check;
  t.mock.method(BlockList.prototype, 'check', function (this: BlockList, ip: string, family?: 'ipv4' | 'ipv6') {
    return family === 'ipv6' && check.call(this, ip, family);
  });
  t.mock.method(console, 'error', () => {});
  const runtime = createRuntimeFromEnv({ ...env, DESIGN_EXTERNAL_MCP_TRUSTED_PROXY_CIDRS: '::/1,8000::/1' });
  t.after(runtime.close);
  assert.equal(runtime.design?.mcp, undefined);
});

async function fixture(t: TestContext, options: { limit?: number; single?: boolean; projects?: string; migrations?: string } = {}) {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  const schema = 'f_' + randomUUID().replaceAll('-', '');
  const client = new Client({ connectionString: url.href });
  await client.connect();
  await client.query('CREATE SCHEMA ' + schema);
  t.after(async () => {
    await client.query('DROP SCHEMA ' + schema + ' CASCADE');
    await client.end();
  });
  await client.query('SET search_path TO ' + schema);
  await migrate(client, options.migrations);
  await migrate(client, options.migrations);
  url.searchParams.set('options', '-c search_path=' + schema);
  let peak = 0;
  if (options.single) {
    const connect = Pool.prototype.connect;
    t.mock.method(Pool.prototype, 'connect', function (this: Pool, ...args: unknown[]) {
      this.options.max = 1;
      this.options.connectionTimeoutMillis = 500;
      const result = Reflect.apply(connect, this, args);
      peak = Math.max(peak, this.totalCount);
      return result;
    });
  }
  const files = new Map<string, Buffer>();
  const posts: string[] = [];
  const calls = { amr: 0, denyAt: 0, reads: 0, other: 0 };
  const barriers = {
    async beforeCommit() {},
    async read(revision: string, data: Buffer) {
      return new Response(Uint8Array.from(data), { headers: { 'x-shelf-revision': revision, etag: '"test"' } });
    },
  };
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
    const url = new URL(input);
    if (url.origin === env.AMR_API_INTERNAL_URL && url.pathname === '/api/internal/identity/sub' &&
        init.method === 'GET' && url.searchParams.get('workspaceId') === 'team') {
      if (++calls.amr === calls.denyAt) return new Response(null, { status: 403 });
      return Response.json({ ...identity, status: 'active', active: true });
    }
    const [, projectId, route] = /^\/v1\/projects\/(s-[pqr])\/(commits|file|files)$/.exec(url.pathname) ?? [];
    if (url.origin !== env.SHELF_BASE_URL || !projectId) {
      calls.other++;
      throw new Error('Unexpected service');
    }
    const path = projectId === 's-q' ? 'dir/README.Markdown' : 'index.html';
    if (route === 'commits') {
      const { puts, baseRevision } = JSON.parse(String(init.body));
      assert.equal(init.method, 'POST');
      assert.equal(baseRevision, '1');
      assert.equal(puts.length, 1);
      assert.equal(puts[0].path, path);
      await barriers.beforeCommit();
      posts.push(projectId);
      files.set(projectId + ':2', Buffer.from(puts[0].dataBase64, 'base64'));
      return Response.json({ projectId, revision: '2' });
    }
    const revision = url.searchParams.get('revision');
    assert.ok(revision);
    const data = files.get(projectId + ':' + revision);
    assert.ok(data);
    if (route === 'files') return Response.json({ revision, files: [entry(path, data)] });
    assert.equal(url.searchParams.get('path'), path);
    calls.reads++;
    return barriers.read(revision, data);
  });
  const runtime = createRuntimeFromEnv({ ...env, DATABASE_URL: url.href,
    ...(options.projects && { DESIGN_EXTERNAL_MCP_PROJECT_IDS: options.projects }),
    ...(options.limit && { DESIGN_EXTERNAL_MCP_MAX_CONCURRENT_WRITES: String(options.limit) }) });
  t.after(runtime.close);
  const design = runtime.design!;
  assert.ok(design.mcp, 'missing Test MCP endpoint');
  const credentials = design.integration!.mcpCredentials!;
  const manager = { workspaceId: 'team', browser: async () => identity };
  async function issue(projectId: string, readonly = false) {
    return (await credentials.create(manager, { projectId,
      scopes: readonly ? ['project.read'] : ['project.read', 'project.write'] })).bearer;
  }
  for (const id of ['p', 'q', 'r']) {
    const path = id === 'q' ? 'dir/README.Markdown' : 'index.html';
    files.set('s-' + id + ':1', Buffer.from(initial));
    await client.query(`INSERT INTO design_projects (project_id, workspace_id, owner_member_id, owner_app_user_id,
      visibility, title, shelf_project_id, shelf_scope_path, head_revision, current_version_id, entry_path)
      VALUES ($1,'team','member','user','private','Test',$2,'',1,$3,$4)`, [id, 's-' + id, 'v-' + id, path]);
    await client.query(`INSERT INTO design_project_versions (version_id,project_id,shelf_revision,source,
      created_by_app_user_id,created_by_member_id,files_manifest) VALUES ($1,$2,1,'init','user','member',$3)`,
    ['v-' + id, id, JSON.stringify([entry(path, Buffer.from(initial))])]);
  }
  const pass = async () => {};
  const server = createApp('https://preview.test', { postgres: pass, redis: pass, storage: pass }, design);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { port } = address;
  let id = 0;
  async function rpc(bearer: string, name?: string, args: unknown = {}) {
    const req = request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', agent: false,
      headers: { host: new URL(env.APP_PUBLIC_ORIGIN).host, 'x-forwarded-proto': 'https',
        'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + bearer } });
    req.end(JSON.stringify({ jsonrpc: '2.0', id: ++id, method: name ? 'tools/call' : 'tools/list',
      params: name ? { name, arguments: args } : {} }));
    const [res] = await once(req, 'response');
    res.setEncoding('utf8');
    let body = '';
    for await (const chunk of res) body += chunk;
    const { result, error } = JSON.parse(body);
    if (res.statusCode !== 200) return { status: res.statusCode, error };
    assert.ok(result);
    if (result.isError) assert.ok(result.structuredContent.error);
    return name ? result.structuredContent : result.tools.map((tool: { name: string }) => tool.name);
  }
  return { databaseUrl: url.href, client, issue, rpc, posts, calls, barriers, files, design, peak: () => peak };
}

test('10-01 runtime keeps the credential service but refuses issuance without an endpoint', pg, async t => {
  const { databaseUrl, client } = await fixture(t);
  t.mock.method(console, 'error', () => {});
  const browser = t.mock.fn(async () => identity);
  const runtime = createRuntimeFromEnv({ ...env, DATABASE_URL: databaseUrl, DESIGN_EXTERNAL_MCP_PROJECT_IDS: '' });
  t.after(runtime.close);
  assert.equal(runtime.design?.mcp, undefined);
  const credentials = runtime.design?.integration?.mcpCredentials;
  assert.ok(credentials);
  await assert.rejects(credentials.create({ workspaceId: 'team', browser }, { projectId: 'p', scopes: ['project.read'] }),
    { code: 'FORBIDDEN', status: 403 });
  assert.equal(browser.mock.callCount(), 0);
  assert.equal((await client.query('SELECT 1 FROM design_mcp_credentials')).rowCount, 0);
});

test('10-01 runtime rejects issuance outside the allowlist before AMR or insertion', pg, async t => {
  const { client, issue, calls } = await fixture(t);
  await assert.rejects(issue('r'), { code: 'FORBIDDEN', status: 403 });
  assert.equal(calls.amr, 0);
  assert.equal((await client.query('SELECT 1 FROM design_mcp_credentials')).rowCount, 0);
});

test('10-01/03 real registry denies excluded projects and direct writes with read-only credentials', pg, async t => {
  const { databaseUrl, rpc, issue, posts } = await fixture(t);
  // A previously admitted project can still have an unexpired token after removal.
  const previous = createRuntimeFromEnv({ ...env, DATABASE_URL: databaseUrl, DESIGN_EXTERNAL_MCP_PROJECT_IDS: 'r' });
  t.after(previous.close);
  const { bearer: excluded } = await previous.design!.integration!.mcpCredentials!.create(
    { workspaceId: 'team', browser: async () => identity }, { projectId: 'r', scopes: ['project.read'] });
  assert.equal((await rpc(excluded)).status, 403);
  assert.equal((await rpc(excluded, 'design_read_entry')).status, 403);
  const reader = await issue('p', true);
  assert.deepEqual(await rpc(reader), ['design_get_state', 'design_read_entry']);
  assert.equal((await rpc(reader, 'design_write_entry', write())).error.code, 'INSUFFICIENT_SCOPE');
  assert.deepEqual(posts, []);
});

test('10-03/04/05/07 HTML and Markdown writes publish one version and one original workspace success', pg, async t => {
  const { rpc, issue, calls, client, posts, files } = await fixture(t, { single: true });
  for (const projectId of ['p', 'q']) {
    const bearer = await issue(projectId);
    const path = projectId === 'p' ? 'index.html' : 'dir/README.Markdown';
    const input = write(path);
    calls.amr = 0;
    assert.deepEqual(await rpc(bearer), ['design_get_state', 'design_read_entry', 'design_write_entry']);
    const list = calls.amr;
    calls.amr = 0;
    assert.deepEqual(await rpc(bearer, 'design_read_entry'), { projectId, versionId: 'v-' + projectId,
      revision: '1', path, content: initial });
    const read = calls.amr;
    calls.amr = 0;
    const result = await rpc(bearer, 'design_write_entry', input);
    t.diagnostic('AMR queries per HTTP request: list=' + list + ', read=' + read + ', first write=' + calls.amr);
    assert.deepEqual([list, read, calls.amr], [8, 3, 19]);
    assert.deepEqual(result, { projectId, versionId: result.versionId, revision: '2',
      requestId: input.requestId, idempotentReplay: false });
    assert.deepEqual(await rpc(bearer, 'design_write_entry', input), { ...result, idempotentReplay: true });
    assert.deepEqual(await rpc(bearer, 'design_get_state'), { projectId, entryPath: path,
      headRevision: '2', currentVersionId: result.versionId, versionCount: 2 });
    assert.deepEqual(files.get('s-' + projectId + ':2'), Buffer.from(input.content));
    const { rows } = await client.query(`SELECT u.source,u.tool,u.outcome,u.workspace_id,u.app_user_id,u.workspace_member_id,
      v.source AS author_source,v.created_by_app_user_id,v.created_by_member_id,v.files_manifest
      FROM design_mcp_usage u JOIN design_project_versions v USING(project_id,version_id)
      WHERE u.project_id=$1 AND u.request_id=$2 AND u.version_id=$3`, [projectId, input.requestId, result.versionId]);
    assert.deepEqual(rows, [{ source: 'mcp', tool: 'design_write_entry', outcome: 'success', workspace_id: 'team',
      app_user_id: 'user', workspace_member_id: 'member', author_source: 'agent', created_by_app_user_id: 'user',
      created_by_member_id: 'member', files_manifest: [entry(path, Buffer.from(input.content))] }]);
  }
  assert.deepEqual(posts, ['s-p', 's-q']);
  assert.equal(calls.other, 0);
  assert.equal((await client.query('SELECT * FROM design_mcp_usage')).rowCount, 2);
});

test('one pool connection suffices for a denied in-transaction PAT lookup and deferred revocation', pg, async t => {
  const { rpc, issue, posts, client, calls, peak } = await fixture(t, { single: true });
  const bearer = await issue('p');
  calls.denyAt = calls.amr + 11; // First resolver inside the locked append transaction.
  assert.equal((await rpc(bearer, 'design_write_entry', write())).error.code, 'WORKSPACE_FORBIDDEN');
  assert.equal(peak(), 1);
  assert.deepEqual(posts, []);
  assert.equal((await client.query('SELECT 1 FROM design_mcp_credentials WHERE revoked_at IS NOT NULL')).rowCount, 1);
});

test('10-04 state pins the entry and polling data across a concurrent save and path change', pg, async t => {
  const f = await fixture(t);
  const bearer = await f.issue('p');
  const transaction = f.design.db.withTransaction.bind(f.design.db);
  let savedVersion: string | undefined;
  t.mock.method(f.design.db, 'withTransaction', (fn: (tx: Queryable) => Promise<unknown>) => transaction(tx => fn({
    async query(sql, values) {
      // Interleave a committed ordinary save and path edit between the two state queries.
      if (!savedVersion && /SELECT\s+entry_path\s+FROM\s+design_projects/i.test(sql)) {
        savedVersion = (await ordinarySave(f.design, 'p')).versionId;
        await f.client.query("UPDATE design_projects SET entry_path='other.md' WHERE project_id='p'");
      }
      return tx.query(sql, values);
    },
  })));
  assert.deepEqual(await f.rpc(bearer, 'design_get_state'), { projectId: 'p', entryPath: 'index.html',
    headRevision: '1', currentVersionId: 'v-p', versionCount: 1 });
  assert.ok(savedVersion);
  assert.deepEqual(await f.rpc(bearer, 'design_get_state'), { projectId: 'p', entryPath: 'other.md',
    headRevision: '2', currentVersionId: savedVersion, versionCount: 2 });
});

test('10-04 state preserves an absent current version without selecting a historical one', pg, async t => {
  const { client, issue, rpc } = await fixture(t);
  await client.query("UPDATE design_projects SET current_version_id=NULL WHERE project_id='p'");
  assert.deepEqual(await rpc(await issue('p'), 'design_get_state'), { projectId: 'p', entryPath: 'index.html',
    headRevision: '1', currentVersionId: null, versionCount: 1 });
});

test('10-04 an ordinary save during read cannot replace the registered revision, path or bytes', pg, async t => {
  const f = await fixture(t);
  const bearer = await f.issue('p');
  const read = f.barriers.read;
  f.barriers.read = async (revision, data) => {
    await ordinarySave(f.design, 'p');
    return read(revision, data);
  };
  assert.deepEqual(await f.rpc(bearer, 'design_read_entry'), { projectId: 'p', path: 'index.html',
    content: initial, revision: '1', versionId: 'v-p' });
  assert.equal((await f.rpc(bearer, 'design_get_state')).headRevision, '2');
  assert.equal((await f.client.query('SELECT * FROM design_mcp_usage')).rowCount, 0);
});

test('10-04 no current version, wrong project, missing entry and purged revision never fall back to head', pg, async t => {
  const { client, issue, rpc, calls, barriers } = await fixture(t);
  const bearer = await issue('p');
  const read = async () => (await rpc(bearer, 'design_read_entry')).error.code;
  for (const version of [null, 'v-q']) {
    await client.query("UPDATE design_projects SET current_version_id=$1 WHERE project_id='p'", [version]);
    assert.equal(await read(), 'VERSION_NOT_FOUND');
  }
  await client.query("UPDATE design_projects SET current_version_id='v-p',entry_path='other.md' WHERE project_id='p'");
  assert.equal(await read(), 'NOT_FOUND');
  assert.equal(calls.reads, 0);
  await client.query("UPDATE design_projects SET entry_path='index.html' WHERE project_id='p'");
  barriers.read = async () => Response.json({ error: { code: 'not_found' } }, { status: 404 });
  assert.equal(await read(), 'REVISION_GC_PURGED');
  assert.equal(calls.reads, 1);
  barriers.read = async () => new Response(null, { status: 410 });
  assert.equal(await read(), 'REVISION_GC_PURGED');
  assert.equal(calls.reads, 2);
});

test('10-04/17 stream revision, size, digest, strict UTF-8, NUL and byte limits', pg, async t => {
  const { client, issue, rpc, calls, barriers, files } = await fixture(t);
  const bearer = await issue('p');
  const read = () => rpc(bearer, 'design_read_entry');
  const stream = barriers.read;
  for (const [rev, data] of [['2', Buffer.from(initial)], ['1', Buffer.from(initial + '!')],
    ['1', Buffer.from(initial.replace('一', '二'))]] as const) {
    barriers.read = () => stream(rev, data);
    assert.equal((await read()).error.code, 'SHELF_UNAVAILABLE');
  }
  barriers.read = stream;
  for (const data of [Buffer.from([0xff]), Buffer.from([0]), Buffer.from('😀'.repeat(65536)), Buffer.alloc(262145)]) {
    files.set('s-p:1', data);
    await client.query("UPDATE design_project_versions SET files_manifest=$1 WHERE version_id='v-p'",
      [JSON.stringify([entry('index.html', data)])]);
    calls.reads = 0;
    const result = await read();
    if (data.length === 262144) assert.ok(result.content === data.toString());
    else if (data.length > 262144) {
      assert.equal(result.error.code, 'PAYLOAD_TOO_LARGE');
      assert.equal(calls.reads, 0);
    } else assert.equal(result.error.code, 'INVALID_ARGUMENT');
  }
});

test('10-05 usage failure rolls back Design and keeps the observed Shelf divergence quarantined', pg, async t => {
  const { client, rpc, issue, posts } = await fixture(t);
  await client.query('ALTER TABLE design_mcp_usage ADD CONSTRAINT reject_event CHECK (false)');
  const result = await rpc(await issue('p'), 'design_write_entry', write());
  assert.equal(result.error.code, 'RECONCILIATION_REQUIRED');
  assert.deepEqual(posts, ['s-p']);
  assert.deepEqual((await client.query(`SELECT head_revision,current_version_id,state,shelf_revision
    FROM design_projects JOIN design_mcp_requests USING(project_id)`)).rows,
  [{ head_revision: '1', current_version_id: 'v-p', state: 'committed', shelf_revision: '2' }]);
  assert.equal((await client.query("SELECT 1 FROM design_project_versions WHERE source='agent'")).rowCount, 0);
  assert.equal((await client.query('SELECT 1 FROM design_mcp_usage')).rowCount, 0);
});

async function ordinarySave(design: NonNullable<ReturnType<typeof createRuntimeFromEnv>['design']>, projectId: string) {
  const context = { ...workspace, appUserId: 'user', membershipVersion: null };
  return saveSnapshot({ db: design.db, shelf: design.shelf, authorize: async () => ({ context, billingScope: context }) },
    { projectId, workspaceId: 'team', requestId: randomUUID(), expectedRevision: '1', puts: [{ path: 'index.html', content: 'x' }] });
}

function barrier() {
  let resolve!: () => void;
  const promise = new Promise<void>(release => { resolve = release; });
  return { promise, resolve };
}

test('instance cap rejects surplus writers without blocking ordinary saves and releases the slot', pg, async t => {
  const f = await fixture(t, { limit: 1 });
  const p = await f.issue('p'), q = await f.issue('q');
  const entered = barrier(), resume = barrier();
  f.barriers.beforeCommit = async () => { entered.resolve(); await resume.promise; };
  const first = f.rpc(p, 'design_write_entry', write());
  await Promise.race([entered.promise, first.then(() => assert.fail('No Shelf dispatch'))]);
  f.barriers.beforeCommit = async () => {};
  const input = write('dir/README.Markdown');
  try {
    const denied = await f.rpc(q, 'design_write_entry', input);
    assert.deepEqual(denied.error, { code: 'PROJECT_BUSY', message: 'project busy', retryable: true, retryAfterMs: 1000 });
    assert.equal((await ordinarySave(f.design, 'r')).revision, '2');
    assert.deepEqual(f.posts, ['s-r']);
  } finally { resume.resolve(); }
  assert.equal((await first).revision, '2');
  assert.equal((await f.rpc(q, 'design_write_entry', input)).revision, '2');
});

test('default cap allows two clients but rejects a third request before it can claim a lease', pg, async t => {
  const f = await fixture(t, { projects: 'p,q,r' });
  const p = await f.issue('p'), q = await f.issue('q'), r = await f.issue('r');
  const entered = barrier(), resume = barrier();
  let count = 0;
  f.barriers.beforeCommit = async () => {
    if (++count === 2) entered.resolve();
    await resume.promise;
  };
  const first = f.rpc(p, 'design_write_entry', write());
  const second = f.rpc(q, 'design_write_entry', write('dir/README.Markdown'));
  try {
    await Promise.race([entered.promise, ...[first, second].map(call => call.then(() => assert.fail('Expected two writers')))]);
    f.barriers.beforeCommit = async () => {};
    const denied = await f.rpc(r, 'design_write_entry', write());
    assert.equal(denied.error.code, 'PROJECT_BUSY');
    assert.equal(denied.error.retryAfterMs, 1000);
    assert.equal((await f.client.query('SELECT 1 FROM design_mcp_requests')).rowCount, 2);
    assert.equal((await f.rpc(p, 'design_get_state')).headRevision, '1');
  } finally { resume.resolve(); }
  assert.equal((await first).revision, '2');
  assert.equal((await second).revision, '2');
});

test('0010 upgrades populated 0009 without changing projects, versions or credentials and enables writes', pg, async t => {
  const migrations = await mkdtemp(join(tmpdir(), 'mcp-0009-'));
  t.after(() => rm(migrations, { recursive: true, force: true }));
  for (const name of await listMigrationFiles()) {
    if (name < '20261201000010_') await copyFile(new URL('../migrations/' + name, import.meta.url), join(migrations, name));
  }
  hashMigrations(migrations);
  const f = await fixture(t, { migrations });
  const bearer = await f.issue('p');
  const input = write();
  const result = await f.rpc(bearer, 'design_write_entry', input);
  assert.equal(result.error.code, 'SERVICE_UNAVAILABLE');
  assert.deepEqual(f.posts, []);
  assert.equal((await f.client.query('SELECT 1 FROM design_mcp_requests')).rowCount, 0);
  const snapshot = async () => (await f.client.query(`SELECT to_jsonb(p) AS project, to_jsonb(v) AS version,
    to_jsonb(c) - 'token_sha256' AS credential FROM design_projects p
    JOIN design_project_versions v USING(project_id) LEFT JOIN design_mcp_credentials c USING(project_id)
    ORDER BY p.project_id`)).rows;
  const before = await snapshot();
  assert.equal(before.length, 3);
  const usage = '20261201000010_design_mcp_usage.sql';
  await copyFile(new URL('../migrations/' + usage, import.meta.url), join(migrations, usage));
  hashMigrations(migrations);
  await migrate(f.client, migrations);
  await migrate(f.client, migrations);
  assert.deepEqual(await snapshot(), before);
  assert.equal((await f.client.query('SELECT 1 FROM atlas_schema_revisions WHERE version=$1', [usage.slice(0, 14)])).rowCount, 1);
  assert.equal((await f.client.query('SELECT 1 FROM design_mcp_usage')).rowCount, 0);
  assert.equal((await f.rpc(bearer, 'design_write_entry', input)).revision, '2');
  assert.equal((await f.client.query('SELECT 1 FROM design_mcp_usage')).rowCount, 1);
});

test('MCP reads legacy Shelf tags and rejects malformed digests', pg, async t => {
  const { client, issue, rpc } = await fixture(t);
  const bearer = await issue('p', true);
  const file = entry('index.html', Buffer.from(initial));
  const setDigest = (blobSha256: string) => client.query(
    "UPDATE design_project_versions SET files_manifest=$1 WHERE version_id='v-p'",
    [JSON.stringify([{ ...file, blobSha256 }])]);
  await setDigest('"sha256:' + file.blobSha256 + '"');
  assert.equal((await rpc(bearer, 'design_read_entry')).content, initial);
  await setDigest('sha256:broken');
  assert.equal((await rpc(bearer, 'design_read_entry')).error.code, 'SHELF_UNAVAILABLE');
});
