import type { CloudShutdownRegistry } from '../../shutdown.ts';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import type { Hono } from 'hono';
import { resolveSessionSecret } from '../../auth/session.ts';
import type { Pool } from 'pg';
import { batchGenerateSchema, generateNodeSchema, renderVideosSchema } from './schema.ts';
import { digest } from '../../auth/amr.ts';
import { type CloudEnv } from '../../auth/session.ts';
import {
  confirmedQuoteGraph,
  confirmedQuoteScope,
  hasPricedModel,
  nodeNeedsMediaCatalog,
  planQuotedSteps,
  quoteBatchCounts,
  resolveDeferredQuoteVerification,
  stageOrders,
  type DeferredQuoteMedia,
  type DeferredQuoteVerification,
} from '../../pilot/quotes.ts';
import {
  collectReferencedAssetIds,
  loadProjectAssetDigests,
  parseConfirmedQuoteSnapshot,
  verifyConfirmedNodesParity,
} from '../../pilot/quote-snapshot.ts';
import type { CanvasEdge, CanvasNode } from '../../../../../../packages/opentv-shared/types.ts';
import { redis, runtime } from '../../runtime.ts';
import { advance, jobResponse, jobView, transport, type JobView, type Transport } from '../../workers/gen/queue.ts';
import type { MediaJob } from '../../workers/media/jobs.ts';
import { name, transaction } from '../projects/common.ts';
import { canvas, findNode } from './canvas.ts';
import { fail, resolveMedia } from './media.ts';
import { input, item, read, workspace, type Request } from './stories.ts';

const confirmation = { quoteId: name.optional() };
const single = generateNodeSchema.extend(confirmation).strict();
const batch = batchGenerateSchema.extend(confirmation).strict();

