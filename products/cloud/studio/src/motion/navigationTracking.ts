import { useMemo } from 'react';
import type { ResolvedV2RouteContext } from '../router/V2RouteContext';
import { onTrackingV2Activated, trackV2ElementViewed } from './trackingV2';

type NavElement = 'brand_logo' | 'new_task' | 'nav_item' | 'nav_mcp' | 'nav_explore' | 'nav_studio' | 'nav_media' | 'github_link' | 'open_external';

/** Bind to the actual controls so clipped or collapsed navigation does not count as seen. */
export function useNavigationViews(
  { page, scene, suppressed }: ResolvedV2RouteContext,
  area: 'workspace_rail' | 'header',
  visible = true,
) {
  return useMemo(() => {
    const refs = new Map<string, (node: HTMLElement | null) => void | (() => void)>();
    return (element: NavElement, position?: number, target?: string) => {
      if (!visible || suppressed) return undefined;
      // The drawer and desktop rail can show different studios at the same position.
      const viewKey = [element, position, target].filter(Boolean).join('_');
      const existing = refs.get(viewKey);
      if (existing) return existing;
      const ref = (node: HTMLElement | null) => {
        if (!node) return;
        let visibleNow = false;
        let unsubscribe: (() => void) | undefined;
        const report = () => {
          if (!visibleNow || document.hidden || !node.isConnected || node.closest('[hidden], [inert], [aria-hidden="true"]')) return;
          const status = trackV2ElementViewed(
            { page, ...(scene && { scene }), area, element, ...(position && { position }) },
            { viewKey },
          );
          if (status === 'disabled') unsubscribe ??= onTrackingV2Activated(report);
        };
        const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
          visibleNow = !!entry?.isIntersecting && entry.intersectionRatio >= 0.5;
          report();
        }, { threshold: 0.5 });
        if (observer) observer.observe(node);
        else {
          visibleNow = node.getClientRects().length > 0;
          report();
        }
        document.addEventListener('visibilitychange', report);
        return () => {
          visibleNow = false;
          unsubscribe?.();
          observer?.disconnect();
          document.removeEventListener('visibilitychange', report);
        };
      };
      refs.set(viewKey, ref);
      return ref;
    };
  }, [page, scene, area, suppressed, visible]);
}
