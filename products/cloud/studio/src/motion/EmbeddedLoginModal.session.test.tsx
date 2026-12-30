// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { studioApiFetch } from '../utils/studioApiFetch';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { acceptVerifiedSession, getHostedAccountState, resetAccountSummaryCacheForTest, useAccountSummary } from './AccountSettings';
import { EntitlementPromoModal } from './EntitlementPromoModal';
import { EmbeddedLoginModal } from './EmbeddedLoginModal';
import { installPrivateSession, readPrivateView, verifyPrivateSession } from './privateSession';
import { PRIVATE_SCOPE_STORAGE_KEY } from './privateAccountStorage';
import { clearPrivateSwrCache, getPrivateSwrIdentity } from './swrCache';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const popup = vi.hoisted(() => vi.fn<typeof import('./popupAuth').openAuthPopup>());
vi.mock('./popupAuth', async original => ({ ...await original<typeof import('./popupAuth')>(), openAuthPopup: popup }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(), isBrowserTrackingSuppressed: () => true }));

// The session listeners subscribe when the account module first loads.
const notices = vi.hoisted(() => {
  document.head.innerHTML = `<meta name="od-public-base" content="/studio" data-origin="${location.origin}"
    data-api="/studio/site-api" data-assets="/studio/assets" data-auth="/studio/auth-api">`;
  const channel = new EventTarget();
  vi.stubGlobal('BroadcastChannel', class {
    constructor(readonly name: string) {}
    addEventListener(type: string, listener: EventListener) {
      if (this.name === 'od:session') channel.addEventListener(type, listener);
    }
    postMessage() {}
    close() {}
  });
  return channel;
});

const account = (id: string) => Response.json({
  authenticated: true, user: { id }, activeWorkspace: { id: 'workspace' },
}, { headers: { 'X-Studio-Owner': id } });
const finish = vi.fn();
let privateResponse: Response | Promise<Response> | undefined;
let nextSummary: () => Promise<Response>;
let current: string | null;
let focusResponse: Promise<Response> | undefined;
let focusTab: (event?: 'focus' | 'online' | 'visibilitychange') => void;
let session: Promise<void> | undefined;
let recheck: Promise<void> | undefined;
let dispose: () => void;
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  safeSessionStorage()?.clear();
  safeLocalStorage()?.clear();
  document.head.innerHTML = `<meta name="od-public-base" content="/studio" data-origin="${location.origin}"
    data-api="/studio/site-api" data-assets="/studio/assets" data-auth="/studio/auth-api">`;
  resetPublicBaseCache();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  current = null;
  privateResponse = undefined;
  focusResponse = undefined;
  session = undefined;
  recheck = undefined;
  popup.mockReset();
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  finish.mockClear();
  nextSummary = async () => account(current!);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const path = new URL(String(input), location.href).pathname;
    if (privateResponse && (path.endsWith('/write') || path.endsWith('/projects') || path.endsWith('/phase1/call'))) return privateResponse;
    if (path === '/auth/session') await session;
    if (recheck && (path === '/auth/me' || path.endsWith('/account/summary'))) await recheck;
    if (path === '/auth/me' && focusResponse) return focusResponse;
    if (path === '/auth/me') return current ? account(current) : Response.json({ errorCode: 'auth_required' }, { status: 401 });
    if (path.endsWith('/account/summary')) return nextSummary();
    if (path.endsWith('/projects')) return new Response(null, { status: 401 });
    if (path.endsWith('/begin')) return Response.json({
      providers: ['email'], turnstile: { enabled: false }, attemptId: 'attempt', embeddedEmailEnabled: true,
    });
    if (path.endsWith('/start')) return Response.json({ kind: 'password' });
    if (path.endsWith('/password')) current = 'first';
    if (path.endsWith('/finish')) finish();
    return Response.json({ authenticated: !!current });
  });
  // Happy DOM's window.focus() is a no-op. Exercise the installed listener directly.
  const listeners = vi.spyOn(window, 'addEventListener');
  dispose = installPrivateSession(acceptVerifiedSession);
  const focus = listeners.mock.calls.find(([type]) => type === 'focus')?.[1];
  listeners.mockRestore();
  if (typeof focus !== 'function') throw new Error('Missing session focus listener');
  focusTab = (event = 'focus') => focus.call(window, new Event(event));
  expect(readPrivateView().owner).toBeUndefined();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  dispose();
  clearPrivateSwrCache();
  resetAccountSummaryCacheForTest();
  setCachedCloudDisklessMode(null);
  document.head.querySelector('meta[name=od-public-base]')?.remove();
  resetPublicBaseCache();
  vi.unstubAllGlobals();
});

