/**
 * Cloud TV Studio Kernel v2 Bridge (`studio === 'tv'`).
 *
 * Bridges the unified 15-core `opendesign_*` tool surface to the independent
 * in-repo OpenTV service (`services/opentv-api`) over Contract ②
 * (`/api/internal/opentv/*`, header `x-internal-service-token`).
 *
 * Strictly honors `tests/opentv-architecture-boundary.test.ts` (imports pure
 * contracts from `packages/opentv-contracts` only — never imports
 * `services/opentv-api`, `packages/opentv-studio`, or `packages/opentv-shared`).
 */
import { createHash } from 'node:crypto';
import {
  INTERNAL_SERVICE_TOKEN_HEADER,
  OPENTV_APP_PREFIX,
  OPENTV_INTERNAL_PREFIX,
  QuoteScopeValidationError,
  SUBSET_SCOPE_PREFIX as TV_QUOTE_SUBSET_PREFIX,
  TV_ASSET_SHA256_RE,
  TV_PROJECT_ASPECT_RATIOS,
  TV_QUOTE_MAX_NODES,
  TV_QUOTE_NODE_ID_RE as TV_NODE_ID_RE,
  canonicalQuoteNodeScope as sharedCanonicalQuoteNodeScope,
  creditsToUsd,
  formatQuoteUsd,
  isUnsafeExternalAssetRef,
  parseQuoteNodeScope as sharedParseQuoteNodeScope,
  type TvCanvasGraphDocument,
  type TvCanvasGraphEdge,
  type TvCanvasGraphNode,
  type TvInternalAuthorOperation,
  type TvInternalAuthorRequest,
  type TvInternalAuthorResponse,
  type TvInternalBindNodeAssetRequest,
  type TvInternalBindNodeAssetResponse,
  type TvInternalCanvasOutputsResponse,
  type TvInternalEditorStitchRequest,
  type TvInternalEditorStitchResponse,
  type TvInternalIngestProjectAssetResponse,
  type TvInternalInteractiveStoryGraph,
  type TvInternalJobRecord,
  type TvInternalModelCapabilitiesResponse,
  type TvInternalProduceRequest,
  type TvInternalProduceResponse,
  type TvInternalProjectListItem,
  type TvInternalQuoteCard,
  type TvInternalQuotePreviewRequest,
  type TvInternalCanvasRecord,
  type TvInternalTemplateListResponse,
  type TvSuperAgentCanvasSummary,
} from '../../packages/opentv-contracts/index.ts';
import {
  buildCompactTvCanvasSummary,
  findBlockedSocialUrlInText,
  findForbiddenTvOutputSlotWrites,
  inspectTvReferenceUrl,
  isTvAdvancedActionEnabled,
  isTvAdvancedActionId,
  TV_CANVAS_SUMMARY_MAX_BYTES,
  TV_RETAKE_CAP_DIVISOR,
  type TvCanvasStage,
  type TvCanvasSummaryFields,
} from '../../shared/tv-capabilities.ts';
import { pendingTvAdaptation, TV_BACKGROUND_GUIDANCE } from '../../shared/tv-adaptation-handoff.ts';
import { CONCURRENCY_GATE_CODE_LIST } from '../../shared/monetization-gate.ts';
import { ToolInputError } from '../../shared/tool-input-error.ts';
import {
  buildTvInteractiveEmbedPath,
  readValidTvInteractiveStoryId,
} from '../../shared/tv-studio-host.ts';
import {
  assertWorkspaceWritable,
  hasMinRole,
  hasScope,
  isWriteScope,
  type AuthContext,
  type PatScope,
} from '../../shared/contracts/auth.ts';
import { CloudError } from '../../shared/contracts/errors.ts';
import { runTvCanvasAudit, runTvInteractiveAudit } from './pilot-tv-verifiers.ts';

type Args = Record<string, unknown>;

/**
 * Legacy 12 chatty OpenTV MCP tool names.
 * MUST NEVER be exposed to SuperAgent sessions (replaced by the 15-core `opendesign_*` surface).
 */
export const LEGACY_CHATTY_TV_TOOL_NAMES: readonly string[] = Object.freeze([
  'tv_get_canvas',
  'tv_get_node',
  'tv_list_assets',
  'tv_list_models',
  'tv_batch_build_workflow',
  'tv_add_node',
  'tv_update_node',
  'tv_delete_node',
  'tv_connect_nodes',
  'tv_run_node',
  'tv_run_workflow',
  'tv_get_job',
]);

const CONFIRMATION_BYPASS_KEYS = [
  'autoConfirm',
  'autoAllow',
  'skipConfirmation',
  'bypassConfirmation',
  'confirmQuote',
  'forceConfirm',
  'selfConfirm',
] as const;

const URL_CANDIDATE_KEYS = ['videoUrl', 'referenceUrl', 'sourceUrl', 'url', 'mediaUrl'] as const;

export interface PilotTvActor {
  readonly workspaceId: string;
  readonly memberId: string;
  readonly appUserId?: string;
  readonly role: string;
  readonly writable: boolean;
  readonly workspaceType?: 'personal' | 'team';
  readonly pilotIdentity?: { authUserId: string; appUserId: string; turnId: string };
}

export interface PilotTvPort {
  listProjects(actor: PilotTvActor, options?: { limit?: number; cursor?: string }): Promise<{ projects: TvInternalProjectListItem[]; nextCursor?: string | null }>;
  listTemplates?(actor: PilotTvActor, options?: { locale?: string; query?: string }): Promise<TvInternalTemplateListResponse>;
  /** Read-only live model capability hints used by deterministic `canvas_audit` checks. */
  listModelCapabilities?(actor: PilotTvActor): Promise<TvInternalModelCapabilitiesResponse>;
  getCanvas(actor: PilotTvActor, input: { projectId: string; canvasId?: string }): Promise<TvInternalCanvasRecord>;
  /** Read generated canvas node media outputs with signed URLs for SuperAgent review (OPEND-8746). */
  getCanvasOutputs?(
    actor: PilotTvActor,
    input: { projectId: string; canvasId?: string; nodeIds?: string[] },
  ): Promise<TvInternalCanvasOutputsResponse>;
  createProject(
    actor: PilotTvActor,
    input: {
      requestId: string;
      name: string;
      initialPrompt?: string;
      aspectRatio?: string;
      scenario?: string;
      referenceUrl?: string;
      templateId?: string;
    },
  ): Promise<TvSuperAgentCanvasSummary>;
  updateProjectMeta?(
    actor: PilotTvActor,
    input: { projectId: string; title?: string; aspectRatio?: string; canvasId?: string; requestId?: string },
  ): Promise<{ projectId: string; name?: string; aspectRatio?: string; revision?: string }>;
  authorCanvas(actor: PilotTvActor, input: TvInternalAuthorRequest): Promise<TvInternalAuthorResponse>;
  /** Controlled binding of an existing verified workspace asset onto a target canvas node output slot (OPEND-8432). */
  bindNodeAsset?(actor: PilotTvActor, input: TvInternalBindNodeAssetRequest): Promise<TvInternalBindNodeAssetResponse>;
  /** Controlled S2S ingestion of an authenticated workspace library asset into OpenTV storage (OPEND-8555). */
  ingestProjectAsset?(
    actor: PilotTvActor,
    input: {
      projectId: string;
      bytes: Uint8Array;
      filename?: string;
      mimeType?: string;
      expectedSha256?: string;
    },
  ): Promise<TvInternalIngestProjectAssetResponse>;
  /** Read-only staged quote preview (NEVER queues jobs or spends credits). */
  previewQuote(actor: PilotTvActor, input: TvInternalQuotePreviewRequest): Promise<TvInternalQuoteCard>;
  /** Read-only lookup of a quote's human confirmation status and reserved retake budget. */
  getQuoteStatus(actor: PilotTvActor, input: { projectId: string; quoteId: string }): Promise<TvInternalQuoteCard | null>;
  /** Paid production dispatch (ONLY callable after human confirmation + fingerprint + retake cap verification). */
  executeStageProduce(actor: PilotTvActor, input: TvInternalProduceRequest): Promise<TvInternalProduceResponse>;
  ingestAdaptSource?(actor: PilotTvActor, input: {
    bytes: Uint8Array; mimeType: string; expectedSha256: string;
  }): Promise<{ blobSha256: string }>;
  /** 0-credit local FFmpeg editor timeline save & direct render dispatch (OPEND-8745). */
  stitchEditor?(actor: PilotTvActor, input: TvInternalEditorStitchRequest): Promise<TvInternalEditorStitchResponse>;
  adaptDrama?(actor: PilotTvActor, input: { projectId?: string; subAction: string; params: Args }): Promise<Args>;
  sculta3d?(actor: PilotTvActor, input: { projectId?: string; subAction: string; params: Args }): Promise<Args>;
  interactiveStory?(actor: PilotTvActor, input: { projectId: string; subAction: string; params: Args }): Promise<Args>;
  getInteractiveStory?(actor: PilotTvActor, input: { projectId: string; storyId?: string }): Promise<TvInternalInteractiveStoryGraph | null>;
  listInteractiveStories?(actor: PilotTvActor, input: { projectId: string }): Promise<{ stories: TvInternalInteractiveStoryGraph[] }>;
  listJobs?(actor: PilotTvActor, input: { projectId?: string; runId?: string; limit?: number }): Promise<{ jobs: TvInternalJobRecord[] }>;
  getJob?(actor: PilotTvActor, input: { projectId?: string; canvasId?: string; jobId: string }): Promise<TvInternalJobRecord | null>;
  cancelJob?(actor: PilotTvActor, input: { projectId?: string; canvasId?: string; jobId: string; requestId?: string }): Promise<TvInternalJobRecord>;
}

