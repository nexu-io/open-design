import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { handleMemberRoute, isMemberRoute, type MemberChange } from '../src/auth/members.js';
import { createApp } from '../src/app.js';
import { authRoutes } from '../src/auth/routes.js';
import type { Identity } from '../src/auth/identity.js';

function fixture(t: TestContext) {
  const session = { authUserId: 'sub', appUserId: 'user' };
  const workspace: NonNullable<Identity['workspace']> = {
    workspaceId: 'ws', workspaceMemberId: 'me', role: 'owner', workspaceType: 'personal',
    workspaceName: 'Home', lifecycleState: 'active', effectiveWriteAccess: 'writable',
  };
  const headers: Record<string, string> = { 'x-od-workspace-id': 'ws', 'x-od-workspace-member-id': 'me', authorization: 'Bearer untrusted' };
  const selected: string[] = [];
  const changes: MemberChange[] = [];
  const replies: Response[] = [];
  const calls: Array<{ path: string; method: string; key: string | null; body: unknown }> = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    const requestHeaders = new Headers(init.headers);
    assert.equal(url.origin, 'https://amr.test');
    assert.equal(init.redirect, 'error');
    assert.equal(requestHeaders.get('authorization'), 'Bearer delegated');
    assert.equal(requestHeaders.has('cookie'), false);
    assert.equal(requestHeaders.has('x-internal-token'), false);
    calls.push({ path: url.pathname, method: init.method!, key: requestHeaders.get('Idempotency-Key'),
      body: init.body ? JSON.parse(String(init.body)) : null });
    return replies.shift() ?? Response.json({ error: 'unexpected' }, { status: 500 });
  });
  const options = {
    session, env: { OPENDESIGN_CONSOLE_URL: 'https://console.test/cloud', OPENDESIGN_API_URL: 'https://amr.test' },
    lookup: async (): Promise<Identity> => ({ ...session, email: '', name: null, image: null, workspace, workspaces: [] }),
    select: async (id: string) => { selected.push(id); },
    onMemberChange: async (e: MemberChange) => { changes.push(e); },
  };
  const request = (path: string, body: Record<string, unknown> = {}, method = 'POST', authorized = true) =>
    handleMemberRoute({ ...options, path: '/api/workspace/' + path, req: { method, headers },
      ...(authorized && { userAuthorization: 'Bearer delegated' }), body: async () => body });
  const me = () => replies.push(Response.json({ id: 'user' }));
  return { request, calls, changes, selected, replies, workspace, headers, me };
}

const target = { id: 'target', appUserId: 'other', workspaceId: 'ws', role: 'member', status: 'active', displayLabel: 'Other' };
const owner = { ...target, id: 'owner', appUserId: 'owner-app', role: 'owner' };
const roster = (...members: unknown[]) => Response.json({ workspaceId: 'ws', members });
const sent = { id: 'inv', workspaceId: 'ws', deliveryStatus: 'sent', token: 'single-use' };

test('console uses verified workspace and configured base, with no AMR credential in the browser', async t => {
  const f = fixture(t);
  f.workspace.role = 'member';
  assert.equal(isMemberRoute('GET', '/api/workspace/members/console'), true);
  assert.equal(isMemberRoute('GET', '/api/workspace/invite/accept'), false);
  assert.deepEqual(await f.request('members/console', {}, 'GET', false), { url: 'https://console.test/cloud/team?workspaceId=ws' });
  await assert.rejects(f.request('members', {}, 'GET', false), { status: 401 });
  f.headers['x-od-workspace-member-id'] = 'replaced';
  await assert.rejects(f.request('members/console', {}, 'GET', false), { status: 403 });
  assert.equal(f.calls.length, 0);
});

test('rejects mismatched user credentials, frozen writes and member escalation before mutation', async t => {
  const f = fixture(t);
  f.replies.push(Response.json({ id: 'unrelated' }));
  await assert.rejects(f.request('members', {}, 'GET'), { status: 403 });
  f.workspace.role = 'member';
  for (const action of ['invite/resend', 'invite/revoke', 'invite']) {
    f.me();
    await assert.rejects(f.request(action, { inviteId: 'inv', invites: [{ email: 'a@example.test', role: 'admin' }] }), { status: 403 });
  }
  f.me();
  f.workspace.lifecycleState = 'locked';
  await assert.rejects(f.request('invite/check', { email: 'a@example.test' }), { status: 403 });
  assert.ok(f.calls.every(c => c.path === '/api/v1/me'));
});

