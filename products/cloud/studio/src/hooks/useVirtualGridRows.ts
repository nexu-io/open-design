import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  defaultRangeExtractor,
  useVirtualizer,
  type Range,
  type VirtualItem,
} from '@tanstack/react-virtual';
import { findScrollContainer } from '../utils/scrollActivity';

export const DEFAULT_VIRTUALIZE_THRESHOLD = 16;

export type VirtualListPhase = 'pending' | 'virtual' | 'fallback';

export interface VirtualContainerMetrics {
  readonly containerRef: (node: HTMLDivElement | null) => void;
  readonly scrollElement: HTMLElement | null;
  readonly containerWidth: number;
  readonly viewportHeight: number;
  readonly scrollMargin: number;
  readonly phase: VirtualListPhase;
  /** Content-box widths of the ancestor containers named in `contextSelectors`, keyed by selector. */
  readonly containerContext: Readonly<Record<string, VirtualContainerContext>>;
}

export interface VirtualContainerContext {
  /** True when an ancestor matched the requested selector. */
  readonly matched: boolean;
  /** The matched ancestor's content-box inline size, the measure a CSS `@container` query uses. */
  readonly width: number;
}

export interface VirtualContainerMetricsOptions {
  /**
   * Ancestor selectors that own the CSS `@container` queries this list's geometry follows, such as
   * `.om-assets-host` for `asset-workspace`. Each match is reported in `containerContext` so a
   * virtual layout can mirror the stylesheet's breakpoints instead of guessing them.
   */
  readonly contextSelectors?: readonly string[];
}

export interface JustifiedRowItem<T> {
  readonly item: T;
  readonly aspectRatio: number;
}

export interface JustifiedRow<T> {
  readonly items: readonly T[];
  readonly height: number;
  readonly isLastRow: boolean;
}

/** Computes responsive column count matching CSS `repeat(auto-fill, minmax(minColumnWidth, 1fr))`. */
export function computeGridColumns(
  containerWidth: number,
  minColumnWidth: number,
  gap: number,
  forceColumns?: number,
): number {
  if (forceColumns !== undefined && forceColumns >= 1) {
    return Math.floor(forceColumns);
  }
  if (containerWidth <= 0 || !Number.isFinite(minColumnWidth) || minColumnWidth <= 0) {
    return 1;
  }
  const safeGap = Math.max(0, gap);
  return Math.max(1, Math.floor((containerWidth + safeGap) / (minColumnWidth + safeGap)));
}

/**
 * `assets.css` asset grid recipe, as the stylesheet declares it. The virtual rows and the static
 * grid both read these values so a list cannot change density when it crosses the virtualization
 * threshold.
 */
export const ASSET_GRID_AUTO_FILL_MIN_COLUMN = 190;
export const ASSET_GRID_MAIN_MIN_COLUMN = 200;
export const ASSET_GRID_GAP = 20;
export const ASSET_GRID_NARROW_COLUMNS = 2;
export const ASSET_GRID_NARROW_GAP = 12;
export const ASSET_GRID_FILMSTRIP_COLUMNS = 1;
export const ASSET_GRID_FILMSTRIP_GAP = 8;
/** `@container asset-workspace (max-width: 700px)`. */
export const ASSET_WORKSPACE_NARROW_MAX_WIDTH = 700;
/** `@container asset-gallery (max-width: 520px)`. */
export const ASSET_GALLERY_NARROW_MAX_WIDTH = 520;

export interface AssetGridLayout {
  readonly columns: number;
  /** The `grid-template-columns` value the static grid resolves to at the same geometry. */
  readonly template: string;
  readonly gap: number;
  readonly minColumnWidth: number;
}

export interface AssetGridLayoutInput {
  /** Inline size the grid resolves against; equals the `asset-gallery` container's content box. */
  readonly galleryWidth: number;
  /** `.om-assets-host` content-box inline size, the `asset-workspace` container. */
  readonly workspaceWidth: number;
  /** True under `.om-assets-main`, whose rule raises the auto-fill minimum from 190px to 200px. */
  readonly inAssetsMain: boolean;
  /** Filmstrip presentation (`.om-asset-filmstrip`): one column at an 8px gap. */
  readonly compact: boolean;
}

