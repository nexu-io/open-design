// @vitest-environment happy-dom
import { installMotionLane, simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { guardLaneDraft, redirectAfterLogout } from '../utils/motionLane';
import { safeLocalStorage } from '../utils/safeStorage';
import { syncHostedAccountAfterSignIn, probeHostedAccountAfterSignIn, signOutHostedAccount, readHostedAccountSummary, resetAccountSummaryCacheForTest, useAccountSummary } from './AccountSettings';
import { beginLaneLogout, resetOdSilentSignInAfterSignIn } from './odSilentSignIn';
import { OD_AUTH_SESSION_CHANNEL_NAME, OD_SESSION_CHANNEL_NAME, resetOdSessionChannelForTest, studioSignoutOwner } from './odSessionChannel';
import { hadAuthenticatedSession } from './authRecoveryStore';
import { getPrivateSwrIdentity, setPrivateSwrIdentity, subscribePrivateAccountChanged } from './swrCache';

const hooks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: hooks.request }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued'), isBrowserTrackingSuppressed: () => true }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
const storage = safeLocalStorage()!;
beforeEach(installMotionLane);
afterEach(() => { storage.clear(); document.body.innerHTML = ''; vi.clearAllMocks(); });

const canLeave = () => simulateBrowserEvent(window, new Event('beforeunload', { cancelable: true }));

function installMergedAmrRuntime() {
  const base = document.createElement('meta');
  base.name = 'od-public-base';
  base.content = '/studio';
  base.dataset.origin = window.location.origin;
  base.dataset.api = '/studio/_api/site';
  base.dataset.auth = '/studio/_api/game';
  base.dataset.assets = '/studio-assets/game/build';
  const auth = document.createElement('meta');
  auth.name = 'openmotion-auth';
  auth.content = 'session';
  auth.dataset.amrSignoutEnabled = '1';
  auth.dataset.amrSignoutOrigin = 'https://vela-api.example.test';
  document.head.append(base, auth);
  resetPublicBaseCache();
  return () => {
    base.remove();
    auth.remove();
    resetPublicBaseCache();
  };
}

it.each([false, true])('keeps logout local without the Motion marker (Game shell=%s)', async gameShell => {
  const runtime = document.head.querySelector<HTMLMetaElement>('meta[data-motion-lane]')!;
  runtime.name = 'openmotion-runtime';
  delete runtime.dataset.motionLane;
  if (gameShell) runtime.dataset.gameShell = '1';
  const replace = vi.fn();
  vi.stubGlobal('location', Object.assign(new URL('https://app.example/settings'), { replace }));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
  try {
    const logout = signOutHostedAccount();
    expect(storage.getItem('ogsd.logoutPending.v1')).toBeNull();
    await logout;
    expect(replace).toHaveBeenCalledWith('/');
  } finally {
    vi.unstubAllGlobals();
  }
});

async function loadStudioOwner(appUserId: string) {
  hooks.request.mockResolvedValueOnce({ authenticated: true, user: { id: 'studio', appUserId } });
  expect((await syncHostedAccountAfterSignIn())?.appUserId).toBe(appUserId);
}

it.each([['app-1', 'app-2'], ['app-2', 'app-1']])('logs out Studio %s without ending console %s', async (appUserId, current) => {
  const cleanupRuntime = installMergedAmrRuntime();
  const replace = vi.fn();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId, sessionId: 'original' } }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json({ current: { appUserId: current, sessionId: 'replacement' } }));
  vi.stubGlobal('location', Object.assign(new URL('https://site.example/studio/settings'), { replace }));
  vi.stubGlobal('fetch', fetcher);
  try {
    await loadStudioOwner(appUserId);
    // The console replacement happens after Studio has bound the original session.
    await vi.waitFor(() => expect(studioSignoutOwner(appUserId)?.sessionId).toBe('original'));
    expect((await signOutHostedAccount()).state).toBe('signed-out');
    expect(fetcher.mock.calls.filter(([, init]) => init.method === 'POST').map(([url]) => url)).toEqual(['/auth/logout']);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(replace).toHaveBeenCalledOnce();
  } finally {
    cleanupRuntime();
    vi.unstubAllGlobals();
  }
});

