import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { TV_PROJECT_ASPECT_RATIOS } from '../../../../../../packages/opentv-contracts/canvas-nodes.ts';
import { BUILTIN_WORKFLOW_TEMPLATES } from '../../../../../../packages/opentv-shared/builtin-workflow-templates.ts';
import {
  WORKFLOW_TEMPLATE_CATEGORIES,
  type AspectRatio,
  type CanvasEdge,
  type CanvasNode,
  type WorkflowTemplate,
  type WorkflowTemplateCategory,
} from '../../../../../../packages/opentv-shared/types.ts';
import { body, checkTvProjectAccess, router, transaction, tvProjectReadableSql } from '../projects/common.ts';

export const MAX_CUSTOM_TEMPLATES_PER_WORKSPACE = 200;
export const MAX_CUSTOM_TEMPLATE_NODES = 500;
export const MAX_CUSTOM_TEMPLATE_EDGES = 2000;
export const MAX_CUSTOM_TEMPLATE_BYTES = 2 * 1024 * 1024;
export const DEFAULT_CUSTOM_TEMPLATE_LIST_LIMIT = 50;
export const MAX_CUSTOM_TEMPLATE_LIST_LIMIT = 100;
const MAX_PREVIEW_NODES = 16;

const TEMPLATE_ID_RE = /^[\w-]{1,128}$/;
const BUILTIN_TEMPLATE_IDS = new Set(BUILTIN_WORKFLOW_TEMPLATES.map((t) => t.id));

const templateIdSchema = z.string().trim().regex(TEMPLATE_ID_RE);
const projectIdSchema = z.string().trim().regex(/^[\w-]{1,128}$/);
const aspectRatioSchema = z.enum(TV_PROJECT_ASPECT_RATIOS);
const categorySchema = z.enum(WORKFLOW_TEMPLATE_CATEGORIES);

const canvasNodeSchema = z.looseObject({
  id: z.string().trim().min(1).max(128),
  type: z.string().trim().min(1).max(64),
  position: z
    .object({
      x: z.number().finite(),
      y: z.number().finite(),
    })
    .optional(),
  data: z.record(z.string(), z.unknown()).default({}),
});

const canvasEdgeSchema = z.looseObject({
  id: z.string().trim().min(1).max(128).optional(),
  source: z.string().trim().min(1).max(128),
  target: z.string().trim().min(1).max(128),
});

const createTemplateSchema = z.object({
  id: templateIdSchema.optional(),
  sourceProjectId: projectIdSchema.optional(),
  name: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .refine((v) => !v.includes('\0')),
  description: z
    .string()
    .trim()
    .max(1000)
    .refine((v) => !v.includes('\0'))
    .optional(),
  category: categorySchema.optional(),
  aspectRatio: aspectRatioSchema.optional(),
  tags: z
    .array(
      z
        .string()
        .trim()
        .min(1)
        .max(48)
        .refine((v) => !v.includes('\0')),
    )
    .max(20)
    .optional(),
  nodes: z.array(canvasNodeSchema).max(MAX_CUSTOM_TEMPLATE_NODES).default([]),
  edges: z.array(canvasEdgeSchema).max(MAX_CUSTOM_TEMPLATE_EDGES).default([]),
});

interface CustomTemplateSummaryRow {
  template_id: string;
  name: string;
  description: string;
  category: string;
  aspect_ratio: string;
  tags: unknown;
  node_count: number | string;
  preview_nodes: unknown;
  source_project_id?: string | null;
  created_by: string;
  created_at: Date | string;
  updated_at?: Date | string | null;
}

interface CustomTemplateFullRow extends CustomTemplateSummaryRow {
  nodes: unknown;
  edges: unknown;
}

export interface WorkspaceCustomTemplate extends WorkflowTemplate {
  sourceProjectId?: string;
}

