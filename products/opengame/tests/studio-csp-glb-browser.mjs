// Run after build:studio with node --test tests/studio-csp-glb-browser.mjs.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { buildStudioDocumentSecurityHeaders } from '../src/entrypoints/api.ts';

const assetsDirectory = new URL('../studio/build/editor-assets/', import.meta.url);

// A single triangle encoded by the bundled Draco encoder. No external model or texture.
// Positions: (0,0,0), (1,0,0), (0,1,0); indices: 0,1,2.
function dracoTriangleGlb() {
  const compressed = Buffer.from('RFJBQ08CAgEBAAAAAwEAAQAAAQf/AREB/wAAAQAJAwAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAAAAAA==', 'base64');
  const model = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_draco_mesh_compression'],
    extensionsRequired: ['KHR_draco_mesh_compression'],
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{
      attributes: { POSITION: 0 }, indices: 1,
      extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } },
    }] }],
    accessors: [
      { componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { componentType: 5123, count: 3, type: 'SCALAR', min: [0], max: [2] },
    ],
    bufferViews: [{ buffer: 0, byteLength: compressed.length }], buffers: [{ byteLength: compressed.length }],
  };
  const json = Buffer.from(JSON.stringify(model));
  const jsonLength = Math.ceil(json.length / 4) * 4;
  const binLength = Math.ceil(compressed.length / 4) * 4;
  const glb = Buffer.alloc(28 + jsonLength + binLength);
  glb.write('glTF', 0);
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(jsonLength, 12);
  glb.write('JSON', 16);
  glb.fill(0x20, 20, 20 + jsonLength);
  json.copy(glb, 20);
  glb.writeUInt32LE(binLength, 20 + jsonLength);
  glb.write('BIN\0', 24 + jsonLength);
  compressed.copy(glb, 28 + jsonLength);
  return glb;
}

test('enforced Studio CSP loads a Draco-compressed GLB with the bundled preview renderer', { timeout: 60_000 }, async () => {
  const assets = new Set(await readdir(assetsDirectory));
  const renderer = [...assets].find(name => /^modelPreviewRenderer-.*\.js$/.test(name));
  assert.ok(renderer, 'Run npm run build:studio first');
  const requests = [];
  const server = createServer(async (req, res) => {
    try {
      const path = req.url ?? '/';
      if (path === '/') {
        const origin = `http://127.0.0.1:${server.address().port}`;
        res.writeHead(200, { ...buildStudioDocumentSecurityHeaders({ appOrigin: origin, enforce: true }), 'content-type': 'text/html' });
        res.end('<!doctype html><script type="module" src="/renderer-test.js"></script><body></body>');
        return;
      }
      if (path === '/renderer-test.js') {
        res.writeHead(200, { 'content-type': 'text/javascript' });
        res.end(`
          import { createModelViewer } from '/editor-assets/${renderer}';
          window.violations = [];
          document.addEventListener('securitypolicyviolation', event => window.violations.push(event.effectiveDirective));
          const viewer = createModelViewer(false);
          viewer.style.cssText = 'width: 360px; height: 360px';
          viewer.addEventListener('load', () => window.previewResult = 'loaded');
          viewer.addEventListener('error', event => window.previewResult = String(event.detail?.sourceError ?? event.detail?.type ?? 'error'));
          document.body.append(viewer);
          viewer.src = URL.createObjectURL(await (await fetch('/triangle.glb')).blob());
        `);
        return;
      }
      if (path === '/triangle.glb') {
        res.writeHead(200, { 'content-type': 'model/gltf-binary' });
        res.end(dracoTriangleGlb());
        return;
      }
      const name = path.slice('/editor-assets/'.length);
      if (path.startsWith('/editor-assets/') && assets.has(name)) {
        requests.push(name);
        res.writeHead(200, { 'content-type': name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript' });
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
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForFunction(() => window.previewResult, undefined, { timeout: 30_000 });
    assert.equal(await page.evaluate(() => window.previewResult), 'loaded');
    assert.ok(requests.some(name => /^draco_decoder-.*\.wasm$/.test(name)), 'The Wasm decoder was requested');
    assert.deepEqual(await page.evaluate(() => window.violations), []);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
});