function isPlainRecord(value: unknown): value is Args {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function canonicalJsonReplacer(_key: string, value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Deterministic canonical JSON string for TV canvas graphs.
 * Used for quote input fingerprinting so any canvas edit after human confirmation
 * invalidates stale quotes.
 */
export function canonicalTvGraphJson(graph: TvCanvasGraphDocument): string {
  return JSON.stringify(graph ?? { nodes: [], edges: [] }, canonicalJsonReplacer);
}

/**
 * Parses an internal quote node scope (single node ID or `subset:id1,id2,...`) into its member node IDs.
 * Returns `undefined` for full-canvas batch quotes (`scope === undefined`).
 */
export function parseQuoteNodeScopeIds(scope: string | undefined): string[] | undefined {
  try {
    return sharedParseQuoteNodeScope(scope);
  } catch (err) {
    if (err instanceof QuoteScopeValidationError) {
      throw new ToolInputError(err.message, err.field, err.reason);
    }
    throw err;
  }
}

/**
 * Computes the canonical internal quote scope key used in the fingerprint tuple and
 * `tv_quote_confirmations.node_id` via the shared `packages/opentv-contracts` SSOT.
 */
export function canonicalQuoteNodeScope(
  nodeId: string | undefined,
  nodeIds: readonly string[] | undefined,
  allPricedIds: readonly string[],
): string | undefined {
  try {
    return sharedCanonicalQuoteNodeScope(nodeId, nodeIds, allPricedIds);
  } catch (err) {
    if (err instanceof QuoteScopeValidationError) {
      throw new ToolInputError(err.message, err.field, err.reason);
    }
    throw err;
  }
}

const GENERATABLE_QUOTED_TV_NODE_TYPES = new Set(['video', 'image', 'audio', 'text', 'script']);
const PURE_EDITOR_TV_NODE_TYPES = new Set(['editor', 'stitch']);
const BILLABLE_OR_MEDIA_TV_NODE_TYPES = new Set(['video', 'image', 'audio', '3d', 'text', 'script']);
const NON_BILLABLE_QUOTED_TV_NODE_TYPES = new Set(['editor', 'director', 'note', 'comment', 'group', 'stage3d']);

function isGeneratablePricedTvNode(node: TvCanvasGraphNode): boolean {
  if (typeof node.data?.model !== 'string' || node.data.model.trim().length === 0) return false;
  const rawKind = String(node.type ?? node.data?.nodeType ?? '').trim().toLowerCase();
  return !rawKind || GENERATABLE_QUOTED_TV_NODE_TYPES.has(rawKind);
}

function isStrictPureEditorTvNode(node: TvCanvasGraphNode): boolean {
  if (typeof node.data?.model === 'string' && node.data.model.trim().length > 0) return false;
  const topKind = typeof node.type === 'string' ? node.type.trim().toLowerCase() : '';
  const dataKind = typeof node.data?.nodeType === 'string' ? node.data.nodeType.trim().toLowerCase() : '';
  const resolved = topKind || dataKind;
  if (!PURE_EDITOR_TV_NODE_TYPES.has(resolved)) return false;
  if (topKind && !PURE_EDITOR_TV_NODE_TYPES.has(topKind)) return false;
  if (dataKind && !PURE_EDITOR_TV_NODE_TYPES.has(dataKind)) return false;
  return true;
}

function isBillableOrMediaTvNode(node: TvCanvasGraphNode): boolean {
  if (isGeneratablePricedTvNode(node)) return true;
  if (typeof node.data?.model === 'string' && node.data.model.trim().length > 0) return true;
  const topKind = typeof node.type === 'string' ? node.type.trim().toLowerCase() : '';
  const dataKind = typeof node.data?.nodeType === 'string' ? node.data.nodeType.trim().toLowerCase() : '';
  return BILLABLE_OR_MEDIA_TV_NODE_TYPES.has(topKind) || BILLABLE_OR_MEDIA_TV_NODE_TYPES.has(dataKind);
}

function hasRenderableTvEditorInput(node: TvCanvasGraphNode, graph: TvCanvasGraphDocument | undefined): boolean {
  const tl = node.data?.editorTimeline;
  if (tl && typeof tl === 'object' && Array.isArray((tl as Record<string, unknown>).clips) && ((tl as Record<string, unknown>).clips as unknown[]).length > 0) {
    return true;
  }
  const nodesById = new Map((graph?.nodes ?? []).map(n => [n.id, n]));
  return (graph?.edges ?? []).some(e => {
    if (e.target !== node.id) return false;
    const src = nodesById.get(e.source);
    if (!src) return false;
    const k = String(src.type ?? src.data?.nodeType ?? '').trim().toLowerCase();
    return k === 'video' || k === 'image' || k === 'editor';
  });
}

function isNonBillableQuotedTvNode(node: TvCanvasGraphNode): boolean {
  const rawKind = String(node.type ?? node.data?.nodeType ?? '').trim().toLowerCase();
  if (rawKind.length > 0 && NON_BILLABLE_QUOTED_TV_NODE_TYPES.has(rawKind)) return true;
  if (typeof node.data?.model === 'string' && node.data.model.trim().length > 0) return false;
  if (rawKind !== 'image' && rawKind !== 'video' && rawKind !== 'audio') return false;
  return Array.isArray(node.data?.outputAssets) && node.data.outputAssets.length > 0;
}

/**
 * Computes the deterministic SHA-256 fingerprint binding a quote to an exact
 * `(projectId, canvasId, expectedRevision, batchId, nodeId, graphText)` tuple.
 * Uses PostgreSQL's `rawGraphText` (`graph::text`) when available for byte-exact
 * parity with OpenTV's `pilot/quotes.ts`, falling back to `canonicalTvGraphJson`.
 */
export function computeTvQuoteFingerprint(input: {
  projectId: string;
  canvasId: string;
  expectedRevision: string;
  batchId: string;
  nodeId?: string;
  nodeIds?: readonly string[];
  allPricedIds?: readonly string[];
  graph: TvCanvasGraphDocument;
  rawGraphText?: string;
}): string {
  const graphText = typeof input.rawGraphText === 'string'
    ? input.rawGraphText
    : canonicalTvGraphJson(input.graph);
  const effectiveNodeScope = input.nodeIds !== undefined
    ? canonicalQuoteNodeScope(
        input.nodeId,
        input.nodeIds,
        input.allPricedIds
          ?? (input.graph?.nodes ?? [])
            .filter(isGeneratablePricedTvNode)
            .map(n => n.id),
      )
    : input.nodeId;
  return createHash('sha256')
    .update(
      JSON.stringify([
        input.projectId,
        input.canvasId,
        input.expectedRevision,
        input.batchId,
        effectiveNodeScope ?? null,
        graphText,
      ]),
    )
    .digest('hex');
}

export function buildTvEmbedPath(projectId: string, canvasId: string): string {
  return `${OPENTV_APP_PREFIX}/projects/${encodeURIComponent(projectId)}/canvas/${encodeURIComponent(canvasId)}?cloud=1&embed=studio`;
}

function nodeType(node: TvCanvasGraphNode): string {
  const raw = typeof node.type === 'string' && node.type.trim()
    ? node.type
    : typeof node.data?.nodeType === 'string'
      ? node.data.nodeType
      : 'unknown';
  return raw.trim().toLowerCase();
}

function isNodeReady(node: TvCanvasGraphNode): boolean {
  const data = node.data ?? {};
  if (typeof data.status === 'string' && ['completed', 'succeeded', 'ready'].includes(data.status.toLowerCase())) {
    return true;
  }
  if (Array.isArray(data.outputAssets) && data.outputAssets.length > 0) return true;
  if (Array.isArray(data.takeHistory) && data.takeHistory.length > 0) return true;
  if (typeof data.outputUrl === 'string' && data.outputUrl.trim().length > 0) return true;
  return false;
}

export function inferTvCanvasStage(graph: TvCanvasGraphDocument): TvCanvasStage {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  if (nodes.length === 0) return 'script';
  const hasReadyEditor = nodes.some(n => ['editor', 'stitch'].includes(nodeType(n)) && isNodeReady(n));
  if (hasReadyEditor) return 'stitched';
  const hasReadyVideo = nodes.some(n => nodeType(n) === 'video' && isNodeReady(n));
  if (hasReadyVideo) return 'production';
  const hasReadyImage = nodes.some(n => nodeType(n) === 'image' && isNodeReady(n));
  if (hasReadyImage) return 'keyframes';
  const hasCastOrVisual = nodes.some(n => ['image', 'stage3d'].includes(nodeType(n)));
  if (hasCastOrVisual) return 'cast';
  return 'script';
}

function inferCanvasAspectRatio(record: TvInternalCanvasRecord): string {
  if (typeof record.aspectRatio === 'string' && record.aspectRatio.trim()) return record.aspectRatio.trim();
  if (typeof record.graph?.aspectRatio === 'string' && record.graph.aspectRatio.trim()) return record.graph.aspectRatio.trim();
  for (const node of record.graph?.nodes ?? []) {
    const ar = node.data?.aspectRatio;
    if (typeof ar === 'string' && ar.trim() && ar.trim().toLowerCase() !== 'auto') {
      return ar.trim();
    }
  }
  return '9:16';
}

export function summarizeTvCanvasRecord(record: TvInternalCanvasRecord): {
  compactSummary: string;
  compactSummaryBytes: number;
  summary: TvCanvasSummaryFields;
} {
  const nodes = Array.isArray(record.graph?.nodes) ? record.graph.nodes : [];
  const edges = Array.isArray(record.graph?.edges) ? record.graph.edges : [];
  const readyCount = nodes.filter(isNodeReady).length;
  const built = buildCompactTvCanvasSummary(
    {
      projectId: record.projectId,
      canvasId: record.canvasId,
      revision: record.revision,
      aspectRatio: inferCanvasAspectRatio(record),
      stage: inferTvCanvasStage(record.graph),
      nodeCount: nodes.length,
      edgeCount: edges.length,
      readyCount,
      ...(record.pendingQuoteId ? { pendingQuoteId: record.pendingQuoteId } : {}),
      ...(typeof record.activeJobs === 'number' && record.activeJobs > 0 ? { activeJobs: record.activeJobs } : {}),
    },
    TV_CANVAS_SUMMARY_MAX_BYTES,
  );
  return {
    compactSummary: built.summaryText,
    compactSummaryBytes: built.byteLength,
    summary: built.fields,
  };
}

function compactNodePreview(node: TvCanvasGraphNode) {
  const data = node.data ?? {};
  const prompt = typeof data.prompt === 'string' ? data.prompt.trim() : '';
  return {
    id: node.id,
    type: nodeType(node),
    ...(typeof data.label === 'string' && data.label.trim() ? { label: data.label.trim() } : {}),
    ...(typeof data.mode === 'string' && data.mode.trim() ? { mode: data.mode.trim() } : {}),
    ...(typeof data.model === 'string' && data.model.trim() ? { model: data.model.trim() } : {}),
    ...(typeof data.aspectRatio === 'string' && data.aspectRatio.trim() ? { aspectRatio: data.aspectRatio.trim() } : {}),
    ...(typeof data.durationSec === 'number' ? { durationSec: data.durationSec } : {}),
    ...(typeof data.status === 'string' && data.status.trim() ? { status: data.status.trim() } : {}),
    ...(prompt ? { promptPreview: prompt.length > 160 ? `${prompt.slice(0, 157)}...` : prompt } : {}),
  };
}

/**
 * Builds a bounded 1-hop neighborhood view around `nodeId` so SuperAgent inspects
 * only the target node, its direct upstream/downstream edges, and its 1-hop neighbors
 * instead of pulling full canvas JSON into context.
 */
export function buildTvOneHopNeighborhood(record: TvInternalCanvasRecord, nodeId: string): Args {
  const nodes = Array.isArray(record.graph?.nodes) ? record.graph.nodes : [];
  const edges = Array.isArray(record.graph?.edges) ? record.graph.edges : [];
  const byId = new Map(nodes.map(n => [n.id, n]));
  const targetNode = byId.get(nodeId);
  if (!targetNode) {
    throw new CloudError('NOT_FOUND', `Node "${nodeId}" not found on TV canvas "${record.canvasId}".`, {
      status: 404,
      applied: false,
      details: { legacyCode: 'NODE_NOT_FOUND', projectId: record.projectId, canvasId: record.canvasId, nodeId },
    });
  }

  const upstreamEdges: TvCanvasGraphEdge[] = [];
  const downstreamEdges: TvCanvasGraphEdge[] = [];
  const neighborDirection = new Map<string, 'upstream' | 'downstream' | 'both'>();

  for (const edge of edges) {
    if (edge.target === nodeId) {
      upstreamEdges.push(edge);
      const prev = neighborDirection.get(edge.source);
      neighborDirection.set(edge.source, prev === 'downstream' || prev === 'both' ? 'both' : 'upstream');
    }
    if (edge.source === nodeId) {
      downstreamEdges.push(edge);
      const prev = neighborDirection.get(edge.target);
      neighborDirection.set(edge.target, prev === 'upstream' || prev === 'both' ? 'both' : 'downstream');
    }
  }

  const neighbors = [...neighborDirection.entries()]
    .filter(([id]) => id !== nodeId && byId.has(id))
    .map(([id, direction]) => ({
      direction,
      ...compactNodePreview(byId.get(id)!),
    }));

  const { compactSummary, compactSummaryBytes, summary } = summarizeTvCanvasRecord(record);
  return {
    studio: 'tv',
    view: 'one_hop',
    projectId: record.projectId,
    canvasId: record.canvasId,
    name: record.name,
    revision: record.revision,
    embedPath: record.embedPath || buildTvEmbedPath(record.projectId, record.canvasId),
    compactSummary,
    compactSummaryBytes,
    summary,
    targetNode,
    upstreamEdges,
    downstreamEdges,
    neighbors,
  };
}

function compactNodeSummaryItem(node: TvCanvasGraphNode) {
  const { promptPreview: _omit, ...summaryFields } = compactNodePreview(node);
  return summaryFields;
}

function buildTvSummaryView(record: TvInternalCanvasRecord): Args {
  const nodes = Array.isArray(record.graph?.nodes) ? record.graph.nodes : [];
  const edges = Array.isArray(record.graph?.edges) ? record.graph.edges : [];
  const { compactSummary, compactSummaryBytes, summary } = summarizeTvCanvasRecord(record);
  return {
    studio: 'tv',
    view: 'summary',
    projectId: record.projectId,
    canvasId: record.canvasId,
    name: record.name,
    revision: record.revision,
    embedPath: record.embedPath || buildTvEmbedPath(record.projectId, record.canvasId),
    compactSummary,
    compactSummaryBytes,
    summary,
    nodeIndex: nodes.map(compactNodeSummaryItem),
    edgeCount: edges.length,
  };
}

function requireTvScopes(auth: AuthContext, scopes: readonly PatScope[]): void {
  if (scopes.some(isWriteScope)) {
    assertWorkspaceWritable(auth);
    if (!hasMinRole(auth, 'editor') || (auth.effectiveWriteAccess !== undefined && auth.effectiveWriteAccess !== 'writable')) {
      throw new CloudError('FORBIDDEN', 'This workspace is read-only and does not permit TV Studio write operations.', {
        status: 403,
        applied: false,
      });
    }
  }
  if (!hasScope(auth, 'mcp:tools')) {
    throw new CloudError('INSUFFICIENT_SCOPE', "Missing required scope 'mcp:tools'", {
      status: 403,
      applied: false,
      details: { requiredScope: 'mcp:tools' },
    });
  }
  for (const scope of scopes) {
    if (!hasScope(auth, scope)) {
      throw new CloudError('INSUFFICIENT_SCOPE', `Missing required scope '${scope}'`, {
        status: 403,
        applied: false,
        details: { requiredScope: scope },
      });
    }
  }
}

export function tvActorFromAuth(auth: AuthContext): PilotTvActor {
  const writable =
    hasMinRole(auth, 'editor')
    && (auth.effectiveWriteAccess === undefined || auth.effectiveWriteAccess === 'writable');
  const appUserId = auth.appUserId?.trim() || undefined;
  return {
    workspaceId: auth.externalWorkspaceId?.trim() || auth.workspaceId,
    memberId: auth.amrWorkspaceMemberId?.trim() || appUserId || auth.userId,
    ...(appUserId ? { appUserId } : {}),
    // AMR internal pricing/media APIs validate `x-workspace-role` against AMR workspace roles
    // (`owner` | `admin` | `member`), not OpenGame's capped internal role (`editor`).
    role: auth.amrWorkspaceRole?.trim() || auth.role,
    writable,
    workspaceType: auth.workspaceType ?? 'personal',
  };
}

function assertValidTvUrlFields(record: Args, options: { videoOnly?: boolean } = {}): void {
  for (const key of URL_CANDIDATE_KEYS) {
    const val = record[key];
    if (typeof val !== 'string' || !val.trim()) continue;
    const check = inspectTvReferenceUrl(val, options);
    if ('code' in check) {
      throw new CloudError('INVALID_ARGUMENT', check.message, {
        status: check.code === 'SOCIAL_VIDEO_URL_UNSUPPORTED' ? 422 : 400,
        applied: false,
        details: {
          legacyCode: check.code,
          field: key,
          ...(check.platform ? { platform: check.platform } : {}),
          actionRequired: check.actionRequired,
          supportedInputs: check.supportedInputs,
        },
      });
    }
  }
}

function assertNoSocialUrlsInText(text: unknown, field: string, options: { videoOnly?: boolean } = {}): void {
  if (typeof text !== 'string' || !text.trim()) return;
  const blocked = findBlockedSocialUrlInText(text, options);
  if (blocked) {
    throw new CloudError('INVALID_ARGUMENT', blocked.message, {
      status: 422,
      applied: false,
      details: {
        legacyCode: blocked.code,
        field,
        platform: blocked.platform,
        actionRequired: blocked.actionRequired,
        supportedInputs: blocked.supportedInputs,
      },
    });
  }
}

const MAX_NESTED_TEXT_SCAN_DEPTH = 16;

function collectNestedTextStrings(
  payload: unknown,
  out: Array<{ field: string; text: string }>,
  depth = 0,
  seen = new WeakSet<object>(),
): void {
  if (depth > MAX_NESTED_TEXT_SCAN_DEPTH || !payload || typeof payload !== 'object') return;
  if (seen.has(payload)) return;
  seen.add(payload);
  if (Array.isArray(payload)) {
    for (const item of payload) collectNestedTextStrings(item, out, depth + 1, seen);
    return;
  }
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (typeof value === 'string' && value.trim()) {
      out.push({ field: key, text: value.trim() });
    } else if (value && typeof value === 'object') {
      collectNestedTextStrings(value, out, depth + 1, seen);
    }
  }
}

function assertNoSocialUrlsInPayload(payload: unknown, options: { videoOnly?: boolean } = {}): void {
  const found: Array<{ field: string; text: string }> = [];
  collectNestedTextStrings(payload, found);
  for (const entry of found) {
    assertNoSocialUrlsInText(entry.text, entry.field, options);
  }
}

// The generic media validator may recommend a direct URL. Adaptation accepts no remote video source.
function assertUploadedAdaptationSource(input: Args, rawArgs: Args): void {
  const texts: Array<{ field: string; text: string }> = [];
  collectNestedTextStrings(input, texts);
  if (typeof rawArgs.prompt === 'string') texts.push({ field: 'prompt', text: rawArgs.prompt });
  const field = URL_CANDIDATE_KEYS.find(key => input[key] !== undefined || rawArgs[key] !== undefined)
    ?? texts.find(entry => URL_CANDIDATE_KEYS.some(key => key === entry.field)
      || (entry.field === 'storyText' && /^https?:\/\/\S+$/i.test(entry.text))
      || findBlockedSocialUrlInText(entry.text, { videoOnly: true }))?.field;
  if (field === undefined) return;
  throw new CloudError('INVALID_ARGUMENT', 'Upload a local video file or provide a written story.', {
    status: 422, applied: false,
    details: { legacyCode: 'SOCIAL_VIDEO_URL_UNSUPPORTED', field,
      actionRequired: 'upload_local_mp4', supportedInputs: ['uploadId', 'blobSha256', 'storyText'] },
  });
}

function assertNoConfirmationBypass(params: Args): void {
  for (const key of CONFIRMATION_BYPASS_KEYS) {
    if (Object.hasOwn(params, key) && params[key] !== undefined && params[key] !== false) {
      throw new CloudError(
        'FORBIDDEN',
        `TV_CONFIRMATION_BYPASS_FORBIDDEN: Parameter "${key}" is forbidden. Paid TV production requires explicit human confirmation on the staged quote card and can never be self-confirmed or bypassed.`,
        {
          status: 403,
          applied: false,
          details: { legacyCode: 'TV_CONFIRMATION_BYPASS_FORBIDDEN', field: key },
        },
      );
    }
  }
}

const TV_REVISION_RE = /^[0-9]{1,19}$/;
const TV_INTERACTIVE_SUB_ACTIONS = new Set(['get', 'list', 'create', 'replace', 'update', 'link_node', 'import_canvas']);
const TV_INTERACTIVE_ASPECT_RATIOS = new Set(['9:16', '16:9']);
const TV_META_ASPECT_RATIOS: ReadonlySet<string> = new Set(TV_PROJECT_ASPECT_RATIOS);

function assertTvRevision(raw: unknown, field = 'expectedRevision'): string {
  const trimmed =
    typeof raw === 'string'
      ? raw.trim()
      : typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0
        ? String(raw)
        : '';
  if (!trimmed) {
    throw new ToolInputError(
      `params.${field} is required for TV Studio mutations (read the latest numeric revision from opendesign_project_read first).`,
      field,
      'missing',
    );
  }
  if (!TV_REVISION_RE.test(trimmed)) {
    throw new ToolInputError(
      `params.${field} must be a numeric TV canvas revision (1-19 digits, e.g. "1").`,
      field,
      'invalid_format',
    );
  }
  return trimmed;
}

const TV_CANVAS_AUTHOR_HINT =
  'Example: { studio: "tv", projectId, canvasId, action: "canvas_author", requestId: "req-1", params: { expectedRevision: "<numeric revision from project_read>", graph: { aspectRatio: "9:16", nodes: [{ id: "n1", type: "text|script|image|video|audio|director|editor|stage3d", data: { label: "Title", prompt: "...", model: "<available cloud model ID for priced media nodes>" } }], edges: [{ id: "e1", source: "n1", target: "n2" }] } } }';

const TV_INTERACTIVE_CREATE_HINT =
  'Example: { studio: "tv", projectId, action: "interactive_story", params: { subAction: "create", title: "Story Title", aspectRatio: "9:16", story: { ' +
  'startNodeId: "s1", defaultBranchMode: "drama_buttons", cast: [{ id: "lead", name: "Lead", description: "Pilot" }], ' +
  'production: { stylePreset: "anime_2d", stylePrompt: "Dawn light" }, nodes: [{ id: "s1", title: "Opening", role: "branch", ' +
  'characterIds: ["lead"], choiceTrigger: { mode: "at_end", countdownMs: 5000, timeoutChoiceId: "c1" }, ' +
  'choices: [{ id: "c1", label: "Leave", targetNodeId: "e1" }] }, { id: "e1", title: "Ending", role: "ending" }] } } }. ' +
  'Use project referenceAssetPath for portraits. Set countdownMs only for timed choices.';

function parseNonNegativeBigInt(raw: string | number | undefined, field: string): bigint {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) return BigInt(raw);
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) return BigInt(raw.trim());
  throw new ToolInputError(`Expected non-negative integer for ${field}.`, field, 'invalid_format');
}

function requireTvPort(port: PilotTvPort | undefined): PilotTvPort {
  if (!port) {
    throw new CloudError(
      'SERVICE_UNAVAILABLE',
      'TV Studio tools are available in Cloud SuperAgent sessions only (configure OPENTV_INTERNAL_BASE_URL and OPENTV_SUPERAGENT_SERVICE_TOKEN).',
      { status: 503, applied: false, details: { legacyCode: 'TV_SERVICE_UNAVAILABLE' } },
    );
  }
  return port;
}

export interface DispatchPilotTvOptions {
  readonly env?: Record<string, string | undefined>;
  /** Optional OpenGame workspace asset byte reader for bridging unified library assets into OpenTV (OPEND-8555). */
  readonly readWorkspaceAssetBytes?: (
    auth: AuthContext,
    input: { assetId: string; versionId?: string; maxBytes?: number },
  ) => Promise<{
    assetId: string;
    versionId: string;
    filename: string;
    mimeType: string;
    sha256: string;
    sizeBytes: number;
    bytes: Buffer;
  }>;
  /** Optional conversation-scoped upload reader for binding active chat attachments (`uploadId`) directly to TV nodes (OPEND-8595). */
  readonly readChatUploadBytes?: (
    auth: AuthContext,
    input: { uploadId: string; maxBytes?: number },
  ) => Promise<{
    uploadId: string;
    filename: string;
    mimeType: string;
    sha256?: string;
    sizeBytes: number;
    bytes: Buffer;
  }>;
}

const BRIDGEABLE_ASSET_UUID_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.(?:png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav|m4a|aac|ogg|flac))?$/i;

function extractBridgeableWorkspaceAssetUuid(rawAssetId: string): string | null {
  const match = BRIDGEABLE_ASSET_UUID_RE.exec(rawAssetId.trim());
  return match ? match[1].toLowerCase() : null;
}

const PRESERVE_NULL_BILLING_GUARD_KEYS: ReadonlySet<string> = new Set([
  'dryRun',
  ...CONFIRMATION_BYPASS_KEYS,
]);

/**
 * Normalizes ergonomic TV Kernel v2 arguments before strict JSON Schema validation
 * (e.g. stringified `params`, numeric `expectedRevision` / `batchId`, harmless optional `null` fields).
 * Preserves `null` on billing/confirmation guard keys (`dryRun` and `CONFIRMATION_BYPASS_KEYS`) so
 * `{ dryRun: null, quoteId }` fails schema validation rather than defaulting into live paid execution.
 */
