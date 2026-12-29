import type { StoreApi } from 'zustand';
import { defaultAgentId, selectCliModels } from '@shared/agent-selection';
import { resolveLegacyCanvasId, sessionBelongsToCanvas, summarizeAgentSession } from '@shared/agent-utils';
import { isModelAvailable } from '@shared/model-capabilities';
import type { AgentSession } from '@shared/types';
import type { ProviderSetupPendingAction } from '../components/modals/ProviderSetupModal';
import { api, ApiError } from '../api/client';
import { selectTextModels } from '../platform/models';
import { needsProviderSetupForAgent } from '../utils/providerReadiness';
import { formatUserError } from '../utils/errorDisplay';
import { getTranslations } from '../i18n';
import { agentDraftKey, agentDraftScope, canvasKey, currentAgentContext, linkBilling, showsBillingCard, sortTasksDesc, upsertSessionInList, type AppState } from './useAppStore';

type Draft = Parameters<AppState['sendAgentMessage']>[2];
export type SetupDraft = Omit<Draft, 'agentId' | 'modelId' | 'canvasId'>;
type Destination = { session: AgentSession; modelId: string; revision: string };

export type PendingSelection = {
  sessionId?: string;
  target: { agentId: string; modelId: string };
  result: Promise<AgentSession | null>;
  sending?: boolean;
};

// A setup preview can be shown in a picker but must never become a binding.
// Resolve against the live catalog both on first send and after setup.
function agentDestination(state: AppState, session?: AgentSession, implicitModel?: string, launchAgentId?: string) {
  const { userSettings, providers, accountStatus } = state;
  const defaults = userSettings.defaultAgent;
  const agentId = session?.agentId ?? launchAgentId ?? defaultAgentId(defaults?.agentId);
  const bound = session?.modelId && session.modelId !== 'default' ? session.modelId : undefined;
  if (needsProviderSetupForAgent(agentId, accountStatus, providers, state.bootstrapped)) {
    return { setup: true, agentId, modelId: bound } as const;
  }

  const selected = bound ?? implicitModel ?? (session || launchAgentId ? undefined : defaults?.modelId);
  if (agentId !== 'opentv-native') {
    const cli = state.localAgents.find(agent => agent.id === agentId);
    const saved = defaults?.agentId === agentId ? defaults.modelId : undefined;
    const useSaved = state.restoringAgents || state.runtimeConfig.killSwitches?.localAgentsAutoDetect === false;
    const modelId = selectCliModels(cli, selected, defaults?.modelId, useSaved ? saved : undefined).selectedModelId;
    return { agentId, modelId: bound ?? modelId };
  }
  const selection = selectTextModels(
    state.models.filter(isModelAvailable), providers, accountStatus?.signedIn, userSettings.defaultModels?.text,
    selected, undefined, { agentSession: true, hostDefaults: state.standalone ? undefined : state.modelDefaults },
  );
  return { agentId, modelId: selection.unavailable ? undefined : selection.selectedModelId };
}

type SetupAction = Extract<ProviderSetupPendingAction, { kind: 'home-launch' | 'agent-message' }>;

export type SetupLocation = {
  projectId: string; canvasId: string; sessionId?: string;
  originScope?: string; originSessionId?: string;
};

function activeCanvasSession(state: AppState, projectId: string, canvasId: string) {
  const legacy = resolveLegacyCanvasId(state.projects.find(p => p.id === projectId)?.canvases);
  const sessions = (state.sessions[projectId] ?? []).filter(s => sessionBelongsToCanvas(s, canvasId, legacy));
  return sessions.find(s => s.id === state.activeSessionId[canvasKey(projectId, canvasId)]) ?? sessions[0];
}

// Undefined means a new session. Null means the original destination is gone.
export function setupSession(state: AppState, location?: SetupLocation) {
  if (!location) return;
  const { projectId, canvasId, sessionId } = location;
  if (state.activeProjectId !== projectId || state.activeCanvasId !== canvasId) return null;
  const live = activeCanvasSession(state, projectId, canvasId);
  // The local session disappears on first sign-in. Only the explicit Continue
  // action can start fresh, never an automatic replay or a retry after deletion.
  if (!live && state.accountStatus?.signedIn && location.originScope === 'local' &&
      sessionId === location.originSessionId) return;
  return live?.id === sessionId ? live : null;
}

