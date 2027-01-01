import type { ChatSubmission } from '../../../shared/chat-submission';
import type { ComposerSendMeta } from './composerDraftTypes';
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
