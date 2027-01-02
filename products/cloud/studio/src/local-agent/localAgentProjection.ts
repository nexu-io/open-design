import type {
  SuperAgentApproval,
  SuperAgentArtifact,
  SuperAgentChat,
  SuperAgentChatSummary,
  SuperAgentContextTag,
  SuperAgentFileOperation,
  SuperAgentMessage,
  SuperAgentToolCategory,
  SuperAgentToolEvent,
  SuperAgentTurnActivity,
} from '../../../shared/super-agent';
import type {
  LocalAgentActiveTurnSummary,
  LocalAgentArtifact,
  LocalAgentContextTag,
  LocalAgentMessage,
  LocalAgentProviderId,
  LocalAgentSession,
  LocalAgentSessionDetail,
  LocalAgentToolCall,
} from './desktopLocalAgentClient';
import { DESKTOP_LOCAL_RUNTIME_ID } from './desktopLocalAgentRuntime';

export const LOCAL_AGENT_CHAT_ID_PREFIX = 'las_';
export const LOCAL_MCP_APPROVAL_PREFIX = 'local-mcp-auth:';
export const LOCAL_RUNTIME_APPROVAL_PREFIX = 'local-runtime-approval:';

export interface PendingLocalMcpDraft {
  readonly approvalId: string;
  readonly sessionId: string;
  readonly requestId: string;
  readonly prompt: string;
  readonly displayText: string;
  readonly contextTags?: readonly LocalAgentContextTag[];
  readonly providerId: LocalAgentProviderId;
  readonly model: string;
  readonly reasoning?: string;
  readonly textProviderConfigId?: string;
  readonly createdAtMs: number;
}

export interface PendingLocalRuntimeApproval {
  readonly approvalId: string;
  readonly sessionId: string;
  readonly turnId: string;
  readonly kind: 'spend' | 'publish';
  readonly url?: string;
  readonly detail: string;
  readonly createdAtMs: number;
}

export interface LocalChatProjectionOptions {
  readonly activeTurn?: LocalAgentActiveTurnSummary | null;
  readonly pendingMcpDraft?: PendingLocalMcpDraft | null;
  readonly pendingRuntimeApprovals?: readonly PendingLocalRuntimeApproval[];
  readonly blobUrlsByArtifactId?: ReadonlyMap<string, string>;
  readonly activeArtifactId?: string;
  readonly updatedAtOverride?: number;
}

export function isLocalAgentChatId(id: string | null | undefined): id is string {
  return typeof id === 'string' && id.startsWith(LOCAL_AGENT_CHAT_ID_PREFIX);
}

export function isLocalMcpApprovalId(approvalId: string | null | undefined): boolean {
  return typeof approvalId === 'string' && approvalId.startsWith(LOCAL_MCP_APPROVAL_PREFIX);
}

export function buildLocalMcpApprovalId(sessionId: string, requestId: string): string {
  return `${LOCAL_MCP_APPROVAL_PREFIX}${sessionId}:${requestId}`;
}

export function extractLocalMediaRelativePath(
  localPath: string | undefined,
  sessionId: string,
): string | null {
  if (!localPath) return null;
  const normalized = localPath.replace(/\\/g, '/').trim();
  if (!normalized || normalized.includes('\0')) return null;

  const marker = '/local-agent-media/';
  const markerIdx = normalized.lastIndexOf(marker);
  let rel: string;
  if (markerIdx !== -1) {
    rel = normalized.slice(markerIdx + marker.length);
  } else if (normalized.startsWith('local-agent-media/')) {
    rel = normalized.slice('local-agent-media/'.length);
  } else {
    return null;
  }

  rel = rel.replace(/^\/+/, '');
  const segments = rel.split('/').filter(Boolean);
  if (segments.length < 2) return null;
  if (segments[0] !== sessionId) return null;
  for (const seg of segments) {
    if (seg === '.' || seg === '..') return null;
  }
  return segments.join('/');
}

const RECOGNIZED_STUDIO_HOSTS = new Set([
  'apps.open-design.ai',
  'open-design.ai',
  'studio.open-design.ai',
]);