export function normalizeTvKernelArgs(rawArgs: Args): Args {
  const next: Args = { ...rawArgs };
  for (const [key, val] of Object.entries(next)) {
    if (val === null && key !== 'action' && key !== 'studio' && key !== 'verifier' && !PRESERVE_NULL_BILLING_GUARD_KEYS.has(key)) {
      delete next[key];
    }
  }
  if (typeof next.expectedRevision === 'number' && Number.isFinite(next.expectedRevision)) {
    next.expectedRevision = String(Math.trunc(next.expectedRevision));
  }
  let paramsObj: Args | undefined;
  if (isPlainRecord(next.params)) {
    paramsObj = { ...next.params };
  } else if (typeof next.params === 'string' && next.params.trim().startsWith('{')) {
    try {
      const decoded = JSON.parse(next.params) as unknown;
      if (isPlainRecord(decoded)) paramsObj = { ...decoded };
    } catch {
      // fail-open: leave invalid JSON string untouched so schema validation surfaces a clear error
    }
  }
  if (paramsObj) {
    for (const [key, val] of Object.entries(paramsObj)) {
      if (val === null && !PRESERVE_NULL_BILLING_GUARD_KEYS.has(key)) {
        delete paramsObj[key];
      }
    }
    if (typeof paramsObj.expectedRevision === 'number' && Number.isFinite(paramsObj.expectedRevision)) {
      paramsObj.expectedRevision = String(Math.trunc(paramsObj.expectedRevision));
    }
    if (typeof paramsObj.batchId === 'number' && Number.isFinite(paramsObj.batchId)) {
      paramsObj.batchId = String(Math.trunc(paramsObj.batchId));
    }
    next.params = paramsObj;
  }
  return next;
}

/**
 * Dispatches any `studio === 'tv'` Kernel v2 tool call with full safety,
 * billing, read-projection, and feature-flag enforcement.
 */
