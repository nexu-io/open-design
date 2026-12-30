/**
 * Pure TypeScript contracts shared across the OpenGame host shell (`opengame-api`, `studio/`)
 * and the independent OpenTV service (`services/opentv-api`) / frontend (`packages/opentv-studio`).
 *
 * Boundary rule: types and protocol constants ONLY — no DB schemas, no ORM models, no business logic.
 * Aligned with `infra-handshake-contract.md` (single-repo multi-service architecture).
 */

export const OPENTV_API_PREFIX = '/api/opentv' as const;
export const OPENTV_APP_PREFIX = '/opentv-app' as const;
export const OPENTV_PREVIEW_PREFIX = '/r' as const;
export const OPENTV_WORKSPACE_HEADER = 'x-od-workspace-id' as const;

/** Contract ① (`opentv-api` -> host `opengame-api` internal Session Resolve). */
export const HOST_SESSION_RESOLVE_PATH = '/api/internal/session/resolve' as const;
export const INTERNAL_SERVICE_TOKEN_HEADER = 'x-internal-service-token' as const;

/** Contract ② (`opengame-api` SuperAgent -> `opentv-api` internal HTTP API). */
export const OPENTV_INTERNAL_PREFIX = '/api/internal/opentv' as const;

export interface TvSessionResolveWorkspace {
  workspaceId: string;
  workspaceType?: 'personal' | 'team';
  memberId?: string;
  role?: string;
  writable: boolean;
  frozen?: boolean;
}

export interface TvSessionResolveIdentity {
  authenticated: boolean;
  authUserId: string;
  appUserId: string;
  displayName?: string;
  avatarUrl?: string | null;
  activeWorkspaceId?: string;
  workspaces: TvSessionResolveWorkspace[];
  frozen?: boolean;
  sessionId?: string;
}

export interface TvSessionResolveResponse {
  identity: TvSessionResolveIdentity | null;
}

export interface TvSuperAgentLaunchOptions {
  intent?: 'adapt_drama' | 'interactive_drama';
  aspectRatioSource?: 'default' | 'explicit';
}

export interface TvSuperAgentCreateCanvasRequest {
  requestId: string;
  workspaceId: string;
  memberId?: string;
  name: string;
  initialPrompt?: string;
  aspectRatio?: string;
  scenario?: string;
  referenceUrl?: string;
  templateId?: string;
}

export interface TvInternalTemplateItem {
  id: string;
  name: string;
  description?: string;
  category?: string;
  aspectRatio?: string;
  nodeCount?: number;
  kind: 'workflow' | 'interactive';
}

export interface TvInternalTemplateListResponse {
  templates: TvInternalTemplateItem[];
}

export interface TvInternalModelCapabilityHint {
  readonly id: string;
  readonly modality?: 'image' | 'video' | 'audio' | '3d';
  readonly audioSubKind?: 'tts' | 'music' | 'sfx';
  readonly supportedModes?: readonly string[];
  readonly maxInputImages?: number;
  readonly supportedDurations?: readonly number[];
  readonly supportsImageReference?: boolean;
  readonly supportsFirstLastFrame?: boolean;
  readonly supportsMultiRefWithFrames?: boolean;
}

export interface TvInternalModelCapabilitiesResponse {
  models: TvInternalModelCapabilityHint[];
}

export interface TvSuperAgentCanvasSummary {
  projectId: string;
  canvasId: string;
  name: string;
  embedPath: string;
  revision?: string;
  aspectRatio?: string;
}

/** Pure cross-service canvas graph node/edge shapes for Contract ② internal TV APIs. */
export interface TvCanvasGraphNode {
  id: string;
  type?: string;
  position?: { x: number; y: number };
  data: Record<string, unknown>;
}

export interface TvCanvasGraphEdge {
  id?: string;
  source: string;
  target: string;
  sourceHandle?: string;
  targetHandle?: string;
  label?: string;
}

export interface TvCanvasGraphDocument {
  name?: string;
  nodes: TvCanvasGraphNode[];
  edges: TvCanvasGraphEdge[];
  aspectRatio?: string;
  targetDurationSec?: number;
  maxDurationSec?: number;
  consistencyLock?: Record<string, unknown>;
}

export interface TvInternalProjectListItem {
  projectId: string;
  canvasId: string;
  name: string;
  revision: string;
  aspectRatio?: string;
  nodeCount: number;
  edgeCount: number;
  updatedAt?: string;
  embedPath: string;
}

