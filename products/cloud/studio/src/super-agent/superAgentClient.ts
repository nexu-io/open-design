import { deletedChatIds } from './deletedChats';
import type { BrowserScreenshotResult } from '../../../shared/browser';
import type { PreviewKind } from '../../../shared/game-asset-preview';
import { assetMediaUrl, assetVersion } from '../../../shared/asset-library';
import type { Modality } from '../../../shared/gateway';
import { DEFAULT_SUPER_AGENT_PREFERENCES, SUPER_AGENT_API } from '../../../shared/super-agent-shell';
import type {
  SuperAgentArtifact,
  SuperAgentChat,
  SuperAgentChatSummary,
  SuperAgentEngine,
  SuperAgentExternalHandoff,
  SuperAgentExternalTaskSummary,
  SuperAgentFeedbackReason,
  SuperAgentFeedbackScene,
  SuperAgentIntent,
  SuperAgentInteractionTrack,
  SuperAgentModeId,
  SuperAgentPermissionMode,
  SuperAgentPreferences,
  SuperAgentResourceAttachment,
  SuperAgentResourceCatalog,
  SuperAgentTurnFeedback,
  SuperAgentTurnFeedbackAction,
  SuperAgentTurnInput,
} from '../../../shared/super-agent';
import { applyChatPatch, type SuperAgentChatPatch } from '../../../shared/super-agent-stream';
import { uploadLibraryAsset } from '../motion/assetClient';
import { createGameEventSource, gameFetch, gamePageHideHandler, onGameApiDispose } from '../gameHostBoundary/api';
import { AssetUploadError } from '../motion/assetUploadError';
import { isClientCacheEnabled } from '../utils/clientCacheMode';
import { isCloudFeatureEnabled } from '../utils/cloudFeatures';
import { getCachedCloudDisklessMode, isKnownCloudGuest, subscribeCloudDisklessMode } from '../utils/cloudRuntime';
import { getPrivateCacheEpoch, getPrivateSwrIdentity, subscribePrivateCacheInvalidation } from '../motion/swrCache';
import { readV2ShareReferral } from '../motion/trackingV2';
import {
  ANNOTATION_PNG_MAX_BYTES,
  compressAnnotationPngDataUrl,
  estimateDataUrlDecodedBytes,
} from './annotationImageCompression';
import { isDesktopLocalRuntimeId } from '../local-agent/desktopLocalAgentRuntime';
import { isLocalAgentChatId } from '../local-agent/localAgentProjection';
import {
  approveLocalAction,
  createLocalChat,
  deleteLocalChat,
  getChatCapabilities,
  getLocalChat,
  peekLocalChat,
  prefetchLocalChat,
  startLocalTurn,
  stopLocalChat,
  subscribeLocalChat,
  updateLocalChat,
  type SuperAgentChatCapabilities,
} from '../local-agent/localAgentSuperAgentAdapter';

export { getChatCapabilities, type SuperAgentChatCapabilities };

export function resolveChatTransport(
  id?: string | null,
  runtimeId?: string | null,
): 'local' | 'cloud' {
  return isLocalAgentChatId(id) || isDesktopLocalRuntimeId(runtimeId) ? 'local' : 'cloud';
}

function assertCloudChatId(id: string | null | undefined, operation: string): void {
  if (isLocalAgentChatId(id)) {
    throw Object.assign(
      new Error(`${operation} is not supported for local agent sessions.`),
      { status: 400, code: 'LOCAL_CHAT_UNSUPPORTED' },
    );
  }
}

const MAX_CACHED_CHATS = 24;
const CHAT_CACHE_TTL_MS = 30_000;
const CHAT_LIST_TTL_MS = 15_000;
const RESOURCES_TTL_MS = 30_000;

let chatCacheGeneration = 0;
let listCacheGeneration = 0;
let resourcesCacheGeneration = 0;
let cacheOwner: string | undefined;

export function superAgentCacheOwner(): string {
  return getCachedCloudDisklessMode() ? `cloud:${getPrivateSwrIdentity() ?? ''}|${getPrivateCacheEpoch()}` : 'local';
}

export function subscribeSuperAgentCacheOwner(listener: () => void): () => void {
  const unsubscribeIdentity = subscribePrivateCacheInvalidation(listener);
  const unsubscribeMode = subscribeCloudDisklessMode(listener);
  return () => {
    unsubscribeIdentity();
    unsubscribeMode();
  };
}

function synchronizeCacheOwner(): string {
  const owner = superAgentCacheOwner();
  if (owner !== cacheOwner) {
    if (cacheOwner !== undefined) clearSuperAgentCache();
    cacheOwner = owner;
  }
  return owner;
}

const chatCache = new Map<string, { value: SuperAgentChat; expiresAt: number }>();
const chatSnapshotListeners = new Set<(chat: SuperAgentChat) => void>();
const inflightChats = new Map<string, Promise<{ conversation: SuperAgentChat }>>();

let chatListCache: { value: SuperAgentChatSummary[]; externalTasks: SuperAgentExternalTaskSummary[]; expiresAt: number } | null = null;
let inflightChatList: Promise<{ conversations: SuperAgentChatSummary[]; externalTasks: SuperAgentExternalTaskSummary[] }> | null = null;

const resourcesCache = new Map<string, { value: SuperAgentResourceCatalog; expiresAt: number }>();
const inflightResources = new Map<string, Promise<SuperAgentResourceCatalog>>();

type WorkspaceResourceQuery = {
  kind?: string;
  query?: string;
  limit?: number;
  locale?: string;
  modality?: Modality;
  offset?: number;
};

function resourcesCacheKey(params: WorkspaceResourceQuery = {}): string {
  return JSON.stringify([
    params.kind && params.kind !== 'all' ? params.kind : 'all',
    params.query?.trim() ?? '',
    params.limit ?? null,
    params.locale?.trim() ?? '',
    params.modality ?? null,
    params.offset ?? 0,
  ]);
}

function invalidateChatListCache(): void {
  listCacheGeneration++;
  chatListCache = null;
  inflightChatList = null;
}

export function clearSuperAgentCache(): void {
  chatCacheGeneration++;
  listCacheGeneration++;
  resourcesCacheGeneration++;
  chatCache.clear();
  inflightChats.clear();
  chatListCache = null;
  inflightChatList = null;
  resourcesCache.clear();
  inflightResources.clear();
  deletedChatIds.clear();
  activeSilentPublishChatIds.clear();
  reconcilingSilentPublishChatIds.clear();
  clearCachedSuperAgentFileRoots();
}

