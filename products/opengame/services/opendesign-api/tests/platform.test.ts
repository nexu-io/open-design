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
import { createCloudObservability, type CloudObservability } from '../src/observability/lens.js';
import { createRuntimeAuthorizer } from '../src/runtime.js';
import { createSqlitePgDb } from './helpers/design-db.js';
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

async function listenerConfig(t: TestContext, verifier = config) {
  const dir = await mkdtemp(join(tmpdir(), 'design-listener-'));
  t.after(() => rm(dir, { recursive: true }));
  const file = join(dir, 'verifier.json');
  await writeFile(file, JSON.stringify(verifier));
  const env = { AUTH_MODE: 'oidc', DESIGN_PLATFORM_VERIFIER_FILE: file, DESIGN_PLATFORM_PORT: '4510',
    AMR_API_INTERNAL_URL: 'https://amr.test', OPENDESIGN_INTERNAL_API_TOKEN: randomToken(),
    REDIS_HOST: '127.0.0.1', DATABASE_URL: 'postgresql://127.0.0.1:1/unused' };
  const db = createSqlitePgDb(t);
  const design = { db, shelf: createMemoryShelf(), bindAuthorize: createRuntimeAuthorizer(env, db) };
  return (options: NodeJS.ProcessEnv) => {
    const platform = configuredPlatform({ ...env, ...options }, design)!;
    t.after(platform.close);
    return platform;
  };
}

test('empty or blank mounted hosts stay on loopback and explicit hosts are trimmed', async t => {
  const configure = await listenerConfig(t);
  assert.equal(configure({}).host, '127.0.0.1');
  for (const host of ['', '  ', '\t']) assert.equal(configure({ DESIGN_PLATFORM_HOST: host }).host, '127.0.0.1');
  assert.equal(configure({ DESIGN_PLATFORM_HOST: ' ::1 ' }).host, '::1');
});

test('fixed Test binds the internal listener to its own verifier partition', async t => {
  const options = { DESIGN_PLATFORM_HOST: '0.0.0.0', DESIGN_PLATFORM_PARTITION: 'fixed-test' };
  const fixed = await listenerConfig(t, { partition: 'fixed-test', keys: config.keys });
  const fixedOrigin = new URL(fixed(options).boundary.origin);
  assert.equal(fixedOrigin.protocol, 'https:');
  assert.equal(fixedOrigin.host, 'apps-test.powerformer.net');
  assert.throws(() => fixed({ DESIGN_PLATFORM_HOST: options.DESIGN_PLATFORM_HOST }), /partition/);
  assert.throws(() => fixed({ DESIGN_PLATFORM_PARTITION: 'shared-test' }), /partition/);
  const shared = await listenerConfig(t, { partition: 'shared-test', keys: config.keys });
  assert.throws(() => shared(options), /partition/);
  const sharedOrigin = new URL(shared({ ...options, DESIGN_PLATFORM_PARTITION: 'shared-test' }).boundary.origin);
  assert.equal(sharedOrigin.protocol, 'https:');
  assert.equal(sharedOrigin.host, 'apps.open-design.powerformer.net');
  const local = await listenerConfig(t);
  assert.throws(() => local(options), /partition/);
  assert.throws(() => local({ ...options, DESIGN_PLATFORM_PARTITION: 'local' }), /partition/);
  assert.throws(() => configuredPlatform(options), /partition/);
});

test('mounted listener rejects collisions with default, custom and metrics ports', async t => {
  const configure = await listenerConfig(t);
  assert.throws(() => configure({ DESIGN_PLATFORM_PORT: '4173' }), /Invalid mounted Design/);
  assert.throws(() => configure({ PORT: '4510' }), /Invalid mounted Design/);
  assert.throws(() => configure({ METRICS_PORT: ' 4510 ' }), /Invalid mounted Design/);
  assert.equal(configure({ PORT: '4174', METRICS_PORT: '4511', DESIGN_PLATFORM_PORT: '4173' }).port, 4173);
});

