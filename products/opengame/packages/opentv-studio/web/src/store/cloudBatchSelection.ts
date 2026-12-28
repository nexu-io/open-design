import type { CanvasNode } from '../../../../opentv-shared/types.ts';

const BILLABLE_NODE_TYPES = new Set(['image', 'video', 'audio', 'text', 'script']);

export type CloudSelectionBatch =
  | { kind: 'empty' }
  | { kind: 'single-editor'; editorId: string }
  | { kind: 'no-billable'; skippedIds: string[] }
  | {
      kind: 'quote';
      /** Node IDs to send to `quote-confirmations` (billable nodes + any selected editor nodes for downstream stitch). */
      quoteNodeIds: string[];
      billableNodeIds: string[];
      editorNodeIds: string[];
    };

function isBillableCanvasNode(node: CanvasNode): boolean {
  return (
    BILLABLE_NODE_TYPES.has(node.type) &&
    typeof node.data?.model === 'string' &&
    node.data.model.trim().length > 0
  );
}

/**
 * Resolves a canvas multi-selection into a cloud execution plan aligned with backend
 * `resolveQuoteBatchSelection` (OPEND-8717):
 * - Single `editor` selection -> routes directly to 0-credit stitch without a paid quote modal.
 * - Mixed selection (billable media nodes + `editor` / structural nodes) -> keeps billable +
 *   editor IDs for subset `quote-confirmations` (`nodeIds`), dropping non-runnable notes/groups.
 * - Single non-editor node (even if missing `data.model`) -> preserves single-node validation path.
 */
export function resolveCloudSelectionBatch(
  canvasNodes: readonly CanvasNode[],
  requestedNodeIds: readonly string[],
): CloudSelectionBatch {
  const byId = new Map<string, CanvasNode>();
  for (const node of canvasNodes) byId.set(node.id, node);

  const uniqueNodes: CanvasNode[] = [];
  const seen = new Set<string>();
  for (const rawId of requestedNodeIds) {
    if (!rawId || seen.has(rawId)) continue;
    const found = byId.get(rawId);
    if (!found) continue;
    seen.add(rawId);
    uniqueNodes.push(found);
  }
  if (uniqueNodes.length === 0) return { kind: 'empty' };

  if (uniqueNodes.length === 1) {
    const only = uniqueNodes[0]!;
    if (only.type === 'editor') {
      return { kind: 'single-editor', editorId: only.id };
    }
    return {
      kind: 'quote',
      quoteNodeIds: [only.id],
      billableNodeIds: isBillableCanvasNode(only) ? [only.id] : [only.id],
      editorNodeIds: [],
    };
  }

  const billableNodeIds: string[] = [];
  const editorNodeIds: string[] = [];
  const skippedIds: string[] = [];
  for (const node of uniqueNodes) {
    if (isBillableCanvasNode(node)) {
      billableNodeIds.push(node.id);
    } else if (node.type === 'editor') {
      editorNodeIds.push(node.id);
    } else {
      skippedIds.push(node.id);
    }
  }

  if (billableNodeIds.length === 0) {
    if (editorNodeIds.length === 1) {
      return { kind: 'single-editor', editorId: editorNodeIds[0]! };
    }
    return { kind: 'no-billable', skippedIds: [...editorNodeIds, ...skippedIds] };
  }

  return {
    kind: 'quote',
    quoteNodeIds: [...billableNodeIds, ...editorNodeIds],
    billableNodeIds,
    editorNodeIds,
  };
}
