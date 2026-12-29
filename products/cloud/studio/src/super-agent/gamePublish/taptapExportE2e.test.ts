// @vitest-environment node
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { gameHttp, GameProjects } from '../../../../game-projects.ts';
import { AssetLibrary } from '../../../../gateway/asset-library.ts';
import { clearPublishBundleCache } from '../../../../gateway/web-publish-bundle.ts';
import {
  formatPlaytestBurstFilename,
  formatPlaytestContactSheetFilename,
  formatPlaytestEndFilename,
  formatPlaytestLabeledFilename,
  playtestAssetRelativePath,
} from '../../../../shared/playtest-screenshots.ts';
import { WorkspaceStore } from '../../../../workspace.ts';
import { buildPlatformPackage, unzipArchive } from './gamePackage';
import { buildTaptapStoreArt, type Rasterize } from './taptapStoreArt';

/** Minimal valid PNG bytes whose IHDR chunk declares `width` × `height` and distinct pixel tag. */
function makePngWithDimensions(width: number, height: number, tag: number): Buffer {
  // Build a genuine 1x1-style PNG signature + IHDR with target width/height + unique IDAT + IEND.
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', Buffer.from([tag])), chunk('IEND', Buffer.alloc(0))]);
}

function pngDimensions(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
}

/** Entry names from a zip's central directory, including directory entries. */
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

