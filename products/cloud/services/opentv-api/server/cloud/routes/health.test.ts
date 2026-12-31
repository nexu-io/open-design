import assert from 'node:assert/strict';
import test from 'node:test';
import type { Pool } from 'pg';
import { amr } from '../auth/amr.ts';
import { storage } from '../storage/index.ts';
import { cloudApp } from './index.ts';

const env = {
  APP_PUBLIC_ORIGIN: 'https://app.example.org',
  INTERACTIVE_PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.org',
  OPENGAME_INTERNAL_BASE_URL: 'https://host.example.org',
  APP_SESSION_RESOLVE_TOKEN: 'test',
  AMR_API_INTERNAL_URL: 'https://amr.example.org',
  AMR_INTERNAL_TOKEN: 'test',
  S3_BUCKET: 'tv-assets',
};
const headers = { host: 'app.example.org' };

const anonymousSession: typeof fetch = async () => Response.json({ authenticated: false }, { status: 401 });

test('anonymous health aliases match readiness with PostgreSQL up or down', async t => {
  let available = true;
  const db = { async query() { if (!available) throw new Error('PG down'); } } as unknown as Pool;
  const store = storage(env);
  t.after(() => store.client.destroy());
  const app = cloudApp(db, amr(env), store, env, undefined, undefined, undefined, anonymousSession);
  for (const status of [200, 503]) {
    available = status === 200;
    for (const path of ['/api/opentv/health', '/api/health']) {
      const ready = await app.request(path + '/ready', { headers });
      const alias = await app.request(path, { headers });
      assert.equal(ready.status, status);
      assert.equal(alias.status, status, path);
      const body = await alias.text();
      assert.equal(body, await ready.text(), path);
      if (available) assert.equal(body, 'ok');
    }
  }
});

test('anonymous requests to other OpenTV paths still require a workspace', async t => {
  const db = { query: async () => ({ rows: [] }) } as unknown as Pool;
  const store = storage(env);
  t.after(() => store.client.destroy());
  const app = cloudApp(db, amr(env), store, env, undefined, undefined, undefined, anonymousSession);
  for (const path of ['/api/opentv/health/unknown', '/api/opentv/features']) {
    const response = await app.request(path, { headers });
    assert.equal(response.status, 403, path);
  }
});

test('configured Redis must reply PONG for readiness and never gates liveness', async t => {
  const db = { query: async () => ({ rows: [] }) } as unknown as Pool;
  const store = storage(env);
  t.after(() => store.client.destroy());
  const ping = t.mock.fn(async () => 'PONG');
  const app = cloudApp(db, amr(env), store, { ...env, REDIS_URL: 'redis://cache.example.org' }, undefined, { ping });
  assert.equal((await app.request('/api/health/ready', { headers })).status, 200);
  ping.mock.mockImplementation(async () => { throw new Error('Redis down'); });
  assert.equal((await app.request('/api/health/ready', { headers })).status, 503);
  assert.equal((await app.request('/api/health/live', { headers })).status, 200);
  assert.equal(ping.mock.callCount(), 2);
});

