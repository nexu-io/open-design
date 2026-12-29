import { useEffect, useRef, type MutableRefObject } from 'react';
import type { V2Area, V2Element, V2HookId, V2Page, V2PageScene, V2Studio } from '../../../../tracking/v2/enums.ts';
import { templateTrackingIds } from '../entitlementAttribution';
import {
  isTrackingV2Active,
  onTrackingV2Activated,
  trackV2ElementViewedWithEntryId,
} from '../trackingV2';

export interface UseV2MonetizationImpressionOptions {
  readonly enabled: boolean;
  readonly dedupKey: string;
  readonly page: V2Page;
  readonly scene?: V2PageScene;
  readonly area: V2Area;
  readonly element: V2Element;
  readonly hookId: V2HookId;
  readonly studio: V2Studio;
  readonly viewKey: string;
  readonly entryIdRef: MutableRefObject<string>;
  readonly onAdoptEntryId: (nextEntryId: string) => void;
  readonly onLegacyView?: (entryId: string) => void;
}

/**
 * Emits a deduplicated Tracking v2 `element_viewed` once tracking is active, adopting any
 * previously emitted visit `entry_id` so subsequent clicks stay paired across remounts.
 */
export function useV2MonetizationImpression({
  enabled,
  dedupKey,
  page,
  scene,
  area,
  element,
  hookId,
  studio,
  viewKey,
  entryIdRef,
  onAdoptEntryId,
  onLegacyView,
}: UseV2MonetizationImpressionOptions): void {
  const routeRef = useRef({ enabled, page, scene });
  routeRef.current = { enabled, page, scene };
  const adoptRef = useRef(onAdoptEntryId);
  adoptRef.current = onAdoptEntryId;
  const legacyRef = useRef(onLegacyView);
  legacyRef.current = onLegacyView;
  const v1ViewedKeyRef = useRef<string | null>(null);
  const v2ViewedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled) return;

    const emitV2View = () => {
      const current = routeRef.current;
      if (!current.enabled || v2ViewedKeyRef.current === dedupKey) return;
      const result = trackV2ElementViewedWithEntryId(
        {
          page: current.page,
          ...(current.scene ? { scene: current.scene } : {}),
          area,
          element,
          hook_id: hookId,
          entry_id: entryIdRef.current,
          ...templateTrackingIds(),
        },
        { studio, viewKey },
      );
      if (result?.status === 'queued' || result?.status === 'duplicate') {
        v2ViewedKeyRef.current = dedupKey;
        if (result.status === 'duplicate' && result.entryId && result.entryId !== entryIdRef.current) {
          entryIdRef.current = result.entryId;
          adoptRef.current(result.entryId);
        }
      }
    };

    let unsubscribeV2: (() => void) | undefined;
    if (typeof isTrackingV2Active !== 'function' || isTrackingV2Active()) {
      emitV2View();
    } else if (typeof onTrackingV2Activated === 'function') {
      unsubscribeV2 = onTrackingV2Activated(emitV2View);
    }

    if (v1ViewedKeyRef.current !== dedupKey) {
      v1ViewedKeyRef.current = dedupKey;
      legacyRef.current?.(entryIdRef.current);
    }

    return () => {
      unsubscribeV2?.();
    };
  }, [area, dedupKey, element, enabled, entryIdRef, hookId, page, scene, studio, viewKey]);
}
