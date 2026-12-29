import './design.css';
import '../components/studioTemplateReveal.css';
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Skeleton } from '../components/ui/Skeleton';
import { CoverPlaceholder } from '../components/ui/CoverPlaceholder';
import { findScrollContainer, observeScrollActivity } from '../utils/scrollActivity';

const VIRTUAL_WIDTH = 960;
const VIRTUAL_HEIGHT = 600;
export const MAX_ACTIVE_THUMBS = 16;
const READY_FALLBACK_MS = 500;
const STAGGER_BATCH_SIZE = 2;
const STAGGER_TICK_MS = 32;

type SlotEntry = {
  hovered: boolean;
  onEvict: () => void;
};

type WaiterEntry = SlotEntry & {
  onGrant: () => void;
};

const activeThumbSlots = new Map<string, SlotEntry>();
const waitingThumbSlots = new Map<string, WaiterEntry>();

const visibilityListeners = new Set<(visible: boolean) => void>();
let visibilityListenerAttached = false;

function handleDocumentVisibilityChange() {
  const isVisible = !document.hidden;
  for (const listener of [...visibilityListeners]) {
    listener(isVisible);
  }
}

function subscribePageVisibility(listener: (visible: boolean) => void): () => void {
  if (typeof document === 'undefined') return () => {};
  visibilityListeners.add(listener);
  if (!visibilityListenerAttached) {
    visibilityListenerAttached = true;
    document.addEventListener('visibilitychange', handleDocumentVisibilityChange);
  }
  return () => {
    visibilityListeners.delete(listener);
    if (visibilityListeners.size === 0 && visibilityListenerAttached) {
      visibilityListenerAttached = false;
      document.removeEventListener('visibilitychange', handleDocumentVisibilityChange);
    }
  };
}

const settledThumbQueue = new Map<string, () => void>();
let staggerTickGrants = 0;
let staggerTimer: ReturnType<typeof setTimeout> | undefined;

function drainSettledThumbs() {
  while (staggerTickGrants < STAGGER_BATCH_SIZE && settledThumbQueue.size > 0) {
    const next = settledThumbQueue.entries().next().value as [string, () => void] | undefined;
    if (!next) break;
    const [id, reveal] = next;
    settledThumbQueue.delete(id);
    staggerTickGrants += 1;
    reveal();
  }
  if (staggerTimer === undefined && (staggerTickGrants > 0 || settledThumbQueue.size > 0)) {
    staggerTimer = setTimeout(() => {
      staggerTimer = undefined;
      staggerTickGrants = 0;
      if (settledThumbQueue.size > 0) {
        drainSettledThumbs();
      }
    }, STAGGER_TICK_MS);
  }
}

function enqueueSettledThumb(id: string, reveal: () => void): void {
  settledThumbQueue.set(id, reveal);
  drainSettledThumbs();
}

function cancelSettledThumb(id: string): void {
  settledThumbQueue.delete(id);
}

function disposeIframeResources(iframe: HTMLIFrameElement | null): void {
  if (!iframe) return;
  try {
    iframe.contentWindow?.postMessage({ type: 'om:thumb-dispose' }, '*');
  } catch {
    /* ignore sandboxed or already-detached frames */
  }
}

function acquireThumbSlot(
  id: string,
  hovered: boolean,
  onEvict: () => void,
  onGrant?: () => void,
): boolean {
  if (activeThumbSlots.has(id)) {
    const existing = activeThumbSlots.get(id)!;
    existing.hovered = hovered;
    existing.onEvict = onEvict;
    waitingThumbSlots.delete(id);
    return true;
  }
  if (activeThumbSlots.size < MAX_ACTIVE_THUMBS) {
    waitingThumbSlots.delete(id);
    activeThumbSlots.set(id, { hovered, onEvict });
    return true;
  }
  // Only evict an existing visible tile when the user hovers a throttled card; never let
  // lower rows evict Row 1 visible thumbnails during initial layout/scroll intersection.
  if (!hovered) {
    if (onGrant) {
      waitingThumbSlots.set(id, { hovered, onEvict, onGrant });
    }
    return false;
  }
  while (activeThumbSlots.size >= MAX_ACTIVE_THUMBS) {
    let victimKey: string | null = null;
    for (const [key, entry] of activeThumbSlots) {
      if (!entry.hovered) {
        victimKey = key;
        break;
      }
    }
    if (victimKey === null) {
      victimKey = activeThumbSlots.keys().next().value ?? null;
    }
    if (victimKey === null) break;
    const victim = activeThumbSlots.get(victimKey);
    activeThumbSlots.delete(victimKey);
    victim?.onEvict();
  }
  waitingThumbSlots.delete(id);
  activeThumbSlots.set(id, { hovered, onEvict });
  return true;
}

