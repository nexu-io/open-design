// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { readProjectZip } from '../../../../shared/project-zip';
import { buildGamePublishOpenInput } from './gamePublishEntry';
import { gamePublishActions, gamePublishSessionFor, resetGamePublishStore } from './gamePublishStore';
import { consumeSuperAgentHandoff } from '../../motion/superAgentHandoff';

import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  classifyGameScreenshotPath,
  formatPlaytestBurstFilename,
  formatPlaytestContactSheetFilename,
  formatPlaytestEndFilename,
  formatPlaytestLabeledFilename,
  playtestAssetRelativePath,
  prioritizeGameScreenshotPaths,
} from '../../../../shared/playtest-screenshots';
import { validProperties } from '../../../../tracking/core.ts';
import { gamePublishPlatforms, studioEvents } from '../../../../tracking/events.ts';
import { buildPlatformPackage, taptapFolderName, unzipArchive, zipStore } from './gamePackage';
import { ENABLED_PUBLISH_PLATFORMS, GAME_PUBLISH_PLATFORMS, gamePublishPlatform } from './platforms';
import { buildTaptapStoreArt, classifyEdge, coverCrop, isKnownBoxArtCover, pickGameText, screenshotSize, taptapTitleProblem, type Rasterize } from './taptapStoreArt';

const loaded = { html: '<!DOCTYPE html><html><head><title>t</title></head><body><canvas></canvas></body></html>', inlined: 1, missing: [] };

/** Entry names from a stored zip's central directory. */
async function zipNames(blob: Blob): Promise<string[]> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const end = bytes.length - 22;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const names: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const nameLength = view.getUint16(at + 28, true);
    names.push(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)));
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return names;
}

