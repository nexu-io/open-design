// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import { PILOT_AGENT_ID, PILOT_RUNTIME_ID } from '../../../shared/agent-runtimes';
import { SUPER_AGENT_API, type SuperAgentChat } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { bindChatAccount } from '../motion/chatOwner';
import { queueSuperAgentHandoff } from '../motion/superAgentHandoff';
import { ensureLocaleLoaded } from '../i18n/messages';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { clearSuperAgentCache } from './superAgentClient';
import { SuperAgentWorkspace } from './SuperAgentWorkspace';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class MockEventSource {
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

const CHAT_ID = '11111111-1111-4111-8111-111111111111';

const CLOUD_MODELS = [
  { id: 'provider/a', label: 'Model A', default: true },
  { id: 'provider/b', label: 'Model B' },
  { id: 'provider/c', label: 'Model C' },
];

const emptyResources = {
  counts: {
    assets: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0,
    skills: 0, designSkills: 0, designProjects: 0, motionProjects: 0, mediaProvidersAvailable: 0,
    workflows: 0, models: 0, games: 0,
  },
  items: [],
  generatedAt: 1,
};

let container: HTMLDivElement;
let root: Root;
let originalFetch: typeof fetch;
let originalEventSource: typeof EventSource | undefined;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  originalFetch = globalThis.fetch;
  originalEventSource = globalThis.EventSource;
  (globalThis as { EventSource?: unknown }).EventSource = MockEventSource;
  clearSuperAgentCache();
});

afterEach(() => {
  bindChatAccount(null);
  act(() => {
    root.unmount();
  });
  container.remove();
  document.body.innerHTML = '';
  globalThis.fetch = originalFetch;
  (globalThis as { EventSource?: unknown }).EventSource = originalEventSource;
  setCachedCloudDisklessMode(null);
  clearSuperAgentCache();
  vi.restoreAllMocks();
});

function makeCloudChat(overrides: Partial<SuperAgentChat> = {}): SuperAgentChat {
  return {
    id: CHAT_ID,
    title: 'Cloud Game',
    runtimeId: PILOT_RUNTIME_ID,
    engine: PILOT_AGENT_ID,
    model: 'provider/a',
    threadId: 'pilot-session-1',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'running',
    messages: [
      { id: 'u1', role: 'user', text: 'Build a puzzle game', createdAt: 1001, status: 'completed' },
      { id: 'a1', role: 'assistant', text: 'Working on it...', createdAt: 1002, status: 'streaming' },
    ],
    artifacts: [],
    approvals: [],
    ...overrides,
  };
}

