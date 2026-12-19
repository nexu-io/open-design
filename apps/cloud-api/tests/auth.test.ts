import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { SignJWT } from 'jose';
import { createApp, type DesignRuntime } from '../src/app.js';
import { createRuntimeAuthorizer } from '../src/runtime.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';
import { authRoutes } from '../src/auth/routes.js';
import { randomToken } from '../src/auth/common.js';
import type { Sessions, Session } from '../src/auth/session.js';

const issuer = 'https://issuer.test/auth';
const origin = 'https://design.test';
const secret = 'only-the-provider-and-server-know-this';
const vela = '/api/integrations/vela';
const env = {
  NODE_ENV: 'test', APP_PUBLIC_ORIGIN: origin, OIDC_ISSUER: issuer,
  OIDC_CALLBACK_URL: origin + '/auth/callback', OIDC_CLIENT_ID: 'design', OIDC_CLIENT_SECRET: secret,
  OIDC_POST_LOGOUT_REDIRECT_URI: origin + '/', AMR_API_INTERNAL_URL: 'https://internal.test',
  OPENDESIGN_INTERNAL_API_TOKEN: 'private-header', OPENDESIGN_CONSOLE_URL: 'https://console.test/',
  ...(process.env.TEST_REDIS_URL && { REDIS_URL: process.env.TEST_REDIS_URL }),
};

function mockSessions(): Sessions {
  const rows = new Map<string, Session>();
  return {
    async create(user) {
      const token = randomToken();
      rows.set(token, {
        id: token, authUserId: user.authUserId, appUserId: user.appUserId,
        email: user.email, name: user.name, avatarUrl: user.image,
        activeWorkspaceId: user.workspace?.workspaceId ?? null, credentialRevision: randomUUID(),
      });
      return token;
    },
    async read(token) { return rows.get(token) ?? null; },
    async revoke(id) { rows.delete(id); },
    async select(id, workspaceId) { rows.get(id)!.activeWorkspaceId = workspaceId; },
    async close() { rows.clear(); },
  };
}