export function peekCachedSuperAgentChat(id: string): SuperAgentChat | undefined {
  if (isLocalAgentChatId(id)) return peekLocalChat(id);
  synchronizeCacheOwner();
  if (!isClientCacheEnabled()) return undefined;
  const cached = chatCache.get(id);
  return cached && cached.expiresAt > Date.now() ? cached.value : undefined;
}

/**
 * Returns true when an incoming snapshot for the same conversation is older than the
 * currently held snapshot (e.g. a delayed Stop HTTP receipt resolving after a newer turn
 * has already started).
 */
import { mergeMotionDisplayFields, type ChatSnapshotSource } from './motionDisplayMerge';

export function isStaleSuperAgentSnapshot(current: SuperAgentChat | null | undefined, incoming: SuperAgentChat): boolean {
  if (!current || current.id !== incoming.id) return false;
  return incoming.updatedAt < current.updatedAt
    || (incoming.updatedAt === current.updatedAt && incoming.messages.length < current.messages.length);
}

export function seedCachedSuperAgentChat(chat: SuperAgentChat, source: ChatSnapshotSource = 'snapshot'): void {
  if (isLocalAgentChatId(chat.id)) return;
  synchronizeCacheOwner();
  // A turn can start over HTTP before the stream sends anything, even without a cache.
  for (const listener of chatSnapshotListeners) listener(chat);
  if (!isClientCacheEnabled()) return;
  const existing = chatCache.get(chat.id)?.value;
  if (isStaleSuperAgentSnapshot(existing, chat)) return;
  chat = mergeMotionDisplayFields(existing, chat, source);
  chatCache.delete(chat.id);
  chatCache.set(chat.id, { value: chat, expiresAt: Date.now() + CHAT_CACHE_TTL_MS });
  while (chatCache.size > MAX_CACHED_CHATS) {
    const oldest = chatCache.keys().next().value;
    if (!oldest) break;
    chatCache.delete(oldest);
  }

  const cachedSummary = chatListCache?.value.find(item => item.id === chat.id);
  if (cachedSummary && chat.updatedAt >= cachedSummary.updatedAt && chat.state !== cachedSummary.state) {
    invalidateChatListCache();
  }
}

export function prefetchSuperAgentChat(id: string): void {
  if (isLocalAgentChatId(id)) {
    prefetchLocalChat(id);
    return;
  }
  synchronizeCacheOwner();
  if (!isClientCacheEnabled() || !id) return;
  const cached = chatCache.get(id);
  if (cached && cached.expiresAt > Date.now()) return;
  void getSuperAgentChat(id).catch(() => {});
}

export function peekCachedSuperAgentChatList(): SuperAgentChatSummary[] | undefined {
  synchronizeCacheOwner();
  if (!isClientCacheEnabled()) return undefined;
  return chatListCache && chatListCache.expiresAt > Date.now() ? chatListCache.value : undefined;
}

export function peekCachedSuperAgentExternalTasks(): SuperAgentExternalTaskSummary[] | undefined {
  synchronizeCacheOwner();
  if (!isClientCacheEnabled()) return undefined;
  return chatListCache && chatListCache.expiresAt > Date.now() ? chatListCache.externalTasks : undefined;
}

export function peekCachedWorkspaceResources(params: WorkspaceResourceQuery = {}): SuperAgentResourceCatalog | undefined {
  synchronizeCacheOwner();
  if (!isClientCacheEnabled()) return undefined;
  const cached = resourcesCache.get(resourcesCacheKey(params));
  return cached && cached.expiresAt > Date.now() ? cached.value : undefined;
}

export function prefetchSuperAgentWorkspace(): void {
  synchronizeCacheOwner();
  if (!isClientCacheEnabled() || isKnownCloudGuest()) return;
  if (!chatListCache || chatListCache.expiresAt <= Date.now()) {
    void listSuperAgentChats().catch(() => {});
  }
  const resKey = resourcesCacheKey({ limit: 48 });
  const resCached = resourcesCache.get(resKey);
  if (!resCached || resCached.expiresAt <= Date.now()) {
    void fetchWorkspaceResources({ limit: 48 }).catch(() => {});
  }
}

async function saRequest<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const owner = synchronizeCacheOwner();
  const response = await gameFetch(`${SUPER_AGENT_API}${path}`, {
    method,
    ...(signal ? { signal } : {}),
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (owner !== superAgentCacheOwner()) throw new DOMException('The active workspace changed.', 'AbortError');
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!response.ok) {
    const error = new Error(typeof data?.error === 'string' ? data.error : `Request failed (${response.status})`);
    throw Object.assign(error, { status: response.status, ...(typeof data?.code === 'string' ? { code: data.code } : {}) });
  }
  return data as T;
}

function emptyGuestResourceCatalog(params: WorkspaceResourceQuery = {}): SuperAgentResourceCatalog {
  return {
    counts: {
      assets: 0,
      brandKits: 0,
      officialBrandKits: 0,
      motionTemplates: 0,
      designTemplates: 0,
      skills: 0,
      designSkills: 0,
      designProjects: 0,
      motionProjects: 0,
      mediaProvidersAvailable: 0,
      workflows: 0,
      models: 0,
      games: 0,
    },
    items: [],
    generatedAt: Date.now(),
    ...(params.kind === 'asset' ? { assetPage: { total: 0, nextOffset: null } } : {}),
  };
}

