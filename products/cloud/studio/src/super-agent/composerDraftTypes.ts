import type { ChatSubmission } from '../../../shared/chat-submission';
import type { SuperAgentContextTag, SuperAgentDesignModuleId, SuperAgentEngine, SuperAgentResourceAttachment } from '../../../shared/super-agent';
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
