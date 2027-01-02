import type { ChatSubmission } from '../../../shared/chat-submission';
import type { ComposerDraft, ComposerSendMeta } from './composerDraftTypes';
import type { SuperAgentCreationModeId } from './ModeResourceShowcase';
import type {
  SuperAgentArtifact,
  SuperAgentContextTag,
  SuperAgentEngine,
  SuperAgentExternalHandoff,
  SuperAgentIntent,
  SuperAgentInteractionTrack,
  SuperAgentPermissionMode,
  SuperAgentPromptSegment,
  SuperAgentResourceAttachment,
  SuperAgentTurnInput,
} from '../../../shared/super-agent';

export type TurnRetry = {
  retryTurn?: SuperAgentTurnInput;
  // Only /queue sets this. A handoff can queue through /turn.
  retryQueued?: boolean;
  retryCreate?: Pick<NewChat, 'title' | 'initialArtifact'>;
};

export type ChatSend = (
  text: string,
  meta?: ComposerSendMeta & TurnRetry & {
    submission?: ChatSubmission;
    continuationKey?: string;
    gamePrompt?: boolean;
    onRetry?: (retry: TurnRetry) => void;
    composerDraft?: ComposerDraft;
  },
) => Promise<boolean>;

// Compare the editable content before the composer adds instructions, defaults or generated attachments.
export function isExactTurnRetry(
  saved: { text: string; attachments?: SuperAgentResourceAttachment[]; composerDraft?: ComposerDraft; retryEdited?: boolean },
  current: ComposerDraft,
) {
  const original = saved.composerDraft ?? saved;
  const mentions = (segments?: SuperAgentPromptSegment[]) => segments?.some(segment => segment.type === 'mention') ? segments : [];
  return !saved.retryEdited && original.text === current.text
    && JSON.stringify(saved.composerDraft?.starter ?? null) === JSON.stringify(current.starter)
    && JSON.stringify(original.attachments ?? []) === JSON.stringify(current.attachments)
    && JSON.stringify(mentions(saved.composerDraft?.segments)) === JSON.stringify(mentions(current.segments));
}

export type ChatQueueEdit = (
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
  submission?: ChatSubmission,
) => Promise<boolean>;

export type NewChat = {
  refShareId?: string;
  title?: string;
  intent?: SuperAgentIntent;
  initialArtifact?: Partial<SuperAgentArtifact>;
  externalHandoff?: SuperAgentExternalHandoff;
  runtimeId?: string;
  engine?: SuperAgentEngine;
  model?: string;
  permissionMode?: SuperAgentPermissionMode;
  interactionTrack?: SuperAgentInteractionTrack;
  supportsChoiceCard?: boolean;
  /** Creating again with the same ID returns the same conversation. */
  requestId?: string;
  /**
   * The first message, started in the same request. If it cannot start, the conversation is not kept and the
   * request fails with the turn's error (OPEND-6641).
   */
  turn?: SuperAgentTurnInput;
};
