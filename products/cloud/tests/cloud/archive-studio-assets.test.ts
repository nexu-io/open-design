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
const manifest = prefix + '.archive/manifest.json';
const lock = prefix + '.archive/lock';
const day = 86400_000;

// Exercise the production S3 client over HTTP, including conditional writes.
async function fixture(t: TestContext) {
  const root = await createMergedSiteTestRuntime();
  const directory = path.join(root, 'studio/build/editor-assets');
  const objects = new Map<string, Buffer>();
  const writes: string[] = [];
  const types = new Map<string, string | undefined>();
  const deleted: string[] = [];
  const oversized = new Set<unknown>();
  let lockReads = 0;
  const etag = () => '"' + objects.get(lock)?.toString() + '"';
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    const key = decodeURIComponent(url.pathname.slice('/test/'.length));
    const data = await buffer(req);
    if (url.searchParams.has('list-type')) {
      const keys = [...objects.keys()].filter(k => k.startsWith(url.searchParams.get('prefix')!));
      res.end('<ListBucketResult>' + keys.map(k => '<Contents><Key>' + k + '</Key></Contents>').join('') + '</ListBucketResult>');
    } else if (req.method === 'PUT') {
      if (req.headers['if-none-match'] === '*' && objects.has(key)) {
        res.writeHead(412).end();
        return;
      }
      if (key.endsWith('failure.js')) {
        res.writeHead(403).end();
        return;
      }
      objects.set(key, data);
      types.set(key, req.headers['content-type']);
      if (key !== lock && key !== prefix + '.archive/waiting') writes.push(key);
      res.writeHead(200, { ETag: etag() }).end();
    } else if (req.method === 'DELETE') {
      if (key === lock && req.headers['if-match'] !== etag()) return res.writeHead(412).end();
      objects.delete(key);
      if (!key.endsWith('/lock')) deleted.push(key);
      res.writeHead(204).end();
    } else if (req.method === 'HEAD' && objects.has(key)) {
      // Bound the test even if a retry keeps waiting for the abandoned lock.
      const killed = key === lock && objects.get(key)!.toString() === 'killed';
      if (killed && ++lockReads > 1) return res.writeHead(403).end();
      res.writeHead(200, { ETag: etag(), 'Last-Modified': new Date(Date.now() - (killed ? 125_000 : 0)).toUTCString() }).end();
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
  });
  return { root, directory, storage, objects, writes, types, deleted, endpoint, oversized };
}

test('Vite build B serves build A through the archive, then expires it seven days after replacement', async t => {
  const { root, directory, storage, objects, writes, types, deleted } = await fixture(t);
  async function release(version: string) {
    await writeFile(path.join(root, 'index.html'), '<script type="module" src="/main.js"></script>');
    await writeFile(path.join(root, 'main.js'), 'console.log("' + version + '")');
    await build({ root, configFile: false, logLevel: 'silent', build: {
      outDir: 'studio/build', assetsDir: 'editor-assets', sourcemap: true,
    } });
    return (await readdir(directory)).find(name => name.endsWith('.js'))!;
  }
  const archive = (days: number) => archiveStudioAssets(storage, directory, () => days * day);
  const a = await release('A');
  const bytes = await readFile(path.join(directory, a));
  await archive(0);
  assert.deepEqual(writes, [prefix + a, manifest]);
  assert.equal(types.get(prefix + a), 'text/javascript; charset=utf-8');
  await archive(1);
  assert.equal(writes.length, 2);
  const b = await release('B');
  assert.notEqual(a, b);
  await archive(30);
  await archive(37);
  const app = createMergedSiteTestApp(root, { STUDIO_ASSET_ARCHIVE_ENABLED: 'true' }, undefined, undefined, { storage });
  const response = await app.request('/editor-assets/' + a);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  objects.set('studio-editor-assets-other/' + a, bytes);
  objects.set('workspaces/example', bytes);
  await archive(38);
  assert.deepEqual(deleted, [prefix + a]);
  assert.ok(objects.has(prefix + b));
  assert.equal(await release('A'), a);
  await Promise.all([archive(39), archive(39)]);
  assert.equal(writes.filter(key => key === prefix + a).length, 2);
  await archive(47);
  assert.deepEqual(deleted, [prefix + a, prefix + b]);
  assert.deepEqual(objects.get(prefix + a), bytes);
});