function stripEphemeralAssetUrls(list: unknown, originProjectId?: string): unknown {
  if (!Array.isArray(list)) return list;
  return list.map((item) => {
    if (!item || typeof item !== 'object') return item;
    const rec = { ...(item as Record<string, unknown>) };
    // Never persist short-lived signed S3 URLs or local filesystem paths inside saved templates.
    delete rec.url;
    delete rec.filePath;
    delete rec.localPath;
    if (originProjectId && typeof rec.sourceProjectId !== 'string') {
      rec.sourceProjectId = originProjectId;
    }
    return rec;
  });
}

/**
 * Builds a bounded lightweight preview node list (up to 16 nodes, metadata only) so catalog list
 * endpoints never transfer multi-megabyte JSONB graphs while preserving template card previews.
 */
export function buildCustomTemplatePreviewNodes(nodes: readonly CanvasNode[]): CanvasNode[] {
  return nodes.slice(0, MAX_PREVIEW_NODES).map((node) => {
    const rawData = (node.data ?? {}) as Record<string, unknown>;
    const summaryData: Record<string, unknown> = {
      nodeType: node.type,
      status: 'idle',
    };
    if (typeof rawData.label === 'string' && rawData.label.trim()) {
      summaryData.label = rawData.label.trim().slice(0, 120);
    }
    if (typeof rawData.model === 'string' && rawData.model.trim()) {
      summaryData.model = rawData.model.trim().slice(0, 128);
    }
    return {
      id: node.id,
      type: node.type,
      position: { x: 0, y: 0 },
      data: summaryData as unknown as CanvasNode['data'],
    };
  });
}

/**
 * Normalizes canvas nodes before storing them as a reusable workspace workflow template,
 * stripping ephemeral signed URLs across media assets, takeHistory, stage3d, and editorTimeline.
 */
export function sanitizeCustomTemplateNodes(
  nodes: readonly CanvasNode[],
  originProjectId?: string,
): CanvasNode[] {
  return nodes.map((node) => {
    const cloned = structuredClone(node);
    const data = { ...(cloned.data ?? {}) } as Record<string, unknown>;
    data.status = 'idle';
    data.stale = false;
    delete data.staleReason;
    delete data.staleSince;
    delete data.lastJobId;
    delete data.errorMessage;
    delete data.uploadState;
    if (Array.isArray(data.inputAssets)) {
      data.inputAssets = stripEphemeralAssetUrls(data.inputAssets, originProjectId);
    }
    if (Array.isArray(data.outputAssets)) {
      data.outputAssets = stripEphemeralAssetUrls(data.outputAssets, originProjectId);
    }
    if (Array.isArray(data.takeHistory)) {
      data.takeHistory = data.takeHistory.map((take) => {
        if (!take || typeof take !== 'object') return take;
        const t = { ...(take as Record<string, unknown>) };
        if (Array.isArray(t.outputAssets)) {
          t.outputAssets = stripEphemeralAssetUrls(t.outputAssets, originProjectId);
        }
        return t;
      });
    }
    if (data.stage3d && typeof data.stage3d === 'object') {
      const stage3d = { ...(data.stage3d as Record<string, unknown>) };
      delete stage3d.modelUrl;
      delete stage3d.previewUrl;
      if (Array.isArray(stage3d.cameras)) {
        stage3d.cameras = stage3d.cameras.map((cam) => {
          if (!cam || typeof cam !== 'object') return cam;
          const nextCam = { ...(cam as Record<string, unknown>) };
          delete nextCam.lastCaptureUrl;
          return nextCam;
        });
      }
      data.stage3d = stage3d;
    }
    if (data.editorTimeline && typeof data.editorTimeline === 'object') {
      const timeline = { ...(data.editorTimeline as Record<string, unknown>) };
      if (Array.isArray(timeline.clips)) {
        timeline.clips = timeline.clips.map((clip) => {
          if (!clip || typeof clip !== 'object') return clip;
          const nextClip = { ...(clip as Record<string, unknown>) };
          delete nextClip.thumbnailUrl;
          delete nextClip.url;
          if (originProjectId && typeof nextClip.sourceProjectId !== 'string') {
            nextClip.sourceProjectId = originProjectId;
          }
          return nextClip;
        });
      }
      data.editorTimeline = timeline;
    }
    return {
      ...cloned,
      position: cloned.position ?? { x: 0, y: 0 },
      data: data as unknown as CanvasNode['data'],
    };
  });
}

