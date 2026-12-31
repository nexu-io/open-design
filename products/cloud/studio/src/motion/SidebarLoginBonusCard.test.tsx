// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { V2RouteContext } from '../router/V2RouteContext';
import { ImageMegaMenu } from './ImageMegaMenu';
import { setHostedSubscriptionAccount } from './accountOffer';
import { startSignupGrantLogin } from './accountLogin';
import {
  SidebarLoginBonusCard,
  resetSignupGrantActiveCardDismissal,
  useIsActiveSignupGrantCardVisible,
} from './SidebarLoginBonusCard';
import type { CloudAccountSummary } from './cloudAccountTypes';
import { useSignupGrantOffer } from './useSignupGrantOffer';

const accountMock = vi.hoisted(() => ({
  account: { state: 'signed-out' } as Record<string, unknown>,
  reportEntitlementGateView: vi.fn(),
  reportEntitlementGateClick: vi.fn(),
  trackV2ElementViewedWithEntryId: vi.fn((props: { entry_id?: string }) => ({ status: 'queued' as const, entryId: props.entry_id })),
  trackV2ElementClicked: vi.fn(),
}));

vi.mock('./AccountSettings', () => ({ useAccountSummary: () => ({ account: accountMock.account }) }));
vi.mock('./entitlementModalBus', () => ({ useCloudWebMode: () => true, isCloudWebMode: () => true }));
vi.mock('./useSignupGrantOffer', () => ({ useSignupGrantOffer: vi.fn() }));
vi.mock('./pageTracking', () => ({
  reportEntitlementGateView: accountMock.reportEntitlementGateView,
  reportEntitlementGateClick: accountMock.reportEntitlementGateClick,
}));
vi.mock('./trackingV2', () => ({
  trackV2ElementViewedWithEntryId: accountMock.trackV2ElementViewedWithEntryId,
  trackV2ElementClicked: accountMock.trackV2ElementClicked,
}));
vi.mock('./accountLogin', () => ({ startSignupGrantLogin: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  setHostedSubscriptionAccount(null);
  accountMock.account = { state: 'signed-out' };
  resetSignupGrantActiveCardDismissal();
});

it('waits for higher-priority prompts and only names configured image families', () => {
  vi.useFakeTimers();
  const host = document.createElement('div');
  const root = createRoot(host);
  const render = (settled: boolean, ids: string[], guest = true, enabled = true) => {
    vi.mocked(useSignupGrantOffer).mockReturnValue({
      enabled, defaultImageModelId: ids[0] ?? null,
      models: ids.map(modelId => ({ publicModelId: modelId, modelId, requestKind: 'image_generations' })),
    });
    act(() => root.render(<I18nProvider initialLocale="en">
      <SidebarLoginBonusCard guest={guest} oneTapSettled={settled} page="explore" />
    </I18nProvider>));
  };
  const ids = ['gpt-image-2.6-flare', 'gpt-image-2.6-sunburst', 'seedream-5.5'];
  try {
    render(false, ids);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(host.textContent).toBe('');
    render(true, ids);
    expect(host.textContent).toContain('Supports GPT Image 2.6 / Seedream');
    render(false, ids);
    expect(host.textContent).toBe('');
    render(true, ['seedream-5.0-flash']);
    expect(host.textContent).toContain('Supports Seedream');
    expect(host.textContent).not.toContain('GPT Image');
    render(true, ['another-model']);
    expect(host.textContent).not.toContain('Supports');
    expect(host.textContent).toContain('Go to sign in');
    render(true, ids, true, false);
    expect(host.textContent).toBe('');
    render(true, ids, false);
    expect(host.textContent).toBe('');
  } finally {
    act(() => root.unmount());
  }
});

it('renders the floating login bonus card without a close icon', () => {
  vi.useFakeTimers();
  const host = document.createElement('div');
  const root = createRoot(host);
  vi.mocked(useSignupGrantOffer).mockReturnValue({
    enabled: true, defaultImageModelId: 'image',
    models: [{ publicModelId: 'image', modelId: 'seedream-5.5', requestKind: 'image_generations' }],
  });
  try {
    act(() => root.render(<I18nProvider initialLocale="en">
      <SidebarLoginBonusCard guest oneTapSettled page="explore" />
    </I18nProvider>));
    act(() => { vi.advanceTimersByTime(3000); });
    expect(host.querySelector('[data-testid="sidebar-login-bonus-card"]')).not.toBeNull();
    expect(host.querySelector('button[aria-label="Dismiss"]')).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});

it('uses only configured models in the guest image menu and removes the entry when disabled', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const render = (enabled: boolean) => {
    vi.mocked(useSignupGrantOffer).mockReturnValue({
      enabled, defaultImageModelId: 'seedream-5.5',
      models: [{ publicModelId: 'seedream-5.5', modelId: 'seedream-5.5', requestKind: 'image_generations' }],
    });
    act(() => root.render(<I18nProvider initialLocale="en">
      <ImageMegaMenu destination={null} onNavigate={vi.fn()} />
    </I18nProvider>));
  };
  try {
    render(true);
    const banner = host.querySelector('.om-image-mega-bonus')!;
    expect(banner.textContent).toContain('Supports Seedream');
    expect(banner.textContent).not.toContain('GPT Image');
    expect(host.querySelectorAll('[data-tone="free"]')).toHaveLength(1);
    act(() => banner.querySelector('button')!.click());
    expect(startSignupGrantLogin).toHaveBeenCalledExactlyOnceWith('header_signin', 'explore');
    render(false);
    expect(host.querySelector('.om-image-mega-bonus')).toBeNull();
    expect(host.querySelector('[data-tone="free"]')).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});

it('uses shared campaign materials for both guest sign-in surfaces', () => {
  for (const [file, material] of [
    ['./SidebarLoginBonusCard.module.css', 'card'],
    ['./signupGrant.css', 'compact'],
  ]) {
    const css = readFileSync(resolve(import.meta.dirname, file), 'utf8');
    for (const token of [`${material}-background`, `${material}-box-shadow`, 'action', 'action-hover', 'action-active', 'focus-ring']) {
      expect(css).toContain(`var(--motion-campaign-${token})`);
    }
  }
});

it('uses shared campaign materials for the subscription bonus strip and its interaction states', () => {
  const css = readFileSync(resolve(import.meta.dirname, 'signupGrant.css'), 'utf8');
  const materials = readFileSync(resolve(import.meta.dirname, '../../../packages/design-system/material.css'), 'utf8');
  const strip = css.match(/[^{}]*\.om-account-bonus-[^{}]+\{[^}]*\}/g)?.join('\n') ?? '';
  expect(strip).not.toMatch(/gradient\(|color-mix\(|data-theme/);
  for (const role of ['background', 'hover-background', 'focus-shadow', 'accent']) {
    const token = `--motion-campaign-strip-${role}`;
    expect(materials).toContain(`${token}:`);
    expect(strip).toContain(`var(${token})`);
  }
});

it('renders post-login signup grant activation card for Free users with active grant, navigates to image studio, and dismisses for 24h', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-22T08:00:00Z'));
  const onActivate = vi.fn();
  const host = document.createElement('div');
  let root = createRoot(host);
  accountMock.account = {
    state: 'signed-in',
    plan: 'free',
    billingUnavailable: false,
    signupGrantUsage: {
      enabled: true,
      status: 'active',
      balanceUsd: '0.1',
      expiresAt: '2026-12-25T08:00:00Z',
      defaultImageModelId: 'seedream-5.5',
      models: [{ publicModelId: 'seedream-5.5', modelId: 'seedream-5.5', requestKind: 'image_generations' }],
    },
  };
  try {
    act(() => root.render(<I18nProvider initialLocale="en">
      <SidebarLoginBonusCard guest={false} oneTapSettled page="explore" onActivateFreeImage={onActivate} />
    </I18nProvider>));
    const card = host.querySelector('[data-testid="sidebar-signup-grant-active-card"]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain('Free AI image trial ready');
    expect(card?.textContent).toContain('Supports Seedream · $0.10 left');
    expect(card?.textContent).toContain('3d left');
    expect(card?.querySelector('[data-testid="signup-grant-balance"]')?.textContent).toBe('$0.10 left');
    expect(card?.querySelector('[data-testid="signup-grant-expiry"]')?.textContent).toBe('3d left');
    expect(accountMock.reportEntitlementGateView).toHaveBeenCalledWith(
      'explore',
      'sidebar_grant_activate_card',
      expect.objectContaining({ studio_id: 'design', modality: 'image' }),
    );
    expect(accountMock.trackV2ElementViewedWithEntryId).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'entitlement_gate', element: 'activate_trial', hook_id: 'free_limit_gate' }),
      expect.objectContaining({ studio: 'design' }),
    );

    const cta = Array.from(card!.querySelectorAll('button')).find(btn => /Try free image/i.test(btn.textContent ?? ''));
    expect(cta).toBeTruthy();
    expect(cta?.getAttribute('data-sidebar-upgrade-control')).toBe('true');
    act(() => cta!.click());
    expect(onActivate).toHaveBeenCalledWith('seedream-5.5');
    expect(accountMock.reportEntitlementGateClick).toHaveBeenCalledWith(
      'explore',
      'open_studio',
      'sidebar_grant_activate_card',
      expect.objectContaining({ studio_id: 'design', modality: 'image' }),
    );
    expect(accountMock.reportEntitlementGateClick).not.toHaveBeenCalledWith(
      expect.anything(),
      'open_pricing',
      expect.anything(),
      expect.anything(),
    );
    expect(accountMock.trackV2ElementClicked).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'entitlement_gate', element: 'activate_trial', option_value: 'sidebar_grant_activate_card' }),
      { studio: 'design' },
    );

    const dismiss = card!.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]');
    expect(dismiss).not.toBeNull();
    act(() => dismiss!.click());
    expect(host.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).toBeNull();

    // Remains hidden within 24h after remount
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(<I18nProvider initialLocale="en">
      <SidebarLoginBonusCard guest={false} oneTapSettled page="explore" onActivateFreeImage={onActivate} />
    </I18nProvider>));
    expect(host.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).toBeNull();

    // Reappears after 24h TTL expires
    vi.advanceTimersByTime(24 * 60 * 60 * 1000 + 1000);
    act(() => root.unmount());
    root = createRoot(host);
    act(() => root.render(<I18nProvider initialLocale="en">
      <SidebarLoginBonusCard guest={false} oneTapSettled page="explore" onActivateFreeImage={onActivate} />
    </I18nProvider>));
    expect(host.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).not.toBeNull();
  } finally {
    act(() => root.unmount());
  }
});

