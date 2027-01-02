import type { CloudShutdownRegistry } from '../../shutdown.ts';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import type { Context } from 'hono';
import type { Pool } from 'pg';
import { z } from 'zod';
import { dropsStoredTake } from '../../../../../../packages/opentv-shared/canvas-takes.ts';
import type { CloudEnv } from '../../auth/session.ts';
import { browserCanvas, browserNode, restoreFailureDetails } from '../../failure-response.ts';
import { readCanvas } from '../../db/index.ts';
import type { Media } from '../../pilot/media.ts';
import { redis } from '../../runtime.ts';
import { stitchProgressKey, type MediaJob } from '../../workers/media/jobs.ts';
import { transport, type Transport } from '../../workers/gen/queue.ts';
import { reconcileLegacyCanvasNodes, resolveAssetLookupCandidates, signed, stores } from '../assets/media.ts';
import { bindNodeAssetInputSchema, bindVerifiedWorkspaceAssetToNode } from './bind-asset.ts';
import { applyNodeMutationWithDownstreamStale, publishCanvasUpdated } from './canvas-mutations.ts';
import { body, checkTvProjectAccess, router, transaction, tvProjectReadableSql } from './common.ts';
import { handleCloudRunReview } from './run-review.ts';
import { buildResolvedStitchPlan } from './stitch-plan.ts';

const positions = z.record(z.string().min(1), z.strictObject({ x: z.number(), y: z.number() }));
const revision = z.string().regex(/^[1-9]\d{0,18}$/).refine(s => s.length < 19 || s <= '9223372036854775807');
const graph = z.record(z.string(), z.unknown());
export const canvasFields = 'canvas_id AS id, graph, node_positions AS "nodePositions", revision::text';

const STITCH_META_TTL_SECONDS = 86400;
const stitchMetaKey = (workspaceId: string, jobId: string) => `tv:stitch:meta:${workspaceId}:${jobId}`;

interface PersistedStitchMeta {
  exportOptions?: Record<string, unknown>;
  downloadName?: string;
}

export interface StitchQueueLike {
  add(name: string, data: MediaJob, opts?: Record<string, unknown>): Promise<unknown>;
  close?(): Promise<unknown>;
}

export interface CanvasRouteOptions {
  registry?: CloudShutdownRegistry;
  env?: NodeJS.ProcessEnv;
  stitchQueue?: StitchQueueLike;
  bus?: Transport;
  cloudMedia?: Pick<Media, 'catalog'>;
}

type CanvasNodeLike = {
  id: string;
  type?: string;
  position?: { x?: number; y?: number };
  data?: Record<string, unknown>;
  [k: string]: unknown;
};

type CanvasEdgeLike = {
  source?: string;
  target?: string;
  [k: string]: unknown;
};

const selectTakeBody = z.object({
  expectedRevision: z.string().min(1).max(64).optional(),
  selectionSeq: z.number().int().nonnegative().optional(),
});

const subtitleCueSchema = z.object({
  startSec: z.number().finite().min(0).optional(),
  endSec: z.number().finite().positive().optional(),
  start: z.number().finite().min(0).optional(),
  end: z.number().finite().positive().optional(),
  text: z.string().trim().min(1).max(2000),
  speaker: z.string().max(64).optional(),
  color: z.string().max(16).optional(),
  tag: z.string().max(64).optional(),
  style: z.enum(['default', 'guofeng', 'cinematic', 'bold']).optional(),
});

const stitchBodySchema = z.object({
  nodeId: z.string().min(1).max(128).optional(),
  clipPaths: z.array(z.string().min(1).max(512)).max(64).optional(),
  audioPaths: z.array(z.string().min(1).max(512)).max(32).optional(),
  subtitles: z.array(subtitleCueSchema).max(5000).optional(),
  subtitlesSrt: z.string().max(256_000).optional(),
  burnSubtitles: z.boolean().optional(),
  keepClipAudio: z.boolean().optional(),
  fps: z.number().finite().min(1).max(120).optional(),
  packaging: z.record(z.string(), z.unknown()).optional(),
  outputName: z.string().max(128).optional(),
  downloadName: z.string().max(128).optional(),
  timeline: z.object({
    clips: z.array(z.looseObject({
      track: z.string().optional(),
      assetPath: z.string().min(1).max(512).optional(),
      assetId: z.string().min(1).max(512).optional(),
      sourceNodeId: z.string().min(1).max(128).optional(),
      startSec: z.number().finite().optional(),
      durationSec: z.number().finite().optional(),
      trimStartSec: z.number().finite().optional(),
      trimEndSec: z.number().finite().optional(),
      speed: z.number().finite().optional(),
      volume: z.number().finite().optional(),
      transitionIn: z.string().optional(),
      transitionDurationSec: z.number().finite().optional(),
      keepAudio: z.boolean().optional(),
      filterPreset: z.string().optional(),
      fadeInSec: z.number().finite().optional(),
      fadeOutSec: z.number().finite().optional(),
      reverb: z.string().optional(),
      muted: z.boolean().optional(),
    })).max(128).optional(),
    subtitles: z.array(subtitleCueSchema).max(5000).optional(),
    burnSubtitles: z.boolean().optional(),
    keepClipAudio: z.boolean().optional(),
    fps: z.number().finite().min(1).max(120).optional(),
    defaultSubtitleStyle: z.string().optional(),
    packaging: z.record(z.string(), z.unknown()).optional(),
  }).optional(),
});

