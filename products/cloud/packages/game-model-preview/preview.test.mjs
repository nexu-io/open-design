import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { build } from 'vite';
import { CLOUD_API_PREFIX } from '../game/src/host/api/paths.ts';
import { resolveHost } from '../game/build/resolve-host.ts';

const dist = resolve(import.meta.dirname, 'dist');
const preview = 'https://preview.invalid/model-preview/v1/';
const shell = 'https://shell.invalid';
const media = 'https://media.invalid/';

test('the separate inventory covers the renderer and local decoders', () => {
  const assets = JSON.parse(readFileSync(resolve(dist, 'assets.json')));
  const notices = 'notices/model-preview-NOTICES.txt';
  assert.ok(assets.some(asset => asset.path === notices));
  assert.deepEqual(readFileSync(resolve(dist, notices)),
    readFileSync(resolve(import.meta.dirname, '../../studio/public/editor-assets/model-preview-NOTICES.txt')));
  for (const part of ['index.html', 'draco_decoder-', 'basis_transcoder-', 'modelPreviewMeshopt-', 'modelPreviewRenderer-']) {
    assert.ok(assets.some(asset => asset.path.includes(part)), part);
  }
  for (const asset of assets) {
    const bytes = readFileSync(resolve(dist, asset.path));
    assert.equal(bytes.length, asset.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), asset.sha256);
    if (asset.path.endsWith('.js')) assert.doesNotMatch(bytes.toString(), /import\(\s*this\.lottieLoaderUrl/);
  }
});

async function parentScript() {
  const entry = resolve(import.meta.dirname, 'fixture.tsx');
  const [output] = await build({
    root: import.meta.dirname, resolve: { dedupe: ['react', 'react-dom'] }, configFile: false, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'error', esbuild: { jsx: 'automatic' },
    plugins: [{
      name: 'test:mount',
      enforce: 'pre',
      resolveId(id) {
        if (id === entry) return entry;
        if (id === '../i18n/provider.tsx') return '\0locale';
      },
      load(id) {
        if (id === '\0locale') return 'const t = key => key; export const useI18n = () => ({ locale: "en", t });';
        if (id === entry) return `
          import { createRoot } from 'react-dom/client';
          import { bindGameHost } from '../game/src/host/binding.ts';
          import { ModelAssetPreview } from '../../studio/src/motion/ModelAssetPreview.tsx';
          import Interchange from '../../studio/src/motion/gameAssetPreview/InterchangePreview.tsx';
          const root = document.querySelector('main');
          const mount = createRoot(root);
          const controller = new AbortController();
          bindGameHost({ root, signal: controller.signal, account: { subscribe(fn) { window.logout = fn; } },
            api: { url: (_, path) => new URL('${CLOUD_API_PREFIX}' + path, location.href), request: fetch.bind(window) },
            route: { current: () => new URL(location.href) } });
          const url = path => '${CLOUD_API_PREFIX}/super-agent/uploads/' + path;
          window.show = (path, active = true) => mount.render(path.endsWith('.glb')
            ? <ModelAssetPreview src={url(path)} title={path} active={active} />
            : <Interchange path={path} url={url(path)} resolveFileUrl={url} />);
        `;
      },
    }, await resolveHost()],
    build: { write: false, lib: { entry, formats: ['es'] } },
  });
  return output.output.find(file => file.isEntry).code;
}

const geometry = new Float32Array([-1,-1,0, 1,-1,0, 0,1,0, 0,1, 0,0,0, 0,1,0]);
const triangle = {
  asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  buffers: [{ byteLength: geometry.byteLength }],
  bufferViews: [{ buffer: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 8 }, { buffer: 0, byteOffset: 44, byteLength: 24 }],
  accessors: [
    { bufferView: 0, type: 'VEC3', count: 3, componentType: 5126, min: [-1,-1,0], max: [1,1,0] },
    { bufferView: 1, type: 'SCALAR', count: 2, componentType: 5126, min: [0], max: [1] },
    { bufferView: 2, type: 'VEC3', count: 2, componentType: 5126 },
  ],
  animations: [{ name: 'Move', channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }], samplers: [{ input: 1, output: 2 }] }],
};

