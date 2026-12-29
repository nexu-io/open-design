import { useCallback, useEffect, useRef, type RefObject } from 'react';

export function useGameCoverLookahead(section: RefObject<HTMLElement | null>, enabled: boolean) {
  const pending = useRef(new Set<HTMLImageElement>());
  const observer = useRef<IntersectionObserver | null>(null);

  const register = useCallback((image: HTMLImageElement | null) => {
    if (!image || image.loading === 'eager' || typeof IntersectionObserver !== 'function') return;
    pending.current.add(image);
    observer.current?.observe(image);
    return () => {
      pending.current.delete(image);
      observer.current?.unobserve(image);
    };
  }, []);

  useEffect(() => {
    const root = section.current?.closest<HTMLElement>('.om-sa-messages');
    if (!enabled || !root || typeof IntersectionObserver !== 'function') return;
    // The initial pane only needs visible covers. Restore the full pane of
    // lookahead on scroll intent, before the virtual window starts moving.
    let scrolling = root.scrollTop > 0;
    let margin = -1;
    const syncMargin = () => {
      const next = scrolling ? root.clientHeight : 0;
      if (margin === next) return;
      margin = next;
      observer.current?.disconnect();
      observer.current = new IntersectionObserver((entries, current) => {
        if (observer.current !== current) return;
        for (const entry of entries) {
          const image = entry.target as HTMLImageElement;
          if (entry.isIntersecting && pending.current.delete(image)) {
            image.loading = 'eager';
            current.unobserve(image);
          }
        }
      }, { root, rootMargin: `${margin}px 0px` });
      for (const image of pending.current) observer.current.observe(image);
    };
    const startLookahead = () => {
      scrolling = true;
      syncMargin();
    };
    const events = ['wheel', 'touchstart', 'scroll'];
    if (!scrolling) {
      for (const event of events) root.addEventListener(event, startLookahead, { passive: true, once: true });
    }
    syncMargin();
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(syncMargin) : null;
    if (resize) resize.observe(root);
    else window.addEventListener('resize', syncMargin);
    return () => {
      for (const event of events) root.removeEventListener(event, startLookahead);
      resize?.disconnect();
      window.removeEventListener('resize', syncMargin);
      observer.current?.disconnect();
      observer.current = null;
    };
  }, [enabled, section]);

  return enabled ? register : undefined;
}
