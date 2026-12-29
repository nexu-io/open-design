import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { canAlignTvPrompt } from '../../../shared/super-agent-choice-card';
import { PILOT_RUNTIME_ID } from '../../../shared/agent-runtimes';
import type {
  SuperAgentChat,
  SuperAgentContextTag,
  SuperAgentDesignModuleId,
  SuperAgentEngine,
  SuperAgentIntent,
  SuperAgentInteractionTrack,
  SuperAgentMessage,
  SuperAgentPermissionMode,
  SuperAgentPromptSegment,
  SuperAgentResourceAttachment,
  SuperAgentTurnInput,
} from '../../../shared/super-agent';
import {
  isOptimisticAutoSendHandoff,
  type PendingSuperAgentHandoffEntry,
} from '../motion/superAgentHandoff';
import type { SuperAgentCreationModeId } from './ModeResourceShowcase';

export type SuperAgentPendingSubmission = {
  id: string;
  text: string;
  title?: string;
  mode?: SuperAgentCreationModeId;
  segments?: SuperAgentPromptSegment[];
  attachments: SuperAgentResourceAttachment[];
  contextTags?: SuperAgentContextTag[];
  preparingGame?: boolean;
  startedAt: number;
};

export type QueuedAutoSendHandoff = {
  id: number;
  submissionId: string;
  queuedAt: number;
  scopeKey: number;
  inFlight: boolean;
  payload: SuperAgentHandoffPayload;
};

// Only in-memory homepage entries carry a commit check. Never serialize it with a turn.
export const landingCommit = Symbol('landing prefill');
export const silentLandingRestore = Symbol('silent landing restore');
export const landingRequest = Symbol('prepare landing request');
type LandingActions = {
  prepareLanding: (prompt: string, attachments: SuperAgentResourceAttachment[]) => string | false;
  consumeLanding: () => boolean;
};
export type DraftRequest = { text: string; requestId: string } & Partial<LandingActions>;

export function draftAttachments(
  request: DraftRequest | null, files: SuperAgentResourceAttachment[], limit: number,
  t: import('../i18n/I18n').Translate, onError: (message: string) => void,
) {
  if (request?.prepareLanding && files.length > limit) {
    onError(t('Limit of {max} files reached', { max: limit }));
    return null;
  }
  return files.slice(0, limit);
}

export function prepareDraftTurn(
  request: DraftRequest | null, text: string, files: SuperAgentResourceAttachment[], gameId?: string,
) {
  return request?.prepareLanding?.(text, files) ?? gameId ??
    (request?.text.trim() === text.trim() ? request.requestId : undefined);
}

export type LandingEntry = SuperAgentHandoffPayload & {
  [landingCommit]?: (occupied: boolean) => boolean;
  [landingRequest]?: LandingActions;
};

export type SuperAgentDraftSeed = Partial<LandingActions> & {
  landing?: { accept: (occupied: boolean) => boolean; attachments: SuperAgentResourceAttachment[] };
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
  motionOptions?: SuperAgentHandoffPayload['motionOptions'];
};

export function buildHandoffDraftSeed(
  id: number,
  payload: LandingEntry,
  includeGameBrief = false,
): SuperAgentDraftSeed {
  return {
    id,
    text: payload.prompt,
    ...(payload.preserveExistingText ? { preserveExistingText: true } : {}),
    ...payload[landingRequest],
    ...(payload[landingCommit] ? { landing: { accept: payload[landingCommit], attachments: payload.attachments ?? [] } } : {}),
    ...(payload.requestId ? { requestId: payload.requestId } : {}),
    ...(includeGameBrief && payload.gameBriefRequestId ? { gameBriefRequestId: payload.gameBriefRequestId } : {}),
    // An auto-send may fall back to an editable draft. Only its structured options follow edits.
    ...(payload.hiddenInstructions && !(landingCommit in payload || silentLandingRestore in payload)
      ? { hiddenInstructions: payload.hiddenInstructions } : {}),
    ...(payload.contextTags?.length ? { contextTags: payload.contextTags } : {}),
    ...(payload.motionOptions ? { motionOptions: payload.motionOptions } : {}),
    mode: payload.mode,
    ...(payload.designModule ? { designModule: payload.designModule } : {}),
  };
}

