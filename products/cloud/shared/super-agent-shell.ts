import { CLOUD_API_PREFIX } from './api-paths.ts';
import { findDesignScenario, isDesignScenario, type DesignScenarioId } from './design-project.ts';
import type {
  SuperAgentChat,
  SuperAgentChatSummary,
  SuperAgentIntent,
  SuperAgentPreferences,
} from './super-agent.ts';

export const SUPER_AGENT_API = `${CLOUD_API_PREFIX}/super-agent`;

export const superAgentModes = ['game', 'design', 'research', 'visualization', 'coding', 'image', 'motion', 'tv', 'audio', 'media', 'deck', 'document', 'website'] as const;

export type SuperAgentDesignModuleId = DesignScenarioId | 'image';

export function isSuperAgentDesignModule(value: unknown): value is SuperAgentDesignModuleId {
  return value === 'image' || isDesignScenario(value);
}

export const DEFAULT_SUPER_AGENT_PREFERENCES: SuperAgentPreferences = {
  autoMultimodalGeneration: true,
};

export function superAgentIntentMeta(
  intent?: SuperAgentIntent,
  { designScenario, isGeneratedVideo }: Pick<SuperAgentChatSummary, 'designScenario' | 'isGeneratedVideo'> = {},
): {
  icon: string;
  tone: 'neutral' | 'coding' | 'image' | 'video' | 'audio' | 'agent';
  label: string;
} {
  const scenario = findDesignScenario(designScenario);
  if (scenario) {
    const tone = scenario.id === 'deck' || scenario.id === 'document'
      ? 'audio'
      : (scenario.id as string) === 'poster'
        ? 'image'
        : 'agent';
    return { icon: scenario.icon, tone, label: scenario.label };
  }
  switch (intent) {
    case 'coding':
      return { icon: 'code-s-slash-line', tone: 'coding', label: 'Coding' };
    case 'design':
      return { icon: 'palette-line', tone: 'image', label: 'Design Studio' };
    case 'research':
      return { icon: 'book-open-line', tone: 'agent', label: 'Research' };
    case 'visualization':
      return { icon: 'bar-chart-box-line', tone: 'coding', label: 'Visualization' };
    case 'image':
      return { icon: 'image-line', tone: 'image', label: 'Image' };
    case 'video':
      return isGeneratedVideo
        ? { icon: 'clapperboard-line', tone: 'video', label: 'Make a video' }
        : { icon: 'movie-line', tone: 'video', label: 'Video' };
    case 'tv':
      return { icon: 'clapperboard-line', tone: 'video', label: 'Short Drama Studio' };
    case 'audio':
      return { icon: 'music-2-line', tone: 'audio', label: 'Audio' };
    case 'game':
      return { icon: 'gamepad-line', tone: 'agent', label: 'Game' };
    case 'website':
      return { icon: 'layout-line', tone: 'agent', label: 'Website & App' };
    case 'slides':
      return { icon: 'slideshow-line', tone: 'audio', label: 'Slides & Docs' };
    case 'document':
      return { icon: 'file-text-line', tone: 'audio', label: 'Document' };
    case 'poster':
      return { icon: 'file-image-line', tone: 'image', label: 'Poster' };
    case 'brand':
      return { icon: 'brush-line', tone: 'image', label: 'Brand Kit' };
    case 'chat':
    default:
      return { icon: 'chat-1-line', tone: 'neutral', label: 'Chat' };
  }
}

export function summarizeSuperAgentChatResultVersion(
  chat: Pick<SuperAgentChat, 'id' | 'state' | 'messages' | 'requestReceipts' | 'updatedAt'>,
): Pick<SuperAgentChatSummary, 'id' | 'state' | 'messageCount' | 'lastTurnId' | 'updatedAt'> {
  const messages = chat.messages.filter(message => message.role !== 'tool' && message.role !== 'reasoning');
  const lastTurnId = chat.requestReceipts?.at(-1)?.requestId ?? messages.at(-1)?.id;
  return {
    id: chat.id,
    state: chat.state,
    messageCount: messages.length,
    ...(lastTurnId ? { lastTurnId } : {}),
    updatedAt: chat.updatedAt,
  };
}
