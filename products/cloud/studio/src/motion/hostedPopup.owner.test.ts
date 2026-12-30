// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { acceptVerifiedSession, resetAccountSummaryCacheForTest } from './AccountSettings';
import { SA_GUEST_SEND_DRAFT_KEY } from './authRecoveryStore';
import { EntitlementModalHost, preloadEntitlementPromoModal } from './EntitlementModalHost';
import { openEntitlementModal } from './entitlementModalBus';
import * as popupAuth from './popupAuth';
import { beginStudioLogin } from './hostedPopupLogin';
import { odSilentSignInFrame } from './odSilentSignIn';
import { installPrivateSession, readPrivateView, verifyPrivateSession } from './privateSession';
import { subscribeStudioDraftReset } from './studioDraftSession';
import { clearPrivateSwrCache, getPrivateSwrIdentity } from './swrCache';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';

const notices = vi.hoisted(() => {
  const channel = new EventTarget();
  vi.stubGlobal('BroadcastChannel', class {
    constructor(readonly name: string) {}
    addEventListener(type: string, listener: EventListener) {
      if (this.name === 'od:session') channel.addEventListener(type, listener);
    }
    postMessage() {}
    close() {}
  });
  document.head.innerHTML = `<meta name="od-public-base" content="/studio" data-origin="${location.origin}"
    data-api="/studio" data-assets="/studio" data-auth="/studio">
    <meta name="openmotion-auth" content="guest" data-hosted-popup-origin="https://accounts.example.test"
      data-hosted-popup-issuer="https://accounts.example.test">`;
  return channel;
});

