import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import type { GameCard } from '../../../../shared/game-contract';
import type { TrialPlayer } from './gameCatalogRuntime';
import { useTrialPlayIntent } from './useTrialPlayIntent';
import { computeColumnWindow, computeMasonryLayout, rangeSignature, readWindowBounds, type MasonryColumnWindow } from './gameMasonryLayout';
import { gamePreviewUrl } from './gamePreviewUrl';
import { findScrollContainer } from '../../utils/scrollActivity';
import { AssetHoverVideo } from '../AssetHoverVideo';

function gameCardAt(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>('[data-game-preview-id]') : null;
}

export { computeColumnWindow, computeMasonryLayout } from './gameMasonryLayout';
export type { MasonryColumnEntry, MasonryColumnLayout, MasonryColumnWindow, MasonryLayout } from './gameMasonryLayout';
export { orderGameGalleryDefault } from '../../../../shared/game-gallery';

export const VIEWPORT_AUTOPLAY_DELAY_MS = 650;
export const VIEWPORT_AFTER_SCROLL_DELAY_MS = 300;
export const VIEWPORT_STAGGER_STEP_MS = 60;
/** Snappier than the global 160ms scrollActivity settle so post-scroll preview waves start without feeling sluggish. */
export const VIEWPORT_PREVIEW_SCROLL_SETTLE_MS = 90;
export const HOVER_AUTOPLAY_DELAY_MS = 150;
export const MAX_CONCURRENT_PREVIEWS = 12;
export const DEFAULT_GAME_MASONRY_VIRTUALIZE_THRESHOLD = 16;

const HOVER_VIDEO_CLASS_NAME = 'pointer-events-none absolute inset-0 block h-full w-full object-cover';

function computeScrollMargin(listEl: HTMLElement, scrollEl: HTMLElement): number {
  const listRect = listEl.getBoundingClientRect();
  if (scrollEl === document.documentElement || scrollEl === document.body) {
    return Math.max(0, Math.round(listRect.top + window.scrollY));
  }
  const scrollRect = scrollEl.getBoundingClientRect();
  return Math.max(0, Math.round(listRect.top - scrollRect.top + scrollEl.scrollTop));
}

function reducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface ViewportMetrics {
  readonly measured: boolean;
  readonly width: number;
  readonly scrollElement: HTMLElement | null;
  readonly viewportHeight: number;
  readonly scrollMargin: number;
}

