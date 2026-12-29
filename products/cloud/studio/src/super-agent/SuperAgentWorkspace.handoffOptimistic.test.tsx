// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { consumeSuperAgentHandoff, queueSuperAgentHandoff } from '../motion/superAgentHandoff';
import { readWorkspacePage, shouldDeferSuperAgentHandoffAnnounce } from '../motion/workspacePageRouting';
import { resetAgentRuntimesCacheForTest } from '../motion/useAgentRuntimes';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { clearSuperAgentCache } from './superAgentClient';
import { resetLaunchHostAgentForTests } from './launchHost';
import { loadExecutionTimelineComponent } from './executionTimelinePreload';
import * as accounts from '../motion/AccountSettings';
import * as handoff from './landingHomeHandoff';
import { SuperAgentWorkspace } from './SuperAgentWorkspace';

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeChat(overrides: Partial<SuperAgentChat> & { id: string; title: string }): SuperAgentChat {
  return {
    engine: 'pilot',
    model: 'deepseek/deepseek-v4',
    runtimeId: 'service:pilot',
    permissionMode: 'auto',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    state: 'idle',
    messages: [],
    artifacts: [],
    approvals: [],
    ...overrides,
  };
}

function createHarness(options?: {
  cloud?: boolean;
  delayRuntimes?: boolean;
  delayCreate?: boolean;
  delayCompanionLookup?: boolean;
  noLocalAgents?: boolean;
  existingChats?: Record<string, SuperAgentChat>;
}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  clearSuperAgentCache();
  resetAgentRuntimesCacheForTest();
  resetLaunchHostAgentForTests();
  consumeSuperAgentHandoff();
  const cloud = options?.cloud ?? true;
  setCachedCloudDisklessMode(cloud);
  setCloudAuthHint(cloud ? 'authenticated' : null);

  const runtimesGate = options?.delayRuntimes ? deferred<void>() : null;
  const createDeferred = options?.delayCreate ? deferred<Response>() : null;
  const companionLookupDeferred = options?.delayCompanionLookup ? deferred<Response>() : null;
  const createBodies: unknown[] = [];

  const pilotRuntimeResponse = () =>
    Response.json({
      defaultRuntimeId: 'service:pilot',
      localDirectAvailable: !cloud,
      runtimes: [
        {
          id: 'service:pilot',
          name: 'OpenDesign Cloud',
          kind: 'remote-service',
          status: 'online',
          runnableAgentIds: ['pilot'],
          agents: [
            {
              id: 'pilot',
              label: 'Pilot',
              installed: true,
              auth: 'authenticated',
              models: [
                { id: 'deepseek/deepseek-v4', label: 'DeepSeek V4', default: true },
                { id: 'provider/chosen', label: 'Chosen' },
              ],
            },
          ],
        },
      ],
    });

  const localAgentsResponse = () =>
    Response.json({
      default: options?.noLocalAgents ? null : { agent: 'antigravity', model: 'default', reasoning: 'default' },
      agents: options?.noLocalAgents
        ? [{ id: 'antigravity', label: 'Antigravity', installed: false, auth: 'signed-out', models: [] }]
        : [{ id: 'antigravity', label: 'Antigravity', installed: true, auth: 'authenticated', models: [{ id: 'default', label: 'Default', default: true }] }],
    });

  const createdChatsById = new Map<string, SuperAgentChat>();
  const createdChat = (body: Record<string, unknown>): SuperAgentChat => {
    const turn = (body.turn ?? {}) as Record<string, unknown>;
    const chat = makeChat({
      id: 'chat-created-1',
      title: typeof body.title === 'string' ? body.title : 'Created task',
      state: 'running',
      messages: [
        {
          id: 'msg-user-1',
          role: 'user',
          text: typeof turn.text === 'string' ? turn.text : '',
          createdAt: Date.now(),
          ...(Array.isArray(turn.attachments) && turn.attachments.length
            ? { attachments: turn.attachments as SuperAgentChat['messages'][number]['attachments'] }
            : {}),
          ...(Array.isArray(turn.contextTags) && turn.contextTags.length
            ? { contextTags: turn.contextTags as SuperAgentChat['messages'][number]['contextTags'] }
            : {}),
        },
      ],
    });
    createdChatsById.set(chat.id, chat);
    return chat;
  };

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), location.href);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.pathname.endsWith('/agent-runtimes') || url.pathname.endsWith('/settings/runtimes')) {
        if (!cloud) {
          return Response.json({
            defaultRuntimeId: null,
            localDirectAvailable: true,
            runtimes: [
              {
                id: 'local:direct',
                name: 'Local',
                kind: 'local-direct',
                status: 'online',
                runnableAgentIds: options?.noLocalAgents ? [] : ['antigravity'],
                agents: [],
              },
            ],
          });
        }
        if (runtimesGate) {
          await runtimesGate.promise;
        }
        return pilotRuntimeResponse();
      }
      if (url.pathname.endsWith('/settings/agents')) {
        return localAgentsResponse();
      }
      if (url.pathname.endsWith('/super-agent/chats') && method === 'POST') {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        createBodies.push(body);
        if (createDeferred) return createDeferred.promise;
        return Response.json({ conversation: createdChat(body), turnStarted: true });
      }
      const chatPrefix = '/super-agent/chats/';
      if (url.pathname.includes(chatPrefix) && method === 'GET') {
        const id = decodeURIComponent(url.pathname.slice(url.pathname.indexOf(chatPrefix) + chatPrefix.length));
        const found = createdChatsById.get(id) ?? options?.existingChats?.[id];
        if (found) return Response.json({ conversation: found });
        return new Response('Not found', { status: 404 });
      }
      if (url.pathname.endsWith('/super-agent/chats') && method === 'GET') {
        if (companionLookupDeferred && url.searchParams.get('gameId')) {
          return companionLookupDeferred.promise;
        }
        return Response.json({
          conversations: Object.values(options?.existingChats ?? {}).map(c => ({
            id: c.id,
            title: c.title,
            engine: c.engine,
            model: c.model,
            state: c.state,
            createdAt: c.createdAt,
            updatedAt: c.updatedAt,
            messageCount: c.messages.length,
            artifactCount: c.artifacts.length,
          })),
          externalTasks: [],
        });
      }
      if (
        url.pathname.endsWith('/design/templates')
        || url.pathname.endsWith('/design/design-systems')
        || url.pathname.endsWith('/design/projects')
      ) {
        return Response.json([]);
      }
      if (url.pathname.endsWith('/resources')) {
        return Response.json({ items: [], counts: { all: 0 } });
      }
      if (url.pathname.endsWith('/games')) {
        return Response.json({ games: [], counts: { all: 0 }, total: 0, nextOffset: null });
      }
      return Response.json({});
    }),
  );

  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const onChatIdChange = vi.fn();

  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
    consumeSuperAgentHandoff();
    setCloudFeatureOverridesForTest(null);
    setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
    clearSuperAgentCache();
    resetAgentRuntimesCacheForTest();
    resetLaunchHostAgentForTests();
    vi.unstubAllGlobals();
  });

  const render = async (props: {
    active?: boolean;
    handoffDeferred?: boolean;
    chatId?: string | null;
    requestedMode?: 'game' | 'motion' | 'design' | 'tv' | null;
    requestedDesignModule?: 'prototype' | 'deck' | 'document' | null;
    requestedDesignProjectId?: string | null;
    requestedTvCanvas?: { kind?: 'canvas' | 'interactive'; projectId: string; canvasId?: string; workspaceId?: string } | null;
    onChatIdChangeOverride?: (id: string | null, replace?: boolean, mode?: 'game' | 'motion' | 'design' | 'tv' | 'coding' | null) => void;
  } = {}) => {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active={props.active ?? true}
            handoffDeferred={props.handoffDeferred ?? false}
            chatId={props.chatId ?? null}
            requestedMode={props.requestedMode ?? null}
            requestedDesignModule={props.requestedDesignModule ?? null}
            requestedDesignProjectId={props.requestedDesignProjectId ?? null}
            requestedTvCanvas={props.requestedTvCanvas ?? null}
            onChatIdChange={props.onChatIdChangeOverride ?? onChatIdChange}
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
  };

  return {
    container,
    onChatIdChange,
    createBodies,
    runtimesGate,
    createDeferred,
    companionLookupDeferred,
    pilotRuntimeResponse,
    createdChat,
    render,
  };
}

