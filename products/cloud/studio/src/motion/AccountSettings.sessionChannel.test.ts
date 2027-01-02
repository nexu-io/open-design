// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => {
  // Node shares native channels across Vitest threads. Only tabs in this file share this prefix.
  const scope = crypto.randomUUID();
  vi.stubGlobal('BroadcastChannel', class extends BroadcastChannel {
    constructor(name: string) { super(`${scope}:${name}`); }
  });

  // The merged host announces its public base before any module reads it.
  const meta = document.createElement('meta');
  meta.name = 'od-public-base';
  meta.content = '/studio';
  meta.dataset.origin = window.location.origin;
  meta.dataset.api = '/studio/_api/site';
  meta.dataset.auth = '/studio/_api/game';
  meta.dataset.assets = '/studio-assets/game/abc1234';
  meta.dataset.amrSignoutEnabled = '1';
  meta.dataset.amrSignoutOrigin = 'https://vela-api.example.test';
  document.head.appendChild(meta);
  return { request: vi.fn(), resetTracking: vi.fn(), silentLogin: vi.fn() };
});
vi.mock('./trackingIdentity', async original => ({ ...await original<typeof import('./trackingIdentity')>(), resetMotionTrackingIdentity: hooks.resetTracking }));
vi.mock('./odSilentSignIn', async original => ({
  ...await original<typeof import('./odSilentSignIn')>(), startOdSilentSignInIfEligible: hooks.silentLogin,
}));
vi.mock('./gatewayClient', () => ({ gatewayRequest: hooks.request }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
vi.mock('./entitlementModalBus', async importOriginal => ({
  ...await importOriginal<typeof import('./entitlementModalBus')>(),
  isCloudWebMode: () => true,
}));

import { simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { OD_SILENT_SIGNIN_OPT_OUT_KEY } from './odSilentSignIn';
import { ONETAP_SUPPRESSED_ONCE_KEY } from './googleOneTap';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { resetAccountSummaryCacheForTest, syncHostedAccountAfterSignIn, useAccountSummary } from './AccountSettings';
import { hadAuthenticatedSession, markAuthenticatedSession, readAuthPendingDraft, readPersistedStudioDrafts, saveAuthPendingDraft, savePersistedStudioDraft, STUDIO_DRAFTS_STORAGE_KEY } from './authRecoveryStore';
import { useOwnerVerification } from './useStudioDraftBoundary';
import { getPrivateAccountLeaveEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, isCurrentPrivateStorageEpoch, isVerifyingPrivateOwner, setPrivateSwrIdentity } from './swrCache';
import { OD_SESSION_CHANNEL_NAME, resetOdSessionChannelForTest } from './odSessionChannel';

afterAll(() => {
  resetOdSessionChannelForTest();
  vi.unstubAllGlobals();
});

const signedIn = { authenticated: true, user: { id: 'u1', email: 'a@example.test', displayName: 'A' } };
const summaryReads = () => hooks.request.mock.calls.filter(([route]) => String(route).startsWith('settings/account') || String(route).startsWith('account/summary')).length;
const settle = () => new Promise(resolve => setTimeout(resolve, 30));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}


it('re-reads the account summary when the OpenDesign site announces a session change', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setCachedCloudDisklessMode(true);
  setPrivateSwrIdentity(null);
  hooks.request.mockResolvedValue(signedIn);
  const states: Array<string | undefined> = [];
  const Consumer = () => {
    states.push(useAccountSummary().account?.state);
    return null;
  };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const site = new BroadcastChannel(OD_SESSION_CHANNEL_NAME);
  try {
    await act(async () => { root.render(createElement(Consumer)); await settle(); });
    const before = summaryReads();
    expect(before).toBeGreaterThan(0);
    expect(states.at(-1)).toBe('signed-in');

    hooks.request.mockRejectedValue(new Error('Network failure'));
    await act(async () => {
      site.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' });
      await settle();
    });
    expect(summaryReads()).toBeGreaterThan(before);
    expect(states.at(-1)).toBeUndefined();

    const afterRejectedReread = summaryReads();
    hooks.request.mockResolvedValue(signedIn);
    await act(async () => {
      site.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'login' });
      await settle();
    });
    expect(summaryReads()).toBeGreaterThan(afterRejectedReread);

    const beforeSecondLogout = summaryReads();
    await act(async () => {
      site.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' });
      await settle();
    });
    expect(summaryReads()).toBeGreaterThan(beforeSecondLogout);

    hooks.request.mockResolvedValue(signedIn);
    await act(async () => {
      site.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'login' });
      await settle();
    });
    const beforePairedLogout = summaryReads();
    // Both channels are enabled. Model the confirmed sign-out so the second notice sees a guest.
    hooks.request.mockResolvedValue({ authenticated: false });
    const auth = new BroadcastChannel('od-auth-session');
    await act(async () => {
      site.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' });
      auth.postMessage({ type: 'signed_out', confirmedAtMs: 123 });
      await settle();
    });
    expect(summaryReads()).toBe(beforePairedLogout + 1);
    auth.close();
  } finally {
    site.close();
    act(() => root.unmount());
    container.remove();
  }
});