const signoutUrl = 'https://vela-api.example.test/api/auth/sign-out';

it('waits for the AMR sign-out before navigating away', async () => {
  const cleanupRuntime = installMergedAmrRuntime();
  const replace = vi.fn();
  let resolveSignout!: (response: Response) => void;
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-1', sessionId: 'sess-1' } }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-1', sessionId: 'sess-1' } }))
    .mockImplementationOnce(() => new Promise<Response>(resolve => { resolveSignout = resolve; }));
  vi.stubGlobal('location', Object.assign(new URL('https://site.example/studio/settings'), { replace }));
  vi.stubGlobal('fetch', fetcher);
  try {
    await loadStudioOwner('app-1');
    await vi.waitFor(() => expect(studioSignoutOwner('app-1')?.sessionId).toBe('sess-1'));
    const logout = signOutHostedAccount();
    await Promise.resolve();
    await Promise.resolve();
    expect(replace).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      const signoutCall = fetcher.mock.calls.find(([input]) => input === signoutUrl);
      expect(signoutCall?.[1]).toMatchObject({ method: 'POST', keepalive: true });
    });
    // The editor observes account invalidation while AMR is still pending.
    redirectAfterLogout();
    expect(replace).not.toHaveBeenCalled();
    resolveSignout(new Response(null, { status: 204 }));
    await logout;
    expect(replace).toHaveBeenCalledOnce();
  } finally {
    cleanupRuntime();
    vi.unstubAllGlobals();
  }
});

it('continues navigation after the bounded AMR wait expires', async () => {
  vi.useFakeTimers();
  const cleanupRuntime = installMergedAmrRuntime();
  const replace = vi.fn();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-1', sessionId: 'sess-1' } }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    .mockImplementationOnce(() => new Promise<Response>(() => {}));
  vi.stubGlobal('location', Object.assign(new URL('https://site.example/studio/settings'), { replace }));
  vi.stubGlobal('fetch', fetcher);
  try {
    await loadStudioOwner('app-1');
    const logout = signOutHostedAccount();
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(2_999);
    expect(replace).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await logout;
    expect(replace).toHaveBeenCalledOnce();
  } finally {
    cleanupRuntime();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it.each(['https://app.example', 'https://game-ogsd.example.test'])('guards drafts until logout succeeds on %s', async origin => {
  const runtime = document.head.querySelector<HTMLMetaElement>('meta[data-motion-lane]')!;
  if (origin === 'https://app.example') runtime.dataset.gameShell = '1';
  const replace = vi.fn();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ ok: false }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ok: false }))
    .mockResolvedValueOnce(new Response('<html>Unavailable</html>'))
    .mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal('location', Object.assign(new URL('/settings', origin), { replace }));
  vi.stubGlobal('fetch', fetcher);
  resetOdSilentSignInAfterSignIn();
  const release = guardLaneDraft();
  const pendingAtBroadcast = vi.fn(() => storage.getItem('ogsd.logoutPending.v1'));
  const unsubscribe = subscribePrivateAccountChanged(pendingAtBroadcast);
  try {
    setPrivateSwrIdentity({ userId: 'previous', workspaceId: 'old' });
    storage.removeItem('om:account-change');
    const logout = signOutHostedAccount();
    expect(storage.getItem('om_od_silent_signin_opt_out')).toBe('1');
    expect(JSON.parse(storage.getItem('ogsd.logoutPending.v1')!)).toEqual({
      revision: expect.any(String), startedAt: expect.any(Number), from: 'game',
    });
    await expect(logout).rejects.toThrow('Could not sign out');
    await expect(signOutHostedAccount()).rejects.toThrow('Could not sign out');
    await expect(signOutHostedAccount()).rejects.toThrow('Could not sign out');
    expect(canLeave()).toBe(false);
    expect(storage.getItem('ogsd.logoutPending.v1')).not.toBeNull();
    expect(storage.getItem('om:account-change')).toBeNull();
    resetOdSilentSignInAfterSignIn();
    expect(storage.getItem('om_od_silent_signin_opt_out')).toBe('1');
    expect(replace).not.toHaveBeenCalled();
    replace.mockImplementation(() => { expect(canLeave()).toBe(true); });
    await signOutHostedAccount();
    expect(pendingAtBroadcast).toHaveReturnedWith(null);
    expect(fetcher).toHaveBeenCalledTimes(4);
    for (const call of fetcher.mock.calls) expect(call).toEqual(['/auth/logout', { method: 'POST', credentials: 'same-origin' }]);
    expect(storage.getItem('ogsd.logoutPending.v1')).toBeNull();
    expect(storage.getItem('om_od_silent_signin_opt_out')).toBe('1');
    expect(storage.getItem('om:swr:v1:private-scope')).toBeNull();
    expect(JSON.parse(storage.getItem('om:account-change')!)).toMatchObject({ signedOut: true, revision: expect.any(String) });
    expect(replace).toHaveBeenCalledWith('/');
  } finally {
    release?.();
    unsubscribe();
    storage.removeItem('ogsd.logoutPending.v1');
    resetOdSilentSignInAfterSignIn();
    vi.unstubAllGlobals();
  }
});

