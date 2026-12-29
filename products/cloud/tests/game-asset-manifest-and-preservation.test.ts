import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WorkspaceStore } from '../workspace.ts';
import { Phase1Service } from '../phase1.ts';
import { GameProjects, gameProjectsFor } from '../game-projects.ts';
import { setGameShelfForTesting, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { AssetLibrary } from '../gateway/asset-library.ts';
import {
  collectGameAssetManifestFromDir,
  extractOpenGameKitRefs,
  extractWorkspaceAssetRefs,
  scanGameAssetManifest,
  type WorkspaceAssetMetaLookup,
} from '../gateway/publish-asset-refs.ts';
import {
  analyzeChangePreservation,
  extractProjectSemanticAnchors,
} from '../shared/change-preservation.ts';
import { distributionFiles, runtimeSourceDirectories } from '../scripts/distribution.ts';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

// Minimal valid 1x1 PNG binary for local asset fixtures
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

async function createKernelFixture(t: test.TestContext) {
  const prevTemplateSource = process.env.APP_TEMPLATE_SOURCE;
  const prevTelemetry = process.env.APP_TELEMETRY;
  process.env.APP_TEMPLATE_SOURCE = 'repository';
  process.env.APP_TELEMETRY = '0';
  const dir = await mkdtemp(path.join(os.tmpdir(), 'pr2-asset-guard-'));
  t.after(async () => {
    if (prevTemplateSource === undefined) delete process.env.APP_TEMPLATE_SOURCE;
    else process.env.APP_TEMPLATE_SOURCE = prevTemplateSource;
    if (prevTelemetry === undefined) delete process.env.APP_TELEMETRY;
    else process.env.APP_TELEMETRY = prevTelemetry;
    await rm(dir, { recursive: true, force: true });
  });
  const store = new WorkspaceStore(dir);
  const phase1 = new Phase1Service(store, repoRoot, {
    origin: () => 'http://127.0.0.1:4173',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });
  return { dir, store, phase1 };
}

test('pure static scanner merges local assets/, literal /motion-api/assets/... URLs, remixState.assets, and opengame-kits without heavy bundler imports', async () => {
  const scannerSource = await readFile(path.join(repoRoot, 'gateway/publish-asset-refs.ts'), 'utf8');
  assert.doesNotMatch(scannerSource, /from\s+['"][^'"]*(?:web-publish-bundle|game-publish-bundler|glb-optimize)[^'"]*['"]/);
  assert.doesNotMatch(scannerSource, /\bbuildPublishBundle\s*\(/);

  const assetIdImg = '11111111-1111-4111-8111-111111111111';
  const versionIdImg = '22222222-2222-4222-8222-222222222222';
  const assetIdAudio = '33333333-3333-4333-8333-333333333333';
  const versionIdAudio = '44444444-4444-4444-8444-444444444444';

  const meta = new Map<string, WorkspaceAssetMetaLookup>([
    [`${assetIdImg}:${versionIdImg}`, {
      modality: 'image',
      name: 'Boss Sprite',
      filename: 'media.webp',
      mimeType: 'image/webp',
      bytes: 18432,
      width: 512,
      height: 512,
    }],
  ]);

  const manifest = scanGameAssetManifest({
    editableKind: 'source',
    files: [
      { path: 'index.html', bytes: 320 },
      { path: 'client.js', bytes: 640 },
      { path: 'assets/hero.png', bytes: 4096 },
      { path: 'assets/models/ship.glb', bytes: 92160 },
      { path: 'assets/sfx/jump.wav', bytes: 12000 },
      { path: 'assets/playtests/frame-1.png', bytes: 8000 },
      { path: 'remix-assets/theme-bg-abc123.webp', bytes: 24576 },
    ],
    textFiles: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html>
<body>
  <img src="./assets/hero.png" />
  <img src="/motion-api/assets/${assetIdImg}/versions/${versionIdImg}/media" />
</body>
</html>`,
      },
      {
        path: 'client.js',
        content: `
const SHIP = './assets/models/ship.glb';
const JUMP_SFX = './assets/sfx/jump.wav?v=2';
const BOSS_IMG = '/motion-api/assets/${assetIdImg}/versions/${versionIdImg}/media';
const BGM_AUDIO = new Audio('/motion-api/assets/${assetIdAudio}/versions/${versionIdAudio}/media');
// Built-in prop kit: opengame-kits:vehicles/sports_car
const KIT_PREVIEW = '/motion-api/model-catalog/kit-preview/towers/cannon_tower.png';
`,
      },
    ],
    remixState: {
      skinId: 'neon',
      params: { speed: 1.2 },
      hero: 'assets/hero.png',
      heroAsset: 'player',
      assets: {
        backdrop: { src: 'remix-assets/theme-bg-abc123.webp', fit: 'cover' },
      },
    },
    workspaceAssetMeta: meta,
  });

  assert.equal(manifest.skippedReason, undefined);
  assert.equal(manifest.assets.some(a => a.path?.includes('playtests')), false, 'playtest diagnostic screenshots must be excluded');

  // Local assets/ + remixState
  const hero = manifest.assets.find(a => a.path === 'assets/hero.png');
  assert.ok(hero);
  assert.equal(hero.kind, 'image');
  assert.equal(hero.source, 'local');
  assert.equal(hero.replaceable, true);
  assert.equal(hero.format, 'png');
  assert.equal(hero.sizeBytes, 4096);
  assert.equal(hero.remixSlot, 'player');
  assert.deepEqual(hero.referencedIn, ['game.json#remixState', 'index.html']);

  const ship = manifest.assets.find(a => a.path === 'assets/models/ship.glb');
  assert.ok(ship);
  assert.equal(ship.kind, 'model3d');
  assert.equal(ship.source, 'local');
  assert.equal(ship.format, 'glb');
  assert.deepEqual(ship.referencedIn, ['client.js']);

  const jump = manifest.assets.find(a => a.path === 'assets/sfx/jump.wav');
  assert.ok(jump);
  assert.equal(jump.kind, 'audio');
  assert.equal(jump.source, 'local');
  assert.deepEqual(jump.referencedIn, ['client.js']);

  const backdrop = manifest.assets.find(a => a.path === 'remix-assets/theme-bg-abc123.webp');
  assert.ok(backdrop);
  assert.equal(backdrop.kind, 'image');
  assert.equal(backdrop.source, 'local');
  assert.equal(backdrop.remixSlot, 'backdrop');
  assert.equal(backdrop.sizeBytes, 24576);
  assert.deepEqual(backdrop.referencedIn, ['game.json#remixState']);

  // Workspace literal /motion-api/assets/... URLs (merged across index.html + client.js)
  const boss = manifest.assets.find(a => a.assetId === assetIdImg);
  assert.ok(boss);
  assert.equal(boss.source, 'workspace');
  assert.equal(boss.kind, 'image');
  assert.equal(boss.url, `/motion-api/assets/${assetIdImg}/versions/${versionIdImg}/media`);
  assert.equal(boss.format, 'webp');
  assert.equal(boss.sizeBytes, 18432);
  assert.equal(boss.width, 512);
  assert.equal(boss.height, 512);
  assert.deepEqual(boss.referencedIn, ['client.js', 'index.html']);

  // Workspace audio inferred from surrounding context even without AssetLibrary metadata
  const bgm = manifest.assets.find(a => a.assetId === assetIdAudio);
  assert.ok(bgm);
  assert.equal(bgm.source, 'workspace');
  assert.equal(bgm.kind, 'audio');
  assert.equal(bgm.replaceable, true);
  assert.deepEqual(bgm.referencedIn, ['client.js']);

  // opengame-kits catalog references
  const kitRefs = extractOpenGameKitRefs('opengame-kits:vehicles/sports_car /motion-api/model-catalog/kit-preview/towers/cannon_tower.png');
  assert.deepEqual(kitRefs, ['opengame-kits:towers/cannon_tower', 'opengame-kits:vehicles/sports_car']);
  const sportsCar = manifest.assets.find(a => a.id === 'opengame-kits:vehicles/sports_car');
  assert.ok(sportsCar);
  assert.equal(sportsCar.source, 'catalog');
  assert.equal(sportsCar.kind, 'model3d');
  assert.equal(sportsCar.format, 'glb');
  assert.equal(sportsCar.replaceable, true);

  const cannonTower = manifest.assets.find(a => a.id === 'opengame-kits:towers/cannon_tower');
  assert.ok(cannonTower);
  assert.equal(cannonTower.source, 'catalog');
  assert.equal(cannonTower.kind, 'model3d');

  // Summary counts
  assert.equal(manifest.summary.total, 8);
  assert.deepEqual(manifest.summary.bySource, { local: 4, workspace: 2, catalog: 2 });
  assert.deepEqual(manifest.summary.byKind, { image: 3, model3d: 3, audio: 2 });

  // Workspace ref extraction helper strips loopback origin cleanly
  const extracted = extractWorkspaceAssetRefs(`http://127.0.0.1:4173/motion-api/assets/${assetIdImg}/versions/${versionIdImg}/file?v=1`);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].url, `/motion-api/assets/${assetIdImg}/versions/${versionIdImg}/file`);
});

test('opendesign_project_read(studio="game") exposes assetManifest strictly on-demand, attaches compact summary in validate, and keeps pristine template copy untouched', async t => {
  const { dir, store, phase1 } = await createKernelFixture(t);
  const service = gameProjectsFor(dir, repoRoot);

  // Register a real workspace image asset in AssetLibrary to verify metadata enrichment
  const pngPath = path.join(dir, 'sample-sprite.png');
  await writeFile(pngPath, TINY_PNG);
  const library = new AssetLibrary(store);
  const libAsset = await library.importFile(pngPath, { requestId: 'req-manifest-sprite', name: 'Hero Sprite' });
  const workspaceUrl = `/motion-api/assets/${libAsset.id}/versions/${libAsset.currentVersionId}/media`;

  // Create a local ready built-in template fixture in an isolated templates directory
  const templatesDir = path.join(dir, 'custom-templates');
  const templateId = 'manifest-pristine-tpl';
  const tplDir = path.join(templatesDir, templateId);
  await mkdir(path.join(tplDir, 'assets'), { recursive: true });
  await writeFile(path.join(tplDir, 'assets/hero.png'), TINY_PNG);
  await writeFile(path.join(tplDir, 'assets/theme.wav'), Buffer.from('RIFF....WAVE'));
  await writeFile(path.join(tplDir, 'index.html'), `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Pristine Game</title></head>
<body>
  <canvas id="game"></canvas>
  <script>
    const heroImg = './assets/hero.png';
    const cloudSprite = '${workspaceUrl}';
    const bgm = new Audio('./assets/theme.wav');
    // Built-in prop: opengame-kits:vehicles/sports_car
  </script>
</body>
</html>`);
  const now = new Date().toISOString();
  await writeFile(path.join(tplDir, 'game.json'), JSON.stringify({
    id: templateId,
    title: 'Pristine Template Game',
    description: 'Template for asset manifest verification',
    genre: 'casual',
    style: 'pixel',
    setting: 'retro',
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape',
    status: 'ready',
    cover: null,
    playUrl: `/api/games/${templateId}/play/index.html`,
    plays: 0,
    likes: 0,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: 'Arrows',
    createdAt: now,
    updatedAt: now,
  }));

  const isolatedGames = new GameProjects(dir, templatesDir, path.join(repoRoot, 'templates/game-kits'));
  const remixed = await isolatedGames.remix(templateId);
  const copyId = remixed.game.id;
  const copyDir = path.join(isolatedGames.root, copyId);

  const beforeGameJson = JSON.parse(await readFile(path.join(copyDir, 'game.json'), 'utf8'));
  const beforeEntries = (await readdir(copyDir)).sort();
  assert.equal(beforeGameJson.pristineTemplateCopy, true);

  // Fast Path: detail() without includeAssetManifest must NOT emit assetManifest
  const fastDetail: any = await isolatedGames.detail(copyId);
  assert.equal('assetManifest' in fastDetail, false, 'Fast Path project_read without flag must omit assetManifest');

  // Opt-in on-demand read: includeAssetManifest: true returns full merged manifest
  await new Promise(resolve => setTimeout(resolve, 10));
  const fullDetail: any = await isolatedGames.detail(copyId, { includeAssetManifest: true });
  assert.ok(fullDetail.assetManifest);
  assert.equal(fullDetail.assetManifest.skippedReason, undefined);
  assert.equal(fullDetail.assetManifest.summary.total, 4);
  assert.deepEqual(fullDetail.assetManifest.summary.bySource, { local: 2, workspace: 1, catalog: 1 });
  const wsEntry = fullDetail.assetManifest.assets.find((a: any) => a.assetId === libAsset.id);
  assert.ok(wsEntry);
  assert.equal(wsEntry.source, 'workspace');
  assert.equal(wsEntry.kind, 'image');
  assert.equal(wsEntry.name, 'Hero Sprite');
  assert.equal(wsEntry.format, 'png');
  assert.equal(wsEntry.sizeBytes, TINY_PNG.length);

  // Validate returns compact assetSummary
  const validation: any = await isolatedGames.validate(copyId);
  assert.equal(validation.passed, true);
  assert.deepEqual(validation.assetSummary, {
    total: 4,
    byKind: { image: 2, model3d: 1, audio: 1 },
    bySource: { local: 2, workspace: 1, catalog: 1 },
  });

  // Verify zero files written to disk, pristineTemplateCopy & updatedAt untouched
  const afterGameJson = JSON.parse(await readFile(path.join(copyDir, 'game.json'), 'utf8'));
  const afterEntries = (await readdir(copyDir)).sort();
  assert.deepEqual(afterEntries, beforeEntries, 'Read-only asset manifest scan must never write a manifest file to disk');
  assert.equal(afterGameJson.pristineTemplateCopy, true, 'pristineTemplateCopy must stay untouched');
  assert.equal(afterGameJson.updatedAt, beforeGameJson.updatedAt, 'updatedAt must stay untouched');

  // Fast-path status promotion to ready still preserves updatedAt === createdAt
  const promoted = await isolatedGames.status(copyId, 'ready');
  assert.equal(promoted.status, 'ready');
  assert.equal(promoted.updatedAt, remixed.game.updatedAt);

  // Verify Kernel v2 opendesign_project_read routes includeAssetManifest cleanly
  const created = await service.create({ prompt: 'Kernel manifest test', genre: 'casual', style: 'pixel', setting: 'retro', multiplayer: false });
  await mkdir(path.join(service.root, created.game.id, 'assets'), { recursive: true });
  await writeFile(path.join(service.root, created.game.id, 'assets/ship.png'), TINY_PNG);
  await service.write(created.game.id, [{
    path: 'index.html',
    content: `<!doctype html><html><body><img src="./assets/ship.png"><script>const u='${workspaceUrl}';</script></body></html>`,
  }]);

  const kernelFast: any = await phase1.callKernel('opendesign_project_read', {
    action: 'get',
    studio: 'game',
    projectId: created.game.id,
  });
  assert.equal('assetManifest' in kernelFast, false);

  const kernelFull: any = await phase1.callKernel('opendesign_project_read', {
    action: 'get',
    studio: 'game',
    projectId: created.game.id,
    includeAssetManifest: true,
  });
  assert.ok(kernelFull.assetManifest);
  assert.equal(kernelFull.assetManifest.assets.some((a: any) => a.path === 'assets/ship.png'), true);
  assert.equal(kernelFull.assetManifest.assets.some((a: any) => a.assetId === libAsset.id), true);

  const kernelValidate: any = await phase1.callKernel('opendesign_verify', {
    studio: 'game',
    projectId: created.game.id,
    verifier: 'validate',
  });
  assert.ok(kernelValidate.assetSummary);
  assert.equal(kernelValidate.assetSummary.bySource.workspace, 1);
  assert.ok(kernelValidate.assetSummary.bySource.local >= 1);
});

test('compiled-bundle game skips minified asset scanning and returns explicit skippedReason', async t => {
  const { dir, phase1 } = await createKernelFixture(t);
  const service = gameProjectsFor(dir, repoRoot);
  const created = await service.create({ prompt: 'Compiled bundle fixture', genre: 'casual', style: '3d', setting: 'modern', multiplayer: false });
  const gameDir = path.join(service.root, created.game.id);

  // Turn the game workspace into a compiled Cocos bundle
  await mkdir(path.join(gameDir, 'cocos-js'), { recursive: true });
  await mkdir(path.join(gameDir, 'assets/main'), { recursive: true });
  await writeFile(path.join(gameDir, 'cocos-js/cc.js'), '/* minified engine */');
  await writeFile(path.join(gameDir, 'assets/main/index.js'), 'const x = "/motion-api/assets/11111111-1111-4111-8111-111111111111/versions/22222222-2222-4222-8222-222222222222/media";');
  await writeFile(path.join(gameDir, 'assets/sprite.png'), TINY_PNG);
  await writeFile(path.join(gameDir, 'index.html'), '<!doctype html><html><body><canvas id="GameCanvas"></canvas><script src="./cocos-js/cc.js"></script></body></html>');

  const kernelFull: any = await phase1.callKernel('opendesign_project_read', {
    action: 'get',
    studio: 'game',
    projectId: created.game.id,
    includeAssetManifest: true,
  });
  assert.equal(kernelFull.editableKind, 'compiled-bundle');
  assert.deepEqual(kernelFull.assetManifest, {
    skippedReason: 'compiled-bundle',
    assets: [],
    summary: {
      total: 0,
      byKind: { image: 0, model3d: 0, audio: 0 },
      bySource: { local: 0, workspace: 0, catalog: 0 },
      skippedReason: 'compiled-bundle',
    },
  });

  const kernelValidate: any = await phase1.callKernel('opendesign_verify', {
    studio: 'game',
    projectId: created.game.id,
    verifier: 'validate',
  });
  assert.equal(kernelValidate.assetSummary.skippedReason, 'compiled-bundle');
  assert.equal(kernelValidate.assetSummary.total, 0);
});

test('pure change-preservation module detects accidental wipes without false positives on cross-file extraction', () => {
  const singleFileBefore = [{
    path: 'index.html',
    content: `<!doctype html>
<html lang="en">
<head>
  <style>
    :root { --bg: #0f1115; --fg: #f4f5f7; --accent: #38bdf8; --surface: #181c24; }
  </style>
</head>
<body>
  <header id="top-nav">Nav</header>
  <main id="app">
    <section id="hero">Hero</section>
    <section id="features">Features</section>
    <section id="pricing">Pricing</section>
  </main>
  <footer id="site-footer">Footer</footer>
  <script>
    (function () {
      function initScene() {}
      function updateLoop() {}
      function renderHud() {}
      window.__omGame = {
        runSelfTests() { return [{ pass: true }]; },
        getState() { return { score: 0 }; },
      };
    })();
  </script>
</body>
</html>`,
  }];

  // Cross-file extraction: move inline <style> -> tokens.css and inline <script> -> game.js + ui.js
  const refactoredAfter = [
    {
      path: 'index.html',
      content: `<!doctype html>
<html lang="en">
<head>
  <link rel="stylesheet" href="./tokens.css" />
</head>
<body>
  <header id="top-nav">Nav</header>
  <main id="app">
    <section id="hero">Hero</section>
    <section id="features">Features</section>
    <section id="pricing">Pricing</section>
  </main>
  <footer id="site-footer">Footer</footer>
  <script type="module" src="./game.js"></script>
</body>
</html>`,
    },
    {
      path: 'tokens.css',
      content: ':root { --bg: #0f1115; --fg: #f4f5f7; --accent: #38bdf8; --surface: #181c24; }',
    },
    {
      path: 'game.js',
      content: `
export function initScene() {}
export function updateLoop() {}
window.__omGame = {
  runSelfTests() { return [{ pass: true }]; },
  getState() { return { score: 0 }; },
};
`,
    },
    {
      path: 'ui.js',
      content: 'export function renderHud() {}',
    },
  ];

  const refactorResult = analyzeChangePreservation({
    studio: 'game',
    beforeFiles: singleFileBefore,
    afterFiles: refactoredAfter,
  });
  assert.equal(refactorResult.warnings.length, 0, `Expected 0 false positives on cross-file refactor, got: ${JSON.stringify(refactorResult.warnings)}`);

  // Verify anchor extraction accuracy
  const anchors = extractProjectSemanticAnchors(refactoredAfter);
  assert.equal(anchors.landmarks.section, 3);
  assert.equal(anchors.landmarks.header, 1);
  assert.equal(anchors.landmarks.main, 1);
  assert.equal(anchors.landmarks.footer, 1);
  assert.deepEqual([...anchors.jsFunctions].sort(), ['initScene', 'renderHud', 'updateLoop']);
  assert.equal(anchors.gameHooks.has('__omGame.runSelfTests'), true);
  assert.equal(anchors.cssCustomProperties.size, 4);

  // Accidental wipe triggers structured non-blocking warnings across all affected dimensions
  const wipedResult = analyzeChangePreservation({
    studio: 'game',
    beforeFiles: refactoredAfter,
    afterFiles: [
      { path: 'index.html', content: '<!doctype html><html><body><section id="hero">Only Hero</section></body></html>' },
      { path: 'tokens.css', content: ':root { --bg: #000; }' },
      { path: 'game.js', content: 'export function initScene() {}' },
    ],
  });
  const codes = new Set(wipedResult.warnings.map(w => w.code));
  assert.equal(codes.has('HTML_LANDMARKS_REDUCED'), true);
  assert.equal(codes.has('HTML_IDS_DROPPED'), true);
  assert.equal(codes.has('JS_FUNCTIONS_DROPPED'), true);
  assert.equal(codes.has('GAME_HOOKS_DROPPED'), true);
  assert.equal(codes.has('CSS_TOKENS_DROPPED'), true);
  for (const w of wipedResult.warnings) {
    assert.equal(w.severity, 'warning');
  }

  // replaceAll: true bypasses completely
  const bypassed = analyzeChangePreservation({
    studio: 'game',
    beforeFiles: refactoredAfter,
    afterFiles: [{ path: 'index.html', content: '<!doctype html><html><body>Fresh</body></html>' }],
    replaceAll: true,
  });
  assert.equal(bypassed.skipped, true);
  assert.equal(bypassed.warnings.length, 0);
});

test('Game Studio opendesign_file_write emits non-blocking preservationWarnings on follow-up wipes, skips starter creation, avoids cross-file false positives, and honors replaceAll=true', async t => {
  const { phase1 } = await createKernelFixture(t);

  const created: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'game',
    prompt: 'Space shooter preservation guard test',
    orientation: 'landscape',
  });
  const gameId = created.game.id as string;

  // 1. Initial write replacing untouched starter scaffold must NOT emit preservation warnings
  const initialWrite: any = await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId: gameId,
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <style>:root { --bg: #0b1020; --fg: #eef2ff; --accent: #38bdf8; --danger: #f43f5e; }</style>
</head>
<body>
  <header id="hud"><span id="score">0</span></header>
  <main id="stage"><canvas id="game"></canvas></main>
  <section id="overlay"><button id="start-btn">Play</button></section>
  <footer id="controls">Arrows</footer>
  <script type="module" src="./client.js"></script>
</body>
</html>`,
      },
      {
        path: 'client.js',
        content: `
export function initGame() {}
export function updateEnemies() {}
export function fireLaser() {}
export function renderHud() {}
window.__omGame = {
  runSelfTests() { return [{ pass: true }]; },
  getState() { return { phase: 'playing', score: 0 }; },
};
`,
      },
    ],
  });
  assert.equal(initialWrite.preservationWarnings, undefined, 'Initial starter-to-game write must skip preservation warnings');

  // 2. Cross-file refactor (moving inline <style> -> style.css and splitting client.js -> combat.js) has ZERO warnings
  const refactorWrite: any = await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId: gameId,
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <link rel="stylesheet" href="./style.css" />
</head>
<body>
  <header id="hud"><span id="score">0</span></header>
  <main id="stage"><canvas id="game"></canvas></main>
  <section id="overlay"><button id="start-btn">Play</button></section>
  <footer id="controls">Arrows</footer>
  <script type="module" src="./client.js"></script>
</body>
</html>`,
      },
      {
        path: 'style.css',
        content: ':root { --bg: #0b1020; --fg: #eef2ff; --accent: #38bdf8; --danger: #f43f5e; }',
      },
      {
        path: 'client.js',
        content: `
import { updateEnemies, fireLaser } from './combat.js';
export function initGame() { updateEnemies(); fireLaser(); }
export function renderHud() {}
window.__omGame = {
  runSelfTests() { return [{ pass: true }]; },
  getState() { return { phase: 'playing', score: 0 }; },
};
`,
      },
      {
        path: 'combat.js',
        content: `
export function updateEnemies() {}
export function fireLaser() {}
`,
      },
    ],
  });
  assert.equal(refactorWrite.preservationWarnings, undefined, 'Cross-file extraction must not produce false positives');

  // 3. Follow-up accidental wipe emits non-blocking preservationWarnings while still persisting the write
  const wipedWrite: any = await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId: gameId,
    files: [
      {
        path: 'client.js',
        content: 'export function initGame() { /* accidentally wiped renderHud & __omGame */ }\n',
      },
      {
        path: 'combat.js',
        content: '// accidentally cleared\n',
      },
    ],
  });
  assert.equal(wipedWrite.studio, 'game');
  assert.ok(Array.isArray(wipedWrite.preservationWarnings), 'Accidental function/hook wipe must emit preservationWarnings');
  const gameCodes = new Set(wipedWrite.preservationWarnings.map((w: any) => w.code));
  assert.equal(gameCodes.has('JS_FUNCTIONS_DROPPED'), true);
  assert.equal(gameCodes.has('GAME_HOOKS_DROPPED'), true);
  // Confirm non-blocking: file content really was written
  const readBack: any = await phase1.callKernel('opendesign_file_read', {
    studio: 'game',
    projectId: gameId,
    path: 'client.js',
  });
  assert.match(readBack.content, /accidentally wiped/);

  // 4. Explicit replaceAll: true bypasses preservationWarnings cleanly
  const replacedWrite: any = await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'game',
    projectId: gameId,
    replaceAll: true,
    files: [
      {
        path: 'index.html',
        content: '<!doctype html><html><body><canvas id="fresh"></canvas></body></html>',
      },
    ],
  });
  assert.equal(replacedWrite.preservationWarnings, undefined, 'replaceAll=true must bypass preservation warnings');
});

