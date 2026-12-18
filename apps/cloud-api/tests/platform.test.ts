import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, request, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Client, Pool } from 'pg';
import { createApp } from '../src/app.js';
import { AuthError, randomToken } from '../src/auth/common.js';
import { createDesignIntegration } from '../src/auth/integration.js';
import { configuredPlatform, platformBoundary } from '../src/auth/platform.js';
import { platformVerifier, type PlatformConfig } from '../src/auth/platform-assertion.js';
import { livePlatformIdentity, type CheckPlatformSource } from '../src/auth/platform-session.js';
import { authRoutes } from '../src/auth/routes.js';
import { postgresSessions } from '../src/auth/session.js';
import { migrate } from '../src/db/migrate.js';
import { createPgDatabase } from '../src/db/types.js';
import { createRuntimeAuthorizer } from '../src/runtime.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const database = process.env.TEST_DATABASE_URL;
const now = Math.floor(Date.now() / 1000);
const origin = 'http://127.0.0.1:4500';
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const config: PlatformConfig = { partition: 'local', localOrigin: origin, keys: [{
  kid: 'local', start: now - 1000, end: now + 1000, spki: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
}] };
const hash = (value: Buffer | string) => createHash('sha256').update(value).digest('base64url');
const sid = hash(randomToken());
const sessionPath = '/auth/session';
const header = 'x-od-design-assertion';
const jose = { typ: 'od-design-test+jwt', alg: 'EdDSA', kid: 'local' };

function jws(payload: string, protectedHeader = JSON.stringify(jose)) {
  const data = Buffer.from(protectedHeader).toString('base64url') + '.' + Buffer.from(payload).toString('base64url');
  return data + '.' + sign(null, Buffer.from(data), privateKey).toString('base64url');
}

function signed(target = sessionPath, patch: Record<string, unknown> = {}, body?: object,
  extra: Record<string, string> = {}, method = body ? 'POST' : 'GET') {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body ? JSON.stringify(body) : '');
  const headers: Record<string, string> = { ...(body && { 'content-type': 'application/json', origin }), ...extra };
  const values = ['content-type', 'x-od-workspace-id', 'x-od-workspace-member-id', 'x-archive-upload-token',
    'x-od-console-intent', 'range', 'if-match', 'if-none-match', 'idempotency-key'].map(k => headers[k] ?? '');
  const claims = {
    iss: 'od-platform:local:design', aud: 'open-design:local:cloud-api', iat: now, exp: now + 30,
    jti: randomUUID(), sub: 'alice', wid: 'team', mid: headers['x-od-workspace-member-id'] ?? '', sid,
    role: 'editor', scopes: ['projects:read', 'projects:write'], method, target, origin: headers.origin ?? '',
    body: hash(bytes), headers: hash(JSON.stringify(values)), ...patch,
  };
  headers[header] = jws(JSON.stringify(claims));
  return { target, method, headers, bytes, claims };
}

async function listen(t: TestContext, server: Server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  return async ({ target, headers, bytes, method }: ReturnType<typeof signed>, overrides = {}) => {
    const req = request({ host: '127.0.0.1', port: addr.port, method, path: target, headers: { ...headers, ...overrides } });
    req.end(bytes);
    const [res] = await once(req, 'response');
    const chunks: Buffer[] = [];
    for await (const chunk of res) chunks.push(chunk);
    assert.equal(res.headers['set-cookie'], undefined);
    assert.equal(res.headers['x-od-mcp-enabled'], undefined);
    const text = Buffer.concat(chunks).toString();
    assert.ok(!text.includes(sid) && !text.includes('x-od-design-assertion'));
    return { status: res.statusCode as number, data: text ? JSON.parse(text) : null };
  };
}

test('mount is absent by default and configuration pins a partition, algorithm and bounded key window', () => {
  assert.equal(configuredPlatform({}), undefined);
  const key = config.keys[0]!;
  for (const invalid of [{ ...config, localOrigin: 'https://example.com' }, { ...config, keys: [] },
    { ...config, keys: [key, key] }, { ...config, keys: [{ ...key, end: now + 86400 }] }]) {
    assert.throws(() => platformVerifier(invalid, async () => true));
  }
});

