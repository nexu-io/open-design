import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { buildPublishBundle, clearPublishBundleCache, MAX_PUBLISH_FILES, stagePublishFiles } from '../gateway/web-publish-bundle.ts';
import { AssetLibrary } from '../gateway/asset-library.ts';
import { WorkspaceStore } from '../workspace.ts';
import { GameProjects } from '../game-projects.ts';
import { readProjectZip } from '../shared/project-zip.ts';
import { browserAutomation, browserExecutable } from '../browser.ts';
import { pluginRoot } from '../hyperframes.ts';

const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);

function mimeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.html': return 'text/html; charset=utf-8';
    case '.js':
    case '.mjs': return 'application/javascript; charset=utf-8';
    case '.css': return 'text/css; charset=utf-8';
    case '.json': return 'application/json; charset=utf-8';
    case '.png': return 'image/png';
    case '.webp': return 'image/webp';
    case '.svg': return 'image/svg+xml';
    case '.ompack': return 'application/octet-stream';
    default: return 'application/octet-stream';
  }
}

test('game publish bundler tree-shakes dead ESM exports, splits dynamic imports, and merges multi-CSS stylesheets', async () => {
  clearPublishBundleCache();
  const root = await mkdtemp(path.join(os.tmpdir(), 'om-bundler-esm-'));
  try {
    const dataDir = path.join(root, 'data');
    const gameDir = path.join(root, 'game');
    await mkdir(path.join(gameDir, 'src'), { recursive: true });
    await mkdir(path.join(gameDir, 'styles'), { recursive: true });
    await mkdir(path.join(gameDir, 'assets'), { recursive: true });

    await writeFile(path.join(gameDir, 'assets', 'bg.png'), TINY_PNG_BYTES);
    await writeFile(path.join(gameDir, 'styles', 'base.css'), 'body { margin: 0; background: #101010; }\n');
    await writeFile(path.join(gameDir, 'styles', 'theme.css'), '.stage { background-image: url("../assets/bg.png"); }\n');
    await writeFile(path.join(gameDir, 'game.js.map'), '{"version":3}');
    await writeFile(path.join(gameDir, 'cover.webp'), Buffer.from('studio-thumb-unused'));

    await writeFile(
      path.join(gameDir, 'src', 'utils.js'),
      [
        'export const LIVE_SCORE_MULTIPLIER = 7;',
        'export function DEAD_EXPORT_SENTINEL_FN() { return "UNUSED_DEAD_EXPORT_SHOULD_BE_TREE_SHAKEN_12345"; }',
      ].join('\n'),
    );
    await writeFile(
      path.join(gameDir, 'src', 'lazy-level.js'),
      'export const LAZY_LEVEL_NAME = "LEVEL_TWO_LAZY_CHUNK_READY";\n',
    );
    await writeFile(
      path.join(gameDir, 'main.js'),
      [
        'import { LIVE_SCORE_MULTIPLIER } from "./src/utils.js";',
        'window.__GAME_BOOT = { multiplier: LIVE_SCORE_MULTIPLIER };',
        'window.__loadLevel = () => import("./src/lazy-level.js").then(m => m.LAZY_LEVEL_NAME);',
      ].join('\n'),
    );
    await writeFile(
      path.join(gameDir, 'index.html'),
      [
        '<!doctype html>',
        '<html><head>',
        '<meta charset="utf-8">',
        '<link rel="stylesheet" href="./styles/base.css">',
        '<link rel="stylesheet" href="./styles/theme.css">',
        '</head><body>',
        '<canvas id="game"></canvas>',
        '<script type="module" src="./main.js"></script>',
        '</body></html>',
      ].join('\n'),
    );

    const bundle = await buildPublishBundle({
      dataDirectory: dataDir,
      kind: 'game',
      targetId: 'esm-bundle-game',
      sourcePath: gameDir,
      entryPath: 'index.html',
    });

    assert.ok(!bundle.files.some(f => f.file.endsWith('.map')), 'source map should be pruned');
    assert.ok(!bundle.files.some(f => f.file === 'cover.webp'), 'unused root cover.webp should be pruned');

    const bundledMain = bundle.files.find(f => f.file === 'main.js');
    assert.ok(bundledMain, 'main.js entry must exist');
    const mainCode = bundledMain.data.toString('utf8');
    assert.ok(!mainCode.includes('UNUSED_DEAD_EXPORT_SHOULD_BE_TREE_SHAKEN_12345'), 'dead export must be tree-shaken');

    const lazyChunks = bundle.files.filter(f => f.file.startsWith('_om_chunks/'));
    assert.ok(lazyChunks.length >= 1, 'dynamic import("./src/lazy-level.js") must produce a lazy chunk');
    assert.ok(
      lazyChunks.some(c => c.data.toString('utf8').includes('LEVEL_TWO_LAZY_CHUNK_READY')),
      'lazy chunk must contain the dynamic level payload',
    );

    const mergedCss = bundle.files.find(f => f.file === '_om_bundle.css');
    assert.ok(mergedCss, '2 local stylesheets must merge into _om_bundle.css');
    assert.match(mergedCss.data.toString('utf8'), /\.\/assets\/bg\.png/, 'merged CSS must rebase relative url(...)');
    assert.ok(!bundle.files.some(f => f.file === 'styles/base.css' || f.file === 'styles/theme.css'));

    const html = bundle.files.find(f => f.file === 'index.html')!.data.toString('utf8');
    assert.match(html, /rel="modulepreload"[^>]+href="\.\/main\.js"/);
    assert.ok(bundle.optimization);
    assert.ok(bundle.optimization.treeShakenModules >= 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('game publish bundler packs >1200 files under 500 limit, deduplicates, caches, and serves cleanly in Chromium VFS', async () => {
  clearPublishBundleCache();
  const root = await mkdtemp(path.join(os.tmpdir(), 'om-bundler-vfs-'));
  try {
    const dataDir = path.join(root, 'data');
    const gameDir = path.join(root, 'mega-game');
    await mkdir(path.join(gameDir, 'assets', 'internal', 'config'), { recursive: true });
    await mkdir(path.join(gameDir, 'assets', 'resources', 'import'), { recursive: true });
    await mkdir(path.join(gameDir, 'assets', 'resources', 'native'), { recursive: true });
    await mkdir(path.join(gameDir, 'assets', 'audio'), { recursive: true });
    await mkdir(path.join(gameDir, 'src'), { recursive: true });

    // Config & boot data (Tier 0)
    await writeFile(
      path.join(gameDir, 'assets', 'internal', 'config', 'settings.json'),
      JSON.stringify({ boot: true, version: 42 }, null, 2),
    );

    // 700 small JSON files + 500 images (50 duplicate pairs) + 20 wav audio files = 1,220+ raw files
    for (let i = 0; i < 700; i++) {
      await writeFile(
        path.join(gameDir, 'assets', 'resources', 'import', `item-${i}.json`),
        JSON.stringify({ idx: i, kind: 'tile', tags: ['alpha', 'beta'] }, null, 2),
      );
    }
    for (let i = 0; i < 500; i++) {
      // Every 10th image shares identical bytes with `i % 50` to verify deduplication
      const payload = i < 450 ? TINY_PNG_BYTES : Buffer.from(`unique-bin-${i}`);
      const ext = i < 450 ? 'png' : 'bin';
      await writeFile(path.join(gameDir, 'assets', 'resources', 'native', `asset-${i}.${ext}`), payload);
    }
    for (let i = 0; i < 20; i++) {
      await writeFile(
        path.join(gameDir, 'assets', 'audio', `sfx-${i}.wav`),
        Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x44\xac\x00\x00\x88X\x01\x00\x02\x00\x10\x00data\x00\x00\x00\x00'),
      );
    }

    await writeFile(
      path.join(gameDir, 'src', 'lazy-probe.js'),
      'export const PROBE_TAG = "VFS_CHUNK_OK";\n',
    );
    await writeFile(
      path.join(gameDir, 'game.js'),
      `window.__runVfsChecks = async () => {
        const cfg = await fetch('./assets/internal/config/settings.json').then(r => r.json());
        const item = await fetch('./assets/resources/import/item-512.json').then(r => r.json());
        const xhrJson = await new Promise((resolve, reject) => {
          const x = new XMLHttpRequest();
          x.responseType = 'json';
          x.onload = () => resolve(x.response);
          x.onerror = () => reject(new Error('xhr json failed'));
          x.open('GET', './assets/resources/import/item-99.json');
          x.send();
        });
        const xhrBin = await new Promise((resolve, reject) => {
          const x = new XMLHttpRequest();
          x.responseType = 'arraybuffer';
          x.onload = () => resolve(new TextDecoder().decode(new Uint8Array(x.response)));
          x.onerror = () => reject(new Error('xhr bin failed'));
          x.open('GET', './assets/resources/native/asset-475.bin');
          x.send();
        });
        const imgOk = await new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im.naturalWidth === 1 && im.naturalHeight === 1);
          im.onerror = () => reject(new Error('img failed'));
          im.src = './assets/resources/native/asset-12.png';
        });
        const mod = await import('./src/lazy-probe.js');
        return { cfg, item, xhrJson, xhrBin, imgOk, modTag: mod.PROBE_TAG };
      };`,
    );
    await writeFile(
      path.join(gameDir, 'index.html'),
      `<!doctype html><html><head><meta charset="utf-8"></head><body><script src="./game.js"></script></body></html>`,
    );

    const t0 = performance.now();
    const bundle = await buildPublishBundle({
      dataDirectory: dataDir,
      kind: 'game',
      targetId: 'mega-game',
      sourcePath: gameDir,
      entryPath: 'index.html',
    });
    const firstMs = performance.now() - t0;

    assert.ok(bundle.fileCount <= MAX_PUBLISH_FILES, `expected <= 500 files, got ${bundle.fileCount}`);
    assert.ok(bundle.fileCount <= 40, `expected compact packed file count <= 40, got ${bundle.fileCount}`);
    assert.ok(bundle.optimization, 'optimization summary must be attached');
    assert.ok(bundle.optimization.originalFileCount >= 1220);
    assert.equal(bundle.optimization.optimizedFileCount, bundle.fileCount);
    assert.ok(bundle.optimization.packCount >= 2, 'expected multi-tier .ompack archives');
    assert.ok(bundle.optimization.deduplicatedCount >= 400, 'identical PNG/audio payloads should deduplicate');
    assert.ok(bundle.optimization.savedBytes > 0);
    assert.ok(bundle.files.some(f => f.file === '_om_packs/vfs.js'));
    assert.ok(bundle.files.some(f => /^_om_packs\/p0\.ompack$/.test(f.file)));

    // Verify compressed gzip pack can be gunzipped cleanly
    const p0 = bundle.files.find(f => f.file === '_om_packs/p0.ompack')!;
    const vfsJs = bundle.files.find(f => f.file === '_om_packs/vfs.js')!.data.toString('utf8');
    if (vfsJs.includes('["p0.ompack",')) {
      assert.doesNotThrow(() => gunzipSync(p0.data), 'Tier-0 JSON config pack should be valid gzip');
    }

    const html = bundle.files.find(f => f.file === 'index.html')!.data.toString('utf8');
    const vfsScriptPos = html.indexOf('./_om_packs/vfs.js');
    const gameScriptPos = html.indexOf('./game.js');
    assert.ok(vfsScriptPos > 0 && vfsScriptPos < gameScriptPos, 'vfs.js must load before game scripts');
    assert.match(html, /rel="preload"[^>]+p0\.ompack/);

    // Verify fast cache hit on unchanged disk directory, and immediate invalidation on edit
    const cachedBundle = await buildPublishBundle({
      dataDirectory: dataDir,
      kind: 'game',
      targetId: 'mega-game',
      sourcePath: gameDir,
      entryPath: 'index.html',
    });
    assert.equal(cachedBundle, bundle, `expected cached reference reuse (first build ${firstMs.toFixed(0)}ms)`);

    await writeFile(
      path.join(gameDir, 'assets', 'internal', 'config', 'settings.json'),
      JSON.stringify({ boot: true, version: 43 }),
    );
    const updatedBundle = await buildPublishBundle({
      dataDirectory: dataDir,
      kind: 'game',
      targetId: 'mega-game',
      sourcePath: gameDir,
      entryPath: 'index.html',
    });
    assert.notEqual(updatedBundle.contentFingerprint, bundle.contentFingerprint, 'disk mutation must invalidate cache');

    // Stage packed files & test real browser execution in headless Chromium
    const stagedDir = path.join(root, 'staged');
    await mkdir(stagedDir, { recursive: true });
    await stagePublishFiles(stagedDir, updatedBundle.files);

    const requestedUrls: string[] = [];
    const server = createServer(async (req, res) => {
      const urlPath = (req.url || '/').split('?')[0].replace(/^\/+/, '') || 'index.html';
      requestedUrls.push(urlPath);
      const target = path.resolve(stagedDir, urlPath);
      if (!target.startsWith(stagedDir) || !existsSync(target)) {
        res.writeHead(404).end('Not found');
        return;
      }
      const bytes = await readFile(target);
      res.writeHead(200, { 'Content-Type': mimeForExt(path.extname(target)) });
      res.end(bytes);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}/`;

    let browser: Awaited<ReturnType<Awaited<ReturnType<typeof browserAutomation>>['launch']>> | null = null;
    try {
      const executablePath = await browserExecutable().catch(() => null);
      if (executablePath) {
        const puppeteer = await browserAutomation(pluginRoot);
        browser = await puppeteer.launch({
          executablePath,
          headless: true,
          pipe: true,
          args: ['--no-sandbox', '--mute-audio'],
        });
        const page = await browser.newPage();
        await page.goto(baseUrl, { waitUntil: 'networkidle0' });
        const result = await page.evaluate(() => (window as any).__runVfsChecks());
        assert.deepEqual(result.cfg, { boot: true, version: 43 });
        assert.equal(result.item.idx, 512);
        assert.equal(result.xhrJson.idx, 99);
        assert.equal(result.xhrBin, 'unique-bin-475');
        assert.equal(result.imgOk, true);
        assert.equal(result.modTag, 'VFS_CHUNK_OK');

        // Confirm none of the packed files were fetched individually over HTTP!
        assert.ok(!requestedUrls.some(u => u.includes('item-512.json')));
        assert.ok(!requestedUrls.some(u => u.includes('asset-12.png')));
        assert.ok(requestedUrls.includes('_om_packs/vfs.js'));
        assert.ok(requestedUrls.some(u => u.startsWith('_om_packs/p') && u.endsWith('.ompack')));
      }
    } finally {
      await browser?.close().catch(() => {});
      server.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('game publish bundler pins static HTML/CSS asset references beyond 24 entries so parser-set tags never 404', async () => {
  clearPublishBundleCache();
  const root = await mkdtemp(path.join(os.tmpdir(), 'om-game-static-pin-'));
  try {
    const dir = path.join(root, 'game');
    await mkdir(path.join(dir, 'assets'), { recursive: true });
    await mkdir(path.join(dir, 'data'), { recursive: true });

    const cssRules: string[] = [];
    for (let i = 0; i < 30; i += 1) {
      await writeFile(path.join(dir, 'assets', `bg-${i}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect fill="#${String(i).padStart(6, '0')}" width="8" height="8"/></svg>`);
      cssRules.push(`.bg-${i}{background-image:url('assets/bg-${i}.svg')}`);
    }
    await writeFile(path.join(dir, 'styles.css'), cssRules.join('\n'));
    await writeFile(path.join(dir, 'assets', 'bgm.mp3'), Buffer.from('ID3-static-audio'));
    await writeFile(path.join(dir, 'assets', 'poster.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>');
    await writeFile(path.join(dir, 'assets', 'hero-1x.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"/>');
    await writeFile(path.join(dir, 'assets', 'hero-2x.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>');
    await writeFile(path.join(dir, 'assets', 'inline-style.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>');
    await writeFile(path.join(dir, 'assets', 'style-block.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>');
    await writeFile(path.join(dir, 'assets', 'boot.js'), 'window.__STATIC_SCRIPT_OK = true;');
    for (let i = 0; i < 60; i += 1) {
      await writeFile(path.join(dir, 'data', `level-${i}.json`), JSON.stringify({ level: i }));
    }

    await writeFile(
      path.join(dir, 'index.html'),
      `<!doctype html><html><head>
        <link rel="stylesheet" href="styles.css">
        <style>.stage{background:url("assets/style-block.svg")}</style>
      </head><body>
        <audio src="assets/bgm.mp3"></audio>
        <video poster="assets/poster.svg"></video>
        <img src="assets/hero-1x.svg" srcset="assets/hero-1x.svg 1x, assets/hero-2x.svg 2x">
        <div style="background-image:url('assets/inline-style.svg')"></div>
        <script src="assets/boot.js"></script>
      </body></html>`,
    );

    const bundle = await buildPublishBundle({
      dataDirectory: path.join(root, 'data'),
      kind: 'game',
      targetId: 'static-pin-game',
      sourcePath: dir,
      entryPath: 'index.html',
    });
    const paths = new Set(bundle.files.map(f => f.file));
    assert.ok(paths.has('_om_packs/vfs.js'), 'should trigger VFS packing for >40 non-pinned data files');
    assert.ok(paths.has('assets/bgm.mp3'), 'static <audio src> must stay unpacked');
    assert.ok(paths.has('assets/poster.svg'), 'static <video poster> must stay unpacked');
    assert.ok(paths.has('assets/hero-1x.svg') && paths.has('assets/hero-2x.svg'), 'static srcset entries must stay unpacked');
    assert.ok(paths.has('assets/inline-style.svg'), 'inline style url() must stay unpacked');
    assert.ok(paths.has('assets/style-block.svg'), '<style> block url() must stay unpacked');
    assert.ok(paths.has('assets/boot.js'), 'static <script src> must stay unpacked');
    assert.ok(paths.has('assets/bg-29.svg'), '30th CSS url() entry beyond old 24-asset cap must stay unpacked');
    assert.ok(!paths.has('data/level-0.json'), 'unreferenced dynamic JSON data should still be packed into VFS');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('real Idle Big Boss template (>1000 files) packs under 500 files and boots cleanly in headless Chromium when cached', async () => {
  clearPublishBundleCache();
  const cacheDir = path.join(os.homedir(), 'Library', 'Application Support', 'OpenDesign', 'game-template-cache');
  if (!existsSync(cacheDir)) return;

  let idleDir: string | null = null;
  for (const sub of await readdir(cacheDir)) {
    const candidate = path.join(cacheDir, sub);
    const metaRaw = await readFile(path.join(candidate, 'game.json'), 'utf8').catch(() => null);
    if (!metaRaw) continue;
    try {
      if (JSON.parse(metaRaw)?.id === 'idle-big-boss') {
        idleDir = candidate;
        break;
      }
    } catch {
      /* ignore malformed entry */
    }
  }
  if (!idleDir || !existsSync(path.join(idleDir, 'index.html'))) return;

  const root = await mkdtemp(path.join(os.tmpdir(), 'om-bundler-real-'));
  let browser: Awaited<ReturnType<Awaited<ReturnType<typeof browserAutomation>>['launch']>> | null = null;
  const server = createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0].replace(/^\/+/, '') || 'index.html';
    const target = path.resolve(path.join(root, 'staged'), urlPath);
    if (!target.startsWith(path.join(root, 'staged')) || !existsSync(target)) {
      res.writeHead(404).end();
      return;
    }
    const bytes = await readFile(target);
    res.writeHead(200, { 'Content-Type': mimeForExt(path.extname(target)) });
    res.end(bytes);
  });

  try {
    const bundle = await buildPublishBundle({
      dataDirectory: path.join(root, 'data'),
      kind: 'game',
      targetId: 'idle-big-boss',
      sourcePath: idleDir,
      entryPath: 'index.html',
    });

    assert.ok(bundle.optimization);
    assert.ok(bundle.optimization.originalFileCount > 1000);
    assert.ok(bundle.fileCount <= MAX_PUBLISH_FILES, `expected <= 500 files, got ${bundle.fileCount}`);
    assert.ok(bundle.fileCount <= 60, `expected <= 60 packed files, got ${bundle.fileCount}`);
    assert.ok(bundle.optimization.savedBytes > 0);

    const stagedDir = path.join(root, 'staged');
    await mkdir(stagedDir, { recursive: true });
    await stagePublishFiles(stagedDir, bundle.files);

    const executablePath = await browserExecutable().catch(() => null);
    if (!executablePath) return;

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const puppeteer = await browserAutomation(pluginRoot);
    browser = await puppeteer.launch({
      executablePath,
      headless: true,
      pipe: true,
      args: [
        '--no-sandbox',
        '--mute-audio',
        '--use-gl=swiftshader',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
      ],
    });
    const page = await browser.newPage();
    const failedUrls: string[] = [];
    page.on('response', res => {
      if (res.status() >= 400 && res.url().startsWith(`http://127.0.0.1:${port}/`)) {
        failedUrls.push(`${res.status()} ${res.url()}`);
      }
    });
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => {
        const c = document.getElementById('GameCanvas') as HTMLCanvasElement | null;
        return Boolean(c && c.width > 0 && c.height > 0);
      },
      { timeout: 15_000 },
    );
    // Let initial scene/atlas downloads settle cleanly
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.deepEqual(failedUrls, [], `unexpected 4xx/5xx from VFS-packed Idle Big Boss: ${failedUrls.join(', ')}`);
  } finally {
    await browser?.close().catch(() => {});
    server.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('web publish bundles and offline game exports exclude wechat-minigame artifacts', async () => {
  clearPublishBundleCache();
  const root = await mkdtemp(path.join(os.tmpdir(), 'om-exclude-wechat-'));
  try {
    const workspace = path.join(root, 'workspace');
    const games = new GameProjects(workspace);
    const { game } = await games.create({
      prompt: 'WeChat exclusion test game',
      genre: 'casual',
      setting: 'space',
      style: 'pixel',
      multiplayer: false,
    });
    const gameDir = path.join(workspace, 'games', game.id);
    await mkdir(path.join(gameDir, 'wechat-minigame'), { recursive: true });
    await writeFile(path.join(gameDir, 'index.html'), '<!doctype html><html><body><canvas></canvas></body></html>');
    await writeFile(path.join(gameDir, 'wechat-minigame', 'mock-wx-test.js'), 'console.log("wx-only");');
    await writeFile(path.join(gameDir, 'wechat-minigame', 'port-report.json'), '{"smokeTest":"passed"}');

    const bundle = await buildPublishBundle({
      dataDirectory: workspace,
      kind: 'game',
      targetId: game.id,
      sourcePath: gameDir,
      entryPath: 'index.html',
    });
    assert.ok(
      !bundle.files.some(f => f.file.startsWith('wechat-minigame/')),
      `wechat-minigame files must be excluded from web publish bundle: ${bundle.files.map(f => f.file).join(', ')}`,
    );

    const exported = await games.exportZip(game.id);
    const exportedFiles = readProjectZip(exported.data);
    assert.ok(
      ![...exportedFiles.keys()].some(name => name.startsWith('wechat-minigame/')),
      `wechat-minigame files must be excluded from offline export ZIP: ${[...exportedFiles.keys()].join(', ')}`,
    );

    // Also verify the fallback exportZip path when index.html is absent.
    await rm(path.join(gameDir, 'index.html'));
    const fallbackExported = await games.exportZip(game.id);
    const fallbackFiles = readProjectZip(fallbackExported.data);
    assert.ok(
      ![...fallbackFiles.keys()].some(name => name.startsWith('wechat-minigame/')),
      `wechat-minigame files must be excluded from fallback export ZIP: ${[...fallbackFiles.keys()].join(', ')}`,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('2D game cloud bundle compresses transparent RGBA PNG sprites to WebP without cwebp, preserves alpha, and prunes oversized unused cover', async () => {
  clearPublishBundleCache();
  const sharpSpecifier = 'sharp';
  const sharpMod = await import(sharpSpecifier).catch(() => null);
  const sharp = (sharpMod as { default?: any } | null)?.default ?? sharpMod;
  if (typeof sharp !== 'function') return;

  const root = await mkdtemp(path.join(os.tmpdir(), 'om-bundler-rgba-webp-'));
  const prevCwebp = process.env.CWEBP_PATH;
  process.env.CWEBP_PATH = '/nonexistent-cwebp-binary';
  try {
    // Generate a 512x512 high-entropy RGBA PNG (>300 KB) with transparent corners and opaque center.
    const w = 512;
    const h = 512;
    const rgba = Buffer.alloc(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        const inside = Math.hypot(x - 256, y - 256) < 180;
        rgba[idx] = (x * 7 + y * 3 + ((x * y) & 63)) & 255;
        rgba[idx + 1] = ((x * 13) ^ (y * 11)) & 255;
        rgba[idx + 2] = (x * 5 + y * 17) & 255;
        rgba[idx + 3] = inside ? 255 : 0;
      }
    }
    const largeRgbaPng: Buffer = await sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
    assert.ok(largeRgbaPng.length > 260 * 1024, `expected >260 KB RGBA PNG fixture, got ${largeRgbaPng.length}`);

    const dataDir = path.join(root, 'data');
    const store = new WorkspaceStore(dataDir);
    const spriteDiskPath = path.join(root, 'ai-cat-sprite.png');
    await writeFile(spriteDiskPath, largeRgbaPng);
    const asset = await new AssetLibrary(store).importFile(spriteDiskPath, {
      requestId: 'req-rgba-sprite-1',
      name: 'Cat Slack Sprite',
    });
    const mediaUrl = `/motion-api/assets/${asset.id}/versions/${asset.currentVersionId}/media`;

    const gameDir = path.join(root, 'game');
    await mkdir(path.join(gameDir, 'assets'), { recursive: true });
    await writeFile(path.join(gameDir, 'assets', 'local-hero.png'), largeRgbaPng);
    await writeFile(path.join(gameDir, 'assets', 'unquoted.png'), largeRgbaPng);
    await writeFile(path.join(gameDir, 'assets', 'srcset-a.png'), largeRgbaPng);
    await writeFile(path.join(gameDir, 'assets', 'srcset-b.png'), largeRgbaPng);
    // Sibling `.png` + `.jpg` sharing the same `.webp` stem: must preserve a strict 1-to-1 mapping without overwriting.
    const largeJpeg: Buffer = await sharp(rgba, { raw: { width: w, height: h, channels: 4 } }).jpeg({ quality: 100 }).toBuffer();
    const paddedLargeJpeg = largeJpeg.length >= 260 * 1024 ? largeJpeg : Buffer.concat([largeJpeg, Buffer.alloc(260 * 1024 - largeJpeg.length)]);
    await writeFile(path.join(gameDir, 'assets', 'dup.png'), largeRgbaPng);
    await writeFile(path.join(gameDir, 'assets', 'dup.jpg'), paddedLargeJpeg);
    await writeFile(path.join(gameDir, 'assets', 'bin-ref.png'), largeRgbaPng);
    await writeFile(path.join(gameDir, 'assets', 'cover.png'), largeRgbaPng);
    // >2 MiB script + .atlas text file sharing assets/local-hero.png with index.html, plus a binary file referencing assets/bin-ref.png.
    const oversizedScript = `const HERO="assets/local-hero.png";const PAD="${'x'.repeat(2_150_000)}";console.log(HERO,PAD.length);\n`;
    await writeFile(path.join(gameDir, 'game.min.js'), oversizedScript);
    await writeFile(path.join(gameDir, 'assets', 'sprites.atlas'), 'assets/local-hero.png\nsize: 512,512\n');
    await writeFile(path.join(gameDir, 'assets', 'meta.bin'), Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from('assets/bin-ref.png', 'utf8'), Buffer.from([0])]));
    await writeFile(
      path.join(gameDir, 'index.html'),
      `<!doctype html><html><body><img src="${mediaUrl}"><img src="./assets/local-hero.png"><img src=assets/unquoted.png><img srcset="assets/srcset-a.png,assets/srcset-b.png 2x"><img src="assets/dup.png"><img src="assets/dup.jpg"><img src="assets/bin-ref.png"><script src="./game.min.js"></script><canvas></canvas></body></html>`,
    );

    const bundle = await buildPublishBundle({
      dataDirectory: dataDir,
      kind: 'game',
      targetId: 'rgba-webp-game',
      sourcePath: gameDir,
      entryPath: 'index.html',
    });

    assert.ok((bundle.optimization?.optimizedMediaCount ?? 0) >= 5, `expected >= 5 compressed rasters, got ${JSON.stringify(bundle.optimization)}`);
    assert.ok(bundle.totalBytes < oversizedScript.length + largeRgbaPng.length * 3, `expected compressed bundle (${bundle.totalBytes}) well below raw PNGs`);

    const sharedWebp = bundle.files.find(f => f.file === `_shared-assets/${asset.id}-${asset.currentVersionId}.webp`);
    assert.ok(sharedWebp, 'shared transparent PNG sprite must transcode to .webp without cwebp');
    assert.equal(sharedWebp.data.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(sharedWebp.data.subarray(8, 12).toString('ascii'), 'WEBP');
    assert.ok(sharedWebp.data.length < largeRgbaPng.length * 0.4);

    // Decode compressed WebP back to raw RGBA and verify transparent corners & opaque center survived intact.
    const decoded: Buffer = await sharp(sharedWebp.data).ensureAlpha().raw().toBuffer();
    assert.equal(decoded[3], 0, 'transparent corner pixel must remain alpha=0');
    assert.equal(decoded[(256 * w + 256) * 4 + 3], 255, 'opaque center pixel must remain alpha=255');

    // Referenced local >256 KB PNGs (quoted, unquoted HTML `>`, and comma-separated `srcset`) must transcode and rewrite cleanly.
    const fileSet = new Set(bundle.files.map(f => f.file));
    for (const stem of ['local-hero', 'unquoted', 'srcset-a', 'srcset-b']) {
      assert.ok(fileSet.has(`assets/${stem}.webp`), `expected assets/${stem}.webp in bundle`);
      assert.ok(!fileSet.has(`assets/${stem}.png`), `expected assets/${stem}.png replaced`);
    }
    const html = bundle.files.find(f => f.file === 'index.html')!.data.toString('utf8');
    assert.ok(html.includes('./assets/local-hero.webp'));
    assert.ok(html.includes('src=assets/unquoted.webp'));
    assert.ok(html.includes('assets/srcset-a.webp,assets/srcset-b.webp 2x'));
    assert.ok(html.includes(`_shared-assets/${asset.id}-${asset.currentVersionId}.webp`));

    // >2 MiB script and .atlas text files sharing assets/local-hero.png must also be rewritten cleanly.
    const bundledScriptFile = bundle.files.find(f => f.file === 'game.min.js')!;
    assert.ok(bundledScriptFile.data.length > 2 * 1024 * 1024, 'expected >2 MiB script fixture in final bundle');
    const bundledScriptText = bundledScriptFile.data.toString('utf8');
    assert.ok(bundledScriptText.includes('assets/local-hero.webp'));
    assert.ok(!bundledScriptText.includes('assets/local-hero.png'));
    const bundledAtlasText = bundle.files.find(f => f.file === 'assets/sprites.atlas')!.data.toString('utf8');
    assert.ok(bundledAtlasText.includes('assets/local-hero.webp'));
    assert.ok(!bundledAtlasText.includes('assets/local-hero.png'));

    // Raster referenced by an unrewritable binary file must NOT be renamed so binary refs never 404.
    assert.ok(fileSet.has('assets/bin-ref.png'), 'binary-referenced raster must remain .png');
    assert.ok(!fileSet.has('assets/bin-ref.webp'), 'binary-referenced raster must not rename to .webp');
    assert.ok(html.includes('assets/bin-ref.png'));

    // Sibling collision (`dup.png` + `dup.jpg`): exactly one renames to `dup.webp`, the other stays intact with matching HTML ref.
    assert.ok(fileSet.has('assets/dup.webp'), 'one sibling must transcode to assets/dup.webp');
    const keptPng = fileSet.has('assets/dup.png');
    const keptJpg = fileSet.has('assets/dup.jpg');
    assert.notEqual(keptPng, keptJpg, 'exactly one of dup.png / dup.jpg must remain untouched to prevent overwrite');
    assert.ok(html.includes('assets/dup.webp'));
    assert.ok(html.includes(keptPng ? 'assets/dup.png' : 'assets/dup.jpg'));

    // Oversized unreferenced Studio assets/cover.png must be pruned from cloud share bundle.
    assert.ok(!fileSet.has('assets/cover.png') && !fileSet.has('assets/cover.webp'));
  } finally {
    if (prevCwebp === undefined) delete process.env.CWEBP_PATH;
    else process.env.CWEBP_PATH = prevCwebp;
    await rm(root, { recursive: true, force: true });
  }
});

test('game publish bundler es2017 mode bundles ESM/importmap to classic ES2017, externalizes inline scripts, injects polyfill, skips VFS and social meta, and isolates cache key', async () => {
  clearPublishBundleCache();
  const root = await mkdtemp(path.join(os.tmpdir(), 'om-bundler-es2017-'));
  try {
    const dataDir = path.join(root, 'data');
    const gameDir = path.join(root, 'game');
    await mkdir(path.join(gameDir, 'vendor'), { recursive: true });
    await mkdir(path.join(gameDir, 'levels'), { recursive: true });

    await writeFile(path.join(gameDir, 'vendor', 'engine.js'), 'export const greet = (cfg) => cfg?.label ?? "ok";\n');
    await writeFile(
      path.join(gameDir, 'main.js'),
      [
        'import { greet } from "engine";',
        'const merged = { ...{ a: 1 }, label: greet({ label: "xhs" }) };',
        'try { window.__xhsResult = merged.label; } catch { window.__xhsResult = "err"; }',
      ].join('\n'),
    );
    await writeFile(
      path.join(gameDir, 'extra.js'),
      'window.__xhsExtra = (o) => o?.nested ?? 42;\n',
    );
    // Add 45 JSON files (> VFS threshold 40) to verify VFS stays disabled in es2017 mode.
    for (let i = 1; i <= 45; i += 1) {
      await writeFile(path.join(gameDir, 'levels', `l${i}.json`), JSON.stringify({ id: i }));
    }
    await writeFile(
      path.join(gameDir, 'index.html'),
      [
        '<!doctype html>',
        '<html><head><meta charset="utf-8">',
        '<script type="importmap">{"imports":{"engine":"./vendor/engine.js"}}</script>',
        '</head><body>',
        '<script>window.__inlineVal = ({ a: 1 })?.a ?? 0;</script>',
        '<script src="./extra.js"></script>',
        '<script type="module" src="./main.js"></script>',
        '</body></html>',
      ].join('\n'),
    );

    const defaultBundle = await buildPublishBundle({
      dataDirectory: dataDir,
      kind: 'game',
      targetId: 'xhs-es2017-game',
      sourcePath: gameDir,
      entryPath: 'index.html',
    });
    assert.ok(defaultBundle.files.some(f => f.file === '_om_packs/vfs.js'), 'default bundle should use VFS above 40 files');

    const es2017Bundle = await buildPublishBundle({
      dataDirectory: dataDir,
      kind: 'game',
      targetId: 'xhs-es2017-game',
      sourcePath: gameDir,
      entryPath: 'index.html',
      bundleMode: 'es2017',
    });

    const fileMap = new Map(es2017Bundle.files.map(f => [f.file, f.data.toString('utf8')]));
    assert.ok(!es2017Bundle.files.some(f => f.file.startsWith('_om_packs/') || f.file.endsWith('.ompack')), 'es2017 mode must disable VFS');
    assert.ok(fileMap.has('_om_es2017_polyfill.js'), 'es2017 mode must inject polyfill');
    assert.ok(fileMap.has('script-1.js'), 'es2017 mode must externalize classic inline script');

    const html = fileMap.get('index.html')!;
    assert.ok(html.includes('src="./_om_es2017_polyfill.js"'));
    assert.ok(html.includes('src="./script-1.js"'));
    assert.doesNotMatch(html, /type\s*=\s*["']module["']/i);
    assert.doesNotMatch(html, /type\s*=\s*["']importmap["']/i);
    assert.doesNotMatch(html, /property\s*=\s*["']og:image["']/i, 'es2017 mode must omit remote og:image meta');

    const { parse } = await import('acorn');
    for (const [file, code] of fileMap.entries()) {
      if (!file.endsWith('.js')) continue;
      assert.doesNotThrow(
        () => parse(code, { ecmaVersion: 2017, sourceType: 'script' }),
        `expected classic ES2017 script for ${file}`,
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('game publish bundler es2017 mode preserves importmap when zero module scripts were converted', async () => {
  clearPublishBundleCache();
  const root = await mkdtemp(path.join(os.tmpdir(), 'om-bundler-es2017-keep-im-'));
  try {
    const dataDir = path.join(root, 'data');
    const gameDir = path.join(root, 'game');
    await mkdir(gameDir, { recursive: true });
    await writeFile(
      path.join(gameDir, 'index.html'),
      [
        '<!doctype html><html><head>',
        '<script type="importmap">{"imports":{"unused":"./unused.js"}}</script>',
        '</head><body><script src="./app.js"></script></body></html>',
      ].join('\n'),
    );
    await writeFile(path.join(gameDir, 'app.js'), 'window.ready = true;\n');

    const bundle = await buildPublishBundle({
      dataDirectory: dataDir,
      kind: 'game',
      targetId: 'xhs-keep-importmap',
      sourcePath: gameDir,
      entryPath: 'index.html',
      bundleMode: 'es2017',
    });
    const html = bundle.files.find(f => f.file === 'index.html')!.data.toString('utf8');
    assert.match(html, /type\s*=\s*["']importmap["']/i, 'importmap must remain intact when no module script was converted');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('game publish bundler es2017 mode preserves non-local URLs in new URL(..., import.meta.url) without mangling while rewriting existing local assets', async () => {
  clearPublishBundleCache();
  const root = await mkdtemp(path.join(os.tmpdir(), 'om-bundler-es2017-import-meta-'));
  try {
    const dataDir = path.join(root, 'data');
    const gameDir = path.join(root, 'game');
    await mkdir(path.join(gameDir, 'src'), { recursive: true });

    await writeFile(path.join(gameDir, 'src', 'sprite.png'), TINY_PNG_BYTES);
    await writeFile(
      path.join(gameDir, 'src', 'app.js'),
      [
        'window.__URLS = {',
        '  local: new URL("./sprite.png?v=1", import.meta.url).href,',
        '  https: new URL("https://cdn.example.com/x.png", import.meta.url).href,',
        '  data: new URL("data:text/plain,hi", import.meta.url).href,',
        '  protoRel: new URL("//cdn.example.com/x.png", import.meta.url).href,',
        '};',
      ].join('\n'),
    );
    await writeFile(
      path.join(gameDir, 'index.html'),
      '<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="./src/app.js"></script></body></html>',
    );

    const bundle = await buildPublishBundle({
      dataDirectory: dataDir,
      kind: 'game',
      targetId: 'xhs-import-meta-urls',
      sourcePath: gameDir,
      entryPath: 'index.html',
      bundleMode: 'es2017',
    });

    const appFile = bundle.files.find(f => f.file === 'src/app.js');
    assert.ok(appFile, 'expected bundled src/app.js');
    const code = appFile.data.toString('utf8');

    // Non-local and special URLs must remain verbatim inside new URL(...), never mangled into ./src/https:/...
    assert.ok(code.includes('"https://cdn.example.com/x.png"'), `expected verbatim https URL in ${code}`);
    assert.ok(code.includes('"data:text/plain,hi"'), `expected verbatim data URL in ${code}`);
    assert.ok(code.includes('"//cdn.example.com/x.png"'), `expected verbatim protocol-relative URL in ${code}`);
    assert.doesNotMatch(code, /\.\/src\/(?:https?:|data:|cdn\.example\.com)/i, `must not mangle non-local URLs into local paths: ${code}`);
    assert.doesNotMatch(code, /\bimport\.meta\b/, `must not leave raw import.meta in classic output: ${code}`);

    // Existing local asset next to the module is still rewritten cleanly relative to the entry root.
    assert.ok(code.includes('"./src/sprite.png?v=1"'), `expected local asset rewrite in ${code}`);

    // Output must parse as valid ES2017 classic JS.
    const { parse } = await import('acorn');
    for (const file of bundle.files) {
      if (!file.file.endsWith('.js')) continue;
      assert.doesNotThrow(
        () => parse(file.data.toString('utf8'), { ecmaVersion: 2017, sourceType: 'script' }),
        `expected classic ES2017 script for ${file.file}`,
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
