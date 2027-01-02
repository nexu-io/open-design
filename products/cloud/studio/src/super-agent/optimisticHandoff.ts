import { useCallback, useEffect, useMemo, useState } from 'react';
import { getPrivateSwrIdentity } from '../motion/swrCache';
import { accountMismatch, draftForNewWorkspace, holdRejectedDraft, turnToRetry, workspaceHandoffTarget } from './rejectedChatDraft';
import { resourceAttachmentKey } from '../../../shared/resourceAttachmentKey';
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
  ownsHandoff,
  type PendingSuperAgentHandoffEntry,
} from '../motion/superAgentHandoff';
import type { TurnRetry } from './chatSend';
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

type QueuedAutoSendHandoff = Omit<PendingSuperAgentHandoffEntry, 'id'> & {
  id: number;
  submissionId: string;
  scopeKey: number;
  inFlight: boolean;
};

export type SuperAgentDraftSeed = TurnRetry & {
  restoreOnly?: boolean;
  attachments?: SuperAgentResourceAttachment[];
  submission?: SuperAgentHandoffPayload['submission'];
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

export function mergeHandoffAttachments(payload: SuperAgentHandoffPayload, attachments: SuperAgentResourceAttachment[]) {
  const next = payload.newChat === false ? [...attachments] : [];
  for (const item of payload.attachments ?? []) {
    if (!next.some(existing => resourceAttachmentKey(existing) === resourceAttachmentKey(item))) next.push(item);
  }
  return next.slice(0, 30);
}

export function buildHandoffDraftSeed(
  id: number,
  payload: SuperAgentHandoffPayload,
  includeGameBrief = false,
): SuperAgentDraftSeed {
  return {
    id,
    text: payload.prompt,
    ...(payload.preserveExistingText ? { preserveExistingText: true } : {}),
    submission: payload.submission,
    ...(payload.requestId ? { requestId: payload.requestId } : {}),
    ...(includeGameBrief && payload.gameBriefRequestId ? { gameBriefRequestId: payload.gameBriefRequestId } : {}),
    ...(payload.hiddenInstructions ? { hiddenInstructions: payload.hiddenInstructions } : {}),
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
}): SuperAgentPendingSubmission {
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

export function failedHandoffDraft(
  id: number, payload: SuperAgentHandoffPayload, error: unknown, turn?: SuperAgentTurnInput,
): SuperAgentDraftSeed {
  const retryTurn = turnToRetry(error, payload.submission, turn);
  return {
    ...buildHandoffDraftSeed(id, payload),
    restoreOnly: true, preserveExistingText: false, attachments: turn?.attachments ?? payload.attachments,
    requestId: retryTurn?.requestId,
    ...(retryTurn && { retryTurn, retryCreate: { title: payload.title, initialArtifact: payload.initialArtifact } }),
  };
}

export function recoverRejectedHandoff(route: string, entry: QueuedAutoSendHandoff, error: unknown, turn?: SuperAgentTurnInput) {
  const { payload, ownerEpoch } = entry;
  const target = workspaceHandoffTarget(error, payload.submission, ownerEpoch);
  if (!target && !accountMismatch(error) && ownsHandoff(entry)) return;
  const seed = failedHandoffDraft(0, payload, error, turn);
  const draft = target ? draftForNewWorkspace(seed) : seed;
  const verified = holdRejectedDraft(route, draft, target);
  return verified ? { ...draft, submission: verified } : 'held';
}

export function useAutoSendQueue(composerRoute: number, returnRoute: string) {
  const [pendingAutoSends, setPendingAutoSends] = useState<QueuedAutoSendHandoff[]>([]);
  const holdHandoff = useCallback((payload: SuperAgentHandoffPayload) => {
    holdRejectedDraft(returnRoute, { ...buildHandoffDraftSeed(0, payload), attachments: payload.attachments });
  }, [returnRoute]);
  // Hide on the first render after a switch. Only failed requests belong in recovery once dispatched.
  const owned = pendingAutoSends.every(ownsHandoff) ? pendingAutoSends : pendingAutoSends.filter(ownsHandoff);
  useEffect(() => {
    const expired = pendingAutoSends.filter(entry => !entry.inFlight && (
      !owned.includes(entry) || (!entry.payload.existingChatId && entry.scopeKey !== composerRoute)
    ));
    if (!expired.length) return;
    for (const entry of expired) {
      if (!owned.includes(entry) && entry.scopeKey === composerRoute) holdHandoff(entry.payload);
    }
    setPendingAutoSends(current => current.filter(entry => !expired.includes(entry)));
  }, [composerRoute, pendingAutoSends, owned, holdHandoff]);

  // Resolve before either dispatch or offline fallback. A superseded queue item cannot reappear.
  const next = owned.find(entry => !entry.inFlight);
  const submission = next?.payload.submission;
  const initial = submission?.canDispatch && submission.initial;
  useEffect(() => {
    if (!next || !initial || !submission) return;
    void initial.then(owner => {
      const payload = { ...next.payload, submission: { ...submission, binding: { owner }, initial: undefined, unconfirmed: !owner } };
      setPendingAutoSends(current => current.map(entry => entry === next ? { ...entry, payload } : entry));
    });
  }, [next, initial, submission]);
  return { pendingAutoSends: owned, pendingAutoSend: initial ? undefined : next, setPendingAutoSends, holdHandoff };
}

export function useExternalPendingSubmission(params: {
  active: boolean;
  cloudGuest: boolean;
  chatId: string | null;
  composerScopeKey: number;
  pendingAutoSends: readonly QueuedAutoSendHandoff[];
  pendingExternalHandoff: PendingSuperAgentHandoffEntry | null;
}): SuperAgentPendingSubmission | null {
  const { active, cloudGuest, chatId, composerScopeKey, pendingAutoSends, pendingExternalHandoff } = params;
  const identity = getPrivateSwrIdentity();
  return useMemo(() => {
    if (!active || cloudGuest) return null;

    const queued = pendingAutoSends.find(
      entry =>
        !entry.payload.existingChatId
        && entry.scopeKey === composerScopeKey
        && (!chatId || entry.payload.newChat === false),
    );
    // A new page identity cannot see the click until its independent read agrees.
    const entry = queued ?? pendingExternalHandoff;
    if (entry?.payload.submission?.unconfirmed) return null;
    if (entry?.payload.submission?.initial && entry.initialIdentity !== identity) return null;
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
  }, [active, cloudGuest, identity, chatId, composerScopeKey, pendingAutoSends, pendingExternalHandoff]);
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
