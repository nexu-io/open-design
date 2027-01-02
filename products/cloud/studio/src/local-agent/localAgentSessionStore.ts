import type { SuperAgentChat, SuperAgentChatSummary } from '../../../shared/super-agent';
import {
  fetchDesktopLocalMediaBlobUrl,
  getDesktopLocalAgentEpoch,
  getDesktopLocalAgentState,
  getDesktopLocalSession,
  isDesktopLocalAgentAvailable,
  listDesktopLocalSessions,
  subscribeDesktopLocalAgentEpoch,
  subscribeDesktopLocalAgentEvents,
  subscribeDesktopLocalAgentReconnect,
  subscribeDesktopLocalAgentState,
  type LocalAgentActiveTurnSummary,
  type LocalAgentArtifact,
  type LocalAgentMessage,
  type LocalAgentSession,
  type LocalAgentSessionDetail,
  type LocalAgentToolCall,
  type NormalizedAgentEvent,
} from './desktopLocalAgentClient';
import {
  extractLocalMediaRelativePath,
  localSessionDetailToSuperAgentChat,
  localSessionToChatSummary,
  parseRecognizedStudioUrl,
  type PendingLocalMcpDraft,
  type PendingLocalRuntimeApproval,
} from './localAgentProjection';
import { trackLocalAgentTurnTerminal } from './localAgentTracking';

const MAX_BLOB_CACHE_ENTRIES = 48;

interface CachedBlobEntry {
  readonly key: string;
  readonly sessionId: string;
  readonly artifactId: string;
  readonly url: string;
}

const sessionsById = new Map<string, LocalAgentSession>();
const detailsById = new Map<string, LocalAgentSessionDetail>();
const terminalMessages = new Map<string, LocalAgentMessage>();
const updatedAtBySession = new Map<string, number>();
const activeArtifactIdBySession = new Map<string, string>();
const pendingMcpDrafts = new Map<string, PendingLocalMcpDraft>();
const pendingRuntimeApprovals = new Map<string, PendingLocalRuntimeApproval[]>();
const declinedMcpSessions = new Set<string>();
const inflightDetails = new Map<string, Promise<LocalAgentSessionDetail | null>>();
const reconcileGenBySession = new Map<string, number>();

const blobCache = new Map<string, CachedBlobEntry>();
const blobUrlByArtifactId = new Map<string, string>();
const inflightBlobs = new Set<string>();

let activeTurn: LocalAgentActiveTurnSummary | null = null;
let lastKnownEpoch = getDesktopLocalAgentEpoch();
let lastBootstrapVersion = -1;
let cachedSummaries: SuperAgentChatSummary[] = [];
let summariesDirty = true;

const summaryListeners = new Set<() => void>();
const chatListeners = new Map<string, Set<(chat: SuperAgentChat) => void>>();
const chatErrorListeners = new Map<string, Set<() => void>>();

let unsubscribeEvents: (() => void) | null = null;
let unsubscribeReconnect: (() => void) | null = null;
let coreListenersBound = false;

function terminalKey(sessionId: string, messageId: string): string {
  return `${sessionId}:${messageId}`;
}

function bumpUpdatedAt(sessionId: string, floorMs: number): number {
  const prev = updatedAtBySession.get(sessionId) ?? 0;
  const next = Math.max(prev + 1, floorMs, Date.now());
  updatedAtBySession.set(sessionId, next);
  return next;
}

function revokeBlobEntry(entry: CachedBlobEntry): void {
  try {
    URL.revokeObjectURL(entry.url);
  } catch {
    // fail-open: ignore already revoked or test-environment URLs
  }
  if (blobUrlByArtifactId.get(entry.artifactId) === entry.url) {
    blobUrlByArtifactId.delete(entry.artifactId);
  }
}

function revokeAllBlobs(): void {
  for (const entry of blobCache.values()) {
    revokeBlobEntry(entry);
  }
  blobCache.clear();
  blobUrlByArtifactId.clear();
  inflightBlobs.clear();
}

export function revokeLocalSessionBlobs(sessionId: string): void {
  for (const [key, entry] of blobCache) {
    if (entry.sessionId === sessionId) {
      revokeBlobEntry(entry);
      blobCache.delete(key);
    }
  }
}

function scheduleBlobHydration(sessionId: string, artifacts: readonly LocalAgentArtifact[] | undefined): void {
  if (!artifacts?.length || !isDesktopLocalAgentAvailable()) return;
  const epoch = getDesktopLocalAgentEpoch();
  for (const art of artifacts) {
    if (art.kind !== 'image' && art.kind !== 'video' && art.kind !== 'audio') continue;
    if (blobUrlByArtifactId.has(art.id)) continue;
    const relPath = extractLocalMediaRelativePath(art.localPath, sessionId);
    if (!relPath) continue;
    const cacheKey = `${String(epoch)}:${sessionId}:${relPath}`;
    const existing = blobCache.get(cacheKey);
    if (existing) {
      // Refresh LRU order
      blobCache.delete(cacheKey);
      blobCache.set(cacheKey, existing);
      blobUrlByArtifactId.set(art.id, existing.url);
      continue;
    }
    if (inflightBlobs.has(cacheKey)) continue;
    inflightBlobs.add(cacheKey);

    void fetchDesktopLocalMediaBlobUrl(relPath, epoch)
      .then(url => {
        inflightBlobs.delete(cacheKey);
        if (!url) return;
        if (epoch !== getDesktopLocalAgentEpoch() || !sessionsById.has(sessionId)) {
          try {
            URL.revokeObjectURL(url);
          } catch {
            // fail-open: discard stale blob URL
          }
          return;
        }
        const entry: CachedBlobEntry = { key: cacheKey, sessionId, artifactId: art.id, url };
        blobCache.set(cacheKey, entry);
        blobUrlByArtifactId.set(art.id, url);
        while (blobCache.size > MAX_BLOB_CACHE_ENTRIES) {
          const oldest = blobCache.values().next().value;
          if (!oldest) break;
          blobCache.delete(oldest.key);
          revokeBlobEntry(oldest);
        }
        bumpUpdatedAt(sessionId, Date.now());
        emitChatUpdate(sessionId);
      })
      .catch(() => {
        inflightBlobs.delete(cacheKey);
      });
  }
}

