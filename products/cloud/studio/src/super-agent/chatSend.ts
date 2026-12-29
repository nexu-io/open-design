import type { ChatSubmission } from '../../../shared/chat-submission';
import type { SuperAgentCreationModeId } from './ModeResourceShowcase';
import type {
  SuperAgentArtifact,
  SuperAgentChoiceCardResponse,
  SuperAgentContextTag,
  SuperAgentEngine,
  SuperAgentExternalHandoff,
  SuperAgentFollowUpMode,
  SuperAgentIntent,
  SuperAgentInteractionTrack,
  SuperAgentPermissionMode,
  SuperAgentPromptSegment,
  SuperAgentResourceAttachment,
  SuperAgentTurnInput,
} from '../../../shared/super-agent';

export type ChatSend = (
  text: string,
  meta?: {
    submission?: ChatSubmission;
    continuationKey?: string;
    gamePrompt?: boolean;
    segments?: SuperAgentPromptSegment[];
    hiddenInstructions?: string;
    contextTags?: SuperAgentContextTag[];
    mode?: SuperAgentCreationModeId;
    workingDir?: string;
    overrideAttachments?: SuperAgentResourceAttachment[];
    initialArtifact?: Partial<SuperAgentArtifact>;
    followUpBehavior?: SuperAgentFollowUpMode;
    /** Reuse a caller-owned requestId so retries of the same logical send are deduplicated by the gateway. */
    requestId?: string;
    /** Told which conversation the message went to (the running one, or the one created for it). */
    onTargetChat?: (chatId: string) => void;
    /** Leave the composer's draft attachments untouched (system-initiated sends such as account resume). */
    keepDraftAttachments?: boolean;
    /** Run this turn on another Agent (recovery after a sign-in failure); the selection follows it. */
    engine?: SuperAgentEngine;
    /** Explicit cloud model override (e.g. one-click switch & retry after a model failure). */
    model?: string;
    interactionTrack?: SuperAgentInteractionTrack;
    supportsChoiceCard?: boolean;
    choiceCardResponse?: SuperAgentChoiceCardResponse;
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