export function setupModelId(state: AppState, action: SetupAction, location: SetupLocation | undefined) {
  const session = setupSession(state, location);
  if (session === null) return null;
  if (!state.modelsLoaded || state.modelsStatus !== 'ready') return;
  const home = action.kind === 'home-launch';
  const target = agentDestination(state, session, undefined, home ? action.agentId : undefined);
  if (target.setup || target.agentId !== action.agentId) return;
  if (!home && action.modelId && target.modelId !== action.modelId) return;
  return target.modelId;
}

export type SendOptions = {
  retryOf?: Draft;
  resumeRevision?: string;
  implicitModelId?: string;
  onSetupAccepted?: () => void;
  launchAgentId?: string;
};

export interface AgentContext {
  store: StoreApi<AppState>;
  signal: AbortSignal;
  setupSignal: AbortSignal;
  prepareCanvas: (projectId: string, canvasId: string) => Promise<string | undefined>;
  pendingSelections: Map<string, PendingSelection>;
  bumpSessionLoadSeq: (key: string) => void;
  staleSessionResponse: (existing: AgentSession | undefined, incoming: AgentSession, before?: AgentSession) => boolean | undefined;
  blockingAgentSessions: Map<string, number>;
  refreshRemoteCanvas: (projectId: string, canvasId: string) => void;
}

function agentNotice(store: StoreApi<AppState>, key: 'auth' | 'model' | 'failed') {
  const { pushToast, locale } = store.getState();
  pushToast(getTranslations(locale).agentFeedback[key], key === 'failed' ? 'error' : 'warning');
}

export function hasPendingSelection(key: string) {
  return currentAgentContext().pendingSelections.has(key);
}

export async function saveAgentSelection(
  projectId: string, canvasId: string, sessionId: string | undefined,
  target: { agentId: string; modelId: string },
  save: (id?: string) => Promise<AgentSession | null>,
) {
  const { store, signal, pendingSelections } = currentAgentContext();
  const key = canvasKey(projectId, canvasId);
  if (signal.aborted) return;
  const previous = pendingSelections.get(key);
  const result = Promise.resolve(previous?.result).then(last => signal.aborted ? null : save(sessionId ?? last?.id)).catch(error => {
    if (signal.aborted) return null;
    if (error instanceof Error) store.getState().pushToast(error.message, 'error');
    else agentNotice(store, 'failed');
    return null;
  });
  const pending = { sessionId, target, result };
  pendingSelections.set(key, pending);
  await result;
  if (pendingSelections.get(key) === pending) pendingSelections.delete(key);
}

export function resolveAgentSend(
  projectId: string, canvasId: string, expected: AgentSession | null | undefined,
  draft: Draft, options: SendOptions = {},
) {
  const context = currentAgentContext();
  const pending = context.pendingSelections.get(canvasKey(projectId, canvasId));
  return prepareAgentSend(context, projectId, canvasId, expected, pending, draft, options, 'turn',
    context.prepareCanvas(projectId, canvasId));
}