it('holds refreshes pending across repeated logouts and rejects late sign-in', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setCachedCloudDisklessMode(true);
  setPrivateSwrIdentity(null);
  const refreshes = [deferred<unknown>(), deferred<unknown>(), deferred<unknown>()];
  const queue = [...refreshes];
  hooks.request.mockReset();
  hooks.request.mockImplementation(() => queue.shift()?.promise ?? Promise.resolve(signedIn));
  const states: Array<string | undefined> = [];
  const Consumer = () => { states.push(useAccountSummary().account?.state); return null; };
  const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container); const site = new BroadcastChannel(OD_SESSION_CHANNEL_NAME);
  try {
    hooks.request.mockImplementationOnce(() => Promise.resolve(signedIn));
    await act(async () => { root.render(createElement(Consumer)); await settle(); });
    const before = summaryReads();
    await act(async () => { site.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' }); await settle(); });
    expect(summaryReads()).toBe(before + 1);
    await act(async () => { site.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'login' }); await settle(); });
    expect(summaryReads()).toBe(before + 2);
    await act(async () => { site.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' }); await settle(); });
    expect(summaryReads()).toBe(before + 3);
    await act(async () => {
      refreshes[0].resolve({ authenticated: false });
      refreshes[1].resolve(signedIn);
      await settle();
    });
    expect(states.at(-1)).toBeUndefined();
    await act(async () => { refreshes[2].resolve({ authenticated: false }); await settle(); });
    expect(states.at(-1)).toBe('signed-out');
  } finally { site.close(); act(() => root.unmount()); container.remove(); }
});

