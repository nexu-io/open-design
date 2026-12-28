import type { AspectRatio, CanvasEdge, CanvasNode, NodeType } from './types.ts';

export type AlignMode = 'left' | 'top' | 'center-y' | 'distribute-x';

const MIN_DISTRIBUTE_GAP = 36;
const LAYOUT_START_X = 80;
const LAYOUT_START_Y = 80;
const LAYOUT_COLUMN_GAP = 96;
const LAYOUT_ROW_GAP = 48;
const OVERLAP_MIN_GAP_X = 16;
const OVERLAP_MIN_GAP_Y = 32;
const QUICK_SPAWN_X_GAP = 110;
const QUICK_SPAWN_X_PAD = 24;

export function getDefaultNodeDimensions(
  nodeType: NodeType,
  aspectRatio?: AspectRatio,
): { width: number; height: number } {
  if (nodeType === 'image' || nodeType === 'video' || nodeType === 'editor') {
    if (aspectRatio === '9:16') return { width: 312, height: 555 };
    if (aspectRatio === '2:3') return { width: 336, height: 504 };
    if (aspectRatio === '3:4') return { width: 356, height: 475 };
    if (aspectRatio === '1:1') return { width: 420, height: 420 };
    if (aspectRatio === '4:3') return { width: 460, height: 345 };
    if (aspectRatio === '3:2') return { width: 480, height: 320 };
    if (aspectRatio === '16:9') return { width: 520, height: 293 };
    if (aspectRatio === '21:9') return { width: 540, height: 232 };
    if (aspectRatio === 'auto') return { width: 500, height: 282 };
    return { width: 500, height: 282 };
  }
  const width =
    nodeType === 'director'
      ? 480
      : nodeType === 'script'
        ? 440
        : nodeType === 'stage3d'
          ? 424
          : nodeType === 'audio'
            ? 400
            : 380;
  return { width, height: 248 };
}

function getNodeDimensions(
  node: CanvasNode,
  measured: Record<string, { width?: number; height?: number }>,
): { width: number; height: number } {
  const m = measured[node.id];
  const fallback = getDefaultNodeDimensions(node.type, node.data.aspectRatio);
  const width =
    typeof m?.width === 'number' && Number.isFinite(m.width) && m.width > 0
      ? m.width
      : typeof node.width === 'number' && Number.isFinite(node.width) && node.width > 0
        ? node.width
        : fallback.width;
  const height =
    typeof m?.height === 'number' && Number.isFinite(m.height) && m.height > 0
      ? m.height
      : typeof node.height === 'number' && Number.isFinite(node.height) && node.height > 0
        ? node.height
        : fallback.height;
  return { width, height };
}

export function computeNonOverlappingPosition(
  nodes: CanvasNode[],
  preferred: { x: number; y: number },
  nodeType: NodeType,
  measured: Record<string, { width?: number; height?: number }> = {},
  aspectRatio?: AspectRatio,
  opts: { gapX?: number; gapY?: number } = {},
): { x: number; y: number } {
  let candidateX = Math.round(preferred.x);
  const candidateY = Math.round(preferred.y);
  if (nodes.length === 0) {
    return { x: candidateX, y: candidateY };
  }

  const newDim = getDefaultNodeDimensions(nodeType, aspectRatio);
  const gapX = opts.gapX ?? 64;
  const gapY = opts.gapY ?? LAYOUT_ROW_GAP;
  const maxIterations = nodes.length + 2;

  for (let iter = 0; iter < maxIterations; iter += 1) {
    let nextX: number | null = null;
    for (const node of nodes) {
      const dim = getNodeDimensions(node, measured);
      const overlapX =
        candidateX < node.position.x + dim.width + gapX &&
        node.position.x < candidateX + newDim.width + gapX;
      if (!overlapX) continue;
      const overlapY =
        candidateY < node.position.y + dim.height + gapY &&
        node.position.y < candidateY + newDim.height + gapY;
      if (!overlapY) continue;
      const pushX = Math.round(node.position.x + dim.width + gapX);
      if (nextX === null || pushX > nextX) {
        nextX = pushX;
      }
    }
    if (nextX === null) break;
    candidateX = Math.max(candidateX + 1, nextX);
  }

  return { x: candidateX, y: candidateY };
}

