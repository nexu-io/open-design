// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { AccountSummary } from '../../../shared/provider-directory';
import { I18nProvider, type Locale } from '../i18n/I18n';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { resetAccountSummaryCacheForTest } from './AccountSettings';
import { AccountSettings } from './AccountSettingsPanel';
import {
  clearActiveTemplateAttribution,
  peekPendingAttribution,
  readActiveTemplateAttribution,
  rememberActiveTemplateAttribution,
} from './entitlementAttribution';
import { trackMotion } from './tracking';
import { peekUpgradeIntent, resetUpgradeIntent, resumeUpgradeIntent } from './upgradeIntent';

const hooks = vi.hoisted(() => ({ account: undefined as unknown, request: vi.fn() }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: hooks.request }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued'), isBrowserTrackingSuppressed: vi.fn(() => true) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const activation = 'https://open-design.ai/activate?code=TEST-123';
const uuid = /^[0-9a-f-]{36}$/;
let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

async function open(account: Partial<AccountSummary>, locale: Locale = 'en', section: 'account' | 'subscription' = 'account') {
  if (root) {
    act(() => root!.unmount());
    root = undefined;
  }
  hooks.account = { consoleUrl: 'https://open-design.ai/cloud', ...account };
  hooks.request.mockImplementation(async () => hooks.account);
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(<I18nProvider initialLocale={locale}><AccountSettings subscription={section === 'subscription'} openProviders={() => {}} /></I18nProvider>));
  return container;
}

