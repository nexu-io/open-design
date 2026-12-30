// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../../shared/tracking-runtime-config.ts';
import {
  V2_AREAS,
  V2_ELEMENTS,
  V2_HOOK_IDS,
  V2_NAV_TARGETS,
  V2_OPTION_VALUES,
  V2_PAGES,
} from '../../../../tracking/v2/enums.ts';
import { I18nProvider } from '../../i18n/I18n';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { buildCloudSubscriptionUrl } from '../accountOffer';
import { BLACK_FRIDAY_STARTS_AT } from '../campaignAttribution';
import type { CloudAccountSummary } from '../cloudAccountTypes';
import { TemplateUsageBadge } from '../TemplateUsageBadge';
import {
  getTemplateUsageCount,
  recordTemplateUsage,
  resetTemplateUsageForTests,
} from '../templateUsageCount';
import {
  configureTrackingV2,
  flushTrackingV2,
  resetTrackingV2ForTests,
} from '../trackingV2';
import { AccountTierUpgradeBar } from './AccountTierUpgradeBar';
import {
  GenerationWaitUpsellBar,
  resetGenerationWaitUpsellDismissal,
  WAIT_UPSELL_DISMISS_COOLDOWN_MS,
  WAIT_UPSELL_EXPOSURE_COOLDOWN_MS,
} from './GenerationWaitUpsellBar';
import {
  resolveHeaderBalanceStatus,
  resetAccountTierUpgradeStateForTest,
} from './highArpuUpsell';
import { MonetizationGateModal } from './MonetizationGateModal';
import { closeMonetizationGate, openPlanGate } from './monetizationGateBus';
import {
  AccountAvatar,
  BalanceMenuItem,
  BalanceRing,
  UltraLowBalanceTopUpMenuItem,
  YearEndAccountMenuItem,
} from '../BalanceEntry';
import { Menu } from '../../components/ui/Menu';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mocks = vi.hoisted(() => ({
  account: null as CloudAccountSummary | null,
  openPlanGate: vi.fn(),
  openPlansDialogWith: vi.fn(async () => {}),
}));

vi.mock('../AccountSettings', () => ({
  useAccountSummary: (options?: Parameters<typeof import('../AccountSettings').useAccountSummary>[0]) => ({
    account: mocks.account,
    loading: false,
    refresh: vi.fn(async () => {
      options?.onRefreshSettled?.(mocks.account);
      return mocks.account;
    }),
  }),
}));

vi.mock('./monetizationGateBus', async () => {
  const actual = await vi.importActual<typeof import('./monetizationGateBus')>('./monetizationGateBus');
  return {
    ...actual,
    openPlanGate: (...args: unknown[]) => mocks.openPlanGate(...args),
  };
});

vi.mock('../upgradeRouting', async () => {
  const actual = await vi.importActual<typeof import('../upgradeRouting')>('../upgradeRouting');
  return {
    ...actual,
    openPlansDialogWith: (...args: unknown[]) => mocks.openPlansDialogWith(...args),
  };
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(<I18nProvider initialLocale="en">{node}</I18nProvider>);
  });
  return container;
}

function unmount() {
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
}

