// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { cleanupMounted, mountHost } from '../components/ui/mountHost.testHelpers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { claimHostedPopup } from '../utils/hostedPopup';
import { safeLocalStorage } from '../utils/safeStorage';
import { installMotionLane } from '../utils/motionLaneTestUtils';
import { getHostedAccountState, resetAccountSummaryCacheForTest, signOutHostedAccount, syncHostedAccountAfterSignIn } from './AccountSettings';
import { AccountStatus } from './AccountSettingsPanel';
import { isSigningOut } from './hostedSignout';
import { OD_AUTH_SESSION_CHANNEL_NAME, OD_SESSION_CHANNEL_NAME, resetOdSessionChannelForTest, studioSignoutOwner } from './odSessionChannel';

const request = vi.hoisted(() => vi.fn());
vi.mock('./gatewayClient', () => ({ gatewayRequest: request }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued'), isBrowserTrackingSuppressed: () => true }));

const owner = { appUserId: 'first', sessionId: 'original' };
const replacement = { ...owner, sessionId: 'next' };
const resolve = (current = owner) => Response.json({ current });
const fetcher = vi.fn<typeof fetch>();
const posts = () => fetcher.mock.calls.filter(([, init]) => init?.method === 'POST');
const sent = vi.fn();
const replace = vi.fn();
const channels = new Map<string, EventTarget>();
const flush = () => vi.advanceTimersByTimeAsync(0);
async function signIn(appUserId = owner.appUserId) {
  request.mockResolvedValueOnce({ authenticated: true, user: { id: 'local', appUserId } });
  expect((await syncHostedAccountAfterSignIn())?.appUserId).toBe(appUserId);
  sent.mockClear();
}
function expectRetained() {
  expect(posts()).toEqual([]);
  expect(getHostedAccountState()).toBe('signed-in');
  expect(safeLocalStorage()?.getItem('ogsd.logoutPending.v1')).toBeNull();
  expect(replace).not.toHaveBeenCalled();
  expect(sent).not.toHaveBeenCalled();
}

beforeEach(() => {
  installMotionLane();
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('location', Object.assign(new URL('https://site.example/studio/settings'), { replace }));
  vi.stubGlobal('BroadcastChannel', class extends EventTarget {
    constructor(name: string) { super(); channels.set(name, this); }
    postMessage(data: unknown) {
      if (channels.get(OD_SESSION_CHANNEL_NAME) === this || channels.get(OD_AUTH_SESSION_CHANNEL_NAME) === this) sent(data);
    }
    close() {}
  });
  const meta = document.createElement('meta');
  meta.name = 'od-public-base';
  meta.content = '/studio';
  Object.assign(meta.dataset, {
    origin: window.location.origin, api: '/studio/_api/site', auth: '/studio/_api/game', assets: '/studio-assets/game/build',
    amrSignoutEnabled: '1', amrSignoutOrigin: 'https://accounts.example.test',
  });
  document.head.append(meta);
  resetPublicBaseCache();
  resetOdSessionChannelForTest();
  fetcher.mockReset().mockImplementation(async (_, init) => init?.method === 'GET' ? resolve() : Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetcher);
});

afterEach(() => {
  cleanupMounted();
  resetAccountSummaryCacheForTest();
  resetOdSessionChannelForTest();
  document.head.querySelector('meta[name="od-public-base"]')?.remove();
  resetPublicBaseCache();
  safeLocalStorage()?.clear();
  channels.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it.each(['initial', 'automatic retry'])('waits for the pending %s before either sign-out', async phase => {
  const lookup = Promise.withResolvers<Response>();
  if (phase === 'automatic retry') fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
  fetcher.mockReturnValueOnce(lookup.promise);
  await signIn();
  await flush();
  const logout = signOutHostedAccount();
  await flush();
  expectRetained();
  lookup.resolve(resolve());
  expect((await logout).state).toBe('signed-out');
  expect(fetcher.mock.calls.filter(([, init]) => init?.method === 'GET')).toHaveLength(phase === 'initial' ? 1 : 2);
  expect(posts().map(([url]) => url)).toEqual(['/auth/logout', 'https://accounts.example.test/api/auth/sign-out']);
  expect(JSON.parse(String(posts()[1][1]?.body))).toEqual({ expectedAppUserId: owner.appUserId, expectedSessionId: owner.sessionId });
});

it('reserves a fresh lookup after two failures exclusively for a later click', async () => {
  fetcher.mockRejectedValueOnce(new DOMException('Timed out', 'TimeoutError'))
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  await signIn();
  await flush();
  expect(fetcher).toHaveBeenCalledTimes(2);
  await expect(signOutHostedAccount()).rejects.toThrow('Could not sign out');
  await flush();
  expectRetained();
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect((await signOutHostedAccount()).state).toBe('signed-out');
  expect(posts()).toHaveLength(2);
});

it.each(['login', 'switch', 'changed', 'signed_out'])('discards a pending result after another tab announces %s', async reason => {
  const lookup = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(lookup.promise);
  await signIn();
  const logout = expect(signOutHostedAccount()).rejects.toThrow('Could not sign out');
  const amr = reason === 'changed' || reason === 'signed_out';
  const data = amr ? reason === 'changed' ? reason : { type: reason, confirmedAtMs: 1 }
    : { type: 'od-session-changed', source: 'cloud', reason };
  channels.get(amr ? OD_AUTH_SESSION_CHANNEL_NAME : OD_SESSION_CHANNEL_NAME)?.dispatchEvent(new MessageEvent('message', { data }));
  lookup.resolve(resolve(replacement));
  await Promise.all([logout, flush()]);
  expectRetained();
  expect(studioSignoutOwner(owner.appUserId)?.sessionId).toBeUndefined();
});

const localCases = [
  ['expired', () => new Response(null, { status: 401 })],
  ['empty', () => Response.json({ current: null, candidates: [] })],
  ['different account', () => resolve({ appUserId: 'other', sessionId: 'different' })],
] as const;

function expectStudioOnly() {
  expect(posts().map(([url]) => url)).toEqual(['/auth/logout']);
  expect(getHostedAccountState()).toBe('signed-out');
  expect(replace).toHaveBeenCalledOnce();
  expect(sent).toHaveBeenCalledExactlyOnceWith('changed');
}

it.each(localCases)('signs out only Studio when the pending lookup confirms %s', async (_, reply) => {
  const lookup = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(lookup.promise);
  await signIn();
  const logout = signOutHostedAccount();
  await flush();
  expectRetained();
  lookup.resolve(reply());
  await logout;
  expect(fetcher).toHaveBeenCalledTimes(2);
  expectStudioOnly();
});

it.each(localCases)('remembers %s before the click without retrying or adopting a new session', async (_, reply) => {
  fetcher.mockResolvedValueOnce(reply());
  await signIn();
  await flush();
  expect(fetcher).toHaveBeenCalledTimes(1);
  await signOutHostedAccount();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expectStudioOnly();
});

it.each(['signed-in', 'reauth-required'] as const)('allows local logout without an app account ID (%s)', async state => {
  request.mockResolvedValueOnce({ authenticated: true, user: { id: 'local' } });
  const account = await syncHostedAccountAfterSignIn();
  if (!account) throw new Error('Missing Studio summary');
  expect(account.appUserId).toBeNull();
  sent.mockClear();
  await signOutHostedAccount({ account: { ...account, state } });
  expect(fetcher).toHaveBeenCalledOnce();
  expectStudioOnly();
});

it.each([
  ['404', () => new Response(null, { status: 404 })],
  ['invalid JSON', () => new Response('{')],
  ['missing current', () => Response.json({})],
  ['missing session ID', () => Response.json({ current: { appUserId: 'other' } })],
  ['invalid envelope', () => Response.json({ ...owner, current: false })],
  ['conflicting envelope', () => Response.json({ ...owner, current: null })],
] as const)('keeps both sessions after an inconclusive response (%s)', async (_, reply) => {
  const lookup = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(lookup.promise).mockResolvedValueOnce(reply());
  await signIn();
  const logout = signOutHostedAccount();
  lookup.resolve(reply());
  await expect(logout).rejects.toThrow('Could not sign out');
  await flush();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expectRetained();
});

it('does not follow a later same-account login in this tab', async () => {
  const lookup = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(lookup.promise);
  await signIn();
  const logout = expect(signOutHostedAccount()).rejects.toThrow('Could not sign out');
  await signIn();
  lookup.resolve(resolve(replacement));
  await logout;
  expectRetained();
});

it('finishes a stalled lookup within the navigation budget and ignores late success', async () => {
  const lookup = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(lookup.promise);
  await signIn();
  const logout = expect(signOutHostedAccount()).rejects.toThrow('Could not sign out');
  await Promise.all([logout, vi.advanceTimersByTimeAsync(3000)]);
  lookup.resolve(resolve());
  await flush();
  expectRetained();
});

it('never adopts a post-click retry when a pending lookup fails', async () => {
  const lookup = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(lookup.promise).mockResolvedValueOnce(resolve(replacement));
  await signIn();
  const logout = signOutHostedAccount();
  lookup.resolve(new Response(null, { status: 503 }));
  await expect(logout).rejects.toThrow('Could not sign out');
  expectRetained();
});

it('shares the three-second budget between the lookup and navigation', async () => {
  const lookup = Promise.withResolvers<Response>();
  const confirmation = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(lookup.promise).mockResolvedValueOnce(Response.json({ ok: true }))
    .mockReturnValueOnce(confirmation.promise);
  await signIn();
  const logout = signOutHostedAccount();
  await vi.advanceTimersByTimeAsync(1500);
  expectRetained();
  lookup.resolve(resolve());
  await vi.advanceTimersByTimeAsync(1499);
  expect(replace).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(replace).toHaveBeenCalledOnce();
  await logout;
  confirmation.resolve(new Response(null, { status: 204 }));
  await flush();
  expect(posts()).toHaveLength(2);
  expect(sent).toHaveBeenCalledExactlyOnceWith('changed');
});

it('retries a stalled background lookup only once and ignores the old result', async () => {
  const stalled = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(stalled.promise);
  await signIn();
  await vi.advanceTimersByTimeAsync(2000);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(studioSignoutOwner(owner.appUserId)).toEqual(owner);
  stalled.resolve(resolve(replacement));
  await vi.advanceTimersByTimeAsync(5000);
  expect(studioSignoutOwner(owner.appUserId)).toEqual(owner);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('keeps a later same-account session when the original request finishes after the click', async () => {
  const lookup = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(lookup.promise).mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(new Response(null, { status: 409 })).mockResolvedValueOnce(resolve(replacement));
  await signIn();
  const logout = signOutHostedAccount();
  await flush();
  expectRetained();
  lookup.resolve(resolve());
  await logout;
  expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'POST', 'POST', 'GET']);
  expect(JSON.parse(String(posts()[1][1]?.body))).toEqual({ expectedAppUserId: owner.appUserId, expectedSessionId: owner.sessionId });
  expect(sent).toHaveBeenCalledExactlyOnceWith('changed');
});

it('prepares the next click when the automatic retry fails during this click', async () => {
  const retry = Promise.withResolvers<Response>();
  fetcher.mockResolvedValueOnce(new Response(null, { status: 503 })).mockReturnValueOnce(retry.promise);
  await signIn();
  await flush();
  const logout = signOutHostedAccount();
  retry.resolve(new Response(null, { status: 503 }));
  await expect(logout).rejects.toThrow('Could not sign out');
  await flush();
  expectRetained();
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect((await signOutHostedAccount()).state).toBe('signed-out');
  expect(posts()).toHaveLength(2);
});

it('bounds the local request too and ignores a late response', async () => {
  const lookup = Promise.withResolvers<Response>();
  const local = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(lookup.promise).mockReturnValueOnce(local.promise);
  await signIn();
  const logout = signOutHostedAccount().then(() => 'done', () => 'failed');
  await vi.advanceTimersByTimeAsync(1000);
  lookup.resolve(resolve());
  await vi.advanceTimersByTimeAsync(2000);
  expect(posts()[0]?.[1]?.signal?.aborted).toBe(true);
  expect(await logout).toBe('failed');
  local.resolve(Response.json({ ok: true }));
  await flush();
  expect(posts()).toHaveLength(1);
  expect(sent).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});

it('cancels each pending popup even when Settings and the account menu share one sign-out', async () => {
  const lookup = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(lookup.promise);
  await signIn();
  const first = new AbortController();
  claimHostedPopup(() => first.abort(), first.signal);
  const settings = signOutHostedAccount({ skipProviderRefresh: true });
  expect(first.signal.aborted).toBe(true);
  const second = new AbortController();
  claimHostedPopup(() => second.abort(), second.signal);
  const menu = signOutHostedAccount();
  expect(second.signal.aborted).toBe(true);
  lookup.resolve(resolve());
  await Promise.all([settings, menu]);
  expect(posts().map(([url]) => url)).toEqual(['/auth/logout', 'https://accounts.example.test/api/auth/sign-out']);
  expect(menu).toBe(settings);
  expect(replace).toHaveBeenCalledOnce();
});

it('releases the shared sign-out after failure so either entry point can retry', async () => {
  const lookup = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(lookup.promise);
  await signIn();
  const menu = signOutHostedAccount();
  const settings = signOutHostedAccount({ skipProviderRefresh: true });
  // Settings can mount after the menu has already started signing out.
  const action = vi.fn();
  const host = mountHost(createElement(AccountStatus, {
    account: { state: 'signed-in', connections: [] }, busy: false, action, showToast: vi.fn(),
  }));
  const button = host.querySelector('button')!;
  const pending = { label: button.textContent, disabled: button.disabled };
  button.click();
  await act(async () => {
    lookup.resolve(new Response(null, { status: 503 }));
    await Promise.all([expect(menu).rejects.toThrow(), expect(settings).rejects.toThrow(), flush()]);
  });
  expectRetained();
  expect(pending).toEqual({ label: 'Signing out…', disabled: true });
  expect(action).not.toHaveBeenCalled();
  expect(button.textContent).toBe('Sign out');
  expect(button.disabled).toBe(false);
  expect(menu).toBe(settings);
  action.mockImplementationOnce(() => signOutHostedAccount({ skipProviderRefresh: true }));
  await act(async () => { button.click(); await flush(); });
  expect(action).toHaveBeenCalledExactlyOnceWith('logout');
  expect(posts()).toHaveLength(2);
});

it.each([
  ['different account', 'second', 200],
  ['different account', 'second', 503],
  ['different account', 'second', 409],
  ['same account', owner.appUserId, 200],
  ['same account', owner.appUserId, 503],
] as const)('isolates a new login (%s) from the previous local response (%s, %i)', async (_, appUserId, status) => {
  const previous = Promise.withResolvers<Response>();
  const current = Promise.withResolvers<Response>();
  const next = { appUserId, sessionId: 'next' };
  await signIn();
  await flush();
  expect(studioSignoutOwner(owner.appUserId)).toEqual(owner);
  fetcher.mockReturnValueOnce(previous.promise);
  const old = signOutHostedAccount().catch(() => 'stale failure');
  await flush();
  expect(isSigningOut()).toBe(true);
  fetcher.mockImplementation(async (url, init) => {
    if (url === '/auth/logout') return current.promise;
    return init?.method === 'GET' ? resolve(next) : Response.json({ ok: true });
  });
  await signIn(appUserId);
  await flush();
  const blocked = isSigningOut();
  const bound = studioSignoutOwner(appUserId);
  const settings = signOutHostedAccount({ skipProviderRefresh: true });
  const menu = signOutHostedAccount();
  const result = Promise.allSettled([settings, menu]);
  await flush();
  const marker = safeLocalStorage()?.getItem('ogsd.logoutPending.v1');
  previous.resolve(Response.json({ ok: true }, { status }));
  await flush();
  const late = await old;
  const busy = isSigningOut();
  const state = getHostedAccountState();
  const notices = sent.mock.calls.slice();
  const navigations = replace.mock.calls.length;
  const remaining = safeLocalStorage()?.getItem('ogsd.logoutPending.v1');
  current.resolve(Response.json({ ok: true }));
  await flush();
  expect(blocked).toBe(false);
  expect(bound).toEqual(next);
  expect(late).not.toBe('stale failure');
  expect(busy).toBe(true);
  expect(state).toBe('signed-in');
  expect(notices).toEqual([]);
  expect(navigations).toBe(0);
  expect(remaining).toBe(marker);
  expect(menu).toBe(settings);
  expect((await result).map(item => item.status)).toEqual(['fulfilled', 'fulfilled']);
  expect(posts().map(([url]) => url)).toEqual(['/auth/logout', '/auth/logout', 'https://accounts.example.test/api/auth/sign-out']);
  expect(posts()[1][1]?.headers).toEqual({ 'x-expected-app-user-id': appUserId });
  expect(JSON.parse(String(posts()[2][1]?.body))).toEqual({ expectedAppUserId: appUserId, expectedSessionId: next.sessionId });
  expect(replace).toHaveBeenCalledOnce();
  expect(isSigningOut()).toBe(false);
});

it('gives an already-bound local request ten seconds and allows a retry without announcing success', async () => {
  await signIn();
  await flush();
  const local = Promise.withResolvers<Response>();
  fetcher.mockReturnValueOnce(local.promise);
  const attempt = signOutHostedAccount();
  const outcome = attempt.then(() => 'done', () => 'failed');
  await vi.advanceTimersByTimeAsync(9999);
  expect(signOutHostedAccount()).toBe(attempt);
  expect(isSigningOut()).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  const released = !isSigningOut();
  local.resolve(Response.json({ ok: true }));
  await flush();
  expect(released).toBe(true);
  expect(await outcome).toBe('failed');
  expect(posts()[0][1]?.signal?.aborted).toBe(true);
  expect(posts()).toHaveLength(1);
  expect(getHostedAccountState()).toBe('signed-in');
  expect(sent).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
  expect(safeLocalStorage()?.getItem('ogsd.logoutPending.v1')).not.toBeNull();
  expect((await signOutHostedAccount()).state).toBe('signed-out');
  expect(posts()).toHaveLength(3);
});

const probes = () => fetcher.mock.calls.filter(([url]) => url === '/auth/session');

async function stallBoundLogout(probe: Promise<Response>) {
  await signIn();
  await flush();
  fetcher.mockReturnValueOnce(new Promise<Response>(() => {})).mockReturnValueOnce(probe);
  const result = signOutHostedAccount().then(account => account.state, () => 'failed');
  await vi.advanceTimersByTimeAsync(10_000);
  expect(probes()).toHaveLength(1);
  return { result };
}

it('finishes a timed-out local logout only after a fresh guest confirmation', async () => {
  const { result } = await stallBoundLogout(Promise.resolve(Response.json({ authenticated: false })));
  expect(await result).toBe('signed-out');
  expect(getHostedAccountState()).toBe('signed-out');
  expect(posts().map(([url]) => url)).toEqual(['/auth/logout', 'https://accounts.example.test/api/auth/sign-out']);
  expect(JSON.parse(String(posts()[1][1]?.body))).toEqual({ expectedAppUserId: owner.appUserId, expectedSessionId: owner.sessionId });
  expect(sent.mock.calls.map(([message]) => message.reason ?? message.type)).toEqual(['signed_out', 'logout']);
  expect(replace).toHaveBeenCalledOnce();
});

it.each(['signed in', 'unavailable', 'malformed', 'stalled'])('releases the controls after one inconclusive Studio probe (%s)', async reason => {
  const probe = Promise.withResolvers<Response>();
  const { result } = await stallBoundLogout(probe.promise);
  if (reason === 'signed in') probe.resolve(Response.json({ authenticated: true }));
  if (reason === 'unavailable') probe.resolve(Response.json({ authenticated: false }, { status: 503 }));
  if (reason === 'malformed') probe.resolve(Response.json({}));
  await vi.advanceTimersByTimeAsync(2000);
  expect(isSigningOut()).toBe(false);
  probe.resolve(Response.json({ authenticated: false }));
  await flush();
  expect(await result).toBe('failed');
  expect(probes()).toHaveLength(1);
  expect(posts()).toHaveLength(1);
  expect(getHostedAccountState()).toBe('signed-in');
  expect(sent).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});

it.each(['guest', 'failure', 'timeout'])('discards the Studio probe after a new login (%s)', async reply => {
  const probe = Promise.withResolvers<Response>();
  const { result } = await stallBoundLogout(probe.promise);
  fetcher.mockResolvedValueOnce(resolve(replacement));
  await signIn();
  if (reply === 'guest') probe.resolve(Response.json({ authenticated: false }));
  if (reply === 'failure') probe.reject(new Error('Connection lost'));
  await vi.advanceTimersByTimeAsync(2000);
  expect(await result).toBe('signed-in');
  expect(studioSignoutOwner(owner.appUserId)).toEqual(replacement);
  expect(posts()).toHaveLength(1);
  expect(sent).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});

it.each([200, 403, 503, 'timeout', 'retry'] as const)('drops the previous AMR receipt on both channels after a new login (%s)', async status => {
  await signIn();
  await flush();
  const receipt = Promise.withResolvers<Response>();
  fetcher.mockResolvedValueOnce(Response.json({ ok: true })).mockResolvedValueOnce(resolve());
  if (status === 'retry') fetcher.mockResolvedValueOnce(new Response(null, { status: 503 }));
  fetcher.mockReturnValueOnce(receipt.promise);
  const logout = signOutHostedAccount();
  await flush();
  const attempts = status === 'retry' ? 3 : 2;
  expect(posts()).toHaveLength(attempts);
  fetcher.mockResolvedValueOnce(resolve(replacement));
  await signIn();
  if (status !== 'timeout') receipt.resolve(new Response(null, { status: status === 'retry' ? 200 : status }));
  await vi.advanceTimersByTimeAsync(3000);
  await logout;
  receipt.resolve(new Response(null, { status: 200 }));
  await flush();
  expect(posts()).toHaveLength(attempts);
  expect(getHostedAccountState()).toBe('signed-in');
  expect(sent).not.toHaveBeenCalled();
  expect(replace).not.toHaveBeenCalled();
});

it.each(['missing', 403, 404] as const)('does not announce full logout without AMR confirmation after the Studio timeout (%s)', async reply => {
  const probe = Promise.withResolvers<Response>();
  const { result } = await stallBoundLogout(probe.promise);
  if (reply === 'missing') fetcher.mockResolvedValueOnce(Response.json({ current: null }));
  else fetcher.mockResolvedValueOnce(resolve()).mockResolvedValueOnce(new Response(null, { status: reply }));
  probe.resolve(Response.json({ authenticated: false }));
  await flush();
  expect(await result).toBe('signed-out');
  expect(sent).toHaveBeenCalledExactlyOnceWith('changed');
});
