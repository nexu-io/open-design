import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer, request, type RequestListener } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { syncStaticAssetsOnMigrate } from '../src/db/migrate.js';
import { createCloudObservability } from '../src/observability/lens.js';
import { createRuntimeFromEnv } from '../src/runtime.js';
import {
  createS3StaticAssetFallback,
  IMMUTABLE_CACHE_CONTROL,
  staticAssetS3Key,
  syncImmutableStaticAssetsToS3,
  WEB_STATIC_S3_PREFIX,
  type StaticAssetFallback,
  type StaticAssetS3SyncClient,
} from '../src/static-web.js';
import { createS3Client, s3Options } from '../src/storage/s3.js';

const pass = async () => {};
const allGreen = { postgres: pass, redis: pass, storage: pass };

async function createWebFixture(t: TestContext) {
  const parent = await mkdtemp(join(tmpdir(), 'cloud-static-s3-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const dir = join(parent, 'out');
  await mkdir(join(dir, '_next/static/chunks'), { recursive: true });
  await mkdir(join(dir, '_next/static/css'), { recursive: true });
  await mkdir(join(dir, '_next/static/media'), { recursive: true });
  await writeFile(join(dir, 'index.html'), '<html>home</html>');
  await writeFile(join(dir, '_next/static/chunks/main-abc123.js'), 'console.log("new-chunk");');
  await writeFile(join(dir, '_next/static/chunks/main-abc123.js.map'), '{"version":3}');
  await writeFile(join(dir, '_next/static/css/app-def456.css'), 'body{color:#000}');
  await writeFile(join(dir, '_next/static/media/icon-789.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]));
  return { parent, dir };
}

async function serveHttp(t: TestContext, handler: RequestListener) {
  const server = createServer(handler).listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  return 'http://127.0.0.1:' + address.port;
}

async function startApp(t: TestContext, dir: string, fallback?: StaticAssetFallback, obs?: ReturnType<typeof createCloudObservability>) {
  const server = createApp(
    'https://preview.example:443',
    allGreen,
    dir,
    undefined,
    obs,
    fallback ? { staticFallback: fallback } : undefined,
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); });
  const address = server.address();
  assert(address && typeof address !== 'string');
  return async (path: string, method = 'GET', host = 'main.example') => {
    const req = request({ host: '127.0.0.1', port: address.port, path, method, headers: { host } });
    req.end();
    const [res] = await once(req, 'response');
    const chunks: Buffer[] = [];
    for await (const chunk of res) chunks.push(Buffer.from(chunk));
    const buffer = Buffer.concat(chunks);
    const body = res.headers['content-type'] === 'application/json' && buffer.length > 0
      ? JSON.parse(buffer.toString('utf8'))
      : buffer.toString('utf8');
    return { status: res.statusCode, headers: res.headers, buffer, body };
  };
}

test('syncImmutableStaticAssetsToS3 skips existing keys and .map files, skips escaping symlinks, and uploads missing files', async t => {
  const { parent, dir } = await createWebFixture(t);
  const outsideFile = join(parent, 'secret.js');
  await writeFile(outsideFile, 'secret');
  await symlink(outsideFile, join(dir, '_next/static/chunks/escaped.js'));

  const existingKeys = new Set<string>([
    `${WEB_STATIC_S3_PREFIX}_next/static/css/app-def456.css`,
  ]);
  const uploadedObjects = new Map<string, { body: Buffer; contentType?: string; cacheControl?: string }>();
  const headCalls: string[] = [];
  let active = 0;
  let maxActive = 0;

  const mockS3: StaticAssetS3SyncClient = {
    async headObject(key) {
      headCalls.push(key);
      return existingKeys.has(key) ? { sizeBytes: 15, etag: '"existing"' } : null;
    },
    async putObject(key, body, options) {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 10));
      active--;
      uploadedObjects.set(key, {
        body: Buffer.from(body),
        ...(options?.contentType !== undefined && { contentType: options.contentType }),
        ...(options?.cacheControl !== undefined && { cacheControl: options.cacheControl }),
      });
    },
  };

  const result = await syncImmutableStaticAssetsToS3(dir, mockS3, { concurrency: 2 });
  assert.deepEqual(result, { uploaded: 2, skipped: 1 });
  assert.ok(maxActive <= 2);

  assert.deepEqual(headCalls.sort(), [
    'web-static/_next/static/chunks/main-abc123.js',
    'web-static/_next/static/css/app-def456.css',
    'web-static/_next/static/media/icon-789.png',
  ]);

  const js = uploadedObjects.get('web-static/_next/static/chunks/main-abc123.js');
  assert(js);
  assert.equal(js.body.toString('utf8'), 'console.log("new-chunk");');
  assert.equal(js.contentType, 'text/javascript; charset=utf-8');
  assert.equal(js.cacheControl, IMMUTABLE_CACHE_CONTROL);

  const png = uploadedObjects.get('web-static/_next/static/media/icon-789.png');
  assert(png);
  assert.deepEqual(png.body, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]));
  assert.equal(png.contentType, 'image/png');
  assert.equal(png.cacheControl, IMMUTABLE_CACHE_CONTROL);

  assert.equal(uploadedObjects.has('web-static/_next/static/css/app-def456.css'), false);
  assert.equal(uploadedObjects.has('web-static/_next/static/chunks/main-abc123.js.map'), false);
  assert.equal(uploadedObjects.has('web-static/_next/static/chunks/escaped.js'), false);

  const absentResult = await syncImmutableStaticAssetsToS3(join(parent, 'absent'), mockS3);
  assert.deepEqual(absentResult, { uploaded: 0, skipped: 0 });

  const noStaticDir = join(parent, 'no-static');
  await mkdir(noStaticDir);
  assert.deepEqual(await syncImmutableStaticAssetsToS3(noStaticDir, mockS3), { uploaded: 0, skipped: 0 });
});