export async function fetchWorkspaceResources(params: WorkspaceResourceQuery & { signal?: AbortSignal } = {}) {
  synchronizeCacheOwner();
  if (isKnownCloudGuest()) {
    return emptyGuestResourceCatalog(params);
  }
  const key = resourcesCacheKey(params);
  if (isClientCacheEnabled()) {
    const cached = resourcesCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
  }
  if (!params.signal) {
    const pending = inflightResources.get(key);
    if (pending) return pending;
  }

  const search = new URLSearchParams();
  if (params.kind && params.kind !== 'all') search.set('kind', params.kind);
  if (params.query?.trim()) search.set('query', params.query.trim());
  if (params.limit) search.set('limit', String(params.limit));
  if (params.locale?.trim()) search.set('locale', params.locale.trim());
  if (params.modality) search.set('modality', params.modality);
  if (params.offset) search.set('offset', String(params.offset));
  const qs = search.toString();
  const gen = resourcesCacheGeneration;
  const run = saRequest<SuperAgentResourceCatalog>(`/resources${qs ? `?${qs}` : ''}`, 'GET', undefined, params.signal).then(res => {
    if (!isCloudFeatureEnabled('opentvCloud') && res.items.some(item => item.kind === 'tv-project')) {
      res = { ...res, items: res.items.filter(item => item.kind !== 'tv-project') };
    }
    if (isClientCacheEnabled() && gen === resourcesCacheGeneration) {
      resourcesCache.set(key, { value: res, expiresAt: Date.now() + RESOURCES_TTL_MS });
    }
    return res;
  });
  if (params.signal) return run;
  inflightResources.set(key, run);
  return run.finally(() => {
    if (inflightResources.get(key) === run) inflightResources.delete(key);
  });
}

export async function getSuperAgentPreferences(signal?: AbortSignal) {
  if (isKnownCloudGuest()) {
    return { preferences: { ...DEFAULT_SUPER_AGENT_PREFERENCES } };
  }
  return saRequest<{ preferences: SuperAgentPreferences }>('/preferences', 'GET', undefined, signal);
}

export async function updateSuperAgentPreferences(patch: Partial<SuperAgentPreferences>) {
  return saRequest<{ preferences: SuperAgentPreferences }>('/preferences', 'PATCH', patch);
}

export const SILENT_PUBLISH_CHAT_PREFIX = '__opengame_publish_bg__:';

