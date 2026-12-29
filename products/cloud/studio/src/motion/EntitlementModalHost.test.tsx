// @vitest-environment happy-dom
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPublicBase, renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { validProperties } from '../../../tracking/core';
import { refreshEntitlementAfterCheckout } from './entitlementAttribution';
import { omEvents, studioEvents } from '../../../tracking/events';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config';
import { V2RouteContext } from '../router/V2RouteContext';
import { EntitlementModalHost, preloadEntitlementPromoModal } from './EntitlementModalHost';
import { closeMonetizationGate, getMonetizationGateSnapshot } from './monetization/monetizationGateBus';
import { AUTH_POPUP_MESSAGE_TYPE } from '../../../shared/auth-popup';
import { cancelActiveAuthPopup } from './popupAuth';
import * as hosted from '../utils/hostedPopup';
import { safeSessionStorage } from '../utils/safeStorage';
import { claimAutoResumePendingDraft, clearAuthPendingDraft, currentReturnToPath, saveAuthPendingDraft } from './authRecoveryStore';
import { setPrivateSwrIdentity } from './swrCache';
import {
  configureTrackingV2,
  flushTrackingV2,
  resetTrackingV2ForTests,
  syncV2ActivePageContext,
} from './trackingV2';
import {
  isEntitlementModalOpen,
  markExternalCheckoutPending,
  openEntitlementModal,
} from './entitlementModalBus';

const mocks = vi.hoisted(() => ({
  gatewayRequest: vi.fn(),
  trackMotion: vi.fn(),
}));

vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string) => text, locale: 'en' }) }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: mocks.gatewayRequest }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
vi.mock('./tracking', () => ({ trackMotion: mocks.trackMotion, isBrowserTrackingSuppressed: () => false }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;

afterEach(() => {
  cancelActiveAuthPopup();
  closeMonetizationGate();
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe.each(['', '/studio'])('guest sign-in under "%s"', prefix => {
  it.each(['/agent?mode=motion', '/studios/game', '/agent?mode=design&scene=prototype'])(
    'keeps the studio that opened the prompt at %s even if navigation finishes before confirmation',
    async path => {
      await preloadEntitlementPromoModal();
      const original = location.href;
      const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
      try {
        if (prefix) {
          const base = createPublicBase({
            origin: location.origin, pagePrefix: prefix, apiPrefix: prefix, authPrefix: prefix, assetPrefix: prefix,
          })!;
          document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta(base));
          resetPublicBaseCache();
        }
        history.replaceState(null, '', prefix + path);
        root = createRoot(document.body.appendChild(document.createElement('div')));
        act(() => root!.render(<EntitlementModalHost />));
        act(() => openEntitlementModal({ mode: 'guest', hookId: 'studio_generate' }));
        history.replaceState(null, '', prefix + '/agent');
        expect(assign).toHaveBeenCalledOnce();
        const login = new URL(String(assign.mock.calls[0]![0]), location.origin);
        expect(login.pathname).toBe(prefix + '/auth/login');
        expect(login.searchParams.get('returnTo')).toBe(path);
      } finally {
        assign.mockRestore();
        history.replaceState(null, '', original);
        document.head.querySelector('meta[name="od-public-base"]')?.remove();
        resetPublicBaseCache();
      }
    },
  );
});

function fireWindowEvent(event: Event) {
  window.dispatchEvent(event);
}

async function triggerWindowReturn() {
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  await act(async () => {
    fireWindowEvent(new Event('focus'));
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

describe('EntitlementModalHost checkout-return telemetry', () => {
  it('accepts Super Agent attribution after local checkout', async () => {
    const entryId = '11111111-1111-4111-8111-111111111111';
    mocks.gatewayRequest.mockResolvedValueOnce({ state: 'signed-in', plan: 'plus', billingUnavailable: false });
    await refreshEntitlementAfterCheckout('creative_studio', 'header_pricing', entryId, undefined, undefined,
      { studioId: 'super_agent', modality: 'all' });
    await vi.waitFor(() => expect(mocks.trackMotion).toHaveBeenCalledWith('entitlement_refresh_result', expect.any(Object)));
    const payload = mocks.trackMotion.mock.calls.find(([event]) => event === 'entitlement_refresh_result')?.[1];
    expect(payload).toMatchObject({ studio_id: 'super_agent', entry_id: entryId, outcome: 'success' });
    expect(validProperties(studioEvents, 'entitlement_refresh_result', payload)).toBe(true);
    expect(validProperties(omEvents, 'entitlement_refresh_result', payload)).toBe(true);
  });

  it.each([undefined, 'super_agent'] as const)('validates cloud checkout return for studio %s and rejects private fields', async studioId => {
    const entryId = '11111111-1111-4111-8111-111111111111';
    mocks.gatewayRequest.mockResolvedValueOnce({ billing: { plan: 'Go Plus', unavailable: false } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<EntitlementModalHost />));

    markExternalCheckoutPending('header_pricing', entryId, studioId ? { studioId } : undefined);
    await triggerWindowReturn();

    expect(mocks.trackMotion).toHaveBeenCalledWith('entitlement_refresh_result', {
      page_name: expect.any(String),
      plan_changed: false,
      outcome: 'success',
      hook_id: 'header_pricing',
      entry_id: entryId,
      ...(studioId ? { studio_id: studioId } : {}),
    });
    const payload = mocks.trackMotion.mock.calls[0][1];
    expect(validProperties(omEvents, 'entitlement_refresh_result', payload)).toBe(true);
    expect(validProperties(omEvents, 'entitlement_refresh_result', { ...payload, prompt: 'secret' })).toBe(false);
  });

  it('reports failure without placeholder plan_after when billing is unavailable', async () => {
    const entryId = '22222222-2222-4222-8222-222222222222';
    mocks.gatewayRequest.mockResolvedValueOnce({ billing: { plan: 'unknown', unavailable: true } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<EntitlementModalHost />));

    markExternalCheckoutPending('studio_free_gate', entryId);
    await triggerWindowReturn();

    expect(mocks.trackMotion).toHaveBeenCalledWith('entitlement_refresh_result', {
      page_name: expect.any(String),
      plan_changed: false,
      outcome: 'failure',
      hook_id: 'studio_free_gate',
      entry_id: entryId,
    });
    const payload = mocks.trackMotion.mock.calls[0][1];
    expect(validProperties(omEvents, 'entitlement_refresh_result', payload)).toBe(true);
  });

  it.each(['bf_hero', 'bf_hub', 'model_hub_bf_pill'] as const)('emits valid entitlement_refresh_result for %s checkout returns', async hookId => {
    const entryId = '33333333-3333-4333-8333-333333333333';
    mocks.gatewayRequest.mockResolvedValueOnce({ billing: { plan: 'Pro', unavailable: false } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<EntitlementModalHost />));

    markExternalCheckoutPending(hookId, entryId);
    await triggerWindowReturn();

    expect(mocks.trackMotion).toHaveBeenCalledWith('entitlement_refresh_result', {
      page_name: expect.any(String),
      plan_changed: false,
      outcome: 'success',
      hook_id: hookId,
      entry_id: entryId,
    });
    const payload = mocks.trackMotion.mock.calls[0][1];
    expect(validProperties(omEvents, 'entitlement_refresh_result', payload)).toBe(true);
  });

  it('starts guest sign-in directly without rendering the retired .om-epm-modal marketing wall', async () => {
    await preloadEntitlementPromoModal();
    const assign = vi.fn();
    const locationSpy = vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign } as Location);

    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    try {
      act(() => root!.render(<EntitlementModalHost />));

      expect(isEntitlementModalOpen()).toBe(false);
      expect(document.querySelector('.om-epm-modal')).toBeNull();

      // Synchronous handoff in a single act() commit without rendering the retired promo wall.
      act(() => {
        openEntitlementModal({ mode: 'guest', hookId: 'assets_empty' });
      });

      expect(document.querySelector('.om-epm-modal')).toBeNull();
      expect(assign).toHaveBeenCalledWith(expect.stringContaining('/auth/login?'));
      expect(isEntitlementModalOpen()).toBe(true);

      act(() => {
        document.querySelector<HTMLButtonElement>('.motion-loading button')?.click();
      });

      expect(isEntitlementModalOpen()).toBe(false);
    } finally {
      locationSpy.mockRestore();
    }
  });

  it('deduplicates guest v2 exposures and delegates mode="upgrade" without duplicate host element_viewed', async () => {
    await preloadEntitlementPromoModal();
    const assign = vi.fn();
    const locationSpy = vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign } as Location);
    const sent: Array<{ event_name: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          events?: Array<{ event_name: string; properties: Record<string, unknown> }>;
        };
        if (Array.isArray(body.events)) sent.push(...body.events);
        return Response.json({ ok: true });
      }),
    );
    configureTrackingV2(
      buildBrowserTrackingRuntimeConfig({
        protocol: 'v2',
        env: 'test',
        surface: 'cloud_web',
        posthogEnabled: true,
        allowlistEnabled: true,
        appVersion: '2.0.0',
        appCommit: '1234567',
        testRunId: '55555555-5555-4555-8555-555555555555',
      }),
    );
    const routeArrival = {
      arrivalKey: 'home:my_works',
      page: 'home' as const,
      scene: 'my_works' as const,
      studio: 'none' as const,
      workType: 'none' as const,
    };
    syncV2ActivePageContext(routeArrival);

    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    try {
      act(() => {
        root!.render(
          <V2RouteContext.Provider value={{ arrival: routeArrival, suppressed: false }}>
            <EntitlementModalHost />
          </V2RouteContext.Provider>,
        );
      });

      // 0. mode="upgrade" delegates cleanly to MonetizationGateModal without emitting host element_viewed.
      act(() => {
        openEntitlementModal({ mode: 'upgrade', hookId: 'studio_free_gate' });
      });
      await flushTrackingV2();
      expect(document.querySelector('.om-epm-modal')).toBeNull();
      expect(sent.filter(e => e.event_name === 'element_viewed')).toHaveLength(0);

      // 1. First self-initiated guest open emits 1 element_viewed with canonical page/scene and no retired modal.
      act(() => {
        openEntitlementModal({ mode: 'guest', hookId: 'studio_free_gate' });
      });
      await flushTrackingV2();
      expect(document.querySelector('.om-epm-modal')).toBeNull();
      const firstViews = sent.filter(e => e.event_name === 'element_viewed');
      expect(firstViews).toHaveLength(1);
      expect(firstViews[0]!.properties).toMatchObject({
        page: 'home',
        scene: 'my_works',
        area: 'entitlement_gate',
        element: 'gate',
        hook_id: 'free_limit_gate',
      });

      // Reopening self-initiated guest modal in same visit emits 0 duplicate views.
      act(() => {
        openEntitlementModal({ mode: 'guest', hookId: 'studio_free_gate' });
      });
      await flushTrackingV2();
      expect(sent.filter(e => e.event_name === 'element_viewed')).toHaveLength(1);

      // 2. Caller-seeded entryId gets its own namespaced viewKey and preserves callerEntryId.
      const callerEntryId = '77777777-8888-4999-8aaa-bbbbbbbbbbbb';
      act(() => {
        openEntitlementModal({ mode: 'guest', hookId: 'studio_free_gate', entryId: callerEntryId, signInClickTracked: true });
      });
      await flushTrackingV2();
      const allViews = sent.filter(e => e.event_name === 'element_viewed');
      expect(allViews).toHaveLength(2);
      expect(allViews[1]!.properties.entry_id).toBe(callerEntryId);
      // signInClickTracked=true prevents duplicate element_clicked(sign_in) for callerEntryId.
      expect(
        sent.filter(e => e.event_name === 'element_clicked' && e.properties.element === 'sign_in' && e.properties.entry_id === callerEntryId),
      ).toHaveLength(0);
    } finally {
      locationSpy.mockRestore();
      resetTrackingV2ForTests();
      vi.unstubAllGlobals();
    }
  });

  it.each([true, false])('does not contact an existing AMR session when an invited guest cancels the redirect (hosted=%s)', enabled => {
    const original = location.href;
    history.replaceState(null, '', '/agent?ref=invite_1&shareId=post&channel=copy');
    const api = vi.spyOn(hosted, 'hostedPopupApi', 'get').mockReturnValue(enabled ? 'https://accounts.example.test' : null);
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({ current: { appUserId: 'existing', sessionId: 'active' } }));
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
    const cancel = vi.fn();
    const save = vi.fn();
    try {
      root = createRoot(document.body.appendChild(document.createElement('div')));
      act(() => root!.render(<EntitlementModalHost />));
      act(() => openEntitlementModal({
        mode: 'guest', hookId: 'community_signin', preferPopup: true,
        onBeforeAuthRedirect: save, onAuthCancel: cancel, attribution: { studioId: 'game', workType: 'game' },
      }, { signInClickReported: true }));
      expect(save).toHaveBeenCalledOnce();
      expect(assign).toHaveBeenCalledOnce();
      const login = new URL(String(assign.mock.calls[0][0]), location.origin);
      expect(login.pathname).toBe('/auth/login');
      expect(login.searchParams.has('popup')).toBe(false);
      expect(login.searchParams.get('ref')).toBe('invite_1');
      expect(login.searchParams.get('studio')).toBe('game');
      expect(login.searchParams.get('work_type')).toBe('game');
      expect(open).not.toHaveBeenCalled();
      expect(mocks.trackMotion).not.toHaveBeenCalled();
      act(() => document.querySelector<HTMLButtonElement>('.motion-loading button')!.click());
      expect(cancel).toHaveBeenCalledOnce();
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      history.replaceState(null, '', original);
      safeSessionStorage()?.clear();
      resetTrackingV2ForTests();
      api.mockRestore();
      fetcher.mockRestore();
      open.mockRestore();
      assign.mockRestore();
    }
  });

  it('starts popup sign-in synchronously inside the click gesture on a cold host without waiting for a dynamic chunk', () => {
    const mockPopup = { closed: false, close: vi.fn(), focus: vi.fn() };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(mockPopup as unknown as Window);
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    try {
      act(() => root!.render(<StrictMode><EntitlementModalHost /></StrictMode>));
      // Synchronous call inside the click tick — no preload, no await!
      act(() => {
        openEntitlementModal({ mode: 'guest', hookId: 'community_signin', preferPopup: true });
      });
      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(String(openSpy.mock.calls[0]?.[0])).toContain('/auth/login?');
      expect(String(openSpy.mock.calls[0]?.[0])).toContain('popup=1');
      expect(isEntitlementModalOpen()).toBe(true);
    } finally {
      openSpy.mockRestore();
    }
  });

  it.each(['callback', 'close probe'])('only resumes create_brief from a matching popup callback (%s)', async outcome => {
    const mockPopup = { closed: false, close: vi.fn(), focus: vi.fn() };
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(mockPopup as unknown as Window);
    setPrivateSwrIdentity(null);
    mocks.gatewayRequest.mockReset();
    mocks.gatewayRequest.mockResolvedValue({
      authenticated: true,
      user: { id: 'popup-user' },
      activeWorkspace: { id: 'ws-1' },
      billing: { plan: 'free' },
    });
    const claimedPrompts: string[] = [];
    const returnTo = currentReturnToPath();
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    try {
      saveAuthPendingDraft({ action: 'create_brief', instruction: 'Create a 3D racing game', returnTo, autoResume: true });
      act(() => root!.render(<StrictMode><EntitlementModalHost /></StrictMode>));
      act(() => {
        openEntitlementModal({
          mode: 'guest',
          hookId: 'studio_generate',
          returnTo,
          preferPopup: true,
          pendingRedirectDraft: { action: 'create_brief', instruction: 'Create a 3D racing game' },
          onAuthSuccess: () => {
            const claimed = claimAutoResumePendingDraft(item => item.action === 'create_brief' && Boolean(item.instruction?.trim()));
            if (claimed?.instruction) claimedPrompts.push(claimed.instruction);
          },
        });
      });
      expect(openSpy).toHaveBeenCalledTimes(1);
      const openedUrl = new URL(String(openSpy.mock.calls[0]?.[0]), 'https://studio.test');
      const attemptId = openedUrl.searchParams.get('popup_id');
      expect(attemptId).toBeTruthy();
      if (outcome === 'close probe') {
        mockPopup.closed = true;
        await act(async () => {
          await vi.waitFor(() => expect(mocks.gatewayRequest).toHaveBeenCalled(), { timeout: 2_000 });
        });
        expect(isEntitlementModalOpen()).toBe(false);
        expect(claimedPrompts).toEqual([]);
        return;
      }

      await act(async () => {
        fireWindowEvent(new MessageEvent('message', {
          origin: window.location.origin,
          data: { type: AUTH_POPUP_MESSAGE_TYPE, attemptId, status: 'success', ts: Date.now() },
        }));
        await new Promise(resolve => setTimeout(resolve, 60));
      });

      expect(claimedPrompts).toEqual(['Create a 3D racing game']);
    } finally {
      setPrivateSwrIdentity(null);
      clearAuthPendingDraft();
      openSpy.mockRestore();
    }
  });

  it.each(['callback', 'close probe'])('only runs a Motion template in Agent after its own popup callback (%s)', async outcome => {
    const popup = { closed: false, close: vi.fn(), focus: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    const runTemplate = vi.fn();
    setPrivateSwrIdentity(null);
    mocks.gatewayRequest.mockReset().mockResolvedValue({
      authenticated: true, user: { id: 'popup-user' }, activeWorkspace: { id: 'ws-1' }, billing: { plan: 'free' },
    });
    root = createRoot(document.body.appendChild(document.createElement('div')));
    try {
      act(() => root!.render(<EntitlementModalHost />));
      act(() => openEntitlementModal({
        mode: 'guest', hookId: 'template_use', preferPopup: true, returnTo: currentReturnToPath(),
        pendingRedirectDraft: { action: 'use_template', templateId: 'motion-example' },
        onAuthSuccess: runTemplate,
      }));
      const attemptId = new URL(String(open.mock.calls[0]?.[0]), location.origin).searchParams.get('popup_id');
      expect(attemptId).toBeTruthy();
      await act(async () => {
        if (outcome === 'close probe') popup.closed = true;
        else fireWindowEvent(new MessageEvent('message', {
          origin: location.origin, data: { type: AUTH_POPUP_MESSAGE_TYPE, attemptId, status: 'success', ts: Date.now() },
        }));
        await vi.waitFor(() => expect(mocks.gatewayRequest).toHaveBeenCalled(), { timeout: 2_000 });
      });
      expect(isEntitlementModalOpen()).toBe(false);
      expect(runTemplate).toHaveBeenCalledTimes(outcome === 'callback' ? 1 : 0);
    } finally {
      setPrivateSwrIdentity(null);
      open.mockRestore();
    }
  });

  it('synchronously flushes .motion-loading and OpenDesignLoadingMark before window.location.assign and closes on bfcache pageshow', () => {
    let overlayReadyDuringAssign = false;
    const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {
      overlayReadyDuringAssign = document.querySelector('.motion-loading[data-full-page] .motion-loading-mark[data-opendesign-loading] img') !== null;
    });
    const onAuthCancel = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    try {
      act(() => root!.render(<StrictMode><EntitlementModalHost /></StrictMode>));
      act(() => {
        openEntitlementModal({ mode: 'guest', hookId: 'studio_generate', onAuthCancel });
      });
      expect(assign).toHaveBeenCalledTimes(1);
      expect(overlayReadyDuringAssign).toBe(true);
      expect(isEntitlementModalOpen()).toBe(true);

      // Browser Back (bfcache restore) closes the modal cleanly so sign-in can be triggered again.
      act(() => {
        fireWindowEvent(Object.assign(new Event('pageshow'), { persisted: true }));
      });
      expect(isEntitlementModalOpen()).toBe(false);
      expect(document.querySelector('.motion-loading')).toBeNull();
      expect(onAuthCancel).toHaveBeenCalledTimes(1);

      act(() => {
        openEntitlementModal({ mode: 'guest', hookId: 'studio_generate' });
      });
      expect(assign).toHaveBeenCalledTimes(2);
      expect(isEntitlementModalOpen()).toBe(true);
    } finally {
      assign.mockRestore();
    }
  });

  it('routes InsufficientBalanceFailureGate top-up requests synchronously to openBalanceGate with attribution', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<EntitlementModalHost />));

    act(() => {
      openEntitlementModal({
        mode: 'upgrade',
        hookId: 'failure_card_topup',
        entryId: 'topup-entry-9',
        attribution: {
          gateReason: 'insufficient_credits',
          studioId: 'design',
          modality: 'image',
          templateId: 'tpl-9',
          subGate: 'failure_topup',
        },
      });
    });

    expect(isEntitlementModalOpen()).toBe(false);
    expect(getMonetizationGateSnapshot()).toMatchObject({
      kind: 'balance',
      reason: 'insufficient_balance',
      mediaFailure: true,
      hookId: 'failure_card_topup',
      entryId: 'topup-entry-9',
      studioId: 'design',
      modality: 'image',
      templateId: 'tpl-9',
      subGate: 'failure_topup',
    });
  });
});
