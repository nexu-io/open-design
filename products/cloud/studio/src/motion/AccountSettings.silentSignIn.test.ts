// @vitest-environment jsdom
import { act, createElement, Fragment } from 'react';
import { flushSync } from 'react-dom';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

const hooks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: hooks.request }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
vi.mock('./entitlementModalBus', async importOriginal => ({
  ...await importOriginal<typeof import('./entitlementModalBus')>(),
  isCloudWebMode: () => true,
}));

import * as motionLane from '../utils/motionLane';
import { resetOdSessionChannelForTest } from './odSessionChannel';
import { getCloudAuthHint, setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { markHostedAccountSignedOut, readHostedAccountSummary, resetAccountSummaryCacheForTest, signOutHostedAccount, useAccountSummary } from './AccountSettings';
import { isOdSilentSignInOptedOut, isOdSilentSignInPending, odSilentSignInFrame, odSilentSignInPage, optOutOfOdSilentSignIn, resetOdSilentSignInForTest } from './odSilentSignIn';
import { dispatchPrivateAccountChanged, setPrivateSwrIdentity } from './swrCache';
import { resetAgentRuntimesCacheForTest, useAgentRuntimes } from './useAgentRuntimes';

const originalRun = odSilentSignInFrame.run;
const unauthorized = () => Object.assign(new Error('Unauthorized'), { status: 401 });
const signedInSummary = { authenticated: true, user: { id: 'u1', email: 'a@example.test', displayName: 'A' } };

beforeEach(() => {
  resetOdSilentSignInForTest();
  resetAccountSummaryCacheForTest();
  window.localStorage.clear();
  hooks.request.mockReset();
});

afterEach(() => {
  odSilentSignInFrame.run = originalRun;
});

it('adopts an OpenDesign session in the background and publishes the signed-in account', async () => {
  hooks.request.mockRejectedValueOnce(unauthorized()).mockResolvedValueOnce(signedInSummary);
  let pendingDuringSync = false;
  odSilentSignInFrame.run = vi.fn(async () => { await Promise.resolve(); pendingDuringSync = isOdSilentSignInPending(); return true; });

  const account = await readHostedAccountSummary(false, true);
  expect(pendingDuringSync).toBe(true);
  expect(odSilentSignInFrame.run).toHaveBeenCalledTimes(1);
  expect(account?.state).toBe('signed-in');
  expect(isOdSilentSignInPending()).toBe(false);
});

it('publishes signed-out after the sync when there is no OpenDesign session', async () => {
  hooks.request.mockRejectedValue(unauthorized());
  odSilentSignInFrame.run = vi.fn(async () => false);

  const account = await readHostedAccountSummary(false, true);
  expect(account?.state).toBe('signed-out');
  expect(odSilentSignInFrame.run).toHaveBeenCalledTimes(1);
  // Later reads in the same page never start another sync.
  expect((await readHostedAccountSummary(false, true))?.state).toBe('signed-out');
  expect(odSilentSignInFrame.run).toHaveBeenCalledTimes(1);
});

it('does not sync after a manual sign-out', async () => {
  hooks.request.mockRejectedValue(unauthorized());
  odSilentSignInFrame.run = vi.fn(async () => false);
  optOutOfOdSilentSignIn();

  expect((await readHostedAccountSummary(false, true))?.state).toBe('signed-out');
  expect(odSilentSignInFrame.run).not.toHaveBeenCalled();
});

function simulateBrowserFocus(target: EventTarget) {
  target.dispatchEvent(new FocusEvent('focus'));
}

it('ODSM-157 ignores a late silent frame failure after explicit logout and stays signed out on reload', async () => {
  const base = document.createElement('meta');
  base.name = 'od-public-base';
  base.content = '/studio';
  base.dataset.origin = location.origin;
  base.dataset.api = base.dataset.auth = base.dataset.assets = '/studio';
  document.head.append(base);
  resetPublicBaseCache();
  const navigate = vi.spyOn(odSilentSignInPage, 'navigate').mockImplementation(() => {});
  const redirect = vi.spyOn(motionLane, 'redirectAfterLogout').mockImplementation(() => {});
  const logout = vi.fn().mockResolvedValue(Response.json({ ok: true }));
  vi.stubGlobal('fetch', logout);
  let failFrame!: (authenticated: boolean) => void;
  odSilentSignInFrame.run = vi.fn(() => new Promise<boolean>(resolve => { failFrame = resolve; }));
  try {
    const pending = readHostedAccountSummary(false, true, true);
    expect(isOdSilentSignInPending()).toBe(true);
    expect(odSilentSignInFrame.run).toHaveBeenCalledWith(expect.stringContaining('/studio/auth/login?'), expect.any(Number));
    expect(isOdSilentSignInOptedOut()).toBe(false);

    expect((await signOutHostedAccount()).state).toBe('signed-out');
    expect(logout).toHaveBeenCalledWith('/auth/logout', expect.objectContaining({ method: 'POST' }));
    expect(redirect).toHaveBeenCalledOnce();
    expect(isOdSilentSignInOptedOut()).toBe(true);
    failFrame(false);
    expect((await pending).state).toBe('signed-out');
    expect(isOdSilentSignInPending()).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    simulateBrowserFocus(window);
    hooks.request.mockRejectedValueOnce(unauthorized());
    expect((await readHostedAccountSummary(false, true)).state).toBe('signed-out');

    // A reload resets page-local guards, but keeps the browser's logout preference.
    resetOdSilentSignInForTest();
    resetAccountSummaryCacheForTest();
    hooks.request.mockRejectedValueOnce(unauthorized());
    expect((await readHostedAccountSummary(false, true)).state).toBe('signed-out');
    expect(hooks.request).toHaveBeenCalledTimes(2);
    expect(odSilentSignInFrame.run).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
  } finally {
    resetOdSessionChannelForTest();
    base.remove();
    resetPublicBaseCache();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

it('keeps the hosted guest shell free of private account reads when silent sign-in misses', async () => {
  odSilentSignInFrame.run = vi.fn(async () => false);
  expect((await readHostedAccountSummary(false, true, true)).state).toBe('signed-out');
  expect(hooks.request).not.toHaveBeenCalled();
});

async function mountAgentHeader() {
  const { ApplicationAccountMenu } = await import('./ApplicationChrome');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setCachedCloudDisklessMode(true);
  const host = document.createElement('div');
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
  });
  await act(async () => root.render(createElement(ApplicationAccountMenu, {
    settings: null, openSettings: vi.fn(), trackingPage: 'creative_studio',
  })));
  expect(host.querySelector('button')).toBeNull();
  expect(host.querySelector('[data-slot="skeleton-block"][aria-hidden="true"]')).not.toBeNull();
  return host;
}

it.each(['unknown', 'guest'] as const)('shows only Sign in after the Agent header resolves a visitor (%s hint)', async hint => {
  setCloudAuthHint(hint);
  const summary = Promise.withResolvers<never>();
  hooks.request.mockReturnValue(summary.promise);
  const frame = Promise.withResolvers<boolean>();
  odSilentSignInFrame.run = vi.fn(() => frame.promise);
  const host = await mountAgentHeader();
  if (hint === 'unknown') await act(async () => summary.reject(unauthorized()));
  expect(isOdSilentSignInPending()).toBe(true);
  expect(host.querySelector('button')).toBeNull();
  await act(async () => frame.resolve(false));
  expect(host.querySelector('[data-slot="skeleton-block"]')).toBeNull();
  expect(host.querySelector('[aria-label="Account menu"]')).toBeNull();
  expect(host.querySelector('button')?.textContent).toBe('Sign in');
});

it('shows the Agent account menu only after the initial session resolves', async () => {
  const summary = Promise.withResolvers<typeof signedInSummary>();
  hooks.request.mockReturnValue(summary.promise);
  const host = await mountAgentHeader();
  await act(async () => summary.resolve(signedInSummary));
  expect(host.querySelector('[data-slot="skeleton-block"]')).toBeNull();
  expect(host.querySelector('button[aria-label="Account menu"]')?.textContent).toBe('A');
});

it('allows retry when the initial Agent account read fails', async () => {
  const summary = Promise.withResolvers<never>();
  hooks.request.mockReturnValueOnce(summary.promise).mockResolvedValue(signedInSummary);
  const host = await mountAgentHeader();
  await act(async () => summary.reject(new Error('Offline')));
  expect(host.querySelector('button')?.textContent).toBe('Retry');
  await act(async () => host.querySelector('button')!.click());
  expect(host.querySelector('button[aria-label="Account menu"]')?.textContent).toBe('A');
});

it('preserves a development account response without starting browser OIDC', async () => {
  hooks.request.mockResolvedValue({ state: 'signed-out', authMode: 'dev', consoleUrl: 'https://console.example.test' });
  odSilentSignInFrame.run = vi.fn(async () => false);
  expect(await readHostedAccountSummary(false, true)).toMatchObject({ authMode: 'dev', consoleUrl: 'https://console.example.test' });
  expect(odSilentSignInFrame.run).not.toHaveBeenCalled();
});

it('publishes silent sign-in across multiple mounted useAccountSummary hooks with one summary refetch and refreshes agent-runtimes (OPEND-6709)', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setCachedCloudDisklessMode(true);
  setPrivateSwrIdentity(null);
  resetAgentRuntimesCacheForTest();
  let summaryCalls = 0;
  let runtimeCalls = 0;
  hooks.request.mockImplementation(async (route: string) => {
    if (route === 'agent-runtimes') {
      runtimeCalls += 1;
      return {
        deploymentMode: 'cloud',
        defaultRuntimeId: 'pilot',
        runtimes: [{ id: runtimeCalls === 1 ? 'guest-pilot' : 'authed-bridge', kind: 'cloud', label: 'Cloud', status: 'online', agents: [] }],
      };
    }
    summaryCalls += 1;
    if (summaryCalls === 1) throw unauthorized();
    return signedInSummary;
  });
  odSilentSignInFrame.run = vi.fn(async () => {
    await Promise.resolve();
    return true;
  });

  const states: Array<string | undefined> = [];
  let runtimeIds: string[] = [];
  const AccountConsumer = ({ index }: { index: number }) => {
    states[index] = useAccountSummary().account?.state;
    return null;
  };
  const RuntimeConsumer = () => {
    runtimeIds = useAgentRuntimes().data?.runtimes.map(r => r.id) ?? [];
    return null;
  };
  const container = document.createElement('div');
  document.body.append(container);
  const root: Root = createRoot(container);
  try {
    await act(async () => {
      root.render(createElement(
        Fragment,
        null,
        createElement(AccountConsumer, { index: 0 }),
        createElement(AccountConsumer, { index: 1 }),
        createElement(AccountConsumer, { index: 2 }),
        createElement(RuntimeConsumer),
      ));
    });
    expect(odSilentSignInFrame.run).toHaveBeenCalledTimes(1);
    // 1 initial 401 + 1 coalesced post-silent-sign-in summary read across all 3 hooks.
    expect(summaryCalls).toBe(2);
    expect(states).toEqual(['signed-in', 'signed-in', 'signed-in']);
    // Silent sign-in changed the browser session cookie, so agent-runtimes must refetch.
    expect(runtimeCalls).toBe(2);
    expect(runtimeIds).toEqual(['authed-bridge']);
  } finally {
    act(() => root.unmount());
    container.remove();
    resetAccountSummaryCacheForTest();
    resetAgentRuntimesCacheForTest();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
  }
});

async function withGuestShell(run: (mountSecond: () => Promise<void>, host: HTMLElement, refresh: () => void) => Promise<void>, path = '/') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const previous = location.href;
  history.replaceState(null, '', path);
  const base = document.createElement('meta');
  if (path === '/studio') {
    base.name = 'od-public-base';
    base.content = path;
    Object.assign(base.dataset, { origin: location.origin, api: path, auth: path, assets: path });
    document.head.append(base);
  }
  resetPublicBaseCache();
  const meta = document.createElement('meta');
  meta.name = 'openmotion-auth';
  meta.content = 'guest';
  document.head.append(meta);
  setCachedCloudDisklessMode(true);
  const host = document.createElement('div');
  const root = createRoot(host);
  let refreshBilling!: () => void;
  function Consumer() {
    const { account, refresh } = useAccountSummary();
    refreshBilling = () => { void refresh(true); };
    return createElement('span', null, account?.state ?? 'loading');
  }
  const mount = async (count: number) => {
    await act(async () => {
      flushSync(() => root.render(createElement(Fragment, null, ...Array.from({ length: count }, (_, key) => createElement(Consumer, { key })))));
    });
  };
  try {
    await mount(1);
    await run(() => mount(2), host, refreshBilling);
    expect(odSilentSignInFrame.run).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    meta.remove();
    base.remove();
    history.replaceState(null, '', previous);
    resetPublicBaseCache();
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
  }
}

