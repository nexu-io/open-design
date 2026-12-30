// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attributedEntryId, currentProductId } from '../../../../shared/product-identity';
import { validProperties } from '../../../../tracking/core.ts';
import { studioEvents } from '../../../../tracking/events.ts';
import { I18nProvider } from '../../i18n/I18n';
import { campaignPricingUrl } from '../campaignAttribution';
import { WorkspaceChromeContext, type WorkspaceChrome } from '../WorkspaceChromeContext';
import { resolveFailureCardGate } from './monetizationGateBus';
import {
  closeMonetizationGate,
  detectMonetizationGateFromError,
  failureCardHookId,
  getMonetizationGateSnapshot,
  handleMonetizationGateError,
  openBalanceGate,
  openConcurrencyGate,
  openMonetizationGate,
  readPreviewGateFromSearch,
} from './monetizationGateBus';
import { MonetizationGateModal } from './MonetizationGateModal';
import { StudioFreeGateCard } from './StudioFreeGateCard';
import { V2RouteContext } from '../../router/V2RouteContext';
import { trackMotion } from '../tracking';
import { clearActiveTemplateAttribution, rememberActiveTemplateAttribution } from '../entitlementAttribution';
import { clearV2ActivePageContext, configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests, syncV2ActivePageContext } from '../trackingV2';
import { buildBrowserTrackingRuntimeConfig } from '../../../../shared/tracking-runtime-config.ts';

