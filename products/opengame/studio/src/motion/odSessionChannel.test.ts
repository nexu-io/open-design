// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { safeLocalStorage } from '../utils/safeStorage';
import {
  OD_AUTH_SESSION_CHANNEL_NAME,
  OD_SESSION_CHANNEL_NAME,
  announceOdSessionChange,
  isAmrAuthSessionMessage,
  isOdSessionChangedMessage,
  noteOdSessionAccount,
  resetOdSessionChannelForTest,
  bindStudioSignoutOwner,
  studioSignoutOwner,
  signOutMergedSiteAmrSession,
  signOutMergedSiteAmrSessionBeforeNavigation,
  subscribeAmrAuthSessionChanges,
  subscribeMergedSessionChanges,
  subscribeOdSessionChanges,
  type OdSessionChangedMessage,
} from './odSessionChannel';

type FakeMessageListener = (event: MessageEvent) => void;
const fakeChannels = new Map<string, Set<FakeBroadcastChannel>>();
class FakeBroadcastChannel {
  onmessage: FakeMessageListener | null = null;
  private readonly listeners = new Set<EventListenerOrEventListenerObject>();
  private closed = false;

  constructor(private readonly name: string) {
    let peers = fakeChannels.get(name);
    if (!peers) {
      peers = new Set();
      fakeChannels.set(name, peers);
    }
    peers.add(this);
  }

  postMessage(data: unknown): void {
    if (this.closed) throw new DOMException('Channel is closed', 'InvalidStateError');
    for (const peer of fakeChannels.get(this.name) ?? []) {
      if (peer === this || peer.closed) continue;
      queueMicrotask(() => peer.dispatch(data));
    }
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    if (type !== 'message') return;
    this.listeners.add(listener);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    if (type !== 'message') return;
    this.listeners.delete(listener);
  }

  close(): void {
    this.closed = true;
    fakeChannels.get(this.name)?.delete(this);
  }

  private dispatch(data: unknown): void {
    const event = { data } as MessageEvent;
    this.onmessage?.(event);
    for (const listener of this.listeners) {
      if (typeof listener === 'function') listener(event);
      else listener.handleEvent(event);
    }
  }
}

const nativeBroadcastChannel = globalThis.BroadcastChannel;

function useMergedSite(): void {
  const meta = document.createElement('meta');
  meta.name = 'od-public-base';
  meta.content = '/studio';
  meta.dataset.origin = window.location.origin;
  meta.dataset.api = '/studio/_api/site';
  meta.dataset.auth = '/studio/_api/game';
  meta.dataset.assets = '/studio-assets/game/abc1234';
  document.head.appendChild(meta);
  resetPublicBaseCache();
}


function useAmrMergedSite(enabled = true): void {
  useMergedSite();
  const meta = document.createElement('meta');
  meta.name = 'openmotion-auth';
  meta.content = 'session';
  if (enabled) {
    meta.dataset.amrSignoutEnabled = '1';
    meta.dataset.amrSignoutOrigin = 'https://vela-api.example.test';
  }
  document.head.appendChild(meta);
  resetPublicBaseCache();
}

function amrChannel() {
  const received: unknown[] = [];
  const page = new BroadcastChannel(OD_AUTH_SESSION_CHANNEL_NAME);
  page.onmessage = event => { received.push(event.data); };
  return { received, page };
}

/** Another same-origin page (the OpenDesign site or another Studio tab). */
function otherPage() {
  const received: unknown[] = [];
  const page = new BroadcastChannel(OD_SESSION_CHANNEL_NAME);
  page.onmessage = event => { received.push(event.data); };
  return { received, page };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 20));

beforeEach(() => {
  Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, writable: true, value: FakeBroadcastChannel });
  resetOdSessionChannelForTest();
  safeLocalStorage()?.clear();
});