it.each(['frame', 'summary', 'miss', 'logout'])('handles a second guest-shell consumer during silent sign-in (%s)', async phase => {
  const frame = Promise.withResolvers<boolean>();
  const summary = Promise.withResolvers<typeof signedInSummary>();
  odSilentSignInFrame.run = vi.fn(() => frame.promise);
  hooks.request.mockReturnValue(summary.promise);
  await withGuestShell(async (mountSecond, host) => {
    if (phase === 'frame') await mountSecond();
    await act(async () => frame.resolve(phase !== 'miss'));
    expect(hooks.request).toHaveBeenCalledTimes(phase === 'miss' ? 0 : 1);
    if (phase !== 'frame') await mountSecond();
    if (phase === 'logout') act(() => {
      optOutOfOdSilentSignIn();
      markHostedAccountSignedOut();
    });
    await act(async () => summary.resolve(signedInSummary));
    const expected = phase === 'miss' || phase === 'logout' ? 'signed-out' : 'signed-in';
    expect(host.textContent).toBe(expected.repeat(2));
    expect(hooks.request).toHaveBeenCalledTimes(phase === 'miss' ? 0 : 1);
  });
});

it.each([unauthorized(), Object.assign(new Error('Unavailable'), { status: 503 }), new Error('Offline')])(
  'settles a failed silent summary and accepts a later session change (%s)', async error => {
    odSilentSignInFrame.run = vi.fn(async () => true);
    hooks.request.mockRejectedValueOnce(error).mockResolvedValueOnce(signedInSummary);
    await withGuestShell(async (_, host) => {
      expect(getCloudAuthHint()).toBe('guest');
      expect(host.textContent).toBe('signed-out');
      await act(async () => { dispatchPrivateAccountChanged(false); });
      expect(host.textContent).toBe('signed-in');
    });
  },
);