test('OPEND-8520: concurrent remake/page-load GET burst coalesces session resolve, auth upsert, and AMR catalog', async t => {
  let resolveCalls = 0;
  let catalogCalls = 0;
  let sessionUpserts = 0;

  const db = {
    async query(sql: string) {
      if (sql.includes('INSERT INTO tv_auth_sessions')) {
        sessionUpserts += 1;
        await new Promise(r => setTimeout(r, 10));
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const upstreamFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/api/internal/session/resolve')) {
      resolveCalls += 1;
      await new Promise(r => setTimeout(r, 15));
      return new Response(
        JSON.stringify({
          authenticated: true,
          sessionId: 'sess-burst-1',
          user: { authUserId: 'auth-b1', appUserId: 'app-b1' },
          activeWorkspaceId: 'ws-b1',
          workspaces: [
            {
              workspaceId: 'ws-b1',
              workspaceMemberId: 'mem-b1',
              role: 'owner',
              lifecycleState: 'active',
              effectiveWriteAccess: 'writable',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (url.includes('/v1/media/models')) {
      catalogCalls += 1;
      await new Promise(r => setTimeout(r, 15));
      return new Response(
        JSON.stringify({ models: [{ model: 'nano-banana-3', kind: 'image', display_name: 'Nano Banana 3' }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };

  const store = storage(env);
  t.after(() => store.client.destroy());
  const app = cloudApp(db, amr(env, upstreamFetch), store, env, undefined, undefined, undefined, upstreamFetch);

  const burstHeaders = {
    ...headers,
    cookie: 'om_session=burst-cookie-1',
    'x-od-workspace-id': 'ws-b1',
  };
  const paths = [
    '/api/opentv/remake/capabilities',
    '/api/opentv/remake/adapt/sessions',
    '/api/opentv/remake/library',
    '/api/opentv/models',
    '/api/opentv/projects/templates',
    '/api/opentv/account/status',
  ];
  const results = await Promise.all(paths.map(path => app.request(path, { headers: burstHeaders })));
  for (let i = 0; i < results.length; i++) {
    assert.equal(results[i].status, 200, `${paths[i]} should return 200`);
  }
  assert.equal(resolveCalls, 1, '6 concurrent GETs must coalesce into 1 session/resolve call');
  assert.equal(sessionUpserts, 1, '6 concurrent GETs must coalesce into 1 tv_auth_sessions upsert');
  assert.equal(catalogCalls, 1, 'concurrent /models and /projects/templates must share 1 AMR catalog fetch');

  // Cloud feature flags endpoint exposes MultiCanvas: false alongside SingleMainShell: true
  const featRes = await app.request('/api/opentv/features', { headers: burstHeaders });
  assert.equal(featRes.status, 200);
  const features = await featRes.json() as Record<string, unknown>;
  assert.equal(features.SingleMainShell, true);
  assert.equal(features.MultiCanvas, false);

  // A mutation request must still verify session live (never served from read cache)
  const postRes = await app.request('/api/opentv/remake/capabilities', {
    method: 'POST',
    headers: { ...burstHeaders, origin: 'https://app.example.org', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(postRes.status, 404);
  assert.equal(resolveCalls, 2, 'POST must bypass read cache and resolve session live');
});

test('model catalog failures log only safe metadata and preserve the warning response', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const db = { query: async () => ({ rows: [], rowCount: 1 }) } as unknown as Pool;
  const upstream: typeof fetch = async input => {
    if (String(input).includes('/api/internal/session/resolve')) {
      return Response.json({
        authenticated: true, sessionId: 'session', user: { authUserId: 'auth', appUserId: 'app' },
        activeWorkspaceId: 'ws', workspaces: [{ workspaceId: 'ws', workspaceMemberId: 'member',
          role: 'owner', lifecycleState: 'active', effectiveWriteAccess: 'writable' }],
      });
    }
    return Response.json({ code: 'PRIVATE_TOKEN', message: 'Authorization: Bearer secret' }, { status: 503 });
  };
  const store = storage(env);
  t.after(() => store.client.destroy());
  const app = cloudApp(db, amr(env, upstream), store, env, undefined, undefined, undefined, upstream);
  const response = await app.request('/api/opentv/models', { headers: { ...headers, cookie: 'om_session=private' } });
  assert.equal(response.status, 200);
  const message = 'AMR model catalog temporarily unavailable';
  assert.deepEqual(await response.json(), {
    models: [], warnings: [{ providerId: 'opendesign-account', code: 'media_catalog_failed', message }],
  });
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [
    ['media_catalog_failed', { name: 'Denied', status: 503, code: 'MEDIA_UNAVAILABLE', message }],
  ]);
});

test('public guest catalog endpoints serve read-only features and official templates without auth while keeping private routes protected', async t => {
  const db = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as Pool;
  const upstream: typeof fetch = async input => {
    if (String(input).includes('/api/internal/session/resolve')) {
      return Response.json({ authenticated: false }, { status: 401 });
    }
    return Response.json({ templates: [] });
  };
  const store = storage(env);
  t.after(() => store.client.destroy());
  const app = cloudApp(db, amr(env, upstream), store, env, undefined, undefined, undefined, upstream);

  const pubFeatures = await app.request('/api/opentv/public/features', { headers });
  assert.equal(pubFeatures.status, 200);
  assert.equal(pubFeatures.headers.get('cache-control'), 'public, max-age=60');
  assert.equal((await pubFeatures.json() as { SingleMainShell?: boolean }).SingleMainShell, true);

  const interactiveRes = await app.request('/api/opentv/interactive/templates?locale=zh-CN', { headers });
  assert.equal(interactiveRes.status, 200);
  assert.equal(interactiveRes.headers.get('cache-control'), 'public, max-age=60');
  const interactiveBody = await interactiveRes.json() as { templates: unknown[] };
  assert.ok(interactiveBody.templates.length > 0);

  const pubTemplates = await app.request('/api/opentv/public/templates?locale=zh-CN&view=summary', { headers });
  assert.equal(pubTemplates.status, 200);
  const pubBody = await pubTemplates.json() as { templates: Array<{ id: string }> };
  assert.ok(pubBody.templates.some(tpl => tpl.id === 'tpl-short-drama-9x16'));

  const pubPreview = await app.request('/api/opentv/public/templates/tpl-short-drama-9x16/preview?locale=zh-CN', { headers });
  assert.equal(pubPreview.status, 200);
  const previewBody = await pubPreview.json() as { readOnly?: boolean; template?: { id: string } };
  assert.equal(previewBody.readOnly, true);
  assert.equal(previewBody.template?.id, 'tpl-short-drama-9x16');

  // Private routes must remain auth-gated.
  for (const path of ['/api/opentv/features', '/api/opentv/projects/templates', '/api/opentv/projects']) {
    const res = await app.request(path, { headers: { ...headers, cookie: 'om_session=guest' } });
    assert.ok(res.status === 401 || res.status === 403, `${path} must reject unauthenticated callers (got ${res.status})`);
  }
});
