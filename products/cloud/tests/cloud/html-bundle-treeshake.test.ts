import assert from 'node:assert/strict';
import test from 'node:test';
import { createZipArchive, readZipEntries } from '../../shared/browser-zip.ts';
import {
  extractHtmlUncompiledEntryRefs,
  findUncompiledSourceFiles,
  treeShakeHtmlBundle,
  treeShakeHtmlBundleLazy,
  type LazyBundleEntry,
} from '../../shared/html-bundle-treeshake.ts';
import { readProjectZip } from '../../shared/project-zip.ts';
import { zip } from '../../scripts/zip.mjs';

const utf8 = (s: string) => new TextEncoder().encode(s);

test('browser-zip supports STORE and DEFLATE round-trips, UTF-8 names, shouldSkipPath, and readProjectZip parity', async () => {
  const largeCss = 'body { margin: 0; color: #111; }\n'.repeat(64);
  const entries = [
    { name: 'index.html', data: utf8('<!doctype html><title>你好世界</title><h1>Hi</h1>') },
    { name: 'assets/样式-theme.css', data: utf8(largeCss) },
    { name: '__MACOSX/._index.html', data: utf8('junk') },
    { name: 'node_modules/pkg/index.js', data: utf8('module.exports = 1;') },
  ];

  const zipped = await createZipArchive(entries, { deflate: true });
  assert.ok(zipped.byteLength < largeCss.length, 'Expected deflated zip to compress repetitive CSS');

  // Strict Node readProjectZip can unpack browser-zip output
  const nodeMap = readProjectZip(Buffer.from(zipped));
  assert.equal(nodeMap.get('index.html')?.toString('utf8'), '<!doctype html><title>你好世界</title><h1>Hi</h1>');
  assert.equal(nodeMap.get('assets/样式-theme.css')?.toString('utf8'), largeCss);

  // Browser readZipEntries with shouldSkipPath skips junk entries before inflation
  const filteredMap = await readZipEntries(zipped, {
    shouldSkipPath: clean => clean.startsWith('__MACOSX/') || clean.startsWith('node_modules/'),
  });
  assert.deepEqual([...filteredMap.keys()], ['index.html', 'assets/样式-theme.css']);

  // Also test reading a compressed ZIP produced by scripts/zip.mjs
  const nodeCompressed = zip([
    { name: 'app/index.html', data: Buffer.from('<!doctype html><h1>Deflated</h1>') },
    { name: 'app/big.txt', data: Buffer.from('hello world '.repeat(50)) },
  ], { deflate: true });
  const unpacked = await readZipEntries(new Uint8Array(nodeCompressed));
  assert.equal(unpacked.size, 2);
  assert.equal(new TextDecoder().decode(unpacked.get('app/index.html')), '<!doctype html><h1>Deflated</h1>');

  // Zip Slip rejection
  const slipZip = zip([{ name: '../../etc/passwd', data: Buffer.from('nope') }]);
  await assert.rejects(() => readZipEntries(new Uint8Array(slipZip)), /INVALID_ZIP/);
});

