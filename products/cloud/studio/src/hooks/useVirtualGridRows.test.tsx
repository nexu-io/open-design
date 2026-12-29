// @vitest-environment happy-dom

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import {
  computeGridColumns,
  extractPinnedVirtualRange,
  packJustifiedGenerationRows,
  resolveAssetGridLayout,
  resolveGenerationRowHeight,
  useVirtualContainerMetrics,
  useVirtualRows,
  useWindowViewportHeight,
} from './useVirtualGridRows';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mountedRoots: Array<{ unmount: () => void; host: HTMLElement }> = [];

afterEach(() => {
  while (mountedRoots.length) {
    const entry = mountedRoots.pop()!;
    act(() => entry.unmount());
    entry.host.remove();
  }
});

describe('computeGridColumns', () => {
  it('matches CSS auto-fill minmax column counts across widths and gaps', () => {
    expect(computeGridColumns(1140, 276, 16)).toBe(3);
    expect(computeGridColumns(1152, 276, 16)).toBe(4);
    expect(computeGridColumns(900, 200, 20)).toBe(4);
    expect(computeGridColumns(220, 276, 16)).toBe(1);
    expect(computeGridColumns(0, 276, 16)).toBe(1);
    expect(computeGridColumns(1200, 200, 20, 2)).toBe(2);
  });
});

describe('resolveAssetGridLayout', () => {
  // Parity with `assets.css`: the same list must not change density when it crosses the
  // virtualization threshold, so these assertions mirror the stylesheet's own rules.
  const layout = (overrides: Partial<Parameters<typeof resolveAssetGridLayout>[0]> = {}) =>
    resolveAssetGridLayout({ galleryWidth: 1000, workspaceWidth: 1400, inAssetsMain: true, compact: false, ...overrides });

  it('mirrors the filmstrip rule at any width', () => {
    expect(layout({ compact: true, galleryWidth: 300 })).toEqual({ columns: 1, template: 'minmax(0, 1fr)', gap: 8, minColumnWidth: 0 });
    expect(layout({ compact: true, galleryWidth: 1200 })).toEqual({ columns: 1, template: 'minmax(0, 1fr)', gap: 8, minColumnWidth: 0 });
  });

  it('mirrors `.om-assets-main .om-asset-grid` auto-fill at a 200px minimum and a 20px gap', () => {
    expect(layout({ galleryWidth: 1000 })).toEqual({
      columns: 4,
      template: 'repeat(auto-fill, minmax(min(200px, 100%), 1fr))',
      gap: 20,
      minColumnWidth: 200,
    });
    // 620px fits three 190px columns (610px) but only two 200px ones (640px).
    expect(layout({ galleryWidth: 620, inAssetsMain: false }).columns).toBe(3);
    expect(layout({ galleryWidth: 620, inAssetsMain: true }).columns).toBe(2);
  });

  it('mirrors `@container asset-gallery (max-width: 520px)`', () => {
    expect(layout({ galleryWidth: 520, workspaceWidth: 1400 })).toEqual({ columns: 2, template: 'repeat(2, minmax(0, 1fr))', gap: 12, minColumnWidth: 0 });
    // One pixel wider falls back to auto-fill, still two columns but with the 20px gap.
    expect(layout({ galleryWidth: 521, workspaceWidth: 1400 })).toEqual({
      columns: 2,
      template: 'repeat(auto-fill, minmax(min(200px, 100%), 1fr))',
      gap: 20,
      minColumnWidth: 200,
    });
    // The gallery query names the assets pane, so a picker at the same width keeps auto-fill.
    expect(layout({ galleryWidth: 520, workspaceWidth: 1400, inAssetsMain: false }).gap).toBe(20);
  });

  it('mirrors `@container asset-workspace (max-width: 700px)` for any grid inside the workspace', () => {
    expect(layout({ galleryWidth: 660, workspaceWidth: 700, inAssetsMain: false })).toEqual({ columns: 2, template: 'repeat(2, minmax(0, 1fr))', gap: 12, minColumnWidth: 0 });
    expect(layout({ galleryWidth: 343, workspaceWidth: 500 })).toEqual({ columns: 2, template: 'repeat(2, minmax(0, 1fr))', gap: 12, minColumnWidth: 0 });
    expect(layout({ galleryWidth: 720, workspaceWidth: 701 }).columns).toBe(3);
    expect(layout({ galleryWidth: 720, workspaceWidth: 701 }).gap).toBe(20);
  });

  it('stays at one column when no geometry has been measured yet', () => {
    expect(layout({ galleryWidth: 0, workspaceWidth: 0 }).columns).toBe(1);
  });
});

