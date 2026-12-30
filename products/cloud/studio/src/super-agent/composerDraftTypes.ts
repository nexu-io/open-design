import type { ChatSubmission } from '../../../shared/chat-submission';
import type {
  SuperAgentArtifact, SuperAgentChoiceCardResponse, SuperAgentContextTag, SuperAgentDesignModuleId, SuperAgentEngine,
  SuperAgentFollowUpMode, SuperAgentInteractionTrack, SuperAgentPromptSegment, SuperAgentResourceAttachment,
} from '../../../shared/super-agent';
import type { ComposerSnapshot } from './ConversationPromptEditor';
import type { MotionGallerySelection, SuperAgentCreationModeId } from './ModeResourceShowcase';
import type { ModeComposerOptions } from './ModeComposerControls';
import type { ComposerExample } from './composerExample';

export type DraftStudio = 'create' | 'game' | 'motion' | 'design';

export type ComposerDraft = ComposerSnapshot & {
  submission?: ChatSubmission;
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

export type AgentSelection = {
  runtimeId?: string;
  engine: SuperAgentEngine;
  model: string;
  reasoning: string;
};

export type HomeStarter = {
  mode: SuperAgentCreationModeId;
  designModule?: SuperAgentDesignModuleId | null;
  options?: Partial<ModeComposerOptions>;
};

// A generated brief can come entirely from default options. Only count composer content.
export function hasUnsentDraft(draft: ComposerDraft): boolean {
  return Boolean(draft.text.trim() || draft.mentions.length || draft.attachments.length
    || draft.starter || draft.modeOptions.gameTemplate || draft.modeOptions.webReferenceUrl.trim());
}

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
  /** Correlate a manual Motion submit with its first turn when there is no caller-owned request ID. */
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