test('treeShakeHtmlBundle follows CSS, JS ESM/importmap, dynamic asset patterns, multi-page HTML, SVG, WebManifest, GLTF, and JSON', () => {
  const files = new Map<string, Uint8Array>([
    ['index.html', utf8([
      '<!doctype html>',
      '<html lang="en">',
      '<head>',
      '  <meta property="og:image" content="./og/share.png">',
      '  <link rel="manifest" href="./site.webmanifest">',
      '  <link rel="stylesheet" href="./css/app.css">',
      '  <script type="importmap">{ "imports": { "utils": "./js/utils.js" } }</script>',
      '</head>',
      '<body>',
      '  <a href="./about.html">About</a>',
      '  <img srcset="./img/hero-1x.png 1x, ./img/hero-2x.png 2x">',
      '  <div style="background-image: url(./img/inline-bg.webp)"></div>',
      '  <model-viewer src="./models/ship.gltf"></model-viewer>',
      '  <script type="module" src="./js/main.js"></script>',
      '</body>',
      '</html>',
    ].join('\n'))],
    ['about.html', utf8('<!doctype html><img src="./img/team.jpg">')],
    ['draft.html', utf8('<!doctype html><img src="./img/draft-only.png">')],
    ['css/app.css', utf8([
      '/* unused url(./img/in-comment.png) */',
      '@import "./tokens.css";',
      '@font-face { src: url("../fonts/inter.woff2?#iefix") format("woff2"); }',
      'body { background: image-set(url("../img/bg.avif") 1x); }',
    ].join('\n'))],
    ['css/tokens.css', utf8(':root { --bg: url("../img/token-pattern.svg"); }')],
    ['css/unused.css', utf8('body { background: url("../img/unused-css.png"); }')],
    ['js/main.js', utf8([
      '// import "./never-used.js";',
      'import { greet } from "utils";',
      'export { helper } from "./reexported.js";',
      'const w = new Worker(new URL("./worker.js", import.meta.url));',
      'async function boot(n) {',
      '  await import("./lazy.js");',
      '  const data = await fetch("./data/config.json");',
      '  const lvl = `./levels/level-${n}.json`;',
      "  const spr = 'sprites/' + n + '.png';",
      '  return [greet(), w, data, lvl, spr];',
      '}',
      '//# sourceMappingURL=main.js.map',
    ].join('\n'))],
    ['js/main.js.map', utf8('{"version":3}')],
    ['js/utils.js', utf8('export function greet() { return "hi"; }')],
    ['js/reexported.js', utf8('export const helper = "./icons/badge.svg";')],
    ['js/worker.js', utf8('self.postMessage("ok");')],
    ['js/lazy.js', utf8('console.log("lazy");')],
    ['js/dead.js', utf8('console.log("unused module");')],
    ['data/config.json', utf8('{"banner": "./img/config-banner.png"}')],
    ['levels/level-1.json', utf8('{"ok": true}')],
    ['levels/level-2.json', utf8('{"ok": true}')],
    ['sprites/idle.png', utf8('png')],
    ['sprites/unused.wav', utf8('wav')],
    ['icons/badge.svg', utf8('<svg xmlns="http://www.w3.org/2000/svg"><image href="./inside-svg.png"/></svg>')],
    ['icons/inside-svg.png', utf8('png')],
    ['site.webmanifest', utf8('{"icons":[{"src":"./icons/pwa-192.png"}]}')],
    ['icons/pwa-192.png', utf8('png')],
    ['models/ship.gltf', utf8('{"buffers":[{"uri":"ship.bin"}],"images":[{"uri":"textures/hull.webp"}]}')],
    ['models/ship.bin', utf8('bin')],
    ['models/textures/hull.webp', utf8('webp')],
    ['fonts/inter.woff2', utf8('woff2')],
    ['og/share.png', utf8('png')],
    ['img/hero-1x.png', utf8('png')],
    ['img/hero-2x.png', utf8('png')],
    ['img/inline-bg.webp', utf8('webp')],
    ['img/team.jpg', utf8('jpg')],
    ['img/bg.avif', utf8('avif')],
    ['img/token-pattern.svg', utf8('<svg></svg>')],
    ['img/config-banner.png', utf8('png')],
    // Unreferenced junk files that MUST be stripped:
    ['img/draft-only.png', utf8('unreferenced-1')],
    ['img/in-comment.png', utf8('unreferenced-2')],
    ['img/unused-css.png', utf8('unreferenced-3')],
    ['README.md', utf8('# Docs')],
    ['design/mockup.psd', utf8('8BPS...')],
    ['.git/config', utf8('[core]')],
    ['node_modules/lodash/index.js', utf8('module.exports = {}')],
  ]);

  const result = treeShakeHtmlBundle(files);
  assert.equal(result.entryPath, 'index.html');

  const expectedKept = [
    'about.html',
    'css/app.css',
    'css/tokens.css',
    'data/config.json',
    'fonts/inter.woff2',
    'icons/badge.svg',
    'icons/inside-svg.png',
    'icons/pwa-192.png',
    'img/bg.avif',
    'img/config-banner.png',
    'img/hero-1x.png',
    'img/hero-2x.png',
    'img/inline-bg.webp',
    'img/team.jpg',
    'img/token-pattern.svg',
    'index.html',
    'js/lazy.js',
    'js/main.js',
    'js/reexported.js',
    'js/utils.js',
    'js/worker.js',
    'levels/level-1.json',
    'levels/level-2.json',
    'models/ship.bin',
    'models/ship.gltf',
    'models/textures/hull.webp',
    'og/share.png',
    'site.webmanifest',
    'sprites/idle.png',
  ].sort();

  assert.deepEqual([...result.files.keys()].sort(), expectedKept);
  for (const removed of [
    'draft.html',
    'img/draft-only.png',
    'img/in-comment.png',
    'css/unused.css',
    'img/unused-css.png',
    'js/main.js.map',
    'js/dead.js',
    'sprites/unused.wav',
    'README.md',
    'design/mockup.psd',
    '.git/config',
    'node_modules/lodash/index.js',
  ]) {
    assert.equal(result.files.has(removed), false, `Expected ${removed} to be pruned`);
  }
  assert.equal(result.optimization.removedFileCount, 12);
});