describe('packJustifiedGenerationRows', () => {
  it('packs mixed aspect ratios into justified rows and keeps trailing partial row left-aligned', () => {
    const entries = [
      { item: 'a', aspectRatio: 16 / 9 },
      { item: 'b', aspectRatio: 9 / 16 },
      { item: 'c', aspectRatio: 16 / 9 },
      { item: 'd', aspectRatio: 1 },
      { item: 'e', aspectRatio: 16 / 9 },
    ];
    const rows = packJustifiedGenerationRows(entries, 1000, 240, 10);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.flatMap(r => r.items)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(rows[0].isLastRow).toBe(false);
    expect(rows[rows.length - 1].isLastRow).toBe(true);
    for (const row of rows) {
      expect(row.height).toBeGreaterThanOrEqual(60);
      expect(row.height).toBeLessThanOrEqual(360);
    }
  });

  it('resolves modality and density row heights matching assets.css rules', () => {
    expect(resolveGenerationRowHeight({ modality: 'image', density: 'compact', containerWidth: 1000, viewportHeight: 900, isFew: false })).toBe(160);
    expect(resolveGenerationRowHeight({ modality: 'image', density: 'comfortable', containerWidth: 1000, viewportHeight: 900, isFew: false })).toBe(240);
    expect(resolveGenerationRowHeight({ modality: 'image', density: 'large', containerWidth: 1000, viewportHeight: 900, isFew: false })).toBe(360);
    expect(resolveGenerationRowHeight({ modality: 'image', density: 'large', containerWidth: 480, viewportHeight: 900, isFew: false })).toBe(180);
    expect(resolveGenerationRowHeight({ modality: 'video', density: 'comfortable', containerWidth: 1000, viewportHeight: 900, isFew: false })).toBe(342);
  });
});

describe('extractPinnedVirtualRange', () => {
  it('keeps out-of-viewport pinned row indexes mounted in sorted order', () => {
    const range = { startIndex: 0, endIndex: 4, overscan: 2, count: 40 };
    expect(extractPinnedVirtualRange(range, [25, 2, 99, -1])).toEqual([0, 1, 2, 3, 4, 5, 6, 25]);
  });
});

describe('useWindowViewportHeight', () => {
  it('follows the window viewport that `vh` resolves against, not the scroll container', () => {
    const previous = window.innerHeight;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 640 });

    function Harness() {
      return <div data-height={String(useWindowViewportHeight())} />;
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    mountedRoots.push({ unmount: () => root.unmount(), host });

    try {
      act(() => root.render(<Harness />));
      const node = host.querySelector<HTMLElement>('[data-height]')!;
      expect(node.dataset.height).toBe('640');

      act(() => {
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
        window.dispatchEvent(new Event('resize'));
      });
      expect(node.dataset.height).toBe('900');
    } finally {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: previous });
    }
  });
});

describe('useVirtualContainerMetrics context', () => {
  it('reports the ancestor container widths that own the grid recipe', () => {
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        const owner = (this as HTMLElement).closest<HTMLElement>('[data-width]');
        return Number(owner?.dataset.width ?? 0);
      },
    });

    function Harness() {
      const metrics = useVirtualContainerMetrics(true, {
        contextSelectors: ['.om-assets-main', '.om-assets-host', '.om-assets-absent'],
      });
      return (
        <div className="om-assets-host" data-width="900">
          <div className="om-assets-main" data-width="640">
            <div ref={metrics.containerRef} data-width="600" data-context={JSON.stringify(metrics.containerContext)} />
          </div>
        </div>
      );
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    mountedRoots.push({ unmount: () => root.unmount(), host });

    try {
      act(() => root.render(<Harness />));
      const context = JSON.parse(host.querySelector<HTMLElement>('[data-context]')!.dataset.context!) as Record<string, { matched: boolean; width: number }>;
      expect(context['.om-assets-main']).toEqual({ matched: true, width: 640 });
      expect(context['.om-assets-host']).toEqual({ matched: true, width: 900 });
      expect(context['.om-assets-absent']).toEqual({ matched: false, width: 0 });
    } finally {
      if (origClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth);
    }
  });
});