test('the preview host must be isolated from the platform even across ports and schemes', async t => {
  const configure = await listenerConfig(t);
  const { boundary } = configure({});
  const probes = { postgres: undefined, redis: undefined, storage: undefined };
  for (const preview of [origin, 'https://127.0.0.1:9000']) {
    assert.throws(() => createApp(preview, probes, undefined, undefined, undefined, undefined, boundary), /PREVIEW_PUBLIC_ORIGIN/);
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
  for (const patch of [{ role: 'viewer' }, { scopes: ['projects:read'] }]) {
    assert.equal((await call(signed('/api/design/workspaces/team/projects', patch, {}))).status, 401);
    assert.equal((await call(signed('/api/design/projects/p/pilot/runs', patch, {}))).status, 401);
    assert.equal((await call(signed('/auth/logout', patch, {}, {}, 'PUT'))).status, 401);
    assert.equal((await call(signed('/api/workspace/active', patch, {}))).status, 401);
    assert.equal((await call(signed('/api/design/projects/p/preview-token', patch, {}))).status, 401);
    assert.equal((await call(signed('/api/design/projects/p/preview-token/extra', patch, {}))).status, 401);
  }
  assert.equal((await call(signed('/auth/logout', {}, {}), { origin: 'https://other.test' })).status, 401);
  assert.equal((await call(signed(sessionPath, {}, undefined, { 'x-archive-upload-token': 'invalid' }))).status, 401);
  assert.equal(used.size, 0);
  const viewer = { role: 'viewer' };
  assert.equal((await call(signed('/auth/logout', viewer, {}))).status, 200);
  assert.equal((await call(signed('/api/workspace/active', viewer, {}, {}, 'PUT'))).status, 200);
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

async function fixture(t: TestContext, redis = false, checkPlatform?: CheckPlatformSource,
  observability?: CloudObservability) {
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
      design, undefined, observability, undefined, boundary));
  }
  return { call: await replica(), replica, state, db, sessions, identity, cookie, integration: design.integration };
}

test('only authenticated mounted GET can load the browser analytics configuration', { skip: !database }, async t => {
  const obs = createCloudObservability({ NODE_ENV: 'test', WEB_TRACERT_SPMA: 'design' }, { accessLogs: false });
  t.after(() => obs.shutdown(1000));
  const { call, state } = await fixture(t, false, undefined, obs);
  const path = '/api/analytics/config';
  const viewer = { role: 'viewer', scopes: ['projects:read'] };
  const config = signed(path, viewer);
  const unsigned = signed(path);
  delete unsigned.headers[header];
  assert.equal((await call(unsigned, { 'x-request-id': 'req_1' })).status, 401);
  assert.equal((await call(config, { cookie: 'od_session=invalid' })).status, 401);
  assert.deepEqual(await call(config), { status: 200, data: obs.getAnalyticsConfig() });
  assert.equal((await call(config, { 'x-tracert-session-id': 'other' })).status, 401);
  for (const method of ['HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal((await call(signed(path, {}, undefined, method === 'HEAD' ? {} : { origin }, method))).status, 404, method);
  }
  for (const other of [path + '/', '/api/analytics/events', '/api/version', '/metrics']) {
    assert.equal((await call(signed(other))).status, 404);
  }
  state.removed = true;
  assert.equal((await call(signed(path, viewer))).status, 403);
});

test('mounted telemetry accepts bounded correlation IDs and drops malformed or duplicate values before Lens',
  { skip: !database }, async t => {
    const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: false });
    t.after(() => obs.shutdown(1000));
    const contexts: ReturnType<typeof obs.lens.getContext>[] = [];
    const { call } = await fixture(t, false, async () => { contexts.push(obs.lens.getContext()); return true; }, obs);
    const trace = '4bf92f3577b34da6a3ce929d0e0e4736';
    const valid = { traceparent: `00-${trace}-00f067aa0ba902b7-01`, 'x-request-id': 'req_1.a-b',
      'x-tracert-session-id': 'sess_1', 'x-tracert-anonymous-id': 'anon_1' };
    const request = signed('/auth/me');
    const read = await call(request, valid);
    assert.equal(read.status, 200);
    assert.equal(read.data.user.appUserId, 'alice');
    const first = contexts.pop()!;
    assert.equal(first.traceId, trace);
    assert.equal(first.requestId, valid['x-request-id']);
    assert.equal(first.sessionId, 'sess_1');
    assert.equal(first.anonymousId, 'anon_1');
    assert.equal((await call(request, { ...valid, 'x-request-id': 'new' })).status, 401);
    const long = 'a'.repeat(257);
    for (const invalid of [
      { traceparent: `ff-${trace}-00f067aa0ba902b7-01`, 'x-request-id': 'bad id',
        'x-tracert-session-id': 'a,b', 'x-tracert-anonymous-id': 'a/b' },
      { traceparent: valid.traceparent + long, 'x-request-id': long.slice(0, 129),
        'x-tracert-session-id': long, 'x-tracert-anonymous-id': long },
      Object.fromEntries(Object.entries(valid).map(([key, value]) => [key, [value, value]])),
    ]) {
      assert.equal((await call(signed(), invalid)).status, 200);
      const current = contexts.pop()!;
      assert.notEqual(current.traceId, trace);
      assert.match(current.requestId!, /^req_[0-9a-f-]{36}$/);
      assert.equal(current.sessionId, null);
      assert.equal(current.anonymousId, null);
    }
    assert.equal((await call(signed('/api/design/workspaces/team/projects', { role: 'viewer' }, {}), valid)).status, 401);
    assert.equal((await call(signed(), { ...valid, 'x-od-workspace-id': 'other' })).status, 401);
  });

