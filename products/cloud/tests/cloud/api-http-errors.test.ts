import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { HTTPException } from 'hono/http-exception';
import { MAX_ASSET_BYTES } from '../../shared/asset-limits.ts';
import { createBrowserSession, InMemoryAuthStore, SESSION_COOKIE_NAME } from '../../src/auth/index.ts';
import { STUDIO_CSP_REPORT_PATH } from '../../src/routes/csp-report.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { createCloudNodeLens } from '../../src/infra/node-lens.ts';
import { createMergedSiteTestApp, createMergedSiteTestRuntime, MERGED_ORIGIN, MERGED_SITE_BASE_ENV, PROJECT_ID, PUBLIC_ORIGIN } from './merged-site-harness.ts';

async function fixture(t: TestContext, merged = false, store?: InMemoryAuthStore) {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const lens = createCloudNodeLens({ role: 'api', config: parseConfig(MERGED_SITE_BASE_ENV), version: 'test' });
  const capture = t.mock.method(lens, 'captureError', () => {});
  const logs: string[] = [];
  const logger = createLogger({ sink: (_, line) => logs.push(line) });
  const app = createMergedSiteTestApp(root, merged ? {
    APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN,
    APP_MERGED_SITE_GATEWAY_HOST: 'gateway.example.test',
    APP_MERGED_SITE_PASSTHROUGH: 'true',
    PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test',
    TRUST_PROXY_HOPS: '1',
  } : { APP_DATA_DIR: store ? root : undefined }, store, undefined, { lens, logger });
  return { app, capture, unhandled: () => logs.filter(line => /Unhandled (API|games router) error/.test(line)) };
}

const trackingPath = ['', 'motion-api', 'tracking'].join('/');
for (const [path, kib] of [
  [STUDIO_CSP_REPORT_PATH, 33],
  ['/studio' + STUDIO_CSP_REPORT_PATH, 33],
  [trackingPath, 65],
  [trackingPath + '/webmcp', 3],
  ['/cloud-api/tracking/webmcp', 3],
] as const) {
  test(`oversized POST ${path} returns 413 without reporting a server error`, async t => {
    const { app, capture, unhandled } = await fixture(t, path.startsWith('/studio/'));
    const headers = path.startsWith('/studio/') ? { host: 'gateway.example.test', 'x-od-public-origin': MERGED_ORIGIN } : undefined;
    const response = await app.request(path, { headers, method: 'POST', body: 'x'.repeat(kib * 1024) });
    assert.equal(response.status, 413);
    if (!path.endsWith('/csp-report')) {
      assert.deepEqual(await response.json(), { code: 'INVALID_ARGUMENT', error: 'Payload too large' });
    }
    assert.equal(capture.mock.callCount(), 0);
    assert.deepEqual(unhandled(), []);
  });
}

for (const error of [new Error('private failure'), new HTTPException(503, { message: 'private failure' })]) {
  test(`${error.constructor.name} server failure is logged and reported`, async t => {
    const { app, capture, unhandled } = await fixture(t);
    app.post('/test-failure', () => { throw error; });
    const response = await app.request('/test-failure', { method: 'POST' });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { code: 'INTERNAL_ERROR', error: 'Internal server error' });
    assert.equal(capture.mock.calls[0]?.arguments[0], error);
    assert.equal(unhandled().length, 1);
  });
}

test('HTTP client errors preserve retry instructions without exposing private details', async t => {
  const { app, capture, unhandled } = await fixture(t);
  app.post('/test-limit', () => {
    throw new HTTPException(429, {
      message: 'private message',
      res: new Response('private body', {
        headers: { 'Retry-After': '60', 'Content-Length': '12', 'Content-Encoding': 'gzip' },
      }),
    });
  });
  const response = await app.request('/test-limit', { method: 'POST' });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get('retry-after'), '60');
  assert.equal(response.headers.has('content-length'), false);
  assert.equal(response.headers.has('content-encoding'), false);
  assert.match(response.headers.get('content-type')!, /^application\/json/);
  assert.deepEqual(await response.json(), { code: 'INVALID_ARGUMENT', error: 'Invalid request' });
  assert.equal(capture.mock.callCount(), 0);
  assert.deepEqual(unhandled(), []);
});

const communityPaths = ['motion-api', 'cloud-api'].flatMap(prefix =>
  ['community-follows', 'community-feed/item/like', 'community-feed/item/reactions'].map(route =>
    ['', prefix, 'games', route].join('/')));
const projectPath = ['', 'api', 'projects', PROJECT_ID].join('/');
const studioLimits = [
  [['', 'api', 'fonts', 'prepare'].join('/'), MAX_ASSET_BYTES],
  [projectPath + '/fonts/import', 4096],
  [projectPath + '/text-edits', 32 * 1024 * 1024],
  [projectPath + '/text-edits/batch', 32 * 1024 * 1024],
] as const;

for (const [method, path, limit] of [
  ...communityPaths.map(path => ['PUT', path, 4096] as const),
  ...studioLimits.map(([path, limit]) => ['POST', path, limit] as const),
]) {
  test(`signed-in oversized ${method} ${path} returns 413`, async t => {
    const store = new InMemoryAuthStore();
    const { app, capture, unhandled } = await fixture(t, false, store);
    const { user, workspace } = await store.projectAmrUserAndWorkspace({
      oidcSub: 'subject', appUserId: 'app-1', email: 'person@example.test', displayName: 'Person',
      externalWorkspaceId: 'workspace', workspaceName: 'Personal', role: 'owner',
    });
    const session = await createBrowserSession(store, { userId: user.id, workspaceId: workspace.id });
    // Exercise the declared length check without allocating a full font upload.
    const headers = new Headers({ origin: PUBLIC_ORIGIN, cookie: SESSION_COOKIE_NAME + '=' + session.token });
    if (limit > 4096) headers.set('content-length', String(limit + 1));
    const response = await app.request(path, { method, headers, body: 'x'.repeat(4097) });
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { code: 'INVALID_ARGUMENT', error: 'Payload too large' });
    assert.equal(capture.mock.callCount(), 0);
    assert.deepEqual(unhandled(), []);
  });
}
