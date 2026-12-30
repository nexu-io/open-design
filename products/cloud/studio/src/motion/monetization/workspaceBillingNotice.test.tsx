// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../../shared/tracking-runtime-config';
import { I18nProvider } from '../../i18n/I18n';
import { preloadAllLocales } from '../../i18n/messages';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { setHostedSubscriptionAccount } from '../accountOffer';
import { BLACK_FRIDAY_STARTS_AT } from '../campaignAttribution';
import type { CloudAccountSummary } from '../cloudAccountTypes';
import * as pageTracking from '../pageTracking';
import { PricingEntry } from '../PricingEntry';
import { SidebarUpgradeCard } from '../SidebarUpgradeCard';
import * as trackingV2 from '../trackingV2';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } from '../trackingV2';
import * as upgradeRouting from '../upgradeRouting';
import { useDramaAdModels } from '../../apps/useDramaAdModels';
import {
  closeMonetizationGate,
  getMonetizationGateSnapshot,
  openMonetizationGate,
  resolveWorkspaceBillingNotice,
  type MonetizationGateRequest,
} from './monetizationGateBus';
import { MonetizationGateModal } from './MonetizationGateModal';
import { StudioFreeGateCard } from './StudioFreeGateCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const accountMock = vi.hoisted(() => ({
  current: null as CloudAccountSummary | null,
}));

vi.mock('../AccountSettings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../AccountSettings')>();
  return {
    ...actual,
    useAccountSummary: (options?: Parameters<typeof actual.useAccountSummary>[0]) => ({
      account: accountMock.current,
      error: false,
      refresh: vi.fn(async () => {
        options?.onRefreshSettled?.(accountMock.current);
        return accountMock.current;
      }),
      setAccount: vi.fn(),
    }),
  };
});

describe('resolveWorkspaceBillingNotice', () => {
  afterEach(() => {
    setHostedSubscriptionAccount(null);
  });

  it.each(['admin', 'editor', 'viewer'] as const)(
    'detects team non-owner (%s) when workspaceType comes only from workspaces list',
    (role) => {
      const account: CloudAccountSummary = {
        state: 'signed-in',
        activeWorkspace: { id: 'ws-team-1', slug: 'acme', name: 'Acme Team', role },
        workspaces: [
          { id: 'ws-personal', slug: 'me', name: 'Personal', role: 'owner', workspaceType: 'personal' },
          { id: 'ws-team-1', slug: 'acme', name: 'Acme Team', role, workspaceType: 'team' },
        ],
      };
      expect(resolveWorkspaceBillingNotice(account)).toEqual({
        isTeamNonOwner: true,
        workspaceName: 'Acme Team',
        role,
      });
    },
  );

  it('detects team non-owner directly from activeWorkspace.workspaceType and hosted fallback', () => {
    setHostedSubscriptionAccount({
      state: 'signed-in',
      activeWorkspace: { id: 'ws-team-2', name: 'Design Org', role: 'editor', workspaceType: 'team' },
    });
    expect(resolveWorkspaceBillingNotice(null)).toEqual({
      isTeamNonOwner: true,
      workspaceName: 'Design Org',
      role: 'editor',
    });
  });

  it('returns isTeamNonOwner=false for team owner and personal workspaces', () => {
    expect(
      resolveWorkspaceBillingNotice({
        state: 'signed-in',
        activeWorkspace: { id: 'ws-team-1', slug: 'acme', name: 'Acme Team', role: 'owner', workspaceType: 'team' },
      }),
    ).toEqual({
      isTeamNonOwner: false,
      workspaceName: 'Acme Team',
      role: 'owner',
    });

    expect(
      resolveWorkspaceBillingNotice({
        state: 'signed-in',
        activeWorkspace: { id: 'ws-personal', slug: 'me', name: 'Personal', role: 'editor', workspaceType: 'personal' },
      }),
    ).toEqual({
      isTeamNonOwner: false,
      workspaceName: 'Personal',
      role: 'editor',
    });
  });
});

