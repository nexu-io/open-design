// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { resolveAmrSession } from '../api/amrSession';
import { amrTestOrigin as origin, resolveUrl, signoutUrl } from '../api/amrSession.testHelpers';
import { safeLocalStorage } from '../utils/safeStorage';
import { installMotionLane } from '../utils/motionLaneTestUtils';
import {
  acceptVerifiedSession, getHostedAccountState, readHostedAccountSummary, resetAccountSummaryCacheForTest,
  signOutHostedAccount, syncHostedAccountAfterSignIn,
} from './AccountSettings';
import { resetOdSessionChannelForTest } from './odSessionChannel';
import { installPrivateSession, readPrivateView, verifyPrivateSession } from './privateSession';
import { getPrivateSwrIdentity, setPrivateSwrIdentity } from './swrCache';

const request = vi.hoisted(() => vi.fn());
vi.mock('./gatewayClient', () => ({ gatewayRequest: request }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));

const a = { appUserId: 'A', sessionId: 'S1' };
const b = { appUserId: 'B', sessionId: 'S2' };
const pinnedA = { expectedAppUserId: 'A', expectedSessionId: 'S1' };

beforeEach(installMotionLane);
beforeEach(() => {
  vi.useFakeTimers();
  // Native AbortSignal deadlines in happy-dom do not follow the fake clock.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), ms);
    return controller.signal;
  });
});
afterEach(() => {
  resetAccountSummaryCacheForTest();
  resetOdSessionChannelForTest();
  setPrivateSwrIdentity(null);
  safeLocalStorage()?.clear();
  document.head.querySelectorAll('meta[name="od-public-base"], meta[name="openmotion-auth"]').forEach(meta => meta.remove());
  resetPublicBaseCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function signedInTab() {
  const base = document.createElement('meta');
  base.name = 'od-public-base';
  base.content = '/studio';
  Object.assign(base.dataset, {
    origin: window.location.origin, api: '/studio/_api/site', auth: '/studio/_api/game', assets: '/studio-assets/game/build',
  });
  const auth = document.createElement('meta');
  auth.name = 'openmotion-auth';
  auth.content = 'session';
  auth.dataset.amrSignoutEnabled = '1';
  auth.dataset.amrSignoutOrigin = origin;
  document.head.append(base, auth);
  resetPublicBaseCache();

  const replace = vi.fn();
  vi.stubGlobal('location', Object.assign(new URL('https://site.example/studio/settings'), { replace }));
  const amr: unknown[] = [];
  const site: unknown[] = [];
  vi.stubGlobal('BroadcastChannel', class extends EventTarget {
    readonly name: string;
    constructor(name: string) { super(); this.name = name; }
    postMessage(message: unknown) {
      if (this.name === 'od-auth-session') amr.push(message);
      if (this.name === 'od:session') site.push(message);
    }
    close() {}
  });
  const sessions = { studio: true, current: a as typeof a | null };
  const signout = vi.fn<(init: RequestInit) => Promise<Response>>();
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (url === '/auth/logout') {
      sessions.studio = false;
      return Response.json({ ok: true });
    }
    if (url === resolveUrl) return Response.json({ current: sessions.current });
    if (url === signoutUrl) return signout(init);
    throw new Error('Unexpected logout request');
  });
  vi.stubGlobal('fetch', fetcher);
  request.mockImplementation(async () => sessions.studio
    ? { authenticated: true, user: { id: 'studio-a', appUserId: 'A' } }
    : { authenticated: false });
  expect((await syncHostedAccountAfterSignIn())?.appUserId).toBe('A');
  await vi.advanceTimersByTimeAsync(0);
  fetcher.mockClear();
  site.length = 0;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  return { amr, site, sessions, signout, fetcher, replace, warn };
}

it.each(['signed-in', 'guest'])('ignores a late %s probe during the merged-site logout wait', async state => {
  const { signout, fetcher, replace } = await signedInTab();
  const identity = () => Response.json({ authenticated: true, user: { id: 'studio-a', appUserId: 'A' }, activeWorkspaceId: 'default' });
  const late = Promise.withResolvers<Response>();
  const receipt = Promise.withResolvers<Response>();
  signout.mockReturnValue(receipt.promise);
  fetcher.mockResolvedValueOnce(identity()).mockReturnValueOnce(late.promise);
  const dispose = installPrivateSession(acceptVerifiedSession);
  try {
    verifyPrivateSession();
    await vi.advanceTimersByTimeAsync(0);
    expect(readPrivateView().owner).toBeTruthy();
    verifyPrivateSession();
    const logout = signOutHostedAccount();
    await vi.advanceTimersByTimeAsync(0);
    expect(signout).toHaveBeenCalledOnce();
    late.resolve(state === 'signed-in' ? identity() : Response.json({ errorCode: 'auth_required' }, { status: 401 }));
    await vi.advanceTimersByTimeAsync(0);
    expect.soft(getHostedAccountState()).toBe('signed-out');
    expect.soft(getPrivateSwrIdentity()).toBeNull();
    expect.soft(readPrivateView()).toMatchObject({ guest: true, owner: null });
    receipt.resolve(Response.json({ success: true }));
    await logout;
    expect(replace).toHaveBeenCalledOnce();
  } finally {
    dispose();
  }
});