function collectAssetRefsByProject(
  nodes: readonly CanvasNode[],
  defaultSourceProjectId?: string,
): Map<string, Set<string>> {
  const byProject = new Map<string, Set<string>>();
  const record = (projectId: unknown, rawAssetId: unknown) => {
    const pid = typeof projectId === 'string' && projectId.trim() ? projectId.trim() : defaultSourceProjectId;
    if (!pid || !/^[\w-]{1,128}$/.test(pid)) return;
    if (typeof rawAssetId !== 'string') return;
    const cleaned = rawAssetId.trim();
    if (!cleaned || cleaned.length > 256 || cleaned.includes('\0') || cleaned.includes('..')) return;
    let set = byProject.get(pid);
    if (!set) {
      set = new Set();
      byProject.set(pid, set);
    }
    set.add(cleaned);
    // Cloud generated assets may be keyed by bare UUID in tv_project_assets alongside `<uuid>.<ext>` relativePath.
    const bare = cleaned.replace(/^assets\//, '').replace(/\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|m4a|aac|ogg|glb)$/i, '');
    if (bare && bare !== cleaned && /^[\w-]{4,128}$/.test(bare)) {
      set.add(bare);
    }
  };
  const scanAssets = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      record(rec.sourceProjectId, rec.relativePath);
      record(rec.sourceProjectId, rec.id);
    }
  };

  for (const node of nodes) {
    const data = (node.data ?? {}) as Record<string, unknown>;
    scanAssets(data.inputAssets);
    scanAssets(data.outputAssets);
    if (Array.isArray(data.takeHistory)) {
      for (const take of data.takeHistory) {
        if (take && typeof take === 'object') {
          scanAssets((take as Record<string, unknown>).outputAssets);
        }
      }
    }
    if (data.stage3d && typeof data.stage3d === 'object') {
      const stage3d = data.stage3d as Record<string, unknown>;
      record(undefined, stage3d.glbRelativePath);
      if (Array.isArray(stage3d.cameras)) {
        for (const cam of stage3d.cameras) {
          if (cam && typeof cam === 'object') {
            record(undefined, (cam as Record<string, unknown>).lastCapturePath);
          }
        }
      }
    }
    if (data.editorTimeline && typeof data.editorTimeline === 'object') {
      const clips = (data.editorTimeline as Record<string, unknown>).clips;
      if (Array.isArray(clips)) {
        for (const clip of clips) {
          if (clip && typeof clip === 'object') {
            const rec = clip as Record<string, unknown>;
            record(rec.sourceProjectId, rec.assetPath);
          }
        }
      }
    }
  }
  return byProject;
}

/**
 * Copies workspace-owned `tv_project_assets` rows referenced by a custom template into the target
 * project so `/assets/sign` resolves media cleanly under the new project even if the origin project
 * is later deleted. Strict `workspace_id = $1` scoping prevents cross-workspace asset access.
 */