describe('TapTap /export end-to-end packaging', () => {
  it('bundles real AssetLibrary media through live HTTP /motion-api/games/:id/export into a runnable TapTap zip', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-taptap-e2e-'));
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
      // Minimal valid 1x1 PNG representing a generated AI sprite in the workspace AssetLibrary.
      const pngBytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      );
      const sourcePng = path.join(workspace, 'ai-hero.png');
      await writeFile(sourcePng, pngBytes);
      const prepared = await library.prepare(sourcePng);
      const asset = await store.lock(() => library.addLocked(prepared, {
        name: 'AI Hero Sprite',
        version: { source: 'generated', name: 'AI Hero Sprite' },
      }));
      const version = asset.versions[0];
      const mediaUrl = `/motion-api/assets/${asset.id}/versions/${version.id}/media`;

      const { game } = await games.create({
        prompt: 'Neon Castle',
        genre: 'casual',
        multiplayer: false,
      });
      await games.write(game.id, [
        {
          path: 'index.html',
          content: `<!DOCTYPE html><html><head><title>Neon Castle</title></head><body><img id="hero" src="${mediaUrl}"><script src="./game.js"></script></body></html>`,
        },
        {
          path: 'game.js',
          content: `window.HERO_SPRITE = "${mediaUrl}"; window.SFX_PATH = "/motion-api/games/${game.id}/play/assets/sfx.json";`,
        },
        {
          path: 'assets/sfx.json',
          content: '{"jump":1}',
        },
      ]);

      const requests: string[] = [];
      const realHttpFetch: typeof fetch = (input, init) => {
        const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        requests.push(raw);
        return fetch(raw.startsWith('/') ? `${origin}${raw}` : raw, init);
      };

      const pkg = await buildPlatformPackage(game.id, 'taptap', 'neon-castle', realHttpFetch, { orientation: 'portrait' });
      expect(pkg.fileName).toBe('neon-castle-taptap.zip');
      expect(pkg.checks.some(check => check.tone === 'fail')).toBe(false);
      expect(requests).toEqual([
        `/motion-api/games/${encodeURIComponent(game.id)}/export`,
        `/motion-api/games/${encodeURIComponent(game.id)}/files`,
      ]);

      const names = await zipEntryNames(pkg.blob);
      expect(names[0]).toBe('neon-castle/');
      const extracted = await unzipArchive(new Uint8Array(await pkg.blob.arrayBuffer()));
      const expectedAssetPath = `neon-castle/_shared-assets/${asset.id}-${version.id}.png`;
      expect(extracted.has('neon-castle/index.html')).toBe(true);
      expect(extracted.has('neon-castle/game.js')).toBe(true);
      expect(extracted.has('neon-castle/assets/sfx.json')).toBe(true);
      expect(extracted.has(expectedAssetPath)).toBe(true);
      expect(Buffer.from(extracted.get(expectedAssetPath)!)).toEqual(pngBytes);

      // Export-injected offline launchers and game.json must not leak into the TapTap zip.
      for (const excluded of ['serve.mjs', 'Start-Mac.command', 'Start-Windows.bat', 'PLAY-README.txt', 'game.json']) {
        expect(extracted.has(`neon-castle/${excluded}`)).toBe(false);
      }

      const decoder = new TextDecoder('utf-8');
      const html = decoder.decode(extracted.get('neon-castle/index.html')!);
      const js = decoder.decode(extracted.get('neon-castle/game.js')!);
      expect(html).not.toContain('/motion-api/assets/');
      expect(html).toContain(`./_shared-assets/${asset.id}-${version.id}.png`);
      expect(js).not.toContain('/motion-api/assets/');
      expect(js).not.toContain('/motion-api/games/');
      expect(js).toContain(`./_shared-assets/${asset.id}-${version.id}.png`);
      expect(js).toContain('./assets/sfx.json');

      // If the game ships its own serve.mjs, it stays while the other 3 generated launchers are stripped.
      await games.write(game.id, [{ path: 'serve.mjs', content: '// custom game script\n' }]);
      clearPublishBundleCache();
      const withCustomServe = await buildPlatformPackage(game.id, 'taptap', 'neon-castle', realHttpFetch, { orientation: 'portrait' });
      const customExtracted = await unzipArchive(new Uint8Array(await withCustomServe.blob.arrayBuffer()));
      expect(decoder.decode(customExtracted.get('neon-castle/serve.mjs')!)).toBe('// custom game script\n');
      expect(customExtracted.has('neon-castle/Start-Mac.command')).toBe(false);
      expect(customExtracted.has('neon-castle/Start-Windows.bat')).toBe(false);
      expect(customExtracted.has('neon-castle/PLAY-README.txt')).toBe(false);

      // If a referenced AI asset does not exist in AssetLibrary, preflight catches the leftover Studio URL.
      const missingMediaUrl = '/motion-api/assets/missing_asset/versions/v999/media';
      await games.write(game.id, [
        {
          path: 'game.js',
          content: `window.HERO_SPRITE = "${mediaUrl}"; window.BROKEN = "${missingMediaUrl}";`,
        },
      ]);
      clearPublishBundleCache();
      const brokenPkg = await buildPlatformPackage(game.id, 'taptap', 'neon-castle', realHttpFetch, { orientation: 'portrait' });
      expect(brokenPkg.checks.find(check => check.label === 'Local files')).toMatchObject({
        tone: 'fail',
        vars: { count: 1, files: missingMediaUrl },
      });

      // Crossing the 40-file VFS threshold triggers real optimizeGamePublishBundle packing into
      // `_om_packs/vfs.js` + `p*.ompack`; verify the real VFS scanner catches unresolved Studio
      // URLs inside packed JSON files and passes once every asset resolves.
      const vfsMissingUrl = '/motion-api/assets/vfs_missing/versions/v7/media';
      const vfsFiles = Array.from({ length: 42 }, (_, idx) => ({
        path: `levels/level-${String(idx + 1).padStart(2, '0')}.json`,
        content: idx === 41
          ? JSON.stringify({ id: idx + 1, sprite: vfsMissingUrl })
          : JSON.stringify({ id: idx + 1, sprite: mediaUrl }),
      }));
      await games.write(game.id, [
        { path: 'game.js', content: `window.HERO_SPRITE = "${mediaUrl}";` },
        ...vfsFiles,
      ]);
      clearPublishBundleCache();
      const vfsBrokenPkg = await buildPlatformPackage(game.id, 'taptap', 'neon-castle', realHttpFetch, { orientation: 'portrait' });
      const vfsExtracted = await unzipArchive(new Uint8Array(await vfsBrokenPkg.blob.arrayBuffer()));
      expect(vfsExtracted.has('neon-castle/_om_packs/vfs.js')).toBe(true);
      expect([...vfsExtracted.keys()].some(key => key.startsWith('neon-castle/_om_packs/') && key.endsWith('.ompack'))).toBe(true);
      expect(vfsExtracted.has('neon-castle/levels/level-42.json')).toBe(false);
      expect(vfsBrokenPkg.checks.find(check => check.label === 'Local files')).toMatchObject({
        tone: 'fail',
        vars: { count: 1, files: vfsMissingUrl },
      });

      await games.write(game.id, [
        { path: 'levels/level-42.json', content: JSON.stringify({ id: 42, sprite: mediaUrl }) },
      ]);
      clearPublishBundleCache();
      const vfsCleanPkg = await buildPlatformPackage(game.id, 'taptap', 'neon-castle', realHttpFetch, { orientation: 'portrait' });
      expect(vfsCleanPkg.checks.some(check => check.tone === 'fail')).toBe(false);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      await rm(workspace, { recursive: true, force: true });
    }
  });

  it('builds TapTap store art over live HTTP /games/:id, /files, cover, and playtest PNGs while skipping contact sheets', async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), 'opengame-taptap-store-e2e-'));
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

    vi.stubGlobal('location', new URL(origin));
    try {
      const { game } = await games.create({
        prompt: 'Starlight Runner',
        genre: 'casual',
        multiplayer: false,
        orientation: 'landscape',
      });
      const { dir } = await games.locate(game.id);
      await mkdir(path.join(dir, 'assets/playtests'), { recursive: true });
      const coverBytes = makePngWithDimensions(1920, 1080, 1);
      const shot1Bytes = makePngWithDimensions(1280, 720, 11);
      const shot2Bytes = makePngWithDimensions(1280, 720, 22);
      const shot3Bytes = makePngWithDimensions(1280, 720, 33);
      const burstBytes = makePngWithDimensions(1280, 720, 44);
      const endBytes = makePngWithDimensions(1280, 720, 55);
      const sheetBytes = makePngWithDimensions(2560, 720, 99);
      const room = 'test-550e8400-e29b-41d4-a716-446655440000';
      await writeFile(path.join(dir, 'assets/cover.png'), coverBytes);
      await writeFile(
        path.join(dir, playtestAssetRelativePath(formatPlaytestContactSheetFilename({ room, clientNumber: 1, token: 'aaaabbbb' }))),
        sheetBytes,
      );
      await writeFile(
        path.join(dir, playtestAssetRelativePath(formatPlaytestBurstFilename({ room, clientNumber: 1, baseLabel: 'combo', frameNumber: 1, token: '66667777' }))),
        burstBytes,
      );
      await writeFile(
        path.join(dir, playtestAssetRelativePath(formatPlaytestEndFilename({ room, clientNumber: 1, uuid: '12345678-1234-4123-8123-123456789abc' }))),
        endBytes,
      );
      await writeFile(
        path.join(dir, playtestAssetRelativePath(formatPlaytestLabeledFilename({ room, clientNumber: 1, label: 'start', token: '11112222' }))),
        shot1Bytes,
      );
      await writeFile(
        path.join(dir, playtestAssetRelativePath(formatPlaytestLabeledFilename({ room, clientNumber: 1, label: 'mid', token: '33334444' }))),
        shot2Bytes,
      );
      await writeFile(
        path.join(dir, playtestAssetRelativePath(formatPlaytestLabeledFilename({ room, clientNumber: 1, label: 'boss', token: '55556666' }))),
        shot3Bytes,
      );
      await games.updateMeta(game.id, {
        title: 'Starlight Runner',
        description: 'Dash across orbital rings and dodge plasma beams.',
        cover: 'assets/cover.png',
        i18n: {
          'zh-CN': {
            title: '星光跑酷',
            description: '穿越轨道环并躲避等离子射线。',
          },
        },
      });

      const requests: string[] = [];
      const realHttpFetch: typeof fetch = (input, init) => {
        const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        requests.push(raw);
        return fetch(raw.startsWith('/') ? `${origin}${raw}` : raw, init);
      };

      const promoOptions: Array<{ promoTitle?: string } | undefined> = [];
      const rasterize: Rasterize = async (_src, width, height, type, _quality, options) => {
        if (width === 1920 && height === 1080) promoOptions.push(options);
        return new Blob([makePngWithDimensions(width, height, width === 512 ? 41 : 42)], { type });
      };

      const store = await buildTaptapStoreArt({
        gameId: game.id,
        gameTitle: 'Starlight Runner',
        orientation: 'landscape',
        locale: 'zh-CN',
        slug: 'starlight-runner',
        fetchImpl: realHttpFetch,
        decode: async blob => {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const dims = pngDimensions(bytes);
          return { ...dims, close() {} } as ImageBitmap;
        },
        rasterize,
        iconEdges: async () => 'art',
      });

      expect(requests).toContain(`/motion-api/games/${encodeURIComponent(game.id)}`);
      expect(requests).toContain(`/motion-api/games/${encodeURIComponent(game.id)}/files`);
      expect(requests.some(url => url.includes('-sheet-'))).toBe(false);
      expect(promoOptions).toEqual([{ promoTitle: '星光跑酷' }]);
      expect(store.screenshots).toEqual({
        required: 3,
        included: 3,
        missing: 0,
        files: ['screenshot-1.png', 'screenshot-2.png', 'screenshot-3.png'],
      });
      expect(store.gaps).toEqual([]);
      expect(store.checks.find(c => c.label === 'Name on the 16:9 image')).toMatchObject({
        value: 'Rendered “{title}” on the 1920 × 1080 image with no extra slogans',
        vars: { title: '星光跑酷' },
        tone: 'ok',
      });
      expect(store.checks.some(check => check.tone === 'fail')).toBe(false);

      const extracted = await unzipArchive(new Uint8Array(await store.blob.arrayBuffer()));
      expect([...extracted.keys()].sort()).toEqual([
        'icon-512.png',
        'promo-1920x1080.jpg',
        'screenshot-1.png',
        'screenshot-2.png',
        'screenshot-3.png',
        'store-text.txt',
      ]);
      expect(Buffer.from(extracted.get('screenshot-1.png')!)).toEqual(shot3Bytes);
      expect(Buffer.from(extracted.get('screenshot-2.png')!)).toEqual(shot2Bytes);
      expect(Buffer.from(extracted.get('screenshot-3.png')!)).toEqual(shot1Bytes);

      // Known box-art cover (`cover.webp`): NEVER substitutes a gameplay screenshot as the 16:9 key art
      // (TapTap rules forbid screenshots/collages for 16:9 key art). Keeps the box-art cover without drawing
      // a second title and warns honestly, both when playtest shots exist and when none exist.
      const boxArtCoverBytes = makePngWithDimensions(1920, 1080, 88);
      await writeFile(path.join(dir, 'cover.webp'), boxArtCoverBytes);
      await games.updateMeta(game.id, { cover: 'cover.webp' });

      const promoSources: Array<{ tag: number; promoTitle?: string }> = [];
      const boxArtRasterize: Rasterize = async (src, width, height, type, _quality, options) => {
        if (width === 1920 && height === 1080) {
          promoSources.push({ tag: (src as unknown as { tag: number }).tag, promoTitle: options?.promoTitle });
        }
        return new Blob([makePngWithDimensions(width, height, width === 512 ? 41 : 42)], { type });
      };
      const tagDecode = async (blob: Blob) => {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const dims = pngDimensions(bytes);
        // IDAT payload byte sits right after signature(8) + IHDR(25) + IDAT length/type(8) = offset 41.
        return { ...dims, tag: bytes[41] ?? 0, close() {} } as unknown as ImageBitmap;
      };

      const withPlaytestShots = await buildTaptapStoreArt({
        gameId: game.id,
        gameTitle: 'Starlight Runner',
        orientation: 'landscape',
        locale: 'zh-CN',
        slug: 'starlight-runner',
        fetchImpl: realHttpFetch,
        decode: tagDecode,
        rasterize: boxArtRasterize,
        iconEdges: async () => 'art',
      });
      // Box-art cover (tag 88) is preserved with no second title overlay — never replaced by playtest shot (tag 33).
      expect(withPlaytestShots.screenshots.included).toBe(3);
      expect(promoSources).toEqual([{ tag: 88, promoTitle: undefined }]);
      expect(withPlaytestShots.checks.find(c => c.label === 'Name on the 16:9 image')).toMatchObject({
        value: 'Kept the box-art cover without adding a second title; check that it shows “{title}” cleanly with no extra slogans',
        vars: { title: '星光跑酷' },
        tone: 'warn',
        notice: true,
      });
      expect(withPlaytestShots.gaps).toContainEqual({
        item: 'promo',
        reason: expect.stringContaining('skipped drawing a second title'),
      });

      // Remove playtest frames so only box-art `cover.webp` remains -> same box-art behavior + screenshot gap.
      await rm(path.join(dir, 'assets/playtests'), { recursive: true, force: true });
      promoSources.length = 0;
      const boxArtOnly = await buildTaptapStoreArt({
        gameId: game.id,
        gameTitle: 'Starlight Runner',
        orientation: 'landscape',
        locale: 'zh-CN',
        slug: 'starlight-runner',
        fetchImpl: realHttpFetch,
        decode: tagDecode,
        rasterize: boxArtRasterize,
        iconEdges: async () => 'art',
      });
      expect(promoSources).toEqual([{ tag: 88, promoTitle: undefined }]);
      expect(boxArtOnly.checks.find(c => c.label === 'Name on the 16:9 image')).toMatchObject({
        tone: 'warn',
        notice: true,
      });
      expect(boxArtOnly.gaps).toContainEqual({
        item: 'promo',
        reason: expect.stringContaining('skipped drawing a second title'),
      });
    } finally {
      vi.unstubAllGlobals();
      await new Promise<void>(resolve => server.close(() => resolve()));
      await rm(workspace, { recursive: true, force: true });
    }
  });
});