test('serveWeb serves local hit without S3, falls back to S3 for missing chunks on GET/HEAD, and handles miss/error/security paths', async t => {
  const { dir } = await createWebFixture(t);
  const s3Files = new Map<string, { data: Buffer; contentType?: string }>([
    ['_next/static/chunks/old-999.js', { data: Buffer.from('console.log("old-chunk");'), contentType: 'text/javascript; charset=utf-8' }],
    ['_next/static/chunks/old-bin.woff2', { data: Buffer.from([0x77, 0x4f, 0x46, 0x32, 0xff, 0x80]) }],
    ['_next/static/chunks/old-999.js.map', { data: Buffer.from('{"shouldNotExpose":true}') }],
  ]);

  const fallbackCalls: string[] = [];
  let cancelledCount = 0;
  let forceError = false;
  const capturedErrors: unknown[] = [];
  const logs: Array<{ level: string; message: string }> = [];

  const obs = createCloudObservability(
    { NODE_ENV: 'test', LENS_ACCESS_LOG: 'false' },
    { logSink: entry => logs.push({ level: entry.level, message: entry.message }) },
  );
  t.after(() => obs.shutdown(100));

  const fallback: StaticAssetFallback = {
    async getStaticAsset(assetPath) {
      fallbackCalls.push(assetPath);
      if (forceError) throw new Error('S3 upstream timeout');
      const entry = s3Files.get(assetPath);
      if (!entry) return null;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(entry.data);
          controller.close();
        },
        cancel() {
          cancelledCount++;
        },
      });
      return {
        body,
        contentLength: entry.data.byteLength,
        ...(entry.contentType !== undefined && { contentType: entry.contentType }),
      };
    },
    onError(error) {
      capturedErrors.push(error);
    },
  };

  const call = await startApp(t, dir, fallback, obs);

  // 1. Local hit must NOT call S3.
  const localRes = await call('/_next/static/chunks/main-abc123.js');
  assert.equal(localRes.status, 200);
  assert.equal(localRes.body, 'console.log("new-chunk");');
  assert.equal(localRes.headers['cache-control'], IMMUTABLE_CACHE_CONTROL);
  assert.deepEqual(fallbackCalls, []);

  // 2. Missing locally -> S3 fallback GET (text chunk).
  const s3Get = await call('/_next/static/chunks/old-999.js');
  assert.equal(s3Get.status, 200);
  assert.equal(s3Get.body, 'console.log("old-chunk");');
  assert.equal(s3Get.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(s3Get.headers['cache-control'], IMMUTABLE_CACHE_CONTROL);
  assert.equal(s3Get.headers['content-length'], String(Buffer.byteLength('console.log("old-chunk");')));

  // 3. Missing locally -> S3 fallback GET (binary woff2 with MIME derived from extension).
  const s3Bin = await call('/_next/static/chunks/old-bin.woff2');
  assert.equal(s3Bin.status, 200);
  assert.deepEqual(s3Bin.buffer, Buffer.from([0x77, 0x4f, 0x46, 0x32, 0xff, 0x80]));
  assert.equal(s3Bin.headers['content-type'], 'font/woff2');
  assert.equal(s3Bin.headers['cache-control'], IMMUTABLE_CACHE_CONTROL);

  // 4. Missing locally -> S3 fallback HEAD returns 200, empty body, and cancels stream.
  const beforeCancel = cancelledCount;
  const s3Head = await call('/_next/static/chunks/old-999.js', 'HEAD');
  assert.equal(s3Head.status, 200);
  assert.equal(s3Head.buffer.length, 0);
  assert.equal(s3Head.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(s3Head.headers['cache-control'], IMMUTABLE_CACHE_CONTROL);
  assert.equal(s3Head.headers['content-length'], String(Buffer.byteLength('console.log("old-chunk");')));
  assert.equal(cancelledCount, beforeCancel + 1);

  // 5. S3 miss returns 404 (not cached as immutable).
  const s3Miss = await call('/_next/static/chunks/never-existed.js');
  assert.equal(s3Miss.status, 404);
  assert.equal(s3Miss.headers['cache-control'], 'no-store');

  // 6. .map files, traversal, control chars, non-_next/static, and preview origin NEVER call S3 fallback.
  const callsBeforeBlocked = fallbackCalls.length;
  assert.equal((await call('/_next/static/chunks/old-999.js.map')).status, 404);
  assert.equal((await call('/_next/static/chunks/old-999.js.MAP')).status, 404);
  assert.equal((await call('/_next/static/../secret.js')).status, 400);
  assert.equal((await call('/_next/static/%2e%2e/secret.js')).status, 400);
  assert.equal((await call('/_next/static/%07bad.js')).status, 404);
  assert.equal((await call('/_next/static/')).status, 404);
  assert.equal((await call('/_next/chunk.js')).status, 404);
  assert.equal((await call('/assets/missing.js')).status, 404);
  assert.equal((await call('/api/missing')).status, 404);
  assert.equal((await call('/_next/static/chunks/old-999.js', 'GET', 'preview.example')).status, 403);
  assert.equal(fallbackCalls.length, callsBeforeBlocked);

  // 7. S3 transient error returns 503 (with no-store) and triggers observability warning.
  forceError = true;
  const s3Err = await call('/_next/static/chunks/old-999.js');
  assert.equal(s3Err.status, 503);
  assert.equal(s3Err.headers['cache-control'], 'no-store');
  assert.deepEqual(s3Err.body, { error: 'SERVICE_UNAVAILABLE' });
  assert.equal(capturedErrors.length, 1);
  assert.ok(logs.some(entry => entry.level === 'warn' && entry.message === 'static_web_s3_fallback_failed'));
});