test('wire verifier binds the raw request, fails closed, and consumes a nonce once', async t => {
  let time = now;
  const used = new Set<string>();
  let outage = false;
  let advance = false;
  const verifier = platformVerifier(config, async (key, ttl) => {
    if (outage) throw new Error('down');
    assert.equal(ttl, 35);
    if (advance) time += 30;
    if (used.has(key)) return false;
    used.add(key);
    return true;
  }, () => time * 1000);
  const call = await listen(t, createServer(async (req, res) => {
    try {
      const { request } = await verifier.authenticate(req);
      assert.equal(request.headers[header], undefined);
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      res.end(JSON.stringify({ body: hash(Buffer.concat(chunks)) }));
    } catch (error) {
      req.resume();
      res.writeHead(error instanceof AuthError ? error.status : 500).end();
    }
  }));
  const unsigned = signed();
  delete unsigned.headers[header];
  assert.equal((await call(unsigned)).status, 401);
  const good = signed();
  for (const override of [{ cookie: 'od_session=invalid' }, { authorization: 'Bearer invalid' },
    { [header]: [good.headers[header], good.headers[header]] }, { 'x-http-method-override': 'GET' },
    { 'x-od-workspace-id': ['team', 'team'] }, { 'content-encoding': 'gzip' }, { origin }, { range: 'bytes=1-2' }]) {
    assert.equal((await call(good, override)).status, 401);
  }
  for (const patch of [{ aud: 'open-design:shared-test:cloud-api' }, { aud: [good.claims.aud] }, { iss: 'other' },
    { iat: now - 30, exp: now }, { iat: now + 3, exp: now + 33 }, { exp: now + 31 }, { extra: true },
    { jti: randomUUID().toUpperCase() }, { role: 'root' }, { scopes: ['projects:write'] }, { method: 'HEAD' },
    { target: '/auth/me' }, { mid: 'other' }, { sid: 'bad' }, { sub: '..' }, { body: hash('different') }]) {
    assert.equal((await call(signed(sessionPath, patch))).status, 401);
  }
  const json = JSON.stringify(good.claims);
  for (const token of [jws(json + ' '), jws('{"sub":"alice",' + json.slice(1)), good.headers[header] + '=',
    jws(json, JSON.stringify({ ...jose, kid: 'other' })), jws(json, JSON.stringify({ ...jose, alg: 'none' })),
    jws(json, JSON.stringify({ ...jose, typ: 'game' })), jws(json, JSON.stringify({ ...jose, jwk: {} })),
    good.headers[header]!.slice(0, -8) + 'AAAAAAAA']) {
    assert.equal((await call(good, { [header]: token })).status, 401);
  }
  for (const path of ['/api/design/a/../b', '//auth/session', '/auth/session?a=1&a=2', '/auth/session?_method=x',
    '/auth/session?workspaceId=other', '/auth/session#fragment', '/api/design/projects/a%2fb']) {
    assert.equal((await call(signed(path))).status, 401);
  }
  assert.equal((await call(signed('/auth/logout', { role: 'viewer' }, {}))).status, 401);
  assert.equal((await call(signed('/auth/logout', {}, {}), { origin: 'https://other.test' })).status, 401);
  assert.equal((await call(signed(sessionPath, {}, undefined, { 'x-archive-upload-token': 'invalid' }))).status, 401);
  assert.equal(used.size, 0);
  const binary = signed('/api/workspaces/team/archives/blobs/abc', {}, Buffer.from([0, 255, 128]),
    { 'content-type': 'application/octet-stream' }, 'PUT');
  assert.equal((await call({ ...binary, bytes: Buffer.from([0, 255, 129]) })).status, 401);
  assert.equal((await call(binary)).data.body, binary.claims.body);
  assert.equal((await call(good)).status, 200);
  assert.equal((await call(good)).status, 401);
  outage = true;
  assert.equal((await call(signed())).status, 503);
  outage = false;
  advance = true;
  assert.equal((await call(signed())).status, 401);
});