it('hides post-login signup grant activation card for Plus accounts or exhausted grant balance', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    accountMock.account = {
      state: 'signed-in',
      plan: 'plus',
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
    act(() => root.render(<I18nProvider initialLocale="en">
      <SidebarLoginBonusCard guest={false} oneTapSettled page="explore" />
    </I18nProvider>));
    expect(host.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).toBeNull();

    accountMock.account = {
      state: 'signed-in',
      plan: 'free',
      billingUnavailable: false,
      signupGrantUsage: {
        enabled: true,
        status: 'active',
        balanceUsd: '0.00',
        expiresAt: null,
        defaultImageModelId: null,
        models: [],
      },
    };
    act(() => root.render(<I18nProvider initialLocale="en">
      <SidebarLoginBonusCard guest={false} oneTapSettled page="explore" />
    </I18nProvider>));
    expect(host.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});

it('renders dynamic expiry countdown in days (>=24h) and hours (<24h) with nowrap styling', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-22T08:00:00Z'));
  const css = readFileSync(resolve(import.meta.dirname, './SidebarLoginBonusCard.module.css'), 'utf8');
  expect(css).toMatch(/\.nowrap\s*\{[^}]*white-space:\s*nowrap/);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    accountMock.account = {
      state: 'signed-in',
      plan: 'free',
      billingUnavailable: false,
      signupGrantUsage: {
        enabled: true,
        status: 'active',
        balanceUsd: '0.1',
        expiresAt: '2026-12-25T08:00:00Z',
        defaultImageModelId: 'seedream-5.5',
        models: [{ publicModelId: 'seedream-5.5', modelId: 'seedream-5.5', requestKind: 'image_generations' }],
      },
    };
    act(() => root.render(<I18nProvider key="zh" initialLocale="zh-CN">
      <SidebarLoginBonusCard guest={false} oneTapSettled page="explore" />
    </I18nProvider>));
    expect(host.querySelector('[data-testid="signup-grant-balance"]')?.textContent).toBe('剩余 $0.10');
    expect(host.querySelector('[data-testid="signup-grant-expiry"]')?.textContent).toBe('剩 3 天');

    accountMock.account = {
      ...accountMock.account,
      signupGrantUsage: {
        ...(accountMock.account.signupGrantUsage as Record<string, unknown>),
        expiresAt: '2026-12-22T13:30:00Z',
      },
    };
    act(() => root.render(<I18nProvider key="en-hours" initialLocale="en">
      <SidebarLoginBonusCard guest={false} oneTapSettled page="explore" />
    </I18nProvider>));
    expect(host.querySelector('[data-testid="signup-grant-expiry"]')?.textContent).toBe('6h left');

    accountMock.account = {
      ...accountMock.account,
      signupGrantUsage: {
        ...(accountMock.account.signupGrantUsage as Record<string, unknown>),
        expiresAt: null,
      },
    };
    act(() => root.render(<I18nProvider key="en-none" initialLocale="en">
      <SidebarLoginBonusCard guest={false} oneTapSettled page="explore" />
    </I18nProvider>));
    expect(host.querySelector('[data-testid="signup-grant-expiry"]')).toBeNull();
  } finally {
    act(() => root.unmount());
  }
});