test('Design Studio opendesign_file_write emits non-blocking preservationWarnings on follow-up wipes, skips blank starter, avoids cross-file false positives, and does not expose replaceAll', async t => {
  const { phase1 } = await createKernelFixture(t);

  const created: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'design',
    scenario: 'prototype',
    title: 'Landing Preservation Test',
    requestId: 'req-design-create-1',
  });
  const projectId = created.project.id as string;
  let revision = created.project.revision as string;

  // 1. Initial write on blank starter skips preservation guard
  const firstWrite: any = await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'design',
    projectId,
    requestId: 'req-design-write-1',
    expectedRevision: revision,
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <style>:root { --bg: #fff; --ink: #111; --brand: #2563eb; --muted: #64748b; }</style>
</head>
<body>
  <header id="nav">Brand</header>
  <main id="content">
    <section id="hero">Hero</section>
    <section id="features">Features</section>
    <section id="pricing">Pricing</section>
    <section id="faq">FAQ</section>
  </main>
  <footer id="footer">Footer</footer>
  <script>
    function togglePlan() {}
    function openModal() {}
    function submitLead() {}
  </script>
</body>
</html>`,
      },
    ],
  });
  assert.equal(firstWrite.preservationWarnings, undefined, 'Initial write replacing blank starter must skip preservation warnings');
  revision = firstWrite.project.revision;

  // 2. Cross-file refactor (extract CSS -> styles.css, JS -> app.js) has ZERO false positives
  const refactorWrite: any = await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'design',
    projectId,
    requestId: 'req-design-write-2',
    expectedRevision: revision,
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <header id="nav">Brand</header>
  <main id="content">
    <section id="hero">Hero</section>
    <section id="features">Features</section>
    <section id="pricing">Pricing</section>
    <section id="faq">FAQ</section>
  </main>
  <footer id="footer">Footer</footer>
  <script src="./app.js"></script>
</body>
</html>`,
      },
      {
        path: 'styles.css',
        content: ':root { --bg: #fff; --ink: #111; --brand: #2563eb; --muted: #64748b; }',
      },
      {
        path: 'app.js',
        content: 'export function togglePlan() {}\nexport function openModal() {}\nexport function submitLead() {}\n',
      },
    ],
  });
  assert.equal(refactorWrite.preservationWarnings, undefined, 'Cross-file CSS/JS extraction in Design Studio must not false-positive');
  revision = refactorWrite.project.revision;

  // 3. Follow-up accidental section + CSS + function wipe emits non-blocking preservationWarnings
  const wipedWrite: any = await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'design',
    projectId,
    requestId: 'req-design-write-3',
    expectedRevision: revision,
    files: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html lang="en">