function grantNextWaitingThumb(): void {
  while (activeThumbSlots.size < MAX_ACTIVE_THUMBS && waitingThumbSlots.size > 0) {
    const next = waitingThumbSlots.entries().next().value as [string, WaiterEntry] | undefined;
    if (!next) break;
    const [nextId, waiter] = next;
    waitingThumbSlots.delete(nextId);
    activeThumbSlots.set(nextId, { hovered: waiter.hovered, onEvict: waiter.onEvict });
    waiter.onGrant();
  }
}

function releaseThumbSlot(id: string): void {
  waitingThumbSlots.delete(id);
  const removed = activeThumbSlots.delete(id);
  if (removed) grantNextWaitingThumb();
}

function updateThumbSlotHover(id: string, hovered: boolean): void {
  const entry = activeThumbSlots.get(id);
  if (!entry) return;
  entry.hovered = hovered;
  // Promote hovered entries toward the tail so FIFO eviction targets older idle cards first.
  if (hovered) {
    activeThumbSlots.delete(id);
    activeThumbSlots.set(id, entry);
  }
}

function isDesignPreviewUrl(src: string): boolean {
  if (src.startsWith('/motion-api/design/')) return true;
  if (/^https?:\/\//i.test(src)) {
    try {
      return new URL(src).pathname.startsWith('/motion-api/design/');
    } catch {
      return false;
    }
  }
  return false;
}

function withThumbParam(src: string): string {
  if (!isDesignPreviewUrl(src) || /[?&]thumb=1(?:&|$)/.test(src)) return src;
  return src.includes('?') ? `${src}&thumb=1` : `${src}?thumb=1`;
}

/**
 * Viewport-aware, edge-to-edge scaled sandboxed iframe thumbnail for Design Studio templates and projects.
 * - Unmounts off-screen, hidden-tab, or inactive-page iframes so WebGL/rAF contexts are freed immediately.
 * - Defers and staggers iframe mounts/teardowns across active scroll bursts so scrolling never stalls.
 * - Appends ?thumb=1 so heavy WebGL/rAF animations paint their initial frame and freeze at 0% GPU until hovered.
 * - Caps simultaneous mounted iframes across the workspace to MAX_ACTIVE_THUMBS so GPU/WebGL contexts cannot exhaust.
 */