// Pilot confirmation already created the run and jobs. Attach video orders to
// those exact jobs, never spend a second time on an independent run.
async function generate(
  db: Pool,
  c: Request,
  bus: () => Transport,
  one: boolean,
  cloudMedia?: DeferredQuoteMedia,
) {
  const actor = c.get('actor');
  const ws = workspace(c);
  const options = one ? await input(c, single) : await input(c, batch);
  const { quoteId, target } = options;
  const cookie = resolveSessionSecret(c);
  let deferredTarget: {
    graph: { nodes: CanvasNode[]; edges?: CanvasEdge[]; aspectRatio?: string };
    pricedNodes: CanvasNode[];
    needsCatalog: boolean;
    needsPricing: boolean;
  } | null = null;
  const stage = (verified?: DeferredQuoteVerification) => transaction(db, async tx => {
    const story = await read(tx, c, true);
    const project = story.projectId;
    const selected = 'nodeId' in options ? [findNode(story, options.nodeId)] :
      (options.nodeIds?.map(id => findNode(story, id)) ?? story.nodes)
        .filter(n => options.onlyMissing === false || n.media.kind !== 'video');
    if (!quoteId || !cookie) return undefined;
    if (target !== 'video' || !selected.length) fail(422, 'video_nodes_required');
    const canvasId = selected[0].media.sourceCanvasId;
    const ids = new Set(selected.map(n => n.media.sourceCanvasNodeId).filter((id): id is string => !!id));
    if (!canvasId || ids.size !== selected.length ||
        selected.some(n => n.media.sourceCanvasId !== canvasId)) fail(422, 'link_canvas_nodes_first');
    // Use the same lock order as generation/start, independent of the join plan.
    const { rows: [snapshot] } = await tx.query(`SELECT graph::text, revision::text FROM tv_canvases
      WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3 FOR UPDATE`, [ws, project, canvasId]);
    if (!snapshot) return undefined;
    const { rows: [quote] } = await tx.query(`SELECT q.execution_id, q.input_fingerprint, q.batch_id, q.node_id, q.confirmed_snapshot
      FROM tv_quote_confirmations q
      JOIN tv_auth_sessions s USING(workspace_id,auth_user_id)
      JOIN tv_dag_runs r ON r.workspace_id=q.workspace_id AND r.project_id=q.project_id AND r.run_id=q.execution_id
      WHERE q.workspace_id=$1 AND q.project_id=$2 AND q.member_id=$3 AND q.quote_id=$4
        AND q.revoked_at IS NULL AND q.confirmed_at<=now() AND q.expires_at>now()
        AND s.session_sha256=$5 AND s.revoked_at IS NULL AND s.expires_at>now()
        AND r.canvas_id=$6 FOR UPDATE OF q`,
      [ws, project, actor.memberId, quoteId, digest(cookie), canvasId]);
    if (!quote) return undefined;
    const run = quote.execution_id;
    const scope = confirmedQuoteScope(quote);
    if (scope === undefined) fail(409, 'batch_mismatch');
    const { rows } = await tx.query<JobView>(jobView + ` AND j.run_id=$2 AND j.amr_workspace_member_id=$3 FOR UPDATE OF j`,
      [ws, run, actor.memberId]);
    const nodeIds = new Set(rows.map(j => j.nodeId));
    if ([...ids].some(id => !nodeIds.has(id))) fail(409, 'batch_mismatch');
    const prior = await tx.query(`SELECT job_id, node_id, modality FROM tv_video_orders
      WHERE workspace_id=$1 AND quote_id=$2 AND job_id=ANY($3)`, [ws, quoteId, rows.map(j => j.id)]);
    if (prior.rowCount) {
      if (rows.some(j => !prior.rows.some(o => o.job_id === j.id &&
          (!scope || scope.has(j.nodeId) || o.modality === 'editor')))) fail(409, 'batch_mismatch');
      return { run, jobs: rows };
    }
    const confirmed = confirmedQuoteGraph(project, canvasId, quote, snapshot, scope);
    if (!confirmed || nodeIds.size !== confirmed.allowed.size || [...nodeIds].some(id =>
        !confirmed.allowed.has(id) || (!ids.has(id) && !confirmed.editors.has(id)))) fail(409, 'batch_mismatch');
    // Check every node against the exact snapshot used by Pilot before staging any paid work.
    const counts = quoteBatchCounts(confirmed.graph, confirmed.allowed);
    for (const job of rows) {
      const remaining = counts.get(job.nodeId) ?? 1;
      if (remaining === 0) fail(409, 'batch_mismatch');
      counts.set(job.nodeId, remaining - 1);
    }
    if ([...counts.values()].some(count => count !== 0)) fail(409, 'batch_mismatch');
    if (rows.some(job => job.status !== 'queued')) fail(409, 'job_not_queued');

    const confirmedSnapshot = parseConfirmedQuoteSnapshot(quote.confirmed_snapshot);
    const targetNodes = confirmed.graph.nodes.filter((n: CanvasNode) => confirmed.allowed.has(n.id));
    const pricedTargetNodes = targetNodes.filter(hasPricedModel);
    const needsCatalog = Boolean(
      typeof cloudMedia?.catalog === 'function'
      && targetNodes.some(nodeNeedsMediaCatalog),
    );
    const needsPricing = Boolean(
      confirmedSnapshot
      && pricedTargetNodes.length > 0
      && (typeof cloudMedia?.estimate === 'function' || typeof cloudMedia?.estimateUnit === 'function'),
    );
    if (!verified && (needsCatalog || needsPricing)) {
      deferredTarget = { graph: confirmed.graph, pricedNodes: pricedTargetNodes, needsCatalog, needsPricing };
      return null;
    }

    const catalog = verified?.catalog ?? [];
    let steps = planQuotedSteps(confirmed.graph, confirmed.allowed, catalog);
    if (confirmedSnapshot) {
      const assetDigests = await loadProjectAssetDigests(
        tx,
        ws,
        project,
        collectReferencedAssetIds(confirmed.graph, steps),
      );
      const parity = verifyConfirmedNodesParity({
        snapshot: confirmedSnapshot,
        graph: confirmed.graph,
        steps,
        assetDigests,
        liveUnitCosts: verified?.unitCosts,
        liveSpecs: verified?.specs,
        allowEditorSkip: true,
      });
      if (!parity.ok) fail(409, 'quote_changed');
      steps = parity.boundSteps;
    }
    const inserted = await stageOrders(tx, actor, project, { canvasId, batchId: quote.batch_id },
      quoteId, run, steps, rows.map(job => ({ job_id: job.id, node_id: job.nodeId })));
    if (inserted !== rows.length) fail(409, 'batch_mismatch');
    await bus().save(ws, run, { steps, sessionHash: digest(cookie) });
    return { run };
  });

  // Fetch live catalog capabilities and unit prices outside DB row locks, then re-verify atomically.
  let result = await stage();
  if (result === null && deferredTarget) {
    const targetInfo = deferredTarget as {
      graph: { nodes: CanvasNode[]; edges?: CanvasEdge[]; aspectRatio?: string };
      pricedNodes: CanvasNode[];
      needsCatalog: boolean;
      needsPricing: boolean;
    };
    const verified = await resolveDeferredQuoteVerification(targetInfo.graph, targetInfo.pricedNodes, cloudMedia, actor, {
      needsCatalog: targetInfo.needsCatalog,
      needsPricing: targetInfo.needsPricing,
    });
    result = await stage(verified);
  }
  if (!result) return c.json({ error: 'quote_confirmation_required' }, 402);
  const jobs = result.jobs ?? await advance(db, bus(), ws, result.run);
  return c.json({ runId: result.run, jobs: jobs.map(jobResponse) }, 202);
}