export function parseRecognizedStudioUrl(rawUrl: string | undefined): {
  readonly url: string;
  readonly studio: 'design' | 'game' | 'motion' | 'tv';
  readonly projectId?: string;
} | null {
  if (!rawUrl) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    // fail-open: reject malformed Studio URLs
    return null;
  }
  const isRecognizedOrigin =
    (parsed.protocol === 'https:' && RECOGNIZED_STUDIO_HOSTS.has(parsed.hostname))
    || (parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'));
  if (!isRecognizedOrigin) return null;

  const path = parsed.pathname.replace(/^\/studio(?=\/)/, '');
  const gameQueryId = parsed.searchParams.get('game')?.trim();
  if (/^\/(?:studios\/)?game\/?$/.test(path) && gameQueryId && /^[a-zA-Z0-9_-]{3,}$/.test(gameQueryId)) {
    return { url: parsed.toString(), studio: 'game', projectId: gameQueryId };
  }
  const gameMatch = /^\/(?:studios\/)?game\/(?:projects\/|editor\/|play\/)?([a-zA-Z0-9_-]{3,})/.exec(path);
  if (gameMatch?.[1]) {
    return { url: parsed.toString(), studio: 'game', projectId: gameMatch[1] };
  }
  const designMatch = /^\/(?:studios\/)?design\/(?:projects\/)?([a-zA-Z0-9_-]{3,})/.exec(path);
  if (designMatch?.[1]) {
    return { url: parsed.toString(), studio: 'design', projectId: designMatch[1] };
  }
  const motionMatch = /^\/(?:(?:studios\/)?motion|editor)\/([a-zA-Z0-9_-]{3,})/.exec(path);
  if (motionMatch?.[1]) {
    return { url: parsed.toString(), studio: 'motion', projectId: motionMatch[1] };
  }
  const tvMatch = /^\/(?:studios\/)?tv\/(?:projects\/)?([a-zA-Z0-9_-]{3,})/.exec(path);
  if (tvMatch?.[1]) {
    return { url: parsed.toString(), studio: 'tv', projectId: tvMatch[1] };
  }
  return null;
}

function inferToolCategory(tc: LocalAgentToolCall): SuperAgentToolCategory {
  if (tc.category) return tc.category;
  if (tc.route === 'cloud-mcp') return 'mcp';
  const lower = tc.name.toLowerCase();
  if (lower.startsWith('mcp__') || lower.startsWith('opendesign_')) return 'mcp';
  if (lower === 'bash' || lower === 'shell' || lower.includes('command')) return 'command';
  if (lower.includes('read')) return 'file_read';
  if (lower.includes('write') || lower.includes('create')) return 'file_write';
  if (lower.includes('edit') || lower.includes('patch')) return 'file_edit';
  if (lower.includes('delete') || lower.includes('remove')) return 'file_delete';
  if (lower.includes('web') || lower.includes('fetch')) return 'web';
  if (lower.includes('grep') || lower.includes('glob') || lower.includes('search')) return 'search';
  return 'tool';
}

function parseFileOpsFromToolCall(
  tc: LocalAgentToolCall,
  category: SuperAgentToolCategory,
): SuperAgentFileOperation[] | undefined {
  if (category !== 'file_write' && category !== 'file_edit' && category !== 'file_delete' && category !== 'file_read') {
    return undefined;
  }
  const raw = (tc.resultSummary || tc.argsSummary || '').trim();
  if (!raw) return undefined;

  const ops: SuperAgentFileOperation[] = [];
  const parts = raw.split(/,\s*/);
  for (const part of parts) {
    const match = /^(add|create|update|modify|edit|delete|remove|read)\s+(.+)$/i.exec(part.trim());
    if (match?.[2]) {
      const verb = match[1]!.toLowerCase();
      const action: SuperAgentFileOperation['action'] =
        verb === 'add' || verb === 'create'
          ? 'create'
          : verb === 'delete' || verb === 'remove'
            ? 'delete'
            : verb === 'read'
              ? 'read'
              : 'edit';
      const path = match[2].replace(/\s*\(\+\d+ more\)$/, '').trim();
      if (path) ops.push({ action, path });
    }
  }
  if (ops.length > 0) return ops;

  // Fallback for JSON args containing { file_path / path }
  if (tc.argsSummary?.startsWith('{')) {
    try {
      const parsed = JSON.parse(tc.argsSummary) as Record<string, unknown>;
      const pathCandidate =
        typeof parsed.file_path === 'string'
          ? parsed.file_path
          : typeof parsed.path === 'string'
            ? parsed.path
            : '';
      if (pathCandidate.trim()) {
        const action: SuperAgentFileOperation['action'] =
          category === 'file_write'
            ? 'create'
            : category === 'file_delete'
              ? 'delete'
              : category === 'file_read'
                ? 'read'
                : 'edit';
        return [{ action, path: pathCandidate.trim() }];
      }
    } catch {
      // fail-open: ignore partial/truncated JSON summary
    }
  }
  return undefined;
}

