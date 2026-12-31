// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PILOT_AGENT_ID, PILOT_RUNTIME_ID } from '../../../shared/agent-runtimes';
import { SUPER_AGENT_API } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { resetAccountSummaryCacheForTest, useAccountSummary } from '../motion/AccountSettings';
import { getMonetizationGateSnapshot } from '../motion/monetization/monetizationGateBus';
import { EntitlementModalHost } from '../motion/EntitlementModalHost';
import { markExternalCheckoutPending } from '../motion/entitlementModalBus';
import { AgentSettings } from '../motion/AgentSettings';
import { dispatchPrivateAccountChanged, setPrivateSwrIdentity } from '../motion/swrCache';
import { notifyRuntimesChanged, resetAgentRuntimesCacheForTest, useAgentRuntimes } from '../motion/useAgentRuntimes';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { clearSuperAgentCache } from './superAgentClient';
import { SuperAgentWorkspace } from './SuperAgentWorkspace';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class MockEventSource {
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

const PILOT_AGENT = {
  id: PILOT_AGENT_ID,
  label: 'Cloud',
  bin: PILOT_AGENT_ID,
  icon: 'cloud',
  installed: true,
  auth: 'signed-in',
  models: [{ id: 'provider/a', label: 'Model A', default: true }],
};

const EMPTY_RESOURCES = {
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
  setCachedCloudDisklessMode(true);
  setCloudAuthHint(null);
  setPrivateSwrIdentity(null);
  resetAccountSummaryCacheForTest();
  resetAgentRuntimesCacheForTest();
  clearSuperAgentCache();
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  document.head.querySelectorAll('meta[name="openmotion-auth"]').forEach(node => node.remove());
  document.body.innerHTML = '';
  globalThis.fetch = originalFetch;
  (globalThis as { EventSource?: unknown }).EventSource = originalEventSource;
  setCloudAuthHint(null);
  setCachedCloudDisklessMode(null);
  setPrivateSwrIdentity(null);
  resetAccountSummaryCacheForTest();
  resetAgentRuntimesCacheForTest();
  clearSuperAgentCache();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function makeRuntimesPayload(online = true) {
  return {
    deploymentMode: 'cloud',
    publicOrigin: 'https://opengame.invalid',
    localDirectAvailable: false,
    defaultRuntimeId: PILOT_RUNTIME_ID,
    runtimes: [{
      id: PILOT_RUNTIME_ID,
      kind: 'remote-service',
      name: 'Cloud',
      status: online ? 'online' : 'offline',
      agents: [PILOT_AGENT],
      runnableAgentIds: online ? [PILOT_AGENT_ID] : [],
    }],
    tokens: [],
  };
}

function installCloudFetchMock(options?: {
  deferFirstRuntimes?: boolean;
  runtimesOnline?: boolean;
  preview?: () => boolean;
}) {
  let runtimeCalls = 0;
  let resolveFirstRuntimes: ((response: Response) => void) | null = null;
  let rejectFirstRuntimes: ((error: Error) => void) | null = null;
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith('/cloud-api/agent-runtimes')) {
      runtimeCalls += 1;
      if (runtimeCalls === 1 && options?.deferFirstRuntimes) {
        return await new Promise<Response>((resolve, reject) => {
          resolveFirstRuntimes = resolve;
          rejectFirstRuntimes = reject;
        });
      }
      const payload = makeRuntimesPayload(options?.runtimesOnline ?? true);
      if (options?.preview) {
        const agent = options.preview()
          ? { ...PILOT_AGENT, previewModels: [{ provider: 'provider', id: 'b', label: 'Model B', minPlan: 'go' }] }
          : { ...PILOT_AGENT, models: [...PILOT_AGENT.models, { id: 'provider/b', label: 'Model B', default: false }] };
        payload.runtimes[0].agents = [agent];
      }
      return Response.json(payload);
    }
    if (url.startsWith('/cloud-api/account/summary')) {
      return Response.json({
        authenticated: true,
        user: { id: 'signed-in-user', email: 'user@example.test' },
        activeWorkspace: { id: 'ws-1', slug: 'ws-1', name: 'Personal', role: 'owner' },
        billing: { plan: 'plus' },
      });
    }
    if (url.startsWith('/cloud-api/settings/agents')) {
      return Response.json({ agents: [], default: null });
    }
    if (url.startsWith('/cloud-api/games')) {
      return Response.json({ games: [], counts: {}, total: 0, nextOffset: null });
    }
    if (url.startsWith(`${SUPER_AGENT_API}/resources`)) {
      return Response.json(EMPTY_RESOURCES);
    }
    if (url === `${SUPER_AGENT_API}/preferences`) {
      return Response.json({ preferences: { autoMultimodalGeneration: true, cloudModel: 'provider/a' } });
    }
    if (url === `${SUPER_AGENT_API}/chats`) {
      return Response.json({ conversations: [] });
    }
    return Response.json({});
  });
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  return {
    fetchMock,
    runtimeCalls: () => runtimeCalls,
    resolveFirstRuntimes: () => {
      resolveFirstRuntimes?.(Response.json(makeRuntimesPayload(options?.runtimesOnline ?? true)));
      resolveFirstRuntimes = null;
      rejectFirstRuntimes = null;
    },
    rejectFirstRuntimes: (error = new Error('transient network failure')) => {
      rejectFirstRuntimes?.(error);
      resolveFirstRuntimes = null;
      rejectFirstRuntimes = null;
    },
  };
}

