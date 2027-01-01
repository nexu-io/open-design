import { PILOT_RUNTIME_ID } from '../../../shared/agent-runtimes';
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

export type ChatSend = (
  text: string,
  meta?: ComposerSendMeta & {
    submission?: ChatSubmission;
    continuationKey?: string;
    gamePrompt?: boolean;
    retryTurn?: SuperAgentTurnInput;
    composerDraft?: ComposerDraft;
  },
) => Promise<boolean>;

// The composer chooses the interaction track and card support automatically when a handoff is reopened.
export function isExactTurnRetry(saved: SuperAgentTurnInput, current: SuperAgentTurnInput, pickedModel: boolean) {
  const content = ({ requestId, interactionTrack, supportsChoiceCard, ...turn }: SuperAgentTurnInput) => {
    // A handoff can start before the saved cloud preference loads.
    if (!pickedModel && saved.runtimeId === PILOT_RUNTIME_ID && saved.model === 'default') turn.model = 'default';
    return JSON.stringify(turn);
  };
  return content(saved) === content(current);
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
