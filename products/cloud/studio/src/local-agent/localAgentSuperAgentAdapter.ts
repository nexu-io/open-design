import type {
  SuperAgentChat,
  SuperAgentChatSummary,
  SuperAgentContextTag,
  SuperAgentTurnInput,
} from '../../../shared/super-agent';
import {
  abortDesktopLocalTurn,
  connectDesktopCloudMcp,
  createDesktopLocalSession,
  deleteDesktopLocalSession,
  getDesktopLocalAgentEpoch,
  getDesktopLocalAgentState,
  isDesktopLocalAgentAvailable,
  renameDesktopLocalSession,
  sendDesktopLocalTurn,
  type LocalAgentContextTag,
  type LocalAgentProviderId,
} from './desktopLocalAgentClient';
import {
  composeLocalAgentHandoffPrompt,
  isDesktopLocalRuntimeId,
  normalizeDesktopLocalProviderId,
  pickPreferredDesktopLocalEngine,
} from './desktopLocalAgentRuntime';
import {
  buildLocalMcpApprovalId,
  isLocalAgentChatId,
  isLocalMcpApprovalId,
  parseRecognizedStudioUrl,
  type PendingLocalMcpDraft,
} from './localAgentProjection';
import {
  applyOptimisticTurnStart,
  applyRenamedLocalSession,
  clearDeclinedCloudMcp,
  clearLocalActiveTurnForSession,
  clearPendingLocalMcpDraft,
  clearPendingRuntimeApproval,
  getLocalActiveTurn,
  getPendingLocalMcpDraft,
  getProjectedLocalChat,
  hasDeclinedCloudMcp,
  markDeclinedCloudMcp,
  prefetchLocalSession,
  reconcileLocalSession,
  refreshLocalSessionSummaries,
  removeLocalSessionFromStore,
  seedLocalSession,
  setLocalActiveArtifactId,
  setPendingLocalMcpDraft,
  subscribeLocalSessionChat,
} from './localAgentSessionStore';
import {
  trackLocalAgentTurnSend,
  trackLocalAgentTurnTerminal,
  trackLocalMcpApprovalDecide,
  trackLocalMcpApprovalResult,
  trackLocalMcpApprovalViewed,
} from './localAgentTracking';

export interface SuperAgentChatCapabilities {
  readonly transport: 'cloud' | 'local';
  readonly supportsFeedback: boolean;
  readonly supportsQueue: boolean;
  readonly supportsPin: boolean;
  readonly supportsCloudUpload: boolean;
  readonly supportsBrowserTools: boolean;
  readonly supportsExport: boolean;
  readonly supportsCompact: boolean;
  readonly supportsModelSwitchInPlace: boolean;
}

const CLOUD_CHAT_CAPABILITIES: SuperAgentChatCapabilities = {
  transport: 'cloud',
  supportsFeedback: true,
  supportsQueue: true,
  supportsPin: true,
  supportsCloudUpload: true,
  supportsBrowserTools: true,
  supportsExport: true,
  supportsCompact: true,
  supportsModelSwitchInPlace: true,
};

const LOCAL_CHAT_CAPABILITIES: SuperAgentChatCapabilities = {
  transport: 'local',
  supportsFeedback: false,
  supportsQueue: false,
  supportsPin: false,
  supportsCloudUpload: false,
  supportsBrowserTools: false,
  supportsExport: false,
  supportsCompact: false,
  supportsModelSwitchInPlace: false,
};

export function getChatCapabilities(
  chatId?: string | null,
  runtimeId?: string | null,
): SuperAgentChatCapabilities {
  if (isLocalAgentChatId(chatId) || isDesktopLocalRuntimeId(runtimeId)) {
    return LOCAL_CHAT_CAPABILITIES;
  }
  return CLOUD_CHAT_CAPABILITIES;
}

function assertDaemonConnected() {
  const { available, snapshot } = getDesktopLocalAgentState();
  if (!available || !snapshot) {
    throw Object.assign(new Error('Desktop Local Agent daemon is not connected.'), { status: 503 });
  }
  return snapshot;
}

function extractPiTextProviderConfigId(
  providerId: LocalAgentProviderId,
  model: string | undefined,
): string | undefined {
  if (providerId !== 'pi-byok' || !model) return undefined;
  const idx = model.indexOf(':');
  return idx > 0 ? model.slice(0, idx) : undefined;
}

function assertProviderReady(
  providerId: LocalAgentProviderId,
  snapshot: ReturnType<typeof assertDaemonConnected>,
): void {
  const info = snapshot.providers.find(p => p.id === providerId);
  if (!info || !info.installed || info.authStatus !== 'ready') {
    throw new Error('Configure or sign in to this Local Agent in Settings first.');
  }
}