it.each([401, 404])('ODSM-136 accepts AMR sign-out %i and rechecks both guest identities', async status => {
  const { amr, sessions, signout, fetcher, replace } = await signedInTab();
  signout.mockImplementation(async () => {
    sessions.current = null;
    return new Response(null, { status });
  });
  await signOutHostedAccount();
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/auth/logout', resolveUrl, signoutUrl]);
  expect(JSON.parse(String(signout.mock.calls[0][0].body))).toEqual(pinnedA);
  expect(amr).toEqual([{ type: 'signed_out', confirmedAtMs: expect.any(Number) }]);
  expect(replace).toHaveBeenCalledOnce();
  request.mockClear();
  expect((await readHostedAccountSummary(false, false)).state).toBe('signed-out');
  expect(request).toHaveBeenCalledOnce();
  expect(await resolveAmrSession(fetch, origin)).toEqual({ target: null, failed: false });
});

it('ODSM-137 navigates at three seconds and ignores a late receipt after B signs in', async () => {
  const { amr, sessions, signout, fetcher, replace, warn } = await signedInTab();
  const receipt = Promise.withResolvers<Response>();
  signout.mockReturnValue(receipt.promise);
  const logout = signOutHostedAccount();
  await vi.advanceTimersByTimeAsync(2_999);
  expect(signout).toHaveBeenCalledWith(expect.objectContaining({ method: 'POST', keepalive: true }));
  expect(JSON.parse(String(signout.mock.calls[0][0].body))).toEqual(pinnedA);
  expect(replace).not.toHaveBeenCalled();
  expect(amr).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  await logout;
  expect(getHostedAccountState()).toBe('signed-out');
  expect(replace).toHaveBeenCalledOnce();
  expect(amr).toEqual(['changed']);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('timed out before navigation'));

  sessions.current = b;
  await vi.advanceTimersByTimeAsync(500);
  receipt.resolve(Response.json({ success: true }));
  await vi.advanceTimersByTimeAsync(0);
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/auth/logout', resolveUrl, signoutUrl]);
  expect((await resolveAmrSession(fetch, origin)).target).toEqual(b);
  expect(amr).toEqual(['changed']);
  expect(replace).toHaveBeenCalledOnce();
});

it('ODSM-143 retries sign-out 503 once for S1 and completes local logout', async () => {
  const { amr, signout, fetcher, replace, warn } = await signedInTab();
  signout.mockImplementation(async () => new Response(null, { status: 503 }));
  await signOutHostedAccount();
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/auth/logout', resolveUrl, signoutUrl, signoutUrl]);
  expect(signout.mock.calls.map(([init]) => JSON.parse(String(init.body)))).toEqual([pinnedA, pinnedA]);
  expect(amr).toEqual(['changed']);
  expect(warn).toHaveBeenCalledOnce();
  expect(getHostedAccountState()).toBe('signed-out');
  expect(replace).toHaveBeenCalledOnce();
});

it('ODSM-143 aborts resolve at two seconds without guessing a sign-out target', async () => {
  const { amr, fetcher, replace, warn } = await signedInTab();
  const local = fetcher.getMockImplementation()!;
  fetcher.mockImplementationOnce(local).mockImplementationOnce((_url, init) => new Promise<Response>((_, reject) => {
    init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
  }));
  const logout = signOutHostedAccount();
  await vi.advanceTimersByTimeAsync(1_999);
  const signal = fetcher.mock.calls[1][1].signal;
  expect(signal?.aborted).toBe(false);
  expect(replace).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(signal?.aborted).toBe(true);
  await logout;
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/auth/logout', resolveUrl]);
  expect(amr).toEqual(['changed']);
  expect(warn).toHaveBeenCalledOnce();
  expect(getHostedAccountState()).toBe('signed-out');
  expect(replace).toHaveBeenCalledOnce();
});

it('bounds a stalled session response body and releases the deadline after completion', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const response = Response.json({ current: a });
  vi.spyOn(response, 'json').mockReturnValue(new Promise(() => {}));
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response).mockResolvedValueOnce(Response.json({ current: a }));
  const pending = resolveAmrSession(fetcher, origin, 'binding');
  const done = vi.fn();
  void pending.then(done);
  await vi.advanceTimersByTimeAsync(2000);
  expect(done).toHaveBeenCalledWith({ target: null, failed: true });
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect((await resolveAmrSession(fetcher, origin)).target).toEqual(a);
  await vi.advanceTimersByTimeAsync(2000);
  expect(fetcher.mock.calls[1][1]?.signal?.aborted).toBe(false);
});
