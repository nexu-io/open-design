import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import type { StoragePort } from '../../src/contracts/storage.ts';
import { createStudioAssetFallback } from '../../src/entrypoints/studio-asset-fallback.ts';
import { createLogger } from '../../src/infra/logger.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { MERGED_SITE_BASE_ENV, createMergedSiteTestApp, createMergedSiteTestRuntime, MERGED_ORIGIN } from './merged-site-harness.ts';

const enabled = { STUDIO_ASSET_ARCHIVE_ENABLED: 'true' };
const asset = '/editor-assets/main-AbCdEf12.js';

test('the archive flag defaults off and rejects invalid values', () => {
  assert.equal(parseConfig(MERGED_SITE_BASE_ENV).STUDIO_ASSET_ARCHIVE_ENABLED, false);
  assert.throws(() => parseConfig({ ...MERGED_SITE_BASE_ENV, STUDIO_ASSET_ARCHIVE_ENABLED: 'maybe' }), /INVALID_CONFIG/);
});

test('a merged Studio page can load a previous release after the local file disappears', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = 'export {};'.repeat(200);
  const storage = {
    async getObjectBuffer(key: string) {
      assert.equal(key, 'studio-editor-assets/main-AbCdEf12.js');
      return Buffer.from(script);
    },
  } as StoragePort;
  const gateway = 'gateway.example.test';
  const app = createMergedSiteTestApp(root, {
    ...enabled, APP_MERGED_SITE_GATEWAY_HOST: gateway, APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN,
    APP_MERGED_SITE_PASSTHROUGH: 'true',
  }, undefined, undefined, { storage });
  const headers = { 'x-forwarded-host': gateway, 'x-od-public-origin': MERGED_ORIGIN };
  const response = await app.request('/studio' + asset, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('cache-control')!, /immutable/);
  assert.equal(await response.text(), script);
  const head = await app.request('/studio' + asset, { headers, method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.equal(head.headers.get('content-length'), String(script.length));
  const gzip = await app.request('/studio' + asset, { headers: { ...headers, 'accept-encoding': 'gzip' } });
  assert.equal(gzip.headers.get('content-encoding'), 'gzip');
  assert.equal(gunzipSync(await gzip.arrayBuffer()).toString(), script);
  const conditional = await app.request('/studio' + asset, {
    headers: { ...headers, 'if-none-match': response.headers.get('etag')! },
  });
  assert.equal(conditional.status, 304);
});

test('disabled, local and invalid requests bypass storage, misses and failures stay uncached 404s', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const calls: string[] = [];
  const storage = {
    async getObjectBuffer(key: string) {
      calls.push(key);
      if (key.includes('missing')) throw Object.assign(new Error(), { name: 'NoSuchKey' });
      throw new Error('unavailable');
    },
  } as unknown as StoragePort;
  const off = createMergedSiteTestApp(root, {}, undefined, undefined, { storage });
  assert.equal((await off.request(asset)).status, 404);
  const app = createMergedSiteTestApp(root, enabled, undefined, undefined, { storage });
  assert.equal((await app.request('/editor-assets/index-fixture.js')).status, 200);
  for (const name of ['main.js', 'main-short.js', 'main-AbCdEf12.js.map', 'main-AbCdEf12.map',
    '..%2Fmain-AbCdEf12.js', 'nested/main-AbCdEf12.js', '..-AbCdEf12.js']) {
    await app.request('/editor-assets/' + name);
  }
  assert.deepEqual(calls, []);
  for (const name of ['missing', 'missing', 'failure']) {
    const response = await app.request('/editor-assets/' + name + '-abcdefgh.js');
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  assert.equal(calls.length, 2);
});

test('limits concurrent reads and aborts slow storage', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const signals: AbortSignal[] = [];
  const storage = {
    getObjectBuffer(_key: string, _max: number, signal: AbortSignal) {
      signals.push(signal);
      return new Promise<Buffer>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    },
  } as StoragePort;
  const app = createMergedSiteTestApp(root, enabled, undefined, undefined, { storage });
  const responses = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    app.request('/editor-assets/slow' + i + '-abcdefgh.js')));
  assert.equal(signals.length, 12);
  assert.ok(signals.every(signal => signal.aborted));
  assert.ok(responses.every(response => response.status === 404 && response.headers.get('cache-control') === 'no-store'));
});

test('bounds distinct fast misses and retries a cached miss after five seconds', async t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  let calls = 0;
  const storage = {
    async getObjectBuffer() {
      calls++;
      throw Object.assign(new Error(), { name: 'NoSuchKey' });
    },
  } as unknown as StoragePort;
  const fallback = createStudioAssetFallback(storage, createLogger({ level: 'error' }));
  const request = (index: number) => fallback('/editor-assets/random' + index + '-abcdefgh.js', 'GET', new Headers());
  for (let i = 0; i < 150; i++) assert.equal(await request(i), null);
  assert.equal(calls, 120);
  now += 1000;
  await request(0);
  await request(150);
  assert.equal(calls, 121);
  now += 4000;
  await request(0);
  assert.equal(calls, 122);
});