export async function dispatchPilotTvTool(
  name: string,
  rawArgs: Args,
  auth: AuthContext,
  tvPort: PilotTvPort | undefined,
  options: DispatchPilotTvOptions = {},
): Promise<{ result: Args; workId?: string }> {
  const actor = tvActorFromAuth(auth);
  const env = options.env;

  switch (name) {
    case 'opendesign_project_read': {
      requireTvScopes(auth, ['projects:read']);
      const port = requireTvPort(tvPort);
      const action = String(rawArgs.action ?? '');
      if (action === 'list') {
        const listed = await port.listProjects(actor, {
          ...(typeof rawArgs.limit === 'number' ? { limit: rawArgs.limit } : {}),
          ...(typeof rawArgs.cursor === 'string' ? { cursor: rawArgs.cursor } : {}),
        });
        return {
          result: {
            studio: 'tv',
            projects: listed.projects,
            nextCursor: listed.nextCursor ?? null,
          },
        };
      }
      const projectId = typeof rawArgs.projectId === 'string' ? rawArgs.projectId.trim() : '';
      if (!projectId) {
        throw new ToolInputError('projectId is required for opendesign_project_read(studio="tv").', 'projectId', 'missing');
      }
      const canvasId = typeof rawArgs.canvasId === 'string' && rawArgs.canvasId.trim() ? rawArgs.canvasId.trim() : undefined;
      const nodeId = typeof rawArgs.nodeId === 'string' && rawArgs.nodeId.trim() ? rawArgs.nodeId.trim() : undefined;
      const record = await port.getCanvas(actor, { projectId, ...(canvasId ? { canvasId } : {}) });
      if (action === 'versions') {
        const { compactSummary, compactSummaryBytes, summary } = summarizeTvCanvasRecord(record);
        return {
          workId: record.projectId,
          result: {
            studio: 'tv',
            projectId: record.projectId,
            canvasId: record.canvasId,
            revision: record.revision,
            versioningSupported: false,
            compactSummary,
            compactSummaryBytes,
            summary,
          },
        };
      }
      if (action === 'outputs' || action === 'read_outputs') {
        if (port.getCanvasOutputs) {
          const outputs = await port.getCanvasOutputs(actor, {
            projectId,
            ...(canvasId ? { canvasId } : {}),
            ...(nodeId ? { nodeIds: [nodeId] } : {}),
          });
          return {
            workId: outputs.projectId,
            result: { studio: 'tv', ...outputs },
          };
        }
        const fallbackOutputs = (record.graph?.nodes ?? [])
          .filter(n => !nodeId || n.id === nodeId)
          .map(n => {
            const d = (n.data && typeof n.data === 'object' ? n.data : {}) as Record<string, unknown>;
            const rawAssets = Array.isArray(d.outputAssets) ? d.outputAssets : [];
            return {
              nodeId: n.id,
              ...(typeof d.label === 'string' ? { label: d.label } : {}),
              type: String(n.type ?? d.nodeType ?? 'node'),
              status: typeof d.status === 'string' ? d.status : 'idle',
              ...(typeof d.errorCode === 'string' ? { errorCode: d.errorCode } : {}),
              ...(typeof d.errorMessage === 'string' ? { errorMessage: d.errorMessage } : {}),
              assets: rawAssets,
            };
          })
          .filter(entry => Boolean(nodeId) || entry.assets.length > 0 || entry.status === 'error');
        return {
          workId: record.projectId,
          result: {
            studio: 'tv',
            projectId: record.projectId,
            canvasId: record.canvasId,
            revision: record.revision,
            outputs: fallbackOutputs,
          },
        };
      }
      if (action !== 'get') {
        throw new ToolInputError(`Unsupported action "${action}" for opendesign_project_read(studio="tv").`, 'action', 'invalid_enum');
      }
      const result = nodeId ? buildTvOneHopNeighborhood(record, nodeId) : buildTvSummaryView(record);
      return { workId: record.projectId, result };
    }

    case 'opendesign_project_write': {
      requireTvScopes(auth, ['projects:write']);
      // 0ms URL check before touching backend services (scans explicit URL fields AND embedded links in prompt/title/params).
      assertValidTvUrlFields(rawArgs, { videoOnly: false });
      assertNoSocialUrlsInText(rawArgs.prompt, 'prompt', { videoOnly: false });
      assertNoSocialUrlsInText(rawArgs.title, 'title', { videoOnly: false });
      if (isPlainRecord(rawArgs.params)) {
        assertValidTvUrlFields(rawArgs.params, { videoOnly: false });
        assertNoSocialUrlsInPayload(rawArgs.params, { videoOnly: false });
      }
      const port = requireTvPort(tvPort);
      const action = String(rawArgs.action ?? '');
      const requestId =
        (typeof rawArgs.requestId === 'string' && rawArgs.requestId.trim())
        || (isPlainRecord(rawArgs.params) && typeof rawArgs.params.requestId === 'string' && rawArgs.params.requestId.trim())
        || '';

      if (action === 'create') {
        if (!requestId) {
          throw new ToolInputError('requestId is required to create a TV Studio project.', 'requestId', 'missing');
        }
        const rawTemplateId =
          rawArgs.templateId !== undefined
            ? rawArgs.templateId
            : isPlainRecord(rawArgs.params)
              ? rawArgs.params.templateId
              : undefined;
        let templateId: string | undefined;
        if (rawTemplateId !== undefined) {
          if (typeof rawTemplateId !== 'string' || !rawTemplateId.trim()) {
            throw new ToolInputError('templateId must be a non-empty string when provided.', 'templateId', 'invalid_format');
          }
          templateId = rawTemplateId.trim();
        }
        const title =
          (typeof rawArgs.title === 'string' && rawArgs.title.trim())
          || (typeof rawArgs.prompt === 'string' && rawArgs.prompt.trim().slice(0, 80))
          || templateId
          || '';
        if (!title) {
          throw new ToolInputError('title, prompt, or templateId is required to create a TV Studio project.', 'title', 'missing');
        }
        const requestedAspectRatio =
          typeof rawArgs.aspectRatio === 'string' && rawArgs.aspectRatio.trim()
            ? rawArgs.aspectRatio.trim()
            : undefined;
        if (requestedAspectRatio && !TV_META_ASPECT_RATIOS.has(requestedAspectRatio)) {
          throw new ToolInputError(
            `TV project aspectRatio must be one of ${TV_PROJECT_ASPECT_RATIOS.map(r => `"${r}"`).join(', ')} (received "${requestedAspectRatio}").`,
            'aspectRatio',
            'invalid_enum',
          );
        }
        const created = await port.createProject(actor, {
          requestId,
          name: title,
          ...(typeof rawArgs.prompt === 'string' ? { initialPrompt: rawArgs.prompt } : {}),
          ...(requestedAspectRatio ? { aspectRatio: requestedAspectRatio } : {}),
          ...(typeof rawArgs.scenario === 'string' ? { scenario: rawArgs.scenario } : {}),
          ...(typeof rawArgs.referenceUrl === 'string' ? { referenceUrl: rawArgs.referenceUrl } : {}),
          ...(templateId ? { templateId } : {}),
        });
        const resolvedAspectRatio =
          (typeof created.aspectRatio === 'string' && created.aspectRatio.trim())
          || requestedAspectRatio
          || '9:16';
        const compact = buildCompactTvCanvasSummary({
          projectId: created.projectId,
          canvasId: created.canvasId,
          revision: created.revision ?? '1',
          aspectRatio: resolvedAspectRatio,
          stage: 'script',
          nodeCount: 0,
          edgeCount: 0,
          readyCount: 0,
        });
        return {
          workId: created.projectId,
          result: {
            studio: 'tv',
            projectId: created.projectId,
            canvasId: created.canvasId,
            name: created.name,
            aspectRatio: resolvedAspectRatio,
            revision: created.revision ?? '1',
            embedPath: created.embedPath || buildTvEmbedPath(created.projectId, created.canvasId),
            compactSummary: compact.summaryText,
            compactSummaryBytes: compact.byteLength,
          },
        };
      }

      if (action !== 'update_meta') {
        const duplicateHint = action === 'duplicate'
          ? ' To clone a template or start a copy, call action="create" (with optional templateId).'
          : '';
        throw new CloudError(
          'INVALID_ARGUMENT',
          `UNSUPPORTED_ACTION: Action "${action}" is not supported for opendesign_project_write(studio="tv"). Supported actions: create, update_meta.${duplicateHint}`,
          {
            status: 400,
            applied: false,
            details: {
              legacyCode: 'UNSUPPORTED_ACTION',
              studio: 'tv',
              action,
              supportedActions: ['create', 'update_meta'],
            },
          },
        );
      }

      const projectId = typeof rawArgs.projectId === 'string' ? rawArgs.projectId.trim() : '';
      if (!projectId) {
        throw new ToolInputError(`projectId is required for opendesign_project_write(studio="tv", action="${action}").`, 'projectId', 'missing');
      }
      if (!port.updateProjectMeta) {
        throw new CloudError('SERVICE_UNAVAILABLE', 'TV project metadata updates are unavailable.', { status: 503, applied: false });
      }
      const rawAspectRatio =
        typeof rawArgs.aspectRatio === 'string' && rawArgs.aspectRatio.trim()
          ? rawArgs.aspectRatio.trim()
          : isPlainRecord(rawArgs.params) && typeof rawArgs.params.aspectRatio === 'string' && rawArgs.params.aspectRatio.trim()
            ? rawArgs.params.aspectRatio.trim()
            : undefined;
      if (rawAspectRatio && !TV_META_ASPECT_RATIOS.has(rawAspectRatio)) {
        throw new ToolInputError(
          `TV project aspectRatio must be one of ${TV_PROJECT_ASPECT_RATIOS.map(r => `"${r}"`).join(', ')} (received "${rawAspectRatio}").`,
          'aspectRatio',
          'invalid_enum',
        );
      }
      const metaCanvasId =
        typeof rawArgs.canvasId === 'string' && rawArgs.canvasId.trim()
          ? rawArgs.canvasId.trim()
          : isPlainRecord(rawArgs.params) && typeof rawArgs.params.canvasId === 'string' && rawArgs.params.canvasId.trim()
            ? rawArgs.params.canvasId.trim()
            : undefined;
      const updated = await port.updateProjectMeta(actor, {
        projectId,
        ...(typeof rawArgs.title === 'string' ? { title: rawArgs.title } : {}),
        ...(rawAspectRatio ? { aspectRatio: rawAspectRatio } : {}),
        ...(metaCanvasId ? { canvasId: metaCanvasId } : {}),
        ...(requestId ? { requestId } : {}),
      });
      return { workId: projectId, result: { studio: 'tv', ...updated } };
    }

    case 'opendesign_verify': {
      requireTvScopes(auth, ['projects:read']);
      const projectId = typeof rawArgs.projectId === 'string' ? rawArgs.projectId.trim() : '';
      if (!projectId) {
        throw new ToolInputError('projectId is required for opendesign_verify(studio="tv").', 'projectId', 'missing');
      }
      const verifier = String(rawArgs.verifier ?? '');
      const params = isPlainRecord(rawArgs.params) ? rawArgs.params : {};

      if (verifier === 'canvas_audit') {
        let graph: TvCanvasGraphDocument;
        let canvasId =
          (typeof params.canvasId === 'string' && params.canvasId.trim())
          || (typeof rawArgs.canvasId === 'string' && rawArgs.canvasId.trim())
          || '';
        let recordAspectRatio: string | undefined;
        if (isPlainRecord(params.graph)) {
          graph = params.graph as unknown as TvCanvasGraphDocument;
        } else {
          const port = requireTvPort(tvPort);
          const record = await port.getCanvas(actor, { projectId, ...(canvasId ? { canvasId } : {}) });
          graph = record.graph;
          canvasId = record.canvasId;
          if (typeof record.aspectRatio === 'string' && record.aspectRatio.trim()) {
            recordAspectRatio = record.aspectRatio.trim();
          }
        }
        const graphAspectRatio = typeof graph?.aspectRatio === 'string' && graph.aspectRatio.trim()
          ? graph.aspectRatio.trim()
          : undefined;
        const effectiveTargetAspectRatio =
          (typeof params.targetAspectRatio === 'string' && params.targetAspectRatio.trim()
            ? params.targetAspectRatio.trim()
            : undefined)
          ?? graphAspectRatio
          ?? recordAspectRatio;
        let knownModels: TvInternalModelCapabilitiesResponse['models'] | undefined;
        if (tvPort?.listModelCapabilities) {
          try {
            const catalogRes = await tvPort.listModelCapabilities(actor);
            if (Array.isArray(catalogRes?.models) && catalogRes.models.length > 0) {
              knownModels = catalogRes.models;
            }
          } catch {
            // fail-open: deterministic canvas_audit still runs if live model catalog is temporarily unreachable.
          }
        }
        const report = runTvCanvasAudit(graph, {
          ...(effectiveTargetAspectRatio ? { targetAspectRatio: effectiveTargetAspectRatio } : {}),
          ...(typeof params.maxDurationSec === 'number' ? { maxDurationSec: params.maxDurationSec } : {}),
          ...(typeof params.maxShotDurationSec === 'number' ? { maxShotDurationSec: params.maxShotDurationSec } : {}),
          ...(knownModels ? { knownModels } : {}),
        });
        return {
          workId: projectId,
          result: {
            projectId,
            ...(canvasId ? { canvasId } : {}),
            ...report,
          },
        };
      }

      if (verifier === 'interactive_audit') {
        let story: TvInternalInteractiveStoryGraph | null;
        if (isPlainRecord(params.story)) {
          story = params.story as unknown as TvInternalInteractiveStoryGraph;
        } else {
          const port = requireTvPort(tvPort);
          if (!port.getInteractiveStory) {
            throw new CloudError('SERVICE_UNAVAILABLE', 'TV interactive story inspection is unavailable.', {
              status: 503,
              applied: false,
            });
          }
          const storyId = typeof params.storyId === 'string' ? params.storyId.trim() : undefined;
          story = await port.getInteractiveStory(actor, { projectId, ...(storyId ? { storyId } : {}) });
        }
        if (!story) {
          throw new CloudError('NOT_FOUND', `Interactive story not found for TV project "${projectId}".`, {
            status: 404,
            applied: false,
          });
        }
        const report = runTvInteractiveAudit(story);
        return {
          workId: projectId,
          result: {
            projectId,
            storyId: story.id,
            ...report,
          },
        };
      }

      throw new ToolInputError(
        `Unsupported verifier "${verifier}" for studio="tv". Use "canvas_audit" or "interactive_audit".`,
        'verifier',
        'invalid_enum',
      );
    }

    case 'opendesign_studio_action': {
      const action = String(rawArgs.action ?? '');
      let parsedParams: Args = {};
      if (isPlainRecord(rawArgs.params)) {
        parsedParams = rawArgs.params;
      } else if (typeof rawArgs.params === 'string' && rawArgs.params.trim().startsWith('{')) {
        try {
          const decoded = JSON.parse(rawArgs.params) as unknown;
          if (isPlainRecord(decoded)) parsedParams = decoded;
        } catch {
          // fail-open: treat malformed JSON string params as empty object so validation reports missing fields cleanly
        }
      }
      const params = parsedParams;
      const projectId = typeof rawArgs.projectId === 'string' ? rawArgs.projectId.trim() : '';
      const requestId =
        (typeof rawArgs.requestId === 'string' && rawArgs.requestId.trim())
        || (typeof params.requestId === 'string' && params.requestId.trim())
        || '';

      // Coupled feature-flag gate for advanced TV actions (`adapt_drama`, `sculta_3d`, `interactive_story`).
      if (isTvAdvancedActionId(action) && !isTvAdvancedActionEnabled(action, env)) {
        const unavailableMessage =
          action === 'sculta_3d'
            ? '3D spatial blocking is currently unavailable in this cloud workspace. Author multi-angle reference keyframes on the canvas instead.'
            : action === 'adapt_drama'
              ? 'Short-drama adaptation is currently unavailable in this cloud workspace. Author a storyboard directly on the canvas or upload a local MP4 in OpenTV.'
              : `Action "${action}" is currently unavailable in this cloud workspace.`;
        throw new CloudError(
          'FORBIDDEN',
          `TV_ADVANCED_ACTION_DISABLED: ${unavailableMessage}`,
          {
            status: 403,
            applied: false,
            details: {
              legacyCode: 'TV_ADVANCED_ACTION_DISABLED',
              action,
            },
          },
        );
      }

      if (action === 'canvas_author') {
        requireTvScopes(auth, ['projects:write']);
        const explicitGraph = isPlainRecord(params.graph)
          ? (params.graph as unknown as TvCanvasGraphDocument)
          : undefined;
        const shorthandNodes =
          !explicitGraph && Array.isArray(params.nodes) && params.nodes.length > 0
            ? (params.nodes as unknown as TvCanvasGraphNode[])
            : undefined;
        const graph: TvCanvasGraphDocument | undefined = explicitGraph ?? (
          shorthandNodes
            ? {
                ...(typeof params.aspectRatio === 'string' && params.aspectRatio.trim()
                  ? { aspectRatio: params.aspectRatio.trim() }
                  : {}),
                nodes: shorthandNodes,
                edges: Array.isArray(params.edges) ? (params.edges as unknown as TvCanvasGraphEdge[]) : [],
              }
            : undefined
        );
        const operations = Array.isArray(params.operations)
          ? (params.operations as TvInternalAuthorOperation[])
          : undefined;
        const hasPayload = Boolean(graph || (operations && operations.length > 0));
        const rawRevision = params.expectedRevision ?? params.revision ?? rawArgs.expectedRevision;
        const hasRevisionInput =
          (typeof rawRevision === 'string' && rawRevision.trim().length > 0)
          || (typeof rawRevision === 'number' && Number.isFinite(rawRevision));

        if (!projectId || !hasPayload) {
          const missingFields: string[] = [];
          if (!projectId) missingFields.push('projectId');
          if (!requestId) missingFields.push('requestId');
          if (!hasRevisionInput) missingFields.push('params.expectedRevision');
          if (!hasPayload) missingFields.push('params.graph or non-empty params.operations');
          throw new ToolInputError(
            `Missing required canvas_author field(s): ${missingFields.join(', ')}. ${TV_CANVAS_AUTHOR_HINT}`,
            missingFields[0].replace(/^params\./, ''),
            'missing',
          );
        }

        // HARD GUARD: Reject ANY attempt to write AI-generated media output slots before touching the backend.
        const forbiddenOutputs = findForbiddenTvOutputSlotWrites(params);
        if (forbiddenOutputs.length > 0) {
          throw new CloudError(
            'INVALID_ARGUMENT',
            `TV_OUTPUT_SLOT_WRITE_FORBIDDEN: canvas_author cannot write AI-generated media output slots (${forbiddenOutputs.map(v => v.path).join(', ')}). Author prompts, structure, edges, and user-uploaded reference assets only; use bind_node_asset to attach an already-existing verified workspace asset, or run stage_produce with a human-confirmed quote for generated media.`,
            {
              status: 400,
              applied: false,
              details: {
                legacyCode: 'TV_OUTPUT_SLOT_WRITE_FORBIDDEN',
                violations: forbiddenOutputs,
              },
            },
          );
        }

        // 0ms check blocking social video links inside node payloads too.
        assertNoSocialUrlsInPayload(params);

        const port = requireTvPort(tvPort);
        let canvasId =
          (typeof params.canvasId === 'string' && params.canvasId.trim())
          || (typeof rawArgs.canvasId === 'string' && rawArgs.canvasId.trim())
          || undefined;
        let expectedRevision: string;
        if (hasRevisionInput) {
          expectedRevision = assertTvRevision(rawRevision);
        } else {
          // Ergonomic first-turn authoring (OPEND-8040): when the caller supplies a valid graph/operations
          // payload without expectedRevision, resolve the live canvas revision once instead of bouncing the turn.
          const current = await port.getCanvas(actor, { projectId, ...(canvasId ? { canvasId } : {}) });
          expectedRevision = assertTvRevision(current.revision);
          canvasId = canvasId ?? current.canvasId;
        }
        const effectiveRequestId = requestId || (
          'tv-author-' +
          createHash('sha256')
            .update(JSON.stringify([projectId, canvasId ?? '', expectedRevision, graph ?? null, operations ?? null]))
            .digest('hex')
            .slice(0, 24)
        );
        const authored = await port.authorCanvas(actor, {
          requestId: effectiveRequestId,
          workspaceId: actor.workspaceId,
          memberId: actor.memberId,
          projectId,
          ...(canvasId ? { canvasId } : {}),
          expectedRevision,
          ...(graph ? { graph } : {}),
          ...(operations ? { operations } : {}),
        });
        const compact = authored.graph
          ? summarizeTvCanvasRecord({
              projectId: authored.projectId,
              canvasId: authored.canvasId,
              name: authored.projectId,
              revision: authored.revision,
              graph: authored.graph,
              embedPath: authored.embedPath,
            })
          : (() => {
              const built = buildCompactTvCanvasSummary({
                projectId: authored.projectId,
                canvasId: authored.canvasId,
                revision: authored.revision,
                aspectRatio: '9:16',
                stage: 'script',
                nodeCount: authored.nodeCount,
                edgeCount: authored.edgeCount,
                readyCount: 0,
              });
              return { compactSummary: built.summaryText, compactSummaryBytes: built.byteLength, summary: built.fields };
            })();
        return {
          workId: authored.projectId,
          result: {
            studio: 'tv',
            action: 'canvas_author',
            requestId: authored.requestId,
            projectId: authored.projectId,
            canvasId: authored.canvasId,
            revision: authored.revision,
            nodeCount: authored.nodeCount,
            edgeCount: authored.edgeCount,
            embedPath: authored.embedPath || buildTvEmbedPath(authored.projectId, authored.canvasId),
            compactSummary: compact.compactSummary,
            compactSummaryBytes: compact.compactSummaryBytes,
            summary: compact.summary,
          },
        };
      }

      if (action === 'bind_node_asset') {
        requireTvScopes(auth, ['projects:write']);
        const missingFields: string[] = [];
        if (!projectId) missingFields.push('projectId');
        const rawNodeId = typeof params.nodeId === 'string' ? params.nodeId.trim() : '';
        if (!rawNodeId) missingFields.push('params.nodeId');
        const rawAssetId = typeof params.assetId === 'string' ? params.assetId.trim() : '';
        const rawUploadId = typeof params.uploadId === 'string' ? params.uploadId.trim() : '';
        const rawBlobSha256 = typeof params.blobSha256 === 'string' ? params.blobSha256.trim() : '';
        if (!rawAssetId && !rawUploadId && !rawBlobSha256) {
          missingFields.push('params.assetId, params.uploadId, or params.blobSha256');
        }
        if (missingFields.length > 0) {
          throw new ToolInputError(
            `Missing required bind_node_asset field(s): ${missingFields.join(', ')}.`,
            missingFields[0].replace(/^params\./, '').split(',')[0].trim(),
            'missing',
          );
        }
        if (!TV_NODE_ID_RE.test(rawNodeId)) {
          throw new ToolInputError(
            `Invalid params.nodeId "${rawNodeId}" (must match 1-128 word/hyphen characters).`,
            'nodeId',
            'invalid_format',
          );
        }
        const unsafeRef = [rawAssetId, rawUploadId].find(ref => ref && isUnsafeExternalAssetRef(ref));
        if (unsafeRef) {
          throw new CloudError(
            'INVALID_ARGUMENT',
            'TV_UNVERIFIED_EXTERNAL_ASSET_FORBIDDEN: Only verified workspace assets (assetId, uploadId, or blobSha256) may be bound to a canvas node; external URLs and arbitrary paths are rejected.',
            {
              status: 400,
              applied: false,
              details: { legacyCode: 'TV_UNVERIFIED_EXTERNAL_ASSET_FORBIDDEN' },
            },
          );
        }
        if (rawBlobSha256 && !TV_ASSET_SHA256_RE.test(rawBlobSha256)) {
          throw new ToolInputError(
            'params.blobSha256 must be a 64-character lowercase/uppercase hex SHA-256 digest.',
            'blobSha256',
            'invalid_format',
          );
        }
        const rawKind = typeof params.kind === 'string' ? params.kind.trim().toLowerCase() : undefined;
        if (rawKind && rawKind !== 'image' && rawKind !== 'video' && rawKind !== 'audio') {
          throw new ToolInputError(
            `params.kind must be "image", "video", or "audio" (received "${rawKind}").`,
            'kind',
            'invalid_enum',
          );
        }
        const expectedRevision =
          params.expectedRevision !== undefined && params.expectedRevision !== null && String(params.expectedRevision).trim()
            ? assertTvRevision(params.expectedRevision)
            : undefined;
        const port = requireTvPort(tvPort);
        if (!port.bindNodeAsset) {
          throw new CloudError('SERVICE_UNAVAILABLE', 'TV workspace asset binding service is unavailable.', { status: 503, applied: false });
        }
        let canvasId =
          (typeof params.canvasId === 'string' && params.canvasId.trim())
          || (typeof rawArgs.canvasId === 'string' && rawArgs.canvasId.trim())
          || '';
        if (!canvasId) {
          const liveCanvas = await port.getCanvas(actor, { projectId });
          canvasId = liveCanvas.canvasId;
        }
        const sourceProjectId = typeof params.sourceProjectId === 'string' && params.sourceProjectId.trim()
          ? params.sourceProjectId.trim()
          : undefined;
        const name = typeof params.name === 'string' && params.name.trim()
          ? params.name.trim()
          : undefined;
        const bindPayload: TvInternalBindNodeAssetRequest = {
          ...(requestId ? { requestId } : {}),
          workspaceId: actor.workspaceId,
          projectId,
          canvasId,
          nodeId: rawNodeId,
          ...(rawAssetId ? { assetId: rawAssetId } : {}),
          ...(sourceProjectId ? { sourceProjectId } : {}),
          ...(rawBlobSha256 ? { blobSha256: rawBlobSha256.toLowerCase() } : {}),
          ...(expectedRevision ? { expectedRevision } : {}),
          ...(rawKind ? { kind: rawKind as 'image' | 'video' | 'audio' } : {}),
          ...(name ? { name } : {}),
        };

        const ingestAndBindBytes = async (sourceAsset: {
          bytes: Buffer;
          filename: string;
          mimeType: string;
          sha256?: string;
        }): Promise<TvInternalBindNodeAssetResponse> => {
          if (!port.ingestProjectAsset || !port.bindNodeAsset) {
            throw new CloudError('SERVICE_UNAVAILABLE', 'TV asset ingestion service is unavailable.', { status: 503, applied: false });
          }
          const expectedSha256 =
            sourceAsset.sha256 && TV_ASSET_SHA256_RE.test(sourceAsset.sha256)
              ? sourceAsset.sha256.toLowerCase()
              : createHash('sha256').update(sourceAsset.bytes).digest('hex');
          const ingested = await port.ingestProjectAsset(actor, {
            projectId,
            bytes: sourceAsset.bytes,
            filename: sourceAsset.filename,
            mimeType: sourceAsset.mimeType,
            expectedSha256,
          });
          return port.bindNodeAsset(actor, {
            ...bindPayload,
            assetId: ingested.assetId,
            blobSha256: undefined,
            sourceProjectId: undefined,
            name: name ?? sourceAsset.filename,
          });
        };

        let bound: TvInternalBindNodeAssetResponse;
        if (rawUploadId && !rawAssetId && !rawBlobSha256) {
          requireTvScopes(auth, ['assets:read', 'projects:write']);
          if (auth.authMethod !== 'pilot_turn' || !auth.pilotTurn?.chatId?.trim()) {
            throw new CloudError(
              'FORBIDDEN',
              'params.uploadId can only be bound inside an active Pilot conversation.',
              { status: 403, applied: false },
            );
          }
          if (!options?.readChatUploadBytes || !port.ingestProjectAsset) {
            throw new CloudError('SERVICE_UNAVAILABLE', 'Chat upload binding bridge is unavailable.', { status: 503, applied: false });
          }
          const chatUpload = await options.readChatUploadBytes(auth, { uploadId: rawUploadId });
          bound = await ingestAndBindBytes(chatUpload);
        } else {
          try {
            bound = await port.bindNodeAsset(actor, bindPayload);
          } catch (error) {
            const isOpenTvAssetNotFound =
              error instanceof CloudError
              && error.status === 404
              && error.details?.legacyCode === 'WORKSPACE_ASSET_NOT_FOUND';
            const candidateUuid = rawAssetId ? extractBridgeableWorkspaceAssetUuid(rawAssetId) : null;
            if (
              !isOpenTvAssetNotFound
              || !candidateUuid
              || rawBlobSha256
              || !port.ingestProjectAsset
              || (!options?.readWorkspaceAssetBytes && !options?.readChatUploadBytes)
            ) {
              throw error;
            }
            requireTvScopes(auth, ['assets:read', 'projects:write']);
            let resolvedMedia: { bytes: Buffer; filename: string; mimeType: string; sha256?: string } | undefined;
            if (options?.readWorkspaceAssetBytes) {
              try {
                resolvedMedia = await options.readWorkspaceAssetBytes(auth, { assetId: candidateUuid });
              } catch (readErr) {
                if (!(readErr instanceof CloudError && readErr.status === 404)) {
                  throw readErr;
                }
              }
            }
            if (
              !resolvedMedia
              && options?.readChatUploadBytes
              && auth.authMethod === 'pilot_turn'
              && auth.pilotTurn?.chatId?.trim()
            ) {
              try {
                resolvedMedia = await options.readChatUploadBytes(auth, { uploadId: candidateUuid });
              } catch (uploadErr) {
                if (uploadErr instanceof CloudError && uploadErr.status === 404) {
                  throw error;
                }
                throw uploadErr;
              }
            }
            if (!resolvedMedia) {
              throw error;
            }
            bound = await ingestAndBindBytes(resolvedMedia);
          }
        }
        return {
          workId: bound.projectId,
          result: {
            studio: 'tv',
            action: 'bind_node_asset',
            ...bound,
            embedPath: bound.embedPath || buildTvEmbedPath(bound.projectId, bound.canvasId),
          },
        };
      }

      if (action === 'stage_produce') {
        // HARD GUARD: Never allow self-confirm / auto-allow / confirmation bypass fields.
        assertNoConfirmationBypass(params);
        assertNoConfirmationBypass(rawArgs);

        const subAction =
          typeof params.subAction === 'string' && params.subAction.trim()
            ? params.subAction.trim().toLowerCase()
            : params.dryRun === true
              ? 'quote'
              : 'execute';
        const isDryRun = params.dryRun === true || subAction === 'quote' || subAction === 'preview_quote';

        if (subAction === 'status') {
          requireTvScopes(auth, ['projects:read']);
          const port = requireTvPort(tvPort);
          const jobId = typeof params.jobId === 'string' ? params.jobId.trim() : '';
          if (jobId) {
            if (!port.getJob) {
              throw new CloudError('SERVICE_UNAVAILABLE', 'TV job inspection is unavailable.', { status: 503, applied: false });
            }
            const job = await port.getJob(actor, {
              ...(projectId ? { projectId } : {}),
              ...(typeof params.canvasId === 'string' ? { canvasId: params.canvasId } : {}),
              jobId,
            });
            if (!job) throw new CloudError('NOT_FOUND', `TV job "${jobId}" not found.`, { status: 404, applied: false });
            return { workId: projectId || job.projectId, result: { studio: 'tv', action: 'stage_produce', subAction: 'status', job } };
          }
          if (!port.listJobs) {
            throw new CloudError('SERVICE_UNAVAILABLE', 'TV job listing is unavailable.', { status: 503, applied: false });
          }
          const listed = await port.listJobs(actor, projectId ? { projectId } : {});
          return { workId: projectId || undefined, result: { studio: 'tv', action: 'stage_produce', subAction: 'status', jobs: listed.jobs } };
        }

        if (!projectId) {
          throw new ToolInputError('projectId is required for stage_produce.', 'projectId', 'missing');
        }
        let canvasId =
          (typeof params.canvasId === 'string' && params.canvasId.trim())
          || (typeof rawArgs.canvasId === 'string' && rawArgs.canvasId.trim())
          || '';
        const batchObj = isPlainRecord(params.batch) ? params.batch : undefined;
        const rawBatchId = params.batchId ?? batchObj?.batchId ?? batchObj?.id;
        const rawStage = typeof params.stage === 'string' && params.stage.trim()
          ? params.stage.trim().toLowerCase()
          : undefined;
        const CANONICAL_TV_STAGES = new Set(['casting', 'keyframes', 'production', 'stitch', 'retake']);
        const TV_STAGE_ALIASES: Record<string, TvInternalQuotePreviewRequest['stage']> = {
          cast: 'casting',
          character: 'casting',
          turnaround: 'casting',
          image: 'keyframes',
          images: 'keyframes',
          keyframe: 'keyframes',
          video: 'production',
          videos: 'production',
          render: 'production',
          all: 'production',
          full: 'production',
          preview: 'production',
          quote: 'production',
          edit: 'stitch',
          final: 'stitch',
          assembly: 'stitch',
        };
        const stage: TvInternalQuotePreviewRequest['stage'] | undefined = rawStage
          ? CANONICAL_TV_STAGES.has(rawStage)
            ? (rawStage as TvInternalQuotePreviewRequest['stage'])
            : TV_STAGE_ALIASES[rawStage] ?? (isDryRun ? undefined : (rawStage as TvInternalQuotePreviewRequest['stage']))
          : undefined;
        const stitchOnly = params.stitchOnly === true;
        const isRetakeAction = subAction === 'retake' || stage === 'retake';
        const explicitStitchIntent = !isRetakeAction && (subAction === 'stitch' || stage === 'stitch' || stitchOnly);
        const effectiveStageForDryRun: TvInternalQuotePreviewRequest['stage'] | undefined =
          explicitStitchIntent ? 'stitch' : stage;
        const requestedBatchId =
          typeof rawBatchId === 'string' && rawBatchId.trim()
            ? rawBatchId.trim()
            : typeof rawBatchId === 'number' && Number.isFinite(rawBatchId)
              ? String(rawBatchId)
              : effectiveStageForDryRun ? `stage-${effectiveStageForDryRun}` : undefined;
        const rawNodeIdInput = params.nodeId;
        if (rawNodeIdInput !== undefined && (typeof rawNodeIdInput !== 'string' || !rawNodeIdInput.trim())) {
          throw new ToolInputError(
            'params.nodeId must be a non-empty valid node ID when provided.',
            'nodeId',
            'invalid_format',
          );
        }
        const nodeId = typeof rawNodeIdInput === 'string' ? rawNodeIdInput.trim() : undefined;
        if (nodeId && !TV_NODE_ID_RE.test(nodeId)) {
          throw new ToolInputError(
            'params.nodeId must be a single valid node ID (1-128 word/hyphen characters); use params.nodeIds for multi-node subsets.',
            'nodeId',
            'invalid_format',
          );
        }
        const rawNodeIdsInput =
          params.nodeIds !== undefined
            ? params.nodeIds
            : batchObj?.nodeIds !== undefined
              ? batchObj.nodeIds
              : undefined;
        let nodeIds: string[] | undefined;
        if (rawNodeIdsInput !== undefined) {
          if (!Array.isArray(rawNodeIdsInput)) {
            throw new ToolInputError(
              'INVALID_BATCH: params.nodeIds must be a non-empty array of node IDs; pass subAction="stitch" (or stitchOnly=true) for 0-credit editor stitching, or omit nodeIds to quote unfinished paid nodes.',
              'nodeIds',
              'invalid_format',
            );
          }
          if (rawNodeIdsInput.length === 0) {
            if (!explicitStitchIntent) {
              throw new ToolInputError(
                'INVALID_BATCH: params.nodeIds must be a non-empty array of node IDs; pass subAction="stitch" (or stitchOnly=true) for 0-credit editor stitching, or omit nodeIds to quote unfinished paid nodes.',
                'nodeIds',
                'invalid_format',
              );
            }
          } else {
            const cleaned = rawNodeIdsInput
              .map(v => (typeof v === 'string' ? v.trim() : ''))
              .filter(Boolean);
            if (cleaned.length !== rawNodeIdsInput.length) {
              throw new ToolInputError('params.nodeIds must contain non-empty node ID strings.', 'nodeIds', 'invalid_format');
            }
            if (cleaned.length > TV_QUOTE_MAX_NODES) {
              throw new ToolInputError(`params.nodeIds supports at most ${TV_QUOTE_MAX_NODES} nodes per quote.`, 'nodeIds', 'invalid_format');
            }
            for (const item of cleaned) {
              if (!TV_NODE_ID_RE.test(item)) {
                throw new ToolInputError(
                  `Invalid node ID "${item}" in params.nodeIds (must match 1-128 word/hyphen characters).`,
                  'nodeIds',
                  'invalid_format',
                );
              }
            }
            nodeIds = [...new Set(cleaned)].sort();
          }
        }
        if (!isRetakeAction && nodeId && nodeIds && !(nodeIds.length === 1 && nodeIds[0] === nodeId)) {
          throw new ToolInputError(
            'Do not pass conflicting params.nodeId and params.nodeIds together; use params.nodeId for one node or params.nodeIds for a subset.',
            'nodeIds',
            'invalid_combination',
          );
        }

        if (isDryRun) {
          // Quote preview is read-only and MUST NEVER dispatch or queue any paid job.
          requireTvScopes(auth, ['projects:read']);
          const port = requireTvPort(tvPort);
          const hasExplicitRev =
            (typeof params.expectedRevision === 'string' && params.expectedRevision.trim().length > 0)
            || (typeof params.expectedRevision === 'number' && Number.isFinite(params.expectedRevision));
          let expectedRevision = hasExplicitRev ? assertTvRevision(params.expectedRevision) : '';
          let dryRunCanvas: TvInternalCanvasRecord | undefined;
          if (!canvasId || !expectedRevision || effectiveStageForDryRun === 'stitch' || nodeId || nodeIds) {
            dryRunCanvas = await port.getCanvas(actor, { projectId, ...(canvasId ? { canvasId } : {}) });
            if (!canvasId) canvasId = dryRunCanvas.canvasId;
            if (!expectedRevision) expectedRevision = assertTvRevision(dryRunCanvas.revision);
          }

          // 0-credit pure-editor quote preview (OPEND-8745 + OPEND-8760): never calls previewQuote or bills paid nodes.
          const dryRunTargetIds = nodeIds ?? (nodeId ? [nodeId] : undefined);
          const dryRunNodes = dryRunCanvas?.graph?.nodes ?? [];
          const dryRunNodesById = new Map(dryRunNodes.map(n => [n.id, n]));

          // When stitch intent is explicit on dryRun (subAction="stitch" / stage="stitch" / stitchOnly=true),
          // strictly reject any billable, mixed, disguised, missing, or structural non-editor target instead of
          // falling through to port.previewQuote (0 estimateCredits calls).
          if (explicitStitchIntent && dryRunTargetIds?.length) {
            const missingIds: string[] = [];
            const billableIds: string[] = [];
            const nonEditorIds: string[] = [];
            for (const id of dryRunTargetIds) {
              const target = dryRunNodesById.get(id);
              if (!target) {
                missingIds.push(id);
              } else if (isBillableOrMediaTvNode(target)) {
                billableIds.push(id);
              } else if (!isStrictPureEditorTvNode(target)) {
                nonEditorIds.push(id);
              }
            }
            if (billableIds.length > 0) {
              throw new CloudError(
                'FORBIDDEN',
                `QUOTE_CONFIRMATION_REQUIRED: Explicit 0-credit stitch preview strictly forbids billable or media node(s) (${billableIds.join(', ')}). Quote paid nodes without stitch intent first.`,
                {
                  status: 409,
                  applied: false,
                  details: { legacyCode: 'QUOTE_CONFIRMATION_REQUIRED', billableNodeIds: billableIds, queuedJobs: 0 },
                },
              );
            }
            if (missingIds.length > 0) {
              throw new CloudError(
                'NOT_FOUND',
                `EDITOR_NODE_NOT_FOUND: Requested stitch target node(s) not found on canvas "${canvasId}": ${missingIds.join(', ')}.`,
                {
                  status: 404,
                  applied: false,
                  details: { legacyCode: 'EDITOR_NODE_NOT_FOUND', missingNodeIds: missingIds, queuedJobs: 0 },
                },
              );
            }
            if (nonEditorIds.length > 0) {
              throw new CloudError(
                'INVALID_ARGUMENT',
                `INVALID_STITCH_TARGET: Node(s) ${nonEditorIds.join(', ')} are not pure editor nodes and cannot be stitched directly.`,
                {
                  status: 400,
                  applied: false,
                  details: { legacyCode: 'INVALID_STITCH_TARGET', invalidNodeIds: nonEditorIds, queuedJobs: 0 },
                },
              );
            }
          }

          const explicitPureEditorsOnly =
            Boolean(dryRunTargetIds?.length)
            && dryRunTargetIds!.every(id => {
              const target = dryRunNodesById.get(id);
              return target !== undefined && isStrictPureEditorTvNode(target);
            });
          const stitchStageWithoutTargets = effectiveStageForDryRun === 'stitch' && !dryRunTargetIds?.length;

          if (explicitPureEditorsOnly || stitchStageWithoutTargets) {
            const candidateEditors = explicitPureEditorsOnly
              ? dryRunTargetIds!.map(id => dryRunNodesById.get(id)!)
              : dryRunNodes.filter(isStrictPureEditorTvNode);
            if (candidateEditors.length === 0) {
              throw new CloudError(
                'INVALID_ARGUMENT',
                `NO_EDITOR_NODE: Canvas "${canvasId}" has no pure editor node to stitch.`,
                { status: 400, applied: false, details: { legacyCode: 'NO_EDITOR_NODE', queuedJobs: 0 } },
              );
            }
            const readyEditors = candidateEditors.filter(n => hasRenderableTvEditorInput(n, dryRunCanvas?.graph));
            const disconnectedEditors = candidateEditors.filter(n => !hasRenderableTvEditorInput(n, dryRunCanvas?.graph));
            if (explicitPureEditorsOnly && disconnectedEditors.length > 0) {
              throw new CloudError(
                'INVALID_ARGUMENT',
                `EDITOR_NO_VIDEO_CLIPS: Editor node(s) ${disconnectedEditors.map(n => n.id).join(', ')} have no wired upstream video clips or timeline clips to stitch.`,
                {
                  status: 400,
                  applied: false,
                  details: {
                    legacyCode: 'EDITOR_NO_VIDEO_CLIPS',
                    unconnectedEditorNodeIds: disconnectedEditors.map(n => n.id),
                    queuedJobs: 0,
                  },
                },
              );
            }
            if (readyEditors.length === 0) {
              throw new CloudError(
                'INVALID_ARGUMENT',
                `EDITOR_NO_VIDEO_CLIPS: Canvas "${canvasId}" has no editor node with wired upstream video clips to stitch.`,
                { status: 400, applied: false, details: { legacyCode: 'EDITOR_NO_VIDEO_CLIPS', queuedJobs: 0 } },
              );
            }
            const editorNodeIds = readyEditors.map(n => n.id);
            return {
              workId: projectId,
              result: {
                studio: 'tv',
                action: 'stage_produce',
                dryRun: true,
                confirmationRequired: false,
                zeroCredit: true,
                editorOnly: true,
                costCredits: '0',
                costUsd: 0,
                costUsdFormatted: '$0.00',
                editorNodeIds,
                ...(editorNodeIds.length === 1 ? { nodeId: editorNodeIds[0] } : {}),
                queuedJobs: 0,
                retakeCapPercent: 100 / TV_RETAKE_CAP_DIVISOR,
                advisory: `Editor stitch node(s) (${editorNodeIds.join(', ')}) run local FFmpeg at $0.00 (no media generation charge) and require no quote confirmation. Dispatch directly with stage_produce params.subAction="stitch" (without quoteId).`,
              },
            };
          }

          const rawQuote = await port.previewQuote(actor, {
            workspaceId: actor.workspaceId,
            memberId: actor.memberId,
            projectId,
            canvasId,
            expectedRevision,
            batchId: requestedBatchId ?? 'stage-default',
            ...(effectiveStageForDryRun ? { stage: effectiveStageForDryRun } : {}),
            ...(nodeId ? { nodeId } : {}),
            ...(nodeIds ? { nodeIds } : {}),
          });
          const baselineCostUsd =
            typeof rawQuote.baselineCostUsd === 'number' && Number.isFinite(rawQuote.baselineCostUsd)
              ? rawQuote.baselineCostUsd
              : creditsToUsd(rawQuote.baselineCost);
          const retakeCapUsd =
            typeof rawQuote.retakeCapUsd === 'number' && Number.isFinite(rawQuote.retakeCapUsd)
              ? rawQuote.retakeCapUsd
              : creditsToUsd(rawQuote.retakeCap);
          const usageBilledTextNodeCount =
            typeof rawQuote.usageBilledTextNodeCount === 'number'
            && Number.isSafeInteger(rawQuote.usageBilledTextNodeCount)
            && rawQuote.usageBilledTextNodeCount > 0
              ? rawQuote.usageBilledTextNodeCount
              : 0;
          const quote: TvInternalQuoteCard = {
            ...rawQuote,
            baselineCostUsd,
            retakeCapUsd,
            ...(usageBilledTextNodeCount > 0 ? { usageBilledTextNodeCount } : {}),
          };
          const estimatedCostFormatted = formatQuoteUsd(baselineCostUsd);
          const retakeCapFormatted = formatQuoteUsd(retakeCapUsd);
          const isTokenBilledOnly = usageBilledTextNodeCount > 0 && baselineCostUsd === 0;
          const estimateOnly = params.estimateOnly === true;
          const editorOnly = quote.editorOnly === true;
          const alreadyCovered = quote.alreadyCovered === true;
          const confirmationRequired = !editorOnly && !estimateOnly && !alreadyCovered;
          const activeCount = quote.activeNodeIds?.length ?? 0;
          const completedCount = quote.completedNodeIds?.length ?? 0;
          const editorIds = quote.editorNodeIds ?? [];
          const readyEditors = quote.readyEditorNodeIds ?? [];
          const pricingDisplayNote = isTokenBilledOnly
            ? `These ${usageBilledTextNodeCount} text/script node(s) are billed by actual LLM token usage (not fixed upfront media pricing). Do not call them $0.00 or free; state that they are billed by actual token usage.`
            : usageBilledTextNodeCount > 0
              ? `Always report costs to the user in two-decimal USD (estimated ${estimatedCostFormatted}${retakeCapUsd > 0 ? `, retake cap up to ${retakeCapFormatted}` : ''}), never raw credits integers; also note that ${usageBilledTextNodeCount} text/script node(s) are billed separately by actual token usage.`
              : `Always report costs to the user in two-decimal USD (estimated ${estimatedCostFormatted}${retakeCapUsd > 0 ? `, retake cap up to ${retakeCapFormatted}` : ''}), never raw credits integers.`;
          const advisory = editorOnly
            ? `Editor stitch node(s) (${editorIds.join(', ') || 'editor'}) run at $0.00 (no media generation charge) and require no quote confirmation. Call stage_produce with params.subAction="stitch" (without quoteId) to start stitching directly.`
            : alreadyCovered
              ? `All ${quote.pricedNodeIds?.length ?? 0} quoted node(s) are already covered (${activeCount} running/queued, ${completedCount} completed). No confirmation card was emitted; do NOT ask the user to confirm again.${readyEditors.length > 0 ? ` Ready editor node(s) (${readyEditors.join(', ')}) can be stitched directly at $0.00 via stage_produce with params.subAction="stitch" (no quoteId required).` : ''}`
              : estimateOnly
                ? `Read-only USD cost estimate (estimateOnly=true; ${isTokenBilledOnly ? 'billed by actual token usage' : estimatedCostFormatted}). No confirmation card was emitted.`
                : undefined;
          return {
            workId: projectId,
            result: {
              studio: 'tv',
              action: 'stage_produce',
              dryRun: true,
              confirmationRequired,
              ...(editorOnly ? { zeroCredit: true, editorOnly: true, costCredits: '0', costUsd: 0, costUsdFormatted: '$0.00', editorNodeIds: editorIds } : {}),
              ...(alreadyCovered ? { alreadyCovered: true } : {}),
              ...(readyEditors.length > 0 ? { readyEditorNodeIds: readyEditors } : {}),
              ...(estimateOnly ? { estimateOnly: true } : {}),
              ...(advisory ? { advisory } : {}),
              queuedJobs: 0,
              retakeCapPercent: 100 / TV_RETAKE_CAP_DIVISOR,
              quote,
              estimatedCostUsd: baselineCostUsd,
              estimatedCostFormatted: isTokenBilledOnly ? 'Billed by actual token usage' : estimatedCostFormatted,
              retakeCapUsd,
              retakeCapFormatted,
              ...(usageBilledTextNodeCount > 0 ? { usageBilledTextNodeCount } : {}),
              pricingDisplayNote,
            },
          };
        }

        const quoteId = typeof params.quoteId === 'string' ? params.quoteId.trim() : '';

        // OPEND-8760 + OPEND-8745: Evaluate missing quoteId BEFORE requiring paid-only expectedRevision/canvasId/requestId.
        // Only verified 100% pure editor nodes (or explicit stitch intent targeting pure editors) may dispatch
        // directly at 0 credits via port.stitchEditor; ANY billable/mixed/disguised node hard-fails with 409 QUOTE_CONFIRMATION_REQUIRED.
        if (!quoteId) {
          if (isRetakeAction) {
            throw new CloudError(
              'FORBIDDEN',
              'QUOTE_CONFIRMATION_REQUIRED: Retakes require a human-confirmed quoteId. Call stage_produce with dryRun=true first to surface the USD quote card.',
              {
                status: 409,
                applied: false,
                details: { legacyCode: 'QUOTE_CONFIRMATION_REQUIRED', queuedJobs: 0 },
              },
            );
          }

          const requestedExecutionIds = nodeIds ?? (nodeId ? [nodeId] : undefined);
          if (!explicitStitchIntent && !requestedExecutionIds) {
            throw new CloudError(
              'FORBIDDEN',
              'QUOTE_CONFIRMATION_REQUIRED: Paid TV production requires a human-confirmed quoteId. Call stage_produce with dryRun=true first to surface the USD quote card, or pass subAction="stitch" for free ($0.00) editor stitching.',
              {
                status: 409,
                applied: false,
                details: { legacyCode: 'QUOTE_CONFIRMATION_REQUIRED', queuedJobs: 0 },
              },
            );
          }

          requireTvScopes(auth, ['projects:write']);
          const port = requireTvPort(tvPort);
          const hasExplicitRev =
            (typeof params.expectedRevision === 'string' && params.expectedRevision.trim().length > 0)
            || (typeof params.expectedRevision === 'number' && Number.isFinite(params.expectedRevision));
          const requestedRevision = hasExplicitRev ? assertTvRevision(params.expectedRevision) : undefined;

          const liveCanvas = await port.getCanvas(actor, { projectId, ...(canvasId ? { canvasId } : {}) });
          if (!canvasId) canvasId = liveCanvas.canvasId;
          const stitchRevision = assertTvRevision(liveCanvas.revision);
          if (requestedRevision && stitchRevision !== requestedRevision) {
            throw new CloudError(
              'VERSION_CONFLICT',
              `REVISION_CONFLICT: Canvas revision changed (expected ${requestedRevision}, actual ${stitchRevision}). Refresh canvas state before stitching.`,
              {
                status: 409,
                applied: false,
                details: {
                  legacyCode: 'REVISION_CONFLICT',
                  expectedRevision: requestedRevision,
                  currentRevision: stitchRevision,
                  queuedJobs: 0,
                },
              },
            );
          }

          const nodesById = new Map((liveCanvas.graph?.nodes ?? []).map(n => [n.id, n]));
          let verifiedEditorIds: string[] | undefined;
          if (requestedExecutionIds && requestedExecutionIds.length > 0) {
            const missingIds: string[] = [];
            const billableIds: string[] = [];
            const nonEditorIds: string[] = [];
            for (const id of requestedExecutionIds) {
              const found = nodesById.get(id);
              if (!found) {
                missingIds.push(id);
              } else if (isBillableOrMediaTvNode(found)) {
                billableIds.push(id);
              } else if (!isStrictPureEditorTvNode(found)) {
                nonEditorIds.push(id);
              }
            }
            if (billableIds.length > 0) {
              throw new CloudError(
                'FORBIDDEN',
                `QUOTE_CONFIRMATION_REQUIRED: Paid or billable node(s) (${billableIds.join(', ')}) cannot bypass quote confirmation via 0-credit stitch. Call stage_produce with dryRun=true first to surface the credit quote card.`,
                {
                  status: 409,
                  applied: false,
                  details: { legacyCode: 'QUOTE_CONFIRMATION_REQUIRED', billableNodeIds: billableIds, queuedJobs: 0 },
                },
              );
            }
            if (missingIds.length > 0) {
              if (!explicitStitchIntent) {
                throw new CloudError(
                  'FORBIDDEN',
                  'QUOTE_CONFIRMATION_REQUIRED: Paid TV production requires a human-confirmed quoteId.',
                  {
                    status: 409,
                    applied: false,
                    details: { legacyCode: 'QUOTE_CONFIRMATION_REQUIRED', queuedJobs: 0 },
                  },
                );
              }
              throw new CloudError(
                'NOT_FOUND',
                `EDITOR_NODE_NOT_FOUND: Requested stitch target node(s) not found on canvas "${canvasId}": ${missingIds.join(', ')}.`,
                {
                  status: 404,
                  applied: false,
                  details: { legacyCode: 'EDITOR_NODE_NOT_FOUND', missingNodeIds: missingIds, queuedJobs: 0 },
                },
              );
            }
            if (nonEditorIds.length > 0) {
              if (!explicitStitchIntent) {
                throw new CloudError(
                  'FORBIDDEN',
                  'QUOTE_CONFIRMATION_REQUIRED: Paid TV production requires a human-confirmed quoteId.',
                  {
                    status: 409,
                    applied: false,
                    details: { legacyCode: 'QUOTE_CONFIRMATION_REQUIRED', queuedJobs: 0 },
                  },
                );
              }
              throw new CloudError(
                'INVALID_ARGUMENT',
                `INVALID_STITCH_TARGET: Node(s) ${nonEditorIds.join(', ')} are not pure editor nodes and cannot be stitched directly.`,
                {
                  status: 400,
                  applied: false,
                  details: { legacyCode: 'INVALID_STITCH_TARGET', invalidNodeIds: nonEditorIds, queuedJobs: 0 },
                },
              );
            }
            verifiedEditorIds = requestedExecutionIds;
          }

          if (!port.stitchEditor) {
            throw new CloudError(
              'SERVICE_UNAVAILABLE',
              'TV zero-credit editor stitch service is unavailable.',
              { status: 503, applied: false, details: { legacyCode: 'MEDIA_WORKER_UNAVAILABLE', queuedJobs: 0 } },
            );
          }

          const editorTimeline = isPlainRecord(params.editorTimeline)
            ? params.editorTimeline
            : isPlainRecord(params.timeline)
              ? params.timeline
              : undefined;
          const packaging = isPlainRecord(params.packaging) ? params.packaging : undefined;
          const stitchRes = await port.stitchEditor(actor, {
            ...(requestId ? { requestId } : {}),
            workspaceId: actor.workspaceId,
            ...(actor.workspaceType ? { workspaceType: actor.workspaceType } : {}),
            memberId: actor.memberId,
            role: actor.role,
            projectId,
            canvasId,
            expectedRevision: stitchRevision,
            ...(verifiedEditorIds && verifiedEditorIds.length === 1
              ? { nodeId: verifiedEditorIds[0] }
              : verifiedEditorIds && verifiedEditorIds.length > 1
                ? { nodeIds: verifiedEditorIds }
                : {}),
            ...(editorTimeline ? { editorTimeline } : {}),
            ...(packaging ? { packaging } : {}),
            ...(Array.isArray(params.subtitles) ? { subtitles: params.subtitles as TvInternalEditorStitchRequest['subtitles'] } : {}),
            ...(typeof params.subtitlesSrt === 'string' ? { subtitlesSrt: params.subtitlesSrt } : {}),
            ...(typeof params.burnSubtitles === 'boolean' ? { burnSubtitles: params.burnSubtitles } : {}),
            ...(typeof params.keepClipAudio === 'boolean' ? { keepClipAudio: params.keepClipAudio } : {}),
            ...(typeof params.fps === 'number' && Number.isFinite(params.fps) ? { fps: params.fps } : {}),
          });
          const resolvedEditorIds = stitchRes.editorNodeIds ?? (stitchRes.nodeId ? [stitchRes.nodeId] : []);
          const resolvedJobIds = stitchRes.jobIds ?? (stitchRes.jobId ? [stitchRes.jobId] : []);
          return {
            workId: projectId,
            result: {
              ...stitchRes,
              studio: 'tv',
              action: 'stage_produce',
              subAction: 'stitch',
              dryRun: false,
              stage: 'stitch',
              zeroCredit: true,
              costCredits: '0',
              confirmationRequired: false,
              executedRunId: stitchRes.executedRunId ?? stitchRes.runId,
              editorNodeIds: resolvedEditorIds,
              jobIds: resolvedJobIds,
              embedPath: stitchRes.embedPath || buildTvEmbedPath(stitchRes.projectId, stitchRes.canvasId),
            },
          };
        }

        const expectedRevision = assertTvRevision(params.expectedRevision);
        if (!canvasId) {
          throw new ToolInputError('params.canvasId is required for paid stage_produce execution.', 'canvasId', 'missing');
        }

        // Paid execution path: strictly requires write scopes + media:generate + human-confirmed quoteId bound to live canvas fingerprint!
        requireTvScopes(auth, ['projects:write', 'media:generate']);
        if (!requestId) {
          throw new ToolInputError('requestId is required for paid stage_produce execution.', 'requestId', 'missing');
        }

        const port = requireTvPort(tvPort);
        const [liveCanvas, liveQuote] = await Promise.all([
          port.getCanvas(actor, { projectId, canvasId }),
          port.getQuoteStatus(actor, { projectId, quoteId }),
        ]);

        if (!liveQuote || liveQuote.confirmed !== true) {
          throw new CloudError(
            'FORBIDDEN',
            'QUOTE_CONFIRMATION_REQUIRED: Quote has not been confirmed by a human user.',
            {
              status: 409,
              applied: false,
              details: { legacyCode: 'QUOTE_CONFIRMATION_REQUIRED', quoteId, queuedJobs: 0 },
            },
          );
        }

        if (liveQuote.revoked === true) {
          throw new CloudError('FORBIDDEN', 'QUOTE_REVOKED: This quote confirmation was revoked.', {
            status: 409,
            applied: false,
            details: { legacyCode: 'QUOTE_REVOKED', quoteId, queuedJobs: 0 },
          });
        }

        if (liveQuote.expired === true || (liveQuote.expiresAt && Date.parse(liveQuote.expiresAt) <= Date.now())) {
          throw new CloudError('VERSION_CONFLICT', 'QUOTE_EXPIRED: Quote confirmation has expired; request a fresh quote.', {
            status: 409,
            applied: false,
            details: { legacyCode: 'QUOTE_EXPIRED', quoteId, queuedJobs: 0 },
          });
        }

        const isRetake = subAction === 'retake' || stage === 'retake';
        const targetNodeId = typeof params.targetNodeId === 'string' && params.targetNodeId.trim()
          ? params.targetNodeId.trim()
          : nodeId;
        if (isRetake && !targetNodeId) {
          throw new ToolInputError('params.targetNodeId (or params.nodeId) is required for retake.', 'targetNodeId', 'missing');
        }
        const confirmedScopeIds = Array.isArray(liveQuote.nodeIds) && liveQuote.nodeIds.length > 0
          ? liveQuote.nodeIds
          : parseQuoteNodeScopeIds(liveQuote.nodeId);
        if (isRetake && confirmedScopeIds && targetNodeId && !confirmedScopeIds.includes(targetNodeId)) {
          throw new CloudError(
            'INVALID_ARGUMENT',
            `INVALID_RETAKE: targetNodeId "${targetNodeId}" is outside the confirmed quote scope (${confirmedScopeIds.join(', ')}).`,
            {
              status: 400,
              applied: false,
              details: { legacyCode: 'INVALID_RETAKE', targetNodeId, confirmedScopeIds, queuedJobs: 0 },
            },
          );
        }

        const canvasNodes = liveCanvas.graph?.nodes ?? [];
        const nodeById = new Map(canvasNodes.map(n => [n.id, n]));
        const allPricedIds = canvasNodes
          .filter(isGeneratablePricedTvNode)
          .map(n => n.id);
        const filteredExecutionNodeIds =
          nodeIds !== undefined
            ? (() => {
                const remaining = nodeIds.filter(id => {
                  const found = nodeById.get(id);
                  return !(found && isNonBillableQuotedTvNode(found));
                });
                return remaining.length > 0 ? remaining : nodeIds;
              })()
            : undefined;
        // Only preview defaults to stage-default. Paid execution binds omitted selectors to the
        // confirmed batch and scope, including legacy "subset:..." scopes. Retakes use the batch scope.
        if (requestedBatchId === undefined && (rawBatchId !== undefined || params.stage !== undefined)) {
          throw new ToolInputError('Supply a valid batchId or stage, or omit both to use the confirmed batch.', 'batchId', 'invalid_format');
        }
        const batchId = requestedBatchId ?? liveQuote.batchId;
        const confirmedQuoteScope =
          Array.isArray(liveQuote.nodeIds) && liveQuote.nodeIds.length > 0
            ? canonicalQuoteNodeScope(undefined, liveQuote.nodeIds, allPricedIds)
            : liveQuote.nodeId;
        // On retakes nodeId can name the target, but explicit nodeIds still select the quoted batch.
        const scopeNodeId = isRetake ? undefined : nodeId;
        const quoteScope = scopeNodeId === undefined && nodeIds === undefined
          ? confirmedQuoteScope
          : canonicalQuoteNodeScope(scopeNodeId, isRetake ? nodeIds : filteredExecutionNodeIds, allPricedIds);
        const expectedFingerprint = computeTvQuoteFingerprint({
          projectId,
          canvasId,
          expectedRevision,
          batchId,
          ...(quoteScope ? { nodeId: quoteScope } : {}),
          graph: liveCanvas.graph,
          ...(typeof liveCanvas.rawGraphText === 'string' ? { rawGraphText: liveCanvas.rawGraphText } : {}),
        });

        const mismatches: string[] = [];
        if (liveQuote.canvasId !== canvasId) mismatches.push('canvasId');
        if (liveQuote.expectedRevision !== expectedRevision || liveCanvas.revision !== expectedRevision) {
          mismatches.push('expectedRevision');
        }
        if (liveQuote.batchId !== batchId) mismatches.push('batchId');
        if (quoteScope !== confirmedQuoteScope) mismatches.push('nodeIds');
        if (liveQuote.inputFingerprint !== expectedFingerprint && !mismatches.length) {
          mismatches.push('canvas_inputs');
        }
        if (mismatches.length) {
          throw new CloudError(
            'VERSION_CONFLICT',
            `QUOTE_FINGERPRINT_MISMATCH: Confirmed quote differs on ${mismatches.join(', ')}. Check the confirmed parameters or request a new quote before spending credits.`,
            {
              status: 409,
              applied: false,
              details: {
                legacyCode: 'QUOTE_FINGERPRINT_MISMATCH',
                mismatches,
                expectedRevision,
                currentRevision: liveCanvas.revision,
                confirmedRevision: liveQuote.expectedRevision,
                quoteId,
                expectedFingerprint,
                confirmedFingerprint: liveQuote.inputFingerprint,
                queuedJobs: 0,
              },
            },
          );
        }

        if (isRetake && targetNodeId) {
          const targetNode = (liveCanvas.graph?.nodes ?? []).find(n => n.id === targetNodeId);
          if (!targetNode || typeof targetNode.data?.model !== 'string' || !targetNode.data.model.trim()) {
            throw new ToolInputError(
              `INVALID_RETAKE: targetNodeId "${targetNodeId}" is not a priced model node in the confirmed canvas batch.`,
              'targetNodeId',
              'invalid_combination',
            );
          }
          const baselineCost = parseNonNegativeBigInt(liveQuote.baselineCost, 'baselineCost');
          const reservedCost = parseNonNegativeBigInt(liveQuote.reservedCost ?? '0', 'reservedCost');
          const retakeCap = baselineCost / BigInt(TV_RETAKE_CAP_DIVISOR);
          const remainingBudget = retakeCap > reservedCost ? retakeCap - reservedCost : 0n;
          if (remainingBudget <= 0n) {
            const baselineCostUsd = creditsToUsd(baselineCost);
            const retakeCapUsd = creditsToUsd(retakeCap);
            const reservedCostUsd = creditsToUsd(reservedCost);
            throw new CloudError(
              'VERSION_CONFLICT',
              `RETAKE_BUDGET_EXCEEDED: Retake budget is exhausted (${formatQuoteUsd(reservedCostUsd)} of ${formatQuoteUsd(retakeCapUsd)} reserved). Request a new quote confirmation.`,
              {
                status: 409,
                applied: false,
                details: {
                  legacyCode: 'RETAKE_BUDGET_EXCEEDED',
                  baselineCost: String(baselineCost),
                  baselineCostUsd,
                  retakeCap: String(retakeCap),
                  retakeCapUsd,
                  reservedCost: String(reservedCost),
                  reservedCostUsd,
                  remainingBudget: '0',
                  remainingBudgetUsd: 0,
                  queuedJobs: 0,
                },
              },
            );
          }
        }

        const effectiveStage = isRetake
          ? ('retake' as const)
          : stage
            ? stage
            : subAction === 'stitch'
              ? ('stitch' as const)
              : undefined;

        // Never send internal "subset:..." strings in external request `nodeId`; pass explicit `nodeIds` instead.
        const produceNodeId =
          quoteScope && !quoteScope.startsWith(TV_QUOTE_SUBSET_PREFIX)
            ? quoteScope
            : undefined;
        const produceNodeIds =
          quoteScope?.startsWith(TV_QUOTE_SUBSET_PREFIX)
            ? parseQuoteNodeScopeIds(quoteScope)
            : !produceNodeId && !isRetake && filteredExecutionNodeIds && filteredExecutionNodeIds.length > 0
              ? filteredExecutionNodeIds
              : undefined;

        const executed = await port.executeStageProduce(actor, {
          requestId,
          workspaceId: actor.workspaceId,
          memberId: actor.memberId,
          role: actor.role,
          projectId,
          canvasId,
          expectedRevision,
          batchId,
          quoteId,
          ...(effectiveStage ? { stage: effectiveStage } : {}),
          ...(produceNodeId ? { nodeId: produceNodeId } : {}),
          ...(produceNodeIds ? { nodeIds: produceNodeIds } : {}),
          ...(targetNodeId && isRetake ? { targetNodeId } : {}),
        });
        return {
          workId: projectId,
          result: {
            studio: 'tv',
            action: 'stage_produce',
            dryRun: false,
            ...executed,
          },
        };
      }

      if (action === 'adapt_drama') {
        const subAction = typeof params.subAction === 'string' ? params.subAction.trim().toLowerCase() : 'analyze';
        const isRead = ['get', 'list', 'status'].includes(subAction);
        requireTvScopes(auth, [isRead ? 'projects:read' : 'projects:write']);
        const pilotIdentity = auth.authMethod === 'pilot_turn' && auth.pilotTurn?.chatId?.trim()
          && auth.pilotTurn.turnId?.trim() && auth.authUserId?.trim() && auth.appUserId?.trim()
          ? { authUserId: auth.authUserId, appUserId: auth.appUserId, turnId: auth.pilotTurn.turnId }
          : undefined;
        const adaptActor = pilotIdentity ? { ...actor, pilotIdentity } : actor;
        const input = { ...params };
        assertUploadedAdaptationSource(input, rawArgs);

        const port = requireTvPort(tvPort);
        if (!port.adaptDrama) {
          throw new CloudError('SERVICE_UNAVAILABLE', 'TV drama adaptation service is unavailable.', { status: 503, applied: false });
        }
        if (subAction === 'analyze') {
          const sources = [input.storyText, input.blobSha256, input.uploadId];
          if (sources.filter(value => typeof value === 'string' && value.trim()).length !== 1) {
            throw new ToolInputError('Provide one storyText, blobSha256 or uploadId.', 'params', 'invalid_format');
          }
          if (input.blobSha256 !== undefined) {
            requireTvScopes(auth, ['assets:read']);
            if (typeof input.blobSha256 !== 'string' || !TV_ASSET_SHA256_RE.test(input.blobSha256)) {
              throw new ToolInputError('Invalid staged video digest.', 'params.blobSha256', 'invalid_format');
            }
          }
          if (input.uploadId !== undefined) {
            requireTvScopes(auth, ['assets:read', 'assets:write', 'projects:write']);
            if (!pilotIdentity || !options.readChatUploadBytes || !port.ingestAdaptSource) {
              throw new CloudError('FORBIDDEN', 'A verified Pilot conversation is required for video uploads.', { status: 403, applied: false });
            }
            if (typeof input.uploadId !== 'string' || !input.uploadId.trim() || input.uploadId.length > 128) {
              throw new ToolInputError('Invalid uploadId.', 'params.uploadId', 'invalid_format');
            }
            const maxBytes = 50 * 1024 * 1024;
            const video = await options.readChatUploadBytes(auth, { uploadId: input.uploadId.trim(), maxBytes });
            if (!video.mimeType.startsWith('video/') || !video.bytes.length || video.bytes.length > maxBytes) {
              throw new ToolInputError('Attach a video up to 50 MiB, or use TV upload for larger files.', 'params.uploadId', 'invalid_format');
            }
            const expectedSha256 = createHash('sha256').update(video.bytes).digest('hex');
            const stored = await port.ingestAdaptSource(adaptActor, { bytes: video.bytes, mimeType: video.mimeType, expectedSha256 });
            if (stored.blobSha256 !== expectedSha256) {
              throw new CloudError('SERVICE_UNAVAILABLE', 'Uploaded video digest mismatch.', { status: 502, applied: false });
            }
            delete input.uploadId;
            input.blobSha256 = expectedSha256;
          }
        }

        const request = { ...(projectId ? { projectId } : {}), subAction, params: input };
        const deadline = Date.now() + (subAction === 'status' && typeof input.waitMs === 'number'
          ? Math.min(10000, Math.max(0, input.waitMs)) : 0);
        let adapted = await port.adaptDrama(adaptActor, request);
        while ((adapted.status === 'queued' || adapted.status === 'running') && Date.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, Math.min(2000, deadline - Date.now())));
          adapted = await port.adaptDrama(adaptActor, request);
        }
        const workflow = isPlainRecord(adapted.workflow) ? adapted.workflow : adapted;
        const workId = typeof workflow.projectId === 'string' ? workflow.projectId : undefined;
        const canvasId = typeof workflow.canvasId === 'string' ? workflow.canvasId : undefined;
        const phase = workId && canvasId ? 'workflow' : adapted.draft ? 'draft' : adapted.analysis ? 'analysis' : undefined;
        const script = phase === 'workflow' ? workflow : isPlainRecord(adapted.draft) ? adapted.draft : undefined;
        const durations = Array.isArray(script?.shots)
          ? script.shots.map(shot => isPlainRecord(shot) ? shot.durationSec : undefined)
          : [];
        const savedDurationSec = durations.length && durations.every((n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0)
          ? durations.reduce((total, seconds) => total + seconds, 0) : undefined;
        const suggestions = phase === 'analysis' && isPlainRecord(adapted.analysis) ? adapted.analysis.suggestions : undefined;
        // Preserve card positions, even when a legacy suggestion has no usable ID.
        const directionOrder = Array.isArray(suggestions) ? suggestions.map(item =>
          isPlainRecord(item) && typeof item.id === 'string' && /^[\w-]{1,128}$/.test(item.id) ? item.id : '',
        ).join(',') : undefined;
        // Pilot clips large tool responses into plain text. Return a bounded
        // receipt for the saved canvas so the gateway can verify both IDs.
        // Leave get, draft review and non-Pilot API responses intact.
        const canvasReceipt = pilotIdentity && subAction === 'build_workflow' && adapted.status === 'succeeded' &&
          isPlainRecord(adapted.workflow) && workId && canvasId ? {
            projectId: workId, canvasId, revision: workflow.revision,
            adaptedTitle: typeof workflow.adaptedTitle === 'string' ? workflow.adaptedTitle.slice(0, 256) : undefined,
            nodeCount: workflow.nodeCount, edgeCount: workflow.edgeCount, shotCount: durations.length,
            aspectRatio: workflow.aspectRatio, videoModel: workflow.videoModel,
          } : undefined;
        // Timeline previews are clipped. Put the identifiers before the potentially long screenplay.
        return {
          workId: workId || projectId || undefined,
          result: {
            studio: 'tv', action, subAction,
            analysisId: adapted.analysisId ?? input.analysisId,
            runId: adapted.runId ?? adapted.activeRunId ?? input.runId,
            jobId: adapted.jobId, kind: adapted.kind, status: adapted.status, phase,
            revision: script?.revision,
            savedDurationSec, directionOrder,
            ...(directionOrder && {
              nextStep: 'The direction card already lists the saved options. Honor the current user selection without asking again. For a numeric reply use the corresponding suggestionId in directionOrder (one-based). Ask for a choice only if still needed. Do not repeat, reorder, rename or add options.',
            }),
            ...(phase === 'draft' && adapted.status === 'succeeded' && {
              nextStep: 'Review the saved shots and savedDurationSec. Do not offer durations above the targetDurationSec schema maximum of 60 seconds per episode. After approval call build_workflow with expectedDraftRevision set to this revision.',
            }),
            ...(workId && canvasId ? { projectId: workId, canvasId, embedPath: buildTvEmbedPath(workId, canvasId) } : {}),
            ...adapted,
            ...(canvasReceipt && { workflow: canvasReceipt }),
            ...(pilotIdentity && pendingTvAdaptation(adapted) && {
              background: true,
              nextStep: TV_BACKGROUND_GUIDANCE,
            }),
            ...(adapted.status === 'failed' && {
              nextStep: (adapted.errorCode === 'ADAPT_DIALOGUE_TIMING_CONFLICT'
                ? 'The dialogue did not fit its available time before a cut. Offer to shorten dialogue or change the timing. '
                : adapted.errorCode === 'ADAPT_OUTPUT_TRUNCATED'
                  ? 'The model stopped before returning the full result. No partial output was accepted. '
                  : 'Explain the failed step and offer a next action. ') +
                (pilotIdentity && subAction === 'status' && adapted.kind === 'adapt_draft_script'
                  ? 'Do not poll, resubmit automatically, or switch directions. Only if the current user explicitly requests a retry of this earlier failed draft, retry draft_script once with the saved selection and requested duration without asking again. Otherwise stop.'
                  : 'Stop here. Do not poll, resubmit, or switch directions in this turn. Wait for a new user request.'),
            }),
          },
        };
      }

      if (action === 'sculta_3d') {
        const subAction = typeof params.subAction === 'string' ? params.subAction.trim().toLowerCase() : 'render_views';
        const isRead = subAction === 'health';
        requireTvScopes(auth, [isRead ? 'projects:read' : 'projects:write']);
        if (!projectId && !isRead) {
          throw new ToolInputError('projectId is required for sculta_3d.', 'projectId', 'missing');
        }
        const port = requireTvPort(tvPort);
        if (!port.sculta3d) {
          throw new CloudError('SERVICE_UNAVAILABLE', 'TV Sculta 3D blocking service is unavailable.', { status: 503, applied: false });
        }
        const rendered = await port.sculta3d(actor, {
          ...(projectId ? { projectId } : {}),
          subAction,
          params,
        });
        return {
          workId: projectId || undefined,
          result: { studio: 'tv', action: 'sculta_3d', subAction, ...rendered },
        };
      }

      if (action === 'interactive_story') {
        const rawSubAction =
          typeof params.subAction === 'string' && params.subAction.trim()
            ? params.subAction.trim().toLowerCase()
            : '';
        const rawMode =
          typeof params.mode === 'string' && params.mode.trim()
            ? params.mode.trim().toLowerCase()
            : '';
        let subAction = rawSubAction;
        let consumedModeAsSubAction = false;
        if (!subAction) {
          if (TV_INTERACTIVE_SUB_ACTIONS.has(rawMode)) {
            subAction = rawMode;
            consumedModeAsSubAction = true;
          } else if (rawMode === 'template' || rawMode === 'blank' || rawMode === 'script') {
            subAction = 'create';
          } else if (isPlainRecord(params.story) || Array.isArray(params.nodes)) {
            subAction = typeof params.storyId === 'string' && params.storyId.trim() ? 'replace' : 'create';
          } else {
            subAction = 'get';
          }
        }
        if (!TV_INTERACTIVE_SUB_ACTIONS.has(subAction)) {
          throw new ToolInputError(
            `Unsupported interactive_story subAction "${subAction}". Use get, list, create, replace, update, link_node, or import_canvas. ${TV_INTERACTIVE_CREATE_HINT}`,
            'subAction',
            'invalid_enum',
          );
        }
        if (typeof params.aspectRatio === 'string' && !TV_INTERACTIVE_ASPECT_RATIOS.has(params.aspectRatio)) {
          throw new ToolInputError(
            `Interactive story aspectRatio must be "9:16" or "16:9" (received "${params.aspectRatio}").`,
            'aspectRatio',
            'invalid_enum',
          );
        }
        const isRead = subAction === 'get' || subAction === 'list';
        requireTvScopes(auth, [isRead ? 'projects:read' : 'projects:write']);
        if (!projectId) {
          throw new ToolInputError('projectId is required for interactive_story.', 'projectId', 'missing');
        }
        const port = requireTvPort(tvPort);
        if (subAction === 'get') {
          if (!port.getInteractiveStory) {
            throw new CloudError('SERVICE_UNAVAILABLE', 'TV interactive story read service is unavailable.', { status: 503, applied: false });
          }
          const storyId = typeof params.storyId === 'string' && params.storyId.trim() ? params.storyId.trim() : undefined;
          const story = await port.getInteractiveStory(actor, { projectId, ...(storyId ? { storyId } : {}) });
          if (!story) {
            throw new CloudError(
              'NOT_FOUND',
              `Interactive story not found for TV project "${projectId}". To create one, pass params.subAction="create". ${TV_INTERACTIVE_CREATE_HINT}`,
              { status: 404, applied: false },
            );
          }
          return {
            workId: projectId,
            result: { studio: 'tv', action: 'interactive_story', subAction: 'get', story },
          };
        }
        if (subAction === 'list') {
          if (port.listInteractiveStories) {
            const listed = await port.listInteractiveStories(actor, { projectId });
            return {
              workId: projectId,
              result: { studio: 'tv', action: 'interactive_story', subAction: 'list', stories: listed.stories },
            };
          }
          if (port.getInteractiveStory) {
            const story = await port.getInteractiveStory(actor, { projectId });
            return {
              workId: projectId,
              result: { studio: 'tv', action: 'interactive_story', subAction: 'list', stories: story ? [story] : [] },
            };
          }
          throw new CloudError('SERVICE_UNAVAILABLE', 'TV interactive story read service is unavailable.', { status: 503, applied: false });
        }
        if (!port.interactiveStory) {
          throw new CloudError('SERVICE_UNAVAILABLE', 'TV interactive story service is unavailable.', { status: 503, applied: false });
        }
        const baseParams: Args = consumedModeAsSubAction
          ? Object.fromEntries(Object.entries(params).filter(([k]) => k !== 'mode'))
          : params;
        const forwardedParams: Args =
          typeof baseParams.canvasId !== 'string' && typeof rawArgs.canvasId === 'string' && rawArgs.canvasId.trim()
            ? { ...baseParams, canvasId: rawArgs.canvasId.trim() }
            : baseParams;
        const storyResult = await port.interactiveStory(actor, { projectId, subAction, params: forwardedParams });
        // Check the persisted revision, not the input patch or a later read. Keep drafts editable.
        const audit = isPlainRecord(storyResult.story) && Array.isArray(storyResult.story.nodes)
          ? runTvInteractiveAudit(storyResult.story as unknown as TvInternalInteractiveStoryGraph)
          : undefined;
        const rawStoryId =
          typeof storyResult.storyId === 'string' && storyResult.storyId.trim()
            ? storyResult.storyId.trim()
            : isPlainRecord(storyResult.story) && typeof storyResult.story.id === 'string' && storyResult.story.id.trim()
              ? storyResult.story.id.trim()
              : undefined;
        const validStoryId = readValidTvInteractiveStoryId(rawStoryId);
        const storyCanvasId =
          typeof storyResult.canvasId === 'string' && storyResult.canvasId.trim()
            ? storyResult.canvasId.trim()
            : isPlainRecord(storyResult.story) && typeof storyResult.story.sourceCanvasId === 'string' && storyResult.story.sourceCanvasId.trim()
              ? storyResult.story.sourceCanvasId.trim()
              : undefined;
        const storyRevision =
          isPlainRecord(storyResult.story) && typeof storyResult.story.revision === 'string' && storyResult.story.revision.trim()
            ? storyResult.story.revision.trim()
            : undefined;
        const embedPath = validStoryId
          ? buildTvInteractiveEmbedPath(projectId, {
              storyId: validStoryId,
              ...(storyCanvasId ? { canvasId: storyCanvasId } : {}),
              ...(storyRevision ? { revision: storyRevision } : {}),
            })
          : undefined;
        return {
          workId: projectId,
          result: {
            studio: 'tv',
            action: 'interactive_story',
            subAction,
            ...storyResult,
            ...(audit ? { audit: {
              passed: audit.passed,
              summary: audit.summary,
              issues: audit.issues.filter(issue => issue.severity === 'error').slice(0, 5),
            } } : {}),
            ...(embedPath ? { embedPath } : {}),
          },
        };
      }

      throw new ToolInputError(
        `Unsupported studio action "${action}" for studio="tv". Expected one of: canvas_author, bind_node_asset, stage_produce, adapt_drama, sculta_3d, interactive_story.`,
        'action',
        'invalid_enum',
      );
    }

    case 'opendesign_job_read': {
      requireTvScopes(auth, ['projects:read']);
      const port = requireTvPort(tvPort);
      const action = String(rawArgs.action ?? 'list');
      const projectId = typeof rawArgs.projectId === 'string' && rawArgs.projectId.trim() ? rawArgs.projectId.trim() : undefined;
      if (action === 'status') {
        const jobId = typeof rawArgs.jobId === 'string' ? rawArgs.jobId.trim() : '';
        if (!jobId) throw new ToolInputError('jobId is required for opendesign_job_read(studio="tv", action="status").', 'jobId', 'missing');
        if (!port.getJob) throw new CloudError('SERVICE_UNAVAILABLE', 'TV job inspection is unavailable.', { status: 503, applied: false });
        const job = await port.getJob(actor, { ...(projectId ? { projectId } : {}), jobId });
        if (!job) throw new CloudError('NOT_FOUND', `TV job "${jobId}" not found.`, { status: 404, applied: false });
        return { workId: projectId ?? job.projectId, result: { studio: 'tv', kind: 'tv_production', job } };
      }
      if (action === 'list') {
        if (!port.listJobs) throw new CloudError('SERVICE_UNAVAILABLE', 'TV job listing is unavailable.', { status: 503, applied: false });
        const listed = await port.listJobs(actor, {
          ...(projectId ? { projectId } : {}),
          ...(typeof rawArgs.limit === 'number' ? { limit: rawArgs.limit } : {}),
        });
        return { workId: projectId, result: { studio: 'tv', kind: 'tv_production', jobs: listed.jobs } };
      }
      throw new ToolInputError(`Unsupported action "${action}" for opendesign_job_read(studio="tv"). Use "list" or "status".`, 'action', 'invalid_enum');
    }

    case 'opendesign_job_write': {
      requireTvScopes(auth, ['projects:write']);
      const port = requireTvPort(tvPort);
      const action = String(rawArgs.action ?? '');
      if (action !== 'cancel') {
        throw new ToolInputError(`Unsupported action "${action}" for opendesign_job_write(studio="tv"). Use "cancel".`, 'action', 'invalid_enum');
      }
      const jobId = typeof rawArgs.jobId === 'string' ? rawArgs.jobId.trim() : '';
      if (!jobId) throw new ToolInputError('jobId is required for opendesign_job_write(studio="tv", action="cancel").', 'jobId', 'missing');
      if (!port.cancelJob) throw new CloudError('SERVICE_UNAVAILABLE', 'TV job cancellation is unavailable.', { status: 503, applied: false });
      const projectId = typeof rawArgs.projectId === 'string' && rawArgs.projectId.trim() ? rawArgs.projectId.trim() : undefined;
      const requestId = typeof rawArgs.requestId === 'string' && rawArgs.requestId.trim() ? rawArgs.requestId.trim() : undefined;
      const job = await port.cancelJob(actor, {
        ...(projectId ? { projectId } : {}),
        jobId,
        ...(requestId ? { requestId } : {}),
      });
      return { workId: projectId ?? job.projectId, result: { studio: 'tv', kind: 'tv_production', job } };
    }

    default:
      throw new CloudError('NOT_FOUND', `Unsupported TV Studio tool "${name}".`, { status: 404, applied: false });
  }
}

