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
    const target = track.querySelector<HTMLElement>(
      '.om-sa-showcase-tab[aria-selected="true"], .om-sa-showcase-tab[data-active]',
    );
    if (!target || target.offsetWidth === 0 || target.offsetHeight === 0) {
      setPill(null);
      return;
    }
    let x: number;
    let y: number;
    if (target.offsetParent === track) {
      x = target.offsetLeft;
      y = target.offsetTop;
    } else {
      const trackRect = track.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      x = Math.round(targetRect.left - trackRect.left + track.scrollLeft - track.clientLeft);
      y = Math.round(targetRect.top - trackRect.top + track.scrollTop - track.clientTop);
    }
    const width = target.offsetWidth;
    const height = target.offsetHeight;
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
    let primed = false;
    const observer = new ResizeObserver(() => {
      if (!primed) {
        primed = true;
        return;
      }
      measure(true, true);
    });
    observer.observe(track);
    return () => observer.disconnect();
  }, [scopeKey, layoutSignature, measure]);

  return { trackRef, pill };
}
