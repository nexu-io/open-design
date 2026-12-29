import interactiveCopy from "./interactive-copy.json" with { type: "json" };
import type { InteractiveShareSummary } from "./interactive-share.ts";

/**
 * Shared Interactive Film-Game (互动影游) manifest, runtime state machine,
 * validation, simulation, media-swap, and export contracts.
 *
 * Strictly `erasableSyntaxOnly`-compatible with zero Node-only imports so
 * shared/, server/, mcp/, web/, and exported offline HTML players share one SSOT.
 */

export const INTERACTIVE_SCHEMA_VERSION = 1;

export type StoryAspectRatio = '16:9' | '9:16';

export type StoryVariableType = 'number' | 'boolean';
export type StoryVariableValue = number | boolean;
export type StoryVariableMap = Record<string, StoryVariableValue>;

export interface StoryVariableDef {
  id: string;
  name: string;
  type: StoryVariableType;
  initialValue: StoryVariableValue;
  min?: number;
  max?: number;
  showInHud?: boolean;
  hudLabel?: string;
  description?: string;
}

export type StoryComparisonOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte';

export interface StoryConditionClause {
  variableId: string;
  op: StoryComparisonOp;
  value: StoryVariableValue;
}

export interface StoryConditionGroup {
  mode: 'all' | 'any';
  clauses: StoryConditionClause[];
}

export type StoryEffectOp = 'set' | 'add' | 'sub' | 'toggle';

export interface StoryEffect {
  variableId: string;
  op: StoryEffectOp;
  value?: StoryVariableValue;
}

export type StoryNodeRole = 'main' | 'branch' | 'converge' | 'ending';

export type StoryEndingKind = 'good' | 'bad' | 'true' | 'hidden' | 'neutral';

export type StoryMediaKind = 'storyboard' | 'video' | 'image' | 'placeholder';

export interface StoryMediaSnapshot {
  kind: StoryMediaKind;
  assetPath?: string;
  url?: string;
  posterPath?: string;
  posterUrl?: string;
  audioPath?: string;
  audioUrl?: string;
  sourceCanvasNodeId?: string;
  sourceCanvasId?: string;
  sourceShotId?: string;
  /** Edited clip playable duration in milliseconds. */
  durationMs: number;
  trimStartMs?: number;
  trimEndMs?: number;
  placeholderConfirmed?: boolean;
}

export interface StoryMediaBinding extends StoryMediaSnapshot {
  /** Snapshot of the media binding before the last swap for 1-click rollback. */
  previousMedia?: StoryMediaSnapshot;
}

export interface StorySubtitleLine {
  id: string;
  startMs: number;
  endMs: number;
  speaker?: string;
  text: string;
}

export interface StoryChoice {
  id: string;
  label: string;
  targetNodeId: string | null;
  condition?: StoryConditionGroup;
  /** When condition is unmet: show disabled with hint or hide entirely. */
  lockedMode?: 'disabled' | 'hidden';
  lockedHint?: string;
  effects?: StoryEffect[];
  feedbackText?: string;
  hotkey?: string;
}

export interface StoryChoiceTrigger {
  /** 'at_end' pauses at clip end waiting for decision; 'at_time' opens at triggerAtMs. */
  mode: 'at_end' | 'at_time';
  triggerAtMs?: number;
  /** Optional timed decision window in ms. Omit to wait indefinitely without auto-selecting. */
  countdownMs?: number;
  timeoutChoiceId?: string;
  timeoutTargetNodeId?: string | null;
  pauseOnPrompt?: boolean;
}

/**
 * Branching interaction style at a decision node:
 * - drama_buttons: classic interactive-drama choice cards
 * - character_walk: playable character movement on stage (WASD / arrows / click-to-walk / touch pad)
 * - prop_drag: drag an interactive prop card onto a scene target zone
 * - scene_hotspots: click spatial hotspots positioned directly over the video frame
 */
export type BranchInteractionMode = 'drama_buttons' | 'character_walk' | 'prop_drag' | 'scene_hotspots';

