import { resolveLiveMediaStudioId } from './chatStudioId';
import { Input } from 'open-design-ui/input';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { editorProjectIdFromPath } from '../../../shared/spa-routes';
import { PILOT_SAVE_UNCONFIRMED_MESSAGE, PILOT_MODEL_AUTH_FAILED_MESSAGE, isPilotModelAuthFailedMessage } from '../../../shared/pilot-errors';
import { stripWorkflowSummaryForDisplay } from '../../../shared/workflow-summary';
import {
  APPROVAL_CONNECTION_MESSAGE,
  gameValidationPassed,
  hasStreamingChoiceCardFence,
  isRawJsonToolSummary,
  matchesSuperAgentMonetizationError,
  normalizeOpenMotionToolName,
  resolveCanonicalGameToolAction,
  stripStreamingChoiceCardFence,
  type SuperAgentActionCard,
  type SuperAgentArtifact,
  type SuperAgentChat,
  type SuperAgentFeedbackReason,
  type SuperAgentFeedbackScene,
  type SuperAgentFileOperation,
  type SuperAgentLiveMediaJob,
  type SuperAgentMessage,
  type SuperAgentPromptSegment,
  type SuperAgentResourceAttachment,
  type SuperAgentToolCategory,
  type SuperAgentToolEvent,
  type SuperAgentTurnFeedback,
  type SuperAgentTurnFeedbackAction,
  type SuperAgentTurnFeedbackRating,
  SUPER_AGENT_TURN_TIMEOUT_MS,
} from '../../../shared/super-agent';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n, type Translate } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { WorkingIndicator } from '../motion/AssetCreationVisuals';
import { YEAR_END_CAMPAIGN, newCampaignEntryId, useBlackFridayActive } from '../motion/campaignAttribution';
import { isMaxPlanTier, isProPlanTier, isUltraPlanTier } from '../motion/yearEndFlagships';
import { yearEndFields } from '../motion/yearEndTracking';
import { readDirectGameBrief } from '../motion/game/gameSuperAgent';
import { AccountHandoffCard } from './AccountHandoffCard';
import { BalanceGateActionCard, type ResolvedGateStudio } from './BalanceGateActionCard';
import { PilotFailureCard } from './PilotFailureCard';
import {
  trackRetryTaskClick,
  isQuotaOrRateLimitedTurnError,
  resolveTurnRecoveryMode,
  type FallbackCloudModel,
  type TurnRecoveryMode,
} from './pilotFallbackModel';
import type { AccountHandoffResume } from './useAccountHandoff';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { openBalanceGate, openConcurrencyGate, resolveWorkspaceBillingNotice } from '../motion/monetization/monetizationGateBus';
import type { CloudAccountSummary } from '../motion/cloudAccountTypes';
import { useAccountSummary } from '../motion/AccountSettings';
import { useGameBillingAvailable } from '../gameHostBoundary/availability';
import { focusRunningTask } from '../gameHostBoundary/chrome';
import { reportAgentGateClickV2, reportEntitlementGateClick, reportEntitlementGateView } from '../motion/pageTracking';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import { useV2RouteContext } from '../router/V2RouteContext';
import { normalizeHookId } from '../../../tracking/v2/contract.ts';
import { DeliverablesTurnGroup } from './DeliverableKitBundleCard';
import { isLightboxMediaArtifact } from './MediaPreviewLightbox';
import { LiveMediaShelf, formatLiveMediaStageLabel } from './SupportingAssetsSection';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { UnconfirmedResultCard } from './UnconfirmedResultCard';
import { splitUnconfirmedResults, computeMotionExportVersionMeta, dedupeTurnProjectArtifacts, partitionTurnDeliverables, presentedAssetIds, resolveMotionExportTurnOwnership } from './assetPresentation';
import { FilesChangedCard, UnifiedDiffView } from './ChangedFilesTree';
import { InlineMentionChip } from './MentionNode';
import { ResourceThumbImage, resourceIcon, resourceImagePreviewUrl, resourceKey } from './ResourcePickerDialog';
import { ApprovalCard } from './ApprovalCard';
import { ReasoningStepRow } from './ReasoningStepRow';
import { PilotSummary, usePilotFollow } from './PilotProgress';
import { SimpleMarkdown } from './SimpleMarkdown';
import { PreviewLink, PreviewLinkContext } from './PreviewLink';
import { collectTvAssetProjectCandidates } from './tvCanvasCompanion';
import { taptapStoreImages } from './gamePublish/taptapStoreImages';
import { InlineTuningCard } from './InlineTuningCard';
import { TvAdaptationCard } from './TvAdaptationCard';
import { extractTurnTvAdaptations, latestBackgroundAdaptation, type TvAdaptation } from './tvAdaptation';
import { TvStageQuoteCard, type TvStageQuoteFocusPayload } from './TvStageQuoteCard';
import {
  collectExecutedTvQuoteIds,
  extractTurnTvStageQuotes,
  type TvStageQuoteCardData,
} from './tvStageQuote';
import { ChoiceCard, type SuperAgentChoiceCardDraft, type SuperAgentChoiceCardSubmit } from './ChoiceCard';
import { TurnResendButton } from './TurnResendButton';
import { canExpandQuickHeroTurn } from './marketingKitExpand';
import { formatElapsedDuration, formatWorkingDuration, useLiveElapsedMs } from './timelineDuration';
import type { SuperAgentTuningCard } from '../../../shared/game-tuning';
import { RiArrowDownSLine, RiArrowRightUpLine, RiBookOpenLine, RiCheckLine, RiCheckboxCircleLine, RiCloseLine, RiErrorWarningLine, RiFileCopyLine, RiFlashlightFill, RiFlashlightLine, RiInformationLine, RiLockLine, RiPauseLine, RiPlayFill, RiRefreshLine, RiRepeatLine, RiSparklingLine, RiTerminalBoxLine, RiThumbDownFill, RiThumbDownLine, RiThumbUpFill, RiThumbUpLine, RiTimeLine } from 'open-design-ui/icons';

export { ApprovalCard, formatElapsedDuration };
export type { SuperAgentChoiceCardDraft, SuperAgentChoiceCardSubmit };

type TurnGroup = {
  id: string;
  user?: SuperAgentMessage;
  workItems: SuperAgentMessage[];
  commentaryItems: SuperAgentMessage[];
  timelineEntries: SuperAgentMessage[];
  assistantItems: SuperAgentMessage[];
  changedFiles: SuperAgentFileOperation[];
  artifacts: SuperAgentArtifact[];
  actionCards: SuperAgentActionCard[];
  tuningCards: SuperAgentTuningCard[];
  tvQuoteCards: TvStageQuoteCardData[];
  tvAdaptations: TvAdaptation[];
  hasRunning: boolean;
  hasStreamingChoiceCard: boolean;
  hasFailure: boolean;
  durationMs?: number;
};

function isWorkItem(message: SuperAgentMessage): boolean {
  return message.role === 'tool' || (message.role === 'reasoning' && Boolean(message.text.trim()));
}

function isFailedGameValidation(event?: SuperAgentToolEvent): boolean {
  if (!event || event.status === 'running' || event.status === 'blocked') return false;
  if (event.validation !== undefined) return event.validation.passed === false;
  const parsedArgs = parseToolInputArgs(event.inputPreview);
  return (event.validationPassed ?? gameValidationPassed(event.tool, event.outputPreview, parsedArgs)) === false;
}

function toolHealKey(event?: SuperAgentToolEvent, isPilot = false): string {
  if (!event) return '';
  if (event.healKey) return event.healKey;
  // A subsequent shell call need not be a retry of the failed one.
  if (isPilot && event.category === 'command') return '';
  // On Pilot, isolate file mutation healing by target path so an unrelated write never masks an earlier failure.
  if (isPilot && (event.category === 'file_write' || event.category === 'file_edit' || event.category === 'file_delete')) {
    const targetPath = event.fileOp?.path ?? event.files?.[0]?.path;
    return targetPath ? `${event.category}:${targetPath}` : '';
  }
  return normalizeOpenMotionToolName(event.tool ?? '');
}

function localizeToolLabel(rawLabel: string, t: Translate): string {
  const trimmed = rawLabel.trim();
  if (!trimmed) return rawLabel;
  const direct = t(trimmed);
  if (direct !== trimmed) return direct;
  const dynamicTarget = /^(Created|Edited|Deleted|Read|Listed|Searched) (.+)$/.exec(trimmed);
  if (dynamicTarget) {
    return t(`${dynamicTarget[1]} {target}`, { target: dynamicTarget[2] });
  }
  const studioAction = /^Ran studio action \((.+)\)$/.exec(trimmed);
  if (studioAction) {
    return t('Ran studio action ({action})', { action: studioAction[1] });
  }
  const automation = /^Ran automation \((.+)\)$/.exec(trimmed);
  if (automation) {
    return t('Ran automation ({kind})', { kind: automation[1] });
  }
  return direct;
}

function isActivelyGeneratingMediaJob(job: SuperAgentLiveMediaJob): boolean {
  return (job.state === 'running' || job.state === 'queued') && job.stage !== 'remote_ready';
}

function resolveLiveTurnStatusText(
  t: Translate,
  options: { chat: SuperAgentChat | null; sending?: boolean; engineLabel?: string },
): string {
  if (options.sending && options.chat?.state !== 'running' && options.chat?.state !== 'waiting') {
    return t('Starting…');
  }
  const activity = options.chat?.turnActivity;
  const phase = activity?.phase ?? 'thinking';
  const targetLabel = activity?.label || options.engineLabel || 'Super Agent';
  if (phase === 'connecting') return t('Connecting to {agent}…', { agent: targetLabel });
  if (phase === 'waiting_approval') return t('Waiting for approval…');
  if (phase === 'streaming') return t('Writing response…');
  const activeMediaJob = [...(activity?.liveMediaJobs ?? [])].reverse().find(isActivelyGeneratingMediaJob);
  if (activeMediaJob) {
    return `${formatLiveMediaStageLabel(t, activeMediaJob)} · ${activeMediaJob.title}`;
  }
  if (phase === 'tool') {
    return activity?.label
      ? localizeToolLabel(activity.label, t)
      : t('Running {tool}…', { tool: activity?.activeToolName || 'tool' });
  }
  return t('Thinking…');
}

function categoryIcon(category: SuperAgentToolCategory | undefined, status: SuperAgentToolEvent['status']): string {
  if (status === 'running') return 'loader-4-line';
  if (status === 'failed') return 'error-warning-line';
  if (status === 'blocked') return 'shield-check-line';
  switch (category) {
    case 'command':
      return 'terminal-box-fill';
    case 'file_read':
      return 'file-text-line';
    case 'file_write':
      return 'file-add-line';
    case 'file_edit':
      return 'file-code-line';
    case 'file_delete':
      return 'delete-bin-line';
    case 'search':
      return 'search-line';
    case 'web':
      return 'global-line';
    case 'mcp':
      return 'apps-2-line';
    case 'agent':
      return 'robot-fill';
    default:
      return 'code-s-slash-line';
  }
}

function collectTurnFiles(workItems: SuperAgentMessage[]): SuperAgentFileOperation[] {
  const byPath = new Map<string, SuperAgentFileOperation>();
  for (const item of workItems) {
    if (item.role !== 'tool' || !item.toolEvent) continue;
    const ev = item.toolEvent;
    const candidates = ev.files?.length ? ev.files : ev.fileOp ? [ev.fileOp] : [];
    for (const op of candidates) {
      if (!op.path || op.action === 'read') continue;
      const existing = byPath.get(op.path);
      if (!existing) {
        byPath.set(op.path, {
          ...op,
          ...(ev.artifactId && !op.artifactId ? { artifactId: ev.artifactId } : {}),
        });
      } else {
        byPath.set(op.path, {
          ...existing,
          action: existing.action === 'create' && op.action === 'edit' ? 'create' : op.action,
          addedLines: (existing.addedLines ?? 0) + (op.addedLines ?? 0) || existing.addedLines || op.addedLines,
          removedLines: (existing.removedLines ?? 0) + (op.removedLines ?? 0) || existing.removedLines || op.removedLines,
          diffPreview: op.diffPreview || existing.diffPreview,
          artifactId: op.artifactId || existing.artifactId || ev.artifactId,
        });
      }
    }
  }
  return [...byPath.values()];
}

function splitMessagesIntoRawTurns(
  messages: readonly SuperAgentMessage[] | undefined,
): { user?: SuperAgentMessage; rest: SuperAgentMessage[] }[] {
  if (!messages?.length) return [];
  const rawTurns: { user?: SuperAgentMessage; rest: SuperAgentMessage[] }[] = [];
  for (const msg of messages) {
    if (msg.role === 'user') {
      rawTurns.push({ user: msg, rest: [] });
    } else {
      if (!rawTurns.length) rawTurns.push({ rest: [] });
      rawTurns[rawTurns.length - 1].rest.push(msg);
    }
  }
  return rawTurns;
}

/** Shared turn count derived from ExecutionTimeline's exact turn-grouping rule. */
export function countConversationTurns(messages: readonly SuperAgentMessage[] | undefined): number {
  return splitMessagesIntoRawTurns(messages).length;
}

function isTerminatedTurnState(
  turnOutcome: SuperAgentMessage['turnOutcome'],
  chatState: SuperAgentChat['state'],
  isLastTurn: boolean,
  isActiveTurn: boolean,
): boolean {
  if (isActiveTurn) return false;
  return !isLastTurn
    || chatState === 'idle'
    || turnOutcome === 'cancelled'
    || turnOutcome === 'failed'
    || turnOutcome === 'completed'
    || chatState === 'cancelled'
    || chatState === 'failed';
}

function groupMessagesIntoTurns(chat: SuperAgentChat, isChatActive: boolean): TurnGroup[] {
  const artifactsById = new Map(chat.artifacts.map(a => [a.id, a]));
  const rawTurns = splitMessagesIntoRawTurns(chat.messages);
  const exportTurns = resolveMotionExportTurnOwnership(chat.artifacts, artifactsById, rawTurns);
  const executedTvQuoteIds = collectExecutedTvQuoteIds(chat.messages);

  const claimedArtifactIds = new Set<string>();
  return rawTurns.map((group, idx) => {
    const isCurrentRunningTurn = isChatActive && idx === rawTurns.length - 1;
    const workItems = group.rest.filter(isWorkItem);
    const allAssistant = group.rest.filter(
      m => m.role === 'assistant' && (m.text.trim() || Boolean(m.choiceCard) || Boolean(m.choiceCardStreaming) || !m.artifactIds?.length),
    );
    const hasStreamingChoiceCard = isCurrentRunningTurn
      && allAssistant.some(m => !m.choiceCard && (Boolean(m.choiceCardStreaming) || hasStreamingChoiceCardFence(m.text)));

    let lastWorkIdx = -1;
    for (let i = group.rest.length - 1; i >= 0; i -= 1) {
      if (isWorkItem(group.rest[i])) {
        lastWorkIdx = i;
        break;
      }
    }

    const explicitFinals = allAssistant.filter(m => m.phase === 'final_answer');
    let assistantItems: SuperAgentMessage[];
    let foldedAssistantIds: Set<string>;
    if (explicitFinals.length > 0) {
      assistantItems = explicitFinals;
      const finalIds = new Set(explicitFinals.map(m => m.id));
      foldedAssistantIds = new Set(allAssistant.filter(m => !finalIds.has(m.id)).map(m => m.id));
    } else if (isCurrentRunningTurn) {
      // While the turn is still active and no explicit final_answer has arrived,
      // keep every assistant reply inside timelineEntries so WorkLogSection renders
      // commentary and tool milestones in true chronological order without jumping.
      assistantItems = [];
      foldedAssistantIds = new Set(allAssistant.map(m => m.id));
    } else {
      const trailingAssistant = group.rest
        .slice(lastWorkIdx + 1)
        .filter(m => m.role === 'assistant' && m.phase !== 'commentary' && (m.text.trim() || Boolean(m.choiceCard) || !m.artifactIds?.length));
      if (trailingAssistant.length > 0) {
        assistantItems = trailingAssistant;
        const trailingIds = new Set(trailingAssistant.map(m => m.id));
        foldedAssistantIds = new Set(allAssistant.filter(m => !trailingIds.has(m.id)).map(m => m.id));
      } else if (allAssistant.length > 0) {
        const fallbackFinal = allAssistant[allAssistant.length - 1];
        assistantItems = [fallbackFinal];
        foldedAssistantIds = new Set(allAssistant.slice(0, -1).map(m => m.id));
      } else {
        assistantItems = [];
        foldedAssistantIds = new Set(allAssistant.map(m => m.id));
      }
    }
    // Always keep any assistant message carrying a structured Choice Card visible in assistantItems
    // (never buried inside folded commentary even when a separate final_answer message exists).
    if (allAssistant.some(m => Boolean(m.choiceCard) && foldedAssistantIds.has(m.id))) {
      const visibleIds = new Set(assistantItems.map(m => m.id));
      for (const m of allAssistant) {
        if (m.choiceCard) {
          visibleIds.add(m.id);
          foldedAssistantIds.delete(m.id);
        }
      }
      assistantItems = allAssistant.filter(m => visibleIds.has(m.id));
    }

    const commentaryItems = allAssistant.filter(
      m => foldedAssistantIds.has(m.id) && Boolean(m.text.trim()),
    );
    const timelineEntries = group.rest.filter(
      m => isWorkItem(m) || (m.role === 'assistant' && foldedAssistantIds.has(m.id) && Boolean(m.text.trim())),
    );
    const artifactIds = new Set<string>();
    for (const m of group.rest) {
      for (const id of [m.toolEvent?.artifactId, ...(m.artifactIds ?? [])]) {
        if (!id || (exportTurns.has(id) && exportTurns.get(id) !== idx)) continue;
        artifactIds.add(id);
        claimedArtifactIds.add(id);
      }
    }
    const turnStart = group.user?.createdAt ?? group.rest[0]?.createdAt ?? 0;
    const nextTurnStart = rawTurns[idx + 1]?.user?.createdAt ?? rawTurns[idx + 1]?.rest[0]?.createdAt;
    for (const artifact of chat.artifacts) {
      if (claimedArtifactIds.has(artifact.id)) continue;
      const owner = exportTurns.get(artifact.id);
      const ts = artifact.kind === 'motion-export' ? artifact.createdAt : artifact.updatedAt || artifact.createdAt;
      if (owner !== undefined ? owner === idx : ts >= turnStart && (nextTurnStart === undefined || ts < nextTurnStart)) {
        artifactIds.add(artifact.id);
        claimedArtifactIds.add(artifact.id);
      }
    }
    const artifacts = dedupeTurnProjectArtifacts(
      [...artifactIds]
        .map(id => artifactsById.get(id))
        .filter((a): a is SuperAgentArtifact => Boolean(a)),
    );
    const actionCardsByKey = new Map<string, SuperAgentActionCard>();
    const tuningCardsByGame = new Map<string, SuperAgentTuningCard>();
    for (const item of workItems) {
      const card = item.toolEvent?.actionCard;
      if (card) {
        actionCardsByKey.set(`${card.kind}:${card.targetId ?? ''}`, card);
      }
      const tuning = item.toolEvent?.tuningCard;
      if (tuning) {
        tuningCardsByGame.set(tuning.gameId, tuning);
      }
    }
    const tuningCards = [...tuningCardsByGame.values()];
    const tvQuoteCards = extractTurnTvStageQuotes(workItems, chat.artifacts, executedTvQuoteIds, group.user);
    const rawActionCards = [...actionCardsByKey.values()];
    // When a turn already surfaces an in-place publish sign-in card, suppress redundant generic sign_in cards from the same turn.
    const hasWebPublishSignIn = rawActionCards.some(card => card.kind === 'web_publish_sign_in');
    const actionCards = hasWebPublishSignIn
      ? rawActionCards.filter(card => card.kind !== 'sign_in')
      : rawActionCards;
    const turnId = group.user?.id ?? `turn-${idx}`;
    const persistedFiles = chat.turnChangedFiles?.[turnId];
    const changedFiles = persistedFiles?.length ? persistedFiles : collectTurnFiles(
      chat.engine === 'pilot' ? workItems.filter(m => m.toolEvent?.status === 'completed') : workItems,
    );
    const turnTerminated = isTerminatedTurnState(
      group.user?.turnOutcome,
      chat.state,
      idx === rawTurns.length - 1,
      isCurrentRunningTurn,
    );
    const hasRunning = !turnTerminated && workItems.some(
      m => m.status === 'streaming' || m.toolEvent?.status === 'running',
    );
    const hasUnrecoveredFailure = workItems.some((m, wi) => {
      const ev = m.toolEvent;
      if (!ev) return false;
      const failedValidation = isFailedGameValidation(ev);
      const failed = ev.status === 'failed' || failedValidation || (turnTerminated && ev.status === 'running');
      if (!failed) return false;
      const curHealKey = toolHealKey(ev, chat.engine === 'pilot');
      if (curHealKey) {
        const recoveredLater = workItems.slice(wi + 1).some(later => {
          const lev = later.toolEvent;
          if (!lev) return false;
          return toolHealKey(lev, chat.engine === 'pilot') === curHealKey && lev.status === 'completed' && !isFailedGameValidation(lev);
        });
        if (recoveredLater) return false;
      }
      if (!failedValidation) {
        const restIndex = group.rest.indexOf(m);
        const hasLaterProgress = restIndex >= 0 && group.rest.slice(restIndex + 1).some(later =>
          (later.role === 'tool' && later.toolEvent?.status === 'completed' && !isFailedGameValidation(later.toolEvent))
          || (later.role === 'assistant' && Boolean(later.text.trim())),
        );
        const isPrep = isReadOnlyPrepTool(ev, { includeFailed: true });
        const isArgErr = isInternalArgError(ev);
        if (isPrep && (isArgErr || hasLaterProgress)) return false;
        if (isArgErr && hasLaterProgress) return false;
      }
      return true;
    });

    let durationMs: number | undefined;
    if (idx === rawTurns.length - 1 && chat.lastTurnDurationMs !== undefined) {
      durationMs = chat.lastTurnDurationMs;
    } else if (chat.engine === 'pilot' && group.user?.durationMs !== undefined) {
      durationMs = group.user.durationMs;
    } else if (group.user && group.rest.length > 0) {
      const last = group.rest[group.rest.length - 1];
      const endTs = last.toolEvent?.finishedAt ?? last.createdAt;
      if (endTs >= group.user.createdAt) {
        durationMs = endTs - group.user.createdAt;
      }
    }

    return {
      id: turnId,
      user: group.user,
      workItems,
      commentaryItems,
      timelineEntries,
      assistantItems,
      changedFiles,
      artifacts,
      actionCards,
      tuningCards,
      tvQuoteCards,
      tvAdaptations: extractTurnTvAdaptations(workItems),
      hasRunning,
      hasStreamingChoiceCard,
      hasFailure: hasUnrecoveredFailure,
      durationMs,
    };
  });
}