it('keeps the opt-out on same-account refresh and broadcasts the verified new identity', async () => {
  vi.stubGlobal('location', new URL('https://game-ogsd.example.test/explore'));
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'ws' });
  storage.setItem('om_od_silent_signin_opt_out', '1');
  const summary = (id: string) => ({ authenticated: true, user: { id }, activeWorkspace: { id: 'ws' } });
  hooks.request.mockResolvedValue(summary('first'));
  let refresh!: ReturnType<typeof useAccountSummary>['refresh'];
  function Account() {
    refresh = useAccountSummary().refresh;
    return null;
  }
  root = createRoot(document.body.appendChild(document.createElement('div')));
  try {
    await act(async () => root!.render(<Account />));
    expect(storage.getItem('om_od_silent_signin_opt_out')).toBe('1');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('Connection lost')));
    await expect(signOutHostedAccount()).rejects.toThrow('Connection lost');
    const pending = storage.getItem('ogsd.logoutPending.v1');
    expect(JSON.parse(pending!)).toMatchObject({ from: 'game', userId: 'first' });
    await act(async () => { await refresh(true, false); });
    expect(storage.getItem('ogsd.logoutPending.v1')).toBe(pending);
    storage.removeItem('om:account-change');
    hooks.request.mockResolvedValue(summary('second'));
    await act(async () => { await refresh(true, false); });
    expect(storage.getItem('ogsd.logoutPending.v1')).toBeNull();
    expect(storage.getItem('om_od_silent_signin_opt_out')).toBeNull();
    expect(JSON.parse(storage.getItem('om:account-change')!)).toEqual({ signedOut: false, revision: expect.any(String) });
  } finally {
    act(() => root?.unmount());
    root = undefined;
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    setPrivateSwrIdentity(null);
    storage.removeItem('om_od_silent_signin_opt_out');
    vi.unstubAllGlobals();
  }
});

it.each(['401', 'anonymous'])('retires a failed game logout on confirmed %s without automatic sign-in', async result => {
  vi.stubGlobal('location', new URL('https://game-ogsd.example.test/'));
  resetAccountSummaryCacheForTest();
  try {
    beginLaneLogout('previous');
    if (result === '401') hooks.request.mockRejectedValueOnce(Object.assign(new Error('Unauthorized'), { status: 401 }));
    else hooks.request.mockResolvedValueOnce({ authenticated: false });
    await readHostedAccountSummary(false, false);
    expect(storage.getItem('ogsd.logoutPending.v1')).toBeNull();
    expect(storage.getItem('om_od_silent_signin_opt_out')).toBe('1');
    resetOdSilentSignInAfterSignIn();
    expect(storage.getItem('om_od_silent_signin_opt_out')).toBeNull();
  } finally {
    storage.removeItem('ogsd.logoutPending.v1');
    resetOdSilentSignInAfterSignIn();
    vi.unstubAllGlobals();
  }
});