export function computeQuickSpawnPosition(
  nodes: CanvasNode[],
  anchor: CanvasNode,
  direction: 'downstream' | 'upstream',
  targetType: NodeType,
  measured: Record<string, { width?: number; height?: number }> = {},
  targetAspectRatio?: AspectRatio,
): { x: number; y: number } {
  const anchorDim = getNodeDimensions(anchor, measured);
  const targetDim = getDefaultNodeDimensions(targetType, targetAspectRatio);
  const candidateX =
    direction === 'downstream'
      ? Math.round(anchor.position.x + anchorDim.width + QUICK_SPAWN_X_GAP)
      : Math.round(anchor.position.x - targetDim.width - QUICK_SPAWN_X_GAP);
  let candidateY = Math.round(anchor.position.y);

  const maxIterations = nodes.length + 1;
  for (let iter = 0; iter < maxIterations; iter += 1) {
    let nextY: number | null = null;
    for (const node of nodes) {
      if (node.id === anchor.id) continue;
      const dim = getNodeDimensions(node, measured);
      const overlapX =
        candidateX < node.position.x + dim.width + QUICK_SPAWN_X_PAD &&
        node.position.x < candidateX + targetDim.width + QUICK_SPAWN_X_PAD;
      if (!overlapX) continue;
      const overlapY =
        candidateY < node.position.y + dim.height + LAYOUT_ROW_GAP &&
        node.position.y < candidateY + targetDim.height + LAYOUT_ROW_GAP;
      if (!overlapY) continue;
      const pushY = Math.round(node.position.y + dim.height + LAYOUT_ROW_GAP);
      if (nextY === null || pushY > nextY) {
        nextY = pushY;
      }
    }
    if (nextY === null) break;
    candidateY = Math.max(candidateY + 1, nextY);
  }

  return { x: candidateX, y: candidateY };
}

// Saved shot bindings identify the current version even after reload. Do not infer
// ownership from translated labels, node order or the positions of earlier versions.
export function getDirectorBranches(nodes: CanvasNode[], edges: CanvasEdge[]) {
  const directors = nodes.filter(n => n.type === 'director' && Array.isArray(n.data.scriptShots));
  if (!directors.length) return;
  const incoming = new Map<string, Set<string>>();
  for (const { source, target } of edges) {
    if (!incoming.has(target)) incoming.set(target, new Set());
    incoming.get(target)!.add(source);
  }
  const current = new Set<string>();
  const byId = new Map(nodes.map(n => [n.id, n]));
  const downstream = new Set(findDownstreamNodeIds(edges, directors.map(n => n.id)));
  let hasBindings = false;
  for (const director of directors) {
    for (const { imageNodeId, videoNodeId, audioNodeId } of director.data.scriptShots ?? []) {
      if (imageNodeId || videoNodeId || audioNodeId) hasBindings = true;
      if (imageNodeId && byId.get(imageNodeId)?.type === 'image' && incoming.get(imageNodeId)?.has(director.id)) {
        current.add(imageNodeId);
        if (videoNodeId && byId.get(videoNodeId)?.type === 'video' && incoming.get(videoNodeId)?.has(imageNodeId)) {
          current.add(videoNodeId);
        }
      }
      if (audioNodeId && byId.get(audioNodeId)?.type === 'audio' && incoming.get(audioNodeId)?.has(director.id)) {
        current.add(audioNodeId);
      }
    }
  }
  // Editors read every connected clip, even outside the execution scope. Never
  // schedule a mixed edit implicitly. The user can still select it explicitly.
  const editors = nodes.filter(n => n.type === 'editor' && downstream.has(n.id));
  if (!hasBindings && editors.length < 2) return;
  for (const editor of editors) {
    const sources = [...(incoming.get(editor.id) ?? [])];
    const hasVisual = sources.some(id => {
      const type = byId.get(id)?.type;
      return type === 'video' || type === 'image';
    });
    if (hasVisual && sources.every(id => current.has(id))) {
      current.add(editor.id);
    }
  }
  const other = new Set(nodes.filter(n => downstream.has(n.id) && !current.has(n.id) &&
    ['image', 'video', 'audio', 'editor'].includes(n.type)).map(n => n.id));
  // Even a single bound branch must not fall back to running the director again.
  if (current.size || other.size) return { current, other };
}