test('end-to-end S3 client syncs static chunks and serves missing chunks across rolling deploys', async t => {
  const { dir } = await createWebFixture(t);
  const store = new Map<string, { body: Buffer; contentType?: string; cacheControl?: string }>();
  const endpoint = await serveHttp(t, async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks);
    const url = new URL(req.url!, 'http://' + req.headers.host);
    if (req.method === 'PUT') {
      store.set(url.pathname, {
        body,
        ...(typeof req.headers['content-type'] === 'string' && { contentType: req.headers['content-type'] }),
        ...(typeof req.headers['cache-control'] === 'string' && { cacheControl: req.headers['cache-control'] }),
      });
      res.writeHead(200).end();
      return;
    }
    const obj = store.get(url.pathname);
    if (!obj) {
      res.writeHead(404).end();
      return;
    }
    if (req.method === 'HEAD') {
      res.writeHead(200, { 'Content-Length': obj.body.byteLength, ETag: '"1"' }).end();
      return;
    }
    res.writeHead(200, {
      'Content-Length': obj.body.byteLength,
      ...(obj.contentType && { 'Content-Type': obj.contentType }),
    }).end(obj.body);
  });

  const env = {
    S3_ENDPOINT: endpoint,
    S3_BUCKET: 'opendesign',
    S3_ACCESS_KEY_ID: 'access',
    S3_SECRET_ACCESS_KEY: 'secret',
  };
  const s3 = createS3Client(s3Options(env));
  assert.deepEqual(await syncImmutableStaticAssetsToS3(dir, s3), { uploaded: 3, skipped: 0 });
  assert.deepEqual(await syncImmutableStaticAssetsToS3(dir, s3), { uploaded: 0, skipped: 3 });

  // Simulate old pod / rolled pod missing the chunk locally.
  await rm(join(dir, '_next/static/media/icon-789.png'));
  const runtime = createRuntimeFromEnv(env);
  t.after(runtime.close);
  assert(runtime.staticFallback);

  const call = await startApp(t, dir, runtime.staticFallback);
  const res = await call('/_next/static/media/icon-789.png');
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'image/png');
  assert.equal(res.headers['cache-control'], IMMUTABLE_CACHE_CONTROL);
  assert.deepEqual(res.buffer, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00]));

  // Verify createS3StaticAssetFallback key mapping.
  const customFallback = createS3StaticAssetFallback(s3);
  const direct = await customFallback.getStaticAsset('_next/static/chunks/main-abc123.js');
  assert(direct);
  assert.equal(await new Response(direct.body).text(), 'console.log("new-chunk");');
  assert.equal(staticAssetS3Key('_next/static/a.js'), 'web-static/_next/static/a.js');
});

test('syncStaticAssetsOnMigrate skips when S3_BUCKET is unset and syncs webDistDir when S3_BUCKET is set', async t => {
  const { dir } = await createWebFixture(t);
  assert.equal(await syncStaticAssetsOnMigrate({}), null);

  let syncedDir = '';
  const fakeS3 = {} as ReturnType<typeof createS3Client>;
  const result = await syncStaticAssetsOnMigrate(
    {
      S3_BUCKET: 'opendesign',
      S3_ENDPOINT: 'http://rustfs:9000',
      S3_ACCESS_KEY_ID: 'access',
      S3_SECRET_ACCESS_KEY: 'secret',
      WEB_DIST_DIR: dir,
    },
    {
      createS3: () => fakeS3,
      syncAssets: async (targetDir, client) => {
        syncedDir = targetDir;
        assert.equal(client, fakeS3);
        return { uploaded: 3, skipped: 0 };
      },
    },
  );
  assert.equal(syncedDir, dir);
  assert.deepEqual(result, { uploaded: 3, skipped: 0 });
});