test('members check duplicates and submit independent invitations with per-row retry keys', async t => {
  const f = fixture(t);
  f.workspace.role = 'member';
  f.me();
  f.replies.push(Response.json({ activePendingInvite: false, existingMember: true }));
  assert.deepEqual(await f.request('invite/check', { email: 'a@example.test' }),
    { activePendingInvite: false, existingMember: true });
  f.me();
  f.replies.push(Response.json(sent), Response.json({ error: 'invite_existing_member' }, { status: 409 }),
    Response.json({}, { status: 401 }));
  const invites = ['a', 'b', 'c', 'd'].map(id => ({ email: id + '@example.test', role: 'member', idempotencyKey: id }));
  assert.deepEqual(await f.request('invite', { invites }), { results: [
    { email: invites[0]!.email, ok: true, inviteId: 'inv', inviteUrl: 'https://console.test/cloud/workspace-invites/single-use' },
    { email: invites[1]!.email, ok: false, error: 'invite_existing_member' },
    { email: invites[2]!.email, ok: false, error: 'no_session' },
    { email: invites[3]!.email, ok: false, error: 'no_session' },
  ] });
  assert.deepEqual(f.calls.slice(3).map(c => c.key), ['a', 'b', 'c']);
  assert.deepEqual(f.calls[3]!.body, { invitedEmail: 'a@example.test', role: 'member' });
});

test('admin revocation and resend use AMR receipt IDs and never forward arbitrary payloads', async t => {
  const f = fixture(t);
  f.workspace.role = 'admin';
  f.me();
  f.replies.push(Response.json(sent));
  assert.deepEqual(await f.request('invite/resend', { inviteId: 'inv' }), {
    ok: true, inviteId: 'inv', inviteUrl: 'https://console.test/cloud/workspace-invites/single-use',
  });
  f.me();
  f.replies.push(Response.json({ workspaceId: 'ws', inviteId: 'inv', status: 'revoked' }));
  assert.deepEqual(await f.request('invite/revoke', { inviteId: 'inv', actorAppUserId: 'admin' }), { ok: true, inviteId: 'inv' });
  assert.deepEqual(f.calls.filter(c => c.method === 'POST').map(c => [c.path, c.body]), [
    ['/api/v1/workspaces/ws/invites/inv/resend', {}], ['/api/v1/workspaces/ws/invites/inv/revoke', {}],
  ]);
});

test('real target roles control member mutations and removal uses only a fresh owner', async t => {
  const f = fixture(t);
  f.workspace.workspaceType = 'team';
  f.workspace.role = 'admin';
  f.me();
  f.replies.push(roster({ ...target, role: 'admin' }));
  await assert.rejects(f.request('members/target', { role: 'member' }, 'DELETE'), { status: 403 });
  f.me();
  await assert.rejects(f.request('members/target/role', { role: 'admin' }, 'PATCH'), { status: 403 });
  f.me();
  f.replies.push(roster(target), Response.json({ ...target, status: 'removed' }), roster(owner));
  await f.request('members/target', {}, 'DELETE');
  assert.deepEqual(f.changes, [{ workspaceId: 'ws', memberId: 'target', appUserId: 'other',
    memberChange: 'removed', ownerMemberId: 'owner', ownerAppUserId: 'owner-app' }]);
});

test('post-removal lookup failure still notifies revocation without an inferred owner', async t => {
  const f = fixture(t);
  f.me();
  f.replies.push(roster(target, owner), Response.json({ ...target, status: 'removed' }), Response.json({}, { status: 503 }));
  await f.request('members/target', {}, 'DELETE');
  assert.deepEqual(f.changes, [{ workspaceId: 'ws', memberId: 'target', appUserId: 'other', memberChange: 'removed' }]);
});

test('owner can change a live role, while roster only exposes public display fields', async t => {
  const f = fixture(t);
  f.me();
  f.replies.push(roster(target));
  assert.deepEqual(await f.request('members', {}, 'GET'), { members: [{ memberId: 'target', displayName: 'Other', role: 'member' }] });
  f.me();
  f.replies.push(roster(target), Response.json({ ...target, role: 'admin' }));
  await f.request('members/target/role', { role: 'admin' }, 'PATCH');
  assert.equal(f.changes[0]?.memberChange, 'updated');
  assert.deepEqual(f.calls.at(-1)?.body, { role: 'admin' });
});

test('acceptance rechecks the resulting member and returns only a local destination', async t => {
  const f = fixture(t);
  const accept = () => f.request('invite/accept', { token: 'inv', returnTo: 'https://other.test/' });
  f.me();
  f.replies.push(Response.json({ workspaceId: 'ws', workspaceMemberId: 'removed' }));
  await assert.rejects(accept(), { status: 403 });
  assert.deepEqual(f.selected, []);
  f.me();
  f.replies.push(Response.json({ workspaceId: 'ws', workspaceMemberId: 'me', continuation: { nonce: 'private' } }));
  const result = await accept();
  assert.deepEqual(f.selected, ['ws']);
  assert.equal('returnTo' in result && result.returnTo, '/');
  assert.ok(!('continuation' in result));
});

