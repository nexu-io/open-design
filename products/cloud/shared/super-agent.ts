import type { PaidGenerationPolicy, PilotInputPolicy } from './pilot-media-policy.ts';
export type { PaidGenerationPolicy, PilotMediaPolicy } from './pilot-media-policy.ts';
import type { SuperAgentLiveMediaRemoteEndpoint, SuperAgentLiveMediaRemoteFields } from './live-media-types.ts';
import type { AudioKind } from './audio-kind.ts'; import type { WorkflowChannelPack } from './workflow-channel.ts';
export type { SuperAgentLiveMediaRemoteEndpoint };
import type { CatalogDimension } from './model-catalog.ts';
import type { BrowserPickedElement, BrowserRect } from './browser.ts';
import { designScenarios, findDesignScenario, type DesignScenarioId } from './design-project.ts';
import type { ExternalMcpOrigin, SuperAgentExternalHandoff, SuperAgentExternalTaskSummary } from './external-mcp-origin.ts';
import { isGameCatalogListId } from './game-tools.ts';
import type { SuperAgentTuningCard } from './game-tuning.ts';
import type { TurnContextClarification } from './agent-turn-context.ts';
import {
  DEFAULT_CHOICE_CARD_ACTION_LABEL,
  DEFAULT_CONCEPT_ART_LABEL,
  MAX_CHOICE_CARD_GROUPS,
  MAX_CHOICE_CARD_OPTIONS_PER_GROUP,
  extractSuperAgentChoiceCardFromText,
  findChoiceCardOriginTurn,
  hasReferenceUrl,
  hasStreamingChoiceCardFence,
  isSuperAgentInteractionTrack,
  resolveChoiceCardDefaultSelections,
  resolveSuperAgentTurnTrack,
  resolveTurnContextClarification,
  sanitizeChoiceCardSelections,
  sanitizeSuperAgentChoiceCard,
  stripStreamingChoiceCardFence,
  summarizeChoiceCardSelections,
  type ResolveTurnTrackInput,
  type ResolvedTurnTrack,
  type SuperAgentChoiceCard,
  type SuperAgentChoiceCardResponse,
  type SuperAgentChoiceCardSubmission,
  type SuperAgentChoiceGroup,
  type SuperAgentChoiceOption,
  type SuperAgentConceptArtOption,
  type SuperAgentInteractionTrack,
} from './super-agent-choice-card.ts';
import { inferGameStudioActionSubAction } from './kernel-arg-normalization.ts';
import { normalizeGameKernelArgs } from './opendesign-kernel-tools.ts';
import { classifyPilotImageToolEvent, resolvePilotImageToolSemantics } from './pilot-image-tool-semantics.ts';
import type { ProviderSetupEntry } from './workspace-url.ts';
import type { SuperAgentErrorCode } from '../tracking/tool-fields.ts';

export type {
  ExternalMcpOrigin,
  SuperAgentExternalHandoff,
  SuperAgentExternalTaskSummary,
  ResolveTurnTrackInput,
  ResolvedTurnTrack,
  SuperAgentChoiceCard,
  SuperAgentChoiceCardResponse,
  SuperAgentChoiceCardSubmission,
  SuperAgentChoiceGroup,
  SuperAgentChoiceOption,
  SuperAgentConceptArtOption,
  SuperAgentInteractionTrack,
};

export {
  DEFAULT_CHOICE_CARD_ACTION_LABEL,
  DEFAULT_CONCEPT_ART_LABEL,
  MAX_CHOICE_CARD_GROUPS,
  MAX_CHOICE_CARD_OPTIONS_PER_GROUP,
  extractSuperAgentChoiceCardFromText,
  findChoiceCardOriginTurn,
  hasReferenceUrl,
  hasStreamingChoiceCardFence,
  isSuperAgentInteractionTrack,
  resolveChoiceCardDefaultSelections,
  resolveSuperAgentTurnTrack,
  resolveTurnContextClarification,
  sanitizeChoiceCardSelections,
  sanitizeSuperAgentChoiceCard,
  stripStreamingChoiceCardFence,
  summarizeChoiceCardSelections,
};

export {
  DEFAULT_SUPER_AGENT_PREFERENCES,
  SUPER_AGENT_API,
  superAgentIntentMeta,
  type SuperAgentDesignModuleId,
} from './super-agent-shell.ts';

export const SUPER_AGENT_DESIGN_MODULES: readonly (DesignScenarioId | 'image')[] = [
  'image',
  ...designScenarios.map(scenario => scenario.id),
];

/**
 * Strip host-specific MCP prefixes from an OpenMotion tool name so every engine
 * reports the canonical `openmotion_*` name.
 *
 * - Claude/Codex style: `mcp__openmotion__openmotion_x`, `mcp_openmotion_openmotion_x`
 *   (the `opendesign` and `opengame` server names are accepted too).
 * - ACP `<server>_<tool>` style (OpenCode joins the relay server name `openmotion`
 *   and the tool name with `_`): `openmotion_openmotion_x`, plus `.`, `:`, `/` or `-`
 *   separators used by other hosts.
 *
 * A canonical name such as `openmotion_open_preview` is returned unchanged; the
 * server-prefix form is only stripped when what remains is itself `openmotion_*`.
 */
export function normalizeOpenMotionToolName(toolName: string): string {
  return toolName
    .replace(/^mcp_+(?:openmotion|opendesign|opengame)_+/, '')
    .replace(/^(?:mcp[_.:/-]+)?(?:openmotion|opendesign|opengame)(?:_+|[.:/-]+)(?=(?:openmotion|opendesign)_)/, '');
}

export type CanonicalGameToolAction =
  | 'create'
  | 'duplicate'
  | 'get'
  | 'list'
  | 'read_file'
  | 'write_files'
  | 'update_meta'
  | 'set_status'
  | 'validate'
  | 'simulate'
  | 'playtest'
  | 'capture_cover'
  | 'trailer'
  | 'tune'
  | 'export'
  | 'publish'
  | 'wechat'
  | 'present';

/**
 * Map both legacy `openmotion_game_*` / `openmotion_present_artifact` calls and
 * Kernel v2 `opendesign_*` game calls to one canonical game action so gateway
 * lifecycle hooks, tuning cards, and Studio progress indicators stay aligned.
 */
export function resolveCanonicalGameToolAction(
  toolName: string,
  rawArgs: Record<string, unknown> = {},
): CanonicalGameToolAction | undefined {
  const stripped = normalizeOpenMotionToolName((toolName || '').trim());
  const normalized = stripped.replace(/^motion_/, 'openmotion_');

  if (normalized === 'openmotion_present_artifact') {
    return rawArgs.kind === 'game-project' ? 'present' : undefined;
  }
  if (normalized.startsWith('openmotion_game_')) {
    const suffix = normalized.slice(16);
    switch (suffix) {
      case 'create':
      case 'read_file':
      case 'write_files':
      case 'update_meta':
      case 'set_status':
      case 'validate':
      case 'simulate':
      case 'playtest':
      case 'capture_cover':
      case 'trailer':
      case 'tune':
      case 'publish':
      case 'wechat':
        return suffix;
      case 'get':
        return isGameCatalogListId(rawArgs.id) ? 'list' : 'get';
      default:
        return undefined;
    }
  }

  if (!stripped.startsWith('opendesign_')) return undefined;
  const normalizedArgs = normalizeGameKernelArgs(stripped, rawArgs);
  const args = (normalizedArgs && typeof normalizedArgs === 'object' && !Array.isArray(normalizedArgs)
    ? normalizedArgs
    : rawArgs) as Record<string, unknown>;
  const studio = typeof args.studio === 'string' ? args.studio : '';
  const action = typeof args.action === 'string' ? args.action : '';
  const target = typeof args.target === 'string' ? args.target : '';

  switch (stripped) {
    case 'opendesign_project_write':
      if (studio !== 'game') return undefined;
      if (action === 'create' || action === 'duplicate' || action === 'update_meta' || action === 'set_status') {
        return action;
      }
      return undefined;
    case 'opendesign_project_read':
      if (studio !== 'game') return undefined;
      if (action === 'list') return 'list';
      if (action === 'get') return isGameCatalogListId(args.projectId ?? args.id) ? 'list' : 'get';
      return undefined;
    case 'opendesign_file_read':
      return studio === 'game' ? 'read_file' : undefined;
    case 'opendesign_file_write':
      return studio === 'game' && action === 'write' ? 'write_files' : undefined;
    case 'opendesign_verify':
      if (studio !== 'game') return undefined;
      if (args.verifier === 'validate' || args.verifier === 'simulate' || args.verifier === 'playtest') {
        return args.verifier;
      }
      return undefined;
    case 'opendesign_studio_action':
      if (studio !== 'game') return undefined;
      if (action === 'capture_cover' || action === 'trailer' || action === 'tune' || action === 'export') {
        return action;
      }
      return undefined;
    case 'opendesign_publish':
      if (target === 'local_market') return 'publish';
      if (target === 'wechat_minigame') return 'wechat';
      return undefined;
    case 'opendesign_present':
      return target === 'artifact' && studio === 'game' ? 'present' : undefined;
    default:
      return undefined;
  }
}

export type SuperAgentEngine = string;
export type SuperAgentPermissionMode = 'on-request' | 'auto';
export type SuperAgentFollowUpMode = 'steer' | 'queue';

export const DEFAULT_SUPER_AGENT_APPROVAL_TIMEOUT_MS = 5 * 60_000;
export const MIN_SUPER_AGENT_APPROVAL_TIMEOUT_MS = 100;
export const MAX_SUPER_AGENT_APPROVAL_TIMEOUT_MS = 30 * 60_000;

export function isPaidGenerationPolicy(value: unknown): value is PaidGenerationPolicy {
  return value === 'auto' || value === 'ask' || value === 'forbid';
}

export type SuperAgentPreferences = {
  /** Allow Super Agent to automatically run multimodal asset generation without per-call confirmation prompts. Defaults to true. */
  autoMultimodalGeneration: boolean;
  /** Explicit paid generation policy ('auto' | 'ask' | 'forbid'). When unset, derives from autoMultimodalGeneration (true -> 'auto', false -> 'ask'). */
  paidGenerationPolicy?: PaidGenerationPolicy;
  /** Maximum time (ms) an unanswered approval waits before auto-declining with APPROVAL_TIMED_OUT. Defaults to 5 minutes. */
  approvalTimeoutMs?: number;
  /** When true, immediately reject approval-gated calls without entering 'waiting' state (ideal for headless/eval runs). */
  failFastOnApproval?: boolean;
  /** The cloud model (`<provider>/<id>`) the user last picked, preselected when they come back. Absent until they pick one. */
  cloudModel?: string;
};

export function resolvePaidGenerationPolicy(
  prefs?: Partial<SuperAgentPreferences> | null,
  env?: Record<string, string | undefined>,
): PaidGenerationPolicy {
  if (isPaidGenerationPolicy(prefs?.paidGenerationPolicy)) return prefs.paidGenerationPolicy;
  const envPolicy = env?.OPENMOTION_PAID_GENERATION_POLICY?.trim().toLowerCase();
  if (isPaidGenerationPolicy(envPolicy)) return envPolicy;
  if (typeof prefs?.autoMultimodalGeneration === 'boolean') {
    return prefs.autoMultimodalGeneration ? 'auto' : 'ask';
  }
  return 'auto';
}

export type SuperAgentResourceKind =
  | 'asset'
  | 'file'
  | 'folder'
  | 'chat'
  | 'brand-kit'
  | 'motion-template' | 'social-template'
  | 'design-template'
  | 'skill'
  | 'design-skill'
  | 'design-project'
  | 'motion-project'
  | 'tv-project'
  | 'workflow'
  | 'model'
  | 'game-project'
  | 'browser-annotation';

export type SuperAgentMotionClipSelection = {
  id: string;
  label: string;
  kind: string;
  tag?: string;
  start: number;
  duration: number;
  track?: number;
  sourceFile?: string;
  selector?: string;
  hfId?: string;
  src?: string;
};

export type SuperAgentEditorElementSelection = {
  label: string;
  tagName: string;
  selector: string;
  hfId?: string;
  sourceFile?: string;
  text?: string;
};

export type SuperAgentBrowserAnnotation = {
  mode:
    | 'select'
    | 'region'
    | 'draw'
    | 'screenshot'
    | 'console'
    | 'motion-selection'
    | 'design-comment'
    | 'code-selection';
  pageUrl: string;
  pageTitle?: string;
  comment?: string;
  element?: BrowserPickedElement;
  region?: BrowserRect;
  viewport?: { width: number; height: number };
  strokeCount?: number;
  strokeBounds?: BrowserRect;
  screenshotUrl?: string;
  screenshotPath?: string;
  screenshotSource?: 'saved-design-comment';
  consoleErrors?: string[];
  artifactId?: string;
  artifactKind?: SuperAgentArtifactKind;
  projectId?: string;
  revision?: string;
  filePath?: string;
  lineRange?: { start: number; end: number };
  codeSnippet?: string;
  slideIndex?: number;
  slideCount?: number;
  commentId?: string;
  compositionPath?: string;
  timeSec?: number;
  durationSec?: number;
  fps?: number;
  timeRange?: { start: number; end: number };
  timelineClips?: SuperAgentMotionClipSelection[];
  selectedElements?: SuperAgentEditorElementSelection[];
  keyframeCount?: number;
};

const hostedPackageTargets = ['crazygames', 'xiaohongshu', 'openpaas', 'playgama'] as const;
export type HostedPackageTarget = (typeof hostedPackageTargets)[number];
export function isHostedPackageTarget(value: unknown): value is HostedPackageTarget {
  return hostedPackageTargets.some(target => target === value);
}

export type SuperAgentResourceAttachment = {
  id: string; runId?: string; workflowChannel?: WorkflowChannelPack;
  kind: SuperAgentResourceKind;
  /** Publish panel selection. versionId identifies the selected game revision. */
  publishTarget?: 'taptap' | 'compliance' | HostedPackageTarget;
  publishAction?: 'guide' | 'sdk' | 'fix' | 'remake';
  /** Source labels of failed Studio checks (or allowlisted compliance rule IDs for publishTarget='compliance'). */
  publishChecks?: string[];
  /** Whether China store compliance checks are included when publishTarget='compliance'. */
  publishChinaStore?: boolean;
  title: string;
  subtitle?: string;
  prompt?: string;
  playableAd?: boolean;
  modality?: 'image' | 'video' | 'audio' | '3d';
  assetId?: string;
  versionId?: string;
  scenario?: string;
  previewUrl?: string; uploadLabel?: string; submitHint?: string;
  swatches?: string[];
  tags?: string[];
  filePath?: string;
  rootKey?: string;
  artifactId?: string;
  sizeBytes?: number;
  mimeType?: string;
  chatId?: string;
  updatedAt?: number;
  annotation?: SuperAgentBrowserAnnotation;
};

export { resourceAttachmentKey } from './resourceAttachmentKey.ts';