async function fixture(t: TestContext, redis = false, checkPlatform?: CheckPlatformSource) {
  const schema = 'mounted_' + randomUUID().replaceAll('-', '');
  const admin = new Client({ connectionString: database! });
  await admin.connect();
  await admin.query('CREATE SCHEMA ' + schema);
  await admin.query('SET search_path TO ' + schema);
  const url = new URL(database!);
  url.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: url.href });
  const db = createPgDatabase(pool);
  const env = { AUTH_MODE: 'oidc', DATABASE_URL: url.href, AMR_API_INTERNAL_URL: 'https://amr.test',
    OPENDESIGN_INTERNAL_API_TOKEN: randomToken(), DESIGN_PRIVATE_PREVIEW_SECRET: randomToken(), APP_PUBLIC_ORIGIN: 'https://design.test' };
  const sessions = postgresSessions(env);
  t.after(async () => {
    await sessions.close();
    await pool.end();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  });
  await migrate(admin);
  const identity = { authUserId: 'subject', appUserId: 'alice', email: '', name: null, image: null,
    workspaces: [], workspace: null };
  const cookie = await sessions.create(identity);
  const state = { removed: false, member: 'member', billing: 0, locked: false, app: 'alice' };
  const amr: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    assert.equal(headers.get(header), null);
    assert.equal(headers.get('cookie'), null);
    if (url.pathname === '/api/internal/billing/summary/alice') {
      assert.equal(headers.get('x-workspace-member-id'), 'member');
      state.billing++;
      return Response.json({ balanceUsd: '1', billingScopeVersion: 2 });
    }
    assert.equal(url.pathname, '/api/internal/identity/subject');
    const team = url.searchParams.get('workspaceId');
    if (state.removed) return Response.json({ error: 'workspace_not_found' }, { status: 404 });
    const workspace = { workspaceId: team, workspaceMemberId: team === 'team' ? state.member : 'other-member',
      workspaceType: 'team', workspaceName: 'Team', role: 'owner', effectiveWriteAccess: 'writable',
      lifecycleState: state.locked ? 'locked' : 'active' };
    return Response.json({ ...identity, active: true, status: 'active', appUserId: state.app, workspace,
      workspaces: [workspace, { ...workspace, workspaceId: 'secret' }] });
  };
  // Exercise the mounted listener with external MCP enabled on the shared runtime.
  const integration = createDesignIntegration({ ...env, DESIGN_EXTERNAL_MCP_ENABLED: 'true' }, db, amr, checkPlatform);
  const design = { db, integration, shelf: createMemoryShelf(),
    mcp: { credentials: integration.mcpCredentials!, bindTool: integration.bindTool, handlers: {}, allowsProject: () => true },
    bindAuthorize: createRuntimeAuthorizer(env, db, amr), appPublicOrigin: env.APP_PUBLIC_ORIGIN };
  const seen = new Set<string>();
  async function replica() {
    let boundary;
    if (redis) {
      const dir = await mkdtemp(join(tmpdir(), 'design-verifier-'));
      const file = join(dir, 'config.json');
      await writeFile(file, JSON.stringify(config));
      t.after(() => rm(dir, { recursive: true }));
      const platform = configuredPlatform({ ...env, DESIGN_PLATFORM_PORT: '4510', DESIGN_PLATFORM_VERIFIER_FILE: file,
        REDIS_URL: process.env.TEST_PLATFORM_REDIS_SOCKET! }, design, amr)!;
      t.after(platform.close);
      boundary = platform.boundary;
    } else {
      boundary = platformBoundary(env, design, platformVerifier(config, async key => {
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }, () => now * 1000), amr);
    }
    return listen(t, createApp('https://preview.test', { postgres: undefined, redis: undefined, storage: undefined },
      design, undefined, undefined, undefined, boundary));
  }
  return { call: await replica(), replica, state, db, sessions, identity, cookie, integration: design.integration };
}

