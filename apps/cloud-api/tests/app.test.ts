import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { createProbes, readiness, type Probes } from '../src/health.js';

const pass = async () => {};
const allGreen = { postgres: pass, redis: pass, storage: pass };

async function fixture(t: TestContext) {
  const parent = await mkdtemp(join(tmpdir(), 'cloud-web-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const dir = join(parent, 'out');
  await mkdir(join(dir, '_next/static'), { recursive: true });
  await mkdir(join(dir, 'desktop-pet'));
  await writeFile(join(dir, 'index.html'), '<html>首页</html>');
  await writeFile(join(dir, 'desktop-pet/index.html'), '<html>pet</html>');
  await writeFile(join(dir, '_next/static/app.js'), 'console.log(1)');
  return dir;
}

async function start(t: TestContext, probes: Probes, dir?: string) {
  const server = createApp('https://preview.example:443', probes, dir);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); });
  const address = server.address();
  assert(address && typeof address !== 'string');
  return async (path: string, host = 'main.example', method = 'GET', accept = '') => {
    const req = request({ host: '127.0.0.1', port: address.port, path, method, headers: { host, accept } });
    req.end();
    const [res] = await once(req, 'response');
    let data = '';
    for await (const chunk of res) data += chunk;
    const body = data && res.headers['content-type'] === 'application/json' ? JSON.parse(data) : data;
    return { status: res.statusCode, headers: res.headers, body };
  };
}

test('main origin serves the landing response and health endpoints', async (t) => {
  const dir = await fixture(t);
  await rm(join(dir, 'index.html'));
  for (const root of [dir, join(dir, 'absent')]) {
    const get = await start(t, allGreen, root);
    const res = await get('/');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { service: 'OpenDesign Cloud Fixed Test', status: 'running' });
  }
  const get = await start(t, allGreen, await fixture(t));
  const live = await get('/api/health/live');
  assert.equal(live.status, 200);
  assert.equal(live.headers['cache-control'], 'no-store');
  assert.equal(live.headers['set-cookie'], undefined);
  assert.deepEqual(live.body, { ok: true, status: 'live' });
  const ready = await get('/api/health/ready');
  assert.equal(ready.headers['cache-control'], 'no-store');
  assert.equal(ready.status, 200);
  assert(ready.body.version);
  assert.deepEqual(ready.body, {
    ok: true, status: 'ready', version: ready.body.version,
    checks: { postgres: true, redis: true, storage: true },
  });
});

test('GET /api/version reports the cloud runtime without probes, cookies or caching', async t => {
  let calls = 0;
  const get = await start(t, { ...allGreen, postgres: async () => { calls++; } });
  const response = await get('/api/version');
  assert.equal(response.status, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['set-cookie'], undefined);
  assert.equal(calls, 0);
  const ready = await get('/api/health/ready');
  assert.deepEqual(response.body, { version: {
    version: ready.body.version, channel: 'cloud', packaged: false, platform: process.platform, arch: process.arch,
  } });
  assert.equal((await get('/api/version', 'preview.example')).status, 403);
  assert.notEqual((await get('/api/version', 'main.example', 'POST')).status, 200);
});

test('preview allows only GET liveness, never dispatches probes or emits cookies', async (t) => {
  let calls = 0;
  const get = await start(t, { ...allGreen, postgres: async () => { calls++; } }, await fixture(t));
  const host = 'PREVIEW.Example:8443';
  const live = await get('/api/health/live?probe=1', host);
  assert.equal(live.status, 200);
  assert.equal(live.headers['set-cookie'], undefined);
  assert.deepEqual(live.body, { ok: true, status: 'live' });
  assert.equal(live.headers['cache-control'], 'no-store');
  const head = await get('/', host, 'HEAD');
  assert.equal(head.status, 403);
  assert.equal(head.headers['cache-control'], 'no-store');
  assert.equal(head.headers['set-cookie'], undefined);
  assert.equal(head.body, '');
  for (const path of ['/', '/auth/login', '/auth/callback', '/api/integrations/vela/status', '/_next/static/app.js', '/%ZZ', '/api/projects', '/api/health/ready', '/api/health/live']) {
    const res = await get(path, host, path.endsWith('live') ? 'POST' : 'GET');
    assert.equal(res.status, 403);
    assert.deepEqual(res.body, { error: 'PREVIEW_ORIGIN_ISOLATED' });
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['set-cookie'], undefined);
  }
  assert.equal(calls, 0);
  assert.throws(() => createApp('https://example.org/path', allGreen));
});

