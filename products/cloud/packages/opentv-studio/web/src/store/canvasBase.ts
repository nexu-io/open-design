import type { CanvasDocument, CanvasNode } from '../../../../../packages/opentv-shared/types.ts';

// Local snapshots are immutable copies carrying the last server revision.
// Keep the matching original without retaining evicted canvases.
export const originals = new WeakMap<CanvasDocument, CanvasDocument>();

export function rememberCanvasBase(previous: CanvasDocument | undefined, current: CanvasDocument) {
  if (!current.revision || originals.has(current)) return;
  const base = previous?.revision === current.revision ? originals.get(previous) ?? previous : current;
  originals.set(current, base);
}

export function canvasBase(canvas: CanvasDocument) {
  return originals.get(canvas);
}

// Ignore transient UI updates such as upload progress. Compare identities rather
// than serialized JSON objects because PostgreSQL can reorder their keys.
export function generationSnapshot(node: CanvasNode) {
  const { lastJobId, outputAssets, takes, takeHistory } = node.data;
  const assets = (items: typeof outputAssets) => Array.isArray(items) ? items.map(a => [a?.id, a?.relativePath]) : undefined;
  const history = (items: typeof takes) => Array.isArray(items) ? items.map(t => [t?.id, assets(t?.outputAssets)]) : undefined;
  return JSON.stringify([lastJobId, assets(outputAssets), history(takes), history(takeHistory)]);
}

export function hasUnconfirmedNodes(doc: CanvasDocument, base = canvasBase(doc)) {
  if (!base || !doc.revision || base.revision !== doc.revision) return true;
  if (doc.nodes === base.nodes) return false;
  if (doc.nodes.length !== base.nodes.length) return true;
  const stored = new Map(base.nodes.map(node => [node.id, node]));
  return doc.nodes.some(node => {
    const previous = stored.get(node.id);
    return !previous || (previous.data !== node.data && generationSnapshot(previous) !== generationSnapshot(node));
  });
}
