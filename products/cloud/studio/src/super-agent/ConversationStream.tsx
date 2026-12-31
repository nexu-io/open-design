import { SkillDetail } from './SkillDetail';
import { InlineMentionChip } from './MentionNode';
import { skillHint } from './skillHint';
import { skillDisplay, isSkillResource } from './skillDisplay';
import { HomePromptOptions, useHomeSkills } from './HomePromptOptions';
import type { AgentSelection, ComposerDraft, ComposerSendMeta, DraftStudio } from './composerDraftTypes';
import { resolveStudioEntryMode, useStudioEntryTracking } from './studioEntryTracking';
export type { AgentSelection, DraftStudio } from './composerDraftTypes';
import type { SuperAgentMotionHandoffOptions } from '../../../shared/capability-hub';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useReportKeepAliveState } from '../hooks/useReportKeepAliveState';
import { CreationTypeMenu, type CreationType } from './CreationTypeMenu';
import { SuspenseMountSignal } from './SuspenseMountSignal';
import { applyFullDraftSeed, applyPreservedDraftSeed, buildSocialTemplateHiddenDirective, findSocialTemplateAttachment, getSocialUploadChipLabel, pickerAuthSuccessHandler, removeSocialTemplatesFromRef, SocialTemplateUploadChip, stageGuestFilesForSignIn, usePendingGuestUploads } from './socialTemplateComposer';
import { SessionActions } from '../contexts/SessionActions';
import { buildResendTurnOptions, resolveFallbackCloudModel, type TurnRecoveryMode } from './pilotFallbackModel';
import { ComposerAttachmentChip } from './ComposerAttachmentChip';
import { HomeSkillButton } from './HomeSkillButton';
import { resolveCreationModeEntry, keepLatestDesignTemplate, gameStarterOptions, canPreScaffoldForEngine } from './composerCreation';
export { resolveCreationModeEntry, canPreScaffoldForEngine } from './composerCreation';
import { buildMarketingKitExpandPrompt, DIRECT_KEEP_ATTACHMENTS_OPTS } from './marketingKitExpand';
import { mergeSeededOptionTags } from './mergeSeededOptionTags';
import { ComposerHandoff, useComposerHandoff } from './ComposerHandoff';
import { gameOptionsDifferFrom } from './gameRemixOptions';
import { createPortal } from 'react-dom';
import { hasUnsentDraft, type HomeStarter } from './composerDraftTypes';
import type { AssetDraft } from '../motion/AssetComposer';
import { readPersistedStudioDrafts } from '../motion/authRecoveryStore';
import { isUnsent as isUnsentAssetDraft } from '../motion/studioDraftContent';
import { useGameDraftGuard, useGameDraftReady, useGameSessionRetry, useUnsentContent } from '../gameHostBoundary/availability';
import { gameFetch } from '../gameHostBoundary/api';
import { getGameRoot } from '../gameHostBoundary/chrome';
import { captureStorageScope } from '../gameHostBoundary/storage';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { RiAddLine, RiArrowDownSLine, RiArrowLeftLine, RiArrowRightLine, RiArrowRightUpLine, RiArrowUpLine, RiCheckboxBlankFill, RiClapperboardLine, RiCloseLine, RiDeleteBinLine, RiEditLine, RiErrorWarningLine, RiEyeLine, RiFileCopyLine, RiFolderLine, RiGitForkLine, RiLayoutColumnLine, RiLayoutLine, RiLoader4Line, RiLockLine, RiMovieLine, RiPlugLine, RiRefreshLine, RiRobotLine, RiShieldCheckLine, RiSideBarLine, RiSparklingLine, RiUpload2Line } from 'open-design-ui/icons';
import { startTransition, Suspense, useCallback, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { PILOT_AGENT_ID, PILOT_RUNTIME_ID, type AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import { designRoutes, findDesignScenario } from '../../../shared/design-project';
import { isTvStudioArtifact } from '../../../shared/tv-studio-host';
import { designClient } from '../design/designClient';
import { isReadyBuiltInTemplate, type GameCard } from '../../../shared/game-contract';
import type { GatewayStatus, Model } from '../../../shared/gateway';
import type { LocalAgent } from '../../../shared/local-agents';
import {
  findChoiceCardOriginTurn,
  modeToSuperAgentIntent,
  summarizeChoiceCardSelections,
  superAgentChatPresentation, superAgentIntentMeta,
  type SuperAgentActionCard,
  type SuperAgentArtifact,
  type SuperAgentChat, type SuperAgentChatSummary,
  type SuperAgentChoiceCardResponse,
  type SuperAgentContextTag,
  type SuperAgentDesignModuleId,
  type SuperAgentEngine,
  type SuperAgentFileOperation,
  type SuperAgentFollowUpMode,
  type SuperAgentInteractionTrack,
  type SuperAgentPermissionMode,
  type SuperAgentPromptSegment,
  type SuperAgentQueuedMessage,
  type SuperAgentResourceAttachment, type SuperAgentResourceCounts,
} from '../../../shared/super-agent';
import { OpenDesignLoadingMark } from '../components/ui/OpenDesignLoadingMark';
import { Popover } from '../components/ui/Popover';
import { Select } from '../components/ui/Select';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
const LazyGameRemixChatNote = preloadableLazyWithChunkReload(() =>
  import('./GameRemixChatNote').then(module => ({ default: module.GameRemixChatNote })),
);
import type { SuperAgentChoiceCardDraft } from './ChoiceCard';
import type { TvStageQuoteFocusPayload } from './TvStageQuoteCard';
import { readV2ShareReferral, trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import { useOptionalWorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { useV2RouteContext } from '../router/V2RouteContext';
import { normalizeStudio, sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import { getRemixState } from '../motion/game/gameSkins';
import { HomeInspirationIcon, HomeSendButton } from '../composer/HomePromptInput';
import { ComposerSurface } from './ComposerSurface';
import { DockableModeComposer, type DockableComposerHandle } from '../composer/DockableModeComposer';
import {
  collectDroppedFiles, initialUploadReport, MAX_TURN_ATTACHMENTS, selectUploads, updateUploadReport, uploadBatch,
  type UploadBatchItem, type UploadRequest,
} from './composerUploads';
import { reportAuthFailure } from '../gameHostBoundary/account';
import { uploadSuperAgentFile } from './superAgentClient';
import {
  anchorsToAttachmentButton,
  mapResourceTabToMentionCategory,
  type ComposerCommandId,
  type ComposerMentionMenuHandle,
  type ComposerMentionMenuSource,
  type MentionMenuCategory,
} from './mentionCategories';
import { DeferredPromptEditor } from './DeferredPromptEditor';
import {
  type ComposerMentionTrigger,
  type ConversationPromptEditorHandle,
  type ComposerSnapshot,
} from './ConversationPromptEditor';
import {
  getDesignScenarioInspirations,
  getHomePlaceholderPrompts,
  getMotionPlaceholderPrompts,
  getMotionProductPromotion,
  getMotionSceneTabs,
  getStudioPromptStarters,
  getStudioRandomInspirations,
  pickNextRandomInspiration,
  resolvePromptStarterStudio,
  type StudioPromptStarter,
} from './studioPromptStarters';
import { isInstantStarterChat, type InstantStarterHandoff, type InstantStarterMatch, type InstantStarterRunOrigin } from './instantStarterPool';
import { buildInstantSignInDraftSnapshot, resolveEligibleInstantStarterMatch, resolveInstantSignInContext, restoreSavedGuestDraft, prepareComposerSignIn, trackRandomInspirationPick, trackStarterPromptTabAccept, tryRunInstantStarterSubmit, trySubmitInstantStarterChoiceCard, useStarterPromptViewTracking, type InstantHandoffExtras } from './instantStarterComposer';
import guideHandUrl from '../motion/game/art/guide-hand.webp';
import { composeBrief, genreLabels, genrePlaceholders, settingLabels, styleLabels } from '../motion/game/gameCardMeta';
import { gameRemixIntent } from '../motion/game/gameRemixIntent';
import {
  buildGameBriefUserPrompt,
  buildGameContextTags,
  buildGameHiddenInstructions,
  buildGameUserPrompt,
  isBuiltInTemplateCopyInstruction,
  planRemixCopySend,
  localizedGameTitle,
  matchesDefaultGameDescription,
  toGameArtifact,
  toGameResourceAttachment,
} from '../motion/game/gameSuperAgent';
import { prepareRemixTemplate } from '../motion/game/prepareRemixTemplate';
import { reportGameCreate, type LeaderboardOrigin } from '../motion/game/gameTracking';
import { openGameShareFromRemix } from './GameShareGuide';
import { gatewayRequest } from '../motion/gatewayClient';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { inspectBridgeAgent, notifyRuntimesChanged } from '../motion/useAgentRuntimes';
import { notifyAgentsChanged } from '../motion/useLocalAgents';
import { findSuperAgentMode } from './creationModes';
import { WorkspaceBack } from '../motion/WorkspaceBack';
import { resolvePickerStudioId } from './chatStudioId';
import { AgentModelPicker } from './AgentModelPicker';
import type { MotionSource } from './motionComposerTracking';
import { isMotionMedia, useMotionPreviewTracking, useMotionSelection } from './useMotionPreviewTracking';
import { PromptStarterCard } from './PromptStarterCard';
import { designModuleExamplePrompt } from './DesignModuleDeck';
import { hostAppLabel } from '../../../shared/host-default-agent';
import { compactDirLabel, isInternalManagedStorageDir } from './changedFilePaths';
import type { AccountHandoffResume } from './useAccountHandoff';
import type { SuperAgentTurnFeedbackSubmit } from './ExecutionTimeline';
import { warmModule } from '../utils/chunkLoadRecovery';
import { lazyWithChunkReload, preloadableLazyWithChunkReload } from '../utils/chunkReload';
import { loadApprovalCardComponent, loadExecutionTimelineComponent } from './executionTimelinePreload';
import { buildOptimisticDisplayChat, type SuperAgentPendingSubmission } from './optimisticHandoff';

const AgentLaunchDialog = lazyWithChunkReload(() =>
  import('../motion/AgentSettings').then(module => ({ default: module.AgentLaunchDialog })),
);
const ModeResourceShowcase = preloadableLazyWithChunkReload(() =>
  import('./ModeResourceShowcase').then(module => ({ default: module.ModeResourceShowcase })),
);
const LazyModeComposerControls = preloadableLazyWithChunkReload(() =>
  import('./ModeComposerControls').then(module => ({ default: module.ModeComposerControls })),
);
const LazyModeComposerTopBar = preloadableLazyWithChunkReload(() =>
  import('./ModeComposerControls').then(module => ({ default: module.ModeComposerTopBar })),
);
const LazyComposerMentionMenu = preloadableLazyWithChunkReload(() =>
  import('./ComposerMentionMenu').then(module => ({ default: module.ComposerMentionMenu })),
);
const LazyMotionMediaPicker = preloadableLazyWithChunkReload(() =>
  import('./MotionMediaPicker').then(module => ({ default: module.MotionMediaPicker })),
);
const LazyExternalMcpHandoffPanel = preloadableLazyWithChunkReload(() =>
  import('./ExternalMcpHandoffPanel').then(module => ({ default: module.ExternalMcpHandoffPanel })),
);
const LazyExternalHandoffReadyPanel = preloadableLazyWithChunkReload(() =>
  import('./ExternalMcpHandoffPanel').then(module => ({ default: module.ExternalHandoffReadyPanel })),
);
const LazyHostAppHandoff = preloadableLazyWithChunkReload(() =>
  import('./HostAppHandoff').then(module => ({ default: module.HostAppHandoff })),
);

function MentionMenuMountSignal({ onMountChange }: { onMountChange: (mounted: boolean) => void }) {
  useEffect(() => {
    onMountChange(true);
    return () => onMountChange(false);
  }, [onMountChange]);
  return null;
}

export function preloadModeResourceShowcase(): Promise<unknown> {
  return Promise.all([
    ModeResourceShowcase.preload(),
    LazyModeComposerControls.preload(),
    LazyModeComposerTopBar.preload(),
    LazyComposerMentionMenu.preload(),
    LazyMotionMediaPicker.preload(),
  ]);
}
const LazyExecutionTimeline = preloadableLazyWithChunkReload(loadExecutionTimelineComponent);
const LazyApprovalCard = preloadableLazyWithChunkReload(loadApprovalCardComponent);

import {
  ResourceThumbImage,
  resourceIcon,
  resourceImagePreviewUrl,
  resourceKey,
  type ResourceCategoryTab,
} from './ResourcePickerDialog';
import {
  type PickPromptMeta,
  type SuperAgentCreationModeId,
} from './ModeResourceShowcase';
import {
  applyModeOptionPatch,
  canChoosePlayableAd,
  buildModeContextTags,
  buildModeHiddenDirective,
  DEFAULT_MODE_COMPOSER_OPTIONS,
  designReferenceUrl,
  designScenarioOptionsPatch,
  formatModePromptPrefix,
  getModeComposerPlaceholder,
  effectiveGameOrientation,
  isPlayableAd,
  withoutImplicitPlayableAd,
  researchDesignScenario,
  visualizationDesignScenario,
  type MediaPromptExtra,
  type ModeComposerOptions,
} from './modeComposerHelpers';
import { ConversationTitle, ConversationTitleIcon } from '../composer/ConversationTitle';
import { mediaAgentInstructions, useMediaThreads } from '../composer/mediaThreads';
import { CreationHome } from './CreationHome';
import { getCachedCloudDisklessMode, useCloudDisklessMode, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { getPrivateSwrIdentity } from '../motion/swrCache';
import { startAccountLogin } from '../motion/accountLogin';
import { currentReturnToPath } from '../motion/authRecoveryStore';
import {
  buildGuestSendDraftSnapshot,
  clearMatchingGuestSendDraft,
  consumeGuestSendDraft,
  guestComposerSnapshot,
  saveGuestSendDraft,
  useGuestSendDraftLifecycle,
  type GuestSendDraft,
  type GuestSendDraftBuildInput,
} from './useGuestSendDraft';
import { openEntitlementModal } from '../motion/entitlementModalBus';
import { newTrackingId } from '../motion/reporting';
import { deletedChatIds } from './deletedChats';
import { clearRecoveredWorkspaceDraft, extractPrivateScopeUserId, registerWorkspaceSwitchDirtyCheck } from '../../../shared/workspace-switch-guard';
import { handleDraftOwnerTransition, resolveDraftAccountUserId, useRecoveredWorkspaceDraft } from './useRecoveredWorkspaceDraft';
import { hasManualComposerDraft, hasUntouchedExample, manualDraft, type ComposerExample } from './composerExample';
import {
  formatPlaceholderTitle,
  isTvDeliverableArtifact,
  resolveChatFollowUpPlaceholder,
  selectPrimaryDeliverableArtifact,
  useRotatingFollowUpPlaceholder,
} from './followUpPlaceholders';
import { appendFreeAssetPromptToSnapshot, removeFreeAssetPromptFromSnapshot } from './freeAssetPrompt';
export { selectPrimaryDeliverableArtifact };

const COMPOSER_MODES = (['research', 'visualization', 'coding', 'motion', 'audio', 'media'] satisfies SuperAgentCreationModeId[])
  .map(findSuperAgentMode)
  .filter(mode => mode !== null);

const ZH_NO_CREATE_VERB = '(?:创建|新建|生成|建立|建|修改|改动|编辑)';
const ZH_NO_CREATE_QUALIFIER = '(?:任何|一个|个|空白|空|新的|新)';
const EN_NO_CREATE_VERB = '(?:create|creating|scaffold|scaffolding|make|making|build|building|modify|modifying|edit|editing)';
const EXPLICIT_NO_CREATE_ADVISORY_RE = new RegExp(
  [
    `(?:不要|别|勿|无需|不用|暂不|先不|先别|请勿)\\s*${ZH_NO_CREATE_VERB}(?:\\s*(?:或|或者|和|与|、|以及|并)\\s*${ZH_NO_CREATE_VERB})*\\s*(?:${ZH_NO_CREATE_QUALIFIER}\\s*)*(?:游戏|项目|工程|草稿|文件|模板|代码)`,
    '(?:只|仅|只要|只需|仅仅)\\s*(?:给|提供|要|做|回答|聊聊?)\\s*(?:建议|方案|思路|咨询|问答|分析|对比|选项)',
    `(?:do\\s+not|don['’]t|never|without)\\s+${EN_NO_CREATE_VERB}(?:\\s*(?:or|and|\\/)\\s*${EN_NO_CREATE_VERB})*\\s+(?:(?:a|an|any|the|new|empty|blank)\\s+)*(?:game|project|draft|repo|files?|code)\\b`,
    '\\badvice\\s+only\\b',
    '\\b(?:only|just)\\s+(?:give|provide|share)\\s+(?:advice|suggestions?|recommendations?|options?)\\b',
  ].join('|'),
  'i',
);

/**
 * True when the user's prompt explicitly asks for advice/Q&A only or explicitly instructs the
 * Agent not to create or modify a project. In that case Studio must never pre-scaffold a draft
 * or template copy before Turn 1.
 */
export function isExplicitNoCreateAdvisoryPrompt(text: string | null | undefined): boolean {
  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!trimmed) return false;
  return EXPLICIT_NO_CREATE_ADVISORY_RE.test(trimmed);
}

type SkillPreviewDraft = ComposerSnapshot & {
  attachments: SuperAgentResourceAttachment[];
  uploads?: UploadBatchItem[];
};
type PreviewDrafts = Map<string, Map<string, SkillPreviewDraft>>;

function textPreview(text: string): SkillPreviewDraft {
  return { text, segments: [], mentions: [], attachments: [] };
}

function firstPreview(drafts: PreviewDrafts) {
  for (const previews of drafts.values()) {
    if (previews.size) return previews.values().next().value;
  }
}

export function ConversationStream({
  catalogComposerRef,
  active = true,
  chat,
  externalPendingSubmission = null,
  routedChatId,
  composerScopeKey,
  draftStudio = null,
  draftOwner,
  draftAccountUserId,
  homeVisit = 0,
  conversations = [],
  activeArtifacts = [],
  requestedMode = null,
  requestedModeExplicit = false,
  requestedDesignModule = null,
  browseGameTemplates = false,
  browseGameNews = false,
  isGameStudioRoute = false,
  playingGameId = null,
  externalMirrorGame = null,
  takingOverExternalGame = false,
  onTakeOverExternalGame,
  onOpenExternalMirrorPreview,
  loading,
  loadFailed,
  loadFailureStatus = null,
  onBackHome,
  sending,
  stopping = false,
  modelSwitching = false,
  sidebarOpen, viewerOpen, activeViewerArtifactId = null, failedExportIds,
  readOnlyDesignProject = null,
  attachments: workspaceAttachments,
  draftSeed = null,
  gameTemplateSeed = null,
  agents,
  agentsLoaded = true,
  runtimes,
  runtimesLoading = false,
  onRefreshRuntimes,
  localDirectAvailable = true,
  launchHostAgent = null,
  onHostPromptCopied,
  selection,
  permissionMode,
  followUpBehavior = 'queue',
  onBack,
  onChangeRequestedMode,
  onPlayGame,
  onDeployGame,
  onRemixGame,
  onSendGamePrompt,
  latestRemixedGame = null,
  onSurpriseMe,
  onGameLibraryCount,
  onPreloadGameFeed,
  onRetryLoad,
  onOpenSidebar,
  onToggleViewer,
  onRenameChat,
  onChangeSelection,
  onSend,
  onRunInstantStarter,
  onResolveInstantHandoff,
  onHandoffInstantStarter,
  onUpdateQueued,
  onDeleteQueued,
  onSendQueuedNow,
  onStop,
  onApprove,
  onResourcesUploaded,
  onAttachmentsChange: setWorkspaceAttachments,
  onOpenArtifactId,
  onOpenMediaArtifact,
  onFocusTvCanvasNodes,
  onOpenChangedFile,
  onPreviewAttachment,
  onOpenFilePath,
  onOpenWebUrl,
  onCopyText,
  onNotify,
  onRateTurn,
  onRunCommand,
  onOpenAccountSettings,
  onTriggerActionCard,
  onResumeAfterAccount,
  onOpenActionCardSettings,
  onOpenInDesignStudio,
  onOpenInMotionStudio,
  onOpenMotionEditor,
  motionEditorDisabled = false,
  onOpenInAssets,
  onOpenInBrandKit,
  onOpenAgentSettings,
  onOpenRuntimeSettings,
  onOpenModelSettings,
  onOpenGameStudio,
  onOpenModelHub,
  homeTemplates, onError, onHasDraftChange,
}: {
  onHasDraftChange?: (hasDraft: boolean) => void; active?: boolean;
  catalogComposerRef?: Ref<(conversationId: string, prompt: string) => void>;
  chat: SuperAgentChat | null;
  externalPendingSubmission?: SuperAgentPendingSubmission | null;
  /** Route-selected chat ID; changes before `chat` finishes loading when switching conversations. */
  routedChatId?: string | null;
  /** Monotonic task scope key from the workspace; stays unchanged when a blank draft materializes in-place. */
  composerScopeKey?: number;
  draftStudio?: DraftStudio | null;
  draftOwner?: string;
  draftAccountUserId?: string | null;
  conversations?: SuperAgentChatSummary[];
  activeArtifacts?: SuperAgentArtifact[];
  requestedMode?: SuperAgentCreationModeId | null;
  requestedModeExplicit?: boolean;
  homeVisit?: number;
  requestedDesignModule?: SuperAgentDesignModuleId | null;
  browseGameTemplates?: boolean;
  browseGameNews?: boolean;
  isGameStudioRoute?: boolean;
  playingGameId?: string | null;
  externalMirrorGame?: GameCard | null;
  takingOverExternalGame?: boolean;
  onTakeOverExternalGame?: (game: GameCard) => void;
  onOpenExternalMirrorPreview?: () => void;
  loading: boolean;
  loadFailed: boolean;
  loadFailureStatus?: number | null;
  onBackHome?: () => void;
  sending: boolean;
  stopping?: boolean;
  modelSwitching?: boolean;
  sidebarOpen: boolean;
  viewerOpen: boolean;
  activeViewerArtifactId?: string | null;
  failedExportIds?: ReadonlySet<string>;
  readOnlyDesignProject?: {
    projectId: string;
    title: string;
    archived?: boolean;
    workspaceReadOnly?: boolean;
    canFork: boolean;
    fork?: () => Promise<void>;
  } | null;
  counts: SuperAgentResourceCounts | null;
  attachments: SuperAgentResourceAttachment[];
  draftSeed?: {
    id: number;
    text: string;
    preserveExistingText?: boolean;
    requestId?: string;
    gameBriefRequestId?: string;
    remix?: boolean;
    hiddenInstructions?: string;
    contextTags?: SuperAgentContextTag[];
    mode?: SuperAgentCreationModeId;
    designModule?: SuperAgentDesignModuleId;
    motionOptions?: SuperAgentMotionHandoffOptions;
  } | null;
  gameTemplateSeed?: { id: number; game: GameCard } | null;
  agents: LocalAgent[];
  agentsLoaded?: boolean;
  runtimes?: AgentRuntimeInfo[];
  runtimesLoading?: boolean;
  onRefreshRuntimes?: () => void;
  localDirectAvailable?: boolean;
  /** The app (host_agent bucket) whose MCP call opened this page, when known. */
  launchHostAgent?: string | null;
  onHostPromptCopied?: (copied: boolean) => void;
  selection: AgentSelection;
  permissionMode: SuperAgentPermissionMode;
  followUpBehavior?: SuperAgentFollowUpMode;
  onBack?: () => void;
  onChangeRequestedMode?: (mode: SuperAgentCreationModeId | null, designModule?: SuperAgentDesignModuleId | null) => void;
  onPlayGame?: (game: GameCard, leaderboardOrigin?: LeaderboardOrigin) => void;
  onDeployGame?: (game: GameCard) => void;
  onRemixGame?: (game: GameCard) => void | Promise<GameCard | null | void>;
  /** Sends a ready-made edit request about one game, attaching that game whatever the draft holds. */
  onSendGamePrompt?: (artifact: SuperAgentArtifact, prompt: string) => Promise<boolean>;
  latestRemixedGame?: GameCard | null;
  onSurpriseMe?: () => void;
  onGameLibraryCount?: (count: number | undefined) => void;
  onPreloadGameFeed?: (target?: 'surprise') => void;
  onRetryLoad: () => void;
  onOpenSidebar: () => void;
  onToggleViewer: () => void;
  onRenameChat: (title: string) => Promise<void> | void;
  onChangeSelection: (next: AgentSelection) => void;
  onChangePermissionMode?: (next: SuperAgentPermissionMode) => void;
  onSend: (text: string, meta?: ComposerSendMeta) => Promise<boolean>;
  onRunInstantStarter?: (promptText: string, match: InstantStarterMatch, origin?: InstantStarterRunOrigin) => void;
  onResolveInstantHandoff?: (input: { choiceOptionId?: string; customFollowUpText?: string }) => InstantStarterHandoff | null;
  onHandoffInstantStarter?: (handoff: InstantStarterHandoff, extras?: InstantHandoffExtras) => Promise<boolean>;
  onUpdateQueued?: (
    queueId: string,
    patch: {
      text: string;
      segments?: SuperAgentPromptSegment[];
      attachments: SuperAgentResourceAttachment[];
      contextTags?: SuperAgentContextTag[];
      hiddenInstructions?: string;
      mode?: SuperAgentCreationModeId | null;
      workingDir?: string;
    },
  ) => Promise<boolean>;
  onDeleteQueued?: (queueId: string) => Promise<void> | void;
  onSendQueuedNow?: (queueId: string) => Promise<void> | void;
  onStop: () => void;
  onApprove: (approvalId: string, accepted: boolean, alwaysAllow?: boolean) => void;
  onResourcesUploaded?: () => void;
  onAttachmentsChange: (next: SuperAgentResourceAttachment[]) => void;
  onOpenArtifactId: (artifactId: string) => void;
  onOpenMediaArtifact?: (artifact: SuperAgentArtifact, gallery?: readonly SuperAgentArtifact[]) => void;
  onFocusTvCanvasNodes?: (payload: TvStageQuoteFocusPayload) => void;
  onOpenChangedFile?: (file: SuperAgentFileOperation) => void;
  onPreviewAttachment: (attachment: SuperAgentResourceAttachment) => void;
  onOpenFilePath?: (filePath: string, label?: string) => void;
  onOpenWebUrl?: (url: string) => void;
  onCopyText: (text: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onRateTurn?: (input: SuperAgentTurnFeedbackSubmit) => Promise<void> | void;
  onRunCommand?: (command: ComposerCommandId) => void;
  onOpenAccountSettings?: () => void;
  onTriggerActionCard?: (card: SuperAgentActionCard) => void;
  onResumeAfterAccount?: AccountHandoffResume;
  onOpenActionCardSettings?: (card: SuperAgentActionCard, target: 'account' | 'api_key') => void;
  onOpenInDesignStudio?: (projectId: string) => void;
  onOpenInMotionStudio?: (projectId: string) => void;
  onOpenMotionEditor?: (projectId: string) => void;
  motionEditorDisabled?: boolean;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
  onOpenInBrandKit?: (kitId?: string) => void;
  onOpenAgentSettings: () => void;
  onOpenRuntimeSettings?: () => void;
  onOpenModelSettings?: () => void;
  onOpenGameStudio?: () => void;
  onOpenModelHub?: (id: string) => void;
  homeTemplates?: ReactNode;
  onOpenMcp?: () => void;
  onError: (message: string) => void;
}) {
  /** Per conversation: the last game its remix note followed (see the note below the timeline). */
  const lastNoteGameRef = useRef(new Map<string, string>());
  /** Latest active unresolved Choice Card draft so typing in the bottom composer preserves dirty selections. */
  const activeChoiceCardDraftRef = useRef<SuperAgentChoiceCardDraft | null>(null);
  useEffect(() => {
    activeChoiceCardDraftRef.current = null;
  }, [chat?.id]);
  useEffect(() => {
    const tracked = activeChoiceCardDraftRef.current;
    if (!tracked) return;
    const origin = chat?.messages.length
      ? findChoiceCardOriginTurn(chat.messages, tracked.card.id)
      : {};
    if (!origin.cardMessage || !origin.isLatestTurn || origin.cardMessage.choiceCard?.submitted) {
      activeChoiceCardDraftRef.current = null;
    }
  }, [chat?.messages]);
  /** A share asked for from the remix note while its game was not in the viewer. */
  const pendingShareRef = useRef<{ chatId: string; artifactId: string; at: number } | null>(null);
  useEffect(() => {
    const pending = pendingShareRef.current;
    if (!pending) return;
    // Another conversation or another artifact took over, or it never came: drop the request.
    if (pending.chatId !== chat?.id || Date.now() - pending.at > 5000) { pendingShareRef.current = null; return; }
    if (activeViewerArtifactId !== pending.artifactId) return;
    let timer = 0;
    const tryShare = () => {
      if (pendingShareRef.current !== pending) return;
      const trigger = getGameRoot().querySelector<HTMLButtonElement>('.om-sa-viewer-toolbar .om-sa-share-trigger');
      if (trigger) { pendingShareRef.current = null; openGameShareFromRemix(trigger); }
      else if (Date.now() - pending.at < 5000) timer = window.setTimeout(tryShare, 100);
      else pendingShareRef.current = null;
    };
    timer = window.setTimeout(tryShare, 50);
    return () => window.clearTimeout(timer);
  }, [activeViewerArtifactId, chat?.id]);
  const { t, locale } = useI18n();
  const sessionRetry = useGameSessionRetry();
  const gameDraftReady = useGameDraftReady();
  const cloudGuest = useIsKnownCloudGuest();
  const [text, setText] = useState(''); const textRef = useRef(text); textRef.current = text;
  const [forkingReadOnlyDesign, setForkingReadOnlyDesign] = useState(false);
  useEffect(() => {
    setForkingReadOnlyDesign(false);
  }, [readOnlyDesignProject?.projectId]);
  const [segments, setSegments] = useState<SuperAgentPromptSegment[]>([]);
  const [inlineMentions, setInlineMentions] = useState<SuperAgentResourceAttachment[]>([]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  // Guest picks stay in this composer only. Blob URLs never enter the server attachment list.
  const [localMotionFiles, setLocalMotionFiles] = useState<File[]>([]);
  const [uploadBatchItems, setUploadBatchItems] = useState<UploadBatchItem[]>([]);
  const uploadBatchItemsRef = useRef<UploadBatchItem[]>([]);
  uploadBatchItemsRef.current = uploadBatchItems;
  const mountedRef = useRef(true);
  const activeRef = useRef(active);
  const uploadSessionRef = useRef(0);
  const uploadSeqRef = useRef(0);
  const activeUploadIdRef = useRef<number | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const sampleUploadAbortRef = useRef<AbortController | null>(null);
  const activeUploadChatId = (routedChatId !== undefined ? routedChatId : chat?.id) ?? undefined;
  const activeUploadChatIdRef = useRef<string | undefined>(activeUploadChatId);
  const [renaming, setRenaming] = useState(false);
  const [mentionMenuOpen, setMentionMenuOpen] = useState(false);
  const [mentionMenuMounted, setMentionMenuMounted] = useState(false);
  useEffect(() => {
    if (!active) return;
    const warm = () => { void warmModule(() => import('./ComposerMentionMenu')); };
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(warm, { timeout: 1500 });
      return () => win.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(warm, 800);
    return () => window.clearTimeout(timer);
  }, [active]);
  useEffect(() => {
    if (!mentionMenuOpen || mentionMenuMounted) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-mention-trigger="plus"]')) return;
      if (composerShellRef.current?.contains(target)) return;
      setMentionMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [mentionMenuOpen, mentionMenuMounted]);
  const [mentionMenuSource, setMentionMenuSource] = useState<ComposerMentionMenuSource>('plus');
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionCategory, setMentionCategory] = useState<MentionMenuCategory>('all');
  const mentionMenuOpenRef = useRef(mentionMenuOpen);
  mentionMenuOpenRef.current = mentionMenuOpen;
  const [skillsOpen, setSkillsOpen] = useState(false);
  const mentionMenuSourceRef = useRef(mentionMenuSource);
  mentionMenuSourceRef.current = mentionMenuSource;
  const prevInlineKeysRef = useRef<Set<string>>(new Set());
  const prevChatIdRef = useRef<string | undefined>(chat?.id);
  const autoFocusedHandoffRef = useRef<string | null>(null);
  useEffect(() => {
    if (!active || !chat?.id || !chat.externalHandoff || chat.messages.length > 0) return;
    setActiveModeId(null);
    if (autoFocusedHandoffRef.current === chat.id) return;
    autoFocusedHandoffRef.current = chat.id;
    requestAnimationFrame(() => composerRef.current?.focus());
  }, [active, chat?.id, chat?.externalHandoff, chat?.messages.length]);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [browsingEngine, setBrowsingEngine] = useState<SuperAgentEngine>(selection.engine);
  const [inspectingEngine, setInspectingEngine] = useState<SuperAgentEngine | null>(null);
  const inspectedEnginesRef = useRef<Set<SuperAgentEngine>>(new Set());
  const initialResolvedMode = resolveCreationModeEntry(requestedMode, requestedDesignModule);
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const [selectedModeId, setActiveModeId] = useState<SuperAgentCreationModeId | null>(() => initialResolvedMode.modeId);
  const activeModeId = selectedModeId === 'tv' && !opentvCloudEnabled ? null : selectedModeId;
  const previousRequestedMode = useRef(requestedMode);
  const previousModeExplicit = useRef(requestedModeExplicit);
  const previousHomeVisit = useRef(homeVisit);
  const initialModeOptions = (): ModeComposerOptions => ({
    ...DEFAULT_MODE_COMPOSER_OPTIONS,
    ...initialResolvedMode.optionsPatch,
    explicitOptionKeys: requestedModeExplicit ? ['mode'] : [],
  });
  const [modeOptions, setModeOptions] = useState(initialModeOptions);
  const [scaffoldingGame, setScaffoldingGame] = useState(false);
  const [pendingSubmission, setPendingSubmission] = useState<SuperAgentPendingSubmission | null>(null);
  const effectivePendingSubmission = pendingSubmission ?? externalPendingSubmission;
  const effectivePendingSubmissionRef = useRef<SuperAgentPendingSubmission | null>(effectivePendingSubmission);
  effectivePendingSubmissionRef.current = effectivePendingSubmission;
  const activeMode = findSuperAgentMode(activeModeId);
  const starterStudio = resolvePromptStarterStudio(activeMode?.id, modeOptions.audioType);
  const isHomeComposer = !chat && !effectivePendingSubmission && starterStudio === 'default';
  const media = useMediaThreads(active && isHomeComposer);
  const mediaThread = !chat && starterStudio === 'default' && !cloudGuest ? media.active : undefined;
  const effectiveScopeKey = mediaThread ? `media:${mediaThread.id}` : composerScopeKey !== undefined
    ? `scope:${composerScopeKey}`
    : `chat:${routedChatId !== undefined ? (routedChatId ?? '') : (chat?.id ?? '')}`;
  const effectiveScopeKeyRef = useRef<string>(effectiveScopeKey);
  useLayoutEffect(() => {
    activeRef.current = active;
    activeUploadChatIdRef.current = activeUploadChatId;
    effectiveScopeKeyRef.current = effectiveScopeKey;
  }, [active, activeUploadChatId, effectiveScopeKey]);
  const prevScopeKeyRef = useRef<string>(effectiveScopeKey);
  type ParkedDraft = ComposerDraft & {
    guestHome?: GuestSendDraftBuildInput;
    sampleKey: string | null;
    request: typeof pendingDraftRequestIdRef.current;
    firstSend: typeof firstSendRef.current;
    uploads?: UploadBatchItem[];
  };
  const [detail, setDetail] = useState<{
    item: SuperAgentResourceAttachment;
    home: ParkedDraft;
    guestHome: GuestSendDraftBuildInput;
    back: () => void;
    scope: string;
  } | null>(null);
  const detailItem = detail?.scope === effectiveScopeKey && !chat ? detail.item : null;
  // Each workspace has a Create editor and separate media editors. Only
  // Create previews participate in the guest sign-in and reload handoff.
  const activePreviews = useRef<PreviewDrafts>(new Map());
  const workspacePreviews = useRef(new Map<string, PreviewDrafts>());
  function previewsFor(owner: DraftKey | null) {
    const editor = owner?.startsWith('media:') ? owner : 'create';
    let drafts = activePreviews.current.get(editor);
    if (!drafts) {
      drafts = new Map();
      activePreviews.current.set(editor, drafts);
    }
    return drafts;
  }
  // Uploads and private resources stay in memory. Guest handoffs carry only text.
  const previewTexts = (previews: Map<string, SkillPreviewDraft>) =>
    Array.from(previews, ([skillKey, { text }]) => ({ skillKey, text })).filter(preview => preview.text);
  function rememberSkillPreview(item: SuperAgentResourceAttachment, value: SkillPreviewDraft, owner = draftKey) {
    const key = resourceKey(item);
    const drafts = previewsFor(owner);
    if (value.text || value.attachments.length || value.uploads?.length) drafts.set(key, value);
    else drafts.delete(key);
  }
  function capturePreview(content: ComposerSnapshot, resources: SuperAgentResourceAttachment[]): SkillPreviewDraft {
    if (cloudGuest) return textPreview(content.text);
    const uploads = uploadBatchItemsRef.current;
    return {
      ...content,
      attachments: resources.filter(resource => !isSkillResource(resource)),
      uploads: uploads.some(upload => upload.status === 'failed') ? uploads : undefined,
    };
  }
  // Preview files must never replace the workspace attachment tray, even if
  // closing the dialog and suspending the composer happen in the same commit.
  const [previewAttachments, setPreviewAttachments] = useState<SuperAgentResourceAttachment[]>([]);
  const attachments = detailItem ? previewAttachments : workspaceAttachments;
  const onAttachmentsChange = detailItem ? setPreviewAttachments : setWorkspaceAttachments;
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const [previewingChipKey, setPreviewingChipKey] = useState<string | null>(null);
  const mediaModelsRef = useRef<Model[]>([]);
  const mediaRoutesRef = useRef<GatewayStatus['routes']>({});
  const mediaProvidersRef = useRef<GatewayStatus['providers']>([]);
  const sampleReferenceCacheRef = useRef<Map<string, SuperAgentResourceAttachment>>(new Map());
  const autoSampleKeyRef = useRef<string | null>(null);
  const sampleAttachSeqRef = useRef(0);
  const pendingSampleUploadRef = useRef<Promise<void> | null>(null);
  const submittingRef = useRef(false);
  /**
   * Token of the currently active game scaffold request. Bumped whenever the composer scope changes or a newer
   * scaffold starts, so a late settlement of an older scaffold cannot clear the newer scope's sending state.
   */
  const scaffoldTokenRef = useRef(0);
  /** The ID of the game conversation's first send; an identical resend reuses it (OPEND-6092). */
  const firstSendRef = useRef<{ id: string; key: string } | null>(null);
  const isExternalMirrorView = Boolean(!chat && !effectivePendingSubmission && externalMirrorGame && !loading && !loadFailed);
  const headerPresentation = chat ? superAgentChatPresentation(chat) : effectivePendingSubmission?.mode ? {
    intent: modeToSuperAgentIntent(effectivePendingSubmission.mode),
    designScenario: undefined,
    isGeneratedVideo: false,
  } : {
    intent: activeMode?.id === 'design' && modeOptions.designFormat === 'image'
      ? 'image' as const
      : modeToSuperAgentIntent(activeMode?.id),
    designScenario: activeMode?.id === 'design' && modeOptions.designFormat === 'html' ? modeOptions.designScenario : undefined,
    isGeneratedVideo: (activeMode?.id === 'motion' && modeOptions.motionEngine === 'video-model')
      || (activeMode?.id === 'media' && modeOptions.mediaSubMode === 'video'),
  };
  const isMotionHeader = activeMode?.id === 'motion' || (headerPresentation.intent === 'video' && !headerPresentation.isGeneratedVideo);
  const setSidebarTriggerHost = useOptionalWorkspaceChrome()?.setSidebarTriggerHost;
  const modeOptionsRef = useRef<ModeComposerOptions>(modeOptions);
  modeOptionsRef.current = modeOptions;
  const appliedMoneyDefaultPortraitRef = useRef(false);
  const selectedRemix = useRef<ReturnType<typeof gameRemixIntent> | null>(null);
  // Keep the provenance of the last inserted prompt with its studio draft.
  const exampleDraftRef = useRef<ComposerExample | null>(null);
  const [selectedStarter, setSelectedStarter] = useState<ComposerDraft['starter']>(null);
  const selectedStarterId = typeof selectedStarter === 'string' ? selectedStarter : selectedStarter?.id;
  const [templateRevision, setTemplateRevision] = useState(0);
  const [remixBorderGlow, setRemixBorderGlow] = useState(false);
  const ignoreRemixFocusUntilRef = useRef(0);
  const triggerRemixAttention = useCallback(() => {
    // Ignore the immediate programmatic focusModeComposer() call triggered alongside Remix so
    // the flowing border stays visible until the user actually hovers, clicks, types, or focuses it.
    ignoreRemixFocusUntilRef.current = Date.now() + 300;
    setTemplateRevision(value => value + 1);
    setRemixBorderGlow(true);
  }, []);
  const handleApplyTemplate = useCallback((options?: { remix?: boolean }) => {
    if (options?.remix) {
      triggerRemixAttention();
      return;
    }
    setTemplateRevision(value => value + 1);
  }, [triggerRemixAttention]);
  const dismissRemixGlow = useCallback(() => {
    setRemixBorderGlow(prev => (prev ? false : prev));
  }, []);
  useEffect(() => {
    if (!remixBorderGlow) return;
    const timer = window.setTimeout(dismissRemixGlow, 2400);
    return () => window.clearTimeout(timer);
  }, [dismissRemixGlow, remixBorderGlow, templateRevision]);
  const handleComposerFocusCapture = useCallback(() => {
    if (Date.now() < ignoreRemixFocusUntilRef.current) return;
    dismissRemixGlow();
  }, [dismissRemixGlow]);
  const [autoSendPromptTick, setAutoSendPromptTick] = useState(0);
  // A saved/queued turn retains the options it originally carried until a control is edited.
  const editedOptionKeys = useRef(new Set<string>());
  const replaceModeOptions = useCallback((options: ModeComposerOptions) => {
    modeOptionsRef.current = options;
    setModeOptions(options);
  }, []);
  const resetModeOptions = useCallback(() => {
    editedOptionKeys.current.clear();
    appliedMoneyDefaultPortraitRef.current = false;
    replaceModeOptions(DEFAULT_MODE_COMPOSER_OPTIONS);
  }, [replaceModeOptions]);
  const updateModeOptions = useCallback((patch: Partial<ModeComposerOptions>, explicitKeys: readonly string[] = [], editing = true) => {
    const current = modeOptionsRef.current;
    if ('gameOrientation' in patch) {
      appliedMoneyDefaultPortraitRef.current = false;
    }
    if (patch.gamePlayableAd === true && !current.gamePlayableAd) {
      // Preserve an explicit screen layout (e.g., Landscape picked in Viral mode) when
      // switching to Money-making mode; only apply the portrait default when unset (OPEND-6656).
      if (!('gameOrientation' in patch) && current.gameOrientation === null) {
        appliedMoneyDefaultPortraitRef.current = true;
        patch = { gameOrientation: 'portrait', ...patch };
      }
    } else if (patch.gamePlayableAd === false && current.gamePlayableAd) {
      if (!('gameOrientation' in patch) && appliedMoneyDefaultPortraitRef.current) {
        patch = { gameOrientation: null, ...patch };
      }
      appliedMoneyDefaultPortraitRef.current = false;
    }
    if (editing) {
      for (const key of explicitKeys) editedOptionKeys.current.add(key);
    }
    replaceModeOptions(applyModeOptionPatch(current, patch, explicitKeys));
  }, [replaceModeOptions]);
  const enterMode = useCallback((
    mode: SuperAgentCreationModeId | null,
    designModule?: SuperAgentDesignModuleId | null,
    extraOptions?: Partial<ModeComposerOptions>,
    explicitKeys: readonly string[] = [],
    editing = false,
  ) => {
    if (pendingHiddenDraftRef.current) {
      pendingHiddenInstructionsRef.current = undefined;
      pendingHiddenDraftRef.current = undefined;
    }
    const resolved = resolveCreationModeEntry(mode, designModule);
    setSelectedStarter(null);
    setActiveModeId(resolved.modeId);
    if (resolved.modeId !== 'game') setRemixBorderGlow(false);
    const mergedPatch = {
      ...(resolved.optionsPatch ?? {}),
      ...(extraOptions ?? {}),
    };
    if (Object.keys(mergedPatch).length > 0 || explicitKeys.length) {
      updateModeOptions(mergedPatch, explicitKeys, editing);
    }
  }, [updateModeOptions]);
  const handleCatalogChange = useCallback((cat: {
    models: Model[];
    routes: GatewayStatus['routes'];
    providers?: GatewayStatus['providers'];
  }) => {
    mediaModelsRef.current = cat.models;
    mediaRoutesRef.current = cat.routes;
    mediaProvidersRef.current = cat.providers ?? [];
  }, []);

  useEffect(() => {
    setBrowsingEngine(selection.engine);
  }, [selection.engine]);

  const appliedDraftSeedRef = useRef<number | null>(null); const clearStarterContextRef = useRef<() => void>(() => {}); const clearStagedGuestFilesRef = useRef<() => void>(() => {});
  const pendingDraftRequestIdRef = useRef<{ text: string; requestId: string } | null>(null);
  const pendingGameBrief = useRef<{ text: string; requestId: string } | null>(null);
  const pendingHiddenInstructionsRef = useRef<string | undefined>(undefined);
  const pendingHiddenDraftRef = useRef<{ text: string; supportsChoiceCard: boolean } | undefined>(undefined);
  const pendingContextTagsRef = useRef<SuperAgentContextTag[] | undefined>(undefined);
  // Set when a draft seed lands in this commit, so a chat switch committed alongside it (a new-chat handoff
  // leaving an open conversation) does not clear the prefill. Reset after every commit's effects.
  const seededThisCommitRef = useRef(false);
  const restoredStudioRef = useRef(false);
  const invalidatePendingUploads = useCallback((keepReport = false) => {
    uploadSessionRef.current += 1;
    sampleAttachSeqRef.current += 1;
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;
    sampleUploadAbortRef.current?.abort();
    sampleUploadAbortRef.current = null;
    sampleReferenceCacheRef.current.clear();
    pendingSampleUploadRef.current = null;
    activeUploadIdRef.current = null;
    setUploading(false);
    setLocalMotionFiles([]); clearStagedGuestFilesRef.current();
    if (!keepReport) setUploadBatchItems([]);
    if (uploadInputRef.current) uploadInputRef.current.value = '';
    if (folderInputRef.current) folderInputRef.current.value = '';
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      uploadSessionRef.current += 1;
      sampleAttachSeqRef.current += 1;
      uploadAbortRef.current?.abort();
      uploadAbortRef.current = null;
      sampleUploadAbortRef.current?.abort();
      sampleUploadAbortRef.current = null;
      activeUploadIdRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!draftSeed || appliedDraftSeedRef.current === draftSeed.id) return;
    appliedDraftSeedRef.current = draftSeed.id;
    seededThisCommitRef.current = true;
    const shared = { hiddenInstructions: draftSeed.hiddenInstructions, contextTags: draftSeed.contextTags, setText, setSegments, setInlineMentions, clearInlineKeys: () => { prevInlineKeysRef.current = new Set(); }, setPlainText: (next: string) => composerRef.current?.setPlainText(next), setPendingHidden: (next: string | undefined) => { pendingHiddenInstructionsRef.current = next; }, setPendingTags: (next: SuperAgentContextTag[] | undefined) => { pendingContextTagsRef.current = next; }, focusComposer: () => composerRef.current?.focus() };
    if (draftSeed.preserveExistingText) { applyPreservedDraftSeed({ ...shared, addition: draftSeed.text, existingSnapshot: composerRef.current?.getSnapshot() ?? { text: textRef.current, segments: [], mentions: [] }, exampleDraft: exampleDraftRef.current, hasSocialAttachment: attachmentsRef.current.some(item => item.kind === 'social-template'), clearExampleDraft: () => { exampleDraftRef.current = null; }, clearStarterContext: () => clearStarterContextRef.current(), setStructuredContent: (nextText, nextSegments, nextMentions) => composerRef.current?.setStructuredContent(nextText, nextSegments, nextMentions), scrollTop: () => listRef.current?.scrollTo?.({ top: 0, behavior: 'smooth' }) }); return; }
    exampleDraftRef.current = null; setSelectedStarter(null);
    invalidatePendingUploads();
    pendingDraftRequestIdRef.current = draftSeed.requestId ? { text: draftSeed.text, requestId: draftSeed.requestId } : null;
    pendingGameBrief.current = draftSeed.gameBriefRequestId ? { text: draftSeed.text, requestId: draftSeed.gameBriefRequestId } : null;
    applyFullDraftSeed({ ...shared, text: draftSeed.text, remix: draftSeed.remix, resetModeOptions, triggerRemixAttention, applyMode: () => {
      if (draftSeed.mode && !chat?.messages.length) enterMode(draftSeed.mode, draftSeed.designModule, { ...(draftSeed.gameBriefRequestId ? DEFAULT_MODE_COMPOSER_OPTIONS : { gameTemplate: null }), ...(draftSeed.motionOptions?.aspect ? { motionAspect: draftSeed.motionOptions.aspect } : {}), ...(draftSeed.motionOptions?.duration ? { motionDuration: draftSeed.motionOptions.duration } : {}) }, draftSeed.motionOptions ? draftSeed.contextTags?.flatMap(tag => tag.source === 'explicit' && tag.optionKey ? [tag.optionKey] : []) : []);
      else if (!draftSeed.mode) setActiveModeId(null);
    } });
  }, [draftSeed, chat?.messages.length, enterMode, invalidatePendingUploads, resetModeOptions, triggerRemixAttention]);

  // Runs after the `draftSeed` effect so a handoff switching chats in the same commit keeps its
  // seeded prompt and attachments, while any ordinary task switch cancels in-flight uploads and
  // clears stale composer draft attachments immediately.
  useEffect(() => {
    if (prevScopeKeyRef.current === effectiveScopeKey) return;
    prevScopeKeyRef.current = effectiveScopeKey;
    invalidatePendingUploads(restoredStudioRef.current);
    setPendingSubmission(null);
    setEditingQueuedId(null);
    // A game scaffold (`copy` / `create`) belongs to the composer scope that started it: reset its locked sending
    // state so the new scope can submit immediately instead of waiting for (or being blocked by) the old request.
    scaffoldTokenRef.current += 1;
    setScaffoldingGame(false);
    submittingRef.current = false;
    if (!seededThisCommitRef.current && !restoredStudioRef.current) {
      pendingDraftRequestIdRef.current = null;
      exampleDraftRef.current = null;
      setSelectedStarter(null);
      setText('');
      setSegments([]);
      setInlineMentions([]);
      prevInlineKeysRef.current = new Set();
      pendingComposerRestoreRef.current = null;
      composerRef.current?.clear();
      attachmentsRef.current = [];
      onAttachmentsChange([]);
    }
  }, [effectiveScopeKey, invalidatePendingUploads, onAttachmentsChange]);

  useEffect(() => {
    if (!active) {
      invalidatePendingUploads();
      setMentionMenuOpen(false);
      setModelMenuOpen(false);
      setPreviewingChipKey(null);
    }
  }, [active, invalidatePendingUploads]);

  useEffect(() => {
    if (previewingChipKey && !attachments.some(att => resourceKey(att) === previewingChipKey)) {
      setPreviewingChipKey(null);
    }
  }, [attachments, previewingChipKey]);
  const listRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const mentionMenuRef = useRef<ComposerMentionMenuHandle>(null);
  const composerRef = useRef<ConversationPromptEditorHandle>(null);
  // Media conversations lazily mount the Agent editor only when the user switches to Agent.
  // Queue draft restoration until the editor ref attaches so switching between media threads
  // restores each thread's parked Agent prompt without losing it to an empty initial mount.
  const pendingComposerRestoreRef = useRef<{
    key: DraftKey;
    text: string;
    segments: SuperAgentPromptSegment[];
    attachments: SuperAgentResourceAttachment[];
    resetHistory: boolean;
  } | null>(null);
  const composerOwnerKeyRef = useRef<DraftKey | null>(null);
  const detachedComposerSnapshotRef = useRef<{
    key: DraftKey;
    snapshot: ReturnType<ConversationPromptEditorHandle['getSnapshot']>;
  } | null>(null);
  const currentDraftKeyRef = useRef<DraftKey | null>(null);
  const attachComposerRef = useCallback((handle: ConversationPromptEditorHandle | null) => {
    if (!handle && composerRef.current && composerOwnerKeyRef.current) {
      detachedComposerSnapshotRef.current = {
        key: composerOwnerKeyRef.current,
        snapshot: composerRef.current.getSnapshot(),
      };
    }
    composerRef.current = handle;
    if (handle) {
      composerOwnerKeyRef.current = currentDraftKeyRef.current;
      if (pendingComposerRestoreRef.current && pendingComposerRestoreRef.current.key === currentDraftKeyRef.current) {
        const pending = pendingComposerRestoreRef.current;
        pendingComposerRestoreRef.current = null;
        handle.setStructuredContent(pending.text, pending.segments, pending.attachments, { resetHistory: pending.resetHistory });
      }
    } else {
      composerOwnerKeyRef.current = null;
    }
  }, []);
  const dockRef = useRef<DockableComposerHandle>(null);
  // A single portal keeps the Lexical editor, mentions and undo history alive as its placement changes.
  const [composerHost] = useState(() => {
    const host = document.createElement('div');
    host.className = 'om-sa-composer-placement';
    return host;
  });
  const restorePlacement = useRef<(() => void) | null>(null);
  const mountComposer = useCallback((node: HTMLDivElement | null) => {
    if (node) {
      node.appendChild(composerHost);
      restorePlacement.current?.();
      restorePlacement.current = null;
      return;
    }
    // React detaches the fallback slot before mounting the loaded showcase.
    // Moving a portal host disconnects its selection even though the editor survives.
    const field = document.activeElement;
    if (!(field instanceof HTMLElement) || !composerHost.contains(field)) return;
    const selection = window.getSelection();
    const { anchorNode, anchorOffset = 0, focusNode, focusOffset = 0 } = selection ?? {};
    restorePlacement.current = () => {
      if (!field.isConnected || (document.activeElement !== document.body && document.activeElement !== field)) return;
      field.focus({ preventScroll: true });
      if (anchorNode && focusNode && field.contains(anchorNode) && field.contains(focusNode)) {
        selection?.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
      }
    };
  }, [composerHost]);
  useEffect(() => () => composerHost.remove(), [composerHost]);
  const focusEditor = useCallback(() => composerRef.current?.focus(), []);
  const focusModeComposer = useCallback(() => {
    if (dockRef.current) dockRef.current.focus();
    else focusEditor();
  }, [focusEditor]);
  const composerShellRef = useRef<HTMLDivElement>(null);
  const attachmentTriggerRef = useRef<HTMLButtonElement>(null);
  const getGameRemixPrompt = useCallback((game: GameCard) => (
    t('Make a game based on {title}.', { title: localizedGameTitle(game, locale) })
  ), [locale, t]);
  const fillExampleDraft = useCallback((next: string, source: 'game' | 'suggestion' = 'suggestion') => {
    exampleDraftRef.current = next ? { text: next, source } : null;
    setText(next);
    composerRef.current?.setPlainText(next);
  }, []);
  const setGameExampleDraft = useCallback((next: string) => {
    const draft = composerRef.current?.getSnapshot();
    const current = draft?.text || text;
    const example = exampleDraftRef.current;
    if (draft?.mentions.length || current === next) return;
    if (current.trim() && !(example?.source === 'game' && current === example.text)) return;
    fillExampleDraft(next, 'game');
  }, [fillExampleDraft, text]);

  const applyDraftExample = useCallback((next: string, action: 'append' | 'remix' = 'append') => {
    const editor = composerRef.current;
    if (!editor) return '';
    const draft = editor.getSnapshot();
    const manual = manualDraft(draft, exampleDraftRef.current);
    if (!manual.text.trim() && !manual.mentions.length) {
      fillExampleDraft(next, action === 'remix' ? 'game' : 'suggestion');
      return next;
    }
    // A normal game remix keeps the user's draft as-is. Home and studio examples add a line.
    const append = action === 'append';
    if (!append && manual === draft) return draft.text;
    const addedBreak = !manual.text.endsWith('\n');
    const suffix = append ? (addedBreak ? '\n' : '') + next : '';
    const combined = manual.text + suffix;
    exampleDraftRef.current = append ? { source: 'appended', text: next, addedBreak } : null;
    setText(combined);
    editor.setStructuredContent(combined, [
      ...manual.segments,
      ...(suffix ? [{ type: 'text' as const, text: suffix }] : []),
    ], manual.mentions);
    return combined;
  }, [fillExampleDraft]);

  const clearExampleContext = useCallback(() => {
    pendingHiddenInstructionsRef.current = undefined;
    pendingContextTagsRef.current = undefined;
    // A late sample upload must not attach itself to a different example.
    sampleAttachSeqRef.current += 1;
    pendingSampleUploadRef.current = null;
    const sample = autoSampleKeyRef.current;
    autoSampleKeyRef.current = null;
    if (!sample || composerRef.current?.getSnapshot().mentions.some(item => resourceKey(item) === sample)) return;
    const current = attachmentsRef.current;
    const remaining = current.filter(att => resourceKey(att) !== sample);
    if (remaining.length !== current.length) {
      attachmentsRef.current = remaining;
      onAttachmentsChange(remaining);
    }
  }, [onAttachmentsChange]);

  const removeSocialTemplateAttachment = useCallback(() => removeSocialTemplatesFromRef(attachmentsRef, onAttachmentsChange), [onAttachmentsChange]);
  const prepareGameRemix = useCallback((game: GameCard) => {
    // A draft handed off with the template may not have reached the editor snapshot yet.
    if (!seededThisCommitRef.current) clearExampleContext();
    removeSocialTemplateAttachment();
    if (seededThisCommitRef.current && draftSeed?.text.trim()) return;
    applyDraftExample(getGameRemixPrompt(game), 'remix'); setSelectedStarter(null);
  }, [applyDraftExample, clearExampleContext, draftSeed, getGameRemixPrompt, removeSocialTemplateAttachment]);

  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
    }
  }, []);

  const activeRuntime = useMemo(() => {
    if (!runtimes?.length) return undefined;
    return runtimes.find(rt => rt.id === selection.runtimeId)
      ?? runtimes.find(rt => rt.status === 'online')
      ?? runtimes[0];
  }, [runtimes, selection.runtimeId]);

  const cloud = useCloudDisklessMode() || activeRuntime?.id === PILOT_RUNTIME_ID;
  const effectiveAgents = activeRuntime ? activeRuntime.agents : agents;
  const runtimeOnline = !activeRuntime || (activeRuntime.status !== 'offline' && activeRuntime.status !== 'disabled');

  const runnableEngines = useMemo(
    () => (runtimeOnline && !activeRuntime?.emptyModelGrant ? effectiveAgents.filter(item => item.installed && item.auth !== 'signed-out') : []),
    [activeRuntime?.emptyModelGrant, effectiveAgents, runtimeOnline],
  );
  const activeAgent = effectiveAgents.find(item => item.id === selection.engine) ?? effectiveAgents[0];
  // In the cloud there is one Agent, so the model is what tells conversations apart (OPEND-5964).
  const agentLabelFor = (engine: string, model?: string): string => {
    const agent = effectiveAgents.find(item => item.id === engine);
    if (activeRuntime?.id === PILOT_RUNTIME_ID && model) return agent?.models.find(item => item.id === model)?.label ?? model;
    return agent?.label ?? engine;
  };
  // Sign-in failure recovery: name the Agent, show its terminal sign-in command, offer ready alternatives.
  const failedAuthEngine = !cloud && chat?.state === 'failed' && chat.errorCode === 'AUTH_ERROR' ? chat.engine : undefined;
  const failedAuthAgent = failedAuthEngine ? effectiveAgents.find(item => item.id === failedAuthEngine) : undefined;
  const authRecovery = useMemo(() => {
    if (!failedAuthEngine) return undefined;
    const localAgent = failedAuthAgent as LocalAgent | undefined;
    const localDirect = !activeRuntime || activeRuntime.kind === 'local-direct';
    return {
      agentLabel: failedAuthAgent?.label ?? failedAuthEngine,
      ...(localDirect && localAgent?.bin && localAgent.loginArgs?.length
        ? { loginCommand: [localAgent.bin, ...localAgent.loginArgs].join(' ') }
        : {}),
      ...(localAgent?.loginHint ? { loginHint: localAgent.loginHint } : {}),
      alternatives: runnableEngines
        .filter(item => item.id !== failedAuthEngine)
        .map(item => ({ id: item.id, label: item.label })),
    };
  }, [activeRuntime, failedAuthAgent, failedAuthEngine, runnableEngines]);
  const signInTarget = failedAuthAgent && (!activeRuntime || activeRuntime.kind === 'local-direct') && (failedAuthAgent as LocalAgent).bin
    ? failedAuthAgent as LocalAgent
    : undefined;
  const [signInAgentId, setSignInAgentId] = useState<string | null>(null);
  const signInDialogAgent = signInAgentId ? effectiveAgents.find(item => item.id === signInAgentId) as LocalAgent | undefined : undefined;
  const resendFailedTurn = useCallback(async (engine?: SuperAgentEngine, model?: string) => {
    const lastUser = chat ? [...chat.messages].reverse().find(message => message.role === 'user') : undefined;
    return lastUser?.text.trim() ? onSend(lastUser.text, buildResendTurnOptions(lastUser, engine, model)) : false;
  }, [chat, onSend]);
  const fallbackCloudModel = useMemo(() => resolveFallbackCloudModel({ runtimeId: activeRuntime?.id, chatState: chat?.state, chatModel: chat?.model, selectedModel: selection.model, models: activeAgent?.models }), [activeAgent?.models, activeRuntime?.id, chat?.model, chat?.state, selection.model]);
  const recoverTurn = useCallback((mode: TurnRecoveryMode, model = chat?.model) => {
    void (mode === 'continue'
      ? onSend(t('Continue from where you stopped and finish the task.'), { interactionTrack: 'direct', supportsChoiceCard: false, overrideAttachments: [], keepDraftAttachments: true, model })
      : resendFailedTurn(undefined, model));
  }, [chat?.model, onSend, resendFailedTurn, t]);
  const [queueCollapsed, setQueueCollapsed] = useState(false);
  const [editingQueuedId, setEditingQueuedId] = useState<string | null>(null);
  const pendingApprovals = chat?.approvals ?? [];
  const hasPendingApproval = pendingApprovals.length > 0;
  useImperativeHandle(catalogComposerRef, () => (conversationId, prompt) => {
    const activeId = chat?.id ?? null;
    const requestedId = conversationId || null;
    if (activeId !== requestedId || loading || hasPendingApproval) return;
    focusModeComposer();
    if (prompt) composerRef.current?.appendPrompt(prompt);
  }, [chat?.id, loading, hasPendingApproval, focusModeComposer]);
  const approvalKey = pendingApprovals.map(item => item.id).join(',');
  const busy = chat?.state === 'running' || chat?.state === 'waiting';
  const isRunning = chat?.state === 'running' && !hasPendingApproval;
  const routeCtx = useV2RouteContext({ page: 'chat', studio: normalizeStudio(starterStudio) });
  const designScenarioKey = modeOptions.designSceneExplicit
    ? (modeOptions.designFormat === 'image' ? 'image' : modeOptions.designScenario)
    : 'general';
  const randomInspirations = useMemo(() => {
    if (!starterStudio) return [];
    if (starterStudio === 'design') return getDesignScenarioInspirations(designScenarioKey, locale, t);
    return getStudioRandomInspirations(starterStudio, locale, t);
  }, [starterStudio, designScenarioKey, locale, t]);
  const [creationType, setCreationType] = useState<CreationType>('agent');
  const creationTypeRef = useRef<CreationType>(creationType);
  creationTypeRef.current = creationType;
  const [visitedMedia, setVisitedMedia] = useState<Exclude<CreationType, 'agent'>[]>([]);
  const motionTabs = useMemo(
    () => !chat && starterStudio === 'motion' && modeOptions.motionEngine === 'motion'
      ? getMotionSceneTabs(locale) : null,
    [chat, starterStudio, modeOptions.motionEngine, locale],
  );
  const entries = useStudioEntryTracking(routeCtx,
    resolveStudioEntryMode(active && !chat && !effectivePendingSubmission, activeMode?.id),
    JSON.stringify([effectiveScopeKey, draftOwner, homeVisit]));
  const inferredFollowUpModeId = useMemo(() => {
    if (activeMode?.id) return activeMode.id;
    if (starterStudio && starterStudio !== 'default') return starterStudio;
    const primary = chat?.artifacts ? selectPrimaryDeliverableArtifact(chat.artifacts) : undefined;
    if (!primary) return undefined;
    if (opentvCloudEnabled && isTvDeliverableArtifact(primary)) return 'tv';
    if (primary.kind === 'game-project') return 'game';
    if (primary.kind === 'motion-project') return 'motion';
    if (primary.kind === 'design-project') return 'design';
    return undefined;
  }, [activeMode?.id, starterStudio, chat?.artifacts, opentvCloudEnabled]);
  const rotatingFollowUpPlaceholder = useRotatingFollowUpPlaceholder({
    active,
    chatId: chat?.id,
    isRunning,
    modeId: inferredFollowUpModeId,
    t,
  });
  const promptStarters = useMemo(() => {
    if (!starterStudio) return [];
    const cards = getStudioPromptStarters(starterStudio, locale, t);
    return motionTabs ? [getMotionProductPromotion(t), ...cards] : cards;
  }, [starterStudio, locale, t, motionTabs]);
  const placeholderPrompts = useMemo(
    () => isHomeComposer ? getHomePlaceholderPrompts(locale, t)
      : motionTabs ? getMotionPlaceholderPrompts(t) : randomInspirations,
    [isHomeComposer, locale, t, motionTabs, randomInspirations],
  );
  const initialStarterIndex = isHomeComposer || motionTabs || starterStudio === 'game' ? 0 : -1;
  const [starterPlaceholderIndex, setStarterPlaceholderIndex] = useState(initialStarterIndex);
  const [homeComposerFocused, setHomeComposerFocused] = useState(false);
  const { motionSelection, motionTracking, resetSelection, restoreSelection, selectScene } =
    useMotionSelection(Boolean(active && motionTabs && !routeCtx.suppressed), starterStudio === 'motion');
  const motionTabIndex = motionTabs?.findIndex(tab => tab.scene === motionSelection.category) ?? -1;
  const [motionSweepDismissed, setMotionSweepDismissed] = useState(false);
  const motionTab = motionTabs?.[motionTabIndex];
  const defaultMotionPrompt = motionTabs && !motionTab;
  const aspectBeforeSocial = useRef<ModeComposerOptions['motionAspect'] | null>(null);
  // Keep the full list for resolving a draft's attached project when browsing other scenes.
  const activeScene = motionTab?.scene;
  const visibleStarters = useMemo(() => !motionTabs
    ? promptStarters.slice(0, 4)
    : activeScene ? promptStarters.filter(card => card.motionScene === activeScene) : [],
  [motionTabs, activeScene, promptStarters]);
  const STARTER_HAND_SEEN_KEY = 'om:starter-hand-seen';
  const [starterHandDismissed, setStarterHandDismissed] = useState(() => readStorage('local', STARTER_HAND_SEEN_KEY) === '1');
  const dismissStarterHand = useCallback(() => {
    setStarterHandDismissed(true);
    writeStorage('local', STARTER_HAND_SEEN_KEY, '1');
  }, []);
  const lastRandomPromptRef = useRef<string | null>(null);
  const showPromptSuggestions = !chat && !effectivePendingSubmission && !isRunning && !sending && !hasPendingApproval && !editingQueuedId
    && (isHomeComposer || starterStudio === 'motion' || !modeOptions.gameTemplate) && starterStudio !== 'design';
  const showPromptStarters = showPromptSuggestions && starterStudio !== 'game' && visibleStarters.length > 0;
  useEffect(() => {
    aspectBeforeSocial.current = null;
    resetSelection();
    setMotionSweepDismissed(false);
    setStarterPlaceholderIndex(initialStarterIndex);
    lastRandomPromptRef.current = null;
  }, [starterStudio, designScenarioKey, chat?.id, homeVisit, initialStarterIndex, resetSelection]);
  useEffect(() => {
    if (!active || !showPromptStarters || isHomeComposer || starterHandDismissed) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      dismissStarterHand();
      return;
    }
    const timer = window.setTimeout(dismissStarterHand, 5200);
    return () => window.clearTimeout(timer);
  }, [active, showPromptStarters, isHomeComposer, starterHandDismissed, dismissStarterHand]);
  const pauseMotionPrompts = Boolean(
    (motionTabs && (motionTab || text || inlineMentions.length || selectedStarterId))
    || (starterStudio === 'game' && (modeOptions.gameGenre || text || inlineMentions.length || selectedStarterId)),
  );
  const pauseHomePrompts = Boolean(isHomeComposer && (homeComposerFocused || text || inlineMentions.length || selectedStarterId));
  useEffect(() => {
    if (!active || !showPromptSuggestions || pauseMotionPrompts || pauseHomePrompts || placeholderPrompts.length <= 1) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const intervalMs = isHomeComposer ? 5500 : 7000;
    const timer = window.setInterval(() => {
      setStarterPlaceholderIndex(prev => (prev + 1) % placeholderPrompts.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [active, showPromptSuggestions, pauseMotionPrompts, pauseHomePrompts, isHomeComposer, placeholderPrompts.length]);
  useEffect(() => {
    if (!active || !showPromptStarters || routeCtx.suppressed) return;
    trackV2ElementViewed(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'onboarding',
        element: 'prompt',
      },
      { viewKey: `onboarding_prompt_starters:${starterStudio}`, studio: routeCtx.studio },
    );
  }, [active, showPromptStarters, starterStudio, routeCtx.suppressed, routeCtx.page, routeCtx.scene, routeCtx.studio]);
  const preserveStudioDraft = activeMode?.id === 'motion' || activeMode?.id === 'design';
  // Keep Create on its own landing page and draft. Only Send enters the game remix flow.
  const setHomeGame = useCallback((game: ReturnType<typeof gameStarterOptions>) => {
    if (game) removeSocialTemplateAttachment();
    if (!game && !modeOptionsRef.current.gameTemplate) return;
    firstSendRef.current = null; selectedRemix.current = null;
    updateModeOptions(game ?? { gameTemplate: null, gameGenre: null, gameOrientation: null }, ['gameTemplate']);
  }, [removeSocialTemplateAttachment, updateModeOptions]);
  clearStarterContextRef.current = () => { clearExampleContext(); setSelectedStarter(null); if (isHomeComposer) setHomeGame(null); };
  const applyHomeExample = useCallback((next: string, starter?: StudioPromptStarter) => {
    clearExampleContext(); removeSocialTemplateAttachment();
    setSelectedStarter(starter?.projectTemplate ? starter.id : null);
    if (isHomeComposer) setHomeGame(starter ? gameStarterOptions(starter) : null);
    applyDraftExample(next); focusModeComposer();
  }, [applyDraftExample, clearExampleContext, focusModeComposer, isHomeComposer, removeSocialTemplateAttachment, setHomeGame]);

  const captureComposerDraft = (content: ComposerSnapshot, resources: SuperAgentResourceAttachment[]): ComposerDraft => ({
    ...content,
    attachments: resources,
    hiddenInstructions: pendingHiddenInstructionsRef.current,
    contextTags: pendingContextTagsRef.current,
    modeId: activeModeId,
    modeOptions: modeOptionsRef.current,
    appliedMoneyDefaultPortrait: appliedMoneyDefaultPortraitRef.current,
    editedKeys: [...editedOptionKeys.current],
    starter: selectedStarter,
    example: exampleDraftRef.current,
  });

  const applyComposerContent = (snapshot: ComposerSnapshot, resources: SuperAgentResourceAttachment[], resetHistory: boolean) => {
    setText(snapshot.text);
    setSegments(snapshot.segments);
    setInlineMentions(snapshot.mentions);
    prevInlineKeysRef.current = new Set(snapshot.mentions.map(resourceKey));
    if (composerRef.current) {
      pendingComposerRestoreRef.current = null;
      composerRef.current.setStructuredContent(snapshot.text, snapshot.segments, resources, { resetHistory });
    } else if (currentDraftKeyRef.current && (snapshot.text || snapshot.segments.length || resources.length)) {
      pendingComposerRestoreRef.current = {
        key: currentDraftKeyRef.current,
        text: snapshot.text,
        segments: snapshot.segments,
        attachments: resources,
        resetHistory,
      };
    } else {
      pendingComposerRestoreRef.current = null;
    }
  };
  const applyComposerDraft = (snapshot: ComposerDraft, resetHistory = false, setAttachments = onAttachmentsChange) => {
    setSelectedStarter(snapshot.starter);
    exampleDraftRef.current = snapshot.example;
    attachmentsRef.current = snapshot.attachments;
    setAttachments(snapshot.attachments);
    applyComposerContent(snapshot, snapshot.attachments, resetHistory);
    pendingHiddenInstructionsRef.current = snapshot.hiddenInstructions;
    pendingContextTagsRef.current = snapshot.contextTags;
    setActiveModeId(snapshot.modeId);
    replaceModeOptions(snapshot.modeOptions);
    appliedMoneyDefaultPortraitRef.current = snapshot.appliedMoneyDefaultPortrait;
    editedOptionKeys.current = new Set(snapshot.editedKeys);
  };

  useLayoutEffect(() => {
    if (detail && !detailItem) {
      // History navigation can leave the library mounted after its dialog
      // loses the original thread. Release the library without swapping drafts.
      setDetail(null);
      detail.back();
    }
  }, [detail, detailItem]);
  const parkDraft = (draft: ComposerDraft): ParkedDraft => ({
    ...draft,
    sampleKey: autoSampleKeyRef.current,
    request: pendingDraftRequestIdRef.current,
    firstSend: firstSendRef.current,
  });
  function openDetail(item: SuperAgentResourceAttachment, back: () => void, resume?: GuestSendDraft) {
    // An upload can start after More skills opens, before a card is chosen.
    if (activeUploadIdRef.current !== null || uploading) {
      back();
      return false;
    }
    setCreationType('agent');
    // Lexical may not have committed the restored text before this layout effect.
    const snapshot = resume?.previewHome
      ? guestComposerSnapshot(resume.previewHome)
      : composerRef.current?.getSnapshot() ?? { text, segments, mentions: inlineMentions };
    const home = parkDraft(captureComposerDraft(snapshot, attachmentsRef.current));
    const saved = previewsFor(draftKey).get(resourceKey(item));
    const preview: SkillPreviewDraft = resume
      ? { ...guestComposerSnapshot(resume), attachments: (resume.attachments ?? []).filter(resource => !isSkillResource(resource)) }
      : saved && !cloudGuest ? saved : textPreview(saved?.text ?? '');
    setDetail({
      item, back, home: { ...home, uploads: uploadBatchItems }, scope: effectiveScopeKey,
      guestHome: {
        ...guestDraftInput(), returnTo: currentReturnToPath(),
        text: home.text, segments: home.segments, attachments: home.attachments,
      },
    });
    setUploadBatchItems(preview.uploads ?? []);
    applyComposerDraft({
      text: preview.text, segments: preview.segments, mentions: preview.mentions,
      attachments: [item, ...preview.attachments], modeId: null,
      modeOptions: initialModeOptions(), editedKeys: [], appliedMoneyDefaultPortrait: false, starter: null, example: null,
    }, true, setPreviewAttachments);
    return true;
  }
  function closeDetail() {
    if (!detail || submittingRef.current) return;
    const snapshot = composerRef.current?.getSnapshot() ?? { text, segments, mentions: inlineMentions };
    rememberSkillPreview(detail.item, capturePreview(snapshot, attachmentsRef.current));
    setMentionMenuOpen(false);
    setDetail(null);
    invalidatePendingUploads();
    setUploadBatchItems(detail.home.uploads ?? []);
    applyComposerDraft(detail.home, true, setWorkspaceAttachments);
    detail.back();
  }

  // Route IDs survive a round trip. Scope keys only identify a single visit.
  type DraftKey = DraftStudio | `chat:${string}` | `media:${string}`;
  const draftKey: DraftKey | null = mediaThread
    ? `media:${mediaThread.id}`
    : activeUploadChatId ? `chat:${activeUploadChatId}` : draftStudio;
  currentDraftKeyRef.current = draftKey;
  const studioDrafts = useRef(new Map<DraftKey, ParkedDraft>());
  const parkedDrafts = () => Array.from(studioDrafts.current)
    .filter(([key, draft]) => !(key.startsWith('chat:') && deletedChatIds.has(key.slice('chat:'.length))) && hasUnsentDraft(draft))
    .map(([, draft]) => draft);
  const parkedDraftsRef = useRef(parkedDrafts);
  parkedDraftsRef.current = parkedDrafts;
  const resolvedDraftAccountUserId = resolveDraftAccountUserId(draftOwner, draftAccountUserId);
  // A storage event can change the leave epoch before the account summary
  // reloads. The private scope can keep drafts parked, never unlock them.
  const identity = getPrivateSwrIdentity();
  const previewAccount = resolvedDraftAccountUserId
    ?? (!cloudGuest && draftOwner?.startsWith('cloud:') ? extractPrivateScopeUserId(identity) : null);
  const workspace = draftAccountUserId === undefined
    ? resolvedDraftAccountUserId && draftOwner
    : previewAccount && identity?.startsWith(`${previewAccount}:`) ? identity : null;
  const currentDraft = { draftKey, draftOwner, draftAccountUserId: resolvedDraftAccountUserId, previewAccount, workspace, effectiveScopeKey, attachments };
  const previousDraft = useRef(currentDraft);
  const pendingStarter = useRef<HomeStarter | null>(null);
  const applyHomeStarter = ({ mode, designModule, options }: HomeStarter) => {
    enterMode(mode, designModule, options, [
      'mode',
      ...Object.keys(options ?? {}),
      ...(designModule ? [designModule === 'image' ? 'designFormat' : 'designScenario'] : []),
    ], true);
    focusComposerAfterModeChange();
  };

  const { recoveredWorkspaceDraft, copiedRecoveredDraft, setCopiedRecoveredDraft } = useRecoveredWorkspaceDraft(resolvedDraftAccountUserId);

  // Protect unsent text & attachments across workspace switches (OPEND-8266 review #03).
  useEffect(() => {
    return registerWorkspaceSwitchDirtyCheck('super-agent-composer', () => {
      const snapshot = (composerRef.current && composerOwnerKeyRef.current === draftKey)
        ? composerRef.current.getSnapshot()
        : { text, segments, mentions: inlineMentions };
      const manualText = !active || (exampleDraftRef.current && hasUntouchedExample(snapshot, exampleDraftRef.current))
        ? ''
        : snapshot.text.trim();
      const attachmentCount = active ? attachmentsRef.current.length : 0;
      if (manualText || attachmentCount > 0) return { label: 'super-agent-composer', text: manualText, attachmentCount };
      // Switching also discards the text waiting in other conversations and studios.
      const parked = parkedDraftsRef.current()[0];
      if (parked) return { label: 'super-agent-composer', text: parked.text.trim(), attachmentCount: parked.attachments.length };
      const preview = firstPreview(activePreviews.current);
      return preview ? { label: 'super-agent-composer', text: preview.text, attachmentCount: preview.attachments.length } : null;
    });
  }, [active, text, segments, inlineMentions]);

  // Swap the single editor before paint. Read the outgoing attachment list from the
  // previous commit, since a new handoff can supply its own resources with the route.
  useLayoutEffect(() => {
    const previous = previousDraft.current;
    previousDraft.current = currentDraft;
    if (previous.effectiveScopeKey === effectiveScopeKey && previous.draftOwner === draftOwner) return;
    const drafts = studioDrafts.current;
    const starter = pendingStarter.current;
    pendingStarter.current = null;
    const readOutgoingDraftContent = (outgoingKey: DraftKey | null) => {
      if (outgoingKey && composerRef.current && composerOwnerKeyRef.current === outgoingKey) {
        return composerRef.current.getSnapshot();
      }
      if (outgoingKey && detachedComposerSnapshotRef.current?.key === outgoingKey) {
        const captured = detachedComposerSnapshotRef.current.snapshot;
        detachedComposerSnapshotRef.current = null;
        return captured;
      }
      return { text, segments, mentions: inlineMentions };
    };
    if (previous.draftOwner !== draftOwner) {
      const outgoingDetail = detail?.scope === previous.effectiveScopeKey ? detail : null;
      if (previous.workspace && workspace && previous.workspace !== workspace
        && previous.previewAccount === previewAccount) {
        if (outgoingDetail) {
          const content = readOutgoingDraftContent(previous.draftKey);
          rememberSkillPreview(outgoingDetail.item, capturePreview(content, previous.attachments), previous.draftKey);
        }
        if (firstPreview(activePreviews.current)) workspacePreviews.current.set(previous.workspace, activePreviews.current);
      } else {
        workspacePreviews.current.clear();
      }
      activePreviews.current = new Map();
      if (detailItem) detail?.back();
      setDetail(null);
      resetSelection({ discardPending: true });
      handleDraftOwnerTransition({
        previousUserId: previous.draftAccountUserId,
        nextUserId: resolvedDraftAccountUserId,
        previousOwner: previous.draftOwner,
        attachmentCount: (outgoingDetail?.home.attachments ?? previous.attachments).length,
        readManualText: () => {
          if (outgoingDetail) {
            const { home } = outgoingDetail;
            return home.example && hasUntouchedExample(home, home.example) ? '' : home.text.trim();
          }
          const content = readOutgoingDraftContent(previous.draftKey);
          return exampleDraftRef.current && hasUntouchedExample(content, exampleDraftRef.current) ? '' : content.text.trim();
        },
      });
      drafts.clear();
    } else if (previous.draftKey === draftKey) {
      detachedComposerSnapshotRef.current = null;
      if (composerRef.current) composerOwnerKeyRef.current = draftKey;
      return;
    } else if (previous.draftKey && !editingQueuedId) {
      const content = readOutgoingDraftContent(previous.draftKey);
      // A route change bypasses closeDetail. Park the underlying Create draft.
      if (detail?.scope === previous.effectiveScopeKey) {
        rememberSkillPreview(detail.item, capturePreview(content, previous.attachments), previous.draftKey);
      }
      const snapshot = detail?.scope === previous.effectiveScopeKey
        ? detail.home
        : parkDraft(captureComposerDraft(content, previous.attachments));
      if (!(previous.draftKey.startsWith('chat:') || previous.draftKey.startsWith('media:')) || hasUnsentDraft(snapshot)) drafts.set(previous.draftKey, snapshot);
    }
    detachedComposerSnapshotRef.current = null;
    composerOwnerKeyRef.current = composerRef.current ? draftKey : null;
    if (pendingComposerRestoreRef.current && pendingComposerRestoreRef.current.key !== draftKey) {
      pendingComposerRestoreRef.current = null;
    }
    const saved = draftKey ? drafts.get(draftKey) : undefined;
    if (draftKey) drafts.delete(draftKey);
    pendingGameBrief.current = null;
    pendingDraftRequestIdRef.current = null;
    firstSendRef.current = null;
    autoSampleKeyRef.current = null;
    selectedRemix.current = null;
    setMentionMenuOpen(false);
    dismissRemixGlow();
    // A fresh handoff is authoritative, and an existing conversation owns its own editor within the same owner.
    if ((!draftStudio && !saved && previous.draftOwner === draftOwner) || (draftSeed && draftSeed.id !== appliedDraftSeedRef.current)) return;
    restoredStudioRef.current = true;
    setUploadBatchItems(saved?.uploads ?? []);
    pendingDraftRequestIdRef.current = saved?.request ?? null;
    firstSendRef.current = saved?.firstSend ?? null;
    autoSampleKeyRef.current = saved?.sampleKey ?? null;
    applyComposerDraft(saved ?? {
      text: '', segments: [], mentions: [], attachments: [],
      modeId: initialResolvedMode.modeId,
      modeOptions: initialModeOptions(),
      editedKeys: [], appliedMoneyDefaultPortrait: false, starter: null, example: null,
    }, true);
    // A shortcut may add a prompt or select a module, but only in the destination draft.
    if (starter?.mode === draftStudio) applyHomeStarter(starter);
  });

  // Run after the owner swap, including when verification arrives a render
  // later. Keep any newer edits made while the account was being checked.
  useLayoutEffect(() => {
    if (!workspace || !resolvedDraftAccountUserId) return;
    const parked = workspacePreviews.current.get(workspace);
    if (!parked) return;
    for (const [editor, previews] of parked) {
      const current = activePreviews.current.get(editor);
      if (!current) {
        activePreviews.current.set(editor, previews);
        continue;
      }
      for (const [key, value] of previews) {
        if (!current.has(key)) current.set(key, value);
      }
    }
    workspacePreviews.current.delete(workspace);
  }, [draftOwner, workspace, resolvedDraftAccountUserId]);

  const fillStudioStarter = useCallback((prompt: string) => {
    if (preserveStudioDraft) applyDraftExample(prompt);
    else fillExampleDraft(prompt);
    if (motionTabs) handleApplyTemplate();
    composerRef.current?.focus();
  }, [applyDraftExample, fillExampleDraft, handleApplyTemplate, motionTabs, preserveStudioDraft]);

  const applyStarterPrompt = useCallback((starter: StudioPromptStarter, position?: number) => {
    if (sending || scaffoldingGame || submittingRef.current) return;
    entries.pick('prompt');
    if (!routeCtx.suppressed) trackV2ElementClicked({
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'onboarding',
      element: 'prompt',
      option_value: sanitizeSnakeEnum(starter.id) ?? 'other',
      ...(motionTabs && starter.projectTemplate?.kind === 'motion-template' ? { template_id: starter.projectTemplate.id } : {}),
      ...(position !== undefined ? { position } : {}),
    }, motionTabs ? motionTracking.ctx : { studio: routeCtx.studio });

    setStarterHandDismissed(true);
    if (isHomeComposer) {
      applyHomeExample(starter.prompt, starter);
      return;
    }
    const game = gameStarterOptions(starter);
    setSelectedStarter(starter.id);
    if (game) {
      updateModeOptions(game, ['gameTemplate']);
      clearExampleContext();
      applyDraftExample(starter.prompt, 'remix');
      triggerRemixAttention();
      requestAnimationFrame(focusModeComposer);
      return;
    }
    if (starter.motionOptions) updateModeOptions(starter.motionOptions);
    fillStudioStarter(starter.prompt);
  }, [applyDraftExample, applyHomeExample, clearExampleContext, fillStudioStarter, focusModeComposer,
    entries, isHomeComposer, motionTabs, motionTracking, routeCtx.page, routeCtx.scene, routeCtx.studio, routeCtx.suppressed, sending, scaffoldingGame, triggerRemixAttention, updateModeOptions]);
  const handlePickRandomStarter = useCallback(() => {
    if (sending || scaffoldingGame || submittingRef.current) return;
    const picked = pickNextRandomInspiration(randomInspirations, text, lastRandomPromptRef.current);
    if (!picked) return;
    entries.pick('random_inspiration');
    trackRandomInspirationPick({
      picked, pickedIndex: randomInspirations.indexOf(picked), starterStudio, activeModeId: activeMode?.id, isHomeComposer, routeCtx, trackingCtx: motionTabs ? motionTracking.ctx : undefined, locale, t,
    });
    setStarterHandDismissed(true);
    lastRandomPromptRef.current = picked;
    if (isHomeComposer) {
      applyHomeExample(picked);
      return;
    }
    setSelectedStarter(null);
    fillStudioStarter(picked);
  }, [activeMode?.id, applyHomeExample, fillStudioStarter, entries, isHomeComposer, locale, motionTabs, motionTracking, randomInspirations, routeCtx.page, routeCtx.scene, routeCtx.studio, routeCtx.suppressed, scaffoldingGame, sending, starterStudio, t, text]);
  const queuedMessages = chat?.queuedMessages ?? [];

  useEffect(() => {
    setEditingQueuedId(null);
  }, [chat?.id]);

  useEffect(() => {
    if (editingQueuedId && !queuedMessages.some(item => item.id === editingQueuedId)) {
      setEditingQueuedId(null);
    }
  }, [editingQueuedId, queuedMessages]);

  const hasBrowserAnnotation = attachments.some(att => att.kind === 'browser-annotation');
  const hasAttachedGameProject = attachments.some(att => att.kind === 'game-project');
  const gameBriefOptions = {
    prompt: text,
    genre: modeOptions.explicitOptionKeys?.includes('gameGenre') ? modeOptions.gameGenre : null,
    style: modeOptions.explicitOptionKeys?.includes('gameStyle') ? modeOptions.gameStyle : null,
    setting: modeOptions.explicitOptionKeys?.includes('gameSetting') ? modeOptions.gameSetting : null,
    multiplayer: false,
  };
  const gameBrief = activeMode?.id === 'game' ? composeBrief(gameBriefOptions) : '';
  const localizedGameBrief = activeMode?.id === 'game' ? buildGameBriefUserPrompt(gameBriefOptions, locale, t) : '';
  // Picking a template or new parameters after a one-click copy starts a fresh remix, so it is sendable without text.
  const copyReplacedByOptions = Boolean(
    latestRemixedGame
    && attachments.some(att => att.kind === 'game-project' && att.id === latestRemixedGame.id)
    && (modeOptions.gameTemplate || gameOptionsDifferFrom(modeOptions, latestRemixedGame)),
  );
  const gameTemplate = activeMode?.id === 'game' || isHomeComposer ? modeOptions.gameTemplate : null;
  const homeGameLabel = isHomeComposer && gameTemplate
    ? promptStarters.find(card => card.gameTemplateId === gameTemplate.id)?.label
    : undefined;
  const projectStarter = !gameTemplate && (isHomeComposer
    || (!chat && starterStudio === 'motion' && modeOptions.motionEngine === 'motion'))
    ? promptStarters.find(card => card.id === selectedStarterId && card.projectTemplate)
    : undefined;
  const motionGallery = motionTabs && typeof selectedStarter === 'object' ? selectedStarter : null;
  const starterTemplate = motionGallery
    ? { kind: 'motion-template' as const, id: motionGallery.id, title: motionGallery.title }
    : projectStarter?.projectTemplate;
  const hasGameStudioBrief = Boolean(gameTemplate)
    || (activeMode?.id === 'game' && (!hasAttachedGameProject || copyReplacedByOptions) && Boolean(gameBrief));
  // Local machine only: a Bridge or hosted runtime is not fixed by going back to the launching app.
  // The copied prompt asks for a game, so other creation modes keep the plain setup notice.
  const showHostHandoff = !cloud && Boolean(hostAppLabel(launchHostAgent))
    && (activeMode ? activeMode.id === 'game' : !chat?.messages.length || chat.intent === 'game')
    && localDirectAvailable && (!activeRuntime || activeRuntime.kind === 'local-direct');
  const cloneUrl = activeMode?.id === 'design' ? designReferenceUrl(modeOptions) : '';
  const hasMotionMedia = (motionTabs && localMotionFiles.length > 0)
    || ((isHomeComposer || motionTabs) && attachments.some(isMotionMedia));
  const hasSocialTemplate = attachments.some(att => att.kind === 'social-template');
  const hasDraft = Boolean(text.trim() || cloneUrl || hasMotionMedia || hasSocialTemplate) || inlineMentions.length > 0 || hasBrowserAnnotation || hasGameStudioBrief;
  const hasPreviewDrafts = workspacePreviews.current.size > 0 || Boolean(firstPreview(activePreviews.current));
  useUnsentContent(() => hasPreviewDrafts || uploading || activeChoiceCardDraftRef.current?.isDirty === true || hasBrowserAnnotation || localMotionFiles.length > 0
    || hasUnsentDraft(captureComposerDraft({ text, segments, mentions: inlineMentions }, attachments))
    || parkedDrafts().length > 0
    || Object.entries(readPersistedStudioDrafts<AssetDraft>()).some(([key, draft]) =>
      (key.startsWith('home-') || key.startsWith('media-')) && isUnsentAssetDraft(draft)));
  useGameDraftGuard(hasDraft || attachments.length > 0 || uploading);
  useReportKeepAliveState(Boolean(hasPreviewDrafts || scaffoldingGame || effectivePendingSubmission || uploading || attachments.length > 0 || cloneUrl || localMotionFiles.length > 0 || hasGameStudioBrief || selectedStarter || hasManualComposerDraft({ text, segments, mentions: inlineMentions }, exampleDraftRef.current) || Array.from(studioDrafts.current.values()).some(draft => draft.attachments.length > 0 || Boolean(draft.starter || draft.modeOptions.gameTemplate || designReferenceUrl(draft.modeOptions)) || hasManualComposerDraft(draft, draft.example))), onHasDraftChange);
  const waitingForBriefRuntime = Boolean(pendingGameBrief.current && selection.runtimeId !== PILOT_RUNTIME_ID);
  const mediaMode = isHomeComposer && creationType !== 'agent';
  const isInstantPreviewMode = isInstantStarterChat(chat);
  const instantStarterMatch = resolveEligibleInstantStarterMatch({
    hasChat: Boolean(chat), editingQueuedId, attachmentsCount: attachments.length, localMotionFilesCount: localMotionFiles.length,
    inlineMentionsCount: inlineMentions.length, hasBrowserAnnotation, hasGameTemplate: Boolean(modeOptions.gameTemplate),
    selectedStarterId, hasRunner: Boolean(onRunInstantStarter), exampleDraft: exampleDraftRef.current, text, studio: starterStudio, locale, t,
  });
  const signInToSend = !sessionRetry && cloudGuest && !editingQueuedId && !instantStarterMatch;
  const canSubmit = !sessionRetry && hasDraft && !signInToSend && !waitingForBriefRuntime && !sending && !effectivePendingSubmission && !uploading && !stopping && !scaffoldingGame && !hasPendingApproval && !loading && (Boolean(editingQueuedId) || Boolean(instantStarterMatch) || isInstantPreviewMode || runnableEngines.length > 0);
  const [startingSignIn, setStartingSignIn] = useState(false);
  const cloudGuestRef = useRef(cloudGuest); cloudGuestRef.current = cloudGuest;
  const guestSignInIntentRef = useRef<string | null>(null);
  const trackSend = (method: 'send_button' | 'send_enter') => {
    if (!canSubmit && !(signInToSend && hasDraft && !startingSignIn)) return;
    entries.send(method, modeOptions.designFormat === 'image' ? 'image' : modeOptions.designScenario ?? 'prototype');
    if (showMotionMedia && canSubmit && !submittingRef.current) return motionTracking.submit(Boolean(hasMotionMedia));
  };
  const guestDraftIdentity = chat?.messages.length && !isInstantPreviewMode ? '' : JSON.stringify([
    effectiveScopeKey, text, activeMode?.id, modeOptions, selectedStarter, starterTemplate?.id, cloneUrl, permissionMode,
    attachments, inlineMentions, localMotionFiles.map(file => [file.name, file.size, file.lastModified]),
  ]);
  const guestDraftIdentityRef = useRef(guestDraftIdentity); guestDraftIdentityRef.current = guestDraftIdentity;
  const awaitingCloudIdentity = getCachedCloudDisklessMode() && !cloudGuest && !getPrivateSwrIdentity();
  const guestDraftInput = (): GuestSendDraftBuildInput => ({
    text, segments, attachments, exampleText: exampleDraftRef.current?.text, gameTemplate, templateAttachment: findSocialTemplateAttachment(attachments), projectStarterId: projectStarter?.id,
    hasLocalMotionFiles: localMotionFiles.length > 0,
    motionGallery, motionSelection: motionTabs ? motionSelection : undefined, modeId: activeMode?.id ?? null, modeOptions,
    appliedMoneyDefaultPortrait: appliedMoneyDefaultPortraitRef.current, cloneUrl,
  });
  // Only an explicit preview send can carry its fixed skill. All other redirects
  // and reloads restore Create with the unsent preview text parked separately.
  const guestWorkspaceDraftInput = (sendingPreview = false): GuestSendDraftBuildInput => {
    if (!detailItem && draftStudio !== 'create' && (!isHomeComposer || activeUploadChatId)) return guestDraftInput();
    const pending = new Map(previewsFor('create'));
    if (detailItem) {
      // The current send carries its own text. Only park the other skills alongside it.
      if (sendingPreview || !text) pending.delete(resourceKey(detailItem));
      else pending.set(resourceKey(detailItem), textPreview(text));
    }
    // A successful preview can clear its editor before the route switches to the
    // new chat. The outgoing Create slot must back up the brief parked underneath.
    const parked = draftStudio === 'create' ? studioDrafts.current.get('create')?.guestHome : undefined;
    const content = detailItem && detail && !sendingPreview ? detail.guestHome : parked ?? guestDraftInput();
    return { ...content, skillPreviews: previewTexts(pending) };
  };
  const { startAutoSend, clearPendingAutoSend, onGuestDraftRestored, saveRemainingGuestDraft, approvedSendId, verifyingLogin } = useGuestSendDraftLifecycle({
    active: active && !mediaThread, cloudGuest, awaitingCloudIdentity, hasMessages: Boolean(chat?.messages.length), draftStudio,
    canSubmit, submittingRef, identity: guestDraftIdentity, activeModeId: activeMode?.id, gameTemplateId: modeOptionsRef.current.gameTemplate?.id,
    routeCtx, getPageHideSnapshot: () => buildGuestSendDraftSnapshot(guestWorkspaceDraftInput()),
    onAutoSubmit: () => handleSubmitRef.current(),
  });
  const pickerStudioId = resolvePickerStudioId(requestedMode, chat);
  const applyRestoredGuestDraft = (saved: GuestSendDraft) => {
    const restoredHidden = saved.hiddenInstructions?.trim();
    if (restoredHidden) pendingHiddenInstructionsRef.current = restoredHidden;
    pendingHiddenDraftRef.current = restoredHidden ? { text: saved.text, supportsChoiceCard: saved.supportsChoiceCard === true } : undefined;
    if (saved.modeId === 'motion' && !(saved.gameTemplate && !saved.gameTemplate.multiplayer)) restoreSelection(saved.motionSelection);
    restoreSavedGuestDraft(saved, {
      isHomeComposer, replaceModeOptions, setAppliedMoneyDefaultPortrait: v => { appliedMoneyDefaultPortraitRef.current = v; },
      setActiveModeId, updateModeOptions, clearFirstSend: () => { firstSendRef.current = null; },
      setSelectedRemix: p => { selectedRemix.current = gameRemixIntent(p); }, setSelectedStarter,
      currentAttachments: attachmentsRef.current, resourceKey, keepLatestDesignTemplate, maxTurnAttachments: MAX_TURN_ATTACHMENTS,
      onAttachmentsChange: items => {
        // The editor can report restored mentions before the attachment state renders.
        attachmentsRef.current = items;
        onAttachmentsChange(items);
      },
      getGameRemixPrompt, fillExampleDraft, setPlainDraftText: value => {
        const snapshot = guestComposerSnapshot(saved);
        if (snapshot.mentions.length) applyComposerContent(snapshot, snapshot.mentions, true);
        else { setText(value); composerRef.current?.setPlainText(value); }
      },
    });
  };
  async function startSignInToSend({ pickerEntryId, instantHandoffOverride }: { pickerEntryId?: string; instantHandoffOverride?: InstantStarterHandoff } = {}) {
    const signInCtx = resolveInstantSignInContext({
      pickerEntryId, pickerStudioId, instantHandoffOverride, isInstantPreviewMode, onResolveInstantHandoff,
      activeChoiceCardDraft: activeChoiceCardDraftRef.current, text, gameTemplate, activeModeId: activeMode?.id ?? null,
      modeOptions, designScenarioOptionsPatch, newTrackingId,
    });
    const { resolvedInstantHandoff, instantTracking, hookId, entryId, studioId, modalAttribution } = signInCtx;
    const signIn = prepareComposerSignIn(routeCtx, signInCtx);
    const shouldAutoSend = !pickerEntryId && !resolvedInstantHandoff && hasDraft;
    const home = shouldAutoSend && detail && detailItem ? buildGuestSendDraftSnapshot(detail.guestHome) : null;
    if (home && detailItem) rememberSkillPreview(detailItem, textPreview(text));
    const { draft, hasSavedDraft, serializedDraft } = buildInstantSignInDraftSnapshot({
      signInCtx, attachments, projectStarterId: projectStarter?.id, motionGallery, motionSelection: motionTabs ? motionSelection : undefined,
      appliedMoneyDefaultPortrait: appliedMoneyDefaultPortraitRef.current, cloneUrl,
      shouldAutoSend, buildFallbackSnapshot: options => buildGuestSendDraftSnapshot({
        ...guestWorkspaceDraftInput(Boolean(home)), ...options, previewHome: home?.draft,
      }),
    });
    const saveRedirectDraft = () => saveGuestSendDraft(hasSavedDraft, serializedDraft);
    const confirm = shouldAutoSend ? startAutoSend(entryId) : null;
    saveRedirectDraft();
    if (signIn.useHost) {
      guestSignInIntentRef.current = entryId;
      const isCurrentDraft = () => mountedRef.current && activeRef.current && guestSignInIntentRef.current === entryId && guestDraftIdentityRef.current === guestDraftIdentity;
      openEntitlementModal({
        mode: 'guest', hookId, entryId, returnTo: currentReturnToPath(),
        ...signIn.request,
        ...(modalAttribution ? { attribution: modalAttribution } : {}),
        onBeforeAuthRedirect: () => { if (isCurrentDraft()) saveRedirectDraft(); },
        ...(resolvedInstantHandoff ? {
          onAuthSuccess: () => {
            if (!isCurrentDraft()) return;
            guestSignInIntentRef.current = null;
            if (cloudGuestRef.current) { saveRedirectDraft(); return; }
            clearMatchingGuestSendDraft(serializedDraft);
            applyRestoredGuestDraft(draft);
          },
        } : confirm ? {
          onAuthSuccess: () => {
            if (!isCurrentDraft()) return;
            guestSignInIntentRef.current = null; clearMatchingGuestSendDraft(serializedDraft); confirm();
          },
        } : pickerEntryId ? pickerAuthSuccessHandler(entryId, guestSignInIntentRef, cloudGuestRef, () => clearMatchingGuestSendDraft(serializedDraft)) : {}),
        onAuthCancel: () => {
          if (guestSignInIntentRef.current === entryId) guestSignInIntentRef.current = null;
          clearStagedGuestFilesRef.current(); clearPendingAutoSend(entryId); clearMatchingGuestSendDraft(serializedDraft);
        },
      }, signIn.options);
      return;
    }
    setStartingSignIn(true);
    try {
      await startAccountLogin({ hookId, entryId, ...(studioId ? { studioId } : {}), ...(instantTracking?.workType && instantTracking.workType !== 'none' ? { workType: instantTracking.workType } : {}) });
    } catch {
      const message = t('Could not update account');
      if (onNotify) onNotify(message, 'error'); else onError(message);
    } finally {
      setStartingSignIn(false);
    }
  }

  // Coding turns run without OpenMotion media tools on every engine, so the media hint does not apply.
  const codingConversation = activeMode?.id === 'coding' || chat?.intent === 'coding';

  const engineChoices = useMemo(() => {
    if (activeRuntime?.kind === 'remote-service' || cloud) {
      if (effectiveAgents.length === 0) {
        return [{
          id: PILOT_AGENT_ID as SuperAgentEngine,
          label: t('Cloud models'),
          agent: undefined as LocalAgent | undefined,
          ready: false,
        }];
      }
      return effectiveAgents.map(agent => ({
        id: agent.id as SuperAgentEngine,
        label: agent.label,
        agent: agent as LocalAgent | undefined,
        ready: Boolean(runtimeOnline && agent.installed && agent.auth !== 'signed-out'),
      }));
    }
    const installed = effectiveAgents.filter(item => item.installed || item.id === selection.engine);
    const list = installed.length > 0
      ? installed
      : effectiveAgents.filter(item => item.id === 'codex' || item.id === 'claude');
    if (list.length === 0) {
      return [
        { id: 'codex', label: 'Codex', agent: undefined as LocalAgent | undefined, ready: false },
        { id: 'claude', label: 'Claude Code', agent: undefined as LocalAgent | undefined, ready: false },
      ];
    }
    return list.map(agent => ({
      id: agent.id as SuperAgentEngine,
      label: agent.label,
      agent: agent as LocalAgent | undefined,
      ready: Boolean(runtimeOnline && agent.installed && agent.auth !== 'signed-out'),
    }));
  }, [activeRuntime?.kind, cloud, effectiveAgents, runtimeOnline, selection.engine, t]);

  const browsingChoice = engineChoices.find(item => item.id === browsingEngine) ?? engineChoices[0];

  // Proactively prewarm installed un-inspected local agents (e.g. Antigravity, Codex, Claude)
  // in the background when Super Agent becomes active so switching agents in the picker is instant.
  useEffect(() => {
    if (!active) return;
    if (activeRuntime?.kind === 'remote-service') return;
    if (activeRuntime?.kind === 'local-bridge' && activeRuntime.status !== 'online') return;
    const runtimeKey = activeRuntime?.id ?? 'local';
    const candidates = engineChoices
      .map(item => item.agent)
      .filter((agent): agent is LocalAgent => Boolean(
        agent
        && agent.installed
        && !agent.checkedAt
        && agent.models.length === 0
        && !inspectedEnginesRef.current.has(`${runtimeKey}:${agent.id}`),
      ))
      .slice(0, 4);
    if (!candidates.length) return;
    let cancelled = false;
    for (const target of candidates) {
      inspectedEnginesRef.current.add(`${runtimeKey}:${target.id}`);
      const req = activeRuntime?.kind === 'local-bridge'
        ? inspectBridgeAgent(activeRuntime.id, target.id).then(() => { if (!cancelled) notifyRuntimesChanged(); })
        : gatewayRequest(`settings/agents/${target.id}/inspect`, 'POST', {}).then(() => { if (!cancelled) notifyAgentsChanged(); });
      void req.catch(() => { /* keep fallback default option */ });
    }
    return () => {
      cancelled = true;
    };
  }, [active, activeRuntime?.id, activeRuntime?.kind, activeRuntime?.status, engineChoices]);

  useEffect(() => {
    if (!modelMenuOpen) return;
    if (activeRuntime?.kind === 'remote-service') return;
    if (activeRuntime?.kind === 'local-bridge' && activeRuntime.status !== 'online') return;
    const target = browsingChoice?.agent;
    const inspectKey = `${activeRuntime?.id ?? 'local'}:${browsingChoice?.id ?? ''}`;
    if (!target?.installed || target.checkedAt || target.models.length > 0 || inspectedEnginesRef.current.has(inspectKey)) {
      return;
    }
    inspectedEnginesRef.current.add(inspectKey);
    setInspectingEngine(browsingChoice.id);
    let cancelled = false;
    const req = activeRuntime?.kind === 'local-bridge'
      ? inspectBridgeAgent(activeRuntime.id, target.id).then(() => { if (!cancelled) notifyRuntimesChanged(); })
      : gatewayRequest(`settings/agents/${target.id}/inspect`, 'POST', {}).then(() => { if (!cancelled) notifyAgentsChanged(); });
    void req
      .catch(() => { /* keep fallback default option */ })
      .finally(() => {
        if (!cancelled) setInspectingEngine(current => (current === browsingChoice.id ? null : current));
      });
    return () => {
      cancelled = true;
    };
  }, [modelMenuOpen, activeRuntime?.id, activeRuntime?.kind, activeRuntime?.status, browsingChoice?.id, browsingChoice?.agent]);

  useEffect(() => {
    if (!active) return;
    const newVisit = homeVisit !== previousHomeVisit.current;
    const priorMode = previousRequestedMode.current;
    const wasExplicit = previousModeExplicit.current;
    previousHomeVisit.current = homeVisit;
    previousRequestedMode.current = requestedMode;
    previousModeExplicit.current = requestedModeExplicit;
    // Restored drafts already carry a module, template and explicit options.
    if (restoredStudioRef.current) return;
    if (newVisit) {
      // A new visit resets in-component mode/template state to match the requested route mode.
      invalidatePendingUploads();
      firstSendRef.current = null;
      if (!seededThisCommitRef.current) {
        pendingDraftRequestIdRef.current = null;
        pendingGameBrief.current = null;
        pendingContextTagsRef.current = undefined;
        resetModeOptions();
        enterMode(requestedMode, requestedDesignModule, undefined, requestedModeExplicit ? ['mode'] : []);
      }
    } else if (requestedMode && !chat?.messages.length && !(seededThisCommitRef.current && draftSeed?.mode)) {
      const changedRouteMode = priorMode !== requestedMode
        && activeModeId !== resolveCreationModeEntry(requestedMode, requestedDesignModule).modeId;
      if (changedRouteMode || (wasExplicit && !requestedModeExplicit)) {
        resetModeOptions();
        pendingContextTagsRef.current = undefined;
      }
      enterMode(requestedMode, requestedDesignModule, undefined, requestedModeExplicit ? ['mode'] : []);
    } else if (!requestedMode && priorMode && !chat?.id && !draftSeed?.mode) {
      setSelectedStarter(null);
      setActiveModeId(null);
      pendingContextTagsRef.current = undefined;
      resetModeOptions();
    }
  }, [active, homeVisit, requestedMode, requestedModeExplicit, requestedDesignModule, chat?.id, chat?.messages.length, draftSeed?.mode, enterMode, invalidatePendingUploads, resetModeOptions]);

  useEffect(() => {
    const prevId = prevChatIdRef.current;
    prevChatIdRef.current = chat?.id;
    setRenaming(false);
    // The retained editor can already have opened a menu during the initial mount.
    if (prevId !== chat?.id) setMentionMenuOpen(false);
    setEditingQueuedId(null);
    if (restoredStudioRef.current || (prevId && !chat && draftStudio)) return;
    if (prevId && prevId !== chat?.id && !seededThisCommitRef.current) {
      setText('');
      setSegments([]);
      setInlineMentions([]);
      prevInlineKeysRef.current = new Set();
      pendingComposerRestoreRef.current = null;
      composerRef.current?.clear();
    }
    if (requestedMode && !chat?.messages.length && !(seededThisCommitRef.current && draftSeed?.mode)) {
      enterMode(requestedMode, requestedDesignModule, undefined, requestedModeExplicit ? ['mode'] : []);
    } else if (
      (Boolean(prevId) || Boolean(chat?.messages.length))
      && (!draftSeed || appliedDraftSeedRef.current !== draftSeed.id || !draftSeed.mode)
    ) {
      setSelectedStarter(null);
      setActiveModeId(null);
      pendingHiddenInstructionsRef.current = undefined;
      pendingContextTagsRef.current = undefined;
      resetModeOptions();
    }
    followRef.current = true;
  }, [chat?.id]);

  // The remix panel's "make it mine" just made a copy: it replaces a template staged by 做同款, so the next
  // send edits that copy (with its theme and numbers) instead of starting another remix from the template.
  const clearedForCopyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!latestRemixedGame || clearedForCopyRef.current === latestRemixedGame.id) return;
    clearedForCopyRef.current = latestRemixedGame.id;
    if (!modeOptionsRef.current.gameTemplate) return;
    updateModeOptions({ gameTemplate: null });
    // Clear the template prompt only if the player has left it untouched.
    setGameExampleDraft('');
    dismissRemixGlow();
  }, [dismissRemixGlow, latestRemixedGame, setGameExampleDraft, updateModeOptions]);

  const appliedGameTemplateSeedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!gameTemplateSeed || appliedGameTemplateSeedRef.current === gameTemplateSeed.id) return;
    appliedGameTemplateSeedRef.current = gameTemplateSeed.id;
    const picked = gameTemplateSeed.game;
    if (picked.multiplayer) return;
    setActiveModeId('game');
    updateModeOptions({ gameTemplate: picked }, ['gameTemplate']);
    if (!chat?.messages.length) {
      firstSendRef.current = null;
      selectedRemix.current = gameRemixIntent(picked);
    }
    prepareGameRemix(picked);
    triggerRemixAttention();
    requestAnimationFrame(() => {
      focusModeComposer();
      if (!dockRef.current) composerShellRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    });
  }, [gameTemplateSeed, chat?.messages.length, focusModeComposer, prepareGameRemix, triggerRemixAttention, updateModeOptions]);
  useEffect(() => {
    seededThisCommitRef.current = false;
    restoredStudioRef.current = false;
  });

  // Restoring a draft is independent of the login permission checked at submit time.
  // A studio switch first swaps the editor's content; look for that studio's draft after it settles.
  const [settledStudio, setSettledStudio] = useState(draftStudio);
  const [resumePreview, setResumePreview] = useState<GuestSendDraft | null>(null);
  // Restore Create first so the normal detail flow can park its text and template together.
  useLayoutEffect(() => {
    if (!resumePreview) return;
    setResumePreview(null);
    const skill = resumePreview.attachments?.find(isSkillResource);
    if (!active || !isHomeComposer || !skill || !approvedSendId(resumePreview)) return;
    if (openDetail(skill, () => {}, resumePreview)) onGuestDraftRestored(resumePreview);
  }, [resumePreview]);
  useEffect(() => setSettledStudio(draftStudio), [draftStudio]);
  useEffect(() => {
    if (!active || settledStudio !== draftStudio || awaitingCloudIdentity || verifyingLogin || isInstantPreviewMode) return;
    if (cloudGuest && guestSignInIntentRef.current) return;
    const saved = consumeGuestSendDraft();
    if (!saved) return;
    // Preserve live editor on in-place sign-in so a stale draft never overwrites active input.
    const liveSnap = composerRef.current?.getSnapshot();
    const hasLiveDraft = Boolean(
      liveSnap?.text.trim() || liveSnap?.mentions.length || attachmentsRef.current.length || modeOptionsRef.current.gameTemplate
      || editedOptionKeys.current.size || selectedStarterId || (activeMode?.id === 'design' && designReferenceUrl(modeOptionsRef.current)),
    );
    if (chat?.messages.length || draftSeed || gameTemplateSeed || hasLiveDraft || (gameDraftReady && hasDraft)) return;
    const original = saved.previewHome ?? saved;
    const skill = saved.previewHome && saved.attachments?.find(isSkillResource);
    for (const preview of saved.skillPreviews ?? []) previewsFor('create').set(preview.skillKey, textPreview(preview.text));
    if (skill) rememberSkillPreview(skill, textPreview(saved.text));
    applyRestoredGuestDraft(original);
    if (saved.previewHome && approvedSendId(saved)) setResumePreview(saved);
    else onGuestDraftRestored(original);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- embedded sign-in changes guest state without remounting
  }, [active, draftStudio, settledStudio, cloudGuest, awaitingCloudIdentity, verifyingLogin, gameDraftReady, isInstantPreviewMode]);

  const isExplicitProjectTemplate = (item: SuperAgentResourceAttachment) =>
    item.kind === 'design-template' || item.kind === 'motion-template' || item.kind === 'social-template';

  const clearStarterForTemplate = useCallback((items: readonly SuperAgentResourceAttachment[]) => {
    if (!items.some(isExplicitProjectTemplate)) return;
    if (isHomeComposer || starterStudio === 'motion') setSelectedStarter(null);
    if (isHomeComposer) setHomeGame(null);
  }, [isHomeComposer, starterStudio, setHomeGame]);

  const updatePickedResources = useCallback((items: SuperAgentResourceAttachment[]) => {
    // Replace before enforcing the limit so a full tray can still switch templates.
    const singleDesignTemplate = activeModeId === 'design' || isHomeComposer;
    const selected = singleDesignTemplate ? keepLatestDesignTemplate(items) : items;
    const next = (detailItem ? [detailItem, ...selected.filter(item => !isSkillResource(item))] : selected).slice(0, MAX_TURN_ATTACHMENTS);
    if (singleDesignTemplate) {
      // An old inline template would otherwise be added back by the editor on Send.
      for (const mention of composerRef.current?.getSnapshot().mentions ?? []) {
        if (mention.kind === 'design-template' && !next.some(item => resourceKey(item) === resourceKey(mention))) {
          composerRef.current?.removeMentionByKey(resourceKey(mention));
        }
      }
    }
    attachmentsRef.current = next;
    onAttachmentsChange(next);
    return next;
  }, [activeModeId, isHomeComposer, onAttachmentsChange, detailItem]);

  const handoff = useContext(ComposerHandoff);
  const handleComposerSnapshotChange = useCallback(
    (snap: ComposerSnapshot) => {
      if (exampleDraftRef.current && !hasUntouchedExample(snap, exampleDraftRef.current)) {
        exampleDraftRef.current = null;
      }
      if (handoff && !handoff.consumed && handoff.submit !== snap.text) handoff.submit = null;
      entries.recordEdit.current?.(Boolean(snap.text.trim()));
      if (pendingHiddenDraftRef.current && snap.text !== pendingHiddenDraftRef.current.text) {
        pendingHiddenInstructionsRef.current = undefined;
        pendingHiddenDraftRef.current = undefined;
      }
      setText(snap.text);
      setSegments(snap.segments);
      setInlineMentions(snap.mentions);

      const nextKeys = new Set(snap.mentions.map(resourceKey));
      const removed = new Set<string>();
      for (const k of prevInlineKeysRef.current) {
        if (!nextKeys.has(k)) removed.add(k);
      }
      prevInlineKeysRef.current = nextKeys;

      const currentAtts = attachmentsRef.current;
      const existingKeys = new Set(currentAtts.map(resourceKey));
      const added = snap.mentions.filter(item => !existingKeys.has(resourceKey(item)));
      if (removed.size > 0 || added.length > 0) {
        clearStarterForTemplate(added);
        const filtered = currentAtts.filter(item => !removed.has(resourceKey(item)));
        updatePickedResources([...filtered, ...added]);
      }
    },
    [clearStarterForTemplate, entries, handoff, updatePickedResources],
  );

  const handleComposerTriggerChange = useCallback((trig: ComposerMentionTrigger) => {
    if (trig?.active) {
      setMentionQuery(trig.query);
      setMentionMenuSource(trig.kind);
      setMentionMenuOpen(prev => {
        if (!prev) setMentionCategory('all');
        return true;
      });
    } else if (
      mentionMenuOpenRef.current
      && (mentionMenuSourceRef.current === 'at' || mentionMenuSourceRef.current === 'slash')
    ) {
      setMentionMenuOpen(false);
    }
  }, []);

  const dismissMentionMenu = useCallback(() => {
    if (mentionMenuSourceRef.current === 'at' || mentionMenuSourceRef.current === 'slash') {
      composerRef.current?.clearTrigger();
    }
    setMentionMenuOpen(false);
    setMentionQuery('');
  }, []);

  const warnAttachmentLimit = useCallback(() => {
    const message = t('Limit of {max} files reached', { max: MAX_TURN_ATTACHMENTS });
    if (onNotify) onNotify(message, 'error'); else onError(message);
  }, [onError, onNotify, t]);

  const handleSelectMentionItem = useCallback(
    (item: SuperAgentResourceAttachment) => {
      if (detailItem && isSkillResource(item)) return;
      const singleSkill = isHomeComposer && isSkillResource(item);
      const retained = singleSkill ? attachmentsRef.current.filter(existing => !isSkillResource(existing)) : attachmentsRef.current;
      const key = resourceKey(item);
      const alreadyPicked = retained.some(existing => resourceKey(existing) === key);
      if (isSkillResource(item) && !alreadyPicked && retained.length >= MAX_TURN_ATTACHMENTS) {
        dismissMentionMenu();
        warnAttachmentLimit();
        requestAnimationFrame(() => composerRef.current?.focus());
        return;
      }
      clearStarterForTemplate([item]);
      const replaceTrigger = mentionMenuSourceRef.current === 'at';
      composerRef.current?.insertMention(item, { replaceTrigger, singleSkill });
      if (!alreadyPicked) updatePickedResources([...retained, item]);
      if (item.kind === 'motion-template') {
        if (activeModeId === 'motion') updateModeOptions({ motionEngine: 'motion' });
        else if (activeModeId === 'media') updateModeOptions({ mediaSubMode: 'motion' });
      }
      setMentionMenuOpen(false);
      setMentionQuery('');
      requestAnimationFrame(() => composerRef.current?.focus());
    },
    [detailItem, isHomeComposer, clearStarterForTemplate, updatePickedResources, activeModeId, updateModeOptions, dismissMentionMenu, warnAttachmentLimit],
  );

  const homeSkills = useHomeSkills({
    scope: JSON.stringify([draftOwner, effectiveScopeKey]),
    onDetail: openDetail,
    selectedId: attachments.find(isSkillResource)?.id,
    disabled: uploading || loading || hasPendingApproval,
    onSelect: item => {
      setCreationType('agent');
      mentionMenuSourceRef.current = 'plus';
      setMentionMenuSource('plus');
      handleSelectMentionItem(item);
    },
  });

  const changeSkillsOpen = (next: boolean) => {
    if (next) {
      setMentionMenuOpen(false);
      setMentionMenuSource('plus');
    }
    setSkillsOpen(next);
  };

  const handleMenuKey = useCallback((action: 'up' | 'down' | 'confirm' | 'escape') => {
    if (action === 'up') mentionMenuRef.current?.move(-1);
    else if (action === 'down') mentionMenuRef.current?.move(1);
    else if (action === 'confirm') mentionMenuRef.current?.confirm();
    else if (action === 'escape') {
      setMentionMenuOpen(false);
      composerRef.current?.focus();
    }
  }, []);

  const toggleResourceAttachment = (item: SuperAgentResourceAttachment) => {
    const key = resourceKey(item);
    const current = attachmentsRef.current;
    const exists = current.some(existing => resourceKey(existing) === key);
    if (exists) {
      updatePickedResources(current.filter(existing => resourceKey(existing) !== key));
      return false;
    }
    if (!updatePickedResources([...current, item]).includes(item)) return false;
    clearStarterForTemplate([item]);
    if (item.kind === 'motion-template') {
      if (activeModeId === 'motion') updateModeOptions({ motionEngine: 'motion' });
      else if (activeModeId === 'media') updateModeOptions({ mediaSubMode: 'motion' });
    }
    return true;
  };

  const scrollTimelineToBottom = useCallback(() => {
    if (followRef.current && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, []);

  const scrollApprovalToBottom = useCallback(() => {
    followRef.current = true;
    window.requestAnimationFrame(() => {
      if (listRef.current) {
        listRef.current.scrollTop = listRef.current.scrollHeight;
      }
    });
  }, []);

  useEffect(() => {
    if (chat?.id || loading || effectivePendingSubmission || hasPendingApproval) {
      void LazyExecutionTimeline.preload().catch(() => {
        // fail-open: timeline chunk retries on render
      });
    }
  }, [chat?.id, loading, effectivePendingSubmission, hasPendingApproval]);

  useEffect(() => {
    const hasTimeline = Boolean(chat?.messages.length || chat?.approvals.length || effectivePendingSubmission);
    if (hasTimeline) scrollTimelineToBottom();
  }, [chat?.updatedAt, chat?.messages.length, chat?.approvals.length, effectivePendingSubmission, scrollTimelineToBottom]);

  useEffect(() => {
    if (!approvalKey) return;
    followRef.current = true;
    const raf = window.requestAnimationFrame(() => {
      if (listRef.current) {
        listRef.current.scrollTop = listRef.current.scrollHeight;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [approvalKey]);

  useEffect(() => {
    if (!chat?.messages.length && !effectivePendingSubmission && listRef.current) {
      listRef.current.scrollTop = 0;
    }
  }, [activeModeId, chat?.id, chat?.messages.length, effectivePendingSubmission]);

  const focusComposerAfterModeChange = useCallback(() => {
    requestAnimationFrame(() => composerRef.current?.focus());
  }, []);

  const exitActiveMode = useCallback(() => {
    sampleAttachSeqRef.current += 1;
    sampleUploadAbortRef.current?.abort();
    sampleUploadAbortRef.current = null;
    autoSampleKeyRef.current = null;
    pendingSampleUploadRef.current = null;
    setSelectedStarter(null);
    setActiveModeId(null);
    resetModeOptions();
    pendingContextTagsRef.current = undefined;
    if (requestedMode) onChangeRequestedMode?.(null);
    focusComposerAfterModeChange();
  }, [requestedMode, onChangeRequestedMode, resetModeOptions, focusComposerAfterModeChange]);

  const applyPickedPromptMeta = useCallback((meta?: PickPromptMeta) => {
    const seq = ++sampleAttachSeqRef.current;
    if (meta?.optionsPatch) {
      updateModeOptions(meta.optionsPatch);
    }
    if (meta?.clearGameAttachments && attachmentsRef.current.some(att => att.kind === 'game-project')) {
      const next = attachmentsRef.current.filter(att => att.kind !== 'game-project');
      attachmentsRef.current = next;
      onAttachmentsChange(next);
    }
    const prevAutoKey = autoSampleKeyRef.current;
    const ref = meta?.referenceImage ?? null;
    if (!ref) {
      sampleUploadAbortRef.current?.abort();
      sampleUploadAbortRef.current = null;
      pendingSampleUploadRef.current = null;
      if (prevAutoKey && attachmentsRef.current.some(att => resourceKey(att) === prevAutoKey)) {
        const next = attachmentsRef.current.filter(att => resourceKey(att) !== prevAutoKey);
        attachmentsRef.current = next;
        onAttachmentsChange(next);
      }
      autoSampleKeyRef.current = null;
      return;
    }

    const inferSampleMime = (filename: string) => {
      const lower = filename.toLowerCase();
      if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
      if (lower.endsWith('.webp')) return 'image/webp';
      return 'image/png';
    };

    const attachUploaded = (uploaded: SuperAgentResourceAttachment) => {
      if (seq !== sampleAttachSeqRef.current) return;
      const nextKey = resourceKey(uploaded);
      const base = prevAutoKey && prevAutoKey !== nextKey
        ? attachmentsRef.current.filter(att => resourceKey(att) !== prevAutoKey)
        : [...attachmentsRef.current];
      if (!base.some(att => resourceKey(att) === nextKey)) {
        base.push(uploaded);
      }
      const capped = base.slice(0, 30);
      autoSampleKeyRef.current = nextKey;
      attachmentsRef.current = capped;
      onAttachmentsChange(capped);
    };

    const sampleChatId = activeUploadChatIdRef.current;
    const sampleCacheKey = `${sampleChatId ?? ''}\0${ref.url}`;
    const cached = sampleReferenceCacheRef.current.get(sampleCacheKey);
    if (cached) {
      pendingSampleUploadRef.current = null;
      attachUploaded(cached);
      return;
    }

    sampleUploadAbortRef.current?.abort();
    const sampleController = new AbortController();
    sampleUploadAbortRef.current = sampleController;
    const uploadTask = (async () => {
      try {
        let res = await gameFetch(ref.url, { signal: sampleController.signal }).catch(() => null);
        if ((!res || !res.ok) && ref.fallbackUrl) {
          res = await gameFetch(ref.fallbackUrl, { signal: sampleController.signal }).catch(() => null);
        }
        if (!res || !res.ok) {
          throw new Error(`HTTP ${res?.status ?? 0}`);
        }
        const blob = await res.blob();
        if (!blob.size) throw new Error('Reference sample image was empty');
        const mime = blob.type && blob.type !== 'application/octet-stream' ? blob.type : inferSampleMime(ref.filename);
        const file = new File([blob], ref.filename, { type: mime });
        const uploaded = await uploadSuperAgentFile(file, undefined, {
          chatId: sampleChatId,
          signal: sampleController.signal,
        });
        const titled: SuperAgentResourceAttachment = ref.title
          ? { ...uploaded, title: uploaded.title || ref.title }
          : uploaded;
        if (seq !== sampleAttachSeqRef.current) return;
        sampleReferenceCacheRef.current.set(sampleCacheKey, titled);
        attachUploaded(titled);
        if (titled.kind === 'asset') onResourcesUploaded?.();
      } catch (error) {
        if (seq !== sampleAttachSeqRef.current) return;
        onError(error instanceof Error ? error.message : t('Could not attach reference sample'));
      } finally {
        if (sampleUploadAbortRef.current === sampleController) {
          sampleUploadAbortRef.current = null;
        }
        if (seq === sampleAttachSeqRef.current) {
          pendingSampleUploadRef.current = null;
        }
      }
    })();
    pendingSampleUploadRef.current = uploadTask;
  }, [onAttachmentsChange, onError, onResourcesUploaded, t, updateModeOptions]);

  const switchActiveMode = (value: string) => {
    const mode = findSuperAgentMode(value);
    if (!mode) return;
    if (activeModeId !== mode.id) {
      setSelectedStarter(null);
      resetModeOptions();
      pendingContextTagsRef.current = undefined;
    }
    updateModeOptions({}, ['mode']);
    setActiveModeId(mode.id);
    onChangeRequestedMode?.(mode.id);
    focusComposerAfterModeChange();
  };

  const handleStartEditQueued = (item: SuperAgentQueuedMessage) => {
    setEditingQueuedId(item.id);
    setText(item.text);
    setSegments(item.segments ?? []);
    const itemAtts = item.attachments ? [...item.attachments] : [];
    onAttachmentsChange(itemAtts);
    const mentionKeys = new Set(
      (item.segments ?? []).filter(seg => seg.type === 'mention').map(seg => seg.attachmentKey),
    );
    const matchedInline = itemAtts.filter(att => mentionKeys.has(resourceKey(att)));
    setInlineMentions(matchedInline);
    prevInlineKeysRef.current = new Set(matchedInline.map(resourceKey));
    composerRef.current?.setStructuredContent(item.text, item.segments, itemAtts);
    resetModeOptions();
    pendingHiddenInstructionsRef.current = item.hiddenInstructions;
    pendingContextTagsRef.current = item.contextTags;
    if (item.mode && findSuperAgentMode(item.mode)) {
      setActiveModeId(item.mode);
      if (item.workingDir) {
        updateModeOptions({ codingWorkdir: item.workingDir });
      }
    } else {
      setActiveModeId(null);
    }
    requestAnimationFrame(() => composerRef.current?.focus());
  };

  const handleCancelEditQueued = () => {
    setEditingQueuedId(null);
    setText('');
    setSegments([]);
    setInlineMentions([]);
    prevInlineKeysRef.current = new Set();
    composerRef.current?.clear();
    onAttachmentsChange([]);
    pendingHiddenInstructionsRef.current = undefined;
    pendingContextTagsRef.current = undefined;
    setActiveModeId(null);
  };

  const clearComposerAfterSubmit = (options?: { clearAttachments?: boolean; resetMode?: boolean }) => {
    invalidatePendingUploads();
    setText('');
    setSegments([]);
    setInlineMentions([]);
    prevInlineKeysRef.current = new Set();
    composerRef.current?.clear();
    setMentionMenuOpen(false);
    setSelectedStarter(null);
    autoSampleKeyRef.current = null;
    pendingHiddenInstructionsRef.current = undefined;
    pendingContextTagsRef.current = undefined;
    if (options?.clearAttachments) {
      attachmentsRef.current = [];
      onAttachmentsChange([]);
    }
    if (options?.resetMode) {
      setActiveModeId(null);
      resetModeOptions();
    }
  };

  const restoreComposerDraft = (snapshot: ComposerDraft & { scopeKey: string; editingQueuedId?: string | null }) => {
    if (!mountedRef.current || effectiveScopeKeyRef.current !== snapshot.scopeKey || previousDraft.current.draftOwner !== draftOwner) {
      return;
    }
    const currentSnap = composerRef.current?.getSnapshot();
    if (
      (currentSnap && (currentSnap.text.trim() || currentSnap.mentions.length > 0))
      || attachmentsRef.current.length > 0
    ) {
      return;
    }
    if (snapshot.editingQueuedId !== undefined) {
      setEditingQueuedId(snapshot.editingQueuedId);
    }
    if (motionTabs) restoreSelection(motionSelection);
    const returningToMediaThread = Boolean(
      currentDraftKeyRef.current?.startsWith('media:')
      && (!composerRef.current || effectivePendingSubmissionRef.current),
    );
    applyComposerDraft(snapshot);
    if (
      returningToMediaThread
      && currentDraftKeyRef.current
      && (snapshot.text || snapshot.segments.length || snapshot.attachments.length)
    ) {
      pendingComposerRestoreRef.current = {
        key: currentDraftKeyRef.current,
        text: snapshot.text,
        segments: snapshot.segments,
        attachments: snapshot.attachments,
        resetHistory: false,
      };
    }
  };

  const handleSubmit = async (overrideBehavior?: SuperAgentFollowUpMode, turnRequestId?: string) => {
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    const scopeAtStart = effectiveScopeKeyRef.current;
    // Only a preview submission leaves an unsent brief underneath it. For an
    // ordinary Create send, keep just the page address for any unsubmitted previews.
    const remainingCreate = detailItem ? detail?.guestHome
      : isHomeComposer && previewsFor('create').size ? { returnTo: currentReturnToPath() } : null;
    const submittedDraftRequest = pendingDraftRequestIdRef.current;
    pendingDraftRequestIdRef.current = null;
    const submittedBrief = pendingGameBrief.current;
    pendingGameBrief.current = null;
    try {
      if (showMotionMedia && localMotionFiles.length) {
        // Only an explicit Send after sign-in should transfer the guest's selected files.
        const complete = await runUploads({ files: localMotionFiles }, 'draft');
        if (!mountedRef.current || effectiveScopeKeyRef.current !== scopeAtStart) return;
        if (complete === undefined) return;
        setLocalMotionFiles([]);
        if (!complete) return; // The upload report owns failed files and retries.
      }
      if (pendingSampleUploadRef.current) {
        await pendingSampleUploadRef.current;
        if (!mountedRef.current || effectiveScopeKeyRef.current !== scopeAtStart) return;
      }
      const homeDesign = starterTemplate?.kind === 'design-template' ? starterTemplate : null;
      const motionStarterTemplate = starterTemplate?.kind === 'motion-template' ? starterTemplate : null;
      const activeModeOptions = homeDesign
        ? { ...DEFAULT_MODE_COMPOSER_OPTIONS, ...designScenarioOptionsPatch(homeDesign.scenario) }
        : modeOptionsRef.current;
      const homeMode = homeDesign ? 'design' : motionStarterTemplate ? 'motion' : gameTemplate ? 'game' : null;
      const submitMode = findSuperAgentMode(isHomeComposer ? homeMode : activeModeId);
      const gameFormatLabel = canChoosePlayableAd(activeModeOptions)
        ? t(activeModeOptions.gamePlayableAd ? 'Ad-revenue game' : 'Viral game')
        : undefined;
      const gameContextKeys = gameFormatLabel === undefined
        ? activeModeOptions.explicitOptionKeys?.filter(key => key !== 'gamePlayableAd')
        : activeModeOptions.explicitOptionKeys;
      const snap = composerRef.current?.getSnapshot() ?? { text, segments, mentions: inlineMentions };
      const snapText = snap.text || text;
      const snapHasMentions = snap.segments.some(seg => seg.type === 'mention');

      // Keep the fixed chip outside the editable document, but send the same
      // resource and mention as a skill selected in the home composer.
      const outgoingSegments: SuperAgentPromptSegment[] | undefined = detailItem ? [
        { type: 'mention', attachmentKey: resourceKey(detailItem), label: detailItem.title, kind: detailItem.kind },
        { type: 'text', text: ' ' }, ...snap.segments.filter(segment => segment.type !== 'mention' || !isSkillResource(segment)),
      ] : snapHasMentions ? snap.segments : undefined;
      let mergedAttachments: SuperAgentResourceAttachment[] = [...attachmentsRef.current];
      for (const m of snap.mentions) {
        if (!mergedAttachments.some(existing => resourceKey(existing) === resourceKey(m))) {
          mergedAttachments.push(m);
        }
      }
      if (detailItem) {
        mergedAttachments = [detailItem, ...mergedAttachments.filter(item => !isSkillResource(item))];
      }
      const resources = (activeModeId === 'design' || isHomeComposer) ? keepLatestDesignTemplate(mergedAttachments) : mergedAttachments;
      // Pasted and restored mentions can bypass the picker's capacity check.
      if (resources.length > MAX_TURN_ATTACHMENTS && resources.some(isSkillResource)) {
        warnAttachmentLimit();
        return;
      }
      let cappedAttachments = resources.slice(0, MAX_TURN_ATTACHMENTS);
      // Validate the same attachments before either an instant handoff or a regular send.
      if (await tryRunInstantStarterSubmit({
        hasChat: Boolean(chat), editingQueuedId, attachments: cappedAttachments, localMotionFilesCount: localMotionFiles.length, hasBrowserAnnotation, hasGameTemplate: Boolean(modeOptionsRef.current.gameTemplate), selectedStarterId,
        exampleDraft: exampleDraftRef.current, snap, snapText, snapHasMentions, starterStudio, locale, t, isHomeComposer, routeCtx, isInstantPreviewMode, activeChoiceCardDraft: activeChoiceCardDraftRef.current,
        onRunInstantStarter, onResolveInstantHandoff, onHandoffInstantStarter,
        captureDraft: (content, atts) => ({ scopeKey: scopeAtStart, ...captureComposerDraft(content, atts) }), restoreDraft: restoreComposerDraft, clearAfterSubmit: () => clearComposerAfterSubmit({ clearAttachments: true }), markFollow: () => { followRef.current = true; },
      })) return;
      const draftSnapshot = {
        scopeKey: scopeAtStart,
        ...captureComposerDraft({ ...snap, text: snapText }, cappedAttachments),
      };

      // A one-click remix copy is attached to the composer: the next prompt edits that playable copy in place
      // instead of scaffolding a new game, and the copy stays open in the preview while the Agent works.
      const attachedCopy = !editingQueuedId && submitMode?.id === 'game' && latestRemixedGame && !latestRemixedGame.multiplayer
        && cappedAttachments.some(att => att.kind === 'game-project' && att.id === latestRemixedGame.id)
        ? latestRemixedGame
        : null;
      // A newly picked template, or genre/style/setting/layout changes that only a fresh copy can persist,
      // replace the attached copy: those sends take the parameterized template remix path below, which only
      // runs for a new chat. In a chat that already has messages the copy stays attached: parameter changes
      // are forwarded to the in-place edit, and a newly picked template keeps the ordinary send path.
      const engineReadyForScaffold = canPreScaffoldForEngine({
        runtimeOnline,
        agents: effectiveAgents,
        engine: selection.engine,
      });
      const canScaffoldGame = !editingQueuedId && submitMode?.id === 'game' && !chat?.messages.length;
      const copyParamsDiffer = Boolean(attachedCopy && gameOptionsDifferFrom(activeModeOptions, attachedCopy));
      const copyPlan = planRemixCopySend({
        hasCopy: Boolean(attachedCopy),
        canScaffold: canScaffoldGame,
        templatePicked: Boolean(activeModeOptions.gameTemplate),
        paramsDiffer: copyParamsDiffer,
      });
      const copyNeedsFreshRemix = copyPlan === 'fresh-remix';
      const remixCopy = copyPlan === 'edit-copy' ? attachedCopy : null;
      const copyTemplate: GameCard | null = attachedCopy && copyNeedsFreshRemix && !activeModeOptions.gameTemplate && attachedCopy.remixOf
        ? { ...attachedCopy, id: attachedCopy.remixOf, source: 'template', status: 'published', remixOf: null }
        : null;
      if (attachedCopy && copyNeedsFreshRemix) {
        cappedAttachments = cappedAttachments.filter(att => !(att.kind === 'game-project' && att.id === attachedCopy.id));
      }
      if (remixCopy) {
        let instruction = '';
        try {
          const { gameApi, rememberInstruction } = await import('../motion/game/gameCatalogRuntime');
          instruction = (await gameApi.handoff(remixCopy.id)).agentInstruction;
          rememberInstruction(remixCopy.id, instruction);
        } catch {
          // Offline handoff lookups fall back to a plain in-place edit; the attachment still names the copy.
        }
        if (!mountedRef.current || effectiveScopeKeyRef.current !== scopeAtStart) return;
        const trimmedInput = snapText.trim();
        const hasCustomInputText = Boolean(trimmedInput) && !matchesDefaultGameDescription(remixCopy, trimmedInput);
        const displayTitle = localizedGameTitle(remixCopy, locale);
        // Parameter changes picked in a chat that already has messages cannot re-copy the template,
        // so they are forwarded to the in-place edit as requested modifications.
        const copyOverrideParts = copyParamsDiffer
          ? [
              activeModeOptions.gameGenre && activeModeOptions.gameGenre !== remixCopy.genre
                ? `Genre: ${genreLabels[activeModeOptions.gameGenre]}`
                : '',
              activeModeOptions.gameStyle && activeModeOptions.gameStyle !== remixCopy.style
                ? `Style: ${styleLabels[activeModeOptions.gameStyle]}`
                : '',
              activeModeOptions.gameSetting && activeModeOptions.gameSetting !== remixCopy.setting
                ? `Setting: ${settingLabels[activeModeOptions.gameSetting]}`
                : '',
              activeModeOptions.gameOrientation && activeModeOptions.gameOrientation !== (remixCopy.orientation ?? 'landscape')
                ? `Layout: ${activeModeOptions.gameOrientation === 'portrait' ? 'Portrait (9:16)' : 'Landscape (16:9)'}`
                : '',
            ].filter(Boolean)
          : [];
        const copyForInstructions: GameCard = copyOverrideParts.length > 0
          ? {
              ...remixCopy,
              genre: activeModeOptions.gameGenre ?? remixCopy.genre,
              style: activeModeOptions.gameStyle ?? remixCopy.style,
              setting: activeModeOptions.gameSetting ?? remixCopy.setting,
              orientation: activeModeOptions.gameOrientation ?? remixCopy.orientation,
            }
          : remixCopy;
        const builtInCopy = Boolean(instruction) && isBuiltInTemplateCopyInstruction(instruction, remixCopy.id);
        const overrideNotes = copyOverrideParts.length > 0 && !builtInCopy
          ? `Requested parameter changes for this copy: ${copyOverrideParts.join(', ')}.`
          : undefined;
        const hiddenInstructions = instruction
          ? buildGameHiddenInstructions(
              copyForInstructions,
              instruction,
              overrideNotes,
              builtInCopy
                ? {
                    builtInTemplateRemix: true,
                    hasUserPromptText: hasCustomInputText,
                    parameterOverrides: copyOverrideParts,
                    hasExtraAttachments: cappedAttachments.length > 1,
                    locale,
                  }
                : undefined,
            )
          : undefined;
        const effectiveFollowUp = isRunning ? (overrideBehavior ?? followUpBehavior) : undefined;
        clearComposerAfterSubmit({ clearAttachments: true, resetMode: true });
        followRef.current = true;
        const ok = await onSend(trimmedInput || buildGameUserPrompt(remixCopy, locale), {
          ...(outgoingSegments ? { segments: outgoingSegments } : {}),
          ...(hiddenInstructions ? { hiddenInstructions } : {}),
          contextTags: buildGameContextTags(copyForInstructions, t, gameContextKeys, gameFormatLabel),
          mode: 'game',
          overrideAttachments: cappedAttachments,
          ...(effectiveFollowUp ? { followUpBehavior: effectiveFollowUp } : {}),
          initialArtifact: toGameArtifact(remixCopy, displayTitle),
          interactionTrack: 'direct',
          supportsChoiceCard: false,
        });
        if (!ok) restoreComposerDraft(draftSnapshot);
        return;
      }

      // Other attached games stay as references when a replaced copy is remixed again from its template.
      const freshRemixOfCopy = Boolean(attachedCopy && copyNeedsFreshRemix);
      const { selectedGameTemplate, briefs } = prepareRemixTemplate(activeModeOptions.gameTemplate ?? copyTemplate, canScaffoldGame);
      if (briefs) {
        const scope = captureStorageScope();
        await briefs;
        if (scope && !scope.current()) return;
      }
      if (!mountedRef.current || effectiveScopeKeyRef.current !== scopeAtStart) return;
      const templatePrompt = submitMode?.id === 'game' && selectedGameTemplate ? getGameRemixPrompt(selectedGameTemplate) : '';
      const submitGameBrief = submitMode?.id === 'game'
        ? buildGameBriefUserPrompt({
            prompt: snapText,
            genre: activeModeOptions.explicitOptionKeys?.includes('gameGenre') ? activeModeOptions.gameGenre : null,
            style: activeModeOptions.explicitOptionKeys?.includes('gameStyle') ? activeModeOptions.gameStyle : null,
            setting: activeModeOptions.explicitOptionKeys?.includes('gameSetting') ? activeModeOptions.gameSetting : null,
            multiplayer: false,
          }, locale, t)
        : '';
      // Only a local template copy is made before the first turn in the cloud: the cloud Agent creates every other
      // game itself, with the composer's options in its turn context. Local agents also scaffold community remixes.
      const isLocalTemplateRemix = Boolean(selectedGameTemplate && !selectedGameTemplate.external);
      // A new game's first send keeps one request ID across retries and sign-in, so it starts one conversation.
      let gameRuntime: typeof import('../motion/game/gameCatalogRuntime') | undefined;
      let gameFirstSendId: string | undefined;
      if (canScaffoldGame) {
        try {
          gameRuntime = await import('../motion/game/gameCatalogRuntime');
        } catch {
          if (mountedRef.current && effectiveScopeKeyRef.current === scopeAtStart) onError(t('Could not load games'));
          return;
        }
        if (!mountedRef.current || effectiveScopeKeyRef.current !== scopeAtStart) return;
        const firstSendKey = JSON.stringify([snapText.trim(), activeModeOptions, outgoingSegments, cappedAttachments]);
        if (submittedBrief?.text === snapText.trim()) firstSendRef.current = { key: firstSendKey, id: submittedBrief.requestId };
        gameFirstSendId = gameRuntime.firstSendRequestId(firstSendRef, firstSendKey);
      }
      if (
        gameRuntime
        && !isExplicitNoCreateAdvisoryPrompt(snapText)
        && (getCachedCloudDisklessMode()
          ? isLocalTemplateRemix
          : selectedGameTemplate && (engineReadyForScaffold || isLocalTemplateRemix))
        && (freshRemixOfCopy || !cappedAttachments.some(att => att.kind === 'game-project'))
      ) {
        // The new game project also occupies an attachment slot.
        if (cappedAttachments.length === 30) {
          onError(t('Remove an attachment to make room for the template.'));
          return;
        }
        const selectedTemplate = selectedGameTemplate;
        const firstSendId = gameFirstSendId!;
        const pendingGameText = getCachedCloudDisklessMode() ? snapText.trim() || (selectedTemplate
          ? homeGameLabel ?? t('Remix · {title}', { title: localizedGameTitle(selectedTemplate, locale) }) : submitGameBrief) : '';
        if (pendingGameText) {
          setPendingSubmission({ id: firstSendId, text: pendingGameText, segments: outgoingSegments,
            attachments: cappedAttachments, startedAt: Date.now(), preparingGame: true });
          clearComposerAfterSubmit({ clearAttachments: true });
          followRef.current = true;
        }
        setScaffoldingGame(true);
        const scaffoldToken = ++scaffoldTokenRef.current;
        let gameScaffoldSent = false;
        let createdGameId: string | null = null;
        let deleteDraftOnSendFailure = false;
        const trackedCreate = {
          ...(selectedTemplate ? { source: selectedTemplate } : {}),
          brief: {
            genre: activeModeOptions.gameGenre ?? selectedTemplate?.genre ?? null,
            style: activeModeOptions.gameStyle ?? selectedTemplate?.style ?? null,
            setting: activeModeOptions.gameSetting ?? selectedTemplate?.setting ?? null,
            orientation: (
              activeModeOptions.gameOrientation
              ?? (selectedTemplate?.external
                ? (isPlayableAd(activeModeOptions) ? 'portrait' : selectedTemplate.orientation ?? 'landscape')
                : effectiveGameOrientation(activeModeOptions) ?? selectedTemplate?.orientation ?? 'landscape')
            ) as 'landscape' | 'portrait',
            multiplayer: false,
            playableAd: isPlayableAd(activeModeOptions),
            hasPrompt: Boolean(snapText.trim()),
          },
        };
        const { gameApi, communityRemixPrompt, rememberInstruction, isPlayableRemixDraft } = gameRuntime;
        const createRoute = selectedTemplate ? 'remix' as const : 'brief' as const;
        try {
          const localRemixOverrides = selectedTemplate && !selectedTemplate.external
            ? {
                ...(activeModeOptions.gameGenre ? { genre: activeModeOptions.gameGenre } : {}),
                ...(activeModeOptions.gameStyle ? { style: activeModeOptions.gameStyle } : {}),
                ...(activeModeOptions.gameSetting ? { setting: activeModeOptions.gameSetting } : {}),
                ...(activeModeOptions.gameOrientation ? { orientation: activeModeOptions.gameOrientation } : {}),
              }
            : undefined;
          if (selectedTemplate && !selectedTemplate.external && selectedRemix.current?.game !== selectedTemplate) {
            selectedRemix.current = gameRemixIntent(selectedTemplate);
          }
          const created = selectedTemplate && !selectedTemplate.external
            ? await selectedRemix.current!.copy({ ...localRemixOverrides, requestId: firstSendId })
            : await gameApi.create(
                selectedTemplate?.external
                  ? {
                      prompt: [communityRemixPrompt(selectedTemplate), snapText.trim()].filter(Boolean).join('\n\n'),
                      genre: activeModeOptions.gameGenre ?? selectedTemplate.genre,
                      style: activeModeOptions.gameStyle ?? selectedTemplate.style,
                      setting: activeModeOptions.gameSetting ?? selectedTemplate.setting,
                      multiplayer: false,
                      // The Game Studio switch decides the format: money-making builds a portrait playable ad
                      // even from a landscape community template; the viral-game mode keeps the template's layout.
                      orientation: activeModeOptions.gameOrientation
                        ?? (isPlayableAd(activeModeOptions) ? 'portrait' : selectedTemplate.orientation ?? 'landscape'),
                      playableAd: isPlayableAd(activeModeOptions),
                      requestId: firstSendId,
                    }
                  : {
                      prompt: snapText.trim() || submitGameBrief,
                      genre: activeModeOptions.gameGenre,
                      style: activeModeOptions.gameStyle,
                      setting: activeModeOptions.gameSetting,
                      multiplayer: false,
                      ...(effectiveGameOrientation(activeModeOptions) ? { orientation: effectiveGameOrientation(activeModeOptions)! } : {}),
                      playableAd: isPlayableAd(activeModeOptions),
                      requestId: firstSendId,
                    },
              );
          createdGameId = created.game.id;
          rememberInstruction(created.game.id, created.agentInstruction);
          if (!mountedRef.current || effectiveScopeKeyRef.current !== scopeAtStart) return;
          const displayTitle = localizedGameTitle(created.game, locale);
          const ready = created.game.status === 'ready' || created.game.status === 'published' || isPlayableRemixDraft(created.game);
          const userVisiblePrompt = snapText.trim() || templatePrompt || buildGameUserPrompt(created.game, locale);
          const remixOverrideParts = selectedTemplate && !selectedTemplate.external
            ? [
                activeModeOptions.gameGenre && activeModeOptions.gameGenre !== selectedTemplate.genre
                  ? `Genre: ${genreLabels[activeModeOptions.gameGenre]}`
                  : '',
                activeModeOptions.gameStyle && activeModeOptions.gameStyle !== selectedTemplate.style
                  ? `Style: ${styleLabels[activeModeOptions.gameStyle]}`
                  : '',
                activeModeOptions.gameSetting && activeModeOptions.gameSetting !== selectedTemplate.setting
                  ? `Setting: ${settingLabels[activeModeOptions.gameSetting]}`
                  : '',
                activeModeOptions.gameOrientation && activeModeOptions.gameOrientation !== (selectedTemplate.orientation ?? 'landscape')
                  ? `Layout: ${activeModeOptions.gameOrientation === 'portrait' ? 'Portrait (9:16)' : 'Landscape (16:9)'}`
                  : '',
              ].filter(Boolean)
            : [];
          const isBuiltInTemplateRemix = Boolean(
            selectedTemplate && isReadyBuiltInTemplate(selectedTemplate),
          );
          const trimmedInput = snapText.trim();
          const hasCustomInputText = Boolean(trimmedInput)
            && !(selectedTemplate && (trimmedInput === templatePrompt
              || matchesDefaultGameDescription(selectedTemplate, trimmedInput)));
          const remixUserNotes = [
            remixOverrideParts.length > 0 ? `Requested remix overrides: ${remixOverrideParts.join(', ')}.` : '',
            hasCustomInputText ? trimmedInput : '',
          ].filter(Boolean).join('\n');
          const effectiveGameForInstructions = selectedTemplate && !selectedTemplate.external
            ? {
                ...created.game,
                genre: activeModeOptions.gameGenre ?? created.game.genre,
                style: activeModeOptions.gameStyle ?? created.game.style,
                setting: activeModeOptions.gameSetting ?? created.game.setting,
                orientation: activeModeOptions.gameOrientation ?? created.game.orientation,
                playableAd: (activeModeOptions.gameOrientation ?? created.game.orientation) === 'landscape'
                  ? false
                  : created.game.playableAd,
              }
            : created.game;
          const hiddenInstructions = buildGameHiddenInstructions(
            effectiveGameForInstructions,
            created.agentInstruction,
            selectedTemplate && remixUserNotes ? remixUserNotes : undefined,
            isBuiltInTemplateRemix
              ? {
                  builtInTemplateRemix: true,
                  hasUserPromptText: hasCustomInputText,
                  parameterOverrides: remixOverrideParts,
                  hasExtraAttachments: cappedAttachments.length > 0,
                  locale,
                }
              : { monetizableMiniGame: !isLocalTemplateRemix && activeModeOptions.gamePlayableAd && effectiveGameForInstructions.orientation === 'landscape' },
          );
          const contextTags: SuperAgentContextTag[] = [
            ...buildGameContextTags(
              { ...effectiveGameForInstructions, playableAd: isPlayableAd(activeModeOptions) || Boolean(effectiveGameForInstructions.playableAd) },
              t, gameContextKeys, gameFormatLabel,
            ),
            ...(selectedTemplate
              ? [{ kind: 'param' as const, optionKey: 'gameTemplate', source: activeModeOptions.explicitOptionKeys?.includes('gameTemplate') ? 'explicit' as const : 'default' as const, label: homeGameLabel ?? `${t('Remix', undefined, 'game')} · ${localizedGameTitle(selectedTemplate, locale)}` }]
              : []),
          ];
          const nextAttachments = [...cappedAttachments, toGameResourceAttachment(effectiveGameForInstructions, displayTitle)];
          deleteDraftOnSendFailure = !getCachedCloudDisklessMode() && !ready && !isBuiltInTemplateRemix;
          if (pendingGameText) {
            setPendingSubmission(current => current && { ...current, text: userVisiblePrompt, contextTags, preparingGame: false });
            setActiveModeId(null);
            resetModeOptions();
          } else {
            clearComposerAfterSubmit({ clearAttachments: true, resetMode: true });
          }
          followRef.current = true;
          gameScaffoldSent = true;
          const ok = await onSend(userVisiblePrompt, {
            ...(outgoingSegments ? { segments: outgoingSegments } : {}),
            hiddenInstructions,
            contextTags,
            mode: 'game',
            overrideAttachments: nextAttachments,
            // A built-in template copy is playable before the Agent starts editing it, so open it right away.
            ...(ready || isBuiltInTemplateRemix ? { initialArtifact: toGameArtifact(effectiveGameForInstructions, displayTitle) } : {}),
            requestId: firstSendId,
            interactionTrack: 'direct',
            supportsChoiceCard: false,
          });
          if (ok) {
            if (effectiveScopeKeyRef.current === scopeAtStart) firstSendRef.current = null;
            reportGameCreate(createRoute, { game: created.game, handoff: 'super_agent' }, trackedCreate);
          } else {
            restoreComposerDraft(draftSnapshot);
            if (deleteDraftOnSendFailure) {
              if (effectiveScopeKeyRef.current === scopeAtStart) firstSendRef.current = null;
              void gameApi.delete(created.game.id).catch(() => {});
            }
          }
          return;
        } catch (error) {
          if (pendingGameText || gameScaffoldSent) restoreComposerDraft(draftSnapshot);
          if (gameScaffoldSent) {
            if (createdGameId && deleteDraftOnSendFailure) {
              if (effectiveScopeKeyRef.current === scopeAtStart) firstSendRef.current = null;
              void gameApi.delete(createdGameId).catch(() => {});
            }
            return;
          }
          reportGameCreate(createRoute, { error: error instanceof TypeError ? 'service_unavailable' : 'rejected' }, trackedCreate);
          if (!mountedRef.current || effectiveScopeKeyRef.current !== scopeAtStart) return;
          if (selectedTemplate?.templatePublicationId) {
            onError(error instanceof Error ? error.message : t('Could not remix template'));
            return;
          }
          // In the cloud only a template copy reaches here; report its failure rather than sending without the copy.
          if (getCachedCloudDisklessMode()) {
            onError(t('The game could not be created: {reason}', { reason: error instanceof Error && error.message ? error.message : String(error) }));
            return;
          }
          // Fall back to prompt prefix when offline or local game service is unavailable.
        } finally {
          // Only the scaffold that still owns the composer may unlock it; a stale one must not clear a newer scope.
          if (scaffoldTokenRef.current === scaffoldToken) setScaffoldingGame(false);
          if (pendingGameText) {
            setPendingSubmission(prev => (prev?.id === firstSendId ? null : prev));
          }
        }
      }

      const attachedImageReferences = cappedAttachments
        .filter((att): att is SuperAgentResourceAttachment & { versionId: string } =>
          att.kind === 'asset' && att.modality === 'image' && Boolean(att.versionId))
        .map(att => ({ assetId: att.id, versionId: att.versionId }));
      const hasInputImage = attachedImageReferences.length > 0
        || cappedAttachments.some(att =>
          (att.kind === 'asset' && att.modality === 'image')
          || (att.kind === 'file' && (
            att.mimeType?.startsWith('image/')
            || /\.(?:png|jpe?g|webp|gif|avif|bmp)$/i.test(att.filePath ?? att.title ?? '')
          )));
      const mediaExtra: MediaPromptExtra = {
        routes: mediaRoutesRef.current,
        providers: mediaProvidersRef.current,
        hasInputImage,
        attachedImageReferences,
      };
      // The default-on playable ad only shapes a brand-new game; edits keep the attached game's format.
      const startsNewGame = submitMode?.id === 'game' && !chat?.messages.length && !cappedAttachments.some(att => att.kind === 'game-project');
      const promptModeOptions = startsNewGame ? activeModeOptions : withoutImplicitPlayableAd(activeModeOptions);
      // Start from the example's project settings without applying defaults from an unopened studio panel.
      const settingsMode = isHomeComposer && starterTemplate ? null : submitMode;
      const prefix = settingsMode
        ? formatModePromptPrefix(settingsMode, promptModeOptions, mediaModelsRef.current, mediaExtra)
        : '';
      const modeDirective = settingsMode && !starterTemplate
        ? buildModeHiddenDirective(settingsMode, promptModeOptions, mediaModelsRef.current, mediaExtra)
        : undefined;
      const annotationSummary = cappedAttachments
        .filter(att => att.kind === 'browser-annotation')
        .map(att => att.annotation?.comment?.trim() || '')
        .filter(Boolean)
        .join('\n')
        || (hasBrowserAnnotation ? t('Update the page based on the attached browser preview annotations.') : '');
      // A community game is never copied: in the cloud its remix brief goes to the Agent with the user's message.
      const communityRemix = gameRuntime && getCachedCloudDisklessMode() && selectedGameTemplate?.external
        ? gameRuntime.communityRemixPrompt(selectedGameTemplate)
        : '';
      const cloudGameFirstSendId = getCachedCloudDisklessMode() ? gameFirstSendId : undefined;
      const selectedSocialTemplate = findSocialTemplateAttachment(cappedAttachments);
      const userPrompt = detailItem ? `@${detailItem.title} ${snapText.trim()}` : snapText.trim();
      const rawBody = [userPrompt, communityRemix].filter(Boolean).join('\n\n')
        || annotationSummary || cloneUrl || templatePrompt || (submitMode?.id === 'game' ? submitGameBrief : '')
        || (selectedSocialTemplate ? t('Create a video using the “{title}” template.', { title: selectedSocialTemplate.title }) : '')
        || snap.mentions.map(item => `@${item.title}`).join(' ')
        || (hasMotionMedia ? cappedAttachments.filter(isMotionMedia).map(item => `@${item.title}`).join(' ') : '');
      const bodySegments = outgoingSegments && communityRemix
        ? [...outgoingSegments, { type: 'text' as const, text: `\n\n${communityRemix}` }]
        : outgoingSegments;
      // Add the catalog reference only on Send, outside the draft snapshot. If the tray is full,
      // the local create call and cloud instructions still carry the template ID without displacing files.
      if (starterTemplate && cappedAttachments.length < MAX_TURN_ATTACHMENTS
        && !cappedAttachments.some(item => resourceKey(item) === resourceKey(starterTemplate))) {
        cappedAttachments = [...cappedAttachments, { ...starterTemplate, previewUrl: motionGallery?.posterUrl ?? projectStarter?.coverUrl }];
      }
      let outgoingAttachments = cappedAttachments;
      let scaffoldNote = '';
      let initialArtifact: Partial<SuperAgentArtifact> | undefined;

      const deriveDraftTitle = (fallback: string) => {
        const line = snapText.trim().split(/\r?\n/, 1)[0]?.replace(/\s+/g, ' ').trim() || '';
        if (!line) return fallback;
        return line.length > 48 ? `${line.slice(0, 47).trim()}…` : line;
      };

      const scaffoldDesignScenario =
        submitMode?.id === 'design' && activeModeOptions.designFormat === 'html'
          ? activeModeOptions.designScenario
          : submitMode?.id === 'research'
            ? researchDesignScenario(activeModeOptions.researchFormat)
            : submitMode?.id === 'visualization'
              ? visualizationDesignScenario(activeModeOptions.vizType)
              : null;

      // Only pre-scaffold Design/Motion projects on Turn 1 when the user explicitly picked a template;
      // blank prompts are delegated to the Agent so Q&A/discussion turns create zero orphan projects.
      const selectedDesignTemplate = homeDesign ?? cappedAttachments.find(att => att.kind === 'design-template');
      const selectedMotionTemplate = motionStarterTemplate ?? cappedAttachments.find(att => att.kind === 'motion-template');

      if (
        !editingQueuedId
        && !chat?.messages.length
        && engineReadyForScaffold
        && !isExplicitNoCreateAdvisoryPrompt(snapText)
        && scaffoldDesignScenario
        // The cloud Agent creates the design project from the attached template itself.
        && !getCachedCloudDisklessMode()
        && selectedDesignTemplate
        && !cappedAttachments.some(att => att.kind === 'design-project')
      ) {
        try {
          const scenarioLabel = findDesignScenario(scaffoldDesignScenario)?.label || 'Design project';
          const { project } = await designClient.createProject({
            scenario: scaffoldDesignScenario,
            title: deriveDraftTitle(t(scenarioLabel)),
            templateId: selectedDesignTemplate.id,
          });
          if (project?.id) {
            initialArtifact = {
              id: `design:${project.id}`,
              kind: 'design-project',
              title: project.title,
              subtitle: project.scenario,
              projectId: project.id,
              scenario: project.scenario,
              entry: project.entry,
              revision: project.revision,
              url: `${designRoutes.raw(project.id, project.entry)}?rev=${encodeURIComponent(project.revision || '')}`,
            };
            outgoingAttachments = [
              ...cappedAttachments,
              {
                id: project.id,
                kind: 'design-project' as const,
                title: project.title,
                subtitle: project.scenario,
                scenario: project.scenario,
              },
            ].slice(0, 30);
            scaffoldNote = `An editable Design Studio project is already created and open in the right-hand editor: projectId="${project.id}" (scenario="${project.scenario}", entry="${project.entry}", revision="${project.revision}"). Edit this existing project directly with opendesign_file_write(action="write", studio="design", projectId="${project.id}") instead of creating a duplicate project.`;
          }
        } catch {
          // Fall back cleanly to Agent tool creation when offline or mocked.
        }
      } else if (
        !editingQueuedId
        && !chat?.messages.length
        && engineReadyForScaffold
        && !isExplicitNoCreateAdvisoryPrompt(snapText)
        // The cloud Agent creates the Motion project from the attached template itself.
        && !getCachedCloudDisklessMode()
        && ((submitMode?.id === 'motion' && activeModeOptions.motionEngine !== 'video-model')
          || (submitMode?.id === 'media' && activeModeOptions.mediaSubMode === 'motion'))
        && selectedMotionTemplate
        && !cappedAttachments.some(att => att.kind === 'motion-project')
      ) {
        try {
          const statusRes = await gameFetch('/motion-api/project/status');
          if (statusRes.ok) {
            const status = (await statusRes.json()) as { revision?: string; projectId?: string };
            if (typeof status?.revision === 'string' && /^[a-f0-9]{64}$/.test(status.revision)) {
              const createRes = await gameFetch('/motion-api/projects', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  expectedRevision: status.revision,
                  ...(status.projectId ? { expectedProjectId: status.projectId } : {}),
                  title: deriveDraftTitle(t('Motion Video')),
                  instruction: snapText.trim() || prefix,
                  templateId: selectedMotionTemplate.id,
                  ...readV2ShareReferral(),
                }),
              });
              if (createRes.ok) {
                const created = (await createRes.json()) as {
                  projectId?: string;
                  projectTitle?: string;
                  sessionId?: string;
                  revision?: string;
                };
                if (created?.projectId) {
                  const title = created.projectTitle || deriveDraftTitle(t('Motion Video'));
                  initialArtifact = {
                    id: `motion:${created.projectId}`,
                    kind: 'motion-project',
                    title,
                    subtitle: 'Motion Studio',
                    projectId: created.projectId,
                    ...(created.sessionId ? { sessionId: created.sessionId } : {}),
                    ...(created.revision ? { revision: created.revision } : {}),
                  };
                  outgoingAttachments = [
                    ...cappedAttachments,
                    {
                      id: created.projectId,
                      kind: 'motion-project' as const,
                      title,
                      subtitle: 'Motion Studio',
                    },
                  ].slice(0, 30);
                  scaffoldNote = `An editable Motion Studio project is already created and open in the right-hand editor: projectId="${created.projectId}". Edit this existing project directly with opendesign_file_write(action="write", studio="motion", projectId="${created.projectId}") instead of creating a duplicate project.`;
                }
              }
            }
          }
        } catch {
          // Fall back cleanly to Agent tool creation when offline, uninitialized, or mocked.
        }
      }

      const baseInstructions = [
        scaffoldNote,
        buildSocialTemplateHiddenDirective(cappedAttachments),
        motionStarterTemplate && !scaffoldNote
          && `For a creation request, start from the editable Motion template via opendesign_project_write(action="create", studio="motion", templateId="${motionStarterTemplate.id}"). Adapt its project files to the user's instructions, preserving the original timing and format unless requested otherwise.`,
        homeDesign && !scaffoldNote && !cappedAttachments.some(item => item.kind === 'design-project')
          && `For a creation request, start from the editable website via opendesign_project_write(action="create", studio="design", scenario="${homeDesign.scenario}", templateId="${homeDesign.id}"). Adapt the project's HTML, CSS and interactions to the user's instructions and present the editable prototype.`,
        (prefix || modeDirective) && [
          'If this workflow matches the current user request, use its settings according to the structured option sources. An untouched setting is only a fallback.',
          prefix,
          modeDirective,
        ].filter(Boolean).join('\n'),
        pendingHiddenInstructionsRef.current,
      ].filter(Boolean).join('\n\n') || undefined;
      const hiddenInstructions = mediaThread
        ? mediaAgentInstructions(mediaThread, media.jobs, baseInstructions)
        : baseInstructions;
      const builtTags = settingsMode
        ? buildModeContextTags(settingsMode, promptModeOptions, mediaModelsRef.current, t, locale, mediaExtra)
        : [];
      const contextTags = mergeSeededOptionTags(pendingContextTagsRef.current, builtTags, editedOptionKeys.current, Boolean(editingQueuedId));
      if (!mountedRef.current || effectiveScopeKeyRef.current !== scopeAtStart) return;
      if (editingQueuedId && onUpdateQueued) {
        const targetQueuedId = editingQueuedId;
        const patch = {
          text: rawBody,
          ...(bodySegments ? { segments: bodySegments } : { segments: [] }),
          attachments: outgoingAttachments,
          contextTags: contextTags ?? [],
          hiddenInstructions: hiddenInstructions ?? '',
          mode: submitMode?.id ?? null,
          ...(submitMode?.id === 'coding' ? { workingDir: activeModeOptions.codingWorkdir.trim() } : {}),
        };
        setEditingQueuedId(null);
        clearComposerAfterSubmit({ clearAttachments: true, resetMode: true });
        const ok = await onUpdateQueued(targetQueuedId, patch);
        if (!ok) {
          restoreComposerDraft({ ...draftSnapshot, editingQueuedId: targetQueuedId });
        }
        return;
      }

      const isFirstTurnBlankChat =
        !chat?.messages.length
        && !chat?.externalHandoff
        && !(chat?.artifacts?.length);
      const isBlankDesignMode =
        submitMode?.id === 'design'
        || submitMode?.id === 'website'
        || submitMode?.id === 'deck'
        || submitMode?.id === 'document';
      const isBlankGameMode = submitMode?.id === 'game' && !activeModeOptions.gameTemplate && !communityRemix;
      const isBlankMotionMode = submitMode?.id === 'motion' && activeModeOptions.motionEngine !== 'video-model';
      const isEligibleCreativeAlignMode =
        isBlankGameMode || isBlankDesignMode || isBlankMotionMode || submitMode === null;
      const enableCreativeAlign =
        isFirstTurnBlankChat
        && outgoingAttachments.length === 0
        && !initialArtifact
        && !communityRemix
        && (!pendingHiddenInstructionsRef.current || pendingHiddenDraftRef.current?.supportsChoiceCard === true)
        && isEligibleCreativeAlignMode;
      const activeCardDraft =
        !isRunning && !editingQueuedId && activeChoiceCardDraftRef.current?.isDirty
          ? activeChoiceCardDraftRef.current
          : null;
      const matchedCardOrigin = activeCardDraft && chat?.messages.length
        ? findChoiceCardOriginTurn(chat.messages, activeCardDraft.card.id)
        : {};
      const canMergeChoiceCardDraft = Boolean(
        activeCardDraft
        && matchedCardOrigin.isLatestTurn
        && matchedCardOrigin.cardMessage?.choiceCard
        && !matchedCardOrigin.cardMessage.choiceCard.submitted,
      );
      let outgoingBody = rawBody;
      let mergedChoiceCardResponse: SuperAgentChoiceCardResponse | undefined;
      let effectiveModeId = submitMode?.id;
      let effectiveContextTags = contextTags;
      let effectiveHiddenInstructions = hiddenInstructions;
      if (canMergeChoiceCardDraft && activeCardDraft) {
        const summaryLines = summarizeChoiceCardSelections(activeCardDraft.card, activeCardDraft.selections)
          .map(item => `- ${item.groupLabel}: ${item.optionLabels.join(', ')}`);
        if (summaryLines.length > 0) {
          outgoingBody = `${rawBody}\n\n${t('Proceed with these choices:')}\n${summaryLines.join('\n')}`;
        }
        mergedChoiceCardResponse = {
          cardId: activeCardDraft.card.id,
          selections: activeCardDraft.selections,
          generateConceptArt: false,
          usedDefaults: false,
        };
        if (!effectiveModeId && matchedCardOrigin.originUser?.mode) {
          effectiveModeId = matchedCardOrigin.originUser.mode;
        }
        if (!effectiveContextTags?.length && matchedCardOrigin.originUser?.contextTags?.length) {
          effectiveContextTags = matchedCardOrigin.originUser.contextTags;
        }
        if (!effectiveHiddenInstructions && matchedCardOrigin.originUser?.hiddenInstructions?.trim()) {
          effectiveHiddenInstructions = matchedCardOrigin.originUser.hiddenInstructions;
        }
        activeChoiceCardDraftRef.current = null;
      }
      const effectiveFollowUp = isRunning ? (overrideBehavior ?? followUpBehavior) : undefined;
      const isImmediateTurn = effectiveFollowUp !== 'queue';
      const optimisticId = `optimistic-${Date.now()}`;
      if (isImmediateTurn) {
        setPendingSubmission({
          id: optimisticId,
          text: outgoingBody,
          ...(bodySegments ? { segments: bodySegments } : {}),
          attachments: outgoingAttachments,
          contextTags: effectiveContextTags,
          startedAt: Date.now(),
        });
        followRef.current = true;
      }
      const matchedDraftRequestId = submittedDraftRequest && submittedDraftRequest.text.trim() === snapText.trim()
        ? submittedDraftRequest.requestId
        : undefined;
      const effectiveRequestId = cloudGameFirstSendId ?? matchedDraftRequestId;
      clearComposerAfterSubmit({ clearAttachments: true, resetMode: true });
      try {
        const ok = await onSend(outgoingBody, {
          ...(bodySegments ? { segments: bodySegments } : {}),
          overrideAttachments: outgoingAttachments,
          ...(effectiveHiddenInstructions ? { hiddenInstructions: effectiveHiddenInstructions } : {}),
          ...(effectiveContextTags?.length ? { contextTags: effectiveContextTags } : {}),
          ...(effectiveModeId ? { mode: effectiveModeId } : {}),
          ...(submitMode?.id === 'coding' && activeModeOptions.codingWorkdir.trim()
            ? { workingDir: activeModeOptions.codingWorkdir.trim() }
            : {}),
          ...(initialArtifact ? { initialArtifact } : {}),
          ...(effectiveFollowUp ? { followUpBehavior: effectiveFollowUp } : {}),
          ...(effectiveRequestId ? { requestId: effectiveRequestId } : turnRequestId ? { turnRequestId } : {}),
          ...(mergedChoiceCardResponse ? { choiceCardResponse: mergedChoiceCardResponse } : {}),
          interactionTrack: enableCreativeAlign ? 'creative-align' : 'direct',
          supportsChoiceCard: enableCreativeAlign,
        });
        if (ok && remainingCreate && effectiveScopeKeyRef.current === scopeAtStart && previousDraft.current.draftOwner === draftOwner) {
          if (detail && detailItem) {
            // The first send can materialize its chat without a scope change.
            studioDrafts.current.set(draftKey ?? 'create', mediaThread ? detail.home : { ...detail.home, guestHome: detail.guestHome });
            previewsFor(draftKey).delete(resourceKey(detailItem));
            setDetail(null);
          }
          // Messages can disable the page-leave backup before the URL changes.
          if (!mediaThread) saveRemainingGuestDraft(remainingCreate, previewTexts(previewsFor('create')));
        }
        if (!ok) {
          if (canMergeChoiceCardDraft && activeCardDraft) {
            activeChoiceCardDraftRef.current = activeCardDraft;
          }
          if (matchedDraftRequestId && effectiveScopeKeyRef.current === scopeAtStart) {
            pendingDraftRequestIdRef.current = submittedDraftRequest;
          }
          restoreComposerDraft(draftSnapshot);
        } else if (cloudGameFirstSendId && effectiveScopeKeyRef.current === scopeAtStart) {
          firstSendRef.current = null;
        }
      } finally {
        if (isImmediateTurn) {
          setPendingSubmission(prev => (prev?.id === optimisticId ? null : prev));
        }
      }
    } finally {
      // The scope-change effect already released this flag for the new scope; a late settlement of the previous
      // scope's submit must not unlock a submit that the new scope has started since.
      if (effectiveScopeKeyRef.current === scopeAtStart) submittingRef.current = false;
    }
  };

  useComposerHandoff(handoff, {
    active: active && !chat, text, game: activeMode?.id === 'game',
    uploadReady: !loading && !hasPendingApproval, submitReady: signInToSend || canSubmit,
    openAttachments() {
      setMentionMenuSource('attachments');
      setMentionQuery('');
      setMentionCategory('all');
      setMentionMenuOpen(true);
    },
    upload: files => runUploads({ files }, 'handoff'),
    submit: () => signInToSend ? startSignInToSend() : handleSubmit(),
  });
  const handleSubmitRef = useRef<() => Promise<void>>(async () => {});
  handleSubmitRef.current = () => handleSubmit();
  useEffect(() => {
    if (!active || chat) pendingGameBrief.current = null;
    const brief = pendingGameBrief.current;
    if (!brief || text !== brief.text || activeMode?.id !== 'game') return;
    if (!canSubmit || selection.runtimeId !== PILOT_RUNTIME_ID) return;
    void handleSubmitRef.current();
  }, [draftSeed, active, chat, activeMode?.id, canSubmit, text, selection.runtimeId]);
  useEffect(() => {
    if (!autoSendPromptTick) return;
    setAutoSendPromptTick(0);
    if (!canSubmit || submittingRef.current) return;
    void handleSubmitRef.current();
  }, [autoSendPromptTick, canSubmit]);

  const { stageGuestFiles, clearStagedGuestFiles } = usePendingGuestUploads(cloudGuest, awaitingCloudIdentity, files => void runUploads({ files }, 'picker')); clearStagedGuestFilesRef.current = clearStagedGuestFiles;
  const runUploads = async (request: UploadRequest, source: 'picker' | 'handoff' | 'draft' | 'drop' | 'paste' = 'picker') => {
    if (activeUploadIdRef.current !== null) return;
    const all = selectUploads(request);
    const retry = 'retry' in request;
    const skippedNames = retry ? [] : request.dropped?.skippedNames ?? [];
    if (!all.length && !skippedNames.length) return;
    const sessionAtStart = uploadSessionRef.current;
    const mediaSource: MotionSource = retry ? 'retry' : source === 'drop' || source === 'paste' ? source : 'local_upload';
    const trackMedia = showMotionMedia && source !== 'draft' && source !== 'handoff';
    const id = ++uploadSeqRef.current;
    const localCount = showMotionMedia && source !== 'draft' ? localMotionFiles.length : 0;
    const room = Math.max(0, MAX_TURN_ATTACHMENTS - attachmentsRef.current.length - localCount);
    const omitted = [...all.slice(room).map(item => item.upload.path), ...skippedNames];
    const notify = (message: string) => (onNotify ? onNotify(message, 'error') : onError(message));
    if (showMotionMedia && cloudGuest) {
      if (!all.every(({ upload }) => /^(image|video|audio)\//.test(upload.file.type))) {
        void startSignInToSend();
        return;
      }
      const selected = all.slice(0, room).map(({ upload }) => upload.file);
      if (trackMedia && selected.length) rememberFile(selected[0], mediaSource);
      setLocalMotionFiles(previous => [...previous, ...selected]);
      setUploadBatchItems(initialUploadReport(id, [], [], omitted, t));
      if (selected.length) {
        setMentionMenuOpen(false);
        onNotify?.(t('Local preview only. Sign in and send to upload your media.'), 'info');
        requestAnimationFrame(() => composerRef.current?.focus());
      }
      return;
    }
    if (cloudGuest) { stageGuestFilesForSignIn(all.slice(0, room).map(({ upload }) => upload.file), stageGuestFiles, [uploadInputRef, folderInputRef], () => void startSignInToSend({ pickerEntryId: newTrackingId() })); return; }
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    activeUploadIdRef.current = id;
    setUploading(true);
    try {
      const { added, uploaded, failed, uploadedMedia, authMessage } = await uploadBatch(all.slice(0, room), {
        id, chatId: activeUploadChatIdRef.current, signal: controller.signal, t,
        insert: attachment => {
          // Uploaded media lives in the thumbnail tray. Explicit @ mentions stay in the prompt.
          if (showUploadTile && isMotionMedia(attachment)) return;
          composerRef.current?.insertMention(attachment, { replaceTrigger: false, handoffUpload: source === 'handoff' });
        },
      });
      if (uploadedMedia && mountedRef.current && activeRef.current) onResourcesUploaded?.();
      if (uploadSessionRef.current !== sessionAtStart) return;
      const next = [...attachmentsRef.current];
      for (const item of added) {
        if (!next.some(existing => resourceKey(existing) === resourceKey(item))) next.push(item);
      }
      if (added.length) {
        if (trackMedia) rememberPreview(attachmentsRef.current, next.slice(0, MAX_TURN_ATTACHMENTS), mediaSource);
        attachmentsRef.current = next.slice(0, MAX_TURN_ATTACHMENTS);
        onAttachmentsChange(attachmentsRef.current);
      }
      if (retry) {
        setUploadBatchItems(prev => updateUploadReport(prev, [...failed, ...uploaded]));
      } else {
        setUploadBatchItems(initialUploadReport(id, failed, uploaded, omitted, t));
      }
      if (authMessage) {
        await reportAuthFailure({ status: 401, code: 'auth_required' });
      } else if (failed.length) {
        const shown = failed.map(item => `${item.name} (${item.reason})`).join('; ');
        notify(`${failed.length} files were not uploaded: ${shown}`);
      }
      if (omitted.length) {
        notify(`A message can carry ${MAX_TURN_ATTACHMENTS} files; ${omitted.length} more were not added: ${omitted.join(', ')}`);
      }
      if (added.length) {
        if (!retry) setMentionMenuOpen(false);
        requestAnimationFrame(() => composerRef.current?.focus());
      }
      return !failed.length && uploaded.length === all.length;
    } finally {
      if (uploadAbortRef.current === controller) uploadAbortRef.current = null;
      if (activeUploadIdRef.current === id) {
        activeUploadIdRef.current = null;
        setUploading(false);
        if (!retry) {
          if (uploadInputRef.current) uploadInputRef.current.value = '';
          if (folderInputRef.current) folderInputRef.current.value = '';
        }
      }
    }
  };

  const handleRetryFailedUploads = (targetKey?: string) => runUploads({ retry: uploadBatchItemsRef.current, targetKey });

  const isExternalHandoffReady = Boolean(chat && !chat.messages.length && !effectivePendingSubmission && chat.externalHandoff && !loading && !loadFailed);
  const activeMotionArtifact = (chat?.artifacts ?? activeArtifacts ?? []).find(
    item => item.kind === 'motion-project' && Boolean(item.projectId),
  ) ?? null;
  const activeDesignArtifact = (chat?.artifacts ?? activeArtifacts ?? []).find(
    item => item.kind === 'design-project' && Boolean(item.projectId),
  ) ?? null;
  const activeTvArtifact = (chat?.artifacts ?? activeArtifacts ?? []).find(
    item => isTvStudioArtifact(item),
  ) ?? null;
  const isMotionProjectReady = Boolean(
    chat
    && !chat.messages.length
    && !effectivePendingSubmission
    && activeMotionArtifact
    && !loading
    && !loadFailed
    && !isExternalMirrorView
    && !isExternalHandoffReady,
  );
  const isDesignProjectReady = Boolean(
    chat
    && !chat.messages.length
    && !effectivePendingSubmission
    && activeDesignArtifact
    && !loading
    && !loadFailed
    && !isExternalMirrorView
    && !isExternalHandoffReady
    && !isMotionProjectReady,
  );
  const isTvProjectReady = Boolean(
    opentvCloudEnabled
    && chat
    && !chat.messages.length
    && !effectivePendingSubmission
    && activeTvArtifact
    && !loading
    && !loadFailed
    && !isExternalMirrorView
    && !isExternalHandoffReady
    && !isMotionProjectReady
    && !isDesignProjectReady,
  );
  const hasCreationLanding = Boolean(
    !chat?.messages.length
    && !effectivePendingSubmission
    && !loading
    && !loadFailed
    && !isExternalMirrorView
    && !isExternalHandoffReady
    && !isMotionProjectReady
    && !isDesignProjectReady
    && !isTvProjectReady,
  );
  const startingPendingChat = Boolean(!chat && effectivePendingSubmission);
  const hasModeLanding = hasCreationLanding && Boolean(activeMode);
  const showMotionMedia = Boolean(motionTabs && hasModeLanding);
  const showUploadTile = showMotionMedia || (isHomeComposer && !detailItem);
  const showDesignLandingTabs = activeMode?.id === 'design' && hasModeLanding && !isExternalHandoffReady && !startingPendingChat;
  const showGameLandingTabs = Boolean(activeMode?.id === 'game' && hasModeLanding && !isExternalHandoffReady && !startingPendingChat);
  // A skill chip makes Lexical nonempty even before the user writes a brief.
  const inlineSkill = isHomeComposer && inlineMentions.length === 1 && isSkillResource(inlineMentions[0])
    && !segments.some(segment => segment.type === 'text' && segment.text.trim())
    ? inlineMentions[0] : null;
  const inlineKeySet = new Set(inlineMentions.map(resourceKey));
  const detached = attachments.filter(item => !(detailItem && isSkillResource(item)) && !inlineKeySet.has(resourceKey(item)));
  const motionMedia = showUploadTile ? detached.filter(isMotionMedia) : [];
  const { rememberFile, rememberPreview } = useMotionPreviewTracking({
    visible: showMotionMedia, active, tracking: motionTracking,
    starters: showPromptStarters ? visibleStarters : null, media: motionMedia, localFiles: localMotionFiles,
  });
  const trayAttachments = showUploadTile ? detached.filter(item => !isMotionMedia(item)) : detached;
  const composerPlacement = <div className="om-sa-composer-placement" ref={mountComposer} />;
  const hasGameLanding = activeMode?.id === 'game' && hasModeLanding;
  const hasStudioLandingWithoutHeader = (activeMode?.id === 'design' || activeMode?.id === 'motion') && hasModeLanding;
  const hideGameLandingHeader = (hasGameLanding && (playingGameId !== null || (sidebarOpen && !chat && !viewerOpen)))
    || (hasStudioLandingWithoutHeader && sidebarOpen && !chat && !viewerOpen && !onBack);
  const changeLandingOptions = (patch: Partial<ModeComposerOptions>, explicitKeys: readonly string[] = Object.keys(patch)) => {
    if (isHomeComposer && patch.gameTemplate === null) {
      setHomeGame(null);
      return;
    }
    if (patch.motionEngine === 'video-model') setSelectedStarter(null);
    const hasRemix = Boolean(modeOptionsRef.current.gameTemplate);
    updateModeOptions(patch, explicitKeys);
    if (patch.gameTemplate) {
      firstSendRef.current = null;
      selectedRemix.current = gameRemixIntent(patch.gameTemplate);
      prepareGameRemix(patch.gameTemplate);
    } else if (patch.gameTemplate === null && hasRemix) {
      firstSendRef.current = null;
      selectedRemix.current = null;
      setGameExampleDraft('');
      dismissRemixGlow();
    }
  };
  const starterTemplateLabel = homeGameLabel ?? (isHomeComposer ? projectStarter?.label : starterTemplate?.title);
  const templateTitle = starterTemplateLabel ?? (gameTemplate && localizedGameTitle(gameTemplate, locale));
  const removeTemplate = () => {
    if (starterTemplate) setSelectedStarter(null);
    else if (gameTemplate) changeLandingOptions({ gameTemplate: null });
  };
  const templateChip = templateTitle && (
    <ComposerAttachmentChip
      className={`om-sa-template-chip${gameTemplate ? ' om-sa-game-remix-chip' : ''}`}
      icon={starterTemplate ? resourceIcon(starterTemplate) : 'gamepad-line'}
      title={starterTemplateLabel ?? t('Remix · {title}', { title: templateTitle })}
      removeLabel={t('Remove {title}', { title: templateTitle })}
      onRemove={removeTemplate}
    />
  );
  const changeCreationType = (next: CreationType) => startTransition(() => {
    setMentionMenuOpen(false);
    setSkillsOpen(false);
    if (next !== 'agent') {
      setVisitedMedia(current => current.includes(next) ? current : [...current, next]);
    }
    setCreationType(next);
  });
  const sendAction = !busy && (sessionRetry ? (
    <Button
      variant="plain" className="om-sa-send-btn"
      aria-label={t('Retry')} title={t('Could not update account')}
      disabled={sessionRetry.pending} onClick={sessionRetry.retry}
    >
      {sessionRetry.pending ? <RiLoader4Line size={18} /> : <RiRefreshLine size={18} />}
    </Button>
  ) : isHomeComposer ? (
    <HomeSendButton label={signInToSend ? t('Sign in to send') : t('Send')}
      loading={sending || startingSignIn || scaffoldingGame}
      disabled={signInToSend ? startingSignIn || (!detailItem && !hasDraft) : !canSubmit}
      onClick={() => void (signInToSend ? startSignInToSend() : handleSubmit())} />
  ) : (
    <Button
      variant="plain"
      className={showMotionMedia || showDesignLandingTabs || showGameLandingTabs ? 'om-sa-send-btn hf-od-primary' : 'om-sa-send-btn'}
      // A native hint keeps the button a direct child of the dock frame, which its layout rules expect.
      title={signInToSend ? t('Sign in to send') : undefined}
      data-ready={canSubmit || (signInToSend && hasDraft) || undefined}
      data-sending={(sending || Boolean(effectivePendingSubmission) || scaffoldingGame || startingSignIn) || undefined}
      aria-label={signInToSend ? t('Sign in to send')
        : editingQueuedId ? t('Save queued message')
        : isRunning ? t(followUpBehavior === 'queue' ? 'Queue message' : 'Steer') : t('Send')}
      disabled={signInToSend ? startingSignIn : !canSubmit}
      onClick={() => {
        const clickId = trackSend('send_button');
        void (signInToSend ? startSignInToSend() : handleSubmit(undefined, clickId));
      }}
      icon={<RemixIcon size={(showDesignLandingTabs || showMotionMedia || showGameLandingTabs) && !sending && !effectivePendingSubmission && !scaffoldingGame && !startingSignIn && !editingQueuedId ? 16 : 18} className={showDesignLandingTabs || showMotionMedia || showGameLandingTabs ? 'om-sa-send-arrow' : undefined} name={
        (sending || Boolean(effectivePendingSubmission) || scaffoldingGame || startingSignIn) ? 'loader-4-line'
          : editingQueuedId ? 'check-line'
          : (activeMode?.id === 'design' || activeMode?.id === 'motion' || activeMode?.id === 'game') ? 'arrow-up-line' : 'arrow-right-line'
      } />}
    />
  ));
  const artifactCount = chat?.artifacts.length ?? 0;
  const gameHeroOnScreen = activeMode?.id === 'game' && !chat?.messages.length && !effectivePendingSubmission && !isExternalHandoffReady;
  const gameIntegratedComposer = activeMode?.id === 'game' && !isExternalHandoffReady && !startingPendingChat;
  const designIntegratedComposer = activeMode?.id === 'design' && !isExternalHandoffReady && !startingPendingChat;
  const motionIntegratedComposer = activeMode?.id === 'motion' && !isExternalHandoffReady && !startingPendingChat;
  const integratedComposer = designIntegratedComposer || motionIntegratedComposer || gameIntegratedComposer;
  const compactAgentPicker = integratedComposer || isGameStudioRoute || isHomeComposer;
  const exampleIdle = !isRunning && !sending && !hasPendingApproval && !editingQueuedId && !starterTemplate && !remixBorderGlow;
  const examplePrompt = mediaThread ? undefined : (showDesignLandingTabs && exampleIdle && !designReferenceUrl(modeOptions)
    ? t(designModuleExamplePrompt(modeOptions.designFormat, modeOptions.designScenario)) : undefined)
    ?? (showGameLandingTabs && exampleIdle && !modeOptions.gameTemplate && !scaffoldingGame
      ? (modeOptions.gameGenre ? t(genrePlaceholders[modeOptions.gameGenre]) : placeholderPrompts[Math.max(0, starterPlaceholderIndex) % Math.max(1, placeholderPrompts.length)]) : undefined)
    ?? (hasCreationLanding && showPromptSuggestions && !modeOptions.gameTemplate && !starterTemplate && !remixBorderGlow && !scaffoldingGame && starterPlaceholderIndex >= 0 && placeholderPrompts.length > 0
      ? motionTab?.prompt ?? placeholderPrompts[starterPlaceholderIndex % placeholderPrompts.length] : undefined);
  useStarterPromptViewTracking({ active, hasVisibleStarterPlaceholder: Boolean(examplePrompt), isHomeComposer, routeCtx, starterStudio });
  // Motion's opaque input sits above the dock and its starter row. Sweep only the input.
  const landingComposer = detailItem ? null : activeMode?.id === 'coding' || (!activeMode && !isHomeComposer)
    ? composerPlacement
    : <DockableModeComposer home={isHomeComposer} ref={dockRef} scrollRef={listRef} mountEditor={mountComposer}
        focusEditor={focusEditor} templateRevision={showMotionMedia ? 0 : templateRevision}
        remixGlow={remixBorderGlow && activeMode?.id === 'game'}
        onDismissRemixGlow={dismissRemixGlow}
        onComposerFocusCapture={handleComposerFocusCapture}
        preview={text.trim() || ((isHomeComposer || integratedComposer) && examplePrompt) || getModeComposerPlaceholder(activeMode, modeOptions, t)}
        action={sendAction} />;
  // Inside a Game Studio conversation the composer stays plain (attach, agent, send): the game's options
  // were picked on the landing page and still travel with each message.
  const gameConversation = activeMode?.id === 'game' && !gameHeroOnScreen;
  const openTopBarResourcePicker = (category: ResourceCategoryTab) => {
    setMentionCategory(mapResourceTabToMentionCategory(category));
    setMentionMenuSource('plus');
    setMentionQuery('');
    setMentionMenuOpen(true);
  };
  const openTopBarModelSettings = () => {
    if (onOpenModelSettings) onOpenModelSettings();
    else onOpenAgentSettings();
  };
  const modeTopBar = activeMode && !isExternalHandoffReady && !designIntegratedComposer && !startingPendingChat ? (
    <Suspense fallback={null}>
      <LazyModeComposerTopBar
        active={active}
        modeId={activeMode.id}
        options={modeOptions}
        attachments={attachments}
        disabled={sending || hasPendingApproval}
        // New briefs use the default game format on the landing screen.
        showPlayableAdSwitch={!gameHeroOnScreen}
        onChange={changeLandingOptions}
        onCatalogChange={handleCatalogChange}
        onOpenResourcePicker={openTopBarResourcePicker}
        onOpenModelSettings={openTopBarModelSettings}
      />
    </Suspense>
  ) : null;
  const designHeaderBar = designIntegratedComposer && !hasModeLanding && !startingPendingChat ? (
    <Suspense fallback={null}>
      <LazyModeComposerTopBar
        active={active}
        modeId="design"
        designSlot="header"
        options={modeOptions}
        attachments={attachments}
        disabled={sending || hasPendingApproval}
        onChange={changeLandingOptions}
        onOpenResourcePicker={openTopBarResourcePicker}
        onOpenModelSettings={openTopBarModelSettings}
      />
    </Suspense>
  ) : null;
  const randomInspiration = !chat && !effectivePendingSubmission && (promptStarters.length > 0 || randomInspirations.length > 0) && (
    <Button
      type="button"
      variant="plain"
      className={isHomeComposer ? 'om-sa-inspire-btn om-creation-mode-trigger' : 'om-sa-inspire-btn'}
      disabled={loading || sending || scaffoldingGame || hasPendingApproval}
      onClick={handlePickRandomStarter}
    >
      {isHomeComposer ? <HomeInspirationIcon /> : <RiSparklingLine size={14} />}
      <span>{t('Random inspiration')}</span>
    </Button>
  );
  const agentModelPicker = (
    <AgentModelPicker
      studioId={pickerStudioId}
      onGuestPick={cloudGuest ? pickerEntryId => startSignInToSend({ pickerEntryId }) : undefined}
      open={modelMenuOpen}
      onOpenChange={setModelMenuOpen}
      disabled={sending || modelSwitching || (activeRuntime?.id !== PILOT_RUNTIME_ID && busy)}
      selection={selection}
      compact={compactAgentPicker}
      activeAgent={activeAgent}
      activeRuntime={activeRuntime}
      runtimes={runtimes}
      runtimeOnline={runtimeOnline}
      runtimesLoading={runtimesLoading}
      onRefreshRuntimes={onRefreshRuntimes}
      engineChoices={engineChoices}
      noRunnableAgent={!cloud && agentsLoaded && runnableEngines.length === 0}
      browsingEngine={browsingEngine}
      inspectingEngine={inspectingEngine}
      onBrowseEngine={setBrowsingEngine}
      onChangeSelection={next => { clearPendingAutoSend(); onChangeSelection(next); }}
      onOpenRuntimeSettings={onOpenRuntimeSettings}
      onOpenAgentSettings={onOpenAgentSettings}
      mediaToolsExpected={!codingConversation}
    />
  );
  const footerControlMode = designIntegratedComposer ? 'design' : gameHeroOnScreen && !startingPendingChat ? 'game' : null;
  const studioFooterControls = footerControlMode ? (
    <Suspense fallback={null}>
      <LazyModeComposerTopBar
        active={active} modeId={footerControlMode}
        designSlot={footerControlMode === 'design' ? 'footer' : undefined}
        gameSlot={footerControlMode === 'game' ? 'footer' : undefined}
        showPlayableAdSwitch={footerControlMode !== 'game'}
        options={modeOptions} attachments={attachments} disabled={sending || hasPendingApproval}
        onChange={changeLandingOptions} onCatalogChange={handleCatalogChange}
        onOpenResourcePicker={openTopBarResourcePicker} onOpenModelSettings={openTopBarModelSettings}
      />
    </Suspense>
  ) : null;

  const selectMotionScene = (index: number) => {
    const nextIndex = index === motionTabIndex ? -1 : index;
    const nextScene = motionTabs?.[nextIndex]?.scene;
    const tab = motionTabs?.[index];
    const traceId = selectScene(nextScene);
    if (tab) entries.scene(tab.scene, index + 1, nextIndex < 0, traceId);
    if (!starterTemplate && !text.trim()) {
      if (nextScene === 'social') {
        aspectBeforeSocial.current = modeOptions.motionAspect;
        changeLandingOptions({ motionAspect: '9:16' });
      } else if (activeScene === 'social' && aspectBeforeSocial.current && modeOptions.motionAspect === '9:16') {
        changeLandingOptions({ motionAspect: aspectBeforeSocial.current });
      }
    }
    if (nextScene !== 'social') aspectBeforeSocial.current = null;
  };

  const sidebarTriggerHost = active && (routedChatId || chat || (isHomeComposer && media.active) || isMotionHeader || playingGameId != null) && setSidebarTriggerHost && (
    <span ref={setSidebarTriggerHost} className="om-sa-sidebar-trigger-host" />
  );
  const headerNavigation = (
    <>
      {sidebarTriggerHost}
      {onBack && <WorkspaceBack inline fallback={onBack} />}
      {!sidebarOpen && (
        <Tooltip label={t('Open sidebar')}>
          <IconButton
            variant="ghost"
            className="motion-icon-button"
            aria-label={t('Open sidebar')}
            onClick={onOpenSidebar}
            icon={<RemixIcon name="side-bar-line" size={16} />}
          />
        </Tooltip>
      )}
    </>
  );
  const skillDetail = detailItem ? (
    <SkillDetail item={detailItem} onClose={closeDetail} busy={uploading || sending || Boolean(effectivePendingSubmission)}
      menuOpen={mentionMenuOpen || modelMenuOpen}>
      {composerPlacement}
    </SkillDetail>
  ) : null;
  if (isHomeComposer && mediaThread) {
    return <CreationHome conversation={{
      thread: mediaThread, media, active, headerNavigation,
      renderAgent: switchMode => <>{skillDetail ?? composerPlacement}{renderComposer(switchMode)}</>,
    }} />;
  }
  const stream = (
    <section
      ref={entries.host}
      className="om-sa-stream"
      data-mode={activeMode?.id || undefined}
      aria-label={t('Super Agent conversation')}
      onDragOver={event => {
        if (!event.dataTransfer?.types?.includes('Files')) return;
        // Always claim the file drag so dropping while uploads are disabled cannot navigate the tab away.
        event.preventDefault();
        if (mediaMode) return;
        if (loading || hasPendingApproval) {
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
          setDragging(false);
          return;
        }
        setDragging(true);
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node)) {
          setDragging(false);
        }
      }}
      onDrop={event => {
        event.preventDefault();
        setDragging(false);
        if (mediaMode || loading || hasPendingApproval) return;
        const sessionAtDrop = uploadSessionRef.current;
        void collectDroppedFiles(event.dataTransfer).then(dropped => {
          if (uploadSessionRef.current !== sessionAtDrop) return;
          void runUploads({ files: null, dropped }, 'drop');
        });
      }}
    >
      {dragging && (
        <div className="om-sa-drop-overlay" aria-hidden="true">
          <RiUpload2Line size={28} />
          <strong>{t('Drop files or folders to attach to this conversation')}</strong>
        </div>
      )}

      {hideGameLandingHeader && sidebarTriggerHost}
      {!hideGameLandingHeader && <header className="om-sa-stream-head">
        <div className="om-sa-stream-head-left">
          {headerNavigation}
          {chat ? (
            <ConversationTitle key={chat.id} presentation={headerPresentation} title={chat.title}
              editing={renaming} onEditingChange={setRenaming} onRename={onRenameChat} />
          ) : effectivePendingSubmission ? (
            <span className="om-sa-stream-title" data-pending="true">
              <ConversationTitleIcon presentation={headerPresentation} />
              <span>{effectivePendingSubmission.title || effectivePendingSubmission.text.slice(0, 60) || t('New conversation')}</span>
            </span>
          ) : null}
          {chat && !renaming && chat.projectDir && !isInternalManagedStorageDir(chat.projectDir) && (
            chat.intent === 'coding'
            || Boolean(chat.workingDir)
            || !/^(?:games|design|projects|work)\/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(compactDirLabel(chat.projectDir))
          ) && (
            <Tooltip label={t('Project directory: {path}', { path: chat.projectDir })}>
              <Button
                variant="plain"
                type="button"
                className="om-sa-head-dir-btn"
                aria-label={t('Copy project directory')}
                onClick={() => onCopyText(chat.projectDir!)}
              >
                <RiFolderLine size={13} />
                <span>{compactDirLabel(chat.projectDir)}</span>
              </Button>
            </Tooltip>
          )}
          {chat && (chat.state !== 'idle' || hasPendingApproval) && (() => {
            const headerState = hasPendingApproval ? 'waiting' : chat.state;
            if (headerState === 'running') return null;
            return (
              <span
                className="om-badge om-sa-head-status-badge"
                data-state={headerState}
              >
                {headerState === 'waiting' && (
                  <span className="om-sa-head-status-icon" aria-hidden="true">
                    <RiShieldCheckLine size={12} />
                  </span>
                )}
                <span>{t(headerState === 'waiting' ? 'Approval needed' : headerState === 'failed' ? 'Stopped' : 'Cancelled')}</span>
              </span>
            );
          })()}
        </div>
        {(routedChatId || !(hasCreationLanding && isHomeComposer)) && (
          <div className="om-sa-stream-head-actions">
            <SessionActions />
          </div>
        )}
      </header>}

      <div
        ref={listRef}
        className="om-sa-messages"
        onScroll={() => {
          const el = listRef.current;
          if (!el) return;
          if (isHomeComposer && modelMenuOpen) setModelMenuOpen(false);
          followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
        }}
      >
        {loading ? (
          <div className="om-sa-loading" role="status" aria-label={t('Loading conversation…')}>
            <OpenDesignLoadingMark height={26} />
            <span className="om-muted">{t('Loading conversation…')}</span>
          </div>
        ) : loadFailed ? (
          <div className="om-empty om-sa-empty-state" role="alert">
            <RiErrorWarningLine size={28} />
            <h2>{t('Could not load conversation')}</h2>
            {(loadFailureStatus === 403 || loadFailureStatus === 404) && (
              <p className="om-muted">{t('This conversation is unavailable or belongs to another workspace.')}</p>
            )}
            <div className="om-sa-empty-state-actions" style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
              {onBackHome && (loadFailureStatus === 403 || loadFailureStatus === 404) && (
                <Button size="sm" variant="primary" className="om-button h-auto" onClick={onBackHome}>
                  <RiArrowLeftLine size={15} />
                  <span>{t('Back to home')}</span>
                </Button>
              )}
              <Button size="sm" variant="ghost" className="om-button h-auto" onClick={onRetryLoad}>
                <RiRefreshLine size={15} />
                <span>{t('Retry')}</span>
              </Button>
              {onBackHome && loadFailureStatus !== 403 && loadFailureStatus !== 404 && (
                <Button size="sm" variant="ghost" className="om-button h-auto" onClick={onBackHome}>
                  <RiArrowLeftLine size={15} />
                  <span>{t('Back to home')}</span>
                </Button>
              )}
            </div>
          </div>
        ) : (() => {
          const displayChat = buildOptimisticDisplayChat({
            chat,
            pendingSubmission: effectivePendingSubmission,
            headerIntent: headerPresentation.intent,
            engine: selection.engine,
            model: selection.model,
            permissionMode,
            connectingLabel: chat
              ? agentLabelFor(chat.engine, selection.model !== 'default' ? selection.model : chat.model)
              : activeAgent?.label ?? selection.engine,
            preparingGameToolName: 'openmotion_game_create',
            fallbackTitle: t('New conversation'),
          });
          return (
          <div key={displayChat ? `chat:${effectiveScopeKey}` : (externalMirrorGame ? `external:${externalMirrorGame.id}` : (activeMode?.id ?? 'welcome'))} className="om-sa-stream-transition">
            {isExternalMirrorView && externalMirrorGame ? (
              <Suspense fallback={null}>
                <LazyExternalMcpHandoffPanel
                  game={externalMirrorGame}
                  viewerOpen={viewerOpen}
                  takingOver={takingOverExternalGame}
                  onTakeOver={game => onTakeOverExternalGame?.(game)}
                  onOpenPreview={() => onOpenExternalMirrorPreview?.()}
                />
              </Suspense>
            ) : !displayChat?.messages.length ? (
              displayChat?.externalHandoff ? (
                <Suspense fallback={null}>
                  <LazyExternalHandoffReadyPanel
                    handoff={displayChat.externalHandoff}
                    onPickPrompt={prompt => {
                      if (sending || scaffoldingGame || submittingRef.current) return;
                      fillExampleDraft(prompt);
                      focusEditor();
                    }}
                  />
                </Suspense>
              ) : isMotionProjectReady && activeMotionArtifact ? (
                <div className="om-empty om-sa-viewer-empty">
                  <RiMovieLine size={24} />
                  <strong>{activeMotionArtifact.title}</strong>
                  <p>{t('Describe what you want Super Agent to change…')}</p>
                  {!viewerOpen && (
                    <Button
                      variant="ghost"
                      size="xs"
                      type="button"
                      onClick={() => onOpenArtifactId(activeMotionArtifact.id)}
                    >
                      <RiMovieLine size={14} />
                      <span>{t('Open Motion Editor')}</span>
                    </Button>
                  )}
                </div>
              ) : isDesignProjectReady && activeDesignArtifact ? (
                <div className="om-empty om-sa-viewer-empty">
                  <RiLayoutLine size={24} />
                  <strong>{activeDesignArtifact.title}</strong>
                  <p>{t('Describe what you want Super Agent to change…')}</p>
                  {!viewerOpen && (
                    <Button
                      variant="ghost"
                      size="xs"
                      type="button"
                      onClick={() => onOpenArtifactId(activeDesignArtifact.id)}
                    >
                      <RiLayoutLine size={14} />
                      <span>{t('Design Studio')}</span>
                    </Button>
                  )}
                </div>
              ) : isTvProjectReady && activeTvArtifact ? (
                <div className="om-empty om-sa-viewer-empty">
                  <RiClapperboardLine size={24} />
                  <strong>{activeTvArtifact.title}</strong>
                  <p>{t('Describe what you want Super Agent to change…')}</p>
                  {!viewerOpen && (
                    <Button
                      variant="ghost"
                      size="xs"
                      type="button"
                      onClick={() => onOpenArtifactId(activeTvArtifact.id)}
                    >
                      <RiClapperboardLine size={14} />
                      <span>{t('Short Drama Studio')}</span>
                    </Button>
                  )}
                </div>
              ) : activeMode ? (
            <Suspense fallback={landingComposer}>
            <ModeResourceShowcase
              active={active}
              browseGameTemplates={browseGameTemplates}
              browseGameNews={browseGameNews}
              mode={activeMode}
              showTabSweep={!motionSweepDismissed}
              motionScenes={motionTabs && hasModeLanding ? {
                tabs: motionTabs,
                selectedIndex: motionTabIndex,
                showSweep: !motionSweepDismissed,
                disabled: sending || hasPendingApproval,
                onSelect: index => {
                  selectMotionScene(index);
                  focusEditor();
                },
              } : undefined}
              attachments={attachments}
              composerText={exampleDraftRef.current?.source === 'appended' ? exampleDraftRef.current.text : text}
              modeOptions={modeOptions}
              playingGameId={playingGameId}
              onChangeModeOptions={changeLandingOptions}
              onToggleAttachment={toggleResourceAttachment}
              onPlayGame={onPlayGame}
              onDeployGame={onDeployGame}
              onRemixGame={onRemixGame}
              latestRemixedGame={latestRemixedGame}
              onSurpriseMe={onSurpriseMe}
              onGameLibraryCount={onGameLibraryCount}
              onPreloadGameFeed={onPreloadGameFeed}
              composer={landingComposer}
              onApplyTemplate={handleApplyTemplate}
              onFocusComposer={focusModeComposer}
              onPickPrompt={(prompt, meta) => {
                if (sending || scaffoldingGame || submittingRef.current) return;
                if (meta?.motionTemplate && meta.motionPosition) entries.template(meta.motionTemplate.id, meta.motionPosition);
                if (meta?.promptMode === 'append' || meta?.promptMode === 'remove') {
                  const editor = composerRef.current;
                  const current = editor?.getSnapshot() ?? { text, segments, mentions: inlineMentions };
                  const next = meta.promptMode === 'remove' ? removeFreeAssetPromptFromSnapshot(current, prompt, meta.assetId) : appendFreeAssetPromptToSnapshot(current, prompt, meta.assetId);
                  exampleDraftRef.current = null;
                  setText(next.text);
                  editor?.setStructuredContent(next.text, next.segments, next.mentions);
                  if (meta.promptMode === 'append') { focusModeComposer(); applyPickedPromptMeta(meta); }
                  return;
                }
                // A gallery pick and its starter must submit the same project, brief and settings.
                const starter = motionTabs && meta?.motionTemplate
                  ? promptStarters.find(card => card.projectTemplate?.id === meta.motionTemplate?.id)
                  : undefined;
                if (starterStudio === 'motion') setSelectedStarter(starter?.id ?? meta?.motionTemplate ?? null);
                if (starter?.motionOptions) updateModeOptions(starter.motionOptions);
                const brief = starter?.prompt ?? prompt;
                if (preserveStudioDraft) {
                  applyDraftExample(brief);
                } else {
                  fillExampleDraft(brief);
                }
                focusModeComposer();
                applyPickedPromptMeta(meta);
                if (meta?.autoSend && !busy) setAutoSendPromptTick(value => value + 1);
              }}
              onOpenAllResources={category => {
                focusModeComposer();
                setMentionCategory(mapResourceTabToMentionCategory(category ?? 'all'));
                setMentionMenuSource('plus');
                setMentionQuery('');
                setMentionMenuOpen(true);
              }}
              onOpenGameStudio={onOpenGameStudio}
              onOpenInDesignStudio={onOpenInDesignStudio}
              onOpenMotionEditor={onOpenMotionEditor}
              motionEditorDisabled={motionEditorDisabled}
            />
            </Suspense>
          ) : (
            <CreationHome
              active={active}
              templates={homeTemplates}
              onModeIntent={() => {
                void warmModule(() => import('./ModeResourceShowcase'));
                void warmModule(() => import('./ModeComposerControls'));
              }}
              onHomePrompt={(prompt, starter?: StudioPromptStarter) => {
                setCreationType('agent');
                applyHomeExample(prompt, starter);
              }}
              composer={landingComposer}
              media={{ owner: draftOwner, visited: visitedMedia, type: mediaMode ? creationType : 'agent', scrollRef: listRef,
                guest: cloudGuest, onJobs: (jobs, tool) => media.append(undefined, jobs, tool, { navigate: creationTypeRef.current === tool.kind }), onChange: changeCreationType }}
              examples={isHomeComposer && showPromptStarters && (
                <HomePromptOptions skills={homeSkills} />
              )}
              onOpenModelHub={onOpenModelHub}
              onEnterMode={(mode, designModule, options) => {
                if (mode === 'game' && onOpenGameStudio && onChangeRequestedMode) {
                  onOpenGameStudio();
                  return;
                }
                if (onChangeRequestedMode && (mode === 'design' || (mode === 'motion' && options?.motionEngine !== 'video-model'))) {
                  if (options || designModule) pendingStarter.current = { mode, designModule, options };
                  else focusComposerAfterModeChange();
                  if (mode === 'design') onChangeRequestedMode(mode, designModule ?? null);
                  else onChangeRequestedMode(mode);
                  return;
                }
                // Standalone workspaces switch locally without a mode route.
                resetModeOptions();
                applyHomeStarter({ mode, designModule, options });
                if (mode === 'game') onOpenGameStudio?.();
              }}
            />
          )
        ) : (
          <>
          {displayChat && (
          <Suspense fallback={<div className="om-sa-loading"><OpenDesignLoadingMark height={26} /></div>}>
            <LazyExecutionTimeline
              chat={displayChat}
              busy={busy || Boolean(effectivePendingSubmission)}
              sending={sending || scaffoldingGame || Boolean(effectivePendingSubmission)}
              hideApprovals
              continueDisabled={sending || modelSwitching || scaffoldingGame || busy || hasPendingApproval || runnableEngines.length === 0}
              engineLabel={agentLabelFor(displayChat.engine, displayChat.model)}
              activeViewerArtifactId={activeViewerArtifactId}
              failedExportIds={failedExportIds}
              onOpenArtifactId={onOpenArtifactId}
              onOpenMediaArtifact={onOpenMediaArtifact}
              onFocusTvCanvasNodes={onFocusTvCanvasNodes}
              onAdjustTvQuote={request => {
                applyDraftExample(request);
                focusModeComposer();
              }}
              onContinueTvWorkflow={(prompt, hiddenInstructions) => void onSend(prompt, {
                ...(hiddenInstructions ? { hiddenInstructions, overrideAttachments: [] } : {}),
                interactionTrack: 'direct',
                supportsChoiceCard: false,
                keepDraftAttachments: true,
              })}
              onOpenChangedFile={onOpenChangedFile}
              onPreviewAttachment={onPreviewAttachment}
              onOpenFilePath={onOpenFilePath}
              onOpenWebUrl={onOpenWebUrl}
              onCopyText={onCopyText}
              onNotify={onNotify}
              onRateTurn={onRateTurn}
              onOpenAccountSettings={onOpenAccountSettings}
              onTriggerActionCard={onTriggerActionCard}
              onResumeAfterAccount={onResumeAfterAccount}
              onOpenActionCardSettings={onOpenActionCardSettings}
              onOpenInDesignStudio={onOpenInDesignStudio}
              onOpenInMotionStudio={onOpenInMotionStudio}
              onOpenInAssets={onOpenInAssets}
              onOpenInBrandKit={onOpenInBrandKit}
              onApprove={onApprove}
              onChooseModel={() => setModelMenuOpen(true)}
              fallbackCloudModel={fallbackCloudModel}
              onRecoverTurn={recoverTurn}
              onContinue={() => void onSend(t('Continue from where you stopped and finish the task.'), DIRECT_KEEP_ATTACHMENTS_OPTS)}
              onExpandMarketingKit={heroArtifact => void onSend(buildMarketingKitExpandPrompt(heroArtifact.title, t), DIRECT_KEEP_ATTACHMENTS_OPTS)}
              onSubmitChoiceCard={async submission => {
                const instantChoice = await trySubmitInstantStarterChoiceCard({
                  displayChat, selections: submission.response.selections, cloudGuest, attachments: attachmentsRef.current,
                  onResolveInstantHandoff, onHandoffInstantStarter,
                  startSignIn: handoff => void startSignInToSend({ instantHandoffOverride: handoff }),
                });
                if (instantChoice.handled) return instantChoice.result;
                const prevDraft = activeChoiceCardDraftRef.current;
                activeChoiceCardDraftRef.current = null;
                const { originUser } = findChoiceCardOriginTurn(displayChat.messages, submission.response.cardId);
                try {
                  const ok = await onSend(submission.text, {
                    ...(originUser?.mode ? { mode: originUser.mode } : {}),
                    ...(originUser?.contextTags?.length ? { contextTags: originUser.contextTags } : {}),
                    ...(originUser?.hiddenInstructions?.trim() ? { hiddenInstructions: originUser.hiddenInstructions } : {}),
                    interactionTrack: 'direct',
                    supportsChoiceCard: false,
                    choiceCardResponse: submission.response,
                    keepDraftAttachments: true,
                  });
                  if (!ok && prevDraft) {
                    activeChoiceCardDraftRef.current = prevDraft;
                  }
                  return ok;
                } catch (error) {
                  if (prevDraft) activeChoiceCardDraftRef.current = prevDraft;
                  throw error;
                }
              }}
              onChoiceCardDraftChange={draft => {
                activeChoiceCardDraftRef.current = draft;
              }}
              agentRecovery={authRecovery}
              onSignInAgent={signInTarget ? () => setSignInAgentId(signInTarget.id) : undefined}
              onSwitchAgent={engineId => void resendFailedTurn(engineId)}
              onRetryTurn={() => resendFailedTurn()} onResendTurn={msg => (msg.text.trim() ? onSend(msg.text, buildResendTurnOptions(msg)) : false)}
            />
            <SuspenseMountSignal onMount={scrollTimelineToBottom} />
          </Suspense>
          )}
          {(() => {
            // The note follows the game in the viewer; with none on screen it keeps the last game this
            // conversation showed, so a hand-off does not vanish when the viewer closes. Its buttons act
            // on that game, never on whatever else the viewer holds.
            const gameIdOf = (item?: SuperAgentArtifact) => item?.kind === 'game-project' ? item.projectId || item.id.replace(/^game:/, '').split('@')[0] : null;
            const shown = activeArtifacts?.find(item => item.id === activeViewerArtifactId);
            const chatKey = displayChat.id;
            const shownGameId = gameIdOf(shown);
            if (shownGameId) lastNoteGameRef.current.set(chatKey, shownGameId);
            // After a reload nothing is remembered yet: take the latest copy among this conversation's own
            // artifacts that has a hand-off whose request this conversation sent.
            const restoredGameId = (() => {
              const edits = getRemixState().agentEdits;
              const sent = (prompt: string) => displayChat.messages.some(message => message.role === 'user' && message.text === prompt);
              return (activeArtifacts ?? [])
                .map(item => gameIdOf(item))
                .filter((id): id is string => Boolean(id && edits[id] && sent(edits[id].prompt)))
                .sort((a, b) => edits[b].startedAt - edits[a].startedAt)[0] ?? null;
            })();
            const noteGameId = shownGameId ?? lastNoteGameRef.current.get(chatKey) ?? restoredGameId;
            if (!shownGameId && noteGameId) lastNoteGameRef.current.set(chatKey, noteGameId);
            const noteArtifact = noteGameId ? activeArtifacts?.find(item => gameIdOf(item) === noteGameId) : undefined;
            const onScreen = Boolean(shownGameId && shownGameId === noteGameId);
            return noteGameId ? (
          <Suspense fallback={null}>
            <LazyGameRemixChatNote
              onNotify={onNotify}
              gameId={noteGameId}
              busy={busy || sending}
              failed={displayChat.state === 'failed' || displayChat.state === 'cancelled'}
              wasSent={(prompt, since) => displayChat.messages.some(message => message.role === 'user' && message.text === prompt && message.createdAt >= since - 5000)}
              onSendBindsChat={Boolean(noteArtifact && onSendGamePrompt)}
              chatId={displayChat.id}
              wasQueued={prompt => queuedMessages.some(item => item.text === prompt)}
              onSend={prompt => (noteArtifact && onSendGamePrompt ? onSendGamePrompt(noteArtifact, prompt) : onSend(prompt, { followUpBehavior: 'queue' }))}
              onShare={onScreen
                ? () => openGameShareFromRemix(getGameRoot().querySelector<HTMLButtonElement>('.om-sa-viewer-toolbar .om-sa-share-trigger'))
                : noteArtifact ? () => {
                  // Open the game first; the share panel opens once the viewer shows that very game.
                  pendingShareRef.current = { chatId: displayChat.id, artifactId: noteArtifact.id, at: Date.now() };
                  onOpenArtifactId(noteArtifact.id);
                } : undefined}
              onReplay={onScreen
                ? () => getGameRoot().querySelector<HTMLButtonElement>('.om-sa-viewer-toolbar [aria-label="' + t('Reload') + '"]')?.click()
                : noteArtifact ? () => onOpenArtifactId(noteArtifact.id) : undefined}
            />
          </Suspense>
            ) : null;
          })()}
          {signInDialogAgent && (
            <Suspense fallback={null}>
              <AgentLaunchDialog
                choice={{ agent: signInDialogAgent.id, model: 'default' }}
                agent={signInDialogAgent}
                action="login"
                onClose={() => {
                  const agentId = signInDialogAgent.id;
                  setSignInAgentId(null);
                  void gatewayRequest(`settings/agents/${agentId}/inspect`, 'POST', {})
                    .catch(() => undefined)
                    .finally(() => notifyAgentsChanged());
                }}
              />
            </Suspense>
          )}
          </>
            )}
          </div>
          );
        })()}
      </div>

      {skillDetail ?? (!hasCreationLanding && !isExternalMirrorView && composerPlacement)}
      {renderComposer()}
    </section>
  );

  return (
    <>
      {!hideGameLandingHeader && (routedChatId || !(hasCreationLanding && isHomeComposer)) && (
        <Tooltip label={viewerOpen ? t('Close viewer') : artifactCount > 0 ? `${t('Artifact Viewer')} (${artifactCount})` : t('Artifact Viewer')}>
          <Button
            variant="plain"
            className="om-sa-viewer-toggle"
            aria-label={t('Artifact Viewer')}
            aria-pressed={viewerOpen}
            onClick={onToggleViewer}
          >
            <RiLayoutColumnLine size={16} />
          </Button>
        </Tooltip>
      )}
      {stream}
    </>
  );

  function renderComposer(switchMode?: (type: CreationType) => void) {
    return createPortal(<div className="om-sa-composer-wrap" data-home-composer={isHomeComposer || Boolean(detailItem) || undefined}>
        {hasPendingApproval && (
          <div className="om-sa-approval-dock" role="region" aria-label={t('Approval needed')}>
            <Suspense fallback={null}>
              {pendingApprovals.map(approval => (
                <LazyApprovalCard
                  key={approval.id}
                  approval={approval}
                  sending={sending || scaffoldingGame}
                  onApprove={onApprove}
                />
              ))}
              <SuspenseMountSignal onMount={scrollApprovalToBottom} />
            </Suspense>
          </div>
        )}
        {queuedMessages.length > 0 && (
          <div className="om-sa-queue-panel" role="region" aria-label={t('Queued Messages')}>
            <Button
              variant="plain"
              type="button"
              className="om-sa-queue-head"
              aria-expanded={!queueCollapsed}
              onClick={() => setQueueCollapsed(prev => !prev)}
            >
              <span className="om-sa-queue-title">{t('Queued Messages')}</span>
              <span className="om-sa-queue-count">{queuedMessages.length}</span>
              <span className="om-sa-queue-subtitle">
                {t(isRunning ? 'Sends after agent finishes working' : 'Waiting to send')}
              </span>
              <span className="om-sa-queue-chevron" data-collapsed={queueCollapsed || undefined} aria-hidden="true">
                <RiArrowDownSLine size={16} />
              </span>
            </Button>
            {!queueCollapsed && (
              <div className="om-sa-queue-list">
                {queuedMessages.map(item => {
                  const isEditingThis = editingQueuedId === item.id;
                  const hasMeta = isEditingThis || Boolean(item.contextTags?.length) || Boolean(item.attachments?.length);
                  return (
                    <div key={item.id} className="om-sa-queue-row" data-editing={isEditingThis || undefined}>
                      <div className="om-sa-queue-main">
                        <p className="om-sa-queue-text" title={item.text}>{item.text}</p>
                        {hasMeta && (
                          <div className="om-sa-queue-meta">
                            {isEditingThis && (
                              <span className="om-sa-queue-tag" data-tone="editing">
                                <RiEditLine size={11} />
                                <span>{t('Editing')}</span>
                              </span>
                            )}
                            {item.contextTags?.slice(0, 3).map((tag, idx) => (
                              <span key={`${tag.label}-${idx}`} className="om-sa-queue-tag">
                                {tag.icon && <RemixIcon name={tag.icon} size={11} />}
                                <span>{tag.label}</span>
                              </span>
                            ))}
                            {(item.contextTags?.length ?? 0) > 3 && (
                              <span className="om-sa-queue-tag">+{item.contextTags!.length - 3}</span>
                            )}
                            {item.attachments?.slice(0, 2).map(att => (
                              <span key={resourceKey(att)} className="om-sa-queue-tag">
                                <RemixIcon name={resourceIcon(att)} size={11} />
                                <span>{att.title}</span>
                              </span>
                            ))}
                            {(item.attachments?.length ?? 0) > 2 && (
                              <span className="om-sa-queue-tag">+{item.attachments!.length - 2}</span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="om-sa-queue-actions">
                        <Tooltip label={t('Send Now')}>
                          <Button
                            variant="plain"
                            className="om-sa-queue-action-btn"
                            aria-label={t('Send Now')}
                            disabled={sending || stopping || hasPendingApproval}
                            onClick={() => {
                              if (isEditingThis) setEditingQueuedId(null);
                              void onSendQueuedNow?.(item.id);
                            }}
                          >
                            <RiArrowRightLine size={15} />
                          </Button>
                        </Tooltip>
                        <Tooltip label={t('Edit')}>
                          <Button
                            variant="plain"
                            className="om-sa-queue-action-btn"
                            aria-label={t('Edit')}
                            disabled={sending || stopping || hasPendingApproval}
                            onClick={() => handleStartEditQueued(item)}
                          >
                            <RiEditLine size={15} />
                          </Button>
                        </Tooltip>
                        <Tooltip label={t('Delete')}>
                          <Button
                            variant="plain"
                            className="om-sa-queue-action-btn"
                            data-tone="danger"
                            aria-label={t('Delete')}
                            disabled={sending || stopping}
                            onClick={() => {
                              if (isEditingThis) handleCancelEditQueued();
                              void onDeleteQueued?.(item.id);
                            }}
                          >
                            <RiDeleteBinLine size={15} />
                          </Button>
                        </Tooltip>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
        {agentsLoaded && !runnableEngines.length && showHostHandoff && launchHostAgent && (
          <Suspense fallback={null}>
            <LazyHostAppHandoff
              hostAgent={launchHostAgent}
              idea={text.trim() || localizedGameBrief}
              onCopied={copied => onHostPromptCopied?.(copied)}
              onConfigure={onOpenAgentSettings}
            />
          </Suspense>
        )}
        {!cloud && agentsLoaded && !runnableEngines.length && !showHostHandoff && (
          <div className="om-sa-agent-banner">
            <RiPlugLine size={15} />
            <span>
              {t(
                !localDirectAvailable || (activeRuntime && activeRuntime.kind !== 'local-direct')
                  ? 'Connect a local machine via the Bridge script or add a Custom Agent Service to run Super Agent.'
                  : 'Install and sign in to Codex or Claude Code to run Super Agent.',
              )}
            </span>
            <Button size="sm"
              variant="ghost"
              className="om-button h-auto"
              onClick={
                !localDirectAvailable || (activeRuntime && activeRuntime.kind !== 'local-direct')
                  ? (onOpenRuntimeSettings ?? onOpenAgentSettings)
                  : onOpenAgentSettings
              }
            >
              {t(
                !localDirectAvailable || (activeRuntime && activeRuntime.kind !== 'local-direct')
                  ? 'Connect Agent Runtime'
                  : 'Configure Local Agent',
              )}
            </Button>
          </div>
        )}

        {!integratedComposer && modeTopBar}

        <input
          ref={uploadInputRef}
          type="file"
          multiple
          hidden
          onChange={event => void runUploads({ files: event.target.files })}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          hidden
          onChange={event => void runUploads({ files: event.target.files })}
        />

        <ComposerSurface
          home={!chat && starterStudio === 'default'}
          motion={showMotionMedia}
          ref={composerShellRef}
          className="om-sa-composer"
          data-has-draft={hasDraft || attachments.length > 0 || uploading || Boolean(templateChip) || undefined}
          data-design-integrated={designIntegratedComposer || undefined}
          data-motion-integrated={motionIntegratedComposer || undefined}
          data-game-integrated={gameIntegratedComposer || undefined}
          data-approval-pending={hasPendingApproval || undefined}
          data-editing-queued={Boolean(editingQueuedId) || undefined}
          data-remix-glow={(!hasModeLanding || activeMode?.id === 'coding') && remixBorderGlow ? 'true' : undefined}
          onPointerEnter={remixBorderGlow ? dismissRemixGlow : undefined}
          onMouseEnter={remixBorderGlow ? dismissRemixGlow : undefined}
          onPointerDownCapture={remixBorderGlow ? dismissRemixGlow : undefined}
          onKeyDownCapture={remixBorderGlow ? dismissRemixGlow : undefined}
          onFocusCapture={remixBorderGlow ? handleComposerFocusCapture : undefined}
        >
          {(!hasModeLanding || activeMode?.id === 'coding' || showMotionMedia) && templateRevision > 0 && (
            <span key={templateRevision} className="om-sa-template-sweep" aria-hidden="true" />
          )}
          {(!hasModeLanding || activeMode?.id === 'coding') && remixBorderGlow && (
            <span className="om-sa-remix-glow" data-testid="composer-remix-glow" aria-hidden="true" />
          )}
          {(motionIntegratedComposer && modeOptions.motionEngine === 'video-model') && modeTopBar}
          {designHeaderBar}
          {hasPendingApproval && (
            <div className="om-sa-composer-approval-notice" role="status" aria-live="polite">
              <span className="om-sa-composer-approval-icon" aria-hidden="true">
                <RiErrorWarningLine size={15} />
              </span>
              <span className="om-sa-composer-approval-text">
                {pendingApprovals.length === 1
                  ? t('Confirm the pending action above before sending your next message')
                  : t('Confirm {count} pending actions above before sending your next message', { count: pendingApprovals.length })}
              </span>
            </div>
          )}
          {editingQueuedId && !hasPendingApproval && (
            <div className="om-sa-composer-edit-banner" role="status">
              <span className="om-sa-composer-edit-info">
                <RiEditLine size={14} />
                <span>{t('Editing queued message')}</span>
              </span>
              <Button
                variant="plain"
                type="button"
                className="om-sa-composer-edit-cancel"
                onClick={handleCancelEditQueued}
              >
                {t('Cancel')}
              </Button>
            </div>
          )}
          {active && recoveredWorkspaceDraft && !hasPendingApproval && !editingQueuedId && (() => {
            const trimmedDraft = recoveredWorkspaceDraft.text.trim();
            const preview = trimmedDraft.length > 64 ? `${trimmedDraft.slice(0, 64)}…` : trimmedDraft;
            const summary = trimmedDraft
              ? t('Saved unsent draft from previous workspace: {preview}', { preview })
              : t('{count} unsent attachment(s) cleared after workspace switch', {
                  count: recoveredWorkspaceDraft.attachmentCount,
                });
            return (
              <div
                className="om-sa-composer-edit-banner"
                data-testid="workspace-recovered-draft-banner"
                role="status"
                aria-live="polite"
              >
                <span className="om-sa-composer-edit-info">
                  <RiFileCopyLine size={14} />
                  <span>{summary}</span>
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  {trimmedDraft && (
                    <Button
                      variant="plain"
                      type="button"
                      className="om-sa-composer-edit-cancel"
                      data-testid="workspace-recovered-draft-copy"
                      onClick={() => {
                        void navigator.clipboard?.writeText(recoveredWorkspaceDraft.text).catch(() => {});
                        setCopiedRecoveredDraft(true);
                      }}
                    >
                      {copiedRecoveredDraft ? t('Copied') : t('Copy draft')}
                    </Button>
                  )}
                  <Button
                    variant="plain"
                    type="button"
                    className="om-sa-composer-edit-cancel"
                    data-testid="workspace-recovered-draft-clear"
                    onClick={() => {
                      clearRecoveredWorkspaceDraft();
                      setCopiedRecoveredDraft(false);
                    }}
                  >
                    {t('Dismiss')}
                  </Button>
                </span>
              </div>
            );
          })()}
          {(() => {
            const trayTemplate = starterTemplateLabel ? null : templateChip;
            const socialUploadLabel = getSocialUploadChipLabel(attachments);
            const clearableCount = trayAttachments.length + (trayTemplate ? 1 : 0);
            const totalTrayCount = clearableCount + (socialUploadLabel ? 1 : 0);
            if (!totalTrayCount) return null;
            return (
              <div className="om-sa-composer-chips">
                {trayTemplate}
                {trayAttachments.map(att => {
                  const key = resourceKey(att);
                  const isBrowserAnnotation = att.kind === 'browser-annotation';
                  const chipTitle = isBrowserAnnotation
                    ? (att.annotation?.comment || att.title)
                    : att.title;
                  const tooltipLabel = isBrowserAnnotation
                    ? [
                        att.annotation?.element?.componentName,
                        att.annotation?.element?.selector,
                        att.annotation?.pageUrl || att.subtitle,
                      ].filter(Boolean).join(' · ')
                    : '';
                  if (!isBrowserAnnotation) {
                    return (
                      <ComposerAttachmentChip
                        key={key}
                        icon={resourceIcon(att)}
                        title={chipTitle}
                        removeLabel={t('Remove {title}', { title: chipTitle })}
                        onPreview={() => onPreviewAttachment(att)}
                        onRemove={() => onAttachmentsChange(attachments.filter(item => resourceKey(item) !== key))}
                      />
                    );
                  }

                  const annot = att.annotation;
                  const previewUrl = resourceImagePreviewUrl(att);
                  const sourceLoc = annot?.element?.sourceFile
                    ? `${annot.element.sourceFile}${typeof annot.element.sourceLine === 'number' ? `:${annot.element.sourceLine}` : ''}`
                    : '';
                  const chipTrigger = (
                    <Button
                      variant="plain"
                      type="button"
                      className="om-sa-chip-main"
                      aria-label={chipTitle}
                    >
                      <ResourceThumbImage
                        className="om-sa-attachment-thumb"
                        src={previewUrl}
                        fallback={<RemixIcon name={resourceIcon(att)} size={13} />}
                      />
                      <span>{chipTitle}</span>
                    </Button>
                  );

                  return (
                    <span
                      key={key}
                      className="om-sa-attachment-chip"
                      data-kind="browser-annotation"
                    >
                      <Popover
                        open={previewingChipKey === key}
                        onOpenChange={open => setPreviewingChipKey(open ? key : null)}
                        side="top"
                        align="start"
                        tooltip={tooltipLabel || undefined}
                        aria-label={chipTitle}
                        className="om-sa-annot-preview-popover"
                        trigger={chipTrigger}
                      >
                        <div className="om-sa-annot-preview-body">
                          {previewUrl && (
                            <img className="om-sa-annot-preview-img" src={previewUrl} alt={chipTitle} />
                          )}
                          <div className="om-sa-annot-preview-meta">
                            <strong>{chipTitle}</strong>
                            {(annot?.element?.componentName || annot?.element?.selector) && (
                              <code>
                                {annot.element.componentName ? `${annot.element.componentName} · ` : ''}
                                {annot.element.selector}
                              </code>
                            )}
                            {sourceLoc && <small className="om-sa-annot-preview-source">{sourceLoc}</small>}
                            {annot?.region && (
                              <small>
                                {annot.region.width}×{annot.region.height} @ {annot.region.x},{annot.region.y}
                              </small>
                            )}
                            {annot?.consoleErrors && annot.consoleErrors.length > 0 && (
                              <pre className="om-sa-annot-preview-logs">
                                {annot.consoleErrors.slice(0, 4).join('\n')}
                              </pre>
                            )}
                            {(annot?.pageUrl || att.subtitle) && (
                              <small className="om-sa-annot-preview-url">{annot?.pageUrl || att.subtitle}</small>
                            )}
                          </div>
                          <div className="om-sa-annot-preview-actions">
                            <Button
                              variant="plain"
                              type="button"
                              className="om-sa-toolbar-btn"
                              onClick={() => {
                                setPreviewingChipKey(null);
                                onPreviewAttachment(att);
                              }}
                            >
                              <RiEyeLine size={13} />
                              <span>{t('Preview')}</span>
                            </Button>
                          </div>
                        </div>
                      </Popover>
                      <Button
                        variant="plain"
                        className="om-sa-chip-remove"
                        aria-label={t('Remove {title}', { title: chipTitle })}
                        onClick={() => {
                          if (previewingChipKey === key) setPreviewingChipKey(null);
                          onAttachmentsChange(attachments.filter(item => resourceKey(item) !== key));
                        }}
                      >
                        <RiCloseLine size={12} />
                      </Button>
                    </span>
                  );
                })}
                <SocialTemplateUploadChip label={socialUploadLabel} onUploadClick={() => { if (cloudGuest) { void startSignInToSend({ pickerEntryId: newTrackingId() }); return; } uploadInputRef.current?.click(); }} />
                {clearableCount > 1 && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-chip-clear"
                  onClick={() => {
                    for (const item of inlineMentions) {
                      composerRef.current?.removeMentionByKey(resourceKey(item));
                    }
                    onAttachmentsChange(detailItem ? [detailItem] : motionMedia);
                    if (trayTemplate) removeTemplate();
                  }}
                >
                  {t('Clear')}
                </Button>
                )}
              </div>
            );
          })()}

          {mentionMenuOpen && !hasPendingApproval && (
            <Suspense fallback={null}>
              <MentionMenuMountSignal onMountChange={setMentionMenuMounted} />
              <LazyComposerMentionMenu
                ref={mentionMenuRef}
                open
                source={mentionMenuSource}
                assetsOnly={Boolean(detailItem)}
                toolbarAction={isHomeComposer ? 'skills' : designIntegratedComposer ? 'brand-kit' : undefined}
                hasUploadTile={showUploadTile}
                anchorRef={anchorsToAttachmentButton(mentionMenuSource) ? attachmentTriggerRef : composerShellRef}
                query={mentionQuery}
                category={mentionCategory}
                currentChatId={chat?.id}
                workingDir={
                  activeMode?.id === 'coding' && modeOptions.codingWorkdir.trim()
                    && (!chat?.id || modeOptions.codingWorkdir.trim() !== (chat.workingDir ?? '').trim())
                    ? modeOptions.codingWorkdir.trim()
                    : undefined
                }
                activeArtifacts={activeArtifacts}
                conversations={conversations}
                selected={attachments}
                onQueryChange={setMentionQuery}
                onCategoryChange={setMentionCategory}
                onAttachmentViewChange={view => {
                  setMentionQuery('');
                  setMentionMenuSource(view);
                }}
                onSelectItem={handleSelectMentionItem}
                onUploadFiles={() => { dismissMentionMenu(); uploadInputRef.current?.click(); }}
                onUploadFolder={() => { dismissMentionMenu(); folderInputRef.current?.click(); }}
                onRunCommand={onRunCommand ? command => {
                  dismissMentionMenu();
                  onRunCommand(command);
                } : undefined}
                onClose={(refocus = true) => {
                  setMentionMenuOpen(false);
                  if (refocus) requestAnimationFrame(() => composerRef.current?.focus());
                }}
              />
            </Suspense>
          )}

          {uploadBatchItems.length > 0 && !hasPendingApproval && (() => {
            const failedCount = uploadBatchItems.filter(item => item.status === 'failed').length;
            const skippedCount = uploadBatchItems.filter(item => item.status === 'skipped').length;
            const uploadedCount = uploadBatchItems.filter(item => item.status === 'uploaded').length;
            const retryableCount = uploadBatchItems.filter(item => item.status === 'failed' && item.upload).length;
            const summaryParts = [
              uploadedCount > 0 ? `${t('Added')}: ${uploadedCount}` : null,
              failedCount > 0 ? `${t('Failed')}: ${failedCount}` : null,
              skippedCount > 0 ? `${t('Not added')}: ${skippedCount}` : null,
            ].filter(Boolean);
            return (
              <div className="om-sa-upload-status" role="status" aria-live="polite">
                <div className="om-sa-upload-status-head">
                  <div className="om-sa-upload-status-summary">
                    <strong>{t('Upload status')}</strong>
                    <span>{summaryParts.join(' · ')}</span>
                  </div>
                  <div className="om-sa-upload-status-actions">
                    {retryableCount > 0 && (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-sa-upload-status-retry"
                        disabled={uploading}
                        onClick={() => void handleRetryFailedUploads()}
                      >
                        <RiRefreshLine size={12} />
                        <span>{t('Retry failed')}</span>
                      </Button>
                    )}
                    <Button
                      variant="plain"
                      className="om-sa-upload-status-dismiss"
                      aria-label={t('Dismiss')}
                      onClick={() => setUploadBatchItems([])}
                    >
                      <RiCloseLine size={12} />
                    </Button>
                  </div>
                </div>
                <ul className="om-sa-upload-status-list">
                  {uploadBatchItems.map(item => (
                    <li
                      key={item.key}
                      className="om-sa-upload-status-item"
                      data-status={item.status}
                    >
                      <span className="om-sa-upload-status-badge">
                        {item.status === 'uploaded'
                          ? t('Added')
                          : item.status === 'failed'
                            ? t('Failed')
                            : t('Not added')}
                      </span>
                      <span className="om-sa-upload-status-name" title={item.name}>
                        {item.name}
                      </span>
                      {item.reason && (
                        <span className="om-sa-upload-status-reason" title={item.reason}>
                          {item.reason}
                        </span>
                      )}
                      {item.status === 'failed' && item.upload && (
                        <Button
                          variant="plain"
                          type="button"
                          className="om-sa-upload-status-item-retry"
                          disabled={uploading}
                          onClick={() => void handleRetryFailedUploads(item.key)}
                        >
                          {t('Retry')}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })()}

          {remixBorderGlow && !hasPendingApproval && (
            <div className="om-sa-remix-cue" role="status">{t('Describe what to change, or send as is.')}</div>
          )}
          {readOnlyDesignProject && !hasPendingApproval && (
            <div className="om-sa-readonly-design-cue" role="status" data-testid="om-sa-readonly-design-cue">
              <span className="om-sa-readonly-design-cue-text">
                <RiLockLine size={14} aria-hidden="true" />
                <span>
                  {readOnlyDesignProject.archived
                    ? t('Archived project — read-only. You can ask Super Agent to inspect or explain it.')
                    : readOnlyDesignProject.workspaceReadOnly
                      ? t('Read-only workspace — you can ask Super Agent questions, but edits are disabled.')
                      : readOnlyDesignProject.canFork
                        ? t('Read-only project — Super Agent can inspect or explain it. Fork to make edits.')
                        : t('Read-only project — Super Agent can inspect or explain it, but cannot modify it directly.')}
                </span>
              </span>
              {readOnlyDesignProject.canFork && readOnlyDesignProject.fork && (
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  className="om-sa-readonly-design-fork-btn"
                  data-testid="om-sa-readonly-design-fork-cta"
                  disabled={forkingReadOnlyDesign}
                  aria-busy={forkingReadOnlyDesign}
                  onClick={() => {
                    if (forkingReadOnlyDesign || !readOnlyDesignProject.fork) return;
                    setForkingReadOnlyDesign(true);
                    void readOnlyDesignProject.fork()
                      .catch(() => {
                        onNotify?.(t('Could not fork this project. Try again.'), 'error');
                      })
                      .finally(() => {
                        setForkingReadOnlyDesign(false);
                      });
                  }}
                >
                  <RiGitForkLine size={13} aria-hidden="true" />
                  <span>{forkingReadOnlyDesign ? t('Forking…') : t('Fork to edit')}</span>
                </Button>
              )}
            </div>
          )}
          <div className="om-sa-prompt-layout" data-motion-media={showUploadTile || undefined}>
            {showUploadTile && (
              <Suspense fallback={null}>
                <LazyMotionMediaPicker
                  tracking={showMotionMedia ? motionTracking : undefined}
                  scene={showMotionMedia ? activeScene : undefined}
                  accept={isHomeComposer ? '' : undefined}
                  items={motionMedia}
                  attachments={attachments}
                  localFiles={localMotionFiles}
                  onRemoveLocal={index => setLocalMotionFiles(files => files.filter((_, i) => i !== index))}
                  uploading={uploading}
                  disabled={uploading || loading || hasPendingApproval}
                  onUpload={files => void runUploads({ files })}
                  onAddAssets={items => {
                    const previous = attachmentsRef.current;
                    rememberPreview(previous, updatePickedResources([...previous, ...items]), 'asset_library');
                    requestAnimationFrame(() => composerRef.current?.focus());
                  }}
                  onPreview={onPreviewAttachment}
                  onRemove={item => updatePickedResources(attachments.filter(other => resourceKey(other) !== resourceKey(item)))}
                />
              </Suspense>
            )}
            <div className="om-sa-prompt-row">
              {detailItem && <span className="om-sa-template-chip" inert>
                <InlineMentionChip attachment={skillDisplay(detailItem, locale)} inEditor />
              </span>}
              {starterTemplateLabel && templateChip}
              <DeferredPromptEditor
                ref={attachComposerRef}
                eager={!isHomeComposer || attachments.length > 0 || dragging}
                ariaLabel={t('Message Super Agent')}
                inlinePlaceholder={inlineSkill ? t(skillHint(inlineSkill.id)) : undefined}
                placeholder={(() => {
                  if (detailItem) return t(skillHint(detailItem.id));
                  if (hasPendingApproval) return t('Confirm or decline the pending action above to continue…');
                  if (editingQueuedId) return t('Edit queued message…');
                  if (starterTemplate) return t('Describe what to change…');
                  if (modeOptions.gameTemplate || remixBorderGlow) return t('Describe what to change, or send as is.');
                  if (isRunning) {
                    return followUpBehavior === 'queue'
                      ? t('Queue a follow-up message…')
                      : t('Send a follow-up to steer the current run…');
                  }
                  if (readOnlyDesignProject) {
                    const shortTitle = formatPlaceholderTitle(readOnlyDesignProject.title || chat?.title);
                    if (shortTitle) {
                      return readOnlyDesignProject.canFork
                        ? t('Ask Super Agent about "{title}", or Fork first to request edits…', { title: shortTitle })
                        : t('Ask Super Agent to inspect or explain "{title}"…', { title: shortTitle });
                    }
                    return readOnlyDesignProject.canFork
                      ? t('Ask Super Agent about this project, or Fork first to request edits…')
                      : t('Ask Super Agent to inspect or explain this read-only project…');
                  }
                  if (chat && chat.messages.length > 0) {
                    const followUp = resolveChatFollowUpPlaceholder({ activeMode: Boolean(activeMode), artifacts: chat.artifacts, chatTitle: chat.title, rotatingPlaceholder: rotatingFollowUpPlaceholder, t });
                    if (followUp) return followUp;
                  }
                  if (mediaThread) return t('Message Super Agent');
                  return isHomeComposer ? '' : getModeComposerPlaceholder(activeMode, modeOptions, t);
                })()}
                example={!detailItem && examplePrompt ? {
                  text: examplePrompt,
                  placeholderText: defaultMotionPrompt
                    ? t('Describe the video you want to generate, for example “{prompt}”.', { prompt: examplePrompt })
                    : undefined,
                  hint: (motionTabs || showDesignLandingTabs || showGameLandingTabs) ? t('Tab to fill in') : t('Press Tab to fill in'),
                  onAccept: () => {
                    entries.pick('starter_prompt');
                    trackStarterPromptTabAccept({
                      examplePrompt, hasMotionTab: Boolean(motionTab), motionTabIndex, starterPlaceholderIndex,
                      placeholderCount: placeholderPrompts.length, defaultMotionPrompt, showDesignLandingTabs,
                      showGameLandingTabs, designFormat: modeOptions.designFormat, designScenario: modeOptions.designScenario,
                      starterStudio, activeModeId: activeMode?.id, gameGenre: showGameLandingTabs ? modeOptions.gameGenre : null,
                      isHomeComposer, routeCtx, trackingCtx: motionTabs ? motionTracking.ctx : undefined, locale, t,
                    });
                    setStarterHandDismissed(true);
                    setSelectedStarter(null);
                    lastRandomPromptRef.current = examplePrompt;
                    exampleDraftRef.current = { text: examplePrompt, source: 'suggestion' };
                    if (motionTabs) handleApplyTemplate();
                    if (isHomeComposer) clearExampleContext();
                  },
                } : undefined}
                disabled={loading || hasPendingApproval}
                mentionMenuOpen={mentionMenuOpen && !hasPendingApproval && mentionMenuMounted}
                onMenuKey={handleMenuKey}
                onFocus={() => {
                  void warmModule(() => import('./ComposerMentionMenu'));
                  if (isHomeComposer) setHomeComposerFocused(true);
                  if (showMotionMedia || showDesignLandingTabs || showGameLandingTabs) setMotionSweepDismissed(true);
                }}
                onBlur={isHomeComposer ? () => setHomeComposerFocused(false) : undefined}
                onChange={handleComposerSnapshotChange}
                onTriggerChange={detailItem ? () => {} : handleComposerTriggerChange}
                onSubmit={oppositeMeta => {
                  const clickId = trackSend('send_enter');
                  if (signInToSend) {
                    if (!startingSignIn) void startSignInToSend();
                    return;
                  }
                  const oppositeBehavior =
                    oppositeMeta && isRunning && !editingQueuedId
                      ? (followUpBehavior === 'queue' ? 'steer' : 'queue')
                      : undefined;
                  void handleSubmit(oppositeBehavior, clickId);
                }}
                onCancelEdit={editingQueuedId ? handleCancelEditQueued : undefined}
                onPasteFiles={files => {
                  if (!loading && !hasPendingApproval) void runUploads({ files }, 'paste');
                }}
                fixedSkill={Boolean(detailItem)}
                singleSkill={isHomeComposer}
                onRestoreMentions={restored => {
                  clearStarterForTemplate(restored);
                  const next = isHomeComposer && restored.some(isSkillResource)
                    ? attachmentsRef.current.filter(item => !isSkillResource(item))
                    : [...attachmentsRef.current];
                  for (const item of restored) {
                    if (!next.some(existing => resourceKey(existing) === resourceKey(item))) {
                      next.push(item);
                    }
                  }
                  updatePickedResources(next);
                }}
                onRemoveSkill={isHomeComposer ? item => {
                  composerRef.current?.removeMentionByKey(resourceKey(item));
                  requestAnimationFrame(() => composerRef.current?.focus());
                } : undefined}
                onOpenMention={item => onPreviewAttachment(item)}
              />
            </div>
          </div>

          <div className="om-sa-composer-bar">
            <div className="om-sa-composer-tools">
              {!showMotionMedia && (
                <Button
                  variant="plain"
                  className="om-sa-composer-icon-btn"
                  ref={attachmentTriggerRef}
                  data-mention-trigger="plus"
                  data-active={mentionMenuOpen || undefined}
                  aria-label={t('Attach workspace resources')}
                  aria-expanded={mentionMenuOpen}
                  disabled={uploading || loading || hasPendingApproval}
                  onClick={() => {
                    if (mentionMenuOpen && mentionMenuSource !== 'at' && mentionMenuSource !== 'slash') {
                      setMentionMenuOpen(false);
                    } else {
                      setMentionMenuSource(detailItem ? 'design-attachments'
                        : motionIntegratedComposer ? 'motion-attachments'
                        : isGameStudioRoute ? 'attachments'
                        : (designIntegratedComposer || isHomeComposer) ? 'design-attachments' : 'plus');
                      setMentionQuery('');
                      setMentionCategory('all');
                      setMentionMenuOpen(true);
                    }
                  }}
                >
                  {uploading ? <RiLoader4Line size={18} /> : <RiAddLine size={18} />}
                </Button>
              )}
              {isHomeComposer && !detailItem && <CreationTypeMenu value={switchMode ? 'agent' : creationType} onChange={switchMode ?? changeCreationType} />}

              {isHomeComposer && !detailItem && (
                <HomeSkillButton
                  skills={homeSkills}
                  selected={attachments}
                  open={skillsOpen}
                  onOpenChange={changeSkillsOpen}
                />
              )}
              {!integratedComposer && !detailItem && randomInspiration}

              {active && activeMode && !isGameStudioRoute && !gameConversation
                && activeMode.id !== 'game' && activeMode.id !== 'design' && activeMode.id !== 'motion' && (
                <span className="om-sa-active-mode-pill" data-mode={activeMode.id}>
                  <Select
                    appearance="boxed"
                    modal={false}
                    label={t('Creation mode')}
                    value={activeMode.id}
                    onCommit={switchActiveMode}
                    disabled={sending || scaffoldingGame || hasPendingApproval}
                    className="om-sa-mode-select"
                    popupClassName="om-sa-creation-mode-menu"
                    options={COMPOSER_MODES.map(mode => ({
                      value: mode.id,
                      label: t(mode.label),
                      icon: <RemixIcon name={mode.icon} size={13} />,
                    }))}
                  />
                  <Button
                    variant="plain"
                    className="om-sa-chip-remove"
                    aria-label={t('Clear mode')}
                    onClick={exitActiveMode}
                  >
                    <RiCloseLine size={12} />
                  </Button>
                </span>
              )}

              {activeMode && !gameConversation && !startingPendingChat && (
                <Suspense fallback={null}>
                  <LazyModeComposerControls
                    active={active}
                    modeId={activeMode.id}
                    options={modeOptions}
                    disabled={sending || hasPendingApproval}
                    onChange={changeLandingOptions}
                  />
                </Suspense>
              )}

              {!compactAgentPicker && agentModelPicker}
              {studioFooterControls}
            </div>

            <div className="om-sa-composer-send" data-compact-agent={compactAgentPicker || undefined}>
              {compactAgentPicker && agentModelPicker}

              {busy ? (
                <Button
                  variant="plain"
                  className="om-sa-send-btn"
                  data-stop
                  aria-label={t('Stop')}
                  aria-busy={stopping || undefined}
                  disabled={sending || stopping}
                  onClick={onStop}
                >
                  <RiCheckboxBlankFill size={14} />
                </Button>
              ) : sendAction}
            </div>
          </div>
        </ComposerSurface>
        {!isHomeComposer && showPromptStarters && (
          <div className="om-sa-prompt-starters" role="group" aria-label={t('Quick start prompts')}>
            {visibleStarters.map((starter, index) => {
              const isStarterActive = starterStudio !== 'motion' && selectedStarterId === starter.id
                && (exampleDraftRef.current?.text === starter.prompt || text.trim() === starter.prompt.trim());
              const starterRunReady = signInToSend ? !startingSignIn : canSubmit;
              const triggerStarterRun = (event: React.MouseEvent | React.KeyboardEvent) => {
                if (!isStarterActive || !starterRunReady) return;
                event.stopPropagation();
                event.preventDefault();
                void (signInToSend ? startSignInToSend() : handleSubmit());
              };
              return (
                <PromptStarterCard
                  key={starter.id}
                  coverUrl={starter.coverUrl}
                  preview={starter.preview}
                  film={starterStudio === 'motion' ? {
                    label: starter.label,
                    covers: starter.filmFrames ?? [starter.coverUrl],
                  } : undefined}
                  title={starter.hint}
                  data-active={isStarterActive ? 'true' : undefined}
                  onClick={() => {
                    dismissStarterHand();
                    applyStarterPrompt(starter, index + 1);
                  }}
                >
                  <span className="om-sa-prompt-starter-title">{starter.label}</span>
                  {starterStudio !== 'motion' && (
                    <span
                      className="om-sa-prompt-starter-go"
                      data-ready={isStarterActive && starterRunReady ? 'true' : undefined}
                      data-disabled={isStarterActive && !starterRunReady ? 'true' : undefined}
                      role={isStarterActive && starterRunReady ? 'button' : undefined}
                      tabIndex={isStarterActive && starterRunReady ? 0 : undefined}
                      aria-label={isStarterActive && starterRunReady ? t('Click again to start now') : undefined}
                      aria-hidden={!isStarterActive || !starterRunReady ? true : undefined}
                      title={isStarterActive && starterRunReady ? t('Click again to start now') : undefined}
                      onClick={triggerStarterRun}
                      onKeyDown={event => {
                        if (event.key === 'Enter' || event.key === ' ') triggerStarterRun(event);
                      }}
                    >
                      {isStarterActive && <span>{t('Run')}</span>}
                      <RiArrowUpLine size={13} />
                    </span>
                  )}
                  {starterStudio !== 'motion' && index === 0 && !starterHandDismissed && (
                    <span className="om-sa-starter-guide-hand" aria-hidden="true">
                      <img src={guideHandUrl} alt="" />
                    </span>
                  )}
                </PromptStarterCard>
              );
            })}
            {integratedComposer && randomInspiration}
          </div>
        )}
      </div>, composerHost);
  }
}