it('hides active signup grant card when suppressed by an open modal or already on text-to-image studio', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  accountMock.account = {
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
  try {
    // Hidden while campaignModalOpen / popup modal is open
    act(() => root.render(
      <V2RouteContext.Provider value={{ arrival: { arrivalKey: 'explore', page: 'explore', scene: 'gallery', studio: 'none', workType: 'none' }, suppressed: false }}>
        <I18nProvider initialLocale="en">
          <SidebarLoginBonusCard guest={false} oneTapSettled suppressed page="explore" />
        </I18nProvider>
      </V2RouteContext.Provider>,
    ));
    expect(host.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).toBeNull();
    expect(accountMock.trackV2ElementViewedWithEntryId).not.toHaveBeenCalled();

    // Hidden when already on Design text-to-image scene (Free Generate button is already on screen)
    act(() => root.render(
      <V2RouteContext.Provider value={{ arrival: { arrivalKey: 'studio:image', page: 'studio', scene: 'image', studio: 'design', workType: 'design' }, suppressed: false }}>
        <I18nProvider initialLocale="en">
          <SidebarLoginBonusCard guest={false} oneTapSettled suppressed={false} page="creative_studio" />
        </I18nProvider>
      </V2RouteContext.Provider>,
    ));
    expect(host.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).toBeNull();
    expect(accountMock.trackV2ElementViewedWithEntryId).not.toHaveBeenCalled();

    // Renders cleanly once back on Explore with no modal open
    act(() => root.render(
      <V2RouteContext.Provider value={{ arrival: { arrivalKey: 'explore', page: 'explore', scene: 'gallery', studio: 'none', workType: 'none' }, suppressed: false }}>
        <I18nProvider initialLocale="en">
          <SidebarLoginBonusCard guest={false} oneTapSettled suppressed={false} page="explore" />
        </I18nProvider>
      </V2RouteContext.Provider>,
    ));
    expect(host.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).not.toBeNull();
    expect(accountMock.trackV2ElementViewedWithEntryId).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
  }
});