describe('useVirtualRows', () => {
  it('falls back cleanly when container geometry is zero (Happy DOM default)', () => {
    const items = Array.from({ length: 40 }, (_, i) => `item-${i}`);
    function Harness() {
      const metrics = useVirtualContainerMetrics(true);
      const rows = useVirtualRows({
        metrics,
        rowCount: items.length,
        estimateRowHeight: () => 100,
      });
      return (
        <div ref={metrics.containerRef} data-virtualized={String(rows.virtualized)}>
          {!rows.pending && !rows.virtualized && items.map(id => <div key={id} className="row">{id}</div>)}
        </div>
      );
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    mountedRoots.push({ unmount: () => root.unmount(), host });

    act(() => root.render(<Harness />));
    expect(host.querySelector('[data-virtualized]')?.getAttribute('data-virtualized')).toBe('false');
    expect(host.querySelectorAll('.row').length).toBe(40);
  });

  it('virtualizes rows and preserves pinned rows when scroll container has real geometry', () => {
    const items = Array.from({ length: 60 }, (_, i) => `row-${i}`);

    function Harness() {
      const metrics = useVirtualContainerMetrics(true);
      const rows = useVirtualRows({
        metrics,
        rowCount: items.length,
        estimateRowHeight: () => 200,
        overscan: 2,
        pinnedRowIndexes: [45],
      });
      return (
        <div style={{ overflowY: 'auto', height: 600, width: 1000 }} data-scroll-host>
          <div ref={metrics.containerRef} data-virtualized={String(rows.virtualized)} style={rows.virtualized ? { position: 'relative', height: rows.totalSize } : undefined}>
            {rows.virtualized
              ? rows.virtualItems.map(vr => (
                  <div key={items[vr.index]} className="vrow" data-index={vr.index}>
                    {items[vr.index]}
                  </div>
                ))
              : null}
          </div>
        </div>
      );
    }

    const host = document.createElement('div');
    document.body.appendChild(host);

    // Provide deterministic geometry on the scroll container and list container.
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return 1000; } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return 600; } });

    try {
      const root = createRoot(host);
      mountedRoots.push({ unmount: () => root.unmount(), host });
      act(() => root.render(<Harness />));

      const grid = host.querySelector('[data-virtualized]');
      expect(grid?.getAttribute('data-virtualized')).toBe('true');

      const renderedIndexes = Array.from(host.querySelectorAll<HTMLElement>('.vrow')).map(el => Number(el.dataset.index));
      expect(renderedIndexes.length).toBeGreaterThan(0);
      expect(renderedIndexes.length).toBeLessThan(20);
      expect(renderedIndexes).toContain(0);
      expect(renderedIndexes).toContain(45);
    } finally {
      if (origClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth);
      if (origClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientHeight);
    }
  });

  it('retains virtualized state when temporarily hidden (0x0 KeepAlive) and updates scrollMargin on preceding sibling resize', () => {
    const items = Array.from({ length: 60 }, (_, i) => `row-${i}`);
    const observed = new Set<Element>();
    const resizeCallbacks = new Set<() => void>();
    const origRO = globalThis.ResizeObserver;

    class MockResizeObserver {
      private trigger: () => void;
      constructor(cb: ResizeObserverCallback) {
        this.trigger = () => cb([], this as unknown as ResizeObserver);
        resizeCallbacks.add(this.trigger);
      }
      observe(el: Element) { observed.add(el); }
      unobserve(el: Element) { observed.delete(el); }
      disconnect() { resizeCallbacks.delete(this.trigger); }
    }
    const emitAllResizes = () => {
      for (const trigger of [...resizeCallbacks]) trigger();
    };
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    let visible = true;
    let listTop = 100;
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return visible ? 1000 : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return visible ? 600 : 0; } });

    function Harness() {
      const metrics = useVirtualContainerMetrics(true);
      const rows = useVirtualRows({
        metrics,
        rowCount: items.length,
        estimateRowHeight: () => 200,
        overscan: 1,
      });
      return (
        <div style={{ overflowY: 'auto', height: 600, width: 1000 }} data-scroller>
          <div data-header-sibling />
          <div>
            <div ref={metrics.containerRef} data-virtualized={String(rows.virtualized)} data-scroll-margin={String(rows.scrollMargin)}>
              {rows.virtualized ? rows.virtualItems.map(vr => <div key={vr.index} className="vrow" />) : null}
            </div>
          </div>
        </div>
      );
    }

    const host = document.createElement('div');
    document.body.appendChild(host);
    const origBCR = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function mockBCR() {
      if (this.hasAttribute('data-virtualized')) {
        return { top: listTop, left: 0, right: 1000, bottom: listTop + 600, width: 1000, height: 600, x: 0, y: listTop, toJSON() {} };
      }
      return { top: 0, left: 0, right: 1000, bottom: 600, width: 1000, height: 600, x: 0, y: 0, toJSON() {} };
    };

    try {
      const root = createRoot(host);
      mountedRoots.push({ unmount: () => root.unmount(), host });
      act(() => root.render(<Harness />));

      const grid = host.querySelector<HTMLElement>('[data-virtualized]')!;
      const headerSibling = host.querySelector<HTMLElement>('[data-header-sibling]')!;
      expect(grid.dataset.virtualized).toBe('true');
      expect(grid.dataset.scrollMargin).toBe('100');
      expect(observed.has(headerSibling)).toBe(true);

      // Preceding sibling expands by 180px: ResizeObserver refreshes scrollMargin.
      listTop = 280;
      act(() => emitAllResizes());
      expect(grid.dataset.scrollMargin).toBe('280');

      // Container temporarily hidden (KeepAlive display: none -> 0x0): stays virtualized.
      visible = false;
      act(() => emitAllResizes());
      expect(grid.dataset.virtualized).toBe('true');
      expect(host.querySelectorAll('.vrow').length).toBeLessThan(20);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origBCR;
      globalThis.ResizeObserver = origRO;
      if (origClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth);
      if (origClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientHeight);
    }
  });
});