vi.mock('../tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../gatewayClient', () => ({
  gatewayRequest: vi.fn(async () => ({ state: 'signed-in', plan: 'free', balance: '0.00' })),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const tracked = () => vi.mocked(trackMotion).mock.calls.map(([event, properties]) => ({
  event,
  properties: properties as Record<string, unknown>,
}));

describe('OpenGame monetization attribution & gate hooks', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.mocked(trackMotion).mockClear();
    clearV2ActivePageContext();
    closeMonetizationGate();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    closeMonetizationGate();
    clearV2ActivePageContext();
  });

  it('carries 4D od_* OpenGame attribution on checkout links without utm_* params while keeping raw click entry_id', () => {
    const id = '7d1c6f4e-6a1f-4c55-9a43-0c7a4a0a8f11';
    const url = new URL(campaignPricingUrl('zh-CN', 'opengame_balance_gate', id, { studioId: 'motion', modality: 'video' }));
    expect(url.searchParams.get('od_entry_id')).toBe(attributedEntryId(id));
    expect(url.searchParams.get('od_origin')).toBe(currentProductId());
    expect(url.searchParams.get('od_entry_source')).toBe('balance_gate_topup');
    expect(url.searchParams.get('od_placement_id')).toBe('gui__studio__motion__video');
    expect(url.searchParams.has('utm_source')).toBe(false);
    expect(url.searchParams.has('utm_medium')).toBe(false);
    expect(url.searchParams.has('utm_campaign')).toBe(false);
  });

  it('matches gateway balance-too-low and concurrency errors with active studio attribution while ignoring 503 outages', () => {
    const balance402 = detectMonetizationGateFromError({ status: 402 });
    expect(balance402).toMatchObject({ kind: 'balance', reason: 'insufficient_balance', studioId: 'game' });

    const balanceCode = detectMonetizationGateFromError({ code: 'BALANCE_LOW' });
    expect(balanceCode).toMatchObject({ kind: 'balance', reason: 'insufficient_balance', studioId: 'game' });

    const balanceMsg = detectMonetizationGateFromError({ message: 'Your OpenDesign balance is too low for this request. Top up, then try again.' });
    expect(balanceMsg).toMatchObject({ kind: 'balance', reason: 'insufficient_balance', studioId: 'game' });

    const quota = detectMonetizationGateFromError({ code: 'quota_exceeded' });
    expect(quota).toMatchObject({ kind: 'balance', reason: 'quota_exceeded', studioId: 'game' });

    const concurrency = detectMonetizationGateFromError({ code: 'concurrency_limit' });
    expect(concurrency).toMatchObject({ kind: 'concurrency', reason: 'concurrency_limit', studioId: 'game' });

    const videoConcurrency = detectMonetizationGateFromError({ code: 'video_concurrency_limit_exceeded' });
    expect(videoConcurrency).toMatchObject({ kind: 'concurrency', reason: 'concurrency_limit', studioId: 'game' });

    syncV2ActivePageContext({ page: 'studio', studio: 'motion', workType: 'motion' });
    expect(detectMonetizationGateFromError({ status: 402 })).toMatchObject({
      kind: 'balance',
      reason: 'insufficient_balance',
      studioId: 'motion',
    });
    expect(detectMonetizationGateFromError({ status: 402 }, { studioId: 'video' })).toMatchObject({
      kind: 'balance',
      reason: 'insufficient_balance',
      studioId: 'video',
    });
    clearV2ActivePageContext();

    const exploreConcurrency = detectMonetizationGateFromError(
      { code: 'concurrency_limit_exceeded' },
      { provider: 'opendesign', pageName: 'explore', activeCount: 3 },
    );
    expect(exploreConcurrency).toMatchObject({
      kind: 'concurrency',
      reason: 'concurrency_limit',
      pageName: 'explore',
      activeCount: 3,
    });
    expect(detectMonetizationGateFromError(new Error('Finish an active conversation before starting another'))).toBeNull();
    expect(detectMonetizationGateFromError({ status: 503, message: 'insufficient balance' })).toBeNull();
    expect(detectMonetizationGateFromError({ status: 502, message: 'Bad Gateway' })).toBeNull();
    expect(readPreviewGateFromSearch('?previewGate=balance')).toMatchObject({ kind: 'balance' });
    expect(readPreviewGateFromSearch('?previewGate=concurrency')).toMatchObject({ kind: 'concurrency' });
    expect(readPreviewGateFromSearch('?previewGate=resolution')).toMatchObject({ kind: 'resolution', resolutionLabel: '4K' });
    expect(readPreviewGateFromSearch('?mode=game')).toBeNull();
  });

  it('validates all active OpenGame monetization tracking events against the closed schema', () => {
    const id = '7d1c6f4e-6a1f-4c55-9a43-0c7a4a0a8f11';
    for (const [event, props] of [
      ['surface_view', { page_name: 'creative_studio', area: 'entitlement_modal', element: 'modal', hook_id: 'balance_gate_topup', entry_id: id, studio_id: 'game' }],
      ['ui_click', { page_name: 'creative_studio', area: 'entitlement_modal', element: 'open_pricing', hook_id: 'balance_gate_topup', entry_id: id, studio_id: 'game' }],
      ['ui_click', { page_name: 'creative_studio', area: 'entitlement_modal', element: 'check_balance', hook_id: 'concurrency_gate_upgrade', entry_id: id, studio_id: 'game' }],
      ['surface_view', { page_name: 'creative_studio', area: 'entitlement_gate', element: 'gate_card', hook_id: 'game_publish_panel_signin', publish_target: 'game', studio_id: 'game' }],
      ['surface_view', { page_name: 'creative_studio', area: 'entitlement_gate', element: 'gate_card', hook_id: 'game_publish_failed_signin', publish_target: 'game', studio_id: 'game' }],
      ['surface_view', { page_name: 'creative_studio', area: 'entitlement_gate', element: 'gate_card', hook_id: 'game_publish_post_signin', publish_target: 'game', studio_id: 'game' }],
      ['surface_view', { page_name: 'creative_studio', area: 'entitlement_gate', element: 'gate_card', hook_id: 'game_publish_telegram_signin', publish_target: 'game', studio_id: 'game' }],
      ['surface_view', { page_name: 'model_hub', area: 'hub_header', element: 'banner', hook_id: 'model_hub_bf_pill', campaign_id: 'year_end_2026', entry_id: id, hub_id: 'seedance-2-5', signed_in: false }],
      ['surface_view', { page_name: 'explore', area: 'campaign_banner', element: 'banner', hook_id: 'explore_bf_hero', campaign_id: 'black_friday_2026', entry_id: id }],
      ['surface_view', { page_name: 'settings', area: 'provider_detail', element: 'gate_card', hook_id: 'balance_gate_topup', signed_in: true }],
      ['ui_click', { page_name: 'creative_studio', area: 'entitlement_gate', element: 'open_pricing', hook_id: 'game_publish_unlisted_upgrade', entry_id: id, publish_target: 'game', studio_id: 'game' }],
      ['ui_click', { page_name: 'explore', area: 'header', element: 'open_account' }],
      ['ui_click', { page_name: 'explore', area: 'header', element: 'open_subscription' }],
      ['ui_click', { page_name: 'explore', area: 'header', element: 'open_browser_signin', hook_id: 'header_signin' }],
      ['ui_click', { page_name: 'settings', area: 'provider_detail', element: 'get_api_key', provider_kind: 'builtin', provider_id: 'fal' }],
      ['ui_click', { page_name: 'creative_studio', area: 'web_publish', element: 'open_account_settings', publish_target: 'game', hook_id: 'game_publish_signin' }],
      ['ui_click', { page_name: 'studio', area: 'asset_create', element: 'connect_provider' }],
    ] as const) {
      expect(validProperties(studioEvents, event, props)).toBe(true);
    }
  });

  it('preserves caller entryId and hookId through MonetizationGateModal without re-minting', async () => {
    const callerEntryId = '11111111-2222-4333-8444-555555555555';
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>);
    });
    await act(async () => {
      openBalanceGate({ reason: 'insufficient_balance', entryId: callerEntryId, hookId: 'failure_card_topup' });
    });

    const impression = tracked().find(item => item.event === 'surface_view');
    expect(impression?.properties).toMatchObject({
      hook_id: 'failure_card_topup',
      entry_id: callerEntryId,
    });

    const cta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
    cta.addEventListener('click', event => event.preventDefault());
    expect(new URL(cta.href).searchParams.get('od_entry_id')).toBe(attributedEntryId(callerEntryId));

    await act(async () => {
      cta.click();
    });
    const click = tracked().find(item => item.event === 'ui_click' && item.properties.element === 'open_pricing');
    expect(click?.properties).toMatchObject({
      hook_id: 'failure_card_topup',
      entry_id: callerEntryId,
    });
  });

  it('joins the v2 recharge click and checkout link to the remembered game', async () => {
    const sent: Array<{ event_name: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal('fetch', vi.fn(async (_input, init?: RequestInit) => {
      sent.push(...JSON.parse(String(init?.body)).events);
      return Response.json({ ok: true });
    }));
    configureTrackingV2(buildBrowserTrackingRuntimeConfig({
      protocol: 'v2', env: 'test', surface: 'cloud_web', posthogEnabled: true, allowlistEnabled: true,
      appVersion: '2.0.0', appCommit: '1234567', testRunId: '55555555-5555-4555-8555-555555555555',
    }));
    const entryId = crypto.randomUUID();
    try {
      rememberActiveTemplateAttribution({ gameId: 'gallery-game' });
      await act(async () => root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>));
      await act(async () => openBalanceGate({ reason: 'insufficient_balance', entryId }));
      const link = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
      const checkout = new URL(link.href).searchParams;
      expect(checkout.get('entry_id')).toBe(entryId);
      expect(checkout.get('game_id')).toBe('gallery-game');
      await act(async () => link.click());
      await flushTrackingV2();
      expect(sent.map(({ event_name, properties }) => ({ event_name, ...properties }))).toMatchObject([
        { event_name: 'element_viewed', element: 'gate', work_id: 'gallery-game', entry_id: entryId, hook_id: checkout.get('hook_id') },
        { event_name: 'element_clicked', element: 'recharge', work_id: 'gallery-game', entry_id: entryId, hook_id: checkout.get('hook_id') },
      ]);
    } finally {
      clearActiveTemplateAttribution();
      resetTrackingV2ForTests();
      vi.unstubAllGlobals();
    }
  });

  it('renders BalanceGateDialog, tracks impression & CTA click, and deduplicates focus+visibilitychange refresh', async () => {
    await act(async () => {
      root.render(<I18nProvider initialLocale="zh-CN"><MonetizationGateModal /></I18nProvider>);
    });
    expect(document.querySelector('[data-testid="balance-gate-dialog"]')).toBeNull();

    await act(async () => {
      openBalanceGate({ reason: 'insufficient_balance' });
    });

    const dialog = document.querySelector('[data-testid="balance-gate-dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('需要补充额度以继续');

    const impression = tracked().find(item => item.event === 'surface_view');
    expect(impression?.properties).toMatchObject({
      page_name: 'creative_studio',
      area: 'entitlement_modal',
      element: 'modal',
      hook_id: 'balance_gate_topup',
      studio_id: 'game',
    });

    const cta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
    cta.addEventListener('click', event => event.preventDefault());
    const url = new URL(cta.href);
    expect(url.searchParams.get('od_entry_id')).toBe(attributedEntryId(String(impression!.properties.entry_id)));

    await act(async () => {
      cta.click();
    });
    expect(document.querySelector('[data-testid="monetization-gate-polling"]')).not.toBeNull();

    // Simultaneous focus + visibilitychange should emit only one entitlement_refresh_result.
    vi.mocked(trackMotion).mockClear();
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    const refreshes = tracked().filter(item => item.event === 'entitlement_refresh_result');
    expect(refreshes.length).toBe(1);
  });

  it('renders ConcurrencyGateDialog with counts and tracks dismiss', async () => {
    await act(async () => {
      root.render(<I18nProvider initialLocale="zh-CN"><MonetizationGateModal /></I18nProvider>);
      openConcurrencyGate({ activeCount: 2, limitCount: 2 });
    });

    const dialog = document.querySelector('[data-testid="concurrency-gate-dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('2 / 2');

    const closeBtn = dialog!.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')
      ?? dialog!.querySelector<HTMLButtonElement>('.om-mg-close')!;
    await act(async () => {
      closeBtn.click();
    });
    expect(document.querySelector('[data-testid="concurrency-gate-dialog"]')).toBeNull();
    expect(tracked().some(item => item.event === 'ui_click' && item.properties.element === 'close_modal' && item.properties.hook_id === 'concurrency_gate_upgrade')).toBe(true);
  });

  it('invokes onRecovered once when balance increases after checkout check', async () => {
    const { gatewayRequest } = await import('../gatewayClient');
    const mockGateway = vi.mocked(gatewayRequest);
    mockGateway
      .mockResolvedValueOnce({ state: 'signed-in', plan: 'plus', balance: '0.00', billingUnavailable: false })
      .mockResolvedValueOnce({ state: 'signed-in', plan: 'plus', balance: '10.00', billingUnavailable: false });

    const onRecovered = vi.fn();
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>);
    });
    await act(async () => {
      openBalanceGate({ reason: 'insufficient_balance', onRecovered });
      await Promise.resolve();
    });

    const cta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
    cta.addEventListener('click', event => event.preventDefault());
    await act(async () => {
      cta.click();
    });

    const checkBtn = document.querySelector<HTMLButtonElement>('.om-mg-inline-btn')!;
    expect(checkBtn).not.toBeNull();
    await act(async () => {
      checkBtn.click();
      await Promise.resolve();
    });

    expect(onRecovered).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="monetization-gate-recovered"]')).not.toBeNull();
  });

  it('does not falsely report billing_past_due recovered on unchanged refresh, and allows explicit continue', async () => {
    const { gatewayRequest } = await import('../gatewayClient');
    const mockGateway = vi.mocked(gatewayRequest);
    mockGateway
      .mockResolvedValueOnce({ state: 'signed-in', plan: 'plus', balance: '2.00', billingUnavailable: true })
      .mockResolvedValueOnce({ state: 'signed-in', plan: 'plus', balance: '2.00', billingUnavailable: false });

    const onRecovered = vi.fn().mockResolvedValue(undefined);
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>);
    });
    await act(async () => {
      openBalanceGate({ reason: 'billing_past_due', hookId: 'failure_card_billing_attention', onRecovered });
      await Promise.resolve();
    });

    const cta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
    cta.addEventListener('click', event => event.preventDefault());
    await act(async () => {
      cta.click();
    });

    // Checking with unchanged plan/balance must NOT falsely assert recovery
    const checkBtn = document.querySelector<HTMLButtonElement>('.om-mg-inline-btn')!;
    expect(checkBtn).not.toBeNull();
    await act(async () => {
      checkBtn.click();
      await Promise.resolve();
    });
    expect(onRecovered).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="monetization-gate-recovered"]')).toBeNull();

    // Explicit billing continue button invokes onRecovered directly
    const continueBtn = document.querySelector<HTMLButtonElement>('[data-testid="monetization-gate-billing-continue"]')!;
    expect(continueBtn).not.toBeNull();
    await act(async () => {
      continueBtn.click();
      await Promise.resolve();
    });
    expect(onRecovered).toHaveBeenCalledTimes(1);
  });

  it('surfaces a failed onRecovered auto-resume with an alert and Retry action instead of silently closing', async () => {
    const { gatewayRequest } = await import('../gatewayClient');
    const mockGateway = vi.mocked(gatewayRequest);
    mockGateway
      .mockResolvedValueOnce({ state: 'signed-in', plan: 'plus', balance: '0.00', billingUnavailable: false })
      .mockResolvedValueOnce({ state: 'signed-in', plan: 'plus', balance: '10.00', billingUnavailable: false });

    const onRecovered = vi.fn()
      .mockRejectedValueOnce(new Error('Could not continue the conversation. Try again.'))
      .mockResolvedValueOnce(undefined);

    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>);
    });
    await act(async () => {
      openBalanceGate({ reason: 'insufficient_balance', onRecovered });
      await Promise.resolve();
    });

    const cta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
    cta.addEventListener('click', event => event.preventDefault());
    await act(async () => {
      cta.click();
    });

    const checkBtn = document.querySelector<HTMLButtonElement>('.om-mg-inline-btn')!;
    await act(async () => {
      checkBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onRecovered).toHaveBeenCalledTimes(1);
    const errorBanner = document.querySelector('[data-testid="monetization-gate-resume-error"]');
    expect(errorBanner).not.toBeNull();
    expect(errorBanner?.textContent).toContain('Could not continue the conversation. Try again.');
    expect(document.querySelector('[data-testid="balance-gate-dialog"]')).not.toBeNull();

    // Clicking Try again retries onRecovered and clears the error banner
    const retryBtn = errorBanner!.querySelector<HTMLButtonElement>('button')!;
    await act(async () => {
      retryBtn.click();
      await Promise.resolve();
    });
    expect(onRecovered).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-testid="monetization-gate-resume-error"]')).toBeNull();
    expect(document.querySelector('[data-testid="monetization-gate-recovered"]')).not.toBeNull();
  });

  it('suppresses motion:account-changed when shared post-checkout entitlement refresh fails', async () => {
    const { gatewayRequest } = await import('../gatewayClient');
    const { refreshEntitlementAfterCheckout } = await import('../entitlementAttribution');
    const mockGateway = vi.mocked(gatewayRequest);
    mockGateway.mockResolvedValueOnce({ state: 'signed-in', plan: 'free', billingUnavailable: true });

    const accountChanged = vi.fn();
    window.addEventListener('motion:account-changed', accountChanged);
    try {
      await refreshEntitlementAfterCheckout('creative_studio', 'studio_free_gate', '7d1c6f4e-6a1f-4c55-9a43-0c7a4a0a8f11', Promise.resolve('free'));
      expect(accountChanged).not.toHaveBeenCalled();
      expect(tracked().filter(item => item.event === 'entitlement_refresh_result')).toEqual([
        {
          event: 'entitlement_refresh_result',
          properties: {
            page_name: 'creative_studio',
            hook_id: 'studio_free_gate',
            entry_id: '7d1c6f4e-6a1f-4c55-9a43-0c7a4a0a8f11',
            outcome: 'failure',
            plan_changed: false,
          },
        },
      ]);
    } finally {
      window.removeEventListener('motion:account-changed', accountChanged);
    }
  });

  it('propagates caller studioId, modality, and entryId across modal view, click, refresh, and pricing URL', async () => {
    const seededEntryId = '11111111-2222-4333-8444-555555555555';
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>);
      openMonetizationGate({
        kind: 'balance',
        pageName: 'studio',
        studioId: 'motion',
        modality: 'video',
        entryId: seededEntryId,
      });
    });

    const impression = tracked().find(item => item.event === 'surface_view');
    expect(impression?.properties).toMatchObject({
      page_name: 'studio',
      area: 'entitlement_modal',
      element: 'modal',
      hook_id: 'balance_gate_topup',
      studio_id: 'motion',
      modality: 'video',
      entry_id: seededEntryId,
    });

    const cta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
    cta.addEventListener('click', event => event.preventDefault());
    const url = new URL(cta.href);
    expect(url.searchParams.get('od_origin')).toBe(currentProductId());
    expect(url.searchParams.get('od_entry_source')).toBe('balance_gate_topup');
    expect(url.searchParams.get('od_entry_id')).toBe(attributedEntryId(seededEntryId));
    expect(url.searchParams.get('od_placement_id')).toBe('gui__studio__motion__video');
    expect(url.searchParams.has('utm_source')).toBe(false);

    await act(async () => { cta.click(); });
    expect(tracked().find(item => item.event === 'ui_click' && item.properties.element === 'open_pricing')?.properties).toMatchObject({
      page_name: 'studio',
      studio_id: 'motion',
      modality: 'video',
      entry_id: seededEntryId,
    });

    vi.mocked(trackMotion).mockClear();
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });
    expect(tracked().find(item => item.event === 'entitlement_refresh_result')?.properties).toMatchObject({
      page_name: 'studio',
      hook_id: 'balance_gate_topup',
      entry_id: seededEntryId,
      studio_id: 'motion',
      modality: 'video',
    });
  });

  it('renders plan-upgrade copy instead of depleted-credits copy when reason is plan_not_included', async () => {
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>);
    });
    await act(async () => {
      openMonetizationGate({
        kind: 'balance',
        reason: 'plan_not_included',
        hookId: 'studio_free_gate',
        pageName: 'creative_studio',
        studioId: 'game',
        modality: 'all',
      });
    });

    const dialog = document.querySelector('[data-testid="balance-gate-dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Upgrade to Plus');
    expect(dialog.textContent).toContain('Upgrade to Plus to generate images, video, 3D assets, SFX, and music across all studios.');
    expect(dialog.textContent).not.toContain('Credits required to continue');
    expect(dialog.textContent).not.toContain('depleted');
    const cta = dialog.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
    expect(cta.textContent).toContain('Upgrade plan');
    expect(new URL(cta.href).searchParams.get('plan')).toBe('plus');
    expect(new URL(cta.href).searchParams.get('od_entry_source')).toBe('studio_free_gate');
  });

  it('uses Update payment CTA and hides sales perks/promo for billing_past_due', async () => {
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>);
    });
    await act(async () => {
      openBalanceGate({ reason: 'billing_past_due', hookId: 'failure_card_billing_attention' });
      await Promise.resolve();
    });

    const dialog = document.querySelector('[data-testid="balance-gate-dialog"]')!;
    expect(dialog.querySelector('[data-testid="monetization-gate-cta"]')?.textContent).toContain('Update payment');
    expect(dialog.querySelector('.om-mg-perks')).toBeNull();
    expect(dialog.querySelector('[data-testid="monetization-gate-promo"]')).toBeNull();
  });

  it('directs media balance to recharge and media quota to plans', async () => {
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>);
    });
    const cta = () => document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
    await act(async () => openBalanceGate({ reason: 'insufficient_balance', mediaFailure: true }));
    expect(cta().textContent).toBe('Top up credits');
    expect(new URL(cta().href).searchParams.get('billing')).toBe('recharge');
    await act(async () => openBalanceGate({ reason: 'quota_exceeded', mediaFailure: true, hookId: 'failure_card_tier_upgrade' }));
    expect(cta().textContent).toBe('Upgrade plan');
    expect(new URL(cta().href).searchParams.get('od_entry_source')).toBe('failure_card_tier_upgrade');
  });

  it('routes hosted cloud media top-up through workspace-bound /auth/upgrade-handoff instead of unbound dashboard (OPEND-6830)', async () => {
    const { setCachedCloudDisklessMode } = await import('../../utils/cloudRuntime');
    const { resetAccountSummaryCacheForTest } = await import('../AccountSettings');
    const { setHostedSubscriptionAccount } = await import('../accountOffer');
    const { gatewayRequest } = await import('../gatewayClient');
    const mockGateway = vi.mocked(gatewayRequest);
    const prevImpl = mockGateway.getMockImplementation();
    setCachedCloudDisklessMode(true);
    resetAccountSummaryCacheForTest();
    mockGateway.mockImplementation(async (route: string) => {
      if (route.startsWith('account/summary')) {
        return {
          authenticated: true,
          authMode: 'oidc',
          user: { id: 'u_6830', appUserId: 'usr_qa_6830' },
          activeWorkspace: { id: 'local_ws_6830', externalWorkspaceId: 'ws_qa_6830' },
          billing: { plan: 'free', availableBalanceUsd: '0.00' },
        };
      }
      return { state: 'signed-in', plan: 'free', balance: '0.00' };
    });
    try {
      await act(async () => {
        root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>);
      });
      await act(async () => openBalanceGate({ reason: 'insufficient_balance', mediaFailure: true }));
      const cta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
      expect(cta.textContent).toBe('Top up credits');
      const url = new URL(cta.href, window.location.origin);
      expect(url.pathname).toBe('/auth/upgrade-handoff');
      expect(url.searchParams.get('targetPath')).toBe('/dashboard');
      expect(url.searchParams.get('billing')).toBe('recharge');
      expect(url.searchParams.get('requireAuth')).toBe('1');
      expect(url.searchParams.get('expectedAppUserId')).toBe('usr_qa_6830');
      expect(url.searchParams.get('expectedExternalWorkspaceId')).toBe('ws_qa_6830');
    } finally {
      if (prevImpl) mockGateway.mockImplementation(prevImpl);
      resetAccountSummaryCacheForTest();
      setHostedSubscriptionAccount(null);
      setCachedCloudDisklessMode(null);
    }
  });

  it('opens subscription usage for an Ultra media quota failure', async () => {
    const { gatewayRequest } = await import('../gatewayClient');
    vi.mocked(gatewayRequest).mockResolvedValueOnce({
      state: 'signed-in', plan: 'ultra', balance: '10.00', quota: { remainingPercent: 0 },
    });
    const openSubscriptionSettings = vi.fn();
    await act(async () => {
      root.render(<I18nProvider initialLocale="en">
        <WorkspaceChromeContext.Provider value={{ openSubscriptionSettings } as WorkspaceChrome}>
          <MonetizationGateModal />
        </WorkspaceChromeContext.Provider>
      </I18nProvider>);
      openBalanceGate({ reason: 'quota_exceeded', mediaFailure: true });
    });
    const dialog = document.querySelector('[data-testid="balance-gate-dialog"]')!;
    const action = dialog.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
    expect(dialog.textContent).toContain('Ultra plan');
    expect(dialog.textContent).toContain('0%');
    expect(dialog.textContent).toContain('Weekly quota');
    expect(dialog.querySelector('.om-mg-tag')).toBeNull();
    expect(dialog.textContent).not.toContain('Upgrade plan');
    expect(dialog.textContent).not.toContain('Current balance');
    expect(dialog.querySelector('.om-mg-secondary')?.textContent).toBe('Close');
    expect(action.textContent?.trim()).toBe('Subscription & usage');
    expect(new URL(action.href).pathname).toBe('/settings/subscription');
    await act(async () => action.click());
    expect(openSubscriptionSettings).toHaveBeenCalledOnce();
    expect(getMonetizationGateSnapshot()).toBeNull();
  });

  it('keeps the concurrency gate for saved rate-limit jobs that explicitly report a concurrency limit', () => {
    const job = {
      state: 'failed' as const,
      modality: 'image' as const,
      model: { id: 'opendesign:nano-3', modelId: 'nano-3', provider: 'opendesign', label: 'Nano 3', modality: 'image' as const, mode: 'text-to-image', source: 'live' as const },
      errorCode: 'RATE_LIMITED',
      error: 'The provider concurrency limit was reached.',
    };
    const context = { pageName: 'assets' as const };
    expect(resolveFailureCardGate(job, context)?.gate.kind).toBe('concurrency');
    expect(resolveFailureCardGate({ ...job, error: 'Too many requests to OpenDesign.' }, context)).toBeNull();
    expect(resolveFailureCardGate({ ...job, errorCode: 'provider_error' }, context)).toBeNull();
  });

  it('adapts perks and CTA for Plus, Max, and Ultra subscribers and denoises non-balance KV rows', async () => {
    const { gatewayRequest } = await import('../gatewayClient');
    const mockGateway = vi.mocked(gatewayRequest);

    // Plus subscriber hitting balance gate should see Pro/Max/Ultra perks (not "Go from $7/mo") and no 100% weekly quota noise
    mockGateway.mockResolvedValue({
      state: 'signed-in',
      plan: 'plus',
      balance: '0.02',
      quota: { remainingPercent: 100 },
      billingUnavailable: false,
    });
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>);
    });
    await act(async () => {
      openBalanceGate({ reason: 'insufficient_balance' });
      await Promise.resolve();
      await Promise.resolve();
    });
    const plusDialog = document.querySelector('[data-testid="balance-gate-dialog"]')!;
    expect(plusDialog.textContent).not.toContain('Go from $7/mo');
    expect(plusDialog.textContent).not.toContain('Weekly quota');

    // Concurrency gate hides unrelated balance & weekly quota KV rows
    await act(async () => {
      openConcurrencyGate({ activeCount: 2, limitCount: 2 });
      await Promise.resolve();
    });
    const concDialog = document.querySelector('[data-testid="concurrency-gate-dialog"]')!;
    expect(concDialog.textContent).not.toContain('Current balance');
    expect(concDialog.textContent).not.toContain('Weekly quota');

    // Ultra subscriber hitting balance gate sees pure Top up credits CTA with no upgrade perks or campaign promo
    mockGateway.mockResolvedValue({
      state: 'signed-in',
      plan: 'ultra',
      balance: '0.00',
      billingUnavailable: false,
    });
    await act(async () => {
      closeMonetizationGate();
      await Promise.resolve();
    });
    await act(async () => {
      openBalanceGate({ reason: 'insufficient_balance' });
      await Promise.resolve();
      await Promise.resolve();
    });
    const ultraDialog = document.querySelector('[data-testid="balance-gate-dialog"]')!;
    expect(ultraDialog.querySelector('[data-testid="monetization-gate-cta"]')?.textContent).toContain('Top up credits');
    expect(ultraDialog.querySelector('.om-mg-perks')).toBeNull();
    expect(ultraDialog.querySelector('[data-testid="monetization-gate-promo"]')).toBeNull();
  });

  it('recovers automatically when weekly quota increases even if plan and balance stay unchanged', async () => {
    const { gatewayRequest } = await import('../gatewayClient');
    const mockGateway = vi.mocked(gatewayRequest);
    mockGateway
      .mockResolvedValueOnce({ state: 'signed-in', plan: 'plus', balance: '2.00', quota: { remainingPercent: 0 }, billingUnavailable: false })
      .mockResolvedValueOnce({ state: 'signed-in', plan: 'plus', balance: '2.00', quota: { remainingPercent: 100 }, billingUnavailable: false });

    const onRecovered = vi.fn();
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>);
    });
    await act(async () => {
      openBalanceGate({ reason: 'quota_exceeded', onRecovered });
      await Promise.resolve();
    });

    const cta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
    cta.addEventListener('click', event => event.preventDefault());
    await act(async () => { cta.click(); });

    const checkBtn = document.querySelector<HTMLButtonElement>('.om-mg-inline-btn')!;
    await act(async () => {
      checkBtn.click();
      await Promise.resolve();
    });
    expect(onRecovered).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="monetization-gate-recovered"]')).not.toBeNull();
  });

  it('uses pure top-up copy and a neutral Close button for Ultra balance gates', async () => {
    const { gatewayRequest } = await import('../gatewayClient');
    vi.mocked(gatewayRequest).mockResolvedValueOnce({
      state: 'signed-in',
      plan: 'ultra',
      balance: '0.00',
      quota: { remainingPercent: 0 },
      billingUnavailable: false,
    });

    await act(async () => {
      root.render(<I18nProvider initialLocale="zh-CN"><MonetizationGateModal /></I18nProvider>);
    });
    await act(async () => {
      openBalanceGate({ reason: 'insufficient_balance' });
      await Promise.resolve();
    });

    const dialog = document.querySelector<HTMLElement>('[data-testid="balance-gate-dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('tabindex')).toBe('-1');
    expect(dialog.textContent).toContain('充值额度即可继续生成');
    expect(dialog.textContent).not.toContain('升级套餐');
    expect(dialog.textContent).not.toContain('暂不升级');
    expect(dialog.querySelector('.om-mg-secondary')?.textContent).toBe('关闭');
    expect(dialog.querySelector('[data-testid="monetization-gate-cta"]')?.textContent).toBe('去充值');
    expect(dialog.querySelector('[data-testid="monetization-gate-promo"]')).toBeNull();
  });

  it('converges GateActionCard top_up card into a quiet recovered state after onResume succeeds', async () => {
    const { GateActionCard, resetGateActionRecovered } = await import('../../super-agent/ExecutionTimeline');
    resetGateActionRecovered();
    const onResume = vi.fn().mockResolvedValue(undefined);
    const card = { id: 'card-topup-1', kind: 'top_up' as const };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <GateActionCard card={card} handoffKey="chat-1:turn-1:card-topup-1" onResume={onResume} />
        </I18nProvider>,
      );
    });

    const cta = container.querySelector<HTMLButtonElement>('[data-primary]')!;
    expect(container.querySelector('[data-tone="warn"]')).not.toBeNull();
    await act(async () => { cta.click(); });

    const snap = getMonetizationGateSnapshot();
    expect(snap?.kind).toBe('balance');
    await act(async () => { await snap?.onRecovered?.(); });

    expect(onResume).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-recovered="true"]')).not.toBeNull();
    expect(container.querySelector('[data-tone="warn"]')).toBeNull();
    expect(container.querySelector('[data-primary]')).toBeNull();
    expect(container.textContent).toContain('额度已补充');
    resetGateActionRecovered();
  });

  it('renders Pro-tier upgrade copy and recommendedPlan=pro when a Plus user clicks a Pro-only model', async () => {
    const { gatewayRequest } = await import('../gatewayClient');
    const { resetAccountSummaryCacheForTest } = await import('../AccountSettings');
    resetAccountSummaryCacheForTest();
    vi.mocked(gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'plus', balance: '10.00' } as never);
    try {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <MonetizationGateModal />
          </I18nProvider>,
        );
      });
      await act(async () => {
        openBalanceGate({
          reason: 'plan_not_included',
          requiredPlan: 'pro',
          pageName: 'creative_studio',
          studioId: 'design',
          modality: 'image',
          hookId: 'model_picker_upgrade',
        });
      });
      const dialog = document.querySelector<HTMLElement>('[data-testid="balance-gate-dialog"]')!;
      expect(dialog).not.toBeNull();
      expect(dialog.textContent).toContain('Upgrade to Pro');
      expect(dialog.textContent).toContain('Pro or above');
      expect(dialog.querySelector('.om-mg-tag')).toBeNull();
      expect(dialog.textContent).not.toContain('Upgrade to Plus');
      expect(dialog.textContent).not.toContain('Plus or above');
      const link = dialog.querySelector<HTMLAnchorElement>('a[href*="pricing"]')!;
      expect(link.href).toContain('plan=pro');
    } finally {
      closeMonetizationGate();
      resetAccountSummaryCacheForTest();
      vi.mocked(gatewayRequest).mockResolvedValue({ state: 'signed-in', plan: 'free', balance: '0.00' } as never);
    }
  });

  it('separates StudioFreeGateCard and MonetizationGateModal dedup, reuses modal entry_id on reopen, and preserves caller entryId', async () => {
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
    const soundRoute = {
      arrival: { arrivalKey: 'studio:sound', page: 'studio' as const, scene: 'audio' as const, studio: 'motion' as const, workType: 'other' as const },
      suppressed: false,
    };
    try {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <V2RouteContext.Provider value={soundRoute}>
              <StudioFreeGateCard pageName="creative_studio" studioId="sound" modality="audio" cloudCheckout={{ modality: 'audio', userPlan: 'free' }} />
              <MonetizationGateModal />
            </V2RouteContext.Provider>
          </I18nProvider>,
        );
      });

      // 1. Opening blocking MonetizationGateModal with the same free_limit_gate emits a 2nd distinct element_viewed.
      await act(async () => {
        openBalanceGate({ reason: 'plan_not_included', pageName: 'creative_studio', studioId: 'sound', modality: 'audio' });
      });
      await flushTrackingV2();
      const viewsAfterFirstModal = sent.filter(e => e.event_name === 'element_viewed');
      expect(viewsAfterFirstModal).toHaveLength(2);
      const inlineEntryId = viewsAfterFirstModal[0]!.properties.entry_id as string;
      const firstModalEntryId = viewsAfterFirstModal[1]!.properties.entry_id as string;
      expect(firstModalEntryId).not.toBe(inlineEntryId);
      expect(viewsAfterFirstModal[0]!.properties).toMatchObject({ page: 'studio', scene: 'audio', hook_id: 'free_limit_gate' });
      expect(viewsAfterFirstModal[1]!.properties).toMatchObject({ page: 'studio', scene: 'audio', hook_id: 'free_limit_gate' });

      // Dismiss and reopen the same self-initiated modal in the same visit:
      // dedups to 0 extra element_viewed and reuses firstModalEntryId on pricingHref, upgrade click, and dismiss.
      await act(async () => { closeMonetizationGate(); });
      await act(async () => {
        openBalanceGate({ reason: 'plan_not_included', pageName: 'creative_studio', studioId: 'sound', modality: 'audio' });
      });
      const cta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
      cta.addEventListener('click', event => event.preventDefault());
      expect(new URL(cta.href).searchParams.get('entry_id')).toBe(firstModalEntryId);
      await act(async () => { cta.click(); });
      const closeBtn = document.querySelector<HTMLButtonElement>('.om-mg-close')!;
      await act(async () => { closeBtn.click(); });
      await flushTrackingV2();

      expect(sent.filter(e => e.event_name === 'element_viewed')).toHaveLength(2);
      const modalClicks = sent.filter(e => e.event_name === 'element_clicked');
      expect(modalClicks).toHaveLength(2);
      expect(modalClicks[0]!.properties).toMatchObject({
        page: 'studio',
        scene: 'audio',
        element: 'upgrade',
        hook_id: 'free_limit_gate',
        entry_id: firstModalEntryId,
      });
      expect(modalClicks[1]!.properties).toMatchObject({
        page: 'studio',
        scene: 'audio',
        element: 'dismiss',
        hook_id: 'free_limit_gate',
        entry_id: firstModalEntryId,
      });

      // 2. Caller-seeded entryId gets its own namespaced viewKey and is preserved end-to-end.
      const callerEntryId = '99999999-1111-4222-8333-444444444444';
      await act(async () => {
        openBalanceGate({
          reason: 'plan_not_included',
          pageName: 'creative_studio',
          studioId: 'sound',
          modality: 'audio',
          entryId: callerEntryId,
        });
      });
      const seededCta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
      seededCta.addEventListener('click', event => event.preventDefault());
      expect(new URL(seededCta.href).searchParams.get('entry_id')).toBe(callerEntryId);
      await act(async () => { seededCta.click(); });
      await flushTrackingV2();

      const allViews = sent.filter(e => e.event_name === 'element_viewed');
      expect(allViews).toHaveLength(3);
      expect(allViews[2]!.properties.entry_id).toBe(callerEntryId);
      expect(sent.filter(e => e.event_name === 'element_clicked').at(-1)!.properties.entry_id).toBe(callerEntryId);
    } finally {
      closeMonetizationGate();
      resetTrackingV2ForTests();
      vi.unstubAllGlobals();
    }
  });

  it('preserves specific caller hookId and 5th/6th placement segments in MonetizationGateModal without overwriting', async () => {
    const hubEntryId = '66666666-1111-4222-8333-444444444444';
    const failEntryId = '77777777-1111-4222-8333-444444444444';
    try {
      await act(async () => {
        root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>);
      });

      // 1. Model Hub hero plan gate preserves hookId='model_hub_upgrade' and hub_fable-5-2__hero.
      await act(async () => {
        openMonetizationGate({
          kind: 'plan',
          reason: 'plan_not_included',
          pageName: 'model_hub',
          studioId: 'model_hub',
          modality: 'video',
          hookId: 'model_hub_upgrade',
          entryId: hubEntryId,
          hubId: 'fable-5-2',
          subGate: 'hero',
          recommendedPlan: 'pro',
        });
      });
      const hubCta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
      hubCta.addEventListener('click', event => event.preventDefault());
      const hubUrl = new URL(hubCta.href);
      expect(hubUrl.searchParams.get('od_entry_source')).toBe('model_hub_upgrade');
      expect(hubUrl.searchParams.get('od_placement_id')).toBe('gui__studio__model_hub__video__hub_fable-5-2__hero');
      expect(hubUrl.searchParams.get('plan')).toBe('pro');
      await act(async () => { hubCta.click(); });
      const clicked = new URL(hubCta.href).searchParams;
      expect(clicked.get('od_placement_id')).toBe(hubUrl.searchParams.get('od_placement_id'));
      expect(clicked.get('plan')).toBe('pro');
      const hubView = tracked().find(item => item.event === 'surface_view');
      expect(hubView?.properties).toMatchObject({
        hook_id: 'model_hub_upgrade',
        entry_id: hubEntryId,
        hub_id: 'fable-5-2',
      });

      // 2. Failure-card topup gate preserves hookId='failure_card_topup' and tpl_gold-miner__failure_topup.
      vi.mocked(trackMotion).mockClear();
      await act(async () => {
        openBalanceGate({
          reason: 'insufficient_balance',
          pageName: 'creative_studio',
          studioId: 'game',
          modality: 'all',
          hookId: 'failure_card_topup',
          entryId: failEntryId,
          gameId: 'gold-miner',
          subGate: 'failure_topup',
        });
      });
      const failCta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
      failCta.addEventListener('click', event => event.preventDefault());
      const failUrl = new URL(failCta.href);
      expect(failUrl.searchParams.get('od_entry_source')).toBe('failure_card_topup');
      expect(failUrl.searchParams.get('od_placement_id')).toBe('gui__studio__game__all__tpl_gold-miner__failure_topup');
      expect(failUrl.searchParams.get('game_id')).toBe('gold-miner');
      await act(async () => { failCta.click(); });
      const failClick = tracked().find(item => item.event === 'ui_click' && item.properties.element === 'open_pricing');
      expect(failClick?.properties).toMatchObject({
        hook_id: 'failure_card_topup',
        entry_id: failEntryId,
        game_id: 'gold-miner',
      });
    } finally {
      clearActiveTemplateAttribution();
      closeMonetizationGate();
    }
  });

  it.each([true, false])('attributes local subscription POST and only forwards a ready offer (billing unavailable: %s)', async unavailable => {
    const { gatewayRequest } = await import('../gatewayClient');
    const { setMotionSignedIn } = await import('../trackingContext');
    const mockGateway = vi.mocked(gatewayRequest).mockClear();
    const prevImpl = mockGateway.getMockImplementation();
    mockGateway.mockImplementation(async (route: string) => {
      if (route === 'settings/account/subscription') return { url: 'https://open-design.ai/dashboard?billing=plan', opened: true };
      return { state: 'signed-in', plan: 'free', balance: '0.00', billingUnavailable: unavailable };
    });
    setMotionSignedIn(true);
    try {
      await act(async () => {
        root.render(<I18nProvider initialLocale="en"><MonetizationGateModal /></I18nProvider>);
      });
      await act(async () => {
        openMonetizationGate({
          kind: 'plan',
          reason: 'plan_not_included',
          requiredPlan: 'pro',
          templateId: 'night-sky',
          subGate: 'hero',
          billingCycle: 'yearly',
          pageName: 'creative_studio',
          studioId: 'motion',
          modality: 'video',
          hookId: 'studio_res_gate',
          entryId: '33333333-4444-4555-8666-777777777777',
        });
      });
      const cta = document.querySelector<HTMLAnchorElement>('[data-testid="monetization-gate-cta"]')!;
      await act(async () => {
        cta.click();
        await Promise.resolve();
      });
      expect(mockGateway).toHaveBeenCalledWith(
        'settings/account/subscription',
        'POST',
        expect.objectContaining({
          hookId: 'studio_res_gate',
          entryId: '33333333-4444-4555-8666-777777777777',
          studioId: 'motion',
          modality: 'video',
          templateId: 'night-sky',
          subGate: 'hero',
          ...(!unavailable ? { recommendedPlan: 'pro', billingCycle: 'yearly' } : {}),
        }),
      );
      if (unavailable) {
        const body = mockGateway.mock.calls.find(([route]) => route === 'settings/account/subscription')?.[2];
        expect(body).not.toHaveProperty('recommendedPlan');
        expect(body).not.toHaveProperty('billingCycle');
      }
    } finally {
      if (prevImpl) mockGateway.mockImplementation(prevImpl);
      setMotionSignedIn(undefined);
      closeMonetizationGate();
    }
  });
});
