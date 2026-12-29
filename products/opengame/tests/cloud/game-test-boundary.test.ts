import routes from './game-test-routes.json' with { type: 'json' };
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, createPublicKey, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { it, type TestContext } from 'node:test';
import { getRequestListener } from '@hono/node-server';
import { Hono } from 'hono';
import { AmrIdentityClient } from '../../src/auth/amr-identity.ts';
import { installGameBoundary } from '../../src/auth/game-test/boundary.ts';
import { authorizeGame } from '../../src/auth/game-test/identity.ts';
import type { AuthEnv } from '../../src/auth/middleware.ts';
import { InMemoryAuthStore } from '../../src/auth/store.ts';
import { parseConfig } from '../../src/infra/config.ts';

// Synthetic Ed25519 seed shared with the gateway unit tests only.
const key = createPrivateKey({
  format: 'der', type: 'pkcs8',
  key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, 42)]),
});
const iat = 1800000000;
const origin = 'https://shell.example.test';
const gameOrigin = 'https://game.example.test';
const header = 'x-od-game-assertion';
const root = '/cloud-api/games';
const commit = root + '/g1/tuning/commit';
const bytes = '{"patch":{"speed":2},"expectedRevision":"rev1"}';
const env = {
  NODE_ENV: 'test', APP_PRODUCT: 'opengame', WORKER_ROLE: 'api', APP_DEPLOYMENT_MODE: 'cloud',
  APP_PUBLIC_ORIGIN: gameOrigin, APP_TRACKING_ENV: 'test', AUTH_MODE: 'oidc',
  OIDC_CLIENT_ID: 'fixture', OIDC_ISSUER: 'https://issuer.invalid', SESSION_SECRET: '0'.repeat(32),
  DATABASE_URL: 'postgres://localhost/test', REDIS_URL: 'redis://localhost', OPENDESIGN_INTERNAL_API_TOKEN: 'fixture',
};
const verifier = {
  GAME_TEST_VERIFIER_SHELL_ORIGIN: origin,
  GAME_TEST_VERIFIER_ENABLED: 'true', GAME_TEST_VERIFIER_KID: 'fixture',
  GAME_TEST_VERIFIER_PUBLIC_KEY: createPublicKey(key).export({ format: 'pem', type: 'spki' }).toString(),
  GAME_TEST_VERIFIER_START: String(iat), GAME_TEST_VERIFIER_END: String(iat + 86400),
};
const config = parseConfig({ ...env, ...verifier }).gameTestVerifier!;
const protectedHeader = { alg: 'EdDSA', typ: 'od-game-test+jwt', kid: 'fixture' };
function claims(target = root, method = 'GET', body = '') {
  return {
    iss: 'od-platform:fixed-test:game-mount-1214', aud: 'opengame:fixed-test:cloud-api',
    sub: 'app1', wid: 'workspace1', role: 'editor', scopes: ['projects:read', 'projects:write'],
    iat, exp: iat + 30, jti: randomUUID(), method, target, origin: method === 'GET' ? '' : origin,
    body: createHash('sha256').update(body).digest('base64url'),
  } as const;
}