function hydrateDetailMediaBlobs(detail: LocalAgentSessionDetail): void {
  for (const msg of detail.messages) {
    if (msg.artifacts?.length) {
      scheduleBlobHydration(detail.session.sessionId, msg.artifacts);
    }
  }
}

function isMessageTerminal(msg: LocalAgentMessage | undefined): boolean {
  return msg !== undefined && msg.status !== 'streaming';
}

function pickRicherStreamingMessage(
  prev: LocalAgentMessage,
  incoming: LocalAgentMessage,
): LocalAgentMessage {
  const prevTools = prev.toolCalls ?? [];
  const nextTools = incoming.toolCalls ?? [];
  const mergedTools = nextTools.length >= prevTools.length ? nextTools : prevTools;
  const prevArtifacts = prev.artifacts ?? [];
  const nextArtifacts = incoming.artifacts ?? [];
  const mergedArtifacts = nextArtifacts.length >= prevArtifacts.length ? nextArtifacts : prevArtifacts;
  const content = incoming.content.length >= prev.content.length ? incoming.content : prev.content;
  const reasoning = (incoming.reasoning?.length ?? 0) >= (prev.reasoning?.length ?? 0)
    ? incoming.reasoning
    : prev.reasoning;

  return {
    ...incoming,
    content,
    ...(reasoning ? { reasoning } : {}),
    ...(mergedTools.length > 0 ? { toolCalls: mergedTools } : {}),
    ...(mergedArtifacts.length > 0 ? { artifacts: mergedArtifacts } : {}),
  };
}

/**
 * Merges an incoming GET snapshot with local state while guaranteeing monotonic
 * terminal convergence: once a message hits `completed`/`failed`/`aborted`, a late
 * `streaming` GET response can never revert it back to running.
 */
function mergeSessionDetailMonotonic(
  prev: LocalAgentSessionDetail | undefined,
  incoming: LocalAgentSessionDetail,
): { readonly detail: LocalAgentSessionDetail; readonly changed: boolean } {
  const sessionId = incoming.session.sessionId;
  const prevById = new Map((prev?.messages ?? []).map(m => [m.messageId, m]));
  const mergedMessages: LocalAgentMessage[] = [];
  const seenIds = new Set<string>();

  for (const msg of incoming.messages) {
    seenIds.add(msg.messageId);
    const key = terminalKey(sessionId, msg.messageId);
    const knownTerminal = terminalMessages.get(key);
    const prevMsg = prevById.get(msg.messageId);

    if (knownTerminal) {
      if (msg.status === 'streaming') {
        // Reject stale streaming GET after SSE terminal event.
        mergedMessages.push(knownTerminal);
      } else {
        // Incoming terminal snapshot from DB may carry richer persisted fields; accept & lock it.
        const richer: LocalAgentMessage = {
          ...knownTerminal,
          ...msg,
          content: msg.content.length >= knownTerminal.content.length ? msg.content : knownTerminal.content,
          ...(msg.toolCalls?.length ? { toolCalls: msg.toolCalls } : knownTerminal.toolCalls?.length ? { toolCalls: knownTerminal.toolCalls } : {}),
          ...(msg.artifacts?.length ? { artifacts: msg.artifacts } : knownTerminal.artifacts?.length ? { artifacts: knownTerminal.artifacts } : {}),
        };
        terminalMessages.set(key, richer);
        mergedMessages.push(richer);
      }
      continue;
    }

    if (isMessageTerminal(msg)) {
      terminalMessages.set(key, msg);
      mergedMessages.push(msg);
      continue;
    }

    if (prevMsg && isMessageTerminal(prevMsg)) {
      terminalMessages.set(key, prevMsg);
      mergedMessages.push(prevMsg);
      continue;
    }

    mergedMessages.push(prevMsg ? pickRicherStreamingMessage(prevMsg, msg) : msg);
  }

  // Keep any newer in-memory messages not yet visible in a slightly older GET snapshot.
  if (prev) {
    const latestIncomingAt = incoming.messages.reduce((max, m) => Math.max(max, m.createdAtMs), 0);
    for (const prevMsg of prev.messages) {
      if (!seenIds.has(prevMsg.messageId) && prevMsg.createdAtMs > latestIncomingAt) {
        mergedMessages.push(prevMsg);
      }
    }
  }

  const lastAssistant = [...mergedMessages].reverse().find(m => m.role === 'assistant');
  if (activeTurn?.sessionId === sessionId) {
    const trackedMsg = mergedMessages.find(m => m.messageId === activeTurn!.messageId);
    if (trackedMsg && isMessageTerminal(trackedMsg)) {
      activeTurn = null;
      trackLocalAgentTurnTerminal(sessionId, trackedMsg.messageId, trackedMsg.status);
    } else if (!trackedMsg && incoming.session.state && incoming.session.state !== 'running') {
      activeTurn = null;
    }
  }
  const mergedState: LocalAgentSession['state'] =
    activeTurn?.sessionId === sessionId
      ? 'running'
      : lastAssistant?.status === 'streaming'
        ? 'running'
        : lastAssistant?.status === 'failed'
          ? 'failed'
          : lastAssistant?.status === 'aborted'
            ? 'cancelled'
            : 'idle';

  const mergedSession: LocalAgentSession = {
    ...incoming.session,
    state: mergedState,
    messageCount: mergedMessages.length,
    ...(mergedMessages.length > 0
      ? { lastTurnId: activeTurn?.sessionId === sessionId ? activeTurn.turnId : mergedMessages[mergedMessages.length - 1]!.messageId }
      : {}),
  };

  const nextDetail: LocalAgentSessionDetail = {
    session: mergedSession,
    messages: mergedMessages,
  };
  const changed = !prev || JSON.stringify(prev) !== JSON.stringify(nextDetail);
  return { detail: nextDetail, changed };
}