export type StoryCharacterAvatarStyle = 'umbrella_traveler' | 'cyber_agent' | 'palace_empress' | 'custom';

export type StoryChoiceZoneIcon = 'door' | 'person' | 'key' | 'cup' | 'weapon' | 'signal' | 'flag';

export interface StoryCharacterActor {
  name: string;
  avatarStyle?: StoryCharacterAvatarStyle;
  accentColor?: string;
  /** Starting horizontal position in stage percent (0..100). */
  startX: number;
  /** Starting vertical position in stage percent (0..100). */
  startY: number;
  /** Movement speed in stage percent per second (default 36). */
  speedPctPerSec?: number;
}

export interface StoryChoiceZone {
  choiceId: string;
  /** Horizontal center on stage in percent (0..100). */
  xPct: number;
  /** Vertical center on stage in percent (0..100). */
  yPct: number;
  /** Interaction radius in stage percent (default 11). */
  radiusPct?: number;
  icon?: StoryChoiceZoneIcon;
  /** Short action hint shown on approach or prop card. */
  hint?: string;
}

export interface StoryBranchInteraction {
  mode: BranchInteractionMode;
  promptText?: string;
  actor?: StoryCharacterActor;
  zones?: StoryChoiceZone[];
  /** Target drop zone center in percent for prop_drag mode (default 50, 44). */
  dropTarget?: {
    xPct: number;
    yPct: number;
    label?: string;
  };
  /** Dwell duration inside a character_walk zone before auto-confirming (ms, default 650). */
  confirmDwellMs?: number;
  /** Keep compact accessible quick-choice buttons beneath the stage (default true). */
  allowButtonFallback?: boolean;
}

export type StoryTimedEventKind = 'variable_adjust' | 'condition_route' | 'hotspot' | 'qte';

export interface StoryConditionRouteBranch {
  id: string;
  label?: string;
  condition?: StoryConditionGroup;
  targetNodeId: string | null;
  effects?: StoryEffect[];
  isFallback?: boolean;
}

export interface StoryHotspotConfig {
  xPct: number;
  yPct: number;
  widthPct: number;
  heightPct: number;
  label: string;
  targetNodeId?: string | null;
  effects?: StoryEffect[];
  feedbackText?: string;
}

export interface StoryQteConfig {
  prompt: string;
  key: string;
  requiredTaps: number;
  windowMs: number;
  successTargetNodeId: string | null;
  failTargetNodeId: string | null;
  successEffects?: StoryEffect[];
  failEffects?: StoryEffect[];
  maxRetries?: number;
}

export interface StoryTimedEvent {
  id: string;
  kind: StoryTimedEventKind;
  /** Clip-relative timestamp in milliseconds. */
  triggerAtMs: number;
  endAtMs?: number;
  pauseClip?: boolean;
  label?: string;
  effects?: StoryEffect[];
  branches?: StoryConditionRouteBranch[];
  hotspot?: StoryHotspotConfig;
  qte?: StoryQteConfig;
}

export interface StoryEndingMeta {
  id: string;
  title: string;
  kind: StoryEndingKind;
  summary?: string;
}

export interface StoryStylePreset {
  id: string;
  labelZh: string;
  labelEn: string;
  prompt: string;
}