test('read-only sessions can revoke themselves without bypassing signed origin, body or replay checks',
  { skip: !database }, async t => {
    const { call, db } = await fixture(t);
    for (const access of [{ role: 'viewer' }, { scopes: ['projects:read'] }]) {
      const claims = { ...access, sid: hash(randomToken()) };
      assert.equal((await call(signed(sessionPath, claims))).status, 200);
      const logout = signed('/auth/logout', claims, {});
      assert.equal((await call(logout, { origin: 'https://other.test' })).status, 401);
      assert.equal((await call({ ...logout, bytes: Buffer.from('{"changed":true}') })).status, 401);
      assert.equal((await call(logout, { 'x-od-workspace-id': 'team' })).status, 401);
      assert.equal((await call(signed(sessionPath, claims))).status, 200);
      assert.equal((await call(logout)).status, 200);
      assert.equal((await call(logout)).status, 401);
      assert.equal((await db.query(`SELECT 1 FROM design_platform_sessions WHERE sid=$1
        AND NOT writable AND revoked_at IS NOT NULL`, [claims.sid])).rowCount, 1);
      assert.equal((await call(signed(sessionPath, claims))).status, 401);
    }
  });

test('read-only active workspace confirmation cannot select another workspace or enable writes',
  { skip: !database }, async t => {
    const { call } = await fixture(t);
    const claims = { scopes: ['projects:read'] };
    const confirm = (workspaceId: string) => call(signed('/api/workspace/active', claims,
      { workspaceId, workspaceMemberId: 'member' }, {}, 'PUT'));
    const result = await confirm('team');
    assert.equal(result.status, 200);
    assert.equal(result.data.activeWorkspaceId, 'team');
    assert.equal(result.data.context.permissions.canWriteSyncedFiles, false);
    assert.equal((await confirm('other')).status, 403);
    assert.equal((await call(signed('/api/design/projects/p/preview-token', claims, {}))).status, 401);
  });

