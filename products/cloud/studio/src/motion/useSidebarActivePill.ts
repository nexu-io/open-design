import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

const ACTIVE_ROW_SELECTOR = [
  '.om-app-sidebar-split[data-active="true"]',
  '.om-app-sidebar-item[data-active="true"]:not(.om-app-sidebar-split-main)',
  '.om-sa-chat-row[data-active="true"]',
].join(', ');

interface PillSnapshot {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: string;
  at: number;
}

const REMOUNT_GLIDE_WINDOW_MS = 250;
let lastPillSnapshot: PillSnapshot | null = null;

/** Test helper to reset cross-remount pill memory between isolated test cases. */
export function resetSidebarActivePillSnapshot(): void {
  lastPillSnapshot = null;
}

function applyRect(pill: HTMLDivElement, rect: Omit<PillSnapshot, 'at'>, clipPath: string): void {
  pill.style.transform = `translate3d(${rect.x.toFixed(1)}px, ${rect.y.toFixed(1)}px, 0)`;
  pill.style.width = `${rect.width.toFixed(1)}px`;
  pill.style.height = `${rect.height.toFixed(1)}px`;
  pill.style.borderRadius = rect.radius;
  pill.style.clipPath = clipPath;
}

/**
 * Tracks the currently active sidebar navigation row with a single floating pill
 * that glides smoothly vertically on click switches while staying locked 1:1 on
 * scroll and keeping hover completely box-free.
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
  const scrollRafRef = useRef<number | null>(null);
  const scrollDirtyRef = useRef(false);
  const lastAppliedRef = useRef<{ x: number; y: number; width: number; height: number; radius: string; clipPath: string } | null>(null);
  const hasPlacedRef = useRef(false);

  const sync = useCallback(
    (options?: { instant?: boolean }) => {
      const sidebar = sidebarRef.current;
      const pill = pillRef.current;
      if (!sidebar || !pill || !visible) return;

      const target = sidebar.querySelector<HTMLElement>(ACTIVE_ROW_SELECTOR);
      if (!target) {
        lastTargetRef.current = null;
        lastAppliedRef.current = null;
        hasPlacedRef.current = false;
        pill.dataset.visible = 'false';
        delete sidebar.dataset.activePill;
        return;
      }

      const sidebarRect = sidebar.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      if (targetRect.width <= 0 || targetRect.height <= 0 || sidebarRect.width <= 0) {
        pill.dataset.visible = 'false';
        delete sidebar.dataset.activePill;
        return;
      }

      const radius = cachedRadiusRef.current?.target === target
        ? cachedRadiusRef.current.value
        : (cachedRadiusRef.current = { target, value: getComputedStyle(target).borderRadius || '' }).value;

      const nextRect: Omit<PillSnapshot, 'at'> = {
        x: targetRect.left - sidebarRect.left,
        y: targetRect.top - sidebarRect.top,
        width: targetRect.width,
        height: targetRect.height,
        radius,
      };

      const scrollEl = scrollRef.current;
      let clipPath = '';
      let clippedOut = false;
      if (scrollEl && scrollEl.contains(target)) {
        const scrollRect = scrollEl.getBoundingClientRect();
        if (scrollRect.height > 0) {
          if (targetRect.bottom <= scrollRect.top + 1 || targetRect.top >= scrollRect.bottom - 1) {
            clippedOut = true;
          } else {
            const clipTop = Math.max(0, scrollRect.top - targetRect.top);
            const clipBottom = Math.max(0, targetRect.bottom - scrollRect.bottom);
            if (clipTop > 0.5 || clipBottom > 0.5) {
              clipPath = `inset(${clipTop.toFixed(1)}px 0 ${clipBottom.toFixed(1)}px 0 round ${nextRect.radius || '12px'})`;
            }
          }
        }
      }

      const targetChanged = target !== lastTargetRef.current;
      const forceInstant = Boolean(options?.instant);
      const prev = lastAppliedRef.current;
      const geometryUnchanged =
        prev !== null &&
        Math.abs(prev.x - nextRect.x) < 0.5 &&
        Math.abs(prev.y - nextRect.y) < 0.5 &&
        Math.abs(prev.width - nextRect.width) < 0.5 &&
        Math.abs(prev.height - nextRect.height) < 0.5 &&
        prev.radius === nextRect.radius &&
        prev.clipPath === clipPath;

      if (!hasPlacedRef.current) {
        const now = performance.now();
        const canGlideFromRemount =
          !forceInstant &&
          lastPillSnapshot !== null &&
          now - lastPillSnapshot.at <= REMOUNT_GLIDE_WINDOW_MS &&
          Math.abs(lastPillSnapshot.y - nextRect.y) > 1;

        if (canGlideFromRemount && lastPillSnapshot) {
          pill.dataset.instant = 'true';
          applyRect(pill, lastPillSnapshot, '');
          pill.dataset.visible = 'true';
          void pill.offsetWidth;
          delete pill.dataset.instant;
          applyRect(pill, nextRect, clipPath);
        } else {
          pill.dataset.instant = 'true';
          applyRect(pill, nextRect, clipPath);
        }
        hasPlacedRef.current = true;
      } else if (!targetChanged && geometryUnchanged) {
        // Keep any in-flight glide transition uninterrupted when unrelated DOM mutations occur.
        sidebar.dataset.activePill = 'ready';
        pill.dataset.visible = clippedOut ? 'false' : 'true';
        return;
      } else if (forceInstant || !targetChanged) {
        pill.dataset.instant = 'true';
        applyRect(pill, nextRect, clipPath);
      } else {
        if (pill.dataset.instant === 'true') {
          delete pill.dataset.instant;
          void pill.offsetWidth;
        }
        applyRect(pill, nextRect, clipPath);
      }

      lastTargetRef.current = target;
      lastAppliedRef.current = { ...nextRect, clipPath };
      sidebar.dataset.activePill = 'ready';
      pill.dataset.visible = clippedOut ? 'false' : 'true';
      lastPillSnapshot = { ...nextRect, at: performance.now() };
    },
    [scrollRef, sidebarRef, visible],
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
            sync({ instant: true });
          })
        : null;
    resizeObserver?.observe(sidebar);
    if (scrollRef.current) {
      resizeObserver?.observe(scrollRef.current);
    }

    return () => {
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      if (scrollRafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      scrollDirtyRef.current = false;
    };
  }, [scrollRef, sidebarRef, sync, visible]);

  const syncOnScroll = useCallback(() => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      sync({ instant: true });
      return;
    }
    if (scrollRafRef.current !== null) {
      scrollDirtyRef.current = true;
      return;
    }
    // Leading-edge sync keeps the pill locked 1:1 on the first scroll tick while coalescing
    // bursts within the same animation frame into at most one trailing rAF layout read.
    sync({ instant: true });
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      if (scrollDirtyRef.current) {
        scrollDirtyRef.current = false;
        sync({ instant: true });
      }
    });
  }, [sync]);

  return { pillRef, syncOnScroll };
}