function renderWorkspace(props: {
  active: boolean;
  chatId?: string | null;
  requestedMode?: 'game' | null;
  isGameStudioRoute?: boolean;
  withAccountSummary?: boolean;
  withAgentSettings?: boolean;
}) {
  const AccountBridge = () => {
    useAccountSummary();
    return null;
  };
  root.render(
    <I18nProvider initialLocale="en">
      {props.withAccountSummary && <AccountBridge />}
      {props.withAgentSettings && <AgentSettings />}
      <SuperAgentWorkspace
        active={props.active}
        chatId={props.chatId ?? null}
        requestedMode={props.requestedMode ?? 'game'}
        isGameStudioRoute={props.isGameStudioRoute ?? true}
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
}

it('fetches /cloud-api/agent-runtimes only once on cold initial mount with active=true (OPEND-6709)', async () => {
  const mock = installCloudFetchMock({ deferFirstRuntimes: true });

  await act(async () => {
    renderWorkspace({ active: true, withAccountSummary: true });
  });

  // While the first mount request is still in-flight, SuperAgentWorkspace activation must NOT
  // invalidate it and fire a duplicate request.
  expect(mock.runtimeCalls()).toBe(1);

  await act(async () => {
    mock.resolveFirstRuntimes();
  });

  expect(mock.runtimeCalls()).toBe(1);
});

it('fetches /cloud-api/agent-runtimes only once when SuperAgentWorkspace and AgentSettings mount together (OPEND-6709)', async () => {
  const mock = installCloudFetchMock({ deferFirstRuntimes: true });

  await act(async () => {
    renderWorkspace({ active: true, withAgentSettings: true });
  });

  expect(mock.runtimeCalls()).toBe(1);

  await act(async () => {
    mock.resolveFirstRuntimes();
  });

  expect(mock.runtimeCalls()).toBe(1);
});

it('keeps agent-runtimes deduplicated on quick re-activation, refreshes after >15s backgrounding, on explicit refresh, and on real account switch (OPEND-6709)', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-10T00:00:00Z'));
  const mock = installCloudFetchMock({ runtimesOnline: false });

  await act(async () => {
    renderWorkspace({ active: true });
  });
  expect(mock.runtimeCalls()).toBe(1);

  // Background and re-activate within 15s: no extra fetch.
  await act(async () => {
    renderWorkspace({ active: false });
  });
  await act(async () => {
    vi.advanceTimersByTime(5_000);
  });
  await act(async () => {
    renderWorkspace({ active: true });
  });
  expect(mock.runtimeCalls()).toBe(1);

  // Background and re-activate after >15s: must refresh stale runtimes.
  await act(async () => {
    renderWorkspace({ active: false });
  });
  await act(async () => {
    vi.advanceTimersByTime(16_000);
  });
  await act(async () => {
    renderWorkspace({ active: true });
  });
  expect(mock.runtimeCalls()).toBe(2);

  // Explicit Retry / refreshRuntimes() from the model picker must bypass the 5s cache immediately.
  const modelTrigger = container.querySelector<HTMLButtonElement>('.om-sa-composer .om-sa-model-trigger')
    ?? container.querySelector<HTMLButtonElement>('.om-sa-model-trigger');
  expect(modelTrigger).toBeTruthy();
  await act(async () => {
    modelTrigger!.click();
  });
  const retryButton = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-model-empty-cta')]
    .find(button => button.textContent?.includes('Retry'));
  expect(retryButton).toBeTruthy();
  await act(async () => {
    retryButton!.click();
  });
  expect(mock.runtimeCalls()).toBe(3);

  // Real account switch (`motion:account-changed`) must still refresh immediately.
  await act(async () => {
    window.dispatchEvent(new Event('motion:account-changed'));
  });
  expect(mock.runtimeCalls()).toBe(4);
});

