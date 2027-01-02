// @vitest-environment happy-dom
import { Activity, act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { typeInComposer } from '../../tests/typeInComposer';
import { savedFollowUpBehavior, setFollowUpBehavior } from '../utils/superAgentPreferences';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { consumeSuperAgentHandoff, homeBriefHandoff, queueSuperAgentHandoff } from '../motion/superAgentHandoff';
import { readWorkspacePage, shouldDeferSuperAgentHandoffAnnounce } from '../motion/workspacePageRouting';
import { resetAgentRuntimesCacheForTest } from '../motion/useAgentRuntimes';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { resetAccountSummaryCacheForTest, useAccountSummary } from '../motion/AccountSettings';
import { bindChatAccount } from '../motion/chatOwner';
import { simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { safeLocalStorage } from '../utils/safeStorage';
import { PRIVATE_SCOPE_STORAGE_KEY } from '../motion/privateAccountStorage';
import { beginPrivateOwnerVerification, isVerifyingPrivateOwner, setPrivateSwrIdentity } from '../motion/swrCache';
import { chatHydration, hydrationCases } from '../motion/chatHydrationTestHarness';
import { clearSuperAgentCache, peekCachedSuperAgentChat } from './superAgentClient';
import { resetLaunchHostAgentForTests } from './launchHost';
import { loadExecutionTimelineComponent } from './executionTimelinePreload';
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
  hydration?: typeof hydrationCases[number];
  delayRuntimes?: boolean;
  delayCreate?: boolean;
  delayCompanionLookup?: boolean;
  noLocalAgents?: boolean;
  existingChats?: Record<string, SuperAgentChat>;
}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  onTestFinished(() => { vi.unstubAllGlobals(); });
  clearSuperAgentCache();
  resetAgentRuntimesCacheForTest();
  resetLaunchHostAgentForTests();
  consumeSuperAgentHandoff();
  const cloud = options?.cloud ?? true;
  setCachedCloudDisklessMode(cloud);
  setCloudAuthHint(cloud ? 'authenticated' : null);

  const hydration = options?.hydration && chatHydration(options.hydration);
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
              models: [{ id: 'deepseek/deepseek-v4', label: 'DeepSeek V4', default: true }],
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
      if (cloud && url.pathname.endsWith('/account/summary')) {
        if (hydration) return hydration.read();
        return Response.json({ authenticated: true, user: { id: 'first' }, activeWorkspace: { id: 'shared' } });
      }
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
        if (hydration) return hydration.post(init!, () => Response.json({ conversation: createdChat(body), turnStarted: true }));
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
    act(() => {
      setCloudAuthHint(null);
      setCachedCloudDisklessMode(null);
    });
    clearSuperAgentCache();
    resetAgentRuntimesCacheForTest();
    resetLaunchHostAgentForTests();
  });

  const render = async (props: {
    active?: boolean;
    verifyingOwner?: boolean;
    handoffDeferred?: boolean;
    chatId?: string | null;
    requestedMode?: 'game' | 'motion' | 'design' | 'tv' | null;
    requestedDesignModule?: 'prototype' | 'deck' | 'document' | null;
    requestedDesignProjectId?: string | null;
    requestedTvCanvas?: { kind?: 'canvas' | 'interactive'; projectId: string; canvasId?: string; workspaceId?: string } | null;
    onChatIdChangeOverride?: (id: string | null, replace?: boolean, mode?: 'game' | 'motion' | 'design' | 'tv' | 'coding' | null) => void;
  } = {}) => {
    await act(async () => {
      const workspace = (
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
        </I18nProvider>
      );
      root.render(props.verifyingOwner === undefined ? workspace
        : <Activity mode={props.verifyingOwner ? 'hidden' : 'visible'}>{workspace}</Activity>);
    });
  };

  return {
    container,
    onChatIdChange,
    createBodies,
    hydration,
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
    expect(noAgentHarness.container.querySelector('.om-sa-motion-media-thumb[aria-label="hero.png"]')).toBeTruthy();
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
    expect(failHarness.container.querySelector('.om-sa-motion-media-thumb[aria-label="bottle.png"]')).toBeTruthy();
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

it.each([
  'before mount', 'before announcement', 'runtime', 'workspace switch', 'late 503', 'same owner refresh',
  'late workspace 409', 'late workspace 409 after account return',
  'late workspace 409 without account change', 'late workspace 409 from another tab',
])(
  'keeps a Home handoff private through %s and never sends it without an explicit retry', async scenario => {
    await loadExecutionTimelineComponent();
    const { container, render, runtimesGate, createDeferred, createBodies } = createHarness({ delayRuntimes: true, delayCreate: true });
    const publish = (userId: string, workspaceId = 'shared') => act(async () => {
      bindChatAccount({ state: 'signed-in', userId, activeWorkspace: { id: workspaceId } } as Parameters<typeof bindChatAccount>[0]);
      setPrivateSwrIdentity({ userId, workspaceId });
    });
    onTestFinished(() => { act(() => { bindChatAccount(null); setPrivateSwrIdentity(null); }); });
    await publish('first');
    const prompt = 'First account private brief';
    const title = 'Private campaign';
    const file = 'private.png';
    const editor = () => container.querySelector('.om-sa-composer-editor')?.textContent;
    const send = () => act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    const expectPrivate = () => {
      for (const value of [prompt, title, file]) expect.soft(container.textContent).not.toContain(value);
      expect.soft(container.querySelector(`.om-sa-motion-media-thumb[aria-label="${file}"]`)).toBeNull();
      expect.soft(editor()).toBe('');
    };
    const staged = scenario === 'before announcement';
    if (staged) await render();
    await act(async () => queueSuperAgentHandoff({ prompt, title, autoSend: true, newChat: true,
      attachments: [{ id: 'source', kind: 'asset', title: file, modality: 'image', versionId: 'v1' }] }, { announce: !staged }));
    const inFlight = scenario.startsWith('late');
    const refresh = scenario === 'same owner refresh';
    const remote = scenario === 'late workspace 409 from another tab';
    const workspaceRetry = remote || scenario === 'late workspace 409 without account change';
    if (scenario === 'before mount') await publish('second');
    if (!staged) await render();
    if (inFlight) await act(async () => runtimesGate!.resolve());
    expect(createBodies).toHaveLength(inFlight ? 1 : 0);
    if (scenario !== 'before mount') {
      for (const value of [prompt, title, file]) expect(container.textContent).toContain(value);
      if (remote) await act(async () => {
        vi.mocked(fetch).mockResolvedValueOnce(Response.json({ authenticated: true, user: { id: "first" }, activeWorkspace: { id: "other" } }));
        const storageArea = safeLocalStorage()!;
        storageArea.setItem(PRIVATE_SCOPE_STORAGE_KEY, 'first:other');
        simulateBrowserEvent(window, new StorageEvent('storage', { key: PRIVATE_SCOPE_STORAGE_KEY, storageArea }));
      });
      if (scenario === 'workspace switch' || workspaceRetry) await publish('first', 'other');
      else await publish(refresh ? 'first' : 'second');
      if (scenario === 'late workspace 409 after account return') await publish('first', 'other');
    }
    if (refresh) expect(container.textContent).toContain(prompt);
    else expectPrivate();
    if (staged) {
      await render({ active: false });
      await render();
    }
    if (!inFlight) await act(async () => runtimesGate!.resolve());
    const posts = inFlight || refresh ? 1 : 0;
    expect.soft(createBodies).toHaveLength(posts);
    await act(async () => createDeferred!.resolve(scenario.startsWith('late workspace 409')
      ? Response.json({ code: 'DRAFT_WORKSPACE_MISMATCH', current: { user: 'first', workspace: 'other' } }, { status: 409 })
      : new Response(null, { status: 503 })));
    if (workspaceRetry) expect(document.body.textContent).toContain('Your workspace changed');
    else if (!refresh) {
      expectPrivate();
      await send();
      expect.soft(createBodies).toHaveLength(posts);
      await publish('first');
    }
    // OPEND-9602: a brief still in the queue is discarded for good when its account leaves.
    if (scenario === 'before mount' || staged) {
      expectPrivate();
      expect(createBodies).toHaveLength(0);
      return;
    }
    expect(editor()).toBe(prompt);
    expect(container.querySelector(`.om-sa-motion-media-thumb[aria-label="${file}"]`)).toBeTruthy();
    expect(createBodies).toHaveLength(posts);
    await send();
    expect(createBodies).toHaveLength(posts + 1);
    expect(createBodies.at(-1)).toMatchObject({ turn: { text: prompt, attachments: [{ id: 'source' }] } });
    const writes = vi.mocked(fetch).mock.calls.filter(([url, init]) => String(url).endsWith('/chats') && init?.method === 'POST');
    for (const [index, [, init]] of writes.entries()) {
      const headers = new Headers(init?.headers);
      expect(headers.get('x-studio-draft-user-id')).toBe('first');
      expect(headers.get('x-studio-draft-workspace-id')).toBe(workspaceRetry && index === posts ? 'other' : 'shared');
    }
  },
);

it.each(['another user', 'signed out', 'same user in the new workspace', 'same user after another account'])(
  'restores a manual send rejected by a workspace change only to its verified owner (%s)', async next => {
    await loadExecutionTimelineComponent();
    const { container, render, createDeferred, createBodies } = createHarness({ delayCreate: true });
    const publish = (userId?: string, workspaceId = 'shared') => act(async () => {
      bindChatAccount(userId ? { state: 'signed-in', userId, activeWorkspace: { id: workspaceId } } as Parameters<typeof bindChatAccount>[0] : { state: 'signed-out' } as Parameters<typeof bindChatAccount>[0]);
      setPrivateSwrIdentity(userId ? { userId, workspaceId } : null, !userId);
    });
    onTestFinished(() => { act(() => { bindChatAccount(null); setPrivateSwrIdentity(null); }); });
    const prompt = 'First account private brief';
    const file = 'private.png';
    const editor = () => container.querySelector('.om-sa-composer-editor')?.textContent;
    const send = () => act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    const expectPrivate = () => {
      for (const value of [prompt, file]) expect.soft(container.textContent).not.toContain(value);
      expect.soft(container.querySelector(`.om-sa-motion-media-thumb[aria-label="${file}"]`)).toBeNull();
      expect.soft(editor()).toBe('');
    };
    await publish('first');
    await render();
    await act(async () => queueSuperAgentHandoff({ prompt, autoSend: false, newChat: true, hiddenInstructions: 'private instructions',
      attachments: [{ id: 'source', kind: 'asset', title: file, modality: 'image', versionId: 'v1' }] }));
    expect(editor()).toBe(prompt);
    await send();
    expect(createBodies).toHaveLength(1);
    expect(createBodies[0]).toMatchObject({ turn: { hiddenInstructions: 'private instructions' } });
    if (next === 'same user in the new workspace') await publish('first', 'other');
    else await publish(next === 'signed out' ? undefined : 'second');
    if (next === 'same user after another account') await publish('first', 'other');
    expectPrivate();
    await act(async () => createDeferred!.resolve(Response.json({
      code: 'DRAFT_WORKSPACE_MISMATCH', current: { user: 'first', workspace: 'other' },
    }, { status: 409 })));
    if (next !== 'same user in the new workspace') {
      expectPrivate();
      if (next !== 'signed out') await send();
      expect(createBodies).toHaveLength(1);
      await publish('first');
      // Signing out ends the draft. Every other owner gets it back only in its original workspace.
      if (next === 'signed out') return expectPrivate();
    }
    expect(editor()).toBe(prompt);
    expect(container.querySelector(`.om-sa-motion-media-thumb[aria-label="${file}"]`)).toBeTruthy();
    expect(createBodies).toHaveLength(1);
    await send();
    expect(createBodies).toHaveLength(2);
    expect(createBodies[1]).toMatchObject({ turn: { text: prompt, hiddenInstructions: 'private instructions', attachments: [{ id: 'source' }] } });
  },
);

for (const autoSend of [true, false]) {
  it.each(hydrationCases)(`${autoSend ? 'Home handoff' : 'Studio send'} during $stage hydration ($change)`, async testCase => {
    const harness = createHarness({ hydration: testCase });
    const hydration = harness.hydration!;
    const restore = hydration.rejected && testCase.change === 'workspace';
    const prompt = 'Make a bottle ad';
    queueSuperAgentHandoff({
      prompt, newChat: true, autoSend,
      attachments: [{ id: 'asset-2', kind: 'asset', title: 'bottle.png', modality: 'image', versionId: 'v2' }],
    });
    await harness.render();
    if (!autoSend) await act(async () => harness.container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    await hydration.finish();
    expect(harness.createBodies).toMatchObject([{ turn: { text: prompt, attachments: [{ id: 'asset-2' }] } }]);
    const id = 'chat-created-1';
    if (testCase.change === 'same') {
      expect(harness.onChatIdChange).toHaveBeenCalledWith(id, true);
      expect(peekCachedSuperAgentChat(id)?.id).toBe(id);
      await harness.render({ chatId: id });
      expect(harness.container.querySelector('.om-sa-home')).toBeNull();
      expect(harness.container.textContent).toContain(prompt);
    } else {
      expect(harness.onChatIdChange).not.toHaveBeenCalledWith(id, true);
      expect(peekCachedSuperAgentChat(id)).toBeUndefined();
      expect(harness.container.textContent?.includes(prompt)).toBe(restore);
      expect(Boolean(harness.container.querySelector('.om-sa-motion-media-thumb[aria-label="bottle.png"]'))).toBe(restore);
      if (!restore) expect(harness.container.textContent).not.toContain('bottle.png');
    }
    expect(harness.container.querySelector('.om-sa-composer-editor')?.textContent).toBe(restore ? prompt : '');
  });
}

async function startHostedHandoff(workspaceId?: string) {
  await loadExecutionTimelineComponent();
  const harness = createHarness({ delayRuntimes: true, delayCreate: true });
  const meta = document.createElement('meta');
  meta.name = 'openmotion-auth';
  meta.content = 'session';
  document.head.append(meta);
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(workspaceId ? { userId: 'first', workspaceId } : null);
  const account = createRoot(document.createElement('div'));
  const summaries: Deferred<Response>[] = [];
  const posts: Headers[] = [];
  const fallback = fetch;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/account/summary')) {
      const read = deferred<Response>();
      summaries.push(read);
      return read.promise;
    }
    if (String(input).endsWith('/chats') && init?.method === 'POST') posts.push(new Headers(init.headers));
    return fallback(input, init);
  });
  let refresh!: ReturnType<typeof useAccountSummary>['refresh'];
  function Account() {
    refresh = useAccountSummary().refresh;
    return null;
  }
  const storageArea = safeLocalStorage()!;
  onTestFinished(() => {
    act(() => account.unmount());
    meta.remove();
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity(null);
    storageArea.removeItem('om:account-change');
  });
  await act(async () => account.render(<Account />));
  const prompt = 'Original private brief';
  const title = 'Private campaign title';
  const file = 'private-source.png';
  queueSuperAgentHandoff({
    ...homeBriefHandoff(prompt, 'home-request'), title, hiddenInstructions: 'Original instructions',
    attachments: [{ id: 'source', kind: 'asset', title: file, modality: 'image', versionId: 'v1' }],
  });
  await harness.render();
  expect(summaries).toHaveLength(1);
  expect(harness.container.textContent).toContain(prompt);
  const editor = () => harness.container.querySelector('.om-sa-composer-editor')?.textContent;
  return {
    ...harness, posts, prompt, file, editor,
    privateContentHidden() {
      for (const value of [prompt, title, file]) expect.soft(harness.container.textContent).not.toContain(value);
      expect.soft(harness.container.querySelector(`.om-sa-motion-media-thumb[aria-label="${file}"]`)).toBeNull();
      expect.soft(editor()).toBe('');
    },
    send: () => act(async () => harness.container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click()),
    ready: () => act(async () => harness.runtimesGate!.resolve()),
    refresh: () => act(async () => { void refresh(); }),
    switchTab: (scope: string) => act(async () => {
      storageArea.setItem(PRIVATE_SCOPE_STORAGE_KEY, scope);
      storageArea.setItem('om:account-change', JSON.stringify({ revision: crypto.randomUUID(), signedOut: false }));
      for (const key of [PRIVATE_SCOPE_STORAGE_KEY, 'om:account-change']) {
        simulateBrowserEvent(window, new StorageEvent('storage', { key, storageArea }));
      }
    }),
    incomplete: () => act(async () => summaries[0]!.resolve(Response.json({ authenticated: true, user: { id: 'first' } }))),
    failClickRead: () => act(async () => summaries[0]!.resolve(new Response(null, { status: 503 }))),
    publish: (index: number, user?: string, workspace = 'shared') => act(async () => {
      summaries[index]!.resolve(Response.json(user
        ? { authenticated: true, user: { id: user }, activeWorkspace: { id: workspace } }
        : { authenticated: false }));
    }),
  };
}

