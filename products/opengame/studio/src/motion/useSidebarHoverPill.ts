import { useCallback, useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

const HOVER_ROW_SELECTOR = [
  '.om-app-sidebar-split',
  '.om-app-sidebar-item:not(.om-app-sidebar-split-main):not(.om-app-sidebar-external)',
  '.om-sa-chat-row',
].join(', ');

const NON_PILL_ZONE_SELECTOR = [
  '.om-app-sidebar-head',
  '.om-app-sidebar-bonus',
  '.om-app-sidebar-upgrade',
  '.om-app-sidebar-foot',
  '.om-app-sidebar-external',
].join(', ');

function canUseHoverPill(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if (window.matchMedia('(hover: none)').matches) return false;
  return true;
}

function isRowActive(row: HTMLElement): boolean {
  return (
    row.getAttribute('data-active') === 'true'
    || row.hasAttribute('data-active') && row.getAttribute('data-active') !== 'false'
    || row.getAttribute('aria-current') === 'page'
    || row.getAttribute('data-open') === 'true'
  );
}

function resolveHoverRow(
  target: EventTarget | null,
  sidebar: HTMLElement,
): { row: HTMLElement | null; inExcludedZone: boolean } {
  if (!(target instanceof Element) || !sidebar.contains(target)) {
    return { row: null, inExcludedZone: true };
  }
  if (target.closest(NON_PILL_ZONE_SELECTOR)) {
    return { row: null, inExcludedZone: true };
  }
  const row = target.closest<HTMLElement>(HOVER_ROW_SELECTOR);
  if (!row || !sidebar.contains(row)) {
    return { row: null, inExcludedZone: false };
  }
  if (!row.closest('.om-app-sidebar-primary, .om-app-sidebar-scroll')) {
    return { row: null, inExcludedZone: false };
  }
  return { row, inExcludedZone: false };
}

export function useSidebarHoverPill({
  sidebarRef,
  scrollRef,
  visible,
}: {
  sidebarRef: RefObject<HTMLElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  visible: boolean;
}) {
  const pillRef = useRef<HTMLDivElement | null>(null);
  const activeRowRef = useRef<HTMLElement | null>(null);
  const pillVisibleRef = useRef(false);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);
  const lastRectRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);

  const hide = useCallback(() => {
    const pill = pillRef.current;
    const sidebar = sidebarRef.current;
    activeRowRef.current = null;
    lastRectRef.current = null;
    if (pillVisibleRef.current) {
      pillVisibleRef.current = false;
      if (pill) {
        pill.dataset.visible = 'false';
        pill.dataset.onActive = 'false';
      }
    }
    if (sidebar) {
      delete sidebar.dataset.hoverPill;
    }
  }, [sidebarRef]);

  const positionToRow = useCallback((row: HTMLElement, options?: { instant?: boolean }) => {
    const sidebar = sidebarRef.current;
    const pill = pillRef.current;
    if (!sidebar || !pill || !canUseHoverPill()) return;

    const sidebarRect = sidebar.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (rowRect.width <= 0 || rowRect.height <= 0 || sidebarRect.width <= 0) return;

    let top = rowRect.top;
    let bottom = rowRect.bottom;
    const scrollEl = scrollRef.current;
    if (scrollEl && scrollEl.contains(row)) {
      const scrollRect = scrollEl.getBoundingClientRect();
      top = Math.max(top, scrollRect.top);
      bottom = Math.min(bottom, scrollRect.bottom);
      if (bottom - top < 8) {
        hide();
        return;
      }
    }

    const x = Math.round((rowRect.left - sidebarRect.left) * 100) / 100;
    const y = Math.round((top - sidebarRect.top) * 100) / 100;
    const w = Math.round(rowRect.width * 100) / 100;
    const h = Math.round((bottom - top) * 100) / 100;
    const onActive = isRowActive(row);
    const prev = lastRectRef.current;
    const unchanged = prev
      && Math.abs(prev.x - x) < 0.5
      && Math.abs(prev.y - y) < 0.5
      && Math.abs(prev.w - w) < 0.5
      && Math.abs(prev.h - h) < 0.5;

    const isFirstEntry = !pillVisibleRef.current;
    const instant = Boolean(options?.instant || isFirstEntry);

    if (instant) {
      pill.dataset.instant = 'true';
    }

    if (!unchanged || isFirstEntry) {
      pill.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      pill.style.width = `${w}px`;
      pill.style.height = `${h}px`;
      const radius = window.getComputedStyle(row).borderRadius;
      if (radius) {
        pill.style.borderRadius = radius;
      }
      lastRectRef.current = { x, y, w, h };
    }

    pill.dataset.onActive = onActive ? 'true' : 'false';
    activeRowRef.current = row;
    sidebar.dataset.hoverPill = 'true';

    if (isFirstEntry) {
      // Flush starting geometry before clearing data-instant so the pill fades in on-target instead of flying from (0,0).
      void pill.offsetHeight;
      delete pill.dataset.instant;
      pill.dataset.visible = 'true';
      pillVisibleRef.current = true;
    } else if (options?.instant) {
      void pill.offsetHeight;
      delete pill.dataset.instant;
    }
  }, [hide, scrollRef, sidebarRef]);

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === 'touch' || !canUseHoverPill()) return;
    const sidebar = sidebarRef.current;
    if (!sidebar) return;

    lastPointerRef.current = { x: event.clientX, y: event.clientY };
    const { row, inExcludedZone } = resolveHoverRow(event.target, sidebar);
    if (inExcludedZone) {
      hide();
      return;
    }
    if (!row) {
      // Keep the pill calmly resting while crossing 4px gaps or section titles between rows.
      return;
    }
    if (row === activeRowRef.current && pillVisibleRef.current) {
      const pill = pillRef.current;
      if (pill) {
        pill.dataset.onActive = isRowActive(row) ? 'true' : 'false';
      }
      return;
    }
    positionToRow(row);
  }, [hide, positionToRow, sidebarRef]);

  const handlePointerLeave = useCallback(() => {
    lastPointerRef.current = null;
    hide();
  }, [hide]);

  const handleClick = useCallback(() => {
    const row = activeRowRef.current;
    const pill = pillRef.current;
    if (!row || !pill || !pillVisibleRef.current) return;
    window.requestAnimationFrame(() => {
      if (activeRowRef.current === row && pillRef.current) {
        pillRef.current.dataset.onActive = isRowActive(row) ? 'true' : 'false';
      }
    });
  }, []);

  const syncOnScroll = useCallback(() => {
    if (!pillVisibleRef.current) return;
    const sidebar = sidebarRef.current;
    const pointer = lastPointerRef.current;
    if (!sidebar || !pointer || typeof document.elementFromPoint !== 'function') {
      hide();
      return;
    }
    const underPointer = document.elementFromPoint(pointer.x, pointer.y);
    const { row, inExcludedZone } = resolveHoverRow(underPointer, sidebar);
    if (inExcludedZone) {
      hide();
      return;
    }
    if (!row) {
      if (activeRowRef.current) {
        positionToRow(activeRowRef.current, { instant: true });
      }
      return;
    }
    positionToRow(row, { instant: row === activeRowRef.current });
  }, [hide, positionToRow, sidebarRef]);

  useEffect(() => {
    if (!visible) {
      lastPointerRef.current = null;
      hide();
    }
  }, [visible, hide]);

  return useMemo(() => ({
    pillRef,
    handlePointerMove,
    handlePointerLeave,
    handleClick,
    syncOnScroll,
  }), [handleClick, handlePointerLeave, handlePointerMove, syncOnScroll]);
}