for (const path of ['/', '/studio']) {
  it(`reuses the settled summary before the first consumer publishes on ${path}`, async () => {
    const summary = Promise.withResolvers<typeof signedInSummary>();
    hooks.request.mockReturnValueOnce(summary.promise);
    odSilentSignInFrame.run = vi.fn(async () => true);
    await withGuestShell(async (mountSecond, host) => {
      summary.resolve(signedInSummary);
      // Run the cache write and pending-request cleanup before mounting synchronously.
      await Promise.resolve();
      await Promise.resolve();
      await mountSecond();
      expect(host.textContent).toBe('signed-insigned-in');
      expect(hooks.request).toHaveBeenCalledOnce();
    }, path);
  });

  it.each(['success', '503', 'offline', '401', 'pending'])(`joins a superseding billing read on ${path} (%s)`, async outcome => {
    const summary = Promise.withResolvers<typeof signedInSummary>();
    const billing = Promise.withResolvers<typeof signedInSummary>();
    hooks.request.mockReturnValueOnce(summary.promise).mockReturnValueOnce(billing.promise).mockResolvedValue(signedInSummary);
    odSilentSignInFrame.run = vi.fn(async () => true);
    await withGuestShell(async (mountSecond, host, refreshBilling) => {
      refreshBilling();
      await mountSecond();
      expect(hooks.request).toHaveBeenCalledTimes(2);
      expect(host.textContent).toBe('signed-outsigned-out');
      await act(async () => {
        if (outcome === 'success') billing.resolve(signedInSummary);
        else if (outcome === 'offline') billing.reject(new Error('Offline'));
        else if (outcome !== 'pending') billing.reject(Object.assign(new Error(outcome), { status: Number(outcome) }));
      });
      await act(async () => summary.resolve(signedInSummary));
      if (outcome !== 'success') {
        expect(host.textContent).toBe('signed-outsigned-out');
        expect(getCloudAuthHint()).toBe('guest');
        await act(async () => { dispatchPrivateAccountChanged(false); });
      }
      expect(host.textContent).toBe('signed-insigned-in');
    }, path);
  });
}