export function findDownstreamNodeIds(
  edges: CanvasEdge[],
  startNodeIds: string[],
): string[] {
  if (startNodeIds.length === 0 || edges.length === 0) {
    return [];
  }

  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    const list = outgoing.get(edge.source);
    if (list) {
      list.push(edge.target);
    } else {
      outgoing.set(edge.source, [edge.target]);
    }
  }

  const visited = new Set<string>(startNodeIds);
  const queue: string[] = [...visited];
  const downstream: string[] = [];

  let head = 0;
  while (head < queue.length) {
    const current = queue[head++];
    for (const nextId of outgoing.get(current) ?? []) {
      if (!visited.has(nextId)) {
        visited.add(nextId);
        downstream.push(nextId);
        queue.push(nextId);
      }
    }
  }

  return downstream;
}

export function markDownstreamStale(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  changedNodeIds: string[],
  reason: string,
  nowIso?: string,
): { nodes: CanvasNode[]; staleIds: string[] } {
  return markCompletedStale(nodes, findDownstreamNodeIds(edges, changedNodeIds), reason, nowIso);
}

export function markInputsStale(
  nodes: CanvasNode[], edges: CanvasEdge[], targetIds: string[], reason: string, nowIso: string,
) {
  return markCompletedStale(nodes, [...targetIds, ...findDownstreamNodeIds(edges, targetIds)], reason, nowIso);
}

function markCompletedStale(nodes: CanvasNode[], downstreamIds: string[], reason: string, nowIso?: string) {
  if (downstreamIds.length === 0) {
    return { nodes, staleIds: [] };
  }

  const downstreamSet = new Set(downstreamIds);
  const timestamp = nowIso ?? new Date().toISOString();
  const staleIds: string[] = [];
  let changed = false;

  const updatedNodes = nodes.map((node) => {
    if (!downstreamSet.has(node.id) || node.data.status !== 'completed') {
      return node;
    }

    staleIds.push(node.id);
    if (node.data.stale === true && node.data.staleReason === reason) {
      return node;
    }

    changed = true;
    return {
      ...node,
      data: {
        ...node.data,
        stale: true,
        staleReason: reason,
        staleSince: timestamp,
      },
    };
  });

  return {
    nodes: changed ? updatedNodes : nodes,
    staleIds,
  };
}

export function getStaleNodeIds(nodes: CanvasNode[]): string[] {
  return nodes
    .filter((n) => n.data.status === 'completed' && n.data.stale === true)
    .map((n) => n.id);
}

const RENDERABLE_EDITOR_SOURCE_KINDS = new Set([
  'video',
  'editor',
  'image',
  'character',
  'scene',
  'prop',
  'media',
]);

export function isRenderableEditorNode(
  graph: { nodes: readonly CanvasNode[]; edges?: readonly CanvasEdge[] },
  node: CanvasNode,
): boolean {
  const data = (node.data ?? {}) as Record<string, unknown>;
  const rawKind = String(node.type ?? data.nodeType ?? '').trim().toLowerCase();
  if (rawKind !== 'editor') return false;
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  for (const edge of graph.edges ?? []) {
    if (edge?.target !== node.id) continue;
    const src = nodeMap.get(edge.source);
    if (!src) continue;
    const srcKind = String(src.type ?? (src.data as Record<string, unknown>)?.nodeType ?? '')
      .trim()
      .toLowerCase();
    if (RENDERABLE_EDITOR_SOURCE_KINDS.has(srcKind)) return true;
  }
  return false;
}

