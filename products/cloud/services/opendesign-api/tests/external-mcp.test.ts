import { deploymentOrigin } from '../src/origins.js';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { text as readText } from 'node:stream/consumers';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import { test, type TestContext } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { DesignMcpWriteInput } from '@open-design/contracts';
import { Pool } from 'pg';
import { createApp } from '../src/app.js';
import { AuthError, digest, randomToken } from '../src/auth/common.js';
import type { Identity } from '../src/auth/identity.js';
import { createDesignIntegration } from '../src/auth/integration.js';
import { withMcpRevocations } from '../src/auth/mcp-credentials.js';
import { DesignAccessError } from '../src/auth/design-authorize.js';
import { selectedWorkspace } from '../src/auth/selection.js';
import { authRoutes } from '../src/auth/routes.js';
import { postgresSessions } from '../src/auth/session.js';
import { CloudError } from '../src/contracts/errors.js';
import { ExternalMcpError } from '../src/contracts/external-mcp.js';
import { migrate } from '../src/db/migrate.js';
import { createPgDatabase, type DesignVersionRecord } from '../src/db/types.js';
import { createMcpHandlers } from '../src/mcp/handlers.js';
import type { McpHandlers } from '../src/mcp/registry.js';
import { createRuntimeAuthorizer, createRuntimeFromEnv } from '../src/runtime.js';
import { ShelfClient, ShelfError } from '../src/shelf/client.js';
import { commitSnapshot, type AgentSnapshotDeps } from '../src/write/agent-snapshot.js';
import { getProjectPollingState } from '../src/write/index.js';
import { inspectMcpIncident, closeMcpIncident, type FrozenRestore } from '../src/write/mcp-reconciliation.js';
import { createMcpRequests } from '../src/write/mcp-requests.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

// Gate only on the entry points frozen in interfaces.md. Missing wiring must fail once they land.
const hasManagement = existsSync(new URL('../src/auth/mcp-routes.ts', import.meta.url));
const hasHandlers = existsSync(new URL('../src/mcp/handlers.ts', import.meta.url));
const pg = { skip: !process.env.TEST_DATABASE_URL, timeout: 30_000 };
const origin = 'https://design.test';
const ref = { projectId: 'chain-10', workspaceId: 'team' };
const api = '/api/design/projects/' + ref.projectId;
const write = 'design_write_entry';
const read = 'design_read_entry';
const tools = ['design_get_state', read, write];
const scopes = ['project.read', 'project.write'] as const;
const rpc = (method: string, params = {}) => ({ jsonrpc: '2.0', id: randomUUID(), method, params });
const pending = (error: unknown) => error instanceof ExternalMcpError &&
  error.failure.error.code === 'RECONCILIATION_REQUIRED';

function barrier() {
  let arrive!: () => void;
  let release!: () => void;
  const reached = new Promise<void>(resolve => { arrive = resolve; });
  const wait = new Promise<void>(resolve => { release = resolve; });
  return {
    pause() { arrive(); return wait; },
    async during<T>(operation: Promise<T>, inject: () => Promise<void>) {
      try {
        await Promise.race([reached, operation.then(() => assert.fail('Checkpoint was bypassed'))]);
        await inject();
      } finally { release(); }
      return operation;
    },
  };
}

async function listen(t: TestContext, server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { port } = address;
  return async (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) => {
    const req = request({ host: '127.0.0.1', port, path, method, agent: false, headers: {
      host: 'design.test', origin, 'x-forwarded-proto': 'https', 'content-type': 'application/json',
      accept: 'application/json, text/event-stream', ...headers,
    } });
    req.end(typeof body === 'string' ? body : JSON.stringify(body));
    const [res] = await once(req, 'response') as [IncomingMessage];
    const chunks: Buffer[] = [];
    for await (const chunk of res) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString();
    assert.match(res.headers['cache-control'] ?? '', /no-store/);
    assert.ok(!text.includes('private-upstream-error'));
    assert.ok(!res.headers['set-cookie'] && !res.headers['mcp-session-id']);
    return { status: res.statusCode!, headers: res.headers, text, json: () => JSON.parse(text) };
  };
}

async function database(t: TestContext) {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  const schema = 'chain_' + randomUUID().replaceAll('-', '');
  url.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: url.href, application_name: schema });
  // node:test runs after hooks in registration order. Drain every client of this
  // schema in this hook, including pools created later by the runtime test.
  const beforeDrop: (() => Promise<void>)[] = [];
  t.after(async () => {
    try {
      const closed = await Promise.allSettled(beforeDrop.map(close => close()));
      await pool.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
      for (const result of closed) if (result.status === 'rejected') throw result.reason;
    } finally { await pool.end(); }
  });
  const client = await pool.connect();
  try {
    await client.query('CREATE SCHEMA ' + schema);
    await migrate(client);
    await client.query(`CREATE TABLE test_success (
      workspace text, member text, actor text, request text PRIMARY KEY, version text)`);
  } finally { client.release(); }
  return { db: createPgDatabase(pool), url: url.href, schema, beforeDrop };
}

// Keep the real Shelf serializer and receipt validator. The backing store independently
// tracks physical revisions and idempotency, including when the reply is lost.
async function physicalStore(path: string) {
  const memory = createMemoryShelf();
  const { projectId } = await memory.createProject({ title: 'T', requestId: 'init', files: [{ path, data: 'old' }] });
  const head = () => memory.listFiles({ projectId });
  const attempts: { key: string; base: string; hash: string }[] = [];
  const control = {
    effects: 0, fault: '', beforePost: async () => {}, accepted: async () => {}, reading: async () => {},
  };
  const wire = new ShelfClient({
    baseUrl: 'https://shelf.invalid', inlineThresholdBytes: 1,
    async fetch(url, init) {
      const req = new Request(url, init);
      const route = new URL(req.url);
      if (req.method === 'POST') {
        assert.equal(route.pathname, '/v1/projects/' + projectId + '/commits');
        const key = req.headers.get('Idempotency-Key')!;
        const body = await req.json();
        assert.deepEqual(Object.keys(body).sort(), ['baseRevision', 'puts']);
        assert.equal(body.puts.length, 1);
        assert.deepEqual(Object.keys(body.puts[0]).sort(), ['dataBase64', 'path']);
        assert.equal(body.puts[0].path, path);
        const data = Buffer.from(body.puts[0].dataBase64, 'base64');
        attempts.push({ key, base: body.baseRevision, hash: digest(data.toString()) });
        if (control.fault === 'mounted') return Response.json({ error: { code: 'locked', retryAfterMs: 123 } }, { status: 423 });
        const before = await head();
        const result = await memory.commit({ projectId, requestId: key, baseRevision: body.baseRevision, puts: [{ path, data }] });
        if ((await head()).revision !== before.revision) control.effects++;
        await control.accepted();
        switch (control.fault) {
          case 'lost': throw new Error('private-upstream-error');
          case 'missing': return Response.json({ revision: result.revision });
          case 'foreign': return Response.json({ ...result, projectId: 'other' });
          case 'jump': return Response.json({ ...result, revision: '3' });
        }
        // Shelf CommitResult carries the committed file metadata but no projectId.
        const { revision } = result;
        const { files } = await memory.listFiles({ projectId, revision });
        const metadata = files.map(file => ({
          path: file.path, size: file.sizeBytes, etag: '"sha256:' + file.blobSha256 + '"',
        }));
        // Corrupt only the POST receipt. The pinned GET would return a clean manifest.
        if (control.fault === 'sibling') metadata.push({ ...metadata[0]!, path: '../style.css' });
        return Response.json({ revision, files: metadata });
      }
      assert.equal(req.method, 'GET');
      assert.equal(route.pathname, '/v1/projects/' + projectId + '/files');
      const revision = route.searchParams.get('revision')!;
      assert.equal(revision, String(BigInt(attempts.at(-1)!.base) + 1n));
      if (!route.searchParams.has('cursor')) return Response.json({ revision, files: [], nextCursor: 'next' });
      const page = await memory.listFiles({ projectId, revision });
      if (control.fault === 'digest') page.files[0]!.blobSha256 = digest('wrong');
      return Response.json({ ...page, revision: control.fault === 'page' ? '3' : revision });
    },
  });
  const shelf: AgentSnapshotDeps['shelf'] = {
    listFiles: input => wire.listFiles(input),
    commitEntry: input => wire.commitEntry({ ...input, async beforePost() {
      await control.beforePost();
      await input.beforePost();
    } }),
  };
  return { memory, projectId, head, attempts, control, shelf };
}

