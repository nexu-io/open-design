import { describe, expect, it } from 'vitest';
import {
  artboardLocalToCanvas,
  buildArtboardChildren,
  buildProjectCanvasGridLayout,
  canvasToArtboardLocal,
  canvasToScreen,
  clampChildRectToArtboard,
  computeArtboardsBounds,
  computeFitTransform,
  computeSingleArtboardDetailFitLayoutMargin,
  computeSingleArtboardDetailScale,
  computeSingleFocusScale,
  defaultSingleArtboardDetailZoomMode,
  findArtboardContainingPoint,
  getViewportWorldRect,
  getVisibleChildrenInArtboard,
  isArtboardInViewport,
  isArtboardInWorldRect,
  pruneResourceTabsForCanvas,
  resolveWorkspaceOpenInCanvasMode,
  screenToCanvas,
  shouldSyncViewportWindow,
  zoomAroundPoint,
} from '../src/components/canvas/canvas-viewport';
import { computeProjectCanvasGridLayoutAsync } from '../src/components/canvas/canvas-layout-worker';
import { CANVAS_TAB_ID } from '../src/types';
import { DESIGN_FILES_TAB } from '../src/components/FileWorkspace';
import {
  buildCanvasArtboardSrcdoc,
  normalizePickedElementToArtboard,
} from '../src/components/canvas/artboard-inspect-bridge';

describe('canvas viewport math', () => {
  it('defaults artboard detail view to fill mode', () => {
    expect(defaultSingleArtboardDetailZoomMode()).toBe('fill');
  });

  it('accounts for detail chrome and viewer toolbar when fitting an artboard in detail view', () => {
    const naive = computeSingleFocusScale('fit', 1200, 900, 1280, 720, 100);
    const detail = computeSingleArtboardDetailScale('fit', 1200, 900, 1280, 720, 100);
    expect(detail).toBeLessThanOrEqual(naive);
    expect(detail).toBeGreaterThan(0);
    expect(computeSingleArtboardDetailFitLayoutMargin(0.5, 720)).toBeLessThan(0);
    expect(computeSingleArtboardDetailFitLayoutMargin(1, 720)).toBe(0);
  });

  it('keeps the canvas point under the cursor stationary when zooming around a pivot', () => {
    const initial = { x: 120, y: 80, scale: 0.5 };
    const pivotX = 420;
    const pivotY = 310;
    const before = screenToCanvas(pivotX, pivotY, initial);
    const zoomed = zoomAroundPoint(initial, 1.25, pivotX, pivotY);
    const after = screenToCanvas(pivotX, pivotY, zoomed);

    expect(after.x).toBeCloseTo(before.x, 4);
    expect(after.y).toBeCloseTo(before.y, 4);

    const roundTrip = canvasToScreen(after.x, after.y, zoomed);
    expect(roundTrip.x).toBeCloseTo(pivotX, 4);
    expect(roundTrip.y).toBeCloseTo(pivotY, 4);
  });

  it('fits multiple artboards inside the viewport with breathing room', () => {
    const bounds = computeArtboardsBounds([
      { x: 0, y: 0, width: 1440, height: 900 },
      { x: 1504, y: 0, width: 900, height: 383 },
    ]);
    expect(bounds).toEqual({
      minX: 0,
      minY: 0,
      maxX: 2404,
      maxY: 900,
      width: 2404,
      height: 900,
    });

    const transform = computeFitTransform(bounds, 1000, 700);
    expect(transform.scale).toBeGreaterThan(0.2);
    expect(transform.scale).toBeLessThan(0.5);
    const leftEdge = bounds!.minX * transform.scale + transform.x;
    const rightEdge = bounds!.maxX * transform.scale + transform.x;
    expect(leftEdge).toBeGreaterThanOrEqual(50);
    expect(rightEdge).toBeLessThanOrEqual(950);
  });

  it('culls offscreen artboards outside the overscan band', () => {
    const transform = { x: 0, y: 0, scale: 1 };
    expect(
      isArtboardInViewport({ x: 100, y: 100, width: 400, height: 300 }, transform, 800, 600, 100),
    ).toBe(true);
    expect(
      isArtboardInViewport({ x: 2500, y: 100, width: 400, height: 300 }, transform, 800, 600, 100),
    ).toBe(false);
    // Just inside overscan margin
    expect(
      isArtboardInViewport({ x: 880, y: 100, width: 400, height: 300 }, transform, 800, 600, 100),
    ).toBe(true);
  });

  it('computes single-artboard focus scales for fit, fill, and explicit percent', () => {
    expect(computeSingleFocusScale('fit', 800, 600, 1600, 900)).toBeCloseTo(752 / 1600, 3);
    expect(computeSingleFocusScale('fill', 800, 600, 1600, 900)).toBeCloseTo(752 / 1600, 3);
    expect(computeSingleFocusScale('percent', 800, 600, 1600, 900, 150)).toBe(1.5);
  });
});