async function fixture(t: TestContext, design?: DesignRuntime) {
  const app = createApp('https://preview.test', { postgres: undefined, redis: undefined, storage: undefined },
    design, authRoutes(env, mockSessions()));
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => { app.close(); });
  const addr = app.address();
  assert(addr && typeof addr !== 'string');
  const { port } = addr;
  const fetchApp = globalThis.fetch;
  const state = {
    nonce: '', challenge: '', invalid: '', inactive: false, discoveries: 0, exchanges: 0,
    extra: 0, concurrent: 0, peak: 0, idToken: '',
  };
  const workspaces = Array.from({ length: 7 }, (_, i) => ({
    workspaceId: 'w' + i, workspaceName: 'Workspace ' + i,
    workspaceType: i ? 'team' : 'personal', role: i ? 'member' : 'owner',
    lifecycleState: i === 2 ? 'locked' : 'active',
  }));
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(init.redirect, 'error');
    if (url.href === issuer + '/.well-known/openid-configuration') {
      state.discoveries++;
      return Response.json({ issuer, authorization_endpoint: issuer + '/authorize',
        token_endpoint: issuer + '/token', id_token_signing_alg_values_supported: ['HS256'] });
    }
    if (url.href === issuer + '/token') {
      state.exchanges++;
      const form = init.body as URLSearchParams;
      assert.equal(init.method, 'POST');
      assert.equal(form.get('grant_type'), 'authorization_code');
      assert.equal(form.get('code'), 'code');
      assert.equal(form.get('client_id'), 'design');
      assert.equal(form.get('redirect_uri'), env.OIDC_CALLBACK_URL);
      assert.equal(form.get('client_secret'), secret);
      assert.equal(createHash('sha256').update(form.get('code_verifier')!).digest('base64url'), state.challenge);
      const bad = state.invalid;
      const jwt = new SignJWT({ nonce: bad === 'nonce' ? 'wrong' : state.nonce })
        .setProtectedHeader({ alg: bad === 'alg' ? 'HS384' : 'HS256' })
        .setIssuer(bad === 'issuer' ? 'other' : issuer)
        .setAudience(bad === 'aud' ? 'other' : 'design').setSubject('a/b');
      if (bad !== 'missingExp') jwt.setExpirationTime(bad === 'expired' ? 1 : '2m');
      state.idToken = await jwt.sign(Buffer.from(bad === 'signature' ? 'wrong' : secret));
      return Response.json({ id_token: state.idToken });
    }
    if (url.pathname === '/api/internal/billing/summary/canonical') {
      assert.equal(url.searchParams.get('workspaceId'), 'w0');
      return Response.json({}, { status: 503 });
    }
    assert.equal(url.origin + url.pathname, 'https://internal.test/api/internal/identity/a%2Fb');
    assert.equal(new Headers(init.headers).get('x-internal-token'), 'private-header');
    const id = url.searchParams.get('workspaceId') ?? 'w0';
    const row = workspaces.find(w => w.workspaceId === id);
    if (!row) return Response.json({ error: 'workspace_not_found' }, { status: 404 });
    if (id !== 'w0' && url.searchParams.get('includeWorkspaces') === 'false') {
      state.extra++;
      state.peak = Math.max(state.peak, ++state.concurrent);
      await new Promise(resolve => setTimeout(resolve, 5));
      state.concurrent--;
    }
    return Response.json({
      active: !state.inactive, authUserId: 'a/b', appUserId: 'canonical', email: 'a@example.test',
      name: 'Ada', image: null, workspaces,
      workspace: { ...row, workspaceMemberId: 'm-' + id, effectiveWriteAccess: id === 'w1' ? 'unknown' : 'writable' },
    });
  });
  async function request(path: string, cookie = '', method = 'GET', body?: object, headers = {}) {
    const res = await fetchApp('http://127.0.0.1:' + port + path, {
      method, redirect: 'manual', headers: { cookie, ...headers }, ...(body && { body: JSON.stringify(body) }),
    });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const text = await res.text();
    const output = text + JSON.stringify([...res.headers]);
    for (const sensitive of [secret, env.OPENDESIGN_INTERNAL_API_TOKEN, state.idToken]) {
      if (sensitive) assert(!output.includes(sensitive));
    }
    return { status: res.status, cookies: res.headers.getSetCookie(), location: res.headers.get('location'),
      data: text ? JSON.parse(text) : null };
  }
  async function start(path = '/projects/1?q=2#file') {
    const login = await request('/auth/login?returnTo=' + encodeURIComponent(path));
    assert.equal(login.status, 302);
    assert.match(login.cookies[0]!, /^od_oidc_tx=[\w-]{43}; Path=\/auth; HttpOnly; SameSite=Lax; Max-Age=600; Secure$/);
    const url = new URL(login.location!);
    assert.equal(url.origin + url.pathname, issuer + '/authorize');
    const q = url.searchParams;
    assert.equal(q.get('response_type'), 'code');
    assert.equal(q.get('scope'), 'openid profile email');
    assert.equal(q.get('client_id'), 'design');
    assert.equal(q.get('redirect_uri'), env.OIDC_CALLBACK_URL);
    assert.equal(q.get('code_challenge_method'), 'S256');
    state.nonce = q.get('nonce')!;
    state.challenge = q.get('code_challenge')!;
    assert(state.nonce && state.challenge);
    return { callback: '/auth/callback?code=code&state=' + q.get('state'), tx: login.cookies[0]!.split(';')[0]! };
  }
  async function signIn(path?: string) {
    const { callback, tx } = await start(path);
    const result = await request(callback + '&iss=' + encodeURIComponent(issuer), tx);
    assert.equal(result.status, 302);
    assert.match(result.cookies[0]!, /^od_oidc_tx=; .*Max-Age=0; Secure$/);
    assert.match(result.cookies[1]!, /^od_session=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure$/);
    assert.equal((await request(callback, tx)).status, 400);
    return { cookie: result.cookies[1]!.split(';')[0]!, location: result.location };
  }
  return { request, state, start, signIn, workspaces };
}