// ---------------------------------------------------------------------------
// Production HTTP Adapter over Contract ② (`/api/internal/opentv/*`)
// ---------------------------------------------------------------------------

export interface HttpPilotTvPortOptions {
  readonly baseUrl: string;
  readonly serviceToken: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}

const TV_ENTITLEMENT_UNAVAILABLE_CODES = new Set([
  'MEDIA_FORBIDDEN', 'TIER_MODEL_NOT_ENTITLED', 'TIER_REQUEST_KIND_NOT_ENTITLED',
  'MODEL_ACCESS_DENIED', 'PLAN_NOT_ENTITLED', 'ACCOUNT_NOT_ENTITLED',
  'PLAN_REQUIRED', 'UPGRADE_REQUIRED', 'ENTITLEMENT_REQUIRED',
  'SIGNUP_GRANT_REQUIRED', 'SIGNUP_GRANT_RESTRICTED', 'SIGNUP_GRANT_UNSUPPORTED_OPERATION',
  'MODEL_UNAVAILABLE',
]);

function hasModelsForAvailableSummaryModality(summary: Args, nodeType: unknown): boolean {
  const mod = typeof nodeType === 'string' ? nodeType.trim().toLowerCase() : '';
  if (mod === 'image') return Array.isArray(summary.image) && summary.image.length > 0;
  if (mod === 'video') return Array.isArray(summary.video) && summary.video.length > 0;
  if (mod === 'audio') {
    const audio = isPlainRecord(summary.audio) ? summary.audio : null;
    if (!audio) return false;
    return (
      (Array.isArray(audio.tts) && audio.tts.length > 0)
      || (Array.isArray(audio.music) && audio.music.length > 0)
      || (Array.isArray(audio.sfx) && audio.sfx.length > 0)
    );
  }
  return false;
}

