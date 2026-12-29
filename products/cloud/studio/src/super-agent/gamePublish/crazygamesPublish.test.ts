// @vitest-environment node
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { gameHttp, GameProjects } from '../../../../game-projects.ts';
import { AssetLibrary } from '../../../../gateway/asset-library.ts';
import { clearPublishBundleCache } from '../../../../gateway/web-publish-bundle.ts';
import { WorkspaceStore } from '../../../../workspace.ts';
import { buildPlatformPackage, GameExportTooLargeError, readVfsPackedEntries, unzipArchive } from './gamePackage';
import {
  buildCrazyGamesPackageFromLoaded,
  CRAZYGAMES_INITIAL_LIMIT_MB,
  CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB,
  CRAZYGAMES_TOTAL_LIMIT_MB,
  evaluateCrazyGamesChecks,
  findCrazyGamesLeadingSlashPaths,
  inspectCrazyGamesSdk,
} from './crazygamesPackage';
import crazygamesUi from '../../i18n/game-publish-crazygames-ui.json';
import { isKnownMessage, preloadAllLocales, translate } from '../../i18n/messages';
import { gamePublishPlatform } from './platforms';

async function zipEntryNames(blob: Blob): Promise<string[]> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const names: string[] = [];
  const decoder = new TextDecoder('utf-8');
  for (let i = 0; i < count; i += 1) {
    const nameLength = view.getUint16(at + 28, true);
    names.push(decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return names;
}

const FULL_SDK_WRAPPER = `
export async function bootCrazyGames(setMuted, setPaused) {
  const sdk = window.CrazyGames?.SDK;
  if (!sdk || sdk.environment === 'disabled') return false;
  sdk.game.loadingStart();
  await sdk.init();
  sdk.game.loadingStop();
  setMuted(Boolean(sdk.game?.settings?.muteAudio));
  sdk.game?.addSettingsChangeListener?.((s) => setMuted(Boolean(s?.muteAudio)));
  return true;
}
export function startRound() {
  window.CrazyGames?.SDK?.game?.gameplayStart();
}
export function endRound() {
  window.CrazyGames?.SDK?.game?.gameplayStop();
}
export function playRewarded(onReward, setMuted, setPaused) {
  const sdk = window.CrazyGames?.SDK;
  if (!sdk || sdk.environment === 'disabled') return;
  sdk.ad.requestAd('rewarded', {
    adStarted: () => { setPaused(true); setMuted(true); },
    adFinished: () => { setPaused(false); setMuted(Boolean(sdk.game?.settings?.muteAudio)); onReward(); },
    adError: () => { setPaused(false); setMuted(Boolean(sdk.game?.settings?.muteAudio)); },
  });
}
export async function hasAdblock() {
  return Boolean(await window.CrazyGames?.SDK?.ad?.hasAdblock?.());
}
`;

describe('CrazyGames /export end-to-end packaging & SDK v3 checks', () => {
  it('bundles real AssetLibrary AI image/audio media via live HTTP /export into a root-index.html zip and exercises red->green compliance checks', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-crazygames-e2e-'));
    const store = new WorkspaceStore(workspace);
    const library = new AssetLibrary(store);
    const games = new GameProjects(workspace);
    const server = createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const handled = await gameHttp(req, res, url, workspace, async () => ({}));
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    const origin = `http://127.0.0.1:${port}`;
    clearPublishBundleCache();

    try {
      const pngBytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      );
      const wavBytes = Buffer.from('RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00D\xac\x00\x00\x88X\x01\x00\x02\x00\x10\x00data\x00\x00\x00\x00', 'binary');
      const heroPath = path.join(workspace, 'hero.png');
      const bgmPath = path.join(workspace, 'bgm.wav');
      await writeFile(heroPath, pngBytes);
      await writeFile(bgmPath, wavBytes);

      const heroPrepared = await library.prepare(heroPath);
      const heroAsset = await store.lock(() => library.addLocked(heroPrepared, {
        name: 'AI Hero Sprite',
        version: { source: 'generated', name: 'AI Hero Sprite' },
      }));
      // Studio CI runners do not install ffmpeg/ffprobe, so build the prepared WAV snapshot
      // directly while still exercising AssetLibrary disk storage and live HTTP /export bundling.
      const bgmPrepared: Awaited<ReturnType<AssetLibrary['prepare']>> = {
        file: bgmPath,
        media: {
          modality: 'audio',
          mimeType: 'audio/wav',
          extension: 'wav',
          bytes: wavBytes.length,
          duration: 0.1,
        },
        bytes: wavBytes.length,
        sha256: createHash('sha256').update(wavBytes).digest('hex'),
      };
      const bgmAsset = await store.lock(() => library.addLocked(bgmPrepared, {
        name: 'AI BGM Loop',
        version: { source: 'generated', name: 'AI BGM Loop' },
      }));
      const heroUrl = `/motion-api/assets/${heroAsset.id}/versions/${heroAsset.versions[0].id}/media`;
      const bgmUrl = `/motion-api/assets/${bgmAsset.id}/versions/${bgmAsset.versions[0].id}/media`;

      const { game } = await games.create({
        prompt: 'Skyward Dash',
        genre: 'casual',
        multiplayer: false,
      });
      await games.write(game.id, [
        {
          path: 'index.html',
          content: `<!DOCTYPE html><html><head><title>Skyward Dash</title></head><body><img id="hero" src="${heroUrl}"><script type="module" src="./game.js"></script></body></html>`,
        },
        {
          path: 'game.js',
          content: `// Commented out SDK must not trigger SDK detection: window.CrazyGames.SDK.init();\nwindow.HERO="${heroUrl}";window.BGM="${bgmUrl}";window.CFG="/motion-api/games/${game.id}/play/assets/cfg.json";`,
        },
        {
          path: 'assets/cfg.json',
          content: '{"speed":420}',
        },
      ]);

      const requests: string[] = [];
      const realHttpFetch: typeof fetch = (input, init) => {
        const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        requests.push(raw);
        return fetch(raw.startsWith('/') ? `${origin}${raw}` : raw, init);
      };

      // 1. Basic Launch build (no SDK): root index.html, _shared-assets bundled, launchers stripped, zero Studio URLs.
      const basicPkg = await buildPlatformPackage(game.id, 'crazygames', 'skyward-dash', realHttpFetch, { orientation: 'landscape' });
      expect(basicPkg.fileName).toBe('skyward-dash-crazygames.zip');
      expect(basicPkg.checks.some(c => c.tone === 'fail')).toBe(false);
      expect(requests).toEqual([
        `/motion-api/games/${encodeURIComponent(game.id)}/export`,
        `/motion-api/games/${encodeURIComponent(game.id)}/files`,
      ]);

      const entryNames = await zipEntryNames(basicPkg.blob);
      expect(entryNames).toContain('index.html');
      expect(entryNames.every(name => !name.startsWith('skyward-dash/'))).toBe(true);

      const extracted = await unzipArchive(new Uint8Array(await basicPkg.blob.arrayBuffer()));
      const expectedHero = `_shared-assets/${heroAsset.id}-${heroAsset.versions[0].id}.png`;
      const expectedBgm = `_shared-assets/${bgmAsset.id}-${bgmAsset.versions[0].id}.wav`;
      expect(extracted.has(expectedHero)).toBe(true);
      expect(extracted.has(expectedBgm)).toBe(true);
      expect(Buffer.from(extracted.get(expectedHero)!)).toEqual(pngBytes);
      expect(Buffer.from(extracted.get(expectedBgm)!)).toEqual(wavBytes);
      for (const launcher of ['serve.mjs', 'Start-Mac.command', 'Start-Windows.bat', 'PLAY-README.txt', 'game.json']) {
        expect(extracted.has(launcher)).toBe(false);
      }

      const decoder = new TextDecoder('utf-8');
      const basicHtml = decoder.decode(extracted.get('index.html')!);
      const basicJs = decoder.decode(extracted.get('game.js')!);
      expect(basicHtml).toContain(`./${expectedHero}`);
      expect(basicHtml).not.toContain('/motion-api/');
      expect(basicJs).toContain(`./${expectedBgm}`);
      expect(basicJs).toContain('./assets/cfg.json');
      expect(basicJs).not.toContain('/motion-api/');
      expect(basicPkg.checks.find(c => c.label === 'CrazyGames SDK v3')).toMatchObject({
        tone: 'ok',
        notice: true,
        value: expect.stringContaining('Basic Launch'),
      });

      // 2. Red -> Green: leading-slash absolute path fails CrazyGames Relative paths check, fixing turns green.
      await games.write(game.id, [
        {
          path: 'index.html',
          content: `<!DOCTYPE html><html><head><title>Skyward Dash</title></head><body><img src="/assets/logo.png"><img src="${heroUrl}"><script type="module" src="./game.js"></script></body></html>`,
        },
      ]);
      clearPublishBundleCache();
      const absPathPkg = await buildPlatformPackage(game.id, 'crazygames', 'skyward-dash', realHttpFetch);
      expect(absPathPkg.checks.find(c => c.label === 'Relative paths')).toMatchObject({
        tone: 'fail',
        vars: { paths: '/assets/logo.png' },
      });

      // Restore relative path + inject PARTIAL SDK v3 -> Relative paths turns green, SDK v3 reports missing hooks (warn).
      await games.write(game.id, [
        {
          path: 'index.html',
          content: `<!DOCTYPE html><html><head><title>Skyward Dash</title><script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script></head><body><img src="${heroUrl}"><script type="module" src="./game.js"></script></body></html>`,
        },
        {
          path: 'game.js',
          content: `window.HERO="${heroUrl}";async function start(){await window.CrazyGames.SDK.init();window.CrazyGames.SDK.ad.requestAd('midgame',{adStarted:()=>{}});}start();`,
        },
      ]);
      clearPublishBundleCache();
      const partialSdkPkg = await buildPlatformPackage(game.id, 'crazygames', 'skyward-dash', realHttpFetch);
      expect(partialSdkPkg.checks.find(c => c.label === 'Relative paths')?.tone).toBe('ok');
      expect(partialSdkPkg.checks.find(c => c.label === 'External resources')).toMatchObject({
        tone: 'ok',
        value: 'None besides CrazyGames SDK v3',
      });
      const partialCheck = partialSdkPkg.checks.find(c => c.label === 'CrazyGames SDK v3');
      expect(partialCheck?.tone).toBe('warn');
      expect(String(partialCheck?.vars?.hooks)).toContain('loadingStart()');
      expect(String(partialCheck?.vars?.hooks)).toContain('loadingStop()');
      expect(String(partialCheck?.vars?.hooks)).toContain('gameplayStart()');
      expect(String(partialCheck?.vars?.hooks)).toContain('adFinished');
      expect(String(partialCheck?.vars?.hooks)).toContain('settings.muteAudio');

      // 3. Red -> Green: complete Full Launch SDK v3 integration turns SDK check ok (with zero missing hooks),
      // AND verify unresolved Studio URL fails -> fixing turns green.
      const missingMediaUrl = '/motion-api/assets/missing_cg/versions/v2/media';
      await games.write(game.id, [
        { path: 'cgSdk.js', content: FULL_SDK_WRAPPER },
        {
          path: 'game.js',
          content: `import { bootCrazyGames, startRound, endRound, playRewarded, hasAdblock } from './cgSdk.js';window.BROKEN="${missingMediaUrl}";window.__cg={bootCrazyGames,startRound,endRound,playRewarded,hasAdblock};bootCrazyGames(()=>{},()=>{}).then(()=>startRound());`,
        },
      ]);
      clearPublishBundleCache();
      const brokenUrlPkg = await buildPlatformPackage(game.id, 'crazygames', 'skyward-dash', realHttpFetch);
      expect(brokenUrlPkg.checks.find(c => c.label === 'Local files')).toMatchObject({
        tone: 'fail',
        vars: { count: 1, files: missingMediaUrl },
      });

      // Fix unresolved Studio URL -> full green Full Launch package!
      await games.write(game.id, [
        {
          path: 'game.js',
          content: `import { bootCrazyGames, startRound, endRound, playRewarded, hasAdblock } from './cgSdk.js';window.HERO="${heroUrl}";window.__cg={bootCrazyGames,startRound,endRound,playRewarded,hasAdblock};bootCrazyGames(()=>{},()=>{}).then(()=>{startRound();playRewarded(()=>{},()=>{},()=>{});endRound();void hasAdblock();});`,
        },
      ]);
      clearPublishBundleCache();
      const fullGreenPkg = await buildPlatformPackage(game.id, 'crazygames', 'skyward-dash', realHttpFetch);
      expect(fullGreenPkg.checks.some(c => c.tone === 'fail')).toBe(false);
      const fullSdkCheck = fullGreenPkg.checks.find(c => c.label === 'CrazyGames SDK v3');
      expect(fullSdkCheck?.vars).toBeUndefined();
      expect(fullSdkCheck).toMatchObject({
        tone: 'ok',
        notice: true,
        value: 'Full Launch SDK v3 integrated (init, loading, gameplay, ads, muteAudio, AdBlock fallback)',
      });

      // 4. VFS >40 files via real /export: SDK module inside `_om_packs/p0.ompack` still validates cleanly,
      // while unresolved Studio URL inside VFS JSON fails -> fixing turns green.
      const vfsMissingUrl = '/motion-api/assets/vfs_missing_cg/versions/v9/media';
      const levels = Array.from({ length: 42 }, (_, idx) => ({
        path: `levels/l-${String(idx + 1).padStart(2, '0')}.json`,
        content: idx === 41 ? JSON.stringify({ sprite: vfsMissingUrl }) : JSON.stringify({ sprite: heroUrl }),
      }));
      await games.write(game.id, levels);
      clearPublishBundleCache();
      const vfsRedPkg = await buildPlatformPackage(game.id, 'crazygames', 'skyward-dash', realHttpFetch);
      const vfsRedFiles = await unzipArchive(new Uint8Array(await vfsRedPkg.blob.arrayBuffer()));
      expect(vfsRedFiles.has('_om_packs/vfs.js')).toBe(true);
      expect(vfsRedPkg.checks.find(c => c.label === 'Local files')).toMatchObject({
        tone: 'fail',
        vars: { count: 1, files: vfsMissingUrl },
      });

      await games.write(game.id, [
        { path: 'levels/l-42.json', content: JSON.stringify({ sprite: heroUrl }) },
      ]);
      clearPublishBundleCache();
      const vfsGreenPkg = await buildPlatformPackage(game.id, 'crazygames', 'skyward-dash', realHttpFetch);
      expect(vfsGreenPkg.checks.some(c => c.tone === 'fail')).toBe(false);
      expect(vfsGreenPkg.checks.find(c => c.label === 'CrazyGames SDK v3')?.tone).toBe('ok');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it('enforces 1,500 file limit and reconciles 50 MB initial / 64 MiB Studio export cap / 250 MB CrazyGames ceiling', async () => {
    const html = '<!DOCTYPE html><html><head><title>Limits</title></head><body><canvas></canvas></body></html>';
    const fullSdkHtml = '<!DOCTYPE html><html><head><title>Limits</title><script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script></head><body><canvas></canvas></body></html>';
    const manyFiles = new Map<string, Uint8Array>([['index.html', new TextEncoder().encode(html)]]);
    for (let i = 0; i < 1505; i += 1) {
      manyFiles.set(`tiles/t-${i}.txt`, new Uint8Array([49]));
    }
    const tooManyPkg = await buildCrazyGamesPackageFromLoaded('many-files', {
      files: manyFiles,
      html,
      fileCount: manyFiles.size,
      missing: [],
    });
    expect(tooManyPkg.checks.find(c => c.label === 'File count')).toMatchObject({
      tone: 'fail',
      vars: { count: 1506, limit: 1500 },
    });

    const trimmedFiles = new Map<string, Uint8Array>([...manyFiles.entries()].slice(0, 1400));
    const okCountPkg = await buildCrazyGamesPackageFromLoaded('many-files', {
      files: trimmedFiles,
      html,
      fileCount: trimmedFiles.size,
      missing: [],
    });
    expect(okCountPkg.checks.find(c => c.label === 'File count')).toMatchObject({
      tone: 'ok',
      vars: { count: 1400, limit: 1500 },
    });

    const over50MbBasic = evaluateCrazyGamesChecks({
      bytes: 55 * 1024 * 1024,
      fileCount: 10,
      html,
      missingFiles: [],
      entries: [{ name: 'index.html', data: html }],
    });
    expect(over50MbBasic.limitBytes).toBe(CRAZYGAMES_INITIAL_LIMIT_MB * 1024 * 1024);
    expect(over50MbBasic.checks.find(c => c.label === 'Package size')).toMatchObject({
      tone: 'fail',
      value: expect.stringContaining('Basic Launch 50 MB cap'),
      fixVars: { limit: CRAZYGAMES_INITIAL_LIMIT_MB },
    });

    const over50MbFull = evaluateCrazyGamesChecks({
      bytes: 55 * 1024 * 1024,
      fileCount: 10,
      html: fullSdkHtml,
      missingFiles: [],
      entries: [
        { name: 'index.html', data: fullSdkHtml },
        { name: 'cgSdk.js', data: FULL_SDK_WRAPPER },
      ],
    });
    expect(over50MbFull.sdk.mode).toBe('full');
    expect(over50MbFull.limitBytes).toBe(CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB * 1024 * 1024);
    expect(over50MbFull.checks.find(c => c.label === 'Package size')).toMatchObject({
      tone: 'warn',
      notice: true,
      value: expect.stringContaining('50 MB initial download target'),
    });

    const over64MbStudioCap = evaluateCrazyGamesChecks({
      bytes: 70 * 1024 * 1024,
      fileCount: 10,
      html: fullSdkHtml,
      missingFiles: [],
      entries: [
        { name: 'index.html', data: fullSdkHtml },
        { name: 'cgSdk.js', data: FULL_SDK_WRAPPER },
      ],
    });
    expect(over64MbStudioCap.checks.find(c => c.label === 'Package size')).toMatchObject({
      tone: 'fail',
      vars: {
        exportLimit: CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB,
        platformLimit: CRAZYGAMES_TOTAL_LIMIT_MB,
      },
      fixVars: {
        exportLimit: CRAZYGAMES_STUDIO_EXPORT_LIMIT_MB,
        platformLimit: CRAZYGAMES_TOTAL_LIMIT_MB,
      },
    });

    const over250Mb = evaluateCrazyGamesChecks({
      bytes: 260 * 1024 * 1024,
      fileCount: 10,
      html,
      missingFiles: [],
      entries: [{ name: 'index.html', data: html }],
    });
    expect(over250Mb.checks.find(c => c.label === 'Package size')).toMatchObject({
      tone: 'fail',
      vars: { limit: CRAZYGAMES_TOTAL_LIMIT_MB },
    });

    const under50Mb = evaluateCrazyGamesChecks({
      bytes: 12 * 1024 * 1024,
      fileCount: 10,
      html,
      missingFiles: [],
      entries: [{ name: 'index.html', data: html }],
    });
    expect(under50Mb.checks.find(c => c.label === 'Package size')?.tone).toBe('ok');

    // Pin live HTTP 413 handling from /export for CrazyGames: actionable 64 MiB vs 250 MB error, zero fallback to /files.
    const calledUrls: string[] = [];
    const fetch413: typeof fetch = async input => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calledUrls.push(url);
      if (url.endsWith('/export')) {
        return new Response(JSON.stringify({ error: 'Game export exceeds 64 MiB limit' }), {
          status: 413,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('should not fall back', { status: 200 });
    };
    const err = await buildPlatformPackage('g-over64', 'crazygames', 'huge-game', fetch413).catch(e => e);
    expect(err).toBeInstanceOf(GameExportTooLargeError);
    expect(err.message).toContain('64 MiB');
    expect(err.message).toContain('250 MB');
    expect(calledUrls).toEqual(['/motion-api/games/g-over64/export']);
  });

  it('requires loadingStart() and loadingStop() before reporting Full Launch SDK v3 integrated', () => {
    const sdkHtml = '<!DOCTYPE html><html><head><script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script></head><body><canvas></canvas></body></html>';
    const withoutLoadingEvents = `
      async function boot() {
        const sdk = window.CrazyGames.SDK;
        await sdk.init();
        sdk.game.gameplayStart();
        sdk.game.gameplayStop();
        const muted = sdk.game.settings.muteAudio;
        sdk.ad.requestAd('midgame', { adStarted: () => {}, adFinished: () => {}, adError: () => {} });
        return muted;
      }
    `;
    const missingBoth = inspectCrazyGamesSdk([
      { name: 'index.html', data: sdkHtml },
      { name: 'game.js', data: withoutLoadingEvents },
    ]);
    expect(missingBoth.mode).toBe('partial');
    expect(missingBoth.hasLoadingStart).toBe(false);
    expect(missingBoth.hasLoadingStop).toBe(false);
    expect(missingBoth.missingHooks).toEqual(['loadingStart()', 'loadingStop()']);

    const evaluatedPartial = evaluateCrazyGamesChecks({
      bytes: 1024,
      fileCount: 2,
      html: sdkHtml,
      missingFiles: [],
      entries: [
        { name: 'index.html', data: sdkHtml },
        { name: 'game.js', data: withoutLoadingEvents },
      ],
    });
    expect(evaluatedPartial.checks.find(c => c.label === 'CrazyGames SDK v3')).toMatchObject({
      tone: 'warn',
      value: 'Partial SDK v3 detected; missing {hooks}',
      vars: { hooks: 'loadingStart(), loadingStop()' },
    });

    const onlyLoadingStart = inspectCrazyGamesSdk([
      { name: 'index.html', data: sdkHtml },
      { name: 'game.js', data: `${withoutLoadingEvents}\nwindow.CrazyGames.SDK.game.loadingStart();` },
    ]);
    expect(onlyLoadingStart.mode).toBe('partial');
    expect(onlyLoadingStart.hasLoadingStart).toBe(true);
    expect(onlyLoadingStart.hasLoadingStop).toBe(false);
    expect(onlyLoadingStart.missingHooks).toEqual(['loadingStop()']);

    const complete = inspectCrazyGamesSdk([
      { name: 'index.html', data: sdkHtml },
      { name: 'cgSdk.js', data: FULL_SDK_WRAPPER },
    ]);
    expect(complete.mode).toBe('full');
    expect(complete.hasLoadingStart).toBe(true);
    expect(complete.hasLoadingStop).toBe(true);
    expect(complete.missingHooks).toEqual([]);

    const commentOnly = inspectCrazyGamesSdk([
      { name: 'index.html', data: '<!DOCTYPE html><html><body><!-- <script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script> --></body></html>' },
      { name: 'game.js', data: '// CrazyGames.SDK.init();\nconst a = 1;' },
    ]);
    expect(commentOnly.mode).toBe('basic');
    expect(commentOnly.hasLoadingStart).toBe(false);
    expect(commentOnly.hasLoadingStop).toBe(false);

    // Checking `sdk.environment === 'disabled'` alone must NOT satisfy the AdBlock fallback check.
    const envWithoutAdblock = `
      async function boot(setMuted) {
        const sdk = window.CrazyGames?.SDK;
        if (!sdk || sdk.environment === 'disabled') return;
        sdk.game.loadingStart();
        await sdk.init();
        sdk.game.loadingStop();
        setMuted(Boolean(sdk.game?.settings?.muteAudio));
        sdk.game.gameplayStart();
        sdk.game.gameplayStop();
        sdk.ad.requestAd('midgame', { adStarted: () => {}, adFinished: () => {} });
      }
    `;
    const missingAdblock = inspectCrazyGamesSdk([
      { name: 'index.html', data: sdkHtml },
      { name: 'game.js', data: envWithoutAdblock },
    ]);
    expect(missingAdblock.mode).toBe('partial');
    expect(missingAdblock.hasAdblockFallback).toBe(false);
    expect(missingAdblock.missingHooks).toContain('adError / AdBlock fallback');
    expect(missingAdblock.missingHooks).toEqual(['adError / AdBlock fallback']);

    const withAdErrorOnly = inspectCrazyGamesSdk([
      { name: 'index.html', data: sdkHtml },
      { name: 'game.js', data: envWithoutAdblock.replace('adFinished: () => {}', 'adFinished: () => {}, adError: () => {}') },
    ]);
    expect(withAdErrorOnly.mode).toBe('full');
    expect(withAdErrorOnly.hasAdblockFallback).toBe(true);
    expect(withAdErrorOnly.missingHooks).toEqual([]);
  });

  it('catches root-relative paths in inline scripts, template literals, and unlisted directories without false positives', () => {
    const htmlWithInline = [
      '<!DOCTYPE html><html><head>',
      '<img src="/images/a.png">',
      '<img src="//cdn.example.com/b.png">',
      '<img src="/motion-api/assets/x/versions/y/media">',
      '</head><body>',
      '<script>',
      "  fetch('/data/levels.json');",
      '  const spriteUrl = `/assets/${id}.png`;',
      '  const ignoredRatio = `${hp}/${maxHp}`;',
      '  const ignoredDenom = `/${total}`;',
      "  const ignoredStudio = `/motion-api/assets/${id}/media`;",
      "  const ignoredApi = '/api/games/1/play/data.json';",
      "  const ignoredNumber = '/1.5';",
      "  const ignoredSlash = '/';",
      '</script>',
      '</body></html>',
    ].join('\n');

    const detected = findCrazyGamesLeadingSlashPaths(htmlWithInline, [
      {
        name: 'game.js',
        text: [
          'const p = "/assets/sprite.png";',
          'const ok = "./assets/sprite.png";',
          'const okSkinConcat = (prefix || "") + "skins/" + skin + "/assets/" + file;',
          'const okSkinTpl = `skins/${skin}/assets/${file}`;',
          'const badLeftConcat = "/data/" + id + ".json";',
          'const unlistedFile = "/custom-dir/map.json";',
          'const rootConfig = "/config.json";',
          'const baseDir = "/unlisted-base/";',
          'const tplLevel = `/levels/stage-${n}.json`;',
          'const tplDir = `/${dir}/hero.png`;',
          'const okProtocolRel = "//cdn.example.com/lib.js";',
        ].join('\n'),
      },
    ]);

    expect(detected).toEqual([
      '/images/a.png',
      '/data/levels.json',
      '/assets/${id}.png',
      '/assets/sprite.png',
      '/data/',
      '/custom-dir/map.json',
      '/config.json',
      '/unlisted-base/',
      '/levels/stage-${n}.json',
      '/${dir}/hero.png',
    ]);

    const inlineOnlyCheck = evaluateCrazyGamesChecks({
      bytes: 2048,
      fileCount: 1,
      html: '<!DOCTYPE html><html><body><script>fetch("/data/levels.json");</script></body></html>',
      missingFiles: [],
      entries: [{ name: 'index.html', data: '<!DOCTYPE html><html><body><script>fetch("/data/levels.json");</script></body></html>' }],
    });
    expect(inlineOnlyCheck.checks.find(c => c.label === 'Relative paths')).toMatchObject({
      tone: 'fail',
      vars: { paths: '/data/levels.json' },
    });
  });

  it('scans CSS url() and @import in inline <style>, unpacked .css, and VFS-packed .css without false positives', () => {
    const htmlWithStyles = [
      '<!DOCTYPE html><html><head>',
      '<style>',
      '  /* background: url(/assets/commented-inline.png); @import "/assets/commented.css"; */',
      '  @import "/assets/theme.css";',
      '  .hero { background: url(/assets/bg.png) no-repeat center / cover; }',
      '  .ok-rel { background: url(./assets/bg.png); }',
      '  .ok-data { background: url("data:image/png;base64,iVBORw0KGgo="); }',
      '  .ok-svg { background: url("data:image/svg+xml,<svg>/*not a comment*/</svg>"); }',
      '  .ok-https { background: url(https://cdn.example.com/bg.png); }',
      '  .ok-proto { background: url(//cdn.example.com/bg.png); }',
      '  .ok-studio { background: url(/motion-api/assets/a1/versions/v1/media); }',
      '</style>',
      '</head><body style="background-image: url(\'/assets/inline-attr.png\')">',
      '<div style="background: url(./assets/ok-inline.png)"></div>',
      '</body></html>',
    ].join('\n');

    const detected = findCrazyGamesLeadingSlashPaths(htmlWithStyles, [
      {
        name: 'styles/main.css',
        text: [
          '/* @import "/assets/ignored.css"; background: url(/assets/ignored.png); */',
          '@import \'/assets/reset.css\' screen;',
          '@import url("/assets/ui.css");',
          '.card { background-image: url("/assets/card.png?v=2"); }',
          '.ok-rel { background: url(./assets/card.png); }',
          '.ok-data { background: url(data:image/png;base64,AAA); }',
          '.ok-https { background: url("https://cdn.example.com/card.png"); }',
          '.ok-proto { background: url("//cdn.example.com/card.png"); }',
        ].join('\n'),
      },
    ]);

    expect(detected).toEqual([
      '/assets/bg.png',
      '/assets/theme.css',
      '/assets/inline-attr.png',
      '/assets/ui.css',
      '/assets/card.png?v=2',
      '/assets/reset.css',
    ]);

    // Unpacked .css file fails Relative paths check.
    const unpackedCssCheck = evaluateCrazyGamesChecks({
      bytes: 2048,
      fileCount: 2,
      html: '<!DOCTYPE html><html><head><link rel="stylesheet" href="./styles/app.css"></head><body></body></html>',
      missingFiles: [],
      entries: [
        { name: 'index.html', data: '<!DOCTYPE html><html><head><link rel="stylesheet" href="./styles/app.css"></head><body></body></html>' },
        { name: 'styles/app.css', data: '@import "/assets/theme.css"; body { background: url(/assets/bg.png); }' },
      ],
    });
    expect(unpackedCssCheck.checks.find(c => c.label === 'Relative paths')).toMatchObject({
      tone: 'fail',
      vars: { paths: '/assets/bg.png, /assets/theme.css' },
    });

    // VFS-packed .css file also fails Relative paths check.
    const packedCssCheck = evaluateCrazyGamesChecks({
      bytes: 2048,
      fileCount: 2,
      html: '<!DOCTYPE html><html><body></body></html>',
      missingFiles: [],
      entries: [{ name: 'index.html', data: '<!DOCTYPE html><html><body></body></html>' }],
      packedTexts: [{ name: 'styles/vfs.css', text: 'body { background: url(/assets/vfs-bg.png); }' }],
    });
    expect(packedCssCheck.checks.find(c => c.label === 'Relative paths')).toMatchObject({
      tone: 'fail',
      vars: { paths: '/assets/vfs-bg.png' },
    });

    // Relative, data:, https://, and // URLs in CSS pass cleanly.
    const cleanCssCheck = evaluateCrazyGamesChecks({
      bytes: 2048,
      fileCount: 2,
      html: '<!DOCTYPE html><html><head><style>.a{background:url(./assets/bg.png);}</style></head><body></body></html>',
      missingFiles: [],
      entries: [
        { name: 'index.html', data: '<!DOCTYPE html><html><head><style>.a{background:url(./assets/bg.png);}</style></head><body></body></html>' },
        {
          name: 'styles/clean.css',
          data: [
            '@import "./theme.css";',
            '.a { background: url(./assets/bg.png); }',
            '.b { background: url("data:image/png;base64,AAA"); }',
            '.c { background: url(https://cdn.example.com/a.png); }',
            '.d { background: url(//cdn.example.com/b.png); }',
          ].join('\n'),
        },
      ],
    });
    expect(cleanCssCheck.checks.find(c => c.label === 'Relative paths')?.tone).toBe('ok');
  });

  it('instructs unzipping the package and uploading the unzipped folder on developer.crazygames.com/submit and keeps all 10 non-English locales synced', async () => {
    await preloadAllLocales();
    const cg = gamePublishPlatform('crazygames')!;
    const downloadStep = cg.steps[0];
    const uploadStep = cg.steps[1];
    expect(downloadStep.title.toLowerCase()).toContain('unzip');
    expect(downloadStep.why.toLowerCase()).toContain('unzip');
    expect(downloadStep.why).toContain('index.html');
    expect(uploadStep.todo[0]).toContain('crazygames.com/preview');
    expect(uploadStep.todo[0].toLowerCase()).toContain('zip');
    expect(uploadStep.todo[1]).toContain('developer.crazygames.com/submit');
    expect(uploadStep.todo[1].toLowerCase()).toContain('unzipped folder');
    expect(uploadStep.todo[1]).toContain('index.html');

    const locales = Object.keys(crazygamesUi) as Array<keyof typeof crazygamesUi>;
    expect(locales.length).toBe(10);
    const zhKeys = Object.keys(crazygamesUi['zh-CN']).sort();
    const stepStrings = [
      cg.name,
      cg.effort,
      cg.resultTitle,
      cg.resultDetail,
      cg.resultAction,
      ...cg.steps.flatMap(step => [
        step.short,
        step.title,
        step.why,
        ...step.todo,
        step.cta,
        ...(step.links ?? []).map(link => link.label),
      ]),
    ].filter((value): value is string => Boolean(value));

    for (const text of stepStrings) {
      expect(isKnownMessage(text), `unknown i18n key: "${text}"`).toBe(true);
    }

    for (const locale of locales) {
      const entries = crazygamesUi[locale] as Record<string, string>;
      expect(Object.keys(entries).sort(), locale).toEqual(zhKeys);
      for (const [key, value] of Object.entries(entries)) {
        expect(value.trim(), `${locale}: ${key}`).not.toBe('');
        const keyPlaceholders = [...key.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
        const valPlaceholders = [...value.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
        expect(valPlaceholders, `${locale}: ${key}`).toEqual(keyPlaceholders);
      }
      for (const text of stepStrings) {
        const translated = translate(locale, text);
        expect(translated.trim(), `${locale}: empty translation for "${text}"`).not.toBe('');
        if (text !== 'CrazyGames' && text !== 'QA & Upload') {
          expect(translated, `${locale}: untranslated "${text}"`).not.toBe(text);
        }
      }
    }
  });

  it('propagates VFS manifest mismatches cleanly via shared readVfsPackedEntries instead of silently ignoring them', async () => {
    const encoder = new TextEncoder();
    const brokenManifestFiles = new Map<string, Uint8Array>([
      ['index.html', encoder.encode('<!DOCTYPE html><html><body></body></html>')],
      ['_om_packs/vfs.js', encoder.encode('(function(){ var BROKEN = true; })();')],
    ]);
    await expect(readVfsPackedEntries(brokenManifestFiles)).rejects.toThrow(/Malformed VFS manifest/);
    await expect(buildCrazyGamesPackageFromLoaded('bad-vfs', {
      files: brokenManifestFiles,
      html: '<!DOCTYPE html><html><body></body></html>',
      fileCount: 2,
      missing: [],
    })).rejects.toThrow(/Malformed VFS manifest/);

    const missingPackManifest = {
      packs: [['p0.ompack', 12, 0, 0]],
      mimes: ['application/json'],
      dirs: ['data'],
      entries: [[0, 'levels.json', 0, 0, 12, 0]],
    };
    const missingPackFiles = new Map<string, Uint8Array>([
      ['_om_packs/vfs.js', encoder.encode(`var V=${JSON.stringify(missingPackManifest)};\nvar P=V.packs;`)],
    ]);
    await expect(readVfsPackedEntries(missingPackFiles)).rejects.toThrow(/Missing VFS pack _om_packs\/p0\.ompack/);
  });
});