test('revoked session default recovers personal reads and never redirects scoped requests', async t => {
  const { request, signIn, workspaces } = await fixture(t);
  const { cookie } = await signIn();
  const select = (workspaceId: string) =>
    request('/api/workspace/active', cookie, 'PUT', { workspaceId, workspaceMemberId: 'm-' + workspaceId });
  assert.equal((await select('w1')).status, 200);
  const removed = workspaces.splice(1, 1)[0]!;
  const explicit = () => request('/api/workspace/context', cookie, 'GET', undefined,
    { 'x-od-workspace-id': 'w1', 'x-od-workspace-member-id': 'm-w1' });
  assert.equal((await explicit()).status, 403);
  assert.equal((await select('w1')).status, 403);
  const [me, context] = await Promise.all([request('/auth/me', cookie), request('/api/workspace/context', cookie)]);
  assert.equal(me.status, 200);
  assert.equal(me.data.activeWorkspaceId, 'w0');
  assert.equal(me.data.workspace.workspaceMemberId, 'm-w0');
  assert.equal(context.data.context.workspaceId, 'w0');
  assert.equal((await explicit()).status, 403);
  workspaces.push(removed);
  assert.equal((await request('/auth/me', cookie)).data.activeWorkspaceId, 'w0');
  assert.equal((await select('w2')).status, 200);
  assert.equal((await request('/auth/me', cookie)).data.activeWorkspaceId, 'w2');
});

test('a lost workspace never selects a different team or revives a disabled account', async t => {
  const { request, signIn, workspaces, state } = await fixture(t);
  const { cookie } = await signIn();
  assert.equal((await request('/api/workspace/active', cookie, 'PUT', { workspaceId: 'w1' })).status, 200);
  workspaces.splice(1, 1);
  workspaces[0]!.workspaceType = 'team';
  assert.equal((await request('/auth/me', cookie)).status, 403);
  workspaces[0]!.workspaceType = 'personal';
  state.inactive = true;
  assert.equal((await request('/auth/me', cookie)).status, 401);
  state.inactive = false;
  assert.equal((await request('/auth/me', cookie)).status, 401);
});