<head><link rel="stylesheet" href="./styles.css" /></head>
<body><section id="hero">Trimmed Hero</section><script src="./app.js"></script></body>
</html>`,
      },
      {
        path: 'styles.css',
        content: ':root { --bg: #fff; }',
      },
      {
        path: 'app.js',
        content: 'export function togglePlan() {}\n',
      },
    ],
  });
  assert.equal(wipedWrite.studio, 'design');
  assert.ok(Array.isArray(wipedWrite.preservationWarnings), 'Accidental section/function/CSS wipe in Design must emit preservationWarnings');
  const designCodes = new Set(wipedWrite.preservationWarnings.map((w: any) => w.code));
  assert.equal(designCodes.has('HTML_LANDMARKS_REDUCED'), true);
  assert.equal(designCodes.has('HTML_IDS_DROPPED'), true);
  assert.equal(designCodes.has('JS_FUNCTIONS_DROPPED'), true);
  assert.equal(designCodes.has('CSS_TOKENS_DROPPED'), true);
  // Confirm non-blocking: new revision committed and files updated, and hints NEVER suggest replaceAll
  assert.notEqual(wipedWrite.project.revision, revision);
  for (const w of wipedWrite.preservationWarnings) {
    assert.doesNotMatch(w.hint, /replaceAll/i, 'Preservation warning hints must never suggest destructive replaceAll');
  }
  revision = wipedWrite.project.revision;

  // 4. Design Studio keeps replaceAll out of opendesign_file_write schema (Game-only full compiled-bundle rebuild)
  await assert.rejects(
    phase1.callKernel('opendesign_file_write', {
      action: 'write',
      studio: 'design',
      projectId,
      requestId: 'req-design-write-4',
      expectedRevision: revision,
      replaceAll: true,
      files: [{ path: 'index.html', content: '<!doctype html><html><body>x</body></html>' }],
    }),
    /replaceAll|unknown_field|Unexpected/i,
  );

  // 5. Deck slide truncation triggers HTML_SLIDES_REDUCED on duplicate/non-blank projects (non-blocking)
  const deckCreated: any = await phase1.callKernel('opendesign_project_write', {
    action: 'create',
    studio: 'design',
    scenario: 'deck',
    title: 'Deck Slide Guard Test',
    requestId: 'req-deck-create-1',
  });
  const deckId = deckCreated.project.id as string;
  const deckRev = deckCreated.project.revision as string;

  // Initial write on blank deck skips warnings
  const deckV2: any = await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'design',
    projectId: deckId,
    requestId: 'req-deck-write-1',
    expectedRevision: deckRev,
    files: [{
      path: 'index.html',
      content: `<!doctype html><html><body><main id="deck">
        <section class="slide active" data-screen-label="Cover">1</section>
        <section class="slide" data-screen-label="Problem">2</section>
        <section class="slide" data-screen-label="Solution">3</section>
        <section class="slide" data-screen-label="Roadmap">4</section>
      </main></body></html>`,
    }],
  });
  assert.equal(deckV2.preservationWarnings, undefined);

  // Duplicate deck (source === 'duplicate'): even first edit runs preservation guard on slide truncation
  const dupDeck: any = await phase1.callKernel('opendesign_project_write', {
    action: 'duplicate',
    studio: 'design',
    projectId: deckId,
    requestId: 'req-deck-dup-1',
  });
  const dupWrite: any = await phase1.callKernel('opendesign_file_write', {
    action: 'write',
    studio: 'design',
    projectId: dupDeck.project.id,
    requestId: 'req-deck-dup-write-1',
    expectedRevision: dupDeck.project.revision,
    files: [{
      path: 'index.html',
      content: '<!doctype html><html><body><main id="deck"><section class="slide active" data-screen-label="Cover">1</section></main></body></html>',
    }],
  });
  assert.ok(Array.isArray(dupWrite.preservationWarnings));
  const slideWarn = dupWrite.preservationWarnings.find((w: any) => w.code === 'HTML_SLIDES_REDUCED');
  assert.ok(slideWarn);
  assert.doesNotMatch(slideWarn.hint, /replaceAll/i);
});

test('local asset manifest scanner includes root characters/*.glb models and skips license/text files', () => {
  const manifest = scanGameAssetManifest({
    editableKind: 'source',
    files: [
      { path: 'index.html', bytes: 120 },
      { path: 'client.js', bytes: 240 },
      { path: 'characters/Knight.glb', bytes: 142000 },
      { path: 'characters/Mage.glb', bytes: 138000 },
      { path: 'characters/LICENSE-KayKit.txt', bytes: 1024 },
    ],
    textFiles: [
      {
        path: 'client.js',
        content: `
