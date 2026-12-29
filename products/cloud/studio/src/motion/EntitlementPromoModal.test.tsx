// @vitest-environment happy-dom
import { act, StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAuthPendingDraft, readAuthPendingDraft, saveAuthPendingDraft } from './authRecoveryStore';
import { setPrivateSwrIdentity } from './swrCache';
import { EntitlementPromoModal } from './EntitlementPromoModal';
import { subscribeEntitlementModal, type EntitlementModalRequest } from './entitlementModalBus';
import { closeMonetizationGate, getMonetizationGateSnapshot } from './monetization/monetizationGateBus';
import type { AuthPopupOutcome, OpenAuthPopupOptions } from './popupAuth';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';
import { ScenarioHub, type AdsStudioDraft } from '../scenario/ScenarioHub';
import { setCachedCloudDisklessMode, setCloudAuthHint, usePrivateCacheEpoch } from '../utils/cloudRuntime';

const mocks = vi.hoisted(() => ({
  openAuthPopup: vi.fn(),
  probeHostedAccountAfterSignIn: vi.fn(),
  syncHostedAccountAfterSignIn: vi.fn(),
  dispatchPrivateAccountChanged: vi.fn(),
  realDispatchPrivateAccountChanged: null as ((signedOut?: boolean, lane?: boolean) => void) | null,
  trackMotion: vi.fn(),
  trackV2ElementClicked: vi.fn(),
}));

vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string) => text, locale: 'en' }), ensureActiveLocaleNamespaces: async () => {} }));
vi.mock('./AccountSettings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./AccountSettings')>();
  return {
    ...actual,
    buildLoginUrl: (returnTo?: string, opts?: { hookId?: string; entryId?: string; popup?: boolean; popupAttemptId?: string }) =>
      `/auth/login?returnTo=${encodeURIComponent(returnTo ?? '/')}${opts?.popup ? '&popup=1' : ''}${opts?.popupAttemptId ? `&popup_id=${opts.popupAttemptId}` : ''}`,
    probeHostedAccountAfterSignIn: mocks.probeHostedAccountAfterSignIn,
    syncHostedAccountAfterSignIn: mocks.syncHostedAccountAfterSignIn,
  };
});
vi.mock('./popupAuth', () => ({
  createAuthPopupAttemptId: () => 'attempt-1',
  openAuthPopup: mocks.openAuthPopup,
}));
vi.mock('./swrCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./swrCache')>();
  mocks.realDispatchPrivateAccountChanged = actual.dispatchPrivateAccountChanged;
  return {
    ...actual,
    dispatchPrivateAccountChanged: mocks.dispatchPrivateAccountChanged,
  };
});
vi.mock('./tracking', () => ({
  trackMotion: mocks.trackMotion,
  isBrowserTrackingSuppressed: () => true,
}));
vi.mock('./trackingV2', () => ({
  hasV2LoginInvitation: () => false,
  trackV2ElementClicked: mocks.trackV2ElementClicked,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  clearAuthPendingDraft();
  closeMonetizationGate();
  setCachedCloudDisklessMode(true);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  clearAuthPendingDraft();
  closeMonetizationGate();
  setCachedCloudDisklessMode(null);
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('EntitlementPromoModal (retired marketing modal -> direct handoff)', () => {
  it('keeps manual guest 401 recovery after a local popup confirms the first account', async () => {
    setPrivateSwrIdentity(null);
    const draft = { action: 'start_session', instruction: 'unsent', idempotencyKey: 'first-request' } as const;
    saveAuthPendingDraft(draft, null);
    mocks.openAuthPopup.mockResolvedValueOnce({ kind: 'success' });
    mocks.syncHostedAccountAfterSignIn.mockImplementationOnce(async () => {
      setPrivateSwrIdentity({ userId: 'first', workspaceId: 'w' });
      return { state: 'signed-in' };
    });
    try {
      await act(async () => root.render(
        <EntitlementPromoModal open mode="guest" hookId="header_signin" preferPopup onClose={() => {}} />,
      ));
      expect(readAuthPendingDraft()).toMatchObject(draft);
      expect(readAuthPendingDraft()?.autoResume).not.toBe(true);
    } finally {
      setPrivateSwrIdentity(null);
    }
  });

  it('mounts .motion-loading with OpenDesignLoadingMark and localized label before calling window.location.assign', () => {
    let overlayPresentDuringAssign = false;
    let loadingMarkPresentDuringAssign = false;
    let labelDuringAssign = '';
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const assign = vi.fn(() => {
      const overlay = document.querySelector('.motion-loading[data-full-page]');
      overlayPresentDuringAssign = overlay !== null;
      loadingMarkPresentDuringAssign = overlay?.querySelector('.motion-loading-mark[data-opendesign-loading] img') !== null;
      labelDuringAssign = overlay?.querySelector('.motion-loading-label')?.textContent ?? '';
    });
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign } as Location);
    const onBeforeAuthRedirect = vi.fn();

    act(() => {
      root.render(
        <EntitlementPromoModal
          open
          mode="guest"
          hookId="studio_generate"
          returnTo="/agent"
          pendingRedirectDraft={{ action: 'create_game', instruction: 'neon racer' }}
          onBeforeAuthRedirect={onBeforeAuthRedirect}
          onClose={() => {}}
        />,
      );
    });

    expect(document.querySelector('.om-epm-modal')).toBeNull();
    expect(onBeforeAuthRedirect).toHaveBeenCalledTimes(1);
    expect(readAuthPendingDraft()).toMatchObject({ action: 'create_game', instruction: 'neon racer', returnTo: '/agent' });
    expect(assign).toHaveBeenCalledWith(expect.stringContaining('/auth/login?returnTo=%2Fagent'));
    expect(overlayPresentDuringAssign).toBe(true);
    expect(loadingMarkPresentDuringAssign).toBe(true);
    expect(labelDuringAssign).toBe('Connecting…');
    expect(consoleError.mock.calls.some(call => String(call[0]).includes('flushSync'))).toBe(false);
  });

  it('persists caller state and flushes .motion-loading synchronously only when a blocked popup falls back to full-page sign-in', async () => {
    let overlayPresentDuringAssign = false;
    const assign = vi.fn(() => {
      overlayPresentDuringAssign = document.querySelector('.motion-loading[data-full-page] .motion-loading-mark[data-opendesign-loading] img') !== null;
    });
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign } as Location);
    mocks.openAuthPopup.mockResolvedValue({ kind: 'blocked' });
    const onBeforeAuthRedirect = vi.fn();

    act(() => {
      root.render(
        <EntitlementPromoModal
          open
          mode="guest"
          hookId="studio_generate"
          returnTo="/agent"
          preferPopup
          pendingRedirectDraft={{ action: 'create_game', instruction: 'arcade' }}
          onBeforeAuthRedirect={onBeforeAuthRedirect}
          onClose={() => {}}
        />,
      );
    });

    expect(mocks.openAuthPopup).toHaveBeenCalledTimes(1);
    await act(async () => { await Promise.resolve(); });

    expect(onBeforeAuthRedirect).toHaveBeenCalledTimes(1);
    expect(readAuthPendingDraft()).toMatchObject({ action: 'create_game', instruction: 'arcade' });
    expect(assign).toHaveBeenCalledWith(expect.stringContaining('/auth/login?'));
    expect(overlayPresentDuringAssign).toBe(true);
  });

  it('recovers cleanly under React <StrictMode> double-mount without deadlocking direct popup sign-in', async () => {
    const attempts: Array<{ signal?: AbortSignal; resolve: (outcome: AuthPopupOutcome) => void }> = [];
    mocks.openAuthPopup.mockImplementation((_url: string, opts?: OpenAuthPopupOptions) =>
      new Promise<AuthPopupOutcome>(resolve => {
        attempts.push({ signal: opts?.signal, resolve });
      }),
    );
    const onAuthSuccess = vi.fn();
    const onClose = vi.fn();

    act(() => {
      root.render(
        <StrictMode>
          <EntitlementPromoModal
            open
            mode="guest"
            hookId="community_signin"
            preferPopup
            onAuthSuccess={onAuthSuccess}
            onClose={onClose}
          />
        </StrictMode>,
      );
    });

    // StrictMode aborts the first simulated mount and re-initiates a live second attempt.
    expect(attempts.length).toBe(2);
    expect(attempts[0]!.signal?.aborted).toBe(true);
    expect(attempts[1]!.signal?.aborted).toBe(false);

    await act(async () => {
      attempts[1]!.resolve({ kind: 'success', verifiedViaSession: true });
      await Promise.resolve();
    });

    expect(onAuthSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('preserves popup sign-in across COOP disconnects so a subsequent completion still replays onAuthSuccess', async () => {
    let resolvePopup!: (outcome: AuthPopupOutcome) => void;
    let capturedOpts: OpenAuthPopupOptions | undefined;
    mocks.openAuthPopup.mockImplementation((_url: string, opts?: OpenAuthPopupOptions) => {
      capturedOpts = opts;
      return new Promise<AuthPopupOutcome>(resolve => { resolvePopup = resolve; });
    });
    const onAuthSuccess = vi.fn();
    const onClose = vi.fn();

    act(() => {
      root.render(
        <EntitlementPromoModal
          open
          mode="guest"
          hookId="community_signin"
          preferPopup
          onAuthSuccess={onAuthSuccess}
          onClose={onClose}
        />,
      );
    });

    // Simulate COOP browsing-context-group disconnect while popup is still open.
    act(() => {
      capturedOpts?.onPopupDisconnected?.();
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(capturedOpts?.signal?.aborted).toBe(false);

    // Eventual completion via BroadcastChannel / storage / focus probe still succeeds.
    await act(async () => {
      resolvePopup({ kind: 'success', verifiedViaSession: true });
      await Promise.resolve();
    });

    expect(onAuthSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes cleanly without an error toast when a COOP-disconnected popup later times out', async () => {
    let resolvePopup!: (outcome: AuthPopupOutcome) => void;
    let capturedOpts: OpenAuthPopupOptions | undefined;
    mocks.openAuthPopup.mockImplementation((_url: string, opts?: OpenAuthPopupOptions) => {
      capturedOpts = opts;
      return new Promise<AuthPopupOutcome>(resolve => { resolvePopup = resolve; });
    });
    const onClose = vi.fn();

    act(() => {
      root.render(
        <EntitlementPromoModal
          open
          mode="guest"
          hookId="community_signin"
          preferPopup
          onClose={onClose}
        />,
      );
    });

    act(() => {
      capturedOpts?.onPopupDisconnected?.();
    });
    await act(async () => {
      resolvePopup({ kind: 'timeout' });
      await Promise.resolve();
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it.each([
    ['error', { kind: 'error' as const }, 'Sign-in failed. Please try again or choose another sign-in method.'],
    ['timeout', { kind: 'timeout' as const }, 'Sign-in timed out.'],
  ])('keeps failure feedback visible and retryable on popup %s instead of unmounting immediately', async (_label, outcome, expectedMessage) => {
    mocks.openAuthPopup
      .mockResolvedValueOnce(outcome)
      .mockResolvedValueOnce({ kind: 'success', verifiedViaSession: true });
    const onAuthSuccess = vi.fn();
    const onClose = vi.fn();

    act(() => {
      root.render(
        <EntitlementPromoModal
          open
          mode="guest"
          hookId="community_signin"
          preferPopup
          onAuthSuccess={onAuthSuccess}
          onClose={onClose}
        />,
      );
    });
    await act(async () => { await Promise.resolve(); });

    expect(onClose).not.toHaveBeenCalled();
    const alert = document.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain(expectedMessage);
    const retryBtn = [...document.querySelectorAll<HTMLButtonElement>('[role="alert"] button')]
      .find(btn => btn.textContent?.includes('Try again'));
    expect(retryBtn).toBeDefined();

    await act(async () => {
      retryBtn!.click();
      await Promise.resolve();
    });

    expect(mocks.openAuthPopup).toHaveBeenCalledTimes(2);
    expect(onAuthSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes cleanly on bfcache pageshow restore instead of leaving an invisible stuck-open modal', () => {
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign } as Location);
    const onClose = vi.fn();

    act(() => {
      root.render(
        <EntitlementPromoModal
          open
          mode="guest"
          hookId="studio_generate"
          returnTo="/agent"
          onClose={onClose}
        />,
      );
    });
    expect(document.querySelector('.motion-loading[data-full-page]')).not.toBeNull();

    act(() => {
      window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    });

    expect(document.querySelector('.motion-loading[data-full-page]')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes cleanly when Escape cancels a pending full-page redirect and keeps the saved draft', () => {
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign } as Location);
    const onClose = vi.fn();

    act(() => {
      root.render(
        <EntitlementPromoModal
          open
          mode="guest"
          hookId="studio_generate"
          returnTo="/agent"
          pendingRedirectDraft={{ action: 'create_game', instruction: 'keep me' }}
          onClose={onClose}
        />,
      );
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(readAuthPendingDraft()).toMatchObject({ instruction: 'keep me' });
    expect(mocks.trackV2ElementClicked).toHaveBeenCalledWith(
      expect.objectContaining({
        area: 'entitlement_gate',
        element: 'dismiss',
        option_value: 'escape_key',
        hook_id: 'onboarding_signin',
      }),
      expect.any(Object),
    );
  });

  it('emits symmetric dismiss(close_button) on Cancel button click and skips duplicate sign_in click when signInClickTracked=true', () => {
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign } as Location);
    const onClose = vi.fn();

    act(() => {
      root.render(
        <EntitlementPromoModal
          open
          mode="guest"
          hookId="model_picker_upgrade"
          entryId="entry-tracked-1"
          signInClickTracked
          attribution={{ studioId: 'ads' }}
          returnTo="/studios/ads"
          onClose={onClose}
        />,
      );
    });

    expect(mocks.trackV2ElementClicked).not.toHaveBeenCalledWith(
      expect.objectContaining({ element: 'sign_in' }),
      expect.anything(),
    );

    const cancelBtn = document.querySelector<HTMLButtonElement>('.motion-loading button')!;
    expect(cancelBtn).not.toBeNull();
    act(() => cancelBtn.click());

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.trackV2ElementClicked).toHaveBeenCalledWith(
      expect.objectContaining({
        area: 'entitlement_gate',
        element: 'dismiss',
        option_value: 'close_button',
        hook_id: 'model_switcher_gate',
        entry_id: 'entry-tracked-1',
      }),
      { studio: 'ads' },
    );
  });

  it('announces a late verified session after unmount without replaying the cancelled prompt', async () => {
    let resolvePopup!: (value: { kind: 'success'; verifiedViaSession: boolean }) => void;
    mocks.openAuthPopup.mockImplementation(() => new Promise(resolve => { resolvePopup = resolve; }));
    const onAuthSuccess = vi.fn();

    act(() => {
      root.render(
        <EntitlementPromoModal
          open
          mode="guest"
          hookId="assets_empty"
          preferPopup
          onAuthSuccess={onAuthSuccess}
          onClose={() => {}}
        />,
      );
    });

    act(() => root.unmount());
    await act(async () => {
      resolvePopup({ kind: 'success', verifiedViaSession: true });
      await Promise.resolve();
    });

    expect(onAuthSuccess).not.toHaveBeenCalled();
    expect(mocks.dispatchPrivateAccountChanged).toHaveBeenCalledTimes(1);
  });

  it('delegates mode="upgrade" plan requests to openPlanGate with full attribution', () => {
    const onClose = vi.fn();

    act(() => {
      root.render(
        <EntitlementPromoModal
          open
          mode="upgrade"
          hookId="studio_free_gate"
          entryId="entry-upg-1"
          attribution={{ studioId: 'game', modality: 'image', gameId: 'g-1', templateId: 't-1', hubId: 'h-1', skillId: 'sk-1', subGate: 'inline' }}
          onClose={onClose}
        />,
      );
    });

    expect(document.querySelector('.om-epm-modal')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getMonetizationGateSnapshot()).toMatchObject({
      kind: 'plan',
      reason: 'plan_not_included',
      hookId: 'studio_free_gate',
      entryId: 'entry-upg-1',
      studioId: 'game',
      modality: 'image',
      gameId: 'g-1',
      templateId: 't-1',
      hubId: 'h-1',
      skillId: 'sk-1',
      subGate: 'inline',
    });
  });

  it('routes balance and top-up upgrade requests to openBalanceGate and preserves all attribution fields', () => {
    const onClose = vi.fn();

    act(() => {
      root.render(
        <EntitlementPromoModal
          open
          mode="upgrade"
          hookId="failure_card_topup"
          entryId="entry-topup-1"
          attribution={{
            gateReason: 'insufficient_credits',
            studioId: 'design',
            modality: 'image',
            gameId: 'g-topup',
            templateId: 'tpl-topup',
            hubId: 'hub-topup',
            skillId: 'skill-topup',
            subGate: 'failure_topup',
          }}
          onClose={onClose}
        />,
      );
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(getMonetizationGateSnapshot()).toMatchObject({
      kind: 'balance',
      reason: 'insufficient_balance',
      mediaFailure: true,
      hookId: 'failure_card_topup',
      entryId: 'entry-topup-1',
      studioId: 'design',
      modality: 'image',
      gameId: 'g-topup',
      templateId: 'tpl-topup',
      hubId: 'hub-topup',
      skillId: 'skill-topup',
      subGate: 'failure_topup',
    });
  });
});

it('preserves ScenarioHub create_brief draft across popup sign-in and accountEpoch remount while still clearing non-brief autoResume intents', async () => {
  const originalUrl = window.location.pathname + window.location.search + window.location.hash;
  window.history.replaceState(null, '', '/studios/ads');
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  clearAuthPendingDraft();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ runs: [], nextOffset: null }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })));
  let resolvePopup!: (outcome: AuthPopupOutcome) => void;
  mocks.openAuthPopup.mockImplementationOnce(() => new Promise<AuthPopupOutcome>(resolve => { resolvePopup = resolve; }));
  mocks.dispatchPrivateAccountChanged.mockImplementation((...args: Parameters<NonNullable<typeof mocks.realDispatchPrivateAccountChanged>>) => {
    mocks.realDispatchPrivateAccountChanged?.(...args);
  });

  const observedEpochs: number[] = [];
  function AdsPopupHarness() {
    const accountEpoch = usePrivateCacheEpoch();
    const adsDrafts = useRef(new Map<number, AdsStudioDraft>());
    let adsDraft = adsDrafts.current.get(accountEpoch);
    if (!adsDraft) {
      adsDraft = { brief: { current: null }, template: { current: null } };
      adsDrafts.current.set(accountEpoch, adsDraft);
    }
    const [request, setRequest] = useState<EntitlementModalRequest | null>(null);
    useEffect(() => { observedEpochs.push(accountEpoch); }, [accountEpoch]);
    useEffect(() => subscribeEntitlementModal(setRequest), []);
    const chrome = useMemo(() => ({ guestMode: true, openInSuperAgent: vi.fn() }) as unknown as WorkspaceChrome, []);
    return (
      <WorkspaceChromeContext.Provider value={chrome}>
        <ScenarioHub
          key={`ads-${accountEpoch}`}
          draft={adsDraft}
          category={null}
          active
          isMarketingRoute
          onCategory={vi.fn()}
          onOpenScenario={vi.fn()}
        />
        {request && (
          <EntitlementPromoModal
            open
            mode={request.mode}
            hookId={request.hookId}
            returnTo={request.returnTo}
            preferPopup={request.preferPopup}
            attribution={request.attribution}
            onBeforeAuthRedirect={request.onBeforeAuthRedirect}
            onAuthSuccess={request.onAuthSuccess}
            onClose={() => setRequest(null)}
          />
        )}
      </WorkspaceChromeContext.Provider>
    );
  }

  try {
    await act(async () => { root.render(<AdsPopupHarness />); });
    const initialInput = host.querySelector<HTMLTextAreaElement>('textarea.om-sume-composer-input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(initialInput, 'Wireless ANC earbuds launch kit');
      initialInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { host.querySelector<HTMLButtonElement>('button.om-sume-submit-btn')!.click(); });

    expect(mocks.openAuthPopup).toHaveBeenCalledTimes(1);
    expect(readAuthPendingDraft()).toMatchObject({ action: 'create_brief', instruction: 'Wireless ANC earbuds launch kit' });

    await act(async () => {
      resolvePopup({ kind: 'success', verifiedViaSession: true });
      await Promise.resolve();
    });

    expect(observedEpochs.length).toBeGreaterThanOrEqual(2);
    expect(observedEpochs.at(-1)).toBeGreaterThan(observedEpochs[0]!);
    const remountedInput = host.querySelector<HTMLTextAreaElement>('textarea.om-sume-composer-input')!;
    expect(remountedInput).not.toBe(initialInput);
    expect(remountedInput.value).toBe('Wireless ANC earbuds launch kit');
    expect(readAuthPendingDraft()).toMatchObject({ action: 'create_brief', instruction: 'Wireless ANC earbuds launch kit' });
    expect(readAuthPendingDraft()?.autoResume).toBeFalsy();

    // Non-brief autoResume intents are still cleared on popup sign-in so WorkspaceFrame never double-replays them.
    saveAuthPendingDraft({ action: 'use_template', templateId: 'custom-agents', returnTo: '/explore', autoResume: true });
    mocks.openAuthPopup.mockResolvedValueOnce({ kind: 'success', verifiedViaSession: true });
    await act(async () => {
      root.render(
        <EntitlementPromoModal
          open
          mode="guest"
          hookId="template_use"
          preferPopup
          onClose={() => {}}
        />,
      );
      await Promise.resolve();
    });
    expect(readAuthPendingDraft()).toBeNull();
  } finally {
    clearAuthPendingDraft();
    setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
    window.history.replaceState(null, '', originalUrl);
  }
});