describe('artboard container & relative child hierarchy', () => {
  it('converts world coordinates to artboard-local coordinates and back', () => {
    const artboard = { id: 'ab-1', x: 500, y: 240, width: 1200, height: 800 };
    const local = canvasToArtboardLocal(620, 390, artboard);
    expect(local).toEqual({ x: 120, y: 150 });
    expect(artboardLocalToCanvas(local.x, local.y, artboard)).toEqual({ x: 620, y: 390 });
    expect(findArtboardContainingPoint([artboard], 620, 390)?.id).toBe('ab-1');
    expect(findArtboardContainingPoint([artboard], 100, 100)).toBeNull();
  });

  it('renders pages and images as child nodes strictly within parent artboard bounds', () => {
    const pageArtboard = {
      id: 'ab-home',
      title: 'Home Page',
      file: 'index.html',
      width: 1440,
      height: 900,
    };
    const pageChildren = buildArtboardChildren(pageArtboard);
    expect(pageChildren).toHaveLength(1);
    expect(pageChildren[0]).toMatchObject({
      parentArtboardId: 'ab-home',
      kind: 'page',
      file: 'index.html',
      x: 0,
      y: 0,
      width: 1440,
      height: 900,
    });

    const imageContainerArtboard = {
      id: 'ab-assets',
      title: 'Assets',
      file: '',
      width: 1200,
      height: 900,
    };
    const imageChildren = buildArtboardChildren(imageContainerArtboard, [
      { file: 'hero.png', label: 'Hero' },
      { file: 'icon.svg', label: 'Icon' },
    ]);
    expect(imageChildren).toHaveLength(2);
    for (const child of imageChildren) {
      expect(child.parentArtboardId).toBe('ab-assets');
      expect(child.kind).toBe('image');
      expect(child.x).toBeGreaterThanOrEqual(0);
      expect(child.y).toBeGreaterThanOrEqual(0);
      expect(child.x + child.width).toBeLessThanOrEqual(imageContainerArtboard.width);
      expect(child.y + child.height).toBeLessThanOrEqual(imageContainerArtboard.height);
    }
  });

  it('clamps overflowing child rects inside artboard local boundaries', () => {
    const clamped = clampChildRectToArtboard(
      { x: -30, y: 850, width: 2000, height: 300 },
      { width: 1000, height: 900 },
    );
    expect(clamped).toEqual({ x: 0, y: 850, width: 1000, height: 50 });
  });
});

describe('artboard inspect bridge srcDoc & normalization', () => {
  it('injects base href and artboard-local bridge hierarchy metadata into head', () => {
    const out = buildCanvasArtboardSrcdoc(
      '<!doctype html><html><head><title>Hero</title></head><body><h1>Hi</h1></body></html>',
      { artboardId: 'hero', baseHref: '/api/projects/p1/raw/' },
    );
    expect(out).toContain('<base href="/api/projects/p1/raw/" />');
    expect(out).toContain('data-od-canvas-bridge="1"');
    expect(out).toContain('od-canvas:pick-at');
    expect(out).toContain('parentArtboardId: ARTBOARD_ID');
    expect(out).toContain("coordinateSpace: 'artboard-local'");
    expect(out).toContain('od-canvas:toggle-tweaks');
  });

  it('normalizes picked child elements into parent artboard local space', () => {
    const normalized = normalizePickedElementToArtboard(
      {
        artboardId: 'hero',
        nodeKind: 'image',
        selector: 'img.banner',
        label: 'img.banner',
        text: '',
        htmlHint: '<img class="banner" />',
        rect: { x: -10, y: 40, width: 9999, height: 220 },
      },
      { id: 'hero', file: 'index.html', width: 1200, height: 800 },
    );
    expect(normalized.parentArtboardId).toBe('hero');
    expect(normalized.coordinateSpace).toBe('artboard-local');
    expect(normalized.nodeKind).toBe('image');
    expect(normalized.rect).toEqual({ x: 0, y: 40, width: 1200, height: 220 });
  });
});

