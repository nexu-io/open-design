import type { CanvasEdge, CanvasNode, WorkflowTemplate } from './types.ts';

export const SUBGRAPH_SNIPPET_TAG = 'workflow-snippet';
export const AGENT_SKILL_TAG = 'agent-skill';

export interface ExtractedSubgraph {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

/**
 * Extracts only the selected nodes and edges strictly connecting them,
 * normalizing node coordinates relative to their bounding-box origin (0, 0)
 * so the subgraph can be inserted cleanly onto any canvas (OPEND-8411).
 */
export function extractSelectedSubgraph(
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
  selectedNodeIds: readonly string[],
): ExtractedSubgraph {
  const idSet = new Set(selectedNodeIds);
  const picked = nodes.filter((n) => idSet.has(n.id));
  if (picked.length === 0) return { nodes: [], edges: [] };

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  for (const n of picked) {
    const x = Number.isFinite(n.position?.x) ? n.position.x : 0;
    const y = Number.isFinite(n.position?.y) ? n.position.y : 0;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
  }
  if (!Number.isFinite(minX)) minX = 0;
  if (!Number.isFinite(minY)) minY = 0;

  const normalizedNodes: CanvasNode[] = picked.map((n) => ({
    ...structuredClone(n),
    position: {
      x: Math.round((Number.isFinite(n.position?.x) ? n.position.x : 0) - minX),
      y: Math.round((Number.isFinite(n.position?.y) ? n.position.y : 0) - minY),
    },
  }));

  const internalEdges: CanvasEdge[] = edges
    .filter((e) => idSet.has(e.source) && idSet.has(e.target))
    .map((e) => ({ ...structuredClone(e), animated: false }));

  return { nodes: normalizedNodes, edges: internalEdges };
}

/**
 * Offsets a cloned subgraph so its bounding box lands cleanly at `anchorPos`,
 * or immediately to the right of existing canvas nodes without overlap when no anchor is supplied.
 */
export function layoutSubgraphForInsertion(
  clonedNodes: readonly CanvasNode[],
  clonedEdges: readonly CanvasEdge[],
  existingNodes: readonly CanvasNode[],
  anchorPos?: { x: number; y: number },
): ExtractedSubgraph {
  if (clonedNodes.length === 0) return { nodes: [], edges: [] };

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  for (const n of clonedNodes) {
    const x = Number.isFinite(n.position?.x) ? n.position.x : 0;
    const y = Number.isFinite(n.position?.y) ? n.position.y : 0;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
  }
  if (!Number.isFinite(minX)) minX = 0;
  if (!Number.isFinite(minY)) minY = 0;

  let targetX = 120;
  let targetY = 120;
  if (anchorPos && Number.isFinite(anchorPos.x) && Number.isFinite(anchorPos.y)) {
    targetX = anchorPos.x;
    targetY = anchorPos.y;
  } else if (existingNodes.length > 0) {
    let maxRight = Number.NEGATIVE_INFINITY;
    let topY = Number.POSITIVE_INFINITY;
    for (const existing of existingNodes) {
      const ex = Number.isFinite(existing.position?.x) ? existing.position.x : 0;
      const ey = Number.isFinite(existing.position?.y) ? existing.position.y : 0;
      const ew = typeof existing.width === 'number' && Number.isFinite(existing.width) ? existing.width : 300;
      if (ex + ew > maxRight) maxRight = ex + ew;
      if (ey < topY) topY = ey;
    }
    targetX = Number.isFinite(maxRight) ? maxRight + 100 : 120;
    targetY = Number.isFinite(topY) ? topY : 120;
  }

  const dx = Math.round(targetX - minX);
  const dy = Math.round(targetY - minY);

  return {
    nodes: clonedNodes.map((n) => ({
      ...n,
      position: {
        x: Math.round((Number.isFinite(n.position?.x) ? n.position.x : 0) + dx),
        y: Math.round((Number.isFinite(n.position?.y) ? n.position.y : 0) + dy),
      },
    })),
    edges: [...clonedEdges],
  };
}

export function isWorkflowSnippetTemplate(tpl: Pick<WorkflowTemplate, 'source' | 'tags'>): boolean {
  return tpl.source === 'custom' || (tpl.tags ?? []).includes(SUBGRAPH_SNIPPET_TAG);
}

export function isAgentExposedSnippet(tpl: Pick<WorkflowTemplate, 'tags'>): boolean {
  return (tpl.tags ?? []).includes(AGENT_SKILL_TAG);
}