export async function copyCustomTemplateProjectAssets(
  client: PoolClient,
  workspaceId: string,
  targetProjectId: string,
  template: WorkspaceCustomTemplate,
  nodes: readonly CanvasNode[],
): Promise<Array<{ assetId: string; kind: string }>> {
  const bySourceProject = collectAssetRefsByProject(nodes, template.sourceProjectId);
  const copied: Array<{ assetId: string; kind: string }> = [];
  for (const [sourceProjectId, assetSet] of bySourceProject) {
    if (sourceProjectId === targetProjectId || assetSet.size === 0) continue;
    const assetIds = [...assetSet];
    const { rows } = await client.query<{ asset_id: string }>(
      `INSERT INTO tv_project_assets (workspace_id, project_id, asset_id, blob_sha256, remote_cdn_url, filename, mime_type)
       SELECT workspace_id, $2, asset_id, blob_sha256, remote_cdn_url, filename, mime_type
       FROM tv_project_assets
       WHERE workspace_id = $1 AND project_id = $3 AND asset_id = ANY($4::text[])
       ON CONFLICT (workspace_id, project_id, asset_id) DO NOTHING
       RETURNING asset_id`,
      [workspaceId, targetProjectId, sourceProjectId, assetIds],
    );
    for (const row of rows) {
      copied.push({ assetId: row.asset_id, kind: 'media' });
    }
  }
  return copied;
}

function assetMatchesCopiedSet(rec: Record<string, unknown>, copiedAssetIds: ReadonlySet<string>): boolean {
  for (const field of ['relativePath', 'id', 'assetPath'] as const) {
    const raw = rec[field];
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (copiedAssetIds.has(trimmed)) return true;
    const bare = trimmed.replace(/^assets\//, '').replace(/\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|m4a|aac|ogg|glb)$/i, '');
    if (bare && copiedAssetIds.has(bare)) return true;
  }
  return false;
}

function clearSourceProjectIdsOnList(list: unknown, copiedAssetIds: ReadonlySet<string>): unknown {
  if (!Array.isArray(list)) return list;
  return list.map((item) => {
    if (!item || typeof item !== 'object') return item;
    const rec = { ...(item as Record<string, unknown>) };
    if (assetMatchesCopiedSet(rec, copiedAssetIds)) {
      delete rec.sourceProjectId;
    }
    return rec;
  });
}

/**
 * Clones a saved custom workflow template graph with fresh node/edge IDs so instantiating
 * the same template multiple times produces independent canvases with valid cloud node IDs
 * and asset references owned by the destination project.
 */
export function cloneCustomTemplateGraph(
  template: Pick<WorkflowTemplate, 'nodes' | 'edges'>,
  options: { copiedAssetIds?: ReadonlySet<string> } = {},
): {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
} {
  const idMap = new Map<string, string>();
  const copiedSet = options.copiedAssetIds;
  const nodes: CanvasNode[] = (template.nodes ?? []).map((node) => {
    const nextId = `node-${randomUUID().slice(0, 8)}`;
    idMap.set(node.id, nextId);
    const cloned = structuredClone(node);
    const data = { ...(cloned.data ?? {}) } as Record<string, unknown>;
    data.status = 'idle';
    delete data.lastJobId;
    delete data.errorMessage;
    delete data.uploadState;
    if (copiedSet && copiedSet.size > 0) {
      if (Array.isArray(data.inputAssets)) {
        data.inputAssets = clearSourceProjectIdsOnList(data.inputAssets, copiedSet);
      }
      if (Array.isArray(data.outputAssets)) {
        data.outputAssets = clearSourceProjectIdsOnList(data.outputAssets, copiedSet);
      }
      if (Array.isArray(data.takeHistory)) {
        data.takeHistory = data.takeHistory.map((take) => {
          if (!take || typeof take !== 'object') return take;
          const t = { ...(take as Record<string, unknown>) };
          if (Array.isArray(t.outputAssets)) {
            t.outputAssets = clearSourceProjectIdsOnList(t.outputAssets, copiedSet);
          }
          return t;
        });
      }
      if (data.editorTimeline && typeof data.editorTimeline === 'object') {
        const timeline = { ...(data.editorTimeline as Record<string, unknown>) };
        if (Array.isArray(timeline.clips)) {
          timeline.clips = clearSourceProjectIdsOnList(timeline.clips, copiedSet);
        }
        data.editorTimeline = timeline;
      }
    }
    return {
      ...cloned,
      id: nextId,
      position: cloned.position ?? { x: 0, y: 0 },
      data: data as unknown as CanvasNode['data'],
    };
  });

  const edges: CanvasEdge[] = (template.edges ?? [])
    .filter((edge) => idMap.has(edge.source) && idMap.has(edge.target))
    .map((edge) => ({
      ...structuredClone(edge),
      id: `edge-${randomUUID().slice(0, 8)}`,
      source: idMap.get(edge.source)!,
      target: idMap.get(edge.target)!,
      animated: false,
    }));

  return { nodes, edges };
}

function rowToWorkflowTemplate(
  row: CustomTemplateSummaryRow | CustomTemplateFullRow,
  includeFullGraph: boolean,
): WorkspaceCustomTemplate {
  const fullNodes = includeFullGraph && 'nodes' in row && Array.isArray(row.nodes)
    ? (row.nodes as CanvasNode[])
    : undefined;
  const previewNodes = Array.isArray(row.preview_nodes) ? (row.preview_nodes as CanvasNode[]) : [];
  const nodes = fullNodes ?? previewNodes;
  const edges = includeFullGraph && 'edges' in row && Array.isArray(row.edges)
    ? (row.edges as CanvasEdge[])
    : [];
  const tags = Array.isArray(row.tags)
    ? row.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0)
    : [];
  const category: WorkflowTemplateCategory = (WORKFLOW_TEMPLATE_CATEGORIES as readonly string[]).includes(row.category)
    ? (row.category as WorkflowTemplateCategory)
    : 'custom';
  const aspectRatio: AspectRatio = (TV_PROJECT_ASPECT_RATIOS as readonly string[]).includes(row.aspect_ratio)
    ? (row.aspect_ratio as AspectRatio)
    : '9:16';
  const createdAt =
    row.created_at instanceof Date
      ? row.created_at.toISOString()
      : typeof row.created_at === 'string'
        ? row.created_at
        : new Date().toISOString();
  const updatedAt =
    row.updated_at instanceof Date
      ? row.updated_at.toISOString()
      : typeof row.updated_at === 'string' && row.updated_at.trim()
        ? row.updated_at
        : createdAt;
  const parsedCount = Number(row.node_count);
  const nodeCount = Number.isFinite(parsedCount) && parsedCount >= 0 ? parsedCount : nodes.length;

  return {
    id: row.template_id,
    name: row.name,
    description: row.description,
    category,
    aspectRatio,
    tags: tags.length > 0 ? tags : ['自定义'],
    builtin: false,
    source: 'custom',
    nodeCount,
    canvasCount: 1,
    nodes,
    edges,
    createdAt,
    updatedAt,
    ...(typeof row.source_project_id === 'string' && row.source_project_id.trim()
      ? { sourceProjectId: row.source_project_id.trim() }
      : {}),
  };
}

