import { useEffect, useState, type RefObject } from 'react';

function hasBrowserLayoutEngine(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (typeof ResizeObserver !== 'function' || typeof requestAnimationFrame !== 'function') return false;
  return document.documentElement.getBoundingClientRect().width > 0;
}

/**
 * Defer attaching `src` / `srcDoc` on a newly mounted `<iframe>` until one animation
 * frame after mount AND the frame has a non-zero layout box.
 *
 * Chromium runs sandboxed (opaque-origin) iframes as Out-of-Process Iframes (OOPIFs).
 * Navigating an OOPIF in the same commit as element insertion starts navigation before
 * the parent commits `FrameRect`, causing the child document to initialize with
 * `window.innerWidth === 0` and `window.innerHeight === 0`. Waiting one frame (plus
 * `ResizeObserver` when initially hidden) ensures non-zero `VisualProperties` arrive
 * before the game scripts run.
 *
 * In non-layout test environments (jsdom/happy-dom) where root bounds are always 0,
 * returns `true` immediately so existing synchronous tests keep observing `src` on mount.
 */
export function useDeferredIframeSource(
  iframeRef: RefObject<HTMLIFrameElement | null>,
  frameKey: string,
  enabled: boolean,
): boolean {
  const layoutReady = hasBrowserLayoutEngine();
  const [readyKey, setReadyKey] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      setReadyKey(null);
      return;
    }
    if (!layoutReady) return;

    let cancelled = false;
    let rafId = 0;
    let retryFrames = 0;
    let observer: ResizeObserver | null = null;
    const MAX_EMPTY_REF_FRAMES = 12;
    const SAFETY_COMMIT_MS = 400;

    const hasNonZeroBox = () => {
      const el = iframeRef.current;
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const commitReady = () => {
      if (cancelled) return;
      observer?.disconnect();
      observer = null;
      window.clearTimeout(safetyTimer);
      setReadyKey(frameKey);
    };

    const safetyTimer = window.setTimeout(() => {
      commitReady();
    }, SAFETY_COMMIT_MS);

    const scheduleCommit = () => {
      if (cancelled || rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        if (cancelled) return;
        const el = iframeRef.current;
        if (!el) {
          if (retryFrames < MAX_EMPTY_REF_FRAMES) {
            retryFrames += 1;
            scheduleCommit();
          } else {
            commitReady();
          }
          return;
        }
        if (hasNonZeroBox()) {
          commitReady();
        } else if (!observer) {
          observer = new ResizeObserver(() => {
            if (!cancelled && hasNonZeroBox()) {
              observer?.disconnect();
              observer = null;
              scheduleCommit();
            }
          });
          observer.observe(el);
        }
      });
    };

    scheduleCommit();

    return () => {
      cancelled = true;
      window.clearTimeout(safetyTimer);
      if (rafId) cancelAnimationFrame(rafId);
      observer?.disconnect();
    };
  }, [enabled, frameKey, iframeRef, layoutReady]);

  if (!enabled) return false;
  if (!layoutReady) return true;
  return readyKey === frameKey;
}