export function buildAutoSendTurnPayload(params: {
  payload: SuperAgentHandoffPayload;
  handoffAttachments: SuperAgentResourceAttachment[];
  reuse: SuperAgentChat | null;
  existingChatId?: string;
  selection: { runtimeId?: string; engine: SuperAgentEngine; reasoning: string };
  turnModel: string;
  permissionMode: SuperAgentPermissionMode;
}): {
  requestId: string;
  handoffTrack: SuperAgentInteractionTrack;
  handoffSupportsChoiceCard: boolean;
  turn: SuperAgentTurnInput;
} {
  const { payload, handoffAttachments, reuse, existingChatId, selection, turnModel, permissionMode } = params;
  const hidden = payload.hiddenInstructions?.trim();
  const requiresDirect = payload.mode === 'tv'
    ? !canAlignTvPrompt(payload.prompt, hidden) || payload.supportsChoiceCard !== true
    : Boolean(hidden);
  const effectiveSelection = payload.agentSelection ?? selection;
  const effectiveTurnModel = payload.modelId?.trim() || (payload.agentSelection ? payload.agentSelection.model : turnModel);
  const handoffTrack: SuperAgentInteractionTrack =
    reuse || existingChatId || payload.initialArtifact || handoffAttachments.length > 0 || requiresDirect
      ? 'direct'
      : (payload.interactionTrack ?? 'direct');
  const handoffSupportsChoiceCard = handoffTrack === 'creative-align' && payload.supportsChoiceCard === true;
  const requestId = payload.requestId ?? (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `sa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const turn: SuperAgentTurnInput = {
    requestId,
    text: payload.prompt,
    ...(hidden ? { hiddenInstructions: hidden } : {}),
    ...(payload.contextTags?.length ? { contextTags: payload.contextTags } : {}),
    ...(payload.mode ? { mode: payload.mode } : {}),
    ...(existingChatId ? {
      followUpBehavior: 'queue' as const,
      ...((reuse ? reuse.runtimeId === PILOT_RUNTIME_ID && !reuse.threadId : effectiveSelection.runtimeId === PILOT_RUNTIME_ID)
        ? { model: effectiveSelection.runtimeId === PILOT_RUNTIME_ID ? effectiveTurnModel : 'default' }
        : {}),
    } : {
      ...(effectiveSelection.runtimeId ? { runtimeId: effectiveSelection.runtimeId } : {}),
      engine: effectiveSelection.engine,
      model: effectiveTurnModel,
      reasoning: effectiveSelection.reasoning,
      permissionMode,
    }),
    attachments: handoffAttachments,
    interactionTrack: handoffTrack,
    supportsChoiceCard: handoffSupportsChoiceCard,
  };
  return { requestId, handoffTrack, handoffSupportsChoiceCard, turn };
}

function handoffToPendingSubmission(entry: {
  id: string;
  queuedAt: number;
  payload: SuperAgentHandoffPayload;
}): SuperAgentPendingSubmission | null {
  // The homepage queue can still reject a different account or workspace.
  if (landingCommit in entry.payload) return null;
  const { payload } = entry;
  return {
    id: entry.id,
    text: payload.prompt,
    ...(payload.title ? { title: payload.title } : {}),
    ...(payload.mode ? { mode: payload.mode } : {}),
    attachments: payload.attachments ?? [],
    ...(payload.contextTags?.length ? { contextTags: payload.contextTags } : {}),
    startedAt: entry.queuedAt,
  };
}

export function resolveExternalPendingSubmission(params: {
  active: boolean;
  cloudGuest: boolean;
  chatId: string | null;
  composerScopeKey: number;
  pendingAutoSends: readonly QueuedAutoSendHandoff[];
  pendingExternalHandoff: PendingSuperAgentHandoffEntry | null;
}): SuperAgentPendingSubmission | null {
  const { active, cloudGuest, chatId, composerScopeKey, pendingAutoSends, pendingExternalHandoff } = params;
  if (!active || cloudGuest) return null;

  const queued = pendingAutoSends.find(
    entry =>
      !entry.payload.existingChatId
      && entry.scopeKey === composerScopeKey
      && (!chatId || entry.payload.newChat === false),
  );
  if (queued) {
    return handoffToPendingSubmission({
      id: queued.submissionId,
      queuedAt: queued.queuedAt,
      payload: queued.payload,
    });
  }

  if (
    pendingExternalHandoff
    && isOptimisticAutoSendHandoff(pendingExternalHandoff.payload)
    && (!chatId || pendingExternalHandoff.payload.newChat === false)
  ) {
    return handoffToPendingSubmission(pendingExternalHandoff);
  }

  return null;
}

export function buildOptimisticDisplayChat(params: {
  chat: SuperAgentChat | null;
  pendingSubmission: SuperAgentPendingSubmission | null;
  headerIntent?: SuperAgentIntent;
  engine: SuperAgentEngine;
  model: string;
  permissionMode: SuperAgentPermissionMode;
  connectingLabel: string;
  preparingGameToolName?: string;
  fallbackTitle: string;
}): SuperAgentChat | null {
  const {
    chat,
    pendingSubmission,
    headerIntent,
    engine,
    model,
    permissionMode,
    connectingLabel,
    preparingGameToolName,
    fallbackTitle,
  } = params;
  if (!pendingSubmission) return chat;

  const optimisticMessage: SuperAgentMessage = {
    id: pendingSubmission.id,
    role: 'user',
    text: pendingSubmission.text,
    createdAt: pendingSubmission.startedAt,
    ...(pendingSubmission.segments?.length ? { segments: pendingSubmission.segments } : {}),
    ...(pendingSubmission.attachments.length ? { attachments: pendingSubmission.attachments } : {}),
    ...(pendingSubmission.contextTags?.length ? { contextTags: pendingSubmission.contextTags } : {}),
  };

  const turnActivity: SuperAgentChat['turnActivity'] = {
    ...(pendingSubmission.preparingGame
      ? { phase: 'tool' as const, label: 'Creating game project…', ...(preparingGameToolName ? { activeToolName: preparingGameToolName } : {}) }
      : { phase: 'connecting' as const, label: connectingLabel }),
    startedAt: pendingSubmission.startedAt,
    updatedAt: pendingSubmission.startedAt,
  };

  if (!chat) {
    return {
      id: pendingSubmission.id,
      title: pendingSubmission.title || pendingSubmission.text.slice(0, 60) || fallbackTitle,
      ...(headerIntent ? { intent: headerIntent } : {}),
      engine,
      model,
      permissionMode,
      createdAt: pendingSubmission.startedAt,
      updatedAt: pendingSubmission.startedAt,
      state: 'running',
      turnActivity,
      messages: [optimisticMessage],
      artifacts: [],
      approvals: [],
    };
  }

  const lastMsg = chat.messages[chat.messages.length - 1];
  const alreadyPresent = lastMsg?.role === 'user' && lastMsg.text.trim() === optimisticMessage.text.trim();
  if (alreadyPresent) return chat;

  return {
    ...chat,
    messages: [...chat.messages, optimisticMessage],
    turnActivity: chat.turnActivity ?? turnActivity,
  };
}
