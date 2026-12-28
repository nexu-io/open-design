import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { Hono } from 'hono';
import { createCatalogRoutes } from '../../src/routes/catalog.ts';
import { serveStaticAsset } from '../../src/entrypoints/api.ts';
import type { CatalogService } from '../../src/services/catalog-service.ts';

test('public catalog list and detail endpoints emit Cache-Control, ETag, and 304 Not Modified', async () => {
  const samplePage = {
    items: [
      {
        id: 'product-launch',
        title: 'Product Launch',
        kind: 'builtin',
        tags: ['launch'],
        author: 'OpenMotion',
        hasHtmlProject: true,
      },
    ],
    total: 1,
    next: null,
    catalogVersion: 'cat-v42',
  };
  const sampleDetail = {
    id: 'product-launch',
    title: 'Product Launch',
    kind: 'builtin',
  };
  const fakeCatalog = {
    listTemplates: async () => samplePage,
    getTemplate: async () => sampleDetail,
  } as unknown as CatalogService;

  const app = new Hono();
  app.route('/motion-api', createCatalogRoutes({ catalog: fakeCatalog, basePath: '' }));

  for (const endpoint of [
    '/motion-api/template-catalog?category=all&limit=60&offset=0&locale=en',
    '/motion-api/templates?category=all&limit=60&offset=0&locale=en',
    '/motion-api/templates/product-launch?locale=en',
  ]) {
    const first = await app.request(endpoint);
    assert.equal(first.status, 200);
    const cacheControl = first.headers.get('cache-control') ?? '';
    assert.match(cacheControl, /public/);
    assert.match(cacheControl, /max-age=60/);
    assert.match(cacheControl, /stale-while-revalidate=600/);
    assert.equal(first.headers.get('vary'), 'Origin');
    const etag = first.headers.get('etag');
    assert.ok(etag && etag.startsWith('"sha256:'), `Expected sha256 ETag on ${endpoint}`);

    // Exact ETag match returns 304.
    const second = await app.request(endpoint, { headers: { 'If-None-Match': etag } });
    assert.equal(second.status, 304);
    assert.equal(second.headers.get('etag'), etag);

    // Proxy-weakened W/"..." ETag match also returns 304.
    const third = await app.request(endpoint, { headers: { 'If-None-Match': `W/${etag}` } });
    assert.equal(third.status, 304);
  }
});

test('serveStaticAsset emits extended cache headers and ETag/304 for /design-system/* fonts and CSS', async () => {
  const fontPath = '/design-system/fonts/AlbertSans-VariableFont_wght.woff2';
  const fontRes = await serveStaticAsset(fontPath);
  assert.ok(fontRes, 'Expected design-system WOFF2 font response');
  assert.equal(fontRes.status, 200);
  assert.match(fontRes.headers.get('cache-control') ?? '', /public, max-age=86400, stale-while-revalidate=604800/);
  const fontEtag = fontRes.headers.get('etag');
  assert.ok(fontEtag && fontEtag.startsWith('"sha256:'));

  const font304 = await serveStaticAsset(fontPath, undefined, false, { ifNoneMatch: fontEtag });
  assert.ok(font304);
  assert.equal(font304.status, 304);
  assert.equal(font304.headers.get('etag'), fontEtag);

  const cssPath = '/design-system/fonts.css';
  const cssRes = await serveStaticAsset(cssPath);
  assert.ok(cssRes, 'Expected design-system CSS response');
  assert.equal(cssRes.status, 200);
  assert.match(cssRes.headers.get('cache-control') ?? '', /public, max-age=3600, stale-while-revalidate=86400/);
  const cssEtag = cssRes.headers.get('etag');
  assert.ok(cssEtag && cssEtag.startsWith('"sha256:'));

  const css304 = await serveStaticAsset(cssPath, undefined, false, { ifNoneMatch: `W/${cssEtag}` });
  assert.ok(css304);
  assert.equal(css304.status, 304);
});