it('fetches authenticated agent-runtimes only once when a mounted cloud guest signs in (OPEND-6709)', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-10T00:00:00Z'));
  const meta = document.createElement('meta');
  meta.name = 'openmotion-auth';
  meta.content = 'guest';
  document.head.appendChild(meta);

  const mock = installCloudFetchMock();

  await act(async () => {
    renderWorkspace({ active: true });
  });
  expect(mock.runtimeCalls()).toBe(1);

  // Guest stays on the page for >15s and then signs in (`cloudGuest: true -> false`).
  await act(async () => {
    vi.advanceTimersByTime(20_000);
  });
  await act(async () => {
    setCloudAuthHint('authenticated');
  });

  // 1 guest fetch + 1 authenticated fetch (SuperAgentWorkspace activation must not fire a 2nd).
  expect(mock.runtimeCalls()).toBe(2);
});

it('fetches /cloud-api/agent-runtimes only once on SPA entry after account hydration and on /agent/:chatId cold load (OPEND-6709)', async () => {
  const mock = installCloudFetchMock();
  const chatId = '22222222-2222-4222-8222-222222222222';
  const baseFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === `${SUPER_AGENT_API}/chats/${chatId}`) {
      return Response.json({
        conversation: {
          id: chatId,
          title: 'Existing chat',
          runtimeId: PILOT_RUNTIME_ID,
          engine: PILOT_AGENT_ID,
          model: 'provider/a',
          permissionMode: 'auto',
          createdAt: 1000,
          updatedAt: 2000,
          state: 'idle',
          messages: [],
          artifacts: [],
          approvals: [],
        },
      });
    }
    return baseFetch(input, init);
  }) as unknown as typeof fetch;

  // Simulate /explore hydrating account first, then SPA navigating to /agent/:chatId.
  const AccountOnly = () => {
    useAccountSummary();
    return null;
  };
  await act(async () => {
    root.render(<AccountOnly />);
  });
  expect(mock.runtimeCalls()).toBe(0);

  await act(async () => {
    renderWorkspace({
      active: true,
      chatId,
      requestedMode: null,
      isGameStudioRoute: false,
      withAccountSummary: true,
    });
  });

  expect(mock.runtimeCalls()).toBe(1);
});

it('supports passive refresh({ force: false }) without invalidating in-flight or fresh cache while default refresh() forces a fetch (OPEND-6709)', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-10T00:00:00Z'));
  const mock = installCloudFetchMock({ deferFirstRuntimes: true });

  let latestRefresh!: ReturnType<typeof useAgentRuntimes>['refresh'];
  let renderCount = 0;
  let latestLoading = false;
  const Harness = () => {
    renderCount += 1;
    const state = useAgentRuntimes();
    latestRefresh = state.refresh;
    latestLoading = state.loading;
    return null;
  };

  await act(async () => {
    root.render(<Harness />);
  });
  expect(mock.runtimeCalls()).toBe(1);
  expect(latestLoading).toBe(true);

  // Passive refresh while in-flight must reuse the exact in-flight request without
  // bumping revision or re-rendering the initiating hook.
  const rendersBeforePassiveRefresh = renderCount;
  await act(async () => {
    latestRefresh({ force: false });
  });
  expect(renderCount).toBe(rendersBeforePassiveRefresh);
  expect(latestLoading).toBe(true);
  expect(mock.runtimeCalls()).toBe(1);

  await act(async () => {
    mock.resolveFirstRuntimes();
  });
  expect(mock.runtimeCalls()).toBe(1);
  expect(latestLoading).toBe(false);

  // Passive refresh while cache is fresh (<5s) must reuse cache without re-rendering.
  await act(async () => {
    vi.advanceTimersByTime(2_000);
  });
  const rendersBeforeFreshCacheRefresh = renderCount;
  await act(async () => {
    latestRefresh({ force: false });
  });
  expect(renderCount).toBe(rendersBeforeFreshCacheRefresh);
  expect(mock.runtimeCalls()).toBe(1);

  // Default explicit refresh() bypasses the fresh cache immediately.
  await act(async () => {
    latestRefresh();
  });
  expect(mock.runtimeCalls()).toBe(2);

  // Passive refresh after cache expires (>=5s) performs a fresh fetch.
  await act(async () => {
    vi.advanceTimersByTime(6_000);
  });
  await act(async () => {
    latestRefresh({ force: false });
  });
  expect(mock.runtimeCalls()).toBe(3);
});