export function formatAttachmentBytes(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export type SuperAgentResourceCounts = {
  assets: number;
  brandKits: number;
  officialBrandKits: number;
  motionTemplates: number;
  designTemplates: number;
  skills: number;
  designSkills: number;
  designProjects: number;
  motionProjects: number;
  mediaProvidersAvailable: number;
  workflows?: number;
  models?: number;
  games?: number;
};

export type SuperAgentResourceGroup = {
  key: string;
  count: number;
  samples: Array<{
    id: string;
    kind: SuperAgentResourceKind;
    title: string;
    subtitle?: string;
    tags?: string[];
  }>;
};

export type SuperAgentResourceCatalog = {
  counts: SuperAgentResourceCounts;
  items: SuperAgentResourceAttachment[];
  groups?: SuperAgentResourceGroup[];
  generatedAt: number;
  assetPage?: { total: number; nextOffset: number | null };
};

export type SuperAgentArtifactKind =
  | 'design-project'
  | 'motion-project'
  | 'motion-export'
  | 'asset-image'
  | 'asset-video'
  | 'asset-audio'
  | 'asset-3d'
  | 'brand-kit'
  | 'game-project'
  | 'workspace-file'
  | 'model-catalog'
  | 'web';

export type SuperAgentGameBuildPhase = 'building' | 'playable_preview' | 'ready';

export type SuperAgentLiveMediaModality = 'image' | 'audio' | 'video' | '3d';
export type SuperAgentLiveMediaState = 'queued' | 'running' | 'completed' | 'failed';

export type MediaDebitReference = {
  requestId: string;
  modality: SuperAgentLiveMediaModality;
  artifactId?: string;
};

export type SuperAgentLiveMediaJob = SuperAgentLiveMediaRemoteFields & {
  id: string;
  modality: SuperAgentLiveMediaModality;
  title: string;
  capabilityId?: string;
  state: SuperAgentLiveMediaState;
  /** Real backend stage identifier (submitting, queued*, uploading, generating, 3D phases, remote_ready, downloading, saving, terminal). */
  stage?: string;
  queueReason?: 'concurrency_limit' | 'server_busy';
  concurrencyLimit?: number;
  progress?: number;
  startedAt: number;
  updatedAt: number;
  finishedAt?: number;
  artifactId?: string;
  assetId?: string;
  versionId?: string;
  previewUrl?: string;
  mimeType?: string;
  /** True when a failed attempt was superseded by another active or completed asset in the same turn. */
  superseded?: boolean;
  errorSummary?: string;
};

export type SuperAgentArtifact = import('./export-spec.ts').MotionExportArtifactFields & {
  id: string;
  kind: SuperAgentArtifactKind;
  title: string;
  catalogQuery?: string;
  catalogDimension?: CatalogDimension;
  subtitle?: string;
  playableAd?: boolean;
  /** False when viewing another teammate's team-visible project inside a team workspace. */
  isOwner?: boolean;
  projectId?: string;
  sessionId?: string;
  scenario?: string;
  entry?: string;
  revision?: string;
  /** Playable game lifecycle stage inside an active Super Agent build turn. */
  buildPhase?: SuperAgentGameBuildPhase;
  /** Revision token advanced only when runnable game files pass validation or reach ready/published. */
  playableRevision?: string;
  assetId?: string;
  versionId?: string;
  animation?: string;
  kitId?: string;
  jobId?: string;
  url?: string;
  previewUrl?: string;
  downloadUrl?: string;
  mimeType?: string;
  filePath?: string;
  rootKey?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
  durationSec?: number;
  /** Compact amplitude bars (0..100) for inline supporting audio previews. */
  waveform?: number[];
  audioKind?: AudioKind;
  /** True when an image asset was generated with an explicit transparent background. */
  transparent?: boolean;
  /** Optional 3D mesh summary extracted from GLB metadata. */
  animationCount?: number;
  triangleCount?: number;
  createdAt: number;
  updatedAt: number;
  /** Monotonic timestamp bumped when an artifact is explicitly presented/opened in the Artifact Viewer. */
  presentedAt?: number;
  /** Last request to show this asset. Background job updates never advance this timestamp. */
  assetPresentationAt?: number;
};

export function isPlayableAdArtifact(item: Pick<SuperAgentArtifact | SuperAgentResourceAttachment, 'kind' | 'playableAd' | 'subtitle'>): boolean {
  return item.kind === 'game-project'
    && (item.playableAd ?? /(?:^|·)\s*(?:Playable ad|广告游戏|赚钱小游戏)\s*$/i.test(item.subtitle ?? ''));
}

export type SuperAgentToolCategory =
  | 'file_read'
  | 'file_write'
  | 'file_edit'
  | 'file_delete'
  | 'command'
  | 'search'
  | 'web'
  | 'mcp'
  | 'agent'
  | 'tool';

export type SuperAgentFileOperation = {
  action: 'read' | 'create' | 'edit' | 'delete' | 'move';
  path: string;
  oldPath?: string;
  lineStart?: number;
  lineEnd?: number;
  addedLines?: number;
  removedLines?: number;
  diffPreview?: string;
  artifactId?: string;
  binary?: boolean;
  sizeBytes?: number;
  previewUrl?: string;
};

export type SuperAgentPlanEntry = {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
  priority?: 'low' | 'medium' | 'high';
};

export type SuperAgentUsage = {
  /** Inclusive of both cache reads and writes when reported. */
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens?: number;
  reasoningOutputTokens?: number;
  thoughtTokens?: number;
  totalTokens?: number;
};

export type SuperAgentTurnActivity = {
  phase: 'connecting' | 'thinking' | 'tool' | 'streaming' | 'waiting_approval';
  label?: string;
  startedAt: number;
  updatedAt: number;
  activeToolName?: string;
  plan?: SuperAgentPlanEntry[];
  usage?: SuperAgentUsage;
  liveMediaJobs?: SuperAgentLiveMediaJob[];
};

/** A Pilot turn blocked until the user addresses a billing or model access issue. */
export type SuperAgentPilotFailure =
  | { code: 'quota_exceeded'; canContinue: false; guidance: 'top_up' }
  | { code: 'model_not_entitled'; canContinue: false; guidance: 'upgrade' }
  | { code: 'model_unavailable'; canContinue: false; guidance: 'choose_model' };

export type SuperAgentActionCardKind =
  | 'sign_in'
  | 'upgrade_free'
  | 'upgrade_go'
  | 'upgrade_tier'
  | 'top_up'
  | 'concurrency_limit'
  | 'billing_attention'
  | 'configure_key'
  | 'web_publish_sign_in';

export type SuperAgentActionCard = {
  id: string;
  kind: SuperAgentActionCardKind;
  entry: ProviderSetupEntry;
  provider?: string;
  targetKind?: 'design' | 'game' | 'html' | 'motion';
  targetId?: string;
  activeCount?: number;
  limitCount?: number;
  currentPlan?: string;
};

/** Shared monetization error classifiers used by both gateway extraction and timeline paused-card suppression. */
export const SUPER_AGENT_PLAN_ENTITLEMENT_ERROR_RE = /requires OpenDesign Plus|plan does not include|upgrade to (?:OpenDesign )?Plus|tier_model_not_entitled|tier_request_kind_not_entitled|model_access_denied|signup_grant_required|signup_grant_restricted|signup_grant_unsupported_operation/i;
export const SUPER_AGENT_LOW_BALANCE_ERROR_RE = /balance is too low|insufficient[_ ]balance|insufficient[_ ]credits|insufficient[_ ]quota|credits[_ ]exhausted|out of credits|quota[_ ]exceeded|quota depleted|billing[_ ]past[_ ]due|signup_grant_(?:exhausted|expired|insufficient|unavailable)|\b402\b/i;
export const SUPER_AGENT_CONCURRENCY_LIMIT_ERROR_RE = /concurrency[_ ]limit(?:_exceeded)?|video_concurrency_limit_exceeded|too_many_concurrent_tasks|tier_limit_exceeded|concurrent tasks limit/i;
export const SUPER_AGENT_BILLING_ATTENTION_ERROR_RE = /billing[_ ]past[_ ]due|subscription[_ ]past[_ ]due|payment[_ ]method[_ ]required|billing needs attention/i;
export const SUPER_AGENT_SIGN_IN_ERROR_RE = /OPENDESIGN_SIGN_IN_REQUIRED|AUTH_REQUIRED|sign-in is no longer accepted|Sign in with OpenDesign/i;

export function matchesSuperAgentMonetizationError(
  errorText: string,
  cards: readonly Pick<SuperAgentActionCard, 'kind'>[],
): boolean {
  for (const card of cards) {
    switch (card.kind) {
      case 'billing_attention':
        if (SUPER_AGENT_BILLING_ATTENTION_ERROR_RE.test(errorText)) return true;
        break;
      case 'top_up':
        if (SUPER_AGENT_LOW_BALANCE_ERROR_RE.test(errorText)) return true;
        break;
      case 'concurrency_limit':
        if (SUPER_AGENT_CONCURRENCY_LIMIT_ERROR_RE.test(errorText)) return true;
        break;
      case 'upgrade_free':
      case 'upgrade_go':
      case 'upgrade_tier':
        if (SUPER_AGENT_PLAN_ENTITLEMENT_ERROR_RE.test(errorText)) return true;
        break;
      case 'sign_in':
      case 'web_publish_sign_in':
        if (SUPER_AGENT_SIGN_IN_ERROR_RE.test(errorText)) return true;
        break;
      default:
        break;
    }
  }
  return false;
}

export type SuperAgentToolValidation = {
  passed: boolean;
  verifier?: string;
};

export type SuperAgentToolEvent = {
  callId: string;
  tool: string;
  label: string;
  status: 'running' | 'completed' | 'failed' | 'blocked';
  category?: SuperAgentToolCategory;
  /** Structured UI semantics emitted by backend so timeline rendering does not parse tool names. */
  domain?: string;
  operation?: string;
  readOnly?: boolean;
  progressKey?: string;
  healKey?: string;
  validation?: SuperAgentToolValidation;
  command?: string;
  exitCode?: number;
  fileOp?: SuperAgentFileOperation;
  files?: SuperAgentFileOperation[];
  durationMs?: number;
  summary?: string;
  inputPreview?: string;
  outputPreview?: string;
  validationPassed?: boolean;
  artifactId?: string;
  actionCard?: SuperAgentActionCard;
  tuningCard?: SuperAgentTuningCard;
  startedAt: number;
  finishedAt?: number;
};

export type SuperAgentContextTag = {
  kind: 'mode' | 'param' | 'skill';
  label: string;
  /** Absence on legacy turns means no selection was recorded. */
  source?: 'explicit' | 'default';
  optionKey?: string;
  icon?: string;
  designScenario?: DesignScenarioId;
  /** Exact catalog slug for `optionKey="designSystemId"` while `label` stays human-readable. */
  designSystemId?: string;
  tone?: 'coding' | 'agent' | 'image' | 'video' | 'audio';
};

export type SuperAgentPromptSegment =
  | { type: 'text'; text: string }
  | { type: 'mention'; attachmentKey: string; label: string; kind: SuperAgentResourceKind };

export type SuperAgentMessagePhase = 'commentary' | 'partial_answer' | 'final_answer';

export function normalizeSuperAgentMessagePhase(value: unknown): SuperAgentMessagePhase | undefined {
  return value === 'commentary' || value === 'partial_answer' || value === 'final_answer' ? value : undefined;
}

export type SuperAgentMessage = {
  id: string;
  role: 'user' | 'assistant' | 'tool' | 'reasoning';
  text: string;
  createdAt: number;
  status?: 'streaming' | 'completed';
  phase?: SuperAgentMessagePhase;
  durationMs?: number;
  /** User turns only: persisted terminal outcome for Pilot turns so follow-ups preserve prior failed/stopped badges. */
  turnOutcome?: 'completed' | 'failed' | 'cancelled';
  attachments?: SuperAgentResourceAttachment[];
  segments?: SuperAgentPromptSegment[];
  contextTags?: SuperAgentContextTag[];
  /** User turns only: the composer's hidden task instructions (selected model and generation parameters). */
  hiddenInstructions?: string;
  /** User turns only: the creation mode the turn was sent with (e.g. coding), so a retry runs the same path. */
  mode?: SuperAgentModeId;
  /** User turns only: canonical Tracking v2 turn_id when it differs from message.id (e.g. Pilot turns). */
  trackingTurnId?: string;
  /** Project IDs with a new version recorded by this completed Pilot turn. */
  savedDesignProjectIds?: string[];
  motionExportJobIds?: string[]; // Retain the requesting turn across asynchronous exports.
  /** User turns only: resolved interaction track (`direct` vs `creative-align`). */
  interactionTrack?: SuperAgentInteractionTrack;
  /** User turns only: whether this client/turn supports rendering an interactive Choice Card. */
  supportsChoiceCard?: boolean;
  /** User turns only: optional L4 clarification guard derived from the resolved interaction track. */
  clarification?: TurnContextClarification;
  /** Assistant turns only: optional structured Choice Card for Turn 1 creative alignment. */
  choiceCard?: SuperAgentChoiceCard;
  /** Ephemeral live-snapshot flag: true while an assistant message is actively streaming a Choice Card fence. */
  choiceCardStreaming?: boolean;
  toolEvent?: SuperAgentToolEvent;
  artifactIds?: string[];
};

export type SuperAgentIntent =
  | 'chat'
  | 'coding'
  | 'design'
  | 'research'
  | 'visualization'
  | 'image'
  | 'video'
  | 'tv'
  | 'audio'
  | 'game'
  | 'website'
  | 'slides'
  | 'document'
  | 'poster'
  | 'brand';

export const SUPER_AGENT_INTENTS: readonly SuperAgentIntent[] = [
  'chat',
  'coding',
  'design',
  'research',
  'visualization',
  'image',
  'video',
  'tv',
  'audio',
  'game',
  'website',
  'slides',
  'document',
  'poster',
  'brand',
];

const SUPER_AGENT_INTENT_SET = new Set<string>(SUPER_AGENT_INTENTS);

export function normalizeSuperAgentIntent(value: unknown): SuperAgentIntent | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return undefined;
  if (SUPER_AGENT_INTENT_SET.has(normalized)) return normalized as SuperAgentIntent;
  switch (normalized) {
    case 'deck':
    case 'slide':
    case 'slide-deck':
    case 'slidedeck':
    case 'ppt':
    case 'pptx':
    case 'presentation':
      return 'slides';
    case 'doc':
    case 'docs':
      return 'document';
    case 'motion':
    case 'media':
      return 'video';
    case 'tv':
      return 'tv';
    case 'prototype':
    case 'web':
    case 'web-clone':
    case 'mobile-app':
    case 'live-artifact':
    case 'webgl':
      return 'website';
    default:
      return undefined;
  }
}

export function designScenarioToSuperAgentIntent(scenario: unknown): SuperAgentIntent | undefined {
  if (typeof scenario !== 'string') return undefined;
  const normalized = scenario.trim().toLowerCase();
  if (!normalized) return undefined;
  if (
    normalized === 'deck'
    || normalized === 'slides'
    || normalized === 'slide'
    || normalized === 'slide-deck'
    || normalized === 'slidedeck'
    || normalized === 'ppt'
    || normalized === 'pptx'
    || normalized === 'presentation'
  ) {
    return 'slides';
  }
  if (normalized === 'document' || normalized === 'doc' || normalized === 'docs') {
    return 'document';
  }
  if (normalized === 'poster') {
    return 'poster';
  }
  return 'website';
}

export type SuperAgentModeId =
  | 'coding'
  | 'design'
  | 'research'
  | 'visualization'
  | 'website'
  | 'motion'
  | 'tv'
  | 'deck'
  | 'document'
  | 'game'
  | 'image'
  | 'media'
  | 'audio';

export const SUPER_AGENT_MODE_IDS: readonly SuperAgentModeId[] = [
  'coding', 'design', 'research', 'visualization', 'website', 'motion', 'tv', 'deck', 'document', 'game', 'image', 'media', 'audio',
];

export const APPROVAL_CONNECTION_MESSAGE = 'Could not check paid media approvals. Try again in a moment.';

export const SUPER_AGENT_CREDITS_PER_USD = 10_000;

const SUPER_AGENT_USD_TWO_DECIMALS = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: 'negative',
});

/** Convert AMR integer credits (`10,000 credits = $1 USD`) into a finite USD number. */
export function superAgentCreditsToUsd(credits: number): number {
  if (!Number.isFinite(credits) || credits <= 0) return 0;
  return credits / SUPER_AGENT_CREDITS_PER_USD;
}

/**
 * Format a USD amount strictly with two decimal places (`0` -> `$0.00`, `18.166` -> `$18.17`).
 * Positive amounts below half a cent read `<$0.01` so paid calls never appear free.
 */
export function formatSuperAgentUsd(usd: number): string {
  if (!Number.isFinite(usd)) return '';
  if (usd > 0 && usd < 0.005) return `<${SUPER_AGENT_USD_TWO_DECIMALS.format(0.01)}`;
  return SUPER_AGENT_USD_TWO_DECIMALS.format(Object.is(usd, -0) ? 0 : usd);
}

export type SuperAgentApprovalBatchItem = {
  id: string;
  model: string;
  credits: number;
  usd?: number;
  label?: string;
  expiresAt?: string;
};

export type SuperAgentApproval = {
  id: string;
  kind: 'generation' | 'command' | 'file' | 'tool';
  title: string;
  detail: string;
  summary?: string;
  target?: string;
  /** Remote paid-media approval permits only this operation (or explicitly listed batch), never a session-wide grant. */
  singleUse?: boolean;
  estimatedCredits?: number;
  estimatedUsd?: number;
  /** ISO timestamp when this approval (or earliest item in a merged batch) expires. */
  expiresAt?: string;
  /** Number of concurrent operations merged into this approval card (>= 2 for batch cards). */
  batchCount?: number;
  /** Itemized breakdown when multiple same-turn operations are batched into a single card. */
  batchItems?: SuperAgentApprovalBatchItem[];
};

export type SuperAgentApprovalDisplay = {
  headingKey: string;
  headingFallback?: string;
  summaryKey: string;
  summaryVars?: Record<string, string | number>;
  summaryText?: string;
  target?: string;
  technicalDetail: string;
};

export type SuperAgentProjectKind = 'custom' | 'game' | 'design' | 'motion' | 'workspace';

export type SuperAgentQueuedMessage = {
  id: string;
  requestId: string;
  text: string;
  hiddenInstructions?: string;
  mode?: SuperAgentModeId;
  workingDir?: string;
  runtimeId?: string;
  engine?: SuperAgentEngine;
  model?: string;
  reasoning?: string;
  permissionMode?: SuperAgentPermissionMode;
  paidGenerationPolicy?: PaidGenerationPolicy;
  approvalTimeoutMs?: number;
  failFastOnApproval?: boolean;
  attachments?: SuperAgentResourceAttachment[];
  segments?: SuperAgentPromptSegment[];
  contextTags?: SuperAgentContextTag[];
  activeArtifactId?: string;
  interactionTrack?: SuperAgentInteractionTrack;
  supportsChoiceCard?: boolean;
  createdAt: number;
  updatedAt: number;
};

export type SuperAgentFeedbackRating = 'positive' | 'negative' | 'note';
export type SuperAgentTurnFeedbackRating = 'positive' | 'negative';
export type SuperAgentFeedbackScene = 'game' | 'general';
export type SuperAgentTurnFeedbackAction = 'rate' | 'update_reason' | 'clear';

export const SUPER_AGENT_FEEDBACK_REASONS = [
  'game_fun',
  'game_great_visuals',
  'game_smooth_controls',
  'game_matches_request',
  'game_not_fun',
  'game_weak_visuals',
  'game_clunky_controls',
  'game_buggy_or_broken',
  'game_missed_request',
  'great_result',
  'matches_request',
  'fast_delivery',
  'clear_and_helpful',
  'missed_request',
  'low_quality',
  'broken_or_error',
  'too_slow_or_off_track',
] as const;

export type SuperAgentFeedbackReason = (typeof SUPER_AGENT_FEEDBACK_REASONS)[number];

export type SuperAgentTurnFeedback = {
  rating: SuperAgentTurnFeedbackRating;
  reasons?: SuperAgentFeedbackReason[];
  note?: string;
  scene?: SuperAgentFeedbackScene;
  updatedAt: number;
};

export type SuperAgentFeedbackEntry = {
  id: string;
  turnId?: string;
  rating: SuperAgentFeedbackRating;
  reasons?: SuperAgentFeedbackReason[];
  note: string;
  scene?: SuperAgentFeedbackScene;
  includeLogs?: boolean;
  createdAt: number;
};

/**
 * The conversation's current session on Pilot, the cloud Agent service (OPEND-5965).
 * The session ID itself lives in `SuperAgentChat.threadId`; this records how it was created.
 */
/** A project mounted into a conversation's Pilot session (OPEND-6489). */
export type SuperAgentPilotMount = { projectId: string; shelfProjectId: string; access: 'rw' | 'ro' };

export type SuperAgentPilotSession = {
  /** Session number within the conversation, starting at 1; each new session adds 1. */
  seq: number;
  /** The game the conversation currently works on; absent for a conversation without a game. */
  gameId?: string;
  /** That game's project in the shared file service, when the game records one. */
  shelfProjectId?: string;
  /**
   * The conversation's projects mounted into the session (OPEND-6489), each under its own ID. Absent for a session
   * created before projects were mounted this way, which is replaced on its next turn.
   */
  mounts?: SuperAgentPilotMount[];
  modelProvider: string;
  modelId: string;
  /** Version of the cloud Agent instructions the session was created with. */
  instructionsVersion: number;
  /** Version of OpenGame's Skills package the session was created with; absent when none was configured. */
  skillsVersion?: string;
  /** Set before asking Pilot to create the session and cleared once it exists, so a retry reuses the same request. */
  pendingRequestId?: string;
};