function rebuildSummarySnapshot(): void {
  const list: SuperAgentChatSummary[] = [];
  for (const session of sessionsById.values()) {
    const detail = detailsById.get(session.sessionId);
    const hasPendingApproval =
      pendingMcpDrafts.has(session.sessionId)
      || (pendingRuntimeApprovals.get(session.sessionId)?.length ?? 0) > 0;
    const artifactCount = detail
      ? detail.messages.reduce((acc, m) => acc + (m.artifacts?.length ?? 0), 0)
      : 0;
    list.push(
      localSessionToChatSummary(detail?.session ?? session, {
        activeTurn,
        hasPendingApproval,
        artifactCount,
        updatedAtOverride: updatedAtBySession.get(session.sessionId),
      }),
    );
  }
  list.sort((a, b) => b.updatedAt - a.updatedAt);
  cachedSummaries = list;
  summariesDirty = false;
}

function emitSummaryUpdate(): void {
  summariesDirty = true;
  rebuildSummarySnapshot();
  for (const listener of summaryListeners) {
    try {
      listener();
    } catch {
      // fail-open: isolate summary subscriber errors
    }
  }
}

export function getProjectedLocalChat(sessionId: string): SuperAgentChat | null {
  const detail = detailsById.get(sessionId);
  if (!detail) return null;
  return localSessionDetailToSuperAgentChat(detail, {
    activeTurn,
    pendingMcpDraft: pendingMcpDrafts.get(sessionId) ?? null,
    pendingRuntimeApprovals: pendingRuntimeApprovals.get(sessionId),
    blobUrlsByArtifactId: blobUrlByArtifactId,
    activeArtifactId: activeArtifactIdBySession.get(sessionId),
    updatedAtOverride: updatedAtBySession.get(sessionId),
  });
}

function emitChatUpdate(sessionId: string): void {
  const listeners = chatListeners.get(sessionId);
  if (!listeners?.size) return;
  const projected = getProjectedLocalChat(sessionId);
  if (!projected) return;
  for (const listener of listeners) {
    try {
      listener(projected);
    } catch {
      // fail-open: isolate chat subscriber errors
    }
  }
}

function ensureStreamingAssistantMessage(
  sessionId: string,
  messageId: string,
  providerId?: LocalAgentSession['providerId'],
): LocalAgentSessionDetail | null {
  let detail = detailsById.get(sessionId);
  const existingSession = detail?.session ?? sessionsById.get(sessionId);
  if (!existingSession) return null;
  if (!detail) {
    detail = { session: existingSession, messages: [] };
  }
  const hasMsg = detail.messages.some(m => m.messageId === messageId);
  if (hasMsg) return detail;
  const now = Date.now();
  const nextDetail: LocalAgentSessionDetail = {
    session: {
      ...detail.session,
      ...(providerId ? { providerId } : {}),
      state: 'running',
      updatedAtMs: Math.max(detail.session.updatedAtMs, now),
    },
    messages: [
      ...detail.messages,
      {
        messageId,
        sessionId,
        role: 'assistant',
        content: '',
        status: 'streaming',
        createdAtMs: now,
      },
    ],
  };
  detailsById.set(sessionId, nextDetail);
  sessionsById.set(sessionId, nextDetail.session);
  return nextDetail;
}

function updateStreamingMessage(
  sessionId: string,
  messageId: string,
  updater: (msg: LocalAgentMessage) => LocalAgentMessage,
): boolean {
  if (terminalMessages.has(terminalKey(sessionId, messageId))) {
    return false;
  }
  const detail = ensureStreamingAssistantMessage(sessionId, messageId);
  if (!detail) return false;
  let mutated = false;
  const nextMessages = detail.messages.map(msg => {
    if (msg.messageId !== messageId) return msg;
    if (msg.status !== 'streaming') {
      terminalMessages.set(terminalKey(sessionId, messageId), msg);
      return msg;
    }
    mutated = true;
    return updater(msg);
  });
  if (!mutated) return false;
  const nextDetail: LocalAgentSessionDetail = {
    session: detail.session,
    messages: nextMessages,
  };
  detailsById.set(sessionId, nextDetail);
  return true;
}

function finalizeToolsOnMessage(
  toolCalls: readonly LocalAgentToolCall[] | undefined,
  terminalStatus: 'completed' | 'failed',
  nowMs: number,
): readonly LocalAgentToolCall[] | undefined {
  if (!toolCalls?.length) return toolCalls;
  return toolCalls.map(tc =>
    tc.status === 'running'
      ? { ...tc, status: terminalStatus, finishedAtMs: tc.finishedAtMs ?? nowMs }
      : tc,
  );
}