function toLocalContextTags(
  tags: readonly SuperAgentContextTag[] | undefined,
): readonly LocalAgentContextTag[] | undefined {
  if (!tags?.length) return undefined;
  const out: LocalAgentContextTag[] = [];
  for (const tag of tags) {
    const label = tag.label?.trim();
    if (!label) continue;
    out.push({ kind: tag.kind, label: label.slice(0, 120) });
    if (out.length >= 24) break;
  }
  return out.length > 0 ? out : undefined;
}

function assertNoOtherLocalSessionRunning(sessionId: string): void {
  const active = getLocalActiveTurn();
  if (active && active.sessionId !== sessionId) {
    throw new Error('Another local agent task is currently running. Stop it before starting a new turn.');
  }
}

export async function listLocalChats(): Promise<SuperAgentChatSummary[]> {
  if (!isDesktopLocalAgentAvailable()) return [];
  return refreshLocalSessionSummaries();
}

export async function getLocalChat(
  id: string,
  options?: { fresh?: boolean },
): Promise<{ conversation: SuperAgentChat }> {
  assertDaemonConnected();
  if (!options?.fresh) {
    const cached = getProjectedLocalChat(id);
    if (cached) return { conversation: cached };
  }
  const conversation = await reconcileLocalSession(id);
  if (!conversation) {
    throw Object.assign(new Error(`Local session not found: ${id}`), { status: 404 });
  }
  return { conversation };
}

export function peekLocalChat(id: string): SuperAgentChat | undefined {
  return getProjectedLocalChat(id) ?? undefined;
}

export function prefetchLocalChat(id: string): void {
  prefetchLocalSession(id);
}

export async function createLocalChat(body: {
  title?: string;
  engine?: string;
  model?: string;
  turn?: SuperAgentTurnInput;
} = {}): Promise<{ conversation: SuperAgentChat }> {
  const snapshot = assertDaemonConnected();
  const fallback = pickPreferredDesktopLocalEngine(snapshot);
  const providerId = body.engine
    ? normalizeDesktopLocalProviderId(body.engine)
    : body.turn?.engine
      ? normalizeDesktopLocalProviderId(body.turn.engine)
      : fallback.providerId;
  const model = body.model ?? body.turn?.model ?? fallback.model;
  const textProviderConfigId = extractPiTextProviderConfigId(providerId, model);

  if (body.turn) {
    assertNoOtherLocalSessionRunning('__new__');
    assertProviderReady(providerId, snapshot);
  }

  const session = await createDesktopLocalSession({
    ...(body.title?.trim() ? { title: body.title.trim() } : {}),
    providerId,
    model,
    ...(textProviderConfigId ? { textProviderConfigId } : {}),
  });
  const seeded = seedLocalSession(session);
  if (!body.turn) {
    return { conversation: seeded };
  }
  return startLocalTurn(session.sessionId, body.turn);
}

export async function startLocalTurn(
  id: string,
  input: SuperAgentTurnInput,
): Promise<{ conversation: SuperAgentChat }> {
  const snapshot = assertDaemonConnected();
  assertNoOtherLocalSessionRunning(id);

  // Ensure session is loaded in store before dispatching.
  let current = getProjectedLocalChat(id);
  if (!current) {
    current = await reconcileLocalSession(id);
  }
  if (!current) {
    throw Object.assign(new Error(`Local session not found: ${id}`), { status: 404 });
  }
  if (current.state === 'running') {
    throw new Error('This local agent task is already running. Stop it before sending a follow-up.');
  }

  const providerId = normalizeDesktopLocalProviderId(input.engine ?? current.engine);
  assertProviderReady(providerId, snapshot);
  const model = input.model ?? current.model ?? 'default';
  const reasoning = input.reasoning && input.reasoning !== 'default' ? input.reasoning : undefined;
  const textProviderConfigId = extractPiTextProviderConfigId(providerId, model);

  const displayText = input.text.trim();
  const composedPrompt = composeLocalAgentHandoffPrompt(displayText, {
    hiddenInstructions: input.hiddenInstructions,
    contextTags: input.contextTags,
    attachments: input.attachments,
  });
  if (!composedPrompt) {
    throw new Error('Message content cannot be empty');
  }
  const localContextTags = toLocalContextTags(input.contextTags);

  // Gate first turn when OpenDesign Cloud MCP is disconnected so the user can authorize
  // inline via native ApprovalCard and seamlessly continue in the same conversation.
  if (!snapshot.cloudMcp.connected && !hasDeclinedCloudMcp(id)) {
    const draft: PendingLocalMcpDraft = {
      approvalId: buildLocalMcpApprovalId(id, input.requestId),
      sessionId: id,
      requestId: input.requestId,
      prompt: composedPrompt,
      displayText: displayText || composedPrompt,
      ...(localContextTags ? { contextTags: localContextTags } : {}),
      providerId,
      model,
      ...(reasoning ? { reasoning } : {}),
      ...(textProviderConfigId ? { textProviderConfigId } : {}),
      createdAtMs: Date.now(),
    };
    const waitingChat = setPendingLocalMcpDraft(draft);
    if (!waitingChat) {
      throw new Error(`Local session not found: ${id}`);
    }
    trackLocalMcpApprovalViewed(draft.approvalId);
    return { conversation: waitingChat };
  }

  const skipCloudMcp = hasDeclinedCloudMcp(id);
  const sent = await sendDesktopLocalTurn({
    sessionId: id,
    content: composedPrompt,
    displayText: displayText || composedPrompt,
    ...(localContextTags ? { contextTags: localContextTags } : {}),
    providerId,
    model,
    ...(reasoning ? { reasoning } : {}),
    ...(textProviderConfigId ? { textProviderConfigId } : {}),
    skipCloudMcp,
  });
  trackLocalAgentTurnSend(providerId);

  const optimistic = applyOptimisticTurnStart({
    sessionId: id,
    turnId: sent.turnId,
    userMessageId: sent.userMessageId,
    assistantMessageId: sent.assistantMessageId,
    content: composedPrompt,
    displayText: displayText || composedPrompt,
    contextTags: localContextTags,
    providerId,
    model,
  });
  if (optimistic) return { conversation: optimistic };
  const reconciled = await reconcileLocalSession(id);
  if (!reconciled) throw Object.assign(new Error(`Local session not found: ${id}`), { status: 404 });
  return { conversation: reconciled };
}