test('anonymous contracts and browser login, canonical membership, switching and guarded logout', async t => {
  const { request, signIn, state } = await fixture(t);
  assert.equal((await request('/auth/me')).status, 401);
  assert.deepEqual((await request('/api/workspace/directory')).data, { items: [], activeWorkspaceId: null });
  assert.equal((await request('/api/workspace/context')).data.context, null);
  assert.equal((await request('/api/workspace/active', '', 'PUT')).status, 401);
  assert.equal((await request(vela + '/wallet')).data.status, 'signed_out');
  assert.equal((await request(vela + '/login', '', 'POST')).data.authFlow, 'browser_oidc');
  assert.deepEqual((await request(vela + '/login/cancel', '', 'POST')).data, { canceled: true, pids: [] });
  const { cookie, location } = await signIn();
  assert.equal(location, '/projects/1?q=2#file');
  assert.equal((await request('/auth/me', cookie)).data.user.authUserId, 'a/b');
  assert.equal((await request('/auth/session', cookie)).data.authenticated, true);
  assert.equal((await request(vela + '/wallet', cookie)).data.status, 'unavailable');
  const status = (await request(vela + '/status', cookie)).data;
  assert.equal(status.user.id, 'canonical');
  const session = (await request('/auth/session', cookie)).data;
  assert.ok(session.credentialRevision);
  assert.equal(session.credentialRevision, status.credentialRevision);
  assert.equal((await request('/auth/session')).data.credentialRevision, undefined);
  assert.equal(status.consoleOrigin, 'https://console.test');
  assert.equal(status.sessionState, 'authenticated');
  const dir = '/api/workspace/directory';
  const first = (await request(dir, cookie)).data;
  assert.equal(first.activeWorkspaceId, 'w0');
  assert.equal(first.items.length, 7);
  for (const item of first.items) assert.equal(item.workspaceMemberId, 'm-' + item.workspaceId);
  assert.equal(state.peak, 4);
  await request(dir, cookie);
  assert.equal(state.extra, 6);
  await request(dir + '?refresh=1', cookie);
  assert.equal(state.extra, 12);
  const active = (workspaceId: string, workspaceMemberId?: string) =>
    request('/api/workspace/active', cookie, 'PUT', { workspaceId, workspaceMemberId });
  assert.equal((await active('other')).status, 403);
  assert.equal((await active('w1', 'stale')).status, 403);
  assert.equal((await request('/api/workspace/active', cookie, 'PUT', {
    workspaceId: 'w1', workspaceMemberId: 'm-w1', expectedCredentialRevision: 'stale',
  })).status, 409);
  assert.equal((await request(dir, cookie)).data.activeWorkspaceId, 'w0');
  const switched = (await active('w1', 'm-w1')).data;
  assert.equal((await request(dir, cookie)).data.activeWorkspaceId, 'w1');
  assert.equal(switched.activeWorkspaceId, 'w1');
  assert.equal(switched.context.teamName, 'Workspace 1');
  assert.equal(switched.context.authFlow, 'browser_oidc');
  assert.equal(switched.context.workspaceSettingsUrl, 'https://console.test/settings?workspaceId=w1');
  assert.equal(switched.context.permissions.canWriteSyncedFiles, false);
  assert.equal(switched.context.workspaceMemberId, first.items[1].workspaceMemberId);
  assert.deepEqual((await request('/api/workspace/context', cookie)).data.context, switched.context);
  const explicit = async (id: string) => (await request('/api/workspace/context', cookie, 'GET', undefined,
    { 'x-od-workspace-id': id })).data.context;
  assert.equal((await explicit('w0')).permissions.canManageBilling, true);
  assert.equal((await explicit('w2')).permissions.canWriteSyncedFiles, false);
  const logout = (body: object, headers = {}) => request(vela + '/logout', cookie, 'POST', body, headers);
  assert.equal((await logout({}, { origin: 'https://evil.test' })).status, 403);
  assert.equal((await logout({}, { referer: 'https://evil.test/' })).status, 403);
  assert.equal((await logout({ expectedCredentialRevision: 'old' })).status, 409);
  assert.equal((await logout({ expectedAppUserId: 'other' })).status, 409);
  const result = await logout({ expectedAppUserId: 'canonical', expectedCredentialRevision: status.credentialRevision }, { origin });
  assert.deepEqual(result.data, { ok: true, revocationPending: false, legacyCredentialNotRevoked: false });
  assert.match(result.cookies[0]!, /od_session=; .*Max-Age=0/);
  assert.equal((await request(vela + '/status', cookie)).data.loggedIn, false);
});

test('callback rejects bad state, transaction cookie, issuer, invalid claims and inactive accounts', async t => {
  const { request, start, state } = await fixture(t);
  const error = await request('/auth/callback?error=access_denied%26x');
  assert.equal(error.location, '/?authError=access_denied%26x');
  assert.match(error.cookies[0]!, /Max-Age=0/);
  for (const bad of ['state', 'cookie', 'iss', 'signature', 'nonce', 'expired', 'missingExp', 'issuer', 'aud', 'alg', 'inactive']) {
    state.invalid = bad;
    state.inactive = bad === 'inactive';
    const { callback, tx } = await start();
    const url = callback + (bad === 'iss' ? '&iss=other' : bad === 'state' ? 'x' : '');
    const result = await request(url, bad === 'cookie' ? tx + 'x' : tx);
    assert.equal(result.status, state.inactive ? 403 : 400, bad);
    assert.equal(result.cookies.length, 1);
    assert.match(result.cookies[0]!, /od_oidc_tx=; .*Max-Age=0/);
  }
  assert.equal(state.exchanges, 8);
  assert.equal(state.discoveries, 1);
});