afterEach(() => {
  resetOdSessionChannelForTest();
  fakeChannels.clear();
  Object.defineProperty(globalThis, 'BroadcastChannel', { configurable: true, writable: true, value: nativeBroadcastChannel });
  document.head.querySelectorAll('meta[name="od-public-base"], meta[name="openmotion-auth"]').forEach(meta => meta.remove());
  resetPublicBaseCache();
});

it('stays silent on the application host', async () => {
  const { received, page } = otherPage();
  const notices: OdSessionChangedMessage[] = [];
  const unsubscribe = subscribeOdSessionChanges(message => notices.push(message));
  announceOdSessionChange('logout');
  noteOdSessionAccount('user-a');
  noteOdSessionAccount('user-b');
  page.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' });
  await settle();
  expect(received).toEqual([]);
  expect(notices).toEqual([]);
  unsubscribe();
  page.close();
});

it('announces sign-out and sign-in to the other same-origin pages without account data', async () => {
  useMergedSite();
  const { received, page } = otherPage();
  announceOdSessionChange('logout');
  announceOdSessionChange('login');
  await settle();
  expect(received).toEqual([
    { type: 'od-session-changed', source: 'studio', reason: 'logout' },
    { type: 'od-session-changed', source: 'studio', reason: 'login' },
  ]);
  page.close();
});

it('re-reads the session for valid notices from the OpenDesign site and ignores anything else', async () => {
  useMergedSite();
  const notices: OdSessionChangedMessage[] = [];
  const unsubscribe = subscribeOdSessionChanges(message => notices.push(message));
  const { page } = otherPage();
  for (const message of [
    { type: 'od-session-changed', source: 'cloud', reason: 'logout' },
    { type: 'od-session-changed', source: 'cloud', reason: 'switch', token: 'ignored-extra' },
    { type: 'od-session-changed', source: 'cloud', reason: 'refresh' },
    { type: 'other', source: 'cloud', reason: 'logout' },
    { type: 'od-session-changed', source: 'evil', reason: 'logout' },
    'od-session-changed',
    null,
  ]) page.postMessage(message);
  await settle();
  expect(notices.map(notice => notice.reason)).toEqual(['logout', 'switch']);
  unsubscribe();
  page.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'login' });
  await settle();
  expect(notices).toHaveLength(2);
  page.close();
  expect(isOdSessionChangedMessage({ type: 'od-session-changed', source: 'studio', reason: 'login' })).toBe(true);
});

it('announces a sign-in and then a switch once each as the verified account changes in this browser', async () => {
  useMergedSite();
  const { received, page } = otherPage();
  noteOdSessionAccount('user-a');
  noteOdSessionAccount('user-a');
  noteOdSessionAccount(undefined);
  noteOdSessionAccount('user-b');
  noteOdSessionAccount('user-b');
  await settle();
  expect(received.map(message => (message as OdSessionChangedMessage).reason)).toEqual(['login', 'switch']);
  // After a sign-out the next account is a sign-in again, not a switch.
  announceOdSessionChange('logout');
  noteOdSessionAccount('user-c');
  await settle();
  expect(received.map(message => (message as OdSessionChangedMessage).reason)).toEqual(['login', 'switch', 'logout', 'login']);
  for (const message of received) expect(Object.keys(message as object).sort()).toEqual(['reason', 'source', 'type']);
  page.close();
});

it('treats the next account after a sign-out on the OpenDesign site as a sign-in', async () => {
  useMergedSite();
  const unsubscribe = subscribeOdSessionChanges(() => {});
  const { received, page } = otherPage();
  noteOdSessionAccount('user-a');
  await settle();
  page.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' });
  await settle();
  noteOdSessionAccount('user-a');
  await settle();
  expect(received.map(message => (message as OdSessionChangedMessage).reason)).toEqual(['login', 'login']);
  unsubscribe();
  page.close();
});

