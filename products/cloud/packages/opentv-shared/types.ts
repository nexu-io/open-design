import type { AssetRef } from './asset-types.ts';
import type { ProjectCreationSource } from './project-source.ts';
import type { EditorSubtitleItem, SubtitleStyleKind } from './editor-subtitle.ts';
export type { EditorSubtitleItem, SubtitleStyleKind } from './editor-subtitle.ts';
import type { TelemetryPreferences } from './telemetry-consent.ts';
import type {
  AgentApproval,
  AgentChoiceCard,
  AgentChoiceCardResponse,
  AgentDiscoveryKind,
  AgentErrorCode,
  AgentFileOperation,
  AgentFollowUpMode,
  AgentMessagePhase,
  AgentModelOption,
  AgentPermissionMode,
  AgentSessionState,
  AgentToolEvent,
  AgentTurnActivity, AgentTurnFeedback,
  AgentUsage,
} from './agent-types.ts';
import type { LinkBilling } from './link-billing.ts';
import type { NodeStylePresets } from './node-presets.ts';
import type {
  UiCanvasInputMode,
  UiCanvasScrollbarMode,
  UiLocale,
  UiThemeMode,
} from './ui-preferences.ts';

export * from './agent-types.ts';
export * from './local-h3-types.ts';
export type { NodeStylePresets };

export type NodeType =
  | 'text'
  | 'script'
  | 'image'
  | 'video'
  | 'director'
  | 'editor'
  | 'audio'
  | 'stage3d';

export type NodeStatus = 'idle' | 'waiting' | 'queued' | 'running' | 'completed' | 'error';

export type ModelModality = 'text' | 'image' | 'video' | 'audio';

export type CostTier = 'budget-10x' | 'standard' | 'flagship';

export type AspectRatio = 'auto' | '9:16' | '16:9' | '1:1' | '4:3' | '3:4' | '3:2' | '2:3' | '21:9' | '2.39:1';

export * from './asset-types.ts';

export interface CanvasRef {
  agentSourceCanvasId?: string;
  id: string;
  name: string;
  file: string;
  order: number;
  nodeCount?: number;
  updatedAt: string;
}

export interface TakeUsage {
  id: string;
  createdAt: string;
  modality: string;
  modelId?: string;
  costUsd: number;
  durationSec?: number;
}

export interface VideoOrder {
  id: string;
  /** Each item in a batch has its own order but shares the execution receipt. */
  jobId?: string;
  /** Server-only receipt. Always rebuild the authenticated request from the current account. */
  taskUrl?: string;
  waitTimedOut?: boolean | 'needs_reconciliation';
  taskId: string;
  workspaceId?: string;
  accountHash: string;
  completionDigest?: string;
  canvasId: string;
  nodeId: string;
  status: 'pending' | 'succeeded' | 'failed' | 'saved';
  actualCostUsd?: number;
  take: NodeTake;
}

export interface ProjectAdaptationMeta {
  sourceAnalysisId: string;
  runId: string;
  sourceTitle: string;
  canvasId?: string;
}