describe('TapTap publishing', () => {
  it('lists TapTap after the other China mini game platforms and keeps tracking ids in sync', () => {
    expect(ENABLED_PUBLISH_PLATFORMS.slice(0, 4)).toEqual(['wechat', 'douyin-minigame', 'qq', 'taptap']);
    expect([...gamePublishPlatforms].sort()).toEqual(GAME_PUBLISH_PLATFORMS.map(platform => platform.id).sort());
    const taptap = gamePublishPlatform('taptap')!;
    expect(taptap.steps.map(step => step.packageTarget ?? step.kind ?? 'guide')).toEqual(['guide', 'taptap', 'taptap-store', 'guide', 'guide']);
    expect(taptap.steps.flatMap(step => step.links ?? []).every(link => link.href.startsWith('https://developer.taptap.cn/'))).toBe(true);
  });

  it('never describes a running Agent in the TapTap steps, because the user may only be reading them', () => {
    const taptap = gamePublishPlatform('taptap')!;
    const copy = taptap.steps.flatMap(step => [step.title, step.why, ...step.todo]);
    const aboutAgent = copy.filter(line => /\bAgent\b/.test(line));
    expect(aboutAgent).toHaveLength(4);
    for (const line of aboutAgent) expect(line).toMatch(/[Ii]f the Agent is publishing for you|If publishing without the Agent/);
  });

  it('puts the whole game directory inside one top-level folder, as TapTap requires', async () => {
    const disk: Record<string, string> = {
      'index.html': '<!DOCTYPE html><html><head><title>t</title></head><body><script src="cocos-js/cc.js"></script></body></html>',
      'cocos-js/cc.js': 'x'.repeat(400),
      'assets/main/index.js': 'y',
      'game.json': '{}',
    };
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: Object.keys(disk).map(path => ({ path })) }));
      const rel = decodeURIComponent(url.split('/play/')[1] ?? '');
      return rel in disk ? new Response(disk[rel]) : new Response('', { status: 404 });
    };
    const zip = await buildPlatformPackage('g1', 'taptap', 'sling-castle', fetchMock, { orientation: 'portrait' });
    expect(zip.fileName).toBe('sling-castle-taptap.zip');
    const names = await zipNames(zip.blob);
    expect(names[0]).toBe('sling-castle/');
    expect(names.slice(1).sort()).toEqual(['sling-castle/assets/main/index.js', 'sling-castle/cocos-js/cc.js', 'sling-castle/index.html']);
    expect(zip.limitBytes).toBeUndefined();
    expect(zip.checks.find(check => check.label === 'Entry')).toMatchObject({ vars: { folder: 'sling-castle' }, tone: 'ok' });
    expect(zip.checks.find(check => check.label === 'Screen orientation')).toMatchObject({ value: 'Portrait: choose portrait when uploading', tone: 'ok' });
    expect(zip.checks.some(check => check.tone === 'fail')).toBe(false);
    const unknown = await buildPlatformPackage('g1', 'taptap', 'g', fetchMock);
    expect(unknown.checks.find(check => check.label === 'Screen orientation')?.tone).toBe('warn');
    // Other platforms keep index.html at the root.
    expect((await zipNames((await buildPlatformPackage('g1', 'itch', 'g', fetchMock)).blob))).toContain('index.html');
  });

  it('prefers /export for TapTap zips so _shared-assets are bundled and offline helpers are stripped', async () => {
    const assetBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const exportZip = zipStore([
      { name: 'index.html', data: '<!DOCTYPE html><html><head><title>Neon</title></head><body><img src="./_shared-assets/hero-v1.png"></body></html>' },
      { name: '_shared-assets/hero-v1.png', data: assetBytes },
      { name: 'serve.mjs', data: "console.log('Game server running at ' + url);" },
      { name: 'Start-Mac.command', data: '#!/bin/bash\nnode serve.mjs --open\n' },
      { name: 'Start-Windows.bat', data: '@echo off\r\nnode serve.mjs --open\r\n' },
      { name: 'PLAY-README.txt', data: 'Play this game locally\n======================\nBrowsers block ES modules\n' },
    ]);
    const fetchMock: typeof fetch = async input => {
      const url = String(input);
      if (url.endsWith('/export')) return new Response(exportZip, { headers: { 'content-type': 'application/zip' } });
      if (url.endsWith('/files')) return new Response(JSON.stringify({ files: [{ path: 'index.html' }] }));
      throw new Error(`Unexpected raw fetch: ${url}`);
    };
    const pkg = await buildPlatformPackage('g-export', 'taptap', 'neon-hero', fetchMock, { orientation: 'portrait' });
    expect(pkg.checks.some(check => check.tone === 'fail')).toBe(false);
    expect(await zipNames(pkg.blob)).toEqual([
      'neon-hero/',
      'neon-hero/index.html',
      'neon-hero/_shared-assets/hero-v1.png',
    ]);
    const extracted = await unzipArchive(new Uint8Array(await pkg.blob.arrayBuffer()));
    expect(extracted.get('neon-hero/_shared-assets/hero-v1.png')).toEqual(assetBytes);
  });

  it('keeps the zip folder name ASCII', () => {
    expect(taptapFolderName('game-1a2b3c4d')).toBe('game-1a2b3c4d');
    expect(taptapFolderName('a.b c')).toBe('a-b-c');
    expect(taptapFolderName('---')).toBe('game');
  });

  it('flags symbols TapTap does not allow in a game name', () => {
    expect(taptapTitleProblem('弹弓城堡 · 守护者！')).toEqual([]);
    expect(taptapTitleProblem('Sling Castle: Rise (2)')).toEqual([':', '(', ')']);
  });

  it('centre-crops the cover into each size', () => {
    expect(coverCrop(1280, 720, 512, 512)).toEqual({ sx: 280, sy: 0, sw: 720, sh: 720 });
    expect(coverCrop(1280, 720, 1920, 1080)).toEqual({ sx: 0, sy: 0, sw: 1280, sh: 720 });
    expect(screenshotSize('portrait')).toEqual({ width: 720, height: 1280 });
    expect(screenshotSize(undefined)).toEqual({ width: 1280, height: 720 });
  });

  it('prefers the viewer locale, then Chinese, for the store text', () => {
    const card = { title: 'Sling Castle', description: 'Knock it down.', i18n: { 'zh-CN': { title: '弹弓城堡', description: '把城堡打下来。' } } };
    expect(pickGameText(card, 'ja', 'x')).toEqual({ title: '弹弓城堡', description: '把城堡打下来。' });
    expect(pickGameText({ description: '' }, 'en', 'Fallback')).toEqual({ title: 'Fallback', description: '' });
  });

  it('builds the icon, 16:9 image and store text from the game cover', async () => {
    let orientation = 'landscape';
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === '/motion-api/games/g1') return new Response(JSON.stringify({ title: 'Sling Castle', description: '', cover: '/api/games/g1/play/assets/cover.png', orientation }));
      if (url === '/motion-api/games/g1/play/assets/cover.png') return new Response(new Blob(['png']));
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    const sizes: string[] = [];
    const rasterize: Rasterize = async (_source, width, height, type) => { sizes.push(`${width}x${height} ${type}`); return new Blob([new Uint8Array(1000)], { type }); };
    const result = await buildTaptapStoreArt({
      gameId: 'g1', gameTitle: 'Studio title', slug: 'sling-castle', fetchImpl, rasterize,
      decode: async () => ({ width: 1280, height: 720, close() {} }) as ImageBitmap,
      iconEdges: async () => 'art',
    });
    expect(sizes).toEqual(['512x512 image/png', '1920x1080 image/jpeg']);
    expect(result.fileName).toBe('sling-castle-taptap-store-art.zip');
    expect(await zipNames(result.blob)).toEqual(['icon-512.png', 'promo-1920x1080.jpg', 'store-text.txt']);
    const tone = (label: string) => result.checks.find(check => check.label === label)?.tone;
    expect(tone('Icon')).toBe('ok');
    expect(tone('16:9 image')).toBe('ok');
    expect(result.checks.find(check => check.label === 'Name on the 16:9 image')).toMatchObject({
      value: 'Rendered “{title}” on the 1920 × 1080 image with no extra slogans',
      vars: { title: 'Sling Castle' },
      tone: 'ok',
    });
    expect(tone('Cover')).toBe('warn');
    expect(tone('Game name')).toBe('ok');
    expect(tone('Description')).toBe('warn');
    expect(result.checks.find(check => check.label === 'Screenshots')).toMatchObject({
      value: 'Missing {missing} of {count} gameplay screenshots ({width} × {height} minimum); the Agent captures them in the conversation',
      vars: { missing: 3, count: 3, width: 1280, height: 720 },
      tone: 'warn',
      notice: true,
    });
    expect(result.screenshots).toEqual({ required: 3, included: 0, missing: 3, files: [] });
    expect(result.gaps).toContainEqual({
      item: 'screenshots',
      missingCount: 3,
      reason: expect.stringContaining('1280×720'),
    });
    // Every reminder the user must act on is shown under the ready package.
    expect(result.checks.filter(check => check.tone === 'warn').every(check => check.notice)).toBe(true);

    // Portrait: missing screenshots report 720×1280 minimum size explicitly.
    orientation = 'portrait';
    const portrait = await buildTaptapStoreArt({
      gameId: 'g1', gameTitle: 'Studio title', slug: 'sling-castle', fetchImpl, rasterize,
      decode: async () => ({ width: 720, height: 1280, close() {} }) as ImageBitmap,
      iconEdges: async () => 'art',
    });
    expect(portrait.checks.find(check => check.label === 'Screenshots')).toMatchObject({
      value: 'Missing {missing} of {count} gameplay screenshots ({width} × {height} minimum); the Agent captures them in the conversation',
      vars: { missing: 3, count: 3, width: 720, height: 1280 },
      tone: 'warn',
      notice: true,
    });
    expect(portrait.gaps).toContainEqual({
      item: 'screenshots',
      missingCount: 3,
      reason: expect.stringContaining('720×1280'),
    });
  });

  it('draws only the localized game name on the 1920×1080 promo canvas and enforces < 2 MB JPEG compression', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === '/motion-api/games/g-canvas') {
        return new Response(JSON.stringify({
          title: 'Neon Castle',
          description: 'Defend the neon gate.',
          cover: '/api/games/g-canvas/play/assets/cover.png',
          orientation: 'landscape',
          i18n: { 'zh-CN': { title: '霓虹城堡', description: '守住霓虹城门。' } },
        }));
      }
      if (url === '/motion-api/games/g-canvas/play/assets/cover.png') return new Response(new Blob(['cover']));
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const canvases: Array<{ width: number; height: number; drawImageCalls: number; gradients: number; fillRectCalls: number; strokeTexts: string[]; fillTexts: string[]; qualities: number[] }> = [];
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const origToBlob = HTMLCanvasElement.prototype.toBlob;

    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string) {
      if (kind !== '2d') return origGetContext.call(this, kind);
      const record = { width: this.width, height: this.height, drawImageCalls: 0, gradients: 0, fillRectCalls: 0, strokeTexts: [] as string[], fillTexts: [] as string[], qualities: [] as number[] };
      canvases.push(record);
      return {
        imageSmoothingQuality: 'high',
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        lineJoin: 'miter',
        strokeStyle: '',
        fillStyle: '',
        lineWidth: 1,
        shadowColor: '',
        shadowBlur: 0,
        shadowOffsetX: 0,
        shadowOffsetY: 0,
        save() {},
        restore() {},
        drawImage() { record.drawImageCalls += 1; },
        createLinearGradient() {
          record.gradients += 1;
          return { addColorStop() {} };
        },
        fillRect() { record.fillRectCalls += 1; },
        measureText(text: string) { return { width: text.length * 80 }; },
        strokeText(text: string) { record.strokeTexts.push(text); },
        fillText(text: string) { record.fillTexts.push(text); },
      } as unknown as CanvasRenderingContext2D;
    } as typeof HTMLCanvasElement.prototype.getContext;

    HTMLCanvasElement.prototype.toBlob = function (this: HTMLCanvasElement, cb: BlobCallback, type?: string, quality?: number) {
      const target = canvases.findLast(c => c.width === this.width && c.height === this.height);
      if (target && typeof quality === 'number') target.qualities.push(quality);
      // Simulate JPEG > 2 MB at quality 0.9 so underLimit steps down to 0.8 (< 2 MB).
      const size = type === 'image/jpeg' && (quality ?? 1) >= 0.9 ? 2_300_000 : 120_000;
      cb(new Blob([new Uint8Array(size)], { type: type ?? 'image/png' }));
    };

    try {
      const result = await buildTaptapStoreArt({
        gameId: 'g-canvas',
        gameTitle: 'Fallback Title',
        slug: 'neon-castle',
        locale: 'zh-CN',
        fetchImpl,
        decode: async () => ({ width: 1920, height: 1080, close() {} }) as ImageBitmap,
        iconEdges: async () => 'art',
      });

      const iconCanvases = canvases.filter(c => c.width === 512 && c.height === 512);
      const promoCanvases = canvases.filter(c => c.width === 1920 && c.height === 1080);
      expect(iconCanvases).toHaveLength(1);
      expect(iconCanvases[0]!.fillTexts).toEqual([]);
      expect(promoCanvases).toHaveLength(2);
      expect(promoCanvases[0]!.gradients).toBe(1);
      expect(promoCanvases[0]!.fillRectCalls).toBeGreaterThanOrEqual(2);
      expect(promoCanvases[0]!.strokeTexts).toEqual(['霓虹城堡']);
      expect(promoCanvases[0]!.fillTexts).toEqual(['霓虹城堡']);
      expect(promoCanvases.flatMap(c => c.qualities)).toEqual([0.9, 0.8]);

      const extracted = await unzipArchive(new Uint8Array(await result.blob.arrayBuffer()));
      expect(extracted.get('icon-512.png')?.length).toBe(120_000);
      expect(extracted.get('promo-1920x1080.jpg')?.length).toBe(120_000);
      expect(result.checks.find(c => c.label === '16:9 image')).toMatchObject({ tone: 'ok' });
      expect(result.checks.find(c => c.label === 'Name on the 16:9 image')).toMatchObject({
        tone: 'ok',
        vars: { title: '霓虹城堡' },
      });
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      HTMLCanvasElement.prototype.toBlob = origToBlob;
    }
  });

  it('packs valid gameplay screenshots from /files, skips contact sheets/duplicates/wrong orientation, compresses >2MB PNGs, and reports partial gaps', async () => {
    const startBytes = new Uint8Array([1, 2, 3, 4]);
    const bigMidBytes = new Uint8Array(2_200_000).fill(7);
    const bossBytes = new Uint8Array([9, 8, 7, 6]);
    const tinyBytes = new Uint8Array([5, 5, 5]);
    const portraitBytes = new Uint8Array([6, 6, 6]);
    const sheetBytes = new Uint8Array([4, 4, 4]);

    const filesPayload = {
      files: [
        { path: 'index.html', bytes: 100 },
        { path: 'assets/cover.png', bytes: 500 },
        { path: 'assets/playtests/room1-1-sheet-11112222.png', bytes: sheetBytes.length },
        { path: 'assets/playtests/room1-1-tiny-33334444.png', bytes: tinyBytes.length },
        { path: 'assets/playtests/room1-1-portrait-55556666.png', bytes: portraitBytes.length },
        { path: 'assets/playtests/room1-1-a_start-77778888.png', bytes: startBytes.length },
        { path: 'assets/playtests/room1-1-b_mid-9999aaaa.png', bytes: bigMidBytes.length },
        { path: 'assets/playtests/room1-1-c_dup-bbbbcccc.png', bytes: startBytes.length },
        { path: 'assets/playtests/room1-1-d_boss-ddddeeee.png', bytes: bossBytes.length },
      ],
    };

    const byUrl: Record<string, Uint8Array> = {
      '/motion-api/games/g-shots/play/assets/cover.png': new Uint8Array([10, 11]),
      '/motion-api/games/g-shots/play/assets/playtests/room1-1-sheet-11112222.png': sheetBytes,
      '/motion-api/games/g-shots/play/assets/playtests/room1-1-tiny-33334444.png': tinyBytes,
      '/motion-api/games/g-shots/play/assets/playtests/room1-1-portrait-55556666.png': portraitBytes,
      '/motion-api/games/g-shots/play/assets/playtests/room1-1-a_start-77778888.png': startBytes,
      '/motion-api/games/g-shots/play/assets/playtests/room1-1-b_mid-9999aaaa.png': bigMidBytes,
      '/motion-api/games/g-shots/play/assets/playtests/room1-1-c_dup-bbbbcccc.png': startBytes,
      '/motion-api/games/g-shots/play/assets/playtests/room1-1-d_boss-ddddeeee.png': bossBytes,
    };

    const fetchedUrls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      fetchedUrls.push(url);
      if (url === '/motion-api/games/g-shots') {
        return new Response(JSON.stringify({ title: 'Castle Dash', description: 'Fast action.', orientation: 'landscape' }));
      }
      if (url === '/motion-api/games/g-shots/files') {
        return new Response(JSON.stringify(filesPayload));
      }
      const payload = byUrl[url];
      return payload ? new Response(new Blob([payload], { type: 'image/png' })) : new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const decode = async (blob: Blob) => {
      const buf = new Uint8Array(await blob.arrayBuffer());
      if (buf.length === tinyBytes.length && buf[0] === 5) return { width: 800, height: 600, close() {} } as ImageBitmap;
      if (buf.length === portraitBytes.length && buf[0] === 6) return { width: 720, height: 1280, close() {} } as ImageBitmap;
      if (buf.length === bossBytes.length && buf[0] === 9) return { width: 1920, height: 1080, close() {} } as ImageBitmap;
      return { width: 1280, height: 720, close() {} } as ImageBitmap;
    };
    const rasterize: Rasterize = async (_src, width, height, type, quality) => {
      const size = type === 'image/jpeg' && width === 1280 && (quality ?? 1) >= 0.9 ? 2_100_000 : 80_000;
      return new Blob([new Uint8Array(size)], { type });
    };

    const full = await buildTaptapStoreArt({
      gameId: 'g-shots',
      gameTitle: 'Castle Dash',
      orientation: 'landscape',
      slug: 'castle-dash',
      fetchImpl,
      decode,
      rasterize,
      iconEdges: async () => 'art',
    });

    expect(fetchedUrls.some(url => url.includes('-sheet-'))).toBe(false);
    expect(await zipNames(full.blob)).toEqual([
      'icon-512.png',
      'promo-1920x1080.jpg',
      'screenshot-1.png',
      'screenshot-2.jpg',
      'screenshot-3.png',
      'store-text.txt',
    ]);
    const extracted = await unzipArchive(new Uint8Array(await full.blob.arrayBuffer()));
    expect(extracted.get('screenshot-1.png')).toEqual(startBytes);
    expect(extracted.get('screenshot-2.jpg')?.length).toBe(80_000);
    expect(extracted.get('screenshot-3.png')).toEqual(bossBytes);
    expect(full.screenshots).toEqual({
      required: 3,
      included: 3,
      missing: 0,
      files: ['screenshot-1.png', 'screenshot-2.jpg', 'screenshot-3.png'],
    });
    expect(full.gaps).toEqual([]);
    expect(full.checks.find(c => c.label === 'Screenshots')).toMatchObject({
      tone: 'ok',
      vars: { included: 3, count: 3, width: 1280, height: 720 },
    });
    const storeTxt = new TextDecoder().decode(extracted.get('store-text.txt')!);
    expect(storeTxt).toContain('screenshot-1.png');
    expect(storeTxt).toContain('screenshot-3.png');

    // Partial case: only 1 valid screenshot exists -> packs screenshot-1.png and flags 2 missing.
    filesPayload.files = [
      { path: 'assets/cover.png', bytes: 500 },
      { path: 'assets/playtests/room1-1-a_start-77778888.png', bytes: startBytes.length },
    ];
    const partial = await buildTaptapStoreArt({
      gameId: 'g-shots',
      gameTitle: 'Castle Dash',
      orientation: 'landscape',
      slug: 'castle-dash',
      fetchImpl,
      decode,
      rasterize,
      iconEdges: async () => 'art',
    });
    expect(await zipNames(partial.blob)).toEqual(['icon-512.png', 'promo-1920x1080.jpg', 'screenshot-1.png', 'store-text.txt']);
    expect(partial.screenshots).toEqual({ required: 3, included: 1, missing: 2, files: ['screenshot-1.png'] });
    expect(partial.gaps).toContainEqual({
      item: 'screenshots',
      missingCount: 2,
      reason: expect.stringContaining('Missing 2 of 3'),
    });
    expect(partial.checks.find(c => c.label === 'Screenshots')).toMatchObject({
      tone: 'warn',
      notice: true,
      vars: { included: 1, count: 3, missing: 2, width: 1280, height: 720 },
    });
  });

  it('propagates auto-detected portrait orientation to store-text.txt, gaps, and screenshot checks when orientation is omitted', async () => {
    const p1 = new Uint8Array([11, 22, 33]);
    const p2 = new Uint8Array([44, 55, 66]);
    const p3 = new Uint8Array([77, 88, 99]);
    let filesList = [
      { path: 'assets/cover.png', bytes: 100 },
      { path: playtestAssetRelativePath(formatPlaytestLabeledFilename({ room: 'run-p', clientNumber: 1, label: 'a', token: '11112222' })), bytes: p1.length },
    ];
    const byName: Record<string, Uint8Array> = {
      [formatPlaytestLabeledFilename({ room: 'run-p', clientNumber: 1, label: 'a', token: '11112222' })]: p1,
      [formatPlaytestLabeledFilename({ room: 'run-p', clientNumber: 1, label: 'b', token: '33334444' })]: p2,
      [formatPlaytestLabeledFilename({ room: 'run-p', clientNumber: 1, label: 'c', token: '55556666' })]: p3,
    };
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === '/motion-api/games/g-auto-portrait') {
        // Orientation intentionally omitted on card AND input.
        return new Response(JSON.stringify({ title: 'Vertical Tower', description: 'Climb higher.', cover: 'assets/cover.png' }));
      }
      if (url === '/motion-api/games/g-auto-portrait/files') {
        return new Response(JSON.stringify({ files: filesList }));
      }
      if (url.endsWith('/play/assets/cover.png')) {
        return new Response(new Blob([new Uint8Array([1, 2])], { type: 'image/png' }));
      }
      const match = Object.entries(byName).find(([name]) => url.endsWith(`/${name}`));
      return match ? new Response(new Blob([match[1]], { type: 'image/png' })) : new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const decode = async (blob: Blob) => {
      const buf = new Uint8Array(await blob.arrayBuffer());
      if (buf.length === 2) return { width: 1080, height: 1920, close() {} } as ImageBitmap;
      return { width: 720, height: 1280, close() {} } as ImageBitmap;
    };
    const rasterize: Rasterize = async (_src, _w, _h, type) => new Blob([new Uint8Array(1000)], { type });

    // Partial (1 portrait shot discovered): store-text, gap, and check must all report portrait 720×1280.
    const partial = await buildTaptapStoreArt({
      gameId: 'g-auto-portrait',
      gameTitle: 'Vertical Tower',
      slug: 'vertical-tower',
      fetchImpl,
      decode,
      rasterize,
      iconEdges: async () => 'art',
    });
    const partialExtracted = await unzipArchive(new Uint8Array(await partial.blob.arrayBuffer()));
    const partialText = new TextDecoder().decode(partialExtracted.get('store-text.txt')!);
    expect(partialText).toContain('竖屏 (1)');
    expect(partialText).toContain('竖版 ≥ 720×1280');
    expect(partialText).not.toContain('横屏 (0)');
    expect(partial.gaps).toContainEqual({
      item: 'screenshots',
      missingCount: 2,
      reason: expect.stringContaining('720×1280'),
    });
    expect(partial.checks.find(c => c.label === 'Screenshots')).toMatchObject({
      tone: 'warn',
      notice: true,
      vars: { included: 1, count: 3, missing: 2, width: 720, height: 1280 },
    });

    // Full (3 portrait shots discovered): store-text and check both report portrait 720×1280.
    filesList = [
      { path: 'assets/cover.png', bytes: 100 },
      ...Object.keys(byName).map(name => ({ path: playtestAssetRelativePath(name), bytes: byName[name]!.length })),
    ];
    const full = await buildTaptapStoreArt({
      gameId: 'g-auto-portrait',
      gameTitle: 'Vertical Tower',
      slug: 'vertical-tower',
      fetchImpl,
      decode,
      rasterize,
      iconEdges: async () => 'art',
    });
    const fullExtracted = await unzipArchive(new Uint8Array(await full.blob.arrayBuffer()));
    const fullText = new TextDecoder().decode(fullExtracted.get('store-text.txt')!);
    expect(fullText).toContain('竖屏 (1)');
    expect(fullText).not.toContain('横屏 (0)');
    expect(full.gaps).toEqual([]);
    expect(full.checks.find(c => c.label === 'Screenshots')).toMatchObject({
      tone: 'ok',
      vars: { included: 3, count: 3, width: 720, height: 1280 },
    });
  });

  it('keeps known box-art covers without double-drawing titles and never substitutes a gameplay screenshot for 16:9 key art', async () => {
    expect(isKnownBoxArtCover({ cover: '/api/games/g1/play/cover.webp', source: 'mine', remixOf: 'snow-dash' })).toBe(true);
    expect(isKnownBoxArtCover({ cover: 'cover.webp' })).toBe(true);
    expect(isKnownBoxArtCover({ cover: '/api/games/g1/play/assets/hero-box.png', source: 'template' })).toBe(true);
    expect(isKnownBoxArtCover({ cover: '/api/games/g1/play/assets/cover.png', source: 'mine', remixOf: 'snow-dash' })).toBe(false);
    expect(isKnownBoxArtCover({ cover: '/api/games/g1/play/assets/cover.png', source: 'mine', remixOf: null })).toBe(false);

    const coverBytes = new Uint8Array([1, 1, 1, 1]);
    const shotBytes = new Uint8Array([2, 2, 2, 2]);
    let hasScreenshot = false;

    const fetchImpl = vi.fn(async (url: string) => {
      if (url === '/motion-api/games/g-boxart') {
        return new Response(JSON.stringify({
          title: 'Snow Dash',
          description: 'Slide down icy slopes.',
          cover: '/api/games/g-boxart/play/cover.webp',
          source: 'mine',
          remixOf: 'snow-dash-runner',
          orientation: 'landscape',
        }));
      }
      if (url === '/motion-api/games/g-boxart/files') {
        return new Response(JSON.stringify({
          files: hasScreenshot
            ? [{ path: 'cover.webp' }, { path: playtestAssetRelativePath(formatPlaytestLabeledFilename({ room: 'run1', clientNumber: 1, label: 'play', token: 'abcdef12' })) }]
            : [{ path: 'cover.webp' }],
        }));
      }
      if (url.endsWith('/play/cover.webp')) return new Response(new Blob([coverBytes], { type: 'image/webp' }));
      if (url.includes('assets/playtests/')) return new Response(new Blob([shotBytes], { type: 'image/png' }));
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const decode = async (blob: Blob) => {
      const buf = new Uint8Array(await blob.arrayBuffer());
      const tag = buf[0] === 2 ? 'gameplay' : 'boxart';
      return { width: 1280, height: 720, tag, close() {} } as unknown as ImageBitmap;
    };

    const promoCalls: Array<{ tag: string; promoTitle?: string }> = [];
    const rasterize: Rasterize = async (src, width, height, type, _quality, options) => {
      if (width === 1920 && height === 1080) {
        promoCalls.push({ tag: (src as unknown as { tag: string }).tag, promoTitle: options?.promoTitle });
      }
      return new Blob([new Uint8Array(800)], { type });
    };

    // Case 1: Known box-art cover.webp with NO gameplay screenshots -> skips duplicate title and warns honestly.
    const noShots = await buildTaptapStoreArt({
      gameId: 'g-boxart',
      gameTitle: 'Snow Dash',
      slug: 'snow-dash',
      fetchImpl,
      decode,
      rasterize,
      iconEdges: async () => 'art',
    });
    expect(promoCalls).toEqual([{ tag: 'boxart', promoTitle: undefined }]);
    expect(noShots.checks.find(c => c.label === 'Name on the 16:9 image')).toMatchObject({
      value: 'Kept the box-art cover without adding a second title; check that it shows “{title}” cleanly with no extra slogans',
      vars: { title: 'Snow Dash' },
      tone: 'warn',
      notice: true,
    });
    expect(noShots.gaps).toContainEqual({
      item: 'promo',
      reason: expect.stringContaining('skipped drawing a second title'),
    });
    expect(noShots.gaps.find(g => g.item === 'promo')?.reason).not.toContain('gameplay frame');
    const noShotsExtracted = await unzipArchive(new Uint8Array(await noShots.blob.arrayBuffer()));
    expect(new TextDecoder().decode(noShotsExtracted.get('store-text.txt')!)).toContain('沿用原封面未重复叠加标题');

    // Case 2: Known box-art cover.webp WITH a gameplay screenshot -> STILL keeps box-art cover (never
    // substitutes a raw gameplay screenshot for 16:9 key art), draws no second title, and warns honestly.
    promoCalls.length = 0;
    hasScreenshot = true;
    const withShot = await buildTaptapStoreArt({
      gameId: 'g-boxart',
      gameTitle: 'Snow Dash',
      slug: 'snow-dash',
      fetchImpl,
      decode,
      rasterize,
      iconEdges: async () => 'art',
    });
    expect(withShot.screenshots.included).toBe(1);
    expect(promoCalls).toEqual([{ tag: 'boxart', promoTitle: undefined }]);
    expect(withShot.checks.find(c => c.label === 'Name on the 16:9 image')).toMatchObject({
      value: 'Kept the box-art cover without adding a second title; check that it shows “{title}” cleanly with no extra slogans',
      vars: { title: 'Snow Dash' },
      tone: 'warn',
      notice: true,
    });
    expect(withShot.gaps).toContainEqual({
      item: 'promo',
      reason: expect.stringContaining('skipped drawing a second title'),
    });
    const withShotExtracted = await unzipArchive(new Uint8Array(await withShot.blob.arrayBuffer()));
    expect(new TextDecoder().decode(withShotExtracted.get('store-text.txt')!)).toContain('沿用原封面未重复叠加标题');
  });

  it('keeps the shared playtest screenshot writer and classifier grammar in lockstep', () => {
    const defaultRoom = 'test-550e8400-e29b-41d4-a716-446655440000';
    const labeled = playtestAssetRelativePath(formatPlaytestLabeledFilename({ room: defaultRoom, clientNumber: 1, label: 'shot-1', token: 'a1b2c3d49999' }));
    const burst = playtestAssetRelativePath(formatPlaytestBurstFilename({ room: defaultRoom, clientNumber: 1, baseLabel: 'combo', frameNumber: 2, token: 'deadbeef0000' }));
    const end = playtestAssetRelativePath(formatPlaytestEndFilename({ room: defaultRoom, clientNumber: 1, uuid: '12345678-1234-4123-8123-123456789abc' }));
    const sheet = playtestAssetRelativePath(formatPlaytestContactSheetFilename({ room: defaultRoom, clientNumber: 1, token: 'cafebabe1111' }));

    expect(classifyGameScreenshotPath(labeled)).toEqual({
      kind: 'playtest-labeled',
      path: labeled,
      room: defaultRoom,
      clientNumber: 1,
      label: 'shot-1',
    });
    expect(classifyGameScreenshotPath(burst)).toEqual({
      kind: 'playtest-burst',
      path: burst,
      room: defaultRoom,
      clientNumber: 1,
      baseLabel: 'combo',
      frameNumber: 2,
    });
    expect(classifyGameScreenshotPath(end)).toEqual({
      kind: 'playtest-end',
      path: end,
      room: defaultRoom,
      clientNumber: 1,
    });
    expect(classifyGameScreenshotPath(sheet)).toEqual({ kind: 'ignore' });
    expect(prioritizeGameScreenshotPaths([sheet, burst, end, labeled, 'assets/screenshots/manual.png'])).toEqual([
      'assets/screenshots/manual.png',
      labeled,
      end,
      burst,
    ]);
  });

  it('classifies white, black and transparent icon borders', () => {
    const fill = (rgba: number[], count = 10) => new Uint8ClampedArray(Array.from({ length: count }, () => rgba).flat());
    expect(classifyEdge(fill([255, 255, 255, 255]))).toBe('white');
    expect(classifyEdge(fill([0, 0, 0, 255]))).toBe('black');
    expect(classifyEdge(fill([0, 0, 0, 0]))).toBe('transparent');
    expect(classifyEdge(fill([40, 120, 60, 255]))).toBe('art');
  });

  it('reports a missing cover instead of building empty art', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 404 })) as unknown as typeof fetch;
    await expect(buildTaptapStoreArt({ gameId: 'g2', gameTitle: 'x', slug: 'x', fetchImpl, decode: vi.fn(), rasterize: vi.fn() })).rejects.toThrow('no cover');
  });

  it('calls fetchImpl unbound so browser window.fetch never throws Illegal invocation while collecting screenshots', async () => {
    const shotA = new Uint8Array([137, 80, 78, 71, 1, 1]);
    const shotB = new Uint8Array([137, 80, 78, 71, 2, 2]);
    const shotC = new Uint8Array([137, 80, 78, 71, 3, 3]);
    async function strictWindowFetch(this: unknown, input: RequestInfo | URL): Promise<Response> {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      }
      const url = String(input);
      if (url.endsWith('/motion-api/games/g-strict')) {
        return new Response(JSON.stringify({ title: 'Strict', description: 'Demo', orientation: 'landscape' }), { status: 200 });
      }
      if (url.endsWith('/files')) {
        return new Response(JSON.stringify({
          files: [
            { path: 'screenshots/shot-1.png' },
            { path: 'screenshots/shot-2.png' },
            { path: 'screenshots/shot-3.png' },
          ],
        }), { status: 200 });
      }
      if (url.endsWith('shot-1.png')) return new Response(shotA, { status: 200, headers: { 'Content-Type': 'image/png' } });
      if (url.endsWith('shot-2.png')) return new Response(shotB, { status: 200, headers: { 'Content-Type': 'image/png' } });
      if (url.endsWith('shot-3.png')) return new Response(shotC, { status: 200, headers: { 'Content-Type': 'image/png' } });
      return new Response(new Uint8Array([137, 80, 78, 71, 9]), { status: 200, headers: { 'Content-Type': 'image/png' } });
    }
    const result = await buildTaptapStoreArt({
      gameId: 'g-strict',
      gameTitle: 'Strict',
      orientation: 'landscape',
      slug: 'strict',
      fetchImpl: strictWindowFetch as unknown as typeof fetch,
      decode: async () => ({ width: 1280, height: 720, close() {} }) as unknown as ImageBitmap,
      rasterize: async () => new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
      iconEdges: async () => 'art',
    });
    expect(result.screenshots).toEqual({
      required: 3,
      included: 3,
      missing: 0,
      files: ['screenshot-1.png', 'screenshot-2.png', 'screenshot-3.png'],
    });
  });

  it('accepts the publish wizard clicks in the tracking schema', () => {
    for (const element of ['choose_platform', 'download_package', 'open_platform_link']) {
      expect(validProperties(studioEvents, 'ui_click', { page_name: 'creative_studio', area: 'game_publish', element, studio_id: 'game', publish_platform: 'taptap' })).toBe(true);
    }
    expect(validProperties(studioEvents, 'ui_click', { page_name: 'creative_studio', area: 'game_publish', element: 'choose_platform', publish_platform: 'steam' })).toBe(false);
  });

  it('startTaptapAgent carries game/taptap workflow, Kernel v2 ≥15s trailer video workflow, and two-path boundary', () => {
    resetGamePublishStore();
    gamePublishActions.open({
      artifactId: 'game:taptap-test',
      chatId: 'chat-taptap',
      gameId: 'tap12345',
      gameTitle: '弹弓城堡',
      orientation: 'landscape',
      link: { targetId: 'tap12345', filePath: 'index.html', title: '弹弓城堡' },
    });
    gamePublishActions.startTaptapAgent('game:taptap-test');
    const payload = consumeSuperAgentHandoff()!;
    expect(payload.mode).toBe('game');
    expect(payload.hiddenInstructions).toContain('opendesign_catalog(kind="workflows", action="get", id="game/taptap")');
    expect(payload.hiddenInstructions).toContain('Two paths boundary');
    expect(payload.hiddenInstructions).toContain('do not need to download the right-hand panel ZIPs');
    expect(payload.hiddenInstructions).toContain('opendesign_verify(studio="game", projectId="tap12345", verifier="validate")');
    expect(payload.hiddenInstructions).toContain('opendesign_studio_action(studio="game", action="trailer", projectId="tap12345", params={subAction:"start"})');
    expect(payload.hiddenInstructions).toContain('duration ≥ 15 s and short side ≥ 540 px');
    expect(payload.hiddenInstructions).toContain('taptap-cli upload-video');
    expect(payload.hiddenInstructions).toContain('--scene gameplay_demo_video');
    expect(payload.hiddenInstructions).toContain('gameplay_demo_video via app save-changes');
    expect(payload.hiddenInstructions).toContain('If trailer generation fails');
    expect(payload.hiddenInstructions).toContain('guide the user to record a ≥ 15 s MP4/MOV manually');
    expect(payload.hiddenInstructions).toContain('real absolute local file paths');
    expect(payload.hiddenInstructions).toContain('opendesign_asset_write(action="import", sourcePath=');
    expect(payload.hiddenInstructions).toContain('taptap-tap12345-screenshot-1');
    expect(payload.hiddenInstructions).toContain('taptap-tap12345-promo');
    expect(payload.hiddenInstructions).not.toContain('prefer a text-free gameplay frame');
    expect(payload.hiddenInstructions).toContain('never use a raw gameplay screenshot or screenshot collage as the 16:9 key art');

    const skillDoc = readFileSync(path.resolve(__dirname, '../../../../skills/openmotion-game/references/taptap-h5-publish.md'), 'utf8');
    expect(skillDoc).toContain('openmotion_game_trailer');
    expect(skillDoc).toContain('taptap-cli upload-video');
    expect(skillDoc).toContain('--scene gameplay_demo_video');
    expect(skillDoc).toContain('package_slots.main.expected');
    expect(skillDoc).toContain('taptap-cli app create');
    expect(skillDoc).toContain('taptap-cli app get-module');
    expect(skillDoc).toContain('taptap-cli app analyze-status');
    expect(skillDoc).toContain('Two publish paths (do not duplicate work)');
    expect(skillDoc).toContain('**absolute** local file paths');
    expect(skillDoc).toContain('requestId="taptap-<gameId>-<slot>"');
    expect(skillDoc).toContain('taptap-<gameId>-promo');
    expect(skillDoc).toContain('taptap-<gameId>-screenshot-1');
  });
});

