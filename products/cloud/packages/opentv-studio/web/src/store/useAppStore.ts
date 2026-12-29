import { cloudEnabled, cloudScope, isCloud, isCloudGuest, subscribeWorkspace } from '../api/cloud';
import { createConfirmationRequest, type ConfirmationState } from './appConfirmation';
import { BRAND } from '../../../../../packages/opentv-shared/brand.ts';
import { safeAuthorizationUrl, type LoginError } from '../../../../../packages/opentv-shared/account-login.ts';
import { initialRuntimeConfig, type RuntimeConfig } from '@shared/runtime-config';
import type { RunConfirmation, RunReview } from '@shared/run-review';
import type { MediaHealthMap } from '@shared/media-refs';
import type { AgentContext, PendingSelection, SendOptions } from './agentSend';
import { getHost, nativeTheme } from '../host';
import type { BillingSummary, HostError } from '@opendesignai/contracts';
import {
  accountSnapshot, accountStatus as toAccountStatus, catalogModels,
  createStandaloneCapabilities, snapshotFor, type Capabilities,
} from '../platform/capabilities';
import { modelDefaults, modelKey, rememberProvider, selectTextModels } from '../platform/models';
import { useSyncExternalStore } from 'react';
import type { Preferences } from './preferences';
import { createUiPreferencesSync } from './uiPreferencesSync';
import { createStore, useStore, type StoreApi } from 'zustand';
import { hasConnectionContent, markConnectionChanges } from './canvasRegeneration';
import { canvasPersistence, matchesSavedCanvas } from './canvasPersistence';
import { recoveryFields, type CanvasDraft, type DraftKey } from './canvasDrafts';
import { watchCanvasCache, withoutCanvases } from './canvasCache';
import { hasUnconfirmedNodes, rememberCanvasBase } from './canvasBase';
import { canvasSaves as standaloneSaves, createCanvasSaves } from './canvasSaves';
import {
  isSessionSnapshotStale,
  resolveLegacyCanvasId,
  sessionBelongsToCanvas,
  summarizeAgentSession,
} from '@shared/agent-session-utils';
import { defaultAgentId, normalizeAgentId, selectableAgents } from '@shared/agent-selection';
import type { WorkflowScope } from '@shared/workflow-scope';
import {
  AGENT_SKILL_TAG,
  extractSelectedSubgraph,
  layoutSubgraphForInsertion,
  SUBGRAPH_SNIPPET_TAG,
} from '@shared/subgraph-snippet';
import type { planCheckout } from './checkout-refresh';
import { checkBrowserLoginOnce, pollBrowserLogin } from './login-poll';
declare const __OPENTV_MOUNTED__: boolean;
const mountedBuild = typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__;
import { readLastAgentSelection, writeLastAgentSelection, type RememberedAgentSelection } from '../utils/agentSelectionMemory';
import {
  computeAlignedPositions,
  computeNonOverlappingPosition,
  markDownstreamStale,
  type AlignMode,
} from '@shared/canvas-graph';
import {
  canConnectPorts,
  canNodesConnect,
  canvasPortMode,
  defaultTargetHandleForChannel,
  getNodeInputPorts,
  getNodeOutputPorts,
  reconcileEdgesForNodeMode,
  resolveConnectionPlan,
} from '@shared/canvas-ports';
import { initialModels } from '../platform/initialModels';
import { DEFAULT_MODEL_BY_MODALITY } from '@shared/model-defaults';
import { atlasUpscalerId } from '@shared/atlas-upscaler';
import { formatUserError as standaloneError } from '../utils/errorDisplay';
import { defaultNodeMediaSpecs } from '../utils/nodeParamVisibility';
import {
  isModelAvailable,
  matchOpenDesignModel,
  modelMatchesMediaMode,
  reconcileNodeParamsForModel,
  speechVoicePatch,
  selectMediaModel,
} from '@shared/model-capabilities';
import type {
  AccountStatus,
  AgentExecutionMode,
  AgentExplicitSettings,
  AgentMessage,
  AgentPermissionMode,
  AgentSession,
  AgentTaskSummary,
  AgentToolCall,
  AgentTurnFeedback,
  AppEvent,
  AspectRatio,
  AssetItem,
  AssetRef,
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  CanvasNodeData,
  ConsistencyLock,
  LocalAgentInfo,
  MentionItem,
  MaterialPreset,
  ModelCatalogWarning,
  ModelDescriptor,
  NodeType,
  MissingArchiveAsset,
  ProjectMetadata,
  ProviderConfig,
  ProviderSaveInput,
  StoryEntity,
  UsageAnalyticsSummary,
  UserSettingsConfig,
  WorkflowJob,
  WorkflowTemplate,
} from '@shared/types';
import { safeRechargeUrl, type LinkBilling } from '@shared/link-billing';
import { pricingPageAreas, type OpenPricingPage } from '../tracking/pricing';
import { api, ApiError, JobCancelledError, observeJobs, type AgentTurnInput, type HealthResponse, type McpConfigResponse } from '../api/client';
import { matchLanguage, systemLocale, type LanguagePreference, type Locale } from '../i18n/locale';
import { getTranslations } from '../i18n';
import { getScriptToAnchorViolation } from '../components/canvas/canvasGuardrails';
import { pricingUnavailable, workspaceUnavailable } from '../i18n/pricing';
import { buildSettingsPath, buildWorkspacePath, homeTabToPath, parseWorkspacePath, type HomeTab, type ViewMode } from '../router/paths';
import { navigateApp } from '../router/navigation';
import { parseOpenTvHookId, parseTrackingUuid, type OpenTvHookId } from '@shared/tracking-config';
import {
  createTrackingEntryId,
  initWebTracking,
  syncTrackingConsent,
  syncTrackingIdentity,
  syncTrackingLocale,
  trackUiClick,
} from '../tracking/tracert';
import type { ThemeMode } from 'open-design-ui/dark-mode';
import type { CanvasInputMode, CanvasScrollbarMode } from '../utils/canvasInput';
import { isHostChromeMode } from '../utils/hostChrome';
import { clearUploadPreviewUrl } from '../utils/uploadPreviewCache';
import { sanitizeUserErrorMessage } from '@shared/media-limit';
import type { ProviderSetupPendingAction } from '../components/modals/ProviderSetupModal';
import type { WorkflowErrors, RunInputFocus } from './runPreflight';
import type { CloudJob } from '../api/cloudJobs';
import { cloudFailures, failureMessage, latestNodeJobs, nodeKey } from './cloudFailures';
import { cloudEn, cloudZh, unconfirmedResult } from '../i18n/cloud';
import { mergeJobSnapshot, mergeJobUpdate } from './taskQueueEngine';
import type { WorkflowActionContext } from './workflowActions';

export type { ThemeMode };
export type { HomeTab, ViewMode };
import { normalizeSettingsSection, type SettingsSection } from './settingsSection';
export { normalizeSettingsSection, type SettingsSection };

export interface CanvasHistorySnapshot {
  fields?: Pick<CanvasDocument, 'name' | 'viewport' | 'consistencyLock'>;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export function agentDraftKey(projectId?: string | null, canvasId?: string, sessionId?: string) {
  return JSON.stringify([projectId, canvasId, sessionId]);
}
export type DrawerKind = 'nodes' | 'materials' | 'assets' | 'add' | 'tools' | null;
export type AgentDockMode = 'sidebar' | 'floating' | 'closed';
export type CanvasToolMode = 'select' | 'pan';
export type ExportModalTab = 'video' | 'bundle';
export type ModalState =
  | null
  | { kind: 'settings'; section?: string }
  | { kind: 'pricing'; hookId?: OpenTvHookId }
  | { kind: 'export'; tab?: ExportModalTab }
  | { kind: 'shortcuts' }
  | { kind: 'help' }
  | { kind: 'link-folder' }
  | { kind: 'missing-assets'; items: MissingArchiveAsset[] }
  | { kind: 'sculta-3d'; initialAssetPath?: string }
  | { kind: 'director-3d'; nodeId: string }
  | { kind: 'video-editor'; nodeId: string; initialTimeline?: CanvasNodeData['editorTimeline'] }
  | { kind: 'provider-setup'; pendingAction?: ProviderSetupPendingAction };

export interface RefreshTemplatesResult {
  ok: boolean;
  count: number;
  syncError?: string;
  error?: string;
  stale?: boolean;
  aborted?: boolean;
}

export function wouldCreateCanvasCycle(
  edges: ReadonlyArray<{ source: string; target: string }>,
  source: string,
  target: string,
): boolean {
  if (!source || !target) return false;
  if (source === target) return true;
  const visited = new Set<string>();
  const queue: string[] = [target];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    for (const edge of edges) {
      if (edge.source !== current) continue;
      if (edge.target === source) return true;
      if (!visited.has(edge.target)) queue.push(edge.target);
    }
  }
  return false;
}

export interface ToastItem {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  message: string;
  billing?: LinkBilling;
  canvasFailure?: { runId: string; keys: string[] };
}

function parseLinkBilling(raw: unknown): LinkBilling | undefined {
  if (!raw || typeof raw !== 'object') return;
  const billing = raw as Partial<LinkBilling>;
  if (billing.code !== 'insufficient_balance' && billing.code !== 'tier_limit_exceeded') return;
  return {
    code: billing.code,
    ...(typeof billing.resetAt === 'string' && billing.resetAt ? { resetAt: billing.resetAt } : {}),
    rechargeUrl: safeRechargeUrl(billing.rechargeUrl),
  };
}

export function linkBilling(error: unknown): LinkBilling | undefined {
  if (!(error instanceof ApiError)) return;
  return parseLinkBilling((error.body as { billing?: unknown } | undefined)?.billing);
}

export function showsBillingCard(state: AppState, projectId: string, sessionId: string): boolean {
  if (state.route !== 'workspace' || state.activeProjectId !== projectId || !state.activeCanvasId
    || state.agentDock === 'closed' || isHostChromeMode()) return false;
  const legacyCanvasId = resolveLegacyCanvasId(state.projects.find((p) => p.id === projectId)?.canvases);
  const canvasSessions = (state.sessions[projectId] ?? []).filter((s) =>
    sessionBelongsToCanvas(s, state.activeCanvasId!, legacyCanvasId),
  );
  const active = canvasSessions.find(
    (session) => session.id === state.activeSessionId[canvasKey(projectId, state.activeCanvasId!)],
  ) ?? canvasSessions[0];
  return active?.id === sessionId && active.messages.length > 0 && active.state === 'failed'
    && !!active.error && !!active.billing;
}

function newerSession(state: AppState, incoming: AgentSession): AgentSession | undefined {
  const latest = state.sessions[incoming.projectId]?.find(session => session.id === incoming.id);
  return isSessionSnapshotStale(latest, incoming) ? latest : undefined;
}

function mergeAgentSnapshot<Item extends AgentSession | AgentTaskSummary>(
  before: Item[], current: Item[], snapshot: Item[],
): Item[] {
  const key = (item: Item) => `${item.projectId}:${item.id}`;
  const previous = new Map(before.map(item => [key(item), item]));
  const merged = new Map(snapshot.map(item => [key(item), item]));
  for (const item of current) {
    const id = key(item);
    const loaded = merged.get(id);
    const changed = previous.get(id) !== item;
    const newer = loaded && item.updatedAt > loaded.updatedAt;
    if (newer || (changed && (!loaded || item.updatedAt === loaded.updatedAt))) merged.set(id, item);
    previous.delete(id);
  }
  for (const deleted of previous.keys()) merged.delete(deleted);
  return [...merged.values()].sort((first, second) => Number(!!second.pinned) - Number(!!first.pinned)
    || (second.updatedAt ?? '').localeCompare(first.updatedAt ?? ''));
}

const STORAGE_THEME = 'theme';
const STORAGE_LOCALE = 'locale';
const STORAGE_PRESETS = 'userPresets';
const STORAGE_CANVAS_INPUT = 'canvasInputMode';
const STORAGE_CANVAS_SCROLLBARS = 'canvasScrollbarMode';
const STORAGE_CANVAS_MINIMAP = 'canvasMinimapVisible';
export const STORAGE_DRAWER_PINNED = 'drawerPinned';

const STALE_TRIGGER_KEYS: ReadonlyArray<keyof CanvasNodeData> = [
  'prompt',
  'negativePrompt',
  'dialogueText',
  'model',
  'providerId',
  'mode',
  'aspectRatio',
  'resolution',
  'outscale',
  'durationSec',
  'generateAudio',
  'voiceId',
  'speakerVoice',
  'audioTrackKind',
  'seed',
  'presets',
  'inputAssets',
  'scriptShots',
  'outputAssets',
  'outputText',
];

function isFieldEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }
  return false;
}

function patchChangesStaleKeys(
  prevData: CanvasNodeData,
  patch: Partial<CanvasNodeData>,
): { changed: boolean; isInputEdit: boolean } {
  let changed = false;
  let isInputEdit = false;
  for (const key of STALE_TRIGGER_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(patch, key)) continue;
    if (!isFieldEqual(prevData[key], patch[key])) {
      changed = true;
      if (key !== 'outputAssets' && key !== 'outputText') {
        isInputEdit = true;
      }
    }
  }
  return { changed, isInputEdit };
}

function isSameAgentMessage(a: AgentMessage, b: AgentMessage): boolean {
  if (a === b) return true;
  if (
    a.id !== b.id ||
    a.role !== b.role ||
    a.content !== b.content ||
    a.omitFromContext !== b.omitFromContext ||
    a.status !== b.status ||
    a.streaming !== b.streaming ||
    a.phase !== b.phase ||
    a.durationMs !== b.durationMs ||
    a.choiceCardStreaming !== b.choiceCardStreaming
  ) {
    return false;
  }
  if (a.choiceCard?.id !== b.choiceCard?.id) return false;
  if (a.choiceCard?.submitted?.submittedAt !== b.choiceCard?.submitted?.submittedAt) return false;
  if (a.choiceCardResponse?.cardId !== b.choiceCardResponse?.cardId) return false;
  const ta = a.toolEvent;
  const tb = b.toolEvent;
  if (ta || tb) {
    if (!ta || !tb) return false;
    if (
      ta.callId !== tb.callId ||
      ta.status !== tb.status ||
      ta.waitingApproval !== tb.waitingApproval ||
      ta.label !== tb.label ||
      ta.summary !== tb.summary ||
      ta.durationMs !== tb.durationMs ||
      ta.outputPreview !== tb.outputPreview
    ) {
      return false;
    }
  }
  return true;
}

function reconcileIncomingSession(prev: AgentSession | undefined, incoming: AgentSession): AgentSession {
  if (!prev) return incoming;
  // Guard against delayed create-session SSE (empty + idle) clobbering an optimistic running turn.
  if (
    prev.state === 'running' &&
    prev.messages.some((m) => m.id.startsWith('optimistic-')) &&
    incoming.state === 'idle' &&
    incoming.messages.length === 0
  ) {
    return prev;
  }
  if (!prev.messages.length || !incoming.messages.length) return incoming;

  const prevById = new Map<string, AgentMessage>();
  for (const m of prev.messages) prevById.set(m.id, m);

  let reusedAny = false;
  const reconciledMessages = incoming.messages.map((m) => {
    const existing = prevById.get(m.id);
    if (existing && isSameAgentMessage(existing, m)) {
      reusedAny = true;
      return existing;
    }
    return m;
  });

  if (!reusedAny) return incoming;
  return { ...incoming, messages: reconciledMessages };
}

function isTaskSummaryUnchanged(a: AgentTaskSummary, b: AgentTaskSummary): boolean {
  return (
    a.id === b.id &&
    a.projectId === b.projectId &&
    a.projectName === b.projectName &&
    a.title === b.title &&
    a.agentId === b.agentId &&
    a.modelId === b.modelId &&
    a.reasoning === b.reasoning &&
    a.state === b.state &&
    Boolean(a.pinned) === Boolean(b.pinned) &&
    a.messageCount === b.messageCount &&
    a.queuedCount === b.queuedCount &&
    a.lastTurnId === b.lastTurnId && a.readTurnId === b.readTurnId &&
    a.activeLabel === b.activeLabel &&
    a.canvasId === b.canvasId
  );
}