export interface ProjectMetadata {
  creationSource?: ProjectCreationSource | null;
  videoOrders?: VideoOrder[];
  schemaVersion?: number;
  id: string;
  name: string;
  description?: string;
  kind: 'short-drama' | 'comic-drama' | 'video' | 'custom';
  rootDir: string;
  linkedExternal?: boolean;
  aspectRatio: AspectRatio;
  activeCanvasId: string;
  canvases: CanvasRef[];
  coverAssetPath?: string;
  totalCostUsd: number;
  archivedTakeUsage?: TakeUsage[];
  entities?: StoryEntity[];
  tags?: string[];
  adaptationMeta?: ProjectAdaptationMeta;
  sourceTemplateId?: string;
  visibility?: 'private' | 'team';
  isOwner?: boolean;
  ownerName?: string | null;
  ownerAvatarUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoryEntity {
  id: string;
  name: string;
  kind: 'character' | 'scene' | 'prop';
  description: string;
  visualPrompt: string;
  voiceId?: string;
  refAssetPath?: string;
  refNodeId?: string;
}

export interface ConsistencyLock {
  locked: boolean;
  characterIds: string[];
  styleId?: string;
  paletteId?: string;
  stylePrompt?: string;
}

export interface NodeTake {
  id: string;
  createdAt: string;
  modelId?: string;
  providerId?: string;
  voiceId?: string;
  inputFingerprint?: string;
  /** Ordered media content hashes, independent of generated file names and take IDs. */
  outputDigest?: string;
  /** Submitted settings for this take, independent of the editable node. */
  mode?: string;
  outscale?: number;
  aspectRatio?: AspectRatio;
  resolution?: string;
  durationSec?: number;
  prompt: string;
  costUsd?: number;
  durationMs?: number;
  textContent?: string;
  /** Only file-derived dimensions and durations are present on these outputs.
   * Older video outputs may instead contain the requested duration. */
  outputMetadataSource?: 'file';
  outputAssets?: AssetRef[];
}

export interface ScriptShot {
  handoff?: 'continue' | 'reverse' | 'reset';
  sceneId?: string;
  lines?: import('./scene-dialogue.ts').SceneLine[];
  id: string;
  index: number;
  title: string;
  scene: string;
  camera?: string;
  lighting?: string;
  characters?: string[];
  visualPrompt: string;
  motionPrompt?: string;
  dialogue?: string;
  sfxPrompt?: string;
  durationSec: number;
  imageNodeId?: string;
  videoNodeId?: string;
  audioNodeId?: string;
}

export interface MissingArchiveAsset {
  canvasId: string;
  canvasName: string;
  nodeId: string;
  nodeLabel: string;
  relativePath: string;
}

export interface Stage3DCameraPin {
  id: string;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
  fov?: number;
  aspectRatio?: '16:9' | '9:16' | '1:1' | '2.39:1';
  focalLengthMm?: number;
  shotPreset?: string;
  linkedNodeId?: string;
  lastCaptureUrl?: string;
  lastCapturePath?: string;
}

export type Stage3DPosePreset =
  | 'idle'
  | 'walk'
  | 'run'
  | 'sit'
  | 'dialogue'
  | 'action'
  | 'crouch'
  | 'point';

export interface Stage3DPoseJoints {
  headYaw?: number;
  headPitch?: number;
  torsoLean?: number;
  leftArmRaise?: number;
  rightArmRaise?: number;
  leftElbow?: number;
  rightElbow?: number;
  leftLegSwing?: number;
  rightLegSwing?: number;
}

export interface Stage3DActor {
  id: string;
  label: string;
  color: string;
  position: [number, number, number];
  rotationY?: number;
  height?: number;
  rotation?: [number, number, number];
  scale?: [number, number, number];
  uniformScale?: number;
  visible?: boolean;
  posePreset?: Stage3DPosePreset;
  poseJoints?: Stage3DPoseJoints;
}

export type Stage3DPropKind =
  | 'box'
  | 'cylinder'
  | 'sphere'
  | 'wall'
  | 'floor'
  | 'desk'
  | 'chair'
  | 'pillar'
  | 'stairs'
  | 'arch'
  | 'glb';

export interface Stage3DProp {
  id: string;
  label: string;
  kind: Stage3DPropKind;
  glbRelativePath?: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  color: string;
  visible?: boolean;
}

export interface Stage3DSnapshot {
  id: string;
  cameraId: string;
  label: string;
  assetPath: string;
  createdAt: string;
}

export interface Stage3DState {
  glbRelativePath?: string;
  presetId?: string;
  lightingPreset?: 'studio' | 'cyber' | 'golden';
  showGrid?: boolean;
  activeCameraId?: string;
  startCameraId?: string;
  endCameraId?: string;
  cameras: Stage3DCameraPin[];
  actors: Stage3DActor[];
  props?: Stage3DProp[];
  backdropImagePath?: string;
  scenePrompt?: string;
  keyLightAngle?: number;
  ambientIntensity?: number;
  snapshots?: Stage3DSnapshot[];
}

export type EditorTransitionType =
  | 'none'
  | 'fade'
  | 'dissolve'
  | 'wipeleft'
  | 'wiperight'
  | 'slideleft';

export type EditorFilterPreset =
  | 'none'
  | 'cinema'
  | 'noir'
  | 'warm'
  | 'cool'
  | 'vivid';

export type EditorTrackKind = 'video' | 'audio-vo' | 'audio-bgm' | 'audio-sfx';

export interface EditorTimelineClip {
  id: string;
  label: string;
  track: EditorTrackKind;
  assetPath: string;
  kind: 'video' | 'image' | 'audio';
  startSec: number;
  durationSec: number;
  sourceDurationSec?: number;
  trimStartSec?: number;
  trimEndSec?: number;
  speed?: number;
  volume?: number;
  muted?: boolean;
  keepAudio?: boolean;
  speechAudio?: boolean;
  brightness?: number;
  contrast?: number;
  saturation?: number;
  filterPreset?: EditorFilterPreset;
  transitionIn?: EditorTransitionType;
  transitionDurationSec?: number;
  sourceNodeId?: string;
  sourceProjectId?: string;
  thumbnailUrl?: string;
}

export type EditorCardStyle = 'modern' | 'guofeng';
export interface EditorPackaging {
  titleCard?: { title: string; episode?: string; subtitle?: string; startSec?: number; durationSec?: number; style?: EditorCardStyle } | null;
  endingCard?: { text: string; subtitle?: string; durationSec?: number; style?: EditorCardStyle } | null;
  speakerStyles?: Record<string, { tag?: string; color?: string }>;
  subtitlePreset?: 'default' | 'guofeng' | 'cinematic' | 'bold';
  keepClipAudio?: boolean;
  duckBgm?: boolean;
  targetLufs?: number;
  vignette?: boolean;
}

export interface EditorTimelineState {
  packaging?: EditorPackaging;
  aspectRatio: '16:9' | '9:16' | '1:1' | '4:3';
  fps: number;
  resolution: '720p' | '1080p';
  clips: EditorTimelineClip[];
  subtitles: EditorSubtitleItem[];
  defaultSubtitleStyle?: SubtitleStyleKind;
  burnSubtitles?: boolean;
  keepClipAudio?: boolean;
  lastRenderedAssetPath?: string;
  lastRenderedSignature?: string;
}

export interface AdaptProductionSettings {
  videoModelMode?: 'auto' | 'fixed';
  autoFilmReview?: boolean;
  autoRetake?: boolean;
  directVideo?: boolean;
  imageModel: string;
  videoModel: string;
  audioModel: string;
  audioSyncMode: 'native' | 'tts';
  burnSubtitles: boolean;
}

export interface CanvasNodeData extends Record<string, unknown> {
  label: string;
  nodeType: NodeType;
  status: NodeStatus;
  uploadState?: 'uploading' | 'error';
  prompt?: string;
  negativePrompt?: string;
  dialogueText?: string;
  model?: string;
  providerId?: string;
  mode?: string;
  aspectRatio?: AspectRatio;
  resolution?: string;
  outscale?: number;
  durationSec?: number;
  generateAudio?: boolean;
  batchCount?: number;
  imageBackground?: 'auto' | 'opaque' | 'transparent';
  imageScenarioId?: string;
  adaptProduction?: AdaptProductionSettings;
  adaptDirection?: { summary: string; action: string };
  adaptImageInput?: { edge: CanvasEdge; prompt?: string; mode?: string; native: boolean };
  keepClipAudio?: boolean;
  burnSubtitles?: boolean;
  voiceId?: string;
  seed?: number;
  fps?: number;
  width?: number;
  height?: number;
  presets?: NodeStylePresets;
  scriptShots?: ScriptShot[];
  adaptContinuity?: {
    assetId: string;
    status: 'observed' | 'unavailable';
    ending?: string;
    sourceAssetId?: string;
  };
  adaptFilmReview?: {
    assetId: string;
    status: 'passed' | 'issues' | 'unavailable';
    issues: Array<{ atSec: number; shotNumber?: number; reason: string; suggestion: string; kind: 'picture' | 'motion' | 'sound' | 'story' }>;
    retake?: { shotNumber: number; outcome: 'accepted' | 'kept' | 'failed' };
  };
  adaptFrameReview?: { key: string; frameId: string; status: 'clear' | 'hold' | 'unavailable'; correction?: string };
  inputAssets?: AssetRef[];
  outputAssets?: AssetRef[];
  outputText?: string;
  lastJobId?: string;
  batchWarning?: number;
  lastCostUsd?: number;
  lastDurationMs?: number;
  errorMessage?: string;
  errorCode?: 'CONTENT_POLICY_VIOLATION' | 'QUOTE_SPEC_UNAVAILABLE' | 'insufficient_balance' | 'tier_limit_exceeded' | 'auth_expired' | 'rate_limited' | 'video_concurrency_limit_exceeded';
  autoCreateWorkflow?: boolean;
  takeHistory?: NodeTake[];
  /** Legacy mirror read by cloud `writeTake` (`COALESCE(takes, takeHistory)`); kept in sync on in-place fills. */
  takes?: NodeTake[];
  activeTakeIndex?: number;
  stale?: boolean;
  staleReason?: string;
  staleSince?: string;
  speakerVoice?: string;
  voiceSource?: 'selected' | 'default' | 'unconfirmed' | 'built-in';
  previousVoice?: {
    model: string;
    providerId?: string;
    voiceId: string;
    source: 'selected' | 'default';
  };
  speakerName?: string;
  audioTrackKind?: 'voiceover' | 'bgm' | 'sfx';
  stage3d?: Stage3DState;
  editorTimeline?: EditorTimelineState;
  packaging?: EditorPackaging;
}

export interface CanvasNode {
  id: string;
  type: NodeType;
  position: { x: number; y: number };
  width?: number;
  height?: number;
  data: CanvasNodeData;
}

export interface CanvasEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  animated?: boolean;
  label?: string;
}