const revision = 'build /β+2';
const gameId = 'space-game';
const artifact = {
  id: 'game:space-game', kind: 'game-project' as const, projectId: gameId, title: 'Space Game',
  url: '/motion-api/games/space-game/play/index.html?revision=' + encodeURIComponent(revision) + '&room=solo',
  revision: 'delivery-timestamp', scenario: 'portrait', playableAd: true, createdAt: 1, updatedAt: 2,
};

function open(chatId: string | null = null) {
  setCachedCloudDisklessMode(true);
  gamePublishActions.open(buildGamePublishOpenInput(artifact, { chatId })!);
  gamePublishActions.choose(artifact.id, 'taptap', { signedIn: false });
  return consumeSuperAgentHandoff()!;
}

afterEach(() => {
  setCachedCloudDisklessMode(null);
  resetGamePublishStore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([null, 'current-chat'])('hands the selected game to TapTap from chat %s', chatId => {
  const origin = 'https://studio.games.test';
  vi.stubGlobal('location', new URL(origin));
  const handoff = open(chatId);
  expect(handoff).toMatchObject({ title: artifact.title, autoSend: true, newChat: !chatId,
    attachments: [{ id: gameId, kind: 'game-project', title: artifact.title, versionId: revision, publishTarget: 'taptap' }] });
  if (chatId) {
    expect(handoff.existingChatId).toBe(chatId);
    expect(handoff.initialArtifact).toBeUndefined();
  } else {
    expect(handoff.initialArtifact).toMatchObject(artifact);
    expect(handoff.existingChatId).toBeUndefined();
  }
  for (const resource of ['export', 'files', 'play/']) {
    expect(handoff.hiddenInstructions).toContain(origin + '/motion-api/games/' + gameId + '/' + resource + '?revision=' + encodeURIComponent(revision));
  }
  expect(handoff.hiddenInstructions).toMatch(/headless gameplay screenshots.*exact blocker.*Download H5 package.*Download store art.*Never claim upload success/s);
});

function files(contents: Record<string, string>, sizes: Record<string, number> = {}) {
  const requests: URL[] = [];
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input, location.origin);
    requests.push(url);
    if (url.pathname === '/motion-api/games/space-game/files') return Response.json({
      files: Object.entries(contents).map(([path, data]) => ({ path, bytes: sizes[path] ?? data.length })),
    });
    const data = contents[decodeURIComponent(url.pathname.split('/play/')[1])];
    return data === undefined ? new Response(null, { status: 404 }) : new Response(data);
  });
  return requests;
}