test('mounted identity scopes directory, billing, projects and writes to live AMR membership', { skip: !database }, async t => {
  const { call, state, db, cookie } = await fixture(t);
  assert.equal((await call(signed(), { cookie: 'od_session=' + cookie })).status, 401);
  assert.equal((await call(signed('/auth/login'))).status, 404);
  assert.equal((await call(signed(), { host: 'preview.test' })).status, 403);
  assert.equal((await call(signed('/auth/session'))).data.authenticated, true);
  assert.equal((await call(signed('/auth/session'))).data.pilotEnabled, undefined);
  assert.equal((await call(signed('/api/design/projects/p/pilot/runs', {}, {}))).status, 503);
  assert.equal((await call(signed('/api/design/projects/p/preview-token', {}, {}))).status, 503);
  const directory = (await call(signed('/api/workspace/directory'))).data;
  assert.deepEqual(directory.items.map((w: { workspaceId: string }) => w.workspaceId), ['team']);
  assert.equal(directory.items[0].role, 'member');
  assert.equal((await call(signed('/api/workspace/billing'))).status, 200);
  assert.equal(state.billing, 1);
  assert.equal((await call(signed('/api/workspace/billing?workspaceId=other'))).status, 401);
  assert.equal(state.billing, 1);
  const path = '/api/design/workspaces/team/projects';
  const body = { templateId: 'portfolio', title: 'Mounted', requestId: 'first', visibility: 'private' };
  assert.equal((await call(signed(path, {}, { ...body, workspaceId: 'other' }))).status, 403);
  assert.equal((await call(signed(path, {}, body, { 'x-od-workspace-member-id': 'other' }))).status, 403);
  assert.equal((await call(signed('/api/design/workspaces/other/projects'))).status, 401);
  state.locked = true;
  assert.equal((await call(signed(path, {}, body))).status, 403);
  state.locked = false;
  const created = await call(signed(path, {}, body));
  assert.equal(created.status, 201);
  const project = '/api/design/projects/' + created.data.projectId;
  assert.equal((await call(signed(project))).status, 200);
  const scope = { 'x-od-workspace-id': 'team', 'x-od-workspace-member-id': 'member' };
  assert.equal((await call(signed(project + '?workspaceId=team&workspaceMemberId=member', {}, undefined, scope))).status, 200);
  assert.equal((await call(signed(project + '?workspaceMemberId=other', {}, undefined, scope))).status, 401);
  const select = (workspaceMemberId: string) => call(signed('/api/workspace/active', {},
    { workspaceId: 'team', workspaceMemberId }, {}, 'PUT'));
  assert.equal((await select('other')).status, 403);
  assert.equal((await select('member')).status, 200);
  assert.equal((await call(signed(project + '/agent-changes', {}, {}))).status, 404);
  assert.equal((await call(signed('/mcp', {}, {}))).status, 404);
  assert.equal((await call(signed(project + '/mcp-tokens'))).status, 404);
  assert.equal((await call(signed(project + '/mcp-tokens', {}, { scopes: ['project.read'] }))).status, 404);
  assert.equal((await call(signed(project + '/mcp-tokens/id', {}, undefined, { origin }, 'DELETE'))).status, 404);
  assert.equal((await call(signed(project + '/move', {}, { destinationWorkspaceId: 'other', requestId: 'm' }))).status, 403);
  assert.equal((await db.query('SELECT 1 FROM design_projects')).rowCount, 1);
  assert.equal((await db.query('SELECT 1 FROM design_auth_sessions')).rowCount, 1);
});

test('a unique OIDC mapping and the current AMR app user are both mandatory', { skip: !database }, async t => {
  const { call, state, sessions, identity } = await fixture(t);
  assert.equal((await call(signed(sessionPath, { sub: 'missing' }))).status, 401);
  state.app = 'other';
  assert.equal((await call(signed())).status, 401);
  state.app = 'alice';
  await sessions.create({ ...identity, authUserId: 'ambiguous' });
  assert.equal((await call(signed())).status, 401);
});

test('replicas share a revision, reject stale workspace switches and tombstone logout', { skip: !database }, async t => {
  const { call, replica, db, sessions, cookie } = await fixture(t);
  const other = await replica();
  const requests = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? call : other)(signed())));
  assert.ok(requests.every(r => r.status === 200));
  assert.equal(new Set(requests.map(r => r.data.credentialRevision)).size, 1);
  const slow = await other(signed(sessionPath, { iat: now - 1, exp: now + 29 }));
  assert.equal(slow.data.credentialRevision, requests[0]!.data.credentialRevision);
  const old = (await db.query('SELECT id FROM design_platform_sessions')).rows[0]!.id;
  const switchClaims = { iat: now + 1, exp: now + 31, wid: 'other' };
  assert.equal((await call(signed(sessionPath, { wid: 'other' }))).status, 401);
  assert.equal((await call(signed())).status, 401);
  const changed = await other(signed(sessionPath, switchClaims));
  assert.equal(changed.status, 200);
  assert.notEqual(changed.data.credentialRevision, requests[0]!.data.credentialRevision);
  assert.equal(await livePlatformIdentity(db, old, 'team', async () => true, false), null);
  assert.equal((await call(signed())).status, 401);
  assert.equal((await call(signed('/auth/logout', switchClaims, {}))).status, 200);
  assert.equal((await other(signed(sessionPath, switchClaims))).status, 401);
  assert.ok(await sessions.read(cookie));
});