it('emits V2 element_viewed and element_clicked with shared entry_id on guest login bonus card', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  vi.mocked(useSignupGrantOffer).mockReturnValue({
    enabled: true,
    defaultImageModelId: 'seedream-5.5',
    models: [{ publicModelId: 'seedream-5.5', modelId: 'seedream-5.5', requestKind: 'image_generations' }],
  });
  try {
    act(() => root.render(
      <V2RouteContext.Provider value={{ arrival: { arrivalKey: 'explore', page: 'explore', scene: 'gallery', studio: 'none', workType: 'none' }, suppressed: false }}>
        <I18nProvider initialLocale="en">
          <SidebarLoginBonusCard guest oneTapSettled page="explore" />
        </I18nProvider>
      </V2RouteContext.Provider>,
    ));

    expect(accountMock.trackV2ElementViewedWithEntryId).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        page: 'explore',
        scene: 'gallery',
        area: 'entitlement_gate',
        element: 'sign_in',
        hook_id: 'onboarding_signin',
      }),
      { viewKey: 'explore_grant_float_card:explore' },
    );
    const viewedEntryId = (accountMock.trackV2ElementViewedWithEntryId.mock.calls[0]?.[0] as { entry_id?: string })?.entry_id;
    expect(viewedEntryId).toBeTruthy();
    expect(accountMock.reportEntitlementGateView).toHaveBeenCalledExactlyOnceWith(
      'explore',
      'explore_grant_float_card',
      { entry_id: viewedEntryId },
    );

    const cta = host.querySelector<HTMLButtonElement>('[data-testid="sidebar-login-bonus-card"] button');
    expect(cta).not.toBeNull();
    act(() => cta!.click());

    expect(accountMock.trackV2ElementClicked).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        page: 'explore',
        scene: 'gallery',
        area: 'entitlement_gate',
        element: 'sign_in',
        option_value: 'explore_grant_float_card',
        hook_id: 'onboarding_signin',
        entry_id: viewedEntryId,
      }),
    );
    expect(startSignupGrantLogin).toHaveBeenCalledExactlyOnceWith('explore_grant_float_card', 'explore', viewedEntryId);
  } finally {
    act(() => root.unmount());
  }
});