function cleanToolLabel(tc: LocalAgentToolCall, category: SuperAgentToolCategory): string {
  if (category === 'command' && tc.command) {
    const singleLine = tc.command.replace(/\s+/g, ' ').trim();
    return singleLine.length > 64 ? `${singleLine.slice(0, 63)}…` : singleLine;
  }
  const stripped = tc.name.replace(/^mcp__opendesign__/, '');
  if (stripped === 'opendesign_byok_media_generate') {
    return tc.providerId ? `BYOK media (${tc.providerId})` : 'BYOK media';
  }
  return stripped;
}

function projectArtifact(
  art: LocalAgentArtifact,
  createdAt: number,
  blobUrlsByArtifactId?: ReadonlyMap<string, string>,
): SuperAgentArtifact | null {
  if (art.kind === 'studio') {
    const recognized = parseRecognizedStudioUrl(art.studioUrl);
    if (!recognized) return null;
    const projectId = art.projectId ?? recognized.projectId;
    const kind: SuperAgentArtifact['kind'] =
      recognized.studio === 'game' && projectId
        ? 'game-project'
        : recognized.studio === 'design' && projectId
          ? 'design-project'
          : recognized.studio === 'motion' && projectId
            ? 'motion-project'
            : 'web';
    return {
      id: art.id,
      kind,
      title: art.title || `${recognized.studio.toUpperCase()} Studio`,
      ...(projectId ? { projectId } : {}),
      url: recognized.url,
      createdAt,
      updatedAt: createdAt,
      presentedAt: createdAt,
    };
  }

  if (art.kind === 'image' || art.kind === 'video' || art.kind === 'audio') {
    const resolvedUrl =
      blobUrlsByArtifactId?.get(art.id)
      ?? (art.previewUrl && (art.previewUrl.startsWith('blob:') || art.previewUrl.startsWith('data:'))
        ? art.previewUrl
        : undefined);
    const kind: SuperAgentArtifact['kind'] =
      art.kind === 'image' ? 'asset-image' : art.kind === 'video' ? 'asset-video' : 'asset-audio';
    return {
      id: art.id,
      kind,
      title: art.title,
      ...(art.providerId ? { subtitle: `BYOK · ${art.providerId}` } : {}),
      ...(resolvedUrl ? { url: resolvedUrl, previewUrl: resolvedUrl, downloadUrl: resolvedUrl } : {}),
      ...(art.mimeType ? { mimeType: art.mimeType } : {}),
      ...(art.localPath ? { filePath: art.localPath } : {}),
      createdAt,
      updatedAt: createdAt,
    };
  }

  if (art.localPath) {
    return {
      id: art.id,
      kind: 'workspace-file',
      title: art.title,
      filePath: art.localPath,
      ...(art.mimeType ? { mimeType: art.mimeType } : {}),
      createdAt,
      updatedAt: createdAt,
    };
  }
  return null;
}

function mapLocalContextTags(tags: readonly LocalAgentContextTag[] | undefined): SuperAgentContextTag[] | undefined {
  if (!tags?.length) return undefined;
  return tags.map(tag => ({ kind: tag.kind, label: tag.label }));
}