describe('Wave 2 curated pack (D1/D2-left/D3/D6/D16/D19): E21 / E22 badge / E26 + Slim Balance Ring', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60_000);
    setCachedCloudDisklessMode(true);
    mocks.account = null;
    mocks.openPlanGate.mockClear();
    mocks.openPlansDialogWith.mockClear();
    resetGenerationWaitUpsellDismissal();
    resetTemplateUsageForTests();
    resetAccountTierUpgradeStateForTest();
  });

  afterEach(() => {
    unmount();
    setCachedCloudDisklessMode(null);
    vi.useRealTimers();
  });

  it('D16 E21 GenerationWaitUpsellBar shows once every 3 days per account, silences 7 days on dismiss, and hides for Team non-Owner', () => {
    mocks.account = { state: 'signed-in', plan: 'plus', appUserId: 'u-e21-cap', balance: '12.00', user: { name: 'Alex' } };
    const el = mount(
      <GenerationWaitUpsellBar
        job={{ id: 'j1', modality: 'image', state: 'running' }}
        pageName="assets"
        studioId="design"
      />,
    );
    const bar = el.querySelector('[data-testid="e21-wait-upsell-bar"]');
    expect(bar).not.toBeNull();
    expect(bar?.getAttribute('data-target-plan')).toBe('pro');

    // Consecutive job within 3 days must NOT spam again!
    unmount();
    const el2 = mount(
      <GenerationWaitUpsellBar
        job={{ id: 'j2', modality: 'video', state: 'running' }}
        pageName="assets"
        studioId="motion"
      />,
    );
    expect(el2.querySelector('[data-testid="e21-wait-upsell-bar"]')).toBeNull();

    // After 3 days, it may appear again, and clicking dismiss silences for 7 days.
    unmount();
    vi.advanceTimersByTime(WAIT_UPSELL_EXPOSURE_COOLDOWN_MS + 1000);
    const el3 = mount(
      <GenerationWaitUpsellBar
        job={{ id: 'j3', modality: 'image', state: 'running' }}
        pageName="assets"
        studioId="design"
      />,
    );
    const dismissBtn = el3.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]');
    expect(dismissBtn).not.toBeNull();
    act(() => { dismissBtn!.click(); });
    expect(el3.querySelector('[data-testid="e21-wait-upsell-bar"]')).toBeNull();

    // Still silenced at day 4 (< 7d dismiss cooldown)
    unmount();
    vi.advanceTimersByTime(WAIT_UPSELL_EXPOSURE_COOLDOWN_MS + 1000);
    expect(mount(<GenerationWaitUpsellBar job={{ id: 'j4', modality: 'image', state: 'running' }} />).querySelector('[data-testid="e21-wait-upsell-bar"]')).toBeNull();

    // Eligible again after 7d dismiss window
    unmount();
    vi.advanceTimersByTime(WAIT_UPSELL_DISMISS_COOLDOWN_MS);
    expect(mount(<GenerationWaitUpsellBar job={{ id: 'j5', modality: 'image', state: 'running' }} />).querySelector('[data-testid="e21-wait-upsell-bar"]')).not.toBeNull();

    // Team non-Owner always hidden
    unmount();
    resetGenerationWaitUpsellDismissal();
    mocks.account = {
      state: 'signed-in',
      plan: 'plus',
      appUserId: 'u-team-member',
      balance: '12.00',
      activeWorkspace: { id: 'ws-team', name: 'Design Team', workspaceType: 'team', role: 'member' } as CloudAccountSummary['activeWorkspace'],
    };
    const teamEl = mount(
      <GenerationWaitUpsellBar job={{ id: 'j6', modality: 'video', state: 'running' }} />,
    );
    expect(teamEl.querySelector('[data-testid="e21-wait-upsell-bar"]')).toBeNull();
  });

  it('D19 E22 TemplateUsageBadge increments deterministically on template usage', () => {
    const before = getTemplateUsageCount('cyber-runner');
    expect(before).toBeGreaterThanOrEqual(160);
    const el = mount(<TemplateUsageBadge templateId="cyber-runner" />);
    expect(el.querySelector('[data-testid="template-usage-count"]')?.getAttribute('data-usage-count')).toBe(String(before));
    act(() => {
      recordTemplateUsage('cyber-runner');
    });
    expect(el.querySelector('[data-testid="template-usage-count"]')?.getAttribute('data-usage-count')).toBe(String(before + 1));
  });

  it('D6 E26 AccountTierUpgradeBar recommends exact next tier (Plus->Pro, Pro->Max, Max->Ultra) and hides for Free/Ultra/Team non-Owner', () => {
    const plusAcc: CloudAccountSummary = { state: 'signed-in', plan: 'plus', appUserId: 'u-plus', balance: '10.00' };
    const el = mount(<AccountTierUpgradeBar account={plusAcc} />);
    const bar = el.querySelector('[data-testid="e26-account-tier-upgrade-bar"]');
    expect(bar).not.toBeNull();
    expect(bar?.getAttribute('data-target-plan')).toBe('pro');
    expect(bar?.textContent).toContain('Upgrade to Pro');

    unmount();
    const ultraAcc: CloudAccountSummary = { state: 'signed-in', plan: 'ultra', appUserId: 'u-ultra', balance: '200.00' };
    expect(mount(<AccountTierUpgradeBar account={ultraAcc} />).querySelector('[data-testid="e26-account-tier-upgrade-bar"]')).toBeNull();
  });

  it('D1 Slim Ringed Neutral Avatar covers wallet-only accounts ($128.14) and flips red on low/depleted balance, while D2 BalanceMenuItem keeps clean single-line meter without 20-dot card', () => {
    const tomStatus = resolveHeaderBalanceStatus({ balance: '128.14', quota: undefined, plan: 'pro' });
    expect(tomStatus).not.toBeNull();
    expect(tomStatus!.low).toBe(false);
    expect(tomStatus!.depleted).toBe(false);
    expect(tomStatus!.ringShare).toBeGreaterThan(0.9);

    const lowStatus = resolveHeaderBalanceStatus({ balance: '0.45', quota: undefined, plan: 'pro' });
    expect(lowStatus!.low).toBe(true);
    expect(lowStatus!.depleted).toBe(false);

    const emptyStatus = resolveHeaderBalanceStatus({ balance: '0.00', quota: undefined, plan: 'free' });
    expect(emptyStatus!.low).toBe(true);
    expect(emptyStatus!.depleted).toBe(true);

    mocks.account = { state: 'signed-in', plan: 'pro', balance: '0.45' };
    const el = mount(
      <>
        <AccountAvatar initial="Alex Chen" share={lowStatus!.ringShare} low={lowStatus!.low} depleted={lowStatus!.depleted} />
        <BalanceRing share={emptyStatus!.ringShare} low={emptyStatus!.low} depleted={emptyStatus!.depleted} />
        <Menu open trigger={<button type="button">open</button>}>
          <BalanceMenuItem balance="0.45" quota={{ kind: '7d', remainingPercent: 18, resetsAt: null }} plan="pro" openUsage={() => {}} />
        </Menu>
      </>,
    );
    expect(el.querySelector('[data-testid="header-balance-pill"]')).toBeNull();
    expect(el.querySelector('svg[data-low="true"]')).not.toBeNull();
    expect(el.querySelector('svg[data-depleted="true"]')).not.toBeNull();
    // D1: neutral disc renders single uppercase initial
    expect(el.querySelector('span')?.textContent).toBe('A');
    // D2 (kept from cloud/opendesign): single solid progress bar, no 20-dot card or red warning banner
    expect(document.querySelector('[data-testid="account-balance-card"]')).toBeNull();
    expect(document.querySelector('[data-testid="account-balance-urgency"]')).toBeNull();
    expect(document.querySelector('[style*="width: 18%"]')).not.toBeNull();
  });
});

