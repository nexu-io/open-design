// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18n';
import { setHostedSubscriptionAccount } from '../accountOffer';
import {
  CreatorValueUpsellStrip,
  resetCreatorValueUpsellDismissal,
} from './CreatorValueUpsellStrip';

const mocks = vi.hoisted(() => ({
  account: { state: 'signed-in', appUserId: 'free-creator', plan: 'free', billingUnavailable: false } as Record<string, unknown>,
  openPlanGate: vi.fn(),
  reportEntitlementGateView: vi.fn(),
  reportEntitlementGateClick: vi.fn(),
  isTrackingV2Protocol: vi.fn(() => true),
  trackV2ElementViewedWithEntryId: vi.fn((props: { entry_id?: string }) => ({
    status: 'queued' as const,
    entryId: props.entry_id,
  })),
  trackV2ElementClicked: vi.fn(),
}));

vi.mock('../AccountSettings', () => ({
  useAccountSummary: () => ({ account: mocks.account, refresh: vi.fn() }),
}));

vi.mock('./monetizationGateBus', async () => {
  const actual = await vi.importActual<typeof import('./monetizationGateBus')>('./monetizationGateBus');
  return {
    ...actual,
    openPlanGate: mocks.openPlanGate,
  };
});

vi.mock('../pageTracking', () => ({
  reportEntitlementGateView: mocks.reportEntitlementGateView,
  reportEntitlementGateClick: mocks.reportEntitlementGateClick,
}));

vi.mock('../trackingV2', () => ({
  isTrackingV2Protocol: mocks.isTrackingV2Protocol,
  trackV2ElementViewedWithEntryId: mocks.trackV2ElementViewedWithEntryId,
  trackV2ElementClicked: mocks.trackV2ElementClicked,
}));