/** A turn input sent to the Pilot session, recorded before sending so it can be found after a restart. */
export type SuperAgentPilotInput = PilotInputPolicy & {
  /** The Pilot input request ID, `og-turn:<chat ID>:<turn request ID>`. */
  requestId: string;
  /** The initial Pilot request ID when a restricted policy required a new input for the same user turn. */
  originalRequestId?: string;
  sessionId: string;
  startedAt: number;
  /** A newly created session still needs the preceding conversation summary on its first input. */
  needsSessionSummary?: boolean;
  /** When the gateway confirmed Pilot holds the input, after sending or reconciling the send. */
  acceptedAt?: number;
  /** The turn's owner asked to stop it. Pilot is asked to cancel the input until its final state is known. */
  stopRequested?: boolean;
  /** Persisted reason for a non-replayable gateway stop so restart recovery never replays a blocked turn. */
  stopReason?: 'tv_balance_circuit_break' | 'tv_mid_turn_auto_media_guard' | 'tv_canvas_bypass_guard';
  /** Persisted when a neutral 'auto' turn creates/mutates a TV project mid-turn so reconnect/restart keeps the guard armed. */
  tvTouchedMidTurnInAuto?: boolean;
  /** How many of this input's replies have settled; after a restart the next reply's message is numbered from it. */
  settledReplies?: number;
};

/**
 * Model-switch sequence and in-flight request metadata for Pilot `updateSettings` during a running turn (OPEND-6402).
 * `pending` is written before calling Pilot and cleared on a terminal answer so retries reuse the same `requestId`.
 */
export type SuperAgentPilotModelSwitch = {
  /** Monotonic model-switch counter within the conversation, starting at 1. */
  seq: number;
  /** Set before calling Pilot and cleared once Pilot gives a definitive answer. */
  pending?: {
    requestId: string;
    sessionId: string;
    modelProvider: string;
    modelId: string;
    clientRequestId?: string;
  };
};

/** State of the conversation on the cloud Agent service (Pilot). */
export type SuperAgentRemoteState = {
  /** The observed playable output of a completed package repair, scoped to its original selection. */
  packageRepair?: { gameId: string; target: HostedPackageTarget; sourceRevision?: string; revision: string };
  session?: SuperAgentPilotSession;
  /** The turn input Pilot may still be running; cleared once the turn has a known outcome. */
  activeInput?: SuperAgentPilotInput;
  /** Model switch deduplication state for active-turn Pilot `updateSettings` calls (OPEND-6402). */
  modelSwitch?: SuperAgentPilotModelSwitch;
  /** The last session event shown in the conversation; the next turn reads events after it. */
  cursor?: { sessionId: string; value: string };
  /** Optional candidate Prism Skills version or explicit evalMode (gated by `APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE`). */
  evalSkillsVersion?: string; evalMode?: boolean;
  /** The Shelf project holding conversation outputs without a writable project (OPEND-6755). */
  outputsShelfProjectId?: string;
  /** True once this conversation has created or mutated a TV Studio project via a `studio="tv"` write tool. */
  hasTvProject?: boolean;
  /** Pre-turn `_outputs` Shelf revision carried across interrupted workflow turns until writeback settles. */
  workflowOutputsUnsettledBaseline?: { projectId?: string; revision?: string; empty?: boolean; requestId?: string };
};

/**
 * Hard per-turn limit for a Super Agent run; the gateway stops the turn (keeping saved files) when it elapses.
 * The cloud server configures its own limit for Pilot turns (`PILOT_TURN_TIMEOUT_MINUTES`).
 */
export const SUPER_AGENT_TURN_TIMEOUT_MS = 30 * 60_000;

export type SuperAgentChat = {
  id: string;
  title: string;
  titleCustomized?: boolean;
  intent?: SuperAgentIntent;
  workingDir?: string;
  projectDir?: string;
  projectKind?: SuperAgentProjectKind;
  turnChangedFiles?: Record<string, SuperAgentFileOperation[]>;
  turnFeedback?: Record<string, SuperAgentTurnFeedback>;
  /** Monotonic user turn counter persisted independently of message pruning. */
  turnCount?: number;
  /** Resolved conversation-level interaction track for Turn 1 creative alignment vs direct execution. */
  interactionTrack?: SuperAgentInteractionTrack;
  /** Whether this conversation's active client supports interactive Choice Cards on Turn 1. */
  supportsChoiceCard?: boolean;
  pinned?: boolean;
  runtimeId?: string;
  engine: SuperAgentEngine;
  model?: string;
  reasoning?: string;
  permissionMode: SuperAgentPermissionMode;
  /** True only after the user explicitly chooses Always allow on a billed generation approval in this chat. */
  generationAutoApproved?: boolean;
  threadId?: string;
  /** Names of the tools the Agent thread was started with; a thread cannot pick up tools added later. */
  threadTools?: string;
  compactedSummary?: string;
  compactedAt?: number;
  /** Conversation digest to hand to a newly selected Agent engine until one of its turns finishes cleanly. */
  engineSwitchHistory?: string;
  feedback?: SuperAgentFeedbackEntry[];
  createdAt: number;
  updatedAt: number;
  state: 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled';
  messages: SuperAgentMessage[];
  artifacts: SuperAgentArtifact[];
  activeArtifactId?: string;
  approvals: SuperAgentApproval[];
  queuedMessages?: SuperAgentQueuedMessage[];
  turnActivity?: SuperAgentTurnActivity;
  lastTurnDurationMs?: number;
  /** Last turn's provider API time, or measured request time excluding tools and approvals. */
  modelDurationMs?: number;
  /** Queued message creation to turn start, only for dequeued messages. */
  queueDurationMs?: number;
  /** Turn start through gateway prompt assembly, before runtime dispatch. */
  prepareDurationMs?: number;
  lastTurnMediaRequests?: { messageId: string; ids: string[]; references?: MediaDebitReference[] };
  lastTurnUsage?: SuperAgentUsage;
  /** Cumulative token usage across the active Agent thread, used to compute per-turn deltas. */
  threadUsage?: SuperAgentUsage;
  /** Per-turn token usage deltas keyed by 1-based turn index (e.g. "1", "2"). */
  turnUsageDeltas?: Record<string, SuperAgentUsage>;
  error?: string;
  /** Closed failure category of the last failed turn (same values as `super_agent_turn_result.error_code`). */
  errorCode?: SuperAgentErrorCode;
  /** Recovery guidance for the latest failed Pilot turn. */
  pilotFailure?: SuperAgentPilotFailure;
  /** True when the last turn was stopped by the hard per-turn limit. */
  turnLimitReached?: boolean;
  /** The limit that stopped the last turn, set with `turnLimitReached`. */
  turnLimitMs?: number;
  /** Lightweight per-turn runtime recovery and guard diagnostics. */
  lastTurnDiagnostics?: {
    routingDiscoveryRetried?: boolean;
    routingDiscoveryRetryReason?: string;
    blockedEscalations?: string[];
  };
  /** Explicit handoff metadata when this chat took over an external MCP workspace artifact. */
  externalHandoff?: SuperAgentExternalHandoff;
  /** Originating public share link ID (`share_id`) carried from `?od_ref_share` or attribution cookies for v2 `work_created.ref_share_id`. */
  refShareId?: string;
  requestReceipts?: { requestId: string; inputHash: string }[];
  /** Cloud deployments only: the conversation's state on Pilot. */
  remote?: SuperAgentRemoteState;
};

export type SuperAgentChatSummary = {
  id: string;
  title: string;
  intent?: SuperAgentIntent;
  designScenario?: DesignScenarioId;
  isGeneratedVideo?: boolean;
  pinned?: boolean;
  runtimeId?: string;
  engine: SuperAgentEngine;
  state: SuperAgentChat['state'];
  artifactCount: number;
  messageCount: number;
  queuedCount?: number;
  lastTurnId?: string;
  /** Present when this conversation was created by taking over an external MCP project. */
  externalHandoff?: { origin?: ExternalMcpOrigin };
  updatedAt: number;
  createdAt: number;
};

export function superAgentChatPresentation(chat: SuperAgentChat): Pick<SuperAgentChatSummary, 'intent' | 'designScenario' | 'isGeneratedVideo'> {
  const prompt = chat.messages.find(message => message.role === 'user');
  const mode = prompt?.contextTags?.find(tag => tag.kind === 'mode');
  const primaryArtifact = latestPrimaryProjectArtifact(chat.artifacts);
  const primaryArtifactIntent = primaryArtifact ? artifactToSuperAgentIntent(primaryArtifact) : undefined;
  if (mode?.icon === 'book-open-line' && (!primaryArtifact || primaryArtifact.kind === 'design-project')) {
    return { intent: 'research' };
  }
  if (mode?.icon === 'bar-chart-box-line' && (!primaryArtifact || primaryArtifact.kind === 'design-project')) {
    return { intent: 'visualization' };
  }

  let intent = normalizeSuperAgentIntent(chat.intent) ?? chat.intent;
  if (primaryArtifactIntent) {
    if (!(primaryArtifact?.kind === 'design-project' && (intent === 'research' || intent === 'visualization'))) {
      intent = primaryArtifactIntent;
    }
  } else if (chat.projectKind === 'game') {
    intent = 'game';
  } else if (chat.projectKind === 'motion') {
    intent = 'video';
  } else if (chat.projectKind === 'design' && (!intent || intent === 'chat' || intent === 'image' || intent === 'audio')) {
    intent = 'design';
  } else if (!intent) {
    const explicitScenarioIntent = mode?.designScenario ? designScenarioToSuperAgentIntent(mode.designScenario) : undefined;
    const explicitModeIntent = prompt?.mode ? modeToSuperAgentIntent(prompt.mode) : undefined;
    intent = explicitScenarioIntent ?? explicitModeIntent ?? 'chat';
  } else if (
    (PRIMARY_PROJECT_INTENTS.has(intent) || intent === 'video')
    && !isSuperAgentProjectIntentGrounded(chat, intent)
  ) {
    intent = inferSuperAgentIntent(chat);
  }

  if (intent === 'video') {
    return { intent, ...(isSuperAgentGeneratedVideo(chat) ? { isGeneratedVideo: true } : {}) };
  }
  if (
    intent
    && intent !== 'chat'
    && intent !== 'design'
    && intent !== 'website'
    && intent !== 'slides'
    && intent !== 'document'
    && intent !== 'poster'
  ) {
    return { intent };
  }

  const projects = chat.artifacts.filter(item => item.kind === 'design-project' && findDesignScenario(item.scenario));
  const project = projects.find(item => item.id === chat.activeArtifactId) ?? projects.at(-1);
  const attachedProject = prompt?.attachments?.find(item => item.kind === 'design-project' && findDesignScenario(item.scenario));
  const template = prompt?.attachments?.find(item => item.kind === 'design-template' && findDesignScenario(item.scenario));
  const designScenario = findDesignScenario(project?.scenario ?? attachedProject?.scenario ?? mode?.designScenario ?? template?.scenario)?.id;
  return { intent, ...(designScenario ? { designScenario } : {}) };
}

function isSuperAgentGeneratedVideo(chat: Pick<SuperAgentChat, 'messages' | 'artifacts' | 'projectKind'>): boolean {
  const mode = chat.messages.find(message => message.role === 'user')
    ?.contextTags?.find(tag => tag.kind === 'mode' && tag.tone === 'video');
  if (mode?.icon === 'clapperboard-line') return true;
  if (mode?.icon === 'movie-line') return false;

  if (chat.projectKind === 'motion' || chat.artifacts.some(artifact =>
    artifact.kind === 'motion-project' || artifact.kind === 'motion-export')) return false;
  return chat.artifacts.some(artifact => artifact.kind === 'asset-video');
}

export function summarizeSuperAgentChat(chat: SuperAgentChat): SuperAgentChatSummary {
  const messages = chat.messages.filter(message => message.role !== 'tool' && message.role !== 'reasoning');
  const lastTurnId = chat.requestReceipts?.at(-1)?.requestId ?? messages.at(-1)?.id;
  return {
    id: chat.id,
    title: chat.title,
    ...superAgentChatPresentation(chat),
    ...(chat.pinned ? { pinned: true } : {}),
    ...(chat.runtimeId ? { runtimeId: chat.runtimeId } : {}),
    engine: chat.engine,
    state: chat.state,
    artifactCount: chat.artifacts.length,
    messageCount: messages.length,
    ...(chat.queuedMessages?.length ? { queuedCount: chat.queuedMessages.length } : {}),
    ...(lastTurnId ? { lastTurnId } : {}),
    ...(chat.externalHandoff
      ? { externalHandoff: chat.externalHandoff.origin ? { origin: chat.externalHandoff.origin } : {} }
      : {}),
    updatedAt: chat.updatedAt,
    createdAt: chat.createdAt,
  };
}

export type SuperAgentTurnInput = {
  requestId: string;
  text: string;
  hiddenInstructions?: string;
  mode?: SuperAgentModeId;
  workingDir?: string;
  runtimeId?: string;
  engine?: SuperAgentEngine;
  model?: string;
  reasoning?: string;
  permissionMode?: SuperAgentPermissionMode;
  attachments?: SuperAgentResourceAttachment[];
  segments?: SuperAgentPromptSegment[];
  contextTags?: SuperAgentContextTag[];
  /** Currently visible artifact tab in the viewer when the user sends this turn (OPEND-6599). */
  activeArtifactId?: string;
  followUpBehavior?: SuperAgentFollowUpMode;
  /** Optional per-turn override for approval wait timeout (ms). */
  approvalTimeoutMs?: number;
  /** Optional per-turn override for paid media generation policy ('auto' | 'ask' | 'forbid'). */
  paidGenerationPolicy?: PaidGenerationPolicy;
  /** Optional per-turn override to fail fast instead of entering 'waiting' state on approvals. */
  failFastOnApproval?: boolean;
  /** Optional per-turn interaction track hint (`creative-align` on interactive blank 0->1 Studio turns; `direct` everywhere else). */
  interactionTrack?: SuperAgentInteractionTrack;
  /** Whether the calling client can render an interactive Choice Card for Turn 1 alignment. */
  supportsChoiceCard?: boolean;
  /** Structured Turn 2 response submitted from an interactive Choice Card. */
  choiceCardResponse?: SuperAgentChoiceCardResponse;
};

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function isSuperAgentId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function normalizeSuperAgentTitle(value: unknown): string {
  if (typeof value !== 'string') return 'New conversation';
  const normalized = value.replace(/\s+/g, ' ').trim().slice(0, 100);
  return normalized || 'New conversation';
}

export const NEW_VIEWER_TAB_ID = '__new__';

export function safeBrowserTabId(artifactId: string): string {
  const cleaned = artifactId.replace(/[^a-z0-9-]/gi, '-').toLowerCase().slice(0, 80);
  return cleaned || 'web-tab';
}

export function artifactCanonicalAddress(artifact: SuperAgentArtifact): string {
  switch (artifact.kind) {
    case 'design-project':
      return `design://${artifact.projectId ?? artifact.id}`;
    case 'motion-project':
      return `motion://${artifact.projectId ?? artifact.id}`;
    case 'game-project':
      return `game://${artifact.projectId ?? artifact.id}`;
    case 'motion-export':
      return `export://${artifact.jobId ?? artifact.id}`;
    case 'asset-image':
    case 'asset-video':
    case 'asset-audio':
    case 'asset-3d':
      return `asset://${artifact.assetId ?? artifact.id}${artifact.versionId ? `/${artifact.versionId}` : ''}${artifact.animation ? `?animation=${encodeURIComponent(artifact.animation)}` : ''}`;
    case 'brand-kit':
      return `brand://${artifact.kitId ?? artifact.id}`;
    case 'workspace-file':
      return `file://${artifact.filePath ?? artifact.title}`;
    case 'model-catalog':
      const catalogHost = artifact.catalogDimension === '2d' ? 'sprites' : artifact.catalogDimension === 'texture' ? 'textures' : artifact.catalogDimension === 'audio' ? 'audio' : 'models';
      return `catalog://${catalogHost}${artifact.catalogQuery ? `?q=${encodeURIComponent(artifact.catalogQuery)}` : ''}`;
    case 'web':
      return artifact.url || 'about:blank';
  }
}