it.each(['guest', 'guest while sending', 'account refresh', 'other tab', 'other tab while sending', 'unchanged'])(
  'checks the hosted Home owner before dispatch during cold start (%s)', async scenario => {
    const h = await startHostedHandoff();
    const sending = scenario.endsWith('while sending');
    if (sending) await h.ready();
    const guest = scenario.startsWith('guest');
    if (scenario !== 'unchanged') {
      if (scenario.startsWith('other tab')) await h.switchTab('second:shared');
      else await h.refresh();
      await h.publish(1, guest ? undefined : 'second');
      h.privateContentHidden();
    }
    await h.publish(0, 'first');
    if (!sending) await h.ready();
    if (scenario === 'unchanged') {
      expect(h.posts).toHaveLength(1);
      expect(h.posts[0].get('x-studio-draft-user-id')).toBe('first');
      expect(h.posts[0].get('x-studio-draft-workspace-id')).toBe('shared');
      await act(async () => h.createDeferred!.resolve(Response.json({
        conversation: h.createdChat(h.createBodies[0] as Record<string, unknown>), turnStarted: true,
      })));
      expect(h.onChatIdChange).toHaveBeenCalledOnce();
      expect(h.posts).toHaveLength(1);
      return;
    }
    await act(async () => h.createDeferred!.resolve(new Response(null, { status: 503 })));
    h.privateContentHidden();
    if (guest) {
      await h.refresh();
      await h.publish(2, 'second');
    }
    h.privateContentHidden();
    await h.send();
    expect(h.posts).toHaveLength(0);
  },
);