function handleAgentEvent(event: NormalizedAgentEvent): void {
  const { sessionId } = event;
  const now = Date.now();

  if (event.type === 'turn.started') {
    activeTurn = {
      sessionId,
      turnId: event.turnId,
      messageId: event.messageId,
      phase: 'running',
    };
    const detail = ensureStreamingAssistantMessage(sessionId, event.messageId, event.providerId);
    if (detail) {
      const updatedSession: LocalAgentSession = {
        ...detail.session,
        providerId: event.providerId,
        ...(event.providerThreadId ? { providerThreadId: event.providerThreadId } : {}),
        state: 'running',
        lastTurnId: event.turnId,
        updatedAtMs: Math.max(detail.session.updatedAtMs, now),
      };
      detailsById.set(sessionId, { ...detail, session: updatedSession });
      sessionsById.set(sessionId, updatedSession);
    } else if (sessionsById.has(sessionId)) {
      const s = sessionsById.get(sessionId)!;
      sessionsById.set(sessionId, { ...s, state: 'running', lastTurnId: event.turnId, updatedAtMs: Math.max(s.updatedAtMs, now) });
    }
    bumpUpdatedAt(sessionId, now);
    emitChatUpdate(sessionId);
    emitSummaryUpdate();
    return;
  }

  if (event.type === 'text.delta') {
    if (updateStreamingMessage(sessionId, event.messageId, msg => ({ ...msg, content: msg.content + event.delta }))) {
      bumpUpdatedAt(sessionId, now);
      emitChatUpdate(sessionId);
    }
    return;
  }

  if (event.type === 'reasoning.delta') {
    if (updateStreamingMessage(sessionId, event.messageId, msg => ({ ...msg, reasoning: (msg.reasoning ?? '') + event.delta }))) {
      bumpUpdatedAt(sessionId, now);
      emitChatUpdate(sessionId);
    }
    return;
  }

  if (event.type === 'tool.started') {
    const startedAtMs = event.startedAtMs ?? now;
    const changed = updateStreamingMessage(sessionId, event.messageId, msg => {
      const prevTools = [...(msg.toolCalls ?? [])];
      const idx = prevTools.findIndex(tc => tc.callId === event.callId);
      const nextTool: LocalAgentToolCall = {
        callId: event.callId,
        name: event.name,
        ...(event.category ? { category: event.category } : {}),
        ...(event.command ? { command: event.command } : {}),
        ...(event.argsSummary ? { argsSummary: event.argsSummary } : {}),
        status: 'running',
        ...(event.route ? { route: event.route } : {}),
        ...(event.providerId ? { providerId: event.providerId } : {}),
        startedAtMs,
      };
      if (idx === -1) prevTools.push(nextTool);
      else prevTools[idx] = { ...prevTools[idx]!, ...nextTool };
      return { ...msg, toolCalls: prevTools };
    });
    if (changed) {
      bumpUpdatedAt(sessionId, now);
      emitChatUpdate(sessionId);
    }
    return;
  }

  if (event.type === 'tool.completed') {
    const finishedAtMs = event.finishedAtMs ?? now;
    const changed = updateStreamingMessage(sessionId, event.messageId, msg => {
      const prevTools = [...(msg.toolCalls ?? [])];
      const idx = prevTools.findIndex(tc => tc.callId === event.callId);
      const status: LocalAgentToolCall['status'] = event.ok ? 'completed' : 'failed';
      if (idx === -1) {
        prevTools.push({
          callId: event.callId,
          name: event.name ?? 'tool',
          ...(event.category ? { category: event.category } : {}),
          ...(event.command ? { command: event.command } : {}),
          ...(event.exitCode !== undefined ? { exitCode: event.exitCode } : {}),
          status,
          ...(event.summary ? { resultSummary: event.summary } : {}),
          ...(event.route ? { route: event.route } : {}),
          ...(event.providerId ? { providerId: event.providerId } : {}),
          ...(event.studioUrl ? { studioUrl: event.studioUrl } : {}),
          finishedAtMs,
        });
      } else {
        const cur = prevTools[idx]!;
        prevTools[idx] = {
          ...cur,
          name: event.name ?? cur.name,
          category: event.category ?? cur.category,
          command: event.command ?? cur.command,
          exitCode: event.exitCode ?? cur.exitCode,
          status,
          resultSummary: event.summary ?? cur.resultSummary,
          route: event.route ?? cur.route,
          providerId: event.providerId ?? cur.providerId,
          studioUrl: event.studioUrl ?? cur.studioUrl,
          finishedAtMs,
        };
      }
      const prevArtifacts = [...(msg.artifacts ?? [])];
      if (event.artifact && !prevArtifacts.some(a => a.id === event.artifact!.id)) {
        prevArtifacts.push(event.artifact);
      }
      return {
        ...msg,
        toolCalls: prevTools,
        ...(prevArtifacts.length > 0 ? { artifacts: prevArtifacts } : {}),
      };
    });
    if (event.artifact) {
      scheduleBlobHydration(sessionId, [event.artifact]);
    }
    if (changed) {
      bumpUpdatedAt(sessionId, now);
      emitChatUpdate(sessionId);
    }
    return;
  }

  if (event.type === 'preview.ready') {
    const recognized = parseRecognizedStudioUrl(event.studioUrl);
    if (!recognized) return;
    const artifact: LocalAgentArtifact = {
      id: `studio:${event.studio}:${event.projectId}`,
      kind: 'studio',
      title: event.title || `${event.studio.toUpperCase()} Studio`,
      studio: event.studio,
      projectId: event.projectId,
      studioUrl: recognized.url,
      route: 'cloud-mcp',
    };
    const detail = detailsById.get(sessionId);
    if (detail) {
      const targetMsg = [...detail.messages].reverse().find(m => m.role === 'assistant');
      if (targetMsg) {
        const prevArtifacts = [...(targetMsg.artifacts ?? [])];
        if (!prevArtifacts.some(a => a.id === artifact.id)) {
          prevArtifacts.push(artifact);
          const nextMessages = detail.messages.map(m =>
            m.messageId === targetMsg.messageId ? { ...m, artifacts: prevArtifacts } : m,
          );
          detailsById.set(sessionId, { ...detail, messages: nextMessages });
        }
      }
    }
    activeArtifactIdBySession.set(sessionId, artifact.id);
    bumpUpdatedAt(sessionId, now);
    emitChatUpdate(sessionId);
    emitSummaryUpdate();
    return;
  }

  if (event.type === 'approval.requested') {
    const existing = pendingRuntimeApprovals.get(sessionId) ?? [];
    if (!existing.some(item => item.approvalId === event.approvalId)) {
      pendingRuntimeApprovals.set(sessionId, [
        ...existing,
        {
          approvalId: event.approvalId,
          sessionId,
          turnId: event.turnId,
          kind: event.kind,
          ...(event.url ? { url: event.url } : {}),
          detail: event.detail,
          createdAtMs: now,
        },
      ]);
      if (activeTurn?.sessionId === sessionId) {
        activeTurn = { ...activeTurn, phase: 'awaiting_approval' };
      }
      bumpUpdatedAt(sessionId, now);
      emitChatUpdate(sessionId);
      emitSummaryUpdate();
    }
    return;
  }

  if (event.type === 'turn.completed' || event.type === 'turn.failed') {
    const aborted = event.type === 'turn.failed' && event.code === 'ABORTED';
    const nextMsgStatus: LocalAgentMessage['status'] =
      event.type === 'turn.completed' ? 'completed' : aborted ? 'aborted' : 'failed';
    const nextSessionState: LocalAgentSession['state'] =
      event.type === 'turn.completed' ? 'idle' : aborted ? 'cancelled' : 'failed';

    if (activeTurn?.sessionId === sessionId && activeTurn.turnId === event.turnId) {
      activeTurn = null;
    }
    pendingRuntimeApprovals.delete(sessionId);
    trackLocalAgentTurnTerminal(sessionId, event.messageId, nextMsgStatus);

    const detail = detailsById.get(sessionId);
    if (detail) {
      let found = false;
      const nextMessages = detail.messages.map(msg => {
        if (msg.messageId !== event.messageId) return msg;
        found = true;
        const finalized: LocalAgentMessage = {
          ...msg,
          status: nextMsgStatus,
          createdAtMs: Math.max(msg.createdAtMs, now),
          ...(msg.toolCalls
            ? { toolCalls: finalizeToolsOnMessage(msg.toolCalls, event.type === 'turn.completed' ? 'completed' : 'failed', now) }
            : {}),
          ...(event.type === 'turn.failed' ? { errorMessage: event.message } : {}),
        };
        terminalMessages.set(terminalKey(sessionId, event.messageId), finalized);
        return finalized;
      });
      if (!found) {
        const synthesized: LocalAgentMessage = {
          messageId: event.messageId,
          sessionId,
          role: 'assistant',
          content: '',
          status: nextMsgStatus,
          ...(event.type === 'turn.failed' ? { errorMessage: event.message } : {}),
          createdAtMs: now,
        };
        terminalMessages.set(terminalKey(sessionId, event.messageId), synthesized);
        nextMessages.push(synthesized);
      }
      const nextSession: LocalAgentSession = {
        ...detail.session,
        state: nextSessionState,
        messageCount: nextMessages.length,
        lastTurnId: event.messageId,
        updatedAtMs: Math.max(detail.session.updatedAtMs, now),
      };
      detailsById.set(sessionId, { session: nextSession, messages: nextMessages });
      sessionsById.set(sessionId, nextSession);
    } else if (sessionsById.has(sessionId)) {
      const s = sessionsById.get(sessionId)!;
      sessionsById.set(sessionId, { ...s, state: nextSessionState, lastTurnId: event.messageId, updatedAtMs: Math.max(s.updatedAtMs, now) });
    }

    bumpUpdatedAt(sessionId, now);
    emitChatUpdate(sessionId);
    emitSummaryUpdate();
    // Reconcile persisted DB fields (e.g. providerThreadId / final artifacts); forceFresh bypasses any pre-terminal GET.
    void reconcileLocalSession(sessionId, { forceFresh: true }).catch(() => {
      // fail-open: post-terminal DB reconciliation is best-effort while SSE already converged UI state
    });
  }
}