test('serveStaticAsset compresses JS/CSS with brotli/gzip, sets Vary, and scopes ETag by encoding', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'od-static-compress-'));
  try {
    const editorAssetsDir = path.join(tempRoot, 'studio/build/editor-assets');
    await mkdir(editorAssetsDir, { recursive: true });
    const rawJs = `export const payload = ${JSON.stringify('open-design-first-load-'.repeat(400))};\n`;
    await writeFile(path.join(editorAssetsDir, 'bundle-abc123.js'), rawJs, 'utf8');

    // Brotli preferred when client advertises both br and gzip
    const brRes = await serveStaticAsset('/editor-assets/bundle-abc123.js', tempRoot, false, {
      acceptEncoding: 'gzip, deflate, br',
    });
    assert.ok(brRes);
    assert.equal(brRes.status, 200);
    assert.equal(brRes.headers.get('content-encoding'), 'br');
    assert.match(brRes.headers.get('vary') ?? '', /Accept-Encoding/i);
    assert.match(brRes.headers.get('cache-control') ?? '', /immutable/);
    const brBuf = Buffer.from(await brRes.arrayBuffer());
    assert.ok(brBuf.byteLength < Buffer.byteLength(rawJs), 'Expected brotli payload smaller than raw JS');
    assert.equal(brotliDecompressSync(brBuf).toString('utf8'), rawJs);

    // Gzip fallback when client only accepts gzip or rejects br with q=0
    const gzRes = await serveStaticAsset('/editor-assets/bundle-abc123.js', tempRoot, false, {
      acceptEncoding: 'br;q=0, gzip;q=1',
    });
    assert.ok(gzRes);
    assert.equal(gzRes.status, 200);
    assert.equal(gzRes.headers.get('content-encoding'), 'gzip');
    assert.equal(gunzipSync(Buffer.from(await gzRes.arrayBuffer())).toString('utf8'), rawJs);

    // Identity when both encodings disabled
    const rawRes = await serveStaticAsset('/editor-assets/bundle-abc123.js', tempRoot, false, {
      acceptEncoding: 'br;q=0, gzip;q=0',
    });
    assert.ok(rawRes);
    assert.equal(rawRes.status, 200);
    assert.equal(rawRes.headers.get('content-encoding'), null);
    assert.equal(await rawRes.text(), rawJs);

    // Already-compressed WOFF2 fonts stay uncompressed without Content-Encoding
    const fontRes = await serveStaticAsset(
      '/design-system/fonts/AlbertSans-VariableFont_wght.woff2',
      undefined,
      false,
      { acceptEncoding: 'gzip, br' },
    );
    assert.ok(fontRes);
    assert.equal(fontRes.headers.get('content-encoding'), null);

    // Design-system CSS (>1KB) ETag is scoped by encoding so br and identity don't collide
    const cssIdRes = await serveStaticAsset('/design-system/tokens.css', undefined, false, {
      acceptEncoding: 'identity',
    });
    const cssBrRes = await serveStaticAsset('/design-system/tokens.css', undefined, false, {
      acceptEncoding: 'br',
    });
    assert.ok(cssIdRes && cssBrRes);
    const idEtag = cssIdRes.headers.get('etag');
    const brEtag = cssBrRes.headers.get('etag');
    assert.ok(idEtag && brEtag);
    assert.notEqual(idEtag, brEtag);
    assert.match(brEtag, /:br"$/);
    const cssBr304 = await serveStaticAsset('/design-system/tokens.css', undefined, false, {
      acceptEncoding: 'br',
      ifNoneMatch: brEtag,
    });
    assert.ok(cssBr304);
    assert.equal(cssBr304.status, 304);

    // Concurrent requests to a non-immutable compressible asset coalesce via singleflight & cache
    const burst = await Promise.all(
      Array.from({ length: 8 }, () =>
        serveStaticAsset('/design-system/tokens.css', undefined, false, { acceptEncoding: 'br' }),
      ),
    );
    const firstBytes = Buffer.from(await burst[0]!.arrayBuffer());
    for (const res of burst) {
      assert.ok(res);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-encoding'), 'br');
      assert.equal(res.headers.get('etag'), brEtag);
    }
    assert.ok(brotliDecompressSync(firstBytes).toString('utf8').includes('--'));

    // Files exceeding the 4MB cache cap bypass compression rather than thrashing synchronously
    const hugeJs = Buffer.alloc(4 * 1024 * 1024 + 64, 0x20);
    await writeFile(path.join(editorAssetsDir, 'huge-bundle-zzz999.js'), hugeJs);
    const hugeRes = await serveStaticAsset('/editor-assets/huge-bundle-zzz999.js', tempRoot, false, {
      acceptEncoding: 'br, gzip',
    });
    assert.ok(hugeRes);
    assert.equal(hugeRes.status, 200);
    assert.equal(hugeRes.headers.get('content-encoding'), null);
    assert.equal(Number(hugeRes.headers.get('content-length')), hugeJs.byteLength);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