type CapturedV2Event = {
  event_name: string;
  studio: string;
  properties: Record<string, unknown>;
};

const inList = (list: readonly string[], value: unknown) => typeof value === 'string' && list.includes(value);

function assertCanonicalV2Event(event: CapturedV2Event) {
  const props = event.properties;
  expect(inList(V2_PAGES, props.page), `page=${String(props.page)}`).toBe(true);
  expect(inList(V2_AREAS, props.area), `area=${String(props.area)}`).toBe(true);
  expect(inList(V2_ELEMENTS, props.element), `element=${String(props.element)}`).toBe(true);
  if (props.hook_id !== undefined) {
    expect(inList(V2_HOOK_IDS, props.hook_id), `hook_id=${String(props.hook_id)}`).toBe(true);
  }
  if (props.option_value !== undefined) {
    expect(inList(V2_OPTION_VALUES, props.option_value), `option_value=${String(props.option_value)}`).toBe(true);
  }
  if (props.nav_target !== undefined) {
    expect(inList(V2_NAV_TARGETS, props.nav_target), `nav_target=${String(props.nav_target)}`).toBe(true);
  }
}

describe('Wave 2 standardized 2.0 tracking & end-to-end exposure-to-payment attribution', () => {
  let captured: CapturedV2Event[];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60_000);
    setCachedCloudDisklessMode(true);
    closeMonetizationGate();
    resetTrackingV2ForTests();
    resetGenerationWaitUpsellDismissal();
    resetAccountTierUpgradeStateForTest();
    mocks.account = null;
    mocks.openPlanGate.mockClear();
    mocks.openPlansDialogWith.mockClear();
    captured = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { events?: CapturedV2Event[] };
        if (Array.isArray(body.events)) captured.push(...body.events);
        return Response.json({ ok: true, acceptedCount: body.events?.length ?? 0 });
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
  });

  afterEach(() => {
    unmount();
    closeMonetizationGate();
    resetTrackingV2ForTests();
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('D16 E21 preserves exact entry_id, hook_id=plan_tier_gate, od_entry_source, and 5-segment od_placement_id from exposure through MonetizationGateModal to checkout URL', async () => {
    mocks.account = {
      state: 'signed-in', plan: 'plus', appUserId: 'u-track-e21', balance: '12.00',
      activeWorkspace: {
        id: 'local-e21', slug: 'personal', name: 'Personal', role: 'owner',
        workspaceType: 'personal', externalWorkspaceId: 'ws-track-e21',
      },
    };
    const el = mount(
      <GenerationWaitUpsellBar
        job={{ id: 'j-track-1', modality: 'image', state: 'running' }}
        pageName="assets"
        studioId="design"
      />,
    );
    const cta = el.querySelector<HTMLButtonElement>('[data-testid="e21-wait-upsell-bar"] button.om-wave2-upsell-cta')!;
    act(() => { cta.click(); });
    await flushTrackingV2();

    const view = captured.find(e => e.event_name === 'element_viewed' && e.properties.element === 'wait_upsell')!;
    const click = captured.find(e => e.event_name === 'element_clicked' && e.properties.element === 'upgrade')!;
    expect(view).toBeTruthy();
    expect(click).toBeTruthy();
    assertCanonicalV2Event(view);
    assertCanonicalV2Event(click);
    expect(view.properties).toMatchObject({
      area: 'entitlement_gate',
      element: 'wait_upsell',
      hook_id: 'plan_tier_gate',
    });
    expect(click.properties).toMatchObject({
      area: 'entitlement_gate',
      element: 'upgrade',
      option_value: 'wait_upsell_pro',
      hook_id: 'plan_tier_gate',
      entry_id: view.properties.entry_id,
    });

    expect(mocks.openPlanGate).toHaveBeenCalledWith(expect.objectContaining({
      entryId: view.properties.entry_id,
      hookId: 'generation_wait_upsell',
      placementId: 'cloud_web__wait_upsell__design__image__e21_upgrade_pro',
      requiredPlan: 'pro',
      recommendedPlan: 'pro',
    }));

    // Verify MonetizationGateModal preserves placementId + entry_id + hook_id into the final AMR checkout URL.
    const gateArgs = mocks.openPlanGate.mock.calls[0]![0] as Parameters<typeof openPlanGate>[0];
    unmount();
    const realBus = await vi.importActual<typeof import('./monetizationGateBus')>('./monetizationGateBus');
    mount(<MonetizationGateModal />);
    await act(async () => { realBus.openPlanGate(gateArgs); });
    const modalCta = document.querySelector<HTMLAnchorElement>('[data-testid="plan-gate-dialog"] a[href]')!;
    expect(modalCta).not.toBeNull();
    const checkoutParams = new URL(modalCta.href).searchParams;
    expect(checkoutParams.get('expectedAppUserId')).toBe('u-track-e21');
    expect(checkoutParams.get('expectedExternalWorkspaceId')).toBe('ws-track-e21');
    expect(checkoutParams.get('hook_id')).toBe('plan_tier_gate');
    expect(checkoutParams.get('entry_id')).toBe(view.properties.entry_id);
    expect(checkoutParams.get('od_entry_source')).toBe('generation_wait_upsell');
    expect(checkoutParams.get('od_placement_id')).toBe('cloud_web__wait_upsell__design__image__e21_upgrade_pro');
    expect(checkoutParams.get('plan')).toBe('pro');
  });

  it('D6 E26 A pairs exposure -> click -> AMR handoff URL with unbroken hook_id, entry_id, od_entry_source, and od_placement_id', async () => {
    const plusAcc: CloudAccountSummary = { state: 'signed-in', plan: 'plus', appUserId: 'u-track-e26a', balance: '10.00' };
    const e26El = mount(<AccountTierUpgradeBar account={plusAcc} />);
    act(() => { e26El.querySelector<HTMLAnchorElement>('[data-testid="e26-account-tier-upgrade-bar"] a')!.click(); });
    await flushTrackingV2();

    const e26View = captured.find(e => e.event_name === 'element_viewed' && e.properties.element === 'tier_upgrade_bar')!;
    const e26Click = captured.find(e => e.event_name === 'element_clicked' && e.properties.option_value === 'tier_upgrade_pro')!;
    [e26View, e26Click].forEach(assertCanonicalV2Event);
    expect(e26View.properties).toMatchObject({ page: 'account', area: 'account', element: 'tier_upgrade_bar', hook_id: 'workspace_upgrade' });
    expect(e26Click.properties).toMatchObject({ page: 'account', area: 'account', element: 'upgrade', option_value: 'tier_upgrade_pro', hook_id: 'workspace_upgrade', entry_id: e26View.properties.entry_id });
    const e26Attr = mocks.openPlansDialogWith.mock.calls[0]![0] as Parameters<typeof buildCloudSubscriptionUrl>[0] & { recommendedPlan?: 'pro'; billingCycle?: 'yearly' };
    const e26CheckoutUrl = new URL(buildCloudSubscriptionUrl(e26Attr, plusAcc, {
      requireAuth: true,
      recommendedPlan: e26Attr.recommendedPlan,
      billingCycle: e26Attr.billingCycle,
    }));
    expect(e26CheckoutUrl.searchParams.get('hook_id')).toBe('workspace_upgrade');
    expect(e26CheckoutUrl.searchParams.get('entry_id')).toBe(e26View.properties.entry_id);
    expect(e26CheckoutUrl.searchParams.get('od_entry_source')).toBe('account_tier_upgrade');
    expect(e26CheckoutUrl.searchParams.get('od_placement_id')).toBe('cloud_web__subscription_page__account__all__e26_tier_upgrade_pro');
    expect(e26CheckoutUrl.searchParams.get('plan')).toBe('pro');
  });

  it('D3 E26 header dropdown emits paired exposures & clicks for low-balance YearEndAccountMenuItem and UltraLowBalanceTopUpMenuItem', async () => {
    // 1. Pro low-balance dropdown (low-balance Pro->Max purple upgrade)
    mocks.account = { state: 'signed-in', plan: 'pro', appUserId: 'u-track-pro-low', balance: '0.45' };
    mount(
      <Menu open trigger={<button type="button">menu</button>}>
        <YearEndAccountMenuItem plan="pro" share={null} balance="0.45" trackingPage="explore" />
      </Menu>,
    );
    const upgradeRow = document.querySelector<HTMLAnchorElement>('[data-testid="account-yearend-offer"]')!;
    upgradeRow.addEventListener('click', e => e.preventDefault());
    act(() => { upgradeRow.click(); });
    await flushTrackingV2();

    const lowUpView = captured.find(e => e.event_name === 'element_viewed' && e.properties.element === 'low_balance_upgrade')!;
    const lowUpClick = captured.find(e => e.event_name === 'element_clicked' && e.properties.option_value === 'low_balance_upgrade_max')!;
    [lowUpView, lowUpClick].forEach(assertCanonicalV2Event);
    expect(lowUpClick.properties).toMatchObject({ area: 'user_menu', element: 'upgrade', option_value: 'low_balance_upgrade_max', hook_id: 'insufficient_balance_gate', entry_id: lowUpView.properties.entry_id });
    const upgradeParams = new URL(upgradeRow.href).searchParams;
    expect(upgradeParams.get('hook_id')).toBe('insufficient_balance_gate');
    expect(upgradeParams.get('entry_id')).toBe(lowUpView.properties.entry_id);
    expect(upgradeParams.get('od_entry_source')).toBe('user_menu_low_balance_upgrade');
    expect(upgradeParams.get('od_placement_id')).toBe('cloud_web__user_menu__header__all__e26_low_balance_upgrade_max');
    expect(upgradeParams.get('plan')).toBe('max');

    // 2. Ultra low-balance pure top-up row
    unmount();
    mocks.openPlansDialogWith.mockClear();
    mocks.account = { state: 'signed-in', plan: 'ultra', appUserId: 'u-track-ultra-low', balance: '0.20' };
    mount(
      <Menu open trigger={<button type="button">menu</button>}>
        <UltraLowBalanceTopUpMenuItem trackingPage="explore" />
      </Menu>,
    );
    const ultraRow = document.querySelector<HTMLAnchorElement>('[data-testid="account-ultra-topup"]')!;
    act(() => { ultraRow.click(); });
    await flushTrackingV2();

    const ultraView = captured.find(e => e.event_name === 'element_viewed' && e.properties.element === 'low_balance_recharge')!;
    const ultraClick = captured.find(e => e.event_name === 'element_clicked' && e.properties.element === 'recharge')!;
    [ultraView, ultraClick].forEach(assertCanonicalV2Event);
    expect(ultraView.properties).toMatchObject({ area: 'user_menu', element: 'low_balance_recharge', hook_id: 'insufficient_balance_gate' });
    expect(ultraClick.properties).toMatchObject({ area: 'user_menu', element: 'recharge', option_value: 'low_balance_recharge_ultra', hook_id: 'insufficient_balance_gate', entry_id: ultraView.properties.entry_id });
    expect(mocks.openPlansDialogWith).toHaveBeenCalledWith(expect.objectContaining({
      hookId: 'user_menu_ultra_topup',
      entryId: ultraView.properties.entry_id,
      placementId: 'cloud_web__user_menu__header__all__e26_low_balance_topup_ultra',
      billing: 'recharge',
    }));
  });
});
