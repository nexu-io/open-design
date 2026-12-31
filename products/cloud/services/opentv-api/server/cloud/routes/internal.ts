import type { CloudShutdownRegistry } from '../shutdown.ts';
import { extractStoryInputFromParams, normalizeNodeSettings, normalizeStoredStoryIds, normalizeStorySettings } from './internal-interactive-normalize.ts';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import {
  INTERNAL_SERVICE_TOKEN_HEADER,
  OPENTV_APP_PREFIX,
  TV_PROJECT_ASPECT_RATIOS,
  type TvCanvasGraphDocument,
  type TvInternalAuthorResponse,
  type TvInternalCanvasOutputsResponse,
  type TvInternalCanvasRecord,
  type TvInternalEditorStitchJobItem,
  type TvInternalEditorStitchResponse,
  type TvInternalInteractiveStoryGraph,
  type TvInternalJobRecord,
  type TvInternalModelCapabilitiesResponse,
  type TvInternalModelCapabilityHint,
  type TvInternalNodeOutputAsset,
  type TvInternalNodeOutputSummary,
  type TvInternalProduceResponse,
  type TvInternalProjectListItem,
  type TvInternalQuoteCard,
  type TvSuperAgentCanvasSummary,
} from '../../../../../packages/opentv-contracts/index.ts';
import { creditsToUsd } from '../../../../../packages/opentv-contracts/quote-usd.ts';
import { jobNotice } from './job-notice.ts';
import { trackOpenTvWorkCreated } from '../tracking-v2.ts';
import type { WorkspaceActor } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import {
  createBlankStory,
  INTERACTIVE_TEMPLATES,
} from '../../../../../packages/opentv-shared/interactive-templates.ts';
import {
  INTERACTIVE_SCHEMA_VERSION,
  type InteractiveStoryDocument,
  type StoryAspectRatio,
  type StoryNode,
} from '../../../../../packages/opentv-shared/interactive-types.ts';
import type { CanvasEdge, CanvasNode, WorkflowTemplate } from '../../../../../packages/opentv-shared/types.ts';
import { digest } from '../auth/amr.ts';
import { Denied, id as strictId } from '../pilot/access.ts';
import {
  collectTouchedModelNodeIds,
  validateAuthoredNodeModels,
} from '../pilot/catalog-guard.ts';
import {
  adaptCanvasNodesForCloud,
  normalizeCloudMediaModel,
  prepareMediaEstimateSpec,
  type CloudCatalogModelEntry,
  type PreparedMediaEstimateSpec,
} from '../pilot/media.ts';
import { findCatalogModel } from '../pilot/model-capabilities.ts';
import {
  canonicalizeGraphInputs,
  collectReferencedAssetIds,
  loadProjectAssetDigests,
  loadQuoteProducedAssetIds,
  parseConfirmedQuoteSnapshot,
  verifyCanonicalCanvasUnchanged,
  verifyConfirmedNodesParity,
  verifyRetakeNodesParity,
  type ConfirmedQuoteSnapshot,
} from '../pilot/quote-snapshot.ts';
import { NodePricingDenied, normalizeBatchCount, priceNodesWithDedup } from '../pilot/quote-pricing.ts';
import {
  buildQuoteDisplayMetadata,
  canonicalQuoteNodeScope,
  classifyNodeOverlap,
  countRemainingUnfinishedPricedNodes,
  findActiveCanvasJobNodeIds,
  findAutoReadyEditorNodeIds,
  fingerprint,
  hasPricedModel,
  inspectUnpricedNodesAgainstCatalog,
  parseQuoteNodeScope,
  planQuotedSteps,
  priceSelectedCanvasNodes,
  resolveAudioEstimateTextForGraph,
  resolveQuoteBatchSelection,
  selectQuotedNodes,
  signQuoteCard,
  type QuoteMediaEstimator,
} from '../pilot/quotes.ts';
import { InvalidGraph, isRenderableEditorNode, orderKey } from '../workers/gen/plan.ts';
import { advance, publishJobSnapshots, transport, type Transport } from '../workers/gen/queue.ts';
import {
  draftSchema as adaptDraftSchema,
  session as adaptSession,
  sessions as adaptSessions,
  validDraft as validAdaptDraft,
} from './adapt/store.ts';
import { pilotAdapt, type PilotAdaptOptions } from './adapt/pilot.ts';
import { build as buildAdaptWorkflow } from './adapt/workflow.ts';
import {
  importCanvas as importCanvasToInteractiveStory,
  link as linkInteractiveStoryNode,
} from './interactive/canvas.ts';
import {
  canvasLinkSchema,
  importSchema,
  storyIdSchema,
  storySchema,
} from './interactive/schema.ts';
import {
  create as createInteractiveStory,
  save as saveInteractiveStory,
} from './interactive/stories.ts';
import { canvasFields } from './projects/canvases.ts';
import { checkTvProjectAccess, transaction, tvProjectReadableSql } from './projects/common.ts';
import {
  buildResolvedStitchPlan,
  extractStitchAssetIdFromRef,
  resolveStitchNodeAssetIds,
} from './projects/stitch-plan.ts';
import type { MediaJob } from '../workers/media/jobs.ts';
import {
  assignDefaultDagPositions,
  ensureNodeLabel,
  normalizeAuthorGraph,
  normalizeCanonicalNodeType,
  normalizeNodeDataFields,
  preprocessAuthorRequestBody,
} from './internal-canvas-normalize.ts';
import {
  MAX_INTERNAL_ASSET_INGEST_BYTES,
  bindNodeAssetInputSchema,
  bindVerifiedWorkspaceAssetToNode,
  ingestVerifiedWorkspaceBlob,
} from './projects/bind-asset.ts';
import type { Storage } from '../storage/index.ts';
import { publishCanvasUpdated } from './projects/canvas-mutations.ts';
import {
  createCloudTemplateCatalog,
  createProject,
  extractCloudTemplateBundle,
} from './projects/templates.ts';

function invalidInputBody(error: z.ZodError) {
  const issues = error.issues.slice(0, 8).map(issue => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
  const detail = issues.map(i => (i.path ? `${i.path}: ${i.message}` : i.message)).join('; ');
  return {
    error: 'invalid_input' as const,
    message: detail ? `invalid_input: ${detail}` : 'invalid_input',
    issues,
  };
}

const idStr = z.string().trim().min(1).max(128);
const quoteNodeIdStr = strictId;
const workspaceIdStr = z.string().trim().regex(/^[\w-]+$/);
const workspaceTypeSchema = z.enum(['personal', 'team']);
const revisionStr = z.string().regex(/^[0-9]{1,19}$/);
const projectAspectRatioSchema = z.enum(TV_PROJECT_ASPECT_RATIOS);

type InternalScope = {
  workspaceId: string;
  memberId: string;
  workspaceType: 'personal' | 'team';
  writable: boolean;
};

function parseWorkspaceType(raw: unknown): 'personal' | 'team' | null {
  if (raw === undefined || raw === null || raw === '') return 'personal';
  if (raw === 'personal' || raw === 'team') return raw;
  return null;
}

function resolveInternalScope(
  c: Context,
  overrides: { workspaceId?: string; memberId?: string; workspaceType?: unknown } = {},
): { ok: true; scope: InternalScope } | { ok: false; status: 400; error: string } {
  const workspaceId = overrides.workspaceId || c.req.query('workspaceId') || c.req.header('x-od-workspace-id') || '';
  if (!workspaceIdStr.safeParse(workspaceId).success) {
    return { ok: false, status: 400, error: 'invalid_workspace' };
  }
  const rawWsType = overrides.workspaceType ?? c.req.query('workspaceType') ?? c.req.header('x-od-workspace-type');
  const workspaceType = parseWorkspaceType(rawWsType);
  if (!workspaceType) {
    return { ok: false, status: 400, error: 'invalid_workspace_type' };
  }
  const memberId = (overrides.memberId || c.req.query('memberId') || c.req.header('x-od-member-id') || '').trim();
  const rawWritable = c.req.header('x-od-writable');
  const writable = rawWritable === undefined ? true : !['0', 'false'].includes(rawWritable.trim().toLowerCase());
  return { ok: true, scope: { workspaceId, memberId, workspaceType, writable } };
}

async function checkInternalProjectAccess(
  db: Pick<Pool, 'query'> | Pick<PoolClient, 'query'>,
  scope: InternalScope,
  projectId: string,
  mode: 'read' | 'write',
): Promise<{ ok: true } | { ok: false; status: 403 | 404; body: { error: string } }> {
  const access = await checkTvProjectAccess(db, scope, projectId);
  if (access === 'hidden') return { ok: false, status: 404, body: { error: 'PROJECT_NOT_FOUND' } };
  if (mode === 'write' && (!scope.writable || access !== 'writable')) {
    return { ok: false, status: 403, body: { error: 'FORBIDDEN' } };
  }
  return { ok: true };
}

const createCanvasSchema = z.strictObject({
  requestId: idStr,
  workspaceId: workspaceIdStr,
  workspaceType: workspaceTypeSchema.optional(),
  memberId: idStr.optional(),
  name: z.string().trim().min(1).max(120),
  initialPrompt: z.string().max(16_000).optional(),
  aspectRatio: z.string().trim().max(16).optional(),
  scenario: z.enum(['short-drama', 'comic-drama', 'commercial-film', 'music-mv', 'interactive-drama']).optional(),
  referenceUrl: z.string().trim().max(2000).optional(),
  templateId: idStr.optional(),
  locale: z.string().trim().max(32).optional(),
});

const updateProjectSchema = z.strictObject({
  workspaceId: workspaceIdStr,
  workspaceType: workspaceTypeSchema.optional(),
  memberId: idStr.optional(),
  title: z.string().trim().min(1).max(120).optional(),
  aspectRatio: projectAspectRatioSchema.optional(),
  canvasId: idStr.optional(),
  requestId: idStr.optional(),
});

const canvasNodeSchema = z.looseObject({
  id: idStr,
  type: z.string().optional(),
  position: z.object({ x: z.number(), y: z.number() }).optional(),
  data: z.record(z.string(), z.unknown()).default({}),
});

const canvasEdgeSchema = z.looseObject({
  id: z.string().optional(),
  source: idStr,
  target: idStr,
  sourceHandle: z.string().optional(),
  targetHandle: z.string().optional(),
  label: z.string().optional(),
});

const canvasGraphSchema = z.looseObject({
  nodes: z.array(canvasNodeSchema).default([]),
  edges: z.array(canvasEdgeSchema).default([]),
  aspectRatio: z.string().optional(),
  targetDurationSec: z.number().optional(),
  maxDurationSec: z.number().optional(),
  consistencyLock: z.record(z.string(), z.unknown()).optional(),
});

const authorOpSchema = z.strictObject({
  op: z.enum(['replace_graph', 'add_node', 'update_node', 'delete_node', 'connect_nodes', 'disconnect_nodes']),
  graph: canvasGraphSchema.optional(),
  node: canvasNodeSchema.optional(),
  nodeId: idStr.optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  edge: canvasEdgeSchema.optional(),
  edgeId: idStr.optional(),
  source: idStr.optional(),
  target: idStr.optional(),
});

const authorRequestSchema = z.strictObject({
  requestId: idStr,
  workspaceId: workspaceIdStr,
  workspaceType: workspaceTypeSchema.optional(),
  memberId: idStr.optional(),
  projectId: idStr,
  canvasId: idStr.optional(),
  expectedRevision: revisionStr,
  graph: canvasGraphSchema.optional(),
  operations: z.array(authorOpSchema).min(1).max(200).optional(),
});

const quotePreviewSchema = z.strictObject({
  workspaceId: workspaceIdStr,
  workspaceType: workspaceTypeSchema.optional(),
  memberId: idStr,
  projectId: idStr,
  canvasId: idStr,
  expectedRevision: revisionStr,
  batchId: idStr,
  stage: z.enum(['casting', 'keyframes', 'production', 'stitch', 'retake']).optional(),
  nodeId: quoteNodeIdStr.optional(),
  nodeIds: z.array(quoteNodeIdStr).min(1).max(100).optional(),
});

const internalEditorStitchSchema = z.strictObject({
  requestId: idStr.optional(),
  workspaceId: workspaceIdStr,
  workspaceType: workspaceTypeSchema.optional(),
  memberId: idStr.optional(),
  role: z.string().max(64).optional(),
  projectId: idStr.optional(),
  canvasId: idStr.optional(),
  nodeId: quoteNodeIdStr.optional(),
  nodeIds: z.array(quoteNodeIdStr).min(1).max(100).optional(),
  expectedRevision: revisionStr.optional(),
  editorTimeline: z.record(z.string(), z.unknown()).optional(),
  packaging: z.record(z.string(), z.unknown()).optional(),
  subtitles: z.array(z.looseObject({
    startSec: z.number().finite().min(0).optional(),
    endSec: z.number().finite().positive().optional(),
    start: z.number().finite().min(0).optional(),
    end: z.number().finite().positive().optional(),
    text: z.string().trim().min(1).max(2000),
    speaker: z.string().max(64).optional(),
    color: z.string().max(16).optional(),
    tag: z.string().max(64).optional(),
    style: z.enum(['default', 'guofeng', 'cinematic', 'bold']).optional(),
  })).max(5000).optional(),
  subtitlesSrt: z.string().max(256_000).optional(),
  burnSubtitles: z.boolean().optional(),
  keepClipAudio: z.boolean().optional(),
  fps: z.number().finite().min(1).max(120).optional(),
});

const MAX_STITCH_CLIPS = 64;
const MAX_STITCH_AUDIO_TRACKS = 32;
const PURE_EDITOR_NODE_TYPES = new Set(['editor', 'stitch']);
const BILLABLE_OR_MEDIA_NODE_TYPES = new Set(['video', 'image', 'audio', '3d', 'text', 'script']);

function rawNodeKinds(node: { type?: unknown; data?: Record<string, unknown> }): {
  topKind: string;
  dataKind: string;
  resolvedKind: string;
} {
  const topKind = typeof node.type === 'string' ? node.type.trim().toLowerCase() : '';
  const dataKind = typeof node.data?.nodeType === 'string' ? node.data.nodeType.trim().toLowerCase() : '';
  return { topKind, dataKind, resolvedKind: topKind || dataKind };
}

function hasAnyConfiguredModel(node: { data?: Record<string, unknown> }): boolean {
  return typeof node.data?.model === 'string' && node.data.model.trim().length > 0;
}

/**
 * Returns true strictly for pure `editor`/`stitch` nodes with no conflicting `type`/`data.nodeType`
 * and no configured generation model. Prevents any billable media node from masquerading
 * as a 0-credit stitch target (OPEND-8760).
 */
export function isStrictPureEditorNode(node: { type?: unknown; data?: Record<string, unknown> }): boolean {
  if (hasAnyConfiguredModel(node)) return false;
  const { topKind, dataKind, resolvedKind } = rawNodeKinds(node);
  if (!PURE_EDITOR_NODE_TYPES.has(resolvedKind)) return false;
  if (topKind && !PURE_EDITOR_NODE_TYPES.has(topKind)) return false;
  if (dataKind && !PURE_EDITOR_NODE_TYPES.has(dataKind)) return false;
  return true;
}

/** Returns true if a node is billable/generatable or declares any media/text/3d node kind. */
export function isBillableOrMediaNode(node: { type?: unknown; data?: Record<string, unknown> }): boolean {
  if (hasPricedModel(node) || hasAnyConfiguredModel(node)) return true;
  const { topKind, dataKind } = rawNodeKinds(node);
  return BILLABLE_OR_MEDIA_NODE_TYPES.has(topKind) || BILLABLE_OR_MEDIA_NODE_TYPES.has(dataKind);
}

function hasNonEmptyEditorTimelineClips(node: { data?: Record<string, unknown> }): boolean {
  const tl = node.data?.editorTimeline;
  if (!tl || typeof tl !== 'object') return false;
  const clips = (tl as Record<string, unknown>).clips;
  return Array.isArray(clips) && clips.length > 0;
}

function assetLookupCandidates(assetId: string): string[] {
  const extRe = /\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|m4a|aac|ogg)$/i;
  const normalized = assetId.replace(extRe, '');
  const leaf = assetId.split('/').pop() ?? assetId;
  const leafNormalized = leaf.replace(extRe, '');
  return [...new Set([assetId, normalized, leaf, leafNormalized].filter(Boolean))];
}

function parseNonNegativeBigIntLoose(value: unknown): bigint {
  if (typeof value === 'bigint' && value >= 0n) return value;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return BigInt(value.trim());
  return 0n;
}

const produceRequestSchema = z.strictObject({
  requestId: idStr,
  workspaceId: workspaceIdStr,
  workspaceType: workspaceTypeSchema.optional(),
  memberId: idStr,
  role: z.string().max(64).optional(),
  projectId: idStr,
  canvasId: idStr,
  expectedRevision: revisionStr,
  batchId: idStr,
  quoteId: z.string().trim().min(1).max(256),
  stage: z.enum(['casting', 'keyframes', 'production', 'stitch', 'retake']).optional(),
  nodeId: quoteNodeIdStr.optional(),
  nodeIds: z.array(quoteNodeIdStr).min(1).max(100).optional(),
  targetNodeId: quoteNodeIdStr.optional(),
});

const FORBIDDEN_OUTPUT_KEYS = new Set([
  'outputAssets',
  'outputAsset',
  'outputAssetId',
  'outputUrl',
  'outputMedia',
  'outputs',
  'outputText',
  'takeHistory',
  'takes',
  'activeTakeIndex',
  'activeTakeId',
  'activeOrderSeq',
  'lastJobId',
  'lastCostUsd',
  'generatedUrl',
  'generatedMediaUrl',
  'generatedAssets',
  'generatedAssetId',
  'generatedAt',
  'generationRunId',
  'resultUrl',
  'resultMedia',
  'resultAssets',
  'renderedUrl',
  'renderUrl',
  'artifactUrl',
  'mediaUrl',
  'videoUrl',
  'imageUrl',
  'audioUrl',
  'finalVideoUrl',
  'previewOutputUrl',
  'stitchedVideoUrl',
]);

const FORBIDDEN_STATUS_VALUES = new Set(['completed', 'succeeded', 'done', 'generated']);
const ALLOWED_USER_REFERENCE_SUBTREE_KEYS = new Set(['referenceAssets', 'uploadedAssets', 'consistencyLock']);
const MAX_OUTPUT_SCAN_DEPTH = 8;

const BLOCKED_SOCIAL_HOST_SUFFIXES = [
  'douyin.com',
  'iesdouyin.com',
  'douyinvod.com',
  'xiaohongshu.com',
  'xhslink.com',
  'xhscdn.com',
  'bilibili.com',
  'b23.tv',
  'bilivideo.com',
  'youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'tiktok.com',
  'tiktokv.com',
];

function isSocialBlockedUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
    return BLOCKED_SOCIAL_HOST_SUFFIXES.some(suffix => host === suffix || host.endsWith(`.${suffix}`));
  } catch {
    return false;
  }
}

function scanValueForForbiddenOutputWrites(value: unknown, depth: number): string | null {
  if (depth > MAX_OUTPUT_SCAN_DEPTH || value === null || value === undefined || typeof value !== 'object') {
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const bad = scanValueForForbiddenOutputWrites(item, depth + 1);
      if (bad) return bad;
    }
    return null;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry === undefined) continue;
    if (FORBIDDEN_OUTPUT_KEYS.has(key)) return key;
    if (
      depth === 0
      && key === 'status'
      && typeof entry === 'string'
      && FORBIDDEN_STATUS_VALUES.has(entry.trim().toLowerCase())
    ) {
      return `status=${entry}`;
    }
    if (entry && typeof entry === 'object' && !ALLOWED_USER_REFERENCE_SUBTREE_KEYS.has(key)) {
      const nested = scanValueForForbiddenOutputWrites(entry, depth + 1);
      if (nested) return nested;
    }
  }
  return null;
}

const PRESERVED_SERVER_OUTPUT_KEYS = [
  'outputAssets',
  'outputText',
  'takeHistory',
  'takes',
  'activeTakeIndex',
  'activeTakeId',
  'activeOrderSeq',
  'lastJobId',
  'lastCostUsd',
  'generatedAt',
  'generationRunId',
] as const;

/**
 * Carries forward server-owned bound/generated output slots (`outputAssets`, `takeHistory`, etc.)
 * across whole-graph replacements (`input.graph` / `replace_graph`) when a node keeps the same
 * `(id, canonicalType)`. Prevents full-graph rewrites from silently wiping bound uploaded photos
 * or paid media history while callers remain blocked from forging output slots directly.
 */
export function preserveServerNodeOutputs<
  T extends { id: string; type?: string; position?: { x: number; y: number }; data: Record<string, unknown> },
>(
  prevNodes: readonly { id: string; type?: string; position?: { x: number; y: number }; data?: Record<string, unknown> }[] | undefined,
  nextNodes: readonly T[],
): T[] {
  if (!Array.isArray(prevNodes) || prevNodes.length === 0) return [...nextNodes];
  const prevById = new Map(prevNodes.map(n => [n.id, n]));
  return nextNodes.map(nextNode => {
    const prevNode = prevById.get(nextNode.id);
    if (!prevNode) return nextNode;
    const prevData = prevNode.data && typeof prevNode.data === 'object' ? prevNode.data : {};
    const nextData = nextNode.data && typeof nextNode.data === 'object' ? nextNode.data : {};
    const prevType = normalizeCanonicalNodeType(prevNode.type, prevData);
    const nextType = normalizeCanonicalNodeType(nextNode.type, nextData);
    if (prevType !== nextType) return nextNode;

    const inheritedSlots: Record<string, unknown> = {};
    for (const key of PRESERVED_SERVER_OUTPUT_KEYS) {
      if (prevData[key] !== undefined) {
        inheritedSlots[key] = prevData[key];
      }
    }
    const hasExistingOutput =
      (Array.isArray(prevData.outputAssets) && prevData.outputAssets.length > 0)
      || (typeof prevData.outputText === 'string' && prevData.outputText.length > 0);
    if (Object.keys(inheritedSlots).length === 0 && !hasExistingOutput && (nextNode.position || !prevNode.position)) {
      return nextNode;
    }

    // Server-owned output slots always take precedence over caller-supplied fields.
    const mergedData: Record<string, unknown> = {
      ...nextData,
      ...inheritedSlots,
    };
    if (hasExistingOutput) {
      if (mergedData.status === undefined && typeof prevData.status === 'string') {
        mergedData.status = prevData.status;
      }
      const hasNextModel = typeof mergedData.model === 'string' && mergedData.model.trim().length > 0;
      const genInputsChanged =
        hasNextModel
        && (
          String(prevData.prompt ?? '') !== String(mergedData.prompt ?? '')
          || String(prevData.model ?? '') !== String(mergedData.model ?? '')
          || String(prevData.mode ?? '') !== String(mergedData.mode ?? '')
        );
      if (genInputsChanged) {
        mergedData.stale = true;
      } else if (mergedData.stale === undefined && typeof prevData.stale === 'boolean') {
        mergedData.stale = prevData.stale;
        if (prevData.stale === true && prevData.staleReason !== undefined && mergedData.staleReason === undefined) {
          mergedData.staleReason = prevData.staleReason;
        }
      }
    }
    return {
      ...nextNode,
      ...(!nextNode.position && prevNode.position ? { position: prevNode.position } : {}),
      data: mergedData,
    };
  });
}

function hasForbiddenOutputWrites(data: Record<string, unknown> | undefined): string | null {
  if (!data) return null;
  return scanValueForForbiddenOutputWrites(data, 0);
}

