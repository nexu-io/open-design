import { channel, type Transport } from '../../workers/gen/queue.ts';

type CanvasNodeLike = {
  id: string;
  data?: Record<string, unknown>;
  [k: string]: unknown;
};

type CanvasEdgeLike = {
  source?: string;
  target?: string;
  [k: string]: unknown;
};

/**
 * BFS over outgoing DAG edges returning all transitive downstream node IDs
 * reachable from `startId` (excluding `startId` itself).
 */
export function collectDownstreamNodeIds(edges: readonly CanvasEdgeLike[], startId: string): Set<string> {
  const visited = new Set<string>();
  const queue = [startId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const edge of edges) {
      if (
        edge.source === current
        && typeof edge.target === 'string'
        && edge.target
        && !visited.has(edge.target)
      ) {
        visited.add(edge.target);
        queue.push(edge.target);
      }
    }
  }
  return visited;
}

/**
 * Pure DAG transform: replaces the node at `targetIdx` with `nextNode` and marks
 * any transitive downstream node that already has output (`outputAssets` or `outputText`)
 * as stale with `staleReason`. Shared across take switching and controlled asset binding.
 */
export function applyNodeMutationWithDownstreamStale<T extends CanvasNodeLike>(
  nodes: readonly T[],
  edges: readonly CanvasEdgeLike[],
  targetIdx: number,
  nextNode: T,
  staleReason: string,
): T[] {
  const downstreamIds = collectDownstreamNodeIds(edges, nextNode.id);
  return nodes.map((node, idx) => {
    if (idx === targetIdx) return nextNode;
    if (downstreamIds.has(node.id) && node.data && typeof node.data === 'object') {
      const hasOutput =
        (Array.isArray(node.data.outputAssets) && node.data.outputAssets.length > 0)
        || Boolean(node.data.outputText);
      if (hasOutput) {
        return { ...node, data: { ...node.data, stale: true, staleReason } };
      }
    }
    return node;
  });
}

/**
 * Fail-open SSE notification helper for committed canvas graph writes.
 * SSE publish failures never roll back an already-committed PostgreSQL mutation.
 */
export async function publishCanvasUpdated(
  bus: Transport | null | undefined,
  event: {
    workspaceId: string;
    projectId: string;
    canvasId: string;
    revision: string;
    nodeId?: string;
  },
): Promise<void> {
  if (!bus) return;
  await bus.client
    .publish(
      channel(event.workspaceId) + 'proj:' + event.projectId,
      JSON.stringify({
        type: 'canvas:updated',
        projectId: event.projectId,
        canvasId: event.canvasId,
        payload: {
          revision: event.revision,
          ...(event.nodeId ? { nodeId: event.nodeId } : {}),
        },
        timestamp: new Date().toISOString(),
      }),
    )
    .catch(() => {
      // fail-open: SSE notification failure must not roll back an already-committed canvas write
    });
}