it('handles /account MCP 402 and plan-upgrade landing params by preserving attribution and triggering recovery CTAs', async () => {
  const originalUrl = window.location.href;
  try {
    resetUpgradeIntent();
    // Pre-seed stale template attribution in the same tab to verify MCP landing clears it and never contaminates handoff URLs.
    rememberActiveTemplateAttribution({ gameId: 'stale-game', templateId: 'stale-tpl', hubId: 'stale-hub' });
    // 1. Signed-out visitor landing from MCP 402 balance error.
    window.history.replaceState(
      null,
      '',
      '/account?hook_id=mcp_balance_low&od_origin=opengame&od_placement_id=local_app__mcp__all__media__mcp_402',
    );
    const guestPage = await open({ state: 'signed-out' }, 'en', 'account');
    const guestBanner = guestPage.querySelector<HTMLElement>('[data-testid="mcp-upgrade-handoff-banner"]');
    expect(guestBanner).not.toBeNull();
    expect(guestBanner?.getAttribute('data-mcp-hook')).toBe('mcp_balance_low');
    expect(guestBanner?.getAttribute('data-placement-id')).toBe('local_app__mcp__all__media__mcp_402');
    expect(readActiveTemplateAttribution()).toBeNull();
    expect(trackMotion).toHaveBeenCalledWith('surface_view', expect.objectContaining({ page_name: 'settings', area: 'entitlement_gate', hook_id: 'mcp_balance_low', studio_id: 'mcp' }));
    expect(peekPendingAttribution('sign_in')).toMatchObject({ hookId: 'mcp_balance_low', placementId: 'local_app__mcp__all__media__mcp_402' });
    expect(peekPendingAttribution('subscription')).toMatchObject({ hookId: 'mcp_balance_low', placementId: 'local_app__mcp__all__media__mcp_402' });

    hooks.account = { state: 'authorizing', authorizationUrl: activation };
    await act(async () => guestBanner!.querySelector<HTMLButtonElement>('button')!.click());
    expect(trackMotion).toHaveBeenCalledWith('ui_click', expect.objectContaining({ page_name: 'settings', area: 'entitlement_gate', element: 'start_sign_in', hook_id: 'mcp_balance_low', studio_id: 'mcp' }));
    expect(hooks.request).toHaveBeenCalledWith('settings/account/login', 'POST', {
      hookId: 'mcp_balance_low', entryId: expect.stringMatching(uuid), studioId: 'mcp', modality: 'all', placementId: 'local_app__mcp__all__media__mcp_402',
    });
    expect(peekUpgradeIntent()).toMatchObject({
      reason: 'upgrade_sign_in_retry',
      attribution: { hookId: 'mcp_balance_low', placementId: 'local_app__mcp__all__media__mcp_402', billing: 'recharge' },
    });

    // 1b. Resuming the saved guest MCP 402 intent after sign-in forwards billing=recharge to local subscription POST.
    hooks.request.mockImplementation(async (route: string) => {
      if (route === 'settings/account') return { state: 'signed-in', plan: 'plus', balance: '0.00', consoleUrl: 'https://open-design.ai/cloud' };
      if (route === 'settings/account/subscription') return { url: 'https://open-design.ai/cloud/dashboard?billing=recharge', opened: true };
      return hooks.account;
    });
    expect(await resumeUpgradeIntent()).toBe(true);
    expect(hooks.request).toHaveBeenCalledWith('settings/account/subscription', 'POST', {
      hookId: 'mcp_balance_low',
      entryId: expect.stringMatching(uuid),
      studioId: 'mcp',
      modality: 'all',
      placementId: 'local_app__mcp__all__media__mcp_402',
      billing: 'recharge',
    });

    // 2. Signed-in visitor landing from MCP plan-gate error triggers attributed subscription upgrade (billing=plan) & view/click tracking.
    resetUpgradeIntent(); hooks.request.mockClear(); vi.mocked(trackMotion).mockClear();
    rememberActiveTemplateAttribution({ templateId: 'stale-motion-tpl' });
    window.history.replaceState(null, '', '/account?hook_id=mcp_plan_upgrade&od_origin=opengame&od_placement_id=local_app__mcp__all__media__mcp_plan_gate');
    const signedInPage = await open({ state: 'signed-in', plan: 'free', balance: '0.00' }, 'en', 'account');
    const signedInBanner = signedInPage.querySelector<HTMLElement>('[data-testid="mcp-upgrade-handoff-banner"]');
    expect(signedInBanner).not.toBeNull();
    expect(signedInBanner?.getAttribute('data-mcp-hook')).toBe('mcp_plan_upgrade');
    expect(signedInBanner?.textContent).toContain('Plus or above');
    expect(signedInBanner?.textContent).not.toContain('Go Plus');
    expect(readActiveTemplateAttribution()).toBeNull();
    expect(trackMotion).toHaveBeenCalledWith('surface_view', expect.objectContaining({ page_name: 'settings', area: 'entitlement_gate', hook_id: 'mcp_plan_upgrade', studio_id: 'mcp' }));

    hooks.request.mockImplementation(async (route: string) => route === 'settings/account/subscription' ? { opened: true } : hooks.account);
    await act(async () => signedInBanner!.querySelector<HTMLButtonElement>('button')!.click());
    expect(trackMotion).toHaveBeenCalledWith('ui_click', expect.objectContaining({ page_name: 'settings', area: 'entitlement_gate', element: 'open_pricing', hook_id: 'mcp_plan_upgrade', studio_id: 'mcp' }));
    expect(hooks.request).toHaveBeenCalledWith('settings/account/subscription', 'POST', {
      hookId: 'mcp_plan_upgrade',
      entryId: expect.stringMatching(uuid),
      studioId: 'mcp',
      modality: 'all',
      placementId: 'local_app__mcp__all__media__mcp_plan_gate',
      billing: 'plan',
    });

    // 3. Signed-in visitor landing from MCP 402 balance-low preserves billing=recharge in local mode without stale template IDs.
    resetUpgradeIntent(); hooks.request.mockClear(); vi.mocked(trackMotion).mockClear();
    rememberActiveTemplateAttribution({ gameId: 'stale-game-2', hubId: 'stale-hub-2' });
    window.history.replaceState(null, '', '/account?hook_id=mcp_balance_low&od_origin=opengame&od_placement_id=local_app__mcp__all__media__mcp_402');
    const rechargeLocalPage = await open({ state: 'signed-in', plan: 'plus', balance: '0.00' }, 'en', 'account');
    const rechargeLocalBanner = rechargeLocalPage.querySelector<HTMLElement>('[data-testid="mcp-upgrade-handoff-banner"]');
    expect(rechargeLocalBanner).not.toBeNull();
    expect(readActiveTemplateAttribution()).toBeNull();
    hooks.request.mockImplementation(async (route: string) => route === 'settings/account/subscription' ? { opened: true } : hooks.account);
    await act(async () => rechargeLocalBanner!.querySelector<HTMLButtonElement>('button')!.click());
    expect(hooks.request).toHaveBeenCalledWith('settings/account/subscription', 'POST', {
      hookId: 'mcp_balance_low',
      entryId: expect.stringMatching(uuid),
      studioId: 'mcp',
      modality: 'all',
      placementId: 'local_app__mcp__all__media__mcp_402',
      billing: 'recharge',
    });

    // 4. In cloud mode, signed-in MCP 402 recovery opens billing=recharge with explicit placementId and no stale game_id/template_id/hub_id.
    setCachedCloudDisklessMode(true);
    resetAccountSummaryCacheForTest();
    rememberActiveTemplateAttribution({ gameId: 'stale-cloud-game', templateId: 'stale-cloud-tpl', hubId: 'stale-cloud-hub' });
    const openExternal = vi.spyOn(window, 'open').mockReturnValue({ opener: null } as unknown as Window);
    try {
      hooks.request.mockResolvedValue({
        authenticated: true,
        authMode: 'oidc',
        user: { id: 'mcp-cloud-user' },
        billing: { plan: 'plus', balanceUsd: '0.00' },
      });
      if (root) { act(() => root!.unmount()); root = undefined; }
      const cloudContainer = document.createElement('div');
      document.body.append(cloudContainer);
      root = createRoot(cloudContainer);
      await act(async () => root!.render(<I18nProvider initialLocale="en"><AccountSettings openProviders={() => {}} /></I18nProvider>));
      const cloudBanner = cloudContainer.querySelector<HTMLElement>('[data-testid="mcp-upgrade-handoff-banner"]');
      expect(cloudBanner).not.toBeNull();
      expect(readActiveTemplateAttribution()).toBeNull();
      await act(async () => cloudBanner!.querySelector<HTMLButtonElement>('button')!.click());
      expect(openExternal).toHaveBeenCalledOnce();
      const cloudUrl = new URL(String(openExternal.mock.calls[0]?.[0]), window.location.origin);
      expect(cloudUrl.searchParams.get('billing')).toBe('recharge');
      expect(cloudUrl.searchParams.get('od_entry_source')).toBe('mcp_balance_low');
      expect(cloudUrl.searchParams.get('od_placement_id')).toBe('local_app__mcp__all__media__mcp_402');
      expect(cloudUrl.searchParams.has('game_id')).toBe(false);
      expect(cloudUrl.searchParams.has('template_id')).toBe(false);
      expect(cloudUrl.searchParams.has('hub_id')).toBe(false);
    } finally {
      openExternal.mockRestore();
      resetAccountSummaryCacheForTest();
      setCachedCloudDisklessMode(null);
    }
  } finally {
    clearActiveTemplateAttribution();
    resetUpgradeIntent();
    window.history.replaceState(null, '', originalUrl);
  }
});

