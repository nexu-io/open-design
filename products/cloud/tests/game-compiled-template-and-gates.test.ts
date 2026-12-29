import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { browserExecutable } from '../browser.ts';
import {
  GAME_3D_READY_TIMEOUT_MS,
  GAME_DEFAULT_READY_TIMEOUT_MS,
  GAME_FILES_FOLD_THRESHOLD,
  GAME_RECORDING_READY_TIMEOUT_MS,
  GameProjects,
  detectGameEditableKind,
  dispatchGameTool,
  foldGameFileInventory,
  gameHttp,
  gameProjectsFor,
  gameReadinessTimeouts,
  remixCopyEditSteps,
  startGameBrowserPage,
  validateGameScript,
} from '../game-projects.ts';
import { buildPublishBundle } from '../gateway/web-publish-bundle.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import type { AssetAgentRpc } from '../gateway/asset-agent-rpc.ts';
import { pluginRoot } from '../hyperframes.ts';
import { Phase1Service } from '../phase1.ts';
import {
  PLAYTEST_VALID_ACTION_EXAMPLE,
  gameTools,
  normalizePlaytestActions,
  normalizePlaytestScripts,
  sanitizePlaytestLabel,
} from '../shared/game-tools.ts';
import { normalizeToolInput, validateInput } from '../shared/phase1-tools.ts';
import { ToolInputError } from '../shared/tool-input-error.ts';
import { toolFailureFields } from '../tracking/tool-fields.ts';
import { WorkspaceStore } from '../workspace.ts';