it('does not dedupe two same-channel logouts while the first refresh is pending', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setCachedCloudDisklessMode(true); setPrivateSwrIdentity(null); hooks.request.mockReset();
  const pending = [deferred<typeof signedIn>(), deferred<typeof signedIn>()];
  hooks.request.mockImplementationOnce(() => Promise.resolve(signedIn)).mockImplementation(() => pending.shift()!.promise);
  const Consumer = () => { useAccountSummary(); return null; }; const container = document.createElement('div'); document.body.append(container);
  const root = createRoot(container); const site = new BroadcastChannel(OD_SESSION_CHANNEL_NAME);
  try { await act(async () => { root.render(createElement(Consumer)); await settle(); }); const before = summaryReads();
    await act(async () => { site.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' }); await settle(); });
    await act(async () => { site.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' }); await settle(); });
    expect(summaryReads()).toBe(before + 2);
  } finally { site.close(); act(() => root.unmount()); container.remove(); }
});

it('dedupes either channel order while the refresh is pending', async () => {
  for (const reverse of [false, true]) {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; setCachedCloudDisklessMode(true); setPrivateSwrIdentity(null); hooks.request.mockReset();
    const pending = deferred<typeof signedIn>(); hooks.request.mockImplementationOnce(() => Promise.resolve(signedIn)).mockImplementation(() => pending.promise);
    const Consumer = () => { useAccountSummary(); return null; }; const container = document.createElement('div'); document.body.append(container); const root = createRoot(container);
    const site = new BroadcastChannel(OD_SESSION_CHANNEL_NAME); const auth = new BroadcastChannel('od-auth-session');
    try { await act(async () => { root.render(createElement(Consumer)); await settle(); }); const before = summaryReads();
      await act(async () => { if (reverse) auth.postMessage({ type: 'signed_out', confirmedAtMs: 1 }); else site.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' }); await settle(); });
      await act(async () => { if (reverse) site.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' }); else auth.postMessage({ type: 'signed_out', confirmedAtMs: 1 }); await settle(); });
      expect(summaryReads()).toBe(before + 1); pending.resolve(signedIn);
    } finally { site.close(); auth.close(); act(() => root.unmount()); container.remove(); }
  }
});

function expectLogoutEffects(confirmed: boolean) {
  expect(safeLocalStorage()!.getItem(OD_SILENT_SIGNIN_OPT_OUT_KEY)).toBe(confirmed ? '1' : null);
  expect(safeSessionStorage()!.getItem(ONETAP_SUPPRESSED_ONCE_KEY)).toBe(confirmed ? '1' : null);
  expect(hadAuthenticatedSession()).toBe(!confirmed);
  expect(hooks.resetTracking).toHaveBeenCalledTimes(confirmed ? 1 : 0);
  expect(hooks.silentLogin).not.toHaveBeenCalled();
}

async function mountAccount() {
  setCachedCloudDisklessMode(true);
  setPrivateSwrIdentity(null);
  safeSessionStorage()!.removeItem(ONETAP_SUPPRESSED_ONCE_KEY);
  hooks.request.mockReset().mockResolvedValue({ ...signedIn, billing: { balanceUsd: 42 } });
  const Consumer = () => {
    const { account } = useAccountSummary();
    return account?.state === 'signed-in' ? [account.user?.name, account.balance].join(' ') : null;
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => { root.render(createElement(Consumer)); await settle(); });
  expect(host.textContent).toBe('A 42');
  hooks.resetTracking.mockClear();
  hooks.silentLogin.mockClear();
  expectLogoutEffects(false);
  return { host, root };
}

it.each(['same owner', 'workspace switch', 'account switch', 'logout', 'network failure', 'missing identity', 'missing workspace'])(
  'blocks draft access and late writes until a session notice is verified (%s)', async result => {
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(true);
    const initial = { ...signedIn, activeWorkspace: { id: 'known' } };
    hooks.request.mockReset().mockResolvedValue(initial);
    const site = new BroadcastChannel(OD_SESSION_CHANNEL_NAME);
    const host = document.createElement('div');
    const root = createRoot(host);
    const Consumer = () => {
      useAccountSummary();
      const { refresh, error } = useAccountSummary({ eager: false });
      return useOwnerVerification(refresh) ? (error ? 'retry' : 'checking') : 'ready';
    };
    try {
      await act(async () => root.render(createElement(Consumer)));
      const epoch = getPrivateStorageEpoch();
      savePersistedStudioDraft('motion', { prompt: 'unsent' });
      const original = safeSessionStorage()!.getItem(STUDIO_DRAFTS_STORAGE_KEY);
      expect(original).toContain('unsent');
      const response = deferred<unknown>();
      hooks.request.mockReturnValue(response.promise);
      await act(async () => {
        site.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'switch' });
        await settle();
      });
      expect(host.textContent).toBe('checking');
      expect(isCurrentPrivateStorageEpoch(epoch)).toBe(false);
      expect(readPersistedStudioDrafts()).toEqual({});
      savePersistedStudioDraft('motion', { prompt: 'late write' });
      expect(safeSessionStorage()!.getItem(STUDIO_DRAFTS_STORAGE_KEY)).toBe(original);
      await act(async () => {
        if (result === 'network failure') response.resolve(Promise.reject(new Error('Offline')));
        else if (result === 'missing workspace') response.resolve(signedIn);
        else if (result === 'missing identity') response.resolve({ authenticated: true, user: {} });
        else if (result === 'workspace switch') response.resolve({ ...signedIn, activeWorkspace: { id: 'changed' } });
        else if (result === 'account switch') response.resolve({ authenticated: true, user: { id: 'other' } });
        else response.resolve(result === 'logout' ? { authenticated: false } : initial);
      });
      if (result === 'network failure' || result === 'missing identity' || result === 'missing workspace') {
        expect(host.textContent).toBe('retry');
        expect(isCurrentPrivateStorageEpoch(epoch)).toBe(false);
        expect(safeSessionStorage()!.getItem(STUDIO_DRAFTS_STORAGE_KEY)).toBe(original);
        hooks.request.mockResolvedValue(initial);
        await act(async () => { simulateBrowserEvent(window, new Event('online')); });
      }
      const kept = ['same owner', 'network failure', 'missing identity', 'missing workspace'].includes(result);
      expect(host.textContent).toBe('ready');
      expect(isCurrentPrivateStorageEpoch(epoch)).toBe(kept);
      expect(readPersistedStudioDrafts().motion?.prompt).toBe(kept ? 'unsent' : undefined);
    } finally {
      site.close();
      act(() => root.unmount());
      setPrivateSwrIdentity(null);
      resetAccountSummaryCacheForTest();
      safeLocalStorage()!.removeItem(OD_SILENT_SIGNIN_OPT_OUT_KEY);
    }
  },
);

it.each(['same owner', 'failure', 'switch', 'logout'])('keeps drafts until changed is verified (%s)', async result => {
  const { host, root } = await mountAccount();
  const consoleTab = new BroadcastChannel('od-auth-session');
  const storage = safeLocalStorage()!;
  const draft = 'motion.conversation.draft.v1:session-check';
  const epoch = getPrivateAccountLeaveEpoch();
  storage.setItem(draft, 'unsent');
  try {
    const response = deferred<unknown>();
    hooks.request.mockImplementation(() => response.promise);
    await act(async () => { consoleTab.postMessage('changed'); await settle(); });
    expect(host.textContent).toBe('');
    expect(isVerifyingPrivateOwner()).toBe(true);
    expect(getPrivateSwrIdentity()).toBe('u1:default');
    expect(storage.getItem(draft)).toBe('unsent');
    expect(getPrivateAccountLeaveEpoch()).toBe(epoch);
    expectLogoutEffects(false);
    await act(async () => {
      if (result === 'failure') response.resolve(Promise.reject(new Error('Network failure')));
      else if (result === 'switch') response.resolve({ authenticated: true, user: { id: 'u2', displayName: 'B' } });
      else response.resolve(result === 'logout' ? { authenticated: false } : signedIn);
    });
    const departed = result === 'switch' || result === 'logout';
    expectLogoutEffects(result === 'logout');
    expect(getPrivateAccountLeaveEpoch()).toBe(epoch + (departed ? 1 : 0));
    expect(storage.getItem(draft)).toBe(departed ? null : 'unsent');
    expect(getPrivateSwrIdentity()).toBe(result === 'logout' ? null : result === 'switch' ? 'u2:default' : 'u1:default');
    expect(host.textContent?.trim()).toBe(result === 'switch' ? 'B' : result === 'same owner' ? 'A' : '');
  } finally {
    storage.removeItem(draft);
    consoleTab.close();
    act(() => root.unmount());
  }
});

it.each(['guest', '401', 'still signed in', 'network failure', 'ambiguous', 'conflicting'])(
  'applies console logout effects only after a confirmed Studio response (%s)', async result => {
    const { host, root } = await mountAccount();
    const consoleTab = new BroadcastChannel('od-auth-session');
    try {
      const response = deferred<unknown>();
      hooks.request.mockImplementation(() => response.promise);
      await act(async () => {
        consoleTab.postMessage({ type: 'signed_out', confirmedAtMs: Date.now() });
        await settle();
      });
      expectLogoutEffects(false);
      await act(async () => {
        if (result === '401') response.resolve(Promise.reject(Object.assign(new Error('Unauthorized'), { status: 401 })));
        else if (result === 'network failure') response.resolve(Promise.reject(new Error('Network failure')));
        else if (result === 'conflicting') response.resolve({ authenticated: true, state: 'signed-out' });
        else response.resolve(result === 'guest' ? { authenticated: false } : result === 'ambiguous' ? {} : signedIn);
        await settle();
      });
      const confirmed = result === 'guest' || result === '401';
      expectLogoutEffects(confirmed);
      if (confirmed) {
        expect(host.textContent).toBe('');
        expect(getPrivateSwrIdentity()).toBeNull();
      }
    } finally {
      consoleTab.close();
      act(() => root.unmount());
    }
  },
);

it('does not infer logout for a guest from changed and accepts the next verified login', async () => {
  resetAccountSummaryCacheForTest();
  markAuthenticatedSession(false);
  setCachedCloudDisklessMode(true);
  setPrivateSwrIdentity(null);
  safeLocalStorage()!.removeItem(OD_SILENT_SIGNIN_OPT_OUT_KEY);
  safeSessionStorage()!.removeItem(ONETAP_SUPPRESSED_ONCE_KEY);
  hooks.resetTracking.mockClear();
  hooks.request.mockReset().mockResolvedValue({ authenticated: false });
  const Consumer = () => useAccountSummary().account?.state;
  const host = document.createElement('div');
  const root = createRoot(host);
  const consoleTab = new BroadcastChannel('od-auth-session');
  try {
    await act(async () => { root.render(createElement(Consumer)); });
    const before = summaryReads();
    await act(async () => { consoleTab.postMessage('changed'); await settle(); });
    expect(summaryReads()).toBeGreaterThan(before);
    expect(host.textContent).toBe('signed-out');
    expect(safeLocalStorage()!.getItem(OD_SILENT_SIGNIN_OPT_OUT_KEY)).toBeNull();
    expect(safeSessionStorage()!.getItem(ONETAP_SUPPRESSED_ONCE_KEY)).toBeNull();
    expect(hooks.resetTracking).not.toHaveBeenCalled();
    hooks.request.mockResolvedValue(signedIn);
    await act(async () => { consoleTab.postMessage('changed'); await settle(); });
    expect(host.textContent).toBe('signed-in');
    expect(hadAuthenticatedSession()).toBe(true);
    expect(getPrivateSwrIdentity()).toBe('u1:default');
  } finally {
    consoleTab.close();
    act(() => root.unmount());
  }
});

it.each(['billing', 'account', 'popup'])('retains the current workspace on an incomplete %s refresh', async source => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  const initial = { ...signedIn, activeWorkspace: { id: 'known' } };
  hooks.request.mockReset().mockResolvedValue(initial);
  let refresh!: ReturnType<typeof useAccountSummary>['refresh'];
  const Consumer = () => { refresh = useAccountSummary().refresh; return null; };
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(createElement(Consumer)));
    savePersistedStudioDraft('motion', { prompt: 'unsent' });
    const epoch = getPrivateStorageEpoch();
    expect(getPrivateSwrIdentity()).toBe('u1:known');
    vi.useFakeTimers();
    const reads = summaryReads();
    hooks.request.mockResolvedValue(signedIn);
    await act(async () => {
      if (source === 'popup') {
        const result = syncHostedAccountAfterSignIn();
        await vi.advanceTimersByTimeAsync(2000);
        expect(await result).toBeNull();
      } else await refresh(source === 'billing', false);
    });
    expect(getPrivateSwrIdentity()).toBe('u1:known');
    expect(isCurrentPrivateStorageEpoch(epoch)).toBe(true);
    expect(readPersistedStudioDrafts().motion?.prompt).toBe('unsent');
    hooks.request.mockResolvedValue(initial);
    await act(async () => {
      if (source === 'popup') await syncHostedAccountAfterSignIn();
      else await vi.advanceTimersByTimeAsync(2000);
    });
    expect(summaryReads() - reads).toBe(source === 'popup' ? 3 : 2);
    expect(isCurrentPrivateStorageEpoch(epoch)).toBe(true);
    expect(readPersistedStudioDrafts().motion?.prompt).toBe('unsent');
  } finally {
    vi.useRealTimers();
    act(() => root.unmount());
    setPrivateSwrIdentity(null);
    resetAccountSummaryCacheForTest();
  }
});

it('uses the expired request owner while a login summary still lacks its workspace', async () => {
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(null);
  saveAuthPendingDraft({ action: 'start_session', instruction: 'unsent', idempotencyKey: 'original' }, 'u1:known');
  hooks.request.mockReset().mockResolvedValueOnce(signedIn).mockResolvedValue({ ...signedIn, activeWorkspace: { id: 'known' } });
  const root = createRoot(document.createElement('div'));
  const Consumer = () => useAccountSummary().account?.state;
  vi.useFakeTimers();
  try {
    await act(async () => root.render(createElement(Consumer)));
    expect(getPrivateSwrIdentity()).toBeNull();
    expect(readAuthPendingDraft()).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(getPrivateSwrIdentity()).toBe('u1:known');
    expect(readAuthPendingDraft()).toMatchObject({ idempotencyKey: 'original', instruction: 'unsent' });
  } finally {
    vi.useRealTimers();
    act(() => root.unmount());
    setPrivateSwrIdentity(null);
    resetAccountSummaryCacheForTest();
  }
});