it('re-reads once and clears the last account after a console signed_out notice', async () => {
  useAmrMergedSite();
  safeLocalStorage()?.setItem('od.session.lastAccount.v1', 'user-a');
  const changes = vi.fn();
  let isSignedOut = false;
  const unsubscribe = subscribeMergedSessionChanges(changes, { isSignedOut: () => isSignedOut });
  const { page } = amrChannel();
  page.postMessage({ type: 'signed_out', confirmedAtMs: 123 });
  await settle();
  expect(changes).toHaveBeenCalledOnce();
  expect(safeLocalStorage()?.getItem('od.session.lastAccount.v1')).toBeNull();
  unsubscribe();
  page.close();
});

it('dedupes od:session logout and the matching console signed_out notice', async () => {
  useAmrMergedSite();
  const changes = vi.fn();
  let isSignedOut = false;
  const unsubscribe = subscribeMergedSessionChanges(changes, { isSignedOut: () => isSignedOut });
  changes.mockImplementation(() => { isSignedOut = true; });
  const odPage = otherPage().page;
  const amrPage = amrChannel().page;
  odPage.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' });
  amrPage.postMessage({ type: 'signed_out', confirmedAtMs: 123 });
  await settle();
  expect(changes).toHaveBeenCalledOnce();
  unsubscribe();
  odPage.close();
  amrPage.close();
});

it('applies logout and a quick sign-in as two transitions', async () => {
  useAmrMergedSite();
  const changes = vi.fn();
  const unsubscribe = subscribeMergedSessionChanges(changes);
  const page = otherPage().page;
  page.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' });
  await settle();
  safeLocalStorage()?.setItem('od.session.lastAccount.v1', 'user-a');
  page.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'login' });
  await settle();
  expect(changes).toHaveBeenCalledTimes(2);
  unsubscribe();
  page.close();
});

it('re-reads after logout, console re-login, and a second logout', async () => {
  useAmrMergedSite();
  let isSignedOut = false;
  const changes = vi.fn(() => { isSignedOut = true; });
  const unsubscribe = subscribeMergedSessionChanges(changes, { isSignedOut: () => isSignedOut });
  const odPage = otherPage().page;
  const amrPage = amrChannel().page;
  odPage.postMessage({ type: 'od-session-changed', source: 'cloud', reason: 'logout' });
  await settle();
  expect(changes).toHaveBeenCalledOnce();
  isSignedOut = false;
  amrPage.postMessage({ type: 'signed_out', confirmedAtMs: 456 });
  await settle();
  expect(changes).toHaveBeenCalledTimes(2);
  unsubscribe();
  odPage.close();
  amrPage.close();
});

it('re-reads for every changed notice', async () => {
  useAmrMergedSite();
  const changes = vi.fn();
  const unsubscribe = subscribeMergedSessionChanges(changes);
  const page = amrChannel().page;
  page.postMessage('changed');
  page.postMessage('changed');
  await settle();
  expect(changes).toHaveBeenCalledTimes(2);
  unsubscribe();
  page.close();
});

it('announces a same-account re-login after a console sign-out clears the account key', async () => {
  useAmrMergedSite();
  safeLocalStorage()?.setItem('od.session.lastAccount.v1', 'user-a');
  const unsubscribe = subscribeMergedSessionChanges(() => {});
  const { page: consolePage } = amrChannel();
  const { received, page: other } = otherPage();
  consolePage.postMessage({ type: 'signed_out', confirmedAtMs: 123 });
  await settle();
  expect(safeLocalStorage()?.getItem('od.session.lastAccount.v1')).toBeNull();
  noteOdSessionAccount('user-a');
  await settle();
  expect(received).toEqual([{ type: 'od-session-changed', source: 'studio', reason: 'login' }]);
  unsubscribe();
  consolePage.close();
  other.close();
});

it('does not handle a broadcast from the signing tab itself', async () => {
  useAmrMergedSite();
  const changes = vi.fn();
  const unsubscribe = subscribeMergedSessionChanges(changes);
  announceOdSessionChange('logout');
  await settle();
  expect(changes).not.toHaveBeenCalled();
  unsubscribe();
});