export interface ListCustomTemplatesOptions {
  limit?: number;
  offset?: number;
  q?: string;
  tag?: string;
}

/**
 * Lists workspace custom templates using bounded metadata + lightweight preview nodes (never
 * selecting full `nodes`/`edges` JSONB payloads in list queries).
 */
export async function listWorkspaceCustomTemplates(
  db: Pool,
  workspaceId: string,
  opts: ListCustomTemplatesOptions = {},
): Promise<WorkspaceCustomTemplate[]> {
  if (typeof db?.query !== 'function') return [];
  const limit = Math.max(
    1,
    Math.min(MAX_CUSTOM_TEMPLATE_LIST_LIMIT, Math.floor(opts.limit ?? DEFAULT_CUSTOM_TEMPLATE_LIST_LIMIT)),
  );
  const offset = Math.max(0, Math.floor(opts.offset ?? 0));
  const queryText = opts.q?.trim().toLowerCase() ?? '';
  const tagFilter = opts.tag?.trim().toLowerCase() ?? '';
  const needsInMemoryFilter = Boolean(queryText || tagFilter);
  const sqlLimit = needsInMemoryFilter ? MAX_CUSTOM_TEMPLATES_PER_WORKSPACE : limit;
  const sqlOffset = needsInMemoryFilter ? 0 : offset;
  const { rows } = await db.query<CustomTemplateSummaryRow>(
    `SELECT template_id, name, description, category, aspect_ratio, tags,
            node_count, preview_nodes, created_by, created_at, updated_at
     FROM tv_custom_templates
     WHERE workspace_id = $1
     ORDER BY created_at DESC, template_id ASC
     LIMIT $2 OFFSET $3`,
    [workspaceId, sqlLimit, sqlOffset],
  );
  let list = rows.map((row) => rowToWorkflowTemplate(row, false));
  if (tagFilter) {
    list = list.filter((tpl) => tpl.tags.some((t) => t.toLowerCase() === tagFilter));
  }
  if (queryText) {
    list = list.filter((tpl) => {
      const hay = `${tpl.name}\n${tpl.description}\n${tpl.tags.join(' ')}`.toLowerCase();
      return hay.includes(queryText);
    });
  }
  return needsInMemoryFilter ? list.slice(offset, offset + limit) : list;
}