function parseValidationOutput(output: unknown): unknown {
  if (typeof output !== 'string') return output;
  try {
    return JSON.parse(output);
  } catch {
    // Older previews may be cut off after the validator's top-level decision.
    if (!output.endsWith('\n…')) return undefined;
    const verdict = /^\s*\{\s*(?:"id"\s*:\s*"[^"]*"\s*,\s*)?"passed"\s*:\s*(true|false)\s*[,}]/.exec(output);
    return verdict ? { passed: verdict[1] === 'true' } : undefined;
  }
}

function validationDecision(output: unknown): boolean | undefined {
  const value = parseValidationOutput(output);
  if (!value || typeof value !== 'object' || !('passed' in value)) return undefined;
  return typeof value.passed === 'boolean' ? value.passed : undefined;
}

export function stripSuperAgentMcpPrefix(tool: string): string {
  return normalizeOpenMotionToolName(tool);
}

export type StructuredToolSemantics = {
  domain: string;
  operation: string;
  readOnly: boolean;
  progressKey: string;
  healKey: string;
};

export function resolveStructuredToolEventMeta(
  tool: string,
  args: Record<string, unknown> = {},
): StructuredToolSemantics {
  const normalized = stripSuperAgentMcpPrefix((tool || 'tool').trim());
  const action = typeof args.action === 'string' ? args.action : '';
  const studio = typeof args.studio === 'string' ? args.studio : '';
  const verifier = typeof args.verifier === 'string' ? args.verifier : '';
  const target = typeof args.target === 'string' ? args.target : '';
  const kind = typeof args.kind === 'string' ? args.kind : '';

  if (normalized.startsWith('opendesign_')) {
    const suffix = normalized.slice(11);
    switch (normalized) {
      case 'opendesign_discover':
        return { domain: 'workspace', operation: target || 'discover', readOnly: true, progressKey: `discover:${target || 'all'}`, healKey: `discover:${target || 'all'}` };
      case 'opendesign_catalog':
        return { domain: studio || 'workspace', operation: `${kind || 'catalog'}:${action || 'list'}`, readOnly: true, progressKey: `catalog:${kind || 'all'}`, healKey: `catalog:${kind || 'all'}` };
      case 'opendesign_project_read':
        return { domain: studio || 'workspace', operation: action || 'get', readOnly: true, progressKey: `project_read:${action || 'get'}`, healKey: `project_read:${studio || 'any'}:${action || 'get'}` };
      case 'opendesign_file_read':
        return { domain: studio || 'workspace', operation: 'read_file', readOnly: true, progressKey: 'file_read', healKey: `file_read:${studio || 'any'}` };
      case 'opendesign_asset_read':
        return { domain: 'media', operation: action || 'read', readOnly: true, progressKey: `asset_read:${action || 'read'}`, healKey: `asset_read:${action || 'read'}` };
      case 'opendesign_verify': {
        const op = verifier || 'verify';
        const inferredDomain = studio
          || (['validate', 'playtest', 'simulate', 'compliance'].includes(op)
            ? 'game'
            : ['lint', 'info'].includes(op)
              ? 'motion'
              : verifier === 'check' || verifier === 'verify'
                ? 'design'
                : 'workspace');
        return { domain: inferredDomain, operation: op, readOnly: true, progressKey: `verify:${op}`, healKey: `verify:${op}` };
      }
      case 'opendesign_project_write':
        return { domain: studio || 'workspace', operation: action || 'write', readOnly: false, progressKey: `project_write:${action || 'write'}`, healKey: `project_write:${studio || 'any'}:${action || 'write'}` };
      case 'opendesign_file_write':
        return { domain: studio || 'workspace', operation: action || 'write', readOnly: false, progressKey: `file_write:${action || 'write'}`, healKey: `file_write:${studio || 'any'}:${action || 'write'}` };
      case 'opendesign_asset_write':
        return { domain: 'media', operation: action || 'write', readOnly: false, progressKey: `asset_write:${action || 'write'}`, healKey: `asset_write:${action || 'write'}` };
      case 'opendesign_studio_action': {
        const normalizedActionArgs = normalizeGameKernelArgs('opendesign_studio_action', args);
        const effectiveArgs = normalizedActionArgs && typeof normalizedActionArgs === 'object' && !Array.isArray(normalizedActionArgs)
          ? normalizedActionArgs as Record<string, unknown>
          : args;
        const effectiveStudio = typeof effectiveArgs.studio === 'string' ? effectiveArgs.studio : studio;
        const effectiveAction = typeof effectiveArgs.action === 'string' ? effectiveArgs.action : action;
        const params = effectiveArgs.params && typeof effectiveArgs.params === 'object' && !Array.isArray(effectiveArgs.params)
          ? effectiveArgs.params as Record<string, unknown>
          : {};
        const explicitSub = typeof params.subAction === 'string'
          ? params.subAction
          : typeof params.action === 'string'
            ? params.action
            : typeof params.command === 'string'
              ? params.command
              : '';
        const inferredSub = !explicitSub && (effectiveStudio === 'game' || !effectiveStudio)
          ? (inferGameStudioActionSubAction(effectiveAction, params) ?? '') : '';
        const sub = explicitSub || inferredSub;
        const readOnly =
          effectiveAction === 'open_in'
          || effectiveAction === 'search_game_props'
          || (effectiveAction === 'trailer' && sub === 'status')
          || (effectiveAction === 'tune' && sub === 'get')
          || (effectiveAction === 'customize' && sub === 'get')
          || (effectiveAction === 'comments' && sub === 'list')
          || (effectiveAction === 'captions' && ['get', 'list', 'caption_tracks', 'caption_export'].includes(sub))
          || (effectiveAction === 'stage_produce' && (params.dryRun === true || ['quote', 'preview_quote', 'status'].includes(sub)))
          || (effectiveAction === 'adapt_drama' && ['get', 'list', 'status'].includes(sub))
          || (effectiveAction === 'interactive_story' && ['get', 'list'].includes(sub))
          || (effectiveAction === 'sculta_3d' && sub === 'health');
        const op = sub ? `${effectiveAction}:${sub}` : effectiveAction || 'action';
        const format = typeof params.format === 'string' ? params.format.toLowerCase() : '';
        // Never default studio-less studio actions to 'motion'; infer only unambiguous actions.
        const inferredDomain = effectiveStudio
          || (['capture_cover', 'trailer', 'tune', 'customize', 'search_game_props', 'import_game_prop'].includes(effectiveAction)
            ? 'game'
            : effectiveAction === 'comments' || effectiveAction === 'open_in'
              ? 'design'
              : ['canvas', 'captions', 'work_round', 'archive'].includes(effectiveAction)
                ? 'motion'
                : effectiveAction === 'export'
                  ? (['request', 'cancel', 'record_review'].includes(sub)
                    ? 'motion'
                    : ['pdf', 'pptx', 'png', 'html', 'open-design'].includes(format)
                      ? 'design'
                      : 'workspace')
                  : 'workspace');
        return { domain: inferredDomain, operation: op, readOnly, progressKey: `studio_action:${effectiveAction || 'action'}`, healKey: `studio_action:${op}` };
      }
      case 'opendesign_capability_run':
        return { domain: 'media', operation: typeof args.capabilityId === 'string' ? args.capabilityId : 'run', readOnly: args.dryRun === true, progressKey: 'capability_run', healKey: `capability_run:${typeof args.capabilityId === 'string' ? args.capabilityId : 'model'}` };
      case 'opendesign_job_read':
        return { domain: studio || 'media', operation: action || 'status', readOnly: true, progressKey: `job_read:${action || 'status'}`, healKey: `job_read:${action || 'status'}` };
      case 'opendesign_job_write':
        return { domain: studio || 'media', operation: action || 'cancel', readOnly: false, progressKey: `job_write:${action || 'cancel'}`, healKey: `job_write:${action || 'cancel'}` };
      case 'opendesign_publish':
        return {
          domain: target === 'local_market' || target === 'wechat_minigame' ? 'game' : studio || 'design',
          operation: action || target || 'publish',
          readOnly: action === 'deploy_status' || action === 'list' || (target === 'wechat_minigame' && action === 'status'),
          progressKey: `publish:${target || 'publish'}`,
          healKey: `publish:${target || 'publish'}:${action || 'publish'}`,
        };
      case 'opendesign_present':
        return { domain: studio || 'workspace', operation: target || 'present', readOnly: true, progressKey: `present:${target || 'artifact'}`, healKey: `present:${target || 'artifact'}` };
      case 'opendesign_automation':
        return { domain: 'automation', operation: `${kind || 'auto'}:${typeof args.command === 'string' ? args.command : 'run'}`, readOnly: false, progressKey: `automation:${kind || 'run'}`, healKey: `automation:${kind || 'run'}:${typeof args.command === 'string' ? args.command : 'run'}` };
      case 'opendesign_web_search':
      case 'opendesign_image_search':
      case 'opendesign_image_import':
        return resolvePilotImageToolSemantics(normalized, studio)!;
      default:
        return { domain: 'workspace', operation: suffix, readOnly: true, progressKey: suffix, healKey: normalized };
    }
  }

  if (normalized === 'list_skills') {
    return { domain: 'workspace', operation: 'skills:list', readOnly: true, progressKey: 'catalog:skills', healKey: 'catalog:skills' };
  }
  if (normalized === 'read_skill') {
    return { domain: 'workspace', operation: 'skills:get', readOnly: true, progressKey: 'catalog:workflows', healKey: 'catalog:workflows' };
  }
  if (normalized === 'list_media_models') {
    return { domain: 'media', operation: 'models', readOnly: true, progressKey: 'discover:models', healKey: 'discover:models' };
  }
  if (normalized === 'generate_media') {
    return { domain: 'media', operation: 'generate', readOnly: false, progressKey: 'capability_run', healKey: 'capability_run:generate_media' };
  }

  // Legacy openmotion_* / motion_* structured semantics
  const canonical = normalized.replace(/^motion_/, 'openmotion_');
  if (canonical === 'openmotion_game_validate') return { domain: 'game', operation: 'validate', readOnly: true, progressKey: 'verify:validate', healKey: 'verify:validate' };
  if (canonical === 'openmotion_game_simulate') return { domain: 'game', operation: 'simulate', readOnly: true, progressKey: 'verify:simulate', healKey: 'verify:simulate' };
  if (canonical === 'openmotion_game_playtest') return { domain: 'game', operation: 'playtest', readOnly: true, progressKey: 'verify:playtest', healKey: 'verify:playtest' };
  if (canonical.startsWith('openmotion_game_')) {
    const op = canonical.slice(16);
    const readOnly = op === 'get' || op === 'read_file' || op === 'community' || op === 'compliance_audit' || op === 'search_game_props'
      || (op === 'wechat' && action === 'status') || (op === 'trailer' && action === 'status')
      || (op === 'tune' && action === 'get') || (op === 'customize' && action === 'get');
    return { domain: 'game', operation: op, readOnly, progressKey: `game:${op}`, healKey: `game:${op}` };
  }
  if (canonical === 'openmotion_design_verify') return { domain: 'design', operation: 'verify', readOnly: true, progressKey: 'verify:verify', healKey: 'verify:verify' };
  if (canonical.startsWith('openmotion_design_')) {
    const op = canonical.slice(18);
    const readOnly = op === 'catalog' || op === 'verify' || (op === 'edit' && (action === 'read_file' || action === 'list_versions')) || (op === 'project' && (action === 'list' || action === 'get' || action === 'deploy_status')) || (op === 'comments' && action === 'list');
    return { domain: 'design', operation: action ? `${op}:${action}` : op, readOnly, progressKey: `design:${op}`, healKey: `design:${op}:${action || 'default'}` };
  }
  if (canonical === 'openmotion_capability_discover' || canonical === 'openmotion_workspace_resources' || canonical === 'openmotion_asset_models' || canonical === 'openmotion_read_workflow' || canonical === 'openmotion_list_templates' || canonical === 'openmotion_get_template' || canonical === 'openmotion_list_skills' || canonical === 'openmotion_get_skill' || canonical === 'openmotion_get_project' || canonical === 'openmotion_list_versions') {
    return { domain: 'workspace', operation: action || canonical.slice(11), readOnly: true, progressKey: canonical.slice(11), healKey: canonical };
  }
  if (canonical === 'openmotion_job_manage') {
    return { domain: 'media', operation: action || 'status', readOnly: action === 'list' || action === 'status' || action === 'wait_all', progressKey: `job:${action || 'status'}`, healKey: `job:${action || 'status'}` };
  }
  if ((canonical === 'openmotion_assets_use' || canonical === 'openmotion_assets') && (action === 'status' || action === 'wait_all')) {
    return { domain: 'media', operation: action, readOnly: true, progressKey: `job:${action}`, healKey: `job:${action}` };
  }
  return { domain: 'workspace', operation: action || canonical, readOnly: false, progressKey: canonical, healKey: canonical };
}

export function gameValidationPassed(tool: string | undefined, output: unknown, args?: Record<string, unknown>): boolean | undefined {
  if (typeof tool !== 'string' || !tool) return undefined;
  const name = stripSuperAgentMcpPrefix(tool);
  const isLegacyValidate = name === 'openmotion_game_validate' || name === 'motion_game_validate';
  const isKernelValidate = name === 'opendesign_verify' && (!args?.verifier || args.verifier === 'validate');
  if (!isLegacyValidate && !isKernelValidate) return undefined;
  const value = parseValidationOutput(output);
  const decision = validationDecision(value);
  if (decision !== undefined || !value || typeof value !== 'object') return decision;
  if ('structuredContent' in value) {
    const structured = validationDecision(value.structuredContent);
    if (structured !== undefined) return structured;
  }
  if (!('content' in value) || !Array.isArray(value.content)) return undefined;
  for (const item of value.content) {
    if (item?.type !== 'text') continue;
    const text = validationDecision(item.text);
    if (text !== undefined) return text;
  }
  return undefined;
}

export function formatSuperAgentToolLabel(tool: string, args?: Record<string, unknown>): string {
  const normalized = stripSuperAgentMcpPrefix(tool);
  const action = typeof args?.action === 'string' ? args.action : '';
  if (normalized.startsWith('opendesign_')) {
    const target = typeof args?.target === 'string' ? args.target : '';
    const kind = typeof args?.kind === 'string' ? args.kind : '';
    const verifier = typeof args?.verifier === 'string' ? args.verifier : '';
    switch (normalized) {
      case 'opendesign_discover':
        return target === 'studios' ? 'Discovered studio specs' : target === 'capabilities' ? 'Discovered media capabilities' : target === 'providers' ? 'Checked media providers' : target === 'models' ? 'Inspected configured models' : 'Scanned workspace status';
      case 'opendesign_catalog':
        return kind === 'workflows' ? 'Read workflow guide' : kind === 'design_systems' ? 'Browsed design systems' : kind === 'templates' ? 'Browsed templates' : kind === 'skills' ? 'Browsed skills' : kind === 'community' ? 'Searched game community posts' : 'Searched asset catalog';
      case 'opendesign_project_read':
        return action === 'list' ? 'Listed projects' : action === 'versions' ? 'Listed project versions' : 'Inspected project';
      case 'opendesign_file_read':
        return 'Read project source file';
      case 'opendesign_asset_read':
        return action === 'read' ? 'Inspected workspace asset' : action.startsWith('brand_kit') ? 'Read brand kit' : 'Listed workspace assets';
      case 'opendesign_verify':
        return verifier === 'playtest'
          ? 'Playtested game in headless browser'
          : verifier === 'simulate'
            ? 'Simulated game rules'
            : verifier === 'compliance'
              ? 'Audited game originality & store compliance'
              : verifier === 'lint'
                ? 'Linted motion composition'
                : verifier === 'info'
                  ? 'Inspected motion composition'
                  : verifier === 'verify'
                    ? 'Verified design layout & visuals'
                    : 'Validated project';
      case 'opendesign_project_write':
        if (args?.studio === 'game') {
          return action === 'create'
            ? 'Created interactive game project'
            : action === 'update_meta'
              ? 'Updated game metadata'
              : action === 'set_status'
                ? 'Updated game status'
                : action === 'duplicate'
                  ? 'Duplicated game project'
                  : 'Updated game project';
        }
        return action === 'create' ? 'Created project' : action === 'restore_version' ? 'Restored project version' : action === 'archive' ? 'Archived project' : 'Updated project';
      case 'opendesign_file_write':
        return action === 'import_asset' ? 'Imported asset into project' : 'Updated project files';
      case 'opendesign_asset_write':
        return action === 'acquire_catalog' ? 'Acquired catalog asset' : action === 'brand_kit_write' ? 'Updated brand kit' : 'Updated workspace asset';
      case 'opendesign_studio_action': {
        if (action === 'capture_cover') return 'Captured game cover';
        if (action === 'trailer') return 'Generated game trailer';
        if (action === 'tune') {
          const normalizedActionArgs = normalizeGameKernelArgs('opendesign_studio_action', args ?? {});
          const effectiveArgs = normalizedActionArgs && typeof normalizedActionArgs === 'object' && !Array.isArray(normalizedActionArgs)
            ? normalizedActionArgs as Record<string, unknown>
            : (args ?? {});
          const tuneParams = effectiveArgs.params && typeof effectiveArgs.params === 'object' && !Array.isArray(effectiveArgs.params)
            ? effectiveArgs.params as Record<string, unknown>
            : {};
          const sub = typeof tuneParams.subAction === 'string'
            ? tuneParams.subAction
            : typeof tuneParams.action === 'string'
              ? tuneParams.action
              : (inferGameStudioActionSubAction('tune', tuneParams) ?? '');
          return sub === 'get' ? 'Inspected game tuning parameters'
            : sub === 'propose_presets' ? 'Proposed game feel presets'
              : sub === 'commit' ? 'Saved game tuning parameters'
                : sub === 'reset' ? 'Reset game tuning parameters'
                  : 'Tuned game feel parameters';
        }
        if (action === 'comments') return 'Updated design annotations';
        if (action === 'customize') return 'Updated game customization';
        if (action === 'search_game_props') return 'Searched 3D prop catalog';
        if (action === 'import_game_prop') return 'Imported 3D prop into game';
        if (action === 'canvas') return 'Updated canvas layout';
        if (action === 'work_round') return 'Updated composition progress';
        if (action === 'export') return args?.studio === 'game' ? 'Exported game package' : 'Requested export';
        return `Ran studio action (${action || 'action'})`;
      }
      case 'opendesign_capability_run':
        return args?.dryRun ? 'Quoted capability execution' : 'Ran multimodal capability';
      case 'opendesign_web_search':
        return 'Searched the web';
      case 'opendesign_image_search':
        return 'Searched internet images';
      case 'opendesign_image_import':
        return 'Imported asset into project';
      case 'opendesign_job_read':
        return action === 'list' ? 'Listed background jobs' : action === 'wait_all' ? 'Waited for background jobs' : 'Checked background job';
      case 'opendesign_job_write':
        return action === 'cancel' ? 'Cancelled background job' : action === 'resume' ? 'Resumed background job' : 'Saved background job output';
      case 'opendesign_publish':
        return target === 'wechat_minigame'
          ? (action === 'status' ? 'Checked WeChat Mini Game status' : 'Updated WeChat Mini Game release')
          : (action === 'deploy_status' ? 'Checked live deployment status' : 'Published project');
      case 'opendesign_present':
        return target === 'workspace_surface' ? 'Opened workspace settings' : 'Prepared live preview';
      case 'opendesign_automation':
        return `Ran automation (${kind || 'task'})`;
    }
  }
  switch (normalized) {
    case 'list_skills':
      return 'Browsed skills';
    case 'read_skill':
      return 'Read workflow guide';
    case 'list_media_models':
      return 'Listed media models';
    case 'generate_media':
      return 'Generated media';
    case 'openmotion_workspace_resources':
      return 'Scanned workspace resources';
    case 'openmotion_asset_models':
      return 'Inspected configured media models';
    case 'openmotion_read_workflow':
      return 'Read workflow guidance';
    case 'openmotion_present_artifact':
      return 'Opened artifact in Browser Viewer';
    case 'openmotion_design_catalog':
      return action === 'list_design_systems' || action === 'get_design_system'
        ? 'Browsed design systems'
        : action === 'list_templates' || action === 'get_template'
          ? 'Browsed design templates'
          : action === 'list_skills' || action === 'get_skill'
            ? 'Read design skill'
            : 'Explored Design Studio catalog';
    case 'openmotion_design_project':
      if (action === 'create') return 'Created HTML design project';
      if (action === 'apply_design_system') return 'Applied design system';
      if (action === 'open') return 'Prepared HTML design preview';
      if (action === 'export') return 'Exported HTML design';
      if (action === 'duplicate') return 'Duplicated design project';
      return 'Managed HTML design project';
    case 'openmotion_design_edit':
      if (action === 'write') return 'Updated HTML/CSS/JS source';
      if (action === 'read_file') return 'Read design source file';
      if (action === 'restore_version') return 'Restored design version';
      return 'Inspected design project files';
    case 'openmotion_design_comments':
      return 'Updated design annotations';
    case 'openmotion_design_verify':
      return 'Verified design layout & visuals';
    case 'openmotion_game_create':
      return 'Created interactive game project';
    case 'openmotion_game_get':
      return isGameCatalogListId(args?.id) ? 'Listed workspace games & templates' : 'Inspected game files & state';
    case 'openmotion_game_read_file':
      return 'Read game source file';
    case 'openmotion_game_community':
      return 'Searched game community posts';
    case 'openmotion_game_write_files':
      return 'Updated game source files';
    case 'openmotion_game_update_meta':
      return 'Updated game metadata';
    case 'openmotion_game_capture_cover':
      return 'Captured game cover';
    case 'openmotion_game_playtest':
      return 'Playtested interactive game';
    case 'openmotion_game_simulate':
      return 'Simulated game logic';
    case 'openmotion_game_trailer':
      return 'Generated game trailer';
    case 'openmotion_game_validate':
      return 'Validated game build';
    case 'openmotion_game_compliance_audit':
      return 'Audited game originality & store compliance';
    case 'openmotion_game_set_status':
      return 'Updated game status';
    case 'openmotion_game_wechat':
      return ({ status: 'Checked WeChat publishing', set_appid: 'Saved WeChat AppID', confirm: 'Confirmed WeChat publishing step',
        confirm_upload: 'Confirmed WeChat upload result', ip_check: 'Checked WeChat IP allowlist', preview: 'Created WeChat preview',
        upload: 'Checked WeChat upload' } as Record<string, string>)[String(args?.action)] ?? 'Checked WeChat publishing';
    case 'openmotion_game_publish':
      return 'Published playable game';
    case 'openmotion_game_tune':
      return action === 'get'
        ? 'Inspected game tuning parameters'
        : action === 'propose_presets'
          ? 'Proposed game feel presets'
          : action === 'commit'
            ? 'Saved game tuning parameters'
            : action === 'reset'
              ? 'Reset game tuning parameters'
              : 'Tuned game feel parameters';
    case 'openmotion_create_project':
      return 'Created Motion Studio project';
    case 'openmotion_get_project':
      return args?.projectId ? 'Inspected Motion project' : 'Listed Motion projects';
    case 'openmotion_edit_project':
      return 'Updated Motion composition';
    case 'openmotion_open_preview':
      return args?.target === 'providers'
        ? 'Prepared provider setup'
        : args?.target === 'templates'
          ? 'Prepared template library'
          : args?.target === 'explore'
            ? 'Prepared Explore'
            : 'Prepared Motion Studio preview';
    case 'openmotion_export_request':
      return 'Queued Motion MP4 export';
    case 'openmotion_export_cancel':
      return 'Cancelled Motion export';
    case 'openmotion_list_versions':
      return 'Listed Motion project versions';
    case 'openmotion_restore_version':
      return 'Restored Motion project version';
    case 'openmotion_import_assets':
      return 'Imported files into Motion project';
    case 'openmotion_list_templates':
    case 'openmotion_get_template':
      return 'Browsed Motion templates';
    case 'openmotion_list_skills':
    case 'openmotion_get_skill':
      return 'Read creative Skills';
    case 'openmotion_capability_discover':
      if (action === 'describe') return 'Inspected capability schema';
      if (action === 'quote') return 'Estimated capability cost';
      if (action === 'providers') return 'Checked media providers';
      if (action === 'models') return 'Listed media models';
      return 'Browsed capability catalog';
    case 'openmotion_capability_run':
      return args?.dryRun === true ? 'Previewed capability execution' : 'Ran media capability';
    case 'openmotion_job_manage':
      if (action === 'status') return 'Checked generation job status';
      if (action === 'wait_all') return 'Waited for generation jobs';
      if (action === 'cancel') return 'Cancelled generation job';
      if (action === 'retry_save') return 'Retried saving generation output';
      if (action === 'resume') return 'Resumed generation job';
      return 'Listed generation jobs';
    case 'openmotion_asset_manage':
      if (action === 'present_asset') return 'Presented workspace asset';
      if (action === 'browse_models') return 'Opened game asset catalog';
      if (action === 'search_models') return 'Searched game assets';
      if (action === 'acquire_model') return 'Downloaded game asset';
      if (action === 'read') return 'Inspected media asset';
      if (action === 'import') return 'Imported workspace asset';
      if (action === 'import_to_project') return 'Adopted asset into Motion project';
      if (action === 'brand_kit') return 'Worked with Brand Kit';
      if (action === 'get') return 'Read asset metadata';
      if (action === 'update') return 'Updated workspace asset';
      return 'Listed workspace assets';
    case 'openmotion_assets_use':
    case 'openmotion_assets':
      if (action === 'generate') return 'Generated workspace media asset';
      if (action === 'read') return 'Inspected media asset';
      if (action === 'brand_kit') return 'Worked with Brand Kit';
      if (action === 'status') return 'Checked media generation job';
      if (action === 'wait_all') return 'Waited for media generation jobs';
      if (action === 'import_to_project') return 'Adopted asset into Motion project';
      if (action === 'scenario') return 'Updated multi-step workflow run';
      if (action === 'transcript') return 'Processed speech transcript or captions';
      return 'Managed workspace assets';
    case 'openmotion_media_use':
      if (action === 'generate') return 'Generated media';
      if (action === 'models') return 'Listed media models';
      if (action === 'inspect') return 'Checked media providers';
      if (action === 'reference') return 'Read media provider guide';
      return 'Checked media gateway';
    case 'openmotion_project_archive':
      return 'Managed project archive';
    case 'openmotion_manage_project':
      return 'Organized workspace projects';
    default:
      return normalized.replace(/^openmotion_/, '').replaceAll('_', ' ');
  }
}

export function countUnifiedDiffStats(unifiedDiff: string): { addedLines: number; removedLines: number } {
  let addedLines = 0;
  let removedLines = 0;
  for (const line of unifiedDiff.replace(/\r\n/g, '\n').split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue;
    if (line.startsWith('+')) addedLines += 1;
    else if (line.startsWith('-')) removedLines += 1;
  }
  return { addedLines, removedLines };
}

export function buildUnifiedDiffPreview(
  oldText: string,
  newText: string,
  maxChars = 4000,
): { addedLines: number; removedLines: number; diffPreview: string } {
  const normOld = (oldText || '').replace(/\r\n/g, '\n');
  const normNew = (newText || '').replace(/\r\n/g, '\n');
  if (normOld === normNew) {
    return { addedLines: 0, removedLines: 0, diffPreview: '' };
  }
  const oldLines = normOld ? normOld.split('\n') : [];
  const newLines = normNew ? normNew.split('\n') : [];

  if (!oldLines.length) {
    const out = newLines.map(line => `+${line}`).join('\n');
    return {
      addedLines: newLines.length,
      removedLines: 0,
      diffPreview: out.length > maxChars ? `${out.slice(0, maxChars)}\n…` : out,
    };
  }
  if (!newLines.length) {
    const out = oldLines.map(line => `-${line}`).join('\n');
    return {
      addedLines: 0,
      removedLines: oldLines.length,
      diffPreview: out.length > maxChars ? `${out.slice(0, maxChars)}\n…` : out,
    };
  }

  // Fast bounded LCS diff for readable inline hunks; falls back to coarse hunk if very large.
  if (oldLines.length * newLines.length > 90_000) {
    let prefix = 0;
    while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix++;
    let suffix = 0;
    while (
      suffix < oldLines.length - prefix
      && suffix < newLines.length - prefix
      && oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
    ) suffix++;
    const removed = oldLines.slice(prefix, oldLines.length - suffix);
    const added = newLines.slice(prefix, newLines.length - suffix);
    const outLines = [
      `@@ -${prefix + 1},${removed.length} +${prefix + 1},${added.length} @@`,
      ...removed.map(line => `-${line}`),
      ...added.map(line => `+${line}`),
    ];
    const joined = outLines.join('\n');
    return {
      addedLines: added.length,
      removedLines: removed.length,
      diffPreview: joined.length > maxChars ? `${joined.slice(0, maxChars)}\n…` : joined,
    };
  }

  const m = oldLines.length;
  const n = newLines.length;
  const dp = new Int32Array((m + 1) * (n + 1));
  const width = n + 1;
  for (let i = m - 1; i >= 0; i--) {
    const row = i * width;
    const nextRow = (i + 1) * width;
    for (let j = n - 1; j >= 0; j--) {
      dp[row + j] = oldLines[i] === newLines[j]
        ? dp[nextRow + j + 1] + 1
        : Math.max(dp[nextRow + j], dp[row + j + 1]);
    }
  }

  const ops: { type: 'eq' | 'del' | 'add'; line: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ type: 'eq', line: oldLines[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * width + j] >= dp[i * width + (j + 1)]) {
      ops.push({ type: 'del', line: oldLines[i] });
      i++;
    } else {
      ops.push({ type: 'add', line: newLines[j] });
      j++;
    }
  }
  while (i < m) ops.push({ type: 'del', line: oldLines[i++] });
  while (j < n) ops.push({ type: 'add', line: newLines[j++] });

  let addedLines = 0;
  let removedLines = 0;
  const rendered: string[] = [];
  for (let idx = 0; idx < ops.length; idx++) {
    const op = ops[idx];
    if (op.type === 'add') {
      addedLines++;
      rendered.push(`+${op.line}`);
    } else if (op.type === 'del') {
      removedLines++;
      rendered.push(`-${op.line}`);
    } else {
      const nearChange = ops.slice(Math.max(0, idx - 2), Math.min(ops.length, idx + 3)).some(o => o.type !== 'eq');
      if (nearChange) rendered.push(` ${op.line}`);
    }
  }
  const diffPreview = rendered.join('\n');
  return {
    addedLines,
    removedLines,
    diffPreview: diffPreview.length > maxChars ? `${diffPreview.slice(0, maxChars)}\n…` : diffPreview,
  };
}