export async function selectCanvasNodeTake(
  c: Context<CloudEnv>,
  db: Pool,
  projectId: string,
  canvasId: string,
  nodeId: string,
  rawIndex: string,
) {
  const index = Number.parseInt(rawIndex, 10);
  if (!/^\d+$/.test(rawIndex) || !Number.isSafeInteger(index) || index < 0) {
    return c.json({ error: 'Invalid take index' }, 400);
  }
  const actor = c.get('actor');
  if (!actor.writable) return c.json({ error: 'read_only' }, 403);
  const input = await body(c, selectTakeBody).catch(() => ({} as z.infer<typeof selectTakeBody>));
  const workspaceId = actor.workspaceId;

  return transaction(db, async client => {
    const access = await checkTvProjectAccess(client, actor, projectId);
    if (access === 'hidden') return c.notFound();
    if (access !== 'writable') return c.json({ error: 'forbidden' }, 403);
    const { rows } = await client.query<{
      id: string;
      graph: Record<string, unknown> | null;
      nodePositions: Record<string, { x: number; y: number }> | null;
      revision: string;
    }>(
      `SELECT ${canvasFields}
       FROM tv_canvases
       WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3
       FOR UPDATE`,
      [workspaceId, projectId, canvasId],
    );
    if (!rows.length) return c.notFound();
    const current = rows[0];
    if (input.expectedRevision && input.expectedRevision !== current.revision) {
      return c.json({ error: 'canvas_revision_conflict', currentRevision: current.revision }, 409);
    }

    const baseGraph = current.graph && typeof current.graph === 'object' ? current.graph : {};
    const nodes = Array.isArray(baseGraph.nodes) ? (baseGraph.nodes as CanvasNodeLike[]) : [];
    const edges = Array.isArray(baseGraph.edges) ? (baseGraph.edges as CanvasEdgeLike[]) : [];
    const targetIdx = nodes.findIndex(n => n && typeof n === 'object' && n.id === nodeId);
    if (targetIdx < 0) {
      return c.json({ error: `Node not found: ${nodeId}` }, 404);
    }

    const existing = nodes[targetIdx];
    const existingData = existing.data && typeof existing.data === 'object' ? existing.data : {};
    const lastSeq = typeof existingData.takeSelectionSeq === 'number' ? existingData.takeSelectionSeq : 0;
    if (input.selectionSeq !== undefined && input.selectionSeq < lastSeq) {
      return c.json({ node: browserNode(existing), canvas: browserCanvas(current), ignored: true });
    }

    const takes = Array.isArray(existingData.takeHistory)
      ? (existingData.takeHistory as Array<Record<string, unknown>>)
      : [];
    const chosen = takes[index];
    if (!chosen || typeof chosen !== 'object') {
      return c.json({ error: `Invalid take index: ${index}` }, 400);
    }

    const dataPatch: Record<string, unknown> = {
      activeTakeIndex: index,
      ...(input.selectionSeq !== undefined ? { takeSelectionSeq: input.selectionSeq } : {}),
      ...(Array.isArray(chosen.outputAssets) ? { outputAssets: chosen.outputAssets } : {}),
      ...(chosen.textContent !== undefined ? { outputText: chosen.textContent } : {}),
      ...(chosen.costUsd !== undefined ? { lastCostUsd: chosen.costUsd } : {}),
      ...(chosen.durationMs !== undefined ? { lastDurationMs: chosen.durationMs } : {}),
    };
    if (existing.type !== 'image' && existing.type !== 'video') {
      if (typeof chosen.modelId === 'string' && chosen.modelId) {
        dataPatch.model = chosen.modelId;
        if (typeof chosen.providerId === 'string') dataPatch.providerId = chosen.providerId;
      }
      if (chosen.aspectRatio !== undefined) dataPatch.aspectRatio = chosen.aspectRatio;
      if (chosen.resolution !== undefined) dataPatch.resolution = chosen.resolution;
      if (chosen.durationSec !== undefined) dataPatch.durationSec = chosen.durationSec;
    }

    const nextNode: CanvasNodeLike = {
      ...existing,
      data: {
        ...existingData,
        ...dataPatch,
      },
    };
    const label = (typeof existingData.label === 'string' && existingData.label.trim()) || existing.type || nodeId;
    const staleReason = `上游节点「${label}」已切换至版本 v${index + 1}`;
    const nextNodes = applyNodeMutationWithDownstreamStale(nodes, edges, targetIdx, nextNode, staleReason);

    const nextGraph = { ...baseGraph, nodes: nextNodes };
    const updated = await client.query(
      `UPDATE tv_canvases SET graph = $4::jsonb
       WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3
       RETURNING ${canvasFields}`,
      [workspaceId, projectId, canvasId, nextGraph],
    );
    return c.json({ node: browserNode(nextNode), canvas: browserCanvas(updated.rows[0] ?? current) });
  });
}