async function mountCloudWorkspace(options: {
  chat: SuperAgentChat;
  locale?: 'en' | 'zh-CN';
  onSwitchModel?: (body: { model: string; requestId?: string }) => Promise<Response> | Response;
  onTurn?: (body: unknown) => Promise<Response> | Response;
}) {
  if (options.locale && options.locale !== 'en') {
    await ensureLocaleLoaded(options.locale);
  }
  setCachedCloudDisklessMode(true);
  const savedPreferences = vi.fn();
  let runtimeFetches = 0;
  const pilotAgent = {
    id: PILOT_AGENT_ID,
    label: 'Cloud',
    bin: PILOT_AGENT_ID,
    icon: 'cloud',
    installed: true,
    auth: 'signed-in',
    models: CLOUD_MODELS,
  };

  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.startsWith('/cloud-api/games')) return Response.json({ games: [], counts: {}, total: 0, nextOffset: null });
    if (url.startsWith('/cloud-api/settings/agents')) return Response.json({ agents: [pilotAgent] });
    if (url.startsWith('/cloud-api/agent-runtimes')) {
      runtimeFetches += 1;
      return Response.json({
        deploymentMode: 'cloud',
        publicOrigin: 'https://opengame.invalid',
        localDirectAvailable: false,
        defaultRuntimeId: PILOT_RUNTIME_ID,
        runtimes: [{
          id: PILOT_RUNTIME_ID,
          kind: 'remote-service',
          name: 'Cloud',
          status: 'online',
          agents: [pilotAgent],
          runnableAgentIds: [PILOT_AGENT_ID],
        }],
        tokens: [],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) return Response.json(emptyResources);
    if (url === `${SUPER_AGENT_API}/preferences`) {
      if (method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}'));
        savedPreferences(body);
        return Response.json({ preferences: { autoMultimodalGeneration: true, ...body } });
      }
      return Response.json({ preferences: { autoMultimodalGeneration: true, cloudModel: options.chat.model } });
    }
    if (url === `${SUPER_AGENT_API}/chats`) return Response.json({ conversations: [] });
    if (url === `${SUPER_AGENT_API}/chats/${options.chat.id}` && method === 'GET') {
      return Response.json({ conversation: options.chat });
    }
    if (url === `${SUPER_AGENT_API}/chats/${options.chat.id}/model` && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as { model: string; requestId?: string };
      if (options.onSwitchModel) return await options.onSwitchModel(body);
      return Response.json({
        conversation: { ...options.chat, model: body.model, updatedAt: options.chat.updatedAt + 10 },
      });
    }
    if (url === `${SUPER_AGENT_API}/chats/${options.chat.id}/turn` && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      if (options.onTurn) return await options.onTurn(body);
      return Response.json({ conversation: { ...options.chat, state: 'running', updatedAt: options.chat.updatedAt + 10 } });
    }
    if (url.startsWith(apiUrl('account/summary'))) {
      return Response.json({ authenticated: true, user: { id: 'first' }, activeWorkspace: { id: 'shared' } });
    }
    if (url === '/motion-api/settings/account' || url === '/cloud-api/settings/account') {
      return Response.json({ state: 'signed-in' });
    }
    return Response.json({});
  });

  await act(async () => {
    root.render(
      <I18nProvider initialLocale={options.locale ?? 'en'}>
        <SuperAgentWorkspace
          active
          chatId={options.chat.id}
          requestedMode="game"
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });

  const trigger = () => container.querySelector<HTMLButtonElement>('.om-sa-composer .om-sa-model-trigger')
    ?? container.querySelector<HTMLButtonElement>('.om-sa-model-trigger');
  const triggerName = () => trigger()?.querySelector('.om-sa-model-trigger-name')?.textContent;

  await vi.waitFor(() => {
    expect(triggerName()).toBe('Model A');
  });

  return {
    trigger,
    triggerName,
    savedPreferences,
    runtimeFetches: () => runtimeFetches,
  };
}

async function pickModelOption(triggerButton: HTMLButtonElement, label: string) {
  await act(async () => {
    triggerButton.click();
  });
  const option = await vi.waitFor(() => {
    const found = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')]
      .find(item => item.textContent?.includes(label));
    expect(found).toBeTruthy();
    return found!;
  });
  await act(async () => {
    option.click();
  });
}

it('enables switching cloud models on an active conversation with a threadId and posts to /chats/:id/model', async () => {
  const requests: { model: string; requestId?: string }[] = [];
  const chat = makeCloudChat({ state: 'running', threadId: 'pilot-session-1', model: 'provider/a' });
  const { trigger, triggerName, savedPreferences } = await mountCloudWorkspace({
    chat,
    onSwitchModel: body => {
      requests.push(body);
      return Response.json({
        conversation: { ...chat, model: body.model, updatedAt: chat.updatedAt + 100 },
      });
    },
  });

  const button = trigger()!;
  expect(button.disabled).toBe(false);
  expect(button.title).not.toContain('Start a new conversation');

  await pickModelOption(button, 'Model B');

  await vi.waitFor(() => {
    expect(requests).toEqual([{ model: 'provider/b' }]);
  });
  await vi.waitFor(() => {
    expect(triggerName()).toBe('Model B');
  });
  await vi.waitFor(() => {
    expect(savedPreferences).toHaveBeenCalledWith({ cloudModel: 'provider/b' });
  });
});