/**
 * Distinguishes workspace-level model unavailability (no cloud models available for the requested
 * modality — non-retryable, mapped to `CLOUD_MODEL_UNAVAILABLE`) from fixable agent slug/typo
 * errors on an entitled workspace (HTTP 400 with available alternatives, kept as `INVALID_ARGUMENT`).
 */
function isWorkspaceUnavailableCloudModel(status: number, rec: Args): boolean {
  if (status === 403 || rec.retryable === false) return true;
  if (Array.isArray(rec.unavailableModalities) && rec.unavailableModalities.length > 0) return true;
  if (!Array.isArray(rec.invalidNodes) || rec.invalidNodes.length === 0) return true;
  if (!isPlainRecord(rec.availableModels)) return false;
  const available = rec.availableModels;
  return rec.invalidNodes.every(
    (entry) =>
      isPlainRecord(entry)
      && (entry.modalityUnavailable === true || !hasModelsForAvailableSummaryModality(available, entry.nodeType)),
  );
}
const TV_BALANCE_ERROR_CODES = new Set([
  'INSUFFICIENT_BALANCE', 'INSUFFICIENT_CREDITS', 'CREDITS_EXHAUSTED', 'BALANCE_LOW',
  'QUOTA_EXCEEDED', 'BILLING_PAST_DUE', 'SUBSCRIPTION_PAST_DUE', 'PAYMENT_METHOD_REQUIRED',
  'SIGNUP_GRANT_EXHAUSTED', 'SIGNUP_GRANT_EXPIRED', 'SIGNUP_GRANT_INSUFFICIENT', 'SIGNUP_GRANT_UNAVAILABLE',
]);
const TV_RATE_LIMIT_ERROR_CODES = new Set([
  'MEDIA_RATE_LIMITED', 'RATE_LIMITED', 'RATE_LIMIT_EXCEEDED',
  ...CONCURRENCY_GATE_CODE_LIST.map(code => code.toUpperCase()),
  'PROVIDER_CONCURRENCY_EXCEEDED', 'TOO_MANY_REQUESTS',
]);
const TV_SERVICE_UNAVAILABLE_CODES = new Set([
  'CATALOG_UNAVAILABLE', 'MEDIA_UNAVAILABLE', 'MEDIA_UPSTREAM_INVALID', 'MEDIA_UPSTREAM_AUTH_FAILED',
  'INVALID_AMR', 'GENERATION_QUEUE_UNAVAILABLE', 'MEDIA_WORKER_UNAVAILABLE', 'PRICING_UNAVAILABLE',
]);

