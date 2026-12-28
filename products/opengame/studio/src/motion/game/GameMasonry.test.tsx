// @vitest-environment happy-dom
import { act, memo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import repositoryMedia from '../../../../repository-media.json';
import type { GameCard } from '../../../../shared/game-contract';
import {
  computeColumnWindow,
  computeMasonryLayout,
  GameMasonry,
  VIEWPORT_PREVIEW_SCROLL_SETTLE_MS,
  VIEWPORT_AFTER_SCROLL_DELAY_MS,
  VIEWPORT_AUTOPLAY_DELAY_MS,
  VIEWPORT_STAGGER_STEP_MS,
} from './GameMasonry';

function expectedPreviewSrc(id: string) {
  const entry = repositoryMedia.files.find(file => file.path === `library/game-previews/${id}.mp4`);
  return entry?.url ?? `/game-preview-drafts/${id}.mp4`;
}

it('keeps the hovered highlight playing through scroll and releases it on exit or backgrounding', async () => {
  const games = [
    { id: 'castle-crush', source: 'template', orientation: 'portrait' },
    { id: 'community-what-the-water-keeps', source: 'community' },
    { id: 'no-clip', source: 'template' },
  ] as GameCard[];
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const hitTest = vi.spyOn(document, 'elementFromPoint').mockReturnValue(null);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const motion = vi.spyOn(window, 'matchMedia');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const matches = vi.spyOn(reduced, 'matches', 'get').mockReturnValue(false);
  motion.mockReturnValue(reduced);
  const card = (id: string) => container.querySelector<HTMLElement>(`[data-game-preview-id="${id}"]`)!;
  const video = () => container.querySelector('video');
  const hover = async (id: string, pointerType = 'mouse') => act(async () => {
    card(id).dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType }));
    vi.advanceTimersByTime(250);
  });
  const scrollTo = async (target: Element) => act(async () => {
    hitTest.mockReturnValue(target);
    container.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(20);
  });

  try {
    await act(async () => root.render(<GameMasonry games={games} render={(game, _aspectRatio, preview) => (
      <article key={game.id} data-game-preview-id={game.id}><img alt="" />{preview}</article>
    )} />));
    await hover('no-clip');
    await hover('castle-crush', 'touch');
    expect(video()).toBeNull();
    expect(play).not.toHaveBeenCalled();

    const poster = card('castle-crush').querySelector('img');
    await hover('castle-crush');
    const first = video()!;
    expect(first.getAttribute('src')).toBe(expectedPreviewSrc('castle-crush'));
    expect(first.muted && first.loop && first.hasAttribute('playsinline')).toBe(true);
    expect(first.style.visibility).toBe('hidden');
    await act(async () => first.dispatchEvent(new Event('playing')));
    expect(first.style.visibility).toBe('visible');
    expect(card('castle-crush').querySelector('img')).toBe(poster);

    await act(async () => card('castle-crush').dispatchEvent(new PointerEvent('pointermove', {
      bubbles: true, pointerType: 'mouse', clientX: 100, clientY: 120,
    })));
    await scrollTo(poster!);
    expect(hitTest).toHaveBeenLastCalledWith(100, 120);
    expect(video()).toBe(first);
    expect(play).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();

    await scrollTo(card('community-what-the-water-keeps'));
    expect(video()).toBeNull();
    await act(async () => vi.advanceTimersByTime(250));
    expect(container.querySelectorAll('video')).toHaveLength(1);
    expect(pause.mock.instances).toContain(first);
    expect(first.getAttribute('src')).toBeNull();
    expect(video()?.getAttribute('src')).toBe(expectedPreviewSrc('community-what-the-water-keeps'));
    await scrollTo(container);
    expect(video()).toBeNull();

    await hover('community-what-the-water-keeps');
    await act(async () => card('community-what-the-water-keeps').dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: document.body })));
    expect(video()).toBeNull();

    await hover('community-what-the-water-keeps');
    hidden.mockReturnValue(true);
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(video()).toBeNull();

    hidden.mockReturnValue(false);
    matches.mockReturnValue(true);
    await hover('community-what-the-water-keeps');
    expect(video()).toBeNull();

    matches.mockReturnValue(false);
    await hover('castle-crush');
    const failed = video()!;
    await act(async () => failed.dispatchEvent(new Event('error')));
    expect(failed.style.visibility).toBe('hidden');
    expect(failed.getAttribute('src')).toBeNull();
    expect(card('castle-crush').querySelector('img')).toBe(poster);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    for (const spy of [play, pause, load, hitTest, hidden, motion, matches]) spy.mockRestore();
    vi.useRealTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  }
});