// Read the selection captured by the caller, even if its PATCH settled
// while the lazy module was loading.
async function prepareAgentSend(
  { store, signal, setupSignal, pendingSelections }: AgentContext,
  projectId: string, canvasId: string, expected: AgentSession | null | undefined,
  pending: PendingSelection | undefined, draft: Draft, options: SendOptions,
  delivery: 'turn' | 'message', saving: Promise<string | undefined>,
): Promise<Destination | undefined> {
  if (signal.aborted || pending?.sending) return;
  if (pending) pending.sending = true;
  const revision = await saving;
  if (!revision || signal.aborted) return;
  if (options.resumeRevision && options.resumeRevision !== revision) {
    const { pushToast, locale } = store.getState();
    pushToast(locale === 'zh-CN' ? '画布已改变，请确认后重新发送。' : 'Canvas changed. Review it before resending.', 'warning');
    return;
  }
  const session = pending ? await pending.result : expected;
  if (pending && !session) return;
  const key = canvasKey(projectId, canvasId);
  const latest = pendingSelections.get(key);
  if (signal.aborted || (latest && latest !== pending)) return;
  const state = store.getState();
  // A send already bound to a canvas and session can finish after a tab
  // switch. Never create a session or show setup on the wrong tab.
  const onTarget = state.activeProjectId === projectId && state.activeCanvasId === canvasId;
  if (!onTarget && (!expected || pending || options.resumeRevision)) return;
  const live = activeCanvasSession(state, projectId, canvasId);
  if (live?.id !== session?.id || (expected && expected.id !== live?.id)) return;
  const target = pending?.target ?? expected;
  if ((pending?.sessionId && pending.sessionId !== live?.id) ||
      (target && (live?.agentId !== target.agentId || live.modelId !== target.modelId))) {
    agentNotice(store, 'model');
    return;
  }

  const destination = agentDestination(state, live, pending ? undefined : options.implicitModelId, options.launchAgentId);
  const { agentId, modelId } = destination;
  if (destination.setup) {
    if (!onTarget) return;
    // Only a bound model survives setup. Resolve preview IDs against the refreshed catalog.
    const { agentId: _agent, modelId: _model, canvasId: _canvas, ...turn } = draft;
    openAgentSetup(store, setupSignal, {
      originScope: live?.accountOwner ?? agentDraftScope(state.accountStatus),
      kind: 'agent-message', projectId, canvasId, sessionId: live?.id, originSessionId: live?.id, revision, delivery,
      draft: { ...turn, mode: draft.mode ?? live?.mode, reasoning: pending ? live?.reasoning : draft.reasoning },
      agentId, onAccepted: options.onSetupAccepted, ...(modelId ? { modelId } : {}),
    });
    return;
  }
  const explicit = draft.explicitSettings;
  if (!modelId || (draft.agentId && draft.agentId !== agentId) || (draft.modelId && draft.modelId !== modelId) ||
      (explicit?.agentId && explicit.agentId !== agentId) || (explicit?.modelId && explicit.modelId !== modelId)) {
    const signIn = state.accountStatus?.signedIn === false && live?.modelId?.startsWith('opendesign:');
    agentNotice(store, signIn ? 'auth' : 'model');
    return;
  }
  if (live) return { session: live, modelId, revision };

  const created = await state.createSession(projectId, {
    canvasId, agentId, modelId, mode: draft.mode, permissionMode: draft.permissionMode,
    reasoning: draft.reasoning ?? state.userSettings.defaultAgent?.reasoning,
  });
  const now = store.getState();
  if (signal.aborted || now.activeSessionId[key] !== created.id || pendingSelections.has(key)) return;
  if (options.resumeRevision && (now.activeProjectId !== projectId || now.activeCanvasId !== canvasId)) return;
  if (created.agentId !== agentId || created.modelId !== modelId || created.canvasId !== canvasId) {
    agentNotice(store, 'model');
    return;
  }
  return { session: created, modelId, revision };
}