async function fixture(t: TestContext, path = 'index.html', realUsage = false) {
  const { db, url, schema, beforeDrop } = await database(t);
  const store = await physicalStore(path);
  const { memory, control } = store;
  const input: DesignMcpWriteInput = { path, expectedRevision: '1', requestId: randomUUID(), content: 'new-' + randomUUID() };
  const env = {
    NODE_ENV: 'test', DATABASE_URL: url, AUTH_MODE: 'oidc', APP_PUBLIC_ORIGIN: origin,
    OIDC_ISSUER: 'https://issuer.test', OIDC_CLIENT_ID: 'design', OIDC_CLIENT_SECRET: randomToken(),
    OIDC_CALLBACK_URL: origin + '/auth/callback', AMR_API_INTERNAL_URL: 'https://amr.test',
    OPENDESIGN_INTERNAL_API_TOKEN: randomToken(), DESIGN_EXTERNAL_MCP_ENABLED: 'true',
    DESIGN_PRIVATE_PREVIEW_SECRET: randomToken(),
  };
  const member: NonNullable<Identity['workspace']> = { workspaceId: 'team', workspaceMemberId: 'member',
    role: 'member', workspaceType: 'team', workspaceName: 'Team', lifecycleState: 'active', effectiveWriteAccess: 'writable' };
  const identity: Identity = { authUserId: 'subject', appUserId: 'actor', workspace: member,
    workspaces: [member], email: '', name: null, image: null };
  const peer = { ...identity, authUserId: 'peer', appUserId: 'peer', workspaces: [member],
    workspace: { ...member, workspaceMemberId: 'peer' } };
  const personal = { ...member, workspaceId: 'personal', workspaceMemberId: 'owner',
    role: 'owner', workspaceType: 'personal' } as const;
  identity.workspaces.push(personal);
  const amr = { unavailable: false, unexpected: 0 };
  t.mock.method(globalThis, 'fetch', async (target: URL) => {
    if (target.origin !== env.AMR_API_INTERNAL_URL || !/^\/api\/internal\/identity\/(subject|peer)$/.test(target.pathname)) {
      amr.unexpected++;
      throw new Error('Unexpected external request');
    }
    if (amr.unavailable) throw new Error('private-upstream-error');
    const current = target.pathname.endsWith('/peer') ? peer :
      target.searchParams.get('workspaceId') === personal.workspaceId ? { ...identity, workspace: personal } : identity;
    return Response.json({ ...current, active: true, status: 'active' });
  });
  t.after(() => assert.equal(amr.unexpected, 0, 'Unexpected Pilot, wallet or other external call'));
  const sessions = postgresSessions(env);
  const cookie = 'od_session=' + await sessions.create(identity);
  const other = 'od_session=' + await sessions.create(peer);
  const sessionRoutes = authRoutes(env, sessions);
  // Each createApp normally owns its own routes. These test instances share one pool.
  const auth = { ...sessionRoutes, close: async () => {} };
  beforeDrop.push(() => sessionRoutes.close());
  const headers = { cookie, 'x-od-workspace-id': 'team', 'x-od-workspace-member-id': 'member' };
  await db.query(`INSERT INTO design_projects (project_id,workspace_id,owner_member_id,owner_app_user_id,
    visibility,title,shelf_project_id,shelf_scope_path,entry_path,head_revision,current_version_id)
    VALUES ('chain-10','team','member','actor','private','T',$1,'',$2,1,'v1'),
           ('other','team','member','actor','private','Q','second','',$2,0,NULL)`, [store.projectId, path]);
  await db.query(`INSERT INTO design_project_versions (version_id,project_id,shelf_revision,source,
    created_by_app_user_id,created_by_member_id,files_manifest)
    VALUES ('v1','chain-10',1,'manual','actor','member',$1)`, [JSON.stringify((await store.head()).files)]);
  const manager = { workspaceId: 'team', browser: async () => identity };
  const bindAuthorize = createRuntimeAuthorizer(env, db);
  const probes = { postgres: undefined, redis: undefined, storage: undefined };
  const design = { db, bindAuthorize, shelf: memory, appPublicOrigin: origin };
  const off = await listen(t, createApp('https://preview.test', probes, design, auth));
  const integration = createDesignIntegration(env, db);
  assert.ok(integration.mcpCredentials, 'Explicit OIDC opt-in must inject the credential service');
  const credentials = integration.mcpCredentials;
  const issue = () => credentials.create(manager, { ...ref, scopes });
  const warning = t.mock.method(console, 'warn', () => {});
  const { token, bearer } = await issue();
  t.after(() => {
    const logged = JSON.stringify(warning.mock.calls.map(call => call.arguments));
    assert.ok(![bearer, digest(bearer), cookie, other, input.content, 'private-upstream-error']
      .some(value => logged.includes(value)), 'Sensitive data in reconciliation warning');
  });
  const revoke = () => credentials.revoke(manager, token);
  const expire = () => db.query(`UPDATE design_mcp_credentials SET created_at=statement_timestamp()-interval '1 hour',
    expires_at=statement_timestamp() WHERE credential_id=$1`, [token.credentialId]);
  const authorization = { authorization: 'Bearer ' + bearer };
  const base = { ...design, integration, db: withMcpRevocations(db) };
  const deps: AgentSnapshotDeps = {
    db: base.db, shelf: store.shelf, bindTool: integration.bindTool, credentials, requests: createMcpRequests(db),
    async recordSuccess(tx, actor, receipt) {
      await tx.query('INSERT INTO test_success VALUES ($1,$2,$3,$4,$5)', [actor.workspaceId, actor.workspaceMemberId,
        actor.appUserId, receipt.requestId, receipt.versionId]);
    },
  };
  // F seam: only the handler adapter and transactional usage sink are fixtures.
  // Read the registered version before entering the controllable file-stream barrier.
  function endpoint(writer: AgentSnapshotDeps) {
    const handlers: Required<McpHandlers> = {
      async design_get_state(binding, _, grant) {
        const state = await getProjectPollingState({ db, authorize: async () => ({
          context: grant.context, billingScope: grant.context,
        }) }, binding);
        return { ...state, entryPath: path };
      },
      async design_read_entry({ projectId }) {
        const { rows: [v] } = await db.query<DesignVersionRecord>(`SELECT v.* FROM design_projects p
          JOIN design_project_versions v ON v.project_id=p.project_id AND v.version_id=p.current_version_id
          WHERE p.project_id=$1`, [projectId]);
        if (!v) throw new CloudError('VERSION_NOT_FOUND', 'Missing current entry');
        await control.reading();
        if (control.fault === 'purged') throw new CloudError('REVISION_GC_PURGED', 'Purged');
        const revision = v.shelf_revision;
        const bytes = await memory.readFileBytes({ projectId: store.projectId, revision, path });
        return { projectId, revision, versionId: v.version_id, path, content: new TextDecoder().decode(bytes) };
      },
      design_write_entry: (binding, args) => commitSnapshot(writer, binding, args),
    };
    if (realUsage) {
      handlers.design_write_entry = createMcpHandlers({
        ...writer, shelf: { ...writer.shelf, readFileStream: memory.readFileStream.bind(memory) },
        allowsProject: (workspace, project) => workspace === ref.workspaceId && project === ref.projectId,
        maxConcurrentWrites: 1,
      }).design_write_entry;
    }
    return { credentials, bindTool: integration.bindTool, handlers,
      allowsProject: (workspace: string, project: string) => workspace === ref.workspaceId && project === ref.projectId };
  }
  const server = (writer = deps) => createApp('https://preview.test', probes,
    { ...base, mcp: endpoint(writer) }, auth);
  const start = async (writer = deps) => listen(t, server(writer));
  const main = server();
  const send = await listen(t, main);
  const disconnect = () => main.closeAllConnections();
  const call = (args: unknown = input, name = write, client = send, access = authorization) =>
    client('/mcp', 'POST', rpc('tools/call', { name, arguments: args }), access);
  const rest = (suffix: string, body?: object, client = send) =>
    client(api + suffix, body ? 'POST' : 'GET', body, headers);
  async function observe() {
    type State = { n: number; r: string; v: string; h: string; events: number };
    const { rows: [p] } = await db.query<State>(`SELECT head_revision AS r, current_version_id AS v,
      (SELECT count(*)::int FROM design_project_versions WHERE project_id=p.project_id) AS n,
      (SELECT files_manifest->0->>'blobSha256' FROM design_project_versions WHERE version_id=p.current_version_id) AS h,
      (SELECT count(*)::int FROM ${realUsage ? 'design_mcp_usage' : 'test_success'}) AS events FROM design_projects p WHERE project_id='chain-10'`);
    assert.ok(p);
    const physical = await store.head();
    return { ...p, s: physical.revision, physicalHash: physical.files[0]!.blobSha256,
      attempts: store.attempts.length, effects: control.effects };
  }
  async function record() {
    const { rows } = await db.query('SELECT * FROM design_mcp_requests WHERE request_id=$1', [input.requestId]);
    assert.equal(rows.length, 1);
    assert.ok(!JSON.stringify(rows).includes(input.content));
    return rows[0]!;
  }
  return { env, db, schema, input, member, identity, peer, amr, control, store, issue, revoke, expire, token, bearer, authorization,
    manager, credentials, deps, integration, auth, headers, other, rest, off, send, start, call, observe, record,
    disconnect, sessions, warning, beforeDrop };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
type Reply = Awaited<ReturnType<Fixture['call']>>;

function result(reply: Reply, error = false) {
  assert.equal(reply.status, 200);
  const value = reply.json().result;
  assert.equal(value?.isError, error);
  assert.deepEqual(JSON.parse(value.content[0].text), value.structuredContent);
  return value.structuredContent;
}

function denied(reply: Reply, ...codes: string[]) {
  const value = reply.status === 200 ? result(reply, true) : reply.json();
  assert.ok(codes.includes(value.error.code), 'Unexpected denial: ' + value.error.code);
  assert.deepEqual(Object.keys(value), ['error']);
  return value.error;
}

async function published(f: Fixture, version: string, attempts = 1) {
  const hash = digest(f.input.content);
  assert.deepEqual(await f.observe(), { n: 2, r: '2', v: version, h: hash, s: '2', physicalHash: hash,
    attempts, effects: 1, events: 1 });
  const row = await f.record();
  assert.deepEqual([row.state, row.design_version_id, row.shelf_revision], ['completed', version, '2']);
  const key = 'mcp-v1-' + digest(JSON.stringify(['v1', ref.projectId, f.input.requestId]));
  for (const attempt of f.store.attempts) assert.deepEqual(attempt, { key, base: '1', hash });
  assert.deepEqual((await f.db.query(`SELECT source, created_by_app_user_id, created_by_member_id, request_id
    FROM design_project_versions WHERE version_id=$1`, [version])).rows, [
    { source: 'agent', created_by_app_user_id: 'actor', created_by_member_id: 'member', request_id: key },
  ]);
  assert.deepEqual((await f.db.query('SELECT * FROM test_success')).rows, [
    { workspace: 'team', member: 'member', actor: 'actor', request: f.input.requestId, version },
  ]);
}

for (const path of ['index.html', 'guide.MARKDOWN']) {
  test('10-05/06 one inline entry advances Design, Shelf and /state together: ' + path, pg, async t => {
    const f = await fixture(t, path);
    const before = result(await f.call({}, 'design_get_state'));
    assert.deepEqual(before, { projectId: ref.projectId, entryPath: path, headRevision: '1', currentVersionId: 'v1', versionCount: 1 });
    const receipt = result(await f.call());
    assert.deepEqual(receipt, { projectId: ref.projectId, requestId: f.input.requestId, versionId: receipt.versionId,
      revision: '2', idempotentReplay: false });
    await published(f, receipt.versionId);
    const state = (await f.rest('/state')).json();
    assert.deepEqual([state.versionCount, state.headRevision, state.currentVersionId], [2, '2', receipt.versionId]);
    assert.equal(digest(result(await f.call({}, read)).content), digest(f.input.content));
  });
}

test('10-01/03 real SDK negotiates without sessions, enforces scope and isolates the preview origin', pg, async t => {
  const f = await fixture(t);
  const before = await f.observe();
  const list = rpc('tools/list');
  assert.equal((await f.off('/mcp', 'POST', list, f.authorization)).status, 404);
  assert.equal((await f.rest('/mcp-tokens', undefined, f.off)).status, 404);
  assert.deepEqual((await f.rest('/state', undefined, f.off)).json(), (await f.rest('/state')).json());
  const incomplete = await f.start({ ...f.deps, recordSuccess: undefined! });
  denied(await f.call(f.input, write, incomplete), 'SERVICE_UNAVAILABLE');
  for (const headers of [{ host: 'preview.test' }, { host: 'other.test' }, { origin: 'https://other.test' }]) {
    assert.equal((await f.send('/mcp', 'POST', list, { ...f.authorization, ...headers })).status, 403);
  }
  for (const headers of [{}, f.headers]) {
    const reply = await f.send('/mcp', 'POST', list, headers);
    assert.equal(reply.status, 401);
    assert.equal(reply.headers['www-authenticate'], 'Bearer');
  }
  for (const method of ['GET', 'DELETE']) assert.equal((await f.send('/mcp', method)).status, 405);
  assert.equal((await f.send('/mcp', 'POST', list, { ...f.authorization, 'mcp-protocol-version': 'bad' })).status, 400);
  const ro = await f.credentials.create(f.manager, { ...ref, scopes: ['project.read'] });
  denied(await f.call(f.input, write, f.send, { authorization: 'Bearer ' + ro.bearer }), 'INSUFFICIENT_SCOPE');
  for (const { bearer, names } of [{ bearer: ro.bearer, names: tools.slice(0, 2) }, { bearer: f.bearer, names: tools }]) {
    const methods: string[] = [];
    const transport = new StreamableHTTPClientTransport(new URL('/mcp', origin), {
      requestInit: { headers: { authorization: 'Bearer ' + bearer } },
      async fetch(_, init) {
        const reply = await f.send('/mcp', init?.method, init?.body, Object.fromEntries(new Headers(init?.headers)));
        if (typeof init?.body === 'string') {
          const { method } = JSON.parse(init.body);
          methods.push(method);
          if (method === 'notifications/initialized') assert.deepEqual([reply.status, reply.text], [202, '']);
        }
        return new Response(reply.text || null, { status: reply.status, headers: { 'Content-Type': 'application/json' } });
      },
    });
    const client = new Client({ name: 'chain-10', version: '1' });
    t.after(() => client.close());
    await client.connect(transport as Parameters<Client['connect']>[0]);
    assert.deepEqual((await client.listTools()).tools.map(tool => tool.name), names);
    assert.deepEqual((await client.callTool({ name: read })).structuredContent,
      { projectId: ref.projectId, path: f.input.path, content: 'old', versionId: 'v1', revision: '1' });
    assert.deepEqual(methods, ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
    assert.equal(transport.sessionId, undefined);
  }
  assert.deepEqual(await f.observe(), before);
});

// E seam, limited to adapting the frozen HTTP contract to A. Use the real
// session, Origin and selection checks. E builds always use the app listener.
async function management(t: TestContext, f: Fixture) {
  return listen(t, createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const url = new URL(req.url!, origin);
    const match = /^\/api\/design\/projects\/([^/]+)\/mcp-tokens(?:\/([^/]+))?$/.exec(url.pathname);
    try {
      if (!match) throw new AuthError(404, 'NOT_FOUND');
      const browser = await f.auth.browserWorkspace(req);
      if (!browser) throw new AuthError(401, 'UNAUTHORIZED');
      const workspaceId = selectedWorkspace(req.headers, url.searchParams)!;
      const ctx = { workspaceId, browser };
      const projectId = match[1]!;
      if (req.method === 'GET') return res.end(JSON.stringify(await f.credentials.list(ctx, { projectId })));
      if (req.method === 'DELETE') {
        return res.end(JSON.stringify(await f.credentials.revoke(ctx, { projectId, credentialId: match[2]! })));
      }
      const body = JSON.parse(await readText(req));
      const value = await f.credentials.create(ctx, { projectId, scopes: body.scopes });
      res.writeHead(201).end(JSON.stringify(value));
    } catch (error) {
      const status = error instanceof AuthError || error instanceof DesignAccessError || error instanceof CloudError
        ? error.status : 500;
      res.writeHead(status).end('{}');
    }
  }));
}