it('ignores signing_out-only and malformed console notices', async () => {
  useAmrMergedSite();
  const notices: unknown[] = [];
  const unsubscribe = subscribeAmrAuthSessionChanges(message => notices.push(message));
  const { page } = amrChannel();
  for (const message of [
    { type: 'signing_out' },
    { type: 'signed_out' },
    { type: 'signed_out', confirmedAtMs: '123' },
    { type: 'signed_out', confirmedAtMs: Number.NaN },
    { type: 'signed_out', confirmedAtMs: 123, extra: true },
    { type: 'other', confirmedAtMs: 123 },
    null,
    'changed with extra text',
  ]) page.postMessage(message);
  await settle();
  expect(notices).toEqual([]);
  expect(isAmrAuthSessionMessage({ type: 'signed_out', confirmedAtMs: 123 })).toBe(true);
  expect(isAmrAuthSessionMessage({ type: 'signing_out' })).toBe(true);
  expect(isAmrAuthSessionMessage({ type: 'signed_out', confirmedAtMs: Number.NaN })).toBe(false);
  unsubscribe();
  page.close();
});

it('does nothing when the merged-site AMR flag is off', async () => {
  useAmrMergedSite(false);
  const changes = vi.fn();
  const unsubscribe = subscribeMergedSessionChanges(changes);
  const page = new BroadcastChannel(OD_AUTH_SESSION_CHANNEL_NAME);
  page.postMessage({ type: 'signed_out', confirmedAtMs: 123 });
  await settle();
  expect(changes).not.toHaveBeenCalled();
  unsubscribe();
  page.close();
});


const studioOwner = { appUserId: 'app-1', sessionId: 'sess-1' };

it('keeps AMR calls disabled without the merged-site flag or public base', async () => {
  const fetcher = vi.fn();
  await signOutMergedSiteAmrSession(studioOwner, fetcher);
  expect(fetcher).not.toHaveBeenCalled();
  useAmrMergedSite(false);
  await signOutMergedSiteAmrSession(studioOwner, fetcher);
  expect(fetcher).not.toHaveBeenCalled();
});

it('resolves and signs out the AMR session, then broadcasts signed_out', async () => {
  useAmrMergedSite();
  const { received, page } = amrChannel();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-1', sessionId: 'sess-1' } }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  await signOutMergedSiteAmrSession(studioOwner, fetcher);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0]?.[0]).toBe('https://vela-api.example.test/api/auth/account/resolve');
  expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ method: 'GET', credentials: 'include' });
  expect(fetcher.mock.calls[1]?.[0]).toBe('https://vela-api.example.test/api/auth/sign-out');
  expect(fetcher.mock.calls[1]?.[1]).toMatchObject({
    method: 'POST', credentials: 'include',
    keepalive: true,
    body: JSON.stringify({ expectedAppUserId: 'app-1', expectedSessionId: 'sess-1' }),
  });
  await settle();
  expect(received).toEqual([{ type: 'signed_out', confirmedAtMs: expect.any(Number) }]);
  page.close();
});

