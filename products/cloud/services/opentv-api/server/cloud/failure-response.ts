import { publicFailureCode } from '../../../../packages/opentv-contracts/text-sanitize.ts';

type Node = { id: string; type?: string; data: Record<string, unknown> };

function hasData(node: unknown): node is Node {
  return !!node && typeof node === 'object' && 'data' in node && !!node.data && typeof node.data === 'object';
}

export function browserNode(node: unknown) {
  if (!hasData(node)) return node;
  const { errorMessage: _private, ...data } = node.data;
  if (data.errorCode != null) data.errorCode = publicFailureCode(data.errorCode);
  return { ...node, data };
}

export function browserCanvas<T extends object>(canvas: T) {
  const graph = 'graph' in canvas ? canvas.graph : undefined;
  if (!graph || typeof graph !== 'object' || !('nodes' in graph) || !Array.isArray(graph.nodes)) return canvas;
  return { ...canvas, graph: { ...graph, nodes: graph.nodes.map(browserNode) } };
}

// A browser PUT replaces the full graph. Restore server diagnostics only for
// the same failed take in the revision guarded by the subsequent UPDATE.
export function restoreFailureDetails(nodes: unknown[], stored: unknown) {
  const previous = new Map<string, Node>();
  if (stored && typeof stored === 'object' && 'nodes' in stored && Array.isArray(stored.nodes)) {
    for (const node of stored.nodes) {
      if (hasData(node) && node.data.status === 'error') previous.set(node.id, node);
    }
  }
  for (const node of nodes) {
    if (!hasData(node)) continue;
    delete node.data.errorMessage;
    if (node.data.status !== 'error') continue;
    const old = previous.get(node.id);
    if (!old || old.type !== node.type || old.data.lastJobId !== node.data.lastJobId ||
        publicFailureCode(old.data.errorCode) !== publicFailureCode(node.data.errorCode)) continue;
    if (typeof old.data.errorMessage === 'string') node.data.errorMessage = old.data.errorMessage;
  }
}
