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
  composerDraft?: ComposerDraft;
  retryCreate?: Pick<NewChat, 'title' | 'initialArtifact'>;
  // A handoff can queue through /turn. Only /queue sets this flag.
  retryQueue?: boolean;
};

// A lost response or a proxy failure can hide an accepted turn.
export function mayHaveStarted(error: unknown) {
  const { status, dispatched } = (error ?? {}) as { status?: number; dispatched?: boolean };
  return status ? status >= 500 : dispatched || !(error instanceof DOMException && error.name === 'AbortError');
}

// Compare what the user could edit. Rebuilding the turn would add defaults to an auto-send.
export function isExactTurnRetry(saved: ComposerDraft | undefined, current: ComposerDraft, pickedModel = false) {
  if (!saved || pickedModel) return false;
  const content = (draft: ComposerDraft) => JSON.stringify([
    draft.text, draft.mentions.length ? draft.segments : [], draft.attachments,
    draft.hiddenInstructions, draft.contextTags, draft.modeId, draft.modeOptions, draft.editedKeys, draft.starter,
  ]);
  return content(saved) === content(current);
}

export type ChatSend = (
  text: string,
  meta?: ComposerSendMeta & TurnRetry & {
    submission?: ChatSubmission;
    continuationKey?: string;
    gamePrompt?: boolean;
  },
) => Promise<boolean>;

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