describe('project canvas auto-grid layout & tab suppression', () => {
  it('lays out pages, images, scripts, texts, and fonts in non-overlapping sectioned grids', () => {
    const manifestArtboards = [
      { id: 'home', title: 'Home', file: 'index.html', x: 0, y: 0, width: 1440, height: 900 },
    ];
    const files = [
      { name: 'index.html', kind: 'html' as const, mime: 'text/html', size: 2048, mtime: 1 },
      { name: 'captured-frames/01.png', kind: 'image' as const, mime: 'image/png', size: 12000, mtime: 1 },
      { name: 'captured-frames/02.png', kind: 'image' as const, mime: 'image/png', size: 14000, mtime: 1 },
      { name: 'captured-frames/03.png', kind: 'image' as const, mime: 'image/png', size: 15000, mtime: 1 },
      { name: 'captured-storyboards/s1.png', kind: 'image' as const, mime: 'image/png', size: 11000, mtime: 1 },
      { name: 'scripts/build.ts', kind: 'code' as const, mime: 'text/typescript', size: 1800, mtime: 1 },
      { name: 'README.md', kind: 'text' as const, mime: 'text/markdown', size: 900, mtime: 1 },
      { name: 'fonts/display.woff2', kind: 'binary' as const, mime: 'font/woff2', size: 42000, mtime: 1 },
      { name: 'canvas.json', kind: 'text' as const, mime: 'application/json', size: 300, mtime: 1 },
    ];

    const layout = buildProjectCanvasGridLayout(manifestArtboards, files);
    // 1 page + 2 image folder grids + 1 scripts grid + 1 documents grid + 1 fonts grid = 6 artboards
    expect(layout).toHaveLength(6);

    const frameGrid = layout.find((item) => item.artboard.id === 'asset-grid-images-captured-frames');
    expect(frameGrid?.isAssetGrid).toBe(true);
    expect(frameGrid?.children).toHaveLength(3);
    // Uniform spacing across tiles inside the grid artboard
    const [t0, t1, t2] = frameGrid!.children;
    expect(t1!.x - (t0!.x + t0!.width)).toBe(t2!.x - (t1!.x + t1!.width));
    expect(t0!.y).toBe(t1!.y);

    // Font classified cleanly as 'font' inside its own section artboard
    const fontGrid = layout.find((item) => item.artboard.id === 'asset-grid-fonts');
    expect(fontGrid?.children[0]?.kind).toBe('font');

    // Every child stays strictly inside its parent artboard bounds, and no artboards overlap
    for (const item of layout) {
      for (const child of item.children) {
        expect(child.parentArtboardId).toBe(item.artboard.id);
        expect(child.x).toBeGreaterThanOrEqual(0);
        expect(child.y).toBeGreaterThanOrEqual(0);
        expect(child.x + child.width).toBeLessThanOrEqual(item.artboard.width);
        expect(child.y + child.height).toBeLessThanOrEqual(item.artboard.height);
      }
    }
    for (let i = 0; i < layout.length; i += 1) {
      for (let j = i + 1; j < layout.length; j += 1) {
        const a = layout[i]!.artboard;
        const b = layout[j]!.artboard;
        const overlaps =
          a.x < b.x + b.width
          && a.x + a.width > b.x
          && a.y < b.y + b.height
          && a.y + a.height > b.y;
        expect(overlaps).toBe(false);
      }
    }
  });

  it('prevents creating standalone file tabs while in Canvas Mode and prunes cluttered resource tabs', () => {
    expect(resolveWorkspaceOpenInCanvasMode(true, 'captured-frames/01.png')).toEqual({
      action: 'canvas-focus',
      focusFile: 'captured-frames/01.png',
    });
    expect(resolveWorkspaceOpenInCanvasMode(true, 'scripts/build.ts')).toEqual({
      action: 'canvas-focus',
      focusFile: 'scripts/build.ts',
    });
    expect(resolveWorkspaceOpenInCanvasMode(true, DESIGN_FILES_TAB)).toEqual({
      action: 'open-tab',
    });
    expect(resolveWorkspaceOpenInCanvasMode(true, 'terminal:t1')).toEqual({
      action: 'open-tab',
    });
    expect(
      resolveWorkspaceOpenInCanvasMode(true, 'index.html', { allowTabInCanvas: true }),
    ).toEqual({ action: 'open-tab' });
    expect(resolveWorkspaceOpenInCanvasMode(false, 'captured-frames/01.png')).toEqual({
      action: 'open-tab',
    });

    const pruned = pruneResourceTabsForCanvas([
      DESIGN_FILES_TAB,
      'captured-frames/01.png',
      'captured-frames/02.png',
      'scripts/build.ts',
      'index.html',
      'chat:conv-1',
    ]);
    expect(pruned).toEqual([DESIGN_FILES_TAB, 'chat:conv-1', CANVAS_TAB_ID]);
  });

  it('virtualizes individual tiles inside large uniform-grid artboards in O(visible) time', () => {
    const files = Array.from({ length: 400 }, (_, i) => ({
      name: `frames/frame_${String(i).padStart(4, '0')}.png`,
      kind: 'image' as const,
      mime: 'image/png',
      size: 16000,
      mtime: 1,
    }));
    const layout = buildProjectCanvasGridLayout([], files);
    expect(layout).toHaveLength(1);
    const grid = layout[0]!;
    expect(grid.gridMeta).toBeDefined();
    expect(grid.children).toHaveLength(400);

    // Zoomed-in viewport showing only the top-left corner of the grid
    const zoomedRect = getViewportWorldRect({ x: 0, y: 0, scale: 1 }, 600, 500, 0);
    expect(isArtboardInWorldRect(grid.artboard, zoomedRect)).toBe(true);
    const visible = getVisibleChildrenInArtboard(
      grid.artboard,
      grid.children,
      zoomedRect,
      grid.gridMeta,
    );
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.length).toBeLessThan(12);
    // Every returned tile actually intersects the viewport
    for (const tile of visible) {
      expect(grid.artboard.x + tile.x + tile.width).toBeGreaterThanOrEqual(zoomedRect!.minX);
      expect(grid.artboard.x + tile.x).toBeLessThanOrEqual(zoomedRect!.maxX);
      expect(grid.artboard.y + tile.y + tile.height).toBeGreaterThanOrEqual(zoomedRect!.minY);
      expect(grid.artboard.y + tile.y).toBeLessThanOrEqual(zoomedRect!.maxY);
    }

    // Completely offscreen viewport returns 0 tiles
    const farRect = getViewportWorldRect({ x: -50000, y: -50000, scale: 1 }, 800, 600, 0);
    expect(
      getVisibleChildrenInArtboard(grid.artboard, grid.children, farRect, grid.gridMeta),
    ).toHaveLength(0);

    // Fully visible viewport preserves referential identity (zero allocations)
    const hugeRect = getViewportWorldRect({ x: 0, y: 0, scale: 0.05 }, 2000, 2000, 500);
    expect(
      getVisibleChildrenInArtboard(grid.artboard, grid.children, hugeRect, grid.gridMeta),
    ).toBe(grid.children);
  });

  it('triggers viewport window sync only after camera drifts past threshold and keeps async layout parity', async () => {
    const committed = { x: 100, y: 100, scale: 1 };
    expect(shouldSyncViewportWindow(committed, { x: 120, y: 115, scale: 1.02 }, 1000, 700, 160)).toBe(false);
    expect(shouldSyncViewportWindow(committed, { x: 280, y: 100, scale: 1 }, 1000, 700, 160)).toBe(true);
    expect(shouldSyncViewportWindow(committed, { x: 100, y: 100, scale: 1.3 }, 1000, 700, 160)).toBe(true);

    const files = [
      { name: 'index.html', kind: 'html' as const, mime: 'text/html', size: 1200, mtime: 1 },
      { name: 'shots/01.png', kind: 'image' as const, mime: 'image/png', size: 8000, mtime: 1 },
    ];
    const syncLayout = buildProjectCanvasGridLayout([], files);
    const asyncLayout = await computeProjectCanvasGridLayoutAsync([], files);
    expect(asyncLayout).toEqual(syncLayout);
  });
});
