import type { AgentExecutionMode, AgentPermissionMode, AgentSession, AgentTaskSummary } from './types.ts';

export interface CreateSessionInput {
  textOnlyTarget?: string;
  returnSessionId?: string;
  id?: string;
  title?: string;
  agentId?: string;
  modelId?: string;
  reasoning?: string;
  mode?: AgentExecutionMode;
  permissionMode?: AgentPermissionMode;
  canvasId?: string;
}

export interface UpdateAgentSessionPatch {
  localDraft?: AgentSession['localDraft'] | null;
  title?: string;
  pinned?: boolean;
  agentId?: string;
  modelId?: string;
  reasoning?: string;
  mode?: AgentExecutionMode;
  permissionMode?: AgentPermissionMode;
}

// Failed first requests are visible for retry, but never authorize forwarding a legacy transcript.
export function hasTextHistory(session: AgentSession): boolean {
  return !!session.compactedSummary || session.messages.some(m =>
    m.role === 'assistant' || (m.role === 'user' && !m.omitFromContext));
}

export function summarizeAgentSession(session: AgentSession, projectName?: string): AgentTaskSummary {
  const visibleMessages = session.messages.filter((m) => m.role !== 'tool' && m.role !== 'reasoning');
  // The completed turn is the assistant reply. A later unanswered request is a new result.
  const lastTurnId = visibleMessages.findLast(m => m.role === 'assistant' || m.role === 'user')?.id
    ?? visibleMessages.at(-1)?.id;
  return {
    id: session.id,
    projectId: session.projectId,
    ...(projectName ? { projectName } : {}),
    ...(session.canvasId ? { canvasId: session.canvasId } : {}),
    title: session.title,
    ...(session.pinned ? { pinned: true } : {}),
    agentId: session.agentId,
    modelId: session.modelId,
    ...(session.reasoning ? { reasoning: session.reasoning } : {}),
    state: session.state ?? 'idle',
    messageCount: visibleMessages.length,
    ...(session.queuedMessages?.length ? { queuedCount: session.queuedMessages.length } : {}),
    ...(lastTurnId ? { lastTurnId } : {}),
    ...(lastTurnId && session.readTurnId === lastTurnId ? { readTurnId: lastTurnId } : {}),
    ...(session.turnActivity?.label ? { activeLabel: session.turnActivity.label } : {}),
    updatedAt: session.updatedAt,
    createdAt: session.createdAt,
  };
}

/**
 * Legacy sessions created before canvas binding persisted `canvasId: undefined`.
 * Attach them only to `'canvas-1'` while `'canvas-1'` still exists, so newly created
 * canvases (e.g. Canvas 2) never adopt unbound history even if `'canvas-1'` is deleted.
 */
export function resolveLegacyCanvasId(
  canvases?: ReadonlyArray<{ id: string }>,
): string | undefined {
  return canvases?.some((c) => c.id === 'canvas-1') ? 'canvas-1' : undefined;
}

export function sessionBelongsToCanvas(
  session: Pick<AgentSession, 'canvasId'>,
  targetCanvasId: string | null | undefined,
  legacyCanvasId?: string,
): boolean {
  const target = targetCanvasId?.trim();
  if (!target) return false;
  const bound = session.canvasId?.trim();
  if (bound) return bound === target;
  return Boolean(legacyCanvasId && target === legacyCanvasId);
}

/**
 * Guards store updates against out-of-order HTTP/SSE session snapshots without
 * blocking legitimate same-millisecond idle/failed -> running transitions.
 */
export function isSessionSnapshotStale(
  existing: Pick<AgentSession, 'updatedAt' | 'messages' | 'state' | 'turnActivity'> | undefined,
  incoming: Pick<AgentSession, 'updatedAt' | 'messages' | 'state' | 'turnActivity'>,
): boolean {
  if (!existing) return false;
  const existingTs = new Date(existing.updatedAt).getTime();
  const incomingTs = new Date(incoming.updatedAt).getTime();
  if (Number.isFinite(existingTs) && Number.isFinite(incomingTs)) {
    if (incomingTs < existingTs) return true;
    if (incomingTs > existingTs) return false;
  }
  if (incoming.messages.length < existing.messages.length) return true;
  if (incoming.messages.length > existing.messages.length) return false;

  const existingLast = existing.messages.at(-1);
  const incomingLast = incoming.messages.at(-1);
  if (existingLast && incomingLast && existingLast.id === incomingLast.id) {
    if (existingLast.role === 'assistant' && !existingLast.streaming && Boolean(incomingLast.streaming)) {
      return true;
    }
    if (
      existing.state !== 'running' &&
      incoming.state === 'running' &&
      Boolean(incoming.turnActivity) &&
      !existing.turnActivity
    ) {
      return true;
    }
  }
  return false;
}