export interface CanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface CanvasDocument {
  /** Keep import receipts across node deletion so reopening a conversation respects manual edits. */
  agentMedia?: { key: string; nodeId: string; linked?: boolean; relativePath: string; assetId?: string; versionId?: string }[];
  schemaVersion?: number;
  id: string;
  projectId: string;
  name: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport?: CanvasViewport;
  consistencyLock?: ConsistencyLock;
  revision?: string;
  createdAt: string;
  updatedAt: string;
}

export const WORKFLOW_TEMPLATE_CATEGORIES = [
  'short-drama',
  'comic-drama',
  'pet-ip',
  'game-ad',
  'lipsync',
  'commercial',
  '3d-stage',
  'mv',
  'custom',
] as const;

export type WorkflowTemplateCategory = (typeof WORKFLOW_TEMPLATE_CATEGORIES)[number];

export interface TemplateBeat {
  time?: string;
  title: string;
  description: string;
}

export interface WorkflowTemplateLocalization {
  name?: string;
  description?: string;
  badge?: string;
  posterTag?: string;
  tags?: string[];
  durationLabel?: string;
  episodesLabel?: string;
  creationPrompt?: string;
  beats?: TemplateBeat[];
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  category: WorkflowTemplateCategory;
  kind?: ProjectMetadata['kind'];
  aspectRatio: AspectRatio;
  tags: string[];
  builtin?: boolean;
  source?: 'builtin' | 'repository' | 'prism' | 'custom';
  author?: string;
  badge?: string;
  estCost?: string;
  nodeCount?: number;
  canvasCount?: number;
  coverImageUrl?: string;
  previewVideoUrl?: string;
  posterGradient?: string;
  posterAccent?: string;
  posterTag?: string;
  creationPrompt?: string;
  durationLabel?: string;
  episodesLabel?: string;
  sourceUrl?: string;
  models?: string[];
  beats?: TemplateBeat[];
  workflowMode?: 'canvas' | 'agent-remix';
  featured?: boolean;
  bundleUrl?: string;
  bundleSha256?: string;
  bundleBytes?: number;
  publicationId?: string;
  i18n?: Record<string, WorkflowTemplateLocalization>;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  createdAt: string;
  updatedAt?: string;
}