function canonicalReplacer(_key: string, value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function canonicalGraphJson(graph: TvCanvasGraphDocument): string {
  return JSON.stringify(graph ?? { nodes: [], edges: [] }, canonicalReplacer);
}

function computeInternalFingerprint(input: {
  projectId: string;
  canvasId: string;
  expectedRevision: string;
  batchId: string;
  nodeId?: string;
  graph: TvCanvasGraphDocument;
  graphText?: string | null;
}): string {
  const serialized = typeof input.graphText === 'string'
    ? input.graphText
    : canonicalGraphJson(input.graph);
  return fingerprint(
    input.projectId,
    {
      canvasId: input.canvasId,
      expectedRevision: input.expectedRevision,
      batchId: input.batchId,
      ...(input.nodeId ? { nodeId: input.nodeId } : {}),
    },
    serialized,
  );
}

// Worker writes bump the canvas revision. Undo only attributable writeNodeFailure/writeTake
// fields for fingerprint verification, keeping PostgreSQL's exact JSONB number representation.
// Any overwritten input we cannot reconstruct must still fail the original quote fingerprint.
async function graphBeforeWorkerUpdates(
  client: PoolClient,
  input: { workspaceId: string; projectId: string; canvasId: string; expectedRevision: string },
  runId: string,
  allowCompletedMedia: boolean,
) {
  const { rows } = await client.query<{ graph_text: string }>(
    `WITH canvas AS (
       SELECT graph, revision, workspace_id, project_id, canvas_id FROM tv_canvases
       WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3
     ), patches AS (
       SELECT n.item, n.idx,
         CASE WHEN j.run_id = $4 AND n.item #>> '{data,errorCode}' = 'INVALID_GENERATION_PLAN'
                   AND n.item #>> '{data,status}' = 'error'
              THEN ARRAY['status','errorCode','errorMessage','lastJobId']
              WHEN $5 AND j.status = 'succeeded' AND n.item #>> '{data,status}' = 'completed'
                   AND n.item #>> '{data,outputAssets,0,id}' = j.job_id
              THEN ARRAY['status','lastJobId','takes','takeHistory','activeOrderSeq','activeTakeIndex','outputAssets']
         END AS fields
       FROM canvas c
       CROSS JOIN LATERAL jsonb_array_elements(c.graph->'nodes') WITH ORDINALITY n(item, idx)
       LEFT JOIN (tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id))
         ON j.workspace_id = c.workspace_id AND r.project_id = c.project_id AND r.canvas_id = c.canvas_id
           AND j.job_id = n.item #>> '{data,lastJobId}' AND j.node_id = n.item->>'id'
     )
     SELECT jsonb_set((SELECT graph FROM canvas), '{nodes}', jsonb_agg(
       CASE WHEN fields IS NULL THEN item ELSE jsonb_set(item, '{data}', ((item->'data') - fields) || initial) END
       ORDER BY idx))::text AS graph_text
     FROM patches CROSS JOIN (VALUES ('{}'::jsonb), ('{"status":"idle"}'::jsonb)) AS defaults(initial)
     GROUP BY initial HAVING count(fields) > 0 AND count(fields) = (SELECT revision FROM canvas) - $6::numeric`,
    [input.workspaceId, input.projectId, input.canvasId, runId, allowCompletedMedia, input.expectedRevision],
  );
  return rows.map(row => row.graph_text);
}

const STITCH_RETRY_MARKER = ':retry:';

function parseStitchAttemptIndex(runId: string, baseRunId: string): number | null {
  if (runId === baseRunId) return 0;
  const prefix = `${baseRunId}${STITCH_RETRY_MARKER}`;
  if (!runId.startsWith(prefix)) return null;
  const suffix = runId.slice(prefix.length);
  if (!/^[1-9]\d*$/.test(suffix)) return null;
  const parsed = Number.parseInt(suffix, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function embedPathFor(projectId: string, canvasId: string): string {
  return `${OPENTV_APP_PREFIX}/projects/${encodeURIComponent(projectId)}/canvas/${encodeURIComponent(canvasId)}?cloud=1&embed=studio`;
}

function verifyInternalToken(actual: string | undefined, expected: string): boolean {
  if (!actual || !expected) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface InternalSuperAgentRoutesOptions {
  registry?: CloudShutdownRegistry;
  readonly adaptation?: PilotAdaptOptions;
  /** Secret used to sign quote preview IDs (defaults to serviceToken when omitted). */
  readonly quoteSecret?: string;
  /** Optional Redis/BullMQ transport for real-time SSE & media job dispatch. */
  readonly bus?: Transport;
  /** Optional fetch implementation used to load remote Prism workflow templates. */
  readonly fetchTemplates?: typeof fetch;
  /** Optional full Media estimator shared with `pilot/quotes.ts` for bit-for-bit preview/confirm parity (OPEND-8758). */
  readonly media?: QuoteMediaEstimator;
  /** Optional node cost estimator returning exact positive integer credits per priced node. */
  readonly estimateNodeCredits?: (
    node: { id: string; type?: string; data: Record<string, unknown> },
    actor: { workspaceId: string; memberId: string; role: string; appUserId?: string },
  ) => Promise<bigint>;
  /** Optional live cloud model catalog loader for validating authored media node models. */
  readonly listCloudModels?: (
    actor: { workspaceId: string; memberId: string; role: string; appUserId?: string },
  ) => Promise<readonly CloudCatalogModelEntry[] | undefined>;
  /** Optional storage override for S2S workspace asset ingestion and header sniffing. */
  readonly storage?: Storage;
}

export async function defaultEstimateNodeCredits(node: { type?: string; data: Record<string, unknown> }): Promise<bigint> {
  const explicit = node.data?.estimatedCredits;
  if (typeof explicit === 'number' && Number.isSafeInteger(explicit) && explicit > 0) return BigInt(explicit);
  const type = String(node.type ?? node.data?.nodeType ?? '').toLowerCase();
  if (type === 'video') {
    const dur = typeof node.data?.durationSec === 'number' && node.data.durationSec > 0 ? Math.ceil(node.data.durationSec) : 5;
    return BigInt(dur * 20);
  }
  if (type === 'image') return 15n;
  if (type === 'audio') return 10n;
  return 0n;
}

/**
 * Contract ② (`opengame-api` SuperAgent -> `opentv-api`):
 * Coarse-grained atomic internal HTTP endpoints protected by `OPENTV_SUPERAGENT_SERVICE_TOKEN`.
 * Backed directly by OpenTV PostgreSQL tables (`tv_projects`, `tv_canvases`,
 * `tv_quote_confirmations`, `tv_dag_runs`, `tv_jobs`, `tv_interactive_stories`).
 */
export function internalSuperAgentRoutes(
  db: Pool,
  serviceToken: string,
  options: InternalSuperAgentRoutesOptions = {},
) {
  const app = new Hono();
  const quoteSecret = options.quoteSecret || serviceToken;
  const estimateCredits: NonNullable<InternalSuperAgentRoutesOptions['estimateNodeCredits']> =
    options.estimateNodeCredits
    ?? (async () => {
      throw new Denied(503, 'PRICING_UNAVAILABLE');
    });
  let sharedBus: Transport | undefined = options.bus;
  const getBus = (): Transport | null => {
    if (sharedBus) return sharedBus;
    if (!process.env.REDIS_URL) return null;
    try {
      sharedBus = transport(process.env);
      const opened = sharedBus;
      options.registry?.register('resources', () => opened.close());
      return sharedBus;
    } catch {
      // fail-open: Redis transport unavailable; authoring still succeeds in Postgres
      return null;
    }
  };

  app.use('*', async (c, next) => {
    if (!verifyInternalToken(c.req.header(INTERNAL_SERVICE_TOKEN_HEADER), serviceToken)) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    await next();
  });

  const templateCloudMedia = options.listCloudModels
    ? {
        catalog: async (actor: WorkspaceActor): Promise<CloudCatalogModelEntry[]> => {
          const list = await options.listCloudModels!({
            workspaceId: actor.workspaceId,
            memberId: actor.memberId,
            role: actor.role ?? 'editor',
            ...(actor.appUserId ? { appUserId: actor.appUserId } : {}),
          });
          return list ? [...list] : [];
        },
      }
    : undefined;
  const workflowTemplateCatalog = createCloudTemplateCatalog(options.fetchTemplates, templateCloudMedia);

  app.get('/health', c => c.json({ ok: true, service: 'opentv-api' }));

  // 0. List built-in/community workflow templates and interactive story templates
  app.get('/templates', async c => {
    const workspaceId = c.req.query('workspaceId') || c.req.header('x-od-workspace-id') || '';
    if (workspaceId && !workspaceIdStr.safeParse(workspaceId).success) {
      return c.json({ error: 'invalid_workspace' }, 400);
    }
    const locale = c.req.query('locale')?.trim() || undefined;
    const rawQuery = (c.req.query('query') ?? c.req.query('q') ?? '').trim().toLowerCase();
    const kindFilter = c.req.query('kind')?.trim().toLowerCase();
    const categoryFilter = c.req.query('category')?.trim().toLowerCase();

    const workflowTemplates = await workflowTemplateCatalog(locale);
    type InternalTemplateEntry = {
      id: string;
      name: string;
      description?: string;
      category?: string;
      aspectRatio?: string;
      nodeCount?: number;
      kind: 'workflow' | 'interactive';
      searchText: string;
    };

    const entries: InternalTemplateEntry[] = [];
    if (!kindFilter || kindFilter === 'workflow') {
      for (const tpl of workflowTemplates) {
        const nodeHints = (tpl.nodes ?? [])
          .flatMap(node => [node.data?.label, node.data?.prompt])
          .filter((value): value is string => typeof value === 'string' && value.trim().length > 0);
        entries.push({
          id: tpl.id,
          name: tpl.name,
          ...(tpl.description ? { description: tpl.description } : {}),
          ...(tpl.category ? { category: tpl.category } : {}),
          ...(tpl.aspectRatio ? { aspectRatio: tpl.aspectRatio } : {}),
          nodeCount: tpl.nodeCount ?? tpl.nodes.length,
          kind: 'workflow',
          searchText: [
            tpl.id,
            tpl.name,
            tpl.description ?? '',
            tpl.category ?? '',
            tpl.aspectRatio ?? '',
            ...(tpl.tags ?? []),
            ...nodeHints,
            'workflow',
          ]
            .join(' ')
            .toLowerCase(),
        });
      }
    }
    if (!kindFilter || kindFilter === 'interactive') {
      for (const tpl of INTERACTIVE_TEMPLATES) {
        entries.push({
          id: tpl.id,
          name: tpl.title,
          ...(tpl.description ? { description: tpl.description } : {}),
          ...(tpl.category ? { category: tpl.category } : {}),
          ...(tpl.aspectRatio ? { aspectRatio: tpl.aspectRatio } : {}),
          nodeCount: tpl.nodeCount,
          kind: 'interactive',
          searchText: [
            tpl.id,
            tpl.title,
            tpl.subtitle ?? '',
            tpl.description ?? '',
            tpl.category ?? '',
            tpl.aspectRatio ?? '',
            ...(tpl.tags ?? []),
            'interactive',
          ]
            .join(' ')
            .toLowerCase(),
        });
      }
    }

    const queryTokens = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];
    const filtered = entries.filter(entry => {
      if (categoryFilter && (entry.category ?? '').toLowerCase() !== categoryFilter) {
        return false;
      }
      if (queryTokens.length > 0 && !queryTokens.every(token => entry.searchText.includes(token))) {
        return false;
      }
      return true;
    });

    return c.json({
      templates: filtered.map(({ searchText: _searchText, ...item }) => item),
    });
  });

  // 0b. Read-only live model capability hints for deterministic canvas auditing
  app.get('/models', async c => {
    const workspaceId = c.req.query('workspaceId') || c.req.header('x-od-workspace-id') || '';
    if (workspaceId && !workspaceIdStr.safeParse(workspaceId).success) {
      return c.json({ error: 'invalid_workspace' }, 400);
    }
    const loadCatalog = options.listCloudModels ?? options.media?.catalog;
    if (!loadCatalog) {
      return c.json({ models: [] } satisfies TvInternalModelCapabilitiesResponse);
    }
    const memberId = c.req.header('x-od-member-id')?.trim() || 'system';
    const role = c.req.header('x-od-member-role')?.trim() || 'editor';
    const appUserId = c.req.header('x-od-app-user-id')?.trim() || '';
    const catalog = await loadCatalog({
      workspaceId,
      memberId,
      role,
      appUserId,
      writable: false,
    });
    const models: TvInternalModelCapabilityHint[] = [];
    for (const entry of catalog ?? []) {
      if (entry.modality !== 'image' && entry.modality !== 'video' && entry.modality !== 'audio') continue;
      const maxInputImages = entry.capabilities?.maxInputImages;
      const supportedDurations = entry.capabilities?.durations;
      const supportsImageReference =
        entry.modality === 'image'
          ? entry.capabilities?.edits === false || maxInputImages === 0
            ? false
            : entry.capabilities?.edits === true || (typeof maxInputImages === 'number' && maxInputImages > 0)
              ? true
              : undefined
          : undefined;
      const supportsFirstLastFrame =
        entry.modality === 'video'
          ? entry.supportedModes?.includes('first-last-frame')
            ? true
            : typeof maxInputImages === 'number' && maxInputImages < 2
              ? false
              : undefined
          : undefined;
      models.push({
        id: entry.id,
        modality: entry.modality,
        ...(entry.audioSubKind ? { audioSubKind: entry.audioSubKind } : {}),
        ...(entry.supportedModes?.length ? { supportedModes: entry.supportedModes } : {}),
        ...(maxInputImages !== undefined ? { maxInputImages } : {}),
        ...(supportedDurations?.length ? { supportedDurations } : {}),
        ...(supportsImageReference !== undefined ? { supportsImageReference } : {}),
        ...(supportsFirstLastFrame !== undefined ? { supportsFirstLastFrame } : {}),
      });
    }
    return c.json({ models } satisfies TvInternalModelCapabilitiesResponse);
  });

  // 1. List TV projects + primary canvas metadata
  app.get('/projects', async c => {
    const resolved = resolveInternalScope(c);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;
    const rawLimit = Number(c.req.query('limit') ?? '50');
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.floor(rawLimit))) : 50;
    const { rows } = await db.query<{
      project_id: string;
      title: string;
      created_at: Date;
      canvas_id: string | null;
      graph: TvCanvasGraphDocument | null;
      revision: string | null;
    }>(
      `SELECT p.project_id, p.title, p.created_at, c.canvas_id, c.graph, c.revision::text
       FROM tv_projects p
       LEFT JOIN LATERAL (
         SELECT canvas_id, graph, revision FROM tv_canvases
         WHERE workspace_id = p.workspace_id AND project_id = p.project_id
         ORDER BY CASE WHEN jsonb_typeof(graph->'nodes') = 'array' THEN jsonb_array_length(graph->'nodes') ELSE 0 END DESC, revision DESC, canvas_id ASC
         LIMIT 1
       ) c ON true
       WHERE p.workspace_id = $1 AND p.project_id <> 'adapt-studio'
         AND ${tvProjectReadableSql('p.', '$3', '$4')}
       ORDER BY p.created_at DESC, p.project_id
       LIMIT $2`,
      [scope.workspaceId, limit, scope.workspaceType, scope.memberId],
    );
    const projects: TvInternalProjectListItem[] = rows.map(row => {
      const canvasId = row.canvas_id ?? 'default';
      const nodes = Array.isArray(row.graph?.nodes) ? row.graph.nodes : [];
      const edges = Array.isArray(row.graph?.edges) ? row.graph.edges : [];
      return {
        projectId: row.project_id,
        canvasId,
        name: row.title,
        revision: row.revision ?? '1',
        ...(typeof row.graph?.aspectRatio === 'string' ? { aspectRatio: row.graph.aspectRatio } : {}),
        nodeCount: nodes.length,
        edgeCount: edges.length,
        updatedAt: row.created_at instanceof Date ? row.created_at.toISOString() : undefined,
        embedPath: embedPathFor(row.project_id, canvasId),
      };
    });
    return c.json({ projects, nextCursor: null });
  });

  // 2. Create project + initial canvas in a single initial DB write (optionally from templateId)
  app.post('/canvases', async c => {
    const parsed = createCanvasSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json(invalidInputBody(parsed.error), 400);
    const { requestId, workspaceId, workspaceType, memberId, name, aspectRatio, initialPrompt, scenario, referenceUrl, templateId, locale } =
      parsed.data;
    const resolvedScope = resolveInternalScope(c, { workspaceId, memberId, workspaceType });
    if (!resolvedScope.ok) return c.json({ error: resolvedScope.error }, resolvedScope.status);
    if (!resolvedScope.scope.writable) return c.json({ error: 'FORBIDDEN' }, 403);
    const trimmedPrompt = initialPrompt?.trim();
    const trimmedRefUrl = referenceUrl?.trim();

    if (trimmedRefUrl && isSocialBlockedUrl(trimmedRefUrl)) {
      return c.json(
        {
          code: 'SOCIAL_VIDEO_URL_UNSUPPORTED',
          error: 'Social video links cannot be scraped in cloud; upload a local MP4 file instead.',
          actionRequired: 'upload_local_mp4',
        },
        422,
      );
    }

    // Fast idempotency check before fetching remote template catalogs or downloading zip bundles.
    const replayLookup = await db.query<{ project_id: string; canvas_id: string; title: string; revision: string | null }>(
      `SELECT r.project_id, r.canvas_id, r.title, c.revision::text AS revision
       FROM tv_internal_canvas_requests r
       LEFT JOIN tv_canvases c
         ON c.workspace_id = r.workspace_id AND c.project_id = r.project_id AND c.canvas_id = r.canvas_id
       WHERE r.workspace_id = $1 AND r.request_id = $2`,
      [workspaceId, requestId],
    );
    if (replayLookup.rows.length > 0) {
      const row = replayLookup.rows[0];
      return c.json(
        {
          projectId: row.project_id,
          canvasId: row.canvas_id,
          name: row.title,
          revision: String(row.revision ?? '1'),
          embedPath: embedPathFor(row.project_id, row.canvas_id),
        } satisfies TvSuperAgentCanvasSummary,
        200,
      );
    }

    let matchedWorkflowTemplate: WorkflowTemplate | undefined;
    let matchedInteractiveTemplate: (typeof INTERACTIVE_TEMPLATES)[number] | undefined;
    let extractedBundle: Awaited<ReturnType<typeof extractCloudTemplateBundle>>;
    if (templateId) {
      const templateAppUserId = c.req.header('x-od-app-user-id')?.trim() || '';
      const templateRole = c.req.header('x-od-member-role')?.trim() || 'editor';
      const templateActor: WorkspaceActor = {
        appUserId: templateAppUserId,
        memberId: resolvedScope.scope.memberId || 'super-agent',
        workspaceId,
        workspaceType: resolvedScope.scope.workspaceType,
        role: templateRole,
        writable: true,
      };
      const workflowTemplates = await workflowTemplateCatalog(locale, templateActor);
      matchedWorkflowTemplate = workflowTemplates.find(t => t.id === templateId);
      if (!matchedWorkflowTemplate) {
        matchedInteractiveTemplate = INTERACTIVE_TEMPLATES.find(t => t.id === templateId);
      }
      if (!matchedWorkflowTemplate && !matchedInteractiveTemplate) {
        return c.json(
          {
            error: 'TEMPLATE_NOT_FOUND',
            code: 'TEMPLATE_NOT_FOUND',
            message: `Template "${templateId}" was not found in workflow or interactive template catalogs.`,
          },
          404,
        );
      }
      if (matchedWorkflowTemplate?.bundleUrl) {
        try {
          const rawExtracted = await extractCloudTemplateBundle(
            matchedWorkflowTemplate,
            name || matchedWorkflowTemplate.name,
            options.fetchTemplates,
          );
          if (rawExtracted) {
            const liveCatalog = options.listCloudModels
              ? await options.listCloudModels({
                  workspaceId,
                  memberId: templateActor.memberId,
                  role: templateActor.role,
                  ...(templateAppUserId ? { appUserId: templateAppUserId } : {}),
                }).catch(() => undefined)
              : undefined;
            extractedBundle = {
              ...rawExtracted,
              canvases: rawExtracted.canvases.map(doc => ({
                ...doc,
                nodes: adaptCanvasNodesForCloud(doc.nodes, liveCatalog, process.env, { fallbackUnknownModels: true }),
              })),
            };
          }
        } catch {
          // fail-open: fall back to inline template nodes when remote bundle cannot be fetched
          extractedBundle = undefined;
        }
      }
    }

    const result = await transaction(db, async client => {
      // Serialize concurrent retries for the same (workspaceId, requestId).
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [workspaceId, requestId]);
      const existing = await client.query<{ project_id: string; canvas_id: string; title: string }>(
        `SELECT project_id, canvas_id, title FROM tv_internal_canvas_requests
         WHERE workspace_id = $1 AND request_id = $2`,
        [workspaceId, requestId],
      );
      if (existing.rows.length > 0) {
        const row = existing.rows[0];
        const revRow = await client.query<{ revision: string }>(
          `SELECT revision::text FROM tv_canvases WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3`,
          [workspaceId, row.project_id, row.canvas_id],
        );
        return {
          replayed: true,
          projectId: row.project_id,
          canvasId: row.canvas_id,
          title: row.title,
          revision: String(revRow.rows[0]?.revision ?? '1'),
        };
      }

      const createdProject = await createProject(
        client,
        workspaceId,
        resolvedScope.scope.memberId || 'super-agent',
        name,
        resolvedScope.scope.workspaceType,
      );
      let initialNodes: Array<Record<string, unknown>> = [];
      let initialEdges: Array<Record<string, unknown>> = [];
      const nodePositions: Record<string, { x: number; y: number }> = {};

      if (matchedWorkflowTemplate) {
        const sourceCanvas = extractedBundle?.canvases[0];
        const rawNodes = sourceCanvas?.nodes ?? matchedWorkflowTemplate.nodes ?? [];
        const rawEdges = sourceCanvas?.edges ?? matchedWorkflowTemplate.edges ?? [];
        const normalized = normalizeAuthorGraph({
          nodes: rawNodes.map((rawNode, idx) => {
            const cleanData = { ...(rawNode.data as Record<string, unknown>) };
            delete cleanData.lastJobId;
            delete cleanData.errorMessage;
            delete cleanData.uploadState;
            const pos =
              rawNode.position && Number.isFinite(rawNode.position.x) && Number.isFinite(rawNode.position.y)
                ? { x: rawNode.position.x, y: rawNode.position.y }
                : { x: 120 + (idx % 4) * 420, y: 120 + Math.floor(idx / 4) * 320 };
            return {
              ...rawNode,
              position: pos,
              data: cleanData,
            };
          }),
          edges: rawEdges as TvCanvasGraphDocument['edges'],
        });
        initialNodes = normalized.nodes as unknown as Array<Record<string, unknown>>;
        initialEdges = normalized.edges as unknown as Array<Record<string, unknown>>;
        for (const node of normalized.nodes) {
          if (node.position) {
            nodePositions[node.id] = { x: node.position.x, y: node.position.y };
          }
        }
      } else if (trimmedPrompt || trimmedRefUrl) {
        const nodeId = 'node-initial-prompt';
        initialNodes.push({
          id: nodeId,
          type: 'text',
          position: { x: 160, y: 160 },
          data: {
            label: 'Initial Brief',
            ...(trimmedPrompt ? { prompt: trimmedPrompt } : {}),
            ...(trimmedRefUrl ? { referenceUrl: trimmedRefUrl } : {}),
          },
        });
        nodePositions[nodeId] = { x: 160, y: 160 };
      }

      const resolvedAspectRatio =
        aspectRatio ?? matchedWorkflowTemplate?.aspectRatio ?? matchedInteractiveTemplate?.aspectRatio;
      const resolvedScenario =
        scenario ?? (matchedInteractiveTemplate ? 'interactive-drama' : undefined);
      const initialGraph = {
        name: matchedWorkflowTemplate?.name || 'Canvas 1',
        ...(resolvedAspectRatio ? { aspectRatio: resolvedAspectRatio } : {}),
        ...(resolvedScenario ? { scenario: resolvedScenario } : {}),
        ...(trimmedRefUrl ? { referenceUrl: trimmedRefUrl } : {}),
        ...(templateId ? { templateId } : {}),
        nodes: initialNodes,
        edges: initialEdges,
      };
      const canvasId = randomUUID();
      const { rows: [createdCanvas] } = await client.query<{ id: string; revision: string }>(
        `INSERT INTO tv_canvases(workspace_id, project_id, canvas_id, graph, node_positions)
         VALUES ($1, $2, $3, $4::jsonb, $5::jsonb)
         RETURNING ${canvasFields}`,
        [workspaceId, createdProject.id, canvasId, JSON.stringify(initialGraph), JSON.stringify(nodePositions)],
      );

      let createdStoryId: string | undefined;
      if (matchedInteractiveTemplate) {
        const storyAspect: StoryAspectRatio | undefined =
          resolvedAspectRatio === '9:16' || resolvedAspectRatio === '16:9' ? resolvedAspectRatio : undefined;
        const generatedStory = createInteractiveStory(createdProject.id, {
          mode: 'template',
          templateId: matchedInteractiveTemplate.id,
          title: name,
          ...(storyAspect ? { aspectRatio: storyAspect } : {}),
          sourceCanvasId: createdCanvas.id,
        });
        const savedStory = await saveInteractiveStory(client, workspaceId, storySchema.parse(generatedStory));
        createdStoryId = savedStory.id;
      }

      await client.query(
        `INSERT INTO tv_internal_canvas_requests (workspace_id, request_id, project_id, canvas_id, title)
         VALUES ($1, $2, $3, $4, $5)`,
        [workspaceId, requestId, createdProject.id, createdCanvas.id, createdProject.title],
      );

      return {
        replayed: false,
        projectId: createdProject.id,
        canvasId: createdCanvas.id,
        title: createdProject.title,
        revision: String(createdCanvas.revision ?? '1'),
        ...(templateId ? { templateId } : {}),
        ...(createdStoryId ? { storyId: createdStoryId } : {}),
      };
    });

    if (!result.replayed) {
      const headerAppUserId = c.req.header('x-od-app-user-id')?.trim();
      trackOpenTvWorkCreated(
        {
          accountId: headerAppUserId || resolvedScope.scope.memberId || null,
          workspaceId,
          workspaceType: resolvedScope.scope.workspaceType,
        },
        {
          workId: result.projectId,
          createMode: result.templateId ? 'template' : 'brief',
          ...(result.templateId ? { templateId: result.templateId } : {}),
          caller: 'own_agent',
        },
      );
    }

    const summary: TvSuperAgentCanvasSummary & { templateId?: string; storyId?: string } = {
      projectId: result.projectId,
      canvasId: result.canvasId,
      name: result.title,
      revision: result.revision,
      embedPath: embedPathFor(result.projectId, result.canvasId),
      ...('templateId' in result && result.templateId ? { templateId: result.templateId } : {}),
      ...('storyId' in result && result.storyId ? { storyId: result.storyId } : {}),
    };
    return c.json(summary, result.replayed ? 200 : 201);
  });

  // 3. Update project metadata (title and/or aspectRatio)
  app.patch('/projects/:projectId', async c => {
    const projectId = c.req.param('projectId');
    const parsed = updateProjectSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json(invalidInputBody(parsed.error), 400);
    if (!parsed.data.title && !parsed.data.aspectRatio) {
      return c.json({ error: 'invalid_input', message: 'Provide at least title or aspectRatio.' }, 400);
    }
    const resolved = resolveInternalScope(c, parsed.data);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;
    const updated = await transaction(db, async client => {
      const access = await checkInternalProjectAccess(client, scope, projectId, 'write');
      if (!access.ok) return access;
      const projRes = parsed.data.title
        ? await client.query<{ project_id: string; title: string }>(
            `UPDATE tv_projects SET title = $3 WHERE workspace_id = $1 AND project_id = $2 RETURNING project_id, title`,
            [parsed.data.workspaceId, projectId, parsed.data.title],
          )
        : await client.query<{ project_id: string; title: string }>(
            `SELECT project_id, title FROM tv_projects WHERE workspace_id = $1 AND project_id = $2`,
            [parsed.data.workspaceId, projectId],
          );
      if (!projRes.rows.length) return { ok: false as const, status: 404 as const, body: { error: 'PROJECT_NOT_FOUND' } };

      let revision: string | undefined;
      if (parsed.data.aspectRatio) {
        const canvasRes = await client.query<{ canvas_id?: string; revision?: string }>(
          `UPDATE tv_canvases
           SET graph = jsonb_set(COALESCE(graph, '{}'::jsonb), '{aspectRatio}', to_jsonb($3::text), true)
           WHERE workspace_id = $1 AND project_id = $2 AND ($4::text IS NULL OR canvas_id = $4)
           RETURNING canvas_id, revision::text`,
          [parsed.data.workspaceId, projectId, parsed.data.aspectRatio, parsed.data.canvasId ?? null],
        );
        revision = canvasRes.rows[0]?.revision ? String(canvasRes.rows[0].revision) : undefined;
      }

      return {
        ok: true as const,
        body: {
          projectId: projRes.rows[0].project_id,
          name: projRes.rows[0].title,
          ...(parsed.data.aspectRatio ? { aspectRatio: parsed.data.aspectRatio } : {}),
          ...(revision ? { revision } : {}),
        },
      };
    });
    if (!updated.ok) return c.json(updated.body, updated.status);
    return c.json(updated.body);
  });

  // 4. Read project canvas (supports optional canvasId; returns graph + active job / quote hints)
  app.get('/projects/:projectId/canvas', async c => {
    const projectId = c.req.param('projectId');
    const resolved = resolveInternalScope(c);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;
    const workspaceId = scope.workspaceId;
    const requestedCanvasId = c.req.query('canvasId');

    const proj = await db.query<{ title: string }>(
      `SELECT title FROM tv_projects p
       WHERE p.workspace_id = $1 AND p.project_id = $2
         AND ${tvProjectReadableSql('p.', '$3', '$4')}`,
      [workspaceId, projectId, scope.workspaceType, scope.memberId],
    );
    if (!proj.rowCount) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);

    let canvasId = requestedCanvasId ?? '';
    let graph: TvCanvasGraphDocument | undefined;
    let rawGraphText: string | undefined;
    let revision = '1';

    if (canvasId) {
      const { rows } = await db.query<{
        canvas_id?: string;
        graph: TvCanvasGraphDocument;
        graph_text?: string;
        revision: string;
      }>(
        `SELECT canvas_id, graph, graph::text AS graph_text, revision::text FROM tv_canvases
         WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3`,
        [workspaceId, projectId, canvasId],
      );
      if (!rows.length) return c.json({ error: 'CANVAS_NOT_FOUND' }, 404);
      graph = (rows[0].graph ?? { nodes: [], edges: [] }) as TvCanvasGraphDocument;
      rawGraphText = typeof rows[0].graph_text === 'string' ? rows[0].graph_text : undefined;
      revision = String(rows[0].revision);
    } else {
      const { rows } = await db.query<{
        canvas_id: string;
        graph: TvCanvasGraphDocument;
        graph_text?: string;
        revision: string;
      }>(
        `SELECT canvas_id, graph, graph::text AS graph_text, revision::text FROM tv_canvases
         WHERE workspace_id = $1 AND project_id = $2
         ORDER BY CASE WHEN jsonb_typeof(graph->'nodes') = 'array' THEN jsonb_array_length(graph->'nodes') ELSE 0 END DESC, revision DESC, canvas_id ASC
         LIMIT 1`,
        [workspaceId, projectId],
      );
      if (!rows.length) return c.json({ error: 'CANVAS_NOT_FOUND' }, 404);
      canvasId = rows[0].canvas_id;
      graph = rows[0].graph ?? { nodes: [], edges: [] };
      rawGraphText = typeof rows[0].graph_text === 'string' ? rows[0].graph_text : undefined;
      revision = rows[0].revision;
    }

    const [activeJobsRes, quoteRes] = await Promise.all([
      db.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id)
         WHERE r.workspace_id = $1 AND r.project_id = $2 AND r.canvas_id = $3
           AND j.status IN ('queued', 'running', 'submitting', 'cancelling')`,
        [workspaceId, projectId, canvasId],
      ),
      db.query<{ quote_id: string }>(
        `SELECT quote_id FROM tv_quote_confirmations
         WHERE workspace_id = $1 AND project_id = $2 AND revoked_at IS NULL AND expires_at > clock_timestamp()
         ORDER BY confirmed_at DESC LIMIT 1`,
        [workspaceId, projectId],
      ),
    ]);

    const record: TvInternalCanvasRecord = {
      projectId,
      canvasId,
      name: proj.rows[0].title,
      revision,
      ...(typeof graph.aspectRatio === 'string' ? { aspectRatio: graph.aspectRatio } : {}),
      graph: {
        nodes: Array.isArray(graph.nodes) ? graph.nodes : [],
        edges: Array.isArray(graph.edges) ? graph.edges : [],
        ...(graph.aspectRatio ? { aspectRatio: graph.aspectRatio } : {}),
        ...(graph.targetDurationSec !== undefined ? { targetDurationSec: graph.targetDurationSec } : {}),
        ...(graph.maxDurationSec !== undefined ? { maxDurationSec: graph.maxDurationSec } : {}),
        ...(graph.consistencyLock ? { consistencyLock: graph.consistencyLock } : {}),
      },
      ...(rawGraphText !== undefined ? { rawGraphText } : {}),
      ...(quoteRes.rows[0]?.quote_id ? { pendingQuoteId: quoteRes.rows[0].quote_id } : {}),
      activeJobs: Number(activeJobsRes.rows[0]?.cnt ?? '0'),
      embedPath: embedPathFor(projectId, canvasId),
    };
    return c.json(record);
  });

  // 4b. Read generated canvas node media outputs with signed URLs for SuperAgent review (OPEND-8746)
  app.get('/projects/:projectId/canvas/outputs', async c => {
    const projectId = c.req.param('projectId');
    const resolved = resolveInternalScope(c);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;
    const workspaceId = scope.workspaceId;
    const requestedCanvasId = c.req.query('canvasId');
    const rawNodeIds = c.req.query('nodeIds') || c.req.query('nodeId') || '';
    const filterNodeIds = new Set(
      rawNodeIds
        .split(',')
        .map(s => s.trim())
        .filter(Boolean),
    );

    const proj = await db.query<{ title: string }>(
      `SELECT title FROM tv_projects p
       WHERE p.workspace_id = $1 AND p.project_id = $2
         AND ${tvProjectReadableSql('p.', '$3', '$4')}`,
      [workspaceId, projectId, scope.workspaceType, scope.memberId],
    );
    if (!proj.rowCount) return c.json({ error: 'PROJECT_NOT_FOUND' }, 404);

    const canvasRows = requestedCanvasId
      ? (await db.query<{ canvas_id: string; graph: TvCanvasGraphDocument; revision: string }>(
          `SELECT canvas_id, graph, revision::text FROM tv_canvases
           WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3`,
          [workspaceId, projectId, requestedCanvasId],
        )).rows
      : (await db.query<{ canvas_id: string; graph: TvCanvasGraphDocument; revision: string }>(
          `SELECT canvas_id, graph, revision::text FROM tv_canvases
           WHERE workspace_id = $1 AND project_id = $2
           ORDER BY CASE WHEN jsonb_typeof(graph->'nodes') = 'array' THEN jsonb_array_length(graph->'nodes') ELSE 0 END DESC, revision DESC, canvas_id ASC
           LIMIT 1`,
          [workspaceId, projectId],
        )).rows;
    if (!canvasRows.length) return c.json({ error: 'CANVAS_NOT_FOUND' }, 404);
    const { canvas_id: canvasId, graph, revision } = canvasRows[0];
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];

    // Load project asset blob keys once so we can sign accessible short-lived URLs.
    const assetRows = await db.query<{
      asset_id: string;
      s3_key: string | null;
      remote_cdn_url: string | null;
      size_bytes: string | null;
    }>(
      `SELECT a.asset_id, b.s3_key, a.remote_cdn_url, b.size_bytes::text
       FROM tv_project_assets a
       LEFT JOIN tv_workspace_blobs b ON b.workspace_id = a.workspace_id AND b.sha256 = a.blob_sha256
       WHERE a.workspace_id = $1 AND a.project_id = $2`,
      [workspaceId, projectId],
    );
    const assetMap = new Map<string, { s3Key?: string; remoteUrl?: string; sizeBytes?: number }>();
    for (const row of assetRows.rows) {
      const sizeBytes = row.size_bytes ? Number(row.size_bytes) : undefined;
      const entry = {
        ...(row.s3_key ? { s3Key: row.s3_key } : {}),
        ...(row.remote_cdn_url ? { remoteUrl: row.remote_cdn_url } : {}),
        ...(Number.isFinite(sizeBytes) ? { sizeBytes } : {}),
      };
      assetMap.set(row.asset_id, entry);
      const stripped = row.asset_id.replace(/\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|m4a|aac|ogg)$/i, '');
      if (stripped && !assetMap.has(stripped)) assetMap.set(stripped, entry);
    }

    const outputs: TvInternalNodeOutputSummary[] = [];
    for (const node of nodes) {
      if (filterNodeIds.size > 0 && !filterNodeIds.has(node.id)) continue;
      const data = (node.data && typeof node.data === 'object' ? node.data : {}) as Record<string, unknown>;
      const type = String(node.type ?? data.nodeType ?? 'node').trim().toLowerCase();
      const status = typeof data.status === 'string' && data.status.trim() ? data.status.trim() : 'idle';
      const rawAssets = Array.isArray(data.outputAssets) ? data.outputAssets : [];
      const outputText = typeof data.outputText === 'string' && data.outputText.trim()
        ? data.outputText.trim().slice(0, 1000)
        : undefined;
      const errorCode = typeof data.errorCode === 'string' && data.errorCode.trim() ? data.errorCode.trim() : undefined;
      const errorMessage = typeof data.errorMessage === 'string' && data.errorMessage.trim() ? data.errorMessage.trim() : undefined;

      if (filterNodeIds.size === 0 && rawAssets.length === 0 && !outputText && !errorCode && status !== 'error') {
        continue;
      }

      const assets: TvInternalNodeOutputAsset[] = [];
      for (const rawItem of rawAssets) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const rec = rawItem as Record<string, unknown>;
        const assetId = String(rec.id ?? rec.assetId ?? rec.relativePath ?? '').trim();
        if (!assetId) continue;
        const stripped = assetId.replace(/\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|m4a|aac|ogg)$/i, '');
        const relPath = typeof rec.relativePath === 'string' ? rec.relativePath.trim() : undefined;
        const meta = assetMap.get(assetId) ?? assetMap.get(stripped) ?? (relPath ? assetMap.get(relPath) : undefined);
        let url: string | undefined = meta?.remoteUrl;
        if (!url && meta?.s3Key && options.storage) {
          try {
            url = await options.storage.signGet(meta.s3Key);
          } catch {
            // fail-open: still return asset metadata even if signing fails
          }
        }
        assets.push({
          assetId,
          kind: typeof rec.kind === 'string' && rec.kind.trim() ? rec.kind.trim() : type,
          ...(typeof rec.name === 'string' && rec.name.trim() ? { name: rec.name.trim() } : {}),
          ...(relPath ? { relativePath: relPath } : {}),
          ...(url ? { url } : {}),
          ...(meta?.sizeBytes !== undefined ? { sizeBytes: meta.sizeBytes } : {}),
        });
      }

      outputs.push({
        nodeId: node.id,
        ...(typeof data.label === 'string' && data.label.trim() ? { label: data.label.trim() } : {}),
        type,
        status,
        ...(typeof data.model === 'string' && data.model.trim() ? { model: data.model.trim() } : {}),
        ...(typeof data.aspectRatio === 'string' && data.aspectRatio.trim() ? { aspectRatio: data.aspectRatio.trim() } : {}),
        ...(errorCode ? { errorCode } : {}),
        ...(errorMessage ? { errorMessage } : {}),
        ...(outputText ? { outputText } : {}),
        assets,
      });
    }

    const response: TvInternalCanvasOutputsResponse = {
      projectId,
      canvasId,
      revision,
      outputs,
    };
    return c.json(response);
  });

  // 5. Batch DAG graph authoring with CAS revision lock and AI output-slot write protection
  app.post('/projects/:projectId/canvas/author', async c => {
    const rawBody = await c.req.json().catch(() => null);
    // Check raw payload before any normalization so flat forbidden keys cannot bypass validation.
    const rawBadKey =
      rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
        ? hasForbiddenOutputWrites(rawBody as Record<string, unknown>)
        : null;
    if (rawBadKey) return c.json({ error: 'TV_OUTPUT_SLOT_WRITE_FORBIDDEN', field: rawBadKey }, 400);

    const parsed = authorRequestSchema.safeParse(preprocessAuthorRequestBody(rawBody));
    if (!parsed.success) return c.json(invalidInputBody(parsed.error), 400);
    const input = parsed.data;
    const resolved = resolveInternalScope(c, input);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;

    // Defense-in-depth: forbid AI media output slot writes at the OpenTV service layer too.
    if (input.graph) {
      for (const node of input.graph.nodes) {
        const badKey = hasForbiddenOutputWrites(node);
        if (badKey) return c.json({ error: 'TV_OUTPUT_SLOT_WRITE_FORBIDDEN', field: badKey }, 400);
      }
    }
    for (const op of input.operations ?? []) {
      const badKey = hasForbiddenOutputWrites(op.node) ?? hasForbiddenOutputWrites(op.data);
      if (badKey) return c.json({ error: 'TV_OUTPUT_SLOT_WRITE_FORBIDDEN', field: badKey }, 400);
      if (op.graph) {
        for (const node of op.graph.nodes) {
          const nestedBad = hasForbiddenOutputWrites(node);
          if (nestedBad) return c.json({ error: 'TV_OUTPUT_SLOT_WRITE_FORBIDDEN', field: nestedBad }, 400);
        }
      }
    }

    const touchedModelNodeIds = collectTouchedModelNodeIds(input);
    const shouldCheckCatalog = touchedModelNodeIds === undefined || touchedModelNodeIds.size > 0;
    const authorAppUserId = c.req.header('x-od-app-user-id')?.trim() || undefined;
    const liveCatalog =
      shouldCheckCatalog && options.listCloudModels
        ? await options
            .listCloudModels({
              workspaceId: input.workspaceId,
              memberId: input.memberId ?? c.req.header('x-od-member-id') ?? 'pilot',
              role: c.req.header('x-od-member-role')?.trim() || 'editor',
              ...(authorAppUserId ? { appUserId: authorAppUserId } : {}),
            })
            .catch(() => undefined)
        : undefined;

    const authored = await transaction(db, async client => {
      const access = await checkInternalProjectAccess(client, scope, input.projectId, 'write');
      if (!access.ok) return { status: access.status, body: access.body };
      const { rows } = await client.query<{
        canvas_id: string;
        graph: TvCanvasGraphDocument;
        node_positions?: Record<string, { x: number; y: number }>;
        revision: string;
      }>(
        `SELECT canvas_id, graph, node_positions, revision::text FROM tv_canvases
         WHERE workspace_id = $1 AND project_id = $2 AND ($3::text IS NULL OR canvas_id = $3)
         ORDER BY canvas_id LIMIT 1 FOR UPDATE`,
        [input.workspaceId, input.projectId, input.canvasId ?? null],
      );
      if (!rows.length) return { status: 404 as const, body: { error: 'CANVAS_NOT_FOUND' } };
      const current = rows[0];
      if (current.revision !== input.expectedRevision) {
        return {
          status: 409 as const,
          body: { error: 'REVISION_CONFLICT', currentRevision: current.revision },
        };
      }

      const nextPositions: Record<string, { x: number; y: number }> =
        current.node_positions && typeof current.node_positions === 'object'
          ? { ...current.node_positions }
          : {};

      const preservedCanvasName =
        typeof current.graph?.name === 'string' && current.graph.name.trim()
          ? current.graph.name.trim()
          : 'Canvas 1';

      let nextGraph: TvCanvasGraphDocument = input.graph
        ? {
            name: preservedCanvasName,
            ...(current.graph?.aspectRatio && !input.graph.aspectRatio ? { aspectRatio: current.graph.aspectRatio } : {}),
            ...input.graph,
            nodes: assignDefaultDagPositions(
              preserveServerNodeOutputs(
                current.graph?.nodes,
                input.graph.nodes.map(n => ensureNodeLabel(n)),
              ),
              input.graph.edges,
            ),
            edges: [...input.graph.edges],
          }
        : {
            ...(current.graph ?? {}),
            nodes: Array.isArray(current.graph?.nodes) ? [...current.graph.nodes] : [],
            edges: Array.isArray(current.graph?.edges) ? [...current.graph.edges] : [],
          };

      if (input.graph) {
        for (const k of Object.keys(nextPositions)) delete nextPositions[k];
        for (const n of nextGraph.nodes) {
          if (n.position) nextPositions[n.id] = { x: n.position.x, y: n.position.y };
        }
      }

      for (const op of input.operations ?? []) {
        switch (op.op) {
          case 'replace_graph': {
            if (!op.graph) return { status: 400 as const, body: { error: 'INVALID_GRAPH' } };
            const prevName =
              typeof nextGraph.name === 'string' && nextGraph.name.trim()
                ? nextGraph.name.trim()
                : preservedCanvasName;
            nextGraph = {
              name: prevName,
              ...(nextGraph.aspectRatio && !op.graph.aspectRatio ? { aspectRatio: nextGraph.aspectRatio } : {}),
              ...op.graph,
              nodes: assignDefaultDagPositions(
                preserveServerNodeOutputs(
                  nextGraph.nodes,
                  op.graph.nodes.map(n => ensureNodeLabel(n)),
                ),
                op.graph.edges,
              ),
              edges: [...op.graph.edges],
            };
            for (const k of Object.keys(nextPositions)) delete nextPositions[k];
            for (const n of nextGraph.nodes) {
              if (n.position) nextPositions[n.id] = { x: n.position.x, y: n.position.y };
            }
            break;
          }
          case 'add_node': {
            if (!op.node) {
              return {
                status: 400 as const,
                body: {
                  error: 'INVALID_NODE',
                  message: 'INVALID_NODE: add_node requires node: { id, type, data: { label, prompt } }.',
                },
              };
            }
            if (nextGraph.nodes.some(n => n.id === op.node!.id)) {
              return {
                status: 409 as const,
                body: {
                  error: 'DUPLICATE_NODE',
                  nodeId: op.node.id,
                  message: `DUPLICATE_NODE: Node "${op.node.id}" already exists on canvas; use update_node to modify it instead of add_node.`,
                },
              };
            }
            const normalized = ensureNodeLabel(op.node);
            if (!normalized.position) {
              const idx = nextGraph.nodes.length;
              normalized.position = {
                x: 120 + (idx % 4) * 420,
                y: 120 + Math.floor(idx / 4) * 320,
              };
            }
            nextGraph.nodes.push(normalized);
            nextPositions[normalized.id] = { x: normalized.position.x, y: normalized.position.y };
            break;
          }
          case 'update_node': {
            if (!op.nodeId || !op.data) {
              return {
                status: 400 as const,
                body: {
                  error: 'INVALID_UPDATE',
                  message: 'INVALID_UPDATE: update_node requires nodeId and data: { label?, prompt?, ... }.',
                },
              };
            }
            const target = nextGraph.nodes.find(n => n.id === op.nodeId);
            if (!target) return { status: 404 as const, body: { error: 'NODE_NOT_FOUND', nodeId: op.nodeId } };
            target.data = normalizeNodeDataFields({ ...target.data, ...op.data }, target.id, target.type);
            if (op.node?.position) {
              target.position = op.node.position;
              nextPositions[target.id] = { x: op.node.position.x, y: op.node.position.y };
            }
            break;
          }
          case 'delete_node': {
            if (!op.nodeId) return { status: 400 as const, body: { error: 'INVALID_DELETE' } };
            if (!nextGraph.nodes.some(n => n.id === op.nodeId)) {
              return { status: 404 as const, body: { error: 'NODE_NOT_FOUND', nodeId: op.nodeId } };
            }
            nextGraph.nodes = nextGraph.nodes.filter(n => n.id !== op.nodeId);
            nextGraph.edges = nextGraph.edges.filter(e => e.source !== op.nodeId && e.target !== op.nodeId);
            delete nextPositions[op.nodeId];
            break;
          }
          case 'connect_nodes': {
            if (!op.edge) return { status: 400 as const, body: { error: 'INVALID_EDGE' } };
            const missingNodeIds = [op.edge.source, op.edge.target].filter(
              endpointId => !nextGraph.nodes.some(n => n.id === endpointId),
            );
            if (missingNodeIds.length > 0) {
              return {
                status: 404 as const,
                body: {
                  error: 'NODE_NOT_FOUND',
                  missingNodeIds,
                  message: `NODE_NOT_FOUND: connect_nodes references missing node(s): ${missingNodeIds.join(', ')}.`,
                },
              };
            }
            nextGraph.edges.push(op.edge);
            break;
          }
          case 'disconnect_nodes': {
            nextGraph.edges = nextGraph.edges.filter(e => {
              if (op.edgeId && e.id === op.edgeId) return false;
              if (op.source && op.target && e.source === op.source && e.target === op.target) return false;
              return true;
            });
            break;
          }
        }
      }

      nextGraph = normalizeAuthorGraph(nextGraph);

      const ids = new Set<string>();
      const duplicateNodeIds: string[] = [];
      for (const n of nextGraph.nodes) {
        if (ids.has(n.id)) {
          if (!duplicateNodeIds.includes(n.id)) duplicateNodeIds.push(n.id);
        } else {
          ids.add(n.id);
        }
      }
      const danglingEdges = nextGraph.edges
        .filter(e => !ids.has(e.source) || !ids.has(e.target))
        .map(e => ({
          ...(e.id ? { edgeId: e.id } : {}),
          source: e.source,
          target: e.target,
          missingNodeIds: [e.source, e.target].filter(endpointId => !ids.has(endpointId)),
        }));
      if (duplicateNodeIds.length > 0 || danglingEdges.length > 0) {
        const reasons: string[] = [];
        if (duplicateNodeIds.length > 0) {
          reasons.push(`duplicate node ID(s): ${duplicateNodeIds.join(', ')}`);
        }
        if (danglingEdges.length > 0) {
          const summary = danglingEdges
            .slice(0, 8)
            .map(e => `${e.source}->${e.target} (missing ${e.missingNodeIds.join(', ')})`)
            .join('; ');
          reasons.push(`dangling edge(s): ${summary}`);
        }
        return {
          status: 400 as const,
          body: {
            error: 'INVALID_GRAPH',
            message: `INVALID_GRAPH: ${reasons.join(' | ')}.`,
            ...(duplicateNodeIds.length > 0 ? { duplicateNodeIds } : {}),
            ...(danglingEdges.length > 0 ? { danglingEdges } : {}),
          },
        };
      }

      if (shouldCheckCatalog) {
        const modelValidation = validateAuthoredNodeModels(nextGraph.nodes, {
          liveCatalog,
          targetNodeIds: touchedModelNodeIds,
        });
        if (!modelValidation.ok) {
          const status = modelValidation.retryable === false ? (403 as const) : (400 as const);
          return {
            status,
            body: {
              error: 'UNAVAILABLE_CLOUD_MODEL',
              code: 'UNAVAILABLE_CLOUD_MODEL',
              message: modelValidation.message,
              issues: modelValidation.issues,
              invalidNodes: modelValidation.violations,
              ...(modelValidation.retryable === false ? { retryable: false } : {}),
              ...(modelValidation.unavailableModalities?.length
                ? { unavailableModalities: modelValidation.unavailableModalities }
                : {}),
              ...(modelValidation.availableModels ? { availableModels: modelValidation.availableModels } : {}),
            },
          };
        }
      }

      const updated = await client.query<{ revision: string }>(
        `UPDATE tv_canvases SET graph = $5::jsonb, node_positions = $6::jsonb
         WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3 AND revision = $4::bigint
         RETURNING revision::text`,
        [
          input.workspaceId,
          input.projectId,
          current.canvas_id,
          input.expectedRevision,
          JSON.stringify(nextGraph),
          JSON.stringify(nextPositions),
        ],
      );
      if (!updated.rowCount) {
        return { status: 409 as const, body: { error: 'REVISION_CONFLICT' } };
      }

      const response: TvInternalAuthorResponse = {
        requestId: input.requestId,
        projectId: input.projectId,
        canvasId: current.canvas_id,
        revision: updated.rows[0].revision,
        nodeCount: nextGraph.nodes.length,
        edgeCount: nextGraph.edges.length,
        embedPath: embedPathFor(input.projectId, current.canvas_id),
        graph: nextGraph,
      };
      return { status: 200 as const, body: response };
    });

    if (authored.status === 200) {
      await publishCanvasUpdated(getBus(), {
        workspaceId: input.workspaceId,
        projectId: input.projectId,
        canvasId: authored.body.canvasId,
        revision: authored.body.revision,
      });
    }

    return c.json(authored.body, authored.status);
  });

  function mapRouteError(error: unknown): {
    status: 400 | 401 | 402 | 403 | 404 | 409 | 413 | 422 | 423 | 429 | 503;
    body: Record<string, unknown>;
  } | null {
    if (error instanceof z.ZodError) {
      return { status: 400, body: invalidInputBody(error) };
    }
    if (error instanceof Denied) {
      const status = error.status;
      return {
        status,
        body: {
          error: error.message,
          code: error.message,
          ...(error.detail ? { message: error.detail } : {}),
          ...(error.missingNodeIds?.length ? { missingNodeIds: error.missingNodeIds } : {}),
          ...(error.unpricedNodeIds?.length ? { unpricedNodeIds: error.unpricedNodeIds } : {}),
        },
      };
    }
    if (error && typeof error === 'object') {
      const detail = error as { status?: number; statusCode?: number; code?: string; message?: string };
      const status = detail.status ?? detail.statusCode;
      if (
        status === 400
        || status === 401
        || status === 402
        || status === 403
        || status === 404
        || status === 409
        || status === 413
        || status === 422
        || status === 423
        || status === 429
        || status === 503
      ) {
        const code = typeof detail.code === 'string' && detail.code ? detail.code : detail.message || 'ERROR';
        return { status, body: { error: code, code } };
      }
    }
    return null;
  }

  // 6. Read-only staged quote preview (NEVER creates tv_quote_confirmations or queues jobs)
  app.post('/projects/:projectId/quotes/preview', async c => {
    const parsed = quotePreviewSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json(invalidInputBody(parsed.error), 400);
    const input = parsed.data;
    const resolved = resolveInternalScope(c, input);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const access = await checkInternalProjectAccess(db, resolved.scope, input.projectId, 'write');
    if (!access.ok) return c.json(access.body, access.status);
    const role = c.req.header('x-od-member-role')?.trim() || 'editor';
    const appUserId = c.req.header('x-od-app-user-id')?.trim() || '';

    const { rows: canvasRows } = await db.query<{
      graph: TvCanvasGraphDocument;
      graph_text?: string;
      revision: string;
    }>(
      `SELECT graph, graph::text AS graph_text, revision::text FROM tv_canvases
       WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3`,
      [input.workspaceId, input.projectId, input.canvasId],
    );
    const canvas = canvasRows[0];
    if (!canvas) return c.json({ error: 'CANVAS_NOT_FOUND' }, 404);
    if (String(canvas.revision) !== input.expectedRevision) {
      return c.json({ error: 'REVISION_CONFLICT', currentRevision: String(canvas.revision) }, 409);
    }

    const graph = (canvas.graph ?? { nodes: [], edges: [] }) as TvCanvasGraphDocument;
    const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
    const edges = Array.isArray(graph.edges) ? graph.edges : [];
    const fullCanvasGraph = {
      nodes: nodes as unknown as import('../../../../../packages/opentv-shared/types.ts').CanvasNode[],
      edges: edges as unknown as import('../../../../../packages/opentv-shared/types.ts').CanvasEdge[],
    };
    const pureEditorNodes = nodes.filter(isStrictPureEditorNode);
    const renderablePureEditorIds = new Set(
      pureEditorNodes
        .filter(
          n =>
            isRenderableEditorNode(fullCanvasGraph, n as unknown as import('../../../../../packages/opentv-shared/types.ts').CanvasNode)
            || hasNonEmptyEditorTimelineClips(n),
        )
        .map(n => n.id),
    );
    const activeJobNodeIds = await findActiveCanvasJobNodeIds(db, input.workspaceId, input.projectId, input.canvasId);

    const hasExplicitSelection = input.nodeId !== undefined || input.nodeIds !== undefined;
    const hasConflictingScope =
      input.nodeId !== undefined
      && input.nodeIds !== undefined
      && !(input.nodeIds.length === 1 && input.nodeIds[0] === input.nodeId);
    const nodeById = new Map(nodes.map(n => [n.id, n]));
    const explicitRequestedIds = !hasConflictingScope && hasExplicitSelection
      ? [...new Set(input.nodeIds !== undefined ? input.nodeIds : [input.nodeId!])].sort()
      : undefined;
    const isStitchStage = input.stage === 'stitch';
    if (isStitchStage && explicitRequestedIds?.length) {
      const billableIds = explicitRequestedIds.filter(id => {
        const found = nodeById.get(id);
        return found !== undefined && isBillableOrMediaNode(found);
      });
      if (billableIds.length > 0) {
        return c.json(
          {
            error: 'QUOTE_CONFIRMATION_REQUIRED',
            code: 'QUOTE_CONFIRMATION_REQUIRED',
            billableNodeIds: billableIds,
            message: `QUOTE_CONFIRMATION_REQUIRED: stage="stitch" strictly forbids billable or media nodes (${billableIds.join(', ')}). Quote paid nodes under their production stage instead.`,
          },
          409,
        );
      }
      const missingIds = explicitRequestedIds.filter(id => !nodeById.has(id));
      if (missingIds.length > 0) {
        return c.json(
          {
            error: 'EDITOR_NODE_NOT_FOUND',
            code: 'EDITOR_NODE_NOT_FOUND',
            missingNodeIds: missingIds,
            message: `Editor node(s) not found on canvas "${input.canvasId}": ${missingIds.join(', ')}.`,
          },
          404,
        );
      }
      const nonEditorIds = explicitRequestedIds.filter(id => {
        const found = nodeById.get(id);
        return found !== undefined && !isStrictPureEditorNode(found);
      });
      if (nonEditorIds.length > 0) {
        return c.json(
          {
            error: 'INVALID_STITCH_TARGET',
            code: 'INVALID_STITCH_TARGET',
            invalidNodeIds: nonEditorIds,
            message: `INVALID_STITCH_TARGET: Node(s) ${nonEditorIds.join(', ')} are not pure editor nodes and cannot be stitched directly.`,
          },
          400,
        );
      }
    }

    const isExplicitPureEditorsOnly =
      Boolean(explicitRequestedIds?.length)
      && explicitRequestedIds!.every(id => {
        const found = nodeById.get(id);
        return found !== undefined && isStrictPureEditorNode(found);
      });
    const isStitchStageOnly = !hasExplicitSelection && isStitchStage;

    // OPEND-8760: Pure editor quote previews (explicit editor nodeIds or stage="stitch") run at 0 credits
    // without calling AMR/estimateCredits or re-quoting completed paid nodes on the canvas.
    if (isExplicitPureEditorsOnly || isStitchStageOnly) {
      const targetEditorNodes = explicitRequestedIds
        ? explicitRequestedIds.map(id => nodeById.get(id)!)
        : [...pureEditorNodes].sort((a, b) => a.id.localeCompare(b.id));
      if (targetEditorNodes.length === 0) {
        return c.json(
          {
            error: 'NO_EDITOR_NODE',
            code: 'NO_EDITOR_NODE',
            message: `NO_EDITOR_NODE: Canvas "${input.canvasId}" has no editor node to stitch.`,
          },
          400,
        );
      }
      const readyEditors = targetEditorNodes.filter(n => renderablePureEditorIds.has(n.id));
      const disconnectedEditors = targetEditorNodes.filter(n => !renderablePureEditorIds.has(n.id));
      if (explicitRequestedIds && disconnectedEditors.length > 0) {
        return c.json(
          {
            error: 'EDITOR_NO_VIDEO_CLIPS',
            code: 'EDITOR_NO_VIDEO_CLIPS',
            unconnectedEditorNodeIds: disconnectedEditors.map(n => n.id),
            ...(readyEditors.length > 0 ? { readyEditorNodeIds: readyEditors.map(n => n.id) } : {}),
            message: `EDITOR_NO_VIDEO_CLIPS: Editor node(s) ${disconnectedEditors.map(n => n.id).join(', ')} have no wired upstream video clips or timeline clips to stitch.`,
          },
          400,
        );
      }
      if (readyEditors.length === 0) {
        return c.json(
          {
            error: 'EDITOR_NO_VIDEO_CLIPS',
            code: 'EDITOR_NO_VIDEO_CLIPS',
            unconnectedEditorNodeIds: targetEditorNodes.map(n => n.id),
            message: `EDITOR_NO_VIDEO_CLIPS: Canvas "${input.canvasId}" has no editor node with wired upstream video clips to stitch.`,
          },
          400,
        );
      }
      const editorNodeIds = readyEditors.map(n => n.id);
      const scopeKey = editorNodeIds.length === 1 ? editorNodeIds[0] : `subset:${editorNodeIds.join(',')}`;
      const inputFingerprint = computeInternalFingerprint({
        projectId: input.projectId,
        canvasId: input.canvasId,
        expectedRevision: input.expectedRevision,
        batchId: input.batchId,
        nodeId: scopeKey,
        graph,
        graphText: canvas.graph_text,
      });
      const zeroCosts = new Map<string, bigint>();
      const signature = signQuoteCard(
        quoteSecret,
        { workspaceId: input.workspaceId, memberId: input.memberId },
        inputFingerprint,
        zeroCosts,
      );
      const displayMeta = buildQuoteDisplayMetadata(nodes, []);
      const remainingUnfinishedNodeCount = countRemainingUnfinishedPricedNodes(nodes, new Set(), activeJobNodeIds);
      const card: TvInternalQuoteCard = {
        quoteId: inputFingerprint + signature,
        inputFingerprint,
        baselineCost: '0',
        baselineCostUsd: 0,
        retakeCap: '0',
        retakeCapUsd: 0,
        reservedCost: '0',
        reservedCostUsd: 0,
        confirmed: false,
        canvasId: input.canvasId,
        expectedRevision: input.expectedRevision,
        batchId: input.batchId,
        ...(editorNodeIds.length === 1 ? { nodeId: editorNodeIds[0] } : { nodeIds: editorNodeIds }),
        pricedNodeIds: [],
        totalCanvasNodeCount: displayMeta.totalCanvasNodeCount,
        remainingUnfinishedNodeCount,
        editorOnly: true,
        editorNodeIds,
        readyEditorNodeIds: editorNodeIds,
      };
      return c.json(card);
    }
    let effectiveNodeScope: string | undefined;
    let selected: typeof nodes;
    let skippedActiveNodeIds: string[] = [];
    let skippedCompletedNodeIds: string[] = [];
    try {
      const resolvedBatch = resolveQuoteBatchSelection(nodes, {
        nodeId: input.nodeId,
        nodeIds: input.nodeIds,
      });
      effectiveNodeScope = resolvedBatch.nodeScope;
      selected = resolvedBatch.selected;

      // OPEND-8697: When quoting the full canvas (no explicit nodeId/nodeIds) while some nodes are
      // already completed or in-flight, narrow to incremental unfinished nodes so a status check or
      // next-stage quote never bills already-finished/running nodes twice.
      if (!hasExplicitSelection && selected.length > 0) {
        const initialOverlap = classifyNodeOverlap(nodes, new Set(selected.map(n => n.id)), activeJobNodeIds);
        if (
          initialOverlap.unfinishedNodeIds.length > 0
          && (initialOverlap.activeNodeIds.length > 0 || initialOverlap.completedNodeIds.length > 0)
        ) {
          const narrowed = resolveQuoteBatchSelection(nodes, {
            ...(initialOverlap.unfinishedNodeIds.length === 1
              ? { nodeId: initialOverlap.unfinishedNodeIds[0] }
              : { nodeIds: initialOverlap.unfinishedNodeIds }),
          });
          effectiveNodeScope = narrowed.nodeScope;
          selected = narrowed.selected;
          skippedActiveNodeIds = initialOverlap.activeNodeIds;
          skippedCompletedNodeIds = initialOverlap.completedNodeIds;
        }
      }
    } catch (error) {
      if (error instanceof Denied && error.message === 'INVALID_BATCH') {
        let availableHint = '';
        if (error.unpricedNodeIds?.length) {
          const loadCatalog = options.listCloudModels ?? options.media?.catalog;
          const liveCatalog = loadCatalog
            ? await loadCatalog({
                workspaceId: input.workspaceId,
                memberId: input.memberId,
                role,
                appUserId,
                writable: true,
              }).catch(() => undefined)
            : undefined;
          const inspection = inspectUnpricedNodesAgainstCatalog(nodes, error.unpricedNodeIds, liveCatalog);
          if (inspection.unavailableModalities.length > 0) {
            return c.json(
              {
                error: 'UNAVAILABLE_CLOUD_MODEL',
                code: 'UNAVAILABLE_CLOUD_MODEL',
                retryable: false,
                unavailableModalities: inspection.unavailableModalities,
                ...(inspection.availableModels ? { availableModels: inspection.availableModels } : {}),
                unpricedNodeIds: error.unpricedNodeIds,
                message: `UNAVAILABLE_CLOUD_MODEL: No cloud ${inspection.unavailableModalities.join('/')} models are currently available in this workspace (unpriced nodes: ${error.unpricedNodeIds.slice(0, 12).join(', ')}). Do not retry by guessing model IDs; inform the user that cloud media generation is unavailable in this workspace.`,
              },
              403,
            );
          }
          if (inspection.availableHint) {
            availableHint = ` ${inspection.availableHint}`;
          }
        }
        const availableIds = nodes.map(
          n => `${n.id}(${n.type ?? 'node'}${hasPricedModel(n) ? `:${String(n.data.model)}` : ':no-model'})`,
        );
        const reason = error.detail
          ? `${error.detail}${availableHint} Canvas "${input.canvasId}" nodes: ${availableIds.slice(0, 12).join(', ') || 'none'}.`
          : `INVALID_BATCH: Canvas "${input.canvasId}" has no valid priced nodes.${availableHint}`;
        return c.json(
          {
            error: 'INVALID_BATCH',
            code: 'INVALID_BATCH',
            message: reason,
            ...(error.missingNodeIds?.length ? { missingNodeIds: error.missingNodeIds } : {}),
            ...(error.unpricedNodeIds?.length ? { unpricedNodeIds: error.unpricedNodeIds } : {}),
          },
          400,
        );
      }
      const mapped = mapRouteError(error);
      if (mapped) return c.json(mapped.body, mapped.status);
      throw error;
    }

    let costs: Map<string, bigint>;
    let baseline: bigint;
    let usageBilledTextNodeCount = 0;
    try {
      if (options.media) {
        const pricing = await priceSelectedCanvasNodes(
          graph,
          selected,
          options.media,
          {
            workspaceId: input.workspaceId,
            memberId: input.memberId,
            role,
            appUserId,
            writable: true,
          },
        );
        costs = pricing.costs;
        baseline = pricing.baseline;
        for (const spec of pricing.specs.values()) {
          if (spec.modality === 'text') usageBilledTextNodeCount += 1;
        }
      } else {
        const textNodeIds = new Set<string>();
        const pricing = await priceNodesWithDedup(selected, {
          getCacheKey: (node) => {
            const upstreamText = resolveAudioEstimateTextForGraph(graph, node);
            const prepared = prepareMediaEstimateSpec({
              ...node.data,
              ...(node.type ? { nodeType: node.type } : {}),
              ...(upstreamText ? { prompt: upstreamText } : {}),
            });
            if (prepared.modality === 'text') textNodeIds.add(node.id);
            const explicitEst =
              typeof node.data?.estimatedCredits === 'number' ? `#est=${node.data.estimatedCredits}` : '';
            return {
              key: `${prepared.cacheKey}${explicitEst}`,
              batchCount: prepared.batchCount,
              zeroCost: prepared.modality === 'text',
            };
          },
          estimateUnit: (node) => {
            const upstreamText = resolveAudioEstimateTextForGraph(graph, node);
            return estimateCredits(
              {
                ...node,
                data: {
                  ...node.data,
                  ...(upstreamText ? { prompt: upstreamText } : {}),
                  batchCount: 1,
                },
              },
              {
                workspaceId: input.workspaceId,
                memberId: input.memberId,
                role,
                ...(appUserId ? { appUserId } : {}),
              },
            );
          },
        });
        costs = pricing.costs;
        baseline = pricing.baseline;
        usageBilledTextNodeCount = textNodeIds.size;
      }
    } catch (error) {
      if (error instanceof NodePricingDenied) {
        return c.json(
          {
            error: error.message,
            code: error.message,
            nodeId: error.nodeId,
            model: error.model,
            message: error.detail ?? error.message,
            ...(error.requiredUsd !== undefined ? { requiredUsd: error.requiredUsd } : {}),
          },
          error.status,
        );
      }
      if (error instanceof Denied) {
        return c.json(
          {
            error: error.message,
            code: error.message,
            message: error.detail ?? error.message,
            ...(error.requiredUsd !== undefined ? { requiredUsd: error.requiredUsd } : {}),
          },
          error.status,
        );
      }
      const mapped = mapRouteError(error);
      if (mapped) return c.json(mapped.body, mapped.status);
      throw error;
    }

    const inputFingerprint = computeInternalFingerprint({
      projectId: input.projectId,
      canvasId: input.canvasId,
      expectedRevision: input.expectedRevision,
      batchId: input.batchId,
      nodeId: effectiveNodeScope,
      graph,
      graphText: canvas.graph_text,
    });
    const signature = signQuoteCard(
      quoteSecret,
      { workspaceId: input.workspaceId, memberId: input.memberId },
      inputFingerprint,
      costs,
    );

    const previewScopedIds = parseQuoteNodeScope(effectiveNodeScope);
    const displayMeta = buildQuoteDisplayMetadata(nodes, selected);
    const selectedOverlap = classifyNodeOverlap(nodes, new Set(costs.keys()), activeJobNodeIds);
    const remainingUnfinishedNodeCount = countRemainingUnfinishedPricedNodes(
      nodes,
      new Set(costs.keys()),
      activeJobNodeIds,
    );
    const allExplicitlyActive =
      hasExplicitSelection
      && selected.length > 0
      && selectedOverlap.activeNodeIds.length === selected.length;
    const allFullCanvasCovered =
      !hasExplicitSelection
      && selected.length > 0
      && selectedOverlap.unfinishedNodeIds.length === 0;
    const alreadyCovered = allFullCanvasCovered || allExplicitlyActive;
    const readyEditorNodeIds = alreadyCovered
      ? [...pureEditorNodes]
          .filter(n => renderablePureEditorIds.has(n.id))
          .sort((a, b) => a.id.localeCompare(b.id))
          .map(n => n.id)
      : [];
    const retakeCap = baseline / 5n;
    const card: TvInternalQuoteCard = {
      quoteId: inputFingerprint + signature,
      inputFingerprint,
      baselineCost: String(baseline),
      baselineCostUsd: creditsToUsd(baseline),
      retakeCap: String(retakeCap),
      retakeCapUsd: creditsToUsd(retakeCap),
      reservedCost: '0',
      reservedCostUsd: 0,
      ...(usageBilledTextNodeCount > 0 ? { usageBilledTextNodeCount } : {}),
      confirmed: false,
      canvasId: input.canvasId,
      expectedRevision: input.expectedRevision,
      batchId: input.batchId,
      ...(previewScopedIds && previewScopedIds.length === 1 ? { nodeId: previewScopedIds[0] } : {}),
      ...(previewScopedIds && previewScopedIds.length > 1 ? { nodeIds: previewScopedIds } : {}),
      pricedNodeIds: [...costs.keys()],
      totalCanvasNodeCount: displayMeta.totalCanvasNodeCount,
      remainingUnfinishedNodeCount,
      ...(displayMeta.pricedNodeLabels ? { pricedNodeLabels: displayMeta.pricedNodeLabels } : {}),
      ...(selectedOverlap.activeNodeIds.length > 0 ? { activeNodeIds: selectedOverlap.activeNodeIds } : {}),
      ...(selectedOverlap.completedNodeIds.length > 0 ? { completedNodeIds: selectedOverlap.completedNodeIds } : {}),
      ...(alreadyCovered ? { alreadyCovered: true } : {}),
      ...(readyEditorNodeIds.length > 0 ? { readyEditorNodeIds } : {}),
      ...(skippedActiveNodeIds.length > 0 ? { skippedActiveNodeIds } : {}),
      ...(skippedCompletedNodeIds.length > 0 ? { skippedCompletedNodeIds } : {}),
    };
    return c.json(card);
  });

  // 7. Read-only quote confirmation status lookup against `tv_quote_confirmations`
  app.get('/projects/:projectId/quotes/:quoteId', async c => {
    const projectId = c.req.param('projectId');
    const quoteId = c.req.param('quoteId');
    const resolved = resolveInternalScope(c);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;
    const workspaceId = scope.workspaceId;
    const memberId = scope.memberId || null;
    const access = await checkInternalProjectAccess(db, scope, projectId, 'read');
    if (!access.ok) return c.json(access.body, access.status);

    const normalizedQuoteId = /^[0-9a-f]{128}$/.test(quoteId) ? quoteId.slice(0, 64) : quoteId;
    const { rows } = await db.query<{
      quote_id: string;
      batch_id: string;
      node_id: string | null;
      input_fingerprint: string;
      baseline_cost: string;
      reserved_cost: string;
      revoked_at: Date | null;
      expires_at: Date;
      canvas_id: string | null;
      revision: string | null;
    }>(
      `SELECT q.quote_id, q.batch_id, q.node_id, q.input_fingerprint, q.baseline_cost::text, q.reserved_cost::text,
              q.revoked_at, q.expires_at, r.canvas_id, r.revision::text
       FROM tv_quote_confirmations q
       LEFT JOIN tv_dag_runs r
         ON r.workspace_id = q.workspace_id AND r.project_id = q.project_id AND r.run_id = q.execution_id
       WHERE q.workspace_id = $1 AND q.project_id = $2 AND (q.quote_id = $3 OR q.quote_id = $5)
         AND ($4::text IS NULL OR q.member_id = $4)`,
      [workspaceId, projectId, quoteId, memberId, normalizedQuoteId],
    );
    if (!rows.length) return c.json({ error: 'QUOTE_NOT_FOUND' }, 404);
    const row = rows[0];
    const baseline = BigInt(row.baseline_cost);
    const retakeCap = baseline / 5n;
    const reserved = BigInt(row.reserved_cost);
    const scopedIds = parseQuoteNodeScope(row.node_id);
    const card: TvInternalQuoteCard = {
      quoteId: row.quote_id,
      inputFingerprint: row.input_fingerprint,
      baselineCost: row.baseline_cost,
      baselineCostUsd: creditsToUsd(baseline),
      retakeCap: String(retakeCap),
      retakeCapUsd: creditsToUsd(retakeCap),
      reservedCost: row.reserved_cost,
      reservedCostUsd: creditsToUsd(reserved),
      confirmed: true,
      revoked: row.revoked_at !== null,
      expired: row.expires_at.getTime() <= Date.now(),
      canvasId: row.canvas_id ?? '',
      expectedRevision: row.revision ?? '',
      batchId: row.batch_id,
      ...(scopedIds && scopedIds.length === 1 ? { nodeId: scopedIds[0] } : {}),
      ...(scopedIds && scopedIds.length > 1 ? { nodeIds: scopedIds } : {}),
      expiresAt: row.expires_at.toISOString(),
    };
    return c.json(card);
  });

  // 8. Paid stage production execution — strictly requires human-confirmed `tv_quote_confirmations` + <=20% retake cap
  app.post('/projects/:projectId/produce', async c => {
    const parsed = produceRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json(invalidInputBody(parsed.error), 400);
    const input = parsed.data;
    const resolved = resolveInternalScope(c, input);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;
    const isRetake = input.stage === 'retake';
    if (isRetake && !input.targetNodeId) {
      return c.json({ error: 'INVALID_RETAKE', code: 'INVALID_RETAKE' }, 400);
    }

    // Read the same authorization snapshot before external lookups and again under the staging lock.
    const readConfirmed = async (client: PoolClient) => {
      const txAccess = await checkInternalProjectAccess(client, scope, input.projectId, 'write');
      if (!txAccess.ok) return { status: txAccess.status, body: txAccess.body };
      const { rows: [canvas] } = await client.query<{
        graph: TvCanvasGraphDocument;
        graph_text?: string;
        revision: string;
      }>(
        `SELECT graph, graph::text AS graph_text, revision::text FROM tv_canvases
         WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3 FOR SHARE`,
        [input.workspaceId, input.projectId, input.canvasId],
      );
      if (!canvas) return { status: 404 as const, body: { error: 'CANVAS_NOT_FOUND' } };

      const normalizedQuoteId = /^[0-9a-f]{128}$/.test(input.quoteId) ? input.quoteId.slice(0, 64) : input.quoteId;
      const quoteRes = await client.query<{
        quote_id: string;
        batch_id?: string | null;
        node_id?: string | null;
        input_fingerprint: string;
        execution_id: string;
        auth_user_id?: string | null;
        session_sha256?: string | null;
        confirmed_snapshot?: unknown;
      }>(
        `SELECT quote_id, batch_id, node_id, input_fingerprint, execution_id,
                auth_user_id, session_sha256, confirmed_snapshot
         FROM tv_quote_confirmations
         WHERE workspace_id = $1 AND project_id = $2 AND (quote_id = $3 OR quote_id = $5) AND member_id = $4
           AND revoked_at IS NULL AND expires_at > clock_timestamp()
         FOR UPDATE`,
        [input.workspaceId, input.projectId, input.quoteId, input.memberId, normalizedQuoteId],
      );
      if (!quoteRes.rowCount) {
        return { status: 409 as const, body: { error: 'QUOTE_CONFIRMATION_REQUIRED' } };
      }
      const quoteRow = quoteRes.rows[0];
      const dbQuoteId = quoteRow.quote_id ?? normalizedQuoteId;
      const nodeScope = quoteRow.node_id ?? undefined;
      const confirmedSnapshot = parseConfirmedQuoteSnapshot(quoteRow.confirmed_snapshot);
      const graph = canvas.graph;
      if (!Array.isArray(graph?.nodes) || !Array.isArray(graph.edges ?? [])) throw new InvalidGraph();
      const fullGraph = graph as unknown as { nodes: CanvasNode[]; edges: CanvasEdge[]; aspectRatio?: string };
      const editors = new Set(fullGraph.nodes.filter(n => isRenderableEditorNode(fullGraph, n)).map(n => n.id));
      if (!isRetake && (input.nodeId || input.nodeIds !== undefined)) {
        const requested = input.nodeIds ?? [input.nodeId!];
        const requestedScope = requested.every(id => editors.has(id))
          ? canonicalQuoteNodeScope(input.nodeId, input.nodeIds, [...graph.nodes.filter(hasPricedModel).map(n => n.id), ...editors])
          : resolveQuoteBatchSelection(graph.nodes, input).nodeScope;
        if (requestedScope !== nodeScope) throw new Denied(409, 'QUOTE_FINGERPRINT_MISMATCH');
      }
      const runId = isRetake
        ? digest(JSON.stringify(['retake', dbQuoteId, input.requestId]))
        : quoteRow.execution_id;
      const changed = canvas.revision !== input.expectedRevision;
      const expectedFingerprint = quoteRow.input_fingerprint;
      let retakeSnapshotAuthorized = false;
      if (isRetake && confirmedSnapshot) {
        if (
          confirmedSnapshot.projectId !== input.projectId
          || confirmedSnapshot.canvasId !== input.canvasId
          || confirmedSnapshot.batchId !== input.batchId
          || (quoteRow.batch_id && quoteRow.batch_id !== input.batchId)
        ) {
          throw new Denied(409, 'QUOTE_CHANGED', { detail: 'Retake request does not match confirmed quote scope.' });
        }
        if (
          canvas.revision !== input.expectedRevision
          && confirmedSnapshot.expectedRevision !== input.expectedRevision
        ) {
          return { status: 409 as const, body: { error: 'REVISION_CONFLICT', currentRevision: canvas.revision } };
        }
        if (!verifyCanonicalCanvasUnchanged(confirmedSnapshot, fullGraph)) {
          throw new Denied(409, 'QUOTE_CHANGED', {
            detail: 'Canvas inputs changed after quote confirmation. Request a new quote.',
          });
        }
        if (!quoteRow.execution_id) {
          throw new Denied(409, 'QUOTE_FINGERPRINT_MISMATCH');
        }
        retakeSnapshotAuthorized = true;
      } else {
        const candidates = changed
          ? await graphBeforeWorkerUpdates(client, input, runId, !isRetake && !!nodeScope && editors.size > 0)
          : [canvas.graph_text];
        const matches = candidates.some(graphText =>
          computeInternalFingerprint({ ...input, nodeId: nodeScope, graph, graphText }) === expectedFingerprint);
        if (!quoteRow.execution_id || !matches) {
          if (changed) return { status: 409 as const, body: { error: 'REVISION_CONFLICT', currentRevision: canvas.revision } };
          throw new Denied(409, 'QUOTE_FINGERPRINT_MISMATCH');
        }
      }
      const { rows: jobs } = await client.query<{
        job_id: string;
        node_id: string;
        has_order: boolean;
        status: string;
        binding_mismatch: boolean;
        error_code: string | null;
        pending_hash: string | null;
        modality: string | null;
        order_seq: string;
        prior_attempt: boolean;
      }>(
        `SELECT j.job_id, j.node_id, j.status, j.error_code,
           (r.project_id <> $3 OR r.canvas_id <> $4 OR j.amr_workspace_member_id <> $5 OR
             (o.pending AND (o.project_id <> $3 OR o.canvas_id <> $4 OR o.node_id <> j.node_id OR
               o.quote_id IS DISTINCT FROM $6 OR o.execution_id IS DISTINCT FROM $2))) AS binding_mismatch,
           o.job_id IS NOT NULL AS has_order, o.modality, o.order_seq,
           CASE WHEN o.pending THEN o.request_body_sha256 END AS pending_hash,
           o.pending AND (o.task_id IS NOT NULL OR o.uncertain_since IS NOT NULL OR EXISTS (
             SELECT 1 FROM tv_video_orders prior WHERE prior.workspace_id = j.workspace_id
               AND prior.job_id = j.job_id AND prior.order_seq < o.order_seq
           )) AS prior_attempt
         FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id)
         LEFT JOIN LATERAL (
           SELECT v.*, ((j.status = 'queued' AND v.status = 'queued') OR
             (j.status = 'failed' AND v.status = 'failed'
               AND j.error_code IN ('GENERATION_PLAN_MISSING', 'INVALID_GENERATION_PLAN'))) AS pending
           FROM tv_video_orders v WHERE v.workspace_id = j.workspace_id AND v.job_id = j.job_id
           ORDER BY v.order_seq DESC LIMIT 1
         ) o ON true
         WHERE j.workspace_id = $1 AND j.run_id = $2
         ORDER BY j.job_id FOR UPDATE OF j`,
        [input.workspaceId, runId, input.projectId, input.canvasId, input.memberId, dbQuoteId],
      );
      // A worker-only revision can repair an existing order or add a free editor, never fund a new run
      // unless a persisted confirmed_snapshot verified canonical inputs unchanged for this retake.
      if (changed && !retakeSnapshotAuthorized && (!jobs.length || jobs.some(job => !job.has_order))) {
        return { status: 409 as const, body: { error: 'REVISION_CONFLICT', currentRevision: canvas.revision } };
      }
      if (jobs.some(job => job.binding_mismatch)) throw new Denied(409, 'BATCH_MISMATCH');
      if (isRetake && jobs.some(job => job.node_id !== input.targetNodeId)) {
        throw new Denied(409, 'REQUEST_ID_CONFLICT');
      }
      const response: TvInternalProduceResponse = {
        executedRunId: runId, quoteId: input.quoteId, projectId: input.projectId,
        canvasId: input.canvasId, revision: retakeSnapshotAuthorized ? canvas.revision : input.expectedRevision,
        ...(input.stage ? { stage: input.stage } : {}),
        ...(isRetake ? { retake: true } : {}),
        jobIds: jobs.map(job => job.job_id),
      };
      const selected = !nodeScope && editors.size && !graph.nodes.some(hasPricedModel)
        ? graph.nodes.filter(n => editors.has(n.id))
        : selectQuotedNodes(graph.nodes, nodeScope, editors);
      const target = isRetake ? selected.find(n => n.id === input.targetNodeId && hasPricedModel(n)) : undefined;
      if (isRetake && !target) throw new Denied(400, 'INVALID_RETAKE');
      const ids = new Set(target ? [target.id] : selected.map(node => node.id));
      const autoEditors = new Set(!target && nodeScope ? findAutoReadyEditorNodeIds(fullGraph, ids, editors) : []);
      if (!target) {
        for (const id of nodeScope ? autoEditors : editors) ids.add(id);
        // Mixed confirmations store only paid IDs in the scope. The confirmed run records explicit local edits.
        for (const job of jobs) if (editors.has(job.node_id)) ids.add(job.node_id);
      }

      // Never use pre-staged rows as authorization for additional nodes or output copies.
      const byNode = new Map<string, typeof jobs>();
      for (const job of jobs) {
        if (!ids.has(job.node_id) || (!job.has_order && job.status !== 'queued')) {
          throw new Denied(409, 'BATCH_MISMATCH');
        }
        const group = byNode.get(job.node_id) ?? [];
        group.push(job);
        byNode.set(job.node_id, group);
      }
      if (jobs.length) {
        for (const node of graph.nodes) {
          if (!ids.has(node.id) || (!byNode.has(node.id) && autoEditors.has(node.id))) continue;
          const kind = String(node.type ?? node.data?.nodeType ?? '').trim().toLowerCase();
          const count = !target && ['image', 'video', 'audio'].includes(kind)
            ? normalizeBatchCount(node.data.batchCount) : 1;
          if (byNode.get(node.id)?.length !== count) throw new Denied(409, 'BATCH_MISMATCH');
        }
      }

      // A newly ready editor still needs an order even when every existing job has one.
      const ordered = byNode.size === ids.size && jobs.length > 0 && jobs.every(job => job.has_order);
      if (ordered && !jobs.some(job => job.pending_hash)) {
        return { status: 202 as const, body: response };
      }

      const resolveConfirmedSessionHash = async (): Promise<string> => {
        if (typeof quoteRow.session_sha256 === 'string' && quoteRow.session_sha256.length > 0) {
          const direct = await client.query<{ session_sha256: string }>(
            `SELECT session_sha256 FROM tv_auth_sessions
             WHERE workspace_id = $1 AND session_sha256 = $2
               AND revoked_at IS NULL AND expires_at > clock_timestamp()
             LIMIT 1`,
            [input.workspaceId, quoteRow.session_sha256],
          );
          if (direct.rows[0]?.session_sha256) {
            return direct.rows[0].session_sha256;
          }
        }
        if (typeof quoteRow.auth_user_id === 'string' && quoteRow.auth_user_id.length > 0) {
          const fallback = await client.query<{ session_sha256: string }>(
            `SELECT session_sha256 FROM tv_auth_sessions
             WHERE workspace_id = $1 AND auth_user_id = $2
               AND revoked_at IS NULL AND expires_at > clock_timestamp()
             ORDER BY expires_at DESC
             LIMIT 1`,
            [input.workspaceId, quoteRow.auth_user_id],
          );
          if (fallback.rows[0]?.session_sha256) {
            return fallback.rows[0].session_sha256;
          }
        }
        throw new Denied(403, 'SESSION_REVOKED');
      };

      const sessionHash = await resolveConfirmedSessionHash();
      return {
        graph, fullGraph, ids, target, byNode, ordered, runId, dbQuoteId,
        quoteExecutionId: quoteRow.execution_id, confirmedSnapshot, retakeSnapshotAuthorized,
        expectedFingerprint, sessionHash, response, revision: canvas.revision,
      };
    };

    const produce = async () => {
      const snapshot = await transaction(db, readConfirmed);
      if (snapshot.status) return snapshot;
      const { graph, fullGraph, ids, target } = snapshot;
      const bus = getBus();
      if (!bus) throw new Denied(503, 'GENERATION_QUEUE_UNAVAILABLE');
      const previous = snapshot.byNode.size
        ? await bus.load(input.workspaceId, snapshot.runId).catch(() => {
            throw new Denied(503, 'GENERATION_QUEUE_UNAVAILABLE');
          })
        : null;
      const saved = new Map(previous?.steps.map(step => [step.nodeId, step]));
      if (snapshot.ordered && previous) {
        const intact = [...snapshot.byNode.values()].every(group => group.every(job => {
          if (!job.pending_hash) return true;
          const step = saved.get(job.node_id);
          return job.status === 'queued' && step && step.modality === job.modality && digest(step.body) === job.pending_hash;
        }));
        if (intact) return { status: 202 as const, body: snapshot.response };
      }
      const actor = {
        workspaceId: input.workspaceId,
        memberId: input.memberId,
        role: input.role?.trim() || c.req.header('x-od-member-role')?.trim() || 'editor',
        appUserId: c.req.header('x-od-app-user-id')?.trim() || '',
        writable: true,
      };
      const needsCatalog = graph.nodes.some(node => ids.has(node.id) && hasPricedModel(node));
      const loadCatalog = options.listCloudModels ?? options.media?.catalog;
      const catalog = needsCatalog && loadCatalog ? await loadCatalog(actor) : [];
      if (!catalog) throw new Denied(503, 'CATALOG_UNAVAILABLE');
      // A retake reuses the full graph for references, but authorizes only one output.
      const unit = target && { ...target, data: { ...target.data, batchCount: 1 } };
      const executionGraph = unit
        ? { ...fullGraph, nodes: fullGraph.nodes.map(node => node.id === unit.id ? unit as unknown as CanvasNode : node) }
        : fullGraph;
      let steps = planQuotedSteps(executionGraph, ids, catalog);
      if (steps.length !== ids.size || steps.some(step => !step.modality)) throw new InvalidGraph();

      let retakeCost = 0n;
      const confirmedSnapshot: ConfirmedQuoteSnapshot | undefined = snapshot.confirmedSnapshot;
      const stepsToVerify = confirmedSnapshot
        ? steps.filter(step => !(snapshot.byNode.get(step.nodeId)?.some(job => job.has_order)))
        : [];
      if (confirmedSnapshot && stepsToVerify.length > 0) {
        const pricedNodesToVerify = executionGraph.nodes.filter(
          node => stepsToVerify.some(s => s.nodeId === node.id) && hasPricedModel(node),
        );
        let liveUnitCosts: Map<string, bigint> | undefined;
        let liveSpecs: Map<string, PreparedMediaEstimateSpec> | undefined;
        if (pricedNodesToVerify.length > 0) {
          if (options.media) {
            const estimator = { ...options.media, catalog: async () => [...catalog] };
            const priced = await priceSelectedCanvasNodes(
              executionGraph,
              pricedNodesToVerify.map(node => ({
                id: node.id,
                type: node.type,
                data: { ...(node.data as Record<string, unknown>), batchCount: 1 },
              })),
              estimator,
              actor,
              { catalog },
            );
            liveUnitCosts = priced.unitCosts;
            liveSpecs = priced.specs;
            if (unit && !snapshot.byNode.size) {
              retakeCost = priced.unitCosts.get(unit.id) ?? priced.baseline;
            }
          } else {
            liveUnitCosts = new Map<string, bigint>();
            liveSpecs = new Map<string, PreparedMediaEstimateSpec>();
            for (const node of pricedNodesToVerify) {
              const unitData: Record<string, unknown> = { ...(node.data as Record<string, unknown>), batchCount: 1 };
              const unitNode = { id: node.id, type: node.type, data: unitData };
              const cost = await estimateCredits(unitNode, actor);
              if (cost < 0n) throw new Denied(409, 'EXACT_PRICE_REQUIRED');
              liveUnitCosts.set(node.id, cost);
              const upstreamText = resolveAudioEstimateTextForGraph(executionGraph, unitNode);
              const rawModel = typeof unitData.model === 'string' ? unitData.model : '';
              const mod = unitNode.type === 'image' || unitNode.type === 'video' || unitNode.type === 'audio'
                ? unitNode.type
                : undefined;
              const catalogEntry = rawModel ? findCatalogModel(catalog, normalizeCloudMediaModel(rawModel), mod) : undefined;
              liveSpecs.set(
                node.id,
                prepareMediaEstimateSpec(
                  {
                    ...unitData,
                    ...(unitNode.type ? { nodeType: unitNode.type } : {}),
                    ...(upstreamText ? { prompt: upstreamText } : {}),
                  },
                  process.env,
                  catalogEntry,
                ),
              );
            }
            if (unit && !snapshot.byNode.size) {
              retakeCost = liveUnitCosts.get(unit.id) ?? 0n;
            }
          }
        }
        const assetDigests = await loadProjectAssetDigests(
          db,
          input.workspaceId,
          input.projectId,
          collectReferencedAssetIds(executionGraph, stepsToVerify),
        );
        const executionNodeIdSet = new Set(confirmedSnapshot.executionNodeIds);
        const needsProducedLookup =
          isRetake
          && stepsToVerify.some(s =>
            confirmedSnapshot.nodes[s.nodeId]?.references.some(
              r => r.kind === 'dynamic' && typeof r.sourceNodeId === 'string' && executionNodeIdSet.has(r.sourceNodeId),
            ));
        const quoteProducedAssetIds = needsProducedLookup
          ? await loadQuoteProducedAssetIds(db, input.workspaceId, snapshot.dbQuoteId, snapshot.quoteExecutionId)
          : undefined;

        let verifiedBoundSteps: typeof stepsToVerify;
        if (isRetake) {
          const canonicalExecGraph = canonicalizeGraphInputs(
            executionGraph,
            executionNodeIdSet,
          ) as { nodes: CanvasNode[]; edges?: CanvasEdge[]; aspectRatio?: string };
          const canonicalVerifyIds = new Set(stepsToVerify.map(s => s.nodeId));
          const canonicalSteps = planQuotedSteps(canonicalExecGraph, canonicalVerifyIds, catalog);
          const retakeParity = verifyRetakeNodesParity({
            snapshot: confirmedSnapshot,
            liveGraph: executionGraph,
            liveSteps: stepsToVerify,
            canonicalGraph: canonicalExecGraph,
            canonicalSteps,
            assetDigests,
            liveUnitCosts,
            liveSpecs,
            quoteProducedAssetIds,
            allowEditorSkip: true,
          });
          if (!retakeParity.ok) {
            throw new Denied(409, 'QUOTE_CHANGED', { detail: retakeParity.detail });
          }
          verifiedBoundSteps = retakeParity.boundSteps;
        } else {
          const parity = verifyConfirmedNodesParity({
            snapshot: confirmedSnapshot,
            graph: executionGraph,
            steps: stepsToVerify,
            assetDigests,
            liveUnitCosts,
            liveSpecs,
            allowEditorSkip: true,
          });
          if (!parity.ok) {
            throw new Denied(409, 'QUOTE_CHANGED', { detail: parity.detail });
          }
          verifiedBoundSteps = parity.boundSteps;
        }
        const boundByNode = new Map(verifiedBoundSteps.map(s => [s.nodeId, s]));
        steps = steps.map(s => boundByNode.get(s.nodeId) ?? s);
        if (unit && !snapshot.byNode.size) {
          const confNode = confirmedSnapshot.nodes[unit.id];
          if (confNode) retakeCost = BigInt(confNode.unitCredits);
        }
      } else if (unit && !snapshot.byNode.size) {
        if (options.media) {
          const estimator = { ...options.media, catalog: async () => [...catalog] };
          retakeCost = (await priceSelectedCanvasNodes(graph, [unit], estimator, actor)).baseline;
        } else {
          retakeCost = await estimateCredits(unit, actor);
        }
        if (retakeCost < 0n) throw new Denied(409, 'EXACT_PRICE_REQUIRED');
      }

      const staged = await transaction(db, async client => {
        const current = await readConfirmed(client);
        if (current.status) return current;
        const { byNode, response, runId, dbQuoteId, sessionHash } = current;
        if (current.revision !== snapshot.revision || current.expectedFingerprint !== snapshot.expectedFingerprint ||
            runId !== snapshot.runId || dbQuoteId !== snapshot.dbQuoteId || sessionHash !== snapshot.sessionHash) {
          throw new Denied(409, 'QUOTE_FINGERPRINT_MISMATCH');
        }
        // The competing transaction committed its orders, but plan publication happens after commit.
        if (current.ordered && !snapshot.ordered) throw new Denied(503, 'GENERATION_QUEUE_UNAVAILABLE');
        if (byNode.size !== snapshot.byNode.size || (snapshot.ordered && !current.ordered)) {
          throw new Denied(409, 'BATCH_MISMATCH');
        }
        // One Redis step serves all copies. Keep the original, verified inputs for any queued order.
        const reconciled = steps.map(step => {
          const pending = byNode.get(step.nodeId)?.filter(job => job.pending_hash) ?? [];
          if (!pending.length) return step;
          const cached = saved.get(step.nodeId);
          // Dispatch may have rejected the cached body itself. Rebuild only against the durable order hash.
          const invalid = cached && pending.some(job => job.status === 'failed' &&
            job.error_code === 'INVALID_GENERATION_PLAN' && job.pending_hash !== digest(cached.body));
          const original = invalid ? undefined : cached;
          const candidate = original ?? step;
          const bodyHash = digest(candidate.body);
          if (candidate.modality !== step.modality ||
              pending.some(job => job.pending_hash !== bodyHash || job.modality !== candidate.modality ||
                (job.prior_attempt && (!original || job.status === 'failed')))) {
            throw new Denied(409, 'INVALID_GENERATION_PLAN');
          }
          return { ...candidate, parents: step.parents, batchCount: step.batchCount };
        });
        // Reuse the same order and reservation even if the queue reconciler already observed the lost plan.
        for (const group of byNode.values()) {
          for (const job of group) {
            if (!job.pending_hash || job.status !== 'failed') continue;
            const restored = await client.query(
              `UPDATE tv_video_orders SET status = 'queued', inspect_at = now()
               WHERE workspace_id = $1 AND job_id = $2 AND order_seq = $3 AND status = 'failed'
                 AND quote_id = $4 AND execution_id = $5 AND request_body_sha256 = $6
                 AND task_id IS NULL AND uncertain_since IS NULL`,
              [input.workspaceId, job.job_id, job.order_seq, dbQuoteId, runId, job.pending_hash],
            );
            const resumed = await client.query(
              `UPDATE tv_jobs SET status = 'queued', error_code = NULL, error_message = NULL
               WHERE workspace_id = $1 AND job_id = $2 AND status = 'failed'
                 AND error_code IN ('GENERATION_PLAN_MISSING', 'INVALID_GENERATION_PLAN')`,
              [input.workspaceId, job.job_id],
            );
            if (!restored.rowCount || !resumed.rowCount) throw new Denied(409, 'ORDER_CONFLICT');
          }
        }
        if (!byNode.size) {
          const created = await client.query(
            `INSERT INTO tv_dag_runs (workspace_id, project_id, canvas_id, run_id, revision)
             VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
            [input.workspaceId, input.projectId, input.canvasId, runId, current.retakeSnapshotAuthorized ? current.revision : input.expectedRevision],
          );
          if (target) {
            if (!created.rowCount) throw new Denied(409, 'REQUEST_ID_CONFLICT');
            const reserved = await client.query(
              `UPDATE tv_quote_confirmations SET reserved_cost = reserved_cost + $5
               WHERE workspace_id = $1 AND project_id = $2 AND quote_id = $3 AND member_id = $4
                 AND revoked_at IS NULL AND expires_at > clock_timestamp()
                 AND $5::bigint >= 0 AND ($5::bigint = 0 OR $5 <= baseline_cost / 5 - reserved_cost)`,
              [input.workspaceId, input.projectId, dbQuoteId, input.memberId, String(retakeCost)],
            );
            if (!reserved.rowCount) throw new Denied(409, 'RETAKE_BUDGET_EXCEEDED');
          }
        }
        const latest = await client.query<{ seq: string }>(
          `SELECT COALESCE(max(o.order_seq), 0)::text AS seq FROM tv_video_orders o
           WHERE o.workspace_id = $1 AND o.project_id = $2 AND o.canvas_id = $3`,
          [input.workspaceId, input.projectId, input.canvasId],
        );
        let seq = BigInt(latest.rows[0]?.seq ?? '0');
        for (const step of reconciled) {
          const group = byNode.get(step.nodeId);
          let hasOrder = group?.some(job => job.has_order) ?? false;
          for (let copy = 0; copy < (step.batchCount ?? 1); copy++) {
            const existing = group?.[copy];
            if (group && !existing) throw new Denied(409, 'BATCH_MISMATCH');
            if (existing?.has_order) continue;
            const jobId = existing?.job_id ?? randomUUID();
            if (!existing) {
              await client.query(
                `INSERT INTO tv_jobs (workspace_id, job_id, run_id, node_id, amr_workspace_member_id, amr_workspace_role)
                 VALUES ($1, $2, $3, $4, $5, $6)`,
                [input.workspaceId, jobId, runId, step.nodeId, input.memberId, actor.role],
              );
              response.jobIds.push(jobId);
            }
            const orderSeq = String(++seq);
            const insertOrder = (reason: string | null) => client.query(
              `INSERT INTO tv_video_orders (workspace_id, job_id, project_id, canvas_id, node_id, order_seq,
                 idempotency_key, request_body_sha256, quote_id, execution_id, modality, batch_id, retry_reason, status, inspect_at)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'queued', now())
               ON CONFLICT DO NOTHING`,
              [input.workspaceId, jobId, input.projectId, input.canvasId, step.nodeId, orderSeq,
                orderKey(input.workspaceId, jobId, orderSeq), digest(step.body), dbQuoteId, runId, step.modality,
                input.batchId, reason],
            );
            // Match pilot confirmation when an earlier run holds the active node/body index.
            const reason = target || hasOrder ? 'user_confirmed_regenerate' : null;
            let inserted = await insertOrder(reason);
            if (!inserted.rowCount && !reason) inserted = await insertOrder('user_confirmed_regenerate');
            if (!inserted.rowCount) throw new Denied(409, 'ORDER_CONFLICT');
            hasOrder = true;
          }
        }
        return { status: 202 as const, body: response, plan: { sessionHash, steps: reconciled } };
      });

      if ('plan' in staged && staged.plan) {
        await bus.save(input.workspaceId, snapshot.runId, staged.plan).catch(() => {
          throw new Denied(503, 'GENERATION_QUEUE_UNAVAILABLE');
        });
        await advance(db, bus, input.workspaceId, snapshot.runId);
      }
      return staged;
    };

    const outcome = await produce().catch(error => {
      if (error?.code === '23505') return { status: 409 as const, body: { error: 'ORDER_CONFLICT' } };
      const mapped = mapRouteError(error instanceof InvalidGraph ? new Denied(400, 'INVALID_GRAPH') : error);
      if (mapped) return mapped;
      throw error;
    });
    return c.json(outcome.body, outcome.status);
  });

  // 8b. 0-credit Agent auto-edit & direct FFmpeg stitch trigger (OPEND-8745 + OPEND-8760)
  // Physically isolated from paid AMR / estimateCredits / tv_quote_confirmations / tv-worker-gen.
  // Supports single-editor auto-edit (editorTimeline/packaging/subtitles) AND multi-editor batch
  // stitching with strict pure-editor billing guards, upstream readiness pre-flight, monotonic
  // orderSeq, failed-retry-safe idempotency, per-editor active job dedup, and partial enqueue isolation.
  app.post('/projects/:projectId/canvas/stitch', async c => {
    const projectId = c.req.param('projectId');
    const rawBody = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const parsed = internalEditorStitchSchema.safeParse(rawBody);
    if (!parsed.success) return c.json(invalidInputBody(parsed.error), 400);
    const input = parsed.data;
    if (input.projectId && input.projectId !== projectId) {
      return c.json({ error: 'PROJECT_MISMATCH', code: 'PROJECT_MISMATCH' }, 400);
    }
    if (
      input.nodeId !== undefined
      && input.nodeIds !== undefined
      && !(input.nodeIds.length === 1 && input.nodeIds[0] === input.nodeId)
    ) {
      return c.json(
        {
          error: 'INVALID_BATCH',
          code: 'INVALID_BATCH',
          message: 'Do not pass conflicting nodeId and nodeIds together.',
        },
        400,
      );
    }

    const resolved = resolveInternalScope(c, {
      workspaceId: input.workspaceId,
      memberId: input.memberId,
      workspaceType: input.workspaceType,
    });
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;
    const access = await checkInternalProjectAccess(db, scope, projectId, 'write');
    if (!access.ok) return c.json(access.body, access.status);

    const bus = getBus();
    if (!bus || typeof bus.enqueueMedia !== 'function') {
      return c.json(
        {
          error: 'MEDIA_WORKER_UNAVAILABLE',
          code: 'MEDIA_WORKER_UNAVAILABLE',
          message: 'Cloud media stitch worker queue is not configured.',
        },
        503,
      );
    }

    const hasEditorConfigUpdate =
      input.editorTimeline !== undefined
      || input.packaging !== undefined
      || input.subtitles !== undefined
      || input.subtitlesSrt !== undefined
      || input.burnSubtitles !== undefined
      || input.keepClipAudio !== undefined
      || input.fps !== undefined;

    if (input.editorTimeline) {
      const forbidden = hasForbiddenOutputWrites(input.editorTimeline);
      if (forbidden) {
        return c.json(
          {
            error: 'TV_OUTPUT_SLOT_WRITE_FORBIDDEN',
            code: 'TV_OUTPUT_SLOT_WRITE_FORBIDDEN',
            message: `Field "${forbidden}" cannot be written inside editorTimeline.`,
          },
          400,
        );
      }
    }

    const explicitRequestedIds =
      input.nodeIds !== undefined
        ? [...new Set(input.nodeIds)]
        : input.nodeId !== undefined
          ? [input.nodeId]
          : undefined;

    interface PendingStitchDispatch {
      canvasId: string;
      editorId: string;
      jobId: string;
      runId: string;
      payload: Extract<MediaJob, { clips: string[] }>;
    }

    const pendingDispatches: PendingStitchDispatch[] = [];
    let updatedCanvasEvent: { canvasId: string; revision: string; nodeId: string } | undefined;
    let activeRunIdForCleanup: string | undefined;

    const outcome = await transaction(db, async client => {
      // Always acquire FOR UPDATE on the canvas row to serialize concurrent stitch dedup,
      // identical requestId replays, and concurrent canvas revision bumps cleanly.
      const canvasLookup = await client.query<{
        canvas_id: string;
        graph: TvCanvasGraphDocument;
        node_positions: Record<string, { x?: number; y?: number }> | null;
        revision: string;
      }>(
        input.canvasId
          ? `SELECT canvas_id, graph, node_positions, revision::text
             FROM tv_canvases WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3 FOR UPDATE`
          : `SELECT canvas_id, graph, node_positions, revision::text
             FROM tv_canvases WHERE workspace_id = $1 AND project_id = $2
             ORDER BY CASE WHEN jsonb_typeof(graph->'nodes') = 'array' THEN jsonb_array_length(graph->'nodes') ELSE 0 END DESC, revision DESC, canvas_id ASC
             LIMIT 1 FOR UPDATE`,
        input.canvasId ? [scope.workspaceId, projectId, input.canvasId] : [scope.workspaceId, projectId],
      );
      if (canvasLookup.rows.length === 0) {
        return { status: 404 as const, body: { error: 'CANVAS_NOT_FOUND', code: 'CANVAS_NOT_FOUND' } };
      }
      const row = canvasLookup.rows[0];
      const currentRevision = String(row.revision);
      if (input.expectedRevision && currentRevision !== input.expectedRevision) {
        return {
          status: 409 as const,
          body: {
            error: 'REVISION_CONFLICT',
            code: 'REVISION_CONFLICT',
            expectedRevision: input.expectedRevision,
            currentRevision,
          },
        };
      }

      const graphNodes = Array.isArray(row.graph?.nodes) ? [...row.graph.nodes] : [];
      const graphEdges = Array.isArray(row.graph?.edges) ? [...row.graph.edges] : [];
      const fullCanvasGraph = {
        nodes: graphNodes as unknown as import('../../../../../packages/opentv-shared/types.ts').CanvasNode[],
        edges: graphEdges as unknown as import('../../../../../packages/opentv-shared/types.ts').CanvasEdge[],
      };
      const nodeById = new Map(graphNodes.map(n => [n.id, n]));

      // 1. Strict pure-editor validation inside DB tx (HARD BILLING GUARD).
      let targetEditors: typeof graphNodes;
      if (explicitRequestedIds) {
        const missingIds: string[] = [];
        const billableIds: string[] = [];
        const nonEditorIds: string[] = [];
        const resolvedTargets: typeof graphNodes = [];
        for (const id of explicitRequestedIds) {
          const found = nodeById.get(id);
          if (!found) {
            missingIds.push(id);
          } else if (isBillableOrMediaNode(found)) {
            billableIds.push(id);
          } else if (!isStrictPureEditorNode(found)) {
            nonEditorIds.push(id);
          } else {
            resolvedTargets.push(found);
          }
        }
        if (billableIds.length > 0) {
          return {
            status: 409 as const,
            body: {
              error: 'QUOTE_CONFIRMATION_REQUIRED',
              code: 'QUOTE_CONFIRMATION_REQUIRED',
              billableNodeIds: billableIds,
              message: `QUOTE_CONFIRMATION_REQUIRED: Direct 0-credit stitch strictly forbids billable or media nodes (${billableIds.join(', ')}). Quote and confirm paid nodes first.`,
            },
          };
        }
        if (missingIds.length > 0) {
          return {
            status: 404 as const,
            body: {
              error: 'EDITOR_NODE_NOT_FOUND',
              code: 'EDITOR_NODE_NOT_FOUND',
              missingNodeIds: missingIds,
              message: `Editor node(s) not found on canvas "${row.canvas_id}": ${missingIds.join(', ')}.`,
            },
          };
        }
        if (nonEditorIds.length > 0) {
          return {
            status: 400 as const,
            body: {
              error: 'INVALID_STITCH_TARGET',
              code: 'INVALID_STITCH_TARGET',
              invalidNodeIds: nonEditorIds,
              message: `INVALID_STITCH_TARGET: Node(s) ${nonEditorIds.join(', ')} are not pure editor nodes and cannot be stitched directly.`,
            },
          };
        }
        if (hasEditorConfigUpdate && resolvedTargets.length > 1) {
          return {
            status: 400 as const,
            body: {
              error: 'INVALID_STITCH_TARGET',
              code: 'INVALID_STITCH_TARGET',
              editorNodeIds: resolvedTargets.map(n => n.id),
              message: 'INVALID_STITCH_TARGET: Pass a single nodeId when saving editorTimeline/packaging/subtitles configuration.',
            },
          };
        }
        targetEditors = resolvedTargets;
      } else {
        const pureEditors = graphNodes.filter(isStrictPureEditorNode);
        if (pureEditors.length === 0) {
          return {
            status: 404 as const,
            body: {
              error: 'EDITOR_NODE_NOT_FOUND',
              code: 'EDITOR_NODE_NOT_FOUND',
              message: `No editor node found on canvas "${row.canvas_id}".`,
            },
          };
        }
        if (hasEditorConfigUpdate) {
          // Single-editor auto-edit with editorTimeline/packaging/subtitles: target the last pure editor node (#1802).
          targetEditors = [pureEditors[pureEditors.length - 1]];
        } else {
          const renderable = pureEditors
            .filter(
              n =>
                isRenderableEditorNode(
                  fullCanvasGraph,
                  n as unknown as import('../../../../../packages/opentv-shared/types.ts').CanvasNode,
                ) || hasNonEmptyEditorTimelineClips(n),
            )
            .sort((a, b) => a.id.localeCompare(b.id));
          if (renderable.length === 0) {
            return {
              status: 400 as const,
              body: {
                error: 'EDITOR_NO_VIDEO_CLIPS',
                code: 'EDITOR_NO_VIDEO_CLIPS',
                editorNodeIds: pureEditors.map(n => n.id),
                message: 'No generated video clips are wired or listed in editorTimeline to stitch.',
              },
            };
          }
          targetEditors = renderable;
        }
      }

      const targetEditorIds = targetEditors.map(n => n.id);

      // 2. Idempotent requestId replay across the deterministic attempt chain (<base>, <base>:retry:1, ...).
      //    Healthy editors from prior attempts on the same revision are preserved so partial retries never
      //    re-enqueue already-succeeded siblings, while failed/cancelled editors cleanly mint the next attempt.
      const deterministicRunBase =
        input.requestId && !hasEditorConfigUpdate
          ? createHash('sha256')
              .update(JSON.stringify(['tv-stitch', scope.workspaceId, projectId, row.canvas_id, input.requestId]))
              .digest('hex')
          : undefined;
      let effectiveRunId = deterministicRunBase ?? randomUUID();
      const reusableFromPriorAttempts = new Map<string, TvInternalEditorStitchJobItem>();

      if (deterministicRunBase) {
        const replayRes = await client.query<{
          job_id: string | null;
          run_id: string | null;
          node_id: string | null;
          status: string | null;
          attempt_run_id: string;
          revision?: string;
        }>(
          `SELECT j.job_id, j.run_id, j.node_id, j.status, r.run_id AS attempt_run_id, r.revision::text AS revision
           FROM tv_dag_runs r
           LEFT JOIN tv_jobs j USING (workspace_id, run_id)
           WHERE r.workspace_id = $1 AND r.project_id = $3 AND r.canvas_id = $4
             AND (r.run_id = $2 OR r.run_id LIKE $5)
           ORDER BY j.node_id ASC NULLS LAST, j.job_id ASC NULLS LAST`,
          [
            scope.workspaceId,
            deterministicRunBase,
            projectId,
            row.canvas_id,
            `${deterministicRunBase}${STITCH_RETRY_MARKER}%`,
          ],
        );
        const attemptsByIndex = new Map<
          number,
          {
            attemptIndex: number;
            runId: string;
            revision: string;
            jobs: Array<{ job_id: string; run_id: string; node_id: string; status: string }>;
          }
        >();
        for (const r of replayRes.rows) {
          const attemptIndex = parseStitchAttemptIndex(r.attempt_run_id, deterministicRunBase);
          if (attemptIndex === null) continue;
          let attempt = attemptsByIndex.get(attemptIndex);
          if (!attempt) {
            attempt = {
              attemptIndex,
              runId: r.attempt_run_id,
              revision: r.revision ?? currentRevision,
              jobs: [],
            };
            attemptsByIndex.set(attemptIndex, attempt);
          }
          if (r.job_id && r.node_id && r.status) {
            attempt.jobs.push({
              job_id: r.job_id,
              run_id: r.run_id || r.attempt_run_id,
              node_id: r.node_id,
              status: r.status,
            });
          }
        }
        const sortedAttempts = [...attemptsByIndex.values()].sort((a, b) => b.attemptIndex - a.attemptIndex);
        if (sortedAttempts.length > 0) {
          const latestAttempt = sortedAttempts[0];
          const replayRevision = latestAttempt.revision;
          const latestOwnJobByNode = new Map<
            string,
            { job_id: string; run_id: string; node_id: string; status: string }
          >();
          for (const attempt of sortedAttempts) {
            if (attempt.revision !== replayRevision) break;
            if (attempt.jobs.length === 0) {
              // All-reused attempt marker: earlier attempts' failed jobs were superseded by reused active jobs
              // on replayRevision; remaining target editors resolve via the same-revision sibling lookup below.
              break;
            }
            for (const job of attempt.jobs) {
              if (!latestOwnJobByNode.has(job.node_id)) {
                latestOwnJobByNode.set(job.node_id, job);
              }
            }
          }

          const replayedByNode = new Map<string, TvInternalEditorStitchJobItem>();
          const failedOwnNodes = new Set<string>();
          for (const [nodeId, job] of latestOwnJobByNode) {
            if (job.status === 'failed' || job.status === 'cancelled') {
              failedOwnNodes.add(nodeId);
            } else {
              replayedByNode.set(nodeId, {
                jobId: job.job_id,
                runId: job.run_id,
                nodeId: job.node_id,
                status: job.status,
                reused: true,
              });
            }
          }

          // If the original mixed or all-reused batch reused active jobs from earlier runs for some or all
          // target editors, resolve those sibling jobs on replayRevision so replay never drops editors or
          // re-enqueues them even after they finish. Skip nodes whose own latest job failed/cancelled.
          const missingTargetIds = targetEditorIds.filter(
            id => !replayedByNode.has(id) && !failedOwnNodes.has(id),
          );
          let siblingFailedOrMissing = false;
          if (missingTargetIds.length > 0) {
            const siblingRes = await client.query<{ job_id: string; run_id: string; node_id: string; status: string }>(
              `SELECT j.job_id, j.run_id, j.node_id, j.status
               FROM tv_jobs j
               JOIN tv_dag_runs r USING (workspace_id, run_id)
               WHERE r.workspace_id = $1 AND r.project_id = $2 AND r.canvas_id = $3
                 AND r.revision = $5::bigint
                 AND j.node_id = ANY($4::text[])
               ORDER BY CASE WHEN j.status IN ('queued', 'submitting', 'running', 'cancelling') THEN 0 WHEN j.status = 'succeeded' THEN 1 ELSE 2 END ASC,
                        r.created_at DESC, j.job_id ASC`,
              [scope.workspaceId, projectId, row.canvas_id, missingTargetIds, replayRevision],
            );
            const siblingByNode = new Map<string, { job_id: string; run_id: string; node_id: string; status: string }>();
            for (const r of siblingRes.rows) {
              if (!siblingByNode.has(r.node_id)) siblingByNode.set(r.node_id, r);
            }
            for (const missingId of missingTargetIds) {
              const sib = siblingByNode.get(missingId);
              if (!sib || sib.status === 'failed' || sib.status === 'cancelled') {
                siblingFailedOrMissing = true;
                continue;
              }
              replayedByNode.set(missingId, {
                jobId: sib.job_id,
                runId: sib.run_id,
                nodeId: sib.node_id,
                status: sib.status,
                reused: true,
              });
            }
          }

          const hasTargetFailure =
            siblingFailedOrMissing || targetEditorIds.some(id => failedOwnNodes.has(id) || !replayedByNode.has(id));
          if (!hasTargetFailure) {
            const orderedReplayJobs = targetEditorIds
              .map(id => replayedByNode.get(id))
              .filter((j): j is TvInternalEditorStitchJobItem => Boolean(j));
            for (const [nodeId, item] of replayedByNode) {
              if (!targetEditorIds.includes(nodeId)) orderedReplayJobs.push(item);
            }
            if (orderedReplayJobs.length > 0) {
              const ownPrimaryReplayJob = orderedReplayJobs.find(j => j.runId === latestAttempt.runId);
              const primaryReplayJob = ownPrimaryReplayJob ?? orderedReplayJobs[0];
              const replayExecutedRunId = ownPrimaryReplayJob
                ? latestAttempt.runId
                : (primaryReplayJob.runId ?? latestAttempt.runId);
              const replayedResponse: TvInternalEditorStitchResponse = {
                jobId: primaryReplayJob.jobId,
                runId: primaryReplayJob.runId ?? replayExecutedRunId,
                executedRunId: replayExecutedRunId,
                projectId,
                canvasId: row.canvas_id,
                nodeId: primaryReplayJob.nodeId,
                revision: replayRevision,
                status: primaryReplayJob.status,
                stage: 'stitch',
                zeroCredit: true,
                costCredits: '0',
                editorNodeIds: orderedReplayJobs.map(j => j.nodeId),
                jobIds: orderedReplayJobs.map(j => j.jobId),
                jobs: orderedReplayJobs,
                embedPath: embedPathFor(projectId, row.canvas_id),
              };
              return { status: 202 as const, body: replayedResponse };
            }
          }

          // Prior attempt (or a reused sibling editor) failed/cancelled: carry forward healthy editors on the
          // same canvas revision so partial retries only re-enqueue failed editors, and link the retry runId
          // into this requestId's deterministic attempt chain so subsequent replays resolve the retry result.
          if (replayRevision === currentRevision) {
            for (const targetId of targetEditorIds) {
              const healthyPrior = replayedByNode.get(targetId);
              if (healthyPrior) {
                reusableFromPriorAttempts.set(targetId, healthyPrior);
              }
            }
          }
          effectiveRunId = `${deterministicRunBase}${STITCH_RETRY_MARKER}${latestAttempt.attemptIndex + 1}`;
        }
      }

      // 3. Apply optional single-editor config patch in memory before planning.
      let effectiveNodes = graphNodes;
      if (hasEditorConfigUpdate) {
        const primaryTarget = targetEditors[0];
        const prevData = (
          primaryTarget.data && typeof primaryTarget.data === 'object' ? primaryTarget.data : {}
        ) as Record<string, unknown>;
        const nextData: Record<string, unknown> = {
          ...prevData,
          ...(input.editorTimeline !== undefined ? { editorTimeline: input.editorTimeline } : {}),
          ...(input.packaging !== undefined ? { packaging: input.packaging } : {}),
          ...(input.subtitles !== undefined ? { subtitles: input.subtitles } : {}),
          ...(input.subtitlesSrt !== undefined ? { subtitlesSrt: input.subtitlesSrt } : {}),
          ...(input.burnSubtitles !== undefined ? { burnSubtitles: input.burnSubtitles } : {}),
          ...(input.keepClipAudio !== undefined ? { keepClipAudio: input.keepClipAudio } : {}),
          ...(input.fps !== undefined ? { fps: input.fps } : {}),
        };
        effectiveNodes = graphNodes.map(n => (n.id === primaryTarget.id ? { ...n, data: nextData } : n));
        targetEditors = [{ ...primaryTarget, data: nextData }];
      }

      const effectiveNodeById = new Map(effectiveNodes.map(n => [n.id, n]));

      // 4. Plan every target editor with SSOT buildResolvedStitchPlan + fail-fast upstream readiness & caps.
      interface PlannedEditorSpec {
        editorNode: (typeof graphNodes)[number];
        plan: ReturnType<typeof buildResolvedStitchPlan>;
        missingVideoNodeIds: string[];
        missingAudioNodeIds: string[];
      }

      const plannedSpecs: PlannedEditorSpec[] = [];
      const allAssetLookupCandidates = new Set<string>();

      for (const editorNode of targetEditors) {
        const editorData = (
          editorNode.data && typeof editorNode.data === 'object' ? editorNode.data : {}
        ) as Record<string, unknown>;
        const savedTimeline =
          editorData.editorTimeline && typeof editorData.editorTimeline === 'object'
            ? (editorData.editorTimeline as Record<string, unknown>)
            : undefined;
        const activeTimeline = (hasEditorConfigUpdate ? input.editorTimeline : undefined) ?? savedTimeline;
        const rawTimelineClips = Array.isArray(activeTimeline?.clips) ? activeTimeline.clips : [];

        const missingVideoNodeIds: string[] = [];
        const missingAudioNodeIds: string[] = [];

        if (rawTimelineClips.length > 0) {
          let videoClipCount = 0;
          let audioClipCount = 0;
          for (const rawCl of rawTimelineClips) {
            if (!rawCl || typeof rawCl !== 'object') continue;
            const cl = rawCl as Record<string, unknown>;
            const track = String(cl.track ?? (cl.kind === 'audio' ? 'audio' : 'video')).trim().toLowerCase();
            const isVideoTrack = track === 'video' || track === 'image';
            // Muted audio tracks are skipped; muted video tracks keep their picture and mute only clip audio.
            if (!isVideoTrack && cl.muted === true) continue;
            const isAudioTrack =
              track === 'audio'
              || track.startsWith('audio-')
              || track === 'voiceover'
              || track === 'vo'
              || track === 'bgm'
              || track === 'music'
              || track === 'sfx';
            if (isVideoTrack) videoClipCount += 1;
            else if (isAudioTrack) audioClipCount += 1;

            const explicitAsset = extractStitchAssetIdFromRef(cl.assetPath ?? cl.assetId);
            if (!explicitAsset && typeof cl.sourceNodeId === 'string') {
              const srcNode = effectiveNodeById.get(cl.sourceNodeId);
              const resolvedIds = resolveStitchNodeAssetIds(srcNode);
              if (resolvedIds.length === 0) {
                if (isAudioTrack) missingAudioNodeIds.push(cl.sourceNodeId);
                else missingVideoNodeIds.push(cl.sourceNodeId);
              }
            }
          }
          if (videoClipCount > MAX_STITCH_CLIPS) {
            return {
              status: 400 as const,
              body: {
                error: 'EDITOR_TOO_MANY_CLIPS',
                code: 'EDITOR_TOO_MANY_CLIPS',
                nodeId: editorNode.id,
                clipCount: videoClipCount,
                maxClips: MAX_STITCH_CLIPS,
                message: `EDITOR_TOO_MANY_CLIPS: Editor "${editorNode.id}" has ${videoClipCount} video clips (maximum ${MAX_STITCH_CLIPS}).`,
              },
            };
          }
          if (audioClipCount > MAX_STITCH_AUDIO_TRACKS) {
            return {
              status: 400 as const,
              body: {
                error: 'EDITOR_TOO_MANY_AUDIO_TRACKS',
                code: 'EDITOR_TOO_MANY_AUDIO_TRACKS',
                nodeId: editorNode.id,
                audioCount: audioClipCount,
                maxAudioTracks: MAX_STITCH_AUDIO_TRACKS,
                message: `EDITOR_TOO_MANY_AUDIO_TRACKS: Editor "${editorNode.id}" has ${audioClipCount} audio tracks (maximum ${MAX_STITCH_AUDIO_TRACKS}).`,
              },
            };
          }
        } else {
          // Canvas-DAG wiring mode: inspect all directly wired upstream nodes before buildResolvedStitchPlan slices.
          const upstreamNodes = graphEdges
            .filter(e => e.target === editorNode.id && typeof e.source === 'string')
            .map(e => effectiveNodeById.get(e.source))
            .filter((n): n is (typeof graphNodes)[number] => Boolean(n));
          let upstreamVideoCount = 0;
          let upstreamAudioCount = 0;
          for (const up of upstreamNodes) {
            const { resolvedKind } = rawNodeKinds(up);
            if (resolvedKind === 'video' || resolvedKind === 'editor' || resolvedKind === 'image') {
              upstreamVideoCount += 1;
              if (resolveStitchNodeAssetIds(up).length === 0) {
                missingVideoNodeIds.push(up.id);
              }
            } else if (resolvedKind === 'audio') {
              upstreamAudioCount += 1;
              if (resolveStitchNodeAssetIds(up).length === 0) {
                missingAudioNodeIds.push(up.id);
              }
            }
          }
          if (upstreamVideoCount > MAX_STITCH_CLIPS) {
            return {
              status: 400 as const,
              body: {
                error: 'EDITOR_TOO_MANY_CLIPS',
                code: 'EDITOR_TOO_MANY_CLIPS',
                nodeId: editorNode.id,
                clipCount: upstreamVideoCount,
                maxClips: MAX_STITCH_CLIPS,
                message: `EDITOR_TOO_MANY_CLIPS: Editor "${editorNode.id}" has ${upstreamVideoCount} video clips (maximum ${MAX_STITCH_CLIPS}).`,
              },
            };
          }
          if (upstreamAudioCount > MAX_STITCH_AUDIO_TRACKS) {
            return {
              status: 400 as const,
              body: {
                error: 'EDITOR_TOO_MANY_AUDIO_TRACKS',
                code: 'EDITOR_TOO_MANY_AUDIO_TRACKS',
                nodeId: editorNode.id,
                audioCount: upstreamAudioCount,
                maxAudioTracks: MAX_STITCH_AUDIO_TRACKS,
                message: `EDITOR_TOO_MANY_AUDIO_TRACKS: Editor "${editorNode.id}" has ${upstreamAudioCount} audio tracks (maximum ${MAX_STITCH_AUDIO_TRACKS}).`,
              },
            };
          }
        }

        const plan = buildResolvedStitchPlan({
          nodes: effectiveNodes,
          edges: graphEdges,
          nodePositions: row.node_positions ?? undefined,
          nodeId: editorNode.id,
          ...(hasEditorConfigUpdate ? { timeline: input.editorTimeline } : {}),
          ...(hasEditorConfigUpdate ? { subtitles: input.subtitles } : {}),
          ...(hasEditorConfigUpdate ? { subtitlesSrt: input.subtitlesSrt } : {}),
          ...(hasEditorConfigUpdate ? { burnSubtitles: input.burnSubtitles } : {}),
          ...(hasEditorConfigUpdate ? { keepClipAudio: input.keepClipAudio } : {}),
          ...(hasEditorConfigUpdate ? { fps: input.fps } : {}),
          ...(hasEditorConfigUpdate ? { packaging: input.packaging } : {}),
        });

        if (plan.clips.length === 0 && missingVideoNodeIds.length === 0) {
          return {
            status: 400 as const,
            body: {
              error: 'EDITOR_NO_VIDEO_CLIPS',
              code: 'EDITOR_NO_VIDEO_CLIPS',
              nodeId: editorNode.id,
              message: `EDITOR_NO_VIDEO_CLIPS: Editor node "${editorNode.id}" has no video clips wired or listed in editorTimeline to stitch.`,
            },
          };
        }

        for (const id of [...plan.clips, ...plan.audio]) {
          for (const cand of assetLookupCandidates(id)) allAssetLookupCandidates.add(cand);
        }

        plannedSpecs.push({
          editorNode,
          plan,
          missingVideoNodeIds: [...new Set(missingVideoNodeIds)],
          missingAudioNodeIds: [...new Set(missingAudioNodeIds)],
        });
      }

      // 5. Verify all planned clip & audio assets exist in tv_project_assets.
      const storedAssetIds = new Set<string>();
      if (allAssetLookupCandidates.size > 0) {
        const assetRows = await client.query<{ asset_id: string }>(
          `SELECT asset_id FROM tv_project_assets
           WHERE workspace_id = $1 AND project_id = $2 AND asset_id = ANY($3::text[])`,
          [scope.workspaceId, projectId, [...allAssetLookupCandidates]],
        );
        for (const r of assetRows.rows) storedAssetIds.add(r.asset_id);
      }

      const resolveStoredAssetId = (rawId: string): string | null => {
        for (const cand of assetLookupCandidates(rawId)) {
          if (storedAssetIds.has(cand)) return cand;
        }
        return null;
      };

      const missingUpstreamByEditor: Record<
        string,
        { missingVideoNodeIds?: string[]; missingAudioNodeIds?: string[]; missingAssets?: string[] }
      > = {};
      const readyEditorNodeIds: string[] = [];

      const finalizedSpecs: Array<{
        editorNode: (typeof graphNodes)[number];
        clips: string[];
        clipConfigs: ReturnType<typeof buildResolvedStitchPlan>['clipConfigs'];
        audio: string[];
        audioTracks: ReturnType<typeof buildResolvedStitchPlan>['audioTracks'];
        subtitles: ReturnType<typeof buildResolvedStitchPlan>['subtitles'];
        packaging: ReturnType<typeof buildResolvedStitchPlan>['packaging'];
      }> = [];

      for (const spec of plannedSpecs) {
        const missingAssets: string[] = [];
        const resolvedClips: string[] = [];
        const resolvedClipConfigs: ReturnType<typeof buildResolvedStitchPlan>['clipConfigs'] = [];
        for (const cfg of spec.plan.clipConfigs) {
          const matched = resolveStoredAssetId(cfg.assetId);
          if (!matched) {
            missingAssets.push(cfg.assetId);
          } else {
            resolvedClips.push(matched);
            resolvedClipConfigs.push({ ...cfg, assetId: matched });
          }
        }
        const resolvedAudioTracks: ReturnType<typeof buildResolvedStitchPlan>['audioTracks'] = [];
        for (const track of spec.plan.audioTracks) {
          const matched = resolveStoredAssetId(track.assetId);
          if (!matched) {
            missingAssets.push(track.assetId);
          } else {
            resolvedAudioTracks.push({ ...track, assetId: matched });
          }
        }
        const resolvedAudio = [...new Set(resolvedAudioTracks.map(t => t.assetId))];

        if (
          spec.missingVideoNodeIds.length > 0
          || spec.missingAudioNodeIds.length > 0
          || missingAssets.length > 0
        ) {
          missingUpstreamByEditor[spec.editorNode.id] = {
            ...(spec.missingVideoNodeIds.length > 0 ? { missingVideoNodeIds: spec.missingVideoNodeIds } : {}),
            ...(spec.missingAudioNodeIds.length > 0 ? { missingAudioNodeIds: spec.missingAudioNodeIds } : {}),
            ...(missingAssets.length > 0 ? { missingAssets: [...new Set(missingAssets)] } : {}),
          };
        } else {
          readyEditorNodeIds.push(spec.editorNode.id);
          finalizedSpecs.push({
            editorNode: spec.editorNode,
            clips: resolvedClips,
            clipConfigs: resolvedClipConfigs,
            audio: resolvedAudio,
            audioTracks: resolvedAudioTracks,
            subtitles: spec.plan.subtitles,
            packaging: spec.plan.packaging,
          });
        }
      }

      if (Object.keys(missingUpstreamByEditor).length > 0) {
        const summaries = Object.entries(missingUpstreamByEditor).map(([edId, info]) => {
          const parts = [
            ...(info.missingVideoNodeIds ?? []),
            ...(info.missingAudioNodeIds ?? []),
            ...(info.missingAssets ?? []),
          ];
          return `${edId} missing [${parts.join(', ')}]`;
        });
        return {
          status: 409 as const,
          body: {
            error: 'EDITOR_UPSTREAM_MEDIA_NOT_READY',
            code: 'EDITOR_UPSTREAM_MEDIA_NOT_READY',
            missingUpstreamByEditor,
            ...(readyEditorNodeIds.length > 0 ? { readyEditorNodeIds } : {}),
            message: `EDITOR_UPSTREAM_MEDIA_NOT_READY: Upstream clips/audio are not ready for stitch (${summaries.join('; ')}).${readyEditorNodeIds.length > 0 ? ` Ready editor node(s): ${readyEditorNodeIds.join(', ')}.` : ''}`,
          },
        };
      }

      // 6. Per-editor active in-flight stitch dedup restricted strictly to the current canvas revision
      //    (when not saving a new editorTimeline/packaging update).
      const activeByNode = new Map<string, { jobId: string; runId: string; status: string }>();
      if (!hasEditorConfigUpdate) {
        const activeRes = await client.query<{
          job_id: string;
          run_id: string;
          node_id: string;
          status: string;
        }>(
          `SELECT j.job_id, j.run_id, j.node_id, j.status
           FROM tv_jobs j
           JOIN tv_dag_runs r USING (workspace_id, run_id)
           WHERE r.workspace_id = $1 AND r.project_id = $2 AND r.canvas_id = $3
             AND r.revision = $5::bigint
             AND j.node_id = ANY($4::text[])
             AND j.status IN ('queued', 'submitting', 'running', 'cancelling')
           ORDER BY r.created_at DESC, j.job_id ASC`,
          [scope.workspaceId, projectId, row.canvas_id, targetEditorIds, currentRevision],
        );
        for (const r of activeRes.rows) {
          if (!activeByNode.has(r.node_id)) {
            activeByNode.set(r.node_id, { jobId: r.job_id, runId: r.run_id, status: r.status });
          }
        }
      }

      const jobByEditorId = new Map<string, TvInternalEditorStitchJobItem>();
      const toCreate: typeof finalizedSpecs = [];

      for (const spec of finalizedSpecs) {
        const active = activeByNode.get(spec.editorNode.id);
        if (active) {
          jobByEditorId.set(spec.editorNode.id, {
            jobId: active.jobId,
            runId: active.runId,
            nodeId: spec.editorNode.id,
            status: active.status,
            reused: true,
          });
        } else {
          const priorReusable = reusableFromPriorAttempts.get(spec.editorNode.id);
          if (priorReusable) {
            jobByEditorId.set(spec.editorNode.id, priorReusable);
          } else {
            toCreate.push(spec);
          }
        }
      }

      if (toCreate.length === 0) {
        // Persist the deterministic attempt marker under effectiveRunId so subsequent requestId replays
        // still resolve the reused editor jobs on this revision even after they finish.
        if (deterministicRunBase) {
          await client.query(
            `INSERT INTO tv_dag_runs (workspace_id, project_id, canvas_id, run_id, revision)
             VALUES ($1, $2, $3, $4, $5::bigint)
             ON CONFLICT (workspace_id, run_id) DO UPDATE
             SET revision = EXCLUDED.revision
             WHERE NOT EXISTS (
               SELECT 1 FROM tv_jobs j
               WHERE j.workspace_id = tv_dag_runs.workspace_id AND j.run_id = tv_dag_runs.run_id
             )`,
            [scope.workspaceId, projectId, row.canvas_id, effectiveRunId, currentRevision],
          );
        }
        const responseJobs = targetEditorIds
          .map(id => jobByEditorId.get(id))
          .filter((j): j is TvInternalEditorStitchJobItem => Boolean(j));
        const primaryJob = responseJobs[0];
        const primaryRunId = primaryJob.runId ?? effectiveRunId;
        const response: TvInternalEditorStitchResponse = {
          jobId: primaryJob.jobId,
          runId: primaryRunId,
          executedRunId: primaryRunId,
          projectId,
          canvasId: row.canvas_id,
          nodeId: primaryJob.nodeId,
          revision: currentRevision,
          status: primaryJob.status,
          stage: 'stitch',
          zeroCredit: true,
          costCredits: '0',
          editorNodeIds: targetEditorIds,
          jobIds: responseJobs.map(j => j.jobId),
          jobs: responseJobs,
          embedPath: embedPathFor(projectId, row.canvas_id),
        };
        return { status: 202 as const, body: response };
      }

      // 7. Persist optional editorTimeline/packaging/subtitles update atomically with CAS revision bump.
      let finalRevision = currentRevision;
      if (hasEditorConfigUpdate) {
        const nextGraph: TvCanvasGraphDocument = { ...row.graph, nodes: effectiveNodes, edges: graphEdges };
        const updated = await client.query<{ revision: string }>(
          `UPDATE tv_canvases
           SET graph = $4::jsonb, revision = revision + 1
           WHERE workspace_id = $1 AND project_id = $2 AND canvas_id = $3 AND revision = $5::bigint
           RETURNING revision::text`,
          [scope.workspaceId, projectId, row.canvas_id, JSON.stringify(nextGraph), currentRevision],
        );
        if (updated.rows.length !== 1) {
          throw new Denied(409, 'REVISION_CONFLICT');
        }
        finalRevision = String(updated.rows[0].revision);
        updatedCanvasEvent = {
          canvasId: row.canvas_id,
          revision: finalRevision,
          nodeId: targetEditors[0].id,
        };
      }

      // 8. Allocate strictly monotonic per-editor orderSeq above both tv_video_orders and editor.data.activeOrderSeq
      //    so writeTake always promotes re-stitches cleanly (fixes #1802's hardcoded orderSeq: '1').
      const latestSeqRow = await client.query<{ seq: string }>(
        `SELECT COALESCE(max(o.order_seq), 0)::text AS seq FROM tv_video_orders o
         JOIN tv_jobs j USING (workspace_id, job_id) JOIN tv_dag_runs r USING (workspace_id, run_id)
         WHERE r.workspace_id = $1 AND r.project_id = $2 AND r.canvas_id = $3`,
        [scope.workspaceId, projectId, row.canvas_id],
      );
      let seq = parseNonNegativeBigIntLoose(latestSeqRow.rows[0]?.seq ?? '0');
      for (const spec of toCreate) {
        const existingActiveSeq = parseNonNegativeBigIntLoose(spec.editorNode.data?.activeOrderSeq);
        if (existingActiveSeq > seq) seq = existingActiveSeq;
      }

      activeRunIdForCleanup = effectiveRunId;
      await client.query(
        `INSERT INTO tv_dag_runs (workspace_id, project_id, canvas_id, run_id, revision)
         VALUES ($1, $2, $3, $4, $5::bigint) ON CONFLICT DO NOTHING`,
        [scope.workspaceId, projectId, row.canvas_id, effectiveRunId, finalRevision],
      );

      let firstCreatedJob: TvInternalEditorStitchJobItem | undefined;
      for (const spec of toCreate) {
        const jobId = randomUUID();
        const orderSeq = String(++seq);
        await client.query(
          `INSERT INTO tv_jobs (workspace_id, job_id, run_id, node_id, amr_workspace_member_id, amr_workspace_role)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [scope.workspaceId, jobId, effectiveRunId, spec.editorNode.id, scope.memberId || 'agent', input.role ?? 'editor'],
        );
        const createdItem: TvInternalEditorStitchJobItem = {
          jobId,
          runId: effectiveRunId,
          nodeId: spec.editorNode.id,
          status: 'queued',
          reused: false,
        };
        if (!firstCreatedJob) firstCreatedJob = createdItem;
        jobByEditorId.set(spec.editorNode.id, createdItem);
        pendingDispatches.push({
          canvasId: row.canvas_id,
          editorId: spec.editorNode.id,
          jobId,
          runId: effectiveRunId,
          payload: {
            kind: 'stitch',
            workspaceId: scope.workspaceId,
            projectId,
            jobId,
            canvasId: row.canvas_id,
            ...(c.req.header('x-od-app-user-id')?.trim() || scope.memberId
              ? { actorAppUserId: c.req.header('x-od-app-user-id')?.trim() || scope.memberId }
              : {}),
            actorWorkspaceType: scope.workspaceType,
            nodeId: spec.editorNode.id,
            runId: effectiveRunId,
            orderSeq,
            writeToCanvas: true,
            clips: spec.clips,
            clipConfigs: spec.clipConfigs,
            audio: spec.audio,
            audioTracks: spec.audioTracks,
            subtitles: spec.subtitles,
            ...(Object.keys(spec.packaging).length > 0 ? { packaging: spec.packaging } : {}),
          },
        });
      }

      const responseJobs = targetEditorIds
        .map(id => jobByEditorId.get(id))
        .filter((j): j is TvInternalEditorStitchJobItem => Boolean(j));
      const primaryJob = firstCreatedJob ?? responseJobs[0];
      const response: TvInternalEditorStitchResponse = {
        jobId: primaryJob.jobId,
        runId: primaryJob.runId ?? effectiveRunId,
        executedRunId: effectiveRunId,
        projectId,
        canvasId: row.canvas_id,
        nodeId: primaryJob.nodeId,
        revision: finalRevision,
        status: primaryJob.status,
        stage: 'stitch',
        zeroCredit: true,
        costCredits: '0',
        editorNodeIds: targetEditorIds,
        jobIds: responseJobs.map(j => j.jobId),
        jobs: responseJobs,
        embedPath: embedPathFor(projectId, row.canvas_id),
      };
      return { status: 202 as const, body: response };
    }).catch(error => {
      const mapped = mapRouteError(error);
      if (mapped) return mapped;
      throw error;
    });

    if (outcome.status === 202 && updatedCanvasEvent) {
      await publishCanvasUpdated(bus, {
        workspaceId: scope.workspaceId,
        projectId,
        canvasId: updatedCanvasEvent.canvasId,
        revision: updatedCanvasEvent.revision,
        nodeId: updatedCanvasEvent.nodeId,
      });
    }

    if (outcome.status === 202 && pendingDispatches.length > 0) {
      const enqueuedJobIds: string[] = [];
      for (let i = 0; i < pendingDispatches.length; i += 1) {
        const dispatchItem = pendingDispatches[i];
        try {
          await bus.enqueueMedia(dispatchItem.payload);
          enqueuedJobIds.push(dispatchItem.jobId);
          await publishJobSnapshots(db, bus.client, scope.workspaceId, [dispatchItem.jobId]).catch(() => {
            // fail-open: SSE notification failure must not undo queued media stitch job
          });
        } catch (error) {
          // Isolate failure strictly to un-enqueued jobs; preserve already-enqueued jobs cleanly.
          const failedJobIds = pendingDispatches.slice(i).map(item => item.jobId);
          const msg = error instanceof Error ? error.message : 'Could not queue media stitching.';
          await transaction(db, async tx => {
            const failed = await tx.query(
              `UPDATE tv_jobs
               SET status = 'failed', error_code = 'MEDIA_STITCH_ENQUEUE_FAILED', error_message = $3
               WHERE workspace_id = $1 AND job_id = ANY($2::text[]) AND status = 'queued'`,
              [scope.workspaceId, failedJobIds, msg.slice(0, 500)],
            );
            if (activeRunIdForCleanup && failed.rowCount) {
              await tx.query(
                `UPDATE tv_dag_runs r SET status = CASE
                   WHEN EXISTS (SELECT 1 FROM tv_jobs j WHERE j.workspace_id = r.workspace_id AND j.run_id = r.run_id AND j.status IN ('queued','submitting','running','cancelling')) THEN 'running'
                   WHEN EXISTS (SELECT 1 FROM tv_jobs j WHERE j.workspace_id = r.workspace_id AND j.run_id = r.run_id AND j.status = 'failed') THEN 'failed'
                   ELSE r.status
                 END
                 WHERE r.workspace_id = $1 AND r.run_id = $2`,
                [scope.workspaceId, activeRunIdForCleanup],
              );
            }
          }).catch(() => {
            // fail-open: return 503 MEDIA_STITCH_ENQUEUE_FAILED even if best-effort cleanup update fails
          });
          await publishJobSnapshots(db, bus.client, scope.workspaceId, failedJobIds).catch(() => {});
          return c.json(
            {
              error: 'MEDIA_STITCH_ENQUEUE_FAILED',
              code: 'MEDIA_STITCH_ENQUEUE_FAILED',
              message: `MEDIA_STITCH_ENQUEUE_FAILED: ${msg}`,
              ...(enqueuedJobIds.length > 0 ? { enqueuedJobIds } : {}),
              failedJobIds,
            },
            503,
          );
        }
      }
    }

    return c.json(outcome.body, outcome.status);
  });

  // 9. Verified Pilot turns use the same Adapt service and queue as browser clients.
  const pilot = options.adaptation && pilotAdapt(db, options.adaptation, options.storage);
  if (pilot) app.post('/adapt/ingest', pilot.limit, pilot.ingest);
  async function handleInternalAdapt(c: Context) {
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') return c.json({ error: 'invalid_input' }, 400);
    const resolved = resolveInternalScope(c, {
      workspaceId: typeof raw.workspaceId === 'string' ? raw.workspaceId : undefined,
      memberId: typeof raw.memberId === 'string' ? raw.memberId : undefined,
      workspaceType: raw.workspaceType,
    });
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;
    const { workspaceId, memberId } = scope;
    const role = typeof raw.role === 'string' ? raw.role : c.req.header('x-od-member-role') || 'editor';
    if (!idStr.safeParse(memberId).success) return c.json({ error: 'invalid_member' }, 400);

    const subAction = typeof raw.subAction === 'string' ? raw.subAction.trim().toLowerCase() : '';
    const params = (raw.params && typeof raw.params === 'object' ? raw.params : {}) as Record<string, unknown>;
    const routeProjectId = c.req.param('projectId');
    if (routeProjectId) {
      const projAccess = await checkInternalProjectAccess(
        db,
        scope,
        routeProjectId,
        ['list', 'get', 'status'].includes(subAction) ? 'read' : 'write',
      );
      if (!projAccess.ok) return c.json(projAccess.body, projAccess.status);
    }

    const pilotHeaders = ['x-od-pilot-turn-id', 'x-od-auth-user-id']
      .some(name => c.req.header(name) !== undefined);
    if (pilot && (pilotHeaders || !['list', 'get', 'build_workflow'].includes(subAction))) {
      return pilot.invoke(c, { ...scope, role }, subAction, params);
    }

    // Preserve the existing S2S contract for non-Pilot callers.
    if (subAction === 'list') {
      const listed = await adaptSessions(db, workspaceId, undefined, scope);
      return c.json({ sessions: listed });
    }

    if (subAction === 'get') {
      const analysisId = typeof params.analysisId === 'string' ? params.analysisId.trim() : '';
      if (!analysisId) return c.json({ error: 'ANALYSIS_ID_REQUIRED' }, 400);
      const runId = typeof params.runId === 'string' && params.runId.trim() ? params.runId.trim() : undefined;
      const state = await adaptSession(db, workspaceId, analysisId, runId, false, scope);
      if (!state) return c.json({ error: 'ADAPT_SESSION_NOT_FOUND' }, 404);
      return c.json(state.detail);
    }

    if (subAction === 'build_workflow') {
      if (!scope.writable) return c.json({ error: 'FORBIDDEN' }, 403);
      const analysisId = typeof params.analysisId === 'string' ? params.analysisId.trim() : '';
      if (!analysisId) return c.json({ error: 'ANALYSIS_ID_REQUIRED' }, 400);
      const runId = typeof params.runId === 'string' && params.runId.trim() ? params.runId.trim() : undefined;
      const videoModel = typeof params.videoModel === 'string' && params.videoModel.trim() ? params.videoModel.trim() : undefined;
      const parsedDraft = params.draft !== undefined ? adaptDraftSchema.safeParse(params.draft) : undefined;
      if (parsedDraft && !parsedDraft.success) {
        return c.json(invalidInputBody(parsedDraft.error), 400);
      }

      const actor: WorkspaceActor = {
        workspaceId,
        workspaceType: scope.workspaceType,
        memberId,
        role,
        appUserId: memberId,
        writable: scope.writable,
      };
      const built = await transaction(db, async tx => {
        const state = await adaptSession(tx, workspaceId, analysisId, runId, true, scope);
        if (!state) return { status: 404 as const, body: { error: 'ADAPT_SESSION_NOT_FOUND' } };
        if (state.access !== 'writable') return { status: 403 as const, body: { error: 'FORBIDDEN' } };
        const draft = parsedDraft?.data ?? state.detail.draft;
        if (!draft?.shots?.length) {
          return {
            status: 422 as const,
            body: {
              error: 'ADAPT_DRAFT_REQUIRED',
              message: 'An adaptation script draft with at least one shot is required before building a workflow.',
            },
          };
        }
        if (!(await validAdaptDraft(tx, workspaceId, state.doc, state.detail.activeRunId, draft))) {
          return { status: 422 as const, body: { error: 'INVALID_ADAPT_DRAFT' } };
        }
        if (state.detail.workflow) {
          return { status: 200 as const, body: { workflow: state.detail.workflow } };
        }
        const workflow = await buildAdaptWorkflow(tx, actor, state.doc, state.detail.activeRunId, draft, videoModel);
        return { status: 201 as const, body: { workflow } };
      });
      return c.json(built.body, built.status);
    }

    if (subAction === 'analyze' || subAction === 'draft_script') {
      const urlCandidate =
        typeof params.videoUrl === 'string'
          ? params.videoUrl
          : typeof params.referenceUrl === 'string'
            ? params.referenceUrl
            : '';
      if (urlCandidate && isSocialBlockedUrl(urlCandidate)) {
        return c.json(
          {
            code: 'SOCIAL_VIDEO_URL_UNSUPPORTED',
            error: 'Social video links cannot be scraped in cloud; upload a local MP4 file instead.',
            actionRequired: 'upload_local_mp4',
          },
          422,
        );
      }
      return c.json(
        {
          code: 'ADAPT_ASYNC_SESSION_REQUIRED',
          error: 'ADAPT_ASYNC_SESSION_REQUIRED',
          message:
            'Async adaptation analysis and script drafting require a browser OpenTV session; S2S calls support list, get, and build_workflow for existing sessions.',
          subAction,
        },
        501,
      );
    }

    return c.json(
      {
        error: 'invalid_sub_action',
        allowed: ['list', 'get', 'build_workflow', 'analyze', 'draft_script'],
      },
      400,
    );
  }

  app.post('/adapt', handleInternalAdapt);
  app.post('/projects/:projectId/adapt', handleInternalAdapt);

  // 10. Sculta 3D zero-GPU spatial blocking (honest offline health & 501 unavailable)
  app.get('/sculta/health', async c => {
    await db.query('SELECT 1');
    return c.json({ ok: true, mode: 'worker-media-offline', ready: false });
  });

  app.post('/projects/:projectId/sculta', async c => {
    const projectId = c.req.param('projectId');
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') return c.json({ error: 'invalid_input' }, 400);
    const subAction = typeof raw.subAction === 'string' ? raw.subAction.trim().toLowerCase() : '';
    if (subAction === 'health') {
      await db.query('SELECT 1');
      return c.json({ ok: true, mode: 'worker-media-offline', ready: false });
    }
    if (subAction === 'create_scene' || subAction === 'update_scene' || subAction === 'render_views') {
      const resolved = resolveInternalScope(c, {
        workspaceId: typeof raw.workspaceId === 'string' ? raw.workspaceId : undefined,
        memberId: typeof raw.memberId === 'string' ? raw.memberId : undefined,
        workspaceType: raw.workspaceType,
      });
      if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
      const access = await checkInternalProjectAccess(
        db,
        resolved.scope,
        projectId,
        subAction === 'render_views' ? 'read' : 'write',
      );
      if (!access.ok) return c.json(access.body, access.status);
      return c.json(
        {
          code: 'SCULTA_CLOUD_UNAVAILABLE',
          error: 'SCULTA_CLOUD_UNAVAILABLE',
          message: 'Sculta 3D spatial blocking is currently unavailable in cloud (worker-media-offline).',
          mode: 'worker-media-offline',
          ready: false,
          subAction,
        },
        501,
      );
    }
    return c.json(
      {
        error: 'invalid_sub_action',
        allowed: ['health', 'create_scene', 'update_scene', 'render_views'],
      },
      400,
    );
  });

  // 11. Canonical Interactive Story read & author (validated via OpenTV interactive/schema.ts)
  function parseInteractiveAspectRatio(raw: unknown): StoryAspectRatio | undefined {
    if (raw === undefined) return undefined;
    if (raw === '9:16' || raw === '16:9') return raw;
    throw new Denied(400, 'INVALID_ASPECT_RATIO');
  }

  function pickInteractiveVariableId(rec: Record<string, unknown>): string | undefined {
    const candidate = [
      rec.variableId,
      rec.variable_id,
      rec.varId,
      rec.var_id,
      rec.variable,
      rec.variableName,
      rec.varName,
      rec.key,
      rec.var,
      rec.name,
      rec.target,
      rec.field,
      rec.flag,
      rec.id,
    ].find(v => typeof v === 'string' && v.trim().length > 0) as string | undefined;
    return candidate?.trim();
  }

  function normalizeInteractiveCondition(raw: unknown): unknown {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
    const cond = raw as Record<string, unknown>;
    const rawClauses = Array.isArray(cond.clauses)
      ? cond.clauses
      : Array.isArray(cond.conditions)
        ? cond.conditions
        : pickInteractiveVariableId(cond)
          ? [cond]
          : undefined;
    if (!rawClauses) return raw;
    const opAlias: Record<string, string> = {
      '=': 'eq', '==': 'eq', '===': 'eq', equals: 'eq',
      '!=': 'neq', '!==': 'neq', ne: 'neq',
      '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte',
    };
    const clauses = rawClauses.map(entry => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
      const c = entry as Record<string, unknown>;
      const varId = pickInteractiveVariableId(c);
      const rawOp = typeof c.op === 'string' ? c.op.trim().toLowerCase()
        : typeof c.operator === 'string' ? c.operator.trim().toLowerCase() : '';
      const mappedOp = rawOp ? (opAlias[rawOp] ?? rawOp) : (c.value !== undefined ? 'eq' : '');
      return {
        ...c,
        ...(varId ? { variableId: varId } : {}),
        ...(mappedOp ? { op: mappedOp } : {}),
      };
    });
    const mode = cond.mode === 'any' || cond.mode === 'all' ? cond.mode : 'all';
    return { mode, clauses };
  }

  function parseShorthandEffectValue(varId: string, rawVal: unknown): Record<string, unknown> {
    if (typeof rawVal === 'string') {
      const m = /^([+-])\s*(\d+(?:\.\d+)?)$/.exec(rawVal.trim());
      if (m) {
        return { variableId: varId, op: m[1] === '-' ? 'sub' : 'add', value: Number(m[2]) };
      }
      if (rawVal.trim().toLowerCase() === 'toggle') {
        return { variableId: varId, op: 'toggle' };
      }
    }
    return { variableId: varId, op: 'set', value: rawVal };
  }

  const EFFECT_META_KEYS = new Set([
    'variableId', 'variable_id', 'varId', 'var_id', 'variable', 'variableName', 'varName',
    'key', 'var', 'name', 'target', 'field', 'flag', 'id',
    'op', 'operator', 'action', 'value', 'delta', 'amount', 'type',
  ]);

  function normalizeInteractiveEffects(raw: unknown): unknown {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const mapObj = raw as Record<string, unknown>;
      if (pickInteractiveVariableId(mapObj)) {
        return normalizeInteractiveEffects([mapObj]);
      }
      const entries = Object.entries(mapObj).filter(([k]) => k.trim().length > 0 && !EFFECT_META_KEYS.has(k));
      if (entries.length > 0) {
        return entries.map(([k, v]) => parseShorthandEffectValue(k.trim(), v));
      }
      return raw;
    }
    if (!Array.isArray(raw)) return raw;
    const opAlias: Record<string, string> = {
      '=': 'set', assign: 'set',
      '+': 'add', '+=': 'add', inc: 'add', increment: 'add',
      '-': 'sub', '-=': 'sub', dec: 'sub', decrement: 'sub',
      flip: 'toggle', invert: 'toggle',
    };
    return raw.map(entry => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
      const e = entry as Record<string, unknown>;
      const varId = pickInteractiveVariableId(e);
      if (!varId) {
        const kv = Object.entries(e).filter(([k]) => k.trim().length > 0 && !EFFECT_META_KEYS.has(k));
        if (kv.length === 1) {
          return parseShorthandEffectValue(kv[0][0].trim(), kv[0][1]);
        }
      }
      const rawOp = typeof e.op === 'string' ? e.op.trim().toLowerCase()
        : typeof e.operator === 'string' ? e.operator.trim().toLowerCase()
          : typeof e.action === 'string' ? e.action.trim().toLowerCase() : '';
      let mappedOp = opAlias[rawOp] ?? rawOp;
      let val = e.value ?? e.delta ?? e.amount;
      if (!mappedOp) {
        if (e.delta !== undefined) {
          if (typeof e.delta === 'number' && Number.isFinite(e.delta) && e.delta < 0) {
            mappedOp = 'sub';
            val = Math.abs(e.delta);
          } else {
            mappedOp = 'add';
          }
        } else if (val !== undefined) {
          mappedOp = 'set';
        }
      }
      return {
        ...e,
        ...(varId ? { variableId: varId } : {}),
        ...(mappedOp ? { op: mappedOp } : {}),
        ...(val !== undefined ? { value: val } : {}),
      };
    });
  }

  function normalizeInteractiveNode(
    raw: unknown, index: number, cast: InteractiveStoryDocument['cast'], previous?: StoryNode,
  ): StoryNode {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Denied(400, 'INVALID_STORY_NODE');
    }
    const patch = raw as Record<string, unknown>;
    const n = previous ? {
      ...previous, ...patch, id: previous.id,
      position: patch.position && typeof patch.position === 'object' && !Array.isArray(patch.position) ? patch.position : previous.position,
      media: mergePreservingInteractiveMedia(previous.media, patch.media),
    } as Record<string, unknown> : patch;
    const rawRole =
      typeof n.role === 'string' && n.role.trim()
        ? n.role.trim().toLowerCase()
        : typeof n.type === 'string' && n.type.trim()
          ? n.type.trim().toLowerCase()
          : 'main';
    const role: StoryNode['role'] =
      rawRole === 'branch' || rawRole === 'choice' || rawRole === 'decision'
        ? 'branch'
        : rawRole === 'converge' || rawRole === 'merge'
          ? 'converge'
          : rawRole === 'ending' || rawRole === 'end'
            ? 'ending'
            : rawRole === 'main' || rawRole === 'start' || rawRole === 'opening' || rawRole === 'intro' || rawRole === 'scene'
              ? 'main'
              : (rawRole as StoryNode['role']);
    const nodeId = typeof n.id === 'string' && n.id.trim() ? n.id.trim() : `scene-${index + 1}`;
    const nodeTitle =
      typeof n.title === 'string' && n.title.trim()
        ? n.title.trim()
        : typeof n.label === 'string' && n.label.trim()
          ? n.label.trim()
          : nodeId;
    const rawPos = n.position && typeof n.position === 'object' && !Array.isArray(n.position)
      ? (n.position as Record<string, unknown>)
      : undefined;
    const position =
      typeof rawPos?.x === 'number' && typeof rawPos?.y === 'number'
        ? { x: rawPos.x, y: rawPos.y }
        : { x: 64 + index * 320, y: 64 };
    const rawMedia = n.media && typeof n.media === 'object' && !Array.isArray(n.media)
      ? (n.media as Record<string, unknown>)
      : undefined;
    const media = rawMedia
      ? {
          kind: (typeof rawMedia.kind === 'string' ? rawMedia.kind : 'placeholder') as StoryNode['media']['kind'],
          durationMs: typeof rawMedia.durationMs === 'number' && rawMedia.durationMs > 0 ? rawMedia.durationMs : 8000,
          ...rawMedia,
        }
      : { kind: 'placeholder' as const, durationMs: 8000 };
    const choices = Array.isArray(n.choices)
      ? n.choices.map((choice, cIdx) => {
          if (!choice || typeof choice !== 'object' || Array.isArray(choice)) return choice;
          const ch = choice as Record<string, unknown>;
          const label =
            typeof ch.label === 'string' && ch.label.trim()
              ? ch.label
              : typeof ch.text === 'string' && ch.text.trim()
                ? ch.text
                : typeof ch.title === 'string' && ch.title.trim()
                  ? ch.title
                  : `Choice ${cIdx + 1}`;
          const targetCandidate = [ch.targetNodeId, ch.target, ch.next, ch.to, ch.nextNodeId].find(
            v => typeof v === 'string' && v.trim().length > 0,
          ) as string | undefined;
          return {
            ...ch,
            id: typeof ch.id === 'string' && ch.id.trim() ? ch.id.trim() : `${nodeId}-choice-${cIdx + 1}`,
            label,
            targetNodeId: targetCandidate?.trim() ?? null,
            ...(ch.condition !== undefined ? { condition: normalizeInteractiveCondition(ch.condition) } : {}),
            ...(ch.effects !== undefined ? { effects: normalizeInteractiveEffects(ch.effects) } : {}),
          };
        })
      : [];
    const events = Array.isArray(n.events)
      ? n.events.map(ev => {
          if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return ev;
          const e = ev as Record<string, unknown>;
          return {
            ...e,
            ...(e.effects !== undefined ? { effects: normalizeInteractiveEffects(e.effects) } : {}),
            ...(Array.isArray(e.branches)
              ? {
                  branches: e.branches.map(br => {
                    if (!br || typeof br !== 'object' || Array.isArray(br)) return br;
                    const b = br as Record<string, unknown>;
                    return {
                      ...b,
                      ...(b.condition !== undefined ? { condition: normalizeInteractiveCondition(b.condition) } : {}),
                      ...(b.effects !== undefined ? { effects: normalizeInteractiveEffects(b.effects) } : {}),
                    };
                  }),
                }
              : {}),
            ...(e.hotspot && typeof e.hotspot === 'object' && !Array.isArray(e.hotspot)
              ? {
                  hotspot: {
                    ...(e.hotspot as Record<string, unknown>),
                    ...((e.hotspot as Record<string, unknown>).effects !== undefined
                      ? { effects: normalizeInteractiveEffects((e.hotspot as Record<string, unknown>).effects) }
                      : {}),
                  },
                }
              : {}),
            ...(e.qte && typeof e.qte === 'object' && !Array.isArray(e.qte)
              ? {
                  qte: {
                    ...(e.qte as Record<string, unknown>),
                    ...((e.qte as Record<string, unknown>).successEffects !== undefined
                      ? { successEffects: normalizeInteractiveEffects((e.qte as Record<string, unknown>).successEffects) }
                      : {}),
                    ...((e.qte as Record<string, unknown>).failEffects !== undefined
                      ? { failEffects: normalizeInteractiveEffects((e.qte as Record<string, unknown>).failEffects) }
                      : {}),
                  },
                }
              : {}),
          };
        })
      : [];
    const ending =
      n.ending && typeof n.ending === 'object' && !Array.isArray(n.ending)
        ? {
            id: typeof (n.ending as Record<string, unknown>).id === 'string'
              ? String((n.ending as Record<string, unknown>).id)
              : `${nodeId}-ending`,
            title: typeof (n.ending as Record<string, unknown>).title === 'string'
              ? String((n.ending as Record<string, unknown>).title)
              : nodeTitle,
            kind: (typeof (n.ending as Record<string, unknown>).kind === 'string'
              ? (n.ending as Record<string, unknown>).kind
              : 'neutral') as NonNullable<StoryNode['ending']>['kind'],
            ...(typeof (n.ending as Record<string, unknown>).summary === 'string'
              ? { summary: String((n.ending as Record<string, unknown>).summary) }
              : {}),
          }
        : role === 'ending'
          ? { id: `${nodeId}-ending`, title: nodeTitle, kind: 'neutral' as const }
          : undefined;
    const summary =
      typeof n.summary === 'string'
        ? n.summary
        : typeof n.description === 'string'
          ? n.description
          : typeof n.text === 'string'
            ? n.text
            : undefined;
    const visualPrompt =
      typeof n.visualPrompt === 'string'
        ? n.visualPrompt
        : typeof n.prompt === 'string'
          ? n.prompt
          : undefined;

    return {
      ...n,
      ...normalizeNodeSettings(patch, cast, previous),
      ...(typeof n.nextNodeId === 'string' ? { nextNodeId: n.nextNodeId.trim() } : {}),
      id: nodeId,
      code: typeof n.code === 'string' && n.code.trim() ? n.code.trim() : String(index + 1).padStart(2, '0'),
      title: nodeTitle,
      role,
      ...(summary !== undefined ? { summary } : {}),
      ...(visualPrompt !== undefined ? { visualPrompt } : {}),
      position,
      media,
      choices,
      events,
      ...(ending ? { ending } : {}),
    } as StoryNode;
  }

  function hydrateExistingStoryRow(row: { project_id: string; story_id: string; draft: Record<string, unknown> }): InteractiveStoryDocument {
    if (!row.draft || !Object.keys(row.draft).length) {
      const blank = createBlankStory({ projectId: row.project_id, storyId: row.story_id });
      blank.nodes[0].role = 'ending';
      blank.nodes[0].media.placeholderConfirmed = true;
      return blank;
    }
    return normalizeStoredStoryIds(storySchema.parse({ ...row.draft, projectId: row.project_id, id: row.story_id }));
  }

  function normalizeInteractiveVariables(rawVars: unknown): unknown[] {
    if (!Array.isArray(rawVars)) return [];
    return rawVars.map((entry, idx) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
      const rec = entry as Record<string, unknown>;
      const rawId =
        (typeof rec.id === 'string' && rec.id.trim())
        || (typeof rec.key === 'string' && rec.key.trim())
        || (typeof rec.variableId === 'string' && rec.variableId.trim())
        || (typeof rec.name === 'string' && rec.name.trim())
        || `var_${idx + 1}`;
      const rawName =
        (typeof rec.name === 'string' && rec.name.trim())
        || (typeof rec.label === 'string' && rec.label.trim())
        || (typeof rec.title === 'string' && rec.title.trim())
        || rawId;
      const rawInit = rec.initialValue ?? rec.defaultValue ?? rec.default ?? rec.value;
      const declaredType = typeof rec.type === 'string' ? rec.type.trim().toLowerCase() : '';
      let type: 'number' | 'boolean';
      let initialValue: number | boolean;
      if (typeof rawInit === 'boolean') {
        type = declaredType === 'number' ? 'number' : 'boolean';
        initialValue = type === 'number' ? (rawInit ? 1 : 0) : rawInit;
      } else if (typeof rawInit === 'number' && Number.isFinite(rawInit)) {
        type = declaredType === 'boolean' ? 'boolean' : 'number';
        initialValue = type === 'boolean' ? Boolean(rawInit) : rawInit;
      } else if (typeof rawInit === 'string') {
        const lower = rawInit.trim().toLowerCase();
        if (lower === 'true' || lower === 'false') {
          type = 'boolean';
          initialValue = lower === 'true';
        } else {
          const num = Number(lower);
          if (lower !== '' && Number.isFinite(num)) {
            type = 'number';
            initialValue = num;
          } else {
            type = declaredType === 'boolean' || declaredType === 'bool' ? 'boolean' : 'number';
            initialValue = type === 'boolean' ? false : 0;
          }
        }
      } else {
        type = declaredType === 'boolean' || declaredType === 'bool' ? 'boolean' : 'number';
        initialValue = type === 'boolean' ? false : 0;
      }
      return {
        ...rec,
        id: rawId,
        name: rawName,
        type,
        initialValue,
      };
    });
  }

  function buildCanonicalInteractiveStory(input: {
    projectId: string;
    storyId: string;
    title?: string;
    aspectRatio?: StoryAspectRatio;
    canvasId?: string;
    storyInput: Record<string, unknown>;
    warnings: string[];
    previous?: InteractiveStoryDocument;
  }): InteractiveStoryDocument {
    const rawStory = input.storyInput;
    const rawStoryAspect = rawStory ? parseInteractiveAspectRatio(rawStory.aspectRatio) : undefined;
    const aspectRatio = input.aspectRatio ?? rawStoryAspect ?? input.previous?.aspectRatio ?? '16:9';
    const base = createBlankStory({
      projectId: input.projectId,
      storyId: input.storyId,
      title: input.title ?? (typeof rawStory?.title === 'string' && rawStory.title.trim() ? rawStory.title.trim() : undefined),
      aspectRatio,
      sourceCanvasId: input.canvasId ?? (typeof rawStory?.sourceCanvasId === 'string' ? rawStory.sourceCanvasId : undefined),
    });

    const settings = normalizeStorySettings(rawStory, input.previous, input.warnings);
    const previousById = new Map((input.previous?.nodes ?? []).map(n => [n.id, n]));
    const nodes = Array.isArray(rawStory.nodes)
      ? rawStory.nodes.map((node, idx) => {
          if (node && typeof node === 'object' && !Array.isArray(node)) {
            const rec = node as Record<string, unknown>;
            const prevNode = typeof rec.id === 'string' ? previousById.get(rec.id.trim()) : undefined;
            if (prevNode) {
              const restoredMedia = mergePreservingInteractiveMedia(prevNode.media, rec.media);
              return normalizeInteractiveNode(
                { ...rec, ...(restoredMedia ? { media: restoredMedia } : {}) },
                idx, settings.cast,
              );
            }
          }
          return normalizeInteractiveNode(node, idx, settings.cast);
        })
      : base.nodes;
    const startNodeId =
      typeof rawStory.startNodeId === 'string' && rawStory.startNodeId.trim()
        ? rawStory.startNodeId.trim()
        : typeof rawStory.start === 'string' && rawStory.start.trim()
          ? rawStory.start.trim()
          : nodes[0]?.id ?? base.startNodeId;
    const title =
      input.title
      ?? (typeof rawStory.title === 'string' && rawStory.title.trim() ? rawStory.title.trim() : base.title);

    const restoredRawStory = input.previous ? restoreOmittedStoryInlineMedia(rawStory, input.previous) : rawStory;
    return storySchema.parse({
      ...base,
      ...restoredRawStory,
      ...settings,
      schemaVersion: INTERACTIVE_SCHEMA_VERSION,
      storyVersion: input.previous ? input.previous.storyVersion : (typeof rawStory.storyVersion === 'number' ? rawStory.storyVersion : 1),
      id: input.storyId,
      projectId: input.projectId,
      title,
      aspectRatio,
      startNodeId,
      variables: normalizeInteractiveVariables(rawStory.variables),
      nodes,
      ...(input.canvasId ? { sourceCanvasId: input.canvasId } : {}),
      ...(input.previous ? { revision: input.previous.revision, createdAt: input.previous.createdAt } : {}),
    });
  }

  async function lockInteractiveStoryRow(tx: PoolClient, workspaceId: string, storyId: string) {
    const { rows } = await tx.query<{ project_id: string; story_id: string; draft: Record<string, unknown> }>(
      `SELECT project_id, story_id, draft FROM tv_interactive_stories
       WHERE workspace_id = $1 AND story_id = $2 FOR UPDATE`,
      [workspaceId, storyId],
    );
    return rows[0];
  }

  const INLINE_MEDIA_OMITTED_MARKER = '[inline-media-omitted]';

  function isBulkyInlineDataUri(value: unknown): boolean {
    return typeof value === 'string' && value.startsWith('data:') && (value.startsWith('data:image/svg+xml') || value.length > 512);
  }

  function sanitizeInlineMediaRecord(raw: unknown): unknown {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
    const rec = raw as Record<string, unknown>;
    const out: Record<string, unknown> = { ...rec };
    for (const key of ['url', 'posterUrl', 'assetPath', 'posterPath', 'audioUrl', 'audioPath'] as const) {
      if (isBulkyInlineDataUri(out[key])) {
        out[key] = INLINE_MEDIA_OMITTED_MARKER;
      }
    }
    if (out.previousMedia && typeof out.previousMedia === 'object' && !Array.isArray(out.previousMedia)) {
      out.previousMedia = sanitizeInlineMediaRecord(out.previousMedia);
    }
    return out;
  }

  function sanitizeInteractiveStoryForAgentResponse<T extends Record<string, unknown>>(story: T): T {
    const out: Record<string, unknown> = { ...story };
    if (isBulkyInlineDataUri(out.coverUrl)) {
      out.coverUrl = INLINE_MEDIA_OMITTED_MARKER;
    }
    if (isBulkyInlineDataUri(out.coverAssetPath)) {
      out.coverAssetPath = INLINE_MEDIA_OMITTED_MARKER;
    }
    if (Array.isArray(out.cast)) {
      out.cast = out.cast.map(member => {
        if (!member || typeof member !== 'object' || Array.isArray(member)) return member;
        const m = member as Record<string, unknown>;
        return {
          ...m,
          ...(isBulkyInlineDataUri(m.referenceUrl) ? { referenceUrl: INLINE_MEDIA_OMITTED_MARKER } : {}),
          ...(isBulkyInlineDataUri(m.referenceAssetPath) ? { referenceAssetPath: INLINE_MEDIA_OMITTED_MARKER } : {}),
        };
      });
    }
    if (Array.isArray(out.nodes)) {
      out.nodes = out.nodes.map(node => {
        if (!node || typeof node !== 'object' || Array.isArray(node)) return node;
        const n = node as Record<string, unknown>;
        return {
          ...n,
          ...(n.media !== undefined ? { media: sanitizeInlineMediaRecord(n.media) } : {}),
        };
      });
    }
    return out as T;
  }

  function hasSubstantiveInteractiveMedia(media: unknown): boolean {
    if (!media || typeof media !== 'object' || Array.isArray(media)) return false;
    const m = media as Record<string, unknown>;
    if (typeof m.kind === 'string' && m.kind !== 'placeholder') return true;
    return Boolean(
      (typeof m.url === 'string' && m.url.trim() && m.url !== INLINE_MEDIA_OMITTED_MARKER)
      || (typeof m.posterUrl === 'string' && m.posterUrl.trim() && m.posterUrl !== INLINE_MEDIA_OMITTED_MARKER)
      || (typeof m.assetPath === 'string' && m.assetPath.trim() && m.assetPath !== INLINE_MEDIA_OMITTED_MARKER)
      || (typeof m.sourceCanvasNodeId === 'string' && m.sourceCanvasNodeId.trim()),
    );
  }

  function mergePreservingInteractiveMedia(
    existingMedia: StoryNode['media'] | undefined,
    incomingMedia: unknown,
  ): Record<string, unknown> | undefined {
    if (!existingMedia) {
      return incomingMedia && typeof incomingMedia === 'object' && !Array.isArray(incomingMedia)
        ? (incomingMedia as Record<string, unknown>)
        : undefined;
    }
    if (!incomingMedia || typeof incomingMedia !== 'object' || Array.isArray(incomingMedia)) {
      return { ...existingMedia };
    }
    const inc = incomingMedia as Record<string, unknown>;
    const existingHasRealMedia = hasSubstantiveInteractiveMedia(existingMedia);
    const incomingIsPlaceholderOnly =
      (!inc.kind || inc.kind === 'placeholder') && !hasSubstantiveInteractiveMedia(inc);
    if (existingHasRealMedia && incomingIsPlaceholderOnly) {
      return {
        ...existingMedia,
        ...(typeof inc.durationMs === 'number' && inc.durationMs > 0 ? { durationMs: inc.durationMs } : {}),
      };
    }
    const merged: Record<string, unknown> = { ...existingMedia, ...inc };
    const existingRec = existingMedia as unknown as Record<string, unknown>;
    for (const key of ['url', 'posterUrl', 'assetPath', 'posterPath', 'audioUrl', 'audioPath'] as const) {
      if (merged[key] === INLINE_MEDIA_OMITTED_MARKER) {
        if (existingRec[key] !== undefined) {
          merged[key] = existingRec[key];
        } else {
          delete merged[key];
        }
      }
    }
    return merged;
  }

  function restoreOmittedStoryInlineMedia(
    rawStory: Record<string, unknown>,
    previous: InteractiveStoryDocument,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = {
      ...rawStory,
      ...(rawStory.coverUrl === INLINE_MEDIA_OMITTED_MARKER ? { coverUrl: previous.coverUrl } : {}),
      ...(rawStory.coverAssetPath === INLINE_MEDIA_OMITTED_MARKER ? { coverAssetPath: previous.coverAssetPath } : {}),
    };
    return out;
  }

  function toStoryGraph(
    row: { story_id: string; project_id: string; draft: Record<string, unknown> },
    mode: 'full' | 'summary' = 'full',
  ): TvInternalInteractiveStoryGraph {
    const sanitizedDraft = row.draft ? sanitizeInteractiveStoryForAgentResponse(row.draft) : {};
    return {
      ...(mode === 'full' ? sanitizedDraft : {}),
      id: row.story_id,
      projectId: row.project_id,
      title: typeof sanitizedDraft.title === 'string' ? sanitizedDraft.title : undefined,
      ...(typeof sanitizedDraft.revision === 'string' && sanitizedDraft.revision.trim() ? { revision: sanitizedDraft.revision.trim() } : {}),
      ...(typeof sanitizedDraft.sourceCanvasId === 'string' && sanitizedDraft.sourceCanvasId.trim() ? { sourceCanvasId: sanitizedDraft.sourceCanvasId.trim() } : {}),
      ...(typeof sanitizedDraft.updatedAt === 'string' && sanitizedDraft.updatedAt.trim() ? { updatedAt: sanitizedDraft.updatedAt.trim() } : {}),
      startNodeId: typeof sanitizedDraft.startNodeId === 'string' ? sanitizedDraft.startNodeId : '',
      nodes: Array.isArray(sanitizedDraft.nodes) ? (sanitizedDraft.nodes as TvInternalInteractiveStoryGraph['nodes']) : [],
    };
  }

  app.get('/projects/:projectId/interactive', async c => {
    const projectId = c.req.param('projectId');
    const resolved = resolveInternalScope(c);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;
    const workspaceId = scope.workspaceId;
    const storyId = c.req.query('storyId') ?? null;
    const isList = c.req.query('list') === '1';
    const access = await checkInternalProjectAccess(db, scope, projectId, 'read');
    if (!access.ok) return c.json(access.body, access.status);
    if (isList) {
      const { rows } = await db.query<{ story_id: string; project_id: string; draft: Record<string, unknown> }>(
        `SELECT story_id, project_id, draft FROM tv_interactive_stories
         WHERE workspace_id = $1 AND project_id = $2
         ORDER BY draft->>'updatedAt' DESC NULLS LAST, story_id`,
        [workspaceId, projectId],
      );
      return c.json({ stories: rows.map(row => toStoryGraph(row, 'summary')) });
    }
    const { rows } = await db.query<{ story_id: string; project_id: string; draft: Record<string, unknown> }>(
      `SELECT story_id, project_id, draft FROM tv_interactive_stories
       WHERE workspace_id = $1 AND project_id = $2 AND ($3::text IS NULL OR story_id = $3)
       ORDER BY draft->>'updatedAt' DESC NULLS LAST, story_id LIMIT 1`,
      [workspaceId, projectId, storyId],
    );
    if (!rows.length) return c.json({ error: 'STORY_NOT_FOUND' }, 404);
    return c.json(toStoryGraph(rows[0]));
  });

  app.post('/projects/:projectId/interactive', async c => {
    const projectId = c.req.param('projectId');
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') return c.json({ error: 'invalid_input' }, 400);
    const resolved = resolveInternalScope(c, {
      workspaceId: typeof raw.workspaceId === 'string' ? raw.workspaceId : undefined,
      memberId: typeof raw.memberId === 'string' ? raw.memberId : undefined,
      workspaceType: raw.workspaceType,
    });
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;
    const workspaceId = scope.workspaceId;
    const subAction = typeof raw.subAction === 'string' ? raw.subAction.trim().toLowerCase() : '';
    const params = (raw.params && typeof raw.params === 'object' ? raw.params : {}) as Record<string, unknown>;

    // Defense-in-depth: read-only subActions never mutate tv_interactive_stories.
    if (subAction === 'list') {
      const access = await checkInternalProjectAccess(db, scope, projectId, 'read');
      if (!access.ok) return c.json(access.body, access.status);
      const { rows } = await db.query<{ story_id: string; project_id: string; draft: Record<string, unknown> }>(
        `SELECT story_id, project_id, draft FROM tv_interactive_stories
         WHERE workspace_id = $1 AND project_id = $2
         ORDER BY draft->>'updatedAt' DESC NULLS LAST, story_id`,
        [workspaceId, projectId],
      );
      return c.json({ stories: rows.map(row => toStoryGraph(row, 'summary')) });
    }
    if (subAction === 'get') {
      const access = await checkInternalProjectAccess(db, scope, projectId, 'read');
      if (!access.ok) return c.json(access.body, access.status);
      const requestedStoryId = typeof params.storyId === 'string' && params.storyId.trim() ? params.storyId.trim() : null;
      const { rows } = await db.query<{ story_id: string; project_id: string; draft: Record<string, unknown> }>(
        `SELECT story_id, project_id, draft FROM tv_interactive_stories
         WHERE workspace_id = $1 AND project_id = $2 AND ($3::text IS NULL OR story_id = $3)
         ORDER BY draft->>'updatedAt' DESC NULLS LAST, story_id LIMIT 1`,
        [workspaceId, projectId, requestedStoryId],
      );
      if (!rows.length) return c.json({ error: 'STORY_NOT_FOUND' }, 404);
      return c.json(toStoryGraph(rows[0]));
    }

    if (!['create', 'replace', 'update', 'link_node', 'import_canvas'].includes(subAction)) {
      return c.json(
        {
          error: 'invalid_sub_action',
          allowed: ['get', 'list', 'create', 'replace', 'update', 'link_node', 'import_canvas'],
        },
        400,
      );
    }

    const writeAccess = await checkInternalProjectAccess(db, scope, projectId, 'write');
    if (!writeAccess.ok) return c.json(writeAccess.body, writeAccess.status);

    try {
      const title = typeof params.title === 'string' && params.title.trim() ? params.title.trim() : undefined;
      const aspectRatio = parseInteractiveAspectRatio(params.aspectRatio);
      const canvasId = typeof params.canvasId === 'string' && params.canvasId.trim() ? params.canvasId.trim() : undefined;
      const rawStoryObj = extractStoryInputFromParams(params);
      const warnings: string[] = [];

      if (subAction === 'create' || subAction === 'replace') {
        const requestedStoryId =
          typeof params.storyId === 'string' && params.storyId.trim()
            ? params.storyId.trim()
            : typeof rawStoryObj?.id === 'string' && rawStoryObj.id.trim()
              ? rawStoryObj.id.trim()
              : `story-${randomUUID()}`;
        const storyId = storyIdSchema.parse(requestedStoryId);

        const saved = await transaction(db, async tx => {
          const existingRow = await lockInteractiveStoryRow(tx, workspaceId, storyId);
          if (existingRow && existingRow.project_id !== projectId) {
            throw new Denied(409, 'STORY_PROJECT_CONFLICT');
          }
          if (subAction === 'create' && existingRow) {
            throw new Denied(409, 'STORY_ALREADY_EXISTS');
          }
          const previous = existingRow ? hydrateExistingStoryRow(existingRow) : undefined;
          let candidate: InteractiveStoryDocument;
          if (!Array.isArray(rawStoryObj.nodes) && !previous && (params.mode === 'template' || params.mode === 'script' || params.mode === 'blank')) {
            const generated = createInteractiveStory(projectId, {
              mode: params.mode,
              ...(typeof params.templateId === 'string' ? { templateId: params.templateId } : {}),
              ...(typeof params.scriptText === 'string' ? { scriptText: params.scriptText } : {}),
              ...(title ? { title } : {}),
              ...(aspectRatio ? { aspectRatio } : {}),
              ...(canvasId ? { sourceCanvasId: canvasId } : {}),
            });
            candidate = storySchema.parse({
              ...generated, ...normalizeStorySettings(rawStoryObj, generated, warnings), id: storyId, projectId,
            });
          } else {
            candidate = buildCanonicalInteractiveStory({
              projectId,
              storyId,
              title,
              aspectRatio,
              canvasId,
              storyInput: rawStoryObj,
              warnings,
              previous,
            });
          }
          return saveInteractiveStory(tx, workspaceId, candidate, previous);
        });
        return c.json(
          { projectId, storyId: saved.id, saved: true, ...(warnings.length ? { warnings } : {}), story: sanitizeInteractiveStoryForAgentResponse(saved as unknown as Record<string, unknown>) },
          subAction === 'create' ? 201 : 200,
        );
      }

      const resolveRequestedStoryId = async (explicitStoryId: string): Promise<
        | { ok: true; storyId: string }
        | { ok: false; status: 400 | 404; body: Record<string, unknown> }
      > => {
        if (explicitStoryId) return { ok: true, storyId: explicitStoryId };
        const { rows } = await db.query<{ story_id: string }>(
          `SELECT story_id FROM tv_interactive_stories
           WHERE workspace_id = $1 AND project_id = $2
           ORDER BY draft->>'updatedAt' DESC NULLS LAST, story_id LIMIT 10`,
          [workspaceId, projectId],
        );
        if (rows.length === 1) return { ok: true, storyId: rows[0].story_id };
        if (rows.length === 0) return { ok: false, status: 404, body: { error: 'STORY_NOT_FOUND' } };
        const ids = rows.map(r => r.story_id);
        return {
          ok: false,
          status: 400,
          body: {
            error: 'STORY_ID_REQUIRED',
            availableStoryIds: ids,
            message: `STORY_ID_REQUIRED: Multiple interactive stories exist on project "${projectId}". Specify params.storyId (available: ${ids.join(', ')}).`,
          },
        };
      };

      if (subAction === 'update') {
        const explicitStoryId =
          typeof params.storyId === 'string' && params.storyId.trim()
            ? params.storyId.trim()
            : typeof rawStoryObj?.id === 'string' && rawStoryObj.id.trim()
              ? rawStoryObj.id.trim()
              : '';
        const resolved = await resolveRequestedStoryId(explicitStoryId);
        if (!resolved.ok) {
          return c.json(resolved.body, resolved.status);
        }
        const storyId = storyIdSchema.parse(resolved.storyId);

        const saved = await transaction(db, async tx => {
          const existingRow = await lockInteractiveStoryRow(tx, workspaceId, storyId);
          if (!existingRow) throw new Denied(404, 'STORY_NOT_FOUND');
          if (existingRow.project_id !== projectId) throw new Denied(409, 'STORY_PROJECT_CONFLICT');
          const previous = hydrateExistingStoryRow(existingRow);

          const settings = normalizeStorySettings(rawStoryObj, previous, warnings);
          const patchAspect = parseInteractiveAspectRatio(rawStoryObj.aspectRatio);
          let nextNodes = previous.nodes;
          if (Array.isArray(rawStoryObj.nodes)) {
            if (params.replaceNodes === true) {
              const existingById = new Map(previous.nodes.map(n => [n.id, n]));
              nextNodes = rawStoryObj.nodes.map((node, idx) => {
                if (!node || typeof node !== 'object' || Array.isArray(node)) {
                  return normalizeInteractiveNode(node, idx, settings.cast);
                }
                const rec = node as Record<string, unknown>;
                const existing = typeof rec.id === 'string' ? existingById.get(rec.id.trim()) : undefined;
                if (!existing) return normalizeInteractiveNode(rec, idx, settings.cast);
                const mergedMedia = mergePreservingInteractiveMedia(existing.media, rec.media);
                return normalizeInteractiveNode(
                  { ...rec, ...(mergedMedia ? { media: mergedMedia } : {}) },
                  idx, settings.cast,
                );
              });
            } else {
              // OPEND-8872: `update` merges incoming nodes by id onto previous.nodes so partial patches
              // never wipe untouched template scenes or strip existing template media/positions.
              const incomingById = new Map<string, Record<string, unknown>>();
              const addedNodes: Record<string, unknown>[] = [];
              const existingIds = new Set(previous.nodes.map(n => n.id));
              for (const rawNode of rawStoryObj.nodes) {
                if (!rawNode || typeof rawNode !== 'object' || Array.isArray(rawNode)) {
                  throw new Denied(400, 'INVALID_STORY_NODE');
                }
                const rec = rawNode as Record<string, unknown>;
                const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : '';
                if (id && existingIds.has(id)) {
                  incomingById.set(id, rec);
                } else {
                  addedNodes.push(rec);
                }
              }
              const mergedExisting = previous.nodes.map((existingNode, idx) => {
                const patch = incomingById.get(existingNode.id);
                return patch ? normalizeInteractiveNode(patch, idx, settings.cast, existingNode) : existingNode;
              });
              const normalizedAdded = addedNodes.map((rec, offset) =>
                normalizeInteractiveNode(rec, mergedExisting.length + offset, settings.cast),
              );
              nextNodes = [...mergedExisting, ...normalizedAdded];
            }
          } else if (typeof params.nodeId === 'string' && params.nodeId.trim()) {
            const targetNodeId = params.nodeId.trim();
            const nodePatch =
              params.node && typeof params.node === 'object' && !Array.isArray(params.node)
                ? (params.node as Record<string, unknown>)
                : params.patch && typeof params.patch === 'object' && !Array.isArray(params.patch)
                  ? (params.patch as Record<string, unknown>)
                  : undefined;
            const nodeIndex = previous.nodes.findIndex(n => n.id === targetNodeId);
            if (nodeIndex < 0) throw new Denied(404, 'NODE_NOT_FOUND');
            if (nodePatch) {
              nextNodes = previous.nodes.map((existingNode, idx) =>
                idx === nodeIndex
                  ? normalizeInteractiveNode(nodePatch, idx, settings.cast, existingNode)
                  : existingNode,
              );
            }
          }

          const merged = storySchema.parse({
            ...previous,
            ...restoreOmittedStoryInlineMedia(rawStoryObj, previous),
            ...settings,
            schemaVersion: INTERACTIVE_SCHEMA_VERSION,
            id: previous.id,
            projectId: previous.projectId,
            revision: previous.revision,
            createdAt: previous.createdAt,
            storyVersion: previous.storyVersion,
            title: title ?? (typeof rawStoryObj?.title === 'string' && rawStoryObj.title.trim() ? rawStoryObj.title.trim() : previous.title),
            aspectRatio: patchAspect ?? previous.aspectRatio,
            ...(canvasId ? { sourceCanvasId: canvasId } : {}),
            startNodeId:
              typeof rawStoryObj?.startNodeId === 'string' && rawStoryObj.startNodeId.trim()
                ? rawStoryObj.startNodeId.trim()
                : previous.startNodeId,
            variables: Array.isArray(rawStoryObj.variables) ? normalizeInteractiveVariables(rawStoryObj.variables) : previous.variables,
            nodes: nextNodes,
          });
          return saveInteractiveStory(tx, workspaceId, merged, previous);
        });
        return c.json({
          projectId,
          storyId: saved.id,
          saved: true,
          ...(warnings.length ? { warnings } : {}),
          story: sanitizeInteractiveStoryForAgentResponse(saved as unknown as Record<string, unknown>),
        });
      }

      if (subAction === 'link_node') {
        const explicitStoryId = typeof params.storyId === 'string' && params.storyId.trim() ? params.storyId.trim() : '';
        const resolved = await resolveRequestedStoryId(explicitStoryId);
        if (!resolved.ok) return c.json(resolved.body, resolved.status);
        const storyId = storyIdSchema.parse(resolved.storyId);
        const linkOptions = canvasLinkSchema.parse({
          nodeId: params.nodeId,
          ...(canvasId ? { canvasId } : {}),
          ...(typeof params.nodeType === 'string' ? { nodeType: params.nodeType } : {}),
        });

        const linked = await transaction(db, async tx => {
          const existingRow = await lockInteractiveStoryRow(tx, workspaceId, storyId);
          if (!existingRow) throw new Denied(404, 'STORY_NOT_FOUND');
          if (existingRow.project_id !== projectId) throw new Denied(409, 'STORY_PROJECT_CONFLICT');
          const previous = hydrateExistingStoryRow(existingRow);
          const workingCopy = structuredClone(previous);
          const change = await linkInteractiveStoryNode(tx, workspaceId, workingCopy, linkOptions);
          const saved = await saveInteractiveStory(tx, workspaceId, change.story, previous);
          return { ...change, story: saved };
        });
        return c.json({
          projectId,
          storyId: linked.story.id,
          nodeId: linked.nodeId,
          canvasId: linked.canvasId,
          canvasNodeId: linked.canvasNodeId,
          created: linked.created,
          saved: true,
          story: sanitizeInteractiveStoryForAgentResponse(linked.story as unknown as Record<string, unknown>),
        });
      }

      // subAction === 'import_canvas'
      const importOptions = importSchema.parse({
        ...(canvasId ? { canvasId } : {}),
        ...(title ? { title } : {}),
        ...(aspectRatio ? { aspectRatio } : {}),
      });
      const explicitStoryId =
        typeof params.storyId === 'string' && params.storyId.trim()
          ? storyIdSchema.parse(params.storyId.trim())
          : undefined;

      const saved = await transaction(db, async tx => {
        if (explicitStoryId) {
          const existingRow = await lockInteractiveStoryRow(tx, workspaceId, explicitStoryId);
          if (existingRow && existingRow.project_id !== projectId) {
            throw new Denied(409, 'STORY_PROJECT_CONFLICT');
          }
          if (existingRow) {
            throw new Denied(409, 'STORY_ALREADY_EXISTS');
          }
        }
        const imported = await importCanvasToInteractiveStory(tx, workspaceId, projectId, importOptions);
        const candidate = storySchema.parse({
          ...imported,
          ...(explicitStoryId ? { id: explicitStoryId } : {}),
        });
        return saveInteractiveStory(tx, workspaceId, candidate);
      });
      return c.json(
        {
          projectId,
          storyId: saved.id,
          importedNodes: saved.nodes.length,
          saved: true,
          story: sanitizeInteractiveStoryForAgentResponse(saved as unknown as Record<string, unknown>),
        },
        201,
      );
    } catch (error) {
      const mapped = mapRouteError(error);
      if (mapped) return c.json(mapped.body, mapped.status);
      throw error;
    }
  });

  // 12. Jobs list, inspect, cancel
  app.get('/jobs', async c => {
    const resolved = resolveInternalScope(c);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;
    const projectId = c.req.query('projectId') ?? null;
    const runId = c.req.query('runId') ?? null;
    const rawLimit = Number(c.req.query('limit') ?? '100');
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.floor(rawLimit))) : 100;
    const { rows } = await db.query<{
      job_id: string;
      run_id: string;
      project_id: string;
      canvas_id: string;
      node_id: string;
      status: string;
      error_code: string | null;
      error_message: string | null;
    }>(
      `SELECT j.job_id, j.run_id, r.project_id, r.canvas_id, j.node_id, j.status, j.error_code, j.error_message
       FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id)
       WHERE r.workspace_id = $1 AND ($2::text IS NULL OR r.project_id = $2) AND ($3::text IS NULL OR j.run_id = $3)
         AND (
           (r.project_id = 'adapt-studio' AND ($5::text <> 'team' OR j.amr_workspace_member_id = $6))
           OR EXISTS (
             SELECT 1 FROM tv_projects p
             WHERE p.workspace_id = r.workspace_id AND p.project_id = r.project_id
               AND p.project_id <> 'adapt-studio'
               AND ${tvProjectReadableSql('p.', '$5', '$6')}
           )
         )
       ORDER BY r.created_at DESC, j.job_id LIMIT $4`,
      [scope.workspaceId, projectId, runId, limit, scope.workspaceType, scope.memberId],
    );
    const jobs: TvInternalJobRecord[] = rows.map(row => ({
      jobId: row.job_id,
      runId: row.run_id,
      projectId: row.project_id,
      canvasId: row.canvas_id,
      nodeId: row.node_id,
      status: row.status,
      ...jobNotice(row),
    }));
    return c.json({ jobs });
  });

  app.get('/jobs/:jobId', async c => {
    const jobId = c.req.param('jobId');
    const resolved = resolveInternalScope(c);
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;
    const { rows } = await db.query<{
      job_id: string;
      run_id: string;
      project_id: string;
      canvas_id: string;
      node_id: string;
      status: string;
      error_code: string | null;
      error_message: string | null;
    }>(
      `SELECT j.job_id, j.run_id, r.project_id, r.canvas_id, j.node_id, j.status, j.error_code, j.error_message
       FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id)
       WHERE r.workspace_id = $1 AND j.job_id = $2
         AND (
           (r.project_id = 'adapt-studio' AND ($3::text <> 'team' OR j.amr_workspace_member_id = $4))
           OR EXISTS (
             SELECT 1 FROM tv_projects p
             WHERE p.workspace_id = r.workspace_id AND p.project_id = r.project_id
               AND p.project_id <> 'adapt-studio'
               AND ${tvProjectReadableSql('p.', '$3', '$4')}
           )
         )`,
      [scope.workspaceId, jobId, scope.workspaceType, scope.memberId],
    );
    if (!rows.length) return c.json({ error: 'JOB_NOT_FOUND' }, 404);
    const row = rows[0];
    return c.json({
      jobId: row.job_id,
      runId: row.run_id,
      projectId: row.project_id,
      canvasId: row.canvas_id,
      nodeId: row.node_id,
      status: row.status,
      ...jobNotice(row),
    } satisfies TvInternalJobRecord);
  });

  app.post('/jobs/:jobId/cancel', async c => {
    const jobId = c.req.param('jobId');
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const resolved = resolveInternalScope(c, {
      workspaceId: typeof raw?.workspaceId === 'string' ? raw.workspaceId : undefined,
      memberId: typeof raw?.memberId === 'string' ? raw.memberId : undefined,
      workspaceType: raw?.workspaceType,
    });
    if (!resolved.ok) return c.json({ error: resolved.error }, resolved.status);
    const { scope } = resolved;
    const meta = await db.query<{ project_id: string; amr_workspace_member_id: string }>(
      `SELECT r.project_id, j.amr_workspace_member_id
       FROM tv_jobs j JOIN tv_dag_runs r USING (workspace_id, run_id)
       WHERE j.workspace_id = $1 AND j.job_id = $2`,
      [scope.workspaceId, jobId],
    );
    if (!meta.rows.length) return c.json({ error: 'JOB_NOT_FOUND' }, 404);
    const jobMeta = meta.rows[0];
    if (jobMeta.project_id === 'adapt-studio') {
      if (scope.workspaceType === 'team' && jobMeta.amr_workspace_member_id !== scope.memberId) {
        return c.json({ error: 'JOB_NOT_FOUND' }, 404);
      }
      if (!scope.writable) return c.json({ error: 'FORBIDDEN' }, 403);
    } else {
      const access = await checkInternalProjectAccess(db, scope, jobMeta.project_id, 'write');
      if (!access.ok) return c.json(access.body, access.status);
    }
    const { rows } = await db.query<{
      job_id: string;
      run_id: string;
      project_id: string;
      canvas_id: string;
      node_id: string;
      status: string;
    }>(
      `UPDATE tv_jobs j SET status = 'cancelled' FROM tv_dag_runs r
       WHERE j.workspace_id = r.workspace_id AND j.run_id = r.run_id
         AND r.workspace_id = $1 AND j.job_id = $2 AND j.status = 'queued'
       RETURNING j.job_id, j.run_id, r.project_id, r.canvas_id, j.node_id, j.status`,
      [scope.workspaceId, jobId],
    );
    if (!rows.length) return c.json({ error: 'JOB_NOT_QUEUED' }, 409);
    const row = rows[0];
    return c.json({
      jobId: row.job_id,
      runId: row.run_id,
      projectId: row.project_id,
      canvasId: row.canvas_id,
      nodeId: row.node_id,
      status: row.status,
    } satisfies TvInternalJobRecord);
  });

  app.post('/projects/:projectId/canvases/:canvasId/nodes/:nodeId/bind-asset', async c => {
    const projectId = c.req.param('projectId');
    const canvasId = c.req.param('canvasId');
    const nodeId = c.req.param('nodeId');
    const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') {
      return c.json({ error: 'invalid_input', message: 'Expected JSON body' }, 400);
    }
    const scopeRes = resolveInternalScope(c, {
      workspaceId: typeof raw.workspaceId === 'string' ? raw.workspaceId : undefined,
      memberId: typeof raw.memberId === 'string' ? raw.memberId : undefined,
      workspaceType: raw.workspaceType,
    });
    if (!scopeRes.ok) {
      return c.json({ error: scopeRes.error }, scopeRes.status);
    }
    const { scope } = scopeRes;
    const parsed = bindNodeAssetInputSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(invalidInputBody(parsed.error), 400);
    }
    const access = await checkInternalProjectAccess(db, scope, projectId, 'write');
    if (!access.ok) return c.json(access.body, access.status);
    if (parsed.data.sourceProjectId && parsed.data.sourceProjectId !== projectId) {
      const sourceAccess = await checkInternalProjectAccess(db, scope, parsed.data.sourceProjectId, 'read');
      if (!sourceAccess.ok) {
        return c.json({ error: 'WORKSPACE_ASSET_NOT_FOUND', code: 'WORKSPACE_ASSET_NOT_FOUND' }, 404);
      }
    }
    const outcome = await bindVerifiedWorkspaceAssetToNode(
      db,
      { workspaceId: scope.workspaceId, projectId, canvasId, nodeId },
      parsed.data,
      { storage: options.storage },
    );
    if (!outcome.ok) {
      return c.json(
        { error: outcome.error, code: outcome.error, ...(outcome.details ?? {}) },
        outcome.status,
      );
    }
    await publishCanvasUpdated(getBus(), {
      workspaceId: scope.workspaceId,
      projectId,
      canvasId: outcome.body.canvasId,
      revision: outcome.body.revision,
      nodeId,
    });
    return c.json(outcome.body, 200);
  });

  // 13. Controlled S2S workspace asset bridge (OpenGame library -> OpenTV content-addressed blob + project asset) (OPEND-8555)
  app.post('/projects/:projectId/assets/ingest', async c => {
    const projectId = c.req.param('projectId');
    const scopeRes = resolveInternalScope(c);
    if (!scopeRes.ok) {
      return c.json({ error: scopeRes.error }, scopeRes.status);
    }
    const { scope } = scopeRes;
    if (!scope.writable) {
      return c.json({ error: 'read_only', code: 'read_only' }, 403);
    }
    const access = await checkInternalProjectAccess(db, scope, projectId, 'write');
    if (!access.ok) return c.json(access.body, access.status);

    const declaredLen = Number(c.req.header('content-length'));
    if (Number.isFinite(declaredLen) && declaredLen > MAX_INTERNAL_ASSET_INGEST_BYTES) {
      return c.json(
        {
          error: 'ASSET_TOO_LARGE',
          code: 'ASSET_TOO_LARGE',
          message: `Asset exceeds ${MAX_INTERNAL_ASSET_INGEST_BYTES} bytes.`,
        },
        413,
      );
    }

    const rawFilename = c.req.header('x-od-asset-filename');
    let filename: string | undefined;
    if (rawFilename) {
      try {
        filename = decodeURIComponent(rawFilename);
      } catch {
        filename = rawFilename;
      }
    }
    const mimeType = c.req.header('x-od-asset-mime') || undefined;
    const expectedSha256 = c.req.header('x-od-asset-sha256') || undefined;
    const bytes = new Uint8Array(await c.req.arrayBuffer());

    const outcome = await ingestVerifiedWorkspaceBlob(
      db,
      { workspaceId: scope.workspaceId, projectId },
      { bytes, filename, mimeType, expectedSha256 },
      { storage: options.storage },
    );
    if (!outcome.ok) {
      return c.json(
        { error: outcome.error, code: outcome.error, ...(outcome.details ?? {}) },
        outcome.status,
      );
    }
    return c.json(outcome.body, outcome.status);
  });

  return app;
}