/**
 * Resolves the column recipe `.om-asset-grid` computes, in stylesheet cascade order:
 * `.om-asset-filmstrip` one column, then the two narrow container queries, then auto-fill.
 */
export function resolveAssetGridLayout({
  galleryWidth,
  workspaceWidth,
  inAssetsMain,
  compact,
}: AssetGridLayoutInput): AssetGridLayout {
  if (compact) {
    return {
      columns: ASSET_GRID_FILMSTRIP_COLUMNS,
      template: 'minmax(0, 1fr)',
      gap: ASSET_GRID_FILMSTRIP_GAP,
      minColumnWidth: 0,
    };
  }
  const narrow = (inAssetsMain && galleryWidth > 0 && galleryWidth <= ASSET_GALLERY_NARROW_MAX_WIDTH)
    || (workspaceWidth > 0 && workspaceWidth <= ASSET_WORKSPACE_NARROW_MAX_WIDTH);
  if (narrow) {
    return {
      columns: ASSET_GRID_NARROW_COLUMNS,
      template: `repeat(${ASSET_GRID_NARROW_COLUMNS}, minmax(0, 1fr))`,
      gap: ASSET_GRID_NARROW_GAP,
      minColumnWidth: 0,
    };
  }
  const minColumnWidth = inAssetsMain ? ASSET_GRID_MAIN_MIN_COLUMN : ASSET_GRID_AUTO_FILL_MIN_COLUMN;
  return {
    columns: computeGridColumns(galleryWidth, minColumnWidth, ASSET_GRID_GAP),
    template: `repeat(auto-fill, minmax(min(${minColumnWidth}px, 100%), 1fr))`,
    gap: ASSET_GRID_GAP,
    minColumnWidth,
  };
}

/**
 * Reads the window viewport height. `--gen-row-h` is declared in `vh`, which resolves against the
 * window, not against the generations pane's scroll container.
 */
export function useWindowViewportHeight(): number {
  const read = () => (typeof window === 'undefined' ? 0 : Math.round(window.innerHeight));
  const [height, setHeight] = useState(read);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const measure = () => setHeight(previous => {
      const next = read();
      return next === previous ? previous : next;
    });
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('orientationchange', measure);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('orientationchange', measure);
    };
  }, []);
  return height;
}

/** Mirrors `.om-gen-history` CSS custom property `--gen-row-h` for justified row packing. */
export function resolveGenerationRowHeight({
  modality,
  density,
  containerWidth,
  viewportHeight,
  isFew,
}: {
  modality: 'image' | 'video';
  density: 'compact' | 'comfortable' | 'large';
  containerWidth: number;
  viewportHeight: number;
  isFew: boolean;
}): number {
  if (containerWidth > 0 && containerWidth <= 520) {
    return 180;
  }
  const vh = viewportHeight > 0 ? viewportHeight : 900;
  if (isFew && density !== 'compact') {
    return Math.round(Math.min(vh * 0.62, 640));
  }
  if (modality === 'video') {
    if (density === 'compact') return 180;
    if (density === 'large') return Math.round(Math.min(520, Math.max(300, vh * 0.5)));
    return Math.round(Math.min(400, Math.max(220, vh * 0.38)));
  }
  if (density === 'compact') return 160;
  if (density === 'large') return 360;
  return 240;
}

/**
 * Packs aspect-ratio-sized media cards into equal-height justified rows matching
 * `.om-gen-flow`'s flex-wrap geometry so each row can be virtualized independently.
 */