export interface TemplatePreviewCanvas {
  id: string;
  name: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport?: CanvasViewport;
  consistencyLock?: ConsistencyLock;
}

export interface TemplatePreviewMetadata {
  id: string;
  name: string;
  description: string;
  category: WorkflowTemplateCategory;
  kind?: ProjectMetadata['kind'];
  aspectRatio: AspectRatio;
  workflowMode?: 'canvas' | 'agent-remix';
  source?: WorkflowTemplate['source'];
  author?: string;
  badge?: string;
  estCost?: string;
  durationLabel?: string;
  episodesLabel?: string;
  coverImageUrl?: string;
  previewVideoUrl?: string;
  sourceUrl?: string;
  creationPrompt?: string;
  models?: string[];
  tags: string[];
  nodeCount: number;
  canvasCount: number;
}

export interface TemplatePreviewResponse {
  template: TemplatePreviewMetadata;
  canvases: TemplatePreviewCanvas[];
  hasCanvas?: boolean;
  readOnly: true;
}

export interface UsageCostSources {
  /** Portion of the local total backed by receipts. Absent when none are available. */
  settledCostUsd?: number;
  /** Runs without a receipt or a positive local estimate. */
  unknownCostCount?: number;
}

export interface UsageAnalyticsSummary extends UsageCostSources {
  totalCostUsd: number;
  totalGenerations: number;
  estimatedSeedanceBaselineUsd: number;
  totalSavingsUsd: number;
  savingsPercent: number;
  byProject: Array<UsageCostSources & {
    projectId: string;
    projectName: string;
    costUsd: number;
    generations: number;
  }>;
  byModality: Record<string, UsageCostSources & { costUsd: number; count: number }>;
  byModel: Array<UsageCostSources & {
    modelId: string;
    costUsd: number;
    count: number;
  }>;
  /** Dominant canvas node modality observed per raw modelId (e.g. 'video', 'image', 'audio', 'text', '3d'). */
  byModelModality?: Record<string, string>;
}

