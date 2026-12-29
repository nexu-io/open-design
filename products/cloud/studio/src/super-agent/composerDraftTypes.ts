import type { SuperAgentContextTag, SuperAgentEngine, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import type { ComposerSnapshot } from './ConversationPromptEditor';
import type { MotionGallerySelection, SuperAgentCreationModeId } from './ModeResourceShowcase';
import type { ModeComposerOptions } from './ModeComposerControls';
import type { ComposerExample } from './composerExample';


export type DraftStudio = 'create' | 'game' | 'motion' | 'design';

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

export type AgentSelection = {
  runtimeId?: string;
  engine: SuperAgentEngine;
  model: string;
  reasoning: string;
};