test('mounted confirmation refuses a stale revision after rotation even for the same member',
  { skip: !database }, async t => {
    const { call, db } = await fixture(t);
    const before = await call(signed());
    const viewer = { role: 'viewer', scopes: ['projects:read'], iat: now + 1, exp: now + 31 };
    const stale = await call(signed('/api/workspace/active', viewer,
      { workspaceId: 'team', workspaceMemberId: 'member', expectedCredentialRevision: 'stale' }, {}, 'PUT'));
    assert.deepEqual(stale, { status: 409, data: { error: 'SESSION_CHANGED' } });
    assert.deepEqual((await db.query('SELECT credential_revision FROM design_platform_sessions')).rows,
      [{ credential_revision: before.data.credentialRevision }]);
    const after = await call(signed(sessionPath, viewer));
    assert.notEqual(before.data.credentialRevision, after.data.credentialRevision);
    const confirm = (expectedCredentialRevision: unknown) => call(signed('/api/workspace/active', viewer,
      { workspaceId: 'team', workspaceMemberId: 'member', expectedCredentialRevision }, {}, 'PUT'));
    assert.deepEqual(await confirm(before.data.credentialRevision), { status: 409, data: { error: 'SESSION_CHANGED' } });
    assert.equal((await confirm(null)).status, 409);
    assert.equal((await confirm(after.data.credentialRevision)).status, 200);
  });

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
  const { call, integration } = await fixture(t, false, async () => active);
  const created = await call(signed('/api/design/workspaces/team/projects', {}, {
    templateId: 'portfolio', title: 'Preview', requestId: 'first', visibility: 'private',
  }));
  const project = '/api/design/projects/' + created.data.projectId;
  const write = await call(signed(project + '/snapshot', {}, { workspaceId: 'team', requestId: 'write',
    expectedRevision: '1', puts: [{ path: 'index.html', content: '<main>Sample</main>' }] }));
  assert.equal(write.status, 200);
  const resource = { versionId: write.data.versionId, path: 'index.html' };
  const editor = await call(signed(project + '/preview-token', {}, resource));
  assert.equal(editor.status, 200);
  const token = new URL(editor.data.url).pathname.slice('/private/'.length);
  assert.equal((await integration.preview!.verify(token)).path, 'index.html');
  const viewer = { role: 'viewer', iat: now + 1, exp: now + 31 };
  assert.equal((await call(signed(project + '/preview-token', viewer, resource))).status, 401);
  assert.equal((await call(signed(sessionPath, viewer))).status, 200);
  await assert.rejects(integration.preview!.verify(token), { code: 'UNAUTHORIZED' });
  const other = { sid: hash(randomToken()) };
  const ticket = await call(signed(project + '/preview-token', other, resource));
  assert.equal(ticket.status, 200);
  active = false;
  await assert.rejects(integration.preview!.verify(new URL(ticket.data.url).pathname.slice('/private/'.length)),
    { code: 'UNAUTHORIZED' });
  active = true;
  assert.equal((await call(signed(sessionPath, other))).status, 401);
});

test('confirmed AMR removal revokes even before a stale directory response catches up', { skip: !database }, async t => {
  const { call, integration } = await fixture(t, false, async () => true);
  assert.equal((await call(signed())).status, 200);
  await integration.onMemberChange({ memberChange: 'removed', appUserId: 'alice', workspaceId: 'team', memberId: 'member' });
  assert.equal((await call(signed())).status, 401);
});

test('removal between AMR lookup and first binding also fences unseen source sessions',
  { skip: !database }, async t => {
    let first = true;
    const { call, db, state, replica } = await fixture(t, false, async binding => {
      if (first) {
        first = false;
        assert.equal(binding.workspaceMemberId, 'member');
        const standalone = createDesignIntegration({}, db);
        await standalone.onMemberChange({ memberChange: 'removed', appUserId: 'alice', workspaceId: 'team',
          memberId: 'member', ownerMemberId: 'owner', ownerAppUserId: 'bob' });
      }
      return true;
    });
    assert.equal((await call(signed())).status, 401);
    assert.equal(first, false);
    const other = await replica();
    const fresh = { sid: hash(randomToken()) };
    assert.equal((await other(signed(sessionPath, fresh))).status, 401);
    assert.equal((await db.query('SELECT 1 FROM design_platform_sessions')).rowCount, 0);
    state.member = 'new-member';
    assert.equal((await other(signed(sessionPath, { sid: hash(randomToken()) }))).status, 200);
  });

async function deniedRemoval(t: TestContext, action: 'INSERT' | 'UPDATE') {
  const { call, db, integration, identity } = await fixture(t);
  const created = await call(signed('/api/design/workspaces/team/projects', {}, {
    templateId: 'portfolio', title: 'Transfer', requestId: 'first', visibility: 'private',
  }));
  assert.equal(created.status, 201);
  const handled = t.mock.method(integration.pilot!.revocation, 'handle');
  const warnings = t.mock.method(console, 'warn', () => {});
  const table = action === 'INSERT' ? 'design_platform_member_removals' : 'design_platform_sessions';
  await db.query(`CREATE FUNCTION deny_change() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'private detail' USING ERRCODE = '42501'; END $$;
    CREATE TRIGGER deny_change BEFORE ${action} ON ${table} FOR EACH ROW EXECUTE FUNCTION deny_change()`);
  const event = { memberChange: 'removed', workspaceId: 'team', memberId: 'member', appUserId: 'alice',
    ownerMemberId: 'owner', ownerAppUserId: 'bob' } as const;
  return { call, db, identity, deliver: () => integration.onMemberChange(event),
    restore: () => db.query('DROP TRIGGER deny_change ON ' + table),
    async assertCleanup(warning: string) {
      assert.equal(handled.mock.callCount(), 1);
      assert.deepEqual((await db.query('SELECT owner_member_id FROM design_projects')).rows, [{ owner_member_id: 'owner' }]);
      assert.deepEqual(warnings.mock.calls.map(c => c.arguments), [[warning]]);
    } };
}