export function canvases(db: Pool, opts: CanvasRouteOptions = {}) {
  const app = router();
  const list = '/:project/canvases';
  const item = '/:project/canvases/:canvas';
  let sharedBus: Transport | undefined = opts.bus;
  const getBus = (): Transport | null => {
    if (sharedBus) return sharedBus;
    const env = opts.env ?? process.env;
    if (!env.REDIS_URL) return null;
    try {
      sharedBus = transport(env);
      const opened = sharedBus;
      opts.registry?.register('resources', () => opened.close());
      return sharedBus;
    } catch {
      return null;
    }
  };
  let sharedStitchQueue: StitchQueueLike | undefined = opts.stitchQueue;
  const getStitchQueue = (): StitchQueueLike | null => {
    if (sharedStitchQueue) return sharedStitchQueue;
    const env = opts.env ?? process.env;
    if (!env.REDIS_URL) return null;
    try {
      const q = new Queue<MediaJob>('tv-worker-media', { connection: redis(env) });
      opts.registry?.register('resources', () => q.close());
      sharedStitchQueue = q;
      return q;
    } catch {
      return null;
    }
  };

  const checkProjectAccess = (
    workspaceId: string,
    projectId: string,
    workspaceType: 'personal' | 'team' | undefined,
    memberId: string,
  ) => checkTvProjectAccess(db, { workspaceId, workspaceType, memberId }, projectId);

  app.get(list, async c => {
    const actor = c.get('actor');
    const projectId = c.req.param('project');
    const { rows } = await db.query(
      `SELECT c.canvas_id AS id, c.graph, c.node_positions AS "nodePositions",
      c.revision::text FROM tv_projects p LEFT JOIN tv_canvases c USING (workspace_id, project_id)
      WHERE p.workspace_id = $1 AND p.project_id = $2
        AND ${tvProjectReadableSql('p.', '$3', '$4')}
      ORDER BY c.canvas_id`,
      [actor.workspaceId, projectId, actor.workspaceType ?? 'personal', actor.memberId],
    );
    if (!rows.length) return c.notFound();
    const present = rows.filter(row => row.id !== null);
    const repaired = await reconcileLegacyCanvasNodes(db, actor.workspaceId, projectId, present);
    return c.json({ canvases: repaired.map(browserCanvas) });
  });

  app.post(list, async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const projectId = c.req.param('project');
    const access = await checkProjectAccess(actor.workspaceId, projectId, actor.workspaceType, actor.memberId);
    if (access === 'hidden') return c.notFound();
    if (access !== 'writable') return c.json({ error: 'forbidden' }, 403);
    const input = await body(
      c,
      z.object({
        name: z.string().trim().min(1).max(120).optional(),
        graph: graph.optional(),
        nodePositions: positions.optional(),
      }),
    );
    const workspaceId = actor.workspaceId;
    const rawGraph = input.graph ?? {};
    const providedName =
      typeof rawGraph.name === 'string' && rawGraph.name.trim()
        ? rawGraph.name.trim()
        : input.name;
    let resolvedName = providedName;
    if (!resolvedName) {
      const existing = await db.query<{ graph: { name?: unknown } | null }>(
        `SELECT graph FROM tv_canvases WHERE workspace_id = $1 AND project_id = $2`,
        [workspaceId, projectId],
      );
      const usedNames = new Set(
        existing.rows
          .map(row => (typeof row.graph?.name === 'string' ? row.graph.name.trim().toLowerCase() : ''))
          .filter(Boolean),
      );
      let index = Math.max(1, existing.rows.length + 1);
      while (usedNames.has(`canvas ${index}`)) {
        index += 1;
      }
      resolvedName = `Canvas ${index}`;
    }
    const nextGraph = { ...rawGraph, name: resolvedName };
    const { rows } = await db.query(`INSERT INTO tv_canvases(workspace_id, project_id, canvas_id, graph, node_positions)
      SELECT workspace_id, project_id, $3, $4, $5 FROM tv_projects WHERE workspace_id = $1 AND project_id = $2
      RETURNING ${canvasFields}`, [workspaceId, projectId, randomUUID(),
      nextGraph, input.nodePositions ?? {}]);
    return rows.length ? c.json(browserCanvas(rows[0]), 201) : c.notFound();
  });

  app.get(item, async c => {
    const actor = c.get('actor');
    const projectId = c.req.param('project');
    const canvasId = c.req.param('canvas');
    const access = await checkProjectAccess(actor.workspaceId, projectId, actor.workspaceType, actor.memberId);
    if (access === 'hidden') return c.notFound();
    const canvas = await readCanvas(db, actor.workspaceId, projectId, canvasId);
    if (!canvas) return c.notFound();
    const [repaired] = await reconcileLegacyCanvasNodes(db, actor.workspaceId, projectId, [{ id: canvasId, ...canvas }]);
    return c.json(browserCanvas(repaired));
  });

  app.post(`${item}/run-review`, async c => {
    const actor = c.get('actor');
    const projectId = c.req.param('project');
    const access = await checkProjectAccess(actor.workspaceId, projectId, actor.workspaceType, actor.memberId);
    if (access === 'hidden') return c.notFound();
    return handleCloudRunReview(c, db, projectId, c.req.param('canvas'), opts.cloudMedia);
  });

  app.post(`${item}/duplicate`, async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const projectId = c.req.param('project');
    if (!projectId) return c.notFound();
    const access = await checkProjectAccess(actor.workspaceId, projectId, actor.workspaceType, actor.memberId);
    if (access === 'hidden') return c.notFound();
    if (access !== 'writable') return c.json({ error: 'forbidden' }, 403);
    const { rows } = await db.query(
      `INSERT INTO tv_canvases(workspace_id, project_id, canvas_id, graph, node_positions)
      SELECT workspace_id, project_id, $4, graph, node_positions FROM tv_canvases
      WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3 RETURNING ${canvasFields}`,
      [actor.workspaceId, projectId, c.req.param('canvas'), randomUUID()],
    );
    return rows.length ? c.json(browserCanvas(rows[0]), 201) : c.notFound();
  });

  app.put(item, async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const projectId = c.req.param('project');
    const access = await checkProjectAccess(actor.workspaceId, projectId, actor.workspaceType, actor.memberId);
    if (access === 'hidden') return c.notFound();
    if (access !== 'writable') return c.json({ error: 'forbidden' }, 403);
    const input = await body(c, z.object({ revision, graph, deletedNodeIds: z.array(z.string()).optional() }));
    const key = [actor.workspaceId, projectId, c.req.param('canvas')];
    return transaction(db, async client => {
      // Quote confirmation holds a shared lock until its jobs are visible. Check
      // removals after acquiring the canvas lock, in a fresh statement snapshot.
      const { rows: [current] } = await client.query(
        `SELECT graph, revision::text FROM tv_canvases
         WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3 FOR UPDATE`, key,
      );
      if (!current) return c.notFound();
      const conflict = () => c.json({ error: 'canvas_revision_conflict', currentRevision: current.revision }, 409);
      if (current.revision !== input.revision) return conflict();

      const nodes = Array.isArray(input.graph.nodes) ? input.graph.nodes : [];
      const incoming = new Map(nodes.map(node => [node?.id, node]));
      const deleted = new Set(input.deletedNodeIds);
      const removed: string[] = [];
      for (const node of Array.isArray(current.graph?.nodes) ? current.graph.nodes : []) {
        if (!node?.id) continue;
        const next = incoming.get(node.id);
        if (!next) removed.push(node.id);
        // Worker results may only disappear through an explicit deletion made
        // against this revision, never through an incomplete graph snapshot.
        if (!next && deleted.has(node.id)) continue;
        if (dropsStoredTake(node.data, next?.data)) return conflict();
      }
      if (removed.length) {
        const active = await client.query(
          `SELECT 1 FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id)
           WHERE j.workspace_id=$1 AND r.project_id=$2 AND r.canvas_id=$3 AND j.node_id=ANY($4::text[])
             AND j.status IN ('queued','submitting','running','cancelling') LIMIT 1`,
          [...key, removed],
        );
        if (active.rows.length) return conflict();
      }
      restoreFailureDetails(nodes, current.graph);
      const { rows } = await client.query(
        `UPDATE tv_canvases SET graph = $5::jsonb
         WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3 AND revision = $4::bigint
         RETURNING ${canvasFields}`,
        [...key, input.revision, input.graph],
      );
      return rows.length ? c.json(browserCanvas(rows[0])) : conflict();
    });
  });

  app.patch(`${item}/positions`, async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const projectId = c.req.param('project');
    if (!projectId) return c.notFound();
    const access = await checkProjectAccess(actor.workspaceId, projectId, actor.workspaceType, actor.memberId);
    if (access === 'hidden') return c.notFound();
    if (access !== 'writable') return c.json({ error: 'forbidden' }, 403);
    const input = await body(c, z.strictObject({ positions }));
    const { rows } = await db.query(
      `UPDATE tv_canvases SET node_positions = node_positions || $4::jsonb
      WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3 RETURNING revision::text`,
      [actor.workspaceId, projectId, c.req.param('canvas'), input.positions],
    );
    return rows.length ? c.json(rows[0]) : c.notFound();
  });

  app.post(item + '/nodes/:node/takes/:index', c => {
    const projectId = c.req.param('project');
    const canvasId = c.req.param('canvas');
    const nodeId = c.req.param('node');
    const rawIndex = c.req.param('index');
    if (!projectId || !canvasId || !nodeId || !rawIndex) return c.notFound();
    return selectCanvasNodeTake(c, db, projectId, canvasId, nodeId, rawIndex);
  });

  app.post(`${item}/stitch`, async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const projectId = c.req.param('project');
    const canvasId = c.req.param('canvas');
    if (!projectId || !canvasId) return c.notFound();
    const access = await checkProjectAccess(actor.workspaceId, projectId, actor.workspaceType, actor.memberId);
    if (access === 'hidden') return c.notFound();
    if (access !== 'writable') return c.json({ error: 'forbidden' }, 403);
    const input = await body(c, stitchBodySchema).catch(() => ({} as z.infer<typeof stitchBodySchema>));
    const canvas = await readCanvas(db, actor.workspaceId, projectId, canvasId);
    if (!canvas) return c.notFound();

    const baseGraph = canvas.graph && typeof canvas.graph === 'object' ? (canvas.graph as Record<string, unknown>) : {};
    const nodes = Array.isArray(baseGraph.nodes) ? (baseGraph.nodes as CanvasNodeLike[]) : [];
    const edges = Array.isArray(baseGraph.edges) ? (baseGraph.edges as CanvasEdgeLike[]) : [];
    const nodePositions = (canvas.nodePositions && typeof canvas.nodePositions === 'object'
      ? canvas.nodePositions
      : {}) as Record<string, { x?: number; y?: number }>;

    const plan = buildResolvedStitchPlan({
      nodes,
      edges,
      nodePositions,
      nodeId: input.nodeId,
      timeline: input.timeline as Record<string, unknown> | undefined,
      clipPaths: input.clipPaths,
      audioPaths: input.audioPaths,
      subtitles: input.subtitles,
      subtitlesSrt: input.subtitlesSrt,
      burnSubtitles: input.burnSubtitles,
      keepClipAudio: input.keepClipAudio,
      fps: input.fps,
      packaging: input.packaging,
    });

    if (!plan.clips.length) {
      return c.json({ error: 'No generated video clips available to stitch.' }, 400);
    }

    const lookupIds = [...new Set([...plan.clips, ...plan.audio].flatMap(resolveAssetLookupCandidates))];
    const assetRows = await db.query<{ asset_id: string }>(
      `SELECT asset_id FROM tv_project_assets
       WHERE workspace_id = $1 AND project_id = $2 AND asset_id = ANY($3::text[])`,
      [actor.workspaceId, projectId, lookupIds],
    );
    const existingSet = new Set(assetRows.rows.map(r => r.asset_id));
    const resolveCanonicalAssetId = (rawId: string): string | null => {
      for (const candidate of resolveAssetLookupCandidates(rawId)) {
        if (existingSet.has(candidate)) return candidate;
      }
      return null;
    };
    const missingClips = plan.clips.filter(id => !resolveCanonicalAssetId(id));
    if (missingClips.length) {
      return c.json({ error: 'Some referenced video assets are not stored in this cloud project.', missingAssets: missingClips }, 404);
    }
    const resolvedClips = plan.clips.map(id => resolveCanonicalAssetId(id)!);
    const resolvedClipConfigs = plan.clipConfigs.map(cfg => ({
      ...cfg,
      assetId: resolveCanonicalAssetId(cfg.assetId)!,
    }));
    const validAudioTracks = plan.audioTracks
      .map(track => {
        const canonical = resolveCanonicalAssetId(track.assetId);
        return canonical ? { ...track, assetId: canonical } : null;
      })
      .filter((track): track is NonNullable<typeof track> => track !== null);
    const validAudio = [...new Set(validAudioTracks.map(track => track.assetId))];

    const queue = getStitchQueue();
    if (!queue) {
      return c.json({ error: 'Cloud media stitch worker is not configured.' }, 503);
    }

    const runId = randomUUID();
    const jobId = randomUUID();
    const hasEditorTarget = Boolean(input.nodeId && nodes.some(n => n.id === input.nodeId));
    const targetNodeId = input.nodeId || '__stitch__';
    const startedAt = await transaction(db, async tx => {
      const runRes = await tx.query<{ createdAt?: Date | string }>(
        `INSERT INTO tv_dag_runs(workspace_id, project_id, canvas_id, run_id, revision)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING created_at AS "createdAt"`,
        [actor.workspaceId, projectId, canvasId, runId, canvas.revision],
      );
      await tx.query(
        `INSERT INTO tv_jobs(workspace_id, job_id, run_id, node_id, amr_workspace_member_id, amr_workspace_role)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [actor.workspaceId, jobId, runId, targetNodeId, actor.memberId, actor.role],
      );
      const rawCreatedAt = runRes.rows[0]?.createdAt;
      return rawCreatedAt instanceof Date
        ? rawCreatedAt.toISOString()
        : typeof rawCreatedAt === 'string' && rawCreatedAt.trim()
          ? rawCreatedAt
          : new Date().toISOString();
    });

    const payload: MediaJob = {
      kind: 'stitch',
      workspaceId: actor.workspaceId,
      projectId,
      jobId,
      canvasId,
      ...(actor.appUserId || actor.memberId ? { actorAppUserId: actor.appUserId || actor.memberId } : {}),
      ...(actor.workspaceType ? { actorWorkspaceType: actor.workspaceType } : {}),
      ...(hasEditorTarget ? { nodeId: input.nodeId, runId, orderSeq: '1', writeToCanvas: true } : { standaloneExport: true }),
      clips: resolvedClips,
      clipConfigs: resolvedClipConfigs,
      audio: validAudio,
      audioTracks: validAudioTracks,
      subtitles: plan.subtitles,
      ...(Object.keys(plan.packaging).length > 0 ? { packaging: plan.packaging } : {}),
    };
    try {
      await queue.add('stitch', payload, {
        jobId,
        removeOnComplete: { age: 86400 },
        removeOnFail: 100,
      });
    } catch (error) {
      await db.query(
        `UPDATE tv_jobs SET status = 'failed', error_code='MEDIA_STITCH_ENQUEUE_FAILED', error_message='Could not queue media stitching.' WHERE workspace_id = $1 AND job_id = $2 AND status = 'queued'`,
        [actor.workspaceId, jobId],
      );
      throw error;
    }

    const downloadName = input.downloadName || input.outputName;
    const redisClient = getBus()?.client as {
      set?: (key: string, value: string, exFlag?: string, ttlSec?: number) => Promise<unknown>;
    } | undefined;
    if (redisClient?.set) {
      const meta: PersistedStitchMeta = {
        exportOptions: input as Record<string, unknown>,
        ...(downloadName ? { downloadName } : {}),
      };
      await redisClient.set(stitchMetaKey(actor.workspaceId, jobId), JSON.stringify(meta), 'EX', STITCH_META_TTL_SECONDS).catch(() => {});
    }

    return c.json(
      {
        jobId,
        status: 'queued',
        nodeId: input.nodeId,
        startedAt,
        downloadName,
      },
      202,
    );
  });

  app.get(`${item}/stitch/:job`, async c => {
    const actor = c.get('actor');
    const projectId = c.req.param('project');
    const canvasId = c.req.param('canvas');
    const jobId = c.req.param('job');
    if (!projectId || !canvasId || !jobId) return c.notFound();
    const access = await checkProjectAccess(actor.workspaceId, projectId, actor.workspaceType, actor.memberId);
    if (access === 'hidden') return c.notFound();

    const { rows } = await db.query<{
      status: string;
      nodeId: string;
      createdAt?: Date | string | null;
    }>(
      `SELECT j.status, j.node_id AS "nodeId", r.created_at AS "createdAt"
       FROM tv_jobs j
       JOIN tv_dag_runs r USING (workspace_id, run_id)
       WHERE j.workspace_id = $1 AND r.project_id = $2 AND r.canvas_id = $3 AND j.job_id = $4`,
      [actor.workspaceId, projectId, canvasId, jobId],
    );
    if (!rows.length) return c.notFound();
    const row = rows[0];
    const nowIso = new Date().toISOString();
    const startedAt = row.createdAt instanceof Date
      ? row.createdAt.toISOString()
      : typeof row.createdAt === 'string' && row.createdAt.trim()
        ? row.createdAt
        : nowIso;
    const nodeId = row.nodeId === '__stitch__' ? undefined : row.nodeId;
    let persistedMeta: PersistedStitchMeta | undefined;
    try {
      const rawMeta = await getBus()?.client?.get(stitchMetaKey(actor.workspaceId, jobId));
      if (typeof rawMeta === 'string' && rawMeta.trim()) {
        const parsed = JSON.parse(rawMeta) as PersistedStitchMeta;
        if (parsed && typeof parsed === 'object') {
          persistedMeta = parsed;
        }
      }
    } catch {
      // fail-open: fall back to nodeId-derived options when Redis metadata is unavailable
    }
    const resolvedExportOptions = persistedMeta?.exportOptions ?? (nodeId ? { nodeId } : undefined);
    const resolvedDownloadName = typeof persistedMeta?.downloadName === 'string' && persistedMeta.downloadName.trim()
      ? persistedMeta.downloadName.trim()
      : undefined;

    if (row.status === 'succeeded') {
      const assetRes = await db.query<{ asset_id: string; blob_sha256: string | null; remote_cdn_url: string | null; size_bytes: string | null }>(
        `SELECT a.asset_id, a.blob_sha256, a.remote_cdn_url, b.size_bytes::text
         FROM tv_project_assets a
         LEFT JOIN tv_workspace_blobs b ON b.workspace_id = a.workspace_id AND b.sha256 = a.blob_sha256
         WHERE a.workspace_id = $1 AND a.project_id = $2 AND a.asset_id IN ($3, $4)
         LIMIT 1`,
        [actor.workspaceId, projectId, jobId, `${jobId}.mp4`],
      );
      const stored = assetRes.rows[0];
      const store = stores.get(db);
      const signedEntry = stored && store
        ? await signed(store, actor.workspaceId, {
            blob_sha256: stored.blob_sha256,
            remote_cdn_url: stored.remote_cdn_url,
            size_bytes: stored.size_bytes ?? undefined,
          }).catch(() => undefined)
        : undefined;
      const asset = {
        id: jobId,
        projectId,
        relativePath: `${jobId}.mp4`,
        name: `${jobId}.mp4`,
        kind: 'video' as const,
        category: 'final' as const,
        mimeType: 'video/mp4',
        sizeBytes: stored?.size_bytes ? Number(stored.size_bytes) : undefined,
        source: 'generated' as const,
        createdAt: nowIso,
        ...(signedEntry?.url ? { url: signedEntry.url } : {}),
      };
      return c.json({
        job: {
          id: jobId,
          projectId,
          canvasId,
          nodeId,
          kind: 'stitch',
          status: 'completed',
          progress: 100,
          cancellable: false,
          startedAt,
          finishedAt: nowIso,
        },
        asset,
        result: {
          asset,
          ...(resolvedDownloadName ? { downloadName: resolvedDownloadName } : {}),
          ...(resolvedExportOptions ? { exportOptions: resolvedExportOptions } : {}),
        },
      });
    }

    if (row.status === 'failed' || row.status === 'cancelled') {
      return c.json({
        job: {
          id: jobId,
          projectId,
          canvasId,
          nodeId,
          kind: 'stitch',
          status: row.status === 'cancelled' ? 'cancelled' : 'error',
          progress: 0,
          cancellable: false,
          startedAt,
          finishedAt: nowIso,
          ...(row.status === 'cancelled' ? { error: 'Export cancelled' } : { errorCode: 'MEDIA_STITCH_FAILED' }),
        },
        ...(resolvedExportOptions || resolvedDownloadName
          ? {
              result: {
                ...(resolvedDownloadName ? { downloadName: resolvedDownloadName } : {}),
                ...(resolvedExportOptions ? { exportOptions: resolvedExportOptions } : {}),
              },
            }
          : {}),
      });
    }

    const isRunning = row.status === 'running' || row.status === 'cancelling';
    let progress = isRunning ? 12 : 10;
    let stage: string | undefined;
    if (isRunning) {
      try {
        const rawProgress = await getBus()?.client?.get(stitchProgressKey(actor.workspaceId, jobId));
        if (typeof rawProgress === 'string' && rawProgress.trim()) {
          const parsed = JSON.parse(rawProgress) as { progress?: unknown; stage?: unknown };
          if (typeof parsed.progress === 'number' && Number.isFinite(parsed.progress)) {
            progress = Math.max(1, Math.min(99, Math.round(parsed.progress)));
          }
          if (typeof parsed.stage === 'string' && parsed.stage.trim()) {
            stage = parsed.stage.trim();
          }
        }
      } catch {
        // fail-open: fall back to initial running progress when Redis progress snapshot is unavailable.
      }
    }
    return c.json({
      job: {
        id: jobId,
        projectId,
        canvasId,
        nodeId,
        kind: 'stitch',
        status: isRunning ? 'running' : 'queued',
        progress,
        ...(stage ? { message: stage } : {}),
        cancellable: row.status !== 'cancelling',
        startedAt,
      },
    });
  });

  app.post(item + '/nodes/:node/bind-asset', async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const input = await body(c, bindNodeAssetInputSchema);
    const workspaceId = actor.workspaceId;
    const projectId = c.req.param('project') ?? '';
    const canvasId = c.req.param('canvas') ?? '';
    const nodeId = c.req.param('node') ?? '';
    if (!projectId || !canvasId || !nodeId) return c.notFound();
    const access = await checkProjectAccess(workspaceId, projectId, actor.workspaceType, actor.memberId);
    if (access === 'hidden') return c.notFound();
    if (access !== 'writable') return c.json({ error: 'forbidden' }, 403);
    if (input.sourceProjectId && input.sourceProjectId !== projectId) {
      const sourceAccess = await checkProjectAccess(workspaceId, input.sourceProjectId, actor.workspaceType, actor.memberId);
      if (sourceAccess === 'hidden') return c.json({ error: 'WORKSPACE_ASSET_NOT_FOUND', code: 'WORKSPACE_ASSET_NOT_FOUND' }, 404);
    }
    const outcome = await bindVerifiedWorkspaceAssetToNode(
      db,
      { workspaceId, projectId, canvasId, nodeId },
      input,
    );
    if (!outcome.ok) {
      return c.json(
        { error: outcome.error, code: outcome.error, ...(outcome.details ?? {}) },
        outcome.status,
      );
    }
    await publishCanvasUpdated(getBus(), {
      workspaceId,
      projectId,
      canvasId: outcome.body.canvasId,
      revision: outcome.body.revision,
      nodeId,
    });
    return c.json({ ...outcome.body, node: browserNode(outcome.node), canvas: browserCanvas(outcome.canvas) }, 200);
  });

  app.delete(item, async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const projectId = c.req.param('project');
    const access = await checkProjectAccess(actor.workspaceId, projectId, actor.workspaceType, actor.memberId);
    if (access === 'hidden') return c.notFound();
    if (access !== 'writable') return c.json({ error: 'forbidden' }, 403);
    const key = [actor.workspaceId, projectId, c.req.param('canvas')];
    return transaction(db, async client => {
      await client.query(
        `DELETE FROM tv_video_orders
         WHERE workspace_id = $1 AND job_id IN (
           SELECT j.job_id FROM tv_jobs j
           JOIN tv_dag_runs r USING (workspace_id, run_id)
           WHERE r.workspace_id = $1 AND r.project_id = $2 AND r.canvas_id = $3
         )`,
        key,
      );
      await client.query(
        `DELETE FROM tv_jobs
         WHERE workspace_id = $1 AND run_id IN (
           SELECT run_id FROM tv_dag_runs
           WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3
         )`,
        key,
      );
      await client.query(
        `DELETE FROM tv_dag_runs WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3`,
        key,
      );
      const { rowCount } = await client.query(
        `DELETE FROM tv_canvases WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3`,
        key,
      );
      return rowCount ? c.body(null, 204) : c.notFound();
    });
  });
  return app;
}
