import { apiUrl } from '../../shared/api-paths.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono } from 'hono';
import { createAuthMiddleware, optionalBrowserAuth, type AuthEnv } from '../../src/auth/middleware.ts';
import { createBrowserSession, SESSION_COOKIE_NAME } from '../../src/auth/session.ts';
import { InMemoryAuthStore } from '../../src/auth/store.ts';
import { studioOwner, studioOwnerHeaders, studioOwnerLabel } from '../../src/auth/studio-owner.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { makeGatewayConfig } from './gateway-config.fixture.ts';

function session(userId: string, workspaceId: string): AuthContext {
  return { authMethod: 'session_cookie', authMode: 'oidc', userId, workspaceId, scopes: [], role: 'viewer', entry: 'web' };
}

function appFor(auth?: AuthContext) {
  const app = new Hono<AuthEnv>();
  app.use('*', studioOwner);
  app.use('*', async (c, next) => {
    if (auth) c.set('auth', auth);
    await next();
  });
  app.get('/auth/me', c => auth ? c.json({ authenticated: true }) : c.json({ errorCode: 'auth_required' }, 401));
  app.get(apiUrl('projects'), c => c.json({}, 200, { 'Cache-Control': 'public, max-age=300' }));
  return app;
}

test('browser responses use the resolved user and workspace on both Hono and the Node bridge', async () => {
  const labels = new Set<string>();
  for (const auth of [session('one', 'first'), session('two', 'first'), session('one', 'second')]) {
    const app = appFor(auth);
    const label = (await app.request('/auth/me')).headers.get('X-Studio-Owner');
    assert.match(label!, /^[a-f0-9]{64}$/);
    labels.add(label!);
    const response = await app.request(apiUrl('projects'));
    const bridge = new Headers();
    studioOwnerHeaders(auth, (name, value) => bridge.set(name, value));
    for (const headers of [response.headers, bridge]) {
      assert.equal(headers.get('X-Studio-Owner'), label);
      assert.equal(headers.get('Cache-Control'), 'private, no-store');
      assert.equal(headers.get('CDN-Cache-Control'), 'no-store');
      assert.equal(headers.get('Cloudflare-CDN-Cache-Control'), 'no-store');
    }
  }
  assert.equal(labels.size, 3);
});

test('guest and unauthorized responses carry no ownership assertion', async () => {
  const app = appFor();
  const guest = await app.request(apiUrl('projects'));
  const unauthorized = await app.request('/auth/me');
  assert.equal(guest.status, 200);
  assert.equal(unauthorized.status, 401);
  assert.equal(guest.headers.get('Cache-Control'), 'public, max-age=300');
  for (const response of [guest, unauthorized]) assert.equal(response.headers.has('X-Studio-Owner'), false);
});

test('optional browser auth rejects a stale owner before dispatch and labels only signed-in plays', async () => {
  const config = makeGatewayConfig();
  const store = new InMemoryAuthStore();
  const { user, workspace } = store.seedWorkspace({ role: 'owner' });
  const browser = await createBrowserSession(store, { userId: user.id, workspaceId: workspace.id });
  const owner = studioOwnerLabel(session(user.id, workspace.id));
  const app = new Hono<AuthEnv>();
  const path = apiUrl('games/example/play');
  const players: (string | undefined)[] = [];
  app.use('*', studioOwner);
  app.post(path, optionalBrowserAuth(createAuthMiddleware({ config, store }), () => true), c => {
    players.push(c.get('auth')?.userId);
    return c.json({ ok: true });
  });
  const play = (token: string, label: string) => app.request(path, {
    method: 'POST',
    headers: { origin: config.APP_PUBLIC_ORIGIN, cookie: `${SESSION_COOKIE_NAME}=${token}`, 'X-Studio-Owner': label },
  });

  const rejected = await play(browser.token, studioOwnerLabel(session(user.id, 'previous-workspace')));
  assert.equal(rejected.status, 409);
  assert.equal((await rejected.json() as { errorCode: string }).errorCode, 'studio_owner_changed');
  assert.deepEqual(players, []);

  const signedIn = await play(browser.token, owner);
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.headers.get('X-Studio-Owner'), owner);
  assert.deepEqual(players, [user.id]);

  const guest = await play('expired', owner);
  assert.equal(guest.status, 200);
  assert.equal(guest.headers.has('X-Studio-Owner'), false);
  assert.deepEqual(players, [user.id, undefined]);
});

test('the tab and draft must both match the session and cannot select a workspace', async () => {
  const config = makeGatewayConfig();
  const store = new InMemoryAuthStore();
  const { user, workspace } = store.seedWorkspace({ role: 'owner' });
  const browser = await createBrowserSession(store, { userId: user.id, workspaceId: workspace.id });
  const app = new Hono<AuthEnv>();
  const path = apiUrl('projects');
  const calls: string[] = [];
  app.post(path, createAuthMiddleware({ config, store }), c => {
    calls.push(c.get('auth').workspaceId);
    return c.json({ ok: true });
  });
  const write = (headers: Record<string, string>) => app.request(path, {
    method: 'POST',
    headers: { origin: config.APP_PUBLIC_ORIGIN, cookie: `${SESSION_COOKIE_NAME}=${browser.token}`, ...headers },
  });
  const tab = { 'X-Studio-Owner': studioOwnerLabel(session(user.id, workspace.id)) };
  const draft = { 'x-studio-draft-user-id': user.id, 'x-studio-draft-workspace-id': workspace.id };
  const staleTab = await write({ ...draft, 'X-Studio-Owner': studioOwnerLabel(session('previous', workspace.id)) });
  assert.equal(staleTab.status, 409);
  assert.equal((await staleTab.json()).errorCode, 'studio_owner_changed');
  const staleDraft = await write({ ...tab, ...draft, 'x-studio-draft-workspace-id': 'previous' });
  assert.equal(staleDraft.status, 409);
  assert.equal((await staleDraft.json()).code, 'DRAFT_WORKSPACE_MISMATCH');
  for (const headers of [tab, { ...tab, ...draft }]) {
    assert.equal((await write({ ...headers, 'x-openmotion-workspace-id': 'previous' })).status, 409);
  }
  assert.deepEqual(calls, []);
  assert.equal((await write({ ...tab, ...draft })).status, 200);
  assert.deepEqual(calls, [workspace.id]);
});
