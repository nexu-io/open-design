import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DesignProjects, designHttp } from '../design-projects.ts';
import { inlineDesignHtml } from '../shared/design-export-html.ts';
import { sliceBufferByRange } from '../src/infra/byte-range.ts';

function requestRaw(port: number, reqPath: string, headers: Record<string, string> = {}, method = 'GET') {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method, headers }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('inlineDesignHtml inlines reversed link attrs, nested @import, relative CSS urls, root paths, and media refs', () => {
  const pixelPng = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
    'hex',
  );
  const files = new Map<string, Buffer>([
    ['assets/bg.png', pixelPng],
    ['styles/tokens.css', Buffer.from(':root { --brand: #112233; }', 'utf8')],
    ['styles/app.css', Buffer.from('@import "./tokens.css";\n.hero { background-image: url(../assets/bg.png); color: var(--brand); }', 'utf8')],
    ['root.css', Buffer.from('.root-rule { font-weight: 700; }', 'utf8')],
    [
      'pages/landing.html',
      Buffer.from(
        [
          '<!doctype html><html><head>',
          '<link href="../styles/app.css" rel="stylesheet" media="screen">',
          '<link href="/root.css" rel="stylesheet">',
          '<style>.inline-bg { background: url("/assets/bg.png"); }</style>',
          '</head><body>',
          '<video poster="../assets/bg.png" controls><source src="../assets/bg.png" type="image/png"></video>',
          '</body></html>',
        ].join('\n'),
        'utf8',
      ),
    ],
  ]);

  const mimeFor = (p: string) => (p.endsWith('.png') ? 'image/png' : p.endsWith('.css') ? 'text/css' : 'text/html');
  const html = inlineDesignHtml('pages/landing.html', files, mimeFor);
  assert.ok(html);
  assert(html.includes('--brand: #112233;'), 'nested @import inside CSS should be inlined');
  assert(html.includes('.root-rule { font-weight: 700; }'), 'root-leading stylesheet link should be inlined from nested entry');
  assert(html.includes('media="screen"'), 'stylesheet media attribute should be preserved');
  assert(!html.includes('url(../assets/bg.png)'), 'CSS url(...) relative to styles/app.css should be inlined as data URI');
  assert(!html.includes('url("/assets/bg.png")'), 'inline <style> root-leading url(...) should be inlined as data URI');
  assert(html.includes('poster="data:image/png;base64,'), 'video poster should be inlined as data URI');
  assert(html.includes('src="data:image/png;base64,'), 'source src should be inlined as data URI');
});

test('inlineDesignHtml relocates deferred/async classic scripts to end of body in order and preserves nonce and module semantics', () => {
  const files = new Map<string, Buffer>([
    ['scripts/sync.js', Buffer.from('window.ORDER.push("sync");', 'utf8')],
    ['scripts/first.js', Buffer.from('window.ORDER.push("first"); const x = "</script >";', 'utf8')],
    ['scripts/second.js', Buffer.from('window.ORDER.push("second");', 'utf8')],
    ['scripts/mod.js', Buffer.from('export const ready = true;', 'utf8')],
    [
      'index.html',
      Buffer.from(
        [
          '<!doctype html><html><head>',
          '<script defer src="scripts/first.js" nonce="csp-1"></script>',
          '<script src="scripts/sync.js" nonce="csp-sync"></script>',
          '<script async src="scripts/second.js" nonce="csp-2"></script>',
          '<script type="module" src="scripts/mod.js" nonce="csp-mod"></script>',
          '</head><body>',
          '<main id="app">Hello</main>',
          '</body></html>',
        ].join('\n'),
        'utf8',
      ),
    ],
  ]);

  const html = inlineDesignHtml('index.html', files, () => 'application/javascript');
  assert.ok(html);

  const headEnd = html.indexOf('</head>');
  const appEl = html.indexOf('<main id="app">');
  const bodyClose = html.indexOf('</body>');
  const syncIdx = html.indexOf('window.ORDER.push("sync")');
  const modIdx = html.indexOf('export const ready = true;');
  const firstIdx = html.indexOf('window.ORDER.push("first")');
  const secondIdx = html.indexOf('window.ORDER.push("second")');

  assert(syncIdx > -1 && syncIdx < headEnd, 'synchronous classic script stays in <head>');
  assert(modIdx > -1 && modIdx < headEnd, 'module script stays inline with native deferral');
  assert(firstIdx > appEl && firstIdx < bodyClose, 'deferred classic script moves after body content before </body>');
  assert(secondIdx > firstIdx && secondIdx < bodyClose, 'relocated scripts preserve source order before </body>');
  assert(html.includes('nonce="csp-1"'), 'deferred script preserves nonce');
  assert(html.includes('nonce="csp-2"'), 'async script preserves nonce');
  assert(html.includes('nonce="csp-mod"'), 'module script preserves nonce');
  assert(!html.includes('</script >'), 'closing script tag with trailing space is escaped');
});

test('sliceBufferByRange and designHttp raw preview support HTTP Range / 206 Partial Content for video seeking (#9713)', async () => {
  const sample = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz');
  const r206 = sliceBufferByRange(sample, 'bytes=2-5', { 'Content-Type': 'video/mp4' });
  assert.equal(r206.status, 206);
  assert.equal(r206.headers['Accept-Ranges'], 'bytes');
  assert.equal(r206.headers['Content-Range'], `bytes 2-5/${sample.byteLength}`);
  assert.equal(r206.body?.toString('utf8'), '2345');

  const r416 = sliceBufferByRange(sample, 'bytes=500-600', { 'Content-Type': 'video/mp4' });
  assert.equal(r416.status, 416);
  assert.equal(r416.headers['Content-Range'], `bytes */${sample.byteLength}`);

  const dir = await mkdtemp(path.join(os.tmpdir(), 'om-design-range-'));
  try {
    const service = new DesignProjects(dir);
    const created = await service.create({ requestId: 'range-1', scenario: 'prototype', title: 'Range Video' });
    const projDir = path.join(dir, 'design', 'projects', created.id);
    await mkdir(projDir, { recursive: true });
    await writeFile(path.join(projDir, 'demo.mp4'), sample);

    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      void designHttp(req, res, reqUrl, dir, 'http://127.0.0.1', async () => ({})).then(handled => {
        if (!handled) { res.writeHead(404); res.end(); }
      });
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const port = (server.address() as { port: number }).port;
      const rawPath = ['', 'api', 'design', 'raw', created.id, 'demo.mp4'].join('/');

      const full = await requestRaw(port, rawPath);
      assert.equal(full.status, 200);
      assert.equal(full.headers['accept-ranges'], 'bytes');
      assert.equal(full.body.toString('utf8'), sample.toString('utf8'));

      const partial = await requestRaw(port, rawPath, { Range: 'bytes=4-11' });
      assert.equal(partial.status, 206);
      assert.equal(partial.headers['accept-ranges'], 'bytes');
      assert.equal(partial.headers['content-range'], `bytes 4-11/${sample.byteLength}`);
      assert.equal(partial.body.toString('utf8'), '456789ab');

      const headPartial = await requestRaw(port, rawPath, { Range: 'bytes=0-3' }, 'HEAD');
      assert.equal(headPartial.status, 206);
      assert.equal(headPartial.body.byteLength, 0);

      const bad = await requestRaw(port, rawPath, { Range: 'bytes=999-1200' });
      assert.equal(bad.status, 416);
      assert.equal(bad.headers['content-range'], `bytes */${sample.byteLength}`);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