it('suppresses the post-login sidebar grant activation card and visibility hook for Team non-owner members while preserving it for Team owner and personal Free accounts', () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const activeGrant = {
    enabled: true,
    status: 'active' as const,
    balanceUsd: '0.1',
    expiresAt: null,
    defaultImageModelId: 'seedream-5.5',
    models: [{ publicModelId: 'seedream-5.5', modelId: 'seedream-5.5', requestKind: 'image_generations' as const }],
  };

  function VisibilityProbe({ account }: { account: CloudAccountSummary }) {
    const visible = useIsActiveSignupGrantCardVisible(account);
    return <span data-testid="grant-visible">{String(visible)}</span>;
  }

  try {
    for (const role of ['editor', 'admin', 'viewer'] as const) {
      const teamMemberAccount: CloudAccountSummary = {
        state: 'signed-in',
        plan: 'free',
        billingUnavailable: false,
        activeWorkspace: { id: 'ws-team', slug: 'acme', name: 'Acme Team', role, workspaceType: 'team' },
        signupGrantUsage: activeGrant,
      };
      accountMock.account = teamMemberAccount as unknown as Record<string, unknown>;
      act(() => root.render(
        <I18nProvider initialLocale="en">
          <SidebarLoginBonusCard key={role} guest={false} oneTapSettled page="explore" />
          <VisibilityProbe account={teamMemberAccount} />
        </I18nProvider>,
      ));
      expect(host.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).toBeNull();
      expect(host.querySelector('[data-testid="grant-visible"]')?.textContent).toBe('false');
    }
    expect(accountMock.trackV2ElementViewedWithEntryId).not.toHaveBeenCalled();
    expect(accountMock.reportEntitlementGateView).not.toHaveBeenCalled();

    const teamOwnerAccount: CloudAccountSummary = {
      state: 'signed-in',
      plan: 'free',
      billingUnavailable: false,
      activeWorkspace: { id: 'ws-team', slug: 'acme', name: 'Acme Team', role: 'owner', workspaceType: 'team' },
      signupGrantUsage: activeGrant,
    };
    accountMock.account = teamOwnerAccount as unknown as Record<string, unknown>;
    act(() => root.render(
      <I18nProvider initialLocale="en">
        <SidebarLoginBonusCard key="owner" guest={false} oneTapSettled page="explore" />
        <VisibilityProbe account={teamOwnerAccount} />
      </I18nProvider>,
    ));
    expect(host.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="grant-visible"]')?.textContent).toBe('true');

    const personalAccount: CloudAccountSummary = {
      state: 'signed-in',
      plan: 'free',
      billingUnavailable: false,
      activeWorkspace: { id: 'ws-personal', slug: 'me', name: 'Personal', role: 'owner', workspaceType: 'personal' },
      signupGrantUsage: activeGrant,
    };
    accountMock.account = personalAccount as unknown as Record<string, unknown>;
    act(() => root.render(
      <I18nProvider initialLocale="en">
        <SidebarLoginBonusCard key="personal" guest={false} oneTapSettled page="explore" />
        <VisibilityProbe account={personalAccount} />
      </I18nProvider>,
    ));
    expect(host.querySelector('[data-testid="sidebar-signup-grant-active-card"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="grant-visible"]')?.textContent).toBe('true');
  } finally {
    act(() => root.unmount());
  }
});