it('never flashes CreationHome during a cross-page Marketing Studio auto-send handoff and preserves the stream wrapper in place', async () => {
  await loadExecutionTimelineComponent();
  const harness = createHarness({ delayRuntimes: true, delayCreate: true });

  queueSuperAgentHandoff({
    title: 'White Musk campaign',
    prompt: 'Create a full-channel marketing kit for White Musk',
    attachments: [
      {
        id: 'wf-black-friday',
        kind: 'workflow',
        title: 'Promo Kit Studio',
      },
    ],
    contextTags: [{ kind: 'mode', label: 'Marketing Studio · All Channels', source: 'explicit', tone: 'agent' }],
    newChat: true,
    autoSend: true,
  });

  await harness.render({ active: true, chatId: null });

  // Immediately on mount (while runtimes are still pending), CreationHome must NOT render.
  expect(harness.container.querySelector('.om-sa-home')).toBeNull();
  expect(harness.container.querySelector('.om-sa-prompt-starters')).toBeNull();
  expect(harness.container.textContent).not.toContain('What will you create today?');
  expect(harness.container.textContent).toContain('Create a full-channel marketing kit for White Musk');
  expect(harness.container.querySelector('.om-sa-stream-title[data-pending="true"]')?.textContent).toContain('White Musk campaign');
  // Composer must not be polluted with the workflow chip while auto-sending.
  expect(harness.container.querySelector('.om-sa-composer-attachments')).toBeNull();

  const streamWrapperBefore = harness.container.querySelector('.om-sa-stream-transition');
  expect(streamWrapperBefore).not.toBeNull();

  // Resolve runtimes so POST /chats fires, while keeping createChat pending.
  await act(async () => {
    harness.runtimesGate!.resolve();
  });
  await vi.waitFor(() => expect(harness.createBodies.length).toBe(1));

  // Still showing the optimistic conversation while POST /chats is in flight — never flashing CreationHome.
  expect(harness.container.querySelector('.om-sa-home')).toBeNull();
  expect(harness.container.textContent).toContain('Create a full-channel marketing kit for White Musk');

  // Resolve POST /chats and transition route null -> chat-created-1.
  const serverChat = harness.createdChat(harness.createBodies[0] as Record<string, unknown>);
  await act(async () => {
    harness.createDeferred!.resolve(Response.json({ conversation: serverChat, turnStarted: true }));
  });
  await vi.waitFor(() => expect(harness.onChatIdChange).toHaveBeenCalledWith(serverChat.id, true));
  await harness.render({ active: true, chatId: serverChat.id });

  expect(harness.container.querySelector('.om-sa-home')).toBeNull();
  expect(harness.container.querySelector('.om-sa-stream-title')?.textContent).toContain('White Musk campaign');
  expect(harness.container.querySelector('.om-sa-stream-transition')).toBe(streamWrapperBefore);
});