test('10-02 HTTP management (' + (hasManagement ? 'E' : 'adapter') + '): one-time delivery, owner isolation and repeat revoke', pg, async t => {
  const f = await fixture(t);
  const send = hasManagement ? f.send : await management(t, f);
  const path = api + '/mcp-tokens';
  const info = t.mock.method(console, 'log', () => {});
  const error = t.mock.method(console, 'error', () => {});
  const created = await send(path, 'POST', { scopes }, f.headers);
  assert.equal(created.status, 201);
  const { token, bearer } = created.json();
  assert.deepEqual(Object.keys(created.json()).sort(), ['bearer', 'token']);
  assert.ok(typeof bearer === 'string' && bearer.length > 32);
  assert.equal(Date.parse(token.expiresAt) - Date.parse(token.createdAt), 3600_000);
  assert.deepEqual(Object.keys(token).sort(), ['createdAt', 'credentialId', 'expiresAt', 'projectId', 'revokedAt', 'scopes', 'workspaceId']);
  const item = '/' + token.credentialId;
  if (hasManagement) {
    assert.equal((await f.rest('')).headers['x-od-mcp-enabled'], '1');
    assert.equal((await f.rest('', undefined, f.off)).headers['x-od-mcp-enabled'], undefined);
    assert.equal((await send(path, 'POST', { scopes, projectId: 'other' }, f.headers)).status, 400);
    assert.equal((await send(path, 'GET', undefined, { ...f.headers, ...f.authorization })).status, 401);
  }
  const listed = await send(path, 'GET', undefined, f.headers);
  assert.equal(listed.status, 200);
  assert.ok(listed.json().tokens.some((value: { credentialId: string }) => value.credentialId === token.credentialId));
  const blocked = [
    await send(path, 'POST', { scopes }, { ...f.headers, origin: 'https://other.test' }),
    await send(path, 'GET', undefined, { ...f.headers, cookie: f.other, 'x-od-workspace-member-id': 'peer' }),
    await send(path, 'GET', undefined, { ...f.headers, cookie: '', authorization: 'Bearer ' + bearer }),
    await send(path + '?workspaceId=personal', 'GET', undefined, f.headers),
    await send(path.replace('chain-10', 'other') + item, 'DELETE', undefined, f.headers),
  ];
  assert.equal(blocked[0]!.status, 403, 'foreign Origin');
  assert.equal(blocked[1]!.status, 404, 'other member');
  assert.equal(blocked[2]!.status, 401, 'PAT instead of session');
  assert.equal(blocked[3]!.status, 403, 'conflicting workspace');
  assert.equal(blocked[4]!.status, 404, 'other project');
  assert.equal((await f.credentials.authenticate(bearer)).credentialId, token.credentialId);
  const revision = async () => (await f.db.query(
    'SELECT credential_revision FROM design_mcp_credentials WHERE credential_id=$1',
    [token.credentialId])).rows[0]!.credential_revision;
  assert.equal(await revision(), '1');
  const first = await send(path + item, 'DELETE', undefined, f.headers);
  assert.equal(await revision(), '2');
  const second = await send(path + item, 'DELETE', undefined, f.headers);
  assert.equal(await revision(), '2');
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.ok(first.json().token.revokedAt);
  const logs = [f.warning, info, error].flatMap(mock => mock.mock.calls.map(call => call.arguments));
  const observed = JSON.stringify([logs, ...[listed, ...blocked, first, second].map(reply => reply.text)]);
  assert.ok(![bearer, digest(bearer), f.headers.cookie, f.other].some(value => observed.includes(value)),
    'Sensitive data in management responses or logs');
  assert.deepEqual(first.json(), second.json());
  assert.equal((await f.call({}, read, f.send, { authorization: 'Bearer ' + bearer })).status, 401);
});

test('10-04 read barrier pins the registered stream through a concurrent save (F adapter)', pg, async t => {
  const f = await fixture(t);
  for (const args of [{ versionId: 'v1' }, { path: 'other.html' }, { projectId: 'other' }, { shelfRevision: '2' }]) {
    denied(await f.call(args, read), 'INVALID_ARGUMENT');
  }
  const gate = barrier();
  f.control.reading = gate.pause;
  const old = await gate.during(f.call({}, read), async () => { result(await f.call()); });
  assert.deepEqual(result(old), { projectId: ref.projectId, revision: '1', versionId: 'v1', path: f.input.path, content: 'old' });
  assert.equal(result(await f.call({}, read)).revision, '2');
  f.control.fault = 'purged';
  denied(await f.call({}, read), 'REVISION_GC_PURGED');
  await f.db.query("UPDATE design_projects SET current_version_id=NULL WHERE project_id='chain-10'");
  denied(await f.call({}, read), 'VERSION_NOT_FOUND');
});