const KNIGHT = './characters/Knight.glb';
const MAGE = './characters/Mage.glb';
`,
      },
    ],
  });
  assert.equal(manifest.summary.total, 2);
  assert.deepEqual(manifest.summary.byKind, { image: 0, model3d: 2, audio: 0 });
  assert.deepEqual(manifest.summary.bySource, { local: 2, workspace: 0, catalog: 0 });
  const knight = manifest.assets.find(a => a.path === 'characters/Knight.glb');
  assert.ok(knight);
  assert.equal(knight.kind, 'model3d');
  assert.equal(knight.source, 'local');
  assert.equal(knight.format, 'glb');
  assert.deepEqual(knight.referencedIn, ['client.js']);
  assert.equal(manifest.assets.some(a => a.path?.includes('LICENSE')), false);
});

test('preservation warning hints and Game Studio workflow guidance never advise replaceAll=true on normal edits', async () => {
  const guardSource = await readFile(path.join(repoRoot, 'shared/change-preservation.ts'), 'utf8');
  const hintMatches = [...guardSource.matchAll(/hint:\s*'([^']+)'/g)].map(m => m[1]);
  assert.ok(hintMatches.length >= 6);
  for (const hint of hintMatches) {
    assert.doesNotMatch(hint, /replaceAll/i, `Warning hint must not suggest replaceAll: ${hint}`);
  }
  const gameStartDoc = await readFile(path.join(repoRoot, 'skills/opendesign/references/game/start.md'), 'utf8');
  const writeBullet = gameStartDoc.split('\n').find(line => line.includes('preservationWarnings')) ?? '';
  assert.ok(writeBullet.length > 0);
  assert.doesNotMatch(writeBullet, /replaceAll/i, 'Game start.md must not advise replaceAll=true for preservationWarnings');
});

test('nested stylesheet relative asset paths resolve cleanly in assetManifest', () => {
  const manifest = scanGameAssetManifest({
    editableKind: 'source',
    files: [
      { path: 'index.html', bytes: 120 },
      { path: 'styles/main.css', bytes: 180 },
      { path: 'assets/bg.webp', bytes: 8192 },
    ],
    textFiles: [
      { path: 'index.html', content: '<link rel="stylesheet" href="./styles/main.css">' },
      { path: 'styles/main.css', content: 'body { background: url(../assets/bg.webp); }' },
    ],
  });
  const bg = manifest.assets.find(a => a.path === 'assets/bg.webp');
  assert.ok(bg);
  assert.deepEqual(bg.referencedIn, ['styles/main.css']);
});

test('remixState routes workspace asset URLs to source="workspace" and skips external/data URLs', () => {
  const wsAssetId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const wsVersionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const wsHeroId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const wsHeroVer = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  const manifest = scanGameAssetManifest({
    editableKind: 'source',
    files: [
      { path: 'index.html', bytes: 200 },
      { path: 'remix-assets/local-bg.png', bytes: 2048 },
    ],
    textFiles: [
      {
        path: 'index.html',
        content: `<script>const bg = '/motion-api/assets/${wsAssetId}/versions/${wsVersionId}/media';</script>`,
      },
    ],
    remixState: {
      skinId: 'custom',
      params: {},
      hero: `/motion-api/assets/${wsHeroId}/versions/${wsHeroVer}/file`,
      heroAsset: 'hero',
      assets: {
        backdrop: { src: `/motion-api/assets/${wsAssetId}/versions/${wsVersionId}/media`, fit: 'cover' },
        externalCdn: { src: 'https://cdn.example.invalid/banner.png' },
        protocolRel: { src: '//cdn.example.invalid/icon.png' },
        inlineData: { src: 'data:image/png;base64,AAAA' },
        localFile: { src: 'remix-assets/local-bg.png' },
      },
    },
    workspaceAssetMeta: new Map([
      [`${wsHeroId}:${wsHeroVer}`, { modality: 'image', filename: 'media.png', mimeType: 'image/png', bytes: 4096 }],
    ]),
  });

  // No mangled fake local paths for workspace/external/protocol-relative/data URLs
  assert.equal(manifest.assets.some(a => a.source === 'local' && /(?:motion-api|https?:|cdn\.example)/i.test(a.path ?? a.id)), false);
  assert.equal(manifest.summary.bySource.local, 1);
  assert.equal(manifest.summary.bySource.workspace, 2);

  // Merged workspace entry referenced by BOTH remixState and index.html
  const backdrop = manifest.assets.find(a => a.assetId === wsAssetId);
  assert.ok(backdrop);
  assert.equal(backdrop.source, 'workspace');
  assert.equal(backdrop.remixSlot, 'backdrop');
  assert.deepEqual(backdrop.referencedIn, ['game.json#remixState', 'index.html']);

  // Workspace hero only in remixState
  const hero = manifest.assets.find(a => a.assetId === wsHeroId);
  assert.ok(hero);
  assert.equal(hero.source, 'workspace');
  assert.equal(hero.remixSlot, 'hero');
  assert.equal(hero.format, 'png');
  assert.equal(hero.sizeBytes, 4096);
  assert.deepEqual(hero.referencedIn, ['game.json#remixState']);
});

test('JS preservation lexer handles regex literals (quotes, slashes, char classes, escaped braces) and template interpolations without swallowing functions', () => {
  const jsWithRegexes = `