export type AssetRecoveryStatus =
  | 'missing' | 'unverified-missing' | 'ready' | 'unverified' | 'mismatch' | 'changed' | 'manual-restore';

export type CrossStudioSource = 'all' | 'design' | 'game' | 'motion' | 'upload';

export interface CrossStudioAssetOrigin {
  studio: Exclude<CrossStudioSource, 'all'>;
  workspaceAssetId: string;
  versionId: string;
  /** Authenticated same-origin file stream path (`/motion-api/assets/.../file`). */
  fileUrl: string;
  /** Authenticated same-origin thumbnail preview path. */
  thumbnailUrl?: string;
  /** Origin game/project title when available. */
  originTitle?: string;
}

export interface AssetItem extends AssetRef {
  /** Recorded at ingestion. Older project files may not have a digest. */
  sha256?: string;
  projectId: string;
  projectName?: string;
  canvasId?: string;
  nodeId?: string;
  model?: string;
  prompt?: string;
  source: 'generated' | 'uploaded' | 'local';
  /** Present on read-only items browsed from the cross-studio workspace library before import into a TV project. */
  crossStudio?: CrossStudioAssetOrigin;
}

export type ProviderKind =
  | 'opendesign-account'
  | 'atlascloud'
  | 'openai-compatible'
  | 'fal'
  | 'wavespeed'
  | 'local-video'
  | 'local-agent';

export interface ProviderConfig {
  credentialError?: 'KEYCHAIN_UNAVAILABLE' | 'API_KEY_UNREADABLE';
  id: string;
  kind: ProviderKind;
  name: string;
  enabled: boolean;
  baseUrl?: string;
  apiKey?: string;
  hasApiKey?: boolean;
  apiKeyPreview?: string;
  defaultTextModel?: string;
  defaultImageModel?: string;
  defaultVideoModel?: string;
  defaultAudioModel?: string;
  customModels?: ModelDescriptor[];
  notes?: string;
  updatedAt?: string;
}

export interface ProviderEndpointExpectation {
  expectedKind?: ProviderKind;
  expectedBaseUrl?: string;
}

export type ProviderSaveInput = Partial<ProviderConfig> & ProviderEndpointExpectation & { id: string; createOnly?: boolean };

export interface ProviderTestInput extends Pick<ProviderConfig, 'apiKey' | 'baseUrl'>, ProviderEndpointExpectation {
  catalogOnly?: boolean;
}

export type ProviderConnectionErrorCode =
  | 'connection_refused'
  | 'dns_not_found'
  | 'timeout'
  | 'tls_error'
  | 'invalid_url'
  | 'network_unreachable';

export interface ProviderTestResult {
  ok: boolean;
  message: string;
  errorCode?: ProviderConnectionErrorCode;
  errorTarget?: string;
  isLocalEndpoint?: boolean;
  modelCount?: number;
  latencyMs?: number;
  models?: ModelDescriptor[];
}

export interface ModelParamSpec {
  key: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'select';
  options?: Array<string | number>;
  defaultValue?: string | number | boolean;
  min?: number;
  max?: number;
  step?: number;
  description?: string;
}

export interface ModelOutputProfile {
  aspectRatio: string;
  resolution: string;
}

export interface SpeechVoiceMetadata {
  id: string;
  name?: string;
  language?: string;
  gender?: string;
  style?: string;
  preview_url?: string;
}

export type SpeechVoiceOption = string | SpeechVoiceMetadata;

export interface ModelCapabilities {
  strictImageSize?: boolean;
  voices?: SpeechVoiceOption[];
  defaultVoice?: string;
  voiceRequired?: boolean;
  acceptsVoiceId?: boolean;
  maxTextLength?: number;
  maxInputImages?: number;
  supportsOmniReferenceExtend?: boolean;
  durations?: number[];
  defaultDuration?: number;
  outscales?: number[];
  resolutions?: string[];
  defaultResolution?: string;
  aspectRatios?: string[];
  defaultAspectRatio?: string;
  imageProfiles?: ModelOutputProfile[];
  imageEditProfiles?: ModelOutputProfile[];
  defaultImageProfile?: ModelOutputProfile;
  defaultImageEditProfile?: ModelOutputProfile;
}