export async function approveLocalAction(
  id: string,
  approvalId: string,
  accepted: boolean,
): Promise<{ conversation: SuperAgentChat }> {
  const startEpoch = getDesktopLocalAgentEpoch();
  assertDaemonConnected();

  if (isLocalMcpApprovalId(approvalId)) {
    const draft = getPendingLocalMcpDraft(id);
    if (!draft || draft.approvalId !== approvalId) {
      const current = await reconcileLocalSession(id);
      if (!current) throw Object.assign(new Error(`Local session not found: ${id}`), { status: 404 });
      return { conversation: current };
    }

    if (accepted) {
      trackLocalMcpApprovalDecide('approve');
      let status;
      try {
        status = await connectDesktopCloudMcp();
      } catch (err) {
        trackLocalMcpApprovalResult('failure');
        throw err;
      }
      if (startEpoch !== getDesktopLocalAgentEpoch()) {
        throw new DOMException('Desktop Local Agent connection changed.', 'AbortError');
      }
      if (!status.connected) {
        trackLocalMcpApprovalResult('failure');
        throw new Error(status.lastError || 'Cloud MCP authorization failed');
      }
      trackLocalMcpApprovalResult('success');
      // Re-validate draft, provider readiness, and single-active-turn lock after OAuth returns.
      const freshDraft = getPendingLocalMcpDraft(id);
      if (!freshDraft || freshDraft.approvalId !== approvalId) {
        const current = await reconcileLocalSession(id);
        if (!current) throw Object.assign(new Error(`Local session not found: ${id}`), { status: 404 });
        return { conversation: current };
      }
      assertNoOtherLocalSessionRunning(id);
      const freshSnapshot = assertDaemonConnected();
      assertProviderReady(freshDraft.providerId, freshSnapshot);
      clearDeclinedCloudMcp(id);

      const sent = await sendDesktopLocalTurn({
        sessionId: id,
        content: freshDraft.prompt,
        displayText: freshDraft.displayText,
        ...(freshDraft.contextTags ? { contextTags: freshDraft.contextTags } : {}),
        providerId: freshDraft.providerId,
        model: freshDraft.model,
        ...(freshDraft.reasoning ? { reasoning: freshDraft.reasoning } : {}),
        ...(freshDraft.textProviderConfigId ? { textProviderConfigId: freshDraft.textProviderConfigId } : {}),
        skipCloudMcp: false,
      });
      trackLocalAgentTurnSend(freshDraft.providerId);
      clearPendingLocalMcpDraft(id);
      const optimistic = applyOptimisticTurnStart({
        sessionId: id,
        turnId: sent.turnId,
        userMessageId: sent.userMessageId,
        assistantMessageId: sent.assistantMessageId,
        content: freshDraft.prompt,
        displayText: freshDraft.displayText,
        contextTags: freshDraft.contextTags,
        providerId: freshDraft.providerId,
        model: freshDraft.model,
      });
      if (optimistic) return { conversation: optimistic };
      const reconciled = await reconcileLocalSession(id);
      if (!reconciled) throw Object.assign(new Error(`Local session not found: ${id}`), { status: 404 });
      return { conversation: reconciled };
    }

    // Declined -> continue locally without Cloud MCP, enforced daemon-side via skipCloudMcp=true.
    trackLocalMcpApprovalDecide('decline');
    assertNoOtherLocalSessionRunning(id);
    const freshSnapshot = assertDaemonConnected();
    assertProviderReady(draft.providerId, freshSnapshot);
    markDeclinedCloudMcp(id);

    const sent = await sendDesktopLocalTurn({
      sessionId: id,
      content: draft.prompt,
      displayText: draft.displayText,
      ...(draft.contextTags ? { contextTags: draft.contextTags } : {}),
      providerId: draft.providerId,
      model: draft.model,
      ...(draft.reasoning ? { reasoning: draft.reasoning } : {}),
      ...(draft.textProviderConfigId ? { textProviderConfigId: draft.textProviderConfigId } : {}),
      skipCloudMcp: true,
    });
    trackLocalAgentTurnSend(draft.providerId);
    clearPendingLocalMcpDraft(id);
    const optimistic = applyOptimisticTurnStart({
      sessionId: id,
      turnId: sent.turnId,
      userMessageId: sent.userMessageId,
      assistantMessageId: sent.assistantMessageId,
      content: draft.prompt,
      displayText: draft.displayText,
      contextTags: draft.contextTags,
      providerId: draft.providerId,
      model: draft.model,
    });
    if (optimistic) return { conversation: optimistic };
    const reconciled = await reconcileLocalSession(id);
    if (!reconciled) throw Object.assign(new Error(`Local session not found: ${id}`), { status: 404 });
    return { conversation: reconciled };
  }

  // Runtime spend / publish approval emitted by daemon.
  const runtimeApproval = clearPendingRuntimeApproval(id, approvalId);
  if (accepted && runtimeApproval?.url) {
    const safeStudio = parseRecognizedStudioUrl(runtimeApproval.url);
    if (safeStudio && typeof window !== 'undefined') {
      window.open(safeStudio.url, '_blank', 'noopener,noreferrer');
    }
  }
  const current = getProjectedLocalChat(id) ?? (await reconcileLocalSession(id));
  if (!current) throw Object.assign(new Error(`Local session not found: ${id}`), { status: 404 });
  return { conversation: current };
}