export function jobs(
  app: Hono<CloudEnv>,
  db: Pool,
  gen?: Transport,
  media?: Queue<MediaJob>,
  cloudMedia?: DeferredQuoteMedia,
  registry?: CloudShutdownRegistry,
) {
  function bus() {
    if (!gen) {
      gen = transport(runtime(process).env);
      registry?.register('resources', () => gen?.close());
    }
    return gen;
  }
  function queue() {
    if (!media) {
      media = new Queue<MediaJob>('tv-worker-media', { connection: redis(runtime(process).env) });
      registry?.register('resources', () => media?.close());
    }
    return media;
  }
  app.post(item + '/generate-node', c => generate(db, c, bus, true, cloudMedia));
  app.post(item + '/generate-batch', c => generate(db, c, bus, false, cloudMedia));
  app.post(item + '/render-videos', async c => {
    const { nodeIds } = await input(c, renderVideosSchema.strict());
    const actor = c.get('actor');
    const { workspaceId, role, memberId } = actor;
    const jobId = randomUUID();
    const runId = randomUUID();
    const job = await transaction(db, async tx => {
      const story = await read(tx, c, true);
      const { projectId } = story;
      const selected = nodeIds?.map(id => findNode(story, id)) ?? story.nodes;
      const clips = selected.map(n => {
        if (n.media.kind !== 'video' || !n.media.assetPath || n.media.assetPath.startsWith('data:')) fail(422, 'video_assets_required');
        return n.media.assetPath;
      });
      if (!clips.length || clips.length > 60) fail(422, 'invalid_clip_count');
      let offset = 0;
      const subtitles = selected.flatMap(n => {
        const cues = (n.subtitles ?? []).map(({ startMs, endMs, text }) => {
          if (startMs < 0 || endMs <= startMs || text.length > 4096) fail(422, 'invalid_subtitles');
          const start = Math.round(offset + startMs);
          const end = Math.round(offset + endMs);
          if (end <= start) fail(422, 'invalid_subtitles');
          return { start, end, text };
        });
        offset += n.media.durationMs;
        return cues;
      });
      if (subtitles.length > 5000) fail(422, 'invalid_subtitles');
      await resolveMedia(tx, workspaceId, story, true);
      const target = await canvas(tx, workspaceId, projectId, story.sourceCanvasId);
      await tx.query(`INSERT INTO tv_dag_runs(workspace_id,project_id,canvas_id,run_id,revision)
        VALUES ($1,$2,$3,$4,$5)`, [workspaceId, projectId, target.id, runId, target.revision]);
      await tx.query(`INSERT INTO tv_jobs(workspace_id,job_id,run_id,node_id,amr_workspace_member_id,amr_workspace_role)
        VALUES ($1,$2,$3,$4,$5,$6)`, [workspaceId, jobId, runId, 'interactive/' + story.id, memberId, role]);
      return {
        workspaceId,
        projectId,
        jobId,
        clips,
        subtitles,
        kind: 'stitch' as const,
        ...(actor.appUserId || actor.memberId ? { actorAppUserId: actor.appUserId || actor.memberId } : {}),
        ...(actor.workspaceType ? { actorWorkspaceType: actor.workspaceType } : {}),
      };
    });
    try {
      await queue().add(job.kind, job, { jobId, removeOnComplete: { age: 86400 }, removeOnFail: 100 });
    } catch (error) {
      await db.query("UPDATE tv_jobs SET status='failed', error_code='MEDIA_STITCH_ENQUEUE_FAILED', error_message='Could not queue media stitching.' WHERE workspace_id=$1 AND job_id=$2 AND status='queued'",
        [workspaceId, jobId]);
      throw error;
    }
    return c.json({ jobId, runId }, 202);
  });
  app.get(item + '/render-videos/:job', async c => {
    const story = await read(db, c);
    const id = name.parse(c.req.param('job'));
    const { rows: [job] } = await db.query(`SELECT j.status FROM tv_jobs j JOIN tv_dag_runs r USING(workspace_id,run_id)
      WHERE j.workspace_id=$1 AND j.job_id=$2 AND r.project_id=$3 AND j.node_id=$4`,
      [workspace(c), id, story.projectId, 'interactive/' + story.id]);
    if (!job) return c.notFound();
    const task = await queue().getJob(id);
    if (!task) return c.json({ jobId: id, status: job.status });
    if (task.data.workspaceId !== workspace(c) || task.data.projectId !== story.projectId) return c.notFound();
    return c.json({ jobId: id, status: job.status, outputs: task.returnvalue?.outputs });
  });
}
