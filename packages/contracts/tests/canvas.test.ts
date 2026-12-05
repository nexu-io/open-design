import { describe, expect, it } from 'vitest';
import {
  CANVAS_MANIFEST_DIRECTIVE,
  CANVAS_MANIFEST_FILENAME,
  computeNextArtboardPosition,
  deriveAutoCanvasManifest,
  mergeCanvasManifests,
  normalizeCanvasManifest,
  reconcileCanvasWithProjectFiles,
  shouldAutoOpenCanvas,
  type CanvasManifest,
} from '../src/index.js';

describe('canvas contracts', () => {
  it('auto-opens canvas when canvas.json exists or >= 2 HTML files exist', () => {
    expect(shouldAutoOpenCanvas([{ name: 'index.html' }])).toBe(false);
    expect(shouldAutoOpenCanvas([{ name: 'index.html' }, { name: 'README.md' }])).toBe(false);
    expect(shouldAutoOpenCanvas([{ name: 'index.html' }, { name: 'social-card.html' }])).toBe(true);
    expect(shouldAutoOpenCanvas([{ name: CANVAS_MANIFEST_FILENAME }, { name: 'index.html' }])).toBe(true);
    expect(shouldAutoOpenCanvas([{ name: '.od-internal.html' }, { name: 'index.html' }])).toBe(false);
  });

  it('derives deterministic side-by-side auto canvas layout with inferred sizes', () => {
    const manifest = deriveAutoCanvasManifest(
      [
        { name: 'wechat-cover.html' },
        { name: 'index.html' },
        { name: 'x-card-1600x900.html' },
      ],
      'Claude Intro',
      '2026-12-05T00:00:00.000Z',
    );
    expect(manifest.version).toBe(1);
    expect(manifest.title).toBe('Claude Intro');
    expect(manifest.pages).toHaveLength(1);
    const artboards = manifest.pages[0]!.artboards;
    expect(artboards.map((a) => a.file)).toEqual([
      'index.html',
      'wechat-cover.html',
      'x-card-1600x900.html',
    ]);
    expect(artboards[0]).toMatchObject({ width: 1440, height: 900, x: 0, y: 0 });
    expect(artboards[1]).toMatchObject({ width: 900, height: 383, x: 1504, y: 0 });
    expect(artboards[2]).toMatchObject({ width: 1600, height: 900, x: 2468, y: 0 });
  });

  it('tolerantly normalizes shorthand canvas.json written by agents', () => {
    const normalized = normalizeCanvasManifest({
      artboards: [
        { title: 'Hero', src: '/index.html', width: 1440, height: 900, x: 10, y: 20 },
        { name: 'WeChat Cover', path: 'wechat-cover.html' },
      ],
    });
    expect(normalized).not.toBeNull();
    expect(normalized!.pages[0]!.artboards).toHaveLength(2);
    expect(normalized!.pages[0]!.artboards[0]).toMatchObject({
      title: 'Hero',
      file: 'index.html',
      x: 10,
      y: 20,
    });
    expect(normalized!.pages[0]!.artboards[1]).toMatchObject({
      title: 'WeChat Cover',
      file: 'wechat-cover.html',
      width: 900,
      height: 383,
    });
  });

  it('preserves user-dragged coordinates during stale-revision conflict merge', () => {
    const current: CanvasManifest = {
      version: 1,
      title: 'Intro',
      updatedAt: '2026-12-05T00:01:00.000Z',
      revision: 3,
      pages: [
        {
          id: 'page-1',
          name: 'Page 1',
          artboards: [
            { id: 'hero', title: 'Hero', file: 'index.html', width: 1440, height: 900, x: 320, y: 180 },
          ],
        },
      ],
    };
    const incomingFromAgent: CanvasManifest = {
      version: 1,
      title: 'Intro',
      updatedAt: '2026-12-05T00:02:00.000Z',
      revision: 2,
      pages: [
        {
          id: 'page-1',
          name: 'Page 1',
          artboards: [
            { id: 'hero', title: 'Hero Updated', file: 'index.html', width: 1440, height: 900, x: 0, y: 0 },
            { id: 'x-card', title: 'X Card', file: 'x-card.html', width: 1600, height: 900, x: 1504, y: 0 },
          ],
        },
      ],
    };

    const merged = mergeCanvasManifests(current, incomingFromAgent, '2026-12-05T00:02:01.000Z');
    expect(merged.revision).toBe(4);
    expect(merged.pages[0]!.artboards).toHaveLength(2);
    // User's manual drag (320, 180) is preserved while title + new artboard land cleanly
    expect(merged.pages[0]!.artboards[0]).toMatchObject({
      id: 'hero',
      title: 'Hero Updated',
      x: 320,
      y: 180,
    });
    expect(merged.pages[0]!.artboards[1]).toMatchObject({
      id: 'x-card',
      x: 1504,
      y: 0,
    });
  });

  it('reconciles newly created project HTML files without moving existing artboards', () => {
    const manifest: CanvasManifest = {
      version: 1,
      updatedAt: '2026-12-05T00:00:00.000Z',
      revision: 1,
      pages: [
        {
          id: 'page-1',
          name: 'Page 1',
          artboards: [
            { id: 'hero', title: 'Hero', file: 'index.html', width: 1440, height: 900, x: 100, y: 50 },
          ],
        },
      ],
    };
    const next = reconcileCanvasWithProjectFiles(manifest, [
      { name: 'index.html' },
      { name: 'square.html' },
    ]);
    expect(next.pages[0]!.artboards).toHaveLength(2);
    expect(next.pages[0]!.artboards[0]).toMatchObject({ x: 100, y: 50 });
    expect(next.pages[0]!.artboards[1]).toMatchObject({
      file: 'square.html',
      width: 1080,
      height: 1080,
    });
  });

  it('wraps next artboard onto a new row when horizontal span exceeds threshold', () => {
    const pos = computeNextArtboardPosition(
      [
        { x: 0, y: 0, width: 1600, height: 900 },
        { x: 1664, y: 0, width: 1600, height: 900 },
      ],
      1600,
      900,
    );
    expect(pos.x).toBe(0);
    expect(pos.y).toBeGreaterThan(900);
  });

  it('exports the canonical canvas manifest prompt directive', () => {
    expect(CANVAS_MANIFEST_DIRECTIVE).toContain('canvas.json');
    expect(CANVAS_MANIFEST_DIRECTIVE).toContain('od canvas add');
  });
});