export async function sendMessage(
  context: AgentContext, projectId: string, targetCanvasId: string,
  expected: AgentSession | undefined, pending: PendingSelection | undefined, draft: Draft,
  delivery: 'turn' | 'message', options: SendOptions, saving: Promise<string | undefined>,
) {
  const { store, bumpSessionLoadSeq, staleSessionResponse, blockingAgentSessions, refreshRemoteCanvas } = context;
  const { getState: get, setState: set } = store;
  // A picker PATCH and submit can share one click tick. Only the actual
  // picker target counts as an explicit choice, never an implicit default.
  if (pending) {
    const { agentId, modelId } = pending.target;
    draft = { ...draft, agentId, modelId, explicitSettings: { ...draft.explicitSettings, agentId, modelId } };
  }
  let sessionId = expected?.id;
  const reject = () => {
    // Stage3D owns its own input through setup and retry. Its generated
    // instruction must never be restored into the separate Agent composer.
    if (context.signal.aborted || (delivery === 'message' && (options.onSetupAccepted || options.resumeRevision))) return false;
    const key = agentDraftKey(projectId, targetCanvasId, sessionId);
    set(state => ({ rejectedTurns: { ...state.rejectedTurns, [key]: draft } }));
    return false;
  };
  const { userSettings } = get();
  const input = !expected && !pending
    ? { permissionMode: userSettings.permissionMode, reasoning: userSettings.defaultAgent?.reasoning, ...draft }
    : draft;
  let target;
  try {
    target = await prepareAgentSend(context, projectId, targetCanvasId, expected, pending, input, options, delivery, saving);
  } catch (err) {
    if (!context.signal.aborted) get().pushToast(err instanceof Error ? err.message : 'Session creation failed', 'error');
    return reject();
  }
  if (!target || context.signal.aborted) return reject();
  const { session, modelId } = target;
  sessionId = session.id;
  const payload = {
    ...input, agentId: session.agentId, modelId,
    ...(pending ? { reasoning: session.reasoning } : {}),
  };
  const now = new Date().toISOString();
  const tempUserId = `msg-u-${Date.now()}`;
  const tempAssistantId = `msg-a-${Date.now() + 1}`;

  if (delivery === 'message') set((state) => {
    const list = state.sessions[projectId] ?? [];
    const updated = list.map((s) => {
      if (s.id !== sessionId) return s;
      return {
        ...s,
        agentId: payload.agentId ?? s.agentId,
        modelId: payload.modelId ?? s.modelId,
        mode: payload.mode ?? s.mode,
        messages: [
          ...s.messages,
          {
            id: tempUserId,
            role: 'user' as const,
            content: payload.content,
            createdAt: now,
            mentions: payload.mentions,
            attachments: payload.attachments,
          },
          {
            id: tempAssistantId,
            role: 'assistant' as const,
            content: '',
            createdAt: now,
            agentId: payload.agentId ?? s.agentId,
            modelId: payload.modelId ?? s.modelId,
            streaming: true,
            toolCalls: [],
          },
        ],
      };
    });
    return { sessions: { ...state.sessions, [projectId]: updated } };
  });

  const invalidateLoads = (canvasId: string) => {
    bumpSessionLoadSeq(canvasKey(projectId, canvasId));
    bumpSessionLoadSeq('project:' + projectId);
  };
  invalidateLoads(targetCanvasId);
  if (delivery === 'message') {
    blockingAgentSessions.set(sessionId, (blockingAgentSessions.get(sessionId) ?? 0) + 1);
  }
  try {
    const before = get().sessions[projectId]?.find(item => item.id === sessionId);
    const body = {
      ...payload, expectedRevision: target.revision,
      ...(get().standalone && get().accountStatus?.accountScope ? { expectedAccountScope: get().accountStatus?.accountScope } : {}),
    };
    const res = delivery === 'turn'
      ? await api.startAgentTurn(projectId, sessionId, body)
      : await api.sendAgentMessage(projectId, sessionId, body, body.stagePrompt ? options.onSetupAccepted : undefined);
    if (context.signal.aborted) return false;
    if (res.session) {
      const session = res.session;
      invalidateLoads(session.canvasId?.trim() || targetCanvasId);
      const projectName = get().projects.find((p) => p.id === projectId)?.name;
      set((state) => {
        const list = state.sessions[projectId] ?? [];
        if (staleSessionResponse(list.find((s) => s.id === session.id), session, before)) return {};
        return {
          sessions: { ...state.sessions, [projectId]: upsertSessionInList(list, session) },
          agentTasks: sortTasksDesc([
            summarizeAgentSession(session, projectName),
            ...state.agentTasks.filter((t) => t.id !== session.id),
          ]),
        };
      });
    }
    if (delivery === 'turn') {
      // A home retry rebuilds the payload. Only retire the exact rejected
      // submission, never a later draft with identical content.
      const key = agentDraftKey(projectId, targetCanvasId, sessionId);
      if (options.retryOf && get().rejectedTurns[key] === options.retryOf) {
        const remaining = { ...get().rejectedTurns };
        delete remaining[key];
        set({ rejectedTurns: remaining });
      }
      return true;
    }
    refreshRemoteCanvas(projectId, targetCanvasId);
    void get().refreshProjectAssets(projectId);
  } catch (err) {
    if (context.signal.aborted) return false;
    // Discovery may have replaced the startup catalog while the picker was open.
    // Read its cached result without re-running probes or replaying the user's turn.
    const code = err instanceof ApiError && (err.status === 400 || err.status === 409)
      ? (err.body as { code?: string } | undefined)?.code?.toLowerCase() : undefined;
    const stale = code === 'stale_agent_selection' || code === 'canvas_revision_conflict';
    const unsaved = code === 'agent_turn_not_saved';
    const providerMismatch = code === 'session_provider_mismatch';
    const rejected = stale || unsaved || providerMismatch || code === 'agent_settings_conflict' || code === 'session_canvas_mismatch';
    if (providerMismatch) void get().loadSessions(projectId, targetCanvasId);
    if (stale) refreshRemoteCanvas(projectId, targetCanvasId);
    if (!rejected && payload.agentId && payload.agentId !== 'opentv-native') void get().refreshAgents();
    const msg = providerMismatch ? getTranslations(get().locale).agentFeedback.model : unsaved
      ? (get().locale === 'zh-CN' ? '无法读取画布或保存消息。已保留草稿，请检查项目后重试。' : 'Could not load the canvas or save your message. Draft retained. Check the project before retrying.')
      : stale
        ? (get().locale === 'zh-CN' ? '画布已改变。请核对最新内容与选中节点后重新发送。' : 'Canvas changed. Review the canvas and selection before resending.')
        : err instanceof Error ? err.message : 'Agent request failed';
    const billing = linkBilling(err);
    if (billing) {
      await get().loadSessions(projectId);
      if (showsBillingCard(get(), projectId, sessionId)) return reject();
    }
    get().pushToast(msg, 'error', billing);
    if (delivery === 'turn') return reject();
    set((state) => {
      const list = state.sessions[projectId] ?? [];
      const updated = list.map((s) => {
        if (s.id !== sessionId) return s;
        if (rejected) {
          return { ...s, messages: s.messages.filter((m) => m.id !== tempUserId && m.id !== tempAssistantId) };
        }
        return {
          ...s,
          messages: s.messages.map((m) =>
            m.id === tempAssistantId
              ? { ...m, streaming: false, content: m.content || formatUserError(msg, get().locale, { context: 'agent' }) }
              : m,
          ),
        };
      });
      return { sessions: { ...state.sessions, [projectId]: updated } };
    });
    return reject();
  } finally {
    if (delivery === 'message') {
      const remaining = (blockingAgentSessions.get(sessionId) ?? 1) - 1;
      if (remaining <= 0) blockingAgentSessions.delete(sessionId);
      else blockingAgentSessions.set(sessionId, remaining);
    }
  }
  return true;
}

