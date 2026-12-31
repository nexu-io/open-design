import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

const ACTIVE_ROW_SELECTOR = [
  '.om-app-sidebar-split[data-active="true"]',
  '.om-app-sidebar-item[data-active="true"]:not(.om-app-sidebar-split-main)',
  '.om-sa-chat-row[data-active="true"]',
].join(', ');

interface PillRect {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: string;
}

interface PillSnapshot extends PillRect {
  at: number;
}

const REMOUNT_GLIDE_WINDOW_MS = 250;
const GLIDE_SETTLE_FALLBACK_MS = 420;
let lastPillSnapshot: PillSnapshot | null = null;

/** Test helper to reset cross-remount pill memory between isolated test cases. */
export function resetSidebarActivePillSnapshot(): void {
  lastPillSnapshot = null;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function applyRect(pill: HTMLDivElement, rect: PillRect, clipPath: string): void {
  pill.style.transform = `translate3d(${rect.x.toFixed(1)}px, ${rect.y.toFixed(1)}px, 0)`;
  pill.style.width = `${rect.width.toFixed(1)}px`;
  pill.style.height = `${rect.height.toFixed(1)}px`;
  pill.style.borderRadius = rect.radius;
  pill.style.clipPath = clipPath;
}

function computeClip(
  target: HTMLElement,
  targetRect: DOMRect,
  scrollEl: HTMLDivElement | null,
  radius: string,
): { clipPath: string; clippedOut: boolean } {
  if (!scrollEl || !scrollEl.contains(target)) {
    return { clipPath: '', clippedOut: false };
  }
  const scrollRect = scrollEl.getBoundingClientRect();
  if (scrollRect.height <= 0) {
    return { clipPath: '', clippedOut: false };
  }
  if (targetRect.bottom <= scrollRect.top + 1 || targetRect.top >= scrollRect.bottom - 1) {
    return { clipPath: '', clippedOut: true };
  }
  const clipTop = Math.max(0, scrollRect.top - targetRect.top);
  const clipBottom = Math.max(0, targetRect.bottom - scrollRect.bottom);
  if (clipTop > 0.5 || clipBottom > 0.5) {
    return {
      clipPath: `inset(${clipTop.toFixed(1)}px 0 ${clipBottom.toFixed(1)}px 0 round ${radius || '12px'})`,
      clippedOut: false,
    };
  }
  return { clipPath: '', clippedOut: false };
}

/**
 * Glides a floating pill smoothly between sidebar navigation rows on selection
 * changes, then immediately hands off to each row's native CSS active background
 * at rest and during scroll so scrolling stays locked 1:1 on the compositor
 * thread with zero drift or jitter.
 */
export function useSidebarActivePill({
  sidebarRef,
  scrollRef,
  visible,
}: {
  sidebarRef: RefObject<HTMLElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  visible: boolean;
}) {
  const pillRef = useRef<HTMLDivElement | null>(null);
  const lastTargetRef = useRef<HTMLElement | null>(null);
  const cachedRadiusRef = useRef<{ target: HTMLElement; value: string } | null>(null);
  const hasPlacedRef = useRef(false);
  const glidingRef = useRef(false);
  const glideTargetRectRef = useRef<PillRect | null>(null);
  const glideScrollTopRef = useRef<number>(0);
  const settleTimerRef = useRef<number | null>(null);
  const settleListenerRef = useRef<(() => void) | null>(null);

  const readRadius = useCallback((el: HTMLElement): string => {
    if (cachedRadiusRef.current?.target === el) {
      return cachedRadiusRef.current.value;
    }
    const value = getComputedStyle(el).borderRadius || '';
    cachedRadiusRef.current = { target: el, value };
    return value;
  }, []);

  const clearGlideWaiters = useCallback(() => {
    if (settleTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    if (settleListenerRef.current) {
      settleListenerRef.current();
      settleListenerRef.current = null;
    }
  }, []);

  const settleGlide = useCallback(() => {
    clearGlideWaiters();
    glidingRef.current = false;
    glideTargetRectRef.current = null;
    const pill = pillRef.current;
    const sidebar = sidebarRef.current;
    if (pill) {
      pill.dataset.instant = 'true';
      pill.dataset.visible = 'false';
      pill.style.clipPath = '';
    }
    if (sidebar) {
      delete sidebar.dataset.activePill;
    }
  }, [clearGlideWaiters, sidebarRef]);

  const measureElement = useCallback(
    (el: HTMLElement, sidebarRect: DOMRect): { rect: PillRect; clipPath: string; clippedOut: boolean } | null => {
      const targetRect = el.getBoundingClientRect();
      if (targetRect.width <= 0 || targetRect.height <= 0 || sidebarRect.width <= 0) {
        return null;
      }
      const radius = readRadius(el);
      const rect: PillRect = {
        x: targetRect.left - sidebarRect.left,
        y: targetRect.top - sidebarRect.top,
        width: targetRect.width,
        height: targetRect.height,
        radius,
      };
      const { clipPath, clippedOut } = computeClip(el, targetRect, scrollRef.current, radius);
      return { rect, clipPath, clippedOut };
    },
    [readRadius, scrollRef],
  );

  const captureLiveSnapshot = useCallback(() => {
    const sidebar = sidebarRef.current;
    if (!sidebar) return;
    let currentTarget = lastTargetRef.current;
    if (!currentTarget || !sidebar.contains(currentTarget)) {
      currentTarget = sidebar.querySelector<HTMLElement>(ACTIVE_ROW_SELECTOR);
      if (currentTarget) {
        lastTargetRef.current = currentTarget;
        hasPlacedRef.current = true;
      }
    }
    if (!currentTarget) return;
    const sidebarRect = sidebar.getBoundingClientRect();
    const measured = measureElement(currentTarget, sidebarRect);
    if (!measured || measured.clippedOut) {
      lastPillSnapshot = null;
      return;
    }
    lastPillSnapshot = { ...measured.rect, at: performance.now() };
  }, [measureElement, sidebarRef]);

  const startGlide = useCallback(
    (fromRect: PillRect, fromClipPath: string, toRect: PillRect, toClipPath: string) => {
      const sidebar = sidebarRef.current;
      const pill = pillRef.current;
      if (!sidebar || !pill) return;

      clearGlideWaiters();
      glidingRef.current = true;
      glideTargetRectRef.current = toRect;
      glideScrollTopRef.current = scrollRef.current?.scrollTop ?? 0;
      sidebar.dataset.activePill = 'gliding';

      pill.dataset.instant = 'true';
      applyRect(pill, fromRect, fromClipPath);
      pill.dataset.visible = 'true';
      void pill.offsetWidth;

      delete pill.dataset.instant;
      applyRect(pill, toRect, toClipPath);

      const handleTransitionEnd = (event: TransitionEvent) => {
        if (event.target !== pill || event.propertyName !== 'transform') return;
        settleGlide();
      };
      pill.addEventListener('transitionend', handleTransitionEnd);
      settleListenerRef.current = () => {
        pill.removeEventListener('transitionend', handleTransitionEnd);
      };
      if (typeof window !== 'undefined') {
        settleTimerRef.current = window.setTimeout(() => {
          settleTimerRef.current = null;
          settleGlide();
        }, GLIDE_SETTLE_FALLBACK_MS);
      }
    },
    [clearGlideWaiters, scrollRef, settleGlide, sidebarRef],
  );

  const sync = useCallback(
    (options?: { instant?: boolean }) => {
      const sidebar = sidebarRef.current;
      const pill = pillRef.current;
      if (!sidebar || !pill || !visible) return;

      const target = sidebar.querySelector<HTMLElement>(ACTIVE_ROW_SELECTOR);
      if (!target) {
        lastTargetRef.current = null;
        hasPlacedRef.current = false;
        settleGlide();
        return;
      }

      const sidebarRect = sidebar.getBoundingClientRect();
      const next = measureElement(target, sidebarRect);
      if (!next) {
        settleGlide();
        return;
      }

      const prevTarget = lastTargetRef.current;
      const targetChanged = target !== prevTarget;
      const forceInstant = Boolean(options?.instant);

      if (!hasPlacedRef.current) {
        hasPlacedRef.current = true;
        lastTargetRef.current = target;
        const now = performance.now();
        const canGlideFromRemount =
          !forceInstant &&
          !prefersReducedMotion() &&
          !next.clippedOut &&
          lastPillSnapshot !== null &&
          now - lastPillSnapshot.at <= REMOUNT_GLIDE_WINDOW_MS &&
          Math.abs(lastPillSnapshot.y - next.rect.y) > 1;

        if (canGlideFromRemount && lastPillSnapshot) {
          startGlide(lastPillSnapshot, '', next.rect, next.clipPath);
        } else {
          settleGlide();
        }
        lastPillSnapshot = next.clippedOut ? null : { ...next.rect, at: now };
        return;
      }

      if (!targetChanged) {
        if (forceInstant && glidingRef.current) {
          settleGlide();
        }
        lastPillSnapshot = next.clippedOut ? null : { ...next.rect, at: performance.now() };
        return;
      }

      // Active row changed: resolve live start geometry before committing to the new target.
      let fromRect: PillRect | null = null;
      let fromClipPath = '';

      if (glidingRef.current) {
        const livePillRect = pill.getBoundingClientRect();
        if (livePillRect.width > 0 && livePillRect.height > 0) {
          fromRect = {
            x: livePillRect.left - sidebarRect.left,
            y: livePillRect.top - sidebarRect.top,
            width: livePillRect.width,
            height: livePillRect.height,
            radius: pill.style.borderRadius || next.rect.radius,
          };
          fromClipPath = pill.style.clipPath || '';
        }
      }

      if (!fromRect && prevTarget && sidebar.contains(prevTarget)) {
        const prevMeasured = measureElement(prevTarget, sidebarRect);
        if (prevMeasured && !prevMeasured.clippedOut) {
          fromRect = prevMeasured.rect;
          fromClipPath = prevMeasured.clipPath;
        }
      } else if (!fromRect && !prevTarget && lastPillSnapshot) {
        if (performance.now() - lastPillSnapshot.at <= REMOUNT_GLIDE_WINDOW_MS) {
          fromRect = lastPillSnapshot;
        }
      }

      lastTargetRef.current = target;
      lastPillSnapshot = next.clippedOut ? null : { ...next.rect, at: performance.now() };

      const moved =
        fromRect !== null &&
        (Math.abs(fromRect.y - next.rect.y) > 0.5 || Math.abs(fromRect.x - next.rect.x) > 0.5);

      if (!forceInstant && !prefersReducedMotion() && !next.clippedOut && fromRect && moved) {
        startGlide(fromRect, fromClipPath, next.rect, next.clipPath);
      } else {
        settleGlide();
      }
    },
    [measureElement, settleGlide, sidebarRef, startGlide, visible],
  );

  useLayoutEffect(() => {
    const sidebar = sidebarRef.current;
    if (!sidebar || !visible) return;

    sync({ instant: !lastPillSnapshot });

    const mutationObserver = new MutationObserver((records) => {
      const relevant = records.some(record =>
        record.type === 'attributes'
        || record.addedNodes.length > 0
        || record.removedNodes.length > 0,
      );
      if (relevant) sync();
    });
    mutationObserver.observe(sidebar, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-active'],
      childList: true,
    });

    const resizeObserver =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            cachedRadiusRef.current = null;
            if (glidingRef.current) {
              const target = lastTargetRef.current;
              const expected = glideTargetRectRef.current;
              const measured = target && sidebar.contains(target)
                ? measureElement(target, sidebar.getBoundingClientRect())
                : null;
              const unchanged =
                measured !== null &&
                !measured.clippedOut &&
                expected !== null &&
                Math.abs(measured.rect.x - expected.x) <= 0.5 &&
                Math.abs(measured.rect.y - expected.y) <= 0.5 &&
                Math.abs(measured.rect.width - expected.width) <= 0.5 &&
                Math.abs(measured.rect.height - expected.height) <= 0.5;
              if (!unchanged) {
                settleGlide();
              }
            } else if (!hasPlacedRef.current) {
              sync({ instant: true });
            }
          })
        : null;
    resizeObserver?.observe(sidebar);
    if (scrollRef.current) {
      resizeObserver?.observe(scrollRef.current);
    }

    // Refresh the pre-navigation snapshot right before a user click or keyboard activation
    // so cross-remount glides start from the post-scroll rect with zero work during scroll.
    sidebar.addEventListener('pointerdown', captureLiveSnapshot, { capture: true, passive: true });
    sidebar.addEventListener('keydown', captureLiveSnapshot, { capture: true, passive: true });

    return () => {
      captureLiveSnapshot();
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      sidebar.removeEventListener('pointerdown', captureLiveSnapshot, { capture: true });
      sidebar.removeEventListener('keydown', captureLiveSnapshot, { capture: true });
      clearGlideWaiters();
      glidingRef.current = false;
    };
  }, [captureLiveSnapshot, clearGlideWaiters, measureElement, scrollRef, settleGlide, sidebarRef, sync, visible]);

  const syncOnScroll = useCallback(() => {
    // At rest the active row renders its own native CSS background inside the scroll
    // container, so scrolling stays locked 1:1 on the compositor thread. If the user
    // scrolls mid-glide, hand off immediately to the native background to prevent drift.
    if (!glidingRef.current) return;
    const currentScrollTop = scrollRef.current?.scrollTop ?? 0;
    if (Math.abs(currentScrollTop - glideScrollTopRef.current) > 0.5) {
      settleGlide();
    }
  }, [scrollRef, settleGlide]);

  return { pillRef, syncOnScroll };
}
