// @vitest-environment happy-dom
// OPEND-6423: rapid duplicate Stop clicks and delayed Stop HTTP receipts must never
// overwrite a newer running turn or poison the client cache, while a failed Stop
// request remains retryable once the network recovers (REC-07-FE).
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import { SUPER_AGENT_API, type SuperAgentChat, type SuperAgentResourceCatalog } from '../../../shared/super-agent';
import {
  clearSuperAgentCache,
  isStaleSuperAgentSnapshot,
  peekCachedSuperAgentChat,
  seedCachedSuperAgentChat,
} from './superAgentClient';
import { setClientCacheOverrideForTest } from '../utils/clientCacheMode';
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

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  closed = false;
  listeners = new Map<string, ((event: MessageEvent) => void)[]>();
  constructor(readonly url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data: unknown, lastEventId = '1') {
    const payload = typeof data === 'string' ? data : JSON.stringify(data);
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data: payload, lastEventId } as MessageEvent);
    }
  }
}

const emptyResources: SuperAgentResourceCatalog = {
  counts: {
    assets: 0, brandKits: 0, officialBrandKits: 0, motionTemplates: 0, designTemplates: 0,
    skills: 0, designSkills: 0, designProjects: 0, motionProjects: 0, mediaProvidersAvailable: 0,
    workflows: 0, models: 0, games: 0,
  },
  items: [],
  generatedAt: Date.now(),
};

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function makeChatSnapshot(overrides: Partial<SuperAgentChat> & { id: string; state: SuperAgentChat['state']; updatedAt: number }): SuperAgentChat {
  return {
    title: 'Stop Guard Test',
    intent: 'game',
    engine: 'codex',
    model: 'default',
    reasoning: 'default',
    permissionMode: 'auto',
    createdAt: 1000,
    artifacts: [],
    approvals: [],
    messages: [
      { id: 'm1', role: 'user', text: 'Round 1 prompt', createdAt: 1000, status: 'completed' },
      { id: 'm2', role: 'assistant', text: 'Working on round 1', createdAt: 1001, status: overrides.state === 'running' ? 'streaming' : 'completed' },
    ],
    ...overrides,
  } as SuperAgentChat;
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;
const originalFetch = globalThis.fetch;

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  FakeEventSource.instances = [];
  vi.stubGlobal('EventSource', FakeEventSource);
  setClientCacheOverrideForTest(true);
  clearSuperAgentCache();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  root = null;
  container?.remove();
  container = null;
  globalThis.fetch = originalFetch;
  clearSuperAgentCache();
  setClientCacheOverrideForTest(null);
  vi.unstubAllGlobals();
});

function installWorkspaceFetch(handlers: {
  initialChat: SuperAgentChat;
  extraChats?: SuperAgentChat[];
  onStop: (chatId: string) => Promise<Response>;
}) {
  const stopCalls: string[] = [];
  const allChats = [handlers.initialChat, ...(handlers.extraChats ?? [])];
  const chatsById = new Map(allChats.map(chat => [chat.id, chat]));
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();

    if (url.startsWith('/cloud-api/settings/agents')) {
      return jsonResponse({ agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }] });
    }
    if (url.startsWith('/motion-api/settings/agent-runtimes')) {
      return jsonResponse({
        localDirectAvailable: true,
        defaultRuntimeId: 'local:direct',
        runtimes: [{
          id: 'local:direct',
          kind: 'local-direct',
          name: 'This computer',
          status: 'online',
          agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models: [] }],
          runnableAgentIds: ['codex'],
        }],
      });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return jsonResponse(emptyResources);
    }
    if (url === `${SUPER_AGENT_API}/preferences` && method === 'GET') {
      return jsonResponse({ preferences: {} });
    }
    if (url === `${SUPER_AGENT_API}/chats` && method === 'GET') {
      return jsonResponse({
        conversations: allChats.map(chat => ({
          id: chat.id,
          title: chat.title,
          intent: chat.intent,
          engine: chat.engine,
          state: chat.state,
          artifactCount: 0,
          messageCount: chat.messages.length,
          createdAt: chat.createdAt,
          updatedAt: chat.updatedAt,
        })),
      });
    }
    for (const [id, chat] of chatsById) {
      if (url === `${SUPER_AGENT_API}/chats/${id}` && method === 'GET') {
        return jsonResponse({ conversation: chat });
      }
      if (url === `${SUPER_AGENT_API}/chats/${id}/stop` && method === 'POST') {
        stopCalls.push(id);
        return handlers.onStop(id);
      }
    }
    return jsonResponse({});
  }) as typeof fetch;
  return { stopCalls };
}