export function packJustifiedGenerationRows<T>(
  entries: readonly JustifiedRowItem<T>[],
  containerWidth: number,
  targetRowHeight: number,
  gap: number,
): JustifiedRow<T>[] {
  if (entries.length === 0) return [];
  const safeWidth = Math.max(1, containerWidth);
  const safeRowHeight = Math.max(60, targetRowHeight);
  const safeGap = Math.max(0, gap);

  const rows: JustifiedRow<T>[] = [];
  let current: JustifiedRowItem<T>[] = [];
  let currentNaturalWidth = 0;

  const flush = (isLastRow: boolean) => {
    if (current.length === 0) return;
    const sumAr = current.reduce((total, entry) => total + entry.aspectRatio, 0);
    const availableWidth = Math.max(1, safeWidth - safeGap * (current.length - 1));
    const exactHeight = availableWidth / Math.max(0.1, sumAr);
    const height = isLastRow
      ? Math.round(Math.min(safeRowHeight, exactHeight))
      : Math.round(Math.min(safeRowHeight * 1.5, exactHeight));
    rows.push({
      items: current.map(entry => entry.item),
      height: Math.max(60, height),
      isLastRow,
    });
    current = [];
    currentNaturalWidth = 0;
  };

  for (const entry of entries) {
    const ar = Number.isFinite(entry.aspectRatio) && entry.aspectRatio > 0
      ? Math.min(3, Math.max(0.35, entry.aspectRatio))
      : 1;
    const normalized: JustifiedRowItem<T> = { item: entry.item, aspectRatio: ar };
    const itemWidth = safeRowHeight * ar;
    const nextWidth = current.length === 0
      ? itemWidth
      : currentNaturalWidth + safeGap + itemWidth;

    if (current.length > 0 && nextWidth > safeWidth) {
      flush(false);
    }
    current.push(normalized);
    currentNaturalWidth = current.length === 1 ? itemWidth : currentNaturalWidth + safeGap + itemWidth;
  }

  flush(true);
  return rows;
}

/** Preserves pinned row indexes (focused, active, open menu/popover) inside the virtual range. */
export function extractPinnedVirtualRange(
  range: Range,
  pinnedRowIndexes: readonly number[],
): number[] {
  const base = defaultRangeExtractor(range);
  if (pinnedRowIndexes.length === 0) return base;
  const merged = new Set(base);
  for (const index of pinnedRowIndexes) {
    if (index >= 0 && index < range.count) {
      merged.add(index);
    }
  }
  return merged.size === base.length
    ? base
    : [...merged].sort((left, right) => left - right);
}

function computeScrollMargin(listEl: HTMLElement, scrollEl: HTMLElement): number {
  const listRect = listEl.getBoundingClientRect();
  if (scrollEl === document.documentElement || scrollEl === document.body) {
    return Math.max(0, Math.round(listRect.top + window.scrollY));
  }
  const scrollRect = scrollEl.getBoundingClientRect();
  return Math.max(0, Math.round(listRect.top - scrollRect.top + scrollEl.scrollTop));
}

/** Content-box inline size, the size a CSS `@container` query compares against its breakpoint. */
export function contentInlineSize(element: HTMLElement): number {
  const style = typeof window === 'undefined' ? null : window.getComputedStyle(element);
  const paddingStart = style ? Number.parseFloat(style.paddingLeft) || 0 : 0;
  const paddingEnd = style ? Number.parseFloat(style.paddingRight) || 0 : 0;
  return Math.max(0, Math.round(element.clientWidth - paddingStart - paddingEnd));
}

function readContainerContext(
  listEl: HTMLElement,
  contextSelectors: readonly string[],
): Record<string, VirtualContainerContext> {
  const context: Record<string, VirtualContainerContext> = {};
  for (const selector of contextSelectors) {
    const ancestor = listEl.closest<HTMLElement>(selector);
    context[selector] = ancestor
      ? { matched: true, width: contentInlineSize(ancestor) }
      : { matched: false, width: 0 };
  }
  return context;
}

function sameContainerContext(
  left: Readonly<Record<string, VirtualContainerContext>>,
  right: Readonly<Record<string, VirtualContainerContext>>,
): boolean {
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every(key => left[key]?.matched === right[key]?.matched && left[key]?.width === right[key]?.width);
}

/**
 * Observes a list container's width, nearest vertical scroll container, viewport height,
 * and relative `scrollMargin`. Transitions synchronously before first paint in browsers
 * and falls back cleanly when layout geometry is zero (such as unit-test DOMs).
 * Pass `contextSelectors` to also track the ancestor containers whose CSS `@container`
 * breakpoints govern this list's column recipe.
 */