describe('StudioFreeGateCard team non-owner hydration & impression guard', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    accountMock.current = null;
    setHostedSubscriptionAccount(null);
    setCachedCloudDisklessMode(true);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    accountMock.current = null;
    setHostedSubscriptionAccount(null);
    setCachedCloudDisklessMode(null);
    resetTrackingV2ForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('suppresses view tracking before hydration and hides without emitting when hydrating as a team non-owner', async () => {
    const sent: Array<{ event_name: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { events?: typeof sent };
        if (Array.isArray(parsed.events)) sent.push(...parsed.events);
        return Response.json({ ok: true });
      }),
    );
    const legacyView = vi.spyOn(pageTracking, 'reportEntitlementGateView').mockImplementation(() => undefined);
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

    // 1. Mount before cloud account hydrates: card stays unrendered (no flash) and no impression fires.
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <StudioFreeGateCard pageName="creative_studio" studioId="design" modality="image" />
        </I18nProvider>,
      );
    });
    await flushTrackingV2();
    expect(container.querySelector('[data-testid="studio-free-gate"]')).toBeNull();
    expect(legacyView).not.toHaveBeenCalled();
    expect(sent.filter(e => e.event_name === 'element_viewed')).toHaveLength(0);

    // 2. Account hydrates as a Team non-owner (editor): card hides and still emits zero impressions.
    accountMock.current = {
      state: 'signed-in',
      plan: 'free',
      activeWorkspace: { id: 'ws-team', slug: 'acme', name: 'Acme', role: 'editor' },
      workspaces: [{ id: 'ws-team', slug: 'acme', name: 'Acme', role: 'editor', workspaceType: 'team' }],
    };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <StudioFreeGateCard pageName="creative_studio" studioId="design" modality="image" />
        </I18nProvider>,
      );
    });
    await flushTrackingV2();
    expect(container.querySelector('[data-testid="studio-free-gate"]')).toBeNull();
    expect(legacyView).not.toHaveBeenCalled();
    expect(sent.filter(e => e.event_name === 'element_viewed')).toHaveLength(0);
  });

  it('renders and emits view tracking once cloud account hydrates as a team owner', async () => {
    const sent: Array<{ event_name: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { events?: typeof sent };
        if (Array.isArray(parsed.events)) sent.push(...parsed.events);
        return Response.json({ ok: true });
      }),
    );
    const legacyView = vi.spyOn(pageTracking, 'reportEntitlementGateView').mockImplementation(() => undefined);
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

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <StudioFreeGateCard pageName="creative_studio" studioId="design" modality="image" />
        </I18nProvider>,
      );
    });

    accountMock.current = {
      state: 'signed-in',
      plan: 'free',
      activeWorkspace: { id: 'ws-team', slug: 'acme', name: 'Acme', role: 'owner', workspaceType: 'team' },
      workspaces: [{ id: 'ws-team', slug: 'acme', name: 'Acme', role: 'owner', workspaceType: 'team' }],
    };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <StudioFreeGateCard pageName="creative_studio" studioId="design" modality="image" />
        </I18nProvider>,
      );
    });
    await flushTrackingV2();
    expect(container.querySelector('[data-testid="studio-free-gate"]')).not.toBeNull();
    expect(legacyView).toHaveBeenCalledTimes(1);
    expect(sent.filter(e => e.event_name === 'element_viewed')).toHaveLength(1);
  });

  it('defers SidebarUpgradeCard during cloud account hydration and hides for team non-owner while rendering for team owner', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60_000);
    try {
      // 1. Before cloud account hydrates -> nothing flashes in DOM.
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <SidebarUpgradeCard trackingPage="explore" />
          </I18nProvider>,
        );
      });
      expect(container.querySelector('section')).toBeNull();

      // 2. Hydrates as Team non-owner -> stays hidden.
      accountMock.current = {
        state: 'signed-in',
        appUserId: 'usr_billing',
        plan: 'free',
        activeWorkspace: { externalWorkspaceId: 'ws_billing', id: 'ws-team', slug: 'acme', name: 'Acme Design Team', role: 'editor', workspaceType: 'team' },
      };
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <SidebarUpgradeCard trackingPage="explore" />
          </I18nProvider>,
        );
      });
      expect(container.querySelector('section')).toBeNull();

      // 3. Hydrates as Team owner -> renders normally.
      accountMock.current = {
        state: 'signed-in',
        appUserId: 'usr_billing',
        plan: 'free',
        activeWorkspace: { externalWorkspaceId: 'ws_billing', id: 'ws-team', slug: 'acme', name: 'Acme Design Team', role: 'owner', workspaceType: 'team' },
      };
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <SidebarUpgradeCard trackingPage="explore" />
          </I18nProvider>,
        );
      });
      expect(container.querySelector('section a[href]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Team non-owner monetization boundaries across MonetizationGateModal, PricingEntry, and useDramaAdModels', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    await preloadAllLocales();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60_000);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    accountMock.current = null;
    setHostedSubscriptionAccount(null);
    setCachedCloudDisklessMode(true);
    closeMonetizationGate();
  });

  afterEach(() => {
    closeMonetizationGate();
    act(() => root.unmount());
    container.remove();
    accountMock.current = null;
    setHostedSubscriptionAccount(null);
    setCachedCloudDisklessMode(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const maxAccount = {
    state: 'signed-in', authMode: 'oidc', appUserId: 'user-one', plan: 'max', billingInterval: 'month',
    activeWorkspace: { externalWorkspaceId: 'space-one' },
  } as const;

  it.each(['header', 'gate'])('rebuilds the %s Ultra handoff from the latest hosted fallback on click', async surface => {
    vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
    const checkout = vi.spyOn(trackingV2, 'appendV2CheckoutParams');
    setHostedSubscriptionAccount(maxAccount);
    await act(async () => {
      openMonetizationGate({ kind: 'concurrency', recommendedPlan: 'ultra' });
      root.render(<I18nProvider initialLocale="en">
        {surface === 'header' ? <PricingEntry trackingPage="explore" /> : <MonetizationGateModal />}
      </I18nProvider>);
    });
    const link = document.querySelector<HTMLAnchorElement>(surface === 'header'
      ? 'a[data-layout="header"]' : '[data-testid="monetization-gate-cta"]')!;
    const initial = new URL(link.href);
    expect(checkout.mock.calls.every(([, options]) => !options.persistAuthContext)).toBe(true);
    expect(initial.searchParams.get('od_entry_id')).toBeTruthy();
    expect(initial.pathname).toBe('/auth/upgrade-handoff');
    expect(initial.searchParams.get('plan')).toBe('ultra');
    expect(initial.searchParams.get('billing_cycle')).toBe('monthly');
    expect(initial.searchParams.get('expectedAppUserId')).toBe('user-one');
    expect(initial.searchParams.get('expectedExternalWorkspaceId')).toBe('space-one');

    setHostedSubscriptionAccount({ ...maxAccount, activeWorkspace: null });
    const blocked = new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true });
    await act(async () => { link.dispatchEvent(blocked); });
    expect(blocked.defaultPrevented).toBe(true);
    expect(checkout.mock.calls.every(([, options]) => !options.persistAuthContext)).toBe(true);

    setHostedSubscriptionAccount({
      ...maxAccount, appUserId: 'user-two', billingInterval: 'year', activeWorkspace: { externalWorkspaceId: 'space-two' },
    });
    let clicked = '';
    document.addEventListener('click', () => { clicked = link.href; }, { once: true });
    link.addEventListener('click', event => event.preventDefault(), { once: true });
    await act(async () => { link.click(); });
    const params = new URL(clicked).searchParams;
    expect(checkout.mock.calls.filter(([, options]) => options.persistAuthContext)).toHaveLength(1);
    expect(params.get('od_entry_id')).toBe(initial.searchParams.get('od_entry_id'));
    expect(params.get('requireAuth')).toBe('1');
    expect(params.get('expectedAppUserId')).toBe('user-two');
    expect(params.get('expectedExternalWorkspaceId')).toBe('space-two');
    for (const key of ['plan', 'plan_id']) expect(params.get(key)).toBe('ultra');
    for (const key of ['interval', 'billing_interval', 'billing_cycle']) expect(params.get(key)).toBe('yearly');
  });

  it('keeps both entries pending for partial React identity and neutral for unavailable billing despite a cached Max offer', async () => {
    vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
    setHostedSubscriptionAccount(maxAccount);
    accountMock.current = { state: 'signed-in', plan: 'max', appUserId: 'live', consoleUrl: '' };
    const render = () => root.render(<I18nProvider initialLocale="en">
      <PricingEntry trackingPage="explore" />
      <MonetizationGateModal />
    </I18nProvider>);
    await act(async () => {
      openMonetizationGate({ kind: 'concurrency', recommendedPlan: 'ultra', billingCycle: 'yearly' });
      render();
    });
    const entries = () => document.querySelectorAll<HTMLAnchorElement>('a[data-layout="header"], [data-testid="monetization-gate-cta"]');
    expect(entries()).toHaveLength(0);
    accountMock.current = {
      ...accountMock.current, billingUnavailable: true,
      activeWorkspace: { externalWorkspaceId: 'space-live', id: 'live', name: 'Live', slug: 'live', role: 'owner' },
    };
    await act(async () => { render(); });
    expect(entries()).toHaveLength(2);
    for (const link of entries()) {
      const params = new URL(link.href).searchParams;
      expect(link.textContent).toBe('View plans');
      expect(params.get('expectedAppUserId')).toBe('live');
      expect(params.get('expectedExternalWorkspaceId')).toBe('space-live');
      for (const key of ['plan', 'plan_id', 'interval', 'billing_interval', 'billing_cycle', 'od_campaign_id']) expect(params.has(key)).toBe(false);
    }

    accountMock.current = { ...accountMock.current, billingUnavailable: false, billingInterval: 'month' };
    await act(async () => { render(); });
    const header = container.querySelector<HTMLAnchorElement>('a[data-layout="header"]')!;
    const gate = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
    expect(new URL(header.href).searchParams.get('billing_cycle')).toBe('monthly');
    expect(new URL(gate.href).searchParams.get('billing_cycle')).toBe('yearly');
  });

  it.each(['admin', 'editor', 'viewer'] as const)(
    'hides self-serve CTA & campaign promo and shows workspace owner notice in MonetizationGateModal for team %s across all gate kinds',
    async (role) => {
      accountMock.current = {
        state: 'signed-in',
        appUserId: 'usr_billing',
        plan: 'free',
        balance: '0.00',
        activeWorkspace: { externalWorkspaceId: 'ws_billing', id: 'ws-team', slug: 'acme', name: 'Acme Design Team', role, workspaceType: 'team' },
      };
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="zh-CN">
            <MonetizationGateModal />
          </I18nProvider>,
        );
      });

      const cases: MonetizationGateRequest[] = [
        { kind: 'balance', reason: 'insufficient_balance', studioId: 'game' },
        { kind: 'balance', reason: 'billing_past_due', studioId: 'game', onRecovered: vi.fn() },
        { kind: 'plan', reason: 'plan_not_included', studioId: 'game' },
        { kind: 'concurrency', reason: 'concurrency_limit', activeCount: 2, limitCount: 2, studioId: 'game' },
        { kind: 'resolution', reason: 'high_resolution', resolutionLabel: '4K', studioId: 'design' },
      ];

      for (const req of cases) {
        await act(async () => { openMonetizationGate(req); });
        expect(document.querySelector('[data-testid="monetization-gate-cta"]')).toBeNull();
        expect(document.querySelector('[data-testid="monetization-gate-promo"]')).toBeNull();
        expect(document.querySelector('[data-testid="monetization-gate-billing-continue"]')).toBeNull();
        const notice = document.querySelector('[data-testid="monetization-gate-contact-owner"]');
        expect(notice).not.toBeNull();
        expect(notice?.textContent).toContain('Acme Design Team');
        expect(document.querySelector('.om-mg-secondary')?.textContent).toBe('关闭');
        await act(async () => { closeMonetizationGate(); });
      }
    },
  );

  it.each([
    ['team owner', { id: 'ws-team', slug: 'acme', name: 'Acme Design Team', role: 'owner' as const, workspaceType: 'team' as const }],
    ['personal free', { id: 'ws-personal', slug: 'personal', name: 'Personal', role: 'owner' as const, workspaceType: 'personal' as const }],
  ])('keeps MonetizationGateModal CTA and localized zh-CN 4 折 badge for %s', async (_label, activeWorkspace) => {
    accountMock.current = {
      state: 'signed-in',
      appUserId: 'usr_billing',
      plan: 'free',
      balance: '0.00',
      activeWorkspace: { ...activeWorkspace, externalWorkspaceId: 'ws_billing' },
    };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <MonetizationGateModal />
        </I18nProvider>,
      );
    });
    await act(async () => { openMonetizationGate({ kind: 'balance', reason: 'insufficient_balance', studioId: 'game' }); });

    expect(document.querySelector('[data-testid="monetization-gate-cta"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="monetization-gate-contact-owner"]')).toBeNull();
    const badge = document.querySelector('.om-mg-promo-badge');
    expect(badge?.textContent).toBe('4 折');
    expect(badge?.textContent).not.toBe('-60%');
  });

  it('hides topbar PricingEntry for team non-owner while rendering it for team owner and personal free', async () => {
    accountMock.current = {
      state: 'signed-in',
      appUserId: 'usr_billing',
      plan: 'free',
      activeWorkspace: { externalWorkspaceId: 'ws_billing', id: 'ws-team', slug: 'acme', name: 'Acme Design Team', role: 'editor', workspaceType: 'team' },
    };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <PricingEntry trackingPage="explore" />
        </I18nProvider>,
      );
    });
    expect(container.querySelector('a')).toBeNull();

    accountMock.current = {
      state: 'signed-in',
      appUserId: 'usr_billing',
      plan: 'free',
      activeWorkspace: { externalWorkspaceId: 'ws_billing', id: 'ws-personal', slug: 'personal', name: 'Personal', role: 'owner', workspaceType: 'personal' },
    };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <PricingEntry trackingPage="explore" />
        </I18nProvider>,
      );
    });
    expect(container.querySelector('a')).not.toBeNull();
    expect(container.textContent).toContain('4 折');
  });

  it('routes useDramaAdModels locked model gate to MonetizationGateModal instead of AMR Plans for team non-owner', async () => {
    const openPlansSpy = vi.spyOn(upgradeRouting, 'openPlansDialogWith').mockResolvedValue(undefined);
    const lockedModel = {
      id: 'account:seedream-5-5',
      modelId: 'seedream-5-5',
      label: 'Seedream 5.5',
      provider: 'account',
      modality: 'image' as const,
      source: 'builtin' as const,
    };

    let triggerGate: ((model: typeof lockedModel, modality: 'image' | 'video') => void) | null = null;
    function Harness() {
      const models = useDramaAdModels(true, undefined, []);
      triggerGate = models.openLockedModelGate;
      return null;
    }

    accountMock.current = {
      state: 'signed-in',
      plan: 'free',
      activeWorkspace: { id: 'ws-team', slug: 'acme', name: 'Acme Design Team', role: 'editor', workspaceType: 'team' },
    };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <Harness />
        </I18nProvider>,
      );
    });

    await act(async () => { triggerGate?.(lockedModel, 'image'); });
    expect(openPlansSpy).not.toHaveBeenCalled();
    expect(getMonetizationGateSnapshot()).toMatchObject({ kind: 'plan', studioId: 'motion', modality: 'image' });

    closeMonetizationGate();
    accountMock.current = {
      state: 'signed-in',
      plan: 'free',
      activeWorkspace: { id: 'ws-personal', slug: 'personal', name: 'Personal', role: 'owner', workspaceType: 'personal' },
    };
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <Harness />
        </I18nProvider>,
      );
    });

    await act(async () => { triggerGate?.(lockedModel, 'image'); });
    expect(openPlansSpy).toHaveBeenCalledTimes(1);
    expect(getMonetizationGateSnapshot()).toBeNull();
  });
});