test('missing dependencies never yield green readiness or block liveness', async (t) => {
  const get = await start(t, createProbes({}));
  const ready = await get('/api/health/ready');
  assert.equal(ready.headers['cache-control'], 'no-store');
  assert.equal(ready.status, 503);
  assert.deepEqual(ready.body.checks, { postgres: false, redis: false, storage: false });
  assert.equal(ready.body.errors.storage, 'unconfigured');
  assert.equal((await get('/api/health/live')).status, 200);
});

test('probes run concurrently, bound stalled checks and redact driver errors', async () => {
  let started = 0;
  const pending = readiness({
    postgres: async () => { started++; throw new Error('sensitive connection string'); },
    redis: async () => { started++; },
    storage: async () => { started++; await new Promise((resolve) => setTimeout(resolve, 50)); },
  }, 10);
  assert.equal(started, 3);
  const result = await pending;
  assert.equal(result.ok, false);
  assert.deepEqual(result.checks, { postgres: false, redis: true, storage: false });
  assert.deepEqual(result.errors, { postgres: 'failed', redis: null, storage: 'timeout' });
});

test('serves the export, directory indexes and HTML navigations with HEAD parity', async (t) => {
  const get = await start(t, allGreen, await fixture(t));
  for (const path of ['/', '/index.html', '/projects/demo?foo=1', '/desktop-pet', '/desktop-pet/']) {
    const html = path.includes('desktop-pet') ? '<html>pet</html>' : '<html>首页</html>';
    for (const method of ['GET', 'HEAD']) {
      const res = await get(path, undefined, method);
      assert.equal(res.status, 200);
      assert.equal(res.headers['content-type'], 'text/html; charset=utf-8');
      assert.equal(res.headers['cache-control'], 'no-cache');
      assert.equal(res.headers['content-length'], String(Buffer.byteLength(html)));
      assert.equal(res.body, method === 'HEAD' ? '' : html);
    }
  }
  for (const accept of ['application/xhtml+xml,text/html', '*/*']) {
    assert.equal((await get('/projects/demo', undefined, 'GET', accept)).status, 200);
  }
  assert.equal((await get('/projects/demo', undefined, 'GET', 'application/json')).status, 404);
  assert.equal((await get('/', undefined, 'POST')).status, 404);
});

test('serves assets with MIME types and immutable caching only for Next static files', async (t) => {
  const dir = await fixture(t);
  const get = await start(t, allGreen, dir);
  const js = await get('/_next/static/app.js?v=1');
  assert.equal(js.status, 200);
  assert.equal(js.body, 'console.log(1)');
  assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(js.headers['cache-control'], 'public, max-age=31536000, immutable');
  for (const [ext, type] of Object.entries({
    css: 'text/css', mjs: 'text/javascript', svg: 'image/svg+xml', wasm: 'application/wasm',
    json: 'application/json', webmanifest: 'application/manifest+json', png: 'image/png',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', ico: 'image/x-icon',
    woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4',
    webm: 'video/webm', txt: 'text/plain', xml: 'application/xml', bin: 'application/octet-stream',
  })) {
    await writeFile(join(dir, 'a b.' + ext), '123');
    const res = await get('/a%20b.' + ext);
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-type'].split(';')[0], type);
    assert.equal(res.headers['cache-control'], 'public, max-age=3600');
    assert.equal(res.headers['content-length'], '3');
  }
});

test('never rewrites reserved paths or missing assets to HTML', async (t) => {
  const dir = await fixture(t);
  await writeFile(join(dir, 'api'), 'private');
  const get = await start(t, allGreen, dir);
  for (const path of ['/auth', '/auth/unknown', '/%61uth/login', '/api', '/api/projects', '/%61pi/projects', '/artifacts', '/artifacts/a',
    '/frames', '/frames/foo', '/_next', '/_next/chunk', '/_next/static/missing.js', '/missing.png']) {
    const res = await get(path);
    assert.equal(res.status, 404, path);
    assert.deepEqual(res.body, { error: 'NOT_FOUND' });
    assert.equal(res.headers['cache-control'], 'no-store');
  }
});

test('rejects malformed paths, traversal and symlinks outside the export', async (t) => {
  const dir = await fixture(t);
  const outside = dir + '-private';
  await mkdir(outside);
  await writeFile(join(outside, 'index.html'), 'private');
  await symlink(outside, join(dir, 'escape'));
  await symlink(join(outside, 'index.html'), join(dir, 'secret'));
  await mkdir(join(dir, 'nested'));
  await symlink(join(outside, 'index.html'), join(dir, 'nested/index.html'));
  const get = await start(t, allGreen, dir);
  for (const path of ['/%ZZ', '/%00', '/../secret', '/%2e%2E%2Fsecret', '/a/..%5Csecret']) {
    assert.equal((await get(path)).status, 400, path);
  }
  for (const path of ['/escape', '/escape/index.html', '/secret', '/nested/']) {
    assert.equal((await get(path)).status, 404, path);
  }
});