export interface TvInternalCanvasRecord {
  projectId: string;
  canvasId: string;
  name: string;
  revision: string;
  aspectRatio?: string;
  graph: TvCanvasGraphDocument;
  /** Exact PostgreSQL `graph::text` serialization for quote fingerprint parity with `pilot/quotes.ts`. */
  rawGraphText?: string;
  pendingQuoteId?: string;
  activeJobs?: number;
  embedPath: string;
}

export interface TvInternalNodeOutputAsset {
  assetId: string;
  kind: 'image' | 'video' | 'audio' | string;
  name?: string;
  relativePath?: string;
  url?: string;
  sizeBytes?: number;
}

export interface TvInternalNodeOutputSummary {
  nodeId: string;
  label?: string;
  type: string;
  status: string;
  model?: string;
  aspectRatio?: string;
  errorCode?: string;
  errorMessage?: string;
  outputText?: string;
  assets: TvInternalNodeOutputAsset[];
}

export interface TvInternalCanvasOutputsResponse {
  projectId: string;
  canvasId: string;
  revision: string;
  outputs: TvInternalNodeOutputSummary[];
}

export interface TvInternalAuthorOperation {
  op: 'replace_graph' | 'add_node' | 'update_node' | 'delete_node' | 'connect_nodes' | 'disconnect_nodes';
  graph?: TvCanvasGraphDocument;
  node?: TvCanvasGraphNode;
  nodeId?: string;
  data?: Record<string, unknown>;
  edge?: TvCanvasGraphEdge;
  edgeId?: string;
  source?: string;
  target?: string;
}

export interface TvInternalAuthorRequest {
  requestId: string;
  workspaceId: string;
  memberId?: string;
  projectId: string;
  canvasId?: string;
  expectedRevision: string;
  graph?: TvCanvasGraphDocument;
  operations?: TvInternalAuthorOperation[];
}

export interface TvInternalAuthorResponse {
  requestId: string;
  projectId: string;
  canvasId: string;
  revision: string;
  nodeCount: number;
  edgeCount: number;
  embedPath: string;
  graph?: TvCanvasGraphDocument;
}

export const TV_ASSET_SHA256_RE = /^[a-f0-9]{64}$/i;
const TV_EXTERNAL_ASSET_URL_RE = /^(?:https?:|data:|file:|ftp:|javascript:|blob:)/i;
const TV_UNSAFE_ASSET_PATH_RE = /(?:^|\/)\.\.(?:\/|$)|\\|[\x00-\x1f]/;

/**
 * SSOT guard shared across MCP kernel and OpenTV cloud routes: returns true when
 * a caller-supplied asset reference looks like an external URL or unsafe path traversal
 * rather than a workspace-verified asset identifier (OPEND-8432).
 */
export function isUnsafeExternalAssetRef(ref: string): boolean {
  return TV_EXTERNAL_ASSET_URL_RE.test(ref) || TV_UNSAFE_ASSET_PATH_RE.test(ref);
}

export interface TvInternalBindNodeAssetRequest {
  requestId?: string;
  workspaceId: string;
  memberId?: string;
  projectId: string;
  canvasId: string;
  nodeId: string;
  expectedRevision?: string;
  assetId?: string;
  sourceProjectId?: string;
  blobSha256?: string;
  kind?: 'image' | 'video' | 'audio';
  name?: string;
}

export interface TvInternalBindNodeAssetResponse {
  projectId: string;
  canvasId: string;
  nodeId: string;
  revision: string;
  assetId: string;
  kind: 'image' | 'video' | 'audio';
  activeTakeIndex: number;
  embedPath: string;
}

export interface TvInternalIngestProjectAssetResponse {
  projectId: string;
  assetId: string;
  blobSha256: string;
  kind: 'image' | 'video' | 'audio';
  sizeBytes: number;
  deduplicated: boolean;
}

export interface TvInternalQuotePreviewRequest {
  workspaceId: string;
  memberId: string;
  projectId: string;
  canvasId: string;
  expectedRevision: string;
  batchId: string;
  stage?: 'casting' | 'keyframes' | 'production' | 'stitch' | 'retake';
  nodeId?: string;
  nodeIds?: string[];
}

