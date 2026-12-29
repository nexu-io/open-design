import { writeStorage } from '../gameHostBoundary/storage';

const KEY_PREFIX = 'om-studio-agent-task:';
const VALID_STATES = new Set(['idle', 'running', 'waiting', 'failed', 'cancelled']);

type WorkflowChatSnapshot = {
  id: string;
  state: string;
  messages?: readonly { attachments?: readonly { kind?: string; runId?: string | null }[] }[];
};

function normalizeState(state: string): 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled' {
  return VALID_STATES.has(state) ? (state as 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled') : 'running';
}

function persistWorkflowTask(runId: string, chatId: string, state: string): void {
  try {
    writeStorage('local', KEY_PREFIX + runId, JSON.stringify({ chatId, runId, state: normalizeState(state) }));
  } catch {
    // fail-open: Persisting the studio workflow task locator is optional when storage is restricted or host-scoped.
  }
}

export function bindWorkflowRunAgentTask(
  attachments: readonly { kind?: string; runId?: string | null }[],
  chatId: string,
  state: string,
): void {
  const runId = attachments.find(item => item.kind === 'workflow' && typeof item.runId === 'string' && item.runId.trim())?.runId?.trim();
  if (!runId || !chatId.trim()) return;
  persistWorkflowTask(runId, chatId, state);
}

export function syncWorkflowAgentTaskFromChat(chat: WorkflowChatSnapshot): void {
  if (!chat.id?.trim() || !VALID_STATES.has(chat.state)) return;
  const messages = chat.messages ?? [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const attachments = messages[i]?.attachments ?? [];
    for (let j = attachments.length - 1; j >= 0; j -= 1) {
      const item = attachments[j];
      if (item?.kind === 'workflow' && typeof item.runId === 'string' && item.runId.trim()) {
        persistWorkflowTask(item.runId.trim(), chat.id, chat.state);
        return;
      }
    }
  }
}