function syncFromBootstrapSnapshot(): void {
  const { available, snapshot, bootstrapVersion } = getDesktopLocalAgentState();
  if (!available || !snapshot) return;

  const nextBootstrapVersion = bootstrapVersion ?? 0;
  if (nextBootstrapVersion !== lastBootstrapVersion) {
    lastBootstrapVersion = nextBootstrapVersion;
    const incomingActive = snapshot.activeTurn ?? null;
    if (
      incomingActive
      && !terminalMessages.has(terminalKey(incomingActive.sessionId, incomingActive.messageId))
    ) {
      activeTurn = incomingActive;
    } else {
      activeTurn = null;
    }
  }
  if (snapshot.cloudMcp.connected) {
    declinedMcpSessions.clear();
  }

  const incomingIds = new Set<string>();
  for (const session of snapshot.sessions) {
    incomingIds.add(session.sessionId);
    const prev = sessionsById.get(session.sessionId);
    const terminalLastMsg = session.lastTurnId
      ? terminalMessages.get(terminalKey(session.sessionId, session.lastTurnId))
      : undefined;
    const mergedState: LocalAgentSession['state'] =
      activeTurn?.sessionId === session.sessionId
        ? 'running'
        : terminalLastMsg
          ? (terminalLastMsg.status === 'failed'
              ? 'failed'
              : terminalLastMsg.status === 'aborted'
                ? 'cancelled'
                : 'idle')
          : session.state;
    sessionsById.set(session.sessionId, {
      ...prev,
      ...session,
      ...(mergedState ? { state: mergedState } : {}),
    });
  }
  for (const existingId of sessionsById.keys()) {
    if (!incomingIds.has(existingId)) {
      sessionsById.delete(existingId);
      detailsById.delete(existingId);
      pendingMcpDrafts.delete(existingId);
      pendingRuntimeApprovals.delete(existingId);
      revokeLocalSessionBlobs(existingId);
    }
  }
  emitSummaryUpdate();
}