async function withWorkspace(fn: (workspace: string, service: GameProjects) => Promise<void>) {
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-pr1-gates-'));
  try {
    const templatesDir = path.join(workspace, 'templates');
    await mkdir(templatesDir, { recursive: true });
    const service = new GameProjects(workspace, templatesDir);
    await fn(workspace, service);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

async function seedCompiledCocosTemplate(
  templatesDir: string,
  id: string,
  options: { extraMainFiles?: number; includeTracker?: boolean; coverFile?: string } = {},
) {
  const tplDir = path.join(templatesDir, id);
  await mkdir(path.join(tplDir, 'cocos-js'), { recursive: true });
  await mkdir(path.join(tplDir, 'src', 'chunks'), { recursive: true });
  await mkdir(path.join(tplDir, 'assets', 'main', 'native'), { recursive: true });
  await mkdir(path.join(tplDir, 'assets', 'internal'), { recursive: true });
  const coverFile = options.coverFile ?? 'cover.webp';
  if (coverFile.includes('/')) {
    await mkdir(path.join(tplDir, path.dirname(coverFile)), { recursive: true });
  }
  await writeFile(path.join(tplDir, coverFile), Buffer.from('RIFF....WEBP'));
  await writeFile(path.join(tplDir, 'game.json'), JSON.stringify({
    id,
    title: 'Compiled Cocos Hit',
    description: 'Compiled Cocos Creator portrait game.',
    genre: 'casual',
    style: '3d',
    setting: 'modern',
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'portrait',
    status: 'published',
    cover: coverFile,
    controls: 'Tap and drag.',
    plays: 0,
    likes: 0,
    dislikes: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  }, null, 2));
  await writeFile(
    path.join(tplDir, 'index.html'),
    '<!doctype html><html><body><canvas id="GameCanvas"></canvas><script src="src/system.bundle.js"></script></body></html>',
  );
  await writeFile(path.join(tplDir, 'application.js'), 'export function createApplication() { return {}; }');
  await writeFile(
    path.join(tplDir, 'cocos-js', 'cc.js'),
    '/* Cocos engine */\nconsole.warn("See https://docs.cocos.com/creator/manual/");\nexport const cc = {};',
  );
  await writeFile(path.join(tplDir, 'src', 'system.bundle.js'), 'window.System = {};');
  await writeFile(path.join(tplDir, 'src', 'settings.json'), '{"engine":"cocos"}');
  await writeFile(path.join(tplDir, 'src', 'chunks', 'bundle.js'), 'System.register("chunks:///_virtual/app.js", [], () => ({}));');
  await writeFile(
    path.join(tplDir, 'assets', 'main', 'index.part0.js'),
    options.includeTracker
      ? 'System.register([], () => ({ execute() { fetch("https://api.youlesp.com/track?v=1"); fetch("https://stat.youletd.com/log"); } }));'
      : 'System.register([], () => ({ execute() { console.log("ok"); } }));',
  );
  await writeFile(path.join(tplDir, 'assets', 'internal', 'config.json'), '{}');

  const extra = options.extraMainFiles ?? 0;
  for (let i = 0; i < extra; i++) {
    await writeFile(path.join(tplDir, 'assets', 'main', 'native', `chunk-${String(i).padStart(3, '0')}.bin`), 'x'.repeat(256));
  }
}

test('P0-1: detects compiled-bundle vs source editableKind across signatures, remix, handoff, and cleanScaffold', async () => {
  assert.equal(detectGameEditableKind([{ path: 'index.html' }, { path: 'src/main.js' }, { path: 'vendor/three.module.min.js' }]), 'source');
  assert.equal(detectGameEditableKind([{ path: 'index.html' }, { path: 'cocos-js/cc.js' }]), 'compiled-bundle');
  assert.equal(detectGameEditableKind([{ path: 'index.html' }, { path: 'cocos2d-js-min.a1b2c.js' }]), 'compiled-bundle');
  assert.equal(detectGameEditableKind([{ path: 'index.html' }, { path: 'assets/main/index.part0.js' }]), 'compiled-bundle');
  assert.equal(detectGameEditableKind([{ path: 'index.html' }, { path: 'application.js' }, { path: 'src/system.bundle.js' }]), 'compiled-bundle');
  assert.equal(
    detectGameEditableKind(
      [{ path: 'index.html' }],
      { indexHtml: '<canvas id="GameCanvas"></canvas><script src="cocos-js/cc.js"></script>' },
    ),
    'compiled-bundle',
  );

  await withWorkspace(async (_workspace, service) => {
    await seedCompiledCocosTemplate(service.templates, 'cocos-hit');
    const tplCard = await service.get('cocos-hit');
    assert.equal(tplCard.editableKind, 'compiled-bundle');

    const tplDetail = await service.detail('cocos-hit');
    assert.equal(tplDetail.editableKind, 'compiled-bundle');

    // Standard remix keeps Fast Path zero-rebuild intact AND directs custom edits to use replaceAll:true
    const remixed = await service.remix('cocos-hit');
    assert.equal(remixed.game.editableKind, 'compiled-bundle');
    assert.match(remixed.agentInstruction, /deliver immediately with zero rebuild/);
    assert.match(remixed.agentInstruction, /replaceAll[:=]true/);
    assert.match(remixCopyEditSteps(remixed.game.id, 'compiled-bundle'), /replaceAll[:=]true/);
    assert.doesNotMatch(remixCopyEditSteps(remixed.game.id, 'source'), /replaceAll[:=]true/);

    const handoff = await service.handoff(remixed.game.id);
    assert.match(handoff.agentInstruction, /deliver immediately with zero rebuild/);
    assert.match(handoff.agentInstruction, /replaceAll[:=]true/);

    // cleanScaffold remix skips copying compiled bundle files and starts as clean source
    const cleanRemix = await service.remix('cocos-hit', { cleanScaffold: true });
    assert.equal(cleanRemix.game.editableKind, 'source');
    const cleanDetail = await service.detail(cleanRemix.game.id);
    assert.equal(cleanDetail.editableKind, 'source');
    assert.ok(cleanDetail.files.every(f => !f.path.includes('cocos-js') && !f.path.includes('application.js')));
    assert.ok(cleanDetail.files.some(f => f.path === 'cover.webp'), 'cleanScaffold should preserve matching template cover');
  });
});

test('P0-1: openmotion_game_write_files supports replaceAll and deletePaths safely with protected metadata/cover guards and rollback', async () => {
  await withWorkspace(async (workspace, service) => {
    await seedCompiledCocosTemplate(service.templates, 'cocos-clean', { extraMainFiles: 12, coverFile: 'assets/cover.webp' });
    const remixed = await service.remix('cocos-clean');
    const id = remixed.game.id;
    const gameDir = path.join(workspace, 'games', id);

    // Seed protected trailer/ and publish/ records that must survive replaceAll
    await mkdir(path.join(gameDir, 'trailer'), { recursive: true });
    await writeFile(path.join(gameDir, 'trailer', 'job.json'), '{"status":"ready"}');
    await mkdir(path.join(gameDir, 'publish'), { recursive: true });
    await writeFile(path.join(gameDir, 'publish', 'wechat.json'), '{"appid":"wx1234567890abcdef"}');

    // Traversal and protected paths in deletePaths must be rejected
    await assert.rejects(
      service.write(id, [], { deletePaths: ['../outside.txt'] }),
      /Unsafe game file path/,
    );
    await assert.rejects(
      service.write(id, [], { deletePaths: ['game.json'] }),
      /Cannot delete protected game path/,
    );
    await assert.rejects(
      service.write(id, [], { deletePaths: ['trailer/job.json'] }),
      /Cannot delete protected game path/,
    );
    await assert.rejects(
      service.write(id, [], { deletePaths: ['publish/wechat.json'] }),
      /Cannot delete protected game path/,
    );
    await assert.rejects(
      service.write(id, [], { deletePaths: ['assets/cover.webp'] }),
      /Cannot delete protected cover image/,
    );
    await assert.rejects(
      service.write(id, [], { deletePaths: ['assets'] }),
      /Cannot delete directory containing protected cover image/,
    );
    await assert.rejects(
      service.write(id, [], { replaceAll: true }),
      /replaceAll requires at least 1 file/,
    );

    // Failure-after-staging rollback: inject failures during the final metadata commit (save())
    // after overwrites, new files/directories, and removals have been staged and moved on disk.
    const originalIndexHtml = await readFile(path.join(gameDir, 'index.html'), 'utf8');
    const originalApplicationJs = await readFile(path.join(gameDir, 'application.js'), 'utf8');
    const originalInternalConfig = await readFile(path.join(gameDir, 'assets', 'internal', 'config.json'), 'utf8');
    const originalCocosCc = await readFile(path.join(gameDir, 'cocos-js', 'cc.js'), 'utf8');
    const originalSrcBundle = await readFile(path.join(gameDir, 'src', 'chunks', 'bundle.js'), 'utf8');
    const originalMainPart0 = await readFile(path.join(gameDir, 'assets', 'main', 'index.part0.js'), 'utf8');
    const originalChunk0 = await readFile(path.join(gameDir, 'assets', 'main', 'native', 'chunk-000.bin'), 'utf8');
    const originalGameJson = await readFile(path.join(gameDir, 'game.json'), 'utf8');

    const rawService = service as unknown as { save: (gameId: string, game: unknown) => Promise<void> };
    const originalSave = rawService.save;
    try {
      // 1) deletePaths + in-place overwrite (previous=true) + new nested file/dir rollback
      let deletePathSaveCalls = 0;
      rawService.save = async () => {
        deletePathSaveCalls++;
        assert.equal(await readFile(path.join(gameDir, 'index.html'), 'utf8'), '<!doctype html><p>overwritten-before-rollback</p>');
        await assert.rejects(access(path.join(gameDir, 'assets', 'internal')));
        await assert.rejects(access(path.join(gameDir, 'application.js')));
        assert.ok((await readdir(gameDir)).some(name => name.startsWith('.write-')), 'expected active .write-* staging dir before metadata commit');
        // Mutate game.json before throwing to verify rollback actively restores it from staging/metadata.
        await writeFile(path.join(gameDir, 'game.json'), '{"corrupted":true}');
        throw new Error('Simulated deletePaths metadata commit failure');
      };
      await assert.rejects(
        service.write(
          id,
          [
            { path: 'index.html', content: '<!doctype html><p>overwritten-before-rollback</p>' },
            { path: 'rollback-temp/new.js', content: 'export const transient = true;' },
          ],
          { deletePaths: ['assets/internal', 'application.js'] },
        ),
        /Simulated deletePaths metadata commit failure/,
      );
      assert.equal(deletePathSaveCalls, 1);
      assert.equal(await readFile(path.join(gameDir, 'index.html'), 'utf8'), originalIndexHtml);
      assert.equal(await readFile(path.join(gameDir, 'application.js'), 'utf8'), originalApplicationJs);
      assert.equal(await readFile(path.join(gameDir, 'assets', 'internal', 'config.json'), 'utf8'), originalInternalConfig);
      await assert.rejects(access(path.join(gameDir, 'rollback-temp')));
      assert.equal(await readFile(path.join(gameDir, 'game.json'), 'utf8'), originalGameJson);
      assert.deepEqual((await readdir(gameDir)).filter(name => name.startsWith('.write-')), []);

      // 2) replaceAll rollback: restores all removed compiled bundle files/dirs, removes recreated dirs/files, restores game.json, cleans .write-*
      let replaceAllSaveCalls = 0;
      rawService.save = async () => {
        replaceAllSaveCalls++;
        assert.equal(await readFile(path.join(gameDir, 'index.html'), 'utf8'), '<!doctype html><canvas id="replaced"></canvas>');
        assert.equal(await readFile(path.join(gameDir, 'src', 'main.js'), 'utf8'), 'console.log("replaced-before-rollback");');
        await assert.rejects(access(path.join(gameDir, 'cocos-js')));
        await assert.rejects(access(path.join(gameDir, 'application.js')));
        await assert.rejects(access(path.join(gameDir, 'assets', 'main')));
        assert.ok((await readdir(gameDir)).some(name => name.startsWith('.write-')), 'expected active .write-* staging dir before replaceAll metadata commit');
        await writeFile(path.join(gameDir, 'game.json'), '{"corrupted":"replaceAll"}');
        throw new Error('Simulated replaceAll metadata commit failure');
      };
      await assert.rejects(
        service.write(
          id,
          [
            { path: 'index.html', content: '<!doctype html><canvas id="replaced"></canvas>' },
            { path: 'src/main.js', content: 'console.log("replaced-before-rollback");' },
          ],
          { replaceAll: true },
        ),
        /Simulated replaceAll metadata commit failure/,
      );
      assert.equal(replaceAllSaveCalls, 1);
      assert.equal(await readFile(path.join(gameDir, 'index.html'), 'utf8'), originalIndexHtml);
      assert.equal(await readFile(path.join(gameDir, 'application.js'), 'utf8'), originalApplicationJs);
      assert.equal(await readFile(path.join(gameDir, 'cocos-js', 'cc.js'), 'utf8'), originalCocosCc);
      assert.equal(await readFile(path.join(gameDir, 'src', 'chunks', 'bundle.js'), 'utf8'), originalSrcBundle);
      assert.equal(await readFile(path.join(gameDir, 'assets', 'main', 'index.part0.js'), 'utf8'), originalMainPart0);
      assert.equal(await readFile(path.join(gameDir, 'assets', 'main', 'native', 'chunk-000.bin'), 'utf8'), originalChunk0);
      assert.equal(await readFile(path.join(gameDir, 'assets', 'internal', 'config.json'), 'utf8'), originalInternalConfig);
      await assert.rejects(access(path.join(gameDir, 'src', 'main.js')));
      assert.equal(await readFile(path.join(gameDir, 'game.json'), 'utf8'), originalGameJson);
      await access(path.join(gameDir, 'assets', 'cover.webp'));
      await access(path.join(gameDir, 'trailer', 'job.json'));
      await access(path.join(gameDir, 'publish', 'wechat.json'));
      assert.deepEqual((await readdir(gameDir)).filter(name => name.startsWith('.write-')), []);
    } finally {
      rawService.save = originalSave;
    }

    // deletePaths removes targeted files/dirs cleanly and ignores nonexistent paths idempotently
    await service.write(id, [{ path: 'extra.js', content: 'export const ok = 1;' }], {
      deletePaths: ['assets/internal', 'does-not-exist.js'],
    });
    await assert.rejects(access(path.join(gameDir, 'assets', 'internal')));

    // replaceAll wipes all stale compiled Cocos files while keeping game.json, assets/cover.webp, trailer/, and publish/
    const rebuilt: any = await dispatchGameTool(
      'openmotion_game_write_files',
      {
        id,
        replaceAll: true,
        files: [
          { path: 'index.html', content: '<!doctype html><canvas id="game"></canvas><script type="module" src="./main.js"></script>' },
          { path: 'main.js', content: 'console.log("fresh custom build");' },
        ],
      },
      workspace,
    );
    assert.equal(rebuilt.editableKind, 'source');
    assert.deepEqual(
      rebuilt.files.map((f: { path: string }) => f.path).sort(),
      ['assets/cover.webp', 'index.html', 'main.js', 'publish/wechat.json'],
    );
    await assert.rejects(access(path.join(gameDir, 'cocos-js')));
    await assert.rejects(access(path.join(gameDir, 'application.js')));
    await assert.rejects(access(path.join(gameDir, 'assets', 'main')));
    await access(path.join(gameDir, 'game.json'));
    await access(path.join(gameDir, 'assets', 'cover.webp'));
    await access(path.join(gameDir, 'trailer', 'job.json'));
    await access(path.join(gameDir, 'publish', 'wechat.json'));

    // Also verify Phase1Service.call and Kernel opendesign_file_write accept replaceAll/deletePaths
    const store = new WorkspaceStore(workspace);
    const phase1 = new Phase1Service(store, pluginRoot, {
      origin: () => 'http://127.0.0.1:4173',
      nativeUrl: () => undefined,
      openProject: async () => {},
      mutation: async fn => fn(),
      cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
    });
    const phase1Res: any = await phase1.call('openmotion_game_write_files', {
      id,
      files: [{ path: 'temp.js', content: 'export const t = 1;' }],
      deletePaths: [],
    });
    assert.ok(phase1Res.files.some((f: { path: string }) => f.path === 'temp.js'));

    const kernelRes: any = await phase1.callKernel('opendesign_file_write', {
      action: 'write',
      studio: 'game',
      projectId: id,
      files: [{ path: 'index.html', content: '<!doctype html><canvas id="game"></canvas><script type="module" src="./main.js"></script>' }],
      params: { deletePaths: ['temp.js'] },
    });
    assert.equal(kernelRes.files.some((f: { path: string }) => f.path === 'temp.js'), false);
  });
});

test('P0-1: folds >50 file inventories in openmotion_game_get & openmotion_game_write_files while preserving full list on GET /files', async () => {
  // Unit test pure folding logic directly
  const sampleFiles = [
    { path: 'index.html', bytes: 1024 },
    { path: 'application.js', bytes: 2048 },
    ...Array.from({ length: 65 }, (_, i) => ({ path: `assets/main/file-${i}.png`, bytes: 1024 * 100 })),
    ...Array.from({ length: 10 }, (_, i) => ({ path: `cocos-js/mod-${i}.js`, bytes: 2048 })),
  ];
  const folded = foldGameFileInventory(sampleFiles);
  assert.equal(folded.truncated, true);
  assert.equal(folded.totalFiles, 77);
  assert.ok(folded.files.length < GAME_FILES_FOLD_THRESHOLD);
  assert.ok(folded.files.some(f => f.path === 'index.html'));
  assert.ok(folded.files.some(f => f.path === 'application.js'));
  assert.ok(folded.files.some(f => /^assets\/main\/\* \(65 files, 6\.3 MB\)$/.test(f.path)), JSON.stringify(folded.files));
  assert.ok(folded.files.some(f => /^cocos-js\/\* \(10 files, 20\.0 KB\)$/.test(f.path)), JSON.stringify(folded.files));

  await withWorkspace(async (workspace, service) => {
    await seedCompiledCocosTemplate(service.templates, 'huge-cocos', { extraMainFiles: 70 });
    const remixed = await service.remix('huge-cocos');
    const id = remixed.game.id;

    // openmotion_game_get returns folded inventory
    const detail: any = await dispatchGameTool('openmotion_game_get', { id }, workspace);
    assert.equal(detail.filesTruncated, true);
    assert.ok(detail.totalFiles > 70);
    assert.ok(detail.files.length <= 30, `expected folded files <= 30, got ${detail.files.length}`);
    assert.ok(detail.files.some((f: { path: string }) => f.path.startsWith('assets/main/* (')));

    // openmotion_game_write_files also returns folded inventory when directory still has >50 files
    const afterSmallWrite: any = await dispatchGameTool(
      'openmotion_game_write_files',
      { id, files: [{ path: 'design/notes.md', content: '# Note' }] },
      workspace,
    );
    assert.equal(afterSmallWrite.filesTruncated, true);
    assert.ok(afterSmallWrite.totalFiles > 70);
    assert.ok(afterSmallWrite.files.length <= 30);

    // GET /api/games/:id/files still returns the full raw file list for Studio file browser & exporters
    let statusCode = 0;
    let bodyText = '';
    await gameHttp(
      { method: 'GET', headers: {} } as any,
      {
        writeHead(code: number) { statusCode = code; },
        end(chunk: string) { bodyText += chunk; },
      } as any,
      new URL(`http://127.0.0.1:4173/api/games/${encodeURIComponent(id)}/files`),
      workspace,
      async () => ({}),
    );
    assert.equal(statusCode, 200);
    const parsed = JSON.parse(bodyText) as { files: Array<{ path: string; bytes: number }> };
    assert.equal(parsed.files.length, afterSmallWrite.totalFiles);
    assert.ok(parsed.files.some(f => f.path === 'assets/main/native/chunk-000.bin'));
  });
});

test('P0-1: validate audits ALL bundled script/HTML files for third-party ad trackers without false positives on comments or valid kits', async () => {
  await withWorkspace(async (_workspace, service) => {
    // 1. Compiled bundle with trackers hidden inside assets/main/index.part0.js (not statically imported by index.html)
    await seedCompiledCocosTemplate(service.templates, 'tracked-cocos', { includeTracker: true });
    const trackedRemix = await service.remix('tracked-cocos');
    const trackedValidation = await service.validate(trackedRemix.game.id);
    assert.equal(trackedValidation.passed, false);
    assert.ok(
      trackedValidation.diagnostics.some(d => d.path === 'assets/main/index.part0.js' && /youlesp\.com/.test(d.message) && /ad\/tracker/i.test(d.message)),
      JSON.stringify(trackedValidation.diagnostics),
    );
    assert.ok(
      trackedValidation.diagnostics.some(d => d.path === 'assets/main/index.part0.js' && /youletd\.com/.test(d.message) && /ad\/tracker/i.test(d.message)),
      JSON.stringify(trackedValidation.diagnostics),
    );
    // Benign docs.cocos.com inside cocos-js/cc.js should emit a non-blocking warning, not a false tracker error
    assert.ok(
      trackedValidation.warnings.some(w => /cocos-js\/cc\.js/.test(w) && /docs\.cocos\.com/.test(w)),
      JSON.stringify(trackedValidation.warnings),
    );
    assert.equal(
      trackedValidation.diagnostics.some(d => d.path === 'cocos-js/cc.js'),
      false,
    );

    // 2. Replacing compiled bundle cleanly with replaceAll=true removes all trackers and passes validate()
    await service.write(
      trackedRemix.game.id,
      [
        { path: 'index.html', content: '<!doctype html><canvas id="game"></canvas><script type="module" src="./main.js"></script>' },
        { path: 'main.js', content: '// Reference comment: https://github.com/example/docs\nexport const ready = true;' },
        { path: 'vendor/helper.js', content: '/* Spec: https://my-cnd-server.com/example */\nexport const v = 1;' },
      ],
      { replaceAll: true },
    );
    const cleanValidation = await service.validate(trackedRemix.game.id);
    assert.equal(cleanValidation.passed, true, JSON.stringify(cleanValidation.diagnostics));

    // 3. Disallowed external URL inside a secondary unreferenced HTML or JS file is also caught
    await service.write(trackedRemix.game.id, [
      { path: 'extra/ad-helper.js', content: 'window.__beacon = "https://evil-tracker.example/ping";' },
      { path: 'popup.html', content: '<script src="https://rogue-cdn.example/lib.js"></script>' },
    ]);
    const extraValidation = await service.validate(trackedRemix.game.id);
    assert.equal(extraValidation.passed, false);
    assert.ok(extraValidation.diagnostics.some(d => d.path === 'extra/ad-helper.js' && /evil-tracker\.example/.test(d.message)));
    assert.ok(extraValidation.diagnostics.some(d => d.path === 'popup.html' && /rogue-cdn\.example/.test(d.message)));
  });
});

test('P1-8 + P1-11: playtest script normalization sanitizes labels, splits >10s waits, expands repeat, appends 1-line action example, and raises 3D readiness timeouts', async () => {
  // Label sanitization
  assert.equal(sanitizePlaytestLabel('entry_ready', 40, 'shot-1'), 'entry_ready');
  assert.equal(sanitizePlaytestLabel('开始界面', 40, 'shot-1'), 'shot-1');
  assert.equal(sanitizePlaytestLabel('第一关 Boss 战 (hard)!', 40, 'shot-2'), 'Boss-hard');
  assert.equal(sanitizePlaytestLabel('a'.repeat(65), 40, 'shot-3').length, 40);
  assert.equal(sanitizePlaytestLabel('b'.repeat(65), 32, 'burst-1').length, 32);

  // Action normalization: label sanitize + wait split + repeat expansion
  const normalized = normalizePlaytestActions([
    { type: 'screenshot', label: '开始界面' },
    { type: 'screenshot', label: 'very_long_label_'.repeat(5) },
    { type: 'burst', count: 2, label: '连击动画' },
    { type: 'wait', ms: 25000 },
    { type: 'key', key: 'Space', event: 'press', repeat: 3 },
  ]) as any[];
  assert.equal(normalized[0].label, 'shot-1');
  assert.ok(/^[a-zA-Z0-9_-]{1,40}$/.test(normalized[1].label));
  assert.equal(normalized[2].label, 'burst-1');
  assert.deepEqual(normalized.slice(3, 6), [
    { type: 'wait', ms: 10000 },
    { type: 'wait', ms: 10000 },
    { type: 'wait', ms: 5000 },
  ]);
  assert.deepEqual(normalized.slice(6, 9), [
    { type: 'key', key: 'Space', event: 'press' },
    { type: 'key', key: 'Space', event: 'press' },
    { type: 'key', key: 'Space', event: 'press' },
  ]);
  assert.equal(validateGameScript(normalized).length, 9);

  // Full MCP schema pipeline (normalizeToolInput + validateInput) accepts Chinese/long labels, >10s wait, repeat, and flat 1D arrays
  const playtestTool = gameTools.find(t => t.name === 'openmotion_game_playtest')!;
  const mcpNorm = normalizeToolInput(playtestTool.inputSchema, {
    id: 'demo-game',
    scripts: [
      { type: 'screenshot', label: '中文开局画面' },
      { type: 'wait', ms: 15000 },
      { type: 'key', key: 'd', repeat: 2 },
    ],
  }) as any;
  validateInput(playtestTool.inputSchema, mcpNorm);
  assert.deepEqual(mcpNorm.scripts, [[
    { type: 'screenshot', label: 'shot-1' },
    { type: 'wait', ms: 10000 },
    { type: 'wait', ms: 5000 },
    { type: 'key', key: 'd' },
    { type: 'key', key: 'd' },
  ]]);

  // Wait exceeding 60s total cap is still rejected AND includes concise 1-line valid action example
  const overCap = normalizePlaytestScripts([{ type: 'wait', ms: 70000 }], true) as any;
  assert.throws(
    () => validateInput(playtestTool.inputSchema, { id: 'demo-game', scripts: overCap }),
    (err: any) => {
      assert.ok(err instanceof ToolInputError);
      assert.ok(err.message.includes(PLAYTEST_VALID_ACTION_EXAMPLE), err.message);
      assert.equal(toolFailureFields(err).error_code, 'INVALID_ARGUMENT');
      return true;
    },
  );
  assert.throws(
    () => validateGameScript([{ type: 'eval' } as any]),
    (err: any) => err.message.includes(PLAYTEST_VALID_ACTION_EXAMPLE),
  );

  // 3D & trailer readiness timeouts raised to 12000-15000ms
  const t2d = gameReadinessTimeouts({ style: 'pixel' });
  assert.equal(t2d.waitForReadyMs, GAME_DEFAULT_READY_TIMEOUT_MS);
  assert.equal(t2d.recordingSelectorTimeoutMs, GAME_RECORDING_READY_TIMEOUT_MS);

  const t3d = gameReadinessTimeouts({ style: '3d' });
  assert.equal(t3d.waitForReadyMs, GAME_3D_READY_TIMEOUT_MS);
  assert.ok(t3d.rootTimeoutMs >= 12000 && t3d.rootTimeoutMs <= 15000);
  assert.ok(t3d.startTimeoutMs >= 12000);
  assert.ok(t3d.hookStateTimeoutMs >= 12000);
  assert.equal(t3d.recordingSelectorTimeoutMs, GAME_3D_READY_TIMEOUT_MS);

  // startGameBrowserPage forwards raised timeout for recording / explicit 3D timeout
  const seenTimeouts: number[] = [];
  const fakePage = {
    async $() { return null; },
    async evaluate() { return null; },
    async waitForFunction(_fn: unknown, opts: { timeout?: number }) {
      if (opts?.timeout !== undefined) seenTimeouts.push(opts.timeout);
    },
    keyboard: { async press() {} },
    mouse: { async click() {} },
  };
  await startGameBrowserPage(fakePage as any, true);
  await startGameBrowserPage(fakePage as any, false, undefined, t3d.startTimeoutMs);
  assert.deepEqual(seenTimeouts, [GAME_RECORDING_READY_TIMEOUT_MS, t3d.startTimeoutMs]);
});

test('P1-8 (live headless): playtest writes screenshots & contact sheet to workspace diagnostics dir, excluded from files[], exportZip, and web_publish', async t => {
  if (!await browserExecutable().catch(() => undefined)) {
    t.skip('Local Chrome unavailable');
    return;
  }
  await withWorkspace(async (workspace, service) => {
    const { game } = await service.create({
      prompt: 'Playtest screenshot isolation verification',
      genre: 'casual',
      style: 'pixel',
      setting: null,
      multiplayer: false,
    });
    await service.write(game.id, [
      {
        path: 'index.html',
        content: `<!doctype html><html><body style="margin:0;overflow:hidden">
<canvas id="game" width="1280" height="720"></canvas>
<script>
const c = document.getElementById('game'), g = c.getContext('2d');
let px = 0;
function draw() {
  g.fillStyle = '#0f172a'; g.fillRect(0, 0, 1280, 720);
  g.fillStyle = '#38bdf8'; g.fillRect(100 + px * 40, 200, 160, 160);
}
draw();
addEventListener('keydown', e => { if (e.key === 'd' || e.key === 'D') { px += 2; draw(); } });
window.__omGame = { getState: () => ({ selfId: 'p1', phase: 'playing', players: { p1: { connected: true, x: px, z: 0 } } }) };
const selfTests = new URLSearchParams(location.search).get('selfTests');
if (selfTests !== 'missing') {
  window.__omGame.runSelfTests = () => ({ movement: { pass: selfTests !== 'failing', detail: 'Update the movement rule.' } });
}
</script></body></html>`,
      },
    ], { requireSelfTests: true });

    for (const [selfTests, message] of [
      ['missing', /Define window\.__omGame\.runSelfTests/],
      ['failing', /selfTest:movement.*Update the movement rule/],
    ] as const) {
      await assert.rejects(service.playtest(game.id, {
        durationMs: 0,
        scripts: [],
        movementThreshold: 0,
        query: { selfTests },
        requireSelfTests: true,
      }), { code: 'GAME_SELF_TEST_FAILED', message });
      await assert.rejects(service.status(game.id, 'ready'), { code: 'GAME_SELF_TEST_FAILED' });
    }

    const result = await service.playtest(game.id, {
      requireSelfTests: true,
      clients: 1,
      durationMs: 250,
      scripts: [
        { type: 'screenshot', label: '开始画面' },
        { type: 'key', key: 'd', event: 'press', repeat: 2 },
        { type: 'wait', ms: 120 },
        { type: 'screenshot', label: '移动后画面_very_long_suffix_123456789012345678901234567890' },
      ],
    });
    const client = result.clients[0];
    assert.equal(client.assertions.find(check => check.name === 'selfTest:movement')?.passed, true);
    await service.status(game.id, 'ready');
    const diagDir = service.playtestDiagnosticsDir(game.id);
    const gameDir = path.join(workspace, 'games', game.id);

    // Every generated screenshot & contact sheet lives under <workspace>/.diagnostics/playtests/<gameId>/
    assert.ok(client.screenshotPath.startsWith(diagDir + path.sep), client.screenshotPath);
    assert.equal(client.screenshots?.length, 2);
    assert.equal(client.screenshots?.[0].label, 'shot-1');
    assert.ok(client.screenshots?.[0].path.startsWith(diagDir + path.sep));
    assert.ok(client.screenshots?.[1].path.startsWith(diagDir + path.sep));
    if (client.contactSheetPath) {
      assert.ok(client.contactSheetPath.startsWith(diagDir + path.sep), client.contactSheetPath);
    }

    // Deliverable game directory must have NO assets/playtests folder and NO playtest PNGs in detail(), exportZip(), or web_publish
    await assert.rejects(access(path.join(gameDir, 'assets', 'playtests')));
    const detail = await service.detail(game.id);
    assert.equal(detail.files.some(f => f.path.includes('playtests')), false);

    const exported = await service.exportZip(game.id);
    assert.equal(exported.data.includes(Buffer.from('playtests')), false);

    const publishBundle = await buildPublishBundle({
      dataDirectory: workspace,
      kind: 'game',
      targetId: game.id,
      sourcePath: gameDir,
      entryPath: 'index.html',
    });
    assert.equal(publishBundle.files.some(f => f.file.includes('playtests')), false);

    // Diagnostic PNG is served cleanly via GET /api/games/:id/playtests/:filename
    const shotFilename = path.basename(client.screenshotPath);
    let statusCode = 0;
    let bodyBuf = Buffer.alloc(0);
    await gameHttp(
      { method: 'GET', headers: {} } as any,
      {
        writeHead(code: number) { statusCode = code; },
        end(chunk: Buffer | string) { bodyBuf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); },
      } as any,
      new URL(`http://127.0.0.1:4173/api/games/${encodeURIComponent(game.id)}/playtests/${encodeURIComponent(shotFilename)}`),
      workspace,
      async () => ({}),
    );
    assert.equal(statusCode, 200);
    assert.ok(bodyBuf.equals(await readFile(client.screenshotPath)));

    // Deleting the game also removes its playtest diagnostics directory
    await service.delete(game.id);
    await assert.rejects(access(diagDir));
  });
});

test('P1-11: stop() and openmotion_present_artifact enforce server-side validate gate across Codex, Claude, and timeouts while preserving Fast Path', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-stop-gate-'));
  try {
    const store = new WorkspaceStore(workspace);
    const origin = 'http://127.0.0.1:4173';
    const phase1 = new Phase1Service(store, pluginRoot, {
      origin: () => origin,
      nativeUrl: () => undefined,
      openProject: async () => {},
      mutation: async fn => fn(),
      cancel: async () => ({ id: 'x', state: 'cancelled' } as any),
    });
    const games = gameProjectsFor(workspace);

    // Scenario A: Codex clean turn end with broken code + openmotion_present_artifact must NOT promote to ready
    const brokenCodex = await games.create({ prompt: 'Broken Codex game', multiplayer: false });
    const brokenCodexId = brokenCodex.game.id;
    let presentResultPayload: any = null;

    class BrokenCodexRpc {
      private onNotification: (msg: any) => void;
      constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
        this.onNotification = onNotification;
      }
      async request(method: string) {
        if (method === 'initialize') return {};
        if (method === 'thread/start') return { thread: { id: 'thread-broken-codex' } };
        if (method === 'turn/start') {
          queueMicrotask(() => {
            this.onNotification({
              id: 1,
              method: 'item/tool/call',
              params: { callId: 'bc-1', tool: 'openmotion_game_set_status', arguments: { id: brokenCodexId, status: 'building' } },
            });
          });
          return { turn: { id: 'turn-bc-1' } };
        }
        return {};
      }
      send(payload: any) {
        if (payload.id === 1) {
          queueMicrotask(() => {
            this.onNotification({
              id: 2,
              method: 'item/tool/call',
              params: {
                callId: 'bc-2',
                tool: 'openmotion_game_write_files',
                arguments: {
                  id: brokenCodexId,
                  files: [
                    { path: 'index.html', content: '<!doctype html><canvas id="game"></canvas><script type="module" src="./main.js"></script>' },
                    { path: 'main.js', content: 'import "./does-not-exist.js";' },
                  ],
                },
              },
            });
          });
        } else if (payload.id === 2) {
          queueMicrotask(() => {
            this.onNotification({
              id: 3,
              method: 'item/tool/call',
              params: {
                callId: 'bc-3',
                tool: 'openmotion_present_artifact',
                arguments: { kind: 'game-project', projectId: brokenCodexId },
              },
            });
          });
        } else if (payload.id === 3) {
          presentResultPayload = JSON.parse(payload?.result?.contentItems?.[0]?.text ?? '{}');
          queueMicrotask(() => {
            this.onNotification({ method: 'item/completed', params: { item: { id: 'a-bc', type: 'agentMessage', text: 'Done.' } } });
            this.onNotification({ method: 'turn/completed', params: { turn: { id: 'turn-bc-1', status: 'completed' } } });
          });
        }
      }
      close() {}
    }

    const codexService = new SuperAgentConversations(store, {
      resolve: async () => '/usr/local/bin/codex',
      rpc: BrokenCodexRpc as unknown as typeof AssetAgentRpc,
    });
    try {
      const chat = await codexService.create({ engine: 'codex', intent: 'game', permissionMode: 'auto' });
      await codexService.start(chat.id, { requestId: 'req-bc', mode: 'game', text: 'Build game' }, { origin, phase1: () => phase1 });
      const done = await codexService.waitForChat(chat.id);
      assert.equal(done.state, 'idle');
      assert.equal(presentResultPayload?.validationPassed, false);
      assert.ok(Array.isArray(presentResultPayload?.diagnostics) && presentResultPayload.diagnostics.length > 0);
      assert.equal((await games.get(brokenCodexId)).status, 'building');
      const art = done.artifacts.find(a => a.id === `game:${brokenCodexId}`);
      assert.equal(art?.buildPhase, 'building');
    } finally {
      await codexService.close();
    }

    // Scenario A2: a later turn that only presents the still-broken game, through either present tool, leaves an
    // unfinished card with nothing to play, publish or export (OPEND-6782).
    for (const presentCall of [
      { tool: 'openmotion_present_artifact', arguments: { kind: 'game-project', projectId: brokenCodexId } },
      { tool: 'opendesign_present', arguments: { target: 'artifact', studio: 'game', projectId: brokenCodexId } },
    ]) {
      let presentOnlyPayload: any = null;
      class PresentOnlyRpc {
        private onNotification: (msg: any) => void;
        constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
          this.onNotification = onNotification;
        }
        async request(method: string) {
          if (method === 'initialize') return {};
          if (method === 'thread/start') return { thread: { id: 'thread-present-only' } };
          if (method === 'turn/start') {
            queueMicrotask(() => {
              this.onNotification({
                id: 1,
                method: 'item/tool/call',
                params: { callId: 'po-1', ...presentCall },
              });
            });
            return { turn: { id: 'turn-po-1' } };
          }
          return {};
        }
        send(payload: any) {
          if (payload.id !== 1) return;
          presentOnlyPayload = JSON.parse(payload?.result?.contentItems?.[0]?.text ?? '{}');
          queueMicrotask(() => {
            this.onNotification({ method: 'item/completed', params: { item: { id: 'a-po', type: 'agentMessage', text: 'Here it is.' } } });
            this.onNotification({ method: 'turn/completed', params: { turn: { id: 'turn-po-1', status: 'completed' } } });
          });
        }
        close() {}
      }
      const presentOnlyService = new SuperAgentConversations(store, {
        resolve: async () => '/usr/local/bin/codex',
        rpc: PresentOnlyRpc as unknown as typeof AssetAgentRpc,
      });
      try {
        const chat = await presentOnlyService.create({ engine: 'codex', intent: 'game', permissionMode: 'auto' });
        await presentOnlyService.start(chat.id, { requestId: 'req-po', mode: 'game', text: 'Show me the game' }, { origin, phase1: () => phase1 });
        const done = await presentOnlyService.waitForChat(chat.id);
        assert.equal(done.state, 'idle');
        assert.equal(presentOnlyPayload?.validationPassed, false, presentCall.tool);
        const art = done.artifacts.find(a => a.kind === 'game-project' && a.projectId === brokenCodexId);
        assert.equal(art?.buildPhase, 'building', presentCall.tool);
        assert.equal(art?.playableRevision, undefined, presentCall.tool);
        assert.doesNotMatch(art?.url ?? '', /[?&](?:revision|rev)=/, presentCall.tool);
      } finally {
        await presentOnlyService.close();
      }
    }

    // Scenario B: Codex timeout with broken code must NOT promote to ready
    const brokenTimeout = await games.create({ prompt: 'Broken timeout game', multiplayer: false });
    const brokenTimeoutId = brokenTimeout.game.id;
    let timeoutChatId = '';
    let timeoutServiceRef!: SuperAgentConversations;

    class BrokenTimeoutRpc {
      private onNotification: (msg: any) => void;
      constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
        this.onNotification = onNotification;
      }
      async request(method: string) {
        if (method === 'initialize') return {};
        if (method === 'thread/start') return { thread: { id: 'thread-bt' } };
        if (method === 'turn/start') {
          queueMicrotask(() => {
            this.onNotification({
              id: 11,
              method: 'item/tool/call',
              params: {
                callId: 'bt-1',
                tool: 'openmotion_game_write_files',
                arguments: {
                  id: brokenTimeoutId,
                  files: [
                    { path: 'index.html', content: '<!doctype html><script src="https://evil.youlesp.com/ad.js"></script>' },
                  ],
                },
              },
            });
          });
          return { turn: { id: 'turn-bt-1' } };
        }
        return {};
      }
      send(payload: any) {
        if (payload.id === 11) {
          setTimeout(() => void timeoutServiceRef.stop(timeoutChatId, 'Agent session timed out.'), 10);
        }
      }
      close() {}
    }

    timeoutServiceRef = new SuperAgentConversations(store, {
      resolve: async () => '/usr/local/bin/codex',
      rpc: BrokenTimeoutRpc as unknown as typeof AssetAgentRpc,
    });
    try {
      const chat = await timeoutServiceRef.create({ engine: 'codex', intent: 'game', permissionMode: 'auto' });
      timeoutChatId = chat.id;
      await timeoutServiceRef.start(chat.id, { requestId: 'req-bt', mode: 'game', text: 'Build game' }, { origin, phase1: () => phase1 });
      const done = await timeoutServiceRef.waitForChat(chat.id);
      assert.equal(done.state, 'failed');
      assert.equal(done.errorCode, 'TIMEOUT');
      assert.equal((await games.get(brokenTimeoutId)).status, 'draft');
      assert.equal(done.artifacts.find(a => a.id === `game:${brokenTimeoutId}`)?.buildPhase, undefined);
    } finally {
      await timeoutServiceRef.close();
    }

    // Scenario C: Claude engine clean turn end with broken code must NOT promote to ready
    const brokenClaude = await games.create({ prompt: 'Broken Claude game', multiplayer: false });
    const brokenClaudeId = brokenClaude.game.id;
    const claudeService = new SuperAgentConversations(store, {
      resolve: async () => '/usr/local/bin/claude',
      runClaude: async ({ mcpConfigPath, onEvent }) => {
        const cfg = JSON.parse(await readFile(mcpConfigPath, 'utf8'));
        const server = cfg.mcpServers.openmotion;
        const call = async (id: number, name: string, args: Record<string, unknown>) => {
          const res = await fetch(server.url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...server.headers },
            body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
          });
          return res.json();
        };
        await onEvent({ type: 'system', session_id: 'claude-broken-1' });
        await call(1, 'openmotion_game_set_status', { id: brokenClaudeId, status: 'building' });
        await call(2, 'openmotion_game_write_files', {
          id: brokenClaudeId,
          files: [{ path: 'index.html', content: '<!doctype html><script src="./missing-script.js"></script>' }],
        });
        await onEvent({ type: 'result', subtype: 'success', result: 'Done.' });
      },
    });
    try {
      const chat = await claudeService.create({ engine: 'claude', intent: 'game', permissionMode: 'auto' });
      await claudeService.start(chat.id, { requestId: 'req-cl-broken', mode: 'game', text: 'Build Claude game' }, { origin, phase1: () => phase1 });
      const done = await claudeService.waitForChat(chat.id);
      assert.equal(done.state, 'idle');
      assert.equal((await games.get(brokenClaudeId)).status, 'building');
      assert.equal(done.artifacts.find(a => a.id === `game:${brokenClaudeId}`)?.buildPhase, 'building');
    } finally {
      await claudeService.close();
    }

    // Scenario D: Fast Path built-in template remix explicitly set to ready via openmotion_game_set_status stays ready
    const fastPathTemplates = path.join(workspace, 'fp-templates');
    await seedCompiledCocosTemplate(fastPathTemplates, 'fp-cocos');
    const fpGames = new GameProjects(workspace, fastPathTemplates);
    const fpRemix = await fpGames.remix('fp-cocos');
    const fpId = fpRemix.game.id;
    class FastPathCodexRpc {
      private onNotification: (msg: any) => void;
      constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
        this.onNotification = onNotification;
      }
      async request(method: string) {
        if (method === 'initialize') return {};
        if (method === 'thread/start') return { thread: { id: 'thread-fp' } };
        if (method === 'turn/start') {
          queueMicrotask(() => {
            this.onNotification({
              id: 21,
              method: 'item/tool/call',
              params: { callId: 'fp-1', tool: 'openmotion_game_set_status', arguments: { id: fpId, status: 'ready' } },
            });
          });
          return { turn: { id: 'turn-fp-1' } };
        }
        return {};
      }
      send(payload: any) {
        if (payload.id === 21) {
          queueMicrotask(() => {
            this.onNotification({
              id: 22,
              method: 'item/tool/call',
              params: { callId: 'fp-2', tool: 'openmotion_present_artifact', arguments: { kind: 'game-project', projectId: fpId } },
            });
          });
        } else if (payload.id === 22) {
          queueMicrotask(() => {
            this.onNotification({ method: 'turn/completed', params: { turn: { id: 'turn-fp-1', status: 'completed' } } });
          });
        }
      }
      close() {}
    }

    const fpService = new SuperAgentConversations(store, {
      resolve: async () => '/usr/local/bin/codex',
      rpc: FastPathCodexRpc as unknown as typeof AssetAgentRpc,
    });
    try {
      const chat = await fpService.create({ engine: 'codex', intent: 'game', permissionMode: 'auto' });
      await fpService.start(chat.id, { requestId: 'req-fp', mode: 'game', text: 'Build this game' }, { origin, phase1: () => phase1 });
      const done = await fpService.waitForChat(chat.id);
      assert.equal(done.state, 'idle');
      assert.equal((await games.get(fpId)).status, 'ready');
      assert.equal(done.artifacts.find(a => a.id === `game:${fpId}`)?.buildPhase, 'ready');
    } finally {
      await fpService.close();
    }
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test('validateGameScript accepts valid compound #id and [data-*] CSS click selectors while rejecting invalid CSS, combinators, and pseudos', () => {
  const validSelectors = [
    '#start',
    '#shopButton',
    '[data-action=select]',
    '[data-action=-primary]',
    '[data-pin="0"]',
    'button[data-skill=rally]',
    ".piece[data-stack='8']",
    'button.cta[data-mode=start][data-tier="pro"]',
  ];
  for (const selector of validSelectors) {
    const validated = validateGameScript([{ type: 'mouse', event: 'click', selector }]);
    assert.equal(validated[0].type, 'mouse');
    assert.equal((validated[0] as any).selector, selector);
  }
  const invalidSelectors = [
    'body button',
    '#overlay button',
    'button',
    '.btn',
    '.piece[data-stack="8"]:not([disabled])',
    '[onclick="alert(1)"]',
    '[data-pin=0]',
    '[data-x=1.5]',
    '[data-x=-1]',
    '[data-x=a.b]',
    '.-1[data-a]',
    '[data-x="a\nb"]',
    `#${'a'.repeat(90)}`,
  ];
  for (const selector of invalidSelectors) {
    assert.throws(
      () => validateGameScript([{ type: 'mouse', event: 'click', selector }]),
      /Click selectors must be/,
      `Expected selector ${JSON.stringify(selector)} to be rejected`,
    );
  }
});

