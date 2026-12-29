import {
  summarizeSuperAgentChat,
  type SuperAgentChat,
  type SuperAgentChatSummary,
} from '../../../shared/super-agent';

function upsertSummaryItem(
  list: SuperAgentChatSummary[],
  summary: SuperAgentChatSummary,
): SuperAgentChatSummary[] {
  const next = list.filter(item => item.id !== summary.id);
  next.push(summary);
  next.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt);
  return next;
}

export function upsertChatSummary(
  list: SuperAgentChatSummary[],
  chat: SuperAgentChat,
): SuperAgentChatSummary[] {
  return upsertSummaryItem(list, summarizeSuperAgentChat(chat));
}