it('does not trigger a duplicate GET or hook state reset when passive refresh({ force: false }) overlaps an in-flight rejection (OPEND-6709)', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-10T00:00:00Z'));
  const mock = installCloudFetchMock({ deferFirstRuntimes: true });

  let latestRefresh!: ReturnType<typeof useAgentRuntimes>['refresh'];
  let renderCount = 0;
  let latestState: { loading: boolean; error: boolean; hasData: boolean } = { loading: false, error: false, hasData: false };
  const Harness = () => {
    renderCount += 1;
    const state = useAgentRuntimes();
    latestRefresh = state.refresh;
    latestState = { loading: state.loading, error: state.error, hasData: Boolean(state.data) };
    return null;
  };

  await act(async () => {
    root.render(<Harness />);
  });
  expect(mock.runtimeCalls()).toBe(1);
  const rendersBeforePassiveRefresh = renderCount;

  // Call passive refresh while the initiating request is in-flight, then reject that in-flight
  // request before the 1.5s transient retry timer elapses. Because passive refresh is a no-op
  // for the initiating hook, no revision bump or immediate 2nd GET occurs.
  await act(async () => {
    latestRefresh({ force: false });
    mock.rejectFirstRuntimes();
  });

  expect(renderCount).toBe(rendersBeforePassiveRefresh);
  expect(latestState).toEqual({ loading: true, error: false, hasData: false });
  expect(mock.runtimeCalls()).toBe(1);

  // Once the transient retry delay elapses, the normal single retry fires and recovers cleanly.
  await act(async () => {
    vi.advanceTimersByTime(1_500);
  });
  expect(mock.runtimeCalls()).toBe(2);
  expect(latestState).toEqual({ loading: false, error: false, hasData: true });
});

function emptyGrantResponse() {
  const payload = makeRuntimesPayload();
  Object.assign(payload.runtimes[0], {
    emptyModelGrant: true, runnableAgentIds: [], agents: [{ ...PILOT_AGENT, models: [] }],
  });
  return Response.json(payload);
}

async function switchScope(userId: string, workspaceId: string) {
  await act(async () => {
    setPrivateSwrIdentity({ userId, workspaceId });
    dispatchPrivateAccountChanged(false);
  });
}

it.each([
  ['account', 'b', 'one'],
  ['workspace', 'a', 'two'],
])('retires empty grants when switching %s even if both directory attempts fail', async (_, userId, workspaceId) => {
  vi.useFakeTimers();
  setPrivateSwrIdentity({ userId: 'a', workspaceId: 'one' });
  const fetchDirectory = vi.fn(async () => new Response(null, { status: 503 }))
    .mockResolvedValueOnce(emptyGrantResponse());
  globalThis.fetch = fetchDirectory;
  let state!: ReturnType<typeof useAgentRuntimes>;
  function Harness() {
    state = useAgentRuntimes();
    return null;
  }
  await act(async () => { root.render(<Harness />); });
  expect(state.data?.runtimes[0]?.emptyModelGrant).toBe(true);
  await switchScope(userId, workspaceId);
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  expect(fetchDirectory).toHaveBeenCalledTimes(3);
  expect(state.data).toBeNull();
  expect(state.error).toBe(true);
  expect(state.loading).toBe(false);

  await switchScope('a', 'one');
  await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  expect(state.data).toBeNull();
  expect(state.error).toBe(true);
  fetchDirectory.mockResolvedValueOnce(emptyGrantResponse());
  await act(async () => { state.refresh(); });
  expect(state.data?.runtimes[0]?.emptyModelGrant).toBe(true);
  expect(state.error).toBe(false);
});

it('ignores a late empty grant from the previous account', async () => {
  setPrivateSwrIdentity({ userId: 'a', workspaceId: 'one' });
  let finish!: (response: Response) => void;
  globalThis.fetch = vi.fn(async () => Response.json(makeRuntimesPayload()))
    .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
  let state!: ReturnType<typeof useAgentRuntimes>;
  function Harness() {
    state = useAgentRuntimes();
    return null;
  }
  await act(async () => { root.render(<Harness />); });
  await switchScope('b', 'one');
  expect(state.data).toEqual(makeRuntimesPayload());
  await act(async () => { finish(emptyGrantResponse()); });
  expect(state.data).toEqual(makeRuntimesPayload());
});

function foregroundEvent(type: 'focus' | 'visibilitychange') {
  const target = type === 'focus' ? window : document;
  return act(async () => { target.dispatchEvent(new Event(type)); });
}