export function computeAlignedPositions(
  nodes: CanvasNode[],
  selectedIds: string[],
  measured: Record<string, { width?: number; height?: number }>,
  mode: AlignMode,
): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>();
  if (selectedIds.length < 2) {
    return result;
  }

  const selectedSet = new Set(selectedIds);
  const selectedNodes = nodes.filter((n) => selectedSet.has(n.id));
  if (selectedNodes.length < 2) {
    return result;
  }

  if (mode === 'left') {
    const minX = Math.min(...selectedNodes.map((n) => n.position.x));
    for (const node of selectedNodes) {
      result.set(node.id, { x: minX, y: node.position.y });
    }
    return result;
  }

  if (mode === 'top') {
    const minY = Math.min(...selectedNodes.map((n) => n.position.y));
    for (const node of selectedNodes) {
      result.set(node.id, { x: node.position.x, y: minY });
    }
    return result;
  }

  if (mode === 'center-y') {
    let centerSum = 0;
    const heights = new Map<string, number>();
    for (const node of selectedNodes) {
      const { height } = getNodeDimensions(node, measured);
      heights.set(node.id, height);
      centerSum += node.position.y + height / 2;
    }
    const avgCenterY = centerSum / selectedNodes.length;
    for (const node of selectedNodes) {
      const height = heights.get(node.id)!;
      result.set(node.id, {
        x: node.position.x,
        y: avgCenterY - height / 2,
      });
    }
    return result;
  }

  // distribute-x
  const sorted = [...selectedNodes].sort(
    (a, b) =>
      a.position.x - b.position.x ||
      a.position.y - b.position.y ||
      a.id.localeCompare(b.id),
  );
  const dims = sorted.map((n) => getNodeDimensions(n, measured));
  const totalWidth = dims.reduce((acc, d) => acc + d.width, 0);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const lastDim = dims[dims.length - 1];
  const totalSpan = last.position.x + lastDim.width - first.position.x;
  const availableGap = totalSpan - totalWidth;
  const gapCount = sorted.length - 1;
  const gap = Math.max(MIN_DISTRIBUTE_GAP, availableGap / gapCount);

  let cursorX = first.position.x;
  for (let i = 0; i < sorted.length; i++) {
    const node = sorted[i];
    const x =
      i === sorted.length - 1 && availableGap / gapCount >= MIN_DISTRIBUTE_GAP
        ? last.position.x
        : cursorX;
    result.set(node.id, { x, y: node.position.y });
    cursorX += dims[i].width + gap;
  }

  return result;
}