export function mapInternalTvError(status: number, body: unknown): CloudError {
  const rec = isPlainRecord(body) ? body : {};
  const code = typeof rec.code === 'string' ? rec.code : typeof rec.error === 'string' ? rec.error : 'TV_INTERNAL_ERROR';
  const codeUpper = code.trim().toUpperCase();
  const rawIssues = Array.isArray(rec.issues)
    ? rec.issues
        .filter((i): i is Record<string, unknown> => isPlainRecord(i))
        .map(i => {
          const p = typeof i.path === 'string' && i.path ? `${i.path}: ` : '';
          const m = typeof i.message === 'string' ? i.message : JSON.stringify(i);
          return `${p}${m}`;
        })
        .filter(Boolean)
    : [];
  const message =
    typeof rec.message === 'string' && rec.message.trim()
      ? rec.message
      : rawIssues.length > 0
        ? `${code}: ${rawIssues.join('; ')}`
        : typeof rec.currentRevision === 'string'
          ? `${code}: currentRevision is "${rec.currentRevision}"`
          : code;

  const isModelOrEntitlementUnavailable =
    TV_ENTITLEMENT_UNAVAILABLE_CODES.has(codeUpper)
    || (codeUpper === 'UNAVAILABLE_CLOUD_MODEL' && isWorkspaceUnavailableCloudModel(status, rec));
  const isBalanceRefusal = status === 402 || TV_BALANCE_ERROR_CODES.has(codeUpper);
  const isRateLimited = status === 429 || TV_RATE_LIMIT_ERROR_CODES.has(codeUpper);
  const isServiceUnavailable = TV_SERVICE_UNAVAILABLE_CODES.has(codeUpper);
  const normalizedCode =
    isModelOrEntitlementUnavailable ? 'CLOUD_MODEL_UNAVAILABLE'
      : isBalanceRefusal ? 'INSUFFICIENT_BALANCE'
        : isRateLimited ? 'RATE_LIMITED'
          : isServiceUnavailable ? 'SERVICE_UNAVAILABLE'
            : status === 401 ? 'UNAUTHORIZED'
              : status === 404 ? 'NOT_FOUND'
                : status === 403 ? 'FORBIDDEN'
                  : status === 409 ? 'VERSION_CONFLICT'
                    : status === 400 || status === 422 ? 'INVALID_ARGUMENT'
                      : 'SERVICE_UNAVAILABLE';
  const explicitRetryable = typeof rec.retryable === 'boolean' ? rec.retryable : undefined;
  const retryable = explicitRetryable ?? (isModelOrEntitlementUnavailable || isBalanceRefusal ? false : undefined);
  return new CloudError(normalizedCode, message, {
    status,
    applied: false,
    ...(retryable !== undefined ? { retryable } : {}),
    details: {
      legacyCode: code,
      ...(rawIssues.length > 0 ? { issues: rec.issues } : {}),
      ...(typeof rec.currentRevision === 'string' ? { currentRevision: rec.currentRevision } : {}),
      ...(Array.isArray(rec.billableNodeIds) ? { billableNodeIds: rec.billableNodeIds } : {}),
      ...(Array.isArray(rec.editorNodeIds) ? { editorNodeIds: rec.editorNodeIds } : {}),
      ...(Array.isArray(rec.readyEditorNodeIds) ? { readyEditorNodeIds: rec.readyEditorNodeIds } : {}),
      ...(Array.isArray(rec.missingNodeIds) ? { missingNodeIds: rec.missingNodeIds } : {}),
      ...(Array.isArray(rec.unpricedNodeIds) ? { unpricedNodeIds: rec.unpricedNodeIds } : {}),
      ...(Array.isArray(rec.invalidNodeIds) ? { invalidNodeIds: rec.invalidNodeIds } : {}),
      ...(Array.isArray(rec.invalidNodes) ? { invalidNodes: rec.invalidNodes } : {}),
      ...(Array.isArray(rec.unavailableModalities) ? { unavailableModalities: rec.unavailableModalities } : {}),
      ...(isPlainRecord(rec.availableModels) ? { availableModels: rec.availableModels } : {}),
      ...(typeof rec.nodeId === 'string' ? { nodeId: rec.nodeId } : {}),
      ...(typeof rec.model === 'string' ? { model: rec.model } : {}),
      ...(Array.isArray(rec.missingAssets) ? { missingAssets: rec.missingAssets } : {}),
      ...(isPlainRecord(rec.missingUpstreamByEditor) ? { missingUpstreamByEditor: rec.missingUpstreamByEditor } : {}),
    },
  });
}