describe('CreatorValueUpsellStrip', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    setHostedSubscriptionAccount(null);
    resetCreatorValueUpsellDismissal();
    mocks.account = { state: 'signed-in', appUserId: 'free-creator', plan: 'free', billingUnavailable: false };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    setHostedSubscriptionAccount(null);
    await act(async () => { root.unmount(); });
    host.remove();
  });

  it('renders All Projects creator bar for Free/Go, triggers Plus gate, and dismisses for 7 days per account', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T10:00:00Z'));
    try {
      await act(async () => {
        root.render(
          <I18nProvider>
            <CreatorValueUpsellStrip studioId="motion" pageName="projects" />
          </I18nProvider>,
        );
      });

      const bar = host.querySelector('[data-testid="creator-upsell-my-works"]');
      expect(bar).not.toBeNull();
      expect(bar?.textContent).toContain('Upgrade to Plus for hosted AI image, video & audio');
      expect(mocks.reportEntitlementGateView).toHaveBeenCalledWith(
        'projects',
        'my_works_deliverable_upgrade',
        expect.objectContaining({ studio_id: 'motion', modality: 'all' }),
      );
      expect(mocks.trackV2ElementViewedWithEntryId).toHaveBeenCalledWith(
        expect.objectContaining({
          area: 'entitlement_gate',
          element: 'my_works_deliverable_upgrade',
          hook_id: 'artifact_upgrade',
        }),
        expect.objectContaining({ studio: 'motion' }),
      );

      const cta = Array.from(bar!.querySelectorAll('button')).find(b => /Upgrade to Plus/i.test(b.textContent ?? ''));
      expect(cta).toBeTruthy();
      await act(async () => { cta!.click(); });
      expect(mocks.openPlanGate).toHaveBeenCalledWith(
        expect.objectContaining({
          hookId: 'my_works_deliverable_upgrade',
          studioId: 'motion',
          subGate: 'my_works_deliverable',
          requiredPlan: 'plus',
          recommendedPlan: 'plus',
        }),
      );

      const dismiss = bar!.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]');
      expect(dismiss).not.toBeNull();
      await act(async () => { dismiss!.click(); });
      expect(host.querySelector('[data-testid="creator-upsell-my-works"]')).toBeNull();
      expect(mocks.trackV2ElementClicked).toHaveBeenCalledWith(
        expect.objectContaining({
          area: 'entitlement_gate',
          element: 'dismiss',
          option_value: 'my_works_deliverable_upgrade',
          hook_id: 'artifact_upgrade',
        }),
        { studio: 'motion' },
      );

      // Still dismissed within 7 days for the same user
      await act(async () => { root.unmount(); });
      root = createRoot(host);
      await act(async () => {
        root.render(
          <I18nProvider>
            <CreatorValueUpsellStrip studioId="motion" pageName="projects" />
          </I18nProvider>,
        );
      });
      expect(host.querySelector('[data-testid="creator-upsell-my-works"]')).toBeNull();

      // Reappears after 7 days
      vi.advanceTimersByTime(7 * 24 * 60 * 60 * 1000 + 1000);
      await act(async () => { root.unmount(); });
      root = createRoot(host);
      await act(async () => {
        root.render(
          <I18nProvider>
            <CreatorValueUpsellStrip studioId="motion" pageName="projects" />
          </I18nProvider>,
        );
      });
      expect(host.querySelector('[data-testid="creator-upsell-my-works"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('hides while Free user still has an active $0.1 signup grant, and renders once exhausted', async () => {
    mocks.account = {
      state: 'signed-in',
      appUserId: 'free-with-grant',
      plan: 'free',
      billingUnavailable: false,
      signupGrantUsage: {
        enabled: true,
        status: 'active',
        balanceUsd: '0.1',
        expiresAt: null,
        defaultImageModelId: 'seedream-5.5',
        models: [{ publicModelId: 'seedream-5.5', modelId: 'seedream-5.5', requestKind: 'image_generations' }],
      },
    };
    await act(async () => {
      root.render(
        <I18nProvider>
          <CreatorValueUpsellStrip studioId="motion" pageName="projects" />
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-testid="creator-upsell-my-works"]')).toBeNull();
    expect(mocks.trackV2ElementViewedWithEntryId).not.toHaveBeenCalled();

    mocks.account = {
      ...mocks.account,
      signupGrantUsage: {
        enabled: true,
        status: 'exhausted',
        balanceUsd: '0.00',
        expiresAt: null,
        defaultImageModelId: null,
        models: [],
      },
    };
    await act(async () => {
      root.render(
        <I18nProvider>
          <CreatorValueUpsellStrip key="exhausted" studioId="motion" pageName="projects" />
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-testid="creator-upsell-my-works"]')).not.toBeNull();
  });

  it.each(['plus', 'pro', 'max', 'ultra'] as const)('hides for %s subscribers', async plan => {
    mocks.account = { state: 'signed-in', appUserId: `paid-${plan}`, plan, billingUnavailable: false };
    await act(async () => {
      root.render(
        <I18nProvider>
          <CreatorValueUpsellStrip studioId="motion" pageName="projects" />
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-testid="creator-upsell-my-works"]')).toBeNull();
    expect(mocks.trackV2ElementViewedWithEntryId).not.toHaveBeenCalled();
  });

  it('suppresses the upsell bar for Team non-owner members while preserving it for Team owner and personal Free accounts', async () => {
    for (const role of ['editor', 'admin', 'viewer'] as const) {
      mocks.account = {
        state: 'signed-in',
        appUserId: `team-${role}`,
        plan: 'free',
        billingUnavailable: false,
        activeWorkspace: { id: 'ws-team', slug: 'acme', name: 'Acme Team', role, workspaceType: 'team' },
      };
      await act(async () => {
        root.render(
          <I18nProvider>
            <CreatorValueUpsellStrip key={role} studioId="motion" pageName="projects" />
          </I18nProvider>,
        );
      });
      expect(host.querySelector('[data-testid="creator-upsell-my-works"]')).toBeNull();
    }
    expect(mocks.trackV2ElementViewedWithEntryId).not.toHaveBeenCalled();
    expect(mocks.reportEntitlementGateView).not.toHaveBeenCalled();

    mocks.account = {
      state: 'signed-in',
      appUserId: 'team-owner',
      plan: 'free',
      billingUnavailable: false,
      activeWorkspace: { id: 'ws-team', slug: 'acme', name: 'Acme Team', role: 'owner', workspaceType: 'team' },
    };
    await act(async () => {
      root.render(
        <I18nProvider>
          <CreatorValueUpsellStrip key="owner" studioId="motion" pageName="projects" />
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-testid="creator-upsell-my-works"]')).not.toBeNull();

    mocks.account = {
      state: 'signed-in',
      appUserId: 'personal-free',
      plan: 'free',
      billingUnavailable: false,
      activeWorkspace: { id: 'ws-personal', slug: 'me', name: 'Personal', role: 'owner', workspaceType: 'personal' },
    };
    await act(async () => {
      root.render(
        <I18nProvider>
          <CreatorValueUpsellStrip key="personal" studioId="motion" pageName="projects" />
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-testid="creator-upsell-my-works"]')).not.toBeNull();
  });
});