test('unsafe redirects fall back to root, logout and AMR deactivation invalidate old cookies', async t => {
  const { request, signIn, state } = await fixture(t);
  for (const path of ['//evil.test', '/\\evil.test', '/x\ny', 'https://evil.test', '/x/..//evil.test']) {
    const { cookie, location } = await signIn(path);
    assert.equal(location, '/');
    assert.equal((await request('/auth/logout', cookie)).location, origin + '/');
    assert.equal((await request('/auth/me', cookie)).status, 401);
  }
  const first = await signIn();
  assert.equal((await request('/auth/logout', first.cookie, 'POST', {}, { origin: 'null' })).status, 403);
  assert.deepEqual((await request('/auth/logout', first.cookie, 'POST')).data, { ok: true });
  const { cookie } = await signIn();
  state.inactive = true;
  assert.equal((await request(vela + '/status', cookie)).data.sessionState, 'signed_out');
  state.inactive = false;
  assert.equal((await request('/auth/session', cookie)).data.authenticated, false);
});

test('browser session authorizes design and archive routes against canonical AMR workspaces', async t => {
  const queries: (readonly unknown[])[] = [];
  const { signIn, request, state } = await fixture(t, {
    bindAuthorize: createRuntimeAuthorizer(env), shelf: createMemoryShelf(),
    db: {
      async query(_sql, args) {
        queries.push(args ?? []);
        return { rows: [], rowCount: 0 };
      },
      async withTransaction() { throw new Error('Unexpected write'); },
    },
  });
  const projects = '/api/design/workspaces/w3/projects';
  assert.equal((await request(projects)).status, 401);
  const { cookie } = await signIn();
  assert.equal((await request('/auth/session', cookie)).data.authenticated, true);
  assert.equal((await request('/api/design/templates', cookie)).status, 200);
  const spoof = { 'x-od-workspace-role': 'owner', 'x-od-workspace-member-id': 'spoofed' };
  assert.equal((await request(projects, cookie, 'GET', undefined, spoof)).status, 403);
  assert.equal((await request(projects, cookie, 'GET', undefined, { 'x-od-workspace-id': 'w2' })).status, 403);
  assert.equal((await request(projects, cookie, 'GET', undefined, {
    'x-od-workspace-role': 'owner', 'x-od-workspace-member-id': 'm-w3',
  })).status, 200);
  assert.deepEqual(queries, [['w3', 'm-w3']]);
  assert.equal((await request('/api/design/workspaces/other/projects', cookie)).status, 403);
  const archive = (ws: string) => '/api/workspaces/' + ws + '/archives/negotiate';
  const manifest = { sourceProjectId: 'desktop', files: [
    { path: 'index.html', blobSha256: 'a'.repeat(64), sizeBytes: 10 },
  ] };
  assert.equal((await request(archive('w1'), cookie, 'POST', manifest, { origin })).status, 503);
  assert.equal((await request(archive('w2'), cookie, 'POST', manifest, { origin })).status, 403);
  assert.equal((await request(archive('w3'), cookie, 'POST', manifest, { origin: 'https://other.test' })).status, 403);
  const result = await request(archive('w3'), cookie, 'POST', manifest, { origin });
  assert.equal(result.status, 200);
  assert.equal(result.data.status, 'upload_required');
  assert.deepEqual(queries[1]?.slice(0, 2), ['w3', 'm-w3']);
  state.inactive = true;
  assert.equal((await request(projects, cookie)).status, 401);
  state.inactive = false;
  assert.equal((await request(projects, cookie)).status, 401);
  assert.equal(queries.length, 2);
});