function signed(payload: unknown, meta: unknown = protectedHeader) {
  const input = [meta, payload].map(value =>
    Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')).join('.');
  return input + '.' + sign(null, Buffer.from(input), key).toString('base64url');
}

const mapping = {
  oidcSub: 'subject1', appUserId: 'app1', externalWorkspaceId: 'workspace1',
  displayName: 'Fixture', workspaceName: 'Team', workspaceType: 'team', role: 'admin',
} as const;
const workspace = {
  workspaceMemberId: 'member1', role: 'member', workspaceType: 'team', workspaceId: 'workspace1',
  effectiveWriteAccess: 'writable',
};
const live = { active: true, status: 'active', authUserId: 'subject1', appUserId: 'app1', workspace };
type Dependencies = Parameters<typeof installGameBoundary>[1];

async function fixture(t: TestContext, overrides: Partial<Dependencies> = {}) {
  t.mock.method(Date, 'now', () => iat * 1000);
  const app = new Hono<AuthEnv>();
  const store = new InMemoryAuthStore();
  const local = await store.projectAmrUserAndWorkspace(mapping);
  const used = new Set<string>();
  const state = { live: { ...live }, lookups: 0, calls: 0, body: '', url: '', session: false };
  const amr = new AmrIdentityClient({
    apiUrl: 'https://amr.invalid', internalToken: 'fixture', logger: { warn() {} },
    fetcher: async url => {
      assert.equal(String(url), 'https://amr.invalid/api/internal/identity/subject1?workspaceId=workspace1');
      state.lookups++;
      return Response.json(state.live);
    },
  });
  installGameBoundary(app, {
    config, store, amr,
    redis: { async set(name, value, mode, ttl, condition) {
      assert.match(name, /^od:game-test:jti:fixture:/);
      assert.deepEqual([value, mode, ttl, condition], ['1', 'EX', 35, 'NX']);
      if (used.has(name)) return null;
      used.add(name);
      return 'OK';
    } },
    bridge: async () => ({
      async handleRequest(req, res, owner, session) {
        state.calls++;
        state.session = !!session;
        assert.deepEqual(owner, { userId: local.user.id, workspaceId: local.workspace.id });
        assert.equal(req.headers[header], undefined);
        assert.equal(req.headers.origin, req.method === 'GET' ? undefined : gameOrigin);
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        state.body = Buffer.concat(chunks).toString();
        state.url = req.url ?? '';
        assert.equal(req.headers['content-length'], String(Buffer.byteLength(state.body)));
        res.writeHead(req.url === commit ? 409 : 200, { 'Content-Type': 'application/json' }).end('{}');
      },
    }),
    ...overrides,
  });
  app.all('*', c => c.text('standalone', 202));
  const server = createServer(getRequestListener(app.fetch, { overrideGlobalObjects: false }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const port = address.port;
  function call(path = root, method = 'GET', body = '', extra: Record<string, string | string[]> = {}) {
    const headers = {
      [header]: signed(claims(path, method, body)),
      ...(method !== 'GET' && { origin, 'content-type': 'application/json' }), ...extra,
    };
    return new Promise<number | undefined>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path, method, headers, agent: false }, res => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end(body);
    });
  }
  return { call, state, app, store, amr };
}

it('requires complete fixed Test markers and explicit verifier settings', () => {
  assert.equal(parseConfig(env).gameTestVerifier, undefined);
  assert.equal(config.key.asymmetricKeyType, 'ed25519');
  for (const change of [
    { APP_TRACKING_ENV: 'prod' }, { APP_TRACKING_ENV: 'staging' }, { APP_TRACKING_ENV: undefined },
    { APP_PRODUCT: undefined }, { APP_PRODUCT: 'openmotion' }, { WORKER_ROLE: undefined }, { WORKER_ROLE: 'render' },
    { GAME_TEST_VERIFIER_SHELL_ORIGIN: undefined }, { GAME_TEST_VERIFIER_SHELL_ORIGIN: gameOrigin },
    { GAME_TEST_VERIFIER_SHELL_ORIGIN: 'http://shell.example.test' }, { GAME_TEST_VERIFIER_SHELL_ORIGIN: origin + '/path' },
    { GAME_TEST_VERIFIER_SHELL_ORIGIN: origin + '?x=1' }, { GAME_TEST_VERIFIER_SHELL_ORIGIN: origin + '#fragment' },
    { SENTRY_ENVIRONMENT: 'production' }, { SENTRY_ENVIRONMENT: 'staging' }, { GAME_RUNTIME_TRACERT_ENVIRONMENT: 'prod' },
    { APP_PUBLIC_ORIGIN: 'http://game.example.test' }, { AUTH_MODE: 'dev' }, { APP_DEPLOYMENT_MODE: 'local' },
    { OPENDESIGN_INTERNAL_API_TOKEN: undefined }, { REDIS_URL: undefined }, { REDIS_URL: 'invalid' }, { GAME_TEST_VERIFIER_KID: 'a b' },
    { GAME_TEST_VERIFIER_PUBLIC_KEY: 'bad' }, { GAME_TEST_VERIFIER_END: String(iat + 86401) },
    { GAME_TEST_VERIFIER_START: '0.1' }, { GAME_TEST_VERIFIER_ENABLED: undefined },
  ]) assert.throws(() => parseConfig({ ...env, ...verifier, ...change }));
  assert.throws(() => installGameBoundary(new Hono<AuthEnv>(), {
    config, store: new InMemoryAuthStore(), bridge: async () => { throw new Error(); },
  }));
});