function mergeAgentTasks(prevTasks: AgentTaskSummary[], summary: AgentTaskSummary): AgentTaskSummary[] {
  const existingIdx = prevTasks.findIndex((t) => t.id === summary.id);
  if (existingIdx >= 0) {
    const existing = prevTasks[existingIdx];
    // During streaming deltas, visible summary fields rarely change — preserve exact array ref
    // so CanvasSubBar and task badges do zero redundant re-renders.
    if (
      isTaskSummaryUnchanged(existing, summary) &&
      (existingIdx === 0 || (existing.state === 'running' && summary.state === 'running'))
    ) {
      return prevTasks;
    }
  }
  return [summary, ...prevTasks.filter((t) => t.id !== summary.id)].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

function readStoredMinimapVisible(preferences: Preferences): boolean {
  try {
    return preferences.get(STORAGE_CANVAS_MINIMAP) === '1';
  } catch {
    return false;
  }
}

function readStoredDrawerPinned(preferences: Preferences): boolean {
  try {
    return preferences.get(STORAGE_DRAWER_PINNED) === '1';
  } catch {
    return false;
  }
}

function readStoredTheme(preferences: Preferences): ThemeMode {
  try {
    const v = preferences.get(STORAGE_THEME);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    // ignore
  }
  return 'dark';
}

function readLanguagePreference(preferences: Preferences): LanguagePreference {
  try {
    const param = new URLSearchParams(window.location.search).get('lang');
    const stored = preferences.get(STORAGE_LOCALE);
    if (param === 'system') return 'system';
    return matchLanguage(param) ?? (stored === 'system' ? 'system' : matchLanguage(stored) ?? 'zh-CN');
  } catch {
    return 'zh-CN';
  }
}

function readStoredPresets(preferences: Preferences): MaterialPreset[] {
  try {
    const raw = preferences.get(STORAGE_PRESETS);
    if (raw) return JSON.parse(raw) as MaterialPreset[];
  } catch {
    // ignore
  }
  return [];
}

function readStoredCanvasInputMode(preferences: Preferences): CanvasInputMode {
  try {
    const v = preferences.get(STORAGE_CANVAS_INPUT);
    if (v === 'auto' || v === 'trackpad' || v === 'mouse') return v;
  } catch {
    // ignore
  }
  return 'auto';
}

function readStoredCanvasScrollbarMode(preferences: Preferences): CanvasScrollbarMode {
  try {
    const v = preferences.get(STORAGE_CANVAS_SCROLLBARS);
    if (v === 'auto' || v === 'always' || v === 'hidden') return v;
  } catch {
    // ignore
  }
  return 'auto';
}

function resolveTheme(theme: ThemeMode): 'dark' | 'light' {
  if (theme === 'light' || theme === 'dark') return theme;
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyThemeToDom(theme: ThemeMode, root?: HTMLElement) {
  const applyResolved = (resolved: 'dark' | 'light') => {
    const target = root ?? document.documentElement;
    target.setAttribute('data-theme', resolved);
    target.style.colorScheme = resolved;
    if (!root && typeof document !== 'undefined') {
      const meta = document.querySelector?.('meta[name="theme-color"]') as HTMLMetaElement | null;
      if (meta) {
        const nextColor = resolved === 'light'
          ? meta.getAttribute('data-light') || '#f7f8fa'
          : meta.getAttribute('data-dark') || '#0d0d10';
        meta.setAttribute('content', nextColor);
      }
    }
  };
  const resolved = resolveTheme(theme);
  applyResolved(resolved);
  if (root) return;
  const host = getHost();
  if (host.available(nativeTheme)) {
    void host.invoke(nativeTheme, 'setTheme', { theme: resolved, source: theme }).then(() => {
      if (theme === 'system' && activeStore?.getState().theme === 'system') {
        const updated = resolveTheme('system');
        if (updated !== resolved) applyResolved(updated);
      }
    });
  }
}

export function isCanvasDraftChecking(s: AppState) {
  return s.standalone && !s.bootstrapped && !s.accountStatus && !s.startupDraftScope;
}

export function canvasKey(projectId: string, canvasId: string): string {
  return `${projectId}:${canvasId}`;
}

export function selectAudioNodeModel(
  { models, providers, accountStatus }: Pick<AppState, 'models' | 'providers' | 'accountStatus'>,
  modelId?: string,
  providerId?: string,
) {
  if (!modelId) return;
  const candidates = models.filter(model => model.modality === 'audio' && (!providerId || model.providerId === providerId));
  const direct = candidates.find(model => model.id === modelId) ??
    candidates.find(model => model.aliases?.some(alias => alias.toLowerCase() === modelId.toLowerCase()));
  if (providerId && providerId !== 'atlascloud' && providerId !== 'opendesign-account') return direct;
  if (!providerId && direct && direct.providerKind !== 'atlascloud') return direct;
  if (modelId.startsWith('opendesign:') || !accountStatus?.signedIn ||
      providers.some(provider => provider.kind === 'atlascloud' && provider.enabled && provider.hasApiKey)) {
    return direct;
  }
  return matchOpenDesignModel(modelId, modelId, 'audio', models.filter(model => model.providerKind === 'opendesign-account')) ?? direct;
}

export function selectDefaultAudioModel(
  { models, providers, accountStatus, userSettings }: AppState,
  mode: string,
) {
  const matching = models.filter(model => model.modality === 'audio' && modelMatchesMediaMode(model, 'audio', mode));
  return selectMediaModel(matching, providers, accountStatus?.signedIn, 'audio', userSettings.defaultModels?.audio, mode);
}

function sortSessionsDesc(list: AgentSession[]): AgentSession[] {
  return [...list].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

export function sortTasksDesc(list: AgentTaskSummary[]): AgentTaskSummary[] {
  return [...list].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

export function upsertSessionInList(prevList: AgentSession[], next: AgentSession): AgentSession[] {
  const map = new Map<string, AgentSession>();
  for (const s of prevList) map.set(s.id, s);
  map.set(next.id, next);
  return sortSessionsDesc(Array.from(map.values()));
}

function mergeProjectSessionsForCanvas(
  prevList: AgentSession[],
  incoming: AgentSession[],
  targetCanvasId: string,
  legacyCanvasId?: string,
): AgentSession[] {
  const incomingIds = new Set(incoming.map((s) => s.id));
  const preserved = prevList.filter(
    (s) => !incomingIds.has(s.id) && !sessionBelongsToCanvas(s, targetCanvasId, legacyCanvasId),
  );
  const map = new Map<string, AgentSession>();
  for (const s of preserved) map.set(s.id, s);
  for (const s of incoming) map.set(s.id, s);
  return sortSessionsDesc(Array.from(map.values()));
}

function reconcileDeletedSessionActiveMap(
  activeSessionId: Record<string, string>,
  remaining: AgentSession[],
  projectId: string,
  deletedId: string,
  deletedCanvasId: string | undefined,
  legacyCanvasId: string | undefined,
): Record<string, string> {
  const nextActive = { ...activeSessionId };
  const prefix = `${projectId}:`;
  const keysToCheck = new Set<string>();
  for (const [k, v] of Object.entries(nextActive)) {
    if (k.startsWith(prefix) && v === deletedId) {
      keysToCheck.add(k);
    }
  }
  const fallbackCanvas = deletedCanvasId || legacyCanvasId;
  if (fallbackCanvas) {
    const key = canvasKey(projectId, fallbackCanvas);
    if (nextActive[key] === deletedId) keysToCheck.add(key);
  }
  for (const key of keysToCheck) {
    const cid = key.slice(prefix.length);
    const replacement = remaining.find((s) => sessionBelongsToCanvas(s, cid, legacyCanvasId));
    nextActive[key] = replacement?.id ?? '';
  }
  return nextActive;
}

function makeDefaultNodeData(
  nodeType: NodeType,
  aspectRatio: AspectRatio,
  state: AppState,
  requestedMode?: string,
): CanvasNodeData {
  const { locale, models, providers, accountStatus, userSettings } = state;
  const isZh = locale === 'zh-CN';
  const labels: Record<NodeType, string> = isZh
    ? {
        text: '文本节点',
        script: '剧本分镜',
        image: '图片节点',
        video: '视频节点',
        director: 'AI 导演台',
        editor: '视频剪辑器',
        audio: '音频配音',
        stage3d: '3D 虚拟片场',
      }
    : {
        text: 'Text Node',
        script: 'Script Shots',
        image: 'Image Node',
        video: 'Video Node',
        director: 'AI Director',
        editor: 'Video Editor',
        audio: 'Audio & TTS',
        stage3d: '3D Director Stage',
      };

  const base: CanvasNodeData = {
    label: labels[nodeType],
    nodeType,
    status: 'idle',
    ...defaultNodeMediaSpecs(nodeType, aspectRatio),
  };

  const atlasHasKey = providers.some(
    (p) => p.kind === 'atlascloud' && p.enabled && Boolean(p.hasApiKey || p.apiKey?.trim()),
  );
  const keepAccountScoped = Boolean(accountStatus?.signedIn && !atlasHasKey);

  if (nodeType === 'text' || nodeType === 'script' || nodeType === 'director') {
    const pickedTextId = selectTextModels(
      models, providers, accountStatus?.signedIn, userSettings.defaultModels?.text,
      undefined, undefined, { hostDefaults: state.standalone ? undefined : state.modelDefaults },
    ).selectedModelId;
    if (pickedTextId) {
      base.model = pickedTextId;
    } else if (!keepAccountScoped) {
      base.model = DEFAULT_MODEL_BY_MODALITY.text;
    }
    if (requestedMode) base.mode = requestedMode;
  } else if (nodeType === 'image') {
    const mode = requestedMode || 'text-to-image';
    const picked = selectMediaModel(
      models, providers, accountStatus?.signedIn, 'image', userSettings.defaultModels?.image, mode,
    );
    const modelId = picked?.id || (keepAccountScoped ? undefined : DEFAULT_MODEL_BY_MODALITY.image);
    if (modelId) base.model = modelId;
    if (picked?.providerId) base.providerId = picked.providerId;
    base.mode = mode;
    Object.assign(base, reconcileNodeParamsForModel('image', base, picked));
  } else if (nodeType === 'video') {
    const mode = requestedMode || 'image-to-video';
    base.mode = mode;
    base.durationSec = 5;
    base.generateAudio = false;
    const preferred = userSettings.defaultModels?.video;
    if (mode === 'video-extend' && preferred?.startsWith('opendesign:') &&
      (state.modelsStatus !== 'ready' || state.modelWarnings.some(warning => warning.code === 'media_catalog_failed'))) {
      return { ...base, model: preferred, providerId: 'opendesign-account' };
    }
    const picked = selectMediaModel(
      models, providers, accountStatus?.signedIn, 'video', preferred, mode,
    );
    const modelId = picked?.id || (keepAccountScoped ? undefined : DEFAULT_MODEL_BY_MODALITY.video);
    if (modelId) base.model = modelId;
    if (picked?.providerId) base.providerId = picked.providerId;
    Object.assign(base, reconcileNodeParamsForModel('video', base, picked));
  } else if (nodeType === 'audio') {
    const mode = requestedMode || 'text-to-speech';
    const picked = selectDefaultAudioModel(state, mode);
    const modelId = picked?.id || (!keepAccountScoped && mode === 'text-to-speech' ? DEFAULT_MODEL_BY_MODALITY.audio : undefined);
    if (modelId) base.model = modelId;
    if (picked?.providerId) base.providerId = picked.providerId;
    base.mode = mode;
  }
  return base;
}

export function canvasSaveStatus(state: AppState, key?: string) {
  const saves = state.canvasSaves;
  const status = key ? saves.statusFor(key) : saves.status();
  const canvas = key ? state.canvases[key] : state.getActiveCanvas();
  return status === 'synced' && isCloud() && canvas && hasUnconfirmedNodes(canvas) ? 'error' : status;
}

export function useCanvasSaveStatus(key?: string) {
  const store = currentStore();
  // Both the save queue and the visible graph can change independently.
  useStore(store, state => key ? state.canvases[key] : state.getActiveCanvas());
  return useSyncExternalStore(store.getState().canvasSaves.subscribe, () => canvasSaveStatus(store.getState(), key));
}

export async function retryCanvasSave(key?: string) {
  const state = useAppStore.getState();
  const canvas = key ? state.canvases[key] : state.getActiveCanvas();
  const saves = state.canvasSaves;
  if (isCloud() && canvas && hasUnconfirmedNodes(canvas) &&
      !saves.hasUnsavedChanges(canvasKey(canvas.projectId, canvas.id))) {
    // A UI-only edit has no pending write for flush() to retry.
    await state.saveCanvas(canvas.projectId, canvas.id);
  }
  if (key) await saves.flush(key);
  else await saves.flushAll();
}

export function confirmCanvasLeave() {
  return useAppStore.getState().confirmCanvasLeave();
}


export interface AppState extends ConfirmationState {
  canvasSaves: ReturnType<typeof createCanvasSaves>;
  confirmCanvasLeave: () => Promise<boolean>;
  restoreCanvasDraft: (key: DraftKey, draft: CanvasDraft, expected: CanvasDocument) => boolean;
  uiEvents: EventTarget;
  preferences: Preferences;
  interactiveDrafts: Partial<Record<string, { prompt: string; files: File[] }>>;
  theme: ThemeMode;
  locale: Locale;
  languagePreference: LanguagePreference;
  bootstrapped: boolean;
  startupDraftScope?: string;
  projectsLoaded: boolean;
  health: HealthResponse | null;
  route: 'home' | 'workspace' | 'settings';
  returnRoute: 'home' | 'workspace';
  settingsSection: SettingsSection;
  homeTab: HomeTab;
  userSettings: UserSettingsConfig;
  lastAgentSelection: RememberedAgentSelection | null;
  savingPermission: boolean;

  projects: ProjectMetadata[];
  openProjectIds: string[];
  activeProjectId: string | null;
  activeCanvasId: string | null;
  canvases: Record<string, CanvasDocument>;
  remoteCanvasSyncSeq: number;
  lastRemoteCanvasSyncKey: string | null;
  selectedNodeId: string | null;
  selectedNodeIds: string[];
  selectedEdgeIds: string[];
  clipboard: { nodes: CanvasNode[]; edges: CanvasEdge[] } | null;
  minimapVisible: boolean;

  projectAssets: Record<string, AssetItem[]>;
  canvasMediaHealth: Record<string, MediaHealthMap>;
  allAssets: AssetItem[];
  allAssetsLoading: boolean;
  allAssetsLoaded: boolean;
  userPresets: MaterialPreset[];

  providers: ProviderConfig[];
  models: ModelDescriptor[];
  modelsLoaded: boolean;
  modelsStatus: 'idle' | 'loading' | 'ready' | 'error';
  modelWarnings: ModelCatalogWarning[];
  accountStatus: AccountStatus | null;
  loginPolling: boolean;
  loginNotice?: 'starting' | 'pending' | LoginError;
  cancelLogin: (restart?: boolean) => Promise<void>;
  dismissLoginNotice: () => void;
  retryLogin: () => Promise<boolean>;
  loginIncomplete: boolean;
  billing: BillingSummary;
  standalone: boolean;
  runtimeConfig: RuntimeConfig;
  restoringAgents?: boolean;
  canLogin: boolean;
  canLogout: boolean;
  modelDefaults: Record<string, string>;
  cloudAgentModels: Array<{ id: string; label: string; provider?: string }>;
  cloudDefaultAgentModelId: string | null;
  localAgents: LocalAgentInfo[];
  allLocalAgents: LocalAgentInfo[];
  customAgents: LocalAgentInfo[];
  sessions: Record<string, AgentSession[]>;
  rejectedTurns: Record<string, AgentTurnInput>;
  activeSessionId: Record<string, string>;
  agentTasks: AgentTaskSummary[];
  focusNodeId: string | null;
  runInputFocus?: RunInputFocus;
  workflowErrors?: WorkflowErrors;
  locateWorkflowError: (next?: boolean) => void;
  dismissWorkflowErrors: () => void;
  pendingAgentMention: MentionItem | null;
  filePreview: { projectId: string; path: string; line?: number } | null;
  jobs: WorkflowJob[];
  cloudOutcomes: Map<string, CloudJob>;
  mcpConfig: McpConfigResponse | null;
  templates: WorkflowTemplate[];
  usageAnalytics: UsageAnalyticsSummary | null;

  historyPast: Record<string, CanvasHistorySnapshot[]>;
  historyFuture: Record<string, CanvasHistorySnapshot[]>;
  canUndo: boolean;
  canRedo: boolean;

  activeDrawer: DrawerKind;
  drawerPinned: boolean;
  drawerExpanded: boolean;
  viewMode: ViewMode;
  interactiveSyncSeq: number;
  agentDock: AgentDockMode;
  canvasToolMode: CanvasToolMode;
  canvasInputMode: CanvasInputMode;
  canvasScrollbarMode: CanvasScrollbarMode;
  syncState: 'synced' | 'syncing' | 'error';
  runReview?: { review: RunReview; notices: string[]; finish: (selection?: RunConfirmation) => void };
  modal: ModalState;
  toasts: ToastItem[];
  sessionExpired: boolean;

  defaultAspectRatio: AspectRatio;
  defaultResolution: '720p' | '1080p';
  announcementDismissed: boolean;

  // Actions
  bootstrap: (until?: 'local') => Promise<void>;
  setTheme: (theme: ThemeMode, options?: { persist?: boolean }) => void;
  toggleTheme: () => void;
  setLocale: (locale: LanguagePreference, options?: { persist?: boolean }) => void;
  setDefaultAspectRatio: (ratio: AspectRatio) => void;
  setDefaultResolution: (res: '720p' | '1080p') => void;
  dismissAnnouncement: () => void;

  setHomeTab: (tab: HomeTab) => void;
  goHome: () => void;
  syncHomeRoute: (tab: HomeTab) => void;
  syncWorkspaceView: (mode: ViewMode) => void;
  syncSettingsRoute: (section?: string) => void;

  refreshProjects: () => Promise<void>;
  openProject: (
    projectId: string,
    canvasId?: string,
  ) => Promise<{
    ok: boolean;
    stale?: boolean;
    project?: ProjectMetadata;
    canvasId?: string;
    error?: string;
  }>;
  closeProjectTab: (projectId: string) => {
    wasActive: boolean;
    nextProjectId: string | null;
    nextCanvasId: string | null;
  };
  prepareProject: (input: Parameters<AppState['createProject']>[0]) => Promise<{
    project: ProjectMetadata; targetCanvasId: string; uploadedAttachments: AssetRef[];
    loadingSessions: Promise<void>; complete: () => void;
  }>;
  createProject: (input: {
    name: string;
    kind?: ProjectMetadata['kind'];
    aspectRatio?: AspectRatio;
    description?: string;
    initialPrompt?: string; draftId?: string; source?: 'seedance_banner'; entryId?: string;
    initialFiles?: File[];
    intent?: 'interactive_drama';
    initialViewMode?: ViewMode;
    launchAgent?: boolean;
    agentId?: string;
    modelId?: string;
    explicitSettings?: AgentExplicitSettings;
    reasoning?: string;
    mode?: AgentExecutionMode;
    permissionMode?: AgentPermissionMode;
    mentions?: MentionItem[];
  }) => Promise<ProjectMetadata>;
  updateProject: (
    projectId: string,
    patch: Partial<Pick<ProjectMetadata, 'name' | 'description' | 'aspectRatio' | 'activeCanvasId' | 'tags'>>,
  ) => Promise<void>;
  deleteProject: (projectId: string) => Promise<boolean>;
  linkLocalFolder: (rootDir: string, name?: string) => Promise<ProjectMetadata>;
  importProjectZip: (file: File) => Promise<ProjectMetadata>;

  openCanvas: (
    projectId: string,
    canvasId: string,
    opts?: { preserveViewMode?: boolean },
  ) => Promise<{ ok: boolean; stale?: boolean; canvas?: CanvasDocument; error?: string }>;
  renameCanvas: (canvas: CanvasDocument, name: string) => Promise<CanvasDocument | null>;
  createCanvas: (projectId: string, name?: string) => Promise<CanvasDocument | undefined>;
  deleteCanvas: (
    projectId: string,
    canvasId: string,
    opts?: { silentError?: boolean },
  ) => Promise<{ ok: boolean; activeCanvasId: string | null; cancelled?: boolean; error?: string }>;
  getActiveCanvas: () => CanvasDocument | undefined;
  stillOnCanvas: WorkflowActionContext['stillOnCanvas'];
  getActiveProject: () => ProjectMetadata | undefined;

  setNodes: (nodes: CanvasNode[], persist?: boolean, recordHistory?: boolean) => void;
  setEdges: (edges: CanvasEdge[], persist?: boolean, recordHistory?: boolean) => void;
  addNode: (
    nodeType: NodeType,
    opts?: {
      position?: { x: number; y: number };
      data?: Partial<CanvasNodeData>;
      connectFromId?: string;
      connectToId?: string;
      sourceHandle?: string | null;
      targetHandle?: string | null;
    },
  ) => CanvasNode | undefined;
  updateNode: (nodeId: string, dataPatch: Partial<CanvasNodeData>, persist?: boolean, recordHistory?: boolean) => void;
  deleteNode: (nodeId: string) => void;
  deleteNodes: (nodeIds: string[]) => void;
  deleteEdges: (edgeIds: string[]) => void;
  deleteElements: (nodeIds: string[], edgeIds: string[]) => void;
  duplicateNode: (nodeId: string) => CanvasNode | undefined;
  duplicateSelectedNodes: (explicitIds?: string[]) => CanvasNode[];
  copySelectedNodes: (explicitIds?: string[]) => number;
  pasteClipboardNodes: (anchorFlowPos?: { x: number; y: number }) => CanvasNode[];
  alignSelectedNodes: (
    mode: AlignMode,
    measured: Record<string, { width?: number; height?: number }>,
  ) => void;
  branchNode: (nodeId: string) => CanvasNode | undefined;
  connectNodes: (source: string, target: string, sourceHandle?: string | null, targetHandle?: string | null) => boolean;
  selectNode: (nodeId: string | null) => void;
  setSelectedNodeIds: (ids: string[]) => void;
  setSelectedEdgeIds: (ids: string[]) => void;
  toggleMinimap: () => void;
  consumeStagePrompt: (projectId: string, canvasId: string, nodeId: string, prompt: string) => void;
  saveCanvas: (projectId: string, canvasId: string, immediate?: boolean) => Promise<void>;
  saveActiveCanvas: (immediate?: boolean) => Promise<void>;

  pushHistorySnapshot: (explicitSnapshot?: CanvasHistorySnapshot) => void;
  undo: () => void;
  redo: () => void;

  runNode: (nodeId: string, overrides?: Record<string, unknown>, supersedeOrderId?: string) => Promise<void>;
  runWorkflow: (scope: WorkflowScope) => Promise<void>;
  retryFailedNodes: (nodeIds?: readonly string[]) => Promise<void>;
  refreshProjectJobs: (projectId: string) => Promise<void>;
  runStaleNodes: () => Promise<void>;
  runFromNode: (nodeId: string) => Promise<void>;
  recoverVideoOrder: (orderId: string, fallbackCanvasId?: string) => Promise<void>;
  cancelJob: (jobId: string) => Promise<void>;
  selectNodeTake: (nodeId: string, index: number) => Promise<void>;
  extractEntities: (opts: { text: string; nodeId?: string; createCharacterNodes?: boolean }) => Promise<StoryEntity[]>;
  updateCanvasConsistencyLock: (patch: Partial<ConsistencyLock>) => Promise<void>;
  stitchCanvas: (opts?: NonNullable<Parameters<typeof api.stitchCanvas>[2]> & { silentToast?: boolean },
    onSubmitted?: (job: WorkflowJob) => void) => Promise<AssetItem | undefined>;

  refreshTemplates: () => Promise<RefreshTemplatesResult>;
  saveTemplate: (input: {
    id?: string;
    name: string;
    description?: string;
    category?: WorkflowTemplate['category'];
    tags?: string[];
    nodes?: CanvasNode[];
    edges?: CanvasEdge[];
  }) => Promise<WorkflowTemplate | undefined>;
  saveSelectedSubgraph: (input: {
    id?: string;
    name: string;
    description?: string;
    exposeAsSkill?: boolean;
    nodeIds?: string[];
  }) => Promise<WorkflowTemplate | undefined>;
  insertTemplateSubgraph: (
    templateId: string,
    anchorPos?: { x: number; y: number },
  ) => Promise<CanvasNode[]>;
  deleteTemplate: (templateId: string) => Promise<void>;
  createProjectFromTemplate: (templateId: string, name?: string) => Promise<ProjectMetadata>;
  createCanvasFromTemplate: (templateId: string, name?: string) => Promise<CanvasDocument | undefined>;
  refreshUsageAnalytics: () => Promise<void>;

  refreshProjectAssets: (projectId: string) => Promise<void>;
  refreshCanvasMediaHealth: (
    projectId: string,
    canvasId: string,
    canvasOverride?: CanvasDocument,
  ) => Promise<MediaHealthMap>;
  refreshAllAssets: () => Promise<void>;
  uploadAsset: (
    projectId: string,
    file: File,
    opts?: { category?: AssetRef['category']; role?: AssetRef['role'] },
  ) => Promise<AssetItem>;

  refreshUserPresets: () => Promise<void>;
  addUserPreset: (preset: Omit<MaterialPreset, 'id' | 'source'>) => void;
  deleteUserPreset: (id: string) => void;

  refreshProviders: () => Promise<void>;
  saveProvider: (provider: ProviderSaveInput) => Promise<void>;
  deleteProvider: (providerId: string) => Promise<void>;
  testProvider: typeof api.testProvider;
  refreshModels: (opts?: { manual?: true | string; modality?: ModelDescriptor['modality']; providerId?: string; q?: string; refresh?: boolean }) => Promise<boolean>;
  refreshAccount: (refresh?: boolean, opts?: { skipModels?: boolean }) => Promise<AccountStatus | null>;
  selectOpenDesignWorkspace: (workspaceId: string) => Promise<AccountStatus | null>;
  loginOpenDesign: (opts?: { hookId?: OpenTvHookId; entryId?: string; inlineError?: boolean }) => Promise<boolean>;
  logoutOpenDesign: () => Promise<void>;
  refreshAgents: (refresh?: boolean) => Promise<boolean>;
  addCustomAgent: (agent: LocalAgentInfo) => Promise<void>;
  deleteCustomAgent: (agentId: string) => Promise<void>;
  refreshMcpConfig: (reason?: 'boot' | 'recovered') => Promise<void>;
  refreshSettings: () => Promise<void>;
  updateUserSettings: (patch: Partial<UserSettingsConfig>) => Promise<boolean>;
  setDefaultModel: (model: ModelDescriptor) => Promise<boolean>;
  setDefaultAgent: (agentId: string, modelId?: string, reasoning?: string) => Promise<void>;
  rememberAgentSelection: (next: { agentId: string; modelId?: string; reasoning?: string }) => Promise<void>;
  inspectLocalAgent: (agentId: string) => Promise<LocalAgentInfo | null>;
  cancelInspectLocalAgent: (agentId: string) => void;
  addCustomAgentModel: (agentId: string, modelId: string) => Promise<void>;
  openSettings: (section?: string) => void;
  setSettingsSection: (section: SettingsSection) => void;
  closeSettings: () => void;

  loadAgentTasks: () => Promise<void>;
  loadSessions: (projectId: string, canvasId?: string) => Promise<void>;
  createSession: (
    projectId: string,
    opts?: {
      textOnlyTarget?: string;
      returnSessionId?: string;
      canvasId?: string;
      title?: string;
      agentId?: string;
      modelId?: string;
      reasoning?: string;
      mode?: AgentExecutionMode;
      permissionMode?: AgentPermissionMode;
    },
  ) => Promise<AgentSession>;
  setActiveSession: (projectId: string, sessionId: string, canvasId?: string) => void;
  updateAgentSession: (
    projectId: string,
    sessionId: string,
    patch: {
      localDraft?: AgentSession['localDraft'] | null;
      title?: string;
      pinned?: boolean;
      agentId?: string;
      modelId?: string;
      reasoning?: string;
      mode?: AgentExecutionMode;
      permissionMode?: AgentPermissionMode;
    },
  ) => Promise<AgentSession | null>;
  deleteAgentSession: (projectId: string, sessionId: string) => Promise<void>;
  startAgentTurn: (
    projectId: string,
    sessionId: string | null | undefined,
    payload: AgentTurnInput,
    options?: SendOptions,
  ) => Promise<boolean>;
  stopAgentSession: (projectId: string, sessionId: string) => Promise<void>;
  approveAgentAction: (
    projectId: string,
    sessionId: string,
    approvalId: string,
    decision: 'approve' | 'deny' | 'session',
    alwaysAllow?: boolean,
  ) => Promise<void>;
  enqueueAgentMessage: (projectId: string, sessionId: string, payload: AgentTurnInput) => Promise<void>;
  updateQueuedAgentMessage: (
    projectId: string,
    sessionId: string,
    queueId: string,
    content: string,
  ) => Promise<void>;
  deleteQueuedAgentMessage: (projectId: string, sessionId: string, queueId: string) => Promise<void>;
  sendQueuedAgentMessageNow: (projectId: string, sessionId: string, queueId: string) => Promise<void>;
  compactAgentSession: (projectId: string, sessionId: string) => Promise<void>;
  rateAgentTurn: (
    projectId: string,
    sessionId: string,
    messageId: string,
    feedback: Omit<AgentTurnFeedback, 'updatedAt'>,
  ) => Promise<void>;
  openAgentTask: (projectId: string, sessionId: string) => Promise<void>;
  requestFocusNode: (nodeId: string | null) => void;
  queueAgentMention: (item: MentionItem | null) => void;
  openFilePreview: (projectId: string, filePath: string, line?: number) => void;
  closeFilePreview: () => void;
  sendAgentMessage: (
    projectId: string,
    sessionId: string | undefined,
    payload: AgentTurnInput,
    onSetupAccepted?: () => void,
    resumeRevision?: string,
  ) => Promise<boolean>;

  setActiveDrawer: (drawer: DrawerKind) => void;
  toggleDrawer: (drawer: Exclude<DrawerKind, null>) => void;
  setDrawerPinned: (pinned: boolean) => void;
  toggleDrawerPinned: () => void;
  setDrawerExpanded: (expanded: boolean) => void;
  toggleDrawerExpanded: () => void;
  setViewMode: (mode: ViewMode) => void;
  setAgentDock: (dock: AgentDockMode) => void;
  setCanvasToolMode: (mode: CanvasToolMode) => void;
  setCanvasInputMode: (mode: CanvasInputMode) => void;
  setCanvasScrollbarMode: (mode: CanvasScrollbarMode) => void;
  openPricingPage: OpenPricingPage;
  openModal: (
    kind: Exclude<NonNullable<ModalState>['kind'], 'missing-assets'>,
    section?: string,
    hookId?: OpenTvHookId,
  ) => void;
  openDirector3D: (nodeId: string) => void;
  openVideoEditor: (nodeId: string, initialTimeline?: CanvasNodeData['editorTimeline']) => void;
  closeModal: () => void;

  pushToast: (message: string, kind?: ToastItem['kind'], billing?: LinkBilling) => void;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
  syncToastRoute: (pathname: string) => void;
  markCheckoutOutbound: (plan?: typeof planCheckout) => void;
  clearSessionExpired: () => void;
  syncAccountOnReturn: (fromOtherTab?: boolean) => Promise<void>;

  handleAppEvent: (event: AppEvent) => void;
}

interface StoreHost {
  formatUserError: typeof standaloneError;
  capabilities: Capabilities;
  root: HTMLElement;
  setLocale(locale: Locale): void;
  locale: string;
}

// Project bundles include drafts, even when there is no rendered media to stitch.
export const canOpenExport = (state: AppState) => Boolean(state.getActiveCanvas()?.nodes.length);
export const showPricing = (state: AppState) => !isCloud() && (state.standalone
  ? state.runtimeConfig.featureFlags.pricingPageEnabled : state.billing.available);
export function isCloudWorkspaceReadOnly(accountStatus: AccountStatus | null | undefined): boolean {
  if (!isCloud()) return false;
  if (accountStatus?.writable === false) return true;
  if (accountStatus?.effectiveWriteAccess === 'read_only') return true;
  if ((accountStatus?.workspaceRole ?? '').trim().toLowerCase() === 'viewer') return true;
  return false;
}

export const showAccountAction = (state: AppState) => state.accountStatus?.signedIn ? state.canLogout : state.canLogin;
export const planLabel = (state: AppState) =>
  state.standalone ? state.accountStatus?.plan ?? state.accountStatus?.billing?.planTier
    : state.billing.available ? state.billing.plan : undefined;

export const ACCOUNT_CHANGE_KEY = 'opentv.accountChanged';

// A re-authorization restores the same person's draft, but never resumes the send.
export function agentDraftScope(account: AccountStatus | null) {
  if (!account?.signedIn) return 'local';
  return JSON.stringify([account.userId || account.email || account.accountScope, account.workspaceId]);
}

// The hosted shell stores these logical draft slots in one session-only record.
export function homeDraftKey(account: AccountStatus | null) {
  if (!account) return;
  if (!account.signedIn) return 'homeDraft';
  return account.userId || account.email ? 'homeDraft.' + agentDraftScope(account) : undefined;
}

function accountAccessChanged(prev: AccountStatus | null, next: AccountStatus) {
  return prev?.accountScope !== next.accountScope || prev?.signedIn !== next.signedIn || prev?.userId !== next.userId ||
    prev?.email !== next.email || prev?.workspaceId !== next.workspaceId ||
    prev?.workspaceRole !== next.workspaceRole || prev?.plan !== next.plan ||
    prev?.billing?.planStatus !== next.billing?.planStatus;
}

function accountUpdate(state: AppState, accountStatus: AccountStatus) {
  const changed = accountAccessChanged(state.accountStatus, accountStatus);
  return {
    accountStatus,
    ...(accountStatus.signedIn ? { loginNotice: undefined } : {}),
    loginIncomplete: false,
    sessionExpired: accountStatus.signedIn || changed ? false : state.sessionExpired,
    ...(changed ? {
      models: state.models.filter((model) => model.providerKind !== 'opendesign-account'),
      modelWarnings: state.modelWarnings.filter((warning) => warning.providerId !== 'opendesign-account'),
      modelsLoaded: false,
      modelsStatus: 'loading' as const,
    } : {}),
  };
}

function productLocale(locale: string): Locale {
  return matchLanguage(locale) ?? 'en-US';
}

// OpenTV has a single active router. Give each mount fresh actions so late API
// completions only update the store that issued them.
let activeStore: ReturnType<typeof createAppStore> | undefined;

function currentStore() {
  if (!activeStore) throw new Error(`${BRAND.displayName} is not mounted`);
  return activeStore;
}

export function interactiveLaunchPrompt(prompt: string, locale: Locale) {
  const zh = locale === 'zh-CN';
  if (!prompt.trim()) return zh ? '请根据附件创建互动影游，搭建可试玩的分支剧情树。'
    : 'Create a playable interactive drama with branching choices from the attached reference.';
  if (/互动影游|互动剧|interactive drama/i.test(prompt)) return prompt;
  return prompt + (zh ? '\n\n请在当前项目中创建互动影游，搭建可试玩的分支剧情树。'
    : '\n\nCreate a playable interactive drama with branching choices in this project.');
}

export function useAppStore<T>(selector: (state: AppState) => T): T {
  return useStore(currentStore(), selector);
}

useAppStore.getState = () => currentStore().getState();
useAppStore.setState = (...args: [Partial<AppState> | ((state: AppState) => Partial<AppState>)]) => currentStore().setState(...args);
useAppStore.subscribe = (listener: (state: AppState, prevState: AppState) => void) => currentStore().subscribe(listener);

export function currentAgentContext() {
  return currentStore().agentContext;
}

export function setCapabilities(next: Capabilities) {
  return currentStore().setCapabilities(next);
}

export function initializeStore(preferences: Preferences, host?: StoreHost) {
  let lifetime = new AbortController();
  const saves = host ? createCanvasSaves() : standaloneSaves;
  let store = createAppStore(preferences, lifetime.signal, saves, host);
  const unsubscribeWorkspace = subscribeWorkspace(() => {
    const { locale, theme, interactiveDrafts } = store.getState();
    lifetime.abort();
    saves.resetWorkspace();
    lifetime = new AbortController();
    store = createAppStore(preferences, lifetime.signal, saves, host);
    store.setState({ locale, theme, interactiveDrafts });
    activeStore = store;
  });
  activeStore = store;
  applyThemeToDom(store.getState().theme, host?.root);
  return {
    canvasSaves: saves,
    setLocale(locale: string) {
      const language = productLocale(locale);
      store.setState({ locale: language, languagePreference: language });
    },
    setTheme(theme: 'dark' | 'light') {
      store.setState({ theme });
      applyThemeToDom(theme, host?.root);
    },
    dispose() {
      unsubscribeWorkspace();
      lifetime.abort();
      if (activeStore === store) activeStore = undefined;
      return saves.dispose();
    },
  };
}

function createAppStore(
  preferences: Preferences,
  signal: AbortSignal,
  canvasSaves: ReturnType<typeof createCanvasSaves>,
  host?: StoreHost,
) {
  // File identities belong to one in-memory draft. Dropping the files releases its retry state.
  const interactiveRetries = new WeakMap<File, {
    lifetime: AbortController; prompt?: string; ratio: AspectRatio; files: File[];
    projectId: string; canvasId: string; attachments: AssetRef[];
  }>();
  let accountLifetime = new AbortController();
  let setupLifetime = new AbortController();
  const sessionLoadSeq = new Map<string, number>();
  let allAssetsSeq = 0;

  function bumpSessionLoadSeq(key: string): number {
    const next = (sessionLoadSeq.get(key) ?? 0) + 1;
    sessionLoadSeq.set(key, next);
    return next;
  }

  // A response may be older than a snapshot received during the request even
  // when both carry the same millisecond timestamp.
  function staleSessionResponse(existing: AgentSession | undefined, incoming: AgentSession, before?: AgentSession) {
    return isSessionSnapshotStale(existing, incoming) ||
      (existing && existing !== before && existing.updatedAt === incoming.updatedAt &&
        existing.messages.length === incoming.messages.length && existing.state !== 'running');
  }

  // Shared by the composer, inline stage prompt and provider-setup replay.
  // Register synchronously so even Enter in the picker's click tick sees the PATCH.
  const pendingSelections = new Map<string, PendingSelection>();

  const blockingAgentSessions = new Map<string, number>();
  const deletingCanvases = new Set<string>();
  const pendingTakes = new Map<string, Promise<string | undefined>>();
  const clientSaveId = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);

  // Link an immutable local edit only to its own PUT response. A server conflict
  // may be recoverable for editing but must not silently retarget a pending turn.
  const acknowledged = new WeakMap<CanvasDocument, CanvasDocument>();

  const { hasUnsavedChanges } = canvasSaves;
  let pendingAccountChange: Promise<unknown> | undefined;
  function notifyAccountChange() {
    if (capabilities !== standalone || signal.aborted) return;
    try { localStorage.setItem(ACCOUNT_CHANGE_KEY, String(Date.now())); } catch { return; }
  }

  function changingAccount<T>(request: Promise<T>) {
    const change = request.finally(() => {
      if (pendingAccountChange === change) pendingAccountChange = undefined;
    });
    pendingAccountChange = change;
    return change;
  }

  let leaving: Promise<boolean> | undefined;
  function confirmCanvasLeave() {
    let discard: (keys: string[]) => void;
    return leaving ??= canvasSaves.canLeave(async () => {
      const { discardCanvas, confirmCanvasDiscard } = await import('./discardCanvas');
      discard = keys => discardCanvas(store, keys, canvasKey, refreshRemoteCanvas);
      return () => !signal.aborted && confirmCanvasDiscard(store);
    }, keys => {
      discard(keys);
    }).finally(() => { leaving = undefined; });
  }

  // Events can arrive on either side of the PUT response. Coalesce them per
  // canvas and re-read after acknowledgement unless the PUT itself was the event.
  const deferredRefresh = new Map<string, () => void>();
  function deferRefresh(projectId: string, canvasId: string, revision?: string) {
    const key = canvasKey(projectId, canvasId);
    deferredRefresh.set(key, () => {
      const current = store.getState().canvases[key];
      if (current && (!revision || current.revision !== revision)) refreshRemoteCanvas(projectId, canvasId);
    });
  }

  const stopRefresh = canvasSaves.subscribe(() => {
    for (const [key, refresh] of deferredRefresh) {
      if (hasUnsavedChanges(key)) continue;
      deferredRefresh.delete(key);
      refresh();
    }
  });

  // A delayed event, job response or background GET must not roll the editor
  // back to a snapshot that predates a pending or just-acknowledged edit.
  function applyRemoteCanvas(projectId: string, canvasId: string, canvas: CanvasDocument) {
    const key = canvasKey(projectId, canvasId);
    if (signal.aborted || deletingCanvases.has(key)) return;
    if (hasUnsavedChanges(key)) return deferRefresh(projectId, canvasId, canvas.revision);
    const current = store.getState().canvases[key];
    if (!current || canvas.updatedAt < current.updatedAt) return;
    if (isCloud() && current.revision && canvas.revision && BigInt(canvas.revision) < BigInt(current.revision)) return;
    rememberCanvasBase(undefined, canvas);
    store.setState(state => ({
      canvases: { ...state.canvases, [key]: canvas },
      remoteCanvasSyncSeq: state.remoteCanvasSyncSeq + 1,
      lastRemoteCanvasSyncKey: key,
    }));
    const active = store.getState();
    if (active.activeProjectId === projectId && active.activeCanvasId === canvasId) {
      void active.refreshCanvasMediaHealth(projectId, canvasId, canvas);
    }
  }

  function refreshRemoteCanvas(projectId: string, canvasId: string, discard = false) {
    if (signal.aborted) return;
    const key = canvasKey(projectId, canvasId);
    if (hasUnsavedChanges(key)) return deferRefresh(projectId, canvasId);
    const original = store.getState().canvases[key];
    if (!original) return;
    void api.getCanvas(projectId, canvasId).then(canvas => {
      if (store.getState().canvases[key] === original && !hasUnsavedChanges(key)) {
        if (discard) {
          rememberCanvasBase(undefined, canvas);
          store.setState(state => ({ canvases: { ...state.canvases, [key]: canvas } }));
        } else applyRemoteCanvas(projectId, canvasId, canvas);
      }
    }).catch(() => {});
  }

  async function flushBeforeMutation(projectId: string, canvasId: string, saveCurrent = false) {
    const key = canvasKey(projectId, canvasId);
    if (saveCurrent) await store.getState().saveActiveCanvas(true);
    else await canvasSaves.flush(key);
    const state = store.getState();
    if (state.activeProjectId !== projectId || state.activeCanvasId !== canvasId) return false;
    if (!hasUnsavedChanges(key)) return true;
    state.pushToast(state.locale === 'zh-CN'
      ? '画布保存失败，操作已取消。请先重试保存。'
      : 'Canvas save failed. Retry saving before continuing.', 'error');
    return false;
  }

  const stillOnCanvas = (doc?: CanvasDocument) =>
    !!doc && !signal.aborted && matchesSavedCanvas(acknowledged, doc, store.getState().getActiveCanvas());

  async function runExpandedWorkflow(nodeId?: string) {
    const canvas = store.getState().getActiveCanvas();
    if (!canvas) return;
    const actions = await import('./workflowActions');
    if (stillOnCanvas(canvas)) await actions.runExpandedWorkflow(workflowContext, canvas, nodeId);
  }

  // A send and a local run share the same precondition. Do not let a newer edit
  // silently change the target after the user clicked the button.
  async function prepareCanvas(projectId: string, canvasId: string, action: 'send' | 'run' | 'take' = 'send') {
    const key = canvasKey(projectId, canvasId);
    if (signal.aborted || deletingCanvases.has(key)) return;
    // Let already accepted edits finish before DELETE, but do not dispatch a
    // generation or send an Agent request while the canvas is being removed.
    const mayProceed = () => !signal.aborted && (action === 'take' || !deletingCanvases.has(key));
    const take = pendingTakes.get(key);
    if (take) {
      const revision = await take;
      if (!mayProceed()) return;
      if (revision) return revision;
    }
    const doc = store.getState().canvases[key];
    if (action === 'run') await store.getState().saveActiveCanvas(true);
    else if (hasUnsavedChanges(key)) await canvasSaves.flush(key);
    const state = store.getState();
    if (!mayProceed()) return;
    const saved = state.canvases[key];
    if (action === 'run' && (state.activeProjectId !== projectId || state.activeCanvasId !== canvasId)) return;
    if (!saved?.revision || hasUnsavedChanges(key) || !matchesSavedCanvas(acknowledged, doc, saved)) {
      state.pushToast(state.locale === 'zh-CN'
        ? '画布尚未同步，操作已暂停。请核对后重试。'
        : 'Canvas not synced. Review it before trying again.', 'error');
      return;
    }
    return saved.revision;
  }

  function workspaceFailure(code: string | undefined, message: string) {
    if (code !== 'account_changed' && code !== 'workspace_unavailable') return;
    const state = store.getState();
    void state.refreshAccount(true);
    return code === 'account_changed' ? message : workspaceUnavailable[state.locale];
  }

  let bootstrapPromise: Promise<void> | null = null;
  // The entry point and RootLayout can bootstrap the same guest store. Share
  // the catalog load without blocking the composer, and retry after failures.
  let guestCatalog: { locale: Locale } | undefined;
  function loadGuestCatalog(locale: Locale) {
    if (guestCatalog?.locale === locale) return;
    const request = { locale };
    guestCatalog = request;
    void api.listTemplates({ locale }).then(templates => {
      if (!signal.aborted && guestCatalog === request) store.setState({ templates });
    }).catch(() => {
      if (guestCatalog === request) guestCatalog = undefined;
    });
  }
  let localBootstrap: Promise<void>;
  const needsDraftScope = (s: AppState) => !mountedBuild && !host && !s.accountStatus && !s.bootstrapped;
  let workspaceNavSeq = 0;
  let templatesRequest = 0;
  const takeSelectionSeqByNode = new Map<string, number>();
  const mediaHealthSeq = new Map<string, number>();
  let nextHealthSeq = 0;
  const hasCanvasMediaRef = (doc?: CanvasDocument) =>
    Boolean(
      doc &&
        (doc.consistencyLock?.locked ||
          doc.nodes.some(
            (n) =>
              n?.data &&
              ((n.data.inputAssets?.length ?? 0) > 0 ||
                (n.data.outputAssets?.length ?? 0) > 0 ||
                (n.data.stage3d?.cameras?.length ?? 0) > 0),
          )),
    );
  async function probeCanvasMediaHealth(
    projectId: string,
    canvasId: string,
    doc: CanvasDocument | undefined,
    timeoutMs: number,
    postCanvas: boolean,
  ): Promise<{ seq: number; health: MediaHealthMap | undefined }> {
    const key = canvasKey(projectId, canvasId);
    const seq = ++nextHealthSeq;
    mediaHealthSeq.set(key, seq);
    if (signal.aborted || (doc && !hasCanvasMediaRef(doc))) return { seq, health: {} };
    try {
      const health = await api.checkCanvasMediaHealth(
        projectId,
        canvasId,
        postCanvas && doc ? { canvas: doc } : undefined,
        AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      );
      return { seq, health };
    } catch {
      return { seq, health: undefined };
    }
  }
  let modelRequest = 0;
  let cloudBalanceRefreshTimer: ReturnType<typeof setTimeout> | null = null;
  function cancelCloudBalanceRefresh(): void {
    if (cloudBalanceRefreshTimer) {
      clearTimeout(cloudBalanceRefreshTimer);
      cloudBalanceRefreshTimer = null;
    }
  }
  function scheduleCloudBalanceRefresh(run: () => void): void {
    cancelCloudBalanceRefresh();
    cloudBalanceRefreshTimer = setTimeout(() => {
      cloudBalanceRefreshTimer = null;
      run();
    }, 1_500);
  }
  // Mounted builds always receive the shell's session and account capabilities.
  const standalone = mountedBuild
    ? undefined
    : createStandaloneCapabilities(
        api,
        (hookId) => {
          const safeHookId = parseOpenTvHookId(hookId);
          store.setState({
            modal: safeHookId ? { kind: 'pricing', hookId: safeHookId } : { kind: 'pricing' },
          });
        },
        () => store.getState().userSettings.defaultModels,
      );
  const provided = host?.capabilities ?? standalone;
  const formatUserError = mountedBuild ? host?.formatUserError : standaloneError;
  if (!provided || !formatUserError) throw new Error(`Mounted ${BRAND.displayName} requires host capabilities`);
  const initial = provided;
  let capabilities = initial;
  let unsubscribe: (() => void)[] = [];
  let billingVersion = 0;

  // Install before bootstrap. A mount owns its subscriptions until disposal.
  function setCapabilities(next: Capabilities) {
    if (signal.aborted) return () => {};
    for (const off of unsubscribe) off();
    unsubscribe = [];
    stopLoginPoll?.();
    cancelCloudBalanceRefresh();
    cancelCheckout();
    pendingAccountChange = undefined;
    capabilities = next;
    ++modelRequest;
    ++loginAttempt;
    ++accountRequest;
    ++billingVersion;
    const local = next === standalone;
    store.setState({
      standalone: local,
      canLogin: Boolean(next.auth?.login),
      canLogout: Boolean(next.auth?.logout),
      accountStatus: null,
      loginNotice: undefined,
      loginIncomplete: false,
      billing: { available: false },
      modelsLoaded: false,
      modelsStatus: 'idle',
      models: local ? initialModels : [],
      modelDefaults: local ? modelDefaults(initialModels, store.getState().userSettings.defaultModels) : {},
    });
    const listeners = [
      next.session.on?.('accountChanged', (account) => {
        ++accountRequest;
        const version = ++billingVersion;
        const accountStatus = toAccountStatus(account);
        store.setState(state => ({
          ...accountUpdate(state, accountStatus), sessionExpired: false, billing: { available: false },
        }));
        syncTrackingIdentity(accountStatus);
        void next.billing.getSummary({ refresh: true }).then((result) => {
          if (version === billingVersion && result.ok) store.setState({ billing: result.data });
        });
        void store.getState().refreshModels({ refresh: true });
      }),
      next.billing.on?.('summaryChanged', (billing) => {
        ++billingVersion;
        store.setState({ billing });
      }),
      next.models?.on?.('catalogChanged', () => void store.getState().refreshModels({ refresh: true })),
    ];
    const owner = listeners.filter((off) => off !== undefined);
    unsubscribe = owner;
    return () => {
      if (unsubscribe === owner) setCapabilities(initial);
    };
  }

  function reportCapabilityError(error: HostError) {
    if (error.code !== 'ABORTED') store.getState().pushToast(error.message, 'error');
  }

  let mcpSession = 0;
  // Settings responses are full snapshots. A concurrent refresh or unrelated
  // PATCH must not undo a permission toggle while it saves or after it settles.
  let permissionVersion = 0;
  function settingsSnapshot(settings: UserSettingsConfig, version: number) {
    const state = store.getState();
    return state.savingPermission || version !== permissionVersion
      ? { ...settings, permissionMode: state.userSettings.permissionMode }
      : settings;
  }

  // Mounted builds delegate UI preferences to the host shell and omit local config persistence.
  const uiPrefsSync =
    mountedBuild || isCloud()
      ? undefined
      : host
        ? undefined
        : createUiPreferencesSync({
            preferences,
            storageKeys: {
              theme: STORAGE_THEME,
              locale: STORAGE_LOCALE,
              canvasInputMode: STORAGE_CANVAS_INPUT,
              canvasScrollbarMode: STORAGE_CANVAS_SCROLLBARS,
              canvasMinimapVisible: STORAGE_CANVAS_MINIMAP,
              drawerPinned: STORAGE_DRAWER_PINNED,
            },
            signal,
            onPersistedUiPrefs: (persisted) => {
              // Merge only confirmed UI preference fields so concurrent non-UI setting updates are never clobbered.
              store.setState((state) => ({
                userSettings: { ...state.userSettings, ...persisted },
              }));
            },
          });

  let pendingCheckout = false;
  let checkout: ReturnType<typeof planCheckout> | undefined;
  function cancelCheckout() {
    checkout?.cancel();
    checkout = undefined;
    pendingCheckout = false;
  }
  let accountRequest = 0;
  let loginAttempt = 0;
  let lastLoginHook: OpenTvHookId = 'settings_account_signin';
  let fallbackLoginId: string | undefined;
  function openAuthorization(status: AccountStatus) {
    // Vela opens the browser first. A later poll may already describe another tab's login.
    if (!fallbackLoginId || status.loginId !== fallbackLoginId || !status.loginPending || !status.browserOpenFailed) return;
    const url = safeAuthorizationUrl(status.authUrl);
    if (!url || getHost().surface !== 'web') return;
    fallbackLoginId = undefined;
    try { window.open(url, '_blank', 'noopener,noreferrer'); } catch { /* blocked */ }
  }
  let stopLoginPoll: ReturnType<typeof pollBrowserLogin> | undefined;

  // A reload loses the timer, but the local Vela process can still be authorizing.
  function startLoginPoll(status: AccountStatus, attempt = loginAttempt) {
    // Mounted builds use the shell's sign-in events and never need the local Vela poller.
    if (mountedBuild) return;
    if (signal.aborted || !store.getState().standalone || status.signedIn || status.error ||
        !status.connectorInstalled || stopLoginPoll?.isActive()) return;
    const { getState: get, setState: set } = store;
    stopLoginPoll = pollBrowserLogin(refresh =>
      checkBrowserLoginOnce({
        attempt,
        getLoginAttempt: () => loginAttempt,
        nextAccountRequest: () => ++accountRequest,
        getAccountRequest: () => accountRequest,
        isSignedIn: () => Boolean(get().accountStatus?.signedIn),
        fetchStatus: async () => {
          const result = await accountSnapshot(capabilities, refresh);
          return result.ok ? { ...result.data.accountStatus, summary: result.data.billing } : null;
        },
        onPending: ({ summary, ...status }) => {
          openAuthorization(status);
          set({ accountStatus: status, billing: summary, loginNotice: 'pending' });
        },
        onIncomplete: ({ summary, ...status }) => {
          set(state => ({ ...accountUpdate(state, status), billing: summary, loginIncomplete: true, loginNotice: status.loginError ?? 'runtime' }));
        },
        onSignedIn: async ({ summary, ...status }) => {
          set(state => ({ ...accountUpdate(state, status), billing: summary }));
          syncTrackingIdentity(status);
          notifyAccountChange();
          await get().refreshModels({ refresh: true });
        },
      }),
      window, document, expired => set({
        loginPolling: false,
        ...(expired && attempt === loginAttempt ? { loginNotice: 'timeout' as const, loginIncomplete: true } : {}),
      }),
    );
    openAuthorization(status);
    set({ loginPolling: true, loginIncomplete: false, loginNotice: 'pending' });
  }

  // Polling also drives the jobs menu when SSE is disconnected. A delayed
  // submission or progress response must never regress a terminal event, a
  // forward status transition (queued -> running), or a newer executor sequence.
  const jobRefreshSeqByProject = new Map<string, number>();

  function updateJob(job: WorkflowJob, expired = false) {
    if (!job || typeof job.id !== 'string') return;
    store.setState(state => ({
      jobs: mergeJobUpdate(state.jobs, job, expired),
    }));
  }

  function mergeJobsSnapshot(projectId: string, incomingJobs: WorkflowJob[]) {
    applyCloudJobs(incomingJobs);
    store.setState(state => ({
      jobs: mergeJobSnapshot(state.jobs, projectId, incomingJobs),
    }));
  }

  // Closing a tab activates the next project before React Router commits its URL.
  // Wait for both the active canvas and the mounted route before consuming a notice.
  let toastRoute: ReturnType<typeof parseWorkspacePath> | undefined;
  const receive = isCloud() && cloudFailures(cloudScope()!.id, signal, (current, unconfirmed) => {
    const state = store.getState();
    if (state.route !== 'workspace' || state.viewMode !== 'canvas') return;
    if (toastRoute !== undefined && (toastRoute?.viewMode !== 'canvas' ||
        toastRoute.projectId !== state.activeProjectId ||
        toastRoute.canvasId !== state.activeCanvasId)) return;
    const { projectId, canvasId, runId } = current[0];
    if (state.activeProjectId !== projectId || state.activeCanvasId !== canvasId) return;
    const copy = state.locale === 'zh-CN' ? cloudZh : cloudEn;
    const message = unconfirmed ? unconfirmedResult[state.locale]
      : current.length > 1 ? copy.batchFailure : failureMessage(current[0], state.locale);
    for (const toast of state.toasts) {
      if (toast.canvasFailure?.runId === runId) state.dismissToast(toast.id);
    }
    showToast(message, unconfirmed ? 'warning' : 'error', undefined, {
      runId: runId!, keys: current.map(job => nodeKey(projectId, canvasId, job.nodeId!)),
    });
    return true;
  }, job => store.getState().cloudOutcomes.get(nodeKey(job.projectId, job.canvasId, job.nodeId!))?.id === job.id);

  function applyCloudJobs(jobs: WorkflowJob[], live = false) {
    if (!receive || signal.aborted) return;
    const state = store.getState();
    const outcomes = new Map(state.cloudOutcomes);
    let changed = false;
    for (const [key, job] of latestNodeJobs(jobs)) {
      if (job.projectId !== state.activeProjectId) continue;
      if (receive(outcomes.get(key), job, live)) {
        outcomes.set(key, job);
        changed = true;
      }
    }
    if (!changed) return;
    store.setState({ cloudOutcomes: outcomes });
    // A batch notice remains relevant until every failed node has a newer job.
    for (const toast of state.toasts) {
      const notice = toast.canvasFailure;
      if (notice && notice.keys.every(key => outcomes.get(key)?.runId !== notice.runId)) state.dismissToast(toast.id);
    }
  }

  observeJobs(updateJob);

  const toastTimers = new Map<string, number>();
  function showToast(displayMessage: string, kind: ToastItem['kind'], billing?: LinkBilling, canvasFailure?: ToastItem['canvasFailure']) {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const previous = store.getState().toasts.find(t => !billing && !t.billing && t.kind === kind && t.message === displayMessage);
    if (previous) store.getState().dismissToast(previous.id);
    store.setState((state) => ({ toasts: [...state.toasts, { id, kind, message: displayMessage, billing, canvasFailure }] }));
    if (billing) return;
    const duration = kind === 'error' || (kind === 'warning' && canvasFailure) ? 6000 : kind === 'success' ? 2600 : 4200;
    toastTimers.set(id, window.setTimeout(() => store.getState().dismissToast(id), duration));
  }

  signal.addEventListener('abort', () => {
    accountLifetime.abort();
    setupLifetime.abort();
    pendingSelections.clear();
    workspaceNavSeq++;
    loginAttempt++;
    stopLoginPoll?.();
    accountRequest++;
    billingVersion++;
    modelRequest++;
    templatesRequest++;
    for (const off of unsubscribe.splice(0)) off();
    cancelCloudBalanceRefresh();
    cancelCheckout();
    stopRefresh();
    observeJobs(undefined);
    for (const timer of toastTimers.values()) window.clearTimeout(timer);
  }, { once: true });

  const initialLanguage = host
    ? productLocale(host.locale)
    : uiPrefsSync
      ? uiPrefsSync.initial.languagePreference
      : readLanguagePreference(preferences);
  const store: StoreApi<AppState> = createStore<AppState>((set, get) => ({
  canvasSaves,
  requestConfirmation: createConfirmationRequest(() => store, signal),
  confirmCanvasLeave,
  // Standalone also accepts existing browser integration events on window.
  preferences,
  interactiveDrafts: {},
  uiEvents: host ? new EventTarget() : window,
  theme: uiPrefsSync ? uiPrefsSync.initial.theme : readStoredTheme(preferences),
  locale: initialLanguage === 'system' ? systemLocale() : initialLanguage,
  languagePreference: initialLanguage,
  bootstrapped: false,
  projectsLoaded: false,
  health: null,
  route: 'home',
  returnRoute: 'home',
  settingsSection: 'general',
  homeTab: 'home',
  lastAgentSelection: readLastAgentSelection(),
  savingPermission: false,
  userSettings: {
    defaultAgent: { agentId: 'opentv-native' },
    defaultModels: {
      text: DEFAULT_MODEL_BY_MODALITY.text,
      image: DEFAULT_MODEL_BY_MODALITY.image,
      video: DEFAULT_MODEL_BY_MODALITY.video,
      audio: DEFAULT_MODEL_BY_MODALITY.audio,
    },
    followUpBehavior: 'steer',
    autoGenerateMultimodal: true,
    telemetryEnabled: true,
    defaultAspectRatio: '16:9',
    defaultResolution: '720p',
    customAgentModels: {},
  },

  projects: [],
  openProjectIds: [],
  activeProjectId: null,
  activeCanvasId: null,
  canvases: {},
  remoteCanvasSyncSeq: 0,
  lastRemoteCanvasSyncKey: null,
  selectedNodeId: null,
  selectedNodeIds: [],
  selectedEdgeIds: [],
  clipboard: null,
  minimapVisible: uiPrefsSync ? uiPrefsSync.initial.canvasMinimapVisible : readStoredMinimapVisible(preferences),

  projectAssets: {},
  canvasMediaHealth: {},
  allAssets: [],
  allAssetsLoading: false,
  allAssetsLoaded: false,
  userPresets: readStoredPresets(preferences),

  providers: [],
  models: initialModels,
  modelsLoaded: false,
  modelsStatus: 'idle',
  modelWarnings: [],
  accountStatus: null,
  loginPolling: false,
  loginIncomplete: false,
  standalone: true,
  runtimeConfig: initialRuntimeConfig(),
  canLogin: true,
  canLogout: true,
  billing: { available: false },
  modelDefaults: {},
  cloudAgentModels: [],
  cloudDefaultAgentModelId: null,
  localAgents: [],
  allLocalAgents: [],
  customAgents: [],
  sessions: {},
  rejectedTurns: {},
  activeSessionId: {},
  agentTasks: [],
  focusNodeId: null,
  pendingAgentMention: null,
  filePreview: null,
  jobs: [],
  cloudOutcomes: new Map(),
  mcpConfig: null,
  templates: [],
  usageAnalytics: null,

  historyPast: {},
  historyFuture: {},
  canUndo: false,
  canRedo: false,

  activeDrawer: null,
  drawerPinned: uiPrefsSync ? uiPrefsSync.initial.drawerPinned : readStoredDrawerPinned(preferences),
  drawerExpanded: false,
  viewMode: 'canvas',
  interactiveSyncSeq: 0,
  agentDock: isCloud() ? 'closed' : 'sidebar',
  canvasToolMode: 'select',
  canvasInputMode: uiPrefsSync ? uiPrefsSync.initial.canvasInputMode : readStoredCanvasInputMode(preferences),
  canvasScrollbarMode: uiPrefsSync ? uiPrefsSync.initial.canvasScrollbarMode : readStoredCanvasScrollbarMode(preferences),
  syncState: 'synced',
  modal: null,
  toasts: [],
  sessionExpired: false,

  defaultAspectRatio: '16:9',
  defaultResolution: '720p',
  announcementDismissed: false,

  bootstrap: async (until) => {
    const waitForLocal = !mountedBuild && until === 'local';
    if (bootstrapPromise) return waitForLocal ? localBootstrap : bootstrapPromise;

    const run = (async () => {
      if (isCloudGuest()) {
        if (get().bootstrapped) {
          loadGuestCatalog(get().locale);
          return;
        }
        set({
          projects: [],
          projectsLoaded: true,
          accountStatus: {
            mode: 'opendesign',
            signedIn: false,
            connectorInstalled: false,
            checkedAt: new Date().toISOString(),
          },
          canLogin: false,
          canLogout: false,
        });
        loadGuestCatalog(get().locale);
        set({ bootstrapped: true });
        return;
      }
      // Merge projects created while local reads and remote account checks are in flight.
      const projectsPromise = api
        .listProjects((message) => get().pushToast(message, 'error'))
        .then((fetchedProjects) => {
          set((state) => {
            const localOnly = state.projects.filter(
              (p) => !fetchedProjects.some((fp) => fp.id === p.id),
            );
            return { projectsLoaded: true, projects: [...localOnly, ...fetchedProjects] };
          });
        })
        .catch(() => {
          set({ projectsLoaded: true });
        });

      if (isCloud()) {
        if (host) {
          void capabilities.session.getAccount().then(result => {
            if (!signal.aborted && result.ok) {
              const nextAccount = toAccountStatus(result.data);
              set({ accountStatus: nextAccount });
              syncTrackingIdentity(nextAccount);
            }
          });
        } else {
          // The features request has already verified the OIDC cookie and membership.
          const wsId = cloudScope()?.id;
          set((state) => ({
            accountStatus: {
              mode: 'opendesign',
              signedIn: true,
              connectorInstalled: false,
              workspaceId: wsId,
              accountScope: wsId,
              ...(state.accountStatus?.workspaceId === wsId && state.accountStatus?.effectiveWriteAccess
                ? {
                    effectiveWriteAccess: state.accountStatus.effectiveWriteAccess,
                    writable: state.accountStatus.writable,
                  }
                : {}),
              checkedAt: new Date().toISOString(),
            },
            canLogin: false,
            canLogout: false,
          }));
          void api.getAccountStatus().then((live) => {
            if (signal.aborted || !live) return;
            set((state) => {
              const prev = state.accountStatus;
              const nextWritable =
                typeof live.writable === 'boolean'
                  ? live.writable
                  : live.effectiveWriteAccess
                    ? live.effectiveWriteAccess === 'writable'
                    : prev?.writable;
              const nextEffectiveWriteAccess =
                live.effectiveWriteAccess ??
                (typeof nextWritable === 'boolean' ? (nextWritable ? 'writable' : 'read_only') : prev?.effectiveWriteAccess);
              return {
                accountStatus: {
                  ...prev,
                  ...live,
                  mode: live.mode ?? prev?.mode ?? 'opendesign',
                  signedIn: live.signedIn ?? true,
                  connectorInstalled: live.connectorInstalled ?? prev?.connectorInstalled ?? false,
                  workspaceId: live.workspaceId ?? prev?.workspaceId ?? wsId,
                  accountScope: live.accountScope ?? live.workspaceId ?? prev?.accountScope ?? wsId,
                  ...(nextWritable !== undefined ? { writable: nextWritable } : {}),
                  ...(nextEffectiveWriteAccess ? { effectiveWriteAccess: nextEffectiveWriteAccess } : {}),
                  checkedAt: new Date().toISOString(),
                },
              };
            });
          }).catch((error) => {
            // fail-open for status hydration: server write routes still enforce 403 read_only
            console.warn('[opentv] Failed to hydrate cloud account write access', error);
          });
        }
        if (!mountedBuild) {
          void initWebTracking({
            telemetryEnabled: true,
            clearStoredOnDisable: false,
            locale: get().locale,
            account: get().accountStatus,
          });
        }
        void get().refreshModels();
        void get().refreshUserPresets();
        void api.listTemplates({ locale: get().locale }).then(templates => set({ templates }))
          .catch(async () => {
            if (signal.aborted || !cloudScope()?.features) return;
            const { getTranslations } = await import('../i18n');
            if (!signal.aborted) get().pushToast(getTranslations(get().locale).cloud.failed, 'error');
          });
        await projectsPromise;
        set({ bootstrapped: true });
        return;
      }
      const accountAtStart = ++accountRequest;
      const billingAtStart = billingVersion;
      const settingsVersion = permissionVersion;
      const account = Promise.allSettled([accountSnapshot(capabilities)]);
      const local = Promise.allSettled([api.getHealth(), api.getSettings(), api.listProviders()]).then(([healthR, settingsR, providersR]) => {
        set((state) => {
          const nextSettings = settingsR.status === 'fulfilled' ? settingsSnapshot(settingsR.value, settingsVersion) : state.userSettings;
          return {
            health: healthR.status === 'fulfilled' ? healthR.value : state.health,
            modelDefaults: state.standalone ? modelDefaults(state.models, nextSettings.defaultModels) : state.modelDefaults,
            providers: providersR.status === 'fulfilled' ? providersR.value : state.providers,
            userSettings: nextSettings,
            defaultAspectRatio: nextSettings.defaultAspectRatio ?? state.defaultAspectRatio,
            defaultResolution: nextSettings.defaultResolution ?? state.defaultResolution,
          };
        });
        if (!host && uiPrefsSync && settingsR.status === 'fulfilled') {
          uiPrefsSync.reconcileSettings(settingsR.value, {
            applyPatch: (patch) => set(patch),
            applyTheme: (mode) => applyThemeToDom(mode),
            applyLocale: (loc) => {
              if (typeof document !== 'undefined') document.documentElement.lang = loc;
              syncTrackingLocale(loc);
            },
          });
        }
        return settingsR;
      });
      if (!mountedBuild) localBootstrap = Promise.allSettled([projectsPromise, local]).then(() => undefined);
      const accountReady = Promise.all([local, account]).then(([settingsR, [accountR]]) => {
        if (accountR.status === 'fulfilled' && accountR.value.ok && accountAtStart === accountRequest) {
          const { accountStatus, billing } = accountR.value.data;
          set(billingAtStart === billingVersion ? { accountStatus, billing } : { accountStatus });
        }
        if (mountedBuild || host) return;
        const currentState = get();
        if (accountAtStart === accountRequest && currentState.accountStatus?.loginPending) {
          startLoginPoll(currentState.accountStatus);
        }
        void initWebTracking({
          telemetryEnabled:
            settingsR.status === 'fulfilled'
              ? Boolean(currentState.userSettings.telemetryEnabled)
              : false,
          clearStoredOnDisable: settingsR.status === 'fulfilled',
          locale: currentState.locale,
          account: currentState.accountStatus,
        });
      });

      // Probe slow endpoints (including cold local CLI discovery) in background so Canvas renders immediately.
      const bootTemplatesSeq = templatesRequest === 0 ? ++templatesRequest : -1;
      void Promise.allSettled([
        get().refreshModels(),
        get().refreshAgents(),
        get().loadAgentTasks(),
        get().refreshMcpConfig('boot'),
        bootTemplatesSeq > 0
          ? api.listTemplates({ locale: get().locale }).then((templates) => {
              if (!signal.aborted && bootTemplatesSeq === templatesRequest) {
                set({ templates });
              }
            }).catch(() => undefined)
          : Promise.resolve(),
      ]);

      await Promise.allSettled([projectsPromise, accountReady]);
      set({ bootstrapped: true, projectsLoaded: true });
    })().finally(() => {
      if (bootstrapPromise === run) {
        bootstrapPromise = null;
      }
    });

    bootstrapPromise = run;
    return waitForLocal ? localBootstrap : run;
  },

  setTheme: (theme, options) => {
    applyThemeToDom(theme, host?.root);
    const persist = options?.persist !== false;
    if (uiPrefsSync) {
      uiPrefsSync.recordWrite('theme', STORAGE_THEME, theme, persist);
    } else if (persist) {
      try {
        preferences.set(STORAGE_THEME, theme);
      } catch {
        // ignore
      }
    }
    set({ theme });
  },

  toggleTheme: () => {
    const resolved = resolveTheme(get().theme);
    get().setTheme(resolved === 'dark' ? 'light' : 'dark');
  },

  setLocale: (languagePreference, options) => {
    const locale = languagePreference === 'system' ? systemLocale() : languagePreference;
    if (host) {
      host.setLocale(locale);
      return;
    }
    const persist = options?.persist !== false;
    if (uiPrefsSync) {
      uiPrefsSync.recordWrite('locale', STORAGE_LOCALE, languagePreference, persist);
    } else if (persist) {
      try {
        preferences.set(STORAGE_LOCALE, languagePreference);
      } catch {
        // ignore
      }
    }
    const prevLocale = get().locale;
    document.documentElement.lang = locale;
    set({ locale, languagePreference });
    syncTrackingLocale(locale);
    if (isCloudGuest() && locale !== prevLocale && get().bootstrapped) {
      loadGuestCatalog(locale);
    } else if (isCloud() && locale !== prevLocale && get().templates.length > 0) {
      void api.listTemplates({ locale }).then(templates => {
        if (!signal.aborted && get().locale === locale) {
          set({ templates });
        }
      }).catch(() => {});
    }
  },

  setDefaultAspectRatio: (defaultAspectRatio) => set({ defaultAspectRatio }),
  setDefaultResolution: (defaultResolution) => set({ defaultResolution }),
  dismissAnnouncement: () => set({ announcementDismissed: true }),

  setHomeTab: (homeTab) => {
    workspaceNavSeq += 1;
    set({ route: 'home', homeTab });
    if (homeTab === 'assets') {
      void get().refreshAllAssets();
    } else if (homeTab === 'mcp' || homeTab === 'plugins') {
      void get().refreshAgents();
      void get().refreshMcpConfig();
    } else if (homeTab === 'usage') {
      void get().refreshUsageAnalytics();
    } else if (homeTab === 'featured') {
      void get().refreshTemplates();
    }
  },

  goHome: () => {
    workspaceNavSeq += 1;
    set({ route: 'home', homeTab: 'home', activeProjectId: null, viewMode: 'canvas' });
  },

  syncHomeRoute: (homeTab) => {
    const state = get();
    // The lazy home shell can mount while a startup deep link is already opening.
    if (state.route === 'home' && state.homeTab === homeTab && state.activeProjectId === null) return;
    workspaceNavSeq += 1;
    set({ route: 'home', homeTab, activeProjectId: null });
  },

  syncWorkspaceView: (viewMode) => {
    workspaceNavSeq += 1;
    const state = get();
    if (state.route === 'workspace' && state.viewMode === viewMode) {
      return;
    }
    set({ route: 'workspace', viewMode });
  },

  refreshProjects: async () => {
    if (isCloudGuest()) {
      set({ projects: [], projectsLoaded: true });
      return;
    }
    try {
      const projects = await api.listProjects((message) => get().pushToast(message, 'error'));
      set({ projects, projectsLoaded: true });
    } catch (err) {
      set({ projectsLoaded: true });
      get().pushToast(err instanceof Error ? err.message : 'Failed to load projects', 'error');
    }
  },

  openProject: async (projectId, canvasId) => {
    if (hasUnsavedChanges() && !await confirmCanvasLeave()) return { ok: false, stale: true };
    const navSeq = ++workspaceNavSeq;
    set({ syncState: 'syncing' });
    try {
      const { project, canvases, activeCanvas, draftScope } = await api.getProject(projectId, needsDraftScope(get()));
      if (navSeq !== workspaceNavSeq) {
        return { ok: false, stale: true };
      }

      const fallbackCanvasId =
        project.activeCanvasId ?? canvases?.[0]?.id ?? project.canvases?.[0]?.id ?? 'canvas-1';
      let targetCanvasId = canvasId ?? fallbackCanvasId;

      const canvasMap: Record<string, CanvasDocument> = {};
      for (const c of canvases ?? []) canvasMap[canvasKey(projectId, c.id)] = c;
      if (activeCanvas) canvasMap[canvasKey(projectId, activeCanvas.id)] = activeCanvas;

      if (!canvases?.some(doc => doc.id === targetCanvasId) && activeCanvas?.id !== targetCanvasId) {
        try {
          const loaded = await api.getCanvas(projectId, targetCanvasId);
          canvasMap[canvasKey(projectId, targetCanvasId)] = loaded;
        } catch {
          if (canvasId && targetCanvasId !== fallbackCanvasId) {
            targetCanvasId = fallbackCanvasId;
            if (!canvasMap[canvasKey(projectId, targetCanvasId)]) {
              try {
                const fallbackLoaded = await api.getCanvas(projectId, targetCanvasId);
                canvasMap[canvasKey(projectId, targetCanvasId)] = fallbackLoaded;
              } catch {
                // fallback if canvas needs creation
              }
            }
          }
        }
      }

      if (navSeq !== workspaceNavSeq || signal.aborted) {
        return { ok: false, stale: true };
      }

      set((state) => {
        const key = canvasKey(projectId, targetCanvasId);
        if (canvasMap[key]) rememberCanvasBase(undefined, canvasMap[key]);
        return {
          route: 'workspace',
          startupDraftScope: draftScope,
          projects: state.projects.some((p) => p.id === project.id)
            ? state.projects.map((p) => (p.id === project.id ? project : p))
            : [project, ...state.projects],
          openProjectIds: state.openProjectIds.includes(projectId)
            ? state.openProjectIds
            : [...state.openProjectIds, projectId],
          activeProjectId: projectId,
          activeCanvasId: targetCanvasId,
          viewMode: 'canvas',
          canvases: { ...state.canvases, ...canvasMap },
          canvasMediaHealth: { ...state.canvasMediaHealth, [key]: {} },
          selectedNodeId: null,
          selectedNodeIds: [],
          selectedEdgeIds: [],
          syncState: 'synced',
          canUndo: (state.historyPast[key]?.length ?? 0) > 0,
          canRedo: (state.historyFuture[key]?.length ?? 0) > 0,
        };
      });
      void get().refreshCanvasMediaHealth(projectId, targetCanvasId);

      if (isCloud()) get().handleAppEvent({ type: 'connected', timestamp: new Date().toISOString() });
      else void get().refreshProjectJobs(projectId);
      void get().refreshProjectAssets(projectId);
      void get().loadSessions(projectId, targetCanvasId);
      return { ok: true, project, canvasId: targetCanvasId };
    } catch (err) {
      if (navSeq !== workspaceNavSeq) {
        return { ok: false, stale: true };
      }
      const message = err instanceof Error ? err.message : 'Failed to open project';
      set({ syncState: 'error' });
      get().pushToast(message, 'error');
      return { ok: false, error: message };
    }
  },

  closeProjectTab: (projectId) => {
    const state = get();
    const nextOpen = state.openProjectIds.filter((id) => id !== projectId);
    const wasActive = state.route === 'workspace' && state.activeProjectId === projectId;
    if (state.activeProjectId !== projectId) {
      set({ openProjectIds: nextOpen });
      return { wasActive: false, nextProjectId: state.activeProjectId, nextCanvasId: state.activeCanvasId };
    }
    workspaceNavSeq += 1;
    const nextActive = nextOpen[nextOpen.length - 1] ?? null;
    if (!nextActive) {
      set({
        openProjectIds: nextOpen,
        activeProjectId: null,
        activeCanvasId: null,
        selectedNodeId: null,
        selectedNodeIds: [],
        canUndo: false,
        canRedo: false,
        viewMode: 'canvas',
        route: 'home',
      });
      return { wasActive, nextProjectId: null, nextCanvasId: null };
    }
    const nextProj = state.projects.find((p) => p.id === nextActive);
    const nextCanvasId = nextProj?.activeCanvasId ?? nextProj?.canvases?.[0]?.id ?? null;
    const nextKey = nextCanvasId ? canvasKey(nextActive, nextCanvasId) : null;
    set({
      openProjectIds: nextOpen,
      activeProjectId: nextActive,
      activeCanvasId: nextCanvasId,
      selectedNodeId: null,
      selectedNodeIds: [],
      selectedEdgeIds: [],
      canUndo: nextKey ? (state.historyPast[nextKey]?.length ?? 0) > 0 : false,
      canRedo: nextKey ? (state.historyFuture[nextKey]?.length ?? 0) > 0 : false,
      viewMode: 'canvas',
    });
    if (isCloud()) void get().refreshProjectJobs(nextActive);
    return { wasActive, nextProjectId: nextActive, nextCanvasId };
  },

  prepareProject: async (input) => {
    const lifetime = accountLifetime;
    workspaceNavSeq += 1;
    const ratio = input.aspectRatio ?? get().defaultAspectRatio;
    const files = input.initialFiles ?? [];
    const key = !isCloud() && input.intent === 'interactive_drama' ? files[0] : undefined;
    const retry = key && interactiveRetries.get(key);
    const resume = retry && retry.lifetime === lifetime && retry.prompt === input.initialPrompt && retry.ratio === ratio &&
      retry.files.length === files.length && retry.files.every((file, index) => file === files[index]) &&
      retry.projectId === get().activeProjectId && retry.canvasId === get().activeCanvasId
      ? get().projects.find(item => item.id === retry.projectId) : undefined;
    let project: ProjectMetadata;
    let targetCanvasId: string;
    const uploadedAttachments: AssetRef[] = [];
    if (resume && retry) {
      project = resume;
      targetCanvasId = retry.canvasId;
      uploadedAttachments.push(...retry.attachments);
    } else {
      const { project: owner, canvas, draftScope } = await api.createProject({
        name: input.name,
        kind: input.kind ?? 'short-drama',
        aspectRatio: ratio,
        description: input.description,
        initialPrompt: input.initialPrompt, draftId: input.draftId, source: input.source, entryId: input.entryId,
      }, needsDraftScope(get()));

      project = owner;
      targetCanvasId = canvas?.id ?? project.activeCanvasId ?? project.canvases?.[0]?.id ?? 'canvas-1';

      set((state) => ({
        startupDraftScope: draftScope,
        projects: [owner, ...state.projects.filter((p) => p.id !== owner.id)],
        openProjectIds: state.openProjectIds.includes(owner.id) ? state.openProjectIds : [...state.openProjectIds, owner.id],
        activeProjectId: owner.id,
        activeCanvasId: targetCanvasId,
        viewMode: input.initialViewMode ?? (input.intent === 'interactive_drama' ? 'interactive' : 'canvas'),
        canvases: canvas
          ? { ...state.canvases, [canvasKey(owner.id, canvas.id)]: canvas }
          : state.canvases,
        route: 'workspace',
        selectedNodeId: null,
        selectedNodeIds: [],
        syncState: 'synced',
      }));

      if (!canvas) {
        await get().openCanvas(owner.id, targetCanvasId, { preserveViewMode: true });
      }
    }

    lifetime.signal.throwIfAborted();
    if (key) interactiveRetries.set(key, {
      lifetime, prompt: input.initialPrompt, ratio, files: [...files], projectId: project.id, canvasId: targetCanvasId,
      attachments: uploadedAttachments,
    });
    for (const file of files.slice(uploadedAttachments.length)) {
      uploadedAttachments.push(await api.uploadAsset(project.id, file));
      lifetime.signal.throwIfAborted();
    }
    void get().refreshProjectAssets(project.id);
    // A blank project can navigate immediately. Waiting for its session list
    // here leaves the old URL (and active tab) pointing at the previous project.
    const loadingSessions = get().loadSessions(project.id, targetCanvasId);
    const complete = () => {
      if (key && interactiveRetries.get(key)?.attachments === uploadedAttachments) interactiveRetries.delete(key);
    };
    return { project, targetCanvasId, uploadedAttachments, loadingSessions, complete };
  },

  createProject: async (input) => {
    const lifetime = accountLifetime;
    const { project, targetCanvasId, uploadedAttachments, loadingSessions, complete } = await get().prepareProject(input);
    if (!isCloud() && input.launchAgent && (input.initialPrompt?.trim() || uploadedAttachments.length > 0)) {
      await loadingSessions;
      lifetime.signal.throwIfAborted();
      set({ agentDock: 'sidebar' });
      const legacyCanvasId = resolveLegacyCanvasId(project.canvases);
      const sessions = (get().sessions[project.id] ?? []).filter((s) =>
        sessionBelongsToCanvas(s, targetCanvasId, legacyCanvasId),
      );
      const effectiveMode = input.mode ?? 'auto';
      const effectivePermissionMode =
        input.permissionMode ?? get().userSettings.permissionMode ?? 'auto';
      const effectiveContent = input.intent === 'interactive_drama'
        ? interactiveLaunchPrompt(input.initialPrompt?.trim() ?? '', get().locale)
        : input.initialPrompt?.trim() ||
        `请查看并处理我上传的文件（${uploadedAttachments.map((a) => a.name).join('、')}）。`;
      const turn = get().startAgentTurn(project.id, sessions[0]?.id, {
        canvasId: targetCanvasId,
        content: effectiveContent,
        agentId: input.agentId,
        modelId: input.modelId,
        explicitSettings: input.explicitSettings,
        reasoning: input.reasoning,
        mode: effectiveMode,
        permissionMode: effectivePermissionMode,
        mentions: input.mentions?.length ? input.mentions : undefined,
        attachments: uploadedAttachments.length ? uploadedAttachments : undefined,
      }, { launchAgentId: input.agentId, implicitModelId: input.modelId });
      if (input.intent === 'interactive_drama' && !await turn) {
        throw new Error(getTranslations(get().locale).agentFeedback.sendFailed);
      }
    }

    complete();
    return project;
  },

  updateProject: async (projectId, patch) => {
    set({ syncState: 'syncing' });
    try {
      const updated = await api.updateProject(projectId, patch);
      set((state) => ({
        projects: state.projects.map((p) => (p.id === projectId ? updated : p)),
        syncState: 'synced',
      }));
    } catch (err) {
      set({ syncState: 'error' });
      get().pushToast(err instanceof Error ? err.message : 'Failed to update project', 'error');
    }
  },

  deleteProject: async (projectId) => {
    try {
      await api.deleteProject(projectId);
      set((state) => ({
        projects: state.projects.filter((p) => p.id !== projectId),
        openProjectIds: state.openProjectIds.filter((id) => id !== projectId),
        activeProjectId: state.activeProjectId === projectId ? null : state.activeProjectId,
        route: state.activeProjectId === projectId ? 'home' : state.route,
        viewMode: state.activeProjectId === projectId ? 'canvas' : state.viewMode,
      }));
      return true;
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Failed to delete project', 'error');
      return false;
    }
  },

  linkLocalFolder: async (rootDir, name) => {
    workspaceNavSeq += 1;
    const { project, canvas } = await api.linkLocalFolder(rootDir, name);
    const targetCanvasId = canvas?.id ?? project.activeCanvasId ?? project.canvases?.[0]?.id ?? 'canvas-1';
    set((state) => ({
      projects: [project, ...state.projects.filter((p) => p.id !== project.id)],
      openProjectIds: state.openProjectIds.includes(project.id)
        ? state.openProjectIds
        : [...state.openProjectIds, project.id],
      activeProjectId: project.id,
      activeCanvasId: targetCanvasId,
      viewMode: 'canvas',
      canvases: canvas
        ? { ...state.canvases, [canvasKey(project.id, canvas.id)]: canvas }
        : state.canvases,
      route: 'workspace',
    }));
    void get().refreshProjectAssets(project.id);
    void get().loadSessions(project.id, targetCanvasId);
    return project;
  },

  importProjectZip: async (file) => {
    const { project, blockedNodes, missingAssets } = await api.importProjectZip(file);
    await get().refreshProjects();
    const opened = await get().openProject(project.id, missingAssets?.[0]?.canvasId);
    const isZh = get().locale === 'zh-CN';
    if (opened.ok) {
      if (missingAssets?.length) {
        set({ modal: { kind: 'missing-assets', items: missingAssets } });
      } else if (blockedNodes && blockedNodes.length > 0) {
        get().pushToast(
          isZh
            ? `项目包已导入，其中 ${blockedNodes.length} 个节点需先登录或切换可用模型后运行`
            : `Project imported. ${blockedNodes.length} node(s) need sign-in or an available model before running.`,
          'warning',
        );
      } else {
        get().pushToast(isZh ? '项目包导入成功' : 'Project imported', 'success');
      }
    }
    return project;
  },

  openCanvas: async (projectId, canvasId, opts) => {
    if (hasUnsavedChanges() && !await confirmCanvasLeave()) return { ok: false, stale: true };
    const navSeq = ++workspaceNavSeq;
    set({ syncState: 'syncing' });
    try {
      const canvas = await api.getCanvas(projectId, canvasId);
      if (navSeq !== workspaceNavSeq || signal.aborted) {
        return { ok: false, stale: true };
      }
      const previousProjectActiveCanvasId = get().projects.find((p) => p.id === projectId)?.activeCanvasId;
      set((state) => {
        const key = canvasKey(projectId, canvasId);
        rememberCanvasBase(undefined, canvas);
        return {
          route: 'workspace',
          activeProjectId: projectId,
          activeCanvasId: canvasId,
          projects: state.projects.map(p => p.id === projectId ? { ...p, activeCanvasId: canvasId } : p),
          viewMode: opts?.preserveViewMode ? state.viewMode : 'canvas',
          canvases: { ...state.canvases, [key]: canvas },
          canvasMediaHealth: { ...state.canvasMediaHealth, [key]: {} },
          selectedNodeId: null,
          selectedNodeIds: [],
          selectedEdgeIds: [],
          syncState: 'synced',
          canUndo: (state.historyPast[key]?.length ?? 0) > 0,
          canRedo: (state.historyFuture[key]?.length ?? 0) > 0,
        };
      });
      void get().refreshCanvasMediaHealth(projectId, canvasId);
      if (previousProjectActiveCanvasId !== canvasId) {
        void api.updateProject(projectId, { activeCanvasId: canvasId }).catch(() => {});
      }
      void get().loadSessions(projectId, canvasId);
      return { ok: true, canvas };
    } catch (err) {
      if (navSeq !== workspaceNavSeq) {
        return { ok: false, stale: true };
      }
      const message = err instanceof Error ? err.message : 'Failed to open canvas';
      set({ syncState: 'error' });
      get().pushToast(message, 'error');
      return { ok: false, error: message };
    }
  },

  renameCanvas: async (canvas, input) => {
    const { projectId, id, revision } = canvas;
    const name = input.trim();
    if (!name || !revision) throw new Error('Invalid canvas name or revision');
    if (hasUnsavedChanges(canvasKey(projectId, id))) throw new Error('Save pending edits before renaming.');
    let result: CanvasDocument;
    let conflict = false;
    try {
      result = await api.renameCanvas(projectId, id, name, revision);
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409) throw error;
      result = await api.getCanvas(projectId, id, AbortSignal.timeout(6000));
      conflict = true;
    }
    // Preserve pending local edits and update both the tab and the switcher.
    applyRemoteCanvas(projectId, id, result);
    await get().refreshProjects();
    return conflict && result.name !== name ? result : null;
  },

  createCanvas: async (projectId, name) => {
    if (hasUnsavedChanges() && !await confirmCanvasLeave()) return undefined;
    workspaceNavSeq += 1;
    try {
      const existing = get().projects.find((p) => p.id === projectId)?.canvases ?? [];
      const taken = new Set(existing.map((c) => c.name.trim().toLowerCase()));
      let nextIdx = existing.length + 1;
      while (taken.has(`canvas ${nextIdx}`)) nextIdx += 1;
      const resolvedName = name?.trim() || `Canvas ${nextIdx}`;
      const canvas = await api.createCanvas(projectId, resolvedName);
      if (isCloud()) {
        await api.updateProject(projectId, { activeCanvasId: canvas.id }).catch(() => {});
      }
      const { project } = await api.getProject(projectId);
      set((state) => ({
        projects: state.projects.map((p) => (p.id === projectId ? project : p)),
        activeCanvasId: canvas.id,
        viewMode: 'canvas',
        canvases: { ...state.canvases, [canvasKey(projectId, canvas.id)]: canvas },
        activeSessionId: { ...state.activeSessionId, [canvasKey(projectId, canvas.id)]: '' },
        selectedNodeId: null,
        selectedNodeIds: [],
      }));
      void get().loadSessions(projectId, canvas.id);
      return canvas;
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Failed to create canvas', 'error');
      return undefined;
    }
  },

  deleteCanvas: async (projectId, canvasId, opts) => {
    const key = canvasKey(projectId, canvasId);
    if (deletingCanvases.has(key)) return { ok: false, activeCanvasId: null };
    deletingCanvases.add(key);
    try {
      const taking = pendingTakes.get(key);
      if (taking) await taking;
      if (hasUnsavedChanges(key)) {
        await canvasSaves.flush(key);
        if (hasUnsavedChanges(key) && !await confirmCanvasLeave()) {
          return { ok: false, activeCanvasId: get().activeCanvasId, cancelled: true };
        }
      }
      const result = await api.deleteCanvas(projectId, canvasId);
      const project = result?.project ?? (await api.getProject(projectId)).project;
      const nextCid = project.activeCanvasId ?? project.canvases?.[0]?.id ?? null;
      const wasActive = get().activeProjectId === projectId && get().activeCanvasId === canvasId;
      set((state) => {
        const nextActiveSessions = { ...state.activeSessionId };
        delete nextActiveSessions[key];
        return {
          projects: state.projects.map((p) => (p.id === projectId ? project : p)),
          ...withoutCanvases(state, [key], mediaHealthSeq),
          activeSessionId: nextActiveSessions,
          activeCanvasId: wasActive ? nextCid : state.activeCanvasId,
        };
      });
      if (wasActive && nextCid) {
        await get().openCanvas(projectId, nextCid, { preserveViewMode: true });
      }
      return {
        ok: true,
        activeCanvasId: wasActive && get().activeProjectId === projectId && get().activeCanvasId === nextCid
          ? nextCid : null,
      };
    } catch (err) {
      const fallback =
        get().locale === 'zh-CN'
          ? '删除画布失败，请稍后重试。'
          : 'Failed to delete canvas. Please try again.';
      const message = err instanceof Error && err.message ? err.message : fallback;
      if (!opts?.silentError) {
        get().pushToast(message, 'error');
      }
      return { ok: false, activeCanvasId: null, error: message };
    } finally {
      deletingCanvases.delete(key);
    }
  },

  stillOnCanvas,
  getActiveCanvas: () => {
    const { activeProjectId, activeCanvasId, canvases } = get();
    if (!activeProjectId || !activeCanvasId) return undefined;
    return canvases[canvasKey(activeProjectId, activeCanvasId)];
  },

  getActiveProject: () => {
    const { activeProjectId, projects } = get();
    if (!activeProjectId) return undefined;
    return projects.find((p) => p.id === activeProjectId);
  },

  pushHistorySnapshot: (explicitSnapshot) => {
    const { activeProjectId, activeCanvasId, canvases, historyPast } = get();
    if (!activeProjectId || !activeCanvasId) return;
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    if (!current && !explicitSnapshot) return;
    const snap: CanvasHistorySnapshot = explicitSnapshot
      ? structuredClone(explicitSnapshot)
      : structuredClone({
          nodes: current!.nodes,
          edges: current!.edges,
        });
    const nextPast = [...(historyPast[key] ?? []), snap].slice(-50);
    set((state) => ({
      historyPast: { ...state.historyPast, [key]: nextPast },
      historyFuture: { ...state.historyFuture, [key]: [] },
      canUndo: nextPast.length > 0,
      canRedo: false,
    }));
  },

  undo: () => {
    const { activeProjectId, activeCanvasId, canvases, historyPast, historyFuture } = get();
    if (!activeProjectId || !activeCanvasId) return;
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    const past = historyPast[key] ?? [];
    if (!current || past.length === 0) return;

    const prev = past[past.length - 1];
    const nextPast = past.slice(0, -1);
    const currentSnap: CanvasHistorySnapshot = structuredClone({
      fields: prev.fields && recoveryFields(current),
      nodes: current.nodes,
      edges: current.edges,
    });
    const nextFuture = [currentSnap, ...(historyFuture[key] ?? [])].slice(0, 50);

    const restoredNodes = structuredClone(prev.nodes);
    const validIds = new Set(restoredNodes.map((n) => n.id));

    set((state) => {
      const nextSelected = state.selectedNodeIds.filter((id) => validIds.has(id));
      return {
        canvases: {
          ...state.canvases,
          [key]: {
            ...current,
            ...(prev.fields && recoveryFields(prev.fields)),
            nodes: restoredNodes,
            edges: structuredClone(prev.edges),
            updatedAt: new Date().toISOString(),
          },
        },
        historyPast: { ...state.historyPast, [key]: nextPast },
        historyFuture: { ...state.historyFuture, [key]: nextFuture },
        canUndo: nextPast.length > 0,
        canRedo: nextFuture.length > 0,
        selectedNodeIds: nextSelected,
        selectedNodeId: nextSelected[0] ?? null,
        selectedEdgeIds: [],
      };
    });
    void get().saveActiveCanvas();
  },

  redo: () => {
    const { activeProjectId, activeCanvasId, canvases, historyPast, historyFuture } = get();
    if (!activeProjectId || !activeCanvasId) return;
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    const future = historyFuture[key] ?? [];
    if (!current || future.length === 0) return;

    const next = future[0];
    const nextFuture = future.slice(1);
    const currentSnap: CanvasHistorySnapshot = structuredClone({
      fields: next.fields && recoveryFields(current),
      nodes: current.nodes,
      edges: current.edges,
    });
    const nextPast = [...(historyPast[key] ?? []), currentSnap].slice(-50);

    const restoredNodes = structuredClone(next.nodes);
    const validIds = new Set(restoredNodes.map((n) => n.id));

    set((state) => {
      const nextSelected = state.selectedNodeIds.filter((id) => validIds.has(id));
      return {
        canvases: {
          ...state.canvases,
          [key]: {
            ...current,
            ...(next.fields && recoveryFields(next.fields)),
            nodes: restoredNodes,
            edges: structuredClone(next.edges),
            updatedAt: new Date().toISOString(),
          },
        },
        historyPast: { ...state.historyPast, [key]: nextPast },
        historyFuture: { ...state.historyFuture, [key]: nextFuture },
        canUndo: nextPast.length > 0,
        canRedo: nextFuture.length > 0,
        selectedNodeIds: nextSelected,
        selectedNodeId: nextSelected[0] ?? null,
        selectedEdgeIds: [],
      };
    });
    void get().saveActiveCanvas();
  },

  setNodes: (nodes, persist = true, recordHistory = false) => {
    const { activeProjectId, activeCanvasId, canvases } = get();
    if (!activeProjectId || !activeCanvasId) return;
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    if (!current) return;
    if (recordHistory) get().pushHistorySnapshot();
    const validIds = new Set(nodes.map((n) => n.id));
    set((state) => {
      const nextSelected = state.selectedNodeIds.filter((id) => validIds.has(id));
      return {
        canvases: {
          ...state.canvases,
          [key]: { ...current, nodes, updatedAt: new Date().toISOString() },
        },
        selectedNodeIds: nextSelected,
        selectedNodeId: nextSelected[0] ?? null,
      };
    });
    if (persist) void get().saveActiveCanvas();
  },

  setEdges: (edges, persist = true, recordHistory = false) => {
    const { activeProjectId, activeCanvasId, canvases } = get();
    if (!activeProjectId || !activeCanvasId) return;
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    if (!current) return;
    if (recordHistory) get().pushHistorySnapshot();
    const validEdgeIds = new Set(edges.map((e) => e.id));
    set((state) => ({
      canvases: {
        ...state.canvases,
        [key]: { ...current, edges, updatedAt: new Date().toISOString() },
      },
      selectedEdgeIds: state.selectedEdgeIds.filter((id) => validEdgeIds.has(id)),
    }));
    if (persist) void get().saveActiveCanvas();
  },

  addNode: (nodeType, opts) => {
    const { activeProjectId, activeCanvasId, canvases, defaultAspectRatio, locale } = get();
    if (!activeProjectId || !activeCanvasId) return undefined;
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    if (!current) return undefined;

    get().pushHistorySnapshot();
    const project = get().getActiveProject();
    const id = `node-${nodeType}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const count = current.nodes.length;
    const defaults = makeDefaultNodeData(
      nodeType,
      project?.aspectRatio ?? defaultAspectRatio,
      get(),
      opts?.data?.mode,
    );
    const resolvedAspectRatio = opts?.data?.aspectRatio ?? defaults.aspectRatio;
    const position = opts?.position ?? computeNonOverlappingPosition(
      current.nodes,
      {
        x: 160 + (count % 4) * 320,
        y: 120 + Math.floor(count / 4) * 260,
      },
      nodeType,
      {},
      resolvedAspectRatio,
    );
    const newNode: CanvasNode = {
      id,
      type: nodeType,
      position,
      data: {
        ...defaults,
        ...opts?.data,
        nodeType,
      },
    };
    if (atlasUpscalerId(nodeType, newNode.data) && opts?.data?.resolution === undefined) {
      newNode.data.resolution = nodeType === 'video' ? '1080p' : undefined;
      if (nodeType === 'image') newNode.data.outscale ??= 2;
    }
    if (nodeType === 'audio') {
      const providerId = opts?.data?.model ? opts.data.providerId : newNode.data.providerId;
      const model = selectAudioNodeModel(get(), newNode.data.model, providerId);
      if (model && !opts?.data?.providerId) newNode.data.providerId = model.providerId;
      Object.assign(newNode.data, reconcileNodeParamsForModel('audio', newNode.data, model));
    }

    let nextNodes: CanvasNode[] = [...current.nodes, newNode];
    const nextEdges = [...current.edges];
    if (opts?.connectFromId) {
      const sourceNode = current.nodes.find((n) => n.id === opts.connectFromId);
      const anchorViolation = getScriptToAnchorViolation(
        sourceNode,
        newNode,
        current,
        project?.entities,
      );
      if (anchorViolation) {
        const auditCopy = getTranslations(locale).canvasAudit;
        const roleLabel =
          anchorViolation.targetRole === 'scene' ? auditCopy.roleScene : auditCopy.roleCharacter;
        get().pushToast(auditCopy.scriptAnchorBlocked(roleLabel), 'warning');
      } else {
        const check = sourceNode
          ? canConnectPorts(
              sourceNode.type,
              opts.sourceHandle,
              newNode.type,
              opts.targetHandle,
              canvasPortMode(newNode),
            )
          : null;
        nextEdges.push({
          id: `edge-${opts.connectFromId}-${id}-${Date.now().toString(36)}`,
          source: opts.connectFromId,
          target: id,
          sourceHandle: check?.resolvedSourceHandle ?? opts.sourceHandle ?? null,
          targetHandle: check?.resolvedTargetHandle ?? opts.targetHandle ?? null,
        });
      }
    }
    if (opts?.connectToId) {
      const targetNode = current.nodes.find((n) => n.id === opts.connectToId);
      const anchorViolation = getScriptToAnchorViolation(
        newNode,
        targetNode,
        current,
        project?.entities,
      );
      if (anchorViolation) {
        const auditCopy = getTranslations(locale).canvasAudit;
        const roleLabel =
          anchorViolation.targetRole === 'scene' ? auditCopy.roleScene : auditCopy.roleCharacter;
        get().pushToast(auditCopy.scriptAnchorBlocked(roleLabel), 'warning');
      } else {
        const targetMode = targetNode && canvasPortMode(targetNode);
        const check = targetNode
          ? canConnectPorts(
              newNode.type,
              opts.sourceHandle,
              targetNode.type,
              opts.targetHandle,
              targetMode,
            )
          : null;
        const resolvedTargetHandle = check?.resolvedTargetHandle ?? opts.targetHandle ?? null;
        if (targetNode && resolvedTargetHandle) {
          const tgtPort = getNodeInputPorts(targetNode.type, targetMode).find(
            (p) => p.id === resolvedTargetHandle,
          );
          if (tgtPort && !tgtPort.multiple) {
            const plan = targetMode === 'lipsync'
              ? resolveConnectionPlan(nextEdges, newNode, targetNode, opts.sourceHandle, resolvedTargetHandle,
                  new Map(nextNodes.map(node => [node.id, node])))
              : undefined;
            for (let index = nextEdges.length - 1; index >= 0; index--) {
              const edge = nextEdges[index];
              if (plan?.status === 'connect'
                ? plan.replaceEdgeIds.includes(edge.id)
                : edge.target === opts.connectToId && edge.targetHandle === resolvedTargetHandle) {
                nextEdges.splice(index, 1);
              }
            }
          }
        }
        nextEdges.push({
          id: `edge-${id}-${opts.connectToId}-${Date.now().toString(36)}`,
          source: id,
          target: opts.connectToId,
          sourceHandle: check?.resolvedSourceHandle ?? opts.sourceHandle ?? null,
          targetHandle: resolvedTargetHandle,
        });
        const reason = locale === 'zh-CN' ? '新增上游参考输入' : 'Upstream input connected';
        const nowIso = new Date().toISOString();
        nextNodes = markConnectionChanges(current, nextNodes, nextEdges, reason, nowIso);
      }
    }

    const nextCanvasDoc: CanvasDocument = {
      ...current,
      nodes: nextNodes,
      edges: nextEdges,
      updatedAt: new Date().toISOString(),
    };
    set((state) => ({
      canvases: {
        ...state.canvases,
        [key]: nextCanvasDoc,
      },
      selectedNodeId: id,
      selectedNodeIds: [id],
      selectedEdgeIds: [],
    }));
    void get().saveActiveCanvas();
    if ((newNode.data.inputAssets?.length ?? 0) > 0 || (newNode.data.outputAssets?.length ?? 0) > 0) {
      void get().refreshCanvasMediaHealth(activeProjectId, activeCanvasId, nextCanvasDoc);
    }
    return newNode;
  },

  updateNode: (nodeId, dataPatch, persist = true, recordHistory = false) => {
    const { activeProjectId, activeCanvasId, canvases, locale } = get();
    if (!activeProjectId || !activeCanvasId) return;
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    if (!current) return;
    const existingNode = current.nodes.find((n) => n.id === nodeId);
    if (!existingNode) return;

    if (dataPatch.model && dataPatch.model !== existingNode.data.model) {
      const previous = atlasUpscalerId(existingNode.type, existingNode.data);
      const upscaler = atlasUpscalerId(existingNode.type, { ...existingNode.data, ...dataPatch });
      if (upscaler && !previous && dataPatch.resolution === undefined) {
        dataPatch = existingNode.type === 'image'
          ? { ...dataPatch, resolution: undefined, outscale: dataPatch.outscale ?? 2 }
          : { ...dataPatch, resolution: '1080p' };
      } else if (!upscaler && existingNode.data.outscale !== undefined) {
        dataPatch = { ...dataPatch, outscale: undefined };
      }
    }

    if (existingNode.type === 'audio' && ['model', 'providerId', 'mode', 'voiceId', 'speakerVoice'].some(key => Object.hasOwn(dataPatch, key))) {
      const model = selectAudioNodeModel(get(), dataPatch.model ?? existingNode.data.model, dataPatch.providerId ?? existingNode.data.providerId);
      dataPatch = { ...dataPatch, ...speechVoicePatch(existingNode.data, dataPatch, model) };
    }

    const patchKeys = Object.keys(dataPatch) as Array<keyof CanvasNodeData>;
    const anyChanged = patchKeys.some((k) => !isFieldEqual(existingNode.data[k], dataPatch[k]));
    if (!anyChanged) return;
    if (recordHistory) get().pushHistorySnapshot();

    const { changed: staleChanged, isInputEdit } = patchChangesStaleKeys(
      existingNode.data,
      dataPatch,
    );
    const modeChanged =
      Object.prototype.hasOwnProperty.call(dataPatch, 'mode') &&
      existingNode.data.mode !== dataPatch.mode;

    const nowIso = new Date().toISOString();
    const selfReason = locale === 'zh-CN' ? '参数已修改' : 'Parameters changed';
    const shouldMarkSelfStale =
      persist &&
      isInputEdit &&
      existingNode.data.status === 'completed' &&
      !Object.prototype.hasOwnProperty.call(dataPatch, 'stale') &&
      !Object.prototype.hasOwnProperty.call(dataPatch, 'status');

    let nextNodes = current.nodes.map((n) => {
      if (n.id !== nodeId) return n;
      const mergedData: CanvasNodeData = {
        ...n.data,
        ...dataPatch,
        ...(shouldMarkSelfStale
          ? {
              stale: true,
              staleReason: selfReason,
              staleSince:
                n.data.stale && n.data.staleReason === selfReason ? n.data.staleSince : nowIso,
            }
          : {}),
      };
      return { ...n, data: mergedData };
    });

    let nextEdges = current.edges;
    let removedIncompatible = 0;
    if (modeChanged) {
      const updatedTarget = nextNodes.find((n) => n.id === nodeId)!;
      const nodesMap = new Map(nextNodes.map((n) => [n.id, n]));
      const reconciled = reconcileEdgesForNodeMode(updatedTarget, current.edges, nodesMap);
      nextEdges = reconciled.edges;
      removedIncompatible = reconciled.removedCount;
    }

    if (persist && staleChanged && (hasConnectionContent(existingNode.data) ||
        hasConnectionContent({ ...existingNode.data, ...dataPatch }))) {
      const sourceLabel = existingNode.data.label || nodeId;
      const marked = markDownstreamStale(
        nextNodes,
        nextEdges,
        [nodeId],
        locale === 'zh-CN' ? `上游「${sourceLabel}」已修改` : `Upstream "${sourceLabel}" updated`,
        nowIso,
      );
      nextNodes = marked.nodes;
    }

    const validEdgeIds = new Set(nextEdges.map((e) => e.id));
    set((state) => ({
      canvases: {
        ...state.canvases,
        [key]: { ...current, nodes: nextNodes, edges: nextEdges, updatedAt: persist ? nowIso : current.updatedAt },
      },
      ...(nextEdges !== current.edges
        ? { selectedEdgeIds: state.selectedEdgeIds.filter((id) => validEdgeIds.has(id)) }
        : {}),
    }));
    if (removedIncompatible > 0) {
      get().pushToast(
        locale === 'zh-CN'
          ? `切换模式后已自动移除 ${removedIncompatible} 条不兼容连线`
          : `Removed ${removedIncompatible} incompatible connection(s) for new mode`,
        'info',
      );
    }
    if (
      dataPatch.inputAssets !== undefined ||
      dataPatch.outputAssets !== undefined ||
      dataPatch.stage3d !== undefined
    ) {
      const updatedDoc = get().canvases[key];
      if (updatedDoc) void get().refreshCanvasMediaHealth(activeProjectId, activeCanvasId, updatedDoc);
    }
    if (persist) void get().saveActiveCanvas();
  },

  deleteElements: (nodeIds, edgeIds) => {
    const { activeProjectId, activeCanvasId, canvases, locale } = get();
    if (!activeProjectId || !activeCanvasId) return;
    if (nodeIds.length === 0 && edgeIds.length === 0) return;
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    if (!current) return;

    const removeNodeSet = new Set(nodeIds);
    const removeEdgeSet = new Set(edgeIds);
    const hasNodeHit = current.nodes.some((n) => removeNodeSet.has(n.id));
    const removedEdges = current.edges.filter(
      (e) => removeEdgeSet.has(e.id) || removeNodeSet.has(e.source) || removeNodeSet.has(e.target),
    );
    if (!hasNodeHit && removedEdges.length === 0) return;

    for (const id of nodeIds) {
      clearUploadPreviewUrl(id);
    }

    get().pushHistorySnapshot();
    const nowIso = new Date().toISOString();
    const survivingEdges = current.edges.filter(
      (e) => !removeEdgeSet.has(e.id) && !removeNodeSet.has(e.source) && !removeNodeSet.has(e.target),
    );
    const reason =
      hasNodeHit && removedEdges.length > 0
        ? locale === 'zh-CN'
          ? '上游节点或连线已移除'
          : 'Upstream node or connection removed'
        : locale === 'zh-CN'
          ? '上游连线已断开'
          : 'Upstream connection removed';

    const nextNodes = markConnectionChanges(
      current, current.nodes.filter(n => !removeNodeSet.has(n.id)), survivingEdges, reason, nowIso,
    );

    const validEdgeIds = new Set(survivingEdges.map((e) => e.id));
    set((state) => {
      const nextSelectedNodes = state.selectedNodeIds.filter((id) => !removeNodeSet.has(id));
      return {
        canvases: {
          ...state.canvases,
          [key]: { ...current, nodes: nextNodes, edges: survivingEdges, updatedAt: nowIso },
        },
        selectedNodeId: nextSelectedNodes[0] ?? null,
        selectedNodeIds: nextSelectedNodes,
        selectedEdgeIds: state.selectedEdgeIds.filter((id) => validEdgeIds.has(id)),
      };
    });
    void get().saveActiveCanvas();
  },

  deleteNode: (nodeId) => {
    get().deleteElements([nodeId], []);
  },

  deleteNodes: (nodeIds) => {
    get().deleteElements(nodeIds, []);
  },

  deleteEdges: (edgeIds) => {
    get().deleteElements([], edgeIds);
  },

  duplicateNode: (nodeId) => {
    const duplicated = get().duplicateSelectedNodes([nodeId]);
    return duplicated[0];
  },

  copySelectedNodes: (explicitIds) => {
    const canvas = get().getActiveCanvas();
    if (!canvas) return 0;
    const ids = explicitIds && explicitIds.length > 0 ? explicitIds : get().selectedNodeIds;
    if (ids.length === 0) return 0;
    const idSet = new Set(ids);
    const nodes = canvas.nodes.filter((n) => idSet.has(n.id));
    if (nodes.length === 0) return 0;
    const edges = canvas.edges.filter((e) => idSet.has(e.source) && idSet.has(e.target));
    set({ clipboard: structuredClone({ nodes, edges }) });
    return nodes.length;
  },

  pasteClipboardNodes: (anchorFlowPos) => {
    const { activeProjectId, activeCanvasId, canvases, clipboard, locale } = get();
    if (!activeProjectId || !activeCanvasId || !clipboard || clipboard.nodes.length === 0) return [];
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    if (!current) return [];

    get().pushHistorySnapshot();
    const minX = Math.min(...clipboard.nodes.map((n) => n.position.x));
    const minY = Math.min(...clipboard.nodes.map((n) => n.position.y));
    const offsetX = anchorFlowPos ? anchorFlowPos.x - minX : 48;
    const offsetY = anchorFlowPos ? anchorFlowPos.y - minY : 48;
    const idMap = new Map<string, string>();
    const suffix = locale === 'zh-CN' ? ' (副本)' : ' (Copy)';

    const pastedNodes: CanvasNode[] = clipboard.nodes.map((src, idx) => {
      const nextId = `node-${src.type}-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
      idMap.set(src.id, nextId);
      const clonedData = structuredClone(src.data);
      return {
        ...structuredClone(src),
        id: nextId,
        position: {
          x: Math.round(src.position.x + offsetX),
          y: Math.round(src.position.y + offsetY),
        },
        data: {
          ...clonedData,
          label: `${clonedData.label}${suffix}`,
          status: 'idle',
          stale: false,
          staleReason: undefined,
          staleSince: undefined,
          errorMessage: undefined,
        },
      };
    });

    const pastedEdges: CanvasEdge[] = clipboard.edges
      .map((e, idx) => {
        const s = idMap.get(e.source);
        const t = idMap.get(e.target);
        if (!s || !t) return null;
        return {
          ...structuredClone(e),
          id: `edge-${s}-${t}-${idx}-${Date.now().toString(36)}`,
          source: s,
          target: t,
        };
      })
      .filter((e): e is CanvasEdge => e !== null);

    const pastedIds = pastedNodes.map((n) => n.id);
    const nextCanvasDoc: CanvasDocument = {
      ...current,
      nodes: [...current.nodes, ...pastedNodes],
      edges: [...current.edges, ...pastedEdges],
      updatedAt: new Date().toISOString(),
    };
    set((state) => ({
      canvases: {
        ...state.canvases,
        [key]: nextCanvasDoc,
      },
      selectedNodeId: pastedIds[0] ?? null,
      selectedNodeIds: pastedIds,
      selectedEdgeIds: [],
    }));
    void get().saveActiveCanvas();
    if (pastedNodes.some((n) => (n.data.inputAssets?.length ?? 0) > 0 || (n.data.outputAssets?.length ?? 0) > 0)) {
      void get().refreshCanvasMediaHealth(activeProjectId, activeCanvasId, nextCanvasDoc);
    }
    return pastedNodes;
  },

  duplicateSelectedNodes: (explicitIds) => {
    const count = get().copySelectedNodes(explicitIds);
    if (count === 0) return [];
    return get().pasteClipboardNodes();
  },

  alignSelectedNodes: (mode, measured) => {
    const { activeProjectId, activeCanvasId, canvases, selectedNodeIds } = get();
    if (!activeProjectId || !activeCanvasId || selectedNodeIds.length < 2) return;
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    if (!current) return;

    const aligned = computeAlignedPositions(current.nodes, selectedNodeIds, measured, mode);
    if (aligned.size === 0) return;

    get().pushHistorySnapshot();
    const nextNodes = current.nodes.map((n) => {
      const pos = aligned.get(n.id);
      return pos ? { ...n, position: { x: Math.round(pos.x), y: Math.round(pos.y) } } : n;
    });
    set((state) => ({
      canvases: {
        ...state.canvases,
        [key]: { ...current, nodes: nextNodes, updatedAt: new Date().toISOString() },
      },
    }));
    void get().saveActiveCanvas();
  },

  branchNode: (nodeId) => {
    const { activeProjectId, activeCanvasId, canvases } = get();
    if (!activeProjectId || !activeCanvasId) return undefined;
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    const target = current?.nodes.find((n) => n.id === nodeId);
    if (!current || !target) return undefined;

    get().pushHistorySnapshot();
    const id = `node-${target.type}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const branchedNode: CanvasNode = {
      id,
      type: target.type,
      position: { x: target.position.x + 30, y: target.position.y + 220 },
      data: {
        ...structuredClone(target.data),
        label: `${target.data.label} (Branch B)`,
        status: 'idle',
        stale: false,
        staleReason: undefined,
        staleSince: undefined,
        errorMessage: undefined,
        outputAssets: undefined,
        outputText: undefined,
        takeHistory: undefined,
        activeTakeIndex: undefined,
      },
    };
    const incoming = current.edges.filter((e) => e.target === nodeId);
    const branchedEdges: CanvasEdge[] = incoming.map((e, idx) => ({
      id: `edge-${e.source}-${id}-${idx}-${Date.now().toString(36)}`,
      source: e.source,
      target: id,
      sourceHandle: e.sourceHandle ?? null,
      targetHandle: e.targetHandle ?? null,
    }));

    set((state) => ({
      canvases: {
        ...state.canvases,
        [key]: {
          ...current,
          nodes: [...current.nodes, branchedNode],
          edges: [...current.edges, ...branchedEdges],
          updatedAt: new Date().toISOString(),
        },
      },
      selectedNodeId: id,
      selectedNodeIds: [id],
    }));
    void get().saveActiveCanvas();
    return branchedNode;
  },

  connectNodes: (source, target, sourceHandle, targetHandle) => {
    const { activeProjectId, activeCanvasId, canvases, locale } = get();
    if (!activeProjectId || !activeCanvasId || source === target) return false;
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    if (!current) return false;

    let srcNode = current.nodes.find((n) => n.id === source);
    let tgtNode = current.nodes.find((n) => n.id === target);
    if (!srcNode || !tgtNode) return false;

    const isZh = locale === 'zh-CN';
    if (wouldCreateCanvasCycle(current.edges, source, target)) {
      get().pushToast(
        isZh
          ? '不能形成循环连线，请保持工作流为单向依赖'
          : 'Cannot create a circular connection (DAG cycle)',
        'warning',
      );
      return false;
    }

    if (srcNode.data.uploadState === 'uploading' || tgtNode.data.uploadState === 'uploading') {
      const involvesEditor = tgtNode.type === 'editor' || srcNode.type === 'editor';
      get().pushToast(
        involvesEditor
          ? isZh
            ? '请等待视频/音频上传完成后再连线至剪辑台'
            : 'Please wait for media upload to finish before connecting to Editor'
          : isZh
            ? '请等待素材上传完成后再连线'
            : 'Please wait for asset upload to finish before connecting',
        'warning',
      );
      return false;
    }

    const activeProject = get().getActiveProject();
    const anchorViolation = getScriptToAnchorViolation(
      srcNode,
      tgtNode,
      current,
      activeProject?.entities,
    );
    if (anchorViolation) {
      const auditCopy = getTranslations(locale).canvasAudit;
      const roleLabel =
        anchorViolation.targetRole === 'scene' ? auditCopy.roleScene : auditCopy.roleCharacter;
      get().pushToast(auditCopy.scriptAnchorBlocked(roleLabel), 'warning');
      return false;
    }

    const normalizedSourceHandle =
      sourceHandle && sourceHandle.trim() && sourceHandle.trim() !== 'out'
        ? sourceHandle.trim()
        : undefined;
    const normalizedTargetHandle =
      targetHandle && targetHandle.trim() && targetHandle.trim() !== 'in'
        ? targetHandle.trim()
        : undefined;

    if (!normalizedTargetHandle && !canNodesConnect(srcNode.type, tgtNode.type)) {
      get().pushToast(
        isZh ? '暂不支持将此类节点直接相连' : 'These nodes cannot be connected directly',
        'warning',
      );
      return false;
    }

    let nodesWorking = current.nodes;
    let edgesWorking = current.edges;
    let nodesById = new Map(nodesWorking.map((n) => [n.id, n]));
    let plan = resolveConnectionPlan(
      edgesWorking,
      srcNode,
      tgtNode,
      normalizedSourceHandle,
      normalizedTargetHandle,
      nodesById,
    );

    if (plan.status === 'invalid' && tgtNode.type === 'video' && !normalizedTargetHandle) {
      const srcChannel = getNodeOutputPorts(srcNode.type)[0]?.channel;
      const hasFrameEdges = edgesWorking.some((e) => {
        if (e.target !== tgtNode!.id) return false;
        const h = e.targetHandle?.trim();
        if (h === 'first_frame' || h === 'last_frame') return true;
        if (!h || h === 'in') {
          const edgeSrc = nodesById.get(e.source);
          return edgeSrc ? getNodeOutputPorts(edgeSrc.type)[0]?.channel === 'image' : false;
        }
        return false;
      });
      const autoMode =
        !hasFrameEdges && srcChannel === 'video'
          ? 'video-to-video'
          : !hasFrameEdges && srcChannel === 'audio'
            ? 'lipsync'
            : null;
      if (autoMode) {
        const targetId = tgtNode.id;
        const activeCanvasIdSnapshot = activeCanvasId;
        const updatedTarget: CanvasNode = {
          ...tgtNode,
          data: {
            ...tgtNode.data,
            mode: autoMode,
          },
        };
        nodesWorking = nodesWorking.map((n) => (n.id === updatedTarget.id ? updatedTarget : n));
        nodesById = new Map(nodesWorking.map((n) => [n.id, n]));
        edgesWorking = reconcileEdgesForNodeMode(updatedTarget, edgesWorking, nodesById).edges;
        tgtNode = updatedTarget;
        plan = resolveConnectionPlan(
          edgesWorking,
          srcNode,
          tgtNode,
          normalizedSourceHandle,
          srcChannel === 'video' ? 'video' : 'audio',
          nodesById,
        );
        void import('../components/canvas/nodeModeSelection').then(({ resolveNodeModeSwitchPatch }) => {
          const state = get();
          if (state.activeCanvasId !== activeCanvasIdSnapshot) return;
          const liveCanvas = state.getActiveCanvas();
          const liveNode = liveCanvas?.nodes.find((n) => n.id === targetId);
          if (!liveNode || liveNode.type !== 'video' || liveNode.data.mode !== autoMode) return;
          const modePatch = resolveNodeModeSwitchPatch({
            nodeType: liveNode.type,
            nodeData: liveNode.data,
            modeId: autoMode,
            models: state.models,
            providers: state.providers,
            accountStatus: state.accountStatus,
            defaultModels: state.userSettings.defaultModels,
          });
          state.updateNode(targetId, { ...modePatch, mode: autoMode }, false);
        });
      }
    }

    if (plan.status === 'invalid' && !normalizedTargetHandle && canNodesConnect(srcNode.type, tgtNode.type)) {
      const alreadyLinked = edgesWorking.some(
        (e) => e.source === srcNode!.id && e.target === tgtNode!.id,
      );
      if (alreadyLinked) return true;
      const srcPort = getNodeOutputPorts(srcNode.type)[0];
      const fallbackChannel = srcPort?.channel ?? 'text';
      plan = {
        status: 'connect',
        resolvedSourceHandle: srcPort?.id ?? null,
        resolvedTargetHandle: defaultTargetHandleForChannel(fallbackChannel),
        replaceEdgeIds: [],
      };
    }

    if (plan.status === 'invalid') {
      get().pushToast(
        isZh ? '暂不支持将此类节点直接相连' : 'These nodes cannot be connected directly',
        'warning',
      );
      return false;
    }
    if (plan.status === 'duplicate') return true;

    get().pushHistorySnapshot();
    trackUiClick('canvas_create', 'connect_nodes', {
      source_type: srcNode.type,
      target_type: tgtNode.type,
      work_id: activeProjectId,
    });
    const newEdge: CanvasEdge = {
      id: `edge-${source}-${target}-${Date.now().toString(36)}`,
      source,
      target,
      sourceHandle: plan.resolvedSourceHandle,
      targetHandle: plan.resolvedTargetHandle,
    };

    const replaceSet = new Set(plan.replaceEdgeIds);
    const baseEdges =
      replaceSet.size > 0
        ? edgesWorking.filter((e) => !replaceSet.has(e.id))
        : edgesWorking;
    const nextEdges = [...baseEdges, newEdge];

    const reason = isZh
      ? `已接入上游「${srcNode.data.label}」`
      : `Connected upstream "${srcNode.data.label}"`;
    const nowIso = new Date().toISOString();
    const nextNodes = markConnectionChanges(current, nodesWorking, nextEdges, reason, nowIso);

    const validEdgeIds = new Set(nextEdges.map((e) => e.id));
    set((state) => ({
      canvases: {
        ...state.canvases,
        [key]: {
          ...current,
          nodes: nextNodes,
          edges: nextEdges,
          updatedAt: nowIso,
        },
      },
      selectedEdgeIds: state.selectedEdgeIds.filter((id) => validEdgeIds.has(id)),
    }));
    void get().saveActiveCanvas();
    return true;
  },

  selectNode: (nodeId) => {
    const state = get();
    const nextIds = nodeId ? [nodeId] : [];
    if (
      state.selectedNodeId === nodeId &&
      state.selectedNodeIds.length === nextIds.length &&
      state.selectedNodeIds[0] === nextIds[0] &&
      state.selectedEdgeIds.length === 0
    ) {
      return;
    }
    set({
      selectedNodeId: nodeId,
      selectedNodeIds: nextIds,
      selectedEdgeIds: [],
    });
  },

  setSelectedNodeIds: (ids) => {
    const state = get();
    const active =
      state.activeProjectId && state.activeCanvasId
        ? state.canvases[canvasKey(state.activeProjectId, state.activeCanvasId)]
        : undefined;
    const validSet = active ? new Set(active.nodes.map((n) => n.id)) : null;
    const filteredIds = validSet ? ids.filter((id) => validSet.has(id)) : ids;
    const nextPrimary = filteredIds[0] ?? null;
    if (
      state.selectedNodeId === nextPrimary &&
      filteredIds.length === state.selectedNodeIds.length &&
      filteredIds.every((id, i) => id === state.selectedNodeIds[i])
    ) {
      return;
    }
    set({
      selectedNodeIds: filteredIds,
      selectedNodeId: nextPrimary,
    });
  },

  setSelectedEdgeIds: (ids) => {
    const state = get();
    const active =
      state.activeProjectId && state.activeCanvasId
        ? state.canvases[canvasKey(state.activeProjectId, state.activeCanvasId)]
        : undefined;
    const validSet = active ? new Set(active.edges.map((e) => e.id)) : null;
    const filteredIds = validSet ? ids.filter((id) => validSet.has(id)) : ids;
    if (
      filteredIds.length === state.selectedEdgeIds.length &&
      filteredIds.every((id, i) => id === state.selectedEdgeIds[i])
    ) {
      return;
    }
    set({ selectedEdgeIds: filteredIds });
  },

  toggleMinimap: () => {
    const next = !get().minimapVisible;
    if (uiPrefsSync) {
      uiPrefsSync.recordWrite('canvasMinimapVisible', STORAGE_CANVAS_MINIMAP, next);
    } else {
      try {
        preferences.set(STORAGE_CANVAS_MINIMAP, next ? '1' : '0');
      } catch {
        // ignore
      }
    }
    set({ minimapVisible: next });
  },

  consumeStagePrompt: (projectId, canvasId, nodeId, prompt) => {
    // Acceptance can arrive after navigation. Only consume the original seed,
    // without treating it as an input edit that marks downstream nodes stale.
    const key = canvasKey(projectId, canvasId);
    const { canvases } = get();
    const canvas = canvases[key];
    const stage = canvas?.nodes.find(n => n.id === nodeId);
    if (signal.aborted || stage?.type !== 'stage3d' || stage.data.prompt !== prompt) return;
    const nodes = canvas.nodes.map(n => n === stage ? { ...n, data: { ...n.data, prompt: '' } } : n);
    const next = { ...canvas, nodes };
    // The subscription only tracks the active canvas for revision conflicts.
    rememberCanvasBase(canvas, next);
    set({ canvases: { ...canvases, [key]: next } });
    void get().saveCanvas(projectId, canvasId, true);
  },

  ...canvasPersistence({ get, set, signal, canvasSaves, clientSaveId, deletingCanvases, acknowledged, hosted: Boolean(host), canvasKey }),

  runNode: async (nodeId, overrides, supersedeOrderId) => {
    const { activeProjectId, activeCanvasId } = get();
    if (!activeProjectId || !activeCanvasId) return;
    const { runNode } = await import('./workflowActions');
    if (get().activeProjectId !== activeProjectId || get().activeCanvasId !== activeCanvasId) return;
    return runNode(workflowContext, nodeId, overrides, supersedeOrderId);
  },

  runWorkflow: async (target) => {
    const { activeProjectId, activeCanvasId } = get();
    if (!activeProjectId || !activeCanvasId) return;
    const { runWorkflow } = await import('./workflowActions');
    if (get().activeProjectId !== activeProjectId || get().activeCanvasId !== activeCanvasId) return;
    return runWorkflow(workflowContext, target);
  },

  retryFailedNodes: async (nodeIds) => {
    const { activeProjectId, activeCanvasId } = get();
    if (!activeProjectId || !activeCanvasId) return;
    const { retryFailedNodes } = await import('./workflowActions');
    if (get().activeProjectId !== activeProjectId || get().activeCanvasId !== activeCanvasId) return;
    return retryFailedNodes(workflowContext, nodeIds);
  },

  refreshProjectJobs: async (projectId) => {
    if (!projectId || signal.aborted) return;
    const seq = (jobRefreshSeqByProject.get(projectId) ?? 0) + 1;
    jobRefreshSeqByProject.set(projectId, seq);
    try {
      const jobs = await api.listJobs(projectId);
      if (signal.aborted || get().activeProjectId !== projectId || jobRefreshSeqByProject.get(projectId) !== seq) {
        return;
      }
      mergeJobsSnapshot(projectId, jobs);
    } catch {
      // fail-open: SSE continues streaming live job progress updates
    }
  },

  runStaleNodes: () => runExpandedWorkflow(),
  runFromNode: nodeId => runExpandedWorkflow(nodeId),

  stitchCanvas: async (opts, onSubmitted) => {
    const { activeProjectId, activeCanvasId } = get();
    if (!activeProjectId || !activeCanvasId) return undefined;
    if (!await flushBeforeMutation(activeProjectId, activeCanvasId)) return undefined;
    const { silentToast, ...stitchOpts } = opts ?? {};
    try {
      const res = await api.stitchCanvas(activeProjectId, activeCanvasId, opts ? stitchOpts : undefined, onSubmitted, get().locale);
      if (res.canvas) {
        applyRemoteCanvas(activeProjectId, activeCanvasId, res.canvas);
      }
      void get().refreshProjectAssets(activeProjectId);
      if (!silentToast) {
        get().pushToast(get().locale === 'zh-CN' ? '视频已合成' : 'Video export complete', 'success');
      }
      return res.asset;
    } catch (err) {
      if (err instanceof JobCancelledError) return undefined;
      const detail =
        err instanceof ApiError && typeof err.body === 'object' && err.body !== null
          ? (err.body as { code?: string; reason?: string })
          : undefined;
      if (detail?.code === 'node_validation_error' && detail.reason?.startsWith('media_input_')) {
        void get().refreshCanvasMediaHealth(activeProjectId, activeCanvasId);
      }
      const message = err instanceof Error ? err.message : '';
      const fallback = get().locale === 'zh-CN' ? '视频合成失败，请检查视频和音频素材后重试' : 'Could not combine clips. Check your video and audio files and try again.';
      get().pushToast(message && !/ffmpeg|ffprobe/i.test(message) ? message : fallback, 'error');
      return undefined;
    }
  },

  recoverVideoOrder: async (orderId, fallbackCanvasId) => {
    const { recoverVideoOrder } = await import('./workflowActions');
    return recoverVideoOrder(workflowContext, orderId, fallbackCanvasId);
  },

  cancelJob: async (jobId) => {
    const { cancelJob } = await import('./workflowActions');
    return cancelJob(workflowContext, jobId);
  },

  selectNodeTake: async (nodeId, index) => {
    const { activeProjectId, activeCanvasId } = get();
    if (!activeProjectId || !activeCanvasId) return;
    const key = canvasKey(activeProjectId, activeCanvasId);
    const nodeSeqKey = `${key}:${nodeId}`;
    const seq = (takeSelectionSeqByNode.get(nodeSeqKey) ?? 0) + 1;
    takeSelectionSeqByNode.set(nodeSeqKey, seq);
    // Chain later takes and sends to this write before yielding to the next click.
    const pending = prepareCanvas(activeProjectId, activeCanvasId, 'take').then(async (revision) => {
      if (!revision) return;
      // If a newer click on this same node already queued while waiting, skip the stale request.
      if (takeSelectionSeqByNode.get(nodeSeqKey) !== seq) {
        return revision;
      }
      const { canvas } = await api.selectNodeTake(
        activeProjectId,
        activeCanvasId,
        nodeId,
        index,
        revision,
        seq,
      );
      if (!canvas || hasUnsavedChanges(key)) {
        if (takeSelectionSeqByNode.get(nodeSeqKey) === seq) {
          get().pushToast(get().locale === 'zh-CN' ? '请核对最新素材版本。' : 'Check the latest take.', 'warning');
        }
        return canvas?.revision;
      }
      if (takeSelectionSeqByNode.get(nodeSeqKey) === seq) {
        applyRemoteCanvas(activeProjectId, activeCanvasId, canvas);
        return get().canvases[key]?.revision === canvas.revision ? canvas.revision : undefined;
      }
      return canvas.revision;
    }).catch((err) => {
      if (err instanceof ApiError && err.status === 409) refreshRemoteCanvas(activeProjectId, activeCanvasId);
      if (takeSelectionSeqByNode.get(nodeSeqKey) === seq) {
        get().pushToast(err instanceof Error ? err.message : 'Failed to switch take', 'error');
      }
      return undefined;
    });
    pendingTakes.set(key, pending);
    try {
      await pending;
    } finally {
      if (pendingTakes.get(key) === pending) pendingTakes.delete(key);
    }
  },

  extractEntities: async (opts) => {
    const { activeProjectId, activeCanvasId } = get();
    if (!activeProjectId) return [];
    if (activeCanvasId && !await flushBeforeMutation(activeProjectId, activeCanvasId)) return [];
    try {
      const res = await api.extractEntities(activeProjectId, {
        text: opts.text,
        canvasId: activeCanvasId ?? undefined,
        ...(opts.nodeId ? { nodeId: opts.nodeId } : {}),
        createCharacterNodes: opts.createCharacterNodes,
      });
      if (res.project) {
        set((state) => ({
          projects: state.projects.map((p) => (p.id === activeProjectId ? res.project! : p)),
        }));
      } else {
        set((state) => ({
          projects: state.projects.map((p) =>
            p.id === activeProjectId ? { ...p, entities: res.entities } : p,
          ),
        }));
      }
      if (res.canvas && activeCanvasId) {
        applyRemoteCanvas(activeProjectId, activeCanvasId, res.canvas);
      }
      get().pushToast(
        get().locale === 'zh-CN'
          ? `已提取 ${res.entities.length} 个角色与场景设定`
          : `Extracted ${res.entities.length} story entities`,
        'success',
      );
      return res.entities;
    } catch (err) {
      if (err instanceof JobCancelledError) return [];
      get().pushToast(err instanceof Error ? err.message : 'Entity extraction failed', 'error', linkBilling(err));
      return [];
    }
  },

  updateCanvasConsistencyLock: async (patch) => {
    const { activeProjectId, activeCanvasId, canvases } = get();
    if (!activeProjectId || !activeCanvasId) return;
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    if (!current) return;
    const nextLock: ConsistencyLock = {
      locked: current.consistencyLock?.locked ?? false,
      characterIds: current.consistencyLock?.characterIds ?? [],
      styleId: current.consistencyLock?.styleId,
      paletteId: current.consistencyLock?.paletteId,
      stylePrompt: current.consistencyLock?.stylePrompt,
      ...patch,
    };
    const nextCanvasDoc: CanvasDocument = {
      ...current,
      consistencyLock: nextLock,
      updatedAt: new Date().toISOString(),
    };
    set({
      canvases: {
        ...canvases,
        [key]: nextCanvasDoc,
      },
    });
    void get().refreshCanvasMediaHealth(activeProjectId, activeCanvasId, nextCanvasDoc);
    await get().saveActiveCanvas();
  },

  refreshTemplates: async () => {
    const seq = ++templatesRequest;
    try {
      const { templates, syncError } = await api.listTemplatesWithStatus({
        locale: get().locale,
        refresh: true,
      });
      if (signal.aborted) {
        return { ok: false, count: get().templates.length, aborted: true };
      }
      if (seq !== templatesRequest) {
        return { ok: false, count: get().templates.length, stale: true };
      }
      set({ templates });
      if (syncError) {
        return { ok: false, count: templates.length, syncError };
      }
      return { ok: true, count: templates.length };
    } catch (err) {
      if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        return { ok: false, count: get().templates.length, aborted: true };
      }
      if (seq !== templatesRequest) {
        return { ok: false, count: get().templates.length, stale: true };
      }
      return {
        ok: false,
        count: get().templates.length,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  saveTemplate: async (input) => {
    const canvas = get().getActiveCanvas();
    const project = get().getActiveProject();
    if (!canvas) return undefined;
    try {
      const created = await api.saveTemplate({
        ...(input.id ? { id: input.id } : {}),
        name: input.name,
        description: input.description,
        category: input.category ?? 'custom',
        aspectRatio: project?.aspectRatio ?? get().defaultAspectRatio,
        tags: input.tags,
        sourceProjectId: canvas.projectId,
        nodes: input.nodes ?? canvas.nodes,
        edges: input.edges ?? canvas.edges,
      });
      set((state) => ({
        templates: [created, ...state.templates.filter((t) => t.id !== created.id)],
      }));
      get().pushToast(get().locale === 'zh-CN' ? '已保存为画布模板' : 'Saved as workflow template', 'success');
      return created;
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Failed to save template', 'error');
      return undefined;
    }
  },

  saveSelectedSubgraph: async (input) => {
    const canvas = get().getActiveCanvas();
    const project = get().getActiveProject();
    if (!canvas) return undefined;
    const ids = input.nodeIds?.length ? input.nodeIds : get().selectedNodeIds;
    const extracted = extractSelectedSubgraph(canvas.nodes, canvas.edges, ids);
    if (extracted.nodes.length === 0) return undefined;
    const tags = [
      '自定义',
      SUBGRAPH_SNIPPET_TAG,
      ...(input.exposeAsSkill ? [AGENT_SKILL_TAG] : []),
    ];
    try {
      const created = await api.saveTemplate({
        ...(input.id ? { id: input.id } : {}),
        name: input.name.trim(),
        description: input.description?.trim(),
        category: 'custom',
        aspectRatio: project?.aspectRatio ?? get().defaultAspectRatio,
        tags,
        sourceProjectId: canvas.projectId,
        nodes: extracted.nodes,
        edges: extracted.edges,
      });
      set((state) => ({
        templates: [created, ...state.templates.filter((t) => t.id !== created.id)],
      }));
      get().pushToast(
        get().locale === 'zh-CN'
          ? `已沉淀工作流片段「${created.name}」（${extracted.nodes.length} 节点 · ${extracted.edges.length} 连线），可在「添加节点」中一键插入`
          : `Saved workflow snippet "${created.name}" (${extracted.nodes.length} nodes · ${extracted.edges.length} edges)`,
        'success',
      );
      return created;
    } catch (err) {
      get().pushToast(
        err instanceof Error ? err.message : get().locale === 'zh-CN' ? '保存工作流片段失败' : 'Failed to save workflow snippet',
        'error',
      );
      return undefined;
    }
  },

  insertTemplateSubgraph: async (templateId, anchorPos) => {
    const { activeProjectId, activeCanvasId, canvases, locale } = get();
    if (!activeProjectId || !activeCanvasId) return [];
    const key = canvasKey(activeProjectId, activeCanvasId);
    const current = canvases[key];
    if (!current) return [];
    try {
      const prepared = await api.prepareInsertTemplate(templateId, activeProjectId);
      if (prepared.nodes.length === 0) {
        get().pushToast(locale === 'zh-CN' ? '该片段不含可插入节点' : 'Snippet contains no nodes', 'info');
        return [];
      }
      const placed = layoutSubgraphForInsertion(prepared.nodes, prepared.edges, current.nodes, anchorPos);
      const latest = get().canvases[key] ?? current;
      get().pushHistorySnapshot();
      const insertedIds = placed.nodes.map((n) => n.id);
      const nextCanvasDoc: CanvasDocument = {
        ...latest,
        nodes: [...latest.nodes, ...placed.nodes],
        edges: [...latest.edges, ...placed.edges],
        updatedAt: new Date().toISOString(),
      };
      set((state) => ({
        canvases: {
          ...state.canvases,
          [key]: nextCanvasDoc,
        },
        selectedNodeId: insertedIds[0] ?? null,
        selectedNodeIds: insertedIds,
        selectedEdgeIds: [],
      }));
      void get().saveActiveCanvas();
      if (placed.nodes.some((n) => (n.data.inputAssets?.length ?? 0) > 0 || (n.data.outputAssets?.length ?? 0) > 0)) {
        void get().refreshCanvasMediaHealth(activeProjectId, activeCanvasId, nextCanvasDoc);
      }
      get().pushToast(
        locale === 'zh-CN'
          ? `已插入片段「${prepared.template.name}」（${placed.nodes.length} 节点 · ${placed.edges.length} 连线）`
          : `Inserted snippet "${prepared.template.name}" (${placed.nodes.length} nodes · ${placed.edges.length} edges)`,
        'success',
      );
      return placed.nodes;
    } catch (err) {
      get().pushToast(
        err instanceof Error ? err.message : locale === 'zh-CN' ? '插入工作流片段失败' : 'Failed to insert workflow snippet',
        'error',
      );
      return [];
    }
  },

  deleteTemplate: async (templateId) => {
    try {
      await api.deleteTemplate(templateId);
      set((state) => ({
        templates: state.templates.filter((t) => t.id !== templateId),
      }));
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Failed to delete template', 'error');
    }
  },

  createProjectFromTemplate: async (templateId, name) => {
    workspaceNavSeq += 1;
    const { project, canvas } = await api.createProjectFromTemplate({ templateId, name });
    const stampedProject = { ...project, sourceTemplateId: project.sourceTemplateId ?? templateId };
    const targetCanvasId = canvas?.id ?? stampedProject.activeCanvasId ?? stampedProject.canvases?.[0]?.id ?? 'canvas-1';
    set((state) => ({
      projects: [stampedProject, ...state.projects.filter((p) => p.id !== stampedProject.id)],
      openProjectIds: state.openProjectIds.includes(project.id)
        ? state.openProjectIds
        : [...state.openProjectIds, project.id],
      activeProjectId: project.id,
      activeCanvasId: targetCanvasId,
      viewMode: 'canvas',
      canvases: canvas
        ? { ...state.canvases, [canvasKey(project.id, canvas.id)]: canvas }
        : state.canvases,
      route: 'workspace',
      selectedNodeId: null,
      selectedNodeIds: [],
      syncState: 'synced',
      canUndo: false,
      canRedo: false,
    }));
    if (!canvas) {
      await get().openCanvas(project.id, targetCanvasId);
    }
    void get().refreshProjectAssets(project.id);
    void get().loadSessions(project.id, targetCanvasId);
    return project;
  },

  createCanvasFromTemplate: async (templateId, name) => {
    if (hasUnsavedChanges() && !await confirmCanvasLeave()) return undefined;
    const projectId = get().activeProjectId;
    if (!projectId) return undefined;
    workspaceNavSeq += 1;
    try {
      const canvas = await api.createCanvasFromTemplate(projectId, { templateId, name });
      const { project } = await api.getProject(projectId);
      set((state) => ({
        projects: state.projects.map((p) => (p.id === projectId ? project : p)),
        activeCanvasId: canvas.id,
        viewMode: 'canvas',
        canvases: { ...state.canvases, [canvasKey(projectId, canvas.id)]: canvas },
        activeSessionId: { ...state.activeSessionId, [canvasKey(projectId, canvas.id)]: '' },
        selectedNodeId: null,
        selectedNodeIds: [],
        canUndo: false,
        canRedo: false,
      }));
      void get().loadSessions(projectId, canvas.id);
      return canvas;
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Failed to instantiate template', 'error');
      return undefined;
    }
  },

  refreshUsageAnalytics: async () => {
    try {
      const usageAnalytics = await api.getUsageAnalytics();
      if (!signal.aborted) set({ usageAnalytics });
    } catch {
      // ignore if backend not updated yet
    }
  },

  refreshProjectAssets: async (projectId) => {
    try {
      const assets = await api.listAssets(projectId);
      set((state) => ({
        projectAssets: { ...state.projectAssets, [projectId]: assets },
      }));
    } catch {
      // ignore if empty
    }
  },

  refreshCanvasMediaHealth: async (projectId, canvasId, canvasOverride) => {
    if (isCloud() || signal.aborted) return {};
    const key = canvasKey(projectId, canvasId);
    const targetCanvas = canvasOverride ?? get().canvases[key];
    const { seq, health } = await probeCanvasMediaHealth(
      projectId,
      canvasId,
      targetCanvas,
      6000,
      Boolean(canvasOverride),
    );
    if (health === undefined) return get().canvasMediaHealth[key] ?? {};
    if (!signal.aborted && mediaHealthSeq.get(key) === seq) {
      set((state) => ({ canvasMediaHealth: { ...state.canvasMediaHealth, [key]: health } }));
    }
    return health;
  },

  refreshAllAssets: async () => {
    if (isCloudGuest()) {
      set({ allAssets: [], allAssetsLoading: false, allAssetsLoaded: true });
      return;
    }
    const seq = ++allAssetsSeq;
    set({ allAssetsLoading: true });
    try {
      const assets = await api.listAssets();
      if (!signal.aborted && seq === allAssetsSeq) {
        set({ allAssets: assets, allAssetsLoading: false, allAssetsLoaded: true });
      }
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        if (!signal.aborted && seq === allAssetsSeq) {
          set({ allAssetsLoading: false });
        }
        return;
      }
      if (isCloud()) {
        if (!signal.aborted && seq === allAssetsSeq) {
          set({ allAssetsLoading: false });
        }
        return;
      }
      // fallback: aggregate across known local projects
      const { projects } = get();
      const collected: AssetItem[] = [];
      for (const proj of projects.slice(0, 12)) {
        try {
          const list = await api.listAssets(proj.id);
          collected.push(...list);
        } catch {
          // ignore
        }
      }
      if (!signal.aborted && seq === allAssetsSeq) {
        set({ allAssets: collected, allAssetsLoading: false, allAssetsLoaded: true });
      }
    }
  },

  uploadAsset: async (projectId, file, opts) => {
    const asset = await api.uploadAsset(projectId, file, opts);
    await get().refreshProjectAssets(projectId);
    return asset;
  },

  refreshUserPresets: async () => {
    if (isCloudGuest()) return;
    if (!isCloud()) {
      set({ userPresets: readStoredPresets(preferences) });
      return;
    }
    try {
      const presets = await api.listMaterialPresets();
      set({ userPresets: presets });
    } catch {
      // Keep current list on transient offline/network error
    }
  },

  addUserPreset: (preset) => {
    const tempId = `user-preset-${Date.now().toString(36)}`;
    const item: MaterialPreset = {
      ...preset,
      id: tempId,
      source: 'user',
    };
    const next = [item, ...get().userPresets];
    if (!isCloud()) {
      try {
        preferences.set(STORAGE_PRESETS, JSON.stringify(next));
      } catch {
        // ignore
      }
      set({ userPresets: next });
      return;
    }
    set({ userPresets: next });
    void api
      .createMaterialPreset(preset)
      .then((saved) => {
        set((state) => ({
          userPresets: state.userPresets.map((p) => (p.id === tempId ? saved : p)),
        }));
      })
      .catch((err) => {
        set((state) => ({
          userPresets: state.userPresets.filter((p) => p.id !== tempId),
        }));
        get().pushToast(
          err instanceof Error ? err.message : get().locale === 'zh-CN' ? '保存预设失败' : 'Failed to save preset',
          'error',
        );
      });
  },

  deleteUserPreset: (id) => {
    const prev = get().userPresets;
    const next = prev.filter((p) => p.id !== id);
    if (!isCloud()) {
      try {
        preferences.set(STORAGE_PRESETS, JSON.stringify(next));
      } catch {
        // ignore
      }
      set({ userPresets: next });
      return;
    }
    set({ userPresets: next });
    void api.deleteMaterialPreset(id).catch((err) => {
      set({ userPresets: prev });
      get().pushToast(
        err instanceof Error ? err.message : get().locale === 'zh-CN' ? '删除预设失败' : 'Failed to delete preset',
        'error',
      );
    });
  },

  refreshProviders: async () => {
    try {
      const providers = await api.listProviders();
      set({ providers });
    } catch {
      // ignore
    }
  },

  saveProvider: async (provider) => {
    const saved = await api.upsertProvider(provider);
    trackUiClick('settings_providers', 'save_provider', {
      provider_kind: saved.kind,
      enabled: saved.enabled,
    });
    set((state) => ({
      providers: state.providers.some((p) => p.id === saved.id)
        ? state.providers.map((p) => (p.id === saved.id ? saved : p))
        : [...state.providers, saved],
      ...(capabilities.models ? { modelsStatus: 'loading' as const } : {}),
    }));
    void get().refreshModels().catch(() => false);
  },

  deleteProvider: async (providerId) => {
    trackUiClick('settings_providers', 'delete_provider', { provider_id: providerId });
    await api.deleteProvider(providerId);
    set((state) => ({
      providers: state.providers.filter((p) => p.id !== providerId),
      models: state.models.filter((m) => m.providerId !== providerId),
      ...(capabilities.models ? { modelsStatus: 'loading' as const } : {}),
    }));
    void get().refreshModels().catch(() => false);
  },

  testProvider: async (providerId, input) => {
    trackUiClick('settings_providers', 'test_provider', { provider_id: providerId });
    return api.testProvider(providerId, input);
  },

  refreshModels: async (opts) => {
    if (isCloudGuest()) return false;
    if (isCloud() && !host) {
      const normalizeCloudModel = (m: ModelDescriptor, providerId: string): ModelDescriptor => {
        const isSeedance25 = m.modality === 'video' && /seedance-2\.5/i.test(m.id);
        const supportedModes = isSeedance25 && m.supportedModes && !m.supportedModes.includes('text-to-video')
          ? ['text-to-video' as const, ...m.supportedModes]
          : m.supportedModes;
        return {
          ...m,
          supportedModes,
          providerKind: 'opendesign-account' as const,
          providerId,
        };
      };
      const request = ++modelRequest;
      try {
        const { models: liveModels, warnings } = await api.listModelsWithWarnings({
          modality: opts?.modality,
          providerId: opts?.providerId,
          q: opts?.q,
          refresh: opts?.refresh,
        });
        if (request !== modelRequest) return false;
        if (liveModels.length > 0) {
          const normalized = liveModels.map(m => normalizeCloudModel(m, m.providerId || 'opendesign-account'));
          set({
            models: normalized,
            modelsLoaded: true,
            modelsStatus: 'ready',
            modelDefaults: modelDefaults(normalized, {}),
            modelWarnings: warnings ?? [],
          });
          return true;
        }
      } catch {
        if (request !== modelRequest) return false;
      }
      const models = initialModels
        .filter(m => m.providerKind !== 'local-video' && m.providerKind !== 'local-agent')
        .map(m => normalizeCloudModel(m, 'opendesign'));
      set({ models, modelsLoaded: true, modelsStatus: 'ready', modelDefaults: modelDefaults(models, {}) });
      return true;
    }
    const request = ++modelRequest;
    if (!capabilities.models) return false;
    if (!get().modelsLoaded || get().modelsStatus === 'error') {
      set({ modelsStatus: 'loading' });
    }
    let result: Awaited<ReturnType<NonNullable<Capabilities['models']>['listModels']>>;
    try {
      result = await capabilities.models.listModels({ kind: opts?.modality, refresh: opts?.refresh }, opts?.manual);
    } catch {
      if (request === modelRequest) set({ modelsStatus: 'error' });
      return false;
    }
    if (request !== modelRequest) return false;
    if (!result.ok) {
      set({ modelsStatus: 'error' });
      return false;
    }
    const catalog = result.data;
    if (catalog.status === 'unavailable' || catalog.status === 'auth-required') {
      set({ modelsStatus: 'error' });
      return false;
    }
    const query = opts?.q?.trim().toLowerCase();
    const models = catalogModels(catalog).filter((m) =>
      (!isCloud() || m.providerKind === 'opendesign-account') &&
      (!opts?.providerId || m.providerId === opts.providerId) &&
      (!query || [m.id, m.name, m.displayName, ...m.categories, ...(m.aliases ?? []), m.description]
        .some((label) => label?.toLowerCase().includes(query))));
    set({
      models,
      modelsLoaded: true,
      modelsStatus: 'ready',
      modelDefaults: catalog.defaults,
      modelWarnings: catalog.warnings ?? [],
    });
    // Account refresh obtains the identity before fetching the catalogs. Recheck
    // once if this catalog supplied new evidence that the session was rejected.
    if (get().standalone && !get().loginPolling && catalog.warnings?.some(w => w.recheckAccount)) {
      await get().refreshAccount(true, { skipModels: true });
    }
    return true;
  },

  refreshAccount: async (refresh, opts) => {
    if (isCloud() && !host) return get().accountStatus;
    if (pendingAccountChange) await pendingAccountChange.catch(() => null);
    if (signal.aborted) return null;
    const version = ++accountRequest;
    const summary = billingVersion;
    const result = await accountSnapshot(capabilities, refresh);
    if (version !== accountRequest) return get().accountStatus;
    if (!result.ok) return null;
    const { accountStatus, billing } = result.data;
    const changed = accountAccessChanged(get().accountStatus, accountStatus);
    set(state => ({
      ...accountUpdate(state, accountStatus),
      billing: summary === billingVersion ? billing : state.billing,
    }));
    syncTrackingIdentity(accountStatus);
    // A focus refresh may have superseded the bootstrap snapshot.
    if (accountStatus.loginPending) startLoginPoll(accountStatus);
    if (changed || !opts?.skipModels) await get().refreshModels({ refresh });
    return version === accountRequest ? accountStatus : get().accountStatus;
  },

  selectOpenDesignWorkspace: async (workspaceId) => {
    cancelCheckout();
    cancelCloudBalanceRefresh();
    const reqId = ++accountRequest;
    if (!capabilities.auth?.selectWorkspace) return null;
    const result = await changingAccount(capabilities.auth.selectWorkspace(workspaceId));
    if (result.ok) notifyAccountChange();
    if (reqId !== accountRequest) return get().accountStatus;
    if (!result.ok) {
      reportCapabilityError(result.error);
      return null;
    }
    const snapshot = await snapshotFor(capabilities, result.data);
    if (reqId !== accountRequest) return get().accountStatus;
    set(state => ({ ...accountUpdate(state, snapshot.accountStatus), billing: snapshot.billing }));
    syncTrackingIdentity(snapshot.accountStatus);
    await get().refreshModels({ refresh: true });
    return snapshot.accountStatus;
  },

  markCheckoutOutbound: (plan) => {
    cancelCheckout();
    pendingCheckout = true;
    checkout = plan?.(get);
  },
  clearSessionExpired: () => set({ sessionExpired: false }),
  syncAccountOnReturn: async (fromOtherTab) => {
    if (isCloud()) return;
    // The shell owns account changes. Only a checkout return needs a host refresh.
    if (!get().standalone && (fromOtherTab || !pendingCheckout)) return;
    if (fromOtherTab) {
      ++accountRequest;
      stopLoginPoll?.();
    }
    if (pendingAccountChange) await pendingAccountChange.catch(() => null);
    if (signal.aborted) return;
    if (stopLoginPoll?.isActive() && !get().accountStatus?.signedIn) return;
    const returning = pendingCheckout;
    pendingCheckout = false;
    if (returning && checkout) await checkout.sync();
    else await get().refreshAccount(true, { skipModels: !returning });
  },

  retryLogin: () => get().loginOpenDesign({ hookId: lastLoginHook }),
  dismissLoginNotice: () => set({ loginNotice: undefined }),
  cancelLogin: async (restart = false) => {
    const id = get().accountStatus?.loginId;
    if (mountedBuild || !get().standalone || !id || get().loginNotice !== 'pending') return;
    const attempt = ++loginAttempt;
    ++accountRequest;
    stopLoginPoll?.();
    fallbackLoginId = undefined;
    set({ loginNotice: 'starting' });
    try {
      await api.cancelAccountLogin(id);
    } catch {
      if (attempt === loginAttempt) {
        set({ loginNotice: 'network_error' });
        void get().refreshAccount(true, { skipModels: true });
      }
      return;
    }
    if (attempt !== loginAttempt) return;
    const current = get().accountStatus;
    if (current?.loginId === id) {
      set({ accountStatus: { ...current, loginPending: false, loginId: undefined, authUrl: undefined },
        loginNotice: 'cancelled', loginIncomplete: true });
    }
    if (restart) await get().loginOpenDesign({ hookId: lastLoginHook });
  },

  loginOpenDesign: async (opts) => {
    if (!capabilities.auth?.login) return false;
    const localLogin = !mountedBuild && get().standalone;
    const hookId: OpenTvHookId = opts?.hookId ?? 'settings_account_signin';
    const entryId = parseTrackingUuid(opts?.entryId) ?? createTrackingEntryId();
    const entryOccurredAt = new Date().toISOString();
    trackUiClick('account', 'signin_click', {
      hook_id: hookId,
      entry_id: entryId,
      entry_occurred_at: entryOccurredAt,
    });
    cancelCloudBalanceRefresh();
    stopLoginPoll?.();
    cancelCheckout();
    const attempt = ++loginAttempt;
    const version = ++accountRequest;
    if (localLogin) {
      lastLoginHook = hookId;
      set({ loginNotice: 'starting', loginIncomplete: false });
    }
    const result = await changingAccount(capabilities.auth.login(
      localLogin ? { hookId, entryId, entryOccurredAt } : undefined,
    ));
    if (result.ok && result.data.account?.state === 'signed-in') notifyAccountChange();
    if (attempt !== loginAttempt) return false;
    if (!result.ok) {
      if (localLogin) set({ loginNotice: opts?.inlineError ? undefined : 'network_error' });
      else if (!opts?.inlineError) reportCapabilityError(result.error);
      return false;
    }
    const { account, started } = result.data;
    const loginId = account?.local?.loginId;
    if (localLogin && loginId !== get().accountStatus?.loginId) fallbackLoginId = loginId;
    if (localLogin && version !== accountRequest) {
      if (get().loginNotice === 'starting') set({ loginNotice: undefined });
      await get().refreshAccount(true, { skipModels: true });
      return started;
    }
    if (!started || !account || version !== accountRequest) return started;
    const snapshot = await snapshotFor(capabilities, account);
    if (attempt !== loginAttempt || version !== accountRequest) return started;
    const { accountStatus } = snapshot;
    set(state => ({ ...accountUpdate(state, accountStatus), billing: snapshot.billing, sessionExpired: false }));
    syncTrackingIdentity(accountStatus);
    if (accountStatus.signedIn) {
      await get().refreshModels({ refresh: true });
    } else {
      if (!get().modelsLoaded) {
        void get().refreshModels();
      }
      if (localLogin && (accountStatus.loginError || accountStatus.error || !accountStatus.connectorInstalled)) {
        set({ loginNotice: accountStatus.loginError ?? (accountStatus.connectorInstalled ? 'runtime' : 'vela_binary_missing'), loginIncomplete: true });
        return false;
      }
      startLoginPoll(accountStatus, attempt);
    }
    return started;
  },

  logoutOpenDesign: async () => {
    if (!capabilities.auth?.logout) return;
    cancelCloudBalanceRefresh();
    stopLoginPoll?.();
    ++loginAttempt;
    const version = ++accountRequest;
    cancelCheckout();
    fallbackLoginId = undefined;
    set({ sessionExpired: false, loginNotice: undefined, loginIncomplete: false });
    trackUiClick('account', 'signout_click');
    const result = await changingAccount(capabilities.auth.logout());
    if (result.ok) notifyAccountChange();
    if (version !== accountRequest) return;
    if (!result.ok) return reportCapabilityError(result.error);
    if (!result.data.account) return;
    const snapshot = await snapshotFor(capabilities, result.data.account);
    if (version !== accountRequest) return;
    set(state => ({ ...accountUpdate(state, snapshot.accountStatus), billing: snapshot.billing }));
    syncTrackingIdentity(snapshot.accountStatus);
    await get().refreshModels();
  },

  refreshAgents: async (refresh) => {
    try {
      const { refreshAgents } = await import('./agentInspect');
      return await refreshAgents(store, selectableAgents, refresh);
    } catch { return false; }
  },

  addCustomAgent: async (agent) => {
    await api.saveCustomAgent(agent);
    await get().refreshAgents();
  },

  deleteCustomAgent: async (agentId) => {
    const { deleteCustomAgent } = await import('./agentInspect');
    await deleteCustomAgent(store, agentId);
  },

  refreshMcpConfig: async (reason) => {
    if (!mountedBuild && reason === 'recovered') {
      mcpSession++;
      set({ mcpConfig: null });
    }
    const session = mcpSession;
    const mcpConfig = await api.getMcpConfig().catch(() => null);
    if (!mcpConfig || session !== mcpSession) return;
    set({ mcpConfig });
    if (!mountedBuild && reason === 'boot' && mcpConfig.newHosts?.length)
      get().pushToast(get().locale === 'zh-CN'
        ? `已自动连接 ${mcpConfig.newHosts.join('、')}。可在「设置 → 通用」撤销本机集成。`
        : `Automatically connected ${mcpConfig.newHosts.join(', ')}. Undo in Settings → General.`);
  },

  refreshSettings: async () => {
    try {
      const version = permissionVersion;
      const userSettings = settingsSnapshot(await api.getSettings(), version);
      set({
        userSettings,
        modelDefaults: get().standalone ? modelDefaults(get().models, userSettings.defaultModels) : get().modelDefaults,
        defaultAspectRatio: userSettings.defaultAspectRatio ?? get().defaultAspectRatio,
        defaultResolution: userSettings.defaultResolution ?? get().defaultResolution,
      });
      if (!host) syncTrackingConsent(Boolean(userSettings.telemetryEnabled));
    } catch {
      // ignore
    }
  },

  updateUserSettings: async (patch) => {
    const previous = get().userSettings.permissionMode;
    const toggling = patch.permissionMode !== undefined;
    if (toggling) {
      if (get().savingPermission) return false;
      // A first send can start from the stage before the PATCH returns.
      set({ savingPermission: true, userSettings: { ...get().userSettings, permissionMode: patch.permissionMode } });
    }
    const version = permissionVersion;
    try {
      const saved = await api.updateSettings(patch);
      const userSettings = toggling ? saved : settingsSnapshot(saved, version);
      set({
        userSettings,
        modelDefaults: get().standalone ? modelDefaults(get().models, userSettings.defaultModels) : get().modelDefaults,
        defaultAspectRatio: userSettings.defaultAspectRatio ?? get().defaultAspectRatio,
        defaultResolution: userSettings.defaultResolution ?? get().defaultResolution,
      });
      if (!host && (patch.telemetryEnabled !== undefined || userSettings.telemetryEnabled === false)) {
        syncTrackingConsent(Boolean(userSettings.telemetryEnabled));
      }
      return true;
    } catch (err) {
      if (toggling) set({ userSettings: { ...get().userSettings, permissionMode: previous } });
      get().pushToast(err instanceof Error ? err.message : 'Failed to save settings', 'error');
      return false;
    } finally {
      if (toggling) {
        permissionVersion++;
        set({ savingPermission: false });
      }
    }
  },

  setDefaultModel: async (model) => {
    if (!isModelAvailable(model)) {
      const isZh = get().locale === 'zh-CN';
      get().pushToast(
        model.disabledReason
          || (isZh ? '该模型当前不可用，无法设为默认。' : 'This model is unavailable and cannot be set as default.'),
        'warning',
      );
      return false;
    }
    const defaultModels = { [model.modality]: model.id };
    try {
      const version = permissionVersion;
      const userSettings = settingsSnapshot(await api.updateSettings({ defaultModels }), version);
      if (get().standalone) rememberProvider(model);
      set({ userSettings, modelDefaults: { ...get().modelDefaults, [model.modality]: modelKey(model) } });
      return true;
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : 'Failed to save settings', 'error');
      return false;
    }
  },

  setDefaultAgent: async (agentId, modelId, reasoning) => {
    const saved = writeLastAgentSelection({
      agentId: agentId || 'opentv-native',
      modelId,
      reasoning,
    });
    if (saved) set({ lastAgentSelection: saved });
    await get().updateUserSettings({
      defaultAgent: {
        agentId: agentId || 'opentv-native',
        ...(modelId ? { modelId } : {}),
        ...(reasoning ? { reasoning } : {}),
      },
    });
  },

  rememberAgentSelection: async (next) => {
    const trimmed = next.agentId?.trim();
    const canonical =
      !trimmed || trimmed === 'native' ? 'opentv-native' : normalizeAgentId(trimmed);
    const saved = writeLastAgentSelection({
      agentId: canonical,
      modelId: next.modelId,
      reasoning: next.reasoning,
    });
    if (!saved) return;
    set({ lastAgentSelection: saved });
    if (defaultAgentId(saved.agentId) === saved.agentId) {
      await get().updateUserSettings({
        defaultAgent: {
          agentId: saved.agentId,
          ...(saved.modelId ? { modelId: saved.modelId } : {}),
          ...(saved.reasoning ? { reasoning: saved.reasoning } : {}),
        },
      });
    }
  },

  inspectLocalAgent: async (agentId) => {
    const { runAgentInspect } = await import('./agentInspect');
    return runAgentInspect(store, agentId, { normalizeAgentId, selectableAgents });
  },

  cancelInspectLocalAgent: (agentId) => {
    void import('./agentInspect').then(({ cancelAgentInspect }) => cancelAgentInspect(store, agentId, normalizeAgentId));
  },

  loadAgentTasks: async () => {
    if (isCloud()) return;
    const lifetime = accountLifetime;
    const before = get().agentTasks;
    try {
      const tasks = await api.listAgentTasks();
      if (lifetime.signal.aborted) return;
      set({ agentTasks: mergeAgentSnapshot(before, get().agentTasks, tasks) });
    } catch {
      // ignore
    }
  },

  addCustomAgentModel: async (agentId, modelId) => {
    const { addCustomAgentModel } = await import('./agentInspect');
    await addCustomAgentModel(store, agentId, modelId);
  },

  syncSettingsRoute: (section) => {
    const state = get();
    const nextSection = normalizeSettingsSection(section ?? state.settingsSection);
    if (state.route !== 'settings') {
      workspaceNavSeq += 1;
    }
    if (state.route !== 'settings' || state.settingsSection !== nextSection || state.modal !== null) {
      set({
        route: 'settings',
        returnRoute: state.route === 'settings' ? state.returnRoute : state.route,
        settingsSection: nextSection,
        modal: null,
      });
    }
    if (nextSection === 'usage') {
      void get().refreshUsageAnalytics();
    } else if (nextSection === 'mcp') {
      void get().refreshMcpConfig();
    } else if (nextSection === 'local') {
      void get().refreshAgents();
    }
  },

  openSettings: (section) => {
    if (isCloud()) return;
    // SettingsPage commits route state only once navigation succeeds.
    navigateApp(buildSettingsPath(normalizeSettingsSection(section ?? get().settingsSection)));
  },

  setSettingsSection: (section) => {
    set({ settingsSection: section });
    if (get().route === 'settings') {
      navigateApp(buildSettingsPath(section), { replace: true });
    }
    if (section === 'usage') {
      void get().refreshUsageAnalytics();
    } else if (section === 'mcp') {
      void get().refreshMcpConfig();
    } else if (section === 'local') {
      void get().refreshAgents();
    }
  },

  closeSettings: () => {
    const state = get();
    const target = state.returnRoute;
    const hasProject = Boolean(state.activeProjectId);
    if (target === 'workspace' && hasProject && state.activeProjectId) {
      set({ route: 'workspace' });
      navigateApp(buildWorkspacePath(state.activeProjectId, state.viewMode, state.activeCanvasId));
    } else {
      set({ route: 'home' });
      navigateApp(homeTabToPath(state.homeTab));
    }
  },

  loadSessions: async (projectId, canvasId) => {
    if (isCloud()) return;
    const lifetime = accountLifetime;
    const targetCanvasId = canvasId?.trim() || undefined;
    const beforeTasks = get().agentTasks;
    const projectName = get().projects.find((p) => p.id === projectId)?.name;
    if (targetCanvasId) {
      const key = canvasKey(projectId, targetCanvasId);
      const seq = bumpSessionLoadSeq(key);
      try {
        const list = await api.listAgentSessions(projectId, targetCanvasId);
        if (lifetime.signal.aborted || sessionLoadSeq.get(key) !== seq) return;
        set((state) => {
          const proj = state.projects.find((p) => p.id === projectId);
          const legacyCanvasId = resolveLegacyCanvasId(proj?.canvases);
          const merged = mergeProjectSessionsForCanvas(
            state.sessions[projectId] ?? [],
            list,
            targetCanvasId,
            legacyCanvasId,
          );
          const curActive = state.activeSessionId[key];
          const nextActive = curActive && list.some((s) => s.id === curActive) ? curActive : list[0]?.id ?? '';
          return {
            sessions: { ...state.sessions, [projectId]: merged },
            agentTasks: mergeAgentSnapshot(beforeTasks, state.agentTasks, [
              ...list.map((session) => summarizeAgentSession(session, proj?.name ?? projectName)),
              ...state.agentTasks.filter(
                (task) => !(task.projectId === projectId && sessionBelongsToCanvas(task, targetCanvasId, legacyCanvasId)),
              ),
            ]),
            activeSessionId: {
              ...state.activeSessionId,
              [key]: nextActive,
            },
          };
        });
      } catch {
        // ignore
      }
      return;
    }

    const before = get().sessions[projectId] ?? [];
    const projSeqKey = `project:${projectId}`;
    bumpSessionLoadSeq(projSeqKey);
    try {
      const list = await api.listAgentSessions(projectId);
      if (lifetime.signal.aborted) return;
      set((state) => {
        const nextList = mergeAgentSnapshot(before, state.sessions[projectId] ?? [], list);

        const proj = state.projects.find((p) => p.id === projectId);
        const legacyCanvasId = resolveLegacyCanvasId(proj?.canvases);
        const nextActive = { ...state.activeSessionId };
        const prefix = `${projectId}:`;
        for (const [key, sid] of Object.entries(nextActive)) {
          if (!key.startsWith(prefix) || !sid) continue;
          const cid = key.slice(prefix.length);
          const stillValid = nextList.some(
            (s) => s.id === sid && sessionBelongsToCanvas(s, cid, legacyCanvasId),
          );
          if (!stillValid) {
            nextActive[key] =
              nextList.find((s) => sessionBelongsToCanvas(s, cid, legacyCanvasId))?.id ?? '';
          }
        }
        return {
          sessions: { ...state.sessions, [projectId]: nextList },
          agentTasks: mergeAgentSnapshot(beforeTasks, state.agentTasks, [
            ...nextList.map((session) => summarizeAgentSession(session, proj?.name ?? projectName)),
            ...state.agentTasks.filter((task) => task.projectId !== projectId),
          ]),
          activeSessionId: nextActive,
        };
      });
    } catch {
      // ignore
    }
  },

  createSession: async (projectId, opts) => {
    const lifetime = accountLifetime;
    const resolvedCanvasId =
      opts?.canvasId?.trim() ||
      (get().activeProjectId === projectId ? get().activeCanvasId ?? undefined : undefined) ||
      get().projects.find((p) => p.id === projectId)?.activeCanvasId ||
      undefined;
    if (resolvedCanvasId) bumpSessionLoadSeq(canvasKey(projectId, resolvedCanvasId));
    bumpSessionLoadSeq(`project:${projectId}`);
    const session = await api.createAgentSession(projectId, {
      ...opts,
      permissionMode: opts?.permissionMode ?? get().userSettings.permissionMode,
      canvasId: resolvedCanvasId,
    }, get().standalone ? get().accountStatus?.accountScope : undefined);
    lifetime.signal.throwIfAborted();
    const finalCanvasId = session.canvasId?.trim() || resolvedCanvasId;
    if (finalCanvasId) bumpSessionLoadSeq(canvasKey(projectId, finalCanvasId));
    bumpSessionLoadSeq(`project:${projectId}`);
    const projectName = get().projects.find((p) => p.id === projectId)?.name;
    const summary = summarizeAgentSession(session, projectName);
    set((state) => ({
      sessions: {
        ...state.sessions,
        [projectId]: upsertSessionInList(state.sessions[projectId] ?? [], session),
      },
      activeSessionId: finalCanvasId
        ? { ...state.activeSessionId, [canvasKey(projectId, finalCanvasId)]: session.id }
        : state.activeSessionId,
      agentTasks: sortTasksDesc([summary, ...state.agentTasks.filter((t) => t.id !== session.id)]),
    }));
    return session;
  },

  setActiveSession: (projectId, sessionId, canvasId) => {
    const stateBefore = get();
    const targetSession = stateBefore.sessions[projectId]?.find((s) => s.id === sessionId);
    const proj = stateBefore.projects.find((p) => p.id === projectId);
    const resolvedCanvasId =
      canvasId?.trim() ||
      targetSession?.canvasId?.trim() ||
      (targetSession ? resolveLegacyCanvasId(proj?.canvases) : undefined) ||
      (stateBefore.activeProjectId === projectId ? stateBefore.activeCanvasId ?? undefined : undefined);
    if (!resolvedCanvasId) return;
    const key = canvasKey(projectId, resolvedCanvasId);
    set((state) => ({
      activeSessionId: { ...state.activeSessionId, [key]: sessionId },
    }));
  },

  updateAgentSession: async (projectId, sessionId, patch) => {
    const lifetime = accountLifetime;
    try {
      const before = get().sessions[projectId]?.find(item => item.id === sessionId);
      const session = await api.updateAgentSession(projectId, sessionId, patch);
      if (lifetime.signal.aborted) return null;
      if (session.canvasId) bumpSessionLoadSeq(canvasKey(projectId, session.canvasId));
      bumpSessionLoadSeq(`project:${projectId}`);
      const existing = get().sessions[projectId]?.find((s) => s.id === session.id);
      if (staleSessionResponse(existing, session, before)) return existing!;
      const projectName = get().projects.find((p) => p.id === projectId)?.name;
      const summary = summarizeAgentSession(session, projectName);
      set((state) => ({
        sessions: {
          ...state.sessions,
          [projectId]: upsertSessionInList(state.sessions[projectId] ?? [], session),
        },
        agentTasks: sortTasksDesc([summary, ...state.agentTasks.filter((t) => t.id !== session.id)]),
      }));
      return session;
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : '更新会话失败', 'error');
      return null;
    }
  },

  deleteAgentSession: async (projectId, sessionId) => {
    try {
      const existing = get().sessions[projectId]?.find((s) => s.id === sessionId);
      const existingCanvasId = existing?.canvasId?.trim();
      if (existingCanvasId) bumpSessionLoadSeq(canvasKey(projectId, existingCanvasId));
      bumpSessionLoadSeq(`project:${projectId}`);
      await api.deleteAgentSession(projectId, sessionId);
      set((state) => {
        const prevList = state.sessions[projectId] ?? [];
        const deleted = prevList.find((s) => s.id === sessionId);
        const remaining = prevList.filter((s) => s.id !== sessionId);
        const proj = state.projects.find((p) => p.id === projectId);
        const legacyCanvasId = resolveLegacyCanvasId(proj?.canvases);
        const deletedCanvasId = deleted?.canvasId?.trim() || existingCanvasId;
        if (deletedCanvasId) bumpSessionLoadSeq(canvasKey(projectId, deletedCanvasId));
        return {
          sessions: { ...state.sessions, [projectId]: remaining },
          activeSessionId: reconcileDeletedSessionActiveMap(
            state.activeSessionId,
            remaining,
            projectId,
            sessionId,
            deletedCanvasId,
            legacyCanvasId,
          ),
          agentTasks: state.agentTasks.filter((t) => t.id !== sessionId),
        };
      });
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : '删除会话失败', 'error');
    }
  },

  startAgentTurn: (projectId, sessionId, payload, options) =>
    dispatchAgentSend(projectId, sessionId ?? undefined, payload, 'turn', options),

  stopAgentSession: async (projectId, sessionId) => {
    if (sessionId.startsWith('optimistic-')) return;
    const lifetime = accountLifetime;
    try {
      const session = await api.stopAgentSession(projectId, sessionId);
      if (lifetime.signal.aborted || newerSession(get(), session)) return;
      const projectName = get().projects.find((p) => p.id === projectId)?.name;
      const summary = summarizeAgentSession(session, projectName);
      set((state) => ({
        sessions: {
          ...state.sessions,
          [projectId]: (state.sessions[projectId] ?? []).map((s) => (s.id === sessionId ? session : s)),
        },
        agentTasks: [summary, ...state.agentTasks.filter((t) => t.id !== session.id)],
      }));
    } catch (err) {
      if (lifetime.signal.aborted) return;
      get().pushToast(err instanceof Error ? err.message : '停止任务失败', 'error');
    }
  },

  approveAgentAction: async (projectId, sessionId, approvalId, decision, alwaysAllow) => {
    try {
      const session = await api.approveAgentAction(projectId, sessionId, approvalId, decision, alwaysAllow);
      if (newerSession(get(), session)) return;
      set((state) => ({
        sessions: {
          ...state.sessions,
          [projectId]: (state.sessions[projectId] ?? []).map((s) => {
            if (s.id !== sessionId) return s;
            const existingTs = Date.parse(s.updatedAt) || 0;
            const incomingTs = Date.parse(session.updatedAt) || 0;
            if (s.messages.length > session.messages.length && existingTs >= incomingTs) {
              return s;
            }
            return session;
          }),
        },
      }));
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : '确认操作失败', 'error');
    }
  },

  enqueueAgentMessage: async (projectId, sessionId, payload) => {
    try {
      const expectedRevision = await prepareCanvas(projectId, payload.canvasId);
      if (!expectedRevision) return;
      const session = await api.enqueueAgentMessage(projectId, sessionId, { ...payload, expectedRevision });
      if (newerSession(get(), session)) return;
      set((state) => ({
        sessions: {
          ...state.sessions,
          [projectId]: (state.sessions[projectId] ?? []).map((s) => (s.id === sessionId ? session : s)),
        },
      }));
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : '加入队列失败', 'error');
    }
  },

  updateQueuedAgentMessage: async (projectId, sessionId, queueId, content) => {
    try {
      const session = await api.updateQueuedAgentMessage(projectId, sessionId, queueId, content);
      if (newerSession(get(), session)) return;
      set((state) => ({
        sessions: {
          ...state.sessions,
          [projectId]: (state.sessions[projectId] ?? []).map((s) => (s.id === sessionId ? session : s)),
        },
      }));
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : '更新排队消息失败', 'error');
    }
  },

  deleteQueuedAgentMessage: async (projectId, sessionId, queueId) => {
    try {
      const session = await api.deleteQueuedAgentMessage(projectId, sessionId, queueId);
      if (newerSession(get(), session)) return;
      set((state) => ({
        sessions: {
          ...state.sessions,
          [projectId]: (state.sessions[projectId] ?? []).map((s) => (s.id === sessionId ? session : s)),
        },
      }));
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : '移除排队消息失败', 'error');
    }
  },

  sendQueuedAgentMessageNow: async (projectId, sessionId, queueId) => {
    try {
      const res = await api.sendQueuedAgentMessageNow(projectId, sessionId, queueId);
      if (newerSession(get(), res.session)) return;
      set((state) => ({
        sessions: {
          ...state.sessions,
          [projectId]: (state.sessions[projectId] ?? []).map((s) => (s.id === sessionId && !(s.updatedAt > res.session.updatedAt) ? res.session : s)),
        },
      }));
    } catch (err) {
      const code = err instanceof ApiError && err.status === 409
        ? (err.body as { code?: string } | undefined)?.code?.toLowerCase() : undefined;
      if (code === 'stale_agent_selection' || code === 'canvas_revision_conflict') {
        const queued = get().sessions[projectId]?.find(s => s.id === sessionId)?.queuedMessages?.find(q => q.id === queueId);
        if (queued?.canvasId) refreshRemoteCanvas(projectId, queued.canvasId);
        get().pushToast(get().locale === 'zh-CN'
          ? '画布已变更，消息仍在队列中。请核对最新画布和选中节点后重新发起。'
          : 'Canvas changed. Your message is still queued. Review the canvas and targets before submitting a new request.', 'warning');
        return;
      }
      get().pushToast(err instanceof Error ? err.message : '立即发送失败', 'error');
    }
  },

  compactAgentSession: async (projectId, sessionId) => {
    try {
      const session = await api.compactAgentSession(projectId, sessionId);
      if (newerSession(get(), session)) return;
      set((state) => ({
        sessions: {
          ...state.sessions,
          [projectId]: (state.sessions[projectId] ?? []).map((s) => (s.id === sessionId ? session : s)),
        },
      }));
      get().pushToast('已压缩会话上下文', 'success');
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : '压缩上下文失败', 'error');
    }
  },

  rateAgentTurn: async (projectId, sessionId, messageId, feedback) => {
    try {
      const session = await api.rateAgentTurn(projectId, sessionId, messageId, feedback);
      if (newerSession(get(), session)) return;
      set((state) => ({
        sessions: {
          ...state.sessions,
          [projectId]: (state.sessions[projectId] ?? []).map((s) => (s.id === sessionId ? session : s)),
        },
      }));
    } catch (err) {
      get().pushToast(err instanceof Error ? err.message : '提交反馈失败', 'error');
    }
  },

  openAgentTask: async (projectId, sessionId) => {
    const stateBefore = get();
    let project = stateBefore.projects.find((p) => p.id === projectId);
    if (!project) {
      try {
        const loaded = await api.getProject(projectId);
        project = loaded.project;
      } catch {
        get().pushToast(
          get().locale === 'zh-CN' ? '无法找到该会话所属项目' : 'Could not find the project for this session',
          'error',
        );
        return;
      }
    }

    const cachedSession = stateBefore.sessions[projectId]?.find((s) => s.id === sessionId);
    const cachedTask = stateBefore.agentTasks.find((t) => t.projectId === projectId && t.id === sessionId);
    let sessionCanvasId = cachedSession?.canvasId ?? cachedTask?.canvasId;

    if (sessionCanvasId === undefined && !cachedSession && !cachedTask) {
      try {
        const fetched = await api.getAgentSession(projectId, sessionId);
        sessionCanvasId = fetched.canvasId;
      } catch {
        // Fall through to legacy canvas resolution
      }
    }

    const resolveTargetCanvas = (canvases: ProjectMetadata['canvases']) => {
      const bound = sessionCanvasId?.trim();
      if (bound) {
        return canvases.some((c) => c.id === bound) ? bound : undefined;
      }
      return resolveLegacyCanvasId(canvases);
    };

    let targetCanvasId = resolveTargetCanvas(project.canvases);
    if (!targetCanvasId) {
      try {
        const refreshed = await api.getProject(projectId);
        project = refreshed.project;
        targetCanvasId = resolveTargetCanvas(project.canvases);
      } catch {
        // Keep undefined -> deleted canvas toast below
      }
    }

    if (!targetCanvasId) {
      get().pushToast(
        get().locale === 'zh-CN' ? '该会话所属画布已删除' : "This session's canvas was deleted",
        'warning',
      );
      return;
    }

    if (get().activeProjectId !== projectId || get().route !== 'workspace') {
      const res = await get().openProject(projectId, targetCanvasId);
      if (!res.ok) return;
    } else if (get().activeCanvasId !== targetCanvasId) {
      const res = await get().openCanvas(projectId, targetCanvasId);
      if (!res.ok) return;
    }

    await get().loadSessions(projectId, targetCanvasId);
    const key = canvasKey(projectId, targetCanvasId);
    set((state) => ({
      route: 'workspace',
      activeSessionId: { ...state.activeSessionId, [key]: sessionId },
      agentDock: state.agentDock === 'closed' ? 'sidebar' : state.agentDock,
    }));
    navigateApp(buildWorkspacePath(projectId, get().viewMode, targetCanvasId));
  },

  requestFocusNode: (nodeId) => set({ focusNodeId: nodeId, runInputFocus: undefined }),

  locateWorkflowError: (next = false) => {
    const errors = get().workflowErrors;
    if (!errors) return;
    const index = next ? (errors.index + 1) % errors.issues.length : errors.index;
    set({ workflowErrors: { ...errors, index }, focusNodeId: errors.issues[index].nodeId });
  },

  dismissWorkflowErrors: () => {
    const { workflowErrors, focusNodeId } = get();
    if (!workflowErrors) return;
    set({ workflowErrors: undefined, focusNodeId: focusNodeId === workflowErrors.issues[workflowErrors.index].nodeId ? null : focusNodeId });
  },

  queueAgentMention: (item) =>
    set((state) => ({
      pendingAgentMention: item,
      ...(item && state.agentDock === 'closed' ? { agentDock: 'sidebar' as const } : {}),
    })),

  openFilePreview: (projectId, filePath, line) => set({ filePreview: { projectId, path: filePath, line } }),

  closeFilePreview: () => set({ filePreview: null }),

  sendAgentMessage: (projectId, sessionId, payload, onSetupAccepted, resumeRevision) => {
    return dispatchAgentSend(projectId, sessionId, payload, 'message', { onSetupAccepted, resumeRevision });
  },

  setActiveDrawer: (activeDrawer) => {
    set({
      activeDrawer,
      ...(activeDrawer === null ? { drawerExpanded: false } : {}),
    });
    if (activeDrawer === 'materials' && isCloud()) {
      void get().refreshUserPresets();
    }
  },
  toggleDrawer: (drawer) => {
    const opening = get().activeDrawer !== drawer;
    set((state) => {
      const closing = state.activeDrawer === drawer;
      return {
        activeDrawer: closing ? null : drawer,
        ...(closing ? { drawerExpanded: false } : {}),
      };
    });
    if (opening && drawer === 'materials' && isCloud()) {
      void get().refreshUserPresets();
    }
  },
  setDrawerPinned: (pinned) => {
    if (uiPrefsSync) {
      uiPrefsSync.recordWrite('drawerPinned', STORAGE_DRAWER_PINNED, pinned);
    } else {
      try {
        preferences.set(STORAGE_DRAWER_PINNED, pinned ? '1' : '0');
      } catch {
        // ignore
      }
    }
    set({ drawerPinned: pinned });
  },
  toggleDrawerPinned: () => {
    const next = !get().drawerPinned;
    if (uiPrefsSync) {
      uiPrefsSync.recordWrite('drawerPinned', STORAGE_DRAWER_PINNED, next);
    } else {
      try {
        preferences.set(STORAGE_DRAWER_PINNED, next ? '1' : '0');
      } catch {
        // ignore
      }
    }
    set({ drawerPinned: next });
  },
  setDrawerExpanded: (drawerExpanded) => set({ drawerExpanded }),
  toggleDrawerExpanded: () => set((state) => ({ drawerExpanded: !state.drawerExpanded })),
  setViewMode: (viewMode) => {
    if (get().viewMode !== viewMode) {
      trackUiClick('workspace_chrome', 'switch_view_mode', {
        view_mode: viewMode,
        option_value: viewMode,
        nav_target: viewMode,
      });
    }
    set({ viewMode });
  },
  setAgentDock: (agentDock) => set({ agentDock }),
  setCanvasToolMode: (canvasToolMode) => set({ canvasToolMode }),
  setCanvasInputMode: (canvasInputMode) => {
    if (uiPrefsSync) {
      uiPrefsSync.recordWrite('canvasInputMode', STORAGE_CANVAS_INPUT, canvasInputMode);
    } else {
      try {
        preferences.set(STORAGE_CANVAS_INPUT, canvasInputMode);
      } catch {
        // ignore
      }
    }
    set({ canvasInputMode });
  },
  setCanvasScrollbarMode: (canvasScrollbarMode) => {
    if (uiPrefsSync) {
      uiPrefsSync.recordWrite('canvasScrollbarMode', STORAGE_CANVAS_SCROLLBARS, canvasScrollbarMode);
    } else {
      try {
        preferences.set(STORAGE_CANVAS_SCROLLBARS, canvasScrollbarMode);
      } catch {
        // ignore
      }
    }
    set({ canvasScrollbarMode });
  },

  openPricingPage: (hookId, viaLink = false, campaign) => {
    if (!showPricing(get())) return;
    trackUiClick(pricingPageAreas[hookId], 'open_pricing', { hook_id: hookId, nav_target: 'pricing', ...campaign });
    // NavLink owns link navigation, including modified clicks and new tabs.
    if (!viaLink) navigateApp(homeTabToPath('pricing'));
  },
  openModal: (kind, section, hookId) => {
    if (isCloud() && ['link-folder', 'pricing', 'provider-setup', 'settings'].includes(kind)) return;
    if (kind === 'settings') {
      get().openSettings(section ?? 'providers');
    } else if (kind === 'pricing') {
      if (!showPricing(get())) return;
      const mode = get().accountStatus?.signedIn ? 'upgrade' : 'guest';
      const source = capabilities;
      void source.billing.openUpgrade({ mode, hookId: hookId ?? 'opentv_pricing' }).then((result) => {
        if (source !== capabilities) return;
        if (!result.ok) reportCapabilityError(result.error);
        else if (!result.data.opened) get().pushToast(pricingUnavailable[get().locale], 'error');
      });
    } else if (kind === 'export') {
      if (!canOpenExport(get())) return;
      set({ modal: { kind: 'export', tab: section === 'bundle' ? 'bundle' : 'video' } });
    } else if (kind === 'sculta-3d') {
      if (!cloudEnabled('Sculta3D')) return;
      set({ modal: { kind: 'sculta-3d', initialAssetPath: section } });
    } else if (kind === 'director-3d') {
      set({ modal: { kind: 'director-3d', nodeId: section ?? '' } });
    } else if (kind === 'video-editor') {
      set({ modal: { kind: 'video-editor', nodeId: section ?? '' } });
    } else {
      set({ modal: { kind } as ModalState });
    }
  },
  openDirector3D: (nodeId) => {
    trackUiClick('overlay', 'open_modal', { modal_kind: 'director-3d' });
    set({ modal: { kind: 'director-3d', nodeId } });
  },
  openVideoEditor: (nodeId, initialTimeline) => {
    trackUiClick('overlay', 'open_modal', { modal_kind: 'video-editor' });
    set({ modal: { kind: 'video-editor', nodeId, initialTimeline } });
  },
  closeModal: () => set({ modal: null }),

  pushToast: (message, kind = 'info', billing) => {
    if (signal.aborted) return;
    const sanitizedMessage = sanitizeUserErrorMessage(message, get().locale === 'zh-CN') ?? message;
    const shouldFormat = (kind === 'error' || kind === 'warning') && !billing;
    const displayMessage = shouldFormat
      ? formatUserError(sanitizedMessage, get().locale, { context: 'toast' })
      : sanitizedMessage;
    if (shouldFormat && displayMessage !== message) {
      console.warn('[OpenTV error]', message);
    }
    showToast(displayMessage, kind, billing);
  },

  dismissToast: (id) => {
    window.clearTimeout(toastTimers.get(id));
    toastTimers.delete(id);
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
  },

  syncToastRoute: pathname => {
    toastRoute = parseWorkspacePath(pathname);
    get().clearToasts();
    if (receive) receive.revisit();
  },

  clearToasts: () => {
    for (const timer of toastTimers.values()) window.clearTimeout(timer);
    toastTimers.clear();
    set((state) => (state.toasts.length ? { toasts: [] } : state));
  },

  handleAppEvent: (event) => {
    const state = get();
    if (event.type === 'account:updated') {
      if (!state.standalone || state.accountStatus?.signedIn) return;
      if (stopLoginPoll?.isActive()) {
        // A focus check started before credentials landed may still be in flight.
        ++accountRequest;
        stopLoginPoll.onAccountUpdated();
      } else {
        // Authorization can complete before the login response or during bootstrap.
        void state.refreshAccount(false, { skipModels: true });
      }
      return;
    }
    if (event.type === 'connected') {
      const graceful = event.payload?.graceful === true;
      if (graceful) {
        if (!state.activeProjectId) return;
        void state.refreshProjectJobs(state.activeProjectId);
        return;
      }
      void state.loadAgentTasks();
      if (!state.activeProjectId) return;
      void state.loadSessions(state.activeProjectId);
      const projectId = state.activeProjectId;
      if (state.activeCanvasId) refreshRemoteCanvas(projectId, state.activeCanvasId);
      void state.refreshProjectJobs(projectId);
      void state.refreshProjectAssets(projectId);
      return;
    }
    if (event.type === 'project:updated') {
      void state.refreshProjects();
      return;
    }

    if (event.type === 'canvas:updated' && event.projectId && event.canvasId) {
      if (event.payload?.clientSaveId === clientSaveId) return;
      const canvas = event.payload?.canvas as CanvasDocument | undefined;
      if (canvas) {
        applyRemoteCanvas(event.projectId, event.canvasId, canvas);
      } else if (state.activeProjectId === event.projectId && state.activeCanvasId === event.canvasId) {
        refreshRemoteCanvas(event.projectId, event.canvasId);
      }
      return;
    }

    if (event.type === 'node:updated' && event.projectId && event.canvasId && event.nodeId) {
      const updatedNode = event.payload?.node as CanvasNode | undefined;
      if (updatedNode) {
        if (updatedNode.data?.errorCode === 'auth_expired' && state.accountStatus?.signedIn) {
          set({ sessionExpired: true });
        }
        const key = canvasKey(event.projectId, event.canvasId);
        const existing = state.canvases[key];
        if (hasUnsavedChanges(key)) return deferRefresh(event.projectId, event.canvasId);
        if (existing) {
          set((s) => ({
            canvases: {
              ...s.canvases,
              [key]: {
                ...existing,
                nodes: existing.nodes.map((n) => (n.id === event.nodeId ? updatedNode : n)),
              },
            },
          }));
        }
      }
      return;
    }

    if (event.type === 'assets:updated' && event.projectId) {
      void state.refreshProjectAssets(event.projectId);
      if (state.activeProjectId === event.projectId && state.activeCanvasId) {
        void state.refreshCanvasMediaHealth(event.projectId, state.activeCanvasId);
      }
      return;
    }

    if (event.type === 'job:progress' && event.payload?.job) {
      const job = event.payload.job as WorkflowJob;
      applyCloudJobs([job], true);
      updateJob(job);
      if (job.status === 'completed' || job.status === 'error' || job.status === 'waiting') {
        if (!isCloud() && job.status === 'completed' && get().accountStatus?.signedIn) {
          scheduleCloudBalanceRefresh(() => {
            void get().refreshAccount(true, { skipModels: true });
          });
        }
        if (event.projectId && event.canvasId) {
          refreshRemoteCanvas(event.projectId, event.canvasId);
        }
        if (event.projectId) {
          void state.refreshProjectAssets(event.projectId);
        }
      }
      return;
    }

    if (
      (event.type === 'agent:delta' || event.type === 'agent:tool' || event.type === 'agent:done' || event.type === 'agent:error') &&
      event.projectId &&
      event.sessionId
    ) {
      // Managed turns send authoritative snapshots. Background billing errors
      // still need a toast when their session's recovery card is not visible.
      const managed = state.sessions[event.projectId]?.find(s => s.id === event.sessionId)?.state;
      const delta = typeof event.payload?.delta === 'string' ? event.payload.delta : '';
      const toolCall = event.payload?.toolCall as AgentToolCall | undefined;
      const errMsg = typeof event.payload?.error === 'string' ? event.payload.error : undefined;
      const billing = event.type === 'agent:error' ? parseLinkBilling(event.payload?.billing) : undefined;
      if (event.type === 'agent:error' && event.payload?.code === 'workspace_unavailable') void state.refreshAccount(true);

      if (billing && !blockingAgentSessions.has(event.sessionId)
        && !showsBillingCard(state, event.projectId, event.sessionId)) {
        state.pushToast(errMsg || 'Agent request failed', 'error', billing);
      }
      if (event.type === 'agent:done' && !isCloud() && state.activeProjectId === event.projectId) {
        set(s => ({ interactiveSyncSeq: s.interactiveSyncSeq + 1 }));
      }
      if (managed) return;
      set((s) => {
        const list = s.sessions[event.projectId!] ?? [];
        const updated = list.map((sess) => {
          if (sess.id !== event.sessionId) return sess;
          const msgs = [...sess.messages];
          const lastIdx = msgs.length - 1;
          if (lastIdx < 0 || msgs[lastIdx].role !== 'assistant') return sess;
          const target = { ...msgs[lastIdx] };

          if (event.type === 'agent:delta' && delta) {
            target.content = (target.content ?? '') + delta;
          } else if (event.type === 'agent:tool' && toolCall) {
            const existingTools = target.toolCalls ?? [];
            const exists = existingTools.some((tc) => tc.id === toolCall.id);
            target.toolCalls = exists
              ? existingTools.map((tc) => (tc.id === toolCall.id ? toolCall : tc))
              : [...existingTools, toolCall];
          } else if (event.type === 'agent:done') {
            target.streaming = false;
          } else if (event.type === 'agent:error') {
            target.streaming = false;
            if (errMsg) target.content = target.content || formatUserError(errMsg, s.locale, { context: 'agent' });
          }

          msgs[lastIdx] = target;
          return { ...sess, messages: msgs };
        });
        return { sessions: { ...s.sessions, [event.projectId!]: updated } };
      });

      if (event.type === 'agent:done') {
        const sessCanvasId =
          event.canvasId?.trim() ||
          state.sessions[event.projectId]?.find((s) => s.id === event.sessionId)?.canvasId?.trim() ||
          undefined;
        if (sessCanvasId) {
          void state.loadSessions(event.projectId, sessCanvasId);
          refreshRemoteCanvas(event.projectId, sessCanvasId);
        }
        void state.refreshProjectAssets(event.projectId);
      }
    }

    if (event.type === 'agent:session' && event.projectId) {
      const deletedId = event.payload?.deleted ? (event.payload?.sessionId as string | undefined) : undefined;
      if (deletedId) {
        bumpSessionLoadSeq(`project:${event.projectId}`);
        set((s) => {
          const prevList = s.sessions[event.projectId!] ?? [];
          const deleted = prevList.find((sess) => sess.id === deletedId);
          const remaining = prevList.filter((sess) => sess.id !== deletedId);
          const proj = s.projects.find((p) => p.id === event.projectId);
          const legacyCanvasId = resolveLegacyCanvasId(proj?.canvases);
          const deletedCanvasId = deleted?.canvasId?.trim() || event.canvasId?.trim() || undefined;
          if (deletedCanvasId) bumpSessionLoadSeq(canvasKey(event.projectId!, deletedCanvasId));
          return {
            sessions: {
              ...s.sessions,
              [event.projectId!]: remaining,
            },
            activeSessionId: reconcileDeletedSessionActiveMap(
              s.activeSessionId,
              remaining,
              event.projectId!,
              deletedId,
              deletedCanvasId,
              legacyCanvasId,
            ),
            agentTasks: s.agentTasks.filter((t) => t.id !== deletedId),
          };
        });
        return;
      }

      const incoming = event.payload?.session as AgentSession | undefined;
      if (!incoming) return;
      const existingPre = state.sessions[incoming.projectId]?.find((item) => item.id === incoming.id);
      // Never insert an unknown account's SSE payload. Re-read the filtered list.
      const unboundNative = !incoming.accountOwner && normalizeAgentId(incoming.agentId) === 'opentv-native';
      if (existingPre?.accountOwner !== incoming.accountOwner || (unboundNative && state.accountStatus?.signedIn)) {
        void state.loadSessions(incoming.projectId, incoming.canvasId);
        return;
      }
      if (existingPre && !existingPre.messages.some((m) => m.id.startsWith('optimistic-')) && isSessionSnapshotStale(existingPre, incoming)) {
        return;
      }
      const reconciled = reconcileIncomingSession(existingPre, incoming);
      if (reconciled === existingPre) return;

      const incomingProj = state.projects.find((p) => p.id === incoming.projectId);
      const effectiveCanvasId =
        reconciled.canvasId?.trim() ||
        event.canvasId?.trim() ||
        resolveLegacyCanvasId(incomingProj?.canvases);
      if (effectiveCanvasId) bumpSessionLoadSeq(canvasKey(incoming.projectId, effectiveCanvasId));
      bumpSessionLoadSeq(`project:${incoming.projectId}`);
      const projectName = incomingProj?.name;
      const summary = summarizeAgentSession(reconciled, projectName);

      let applied = false;
      set((s) => {
        const currentList = s.sessions[incoming.projectId] ?? [];
        const existing = currentList.find((item) => item.id === incoming.id);
        if (existing && !existing.messages.some((m) => m.id.startsWith('optimistic-')) && isSessionSnapshotStale(existing, incoming)) {
          return s;
        }
        applied = true;
        return {
          sessions: {
            ...s.sessions,
            [incoming.projectId]: upsertSessionInList(currentList, reconciled),
          },
          agentTasks: mergeAgentTasks(s.agentTasks, summary),
        };
      });
      if (!applied) return;

      if (reconciled.state === 'failed' && reconciled.agentId !== 'opentv-native') {
        if (existingPre?.state !== 'failed') void state.refreshAgents();
      }

      if (reconciled.state === 'idle' || reconciled.state === 'waiting') {
        if (!isCloud() && state.activeProjectId === reconciled.projectId) {
          set(s => ({ interactiveSyncSeq: s.interactiveSyncSeq + 1 }));
        }
        if (effectiveCanvasId) {
          refreshRemoteCanvas(reconciled.projectId, effectiveCanvasId);
        }
        void state.refreshProjectAssets(reconciled.projectId);
      }
    }
  },
}));

  watchCanvasCache(store, mediaHealthSeq, signal);
  store.subscribe((state, previous) => {
    if (receive && (state.activeCanvasId !== previous.activeCanvasId || state.activeProjectId !== previous.activeProjectId ||
        state.route !== previous.route || state.viewMode !== previous.viewMode)) {
      for (const toast of state.toasts) if (toast.canvasFailure) state.dismissToast(toast.id);
      receive.revisit();
    }
    if (state.workflowErrors) {
      const { canvas } = state.workflowErrors;
      const key = canvasKey(canvas.projectId, canvas.id);
      if (!stillOnCanvas(canvas) || state.locale !== previous.locale || state.viewMode !== previous.viewMode ||
          state.canvasMediaHealth[key] !== previous.canvasMediaHealth[key]) {
        state.dismissWorkflowErrors();
      }
    }
    const before = previous.accountStatus;
    const next = state.accountStatus;
    if (before !== next && (agentDraftScope(before) !== agentDraftScope(next) ||
        before?.accountScope !== next?.accountScope)) {
      accountLifetime.abort();
      accountLifetime = new AbortController();
      // A visible setup dialog may survive the first sign-in for an explicit retry.
      // Never resume a hidden dialog or carry one to another account or workspace.
      if (before?.signedIn || state.modal?.kind !== 'provider-setup') {
        setupLifetime.abort();
        setupLifetime = new AbortController();
      }
      pendingSelections.clear();
      blockingAgentSessions.clear();
      store.setState({
        sessions: {}, activeSessionId: {}, agentTasks: [], rejectedTurns: {}, pendingAgentMention: null,
        // Signing in via provider setup still requires an explicit Continue.
        ...(before?.signedIn && state.modal?.kind === 'provider-setup' ? { modal: null } : {}),
      });
      if (state.activeProjectId) void state.loadSessions(state.activeProjectId, state.activeCanvasId ?? undefined);
      void state.loadAgentTasks();
    }
    if (state.canvases === previous.canvases) return;
    const current = state.getActiveCanvas();
    if (current) rememberCanvasBase(previous.canvases[canvasKey(current.projectId, current.id)], current);
  });
  if (host) setCapabilities(initial);
  // Capture the canvas and picker synchronously, before a lazy import or
  // session creation can observe a newer revision or a different selection.
  async function dispatchAgentSend(
    projectId: string, sessionId: string | undefined, draft: AgentTurnInput,
    delivery: 'turn' | 'message', options: SendOptions = {},
  ) {
    const state = store.getState();
    const { canvasId } = draft;
    const expected = state.sessions[projectId]?.find(s => s.id === sessionId);
    const pending = pendingSelections.get(canvasKey(projectId, canvasId));
    if (signal.aborted || !canvasId || state.activeProjectId !== projectId || state.activeCanvasId !== canvasId ||
        (sessionId && !expected)) return false;
    const turnContext = { ...agentContext };
    const revision = prepareCanvas(projectId, canvasId);
    const { sendMessage } = await import('./agentSend');
    return sendMessage(turnContext, projectId, canvasId, expected, pending, draft, delivery, options, revision);
  }

  const workflowContext: WorkflowActionContext = {
    store,
    signal,
    stillOnCanvas,
    prepareCanvas,
    applyRemoteCanvas,
    refreshRemoteCanvas,
    hasUnsavedChanges,
    flushBeforeMutation,
    updateJob,
    confirmCloudRun: runId => { if (receive) receive.confirmed(runId); },
    mergeJobsSnapshot,
    workspaceFailure,
  };
  const agentContext: AgentContext = {
    store, get signal() { return accountLifetime.signal; }, get setupSignal() { return setupLifetime.signal; },
    pendingSelections, bumpSessionLoadSeq, staleSessionResponse, blockingAgentSessions, refreshRemoteCanvas, prepareCanvas,
  };
  return Object.assign(store, { setCapabilities, agentContext });
}

export function previewDefaultNodeAspectRatio(
  nodeType: NodeType,
  requestedMode?: string,
): AspectRatio | undefined {
  const state = useAppStore.getState();
  const project = state.getActiveProject();
  return makeDefaultNodeData(
    nodeType,
    project?.aspectRatio ?? state.defaultAspectRatio,
    state,
    requestedMode,
  ).aspectRatio;
}