it.each([
  { user: 'first' }, { user: 'second' }, { user: 'first', saved: 'shared' }, { user: 'first', saved: 'other' },
])('keeps an incomplete Home handoff private until verification of $user (saved $saved)', async ({ user, saved }) => {
  const h = await startHostedHandoff(saved);
  await h.ready();
  await h.incomplete();
  h.privateContentHidden();
  await h.refresh();
  await h.publish(1, user);
  expect(h.posts).toHaveLength(0);
  if (user === 'second' || saved === 'other') {
    h.privateContentHidden();
    return;
  }
  expect(h.editor()).toBe(h.prompt);
  await h.send();
  expect(h.posts).toHaveLength(1);
  expect(h.createBodies[0]).toMatchObject({ turn: {
    text: h.prompt, hiddenInstructions: 'Original instructions', attachments: [{ id: 'source' }],
  } });
  await act(async () => h.createDeferred!.resolve(Response.json({
    conversation: h.createdChat(h.createBodies[0] as Record<string, unknown>), turnStarted: true,
  })));
});

it('never borrows a new account when the hosted Home click read fails', async () => {
  const h = await startHostedHandoff();
  await h.ready();
  await h.switchTab('second:shared');
  await h.publish(1, 'second');
  await h.failClickRead();
  h.privateContentHidden();
  expect(h.posts).toHaveLength(0);
});