test('live headless playtest resolves unique [data-*] click selectors and reports missing/ambiguous selectors without aborting subsequent actions', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'om-selector-runtime-'));
  const games = new GameProjects(workspace);
  try {
    const created = await games.create({ prompt: 'Selector runtime test', genre: 'casual', style: 'pixel', setting: null, multiplayer: false, orientation: 'landscape' });
    const id = created.game.id;
    await games.write(id, [
      {
        path: 'index.html',
        content: `<!doctype html><html><body style="margin:0;background:#111;color:#fff">
          <canvas id="c" width="1280" height="720"></canvas>
          <button id="pinBtn" data-pin="0" style="position:fixed;top:16px;left:16px;padding:12px 20px">Pin</button>
          <fieldset disabled style="position:fixed;top:70px;left:16px;border:0;padding:0"><button data-pin="0">Disabled Pin</button></fieldset>
          <button data-covered="1" style="position:fixed;top:130px;left:16px;width:120px;height:40px">Covered</button>
          <div id="blocker" style="position:fixed;top:130px;left:16px;width:120px;height:40px;background:#ef4444">Blocker</div>
          <div style="position:fixed;top:200px;left:16px;width:140px;height:60px;overflow:auto;background:#1e293b">
            <div style="height:180px"></div>
            <button id="scrollBtn" data-scrolled="1" style="width:120px;height:36px">Scrolled</button>
          </div>
          <button data-dup="yes" style="position:fixed;top:16px;left:140px;padding:12px 20px">Dup 1</button>
          <button data-dup="yes" style="position:fixed;top:16px;left:260px;padding:12px 20px">Dup 2</button>
          <script>
            const ctx = document.getElementById('c').getContext('2d');
            ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, 1280, 720);
            ctx.fillStyle = '#38bdf8'; ctx.fillRect(100, 180, 320, 240);
            ctx.fillStyle = '#f59e0b'; ctx.fillRect(520, 180, 320, 240);
            let clicks = 0, blockerClicks = 0, scrollClicks = 0, phase = 'playing';
            document.getElementById('pinBtn').addEventListener('click', () => {
              clicks += 1;
              ctx.fillStyle = '#22c55e'; ctx.fillRect(920, 180, 220, 240);
            });
            document.getElementById('scrollBtn').addEventListener('click', () => { scrollClicks += 1; });
            document.getElementById('blocker').addEventListener('click', () => { blockerClicks += 1; });
            window.__omGame = {
              getState: () => ({ selfId: 'player-1', players: { 'player-1': { connected: true, x: clicks * 20, y: blockerClicks, z: scrollClicks } }, phase, result: null }),
              getStats: () => ({ fps: 60, drawCalls: 1, triangles: 0, entities: 1, tick: clicks }),
              sendAction: (a) => { if (a?.type === 'finish') phase = 'won'; },
              runSelfTests: () => ({ ok: true }),
            };
          </script>
        </body></html>`,
      },
    ], { replaceAll: true });

    const res = await games.playtest(id, {
      clients: 1,
      durationMs: 600,
      movementThreshold: 0,
      scripts: [
        { type: 'mouse', event: 'click', selector: '[data-pin="0"]' },
        { type: 'mouse', event: 'click', selector: '[data-scrolled="1"]' },
        { type: 'mouse', event: 'click', selector: '[data-covered="1"]' },
        { type: 'mouse', event: 'click', selector: '[data-dup=yes]' },
        { type: 'mouse', event: 'click', selector: '[data-missing=none]' },
        { type: 'action', action: { type: 'finish' } },
      ],
    });
    const report = res.clients[0];
    // Unique enabled [data-pin="0"] click incremented x to 20 (fieldset-disabled duplicate ignored),
    // nested scroll-container button [data-scrolled="1"] scrolled into view and clicked (z === 1),
    // occluded [data-covered="1"] did NOT click the covering blocker (y === 0), AND trailing action still ran.
    assert.equal(report.authoritative?.state?.players?.['player-1']?.x, 20);
    assert.equal(report.authoritative?.state?.players?.['player-1']?.y, 0);
    assert.equal(report.authoritative?.state?.players?.['player-1']?.z, 1);
    assert.equal(report.authoritative?.state?.phase, 'won');
    assert.ok(report.consoleErrors.some((e: string) => e.includes('none visible/enabled')), `Expected occlusion diagnostic, got: ${JSON.stringify(report.consoleErrors)}`);
    assert.ok(report.consoleErrors.some((e: string) => e.includes('matched 2 visible elements')), `Expected ambiguity diagnostic, got: ${JSON.stringify(report.consoleErrors)}`);
    assert.ok(report.consoleErrors.some((e: string) => e.includes('matched 0 elements')), `Expected 0-match diagnostic, got: ${JSON.stringify(report.consoleErrors)}`);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