it('suppresses ModeResourceShowcase and mode controls on a cross-page Game/Motion auto-send handoff', async () => {
  await loadExecutionTimelineComponent();
  const harness = createHarness({ delayRuntimes: true, delayCreate: true });

  queueSuperAgentHandoff({
    prompt: 'A 15-second launch video for my product',
    mode: 'motion',
    newChat: true,
    autoSend: true,
  });

  await harness.render({ active: true, chatId: null, requestedMode: 'motion' });

  expect(harness.container.querySelector('.om-sa-mode-showcase')).toBeNull();
  expect(harness.container.querySelector('.om-sa-prompt-starters')).toBeNull();
  expect(harness.container.textContent).toContain('A 15-second launch video for my product');
});

it('hides stale activeChat and viewer on KeepAlive return and processes staged announce:false handoff cleanly', async () => {
  await loadExecutionTimelineComponent();
  const oldChat = makeChat({
    id: 'chat-old',
    title: 'Old conversation',
    messages: [{ id: 'm1', role: 'user', text: 'Old prompt text', createdAt: 1_700_000_000_000 }],
    artifacts: [
      {
        id: 'web-1',
        kind: 'web',
        title: 'Old Preview',
        url: 'https://example.test/preview',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ],
    activeArtifactId: 'web-1',
  });
  const harness = createHarness({ delayCreate: true, existingChats: { 'chat-old': oldChat } });

  // User starts on /agent/chat-old.
  await harness.render({ active: true, chatId: 'chat-old' });
  await vi.waitFor(() => expect(harness.container.querySelector('.om-sa-stream-title')?.textContent).toContain('Old conversation'));

  // Simulate WorkspaceFrame.openInSuperAgent while already active on chat-old:
  // stages handoff with announce:false, then transitions chatId -> null.
  queueSuperAgentHandoff(
    {
      title: 'Search task',
      prompt: 'Ask Super Agent from global search',
      newChat: true,
      autoSend: true,
    },
    { announce: false },
  );
  // While still on chat-old before the deferred transition commits, POST /chats must not fire yet.
  expect(harness.createBodies.length).toBe(0);

  // Transition commits chatId: null -> handoff consumes and renders optimistic new chat immediately.
  await harness.render({ active: true, chatId: null });
  expect(harness.container.querySelector('.om-sa-home')).toBeNull();
  expect(harness.container.textContent).not.toContain('Old prompt text');
  expect(harness.container.textContent).toContain('Ask Super Agent from global search');
  expect(harness.container.querySelector('.om-sa-viewer-slot')).toBeNull();

  await vi.waitFor(() => expect(harness.createBodies.length).toBe(1));
  const serverChat = harness.createdChat(harness.createBodies[0] as Record<string, unknown>);
  await act(async () => {
    harness.createDeferred!.resolve(Response.json({ conversation: serverChat, turnStarted: true }));
  });
  await vi.waitFor(() => expect(harness.onChatIdChange).toHaveBeenCalledWith(serverChat.id, true));
});

it('restores draft and attachments when no local agent is ready for an auto-send handoff', async () => {
  await loadExecutionTimelineComponent();
  const noAgentHarness = createHarness({ cloud: false, noLocalAgents: true });

  queueSuperAgentHandoff({
    prompt: 'Build a landing kit offline',
    attachments: [{ id: 'asset-1', kind: 'asset', title: 'hero.png', modality: 'image', versionId: 'v1' }],
    newChat: true,
    autoSend: true,
  });

  await noAgentHarness.render({ active: true, chatId: null });

  await vi.waitFor(() => {
    expect(noAgentHarness.container.querySelector('.om-sa-home')).not.toBeNull();
    expect(noAgentHarness.container.textContent).toContain('hero.png');
  });
  expect(noAgentHarness.createBodies.length).toBe(0);
});

it('restores draft and attachments when an auto-send chat creation fails', async () => {
  await loadExecutionTimelineComponent();
  const failHarness = createHarness({ delayCreate: true });
  queueSuperAgentHandoff({
    prompt: 'Retryable marketing kit brief',
    attachments: [{ id: 'asset-2', kind: 'asset', title: 'bottle.png', modality: 'image', versionId: 'v2' }],
    newChat: true,
    autoSend: true,
  });
  await failHarness.render({ active: true, chatId: null });
  await vi.waitFor(() => expect(failHarness.createBodies.length).toBe(1));
  expect(failHarness.container.querySelector('.om-sa-home')).toBeNull();

  await act(async () => {
    failHarness.createDeferred!.reject(new Error('Service temporarily unavailable'));
  });
  await vi.waitFor(() => {
    expect(failHarness.container.querySelector('.om-sa-home')).not.toBeNull();
    expect(failHarness.container.textContent).toContain('bottle.png');
  });
});

it('shows loading instead of CreationHome when switching between two uncached conversations', async () => {
  await loadExecutionTimelineComponent();
  const chatA = makeChat({
    id: 'chat-a',
    title: 'Conversation A',
    messages: [{ id: 'm-a', role: 'user', text: 'Message in A', createdAt: 1_700_000_000_000 }],
  });
  const chatB = makeChat({
    id: 'chat-b',
    title: 'Conversation B',
    messages: [{ id: 'm-b', role: 'user', text: 'Message in B', createdAt: 1_700_000_000_000 }],
  });
  const harness = createHarness({ existingChats: { 'chat-a': chatA, 'chat-b': chatB } });
  await harness.render({ active: true, chatId: 'chat-a' });
  await vi.waitFor(() => expect(harness.container.querySelector('.om-sa-stream-title')?.textContent).toContain('Conversation A'));

  await harness.render({ active: true, chatId: 'chat-b' });
  expect(harness.container.querySelector('.om-sa-home')).toBeNull();
  await vi.waitFor(() => expect(harness.container.querySelector('.om-sa-stream-title')?.textContent).toContain('Conversation B'));
});

it('defers announce and preserves new-chat auto-send across active mode-landing navigation', async () => {
  await loadExecutionTimelineComponent();
  const motionPage = readWorkspacePage('?mode=motion', '', '/agent');
  const designPage = readWorkspacePage('?mode=design&scene=poster', '', '/agent');
  const gameModePage = readWorkspacePage('?mode=game', '', '/agent');
  const gameStudioPage = readWorkspacePage('', '', '/studios/game');
  const chatPage = readWorkspacePage('?chat=chat-old', '', '/agent');
  const createHomePage = readWorkspacePage('', '', '/agent');
  const codingModePage = readWorkspacePage('?mode=coding', '', '/agent');
  const adsPage = readWorkspacePage('', '', '/studios/ads');

  expect(shouldDeferSuperAgentHandoffAnnounce({ page: motionPage, templatesPage: false, gameStudioEnabled: true, targetChatId: null })).toBe(true);
  expect(shouldDeferSuperAgentHandoffAnnounce({ page: designPage, templatesPage: false, gameStudioEnabled: true, targetChatId: null })).toBe(true);
  expect(shouldDeferSuperAgentHandoffAnnounce({ page: gameModePage, templatesPage: false, gameStudioEnabled: true, targetChatId: null })).toBe(true);
  expect(shouldDeferSuperAgentHandoffAnnounce({ page: gameStudioPage, templatesPage: false, gameStudioEnabled: true, targetChatId: null })).toBe(true);
  expect(shouldDeferSuperAgentHandoffAnnounce({ page: chatPage, templatesPage: false, gameStudioEnabled: true, targetChatId: null })).toBe(true);
  expect(shouldDeferSuperAgentHandoffAnnounce({ page: chatPage, templatesPage: false, gameStudioEnabled: true, targetChatId: 'chat-old' })).toBe(false);
  expect(shouldDeferSuperAgentHandoffAnnounce({ page: createHomePage, templatesPage: false, gameStudioEnabled: true, targetChatId: null })).toBe(false);
  expect(shouldDeferSuperAgentHandoffAnnounce({ page: codingModePage, templatesPage: false, gameStudioEnabled: true, targetChatId: null })).toBe(false);
  expect(shouldDeferSuperAgentHandoffAnnounce({ page: motionPage, templatesPage: true, gameStudioEnabled: true, targetChatId: null })).toBe(false);
  expect(shouldDeferSuperAgentHandoffAnnounce({ page: { ...motionPage, settings: 'providers' }, templatesPage: false, gameStudioEnabled: true, targetChatId: null })).toBe(false);
  expect(shouldDeferSuperAgentHandoffAnnounce({ page: adsPage, templatesPage: false, gameStudioEnabled: true, targetChatId: null })).toBe(false);

  const harness = createHarness({ delayCreate: true });
  await harness.render({ active: true, chatId: null, requestedMode: 'motion' });

  // Simulate WorkspaceFrame.openInSuperAgent while active on /agent?mode=motion:
  // stage without announcing before navigatePage clears superAgentMode to /agent.
  queueSuperAgentHandoff(
    {
      prompt: 'Launch campaign from motion mode search',
      title: 'Motion search campaign',
      newChat: true,
      autoSend: true,
    },
    { announce: false },
  );
  expect(harness.createBodies.length).toBe(0);

  // Route transition commits /agent (requestedMode: null -> studio 'motion' -> 'create', bumping composerScopeKey).
  await harness.render({ active: true, chatId: null, requestedMode: null });
  expect(harness.container.querySelector('.om-sa-home')).toBeNull();
  expect(harness.container.textContent).toContain('Launch campaign from motion mode search');
  expect(harness.container.querySelector('.om-sa-stream-title[data-pending="true"]')?.textContent).toContain('Motion search campaign');

  await vi.waitFor(() => expect(harness.createBodies.length).toBe(1));
  const serverChat = harness.createdChat(harness.createBodies[0] as Record<string, unknown>);
  await act(async () => {
    harness.createDeferred!.resolve(Response.json({ conversation: serverChat, turnStarted: true }));
  });
  await vi.waitFor(() => expect(harness.onChatIdChange).toHaveBeenCalledWith(serverChat.id, true));

  await harness.render({ active: true, chatId: serverChat.id, requestedMode: null });
  expect(harness.container.querySelector('.om-sa-home')).toBeNull();
  expect(harness.container.querySelector('.om-sa-stream-title')?.textContent).toContain('Motion search campaign');
});

it('defers announce and preserves new-chat auto-send when navigating from /studios/design or /studios/motion to /agent', async () => {
  await loadExecutionTimelineComponent();
  const designCloudHome = readWorkspacePage('', '', '/studios/design');
  const motionStudioHome = readWorkspacePage('', '', '/studios/motion');
  expect(
    shouldDeferSuperAgentHandoffAnnounce({
      page: designCloudHome,
      templatesPage: false,
      gameStudioEnabled: true,
      designStudioEnabled: true,
      opendesignCloudEnabled: true,
      targetChatId: null,
    }),
  ).toBe(true);
  expect(
    shouldDeferSuperAgentHandoffAnnounce({
      page: motionStudioHome,
      templatesPage: false,
      gameStudioEnabled: true,
      targetChatId: null,
    }),
  ).toBe(true);

  const harness = createHarness({ delayCreate: true });
  await harness.render({ active: true, chatId: null, requestedMode: 'design', requestedDesignModule: 'prototype' });

  queueSuperAgentHandoff(
    {
      prompt: 'Ask Super Agent from /studios/design Cmd+K search',
      title: 'Design search handoff',
      newChat: true,
      autoSend: true,
    },
    { announce: false },
  );
  expect(harness.createBodies.length).toBe(0);

  await harness.render({ active: true, chatId: null, requestedMode: null, requestedDesignModule: null });
  expect(harness.container.querySelector('.om-sa-home')).toBeNull();
  expect(harness.container.textContent).toContain('Ask Super Agent from /studios/design Cmd+K search');
  expect(harness.container.querySelector('.om-sa-stream-title[data-pending="true"]')?.textContent).toContain('Design search handoff');

  await vi.waitFor(() => expect(harness.createBodies.length).toBe(1));
  const serverChat = harness.createdChat(harness.createBodies[0] as Record<string, unknown>);
  await act(async () => {
    harness.createDeferred!.resolve(Response.json({ conversation: serverChat, turnStarted: true }));
  });
  await vi.waitFor(() => expect(harness.onChatIdChange).toHaveBeenCalledWith(serverChat.id, true));
});

it('ignores late Design project companion lookup after a deferred handoff navigates to /agent', async () => {
  await loadExecutionTimelineComponent();
  setCloudFeatureOverridesForTest({ designStudio: true, opendesignCloud: true });
  const harness = createHarness({ delayCompanionLookup: true });
  await harness.render({
    active: true,
    chatId: null,
    requestedMode: 'design',
    requestedDesignModule: 'prototype',
    requestedDesignProjectId: 'design-proj-race',
  });

  // While the Design project companion chat lookup is still pending, user launches a new task from search.
  queueSuperAgentHandoff(
    {
      prompt: 'New task while design project is still loading',
      title: 'Fresh search task',
      newChat: true,
      autoSend: true,
    },
    { announce: false },
  );
  await harness.render({
    active: true,
    chatId: null,
    requestedMode: null,
    requestedDesignModule: null,
    requestedDesignProjectId: null,
  });

  await vi.waitFor(() => expect(harness.createBodies.length).toBe(1));
  await vi.waitFor(() => expect(harness.onChatIdChange).toHaveBeenCalledWith('chat-created-1', true));
  await harness.render({ active: true, chatId: 'chat-created-1', requestedMode: null });

  // Stale Design project lookup resolves late with a linked chat: must NOT hijack away from chat-created-1.
  await act(async () => {
    harness.companionLookupDeferred!.resolve(
      Response.json({
        conversations: [makeChat({ id: 'chat-stale-design', title: 'Stale Design Chat' })],
        externalTasks: [],
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(harness.createBodies.length).toBe(1);
  expect(harness.onChatIdChange).toHaveBeenCalledTimes(1);
  expect(harness.onChatIdChange).toHaveBeenCalledWith('chat-created-1', true);
});

it('ignores late TV canvas companion lookup after a deferred handoff navigates to /agent', async () => {
  await loadExecutionTimelineComponent();
  setCloudFeatureOverridesForTest({ opentvCloud: true });
  const harness = createHarness({ delayCompanionLookup: true });
  await harness.render({
    active: true,
    chatId: null,
    requestedMode: 'tv',
    requestedTvCanvas: { kind: 'canvas', projectId: 'tv-proj-race', canvasId: 'canvas-1', workspaceId: 'ws-1' },
  });

  // While the TV canvas companion chat lookup is still pending, user launches a new task from search.
  queueSuperAgentHandoff(
    {
      prompt: 'New task while TV canvas is still loading',
      title: 'Fresh TV search task',
      newChat: true,
      autoSend: true,
    },
    { announce: false },
  );
  await harness.render({
    active: true,
    chatId: null,
    requestedMode: null,
    requestedTvCanvas: null,
  });

  await vi.waitFor(() => expect(harness.createBodies.length).toBe(1));
  await vi.waitFor(() => expect(harness.onChatIdChange).toHaveBeenCalledWith('chat-created-1', true));
  await harness.render({ active: true, chatId: 'chat-created-1', requestedMode: null });

  // Stale TV companion lookup resolves late with a linked chat: must NOT hijack away from chat-created-1.
  await act(async () => {
    harness.companionLookupDeferred!.resolve(
      Response.json({
        conversations: [makeChat({ id: 'chat-stale-tv', title: 'Stale TV Chat' })],
        externalTasks: [],
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(harness.createBodies.length).toBe(1);
  expect(harness.onChatIdChange).toHaveBeenCalledTimes(1);
  expect(harness.onChatIdChange).toHaveBeenCalledWith('chat-created-1', true);
});

it('does not consume a deferred /studios/motion handoff prematurely on an urgent re-render with a fresh onChatIdChange (OPEND-9785)', async () => {
  await loadExecutionTimelineComponent();
  const harness = createHarness({ delayCreate: true });
  await harness.render({
    active: true,
    chatId: null,
    requestedMode: 'motion',
    onChatIdChangeOverride: (...args) => harness.onChatIdChange(...args),
  });

  // Simulate openInSuperAgent from /studios/motion?template=... staging a deferred handoff.
  queueSuperAgentHandoff(
    {
      prompt: 'Run motion template in Super Agent',
      title: 'Motion template run',
      newChat: true,
      autoSend: true,
    },
    { announce: false },
  );

  // Simulate WorkspaceFrame urgent setNavPage(next) re-render before startRouteTransition commits /agent:
  // requestedMode is still 'motion', while parent passes a new inline onChatIdChange closure.
  await harness.render({
    active: true,
    chatId: null,
    requestedMode: 'motion',
    onChatIdChangeOverride: (...args) => harness.onChatIdChange(...args),
  });
  expect(harness.createBodies.length).toBe(0);

  // Now startRouteTransition commits /agent (requestedMode: null -> composerScopeKey bumps).
  await harness.render({
    active: true,
    chatId: null,
    requestedMode: null,
    onChatIdChangeOverride: (...args) => harness.onChatIdChange(...args),
  });
  await vi.waitFor(() => expect(harness.createBodies.length).toBe(1));

  const serverChat = harness.createdChat(harness.createBodies[0] as Record<string, unknown>);
  await act(async () => {
    harness.createDeferred!.resolve(Response.json({ conversation: serverChat, turnStarted: true }));
  });
  await vi.waitFor(() => expect(harness.onChatIdChange).toHaveBeenCalledWith(serverChat.id, true));
});

it('defers handoff consumption while handoffDeferred is true during a route transition and flushes on settle (OPEND-9785)', async () => {
  await loadExecutionTimelineComponent();
  const harness = createHarness({ delayCreate: true });
  await harness.render({ active: true, chatId: null, requestedMode: 'motion', handoffDeferred: false });

  queueSuperAgentHandoff(
    {
      prompt: 'Motion template with pending route transition',
      title: 'Deferred transition run',
      newChat: true,
      autoSend: true,
    },
    { announce: false },
  );

  // Urgent render while startRouteTransition is still pending (even with fresh props).
  await harness.render({
    active: true,
    chatId: null,
    requestedMode: 'motion',
    handoffDeferred: true,
    onChatIdChangeOverride: (...args) => harness.onChatIdChange(...args),
  });
  expect(harness.createBodies.length).toBe(0);

  // Transition commits /agent and clears handoffDeferred.
  await harness.render({
    active: true,
    chatId: null,
    requestedMode: null,
    handoffDeferred: false,
    onChatIdChangeOverride: (...args) => harness.onChatIdChange(...args),
  });
  await vi.waitFor(() => expect(harness.createBodies.length).toBe(1));

  const serverChat = harness.createdChat(harness.createBodies[0] as Record<string, unknown>);
  await act(async () => {
    harness.createDeferred!.resolve(Response.json({ conversation: serverChat, turnStarted: true }));
  });
  await vi.waitFor(() => expect(harness.onChatIdChange).toHaveBeenCalledWith(serverChat.id, true));
});

it.each(['chosen', undefined])('creates a chat from a manual homepage draft with model %s', async model => {
  const harness = createHarness({ noLocalAgents: true });
  const url = window.location.href;
  const record = {
    id: 'homepage-model', createdAt: Date.now(), ownerKind: 'authenticated' as const, ownerAccountId: 'account',
    prompt: 'Build a puzzle', model, media: {}, files: [], rolloutAutoSend: false,
  };
  window.history.replaceState({}, '', '/agent?home_handoff=' + record.id);
  const account = vi.spyOn(accounts, 'readHostedAccountSummary').mockResolvedValue({
    state: 'signed-in', userId: 'user', appUserId: 'account', activeWorkspace: { id: 'workspace' },
  } as Awaited<ReturnType<typeof accounts.readHostedAccountSummary>>);
  const read = vi.spyOn(handoff, 'readLandingHomeHandoff').mockResolvedValue(record);
  const claim = vi.spyOn(handoff, 'claimLandingHomeHandoff').mockResolvedValue({ status: 'claimed', record, canAutoSend: false });
  onTestFinished(() => {
    account.mockRestore();
    read.mockRestore();
    claim.mockRestore();
    window.history.replaceState({}, '', url);
  });
  await harness.render();
  const send = () => harness.container.querySelector<HTMLButtonElement>('.om-sa-send-btn');
  await vi.waitFor(() => {
    expect(harness.container.querySelector('.om-sa-composer-editor')?.textContent).toContain(record.prompt);
    expect(harness.container.querySelector('.om-sa-model-trigger-name')?.textContent).toBe(model ? 'Chosen' : 'DeepSeek V4');
    expect(send()?.disabled).toBe(false);
  });
  expect(harness.createBodies).toHaveLength(0);
  await act(async () => send()!.click());
  await vi.waitFor(() => expect(harness.createBodies).toHaveLength(1));
  const body = harness.createBodies[0];
  expect(body).toMatchObject({ requestId: record.id, turn: { text: record.prompt, model: model ? 'provider/chosen' : 'default' } });
  if (model) expect(body).toHaveProperty('model', 'provider/chosen');
  else expect(body).not.toHaveProperty('model');
});