it('keeps a late hosted Home failure out of the signed-out editor and the next account', async () => {
  const h = await startHostedHandoff();
  await h.refresh();
  await h.publish(0, 'first');
  await h.ready();
  expect(h.posts).toHaveLength(1);
  expect(h.posts[0].get('x-studio-draft-user-id')).toBe('first');
  await h.publish(1);
  await act(async () => h.createDeferred!.resolve(new Response(null, { status: 503 })));
  h.privateContentHidden();
  await h.refresh();
  await h.publish(2, 'second');
  h.privateContentHidden();
  await h.send();
  expect(h.posts).toHaveLength(1);
});

it.each(['summary first', 'conflict first', 'before storage', 'different user'])(
  'recovers a hosted Home workspace conflict only after page verification (%s)', async order => {
    const h = await startHostedHandoff();
    await h.publish(0, 'first');
    await h.ready();
    expect(h.posts).toHaveLength(1);
    if (order !== 'before storage') {
      await h.switchTab('first:other');
      h.privateContentHidden();
    }
    if (order === 'summary first') await h.publish(1, 'first', 'other');
    await act(async () => h.createDeferred!.resolve(Response.json({
      code: 'DRAFT_WORKSPACE_MISMATCH', current: { user: 'first', workspace: 'other' },
    }, { status: 409 })));
    expect.soft(document.body.textContent).toContain('Your workspace changed. Nothing was sent.');
    if (order === 'before storage') await h.switchTab('first:other');
    if (order !== 'summary first') {
      h.privateContentHidden();
      await h.publish(1, order === 'different user' ? 'second' : 'first', 'other');
    }
    expect(h.posts).toHaveLength(1);
    if (order === 'different user') {
      h.privateContentHidden();
      await h.send();
      expect(h.posts).toHaveLength(1);
      return;
    }
    expect(h.editor()).toBe(h.prompt);
    expect(h.container.querySelector(`.om-sa-motion-media-thumb[aria-label="${h.file}"]`)).toBeTruthy();
    await h.send();
    expect(h.posts).toHaveLength(2);
    expect(h.posts[1].get('x-studio-draft-user-id')).toBe('first');
    expect(h.posts[1].get('x-studio-draft-workspace-id')).toBe('other');
    expect(h.createBodies[1]).toMatchObject({ turn: {
      text: h.prompt, hiddenInstructions: 'Original instructions', attachments: [{ id: 'source' }],
    } });
  },
);