it('cascades visible viewport cards sequentially along scroll direction and unmounts off-screen cards', async () => {
  const games = [
    { id: 'castle-crush', source: 'template', orientation: 'portrait' },
    { id: 'community-what-the-water-keeps', source: 'community', orientation: 'landscape' },
    { id: 'catch-goose-3d', source: 'template', orientation: 'portrait' },
    { id: 'no-clip', source: 'template', orientation: 'landscape' },
  ] as GameCard[];

  type EntryInit = {
    target: Element;
    isIntersecting: boolean;
    intersectionRatio: number;
    boundingClientRect?: { top: number; left: number };
  };
  let ioCallback: ((entries: IntersectionObserverEntry[]) => void) | null = null;
  const observed = new Set<Element>();
  const originalIO = globalThis.IntersectionObserver;
  class FakeIntersectionObserver {
    constructor(cb: IntersectionObserverCallback) {
      ioCallback = entries => cb(entries, this as unknown as IntersectionObserver);
    }
    observe(el: Element) { observed.add(el); }
    unobserve(el: Element) { observed.delete(el); }
    disconnect() { observed.clear(); }
    takeRecords() { return []; }
  }
  globalThis.IntersectionObserver = FakeIntersectionObserver as unknown as typeof IntersectionObserver;

  const scroller = document.body.appendChild(document.createElement('div'));
  scroller.style.overflowY = 'auto';
  const container = scroller.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const motion = vi.spyOn(window, 'matchMedia');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const matches = vi.spyOn(reduced, 'matches', 'get').mockReturnValue(false);
  motion.mockReturnValue(reduced);
  const card = (id: string) => container.querySelector<HTMLElement>(`[data-game-preview-id="${id}"]`)!;
  const emitIO = async (items: EntryInit[]) => act(async () => {
    ioCallback?.(items.map(it => ({
      ...it,
      boundingClientRect: it.boundingClientRect ?? { top: 0, left: 0 },
    })) as unknown as IntersectionObserverEntry[]);
  });
  const playingSrcs = () => Array.from(container.querySelectorAll('video')).map(v => v.getAttribute('src'));

  try {
    await act(async () => root.render(<GameMasonry games={games} render={(game, _aspectRatio, preview) => (
      <article key={game.id} data-game-preview-id={game.id}><img alt="" />{preview}</article>
    )} />));

    // Only cards that actually have hosted preview videos should be observed.
    expect(observed.has(card('castle-crush'))).toBe(true);
    expect(observed.has(card('community-what-the-water-keeps'))).toBe(true);
    expect(observed.has(card('catch-goose-3d'))).toBe(true);
    expect(observed.has(card('no-clip'))).toBe(false);

    // Three cards enter the viewport at different vertical rows (default direction: top -> bottom).
    await emitIO([
      { target: card('catch-goose-3d'), isIntersecting: true, intersectionRatio: 0.7, boundingClientRect: { top: 420, left: 0 } },
      { target: card('castle-crush'), isIntersecting: true, intersectionRatio: 0.9, boundingClientRect: { top: 40, left: 0 } },
      { target: card('community-what-the-water-keeps'), isIntersecting: true, intersectionRatio: 0.8, boundingClientRect: { top: 220, left: 0 } },
    ]);

    // Cover stays visible before lead dwell completes; fast-scrolled bottom card exits and never loads.
    await act(async () => vi.advanceTimersByTime(VIEWPORT_AUTOPLAY_DELAY_MS - 100));
    expect(playingSrcs()).toHaveLength(0);
    await emitIO([{ target: card('catch-goose-3d'), isIntersecting: false, intersectionRatio: 0 }]);

    // At lead delay, ONLY the topmost card starts first (no sudden whole-screen pop).
    await act(async () => vi.advanceTimersByTime(150));
    expect(playingSrcs()).toEqual([expectedPreviewSrc('castle-crush')]);

    // After one stagger step, the next card down cascades in.
    await act(async () => vi.advanceTimersByTime(VIEWPORT_STAGGER_STEP_MS));
    expect(playingSrcs().sort()).toEqual([
      expectedPreviewSrc('castle-crush'),
      expectedPreviewSrc('community-what-the-water-keeps'),
    ].sort());

    // Scrolling all cards out clears previews, then scrolling UP cascades bottom -> top.
    await emitIO([
      { target: card('castle-crush'), isIntersecting: false, intersectionRatio: 0 },
      { target: card('community-what-the-water-keeps'), isIntersecting: false, intersectionRatio: 0 },
    ]);
    expect(playingSrcs()).toHaveLength(0);

    scroller.scrollTop = 600;
    scroller.dispatchEvent(new Event('scroll'));
    scroller.scrollTop = 200;
    scroller.dispatchEvent(new Event('scroll'));

    vi.spyOn(card('castle-crush'), 'getBoundingClientRect').mockReturnValue({ top: 40, left: 0 } as DOMRect);
    vi.spyOn(card('catch-goose-3d'), 'getBoundingClientRect').mockReturnValue({ top: 380, left: 0 } as DOMRect);

    await emitIO([
      { target: card('castle-crush'), isIntersecting: true, intersectionRatio: 0.9, boundingClientRect: { top: 40, left: 0 } },
      { target: card('catch-goose-3d'), isIntersecting: true, intersectionRatio: 0.9, boundingClientRect: { top: 380, left: 0 } },
    ]);
    // Nothing mounts while scroll is still settling.
    await act(async () => vi.advanceTimersByTime(VIEWPORT_PREVIEW_SCROLL_SETTLE_MS + VIEWPORT_AFTER_SCROLL_DELAY_MS - 50));
    expect(playingSrcs()).toHaveLength(0);

    // After settle + post-scroll lead delay, the bottom card ignites FIRST when scrolling upward!
    await act(async () => vi.advanceTimersByTime(80));
    expect(playingSrcs()).toEqual([expectedPreviewSrc('catch-goose-3d')]);
    await act(async () => vi.advanceTimersByTime(VIEWPORT_STAGGER_STEP_MS));
    expect(playingSrcs().sort()).toEqual([
      expectedPreviewSrc('castle-crush'),
      expectedPreviewSrc('catch-goose-3d'),
    ].sort());

    // Switching the tab to hidden stops all viewport previews.
    hidden.mockReturnValue(true);
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(playingSrcs()).toHaveLength(0);
  } finally {
    await act(async () => root.unmount());
    scroller.remove();
    globalThis.IntersectionObserver = originalIO;
    for (const spy of [play, pause, load, hidden, motion, matches]) spy.mockRestore();
    vi.useRealTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  }
});

