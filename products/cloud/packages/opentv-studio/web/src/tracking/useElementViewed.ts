import { useEffect, useRef } from 'react';
import type { UiViewArea, UiViewElement } from '@shared/tracking-registry';
import { trackElementViewed } from './tracert';

/**
 * Fires `element_viewed` strictly once per logical exposure key.
 * Uses a ref so React StrictMode double-effect mounts never double-report,
 * while closing and reopening a modal (unmount/remount or enabled toggle) tracks cleanly.
 */
export function useElementViewed<A extends UiViewArea>(
  enabled: boolean,
  dedupKey: string | null | undefined,
  area: A,
  element: UiViewElement<A>,
  properties?: Record<string, unknown>,
): void {
  const lastTrackedKeyRef = useRef<string | null>(null);
  const propsRef = useRef(properties);
  propsRef.current = properties;

  useEffect(() => {
    if (!enabled || !dedupKey) {
      if (!enabled) lastTrackedKeyRef.current = null;
      return;
    }
    if (lastTrackedKeyRef.current === dedupKey) return;
    lastTrackedKeyRef.current = dedupKey;
    trackElementViewed(area, element, propsRef.current);
  }, [enabled, dedupKey, area, element]);
}