export interface TvInternalQuoteCard {
  quoteId: string;
  inputFingerprint: string;
  baselineCost: string;
  baselineCostUsd?: number;
  retakeCap: string;
  retakeCapUsd?: number;
  reservedCost?: string;
  reservedCostUsd?: number;
  /** Count of text/script nodes in the batch billed separately by actual LLM token usage via AMR Link. */
  usageBilledTextNodeCount?: number;
  confirmed?: boolean;
  expired?: boolean;
  revoked?: boolean;
  canvasId: string;
  expectedRevision: string;
  batchId: string;
  nodeId?: string;
  nodeIds?: string[];
  pricedNodeIds?: string[];
  pricedNodeLabels?: Record<string, string>;
  totalCanvasNodeCount?: number;
  /** Count of billable media nodes on the canvas that are neither in this batch nor already completed/running (OPEND-8762). */
  remainingUnfinishedNodeCount?: number;
  activeNodeIds?: string[];
  completedNodeIds?: string[];
  alreadyCovered?: boolean;
  skippedActiveNodeIds?: string[];
  skippedCompletedNodeIds?: string[];
  /** True when the quote preview targets only 0-credit renderable editor nodes (OPEND-8760). */
  editorOnly?: boolean;
  /** Target renderable editor node IDs for a 0-credit editor-only preview. */
  editorNodeIds?: string[];
  /** Renderable editor node IDs ready to stitch when all paid nodes on the canvas are already covered. */
  readyEditorNodeIds?: string[];
  expiresAt?: string;
}

export interface TvInternalProduceRequest {
  requestId: string;
  workspaceId: string;
  memberId: string;
  role?: string;
  projectId: string;
  canvasId: string;
  expectedRevision: string;
  batchId: string;
  quoteId: string;
  stage?: 'casting' | 'keyframes' | 'production' | 'stitch' | 'retake';
  nodeId?: string;
  nodeIds?: string[];
  targetNodeId?: string;
}

export interface TvInternalProduceResponse {
  executedRunId: string;
  quoteId: string;
  projectId: string;
  canvasId: string;
  revision: string;
  stage?: string;
  jobIds: string[];
  retake?: boolean;
}

export interface TvInternalEditorStitchJobItem {
  jobId: string;
  runId?: string;
  nodeId: string;
  status: string;
  reused?: boolean;
}

/** 0-credit internal editor auto-edit & direct FFmpeg stitch contract (OPEND-8745, OPEND-8760). */
export interface TvInternalEditorStitchRequest {
  requestId?: string;
  workspaceId: string;
  workspaceType?: 'personal' | 'team';
  memberId?: string;
  role?: string;
  projectId: string;
  canvasId?: string;
  nodeId?: string;
  nodeIds?: string[];
  expectedRevision?: string;
  editorTimeline?: Record<string, unknown>;
  packaging?: Record<string, unknown>;
  subtitles?: Array<{
    startSec?: number;
    endSec?: number;
    start?: number;
    end?: number;
    text: string;
    speaker?: string;
    color?: string;
    tag?: string;
    style?: string;
  }>;
  subtitlesSrt?: string;
  burnSubtitles?: boolean;
  keepClipAudio?: boolean;
  fps?: number;
}

export interface TvInternalEditorStitchResponse {
  jobId: string;
  runId: string;
  executedRunId?: string;
  projectId: string;
  canvasId: string;
  nodeId: string;
  revision: string;
  status: 'queued' | string;
  stage?: 'stitch';
  zeroCredit: true;
  costCredits?: '0';
  editorNodeIds?: string[];
  jobIds?: string[];
  jobs?: TvInternalEditorStitchJobItem[];
  embedPath: string;
}

