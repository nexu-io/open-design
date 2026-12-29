import { useEffect, useMemo, useRef, useState } from 'react';
import type { ExploreViewState } from '../motion/exploreViewState';
import { useKeepAliveVisited } from './KeepAliveOutlet';
import type { WorkspaceRouteId } from './routeRegistry';

/**
 * Workspace-level KeepAlive tracker combining pinned routes (`tv`, `editor`) with
 * busy-aware LRU eviction for `agent` and `assets`.
 */
export function useWorkspaceKeepAlive(
  activeRouteId: WorkspaceRouteId,
  initiallyActive: readonly WorkspaceRouteId[],
) {
  const exploreViewStateRef = useRef<ExploreViewState>({});
  const [agentRetained, setAgentRetained] = useState(false);
  const [assetsRetained, setAssetsRetained] = useState(false);
  const retainedRoutes = useMemo(() => {
    const next = new Set<WorkspaceRouteId>();
    if (agentRetained) next.add('agent');
    if (assetsRetained) next.add('assets');
    return next;
  }, [agentRetained, assetsRetained]);

  const visited = useKeepAliveVisited(activeRouteId, initiallyActive, { retainedRoutes });
  const agentMounted = visited.has('agent');
  const assetsMounted = visited.has('assets');

  useEffect(() => {
    if (!agentMounted && agentRetained) setAgentRetained(false);
  }, [agentMounted, agentRetained]);

  useEffect(() => {
    if (!assetsMounted && assetsRetained) setAssetsRetained(false);
  }, [assetsMounted, assetsRetained]);

  return { visited, setAgentRetained, setAssetsRetained, exploreViewStateRef };
}