export function escapeHtml(s) {
  return String(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/[/'"{}]/g, "");
}

export function stripProtocol(url) {
  const ratio = 100 / 2 / 5;
  const label = \`val=\${escapeHtml(url.replace(/https?:\\/\\//i, ""))} ratio=\${ratio}\`;
  const hasBrace = /\\{/.test(label);
  return hasBrace ? label : "";
}

export function updateWorld(dt) {
  return dt / 16;
}

export function renderHud() {
  return true;
}

window.__omGame = {
  sanitize(s) { return s.replace(/}/g, ''); },
  runSelfTests() { return [{ pass: true }]; },
  getState() { return { ok: true }; },
};
`;

  const anchors = extractProjectSemanticAnchors([{ path: 'client.js', content: jsWithRegexes }]);
  assert.deepEqual(
    [...anchors.jsFunctions].sort(),
    ['escapeHtml', 'renderHud', 'stripProtocol', 'updateWorld'],
    'Functions declared after regex literals containing quotes, //, or escaped braces must all be extracted',
  );
  assert.equal(anchors.gameHooks.has('__omGame'), true);
  assert.equal(anchors.gameHooks.has('__omGame.sanitize'), true);
  assert.equal(anchors.gameHooks.has('__omGame.runSelfTests'), true);
  assert.equal(anchors.gameHooks.has('__omGame.getState'), true);

  // Editing only escapeHtml without touching downstream functions produces 0 false warnings
  const minorEdit = analyzeChangePreservation({
    studio: 'game',
    beforeFiles: [{ path: 'client.js', content: jsWithRegexes }],
    afterFiles: [{ path: 'client.js', content: jsWithRegexes.replace('return dt / 16;', 'return dt / 30;') }],
  });
  assert.equal(minorEdit.warnings.length, 0);

  // Accidentally dropping downstream functions after escapeHtml IS caught
  const wipedDownstream = analyzeChangePreservation({
    studio: 'game',
    beforeFiles: [{ path: 'client.js', content: jsWithRegexes }],
    afterFiles: [{
      path: 'client.js',
      content: `export function escapeHtml(s) { return String(s).replace(/"/g, "&quot;"); }\n`,
    }],
  });
  const codes = new Set(wipedDownstream.warnings.map(w => w.code));
  assert.equal(codes.has('JS_FUNCTIONS_DROPPED'), true);
  assert.equal(codes.has('GAME_HOOKS_DROPPED'), true);
});

test('HTML preservation parser requires real attribute boundaries and ignores data-id / data-class / data-type', () => {
  const beforeHtml = `<!doctype html>
<html>
<body>
  <section id="hero" data-id="row-0" data-class="slide">
    <div data-id="row-1" data-class="slide">Item 1</div>
    <div data-id="row-2" x-id="row-3">Item 2</div>
    <div data-id="row-4" id="cta">CTA</div>
  </section>
  <script data-type="application/json">
    function keepScript() { return 1; }
  </script>
</body>
</html>`;

  const anchors = extractProjectSemanticAnchors([{ path: 'index.html', content: beforeHtml }]);
  assert.deepEqual([...anchors.htmlIds].sort(), ['cta', 'hero']);
  assert.equal(anchors.slideCount, 0, 'data-class="slide" must not be counted as a slide');
  assert.equal(anchors.jsFunctions.has('keepScript'), true, 'data-type="application/json" must not skip JS script extraction');

  // Removing only data-id / x-id attributes must not emit HTML_IDS_DROPPED
  const afterHtml = `<!doctype html>
<html>
<body>
  <section id="hero">
    <div>Item 1</div>
    <div>Item 2</div>
    <div id="cta">CTA</div>
  </section>
  <script>
    function keepScript() { return 1; }
  </script>
</body>
</html>`;

  const analysis = analyzeChangePreservation({
    studio: 'design',
    beforeFiles: [{ path: 'index.html', content: beforeHtml }],
    afterFiles: [{ path: 'index.html', content: afterHtml }],
  });
  assert.equal(analysis.warnings.length, 0, 'Dropping data-id attributes must not trigger false HTML_IDS_DROPPED warnings');
});

test('workspace asset manifest skips unmatched workspace video refs without misclassifying adjacent images or posters', () => {
  const videoTagId = '11111111-0001-4111-8111-111111111111';
  const videoSourceId = '11111111-0002-4111-8111-111111111111';
  const videoCreateId = '11111111-0003-4111-8111-111111111111';
  const videoMp4Id = '11111111-0004-4111-8111-111111111111';
  const videoWebmId = '11111111-0005-4111-8111-111111111111';
  const videoMovId = '11111111-0006-4111-8111-111111111111';
  const posterImgId = '22222222-0001-4222-8222-222222222222';
  const adjacentImgId = '22222222-0002-4222-8222-222222222222';
  const postVideoImgId = '22222222-0003-4222-8222-222222222222';
  const ver = '99999999-9999-4999-8999-999999999999';

  const manifest = scanGameAssetManifest({
    editableKind: 'source',
    files: [
      { path: 'index.html', bytes: 800 },
      { path: 'client.js', bytes: 900 },
    ],
    textFiles: [
      {
        path: 'index.html',
        content: `<!doctype html>
<html>
<body>
  <img src="/motion-api/assets/${adjacentImgId}/versions/${ver}/media" />
  <video src="/motion-api/assets/${videoTagId}/versions/${ver}/media" poster="/motion-api/assets/${posterImgId}/versions/${ver}/media" autoplay muted></video>
  <video controls>
    <source src="/motion-api/assets/${videoSourceId}/versions/${ver}/media" type="video/mp4" />
  </video>
</body>
</html>`,
      },
      {
        path: 'client.js',
        content: `
const vid = document.createElement('video');
vid.src = '/motion-api/assets/${videoCreateId}/versions/${ver}/media';
const img = new Image();
img.src = '/motion-api/assets/${postVideoImgId}/versions/${ver}/media';
const trailerMp4 = '/motion-api/assets/${videoMp4Id}/versions/${ver}/media'; // trailer.mp4
const introWebm = '/motion-api/assets/${videoWebmId}/versions/${ver}/media?name=intro.webm';
const clipMov = '/motion-api/assets/${videoMovId}/versions/${ver}/media'; // cutscene.mov
`,
      },
    ],
  });

  const ids = manifest.assets.map(a => a.assetId).sort();
  assert.deepEqual(
    ids,
    [posterImgId, adjacentImgId, postVideoImgId].sort(),
    'All unmatched workspace video refs must be skipped while preserving adjacent images and video posters',
  );
  assert.equal(manifest.assets.every(a => a.kind === 'image' && a.source === 'workspace'), true);
});

test('collectGameAssetManifestFromDir reads remote/Shelf text files via readTextFile without touching disk', async () => {
  const workspaceAssetId = '99999999-1111-4111-8111-111111111111';
  const workspaceVerId = '88888888-2222-4222-8222-222222222222';
  const remoteFiles = new Map<string, string>([
    ['index.html', `<img src="assets/hero.png"><img src="/motion-api/assets/${workspaceAssetId}/versions/${workspaceVerId}/media">`],
  ]);
  const manifest = await collectGameAssetManifestFromDir({
    dir: path.join(os.tmpdir(), 'nonexistent-shelf-game-dir'),
    allFiles: [
      { path: 'index.html', bytes: remoteFiles.get('index.html')!.length },
      { path: 'assets/hero.png', bytes: 2048 },
    ],
    editableKind: 'source',
    readTextFile: async rel => remoteFiles.get(rel) ?? null,
  });
  assert.equal(manifest.summary.total, 2);
  assert.equal(manifest.summary.bySource.local, 1);
  assert.equal(manifest.summary.bySource.workspace, 1);
  assert.ok(manifest.assets.some(a => a.source === 'local' && a.path === 'assets/hero.png' && a.referencedIn.includes('index.html')));
  assert.ok(manifest.assets.some(a => a.source === 'workspace' && a.assetId === workspaceAssetId && a.versionId === workspaceVerId));
});

test('Shelf-backed GameProjects detail() reads Shelf remix-state.json and validate() builds assetSummary from Shelf files (including compiled-bundle)', async t => {
  const { dir } = await createKernelFixture(t);
  const workspaceAssetId = '11111111-aaaa-4111-8111-111111111111';
  const workspaceVerId = '22222222-bbbb-4222-8222-222222222222';
  const projects = new Map<string, { revision: string; files: Map<string, Buffer> }>();
  let nextProject = 0;
  const shelfClient = {
    async createProject() {
      const projectId = `shelf-manifest-${++nextProject}`;
      projects.set(projectId, { revision: '1', files: new Map() });
      return { projectId, revision: '1' };
    },
    async list({ projectId }: { projectId: string }) {
      const entry = projects.get(projectId)!;
      return {
        revision: entry.revision,
        entries: [...entry.files.entries()].map(([filePath, body]) => ({
          kind: 'file' as const,
          path: filePath,
          size: body.length,
          etag: `"${entry.revision}:${filePath}"`,
        })),
      };
    },
    async read({ projectId, path: filePath }: { projectId: string; path: string }) {
      const entry = projects.get(projectId)!;
      const body = entry.files.get(filePath);
      if (!body) throw Object.assign(new Error('not found'), { code: 'not_found' });
      return { status: 'ok' as const, body, revision: entry.revision, etag: `"${entry.revision}:${filePath}"` };
    },
  } as unknown as ShelfClient;

  setGameShelfForTesting(shelfClient);
  t.after(() => setGameShelfForTesting(undefined));

  const games = gameProjectsFor(dir);
  const createdSource = await games.create({ prompt: 'Shelf manifest source game', genre: 'racing', style: 'pixel', setting: 'space', multiplayer: false, requestId: 'og-manifest:source' });
  const sourceShelfId = createdSource.game.shelfProjectId!;
  assert.ok(sourceShelfId, 'expected Shelf project binding for source game');
  assert.deepEqual(await readdir(path.join(games.root, createdSource.game.id)), ['game.json']);

  projects.set(sourceShelfId, {
    revision: '7',
    files: new Map<string, Buffer>([
      ['index.html', Buffer.from(`<!doctype html><html><body><img src="assets/hero.png"><img src="/motion-api/assets/${workspaceAssetId}/versions/${workspaceVerId}/media"></body></html>`)],
      ['assets/hero.png', TINY_PNG],
      ['remix-assets/theme-bg-shelf.webp', TINY_PNG],
      ['remix-state.json', Buffer.from(JSON.stringify({
        assets: { 'theme-bg': { src: 'remix-assets/theme-bg-shelf.webp' } },
      }))],
    ]),
  });

  const detail = await games.detail(createdSource.game.id, { includeAssetManifest: true });
  assert.ok(detail.assetManifest, 'expected assetManifest on Shelf game detail');
  assert.equal(detail.assetManifest.summary.bySource.local, 2, 'should include both assets/hero.png and remix-assets/theme-bg-shelf.webp from Shelf remix-state.json');
  assert.equal(detail.assetManifest.summary.bySource.workspace, 1);
  assert.ok(detail.assetManifest.assets.some(a => a.source === 'local' && a.path === 'remix-assets/theme-bg-shelf.webp' && a.remixSlot === 'theme-bg'));
  assert.ok(detail.assetManifest.assets.some(a => a.source === 'local' && a.path === 'assets/hero.png'));
  assert.ok(detail.assetManifest.assets.some(a => a.source === 'workspace' && a.assetId === workspaceAssetId && a.versionId === workspaceVerId));

  const validatedSource = await games.validate(createdSource.game.id);
  assert.equal(validatedSource.assetSummary.bySource.local, 2);
  assert.equal(validatedSource.assetSummary.bySource.workspace, 1);
  assert.equal(validatedSource.assetSummary.skippedReason, undefined);

  // Resetting a Shelf remix writes null to remix-state.json and drops remix-assets/. Stored metadata that still holds
  // the old selection must not bring it back: validate() agrees with detail(), which reads null as no selection.
  const sourceGameJson = path.join(games.root, createdSource.game.id, 'game.json');
  const storedSource = JSON.parse(await readFile(sourceGameJson, 'utf8'));
  await writeFile(sourceGameJson, JSON.stringify({
    ...storedSource,
    remixState: { assets: { 'theme-bg': { src: 'remix-assets/theme-bg-shelf.webp' } } },
  }));
  const sourceProject = projects.get(sourceShelfId)!;
  sourceProject.revision = '8';
  sourceProject.files.delete('remix-assets/theme-bg-shelf.webp');
  sourceProject.files.set('remix-state.json', Buffer.from('null'));

  const clearedDetail = await games.detail(createdSource.game.id, { includeAssetManifest: true });
  assert.equal(clearedDetail.assetManifest!.summary.bySource.local, 1);
  assert.ok(!clearedDetail.assetManifest!.assets.some(a => a.remixSlot === 'theme-bg'));
  const validatedCleared = await games.validate(createdSource.game.id);
  assert.equal(validatedCleared.assetSummary.bySource.local, 1, 'a cleared Shelf remix selection should not be restored from stored metadata');

  const createdCompiled = await games.create({ prompt: 'Shelf compiled bundle game', genre: 'racing', style: 'pixel', setting: 'space', multiplayer: false, requestId: 'og-manifest:compiled' });
  const compiledShelfId = createdCompiled.game.shelfProjectId!;
  projects.set(compiledShelfId, {
    revision: '3',
    files: new Map<string, Buffer>([
      ['index.html', Buffer.from('<!doctype html><html><body><script src="src/system.bundle.js"></script><script src="application.js"></script></body></html>')],
      ['application.js', Buffer.from('export class Application {}')],
      ['src/system.bundle.js', Buffer.from('window.System = {};')],
      ['cocos-js/cc.js', Buffer.from('export const cc = {};')],
      ['assets/main/index.js', Buffer.from('System.register([], () => ({}));')],
    ]),
  });

  const validatedCompiled = await games.validate(createdCompiled.game.id);
  assert.equal(validatedCompiled.assetSummary.skippedReason, 'compiled-bundle');
  assert.equal(validatedCompiled.assetSummary.total, 0);
});

test('distribution ships gateway/publish-asset-refs.ts and shared/change-preservation.ts automatically via directory walk', async () => {
  // shared/ and gateway/ are walked as whole runtime source directories (also staged by desktop).
  assert.ok(runtimeSourceDirectories.includes('shared') && runtimeSourceDirectories.includes('gateway'));
  if (existsSync(path.join(repoRoot, 'studio/build'))) {
    const expected = ['gateway/publish-asset-refs.ts', 'shared/change-preservation.ts'];
    for (const profile of ['phase1', 'legacy', 'opendesign']) {
      assert.deepEqual(
        await distributionFiles(profile, file => expected.includes(file)),
        expected,
      );
    }
  }
});
