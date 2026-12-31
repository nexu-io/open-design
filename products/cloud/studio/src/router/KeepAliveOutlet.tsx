import { Activity, memo, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useMatches } from 'react-router';
import {
  getRouteDefinition,
  isKeepAliveRoute,
  shouldSuspendHiddenKeepAliveRoute,
  type V2RouteArrivalDescriptor,
  type WorkspaceRouteId,
} from './routeRegistry';
import { V2RouteContext, V2SlotRouteContext, type V2RouteContextValue } from './V2RouteContext';

const DEFAULT_MAX_HIDDEN_EVICTABLE_SLOTS = 2;

function isPinnedKeepAliveRoute(id: WorkspaceRouteId): boolean {
  const definition = getRouteDefinition(id);
  return definition.keepAlive && definition.keepAlivePolicy === 'pinned';
}

export type KeepAliveVisitedOptions = {
  /**
   * Non-pinned keep-alive routes that currently own active stateful work (open chat/stream,
   * unsaved draft, active upload/generation job, or live companion session).
   * When supplied, idle inactive non-pinned routes absent from this set are evicted immediately;
   * when omitted, inactive non-pinned routes remain bounded strictly by `maxHiddenSlots` LRU.
   */
  retainedRoutes?: ReadonlySet<WorkspaceRouteId>;
  /** Maximum number of inactive non-pinned keep-alive routes kept mounted (LRU). */
  maxHiddenSlots?: number;
};

/**
 * Freeze hidden KeepAlive subtrees so switching routes or chats never re-renders
 * inactive heavy pages (such as SuperAgentWorkspace or AssetsPage). Transitions from
 * active -> inactive still render once so media pauses and popovers close.
 */
const KeepAliveFreeze = memo(
  function KeepAliveFreeze({ children }: { active: boolean; children: ReactNode }) {
    return <>{children}</>;
  },
  (prev, next) => !prev.active && !next.active,
);

export type KeepAliveRouteHandle = {
  id: WorkspaceRouteId;
  keepAlive: boolean;
  standalone: boolean;
};

/**
 * Pure MRU reconciler for KeepAlive slots:
 * - Always keeps active `keepAlive: true` routes at the MRU tail.
 * - Always retains previously mounted `pinned` routes (such as OpenTV iframe).
 * - Evicts inactive `evictable` routes that are idle (when `retainedRoutes` is provided)
 *   and trims remaining inactive `evictable` routes to `maxHiddenSlots` (evicting LRU first).
 */
function reconcileKeepAliveOrder(
  previousOrder: readonly WorkspaceRouteId[],
  activeIds: readonly WorkspaceRouteId[],
  options?: KeepAliveVisitedOptions,
): WorkspaceRouteId[] {
  const activeSet = new Set<WorkspaceRouteId>();
  const activeKeepAlive: WorkspaceRouteId[] = [];
  for (const id of activeIds) {
    if (isKeepAliveRoute(id) && !activeSet.has(id)) {
      activeSet.add(id);
      activeKeepAlive.push(id);
    }
  }

  const maxHiddenSlots = Math.max(0, options?.maxHiddenSlots ?? DEFAULT_MAX_HIDDEN_EVICTABLE_SLOTS);
  const retainedRoutes = options?.retainedRoutes;

  const hiddenPinned: WorkspaceRouteId[] = [];
  const hiddenEvictable: WorkspaceRouteId[] = [];
  const seen = new Set<WorkspaceRouteId>(activeSet);

  for (const id of previousOrder) {
    if (seen.has(id) || !isKeepAliveRoute(id)) continue;
    seen.add(id);
    if (isPinnedKeepAliveRoute(id)) {
      hiddenPinned.push(id);
    } else if (!retainedRoutes || retainedRoutes.has(id)) {
      hiddenEvictable.push(id);
    }
  }

  const trimmedEvictable =
    hiddenEvictable.length > maxHiddenSlots
      ? hiddenEvictable.slice(hiddenEvictable.length - maxHiddenSlots)
      : hiddenEvictable;

  // Preserve original relative recency among remaining hidden entries, then append active entries at MRU tail.
  const keptHiddenSet = new Set<WorkspaceRouteId>([...hiddenPinned, ...trimmedEvictable]);
  const next: WorkspaceRouteId[] = [];
  const emitted = new Set<WorkspaceRouteId>();
  for (const id of previousOrder) {
    if (keptHiddenSet.has(id) && !emitted.has(id)) {
      emitted.add(id);
      next.push(id);
    }
  }
  for (const id of activeKeepAlive) {
    if (!emitted.has(id)) {
      emitted.add(id);
      next.push(id);
    }
  }
  return next;
}