export function useVirtualContainerMetrics(
  enabled: boolean,
  { contextSelectors }: VirtualContainerMetricsOptions = {},
): VirtualContainerMetrics {
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null);
  const selectorsKey = (contextSelectors ?? []).join('|');
  const [state, setState] = useState<{
    scrollElement: HTMLElement | null;
    containerWidth: number;
    viewportHeight: number;
    scrollMargin: number;
    containerContext: Record<string, VirtualContainerContext>;
    measuredForNode: HTMLDivElement | null;
  }>({
    scrollElement: null,
    containerWidth: 0,
    viewportHeight: 0,
    scrollMargin: 0,
    containerContext: {},
    measuredForNode: null,
  });

  const containerRef = useCallback((node: HTMLDivElement | null) => {
    setListEl(prev => (prev === node ? prev : node));
  }, []);

  useLayoutEffect(() => {
    if (!enabled || !listEl) return;
    const selectors = selectorsKey === '' ? [] : selectorsKey.split('|');

    const measure = () => {
      const scrollEl = findScrollContainer(listEl);
      const containerWidth = Math.round(listEl.clientWidth);
      const viewportHeight = scrollEl ? Math.round(scrollEl.clientHeight) : 0;
      const scrollMargin = scrollEl ? computeScrollMargin(listEl, scrollEl) : 0;
      const containerContext = readContainerContext(listEl, selectors);

      setState(prev => {
        // Keep the last valid geometry when a previously measured container is temporarily
        // hidden (`display: none`, such as a KeepAlive background route or mobile tab switch),
        // so hidden routes do not fall back to mounting the entire unvirtualized list.
        if (
          prev.measuredForNode === listEl
          && prev.containerWidth > 0
          && prev.viewportHeight > 0
          && containerWidth === 0
          && viewportHeight === 0
        ) {
          return prev;
        }
        if (
          prev.measuredForNode === listEl
          && prev.scrollElement === scrollEl
          && prev.containerWidth === containerWidth
          && prev.viewportHeight === viewportHeight
          && prev.scrollMargin === scrollMargin
          && sameContainerContext(prev.containerContext, containerContext)
        ) {
          return prev;
        }
        return {
          scrollElement: scrollEl,
          containerWidth,
          viewportHeight,
          scrollMargin,
          containerContext,
          measuredForNode: listEl,
        };
      });
    };

    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    const scrollEl = findScrollContainer(listEl);
    // Observe the list, its scroll ancestor, intermediate wrappers, and preceding siblings
    // inside the scroll container so height shifts above the list update `scrollMargin`.
    let current: HTMLElement | null = listEl;
    while (current && current !== scrollEl) {
      observer.observe(current);
      let sibling = current.previousElementSibling;
      while (sibling) {
        observer.observe(sibling);
        sibling = sibling.previousElementSibling;
      }
      current = current.parentElement;
    }
    if (scrollEl) observer.observe(scrollEl);
    for (const selector of selectors) {
      const ancestor = listEl.closest<HTMLElement>(selector);
      if (ancestor) observer.observe(ancestor);
    }
    return () => observer.disconnect();
  }, [enabled, listEl, selectorsKey]);

  if (!enabled) {
    return {
      containerRef,
      scrollElement: null,
      containerWidth: state.containerWidth,
      viewportHeight: state.viewportHeight,
      scrollMargin: state.scrollMargin,
      phase: 'fallback',
      containerContext: state.containerContext,
    };
  }

  if (!listEl || state.measuredForNode !== listEl) {
    return {
      containerRef,
      scrollElement: null,
      containerWidth: 0,
      viewportHeight: 0,
      scrollMargin: 0,
      phase: 'pending',
      containerContext: state.containerContext,
    };
  }

  const canVirtualize = Boolean(
    state.scrollElement && state.containerWidth > 0 && state.viewportHeight > 0,
  );

  return {
    containerRef,
    scrollElement: state.scrollElement,
    containerWidth: state.containerWidth,
    viewportHeight: state.viewportHeight,
    scrollMargin: state.scrollMargin,
    phase: canVirtualize ? 'virtual' : 'fallback',
    containerContext: state.containerContext,
  };
}