test('treeShakeHtmlBundle detects built dist/index.html in Vite folders, unwraps it, and reports uncompiled sources cleanly', () => {
  // Built Vite project wrapped in a folder containing both source index.html and dist/index.html
  const viteProject = new Map<string, Uint8Array>([
    ['my-app/package.json', utf8('{"name":"my-app"}')],
    ['my-app/index.html', utf8('<!doctype html><script type="module" src="/src/main.tsx"></script>')],
    ['my-app/src/main.tsx', utf8('export const x = 1;')],
    ['my-app/dist/index.html', utf8('<!doctype html><script type="module" src="/assets/index-123.js"></script><link rel="stylesheet" href="./assets/index-123.css">')],
    ['my-app/dist/assets/index-123.js', utf8('console.log("built");')],
    ['my-app/dist/assets/index-123.css', utf8('body { color: #000; }')],
    ['my-app/README.md', utf8('# My App')],
  ]);

  const builtResult = treeShakeHtmlBundle(viteProject);
  assert.equal(builtResult.entryPath, 'index.html');
  assert.deepEqual([...builtResult.files.keys()].sort(), [
    'assets/index-123.css',
    'assets/index-123.js',
    'index.html',
  ]);
  assert.equal(findUncompiledSourceFiles(builtResult.files.keys()).length, 0);

  // Raw uncompiled Vite source folder without dist/ reports src/main.tsx via extractHtmlUncompiledEntryRefs
  const unbuiltProject = new Map<string, Uint8Array>([
    ['index.html', utf8('<!doctype html><script type="module" src="/src/main.tsx"></script>')],
    ['src/main.tsx', utf8('import React from "react";')],
  ]);
  const unbuiltShaken = treeShakeHtmlBundle(unbuiltProject);
  const unbuiltEntryHtml = new TextDecoder().decode(unbuiltShaken.files.get(unbuiltShaken.entryPath)!);
  assert.deepEqual(
    extractHtmlUncompiledEntryRefs(unbuiltEntryHtml, unbuiltShaken.entryPath, unbuiltProject.keys()),
    ['src/main.tsx'],
  );
  assert.deepEqual(findUncompiledSourceFiles(['src/main.tsx']), ['src/main.tsx']);

  // Tiled XML .tsx tileset is NOT treated as React TSX
  assert.deepEqual(
    findUncompiledSourceFiles(['maps/tiles.tsx'], () => '<?xml version="1.0"?><tileset name="Forest" />'),
    [],
  );
});

test('treeShakeHtmlBundleLazy never calls readBytes() on unreferenced large binary files', async () => {
  let readBigBinary = false;
  let readHtml = false;
  let readCss = false;

  const entries = new Map<string, LazyBundleEntry>([
    ['app/index.html', {
      size: 64,
      readBytes: async () => {
        readHtml = true;
        return utf8('<!doctype html><link rel="stylesheet" href="./app.css"><img src="./used.png">');
      },
    }],
    ['app/app.css', {
      size: 20,
      readBytes: async () => {
        readCss = true;
        return utf8('body{margin:0}');
      },
    }],
    ['app/used.png', {
      size: 1024,
      readBytes: async () => {
        throw new Error('Binary image does not need to be read during dependency graph walk');
      },
    }],
    ['app/huge-unreferenced-video.mp4', {
      size: 40 * 1024 * 1024,
      readBytes: async () => {
        readBigBinary = true;
        return new Uint8Array(10);
      },
    }],
  ]);

  const res = await treeShakeHtmlBundleLazy(entries);
  assert.equal(readHtml, true);
  assert.equal(readCss, true);
  assert.equal(readBigBinary, false);
  assert.equal(res.entryPath, 'index.html');
  assert.deepEqual([...res.keptPathBySourcePath.values()].sort(), ['app.css', 'index.html', 'used.png']);
  assert.equal(res.optimization.removedFileCount, 1);
  assert.equal(res.optimization.removedBytes, 40 * 1024 * 1024);
  assert.deepEqual(res.optimization.removedFiles, ['huge-unreferenced-video.mp4']);
});

test('treeShakeHtmlBundle silently filters unsupported files like .pdf, .docx, .pptx, and .psd even when linked from HTML', () => {
  const files = new Map<string, Uint8Array>([
    ['2026-11-02-OpenDesign-Offer-V4/index.html', utf8(
      '<!doctype html><link rel="stylesheet" href="./style.css"><a href="./蒋淑媛-OpenDesign-Offer.pdf">Download PDF</a><script src="./app.js"></script>',
    )],
    ['2026-11-02-OpenDesign-Offer-V4/style.css', utf8('body { margin: 0; }')],
    ['2026-11-02-OpenDesign-Offer-V4/app.js', utf8('console.log("ready");')],
    ['2026-11-02-OpenDesign-Offer-V4/蒋淑媛-OpenDesign-Offer.pdf', utf8('%PDF-1.7...')],
    ['2026-11-02-OpenDesign-Offer-V4/notes.docx', utf8('docx')],
    ['2026-11-02-OpenDesign-Offer-V4/slides.pptx', utf8('pptx')],
    ['2026-11-02-OpenDesign-Offer-V4/source.psd', utf8('8BPS')],
    ['2026-11-02-OpenDesign-Offer-V4/.DS_Store', utf8('junk')],
  ]);

  const result = treeShakeHtmlBundle(files);
  assert.equal(result.entryPath, 'index.html');
  assert.deepEqual([...result.files.keys()].sort(), ['app.js', 'index.html', 'style.css']);
  assert.deepEqual(result.optimization.missingLocalRefs, []);
  assert.equal(result.optimization.removedFileCount, 5);
});