function makeSyntheticGames(count: number): GameCard[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: idx === 0 ? 'castle-crush' : idx === 1 ? 'catch-goose-3d' : `synthetic-game-${idx + 1}`,
    title: `Synthetic Game ${idx + 1}`,
    source: 'template',
    status: 'published',
    orientation: idx % 3 === 2 ? 'portrait' : 'landscape',
  })) as GameCard[];
}

it('keeps column assignments prefix-stable on append and conserves exact column heights in computeColumnWindow', () => {
  const firstPage = makeSyntheticGames(24);
  const twoPages = makeSyntheticGames(48);
  const layout1 = computeMasonryLayout(firstPage, 1180, 248, 12);
  const layout2 = computeMasonryLayout(twoPages, 1180, 248, 12);
  expect(layout1.count).toBe(4);
  expect(layout2.count).toBe(4);

  // Every card from page 1 must stay in the exact same column, slot, and vertical coordinates after page 2 appends.
  for (let c = 0; c < layout1.count; c += 1) {
    const col1 = layout1.columns[c];
    const col2 = layout2.columns[c];
    for (let i = 0; i < col1.entries.length; i += 1) {
      expect(col2.entries[i].game.id).toBe(col1.entries[i].game.id);
      expect(col2.entries[i].top).toBeCloseTo(col1.entries[i].top, 5);
      expect(col2.entries[i].bottom).toBeCloseTo(col1.entries[i].bottom, 5);
    }

    // Windowing over a mid-column range conserves exact total column height.
    const win = computeColumnWindow(col2, 600, 1400);
    expect(win.indices.length).toBeGreaterThan(0);
    expect(win.indices.length).toBeLessThan(col2.entries.length);
    const first = col2.entries[win.indices[0]];
    const last = col2.entries[win.indices[win.indices.length - 1]];
    expect(win.paddingTop + (last.bottom - first.top) + win.paddingBottom).toBeCloseTo(col2.totalHeight, 5);

    // Pinning an off-screen focused card keeps it mounted alongside the visible slice.
    const pinnedWin = computeColumnWindow(col2, 900, 1500, [0]);
    expect(pinnedWin.indices[0]).toBe(0);
    expect(pinnedWin.paddingTop).toBe(0);
    const emptyWin = computeColumnWindow(col2, 99999, 100999);
    expect(emptyWin.indices).toEqual([]);
    expect(emptyWin.paddingTop).toBeCloseTo(col2.totalHeight, 5);
  }
});