it('hides the billing CTA on McpAccountRecoveryBanner for Team non-Owner members and shows owner guidance', async () => {
  const originalUrl = window.location.href;
  setCachedCloudDisklessMode(true);
  resetAccountSummaryCacheForTest();
  try {
    window.history.replaceState(
      null,
      '',
      '/account?hook_id=mcp_balance_low&od_origin=opengame&od_placement_id=local_app__mcp__all__media__mcp_402',
    );
    hooks.request.mockResolvedValue({
      authenticated: true,
      authMode: 'oidc',
      user: { id: 'mcp-team-member' },
      activeWorkspace: { id: 'ws-team', name: 'Acme Studio', workspaceType: 'team', role: 'member' },
      billing: { plan: 'plus', balanceUsd: '0.00' },
    });
    const container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root!.render(<I18nProvider initialLocale="en"><AccountSettings openProviders={() => {}} /></I18nProvider>));
    const banner = container.querySelector<HTMLElement>('[data-testid="mcp-upgrade-handoff-banner"]');
    expect(banner).not.toBeNull();
    expect(banner?.querySelector('[data-testid="mcp-upgrade-handoff-cta"]')).toBeNull();
    expect(banner?.textContent).toContain('Acme Studio');
    expect(banner?.textContent).toContain('workspace owner');
  } finally {
    clearActiveTemplateAttribution();
    resetUpgradeIntent();
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    window.history.replaceState(null, '', originalUrl);
  }
});
