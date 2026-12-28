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
    let height = -1;
    const syncMargin = () => {
      if (height === root.clientHeight) return;
      height = root.clientHeight;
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
      }, { root, rootMargin: `${height}px 0px` });
      for (const image of pending.current) observer.current.observe(image);
    };
    syncMargin();
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(syncMargin) : null;
    if (resize) resize.observe(root);
    else window.addEventListener('resize', syncMargin);
    return () => {
      resize?.disconnect();
      window.removeEventListener('resize', syncMargin);
      observer.current?.disconnect();
      observer.current = null;
    };
  }, [enabled, section]);

  return enabled ? register : undefined;
}