async function confirmGuest() {
  verifyPrivateSession();
  await vi.waitFor(() => expect(readPrivateView().guest).toBe(true));
}

function Login() {
  const [open, setOpen] = useState(true);
  return <EmbeddedLoginModal open={open} mode="guest" hookId="header_signin" onClose={() => setOpen(false)} />;
}

async function submit(field: string, value: string) {
  await act(async () => {
    const input = host.querySelector<HTMLInputElement>(`input[autocomplete="${field}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

async function login() {
  await act(async () => root.render(<Login />));
  await submit('email', 'fixture@example.test');
  await submit('current-password', crypto.randomUUID());
}

it('closes the dialog and finishes once when its summary confirms the guest sign-in', async () => {
  await confirmGuest();
  await login();
  expect(getHostedAccountState()).toBe('signed-in');
  expect(getPrivateSwrIdentity()).toBe('first:workspace');
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(host.querySelector('dialog[open]')).toBeNull();
  expect(finish).toHaveBeenCalledTimes(1);
});

it.each([
  ['first visit', 'focus first'], ['first visit', 'summary first'],
  ['confirmed guest', 'focus first'], ['confirmed guest', 'summary first'],
] as const)('finishes the same sign-in after focus (%s, %s)', async (initial, order) => {
  if (initial === 'confirmed guest') await confirmGuest();
  const summary = Promise.withResolvers<Response>();
  const focus = Promise.withResolvers<Response>();
  nextSummary = vi.fn().mockReturnValueOnce(summary.promise);
  await login();
  expect(nextSummary).toHaveBeenCalledOnce();
  focusResponse = focus.promise;
  const now = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 500);
  focusTab();
  now.mockRestore();
  if (order === 'summary first') {
    await act(async () => { summary.resolve(account('first')); });
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(host.querySelector('[role=alert]')).toBeNull();
    expect(finish).toHaveBeenCalledOnce();
  }
  await act(async () => {
    focus.resolve(account('first'));
    await vi.waitFor(() => expect(getPrivateSwrIdentity()).toBe('first:workspace'));
    if (order === 'focus first') summary.resolve(account('first'));
  });
  expect(getHostedAccountState()).toBe('signed-in');
  expect(host.querySelector('dialog[open]')).toBeNull();
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(finish).toHaveBeenCalledOnce();
});

it.each([
  ['other account', () => account('second'), 'second:workspace'],
  ['other workspace', () => Response.json({ authenticated: true, user: { id: 'first' }, activeWorkspaceId: 'other' },
    { headers: { 'X-Studio-Owner': 'other' } }), 'first:other'],
  ['guest', () => Response.json({ errorCode: 'auth_required' }, { status: 401 }), null],
] as const)('rejects a login summary when focus returns %s', async (scenario, response, scope) => {
  const summary = Promise.withResolvers<Response>();
  nextSummary = vi.fn().mockReturnValueOnce(summary.promise);
  await login();
  expect(nextSummary).toHaveBeenCalledOnce();
  focusResponse = Promise.resolve(response());
  await act(async () => { focusTab(); });
  await act(async () => { summary.resolve(account('first')); });
  expect(host.querySelector('dialog[open]')).not.toBeNull();
  expect(host.querySelector('[role=alert]')).not.toBeNull();
  expect(finish).not.toHaveBeenCalled();
  expect(getPrivateSwrIdentity()).toBe(scope);
  if (scenario === 'guest') expect(readPrivateView().guest).toBe(true);
});

it.each(['twice', 'online', 'visibilitychange', '401', '503', 'offline'] as const)(
  'accepts a valid sign-in summary across a background check (%s)', async event => {
    const summary = Promise.withResolvers<Response>();
    nextSummary = vi.fn().mockReturnValueOnce(summary.promise);
    await login();
    expect(nextSummary).toHaveBeenCalledOnce();
    await act(async () => {
      if (event === '503') focusResponse = Promise.resolve(new Response(null, { status: 503 }));
      if (event === 'offline') focusResponse = Promise.reject(new TypeError('offline'));
      if (event === '401') await studioApiFetch(apiUrl('projects'));
      else if (event === 'online' || event === 'visibilitychange') focusTab(event);
      else focusTab();
    });
    if (event === 'twice') {
      const now = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 380);
      await act(async () => { focusTab(); });
      now.mockRestore();
    }
    await act(async () => { summary.resolve(account('first')); });
    expect(getPrivateSwrIdentity()).toBe('first:workspace');
    expect(host.querySelector('dialog[open]')).toBeNull();
    expect(host.querySelector('[role=alert]')).toBeNull();
    expect(finish).toHaveBeenCalledOnce();
  },
);

it.each([
  ['login', 'pending'], ['login', 'confirmed'], ['switch', 'pending'],
  ['logout', 'pending'], ['logout', 'confirmed guest'],
] as const)('discards an outstanding sign-in after %s (%s)', async (reason, state) => {
  if (state === 'confirmed guest') await confirmGuest();
  const summary = Promise.withResolvers<Response>();
  const focus = Promise.withResolvers<Response>();
  nextSummary = vi.fn(async () => current ? account(current) : Response.json({ authenticated: false }))
    .mockReturnValueOnce(summary.promise);
  await login();
  expect(nextSummary).toHaveBeenCalledOnce();
  focusResponse = focus.promise;
  const now = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 500);
  await act(async () => {
    focusTab();
    if (state === 'confirmed') focus.resolve(account('first'));
  });
  now.mockRestore();
  focusResponse = undefined;
  if (reason === 'logout') current = null;
  await act(async () => {
    notices.dispatchEvent(new MessageEvent('message', {
      data: { type: 'od-session-changed', source: 'cloud', reason },
    }));
  });
  await act(async () => { summary.resolve(account('first')); });
  await act(async () => { focus.resolve(account('first')); });
  expect(getPrivateSwrIdentity()).toBe(current ? 'first:workspace' : null);
  expect(host.querySelector('dialog[open]')).not.toBeNull();
  expect(host.querySelector('[role=alert]')).not.toBeNull();
  expect(finish).not.toHaveBeenCalled();
});

it('rejects the delayed login result after another tab confirms a different account', async () => {
  await confirmGuest();
  const late = Promise.withResolvers<Response>();
  const summary = vi.fn(async () => account(current!)).mockReturnValueOnce(late.promise);
  nextSummary = summary;
  await login();
  expect(summary).toHaveBeenCalledTimes(1);
  await act(async () => {
    current = 'second';
    verifyPrivateSession(true);
    await vi.waitFor(() => expect(getPrivateSwrIdentity()).toBe('second:workspace'));
    late.resolve(account('first'));
  });
  expect(getPrivateSwrIdentity()).toBe('second:workspace');
  expect(host.querySelector('dialog[open]')).not.toBeNull();
  expect(host.querySelector('[role=alert]')).not.toBeNull();
  expect(finish).not.toHaveBeenCalled();
});

type Entry = 'embedded' | 'popup' | 'popup close' | 'workspace One Tap';
const success = vi.fn();
const complete = vi.fn();

async function start(entry: Entry) {
  success.mockClear();
  complete.mockClear();
  if (entry === 'embedded') {
    await login();
    return {};
  }
  if (entry === 'workspace One Tap') {
    let refresh!: ReturnType<typeof useAccountSummary>['refresh'];
    function Caller() {
      const account = useAccountSummary({ eager: false });
      useEffect(() => { refresh = account.refresh; }, [account.refresh]);
      return null;
    }
    await act(async () => root.render(<Caller />));
    current = 'first';
    let result!: ReturnType<typeof refresh>;
    await act(async () => { result = refresh(true); });
    return { result };
  }
  popup.mockImplementation(async (_url, options) => {
    current = 'first';
    if (entry === 'popup close') {
      return await options!.verifySessionOnClose!() ? { kind: 'success', verifiedViaSession: true } : { kind: 'closed' };
    }
    return { kind: 'success' };
  });
  await act(async () => root.render(<EntitlementPromoModal open mode="guest" hookId="header_signin"
    preferPopup onAuthSuccess={success} onCompleted={complete} onClose={() => {}} />));
  expect(popup).toHaveBeenCalledOnce();
  return {};
}

it.each(['popup', 'popup close', 'workspace One Tap'] as const)('accepts the confirmed guest sign-in for %s', async entry => {
  await confirmGuest();
  const { result } = await start(entry);
  if (entry === 'workspace One Tap') {
    expect(await result).toMatchObject({ userId: 'first', state: 'signed-in' });
  } else {
    expect(success).toHaveBeenCalledOnce();
    expect(complete).toHaveBeenCalledOnce();
  }
  expect(getPrivateSwrIdentity()).toBe('first:workspace');
});

it.each([
  ['embedded', 'pending switch'], ['popup', 'pending switch'],
  ['popup close', 'pending switch'], ['workspace One Tap', 'pending switch'],
  ['embedded', 'confirmed switch'], ['embedded', 'same login'],
] as const)('discards a stale %s result after a %s during the first summary decode', async (entry, scenario) => {
  const body = Promise.withResolvers<void>();
  const check = Promise.withResolvers<void>();
  const response = account('first');
  // Only hold the caller's decode. The fetch guard confirms the clone first.
  const read = response.json.bind(response);
  const decode = vi.spyOn(response, 'json').mockImplementation(async () => {
    const data = await read();
    await body.promise;
    return data;
  });
  nextSummary = vi.fn(async () => account(current!)).mockResolvedValueOnce(response);
  const { result } = await start(entry);
  expect(decode).toHaveBeenCalledOnce();
  expect(getPrivateSwrIdentity()).toBe('first:workspace');
  const same = scenario === 'same login';
  current = same ? 'first' : 'second';
  recheck = check.promise;
  await act(async () => {
    notices.dispatchEvent(new MessageEvent('message', {
      data: { type: 'od-session-changed', source: 'cloud', reason: same ? 'login' : 'switch' },
    }));
  });
  expect(readPrivateView().masked).toBe(!same);
  const confirm = async () => {
    await act(async () => {
      check.resolve();
      await vi.waitFor(() => expect(getPrivateSwrIdentity()).toBe(current + ':workspace'));
    });
  };
  if (scenario === 'confirmed switch') await confirm();
  await act(async () => {
    body.resolve();
    expect(await result).toBeUndefined();
  });
  expect(readPrivateView().masked).toBe(scenario === 'pending switch');
  if (entry === 'embedded') {
    expect(host.querySelector('dialog[open]')).not.toBeNull();
    expect(host.querySelector('[role=alert]')).not.toBeNull();
    expect(finish).not.toHaveBeenCalled();
  }
  expect(success).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
  await confirm();
  expect(finish).not.toHaveBeenCalled();
  expect(success).not.toHaveBeenCalled();
  expect(complete).not.toHaveBeenCalled();
});

function remoteScope(scope: string, refresh: boolean) {
  const storage = safeLocalStorage()!;
  storage.setItem(PRIVATE_SCOPE_STORAGE_KEY, scope);
  if (refresh) storage.setItem('om:account-change', JSON.stringify({ revision: crypto.randomUUID(), signedOut: false }));
  const page: EventTarget = window;
  page.dispatchEvent(new StorageEvent('storage', { key: PRIVATE_SCOPE_STORAGE_KEY }));
}

it.each([false, true])('rejects the embedded attempt if another tab takes over during the session probe (refresh: %s)', async refresh => {
  const pending = Promise.withResolvers<void>();
  session = pending.promise;
  await login();
  expect(current).toBe('first');
  expect(finish).not.toHaveBeenCalled();
  current = 'second';
  await act(async () => { remoteScope('second:workspace', refresh); });
  expect(readPrivateView().owner).toBe('second');
  await act(async () => { pending.resolve(); });
  expect(getPrivateSwrIdentity()).toBe('second:workspace');
  expect(finish).not.toHaveBeenCalled();
  expect(host.querySelector('dialog[open]')).not.toBeNull();
});

it.each([false, true])('covers a different scope until the same account is verified again (refresh: %s)', async refresh => {
  current = 'first';
  await studioApiFetch(apiUrl('account/summary'));
  focusResponse = Promise.resolve(new Response(null, { status: 503 }));
  remoteScope('first:workspace', true);
  expect(readPrivateView().masked).toBe(false);
  focusTab('online');
  expect(readPrivateView().masked).toBe(false);
  remoteScope('second:workspace', refresh);
  expect(readPrivateView().masked).toBe(true);
  await act(async () => {});
  expect(readPrivateView().masked).toBe(true);
  focusResponse = undefined;
  await act(async () => { focusTab('online'); });
  expect(readPrivateView()).toMatchObject({ masked: false, owner: 'first', revision: 0 });
  expect(getPrivateSwrIdentity()).toBe('first:workspace');
});

it.each([false, true])('keeps the same user editing across a workspace notification (refresh: %s)', async refresh => {
  current = 'first';
  await studioApiFetch(apiUrl('account/summary'));
  focusResponse = Promise.resolve(new Response(null, { status: 503 }));
  await act(async () => { remoteScope('first:next', refresh); });
  expect(readPrivateView()).toMatchObject({ masked: false, owner: 'first', revision: 0 });
  privateResponse = labeled('first', 'next');
  const result = studioApiFetch(apiUrl('design/projects/fixture/write'), { method: 'POST' });
  await expect(result).resolves.toBe(privateResponse);
  expect(readPrivateView()).toMatchObject({ masked: false, revision: 0 });
});

it.each(['document', 'probe'])('keeps an empty guest view visible during a remote login (%s)', async source => {
  if (source === 'probe') await confirmGuest();
  focusResponse = Promise.resolve(new Response(null, { status: 503 }));
  await act(async () => { remoteScope('second:workspace', false); });
  expect(readPrivateView().masked).toBe(false);
  expect(readPrivateView().owner).toBe(source === 'probe' ? null : undefined);
});

it.each(['first', 'first:', 'first:next:extra', 'first:bad scope', 'first-other:next'])(
  'keeps the cover for an ambiguous or different account scope (%s)', async scope => {
    current = 'first';
    await studioApiFetch(apiUrl('account/summary'));
    focusResponse = Promise.resolve(new Response(null, { status: 503 }));
    await act(async () => { remoteScope(scope, true); });
    expect(readPrivateView().masked).toBe(true);
    await expect(studioApiFetch(apiUrl('design/projects/fixture/write'), { method: 'POST' })).rejects.toMatchObject({ name: 'AbortError' });
  },
);

function labeled(user: string, workspace: string) {
  const label = createHash('sha256').update(JSON.stringify([user, workspace])).digest('hex');
  return Response.json({}, { headers: { 'X-Studio-Owner': label } });
}

it.each(['document', 'probe'])('keeps a guest visible when the new list beats the identity service (%s)', async source => {
  if (source === 'probe') await confirmGuest();
  focusResponse = Promise.resolve(new Response(null, { status: 503 }));
  await act(async () => { remoteScope('second:workspace', false); });
  expect(readPrivateView().masked).toBe(false);
  privateResponse = labeled('second', 'workspace');
  await expect(studioApiFetch(apiUrl('projects'))).resolves.toBe(privateResponse);
  expect(readPrivateView()).toMatchObject({ masked: false, owner: privateResponse.headers.get('X-Studio-Owner') });
  expect(getHostedAccountState()).not.toBe('signed-in');
  remoteScope('third:workspace', false);
  expect(readPrivateView().masked).toBe(true);
});

it('ignores a late first list across account notices without covering the new guest list', async () => {
  focusResponse = Promise.resolve(new Response(null, { status: 503 }));
  await act(async () => { remoteScope('first:workspace', false); });
  const delayed = Promise.withResolvers<Response>();
  privateResponse = delayed.promise;
  const old = studioApiFetch(apiUrl('projects'));
  focusResponse = Promise.resolve(new Response(null, { status: 503 }));
  await act(async () => { remoteScope('second:workspace', false); });
  delayed.resolve(labeled('first', 'workspace'));
  await expect(old).rejects.toMatchObject({ name: 'AbortError' });
  expect(readPrivateView().owner).toBeUndefined();
  expect(readPrivateView().masked).toBe(false);

  privateResponse = labeled('second', 'workspace');
  await expect(studioApiFetch(apiUrl('projects'))).resolves.toBe(privateResponse);
  expect(readPrivateView()).toMatchObject({ masked: false, owner: privateResponse.headers.get('X-Studio-Owner') });
});

it('does not trust a matching user marker over a different response owner', async () => {
  current = 'first';
  await studioApiFetch(apiUrl('account/summary'));
  focusResponse = Promise.resolve(new Response(null, { status: 503 }));
  await act(async () => { remoteScope('first:next', false); });
  privateResponse = labeled('second', 'next');
  const list = expect(studioApiFetch(apiUrl('projects'))).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(readPrivateView().masked).toBe(true));
  expect(readPrivateView().owner).toBe('first');
  focusResponse = Promise.resolve(account('second'));
  await act(async () => { focusTab('online'); });
  await list;
});

it('discards the previous workspace list after a matching new workspace response during an outage', async () => {
  current = 'first';
  await studioApiFetch(apiUrl('account/summary'));
  const delayed = Promise.withResolvers<Response>();
  privateResponse = delayed.promise;
  const old = studioApiFetch(apiUrl('phase1/call'), { method: 'POST' });
  focusResponse = Promise.resolve(new Response(null, { status: 503 }));
  await act(async () => { remoteScope('first:next', false); });
  privateResponse = labeled('first', 'next');
  await expect(studioApiFetch(apiUrl('projects'))).resolves.toBe(privateResponse);
  delayed.resolve(account('first'));
  await expect(old).rejects.toMatchObject({ name: 'AbortError' });
  expect(readPrivateView()).toMatchObject({ masked: false, revision: 0 });

  const headers = privateResponse.headers;
  focusResponse = Promise.resolve(Response.json({
    authenticated: true, user: { id: 'first' }, activeWorkspace: { id: 'next' },
  }, { headers }));
  await act(async () => { focusTab('online'); });
  function Workspace() {
    return useAccountSummary({ enabled: false }).account?.activeWorkspace?.id;
  }
  await act(async () => root.render(<Workspace />));
  expect(host.textContent).toBe('next');
});

it('accepts the first matching scope after a labelled list during a summary outage', async () => {
  privateResponse = labeled('first', 'workspace');
  await studioApiFetch(apiUrl('projects'));
  const owner = privateResponse.headers.get('X-Studio-Owner');
  expect(readPrivateView().owner).toBe(owner);
  expect(getPrivateSwrIdentity()).toBeNull();
  focusResponse = Promise.resolve(new Response(null, { status: 503 }));
  await act(async () => { remoteScope('first:workspace', false); });
  const save = studioApiFetch(apiUrl('design/projects/p/write'), { method: 'POST' });
  await expect(save).resolves.toBe(privateResponse);
  expect(readPrivateView()).toMatchObject({ owner, masked: false, revision: 0 });
  remoteScope('second:workspace', false);
  expect(readPrivateView().masked).toBe(true);
});