it('bounds mounted DOM nodes across pagination and scrolling, keeps IO incremental, pins focused cards, and resets cleanly on filter', async () => {
  let ioConstructions = 0;
  let ioDisconnects = 0;
  const observedSet = new Set<Element>();
  const observeCalls = new Map<Element, number>();
  const originalIO = globalThis.IntersectionObserver;
  class CountingIntersectionObserver {
    constructor() {
      ioConstructions += 1;
    }
    observe(el: Element) {
      observedSet.add(el);
      observeCalls.set(el, (observeCalls.get(el) ?? 0) + 1);
    }
    unobserve(el: Element) {
      observedSet.delete(el);
    }
    disconnect() {
      ioDisconnects += 1;
      observedSet.clear();
    }
    takeRecords() { return []; }
  }
  globalThis.IntersectionObserver = CountingIntersectionObserver as unknown as typeof IntersectionObserver;

  const resizeCallbacks = new Set<() => void>();
  const originalRO = globalThis.ResizeObserver;
  class FakeResizeObserver {
    private readonly cb: () => void;
    constructor(cb: ResizeObserverCallback) {
      this.cb = () => cb([], this as unknown as ResizeObserver);
      resizeCallbacks.add(this.cb);
    }
    observe() {}
    unobserve() {}
    disconnect() { resizeCallbacks.delete(this.cb); }
  }
  globalThis.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
  const triggerResize = () => { for (const cb of [...resizeCallbacks]) cb(); };

  const scroller = document.body.appendChild(document.createElement('div'));
  scroller.style.overflowY = 'auto';
  let viewportHeight = 800;
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, get: () => viewportHeight });
  const host = scroller.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  let masonryWidth = 1180;
  let masonryTopOffset = 0;
  const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return (this as HTMLElement).classList.contains('om-game-masonry') ? masonryWidth : 0;
    },
  });
  const originalRect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('om-game-masonry')) {
      const top = masonryTopOffset - scroller.scrollTop;
      return { top, left: 0, right: masonryWidth, bottom: top + 1000, width: masonryWidth, height: 1000, x: 0, y: top, toJSON() {} } as DOMRect;
    }
    return originalRect.call(this);
  });

  const renderCounts = new Map<string, number>();
  const TrackedCard = memo(function TrackedCard({
    game,
    aspectRatio,
    preview,
  }: {
    game: GameCard;
    aspectRatio: number;
    preview: ReactNode;
  }) {
    renderCounts.set(game.id, (renderCounts.get(game.id) ?? 0) + 1);
    return (
      <article data-game-preview-id={game.id} style={{ aspectRatio }}>
        <button type="button">{game.title}</button>
        {preview}
      </article>
    );
  });
  const renderCard = (game: GameCard, aspectRatio: number, preview: ReactNode) => (
    <TrackedCard key={game.id} game={game} aspectRatio={aspectRatio} preview={preview} />
  );

  try {
    const games240 = makeSyntheticGames(240);
    // Start directly with 240 items: pendingMeasure defers card mounting until useLayoutEffect measures
    // real column geometry, so far off-screen cards are never mounted or rendered even once.
    await act(async () => root.render(<GameMasonry games={games240.slice(0, 24)} minColumn={248} gap={12} render={renderCard} />));

    const masonry = host.querySelector<HTMLElement>('.om-game-masonry')!;
    expect(masonry.getAttribute('data-virtualized')).toBe('true');
    const firstCard = host.querySelector<HTMLElement>('[data-game-preview-id="castle-crush"]')!;
    const secondCard = host.querySelector<HTMLElement>('[data-game-preview-id="catch-goose-3d"]')!;
    expect(firstCard).toBeTruthy();
    expect(secondCard).toBeTruthy();
    expect(observeCalls.get(firstCard)).toBe(1);
    expect(renderCounts.get('castle-crush')).toBe(1);
    expect(renderCounts.get('catch-goose-3d')).toBe(1);

    // Appending 24 -> 48 -> 240 must keep mounted cards strictly bounded, retain existing DOM nodes,
    // avoid re-rendering existing memoized cards, never mount far off-screen cards, and never tear down IO.
    await act(async () => root.render(<GameMasonry games={games240.slice(0, 48)} minColumn={248} gap={12} render={renderCard} />));
    await act(async () => root.render(<GameMasonry games={games240} minColumn={248} gap={12} render={renderCard} />));

    const mountedAtTop = host.querySelectorAll('article').length;
    expect(mountedAtTop).toBeGreaterThan(0);
    expect(mountedAtTop).toBeLessThan(48);
    expect(host.querySelector('[data-game-preview-id="castle-crush"]')).toBe(firstCard);
    expect(renderCounts.get('castle-crush')).toBe(1);
    expect(renderCounts.get('catch-goose-3d')).toBe(1);
    expect(renderCounts.get('synthetic-game-240')).toBeUndefined();
    expect(ioConstructions).toBe(1);
    expect(ioDisconnects).toBe(0);
    expect(observeCalls.get(firstCard)).toBe(1);

    // Focus the top card, then scroll deep into the 240-card list: the focused card stays pinned
    // with an exact-height spacer while off-screen siblings unmount and deep cards mount in bounded numbers.
    await act(async () => {
      firstCard.querySelector('button')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    });
    await act(async () => {
      scroller.scrollTop = 6000;
      scroller.dispatchEvent(new Event('scroll'));
    });

    const mountedDeep = host.querySelectorAll('article').length;
    expect(mountedDeep).toBeGreaterThan(0);
    expect(mountedDeep).toBeLessThan(48);
    expect(host.querySelector('[data-game-preview-id="castle-crush"]')).toBe(firstCard);
    const spacer = host.querySelector<HTMLElement>('[data-masonry-spacer]')!;
    expect(spacer).not.toBeNull();
    const layout240 = computeMasonryLayout(games240, 1180, 248, 12);
    const col0 = layout240.columns[0];
    const secondMountedId = host.querySelectorAll('.om-game-masonry-column')[0]
      .querySelectorAll('article')[1]
      .getAttribute('data-game-preview-id');
    const secondMountedEntry = col0.entries.find(e => e.game.id === secondMountedId)!;
    const expectedSpacerHeight = secondMountedEntry.top - col0.entries[0].bottom - 24;
    expect(parseFloat(spacer.style.height)).toBeCloseTo(expectedSpacerHeight, 2);

    // Blurring the focused card releases its pin so only the deep scroll window remains mounted.
    await act(async () => {
      firstCard.querySelector('button')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body }));
    });
    expect(host.querySelector('[data-game-preview-id="castle-crush"]')).toBeNull();
    expect(host.querySelector('[data-masonry-spacer]')).toBeNull();
    const paddedColumns = Array.from(host.querySelectorAll<HTMLElement>('.om-game-masonry-column'))
      .filter(col => parseFloat(col.style.paddingTop || '0') > 0);
    expect(paddedColumns.length).toBe(4);

    // Hidden masonry subtree (width=0 while scroller remains visible) preserves virtualization instead of unvirtualizing.
    masonryWidth = 0;
    await act(async () => triggerResize());
    expect(masonry.getAttribute('data-virtualized')).toBe('true');
    expect(host.querySelectorAll('article').length).toBeLessThan(48);
    masonryWidth = 1180;
    await act(async () => triggerResize());

    // Deep-scroll shrink (240 -> 30, still virtualized) followed by browser scrollTop clamp and re-expansion (30 -> 240)
    // must keep scrollTop aligned and never produce an empty 0-card frame.
    await act(async () => root.render(<GameMasonry games={games240.slice(0, 30)} minColumn={248} gap={12} render={renderCard} />));
    expect(host.querySelectorAll('article').length).toBeGreaterThan(0);
    await act(async () => {
      scroller.scrollTop = 900;
      scroller.dispatchEvent(new Event('scroll'));
    });
    await act(async () => root.render(<GameMasonry games={games240} minColumn={248} gap={12} render={renderCard} />));
    expect(host.querySelectorAll('article').length).toBeGreaterThan(0);
    expect(host.querySelectorAll('article').length).toBeLessThan(48);

    // Shrinking below threshold (240 -> 6) resets cleanly without stale padding; growing back to 240 syncs live scrollTop.
    await act(async () => root.render(<GameMasonry games={games240.slice(0, 6)} minColumn={248} gap={12} render={renderCard} />));
    expect(masonry.getAttribute('data-virtualized')).toBeNull();
    expect(host.querySelectorAll('article')).toHaveLength(6);
    for (const col of host.querySelectorAll<HTMLElement>('.om-game-masonry-column')) {
      expect(col.style.paddingTop).toBe('');
      expect(col.style.paddingBottom).toBe('');
    }
    scroller.scrollTop = 0;
    await act(async () => root.render(<GameMasonry games={games240} minColumn={248} gap={12} render={renderCard} />));
    expect(masonry.getAttribute('data-virtualized')).toBe('true');
    expect(host.querySelector('[data-game-preview-id="castle-crush"]')).toBeTruthy();

    // Non-zero scrollMargin shift (e.g. hero banner collapsing above masonry) updates the visible slice.
    masonryTopOffset = 2000;
    await act(async () => triggerResize());
    expect(host.querySelectorAll('article').length).toBe(0);
    masonryTopOffset = 0;
    await act(async () => triggerResize());
    expect(host.querySelector('[data-game-preview-id="castle-crush"]')).toBeTruthy();

    // Resizing from 4 columns to 1 column moves previewable cards across columns and re-observes the new DOM nodes.
    const movedBefore = host.querySelector<HTMLElement>('[data-game-preview-id="catch-goose-3d"]')!;
    expect(observedSet.has(movedBefore)).toBe(true);
    masonryWidth = 320;
    await act(async () => triggerResize());
    const movedAfter = host.querySelector<HTMLElement>('[data-game-preview-id="catch-goose-3d"]')!;
    expect(movedAfter).toBeTruthy();
    expect(movedAfter).not.toBe(movedBefore);
    expect(observedSet.has(movedBefore)).toBe(false);
    expect(observedSet.has(movedAfter)).toBe(true);
  } finally {
    await act(async () => root.unmount());
    scroller.remove();
    globalThis.IntersectionObserver = originalIO;
    globalThis.ResizeObserver = originalRO;
    vi.restoreAllMocks();
    if (originalClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
    else delete (HTMLElement.prototype as { clientWidth?: unknown }).clientWidth;
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  }
});