export interface ModelDescriptor {
  id: string;
  name: string;
  displayName: string;
  providerId: string;
  providerKind: ProviderKind;
  modality: ModelModality;
  categories: string[];
  description?: string;
  costTier: CostTier;
  priceUsd?: number;
  priceUsdByResolution?: Record<string, number>;
  priceUnit?: 'image' | 'second' | '1m-tokens' | 'request' | '1k-chars' | 'character';
  priceLabel?: string;
  supportedModes?: string[];
  defaultParams?: Record<string, string | number | boolean>;
  paramSpecs?: ModelParamSpec[];
  capabilities?: ModelCapabilities;
  aliases?: string[];
  estimatedSeconds?: number;
  powerCost?: number;
  supportsAudioOutput?: boolean;
  supportsFirstLastFrame?: boolean;
  supportsReferenceImages?: boolean;
  isDefault?: boolean;
  featured?: boolean;
  available?: boolean;
  disabledReason?: string;
  unavailableReason?: string;
}

export interface ModelCatalogWarning {
  providerId: string;
  modality?: ModelModality;
  recheckAccount?: boolean;
  code: 'KEYCHAIN_UNAVAILABLE' | 'API_KEY_UNREADABLE' | 'missing_runtime_key' | 'text_catalog_failed' | 'media_catalog_failed' | 'provider_catalog_failed';
  message: string;
}

export type OpenDesignWorkspaceType = 'personal' | 'team';

export interface OpenDesignWorkspaceSummary {
  workspaceId: string;
  workspaceName: string;
  workspaceType: OpenDesignWorkspaceType;
  role?: string;
  permissions?: { canManageBilling?: boolean };
  canManageBilling?: boolean;
  isDefault?: boolean;
  memberCount?: number;
  lifecycleState?: string;
  memberStatus?: string;
}

import type { OpenDesignBillingOverview } from './workspace-billing.ts';
export type { OpenDesignBillingOverview } from './workspace-billing.ts';

export interface AccountStatus {
  credentialError?: 'KEYCHAIN_UNAVAILABLE';
  mode: 'opendesign' | 'byok' | 'hybrid';
  signedIn: boolean;
  email?: string;
  userId?: string;
  displayName?: string;
  plan?: string;
  workspaceId?: string;
  workspaceName?: string;
  workspaceType?: OpenDesignWorkspaceType;
  workspaceRole?: string;
  writable?: boolean;
  effectiveWriteAccess?: 'writable' | 'read_only' | 'unknown';
  activeWorkspace?: OpenDesignWorkspaceSummary;
  /** An available fallback is only a proposal until the user selects it. */
  workspaceConfirmationRequired?: boolean;
  /** Only a verified empty list or a legacy 404 without a saved selection. */
  personalWithoutWorkspace?: boolean;
  workspaces?: OpenDesignWorkspaceSummary[];
  billing?: OpenDesignBillingOverview;
  billingWorkspaceUnresolved?: boolean;
  accountScope?: string;
  billingSyncWarning?: string;
  connectorInstalled: boolean;
  connectorVersion?: string;
  loginPending?: boolean;
  loginId?: string;
  loginError?: import('./account-login.ts').LoginError;
  browserOpenFailed?: boolean;
  reauthRequired?: boolean;
  authUrl?: string;
  error?: string;
  checkedAt: string;
}

export type LocalAgentProbeState = 'unchecked' | 'ready' | 'auth_required' | 'failed';

export interface LocalAgentInfo {
  id: string;
  label: string;
  bin: string;
  installed: boolean;
  version?: string;
  auth?: 'ready' | 'missing' | 'unknown';
  probeState?: LocalAgentProbeState;
  models: string[];
  modelItems?: AgentModelOption[];
  supportsMcp: boolean;
  isCustom?: boolean;
  argsTemplate?: string[];
  description?: string;
  website?: string;
  loginHint?: string;
  checkedAt?: string;
  connectedAt?: string;
  discoveryError?: string;
  discovery?: AgentDiscoveryKind;
  modelFlag?: string;
  effortFlag?: string;
  acpArgs?: string[];
  acpFallbacks?: string[][];
  acpBin?: string;
  icon?: string;
}

export interface UserSettingsConfig extends TelemetryPreferences {
  defaultAgent?: {
    agentId: string;
    modelId?: string;
    reasoning?: string;
  };
  defaultModels?: {
    text?: string;
    image?: string;
    video?: string;
    audio?: string;
  };
  followUpBehavior?: 'steer' | 'queue';
  permissionMode?: AgentPermissionMode;
  autoGenerateMultimodal?: boolean;
  defaultAspectRatio?: AspectRatio;
  defaultResolution?: '720p' | '1080p';
  customAgentModels?: Record<string, string[]>;
  theme?: UiThemeMode;
  locale?: UiLocale;
  canvasInputMode?: UiCanvasInputMode;
  canvasScrollbarMode?: UiCanvasScrollbarMode;
  canvasMinimapVisible?: boolean;
  drawerPinned?: boolean;
}

