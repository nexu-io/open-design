// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { I18nProvider, type Locale } from '../i18n/I18n';
import * as accountSettings from '../motion/AccountSettings';
import { resetAccountSummaryCacheForTest } from '../motion/AccountSettings';
import { setHostedSubscriptionAccount } from '../motion/accountOffer';
import * as campaignAttribution from '../motion/campaignAttribution';
import * as entitlementModalBus from '../motion/entitlementModalBus';
import * as gatewayClient from '../motion/gatewayClient';
import { MonetizationGateModal } from '../motion/monetization/MonetizationGateModal';
import { closeMonetizationGate, getMonetizationGateSnapshot, openBalanceGate, openResolutionGate, requiredPlanForResolution } from '../motion/monetization/monetizationGateBus';
import { ModelPickerUpgradeBar } from '../motion/ModelPickerMenu';
import { ModelParameterPills } from './ModelParameterPills';
import { resolveSubmittedMediaParameters } from './modelParams';
import type { Model } from '../../../shared/gateway';
import { classifyBalanceGateAudience } from '../../../shared/plan-audience';
import * as trackingV2 from '../motion/trackingV2';
import { V2RouteContext } from '../router/V2RouteContext';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { ExecutionTimeline, GateActionCard } from './ExecutionTimeline';
import { hasBalanceRecovered, PilotFailureCard } from './PilotFailureCard';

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
  vi.unstubAllGlobals();
  vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '0.00' });
  vi.restoreAllMocks();
});

