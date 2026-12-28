// Run after build:studio with node --test tests/studio-csp-wasm-browser.mjs.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { buildStudioDocumentSecurityHeaders } from '../src/entrypoints/api.ts';

const assetsDirectory = new URL('../studio/build/editor-assets/', import.meta.url);

test('enforced Studio CSP permits compilation of the bundled 3D Wasm decoders in a blob worker', { timeout: 30_000 }, async () => {
  const assets = await readdir(assetsDirectory);
  const decoders = [
    assets.find(name => /^draco_decoder-.*\.wasm$/.test(name)),
    assets.find(name => /^basis_transcoder-.*\.wasm$/.test(name)),
  ];
  assert.ok(decoders.every(Boolean), 'Run npm run build:studio first');
  const server = createServer(async (req, res) => {
    try {
      const path = req.url ?? '/';
      if (path === '/') {
        const origin = `http://127.0.0.1:${server.address().port}`;
        res.writeHead(200, { ...buildStudioDocumentSecurityHeaders({ appOrigin: origin, enforce: true }), 'content-type': 'text/html' });
        res.end('<!doctype html><script src="/decoder-test.js"></script>');
        return;
      }
      if (path === '/decoder-test.js') {
        res.writeHead(200, { 'content-type': 'text/javascript' });
        res.end(`
          const workerUrl = URL.createObjectURL(new Blob([
            'onmessage = async ({data}) => { try { await WebAssembly.compile(data); postMessage("compiled"); } catch (error) { postMessage(String(error)); } }'
          ], {type: 'text/javascript'}));
          window.decoderResults = Promise.all(${JSON.stringify(decoders)}.map(async name => {
            const bytes = await (await fetch('/' + name)).arrayBuffer();
            const worker = new Worker(workerUrl);
            try {
              return await new Promise(resolve => {
                worker.onmessage = event => resolve(event.data);
                worker.onerror = event => resolve(event.message);
                worker.postMessage(bytes, [bytes]);
              });
            } finally { worker.terminate(); }
          })).finally(() => URL.revokeObjectURL(workerUrl));
        `);
        return;
      }
      const name = path.slice(1);
      if (decoders.includes(name)) {
        res.writeHead(200, { 'content-type': 'application/wasm' });
        res.end(await readFile(new URL(name, assetsDirectory)));
        return;
      }
      res.writeHead(404).end();
    } catch {
      res.writeHead(500).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    assert.deepEqual(await page.evaluate(() => window.decoderResults), ['compiled', 'compiled']);
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
});