it('downloads one H5 folder with the entry and dynamic assets from the pinned revision', async () => {
  const requests = files({
    'index.html': 'game', 'assets/audio #1.wav': 'sound', 'game.json': 'private',
    'wechat-minigame/game.js': 'wechat port', 'openpaas-minigame/main.js': 'sud port',
    'assets/playtests/frame.png': 'diagnostic',
  }, { 'assets/playtests/frame.png': 80 * 1024 * 1024 });
  open();
  const result = await gamePublishActions.buildPackage(artifact.id, 'taptap');
  const zip = readProjectZip(Buffer.from(await result!.blob.arrayBuffer()));
  expect([...zip.keys()]).toEqual(['space-game/index.html', 'space-game/assets/audio #1.wav']);
  expect(zip.get('space-game/assets/audio #1.wav')!.toString()).toBe('sound');
  expect(requests).toHaveLength(3);
  expect(requests.every(url => url.searchParams.get('revision') === revision)).toBe(true);
});

it('counts the folder names and ZIP headers against the 64 MiB limit before reading file bodies', async () => {
  const requests = files({ 'index.html': '' }, { 'index.html': 64 * 1024 * 1024 - 1 });
  open();
  expect(await gamePublishActions.buildPackage(artifact.id, 'taptap')).toBeUndefined();
  expect(gamePublishSessionFor(artifact.id)?.package?.error).toMatch(/64 MiB.*Compress/);
  expect(requests).toHaveLength(1);
});