export async function getWorkspaceCustomTemplate(
  db: Pool,
  workspaceId: string,
  templateId: string,
): Promise<WorkspaceCustomTemplate | undefined> {
  if (typeof db?.query !== 'function' || !TEMPLATE_ID_RE.test(templateId)) return undefined;
  const { rows } = await db.query<CustomTemplateFullRow>(
    `SELECT template_id, name, description, category, aspect_ratio, tags,
            node_count, preview_nodes, nodes, edges, source_project_id, created_by, created_at, updated_at
     FROM tv_custom_templates
     WHERE workspace_id = $1 AND template_id = $2
     LIMIT 1`,
    [workspaceId, templateId],
  );
  return rows[0] ? rowToWorkflowTemplate(rows[0], true) : undefined;
}

const prepareInsertSchema = z.object({
  targetProjectId: projectIdSchema.optional(),
});

export function customTemplates(db: Pool) {
  const app = router();

  app.get('/', async (c) => {
    const actor = c.get('actor');
    const rawLimit = Number(c.req.query('limit'));
    const rawOffset = Number(c.req.query('offset'));
    const q = c.req.query('q')?.trim();
    const tag = c.req.query('tag')?.trim();
    const templates = await listWorkspaceCustomTemplates(db, actor.workspaceId, {
      ...(Number.isFinite(rawLimit) && rawLimit > 0 ? { limit: rawLimit } : {}),
      ...(Number.isFinite(rawOffset) && rawOffset >= 0 ? { offset: rawOffset } : {}),
      ...(q ? { q } : {}),
      ...(tag ? { tag } : {}),
    });
    return c.json({ templates });
  });

  app.post('/:id/prepare-insert', async (c) => {
    const actor = c.get('actor');
    if (!actor.writable) {
      return c.json({ error: 'read_only', message: 'Workspace membership is read-only' }, 403);
    }
    const rawId = c.req.param('id')?.trim() ?? '';
    if (!TEMPLATE_ID_RE.test(rawId)) {
      return c.json({ error: 'invalid_request', message: 'Invalid template ID' }, 400);
    }
    const input = await body(c, prepareInsertSchema);
    const template = await getWorkspaceCustomTemplate(db, actor.workspaceId, rawId);
    if (!template) {
      return c.json({ error: 'template_not_found', message: 'Custom template not found' }, 404);
    }

    if (input.targetProjectId) {
      const access = await checkTvProjectAccess(db, actor, input.targetProjectId);
      if (access === 'hidden') {
        return c.json({ error: 'project_not_found', message: 'Target project not found' }, 404);
      }
      if (access !== 'writable') {
        return c.json({ error: 'forbidden', message: 'Target project is read-only' }, 403);
      }
    }

    let copiedAssets: Array<{ assetId: string; kind: string }> = [];
    if (input.targetProjectId && template.nodes.length > 0) {
      copiedAssets = await transaction(db, (client) =>
        copyCustomTemplateProjectAssets(
          client,
          actor.workspaceId,
          input.targetProjectId!,
          template,
          template.nodes,
        ),
      );
    }

    const cloned = cloneCustomTemplateGraph(template, {
      copiedAssetIds: new Set(copiedAssets.map((a) => a.assetId)),
    });
    return c.json({
      template: {
        id: template.id,
        name: template.name,
        description: template.description,
        tags: template.tags,
        nodeCount: cloned.nodes.length,
        updatedAt: template.updatedAt,
      },
      nodes: cloned.nodes,
      edges: cloned.edges,
      copiedAssets,
    });
  });

  app.get('/:id', async (c) => {
    const actor = c.get('actor');
    const rawId = c.req.param('id')?.trim() ?? '';
    if (!TEMPLATE_ID_RE.test(rawId)) {
      return c.json({ error: 'invalid_request', message: 'Invalid template ID' }, 400);
    }
    const template = await getWorkspaceCustomTemplate(db, actor.workspaceId, rawId);
    if (!template) {
      return c.json({ error: 'template_not_found', message: 'Custom template not found' }, 404);
    }
    return c.json({ template });
  });

  app.post('/', async (c) => {
    const actor = c.get('actor');
    if (!actor.writable) {
      return c.json({ error: 'read_only', message: 'Workspace membership is read-only' }, 403);
    }
    const contentLength = Number(c.req.header('content-length') ?? 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_CUSTOM_TEMPLATE_BYTES) {
      return c.json({ error: 'template_too_large', message: 'Template payload exceeds 2 MiB limit' }, 413);
    }

    const input = await body(c, createTemplateSchema);
    const templateId = input.id || `tpl-${randomUUID().slice(0, 8)}`;
    if (BUILTIN_TEMPLATE_IDS.has(templateId)) {
      return c.json(
        { error: 'cannot_overwrite_builtin_template', message: 'Cannot overwrite built-in workflow template' },
        403,
      );
    }

    const sanitizedNodes = sanitizeCustomTemplateNodes(
      input.nodes as unknown as CanvasNode[],
      input.sourceProjectId,
    );
    const previewNodes = buildCustomTemplatePreviewNodes(sanitizedNodes);
    const validNodeIds = new Set(sanitizedNodes.map((n) => n.id));
    const sanitizedEdges: CanvasEdge[] = (input.edges as unknown as CanvasEdge[])
      .filter((edge) => validNodeIds.has(edge.source) && validNodeIds.has(edge.target))
      .map((edge, idx) => ({
        ...structuredClone(edge),
        id: edge.id?.trim() || `edge-${idx + 1}`,
        animated: false,
      }));

    const aspectRatio = input.aspectRatio ?? '9:16';
    const rawTags = input.tags?.length ? input.tags : ['自定义'];
    const dedupedTags = [...new Set(rawTags.filter((tag) => tag && tag !== aspectRatio))];
    const tags = dedupedTags.length > 0 ? dedupedTags : ['自定义'];
    const description =
      input.description?.trim() || `自定义工作流模板（包含 ${sanitizedNodes.length} 个节点）`;
    const category = input.category ?? 'custom';

    const serializedBytes = Buffer.byteLength(
      JSON.stringify({ nodes: sanitizedNodes, edges: sanitizedEdges, tags }),
      'utf8',
    );
    if (serializedBytes > MAX_CUSTOM_TEMPLATE_BYTES) {
      return c.json({ error: 'template_too_large', message: 'Template payload exceeds 2 MiB limit' }, 413);
    }

    const saved = await transaction(db, async (client) => {
      if (input.sourceProjectId) {
        const ownsProject = await client.query(
          `SELECT 1 FROM tv_projects
           WHERE workspace_id = $1 AND project_id = $2
             AND ${tvProjectReadableSql('', '$3', '$4')}`,
          [actor.workspaceId, input.sourceProjectId, actor.workspaceType ?? 'personal', actor.memberId],
        );
        if (!ownsProject.rowCount) {
          return { invalidSourceProject: true as const };
        }
      }
      const existing = await client.query<{ cnt: string; exists: boolean }>(
        `SELECT count(*)::text AS cnt,
                bool_or(template_id = $2) AS exists
         FROM tv_custom_templates
         WHERE workspace_id = $1`,
        [actor.workspaceId, templateId],
      );
      const count = Number(existing.rows[0]?.cnt ?? 0);
      const isUpdate = Boolean(existing.rows[0]?.exists);
      if (!isUpdate && count >= MAX_CUSTOM_TEMPLATES_PER_WORKSPACE) {
        return { limitExceeded: true as const };
      }
      const { rows } = await client.query<CustomTemplateFullRow>(
        `INSERT INTO tv_custom_templates (
           workspace_id, template_id, name, description, category, aspect_ratio,
           tags, node_count, preview_nodes, nodes, edges, source_project_id, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::jsonb, $10::jsonb, $11::jsonb, $12, $13)
         ON CONFLICT (workspace_id, template_id) DO UPDATE SET
           name = EXCLUDED.name,
           description = EXCLUDED.description,
           category = EXCLUDED.category,
           aspect_ratio = EXCLUDED.aspect_ratio,
           tags = EXCLUDED.tags,
           node_count = EXCLUDED.node_count,
           preview_nodes = EXCLUDED.preview_nodes,
           nodes = EXCLUDED.nodes,
           edges = EXCLUDED.edges,
           source_project_id = EXCLUDED.source_project_id,
           updated_at = now()
         RETURNING template_id, name, description, category, aspect_ratio, tags,
                   node_count, preview_nodes, nodes, edges, source_project_id, created_by, created_at, updated_at`,
        [
          actor.workspaceId,
          templateId,
          input.name,
          description,
          category,
          aspectRatio,
          JSON.stringify(tags),
          sanitizedNodes.length,
          JSON.stringify(previewNodes),
          JSON.stringify(sanitizedNodes),
          JSON.stringify(sanitizedEdges),
          input.sourceProjectId ?? null,
          actor.memberId,
        ],
      );
      return { template: rowToWorkflowTemplate(rows[0], true) };
    });

    if ('invalidSourceProject' in saved) {
      return c.json(
        { error: 'source_project_not_found', message: 'Source project not found in active workspace' },
        404,
      );
    }
    if ('limitExceeded' in saved) {
      return c.json(
        {
          error: 'template_limit_reached',
          message: `Workspace custom template limit (${MAX_CUSTOM_TEMPLATES_PER_WORKSPACE}) reached`,
        },
        409,
      );
    }
    return c.json({ template: saved.template }, 201);
  });

  app.delete('/:id', async (c) => {
    const actor = c.get('actor');
    if (!actor.writable) {
      return c.json({ error: 'read_only', message: 'Workspace membership is read-only' }, 403);
    }
    const rawId = c.req.param('id')?.trim() ?? '';
    if (!TEMPLATE_ID_RE.test(rawId)) {
      return c.json({ error: 'invalid_request', message: 'Invalid template ID' }, 400);
    }
    if (BUILTIN_TEMPLATE_IDS.has(rawId)) {
      return c.json(
        { error: 'cannot_delete_builtin_template', message: 'Cannot delete built-in workflow template' },
        403,
      );
    }
    const result = await db.query(
      `DELETE FROM tv_custom_templates
       WHERE workspace_id = $1 AND template_id = $2
       RETURNING template_id`,
      [actor.workspaceId, rawId],
    );
    if (!result.rowCount) {
      return c.json({ error: 'template_not_found', message: 'Custom template not found' }, 404);
    }
    return c.json({ ok: true });
  });

  return app;
}