function clearAllForEpoch(nextEpoch: number): void {
  lastKnownEpoch = nextEpoch;
  lastBootstrapVersion = -1;
  revokeAllBlobs();
  sessionsById.clear();
  detailsById.clear();
  terminalMessages.clear();
  updatedAtBySession.clear();
  activeArtifactIdBySession.clear();
  pendingMcpDrafts.clear();
  pendingRuntimeApprovals.clear();
  declinedMcpSessions.clear();
  inflightDetails.clear();
  reconcileGenBySession.clear();
  activeTurn = null;
  emitSummaryUpdate();
  for (const [sessionId, listeners] of chatErrorListeners) {
    if (!detailsById.has(sessionId)) {
      for (const onError of listeners) {
        try {
          onError();
        } catch {
          // fail-open: isolate subscriber error callbacks
        }
      }
    }
  }
}

function ensureSharedSubscriptions(): void {
  if (!coreListenersBound) {
    coreListenersBound = true;
    subscribeDesktopLocalAgentEpoch(nextEpoch => {
      if (nextEpoch !== lastKnownEpoch) {
        clearAllForEpoch(nextEpoch);
      }
    });
    subscribeDesktopLocalAgentState(() => {
      syncFromBootstrapSnapshot();
    });
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', revokeAllBlobs);
    }
  }

  const hasAnyListener = summaryListeners.size > 0 || chatListeners.size > 0;
  if (hasAnyListener && !unsubscribeEvents) {
    unsubscribeEvents = subscribeDesktopLocalAgentEvents(handleAgentEvent);
    unsubscribeReconnect = subscribeDesktopLocalAgentReconnect(() => {
      void refreshLocalSessionSummaries().catch(() => {
        // fail-open: reconnect summary refresh retries on next focus or event
      });
      for (const sessionId of chatListeners.keys()) {
        void reconcileLocalSession(sessionId).catch(() => {
          // fail-open: reconnect session reconcile keeps last known local state on transient failure
        });
      }
    });
  } else if (!hasAnyListener && unsubscribeEvents) {
    unsubscribeEvents();
    unsubscribeEvents = null;
    unsubscribeReconnect?.();
    unsubscribeReconnect = null;
  }
}

export async function refreshLocalSessionSummaries(): Promise<SuperAgentChatSummary[]> {
  ensureSharedSubscriptions();
  if (!isDesktopLocalAgentAvailable()) {
    return getLocalSessionSummariesSnapshot();
  }
  const reqEpoch = getDesktopLocalAgentEpoch();
  const sessions = await listDesktopLocalSessions();
  if (reqEpoch !== getDesktopLocalAgentEpoch()) {
    return getLocalSessionSummariesSnapshot();
  }
  const incomingIds = new Set<string>();
  for (const session of sessions) {
    incomingIds.add(session.sessionId);
    sessionsById.set(session.sessionId, session);
    const cachedDetail = detailsById.get(session.sessionId);
    if (cachedDetail) {
      detailsById.set(session.sessionId, {
        ...cachedDetail,
        session: { ...cachedDetail.session, title: session.title, updatedAtMs: Math.max(cachedDetail.session.updatedAtMs, session.updatedAtMs) },
      });
    }
  }
  for (const existingId of sessionsById.keys()) {
    if (!incomingIds.has(existingId)) {
      sessionsById.delete(existingId);
      detailsById.delete(existingId);
      pendingMcpDrafts.delete(existingId);
      pendingRuntimeApprovals.delete(existingId);
      revokeLocalSessionBlobs(existingId);
    }
  }
  emitSummaryUpdate();
  return getLocalSessionSummariesSnapshot();
}

export async function reconcileLocalSession(
  sessionId: string,
  options?: { readonly forceFresh?: boolean },
): Promise<SuperAgentChat | null> {
  ensureSharedSubscriptions();
  if (!isDesktopLocalAgentAvailable()) {
    return getProjectedLocalChat(sessionId);
  }
  const existingInflight = inflightDetails.get(sessionId);
  if (existingInflight && !options?.forceFresh) {
    await existingInflight;
    return getProjectedLocalChat(sessionId);
  }
  const reqEpoch = getDesktopLocalAgentEpoch();
  const nextGen = (reconcileGenBySession.get(sessionId) ?? 0) + 1;
  reconcileGenBySession.set(sessionId, nextGen);
  const task = getDesktopLocalSession(sessionId).finally(() => {
    if (inflightDetails.get(sessionId) === task) {
      inflightDetails.delete(sessionId);
    }
  });
  inflightDetails.set(sessionId, task);

  const detail = await task;
  if (reqEpoch !== getDesktopLocalAgentEpoch()) return null;
  if ((reconcileGenBySession.get(sessionId) ?? 0) !== nextGen) {
    return getProjectedLocalChat(sessionId);
  }
  if (!detail) return null;

  const prev = detailsById.get(sessionId);
  const { detail: merged, changed } = mergeSessionDetailMonotonic(prev, detail);
  detailsById.set(sessionId, merged);
  sessionsById.set(sessionId, merged.session);
  hydrateDetailMediaBlobs(merged);

  if (changed) {
    bumpUpdatedAt(sessionId, merged.session.updatedAtMs);
    emitChatUpdate(sessionId);
    emitSummaryUpdate();
  }
  return getProjectedLocalChat(sessionId);
}

export function seedLocalSession(session: LocalAgentSession, initialMessages: readonly LocalAgentMessage[] = []): SuperAgentChat {
  ensureSharedSubscriptions();
  const detail: LocalAgentSessionDetail = { session, messages: [...initialMessages] };
  detailsById.set(session.sessionId, detail);
  sessionsById.set(session.sessionId, session);
  bumpUpdatedAt(session.sessionId, session.updatedAtMs);
  emitChatUpdate(session.sessionId);
  emitSummaryUpdate();
  return getProjectedLocalChat(session.sessionId)!;
}