function buildPendingMcpApproval(draft: PendingLocalMcpDraft): SuperAgentApproval {
  return {
    id: draft.approvalId,
    kind: 'tool',
    singleUse: true,
    title: 'Authorize OpenDesign Cloud MCP?',
    target: 'OpenDesign Cloud MCP',
    summary:
      'Authorize once so your local agent can use all OpenDesign Studio MCP tools and official workflows (Design, Game, Motion, TV) and automatically continue this task in the same conversation.',
    detail: [
      'Endpoint: https://apps.open-design.ai/mcp',
      `Session: ${draft.sessionId}`,
      'Approve: open in-client authorization and continue this task automatically.',
      'Decline: continue this session locally without Cloud MCP tools.',
    ].join('\n'),
  };
}

function buildRuntimeApproval(item: PendingLocalRuntimeApproval): SuperAgentApproval {
  return {
    id: item.approvalId,
    kind: item.kind === 'spend' ? 'generation' : 'tool',
    singleUse: true,
    title: item.kind === 'spend' ? 'Confirm paid action' : 'Confirm publish action',
    ...(item.url ? { target: item.url } : {}),
    summary: item.detail,
    detail: item.url ? `${item.detail}\n${item.url}` : item.detail,
  };
}

function deriveTurnActivity(
  state: SuperAgentChat['state'],
  messages: readonly LocalAgentMessage[],
  activeTurn: LocalAgentActiveTurnSummary | null | undefined,
  providerLabel: string,
  startedAt: number,
  updatedAt: number,
): SuperAgentTurnActivity | undefined {
  if (state === 'waiting') {
    return {
      phase: 'waiting_approval',
      label: providerLabel,
      startedAt,
      updatedAt,
    };
  }
  if (state !== 'running') return undefined;

  const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant');
  const runningTool = lastAssistant?.toolCalls?.find(tc => tc.status === 'running');
  if (runningTool) {
    const category = inferToolCategory(runningTool);
    return {
      phase: 'tool',
      activeToolName: runningTool.name,
      label: cleanToolLabel(runningTool, category),
      startedAt: runningTool.startedAtMs ?? startedAt,
      updatedAt,
    };
  }
  if (lastAssistant && lastAssistant.content.trim().length > 0) {
    return {
      phase: 'streaming',
      label: providerLabel,
      startedAt,
      updatedAt,
    };
  }
  if (activeTurn?.phase === 'aborting') {
    return {
      phase: 'connecting',
      label: providerLabel,
      startedAt,
      updatedAt,
    };
  }
  return {
    phase: 'thinking',
    label: providerLabel,
    startedAt,
    updatedAt,
  };
}

export function localProviderDisplayLabel(providerId: LocalAgentProviderId): string {
  if (providerId === 'claude') return 'Claude Code';
  if (providerId === 'codex') return 'Codex CLI';
  return 'Pi Agent (BYOK)';
}

/**
 * Pure projection from a desktop Local Agent session snapshot into Studio's native
 * `SuperAgentChat` contract so `ConversationStream`, `ExecutionTimeline`, `ApprovalCard`,
 * and `ArtifactBrowserPane` render local sessions without duplicating UI components.
 */