it('keeps memoized sibling cards from re-rendering when another card starts a hover preview and clears pending dwell timers on unmount', async () => {
  let ioCallback: ((entries: IntersectionObserverEntry[]) => void) | null = null;
  const originalIO = globalThis.IntersectionObserver;
  class PreviewIO {
    constructor(cb: IntersectionObserverCallback) {
      ioCallback = entries => cb(entries, this as unknown as IntersectionObserver);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() { return []; }
  }
  globalThis.IntersectionObserver = PreviewIO as unknown as typeof IntersectionObserver;

  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const motion = vi.spyOn(window, 'matchMedia');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const matches = vi.spyOn(reduced, 'matches', 'get').mockReturnValue(false);
  motion.mockReturnValue(reduced);

  const renderCounts = new Map<string, number>();
  const MemoTile = memo(function MemoTile({ game, preview }: { game: GameCard; preview: ReactNode }) {
    renderCounts.set(game.id, (renderCounts.get(game.id) ?? 0) + 1);
    return <article data-game-preview-id={game.id}><img alt="" />{preview}</article>;
  });
  const renderTile = (game: GameCard, _aspectRatio: number, preview: ReactNode) => (
    <MemoTile key={game.id} game={game} preview={preview} />
  );
  const games = [
    { id: 'castle-crush', source: 'template', orientation: 'portrait' },
    { id: 'catch-goose-3d', source: 'template', orientation: 'landscape' },
  ] as GameCard[];

  try {
    await act(async () => root.render(<GameMasonry games={games} render={renderTile} />));
    expect(renderCounts.get('castle-crush')).toBe(1);
    expect(renderCounts.get('catch-goose-3d')).toBe(1);

    // Start preview on card A via IO cascade, then hover card B: card A's cached preview element
    // stays referentially identical so card A does not re-render when card B starts playing.
    const cardA = container.querySelector<HTMLElement>('[data-game-preview-id="castle-crush"]')!;
    const cardB = container.querySelector<HTMLElement>('[data-game-preview-id="catch-goose-3d"]')!;
    await act(async () => {
      ioCallback?.([{
        target: cardA,
        isIntersecting: true,
        intersectionRatio: 0.9,
        boundingClientRect: { top: 40, left: 0 },
      } as unknown as IntersectionObserverEntry]);
    });
    await act(async () => vi.advanceTimersByTime(VIEWPORT_AUTOPLAY_DELAY_MS + 50));
    expect(renderCounts.get('castle-crush')).toBe(2);
    expect(renderCounts.get('catch-goose-3d')).toBe(1);

    await act(async () => {
      cardB.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
      vi.advanceTimersByTime(250);
    });
    expect(renderCounts.get('catch-goose-3d')).toBe(2);
    expect(renderCounts.get('castle-crush')).toBe(2);

    // Queue a pending dwell timer on card B, then unmount before it fires: cleanup cancels it cleanly.
    await act(async () => {
      ioCallback?.([{
        target: cardB,
        isIntersecting: true,
        intersectionRatio: 0.8,
        boundingClientRect: { top: 200, left: 0 },
      } as unknown as IntersectionObserverEntry]);
    });
    const setTimeoutSpy = vi.spyOn(window, 'clearTimeout');
    await act(async () => root.unmount());
    expect(setTimeoutSpy).toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(VIEWPORT_AUTOPLAY_DELAY_MS + 200));
  } finally {
    container.remove();
    globalThis.IntersectionObserver = originalIO;
    for (const spy of [play, pause, load, hidden, motion, matches]) spy.mockRestore();
    vi.restoreAllMocks();
    vi.useRealTimers();
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment;
  }
});