export function computeCompactAutoLayout(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  measured: Record<string, { width?: number; height?: number }>,
): CanvasNode[] {
  if (nodes.length === 0) {
    return [];
  }

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  const seenPairs = new Set<string>();

  for (const node of nodes) {
    inDegree.set(node.id, 0);
    outgoing.set(node.id, []);
    incoming.set(node.id, []);
  }

  for (const edge of edges) {
    if (
      edge.source === edge.target ||
      !nodeMap.has(edge.source) ||
      !nodeMap.has(edge.target)
    ) {
      continue;
    }
    const pairKey = `${edge.source}->${edge.target}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);

    outgoing.get(edge.source)!.push(edge.target);
    incoming.get(edge.target)!.push(edge.source);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  const levelMap = new Map<string, number>();
  const queue = nodes
    .filter((n) => (inDegree.get(n.id) ?? 0) === 0)
    .sort(
      (a, b) =>
        a.position.y - b.position.y ||
        a.position.x - b.position.x ||
        a.id.localeCompare(b.id),
    )
    .map((n) => n.id);

  for (const id of queue) {
    levelMap.set(id, 0);
  }

  const processed = new Set<string>();
  let head = 0;
  while (head < queue.length) {
    const currentId = queue[head++];
    processed.add(currentId);
    const currentLevel = levelMap.get(currentId) ?? 0;

    for (const targetId of outgoing.get(currentId) ?? []) {
      const nextLevel = Math.max(levelMap.get(targetId) ?? 0, currentLevel + 1);
      levelMap.set(targetId, nextLevel);
      const nextDeg = (inDegree.get(targetId) ?? 1) - 1;
      inDegree.set(targetId, nextDeg);
      if (nextDeg === 0) {
        queue.push(targetId);
      }
    }
  }

  // Cycle-safe fallback: any unvisited node drops into level 0
  for (const node of nodes) {
    if (!processed.has(node.id)) {
      levelMap.set(node.id, 0);
    }
  }

  const columns = new Map<number, CanvasNode[]>();
  let maxLevel = 0;
  for (const node of nodes) {
    const level = levelMap.get(node.id) ?? 0;
    if (level > maxLevel) maxLevel = level;
    const list = columns.get(level);
    if (list) {
      list.push(node);
    } else {
      columns.set(level, [node]);
    }
  }

  const placedY = new Map<string, number>();
  const newPositions = new Map<string, { x: number; y: number }>();
  let cursorX = LAYOUT_START_X;

  for (let level = 0; level <= maxLevel; level++) {
    const colNodes = columns.get(level);
    if (!colNodes || colNodes.length === 0) continue;

    const barycenter = new Map<string, number>();
    for (const node of colNodes) {
      const parents = incoming.get(node.id) ?? [];
      const parentYs: number[] = [];
      for (const parentId of parents) {
        const py = placedY.get(parentId);
        if (py !== undefined) {
          parentYs.push(py);
        }
      }
      if (parentYs.length > 0) {
        const avg = parentYs.reduce((sum, y) => sum + y, 0) / parentYs.length;
        barycenter.set(node.id, avg);
      } else {
        barycenter.set(node.id, node.position.y);
      }
    }

    const sortedCol = [...colNodes].sort((a, b) => {
      const ba = barycenter.get(a.id) ?? a.position.y;
      const bb = barycenter.get(b.id) ?? b.position.y;
      if (ba !== bb) return ba - bb;
      if (a.position.y !== b.position.y) return a.position.y - b.position.y;
      if (a.position.x !== b.position.x) return a.position.x - b.position.x;
      return a.id.localeCompare(b.id);
    });

    let cursorY = LAYOUT_START_Y;
    let maxColWidth = 0;

    for (const node of sortedCol) {
      const dim = getNodeDimensions(node, measured);
      newPositions.set(node.id, { x: cursorX, y: cursorY });
      placedY.set(node.id, cursorY + dim.height / 2);
      cursorY += dim.height + LAYOUT_ROW_GAP;
      if (dim.width > maxColWidth) {
        maxColWidth = dim.width;
      }
    }

    cursorX += maxColWidth + LAYOUT_COLUMN_GAP;
  }

  return nodes.map((node) => {
    const pos = newPositions.get(node.id);
    if (!pos) return node;
    return {
      ...node,
      position: pos,
    };
  });
}

export function hasOverlappingNodes(
  nodes: CanvasNode[],
  measured: Record<string, { width?: number; height?: number }> = {},
  opts: { gapX?: number; gapY?: number } = {},
): boolean {
  if (nodes.length < 2) {
    return false;
  }

  const gapX = opts.gapX ?? OVERLAP_MIN_GAP_X;
  const gapY = opts.gapY ?? OVERLAP_MIN_GAP_Y;
  const boxes = nodes.map((node) => {
    const dim = getNodeDimensions(node, measured);
    return {
      x: node.position.x,
      y: node.position.y,
      width: dim.width,
      height: dim.height,
    };
  });

  for (let i = 0; i < boxes.length; i += 1) {
    const a = boxes[i];
    for (let j = i + 1; j < boxes.length; j += 1) {
      const b = boxes[j];
      const overlapX = a.x < b.x + b.width + gapX && b.x < a.x + a.width + gapX;
      const overlapY = a.y < b.y + b.height + gapY && b.y < a.y + a.height + gapY;
      if (overlapX && overlapY) {
        return true;
      }
    }
  }

  return false;
}

export function ensureNonOverlappingLayout(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  measured: Record<string, { width?: number; height?: number }> = {},
  opts: { gapX?: number; gapY?: number; newNodeIds?: ReadonlySet<string> } = {},
): { nodes: CanvasNode[]; relaidOut: boolean } {
  const newNodeIds = opts.newNodeIds;
  if (newNodeIds && newNodeIds.size > 0) {
    const existingNodes = nodes.filter((n) => !newNodeIds.has(n.id));
    const newNodes = nodes.filter((n) => newNodeIds.has(n.id));
    if (existingNodes.length > 0 && newNodes.length > 0) {
      const gapX = opts.gapX ?? OVERLAP_MIN_GAP_X;
      const gapY = opts.gapY ?? OVERLAP_MIN_GAP_Y;
      const toBox = (node: CanvasNode) => {
        const dim = getNodeDimensions(node, measured);
        return { x: node.position.x, y: node.position.y, width: dim.width, height: dim.height };
      };
      const boxesOverlap = (
        a: { x: number; y: number; width: number; height: number },
        b: { x: number; y: number; width: number; height: number },
      ) => a.x < b.x + b.width + gapX && b.x < a.x + a.width + gapX && a.y < b.y + b.height + gapY && b.y < a.y + a.height + gapY;

      const existingBoxes = existingNodes.map(toBox);
      const newBoxes = newNodes.map(toBox);
      let newHasOverlap = false;
      for (let i = 0; i < newBoxes.length && !newHasOverlap; i += 1) {
        for (let j = i + 1; j < newBoxes.length; j += 1) {
          if (boxesOverlap(newBoxes[i], newBoxes[j])) {
            newHasOverlap = true;
            break;
          }
        }
        for (let k = 0; k < existingBoxes.length && !newHasOverlap; k += 1) {
          if (boxesOverlap(newBoxes[i], existingBoxes[k])) {
            newHasOverlap = true;
            break;
          }
        }
      }
      if (!newHasOverlap) {
        return { nodes, relaidOut: false };
      }

      const internalEdges = edges.filter((e) => newNodeIds.has(e.source) && newNodeIds.has(e.target));
      const laidOutNew = computeCompactAutoLayout(newNodes, internalEdges, measured);
      const maxExistingRight = Math.max(...existingBoxes.map((b) => b.x + b.width));
      const minExistingTop = Math.min(...existingBoxes.map((b) => b.y));
      const minNewLeft = Math.min(...laidOutNew.map((n) => n.position.x));
      const minNewTop = Math.min(...laidOutNew.map((n) => n.position.y));
      const shiftX = maxExistingRight + Math.max(gapX, 80) - minNewLeft;
      const shiftY = minExistingTop - minNewTop;
      const shiftedNewById = new Map(
        laidOutNew.map((n) => [
          n.id,
          { ...n, position: { x: Math.round(n.position.x + shiftX), y: Math.round(n.position.y + shiftY) } },
        ]),
      );
      return {
        nodes: nodes.map((n) => shiftedNewById.get(n.id) ?? n),
        relaidOut: true,
      };
    }
  }

  if (nodes.length < 2 || !hasOverlappingNodes(nodes, measured, opts)) {
    return { nodes, relaidOut: false };
  }
  return {
    nodes: computeCompactAutoLayout(nodes, edges, measured),
    relaidOut: true,
  };
}