it('releases retained draft warnings on confirmed cross-tab sign-out', async () => {
  const replace = vi.fn(canLeave);
  vi.stubGlobal('location', Object.assign(new URL('https://game-ogsd.example.test/settings'), { replace }));
  const release = guardLaneDraft();
  try {
    expect(canLeave()).toBe(false);
    setPrivateSwrIdentity({ userId: 'previous', workspaceId: 'old' });
    storage.removeItem('om:swr:v1:private-scope');
    storage.setItem('om:account-change', JSON.stringify({ revision: crypto.randomUUID(), signedOut: true }));
    simulateBrowserEvent(window, new StorageEvent('storage', { key: 'om:account-change', storageArea: storage }));
    await Promise.resolve();
    expect(replace).toHaveBeenCalledWith('/');
    expect(replace).toHaveReturnedWith(true);
  } finally {
    release?.();
    resetAccountSummaryCacheForTest();
    resetOdSilentSignInAfterSignIn();
    vi.unstubAllGlobals();
  }
});

it.each([401, 200])('settles a pending logout when the session probe confirms a guest with %i', async status => {
  vi.stubGlobal('location', new URL('https://game-ogsd.example.test/'));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ authenticated: false }, { status })));
  try {
    beginLaneLogout('previous');
    expect(await probeHostedAccountAfterSignIn()).toBeNull();
    expect(fetch).toHaveBeenCalledWith('/auth/session?tracking=off', expect.objectContaining({ method: 'GET' }));
    expect(hooks.request).not.toHaveBeenCalled();
    expect(storage.getItem('ogsd.logoutPending.v1')).toBeNull();
    expect(storage.getItem('om_od_silent_signin_opt_out')).toBe('1');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('refreshes a stale Studio owner on logout conflict without signing out the current account', async () => {
  const cleanupRuntime = installMergedAmrRuntime();
  const replace = vi.fn();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app+a', sessionId: 'original' } }))
    .mockResolvedValueOnce(Response.json({ code: 'ACCOUNT_MISMATCH' }, { status: 409 }));
  vi.stubGlobal('location', Object.assign(new URL('https://site.example/studio/settings'), { replace }));
  vi.stubGlobal('fetch', fetcher);
  const refresh = vi.fn();
  const unsubscribe = subscribePrivateAccountChanged(refresh);
  try {
    await loadStudioOwner('app-b');
    hooks.request.mockResolvedValueOnce({ authenticated: true, user: { id: 'current', appUserId: 'app-b' } });
    const current = await signOutHostedAccount({ account: { state: 'signed-in', appUserId: 'app+a' } });
    expect(current.appUserId).toBe('app-b');
    expect(refresh).toHaveBeenCalled();
    expect(fetcher.mock.calls.filter(([, init]) => init.method === 'POST')).toEqual([
      ['/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'x-expected-app-user-id': 'app%2Ba' } }],
    ]);
    expect(storage.getItem('ogsd.logoutPending.v1')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
    cleanupRuntime();
    resetAccountSummaryCacheForTest();
    vi.unstubAllGlobals();
  }
});

it('ends both matching upstream sessions after a successful legacy Studio sign-out', async () => {
  const replace = vi.fn();
  const legacy = 'https://legacy.example.test';
  const merged = 'https://site.example.test/studio/auth/logout';
  const api = 'https://vela-api.example.test';
  vi.stubGlobal('location', Object.assign(new URL(legacy + '/settings'), { replace }));
  const auth = document.createElement('meta');
  auth.name = 'openmotion-auth';
  Object.assign(auth.dataset, {
    legacyStudioOrigin: legacy, mergedStudioLogout: merged, amrSignoutEnabled: '1', amrSignoutOrigin: api,
  });
  document.head.appendChild(auth);
  resetPublicBaseCache();
  const fetcher = vi.fn(async (_url: string, init: RequestInit) => init.method === 'GET'
    ? Response.json({ current: { appUserId: 'legacy-a', sessionId: 'session-a' } }) : Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetcher);
  try {
    await loadStudioOwner('legacy-a');
    await vi.waitFor(() => expect(studioSignoutOwner('legacy-a')?.sessionId).toBe('session-a'));
    expect((await signOutHostedAccount()).state).toBe('signed-out');
    const posts = fetcher.mock.calls.filter(([, init]) => init.method === 'POST');
    expect(posts[0][0]).toBe('/auth/logout');
    expect(posts).toHaveLength(3);
    expect(posts.find(([url]) => url === merged)?.[1]).toMatchObject({
      credentials: 'include', headers: { 'x-expected-app-user-id': 'legacy-a' },
    });
    const amr = posts.find(([url]) => url === signoutUrl);
    expect(JSON.parse(String(amr?.[1].body))).toEqual({ expectedAppUserId: 'legacy-a', expectedSessionId: 'session-a' });
    expect(replace).toHaveBeenCalledOnce();
  } finally {
    auth.remove();
    resetPublicBaseCache();
    resetAccountSummaryCacheForTest();
    vi.unstubAllGlobals();
  }
});

it.each(['account mismatch', 'session mismatch', '409', 'timeout', 'match', 'no session'])(
  'reports only the verified outcome across both logout channels (%s)', async outcome => {
    const cleanupRuntime = installMergedAmrRuntime();
    resetOdSessionChannelForTest();
    const sent: Array<[string, unknown]> = [];
    vi.stubGlobal('BroadcastChannel', class {
      constructor(readonly name: string) {}
      postMessage(data: unknown) { sent.push([this.name, data]); }
      close() {}
    });
    const replace = vi.fn();
    vi.stubGlobal('location', Object.assign(new URL('https://site.example/studio/settings'), { replace }));
    const owner = { appUserId: 'app-a', sessionId: 'session-a' };
    const other = { appUserId: 'app-b', sessionId: 'session-b' };
    let finishResolve!: (value: Response) => void;
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ current: owner }))
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finishResolve = resolve; }))
      .mockResolvedValueOnce(new Response(null, { status: outcome === '409' ? 409 : 204 }))
      .mockResolvedValueOnce(Response.json({ current: other }));
    vi.stubGlobal('fetch', fetcher);
    vi.useFakeTimers();
    try {
      await loadStudioOwner(owner.appUserId);
      await vi.advanceTimersByTimeAsync(0);
      sent.length = 0;
      const logout = signOutHostedAccount();
      await vi.advanceTimersByTimeAsync(outcome === 'timeout' ? 3000 : 0);
      const current = outcome === 'no session' ? null : outcome === 'session mismatch'
        ? { ...owner, sessionId: 'new-session' } : outcome === 'account mismatch' || outcome === 'timeout' ? other : owner;
      finishResolve(Response.json({ current }));
      await vi.advanceTimersByTimeAsync(0);
      expect((await logout).state).toBe('signed-out');
      expect(getPrivateSwrIdentity()).toBeNull();
      expect(hadAuthenticatedSession()).toBe(false);
      expect(storage.getItem('om_od_silent_signin_opt_out')).toBe('1');
      expect(replace).toHaveBeenCalledOnce();
      const actions = fetcher.mock.calls.filter(([url]) => url === signoutUrl);
      expect(actions.map(([, init]) => JSON.parse(init.body))).toEqual(outcome === 'match' || outcome === '409'
        ? [{ expectedAppUserId: owner.appUserId, expectedSessionId: owner.sessionId }] : []);
      const messages = (channel: string) => sent.filter(([name]) => channel === name).map(([, data]) => data);
      expect(messages(OD_AUTH_SESSION_CHANNEL_NAME)).toEqual(outcome === 'match'
        ? [{ type: 'signed_out', confirmedAtMs: expect.any(Number) }] : outcome === 'no session' ? [] : ['changed']);
      expect(messages(OD_SESSION_CHANNEL_NAME)).toEqual(outcome === 'match' || outcome === 'no session'
        ? [{ type: 'od-session-changed', source: 'studio', reason: 'logout' }] : []);
    } finally {
      vi.useRealTimers();
      resetOdSessionChannelForTest();
      cleanupRuntime();
      resetAccountSummaryCacheForTest();
      vi.unstubAllGlobals();
    }
  },
);
