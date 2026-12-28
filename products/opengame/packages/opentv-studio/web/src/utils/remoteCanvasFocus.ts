/**
 * Pure helpers for smart TV canvas remote viewport focusing (OPEND-8433).
 *
 * Detects remote node activity from `applyRemoteCanvas` diffs and running jobs,
 * picks readable focus subsets for large canvases, and buffers host `opentv:focus-nodes`
 * messages so requests arriving before `CanvasWorkspace` mounts are never lost.
 */
import type { CanvasEdge, CanvasNode } from '@shared/types';

export interface HostFocusNodesRequest {
  projectId?: string;
  canvasId?: string;
  nodeIds: string[];
  force?: boolean;
  nonce: number;
}

const MAX_DIRECT_FOCUS_NODES = 16;
const LARGE_BATCH_ROOT_CAP = 8;

let focusNonce = 0;
let pendingHostFocus: HostFocusNodesRequest | null = null;
const hostFocusListeners = new Set<(req: HostFocusNodesRequest) => void>();

function nodeOutputSignature(node: CanvasNode): string {
  const assets = node.data?.outputAssets;
  if (!Array.isArray(assets) || assets.length === 0) return '';
  return assets.map((a) => `${a.id ?? ''}:${a.relativePath ?? ''}:${a.url ?? ''}`).join('|');
}

/**
 * Diffs a previous canvas node array against a remote-synced node array.
 * Returns `[]` on initial hydration (`prevNodes === undefined`) so opening a canvas
 * never triggers a spurious remote-update pan.
 */
export function diffRemoteFocusNodeIds(
  prevNodes: readonly CanvasNode[] | undefined,
  nextNodes: readonly CanvasNode[],
): string[] {
  if (!prevNodes) return [];
  const prevById = new Map<string, CanvasNode>();
  for (const node of prevNodes) prevById.set(node.id, node);

  const changed: string[] = [];
  for (const next of nextNodes) {
    const prev = prevById.get(next.id);
    if (!prev) {
      changed.push(next.id);
      continue;
    }
    const statusBecameActive =
      prev.data?.status !== next.data?.status
      && (next.data?.status === 'running' || next.data?.status === 'completed');
    const outputChanged = nodeOutputSignature(prev) !== nodeOutputSignature(next)
      && Boolean(next.data?.outputAssets?.length);
    if (statusBecameActive || outputChanged) {
      changed.push(next.id);
    }
  }
  return changed;
}

/**
 * Selects a readable focus subset of node IDs from `targetIds`.
 * - Up to 16 nodes: focus all matching nodes directly (e.g. a 7-node casting batch).
 * - Larger batches (e.g. a 102-node full skeleton): select topological entry roots
 *   (zero in-degree inside the target subgraph, ordered left-to-right, top-to-bottom,
 *   capped at 8) so the user lands on the opening/casting stage at readable zoom
 *   rather than an 8% unreadable sliver.
 */
export function selectFocusTargetNodeIds(
  targetIds: readonly string[],
  allNodes: readonly CanvasNode[],
  allEdges: readonly CanvasEdge[],
  maxDirect = MAX_DIRECT_FOCUS_NODES,
): string[] {
  const nodeById = new Map<string, CanvasNode>();
  for (const node of allNodes) nodeById.set(node.id, node);

  const uniqueExisting: CanvasNode[] = [];
  const seen = new Set<string>();
  for (const id of targetIds) {
    if (seen.has(id)) continue;
    const node = nodeById.get(id);
    if (!node) continue;
    seen.add(id);
    uniqueExisting.push(node);
  }
  if (uniqueExisting.length <= maxDirect) {
    return uniqueExisting.map((n) => n.id);
  }

  const targetSet = new Set(uniqueExisting.map((n) => n.id));
  const incomingCount = new Map<string, number>();
  for (const id of targetSet) incomingCount.set(id, 0);
  for (const edge of allEdges) {
    if (targetSet.has(edge.source) && targetSet.has(edge.target) && edge.source !== edge.target) {
      incomingCount.set(edge.target, (incomingCount.get(edge.target) ?? 0) + 1);
    }
  }

  const byPosition = (a: CanvasNode, b: CanvasNode) => {
    const ax = Number.isFinite(a.position?.x) ? a.position.x : 0;
    const bx = Number.isFinite(b.position?.x) ? b.position.x : 0;
    if (Math.abs(ax - bx) > 80) return ax - bx;
    const ay = Number.isFinite(a.position?.y) ? a.position.y : 0;
    const by = Number.isFinite(b.position?.y) ? b.position.y : 0;
    return ay - by;
  };

  const roots = uniqueExisting
    .filter((n) => (incomingCount.get(n.id) ?? 0) === 0)
    .sort(byPosition);
  const chosen = (roots.length > 0 ? roots : [...uniqueExisting].sort(byPosition))
    .slice(0, LARGE_BATCH_ROOT_CAP);
  return chosen.map((n) => n.id);
}

/** Queues an `opentv:focus-nodes` request from the host window and notifies mounted listeners. */
export function queueHostFocusRequest(input: {
  projectId?: string;
  canvasId?: string;
  nodeIds: readonly string[];
  force?: boolean;
}): HostFocusNodesRequest | null {
  const validIds = input.nodeIds
    .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    .map((id) => id.trim());
  if (validIds.length === 0) return null;
  const req: HostFocusNodesRequest = {
    ...(input.projectId ? { projectId: input.projectId } : {}),
    ...(input.canvasId ? { canvasId: input.canvasId } : {}),
    nodeIds: [...new Set(validIds)],
    force: input.force ?? true,
    nonce: ++focusNonce,
  };
  pendingHostFocus = req;
  for (const listener of hostFocusListeners) listener(req);
  return req;
}

/**
 * Consumes a pending host focus request only when the active project/canvas match
 * any specified scope and (when `existingNodes` is provided) at least one requested
 * node is already hydrated in the canvas.
 */
export function consumeHostFocusRequest(
  projectId?: string | null,
  canvasId?: string | null,
  existingNodes?: ReadonlySet<string> | readonly Pick<CanvasNode, 'id'>[] | null,
): HostFocusNodesRequest | null {
  if (!pendingHostFocus) return null;
  if (pendingHostFocus.projectId && pendingHostFocus.projectId !== projectId) return null;
  if (pendingHostFocus.canvasId && pendingHostFocus.canvasId !== canvasId) return null;
  if (existingNodes !== undefined) {
    if (!existingNodes) return null;
    const idSet: ReadonlySet<string> = 'has' in existingNodes
      ? existingNodes
      : new Set(existingNodes.map((node) => node.id));
    if (idSet.size === 0 || !pendingHostFocus.nodeIds.some((id) => idSet.has(id))) {
      return null;
    }
  }
  const req = pendingHostFocus;
  pendingHostFocus = null;
  return req;
}

export function subscribeHostFocusRequests(
  listener: (req: HostFocusNodesRequest) => void,
): () => void {
  hostFocusListeners.add(listener);
  return () => {
    hostFocusListeners.delete(listener);
  };
}
