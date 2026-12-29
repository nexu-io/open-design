import type { CanvasDocument, CanvasEdge, CanvasNode, CanvasNodeData } from '@shared/types';
import { markInputsStale } from '@shared/canvas-graph';

// Defaults such as a model, mode or aspect ratio do not supply an upstream result.
export function hasConnectionContent(data: CanvasNodeData): boolean {
  if (data.nodeType === 'text' || data.nodeType === 'director' || data.nodeType === 'script') {
    return Boolean(data.outputText?.trim() || data.prompt?.trim() || data.scriptShots?.length);
  }
  if (data.outputAssets?.length || data.inputAssets?.length) return true;
  const stage = data.stage3d;
  const camera = stage?.cameras?.find(pin => pin.id === stage.activeCameraId) ?? stage?.cameras?.[0];
  return Boolean(camera?.lastCapturePath);
}

// A new empty source can still displace a populated one on a single-input port.
export function markConnectionChanges(
  before: CanvasDocument, nodes: CanvasNode[], edges: CanvasEdge[], reason: string, now: string,
): CanvasNode[] {
  const previous = new Set(before.edges.map(edge => edge.id));
  const current = new Set(edges.map(edge => edge.id));
  const sources = new Map([...before.nodes, ...nodes].map(node => [node.id, node]));
  const affected = new Set<string>();
  for (const edge of [...before.edges, ...edges]) {
    if (previous.has(edge.id) && current.has(edge.id)) continue;
    const source = sources.get(edge.source);
    if (source && hasConnectionContent(source.data)) affected.add(edge.target);
  }
  return markInputsStale(nodes, edges, [...affected], reason, now).nodes;
}