const activeSilentPublishChatIds = new Set<string>();
const reconcilingSilentPublishChatIds = new Set<string>();
const ensurePageHideSilentChatCleanup = gamePageHideHandler(() => {
  for (const id of activeSilentPublishChatIds) {
    try {
      void gameFetch(`${SUPER_AGENT_API}/chats/${encodeURIComponent(id)}/stop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
        keepalive: true,
      }).catch(() => {});
    } catch {
      // Best-effort stop during page unload.
    }
  }
}, clearSuperAgentCache);

/**
 * Registers an active silent background publish chat for the current page session so
 * `pagehide` sends a best-effort stop and reload reconciliation leaves in-flight work intact.
 */
export function trackSilentPublishChat(id: string): () => void {
  synchronizeCacheOwner();
  activeSilentPublishChatIds.add(id);
  ensurePageHideSilentChatCleanup();
  return () => {
    activeSilentPublishChatIds.delete(id);
  };
}

export function isSilentPublishChat(chat: Pick<SuperAgentChatSummary, 'title'>): boolean {
  return typeof chat.title === 'string' && chat.title.startsWith(SILENT_PUBLISH_CHAT_PREFIX);
}

function reconcileOrphanedSilentPublishChats(list: SuperAgentChatSummary[] | undefined): void {
  if (!Array.isArray(list)) return;
  for (const chat of list) {
    if (!isSilentPublishChat(chat)) continue;
    if (activeSilentPublishChatIds.has(chat.id) || reconcilingSilentPublishChatIds.has(chat.id)) continue;
    reconcilingSilentPublishChatIds.add(chat.id);
    const needsStop = chat.state === 'running' || chat.state === 'waiting';
    void (async () => {
      try {
        if (needsStop) await stopSuperAgentChat(chat.id).catch(() => {});
        await deleteSuperAgentChat(chat.id).catch(() => {});
      } finally {
        reconcilingSilentPublishChatIds.delete(chat.id);
      }
    })();
  }
}

function filterVisibleChats(list: SuperAgentChatSummary[] | undefined): SuperAgentChatSummary[] {
  reconcileOrphanedSilentPublishChats(list);
  return Array.isArray(list) ? list.filter(chat => !isSilentPublishChat(chat)) : [];
}

export async function listSuperAgentChats(gameId?: string, options?: { fresh?: boolean }) {
  synchronizeCacheOwner();
  if (isKnownCloudGuest()) {
    return { conversations: [], externalTasks: [] };
  }
  if (gameId) {
    const res = await saRequest<{ conversations: SuperAgentChatSummary[] }>(`/chats?${new URLSearchParams({ gameId })}`);
    return { conversations: filterVisibleChats(res?.conversations), externalTasks: [] as SuperAgentExternalTaskSummary[] };
  }
  if (!options?.fresh && isClientCacheEnabled() && chatListCache && chatListCache.expiresAt > Date.now()) {
    return { conversations: chatListCache.value, externalTasks: chatListCache.externalTasks };
  }
  if (!options?.fresh && inflightChatList) return inflightChatList;
  const gen = listCacheGeneration;
  const run = saRequest<{ conversations: SuperAgentChatSummary[]; externalTasks?: SuperAgentExternalTaskSummary[] }>('/chats').then(res => {
    const conversations = filterVisibleChats(res?.conversations);
    const externalTasks = !getCachedCloudDisklessMode() && Array.isArray(res?.externalTasks) ? res.externalTasks : [];
    if (isClientCacheEnabled() && gen === listCacheGeneration) {
      chatListCache = { value: conversations, externalTasks, expiresAt: Date.now() + CHAT_LIST_TTL_MS };
    }
    return { conversations, externalTasks };
  });
  inflightChatList = run;
  return run.finally(() => {
    if (inflightChatList === run) inflightChatList = null;
  });
}

export async function dismissExternalSuperAgentTask(studio: 'game', projectId: string) {
  invalidateChatListCache();
  return saRequest<{ dismissed: boolean }>(`/external-tasks/${encodeURIComponent(studio)}/${encodeURIComponent(projectId)}/dismiss`, 'POST');
}

export async function createSuperAgentChat(body: {
  title?: string;
  intent?: SuperAgentIntent;
  initialArtifact?: Partial<SuperAgentArtifact>;
  externalHandoff?: SuperAgentExternalHandoff;
  runtimeId?: string;
  engine?: SuperAgentEngine;
  model?: string;
  permissionMode?: SuperAgentPermissionMode;
  interactionTrack?: SuperAgentInteractionTrack;
  supportsChoiceCard?: boolean;
  /** Originating public share link ID (`share_id`) carried into Super Agent `work_created.ref_share_id`. */
  refShareId?: string;
  /** Creating again with the same ID returns the same conversation. */
  requestId?: string;
  /**
   * The first message, started in the same request. If it cannot start, the conversation is not kept and the
   * request fails with the turn's error (OPEND-6641).
   */
  turn?: SuperAgentTurnInput;
} = {}) {
  const isCloudCompanionCreation = Boolean(body.initialArtifact || body.externalHandoff);
  if (!isCloudCompanionCreation && (isDesktopLocalRuntimeId(body.runtimeId) || isDesktopLocalRuntimeId(body.turn?.runtimeId))) {
    return createLocalChat({
      title: body.title,
      engine: body.engine,
      model: body.model,
      turn: body.turn,
    });
  }
  const normalizedBody =
    isCloudCompanionCreation && isDesktopLocalRuntimeId(body.runtimeId)
      ? { ...body, runtimeId: undefined, engine: undefined, model: undefined }
      : body;
  invalidateChatListCache();
  const resolvedRefShareId = normalizedBody.refShareId ?? readV2ShareReferral().refShareId;
  const payload = resolvedRefShareId && normalizedBody.refShareId === undefined
    ? { ...normalizedBody, refShareId: resolvedRefShareId }
    : normalizedBody;
  let res: { conversation: SuperAgentChat; turnStarted?: boolean };
  try {
    res = await saRequest<{ conversation: SuperAgentChat; turnStarted?: boolean }>('/chats', 'POST', payload);
  } catch (error) {
    // Another tab may have listed the conversation before the server removed it.
    invalidateChatListCache();
    throw error;
  }
  if (res?.conversation) seedCachedSuperAgentChat(res.conversation);
  // A server from before OPEND-6641 (still serving during a rolling deploy) creates the conversation and ignores
  // the message: start it the old way.
  if (body.turn && res?.conversation && !res.turnStarted) {
    return { conversation: (await startSuperAgentTurn(res.conversation.id, body.turn)).conversation };
  }
  return { conversation: res.conversation };
}

export async function getSuperAgentChat(id: string, { fresh = false, signal }: { fresh?: boolean; signal?: AbortSignal } = {}) {
  if (isLocalAgentChatId(id)) {
    return getLocalChat(id, { fresh });
  }
  synchronizeCacheOwner();
  if (!fresh && isClientCacheEnabled()) {
    const cached = chatCache.get(id);
    if (cached && cached.expiresAt > Date.now()) {
      return { conversation: cached.value };
    }
  }
  const path = `/chats/${encodeURIComponent(id)}`;
  // A subscription owns its cancellable read. Only show() can commit it after checking for newer frames.
  if (signal) return saRequest<{ conversation: SuperAgentChat }>(path, 'GET', undefined, signal);
  const existing = inflightChats.get(id);
  if (existing) return existing;

  const gen = chatCacheGeneration;
  const run = saRequest<{ conversation: SuperAgentChat }>(path).then(res => {
    if (isClientCacheEnabled() && gen === chatCacheGeneration && res?.conversation) {
      seedCachedSuperAgentChat(res.conversation);
    }
    return res;
  });
  inflightChats.set(id, run);
  return run.finally(() => {
    if (inflightChats.get(id) === run) inflightChats.delete(id);
  });
}

export async function updateSuperAgentChat(
  id: string,
  patch: {
    title?: string;
    pinned?: boolean;
    activeArtifactId?: string | null;
    permissionMode?: SuperAgentPermissionMode;
    addArtifact?: Partial<SuperAgentArtifact>;
    removeArtifactId?: string;
  },
) {
  if (isLocalAgentChatId(id)) {
    return updateLocalChat(id, {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.activeArtifactId !== undefined ? { activeArtifactId: patch.activeArtifactId } : {}),
    });
  }
  invalidateChatListCache();
  const res = await saRequest<{ conversation: SuperAgentChat }>(`/chats/${encodeURIComponent(id)}`, 'PATCH', patch);
  if (res?.conversation) seedCachedSuperAgentChat(res.conversation, 'http-patch');
  return res;
}

export async function deleteSuperAgentChat(id: string) {
  if (isLocalAgentChatId(id)) {
    return deleteLocalChat(id);
  }
  chatCache.delete(id);
  inflightChats.delete(id);
  invalidateChatListCache();
  const result = await saRequest<{ deleted: boolean }>(`/chats/${encodeURIComponent(id)}`, 'DELETE');
  deletedChatIds.add(id);
  return result;
}

export async function startSuperAgentTurn(id: string, input: SuperAgentTurnInput) {
  if (isLocalAgentChatId(id)) {
    return startLocalTurn(id, input);
  }
  invalidateChatListCache();
  const res = await saRequest<{ conversation: SuperAgentChat }>(`/chats/${encodeURIComponent(id)}/turn`, 'POST', input);
  if (res?.conversation) seedCachedSuperAgentChat(res.conversation);
  return res;
}

export async function switchSuperAgentChatModel(id: string, model: string, requestId?: string) {
  assertCloudChatId(id, 'Switching cloud model');
  invalidateChatListCache();
  const res = await saRequest<{ conversation: SuperAgentChat }>(
    `/chats/${encodeURIComponent(id)}/model`,
    'POST',
    { model, ...(requestId ? { requestId } : {}) },
  );
  if (res?.conversation) seedCachedSuperAgentChat(res.conversation);
  return res;
}

export async function enqueueSuperAgentMessage(id: string, input: SuperAgentTurnInput) {
  assertCloudChatId(id, 'Queuing follow-up messages');
  invalidateChatListCache();
  const res = await saRequest<{ conversation: SuperAgentChat }>(`/chats/${encodeURIComponent(id)}/queue`, 'POST', input);
  if (res?.conversation) seedCachedSuperAgentChat(res.conversation);
  return res;
}

export async function updateSuperAgentQueuedMessage(
  id: string,
  queueId: string,
  patch: Omit<Partial<SuperAgentTurnInput>, 'mode'> & { mode?: SuperAgentModeId | null },
) {
  assertCloudChatId(id, 'Updating queued messages');
  invalidateChatListCache();
  const res = await saRequest<{ conversation: SuperAgentChat }>(
    `/chats/${encodeURIComponent(id)}/queue/${encodeURIComponent(queueId)}`,
    'PATCH',
    patch,
  );
  if (res?.conversation) seedCachedSuperAgentChat(res.conversation, 'http-patch');
  return res;
}

export async function deleteSuperAgentQueuedMessage(id: string, queueId: string) {
  assertCloudChatId(id, 'Deleting queued messages');
  invalidateChatListCache();
  const res = await saRequest<{ conversation: SuperAgentChat }>(
    `/chats/${encodeURIComponent(id)}/queue/${encodeURIComponent(queueId)}`,
    'DELETE',
  );
  if (res?.conversation) seedCachedSuperAgentChat(res.conversation);
  return res;
}

export async function sendSuperAgentQueuedMessageNow(id: string, queueId: string) {
  assertCloudChatId(id, 'Sending queued messages');
  invalidateChatListCache();
  const res = await saRequest<{ conversation: SuperAgentChat }>(
    `/chats/${encodeURIComponent(id)}/queue/${encodeURIComponent(queueId)}/send`,
    'POST',
    {},
  );
  if (res?.conversation) seedCachedSuperAgentChat(res.conversation);
  return res;
}

export async function stopSuperAgentChat(id: string) {
  if (isLocalAgentChatId(id)) {
    return stopLocalChat(id);
  }
  invalidateChatListCache();
  const res = await saRequest<{ conversation: SuperAgentChat }>(`/chats/${encodeURIComponent(id)}/stop`, 'POST', {});
  if (res?.conversation) seedCachedSuperAgentChat(res.conversation);
  return res;
}

export async function approveSuperAgentAction(
  id: string,
  approvalId: string,
  accepted: boolean,
  alwaysAllow = false,
) {
  if (isLocalAgentChatId(id)) {
    return approveLocalAction(id, approvalId, accepted);
  }
  invalidateChatListCache();
  const res = await saRequest<{ conversation: SuperAgentChat }>(`/chats/${encodeURIComponent(id)}/approve`, 'POST', {
    approvalId,
    accepted,
    ...(alwaysAllow ? { alwaysAllow: true } : {}),
  });
  if (res?.conversation) seedCachedSuperAgentChat(res.conversation);
  return res;
}

/** `EventSource.CLOSED`: the browser will not reconnect this stream by itself. */
const EVENT_SOURCE_CLOSED = 2;
const STREAM_REOPEN_BASE_MS = 1_000;
const STREAM_REOPEN_MAX_MS = 30_000;
const STREAM_RETRY_MS = 15_000;
const STREAM_SILENCE_MS = 45_000;

export function subscribeSuperAgentChat(
  id: string,
  onChat: (chat: SuperAgentChat) => void,
  onError?: () => void,
): () => void {
  if (isLocalAgentChatId(id)) {
    return subscribeLocalChat(id, onChat, onError);
  }
  if (typeof EventSource === 'undefined') return () => {};
  const owner = synchronizeCacheOwner();
  let source: EventSource;
  // HTTP receipts can advance the watchdog state, but only SSE frames can be patch bases.
  let current = peekCachedSuperAgentChat(id);
  let patchBase: { chat: SuperAgentChat; eventId: string } | null = null;
  let lastActivityAt = 0;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  let resyncInFlight: AbortController | null = null;
  let closed = false;
  let reopenTimer: ReturnType<typeof setTimeout> | null = null;
  let reopenAttempt = 0;
  let unsubscribeOwner = () => {};
  let unsubscribeDispose = () => {};
  const cancelResync = () => {
    resyncInFlight?.abort();
    resyncInFlight = null;
  };
  const stopWatchdog = () => {
    if (watchdog !== null) clearTimeout(watchdog);
    watchdog = null;
  };
  const close = () => {
    if (closed) return;
    closed = true;
    chatSnapshotListeners.delete(trackSnapshot);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
    stopWatchdog();
    cancelResync();
    if (reopenTimer !== null) clearTimeout(reopenTimer);
    reopenTimer = null;
    source.close();
    unsubscribeOwner();
    unsubscribeDispose();
  };
  const isCurrent = () => {
    if (closed) return false;
    if (owner === superAgentCacheOwner()) return true;
    close();
    return false;
  };
  const isActive = () => current?.state === 'running' || current?.state === 'waiting';
  const updateWatchdog = (minDelay = 0) => {
    const hidden = typeof document !== 'undefined' && document.hidden;
    if (closed || hidden || !isActive() || source.readyState === EVENT_SOURCE_CLOSED) {
      stopWatchdog();
      return;
    }
    if (watchdog !== null || resyncInFlight) return;
    const remaining = STREAM_SILENCE_MS - (Date.now() - lastActivityAt);
    watchdog = setTimeout(() => {
      watchdog = null;
      if (Date.now() - lastActivityAt >= STREAM_SILENCE_MS) void resync();
      else updateWatchdog();
    }, Math.max(minDelay, remaining));
  };
  const onVisibilityChange = () => updateWatchdog();
  const trackSnapshot = (next: SuperAgentChat) => {
    if (next.id !== id || next === current || !isCurrent() || isStaleSuperAgentSnapshot(current, next)) return;
    current = next;
    updateWatchdog();
  };
  const show = (next: SuperAgentChat) => {
    current = next;
    seedCachedSuperAgentChat(next);
    onChat(next);
  };
  const showFrame = (next: SuperAgentChat, eventId: string) => {
    patchBase = { chat: next, eventId };
    if (isStaleSuperAgentSnapshot(current, next)) return;
    show(next);
    updateWatchdog();
  };
  const open = () => {
    patchBase = null;
    lastActivityAt = Date.now();
    const stream = createGameEventSource(`${SUPER_AGENT_API}/chats/${encodeURIComponent(id)}/events`);
    source = stream;
    updateWatchdog();
    const recordFrame = () => {
      if (source !== stream || !isCurrent()) return false;
      lastActivityAt = Date.now();
      // Even a frame in the same millisecond supersedes a pending silence check.
      if (resyncInFlight) {
        cancelResync();
        updateWatchdog();
      }
      return true;
    };
    stream.addEventListener('ping', recordFrame);
    stream.addEventListener('chat', event => {
      if (!recordFrame()) return;
      reopenAttempt = 0;
      try {
        showFrame(JSON.parse((event as MessageEvent).data) as SuperAgentChat, (event as MessageEvent).lastEventId);
      } catch {
        /* ignore malformed frame */
      }
    });
    // While a turn runs the server sends only what changed since its previous event.
    stream.addEventListener('chat-patch', event => {
      if (!recordFrame()) return;
      let next: SuperAgentChat | null = null;
      try {
        const patch = JSON.parse((event as MessageEvent).data) as SuperAgentChatPatch;
        if (patchBase && patch.base === patchBase.eventId) next = applyChatPatch(patchBase.chat, patch);
      } catch {
        /* resubscribe below */
      }
      if (next) {
        showFrame(next, (event as MessageEvent).lastEventId);
        return;
      }
      // This view missed an event: subscribe again for the whole conversation.
      source.close();
      if (!closed) open();
    });
    stream.onerror = () => {
      if (source !== stream || !isCurrent()) return;
      onError?.();
      // The browser retries a dropped stream by itself, but a stream answered with an error status (a 503
      // during a rolling deploy) stays closed for good.
      if (stream.readyState === EVENT_SOURCE_CLOSED) {
        stopWatchdog();
        reopenAfterClose();
      }
    };
  };
  const reopenAfterClose = () => {
    if (closed || reopenTimer !== null || resyncInFlight) return;
    const delay = Math.min(STREAM_REOPEN_MAX_MS, STREAM_REOPEN_BASE_MS * 2 ** reopenAttempt);
    reopenAttempt += 1;
    reopenTimer = setTimeout(() => {
      reopenTimer = null;
      void resync();
    }, delay);
  };
  // A stream can close while the watchdog is reading. Let that same request drive recovery.
  const resync = async () => {
    if (!isCurrent() || resyncInFlight || reopenTimer !== null) return;
    const stream = source;
    const controller = new AbortController();
    resyncInFlight = controller;
    let res: { conversation: SuperAgentChat } | undefined;
    try {
      res = await getSuperAgentChat(id, { fresh: true, signal: controller.signal });
    } catch (error) {
      if (controller.signal.aborted || !isCurrent()) return;
      const failure = error as { status?: unknown; name?: unknown } | null;
      const status = failure?.status;
      if (status === 401 || status === 403 || status === 404 || failure?.name === 'AbortError') close();
    } finally {
      if (resyncInFlight === controller) resyncInFlight = null;
    }
    if (controller.signal.aborted || !isCurrent() || source !== stream) return;
    if (!res?.conversation) {
      if (stream.readyState === EVENT_SOURCE_CLOSED) reopenAfterClose();
      else updateWatchdog(STREAM_RETRY_MS);
      return;
    }
    if (!isStaleSuperAgentSnapshot(current, res.conversation)) show(res.conversation);
    if (!isCurrent() || source !== stream) return;
    // Even a completed turn needs a live stream for the next turn in this conversation.
    stream.close();
    open();
  };
  open();
  chatSnapshotListeners.add(trackSnapshot);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
  unsubscribeDispose = onGameApiDispose(close);
  unsubscribeOwner = subscribeSuperAgentCacheOwner(() => { isCurrent(); });
  return close;
}

export function superAgentBrowserEndpoint(
  chatId: string | null,
  tabId: string,
  previewSessionId = 'preview',
) {
  assertCloudChatId(chatId, 'Cloud browser sessions');
  if (chatId) {
    return `${SUPER_AGENT_API}/chats/${encodeURIComponent(chatId)}/browser/${encodeURIComponent(tabId)}`;
  }
  return `${SUPER_AGENT_API}/browser/${encodeURIComponent(previewSessionId)}/${encodeURIComponent(tabId)}`;
}

/** Releases the server-side headless browser tab when the viewer closes or deletes a web tab. */
export function closeSuperAgentBrowserTab(
  chatId: string | null,
  tabId: string,
  previewSessionId = 'preview',
): Promise<void> {
  if (isLocalAgentChatId(chatId)) return Promise.resolve();
  return gameFetch(superAgentBrowserEndpoint(chatId, tabId, previewSessionId), { method: 'DELETE' }).then(
    () => undefined,
    () => undefined,
  );
}

/** Uploads a PNG annotation screenshot for a chat or standalone preview session and returns its serving URL + workspace path. */
export async function uploadSuperAgentAnnotationImage(
  chatId: string | null,
  dataUrl: string,
  previewSessionId = 'preview',
  signal?: AbortSignal,
): Promise<{ id: string; screenshotUrl: string; screenshotPath: string }> {
  assertCloudChatId(chatId, 'Uploading annotation images');
  const endpoint = chatId
    ? `${SUPER_AGENT_API}/chats/${encodeURIComponent(chatId)}/annotations`
    : `${SUPER_AGENT_API}/preview-annotations/${encodeURIComponent(previewSessionId)}`;
  const response = await gameFetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dataUrl }),
    signal,
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value?.error || `HTTP ${response.status}`);
  return value as { id: string; screenshotUrl: string; screenshotPath: string };
}

/** Spend at most nine seconds on the optional image before submitting annotation metadata. */
export async function tryUploadSuperAgentAnnotationScreenshot(
  chatId: string | null,
  capture: (signal: AbortSignal) => Promise<string | null>,
  previewSessionId?: string,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>(resolve => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, 9_000);
  });

  const upload = async () => {
    const dataUrl = await capture(controller.signal);
    if (!dataUrl || controller.signal.aborted) return null;
    const compressed = await compressAnnotationPngDataUrl(dataUrl);
    if (estimateDataUrlDecodedBytes(compressed) >= ANNOTATION_PNG_MAX_BYTES) return null;
    controller.signal.throwIfAborted();
    return uploadSuperAgentAnnotationImage(chatId, compressed, previewSessionId, controller.signal);
  };
  try {
    return await Promise.race([upload(), deadline]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Captures a server-rendered PNG snapshot of a same-origin Design or Game HTML preview. */
export async function captureSuperAgentPreviewSnapshot(
  chatId: string,
  previewPath: string,
  width?: number,
  height?: number,
  signal?: AbortSignal,
): Promise<BrowserScreenshotResult> {
  assertCloudChatId(chatId, 'Capturing cloud preview snapshots');
  const response = await gameFetch(`${SUPER_AGENT_API}/chats/${encodeURIComponent(chatId)}/preview-snapshot`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      path: previewPath,
      ...(typeof width === 'number' ? { width } : {}),
      ...(typeof height === 'number' ? { height } : {}),
    }),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value?.error || `HTTP ${response.status}`);
  return value as BrowserScreenshotResult;
}

function isMediaLibraryCandidate(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime === 'image/svg+xml' || /\.svgz?$/i.test(file.name)) return false;
  if (/^image\/(?:png|jpeg|jpg|webp|gif|avif)$/.test(mime)) return true;
  if (/^(?:video|audio)\//.test(mime)) return true;
  return /\.(?:png|jpe?g|webp|gif|avif|mp4|mov|webm|mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name);
}

/** The file's path inside a picked folder, or its name. */
function uploadPath(file: File): string {
  const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
  return relative || file.name;
}

/**
 * Uploads any file. Locally, raster images/video/audio go to Asset Library when supported and other files go to
 * general Super Agent uploads. In the cloud every file goes to the conversation's uploads, where the cloud
 * Agent can read it (OPEND-6095).
 */
export async function uploadSuperAgentFile(
  file: File,
  relativePath?: string,
  options?: { chatId?: string; signal?: AbortSignal },
): Promise<SuperAgentResourceAttachment> {
  assertCloudChatId(options?.chatId, 'Uploading files to cloud');
  if (!getCachedCloudDisklessMode() && isMediaLibraryCandidate(file)) {
    try {
      const asset = await uploadLibraryAsset(file);
      const current = assetVersion(asset);
      return {
        id: asset.id,
        kind: 'asset',
        title: asset.name,
        subtitle: current?.model || current?.source || asset.modality,
        modality: asset.modality,
        versionId: asset.currentVersionId,
        previewUrl: assetMediaUrl(asset.id, asset.currentVersionId),
      };
    } catch (error) {
      if (error instanceof AssetUploadError && (error.reason === 'size' || error.reason === 'unreadable')) {
        throw error;
      }
      // Fall through to general file upload when media library doesn't accept this file variant
    }
  }

  if (!file.size) {
    throw new Error('Uploaded file cannot be empty');
  }
  const chatId = options?.chatId?.trim();
  const response = await gameFetch(`${SUPER_AGENT_API}/uploads`, {
    method: 'POST',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name || 'uploaded-file.txt'),
      'X-File-Path': encodeURIComponent(relativePath || uploadPath(file)),
      ...(chatId ? { 'X-Super-Agent-Chat-Id': chatId } : {}),
    },
    body: file,
    ...(options?.signal ? { signal: options.signal } : {}),
  });
  const value = await response.json().catch(() => null);
  if (!response.ok || !value?.attachment) {
    throw Object.assign(new Error(value?.error || `HTTP ${response.status}`), { status: response.status });
  }
  return value.attachment as SuperAgentResourceAttachment;
}

interface RegisteredFileRootEntry {
  rootId: string;
  rootKey: string;
  label: string;
  expiresAt: number;
}

const FILE_ROOT_REFRESH_SKEW_MS = 60_000;
const REGISTERED_ROOT_KEY_RE = /^registered:([a-f0-9]{32})$/;
let fileRootCacheGeneration = 0;
const registeredFileRoots = new Map<string, RegisteredFileRootEntry>();
const registeredDirByRootId = new Map<string, string>();
const pendingFileRootRegistrations = new Map<string, Promise<RegisteredFileRootEntry>>();

export function clearCachedSuperAgentFileRoots(): void {
  fileRootCacheGeneration += 1;
  registeredFileRoots.clear();
  registeredDirByRootId.clear();
  pendingFileRootRegistrations.clear();
}

export async function registerSuperAgentFileRoot(
  workingDir: string,
  options: { forceRefresh?: boolean } = {},
): Promise<RegisteredFileRootEntry> {
  const normalized = workingDir.trim();
  if (!normalized) throw new Error('Working directory is required');
  const now = Date.now();
  if (!options.forceRefresh) {
    const cached = registeredFileRoots.get(normalized);
    if (cached && cached.expiresAt - now > FILE_ROOT_REFRESH_SKEW_MS) {
      return cached;
    }
    const inflight = pendingFileRootRegistrations.get(normalized);
    if (inflight) return inflight;
  } else {
    const previous = registeredFileRoots.get(normalized);
    if (previous) registeredDirByRootId.delete(previous.rootId);
    registeredFileRoots.delete(normalized);
  }
  const generation = fileRootCacheGeneration;
  const request = saRequest<RegisteredFileRootEntry>('/file-roots', 'POST', { workingDir: normalized })
    .then(entry => {
      if (generation === fileRootCacheGeneration && pendingFileRootRegistrations.get(normalized) === request) {
        registeredFileRoots.set(normalized, entry);
        registeredDirByRootId.set(entry.rootId, normalized);
      }
      return entry;
    })
    .finally(() => {
      if (pendingFileRootRegistrations.get(normalized) === request) {
        pendingFileRootRegistrations.delete(normalized);
      }
    });
  pendingFileRootRegistrations.set(normalized, request);
  return request;
}

function isExpiredFileRootError(error: unknown): boolean {
  return error instanceof Error && /FILE_ROOT_NOT_FOUND|HTTP 404|Request failed \(404\)/i.test(error.message);
}

export async function fetchSuperAgentWorkspaceFiles(params: {
  chatId?: string | null;
  rootId?: string;
  workingDir?: string;
  query?: string;
  limit?: number;
} = {}): Promise<SuperAgentResourceAttachment[]> {
  if (isLocalAgentChatId(params.chatId)) return [];
  if (isKnownCloudGuest()) return [];
  if (getCachedCloudDisklessMode()) {
    const sp = new URLSearchParams();
    if (params.chatId) sp.set('chatId', params.chatId);
    if (params.workingDir?.trim()) sp.set('workingDir', params.workingDir.trim());
    if (params.query?.trim()) sp.set('query', params.query.trim());
    if (typeof params.limit === 'number') sp.set('limit', String(params.limit));
    const qs = sp.toString();
    const data = await saRequest<{ items: SuperAgentResourceAttachment[] }>(`/files${qs ? `?${qs}` : ''}`);
    return Array.isArray(data?.items) ? data.items : [];
  }
  const trimmedDir = params.workingDir?.trim() || '';
  const fetchWithRootId = async (rootId: string) => {
    const sp = new URLSearchParams();
    if (params.chatId) sp.set('chatId', params.chatId);
    if (rootId) sp.set('rootId', rootId);
    if (params.query?.trim()) sp.set('query', params.query.trim());
    if (typeof params.limit === 'number') sp.set('limit', String(params.limit));
    const qs = sp.toString();
    const data = await saRequest<{ items: SuperAgentResourceAttachment[] }>(`/files${qs ? `?${qs}` : ''}`);
    return Array.isArray(data?.items) ? data.items : [];
  };

  let rootId = params.rootId?.trim() || '';
  let usedCachedRegistration = false;
  if (!rootId && trimmedDir) {
    const hadCached = Boolean(registeredFileRoots.get(trimmedDir));
    try {
      const registered = await registerSuperAgentFileRoot(trimmedDir);
      rootId = registered.rootId;
      usedCachedRegistration = hadCached;
    } catch (error) {
      // While editing codingWorkdir in an existing chat, fall back to the chat's own files instead of failing the menu.
      if (params.chatId) {
        return fetchWithRootId('');
      }
      throw error;
    }
  }

  try {
    return await fetchWithRootId(rootId);
  } catch (error) {
    if (!params.rootId && trimmedDir && usedCachedRegistration && isExpiredFileRootError(error)) {
      const refreshed = await registerSuperAgentFileRoot(trimmedDir, { forceRefresh: true });
      return fetchWithRootId(refreshed.rootId);
    }
    throw error;
  }
}

export async function readSuperAgentFileContent(params: {
  chatId?: string | null;
  rootId?: string;
  workingDir?: string;
  rootKey?: string;
  path?: string;
  uploadId?: string;
}): Promise<{
  path: string;
  content?: string;
  previewKind?: PreviewKind | null;
  binary: boolean;
  sizeBytes: number;
  mimeType: string;
  previewUrl?: string;
}> {
  assertCloudChatId(params.chatId, 'Reading cloud workspace files');
  if (params.rootKey === 'upload' && params.uploadId) {
    return saRequest(`${`/uploads/${encodeURIComponent(params.uploadId)}?format=json`}`);
  }
  type FileContentResponse = {
    path: string;
    content?: string;
    previewKind?: PreviewKind | null;
    binary: boolean;
    sizeBytes: number;
    mimeType: string;
    previewUrl?: string;
  };
  const requestContent = (rootId: string, rootKey: string) => {
    const sp = new URLSearchParams();
    if (params.chatId) sp.set('chatId', params.chatId);
    if (rootId) sp.set('rootId', rootId);
    if (rootKey) sp.set('rootKey', rootKey);
    if (params.path) sp.set('path', params.path);
    return saRequest<FileContentResponse>(`/file-content?${sp.toString()}`);
  };

  let rootKey = params.rootKey?.trim() || '';
  const registeredKeyMatch = REGISTERED_ROOT_KEY_RE.exec(rootKey);
  const rootIdFromKey = registeredKeyMatch?.[1] || '';
  const fallbackDir =
    (rootIdFromKey ? registeredDirByRootId.get(rootIdFromKey) || '' : '')
    || (!params.chatId || rootKey.startsWith('registered:') ? (params.workingDir?.trim() || '') : '');

  let rootId = params.rootId?.trim() || rootIdFromKey;
  let canRefreshRegistration = Boolean(!params.rootId && fallbackDir);

  if (!rootId && fallbackDir) {
    const hadCached = Boolean(registeredFileRoots.get(fallbackDir));
    const registered = await registerSuperAgentFileRoot(fallbackDir);
    rootId = registered.rootId;
    if (rootKey.startsWith('registered:') || rootKey.startsWith('custom:')) {
      rootKey = registered.rootKey;
    }
    canRefreshRegistration = hadCached;
  }

  try {
    return await requestContent(rootId, rootKey);
  } catch (error) {
    if (!isExpiredFileRootError(error)) throw error;
    if (canRefreshRegistration && fallbackDir) {
      try {
        const refreshed = await registerSuperAgentFileRoot(fallbackDir, { forceRefresh: true });
        const refreshedKey = rootKey.startsWith('registered:') || rootKey.startsWith('custom:')
          ? refreshed.rootKey
          : rootKey;
        return await requestContent(refreshed.rootId, refreshedKey);
      } catch (refreshError) {
        if (!params.chatId || !rootKey.startsWith('registered:')) {
          throw refreshError;
        }
      }
    }
    if (params.chatId && rootKey.startsWith('registered:')) {
      return requestContent('', '');
    }
    throw error;
  }
}

export async function compactSuperAgentChat(chatId: string): Promise<{
  conversation: SuperAgentChat;
  compactedCount: number;
  summary: string;
}> {
  assertCloudChatId(chatId, 'Compacting conversation');
  const result = await saRequest<{
    conversation: SuperAgentChat;
    compactedCount: number;
    summary: string;
  }>(`/chats/${encodeURIComponent(chatId)}/compact`, 'POST', {});
  if (result?.conversation) {
    seedCachedSuperAgentChat(result.conversation);
  }
  return result;
}

export function superAgentSessionExportUrl(chatId: string): string {
  assertCloudChatId(chatId, 'Exporting cloud conversation');
  return `${SUPER_AGENT_API}/chats/${encodeURIComponent(chatId)}/export`;
}

export async function submitSuperAgentFeedback(input: {
  chatId?: string | null;
  turnId?: string;
  rating?: 'positive' | 'negative' | 'note' | 'clear';
  reasons?: SuperAgentFeedbackReason[];
  note?: string;
  scene?: SuperAgentFeedbackScene;
  artifactKind?: string;
  action?: SuperAgentTurnFeedbackAction;
  includeLogs?: boolean;
}): Promise<{ id: string; createdAt: number; filePath: string; turnFeedback?: SuperAgentTurnFeedback | null }> {
  assertCloudChatId(input.chatId, 'Submitting cloud feedback');
  const result = await saRequest<{ id: string; createdAt: number; filePath: string; turnFeedback?: SuperAgentTurnFeedback | null }>('/feedback', 'POST', {
    ...(input.chatId ? { chatId: input.chatId } : {}),
    ...(input.turnId ? { turnId: input.turnId } : {}),
    rating: input.rating ?? 'note',
    ...(input.reasons?.length ? { reasons: input.reasons } : {}),
    note: input.note ?? '',
    ...(input.scene ? { scene: input.scene } : {}),
    ...(input.artifactKind ? { artifactKind: input.artifactKind } : {}),
    ...(input.action ? { action: input.action } : {}),
    ...(input.includeLogs !== undefined ? { includeLogs: input.includeLogs } : input.turnId ? {} : { includeLogs: true }),
  });
  if (input.chatId && input.turnId) {
    chatCache.delete(input.chatId);
  }
  return result;
}

// Retire private snapshots even when no task view is mounted.
subscribePrivateCacheInvalidation(clearSuperAgentCache);
