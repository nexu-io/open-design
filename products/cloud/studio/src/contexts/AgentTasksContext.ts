import { createContext, useContext, type Dispatch, type SetStateAction } from 'react';
import type { SuperAgentChat, SuperAgentChatSummary, SuperAgentExternalTaskSummary } from '../../../shared/super-agent';

export type AgentTasksContextValue = {
  conversations: SuperAgentChatSummary[];
  externalTasks: SuperAgentExternalTaskSummary[];
  loading: boolean;
  refresh: (options?: { fresh?: boolean }) => void;
  upsertConversation: (chat: SuperAgentChat, summary?: SuperAgentChatSummary) => void;
  removeConversation: (id: string) => void;
  dismissExternalTask: (studio: 'game', projectId: string) => Promise<void>;
  updateConversations: Dispatch<SetStateAction<SuperAgentChatSummary[]>>;
  togglePin: (id: string, pinned: boolean) => Promise<SuperAgentChat>;
  rename: (id: string, title: string) => Promise<SuperAgentChat>;
  remove: (id: string) => Promise<void>;
  prefetch: (id: string) => void;
  taskResultRead: (item: SuperAgentChatSummary) => boolean;
  setViewedChat: (chat: SuperAgentChat | null) => void;
};

export const AgentTasksContext = createContext<AgentTasksContextValue | null>(null);

export function useOptionalAgentTasks(): AgentTasksContextValue | null {
  return useContext(AgentTasksContext);
}
