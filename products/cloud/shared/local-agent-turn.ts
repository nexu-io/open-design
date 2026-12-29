import type { AgentRunEvent } from './agent-runtimes.ts';
import type { SuperAgentApproval, SuperAgentChat, SuperAgentMessage, SuperAgentResourceAttachment } from './super-agent.ts';

export class LocalTurnSequenceGap extends Error {}
export const LOCAL_AGENT_ENGINES = ['codex'] as const;
export const LOCAL_ATTACHMENT_KINDS = [
  'motion-project', 'game-project', 'design-project', 'asset', 'file', 'skill', 'motion-template',
] as const;
export const LOCAL_TURN_PREFIX = 'local-';
export type LocalAgentStart = {
  chatId: string;
  requestId: string;
  prompt: string;
  model?: string;
  reasoning?: string;
  attachments?: SuperAgentResourceAttachment[];
};
export type LocalAgentEvent = AgentRunEvent
  | { type: 'approval.requested'; approvalId: string; kind: 'command' | 'file'; summary: string }
  | { type: 'approval.resolved'; approvalId: string };
export type LocalTurnEvent = { turnId: string; seq: number; event: LocalAgentEvent };
export type LocalTurn = {
  turnId: string;
  requestId: string;
  engine: typeof LOCAL_AGENT_ENGINES[number];
  seq: number;
  leaseExpiresAt: number;
  deviceHash?: string;
  attemptHash?: string;
  sessionHash?: string;
  motionProjectId?: string;
  inputHash?: string;
  historyCursor?: number;
  localFilesChanged?: boolean;
  status: 'running' | 'completed' | 'failed' | 'stopped' | 'interrupted';
  threadId?: string;
  pendingApprovals?: SuperAgentApproval[];
  messageIndex?: number;
};

type MessageEvent = Extract<AgentRunEvent, { type: 'message.delta' | 'message.complete' }>;

/** Both gateway streams and client-owned turns replace the last delta with the final message. */
export function agentTextMessage(
  id: string, event: MessageEvent, previous?: SuperAgentMessage, now = Date.now(),
): SuperAgentMessage {
  const streaming = event.type === 'message.delta';
  const phase = event.phase ?? previous?.phase;
  return {
    id, role: 'assistant', createdAt: previous?.createdAt ?? now,
    text: streaming ? (previous?.text ?? '') + (event.delta ?? '') : event.text ?? '',
    status: streaming ? 'streaming' : 'completed',
    ...(phase ? { phase } : {}),
  };
}