export const STORY_STYLE_PRESETS: ReadonlyArray<StoryStylePreset> = [
  {
    id: 'cinematic_realism',
    labelZh: interactiveCopy.styles.cinematic_realism,
    labelEn: 'Cinematic Realism',
    prompt: 'cinematic live-action film still, 35mm anamorphic lens, natural motivated lighting, shallow depth of field, rich film grain',
  },
  {
    id: 'anime_2d',
    labelZh: interactiveCopy.styles.anime_2d,
    labelEn: '2D Anime',
    prompt: 'high-budget 2D theatrical anime film style, crisp cel shading, expressive lighting, detailed atmospheric background',
  },
  {
    id: 'guofeng_3d',
    labelZh: interactiveCopy.styles.guofeng_3d,
    labelEn: 'Guofeng 3D',
    prompt: 'Chinese guofeng 3D stylized cinematic render, ornate silk textures, warm lantern rim light, misty palace atmosphere',
  },
  {
    id: 'cyberpunk_noir',
    labelZh: interactiveCopy.styles.cyberpunk_noir,
    labelEn: 'Cyberpunk Noir',
    prompt: 'rain-slicked cyberpunk neo-noir cinematography, cyan and magenta neon reflections, wet asphalt, moody chiaroscuro',
  },
  {
    id: 'suspense_thriller',
    labelZh: interactiveCopy.styles.suspense_thriller,
    labelEn: 'Suspense Thriller',
    prompt: 'atmospheric psychological thriller cinematography, cool teal shadows, warm amber practical accents, high-contrast framing',
  },
  {
    id: 'commercial_clean',
    labelZh: interactiveCopy.styles.commercial_clean,
    labelEn: 'Studio Commercial',
    prompt: 'clean luxury studio commercial photography, soft diffused key light, crisp macro product detail, modern editorial palette',
  },
];

export interface StoryCastMember {
  id: string;
  name: string;
  description?: string;
  /** Optional project-relative reference image path (e.g. assets/characters/... or assets/images/...). */
  referenceAssetPath?: string;
  referenceUrl?: string;
}

export interface StoryProductionSettings {
  stylePreset?: string;
  stylePrompt?: string;
  imageModel?: string;
  videoModel?: string;
  defaultDurationSec?: number;
  generateAudio?: boolean;
}

export type StoryProductionStage = 'draft' | 'storyboard' | 'video';

export interface StoryNodeGenerationMeta {
  stage: StoryProductionStage;
  lastModelId?: string;
  lastProviderId?: string;
  usedParentLastFrame?: boolean;
  updatedAt: string;
}

export interface StoryNode {
  id: string;
  code: string;
  title: string;
  role: StoryNodeRole;
  summary?: string;
  /** Shot/camera/lighting visual prompt for AI keyframe & video generation. */
  visualPrompt?: string;
  speaker?: string;
  dialogue?: string;
  subtitles?: StorySubtitleLine[];
  position: { x: number; y: number };
  media: StoryMediaBinding;
  generation?: StoryNodeGenerationMeta;
  nextNodeId?: string | null;
  choices: StoryChoice[];
  choiceTrigger?: StoryChoiceTrigger;
  branchInteraction?: StoryBranchInteraction;
  events: StoryTimedEvent[];
  ending?: StoryEndingMeta;
  characterIds?: string[];
}

export type InteractiveStorySourceKind = 'template' | 'canvas' | 'script' | 'blank' | 'import';