export function localSessionDetailToSuperAgentChat(
  detail: LocalAgentSessionDetail,
  opts: LocalChatProjectionOptions = {},
): SuperAgentChat {
  const { session, messages: rawMessages } = detail;
  const artifactsMap = new Map<string, SuperAgentArtifact>();
  const projectedMessages: SuperAgentMessage[] = [];
  let latestRecognizedStudioArtifactId: string | undefined;
  let currentTurnUserCreatedAtMs = 0;

  for (let i = 0; i < rawMessages.length; i += 1) {
    const msg = rawMessages[i]!;
    if (msg.role === 'system') continue;

    if (msg.role === 'user') {
      currentTurnUserCreatedAtMs = msg.createdAtMs;
      const nextMsg = rawMessages[i + 1];
      let turnOutcome: SuperAgentMessage['turnOutcome'];
      if (nextMsg?.role === 'assistant') {
        if (nextMsg.status === 'completed') turnOutcome = 'completed';
        else if (nextMsg.status === 'failed') turnOutcome = 'failed';
        else if (nextMsg.status === 'aborted') turnOutcome = 'cancelled';
      }
      const contextTags = mapLocalContextTags(msg.contextTags);
      projectedMessages.push({
        id: msg.messageId,
        role: 'user',
        text: msg.displayText?.trim() || msg.content,
        createdAt: msg.createdAtMs,
        status: 'completed',
        ...(contextTags ? { contextTags } : {}),
        ...(turnOutcome ? { turnOutcome } : {}),
      });
      continue;
    }

    // Assistant message -> expand into reasoning + tool + assistant entries in timeline order.
    const assistantTimestampMs = Math.max(msg.createdAtMs, currentTurnUserCreatedAtMs + 1);
    const msgArtifactIds: string[] = [];
    const artifactByStudioUrl = new Map<string, string>();
    for (const art of msg.artifacts ?? []) {
      const projected = projectArtifact(art, assistantTimestampMs, opts.blobUrlsByArtifactId);
      if (!projected) continue;
      artifactsMap.set(projected.id, projected);
      msgArtifactIds.push(projected.id);
      if (art.studioUrl) artifactByStudioUrl.set(art.studioUrl, projected.id);
      if (art.kind === 'studio') latestRecognizedStudioArtifactId = projected.id;
    }

    const isStreaming = msg.status === 'streaming';
    if (msg.reasoning?.trim()) {
      projectedMessages.push({
        id: `${msg.messageId}:reasoning`,
        role: 'reasoning',
        text: msg.reasoning,
        createdAt: assistantTimestampMs,
        status: isStreaming ? 'streaming' : 'completed',
      });
    }

    for (const tc of msg.toolCalls ?? []) {
      const category = inferToolCategory(tc);
      const fileOps = parseFileOpsFromToolCall(tc, category);
      const startedAt = Math.max(tc.startedAtMs ?? assistantTimestampMs, currentTurnUserCreatedAtMs + 1);
      const finishedAt = tc.finishedAtMs;
      const durationMs =
        startedAt !== undefined && finishedAt !== undefined && finishedAt >= startedAt
          ? finishedAt - startedAt
          : undefined;
      const linkedArtifactId = tc.studioUrl ? artifactByStudioUrl.get(tc.studioUrl) : undefined;
      const toolEvent: SuperAgentToolEvent = {
        callId: tc.callId,
        tool: tc.name,
        label: cleanToolLabel(tc, category),
        status: tc.status,
        category,
        ...(tc.command ? { command: tc.command } : {}),
        ...(tc.exitCode !== undefined ? { exitCode: tc.exitCode } : {}),
        ...(fileOps && fileOps.length === 1 ? { fileOp: fileOps[0] } : {}),
        ...(fileOps && fileOps.length > 1 ? { files: fileOps } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(tc.resultSummary ? { summary: tc.resultSummary, outputPreview: tc.resultSummary } : {}),
        ...(tc.argsSummary ? { inputPreview: tc.argsSummary } : {}),
        ...(linkedArtifactId ? { artifactId: linkedArtifactId } : {}),
        startedAt,
        ...(finishedAt !== undefined ? { finishedAt } : {}),
      };
      projectedMessages.push({
        id: `${msg.messageId}:tool:${tc.callId}`,
        role: 'tool',
        text: tc.resultSummary || tc.argsSummary || tc.name,
        createdAt: startedAt,
        status: tc.status === 'running' ? 'streaming' : 'completed',
        toolEvent,
      });
    }

    if (msg.content.trim().length > 0 || msgArtifactIds.length > 0 || isStreaming) {
      projectedMessages.push({
        id: msg.messageId,
        role: 'assistant',
        text: msg.content,
        createdAt: assistantTimestampMs,
        status: isStreaming ? 'streaming' : 'completed',
        ...(msgArtifactIds.length > 0 ? { artifactIds: msgArtifactIds } : {}),
      });
    }
  }

  // If waiting on a pending MCP authorization approval before dispatching the turn,
  // show the user's pending message above the native ApprovalCard.
  const approvals: SuperAgentApproval[] = [];
  if (opts.pendingMcpDraft && opts.pendingMcpDraft.sessionId === session.sessionId) {
    const contextTags = mapLocalContextTags(opts.pendingMcpDraft.contextTags);
    projectedMessages.push({
      id: `pending-user:${opts.pendingMcpDraft.requestId}`,
      role: 'user',
      text: opts.pendingMcpDraft.displayText || opts.pendingMcpDraft.prompt,
      createdAt: opts.pendingMcpDraft.createdAtMs,
      status: 'completed',
      ...(contextTags ? { contextTags } : {}),
    });
    approvals.push(buildPendingMcpApproval(opts.pendingMcpDraft));
  }
  for (const runtimeApproval of opts.pendingRuntimeApprovals ?? []) {
    if (runtimeApproval.sessionId === session.sessionId) {
      approvals.push(buildRuntimeApproval(runtimeApproval));
    }
  }

  const lastAssistant = [...rawMessages].reverse().find(m => m.role === 'assistant');
  const activeForThisSession = opts.activeTurn?.sessionId === session.sessionId;

  let chatState: SuperAgentChat['state'];
  if (approvals.length > 0) {
    chatState = 'waiting';
  } else if (activeForThisSession || lastAssistant?.status === 'streaming') {
    chatState = 'running';
  } else if (lastAssistant?.status === 'failed') {
    chatState = 'failed';
  } else if (lastAssistant?.status === 'aborted') {
    chatState = 'cancelled';
  } else {
    chatState = 'idle';
  }

  const updatedAt = Math.max(
    session.updatedAtMs,
    opts.updatedAtOverride ?? 0,
    opts.pendingMcpDraft?.createdAtMs ?? 0,
  );
  const turnStartedAt = lastAssistant?.createdAtMs ?? opts.pendingMcpDraft?.createdAtMs ?? updatedAt;
  const turnActivity = deriveTurnActivity(
    chatState,
    rawMessages,
    opts.activeTurn,
    localProviderDisplayLabel(session.providerId),
    turnStartedAt,
    updatedAt,
  );
  const artifacts = [...artifactsMap.values()];
  const activeArtifactId =
    opts.activeArtifactId && artifactsMap.has(opts.activeArtifactId)
      ? opts.activeArtifactId
      : latestRecognizedStudioArtifactId;

  const userTurnCount = rawMessages.filter(m => m.role === 'user').length + (opts.pendingMcpDraft ? 1 : 0);

  return {
    id: session.sessionId,
    title: session.title,
    runtimeId: DESKTOP_LOCAL_RUNTIME_ID,
    engine: session.providerId,
    model: session.model,
    permissionMode: 'auto',
    ...(session.providerThreadId ? { threadId: session.providerThreadId } : {}),
    turnCount: userTurnCount,
    createdAt: session.createdAtMs,
    updatedAt,
    state: chatState,
    messages: projectedMessages,
    artifacts,
    ...(activeArtifactId ? { activeArtifactId } : {}),
    approvals,
    ...(turnActivity ? { turnActivity } : {}),
    ...(chatState === 'failed' && lastAssistant?.errorMessage ? { error: lastAssistant.errorMessage } : {}),
  };
}

export function localSessionToChatSummary(
  session: LocalAgentSession,
  opts: {
    readonly activeTurn?: LocalAgentActiveTurnSummary | null;
    readonly hasPendingApproval?: boolean;
    readonly artifactCount?: number;
    readonly updatedAtOverride?: number;
  } = {},
): SuperAgentChatSummary {
  const state: SuperAgentChatSummary['state'] = opts.hasPendingApproval
    ? 'waiting'
    : opts.activeTurn?.sessionId === session.sessionId
      ? 'running'
      : session.state ?? 'idle';
  return {
    id: session.sessionId,
    title: session.title,
    runtimeId: DESKTOP_LOCAL_RUNTIME_ID,
    engine: session.providerId,
    state,
    artifactCount: opts.artifactCount ?? 0,
    messageCount: session.messageCount ?? 0,
    ...(session.lastTurnId ? { lastTurnId: session.lastTurnId } : {}),
    createdAt: session.createdAtMs,
    updatedAt: Math.max(session.updatedAtMs, opts.updatedAtOverride ?? 0),
  };
}