it.each(['fresh', 'guest', 'different account', 'workspace change'])('binds hosted continuation to the verified exchange (%s)', async mode => {
  safeLocalStorage()?.clear();
  safeSessionStorage()?.clear();
  resetPublicBaseCache();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  const email = 'guest@example.test';
  const user = { id: 'first', appUserId: 'expected', email };
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(true);
  vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const path = new URL(String(input), location.href).pathname;
    if (path === '/auth/me' && mode === 'workspace change') return Response.json({ authenticated: true, user, activeWorkspace: { id: 'previous' } });
    if (path === '/auth/me') return Response.json({ errorCode: 'auth_required' }, { status: 401 });
    if (path.endsWith('/account/summary')) return Response.json({
      authenticated: true, user: mode === 'different account' ? { id: 'other', appUserId: 'another' } : user,
      activeWorkspace: { id: 'workspace' },
    });
    return Response.json({ current: { ...user, sessionId: 'session' } });
  });
  const dispose = installPrivateSession(acceptVerifiedSession);
  const options = {
    returnTo: '/agent', hookId: 'header_signin', complete: vi.fn(), cancel: vi.fn(),
    beforeRedirect: vi.fn(), disconnect: vi.fn(),
  };
  try {
    if (mode !== 'fresh') {
      verifyPrivateSession();
      await vi.waitFor(() => expect(readPrivateView().owner).not.toBeUndefined());
    }
    const attempt = beginStudioLogin(options);
    await attempt.exchange(email);
    if (mode === 'different account' || mode === 'workspace change') {
      expect(options.complete).not.toHaveBeenCalled();
      expect(options.cancel).toHaveBeenCalledOnce();
      return;
    }
    expect(options.cancel).not.toHaveBeenCalled();
    expect(options.beforeRedirect).not.toHaveBeenCalled();
    expect(options.complete).toHaveBeenCalledOnce();
    expect(options.complete).toHaveBeenCalledWith({ method: 'email', ownerEpoch: expect.any(Number) });
  } finally {
    dispose();
    clearPrivateSwrCache();
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it.each(['matching', 'switched', 'mismatched first summary', 'replaced session', 'replaced account'])('only resumes the original popup send once (%s)', async mode => {
  safeLocalStorage()?.clear();
  safeSessionStorage()?.clear();
  resetPublicBaseCache();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const first = { id: 'first', appUserId: 'expected' };
  const other = { id: 'other', appUserId: 'another' };
  const identity = (user: typeof first) => Response.json({ authenticated: true, user, activeWorkspace: { id: 'workspace' } });
  const probeFirst = mode === 'matching' || mode === 'switched';
  const frame = Promise.withResolvers<boolean>();
  let signedIn = false;
  const send = vi.fn();
  const cancel = vi.fn();
  const resetEditor = vi.fn();
  const unsubscribeEditor = subscribeStudioDraftReset(resetEditor, vi.fn());
  const redirect = vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  vi.spyOn(popupAuth, 'openAuthPopup').mockResolvedValue({ kind: 'success', verifiedViaSession: true });
  vi.spyOn(odSilentSignInFrame, 'run').mockReturnValue(frame.promise);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const path = new URL(String(input), location.href).pathname;
    if (path.endsWith('/providers')) return Response.json({ providers: ['github'] });
    if (path.endsWith('/account/resolve')) {
      const sessionId = signedIn && mode === 'replaced session' ? 'replacement' : 'session';
      const resolved = signedIn && mode === 'replaced account' ? other : first;
      return Response.json({ current: { ...resolved, sessionId } });
    }
    if (path.endsWith('/account/summary')) return identity(mode === 'matching' ? first : other);
    if (path === '/auth/me') return signedIn ? identity(first) : Response.json({ errorCode: 'auth_required' }, { status: 401 });
    return Response.json({});
  });
  const dispose = installPrivateSession(acceptVerifiedSession);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const readDraft = () => JSON.parse(safeSessionStorage()?.getItem(SA_GUEST_SEND_DRAFT_KEY) ?? 'null');
  try {
    if (probeFirst) {
      verifyPrivateSession();
      await vi.waitFor(() => expect(readPrivateView().guest).toBe(true));
    }
    await preloadEntitlementPromoModal();
    await act(async () => root.render(createElement(EntitlementModalHost)));
    safeSessionStorage()?.setItem(SA_GUEST_SEND_DRAFT_KEY, JSON.stringify({ text: 'guest prompt', autoSend: true }));
    await act(async () => openEntitlementModal({ mode: 'guest', hookId: 'studio_generate', onAuthSuccess: send, onAuthCancel: cancel }));
    expect(readDraft().autoSend).toBe(true);
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-auth-provider=github]')!.click();
      await vi.waitFor(() => expect(odSilentSignInFrame.run).toHaveBeenCalledOnce());
      signedIn = true;
    });
    if (probeFirst) {
      // Focus identifies the popup user before the final summary request.
      await act(async () => {
        verifyPrivateSession();
        await vi.waitFor(() => expect(getPrivateSwrIdentity()).toBe('first:workspace'));
      });
      safeLocalStorage()?.setItem('motion.super-agent.read-result.first', 'private');
      expect(cancel).not.toHaveBeenCalled();
      expect(send).not.toHaveBeenCalled();
    }
    await act(async () => {
      frame.resolve(true);
      await vi.waitFor(() => expect(send.mock.calls.length + cancel.mock.calls.length + redirect.mock.calls.length).toBe(1));
    });
    expect(redirect).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(mode === 'matching' ? 1 : 0);
    if (mode !== 'matching') {
      expect(cancel).toHaveBeenCalledOnce();
      if (mode === 'switched') {
        expect(getPrivateSwrIdentity()).toBe('other:workspace');
        expect(safeLocalStorage()?.getItem('motion.super-agent.read-result.first')).toBeNull();
        expect(readDraft()).toBeNull();
      } else if (mode === 'replaced account') {
        expect(readDraft()).toBeNull();
        expect(resetEditor).toHaveBeenCalled();
      } else if (mode === 'mismatched first summary') {
        expect(getPrivateSwrIdentity()).toBe('other:workspace');
        expect(readDraft()).toBeNull();
        expect(resetEditor).toHaveBeenCalled();
      } else {
        expect(readDraft()).toEqual({ text: 'guest prompt', autoSend: false });
      }
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    unsubscribeEditor();
    dispose();
    clearPrivateSwrCache();
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    safeSessionStorage()?.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

it.each(['broadcast', 'storage then broadcast'])('cancels guest send on a cloud switch before the provider popup returns (%s)', async source => {
  safeLocalStorage()?.clear();
  safeSessionStorage()?.clear();
  resetPublicBaseCache();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const result = Promise.withResolvers<Awaited<ReturnType<typeof popupAuth.openAuthPopup>>>();
  const popup = vi.spyOn(popupAuth, 'openAuthPopup').mockReturnValue(result.promise);
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(true);
  const user = { id: 'second', appUserId: 'replacement' };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const path = new URL(String(input), location.href).pathname;
    if (path.endsWith('/providers')) return Response.json({ providers: ['github'] });
    if (path.endsWith('/account/resolve')) return Response.json({ current: { ...user, sessionId: 'replacement-session' } });
    return Response.json({ authenticated: true, user, activeWorkspace: { id: 'workspace' } });
  });
  const dispose = installPrivateSession(acceptVerifiedSession);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const send = vi.fn(), cancel = vi.fn();
  try {
    await preloadEntitlementPromoModal();
    await act(async () => root.render(createElement(EntitlementModalHost)));
    safeSessionStorage()?.setItem(SA_GUEST_SEND_DRAFT_KEY, JSON.stringify({ text: 'guest prompt', autoSend: true }));
    await act(async () => openEntitlementModal({ mode: 'guest', hookId: 'studio_generate', onAuthSuccess: send, onAuthCancel: cancel }));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-auth-provider=github]')!.click());
    expect(popup).toHaveBeenCalledOnce();
    await act(async () => {
      if (source === 'storage then broadcast') {
        const page: EventTarget = window;
        page.dispatchEvent(new StorageEvent('storage', {
          key: 'om:account-switch-pending', newValue: JSON.stringify({ via: 'switch' }),
        }));
        expect(safeSessionStorage()?.getItem(SA_GUEST_SEND_DRAFT_KEY)).toBeNull();
      }
      notices.dispatchEvent(new MessageEvent('message', { data: { type: 'od-session-changed', source: 'cloud', reason: 'switch' } }));
      result.resolve({ kind: 'success', verifiedViaSession: true });
      await vi.waitFor(() => expect(send.mock.calls.length + cancel.mock.calls.length).toBe(1));
    });
    expect(getPrivateSwrIdentity()).toBe('second:workspace');
    expect.soft(send).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(safeSessionStorage()?.getItem(SA_GUEST_SEND_DRAFT_KEY)).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    dispose();
    clearPrivateSwrCache();
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    safeSessionStorage()?.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