export async function stopLocalChat(id: string): Promise<{ conversation: SuperAgentChat }> {
  assertDaemonConnected();
  const active = getLocalActiveTurn();
  if ((!active || active.sessionId !== id) && getPendingLocalMcpDraft(id)) {
    const cleared = clearPendingLocalMcpDraft(id);
    if (cleared) return { conversation: cleared };
  }
  await abortDesktopLocalTurn({
    sessionId: id,
    ...(active?.sessionId === id ? { turnId: active.turnId } : {}),
  });
  if (active?.sessionId === id && active.messageId) {
    trackLocalAgentTurnTerminal(id, active.messageId, 'aborted');
  }
  clearLocalActiveTurnForSession(id);
  const reconciled = await reconcileLocalSession(id, { forceFresh: true });
  if (!reconciled) {
    throw Object.assign(new Error(`Local session not found: ${id}`), { status: 404 });
  }
  return { conversation: reconciled };
}

export async function updateLocalChat(
  id: string,
  patch: {
    title?: string;
    activeArtifactId?: string | null;
  },
): Promise<{ conversation: SuperAgentChat }> {
  assertDaemonConnected();
  if (patch.title !== undefined) {
    const renamed = await renameDesktopLocalSession(id, patch.title);
    if (!renamed) {
      throw Object.assign(new Error(`Local session not found: ${id}`), { status: 404 });
    }
    const updated = applyRenamedLocalSession(renamed);
    if (updated) return { conversation: updated };
  }
  if (patch.activeArtifactId !== undefined) {
    const updated = setLocalActiveArtifactId(id, patch.activeArtifactId);
    if (updated) return { conversation: updated };
  }
  const current = getProjectedLocalChat(id) ?? (await reconcileLocalSession(id));
  if (!current) {
    throw Object.assign(new Error(`Local session not found: ${id}`), { status: 404 });
  }
  return { conversation: current };
}

export async function deleteLocalChat(id: string): Promise<{ deleted: boolean }> {
  assertDaemonConnected();
  await deleteDesktopLocalSession(id);
  removeLocalSessionFromStore(id);
  return { deleted: true };
}

export function subscribeLocalChat(
  id: string,
  onChat: (chat: SuperAgentChat) => void,
  onError?: () => void,
): () => void {
  return subscribeLocalSessionChat(id, onChat, onError);
}