async function render(node: ReactElement, locale: Locale = 'en') {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe('E07 monetization gate card full coverage, audience split, and studio attribution', () => {
  it('classifies Free/Go vs Plus/Pro/Max/Ultra/Team plans accurately', () => {
    for (const plan of [undefined, null, '', 'free', 'go', 'go-monthly', 'go_annual', 'team_basic', 'team_go']) {
      expect(classifyBalanceGateAudience(plan), String(plan)).toBe('free_or_go');
    }
    for (const plan of ['plus', 'plus_monthly', 'go_plus', 'pro', 'pro-annual', 'max', 'ultra', 'team', 'team_plus', 'enterprise']) {
      expect(classifyBalanceGateAudience(plan), String(plan)).toBe('paid');
    }
  });

  it('routes pilotFailure quota_exceeded through unified GateActionCard with real studio, fresh exposure on chat switch, and no progress-saved copy', async () => {
    const viewSpy = vi.spyOn(trackingV2, 'trackV2ElementViewed');
    const clickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked');
    const chat: SuperAgentChat = {
      id: 'chat-pilot-quota',
      title: 'CRM prototype',
      engine: 'codex',
      model: 'default',
      reasoning: 'default',
      permissionMode: 'on-request',
      state: 'failed',
      error: 'Not enough credits to continue.',
      pilotFailure: { code: 'quota_exceeded', canContinue: false, guidance: 'top_up' },
      createdAt: 100,
      updatedAt: 200,
      artifacts: [],
      approvals: [],
      messages: [{ id: 'u1', role: 'user', text: 'Build a CRM prototype', createdAt: 100 }],
    };
    const designRouteCtx = {
      arrival: { page: 'chat' as const, studio: 'design' as const, workType: 'design' as const },
      suppressed: false,
    };

    await render(
      <V2RouteContext.Provider value={designRouteCtx}>
        <ExecutionTimeline
          chat={chat}
          busy={false}
          sending={false}
          onContinue={vi.fn()}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
        />
      </V2RouteContext.Provider>,
    );

    // Must NOT auto-open modal and must render unified top_up GateActionCard without progress-saved copy.
    expect(getMonetizationGateSnapshot()).toBeNull();
    const card = container!.querySelector<HTMLElement>('.om-sa-action-card[data-kind="top_up"]');
    expect(card).not.toBeNull();
    expect(card?.dataset.audience).toBe('free_or_go');
    expect(card?.textContent).not.toContain('Current plan');
    expect(card?.textContent).not.toContain('Current progress');
    expect(card?.textContent).not.toContain('Saved — continues automatically');
    expect(card?.textContent).toContain('Credits required to continue');
    expect(card?.textContent).toContain('Your cloud model balance or plan quota is used up.');

    expect(viewSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'entitlement_gate',
        element: 'gate',
        hook_id: 'insufficient_balance_gate',
      }),
      { studio: 'design' },
    );

    // Clicking primary Top up credits CTA tracks recharge with real studio and opens recharge gate with same entry_id.
    const firstEntryId = (viewSpy.mock.calls[0]?.[0] as { entry_id?: string } | undefined)?.entry_id;
    const topUpBtn = container!.querySelector<HTMLButtonElement>('[data-cta="top_up_credits"]');
    expect(topUpBtn).not.toBeNull();
    await act(async () => {
      topUpBtn!.click();
    });
    const gate = getMonetizationGateSnapshot();
    expect(gate).not.toBeNull();
    expect(gate?.kind).toBe('balance');
    expect(gate?.reason).toBe('insufficient_balance');
    expect(gate?.mediaFailure).toBe(true);
    expect(gate?.studioId).toBe('design');
    expect(gate?.hookId).toBe('failure_card_topup');
    expect(clickSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'entitlement_gate',
        element: 'recharge',
        option_value: 'topup',
        hook_id: 'insufficient_balance_gate',
        entry_id: firstEntryId,
      }),
      { studio: 'design' },
    );

    // Switching directly to another failed chat remounts GateActionCard and reports a fresh exposure.
    const nextChat: SuperAgentChat = { ...chat, id: 'chat-pilot-quota-2', updatedAt: 300 };
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <V2RouteContext.Provider value={designRouteCtx}>
            <ExecutionTimeline
              chat={nextChat}
              busy={false}
              sending={false}
              onContinue={vi.fn()}
              onOpenArtifactId={vi.fn()}
              onPreviewAttachment={vi.fn()}
              onCopyText={vi.fn()}
              onApprove={vi.fn()}
            />
          </V2RouteContext.Provider>
        </I18nProvider>,
      );
    });
    expect(viewSpy).toHaveBeenCalledTimes(2);
    const secondEntryId = (viewSpy.mock.calls[1]?.[0] as { entry_id?: string } | undefined)?.entry_id;
    expect(secondEntryId).toBeTruthy();
    expect(secondEntryId).not.toBe(firstEntryId);
  });

  it('routes rate_limited errors caused by depleted balance/quota to unified GateActionCard instead of generic error card', async () => {
    const viewSpy = vi.spyOn(trackingV2, 'trackV2ElementViewed');
    const chat: SuperAgentChat = {
      id: 'chat-rl-balance',
      title: 'Balance exhausted via rate_limited',
      state: 'failed',
      errorCode: 'RATE_LIMITED',
      error: 'rate_limited: not enough credits remaining on your weekly quota',
      createdAt: 1,
      updatedAt: 2,
      artifacts: [],
      approvals: [],
      messages: [{ id: 'u1', role: 'user', text: 'Generate assets', createdAt: 1 }],
    };

    await render(
      <ExecutionTimeline
        chat={chat}
        busy={false}
        sending={false}
        onContinue={vi.fn()}
        onOpenArtifactId={vi.fn()}
        onPreviewAttachment={vi.fn()}
        onCopyText={vi.fn()}
        onApprove={vi.fn()}
      />,
    );

    expect(container!.querySelector('.om-sa-error-card')).toBeNull();
    const card = container!.querySelector<HTMLElement>('.om-sa-action-card[data-kind="top_up"]');
    expect(card).not.toBeNull();
    expect(viewSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'entitlement_gate',
        element: 'gate',
        hook_id: 'insufficient_balance_gate',
      }),
      { studio: 'super_agent' },
    );
  });

  it('promotes Upgrade · 60% OFF as primary CTA with monthly/Plus routing and Top up credits secondary for Free/Go in Cloud Web', async () => {
    setCachedCloudDisklessMode(true);
    vi.spyOn(campaignAttribution, 'useBlackFridayActive').mockReturnValue(true);
    vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'go', balance: '0.04' });

    const motionRouteCtx = {
      arrival: { page: 'chat' as const, studio: 'motion' as const, workType: 'motion' as const },
      suppressed: false,
    };

    await render(
      <V2RouteContext.Provider value={motionRouteCtx}>
        <GateActionCard
          card={{ id: 'card-go-topup', kind: 'top_up', entry: 'agent_media_balance_low' }}
          handoffKey="chat-motion:1:card-go-topup"
        />
      </V2RouteContext.Provider>,
    );

    const card = container!.querySelector<HTMLElement>('.om-sa-action-card[data-kind="top_up"]')!;
    expect(card.dataset.audience).toBe('free_or_go');
    expect(card.textContent).not.toContain('Current plan');
    expect(card.textContent).not.toContain('Saved — continues automatically');

    const actions = Array.from(card.querySelectorAll<HTMLAnchorElement>('.om-sa-action-card-actions a'));
    expect(actions.map(a => a.dataset.cta)).toEqual(['top_up_credits', 'more_plans']);
    const secondary = card.querySelector<HTMLAnchorElement>('[data-cta="top_up_credits"]')!;
    const primary = card.querySelector<HTMLAnchorElement>('[data-cta="more_plans"]')!;
    expect(secondary).not.toBeNull();
    expect(secondary.hasAttribute('data-primary')).toBe(false);
    expect(secondary.textContent?.trim()).toBe('Top up credits');
    const topUpUrl = new URL(secondary.href);
    expect(topUpUrl.searchParams.get('billing')).toBe('recharge');
    expect(topUpUrl.searchParams.get('od_placement_id')).toBe('cloud_web__balance_gate__motion__all__e07_topup');

    expect(primary).not.toBeNull();
    expect(primary.hasAttribute('data-primary')).toBe(true);
    expect(primary.textContent?.trim()).toBe('Upgrade · 60% OFF');
    const plansUrl = new URL(primary.href);
    expect(plansUrl.searchParams.get('plan')).toBe('plus');
    expect(plansUrl.searchParams.get('plan_id')).toBe('plus');
    expect(plansUrl.searchParams.get('interval')).toBe('monthly');
    expect(plansUrl.searchParams.get('billing_interval')).toBe('monthly');
    expect(plansUrl.searchParams.get('billing_cycle')).toBe('monthly');
    expect(plansUrl.searchParams.get('od_placement_id')).toBe('cloud_web__balance_gate__motion__all__e07_more_plans');
  });

  it('keeps Top up credits primary for Plus subscribers while showing Upgrade · 60% OFF secondary targeting Pro', async () => {
    setCachedCloudDisklessMode(true);
    vi.spyOn(campaignAttribution, 'useBlackFridayActive').mockReturnValue(true);
    vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'plus', balance: '0.02' });

    const gameRouteCtx = {
      arrival: { page: 'chat' as const, studio: 'game' as const, workType: 'game' as const },
      suppressed: false,
    };

    await render(
      <V2RouteContext.Provider value={gameRouteCtx}>
        <GateActionCard
          card={{ id: 'card-plus-topup', kind: 'top_up', entry: 'agent_media_balance_low' }}
          handoffKey="chat-game:1:card-plus-topup"
        />
      </V2RouteContext.Provider>,
    );

    const card = container!.querySelector<HTMLElement>('.om-sa-action-card[data-kind="top_up"]')!;
    expect(card.dataset.audience).toBe('paid');
    expect(card.textContent).not.toContain('Current progress');
    expect(card.textContent).not.toContain('Saved — continues automatically');

    const actions = Array.from(card.querySelectorAll<HTMLAnchorElement>('.om-sa-action-card-actions a'));
    expect(actions.map(a => a.dataset.cta)).toEqual(['more_plans', 'top_up_credits']);
    const primary = card.querySelector<HTMLAnchorElement>('[data-cta="top_up_credits"]')!;
    const secondary = card.querySelector<HTMLAnchorElement>('[data-cta="more_plans"]')!;
    expect(primary).not.toBeNull();
    expect(primary.hasAttribute('data-primary')).toBe(true);
    expect(primary.textContent?.trim()).toBe('Top up credits');
    expect(new URL(primary.href).searchParams.get('billing')).toBe('recharge');

    expect(secondary).not.toBeNull();
    expect(secondary.hasAttribute('data-primary')).toBe(false);
    expect(secondary.textContent?.trim()).toBe('Upgrade · 60% OFF');
    expect(new URL(secondary.href).searchParams.get('plan')).toBe('pro');
    expect(new URL(secondary.href).searchParams.get('plan_id')).toBe('pro');
  });

  it('passes active V2RouteContext studio through GateActionCard instead of hardcoding game', async () => {
    const viewSpy = vi.spyOn(trackingV2, 'trackV2ElementViewed');
    const motionRouteCtx = {
      arrival: { page: 'chat' as const, studio: 'motion' as const, workType: 'motion' as const },
      suppressed: false,
    };

    await render(
      <V2RouteContext.Provider value={motionRouteCtx}>
        <GateActionCard
          card={{ id: 'card-motion-topup', kind: 'top_up', entry: 'agent_media_balance_low' }}
          handoffKey="chat-motion:1:card-motion-topup"
        />
      </V2RouteContext.Provider>,
    );

    expect(viewSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'entitlement_gate',
        element: 'gate',
        hook_id: 'insufficient_balance_gate',
      }),
      { studio: 'motion' },
    );

    const btn = container!.querySelector<HTMLButtonElement>('[data-cta="more_plans"]');
    expect(btn).not.toBeNull();
    await act(async () => {
      btn!.click();
    });
    expect(getMonetizationGateSnapshot()).toMatchObject({
      studioId: 'motion',
      reason: 'plan_not_included',
      recommendedPlan: 'plus',
      billingCycle: 'monthly',
    });
  });

  it('threads active V2RouteContext studio through billing_attention handleViewBilling and detectMonetizationGateFromError', async () => {
    const clickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked');
    const designRouteCtx = {
      arrival: { page: 'chat' as const, studio: 'design' as const, workType: 'design' as const },
      suppressed: false,
    };

    await render(
      <V2RouteContext.Provider value={designRouteCtx}>
        <GateActionCard
          card={{ id: 'card-design-billing', kind: 'billing_attention', entry: 'agent_billing_attention' }}
          handoffKey="chat-design:1:card-design-billing"
        />
      </V2RouteContext.Provider>,
    );

    const billingBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button'))
      .find(b => b.textContent?.includes('Update payment') || b.textContent?.includes('Open billing') || b.textContent?.includes('Manage'));
    expect(billingBtn).toBeDefined();
    await act(async () => {
      billingBtn!.click();
    });
    expect(clickSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'entitlement_gate',
        element: 'manage_subscription',
      }),
      { studio: 'design' },
    );
    expect(getMonetizationGateSnapshot()?.studioId).toBe('design');

    // detectMonetizationGateFromError should default studioId to active V2 studio when caller omits it.
    vi.spyOn(trackingV2, 'getV2ActivePageContext').mockReturnValue({
      page: 'chat',
      studio: 'super_agent',
      workType: 'none',
    } as ReturnType<typeof trackingV2.getV2ActivePageContext>);
    const { detectMonetizationGateFromError } = await import('../motion/monetization/monetizationGateBus');
    const req = detectMonetizationGateFromError(
      { code: 'insufficient_balance', status: 402 },
      { pageName: 'creative_studio', provider: 'opendesign' },
    );
    expect(req?.studioId).toBe('super_agent');
  });

  it('stamps distinct button-level od_placement_id on E07 cloud CTAs for Free/Go and paid subscribers', async () => {
    setCachedCloudDisklessMode(true);
    const { setHostedSubscriptionAccount } = await import('../motion/accountOffer');
    setHostedSubscriptionAccount({ state: 'signed-in', plan: 'free', balance: '0.02', consoleUrl: 'https://open-design.ai/console' });
    vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '0.02' });

    const saRouteCtx = {
      arrival: { page: 'chat' as const, studio: 'super_agent' as const, workType: 'none' as const },
      suppressed: false,
    };
    await render(
      <V2RouteContext.Provider value={saRouteCtx}>
        <GateActionCard
          card={{ id: 'e07-cloud-free', kind: 'top_up', entry: 'agent_media_balance_low' }}
          handoffKey="chat-free:1:e07"
        />
      </V2RouteContext.Provider>,
    );

    const plansLink = container!.querySelector<HTMLAnchorElement>('[data-cta="more_plans"]');
    const topUpLink = container!.querySelector<HTMLAnchorElement>('[data-cta="top_up_credits"]');
    expect(plansLink).not.toBeNull();
    expect(topUpLink).not.toBeNull();
    expect(new URL(plansLink!.href).searchParams.get('od_placement_id')).toBe(
      'cloud_web__balance_gate__super_agent__all__e07_more_plans',
    );
    expect(new URL(topUpLink!.href).searchParams.get('od_placement_id')).toBe(
      'cloud_web__balance_gate__super_agent__all__e07_topup',
    );

    // Paid subscriber CTAs also carry the same Atlas Section 12 button labels and distinct placement IDs.
    setHostedSubscriptionAccount({ state: 'signed-in', plan: 'plus', balance: '0.00', consoleUrl: 'https://open-design.ai/console' });
    vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'plus', balance: '0.00' });
    resetAccountSummaryCacheForTest();
    await act(async () => {
      root!.unmount();
    });
    root = null;
    container?.remove();
    container = null;

    await render(
      <V2RouteContext.Provider value={saRouteCtx}>
        <GateActionCard
          card={{ id: 'e07-cloud-paid', kind: 'top_up', entry: 'agent_media_balance_low' }}
          handoffKey="chat-paid:1:e07"
        />
      </V2RouteContext.Provider>,
    );

    const paidTopUpLink = container!.querySelector<HTMLAnchorElement>('[data-cta="top_up_credits"]');
    const paidPlansLink = container!.querySelector<HTMLAnchorElement>('[data-cta="more_plans"]');
    expect(paidTopUpLink).not.toBeNull();
    expect(paidPlansLink).not.toBeNull();
    expect(new URL(paidTopUpLink!.href).searchParams.get('od_placement_id')).toBe(
      'cloud_web__balance_gate__super_agent__all__e07_topup',
    );
    expect(new URL(paidPlansLink!.href).searchParams.get('od_placement_id')).toBe(
      'cloud_web__balance_gate__super_agent__all__e07_more_plans',
    );
    setHostedSubscriptionAccount(null);
  });

  it('wires onResumeAfterAccount into pilotFailure guidance=top_up card for Cloud Web auto-resume', async () => {
    setCachedCloudDisklessMode(true);
    setHostedSubscriptionAccount({ state: 'signed-in', plan: 'free', balance: '0.02', consoleUrl: 'https://open-design.ai/console' });
    const mockGateway = vi.mocked(gatewayClient.gatewayRequest);
    mockGateway.mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '0.02' });
    const onResumeAfterAccount = vi.fn(async () => {});
    const chat: SuperAgentChat = {
      id: 'chat-pilot-resume',
      title: 'Pilot top-up auto-resume',
      state: 'failed',
      error: 'Not enough credits to continue.',
      pilotFailure: { code: 'quota_exceeded', canContinue: false, guidance: 'top_up' },
      createdAt: 100,
      updatedAt: 201,
      artifacts: [],
      approvals: [],
      messages: [{ id: 'u1', role: 'user', text: 'Render scene', createdAt: 100 }],
    };

    await render(
      <ExecutionTimeline
        chat={chat}
        busy={false}
        sending={false}
        onContinue={vi.fn()}
        onOpenArtifactId={vi.fn()}
        onPreviewAttachment={vi.fn()}
        onCopyText={vi.fn()}
        onApprove={vi.fn()}
        onResumeAfterAccount={onResumeAfterAccount}
      />,
    );

    vi.useFakeTimers();
    const windowListeners = vi.spyOn(window, 'addEventListener');
    const topUpLink = container!.querySelector<HTMLAnchorElement>('[data-cta="top_up_credits"]')!;
    expect(topUpLink).not.toBeNull();
    topUpLink.addEventListener('click', event => event.preventDefault());

    await act(async () => {
      topUpLink.click();
    });

    mockGateway.mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '10.02' });
    const focusEntry = windowListeners.mock.calls.find(([name]) => name === 'focus');
    expect(focusEntry).toBeDefined();
    const focusListener = focusEntry![1];
    await act(async () => {
      if (typeof focusListener === 'function') focusListener(new Event('focus'));
      else focusListener.handleEvent(new Event('focus'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onResumeAfterAccount).toHaveBeenCalledTimes(1);
    expect(onResumeAfterAccount).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'pilot-quota', kind: 'top_up' }),
      { key: 'pilot-quota:chat-pilot-resume:201', submission: expect.objectContaining({ binding: expect.any(Object) }) },
    );
    expect(container!.querySelector('[data-recovered="true"]')).not.toBeNull();
  });

  it.each([
    { plan: 'plus', expectedTarget: 'pro', expectedRequired: 'Pro or above' },
    { plan: 'pro', expectedTarget: 'max', expectedRequired: 'Max' },
    { plan: 'max', expectedTarget: 'ultra', expectedRequired: 'Ultra' },
    { plan: 'ultra', expectedTarget: undefined, expectedRequired: undefined },
  ] as const)(
    'carries next tier into upgrade_tier gate and keeps paid $plan modal off Plus copy',
    async ({ plan, expectedTarget, expectedRequired }) => {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })));
      vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({ state: 'signed-in', plan, balance: '5.00' });

      await render(
        <>
          <GateActionCard
            card={{ id: `tier-${plan}`, kind: 'upgrade_tier', entry: 'agent_tier_upgrade', currentPlan: plan }}
            handoffKey={`chat-tier:${plan}`}
          />
          <MonetizationGateModal />
        </>,
      );

      const ctaBtn = container!.querySelector<HTMLButtonElement>('.om-sa-action-card[data-kind="upgrade_tier"] [data-primary]')!;
      expect(ctaBtn).not.toBeNull();
      await act(async () => {
        ctaBtn.click();
      });

      const snapshot = getMonetizationGateSnapshot();
      expect(snapshot).toMatchObject({ reason: 'plan_not_included' });
      expect(snapshot?.requiredPlan).toBe(expectedTarget);
      expect(snapshot?.recommendedPlan).toBe(expectedTarget);

      const dialog = document.querySelector<HTMLElement>('[data-testid="balance-gate-dialog"]')!;
      expect(dialog).not.toBeNull();
      expect(dialog.querySelector('.om-mg-tag')).toBeNull();
      if (expectedRequired) {
        expect(dialog.textContent).toContain(expectedRequired);
      }
      expect(dialog.textContent).not.toContain('Upgrade to Plus');
      expect(dialog.textContent).not.toContain('Plus or above');
      expect(dialog.textContent).not.toContain('Plus and above');

      const modalCta = dialog.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
      const ctaUrl = new URL(modalCta.href);
      expect(ctaUrl.searchParams.get('plan')).toBe(expectedTarget ?? null);
      expect(ctaUrl.searchParams.get('plan_id')).toBe(expectedTarget ?? null);
    },
  );

  it('never renders Plus copy on direct plan_not_included gate for paid Team accounts', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true })));
    vi.mocked(gatewayClient.gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'team', balance: '5.00' });

    await render(<MonetizationGateModal />);
    await act(async () => {
      openBalanceGate({ reason: 'plan_not_included', pageName: 'creative_studio', studioId: 'super_agent' });
      await Promise.resolve();
      await Promise.resolve();
    });

    const dialog = document.querySelector<HTMLElement>('[data-testid="balance-gate-dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).not.toContain('Upgrade to Plus');
    expect(dialog.textContent).not.toContain('Plus or above');
    expect(dialog.textContent).not.toContain('Required plan');
    const modalCta = dialog.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
    expect(new URL(modalCta.href).searchParams.get('plan')).toBeNull();
  });
  it('shows non-intrusive contact-owner notices instead of checkout buttons for team admin/editor on mid-run depletion (ODC-116)', async () => {
    setHostedSubscriptionAccount({
      state: 'signed-in',
      plan: 'pro',
      balance: '0.00',
      activeWorkspace: {
        id: 'ws_team_2',
        slug: 'studio-team',
        name: 'Alpha Studio',
        role: 'admin',
        workspaceType: 'team',
      },
    });
    const designRouteCtx = {
      arrival: { page: 'chat' as const, studio: 'design' as const, workType: 'design' as const },
      suppressed: false,
    };

    // 1) GateActionCard top_up
    await render(
      <V2RouteContext.Provider value={designRouteCtx}>
        <GateActionCard
          card={{ id: 'card-team-topup', kind: 'top_up', entry: 'agent_top_up' }}
          handoffKey="chat-team:1:card-team-topup"
        />
      </V2RouteContext.Provider>,
    );
    expect(container!.querySelector('[data-testid="gate-action-contact-owner"]')?.textContent).toContain('Alpha Studio');
    expect(container!.querySelector('[data-testid="gate-action-check-balance"]')).not.toBeNull();
    expect(container!.textContent).not.toContain('Top up credits');
    expect(container!.textContent).not.toContain('More plans');

    // 2) Pilot quota failures use the same GateActionCard
    const chat: SuperAgentChat = {
      id: 'chat-team-pilot-quota',
      title: 'Team prototype',
      engine: 'codex',
      model: 'default',
      reasoning: 'default',
      permissionMode: 'on-request',
      state: 'failed',
      error: 'Not enough credits to continue.',
      pilotFailure: { code: 'quota_exceeded', canContinue: false, guidance: 'top_up' },
      createdAt: 100,
      updatedAt: 200,
      artifacts: [],
      approvals: [],
      messages: [{ id: 'u1', role: 'user', text: 'Build dashboard', createdAt: 100 }],
    };
    await act(async () => {
      root!.render(
        <I18nProvider>
          <V2RouteContext.Provider value={designRouteCtx}>
            <ExecutionTimeline
              chat={chat}
              busy={false}
              sending={false}
              onContinue={vi.fn()}
              onOpenArtifactId={vi.fn()}
              onPreviewAttachment={vi.fn()}
              onCopyText={vi.fn()}
              onApprove={vi.fn()}
            />
          </V2RouteContext.Provider>
        </I18nProvider>,
      );
    });
    expect(container!.querySelector('[data-testid="gate-action-contact-owner"]')?.textContent).toContain('Alpha Studio');
    expect(container!.querySelector('[data-testid="gate-action-check-balance"]')).not.toBeNull();
    expect(container!.textContent).not.toContain('Top up credits');
  });

  it('jumps straight to cloud recharge URL without stacking a modal, then switches to Continue sending after top-up return', async () => {
    vi.spyOn(entitlementModalBus, 'useCloudWebMode').mockReturnValue(true);
    setHostedSubscriptionAccount({
      state: 'signed-in',
      authMode: 'oidc',
      appUserId: 'usr_123',
      activeWorkspace: {
        externalWorkspaceId: 'ws_personal',
        workspaceType: 'personal',
        role: 'owner',
        name: 'Personal',
      },
    });
    let currentAccount = {
      state: 'signed-in' as const,
      plan: 'free',
      balance: '0.00',
      consoleUrl: 'https://open-design.ai',
    };
    const refreshMock = vi.fn(async () => currentAccount);
    vi.spyOn(accountSettings, 'useAccountSummary').mockImplementation(() => ({
      account: currentAccount,
      loading: false,
      refresh: refreshMock,
    } as ReturnType<typeof accountSettings.useAccountSummary>));

    const onRetryTurn = vi.fn(async () => true);
    const gameRouteCtx = {
      arrival: { page: 'chat' as const, studio: 'game' as const, workType: 'game' as const },
      suppressed: false,
    };

    await render(
      <V2RouteContext.Provider value={gameRouteCtx}>
        <PilotFailureCard
          failure={{ code: 'quota_exceeded', canContinue: false, guidance: 'top_up' }}
          message="Your cloud model balance or plan quota is used up. Top up or upgrade your plan, then try again."
          onResume={onRetryTurn}
        />
      </V2RouteContext.Provider>,
    );

    const card = container!.querySelector('.om-sa-pilot-failure-card');
    expect(card).not.toBeNull();
    expect(card!.getAttribute('data-paid')).toBe('true');
    expect(card!.querySelector('.om-sa-action-card-tag[data-tone="warn"]')).toBeNull();

    // Even if a stray balance gate modal was open, clicking Top up credits closes it and jumps directly.
    openBalanceGate({ reason: 'insufficient_balance', hookId: 'failure_card_topup' });
    const topUpLink = card!.querySelector<HTMLAnchorElement>('a[data-primary]');
    expect(topUpLink).not.toBeNull();
    expect(topUpLink!.href).toContain('/auth/upgrade-handoff');
    expect(topUpLink!.href).toContain('billing=recharge');
    expect(topUpLink!.href).toContain('od_entry_source=failure_card_topup');
    topUpLink!.addEventListener('click', event => event.preventDefault());

    await act(async () => {
      topUpLink!.click();
    });
    expect(getMonetizationGateSnapshot()).toBeNull();

    // Returning to the tab WITHOUT topping up keeps the card in top-up state (no false positive).
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(container!.querySelector('[data-testid="pilot-failure-continue"]')).toBeNull();
    expect(container!.querySelector('a[data-primary]')?.textContent).toContain('Top up credits');

    // After topping up ($0.00 -> $10.00) and returning to the tab, card flips to ready + Continue sending.
    currentAccount = { ...currentAccount, balance: '10.00' };
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5_000);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });

    const continueBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pilot-failure-continue"]');
    expect(continueBtn).not.toBeNull();
    expect(continueBtn!.textContent).toBe('Continue sending');
    expect(container!.textContent).toContain('Balance topped up');
    expect(container!.querySelector('.om-sa-action-card-tag[data-tone="done"]')?.textContent).toBe('Ready');

    // Clicking Continue sending invokes onRetryTurn once (idempotent against rapid double-click) and collapses to status row.
    await act(async () => {
      continueBtn!.click();
      continueBtn!.click();
    });
    expect(onRetryTurn).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('.om-sa-action-card-inline')?.textContent).toContain('Continuing your request…');
  });

  it('does not report top-up recovery before a pre-checkout baseline is captured when an existing balance is positive-but-insufficient', async () => {
    expect(
      hasBalanceRecovered(
        { plan: undefined, balance: null, quota: null, captured: false },
        { state: 'signed-in', plan: 'free', balance: '0.05', consoleUrl: 'https://open-design.ai' },
      ),
    ).toBe(false);
    expect(
      hasBalanceRecovered(
        { plan: 'free', balance: null, quota: null, captured: true },
        { state: 'signed-in', plan: 'free', balance: '0.05', consoleUrl: 'https://open-design.ai' },
      ),
    ).toBe(false);
    expect(
      hasBalanceRecovered(
        { plan: 'free', balance: null, quota: null, captured: true },
        { state: 'signed-in', plan: 'plus', balance: '0.05', consoleUrl: 'https://open-design.ai' },
      ),
    ).toBe(true);
    expect(
      hasBalanceRecovered(
        { plan: 'free', balance: 0.05, quota: null, captured: true },
        { state: 'signed-in', plan: 'free', balance: '0.05', consoleUrl: 'https://open-design.ai' },
      ),
    ).toBe(false);
    expect(
      hasBalanceRecovered(
        { plan: 'free', balance: 0.05, quota: null, captured: true },
        { state: 'signed-in', plan: 'free', balance: '10.05', consoleUrl: 'https://open-design.ai' },
      ),
    ).toBe(true);

    vi.spyOn(entitlementModalBus, 'useCloudWebMode').mockReturnValue(true);
    let callCount = 0;
    let liveBalance = '0.05';
    const refreshMock = vi.fn(async () => {
      callCount += 1;
      // Mount and click-time refreshes return signed-in account without numeric balance yet.
      if (callCount <= 2) {
        return {
          state: 'signed-in' as const,
          plan: 'free',
          consoleUrl: 'https://open-design.ai',
        };
      }
      return {
        state: 'signed-in' as const,
        plan: 'free',
        balance: liveBalance,
        consoleUrl: 'https://open-design.ai',
      };
    });
    vi.spyOn(accountSettings, 'useAccountSummary').mockImplementation(() => ({
      account: {
        state: 'signed-in' as const,
        plan: 'free',
        consoleUrl: 'https://open-design.ai',
      },
      loading: false,
      refresh: refreshMock,
    } as ReturnType<typeof accountSettings.useAccountSummary>));

    await render(
      <PilotFailureCard
        failure={{ code: 'quota_exceeded', canContinue: false, guidance: 'top_up' }}
        message="Not enough credits to continue."
        onResume={vi.fn(async () => true)}
      />,
    );

    // Click Top up credits before any baseline was captured.
    const topUpLink = container!.querySelector<HTMLAnchorElement>('a[data-primary]');
    expect(topUpLink).not.toBeNull();
    topUpLink!.addEventListener('click', event => event.preventDefault());
    await act(async () => {
      topUpLink!.click();
    });

    // Returning to the tab resolves the user's existing positive-but-insufficient $0.05 balance.
    // Because no baseline was captured prior, this captures the $0.05 baseline and must NOT flip to recovered.
    const baseNow = Date.now() + 10_000;
    vi.spyOn(Date, 'now').mockReturnValue(baseNow);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(container!.querySelector('[data-testid="pilot-failure-continue"]')).toBeNull();
    expect(container!.textContent).not.toContain('Balance topped up');

    // A second focus still at $0.05 stays in top-up state.
    vi.spyOn(Date, 'now').mockReturnValue(baseNow + 5_000);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(container!.querySelector('[data-testid="pilot-failure-continue"]')).toBeNull();

    // After an actual top-up ($0.05 -> $10.05), returning flips the card to Balance topped up + Continue sending.
    liveBalance = '10.05';
    vi.spyOn(Date, 'now').mockReturnValue(baseNow + 10_000);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(container!.querySelector('[data-testid="pilot-failure-continue"]')).not.toBeNull();
    expect(container!.textContent).toContain('Balance topped up');
  });
});