describe('Super Agent Stop deduplication and stale snapshot guard (OPEND-6423)', () => {
  it('classifies stale snapshots accurately across timestamps, same-ms message counts, and chat IDs', () => {
    const current = makeChatSnapshot({
      id: 'chat-a',
      state: 'running',
      updatedAt: 5000,
      messages: [
        { id: 'm1', role: 'user', text: 'Round 1', createdAt: 1000, status: 'completed' },
        { id: 'm2', role: 'assistant', text: 'Cancelled', createdAt: 2000, status: 'completed' },
        { id: 'm3', role: 'user', text: 'Round 2', createdAt: 5000, status: 'completed' },
      ],
    });
    expect(isStaleSuperAgentSnapshot(current, makeChatSnapshot({ id: 'chat-a', state: 'cancelled', updatedAt: 4999 }))).toBe(true);
    // Same millisecond but fewer messages (e.g. fast round-1 receipt after round-2 message appended).
    expect(isStaleSuperAgentSnapshot(current, makeChatSnapshot({ id: 'chat-a', state: 'cancelled', updatedAt: 5000 }))).toBe(true);
    // Same millisecond with equal message count is a valid state transition (e.g. running -> cancelled).
    expect(isStaleSuperAgentSnapshot(current, { ...current, state: 'cancelled' })).toBe(false);
    // Different conversation IDs are never treated as stale relative to each other.
    expect(isStaleSuperAgentSnapshot(current, makeChatSnapshot({ id: 'chat-b', state: 'cancelled', updatedAt: 1000 }))).toBe(false);
  });
  it('refuses to overwrite a newer cached conversation snapshot with an older one', () => {
    const newer = makeChatSnapshot({
      id: 'chat-cache-1',
      state: 'running',
      updatedAt: 5000,
      messages: [
        { id: 'm1', role: 'user', text: 'Round 1', createdAt: 1000, status: 'completed' },
        { id: 'm2', role: 'assistant', text: 'Cancelled', createdAt: 2000, status: 'completed' },
        { id: 'm3', role: 'user', text: 'Round 2', createdAt: 5000, status: 'completed' },
      ],
    });
    const olderStop = makeChatSnapshot({
      id: 'chat-cache-1',
      state: 'cancelled',
      updatedAt: 3000,
      messages: [
        { id: 'm1', role: 'user', text: 'Round 1', createdAt: 1000, status: 'completed' },
        { id: 'm2', role: 'assistant', text: 'Cancelled', createdAt: 2000, status: 'completed' },
      ],
    });

    seedCachedSuperAgentChat(newer);
    seedCachedSuperAgentChat(olderStop);

    const cached = peekCachedSuperAgentChat('chat-cache-1');
    expect(cached?.state).toBe('running');
    expect(cached?.updatedAt).toBe(5000);
    expect(cached?.messages).toHaveLength(3);
  });

  it('deduplicates rapid double clicks on Stop before React re-renders', async () => {
    const chatId = '11111111-1111-4111-8111-111111111111';
    const runningR1 = makeChatSnapshot({ id: chatId, state: 'running', updatedAt: 2000 });
    const cancelledR1 = makeChatSnapshot({ id: chatId, state: 'cancelled', updatedAt: 3000 });
    const stopDeferred = deferred<Response>();
    const { stopCalls } = installWorkspaceFetch({
      initialChat: runningR1,
      onStop: () => stopDeferred.promise,
    });

    act(() => {
      root!.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={chatId}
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
    await flush();

    const stopBtn = container!.querySelector<HTMLButtonElement>('[data-stop]')!;
    expect(stopBtn).toBeTruthy();

    // Two clicks inside the same act/tick before React can disable the button.
    await act(async () => {
      stopBtn.click();
      stopBtn.click();
    });
    await flush();

    expect(stopCalls).toHaveLength(1);
    expect(container!.querySelector<HTMLButtonElement>('[data-stop]')!.disabled).toBe(true);

    // Same-turn streaming SSE progress (updatedAt advances while still on R1 user message m1)
    // must keep Stop locked and prevent a duplicate POST /stop.
    const sse = FakeEventSource.instances.at(-1)!;
    await act(async () => {
      sse.emit('chat', makeChatSnapshot({
        id: chatId,
        state: 'running',
        updatedAt: 2500,
        messages: [
          { id: 'm1', role: 'user', text: 'Round 1 prompt', createdAt: 1000, status: 'completed' },
          { id: 'm2', role: 'assistant', text: 'Still streaming before cancel settles', createdAt: 1001, status: 'streaming' },
        ],
      }), '2');
    });
    await flush();

    const stopBtnAfterTick = container!.querySelector<HTMLButtonElement>('[data-stop]')!;
    expect(stopBtnAfterTick.disabled).toBe(true);
    await act(async () => { stopBtnAfterTick.click(); });
    await flush();
    expect(stopCalls).toHaveLength(1);

    await act(async () => {
      stopDeferred.resolve(jsonResponse({ conversation: cancelledR1 }));
    });
    await flush();
    expect(container!.querySelector('[data-stop]')).toBeNull();
  });

  it('ignores a delayed stale Stop HTTP receipt once a newer running turn has arrived', async () => {
    const chatId = '22222222-2222-4222-8222-222222222222';
    const runningR1 = makeChatSnapshot({ id: chatId, state: 'running', updatedAt: 2000 });
    const staleStopR1 = makeChatSnapshot({ id: chatId, state: 'cancelled', updatedAt: 3000 });
    const runningR2 = makeChatSnapshot({
      id: chatId,
      state: 'running',
      updatedAt: 5000,
      messages: [
        { id: 'm1', role: 'user', text: 'Round 1 prompt', createdAt: 1000, status: 'completed' },
        { id: 'm2', role: 'assistant', text: 'Cancelled R1', createdAt: 2000, status: 'completed' },
        { id: 'm3', role: 'user', text: 'Round 2 unique prompt', createdAt: 4500, status: 'completed' },
        { id: 'm4', role: 'assistant', text: 'Running R2 reply', createdAt: 5000, status: 'streaming' },
      ],
    });
    const stopDeferred = deferred<Response>();
    const stopR2Deferred = deferred<Response>();
    let stopAttempt = 0;
    const { stopCalls } = installWorkspaceFetch({
      initialChat: runningR1,
      onStop: () => (++stopAttempt === 1 ? stopDeferred.promise : stopR2Deferred.promise),
    });

    act(() => {
      root!.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={chatId}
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
    await flush();

    const stopBtn = container!.querySelector<HTMLButtonElement>('[data-stop]')!;
    await act(async () => { stopBtn.click(); });
    await flush();

    // Newer running turn R2 arrives over SSE while the old Stop HTTP receipt is still delayed.
    const sse = FakeEventSource.instances.at(-1)!;
    await act(async () => { sse.emit('chat', runningR2, '2'); });
    await vi.waitFor(() => {
      expect(container!.textContent).toContain('Round 2 unique prompt');
      expect(container!.querySelector('[data-stop]')).toBeTruthy();
    });

    // Delayed Stop receipt from R1 finally resolves; it must NOT overwrite R2 in UI or cache,
    // and Stop must remain enabled so the user can stop R2 cleanly.
    await act(async () => {
      stopDeferred.resolve(jsonResponse({ conversation: staleStopR1 }));
    });
    await flush();

    expect(container!.textContent).toContain('Round 2 unique prompt');
    const r2StopBtn = container!.querySelector<HTMLButtonElement>('[data-stop]')!;
    expect(r2StopBtn).toBeTruthy();
    expect(r2StopBtn.disabled).toBe(false);
    expect(peekCachedSuperAgentChat(chatId)?.updatedAt).toBe(5000);
    expect(peekCachedSuperAgentChat(chatId)?.state).toBe('running');

    await act(async () => { r2StopBtn.click(); });
    await flush();
    expect(stopCalls).toHaveLength(2);
    await act(async () => {
      stopR2Deferred.resolve(jsonResponse({ conversation: { ...runningR2, state: 'cancelled', updatedAt: 6000 } }));
    });
    await flush();
    expect(container!.querySelector('[data-stop]')).toBeNull();
  });

  it('keeps Stop retryable after an offline/network or HTTP 500 failure (REC-07-FE)', async () => {
    const chatId = '33333333-3333-4333-8333-333333333333';
    const runningR1 = makeChatSnapshot({ id: chatId, state: 'running', updatedAt: 2000 });
    const cancelledR1 = makeChatSnapshot({ id: chatId, state: 'cancelled', updatedAt: 3000 });
    let attempt = 0;
    const { stopCalls } = installWorkspaceFetch({
      initialChat: runningR1,
      onStop: async () => {
        attempt++;
        if (attempt === 1) throw new TypeError('Failed to fetch');
        if (attempt === 2) return jsonResponse({ error: 'Upstream unavailable' }, 500);
        return jsonResponse({ conversation: cancelledR1 });
      },
    });

    act(() => {
      root!.render(
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={chatId}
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
    await flush();

    const stopBtn = container!.querySelector<HTMLButtonElement>('[data-stop]')!;
    await act(async () => { stopBtn.click(); });
    await flush();

    expect(stopCalls).toHaveLength(1);
    const retryAfterOffline = container!.querySelector<HTMLButtonElement>('[data-stop]')!;
    expect(retryAfterOffline.disabled).toBe(false);

    await act(async () => { retryAfterOffline.click(); });
    await flush();

    expect(stopCalls).toHaveLength(2);
    const retryAfter500 = container!.querySelector<HTMLButtonElement>('[data-stop]')!;
    expect(retryAfter500.disabled).toBe(false);

    await act(async () => { retryAfter500.click(); });
    await flush();

    expect(stopCalls).toHaveLength(3);
    expect(container!.querySelector('[data-stop]')).toBeNull();
  });

  it('does not hijack a blank new task when an in-flight Stop for a previous chat resolves late', async () => {
    const chatId = '44444444-4444-4444-8444-444444444444';
    const runningR1 = makeChatSnapshot({ id: chatId, state: 'running', updatedAt: 2000 });
    const cancelledR1 = makeChatSnapshot({ id: chatId, state: 'cancelled', updatedAt: 3000 });
    const stopDeferred = deferred<Response>();
    installWorkspaceFetch({
      initialChat: runningR1,
      onStop: () => stopDeferred.promise,
    });

    let leaveToNewTask!: () => void;
    function RouteHarness() {
      const [currentChatId, setCurrentChatId] = useState<string | null>(chatId);
      leaveToNewTask = () => setCurrentChatId(null);
      return (
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={currentChatId}
            onChatIdChange={next => setCurrentChatId(next)}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<RouteHarness />); });
    await vi.waitFor(() => {
      expect(container!.textContent).toContain('Round 1 prompt');
    });

    const stopBtn = container!.querySelector<HTMLButtonElement>('[data-stop]')!;
    await act(async () => { stopBtn.click(); });
    await flush();

    // User switches to blank new task before the old Stop response returns.
    await act(async () => { leaveToNewTask(); });
    await flush();
    expect(container!.textContent).not.toContain('Round 1 prompt');

    // Delayed Stop receipt resolves for the abandoned chat; blank new task must remain empty.
    await act(async () => {
      stopDeferred.resolve(jsonResponse({ conversation: cancelledR1 }));
    });
    await flush();

    expect(container!.textContent).not.toContain('Round 1 prompt');
  });

  it('keeps Stop unlocked in Chat B while Chat A Stop is pending and ignores Chat A late receipt', async () => {
    const chatAId = '55555555-5555-4555-8555-555555555555';
    const chatBId = '66666666-6666-4666-8666-666666666666';
    const runningA = makeChatSnapshot({
      id: chatAId,
      title: 'Chat A',
      state: 'running',
      updatedAt: 2000,
      messages: [{ id: 'a1', role: 'user', text: 'Chat A prompt', createdAt: 1000, status: 'completed' }],
    });
    const runningB = makeChatSnapshot({
      id: chatBId,
      title: 'Chat B',
      state: 'running',
      updatedAt: 2500,
      messages: [{ id: 'b1', role: 'user', text: 'Chat B prompt', createdAt: 2000, status: 'completed' }],
    });
    const stopA = deferred<Response>();
    const stopB = deferred<Response>();
    const { stopCalls } = installWorkspaceFetch({
      initialChat: runningA,
      extraChats: [runningB],
      onStop: id => (id === chatAId ? stopA.promise : stopB.promise),
    });

    let switchToB!: () => void;
    function RouteHarness() {
      const [currentChatId, setCurrentChatId] = useState<string | null>(chatAId);
      switchToB = () => setCurrentChatId(chatBId);
      return (
        <I18nProvider initialLocale="en">
          <SuperAgentWorkspace
            active
            chatId={currentChatId}
            onChatIdChange={next => setCurrentChatId(next)}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>
      );
    }

    act(() => { root!.render(<RouteHarness />); });
    await vi.waitFor(() => { expect(container!.textContent).toContain('Chat A prompt'); });

    await act(async () => { container!.querySelector<HTMLButtonElement>('[data-stop]')!.click(); });
    await flush();

    // Switch to Chat B while Chat A's Stop is still pending.
    await act(async () => { switchToB(); });
    await vi.waitFor(() => { expect(container!.textContent).toContain('Chat B prompt'); });

    // Chat B's Stop button must NOT be blocked by Chat A's pending Stop.
    const stopBtnB = container!.querySelector<HTMLButtonElement>('[data-stop]')!;
    expect(stopBtnB.disabled).toBe(false);

    // Chat A's Stop resolves late; Chat B must remain visible and running.
    await act(async () => {
      stopA.resolve(jsonResponse({ conversation: { ...runningA, state: 'cancelled', updatedAt: 3000 } }));
    });
    await flush();
    expect(container!.textContent).toContain('Chat B prompt');
    expect(container!.querySelector('[data-stop]')).toBeTruthy();

    // Stopping Chat B works cleanly.
    await act(async () => { stopBtnB.click(); });
    await flush();
    expect(stopCalls).toEqual([chatAId, chatBId]);
    await act(async () => {
      stopB.resolve(jsonResponse({ conversation: { ...runningB, state: 'cancelled', updatedAt: 4000 } }));
    });
    await flush();
    expect(container!.querySelector('[data-stop]')).toBeNull();
  });
});