it('gives AMR account resolve its own 2 second timeout', async () => {
  vi.useFakeTimers();
  useAmrMergedSite();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const fetcher = vi.fn((_input: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  }));
  try {
    const logout = signOutMergedSiteAmrSession(studioOwner, fetcher);
    expect(fetcher).toHaveBeenCalledOnce();
    const resolveSignal = fetcher.mock.calls[0]?.[1]?.signal;
    expect(resolveSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(resolveSignal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await logout;
    expect(resolveSignal?.aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalled();
  } finally {
    warn.mockRestore();
    vi.useRealTimers();
  }
});

it.each([401, 404])('treats AMR %i sign-out as already signed out', async status => {
  useAmrMergedSite();
  const { received, page } = amrChannel();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-1', sessionId: 'sess-1' } }))
    .mockResolvedValueOnce(new Response(null, { status }));
  await signOutMergedSiteAmrSession(studioOwner, fetcher);
  await settle();
  expect(received).toEqual([{ type: 'signed_out', confirmedAtMs: expect.any(Number) }]);
  page.close();
});

it('re-resolves after AMR account mismatch and broadcasts changed', async () => {
  useAmrMergedSite();
  const { received, page } = amrChannel();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-1', sessionId: 'sess-1' } }))
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-2', sessionId: 'sess-2' } }));
  await signOutMergedSiteAmrSession(studioOwner, fetcher);
  expect(fetcher).toHaveBeenCalledTimes(3);
  await settle();
  expect(received).toEqual(['changed']);
  page.close();
});

it('retries AMR 5xx failures once, then broadcasts changed without revoke', async () => {
  useAmrMergedSite();
  const { received, page } = amrChannel();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-1', sessionId: 'sess-1' } }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  await signOutMergedSiteAmrSession(studioOwner, fetcher);
  await Promise.resolve();
  expect(fetcher.mock.calls.map(call => call[0])).toEqual([
    'https://vela-api.example.test/api/auth/account/resolve',
    'https://vela-api.example.test/api/auth/sign-out',
    'https://vela-api.example.test/api/auth/sign-out',
  ]);
  await settle();
  expect(received).toEqual(['changed']);
  expect(warn).toHaveBeenCalled();
  warn.mockRestore();
  page.close();
});

it('retries network errors once, then broadcasts changed without revoke', async () => {
  useAmrMergedSite();
  const { received, page } = amrChannel();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-1', sessionId: 'sess-1' } }))
    .mockRejectedValueOnce(new Error('network down'))
    .mockRejectedValueOnce(new Error('network still down'))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  await signOutMergedSiteAmrSession(studioOwner, fetcher);
  await Promise.resolve();
  expect(fetcher.mock.calls.map(call => call[0])).toEqual([
    'https://vela-api.example.test/api/auth/account/resolve',
    'https://vela-api.example.test/api/auth/sign-out',
    'https://vela-api.example.test/api/auth/sign-out',
  ]);
  await settle();
  expect(received).toEqual(['changed']);
  expect(warn).toHaveBeenCalled();
  warn.mockRestore();
  page.close();
});

it('settles AMR sign-out before a navigation callback runs', async () => {
  useAmrMergedSite();
  let resolveSignout!: (response: Response) => void;
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-1', sessionId: 'sess-1' } }))
    .mockImplementationOnce(() => new Promise<Response>(resolve => { resolveSignout = resolve; }));
  const navigate = vi.fn();
  const logout = (async () => {
    await signOutMergedSiteAmrSessionBeforeNavigation(studioOwner, fetcher, 100);
    navigate();
  })();
  await Promise.resolve();
  await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(navigate).not.toHaveBeenCalled();
  resolveSignout(new Response(null, { status: 204 }));
  await logout;
  expect(navigate).toHaveBeenCalledOnce();
});

it('navigates after the bounded wait and skips the wait when disabled', async () => {
  useAmrMergedSite();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-1', sessionId: 'sess-1' } }))
    .mockImplementationOnce(() => new Promise<Response>(() => {}));
  const navigate = vi.fn();
  const logout = (async () => {
    await signOutMergedSiteAmrSessionBeforeNavigation(studioOwner, fetcher, 20);
    navigate();
  })();
  await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 25));
  await logout;
  expect(navigate).toHaveBeenCalledOnce();

  document.head.querySelector('meta[name="openmotion-auth"]')?.remove();
  useAmrMergedSite(false);
  const disabledFetch = vi.fn();
  const immediate = (async () => {
    await signOutMergedSiteAmrSessionBeforeNavigation(studioOwner, disabledFetch, 1_000);
    navigate('disabled');
  })();
  await immediate;
  expect(disabledFetch).not.toHaveBeenCalled();
  expect(navigate).toHaveBeenCalledWith('disabled');
});