test('rollback cancels expiry and a malformed manifest cannot escape the archive', async t => {
  const { directory, storage, objects, deleted } = await fixture(t);
  const archive = (days: number) => archiveStudioAssets(storage, directory, () => days * day);
  await archive(0);
  const a = path.join(directory, 'index-fixture.js');
  await rm(a);
  await writeFile(path.join(directory, 'other.js'), 'B');
  await archive(1);
  await writeFile(a, 'console.log("fixture");');
  await archive(9);
  assert.deepEqual(deleted, []);
  objects.set(prefix + '../outside', Buffer.from('test'));
  objects.set(manifest, Buffer.from(JSON.stringify({ current: [], retired: { '../outside': 0 } })));
  await archive(10);
  assert.deepEqual(deleted, []);
});

test('command exits zero after a failed upload and leaves the last manifest intact', async t => {
  const { root, directory, endpoint, objects, writes } = await fixture(t);
  const previous = Buffer.from(JSON.stringify({ current: ['old.js'], retired: {} }));
  objects.set(manifest, previous);
  await writeFile(path.join(directory, 'failure.js'), 'fail');
  const command = path.resolve('src/jobs/archive-studio-assets.ts');
  const run = (enabled: string) => promisify(execFile)(process.execPath, ['--experimental-strip-types', command], {
    cwd: root, env: { STUDIO_ASSET_ARCHIVE_ENABLED: enabled, S3_ENDPOINT: endpoint, S3_BUCKET: 'test',
      S3_ACCESS_KEY_ID: 'test', S3_SECRET_ACCESS_KEY: 'test' },
  });
  await run('false');
  assert.deepEqual(writes, []);
  const result = await run('true');
  assert.match(result.stderr, /Studio asset archive failed/);
  assert.match(result.stderr, /incomplete/);
  assert.equal(result.stderr.trim().split('\n').length, 1);
  assert.deepEqual(objects.get(manifest), previous);
});

test('untracked uploads get seven days from discovery and archive metadata stays private', async t => {
  const { directory, storage, objects, deleted } = await fixture(t);
  const archive = (days: number) => archiveStudioAssets(storage, directory, () => days * day);
  objects.set(prefix + 'partial.js', Buffer.from('partial'));
  objects.set(prefix + '.archive/other', Buffer.from('metadata'));
  objects.set('studio-editor-assets-other/partial.js', Buffer.from('outside'));
  await archive(30);
  assert.deepEqual(deleted, []);
  assert.deepEqual(JSON.parse(objects.get(manifest)!.toString()).retired, { 'partial.js': 30 * day });
  await archive(37);
  assert.deepEqual(deleted, []);
  await archive(38);
  assert.deepEqual(deleted, [prefix + 'partial.js']);
});

test('a retry reclaims an abandoned lease with time left to upload', async t => {
  const { directory, storage, objects } = await fixture(t);
  objects.set(lock, Buffer.from('killed'));
  await archiveStudioAssets(storage, directory);
  assert.ok(objects.has(prefix + 'index-fixture.js'));
  assert.ok(objects.has(manifest));
  assert.ok(!objects.has(lock));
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

test('cleanup defers expiry while a rollback waits for the lease', async t => {
  const { root, storage, directory, objects, deleted } = await fixture(t);
  const a = 'index-fixture.js';
  objects.set(prefix + a, Buffer.from('A'));
  objects.set(manifest, Buffer.from(JSON.stringify({ current: [], retired: { [a]: 0 } })));
  const other = path.join(root, 'other');
  await mkdir(other);
  await writeFile(path.join(other, 'other.js'), 'B');
  const list = storage.listKeys.bind(storage);
  const started = Promise.withResolvers<void>();
  t.mock.method(storage, 'listKeys', async (key: string) => {
    started.resolve();
    await t.waitFor(() => assert.ok(objects.has(prefix + '.archive/waiting')));
    return list(key);
  }, { times: 1 });
  const first = archiveStudioAssets(storage, other);
  await started.promise;
  await Promise.all([first, archiveStudioAssets(storage, directory)]);
  assert.deepEqual(deleted, []);
  assert.ok(objects.has(prefix + 'other.js'));
  assert.deepEqual(JSON.parse(objects.get(manifest)!.toString()).current, [a]);
});

test('a job stalled during inventory cannot publish or delete after its lease expires', async t => {
  const { directory, storage, objects, deleted } = await fixture(t);
  const previous = Buffer.from(JSON.stringify({ current: [], retired: { 'old.js': 0 } }));
  objects.set(manifest, previous);
  objects.set(prefix + 'old.js', Buffer.from('old'));
  const list = storage.listKeys.bind(storage);
  t.mock.method(storage, 'listKeys', async (key: string) => {
    const keys = await list(key);
    const resumed = Date.now() + 125_000;
    t.mock.method(Date, 'now', () => resumed);
    return keys;
  });
  await archiveStudioAssets(storage, directory);
  assert.deepEqual(deleted, []);
  assert.deepEqual(objects.get(manifest), previous);
});
