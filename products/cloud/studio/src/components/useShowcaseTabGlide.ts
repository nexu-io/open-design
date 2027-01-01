import { useCallback, useLayoutEffect, useRef, useState } from 'react';

export type ShowcaseTabGlideState = {
  x: number;
  y: number;
  width: number;
  height: number;
  featured: boolean;
  instant: boolean;
};

/**
 * Tracks the active filter tab inside a horizontal showcase tablist and drives
 * a GPU-composited sliding pill indicator when switching categories left/right.
 */
export function useShowcaseTabGlide(
  activeKey: string,
  scopeKey: string,
  layoutSignature: string,
) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const lastScopeRef = useRef<string>(scopeKey);
  const hasMeasuredRef = useRef(false);
  const [pill, setPill] = useState<ShowcaseTabGlideState | null>(null);

  const measure = useCallback((instant: boolean, preserveTransitionIfUnchanged = false) => {
    const track = trackRef.current;
    if (!track) return;
    const candidates = track.querySelectorAll<HTMLElement>(
      '.om-sa-showcase-tab:not(.om-sfr-more-item):not(.om-sa-design-more-item)[aria-selected="true"], .om-sa-showcase-tab:not(.om-sfr-more-item):not(.om-sa-design-more-item)[data-active], .om-sfr-tab:not(.om-sfr-more-item)[aria-current="page"], .om-sfr-tab:not(.om-sfr-more-item)[data-active], .om-sfr-more-trigger[data-active="true"], .om-sa-design-more-trigger[data-active="true"]',
    );
    let target: HTMLElement | null = null;
    for (const candidate of candidates) {
      if (candidate.offsetWidth > 0 && candidate.offsetHeight > 0) {
        target = candidate;
        break;
      }
    }
    if (!target) {
      setPill(null);
      return;
    }
    const trackRect = track.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const useRects = trackRect.width > 0 && targetRect.width > 0;
    const x = useRects ? Math.round(targetRect.left - trackRect.left + track.scrollLeft - track.clientLeft) : target.offsetLeft;
    const y = useRects ? Math.round(targetRect.top - trackRect.top + track.scrollTop - track.clientTop) : target.offsetTop;
    const width = useRects ? Math.round(targetRect.width) : target.offsetWidth;
    const height = useRects ? Math.round(targetRect.height) : target.offsetHeight;
    const featured = target.hasAttribute('data-featured');
    hasMeasuredRef.current = true;
    setPill(prev => {
      const sameGeometry = Boolean(
        prev
        && prev.x === x
        && prev.y === y
        && prev.width === width
        && prev.height === height
        && prev.featured === featured,
      );
      if (sameGeometry && (preserveTransitionIfUnchanged || prev?.instant === instant)) {
        return prev;
      }
      return { x, y, width, height, featured, instant };
    });
  }, []);

  useLayoutEffect(() => {
    const scopeChanged = lastScopeRef.current !== scopeKey;
    lastScopeRef.current = scopeKey;
    if (scopeChanged) hasMeasuredRef.current = false;
    const shouldBeInstant = scopeChanged || !hasMeasuredRef.current;
    measure(shouldBeInstant);
  }, [activeKey, scopeKey, layoutSignature, measure]);

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver !== 'function') return;
    let lastRect = track.getBoundingClientRect();
    const observer = new ResizeObserver(() => {
      const nextRect = track.getBoundingClientRect();
      // Ignore tiny 1-4px micro-shifts from font-weight changes during tab clicks so an active glide isn't snapped mid-flight.
      if (Math.abs(nextRect.width - lastRect.width) <= 4 && Math.abs(nextRect.height - lastRect.height) <= 4) return;
      lastRect = nextRect;
      measure(true, true);
    });
    observer.observe(track);
    return () => observer.disconnect();
  }, [scopeKey, layoutSignature, measure]);

  return { trackRef, pill };
}