export interface AgentToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  status: 'running' | 'completed' | 'error';
  resultSummary?: string;
  error?: string;
}

/** Choices made for this turn. Never infer these from a saved node or an app default. */
export interface AgentExplicitSettings {
  agentId?: string;
  modelId?: string;
  mode?: AgentExecutionMode;
  executionScope?: 'selected' | 'all';
  /** Media generation source, never credentials or the agent's text provider. */
  requiredProviderId?: string;
}

export interface AgentTurnError {
  code?: string;
  message?: string;
  details?: { resetAt?: string | number; rechargeUrl?: string; recharge_url?: string };
}

export interface AgentCanvasReceipt {
  kind: 'created' | 'edited';
  canvasId: string;
  name: string;
  revision: string;
  changes?: {
    added: string[];
    updated: string[];
    deleted: string[];
    connected: string[];
    disconnected: string[];
  };
}

export interface AgentMessage {
  omitFromContext?: boolean;
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool' | 'reasoning';
  content: string;
  createdAt: string;
  agentId?: string;
  canvasId?: string;
  canvasReceipt?: AgentCanvasReceipt;
  modelId?: string;
  expectedRevision?: string;
  explicitSettings?: AgentExplicitSettings;
  mentions?: MentionItem[];
  skillIds?: string[];
  attachments?: AssetRef[];
  toolCalls?: AgentToolCall[];
  approvalDeclined?: boolean;
  actionBlockReason?: import('./agent-action.ts').ActionBlockReason;
  streaming?: boolean;
  status?: 'streaming' | 'completed';
  phase?: AgentMessagePhase;
  durationMs?: number;
  toolEvent?: AgentToolEvent;
  choiceCard?: AgentChoiceCard;
  choiceCardStreaming?: boolean;
  choiceCardResponse?: AgentChoiceCardResponse;
  selectedNodeIds?: string[];
}

export type AgentExecutionMode = 'auto' | 'plan' | 'canvas-only';