it('never lets a present assertion use standalone auth or guest fallback', async t => {
  const { call, app } = await fixture(t, { config: undefined });
  assert.equal((await app.request(root)).status, 202);
  assert.equal(await call(root, 'GET', '', { [header]: '' }), 401);
  assert.equal(await call(), 401);
});

it('binds gateway vectors to the exact bridge stream and preserves conflicts without a Pilot session', async t => {
  const { state, call } = await fixture(t);
  for (const path of [root, root + '/g1', root + '/g1/tuning', root + '?limit=10&cursor=a+b%2B&sort=newest',
    root + '/g1/card?templatePublicationId=ebefbc63-f55e-4d9f-95b7-202570c11aef&details=play']) {
    assert.equal(await call(path), 200);
    assert.equal(state.url, path);
  }
  assert.equal(await call(root, 'POST', '{"prompt":"Game","requestId":"r1"}'), 200);
  assert.equal(await call(root + '/g1/update-meta', 'POST', '{ "title": "世界" }'), 200);
  assert.equal(state.body, '{ "title": "世界" }');
  assert.equal(await call(root + '/g1/tuning/draft', 'PUT', '{"patch":{"speed":2}}'), 200);
  assert.equal(await call(commit, 'POST', bytes), 409);
  assert.equal(state.body, bytes);
  assert.equal(state.session, false);
  assert.equal(state.lookups, 9);
});

it('denies unlisted and normalized paths and noncanonical queries before replay or AMR', async t => {
  const { call, state, app } = await fixture(t);
  assert.equal((await app.request(root, { headers: { [header]: '' } })).status, 400);
  for (const path of routes.malformed) assert.equal(await call(path), 400, path);
  assert.equal(await call(root + '/g1', 'DELETE'), 404);
  for (const path of routes.denied) {
    assert.equal(await call(path), 404, path);
  }
  for (const suffix of ['capabilities', 'preferences', 'chats', 'chats/id', 'chats/id/events', 'chats/id/turn', 'chats/id/stop']) {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      assert.equal(await call('/cloud-api/super-agent/' + suffix, method), 404);
    }
  }
  for (const search of ['?', '?sort=a&limit=2', '?limit=101', '?cursor=%FF', '?cursor=a%20b', '?limit=1&limit=2',
    '?userId=a', '?locale=', '?cursor=' + 'x'.repeat(2048), '/g/card?details=edit', '/g/card?templatePublicationId=other']) {
    assert.equal(await call(root + search), 400, search);
  }
  assert.equal(state.lookups, 0);
});

