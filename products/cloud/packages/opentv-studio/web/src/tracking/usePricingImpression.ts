import { useEffect, useRef, type RefObject } from 'react';
import { trackElementViewed } from './tracert';

// A render alone is not an exposure. Count once per visible panel visit, even on quote refresh.
export function usePricingImpression(
  ref: RefObject<HTMLElement | null>,
  element: 'membership' | 'membership_campaign' | 'wallet' | 'recharge_blocked',
  key: string | undefined,
  properties: Record<string, unknown>,
) {
  const latest = useRef(properties);
  latest.current = properties;
  useEffect(() => {
    const node = ref.current;
    if (!node || !key) return;
    let active = true;
    const stop = () => {
      active = false;
      observer.disconnect();
      document.removeEventListener('visibilitychange', observe);
    };
    const observer = new IntersectionObserver(entries => {
      if (!active || document.hidden || !node.isConnected || !entries.at(-1)?.isIntersecting) return;
      stop();
      trackElementViewed('pricing', element, latest.current);
    });
    const observe = () => {
      observer.disconnect();
      if (!document.hidden) observer.observe(node);
    };
    document.addEventListener('visibilitychange', observe);
    observe();
    return stop;
  }, [ref, element, key]);
}