export interface AgentQueuedMessage {
  id: string;
  requestId: string;
  content: string;
  canvasId?: string;
  /** Legacy dock seed pending cleanup while a previous canvas write finishes. */
  stagePrompt?: string;
  expectedRevision?: string;
  explicitSettings?: AgentExplicitSettings;
  followUpMode?: AgentFollowUpMode;
  choiceCardResponse?: AgentChoiceCardResponse;
  agentId?: string;
  modelId?: string;
  reasoning?: string;
  mode?: AgentExecutionMode;
  permissionMode?: AgentPermissionMode;
  skillIds?: string[];
  mentions?: MentionItem[];
  attachments?: AssetRef[];
  selectedNodeIds?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface AgentTextTarget {
  id: string;
  providerId: string;
  host: string;
  endpointId: string;
  accountAlias: string;
}

export interface AgentSession {
  textTarget?: AgentTextTarget;
  textOnly?: boolean;
  returnSessionId?: string;
  /** Local draft saved when the composer opens an isolated conversation. */
  localDraft?: { content: string; mentions?: MentionItem[]; attachments?: AssetRef[] };
  /** Opaque local account and workspace binding, independent of credential rotation. */
  accountOwner?: string;
  turnError?: AgentTurnError;
  canUndoDeletion?: boolean;
  id: string;
  projectId: string;
  canvasId?: string;
  title: string;
  titleCustomized?: boolean;
  pinned?: boolean;
  agentId: string;
  modelId: string;
  reasoning?: string;
  mode: AgentExecutionMode;
  permissionMode?: AgentPermissionMode;
  state?: AgentSessionState;
  threadId?: string;
  engineSwitchHistory?: string;
  /** Origin of the last untagged user message when continuing a pre-turn session. */
  legacyOrigin?: { messageId: string; agentId: string; canvasId: string };
  compactedSummary?: string;
  compactedAgentId?: string;
  compactedCanvasId?: string;
  compactedDecisions?: Array<{ agentId: string; canvasId: string; key: string; value: string; messageId: string }>;
  compactedAt?: number;
  turnActivity?: AgentTurnActivity;
  queuedMessages?: AgentQueuedMessage[];
  approvals?: AgentApproval[];
  turnChangedFiles?: Record<string, AgentFileOperation[]>;
  turnFeedback?: Record<string, AgentTurnFeedback>;
  lastTurnDurationMs?: number;
  lastTurnUsage?: AgentUsage;
  lastTurnId?: string;
  readTurnId?: string;
  error?: string;
  errorCode?: AgentErrorCode;
  billing?: LinkBilling;
  messages: AgentMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowJob {
  nodeFailures?: import('./workflow-scope.ts').NodeFailure[];
  batchWarning?: number;
  workflowJobId?: string;
  videoDispatch?: { status: 'submitting' | 'stopped'; workspaceId?: string };
  videoTask?: Pick<VideoOrder, 'taskId' | 'workspaceId' | 'status' | 'actualCostUsd'>;
  /** Monotonic executor update sequence so delayed HTTP poll snapshots never overwrite newer state transitions. */
  seq?: number;
  /** Number of unfinished videos ahead of this waiter in the shared workspace queue. */
  queueAhead?: number;
  /** Structured queueing reason for localized frontend copy. */
  queueReason?: 'video_slot' | 'workflow';
  /** Timestamp when active generation/cloud processing began (excluding local queue wait). */
  runningStartedAt?: string;
  /** Breakdown of queued vs dispatched child jobs when cancelling a workflow job. */
  cancelledSummary?: { cancelledQueued: number; stoppedDispatched: number };
  id: string;
  projectId: string;
  canvasId: string;
  nodeId?: string;
  kind: 'node' | 'workflow' | 'stitch' | 'director' | 'extract-entities' | 'export' | 'import' | 'template-project' | 'template-canvas' | 'asset-copy' | 'asset-upload' | 'sculta-build' | 'sculta-render' | 'agent-compact' | 'agent-message';
  cancellable?: boolean;
  status: 'queued' | 'running' | 'waiting' | 'completed' | 'error' | 'cancelled';
  progress: number;
  message?: string;
  startedAt: string;
  finishedAt?: string;
  totalCostUsd?: number;
  error?: string;
}

export interface MentionItem {
  kind: 'model' | 'node' | 'asset' | 'file' | 'entity' | 'skill';
  id: string;
  label: string;
  sublabel?: string;
  value: string;
  modality?: ModelModality;
  nodeType?: NodeType;
  relativePath?: string;
}

export type MaterialCategory =
  | 'character'
  | 'style'
  | 'palette'
  | 'composition'
  | 'rhythm'
  | 'camera';

export interface MaterialPreset {
  id: string;
  category: MaterialCategory;
  name: string;
  nameEn: string;
  description: string;
  promptSnippet: string;
  promptSnippetZh?: string;
  tags: string[];
  source: 'official' | 'user';
  aspectHint?: AspectRatio;
  swatchColors?: string[];
  thumbnailSvg?: string;
  characterSheet?: {
    appearance: string;
    wardrobe: string;
    voiceStyle?: string;
  };
}

export type AppEventType =
  | 'connected'
  | 'account:updated'
  | 'project:updated'
  | 'canvas:updated'
  | 'assets:updated'
  | 'node:updated'
  | 'job:progress'
  | 'agent:thinking'
  | 'agent:confirm'
  | 'studio:open'
  | 'agent:delta'
  | 'agent:tool'
  | 'agent:done'
  | 'agent:error'
  | 'agent:session';

export interface AppEvent {
  type: AppEventType;
  projectId?: string;
  canvasId?: string;
  nodeId?: string;
  sessionId?: string;
  jobId?: string;
  payload?: Record<string, unknown>;
  timestamp: string;
}

export interface ScultaStatus {
  available: boolean;
  mode: 'native' | 'npx' | 'missing';
  binaryPath?: string;
  version?: string;
  npxAvailable: boolean;
  hint?: string;
}

export interface ScultaPreset {
  id: string;
  name: string;
  nameEn: string;
  category: 'scene' | 'prop' | 'architecture';
  description: string;
  unit?: 'm' | 'mm';
  code: string;
}

export interface ScultaBuildResult {
  glbAsset: AssetItem;
  previewAsset?: AssetItem;
  blueprintAsset?: AssetItem;
  durationMs: number;
  lintSummary?: string;
  stdout?: string;
}

export type ProjectArchiveMode = 'full' | 'lightweight';

export interface ProjectExportOptions {
  mode?: ProjectArchiveMode;
  includeSessions?: boolean;
}

export interface ImportedBlockedNode {
  nodeId: string;
  label: string;
  modality: ModelModality;
  reason: string;
}
