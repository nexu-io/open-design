/**
 * Control-plane Meta-Tools for the Personal Agent.
 *
 * All worker SuperAgentChat sessions remain isolated execution threads.
 * These tools give the single-threaded Personal Agent deterministic read,
 * search, spawn, continue, approve/stop, rename, publish, and white-box
 * memory capabilities without polluting any worker session's transcript.
 */
import { apiUrl } from '../../shared/api-paths.ts';
import type { ChannelPlatform } from '../../shared/channels.ts';
import type {
  ManagedSessionDetail,
  ManagedSessionSummary,
  PersonalAgentActionButton,
  PersonalAgentArtifactItem,
  PersonalAgentLinkItem,
  PersonalAgentMemoryItem,
  PersonalAgentToolCallSummary,
} from '../../shared/personal-agent.ts';
import { deduplicateMotionExportArtifacts } from '../channels/motion-export-dedup.ts';
import { PA_LABELS } from './i18n.ts';
import { sanitizeRecalledTextForPrompt } from './security.ts';
import type {
  ChannelDeployPort,
  ChannelDeployResult,
  ChannelDeployTargetKind,
  ChannelSuperAgentTurnResult,
  ChannelUploadedAttachment,
  PersonalAgentOwner,
  PersonalAgentSessionsPort,
  PersonalAgentStorePort,
} from './types.ts';

export {
  toolHistoryRead,
  toolHistorySearch,
  toolHistoryTimeline,
  toolMemoryDelete,
  toolMemoryList,
  toolMemoryUpsert,
  toolRecallUnified,
} from './meta-tools-recall.ts';

export type PersonalAgentMetaToolContext = {
  owner: PersonalAgentOwner;
  store: PersonalAgentStorePort;
  sessions: PersonalAgentSessionsPort;
  deploy?: ChannelDeployPort;
  publicOrigin: string;
  schedulerSupported?: boolean;
};

export type MetaToolResult<T> = {
  data: T;
  toolCall: PersonalAgentToolCallSummary;
};

function renderMemoryPromptBlock(memories: readonly PersonalAgentMemoryItem[]): string {
  if (memories.length === 0) return '';
  const esc = (raw: string): string => sanitizeRecalledTextForPrompt(raw).text;
  const profile = memories.filter((m) => m.scope === 'user_profile');
  const working = memories.filter((m) => m.scope === 'working_memory');
  const lines: string[] = ['<personal_agent_memory>'];
  if (profile.length > 0) {
    lines.push('User profile:');
    for (const item of profile) lines.push(`- ${esc(item.key)}: ${esc(item.content)}`);
  }
  if (working.length > 0) {
    lines.push('Working notes:');
    for (const item of working) lines.push(`- ${esc(item.key)}: ${esc(item.content)}`);
  }
  lines.push('</personal_agent_memory>');
  return lines.join('\n');
}

export function buildWorkerHiddenInstructions(
  memories: readonly PersonalAgentMemoryItem[],
  platform?: ChannelPlatform,
  persona?: string,
): string {
  const safePlatform = platform ? sanitizeRecalledTextForPrompt(String(platform)).text : undefined;
  const parts = [
    safePlatform
      ? `You are executing a delegated task from the user's Personal Agent (origin: ${safePlatform}).`
      : "You are executing a delegated task from the user's Personal Agent.",
    'Complete the deliverable cleanly using available studio MCP tools and present outputs with opendesign_present.',
    'Keep final replies concise and actionable so the Personal Agent can summarize them back to the user.',
  ];
  if (persona?.trim()) {
    const safePersona = sanitizeRecalledTextForPrompt(persona.trim()).text.slice(0, 1200);
    parts.push(`<personal_agent_persona>\n${safePersona}\n</personal_agent_persona>`);
  }
  const memoryBlock = renderMemoryPromptBlock(memories);
  if (memoryBlock) parts.push(memoryBlock);
  return parts.join('\n\n');
}

export function internalAgentPath(chatId: string): string {
  return `/agent/${encodeURIComponent(chatId)}`;
}