export type SuperAgentToolClassificationMeta = {
  kind?: string;
  title?: string;
  locations?: Array<{ path?: string; line?: number }>;
  diffs?: Array<{ path?: string; oldText?: string; newText?: string }>;
};

function firstString(...candidates: unknown[]): string | undefined {
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return undefined;
}

function firstNumber(...candidates: unknown[]): number | undefined {
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return undefined;
}

function shortTargetName(filePath: string): string {
  const parts = filePath.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || filePath;
}

const BINARY_FILE_RE = /\.(?:png|jpe?g|webp|gif|avif|ico|bmp|ktx2|mp3|wav|ogg|m4a|aac|flac|mp4|webm|mov|woff2?|ttf|otf|wasm|glb|bin|pdf|zip)$/i;

export function isBinaryFilePath(filePath: string): boolean {
  return BINARY_FILE_RE.test(filePath.trim());
}

function extractBatchFileOperations(
  args: Record<string, unknown>,
  defaultAction: 'create' | 'edit' | 'delete' = 'edit',
): SuperAgentFileOperation[] {
  const ops: SuperAgentFileOperation[] = [];
  const seen = new Set<string>();
  const pushEntry = (
    rawPath: unknown,
    rawContent: unknown,
    encoding: unknown,
    entryAction: 'create' | 'edit' | 'delete' = defaultAction,
  ) => {
    if (typeof rawPath !== 'string') return;
    const cleanPath = rawPath.trim();
    if (!cleanPath || seen.has(cleanPath)) return;
    seen.add(cleanPath);
    const binary = encoding === 'base64' || isBinaryFilePath(cleanPath);
    const content = !binary && typeof rawContent === 'string' ? rawContent : undefined;
    if (entryAction === 'delete') {
      ops.push({ action: 'delete', path: cleanPath, ...(binary ? { binary: true } : {}) });
      return;
    }
    if (content !== undefined) {
      const preview = buildUnifiedDiffPreview('', content);
      ops.push({
        action: entryAction,
        path: cleanPath,
        ...(binary ? { binary: true } : {}),
        addedLines: preview.addedLines,
        ...(preview.diffPreview ? { diffPreview: preview.diffPreview } : {}),
      });
      return;
    }
    ops.push({
      action: entryAction,
      path: cleanPath,
      ...(binary ? { binary: true } : {}),
    });
  };

  if (Array.isArray(args.files)) {
    for (const item of args.files.slice(0, 200)) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      const itemAction = entry.delete === true || entry.action === 'delete'
        ? 'delete'
        : entry.action === 'create'
          ? 'create'
          : defaultAction;
      pushEntry(entry.path, entry.content, entry.encoding, itemAction);
    }
  }
  if (!ops.length && typeof args.path === 'string') {
    pushEntry(args.path, args.content, args.encoding, defaultAction);
  }
  return ops;
}

export function buildStructuredToolFields(
  classified: {
    domain?: string;
    operation?: string;
    readOnly?: boolean;
    progressKey?: string;
    healKey?: string;
  },
  validationPassed?: boolean,
  args?: Record<string, unknown>,
): Pick<SuperAgentToolEvent, 'domain' | 'operation' | 'readOnly' | 'progressKey' | 'healKey' | 'validation'> {
  const verifier = typeof args?.verifier === 'string'
    ? args.verifier
    : classified.operation === 'validate' ? 'validate' : undefined;
  return {
    ...(classified.domain ? { domain: classified.domain } : {}),
    ...(classified.operation ? { operation: classified.operation } : {}),
    ...(classified.readOnly !== undefined ? { readOnly: classified.readOnly } : {}),
    ...(classified.progressKey ? { progressKey: classified.progressKey } : {}),
    ...(classified.healKey ? { healKey: classified.healKey } : {}),
    ...(validationPassed !== undefined ? { validation: { passed: validationPassed, ...(verifier ? { verifier } : {}) } } : {}),
  };
}