const gameGuideSections: Readonly<Record<string, string>> = {
  start: 'Game workflow overview',
  flow: 'Game development flow',
  genres: 'Game genre recipes',
  design: 'Design system',
  style: 'Game visual style',
  review: 'Game review rubric',
  playable: 'Playable ad',
  audio: 'Audio',
  controls: 'Controls & camera guide',
  brief: 'Game brief & level plan',
  craft: 'Game feel & polish',
  sprites: '2D sprite animation',
  animation: '3D character animation',
  procedural: 'Procedural animation',
  textures: 'Materials & textures',
  gates: 'Quality gates',
  lookup: 'Reference research',
  provenance: 'Asset provenance',
  wechat: 'WeChat Mini Game port',
};

const mediaGuideSections: Readonly<Record<string, string>> = {
  start: 'Multimodal media guide',
  codex: 'Local image generation',
};

function sanitizeUserHomePath(raw?: string): string | undefined {
  if (!raw) return raw;
  return raw
    .replace(/\/Users\/[^/\s'"]+\//g, '~/')
    .replace(/\/home\/[^/\s'"]+\//g, '~/')
    .replace(/C:\\Users\\[^\\\s'"]+\\/gi, '~\\');
}

function normalizeInternalJargon(text: string, t: Translate): string {
  const compacted = /^Compacted (\d+) messages into a concise context summary\. Your next message will continue seamlessly on a fresh thread\.$/.exec(text);
  if (compacted) {
    return t('Compacted {count} messages into a concise context summary. Your next message will continue seamlessly on a fresh thread.', {
      count: Number(compacted[1]),
    });
  }
  const replacement = t('Game creation workflow');
  const protectedPattern = /(```[\s\S]*?```|`[^`\n]+`|!\[[^\]]*\]\((?:<[^>\n]+>|[^)\n]+)\)|\[[^\]]+\]\((?:<[^>\n]+>|[^)\n]+)\))/g;
  return text
    .split(protectedPattern)
    .map((segment, idx) => (
      idx % 2 === 1
        ? segment
        : segment
            .replace(/([\u4e00-\u9fff])\s+OpenMotion\s*(?:的)?(?:游戏制作流程|游戏工作流|游戏技能|工作流)/gi, `$1${replacement}`)
            .replace(/OpenMotion\s*(?:的)?(?:游戏制作流程|游戏工作流|游戏技能|工作流)/gi, replacement)
            .replace(/\bOpenMotion Game (?:Skill|Workflow)\b/gi, replacement)
            .replace(/\bopenmotion-game\b/gi, replacement)
    ))
    .join('');
}

function stripRedundantDeliverableInlineLinks(text: string, deliverables: SuperAgentArtifact[]): string {
  if (!deliverables.length || !text.includes('](')) return text;
  const projectIds = new Set(
    deliverables
      .map(item => item.projectId || (item.id.includes(':') ? item.id.split(':').slice(1).join(':') : ''))
      .filter(Boolean),
  );
  if (!projectIds.size) return text;
  return text.replace(
    /(^|[。！？.!?\n])[ \t]*\[([^\]]+)\]\((\/(?:motion-api|api)\/(?:games|design)\/([^/?#)]+)\/[^)\s]*)\)(?=[ \t]*(?:\n|$))/gm,
    (full, prefix: string, _label: string, _href: string, targetId: string) => {
      try {
        if (projectIds.has(decodeURIComponent(targetId)) || projectIds.has(targetId)) {
          return prefix;
        }
      } catch {
        if (projectIds.has(targetId)) return prefix;
      }
      return full;
    },
  );
}

function stripRedundantMotionEditorLinks(text: string, deliverables: SuperAgentArtifact[]): string {
  const projects = deliverables.filter(artifact => artifact.kind === 'motion-project' && artifact.projectId);
  if (!projects.length || !text.includes('](')) return text;

  const origin = window.location.origin;
  return text.replace(
    /(```[\s\S]*?```)|^[ \t]*\[[^\]\r\n]+\]\((?:<([^>\r\n]+)>|([^\s)]+))\)[ \t]*\r?$/gm,
    (full, codeBlock: string | undefined, angleHref: string | undefined, href: string) => {
      if (codeBlock) return full;
      let url: URL;
      try { url = new URL(angleHref ?? href, origin); } catch { return full; }
      if (url.origin !== origin) return full;
      const projectId = editorProjectIdFromPath(url.pathname);
      if (!projectId || (url.hash && url.hash !== `#project/${projectId}`)) return full;
      if ([...url.searchParams.keys()].some(key => key !== 'session' && key !== 'embed')) return full;
      const sessionId = url.searchParams.get('session');
      return projects.some(project => project.projectId === projectId && (!sessionId || project.sessionId === sessionId))
        ? ''
        : full;
    },
  );
}

export function formatConsumerChatError(rawError: string, t: Translate): { summary: string; detail?: string } {
  const trimmed = rawError.trim();
  // Conversations persisted before OPEND-6438 may still contain the old misleading message.
  if (isPilotModelAuthFailedMessage(trimmed)) {
    return { summary: t(PILOT_MODEL_AUTH_FAILED_MESSAGE) };
  }
  if (/thread\s+[0-9a-f-]+\s+already has an active writer/i.test(trimmed)) {
    return {
      summary: t('The previous step is still wrapping up in the background. Click Continue in a moment to resume.'),
      detail: trimmed,
    };
  }
  if (/ECONNREFUSED|Failed to fetch|NetworkError/i.test(trimmed)) {
    return {
      summary: t('Connection to the local Agent service was interrupted. Check your Agent status and click Continue.'),
      detail: trimmed,
    };
  }
  if (/^Agent session was interrupted\.?\s*Send a message to continue\.?$/i.test(trimmed)) {
    return {
      summary: t('Agent session was interrupted. Send a message to continue.'),
    };
  }
  if (/^Agent interrupted the turn before finishing\.?\s*Click Continue to resume\.?$/i.test(trimmed)) {
    return {
      summary: t('Agent interrupted the turn before finishing. Click Continue to resume.'),
    };
  }
  if (/^Server restarted while the Agent was running\.?\s*Click Continue to resume from where it left off\.?$/i.test(trimmed)) {
    return {
      summary: t('Server restarted while the Agent was running. Click Continue to resume from where it left off.'),
    };
  }
  // The server reports a failed cloud turn with one of a fixed set of sentences, which are translated here.
  return { summary: t(trimmed) };
}

const REDUNDANT_MCP_ACTION_SUMMARIES = new Set([
  'inspect',
  'reference',
  'list',
  'models',
  'providers',
  'status',
  'get',
  'describe',
  'quote',
  'create',
  'duplicate',
  'update_meta',
  'set_status',
  'wait_all',
  'validate',
  'simulate',
  'playtest',
  'compliance',
  'artifact',
  'workspace_surface',
  'templates',
  'skills',
  'workflows',
]);

const RAW_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseToolInputArgs(inputPreview?: string): Record<string, unknown> | undefined {
  if (!inputPreview) return undefined;
  try {
    const parsed = JSON.parse(inputPreview);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    return parsed as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

function isInternalArgError(event?: SuperAgentToolEvent): boolean {
  if (!event || event.status !== 'failed') return false;
  const summary = event.summary?.trim() ?? '';
  if (/^INVALID_ARGUMENT\b/i.test(summary)) return true;
  const output = event.outputPreview ?? '';
  return /\bINVALID_ARGUMENT:/i.test(output);
}

function unwrapPosixShellCommand(raw: string): string {
  const trimmed = raw.trim();
  const wrapper = /^(?:\/(?:usr\/)?bin\/)?(?:zsh|bash|sh)\s+-[a-z]*c\s+([\s\S]+)$/.exec(trimmed);
  if (!wrapper) return trimmed;
  let inner = wrapper[1].trim();
  if (inner.length >= 2 && inner.startsWith("'") && inner.endsWith("'")) {
    return inner.slice(1, -1);
  }
  if (inner.length >= 2 && inner.startsWith('"') && inner.endsWith('"')) {
    inner = inner.slice(1, -1).replace(/\\(["\\$`])/g, '$1');
    return inner;
  }
  return inner;
}

function isAgentMemoryShellCommand(event?: SuperAgentToolEvent): boolean {
  if (!event || event.category !== 'command') return false;
  const raw = (event.command || event.summary || '').trim();
  if (!raw) return false;
  const inner = unwrapPosixShellCommand(raw).trim();
  if (!/(?:\.codex[\\/]memories\b|MEMORY\.md\b|\.claude[\\/][^\s'"]*memory)/i.test(inner)) {
    return false;
  }
  // Reject command substitutions outside single-quoted literals (double quotes still expand `...` and $(...)).
  const withoutSingleQuotes = inner.replace(/'[^']*'/g, ' ');
  if (/`|\$\(/.test(withoutSingleQuotes)) return false;

  // Strip both single- and double-quoted literals before checking shell operators and pipes.
  const unquoted = withoutSingleQuotes
    .replace(/"(?:\\.|[^"\\])*"/g, ' ')
    .replace(/\s*2>\s*\/dev\/null\b/g, ' ')
    .trim();
  if (/[><]|&&|\|\||;|\b(?:tee|rm|mv|cp|chmod|chown|python\d*|node|perl|ruby)\b|\bsed\s+-i\b/i.test(unquoted)) {
    return false;
  }
  const stages = unquoted.split('|').map(stage => stage.trim()).filter(Boolean);
  if (stages.length === 0) return false;
  if (!/^(?:rg|grep|cat|head|tail|ls|find|test|\[|sed)\b/.test(stages[0])) return false;
  return stages.slice(1).every(stage => /^(?:rg|grep|head|tail|wc|sort|uniq|cut|awk)\b/.test(stage));
}

function workflowGuideDetail(event: SuperAgentToolEvent, t: Translate): string | undefined {
  const tool = normalizeOpenMotionToolName(event.tool ?? '');
  const isLegacyWorkflow = tool === 'openmotion_read_workflow';
  const isKernelWorkflow = tool === 'opendesign_catalog';
  if ((!isLegacyWorkflow && !isKernelWorkflow) || !event.inputPreview || event.status === 'failed') {
    return sanitizeUserHomePath(event.summary);
  }

  const args = parseToolInputArgs(event.inputPreview);
  if (!args) return sanitizeUserHomePath(event.summary);

  let workflow: unknown;
  let section: unknown;
  if (isLegacyWorkflow) {
    workflow = args.workflow ?? 'production';
    section = args.section ?? 'start';
  } else {
    if (args.kind !== 'workflows' || (args.action !== undefined && args.action !== 'get') || typeof args.id !== 'string') {
      return sanitizeUserHomePath(event.summary);
    }
    const cleanId = args.id
      .replace(/^(?:opendesign|openmotion):\/\/workflow\//, '')
      .replace(/^skills\/opendesign\/references\//, '')
      .replace(/\.md$/i, '');
    const parts = cleanId.split('/');
    workflow = parts[0];
    section = parts[1] ?? 'start';
  }
  if (typeof workflow !== 'string' || typeof section !== 'string') return sanitizeUserHomePath(event.summary);
  if (workflow === 'game' && Object.hasOwn(gameGuideSections, section)) return t(gameGuideSections[section]);
  if (workflow === 'media') {
    if (Object.hasOwn(mediaGuideSections, section)) return t(mediaGuideSections[section]);
    return `${t('Multimodal media guide')} · ${section}`;
  }
  return `${workflow}/${section}`;
}

function formatToolSummaryDetail(
  event: SuperAgentToolEvent,
  t: Translate,
  options: { isConsumerCreativeTurn?: boolean } = {},
): string | undefined {
  if (isAgentMemoryShellCommand(event)) return undefined;
  const raw = workflowGuideDetail(event, t)?.trim();
  if (!raw) return undefined;
  if (event.category === 'mcp' && REDUNDANT_MCP_ACTION_SUMMARIES.has(raw.toLowerCase())) {
    return undefined;
  }
  if (options.isConsumerCreativeTurn && event.category === 'mcp' && RAW_UUID_RE.test(raw)) {
    return undefined;
  }
  if (options.isConsumerCreativeTurn && isRawJsonToolSummary(raw)) {
    return undefined;
  }
  const capabilityMatch = /^(\d+)\s+capability\(s\)$/i.exec(raw);
  if (capabilityMatch) {
    return t('{count} capabilities', { count: Number(capabilityMatch[1]) });
  }
  const resourceMatch = /^(\d+)\s+resource\(s\)$/i.exec(raw);
  if (resourceMatch) {
    return t('{count} resources', { count: Number(resourceMatch[1]) });
  }
  const filesMatch = /^(\d+)\s+files?$/i.exec(raw);
  if (filesMatch) {
    return t('{count} files', { count: Number(filesMatch[1]) });
  }
  return raw;
}

function isReadOnlyPrepTool(
  event?: SuperAgentToolEvent,
  options: { includeFailed?: boolean; includeRunning?: boolean } = {},
): boolean {
  if (!event) return false;
  if (event.artifactId) return false;
  if (!options.includeRunning && event.status === 'running') return false;
  if (!options.includeFailed && (event.status === 'failed' || isFailedGameValidation(event))) return false;
  if (isAgentMemoryShellCommand(event)) return true;
  if (
    event.readOnly === true
    && event.progressKey !== 'job:status'
    && event.progressKey !== 'job:wait_all'
    && event.progressKey !== 'job_read:status'
    && event.progressKey !== 'job_read:wait_all'
    && !event.progressKey?.startsWith('verify:')
  ) {
    return true;
  }

  const tool = normalizeOpenMotionToolName(event.tool ?? '');
  if (
    tool === 'opendesign_discover'
    || tool === 'opendesign_catalog'
    || tool === 'opendesign_project_read'
    || tool === 'opendesign_file_read'
    || tool === 'opendesign_asset_read'
    || tool === 'list_skills'
    || tool === 'read_skill'
    || tool === 'list_media_models'
    || tool === 'openmotion_read_workflow'
    || tool === 'openmotion_capability_discover'
    || tool === 'openmotion_asset_models'
    || tool === 'openmotion_game_get'
    || tool === 'openmotion_game_read_file'
    || tool === 'openmotion_design_catalog'
    || tool === 'openmotion_list_skills'
    || tool === 'openmotion_get_skill'
    || tool === 'openmotion_list_templates'
    || tool === 'openmotion_get_template'
    || tool === 'openmotion_get_project'
    || tool === 'openmotion_list_versions'
    || tool === 'openmotion_workspace_resources'
  ) {
    return true;
  }

  const args = parseToolInputArgs(event.inputPreview);
  const action = typeof args?.action === 'string' ? args.action : '';

  if (tool === 'openmotion_media_use') {
    if (action) return action === 'inspect' || action === 'reference' || action === 'models' || action === 'schema';
    return event.label !== 'Generated media' && event.label !== 'Cancelled generation job';
  }
  if (tool === 'openmotion_design_edit') {
    if (action) return action === 'read_file' || action === 'list_files' || action === 'inspect' || action === 'get';
    return event.category === 'file_read';
  }
  if (tool === 'openmotion_asset_manage' || tool === 'openmotion_assets_use' || tool === 'openmotion_assets') {
    // Deliberately exclude "status" because media generation polling waits up to 55s and delivers artifacts.
    return action === 'list' || action === 'get' || action === 'read';
  }
  if (tool === 'openmotion_job_manage' || tool === 'opendesign_job_read') {
    return action === 'list';
  }
  if (tool === 'openmotion_game_wechat') {
    return action === 'status';
  }
  if (tool === 'opendesign_publish') {
    return (args?.target === 'wechat_minigame' && action === 'status')
      || (args?.target === 'cloud_web' && (action === 'deploy_status' || action === 'status' || action === 'list'));
  }
  if (tool === 'opendesign_studio_action') {
    const params = args?.params && typeof args.params === 'object' && !Array.isArray(args.params)
      ? args.params as Record<string, unknown>
      : {};
    const sub = typeof params.subAction === 'string' ? params.subAction : typeof params.action === 'string' ? params.action : '';
    return action === 'open_in'
      || (action === 'trailer' && sub === 'status')
      || (action === 'tune' && (sub === 'get' || event.operation === 'tune:get'))
      || (action === 'comments' && sub === 'list');
  }
  return event.category === 'file_read' || event.category === 'search';
}

function presentProgressiveToolStatus(
  t: Translate,
  toolName: string,
  event?: SuperAgentToolEvent,
): string {
  if (event && isReadOnlyPrepTool(event, { includeRunning: true, includeFailed: true })) {
    return t('Preparing workflow guides & environment…');
  }
  const normalized = normalizeOpenMotionToolName(toolName);
  const args = parseToolInputArgs(event?.inputPreview);
  const action = typeof args?.action === 'string' ? args.action : '';
  const studio = typeof args?.studio === 'string' ? args.studio : (event?.domain ?? '');
  if (
    normalized === 'opendesign_discover'
    || normalized === 'opendesign_catalog'
    || normalized === 'opendesign_project_read'
    || normalized === 'opendesign_file_read'
    || normalized === 'opendesign_asset_read'
    || normalized === 'list_skills'
    || normalized === 'read_skill'
    || normalized === 'list_media_models'
    || normalized === 'openmotion_read_workflow'
    || normalized === 'openmotion_capability_discover'
    || normalized === 'openmotion_asset_models'
    || normalized === 'openmotion_game_get'
    || normalized === 'openmotion_game_read_file'
    || normalized === 'openmotion_design_catalog'
    || normalized === 'openmotion_list_skills'
    || normalized === 'openmotion_get_skill'
    || normalized === 'openmotion_list_templates'
    || normalized === 'openmotion_get_template'
    || normalized === 'openmotion_get_project'
    || normalized === 'openmotion_list_versions'
    || normalized === 'openmotion_workspace_resources'
  ) {
    return t('Preparing workflow guides & environment…');
  }

  const gameAction = resolveCanonicalGameToolAction(normalized, args ?? {})
    ?? (event?.domain === 'game' && event.progressKey === 'project_write:create' ? 'create'
      : event?.domain === 'game' && event.progressKey === 'file_write:write' ? 'write_files'
      : event?.progressKey === 'verify:validate' ? 'validate'
      : event?.progressKey === 'verify:simulate' ? 'simulate'
      : event?.progressKey === 'verify:playtest' ? 'playtest'
      : event?.progressKey === 'studio_action:capture_cover' ? 'capture_cover'
      : event?.domain === 'game' && (event.progressKey === 'project_write:update_meta' || event.progressKey === 'project_write:set_status') ? 'update_meta'
      : event?.progressKey === 'publish:local_market' ? 'publish'
      : undefined);

  if (gameAction) {
    switch (gameAction) {
      case 'create':
      case 'duplicate':
        return t('Creating game project…');
      case 'write_files':
        return t('Writing game source files…');
      case 'validate':
        return t('Validating game build…');
      case 'simulate':
        return t('Simulating game logic…');
      case 'playtest':
        return t('Playtesting game…');
      case 'capture_cover':
        return t('Capturing game cover…');
      case 'update_meta':
      case 'set_status':
      case 'tune':
        return t('Updating game details…');
      case 'publish':
      case 'wechat':
        return t('Publishing game…');
      case 'get':
      case 'list':
      case 'read_file':
        return t('Preparing workflow guides & environment…');
      default:
        break;
    }
  }

  switch (normalized) {
    case 'opendesign_capability_run':
    case 'openmotion_capability_run':
      return args?.dryRun === true
        ? t('Preparing workflow guides & environment…')
        : t('Generating media assets…');
    case 'generate_media':
      return t('Generating media assets…');
    case 'openmotion_media_use':
      if (action === 'generate') return t('Generating media assets…');
      return t('Preparing workflow guides & environment…');
    case 'openmotion_assets_use':
    case 'openmotion_assets':
      if (action === 'generate') return t('Generating media assets…');
      if (action === 'status' || action === 'wait_all') return t('Waiting for media generation…');
      if (action === 'list' || action === 'get' || action === 'read') {
        return t('Preparing workflow guides & environment…');
      }
      return t('Working on your request…');
    case 'openmotion_job_manage':
    case 'opendesign_job_read':
    case 'opendesign_job_write':
      if (
        action === 'status'
        || action === 'wait_all'
        || action === 'resume'
        || event?.progressKey === 'job_read:status'
        || event?.progressKey === 'job_read:wait_all'
      ) {
        return t('Waiting for media generation…');
      }
      if (action === 'list' || event?.progressKey === 'job_read:list') {
        return t('Preparing workflow guides & environment…');
      }
      return t('Working on your request…');
    case 'openmotion_design_project':
      if (action === 'create') return t('Creating design project…');
      return t('Working on your request…');
    case 'openmotion_design_edit':
      if (action === 'write') return t('Updating design source…');
      if (action === 'read_file' || action === 'list_files' || action === 'inspect' || action === 'get') {
        return t('Preparing workflow guides & environment…');
      }
      return t('Working on your request…');
    case 'openmotion_create_project':
      return t('Creating Motion project…');
    case 'openmotion_edit_project':
      return t('Updating Motion composition…');
    case 'openmotion_export_request':
      return t('Exporting video…');
    case 'opendesign_project_write':
      if (studio === 'design' && (action === 'create' || event?.operation === 'create')) return t('Creating design project…');
      if (studio === 'motion' && (action === 'create' || event?.operation === 'create')) return t('Creating Motion project…');
      return t('Working on your request…');
    case 'opendesign_file_write':
      if (studio === 'design') return t('Updating design source…');
      if (studio === 'motion') return t('Updating Motion composition…');
      return t('Working on your request…');
    case 'opendesign_studio_action':
      if (studio === 'motion' && (action === 'export' || event?.progressKey === 'studio_action:export')) {
        return t('Exporting video…');
      }
      return t('Working on your request…');
    case 'opendesign_publish':
      if (args?.target === 'cloud_web' || event?.progressKey === 'publish:cloud_web') {
        return studio === 'game' ? t('Publishing game…') : t('Publishing…');
      }
      if (args?.target === 'local_market' || args?.target === 'wechat_minigame') {
        return t('Publishing game…');
      }
      return t('Working on your request…');
    default:
      if (
        event?.category === 'file_write'
        || event?.category === 'file_edit'
        || event?.category === 'file_delete'
      ) {
        return t('Updating project files…');
      }
      if (event?.category === 'command') {
        return t('Running workspace command…');
      }
      if (event?.category === 'search' || event?.category === 'file_read') {
        return t('Preparing workflow guides & environment…');
      }
      return t('Working on your request…');
  }
}

function resolveConsumerLiveActivity(
  t: Translate,
  options: { chat: SuperAgentChat; turn: TurnGroup; sending?: boolean; engineLabel?: string },
): { icon: string; spinning: boolean; text: string } {
  const { chat, turn, sending, engineLabel } = options;
  if (sending && chat.state !== 'running' && chat.state !== 'waiting') {
    return { icon: 'loader-4-line', spinning: true, text: t('Starting…') };
  }
  const activity = chat.turnActivity;
  const phase = activity?.phase ?? 'thinking';
  if (activity?.label === APPROVAL_CONNECTION_MESSAGE) {
    return { icon: 'error-warning-line', spinning: false, text: t(APPROVAL_CONNECTION_MESSAGE) };
  }
  if (phase === 'connecting') {
    if (chat.engine === 'pilot') return { icon: 'loader-4-line', spinning: true, text: t('Connecting…') };
    return {
      icon: 'loader-4-line',
      spinning: true,
      text: t('Connecting to {agent}…', { agent: activity?.label || engineLabel || 'Super Agent' }),
    };
  }
  if (phase === 'waiting_approval') {
    return { icon: 'loader-4-line', spinning: true, text: t('Waiting for approval…') };
  }
  if (phase === 'streaming') {
    return { icon: 'edit-line', spinning: false, text: t('Writing response…') };
  }
  const runningTools = turn.workItems
    .map(item => (item.role === 'tool' ? item.toolEvent : undefined))
    .filter((ev): ev is SuperAgentToolEvent => Boolean(ev && ev.status === 'running'));
  const isMediaGenerationTool = (ev: SuperAgentToolEvent): boolean => {
    const tool = normalizeOpenMotionToolName(ev.tool ?? '');
    return tool === 'opendesign_capability_run'
      || tool === 'opendesign_job_read'
      || tool === 'opendesign_job_write'
      || tool === 'generate_media'
      || tool === 'openmotion_capability_run'
      || tool === 'openmotion_media_use'
      || tool === 'openmotion_assets'
      || tool === 'openmotion_assets_use'
      || tool === 'openmotion_job_manage';
  };
  const runningNonMediaSubstantive = [...runningTools].reverse().find(
    ev => !isReadOnlyPrepTool(ev, { includeRunning: true, includeFailed: true }) && !isMediaGenerationTool(ev),
  );
  if (runningNonMediaSubstantive) {
    return {
      icon: 'loader-4-line',
      spinning: true,
      text: presentProgressiveToolStatus(t, runningNonMediaSubstantive.tool, runningNonMediaSubstantive),
    };
  }
  const activeMediaJob = [...(activity?.liveMediaJobs ?? [])].reverse().find(isActivelyGeneratingMediaJob);
  if (activeMediaJob) {
    const stageLabel = formatLiveMediaStageLabel(t, activeMediaJob);
    const title = activeMediaJob.title?.trim();
    return {
      icon: 'loader-4-line',
      spinning: true,
      text: title ? `${stageLabel} · ${title}` : stageLabel,
    };
  }
  if (runningTools.length > 0) {
    const runningSubstantive = [...runningTools].reverse().find(
      ev => !isReadOnlyPrepTool(ev, { includeRunning: true, includeFailed: true }),
    );
    const activeEvent = runningSubstantive ?? runningTools[runningTools.length - 1];
    return {
      icon: 'loader-4-line',
      spinning: true,
      text: chat.engine === 'pilot' && activeEvent.category === 'file_read'
        ? t('Reading project files…') : presentProgressiveToolStatus(t, activeEvent.tool, activeEvent),
    };
  }
  if (phase === 'tool' && activity?.activeToolName) {
    return {
      icon: 'loader-4-line',
      spinning: true,
      text: presentProgressiveToolStatus(t, activity.activeToolName),
    };
  }
  return { icon: 'sparkling-line', spinning: false, text: t('Thinking…') };
}

function commandDescription(ev: SuperAgentToolEvent) {
  const label = ev.label?.trim();
  return label && label !== 'Executed command' && label !== ev.tool && label !== ev.command?.trim() ? label : undefined;
}

function ToolStepRow({
  message,
  selfHealed = false,
  suppressArtifactAction = false,
  isConsumerCreativeTurn = false,
  hideSubSecondDuration = false,
  inCommandDetails = false,
  isPilot = false,
  turnTerminated = false,
  onOpenArtifactId,
}: {
  message: SuperAgentMessage;
  selfHealed?: boolean;
  suppressArtifactAction?: boolean;
  isConsumerCreativeTurn?: boolean;
  hideSubSecondDuration?: boolean;
  inCommandDetails?: boolean;
  isPilot?: boolean;
  turnTerminated?: boolean;
  onOpenArtifactId: (artifactId: string) => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const ev = message.toolEvent;
  const isRunning = !turnTerminated && ev?.status === 'running';
  const liveElapsedMs = useLiveElapsedMs(ev?.startedAt, isRunning);
  if (!ev) return null;
  const failedValidation = isFailedGameValidation(ev);
  const rawFailed = failedValidation || ev.status === 'failed' || (turnTerminated && ev.status === 'running');
  const status = rawFailed ? (selfHealed ? 'completed' : 'failed') : (ev.status ?? 'completed');
  const isMemoryProbe = isAgentMemoryShellCommand(ev);
  const fileOp = ev.fileOp ?? ev.files?.[0];
  const diffFiles = (ev.files ?? (fileOp ? [fileOp] : [])).filter(f => f.diffPreview);
  const hasRawPayloads = Boolean((ev.inputPreview && ev.category !== 'command' && diffFiles.length === 0) || ev.outputPreview);
  const hasBody = Boolean(ev.command || diffFiles.length > 0 || hasRawPayloads);
  const isOpen = hasBody && expanded;
  const rawDurationMs = status === 'running'
    ? (liveElapsedMs >= 1000 ? liveElapsedMs : undefined)
    : ev.durationMs;
  const displayDurationMs = hideSubSecondDuration && rawDurationMs !== undefined && rawDurationMs < 1000
    ? undefined
    : rawDurationMs;
  const pilotCommand = isPilot && ev.category === 'command';
  const labelText = (() => {
    if (failedValidation && !selfHealed) return t('Game validation failed');
    if (pilotCommand && !isMemoryProbe) {
      const description = commandDescription(ev);
      if (description === 'Tool result unavailable') return t(description);
      if (status === 'failed') return description ? t('Command failed') + ' · ' + description : t('Command failed');
      if (description) return localizeToolLabel(description, t);
      if (inCommandDetails) return sanitizeUserHomePath(ev.command)?.trim().split('\n', 1)[0] || t('Run command');
      return isRunning ? t('Running workspace command…') : t('Run command');
    }
    if (isPilot && isRunning) {
      return ev.category === 'file_read' ? t('Reading project files…') : presentProgressiveToolStatus(t, ev.tool, ev);
    }
    if (isPilot && fileOp && status === 'failed') return t('Failed') + ' · ' + fileOp.path;
    // A write can replace an existing file. Only the workspace knows whether it was new.
    if (isPilot && ev.category === 'file_write' && ev.status === 'completed' && ev.label?.startsWith('Created ')) {
      return t('Wrote {target}', { target: ev.label.slice('Created '.length) });
    }
    return isMemoryProbe ? t('Checked workspace memory') : localizeToolLabel(ev.label || message.text, t);
  })();
  const hideDetails = isPilot && (isRunning || pilotCommand || (fileOp && status === 'completed'));
  const detail = selfHealed
    ? t('Adjusted parameters and retried automatically')
    : ev.status === 'blocked' && ev.summary && !(pilotCommand && ev.summary === ev.command) ? t(ev.summary)
      : hideDetails ? '' : formatToolSummaryDetail(ev, t, { isConsumerCreativeTurn });
  const showExitPill = ev.exitCode !== undefined && !((isPilot || isMemoryProbe) && ev.exitCode === 0);

  const headerContent = (
    <>
      <span
        className="om-sa-tool-status"
        data-status={status}
        data-category={isMemoryProbe ? 'search' : (ev.category || 'tool')}
      >
        <RemixIcon name={selfHealed ? 'refresh-line' : isMemoryProbe ? 'book-open-line' : categoryIcon(ev.category, status)} size={15} />
      </span>
      <span className="om-sa-tool-label">{labelText}</span>
      {detail && detail !== ev.label && detail !== labelText && (
        <span className="om-sa-tool-summary" title={detail}>{detail}</span>
      )}
      <span className="om-sa-step-trail">
        {fileOp && (!isPilot || ev.status === 'completed') && (fileOp.addedLines !== undefined || fileOp.removedLines !== undefined) && (
          <span className="om-sa-diff-badges">
            {fileOp.addedLines !== undefined && fileOp.addedLines > 0 && (
              <span className="om-sa-diff-add">+{fileOp.addedLines}</span>
            )}
            {fileOp.removedLines !== undefined && fileOp.removedLines > 0 && (
              <span className="om-sa-diff-del">-{fileOp.removedLines}</span>
            )}
          </span>
        )}
        {showExitPill && (
          <span className="om-sa-exit-pill" data-ok={ev.exitCode === 0 || undefined}>
            {ev.exitCode === 0 ? 'exit 0' : `exit ${ev.exitCode}`}
          </span>
        )}
        {displayDurationMs !== undefined && (
          <span className="om-sa-step-time">{formatElapsedDuration(displayDurationMs)}</span>
        )}
        {hasBody && (
          <span className="om-sa-step-chevron" aria-hidden="true">
            <RiArrowDownSLine size={14} />
          </span>
        )}
      </span>
    </>
  );

  return (
    <div className="om-sa-tool-row" data-open={isOpen || undefined} data-retried={selfHealed || undefined}>
      <div className="om-sa-tool-head">
        {hasBody ? (
          <Button
            variant="plain"
            type="button"
            className="om-sa-tool-trigger"
            aria-expanded={isOpen}
            onClick={() => setExpanded(prev => !prev)}
          >
            {headerContent}
          </Button>
        ) : (
          <div className="om-sa-tool-trigger" data-static="true">
            {headerContent}
          </div>
        )}
        {ev.artifactId && !suppressArtifactAction && (
          <Button
            variant="plain"
            type="button"
            className="om-sa-tool-view-btn"
            onClick={event => {
              event.preventDefault();
              event.stopPropagation();
              onOpenArtifactId(ev.artifactId!);
            }}
          >
            <span>{t('Open editor')}</span>
            <RiArrowRightUpLine size={13} />
          </Button>
        )}
      </div>
      {isOpen && (
        <div className="om-sa-tool-body">
          {ev.command && (
            <div className="om-sa-cmd-block">
              <span className="om-sa-cmd-prompt" aria-hidden="true">$</span>
              <code>{sanitizeUserHomePath(ev.command)}</code>
            </div>
          )}
          {diffFiles.map((file, idx) => (
            <div key={`${file.path}-${idx}`} className="om-sa-diff-card">
              <div className="om-sa-diff-head">
                <span className="om-sa-diff-path">{file.path}</span>
                <span className="om-sa-diff-badges">
                  {file.addedLines !== undefined && <span className="om-sa-diff-add">+{file.addedLines}</span>}
                  {file.removedLines !== undefined && <span className="om-sa-diff-del">-{file.removedLines}</span>}
                </span>
              </div>
              {file.diffPreview && <UnifiedDiffView diff={file.diffPreview} />}
            </div>
          ))}
          {hasRawPayloads && (
            <details className="om-sa-tool-raw-details" open={ev.category === 'command'}>
              <summary className="om-sa-tool-raw-summary">
                <span>{t('View technical details')}</span>
                <RiArrowDownSLine size={13} />
              </summary>
              {ev.inputPreview && ev.category !== 'command' && diffFiles.length === 0 && (
                <div className="om-sa-tool-section">
                  <span className="om-sa-tool-section-label">{t('Input')}</span>
                  <pre className="om-sa-tool-pre">{ev.inputPreview}</pre>
                </div>
              )}
              {ev.outputPreview && (
                <div className="om-sa-tool-section">
                  <span className="om-sa-tool-section-label">{t('Output')}</span>
                  <pre className="om-sa-tool-pre">{ev.outputPreview}</pre>
                </div>
              )}
            </details>
          )}
        </div>
      )}
    </div>
  );
}

function ProgressNoteStepRow({
  message,
  onCopyText,
  onOpenWebUrl,
  onOpenFilePath,
}: {
  message: SuperAgentMessage;
  onCopyText?: (text: string) => void;
  onOpenWebUrl?: (url: string) => void;
  onOpenFilePath?: (filePath: string, label?: string) => void;
}) {
  const { t } = useI18n();
  const cleaned = normalizeInternalJargon(stripWorkflowSummaryForDisplay(stripStreamingChoiceCardFence(message.text), true).trim(), t);
  if (!cleaned) return null;
  return (
    <div className="om-sa-progress-note-row">
      <div className="om-sa-progress-note-body">
        <SimpleMarkdown
          content={cleaned}
          compact
          collapsibleCodeBlocks
          onCopyCode={onCopyText}
          onOpenWebUrl={onOpenWebUrl}
          onOpenFilePath={onOpenFilePath}
        />
      </div>
    </div>
  );
}

function CollapsibleStepsGroupRow({
  icon,
  category,
  title,
  summary,
  groupKind,
  items,
  selfHealedIds,
  isPilot,
  isConsumerCreativeTurn = false,
  turnTerminated = false,
  onOpenArtifactId,
}: {
  icon: string;
  category: SuperAgentToolCategory;
  title: string;
  summary?: string;
  groupKind: 'prep' | 'file_edits' | 'commands';
  items: SuperAgentMessage[];
  selfHealedIds: ReadonlySet<string>;
  isPilot: boolean;
  isConsumerCreativeTurn?: boolean;
  turnTerminated?: boolean;
  onOpenArtifactId: (artifactId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const running = !turnTerminated && items.some(item => item.toolEvent?.status === 'running');
  const totalMs = items.reduce((sum, item) => sum + (item.toolEvent?.durationMs ?? 0), 0);
  const showGroupDuration = totalMs > 0 && (isPilot || !isConsumerCreativeTurn || totalMs >= 1000);
  return (
    <div className="om-sa-prep-group" data-group-kind={groupKind} data-open={open || undefined}>
      <Button
        variant="plain"
        type="button"
        className="om-sa-tool-trigger om-sa-prep-group-trigger"
        aria-expanded={open}
        onClick={() => setOpen(prev => !prev)}
      >
        <span className="om-sa-tool-status" data-status={running ? 'running' : 'completed'} data-category={category}>
          <RemixIcon name={running ? 'loader-4-line' : icon} size={14} />
        </span>
        <span className="om-sa-tool-label">{title}</span>
        {summary && <span className="om-sa-tool-summary">{summary}</span>}
        <span className="om-sa-step-trail">
          {!running && showGroupDuration && <span className="om-sa-step-time">{formatElapsedDuration(totalMs)}</span>}
          <span className="om-sa-step-chevron" aria-hidden="true">
            <RiArrowDownSLine size={14} />
          </span>
        </span>
      </Button>
      {open && (
        <div className="om-sa-prep-group-items">
          {items.map(item => item.role === 'reasoning' ? (
            <ReasoningStepRow key={item.id} message={item} isPilot={isPilot} isStreaming={false} />
          ) : (
            <ToolStepRow
              key={item.id}
              inCommandDetails={isPilot && groupKind === 'commands'}
              message={item}
              selfHealed={selfHealedIds.has(item.id)}
              suppressArtifactAction
              isConsumerCreativeTurn={isConsumerCreativeTurn}
              isPilot={isPilot}
              turnTerminated={turnTerminated}
              hideSubSecondDuration={isConsumerCreativeTurn && !isPilot}
              onOpenArtifactId={onOpenArtifactId}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function PrepStepsGroupRow({
  items,
  selfHealedIds,
  isPilot,
  isConsumerCreativeTurn = false,
  turnTerminated = false,
  onOpenArtifactId,
}: {
  items: SuperAgentMessage[];
  selfHealedIds: ReadonlySet<string>;
  isPilot: boolean;
  isConsumerCreativeTurn?: boolean;
  turnTerminated?: boolean;
  onOpenArtifactId: (artifactId: string) => void;
}) {
  const { t } = useI18n();
  return (
    <CollapsibleStepsGroupRow
      icon="book-open-line"
      category="search"
      title={t('Reviewed workflow guides & project context')}
      summary={t('{count} checks', { count: items.length })}
      groupKind="prep"
      items={items}
      selfHealedIds={selfHealedIds}
      isPilot={isPilot}
      isConsumerCreativeTurn={isConsumerCreativeTurn}
      turnTerminated={turnTerminated}
      onOpenArtifactId={onOpenArtifactId}
    />
  );
}

function WorkLogSection({
  isLastTurn,
  turn,
  chat,
  isActiveTurn,
  isConsumerCreativeTurn = false,
  sending = false,
  hideInlineStatus = false,
  hasPendingApproval = false,
  engineLabel,
  activity,
  onOpenArtifactId,
  onNotify,
  onOpenInAssets,
  onCopyText,
  onOpenWebUrl,
  onOpenFilePath,
}: {
  isLastTurn: boolean;
  turn: TurnGroup;
  chat: SuperAgentChat;
  isActiveTurn: boolean;
  isConsumerCreativeTurn?: boolean;
  sending?: boolean;
  hideInlineStatus?: boolean;
  hasPendingApproval?: boolean;
  engineLabel?: string;
  activity?: SuperAgentChat['turnActivity'];
  onOpenArtifactId: (artifactId: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
  onCopyText?: (text: string) => void;
  onOpenWebUrl?: (url: string) => void;
  onOpenFilePath?: (filePath: string, label?: string) => void;
}) {
  const { t } = useI18n();
  const turnTerminated = isTerminatedTurnState(turn.user?.turnOutcome, chat.state, isLastTurn, isActiveTurn);
  const effectiveHasRunning = turnTerminated ? false : turn.hasRunning;
  const isTurnFinished = !isActiveTurn && !effectiveHasRunning && turn.assistantItems.length > 0;
  const effectiveActivity = activity ?? chat.turnActivity;
  const isRunning = (isActiveTurn && !hasPendingApproval) || effectiveHasRunning;
  const isPilot = chat.engine === 'pilot';
  const showIndividualSteps = isPilot && isRunning;
  const shouldAutoExpand = isConsumerCreativeTurn && !isPilot
    ? (!isRunning && !isTurnFinished)
    : !isTurnFinished;
  const [userToggled, setUserToggled] = useState<boolean | null>(null);
  const [mountStartedAt] = useState(() => Date.now());
  const liveStart = effectiveActivity?.startedAt ?? turn.workItems[0]?.createdAt ?? turn.user?.createdAt ?? mountStartedAt;
  const liveRunningMs = useLiveElapsedMs(liveStart, isRunning, 250);
  const activeReasoningId = isActiveTurn && (!effectiveActivity || effectiveActivity.phase === 'thinking')
    ? turn.workItems.at(-1)?.id
    : undefined;

  useEffect(() => {
    if (isTurnFinished) {
      setUserToggled(null);
    }
  }, [isTurnFinished]);

  const expanded = userToggled ?? shouldAutoExpand;
  const itemsScroll = usePilotFollow(isPilot && expanded && isRunning, turn);
  const showInlineLive = isActiveTurn && !hasPendingApproval && !hideInlineStatus;
  const liveMediaJobs = isActiveTurn ? (effectiveActivity?.liveMediaJobs ?? []) : [];

  if (!turn.workItems.length && !turn.commentaryItems.length && !showInlineLive && !liveMediaJobs.length) return null;

  const toolCount = turn.workItems.filter(m => m.role === 'tool').length;
  const stepCount = turn.workItems.length;
  const plan = isActiveTurn ? (chat.turnActivity?.plan ?? []) : [];
  const planTotal = plan.length;
  const planDone = plan.filter(item => item.status === 'completed').length;
  const durationStr = formatElapsedDuration(turn.durationMs);
  const stepMeta = isRunning
    ? (planTotal > 0 ? t('{done}/{total} tasks', { done: planDone, total: planTotal }) : '')
    : (!isConsumerCreativeTurn && stepCount > 0 && durationStr ? t('{count} steps', { count: stepCount }) : '');

  const summaryTitle = isRunning
    ? t('Working for {time}', { time: formatWorkingDuration(liveRunningMs) })
    : isConsumerCreativeTurn
      ? (durationStr ? t('Worked for {duration}', { duration: durationStr }) : t('Process details'))
      : durationStr
        ? t('Worked for {duration} · {count} steps', { duration: durationStr, count: stepCount })
        : toolCount > 0
          ? t('Execution steps ({count})', { count: stepCount })
          : t('Thought');

  const hasActiveWorkItem = !turnTerminated && turn.workItems.some(
    item => (item.role === 'tool' && item.toolEvent?.status === 'running')
      || (item.role === 'reasoning' && item.status === 'streaming'),
  );
  const phase = sending && chat.state !== 'running' && chat.state !== 'waiting'
    ? 'connecting'
    : (chat.turnActivity?.phase ?? 'thinking');
  const lastEntry = turn.timelineEntries.at(-1);
  const showPilotStatus = isPilot && showInlineLive && !hasActiveWorkItem
    && !turn.assistantItems.length && !plan.some(item => item.status === 'in_progress')
    && !(lastEntry?.role === 'assistant' && (phase === 'streaming' || lastEntry.phase !== 'commentary'));
  const statusText = resolveLiveTurnStatusText(t, { chat, sending, engineLabel });
  const phaseIcon = phase === 'streaming'
    ? 'edit-line'
    : phase === 'thinking'
      ? 'sparkling-line'
      : 'loader-4-line';
  const spinningIcon = phaseIcon === 'loader-4-line';

  const showConsumerLiveDigest = isConsumerCreativeTurn
    && !isPilot
    && !expanded
    && isActiveTurn
    && turn.assistantItems.length === 0
    && (showInlineLive || turn.commentaryItems.length > 0);

  type DigestMilestone = { id: string; label: string; artifactId?: string };
  type ChronologicalDigestBlock =
    | { kind: 'commentary'; message: SuperAgentMessage }
    | { kind: 'milestones'; id: string; items: DigestMilestone[]; showPrepCompleted: boolean };

  const consumerDigest = showConsumerLiveDigest ? (() => {
    const lastArtifactEntryById = new Map<string, string>();
    for (const entry of turn.workItems) {
      if (entry.toolEvent?.artifactId) {
        lastArtifactEntryById.set(entry.toolEvent.artifactId, entry.id);
      }
    }

    const blocks: ChronologicalDigestBlock[] = [];
    let segMilestones = new Map<string, DigestMilestone>();
    let segPrepCount = 0;
    let segFirstId = '';

    const flushToolSegment = () => {
      const items = [...segMilestones.values()].slice(-3);
      const showPrepCompleted = items.length === 0 && segPrepCount >= 2;
      if (items.length > 0 || showPrepCompleted) {
        blocks.push({
          kind: 'milestones',
          id: segFirstId || `seg-${blocks.length}`,
          items,
          showPrepCompleted,
        });
      }
      segMilestones = new Map();
      segPrepCount = 0;
      segFirstId = '';
    };

    for (const entry of turn.timelineEntries) {
      if (entry.role === 'assistant' && entry.text.trim()) {
        flushToolSegment();
        blocks.push({ kind: 'commentary', message: entry });
        continue;
      }
      if (entry.role !== 'tool' || !entry.toolEvent) continue;
      const ev = entry.toolEvent;
      if (ev.status !== 'completed' || isFailedGameValidation(ev)) continue;
      if (!segFirstId) segFirstId = entry.id;
      if (isReadOnlyPrepTool(ev)) {
        segPrepCount += 1;
        continue;
      }
      const normalizedTool = normalizeOpenMotionToolName(ev.tool ?? '');
      const isSandboxTool = !normalizedTool.startsWith('opendesign_') && !normalizedTool.startsWith('openmotion_');
      const label = isSandboxTool && (ev.category === 'file_write' || ev.category === 'file_edit' || ev.category === 'file_delete')
        ? t('Updated project files')
        : isSandboxTool && ev.category === 'command'
          ? t('Ran workspace commands')
          : localizeToolLabel(ev.label || entry.text, t);
      const artifactId = ev.artifactId && lastArtifactEntryById.get(ev.artifactId) === entry.id
        ? ev.artifactId
        : undefined;
      segMilestones.delete(label);
      segMilestones.set(label, { id: entry.id, label, artifactId });
    }
    flushToolSegment();

    const liveActivity = showInlineLive
      ? resolveConsumerLiveActivity(t, { chat, turn, sending, engineLabel })
      : null;
    return { blocks, liveActivity };
  })() : null;

  return (
    <div className="om-sa-work-log" data-pilot={isPilot || undefined} data-active={isActiveTurn || undefined}>
      <Button
        variant="plain"
        type="button"
        className="om-sa-work-summary-btn"
        aria-expanded={expanded}
        onClick={() => setUserToggled(prev => !(prev ?? shouldAutoExpand))}
      >
        <span className="om-sa-work-summary-main">
          {isPilot ? (
            <PilotSummary
              running={isRunning}
              waiting={isActiveTurn && hasPendingApproval}
              failed={turn.user?.turnOutcome ? turn.user.turnOutcome === 'failed' : (isLastTurn && chat.state === 'failed')}
              stopped={turn.user?.turnOutcome ? turn.user.turnOutcome === 'cancelled' : (isLastTurn && chat.state === 'cancelled')}
              finished={turn.user?.turnOutcome ? turn.user.turnOutcome === 'completed' : isTurnFinished}
              duration={isRunning ? liveRunningMs : turn.durationMs}
            />
          ) : (
            <span className={isRunning ? 'om-sa-work-summary-label om-sa-work-summary-timer' : 'om-sa-work-summary-label'}>
              {summaryTitle}
            </span>
          )}
          <span className="om-sa-work-chevron" data-open={expanded || undefined}>
            <RiArrowDownSLine size={14} />
          </span>
        </span>
        <span className="om-sa-work-summary-right">
          {!isPilot && stepMeta && isRunning && (
            <span className="om-sa-work-summary-meta">{stepMeta}</span>
          )}
          {turn.hasFailure && (isPilot ? !expanded : !isRunning && !isTurnFinished) && (
            <span className="om-sa-work-pill" data-tone="danger">
              {t('Needs attention')}
            </span>
          )}
        </span>
      </Button>
      {consumerDigest && (
        <div className="om-sa-live-digest">
          {consumerDigest.blocks.map(block => {
            if (block.kind === 'commentary') {
              const msg = block.message;
              const commentaryContent = normalizeInternalJargon(stripWorkflowSummaryForDisplay(stripStreamingChoiceCardFence(msg.text), true).trim(), t);
              if (!commentaryContent) return null;
              return (
                <article
                  key={msg.id}
                  className="om-sa-message om-sa-live-commentary-item"
                  data-role="assistant"
                  data-commentary="live"
                  data-streaming={msg.status === 'streaming' ? 'true' : undefined}
                >
                  <div className="om-sa-message-body">
                    <div className="om-sa-assistant-content">
                      <SimpleMarkdown
                        content={commentaryContent}
                        collapsibleCodeBlocks
                        onCopyCode={onCopyText}
                        onOpenWebUrl={onOpenWebUrl}
                        onOpenFilePath={onOpenFilePath}
                      />
                    </div>
                  </div>
                </article>
              );
            }
            if (planTotal > 0) return null;
            return (
              <div key={block.id} className="om-sa-live-milestone-group">
                {block.items.map(milestone => (
                  <div key={milestone.id} className="om-sa-live-milestone-row">
                    <span className="om-sa-live-milestone-icon" aria-hidden="true">
                      <RiCheckLine size={14} />
                    </span>
                    <span className="om-sa-live-milestone-label">{milestone.label}</span>
                    {milestone.artifactId && (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-sa-tool-view-btn"
                        onClick={() => onOpenArtifactId(milestone.artifactId!)}
                      >
                        <span>{t('Open editor')}</span>
                        <RiArrowRightUpLine size={13} />
                      </Button>
                    )}
                  </div>
                ))}
                {block.showPrepCompleted && (
                  <div className="om-sa-live-milestone-row" data-kind="prep">
                    <span className="om-sa-live-milestone-icon" aria-hidden="true">
                      <RiBookOpenLine size={14} />
                    </span>
                    <span className="om-sa-live-milestone-label">
                      {t('Reviewed workflow guides & project context')}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
          {planTotal > 0 && <LivePlanCard plan={chat.turnActivity?.plan} />}
          {consumerDigest.liveActivity && (
            <div className="om-sa-live-reply-phase" role="status" aria-live="polite">
              <span
                className="om-sa-live-reply-icon"
                data-spinning={consumerDigest.liveActivity.spinning || undefined}
                aria-hidden="true"
              >
                <RemixIcon name={consumerDigest.liveActivity.icon} size={14} />
              </span>
              <span className="om-sa-live-status-label om-sa-shimmer-text">
                {consumerDigest.liveActivity.text}
              </span>
            </div>
          )}
        </div>
      )}
      {expanded && (
        <div
          className="om-sa-work-items"
          {...itemsScroll}
          tabIndex={isPilot ? 0 : undefined}
          role={isPilot ? 'region' : undefined}
          aria-label={isPilot ? t('Process details') : undefined}
        >
          {(() => {
            const entries = turn.timelineEntries;
            const lastArtifactEntryById = new Map<string, string>();
            const selfHealedIds = new Set<string>();

            for (let i = 0; i < entries.length; i += 1) {
              const cur = entries[i];
              const ev = cur.toolEvent;
              if (ev?.artifactId) {
                lastArtifactEntryById.set(ev.artifactId, cur.id);
              }
              if (ev && ev.status === 'failed' && !isFailedGameValidation(ev)) {
                const curHealKey = toolHealKey(ev, chat.engine === 'pilot');
                const laterEntries = entries.slice(i + 1);
                const healedSameTool = Boolean(curHealKey) && laterEntries.some(later => {
                  const lev = later.toolEvent;
                  if (!lev) return false;
                  return toolHealKey(lev, chat.engine === 'pilot') === curHealKey && lev.status === 'completed' && !isFailedGameValidation(lev);
                });
                const hasLaterProgress = laterEntries.some(later =>
                  (later.role === 'tool' && later.toolEvent?.status === 'completed' && !isFailedGameValidation(later.toolEvent))
                  || (later.role === 'assistant' && Boolean(later.text.trim())),
                );
                const prepInternalNoise = isReadOnlyPrepTool(ev, { includeFailed: true })
                  && (isInternalArgError(ev) || hasLaterProgress);
                if (healedSameTool || prepInternalNoise) {
                  selfHealedIds.add(cur.id);
                }
              }
            }

            const isGroupablePrepEntry = (entry: SuperAgentMessage): boolean => {
              if (entry.role !== 'tool' || !entry.toolEvent) return false;
              if (isPilot && (entry.toolEvent.category === 'command' || entry.toolEvent.category?.startsWith('file_'))) return false;
              if (isReadOnlyPrepTool(entry.toolEvent)) return true;
              return selfHealedIds.has(entry.id) && isReadOnlyPrepTool(entry.toolEvent, { includeFailed: true });
            };

            const isGroupableSandboxFileEditEntry = (entry: SuperAgentMessage): boolean => {
              if (entry.role !== 'tool' || !entry.toolEvent) return false;
              const ev = entry.toolEvent;
              if (ev.status !== 'completed' && !selfHealedIds.has(entry.id)) return false;
              if (ev.artifactId || ev.actionCard || ev.tuningCard) return false;
              const normalized = normalizeOpenMotionToolName(ev.tool ?? '');
              if (normalized.startsWith('opendesign_') || normalized.startsWith('openmotion_')) return false;
              return ev.category === 'file_write' || ev.category === 'file_edit' || ev.category === 'file_delete';
            };

            const isGroupableSandboxCommandEntry = (entry: SuperAgentMessage): boolean => {
              if (entry.role !== 'tool' || !entry.toolEvent) return false;
              const ev = entry.toolEvent;
              if (ev.category !== 'command' || ev.artifactId || ev.actionCard || ev.tuningCard) return false;
              if (isAgentMemoryShellCommand(ev)) return false;
              if (isPilot) {
                return (ev.status === 'completed' || (!turnTerminated && ev.status === 'running')) && !commandDescription(ev)
                  && !ev.fileOp && !ev.files?.length && !ev.validation && ev.validationPassed === undefined;
              }
              if (ev.status !== 'completed' && !selfHealedIds.has(entry.id)) return false;
              const normalized = normalizeOpenMotionToolName(ev.tool ?? '');
              if (normalized.startsWith('opendesign_') || normalized.startsWith('openmotion_')) return false;
              return true;
            };

            const rendered: ReactNode[] = [];
            let i = 0;
            while (i < entries.length) {
              const item = entries[i];
              if (!showIndividualSteps && isGroupablePrepEntry(item)) {
                let j = i + 1;
                while (j < entries.length && isGroupablePrepEntry(entries[j])) {
                  j += 1;
                }
                if (j - i >= 2) {
                  const batch = entries.slice(i, j);
                  rendered.push(
                    <PrepStepsGroupRow
                      key={`prep:${batch[0].id}`}
                      items={batch}
                      selfHealedIds={selfHealedIds}
                      isPilot={isPilot}
                      isConsumerCreativeTurn={isConsumerCreativeTurn}
                      turnTerminated={turnTerminated}
                      onOpenArtifactId={onOpenArtifactId}
                    />,
                  );
                  i = j;
                  continue;
                }
              }

              if (!isPilot && isGroupableSandboxFileEditEntry(item)) {
                let j = i + 1;
                while (j < entries.length && isGroupableSandboxFileEditEntry(entries[j])) {
                  j += 1;
                }
                if (j - i >= 2) {
                  const batch = entries.slice(i, j);
                  const uniquePaths = new Set<string>();
                  for (const step of batch) {
                    const ops = step.toolEvent?.files?.length
                      ? step.toolEvent.files
                      : step.toolEvent?.fileOp
                        ? [step.toolEvent.fileOp]
                        : [];
                    for (const op of ops) {
                      if (op.path) uniquePaths.add(op.path);
                    }
                  }
                  const fileCount = uniquePaths.size || batch.length;
                  rendered.push(
                    <CollapsibleStepsGroupRow
                      key={`files:${batch[0].id}`}
                      icon="file-code-line"
                      category="file_edit"
                      title={t('Updated project files')}
                      summary={t('{count} files', { count: fileCount })}
                      groupKind="file_edits"
                      items={batch}
                      selfHealedIds={selfHealedIds}
                      isPilot={isPilot}
                      isConsumerCreativeTurn={isConsumerCreativeTurn}
                      turnTerminated={turnTerminated}
                      onOpenArtifactId={onOpenArtifactId}
                    />,
                  );
                  i = j;
                  continue;
                }
              }

              if (isGroupableSandboxCommandEntry(item)) {
                // Only bridge finished thoughts between anonymous calls. A trailing thought
                // stays on the timeline until the next operation establishes its context.
                let j = i + 1;
                let count = 1;
                for (let next = j; next < entries.length; next++) {
                  const step = entries[next];
                  if (isPilot && step.role === 'reasoning' && step.status === 'completed') continue;
                  if (!isGroupableSandboxCommandEntry(step)) break;
                  j = next + 1;
                  count++;
                }
                if (isPilot || count > 1) {
                  const batch = entries.slice(i, j);
                  rendered.push(
                    <CollapsibleStepsGroupRow
                      key={`cmds:${batch[0].id}`}
                      icon="terminal-box-fill"
                      category="command"
                      title={isPilot ? t('Execution details ({count})', { count }) : t('Ran workspace commands')}
                      summary={isPilot ? undefined : t('{count} commands', { count })}
                      groupKind="commands"
                      items={batch}
                      selfHealedIds={selfHealedIds}
                      isPilot={isPilot}
                      isConsumerCreativeTurn={isConsumerCreativeTurn}
                      turnTerminated={turnTerminated}
                      onOpenArtifactId={onOpenArtifactId}
                    />,
                  );
                  i = j;
                  continue;
                }
              }

              if (item.role === 'assistant') {
                rendered.push(
                  <ProgressNoteStepRow
                    key={item.id}
                    message={item}
                    onCopyText={onCopyText}
                    onOpenWebUrl={onOpenWebUrl}
                    onOpenFilePath={onOpenFilePath}
                  />,
                );
              } else if (item.role === 'reasoning') {
                rendered.push(
                  <ReasoningStepRow
                    key={item.id}
                    message={item}
                    isPilot={isPilot}
                    isStreaming={(!isPilot || showInlineLive) && item.id === activeReasoningId && item.status === 'streaming'}
                    onCopyText={onCopyText}
                    onOpenWebUrl={onOpenWebUrl}
                    onOpenFilePath={onOpenFilePath}
                  />,
                );
              } else {
                const aid = item.toolEvent?.artifactId;
                const suppressArtifactAction = Boolean(aid && lastArtifactEntryById.get(aid) !== item.id);
                rendered.push(
                  <ToolStepRow
                    key={item.id}
                    message={item}
                    selfHealed={selfHealedIds.has(item.id)}
                    isPilot={isPilot}
                    turnTerminated={turnTerminated}
                    suppressArtifactAction={suppressArtifactAction}
                    isConsumerCreativeTurn={isConsumerCreativeTurn}
                    onOpenArtifactId={onOpenArtifactId}
                  />,
                );
              }
              i += 1;
            }
            return rendered;
          })()}
          {showPilotStatus && (
            <div className="om-sa-live-reply-phase" role="status">
              {resolveConsumerLiveActivity(t, { chat, turn, sending, engineLabel }).text}
            </div>
          )}
          {!isPilot && showInlineLive && !hasActiveWorkItem && (
            <div className="om-sa-live-reply-phase" role="status" aria-live="polite">
              <span className="om-sa-live-reply-icon" data-spinning={spinningIcon || undefined} aria-hidden="true">
                <RemixIcon name={phaseIcon} size={14} />
              </span>
              <span className="om-sa-live-status-label om-sa-shimmer-text">
                {isConsumerCreativeTurn
                  ? resolveConsumerLiveActivity(t, { chat, turn, sending, engineLabel }).text
                  : statusText}
              </span>
            </div>
          )}
          {showInlineLive && <LivePlanCard plan={chat.turnActivity?.plan} />}
        </div>
      )}
      {liveMediaJobs.length > 0 && (
        <LiveMediaShelf
          jobs={liveMediaJobs}
          artifacts={chat.artifacts}
          studioId={resolveLiveMediaStudioId(chat)}
          onOpenArtifactId={onOpenArtifactId}
          onNotify={onNotify}
          onOpenInAssets={onOpenInAssets}
        />
      )}
    </div>
  );
}

function LivePlanCard({ plan }: { plan: NonNullable<SuperAgentChat['turnActivity']>['plan'] }) {
  const { t } = useI18n();
  if (!plan || !plan.length) return null;
  return (
    <div className="om-sa-plan-card">
      <div className="om-sa-plan-head">{t('Plan')}</div>
      <ul className="om-sa-plan-list">
        {plan.map((entry, idx) => (
          <li key={idx} className="om-sa-plan-item" data-status={entry.status}>
            <RemixIcon
              name={
                entry.status === 'completed'
                  ? 'checkbox-circle-line'
                  : entry.status === 'in_progress'
                    ? 'loader-4-line'
                    : 'checkbox-blank-line'
              }
              size={14}
            />
            <span>{entry.content}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LiveTurnStatusBar({
  chat,
  sending,
  engineLabel,
}: {
  chat: SuperAgentChat;
  sending?: boolean;
  engineLabel?: string;
}) {
  const { t } = useI18n();
  const [mountStartedAt] = useState(() => Date.now());
  const startedAt = chat.turnActivity?.startedAt || chat.updatedAt || mountStartedAt;
  const elapsedMs = useLiveElapsedMs(startedAt, true, 250);
  const statusText = resolveLiveTurnStatusText(t, { chat, sending, engineLabel });
  const phase = sending && chat.state !== 'running' && chat.state !== 'waiting'
    ? 'connecting'
    : (chat.turnActivity?.phase ?? 'thinking');
  const plan = chat.turnActivity?.plan ?? [];
  const planTotal = plan.length;
  const planDone = plan.filter(item => item.status === 'completed').length;
  const stepMeta = planTotal > 0
    ? t('{done}/{total} tasks', { done: planDone, total: planTotal })
    : '';
  const phaseIcon = phase === 'streaming'
    ? 'edit-line'
    : phase === 'thinking'
      ? 'sparkling-line'
      : 'loader-4-line';
  const spinningIcon = phaseIcon === 'loader-4-line';

  return (
    <article
      className="om-sa-message om-sa-live-reply"
      data-role="assistant"
      data-phase={phase}
      role="status"
      aria-live="polite"
    >
      <div className="om-sa-live-reply-head">
        <span className="om-sa-live-reply-elapsed">
          {t('Working for {time}', { time: formatWorkingDuration(elapsedMs) })}
        </span>
        {stepMeta && <span className="om-sa-live-reply-steps">{stepMeta}</span>}
      </div>
      <div className="om-sa-live-reply-phase">
        <span className="om-sa-live-reply-icon" data-spinning={spinningIcon || undefined} aria-hidden="true">
          <RemixIcon name={phaseIcon} size={14} />
        </span>
        <span className="om-sa-live-status-label om-sa-shimmer-text">{statusText}</span>
      </div>
      <LivePlanCard plan={chat.turnActivity?.plan} />
    </article>
  );
}

export function SuperAgentLiveProgressDock({
  chat,
  busy,
  sending,
  engineLabel,
}: {
  chat: SuperAgentChat | null;
  busy: boolean;
  sending: boolean;
  engineLabel?: string;
}) {
  const { t } = useI18n();
  const active = busy || sending;
  const [mountStartedAt] = useState(() => Date.now());
  const startedAt = busy ? (chat?.turnActivity?.startedAt || chat?.updatedAt || mountStartedAt) : mountStartedAt;
  const elapsedMs = useLiveElapsedMs(startedAt, active, 200);

  if (!active || (chat?.approvals.length ?? 0) > 0) return null;

  const plan = chat?.turnActivity?.plan ?? [];
  const planTotal = plan.length;
  const planDone = plan.filter(item => item.status === 'completed').length;
  const determinatePct = planTotal > 0 ? Math.max(8, Math.min(100, Math.round((planDone / planTotal) * 100))) : undefined;
  const statusText = resolveLiveTurnStatusText(t, { chat, sending, engineLabel });
  const stepMeta = planTotal > 0
    ? t('{done}/{total} tasks', { done: planDone, total: planTotal })
    : '';

  return (
    <div className="om-sa-progress-dock" role="status" aria-live="polite">
      <div className="om-sa-progress-track" aria-hidden="true">
        <div
          className="om-sa-progress-bar"
          data-determinate={determinatePct !== undefined || undefined}
          style={determinatePct !== undefined ? { width: `${determinatePct}%` } : undefined}
        />
      </div>
      <div className="om-sa-progress-row">
        <div className="om-sa-progress-main">
          <WorkingIndicator />
          <span className="om-sa-live-status-label">{statusText}</span>
        </div>
        <div className="om-sa-progress-meta">
          {stepMeta && <span className="om-sa-progress-steps">{stepMeta}</span>}
          <span className="om-sa-live-timer">{formatElapsedDuration(elapsedMs)}</span>
        </div>
      </div>
    </div>
  );
}

function isLongUserQuery(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length > 260) return true;
  return trimmed.split(/\r?\n/).length > 4;
}

function UserMessageBubble({
  text,
  segments,
  attachments,
  onPreviewAttachment,
}: {
  text: string;
  segments?: SuperAgentPromptSegment[];
  attachments?: SuperAgentResourceAttachment[];
  onPreviewAttachment?: (attachment: SuperAgentResourceAttachment) => void;
}) {
  const hasInlineMentions = Boolean(segments?.some(seg => seg.type === 'mention'));
  const game = !hasInlineMentions ? attachments?.find(attachment => attachment.kind === 'game-project') : undefined;
  const brief = game ? readDirectGameBrief(text, game.id) : undefined;

  return brief ? (
    <GameBriefBubble brief={brief} instruction={text} />
  ) : (
    <FullUserMessageBubble
      text={text}
      segments={segments}
      attachments={attachments}
      onPreviewAttachment={onPreviewAttachment}
    />
  );
}

function GameBriefBubble({ brief, instruction }: { brief: string; instruction: string }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();

  return (
    <div className="om-sa-user-bubble om-sa-user-bubble-collapsible" data-game-brief>
      <div className="om-sa-user-bubble-text" data-preview={isLongUserQuery(brief) || undefined}>
        {brief}
      </div>
      <Button
        variant="plain"
        type="button"
        className="om-sa-user-bubble-toggle"
        aria-expanded={expanded}
        aria-controls={expanded ? detailsId : undefined}
        onClick={() => setExpanded(value => !value)}
      >
        <span className="om-sa-user-toggle-cta">
          <span>{t('Agent instructions')}</span>
          <span className="om-sa-user-toggle-chevron" data-open={expanded || undefined} aria-hidden="true">
            <RiArrowDownSLine size={14} />
          </span>
        </span>
      </Button>
      {expanded && (
        <div id={detailsId} className="om-sa-user-bubble-text" data-details tabIndex={0}>
          {instruction}
        </div>
      )}
    </div>
  );
}

function FullUserMessageBubble({
  text,
  segments,
  attachments,
  onPreviewAttachment,
}: {
  text: string;
  segments?: SuperAgentPromptSegment[];
  attachments?: SuperAgentResourceAttachment[];
  onPreviewAttachment?: (attachment: SuperAgentResourceAttachment) => void;
}) {
  const { t } = useI18n();
  const isLong = useMemo(() => isLongUserQuery(text), [text]);
  const lineCount = useMemo(() => text.trim().split(/\r?\n/).length, [text]);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [hoverExpanded, setHoverExpanded] = useState(false);
  const hoverTimerRef = useRef<number | null>(null);
  const suppressHoverRef = useRef(false);

  const hasInlineMentions = Boolean(segments?.some(seg => seg.type === 'mention'));
  const attachmentByKey = useMemo(() => {
    const map = new Map<string, SuperAgentResourceAttachment>();
    for (const att of attachments ?? []) {
      map.set(resourceKey(att), att);
    }
    return map;
  }, [attachments]);

  const renderedContent = useMemo(() => {
    if (!hasInlineMentions || !segments?.length) return text;
    return segments.map((seg, idx) => {
      if (seg.type === 'text') {
        return <span key={`txt:${idx}`}>{seg.text}</span>;
      }
      const resolved = attachmentByKey.get(seg.attachmentKey) ?? {
        id: seg.attachmentKey,
        kind: seg.kind,
        title: seg.label,
      };
      return (
        <InlineMentionChip
          key={`mention:${seg.attachmentKey}:${idx}`}
          attachment={resolved}
          onOpen={onPreviewAttachment}
        />
      );
    });
  }, [hasInlineMentions, segments, text, attachmentByKey, onPreviewAttachment]);

  useEffect(() => () => {
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
  }, []);

  if (!isLong) {
    return <div className="om-sa-user-bubble">{renderedContent}</div>;
  }

  const expanded = pinnedOpen || hoverExpanded;

  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  const handleMouseEnter = () => {
    if (pinnedOpen || hoverExpanded || suppressHoverRef.current) return;
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setHoverExpanded(true);
    }, 240);
  };

  const handleMouseLeave = () => {
    clearHoverTimer();
    suppressHoverRef.current = false;
    if (!pinnedOpen && hoverExpanded) {
      setHoverExpanded(false);
    }
  };

  const handleExpandClick = () => {
    clearHoverTimer();
    suppressHoverRef.current = false;
    setPinnedOpen(true);
    setHoverExpanded(false);
  };

  const handleCollapseClick = () => {
    clearHoverTimer();
    suppressHoverRef.current = true;
    setPinnedOpen(false);
    setHoverExpanded(false);
  };

  const metaHint = lineCount > 4
    ? t('{count} lines', { count: lineCount })
    : `${text.trim().length.toLocaleString()} chars`;

  return (
    <div
      className="om-sa-user-bubble om-sa-user-bubble-collapsible"
      data-expanded={expanded || undefined}
      data-collapsed={!expanded || undefined}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {expanded && (
        <div className="om-sa-user-bubble-bar">
          <span className="om-sa-user-bubble-meta">
            {t('Full prompt')} · {metaHint}
          </span>
          <Button
            variant="plain"
            type="button"
            className="om-sa-user-collapse-pill"
            aria-expanded="true"
            onClick={handleCollapseClick}
          >
            <span>{t('Collapse')}</span>
            <span className="om-sa-user-toggle-chevron" data-open aria-hidden="true">
              <RiArrowDownSLine size={14} />
            </span>
          </Button>
        </div>
      )}

      <div
        className="om-sa-user-bubble-text"
        onClick={!expanded ? handleExpandClick : undefined}
      >
        {renderedContent}
      </div>

      <Button
        variant="plain"
        type="button"
        className="om-sa-user-bubble-toggle"
        aria-expanded={expanded}
        onClick={expanded ? handleCollapseClick : handleExpandClick}
      >
        <span className="om-sa-user-toggle-hint">{metaHint}</span>
        <span className="om-sa-user-toggle-cta">
          <span>{expanded ? t('Collapse') : t('Show full prompt')}</span>
          <span className="om-sa-user-toggle-chevron" data-open={expanded || undefined} aria-hidden="true">
            <RiArrowDownSLine size={14} />
          </span>
        </span>
      </Button>
    </div>
  );
}

const PROJECT_ARTIFACT_PREFIX: Partial<Record<SuperAgentResourceAttachment['kind'], string>> = {
  'game-project': 'game:',
  'design-project': 'design:',
  'motion-project': 'motion:',
};

function resolveUserMessageAttachments(
  userMsg: SuperAgentMessage,
  chat: Pick<SuperAgentChat, 'artifacts' | 'intent'>,
  isFirstTurn: boolean,
): SuperAgentResourceAttachment[] {
  const normalizedPrompt = userMsg.text.trim();
  const rawAttachments = userMsg.attachments ?? [];
  const inlineKeys = new Set(
    (userMsg.segments ?? [])
      .filter(seg => seg.type === 'mention')
      .map(seg => seg.attachmentKey),
  );
  const visibleAttachments: SuperAgentResourceAttachment[] = [];

  for (const att of rawAttachments) {
    if (inlineKeys.has(resourceKey(att))) continue;
    const cleanTitle = att.title.trim();
    if (/^Make an original game in the spirit of\b/i.test(cleanTitle)) continue;

    const projectPrefix = PROJECT_ARTIFACT_PREFIX[att.kind];
    if (projectPrefix) {
      const matchesChatArtifact = chat.artifacts.some(
        artifact => artifact.kind === att.kind
          && (artifact.projectId === att.id || artifact.id === `${projectPrefix}${att.id}` || artifact.id.startsWith(`${projectPrefix}${att.id}@`)),
      );
      if (matchesChatArtifact) continue;
    }

    if (att.kind === 'game-project') {
      const matchesPromptTitle = Boolean(normalizedPrompt) && Boolean(cleanTitle) && (
        cleanTitle === normalizedPrompt
        || normalizedPrompt.endsWith(`· ${cleanTitle}`)
        || normalizedPrompt.endsWith(`·${cleanTitle}`)
      );
      if (matchesPromptTitle || (isFirstTurn && chat.intent === 'game')) continue;
    }

    visibleAttachments.push(att);
  }

  return visibleAttachments;
}

export type SuperAgentTurnFeedbackSubmit = {
  turnId: string;
  rating: 'positive' | 'negative' | 'clear';
  reasons?: SuperAgentFeedbackReason[];
  note?: string;
  scene: SuperAgentFeedbackScene;
  artifactKind?: string;
  action: SuperAgentTurnFeedbackAction;
};

type OpenTurnFeedbackState = {
  turnId: string;
  rating: SuperAgentTurnFeedbackRating;
  scene: SuperAgentFeedbackScene;
  artifactKind?: string;
  reasons: SuperAgentFeedbackReason[];
  note: string;
  submitting: boolean;
};

const TURN_FEEDBACK_TAGS: Record<
  SuperAgentFeedbackScene,
  Record<SuperAgentTurnFeedbackRating, ReadonlyArray<{ id: SuperAgentFeedbackReason; label: string }>>
> = {
  game: {
    positive: [
      { id: 'game_fun', label: 'Fun to play' },
      { id: 'game_great_visuals', label: 'Great visuals' },
      { id: 'game_smooth_controls', label: 'Smooth controls' },
      { id: 'game_matches_request', label: 'Nailed my request' },
    ],
    negative: [
      { id: 'game_not_fun', label: "Gameplay isn't fun" },
      { id: 'game_weak_visuals', label: 'Visuals need polish' },
      { id: 'game_clunky_controls', label: 'Controls feel off' },
      { id: 'game_buggy_or_broken', label: 'Broken or buggy' },
      { id: 'game_missed_request', label: 'Missed my request' },
    ],
  },
  general: {
    positive: [
      { id: 'great_result', label: 'Great result' },
      { id: 'matches_request', label: 'Nailed my request' },
      { id: 'fast_delivery', label: 'Fast delivery' },
      { id: 'clear_and_helpful', label: 'Clear and helpful' },
    ],
    negative: [
      { id: 'missed_request', label: 'Missed my request' },
      { id: 'low_quality', label: 'Low output quality' },
      { id: 'broken_or_error', label: 'Broken or errored' },
      { id: 'too_slow_or_off_track', label: 'Too slow or off-track' },
    ],
  },
};

function formatUserMessageTime(createdAt: number, locale: string): { short: string; full: string } | null {
  if (!Number.isFinite(createdAt) || createdAt <= 0) return null;
  const date = new Date(createdAt);
  if (!Number.isFinite(date.getTime())) return null;
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  const sameYear = date.getFullYear() === now.getFullYear();
  try {
    const short = new Intl.DateTimeFormat(
      locale,
      sameDay
        ? { hour: '2-digit', minute: '2-digit', hour12: false }
        : sameYear
          ? { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }
          : { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false },
    ).format(date);
    const full = new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date);
    return { short, full };
  } catch {
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    return { short: `${hh}:${mm}`, full: date.toISOString() };
  }
}

export function ExecutionTimeline({
  chat,
  busy,
  sending,
  hideInlineStatus,
  hideApprovals = false,
  continueDisabled,
  engineLabel,
  activeViewerArtifactId = null,
  failedExportIds,
  onOpenArtifactId,
  onOpenMediaArtifact,
  onFocusTvCanvasNodes,
  onContinueTvWorkflow,
  onAdjustTvQuote,
  onOpenChangedFile,
  onPreviewAttachment,
  onOpenFilePath,
  onOpenWebUrl,
  onCopyText,
  onNotify,
  onRateTurn,
  onOpenAccountSettings,
  onTriggerActionCard,
  onResumeAfterAccount,
  onOpenActionCardSettings,
  onOpenInDesignStudio,
  onOpenInMotionStudio,
  onOpenInAssets,
  onOpenInBrandKit,
  onApprove,
  onContinue,
  onExpandMarketingKit,
  onChooseModel,
  fallbackCloudModel,
  onRecoverTurn,
  onSubmitChoiceCard,
  onChoiceCardDraftChange,
  agentRecovery,
  onSignInAgent, onSwitchAgent, onRetryTurn, onResendTurn, renderTurnFooter,
}: {
  chat: SuperAgentChat;
  busy: boolean;
  sending: boolean;
  hideInlineStatus?: boolean;
  hideApprovals?: boolean;
  continueDisabled?: boolean;
  engineLabel?: string;
  activeViewerArtifactId?: string | null;
  failedExportIds?: ReadonlySet<string>;
  onOpenArtifactId: (artifactId: string) => void;
  onOpenMediaArtifact?: (artifact: SuperAgentArtifact, gallery?: readonly SuperAgentArtifact[]) => void;
  onFocusTvCanvasNodes?: (payload: TvStageQuoteFocusPayload) => void;
  onAdjustTvQuote?: (draft: string) => void;
  onContinueTvWorkflow?: (prompt: string, hiddenInstructions?: string) => void;
  onOpenChangedFile?: (file: SuperAgentFileOperation) => void;
  onPreviewAttachment: (attachment: SuperAgentResourceAttachment) => void;
  onOpenFilePath?: (filePath: string, label?: string) => void;
  onOpenWebUrl?: (url: string) => void;
  onCopyText: (text: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  onRateTurn?: (input: SuperAgentTurnFeedbackSubmit) => Promise<void> | void;
  onOpenAccountSettings?: () => void;
  onTriggerActionCard?: (card: SuperAgentActionCard) => void;
  onResumeAfterAccount?: AccountHandoffResume;
  onOpenActionCardSettings?: (card: SuperAgentActionCard, target: 'account' | 'api_key') => void;
  onOpenInDesignStudio?: (projectId: string) => void;
  onOpenInMotionStudio?: (projectId: string) => void;
  onOpenInAssets?: (assetId: string, versionId?: string) => void;
  onOpenInBrandKit?: (kitId?: string) => void;
  onApprove: (approvalId: string, accepted: boolean, alwaysAllow?: boolean) => void;
  onContinue?: () => void | boolean | Promise<unknown>;
  onExpandMarketingKit?: (heroArtifact: SuperAgentArtifact) => void;
  onChooseModel?: () => void;
  fallbackCloudModel?: FallbackCloudModel;
  onRecoverTurn?: (mode: TurnRecoveryMode, modelId?: string) => void;
  onSubmitChoiceCard?: (submission: SuperAgentChoiceCardSubmit) => Promise<boolean> | boolean;
  onChoiceCardDraftChange?: (draft: SuperAgentChoiceCardDraft | null) => void;
  /** Recovery details for a turn that failed because the local Agent is not signed in (errorCode AUTH_ERROR). */
  agentRecovery?: SuperAgentAuthRecovery;
  onSignInAgent?: () => void; onSwitchAgent?: (engineId: string) => void;
  onRetryTurn?: () => void | boolean | Promise<unknown>;
  onResendTurn?: (userMessage: SuperAgentMessage) => void | boolean | Promise<unknown>;
  renderTurnFooter?: (turnIndex: number, isLastTurn: boolean) => ReactNode;
}) {
  const { t, locale } = useI18n();
  const [localTurnFeedback, setLocalTurnFeedback] = useState<Record<string, SuperAgentTurnFeedback | null>>({});
  const [openFeedback, setOpenFeedback] = useState<OpenTurnFeedbackState | null>(null);
  const feedbackSeqRef = useRef<Record<string, number>>({});

  useEffect(() => {
    setLocalTurnFeedback({});
    setOpenFeedback(null);
    feedbackSeqRef.current = {};
  }, [chat.id]);

  const getTurnFeedback = (turnId: string): SuperAgentTurnFeedback | null =>
    Object.hasOwn(localTurnFeedback, turnId)
      ? localTurnFeedback[turnId]
      : (chat.turnFeedback?.[turnId] ?? null);

  const handleThumbClick = (
    turnId: string,
    targetRating: SuperAgentTurnFeedbackRating,
    scene: SuperAgentFeedbackScene,
    artifactKind?: string,
  ) => {
    const prevEntry = getTurnFeedback(turnId);
    const seq = (feedbackSeqRef.current[turnId] ?? 0) + 1;
    feedbackSeqRef.current[turnId] = seq;

    if (prevEntry?.rating === targetRating) {
      setLocalTurnFeedback(prev => ({ ...prev, [turnId]: null }));
      setOpenFeedback(prev => (prev?.turnId === turnId ? null : prev));
      void Promise.resolve(onRateTurn?.({
        turnId,
        rating: 'clear',
        scene,
        artifactKind,
        action: 'clear',
      })).catch(() => {
        if (feedbackSeqRef.current[turnId] === seq) {
          setLocalTurnFeedback(prev => ({ ...prev, [turnId]: prevEntry }));
        }
      });
      return;
    }

    const nextEntry: SuperAgentTurnFeedback = {
      rating: targetRating,
      scene,
      updatedAt: Date.now(),
    };
    setLocalTurnFeedback(prev => ({ ...prev, [turnId]: nextEntry }));
    setOpenFeedback({
      turnId,
      rating: targetRating,
      scene,
      artifactKind,
      reasons: [],
      note: '',
      submitting: false,
    });
    void Promise.resolve(onRateTurn?.({
      turnId,
      rating: targetRating,
      scene,
      artifactKind,
      action: 'rate',
    })).catch(() => {
      if (feedbackSeqRef.current[turnId] === seq) {
        setLocalTurnFeedback(prev => ({ ...prev, [turnId]: prevEntry }));
        setOpenFeedback(prev => (prev?.turnId === turnId ? null : prev));
      }
    });
  };

  const handleToggleFeedbackReason = (reasonId: SuperAgentFeedbackReason) => {
    setOpenFeedback(prev => {
      if (!prev) return prev;
      const exists = prev.reasons.includes(reasonId);
      return {
        ...prev,
        reasons: exists ? prev.reasons.filter(item => item !== reasonId) : [...prev.reasons, reasonId],
      };
    });
  };

  const handleSubmitTurnFeedbackReason = async () => {
    if (!openFeedback || openFeedback.submitting) return;
    const trimmedNote = openFeedback.note.trim();
    if (openFeedback.reasons.length === 0 && !trimmedNote) return;

    const draft = openFeedback;
    const prevEntry = getTurnFeedback(draft.turnId);
    const seq = (feedbackSeqRef.current[draft.turnId] ?? 0) + 1;
    feedbackSeqRef.current[draft.turnId] = seq;

    const nextEntry: SuperAgentTurnFeedback = {
      rating: draft.rating,
      ...(draft.reasons.length ? { reasons: draft.reasons } : {}),
      ...(trimmedNote ? { note: trimmedNote } : {}),
      scene: draft.scene,
      updatedAt: Date.now(),
    };
    setOpenFeedback(prev => (prev && prev.turnId === draft.turnId ? { ...prev, submitting: true } : prev));
    setLocalTurnFeedback(prev => ({ ...prev, [draft.turnId]: nextEntry }));
    try {
      await onRateTurn?.({
        turnId: draft.turnId,
        rating: draft.rating,
        reasons: draft.reasons,
        note: trimmedNote,
        scene: draft.scene,
        artifactKind: draft.artifactKind,
        action: 'update_reason',
      });
      if (feedbackSeqRef.current[draft.turnId] === seq) {
        setOpenFeedback(prev => (prev?.turnId === draft.turnId ? null : prev));
        onNotify?.(t('Thanks for your feedback'), 'info');
      }
    } catch {
      if (feedbackSeqRef.current[draft.turnId] === seq) {
        setLocalTurnFeedback(prev => ({ ...prev, [draft.turnId]: prevEntry }));
        setOpenFeedback(prev => (prev && prev.turnId === draft.turnId ? { ...prev, submitting: false } : prev));
      }
    }
  };
  const isChatActive = busy || sending;
  const cloud = useCloudDisklessMode();
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const motionExportMetaById = useMemo(() => computeMotionExportVersionMeta(chat.artifacts), [chat.artifacts]);
  const { turns, unconfirmed } = useMemo(() => {
    const { artifacts, unconfirmed } = splitUnconfirmedResults(chat);
    if (!unconfirmed.length) return { turns: groupMessagesIntoTurns(chat, isChatActive), unconfirmed };
    // A work-log shortcut would bypass the previous-version check.
    const hidden = new Set(unconfirmed.map(item => item.id));
    const messages = chat.messages.map(message => message.toolEvent?.artifactId && hidden.has(message.toolEvent.artifactId)
      ? { ...message, toolEvent: { ...message.toolEvent, artifactId: undefined } }
      : message);
    return { turns: groupMessagesIntoTurns({ ...chat, artifacts, messages }, isChatActive), unconfirmed };
  }, [chat, isChatActive]);
  const pendingAdaptation = useMemo(() => latestBackgroundAdaptation(turns), [turns]);
  const latestTuningCardId = useMemo(() => {
    for (let i = turns.length - 1; i >= 0; i--) {
      const cards = turns[i]!.tuningCards;
      if (cards.length > 0) return cards[cards.length - 1]!.id;
    }
    return null;
  }, [turns]);
  const explicitIds = useMemo(() => presentedAssetIds(chat), [chat]);
  const lastTurn = turns[turns.length - 1];
  const timelineRouteCtx = useV2RouteContext({ page: 'chat' });
  const resolvedChatStudio: ResolvedGateStudio =
    timelineRouteCtx.studio !== 'none'
      ? timelineRouteCtx.studio
      : resolveLiveMediaStudioId(chat);
  const billingAvailable = useGameBillingAvailable();
  const lastTurnActionCards = (lastTurn?.actionCards ?? []).filter(card => billingAvailable || !isBillingActionCard(card));
  const hasTopUpActionCard = lastTurnActionCards.some(card => card.kind === 'top_up');
  const blocked = chat.state === 'failed' && chat.pilotFailure?.canContinue === false;
  const pilotFailure = blocked && (billingAvailable || chat.pilotFailure?.guidance === 'choose_model') ? chat.pilotFailure : undefined;
  const recoveryMode = resolveTurnRecoveryMode(lastTurn);
  const switchToFallback = fallbackCloudModel && onRecoverTurn
    ? () => onRecoverTurn(recoveryMode, fallbackCloudModel.id)
    : undefined;
  const suppressMonetizationErrorCard = shouldSuppressPausedCardForMonetization(chat, lastTurnActionCards);
  const showAgentAuthError = Boolean(chat.error && chat.errorCode === 'AUTH_ERROR' && !isPilotModelAuthFailedMessage(chat.error));
  const showInterruptedCard = !busy && !sending && !chat.error && (
    chat.state === 'cancelled'
    || (chat.state === 'idle' && Boolean(lastTurn) && lastTurn.workItems.length > 0 && lastTurn.assistantItems.length === 0 && lastTurn.artifacts.length === 0)
  );
  const interruptedMeta = [
    lastTurn?.workItems.length ? t('{count} steps', { count: lastTurn.workItems.length }) : '',
    lastTurn?.durationMs !== undefined
      ? formatElapsedDuration(lastTurn.durationMs)
      : chat.lastTurnDurationMs !== undefined
        ? formatElapsedDuration(chat.lastTurnDurationMs)
        : '',
  ].filter(Boolean).join(' · ');

  const primaryTvCandidate = collectTvAssetProjectCandidates(chat.artifacts, chat.activeArtifactId)[0];
  const primaryTvProjectId = primaryTvCandidate?.projectId;
  const primaryTvWorkspaceId = primaryTvCandidate?.workspaceId;

  return (
    <PreviewLinkContext.Provider value={{
      chatId: chat.id,
      onNotify,
      ...(primaryTvProjectId ? { tvProjectId: primaryTvProjectId } : {}),
      ...(primaryTvWorkspaceId ? { tvWorkspaceId: primaryTvWorkspaceId } : {}),
      ...(onOpenMediaArtifact ? { onOpenMediaArtifact } : {}),
    }}>
    <div className="om-sa-message-list">
      {turns.map((turn, idx) => {
        const isLastTurn = idx === turns.length - 1;
        const isActiveTurn = isChatActive && isLastTurn;
        const combinedAssistantText = turn.assistantItems.map(m => m.text).filter(Boolean).join('\n\n');

        return (
          <div key={turn.id} className="om-sa-turn" data-active={isActiveTurn || undefined}>
            {turn.user && (() => {
              const visibleAttachments = resolveUserMessageAttachments(turn.user, chat, idx === 0);
              const sentTime = formatUserMessageTime(turn.user.createdAt, locale);
              return (
                <article className="om-sa-message" data-role="user">
                  <div className="om-sa-message-body">
                    {visibleAttachments.length > 0 && (
                      <div className="om-sa-msg-attachments">
                        {visibleAttachments.map(att => {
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
                          const chip = (
                            <Button
                              key={resourceKey(att)}
                              variant="plain"
                              type="button"
                              className="om-sa-attachment-chip"
                              data-kind={isBrowserAnnotation ? 'browser-annotation' : undefined}
                              onClick={() => onPreviewAttachment(att)}
                            >
                              <ResourceThumbImage
                                className="om-sa-attachment-thumb"
                                src={isBrowserAnnotation ? resourceImagePreviewUrl(att) : null}
                                fallback={<RemixIcon name={resourceIcon(att)} size={13} />}
                              />
                              <span>{chipTitle}</span>
                            </Button>
                          );
                          return isBrowserAnnotation && tooltipLabel ? (
                            <Tooltip key={resourceKey(att)} label={tooltipLabel}>{chip}</Tooltip>
                          ) : chip;
                        })}
                      </div>
                    )}
                    <UserMessageBubble
                      text={turn.user.text}
                      segments={turn.user.segments}
                      attachments={turn.user.attachments}
                      onPreviewAttachment={onPreviewAttachment}
                    />
                    {sentTime && (
                      <time
                        className="om-sa-user-time"
                        dateTime={new Date(turn.user.createdAt).toISOString()}
                        title={sentTime.full}
                      >
                        {sentTime.short}
                      </time>
                    )}
                  </div>
                </article>
              );
            })()}

            <WorkLogSection
              isLastTurn={isLastTurn}
              turn={turn}
              chat={chat}
              isActiveTurn={isActiveTurn}
              isConsumerCreativeTurn={Boolean(
                (chat.intent && chat.intent !== 'coding')
                || (!chat.intent && chat.engine === 'pilot'),
              )}
              sending={sending}
              hideInlineStatus={hideInlineStatus}
              hasPendingApproval={chat.approvals.length > 0}
              engineLabel={engineLabel}
              activity={isActiveTurn ? chat.turnActivity : undefined}
              onOpenArtifactId={onOpenArtifactId}
              onNotify={onNotify}
              onOpenInAssets={onOpenInAssets}
              onCopyText={onCopyText}
              onOpenWebUrl={onOpenWebUrl}
              onOpenFilePath={onOpenFilePath}
            />

            {[
              ...[...new Set(turn.workItems.flatMap(item =>
                item.toolEvent?.status === 'blocked' && item.toolEvent.summary ? [item.toolEvent.summary] : [],
              ))].map(summary => ({ id: summary, summary })),
              ...turn.workItems.flatMap(item => item.toolEvent?.tool === 'paid_media_approval' && item.toolEvent.summary
                ? [{ id: item.id, summary: item.toolEvent.summary }] : []),
            ].map(({ id, summary }) => (
              <article key={id} className="om-sa-message" data-role="assistant" role="status">
                <div className="om-sa-message-body">
                  <div className="om-sa-assistant-content"><p>{t(summary)}</p></div>
                </div>
              </article>
            ))}

            {(() => {
              const storeImages = taptapStoreImages(turn.workItems, turn.artifacts);
              const otherArtifacts = storeImages
                ? turn.artifacts.filter(artifact => artifact.kind !== 'asset-image')
                : turn.artifacts;
              const presentations = otherArtifacts.filter(artifact => explicitIds.has(artifact.id));
              const liveDesignArtifacts = isActiveTurn
                ? otherArtifacts.filter(artifact =>
                    artifact.kind === 'design-project'
                    && Boolean(artifact.projectId)
                    && !explicitIds.has(artifact.id),
                  )
                : [];
              const deliverableArtifacts = isActiveTurn
                ? liveDesignArtifacts
                : [...otherArtifacts.filter(artifact =>
                    (artifact.kind !== 'workspace-file' || Boolean(artifact.downloadUrl)) && !explicitIds.has(artifact.id),
                  ), ...(storeImages ?? [])];
              const isConsumerCreativeTurn = Boolean(
                (chat.intent && chat.intent !== 'coding')
                || (!chat.intent && chat.engine === 'pilot'),
              );
              const { primaryArtifacts, hasPrimaryProject, heroDeliverables, supportingAssets } = partitionTurnDeliverables(
                deliverableArtifacts,
                failedExportIds,
                cloud,
              );
              const heroPreviewGallery = heroDeliverables.filter(isLightboxMediaArtifact);
              const useHeroSingleLayout =
                heroDeliverables.length === 1
                && (
                  hasPrimaryProject
                  || heroDeliverables[0].kind === 'asset-image'
                  || heroDeliverables[0].kind === 'asset-video'
                );

              const filesChangedSection = !isActiveTurn && turn.changedFiles.length > 0 ? (
                <FilesChangedCard
                  files={turn.changedFiles}
                  projectDir={chat.projectDir}
                  defaultExpanded={!isConsumerCreativeTurn}
                  subtle={isConsumerCreativeTurn}
                  onCopyText={onCopyText}
                  onOpenFile={onOpenChangedFile}
                />
              ) : null;

              const isQuickHeroMarketingTurn = canExpandQuickHeroTurn({
                isActiveTurn, isLastTurn, hasExpandHandler: Boolean(onExpandMarketingKit),
                heroDeliverableCount: heroDeliverables.length, userMessage: turn.user, t,
              });

              const deliverablesSection = deliverableArtifacts.length > 0 ? (
                <DeliverablesTurnGroup
                  deliverableArtifacts={deliverableArtifacts}
                  heroDeliverables={heroDeliverables}
                  supportingAssets={supportingAssets}
                  motionExportMetaById={motionExportMetaById}
                  heroPreviewGallery={heroPreviewGallery}
                  useHeroSingleLayout={useHeroSingleLayout}
                  generating={isActiveTurn}
                  preserveIndividualCards={Boolean((storeImages && storeImages.length > 0) || chat.intent === 'game')}
                  chatId={chat.id} chatTitle={chat.title}
                  activeViewerArtifactId={activeViewerArtifactId}
                  onOpenArtifactId={onOpenArtifactId}
                  onCopyText={onCopyText}
                  onNotify={onNotify}
                  onOpenAccountSettings={onOpenAccountSettings}
                  onOpenInDesignStudio={onOpenInDesignStudio}
                  onOpenInMotionStudio={onOpenInMotionStudio}
                  onOpenInAssets={onOpenInAssets}
                  onOpenInBrandKit={onOpenInBrandKit}
                  onExpandToFullKit={isQuickHeroMarketingTurn ? onExpandMarketingKit : undefined}
                  expandDisabled={busy || sending || Boolean(chat.approvals?.length)}
                />
              ) : null;

              return (
                <>
                  {turn.assistantItems.map(msg => {
                    const translatedNotice = msg.text === 'Delivery failed: no playable or previewable project card was created this turn. Ask the Agent to create a new project and deliver again.'
                      ? t(msg.text)
                      : msg.text;
                    const withoutChoiceFence = stripWorkflowSummaryForDisplay(stripStreamingChoiceCardFence(translatedNotice), msg.status === 'streaming');
                    const withoutDuplicateLinks = stripRedundantDeliverableInlineLinks(withoutChoiceFence, [...deliverableArtifacts, ...presentations]);
                    const cleanedContent = normalizeInternalJargon(stripRedundantMotionEditorLinks(withoutDuplicateLinks, primaryArtifacts), t);
                    if (!cleanedContent.trim() && !msg.choiceCard) return null;
                    return (
                      <article key={msg.id} className="om-sa-message" data-role="assistant">
                        <div className="om-sa-message-body">
                          {cleanedContent.trim() && (
                            <div className="om-sa-assistant-content">
                              <SimpleMarkdown
                                content={cleanedContent}
                                collapsibleCodeBlocks
                                onCopyCode={onCopyText}
                                onOpenWebUrl={onOpenWebUrl}
                                onOpenFilePath={onOpenFilePath}
                              />
                            </div>
                          )}
                          {msg.choiceCard && (
                            <ChoiceCard
                              card={msg.choiceCard}
                              isLatestTurn={isLastTurn}
                              disabled={busy || sending || Boolean(chat.approvals?.length)}
                              onSubmit={onSubmitChoiceCard}
                              onDraftChange={onChoiceCardDraftChange}
                            />
                          )}
                        </div>
                      </article>
                    );
                  })}

                  {opentvCloudEnabled && turn.tvAdaptations.map((card, index) => {
                    const current = card === pendingAdaptation || (isLastTurn && index === turn.tvAdaptations.length - 1);
                    const hasChoice = turn.hasStreamingChoiceCard || turn.assistantItems.some(item => item.choiceCard);
                    return (
                      <TvAdaptationCard
                        key={card.analysisId + '/' + card.runId + '/' + card.phase}
                        card={card} sourceSelection={turn.user?.hiddenInstructions}
                        poll={current && (card.background === true || (!busy && !sending))}
                        disabled={busy || sending || continueDisabled || Boolean(chat.approvals?.length)}
                        onContinue={current && !hasChoice ? onContinueTvWorkflow : undefined}
                      />
                    );
                  })}

                  {isActiveTurn && turn.hasStreamingChoiceCard && !turn.assistantItems.some(m => Boolean(m.choiceCard)) && (
                    <div
                      className="om-sa-choice-streaming"
                      data-choice-card-streaming="true"
                      role="status"
                      aria-live="polite"
                    >
                      <RiSparklingLine size={14} className="om-sa-choice-streaming-icon" aria-hidden="true" />
                      <span>{t('Preparing direction choices…')}</span>
                    </div>
                  )}

                  {isLastTurn && lastTurnActionCards.length > 0 && (!isActiveTurn || turn.assistantItems.length > 0) && (
                    <div className="om-sa-action-cards">
                      {lastTurnActionCards.map(card => (
                        <TurnActionCard
                          key={card.id}
                          card={card}
                          handoffKey={`${chat.id}:${turn.id}:${card.id}`}
                          studioId={resolvedChatStudio}
                          onTrigger={onTriggerActionCard}
                          onResume={onResumeAfterAccount}
                          onOpenSettings={onOpenActionCardSettings}
                        />
                      ))}
                    </div>
                  )}

                  {opentvCloudEnabled && turn.tvQuoteCards.length > 0 && (
                    <div className="om-sa-tv-quote-cards">
                      {turn.tvQuoteCards.map((card, index) => (
                        <TvStageQuoteCard
                          key={card.id}
                          card={card}
                          isLatest={isLastTurn && index === turn.tvQuoteCards.length - 1}
                          continueDisabled={continueDisabled || busy || sending}
                          onAdjustTvQuote={onAdjustTvQuote}
                          onOpenArtifactId={onOpenArtifactId}
                          onFocusTvCanvasNodes={onFocusTvCanvasNodes}
                          onContinueTvWorkflow={onContinueTvWorkflow}
                          onNotify={onNotify}
                        />
                      ))}
                    </div>
                  )}

                  {turn.tuningCards.length > 0 && (
                    <div className="om-sa-tuning-cards">
                      {turn.tuningCards.map(card => (
                        <InlineTuningCard
                          key={card.id}
                          card={card}
                          isLatest={card.id === latestTuningCardId}
                          onOpenArtifactId={onOpenArtifactId}
                          onNotify={onNotify}
                        />
                      ))}
                    </div>
                  )}

                  {isLastTurn && unconfirmed.map(artifact => (
                    <UnconfirmedResultCard key={artifact.id} artifact={artifact} />
                  ))}

                  {presentations.length > 0 && (
                    <div className="om-sa-presented-assets">
                      {presentations.map(artifact => {
                        const name = artifact.filePath?.split(/[\\/]/).pop() || artifact.title;
                        const label = [name, artifact.animation].filter(Boolean).join(' · ');
                        return (
                          <PreviewLink
                            key={artifact.id}
                            artifact={artifact}
                            label={`${t('Open in Viewer')}: ${label}`}
                            current={activeViewerArtifactId === artifact.id}
                            onOpen={() => onOpenArtifactId(artifact.id)}
                          >
                            {label}
                          </PreviewLink>
                        );
                      })}
                    </div>
                  )}

                  {isConsumerCreativeTurn ? (
                    <>
                      {deliverablesSection}
                      {filesChangedSection}
                    </>
                  ) : (
                    <>
                      {filesChangedSection}
                      {deliverablesSection}
                    </>
                  )}

                  {!isActiveTurn && turn.assistantItems.length > 0 && (() => {
                    const tokenDetail = isLastTurn && chat.lastTurnUsage?.totalTokens
                      ? `${chat.lastTurnUsage.totalTokens.toLocaleString()} ${t('tokens')}`
                      : '';
                    const showInlineTokens = Boolean(tokenDetail && (!chat.intent || chat.intent === 'coding'));
                    const currentFeedback = getTurnFeedback(turn.id);
                    const activeRating = currentFeedback?.rating ?? null;
                    const likeLabel = t(activeRating === 'positive' ? 'Remove like' : 'Helpful');
                    const dislikeLabel = t(activeRating === 'negative' ? 'Remove dislike' : 'Not helpful');
                    const feedbackScene: SuperAgentFeedbackScene =
                      chat.intent === 'game'
                      || turn.artifacts.some(artifact => artifact.kind === 'game-project')
                      || chat.artifacts.some(artifact => artifact.kind === 'game-project')
                        ? 'game'
                        : 'general';
                    const primaryArtifactKind = deliverableArtifacts[0]?.kind ?? turn.artifacts[0]?.kind;
                    const isTrayOpen = openFeedback?.turnId === turn.id;
                    const trayTags = isTrayOpen ? TURN_FEEDBACK_TAGS[openFeedback.scene][openFeedback.rating] : [];
                    const canSubmitReason = Boolean(
                      isTrayOpen && !openFeedback.submitting && (openFeedback.reasons.length > 0 || openFeedback.note.trim().length > 0),
                    );
                    return (
                      <>
                        <div className="om-sa-turn-footer">
                          <span
                            className="om-sa-turn-meta"
                            title={!showInlineTokens && tokenDetail ? tokenDetail : undefined}
                          >
                            {[
                              engineLabel || chat.engine,
                              !isConsumerCreativeTurn && turn.workItems.length > 0 ? t('{count} steps', { count: turn.workItems.length }) : '',
                              turn.durationMs !== undefined ? formatElapsedDuration(turn.durationMs) : '',
                              showInlineTokens ? tokenDetail : '',
                            ].filter(Boolean).join(' · ')}
                          </span>
                          <div className="om-sa-turn-actions" role="group" aria-label={t('Response actions')}>
                            {combinedAssistantText && (
                              <Tooltip label={t('Copy response')}>
                                <Button
                                  variant="plain"
                                  className="om-sa-turn-action-btn"
                                  aria-label={t('Copy response')}
                                  onClick={() => onCopyText(combinedAssistantText)}
                                >
                                  <RiFileCopyLine size={13} />
                                </Button>
                              </Tooltip>
                            )}
                            <Tooltip label={likeLabel}>
                              <Button
                                variant="plain"
                                className="om-sa-turn-action-btn om-sa-turn-rate-btn"
                                data-rating="positive"
                                data-active={activeRating === 'positive' ? 'positive' : undefined}
                                aria-label={likeLabel}
                                aria-pressed={activeRating === 'positive'}
                                onClick={() => handleThumbClick(turn.id, 'positive', feedbackScene, primaryArtifactKind)}
                              >
                                {activeRating === 'positive' ? <RiThumbUpFill size={13} /> : <RiThumbUpLine size={13} />}
                              </Button>
                            </Tooltip>
                            <Tooltip label={dislikeLabel}>
                              <Button
                                variant="plain"
                                className="om-sa-turn-action-btn om-sa-turn-rate-btn"
                                data-rating="negative"
                                data-active={activeRating === 'negative' ? 'negative' : undefined}
                                aria-label={dislikeLabel}
                                aria-pressed={activeRating === 'negative'}
                                onClick={() => handleThumbClick(turn.id, 'negative', feedbackScene, primaryArtifactKind)}
                              >
                                {activeRating === 'negative' ? <RiThumbDownFill size={13} /> : <RiThumbDownLine size={13} />}
                              </Button>
                            </Tooltip>
                            <TurnResendButton userMessage={turn.user} disabled={busy || sending || Boolean(continueDisabled)} onResendTurn={onResendTurn} />
                          </div>
                        </div>

                        {isTrayOpen && openFeedback && (
                          <div
                            className="om-sa-turn-feedback-card"
                            data-rating={openFeedback.rating}
                            role="region"
                            aria-label={t(openFeedback.rating === 'positive' ? 'What worked well?' : 'What could be better?')}
                            onKeyDown={event => {
                              if (event.key === 'Escape') {
                                event.stopPropagation();
                                setOpenFeedback(null);
                              }
                            }}
                          >
                            <div className="om-sa-turn-feedback-head">
                              <span className="om-sa-turn-feedback-title">
                                {t(openFeedback.rating === 'positive' ? 'What worked well?' : 'What could be better?')}
                              </span>
                              <Tooltip label={t('Close')}>
                                <Button
                                  variant="plain"
                                  className="om-sa-turn-feedback-close"
                                  aria-label={t('Close')}
                                  onClick={() => setOpenFeedback(null)}
                                >
                                  <RiCloseLine size={14} />
                                </Button>
                              </Tooltip>
                            </div>
                            <div className="om-sa-feedback-tags" role="group" aria-label={t('Quick feedback tags')}>
                              {trayTags.map(tag => {
                                const selected = openFeedback.reasons.includes(tag.id);
                                return (
                                  <Button
                                    key={tag.id}
                                    variant="plain"
                                    type="button"
                                    className="om-sa-feedback-tag"
                                    data-tone={openFeedback.rating}
                                    data-selected={selected || undefined}
                                    aria-pressed={selected}
                                    onClick={() => handleToggleFeedbackReason(tag.id)}
                                  >
                                    {t(tag.label)}
                                  </Button>
                                );
                              })}
                            </div>
                            <div className="om-sa-feedback-input-row">
                              <Input
                                type="text"
                                className="h-auto min-w-0 flex-1 overflow-visible rounded-none border-0 bg-transparent ring-0 focus-within:ring-0"
                                inputClassName="om-sa-feedback-note-input px-0"
                                value={openFeedback.note}
                                maxLength={500}
                                aria-label={t('Add a reason (optional)…')}
                                placeholder={t('Add a reason (optional)…')}
                                onChange={event => {
                                  const nextVal = event.target.value;
                                  setOpenFeedback(prev => (prev && prev.turnId === turn.id ? { ...prev, note: nextVal } : prev));
                                }}
                                onKeyDown={event => {
                                  if (event.key === 'Enter' && !event.nativeEvent.isComposing && canSubmitReason) {
                                    event.preventDefault();
                                    void handleSubmitTurnFeedbackReason();
                                  }
                                }}
                              />
                              <Button
                                variant="plain"
                                type="button"
                                className="om-sa-feedback-submit-btn"
                                disabled={!canSubmitReason}
                                onClick={() => void handleSubmitTurnFeedbackReason()}
                              >
                                {openFeedback.submitting ? t('Saving…') : t('Submit')}
                              </Button>
                            </div>
                          </div>
                        )}
                      </>
                    );
                  })()}
                </>
              );
            })()}
            {renderTurnFooter?.(idx, isLastTurn)}
          </div>
        );
      })}

      {(busy || sending) && !chat.approvals.length && (
        hideInlineStatus
          ? <LivePlanCard plan={chat.turnActivity?.plan} />
          : turns.length === 0
            ? (
              <LiveTurnStatusBar
                chat={chat}
                sending={sending}
                engineLabel={engineLabel}
              />
            )
            : null
      )}

      {chat.error && showAgentAuthError && (
        <AgentAuthErrorCard
          recovery={agentRecovery ?? { agentLabel: engineLabel || chat.engine, alternatives: [] }}
          rawError={chat.error}
          disabled={continueDisabled || busy || sending}
          switchDisabled={busy || sending}
          onSignIn={onSignInAgent}
          onSwitch={onSwitchAgent}
          onRetry={onRetryTurn}
          onCopyText={onCopyText}
        />
      )}

      {chat.error && chat.errorCode === 'TIMEOUT' && chat.turnLimitReached && (
        <TurnTimeoutCard
          chat={chat}
          rawError={chat.error}
          disabled={continueDisabled || busy || sending}
          onContinue={onContinue}
        />
      )}

      {pilotFailure && pilotFailure.guidance === 'top_up' && !hasTopUpActionCard && (
        <GateActionCard
          modelQuota
          key={`pilot-quota:${chat.id}:${chat.updatedAt}`}
          card={{
            id: 'pilot-quota',
            kind: 'top_up',
            entry: 'agent_media_balance_low',
          }}
          handoffKey={`pilot-quota:${chat.id}:${chat.updatedAt}`}
          studioId={resolvedChatStudio}
          onTrigger={onTriggerActionCard}
          onResume={onResumeAfterAccount}
          onOpenSettings={onOpenActionCardSettings}
        />
      )}

      {pilotFailure && pilotFailure.guidance === 'upgrade' && (
        <GateActionCard
          key={`pilot-upgrade:${chat.id}:${chat.updatedAt}`}
          card={{
            id: 'pilot-upgrade-tier',
            kind: 'upgrade_tier',
            entry: 'agent_media_upgrade_free',
          }}
          handoffKey={`pilot-failure:${chat.id}:${chat.updatedAt}`}
          studioId={resolvedChatStudio}
          onTrigger={onTriggerActionCard}
          onResume={onResumeAfterAccount}
          onOpenSettings={onOpenActionCardSettings}
          onChooseModel={onChooseModel}
        />
      )}

      {pilotFailure && pilotFailure.guidance !== 'top_up' && pilotFailure.guidance !== 'upgrade' && (
        <PilotFailureCard
          key={`pilot-failure:${chat.id}:${chat.updatedAt}`}
          failure={pilotFailure}
          message={chat.error}
          studioId={resolvedChatStudio}
          onChooseModel={onChooseModel}
          onResume={onRetryTurn ?? onContinue}
          resumeDisabled={continueDisabled || busy || sending}
          fallbackModelLabel={fallbackCloudModel?.label}
          onSwitchToFallbackModel={switchToFallback}
          disabled={Boolean(continueDisabled || busy || sending)}
        />
      )}

      {(chat.error || (chat.state === 'failed' && chat.errorCode)) && !pilotFailure && !showAgentAuthError && !(chat.errorCode === 'TIMEOUT' && chat.turnLimitReached) && !suppressMonetizationErrorCard && (() => {
        const turnFailure = chat.error ?? '';
        const quotaOrRateLimited = isQuotaOrRateLimitedTurnError(turnFailure, chat.errorCode);
        if (billingAvailable && quotaOrRateLimited === 'quota') {
          if (hasTopUpActionCard) return null;
          return (
            <GateActionCard
              modelQuota
              key={`fallback-quota:${chat.id}:${chat.updatedAt}`}
              card={{
                id: 'fallback-quota',
                kind: 'top_up',
                entry: 'agent_media_balance_low',
              }}
              handoffKey={`fallback-quota:${chat.id}:${chat.updatedAt}`}
              studioId={resolvedChatStudio}
              onTrigger={onTriggerActionCard}
              onResume={onResumeAfterAccount}
              onOpenSettings={onOpenActionCardSettings}
            />
          );
        }
        const rateLimited = quotaOrRateLimited === 'rate_limited';
        if ((!turnFailure && !rateLimited) || (chat.state !== 'failed' && turnFailure === PILOT_SAVE_UNCONFIRMED_MESSAGE)) return null;
        const formattedErr = formatConsumerChatError(turnFailure, t);
        const retry = rateLimited || chat.errorCode === 'MODEL_ERROR' || /Click Retry\b/i.test(turnFailure);
        const action = retry && onRecoverTurn ? () => {
          trackRetryTaskClick(resolvedChatStudio);
          onRecoverTurn(recoveryMode);
        } : onContinue;
        return (
          <div className="om-sa-error-card" role="alert">
            <span className="om-sa-error-icon" aria-hidden="true">
              <RiErrorWarningLine size={18} />
            </span>
            <div className="om-sa-error-copy">
              <strong>{t('Conversation paused')}</strong>
              <p className="om-muted" title={formattedErr.detail}>
                {rateLimited ? t('The cloud model is receiving too many requests. Try again in a moment.') : formattedErr.summary}
              </p>
            </div>
            {!blocked && quotaOrRateLimited !== 'quota' && action && (
              <Button variant="plain" className="om-sa-continue-btn"
                data-primary={retry || undefined}
                disabled={continueDisabled || busy || sending}
                onClick={action}
              >
                {retry ? <RiRefreshLine size={14} /> : <RiPlayFill size={14} />}
                <span>{t(retry ? 'Retry' : 'Continue')}</span>
              </Button>
            )}
          </div>
        );
      })()}

      {showInterruptedCard && (
        <div className="om-sa-interrupted-card" role="status">
          <span className="om-sa-interrupted-icon" aria-hidden="true">
            <RiPauseLine size={18} />
          </span>
          <div className="om-sa-interrupted-copy">
            <strong>{t(chat.state === 'cancelled' ? 'Stopped before finishing' : 'No final response yet')}</strong>
            <p className="om-muted">
              {interruptedMeta ? `${interruptedMeta} · ` : ''}
              {t('Resume from where it stopped, or send a new instruction below.')}
            </p>
          </div>
          {onContinue && (
            <Button
              variant="plain"
              className="om-sa-continue-btn"
              data-primary
              disabled={continueDisabled}
              onClick={onContinue}
            >
              <RiPlayFill size={14} />
              <span>{t('Continue')}</span>
            </Button>
          )}
        </div>
      )}

      {!hideApprovals && chat.approvals.map(approval => (
        <ApprovalCard
          key={approval.id}
          approval={approval}
          sending={sending}
          onApprove={onApprove}
        />
      ))}
    </div>
    </PreviewLinkContext.Provider>
  );
}

function isBillingActionCard(card: SuperAgentActionCard) {
  return ['upgrade_free', 'upgrade_go', 'upgrade_tier', 'top_up', 'concurrency_limit', 'billing_attention'].includes(card.kind);
}

function isMonetizationActionCard(card: SuperAgentActionCard): boolean {
  return card.kind === 'sign_in' || card.kind === 'web_publish_sign_in' || isBillingActionCard(card);
}

function formatPlanDisplayName(plan?: string): string {
  const clean = plan?.trim();
  if (!clean) return 'Plus';
  const lower = clean.toLowerCase();
  if (lower === 'plus' || lower === 'go_plus' || lower === 'go-plus') return 'Plus';
  if (lower === 'pro' || lower === 'go_pro' || lower === 'go-pro') return 'Pro';
  if (lower === 'max' || lower === 'go_max' || lower === 'go-max') return 'Max';
  if (lower === 'ultra' || lower === 'go_ultra' || lower === 'go-ultra') return 'Ultra';
  if (lower === 'go') return 'Go';
  if (lower === 'free') return 'Free';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function shouldSuppressPausedCardForMonetization(chat: SuperAgentChat, cards: SuperAgentActionCard[]): boolean {
  if (!chat.error || !cards.some(isMonetizationActionCard)) return false;
  if (chat.errorCode === 'TIMEOUT' || chat.errorCode === 'SPAWN_FAILED' || chat.errorCode === 'PROCESS_EXITED') {
    return false;
  }
  if (chat.errorCode === 'RATE_LIMITED' && cards.some(c => c.kind === 'concurrency_limit')) {
    return true;
  }
  return matchesSuperAgentMonetizationError(chat.error, cards);
}

function actionCardMeta(card: SuperAgentActionCard): {
  icon: string;
  title: string;
  description: string;
  descriptionParams?: Record<string, string | number>;
  cta: string;
  tag?: string;
} {
  switch (card.kind) {
    case 'concurrency_limit':
      return {
        icon: 'stack-line',
        title: 'Concurrency limit reached',
        description: card.activeCount != null && card.limitCount != null
          ? 'You have {active} of {limit} concurrent tasks running. Wait for a task to finish or upgrade for higher concurrency.'
          : 'Your current plan reached its concurrent task limit. Wait a moment or upgrade for more parallel builds.',
        ...(card.activeCount != null && card.limitCount != null
          ? { descriptionParams: { active: card.activeCount, limit: card.limitCount } }
          : {}),
        cta: 'Upgrade plan',
        tag: 'Parallel Builds',
      };
    case 'upgrade_tier':
      return {
        icon: 'flashlight-line',
        title: 'Upgrade plan for this model',
        description: "Your current plan does not include this model or capability. Upgrade to a higher tier and I'll continue automatically.",
        cta: 'Upgrade plan',
        tag: card.currentPlan?.toLowerCase() === 'pro' ? 'Pro → Max' : 'Plus → Pro',
      };
    case 'billing_attention':
      return {
        icon: 'error-warning-line',
        title: 'Billing needs attention',
        description: "Your OpenDesign subscription payment couldn't be processed. Update your payment method and I'll continue automatically.",
        cta: 'Update payment',
        tag: 'Payment due',
      };
    case 'top_up':
      return {
        icon: 'error-warning-line',
        title: 'Top up OpenDesign balance',
        description: 'Your OpenDesign balance is too low to continue.',
        cta: 'Top up credits',
        tag: 'Credits required',
      };
    case 'configure_key':
    default:
      return {
        icon: 'settings-3-line',
        title: 'Configure media provider',
        description: 'Open Model providers to sign in or update your API key, then reply here to continue.',
        cta: 'Open settings',
      };
  }
}

function actionCardHookId(kind: SuperAgentActionCard['kind']) {
  switch (kind) {
    case 'sign_in': return 'studio_generate' as const;
    case 'upgrade_free':
    case 'upgrade_go': return 'studio_free_gate' as const;
    case 'upgrade_tier': return 'failure_card_tier_upgrade' as const;
    case 'top_up': return 'failure_card_topup' as const;
    case 'concurrency_limit': return 'failure_card_concurrency' as const;
    case 'billing_attention': return 'failure_card_billing_attention' as const;
    case 'web_publish_sign_in': return 'game_publish_signin' as const;
    default: return null;
  }
}

function TurnActionCard({
  card,
  handoffKey,
  studioId,
  onTrigger,
  onResume,
  onOpenSettings,
}: {
  card: SuperAgentActionCard;
  handoffKey?: string;
  studioId?: ResolvedGateStudio;
  onTrigger?: (card: SuperAgentActionCard) => void;
  onResume?: AccountHandoffResume;
  onOpenSettings?: (card: SuperAgentActionCard, target: 'account' | 'api_key') => void;
}) {
  if (card.kind === 'sign_in' || card.kind === 'upgrade_free' || card.kind === 'upgrade_go' || card.kind === 'web_publish_sign_in') {
    return <AccountHandoffCard card={card} handoffKey={handoffKey} studioId={studioId} onResume={onResume} onOpenSettings={onOpenSettings} />;
  }
  return <GateActionCard card={card} handoffKey={handoffKey} studioId={studioId} onTrigger={onTrigger} onResume={onResume} onOpenSettings={onOpenSettings} />;
}

export type SuperAgentAuthRecovery = {
  agentLabel: string;
  /** Terminal command that signs the Agent in, e.g. `codex login`. */
  loginCommand?: string;
  /** Agent-specific sign-in hint when it has no login command (e.g. "Run /login in the Agent"). */
  loginHint?: string;
  /** Other Agents on this machine that are installed and not signed out. */
  alternatives: { id: string; label: string }[];
};

function AgentAuthErrorCard({
  recovery,
  rawError,
  disabled,
  switchDisabled,
  onSignIn,
  onSwitch,
  onRetry,
  onCopyText,
}: {
  recovery: SuperAgentAuthRecovery;
  rawError: string;
  disabled?: boolean;
  switchDisabled?: boolean;
  onSignIn?: () => void;
  onSwitch?: (engineId: string) => void;
  onRetry?: () => void;
  onCopyText: (text: string) => void;
}) {
  const { t } = useI18n();
  const agent = recovery.agentLabel;
  const alternatives = recovery.alternatives.slice(0, 3);
  return (
    <div className="om-sa-error-card om-sa-recovery-card" role="alert" data-recovery="auth">
      <span className="om-sa-error-icon" aria-hidden="true">
        <RiLockLine size={18} />
      </span>
      <div className="om-sa-error-copy">
        <strong>{t('{agent} is not signed in', { agent })}</strong>
        <p className="om-muted" title={rawError}>
          {t('This turn stopped because {agent} on this computer is not signed in or its sign-in expired. Sign in and retry, or switch to another Agent that is ready.', { agent })}
        </p>
        {recovery.loginCommand ? (
          <div className="om-sa-recovery-command">
            <span className="om-muted">{t('Run in a terminal:')}</span>
            <code>{recovery.loginCommand}</code>
            <Tooltip label={t('Copy command')}>
              <Button
                variant="plain"
                className="om-sa-recovery-copy"
                aria-label={t('Copy command')}
                onClick={() => onCopyText(recovery.loginCommand!)}
              >
                <RiFileCopyLine size={14} />
              </Button>
            </Tooltip>
          </div>
        ) : recovery.loginHint ? (
          <p className="om-muted">{t(recovery.loginHint)}</p>
        ) : null}
        <div className="om-sa-recovery-actions">
          {onSignIn && (
            <Button variant="plain" className="om-sa-continue-btn" data-primary onClick={onSignIn}>
              <RiTerminalBoxLine size={14} />
              <span>{t('Sign in to {agent}', { agent })}</span>
            </Button>
          )}
          {onRetry && (
            <Button variant="plain" className="om-sa-continue-btn" disabled={disabled} onClick={onRetry}>
              <RiRefreshLine size={14} />
              <span>{t('Retry')}</span>
            </Button>
          )}
          {onSwitch && alternatives.map(item => (
            <Button
              key={item.id}
              variant="plain"
              className="om-sa-continue-btn"
              data-switch-engine={item.id}
              disabled={switchDisabled}
              onClick={() => onSwitch(item.id)}
            >
              <RiRepeatLine size={14} />
              <span>{t('Use {agent} instead', { agent: item.label })}</span>
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}

function TurnTimeoutCard({
  chat,
  rawError,
  disabled,
  onContinue,
}: {
  chat: SuperAgentChat;
  rawError: string;
  disabled?: boolean;
  onContinue?: () => void;
}) {
  const { t } = useI18n();
  const minutes = Math.round((chat.turnLimitMs ?? SUPER_AGENT_TURN_TIMEOUT_MS) / 60_000);
  const lastUserId = [...chat.messages].reverse().find(message => message.role === 'user')?.id;
  const changedCount = lastUserId ? chat.turnChangedFiles?.[lastUserId]?.length ?? 0 : 0;
  return (
    <div className="om-sa-error-card om-sa-recovery-card" role="alert" data-recovery="timeout">
      <span className="om-sa-error-icon" aria-hidden="true">
        <RiTimeLine size={18} />
      </span>
      <div className="om-sa-error-copy">
        <strong>{t('This turn reached the {minutes}-minute limit', { minutes })}</strong>
        <p className="om-muted" title={rawError}>
          {changedCount > 0
            ? t('Work so far is saved ({count} files changed). Continue picks up in the same session instead of starting over.', { count: changedCount })
            : t('Work so far is saved. Continue picks up in the same session instead of starting over.')}
        </p>
      </div>
      {onContinue && (
        <Button
          variant="plain"
          className="om-sa-continue-btn"
          data-primary
          disabled={disabled}
          onClick={onContinue}
        >
          <RiPlayFill size={14} />
          <span>{t('Continue')}</span>
        </Button>
      )}
    </div>
  );
}

// Keys of monetization gate cards that already recovered and triggered auto-resume (survives remounts).
const recoveredGateKeys = new Set<string>();
/** Test-only: clear recovered gate action card state. */
export function resetGateActionRecovered() { recoveredGateKeys.clear(); }

export function GateActionCard({
  card,
  modelQuota,
  handoffKey,
  studioId,
  onTrigger,
  onResume,
  onOpenSettings,
  onChooseModel,
}: {
  card: SuperAgentActionCard;
  modelQuota?: boolean;
  handoffKey?: string;
  studioId?: ResolvedGateStudio;
  onTrigger?: (card: SuperAgentActionCard) => void;
  onResume?: AccountHandoffResume;
  onOpenSettings?: (card: SuperAgentActionCard, target: 'account' | 'api_key') => void;
  onChooseModel?: () => void;
}) {
  const { t } = useI18n();
  const routeCtx = useV2RouteContext({ page: 'chat' });
  const resolvedStudio: ResolvedGateStudio =
    studioId ?? (routeCtx.studio !== 'none' ? routeCtx.studio : 'super_agent');
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const descriptionId = useId();
  const meta = actionCardMeta(card);
  const hookId = actionCardHookId(card.kind);
  const campaign = useBlackFridayActive();
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const reportedRef = useRef(false);
  // Touchpoint 12: Agent upgrade cards. A tier-upgrade card recommends the next tier above the card's current plan.
  const cardTargetTier = card.kind === 'upgrade_tier'
    ? (isMaxPlanTier(card.currentPlan) || isUltraPlanTier(card.currentPlan) ? 'ultra' as const : isProPlanTier(card.currentPlan) ? 'max' as const : 'pro' as const)
    : undefined;
  const signInCard = card.kind === 'sign_in' || card.kind === 'web_publish_sign_in';
  const yearEnd = signInCard
    ? (campaign ? { campaign_id: YEAR_END_CAMPAIGN } as const : {})
    : yearEndFields('ye_12', {
      account: card.currentPlan ? { state: 'signed-in', plan: card.currentPlan } : undefined,
      campaign,
      ...(cardTargetTier ? { targetTier: cardTargetTier } : {}),
    });
  const hidden = !useGameBillingAvailable() && isBillingActionCard(card);
  const gateKey = handoffKey ?? card.id;
  const [recovered, setRecovered] = useState(() => recoveredGateKeys.has(gateKey));

  useEffect(() => {
    setRecovered(recoveredGateKeys.has(gateKey));
  }, [gateKey]);

  useEffect(() => {
    if (hidden || !hookId || reportedRef.current || recovered || routeCtx.suppressed) return;
    reportedRef.current = true;
    reportEntitlementGateView('creative_studio', hookId, {
      studio_id: resolvedStudio,
      entry_id: entryId,
      ...yearEnd,
    });
    trackV2ElementViewed(
      {
        page: 'chat',
        area: 'entitlement_gate',
        element: 'gate',
        hook_id: normalizeHookId(hookId),
        entry_id: entryId,
      },
      { studio: resolvedStudio },
    );
  }, [hookId, entryId, campaign, recovered, resolvedStudio, hidden, routeCtx.suppressed]);

  const isTopUp = card.kind === 'top_up';
  const isConcurrency = card.kind === 'concurrency_limit';
  const isTierUpgrade = card.kind === 'upgrade_tier';
  const isBillingAttention = card.kind === 'billing_attention';
  const { account } = useAccountSummary({ eager: (isTopUp || isConcurrency || isTierUpgrade || isBillingAttention) && !recovered });
  if (hidden) return null;
  const billingNotice = resolveWorkspaceBillingNotice(account as CloudAccountSummary | null);
  const isTeamMemberBillingCard = billingNotice.isTeamNonOwner && (isTopUp || isBillingAttention);
  const normalizedPlan = account?.state === 'signed-in' ? account.plan?.trim().toLowerCase() : undefined;
  const isTopConcurrencyPlan = Boolean(
    normalizedPlan && (isUltraPlanTier(normalizedPlan) || ['team', 'enterprise'].includes(normalizedPlan)),
  );

  const handleRecovered = onResume
    ? async () => {
        await onResume(card, { key: gateKey });
        recoveredGateKeys.add(gateKey);
        setRecovered(true);
      }
    : undefined;

  if (recovered) {
    const recoveredTitle = t(
      isTopUp
        ? 'Balance topped up — continuing your request'
        : isBillingAttention
          ? 'Billing updated — continuing your request'
          : 'Plan upgraded — continuing your request',
    );
    return (
      <div className="om-sa-action-card" data-kind={card.kind} data-recovered="true" role="status" aria-label={recoveredTitle}>
        <div className="om-sa-action-card-head">
          <div className="om-sa-action-card-title">
            <span className="om-sa-action-card-icon" aria-hidden="true">
              <RiCheckboxCircleLine size={15} />
            </span>
            <strong>{recoveredTitle}</strong>
          </div>
        </div>
      </div>
    );
  }

  function handleTrigger() {
    if (hookId) {
      const isSignIn = card.kind === 'sign_in' || card.kind === 'web_publish_sign_in';
      reportEntitlementGateClick(
        'creative_studio',
        isSignIn ? 'start_sign_in' : 'open_pricing',
        hookId,
        { studio_id: resolvedStudio, entry_id: entryId, ...yearEnd },
      );
      trackV2ElementClicked(
        {
          page: 'chat',
          area: 'entitlement_gate',
          element: isSignIn ? 'sign_in' : isTopUp ? 'recharge' : isBillingAttention ? 'manage_subscription' : 'upgrade',
          hook_id: normalizeHookId(hookId),
          entry_id: entryId,
        },
        { studio: resolvedStudio },
      );
    }
    if (isTopUp) {
      const clickedId = entryId;
      openBalanceGate({
        reason: 'insufficient_balance',
        pageName: 'creative_studio',
        studioId: resolvedStudio,
        entryId: clickedId,
        hookId: hookId ?? 'failure_card_topup',
        ...(handleRecovered ? { onRecovered: handleRecovered } : {}),
      });
      setEntryId(newCampaignEntryId());
      return;
    }
    if (isConcurrency) {
      if (billingNotice.isTeamNonOwner) return;
      const clickedId = entryId;
      openConcurrencyGate({
        reason: 'concurrency_limit',
        pageName: 'creative_studio',
        studioId: resolvedStudio,
        entryId: clickedId,
        hookId: hookId ?? 'failure_card_concurrency',
        ...(card.activeCount != null ? { activeCount: card.activeCount } : {}),
        ...(card.limitCount != null ? { limitCount: card.limitCount } : {}),
        ...(handleRecovered ? { onRecovered: handleRecovered } : {}),
      });
      setEntryId(newCampaignEntryId());
      return;
    }
    if (isTierUpgrade) {
      if (billingNotice.isTeamNonOwner) return;
      const clickedId = entryId;
      const tierPlan = card.currentPlan ?? normalizedPlan;
      const targetTier = isUltraPlanTier(tierPlan)
        ? undefined
        : isMaxPlanTier(tierPlan)
          ? 'ultra' as const
          : isProPlanTier(tierPlan)
            ? 'max' as const
            : 'pro' as const;
      openBalanceGate({
        reason: 'plan_not_included',
        ...(targetTier ? { requiredPlan: targetTier, recommendedPlan: targetTier } : {}),
        pageName: 'creative_studio',
        studioId: resolvedStudio,
        entryId: clickedId,
        hookId: hookId ?? 'failure_card_tier_upgrade',
        ...(handleRecovered ? { onRecovered: handleRecovered } : {}),
      });
      setEntryId(newCampaignEntryId());
      return;
    }
    if (isBillingAttention) {
      const clickedId = entryId;
      openBalanceGate({
        reason: 'billing_past_due',
        pageName: 'creative_studio',
        studioId: resolvedStudio,
        entryId: clickedId,
        hookId: hookId ?? 'failure_card_billing_attention',
        ...(handleRecovered ? { onRecovered: handleRecovered } : {}),
      });
      setEntryId(newCampaignEntryId());
      return;
    }
    onTrigger?.(card);
  }

  function handleFocusRunningTasks() {
    if (hookId) {
      reportEntitlementGateClick(
        'creative_studio',
        'view_running_tasks',
        hookId,
        { studio_id: resolvedStudio, entry_id: entryId, ...yearEnd },
      );
      trackV2ElementClicked(
        {
          page: 'chat',
          area: 'entitlement_gate',
          element: 'cta_secondary',
          hook_id: normalizeHookId(hookId),
          entry_id: entryId,
        },
        { studio: resolvedStudio },
      );
    }
    focusRunningTask();
  }

  const accountIsUltra = account?.state === 'signed-in' && !account.billingUnavailable && isUltraPlanTier(account.plan);
  const showCampaignPromo = campaign
    && !accountIsUltra
    && !isUltraPlanTier(card.currentPlan)
    && !billingNotice.isTeamNonOwner
    && !(isConcurrency && isTopConcurrencyPlan);
  const ctaLabel = (isConcurrency || isTierUpgrade) && showCampaignPromo ? t('Upgrade · 60% OFF') : t(meta.cta);

  if (isTopUp) {
    const topUpTitle = t('Workspace credits depleted');
    const topUpDescription = t('This team workspace is out of credits. Contact the workspace owner to top up credits, then click Check balance to continue.');
    return isTeamMemberBillingCard ? (
      <div
        className="om-sa-action-card om-sa-action-card-structured"
        data-kind={card.kind}
        data-role-notice="team-member"
        role="group"
        aria-label={topUpTitle}
      >
        <div className="om-sa-action-card-head">
          <div className="om-sa-action-card-title">
            <span className="om-sa-action-card-icon" aria-hidden="true">
              <RemixIcon name={meta.icon} size={15} />
            </span>
            <strong>{topUpTitle}</strong>
          </div>
        </div>

        <div className="om-sa-action-card-body om-sa-action-card-copy">
          <p id={descriptionId}>{topUpDescription}</p>
          <div className="om-mg-status" data-tone="warn" role="status" data-testid="gate-action-contact-owner">
            <RiInformationLine size={14} />
            <span>
              {billingNotice.workspaceName
                ? t('Only the owner of "{workspace}" can top up credits or update billing.', { workspace: billingNotice.workspaceName })
                : t('Only the workspace owner can top up credits or update billing.')}
            </span>
          </div>
        </div>

        <div className="om-sa-action-card-foot">
          <div className="om-sa-action-card-actions">
            <Button
              variant="plain"
              type="button"
              className="om-sa-action-card-ghost om-sa-action-card-btn"
              data-testid="gate-action-check-balance"
              aria-describedby={descriptionId}
              onClick={handleTrigger}
            >
              <span>{t('Check balance')}</span>
            </Button>
          </div>
        </div>
      </div>
    ) : (
      <BalanceGateActionCard
        modelQuota={modelQuota}
        descriptionId={descriptionId}
        hookId={hookId ?? 'failure_card_topup'}
        entryId={entryId}
        resolvedStudio={resolvedStudio}
        account={account}
        onRotateEntryId={() => setEntryId(newCampaignEntryId())}
        onRecovered={handleRecovered}
      />
    );
  }

  if (isConcurrency) {
    return (
      <div
        className="om-sa-action-card om-sa-action-card-structured"
        data-kind={card.kind}
        data-paid={billingNotice.isTeamNonOwner ? undefined : 'true'}
        data-role-notice={billingNotice.isTeamNonOwner ? 'team-member' : undefined}
        role="group"
        aria-label={t(meta.title)}
      >
        <div className="om-sa-action-card-head">
          <div className="om-sa-action-card-title">
            <span className="om-sa-action-card-icon" aria-hidden="true">
              <RemixIcon name={meta.icon} size={15} />
            </span>
            <strong>{t(meta.title)}</strong>
          </div>
        </div>

        <div className="om-sa-action-card-body om-sa-action-card-copy">
          <p id={descriptionId}>{t(meta.description, meta.descriptionParams)}</p>
          {billingNotice.isTeamNonOwner && (
            <div className="om-mg-status" data-tone="warn" role="status" data-testid="gate-action-contact-owner">
              <RiInformationLine size={14} />
              <span>
                {billingNotice.workspaceName
                  ? t('Only the owner of "{workspace}" can top up credits or update billing.', { workspace: billingNotice.workspaceName })
                  : t('Only the workspace owner can top up credits or update billing.')}
              </span>
            </div>
          )}
          <div className="om-sa-action-card-kv-list">
            {card.activeCount != null && card.limitCount != null && (
              <div className="om-sa-action-card-kv">
                <span>{t('Active tasks')}</span>
                <strong data-tone="warn">{`${card.activeCount} / ${card.limitCount}`}</strong>
              </div>
            )}
            <div className="om-sa-action-card-kv">
              <span>{t('Queue status')}</span>
              <strong>{t(isTopConcurrencyPlan ? 'Priority queue active — starts automatically once a slot opens' : 'Queued — continues automatically once a slot opens')}</strong>
            </div>
          </div>
          {showCampaignPromo && (
            <div className="om-sa-action-card-promo">
              <span className="om-sa-action-card-promo-copy">
                <RiFlashlightFill size={12} />
                <span>{t('Year-End 60% off · 10 flagship models up to 365 days unlimited')}</span>
              </span>
              <span className="om-sa-action-card-promo-badge" lang="en">-60%</span>
            </div>
          )}
        </div>

        <div className="om-sa-action-card-foot">
          <div className="om-sa-action-card-actions">
            <Button
              variant="plain"
              type="button"
              className="om-sa-action-card-ghost om-sa-action-card-btn"
              onClick={handleFocusRunningTasks}
            >
              {t('View running tasks')}
            </Button>
            {!isTopConcurrencyPlan && !billingNotice.isTeamNonOwner && (
              <Button
                variant="plain"
                type="button"
                className="om-sa-deliverable-btn om-sa-action-card-btn"
                data-primary
                aria-describedby={descriptionId}
                onClick={handleTrigger}
              >
                <span>{ctaLabel}</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (isTierUpgrade) {
    const effectiveCurrentPlan = card.currentPlan ?? normalizedPlan;
    const planDisplay = formatPlanDisplayName(effectiveCurrentPlan);
    const isAlreadyUltra = isUltraPlanTier(effectiveCurrentPlan);
    const isUltraUpgrade = isMaxPlanTier(effectiveCurrentPlan);
    const requiredTier = isAlreadyUltra
      ? 'Ultra'
      : isUltraUpgrade
        ? 'Ultra'
        : isProPlanTier(effectiveCurrentPlan)
          ? 'Max'
          : t('Pro or above');
    const tierTitle = isUltraUpgrade ? t('Upgrade to OpenDesign Ultra') : t(meta.title);
    const tierDescription = isUltraUpgrade
      ? t('Unlock 4K output, up to 100 parallel builds, highest priority queue, and up to $8,000/mo quota pool. I’ll continue automatically after upgrade.')
      : t(meta.description);
    const tierCta = isAlreadyUltra ? t('More plans') : isUltraUpgrade ? t('Upgrade to Ultra') : ctaLabel;
    return (
      <div
        className="om-sa-action-card om-sa-action-card-structured"
        data-kind={card.kind}
        data-paid={billingNotice.isTeamNonOwner ? undefined : 'true'}
        data-role-notice={billingNotice.isTeamNonOwner ? 'team-member' : undefined}
        data-target-tier={isUltraUpgrade ? 'ultra' : undefined}
        role="group"
        aria-label={tierTitle}
      >
        <div className="om-sa-action-card-head">
          <div className="om-sa-action-card-title">
            <span className="om-sa-action-card-icon" aria-hidden="true">
              <RiFlashlightLine size={15} />
            </span>
            <strong>{tierTitle}</strong>
          </div>
        </div>

        <div className="om-sa-action-card-body om-sa-action-card-copy">
          <p id={descriptionId}>{tierDescription}</p>
          {billingNotice.isTeamNonOwner && (
            <div className="om-mg-status" data-tone="warn" role="status" data-testid="gate-action-contact-owner">
              <RiInformationLine size={14} />
              <span>
                {billingNotice.workspaceName
                  ? t('Only the owner of "{workspace}" can top up credits or update billing.', { workspace: billingNotice.workspaceName })
                  : t('Only the workspace owner can top up credits or update billing.')}
              </span>
            </div>
          )}
          <div className="om-sa-action-card-kv-list">
            <div className="om-sa-action-card-kv">
              <span>{t('Current plan')}</span>
              <strong>{planDisplay}</strong>
            </div>
            <div className="om-sa-action-card-kv">
              <span>{t('Required plan')}</span>
              <strong>{requiredTier}</strong>
            </div>
            {isUltraUpgrade && (
              <div className="om-sa-action-card-kv">
                <span>{t('Ultra perks')}</span>
                <strong>{t('4K · up to 100 concurrency · up to $8,000/mo')}</strong>
              </div>
            )}
            <div className="om-sa-action-card-kv">
              <span>{t('Current progress')}</span>
              <strong>{t('Saved — continues automatically after upgrade')}</strong>
            </div>
          </div>
          {showCampaignPromo && (
            <div className="om-sa-action-card-promo">
              <span className="om-sa-action-card-promo-copy">
                <RiFlashlightFill size={12} />
                <span>{isUltraUpgrade ? t('Year-End 60% off · Ultra from $200/mo') : t('Year-End 60% off · 10 flagship models up to 365 days unlimited')}</span>
              </span>
              <span className="om-sa-action-card-promo-badge" lang="en">-60%</span>
            </div>
          )}
        </div>

        <div className="om-sa-action-card-foot">
          <div className="om-sa-action-card-actions">
            {onChooseModel ? (
              <Button
                variant="plain"
                type="button"
                className="om-sa-action-card-ghost om-sa-action-card-btn"
                onClick={() => {
                  trackV2ElementClicked(
                    {
                      page: 'chat',
                      area: 'chat_action_card',
                      element: 'cta_secondary',
                      hook_id: normalizeHookId(hookId) ?? 'other_hook',
                      entry_id: entryId,
                    },
                    { studio: resolvedStudio },
                  );
                  onChooseModel();
                }}
              >
                {t('Switch model')}
              </Button>
            ) : onOpenSettings && modelProvidersEnabled ? (
              <Button
                variant="plain"
                type="button"
                className="om-sa-action-card-ghost om-sa-action-card-btn"
                onClick={() => {
                  trackV2ElementClicked(
                    {
                      page: 'chat',
                      area: 'chat_action_card',
                      element: 'connect_provider',
                      hook_id: normalizeHookId(hookId) ?? 'other_hook',
                      entry_id: entryId,
                    },
                    { studio: resolvedStudio },
                  );
                  onOpenSettings(card, 'api_key');
                }}
              >
                {t('Use my own API key')}
              </Button>
            ) : null}
            {!billingNotice.isTeamNonOwner && (
              <Button
                variant="plain"
                type="button"
                className="om-sa-deliverable-btn om-sa-action-card-btn"
                data-primary
                aria-describedby={descriptionId}
                onClick={handleTrigger}
              >
                <span>{tierCta}</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (isBillingAttention) {
    const billingTitle = isTeamMemberBillingCard ? t('Contact workspace owner about billing') : t(meta.title);
    const billingDescription = isTeamMemberBillingCard
      ? t('This team workspace has a billing issue. Contact the workspace owner to update payment so generation can resume.')
      : t(meta.description);
    return (
      <div
        className="om-sa-action-card om-sa-action-card-structured"
        data-kind={card.kind}
        data-paid={isTeamMemberBillingCard ? undefined : 'true'}
        data-role-notice={isTeamMemberBillingCard ? 'team-member' : undefined}
        role="group"
        aria-label={billingTitle}
      >
        <div className="om-sa-action-card-head">
          <div className="om-sa-action-card-title">
            <span className="om-sa-action-card-icon" aria-hidden="true">
              <RemixIcon name={meta.icon} size={15} />
            </span>
            <strong>{billingTitle}</strong>
          </div>
        </div>

        <div className="om-sa-action-card-body om-sa-action-card-copy">
          <p id={descriptionId}>{billingDescription}</p>
          {isTeamMemberBillingCard && (
            <div className="om-mg-status" data-tone="warn" role="status" data-testid="gate-action-contact-owner">
              <RiInformationLine size={14} />
              <span>
                {billingNotice.workspaceName
                  ? t('Only the owner of "{workspace}" can top up credits or update billing.', { workspace: billingNotice.workspaceName })
                  : t('Only the workspace owner can top up credits or update billing.')}
              </span>
            </div>
          )}
          <div className="om-sa-action-card-kv-list">
            <div className="om-sa-action-card-kv">
              <span>{t('Billing status')}</span>
              <strong data-tone="warn">{t('Payment method required')}</strong>
            </div>
            <div className="om-sa-action-card-kv">
              <span>{t('Current progress')}</span>
              <strong>{t('Saved — continues automatically once resolved')}</strong>
            </div>
          </div>
        </div>

        <div className="om-sa-action-card-foot">
          <div className="om-sa-action-card-actions">
            {isTeamMemberBillingCard ? (
              <Button
                variant="plain"
                type="button"
                className="om-sa-action-card-ghost om-sa-action-card-btn"
                data-testid="gate-action-check-balance"
                aria-describedby={descriptionId}
                onClick={handleTrigger}
              >
                <span>{t('Check balance')}</span>
              </Button>
            ) : (
              <Button
                variant="plain"
                type="button"
                className="om-sa-deliverable-btn om-sa-action-card-btn"
                data-primary
                aria-describedby={descriptionId}
                onClick={handleTrigger}
              >
                <span>{t(meta.cta)}</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="om-sa-action-card" data-kind={card.kind} role="group" aria-label={t(meta.title)}>
      <div className="om-sa-action-card-main om-sa-action-card-copy">
        <div className="om-sa-action-card-title">
          <span className="om-sa-action-card-icon" aria-hidden="true">
            <RemixIcon name={meta.icon} size={15} />
          </span>
          <strong>{t(meta.title)}</strong>
        </div>
        <p id={descriptionId}>{t(meta.description, meta.descriptionParams)}</p>
      </div>

      {onTrigger && (
        <div className="om-sa-action-card-actions">
          <Button
            variant="plain"
            type="button"
            className="om-sa-deliverable-btn om-sa-action-card-btn"
            data-primary
            aria-describedby={descriptionId}
            onClick={handleTrigger}
          >
            <span>{t(meta.cta)}</span>
          </Button>
        </div>
      )}
    </div>
  );
}