const ASSET_URL_RE = /(?:https?:\/\/[^\s)"'\]]+)?\/(?:motion-api|cloud-api|api)\/assets\/([a-zA-Z0-9_-]{6,120})\/versions\/([a-zA-Z0-9_-]{6,120})\/(?:file|media)(?:\?[^\s)"'\]]*)?/g;
const SINGLE_ASSET_URL_RE = /(?:^|\/)(?:motion-api|cloud-api|api)\/assets\/([a-zA-Z0-9_-]{6,120})\/versions\/([a-zA-Z0-9_-]{6,120})\/(?:file|media|thumbnail)(?:[?#]|$)/i;
const INTERNAL_WORKSPACE_FILE_CONTENT_RE = /\/(?:motion-api|cloud-api|api)\/super-agent\/file-content(?:[?#]|$)/i;

function extractAssetRefFromUrl(rawUrl?: string): { assetId: string; versionId: string } | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  const pathname = trimmed.split(/[?#]/)[0] ?? '';
  const match = SINGLE_ASSET_URL_RE.exec(pathname);
  if (!match?.[1] || !match[2]) return null;
  return { assetId: match[1], versionId: match[2] };
}

function isInternalWorkspaceFileContentUrl(rawUrl?: string): boolean {
  return Boolean(rawUrl && INTERNAL_WORKSPACE_FILE_CONTENT_RE.test(rawUrl));
}

function ensureFileContentDownloadParam(rawUrl?: string): string | undefined {
  if (!rawUrl || !isInternalWorkspaceFileContentUrl(rawUrl)) return rawUrl;
  const isHttp = /^https?:\/\//i.test(rawUrl);
  const isRootRelative = rawUrl.startsWith('/') && !rawUrl.startsWith('//');
  if (!isHttp && !isRootRelative) return rawUrl;
  try {
    const parsed = new URL(rawUrl, 'http://studio.local');
    const hasRaw = parsed.searchParams.get('raw') === '1';
    const hasDownload = parsed.searchParams.has('download');
    if (hasRaw && hasDownload) return rawUrl;
    if (!hasRaw) parsed.searchParams.set('raw', '1');
    if (!hasDownload) parsed.searchParams.set('download', '1');
    return isRootRelative ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.href;
  } catch {
    // fail-open: preserve malformed URL unchanged instead of corrupting query params.
    return rawUrl;
  }
}

function resolveAssetMediaUrls(
  assetId?: string,
  versionId?: string,
  publicOrigin?: string,
): { previewUrl?: string; downloadUrl?: string } {
  if (!assetId || !versionId) return {};
  const path = apiUrl(`assets/${encodeURIComponent(assetId)}/versions/${encodeURIComponent(versionId)}/file`);
  const base = publicOrigin ? publicOrigin.replace(/\/+$/, '') : '';
  return {
    previewUrl: `${base}${path}`,
    downloadUrl: `${base}${path}?download=1`,
  };
}

function sameAssetRef(
  a: { assetId: string; versionId: string } | null,
  b: { assetId: string; versionId: string } | null,
): boolean {
  return Boolean(a && b && a.assetId === b.assetId && a.versionId === b.versionId);
}

function isAllowedAssetTextMatch(
  text: string,
  matchIndex: number,
  matchText: string,
  allowedOrigin?: string,
): boolean {
  if (/^https?:\/\//i.test(matchText)) {
    if (!allowedOrigin) return false;
    try {
      return new URL(matchText).origin === new URL(allowedOrigin).origin;
    } catch {
      // fail-open: malformed asset or origin URLs are rejected as untrusted input.
      return false;
    }
  }
  if (!matchText.startsWith('/') || matchText.startsWith('//')) return false;
  // Root-relative asset paths are only valid when they are not embedded in another URL/host/path token.
  // Reject URL-like ASCII characters so Unicode punctuation (for example CJK colons or brackets) stays valid.
  if (matchIndex === 0) return true;
  const prev = text[matchIndex - 1] ?? '';
  return !/[A-Za-z0-9._~:/?#%@!$&*+=\-\\]/.test(prev);
}

export function extractAssetArtifactsFromText(
  text?: string,
  allowedOrigin?: string,
): PersonalAgentArtifactItem[] {
  if (!text) return [];
  const found: PersonalAgentArtifactItem[] = [];
  const seen = new Set<string>();
  ASSET_URL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ASSET_URL_RE.exec(text)) !== null) {
    const assetId = match[1];
    const versionId = match[2];
    if (!assetId || !versionId) continue;
    if (!isAllowedAssetTextMatch(text, match.index, match[0], allowedOrigin)) continue;
    const key = `${assetId}:${versionId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const urls = resolveAssetMediaUrls(assetId, versionId);
    found.push({
      id: `asset-${assetId}-${versionId}`,
      kind: 'asset-image',
      assetId,
      versionId,
      previewUrl: urls.previewUrl,
      downloadUrl: urls.downloadUrl,
      url: urls.previewUrl,
    });
  }
  return found;
}

export function mapArtifactsForMessage(
  artifacts?: ReadonlyArray<{
    id?: string;
    kind: string;
    title?: string;
    projectId?: string;
    assetId?: string;
    versionId?: string;
    mimeType?: string;
    width?: number;
    height?: number;
    durationSec?: number;
    url?: string;
    previewUrl?: string;
    downloadUrl?: string;
  }>,
  textFallback?: string,
  allowedOrigin?: string,
): PersonalAgentArtifactItem[] {
  const result: PersonalAgentArtifactItem[] = [];
  const seen = new Set<string>();
  const rawArtifacts = artifacts ?? [];
  const normalizedArtifacts = deduplicateMotionExportArtifacts(rawArtifacts);
  const keptArtifacts = new Set(normalizedArtifacts);
  const keptAssetKeys = new Set(
    normalizedArtifacts
      .filter((art) => art.assetId && art.versionId)
      .map((art) => `${art.assetId}:${art.versionId}`),
  );
  const supersededAssetKeys = new Set<string>();
  for (const art of rawArtifacts) {
    if (keptArtifacts.has(art)) continue;
    if (art.assetId && art.versionId) {
      const assetKey = `${art.assetId}:${art.versionId}`;
      if (!keptAssetKeys.has(assetKey)) supersededAssetKeys.add(assetKey);
    }
  }

  for (const art of normalizedArtifacts) {
    const inferredRef = art.assetId && art.versionId
      ? { assetId: art.assetId, versionId: art.versionId }
      : (
          extractAssetRefFromUrl(art.downloadUrl)
          ?? extractAssetRefFromUrl(art.previewUrl)
          ?? extractAssetRefFromUrl(art.url)
        );
    const assetId = art.assetId ?? inferredRef?.assetId;
    const versionId = art.versionId ?? inferredRef?.versionId;
    const ownAssetRef = assetId && versionId ? { assetId, versionId } : null;
    const assetUrls = resolveAssetMediaUrls(assetId, versionId);
    // Prefer canonical workspace library asset URLs over uncached `/super-agent/file-content`
    // workspace reads or legacy `/api/assets` / `/cloud-api/assets` / `/media` aliases once
    // the asset has been indexed into the library so previews can use ETag-cached endpoints.
    // Distinct library asset references (such as an `asset-3d` cover image preview) must keep
    // their own canonical URL instead of being rewritten to the parent artifact's file.
    const resolveCandidateUrl = (
      candidate: string | undefined,
      ownUrl: string | undefined,
      mode: 'preview' | 'download',
    ): string | undefined => {
      if (!candidate) return ownUrl;
      if (ownUrl && isInternalWorkspaceFileContentUrl(candidate)) return ownUrl;
      const ref = extractAssetRefFromUrl(candidate);
      if (!ref) return candidate;
      if (sameAssetRef(ref, ownAssetRef)) return ownUrl ?? candidate;
      const referencedUrls = resolveAssetMediaUrls(ref.assetId, ref.versionId);
      return (mode === 'download' ? referencedUrls.downloadUrl : referencedUrls.previewUrl) ?? candidate;
    };
    const previewUrl = resolveCandidateUrl(art.previewUrl, assetUrls.previewUrl, 'preview')
      ?? assetUrls.previewUrl
      ?? art.url;
    const url = resolveCandidateUrl(art.url, assetUrls.previewUrl, 'preview');
    const downloadUrl = resolveCandidateUrl(art.downloadUrl, assetUrls.downloadUrl, 'download')
      ?? (art.downloadUrl ?? assetUrls.downloadUrl ?? (art.kind === 'motion-export' ? art.url : undefined));
    const dedupKey = assetId && versionId
      ? `${assetId}:${versionId}`
      : art.projectId
        ? `${art.kind}:${art.projectId}`
        : art.id || `${art.kind}:${previewUrl || downloadUrl || url || ''}`;
    if (!dedupKey || seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    result.push({
      id: art.id || dedupKey,
      kind: art.kind,
      ...(art.title ? { title: art.title } : {}),
      ...(art.projectId ? { projectId: art.projectId } : {}),
      ...(assetId ? { assetId } : {}),
      ...(versionId ? { versionId } : {}),
      ...(art.mimeType ? { mimeType: art.mimeType } : {}),
      ...(art.width !== undefined ? { width: art.width } : {}),
      ...(art.height !== undefined ? { height: art.height } : {}),
      ...(art.durationSec !== undefined ? { durationSec: art.durationSec } : {}),
      ...(url ? { url } : {}),
      ...(previewUrl ? { previewUrl } : {}),
      ...(downloadUrl ? { downloadUrl } : {}),
    });
  }

  for (const extra of extractAssetArtifactsFromText(textFallback, allowedOrigin)) {
    const key = extra.assetId && extra.versionId ? `${extra.assetId}:${extra.versionId}` : extra.id;
    if (seen.has(key) || supersededAssetKeys.has(key)) continue;
    seen.add(key);
    result.push(extra);
  }

  return result;
}

export function buildSessionLinks(
  chatId: string,
  publicOrigin: string,
  artifacts?: ReadonlyArray<{
    kind: string;
    title?: string;
    projectId?: string;
    assetId?: string;
    versionId?: string;
    url?: string;
    previewUrl?: string;
    downloadUrl?: string;
  }>,
): PersonalAgentLinkItem[] {
  const base = publicOrigin.replace(/\/+$/, '');
  const links: PersonalAgentLinkItem[] = [];
  const seen = new Set<string>();
  const add = (label: string, url: string | undefined, internalPath?: string) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    links.push({ label, url, ...(internalPath ? { internalPath } : {}) });
  };

  for (const art of artifacts ?? []) {
    if (art.kind === 'game-project' && art.projectId) {
      const path = `/studios/game?game=${encodeURIComponent(art.projectId)}`;
      add(art.title ? `Play ${art.title}` : PA_LABELS.linkGameStudio, `${base}${path}`, path);
    } else if (art.kind === 'design-project' && art.projectId) {
      const path = `/design/projects/${encodeURIComponent(art.projectId)}`;
      const externalUrl = art.url && /^https?:\/\//i.test(art.url) ? art.url : `${base}${path}`;
      add(art.title ? `Preview ${art.title}` : 'Preview Design', externalUrl, art.url ? undefined : path);
    } else if (art.kind === 'motion-project' && art.projectId) {
      const path = `/editor/${encodeURIComponent(art.projectId)}`;
      add(art.title ? `Edit ${art.title}` : PA_LABELS.linkMotionStudio, `${base}${path}`, path);
    } else if (art.kind === 'motion-export' && (art.downloadUrl || art.url)) {
      const dl = ensureFileContentDownloadParam(art.downloadUrl ?? art.url);
      if (dl) add(art.title ? `Download ${art.title}` : 'Download Video', dl.startsWith('http') ? dl : `${base}${dl}`);
    } else if (art.kind === 'asset-image' || art.kind === 'asset-video' || art.kind === 'asset-audio') {
      const urls = resolveAssetMediaUrls(art.assetId, art.versionId, base);
      const dl = ensureFileContentDownloadParam(
        urls.downloadUrl ?? art.downloadUrl ?? art.previewUrl ?? urls.previewUrl ?? art.url,
      );
      const abs = dl ? (dl.startsWith('http') ? dl : `${base}${dl}`) : undefined;
      const fallbackLabel = art.kind === 'asset-video' ? 'Download Video' : art.kind === 'asset-audio' ? 'Download Audio' : 'Download Image';
      add(art.title ? `Download ${art.title}` : fallbackLabel, abs);
    } else if (art.downloadUrl || art.previewUrl || art.url) {
      const raw = art.downloadUrl ?? art.previewUrl ?? art.url;
      const abs = raw ? (raw.startsWith('http') ? raw : `${base}${raw.startsWith('/') ? '' : '/'}${raw}`) : undefined;
      add(art.title ? `Open ${art.title}` : 'Open Deliverable', abs);
    }
  }

  // Reserve the final slot for the task link so large artifact sets never evict /agent/<chatId>.
  const limited = links.slice(0, 5);
  const agentPath = internalAgentPath(chatId);
  const agentUrl = `${base}${agentPath}`;
  if (!limited.some((item) => item.url === agentUrl)) {
    limited.push({ label: 'View task', url: agentUrl, internalPath: agentPath });
  }
  return limited;
}

export function buildSessionActions(
  chatId: string,
  state: string,
  approvals: ReadonlyArray<{ id: string; title: string }>,
  hasDeployableProject: boolean,
): PersonalAgentActionButton[] {
  const actions: PersonalAgentActionButton[] = [];
  if (approvals.length > 0) {
    const first = approvals[0]!;
    actions.push({ id: `approve-${first.id}`, label: 'Approve', kind: 'approve', chatId, targetId: first.id });
    actions.push({ id: `reject-${first.id}`, label: 'Reject', kind: 'reject', chatId, targetId: first.id });
  }
  if (state === 'running') {
    actions.push({ id: `stop-${chatId}`, label: 'Stop', kind: 'stop', chatId });
  }
  if (hasDeployableProject) {
    actions.push({ id: `deploy-${chatId}`, label: 'Publish live', kind: 'deploy', chatId });
  }
  actions.push({ id: `focus-${chatId}`, label: 'Focus', kind: 'focus', chatId });
  return actions.slice(0, 4);
}

export async function resolveSessionTarget(
  ctx: PersonalAgentMetaToolContext,
  target?: string,
  listCache?: ManagedSessionSummary[],
): Promise<ManagedSessionSummary | null> {
  const list = listCache ?? (await ctx.sessions.listSessions(ctx.owner));
  if (list.length === 0) return null;
  const trimmed = target?.trim();
  if (!trimmed) {
    const profile = await ctx.store.getProfile(ctx.owner);
    if (profile.activeWorkerChatId) {
      const active = list.find((s) => s.chatId === profile.activeWorkerChatId);
      if (active) return active;
    }
    return list[0] ?? null;
  }
  const indexMatch = /^#?(\d+)$/.exec(trimmed);
  if (indexMatch) {
    const idx = Number.parseInt(indexMatch[1]!, 10) - 1;
    if (idx >= 0 && idx < list.length) return list[idx]!;
  }
  const lower = trimmed.toLowerCase();
  return (
    list.find((s) => s.chatId === trimmed)
    ?? list.find((s) => s.chatId.toLowerCase().startsWith(lower))
    ?? list.find((s) => s.title.toLowerCase().includes(lower))
    ?? null
  );
}

export async function toolSessionsList(
  ctx: PersonalAgentMetaToolContext,
): Promise<MetaToolResult<ManagedSessionSummary[]>> {
  const list = await ctx.sessions.listSessions(ctx.owner);
  return {
    data: list,
    toolCall: {
      name: 'sessions_list',
      summary: `${list.length} session${list.length === 1 ? '' : 's'}`,
      ok: true,
    },
  };
}

export async function toolSessionsInspect(
  ctx: PersonalAgentMetaToolContext,
  target?: string,
): Promise<MetaToolResult<ManagedSessionDetail | null>> {
  const resolved = await resolveSessionTarget(ctx, target);
  if (!resolved) {
    return {
      data: null,
      toolCall: { name: 'sessions_inspect', summary: 'Session not found', ok: false },
    };
  }
  const detail = await ctx.sessions.inspectSession(ctx.owner, resolved.chatId);
  return {
    data: detail,
    toolCall: {
      name: 'sessions_inspect',
      summary: detail ? `${detail.title} (${detail.state})` : 'Not found',
      ok: Boolean(detail),
    },
  };
}

export async function toolSessionsSearch(
  ctx: PersonalAgentMetaToolContext,
  query: string,
): Promise<MetaToolResult<ManagedSessionSummary[]>> {
  const q = query.trim();
  const matches = q ? await ctx.sessions.searchSessions(ctx.owner, q) : await ctx.sessions.listSessions(ctx.owner);
  return {
    data: matches,
    toolCall: {
      name: 'sessions_search',
      summary: `${matches.length} match${matches.length === 1 ? '' : 'es'} for "${q.slice(0, 32)}"`,
      ok: true,
    },
  };
}

type SessionTurnInputBase = {
  text: string;
  requestId: string;
  platform?: ChannelPlatform;
  channelId?: string;
  model?: string;
  paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
  attachments?: ChannelUploadedAttachment[];
  persona?: string;
};

async function runSessionTurnTool(
  ctx: PersonalAgentMetaToolContext,
  mode: { kind: 'create'; title: string } | { kind: 'send'; chatId: string; title?: string },
  input: SessionTurnInputBase,
): Promise<MetaToolResult<ChannelSuperAgentTurnResult>> {
  const memories = await ctx.store.listMemories(ctx.owner);
  const sharedParams = {
    text: input.text,
    hiddenInstructions: buildWorkerHiddenInstructions(memories, input.platform, input.persona),
    requestId: input.requestId,
    model: input.model,
    paidGenerationPolicy: input.paidGenerationPolicy,
    channelId: input.channelId,
    attachments: input.attachments,
  };
  const result = mode.kind === 'create'
    ? await ctx.sessions.createAndRunSession(ctx.owner, { ...sharedParams, title: mode.title })
    : await ctx.sessions.sendToSession(ctx.owner, { ...sharedParams, chatId: mode.chatId, title: mode.title });
  await ctx.store.updateProfile(ctx.owner, { activeWorkerChatId: result.chatId });
  const isCreate = mode.kind === 'create';
  return {
    data: result,
    toolCall: {
      name: isCreate ? 'sessions_create_and_run' : 'sessions_send',
      summary: `${isCreate ? 'Started' : 'Continued'} ${result.chatId.slice(0, 8)} (${result.state})`,
      ok: result.state !== 'failed',
    },
  };
}

export async function toolSessionsCreateAndRun(
  ctx: PersonalAgentMetaToolContext,
  input: SessionTurnInputBase & { title: string },
): Promise<MetaToolResult<ChannelSuperAgentTurnResult>> {
  return runSessionTurnTool(ctx, { kind: 'create', title: input.title }, input);
}

export async function toolSessionsSend(
  ctx: PersonalAgentMetaToolContext,
  input: SessionTurnInputBase & { chatId: string; title?: string },
): Promise<MetaToolResult<ChannelSuperAgentTurnResult>> {
  return runSessionTurnTool(ctx, { kind: 'send', chatId: input.chatId, title: input.title }, input);
}

export async function toolSessionsControl(
  ctx: PersonalAgentMetaToolContext,
  input: {
    chatId: string;
    action: 'stop' | 'approve' | 'reject';
    approvalId?: string;
  },
): Promise<MetaToolResult<{ ok: boolean; message: string; turnResult?: ChannelSuperAgentTurnResult }>> {
  if (input.action === 'stop') {
    await ctx.sessions.stopSession(ctx.owner, input.chatId);
    return {
      data: { ok: true, message: `Stopped session ${input.chatId.slice(0, 8)}.` },
      toolCall: { name: 'sessions_control', summary: `stop ${input.chatId.slice(0, 8)}`, ok: true },
    };
  }
  const detail = await ctx.sessions.inspectSession(ctx.owner, input.chatId);
  const requestedApprovalId = input.approvalId?.trim() || undefined;
  const targetApproval = requestedApprovalId
    ? detail?.approvals.find((a) => a.id === requestedApprovalId)
    : detail?.approvals[0];
  if (!targetApproval) {
    return {
      data: {
        ok: false,
        message: requestedApprovalId
          ? 'That approval request is no longer pending or has already been resolved.'
          : 'No pending approval found for that session.',
      },
      toolCall: {
        name: 'sessions_control',
        summary: requestedApprovalId ? 'Stale approval ID' : 'No pending approval',
        ok: false,
      },
    };
  }
  const accepted = input.action === 'approve';
  const updated = await ctx.sessions.answerSessionApproval(
    ctx.owner,
    input.chatId,
    targetApproval.id,
    accepted,
  );
  return {
    data: {
      ok: true,
      message: `${accepted ? 'Approved' : 'Rejected'} "${targetApproval.title}".`,
      turnResult: updated,
    },
    toolCall: {
      name: 'sessions_control',
      summary: `${input.action} ${targetApproval.title.slice(0, 28)}`,
      ok: true,
    },
  };
}

export async function toolSessionsRename(
  ctx: PersonalAgentMetaToolContext,
  chatId: string,
  title: string,
): Promise<MetaToolResult<boolean>> {
  const cleaned = title.trim().slice(0, 80);
  if (!cleaned) {
    return {
      data: false,
      toolCall: { name: 'sessions_rename', summary: 'Empty title', ok: false },
    };
  }
  const ok = await ctx.sessions.renameSession(ctx.owner, chatId, cleaned);
  return {
    data: ok,
    toolCall: {
      name: 'sessions_rename',
      summary: ok ? `Renamed to "${cleaned.slice(0, 28)}"` : 'Session not found',
      ok,
    },
  };
}

function resolveDeployTarget(
  detail: ManagedSessionDetail,
  requestedKind?: ChannelDeployTargetKind,
): { targetKind: ChannelDeployTargetKind; projectId: string } | null {
  const kindMap: Record<string, ChannelDeployTargetKind> = {
    'game-project': 'game',
    'design-project': 'design',
    'motion-project': 'motion',
  };
  const reversed = detail.artifacts.toReversed();
  for (const art of reversed) {
    const mapped = kindMap[art.kind];
    if (!mapped || !art.projectId) continue;
    if (!requestedKind || requestedKind === mapped) {
      return { targetKind: mapped, projectId: art.projectId };
    }
  }
  if (detail.latestProjectKind && detail.latestProjectId) {
    if (!requestedKind || requestedKind === detail.latestProjectKind) {
      return { targetKind: detail.latestProjectKind, projectId: detail.latestProjectId };
    }
  }
  return null;
}

async function resolveWorkspaceDeployTarget(
  ctx: PersonalAgentMetaToolContext,
  input: {
    chatId?: string;
    targetKind?: ChannelDeployTargetKind;
    projectId?: string;
  },
): Promise<{ targetKind: ChannelDeployTargetKind; projectId: string } | null> {
  if (input.targetKind && input.projectId) {
    return { targetKind: input.targetKind, projectId: input.projectId };
  }
  let targetDetail: ManagedSessionDetail | null = null;
  if (input.chatId) {
    targetDetail = await ctx.sessions.inspectSession(ctx.owner, input.chatId);
  } else {
    const list = await ctx.sessions.listSessions(ctx.owner);
    const active = await resolveSessionTarget(ctx, undefined, list);
    if (active) targetDetail = await ctx.sessions.inspectSession(ctx.owner, active.chatId);
    if (!targetDetail || !resolveDeployTarget(targetDetail, input.targetKind)) {
      for (const s of list) {
        if (input.targetKind && s.latestProjectKind !== input.targetKind) continue;
        if (s.latestProjectKind && s.latestProjectId) {
          targetDetail = await ctx.sessions.inspectSession(ctx.owner, s.chatId);
          if (targetDetail && resolveDeployTarget(targetDetail, input.targetKind)) break;
        }
      }
    }
  }
  return targetDetail ? resolveDeployTarget(targetDetail, input.targetKind) : null;
}

export async function toolWorkspaceDeploy(
  ctx: PersonalAgentMetaToolContext,
  input: {
    action: 'publish' | 'status' | 'stop';
    chatId?: string;
    targetKind?: ChannelDeployTargetKind;
    projectId?: string;
    requireApproval?: boolean;
    channelPlatform?: ChannelPlatform;
  },
): Promise<MetaToolResult<ChannelDeployResult | { status: 'error'; message: string }>> {
  const toolName = input.action === 'stop'
    ? 'workspace_deploy_stop'
    : input.action === 'status'
      ? 'workspace_deploy_status'
      : 'workspace_publish';
  if (!ctx.deploy) {
    return {
      data: { status: 'error', message: 'Publishing is not configured on this server.' },
      toolCall: { name: toolName, summary: 'Deploy unavailable', ok: false },
    };
  }
  const target = await resolveWorkspaceDeployTarget(ctx, input);
  if (!target) {
    const message = input.action === 'stop'
      ? 'No published game, website, or video project was found to stop. Use /deploy stop <game|design|motion> <projectId> or focus the target session first.'
      : input.action === 'status'
        ? 'No published game, website, or video project was found to check. Use /deploy status <game|design|motion> <projectId> or focus a session first.'
        : 'There is no finished game, website, or video to publish yet. Ask me to build one first, or select an existing session from the right panel.';
    return {
      data: { status: 'error', message },
      toolCall: { name: toolName, summary: 'No deployable project', ok: false },
    };
  }

  const isNotPublishedError = (err: unknown): boolean => {
    if (!err || typeof err !== 'object') return false;
    const rec = err as { code?: unknown; status?: unknown };
    return rec.code === 'NOT_FOUND' || rec.status === 404;
  };

  let res: ChannelDeployResult;
  if (input.action === 'status') {
    res = await ctx.deploy.getPublicationStatus(ctx.owner, {
      targetKind: target.targetKind,
      projectId: target.projectId,
    });
  } else if (input.action === 'stop') {
    try {
      res = await ctx.deploy.stopPublication(ctx.owner, {
        targetKind: target.targetKind,
        projectId: target.projectId,
        requireApproval: Boolean(input.requireApproval),
        channelPlatform: input.channelPlatform ?? 'feishu',
      });
    } catch (err) {
      if (!isNotPublishedError(err)) throw err;
      res = { status: 'not_published', targetKind: target.targetKind, projectId: target.projectId };
    }
  } else {
    res = await ctx.deploy.publishProject(ctx.owner, {
      targetKind: target.targetKind,
      projectId: target.projectId,
      requireApproval: Boolean(input.requireApproval),
      channelPlatform: input.channelPlatform ?? 'feishu',
    });
  }
  const ok = input.action === 'stop'
    ? res.status === 'stopped' || res.status === 'approval_required'
    : input.action === 'status'
      ? true
      : res.status === 'published' || res.status === 'approval_required';
  return {
    data: res,
    toolCall: {
      name: toolName,
      summary: `${target.targetKind} ${res.status}`,
      ok,
    },
  };
}

export async function toolWorkspacePublish(
  ctx: PersonalAgentMetaToolContext,
  input: {
    chatId?: string;
    targetKind?: ChannelDeployTargetKind;
    requireApproval?: boolean;
    channelPlatform?: ChannelPlatform;
  },
): Promise<MetaToolResult<ChannelDeployResult | { status: 'error'; message: string }>> {
  return toolWorkspaceDeploy(ctx, { action: 'publish', ...input });
}
