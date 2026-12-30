import { apiUrl } from '../../shared/api-paths.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono } from 'hono';
import type { AuthEnv } from '../../src/auth/middleware.ts';
import { studioOwner, studioOwnerHeaders } from '../../src/auth/studio-owner.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';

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