it('refreshes the open picker after upgrade even inside the focus throttle window', async () => {
  const modelPickerMenu = await import('../motion/ModelPickerMenu');
  const openPricingSpy = vi.spyOn(modelPickerMenu, 'openModelPickerPricing').mockReturnValue('https://console.example.invalid');
  let preview = true;
  const mock = installCloudFetchMock({ preview: () => preview });
  await act(async () => renderWorkspace({ active: true }));
  const open = () => act(async () => container.querySelector<HTMLButtonElement>('.om-sa-model-trigger')!.click());
  await open();
  const locked = () => document.querySelector<HTMLButtonElement>('[data-locked] [role="option"]');
  expect(locked()?.textContent).toContain('Model B');
  await act(async () => locked()!.click());
  expect(getMonetizationGateSnapshot()).toBeNull();
  expect(openPricingSpy).toHaveBeenCalledWith(expect.objectContaining({ recommendedPlan: 'plus', studioId: 'game' }));
  await open();
  await foregroundEvent('focus');
  const reads = mock.runtimeCalls();
  preview = false;
  await act(async () => { notifyRuntimesChanged(); });
  expect(mock.runtimeCalls()).toBe(reads + 1);
  expect(locked()).toBeNull();
  expect(document.querySelector('.om-sa-model-list')?.textContent).toContain('Model B');
});

it('shares throttled foreground reads across subscribers and ignores hidden tabs', async () => {
  vi.useFakeTimers();
  const mock = installCloudFetchMock();
  await act(async () => renderWorkspace({ active: true, withAgentSettings: true }));
  await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-model-trigger')!.click());
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  await foregroundEvent('visibilitychange');
  expect(mock.runtimeCalls()).toBe(1);
  visible.mockReturnValue('visible');
  await foregroundEvent('visibilitychange');
  await foregroundEvent('focus');
  expect(mock.runtimeCalls()).toBe(2);
  vi.advanceTimersByTime(5000);
  await foregroundEvent('focus');
  expect(mock.runtimeCalls()).toBe(3);
});

it('skips ordinary tab returns but unlocks models after external checkout with the picker closed', async () => {
  let preview = true;
  const mock = installCloudFetchMock({ preview: () => preview });
  const Subscriber = () => {
    const { data } = useAgentRuntimes();
    return <span>{data?.runtimes[0].agents[0].models.map(model => model.label).join(',')}</span>;
  };
  await act(async () => root.render(<><Subscriber /><EntitlementModalHost /></>));
  await foregroundEvent('visibilitychange');
  await foregroundEvent('focus');
  expect(mock.runtimeCalls()).toBe(1);
  expect(container.textContent).not.toContain('Model B');
  markExternalCheckoutPending('header_pricing', '11111111-1111-4111-8111-111111111111');
  preview = false;
  await foregroundEvent('focus');
  expect(mock.runtimeCalls()).toBe(2);
  expect(container.textContent).toContain('Model B');
});

it('keeps loaded models visible without a loading state during background refresh', async () => {
  installCloudFetchMock();
  let latest!: ReturnType<typeof useAgentRuntimes>;
  const Subscriber = () => { latest = useAgentRuntimes(); return null; };
  await act(async () => root.render(<Subscriber />));
  const previous = latest.data;
  expect(previous).toBeTruthy();
  const request = Promise.withResolvers<Response>();
  globalThis.fetch = () => request.promise;
  await act(async () => notifyRuntimesChanged());
  expect(latest.data).toBe(previous);
  expect(latest.loading).toBe(false);
  await act(async () => request.resolve(Response.json(makeRuntimesPayload(true))));
  expect(latest.data).not.toBe(previous);
});

it('hydrates newly mounted route pickers synchronously from the warm runtimes cache without flashing loading', async () => {
  const mock = installCloudFetchMock();
  const initialStates: Array<{ hasData: boolean; loading: boolean }> = [];
  const FirstSubscriber = () => { useAgentRuntimes(); return null; };
  const SecondSubscriber = () => {
    const { data, loading } = useAgentRuntimes();
    if (initialStates.length === 0) {
      initialStates.push({ hasData: Boolean(data), loading });
    }
    return null;
  };
  await act(async () => root.render(<FirstSubscriber />));
  expect(mock.runtimeCalls()).toBe(1);
  await act(async () => root.render(<><FirstSubscriber /><SecondSubscriber /></>));
  expect(initialStates).toEqual([{ hasData: true, loading: false }]);
  expect(mock.runtimeCalls()).toBe(1);
});