export interface UseVirtualRowsOptions {
  metrics: VirtualContainerMetrics;
  rowCount: number;
  estimateRowHeight: (rowIndex: number) => number;
  getRowKey?: (rowIndex: number) => string | number;
  gap?: number;
  overscan?: number;
  pinnedRowIndexes?: readonly number[];
  /** Change this key when row geometry inputs (columns, density, modality) change. */
  measureKey?: string | number;
}

export interface UseVirtualRowsResult {
  readonly virtualized: boolean;
  readonly pending: boolean;
  readonly virtualItems: readonly VirtualItem[];
  readonly totalSize: number;
  readonly scrollMargin: number;
  readonly measureElement: (node: HTMLElement | null) => void;
  readonly scrollToIndex: (
    index: number,
    options?: { align?: 'auto' | 'start' | 'center' | 'end'; behavior?: 'auto' | 'smooth' },
  ) => void;
}

const EMPTY_PINNED: readonly number[] = [];

export function useVirtualRows({
  metrics,
  rowCount,
  estimateRowHeight,
  getRowKey,
  gap = 0,
  overscan = 3,
  pinnedRowIndexes = EMPTY_PINNED,
  measureKey,
}: UseVirtualRowsOptions): UseVirtualRowsResult {
  const virtualized = metrics.phase === 'virtual' && rowCount > 0;
  const scrollElementRef = useRef<HTMLElement | null>(null);
  scrollElementRef.current = metrics.scrollElement;

  const rangeExtractor = useCallback(
    (range: Range) => extractPinnedVirtualRange(range, pinnedRowIndexes),
    [pinnedRowIndexes],
  );

  const initialRect = useMemo(
    () => (
      metrics.containerWidth > 0 && metrics.viewportHeight > 0
        ? { width: metrics.containerWidth, height: metrics.viewportHeight }
        : undefined
    ),
    [metrics.containerWidth, metrics.viewportHeight],
  );

  const initialOffset = useCallback(() => scrollElementRef.current?.scrollTop ?? 0, []);

  const virtualizer = useVirtualizer({
    enabled: virtualized,
    useFlushSync: false,
    count: virtualized ? rowCount : 0,
    getScrollElement: () => scrollElementRef.current,
    estimateSize: estimateRowHeight,
    getItemKey: getRowKey,
    gap,
    overscan,
    scrollMargin: metrics.scrollMargin,
    initialRect,
    initialOffset,
    rangeExtractor,
  });

  const prevMeasureSigRef = useRef<string | null>(null);
  const measureSig = `${measureKey ?? ''}|${metrics.containerWidth}`;

  useLayoutEffect(() => {
    if (!virtualized) {
      prevMeasureSigRef.current = null;
      return;
    }
    const prev = prevMeasureSigRef.current;
    prevMeasureSigRef.current = measureSig;
    if (prev === null || prev === measureSig) return;
    virtualizer.measure();
    for (const node of virtualizer.elementsCache.values()) {
      if (node.isConnected) {
        virtualizer.measureElement(node);
      }
    }
  }, [virtualized, measureSig, virtualizer]);

  const scrollToIndex = useCallback(
    (
      index: number,
      options?: { align?: 'auto' | 'start' | 'center' | 'end'; behavior?: 'auto' | 'smooth' },
    ) => {
      if (!virtualized || index < 0 || index >= rowCount) return;
      virtualizer.scrollToIndex(index, options);
    },
    [virtualized, rowCount, virtualizer],
  );

  return {
    virtualized,
    pending: metrics.phase === 'pending',
    virtualItems: virtualized ? virtualizer.getVirtualItems() : [],
    totalSize: virtualized ? virtualizer.getTotalSize() : 0,
    scrollMargin: metrics.scrollMargin,
    measureElement: virtualizer.measureElement,
    scrollToIndex,
  };
}