test('10-07 competing clients, dropped connection, fresh process and replay after a manual save', pg, async t => {
  const f = await fixture(t);
  const gate = barrier();
  const claim = f.deps.requests.claim;
  f.deps.requests.claim = async (...args) => {
    const acquired = await claim(...args);
    if (acquired.state === 'acquired') await gate.pause();
    return acquired;
  };
  const second = await f.start({ ...f.deps, requests: createMcpRequests(f.db) });
  // Drop the first socket after COMMIT but before the HTTP layer can deliver its receipt.
  const transaction = f.deps.db.withTransaction;
  f.deps.db = { ...f.deps.db, async withTransaction(fn) {
    const result = await transaction(fn);
    f.disconnect();
    return result;
  } };
  await assert.rejects(gate.during(f.call(), async () => {
    const error = denied(await f.call(f.input, write, second), 'PROJECT_BUSY');
    assert.ok(error.retryable && error.retryAfterMs > 0);
    assert.equal((await f.record()).state, 'acquired');
  }), { code: 'ECONNRESET' });
  const replay = result(await f.call(f.input, write, second));
  assert.equal(replay.idempotentReplay, true);
  // A new Node process and pool must recover the same receipt without any in-memory cache.
  const subject = await f.credentials.authenticate(f.bearer);
  const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
    import { Pool } from 'pg';
    import { text } from 'node:stream/consumers';
    import { createPgDatabase } from './src/db/types.ts';
    import { createMcpRequests } from './src/write/mcp-requests.ts';
    const { binding, input, connectionString } = JSON.parse(await text(process.stdin));
    const pool = new Pool({ connectionString });
    try {
      const claim = await createMcpRequests(createPgDatabase(pool)).claim(binding, input);
      if (claim.state !== 'completed') throw new Error('Missing completion');
      process.stdout.write(JSON.stringify(claim.result));
    } finally { await pool.end(); }
  `], { cwd: new URL('../', import.meta.url), stdio: ['pipe', 'pipe', 'ignore'], timeout: 10000 });
  const done = once(child, 'close');
  child.stdin.end(JSON.stringify({ input: f.input, connectionString: f.env.DATABASE_URL,
    binding: { ...subject, credentialKind: 'mcp', source: 'mcp', tool: write, action: 'project.write' } }));
  const [output, [status]] = await Promise.all([readText(child.stdout), done]);
  assert.equal(status, 0);
  assert.deepEqual(JSON.parse(output), replay);
  await published(f, replay.versionId);
  const manual = await f.rest('/snapshot', { requestId: randomUUID(), expectedRevision: '2',
    puts: [{ path: f.input.path, content: 'later' }] });
  assert.equal(manual.status, 200);
  const later = await f.observe();
  assert.equal(later.r, '3');
  assert.deepEqual(result(await f.call()), replay);
  assert.deepEqual(await f.observe(), later);
});

test('10-09 changing the browser workspace cannot redirect the PAT or its usage', pg, async t => {
  const f = await fixture(t);
  const browser = await f.sessions.read(f.headers.cookie.slice('od_session='.length));
  assert.ok(browser);
  await f.sessions.select(browser.id, 'personal');
  const receipt = result(await f.call());
  await published(f, receipt.versionId);
  assert.deepEqual((await f.db.query(`SELECT active_workspace_id FROM design_auth_sessions WHERE id=$1`,
    [browser.id])).rows, [{ active_workspace_id: 'personal' }]);
  assert.deepEqual((await f.db.query(`SELECT head_revision, current_version_id FROM design_projects
    WHERE project_id='other'`)).rows, [{ head_revision: '0', current_version_id: null }]);
});

for (const change of ['revoke', 'rotate', 'expire']) {
  test('10-10 a completed receipt is inaccessible after ' + change, pg, async t => {
    const f = await fixture(t);
    await published(f, result(await f.call()).versionId);
    const before = await f.observe();
    await invalidate(f, change);
    denied(await f.call(), 'UNAUTHORIZED');
    assert.deepEqual(await f.observe(), before);
  });
}

test('10-08 conflicting bindings, exact payload bytes, stale baselines and reserved keys', pg, async t => {
  const f = await fixture(t);
  result(await f.call());
  const before = await f.observe();
  for (const edit of [{ path: 'other.html' }, { content: 'different' }, { content: f.input.content + '\r\n' },
    { expectedRevision: '2' }]) denied(await f.call({ ...f.input, ...edit }), 'REQUEST_CONFLICT');
  const replacement = await f.issue();
  denied(await f.call(f.input, write, f.send, { authorization: 'Bearer ' + replacement.bearer }), 'REQUEST_CONFLICT');
  denied(await f.call({ ...f.input, requestId: randomUUID() }), 'REVISION_CONFLICT');
  const regular = await f.rest('/snapshot', { requestId: (await f.record()).request_key, expectedRevision: '2' });
  assert.equal(regular.status, 409);
  assert.equal(regular.json().error.code, 'REQUEST_CONFLICT');
  await f.revoke();
  assert.equal((await f.call()).status, 401);
  assert.deepEqual(await f.observe(), before);
});

test('10-08 a new owner with a valid PAT cannot inherit the old owner’s receipt', pg, async t => {
  const f = await fixture(t);
  await published(f, result(await f.call()).versionId);
  const before = await f.observe();
  await f.db.query(`UPDATE design_projects SET owner_member_id='peer', owner_app_user_id='peer' WHERE project_id=$1`,
    [ref.projectId]);
  denied(await f.call(), 'PROJECT_NOT_FOUND', 'FORBIDDEN');
  const successor = await f.credentials.create({ workspaceId: 'team', browser: async () => f.peer }, { ...ref, scopes });
  denied(await f.call(f.input, write, f.send, { authorization: 'Bearer ' + successor.bearer }), 'REQUEST_CONFLICT');
  assert.deepEqual(await f.observe(), before);
});

// Wait for PostgreSQL itself to report a blocked backend in this fixture only.
async function blocked(f: Fixture, operation: Promise<unknown>, phase: 'claim' | 'publish' | 'revoke') {
  const premature = operation.then(() => assert.fail('Operation finished before the expected lock wait'));
  const deadline = Date.now() + { claim: 2000, publish: 5000, revoke: 3000 }[phase];
  do {
    const waiting = await Promise.race([premature, f.db.query(`SELECT pid FROM pg_stat_activity
      WHERE application_name=$1 AND cardinality(pg_blocking_pids(pid))>0`, [f.schema])]);
    if (waiting.rows.length) return;
    // Yield between probes. Only an observed blocker releases the injection.
    await Promise.race([premature, delay(5)]);
  } while (Date.now() < deadline);
  assert.fail('No PostgreSQL lock waiter observed');
}

async function invalidate(f: Fixture, change: string) {
  switch (change) {
    case 'member': f.member.workspaceMemberId = 'replacement'; break;
    case 'freeze': f.member.effectiveWriteAccess = 'read_only'; break;
    case 'subject': f.identity.appUserId = 'someone-else'; break;
    case 'revoke': await f.revoke(); break;
    case 'rotate': await f.db.query('UPDATE design_mcp_credentials SET credential_revision=credential_revision+1'); break;
    case 'expire': await f.expire(); break;
    default: assert.fail('Unknown invalidation');
  }
}

for (const stage of ['listed', 'project lock', 'beforePost']) {
  for (const change of ['member', 'freeze', 'subject', 'revoke', 'rotate', 'expire']) {
    const credential = ['revoke', 'rotate', 'expire'].includes(change);
    test((credential ? '10-10 ' : '10-09 ') + stage + ' / ' + change + ' prevents dispatch', pg, async t => {
      const f = await fixture(t);
      const before = await f.observe();
      const list = await f.send('/mcp', 'POST', rpc('tools/list'), f.authorization);
      assert.deepEqual(list.json().result.tools.map((tool: { name: string }) => tool.name), tools);
      const inject = () => invalidate(f, change);
      let reply: Reply;
      if (stage === 'listed') {
        await inject();
        reply = await f.call();
      } else if (stage === 'project lock') {
        let operation!: Promise<Reply>;
        await f.db.withTransaction(async tx => {
          await tx.query('SELECT 1 FROM design_projects WHERE project_id=$1 FOR UPDATE', [ref.projectId]);
          operation = f.call();
          await blocked(f, operation, 'claim');
          await inject();
        });
        reply = await operation;
      } else {
        const gate = barrier();
        f.control.beforePost = gate.pause;
        reply = await gate.during(f.call(), inject);
      }
      if (credential) denied(reply, 'UNAUTHORIZED');
      else denied(reply, 'INSUFFICIENT_SCOPE', 'WORKSPACE_FORBIDDEN', 'FORBIDDEN', 'PROJECT_NOT_FOUND');
      if (change === 'member') {
        f.member.workspaceMemberId = 'member';
        assert.equal((await f.call()).status, 401);
      }
      assert.deepEqual(await f.observe(), before);
    });
  }
}

for (const change of ["project_mode='archived'", "workspace_id='personal'"]) {
  test('10-09 project changes after listing: ' + change, pg, async t => {
    const f = await fixture(t);
    const before = await f.observe();
    const list = await f.send('/mcp', 'POST', rpc('tools/list'), f.authorization);
    assert.deepEqual(list.json().result.tools.map((tool: { name: string }) => tool.name), tools);
    await f.db.query('UPDATE design_projects SET ' + change + ' WHERE project_id=$1', [ref.projectId]);
    denied(await f.call(), 'INSUFFICIENT_SCOPE', 'FORBIDDEN', 'PROJECT_NOT_FOUND');
    assert.deepEqual(await f.observe(), before);
  });

  test('10-09 beforePost holds the project lock against a later change: ' + change, pg, async t => {
    const f = await fixture(t);
    const gate = barrier();
    f.control.beforePost = gate.pause;
    let update!: Promise<unknown>;
    const receipt = result(await gate.during(f.call(), async () => {
      update = f.db.query('UPDATE design_projects SET ' + change + ' WHERE project_id=$1', [ref.projectId]);
      await blocked(f, update, 'publish');
      assert.equal(f.store.attempts.length, 0);
    }));
    await update;
    await published(f, receipt.versionId);
    denied(await f.call(), 'INSUFFICIENT_SCOPE', 'FORBIDDEN', 'PROJECT_NOT_FOUND');
    await published(f, receipt.versionId);
  });

  test('10-09 project change wins the row lock: ' + change, pg, async t => {
    const f = await fixture(t);
    const before = await f.observe();
    let operation!: Promise<Reply>;
    await f.db.withTransaction(async tx => {
      await tx.query('UPDATE design_projects SET ' + change + ' WHERE project_id=$1', [ref.projectId]);
      operation = f.call();
      await blocked(f, operation, 'claim');
    });
    denied(await operation, 'FORBIDDEN', 'PROJECT_NOT_FOUND');
    assert.deepEqual(await f.observe(), before);
  });
}

for (const stage of ['authenticate', 'run', 'beforePost', 'unknown access', 'unknown at run', 'unknown beforePost']) {
  test('10-11 unavailable authority fails closed at ' + stage, pg, async t => {
    const f = await fixture(t);
    const before = await f.observe();
    if (stage === 'authenticate') f.amr.unavailable = true;
    if (stage === 'run' || stage === 'unknown at run') {
      const authenticate = f.credentials.authenticate;
      f.credentials.authenticate = async bearer => {
        const subject = await authenticate(bearer);
        if (stage === 'run') f.amr.unavailable = true;
        else f.member.effectiveWriteAccess = 'unknown';
        return subject;
      };
    }
    if (stage === 'beforePost') f.control.beforePost = async () => { f.amr.unavailable = true; };
    if (stage === 'unknown beforePost') f.control.beforePost = async () => { f.member.effectiveWriteAccess = 'unknown'; };
    if (stage === 'unknown access') f.member.effectiveWriteAccess = 'unknown';
    const reply = await f.call();
    if (stage === 'authenticate') assert.equal(reply.status, 503);
    denied(reply, 'AUTH_UNAVAILABLE');
    assert.deepEqual(await f.observe(), before);
  });
}

test('10-11 mounted Shelf returns backoff and permits one applied retry', pg, async t => {
  const f = await fixture(t);
  const before = await f.observe();
  f.control.fault = 'mounted';
  const error = denied(await f.call(), 'PROJECT_BUSY');
  assert.ok(error.retryable);
  assert.equal(error.retryAfterMs, 123);
  assert.deepEqual(await f.observe(), { ...before, attempts: 1 });
  assert.equal((await f.record()).state, 'not_applied');
  f.control.fault = '';
  await published(f, result(await f.call()).versionId, 2);
  assert.equal((await f.record()).generation, '2');
});

async function attest(f: Fixture, expired = false) {
  // Only the test-side reconciler may supply independent receipt evidence.
  const { revision, files } = await f.store.head();
  assert.equal(files[0]!.blobSha256, digest(f.input.content));
  await f.db.query(`UPDATE design_mcp_requests SET verified_key=request_key, verified_payload=payload_sha256,
    verified_generation=generation, verified_head=$1, replay_until=clock_timestamp()+$2::interval`,
  [revision, expired ? '-1 second' : '1 minute']);
}

test('10-12 expired owner cannot dispatch, complete or clear a recovered generation', pg, async t => {
  const f = await fixture(t);
  const subject = await f.credentials.authenticate(f.bearer);
  const binding = { ...subject, source: 'mcp', credentialKind: 'mcp', tool: write, action: 'project.write' } as const;
  const requests = f.deps.requests;
  const claim = await requests.claim(binding, f.input);
  assert.equal(claim.state, 'acquired');
  const { lease } = claim;
  // Simulate the crash after dispatch, before the app received any reply.
  await f.store.shelf.commitEntry({ ...f.input, projectId: f.store.projectId, baseRevision: '1',
    requestId: lease.key, beforePost: () => f.db.withTransaction(tx => requests.assertHeld(tx, lease)) });
  await f.db.query("UPDATE design_mcp_requests SET expires_at=clock_timestamp()-interval '1 second'");
  denied(await f.call(), 'RECONCILIATION_REQUIRED');
  denied(await f.call({ ...f.input, requestId: randomUUID() }), 'RECONCILIATION_REQUIRED');
  await attest(f);
  const fresh = await f.start({ ...f.deps, requests: createMcpRequests(f.db) });
  const gate = barrier();
  f.control.beforePost = gate.pause;
  const resumed = await gate.during(f.call(f.input, write, fresh), async () => {
    const current = await f.record();
    assert.deepEqual([current.generation, current.state], ['2', 'recovering']);
    assert.equal(f.store.attempts.length, 1);
  });
  const receipt = result(resumed);
  await assert.rejects(f.store.shelf.commitEntry({ ...f.input, projectId: f.store.projectId, baseRevision: '1',
    requestId: lease.key, beforePost: () => f.db.withTransaction(tx => requests.assertHeld(tx, lease)) }), pending);
  await assert.rejects(f.db.withTransaction(tx => requests.complete(tx, lease, receipt)), pending);
  await requests.fail(lease, { outcome: 'not_applied', code: 'PROJECT_BUSY' });
  await published(f, receipt.versionId, 2);
  assert.equal((await f.record()).generation, '2');
});

async function assertWarning(f: Fixture, state: 'unknown' | 'committed', code: string) {
  const row = await f.record();
  assert.deepEqual([row.state, row.failure_code], [state, code]);
  assert.equal(f.warning.mock.callCount(), 1);
  assert.deepEqual(f.warning.mock.calls[0]!.arguments[1], { projectId: ref.projectId, requestId: f.input.requestId,
    generation: row.generation, outcome: state, code });
}

for (const fault of ['lost', 'rollback', 'commit response', 'expired', 'successor']) {
  test('10-13 recover only with a durable completion or a verified live receipt: ' + fault, pg, async t => {
    const f = await fixture(t);
    const clean = { ...f.deps, requests: createMcpRequests(f.db) };
    if (fault === 'rollback') {
      const record = f.deps.recordSuccess;
      f.deps.recordSuccess = async (...args) => {
        await record(...args);
        throw new Error('private-upstream-error');
      };
    } else if (fault === 'commit response') {
      const transaction = f.deps.db.withTransaction;
      f.deps.db = { ...f.deps.db, async withTransaction(fn) {
        await transaction(fn);
        throw new Error('COMMIT acknowledgement lost');
      } };
    } else f.control.fault = 'lost';
    denied(await f.call(), 'RECONCILIATION_REQUIRED');
    const row = await f.record();
    const snapshot = await f.observe();
    assert.equal(snapshot.s, '2');
    const fresh = await f.start(clean);
    const retry = () => f.call(f.input, write, fresh);
    if (fault === 'commit response') {
      assert.deepEqual([row.state, row.failure_code], ['completed', null]);
      const replay = result(await retry());
      assert.equal(replay.idempotentReplay, true);
      assert.equal(f.warning.mock.callCount(), 0);
      return published(f, replay.versionId);
    }
    await assertWarning(f, fault === 'rollback' ? 'committed' : 'unknown', 'SERVICE_UNAVAILABLE');
    assert.deepEqual([snapshot.n, snapshot.r, snapshot.v, snapshot.events], [1, '1', 'v1', 0]);
    f.control.fault = '';
    denied(await retry(), 'RECONCILIATION_REQUIRED');
    assert.equal(f.warning.mock.callCount(), 1);
    await attest(f, fault === 'expired');
    if (fault === 'successor') {
      await f.store.memory.commit({ projectId: f.store.projectId, requestId: randomUUID(), baseRevision: '2',
        puts: [{ path: f.input.path, data: 'successor' }] });
      const successor = await f.store.head();
      assert.equal(successor.revision, '3');
      await f.db.query(`INSERT INTO design_project_versions (version_id,project_id,shelf_revision,source,
        created_by_app_user_id,created_by_member_id,files_manifest)
        VALUES ('v3','chain-10',3,'manual','actor','member',$1)`, [JSON.stringify(successor.files)]);
      await f.db.query(`UPDATE design_projects SET head_revision=3, current_version_id='v3' WHERE project_id=$1`, [ref.projectId]);
    }
    if (fault === 'expired' || fault === 'successor') {
      const before = await f.observe();
      denied(await retry(), 'RECONCILIATION_REQUIRED');
      await assertWarning(f, 'unknown', 'SERVICE_UNAVAILABLE');
      assert.deepEqual(await f.observe(), before);
      return;
    }
    await published(f, result(await retry()).versionId, 2);
    const completed = await f.record();
    assert.deepEqual([completed.generation, completed.failure_code, f.warning.mock.callCount()], ['2', null, 1]);
  });
}

// Only the version service can freeze the physical project, suppress the orphan
// and register an independent maintenance restore. Simulate its *postconditions*.
async function restoredBaseline(f: Fixture): Promise<FrozenRestore> {
  const { memory, projectId } = f.store;
  const operationId = 'mcp-v1-restore-' + randomUUID();
  const row = await f.record();
  const { revision } = await memory.commit({ projectId, baseRevision: '2', requestId: operationId,
    puts: [{ path: f.input.path, data: 'old' }] });
  assert.equal(revision, '3');
  memory.lockProject(projectId);
  memory.purgeRevision(projectId, '2');
  await f.db.query(`INSERT INTO design_project_versions
    (version_id,project_id,shelf_revision,source,restored_from_version_id,request_id,
     created_by_app_user_id,created_by_member_id,files_manifest)
    SELECT 'v3',project_id,3,'restore',version_id,$1,'maintenance','operator',files_manifest
      FROM design_project_versions WHERE version_id='v1'`, [operationId]);
  await f.db.query("UPDATE design_projects SET head_revision=3,current_version_id='v3' WHERE project_id='chain-10'");
  return { operationId, shelfProjectId: projectId, requestKey: row.request_key as string, generation: '1',
    baseRevision: '1', orphanRevision: '2', restoredRevision: '3', entrySha256: digest(f.input.content),
    frozen: true, orphanIsolated: true, replayDisabled: true };
}

async function revokedWrite(t: TestContext, change: string) {
  const f = await fixture(t, 'index.html', true);
  const before = await f.observe();
  const gate = barrier();
  f.control.accepted = gate.pause;
  const reply = await gate.during(f.call(), async () => {
    assert.equal((await f.store.head()).revision, '2');
    await invalidate(f, change);
  });
  assert.equal(denied(reply, 'RECONCILIATION_REQUIRED').retryable, false);
  const after = await f.observe();
  assert.deepEqual(after, { ...before, s: '2', physicalHash: digest(f.input.content), attempts: 1, effects: 1 });
  const row = await f.record();
  assert.deepEqual([row.state, row.generation, row.design_revision, row.shelf_revision], ['committed', '1', '1', '2']);
  assert.equal(row.failure_code, change === 'member' ? 'WORKSPACE_FORBIDDEN' : 'UNAUTHORIZED');
  await assertWarning(f, 'committed', row.failure_code);
  denied(await f.call(), 'UNAUTHORIZED', 'WORKSPACE_FORBIDDEN');
  assert.deepEqual(await f.observe(), after);
  t.diagnostic(JSON.stringify({ verdict: 'UNRESOLVED', change, before, after, observedAt: new Date().toISOString(),
    state: row.state, generation: row.generation, failure: row.failure_code }));
  const incident = { projectId: ref.projectId, requestId: f.input.requestId, generation: '1' };
  return { f, incident, row };
}

for (const change of ['member', 'revoke', 'expire']) {
  test('10-14 isolate until independent recovery / ' + change, pg, async t => {
    const { f, incident, row } = await revokedWrite(t, change);
    const shelf = f.store.memory;
    const diagnosis = await inspectMcpIncident(f.db, shelf, incident);
    assert.deepEqual(diagnosis, { state: 'committed', failureCode: row.failure_code, designHead: '1',
      physicalHead: '2', orphanRevision: '2', successRecorded: false });
    assert.deepEqual(await f.record(), row);
    await assert.rejects(closeMcpIncident(f.db, shelf, incident, async () => null), pending);
    if (change !== 'member') {
      const fresh = { authorization: 'Bearer ' + (await f.issue()).bearer };
      denied(await f.call({ ...f.input, requestId: randomUUID() }, write, f.send, fresh), 'RECONCILIATION_REQUIRED');
      assert.equal((await f.rest('/file?filePath=index.html')).text, 'old');
    }
    const proof = await restoredBaseline(f);
    const save = () => f.rest('/snapshot', { requestId: randomUUID(), expectedRevision: '3',
      puts: [{ path: 'index.html', content: 'owner edit' }] });
    if (change !== 'member') assert.equal((await save()).json().error.code, 'RECONCILIATION_REQUIRED');
    const close = () => closeMcpIncident(f.db, shelf, incident, async () => proof);
    assert.deepEqual((await Promise.all([close(), close()])).sort(), ['already_closed', 'closed']);
    const saved = await f.record();
    assert.deepEqual([saved.state, saved.failure_code, saved.shelf_revision, saved.design_revision,
      saved.recovery_operation_id, saved.recovery_version_id], ['quarantined', row.failure_code, '2', '1', proof.operationId, 'v3']);
    const recovered = await f.observe();
    assert.deepEqual(recovered, { n: 2, r: '3', v: 'v3', h: digest('old'), s: '3', physicalHash: digest('old'),
      attempts: 1, effects: 1, events: 0 });
    assert.equal((await f.db.query('SELECT 1 FROM design_mcp_usage')).rowCount, 0);
    assert.equal((await f.db.query('SELECT 1 FROM design_project_versions WHERE shelf_revision=2')).rowCount, 0);
    t.diagnostic(JSON.stringify({ verdict: 'RESTORED_WITH_VERSION_SERVICE_FIXTURE', change, recovered }));
    shelf.unlockProject(f.store.projectId);
    denied(await f.call(), 'UNAUTHORIZED', 'WORKSPACE_FORBIDDEN');
    // Reestablish browser access only after testing that closure did not restore membership.
    if (change === 'member') {
      f.member.workspaceMemberId = 'member';
      denied(await f.call(), 'REQUEST_CONFLICT', 'UNAUTHORIZED');
    }
    const access = { authorization: 'Bearer ' + (await f.issue()).bearer };
    denied(await f.call(f.input, write, f.send, access), 'REQUEST_CONFLICT');
    assert.equal((await f.rest('/agent-changes', { requestId: randomUUID(), shelfRevision: '2' })).json().error.code,
      'REQUEST_CONFLICT');
    assert.equal((await save()).status, 200);
    assert.equal((await f.rest('/file?filePath=index.html')).text, 'owner edit');
    const next = { ...f.input, expectedRevision: '4', requestId: randomUUID(), content: 'new authorized edit' };
    assert.equal(result(await f.call(next, write, f.send, access)).revision, '5');
    assert.deepEqual((await f.db.query('SELECT request_id FROM design_mcp_usage')).rows, [{ request_id: next.requestId }]);
    assert.equal(await close(), 'already_closed');
    assert.deepEqual(await f.record(), saved);
  });
}

test('10-14 maintenance restore may canonicalize a legacy digest but must preserve all other metadata', pg, async t => {
  const { f, incident } = await revokedWrite(t, 'revoke');
  const proof = await restoredBaseline(f);
  const close = () => closeMcpIncident(f.db, f.store.memory, incident, async () => proof);
  await f.db.query(`UPDATE design_project_versions
    SET files_manifest=jsonb_set(files_manifest, '{0,blobSha256}', to_jsonb($1::text))
    WHERE version_id='v1'`, ['"sha256:' + digest('old') + '"']);
  await f.db.query(`UPDATE design_project_versions
    SET files_manifest=jsonb_set(files_manifest, '{0,unexpected}', 'true') WHERE version_id='v3'`);
  await assert.rejects(close(), pending);
  await f.db.query("UPDATE design_project_versions SET files_manifest=files_manifest #- '{0,unexpected}' WHERE version_id='v3'");
  assert.equal(await close(), 'closed');
});

test('10-14 conflicting evidence, stale generation or a later head cannot lift the fence', pg, async t => {
  const { f, incident } = await revokedWrite(t, 'revoke');
  const unavailable = { listFiles: async () => { throw new Error('private-upstream-error'); } };
  assert.equal((await inspectMcpIncident(f.db, unavailable, incident)).physicalHead, null);
  const proof = await restoredBaseline(f);
  await assert.rejects(closeMcpIncident(f.db, unavailable, incident, async () => proof), pending);
  const close = (patch: Partial<typeof proof> = {}, generation = '1') =>
    closeMcpIncident(f.db, f.store.memory, { ...incident, generation }, async () => ({ ...proof, ...patch }));
  await assert.rejects(close({}, '2'), pending);
  await assert.rejects(closeMcpIncident(f.db, f.store.memory, incident, async () => {
    throw new Error('private-upstream-error');
  }), pending);
  await assert.rejects(closeMcpIncident(f.db, {
    async listFiles(input) {
      const page = await f.store.memory.listFiles(input);
      if (input.revision) page.files[0]!.blobSha256 = digest('wrong');
      return page;
    },
  }, incident, async () => proof), pending);
  for (const patch of [{ operationId: 'other' }, { shelfProjectId: 'other' }, { requestKey: 'other' },
    { generation: '2' }, { baseRevision: '2' }, { orphanRevision: '3' }, { restoredRevision: '4' },
    { entrySha256: digest('wrong') }, { frozen: false }, { orphanIsolated: false }, { replayDisabled: false }]) {
    await assert.rejects(close(patch), pending);
  }
  await assert.rejects(closeMcpIncident(f.db, f.store.memory, incident, async () => null), pending);
  await f.db.query(`INSERT INTO design_mcp_usage VALUES ('chain-10',$1,'bad','mcp','design_write_entry',
    'actor','team','member','success',now())`, [incident.requestId]);
  await assert.rejects(close(), pending);
  await f.db.query('DELETE FROM design_mcp_usage WHERE request_id=$1', [incident.requestId]);
  await f.db.query("UPDATE design_project_versions SET created_by_member_id='member' WHERE version_id='v3'");
  await assert.rejects(close(), pending);
  await f.db.query("UPDATE design_project_versions SET created_by_member_id='operator',files_manifest='[]' WHERE version_id='v3'");
  await assert.rejects(close(), pending);
  await f.db.query(`UPDATE design_project_versions SET files_manifest=(SELECT files_manifest FROM design_project_versions
    WHERE version_id='v1') WHERE version_id='v3'`);
  f.store.memory.unlockProject(f.store.projectId);
  await f.store.memory.commit({ projectId: f.store.projectId, baseRevision: '3', requestId: randomUUID(), puts: [] });
  await assert.rejects(close(), pending);
  assert.equal((await f.record()).state, 'committed');
  const blocked = await f.rest('/snapshot', { requestId: randomUUID(), expectedRevision: '3' });
  assert.equal(blocked.json().error.code, 'RECONCILIATION_REQUIRED');
});

test('10-14 inverse order: publication holds the PAT through commit before revocation', pg, async t => {
  const f = await fixture(t);
  const gate = barrier();
  const record = f.deps.recordSuccess;
  f.deps.recordSuccess = async (...args) => { await record(...args); await gate.pause(); };
  let revoke!: ReturnType<Fixture['revoke']>;
  const receipt = result(await gate.during(f.call(), async () => {
    revoke = f.revoke();
    await blocked(f, revoke, 'revoke');
    assert.equal((await f.observe()).events, 0);
  }));
  assert.ok((await revoke).token.revokedAt);
  await published(f, receipt.versionId);
  assert.equal((await f.call()).status, 401);
  assert.equal((await f.call({}, read)).status, 401);
});

test('10-06/15 historical preview and a published share stay pinned across a successful write', pg, async t => {
  const f = await fixture(t);
  const publication = await f.rest('/publication', { action: 'publish' });
  assert.equal(publication.status, 200);
  const asset = '/p/' + publication.json().publication.publicToken + '/v1/index.html';
  const share = () => f.send(asset, 'GET', undefined, { host: 'preview.test' });
  assert.equal((await share()).text, 'old');
  const receipt = result(await f.call());
  await published(f, receipt.versionId);
  assert.equal((await share()).text, 'old');
  assert.equal((await f.rest('/file?filePath=index.html&versionId=v1')).text, 'old');
  const latest = await f.rest('/file?filePath=index.html');
  assert.equal(latest.headers['x-design-revision'], '2');
  assert.equal(digest(latest.text), digest(f.input.content));
});

test('10-15 unresolved head fences HTTP, internal and external writers even with the endpoint off', pg, async t => {
  const f = await fixture(t);
  f.control.fault = 'lost';
  denied(await f.call(), 'RECONCILIATION_REQUIRED');
  const before = await f.observe();
  assert.deepEqual([before.r, before.s, before.events], ['1', '2', 0]);
  const next = { ...f.input, requestId: randomUUID() };
  denied(await f.call(next), 'RECONCILIATION_REQUIRED');
  denied(await f.call({ ...next, expectedRevision: '2' }), 'RECONCILIATION_REQUIRED');
  const session = (await f.db.query('SELECT id, credential_revision FROM design_auth_sessions WHERE app_user_id=$1',
    ['actor'])).rows[0]!;
  const builtin = f.integration.bindBuiltinTool({ ...ref, workspaceMemberId: 'member', appUserId: 'actor',
    authUserId: 'subject', credentialId: session.id, credentialRevision: session.credential_revision,
    source: 'builtin', credentialKind: 'session', tool: 'save', action: 'project.write' }, () => true);
  // mount authorizes a host callback. Exercise both modes with a host that
  // reads through Design and attempts writeback of the unregistered receipt.
  for (const access of ['ro', 'rw'] as const) {
    const mounted = await builtin.mount(access, async (grant, mode) => {
      assert.equal(mode, access);
      assert.equal(grant.context.workspaceId, ref.workspaceId);
      assert.equal(grant.context.workspaceMemberId, 'member');
      if (mode === 'rw') {
        await assert.rejects(builtin.writeback({ db: f.db, shelf: f.store.memory },
          { ...ref, requestId: randomUUID(), shelfRevision: '2' }), pending);
      }
      return f.rest('/file?filePath=index.html');
    });
    assert.deepEqual([mounted.status, mounted.headers['x-design-revision'], mounted.text], [200, '1', 'old']);
  }
  for (const client of [f.send, f.off]) {
    for (const [suffix, payload] of [
      ['/snapshot', { source: 'manual', expectedRevision: '1' }],
      ['/snapshot', { source: 'visual', expectedRevision: '2' }],
      ['/versions/v1/restore', { expectedRevision: '1' }],
      ['/agent-changes', { shelfRevision: '2' }],
      ['/agent-changes', { shelfRevision: '1' }],
    ] as const) {
      const reply = await f.rest(suffix, { requestId: randomUUID(), ...payload }, client);
      assert.equal(reply.status, 409);
      assert.equal(reply.json().error.code, 'RECONCILIATION_REQUIRED');
    }
    const state = (await f.rest('/state', undefined, client)).json();
    assert.deepEqual([state.headRevision, state.currentVersionId, state.versionCount], ['1', 'v1', 1]);
    assert.equal((await f.rest('/versions', undefined, client)).json().length, 1);
    assert.equal((await f.rest('/file?filePath=index.html', undefined, client)).text, 'old');
    const html = await f.rest('/export?format=html', undefined, client);
    assert.equal(html.status, 200);
    assert.ok(html.text.includes('old') && !html.text.includes(f.input.content));
  }
  const fork = await f.rest('/fork', { requestId: randomUUID() });
  assert.equal(fork.status, 201);
  assert.equal(fork.json().filesManifest[0].blobSha256, digest('old'));
  const publication = await f.rest('/publication', { action: 'publish' });
  assert.equal(publication.json().publication.sourceRevision, '1');
  const share = await f.send('/p/' + publication.json().publication.publicToken + '/v1/index.html',
    'GET', undefined, { host: 'preview.test' });
  assert.equal(share.status, 200);
  assert.ok(share.text === 'old' && !share.text.includes(f.input.content));
  assert.equal(result(await f.call({}, read)).content, 'old');
  const subject = await f.credentials.authenticate(f.bearer);
  const entryTool = f.integration.bindTool({ ...subject, action: 'project.write', credentialKind: 'mcp',
    source: 'mcp', tool: write }, f.credentials.resolveCredential);
  for (const mode of ['ro', 'rw'] as const) {
    await assert.rejects(entryTool.mount(mode, async () => assert.fail('MCP must not attach a mount')),
      { code: 'INSUFFICIENT_SCOPE' });
  }
  assert.equal((await f.record()).state, 'unknown');
  assert.deepEqual(await f.observe(), before);
});

test('10-15 POST /move carries only registered history and keeps the write fence at the destination', pg, async t => {
  const f = await fixture(t);
  f.control.fault = 'lost';
  denied(await f.call(), 'RECONCILIATION_REQUIRED');
  const before = await f.observe();
  assert.deepEqual([before.r, before.s], ['1', '2']);
  const moved = await f.rest('/move', { destinationWorkspaceId: 'personal', requestId: randomUUID() });
  assert.equal(moved.status, 200);
  assert.equal(moved.json().workspaceId, 'personal');
  assert.equal((await f.rest('/state')).status, 404);
  const headers = { ...f.headers, 'x-od-workspace-id': 'personal', 'x-od-workspace-member-id': 'owner' };
  for (const send of [f.send, f.off]) {
    const state = (await send(api + '/state', 'GET', undefined, headers)).json();
    assert.deepEqual([state.versionCount, state.currentVersionId, state.headRevision], [1, 'v1', '1']);
    const entry = await send(api + '/file?filePath=index.html', 'GET', undefined, headers);
    assert.deepEqual([entry.headers['x-design-revision'], entry.text], ['1', 'old']);
    const save = await send(api + '/snapshot', 'POST', {
      source: 'manual', expectedRevision: '1', requestId: randomUUID(),
    }, headers);
    assert.equal(save.status, 409);
    assert.equal(save.json().error.code, 'RECONCILIATION_REQUIRED');
  }
  assert.equal((await f.record()).state, 'unknown');
  assert.deepEqual(await f.observe(), before);
});

for (const fault of ['missing', 'foreign', 'jump', 'sibling', 'page', 'digest']) {
  test('10-16 malformed Shelf evidence is not a publication: ' + fault, pg, async t => {
    const f = await fixture(t);
    const before = await f.observe();
    f.control.fault = fault;
    denied(await f.call(), 'RECONCILIATION_REQUIRED');
    denied(await f.call(), 'RECONCILIATION_REQUIRED');
    await assertWarning(f, 'unknown', fault === 'digest' ? 'RECONCILIATION_REQUIRED' : 'SHELF_UNAVAILABLE');
    assert.deepEqual(await f.observe(), { ...before, s: '2', physicalHash: digest(f.input.content), attempts: 1, effects: 1 });
  });
}

test('10-17 entry scripts stay inert on /file and private preview bytes stay off the app origin', pg, async t => {
  const f = await fixture(t);
  f.input.content = '<p>new</p><script>document.body.dataset.executed = "yes"</script>';
  const { versionId } = result(await f.call());
  await published(f, versionId);
  const file = await f.rest('/file?filePath=index.html');
  assert.equal(file.status, 200);
  assert.equal(digest(file.text), digest(f.input.content));
  assert.equal(file.headers['x-content-type-options'], 'nosniff');
  assert.equal(file.headers['content-security-policy'], "sandbox; default-src 'none'");
  const ticket = await f.rest('/preview-token', { versionId, path: f.input.path });
  assert.equal(ticket.status, 200);
  const target = new URL(ticket.json().url);
  assert.equal(target.origin, 'https://preview.test');
  assert.equal((await f.send(target.pathname)).status, 404);
  const preview = await f.send(target.pathname, 'GET', undefined, { host: target.host });
  assert.equal(preview.status, 200);
  assert.equal(digest(preview.text), digest(f.input.content));
  assert.equal(preview.headers['x-content-type-options'], 'nosniff');
  // Direct preview-host navigation has an opaque origin. The editor's stricter
  // script-disabled srcdoc is exercised with this same sample in Chromium.
  const csp = String(preview.headers['content-security-policy']);
  assert.match(csp, /(?:^|;\s*)sandbox\b/);
  assert.doesNotMatch(csp, /allow-same-origin/);
});

test('10-17 strict wire input and multibyte byte limits precede claim and Shelf dispatch', pg, async t => {
  const f = await fixture(t);
  const before = await f.observe();
  for (const patch of [
    { projectId: 'other' }, { workspaceId: 'personal' }, { credentialId: 'other' }, { source: 'manual' },
    { authUserId: 'other' }, { scopes }, { shelfRevision: '2' }, { blobRefs: [] }, { deletes: [] },
    { requestId: 'bad' }, { expectedRevision: 1 }, { expectedRevision: '01' }, { expectedRevision: '9223372036854775808' },
    { content: '' }, { content: '\ud800' }, { content: 'x\0' },
    ...['../index.html', '/index.html', 'dir//index.html', 'x\\a.html', 'other.md', 'https://x/a.html'].map(path => ({ path })),
  ]) denied(await f.call({ ...f.input, ...patch }), 'INVALID_ARGUMENT');
  const content = '😀'.repeat(65536);
  assert.equal(Buffer.byteLength(content), 262144);
  denied(await f.call({ ...f.input, content: content + 'x' }), 'PAYLOAD_TOO_LARGE');
  assert.deepEqual(await f.observe(), before);
  assert.equal((await f.db.query('SELECT 1 FROM design_mcp_requests')).rowCount, 0);
  f.input.content = content;
  await published(f, result(await f.call()).versionId);
});

test('10-11/13 a recovery hit by a mount retains 423 backoff and the original fence', pg, async t => {
  const f = await fixture(t);
  f.control.fault = 'lost';
  denied(await f.call(), 'RECONCILIATION_REQUIRED');
  await attest(f);
  f.control.fault = 'mounted';
  const busy = denied(await f.call(), 'PROJECT_BUSY');
  assert.equal(busy.retryable, true);
  assert.equal(busy.retryAfterMs, 123);
  const row = await f.record();
  assert.deepEqual([row.state, row.generation], ['unknown', '2']);
  denied(await f.call({ ...f.input, requestId: randomUUID() }), 'RECONCILIATION_REQUIRED');
  assert.equal((await f.observe()).effects, 1);
  await attest(f);
  f.control.fault = '';
  await published(f, result(await f.call()).versionId, 3);
});

test('10-10 a publication waiting on the PAT lock checks wall time after the wait', pg, async t => {
  const f = await fixture(t);
  let operation!: Promise<Reply>;
  await f.db.withTransaction(async tx => {
    await tx.query('SELECT credential_id FROM design_mcp_credentials FOR UPDATE');
    operation = f.call();
    await blocked(f, operation, 'publish');
    await tx.query(`UPDATE design_mcp_credentials SET created_at=statement_timestamp()-interval '1 hour',
      expires_at=statement_timestamp()`);
  });
  denied(await operation, 'RECONCILIATION_REQUIRED');
  assert.equal((await f.record()).failure_code, 'UNAUTHORIZED');
  const { n, r, s, effects, events } = await f.observe();
  assert.deepEqual([n, r, s, effects, events], [1, '1', '2', 1, 0]);
  t.diagnostic('10-14 UNRESOLVED: expiry during final lock wait, Design=1 Shelf=2');
  const proof = await restoredBaseline(f);
  const incident = { projectId: ref.projectId, requestId: f.input.requestId, generation: '1' };
  assert.equal(await closeMcpIncident(f.db, f.store.memory, incident, async () => proof), 'closed');
  const after = await inspectMcpIncident(f.db, f.store.memory, incident);
  assert.deepEqual([after.state, after.designHead, after.physicalHead, after.successRecorded],
    ['quarantined', '3', '3', false]);
});

// Use the production factory, including admission and the real usage migration, as
// soon as F is present. The configured origin is only an HTTP Host on loopback.
// No network fallback: fetch is intercepted by the AMR fixture above.
test('10-01/04/05/06/07 F runtime enforces admission and accounts once through a reconnect',
  { ...pg, skip: !hasHandlers ? 'F pending (src/mcp/handlers.ts)' : pg.skip }, async t => {
    const f = await fixture(t);
    const appOrigin = deploymentOrigin('cloud');
    const headers = { host: new URL(appOrigin).host, origin: appOrigin };
    const runtime = createRuntimeFromEnv({ ...f.env, APP_PUBLIC_ORIGIN: appOrigin,
      SHELF_BASE_URL: 'https://shelf.invalid', DESIGN_EXTERNAL_MCP_PROJECT_IDS: ref.projectId });
    f.beforeDrop.push(runtime.close);
    const { design } = runtime;
    assert.ok(design?.mcp);
    const gate = barrier();
    t.mock.method(design.shelf, 'commitEntry', f.store.shelf.commitEntry);
    t.mock.method(design.shelf, 'listFiles', f.store.shelf.listFiles);
    t.mock.method(design.shelf, 'readFileStream', async (input: Parameters<ShelfClient['readFileStream']>[0]) => {
      await gate.pause();
      if (f.control.fault === 'not_found') throw new ShelfError(404, 'not_found', 'private-upstream-error');
      if (f.control.fault === 'purged') throw new ShelfError(410, 'gone', 'private-upstream-error');
      return f.store.memory.readFileStream(input);
    });
    const session = authRoutes({ ...f.env, APP_PUBLIC_ORIGIN: appOrigin });
    f.beforeDrop.push(() => session.close());
    const send = await listen(t, createApp('https://preview.test',
      { postgres: undefined, redis: undefined, storage: undefined }, design, { ...session, close: async () => {} }));
    const outside = await f.credentials.create(f.manager, { projectId: 'other', scopes });
    const excluded = await send('/mcp', 'POST', rpc('tools/list'), { ...headers, authorization: 'Bearer ' + outside.bearer });
    assert.equal(excluded.status, 403);
    let access = { ...headers, ...f.authorization };
    if (hasManagement) {
      const issued = await send(api + '/mcp-tokens', 'POST', { scopes }, { ...headers, ...f.headers });
      assert.equal(issued.status, 201);
      access = { ...headers, authorization: 'Bearer ' + issued.json().bearer };
    }
    const call = (name: string, args = {}) => f.call(args, name, send, access);
    const initial = result(await call('design_get_state'));
    assert.equal(initial.currentVersionId, 'v1');
    const old = await gate.during(call(read), async () => {
      assert.equal(result(await call(write, f.input)).idempotentReplay, false);
    });
    assert.deepEqual(result(old), { projectId: ref.projectId, path: f.input.path, content: 'old', revision: '1', versionId: 'v1' });
    const replay = result(await call(write, f.input));
    assert.equal(replay.idempotentReplay, true);
    const current = result(await call(read));
    assert.equal(current.versionId, replay.versionId);
    assert.equal(digest(current.content), digest(f.input.content));
    const state = result(await call('design_get_state'));
    assert.deepEqual([state.versionCount, state.currentVersionId, state.headRevision], [2, replay.versionId, '2']);
    assert.deepEqual((await f.db.query(`SELECT project_id,request_id,version_id,source,tool,app_user_id,
      workspace_id,workspace_member_id,outcome FROM design_mcp_usage`)).rows, [{
      project_id: ref.projectId, request_id: f.input.requestId, version_id: replay.versionId,
      source: 'mcp', tool: write, app_user_id: 'actor', workspace_id: 'team', workspace_member_id: 'member', outcome: 'success',
    }]);
    assert.deepEqual([(await f.observe()).attempts, f.control.effects], [1, 1]);
    // Shelf advances a second time but loses its reply. Both real F tools must
    // stay on the last registered revision even when the physical head is newer.
    const unregistered = { ...f.input, requestId: randomUUID(), expectedRevision: '2', content: 'unregistered' };
    f.control.fault = 'lost';
    denied(await call(write, unregistered), 'RECONCILIATION_REQUIRED');
    const head = await f.store.head();
    assert.equal(head.revision, '3');
    assert.equal(head.files[0]!.blobSha256, digest(unregistered.content));
    assert.deepEqual(result(await call('design_get_state')), state);
    assert.deepEqual(result(await call(read)), current);
    assert.equal((await f.db.query('SELECT 1 FROM design_mcp_usage')).rowCount, 1);
    for (const fault of ['not_found', 'purged']) {
      f.control.fault = fault;
      denied(await call(read), 'REVISION_GC_PURGED');
    }
    await f.db.query("UPDATE design_projects SET current_version_id=NULL WHERE project_id='chain-10'");
    denied(await call(read), 'VERSION_NOT_FOUND');
  });

test('unified MCP pins its HTTPS origin and requires the session resolver', async t => {
  const config = {
    NODE_ENV: 'test', AUTH_MODE: 'oidc', DATABASE_URL: 'postgres://localhost/unused',
    SHELF_BASE_URL: 'https://shelf.invalid', AMR_API_INTERNAL_URL: 'https://amr.test',
    OPENDESIGN_INTERNAL_API_TOKEN: randomToken(), DESIGN_EXTERNAL_MCP_ENABLED: 'true',
    DESIGN_EXTERNAL_MCP_PROJECT_IDS: ref.projectId, APP_PUBLIC_ORIGIN: origin,
    DESIGN_EXTERNAL_MCP_PUBLIC_ORIGIN: origin,
  };
  const unified = { ...config, OPENGAME_INTERNAL_BASE_URL: 'https://host.test', OPENGAME_SESSION_RESOLVE_TOKEN: randomToken() };
  t.mock.method(console, 'error', () => {});
  for (const env of [config, { ...unified, DESIGN_EXTERNAL_MCP_ENABLED: 'false' },
    { ...unified, DESIGN_EXTERNAL_MCP_PUBLIC_ORIGIN: '' }, { ...unified, APP_PUBLIC_ORIGIN: 'https://other.test' },
    ...['http://design.test', origin + '/', origin + '/path', origin + '?query', origin + '#fragment']
      .map(value => ({ ...unified, APP_PUBLIC_ORIGIN: value, DESIGN_EXTERNAL_MCP_PUBLIC_ORIGIN: value })),
  ]) {
    const runtime = createRuntimeFromEnv(env);
    t.after(runtime.close);
    assert.ok(runtime.design);
    assert.equal(runtime.design.mcp, undefined);
  }
});

test('unified MCP uses browser sessions for management and a project bearer for Streamable HTTP', pg, async t => {
  const f = await fixture(t);
  const amr = globalThis.fetch;
  const host = 'https://host.test';
  let lookups = 0;
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init: RequestInit) => {
    if (url !== host + '/api/internal/session/resolve') return amr(url, init);
    lookups++;
    const payload = JSON.parse(String(init.body));
    if (payload.cookie !== f.headers.cookie) return Response.json({ authenticated: false }, { status: 401 });
    return Response.json({ authenticated: true, mode: 'oidc', sessionId: 'test', credentialRevision: '1',
      activeWorkspaceId: ref.workspaceId, user: f.identity, workspaces: [f.member] });
  });
  const env = { ...f.env, OIDC_CLIENT_SECRET: '', OPENGAME_INTERNAL_BASE_URL: host,
    OPENGAME_SESSION_RESOLVE_TOKEN: randomToken(), DESIGN_EXTERNAL_MCP_PUBLIC_ORIGIN: origin,
    SHELF_BASE_URL: 'https://shelf.invalid', DESIGN_EXTERNAL_MCP_PROJECT_IDS: ref.projectId };
  const probes = { postgres: undefined, redis: undefined, storage: undefined };
  const path = '/api/design/mcp';
  const manage = api + '/mcp-tokens';
  const off = createRuntimeFromEnv({ ...env, DESIGN_EXTERNAL_MCP_ENABLED: 'false' });
  f.beforeDrop.push(off.close);
  const disabled = await listen(t, createApp('https://preview.test', probes, off.design));
  assert.equal((await disabled(path, 'POST', rpc('tools/list'))).status, 404);
  assert.equal((await disabled(manage, 'POST', { scopes }, f.headers)).status, 404);
  const runtime = createRuntimeFromEnv(env);
  f.beforeDrop.push(runtime.close);
  assert.ok(runtime.design?.mcp);
  const shelf = runtime.design.shelf;
  t.mock.method(shelf, 'commitEntry', f.store.shelf.commitEntry);
  t.mock.method(shelf, 'listFiles', f.store.shelf.listFiles);
  const send = await listen(t, createApp('https://preview.test', probes, runtime.design));
  assert.equal((await send('/mcp', 'POST', rpc('tools/list'), f.authorization)).status, 404);
  assert.equal((await send(path, 'GET')).status, 405);
  assert.equal((await send(path, 'POST', rpc('tools/list'), f.headers)).headers['www-authenticate'], 'Bearer');
  assert.equal((await send(path, 'POST', rpc('tools/list'), { ...f.authorization, host: 'other.test' })).status, 403);
  assert.equal(lookups, 0);
  assert.equal((await send(manage, 'POST', { scopes }, f.authorization)).status, 401);
  assert.equal((await send(manage, 'POST', { scopes }, { ...f.headers, origin: host })).status, 403);
  assert.equal((await send(manage, 'GET', undefined, { ...f.headers, referer: host })).status, 403);
  assert.equal((await send(manage.replace(ref.projectId, 'other'), 'POST', { scopes }, f.headers)).status, 404);
  const issue = await send(manage, 'POST', { scopes }, f.headers);
  assert.equal(issue.status, 201);
  const { token, bearer } = issue.json();
  const access = { authorization: 'Bearer ' + bearer };
  const before = lookups;
  const init = await send(path, 'POST', rpc('initialize', {
    clientInfo: { name: 'test', version: '1' }, capabilities: {}, protocolVersion: '2025-06-18',
  }), access);
  assert.equal(init.json().result.serverInfo.name, 'opendesign');
  const list = await send(path, 'POST', rpc('tools/list'), access);
  assert.deepEqual(list.json().result.tools.map((tool: { name: string }) => tool.name), tools);
  const state = result(await send(path, 'POST', rpc('tools/call', { name: tools[0] }), access));
  assert.equal(state.currentVersionId, 'v1');
  const submit = () => send(path, 'POST', rpc('tools/call', { name: write, arguments: f.input }), access);
  const saved = result(await submit());
  assert.equal(saved.idempotentReplay, false);
  assert.deepEqual(result(await submit()), { ...saved, idempotentReplay: true });
  const registered = await f.observe();
  assert.deepEqual([registered.v, registered.n, registered.r, registered.attempts], [saved.versionId, 2, '2', 1]);
  assert.equal(lookups, before);
  assert.equal((await send(manage + '/' + token.credentialId, 'DELETE', undefined, f.headers)).status, 200);
  assert.equal((await send(path, 'POST', rpc('tools/list'), access)).status, 401);
  assert.equal((await submit()).status, 401);
  assert.deepEqual(await f.observe(), registered);
});
