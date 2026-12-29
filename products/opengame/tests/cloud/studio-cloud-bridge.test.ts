import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { text } from 'node:stream/consumers';
import { it } from 'node:test';
import { getRequestListener } from '@hono/node-server';
import { CLOUD_API_PREFIX, LEGACY_API_PREFIX } from '../../shared/api-paths.ts';
import { setGameShelfForTesting } from '../../gateway/cloud/shelf/client.ts';
import { InMemoryAuthStore, SESSION_COOKIE_NAME, createBrowserSession } from '../../src/auth/index.ts';
import { loadCloudBridge } from '../../src/entrypoints/api.ts';
import { parseConfig } from '../../src/infra/config.ts';
import {
  MERGED_ORIGIN, MERGED_SITE_BASE_ENV, PUBLIC_ORIGIN, createMergedSiteTestApp, createMergedSiteTestRuntime, studioHttpRequest,
} from './merged-site-harness.ts';

it('dispatches signed-in Studio requests to the same Cloud Bridge routes as the legacy host', async t => {
  const root = await createMergedSiteTestRuntime();
  await mkdir(root + '/templates/games', { recursive: true });
  const gateway = 'gateway.example.test';
  const env = {
    APP_MERGED_SITE_GATEWAY_HOST: gateway,
    APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN,
    APP_MERGED_SITE_PASSTHROUGH: 'true',
    APP_DATA_DIR: root,
    LOG_LEVEL: 'error',
    APP_DEPLOYMENT_MODE: 'cloud',
    PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test',
  };
  setGameShelfForTesting({} as never);
  t.after(async () => {
    setGameShelfForTesting(undefined);
    await rm(root, { recursive: true, force: true });
  });
  const store = new InMemoryAuthStore();
  const actor = { workspaceId: randomUUID(), userId: randomUUID() };
  store.seedWorkspace({ ...actor, email: 'editor@example.test', role: 'editor' });
  const session = await createBrowserSession(store, actor);
  const app = createMergedSiteTestApp(root, env, store);
  const bridge = await loadCloudBridge(parseConfig({ ...MERGED_SITE_BASE_ENV, ...env }), store);
  const handle = t.mock.method(bridge, 'handleRequest');
  const server = createServer(getRequestListener(app.fetch));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await server[Symbol.asyncDispose]();
    await bridge.close();
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const { port } = address;
  async function checkRoute(path: string, guestStatus: number, method = 'GET') {
    for (const signedIn of [false, true]) {
      for (const prefix of ['', '/studio']) {
        const target = path + '?next=%2Fstudio%2F&x=1&x=2';
        const headers: Record<string, string> = { origin: prefix ? MERGED_ORIGIN : PUBLIC_ORIGIN };
        if (prefix) {
          headers['x-forwarded-host'] = gateway;
          headers['x-od-public-origin'] = MERGED_ORIGIN;
        }
        if (signedIn) headers['cookie'] = SESSION_COOKIE_NAME + '=' + session.token;
        handle.mock.resetCalls();
        const body = method === 'POST' ? '{"name":"sample"}' : undefined;
        if (body) headers['content-type'] = 'application/json';
        const res = await studioHttpRequest(port, prefix + target, method, headers, body);
        const label = prefix + path + ' signedIn=' + signedIn;
        assert.equal(res.status, signedIn ? 200 : guestStatus, label);
        assert.equal(handle.mock.callCount(), signedIn ? 1 : 0, label);
        if (signedIn && body) assert.equal(res.body, body, label);
        if (signedIn) assert.equal(handle.mock.calls[0]!.arguments[0].url, target, label);
      }
    }
  }

  for (const api of [CLOUD_API_PREFIX, LEGACY_API_PREFIX]) {
    await checkRoute(api + '/agent-runtimes', 200);
    await checkRoute(api + '/games', 200);
    await checkRoute(api + '/super-agent/preferences', 401);
  }
  await checkRoute('/cloud-api/settings/agents', 401);

  const write = await studioHttpRequest(port, '/studio/cloud-api/super-agent/chats', 'POST', {
    'x-forwarded-host': gateway,
    'x-od-public-origin': MERGED_ORIGIN,
    origin: MERGED_ORIGIN,
    referer: MERGED_ORIGIN + '/studio/explore?tab=recent',
    cookie: SESSION_COOKIE_NAME + '=' + session.token,
    'content-type': 'application/json',
  }, '{}');
  assert.equal(write.status, 200, write.body);
  assert.ok(JSON.parse(write.body).conversation.id);
  const forwarded = handle.mock.calls.at(-1)!.arguments[0].headers;
  assert.equal(forwarded.origin, PUBLIC_ORIGIN);
  assert.equal(forwarded.referer, PUBLIC_ORIGIN + '/explore?tab=recent');

  // Stop at the bridge boundary for persistence-backed routes and verify the original body stream.
  handle.mock.mockImplementation(async (req, res) => {
    res.end(await text(req));
  });
  await checkRoute(LEGACY_API_PREFIX + '/design/projects', 401);
  for (const api of [CLOUD_API_PREFIX, LEGACY_API_PREFIX]) {
    await checkRoute(api + '/games/sample/remix-state', 401, 'POST');
    for (const action of ['open', 'import', 'acquire']) {
      await checkRoute(api + '/model-catalog/' + action, 401, 'POST');
    }
  }
});