export function classifySuperAgentTool(
  tool: string,
  args: Record<string, unknown> = {},
  acpMeta?: SuperAgentToolClassificationMeta,
): {
  category: SuperAgentToolCategory;
  label: string;
  domain?: string;
  operation?: string;
  readOnly?: boolean;
  progressKey?: string;
  healKey?: string;
  summary?: string;
  command?: string;
  fileOp?: SuperAgentFileOperation;
  files?: SuperAgentFileOperation[];
} {
  const rawName = (tool || 'tool').trim();
  const normalized = stripSuperAgentMcpPrefix(rawName);
  const lower = normalized.toLowerCase();
  const action = typeof args.action === 'string' ? args.action : '';
  const semantics = resolveStructuredToolEventMeta(normalized, args);

  const buildDiffFiles = (): SuperAgentFileOperation[] | undefined => {
    if (!acpMeta?.diffs?.length) return undefined;
    return acpMeta.diffs
      .filter(d => typeof d.path === 'string' && d.path.trim())
      .map(d => {
        const oldStr = typeof d.oldText === 'string' ? d.oldText : '';
        const newStr = typeof d.newText === 'string' ? d.newText : '';
        const act: SuperAgentFileOperation['action'] = !oldStr ? 'create' : !newStr ? 'delete' : 'edit';
        const stats = buildUnifiedDiffPreview(oldStr, newStr);
        return {
          action: act,
          path: d.path!.trim(),
          addedLines: stats.addedLines,
          removedLines: stats.removedLines,
          ...(stats.diffPreview ? { diffPreview: stats.diffPreview } : {}),
        };
      });
  };

  // 0. OpenDesign Kernel v2 first-class MCP tools
  if (normalized.startsWith('opendesign_')) {
    const humanLabel = formatSuperAgentToolLabel(normalized, args);
    if (normalized === 'opendesign_file_read') {
      const filePath = firstString(args.path);
      const op: SuperAgentFileOperation | undefined = filePath ? { action: 'read', path: filePath } : undefined;
      return { ...semantics, category: 'file_read', label: humanLabel, ...(filePath ? { summary: filePath } : {}), ...(op ? { fileOp: op } : {}) };
    }
    if (normalized === 'opendesign_file_write') {
      const normalizedWriteArgs = normalizeGameKernelArgs('opendesign_file_write', args);
      const effectiveArgs = normalizedWriteArgs && typeof normalizedWriteArgs === 'object' && !Array.isArray(normalizedWriteArgs)
        ? normalizedWriteArgs as Record<string, unknown>
        : args;
      const files = extractBatchFileOperations(effectiveArgs, 'edit');
      const fileOp = files[0];
      return {
        ...semantics,
        category: action === 'import_asset' ? 'file_write' : 'file_edit',
        label: humanLabel,
        ...(files.length ? { summary: files.length === 1 ? files[0].path : `${files.length} files` } : {}),
        ...(fileOp ? { fileOp, files } : {}),
      };
    }
    if (normalized === 'opendesign_studio_action' && action === 'capture_cover') {
      const op: SuperAgentFileOperation = { action: 'create', path: 'assets/cover.png', binary: true };
      return { ...semantics, category: 'file_write', label: humanLabel, summary: 'assets/cover.png', fileOp: op, files: [op] };
    }
    const imageClassified = classifyPilotImageToolEvent(normalized, args, semantics, humanLabel);
    if (imageClassified) return imageClassified;
    const defaultSummary = firstString(args.capabilityId, args.model, args.title, args.verifier, args.target, args.kind, args.action);
    return { ...semantics, category: 'mcp', label: humanLabel, ...(defaultSummary ? { summary: defaultSummary } : {}) };
  }

  // 0b. Cloud Pilot built-in skill & legacy media tools
  if (normalized === 'list_skills' || normalized === 'read_skill' || normalized === 'list_media_models' || normalized === 'generate_media') {
    const humanLabel = formatSuperAgentToolLabel(normalized, args);
    const summary = normalized === 'read_skill' ? firstString(args.name, args.skill, args.id, args.path)
      : normalized === 'generate_media' ? firstString(args.filename, args.kind, args.model) : undefined;
    return { ...semantics, category: 'mcp', label: humanLabel, ...(summary ? { summary } : {}) };
  }

  // 1. OpenMotion first-class MCP tools
  if (normalized.startsWith('openmotion_')) {
    const humanLabel = formatSuperAgentToolLabel(normalized, args);
    if (normalized === 'openmotion_design_edit') {
      if (action === 'read_file') {
        const filePath = firstString(args.path, Array.isArray(args.files) ? (args.files[0] as any)?.path : undefined);
        if (filePath) {
          const op: SuperAgentFileOperation = { action: 'read', path: filePath };
          return { ...semantics, category: 'file_read', label: humanLabel, summary: filePath, fileOp: op };
        }
      }
      if (action === 'delete' || action === 'delete_file') {
        const files = extractBatchFileOperations(args, 'delete');
        if (files.length) {
          return {
            ...semantics,
            category: 'file_delete',
            label: humanLabel,
            summary: files.length === 1 ? files[0].path : `${files.length} files`,
            fileOp: files[0],
            files,
          };
        }
      }
      if (action === 'write' || Array.isArray(args.files) || typeof args.path === 'string') {
        const files = extractBatchFileOperations(args, 'edit');
        if (files.length) {
          return {
            ...semantics,
            category: 'file_edit',
            label: humanLabel,
            summary: files.length === 1 ? files[0].path : `${files.length} files`,
            fileOp: files[0],
            files,
          };
        }
      }
    }
    if (normalized === 'openmotion_game_write_files' || normalized === 'openmotion_game_read_file') {
      const isRead = normalized === 'openmotion_game_read_file';
      if (isRead) {
        const filePath = firstString(args.path, Array.isArray(args.files) ? (args.files[0] as any)?.path : undefined);
        const op: SuperAgentFileOperation | undefined = filePath
          ? { action: 'read', path: filePath }
          : undefined;
        return {
          ...semantics,
          category: 'file_read',
          label: humanLabel,
          ...(filePath ? { summary: filePath } : {}),
          ...(op ? { fileOp: op } : {}),
        };
      }
      const files = extractBatchFileOperations(args, 'edit');
      const fileOp = files[0];
      return {
        ...semantics,
        category: 'file_edit',
        label: humanLabel,
        ...(files.length ? { summary: files.length === 1 ? files[0].path : `${files.length} files` } : {}),
        ...(fileOp ? { fileOp, files } : {}),
      };
    }
    if (normalized === 'openmotion_game_capture_cover') {
      const op: SuperAgentFileOperation = {
        action: 'create',
        path: 'assets/cover.png',
        binary: true,
      };
      return {
        ...semantics,
        category: 'file_write',
        label: humanLabel,
        summary: 'assets/cover.png',
        fileOp: op,
        files: [op],
      };
    }
    if (normalized === 'openmotion_edit_project') {
      const files = extractBatchFileOperations(args, 'edit');
      if (files.length) {
        return {
          ...semantics,
          category: 'file_edit',
          label: humanLabel,
          summary: files.length === 1 ? files[0].path : `${files.length} files`,
          fileOp: files[0],
          files,
        };
      }
    }
    const defaultSummary = normalized === 'openmotion_media_use' && action === 'reference'
      ? firstString(args.provider, args.model, args.title, args.url)
      : firstString(args.capabilityId, args.model, args.title, args.url);
    return {
      ...semantics,
      category: 'mcp',
      label: humanLabel,
      ...(defaultSummary ? { summary: defaultSummary } : {}),
    };
  }

  const argPath = firstString(
    args.Path,
    args.path,
    args.TargetFile,
    args.target_file,
    args.file_path,
    args.filePath,
    args.AbsolutePath,
    args.DirectoryPath,
    args.SearchPath,
    acpMeta?.locations?.[0]?.path,
  );
  const startLine = firstNumber(args.StartLine, args.start_line, args.offset, acpMeta?.locations?.[0]?.line);
  const endLine = firstNumber(args.EndLine, args.end_line);
  const cmdStr = firstString(args.CommandLine, args.command, args.cmd);

  // 2. Shell / command execution tools (Codex commandExecution, Claude Bash, Antigravity run_command, ACP execute)
  if (
    lower === 'run_command'
    || lower === 'bash'
    || lower === 'commandexecution'
    || lower === 'command_execution'
    || lower === 'shell'
    || lower === 'exec'
    || acpMeta?.kind === 'execute'
    || Boolean(cmdStr && lower.includes('command'))
  ) {
    const command = cmdStr || firstString(acpMeta?.title) || rawName;
    const label = acpMeta?.title && acpMeta.title !== rawName
      ? acpMeta.title
      : firstString(args.toolSummary, args.description) || 'Executed command';
    return {
      category: 'command',
      label,
      command,
      summary: command,
    };
  }

  // 3. File creation tools (Write, write_to_file, write_file)
  if (lower === 'write_to_file' || lower === 'write_file' || lower === 'write' || lower === 'create_file') {
    const content = firstString(args.CodeContent, args.Content, args.content);
    const addedLines = content ? content.replace(/\r\n/g, '\n').split('\n').length : 0;
    const diffPreview = content ? buildUnifiedDiffPreview('', content).diffPreview : undefined;
    const files = buildDiffFiles() ?? (argPath ? [{
      action: 'create' as const,
      path: argPath,
      addedLines,
      removedLines: 0,
      ...(diffPreview ? { diffPreview } : {}),
    }] : undefined);
    const op = files?.[0];
    return {
      category: 'file_write',
      label: argPath ? `Created ${shortTargetName(argPath)}` : acpMeta?.title || 'Created file',
      summary: argPath,
      ...(op ? { fileOp: op } : {}),
      ...(files ? { files } : {}),
    };
  }

  // 4. File edit tools (Edit, MultiEdit, replace_file_content, multi_replace_file_content, edit_file, sed_file, fileChange)
  if (
    lower === 'edit'
    || lower === 'multiedit'
    || lower === 'edit_file'
    || lower === 'replace_file_content'
    || lower === 'multi_replace_file_content'
    || lower === 'sed_file'
    || lower === 'notebookedit'
    || lower === 'notebook_edit'
    || lower === 'filechange'
    || lower === 'file_change'
    || acpMeta?.kind === 'edit'
    || acpMeta?.kind === 'move'
  ) {
    const oldChunk = firstString(args.old_string, args.TargetContent, args.Target) ?? '';
    const newChunk = firstString(args.new_string, args.ReplacementContent, args.Replacement) ?? '';
    const diffFromArgs = (oldChunk || newChunk) ? buildUnifiedDiffPreview(oldChunk, newChunk) : undefined;
    const files = buildDiffFiles() ?? (argPath ? [{
      action: 'edit' as const,
      path: argPath,
      ...(startLine !== undefined ? { lineStart: startLine } : {}),
      ...(endLine !== undefined ? { lineEnd: endLine } : {}),
      ...(diffFromArgs ? {
        addedLines: diffFromArgs.addedLines,
        removedLines: diffFromArgs.removedLines,
        diffPreview: diffFromArgs.diffPreview,
      } : {}),
    }] : undefined);
    const op = files?.[0];
    return {
      category: 'file_edit',
      label: argPath ? `Edited ${shortTargetName(argPath)}` : acpMeta?.title || 'Edited files',
      summary: argPath,
      ...(op ? { fileOp: op } : {}),
      ...(files ? { files } : {}),
    };
  }

  // 5. File deletion
  if (lower === 'delete_file' || lower === 'remove_file' || acpMeta?.kind === 'delete') {
    const files = buildDiffFiles() ?? (argPath ? [{ action: 'delete' as const, path: argPath }] : undefined);
    return {
      category: 'file_delete',
      label: argPath ? `Deleted ${shortTargetName(argPath)}` : acpMeta?.title || 'Deleted file',
      summary: argPath,
      ...(files?.[0] ? { fileOp: files[0] } : {}),
      ...(files ? { files } : {}),
    };
  }

  // 6. File / directory read tools
  if (
    lower === 'read_file'
    || lower === 'view_file'
    || lower === 'read'
    || lower === 'ls'
    || lower === 'list_dir'
    || acpMeta?.kind === 'read'
  ) {
    const op: SuperAgentFileOperation | undefined = argPath
      ? {
          action: 'read',
          path: argPath,
          ...(startLine !== undefined ? { lineStart: startLine } : {}),
          ...(endLine !== undefined ? { lineEnd: endLine } : {}),
        }
      : undefined;
    const isDir = lower === 'ls' || lower === 'list_dir';
    return {
      category: 'file_read',
      label: argPath
        ? `${isDir ? 'Listed' : 'Read'} ${shortTargetName(argPath)}`
        : acpMeta?.title || (isDir ? 'Listed directory' : 'Read file'),
      summary: argPath,
      ...(op ? { fileOp: op } : {}),
    };
  }

  // 7. Codebase search tools
  if (
    lower === 'grep_search'
    || lower === 'grep'
    || lower === 'glob'
    || lower === 'find_by_name'
    || lower === 'search_files'
    || acpMeta?.kind === 'search'
  ) {
    const q = firstString(args.Query, args.Pattern, args.pattern, args.query, argPath);
    return {
      category: 'search',
      label: q ? `Searched ${q}` : acpMeta?.title || 'Searched workspace',
      summary: q,
    };
  }

  // 8. Web / browser tools
  if (
    lower === 'search_web'
    || lower === 'websearch'
    || lower === 'web_search'
    || lower === 'webfetch'
    || lower === 'web_fetch'
    || lower === 'read_url_content'
    || lower === 'open_browser_url'
    || lower.startsWith('browser_')
    || acpMeta?.kind === 'fetch'
  ) {
    const q = firstString(args.query, args.url, args.Url);
    return {
      category: 'web',
      label: q ? (lower.includes('search') ? `Searched web: ${q}` : `Fetched ${q}`) : acpMeta?.title || 'Web tool',
      summary: q,
    };
  }

  // 9. Subagent delegation
  if (lower === 'invoke_subagent' || lower === 'task' || lower === 'agent') {
    const desc = firstString(args.Role, args.description, args.subagent_type, args.TypeName);
    return {
      category: 'agent',
      label: desc ? `Subagent: ${desc}` : acpMeta?.title || 'Delegated subagent',
      summary: desc,
    };
  }

  // 10. External MCP tools (`mcp__server__tool` or `call_mcp_tool`)
  if (rawName.startsWith('mcp__') || lower === 'call_mcp_tool' || lower === 'mcptoolcall') {
    const mcpTool = firstString(args.ToolName, args.toolName) || normalized.replace(/^mcp__/, '').replaceAll('__', ' · ');
    return {
      category: 'mcp',
      label: acpMeta?.title && acpMeta.title !== rawName ? acpMeta.title : mcpTool,
      summary: firstString(args.ServerName, args.serverName),
    };
  }

  // Fallback
  const files = buildDiffFiles();
  return {
    category: files?.length ? 'file_edit' : 'tool',
    label: acpMeta?.title && acpMeta.title.trim() ? acpMeta.title.trim() : normalized.replaceAll('_', ' '),
    summary: firstString(argPath, cmdStr, args.query, args.description),
    ...(files?.[0] ? { fileOp: files[0] } : {}),
    ...(files ? { files } : {}),
  };
}

export function modeToSuperAgentIntent(mode?: SuperAgentModeId | SuperAgentIntent): SuperAgentIntent | undefined {
  switch (mode) {
    case 'coding':
      return 'coding';
    case 'design':
      return 'design';
    case 'research':
      return 'research';
    case 'visualization':
      return 'visualization';
    case 'image':
      return 'image';
    case 'motion':
    case 'media':
      return 'video';
    case 'tv':
      return 'tv';
    case 'audio':
      return 'audio';
    case 'game':
      return 'game';
    case 'website':
      return 'website';
    case 'deck':
      return 'slides';
    case 'document':
      return 'document';
    case 'poster':
      return 'poster';
    default:
      return normalizeSuperAgentIntent(mode);
  }
}