test('browser route enforces origin, live selection and delegation before any member API', async t => {
  const origin = 'https://design.test';
  const env = {
    NODE_ENV: 'test', APP_PUBLIC_ORIGIN: origin, OIDC_ISSUER: 'https://idp.test',
    OIDC_CALLBACK_URL: origin + '/auth/callback', OIDC_CLIENT_ID: 'design', OIDC_CLIENT_SECRET: 'test-only',
    AMR_API_INTERNAL_URL: 'https://internal.test', OPENDESIGN_INTERNAL_API_TOKEN: 'test-only',
    OPENDESIGN_CONSOLE_URL: 'https://console.test/cloud',
  };
  const auth = authRoutes(env, {
    async read() { return { id: 's', appUserId: 'actor', authUserId: 'sub', activeWorkspaceId: 'personal',
      credentialRevision: '1', name: null, avatarUrl: null, email: '' }; },
    async create() { throw Error('unexpected login'); }, async select() { throw Error('unexpected selection'); },
    async revoke() {}, async close() {},
  });
  const app = createApp('https://preview.test', { postgres: undefined, redis: undefined, storage: undefined }, undefined, auth);
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => { app.close(); auth.close(); });
  const addr = app.address();
  assert(addr && typeof addr !== 'string');
  const base = 'http://127.0.0.1:' + addr.port + '/api/workspace/';
  const client = globalThis.fetch;
  let lookups = 0;
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.pathname, '/api/internal/identity/sub');
    assert.equal(url.searchParams.get('workspaceId'), 'selected');
    assert.equal(new Headers(init.headers).has('authorization'), false);
    lookups++;
    return Response.json({ active: true, authUserId: 'sub', appUserId: 'actor', workspaces: [],
      workspace: { workspaceId: 'selected', workspaceMemberId: 'm', workspaceName: 'Team',
        role: 'member', workspaceType: 'team', lifecycleState: 'active', effectiveWriteAccess: 'writable' } });
  });
  const headers = { cookie: 'od_session=' + 'a'.repeat(43), 'x-od-workspace-id': 'selected',
    'x-od-workspace-member-id': 'm', authorization: 'Bearer untrusted', origin };
  const consoleResult = await client(base + 'members/console', { headers });
  assert.deepEqual(await consoleResult.json(), { url: 'https://console.test/cloud/team?workspaceId=selected' });
  const blocked = await client(base + 'invite', { method: 'POST', headers: { ...headers, origin: 'https://other.test' } });
  assert.equal(blocked.status, 403);
  assert.equal(lookups, 1);
  const denied = await client(base + 'invite', { method: 'POST', headers });
  assert.equal(denied.status, 401);
  assert.deepEqual(await denied.json(), { error: 'AMR_USER_AUTH_REQUIRED' });
});

test('a mixed-case duplicate in a batch creates a single AMR invitation', async t => {
  const f = fixture(t);
  f.me();
  f.replies.push(Response.json(sent));
  const invites = ['alias@example.test', 'Alias@example.test'].map(email => ({ email, role: 'member' }));
  const result = await f.request('invite', { invites });
  assert.deepEqual((result as { results: { error?: string }[] }).results.map(row => row.error),
    [undefined, 'invite_duplicate']);
  assert.equal(f.calls.filter(c => c.path.endsWith('/invites')).length, 1);
});

test('console validates each intent against the live AMR role, workspace and write access', async t => {
  const f = fixture(t);
  const open = (intent: string) => {
    f.headers['x-od-console-intent'] = intent;
    return f.request('members/console', {}, 'GET', false);
  };
  const invited = { url: 'https://console.test/cloud/team?workspaceId=ws&invite=auto' };
  assert.deepEqual(await open('invite'), invited);
  await assert.rejects(open('members'), { status: 403 });
  f.workspace.workspaceType = 'team';
  for (const role of ['admin', 'owner'] as const) {
    f.workspace.role = role;
    assert.deepEqual(await open('members'), { url: 'https://console.test/cloud/team?workspaceId=ws' });
    assert.deepEqual(await open('invite'), invited);
  }
  f.workspace.role = 'member';
  f.headers['x-od-workspace-role'] = 'owner';
  await assert.rejects(open('members'), { status: 403 });
  assert.deepEqual(await open('invite'), invited);
  await assert.rejects(open('unknown'), { status: 400 });
  f.workspace.effectiveWriteAccess = 'read_only';
  await assert.rejects(open('invite'), { status: 403 });
  f.workspace.effectiveWriteAccess = 'writable';
  f.workspace.role = 'owner';
  f.workspace.lifecycleState = 'locked';
  await assert.rejects(open('members'), { status: 403 });
  await assert.rejects(open('invite'), { status: 403 });
  assert.deepEqual(f.calls, []);
});

test('idempotent invitation replay never fabricates a link and resend exposes only the rotated token', async t => {
  const f = fixture(t);
  f.me();
  f.replies.push(Response.json({ ...sent, token: undefined }));
  const row = { email: 'a@example.test', role: 'member', idempotencyKey: 'previous' };
  assert.deepEqual(await f.request('invite', { invites: [row] }), {
    results: [{ email: row.email, inviteId: 'inv', ok: true }],
  });
  f.me();
  f.replies.push(Response.json({ ...sent, token: 'rotated' }));
  assert.deepEqual(await f.request('invite/resend', { inviteId: 'inv', token: 'old' }), {
    inviteId: 'inv', ok: true, inviteUrl: 'https://console.test/cloud/workspace-invites/rotated',
  });
  assert.deepEqual(f.calls.at(-1)?.body, {});
});