export interface InteractiveStoryDocument {
  schemaVersion: number;
  storyVersion: number;
  id: string;
  projectId: string;
  sourceCanvasId?: string;
  title: string;
  description?: string;
  aspectRatio: StoryAspectRatio;
  defaultBranchMode?: BranchInteractionMode;
  coverAssetPath?: string;
  coverUrl?: string;
  startNodeId: string;
  variables: StoryVariableDef[];
  /** Global cast library shared across all nodes without cluttering the story graph with reference edges. */
  cast?: StoryCastMember[];
  /** Global visual style and default AI generation models for this interactive story. */
  production?: StoryProductionSettings;
  nodes: StoryNode[];
  sourceKind?: InteractiveStorySourceKind;
  templateId?: string;
  revision?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InteractiveStorySummary {
  id: string;
  projectId: string;
  projectName?: string;
  sourceCanvasId?: string;
  title: string;
  description?: string;
  aspectRatio: StoryAspectRatio;
  coverUrl?: string;
  nodeCount: number;
  endingCount: number;
  variableCount: number;
  sourceKind?: InteractiveStorySourceKind;
  templateId?: string;
  storyVersion: number;
  publishable?: boolean;
  errorCount?: number;
  updatedAt: string;
  createdAt: string;
  share?: InteractiveShareSummary;
}

export type ValidationIssueCode =
  | 'missing_entry'
  | 'dangling_target'
  | 'dead_end'
  | 'unreachable_ending'
  | 'unreachable_node'
  | 'unsatisfiable_condition'
  | 'missing_media'
  | 'unconfirmed_placeholder'
  | 'timing_out_of_bounds'
  | 'illegal_cycle'
  | 'invalid_interaction';

export type ValidationSeverity = 'error' | 'warning' | 'info';

export interface ValidationIssue {
  id: string;
  code: ValidationIssueCode;
  severity: ValidationSeverity;
  nodeId?: string;
  edgeKey?: string;
  eventId?: string;
  choiceId?: string;
  message: string;
  fixHint: string;
  autoFixable?: boolean;
}

export type StoryEdgeKind =
  | 'choice'
  | 'sequential'
  | 'hidden_route'
  | 'qte_success'
  | 'qte_fail'
  | 'hotspot'
  | 'timeout';

export interface StoryEdgeDiagnostic {
  key: string;
  sourceNodeId: string;
  targetNodeId: string;
  kind: StoryEdgeKind;
  label?: string;
  status: 'valid' | 'hidden' | 'error';
  issueCodes: ValidationIssueCode[];
  reason?: string;
}

export interface VariableRangeSummary {
  min: StoryVariableValue;
  max: StoryVariableValue;
}

export interface EndingVariableRange {
  nodeId: string;
  endingId: string;
  endingTitle: string;
  endingKind: StoryEndingKind;
  reachable: boolean;
  pathCount: number;
  variableRanges: Record<string, VariableRangeSummary>;
}

export interface SharedMediaUsage {
  assetPath: string;
  nodeIds: string[];
}

export interface ValidationReport {
  valid: boolean;
  publishable: boolean;
  budgetExceeded: boolean;
  exploredStates: number;
  maxStatesBudget: number;
  issues: ValidationIssue[];
  edgeDiagnostics: StoryEdgeDiagnostic[];
  reachableNodeIds: string[];
  endingRanges: EndingVariableRange[];
  stats: {
    totalNodes: number;
    endingCount: number;
    choiceCount: number;
    sharedMediaAssets: SharedMediaUsage[];
  };
}

export type PlayTriggerKind =
  | 'start'
  | 'clip_end'
  | 'choice'
  | 'timeout'
  | 'condition_route'
  | 'hotspot'
  | 'qte_success'
  | 'qte_fail'
  | 'rewind'
  | 'variable_adjust';

export interface PlayTransitionTrace {
  seq: number;
  fromNodeId: string;
  toNodeId: string | null;
  trigger: PlayTriggerKind;
  triggerId?: string;
  label?: string;
  atMs: number;
  beforeVars: StoryVariableMap;
  afterVars: StoryVariableMap;
  reason: string;
}

export interface NodeEntrySnapshot {
  nodeId: string;
  entryVars: StoryVariableMap;
  pathBeforeEntry: string[];
  /** Earlier visits omitted from the bounded path, if any. */
  pathOffset?: number;
  previousChoiceNodeId?: string | null;
  enteredAtSeq: number;
}

export type PlaySessionStatus = 'title' | 'playing' | 'awaiting_choice' | 'awaiting_qte' | 'ended';

export interface PlaySessionState {
  storyId: string;
  storyVersion: number;
  currentNodeId: string;
  currentTimeMs: number;
  status: PlaySessionStatus;
  variables: StoryVariableMap;
  currentPath: string[];
  pathOffset?: number;
  unlockedNodeIds: string[];
  unlockedEndingIds: string[];
  lastChoiceNodeId: string | null;
  nodeSnapshots: Record<string, NodeEntrySnapshot>;
  processedEventKeys: string[];
  activePromptEventId: string | null;
  lastFeedback: string | null;
  trace: PlayTransitionTrace[];
  nextSeq: number;
  completedEnding: StoryEndingMeta | null;
  /** Number of retries used on the active QTE event if retryable. */
  qteRetriesUsed?: number;
}

export type PlayAction =
  | { type: 'start'; startNodeId?: string; initialVariables?: StoryVariableMap }
  | { type: 'time_update'; timeMs: number; isScrubbing?: boolean }
  | { type: 'clip_end'; actionKey?: string }
  | { type: 'choose'; choiceId: string; actionKey?: string }
  | { type: 'timeout'; actionKey?: string }
  | { type: 'hotspot_click'; eventId: string; actionKey?: string }
  | { type: 'qte_result'; eventId: string; success: boolean; actionKey?: string }
  | { type: 'rewind'; targetNodeId: string }
  | { type: 'rewind_last_choice' }
  | { type: 'restart' };

export interface PlayStepResult {
  state: PlaySessionState;
  changed: boolean;
  transitioned: boolean;
  newTraces: PlayTransitionTrace[];
}

export interface PlayerTreeNode {
  nodeId: string;
  code: string;
  title: string;
  role: StoryNodeRole;
  visibility: 'unlocked' | 'locked_frontier';
  isCurrent: boolean;
  isEnding: boolean;
  endingKind?: StoryEndingKind;
  posterUrl?: string;
  summary?: string;
  position: { x: number; y: number };
}

export interface PlayerSpoilerSafeTree {
  unlockPercent: number;
  unlockedCount: number;
  totalNodes: number;
  unlockedEndings: number;
  totalEndings: number;
  nodes: PlayerTreeNode[];
  edges: Array<{
    source: string;
    target: string;
    locked: boolean;
    hiddenRoute: boolean;
  }>;
}

export interface InteractiveSaveSnapshot {
  schemaVersion: number;
  storyId: string;
  storyVersion: number;
  savedAt: string;
  session: PlaySessionState;
}

export interface SaveRestoreResult {
  ok: boolean;
  session?: PlaySessionState;
  reason?: 'invalid_format' | 'story_mismatch' | 'version_mismatch' | 'missing_node';
  message?: string;
}

export interface OutOfBoundsEventItem {
  eventId: string;
  label: string;
  triggerAtMs: number;
  maxAllowedMs: number;
}

export interface MediaSwapReport {
  nodeId: string;
  affectedNodeIds: string[];
  previousDurationMs: number;
  nextDurationMs: number;
  outOfBoundsEvents: OutOfBoundsEventItem[];
  choiceTriggerOutOfBounds?: {
    triggerAtMs: number;
    maxAllowedMs: number;
  };
}

export interface SimulationStepInput {
  type: 'choose' | 'timeout' | 'clip_end' | 'hotspot_click' | 'qte_result';
  choiceId?: string;
  eventId?: string;
  success?: boolean;
  atMs?: number;
}

export interface SimulationRequest {
  startNodeId?: string;
  initialVariables?: StoryVariableMap;
  steps?: SimulationStepInput[];
  /** When true, enumerate all reachable paths within budget instead of a single scripted run. */
  enumerateAll?: boolean;
  maxStatesBudget?: number;
}

export interface SimulatedPathSummary {
  nodeSequence: string[];
  finalVariables: StoryVariableMap;
  ending: StoryEndingMeta | null;
  status: PlaySessionStatus;
  trace: PlayTransitionTrace[];
}

export interface SimulationResult {
  ok: boolean;
  deterministic: true;
  run?: SimulatedPathSummary;
  enumeratedPaths?: SimulatedPathSummary[];
  budgetExceeded?: boolean;
  exploredStates?: number;
  reachableEndingIds: string[];
  totalEndings: number;
}

export interface InteractiveTemplateTopologyNode {
  id: string;
  /** Normalized horizontal coordinate in 0..100 for vector card preview. */
  x: number;
  /** Normalized vertical coordinate in 0..100 for vector card preview. */
  y: number;
  role: StoryNodeRole;
  hasChoice?: boolean;
}

export interface InteractiveTemplateTopologyEdge {
  from: string;
  to: string;
  dashed?: boolean;
}

export interface InteractiveTemplateTopology {
  nodes: InteractiveTemplateTopologyNode[];
  edges: InteractiveTemplateTopologyEdge[];
}

export type InteractiveTemplateKind = 'playable' | 'skeleton';

export type InteractiveTemplateDifficulty = 'beginner' | 'intermediate' | 'advanced';

export type InteractiveTemplateSource = 'builtin' | 'prism' | 'repository';

export interface InteractiveTemplateMeta {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  aspectRatio: StoryAspectRatio;
  nodeCount: number;
  endingCount: number;
  interactionCount?: number;
  tags: string[];
  kind?: InteractiveTemplateKind;
  category?: string;
  difficulty?: InteractiveTemplateDifficulty;
  topology?: InteractiveTemplateTopology;
  featured?: boolean;
  source?: InteractiveTemplateSource;
  coverUrl?: string;
  previewVideoUrl?: string;
  hasRealVideo?: boolean;
  bundleBytes?: number;
  author?: string;
  badge?: string;
}

export interface StoryNodeGenerateRequest {
  nodeId: string;
  target: 'image' | 'video';
  prompt?: string;
  model?: string;
  providerId?: string;
  durationSec?: number;
  generateAudio?: boolean;
  /** Automatically extract the primary incoming parent's last video frame (or still) for visual continuity. */
  inheritParentLastFrame?: boolean;
  /** Explicit parent node ID when a converge node has multiple parents. */
  parentNodeId?: string;
  /** Include bound cast member reference images when generating. */
  useCastReferences?: boolean;
}

export interface StoryBatchGenerateRequest {
  target: 'image' | 'video';
  nodeIds?: string[];
  /** Skip nodes already at or past the target production stage (default true). */
  onlyMissing?: boolean;
  model?: string;
  providerId?: string;
  durationSec?: number;
  generateAudio?: boolean;
  inheritParentLastFrame?: boolean;
  useCastReferences?: boolean;
}

export interface StoryNodeGenerateResult {
  story: InteractiveStoryDocument;
  validation: ValidationReport;
  nodeId: string;
  target: 'image' | 'video';
  assetPath: string;
  posterPath?: string;
  modelId: string;
  providerId: string;
  estimatedCostUsd: number;
  usedParentLastFrame: boolean;
  parentNodeId?: string;
  report: MediaSwapReport;
}

export interface StoryBatchGenerateResult {
  story: InteractiveStoryDocument;
  validation: ValidationReport;
  target: 'image' | 'video';
  generatedNodeIds: string[];
  skippedNodeIds: string[];
  failedNodes: Array<{ nodeId: string; message: string }>;
  totalEstimatedCostUsd: number;
}

export interface StoryCanvasLinkRequest {
  nodeId: string;
  canvasId?: string;
  nodeType?: 'image' | 'video';
}

export interface StoryCanvasLinkResult {
  story: InteractiveStoryDocument;
  validation: ValidationReport;
  nodeId: string;
  canvasId: string;
  canvasNodeId: string;
  created: boolean;
}

export interface StoryCanvasSyncRequest {
  nodeId: string;
}

export interface StoryCanvasSyncResult {
  story: InteractiveStoryDocument;
  validation: ValidationReport;
  nodeId: string;
  canvasId: string;
  canvasNodeId: string;
  synced: boolean;
  mediaKind?: StoryMediaKind;
  report?: MediaSwapReport;
  reason?: string;
}

export interface InteractiveExportOptions {
  format: 'html' | 'zip';
  allowPlaceholders?: boolean;
}

export interface InteractiveExportSummary {
  format: 'html' | 'zip';
  filename: string;
  sizeBytes: number;
  dedupedAssetCount: number;
  referencedAssetCount: number;
  nodeCount: number;
  endingCount: number;
  validation: ValidationReport;
}

export interface StoryVideoRenderResult {
  story: InteractiveStoryDocument;
  validation: ValidationReport;
  renderedNodeIds: string[];
  skippedNodeIds: string[];
  engine: 'procedural_animatic' | 'example_ai_video' | 'ken_burns_still' | 'mixed';
}