/** Places each cover in the shortest column using its declared game orientation, virtualizing off-screen cards when scrolled. */
export const GameMasonry = memo(function GameMasonry({
  games,
  render,
  active = true,
  pending = false,
  trialPlayer,
  onPreloadGameFeed,
  minColumn = 260,
  gap = 12,
  fixedAspectRatio,
  extraCardHeight = 0,
  className = 'om-game-masonry',
  columnClassName = 'om-game-masonry-column',
  virtualize = true,
  virtualizeThreshold = DEFAULT_GAME_MASONRY_VIRTUALIZE_THRESHOLD,
}: {
  games: readonly GameCard[];
  render: (game: GameCard, coverAspectRatio: number, preview: ReactNode) => ReactNode;
  active?: boolean;
  /** Keeps earlier cards visible but not usable while their replacements load. */
  pending?: boolean;
  trialPlayer?: TrialPlayer;
  onPreloadGameFeed?: () => void;
  minColumn?: number;
  gap?: number;
  fixedAspectRatio?: number;
  extraCardHeight?: number;
  className?: string;
  columnClassName?: string;
  virtualize?: boolean;
  virtualizeThreshold?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const { pointer: trialPointer, focus: trialFocus, cancel: cancelTrial } = useTrialPlayIntent(onPreloadGameFeed, active, trialPlayer);
  const gamesById = useMemo(() => new Map(games.map(game => [game.id, game])), [games]);
  const [metrics, setMetrics] = useState<ViewportMetrics>({
    measured: false,
    width: 0,
    scrollElement: null,
    viewportHeight: 0,
    scrollMargin: 0,
  });
  const [scrollTop, setScrollTop] = useState(0);
  const scrollTopRef = useRef(0);
  scrollTopRef.current = scrollTop;
  const [focusedGameId, setFocusedGameId] = useState<string | undefined>();
  const [hoveredPreviewId, setHoveredPreviewId] = useState<string>();
  const [viewportPreviewIds, setViewportPreviewIds] = useState<string[]>([]);
  const [observeGeneration, setObserveGeneration] = useState(0);
  const pointer = useRef<{ x: number; y: number } | undefined>(undefined);
  const hoveredId = useRef<string | undefined>(undefined);
  const hoverTimer = useRef<number | undefined>(undefined);
  const visibleRatios = useRef<Map<string, number>>(new Map());
  const visibleElements = useRef<Map<string, HTMLElement>>(new Map());
  const readyViewportIds = useRef<Set<string>>(new Set());
  const dwellTimers = useRef<Map<string, number>>(new Map());
  const dwellTargetTimes = useRef<Map<string, number>>(new Map());
  const scrollSettleTimer = useRef<number | undefined>(undefined);
  const scrollDirection = useRef<'down' | 'up'>('down');
  const lastScrollTop = useRef(0);
  const previewObserverRef = useRef<IntersectionObserver | null>(null);
  const observedCardsRef = useRef<Map<string, HTMLElement>>(new Map());
  const previewElementsRef = useRef<Map<string, { src: string; element: ReactNode }>>(new Map());
  const mountedColumnIdsRef = useRef<string[][]>([]);

  const clearDwellTimer = useCallback((id: string) => {
    const timer = dwellTimers.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      dwellTimers.current.delete(id);
    }
    dwellTargetTimes.current.delete(id);
  }, []);

  const clearPendingDwellTimers = useCallback(() => {
    for (const timer of dwellTimers.current.values()) window.clearTimeout(timer);
    dwellTimers.current.clear();
    dwellTargetTimes.current.clear();
  }, []);

  const clearAllViewportPreviews = useCallback(() => {
    window.clearTimeout(scrollSettleTimer.current);
    scrollSettleTimer.current = undefined;
    clearPendingDwellTimers();
    readyViewportIds.current.clear();
    visibleRatios.current.clear();
    visibleElements.current.clear();
    setViewportPreviewIds(prev => (prev.length ? [] : prev));
  }, [clearPendingDwellTimers]);

  const syncViewportPreviews = useCallback(() => {
    if (!active || document.hidden || reducedMotion()) {
      setViewportPreviewIds(prev => (prev.length ? [] : prev));
      return;
    }
    const ordered = [...readyViewportIds.current]
      .filter(id => (visibleRatios.current.get(id) ?? 0) >= 0.15 && Boolean(gamePreviewUrl(id)))
      .sort((a, b) => (visibleRatios.current.get(b) ?? 0) - (visibleRatios.current.get(a) ?? 0))
      .slice(0, MAX_CONCURRENT_PREVIEWS);
    setViewportPreviewIds(prev => (
      prev.length === ordered.length && prev.every((id, idx) => id === ordered[idx]) ? prev : ordered
    ));
  }, [active]);

  const stopPreview = useCallback(() => {
    hoveredId.current = undefined;
    window.clearTimeout(hoverTimer.current);
    setHoveredPreviewId(undefined);
  }, []);
  const resetHover = useCallback(() => {
    pointer.current = undefined;
    trialPointer.cancel();
    stopPreview();
  }, [stopPreview, trialPointer]);

  const syncHoveredCard = useCallback((card: HTMLElement | null) => {
    const id = card && box.current?.contains(card) ? card.dataset.gamePreviewId : undefined;
    const game = id && gamesById.get(id);
    if (card && game) trialPointer.start(game, card);
    else trialPointer.cancel();
    if (id === hoveredId.current) return;
    stopPreview();
    if (!active || !id || !gamePreviewUrl(id) || document.hidden || reducedMotion()) return;
    hoveredId.current = id;
    hoverTimer.current = window.setTimeout(() => {
      if (box.current?.contains(card)) setHoveredPreviewId(id);
    }, HOVER_AUTOPLAY_DELAY_MS);
  }, [active, gamesById, stopPreview, trialPointer]);

  const rememberPointer = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return false;
    pointer.current = { x: event.clientX, y: event.clientY };
    return true;
  };

  useEffect(() => {
    if (!active) {
      resetHover();
      clearAllViewportPreviews();
      return;
    }
    let scrollFrame: number | undefined;
    const checkAfterScroll = () => {
      if (scrollFrame !== undefined || !pointer.current) return;
      // Scrolling can move cards under a stationary pointer without a pointer event.
      scrollFrame = window.requestAnimationFrame(() => {
        scrollFrame = undefined;
        const position = pointer.current;
        if (position) syncHoveredCard(gameCardAt(document.elementFromPoint(position.x, position.y)));
      });
    };
    const handleVisibility = () => {
      if (document.hidden) {
        resetHover();
        clearAllViewportPreviews();
      } else {
        setObserveGeneration(gen => gen + 1);
      }
    };
    const handleBlur = () => {
      resetHover();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    document.addEventListener('scroll', checkAfterScroll, true);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.clearTimeout(hoverTimer.current);
      if (scrollFrame !== undefined) window.cancelAnimationFrame(scrollFrame);
      document.removeEventListener('visibilitychange', handleVisibility);
      document.removeEventListener('scroll', checkAfterScroll, true);
      window.removeEventListener('blur', handleBlur);
    };
  }, [active, clearAllViewportPreviews, resetHover, syncHoveredCard, syncViewportPreviews]);

  // Measure container width, nearest scroll container, viewport height, and scroll margin before paint.
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      const scrollEl = findScrollContainer(element);
      const nextWidth = Math.round(element.clientWidth);
      const nextViewportHeight = scrollEl ? Math.round(scrollEl.clientHeight) : 0;
      const nextScrollMargin = scrollEl ? computeScrollMargin(element, scrollEl) : 0;
      const nextScrollTop = scrollEl ? Math.round(scrollEl.scrollTop) : 0;

      setMetrics(prev => {
        // Keep the last valid geometry while temporarily hidden (`display: none`, e.g. KeepAlive background route
        // or inactive tab panel) so hidden subtrees do not unvirtualize and mount hundreds of off-screen cards.
        if (
          prev.width > 0
          && prev.viewportHeight > 0
          && (nextWidth === 0 || nextViewportHeight === 0)
        ) {
          return prev;
        }
        if (
          prev.measured
          && prev.width === nextWidth
          && prev.scrollElement === scrollEl
          && prev.viewportHeight === nextViewportHeight
          && prev.scrollMargin === nextScrollMargin
        ) {
          return prev;
        }
        return {
          measured: true,
          width: nextWidth,
          scrollElement: scrollEl,
          viewportHeight: nextViewportHeight,
          scrollMargin: nextScrollMargin,
        };
      });
      if (nextWidth > 0 && nextViewportHeight > 0) {
        setScrollTop(prev => (prev === nextScrollTop ? prev : nextScrollTop));
      }
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    const scrollEl = findScrollContainer(element);
    // Observe intermediate wrappers and preceding siblings inside the scroll container so hero/header
    // height changes above the masonry update `scrollMargin` immediately.
    let current: HTMLElement | null = element;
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
    return () => observer.disconnect();
  }, []);

  const layout = useMemo(
    () => computeMasonryLayout(games, metrics.width, minColumn, gap, fixedAspectRatio, extraCardHeight),
    [games, metrics.width, minColumn, gap, fixedAspectRatio, extraCardHeight],
  );

  // Defer mounting cards past the threshold until useLayoutEffect measures real column/viewport geometry
  // before first paint, avoiding a throwaway full 2-column mount followed by immediate unmount.
  const pendingMeasure = Boolean(virtualize && games.length > virtualizeThreshold && !metrics.measured);

  const isVirtualized = Boolean(
    virtualize
    && games.length > virtualizeThreshold
    && metrics.width > 0
    && metrics.viewportHeight > 0
    && metrics.scrollElement,
  );

  // Track vertical scroll position, updating React state when a column's visible slice changes
  // or when a previously clamped scrollTop needs to align with the real scroll container offset.
  const lastRangeSigRef = useRef<string>('');
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const metricsRef = useRef(metrics);
  metricsRef.current = metrics;

  const syncScrollRange = useCallback(() => {
    const scrollEl = metricsRef.current.scrollElement;
    if (!scrollEl) return;
    const nextTop = Math.round(scrollEl.scrollTop);
    const { scrollMargin, viewportHeight } = metricsRef.current;
    const curLayout = layoutRef.current;
    const maxScrollTop = Math.max(0, scrollMargin + curLayout.totalHeight - viewportHeight);
    const wasClamped = scrollTopRef.current > maxScrollTop;
    const { windowTop, windowBottom } = readWindowBounds(
      nextTop,
      scrollMargin,
      viewportHeight,
      curLayout.totalHeight,
    );
    const nextSig = rangeSignature(curLayout.columns, windowTop, windowBottom);
    if (nextSig !== lastRangeSigRef.current || (wasClamped && nextTop !== scrollTopRef.current)) {
      lastRangeSigRef.current = nextSig;
      setScrollTop(nextTop);
    }
  }, []);

  useLayoutEffect(() => {
    if (!isVirtualized || !metrics.scrollElement) {
      lastRangeSigRef.current = '';
      return;
    }
    const scrollEl = metrics.scrollElement;
    const liveTop = Math.round(scrollEl.scrollTop);
    setScrollTop(prev => (prev === liveTop ? prev : liveTop));
    scrollEl.addEventListener('scroll', syncScrollRange, { passive: true });
    return () => scrollEl.removeEventListener('scroll', syncScrollRange);
  }, [isVirtualized, metrics.scrollElement, syncScrollRange]);

  // Keep React scrollTop aligned after list shrinks so a subsequent list expansion cannot read a stale deep offset.
  useLayoutEffect(() => {
    if (!isVirtualized || !metrics.scrollElement) return;
    const maxScrollTop = Math.max(0, metrics.scrollMargin + layout.totalHeight - metrics.viewportHeight);
    if (scrollTopRef.current > maxScrollTop) {
      const clampedTop = Math.min(Math.round(metrics.scrollElement.scrollTop), maxScrollTop);
      setScrollTop(prev => (prev === clampedTop ? prev : clampedTop));
    }
  }, [isVirtualized, metrics.scrollElement, metrics.scrollMargin, metrics.viewportHeight, layout.totalHeight]);

  const columnWindows = useMemo<readonly MasonryColumnWindow[]>(() => {
    if (pendingMeasure) {
      return layout.columns.map(() => ({
        indices: [],
        paddingTop: 0,
        paddingBottom: 0,
      }));
    }
    if (!isVirtualized) {
      return layout.columns.map(column => ({
        indices: column.entries.map((_, i) => i),
        paddingTop: 0,
        paddingBottom: 0,
      }));
    }
    const { windowTop, windowBottom } = readWindowBounds(
      scrollTop,
      metrics.scrollMargin,
      metrics.viewportHeight,
      layout.totalHeight,
    );
    lastRangeSigRef.current = rangeSignature(layout.columns, windowTop, windowBottom);
    return layout.columns.map(column => {
      let pinned: number[] | undefined;
      if (focusedGameId || hoveredPreviewId) {
        for (let i = 0; i < column.entries.length; i += 1) {
          const id = column.entries[i].game.id;
          if (id === focusedGameId || id === hoveredPreviewId) {
            (pinned ??= []).push(i);
          }
        }
      }
      return computeColumnWindow(column, windowTop, windowBottom, pinned);
    });
  }, [
    pendingMeasure,
    isVirtualized,
    layout.columns,
    layout.totalHeight,
    scrollTop,
    metrics.scrollMargin,
    metrics.viewportHeight,
    focusedGameId,
    hoveredPreviewId,
  ]);

  // Encode column count and per-column mounted previewable IDs so any card moving across columns
  // on resize also triggers incremental IntersectionObserver unobserve/observe sync.
  const mountedPreviewSignature = useMemo(() => {
    const columnSigs: string[] = [];
    const columnIds: string[][] = [];
    for (let c = 0; c < layout.columns.length; c += 1) {
      const col = layout.columns[c];
      const win = columnWindows[c];
      const mounted: string[] = [];
      const previewIds: string[] = [];
      for (const idx of win.indices) {
        const game = col.entries[idx].game;
        mounted.push(game.id);
        if (game.source !== 'mine' && gamePreviewUrl(game.id)) {
          previewIds.push(game.id);
        }
      }
      columnIds.push(mounted);
      columnSigs.push(`${c}:${previewIds.join(',')}`);
    }
    mountedColumnIdsRef.current = columnIds;
    return `${layout.count}|${columnSigs.join('|')}`;
  }, [layout.count, layout.columns, columnWindows]);

  // Maintain one persistent IntersectionObserver + scroll cascade listener per active masonry lifecycle
  // instead of tearing down and re-observing every card on pagination append or virtual window slide.
  useEffect(() => {
    const container = box.current;
    if (!active || !container || typeof IntersectionObserver === 'undefined') {
      previewObserverRef.current = null;
      observedCardsRef.current.clear();
      clearAllViewportPreviews();
      return;
    }
    const scrollRoot = findScrollContainer(container);
    const readScrollTopValue = () => (scrollRoot ? scrollRoot.scrollTop : window.scrollY);
    lastScrollTop.current = readScrollTopValue();

    const scheduleCascade = (
      candidates: Array<{ id: string; top: number; left: number }>,
      baseDelayMs: number,
    ) => {
      if (!candidates.length || !active || document.hidden || reducedMotion()) return;
      const goingUp = scrollDirection.current === 'up';
      candidates.sort((a, b) => {
        const rowA = Math.round(a.top / 90);
        const rowB = Math.round(b.top / 90);
        if (rowA !== rowB) return goingUp ? rowB - rowA : rowA - rowB;
        return a.left - b.left;
      });

      const now = Date.now();
      let tailTime = 0;
      for (const t of dwellTargetTimes.current.values()) {
        if (t > tailTime) tailTime = t;
      }

      for (const { id } of candidates) {
        const minStart = now + baseDelayMs;
        const targetTime = tailTime > 0 ? Math.max(minStart, tailTime + VIEWPORT_STAGGER_STEP_MS) : minStart;
        tailTime = targetTime;
        const delay = Math.max(0, targetTime - now);
        dwellTargetTimes.current.set(id, targetTime);
        const timer = window.setTimeout(() => {
          dwellTimers.current.delete(id);
          dwellTargetTimes.current.delete(id);
          if ((visibleRatios.current.get(id) ?? 0) >= 0.2 && !document.hidden && !reducedMotion()) {
            readyViewportIds.current.add(id);
            syncViewportPreviews();
          }
        }, delay);
        dwellTimers.current.set(id, timer);
      }
    };

    const trackScroll = () => {
      const next = readScrollTopValue();
      const delta = next - lastScrollTop.current;
      if (Math.abs(delta) >= 2) {
        scrollDirection.current = delta > 0 ? 'down' : 'up';
        lastScrollTop.current = next;
      }
      // Pause scheduling new cards while momentum-scrolling so fast scrolls never waste bandwidth;
      // once scrolling settles, cascade all resting unstarted cards cleanly in scroll direction.
      clearPendingDwellTimers();
      window.clearTimeout(scrollSettleTimer.current);
      scrollSettleTimer.current = window.setTimeout(() => {
        scrollSettleTimer.current = undefined;
        const resting: Array<{ id: string; top: number; left: number }> = [];
        for (const [id, ratio] of visibleRatios.current.entries()) {
          if (ratio < 0.2 || readyViewportIds.current.has(id) || dwellTimers.current.has(id)) continue;
          const el = visibleElements.current.get(id);
          if (!el || !container.contains(el)) continue;
          const rect = el.getBoundingClientRect();
          resting.push({ id, top: rect.top, left: rect.left });
        }
        scheduleCascade(resting, VIEWPORT_AFTER_SCROLL_DELAY_MS);
      }, VIEWPORT_PREVIEW_SCROLL_SETTLE_MS);
    };
    const scrollTarget: EventTarget = scrollRoot ?? window;
    scrollTarget.addEventListener('scroll', trackScroll, { passive: true });

    const observer = new IntersectionObserver(entries => {
      if (!active || document.hidden || reducedMotion()) {
        clearAllViewportPreviews();
        return;
      }
      let dirty = false;
      const newlyEntered: Array<{ id: string; top: number; left: number }> = [];
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const id = el.dataset.gamePreviewId;
        if (!id || !gamePreviewUrl(id)) continue;
        const visible = entry.isIntersecting && entry.intersectionRatio >= 0.2;
        if (visible) {
          visibleRatios.current.set(id, entry.intersectionRatio);
          visibleElements.current.set(id, el);
          if (!readyViewportIds.current.has(id) && !dwellTimers.current.has(id)) {
            const rect = entry.boundingClientRect ?? el.getBoundingClientRect();
            newlyEntered.push({ id, top: rect.top, left: rect.left });
          } else if (readyViewportIds.current.has(id)) {
            dirty = true;
          }
        } else {
          visibleRatios.current.delete(id);
          visibleElements.current.delete(id);
          clearDwellTimer(id);
          if (readyViewportIds.current.delete(id)) dirty = true;
        }
      }

      // If the user is actively scrolling, defer to scrollSettleTimer so the resting viewport cascades cleanly as one wave.
      if (newlyEntered.length && scrollSettleTimer.current === undefined) {
        scheduleCascade(newlyEntered, VIEWPORT_AUTOPLAY_DELAY_MS);
      }

      if (dirty) syncViewportPreviews();
    }, { root: scrollRoot, threshold: [0, 0.2, 0.5] });

    previewObserverRef.current = observer;
    observedCardsRef.current.clear();

    return () => {
      observer.disconnect();
      if (previewObserverRef.current === observer) previewObserverRef.current = null;
      observedCardsRef.current.clear();
      scrollTarget.removeEventListener('scroll', trackScroll);
      window.clearTimeout(scrollSettleTimer.current);
      scrollSettleTimer.current = undefined;
      clearPendingDwellTimers();
    };
  }, [
    active,
    observeGeneration,
    clearAllViewportPreviews,
    clearDwellTimer,
    clearPendingDwellTimers,
    syncViewportPreviews,
  ]);

  // Incrementally observe newly mounted previewable cards and unobserve cards that left the DOM.
  useEffect(() => {
    const container = box.current;
    const observer = previewObserverRef.current;
    if (!active || !container || !observer) return;

    const currentCards = new Map<string, HTMLElement>();
    for (const el of container.querySelectorAll<HTMLElement>('[data-game-preview-id]')) {
      const id = el.dataset.gamePreviewId;
      if (id && gamePreviewUrl(id)) currentCards.set(id, el);
    }

    let dirty = false;
    for (const [id, prevEl] of [...observedCardsRef.current.entries()]) {
      if (currentCards.get(id) !== prevEl) {
        observer.unobserve(prevEl);
        observedCardsRef.current.delete(id);
        visibleRatios.current.delete(id);
        visibleElements.current.delete(id);
        clearDwellTimer(id);
        if (readyViewportIds.current.delete(id)) dirty = true;
      }
    }

    for (const [id, el] of currentCards.entries()) {
      if (observedCardsRef.current.get(id) !== el) {
        observer.observe(el);
        observedCardsRef.current.set(id, el);
      }
    }

    if (dirty) syncViewportPreviews();
  }, [active, observeGeneration, mountedPreviewSignature, clearDwellTimer, syncViewportPreviews]);

  const activePreviewSet = useMemo(() => {
    const next = new Set<string>();
    if (hoveredPreviewId) next.add(hoveredPreviewId);
    for (const id of viewportPreviewIds) {
      if (next.size >= MAX_CONCURRENT_PREVIEWS) break;
      next.add(id);
    }
    return next;
  }, [hoveredPreviewId, viewportPreviewIds]);

  // Reuse identical AssetHoverVideo element references per active (id, src) so memoized tiles do not re-render
  // when unrelated cards start or stop preview playback.
  const activePreviewElements = useMemo(() => {
    const cache = previewElementsRef.current;
    for (const id of [...cache.keys()]) {
      if (!active || !activePreviewSet.has(id)) cache.delete(id);
    }
    const map = new Map<string, ReactNode>();
    if (!active) return map;
    for (const id of activePreviewSet) {
      const src = gamePreviewUrl(id);
      if (!src) continue;
      const existing = cache.get(id);
      if (existing && existing.src === src) {
        map.set(id, existing.element);
      } else {
        const element = <AssetHoverVideo src={src} className={HOVER_VIDEO_CLASS_NAME} />;
        cache.set(id, { src, element });
        map.set(id, element);
      }
    }
    return map;
  }, [active, activePreviewSet]);

  const handleFocusCapture = useCallback((event: FocusEvent<HTMLDivElement>) => {
    const root = box.current;
    if (!root || !(event.target instanceof HTMLElement)) return;
    const columns = root.children;
    for (let c = 0; c < columns.length; c += 1) {
      const colEl = columns[c];
      if (!colEl.contains(event.target)) continue;
      let direct: HTMLElement | null = event.target;
      while (direct && direct.parentElement !== colEl) {
        direct = direct.parentElement;
      }
      if (!direct) return;
      let itemPosition = 0;
      for (let i = 0; i < colEl.children.length; i += 1) {
        const child = colEl.children[i];
        if (child.hasAttribute('data-masonry-spacer')) continue;
        if (child === direct) {
          const id = mountedColumnIdsRef.current[c]?.[itemPosition];
          const game = id && gamesById.get(id);
          if (game) trialFocus.start(game, direct);
          if (id) setFocusedGameId(prev => (prev === id ? prev : id));
          return;
        }
        itemPosition += 1;
      }
      return;
    }
  }, [gamesById, trialFocus]);

  const handleBlurCapture = useCallback((event: FocusEvent<HTMLDivElement>) => {
    trialFocus.cancel();
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !box.current?.contains(next)) {
      setFocusedGameId(undefined);
    }
  }, [trialFocus]);

  return (
    <div
      ref={box}
      className={pending ? `${className} opacity-50` : className}
      aria-busy={pending || undefined}
      inert={pending}
      data-virtualized={isVirtualized ? 'true' : undefined}
      onFocusCapture={handleFocusCapture}
      onBlurCapture={handleBlurCapture}
      onPointerOver={event => {
        if (rememberPointer(event)) syncHoveredCard(gameCardAt(event.target));
      }}
      onPointerMove={rememberPointer}
      onPointerOut={event => {
        if (event.pointerType === 'touch') return;
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) {
          syncHoveredCard(gameCardAt(next));
        } else {
          resetHover();
        }
      }}
      onPointerCancel={resetHover}
      onClickCapture={() => { cancelTrial(); resetHover(); }}
    >
      {!pendingMeasure && layout.columns.map((column, colIndex) => {
        const win = columnWindows[colIndex];
        const colStyle = isVirtualized && (win.paddingTop > 0 || win.paddingBottom > 0)
          ? {
              paddingTop: win.paddingTop > 0 ? win.paddingTop : undefined,
              paddingBottom: win.paddingBottom > 0 ? win.paddingBottom : undefined,
            }
          : undefined;
        const children: ReactNode[] = [];
        for (let i = 0; i < win.indices.length; i += 1) {
          const entryIdx = win.indices[i];
          if (i > 0) {
            const prevIdx = win.indices[i - 1];
            if (entryIdx > prevIdx + 1) {
              const spacerHeight = Math.max(
                0,
                column.entries[entryIdx].top - column.entries[prevIdx].bottom - 2 * gap,
              );
              children.push(
                <div
                  key={`spacer-${prevIdx}-${entryIdx}`}
                  data-masonry-spacer=""
                  aria-hidden="true"
                  style={{ height: spacerHeight, flexShrink: 0 }}
                />,
              );
            }
          }
          const entry = column.entries[entryIdx];
          const preview = entry.game.source !== 'mine' ? activePreviewElements.get(entry.game.id) : undefined;
          children.push(render(entry.game, entry.aspectRatio, preview));
        }
        return (
          <div key={colIndex} className={columnClassName} style={colStyle}>
            {children}
          </div>
        );
      })}
    </div>
  );
});