/**
 * Contract ② HTTP client (`opengame-api` -> independent `services/opentv-api` `/api/internal/opentv/*`).
 * Keeps `opengame-api` strictly isolated from `services/opentv-api` DB internals.
 */
export function createHttpPilotTvPort(options: HttpPilotTvPortOptions): PilotTvPort {
  const base = new URL(options.baseUrl);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) {
    throw new Error('OPENTV_INTERNAL_BASE_URL must be an HTTP(S) URL without credentials.');
  }
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;

  function actorHeaders(actor: PilotTvActor) {
    const appUserId = actor.pilotIdentity?.appUserId ?? actor.appUserId;
    return {
      [INTERNAL_SERVICE_TOKEN_HEADER]: options.serviceToken,
      'x-od-workspace-id': actor.workspaceId,
      'x-od-member-id': actor.memberId,
      'x-od-member-role': actor.role,
      'x-od-workspace-type': actor.workspaceType ?? 'personal',
      'x-od-writable': actor.writable ? '1' : '0',
      ...(appUserId ? { 'x-od-app-user-id': appUserId } : {}),
      ...(actor.pilotIdentity ? {
        'x-od-auth-user-id': actor.pilotIdentity.authUserId,
        'x-od-pilot-turn-id': actor.pilotIdentity.turnId,
      } : {}),
    };
  }

  async function ingestBytes<T>(path: string, actor: PilotTvActor, input: {
    bytes: Uint8Array; filename?: string; mimeType?: string; expectedSha256?: string;
  }): Promise<T> {
    const url = new URL(`${OPENTV_INTERNAL_PREFIX}${path}`, base);
    const res = await fetchFn(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(Math.max(timeoutMs, 60_000)),
      headers: {
        ...actorHeaders(actor),
        'Content-Type': 'application/octet-stream',
        ...(input.filename ? { 'x-od-asset-filename': encodeURIComponent(input.filename) } : {}),
        ...(input.mimeType ? { 'x-od-asset-mime': input.mimeType } : {}),
        ...(input.expectedSha256 ? { 'x-od-asset-sha256': input.expectedSha256 } : {}),
      },
      body: Buffer.from(input.bytes),
    });
    const rawText = await res.text();
    let parsed: unknown = {};
    if (rawText.trim()) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = { message: rawText.slice(0, 240) };
      }
    }
    if (!res.ok) {
      throw mapInternalTvError(res.status, parsed);
    }
    return parsed as T;
  }

  async function requestJson<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH', subPath: string, actor: PilotTvActor, body?: unknown): Promise<T> {
    const url = new URL(`${OPENTV_INTERNAL_PREFIX}${subPath}`, base);
    const res = await fetchFn(url, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        ...actorHeaders(actor),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const rawText = await res.text();
    let parsed: unknown = {};
    if (rawText.trim()) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        // fail-open: non-JSON upstream responses still map cleanly via HTTP status code.
        parsed = { message: rawText.slice(0, 240) };
      }
    }
    if (!res.ok) {
      throw mapInternalTvError(res.status, parsed);
    }
    return parsed as T;
  }

  return {
    listProjects: (actor, opts) => {
      const qs = new URLSearchParams({ workspaceId: actor.workspaceId });
      if (opts?.limit !== undefined) qs.set('limit', String(opts.limit));
      if (opts?.cursor) qs.set('cursor', opts.cursor);
      return requestJson('GET', `/projects?${qs.toString()}`, actor);
    },
    listTemplates: (actor, opts) => {
      const qs = new URLSearchParams({ workspaceId: actor.workspaceId });
      if (opts?.locale) qs.set('locale', opts.locale);
      if (opts?.query) qs.set('query', opts.query);
      return requestJson<TvInternalTemplateListResponse>('GET', `/templates?${qs.toString()}`, actor);
    },
    listModelCapabilities: (actor) => {
      const qs = new URLSearchParams({ workspaceId: actor.workspaceId });
      return requestJson<TvInternalModelCapabilitiesResponse>('GET', `/models?${qs.toString()}`, actor);
    },
    getCanvas: (actor, input) => {
      const qs = new URLSearchParams({ workspaceId: actor.workspaceId });
      if (input.canvasId) qs.set('canvasId', input.canvasId);
      return requestJson('GET', `/projects/${encodeURIComponent(input.projectId)}/canvas?${qs.toString()}`, actor);
    },
    getCanvasOutputs: (actor, input) => {
      const qs = new URLSearchParams({ workspaceId: actor.workspaceId });
      if (input.canvasId) qs.set('canvasId', input.canvasId);
      if (input.nodeIds?.length) qs.set('nodeIds', input.nodeIds.join(','));
      return requestJson<TvInternalCanvasOutputsResponse>(
        'GET',
        `/projects/${encodeURIComponent(input.projectId)}/canvas/outputs?${qs.toString()}`,
        actor,
      );
    },
    createProject: (actor, input) =>
      requestJson('POST', '/canvases', actor, {
        requestId: input.requestId,
        workspaceId: actor.workspaceId,
        memberId: actor.memberId,
        name: input.name,
        ...(input.initialPrompt ? { initialPrompt: input.initialPrompt } : {}),
        ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
        ...(input.scenario ? { scenario: input.scenario } : {}),
        ...(input.referenceUrl ? { referenceUrl: input.referenceUrl } : {}),
        ...(input.templateId ? { templateId: input.templateId } : {}),
      }),
    updateProjectMeta: (actor, input) =>
      requestJson('PATCH', `/projects/${encodeURIComponent(input.projectId)}`, actor, {
        workspaceId: actor.workspaceId,
        ...(input.title ? { title: input.title } : {}),
        ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
        ...(input.canvasId ? { canvasId: input.canvasId } : {}),
        ...(input.requestId ? { requestId: input.requestId } : {}),
      }),
    authorCanvas: (actor, input) =>
      requestJson('POST', `/projects/${encodeURIComponent(input.projectId)}/canvas/author`, actor, input),
    bindNodeAsset: (actor, input) =>
      requestJson(
        'POST',
        `/projects/${encodeURIComponent(input.projectId)}/canvases/${encodeURIComponent(input.canvasId)}/nodes/${encodeURIComponent(input.nodeId)}/bind-asset`,
        actor,
        input,
      ),
    ingestProjectAsset: (actor, input) =>
      ingestBytes(`/projects/${encodeURIComponent(input.projectId)}/assets/ingest`, actor, input),
    ingestAdaptSource: (actor, input) => ingestBytes('/adapt/ingest', actor, input),
    previewQuote: (actor, input) =>
      requestJson('POST', `/projects/${encodeURIComponent(input.projectId)}/quotes/preview`, actor, input),
    getQuoteStatus: async (actor, input) => {
      try {
        return await requestJson<TvInternalQuoteCard>(
          'GET',
          `/projects/${encodeURIComponent(input.projectId)}/quotes/${encodeURIComponent(input.quoteId)}?workspaceId=${encodeURIComponent(actor.workspaceId)}`,
          actor,
        );
      } catch (error) {
        if (error instanceof CloudError && error.status === 404) return null;
        throw error;
      }
    },
    executeStageProduce: (actor, input) =>
      requestJson('POST', `/projects/${encodeURIComponent(input.projectId)}/produce`, actor, input),
    stitchEditor: (actor, input) =>
      requestJson('POST', `/projects/${encodeURIComponent(input.projectId)}/canvas/stitch`, actor, input),
    adaptDrama: (actor, input) => {
      const subPath = input.projectId
        ? `/projects/${encodeURIComponent(input.projectId)}/adapt`
        : '/adapt';
      return requestJson('POST', subPath, actor, {
        workspaceId: actor.workspaceId,
        memberId: actor.memberId,
        role: actor.role,
        subAction: input.subAction,
        params: input.params,
      });
    },
    sculta3d: (actor, input) => {
      if (input.subAction === 'health') {
        return requestJson('GET', '/sculta/health', actor);
      }
      if (!input.projectId) {
        throw new ToolInputError('projectId is required for sculta_3d.', 'projectId', 'missing');
      }
      return requestJson('POST', `/projects/${encodeURIComponent(input.projectId)}/sculta`, actor, {
        workspaceId: actor.workspaceId,
        memberId: actor.memberId,
        subAction: input.subAction,
        params: input.params,
      });
    },
    interactiveStory: (actor, input) =>
      requestJson('POST', `/projects/${encodeURIComponent(input.projectId)}/interactive`, actor, {
        workspaceId: actor.workspaceId,
        memberId: actor.memberId,
        subAction: input.subAction,
        params: input.params,
      }),
    getInteractiveStory: async (actor, input) => {
      const qs = new URLSearchParams({ workspaceId: actor.workspaceId });
      if (input.storyId) qs.set('storyId', input.storyId);
      try {
        return await requestJson<TvInternalInteractiveStoryGraph>(
          'GET',
          `/projects/${encodeURIComponent(input.projectId)}/interactive?${qs.toString()}`,
          actor,
        );
      } catch (error) {
        if (error instanceof CloudError && error.status === 404) return null;
        throw error;
      }
    },
    listInteractiveStories: (actor, input) => {
      const qs = new URLSearchParams({ workspaceId: actor.workspaceId, list: '1' });
      return requestJson<{ stories: TvInternalInteractiveStoryGraph[] }>(
        'GET',
        `/projects/${encodeURIComponent(input.projectId)}/interactive?${qs.toString()}`,
        actor,
      );
    },
    listJobs: (actor, input) => {
      const qs = new URLSearchParams({ workspaceId: actor.workspaceId });
      if (input.projectId) qs.set('projectId', input.projectId);
      if (input.runId) qs.set('runId', input.runId);
      if (input.limit !== undefined) qs.set('limit', String(input.limit));
      return requestJson('GET', `/jobs?${qs.toString()}`, actor);
    },
    getJob: async (actor, input) => {
      try {
        return await requestJson<TvInternalJobRecord>(
          'GET',
          `/jobs/${encodeURIComponent(input.jobId)}?workspaceId=${encodeURIComponent(actor.workspaceId)}`,
          actor,
        );
      } catch (error) {
        if (error instanceof CloudError && error.status === 404) return null;
        throw error;
      }
    },
    cancelJob: (actor, input) =>
      requestJson('POST', `/jobs/${encodeURIComponent(input.jobId)}/cancel`, actor, {
        workspaceId: actor.workspaceId,
        memberId: actor.memberId,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(input.requestId ? { requestId: input.requestId } : {}),
      }),
  };
}
