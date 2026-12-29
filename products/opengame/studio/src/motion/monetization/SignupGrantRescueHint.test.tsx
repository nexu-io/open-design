// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18n';
import { setHostedSubscriptionAccount } from '../accountOffer';
import { SignupGrantRescueHint } from './SignupGrantRescueHint';

const mocks = vi.hoisted(() => ({
  account: { state: 'signed-out' } as Record<string, unknown>,
  openFreeImageStudio: vi.fn(),
  reportEntitlementGateView: vi.fn(),
  reportEntitlementGateClick: vi.fn(),
  trackV2ElementViewedWithEntryId: vi.fn((props: { entry_id?: string }) => ({
    status: 'queued' as const,
    entryId: props.entry_id,
  })),
  trackV2ElementClicked: vi.fn(),
}));

vi.mock('../AccountSettings', () => ({
  useAccountSummary: () => ({ account: mocks.account }),
}));

vi.mock('../WorkspaceChromeContext', () => ({
  useOptionalWorkspaceChrome: () => ({ openFreeImageStudio: mocks.openFreeImageStudio }),
}));

vi.mock('../pageTracking', () => ({
  reportEntitlementGateView: mocks.reportEntitlementGateView,
  reportEntitlementGateClick: mocks.reportEntitlementGateClick,
}));

vi.mock('../trackingV2', () => ({
  trackV2ElementViewedWithEntryId: mocks.trackV2ElementViewedWithEntryId,
  trackV2ElementClicked: mocks.trackV2ElementClicked,
}));

describe('SignupGrantRescueHint', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    setHostedSubscriptionAccount(null);
    mocks.account = {
      state: 'signed-in',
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
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    setHostedSubscriptionAccount(null);
    await act(async () => { root.unmount(); });
    host.remove();
  });

  it('renders rescue hint for Free users with unused grant and navigates to text-to-image on click', async () => {
    await act(async () => {
      root.render(
        <I18nProvider>
          <SignupGrantRescueHint studioId="super_agent" />
        </I18nProvider>,
      );
    });

    const btn = host.querySelector<HTMLButtonElement>('[data-testid="balance-gate-grant-rescue"]');
    expect(btn).not.toBeNull();
    expect(btn?.textContent).toContain('You still have $0.10 free AI image credit → Try free image');
    expect(mocks.reportEntitlementGateView).toHaveBeenCalledWith(
      'creative_studio',
      'balance_gate_grant_rescue',
      expect.objectContaining({ studio_id: 'super_agent', modality: 'image' }),
    );

    await act(async () => { btn!.click(); });

    expect(mocks.openFreeImageStudio).toHaveBeenCalledWith('seedream-5.5');
    expect(mocks.reportEntitlementGateClick).toHaveBeenCalledWith(
      'creative_studio',
      'open_studio',
      'balance_gate_grant_rescue',
      expect.objectContaining({ studio_id: 'super_agent', modality: 'image' }),
    );
    expect(mocks.reportEntitlementGateClick).not.toHaveBeenCalledWith(
      expect.anything(),
      'open_pricing',
      expect.anything(),
      expect.anything(),
    );
    expect(mocks.trackV2ElementClicked).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'entitlement_gate',
        element: 'activate_trial',
        option_value: 'balance_gate_grant_rescue',
        hook_id: 'insufficient_balance_gate',
      }),
      { studio: 'super_agent' },
    );
  });

  it('stays hidden for Plus subscribers or exhausted grants', async () => {
    mocks.account = {
      state: 'signed-in',
      plan: 'plus',
      billingUnavailable: false,
      signupGrantUsage: {
        enabled: true,
        status: 'active',
        balanceUsd: '0.1',
        expiresAt: null,
        defaultImageModelId: null,
        models: [],
      },
    };
    await act(async () => {
      root.render(
        <I18nProvider>
          <SignupGrantRescueHint />
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-testid="balance-gate-grant-rescue"]')).toBeNull();

    mocks.account = {
      state: 'signed-in',
      plan: 'free',
      billingUnavailable: false,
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
          <SignupGrantRescueHint />
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-testid="balance-gate-grant-rescue"]')).toBeNull();
  });

  it('suppresses the personal grant rescue hint for Team non-owner members while preserving it for Team owner and personal Free accounts', async () => {
    const activeGrant = {
      enabled: true,
      status: 'active',
      balanceUsd: '0.1',
      expiresAt: null,
      defaultImageModelId: 'seedream-5.5',
      models: [{ publicModelId: 'seedream-5.5', modelId: 'seedream-5.5', requestKind: 'image_generations' }],
    };

    for (const role of ['editor', 'admin', 'viewer'] as const) {
      mocks.account = {
        state: 'signed-in',
        plan: 'free',
        billingUnavailable: false,
        activeWorkspace: { id: 'ws-team', slug: 'acme', name: 'Acme Team', role, workspaceType: 'team' },
        signupGrantUsage: activeGrant,
      };
      await act(async () => {
        root.render(
          <I18nProvider>
            <SignupGrantRescueHint key={role} studioId="super_agent" />
          </I18nProvider>,
        );
      });
      expect(host.querySelector('[data-testid="balance-gate-grant-rescue"]')).toBeNull();
    }
    expect(mocks.trackV2ElementViewedWithEntryId).not.toHaveBeenCalled();
    expect(mocks.reportEntitlementGateView).not.toHaveBeenCalled();

    mocks.account = {
      state: 'signed-in',
      plan: 'free',
      billingUnavailable: false,
      activeWorkspace: { id: 'ws-team', slug: 'acme', name: 'Acme Team', role: 'owner', workspaceType: 'team' },
      signupGrantUsage: activeGrant,
    };
    await act(async () => {
      root.render(
        <I18nProvider>
          <SignupGrantRescueHint key="owner" studioId="super_agent" />
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-testid="balance-gate-grant-rescue"]')).not.toBeNull();

    mocks.account = {
      state: 'signed-in',
      plan: 'free',
      billingUnavailable: false,
      activeWorkspace: { id: 'ws-personal', slug: 'me', name: 'Personal', role: 'owner', workspaceType: 'personal' },
      signupGrantUsage: activeGrant,
    };
    await act(async () => {
      root.render(
        <I18nProvider>
          <SignupGrantRescueHint key="personal" studioId="super_agent" />
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-testid="balance-gate-grant-rescue"]')).not.toBeNull();
  });
});
