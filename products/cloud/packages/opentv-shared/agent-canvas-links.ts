import { resolveConnectionPlan } from './canvas-ports.ts';
import type { CanvasDocument, CanvasEdge, CanvasNode } from './types.ts';
import type { AgentMediaBatch } from './agent-canvas-media.ts';

export function appendAgentEdges(edges: CanvasEdge[], inputs: CanvasNode[], target: CanvasNode) {
  for (const source of inputs) {
    if (source.id === target.id || edges.some(e => e.source === source.id && e.target === target.id)) continue;
    const plan = resolveConnectionPlan(edges, source, target);
    if (plan.status !== 'connect' || plan.replaceEdgeIds.length) continue;
    edges.push({ id: 'edge-' + source.id + '-' + target.id, source: source.id, target: target.id,
      sourceHandle: plan.resolvedSourceHandle, targetHandle: plan.resolvedTargetHandle });
  }
}

// Only upgrade untouched legacy video nodes. Never recreate nodes or overwrite manual connections.
export function upgradeAgentLinks(doc: CanvasDocument, links: AgentMediaBatch['legacyLinks']) {
  if (!doc.agentMedia?.length || !Array.isArray(links) || !links.length) return doc;
  const edges = [...doc.edges];
  const nodes = [...doc.nodes];
  const agentMedia = doc.agentMedia.map(record => {
    if (record.linked) return record;
    const link = links.find(l => l?.key === record.key);
    if (!Array.isArray(link?.inputs) || link.inputs.length !== 1) return record;
    const input = doc.agentMedia?.find(r => r.key === link.inputs[0]);
    const source = nodes.find(n => n.id === input?.nodeId);
    const index = nodes.findIndex(n => n.id === record.nodeId);
    const target = nodes[index];
    if (!source || source.type !== 'image' || !target || target.type !== 'video'
      || source.data.outputAssets?.[0]?.relativePath !== input?.relativePath
      || target.data.outputAssets?.[0]?.relativePath !== record.relativePath
      || target.data.inputAssets?.length || edges.some(e => e.target === target.id)) return record;
    const video = { ...target, data: { ...target.data, mode: 'image-to-video' } };
    const before = edges.length;
    appendAgentEdges(edges, [source], video);
    if (edges.length === before) return record;
    nodes[index] = video;
    return { ...record, linked: true };
  });
  return edges.length === doc.edges.length ? doc : { ...doc, agentMedia, nodes, edges, updatedAt: new Date().toISOString() };
}