test('standalone Pilot cleanup and transfer survive a platform update denial and a peer retries it',
  { skip: !database }, async t => {
    const { call, db, identity, deliver, restore, assertCleanup } = await deniedRemoval(t, 'UPDATE');
    const id = (await db.query('SELECT id FROM design_platform_sessions')).rows[0]!.id;
    await deliver();
    await assertCleanup('Platform session revocation pending');
    const pending = () => db.query('SELECT 1 FROM design_platform_member_removals WHERE sessions_revoked_at IS NULL');
    assert.equal((await pending()).rowCount, 1);
    assert.equal(await livePlatformIdentity(db, id, 'team', async () => true, true), null);
    assert.equal((await call(signed())).status, 401);
    await restore();
    const peer = createDesignIntegration({ AMR_API_INTERNAL_URL: 'https://amr.test',
      OPENDESIGN_INTERNAL_API_TOKEN: randomToken() }, db, async () => { throw new Error('no projects left'); });
    await peer.reconcileMemberRemovals({ ...identity, appUserId: 'bob', authUserId: 'bob-sub', workspace: {
      workspaceId: 'team', workspaceMemberId: 'owner', workspaceName: 'Team', workspaceType: 'team',
      role: 'owner', effectiveWriteAccess: 'writable', lifecycleState: 'active',
    } });
    assert.equal((await db.query('SELECT 1 FROM design_platform_sessions WHERE revoked_at IS NULL')).rowCount, 0);
    assert.equal((await pending()).rowCount, 0);
    assert.equal((await call(signed(sessionPath, { sid: hash(randomToken()) }))).status, 401);
  });

test('a standalone replica revokes only the removed AMR binding in the shared database', { skip: !database }, async t => {
  const { call, db, sessions, cookie } = await fixture(t);
  const standalone = createDesignIntegration({}, db);
  const other = { sid: hash(randomToken()), wid: 'other' };
  assert.equal((await call(signed())).status, 200);
  assert.equal((await call(signed(sessionPath, other))).status, 200);
  const removal = { memberChange: 'removed', appUserId: 'alice', workspaceId: 'team', memberId: 'member' } as const;
  t.mock.method(console, 'warn', () => {});
  await standalone.onMemberChange({ ...removal, memberId: 'different' });
  await standalone.onMemberChange({ ...removal, appUserId: 'different' });
  assert.equal((await call(signed())).status, 200);
  await standalone.onMemberChange(removal);
  assert.equal((await call(signed())).status, 401);
  assert.equal((await call(signed(sessionPath, other))).status, 200);
  assert.ok(await sessions.read(cookie));
});

test('only standalone removal during migration tolerates missing platform storage', async t => {
  const db = createSqlitePgDb(t);
  const event = { memberChange: 'removed', appUserId: 'alice', workspaceId: 'team', memberId: 'member' } as const;
  const code = '42P01';
  t.mock.method(console, 'warn', () => {});
  t.mock.method(db, 'query', async () => { throw Object.assign(new Error('database failure'), { code }); });
  await createDesignIntegration({}, db).onMemberChange(event);
  await assert.rejects(createDesignIntegration({ DESIGN_PLATFORM_VERIFIER_FILE: 'configured' }, db)
    .onMemberChange(event), { code });
  await assert.rejects(createDesignIntegration({}, db, undefined, async () => true).onMemberChange(event), { code });
});

test('a failed removal receipt signals redelivery only after standalone cleanup and can be replayed',
  { skip: !database }, async t => {
    const { call, db, deliver, restore, assertCleanup } = await deniedRemoval(t, 'INSERT');
    await assert.rejects(deliver(), { code: '42501' });
    await assertCleanup('Platform member removal needs redelivery');
    assert.equal((await call(signed())).status, 401);
    await restore();
    await deliver();
    await deliver();
    assert.equal((await db.query('SELECT 1 FROM design_platform_member_removals')).rowCount, 1);
    assert.equal((await call(signed(sessionPath, { sid: hash(randomToken()) }))).status, 401);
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
