// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { openEntitlementModal, subscribeEntitlementModal } from './entitlementModalBus';
import { EmbeddedLoginModal } from './EmbeddedLoginModal';
import { getPrivateStorageEpoch } from './swrCache';
import { beginGuestAction, guestLoginFragment, revokeGuestAction } from './guestAction';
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
const start = vi.hoisted(() => vi.fn(async () => ({ kind: 'password' })));
const password = vi.hoisted(() => vi.fn(async (): Promise<void> => { throw { code: 'INVALID_EMAIL_OR_PASSWORD' }; }));
vi.mock('../api/directEmail', () => ({
  directEmail: () => ({ finish: vi.fn(), transport: {
    start,
    password,
  } }),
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

it.each([false, true])('reports one gate click per entry unless previously reported (%s)', async signInClickReported => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<EmbeddedLoginModal open mode="guest" hookId="studio_generate" entryId="origin"
      attribution={{ studioId: 'design', signInClickReported }} onClose={() => {}} />));
    expect(trackMotion).not.toHaveBeenCalled();
    for (let index = 0; index < 2; index++) {
      await act(async () => host.querySelector<HTMLButtonElement>('[data-auth-provider=github]')!.click());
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
    await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(host.querySelector('input[type=password]')).toBeTruthy();
    expect(trackMotion).toHaveBeenCalledTimes(signInClickReported ? 0 : 1);
    if (!signInClickReported) {
      expect(trackV2ElementClicked).toHaveBeenCalledWith(expect.objectContaining({
        element: 'sign_in', entry_id: 'origin',
      }), { studio: 'game', workType: 'game' });
    }
    await act(async () => host.querySelector<HTMLButtonElement>('form .om-auth-footer button')!.click());
    await act(async () => host.querySelector<HTMLButtonElement>('[data-auth-provider=github]')!.click());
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
        await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
        expect(host.querySelector('input[type=password]')).toBeTruthy();
      }
      if (method === 'cancel') await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
      if (method === 'provider retry' || method === 'provider') {
        const provider = host.querySelector<HTMLButtonElement>('[data-auth-provider=github]')!;
        await act(async () => provider.click());
        if (method === 'provider retry') await act(async () => provider.click());
      }
      if (method === 'start again') await act(async () => host.querySelector<HTMLButtonElement>('form .om-auth-footer button')!.click());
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

it.each(['email', 'failed email', 'retry email', 'provider', 'retry', 'blocked', 'mismatch', 'missing workspace', 'stale workspace', 'cancel'])(
  'hands generation to the original confirmed login or blocked popup only (%s)', async method => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const resume = vi.fn();
    try {
      await act(async () => root.render(<EmbeddedLoginModal open mode="guest" hookId="studio_generate"
        resumeNotice="generation" onAuthSuccess={resume} onClose={() => {}} />));
      expect(host.textContent).toContain('Draft saved. Generation will start automatically after you sign in.');
      const email = method.includes('email');
      if (email) {
        const submit = () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await act(async () => { submit(); });
        if (method === 'failed email' || method === 'retry email') await act(async () => { submit(); });
        if (method === 'retry email') {
          password.mockResolvedValueOnce(undefined);
          await act(async () => { submit(); });
          expect(password).toHaveBeenCalledTimes(2);
        }
      } else {
        const provider = host.querySelector<HTMLButtonElement>('[data-auth-provider=github]')!;
        await act(async () => provider.click());
        if (method === 'retry') await act(async () => provider.click());
      }
      if (method === 'cancel') await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
      expect(resume).not.toHaveBeenCalled();
      if (method === 'blocked' || method === 'mismatch') {
        beginGuestAction('image', 'entry');
        try {
          await act(async () => exchange.beforeRedirect(method === 'blocked'));
          expect(Boolean(guestLoginFragment('entry'))).toBe(method === 'blocked');
        } finally {
          revokeGuestAction();
        }
      } else {
        const result = email ? { method: 'email' as const, ownerEpoch: getPrivateStorageEpoch() } : { method: 'provider' as const, ownerEpoch: method === 'missing workspace' ? undefined : getPrivateStorageEpoch() + Number(method === 'stale workspace') };
        await act(async () => { await exchange.complete(result); await exchange.complete(result); });
      }
      expect(resume).toHaveBeenCalledTimes(['email', 'retry email', 'provider'].includes(method) ? 1 : 0);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  },
);

for (const action of ['image', 'audio', 'message'] as const) {
  it.each(['CHALLENGE_UNAVAILABLE', 'TURNSTILE_FAILED', 'changed email', 'other account'])(
    `resumes the original ${action} once only for the same verified email after %s`, async outcome => {
      const host = document.body.appendChild(document.createElement('div'));
      const root = createRoot(host);
      const resume = vi.fn();
      const submit = () => act(async () => {
        host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      const address = (email: string) => act(() => {
        const input = host.querySelector('input[type=email]')!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, email);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      try {
        await act(async () => root.render(<EmbeddedLoginModal open mode="guest" hookId="studio_generate"
          attribution={action === 'message' ? undefined : { modality: action }}
          resumeNotice={action === 'message' ? 'message' : 'generation'} onAuthSuccess={resume} onClose={() => {}} />));
        address('guest@example.test');
        const unavailable = outcome === 'CHALLENGE_UNAVAILABLE';
        start.mockRejectedValueOnce(unavailable ? { code: outcome, status: 503 } : { code: 'TURNSTILE_FAILED', status: 400 });
        await submit();
        if (unavailable) await submit(); // Retry reloads the challenge.
        if (outcome === 'changed email') address('another@example.test');
        await submit();
        expect(start).toHaveBeenCalledTimes(2);
        expect(host.textContent?.includes('automatically')).toBe(outcome !== 'changed email');
        password.mockResolvedValueOnce(undefined);
        await submit();
        expect(resume).not.toHaveBeenCalled();
        const result = { method: 'email' as const, ownerEpoch: outcome === 'other account' ? undefined : getPrivateStorageEpoch() };
        await act(async () => { await exchange.complete(result); await exchange.complete(result); });
        expect(resume).toHaveBeenCalledTimes(outcome === 'changed email' || outcome === 'other account' ? 0 : 1);
      } finally {
        act(() => root.unmount());
        host.remove();
      }
    },
  );
}

it.each([['generation', true], ['message', true], ['generation', false]] as const)(
  'asks for manual submission after an unsuccessful provider login (%s, failure: %s)', async (resumeNotice, failed) => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const resume = vi.fn();
    try {
      await act(async () => root.render(<EmbeddedLoginModal open mode="guest" hookId="studio_generate"
        resumeNotice={resumeNotice} onAuthSuccess={resume} onClose={() => {}} />));
      const provider = () => host.querySelector<HTMLButtonElement>('[data-auth-provider=github]')!.click();
      await act(async () => { provider(); exchange.disconnect(failed); });
      expect(host.textContent).not.toContain('automatically');
      expect(host.textContent).toContain('Submit manually after you sign in.');
      await act(async () => provider());
      await act(async () => exchange.complete({ method: 'provider', ownerEpoch: getPrivateStorageEpoch() }));
      expect(resume).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  },
);

it('dismisses only a primary click that starts and ends outside the dialog', async () => {
  const onClose = vi.fn();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => root.render(<EmbeddedLoginModal open mode="guest" hookId="studio_generate" onClose={onClose} />));
  const dialog = host.querySelector('dialog')!;
  vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(new DOMRect(50, 50, 400, 400));
  const point = (target: Element, type: string, x: number) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: 80, pointerId: 1, button: 0 }));
  await act(async () => {
    point(dialog.querySelector('input')!, 'pointerdown', 120);
    point(dialog, 'click', 5);
    point(dialog, 'pointerdown', 55);
    point(dialog, 'click', 55);
    point(dialog, 'pointerdown', 5);
    point(dialog, 'click', 100);
  });
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => {
    point(dialog, 'pointerdown', 5);
    point(dialog, 'click', 5);
  });
  expect(onClose).toHaveBeenCalledOnce();
  act(() => root.unmount());
  host.remove();
});

it('displays the GitHub verification instructions and clears them on a new attempt', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<EmbeddedLoginModal open mode="guest" hookId="studio_generate" onClose={() => {}} />));
    act(() => exchange.disconnect('github_email_unverified'));
    expect(host.textContent).toContain("Your GitHub email isn't verified yet. Verify it on GitHub and sign in again, or sign in with a code sent to that email.");
    act(() => exchange.disconnect(false));
    expect(host.textContent).not.toContain('Your GitHub email');
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