export const ScaledPreviewThumb = memo(function ScaledPreviewThumb({
  src,
  title,
  badge,
  brandedFallback = false,
  active = true,
  playOnHover = true,
  viewport,
  crop,
  className = 'om-design-card-thumb',
  overlay,
  onAuthExpired,
}: {
  src: string;
  title: string;
  badge?: string;
  brandedFallback?: boolean;
  active?: boolean;
  playOnHover?: boolean;
  /** The page's own size, when it is not the default card page. */
  viewport?: { width: number; height: number };
  /** The part of the page the thumbnail shows, in page pixels, scaled to the thumbnail's width. */
  crop?: { x: number; y: number; width: number };
  className?: string;
  /** Drawn over the page once it has loaded. */
  overlay?: ReactNode;
  /** Called at most once per `src` when the isolated preview origin signals an expired preview token. */
  onAuthExpired?: () => void;
}) {
  const instanceId = useId();
  const hostRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const hoveredRef = useRef(false);
  const inViewRef = useRef(false);
  const onAuthExpiredRef = useRef(onAuthExpired);
  onAuthExpiredRef.current = onAuthExpired;
  const authExpiredRef = useRef(false);
  const authNotifiedSrcRef = useRef<string | null>(null);
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === 'undefined' ? true : !document.hidden,
  );
  const [visible, setVisible] = useState(false);
  const [slotGranted, setSlotGranted] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [scale, setScale] = useState(0.32);
  // Bumped when effects re-attach to an already disposed iframe (for example after
  // an `<Activity mode="hidden">` freeze), so React remounts a live frame instead
  // of reusing the preserved element whose animation frames and GL contexts stopped.
  const [iframeEpoch, setIframeEpoch] = useState(0);
  const disposedForSrcRef = useRef<string | null>(null);
  const readyFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearReadyFallback = useCallback(() => {
    if (readyFallbackTimerRef.current !== null) {
      clearTimeout(readyFallbackTimerRef.current);
      readyFallbackTimerRef.current = null;
    }
  }, []);
  const pageWidth = viewport?.width ?? VIRTUAL_WIDTH;
  const pageHeight = viewport?.height ?? VIRTUAL_HEIGHT;
  const hasCrop = Boolean(crop);
  const shownWidth = crop?.width ?? pageWidth;

  const waitForReady = brandedFallback && src?.startsWith('/motion-api/design/catalog/templates/');
  const thumbSrc = useMemo(
    () => (src ? withThumbParam(src) + (waitForReady ? '&thumbReady=1' : '') : ''),
    [src, waitForReady],
  );

  useEffect(() => subscribePageVisibility(setPageVisible), []);
  // Another page loads in the same frame: it is not shown until it has loaded.
  useEffect(() => {
    clearReadyFallback();
    authExpiredRef.current = false;
    authNotifiedSrcRef.current = null;
    setLoaded(false);
    return clearReadyFallback;
  }, [thumbSrc, clearReadyFallback]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const updateScale = () => {
      // Read layout clientWidth (immune to CSS transform animations like scale(0.986) on mount)
      // and over-bleed by 2px so subpixel rounding never exposes a right/bottom dark sliver.
      const width = el.clientWidth || el.getBoundingClientRect().width;
      if (width > 0) {
        const nextScale = hasCrop ? width / shownWidth : (width + 2) / shownWidth;
        setScale(prev => (Math.abs(prev - nextScale) > 0.0005 ? nextScale : prev));
      }
    };
    updateScale();
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(updateScale);
      ro.observe(el);
    }
    if (!active || !pageVisible) {
      inViewRef.current = false;
      cancelSettledThumb(instanceId);
      setVisible(false);
      setLoaded(false);
      return () => { ro?.disconnect(); };
    }
    if (typeof IntersectionObserver === 'undefined') {
      inViewRef.current = true;
      setVisible(true);
      return () => { ro?.disconnect(); };
    }
    const scrollHost = findScrollContainer(el);
    const scrollActivity = observeScrollActivity(scrollHost, () => {
      if (!inViewRef.current) {
        cancelSettledThumb(instanceId);
        setVisible(false);
        setLoaded(false);
        return;
      }
      if (hoveredRef.current) {
        cancelSettledThumb(instanceId);
        setVisible(true);
        return;
      }
      enqueueSettledThumb(instanceId, () => {
        if (inViewRef.current && !scrollActivity.isScrolling()) {
          setVisible(true);
        }
      });
    });
    const observerRoot = scrollHost && scrollHost !== document.documentElement && scrollHost !== document.body
      ? scrollHost
      : null;
    const io = new IntersectionObserver(entries => {
      const inView = entries.some(e => e.isIntersecting);
      inViewRef.current = inView;
      if (scrollActivity.isScrolling()) return;
      cancelSettledThumb(instanceId);
      setVisible(inView);
      if (!inView) setLoaded(false);
    }, { root: observerRoot, rootMargin: '0px' });
    io.observe(el);
    return () => {
      cancelSettledThumb(instanceId);
      scrollActivity.disconnect();
      io.disconnect();
      ro?.disconnect();
    };
  }, [active, pageVisible, instanceId, shownWidth, hasCrop]);

  const wantMount = Boolean(active && pageVisible && visible && thumbSrc);

  const evictSelf = useCallback(() => {
    disposeIframeResources(iframeRef.current);
    setSlotGranted(false);
    setLoaded(false);
  }, []);

  useEffect(() => {
    if (!wantMount) {
      releaseThumbSlot(instanceId);
      setSlotGranted(false);
      setLoaded(false);
      return;
    }
    const granted = acquireThumbSlot(
      instanceId,
      hoveredRef.current,
      evictSelf,
      () => setSlotGranted(true),
    );
    setSlotGranted(granted);
    return () => {
      releaseThumbSlot(instanceId);
    };
  }, [wantMount, instanceId, evictSelf]);

  const shouldMount = wantMount && slotGranted;

  useEffect(() => {
    if (!shouldMount) {
      disposedForSrcRef.current = null;
      return;
    }
    if (disposedForSrcRef.current === thumbSrc) {
      // Effects re-attached for the same src while the preserved <iframe> was disposed
      // (e.g., returning from `<Activity mode="hidden">`): remount a fresh frame so the
      // thumbnail resumes instead of staying blank.
      disposedForSrcRef.current = null;
      setLoaded(false);
      setIframeEpoch(epoch => epoch + 1);
      return;
    }
    disposedForSrcRef.current = null;
    const iframe = iframeRef.current;
    const activeSrc = thumbSrc;
    return () => {
      disposedForSrcRef.current = activeSrc;
      disposeIframeResources(iframe);
    };
  }, [shouldMount, thumbSrc, iframeEpoch]);

  useEffect(() => {
    if (!shouldMount) {
      clearReadyFallback();
      return;
    }
    const receiveMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (event.data?.type === 'om:thumb-auth-expired') {
        authExpiredRef.current = true;
        clearReadyFallback();
        setLoaded(false);
        if (authNotifiedSrcRef.current !== thumbSrc) {
          authNotifiedSrcRef.current = thumbSrc;
          onAuthExpiredRef.current?.();
        }
        return;
      }
      if (waitForReady && event.data?.type === 'om:thumb-ready' && !authExpiredRef.current) {
        clearReadyFallback();
        setLoaded(true);
      }
    };
    window.addEventListener('message', receiveMessage);
    return () => {
      clearReadyFallback();
      window.removeEventListener('message', receiveMessage);
    };
  }, [shouldMount, waitForReady, thumbSrc, clearReadyFallback]);

  const setPlaying = (play: boolean) => {
    hoveredRef.current = play;
    if (play && inViewRef.current && !visible && active && pageVisible) {
      cancelSettledThumb(instanceId);
      setVisible(true);
    }
    if (play && wantMount && !slotGranted) {
      if (acquireThumbSlot(instanceId, true, evictSelf)) {
        setSlotGranted(true);
      }
      return;
    }
    updateThumbSlotHover(instanceId, play);
    try {
      iframeRef.current?.contentWindow?.postMessage({ type: 'om:thumb-play', play: play && playOnHover }, '*');
    } catch { /* ignore */ }
  };

  const handleIframeLoad = () => {
    if (authExpiredRef.current) return;
    if (!waitForReady) {
      setLoaded(true);
    } else {
      clearReadyFallback();
      readyFallbackTimerRef.current = setTimeout(() => {
        readyFallbackTimerRef.current = null;
        if (!authExpiredRef.current) setLoaded(true);
      }, READY_FALLBACK_MS);
    }
    if (hoveredRef.current && playOnHover) {
      try {
        iframeRef.current?.contentWindow?.postMessage({ type: 'om:thumb-play', play: true }, '*');
      } catch {
        // fail-open: sandboxed or detached iframe may reject postMessage
      }
    }
  };

  return (
    <div
      ref={hostRef}
      className={className}
      data-loaded={loaded}
      onMouseEnter={() => setPlaying(true)}
      onMouseLeave={() => setPlaying(false)}
    >
      <span className="om-design-thumb-skeleton-layer" data-hidden={loaded ? 'true' : undefined} aria-hidden="true">
        {brandedFallback ? <CoverPlaceholder fill /> : <Skeleton className="om-design-thumb-skeleton" animated={false} />}
      </span>
      {shouldMount && (
        <div className="om-design-thumb-art">
          <iframe
            key={iframeEpoch}
            ref={iframeRef}
            title={title}
            src={thumbSrc}
            sandbox="allow-scripts"
            scrolling="no"
            tabIndex={-1}
            onLoad={handleIframeLoad}
            style={{
              width: pageWidth,
              height: pageHeight,
              top: crop ? 0 : -1,
              left: crop ? 0 : -1,
              transform: crop ? `scale(${scale}) translate(${-crop.x}px, ${-crop.y}px)` : `scale(${scale})`,
              transformOrigin: 'top left',
              opacity: loaded ? 1 : 0,
            }}
          />
        </div>
      )}
      {loaded && overlay}
      {badge && <span className="om-design-thumb-badge">{badge}</span>}
    </div>
  );
});