export function applyOptimisticTurnStart(input: {
  readonly sessionId: string;
  readonly turnId: string;
  readonly userMessageId: string;
  readonly assistantMessageId: string;
  readonly content: string;
  readonly displayText: string;
  readonly contextTags?: LocalAgentMessage['contextTags'];
  readonly providerId: LocalAgentSession['providerId'];
  readonly model: string;
}): SuperAgentChat | null {
  const now = Date.now();
  const existing = detailsById.get(input.sessionId);
  const baseSession = existing?.session ?? sessionsById.get(input.sessionId);
  if (!baseSession) return null;

  const prevMessages = (existing?.messages ?? []).filter(
    m => m.messageId !== input.userMessageId && m.messageId !== input.assistantMessageId,
  );
  const nextTitle =
    prevMessages.length === 0 && baseSession.title === 'New Local Agent Session'
      ? (input.displayText || input.content).slice(0, 48)
      : baseSession.title;

  // Preserve any streamed text/tools or fast terminal SSE state that arrived before the RPC resolved,
  // while keeping user.createdAtMs strictly earlier than assistant.createdAtMs so turn attribution never leaks.
  const knownTerminalAssistant = terminalMessages.get(terminalKey(input.sessionId, input.assistantMessageId));
  const existingAssistant = existing?.messages.find(m => m.messageId === input.assistantMessageId);
  const prevMaxMs = prevMessages.reduce((max, m) => Math.max(max, m.createdAtMs), 0);
  const earliestAssistantMs = knownTerminalAssistant?.createdAtMs ?? existingAssistant?.createdAtMs;
  const userCreatedAtMs = Math.max(
    prevMaxMs + 1,
    earliestAssistantMs !== undefined ? Math.min(now, earliestAssistantMs - 1) : now,
  );
  const userMsg: LocalAgentMessage = {
    messageId: input.userMessageId,
    sessionId: input.sessionId,
    role: 'user',
    content: input.content,
    displayText: input.displayText,
    ...(input.contextTags?.length ? { contextTags: input.contextTags } : {}),
    status: 'completed',
    createdAtMs: userCreatedAtMs,
  };
  const baseAssistant: LocalAgentMessage = knownTerminalAssistant
    ? knownTerminalAssistant
    : existingAssistant
      ? existingAssistant
      : {
          messageId: input.assistantMessageId,
          sessionId: input.sessionId,
          role: 'assistant',
          content: '',
          status: 'streaming',
          createdAtMs: userCreatedAtMs + 1,
        };
  const assistantMsg: LocalAgentMessage =
    baseAssistant.createdAtMs <= userCreatedAtMs
      ? { ...baseAssistant, createdAtMs: userCreatedAtMs + 1 }
      : baseAssistant;
  const assistantAlreadyTerminal = isMessageTerminal(assistantMsg);
  terminalMessages.set(terminalKey(input.sessionId, input.userMessageId), userMsg);

  const nextState: LocalAgentSession['state'] = assistantAlreadyTerminal
    ? (assistantMsg.status === 'failed'
        ? 'failed'
        : assistantMsg.status === 'aborted'
          ? 'cancelled'
          : 'idle')
    : 'running';
  const nextSession: LocalAgentSession = {
    ...baseSession,
    title: nextTitle,
    providerId: input.providerId,
    model: input.model,
    state: nextState,
    messageCount: prevMessages.length + 2,
    lastTurnId: assistantAlreadyTerminal ? input.assistantMessageId : input.turnId,
    updatedAtMs: Math.max(baseSession.updatedAtMs, now),
  };
  if (!assistantAlreadyTerminal) {
    activeTurn = {
      sessionId: input.sessionId,
      turnId: input.turnId,
      messageId: input.assistantMessageId,
      phase: 'running',
    };
  }
  detailsById.set(input.sessionId, {
    session: nextSession,
    messages: [...prevMessages, userMsg, assistantMsg],
  });
  sessionsById.set(input.sessionId, nextSession);
  bumpUpdatedAt(input.sessionId, now);
  emitChatUpdate(input.sessionId);
  emitSummaryUpdate();
  return getProjectedLocalChat(input.sessionId);
}

export function setPendingLocalMcpDraft(draft: PendingLocalMcpDraft): SuperAgentChat | null {
  pendingMcpDrafts.set(draft.sessionId, draft);
  bumpUpdatedAt(draft.sessionId, draft.createdAtMs);
  emitChatUpdate(draft.sessionId);
  emitSummaryUpdate();
  return getProjectedLocalChat(draft.sessionId);
}

export function getPendingLocalMcpDraft(sessionId: string): PendingLocalMcpDraft | null {
  return pendingMcpDrafts.get(sessionId) ?? null;
}

export function clearPendingLocalMcpDraft(sessionId: string): SuperAgentChat | null {
  if (!pendingMcpDrafts.delete(sessionId)) return getProjectedLocalChat(sessionId);
  bumpUpdatedAt(sessionId, Date.now());
  emitChatUpdate(sessionId);
  emitSummaryUpdate();
  return getProjectedLocalChat(sessionId);
}

export function clearPendingRuntimeApproval(sessionId: string, approvalId: string): PendingLocalRuntimeApproval | null {
  const list = pendingRuntimeApprovals.get(sessionId);
  if (!list?.length) return null;
  const found = list.find(item => item.approvalId === approvalId) ?? null;
  const remaining = list.filter(item => item.approvalId !== approvalId);
  if (remaining.length > 0) pendingRuntimeApprovals.set(sessionId, remaining);
  else pendingRuntimeApprovals.delete(sessionId);
  bumpUpdatedAt(sessionId, Date.now());
  emitChatUpdate(sessionId);
  emitSummaryUpdate();
  return found;
}