it('rejects duplicate headers, mixed credentials, cross-site writes and unbounded or invalid bodies', async t => {
  const { call, state } = await fixture(t);
  for (const name of [header, 'origin', 'content-type', 'content-encoding', 'sec-fetch-site']) {
    assert.equal(await call(root, 'GET', '', { [name]: ['one', 'two'] }), 400);
  }
  for (const name of ['authorization', 'cookie', 'x-user-id', 'x-http-method-override', 'x-workspace-id']) {
    assert.equal(await call(root, 'GET', '', { [name]: 'other' }), 400);
  }
  assert.equal(await call(commit, 'POST', bytes, { origin: 'https://other.invalid' }), 403);
  assert.equal(await call(root, 'GET', '', { 'sec-fetch-site': 'cross-site' }), 403);
  assert.equal(await call(commit, 'POST', bytes, { 'content-type': 'text/plain' }), 415);
  assert.equal(await call(commit, 'POST', bytes, { 'content-encoding': 'gzip' }), 415);
  assert.equal(await call(root, 'GET', 'x', { 'content-length': '1' }), 400);
  assert.equal(await call(root, 'POST', 'x'.repeat(524289)), 413);
  assert.equal(await call(commit, 'POST', 'x'.repeat(65537)), 413);
  assert.equal(await call(root + '/g1/tuning/draft', 'PUT', 'x'.repeat(65537)), 413);
  for (const body of ['[]', 'null', '{', '{}', '{"expectedRevision":"1","userId":"other"}']) {
    assert.equal(await call(commit, 'POST', body), 400);
  }
  assert.equal(await call(root, 'POST', '{"prompt":"missing ID"}'), 400);
  assert.equal(state.lookups, 0);
});

it('rejects invalid signatures, claims, raw bindings, time and duplicate fields', async t => {
  const { call, state } = await fixture(t);
  const read = claims();
  for (const change of [
    { iss: 'other' }, { aud: ['other'] }, { role: 'member' }, { wid: '' }, { sub: 1 }, { sid: 'extra' },
    { scopes: ['projects:read', 'projects:read'] }, { scopes: ['mcp:tools'] }, { jti: 'bad' },
    { iat: iat + 3, exp: iat + 33 }, { iat: iat - 1, exp: iat + 29 }, { exp: iat + 31 },
    { body: 'wrong' }, { target: root + '?locale=en' }, { method: 'POST' }, { origin },
  ]) assert.equal(await call(root, 'GET', '', { [header]: signed({ ...read, ...change }) }), 401);
  const valid = signed(read);
  for (const token of [
    signed(read, { ...protectedHeader, alg: 'none' }), signed(read, { ...protectedHeader, kid: 'other' }),
    signed(read, { ...protectedHeader, jwk: {} }), signed(JSON.stringify(read).replace('{', '{"role":"viewer",')),
    valid + '=', valid.slice(0, -4) + 'abcd', 'x'.repeat(4097),
  ]) assert.equal(await call(root, 'GET', '', { [header]: token }), 401);
  assert.equal(await call(commit, 'POST', '{', { [header]: signed(claims(commit, 'POST', bytes)) }), 401);
  assert.equal(await call(commit, 'POST', bytes + ' ', { [header]: signed(claims(commit, 'POST', bytes)) }), 401);
  assert.equal(await call(root, 'GET', '', { [header]: signed({ ...read, scopes: [] }) }), 403);
  assert.equal(state.lookups, 0);
});

it('consumes once across replicas and fails closed on indeterminate Redis replies', async t => {
  const used = new Set<string>();
  const redis = { async set(key: string) {
    if (used.has(key)) return null;
    used.add(key);
    return 'OK';
  } };
  const a = await fixture(t, { redis });
  const b = await fixture(t, { redis });
  const token = signed(claims());
  const statuses = await Promise.all([a, b].map(server => server.call(root, 'GET', '', { [header]: token })));
  assert.deepEqual(statuses.sort(), [200, 401]);
  assert.equal(a.state.calls + b.state.calls, 1);
  for (const set of [async () => 'unknown', async () => { throw new Error('offline'); }]) {
    const server = await fixture(t, { redis: { set } });
    assert.equal(await server.call(), 503);
    assert.equal(server.state.lookups, 0);
  }
});

