import { createContext, use, useContext } from 'react';
import type { V2Page, V2PageScene, V2Studio, V2WorkType } from '../../../tracking/v2/enums.ts';
import * as trackingV2 from '../motion/trackingV2';
import type { V2RouteArrivalDescriptor } from './routeRegistry';

function readActiveV2PageContext() {
  try {
    return typeof trackingV2.getV2ActivePageContext === 'function'
      ? trackingV2.getV2ActivePageContext()
      : null;
  } catch {
    return null;
  }
}

export interface V2RouteContextValue {
  readonly arrival: V2RouteArrivalDescriptor | null;
  readonly suppressed: boolean;
}

export interface V2RouteContextFallback {
  readonly page: V2Page;
  readonly scene?: V2PageScene;
  readonly studio?: V2Studio;
  readonly workType?: V2WorkType;
}

export interface ResolvedV2RouteContext {
  readonly page: V2Page;
  readonly scene?: V2PageScene;
  readonly studio: V2Studio;
  readonly workType: V2WorkType;
  readonly workId?: string;
  readonly templateId?: string;
  readonly suppressed: boolean;
}

/**
 * Dedicated Tracking v2 route context decoupled from `WorkspaceChromeContext`.
 * Frozen inside inactive `KeepAliveSlot` subtrees so route switches never wake
 * hidden pages or leak foreign routes into offscreen mount effects.
 */
export const V2RouteContext = createContext<V2RouteContextValue | null>(null);

/**
 * Per-slot Tracking v2 route context provided by `KeepAliveSlot`.
 * Keeping slot context on a distinct React Context instance prevents React 19
 * `propagateContextChanges` on the outer `V2RouteContext` from waking hidden
 * `KeepAliveSlot` descendants during foreign route transitions.
 */
export const V2SlotRouteContext = createContext<V2RouteContextValue | null>(null);

/**
 * Resolves the canonical Tracking v2 `{ page, scene, studio, workType }` for the
 * current route, plus `suppressed` when rendering on a redirecting/not-found route
 * or inside an inactive hidden `KeepAliveSlot`.
 */
export function useV2RouteContext(fallback?: V2RouteContextFallback): ResolvedV2RouteContext {
  const slotCtx = useContext(V2SlotRouteContext);
  const ctx = slotCtx !== null ? slotCtx : use(V2RouteContext);
  if (ctx !== null) {
    const arrival = ctx.arrival;
    if (!ctx.suppressed && arrival !== null) {
      return {
        page: arrival.page,
        ...(arrival.scene ? { scene: arrival.scene } : {}),
        studio: arrival.studio,
        workType: arrival.workType,
        ...(arrival.workId ? { workId: arrival.workId } : {}),
        ...(arrival.templateId ? { templateId: arrival.templateId } : {}),
        suppressed: false,
      };
    }
    const scene = arrival?.scene ?? fallback?.scene;
    return {
      page: arrival?.page ?? fallback?.page ?? 'explore',
      ...(scene ? { scene } : {}),
      studio: arrival?.studio ?? fallback?.studio ?? 'none',
      workType: arrival?.workType ?? fallback?.workType ?? 'none',
      ...(arrival?.workId ? { workId: arrival.workId } : {}),
      ...(arrival?.templateId ? { templateId: arrival.templateId } : {}),
      suppressed: true,
    };
  }

  const active = readActiveV2PageContext();
  if (active) {
    return {
      page: active.page,
      ...(active.scene ? { scene: active.scene } : {}),
      studio: active.studio,
      workType: active.workType,
      suppressed: false,
    };
  }

  return {
    page: fallback?.page ?? 'explore',
    ...(fallback?.scene ? { scene: fallback.scene } : {}),
    studio: fallback?.studio ?? 'none',
    workType: fallback?.workType ?? 'none',
    suppressed: false,
  };
}
