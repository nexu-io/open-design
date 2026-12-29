import { classifyAgentErrorCode } from '../../../../packages/opentv-shared/agent-utils.ts';
import copy from './turn-summary.zh-CN.json' with { type: 'json' };

export const NO_FINAL_ANSWER = copy.noAnswer;

export class TurnSummary {
  private created = 0;
  private edges = new Set<string>();
  private connected = false;
  private updated = new Set<string>();
  private blocked = new Map<string, string>();
  private errors = new Set<string>();

  record(name: string, result: unknown, nodeId?: unknown) {
    if (!result || typeof result !== 'object') return;
    const tool = name.replace(/^opentv_/, '');
    const data = result as Record<string, unknown>;
    if (typeof data.error === 'string') {
      const target = typeof nodeId === 'string' ? ` (${nodeId})` : '';
      const code = classifyAgentErrorCode(data.error);
      this.errors.add(`${tool}${target} ${copy.error}${code === 'UNKNOWN' ? '' : ` (${code})`}`);
      return;
    }
    if (tool === 'batch_build_workflow') {
      const nodes = data.createdNodeIds ?? data.addedNodes;
      const edges = data.createdEdges ?? data.addedEdges;
      if (Array.isArray(nodes)) this.created += nodes.length;
      if (Array.isArray(edges)) {
        for (const edge of edges) {
          const id = typeof edge === 'string' ? edge : edge?.id;
          if (typeof id === 'string') this.edges.add(id);
        }
      }
    } else if (tool === 'connect_nodes') {
      const id = data.edgeId ?? (data.edge as { id?: string } | undefined)?.id;
      if (typeof id === 'string' && !this.edges.has(id)) {
        this.connected = true;
        this.edges.add(id);
      }
    } else if (tool === 'create_canvas_node' || tool === 'add_node') {
      if (data.nodeId || data.addedNode || data.node) this.created++;
    } else if (tool === 'update_canvas_node' || tool === 'update_node') {
      const node = (data.updatedNode ?? data.node) as { id?: string } | undefined;
      const id = data.nodeId ?? node?.id;
      if (typeof id === 'string') this.updated.add(id);
    }
    if (Array.isArray(data.blockedNodes)) {
      for (const node of data.blockedNodes) {
        if (typeof node?.nodeId === 'string' && typeof node.reason === 'string') {
          const label = typeof node.label === 'string' && node.label !== node.nodeId ? node.label : '';
          this.blocked.set(node.nodeId, label ? `（${label}）${node.reason}` : node.reason);
        }
      }
    }
  }

  async fallback(projectDir: string, roundLimit?: number): Promise<string> {
    const { resultSanitizer } = await import('./pi-tools.ts');
    const sanitize = await resultSanitizer(projectDir);
    const clean = (value: string) => sanitize(value).replace(/\s+/g, ' ').replace(/[`<>[\]]/g, '').slice(0, 300);
    const lines = [roundLimit ? copy.limit.replace('{rounds}', String(roundLimit)) : NO_FINAL_ANSWER];
    if (this.created || this.edges.size) {
      const graph = this.connected ? copy.connected : copy.created;
      lines.push(graph.replace('{nodes}', String(this.created)).replace('{edges}', String(this.edges.size)));
    }
    if (this.updated.size) lines.push(copy.updated + [...this.updated].map(clean).join('、'));
    if (this.blocked.size) {
      lines.push(copy.blocked);
      for (const [id, reason] of this.blocked) lines.push(`- \`${clean(id)}\` ${clean(reason)}`);
    }
    for (const error of this.errors) lines.push(`- ${clean(error)}`);
    lines.push(this.blocked.size || this.errors.size ? copy.resolve : copy.resume);
    return lines.join('\n\n');
  }
}
