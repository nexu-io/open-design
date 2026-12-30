import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { buffer } from 'node:stream/consumers';
import test, { type TestContext } from 'node:test';
import { promisify } from 'node:util';
import { build } from 'vite';
import { StorageService } from '../../src/infra/storage.ts';
import { archiveStudioAssets } from '../../src/jobs/archive-studio-assets.ts';
import { createMergedSiteTestApp, createMergedSiteTestRuntime } from './merged-site-harness.ts';

const prefix = 'studio-editor-assets/';

// Exercise the production S3 client over HTTP.
async function fixture(t: TestContext) {
  const root = await createMergedSiteTestRuntime();
  const directory = path.join(root, 'studio/build/editor-assets');
  const objects = new Map<string, Buffer>();
  const writes: string[] = [];
  const types = new Map<string, string | undefined>();
  const requests: string[] = [];
  const oversized = new Set<unknown>();
  const server = createServer(async (req, res) => {
    requests.push(req.method!);
    const url = new URL(req.url!, 'http://localhost');
    const key = decodeURIComponent(url.pathname.slice('/test/'.length));
    const data = await buffer(req);
    if (req.method === 'PUT') {
      writes.push(key);
      if (key.endsWith('failure-AbCdEf12.js')) {
        res.writeHead(403).end();
        return;
      }
      objects.set(key, data);
      types.set(key, req.headers['content-type']);
      res.writeHead(200).end();
    } else if (req.method === 'DELETE') {
      res.writeHead(405).end();
    } else if (key === prefix + 'oversized.js') {
      oversized.add(res);
      res.once('close', () => oversized.delete(res));
      res.writeHead(200, { 'Content-Length': 32 * 1024 * 1024 + 1 }).flushHeaders();
    } else if (objects.has(key)) {
      res.end(objects.get(key));
    } else {
      res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const endpoint = 'http://127.0.0.1:' + address.port;
  const storage = new StorageService({
    endpoint, bucket: 'test', region: 'us-east-1', accessKeyId: 'test', secretAccessKey: 'test',
  });
  t.after(async () => {
    storage.close();
    server.close();
    await rm(root, { recursive: true, force: true });
    assert.ok(!requests.includes('DELETE'));
  });
  return { root, directory, storage, objects, writes, types, requests, endpoint, oversized };
}

test('Vite build B serves the exact bytes of build A through the archive', async t => {
  const { root, directory, storage, writes, types } = await fixture(t);
  async function release(version: string) {
    await writeFile(path.join(root, 'index.html'), '<script type="module" src="/main.js"></script>');
    await writeFile(path.join(root, 'main.js'), 'console.log("' + version + '")');
    await build({ root, configFile: false, logLevel: 'silent', build: {
      outDir: 'studio/build', assetsDir: 'editor-assets', sourcemap: true,
    } });
    return (await readdir(directory)).find(name => name.endsWith('.js'))!;
  }
  const a = await release('A');
  const bytes = await readFile(path.join(directory, a));
  await archiveStudioAssets(storage, directory);
  assert.deepEqual(writes, [prefix + a]);
  assert.equal(types.get(prefix + a), 'text/javascript; charset=utf-8');
  const b = await release('B');
  assert.notEqual(a, b);
  await archiveStudioAssets(storage, directory);
  const app = createMergedSiteTestApp(root, { STUDIO_ASSET_ARCHIVE_ENABLED: 'true' }, undefined, undefined, { storage });
  const response = await app.request('/editor-assets/' + a);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  assert.deepEqual(writes, [prefix + a, prefix + b]);
});

test('another replica serves the archived local edit bundle with its original bytes and MIME type', async t => {
  const { root, storage, objects } = await fixture(t);
  const other = path.join(root, 'other');
  await mkdir(other);
  const name = 'openmotion-edit-' + 'a'.repeat(64) + '.cjs';
  const bytes = Buffer.from('module.exports = "edit";');
  await writeFile(path.join(other, name), bytes);
  await archiveStudioAssets(storage, other);
  assert.deepEqual(objects.get(prefix + name), bytes);

  const app = createMergedSiteTestApp(root, { STUDIO_ASSET_ARCHIVE_ENABLED: 'true' }, undefined, undefined, { storage });
  const response = await app.request('/editor-assets/' + name);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/octet-stream');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
});

test('every run uploads all hashed assets again and leaves mutable files alone', async t => {
  const { directory, storage, writes } = await fixture(t);
  const assets = [
    'main-AbCdEf12.js', 'style-aB12_-34.css', 'font-12345678.woff2', 'openmotion-edit-' + 'a'.repeat(64) + '.cjs',
  ];
  const ignored = ['index.html', 'mutable.js', '.hidden-AbCdEf12.js', 'bad..name-AbCdEf12.js', 'main-AbCdEf12.js.map'];
  for (const name of [...assets, ...ignored]) {
    await writeFile(path.join(directory, name), name);
  }
  await archiveStudioAssets(storage, directory);
  await archiveStudioAssets(storage, directory);
  assert.deepEqual(writes.sort(), [...assets, ...assets].map(name => prefix + name).sort());
});

test('overlapping images keep both sets of scripts without deleting any objects', async t => {
  const { root, directory, storage, objects } = await fixture(t);
  const other = path.join(root, 'other');
  await mkdir(other);
  const a = 'main-11111111.js';
  const b = 'main-22222222.js';
  const shared = 'shared-AbCdEf12.js';
  await writeFile(path.join(directory, a), 'A');
  await writeFile(path.join(other, b), 'B');
  for (const dir of [directory, other]) await writeFile(path.join(dir, shared), 'shared');

  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const put = storage.putObject.bind(storage);
  t.mock.method(storage, 'putObject', async (...args: Parameters<typeof put>) => {
    if (args[0] === prefix + a) {
      started.resolve();
      await resume.promise;
    }
    await put(...args);
  });
  const first = archiveStudioAssets(storage, directory);
  await started.promise;
  await archiveStudioAssets(storage, other);
  resume.resolve();
  await first;
  assert.equal(objects.get(prefix + a)?.toString(), 'A');
  assert.equal(objects.get(prefix + b)?.toString(), 'B');
  assert.equal(objects.get(prefix + shared)?.toString(), 'shared');
});

test('command does nothing when disabled and exits zero with one error after a failed upload', async t => {
  const { root, directory, endpoint, objects, requests } = await fixture(t);
  await writeFile(path.join(directory, 'failure-AbCdEf12.js'), 'fail');
  for (let i = 0; i < 20; i++) await writeFile(path.join(directory, 'ok' + i + '-AbCdEf12.js'), 'ok');
  const command = path.resolve('src/jobs/archive-studio-assets.ts');
  const run = (enabled: string) => promisify(execFile)(process.execPath, ['--experimental-strip-types', command], {
    cwd: root, env: { STUDIO_ASSET_ARCHIVE_ENABLED: enabled, S3_ENDPOINT: endpoint, S3_BUCKET: 'test',
      S3_ACCESS_KEY_ID: 'test', S3_SECRET_ACCESS_KEY: 'test' },
  });
  await run('false');
  assert.deepEqual(requests, []);
  const result = await run('true');
  assert.match(result.stderr, /Studio asset archive failed/);
  assert.match(result.stderr, /incomplete/);
  assert.equal(result.stderr.trim().split('\n').length, 1);
  assert.match(result.stderr, /failure-AbCdEf12.js/);
  assert.equal(objects.size, 20);
  assert.deepEqual(requests, Array(21).fill('PUT'));
});

test('the overall deadline aborts stalled uploads and stops scheduling work', { timeout: 5000 }, async t => {
  const { directory } = await fixture(t);
  for (let i = 0; i < 20; i++) await writeFile(path.join(directory, 'asset' + i + '-AbCdEf12.js'), 'test');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const started = Promise.withResolvers<void>();
  const errors = t.mock.method(process.stderr, 'write', () => true);
  const signals: AbortSignal[] = [];
  const run = archiveStudioAssets({
    async putObject(_key, _data, _mime, _length, signal) {
      signals.push(signal!);
      if (signals.length === 16) started.resolve();
      await new Promise(() => {});
    },
  }, directory);
  await started.promise;
  t.mock.timers.tick(240_000);
  await run;
  assert.equal(signals.length, 16);
  assert.ok(signals.every(signal => signal.aborted));
  assert.equal(errors.mock.callCount(), 1);
  assert.match(String(errors.mock.calls[0].arguments[0]), /deadline exceeded/);
});

test('repeated oversized reads close unfinished S3 responses', async t => {
  const { storage, oversized } = await fixture(t);
  for (let i = 0; i < 5; i++) {
    await assert.rejects(storage.getObjectBuffer(prefix + 'oversized.js', 32 * 1024 * 1024), {
      code: 'INVALID_ARGUMENT', status: 413,
    });
  }
  await t.waitFor(() => assert.equal(oversized.size, 0));
});