function glb() {
  // The three positions above encoded with Three's bundled Draco MeshBuilder.
  const positions = Buffer.from('RFJBQ08CAgEBAAAAAwEAAQAAAQf/AREB/wAAAQAJAwAAAAAAgD8AAIC/AAAAAAAAAAAAAIA/AAAAAAAAgL8AAIC/AAAAAA==', 'base64');
  const binary = Buffer.concat([positions, Buffer.alloc(2), Buffer.from(geometry.buffer, 36)]);
  const model = structuredClone(triangle);
  model.extensionsUsed = model.extensionsRequired = ['KHR_draco_mesh_compression'];
  model.meshes[0].primitives[0].extensions = { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } };
  delete model.accessors[0].bufferView;
  model.buffers[0].byteLength = binary.length;
  model.bufferViews[0].byteLength = positions.length;
  model.bufferViews[1].byteOffset = 72;
  model.bufferViews[2].byteOffset = 80;
  const json = JSON.stringify(model);
  const text = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
  const words = (...numbers) => Buffer.from(new Uint32Array(numbers).buffer);
  return Buffer.concat([words(0x46546c67, 2, 28 + text.length + binary.length, text.length, 0x4e4f534a),
    text, words(binary.length, 0x004e4942), binary]);
}

test('mounted preview uses a dedicated document with signed bytes, playback, textures and teardown', async t => {
  const script = await parentScript();
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 420, height: 450 } });
  page.setDefaultTimeout(15000);
  const errors = [], downloads = [], assets = [];
  page.on('pageerror', error => errors.push(error.message));
  const gltf = structuredClone(triangle);
  gltf.buffers[0].uri = 'mesh.bin';
  gltf.images = [{ uri: 'map.png' }];
  gltf.textures = [{ source: 0 }];
  gltf.materials = [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }];
  gltf.meshes[0].primitives[0].material = 0;
  const blobs = {
    'ok.glb': glb(), 'broken.glb': Buffer.from('invalid'), 'mesh.bin': Buffer.from(geometry.buffer),
    'ok.gltf': JSON.stringify(gltf),
    'map.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'),
  };
  let invalidFrame = true;
  await page.route('**/*', route => {
    const req = route.request(), url = req.url();
    if (url === shell + '/') return route.fulfill({ contentType: 'text/html', body:
      '<style>.om-inspector-stage,iframe{position:absolute;inset:0;width:100%;height:100%;border:0}</style><main></main><script type="module" src="/app.js"></script>' });
    if (url === shell + '/app.js') return route.fulfill({ contentType: 'text/javascript', body: script });
    if (url === shell + CLOUD_API_PREFIX + '/games/model-preview-ticket') {
      const name = req.postDataJSON().path.split('/').pop();
      if (name === 'off.glb') return route.fulfill({ status: 204 });
      const frameUrl = invalidFrame ? shell + '/model-preview/v1/index.html' : preview + 'index.html';
      invalidFrame = false;
      return route.fulfill({ json: { frameUrl, downloadUrl: media + name } });
    }
    if (url.startsWith(preview)) {
      assets.push(url);
      return route.fulfill({ path: resolve(dist, url.slice(preview.length)) });
    }
    if (url.startsWith(media)) {
      const name = url.slice(media.length);
      downloads.push(name);
      assert.equal(req.frame(), page.mainFrame());
      return route.fulfill({ body: blobs[name], headers: { 'Access-Control-Allow-Origin': shell } });
    }
    errors.push(url);
    return route.abort();
  });
  await page.goto(shell);
  assert.deepEqual(errors, []);
  const show = path => page.evaluate(path => window.show(path), path);
  await show('off.glb');
  await page.getByRole('status').waitFor();
  assert.equal(await page.locator('iframe').count(), 0);
  await show('ok.glb');
  const retry = page.getByRole('button', { name: 'Retry' });
  await retry.waitFor();
  assert.deepEqual(assets, []);
  assert.deepEqual(downloads, []);
  await retry.click();
  const frame = page.frameLocator('iframe');
  const play = frame.getByRole('button', { name: 'Play', exact: true });
  await play.click();
  await frame.getByRole('button', { name: 'Pause' }).click();
  assert.ok(assets.some(url => url.includes('draco_decoder-') && url.endsWith('.wasm')));
  assert.ok(!assets.some(url => url.includes('InterchangePreview-')));
  await frame.getByRole('slider').press('ArrowRight');
  await page.evaluate(() => document.querySelector('main').dataset.theme = 'paper');
  await frame.locator('html[data-theme=paper]').waitFor();
  await show('broken.glb');
  await frame.getByRole('button', { name: 'Retry' }).waitFor();
  await show('ok.gltf');
  await frame.getByRole('button', { name: 'Fit model' }).click();
  await play.click();
  await page.evaluate(() => window.logout());
  await page.locator('iframe').waitFor({ state: 'detached' });
  assert.deepEqual(downloads, ['ok.glb', 'broken.glb', 'ok.gltf', 'mesh.bin', 'map.png']);
  assert.deepEqual(errors, []);
});