function sameRouteOrder(a: readonly WorkspaceRouteId[], b: readonly WorkspaceRouteId[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * Track which `keepAlive: true` routes from `workspaceRouteRegistry` remain mounted
 * in this session under pinned + busy-aware LRU eviction rules.
 * Reads semantic path handles from React Router matches when on a non-root path,
 * and combines them with the active workspace route ID.
 */
export function useKeepAliveVisited(
  activeRouteId: WorkspaceRouteId,
  initiallyActive: readonly WorkspaceRouteId[] = [],
  options?: KeepAliveVisitedOptions,
): ReadonlySet<WorkspaceRouteId> {
  const routerLocation = useLocation();
  const matches = useMatches();
  const matchedKeepAliveId =
    routerLocation.pathname !== '/'
      ? [...matches]
          .reverse()
          .map(match => (match.handle as Partial<KeepAliveRouteHandle> | undefined)?.id)
          .find((id): id is WorkspaceRouteId => Boolean(id && isKeepAliveRoute(id)))
      : undefined;

  const retainedRoutes = options?.retainedRoutes;
  const maxHiddenSlots = options?.maxHiddenSlots;
  const currentActiveIds = useMemo<WorkspaceRouteId[]>(() => {
    if (isKeepAliveRoute(activeRouteId)) return [activeRouteId];
    return matchedKeepAliveId ? [matchedKeepAliveId] : [];
  }, [activeRouteId, matchedKeepAliveId]);

  const [order, setOrder] = useState<WorkspaceRouteId[]>(() =>
    reconcileKeepAliveOrder(initiallyActive, currentActiveIds, { retainedRoutes, maxHiddenSlots }),
  );

  // Reconcile synchronously during render so leaving an idle evictable route or clearing
  // `retainedRoutes` unmounts its subtree in the same commit without a stale hidden frame.
  const effectiveOrder = reconcileKeepAliveOrder(order, currentActiveIds, { retainedRoutes, maxHiddenSlots });
  const orderKey = effectiveOrder.join(',');

  useEffect(() => {
    setOrder(previous => {
      const reconciled = reconcileKeepAliveOrder(previous, currentActiveIds, { retainedRoutes, maxHiddenSlots });
      return sameRouteOrder(previous, reconciled) ? previous : reconciled;
    });
  }, [orderKey, currentActiveIds, retainedRoutes, maxHiddenSlots]);

  return useMemo(
    () => new Set<WorkspaceRouteId>(orderKey ? (orderKey.split(',') as WorkspaceRouteId[]) : []),
    [orderKey],
  );
}

/**
 * KeepAlive container slot wired directly to `workspaceRouteRegistry.keepAlive`.
 * Non-KeepAlive routes unmount immediately when inactive unless `keepMounted` is set
 * (e.g. an overlay temporarily covering the active route); KeepAlive routes stay
 * mounted while present in `visited` and toggle `hidden`, `aria-hidden`, and `inert`.
 * Slots opted into `suspendWhenHidden` additionally wrap children in React 19.2
 * `<Activity>` so hidden effects, observers, and timers pause cleanly.
 */
export function KeepAliveSlot({
  routeId,
  active,
  visited,
  className,
  keepMounted = false,
  covered = false,
  suspendWhenHidden: suspendWhenHiddenProp,
  children,
}: {
  routeId: WorkspaceRouteId;
  active: boolean;
  visited: ReadonlySet<WorkspaceRouteId>;
  className: string;
  keepMounted?: boolean;
  /** Keep an active portal live while another surface covers the route. */
  covered?: boolean;
  suspendWhenHidden?: boolean;
  children: ReactNode;
}) {
  const keepAlive = isKeepAliveRoute(routeId);
  const mounted = active || keepMounted || (keepAlive && visited.has(routeId));
  const liveRouteCtx = useContext(V2RouteContext);
  const lastActiveArrivalRef = useRef<V2RouteArrivalDescriptor | null>(null);
  if (active && liveRouteCtx?.arrival) {
    lastActiveArrivalRef.current = liveRouteCtx.arrival;
  }
  const activeRouteCtx = active ? liveRouteCtx : null;
  // Freeze the context object reference while inactive so hidden KeepAliveFreeze
  // subtrees never re-render on foreign route changes and never emit ghost views.
  const slotContext = useMemo<V2RouteContextValue | null>(() => {
    if (active) {
      return activeRouteCtx;
    }
    return {
      arrival: lastActiveArrivalRef.current,
      suppressed: true,
    };
  }, [active, activeRouteCtx]);

  if (!mounted) return null;
  const suspendWhenHidden = suspendWhenHiddenProp ?? shouldSuspendHiddenKeepAliveRoute(routeId);

  return (
    <div
      className={className ? `${className} om-keep-alive-slot` : 'om-keep-alive-slot'}
      hidden={!active || covered}
      aria-hidden={!active || covered}
      inert={!active || covered}
    >
      <V2SlotRouteContext.Provider value={slotContext}>
        <KeepAliveFreeze active={active}>
          {suspendWhenHidden ? (
            <Activity mode={active ? 'visible' : 'hidden'}>{children}</Activity>
          ) : (
            children
          )}
        </KeepAliveFreeze>
      </V2SlotRouteContext.Provider>
    </div>
  );
}