it('reverts the picker and displays a translated error toast when mid-turn switch fails with 403 or 400', async () => {
  const chat = makeCloudChat({ state: 'running', threadId: 'pilot-session-1', model: 'provider/a' });
  let mode: 'entitled' | 'unavailable' | 'network' = 'entitled';
  const { trigger, triggerName, savedPreferences, runtimeFetches } = await mountCloudWorkspace({
    chat,
    locale: 'zh-CN',
    onSwitchModel: () => {
      if (mode === 'entitled') {
        return Response.json(
          {
            code: 'MODEL_NOT_ENTITLED',
            error: 'Your plan does not include the selected cloud model. Choose another model or upgrade your plan.',
          },
          { status: 403 },
        );
      }
      if (mode === 'unavailable') {
        return Response.json(
          {
            code: 'MODEL_UNAVAILABLE',
            error: 'The selected cloud model is unavailable. Choose another model.',
          },
          { status: 400 },
        );
      }
      return Promise.reject(new Error('Could not reach the cloud Agent. Try again.'));
    },
  });

  // 1. 403 MODEL_NOT_ENTITLED -> reverts to Model A, does not save preference, shows zh-CN toast.
  await pickModelOption(trigger()!, 'Model B');
  await vi.waitFor(() => {
    expect(triggerName()).toBe('Model A');
  });
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain('你的套餐不包含所选的云端模型，请换一个模型或升级套餐。');
  });
  expect(savedPreferences).not.toHaveBeenCalled();

  // 2. 400 MODEL_UNAVAILABLE -> reverts to Model A, refreshes runtimes, shows zh-CN toast.
  mode = 'unavailable';
  const beforeRefresh = runtimeFetches();
  await pickModelOption(trigger()!, 'Model C');
  await vi.waitFor(() => {
    expect(triggerName()).toBe('Model A');
  });
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain('所选的云端模型不可用，请换一个模型。');
  });
  await vi.waitFor(() => {
    expect(runtimeFetches()).toBeGreaterThan(beforeRefresh);
  });
  expect(savedPreferences).not.toHaveBeenCalled();

  // 3. Network error -> reverts to Model A and shows zh-CN toast.
  mode = 'network';
  await pickModelOption(trigger()!, 'Model B');
  await vi.waitFor(() => {
    expect(triggerName()).toBe('Model A');
  });
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain('连不上云端 Agent，请重试。');
  });
  expect(savedPreferences).not.toHaveBeenCalled();
});