it.each([false, true])('updates one queued item after same-owner verification (lost response: %s)', async lost => {
  const owner = { userId: 'first', workspaceId: 'shared' };
  const queue = [{ id: 'q1', requestId: 'request', text: 'Original', createdAt: 1, updatedAt: 1 }];
  const chat = makeChat({ id: 'chat-a', title: 'Busy', state: 'running', queuedMessages: queue,
    messages: [{ id: 'm1', role: 'user', text: 'Working', createdAt: 1 }] });
  const { render, container } = createHarness({ existingChats: { [chat.id]: chat } });
  const previousBehavior = savedFollowUpBehavior();
  setFollowUpBehavior('queue');
  setPrivateSwrIdentity(owner);
  bindChatAccount({ state: 'signed-in', userId: owner.userId, activeWorkspace: { id: owner.workspaceId } } as Parameters<typeof bindChatAccount>[0]);
  onTestFinished(() => { act(() => { setFollowUpBehavior(previousBehavior); bindChatAccount(null); setPrivateSwrIdentity(null); }); });
  const writes: string[] = [];
  const fallback = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const path = String(input).split(`/chats/${chat.id}/`)[1];
    if (path !== 'queue' && path !== 'queue/q1') return fallback(input, init);
    const { text } = JSON.parse(String(init?.body));
    writes.push(`${init?.method} ${path}`);
    if (init?.method === 'PATCH') queue[0].text = text;
    else queue.push({ ...queue[0], id: 'q2', text });
    chat.updatedAt++;
    if (lost && writes.length === 1) throw new TypeError('Lost response');
    return Response.json({ conversation: chat });
  };
  const visit = () => render({ chatId: chat.id, verifyingOwner: isVerifyingPrivateOwner() });
  const editor = () => container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  const enter = () => act(async () => { editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
  await visit();
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-queue-row [aria-label="Edit"]')!.click());
  await typeInComposer(editor(), ' revised');
  if (lost) {
    await enter();
    expect(writes).toEqual(['PATCH queue/q1']);
    expect(queue[0].text).toBe('Original revised');
  }
  await act(async () => beginPrivateOwnerVerification());
  await visit();
  await act(async () => { setPrivateSwrIdentity(owner); });
  await visit();
  expect(editor().textContent).toBe('Original revised');
  await enter();
  expect(writes).toEqual(Array(lost ? 2 : 1).fill('PATCH queue/q1'));
  expect(queue).toEqual([expect.objectContaining({ id: 'q1', text: 'Original revised' })]);
});
