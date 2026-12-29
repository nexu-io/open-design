/**
 * @deprecated Legacy 12-tool chatty OpenTV MCP surface (`tv_*`).
 * SuperAgent sessions MUST NOT expose or call these 12 chatty `tv_*` tools;
 * SuperAgent routes exclusively through the unified 15-core `opendesign_*`
 * Kernel v2 surface over Contract ② (`/api/internal/opentv/*`).
 *
 * Retained solely for standalone OpenTV PAT compatibility; quote confirmation
 * helpers in `./quotes.ts` and DB helpers in `../db/index.ts` remain active.
 */
import type { Pool } from 'pg';
import { z } from 'zod';
import { readCanvas } from '../db/index.ts';
import { Denied, id, revision, type Subject } from './access.ts';
import { fenced, writeGraph } from './fence.ts';
import { edge, graphSchema, node, type Media } from './media.ts';
import { batch, fingerprint } from './quotes.ts';

const canvas = z.strictObject({ canvasId: id });
const write = canvas.extend({ requestId: id, expectedRevision: revision });
const run = batch.extend({ requestId: id, quoteId: id });
const reads = {
  tv_get_canvas: canvas,
  tv_get_node: canvas.extend({ nodeId: id }),
  tv_list_assets: z.strictObject({}),
  tv_list_models: z.strictObject({}),
};
const edits = {
  tv_batch_build_workflow: write.extend({ graph: graphSchema }),
  tv_add_node: write.extend({ node }),
  tv_update_node: write.extend({ nodeId: id, data: node.shape.data }),
  tv_delete_node: write.extend({ nodeId: id }),
  tv_connect_nodes: write.extend({ edge }),
};
const writes = {
  ...edits,
  tv_run_node: run.extend({ nodeId: id }),
  tv_run_workflow: run.omit({ nodeId: true }),
  tv_get_job: canvas.extend({
    jobId: id,
    cancel: z.boolean().default(false),
    expectedRevision: revision.optional(),
    requestId: id.optional(),
  }),
};

function edit(name: string, args: unknown, raw: unknown) {
  const graph = graphSchema.parse(raw);
  const find = (key: string) => {
    const selected = graph.nodes.find((n) => n.id === key);
    if (!selected) throw new Denied(404, 'NODE_NOT_FOUND');
    return selected;
  };
  switch (name) {
    case 'tv_batch_build_workflow': {
      const { graph: next } = writes.tv_batch_build_workflow.parse(args);
      const ids = new Set(next.nodes.map((n) => n.id));
      if (ids.size !== next.nodes.length || next.edges.some((e) => !ids.has(e.source) || !ids.has(e.target))) {
        throw new Denied(400, 'INVALID_GRAPH');
      }
      return next;
    }
    case 'tv_add_node': {
      const { node } = writes.tv_add_node.parse(args);
      if (graph.nodes.some((n) => n.id === node.id)) throw new Denied(409, 'DUPLICATE_NODE');
      graph.nodes.push(node);
      break;
    }
    case 'tv_update_node': {
      const { nodeId, data } = writes.tv_update_node.parse(args);
      const selected = find(nodeId);
      selected.data = { ...selected.data, ...data };
      break;
    }
    case 'tv_delete_node': {
      const { nodeId } = writes.tv_delete_node.parse(args);
      find(nodeId);
      graph.nodes = graph.nodes.filter((n) => n.id !== nodeId);
      graph.edges = graph.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
      break;
    }
    case 'tv_connect_nodes': {
      const { edge } = writes.tv_connect_nodes.parse(args);
      find(edge.source);
      find(edge.target);
      graph.edges.push(edge);
      break;
    }
    default:
      throw new Denied(403, 'TOOL_FORBIDDEN');
  }
  return graph;
}

export function kernel(db: Pool, media: Media, actor: Subject, checkGrant = () => {}) {
  const tools = actor.writable ? { ...reads, ...writes } : reads;
  const scope = [actor.workspaceId, actor.projectId];
  async function execute(name: string, raw: unknown) {
    if (!Object.hasOwn(tools, name)) throw new Denied(403, 'TOOL_FORBIDDEN');
    checkGrant();
    switch (name) {
      case 'tv_get_canvas':
      case 'tv_get_node': {
        const { canvasId } = reads[name].parse(raw);
        const result = await readCanvas(db, actor.workspaceId, actor.projectId, canvasId);
        if (!result) throw new Denied(404, 'CANVAS_NOT_FOUND');
        if (name === 'tv_get_canvas') return result;
        const { nodeId } = reads.tv_get_node.parse(raw);
        const selected = graphSchema.parse(result.graph).nodes.find((n) => n.id === nodeId);
        if (!selected) throw new Denied(404, 'NODE_NOT_FOUND');
        return selected;
      }
      case 'tv_list_assets':
        return (
          await db.query(
            `SELECT asset_id AS "assetId" FROM tv_project_assets
          WHERE workspace_id=$1 AND project_id=$2 ORDER BY asset_id`,
            scope,
          )
        ).rows;
      case 'tv_list_models':
        return media.models(actor);
      case 'tv_run_node':
      case 'tv_run_workflow': {
        // Only the human confirmation creates work. An agent may resume that
        // exact run, never dispatch another copy or self-confirm a quote.
        const input = writes[name].parse(raw);
        await fenced(db, actor, name, input, checkGrant, async (client, graphText) => {
          const { rowCount } = await client.query(
            `SELECT 1 FROM tv_dag_runs r
            JOIN tv_quote_confirmations q ON q.workspace_id=r.workspace_id AND q.project_id=r.project_id
              AND left(q.quote_id,64)=r.run_id WHERE r.workspace_id=$1 AND r.project_id=$2 AND r.canvas_id=$3
              AND q.quote_id=$4 AND q.member_id=$5 AND q.expires_at>clock_timestamp() AND r.revision=$6`,
            [...scope, input.canvasId, input.quoteId, actor.memberId, input.expectedRevision],
          );
          if (!rowCount || !input.quoteId.startsWith(fingerprint(actor.projectId, input, graphText))) {
            throw new Denied(409, 'QUOTE_CONFIRMATION_REQUIRED');
          }
        });
        return { executedRunId: input.quoteId.slice(0, 64) };
      }
      case 'tv_get_job': {
        const input = writes.tv_get_job.parse(raw);
        const params = [...scope, input.canvasId, input.jobId];
        if (!input.cancel) {
          const {
            rows: [job],
          } = await db.query(
            `SELECT j.status FROM tv_jobs j JOIN tv_dag_runs r
            USING (workspace_id,run_id) WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3 AND job_id=$4`,
            params,
          );
          if (!job) throw new Denied(404, 'JOB_NOT_FOUND');
          return job;
        }
        const cancel = write.extend({ jobId: id, cancel: z.literal(true) }).parse(input);
        await fenced(db, actor, name, cancel, checkGrant, async (client) => {
          const result = await client.query(
            `UPDATE tv_jobs j SET status='cancelled' FROM tv_dag_runs r
            WHERE j.workspace_id=r.workspace_id AND j.run_id=r.run_id AND r.workspace_id=$1 AND r.project_id=$2
              AND r.canvas_id=$3 AND j.job_id=$4 AND j.status='queued'`,
            params,
          );
          if (!result.rowCount) throw new Denied(409, 'JOB_NOT_QUEUED');
        });
        return { status: 'cancelled' };
      }
      default: {
        const args = edits[name as keyof typeof edits].parse(raw);
        return writeGraph(db, actor, name, args, checkGrant, (graph) => edit(name, args, graph));
      }
    }
  }
  return { tools, execute };
}
