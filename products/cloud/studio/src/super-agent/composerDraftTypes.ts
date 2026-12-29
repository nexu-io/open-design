import type {
  SuperAgentArtifact, SuperAgentChoiceCardResponse, SuperAgentContextTag, SuperAgentEngine,
  SuperAgentFollowUpMode, SuperAgentInteractionTrack, SuperAgentPromptSegment, SuperAgentResourceAttachment,
} from '../../../shared/super-agent';
import type { ComposerSnapshot } from './ConversationPromptEditor';
import type { ComposerExample } from './composerExample';
import type { ModeComposerOptions } from './ModeComposerControls';
import type { MotionGallerySelection, SuperAgentCreationModeId } from './ModeResourceShowcase';

export type ComposerDraft = ComposerSnapshot & {
  attachments: SuperAgentResourceAttachment[];
  hiddenInstructions?: string;
  contextTags?: SuperAgentContextTag[];
  modeId: SuperAgentCreationModeId | null;
  modeOptions: ModeComposerOptions;
  appliedMoneyDefaultPortrait: boolean;
  editedKeys: string[];
  starter: string | MotionGallerySelection | null;
  example: ComposerExample | null;
};

export type ComposerSendMeta = {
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
  turnRequestId?: string;
  /** Told which conversation the message went to (the running one, or the one created for it). */
  onTargetChat?: (chatId: string) => void;
  /** Leave the composer's draft attachments untouched (system-initiated sends such as account resume). */
  keepDraftAttachments?: boolean;
  /** Run this turn on another Agent (recovery after a sign-in failure); the selection follows it. */
  engine?: SuperAgentEngine;
  /** Explicit cloud model override for switch and retry. */
  model?: string;
  interactionTrack?: SuperAgentInteractionTrack;
  supportsChoiceCard?: boolean;
  choiceCardResponse?: SuperAgentChoiceCardResponse;
};
