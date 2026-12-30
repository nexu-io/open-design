// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attributedEntryId } from '../../../shared/product-identity';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { I18nProvider } from '../i18n/I18n';
import { bindChatAccount } from '../motion/chatOwner';
import { resetAccountSummaryCacheForTest } from '../motion/AccountSettings';
import { setHostedSubscriptionAccount } from '../motion/accountOffer';
import * as campaignAttribution from '../motion/campaignAttribution';
import * as entitlementModalBus from '../motion/entitlementModalBus';
import * as gatewayClient from '../motion/gatewayClient';
import { MonetizationGateModal } from '../motion/monetization/MonetizationGateModal';
import { closeMonetizationGate, getMonetizationGateSnapshot, openBalanceGate } from '../motion/monetization/monetizationGateBus';
import * as trackingV2 from '../motion/trackingV2';
import { V2RouteContext } from '../router/V2RouteContext';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { GateActionCard } from './ExecutionTimeline';
import { BalanceGateActionCard } from './BalanceGateActionCard';

vi.mock('../motion/gatewayClient', () => ({
  gatewayRequest: vi.fn(async () => ({ state: 'signed-in', plan: 'free', balance: '0.00' })),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(async () => {
  vi.useRealTimers();
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  closeMonetizationGate();
  setHostedSubscriptionAccount(null);
  setCachedCloudDisklessMode(false);
  resetAccountSummaryCacheForTest();
  trackingV2.resetTrackingV2ForTests();
  vi.unstubAllGlobals();
  vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '0.00' });
  vi.restoreAllMocks();
});

async function render(node: ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<I18nProvider initialLocale="en">{node}</I18nProvider>);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe('BalanceGateActionCard anchor attribution and paid-tier routing', () => {
  it('defers entry_id rotation until after navigation on both Cloud Web anchor clicks', async () => {
    setCachedCloudDisklessMode(true);
    setHostedSubscriptionAccount({
      state: 'signed-in',
      plan: 'free',
      balance: '0.02',
      consoleUrl: 'https://open-design.ai/console',
    });
    vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '0.02' });
    trackingV2.configureTrackingV2(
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

    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })));
    const clickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked');
    const checkoutParamsSpy = vi.spyOn(trackingV2, 'appendV2CheckoutParams');
    const pendingSpy = vi.spyOn(entitlementModalBus, 'markExternalCheckoutPending');
    const saRouteCtx = {
      arrival: { page: 'chat' as const, studio: 'super_agent' as const, workType: 'none' as const },
      suppressed: false,
    };

    await render(
      <V2RouteContext.Provider value={saRouteCtx}>
        <GateActionCard
          card={{ id: 'e07-deferred-rotate', kind: 'top_up', entry: 'agent_media_balance_low' }}
          handoffKey="chat-sa:1:e07-deferred-rotate"
        />
      </V2RouteContext.Provider>,
    );

    vi.useFakeTimers();

    const morePlans = container!.querySelector<HTMLAnchorElement>('[data-cta="more_plans"]')!;
    const topUp = container!.querySelector<HTMLAnchorElement>('[data-cta="top_up_credits"]')!;
    morePlans.addEventListener('click', event => event.preventDefault());
    topUp.addEventListener('click', event => event.preventDefault());

    // 1. Clicking More plans keeps clickedId on href synchronously, matching tracking + pending checkout.
    const firstClickedId = new URL(morePlans.href).searchParams.get('entry_id')!;
    expect(firstClickedId).toBeTruthy();

    await act(async () => {
      morePlans.click();
    });

    const morePlansUrlDuringNav = new URL(morePlans.href);
    expect(morePlansUrlDuringNav.searchParams.get('entry_id')).toBe(firstClickedId);
    expect(morePlansUrlDuringNav.searchParams.get('od_entry_id')).toBe(attributedEntryId(firstClickedId));
    expect(checkoutParamsSpy).toHaveBeenLastCalledWith(
      expect.any(URLSearchParams),
      expect.objectContaining({ entryId: firstClickedId, persistAuthContext: true }),
    );
    expect(clickSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ element: 'upgrade', option_value: 'more_plans', entry_id: firstClickedId }),
      { studio: 'super_agent' },
    );
    expect(pendingSpy).toHaveBeenLastCalledWith(
      'failure_card_topup',
      firstClickedId,
      expect.objectContaining({ studioId: 'super_agent', userPlan: 'free' }),
    );

    // After the macrotask turn, entry_id rotates for subsequent clicks.
    await act(async () => {
      vi.advanceTimersByTime(0);
    });
    const rotatedId = new URL(morePlans.href).searchParams.get('entry_id')!;
    expect(rotatedId).toBeTruthy();
    expect(rotatedId).not.toBe(firstClickedId);

    // 2. Clicking Top up credits also keeps the clicked entry_id on href synchronously until after navigation.
    expect(new URL(topUp.href).searchParams.get('entry_id')).toBe(rotatedId);
    await act(async () => {
      topUp.click();
    });

    const topUpUrlDuringNav = new URL(topUp.href);
    expect(topUpUrlDuringNav.searchParams.get('entry_id')).toBe(rotatedId);
    expect(topUpUrlDuringNav.searchParams.get('od_entry_id')).toBe(attributedEntryId(rotatedId));
    expect(checkoutParamsSpy).toHaveBeenLastCalledWith(
      expect.any(URLSearchParams),
      expect.objectContaining({ entryId: rotatedId, persistAuthContext: true }),
    );
    expect(clickSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ element: 'recharge', option_value: 'topup', entry_id: rotatedId }),
      { studio: 'super_agent' },
    );
    expect(pendingSpy).toHaveBeenLastCalledWith(
      'failure_card_topup',
      rotatedId,
      expect.objectContaining({ studioId: 'super_agent', userPlan: 'free' }),
    );

    await act(async () => {
      vi.advanceTimersByTime(0);
    });
    const thirdId = new URL(topUp.href).searchParams.get('entry_id')!;
    expect(thirdId).toBeTruthy();
    expect(thirdId).not.toBe(rotatedId);
  });

  it.each([
    { plan: 'plus', expectedRecommended: 'pro' },
    { plan: 'pro', expectedRecommended: 'max' },
    { plan: 'max', expectedRecommended: undefined },
    { plan: 'team', expectedRecommended: undefined },
    { plan: 'enterprise', expectedRecommended: undefined },
  ] as const)(
    'never falls back to Plus copy or plan=plus when non-Cloud Web $plan subscriber clicks More plans',
    async ({ plan, expectedRecommended }) => {
      setCachedCloudDisklessMode(false);
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })));
      vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({ state: 'signed-in', plan, balance: '0.00' });

      const saRouteCtx = {
        arrival: { page: 'chat' as const, studio: 'super_agent' as const, workType: 'none' as const },
        suppressed: false,
      };

      await render(
        <V2RouteContext.Provider value={saRouteCtx}>
          <GateActionCard
            card={{ id: `e07-paid-${plan}`, kind: 'top_up', entry: 'agent_media_balance_low' }}
            handoffKey={`chat-sa:1:e07-paid-${plan}`}
          />
          <MonetizationGateModal />
        </V2RouteContext.Provider>,
      );

      const morePlansBtn = container!.querySelector<HTMLButtonElement>('[data-cta="more_plans"]')!;
      expect(morePlansBtn).not.toBeNull();

      await act(async () => {
        morePlansBtn.click();
      });

      const snapshot = getMonetizationGateSnapshot();
      expect(snapshot).not.toBeNull();
      expect(snapshot?.reason).toBe('insufficient_balance');
      expect(snapshot?.recommendedPlan).toBe(expectedRecommended);

      const dialog = document.querySelector<HTMLElement>('[data-testid="balance-gate-dialog"]')!;
      expect(dialog).not.toBeNull();
      expect(dialog.textContent).not.toContain('Upgrade to Plus');
      expect(dialog.textContent).not.toContain('Plus or above');
      expect(dialog.textContent).not.toContain('Included with OpenDesign Plus & above');
      expect(dialog.textContent).not.toContain('Go from $7/mo');

      const cta = dialog.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
      expect(cta).not.toBeNull();
      const ctaUrl = new URL(cta.href);
      expect(ctaUrl.searchParams.get('plan')).toBe(expectedRecommended ?? null);
      expect(ctaUrl.searchParams.get('plan_id')).toBe(expectedRecommended ?? null);

      // Clicking the modal CTA also never injects plan=plus during handleOpenPricing.
      cta.addEventListener('click', event => event.preventDefault());
      await act(async () => {
        cta.click();
      });
      const clickedUrl = new URL(cta.href);
      expect(clickedUrl.searchParams.get('plan')).toBe(expectedRecommended ?? null);
      expect(clickedUrl.searchParams.get('plan_id')).toBe(expectedRecommended ?? null);
    },
  );

  it('hides upgrade CTA and campaign promo for Ultra subscribers, showing only primary Top up credits', async () => {
    setCachedCloudDisklessMode(true);
    vi.spyOn(campaignAttribution, 'useBlackFridayActive').mockReturnValue(true);
    setHostedSubscriptionAccount({
      state: 'signed-in',
      plan: 'ultra',
      balance: '0.00',
      consoleUrl: 'https://open-design.ai/console',
    });
    vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'ultra', balance: '0.00' });

    const saRouteCtx = {
      arrival: { page: 'chat' as const, studio: 'super_agent' as const, workType: 'none' as const },
      suppressed: false,
    };

    await render(
      <V2RouteContext.Provider value={saRouteCtx}>
        <GateActionCard
          card={{ id: 'e07-ultra-topup', kind: 'top_up', entry: 'agent_media_balance_low' }}
          handoffKey="chat-sa:1:e07-ultra-topup"
        />
      </V2RouteContext.Provider>,
    );

    const card = container!.querySelector<HTMLElement>('.om-sa-action-card[data-kind="top_up"]')!;
    expect(card.querySelector('.om-sa-action-card-promo')).toBeNull();
    expect(card.querySelector('[data-cta="more_plans"]')).toBeNull();
    const topUp = card.querySelector<HTMLAnchorElement>('[data-cta="top_up_credits"]')!;
    expect(topUp).not.toBeNull();
    expect(topUp.hasAttribute('data-primary')).toBe(true);
    expect(topUp.textContent?.trim()).toBe('Top up credits');
  });

  it('uses Upgrade plan as primary CTA for Free/Go outside the Year-End campaign and More plans secondary for Plus', async () => {
    setCachedCloudDisklessMode(true);
    vi.spyOn(campaignAttribution, 'useBlackFridayActive').mockReturnValue(false);
    vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '0.00' });

    await render(
      <GateActionCard
        card={{ id: 'e07-free-offcampaign', kind: 'top_up', entry: 'agent_media_balance_low' }}
        handoffKey="chat-sa:1:e07-free-offcampaign"
      />,
    );

    const freeActions = Array.from(container!.querySelectorAll<HTMLAnchorElement>('.om-sa-action-card-actions a'));
    expect(freeActions.map(el => el.textContent?.trim())).toEqual(['Top up credits', 'Upgrade plan']);
    expect(freeActions[0]!.hasAttribute('data-primary')).toBe(false);
    expect(freeActions[1]!.hasAttribute('data-primary')).toBe(true);
    expect(freeActions[1]!.dataset.cta).toBe('more_plans');

    await act(async () => { root!.unmount(); });
    root = null;
    container?.remove();
    container = null;
    resetAccountSummaryCacheForTest();
    vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'plus', balance: '0.00' });

    await render(
      <GateActionCard
        card={{ id: 'e07-plus-offcampaign', kind: 'top_up', entry: 'agent_media_balance_low' }}
        handoffKey="chat-sa:1:e07-plus-offcampaign"
      />,
    );

    const plusActions = Array.from(container!.querySelectorAll<HTMLAnchorElement>('.om-sa-action-card-actions a'));
    expect(plusActions.map(el => el.textContent?.trim())).toEqual(['More plans', 'Top up credits']);
    expect(plusActions[0]!.hasAttribute('data-primary')).toBe(false);
    expect(plusActions[1]!.hasAttribute('data-primary')).toBe(true);
  });

  it.each([
    {
      cta: 'top_up_credits' as const,
      returnEvent: 'focus' as const,
      improvedAccount: { state: 'signed-in' as const, plan: 'free', balance: '10.02' },
    },
    {
      cta: 'more_plans' as const,
      returnEvent: 'visibilitychange' as const,
      improvedAccount: { state: 'signed-in' as const, plan: 'plus', balance: '0.02' },
    },
  ])(
    'auto-resumes GateActionCard when Cloud Web $cta anchor returns with improved account',
    async ({ cta, returnEvent, improvedAccount }) => {
      setCachedCloudDisklessMode(true);
      setHostedSubscriptionAccount({
        state: 'signed-in',
        plan: 'free',
        balance: '0.02',
        consoleUrl: 'https://open-design.ai/console',
      });
      const mockGateway = vi.mocked(gatewayClient.gatewayRequest);
      mockGateway.mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '0.02' });
      const onResume = vi.fn(async () => {});
      const saRouteCtx = {
        arrival: { page: 'chat' as const, studio: 'super_agent' as const, workType: 'none' as const },
        suppressed: false,
      };

      await render(
        <V2RouteContext.Provider value={saRouteCtx}>
          <GateActionCard
            card={{ id: `e07-resume-${cta}`, kind: 'top_up', entry: 'agent_media_balance_low' }}
            handoffKey={`chat-sa:resume:${cta}`}
            onResume={onResume}
          />
        </V2RouteContext.Provider>,
      );

      vi.useFakeTimers();
      const windowListeners = vi.spyOn(window, 'addEventListener');
      const documentListeners = vi.spyOn(document, 'addEventListener');
      const anchor = container!.querySelector<HTMLAnchorElement>(`[data-cta="${cta}"]`)!;
      expect(anchor).not.toBeNull();
      anchor.addEventListener('click', event => event.preventDefault());

      await act(async () => {
        anchor.click();
      });

      const triggerReturn = () => {
        const calls = returnEvent === 'focus' ? windowListeners.mock.calls : documentListeners.mock.calls;
        const entry = calls.find(([name]) => name === returnEvent);
        expect(entry).toBeDefined();
        const listener = entry![1];
        if (typeof listener === 'function') {
          listener(new Event(returnEvent));
        } else {
          listener.handleEvent(new Event(returnEvent));
        }
      };

      // Returning before checkout settles (no balance/plan improvement) must not resume prematurely.
      await act(async () => {
        triggerReturn();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(onResume).not.toHaveBeenCalled();

      // Returning after throttle window with an upgraded plan or topped-up balance invokes onResume once.
      mockGateway.mockResolvedValue(improvedAccount);
      await act(async () => {
        vi.advanceTimersByTime(1600);
        triggerReturn();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(onResume).toHaveBeenCalledTimes(1);
      expect(container!.querySelector('[data-recovered="true"]')).not.toBeNull();

      // Subsequent return events do not double-resume after recovery.
      await act(async () => {
        vi.advanceTimersByTime(1600);
        triggerReturn();
        await Promise.resolve();
      });
      expect(onResume).toHaveBeenCalledTimes(1);
    },
  );

  it.each([true, false])('pauses recovery polling while the checkout tab is hidden and resumes on visibility return (known owner: %s)', async known => {
    if (known) bindChatAccount({ state: 'signed-in', userId: 'owner', activeWorkspace: { id: 'workspace' } } as Parameters<typeof bindChatAccount>[0]);
    setCachedCloudDisklessMode(true);
    setHostedSubscriptionAccount({
      state: 'signed-in',
      plan: 'free',
      balance: '0.02',
      consoleUrl: 'https://open-design.ai/console',
    });
    const mockGateway = vi.mocked(gatewayClient.gatewayRequest);
    mockGateway.mockResolvedValue({ state: 'signed-in', userId: 'owner', activeWorkspace: { id: 'workspace' }, plan: 'free', balance: '0.02' });
    const onResume = vi.fn(async () => {});
    const saRouteCtx = {
      arrival: { page: 'chat' as const, studio: 'super_agent' as const, workType: 'none' as const },
      suppressed: false,
    };

    let hidden = true;
    const originalHidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });

    try {
      await render(
        <V2RouteContext.Provider value={saRouteCtx}>
          <GateActionCard
            card={{ id: 'e07-hidden-poll', kind: 'top_up', entry: 'agent_media_balance_low' }}
            handoffKey={`chat-sa:hidden-poll:${known}`}
            onResume={onResume}
          />
        </V2RouteContext.Provider>,
      );

      vi.useFakeTimers();
      const documentListeners = vi.spyOn(document, 'addEventListener');
      const anchor = container!.querySelector<HTMLAnchorElement>('[data-cta="top_up_credits"]')!;
      anchor.addEventListener('click', event => event.preventDefault());
      mockGateway.mockClear();

      await act(async () => {
        anchor.click();
      });

      // A cold click resolves its owner before checkout. This is independent of polling.
      expect(mockGateway.mock.calls).toEqual(known ? [] : [['account/summary']]);
      mockGateway.mockClear();

      // Advancing well past POLL_INTERVAL_MS while hidden must issue zero background refresh calls.
      await act(async () => {
        vi.advanceTimersByTime(30_000);
        await Promise.resolve();
      });
      expect(mockGateway).not.toHaveBeenCalled();
      expect(onResume).not.toHaveBeenCalled();

      // Returning to the tab triggers an immediate visibility check and resumes once.
      mockGateway.mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '10.02' });
      hidden = false;
      const visibilityEntry = documentListeners.mock.calls.find(([name]) => name === 'visibilitychange');
      expect(visibilityEntry).toBeDefined();
      const visibilityListener = visibilityEntry![1];
      await act(async () => {
        if (typeof visibilityListener === 'function') {
          visibilityListener(new Event('visibilitychange'));
        } else {
          visibilityListener.handleEvent(new Event('visibilitychange'));
        }
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockGateway).toHaveBeenCalledTimes(1);
      expect(onResume).toHaveBeenCalledTimes(1);
    } finally {
      if (originalHidden) {
        Object.defineProperty(document, 'hidden', originalHidden);
      } else {
        delete (document as unknown as { hidden?: boolean }).hidden;
      }
    }
  });

  it('keeps recovery armed and retries when onResume rejects, then disarms after success', async () => {
    setCachedCloudDisklessMode(true);
    setHostedSubscriptionAccount({
      state: 'signed-in',
      plan: 'free',
      balance: '0.02',
      consoleUrl: 'https://open-design.ai/console',
    });
    const mockGateway = vi.mocked(gatewayClient.gatewayRequest);
    mockGateway.mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '0.02' });
    const onResume = vi.fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('transient send failure'))
      .mockResolvedValueOnce(undefined);
    const saRouteCtx = {
      arrival: { page: 'chat' as const, studio: 'super_agent' as const, workType: 'none' as const },
      suppressed: false,
    };

    await render(
      <V2RouteContext.Provider value={saRouteCtx}>
        <GateActionCard
          card={{ id: 'e07-retry-resume', kind: 'top_up', entry: 'agent_media_balance_low' }}
          handoffKey="chat-sa:retry-resume"
          onResume={onResume}
        />
      </V2RouteContext.Provider>,
    );

    vi.useFakeTimers();
    const anchor = container!.querySelector<HTMLAnchorElement>('[data-cta="top_up_credits"]')!;
    anchor.addEventListener('click', event => event.preventDefault());

    await act(async () => {
      anchor.click();
    });

    // First poll triggers onResume, which rejects — recovery must remain armed.
    mockGateway.mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '10.02' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(onResume).toHaveBeenCalledTimes(1);

    // Next visibility poll retries onResume and succeeds, then disarms further polling.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(onResume).toHaveBeenCalledTimes(2);

    mockGateway.mockClear();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(mockGateway).not.toHaveBeenCalled();
    expect(onResume).toHaveBeenCalledTimes(2);
  });

  it('does not infer recovery from an unknown baseline when initial low-balance snapshot arrives', async () => {
    setCachedCloudDisklessMode(true);
    setHostedSubscriptionAccount(null);
    const mockGateway = vi.mocked(gatewayClient.gatewayRequest);
    mockGateway.mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '0.02' });
    const onResume = vi.fn(async () => {});
    const saRouteCtx = {
      arrival: { page: 'chat' as const, studio: 'super_agent' as const, workType: 'none' as const },
      suppressed: false,
    };

    await render(
      <V2RouteContext.Provider value={saRouteCtx}>
        <GateActionCard
          card={{ id: 'e07-unknown-baseline', kind: 'top_up', entry: 'agent_media_balance_low' }}
          handoffKey="chat-sa:unknown-baseline"
          onResume={onResume}
        />
      </V2RouteContext.Provider>,
    );

    vi.useFakeTimers();
    const anchor = container!.querySelector<HTMLAnchorElement>('[data-cta="top_up_credits"]')!;
    anchor.addEventListener('click', event => event.preventDefault());

    await act(async () => {
      anchor.click();
    });

    // First hydrated low-balance snapshot ($0.02) seeds the baseline instead of falsely resuming.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(onResume).not.toHaveBeenCalled();

    // Unchanged $0.02 snapshot still does not resume.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(onResume).not.toHaveBeenCalled();

    // Real top-up ($10.02 > $0.02) resumes once.
    mockGateway.mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '10.02' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      label: 'requiredPlan=pro without explicit recommendedPlan',
      accountPlan: 'free',
      gate: { reason: 'plan_not_included' as const, requiredPlan: 'pro' as const },
      expectedPlan: 'pro',
      expectedCycle: 'yearly',
    },
    {
      label: 'free plan_not_included with billingCycle',
      accountPlan: 'free',
      gate: { reason: 'plan_not_included' as const, billingCycle: 'monthly' as const },
      expectedPlan: 'plus',
      expectedCycle: 'monthly',
    },
    {
      label: 'paid max plan_not_included without recommendedPlan',
      accountPlan: 'max',
      gate: { reason: 'plan_not_included' as const },
      expectedPlan: null,
      expectedCycle: null,
    },
  ])(
    'propagates resolvedRecommendedPlan to Cloud Web handoff ($label)',
    async ({ accountPlan, gate, expectedPlan, expectedCycle }) => {
      setCachedCloudDisklessMode(true);
      const appUserId = 'usr_test';
      const activeWorkspace = { id: 'workspace', slug: 'test', name: 'Test', role: 'owner', externalWorkspaceId: 'ws_test' } as const;
      setHostedSubscriptionAccount({
        state: 'signed-in',
        appUserId,
        activeWorkspace,
        plan: accountPlan,
        balance: '0.00',
        consoleUrl: 'https://open-design.ai/console',
      });
      vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({
        state: 'signed-in', user: { id: 'user', appUserId }, activeWorkspace, plan: accountPlan, balance: '0.00',
      });
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })));

      await render(<MonetizationGateModal />);
      await act(async () => {
        openBalanceGate({ ...gate, pageName: 'assets', studioId: 'assets' });
        await Promise.resolve();
        await Promise.resolve();
      });

      const cta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
      expect(cta).not.toBeNull();
      const renderedUrl = new URL(cta.href);
      expect(renderedUrl.pathname).toBe('/auth/upgrade-handoff');
      expect(renderedUrl.searchParams.get('plan')).toBe(expectedPlan);
      expect(renderedUrl.searchParams.get('plan_id')).toBe(expectedPlan);
      expect(renderedUrl.searchParams.get('billing_cycle')).toBe(expectedCycle);

      cta.addEventListener('click', event => event.preventDefault());
      await act(async () => {
        cta.click();
      });
      const clickedUrl = new URL(cta.href);
      expect(clickedUrl.pathname).toBe('/auth/upgrade-handoff');
      expect(clickedUrl.searchParams.get('plan')).toBe(expectedPlan);
      expect(clickedUrl.searchParams.get('plan_id')).toBe(expectedPlan);
      expect(clickedUrl.searchParams.get('billing_cycle')).toBe(expectedCycle);
      expect(clickedUrl.searchParams.get('interval')).toBe(expectedCycle);
    },
  );

  it('carries interval and live account binding for paid subscribers on BalanceGateActionCard More plans and Top up', async () => {
    vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
    try {
      setCachedCloudDisklessMode(true);
      const paidAccount = {
        state: 'signed-in' as const,
        authMode: 'oidc' as const,
        appUserId: 'usr_paid_1299',
        plan: 'plus',
        billingInterval: 'year' as const,
        balance: '0.00',
        activeWorkspace: { id: 'local_ws', externalWorkspaceId: 'ws_paid_1299' },
      };
      setHostedSubscriptionAccount(null);
      await render(
        <BalanceGateActionCard
          descriptionId="desc-paid"
          hookId="balance_gate_topup"
          entryId="11111111-2222-4333-8444-555555555556"
          resolvedStudio="game"
          account={paidAccount}
          onRotateEntryId={vi.fn()}
        />,
      );
      const morePlans = document.querySelector<HTMLAnchorElement>('[data-cta="more_plans"]')!;
      const topUp = document.querySelector<HTMLAnchorElement>('[data-cta="top_up_credits"]')!;
      const moreUrl = new URL(morePlans.href);
      expect(moreUrl.pathname).toBe('/auth/upgrade-handoff');
      expect(moreUrl.searchParams.get('plan')).toBe('pro');
      expect(moreUrl.searchParams.get('interval')).toBe('yearly');
      expect(moreUrl.searchParams.get('requireAuth')).toBe('1');
      expect(moreUrl.searchParams.get('expectedAppUserId')).toBe('usr_paid_1299');
      expect(moreUrl.searchParams.get('expectedExternalWorkspaceId')).toBe('ws_paid_1299');

      const topUpUrl = new URL(topUp.href);
      expect(topUpUrl.pathname).toBe('/auth/upgrade-handoff');
      expect(topUpUrl.searchParams.get('billing')).toBe('recharge');
      expect(topUpUrl.searchParams.get('requireAuth')).toBe('1');
      expect(topUpUrl.searchParams.get('expectedAppUserId')).toBe('usr_paid_1299');
      expect(topUpUrl.searchParams.get('expectedExternalWorkspaceId')).toBe('ws_paid_1299');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