/** Fold a contiguous batch into an owned copy of the conversation. Replays never append a delta twice. */
export function applyLocalTurnEvents(chat: SuperAgentChat, events: LocalTurnEvent[], now = Date.now()): SuperAgentChat {
  const current = chat.localTurn;
  if (!current || (current.status !== 'running' && current.status !== 'completed')) return chat;
  const completed = current.status === 'completed';
  const turn = { ...current };
  const messages = [...chat.messages];
  const activity = { ...chat.turnActivity, phase: chat.turnActivity?.phase ?? 'connecting',
    startedAt: chat.turnActivity?.startedAt ?? now, updatedAt: now };
  const result = { ...chat, localTurn: turn, messages, turnActivity: activity, updatedAt: now };
  function upsert(id: string, build: (previous?: SuperAgentMessage) => SuperAgentMessage) {
    const index = messages.findIndex(message => message.id === id);
    if (index < 0) messages.push(build());
    else messages[index] = build(messages[index]);
  }
  for (const { seq, turnId, event } of events) {
    if (turnId !== turn.turnId || seq !== turn.seq + 1) {
      if (turnId === turn.turnId && seq <= turn.seq) continue;
      throw new LocalTurnSequenceGap('Missing local turn events');
    }
    // Only answer data can arrive after completion. Never restore activity, approvals or a lease.
    if (completed && event.type !== 'message.delta' && event.type !== 'message.complete'
      && event.type !== 'turn.completed' && event.type !== 'usage.update') {
      throw new LocalTurnSequenceGap('Invalid event after completion');
    }
    turn.seq = seq;
    switch (event.type) {
      case 'thread.started':
        turn.threadId = event.threadId;
        break;
      case 'message.delta':
      case 'message.complete': {
        const id = `${turnId}:message:${event.messageId ?? '@' + (turn.messageIndex ?? 0)}`;
        upsert(id, previous => {
          const message = agentTextMessage(id, event, previous, now);
          if (completed) message.status = 'completed';
          return message;
        });
        activity.phase = event.type === 'message.delta' ? 'streaming' : 'thinking';
        if (!event.messageId && event.type === 'message.complete') turn.messageIndex = (turn.messageIndex ?? 0) + 1;
        break;
      }
      case 'reasoning.delta':
      case 'reasoning.complete': {
        const id = `${turnId}:reasoning:${event.messageId ?? 'default'}`;
        upsert(id, previous => ({
          id, role: 'reasoning', createdAt: previous?.createdAt ?? now,
          text: event.type === 'reasoning.delta' ? (previous?.text ?? '') + event.delta : event.text || previous?.text || '',
          status: event.type === 'reasoning.delta' ? 'streaming' : 'completed',
          durationMs: event.type === 'reasoning.complete' ? event.durationMs : undefined,
        }));
        activity.phase = 'thinking';
        break;
      }
      case 'tool.started':
      case 'tool.finished': {
        const id = `${turnId}:tool:${event.callId}`;
        const done = event.type === 'tool.finished';
        const label = event.title || event.tool;
        upsert(id, previous => ({
          id, role: 'tool', text: done ? event.summary ?? label : label,
          createdAt: previous?.createdAt ?? now, status: done ? 'completed' : 'streaming',
          toolEvent: {
            ...previous?.toolEvent, callId: event.callId, tool: event.tool, label,
            status: done ? event.ok ? 'completed' : event.policyBlocked ? 'blocked' : 'failed' : 'running',
            category: event.category ?? previous?.toolEvent?.category ?? 'mcp',
            startedAt: previous?.createdAt ?? now,
            ...(event.command ? { command: event.command } : {}),
            ...(done ? { summary: event.summary, durationMs: event.durationMs, finishedAt: now, exitCode: event.exitCode } : {}),
          },
        }));
        activity.phase = done ? 'thinking' : 'tool';
        activity.activeToolName = done ? undefined : event.tool;
        break;
      }
      case 'approval.requested':
        turn.pendingApprovals = [{ id: event.approvalId, kind: event.kind, title: 'Codex', detail: event.summary, singleUse: true }];
        break;
      case 'approval.resolved':
        turn.pendingApprovals = turn.pendingApprovals?.filter(a => a.id !== event.approvalId);
        activity.phase = 'thinking';
        break;
      case 'status.update':
        activity.phase = event.phase;
        activity.label = event.label;
        activity.activeToolName = event.activeToolName;
        break;
      case 'plan.update':
        activity.plan = event.entries;
        break;
      case 'usage.update':
        activity.usage = event.usage;
        break;
      case 'turn.completed':
        result.modelDurationMs = event.modelDurationMs;
        break;
      case 'turn.failed':
        result.error = event.error;
        break;
      // Project records are authoritative. Never create a project grant from an untrusted client event.
      case 'artifact.upsert':
      case 'context.compacted':
        break;
    }
  }
  if (completed) {
    return { ...chat, localTurn: turn, messages, updatedAt: now, modelDurationMs: result.modelDurationMs,
      lastTurnUsage: activity.usage ?? chat.lastTurnUsage };
  }
  if (turn.pendingApprovals?.length) activity.phase = 'waiting_approval';
  result.state = turn.pendingApprovals?.length ? 'waiting' : 'running';
  return result;
}

export function settleLocalTurn(
  chat: SuperAgentChat, status: Exclude<LocalTurn['status'], 'running'>, error?: string, now = Date.now(),
): void {
  if (!chat.localTurn) return;
  chat.localTurn.status = status;
  delete chat.localTurn.pendingApprovals;
  chat.state = status === 'completed' ? 'idle' : status === 'stopped' ? 'cancelled' : 'failed';
  chat.error = status === 'interrupted' ? 'Local Codex disconnected. Send a message to continue.'
    : status === 'failed' ? error || chat.error || 'Local Codex failed.' : undefined;
  chat.errorCode = status === 'interrupted' ? 'INTERRUPTED' : undefined;
  chat.lastTurnDurationMs = Math.max(0, now - (chat.turnActivity?.startedAt ?? now));
  chat.lastTurnUsage = chat.turnActivity?.usage;
  chat.updatedAt = now;
  chat.turnActivity = undefined;
  for (const message of chat.messages) {
    if (message.status === 'streaming') message.status = 'completed';
    if (message.toolEvent?.status === 'running') message.toolEvent.status = 'failed';
  }
}
