// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { acceptVerifiedSession, resetAccountSummaryCacheForTest } from './AccountSettings';
import { preloadEntitlementPromoModal } from './EntitlementModalHost';
import { openEntitlementModal } from './entitlementModalBus';
import { installPrivateSession, verifyPrivateSession } from './privateSession';
import { clearPrivateSwrCache, getPrivateSwrIdentity } from './swrCache';
import { WorkspaceFrame } from './WorkspaceFrame';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

async function submit(field: string, value: string) {
  const form = document.querySelector<HTMLFormElement>('.om-embedded-auth form')!;
  const input = form.querySelector<HTMLInputElement>('input[autocomplete="' + field + '"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
}

it.each(['fresh', 'return', 'close'])('preserves the embedded attempt across workspace updates (%s)', async mode => {
  const head = document.head.innerHTML;
  const url = location.href;
  history.replaceState(null, '', '/studio/assets');
  document.head.innerHTML = `<meta name="od-public-base" content="/studio" data-origin="${location.origin}"
    data-api="/studio/site-api" data-assets="/studio/assets" data-auth="/studio/auth-api">
    <meta name="openmotion-auth" content="guest" data-embedded-auth="1">`;
  resetPublicBaseCache();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  const actions: string[] = [];
  let signedIn = false;
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const path = new URL(String(input), location.href).pathname;
    if (path.includes('/auth/embedded/')) actions.push(path.split('/').pop()!);
    if (path.endsWith('/begin')) return Response.json({
      attemptId: 'attempt', providers: ['email'], turnstile: { enabled: false }, embeddedEmailEnabled: true,
    });
    if (path.endsWith('/start')) return Response.json({ kind: 'password' });
    if (path.endsWith('/password')) signedIn = true;
    if (path.endsWith('/cancel')) signedIn = false;
    if (path === '/auth/me' && !signedIn) return Response.json({ errorCode: 'auth_required' }, { status: 401 });
    if (path.endsWith('/account/summary') || path === '/auth/me') return signedIn
      ? Response.json({ authenticated: true, user: { id: 'first' }, activeWorkspace: { id: 'workspace' } },
        { headers: { 'X-Studio-Owner': 'first' } })
      : Response.json({ authenticated: false });
    return Response.json({ authenticated: signedIn });
  });
  const dispose = installPrivateSession(acceptVerifiedSession);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await preloadEntitlementPromoModal();
    await act(async () => {
      root.render(<WorkspaceFrame waitForSaves={async () => {}}>{null}</WorkspaceFrame>);
    });
    if (mode === 'return') await act(async () => { verifyPrivateSession(); });
    await act(async () => { openEntitlementModal({ mode: 'guest', hookId: 'assets_empty' }); });
    if (mode === 'close') {
      await act(async () => document.querySelector<HTMLButtonElement>('.om-embedded-auth-close')!.click());
      expect(actions).toEqual(['begin', 'cancel']);
      return;
    }
    await submit('email', 'fixture@example.test');
    await submit('current-password', crypto.randomUUID());
    expect(actions).toEqual(['begin', 'start', 'password', 'finish']);
    expect(signedIn).toBe(true);
    expect(getPrivateSwrIdentity()).toBe('first:workspace');
    expect(document.querySelector('.om-embedded-auth[open]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    dispose();
    clearPrivateSwrCache();
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    document.head.innerHTML = head;
    history.replaceState(null, '', url);
    resetPublicBaseCache();
    vi.unstubAllGlobals();
  }
});