it('keeps the cloud picker disabled during the sending moment and keeps non-Pilot runtimes disabled while busy', async () => {
  let resolveTurn!: (response: Response) => void;
  const idleChat = makeCloudChat({ state: 'idle', threadId: 'pilot-session-1', model: 'provider/a' });
  const { trigger } = await mountCloudWorkspace({
    chat: idleChat,
    onTurn: () => new Promise<Response>(resolve => { resolveTurn = resolve; }),
  });

  const editor = container.querySelector<HTMLElement>('.om-sa-composer [contenteditable="true"]')!;
  await act(async () => {
    editor.focus();
    editor.textContent = 'Add enemies';
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'Add enemies' }));
  });
  const sendButton = container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
  await act(async () => {
    sendButton.click();
  });

  // While /turn is in flight (`sending === true`), picker is disabled.
  await vi.waitFor(() => {
    expect(trigger()!.disabled).toBe(true);
  });

  await act(async () => {
    resolveTurn(Response.json({
      conversation: { ...idleChat, state: 'running', updatedAt: idleChat.updatedAt + 20 },
    }));
  });

  // Once sending finishes and the cloud turn is running (`busy === true`), picker is clickable again.
  await vi.waitFor(() => {
    expect(trigger()!.disabled).toBe(false);
  });

  // Unmount cloud workspace and mount a local runtime with a running chat: non-Pilot stays disabled while busy.
  act(() => {
    root.unmount();
  });
  container.innerHTML = '';
  root = createRoot(container);
  setCachedCloudDisklessMode(false);
  clearSuperAgentCache();

  const localChat: SuperAgentChat = {
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Local Game',
    runtimeId: 'local',
    engine: 'codex',
    model: 'gpt-5',
    permissionMode: 'auto',
    createdAt: 1000,
    updatedAt: 2000,
    state: 'running',
    messages: [
      { id: 'lu1', role: 'user', text: 'Build local game', createdAt: 1001, status: 'completed' },
    ],
    artifacts: [],
    approvals: [],
  };
  const localAgent = {
    id: 'codex',
    label: 'Codex',
    bin: 'codex',
    icon: 'codex',
    installed: true,
    auth: 'signed-in',
    models: [{ id: 'gpt-5', label: 'GPT-5' }],
  };
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/motion-api/settings/agents') || url.startsWith('/cloud-api/settings/agents')) {
      return Response.json({ agents: [localAgent] });
    }
    if (url.startsWith('/motion-api/agent-runtimes') || url.startsWith('/cloud-api/agent-runtimes')) {
      return Response.json({
        deploymentMode: 'local',
        publicOrigin: 'http://127.0.0.1:4173',
        localDirectAvailable: true,
        defaultRuntimeId: 'local',
        runtimes: [{
          id: 'local',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [localAgent],
          runnableAgentIds: ['codex'],
        }],
        tokens: [],
      });
    }
    if (url.includes('/resources')) return Response.json(emptyResources);
    if (url.endsWith('/chats')) return Response.json({ conversations: [] });
    if (url.endsWith(`/chats/${localChat.id}`)) return Response.json({ conversation: localChat });
    return Response.json({});
  });

  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <SuperAgentWorkspace
          active
          chatId={localChat.id}
          requestedMode="game"
          onChatIdChange={vi.fn()}
          onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()}
          onOpenAsset={vi.fn()}
          onOpenBrandKit={vi.fn()}
          onOpenAgentSettings={vi.fn()}
          onOpenMcp={vi.fn()}
        />
      </I18nProvider>,
    );
  });

  await vi.waitFor(() => {
    const localTrigger = container.querySelector<HTMLButtonElement>('.om-sa-composer .om-sa-model-trigger')
      ?? container.querySelector<HTMLButtonElement>('.om-sa-model-trigger');
    expect(localTrigger).toBeTruthy();
    expect(localTrigger!.disabled).toBe(true);
  });
});

const retryText = 'Build a puzzle game';
const continueText = 'Continue from where you stopped and finish the task.';
const switchButton = 'Switch to Model B & retry';