describe('OPEND-9135 & OPEND-9136 regressions: team non-owner boundaries and resolution/size gate targeting', () => {
  it('suppresses upgrade CTAs/promo bars and shows contact-owner notice on B6, B7, and ModelPickerUpgradeBar for Team non-owners (while keeping them for Team owners & personal Pro)', async () => {
    vi.spyOn(campaignAttribution, 'useBlackFridayActive').mockReturnValue(true);
    const teamMemberAccount = {
      state: 'signed-in' as const,
      plan: 'pro',
      balance: '10.00',
      activeWorkspace: { workspaceType: 'team' as const, role: 'member' as const, name: 'Acme Team' },
    };
    vi.spyOn(accountSettings, 'useAccountSummary').mockReturnValue({
      account: teamMemberAccount,
      loading: false,
      refresh: vi.fn(async () => teamMemberAccount),
    } as ReturnType<typeof accountSettings.useAccountSummary>);

    const onUpgradeBarClick = vi.fn();
    await render(
      <div>
        <GateActionCard
          card={{ id: 'b6-member', kind: 'concurrency_limit', activeCount: 5, limitCount: 5 }}
          handoffKey="team-member:b6"
        />
        <GateActionCard
          card={{ id: 'b7-member', kind: 'upgrade_tier', currentPlan: 'pro' }}
          handoffKey="team-member:b7"
        />
        <ModelPickerUpgradeBar copy="Year-End 60% off · Unlock 4K" onClick={onUpgradeBarClick} />
      </div>,
    );

    const b6 = container!.querySelector<HTMLElement>('.om-sa-action-card[data-kind="concurrency_limit"]')!;
    expect(b6.querySelector('button[data-primary]')).toBeNull();
    expect(b6.querySelector('.om-sa-action-card-promo')).toBeNull();
    expect(b6.querySelector('[data-testid="gate-action-contact-owner"]')?.textContent).toContain('Acme Team');

    const b7 = container!.querySelector<HTMLElement>('.om-sa-action-card[data-kind="upgrade_tier"]')!;
    expect(b7.querySelector('button[data-primary]')).toBeNull();
    expect(b7.querySelector('.om-sa-action-card-promo')).toBeNull();
    expect(b7.querySelector('[data-testid="gate-action-contact-owner"]')?.textContent).toContain('Acme Team');

    expect(container!.querySelector('.om-sa-model-yearend-wrap')).toBeNull();
    expect(onUpgradeBarClick).not.toHaveBeenCalled();

    // Control group: Team Owner retains B6/B7 primary upgrade CTAs and ModelPickerUpgradeBar.
    const teamOwnerAccount = {
      state: 'signed-in' as const,
      plan: 'pro',
      balance: '10.00',
      activeWorkspace: { workspaceType: 'team' as const, role: 'owner' as const, name: 'Acme Team' },
    };
    vi.spyOn(accountSettings, 'useAccountSummary').mockReturnValue({
      account: teamOwnerAccount,
      loading: false,
      refresh: vi.fn(async () => teamOwnerAccount),
    } as ReturnType<typeof accountSettings.useAccountSummary>);

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <div>
            <GateActionCard
              card={{ id: 'b6-owner', kind: 'concurrency_limit', activeCount: 5, limitCount: 5 }}
              handoffKey="team-owner:b6"
            />
            <GateActionCard
              card={{ id: 'b7-owner', kind: 'upgrade_tier', currentPlan: 'pro' }}
              handoffKey="team-owner:b7"
            />
            <ModelPickerUpgradeBar copy="Year-End 60% off · Unlock 4K" onClick={onUpgradeBarClick} />
          </div>
        </I18nProvider>,
      );
    });

    const b6Owner = container!.querySelector<HTMLElement>('.om-sa-action-card[data-kind="concurrency_limit"]')!;
    expect(b6Owner.querySelector('button[data-primary]')).not.toBeNull();
    expect(b6Owner.querySelector('[data-testid="gate-action-contact-owner"]')).toBeNull();

    const b7Owner = container!.querySelector<HTMLElement>('.om-sa-action-card[data-kind="upgrade_tier"]')!;
    expect(b7Owner.querySelector('button[data-primary]')).not.toBeNull();
    expect(b7Owner.querySelector('[data-testid="gate-action-contact-owner"]')).toBeNull();

    expect(container!.querySelector('.om-sa-model-yearend-wrap')).not.toBeNull();
  });

  it('locks Seedream size fields and resolves dynamic Max/Ultra plan targeting for compound 4K / 8K labels', async () => {
    expect(requiredPlanForResolution('2K')).toBe('pro');
    expect(requiredPlanForResolution('2K / 4K')).toBe('max');
    expect(requiredPlanForResolution('3K')).toBe('max');
    expect(requiredPlanForResolution('4K')).toBe('max');
    expect(requiredPlanForResolution('3840x2160')).toBe('max');
    expect(requiredPlanForResolution('4K / 8K')).toBe('ultra');
    expect(requiredPlanForResolution('8K')).toBe('ultra');
    expect(requiredPlanForResolution('7680x4320')).toBe('ultra');
    expect(requiredPlanForResolution('2160p')).toBe('max');

    vi.spyOn(campaignAttribution, 'useBlackFridayActive').mockReturnValue(false);
    const personalProAccount = { state: 'signed-in' as const, plan: 'pro', balance: '10.00' };
    vi.spyOn(accountSettings, 'useAccountSummary').mockReturnValue({
      account: personalProAccount,
      loading: false,
      refresh: vi.fn(async () => personalProAccount),
    } as ReturnType<typeof accountSettings.useAccountSummary>);

    const seedreamModel = {
      id: 'account:seedream-5-0-lite',
      provider: 'account',
      modelId: 'seedream-5-0-lite',
      label: 'Seedream 5.0 Flash',
      modality: 'image',
      mode: 'text-to-image',
      source: 'live',
      generationOptions: {
        fields: [
          {
            key: 'size',
            standardKey: 'size',
            label: 'Resolution',
            kind: 'choice' as const,
            default: '1K',
            choices: [
              { value: '1K', label: '1K' },
              { value: '2K', label: '2K' },
              { value: '4K', label: '4K' },
              { value: '8K', label: '8K' },
            ],
          },
        ],
      },
    } as unknown as Model;

    const onLocked = vi.fn();
    await render(
      <ModelParameterPills
        modality="image"
        model={seedreamModel}
        values={{ size: '1K' }}
        inlineParameters={resolveSubmittedMediaParameters(seedreamModel, { size: '1K' }, 'image', false)}
        onChange={vi.fn()}
        openMenu={null}
        onOpenMenuChange={vi.fn()}
        isLockedResolution={val => ['4k', '8k'].includes(val.toLowerCase())}
        onLockedResolutionClick={onLocked}
      />,
    );

    // Seedream `size` field must render locked resolution listbox, not plain pills.
    const listbox = container!.querySelector('.om-sa-resolution-list');
    expect(listbox).not.toBeNull();
    const lockedRows = listbox!.querySelectorAll('[role="option"][data-locked="true"]');
    expect(lockedRows.length).toBe(2);

    // Non-campaign upgrade bar for Pro user locking 4K / 8K targets Max and lists only 4K (the tier Max unlocks).
    const upgradeBar = container!.querySelector<HTMLButtonElement>('.om-sa-model-yearend-bar');
    expect(upgradeBar).not.toBeNull();
    expect(upgradeBar!.textContent).toContain('Upgrade to Max to unlock 4K');
    await act(async () => {
      upgradeBar!.click();
    });
    expect(onLocked).toHaveBeenCalledWith('4K', '4K');

    // Opening MonetizationGateModal with 4K or pixel-dimension 3840x2160 resolves requiredPlan='max', not 'pro'.
    openResolutionGate({ resolutionLabel: '3840x2160', studioId: 'super_agent', modality: 'image' });
    expect(getMonetizationGateSnapshot()?.requiredPlan).toBe('max');

    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <MonetizationGateModal />
        </I18nProvider>,
      );
    });
    const modalText = document.body.querySelector('.om-mg-popup')?.textContent ?? '';
    expect(modalText).toContain('OpenDesign Max or above');
    expect(modalText).not.toContain('OpenDesign Pro or above');

    // Compound "4K / 8K" or 8K/7680x4320 resolves to Ultra so every listed resolution is unlocked.
    closeMonetizationGate();
    openResolutionGate({ resolutionLabel: '4K / 8K', studioId: 'super_agent', modality: 'image' });
    expect(getMonetizationGateSnapshot()?.requiredPlan).toBe('ultra');
    closeMonetizationGate();
    openResolutionGate({ resolutionLabel: '7680x4320', studioId: 'super_agent', modality: 'image' });
    expect(getMonetizationGateSnapshot()?.requiredPlan).toBe('ultra');
  });
});