it('broadcasts one changed notice and warning when navigation wait times out', async () => {
  useAmrMergedSite();
  const { received, page } = amrChannel();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  let resolveSignout!: (response: Response) => void;
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-1', sessionId: 'sess-1' } }))
    .mockImplementationOnce(() => new Promise<Response>(resolve => { resolveSignout = resolve; }));
  try {
    await signOutMergedSiteAmrSessionBeforeNavigation(studioOwner, fetcher, 10);
    await settle();
    expect(received).toEqual(['changed']);
    expect(warn).toHaveBeenCalledOnce();
    resolveSignout(new Response(null, { status: 204 }));
    await settle();
    expect(received).toEqual(['changed']);
    expect(warn).toHaveBeenCalledOnce();
  } finally {
    warn.mockRestore();
    page.close();
  }
});

it.each(['success', 'failure'] as const)('ignores a late AMR sign-out %s after navigation timeout', async outcome => {
  useAmrMergedSite();
  const { received, page } = amrChannel();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  let finishSignout!: () => void;
  let failSignout!: () => void;
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-1', sessionId: 'sess-1' } }))
    .mockImplementationOnce(() => new Promise<Response>((resolve, reject) => {
      finishSignout = () => resolve(new Response(null, { status: 204 }));
      failSignout = () => reject(new Error('network down'));
    }))
    .mockRejectedValue(new Error('network still down'));
  try {
    await signOutMergedSiteAmrSessionBeforeNavigation(studioOwner, fetcher, 10);
    await settle();
    expect(received).toEqual(['changed']);
    expect(warn).toHaveBeenCalledOnce();
    if (outcome === 'success') finishSignout();
    else failSignout();
    await settle();
    expect(received).toEqual(['changed']);
    expect(warn).toHaveBeenCalledOnce();
  } finally {
    warn.mockRestore();
    page.close();
  }
});

it('keeps a fast AMR sign-out as one signed_out notice before navigation', async () => {
  useAmrMergedSite();
  const { received, page } = amrChannel();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: { appUserId: 'app-1', sessionId: 'sess-1' } }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  try {
    await signOutMergedSiteAmrSessionBeforeNavigation(studioOwner, fetcher, 100);
    await settle();
    expect(received).toEqual([{ type: 'signed_out', confirmedAtMs: expect.any(Number) }]);
    expect(warn).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
    page.close();
  }
});

it('skips AMR sign-out when account resolve has no current session', async () => {
  useAmrMergedSite();
  const fetcher = vi.fn().mockResolvedValue(Response.json({ current: null }));
  await signOutMergedSiteAmrSession(studioOwner, fetcher);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  ['app-1', 'app-2'],
  ['app-2', 'app-1'],
])('does not sign out the console when Studio owns %s and the console owns %s', async (studio, current) => {
  useAmrMergedSite();
  const fetcher = vi.fn().mockResolvedValue(Response.json({ current: { appUserId: current, sessionId: 'other' } }));
  await signOutMergedSiteAmrSessionBeforeNavigation(studioSignoutOwner(studio), fetcher);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]?.[1]?.method).toBe('GET');
});

it('keeps the first verified session binding across refreshes and rejects a replacement session', async () => {
  useAmrMergedSite();
  const fetcher = vi.fn()
    .mockResolvedValueOnce(Response.json({ current: studioOwner }))
    .mockResolvedValueOnce(Response.json({ current: { ...studioOwner, sessionId: 'other' } }));
  bindStudioSignoutOwner(studioOwner.appUserId, fetcher);
  await settle();
  bindStudioSignoutOwner(studioOwner.appUserId, fetcher);
  const owner = studioSignoutOwner(studioOwner.appUserId);
  expect(owner).toEqual(studioOwner);
  bindStudioSignoutOwner(null);
  await signOutMergedSiteAmrSessionBeforeNavigation(owner, fetcher);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls.every(([, init]) => init.method === 'GET')).toBe(true);
});