it.each([
  ['unavailable model', switchButton, false, retryText],
  ['unavailable model after progress', switchButton, true, continueText],
  ['failed first turn', 'Retry', false, retryText],
  ['partial turn', 'Retry', true, continueText],
  ['continue', 'Continue', true, continueText],
  ['auth retry', 'Retry', false, retryText],
  ['existing chat handoff', null, false, retryText],
] as const)('keeps the submitting account and workspace for %s', async (scenario, label, progress, text) => {
  const chat = makeCloudChat({
    state: 'failed',
    error: 'The cloud Agent could not finish this message. Try again.',
    errorCode: scenario === 'auth retry' ? 'AUTH_ERROR' : scenario === 'continue' ? undefined : 'MODEL_ERROR',
    messages: [{ id: 'u1', role: 'user', text: retryText, createdAt: 1 }],
  });
  if (label === switchButton) {
    chat.error = 'The selected cloud model is unavailable. Choose another model.';
    chat.pilotFailure = { code: 'model_unavailable', canContinue: false, guidance: 'choose_model' };
  }
  if (progress) chat.messages.push({ id: 'a1', role: 'assistant', text: 'Scaffolded index.html', createdAt: 2 });
  if (!label) Object.assign(chat, { state: 'idle', error: undefined, errorCode: undefined, threadId: undefined });
  await mountCloudWorkspace({ chat });
  const button = label && await vi.waitFor(() => {
    const action = [...container.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
    expect(action).toBeDefined();
    return action!;
  });
  bindChatAccount({ state: 'signed-in', userId: 'first', activeWorkspace: { id: 'shared' } } as Parameters<typeof bindChatAccount>[0]);
  await act(async () => {
    if (button) button.click();
    else queueSuperAgentHandoff({ prompt: text, autoSend: true, newChat: false, existingChatId: CHAT_ID });
    bindChatAccount({ state: 'signed-in', userId: 'second', activeWorkspace: { id: 'next' } } as Parameters<typeof bindChatAccount>[0]);
  });
  await vi.waitFor(() => {
    const turns = vi.mocked(globalThis.fetch).mock.calls.filter(([url, init]) =>
      String(url) === `${SUPER_AGENT_API}/chats/${CHAT_ID}/turn` && init?.method === 'POST');
    expect(turns).toHaveLength(1);
    const init = turns[0]![1]!;
    const headers = new Headers(init.headers);
    expect(headers.get('x-studio-draft-user-id')).toBe('first');
    expect(headers.get('x-studio-draft-workspace-id')).toBe('shared');
    const body = JSON.parse(String(init.body));
    expect(body.text).toBe(text);
    if (label === switchButton) expect(body.model).toBe('provider/b');
    if (scenario === 'failed first turn' || scenario === 'partial turn') expect(body.model).toBe('provider/a');
    if (!label) expect(body.followUpBehavior).toBe('queue');
  });
});

it.each([
  { failure: 'limited', progress: false },
  { failure: 'limited', progress: true },
  { failure: 'unavailable', progress: false },
  { failure: 'unavailable', progress: true },
  { failure: 'quota', progress: false },
])('recovers a $failure turn with progress=$progress through the workspace', async ({ failure, progress }) => {
  const unavailable = failure === 'unavailable';
  const quota = failure === 'quota';
  const chat = makeCloudChat({
    state: 'failed',
    ...(unavailable
      ? { error: 'The selected cloud model is unavailable. Choose another model.', pilotFailure: { code: 'model_unavailable', guidance: 'choose_model', canContinue: false } as const }
      : { errorCode: 'RATE_LIMITED' as const, error: quota ? 'HTTP 402 quota_exceeded' : 'Upstream model rate_limited' }),
    messages: [
      { id: 'u1', role: 'user', text: 'Build a puzzle game', mode: 'game', createdAt: 1001 },
      ...(progress ? [{ id: 'a1', role: 'assistant' as const, text: 'Created the board.', createdAt: 1002 }] : []),
    ],
  });
  const onTurn = vi.fn(() => Response.json({ conversation: { ...chat, state: 'running', updatedAt: 3000 } }));
  const onSwitchModel = vi.fn();
  await mountCloudWorkspace({ chat, onTurn, onSwitchModel });
  const selector = quota ? '[data-kind="top_up"]' : unavailable ? '[data-kind="choose_model"]' : '.om-sa-error-card';
  const card = await vi.waitFor(() => {
    const element = container.querySelector<HTMLElement>(selector);
    expect(element, container.textContent?.slice(-400)).toBeTruthy();
    return element!;
  }, { timeout: 5000 });
  expect(onTurn).not.toHaveBeenCalled();
  expect(onSwitchModel).not.toHaveBeenCalled();
  if (quota) {
    expect(card.querySelector('[data-cta="top_up_credits"]')).toBeTruthy();
    expect(container.querySelector('.om-sa-continue-btn')).toBeNull();
    return;
  }
  const buttons = card.querySelectorAll('button');
  expect(buttons).toHaveLength(1);
  expect(buttons[0]!.textContent).toBe(unavailable ? 'Switch to Model B & retry' : 'Retry');
  await act(async () => buttons[0]!.click());
  await vi.waitFor(() => expect(onTurn).toHaveBeenCalledOnce());
  expect(onTurn).toHaveBeenCalledWith(expect.objectContaining({
    text: progress ? 'Continue from where you stopped and finish the task.' : 'Build a puzzle game',
    model: unavailable ? 'provider/b' : 'provider/a',
    ...(progress ? {} : { mode: 'game' }),
  }));
  expect(onSwitchModel).not.toHaveBeenCalled();
});