it('rejects a file that grows past the ZIP budget after the inventory was read', async () => {
  const chunk = new Uint8Array(1024 * 1024);
  const cancel = vi.fn();
  vi.stubGlobal('fetch', async (input: string) => input.includes('/files?')
    ? Response.json({ files: [{ path: 'index.html', bytes: 1 }] })
    : new Response(new ReadableStream({ pull(controller) { controller.enqueue(chunk); }, cancel })));
  open();
  expect(await gamePublishActions.buildPackage(artifact.id, 'taptap')).toBeUndefined();
  expect(gamePublishSessionFor(artifact.id)?.package?.error).toMatch(/64 MiB/);
  expect(cancel).toHaveBeenCalledOnce();
});

it('keeps an unpinned preview on the current game without treating its delivery timestamp as a revision', () => {
  const unpinned = { ...artifact, url: '/motion-api/games/space-game/play/index.html' };
  setCachedCloudDisklessMode(true);
  gamePublishActions.open(buildGamePublishOpenInput(unpinned, { chatId: null })!);
  gamePublishActions.startTaptapAgent(artifact.id);
  const handoff = consumeSuperAgentHandoff()!;
  expect(handoff.initialArtifact).toMatchObject(unpinned);
  expect(handoff.hiddenInstructions).not.toContain('?revision=');
  expect(handoff.attachments?.[0].versionId).toBeUndefined();
});

