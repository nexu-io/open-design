import { useEffect, type DependencyList, type RefObject } from 'react';

export interface ScrollEdgeFadeOptions {
  /** Scroll axis to monitor. Defaults to `'y'`. */
  axis?: 'y' | 'x';
  /** Set `false` when the scroll container is collapsed/unmounted. Defaults to `true`. */
  enabled?: boolean;
  /** Minimum overflow in pixels required before activating an edge fade. Defaults to `2`. */
  thresholdPx?: number;
  /** Extra dependencies that can change the scrollport's content size. */
  deps?: DependencyList;
}

/**
 * Sync `data-fade-start` and `data-fade-end` attributes on a scroll container
 * so CSS `.od-scroll-fade-y` / `.od-scroll-fade-x` (defined in `styles/base.css`)
 * smoothly feather overflowing edges without triggering React re-renders on scroll.
 */
export function syncScrollEdgeFadeAttributes(
  el: HTMLElement,
  axis: 'y' | 'x' = 'y',
  thresholdPx = 2,
): void {
  let canScrollStart = false;
  let canScrollEnd = false;

  if (axis === 'x') {
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const offset = Math.abs(el.scrollLeft);
    canScrollStart = offset > thresholdPx;
    canScrollEnd = maxScroll - offset > thresholdPx;
  } else {
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    canScrollStart = el.scrollTop > thresholdPx;
    canScrollEnd = maxScroll - el.scrollTop > thresholdPx;
  }

  if (canScrollStart) el.dataset.fadeStart = 'true';
  else delete el.dataset.fadeStart;

  if (canScrollEnd) el.dataset.fadeEnd = 'true';
  else delete el.dataset.fadeEnd;
}

export function useScrollEdgeFade<T extends HTMLElement>(
  ref: RefObject<T | null> | (() => T | null),
  options: ScrollEdgeFadeOptions = {},
): void {
  const { axis = 'y', enabled = true, thresholdPx = 2, deps = [] } = options;

  useEffect(() => {
    if (!enabled) return;
    const el = typeof ref === 'function' ? ref() : ref.current;
    if (!el) return;

    const sync = () => syncScrollEdgeFadeAttributes(el, axis, thresholdPx);
    sync();

    el.addEventListener('scroll', sync, { passive: true });
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    resizeObserver?.observe(el);

    return () => {
      el.removeEventListener('scroll', sync);
      resizeObserver?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [axis, enabled, thresholdPx, ...deps]);
}
