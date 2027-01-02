// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { openEntitlementModal, subscribeEntitlementModal } from './entitlementModalBus';
import { EmbeddedLoginModal } from './EmbeddedLoginModal';
import { getPrivateStorageEpoch } from './swrCache';
import { readAuthPendingDraft } from './authRecoveryStore';
import { trackMotion } from './tracking';
import { trackV2ElementClicked } from './trackingV2';

vi.mock('../utils/hostedPopup', async original => ({
  ...await original<typeof import('../utils/hostedPopup')>(), hostedPopupApi: 'https://accounts.example.test',
}));
vi.mock('./tracking', async original => ({ ...await original<typeof import('./tracking')>(), trackMotion: vi.fn() }));
vi.mock('./trackingV2', async original => ({ ...await original<typeof import('./trackingV2')>(), trackV2ElementClicked: vi.fn() }));
let exchange: Parameters<typeof import('./hostedPopupLogin').beginStudioLogin>[0];
vi.mock('./hostedPopupLogin', () => ({
  beginStudioLogin: (options: typeof exchange) => {
    exchange = options;
    return {
      providers: async () => ({ providers: ['github', 'email'], turnstile: { enabled: false } }),
      signal: new AbortController().signal, abort: vi.fn(), current: () => true, popup: options.disconnect,
    };
  },
}));
vi.mock('../api/directEmail', () => ({
  directEmail: () => ({ transport: { start: async () => ({ kind: 'password' }) } }),
}));
vi.mock('./AccountSettings', () => ({ useAccountSummary: () => ({ account: null }) }));

afterEach(() => vi.clearAllMocks());

it('keeps the original guest attribution when an entry already reported its own click', () => {
  const listener = vi.fn();
  const unsubscribe = subscribeEntitlementModal(listener);
  try {
    const request = { mode: 'guest', hookId: 'studio_generate', entryId: 'origin', attribution: { studioId: 'design' } } as const;
    openEntitlementModal(request, { signInClickReported: true });
    expect(listener).toHaveBeenCalledExactlyOnceWith({
      ...request, attribution: { studioId: 'design', signInClickReported: true },
    });
  } finally {
    unsubscribe();
  }
});

const dialogScope = () => document.querySelector<HTMLElement>('[role="dialog"]')!;

it.each([false, true])('reports one gate click per entry unless previously reported (%s)', async signInClickReported => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<EmbeddedLoginModal open mode="guest" hookId="studio_generate" entryId="origin"
      attribution={{ studioId: 'design', signInClickReported }} onClose={() => {}} />));
    expect(trackMotion).not.toHaveBeenCalled();
    for (let index = 0; index < 2; index++) {
      await act(async () => dialogScope().querySelector<HTMLButtonElement>('[data-auth-provider=github]')!.click());
    }
    expect(trackMotion).toHaveBeenCalledTimes(signInClickReported ? 0 : 1);
    expect(trackV2ElementClicked).toHaveBeenCalledTimes(signInClickReported ? 0 : 1);
    if (!signInClickReported) {
      expect(trackMotion).toHaveBeenCalledWith('ui_click', expect.objectContaining({
        area: 'entitlement_modal', element: 'sign_in', hook_id: 'studio_generate', entry_id: 'origin', studio_id: 'design',
      }));
      expect(trackV2ElementClicked).toHaveBeenCalledWith(expect.objectContaining({
        area: 'entitlement_gate', element: 'sign_in', hook_id: 'onboarding_signin', entry_id: 'origin',
      }), { studio: 'design' });
    }
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it.each([false, true])('shares a single primary click across email, restart and provider selection (%s)', async signInClickReported => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<EmbeddedLoginModal open mode="guest" hookId="studio_generate" entryId="origin"
      attribution={{ studioId: 'game', workType: 'game', signInClickReported }} onClose={() => {}} />));
    await act(async () => dialogScope().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(dialogScope().querySelector('input[type=password]')).toBeTruthy();
    expect(trackMotion).toHaveBeenCalledTimes(signInClickReported ? 0 : 1);
    if (!signInClickReported) {
      expect(trackV2ElementClicked).toHaveBeenCalledWith(expect.objectContaining({
        element: 'sign_in', entry_id: 'origin',
      }), { studio: 'game', workType: 'game' });
    }
    await act(async () => dialogScope().querySelector<HTMLButtonElement>('form .om-auth-footer button')!.click());
    await act(async () => dialogScope().querySelector<HTMLButtonElement>('[data-auth-provider=github]')!.click());
    expect(trackMotion).toHaveBeenCalledTimes(signInClickReported ? 0 : 1);
    expect(trackV2ElementClicked).toHaveBeenCalledTimes(signInClickReported ? 0 : 1);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

it.each(['email', 'provider', 'cancel', 'start again', 'provider retry', 'stale account'])(
  'offers a manual workspace action only for the original completed login (%s)', async method => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const offer = vi.fn();
    try {
      await act(async () => root.render(<EmbeddedLoginModal open mode="guest" hookId="template_use"
        onOfferContinue={offer} onClose={() => {}} />));
      const email = method === 'email' || method === 'start again' || method === 'stale account';
      if (email) {
        await act(async () => dialogScope().querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
        expect(dialogScope().querySelector('input[type=password]')).toBeTruthy();
      }
      if (method === 'cancel') await act(async () => dialogScope().querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
      if (method === 'provider retry' || method === 'provider') {
        const provider = dialogScope().querySelector<HTMLButtonElement>('[data-auth-provider=github]')!;
        await act(async () => provider.click());
        if (method === 'provider retry') await act(async () => provider.click());
      }
      if (method === 'start again') await act(async () => dialogScope().querySelector<HTMLButtonElement>('form .om-auth-footer button')!.click());
      expect(offer).not.toHaveBeenCalled();
      const result = email && method !== 'start again'
        ? { method: 'email' as const, ownerEpoch: getPrivateStorageEpoch() + Number(method === 'stale account') }
        : { method: 'provider' as const };
      await act(async () => { await exchange.complete(result); await exchange.complete(result); });
      expect(offer).toHaveBeenCalledTimes(method === 'email' || method === 'provider' ? 1 : 0);
      expect(readAuthPendingDraft()).toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  },
);

it('displays the GitHub verification instructions and clears them on a new attempt', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<EmbeddedLoginModal open mode="guest" hookId="studio_generate" onClose={() => {}} />));
    act(() => exchange.disconnect('github_email_unverified'));
    expect(dialogScope().textContent).toContain("Your GitHub email isn't verified yet. Verify it on GitHub and sign in again, or sign in with a code sent to that email.");
    act(() => exchange.disconnect(false));
    expect(dialogScope().textContent).not.toContain('Your GitHub email');
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