test('removal and rejoin cannot resurrect the original membership', { skip: !database }, async t => {
  const { state, call, db } = await fixture(t);
  assert.equal((await call(signed())).status, 200);
  state.removed = true;
  assert.equal((await call(signed())).status, 403);
  state.removed = false;
  state.member = 'new-member';
  assert.equal((await call(signed())).status, 401);
  const next = hash(randomToken());
  assert.equal((await call(signed(sessionPath, { sid: next }))).status, 200);
  const { id } = (await db.query('SELECT id FROM design_platform_sessions WHERE sid=$1', [next])).rows[0]!;
  assert.equal(await livePlatformIdentity(db, id, 'team', undefined, true), null);
  assert.equal(await livePlatformIdentity(db, id, 'team', async () => false, true), null);
  assert.equal((await call(signed(sessionPath, { sid: next }))).status, 401);
});

test('two Redis clients race one signed request across HTTP listeners', {
  skip: !database || !process.env.TEST_PLATFORM_REDIS_SOCKET,
}, async t => {
  const { call, replica } = await fixture(t, true);
  const other = await replica();
  const token = signed();
  const results = await Promise.all([call(token), other(token)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 401]);
});

test('private preview and foreground checks require the same live source and original member', {
  skip: !database,
}, async t => {
  let active = true;
  const { call, integration } = await fixture(t, false, async binding => active && binding.sid === sid);
  const created = await call(signed('/api/design/workspaces/team/projects', {}, {
    templateId: 'portfolio', title: 'Preview', requestId: 'first', visibility: 'private',
  }));
  const project = '/api/design/projects/' + created.data.projectId;
  const write = await call(signed(project + '/snapshot', {}, { workspaceId: 'team', requestId: 'write',
    expectedRevision: '1', puts: [{ path: 'index.html', content: '<main>Sample</main>' }] }));
  assert.equal(write.status, 200);
  const ticket = await call(signed(project + '/preview-token', {}, {
    versionId: write.data.versionId, path: 'index.html',
  }));
  assert.equal(ticket.status, 200);
  const token = new URL(ticket.data.url).pathname.slice('/private/'.length);
  assert.equal((await integration.preview!.verify(token)).path, 'index.html');
  active = false;
  await assert.rejects(integration.preview!.verify(token), { code: 'UNAUTHORIZED' });
  active = true;
  assert.equal((await call(signed())).status, 401);
});

test('confirmed AMR removal revokes even before a stale directory response catches up', { skip: !database }, async t => {
  const { call, integration } = await fixture(t, false, async () => true);
  assert.equal((await call(signed())).status, 200);
  await integration.onMemberChange({ memberChange: 'removed', appUserId: 'alice', workspaceId: 'team', memberId: 'member' });
  assert.equal((await call(signed())).status, 401);
});

test('workspace round trips reject outstanding assertions from the original visit', { skip: !database }, async t => {
  const { call } = await fixture(t);
  const before = await call(signed());
  const stale = signed();
  assert.equal((await call(signed(sessionPath, { wid: 'other', iat: now + 1, exp: now + 31 }))).status, 200);
  const after = await call(signed(sessionPath, { iat: now + 2, exp: now + 32 }));
  assert.equal(after.status, 200);
  assert.notEqual(before.data.credentialRevision, after.data.credentialRevision);
  assert.equal((await call(stale)).status, 401);
});

test('standalone OIDC ignores a correctly signed mounted assertion', async t => {
  const env = { NODE_ENV: 'test', APP_PUBLIC_ORIGIN: 'https://design.test', OIDC_ISSUER: 'https://issuer.test',
    OIDC_CALLBACK_URL: 'https://design.test/auth/callback', OIDC_CLIENT_ID: 'design', OIDC_CLIENT_SECRET: randomToken(),
    AMR_API_INTERNAL_URL: 'https://amr.test', OPENDESIGN_INTERNAL_API_TOKEN: randomToken(),
    DATABASE_URL: 'postgresql://127.0.0.1:1/unused' };
  const client = await listen(t, createApp('https://preview.test',
    { postgres: undefined, redis: undefined, storage: undefined }, undefined, authRoutes(env)));
  const unsigned = signed();
  delete unsigned.headers[header];
  const standalone = await client(unsigned);
  assert.deepEqual(standalone, { status: 200, data: { authenticated: false, mode: 'oidc' } });
  assert.deepEqual(await client(signed()), standalone);
});