it('hands a hosted game revision to channel publishing without carrying signed preview URLs into the conversation', () => {
  setCachedCloudDisklessMode(true);
  const signedUrl = '/motion-api/games/space-game/play/~t/preview-token/index.html?rev=17';
  const selected = { ...artifact, url: signedUrl, previewUrl: signedUrl, downloadUrl: signedUrl };
  gamePublishActions.open(buildGamePublishOpenInput(selected, { chatId: null })!);
  gamePublishActions.startCrazyGamesAgent(artifact.id);
  const handoff = consumeSuperAgentHandoff()!;
  expect(handoff.initialArtifact?.url).toBe('/motion-api/games/space-game/play/index.html?revision=17');
  expect(handoff.attachments).toEqual([{ kind: 'game-project', id: gameId, title: artifact.title, versionId: '17', publishTarget: 'crazygames', publishAction: 'guide' }]);
  expect(handoff.hiddenInstructions).toBeUndefined();
  expect(JSON.stringify(handoff)).not.toContain('preview-token');
});

it('renders store images and includes a gameplay screenshot from the pinned revision', async () => {
  const requests = files({ 'assets/cover.png': 'pinned cover', 'screenshots/match.png': 'pinned gameplay' });
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', vi.fn(async (blob: Blob) => {
    if (await blob.text() === 'pinned gameplay') return { width: 720, height: 1280, close };
    expect(await blob.text()).toBe('pinned cover');
    return { width: 800, height: 600, close };
  }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), save: vi.fn(), restore: vi.fn(), fillRect: vi.fn(), fillText: vi.fn(), strokeText: vi.fn() } as unknown as CanvasRenderingContext2D);
  const rasterized: unknown[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb, type) {
    rasterized.push([this.width, this.height, type]);
    cb(new Blob([String(this.width)], { type }));
  });
  open();
  const result = await gamePublishActions.buildPackage(artifact.id, 'taptap-store');
  expect([...readProjectZip(Buffer.from(await result!.blob.arrayBuffer())).keys()]).toEqual(['icon-512.png', 'promo-1920x1080.jpg', 'screenshot-1.png', 'store-text.txt']);
  expect(rasterized).toEqual([[512, 512, 'image/png'], [1920, 1080, 'image/jpeg']]);
  expect(requests.map(url => url.pathname)).toEqual(['/motion-api/games/space-game/files', '/motion-api/games/space-game/play/assets/cover.png', '/motion-api/games/space-game/play/screenshots/match.png']);
  expect(requests.every(url => url.searchParams.get('revision') === revision)).toBe(true);
  expect(close).toHaveBeenCalledTimes(2);
});

it.each([
  ['taptap', 403, /sign in.*owns/i],
  ['taptap-store', 404, /select an available revision/i],
] as const)('explains a %s inventory failure (%i)', async (target, status, message) => {
  vi.stubGlobal('fetch', async () => new Response(null, { status }));
  open();
  await gamePublishActions.buildPackage(artifact.id, target);
  expect(gamePublishSessionFor(artifact.id)?.package?.error).toMatch(message);
});

it('explains how to restore a missing entry or cover', async () => {
  files({ 'game.js': 'game' });
  open();
  await gamePublishActions.buildPackage(artifact.id, 'taptap');
  expect(gamePublishSessionFor(artifact.id)?.package?.error).toMatch(/index.html.*Restore/);
  await gamePublishActions.buildPackage(artifact.id, 'taptap-store');
  expect(gamePublishSessionFor(artifact.id)?.package?.error).toMatch(/Add assets\/cover.png/);
});