const TV_STUDIO_ARTIFACT_URL_RE = /^(?:https?:\/\/[^/?#]+)?\/opentv-app\/projects\/[^/?#]+\/(?:canvas\/[^/?#]+|interactive(?:\/[^/?#]+)?(?:[?#].*)?$)/;

function isTvStudioWebArtifact(artifact: Pick<SuperAgentArtifact, 'kind' | 'url'>): boolean {
  return artifact.kind === 'web' && typeof artifact.url === 'string' && TV_STUDIO_ARTIFACT_URL_RE.test(artifact.url);
}

export function artifactToSuperAgentIntent(
  artifact: Pick<SuperAgentArtifact, 'kind' | 'scenario' | 'title'> & { url?: string },
): SuperAgentIntent | undefined {
  switch (artifact.kind) {
    case 'game-project':
      return 'game';
    case 'motion-project':
    case 'motion-export':
    case 'asset-video':
      return 'video';
    case 'web':
      return isTvStudioWebArtifact(artifact) ? 'tv' : undefined;
    case 'asset-image':
      return 'image';
    case 'asset-audio':
      return 'audio';
    case 'brand-kit':
      return 'brand';
    case 'design-project':
      return designScenarioToSuperAgentIntent(artifact.scenario) ?? 'website';
    default:
      return undefined;
  }
}

const CODING_TOOL_CATEGORIES = new Set<SuperAgentToolCategory>([
  'command',
  'file_read',
  'file_write',
  'file_edit',
  'file_delete',
  'search',
]);

const GREETING_OR_SMALL_TALK_RE = /^(?:hi|hello|hey|yo|sup|hola|good\s+(?:morning|afternoon|evening|night)|thanks|thank\s+you|thx|test|testing|ping|who\s+are\s+you|what\s+can\s+you\s+do|help|你好|您好|你好呀|你好啊|嗨|嗨呀|哈喽|哈罗|喂|在吗|在不在|请问在吗|早上好|早安|上午好|中午好|下午好|晚上好|晚安|谢谢|感谢|测试|试试|你是谁|你能做什么|你可以做什么|介绍一下你自己)$/i;

/** Returns true when a prompt is a standalone greeting or small-talk turn with no creative task brief. */
export function isGreetingOrSmallTalkPrompt(text: string): boolean {
  const normalized = (text || '')
    .trim()
    .replace(/^[!！?？.。,，~～…\s]+|[!！?？.。,，~～…\s]+$/g, '');
  if (!normalized || normalized.length > 40) return false;
  return GREETING_OR_SMALL_TALK_RE.test(normalized);
}

const EXPLICIT_IMAGE_CREATION_RE = /(?:\b(?:generate|create|make|design|draw|paint|sketch|render|illustrate|edit|remove background|relight)\b(?:(?!\b(?:website|landing page|web app|mobile app|dashboard|slides?|deck|presentation|motion video|video reel)\b).){0,24}\b(?:image|poster|illustration|artwork|photo|thumbnail|cover(?!\s+letter\b))\b|^(?:a|an|the)?\s*(?:[\w-]+\s+){0,3}\b(?:poster|illustration|artwork|thumbnail|cover\s+(?:image|art|artwork)|(?:game|book|album|magazine|podcast|article)\s+cover)\b|(?:生成|制作|做|设计).*?(?:图片|海报|插画|封面)|生图|画一张|画一只|画一个|画一幅|做一张.*?(?:图|海报)|修图|海报)/i;
const EXPLICIT_GAME_CREATION_RE = /(?:\b(?:make|build|create|code|develop|design)\b(?:(?!\b(?:for|of|about|from|with)\b)[^,.;:!?]){0,32}\bgame\b(?!\s+(?:cover|poster|image|illustration|artwork|photo|thumbnail|icon|sprite|banner|logo|art|asset|assets|ui|hud|mockup)\b)|(?:做|写|开发|制作|打造|来)(?:(?!海报|封面|配图|插画|图片|图|图标|立绘|壁纸|张|幅)[^，。！？,.!?]){0,16}(?:小游戏|游戏)(?!\s*(?:封面|海报|配图|插画|图片|图|图标|头像|立绘|壁纸)))/i;

export function detectIntentFromPrompt(
  text: string,
  attachments?: SuperAgentResourceAttachment[],
): SuperAgentIntent {
  const source = (text || '').trim();
  if (/^\[Mode:\s*Design Studio\s*·\s*Image Artwork/i.test(source)) return 'image';
  if (/^\[Mode:\s*Design Studio\s*·\s*HTML Design\s*\|\s*Module:\s*Slide deck\b/i.test(source)) return 'slides';
  if (/^\[Mode:\s*Design Studio\s*·\s*HTML Design\s*\|\s*Module:\s*Document\b/i.test(source)) return 'document';
  if (/^\[Mode:\s*Design Studio\s*·\s*HTML Design\s*\|\s*Module:\s*Poster\b/i.test(source)) return 'poster';
  if (/^\[Mode:\s*Design Studio\b/i.test(source)) return 'design';
  if (/^\[Mode:\s*Research a topic\b/i.test(source)) return 'research';
  if (/^\[Mode:\s*Visualization\b/i.test(source)) return 'visualization';
  if (/^\[Mode:\s*Game Studio\b/i.test(source)) return 'game';
  if (/^\[(?:Mode:\s*Coding|Coding:)/i.test(source)) return 'coding';
  if (/^\[Mode:\s*Image Artwork/i.test(source)) return 'image';
  if (/^\[Mode:\s*(?:Motion graphics|AI Cinema Video)/i.test(source)) return 'video';
  if (/^\[Mode:\s*Audio & Sound/i.test(source)) return 'audio';
  if (/^\[Mode:\s*HTML Game/i.test(source)) return 'game';
  if (/^\[Mode:\s*Website & App/i.test(source)) return 'website';
  if (/^\[Mode:\s*Slides & Docs/i.test(source)) return 'slides';
  if (/^\[Mode:\s*Document\b/i.test(source)) return 'document';
  if (/^\[Mode:\s*Poster\b/i.test(source)) return 'poster';

  // Explicit OpenMotion / OpenDesign tool names or attached studio projects always map to their creative domain first
  if (
    /\bopenmotion_game_|openmotion-game|(?:openmotion|opendesign|opengame):\/\/workflow\/game\//i.test(source)
    || attachments?.some(att => att.kind === 'game-project')
  ) {
    return 'game';
  }
  if (attachments?.some(att => att.kind === 'tv-project')) {
    return 'tv';
  }
  if (/\bopenmotion_design_|(?:openmotion|opendesign):\/\/workflow\/design\//i.test(source)) return 'website';
  if (/\bopenmotion_(?:create_project|edit_project|export_request)\b|(?:openmotion|opendesign):\/\/workflow\/(?:motion|production)\//i.test(source)) return 'video';

  // Strong software-engineering cues (non-HTML source files, CLIs, bugfix/refactor/test tasks)
  if (
    /\b(?:git|npm|pnpm|npx|yarn|vitest|pytest|cargo|rustc|go test|node -v|node --|bash|zsh|shell|terminal|cli|debug|refactor|typecheck|lint|compile|unit test|bugfix|bug fix|fix (?:the |a |this )?bug|stack trace|pull request|git diff|code review)\b/i.test(source)
    || /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|cpp|c|h|css|scss|sh|json|yaml|yml)\b/i.test(source)
    || /(?:写代码|重构|调试|修\s*bug|修复.*?(?:bug|报错|问题|类型)|单元测试|单测|脚本|终端|命令行|报错|编译|类型检查)/i.test(source)
  ) {
    return 'coding';
  }

  // Explicit image requests mentioning a game as visual subject (e.g. "Generate a cover image for a farming game")
  // must resolve to image rather than game unless the user explicitly asks to build a game.
  if (EXPLICIT_IMAGE_CREATION_RE.test(source) && !EXPLICIT_GAME_CREATION_RE.test(source)) {
    return 'image';
  }

  // Creative deliverables
  if (/(?:\b(?:arcade|shooter|puzzle|webgl|playable)\s+)?\bgame\b|小游戏|写个游戏|做个游戏|游戏|射击游戏|闯关|联机游戏/i.test(source)) {
    return 'game';
  }
  if (/(?:landing page|dashboard|\bwebsite\b|web app|mobile app|\bprototype\b|网站|网页|落地页|仪表盘|原型)/i.test(source)) {
    return 'website';
  }
  if (/(?:pitch deck|\bslides?\b|presentation|\bpptx\b|幻灯片|演示文稿|\bppt\b|商业计划书)/i.test(source)) {
    return 'slides';
  }
  if (/(?:\b(?:motion video|hyperframes|seedance|cinema)\b|\bmp4\b|video reel|\bvideos?\b|视频|短片|动效|宣传片|剪辑|动画)/i.test(source)) {
    return 'video';
  }
  if (EXPLICIT_IMAGE_CREATION_RE.test(source)) {
    return 'image';
  }
  if (/(?:\b(?:soundtrack|music|audio|voiceover|sfx|tts|narration|podcast)\b|音乐|配乐|音效|配音|旁白|音频|播客)/i.test(source)) {
    return 'audio';
  }
  if (/(?:\bbrand[- ]?kit\b|\bdesign system\b|品牌套件|品牌规范|配色方案)/i.test(source)) {
    return 'brand';
  }

  // General coding fallback (when not clearly a creative asset prompt)
  if (/(?:\b(?:diff|script|repo|repository|codebase)\b|代码|编程|接口|函数)/i.test(source)) {
    return 'coding';
  }

  if (attachments?.length) {
    const first = attachments[0];
    if (first.kind === 'game-project') return 'game';
    if (first.kind === 'tv-project') return 'tv';
    if (first.kind === 'motion-project' || first.kind === 'motion-template' || first.kind === 'social-template' || first.modality === 'video') return 'video';
    if (first.modality === 'image') return 'image';
    if (first.modality === 'audio') return 'audio';
    if (first.kind === 'brand-kit') return 'brand';
    if (first.kind === 'design-project' || first.kind === 'design-template') {
      return designScenarioToSuperAgentIntent(first.scenario) ?? 'website';
    }
  }

  return 'chat';
}

const PRIMARY_PROJECT_ARTIFACT_KINDS = new Set<SuperAgentArtifactKind>([
  'game-project',
  'design-project',
  'motion-project',
  'motion-export',
]);

const PRIMARY_PROJECT_INTENTS = new Set<SuperAgentIntent>([
  'game',
  'design',
  'website',
  'slides',
  'document',
  'poster',
  'coding',
  'research',
  'visualization',
  'brand',
]);

const STUDIO_PRIOR_MODES = new Set<SuperAgentModeId>([
  'game',
  'motion',
  'tv',
  'design',
  'website',
  'deck',
  'document',
  'image',
  'media',
  'audio',
]);

function isCompatiblePromptIntent(
  chatIntent: SuperAgentIntent,
  promptIntent: SuperAgentIntent,
): boolean {
  if (promptIntent === chatIntent) return true;
  if (chatIntent === 'design' && (promptIntent === 'website' || promptIntent === 'slides' || promptIntent === 'document' || promptIntent === 'poster')) return true;
  if ((chatIntent === 'website' || chatIntent === 'slides' || chatIntent === 'document' || chatIntent === 'poster') && promptIntent === 'design') return true;
  return false;
}

export function hasSuperAgentPrimaryProject(
  chat: Pick<SuperAgentChat, 'artifacts' | 'projectKind'>,
): boolean {
  if (chat.projectKind === 'game' || chat.projectKind === 'motion' || chat.projectKind === 'design') {
    return true;
  }
  return (chat.artifacts ?? []).some(a => PRIMARY_PROJECT_ARTIFACT_KINDS.has(a.kind) || isTvStudioWebArtifact(a));
}

const DOWNGRADABLE_STUDIO_PROJECT_INTENTS = new Set<SuperAgentIntent>([
  'game',
  'design',
  'website',
  'slides',
  'document',
  'poster',
  'video',
  'tv',
]);

/**
 * Determines whether a studio project intent (`game`, `design`, `website`, `slides`, `video`) is
 * backed by an actual project binding or a matching user prompt.
 * Project-less conversations stamped with a studio entry mode whose user sent a greeting or
 * standalone media request (or only produced a standalone media artifact) are ungrounded and may
 * downgrade cleanly. Non-studio modes (`coding`, `research`, `visualization`, `brand`) have no
 * mandatory managed project artifact and stay grounded.
 */
export function isSuperAgentProjectIntentGrounded(
  chat: Pick<SuperAgentChat, 'artifacts' | 'messages'> & Partial<Pick<SuperAgentChat, 'projectKind' | 'workingDir'>>,
  intent: SuperAgentIntent | undefined,
): boolean {
  if (!intent) return false;
  if (!DOWNGRADABLE_STUDIO_PROJECT_INTENTS.has(intent)) return true;
  if (hasSuperAgentPrimaryProject(chat)) return true;

  const messages = chat.messages ?? [];
  const userMessages = messages.filter(m => m.role === 'user');
  const artifacts = chat.artifacts ?? [];

  // An empty chat before its first message keeps its initial intent.
  if (userMessages.length === 0) return true;

  // Supporting media inside a conversation whose user explicitly asked for this project domain
  // (e.g. a game brief that also requests BGM/cover art) must keep the project intent locked.
  for (const msg of userMessages) {
    const promptIntent = detectIntentFromPrompt(msg.text, msg.attachments);
    if (isCompatiblePromptIntent(intent, promptIntent)) return true;
  }

  // Before any standalone deliverable artifact lands, retain an explicit studio prior for
  // non-greeting prompts so reloads do not erase the user's selected Studio mode.
  const hasNonWebArtifact = artifacts.some(a => a.kind !== 'web');
  if (!hasNonWebArtifact) {
    const firstUser = userMessages[0];
    const hasAttachments = Boolean(firstUser.attachments?.length);
    if (hasAttachments || !isGreetingOrSmallTalkPrompt(firstUser.text)) {
      return true;
    }
  }

  return false;
}

/**
 * Resolves the conversation intent when starting a user turn from explicit signals only
 * (bound project, explicit studio/composer mode, or explicit conversation intent).
 * Never infers intent from prompt keyword regexes so neutral `super-agent` turns stay
 * neutral and let the Agent route autonomously.
 */
export function resolveTurnChatIntent(input: {
  currentIntent?: SuperAgentIntent;
  mode?: SuperAgentModeId;
  text: string;
  attachments?: SuperAgentResourceAttachment[];
  hasPrimaryProject?: boolean;
  projectKind?: SuperAgentChat['projectKind'];
  workingDir?: string;
  messages?: SuperAgentChat['messages'];
}): SuperAgentIntent {
  const hasBoundProject = Boolean(
    input.hasPrimaryProject
    || input.projectKind === 'game'
    || input.projectKind === 'motion'
    || input.projectKind === 'design',
  );
  const modeIntent = modeToSuperAgentIntent(input.mode);
  const hasAttachments = Boolean(input.attachments?.length);
  const pureGreeting = !hasAttachments && isGreetingOrSmallTalkPrompt(input.text);

  if (hasBoundProject) {
    if (modeIntent && (!input.mode || !STUDIO_PRIOR_MODES.has(input.mode))) {
      return modeIntent;
    }
    if (input.currentIntent && input.currentIntent !== 'chat') {
      return input.currentIntent;
    }
    return modeIntent ?? 'chat';
  }

  if (modeIntent) {
    // Explicit non-studio modes (coding, research, visualization) always honor the user's mode pick.
    if (!input.mode || !STUDIO_PRIOR_MODES.has(input.mode)) {
      return modeIntent;
    }
    if (pureGreeting) {
      return 'chat';
    }
    const hasSpecificDesignIntent =
      input.currentIntent === 'slides' || input.currentIntent === 'document' || input.currentIntent === 'poster' || input.currentIntent === 'website';
    if (modeIntent === 'design' && hasSpecificDesignIntent) {
      return input.currentIntent!;
    }
    return modeIntent;
  }

  // No mode passed on this turn: keep neutral conversations neutral instead of guessing via regex.
  if (!input.currentIntent || input.currentIntent === 'chat') {
    return 'chat';
  }
  if (
    pureGreeting
    && input.currentIntent !== 'coding'
    && input.currentIntent !== 'research'
    && input.currentIntent !== 'visualization'
  ) {
    return 'chat';
  }
  return input.currentIntent;
}

function latestPrimaryProjectArtifact(
  artifacts: readonly SuperAgentArtifact[],
): SuperAgentArtifact | undefined {
  let best: SuperAgentArtifact | undefined;
  let bestTime = -1;
  for (const artifact of artifacts) {
    if (!PRIMARY_PROJECT_ARTIFACT_KINDS.has(artifact.kind)) continue;
    const ts = Math.max(artifact.presentedAt ?? 0, artifact.updatedAt ?? 0, artifact.createdAt ?? 0);
    if (!best || ts >= bestTime) {
      best = artifact;
      bestTime = ts;
    }
  }
  return best;
}

const NON_MUTATING_PROJECT_WRITE_ACTIONS = new Set([
  'archive',
  'trash',
  'delete',
  'remove',
  'list',
  'get',
  'versions',
]);

const NON_MUTATING_STUDIO_ACTIONS = new Set([
  'action',
  'open_in',
  'search_game_props',
  'archive',
]);

/**
 * Resolve a session intent from a completed, write-class project-mutating tool event.
 * Running, failed, read-only, and non-project-mutating tool calls always return `undefined`.
 */
export function resolveProjectMutationIntentFromTool(
  ev: Pick<SuperAgentToolEvent, 'tool' | 'category' | 'domain' | 'operation' | 'readOnly' | 'status' | 'files' | 'outputPreview'>,
  args?: Record<string, unknown>,
): SuperAgentIntent | undefined {
  if (ev.status === 'running' || ev.status === 'failed') return undefined;
  if (ev.readOnly === true) return undefined;

  const clean = normalizeOpenMotionToolName((ev.tool || '').trim());
  if (!clean) return undefined;

  const isOpenDesignTool = clean.startsWith('opendesign_') || clean.startsWith('openmotion_') || clean.startsWith('motion_');
  if (!isOpenDesignTool) return undefined;

  const semantics = resolveStructuredToolEventMeta(clean, args ?? {});
  if (args && semantics.readOnly) return undefined;
  const domain = args ? semantics.domain : (ev.domain ?? semantics.domain);
  const operation = (args ? semantics.operation : (ev.operation ?? semantics.operation)) || '';
  const baseOp = operation.split(':')[0] || '';

  if (clean.startsWith('opendesign_')) {
    if (
      clean === 'opendesign_discover'
      || clean === 'opendesign_catalog'
      || clean === 'opendesign_project_read'
      || clean === 'opendesign_file_read'
      || clean === 'opendesign_asset_read'
      || clean === 'opendesign_verify'
      || clean === 'opendesign_job_read'
      || clean === 'opendesign_job_write'
      || clean === 'opendesign_present'
      || clean === 'opendesign_asset_write'
      || clean === 'opendesign_capability_run'
      || clean === 'opendesign_web_search'
      || clean === 'opendesign_image_search'
    ) {
      return undefined;
    }
    if (clean === 'opendesign_project_write') {
      if (NON_MUTATING_PROJECT_WRITE_ACTIONS.has(baseOp)) return undefined;
    } else if (clean === 'opendesign_file_write' || clean === 'opendesign_image_import') {
      if (clean === 'opendesign_image_import') {
        if (args && Array.isArray(args.exhausted_slots) && !Array.isArray(args.items)) {
          return undefined;
        }
        const items = args && Array.isArray(args.items) ? args.items : undefined;
        if (items && (
          items.length === 0
          || items.every(it => it && typeof it === 'object' && (it as Record<string, unknown>).project === '_outputs')
        )) {
          return undefined;
        }
        if (Array.isArray(ev.files) && ev.files.length === 0) return undefined;
        if (typeof ev.outputPreview === 'string' && ev.outputPreview.trim().startsWith('{')) {
          try {
            const parsed = JSON.parse(ev.outputPreview) as {
              succeeded_count?: unknown;
              results?: Array<{ status?: unknown; project?: unknown }>;
            };
            if (parsed.succeeded_count === 0) return undefined;
            if (Array.isArray(parsed.results)) {
              const hasProjectWrite = parsed.results.some(
                r => r && r.status === 'ok' && r.project !== '_outputs',
              );
              if (!hasProjectWrite) return undefined;
            }
          } catch {
            // truncated preview string — fall through to normal classification
          }
        }
      }
    } else if (clean === 'opendesign_studio_action') {
      if (NON_MUTATING_STUDIO_ACTIONS.has(baseOp)) return undefined;
      if (
        (baseOp === 'trailer' && operation === 'trailer:status')
        || (baseOp === 'tune' && operation === 'tune:get')
        || (baseOp === 'customize' && operation === 'customize:get')
        || (baseOp === 'comments' && operation === 'comments:list')
        || (baseOp === 'captions' && ['captions:get', 'captions:list', 'captions:caption_tracks', 'captions:caption_export'].includes(operation))
        || (baseOp === 'stage_produce' && ['stage_produce:quote', 'stage_produce:preview_quote', 'stage_produce:status'].includes(operation))
        || (baseOp === 'adapt_drama' && ['adapt_drama:get', 'adapt_drama:list', 'adapt_drama:status'].includes(operation))
        || (baseOp === 'interactive_story' && ['interactive_story:get', 'interactive_story:list'].includes(operation))
        || (baseOp === 'sculta_3d' && operation === 'sculta_3d:health')
      ) {
        return undefined;
      }
    } else if (clean === 'opendesign_publish') {
      if (baseOp === 'status' || baseOp === 'deploy_status' || baseOp === 'list') return undefined;
    } else {
      return undefined;
    }

    if (domain === 'game') return 'game';
    if (domain === 'motion') return 'video';
    if (domain === 'tv') return 'tv';
    if (domain === 'design') return designScenarioToSuperAgentIntent(args?.scenario) ?? 'website';
    return undefined;
  }

  // Legacy openmotion_* / motion_* tools
  const canonical = clean.replace(/^motion_/, 'openmotion_');
  const subOp = typeof args?.action === 'string'
    ? args.action
    : (operation.includes(':') ? operation.split(':')[1] : operation);
  if (canonical.startsWith('openmotion_game_')) {
    const op = canonical.slice(16);
    const readOnlyGame = op === 'get' || op === 'read_file' || op === 'validate' || op === 'simulate' || op === 'playtest'
      || op === 'community' || op === 'compliance_audit' || op === 'search_game_props'
      || (op === 'wechat' && subOp === 'status')
      || (op === 'trailer' && subOp === 'status')
      || (op === 'tune' && subOp === 'get')
      || (op === 'customize' && subOp === 'get');
    return readOnlyGame ? undefined : 'game';
  }
  if (canonical.startsWith('openmotion_design_')) {
    const op = canonical.slice(18);
    const readOnlyDesign = op === 'catalog' || op === 'verify'
      || (op === 'edit' && (subOp === 'read_file' || subOp === 'list_versions'))
      || (op === 'project' && (subOp === 'list' || subOp === 'get' || subOp === 'deploy_status' || subOp === 'open' || subOp === 'trash'))
      || (op === 'comments' && subOp === 'list');
    return readOnlyDesign ? undefined : (designScenarioToSuperAgentIntent(args?.scenario) ?? 'website');
  }
  if (
    canonical === 'openmotion_create_project'
    || canonical === 'openmotion_edit_project'
    || canonical === 'openmotion_export_request'
    || canonical === 'openmotion_restore_version'
    || canonical === 'openmotion_import_assets'
  ) {
    return 'video';
  }
  return undefined;
}

export function resolveArtifactChatIntent(
  currentIntent: SuperAgentIntent | undefined,
  artifact: Pick<SuperAgentArtifact, 'kind' | 'scenario' | 'title'>,
  options?: { allowDowngrade?: boolean },
): SuperAgentIntent | undefined {
  const artIntent = artifactToSuperAgentIntent(artifact);
  if (!artIntent) return undefined;
  if (PRIMARY_PROJECT_ARTIFACT_KINDS.has(artifact.kind)) {
    if (artifact.kind === 'design-project' && (currentIntent === 'research' || currentIntent === 'visualization')) {
      return undefined;
    }
    return artIntent;
  }
  if (
    !options?.allowDowngrade
    && currentIntent
    && (PRIMARY_PROJECT_INTENTS.has(currentIntent) || (currentIntent === 'video' && artifact.kind !== 'asset-video'))
  ) {
    return undefined;
  }
  return artIntent;
}

export function inferSuperAgentIntent(
  chat: Pick<SuperAgentChat, 'intent' | 'artifacts' | 'messages' | 'title'>
    & Partial<Pick<SuperAgentChat, 'projectKind' | 'workingDir' | 'runtimeId' | 'engine'>>,
): SuperAgentIntent {
  const normalizedChatIntent = normalizeSuperAgentIntent(chat.intent) ?? chat.intent;
  const artifacts = chat.artifacts ?? [];
  const primaryProjectArtifact = latestPrimaryProjectArtifact(artifacts);
  if (primaryProjectArtifact) {
    if (
      primaryProjectArtifact.kind === 'design-project'
      && (normalizedChatIntent === 'research' || normalizedChatIntent === 'visualization')
    ) {
      return normalizedChatIntent;
    }
    const fromPrimary = artifactToSuperAgentIntent(primaryProjectArtifact);
    if (fromPrimary) return fromPrimary;
  }

  if (
    normalizedChatIntent
    && (PRIMARY_PROJECT_INTENTS.has(normalizedChatIntent) || normalizedChatIntent === 'video')
    && isSuperAgentProjectIntentGrounded(chat, normalizedChatIntent)
  ) {
    return normalizedChatIntent;
  }

  if (artifacts.length > 0) {
    const primary = [...artifacts].reverse().find(a => a.kind !== 'web') ?? artifacts[artifacts.length - 1];
    const fromArtifact = primary ? artifactToSuperAgentIntent(primary) : undefined;
    if (fromArtifact) return fromArtifact;
  }

  if (normalizedChatIntent && normalizedChatIntent !== 'chat' && !PRIMARY_PROJECT_INTENTS.has(normalizedChatIntent) && normalizedChatIntent !== 'video') {
    return normalizedChatIntent;
  }

  // Cloud Pilot runs creative studio projects inside a Linux sandbox (using bash/read_file/edit_file),
  // so sandbox tool usage must not downgrade an unlabeled cloud conversation into local coding mode.
  const isCloudPilot = chat.runtimeId === 'service:pilot' || chat.engine === 'pilot';
  let sawCodingTool = false;
  const messages = chat.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.role !== 'tool' || !msg.toolEvent) continue;
    const ev = msg.toolEvent;
    if (ev.status === 'running' || ev.status === 'failed') continue;
    const mutatedIntent = resolveProjectMutationIntentFromTool(ev);
    if (mutatedIntent) return mutatedIntent;
    const rawTool = normalizeOpenMotionToolName(ev.tool);
    if (
      !isCloudPilot
      && !rawTool.startsWith('openmotion_')
      && !rawTool.startsWith('opendesign_')
      && !rawTool.startsWith('motion_')
      && ev.category
      && CODING_TOOL_CATEGORIES.has(ev.category)
    ) {
      sawCodingTool = true;
    }
  }
  if (sawCodingTool) return 'coding';

  const firstUser = messages.find(m => m.role === 'user');
  if (firstUser) {
    if (!firstUser.attachments?.length && isGreetingOrSmallTalkPrompt(firstUser.text)) {
      return 'chat';
    }
    const modeTag = firstUser.contextTags?.find(tag => tag.kind === 'mode');
    const explicitScenarioIntent = designScenarioToSuperAgentIntent(modeTag?.designScenario);
    if (explicitScenarioIntent) return explicitScenarioIntent;
    const explicitModeIntent = modeToSuperAgentIntent(firstUser.mode);
    if (explicitModeIntent) return explicitModeIntent;
    return 'chat';
  }
  return normalizedChatIntent ?? 'chat';
}

const GENERIC_TITLES = new Set([
  'new conversation',
  'new task',
  'artifact',
  'untitled',
  'hello',
  'hi',
  'hey',
  'test',
  '你好',
  '您好',
  '测试',
]);

const GENERIC_HEADINGS = new Set([
  'summary',
  'overview',
  'result',
  'results',
  'execution summary',
  'what was built',
  'final file contents',
  'references',
  'notes',
  'next steps',
  '总结',
  '概述',
  '结果',
  '参考',
]);

export function isGenericSuperAgentTitle(title?: string): boolean {
  const trimmed = (title ?? '').trim();
  return !trimmed || GENERIC_TITLES.has(trimmed.toLowerCase());
}

function stripPromptNoise(raw: string): string {
  let cleaned = raw
    .replace(/^\[(?:Mode|Coding):[^\]]*\]\s*/i, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[`*_#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const gameBriefMatch = cleaned.match(/^Use the openmotion-game Skill[\s\S]*?\bBrief:\s*([^\n]+?)(?:\s+(?:Ask at most|Propose a visual|Set building|Read openmotion|$))/i);
  if (gameBriefMatch?.[1]?.trim()) {
    return gameBriefMatch[1].trim();
  }

  cleaned = cleaned
    .replace(/^(?:(?:can you |could you )?please(?: help(?: me)?)?|help me|use\s+(?:openmotion|opendesign)_[a-z0-9_]+(?:\s+and\s+(?:openmotion|opendesign)_[a-z0-9_]+)*\s+to|call\s+(?:openmotion|opendesign)_[a-z0-9_]+(?:\s+with\s+[^\s,]+)?\s+(?:and|to)?)\s+/i, '')
    .replace(/^(?:请帮我|麻烦帮我|麻烦你|能否帮我|请你|帮我|我想)\s*/, '')
    .trim();

  return cleaned;
}

function clipTitle(raw: string, maxLen = 48): string {
  const oneSentence = raw.split(/[。！？\n]|(?:\.\s)/)[0]?.trim() ?? raw.trim();
  const text = (oneSentence || raw).replace(/\s+/g, ' ').trim();
  if (text.length <= maxLen) return text;
  const sliced = text.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLen * 0.55)) {
    return sliced.slice(0, lastSpace).trim();
  }
  return sliced.trim();
}

export function generateSuperAgentTitle(input: {
  prompt?: string;
  intent?: SuperAgentIntent;
  artifactTitle?: string;
  assistantText?: string;
  currentTitle?: string;
}): string {
  const current = (input.currentTitle ?? '').trim();
  const currentLower = current.toLowerCase();
  const currentIsGeneric = !current || GENERIC_TITLES.has(currentLower);
  const currentIsNoisy = /^\[(?:Mode|Coding):/i.test(current) || current.length > 48 || /\b(?:openmotion|opendesign)_[a-z_]+/i.test(current);

  const promptClean = input.prompt ? stripPromptNoise(input.prompt) : '';
  const promptWasLongOrComplex = Boolean(input.prompt && (promptClean.length > 42 || input.prompt.length > 60 || /\b(?:openmotion|opendesign)_[a-z_]+/i.test(input.prompt)));

  const artifact = (input.artifactTitle ?? '').trim();
  if (artifact && !GENERIC_TITLES.has(artifact.toLowerCase()) && artifact.toLowerCase() !== 'new project') {
    if (currentIsGeneric || currentIsNoisy || promptWasLongOrComplex || !input.prompt) {
      return normalizeSuperAgentTitle(clipTitle(artifact));
    }
  }

  if (promptClean && !GENERIC_TITLES.has(promptClean.toLowerCase())) {
    if (!current || currentIsGeneric || currentIsNoisy) {
      return normalizeSuperAgentTitle(clipTitle(promptClean));
    }
    return normalizeSuperAgentTitle(current);
  }

  if (input.assistantText) {
    const headingMatch = input.assistantText.match(/^#{1,3}\s+(.+)$/m);
    const heading = headingMatch?.[1]?.replace(/[`*_]/g, '').trim();
    if (heading && !GENERIC_HEADINGS.has(heading.toLowerCase()) && !GENERIC_TITLES.has(heading.toLowerCase())) {
      return normalizeSuperAgentTitle(clipTitle(heading));
    }
  }

  if (promptClean) {
    return normalizeSuperAgentTitle(clipTitle(promptClean));
  }
  if (current) {
    return normalizeSuperAgentTitle(current);
  }
  return 'New conversation';
}

function tryParseApprovalJson(detail: string): Record<string, unknown> | null {
  const trimmed = detail.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Plain text detail
  }
  return null;
}

function clipApprovalText(value: string, maxLen: number): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function basenameOfPath(rawPath: string): string {
  const clean = rawPath.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function extractCommandString(parsed: Record<string, unknown> | null, fallbackDetail: string): string {
  const readCmd = (value: unknown): string => {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (Array.isArray(value)) {
      const parts = value.filter((item): item is string => typeof item === 'string' && item.length > 0);
      if (parts.length) return parts.join(' ');
    }
    return '';
  };
  if (parsed) {
    const rawInput = parsed.rawInput && typeof parsed.rawInput === 'object'
      ? (parsed.rawInput as Record<string, unknown>)
      : null;
    const input = parsed.input && typeof parsed.input === 'object'
      ? (parsed.input as Record<string, unknown>)
      : null;
    const candidates = [
      parsed.command,
      parsed.argv,
      parsed.cmd,
      parsed.parsedCmd,
      rawInput?.command,
      rawInput?.argv,
      rawInput?.cmd,
      input?.command,
      input?.cmd,
    ];
    for (const candidate of candidates) {
      const text = readCmd(candidate);
      if (text) return text;
    }
  }
  return fallbackDetail.trim();
}

function detectScriptOutputTarget(scriptText: string): string | undefined {
  const patterns: RegExp[] = [
    /Path\(\s*["']([^"'\n]{1,180}\.[a-z0-9]{1,8})["']\s*\)/i,
    /wave\.open\(\s*(?:str\(\s*)?["']([^"'\n]{1,180}\.[a-z0-9]{1,8})["']/i,
    /open\(\s*["']([^"'\n]{1,180}\.[a-z0-9]{1,8})["']\s*,\s*["'][wa]/i,
    /writeFile(?:Sync)?\(\s*["'`]([^"'`\n]{1,180}\.[a-z0-9]{1,8})["'`]/i,
    /(?:^|\s)-o\s+["']?([^\s"']{1,180}\.[a-z0-9]{1,8})["']?/i,
    /(?:^|\s)>\s*["']?([^\s"';&|]{1,180}\.[a-z0-9]{1,8})["']?/i,
  ];
  for (const re of patterns) {
    const match = scriptText.match(re);
    if (match?.[1]) {
      const base = basenameOfPath(match[1]);
      if (base && !base.startsWith('-')) return base;
    }
  }
  return undefined;
}

function detectScriptRuntime(cmdText: string): string | null {
  const firstLine = cmdText.split('\n')[0]?.trim() ?? '';
  const isMultilineOrInline = cmdText.includes('\n') || /\s-(?:c|e)\s/.test(firstLine) || firstLine.includes('<<');
  if (!isMultilineOrInline) return null;
  if (/(?:^|\s|\/)python3?(?:\s|$)/.test(firstLine)) return 'Python';
  if (/(?:^|\s|\/)node(?:\s|$)/.test(firstLine)) return 'Node.js';
  if (/(?:^|\s|\/)(?:bash|zsh|sh)(?:\s|$)/.test(firstLine)) return 'Shell';
  if (cmdText.includes('\n')) return 'Shell';
  return null;
}

function extractApprovalFilePaths(parsed: Record<string, unknown> | null): string[] {
  if (!parsed) return [];
  const out: string[] = [];
  const pushPath = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) {
      const normalized = value.trim();
      if (!out.includes(normalized)) out.push(normalized);
    }
  };
  const inspectContainer = (obj: Record<string, unknown>) => {
    pushPath(obj.path);
    pushPath(obj.filePath);
    pushPath(obj.file_path);
    if (Array.isArray(obj.files)) {
      for (const item of obj.files) {
        if (typeof item === 'string') pushPath(item);
        else if (item && typeof item === 'object') {
          pushPath((item as Record<string, unknown>).path ?? (item as Record<string, unknown>).file_path);
        }
      }
    }
    if (Array.isArray(obj.locations)) {
      for (const item of obj.locations) {
        if (item && typeof item === 'object') pushPath((item as Record<string, unknown>).path);
      }
    }
    if (Array.isArray(obj.changes)) {
      for (const item of obj.changes) {
        if (typeof item === 'string') pushPath(item);
        else if (item && typeof item === 'object') {
          pushPath((item as Record<string, unknown>).path ?? (item as Record<string, unknown>).filePath);
        }
      }
    } else if (obj.changes && typeof obj.changes === 'object') {
      for (const key of Object.keys(obj.changes as Record<string, unknown>)) {
        pushPath(key);
      }
    }
  };
  inspectContainer(parsed);
  if (parsed.rawInput && typeof parsed.rawInput === 'object') {
    inspectContainer(parsed.rawInput as Record<string, unknown>);
  }
  if (parsed.input && typeof parsed.input === 'object') {
    inspectContainer(parsed.input as Record<string, unknown>);
  }
  return out;
}

/**
 * Produces a concise, plain-language summary and cleaned technical detail for
 * any Super Agent approval request (both structured approvals and raw RPC JSON).
 */
export function describeSuperAgentApproval(
  approval: Pick<
    SuperAgentApproval,
    'kind' | 'title' | 'detail' | 'summary' | 'target' | 'estimatedCredits' | 'estimatedUsd' | 'expiresAt' | 'batchCount' | 'batchItems'
  >,
): SuperAgentApprovalDisplay {
  const rawDetail = typeof approval.detail === 'string' ? approval.detail.trim() : '';
  const parsed = tryParseApprovalJson(rawDetail);
  const rawInput = parsed?.rawInput && typeof parsed.rawInput === 'object'
    ? (parsed.rawInput as Record<string, unknown>)
    : null;
  const descriptionRaw = [parsed?.description, parsed?.reason, rawInput?.description]
    .find((val): val is string => typeof val === 'string' && val.trim().length > 0 && val.trim().length <= 160);
  const description = descriptionRaw ? clipApprovalText(descriptionRaw, 140) : undefined;

  if (approval.kind === 'generation') {
    const modality = typeof parsed?.modality === 'string' ? parsed.modality.trim().toLowerCase() : '';
    const model = typeof parsed?.model === 'string' && parsed.model.trim()
      ? parsed.model.trim()
      : approval.target;
    const prompt = typeof parsed?.prompt === 'string' && parsed.prompt.trim()
      ? clipApprovalText(parsed.prompt, 140)
      : undefined;
    const headingKey = modality === 'image'
      ? 'Generate image'
      : modality === 'video'
        ? 'Generate video'
        : modality === 'audio'
          ? 'Generate audio'
          : approval.title === 'Generate image'
            || approval.title === 'Generate video'
            || approval.title === 'Generate audio'
            ? approval.title
            : 'Generate media';
    const resolvedUsd =
      typeof approval.estimatedUsd === 'number' && Number.isFinite(approval.estimatedUsd) && approval.estimatedUsd >= 0
        ? approval.estimatedUsd
        : approval.estimatedCredits !== undefined
          ? superAgentCreditsToUsd(approval.estimatedCredits)
          : undefined;
    const batchFallbackDetail =
      !rawDetail && approval.batchItems && approval.batchItems.length > 0
        ? [
            ...(approval.expiresAt ? [`Expires at: ${approval.expiresAt}`] : []),
            ...approval.batchItems.map((item, idx) => {
              const itemUsd =
                typeof item.usd === 'number' && Number.isFinite(item.usd) && item.usd >= 0
                  ? item.usd
                  : superAgentCreditsToUsd(item.credits);
              return `${idx + 1}. ${item.model} (${formatSuperAgentUsd(itemUsd)})${item.label ? ` — ${item.label}` : ''}`;
            }),
          ].join('\n')
        : rawDetail;
    return {
      headingKey,
      summaryKey: resolvedUsd === undefined
        ? 'Generate a media asset using your configured model.'
        : 'Estimated cost: {amount}',
      ...(resolvedUsd === undefined
        ? (prompt ? { summaryText: prompt } : approval.summary ? { summaryText: approval.summary } : {})
        : { summaryVars: { amount: formatSuperAgentUsd(resolvedUsd) } }),
      ...(model ? { target: model } : modality ? { target: modality } : {}),
      technicalDetail: batchFallbackDetail,
    };
  }

  if (approval.kind === 'command') {
    const cmdText = extractCommandString(parsed, rawDetail);
    const technicalDetail = cmdText || rawDetail;
    const runtime = detectScriptRuntime(cmdText);
    if (runtime) {
      const outputTarget = detectScriptOutputTarget(cmdText) ?? approval.target;
      if (outputTarget) {
        const lower = outputTarget.toLowerCase();
        const headingKey = /\.(wav|mp3|ogg|m4a|flac|aac)$/.test(lower)
          ? 'Create audio file'
          : /\.(png|jpe?g|webp|svg|gif)$/.test(lower)
            ? 'Create image file'
            : /\.(mp4|mov|webm)$/.test(lower)
              ? 'Create video file'
              : 'Run script';
        return {
          headingKey,
          summaryKey: 'Run a {runtime} script to create "{target}".',
          summaryVars: { runtime, target: outputTarget },
          target: outputTarget,
          technicalDetail,
        };
      }
      return {
        headingKey: 'Run script',
        summaryKey: 'Run a {runtime} script in the workspace.',
        summaryVars: { runtime },
        ...(description ? { summaryText: description } : {}),
        target: approval.target ?? runtime,
        technicalDetail,
      };
    }

    const singleLine = cmdText.replace(/\s+/g, ' ').trim();
    const shortCmd = singleLine ? clipApprovalText(singleLine, 84) : '';
    const firstToken = singleLine ? basenameOfPath(singleLine.split(' ')[0] || '') : undefined;
    return {
      headingKey: 'Run command',
      summaryKey: shortCmd ? 'Run command: {command}' : 'Run a command in the workspace.',
      ...(shortCmd ? { summaryVars: { command: shortCmd } } : {}),
      ...(description ? { summaryText: description } : {}),
      ...(approval.target || firstToken ? { target: approval.target || firstToken } : {}),
      technicalDetail,
    };
  }

  if (approval.kind === 'file') {
    const paths = extractApprovalFilePaths(parsed);
    const firstPath = paths[0];
    const firstBase = firstPath ? basenameOfPath(firstPath) : approval.target;
    const diffText = typeof parsed?.diff === 'string' && parsed.diff.trim()
      ? parsed.diff.trim()
      : typeof parsed?.patch === 'string' && parsed.patch.trim()
        ? parsed.patch.trim()
        : rawDetail;
    if (paths.length === 1 && firstBase) {
      return {
        headingKey: 'Edit file',
        summaryKey: 'Apply changes to "{target}".',
        summaryVars: { target: firstBase },
        target: firstBase,
        technicalDetail: diffText,
      };
    }
    if (paths.length > 1 && firstBase) {
      return {
        headingKey: 'Edit files',
        summaryKey: 'Apply changes to {count} files, including "{target}".',
        summaryVars: { count: paths.length, target: firstBase },
        target: firstBase,
        technicalDetail: diffText,
      };
    }
    return {
      headingKey: 'Edit files',
      summaryKey: 'Apply proposed file edits in the workspace.',
      ...(description ? { summaryText: description } : approval.summary ? { summaryText: approval.summary } : {}),
      ...(firstBase ? { target: firstBase } : {}),
      technicalDetail: diffText,
    };
  }

  // Generic tool approval
  const paths = extractApprovalFilePaths(parsed);
  const toolTarget = approval.target ?? (paths[0] ? basenameOfPath(paths[0]) : undefined);
  const titleClean = approval.title?.trim();
  return {
    headingKey: 'Confirm action',
    ...(titleClean && titleClean !== 'Permission requested' ? { headingFallback: titleClean } : {}),
    summaryKey: 'Allow this step to continue.',
    ...(description ? { summaryText: description } : approval.summary ? { summaryText: approval.summary } : {}),
    ...(toolTarget ? { target: toolTarget } : {}),
    technicalDetail: rawDetail,
  };
}

/**
 * Returns true only when `summary` parses as a JSON object or array.
 * Bracketed non-JSON status/error prefixes (such as `[media_error:quota] Out of credit`)
 * return false so callers preserve actionable failure text.
 */
export function isRawJsonToolSummary(summary: string): boolean {
  const trimmed = summary.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed !== null && typeof parsed === 'object';
  } catch {
    return false;
  }
}