// The settings page replaces the modal. Only offer explicit continuation
// when the user returns to the originating canvas after configuring BYOK.
function openAgentSetup(
  store: StoreApi<AppState>,
  signal: AbortSignal,
  pendingAction: Omit<Extract<ProviderSetupPendingAction, { kind: 'agent-message' }>, 'rememberSession'>,
) {
  // The continuation outlives the mounted modal, including after a rejected turn.
  let modal = { kind: 'provider-setup', pendingAction: { ...pendingAction, rememberSession } } as const;
  function rememberSession(sessionId: string) {
    if (store.getState().modal !== modal || modal.pendingAction.sessionId === sessionId) return;
    modal = { ...modal, pendingAction: { ...modal.pendingAction, sessionId } };
    store.setState({ modal });
  }
  store.setState({ modal });
  const unsubscribe = store.subscribe((state, previous) => {
    if (state.modal === modal || state.route === 'settings') return;
    if (previous.route === 'settings' && state.route === 'workspace' &&
        state.activeProjectId === pendingAction.projectId && state.activeCanvasId === pendingAction.canvasId) {
      store.setState({ modal });
      return;
    }
    cleanup();
  });
  function cleanup() {
    unsubscribe();
    signal.removeEventListener('abort', cleanup);
  }
  signal.addEventListener('abort', cleanup, { once: true });
}