export function markDeclinedCloudMcp(sessionId: string): void {
  declinedMcpSessions.add(sessionId);
}

export function hasDeclinedCloudMcp(sessionId: string): boolean {
  return declinedMcpSessions.has(sessionId);
}

export function clearDeclinedCloudMcp(sessionId?: string): void {
  if (sessionId) declinedMcpSessions.delete(sessionId);
  else declinedMcpSessions.clear();
}

export function getLocalActiveTurn(): LocalAgentActiveTurnSummary | null {
  return activeTurn;
}

export function clearLocalActiveTurnForSession(sessionId: string): void {
  if (activeTurn?.sessionId === sessionId) {
    activeTurn = null;
    emitSummaryUpdate();
  }
}

export function setLocalActiveArtifactId(sessionId: string, artifactId: string | null): SuperAgentChat | null {
  if (artifactId) activeArtifactIdBySession.set(sessionId, artifactId);
  else activeArtifactIdBySession.delete(sessionId);
  bumpUpdatedAt(sessionId, Date.now());
  emitChatUpdate(sessionId);
  return getProjectedLocalChat(sessionId);
}

export function applyRenamedLocalSession(session: LocalAgentSession): SuperAgentChat | null {
  sessionsById.set(session.sessionId, session);
  const existing = detailsById.get(session.sessionId);
  if (existing) {
    detailsById.set(session.sessionId, {
      ...existing,
      session: { ...existing.session, title: session.title, updatedAtMs: Math.max(existing.session.updatedAtMs, session.updatedAtMs) },
    });
  }
  bumpUpdatedAt(session.sessionId, session.updatedAtMs);
  emitChatUpdate(session.sessionId);
  emitSummaryUpdate();
  return getProjectedLocalChat(session.sessionId);
}

export function removeLocalSessionFromStore(sessionId: string): void {
  if (activeTurn?.sessionId === sessionId) activeTurn = null;
  sessionsById.delete(sessionId);
  detailsById.delete(sessionId);
  updatedAtBySession.delete(sessionId);
  activeArtifactIdBySession.delete(sessionId);
  pendingMcpDrafts.delete(sessionId);
  pendingRuntimeApprovals.delete(sessionId);
  declinedMcpSessions.delete(sessionId);
  for (const key of terminalMessages.keys()) {
    if (key.startsWith(`${sessionId}:`)) terminalMessages.delete(key);
  }
  revokeLocalSessionBlobs(sessionId);
  emitSummaryUpdate();
}

export function getLocalSessionSummariesSnapshot(): SuperAgentChatSummary[] {
  ensureSharedSubscriptions();
  if (summariesDirty) rebuildSummarySnapshot();
  return cachedSummaries;
}

export function subscribeLocalSessionSummaries(listener: () => void): () => void {
  summaryListeners.add(listener);
  ensureSharedSubscriptions();
  syncFromBootstrapSnapshot();
  return () => {
    summaryListeners.delete(listener);
    ensureSharedSubscriptions();
  };
}

export function subscribeLocalSessionChat(
  sessionId: string,
  onChat: (chat: SuperAgentChat) => void,
  onError?: () => void,
): () => void {
  let set = chatListeners.get(sessionId);
  if (!set) {
    set = new Set();
    chatListeners.set(sessionId, set);
  }
  set.add(onChat);

  if (onError) {
    let errSet = chatErrorListeners.get(sessionId);
    if (!errSet) {
      errSet = new Set();
      chatErrorListeners.set(sessionId, errSet);
    }
    errSet.add(onError);
  }

  ensureSharedSubscriptions();
  const cached = getProjectedLocalChat(sessionId);
  if (cached) onChat(cached);
  void reconcileLocalSession(sessionId).catch(() => {
    onError?.();
  });

  return () => {
    chatListeners.get(sessionId)?.delete(onChat);
    if (chatListeners.get(sessionId)?.size === 0) chatListeners.delete(sessionId);
    if (onError) {
      chatErrorListeners.get(sessionId)?.delete(onError);
      if (chatErrorListeners.get(sessionId)?.size === 0) chatErrorListeners.delete(sessionId);
    }
    ensureSharedSubscriptions();
  };
}

export function prefetchLocalSession(sessionId: string): void {
  if (!isDesktopLocalAgentAvailable() || detailsById.has(sessionId)) return;
  void reconcileLocalSession(sessionId).catch(() => {
    // fail-open: hover prefetch is opportunistic and non-blocking
  });
}

let runningLocalSwitchGuard: ((onConfirm: () => void) => boolean) | null = null;

export function registerRunningLocalSwitchGuard(
  guard: (onConfirm: () => void) => boolean,
): () => void {
  runningLocalSwitchGuard = guard;
  return () => {
    if (runningLocalSwitchGuard === guard) {
      runningLocalSwitchGuard = null;
    }
  };
}

/**
 * Invoked by outer navigation (e.g. AppSidebar) when switching away from a local chat
 * to a cloud chat. Returns true if an active local task intercepted the switch with a
 * confirmation modal (caller must wait for `onConfirm`); false to proceed immediately.
 */
export function tryGuardSwitchFromRunningLocalChat(onConfirm: () => void): boolean {
  return runningLocalSwitchGuard ? runningLocalSwitchGuard(onConfirm) : false;
}

export function resetLocalAgentSessionStoreForTest(): void {
  clearAllForEpoch(getDesktopLocalAgentEpoch());
  runningLocalSwitchGuard = null;
  summaryListeners.clear();
  chatListeners.clear();
  chatErrorListeners.clear();
  unsubscribeEvents?.();
  unsubscribeEvents = null;
  unsubscribeReconnect?.();
  unsubscribeReconnect = null;
}