it('never adopts a replacement session when the first binding completes during local logout', async () => {
  useAmrMergedSite();
  const first = Promise.withResolvers<Response>();
  const fetcher = vi.fn().mockReturnValueOnce(first.promise)
    .mockImplementation(async () => Response.json({ current: { ...studioOwner, sessionId: 'replacement' } }));
  bindStudioSignoutOwner(studioOwner.appUserId, fetcher);
  const clicked = studioSignoutOwner(studioOwner.appUserId);
  expect(clicked).toEqual({ appUserId: studioOwner.appUserId });
  first.resolve(Response.json({ current: studioOwner }));
  await vi.waitFor(() => expect(studioSignoutOwner(studioOwner.appUserId)).toEqual(studioOwner));
  bindStudioSignoutOwner(null);
  expect(await signOutMergedSiteAmrSessionBeforeNavigation(clicked, fetcher)).toBe('changed');
  expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'GET']);
});

it('asks the other tab to recheck instead of announcing logout without a binding after reload', async () => {
  useAmrMergedSite();
  const { page, received } = amrChannel();
  const fetcher = vi.fn().mockResolvedValue(Response.json({ current: studioOwner }));
  await signOutMergedSiteAmrSessionBeforeNavigation(studioSignoutOwner(studioOwner.appUserId), fetcher);
  await settle();
  expect(received).toEqual(['changed']);
  expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual(['GET']);
  page.close();
});

it('does not reuse the previous binding when signing out immediately after signing back in', async () => {
  useAmrMergedSite();
  const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ current: studioOwner }))
    .mockImplementation(async () => Response.json({ current: { ...studioOwner, sessionId: 'new' } }));
  bindStudioSignoutOwner(studioOwner.appUserId, fetcher);
  await vi.waitFor(() => expect(studioSignoutOwner(studioOwner.appUserId)).toEqual(studioOwner));
  bindStudioSignoutOwner(null);
  bindStudioSignoutOwner(studioOwner.appUserId, fetcher);
  const clicked = studioSignoutOwner(studioOwner.appUserId);
  expect(clicked?.sessionId).toBeUndefined();
  expect(await signOutMergedSiteAmrSessionBeforeNavigation(clicked, fetcher)).toBe('changed');
  expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'GET', 'GET']);
});

it.each([undefined, '', ' '])('skips AMR logout when resolve lacks a usable session ID (%s)', async sessionId => {
  useAmrMergedSite();
  const fetcher = vi.fn().mockResolvedValue(Response.json({ current: { appUserId: studioOwner.appUserId, sessionId } }));
  await signOutMergedSiteAmrSessionBeforeNavigation(studioSignoutOwner(studioOwner.appUserId), fetcher);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]?.[1]?.method).toBe('GET');
});

it('does not use the console as the source of a missing Studio account', async () => {
  useAmrMergedSite();
  const fetcher = vi.fn();
  await signOutMergedSiteAmrSessionBeforeNavigation(studioSignoutOwner(null), fetcher);
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(['app-1', 'app-2'])('uses the legacy owner for both logout targets when the console is %s', async appUserId => {
  const meta = document.createElement('meta');
  meta.name = 'openmotion-auth';
  const logout = 'https://site.example.test/studio/auth/logout';
  Object.assign(meta.dataset, {
    legacyStudioOrigin: location.origin, mergedStudioLogout: logout,
    amrSignoutEnabled: '1', amrSignoutOrigin: 'https://vela-api.example.test',
  });
  document.head.appendChild(meta);
  const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
    init?.method === 'GET' ? Response.json({ appUserId, sessionId: 'sess-1' }) : Response.json({ ok: true }));
  await signOutMergedSiteAmrSessionBeforeNavigation(studioOwner, fetcher);
  expect(fetcher).toHaveBeenCalledWith(logout, expect.objectContaining({
    method: 'POST', credentials: 'include', redirect: 'error', headers: { 'x-expected-app-user-id': 'app-1' },
  }));
  const posts = fetcher.mock.calls.filter(([url, init]) => url !== logout && init?.method === 'POST');
  expect(posts.map(([, init]) => JSON.parse(String(init?.body)))).toEqual(appUserId === 'app-1'
    ? [{ expectedAppUserId: 'app-1', expectedSessionId: 'sess-1' }] : []);
});