export interface TvInternalJobRecord {
  errorCode?: string;
  errorMessage?: string;
  jobId: string;
  runId: string;
  projectId: string;
  canvasId: string;
  nodeId?: string;
  status: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface TvInternalInteractiveSceneChoice {
  id: string;
  condition?: { mode?: string; clauses?: unknown[] } | null;
  lockedMode?: 'disabled' | 'hidden';
  label?: string;
  targetNodeId: string;
}

export interface TvInternalInteractiveScene {
  characterIds?: string[];
  id: string;
  title?: string;
  role?: 'start' | 'main' | 'branch' | 'converge' | 'ending';
  nextNodeId?: string | null;
  timeoutTargetNodeId?: string | null;
  media?: {
    kind?: string;
    durationMs?: number;
    assetPath?: string;
    sourceCanvasId?: string;
    sourceCanvasNodeId?: string;
    placeholderConfirmed?: boolean;
  };
  choiceTrigger?: {
    mode?: string;
    triggerAtMs?: number;
    countdownMs?: number;
    timeoutChoiceId?: string;
    timeoutTargetNodeId?: string | null;
  };
  branchInteraction?: {
    mode?: string;
    actor?: { startX?: number; startY?: number };
    dropTarget?: { xPct?: number; yPct?: number; radiusPct?: number };
    zones?: Array<{ choiceId?: string; xPct?: number; yPct?: number; radiusPct?: number }>;
  };
  choices?: TvInternalInteractiveSceneChoice[];
  events?: Array<{
    id?: string;
    kind?: string;
    triggerAtMs?: number;
    endAtMs?: number;
    targetNodeId?: string | null;
    successTargetNodeId?: string | null;
    failTargetNodeId?: string | null;
    branches?: Array<{
      id?: string;
      targetNodeId: string | null;
      isFallback?: boolean;
      condition?: { mode?: string; clauses?: unknown[] } | null;
    }>;
    hotspot?: {
      xPct?: number;
      yPct?: number;
      widthPct?: number;
      heightPct?: number;
      targetNodeId?: string | null;
    };
    qte?: { successTargetNodeId?: string | null; failTargetNodeId?: string | null };
  }>;
  ending?: { id?: string; title?: string; kind?: string };
}

export interface TvInternalInteractiveStoryGraph {
  aspectRatio?: '9:16' | '16:9';
  defaultBranchMode?: 'drama_buttons' | 'character_walk' | 'prop_drag' | 'scene_hotspots';
  variables?: Array<{ id: string; name: string; type: string; initialValue: number | boolean }>;
  cast?: Array<{ id: string; name: string; description?: string; referenceAssetPath?: string; referenceUrl?: string }>;
  production?: {
    stylePreset?: string; stylePrompt?: string; imageModel?: string; videoModel?: string;
    defaultDurationSec?: number; generateAudio?: boolean;
  };
  id: string;
  projectId: string;
  title?: string;
  revision?: string;
  sourceCanvasId?: string;
  updatedAt?: string;
  startNodeId: string;
  nodes: TvInternalInteractiveScene[];
}

/** Thin-adapter iframe postMessage contract between `studio/` and `packages/opentv-studio/`. */
export interface TvStudioHostAgentModel {
  id: string;
  label: string;
  provider?: string;
}

export type TvStudioHostLocale =
  | 'zh-CN'
  | 'en'
  | 'de'
  | 'es'
  | 'fr'
  | 'it'
  | 'ja'
  | 'ko'
  | 'pt-BR'
  | 'ru'
  | 'tr';

export interface TvStudioHostSyncMessage {
  type: 'opentv:host-sync';
  visible?: boolean;
  theme: 'light' | 'dark';
  locale: TvStudioHostLocale;
  workspaceId?: string;
  agentModels?: TvStudioHostAgentModel[];
  defaultAgentModelId?: string;
}

export interface TvStudioRefreshInteractiveMessage {
  type: 'opentv:refresh-interactive';
  projectId?: string;
  storyId?: string;
  revision?: string;
}

export interface TvStudioAuthRequiredMessage {
  type: 'opentv:auth-required';
  returnPath?: string;
}

export interface TvStudioDraftMessage {
  type: 'opentv:draft';
  source: 'home' | 'adapt';
  unsent: boolean;
}

export interface TvStudioNavigateMessage {
  type: 'opentv:navigate';
  path: string;
}

export interface TvStudioRouteMessage {
  type: 'opentv:route';
  path: string;
}

export interface TvStudioSuperAgentLaunchMessage {
  type: 'opentv:super-agent';
  prompt: string;
  projectId?: string;
  canvasId?: string;
  files?: File[];
  aspectRatio?: string;
  executionMode?: 'auto' | 'plan' | 'canvas';
  permissionMode?: 'on-request' | 'auto';
  modelId?: string;
}

export type TvStudioEmbedMessage =
  | TvStudioHostSyncMessage
  | TvStudioAuthRequiredMessage
  | TvStudioDraftMessage
  | TvStudioNavigateMessage
  | TvStudioRouteMessage
  | TvStudioSuperAgentLaunchMessage;

export * from './canvas-nodes.ts';
export * from './quote-scope.ts';
export * from './quote-usd.ts';
export * from './text-sanitize.ts';