it('checks expiry after replay and again before bridge dispatch', async t => {
  function expire() { t.mock.method(Date, 'now', () => (iat + 30) * 1000); }
  const a = await fixture(t, { redis: { async set() { expire(); return 'OK'; } } });
  assert.equal(await a.call(), 401);
  assert.equal(a.state.lookups, 0);
  const b = await fixture(t, { bridge: async () => {
    expire();
    return { async handleRequest() { throw new Error('unexpected dispatch'); } };
  } });
  assert.equal(await b.call(), 401);
  assert.equal(b.state.lookups, 1);
});

it('validates raw AMR identifiers before defaults and never projects a missing mapping', async t => {
  const { call, state, store } = await fixture(t);
  for (const change of [{ authUserId: undefined }, { appUserId: 42 }, { status: null }, { active: 'true' },
    { workspace: { ...workspace, workspaceType: 'unexpected' } }, { workspace: { ...workspace, workspaceMemberId: 42 } }]) {
    state.live = Object.assign({}, live, change);
    assert.equal(await call(), 503);
  }
  for (const change of [{ active: false }, { status: 'banned' }, { accessRevokedAt: 'removed' },
    { authUserId: 'other' }, { appUserId: 'other' }, { workspace: { ...workspace, workspaceId: 'other' } },
    { workspace: { ...workspace, workspaceMemberId: '' } }, { workspace: { ...workspace, role: 'unknown' } }]) {
    state.live = { ...live, ...change };
    assert.equal(await call(), 403);
  }
  state.live = live;
  assert.equal(await call(root, 'GET', '', { [header]: signed({ ...claims(), wid: 'missing' }) }), 403);
  assert.equal(await store.findWorkspaceByExternalId('missing'), null);
  await store.projectAmrUserAndWorkspace({ ...mapping, oidcSub: 'duplicate' });
  assert.equal(await call(), 403);
  assert.equal(state.calls, 0);
});

it('caps project scopes by all three roles and explicit write access', async t => {
  const { call, state, store, amr } = await fixture(t);
  const read = { ...claims(), method: 'GET' as const, scopes: ['projects:read' as const] };
  const capped = await authorizeGame(store, amr, read);
  assert.equal(capped.role, 'editor');
  assert.deepEqual(capped.scopes, ['projects:read']);
  for (const change of [{ role: 'viewer' }, { scopes: ['projects:read'] }, { scopes: ['projects:write'] }]) {
    const token = signed({ ...claims(commit, 'POST', bytes), ...change });
    assert.equal(await call(commit, 'POST', bytes, { [header]: token }), 403);
  }
  state.live = { ...live, workspace: { ...workspace, effectiveWriteAccess: 'unknown' } };
  assert.equal(await call(commit, 'POST', bytes), 403);
  assert.equal(await call(), 200);
  state.live = live;
  await store.projectAmrUserAndWorkspace({ ...mapping, role: 'viewer' });
  assert.equal(await call(commit, 'POST', bytes), 403);
});

it('does not load a disabled cloud bridge', async t => {
  const { call, state } = await fixture(t, { bridge: undefined });
  assert.equal(await call(), 503);
  assert.equal(state.lookups, 0);
});

it('distinguishes missing AMR records from invalid upstream responses', async t => {
  let response = new Response('not found', { status: 404 });
  const amr = new AmrIdentityClient({
    apiUrl: 'https://amr.invalid', internalToken: 'fixture', logger: { warn() {} },
    fetcher: async () => response,
  });
  const { call, state } = await fixture(t, { amr });
  assert.equal(await call(), 503);
  for (const status of [201, 302, 404, 500]) {
    response = Response.json({ active: false }, { status });
    assert.equal(await call(), 503);
  }
  response = new Response(JSON.stringify(live), { headers: { 'Content-Type': 'text/html' } });
  assert.equal(await call(), 503);
  for (const error of ['workspace_not_found', 'user_not_found']) {
    response = Response.json({ error }, { status: 404 });
    assert.equal(await call(), 403);
  }
  assert.equal(state.calls, 0);
});
