// @vitest-environment happy-dom
import { act, createElement, memo, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { observeStartupVisibility } from '../utils/initialPageLoad';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRACKING_RUNTIME_CONFIG_ELEMENT_ID, buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { TEMPLATE_ATTRIBUTION_TTL_MS } from '../../../shared/template-attribution.ts';
import {
  appendV2AuthHandoffParams,
  appendV2CheckoutParams,
  buildV2ShareReturnUrl,
  captureV2AttributionFromLocation,
  clearV2ActivePageContext,
  configureTrackingV2,
  flushTrackingV2,
  getOrCreateV2DeviceId,
  getV2ActivePageContext,
  getV2VisitId,
  isTrackingV2Active,
  isTrackingV2Protocol,
  onTrackingV2Activated,
  readV2FirstTouch,
  readV2LastTouch,
  resetTrackingV2ForTests,
  setTrackingV2IdentityPending,
  syncV2ActivePageContext,
  trackV2ElementClicked,
  trackV2ElementViewed,
  trackV2ElementViewedWithEntryId,
  trackV2PageViewed,
  trackV2SearchFinished,
  trackV2WorkLoadFinished,
  trackingV2PendingCount,
} from './trackingV2';
import { buildMagi2ConsolePlanUrl } from './magi2LaunchModalConfig';
import { buildCloudSubscriptionUrl, buildSubscriptionUrl } from './accountOffer';
import { campaignPricingHref, campaignPricingUrl } from './campaignAttribution';
import { V2_SURFACES } from '../../../tracking/v2/enums.ts';
import { reportSearchResult } from './templateLibraryTracking';
import { trackStudioFeedback } from '../telemetry/events';
import {
  flushMotionTracking,
  initializeTracking,
  resetMotionTrackingForTests,
  setMotionTrackingEnabled,
  trackMotion,
} from './tracking';
import { getBrowserTrackingDeviceId } from './trackingDeviceId';
import { resetMotionTrackingIdentity, syncMotionTrackingIdentity } from './trackingIdentity';
import { resolveNavTrackingPage, resolveV2PageArrival, resolveWorkspaceRouteRedirect } from '../router/routeRegistry';
import { V2RouteContext, useV2RouteContext, type V2RouteContextValue } from '../router/V2RouteContext';
import { KeepAliveSlot } from '../router/KeepAliveOutlet';
import { readWorkspacePage } from './workspacePageRouting';
import { loadExplorePage } from '../router/pageImports';
import { WorkspaceFrame } from './WorkspaceFrame';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';
import { AppCollapsedTopBar, AppSidebar, type AppNavigationProps } from './AppSidebar';
import { HomeTopNav } from './HomeTopNav';
import { BlackFridayTopBanner, resetBlackFridayImpression } from './BlackFridayTopBanner';
import { McpTemplateShowcase } from './McpTemplateShowcase';
import { findSuperAgentMode, ModeResourceShowcase } from '../super-agent/ModeResourceShowcase';
import { ConversationStream } from '../super-agent/ConversationStream';
import { clearCommunityTabRequest, requestCommunityFeed } from './game/gameCommunityFeedData';
import { GameCommunityFeed } from './game/GameCommunityFeed';
import { resetCommunityServerForTests } from './game/gameCommunityServer';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { navigateWorkspaceHistory } from '../utils/workspaceHistory';
import { resetBannerDismissal } from './campaignAttribution';
import { resetAccountSummaryCacheForTest } from './AccountSettings';
import { gatewayRequest } from './gatewayClient';
import { EntitlementModalHost, preloadEntitlementPromoModal } from './EntitlementModalHost';
import { openEntitlementModal } from './entitlementModalBus';
import { PricingEntry } from './PricingEntry';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { clearActiveTemplateAttribution, rememberActiveTemplateAttribution } from './entitlementAttribution';
import { StudioFreeGateCard } from './monetization/StudioFreeGateCard';
import { ExploreBlackFridayHero } from './ExploreBlackFridayHero';
import {
  reportGameClick,
  reportGameRemixClick,
  reportLeaderboardClick,
  reportLeaderboardRemix,
} from './game/gameTracking';
import { finishAgentEdit, resetGameSkinsForTest, startAgentEdit } from './game/gameSkins';
import { GameRemixPanel, GameSkinStrip } from '../super-agent/GameRemixPanel';
import { GameRemixChatNote } from '../super-agent/GameRemixChatNote';
import { GameShareGuide, openGameShareFromRemix, resetShareGuideMemoryForTests } from '../super-agent/GameShareGuide';
import type { GameCard } from '../../../shared/game-contract';
import type { GameSkinTemplate } from './game/gameSkins';

vi.mock('../i18n/I18n', async importOriginal => {
  const actual = await importOriginal<typeof import('../i18n/I18n')>();
  return {
    ...actual,
    useI18n: () => ({
      t: (text: string) => text,
      locale: 'en' as const,
      formatNumber: (value: number) => String(value),
    }),
  };
});
vi.mock('./gatewayClient', async importOriginal => {
  const actual = await importOriginal<typeof import('./gatewayClient')>();
  return {
    ...actual,
    gatewayRequest: vi.fn(async () => ({})),
  };
});
vi.mock('./useProviderDirectory', async importOriginal => {
  const actual = await importOriginal<typeof import('./useProviderDirectory')>();
  return {
    ...actual,
    notifyProvidersChanged: vi.fn(),
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function clearAllCookies() {
  for (const raw of document.cookie.split(';')) {
    const name = raw.split('=')[0]?.trim();
    if (name) {
      document.cookie = `${name}=; Path=/; Max-Age=0`;
    }
  }
}

function v2RuntimeConfig(overrides: Partial<Parameters<typeof buildBrowserTrackingRuntimeConfig>[0]> = {}) {
  return buildBrowserTrackingRuntimeConfig({
    posthogEnabled: true,
    allowlistEnabled: true,
    protocol: 'v2',
    env: 'test',
    surface: 'cloud_web',
    appVersion: '2.0.0',
    appCommit: '1234567',
    testRunId: '55555555-5555-4555-8555-555555555555',
    ...overrides,
  });
}

describe('OpenDesign Tracking v2 — Frontend SDK, Cookies, Direct Replacement & Anti-Duplication', () => {
  beforeEach(() => {
    resetMotionTrackingForTests();
    resetTrackingV2ForTests();
    clearAllCookies();
    localStorage.clear();
    sessionStorage.clear();
    document.head.querySelector(`#${TRACKING_RUNTIME_CONFIG_ELEMENT_ID}`)?.remove();
    Object.defineProperty(navigator, 'doNotTrack', { value: '0', configurable: true });
  });

  afterEach(() => {
    resetMotionTrackingForTests();
    resetTrackingV2ForTests();
    clearAllCookies();
    localStorage.clear();
    sessionStorage.clear();
    document.head.querySelector(`#${TRACKING_RUNTIME_CONFIG_ELEMENT_ID}`)?.remove();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('direct-replaces legacy v1 tracking in cloud v2 mode (zero legacy events queued, od_device_id never rotates on sign-out)', async () => {
    const fetchSpy = vi.fn(async () => Response.json({ ok: true, acceptedCount: 1 }));
    vi.stubGlobal('fetch', fetchSpy);

    const script = document.createElement('script');
    script.id = TRACKING_RUNTIME_CONFIG_ELEMENT_ID;
    script.type = 'application/json';
    script.textContent = JSON.stringify(v2RuntimeConfig());
    document.head.appendChild(script);

    await initializeTracking();
    expect(isTrackingV2Protocol()).toBe(true);

    // Legacy trackMotion() MUST be a strict no-op in cloud v2 mode (no dual-run).
    const legacyStatus = await trackMotion('page_view', {
      page_name: 'explore',
      view_id: crypto.randomUUID(),
      embedded: false,
      has_project: false,
    });
    expect(legacyStatus).toBe('disabled');
    expect(trackingV2PendingCount()).toBe(0);

    // od_device_id persists across sign-in, account switch, and sign-out (NEVER rotates).
    const initialDeviceId = getBrowserTrackingDeviceId();
    expect(getOrCreateV2DeviceId()).toBe(initialDeviceId);
    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_A' });
    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_B' });
    syncMotionTrackingIdentity({ signedIn: false });
    resetMotionTrackingIdentity();
    expect(getBrowserTrackingDeviceId()).toBe(initialDeviceId);
    expect(getOrCreateV2DeviceId()).toBe(initialDeviceId);
  });

  it('maintains write-once od_first_touch, share-refreshed od_last_touch, and 30m/day visit_id rollover', () => {
    configureTrackingV2(v2RuntimeConfig());

    const t1 = new Date('2026-12-08T10:00:00.000Z');
    const first = captureV2AttributionFromLocation(
      '?utm_source=twitter&utm_campaign=launch&ref=INVITE1&od_ref_share=share_1&od_ref_work=work_1',
      'https://x.com/opendesign',
      t1,
    );
    expect(first.referrerKind).toBe('x');
    expect(readV2FirstTouch()?.utm_source).toBe('twitter');
    expect(readV2FirstTouch()?.ref_share_id).toBe('share_1');
    expect(readV2LastTouch()?.ref_share_id).toBe('share_1');

    // Second landing with different UTM and new share: first_touch stays immutable, last_touch updates!
    const t2 = new Date('2026-12-08T10:15:00.000Z');
    captureV2AttributionFromLocation(
      '?utm_source=google&od_ref_share=share_2&od_ref_work=work_2',
      'https://www.google.com/',
      t2,
    );
    expect(readV2FirstTouch()?.utm_source).toBe('twitter');
    expect(readV2FirstTouch()?.ref_share_id).toBe('share_1');
    expect(readV2LastTouch()?.ref_share_id).toBe('share_2');
    expect(readV2LastTouch()?.ref_work_id).toBe('work_2');

    // visit_id stays stable within 30 minutes, rotates after >= 30m or calendar day rollover
    const v1 = getV2VisitId(new Date(2026, 11, 8, 10, 0, 0));
    const v2 = getV2VisitId(new Date(2026, 11, 8, 10, 20, 0));
    expect(v2).toBe(v1);
    const v3 = getV2VisitId(new Date(2026, 11, 8, 10, 55, 0));
    expect(v3).not.toBe(v1);
    const v4 = getV2VisitId(new Date(2026, 11, 9, 0, 5, 0));
    expect(v4).not.toBe(v3);

    // Cross-repo auth handoff & share return URL helpers
    const params = new URLSearchParams();
    appendV2AuthHandoffParams(params, { hookId: 'header_signin', entryId: 'entry_99', studio: 'game' });
    expect(params.get('surface')).toBe('cloud_web');
    expect(params.get('device_id')).toBe(first.deviceId);
    expect(params.get('hook_id')).toBe('header_signin');
    expect(params.get('entry_id')).toBe('entry_99');
    expect(params.get('od_ref_share')).toBe('share_2');
    expect(params.get('od_ref_work')).toBe('work_2');
    expect(params.get('utm_source')).toBe('twitter');
    expect(params.get('test_run_id')).toBe('55555555-5555-4555-8555-555555555555');

    expect(buildV2ShareReturnUrl('https://app.open-design.ai', { shareId: 'sh_1', workId: 'wk_1' })).toBe(
      'https://app.open-design.ai/?od_ref_share=sh_1&od_ref_work=wk_1',
    );
  });

  it('never rotates an existing device_id via URL query params and only adopts query device_id on trusted first-party handoffs', () => {
    configureTrackingV2(v2RuntimeConfig());

    // 1. Fresh browser arriving from an untrusted external/direct link with ?device_id= must IGNORE the spoofed ID.
    const attackerUuid = '11111111-1111-4111-8111-111111111111';
    const untrustedDirect = captureV2AttributionFromLocation(`?device_id=${attackerUuid}`, '');
    expect(untrustedDirect.deviceId).not.toBe(attackerUuid);
    const establishedId = untrustedDirect.deviceId;

    // 2. Subsequent visits with ?device_id= or ?od_device_id= (even from internal referrers) MUST NEVER rotate the persisted ID.
    const externalAttempt = captureV2AttributionFromLocation(
      `?device_id=${attackerUuid}`,
      'https://evil.example/phish',
    );
    expect(externalAttempt.deviceId).toBe(establishedId);
    expect(getOrCreateV2DeviceId(attackerUuid)).toBe(establishedId);

    const internalAttempt = captureV2AttributionFromLocation(
      `?od_device_id=${attackerUuid}`,
      'https://share.open-design.ai/share/game/abc',
    );
    expect(internalAttempt.deviceId).toBe(establishedId);

    // 3. Brand-new browser (no persisted cookie/localStorage/memory ID) arriving from a trusted first-party
    //    OpenDesign/AMR handoff origin MAY adopt the handoff device_id once.
    resetTrackingV2ForTests();
    clearAllCookies();
    localStorage.clear();
    const handoffUuid = '22222222-2222-4222-8222-222222222222';
    const trustedHandoff = captureV2AttributionFromLocation(
      `?device_id=${handoffUuid}`,
      'https://auth.open-design.ai/callback',
    );
    expect(trustedHandoff.deviceId).toBe(handoffUuid);
    expect(getOrCreateV2DeviceId()).toBe(handoffUuid);

    // 4. Once adopted, it stays immutable against further query attempts.
    const postHandoffSpoof = captureV2AttributionFromLocation(
      `?device_id=${attackerUuid}`,
      'https://app.open-design.ai/',
    );
    expect(postHandoffSpoof.deviceId).toBe(handoffUuid);
  });

  it('queues and flushes all 5 v2 client events with per-visit element_viewed dedup, route dedup, and DNT/opt-out suppression', async () => {
    const batches: Array<{ device_id: string; events: Array<Record<string, unknown>> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        batches.push(JSON.parse(String(init?.body ?? '{}')));
        return Response.json({ ok: true });
      }),
    );

    configureTrackingV2(v2RuntimeConfig());

    // 1. Route arrival dedup
    expect(trackV2PageViewed({ page: 'explore', scene: 'gallery' }, { arrivalKey: 'explore' })).toBe('queued');
    expect(trackV2PageViewed({ page: 'explore', scene: 'gallery' }, { arrivalKey: 'explore' })).toBe('duplicate');

    // 2. Per-visit element_viewed dedup
    expect(
      trackV2ElementViewed({
        page: 'explore',
        area: 'onetap_prompt',
        element: 'prompt',
        hook_id: 'onetap_prompt',
        entry_id: 'ent_1',
      }),
    ).toBe('queued');
    expect(
      trackV2ElementViewed({
        page: 'explore',
        area: 'onetap_prompt',
        element: 'prompt',
        hook_id: 'onetap_prompt',
        entry_id: 'ent_1',
      }),
    ).toBe('duplicate');
    expect(
      trackV2ElementViewedWithEntryId({
        page: 'explore',
        area: 'onetap_prompt',
        element: 'prompt',
        hook_id: 'onetap_prompt',
        entry_id: 'ent_2_ignored',
      }),
    ).toEqual({ status: 'duplicate', entryId: 'ent_1' });

    // 3. Direct click
    expect(
      trackV2ElementClicked({
        page: 'explore',
        area: 'onetap_prompt',
        element: 'dismiss',
        option_value: 'close_button',
        hook_id: 'onetap_prompt',
        entry_id: 'ent_1',
      }),
    ).toBe('queued');

    // 4. Search with PII redaction
    expect(
      trackV2SearchFinished({
        search_id: crypto.randomUUID(),
        search_scope: 'work',
        query_text: 'puzzle by test@mail.com',
        result_count: 3,
        duration_ms: 45,
      }),
    ).toBe('queued');

    // 5. Work load rejects 'lost' and accepts valid 'success'
    expect(
      trackV2WorkLoadFinished({
        load_id: crypto.randomUUID(),
        work_id: 'wk_1',
        load_scene: 'gallery',
        is_owner_view: false,
        outcome: 'lost' as never,
        duration_ms: 100,
      }),
    ).toBe('invalid');
    expect(
      trackV2WorkLoadFinished({
        load_id: crypto.randomUUID(),
        work_id: 'wk_1',
        load_scene: 'gallery',
        is_owner_view: false,
        outcome: 'success',
        duration_ms: 620,
      }),
    ).toBe('queued');

    expect(await flushTrackingV2()).toBe('accepted');
    expect(batches).toHaveLength(1);
    expect(batches[0]!.events).toHaveLength(5);
    const searchEvt = batches[0]!.events.find((e) => e.event_name === 'search_finished')!;
    expect((searchEvt.properties as { query_text: string }).query_text).not.toContain('test@mail.com');

    // DNT blocks all new events & network requests
    Object.defineProperty(navigator, 'doNotTrack', { value: '1', configurable: true });
    expect(trackV2ElementClicked({ page: 'explore', area: 'header', element: 'pricing_entry' })).toBe('disabled');
    expect(await flushMotionTracking()).toBe('disabled');
    expect(batches).toHaveLength(1);

    // Explicit opt-out also suppresses all events
    Object.defineProperty(navigator, 'doNotTrack', { value: '0', configurable: true });
    setMotionTrackingEnabled(false);
    expect(trackV2ElementClicked({ page: 'explore', area: 'header', element: 'pricing_entry' })).toBe('disabled');
    expect(trackingV2PendingCount()).toBe(0);
  });

  it('counts HTML hub, slug, next work and return arrivals once each across filter changes', () => {
    const paths = ['/html-explore', '/html-explore/tag/space', '/html-explore/solar-orbit',
      '/zh/html-explore/solar-orbit', '/html-explore/second-work', '/html-explore'];
    const arrivals = paths.map(pathname => resolveV2PageArrival(readWorkspacePage('', '', pathname), {
      pathname, templatesPage: false, standaloneMcp: false,
    }));
    expect(arrivals[2]).toMatchObject({ page: 'work_detail', scene: 'live_artifact', workId: 'solar-orbit' });
    expect(arrivals.map(a => a?.arrivalKey)).toEqual([
      'explore:html', 'explore:html', 'work_detail:html:solar-orbit', 'work_detail:html:solar-orbit',
      'work_detail:html:second-work', 'explore:html',
    ]);
  });

  it('enforces Section 7.1 anti-duplication: stable arrivalKey across in-page filters/tabs & single outer-host modal exposure', async () => {
    // Rule 2: Explore filter changes keep arrivalKey identical; settings sub-tab changes keep arrivalKey identical
    const exploreAll = resolveV2PageArrival(readWorkspacePage('?explore=1', '', '/explore'), {
      templatesPage: false,
      standaloneMcp: false,
    });
    const exploreFiltered = resolveV2PageArrival(
      readWorkspacePage('?explore=1&medium=game&community=official', '', '/explore'),
      { templatesPage: false, standaloneMcp: false },
    );
    expect(exploreAll?.arrivalKey).toBe('explore');
    expect(exploreFiltered?.arrivalKey).toBe(exploreAll?.arrivalKey);

    const settingsGeneral = resolveV2PageArrival(readWorkspacePage('?settings=general', '', '/settings'), {
      templatesPage: false,
      standaloneMcp: false,
    });
    const settingsModels = resolveV2PageArrival(readWorkspacePage('?settings=models', '', '/settings'), {
      templatesPage: false,
      standaloneMcp: false,
    });
    expect(settingsGeneral?.arrivalKey).toBe('settings');
    expect(settingsModels?.arrivalKey).toBe(settingsGeneral?.arrivalKey);

    // Rule 3: EntitlementModalHost emits element_viewed ONCE; inner EntitlementPromoModal only emits direct handoff clicks
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { events?: Array<Record<string, unknown>> };
        sent.push(...(parsed.events ?? []));
        return Response.json({ ok: true });
      }),
    );
    const assignSpy = vi.spyOn(location, 'assign').mockImplementation(() => {});
    configureTrackingV2(v2RuntimeConfig());
    await preloadEntitlementPromoModal();

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root: Root = createRoot(host);
    try {
      act(() => root.render(createElement(EntitlementModalHost)));
      act(() => {
        rememberActiveTemplateAttribution({ gameId: 'game-template-4' });
        openEntitlementModal({ mode: 'guest', hookId: 'assets_empty' });
      });
      await flushTrackingV2();

      const views = sent.filter((e) => e.event_name === 'element_viewed');
      const clicks = sent.filter((e) => e.event_name === 'element_clicked');
      expect(views).toHaveLength(1);
      expect(clicks).toHaveLength(1);
      expect(views[0]!.properties).toMatchObject({ work_id: 'game-template-4' });
      expect(clicks[0]!.properties).toMatchObject({ work_id: 'game-template-4' });
      expect((views[0]!.properties as Record<string, unknown>).entry_id).toBe(
        (clicks[0]!.properties as Record<string, unknown>).entry_id,
      );
      expect((clicks[0]!.properties as Record<string, unknown>).element).toBe('sign_in');
    } finally {
      assignSpy.mockRestore();
      clearActiveTemplateAttribution();
      act(() => root.unmount());
    }
  });

  it('stamps the Pricing entry with the same click ID and expires template attribution after 24 hours', async () => {
    vi.mocked(gatewayRequest).mockResolvedValueOnce({ authenticated: false });
    const sent: Array<{ event_name: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      sent.push(...JSON.parse(String(init?.body)).events);
      return Response.json({ ok: true });
    }));
    configureTrackingV2(v2RuntimeConfig());
    setCachedCloudDisklessMode(true);
    const clicked = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const now = vi.spyOn(Date, 'now');
    const began = Date.now();
    now.mockReturnValue(began);
    try {
      rememberActiveTemplateAttribution({ templateId: 'saved-motion-template' });
      await act(async () => root.render(createElement(PricingEntry, { trackingPage: 'explore', onCheckout: clicked })));
      const link = host.querySelector('a')!;
      link.addEventListener('click', event => event.preventDefault());
      act(() => link.click());
      const checkout = new URL(link.href).searchParams;
      expect(checkout.get('entry_id')).toBe(clicked.mock.calls[0]![0]);
      expect(checkout.get('template_id')).toBe('saved-motion-template');
      await flushTrackingV2();
      // The pill also reports its exposure (element_viewed) once the account is read; only clicks are checked here.
      const clicks = () => sent.filter(event => event.event_name === 'element_clicked');
      expect(clicks()[0]?.properties).toMatchObject({ element: 'pricing_entry', entry_id: checkout.get('entry_id'), template_id: 'saved-motion-template' });

      now.mockReturnValue(began + TEMPLATE_ATTRIBUTION_TTL_MS + 1);
      act(() => link.click());
      expect(new URL(link.href).searchParams.has('template_id')).toBe(false);
      await flushTrackingV2();
      expect(clicks()[1]?.properties).not.toHaveProperty('template_id');
    } finally {
      act(() => root.unmount());
      now.mockRestore();
      setCachedCloudDisklessMode(null);
      clearActiveTemplateAttribution();
    }
  });

  it('keeps exposure instance keys local and validates dynamic click option slugs', async () => {
    const sent: Array<{ properties: Record<string, unknown> }> = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      sent.push(...JSON.parse(String(init?.body)).events);
      return Response.json({ ok: true });
    }));
    configureTrackingV2(v2RuntimeConfig());
    const view = { page: 'library', area: 'template_detail', element: 'detail' } as const;
    expect(trackV2ElementViewed(view, { viewKey: 'Skill-One' })).toBe('queued');
    expect(trackV2ElementViewed(view, { viewKey: 'skill_one' })).toBe('duplicate');
    expect(trackV2ElementViewed(view, { viewKey: 'skill-two' })).toBe('queued');
    expect(trackV2ElementClicked({ ...view, option_value: 'Skill.One' })).toBe('queued');
    expect(trackV2ElementClicked({ ...view, option_value: 'test@example.test' })).toBe('queued');
    await flushTrackingV2();
    expect(sent.map(event => event.properties.option_value)).toEqual([undefined, undefined, 'skill_one', undefined]);
    expect(sent.every(event => !Object.hasOwn(event.properties, 'viewKey'))).toBe(true);
  });

  it('fixes cross-subdomain referrer classification, DNT cookie suppression, async config activation, work_load trace_id, template search, MAGI-2 checkout params, and studio feedback scenes', async () => {
    const batches: Array<{ events: Array<Record<string, unknown>> }> = [];
    const feedbackPayloads: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        if (String(url).includes('/motion-api/feedback')) {
          feedbackPayloads.push(body);
          return Response.json({ ok: true }, { status: 201 });
        }
        batches.push(body as { events: Array<Record<string, unknown>> });
        return Response.json({ ok: true });
      }),
    );

    // 1. DNT=1 MUST NOT write od_device_id / od_first_touch / od_last_touch cookies
    Object.defineProperty(navigator, 'doNotTrack', { value: '1', configurable: true });
    const dntAttr = captureV2AttributionFromLocation('?utm_source=x&od_ref_share=sh_dnt', 'https://open-design.ai/');
    expect(dntAttr.deviceId).toBe('');
    expect(dntAttr.referrerKind).toBe('internal'); // open-design.ai -> current host is internal!
    expect(document.cookie).not.toMatch(/od_device_id=[0-9a-f-]{36}/);
    expect(localStorage.getItem('openmotion:tracking:device_id')).toBeNull();
    expect(readV2FirstTouch()).toBeUndefined();
    expect(readV2LastTouch()).toBeUndefined();

    // 2. Async config activation notifies subscribers once when transitioning to active
    Object.defineProperty(navigator, 'doNotTrack', { value: '0', configurable: true });
    let activatedCount = 0;
    const unsub = onTrackingV2Activated(() => {
      activatedCount += 1;
    });
    configureTrackingV2(v2RuntimeConfig());
    expect(activatedCount).toBe(1);
    unsub();

    // 3. work_load_finished auto-stamps trace_id = load_id when ctx.traceId omitted
    const loadId = crypto.randomUUID();
    expect(
      trackV2WorkLoadFinished({
        load_id: loadId,
        work_id: 'wk_trace_1',
        load_scene: 'random_trial',
        is_owner_view: false,
        outcome: 'success',
        duration_ms: 210,
      }),
    ).toBe('queued');

    // 4. Template library search emits v2 search_finished(search_scope: 'template')
    reportSearchResult(crypto.randomUUID(), 'kinetic title', 4, { sort: 'recommended', filterCount: 0 });

    // 5. MAGI-2 console plan URL carries v2 checkout handoff params in v2 mode
    const magiUrl = new URL(buildMagi2ConsolePlanUrl('ent_magi_1', { locationHref: 'https://app.open-design.ai/explore' }));
    expect(magiUrl.searchParams.get('surface')).toBe('cloud_web');
    expect(magiUrl.searchParams.get('hook_id')).toBe('campaign_cta');
    expect(magiUrl.searchParams.get('entry_id')).toBe('ent_magi_1');
    expect(magiUrl.searchParams.get('studio')).toBe('game');

    // 6. StudioFeedbackCard: render_complete (with rating + render_id) -> export scene; render_failed (no rating) -> work scene
    trackStudioFeedback({
      reason: 'render_complete',
      render_id: 'exp_123',
      rating: 9,
      question: 'borrow',
      answer_kind: 'preset',
      comment: 'great',
    });
    trackStudioFeedback({
      reason: 'render_failed',
      question: 'failure',
      answer_kind: 'typed',
      comment: 'crashed mid-render',
    });

    await flushTrackingV2();
    // Other requests share the stubbed fetch (for example a v1 tracking flush left by an earlier exposure); keep v2 batches.
    const events = batches.flatMap((b) => b.events ?? []);
    const loadEvt = events.find((e) => e.event_name === 'work_load_finished')!;
    expect(loadEvt.trace_id).toBe(loadId);
    const tplSearchEvt = events.find((e) => e.event_name === 'search_finished')!;
    expect((tplSearchEvt.properties as Record<string, unknown>).search_scope).toBe('template');
    expect((tplSearchEvt.properties as Record<string, unknown>).result_count).toBe(4);

    expect(feedbackPayloads).toHaveLength(2);
    expect(feedbackPayloads[0]).toMatchObject({ feedbackScene: 'export', score: 9, exportId: 'exp_123', rating: 'positive' });
    expect(feedbackPayloads[1]).toMatchObject({
      feedbackScene: 'work',
      rating: 'negative',
      reasonTags: ['technical_error'],
    });
  });

  it('prevents duplicate v2 events across StudioFreeGateCard, remix/win share, gallery 1-click skin strip, and Explore hero CTA', async () => {
    const sent: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { events?: Array<Record<string, unknown>> };
        sent.push(...(parsed.events ?? []));
        return Response.json({ ok: true });
      }),
    );
    configureTrackingV2(v2RuntimeConfig());

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);

    const sampleGame = {
      id: 'gold-miner',
      title: 'Gold Miner',
      description: 'Arcade classic',
      genre: 'arcade',
      style: 'pixel',
      setting: 'mine',
      multiplayer: false,
      maxPlayers: 1,
      status: 'published',
      cover: null,
      playUrl: '/play/gold-miner',
      plays: 10,
      likes: 2,
      dislikes: 0,
      reaction: 0,
      favorite: false,
      source: 'template',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    } as GameCard;

    const sampleTemplate: GameSkinTemplate = {
      id: 'gold-miner',
      orientation: 'landscape',
      skins: [
        { id: 'classic', name: 'Classic', thumb: 'classic.png', files: {} },
        { id: 'neon', name: 'Neon', thumb: 'neon.png', files: {} },
      ],
      params: [],
    };

    try {
      // 1a. StudioFreeGateCard with default view tracking: 1 element_viewed + 1 element_clicked with paired entry_id
      act(() => {
        root.render(
          createElement(StudioFreeGateCard, {
            pageName: 'creative_studio',
            studioId: 'game',
            modality: 'all',
            cloudCheckout: { modality: 'all', userPlan: 'free' },
            onManageSubscription: vi.fn(),
          }),
        );
      });
      const upgradeLink = container.querySelector<HTMLAnchorElement>('[data-testid="studio-free-gate"] a[href]')!;
      expect(upgradeLink).toBeTruthy();
      act(() => {
        upgradeLink.addEventListener('click', (e) => e.preventDefault(), { once: true });
        upgradeLink.click();
      });
      await flushTrackingV2();

      const gateViews1 = sent.filter((e) => e.event_name === 'element_viewed');
      const gateClicks1 = sent.filter((e) => e.event_name === 'element_clicked');
      expect(gateViews1).toHaveLength(1);
      expect(gateClicks1).toHaveLength(1);
      expect((gateViews1[0]!.properties as Record<string, unknown>).hook_id).toBe('free_limit_gate');
      expect((gateClicks1[0]!.properties as Record<string, unknown>).entry_id).toBe(
        (gateViews1[0]!.properties as Record<string, unknown>).entry_id,
      );

      // 1b. StudioFreeGateCard with suppressViewTracking=true (hosted inside an outer gate wrapper): 0 views + 1 click
      sent.length = 0;
      resetTrackingV2ForTests();
      configureTrackingV2(v2RuntimeConfig());
      act(() => {
        root.render(
          createElement(StudioFreeGateCard, {
            key: 'suppressed',
            pageName: 'creative_studio',
            studioId: 'design',
            modality: 'image',
            suppressViewTracking: true,
            cloudCheckout: { modality: 'image', userPlan: 'free' },
            onManageSubscription: vi.fn(),
          }),
        );
      });
      const upgradeLink2 = container.querySelector<HTMLAnchorElement>('[data-testid="studio-free-gate"] a[href]')!;
      act(() => {
        upgradeLink2.addEventListener('click', (e) => e.preventDefault(), { once: true });
        upgradeLink2.click();
      });
      await flushTrackingV2();
      expect(sent.filter((e) => e.event_name === 'element_viewed')).toHaveLength(0);
      expect(sent.filter((e) => e.event_name === 'element_clicked')).toHaveLength(1);

      // 2. Remix share actions open the toolbar control without being counted as guide clicks.
      sent.length = 0;
      resetShareGuideMemoryForTests();
      resetGameSkinsForTest();
      startAgentEdit('copy-1', 'Make coins sparkle', 'custom', 'chat-1');
      finishAgentEdit('copy-1');
      const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
        x: 10,
        y: 10,
        top: 10,
        left: 10,
        right: 110,
        bottom: 42,
        width: 100,
        height: 32,
        toJSON: () => ({}),
      } as DOMRect);
      const shareTriggerClicked = vi.fn();
      const renderShareChain = (guideGameId: string) => {
        act(() => {
          root.render(
            createElement(
              'div',
              null,
              createElement(
                GameShareGuide,
                { gameId: guideGameId, eligible: true },
                createElement(
                  'button',
                  {
                    type: 'button',
                    className: 'om-sa-share-trigger',
                    onClick: shareTriggerClicked,
                  },
                  'Share',
                ),
              ),
              createElement(GameRemixPanel, {
                mode: 'copy',
                game: sampleGame,
                gameId: 'copy-1',
                title: 'My Gold Miner',
                template: sampleTemplate,
                selection: { skinId: 'neon', params: {} },
                cleared: { level: 1, score: 500, goal: 300 },
                onChangeSelection: vi.fn(),
                onShare: () => openGameShareFromRemix(container.querySelector<HTMLButtonElement>('.om-sa-share-trigger')),
              }),
              createElement(GameRemixChatNote, {
                gameId: 'copy-1',
                chatId: 'chat-1',
                busy: false,
                onSend: vi.fn(),
                onShare: () => openGameShareFromRemix(container.querySelector<HTMLButtonElement>('.om-sa-share-trigger')),
              }),
            ),
          );
        });
      };
      try {
        // 2a. Cleared win card Share with active GameShareGuide
        renderShareChain('copy-guide-1');
        expect(document.body.querySelector('.om-sa-share-guide-bubble')).toBeTruthy();
        const clearedShareBtn = container.querySelector<HTMLButtonElement>('[data-testid="remix-cleared"] button')!;
        expect(clearedShareBtn).toBeTruthy();
        act(() => clearedShareBtn.click());
        await flushTrackingV2();
        expect(shareTriggerClicked).toHaveBeenCalledTimes(1);
        expect(document.body.querySelector('.om-sa-share-guide-bubble')).toBeNull();
        const clearedClicks = sent.filter((e) => e.event_name === 'element_clicked');
        expect(clearedClicks).toHaveLength(1);
        expect(clearedClicks[0]!.properties).toMatchObject({ area: 'game_remix', element: 'share_copy', option_value: 'cleared' });

        // 2b. Panel Share with active GameShareGuide
        sent.length = 0;
        renderShareChain('copy-guide-2');
        expect(document.body.querySelector('.om-sa-share-guide-bubble')).toBeTruthy();
        const panelShareBtn = container.querySelector<HTMLButtonElement>('[data-testid="remix-share"]')!;
        expect(panelShareBtn).toBeTruthy();
        act(() => panelShareBtn.click());
        await flushTrackingV2();
        expect(shareTriggerClicked).toHaveBeenCalledTimes(2);
        const panelClicks = sent.filter((e) => e.event_name === 'element_clicked');
        expect(panelClicks).toHaveLength(1);
        expect(panelClicks[0]!.properties).toMatchObject({ area: 'game_remix', element: 'share_copy', option_value: 'panel' });

        // 2c. GameRemixChatNote "Send to a friend" Share with active GameShareGuide
        sent.length = 0;
        renderShareChain('copy-guide-3');
        expect(document.body.querySelector('.om-sa-share-guide-bubble')).toBeTruthy();
        const chatNoteShareBtn = Array.from(
          container.querySelectorAll<HTMLButtonElement>('[data-testid="remix-agent-done"] button'),
        ).find((b) => b.textContent?.includes('Send to a friend'))!;
        expect(chatNoteShareBtn).toBeTruthy();
        act(() => chatNoteShareBtn.click());
        await flushTrackingV2();
        expect(shareTriggerClicked).toHaveBeenCalledTimes(3);
        const chatNoteClicks = sent.filter((e) => e.event_name === 'element_clicked');
        expect(chatNoteClicks).toHaveLength(1);
        expect(chatNoteClicks[0]!.properties).toMatchObject({ area: 'game_remix', element: 'share_copy', option_value: 'result', work_id: 'copy-1' });

        sent.length = 0;
        renderShareChain('copy-guide-4');
        act(() => container.querySelector<HTMLButtonElement>('.om-sa-share-trigger')!.click());
        await flushTrackingV2();
        const guideClicks = sent.filter((e) => e.event_name === 'element_clicked');
        expect(guideClicks).toHaveLength(1);
        expect(guideClicks[0]!.properties).toMatchObject({ area: 'game_share_guide', element: 'share_from_guide' });
      } finally {
        rectSpy.mockRestore();
        resetGameSkinsForTest();
        resetShareGuideMemoryForTests();
      }

      // 3. The gallery skin strip records its own click and stops propagation to the card cover.
      sent.length = 0;
      const parentTileClicked = vi.fn(() => {
        reportGameClick('game_market', 'open_game', sampleGame);
      });
      act(() => {
        root.render(
          createElement(
            'div',
            { onClick: parentTileClicked },
            createElement(GameSkinStrip, {
              template: sampleTemplate,
              onOpen: () => {
                reportGameRemixClick('skin_option', sampleGame, 'open');
              },
            }),
          ),
        );
      });
      const stripBtn = container.querySelector<HTMLButtonElement>('[data-testid="remix-strip-open"]')!;
      expect(stripBtn).toBeTruthy();
      act(() => stripBtn.click());
      await flushTrackingV2();
      expect(parentTileClicked).not.toHaveBeenCalled();
      const skinClicks = sent.filter((e) => e.event_name === 'element_clicked');
      expect(skinClicks).toHaveLength(1);
      expect((skinClicks[0]!.properties as Record<string, unknown>)).toMatchObject({
        page: 'studio',
        area: 'game_remix',
        element: 'skin_option',
        option_value: 'open',
        work_id: 'gold-miner',
      });

      // 4. Leaderboard chained handlers: open skips duplicate reportGameClick ({ fromLeaderboard: true }) and remix emits 1 click
      sent.length = 0;
      const board = { id: 'market_trends', data: 'live' as const };
      const playShowcaseGame = (game: GameCard, options?: { fromLeaderboard?: boolean }) => {
        if (!options?.fromLeaderboard) reportGameClick('game_market', 'open_game', game);
      };
      reportLeaderboardClick(board, 1, sampleGame);
      playShowcaseGame(sampleGame, { fromLeaderboard: true });
      reportLeaderboardRemix(board, 2, sampleGame);
      await flushTrackingV2();
      const leaderboardClicks = sent.filter((e) => e.event_name === 'element_clicked');
      expect(leaderboardClicks).toHaveLength(2);
      expect(leaderboardClicks[0]!.properties).toMatchObject({
        page: 'studio',
        area: 'game_leaderboard',
        element: 'open',
        option_value: 'market_trends',
        position: 1,
        work_id: 'gold-miner',
      });
      expect(leaderboardClicks[1]!.properties).toMatchObject({
        page: 'studio',
        area: 'game_leaderboard',
        element: 'remix',
        option_value: 'market_trends',
        position: 2,
        work_id: 'gold-miner',
      });

      // 5. ExploreBlackFridayHero emits 1 element_viewed on mount, 1 element_clicked on CTA click, and pairs href handoff params
      sent.length = 0;
      resetTrackingV2ForTests();
      configureTrackingV2(v2RuntimeConfig());
      act(() => {
        root.render(createElement(ExploreBlackFridayHero, { active: true }));
      });
      const heroCta = container.querySelector<HTMLAnchorElement>('[data-bf-hero] a[href]')!;
      expect(heroCta).toBeTruthy();
      act(() => {
        heroCta.addEventListener('click', (e) => e.preventDefault(), { once: true });
        heroCta.click();
      });
      await flushTrackingV2();
      const heroViews = sent.filter((e) => e.event_name === 'element_viewed');
      const heroClicks = sent.filter((e) => e.event_name === 'element_clicked');
      expect(heroViews).toHaveLength(1);
      expect(heroClicks).toHaveLength(1);
      const heroEntryId = String((heroViews[0]!.properties as Record<string, unknown>).entry_id);
      const heroUrl = new URL(heroCta.getAttribute('href')!, 'https://app.open-design.ai');
      expect(heroUrl.searchParams.get('hook_id')).toBe('campaign_cta');
      expect(heroUrl.searchParams.get('entry_id')).toBe(heroEntryId);
      expect((heroViews[0]!.properties as Record<string, unknown>)).toMatchObject({
        page: 'explore',
        area: 'hero',
        element: 'banner',
        hook_id: 'campaign_cta',
      });
      expect((heroClicks[0]!.properties as Record<string, unknown>)).toMatchObject({
        page: 'explore',
        area: 'hero',
        element: 'cta_primary',
        hook_id: 'campaign_cta',
        entry_id: heroEntryId,
      });
    } finally {
      act(() => root.unmount());
    }
  });

  it.each(['before', 'after'])('sends an Explore arrival recorded %s guest hydration without waiting for the batch timer', async timing => {
    const request = Promise.withResolvers<Response>();
    const post = vi.fn((_url: string, _init: RequestInit) => request.promise);
    vi.stubGlobal('fetch', post);
    configureTrackingV2(v2RuntimeConfig());
    if (timing === 'before') setTrackingV2IdentityPending(true);
    else syncMotionTrackingIdentity({ signedIn: false });

    const view = () => trackV2PageViewed({ page: 'explore', scene: 'gallery', load_ms: 0 }, { arrivalKey: 'explore' });
    expect(view()).toBe('queued');
    if (timing === 'before') {
      const pending = flushTrackingV2();
      expect(post).not.toHaveBeenCalled();
      syncMotionTrackingIdentity({ signedIn: false });
      expect(await pending).toBe('empty');
    }

    expect(post).toHaveBeenCalledTimes(1);
    const init = post.mock.calls[0]![1];
    expect(init.keepalive).toBe(true);
    expect(JSON.parse(String(init.body))).toMatchObject({
      expected_authenticated: false,
      events: [{ event_name: 'page_viewed', properties: { page: 'explore', scene: 'gallery', load_ms: 0 } }],
    });
    const guestFlush = flushTrackingV2();
    const account = Promise.withResolvers<Response>();
    post.mockImplementation(() => account.promise);
    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_new', workspaceId: 'ws_new' });
    expect(init.signal?.aborted).toBe(false);
    expect(view()).toBe('duplicate');
    expect(trackingV2PendingCount()).toBe(0);

    trackV2ElementClicked({ page: 'explore', area: 'header', element: 'nav_item', nav_target: 'game' });
    const signedInFlush = flushTrackingV2();
    expect(post).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(post.mock.calls[1]![1].body))).toMatchObject({
      expected_authenticated: true, expected_account_id: 'acct_new', expected_workspace_id: 'ws_new',
      events: [{ event_name: 'element_clicked' }],
    });
    // A late guest response cannot remove, disable or re-send the signed-in batch.
    request.resolve(Response.json({ acceptedCount: 1 }));
    await guestFlush;
    expect(trackingV2PendingCount()).toBe(1);
    const repeatedFlush = flushTrackingV2();
    account.resolve(Response.json({ acceptedCount: 1 }));
    await Promise.all([signedInFlush, repeatedFlush]);
    expect(post).toHaveBeenCalledTimes(2);
    expect(trackingV2PendingCount()).toBe(0);
  });

  it('isolates the guest homepage from queued work events on immediate sign-in', async () => {
    const post = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ acceptedCount: 1 }));
    vi.stubGlobal('fetch', post);
    configureTrackingV2(v2RuntimeConfig());
    syncMotionTrackingIdentity({ signedIn: false });
    trackV2ElementClicked({ page: 'studio', area: 'studio_toolbar', element: 'export', work_id: 'previous' });
    trackV2PageViewed({ page: 'explore', scene: 'gallery' }, { arrivalKey: 'explore' });
    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_new' });
    const init = post.mock.calls[0]![1];
    expect(init.signal?.aborted).toBe(false);
    expect(JSON.parse(String(init.body)).events).toMatchObject([{ event_name: 'page_viewed' }]);
    expect(await flushTrackingV2()).toBe('empty');
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('retries a transient failure once with the same guest event unless signed in (%s)', async signIn => {
    vi.useFakeTimers();
    try {
      const post = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, { status: 503 }));
      vi.stubGlobal('fetch', post);
      configureTrackingV2(v2RuntimeConfig());
      syncMotionTrackingIdentity({ signedIn: false });
      trackV2PageViewed({ page: 'explore', scene: 'gallery' }, { arrivalKey: 'explore' });
      await vi.advanceTimersByTimeAsync(0);
      expect(post).toHaveBeenCalledTimes(1);
      if (signIn) syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_new' });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(post).toHaveBeenCalledTimes(signIn ? 1 : 2);
      if (!signIn) expect(post.mock.calls[1]![1].body).toEqual(post.mock.calls[0]![1].body);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps regular batching outside Explore and drops an explicit stale session rejection without replay', async () => {
    const post = vi.fn(async () => Response.json(
      { accepted: false, acceptedCount: 0, dropped_stale_identity: true }, { status: 202 },
    ));
    vi.stubGlobal('fetch', post);
    configureTrackingV2(v2RuntimeConfig());
    syncMotionTrackingIdentity({ signedIn: false });
    trackV2PageViewed({ page: 'studio', scene: 'game', load_ms: 123 }, { arrivalKey: 'studio:game' });
    trackV2PageViewed({ page: 'explore', scene: 'community' }, { arrivalKey: 'explore:community' });
    expect(post).not.toHaveBeenCalled();
    expect(await flushTrackingV2()).toBe('drop');
    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_next' });
    expect(await flushTrackingV2()).toBe('empty');
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('aborts the guest view on opt-out and ignores its late receipt after re-enabling tracking', async () => {
    const old = Promise.withResolvers<Response>();
    const post = vi.fn((_url: string, _init: RequestInit) => old.promise);
    vi.stubGlobal('fetch', post);
    configureTrackingV2(v2RuntimeConfig());
    syncMotionTrackingIdentity({ signedIn: false });
    trackV2PageViewed({ page: 'explore', scene: 'gallery' }, { arrivalKey: 'explore' });
    const pending = flushTrackingV2();
    setMotionTrackingEnabled(false);
    expect(post.mock.calls[0]![1].signal?.aborted).toBe(true);
    expect(trackV2PageViewed({ page: 'explore', scene: 'gallery' })).toBe('disabled');
    setMotionTrackingEnabled(true);
    trackV2ElementClicked({ page: 'explore', area: 'header', element: 'nav_item', nav_target: 'game' });
    old.resolve(Response.json({ acceptedCount: 1 }));
    await pending;
    expect(trackingV2PendingCount()).toBe(1);
    expect(await flushTrackingV2()).toBe('accepted');
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('clears queued v2 events on sign-in, account switch, and sign-out while keeping od_device_id unrotated', async () => {
    const sentBatches: Array<Array<{ event_name: string }>> = [];
    const fetchSpy = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { events?: Array<{ event_name: string }> };
      sentBatches.push(body.events ?? []);
      return Response.json({ ok: true, acceptedCount: body.events?.length ?? 0 });
    });
    vi.stubGlobal('fetch', fetchSpy);

    const script = document.createElement('script');
    script.id = TRACKING_RUNTIME_CONFIG_ELEMENT_ID;
    script.type = 'application/json';
    script.textContent = JSON.stringify(v2RuntimeConfig());
    document.head.appendChild(script);

    await initializeTracking();
    const initialDeviceId = getOrCreateV2DeviceId();

    // 1. Initial page load of already signed-in user preserves queued page_viewed before first sync.
    expect(trackV2PageViewed({ page: 'explore' }, { arrivalKey: 'explore:init' })).toBe('queued');
    expect(trackingV2PendingCount()).toBe(1);
    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_A' });
    expect(trackingV2PendingCount()).toBe(1);
    await flushTrackingV2();
    expect(sentBatches).toHaveLength(1);
    expect(sentBatches[0]![0]!.event_name).toBe('page_viewed');

    // 2. Account switch (acct_A -> acct_B) clears queued acct_A events without rotating od_device_id.
    expect(
      trackV2ElementClicked({ page: 'studio', area: 'studio_toolbar', element: 'create' }),
    ).toBe('queued');
    expect(trackingV2PendingCount()).toBe(1);
    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_B' });
    expect(trackingV2PendingCount()).toBe(0);
    expect(getOrCreateV2DeviceId()).toBe(initialDeviceId);
    expect(getBrowserTrackingDeviceId()).toBe(initialDeviceId);
    await flushTrackingV2();
    expect(sentBatches).toHaveLength(1);

    // 3. Sign-out (acct_B -> guest) clears queued acct_B events without rotating od_device_id.
    expect(
      trackV2ElementClicked({ page: 'studio', area: 'studio_toolbar', element: 'export' }),
    ).toBe('queued');
    expect(trackingV2PendingCount()).toBe(1);
    syncMotionTrackingIdentity({ signedIn: false });
    expect(trackingV2PendingCount()).toBe(0);
    expect(getOrCreateV2DeviceId()).toBe(initialDeviceId);

    // 4. Sign-in from guest (guest -> acct_C) clears queued guest events before new session cookie flushes.
    expect(
      trackV2ElementClicked({ page: 'explore', area: 'header', element: 'signin' }),
    ).toBe('queued');
    expect(trackingV2PendingCount()).toBe(1);
    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_C' });
    expect(trackingV2PendingCount()).toBe(0);
    expect(getOrCreateV2DeviceId()).toBe(initialDeviceId);

    // 5. Explicit resetMotionTrackingIdentity() clears queued events while keeping od_device_id intact.
    expect(
      trackV2ElementClicked({ page: 'studio', area: 'studio_toolbar', element: 'share' }),
    ).toBe('queued');
    expect(trackingV2PendingCount()).toBe(1);
    resetMotionTrackingIdentity();
    expect(trackingV2PendingCount()).toBe(0);
    expect(getOrCreateV2DeviceId()).toBe(initialDeviceId);
    await flushTrackingV2();
    expect(sentBatches).toHaveLength(1);
  });

  it('Round 2 Fix 4: switching workspace within the same account clears queued v2 events without rotating od_device_id', async () => {
    const sentBatches: Array<Array<{ event_name: string }>> = [];
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { events?: Array<{ event_name: string }> };
      if (body.events) sentBatches.push(body.events);
      return Response.json({ ok: true, acceptedCount: body.events?.length ?? 0 });
    });
    vi.stubGlobal('fetch', fetchSpy);

    const script = document.createElement('script');
    script.id = TRACKING_RUNTIME_CONFIG_ELEMENT_ID;
    script.type = 'application/json';
    script.textContent = JSON.stringify(v2RuntimeConfig());
    document.head.appendChild(script);

    await initializeTracking();
    const initialDeviceId = getOrCreateV2DeviceId();

    // Sync initial user + workspace A.
    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_A', workspaceId: 'ws_1' });
    expect(
      trackV2ElementClicked({ page: 'studio', area: 'studio_toolbar', element: 'create' }),
    ).toBe('queued');
    expect(trackingV2PendingCount()).toBe(1);

    // Re-syncing the same user + workspace A must NOT drop queued events.
    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_A', workspaceId: 'ws_1' });
    expect(trackingV2PendingCount()).toBe(1);

    // Switching workspace (ws_1 -> ws_2) under the same account clears queued events without rotating od_device_id.
    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_A', workspaceId: 'ws_2' });
    expect(trackingV2PendingCount()).toBe(0);
    expect(getOrCreateV2DeviceId()).toBe(initialDeviceId);
    expect(getBrowserTrackingDeviceId()).toBe(initialDeviceId);

    // Subsequent events under ws_2 flush cleanly.
    expect(
      trackV2ElementClicked({ page: 'studio', area: 'studio_toolbar', element: 'export' }),
    ).toBe('queued');
    await flushTrackingV2();
    expect(sentBatches).toHaveLength(1);
    expect(sentBatches[0]![0]!.event_name).toBe('element_clicked');
  });

  it('Round 3 Fix 3: browser flush stamps expected_authenticated, expected_account_id, and expected_workspace_id for cross-tab protection', async () => {
    const sentPayloads: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        sentPayloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return Response.json({ ok: true, acceptedCount: 1 });
      }),
    );

    const script = document.createElement('script');
    script.id = TRACKING_RUNTIME_CONFIG_ELEMENT_ID;
    script.type = 'application/json';
    script.textContent = JSON.stringify(v2RuntimeConfig());
    document.head.appendChild(script);
    await initializeTracking();

    // 1. Signed-in tab stamps expected_authenticated=true, expected_account_id, expected_workspace_id.
    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_tab_1', workspaceId: 'ws_tab_1' });
    expect(
      trackV2ElementClicked({ page: 'studio', area: 'studio_toolbar', element: 'create' }),
    ).toBe('queued');
    await flushTrackingV2();
    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]).toMatchObject({
      expected_authenticated: true,
      expected_account_id: 'acct_tab_1',
      expected_workspace_id: 'ws_tab_1',
    });

    // 2. Signed-out tab stamps expected_authenticated=false and omits account/workspace IDs.
    syncMotionTrackingIdentity({ signedIn: false });
    expect(
      trackV2ElementClicked({ page: 'explore', area: 'header', element: 'signin' }),
    ).toBe('queued');
    await flushTrackingV2();
    expect(sentPayloads).toHaveLength(2);
    expect(sentPayloads[1]?.expected_authenticated).toBe(false);
    expect(sentPayloads[1]?.expected_account_id).toBeUndefined();
    expect(sentPayloads[1]?.expected_workspace_id).toBeUndefined();
  });

  it('Round 3 Fix 4: honors GPC-only suppression and never mints device_id on checkout links when tracking is disabled', () => {
    // 1. Disabled mode (posthogEnabled=false, allowlistEnabled=false, DNT/GPC off) must not mint od_device_id or attach v2 checkout params.
    configureTrackingV2(v2RuntimeConfig({ posthogEnabled: false, allowlistEnabled: false }));
    const disabledParams = new URLSearchParams();
    appendV2CheckoutParams(disabledParams, { hookId: 'header_upgrade', entryId: 'entry_disabled', studio: 'game' });
    expect(disabledParams.get('device_id')).toBeNull();
    expect(disabledParams.get('surface')).toBeNull();
    expect(document.cookie).not.toMatch(/od_device_id=[^;]+/);
    expect(localStorage.getItem('openmotion:tracking:device_id')).toBeNull();

    // 2. GPC-only (globalPrivacyControl=true, doNotTrack='0') suppresses cookies, device_id, event queueing, and checkout params.
    resetTrackingV2ForTests();
    clearAllCookies();
    localStorage.clear();
    const origDnt = Object.getOwnPropertyDescriptor(navigator, 'doNotTrack');
    const origGpc = Object.getOwnPropertyDescriptor(navigator, 'globalPrivacyControl');
    Object.defineProperty(navigator, 'doNotTrack', { value: '0', configurable: true });
    Object.defineProperty(navigator, 'globalPrivacyControl', { value: true, configurable: true });
    try {
      configureTrackingV2(v2RuntimeConfig({ posthogEnabled: true, allowlistEnabled: true }));
      expect(isTrackingV2Active()).toBe(false);
      const captured = captureV2AttributionFromLocation('?utm_source=twitter&od_ref_share=sh_gpc', '');
      expect(captured.deviceId).toBe('');
      expect(document.cookie).not.toMatch(/od_device_id=[^;]+/);
      expect(document.cookie).not.toMatch(/od_first_touch=[^;]+/);
      expect(document.cookie).not.toMatch(/od_last_touch=[^;]+/);
      expect(trackV2PageViewed({ page: 'explore' })).toBe('disabled');
      const gpcParams = new URLSearchParams();
      appendV2CheckoutParams(gpcParams, { hookId: 'header_upgrade', entryId: 'entry_gpc', studio: 'game' });
      expect(gpcParams.get('device_id')).toBeNull();
      expect(gpcParams.get('surface')).toBeNull();

      // Round 4 Fix 3: launch modal must not copy URL device_id / od_device_id when GPC-only is active.
      const gpcPlanUrl = new URL(
        buildMagi2ConsolePlanUrl('entry_gpc_modal', {
          locationHref: 'https://app.open-design.ai/explore?device_id=11111111-1111-4111-8111-111111111111&od_device_id=22222222-2222-4222-8222-222222222222&utm_source=test',
        }),
      );
      expect(gpcPlanUrl.searchParams.get('device_id')).toBeNull();
      expect(gpcPlanUrl.searchParams.get('od_device_id')).toBeNull();
    } finally {
      if (origDnt) Object.defineProperty(navigator, 'doNotTrack', origDnt);
      else delete (navigator as { doNotTrack?: unknown }).doNotTrack;
      if (origGpc) Object.defineProperty(navigator, 'globalPrivacyControl', origGpc);
      else delete (navigator as { globalPrivacyControl?: unknown }).globalPrivacyControl;
    }

    // Round 4 Fix 3: launch modal must not copy URL device_id / od_device_id when tracking is disabled.
    resetTrackingV2ForTests();
    configureTrackingV2(v2RuntimeConfig({ posthogEnabled: false, allowlistEnabled: false }));
    const disabledPlanUrl = new URL(
      buildMagi2ConsolePlanUrl('entry_disabled_modal', {
        locationHref: 'https://app.open-design.ai/explore?device_id=11111111-1111-4111-8111-111111111111&od_device_id=22222222-2222-4222-8222-222222222222',
      }),
    );
    expect(disabledPlanUrl.searchParams.get('device_id')).toBeNull();
    expect(disabledPlanUrl.searchParams.get('od_device_id')).toBeNull();
  });

  it('Round 4 Fix 4: pre-hydration pending identity defers flushing and never enqueues or retroactively stamps work_id events', async () => {
    const sentPayloads: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        sentPayloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return Response.json({ ok: true, acceptedCount: 1 });
      }),
    );

    const script = document.createElement('script');
    script.id = TRACKING_RUNTIME_CONFIG_ELEMENT_ID;
    script.type = 'application/json';
    script.textContent = JSON.stringify(v2RuntimeConfig());
    document.head.appendChild(script);
    await initializeTracking();

    // 1. Even if a work_id event was queued before auth hydration began, it must NOT be retroactively stamped onto resolved account.
    expect(
      trackV2ElementClicked({ page: 'studio', area: 'studio_toolbar', element: 'export', work_id: 'work_cached_from_prev_user' }),
    ).toBe('queued');

    // 2. While auth hydration is pending, entity-scoped events are blocked and flush defers (never sends unguarded batch).
    setTrackingV2IdentityPending(true);
    expect(
      trackV2WorkLoadFinished({
        load_id: 'load_pre_auth_1',
        work_id: 'work_cached_from_prev_user',
        load_scene: 'studio_editor',
        outcome: 'success',
        duration_ms: 42,
      }),
    ).toBe('disabled');
    expect(trackV2PageViewed({ page: 'explore' }, { arrivalKey: 'explore:pre-auth' })).toBe('queued');
    expect(await flushTrackingV2()).toBe('empty');
    expect(sentPayloads).toHaveLength(0);

    // 3. Once auth hydration resolves, pre-hydration work_id events are stripped; only benign page_viewed flushes with expected_* guards.
    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_hydrated', workspaceId: 'ws_hydrated' });
    await flushTrackingV2();
    expect(sentPayloads).toHaveLength(1);
    const payload = sentPayloads[0]!;
    expect(payload).toMatchObject({
      expected_authenticated: true,
      expected_account_id: 'acct_hydrated',
      expected_workspace_id: 'ws_hydrated',
    });
    const events = payload.events as Array<{ event_name: string; properties: Record<string, unknown> }>;
    expect(events).toHaveLength(1);
    expect(events[0]!.event_name).toBe('page_viewed');
    expect(events[0]!.properties.work_id).toBeUndefined();
  });

  it('wires v2 checkout handoff params into subscription URLs, persists od_v2_auth_ctx strictly on click, and suppresses under DNT/GPC/disabled', () => {
    expect(V2_SURFACES).toContain('other');

    const readAuthCtxCookie = (): Record<string, unknown> | undefined => {
      const match = document.cookie
        .split(';')
        .map((part) => part.trim())
        .find((part) => part.startsWith('od_v2_auth_ctx='));
      if (!match) return undefined;
      const raw = match.slice('od_v2_auth_ctx='.length);
      if (!raw) return undefined;
      return JSON.parse(decodeURIComponent(raw)) as Record<string, unknown>;
    };

    configureTrackingV2(v2RuntimeConfig());
    const deviceId = getOrCreateV2DeviceId();

    // 1. Render-time pricing/subscription/modal URL generation appends v2 query params
    //    WITHOUT writing od_v2_auth_ctx cookie.
    const renderSubUrl = new URL(buildSubscriptionUrl('https://open-design.ai', 'openmotion_manage_subscription'));
    expect(renderSubUrl.searchParams.get('surface')).toBe('cloud_web');
    expect(renderSubUrl.searchParams.get('device_id')).toBe(deviceId);
    expect(renderSubUrl.searchParams.get('hook_id')).toBe('workspace_upgrade');
    expect(renderSubUrl.searchParams.get('entry_id')).toBe(renderSubUrl.searchParams.get('od_entry_id'));
    expect(renderSubUrl.searchParams.get('test_run_id')).toBe('55555555-5555-4555-8555-555555555555');

    const renderPricingUrl = new URL(
      campaignPricingUrl('zh-CN', 'opengame_bf_banner', 'ent_render_only', { studioId: 'game', modality: 'all' }),
    );
    expect(renderPricingUrl.searchParams.get('surface')).toBe('cloud_web');
    expect(renderPricingUrl.searchParams.get('entry_id')).toBe('ent_render_only');
    buildMagi2ConsolePlanUrl('ent_magi_render', { locationHref: 'https://app.open-design.ai/explore' });
    expect(readAuthCtxCookie()).toBeUndefined();

    // 2. Click-time buildCloudSubscriptionUrl appends all v2 checkout params AND writes od_v2_auth_ctx cookie.
    const cloudSubUrl = new URL(
      buildCloudSubscriptionUrl(
        {
          hookId: 'settings_subscription',
          entryId: '11111111-2222-4333-8444-555555555555',
          studioId: 'game',
          modality: 'all',
        },
        { state: 'signed-in', authMode: 'oidc', appUserId: 'usr_1' },
      ),
    );
    expect(cloudSubUrl.pathname).toBe('/auth/upgrade-handoff');
    expect(cloudSubUrl.searchParams.get('surface')).toBe('cloud_web');
    expect(cloudSubUrl.searchParams.get('device_id')).toBe(deviceId);
    expect(cloudSubUrl.searchParams.get('hook_id')).toBe('workspace_upgrade');
    expect(cloudSubUrl.searchParams.get('entry_id')).toBe('11111111-2222-4333-8444-555555555555');
    expect(cloudSubUrl.searchParams.get('studio')).toBe('game');
    expect(cloudSubUrl.searchParams.get('work_type')).toBe('game');
    expect(readAuthCtxCookie()).toMatchObject({
      surface: 'cloud_web',
      device_id: deviceId,
      hook_id: 'workspace_upgrade',
      entry_id: '11111111-2222-4333-8444-555555555555',
      studio: 'game',
      work_type: 'game',
      test_run_id: '55555555-5555-4555-8555-555555555555',
    });

    // 3. Click-time campaignPricingHref & buildSubscriptionUrl(persistAuthContext: true) write od_v2_auth_ctx.
    clearAllCookies();
    const clickPricingHref = new URL(
      campaignPricingHref('zh-CN', 'opengame_header_pricing', 'ent_click_pricing', false, {
        persistAuthContext: true,
      }),
    );
    expect(clickPricingHref.searchParams.get('surface')).toBe('cloud_web');
    expect(readAuthCtxCookie()).toMatchObject({
      surface: 'cloud_web',
      hook_id: 'pricing_cta',
      entry_id: 'ent_click_pricing',
    });

    clearAllCookies();
    const clickSubUrl = new URL(
      buildSubscriptionUrl('https://open-design.ai', 'openmotion_manage_subscription', {
        persistAuthContext: true,
      }),
    );
    expect(readAuthCtxCookie()).toMatchObject({
      surface: 'cloud_web',
      hook_id: 'workspace_upgrade',
      entry_id: clickSubUrl.searchParams.get('entry_id'),
    });

    // 4. Disabled mode and DNT/GPC suppress BOTH v2 params and od_v2_auth_ctx cookie even with persistAuthContext: true.
    clearAllCookies();
    resetTrackingV2ForTests();
    configureTrackingV2(v2RuntimeConfig({ posthogEnabled: false, allowlistEnabled: false }));
    const disabledCloudSub = new URL(
      buildCloudSubscriptionUrl(
        { hookId: 'settings_subscription', entryId: 'ent_disabled_sub', studioId: 'game', modality: 'all' },
        { state: 'signed-in', authMode: 'oidc', appUserId: 'usr_1' },
      ),
    );
    expect(disabledCloudSub.searchParams.get('surface')).toBeNull();
    expect(disabledCloudSub.searchParams.get('device_id')).toBeNull();
    expect(readAuthCtxCookie()).toBeUndefined();

    clearAllCookies();
    resetTrackingV2ForTests();
    const origDnt = Object.getOwnPropertyDescriptor(navigator, 'doNotTrack');
    Object.defineProperty(navigator, 'doNotTrack', { value: '1', configurable: true });
    try {
      configureTrackingV2(v2RuntimeConfig({ posthogEnabled: true, allowlistEnabled: true }));
      const dntPricing = new URL(
        campaignPricingUrl('en', 'opengame_bf_banner', 'ent_dnt_click', {
          studioId: 'game',
          modality: 'all',
          persistAuthContext: true,
        }),
      );
      expect(dntPricing.searchParams.get('surface')).toBeNull();
      expect(dntPricing.searchParams.get('device_id')).toBeNull();
      expect(readAuthCtxCookie()).toBeUndefined();
    } finally {
      if (origDnt) Object.defineProperty(navigator, 'doNotTrack', origDnt);
      else delete (navigator as { doNotTrack?: unknown }).doNotTrack;
    }
  });

  it('propagates local-agent landing UTMs across SPA routes within the same visit, expires on visit rollover, and honors DNT', async () => {
    const batches: Array<{ device_id: string; events: Array<Record<string, unknown>> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        batches.push(JSON.parse(String(init?.body ?? '{}')));
        return Response.json({ ok: true });
      }),
    );

    configureTrackingV2(v2RuntimeConfig());

    // 1. User lands on Game Studio via WorkBuddy MCP link.
    const tLanding = new Date(2026, 11, 8, 10, 0, 0);
    const landed = captureV2AttributionFromLocation(
      '?game=g_1&utm_source=local_agent&utm_medium=mcp&utm_campaign=workbuddy&utm_content=game_studio',
      '',
      tLanding,
    );
    expect(landed.utmSource).toBe('local_agent');
    expect(landed.utmMedium).toBe('mcp');
    expect(landed.utmCampaign).toBe('workbuddy');
    expect(landed.utmContent).toBe('game_studio');

    // 2. User navigates inside the SPA to Explore (/explore) and Super Agent (/agent) with empty query string
    //    within the same 30m visit: visit-scoped UTM propagates to page_viewed automatically.
    const tExplore = new Date(2026, 11, 8, 10, 5, 0);
    const exploreAttr = captureV2AttributionFromLocation('', '', tExplore);
    expect(exploreAttr.utmSource).toBe('local_agent');
    expect(exploreAttr.utmMedium).toBe('mcp');
    expect(exploreAttr.utmCampaign).toBe('workbuddy');
    expect(exploreAttr.utmContent).toBe('game_studio');

    trackV2PageViewed(
      {
        page: 'explore',
        referrer_kind: exploreAttr.referrerKind,
        utm_source: exploreAttr.utmSource,
        utm_medium: exploreAttr.utmMedium,
        utm_campaign: exploreAttr.utmCampaign,
        utm_content: exploreAttr.utmContent,
      },
      { studio: 'none', workType: 'none', arrivalKey: 'explore:home' },
    );
    await flushTrackingV2();
    const exploreProps = batches[0]?.events[0]?.properties as Record<string, unknown>;
    expect(exploreProps?.page).toBe('explore');
    expect(exploreProps?.utm_source).toBe('local_agent');
    expect(exploreProps?.utm_medium).toBe('mcp');
    expect(exploreProps?.utm_campaign).toBe('workbuddy');
    expect(exploreProps?.utm_content).toBe('game_studio');

    // 3. A new explicit UTM landing in the same visit replaces the entire visit UTM tuple (no stale campaign bleed).
    const tGoogle = new Date(2026, 11, 8, 10, 10, 0);
    const googleAttr = captureV2AttributionFromLocation('?utm_source=google', 'https://www.google.com/', tGoogle);
    expect(googleAttr.utmSource).toBe('google');
    expect(googleAttr.utmCampaign).toBeUndefined();
    const afterGoogle = captureV2AttributionFromLocation('', '', new Date(2026, 11, 8, 10, 12, 0));
    expect(afterGoogle.utmSource).toBe('google');
    expect(afterGoogle.utmCampaign).toBeUndefined();

    // 4. After 30m inactivity rollover, visit_id rotates and visit-scoped UTM expires cleanly.
    const tExpired = new Date(2026, 11, 8, 10, 50, 0);
    const expiredAttr = captureV2AttributionFromLocation('', '', tExpired);
    expect(expiredAttr.utmSource).toBeUndefined();
    expect(expiredAttr.utmCampaign).toBeUndefined();
    expect(sessionStorage.getItem('od_v2_visit_utm')).toBeNull();

    // 5. DNT=1 writes zero sessionStorage visit UTM and never leaks stale state.
    const origDnt = Object.getOwnPropertyDescriptor(navigator, 'doNotTrack');
    Object.defineProperty(navigator, 'doNotTrack', { value: '1', configurable: true });
    try {
      const dntLanded = captureV2AttributionFromLocation(
        '?utm_source=local_agent&utm_medium=mcp&utm_campaign=codex',
        '',
        new Date(2026, 11, 8, 11, 0, 0),
      );
      expect(dntLanded.utmSource).toBe('local_agent');
      expect(sessionStorage.getItem('od_v2_visit_utm')).toBeNull();
      const dntNext = captureV2AttributionFromLocation('', '', new Date(2026, 11, 8, 11, 1, 0));
      expect(dntNext.utmSource).toBeUndefined();
    } finally {
      if (origDnt) Object.defineProperty(navigator, 'doNotTrack', origDnt);
      else delete (navigator as { doNotTrack?: unknown }).doNotTrack;
    }
  });

  it('auto-propagates active page scene to element events, dedups element_viewed per scene, and preserves 1-based position', async () => {
    const sent: Array<{ event_name: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          events?: Array<{ event_name: string; properties: Record<string, unknown> }>;
        };
        sent.push(...(parsed.events ?? []));
        return Response.json({ ok: true });
      }),
    );
    configureTrackingV2(v2RuntimeConfig());

    expect(
      trackV2PageViewed(
        { page: 'home', scene: 'image' },
        { studio: 'super_agent', workType: 'none', arrivalKey: 'home:agent:image' },
      ),
    ).toBe('queued');
    expect(
      trackV2ElementViewed(
        { page: 'home', area: 'prompt_starters', element: 'starter_prompt', position: 1 },
        { studio: 'super_agent', workType: 'none' },
      ),
    ).toBe('queued');
    // Same scene + area + element deduplicates cleanly.
    expect(
      trackV2ElementViewed(
        { page: 'home', area: 'prompt_starters', element: 'starter_prompt', position: 1 },
        { studio: 'super_agent', workType: 'none' },
      ),
    ).toBe('duplicate');
    expect(
      trackV2ElementClicked(
        { page: 'home', area: 'prompt_starters', element: 'starter_prompt', position: 1 },
        { studio: 'super_agent', workType: 'none' },
      ),
    ).toBe('queued');
    // 0-based position is omitted by 1-based validation while 1-based position is preserved.
    expect(
      trackV2ElementClicked(
        { page: 'home', area: 'prompt_starters', element: 'starter_prompt', position: 0 },
        { studio: 'super_agent', workType: 'none' },
      ),
    ).toBe('queued');

    // Switching active page scene updates auto-propagated scene and allows a fresh per-scene view.
    expect(
      trackV2PageViewed(
        { page: 'home', scene: 'audio' },
        { studio: 'super_agent', workType: 'none', arrivalKey: 'home:agent:audio' },
      ),
    ).toBe('queued');
    expect(
      trackV2ElementViewed(
        { page: 'home', area: 'prompt_starters', element: 'starter_prompt', position: 1 },
        { studio: 'super_agent', workType: 'none' },
      ),
    ).toBe('queued');
    // Mismatched page must not inherit activePageScene from a different page.
    expect(
      trackV2ElementClicked(
        { page: 'studio', area: 'command_palette', element: 'open_palette' },
        { studio: 'none', workType: 'none' },
      ),
    ).toBe('queued');
    // Distinct viewKeys containing ':' must not collide in element_viewed dedup.
    expect(
      trackV2ElementViewed(
        { page: 'studio', scene: 'workflows', area: 'workflow_hub', element: 'detail' },
        { studio: 'motion', workType: 'motion', viewKey: 'detail:scene_a:filter_1' },
      ),
    ).toBe('queued');
    expect(
      trackV2ElementViewed(
        { page: 'studio', scene: 'workflows', area: 'workflow_hub', element: 'detail' },
        { studio: 'motion', workType: 'motion', viewKey: 'detail:scene_b:filter_2' },
      ),
    ).toBe('queued');
    // Clearing active page context (e.g. navigating to a 404 route) prevents stale scene carryover
    // AND resets arrival dedup so returning to the prior route restores activePageScene.
    clearV2ActivePageContext();
    expect(
      trackV2ElementClicked(
        { page: 'home', area: 'top_nav', element: 'nav_item' },
        { studio: 'none', workType: 'none' },
      ),
    ).toBe('queued');
    expect(
      trackV2PageViewed(
        { page: 'chat', scene: 'game' },
        { studio: 'super_agent', workType: 'game', arrivalKey: 'chat:chat-7' },
      ),
    ).toBe('queued');
    // Changing scene under the same chat arrivalKey stays deduped for page_viewed while refreshing activePageScene.
    expect(
      trackV2PageViewed(
        { page: 'chat', scene: 'design' },
        { studio: 'super_agent', workType: 'design', arrivalKey: 'chat:chat-7' },
      ),
    ).toBe('duplicate');
    expect(
      trackV2ElementClicked(
        { page: 'chat', area: 'prompt_starters', element: 'starter_prompt' },
        { studio: 'super_agent', workType: 'design' },
      ),
    ).toBe('queued');
    // Explicit scene overrides activePageScene.
    expect(
      trackV2ElementClicked(
        { page: 'studio', scene: 'video', area: 'cinema_hero', element: 'create', position: 2 },
        { studio: 'motion', workType: 'motion' },
      ),
    ).toBe('queued');

    expect(await flushTrackingV2()).toBe('accepted');
    const views = sent.filter((e) => e.event_name === 'element_viewed').map((e) => e.properties);
    const clicks = sent.filter((e) => e.event_name === 'element_clicked').map((e) => e.properties);
    expect(views).toEqual([
      { page: 'home', scene: 'image', area: 'prompt_starters', element: 'starter_prompt', position: 1 },
      { page: 'home', scene: 'audio', area: 'prompt_starters', element: 'starter_prompt', position: 1 },
      { page: 'studio', scene: 'workflows', area: 'workflow_hub', element: 'detail' },
      { page: 'studio', scene: 'workflows', area: 'workflow_hub', element: 'detail' },
    ]);
    expect(clicks).toEqual([
      { page: 'home', scene: 'image', area: 'prompt_starters', element: 'starter_prompt', position: 1 },
      { page: 'home', scene: 'image', area: 'prompt_starters', element: 'starter_prompt' },
      { page: 'studio', area: 'command_palette', element: 'open_palette' },
      { page: 'home', area: 'top_nav', element: 'nav_item' },
      { page: 'chat', scene: 'design', area: 'prompt_starters', element: 'starter_prompt' },
      { page: 'studio', scene: 'video', area: 'cinema_hero', element: 'create', position: 2 },
    ]);
  });

  it('resolves Super Agent 12 modes, work_detail arrivals, /explore/community, and Emerald Atelier studio scenes', () => {
    const baseCtx = { templatesPage: false, standaloneMcp: false };

    const modeExpectations: ReadonlyArray<[string, 'home' | 'studio', string, string, string]> = [
      ['game', 'studio', 'game', 'game', 'game'],
      ['design', 'studio', 'design', 'design', 'design'],
      ['motion', 'studio', 'video', 'motion', 'motion'],
      ['media', 'home', 'video', 'super_agent', 'motion'],
      ['website', 'home', 'website', 'super_agent', 'website'],
      ['deck', 'home', 'deck', 'super_agent', 'ppt'],
      ['image', 'home', 'image', 'super_agent', 'none'],
      ['audio', 'home', 'audio', 'super_agent', 'none'],
      ['document', 'home', 'document', 'super_agent', 'none'],
      ['coding', 'home', 'coding', 'super_agent', 'none'],
      ['research', 'home', 'research', 'super_agent', 'none'],
      ['visualization', 'home', 'visualization', 'super_agent', 'none'],
    ];
    for (const [mode, expectedPage, expectedScene, expectedStudio, expectedWorkType] of modeExpectations) {
      const arrival = resolveV2PageArrival(
        { ...readWorkspacePage('', '', '/agent'), superAgent: true, superAgentMode: mode as never },
        baseCtx,
      );
      expect(arrival).toMatchObject({
        page: expectedPage,
        scene: expectedScene,
        studio: expectedStudio,
        workType: expectedWorkType,
        arrivalKey: expectedPage === 'studio' ? `studio:agent:${mode}` : `home:agent:${mode}`,
      });
    }

    // Default Super Agent composer vs active chat
    expect(resolveV2PageArrival(readWorkspacePage('', '', '/agent'), baseCtx)).toMatchObject({
      page: 'home',
      scene: 'composer',
      arrivalKey: 'home:agent',
    });
    expect(
      resolveV2PageArrival(
        { ...readWorkspacePage('', '', '/agent'), superAgent: true, superAgentChat: 'chat-42' },
        baseCtx,
      ),
    ).toMatchObject({
      page: 'chat',
      scene: 'agent',
      arrivalKey: 'chat:chat-42',
    });

    // work_detail arrivals across game, design, and assets
    expect(
      resolveV2PageArrival(
        { ...readWorkspacePage('', '', '/agent'), superAgent: true, gameId: 'game-99' },
        baseCtx,
      ),
    ).toMatchObject({
      page: 'work_detail',
      scene: 'game',
      studio: 'game',
      workType: 'game',
      workId: 'game-99',
      arrivalKey: 'work_detail:game:game-99',
    });
    expect(
      resolveV2PageArrival(
        { ...readWorkspacePage('', '', '/studios/game'), gameId: 'game-88' },
        baseCtx,
      ),
    ).toMatchObject({
      page: 'work_detail',
      scene: 'game',
      workId: 'game-88',
      arrivalKey: 'work_detail:game:game-88',
    });
    for (const newsPage of [
      { ...readWorkspacePage('', '', '/studios/game'), gameNews: true },
      readWorkspacePage('?mode=game&view=news', '', '/agent'),
    ]) {
      expect(resolveV2PageArrival(newsPage, baseCtx)).toMatchObject({
        page: 'studio', scene: 'community', studio: 'game', workType: 'game', arrivalKey: 'studio:game:community',
      });
    }
    for (const templatesPage of [
      { ...readWorkspacePage('', '', '/studios/game'), gameTemplates: true },
      readWorkspacePage('?mode=game&view=templates', '', '/agent'),
    ]) {
      expect(resolveV2PageArrival(templatesPage, baseCtx)).toMatchObject({
        page: 'studio', scene: 'templates', studio: 'game', workType: 'game', arrivalKey: 'studio:game:templates',
      });
    }
    expect(
      resolveV2PageArrival(
        { ...readWorkspacePage('', '', '/design'), designScene: 'prototype', designProject: 'proj-7' },
        baseCtx,
      ),
    ).toMatchObject({
      page: 'work_detail',
      scene: 'design',
      studio: 'design',
      workType: 'design',
      workId: 'proj-7',
      arrivalKey: 'work_detail:design:proj-7',
    });
    expect(
      resolveV2PageArrival(
        { ...readWorkspacePage('', '', '/assets'), assets: true, assetId: 'asset-5' },
        baseCtx,
      ),
    ).toMatchObject({
      page: 'work_detail',
      scene: 'my_works',
      workId: 'asset-5',
      arrivalKey: 'work_detail:asset:asset-5',
    });

    // /explore/community distinguishes from /explore gallery
    expect(
      resolveV2PageArrival(readWorkspacePage('', '', '/explore/community'), {
        ...baseCtx,
        pathname: '/explore/community',
      }),
    ).toMatchObject({
      page: 'explore',
      scene: 'community',
      arrivalKey: 'explore:community',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('?medium=game', '', '/explore'), {
        ...baseCtx,
        pathname: '/explore',
      }),
    ).toMatchObject({
      page: 'explore',
      scene: 'gallery',
      arrivalKey: 'explore',
    });

    // Emerald Atelier Image / Video / Sound studio scenes, HTML Design Studio, Workflows, and Model Hub vs Model Overview
    expect(resolveV2PageArrival(readWorkspacePage('', '', '/create/text-to-image'), baseCtx)).toMatchObject({
      page: 'studio',
      scene: 'image',
      studio: 'design',
      workType: 'design',
      arrivalKey: 'studio:image',
    });
    expect(resolveV2PageArrival(readWorkspacePage('', '', '/cinema/text-to-video'), baseCtx)).toMatchObject({
      page: 'studio',
      scene: 'video',
      studio: 'motion',
      workType: 'motion',
      arrivalKey: 'studio:cinema',
    });
    expect(resolveV2PageArrival(readWorkspacePage('', '', '/sound'), baseCtx)).toMatchObject({
      page: 'studio',
      scene: 'audio',
      studio: 'motion',
      workType: 'other',
      arrivalKey: 'studio:sound',
    });
    expect(resolveV2PageArrival(readWorkspacePage('', '', '/studios/design'), baseCtx)).toMatchObject({
      page: 'studio',
      scene: 'design',
      studio: 'design',
      workType: 'design',
      arrivalKey: 'studio:design',
    });
    expect(
      resolveV2PageArrival({ ...readWorkspacePage('', '', '/scenarios'), scenarioHub: true }, baseCtx),
    ).toMatchObject({
      page: 'studio',
      scene: 'workflows',
      arrivalKey: 'studio:scenarios',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('', '', '/model-hub/nano-banana-3'), baseCtx),
    ).toMatchObject({
      page: 'explore',
      scene: 'model_hub',
      arrivalKey: 'explore:model-hub:nano-banana-3',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('?page=model&model=video'), baseCtx),
    ).toMatchObject({
      page: 'explore',
      scene: 'overview',
      arrivalKey: 'explore:model-overview:video',
    });

    // Odi (/odi) maps to chat/odi with studio='odi' and Channels (/channels, /settings/channels) maps to settings/channels
    const odiPage = readWorkspacePage('', '', '/odi');
    expect(resolveNavTrackingPage(odiPage, baseCtx)).toBe('creative_studio');
    expect(resolveV2PageArrival(odiPage, { ...baseCtx, pathname: '/odi' })).toEqual({
      arrivalKey: 'chat:odi',
      page: 'chat',
      scene: 'odi',
      studio: 'odi',
      workType: 'none',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('', '', '/channels'), { ...baseCtx, pathname: '/channels' }),
    ).toEqual({
      arrivalKey: 'settings:channels',
      page: 'settings',
      scene: 'channels',
      studio: 'none',
      workType: 'none',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('', '', '/settings/channels'), {
        ...baseCtx,
        pathname: '/settings/channels',
      }),
    ).toEqual({
      arrivalKey: 'settings:channels',
      page: 'settings',
      scene: 'channels',
      studio: 'none',
      workType: 'none',
    });
  });
});

describe('OpenDesign Tracking v2 — OPEND-6953 Track 2 regressions (R1, R2, R5, R7)', () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;

  beforeEach(() => {
    resetAccountSummaryCacheForTest();
    vi.mocked(gatewayRequest).mockResolvedValue({ state: 'signed-out', authMode: 'hosted' });
    resetMotionTrackingIdentity();
    resetMotionTrackingForTests();
    resetTrackingV2ForTests();
    resetBlackFridayImpression();
    resetBannerDismissal();
    clearCommunityTabRequest();
    clearAllCookies();
    localStorage.clear();
    sessionStorage.clear();
    setCloudFeatureOverridesForTest(null);
    setCachedCloudDisklessMode(null);
    document.head.querySelector(`#${TRACKING_RUNTIME_CONFIG_ELEMENT_ID}`)?.remove();
    Object.defineProperty(navigator, 'doNotTrack', { value: '0', configurable: true });
    window.history.replaceState({}, '', '/');
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    host?.remove();
    host = null;
    resetAccountSummaryCacheForTest();
    vi.mocked(gatewayRequest).mockResolvedValue({});
    resetMotionTrackingIdentity();
    resetMotionTrackingForTests();
    resetTrackingV2ForTests();
    resetBlackFridayImpression();
    resetBannerDismissal();
    clearCommunityTabRequest();
    clearAllCookies();
    localStorage.clear();
    sessionStorage.clear();
    setCloudFeatureOverridesForTest(null);
    setCachedCloudDisklessMode(null);
    document.head.querySelector(`#${TRACKING_RUNTIME_CONFIG_ELEMENT_ID}`)?.remove();
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function stubTrackingFetch() {
    const batches: Array<Record<string, unknown>> = [];
    const events: Array<{ event_name: string; studio: string; work_type: string; properties: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : String((input as Request)?.url ?? '');
        if (url.includes('/motion-api/tracking') && init?.body && typeof init.body === 'string') {
          const parsed = JSON.parse(init.body) as Record<string, unknown>;
          batches.push(parsed);
          const list = Array.isArray(parsed.events) ? (parsed.events as typeof events) : [];
          events.push(...list);
          return Response.json({ ok: true, acceptedCount: list.length });
        }
        return Response.json({ projects: [], sessions: [], activeId: null });
      }),
    );
    return { batches, events };
  }

  it('sends one guest homepage view from the Explore route before a rapid sign-in', async () => {
    const { events, batches } = stubTrackingFetch();
    window.history.replaceState({}, '', '/explore');
    configureTrackingV2(v2RuntimeConfig());
    syncMotionTrackingIdentity({ signedIn: false });
    await act(async () => {
      root!.render(createElement(WorkspaceFrame, { waitForSaves: async () => {} }, createElement('div')));
    });
    expect(batches.find(batch => batch.expected_authenticated === false)).toBeDefined();
    syncMotionTrackingIdentity({ signedIn: true, userId: 'new_user' });
    await flushTrackingV2();
    const views = events.filter(event => event.event_name === 'page_viewed');
    expect(views).toHaveLength(1);
    expect(views[0]?.properties).toMatchObject({ page: 'explore', scene: 'gallery' });
  });

  it('R1: WorkspaceFrame syncs V2RouteContext and active page context before child useEffect on cold load and SPA transitions', { timeout: 10_000 }, async () => {
    const { events } = stubTrackingFetch();
    setCloudFeatureOverridesForTest({ gameStudio: true });
    window.history.replaceState({}, '', '/studios/game');
    configureTrackingV2(v2RuntimeConfig());

    const observedInEffect: Array<{
      ctxPage: string;
      ctxScene: string | undefined;
      activePage: string | undefined;
      activeScene: string | undefined;
    }> = [];

    function RouteProbe() {
      const routeCtx = useV2RouteContext();
      useEffect(() => {
        const active = getV2ActivePageContext();
        observedInEffect.push({
          ctxPage: routeCtx.page,
          ctxScene: routeCtx.scene,
          activePage: active.page,
          activeScene: active.scene,
        });
      }, [routeCtx.page, routeCtx.scene]);
      return createElement(
        'div',
        null,
        createElement(StudioFreeGateCard, { studioId: 'game', modality: 'game', trackingPage: 'explore' }),
        createElement(BlackFridayTopBanner, { onClose: () => {}, trackingPage: 'explore' }),
      );
    }

    await act(async () => {
      root!.render(createElement(WorkspaceFrame, { waitForSaves: async () => {} }, createElement(RouteProbe)));
    });
    await act(async () => { await Promise.resolve(); });
    await flushTrackingV2();

    expect(observedInEffect[0]).toEqual({
      ctxPage: 'studio',
      ctxScene: 'game',
      activePage: 'studio',
      activeScene: 'game',
    });

    const freeGateViews = events.filter(
      e => e.event_name === 'element_viewed' && e.properties.area === 'entitlement_gate',
    );
    expect(freeGateViews).toHaveLength(1);
    expect(freeGateViews[0]!.properties).toMatchObject({ page: 'studio', scene: 'game' });

    const bannerViews = events.filter(
      e => e.event_name === 'element_viewed' && e.properties.area === 'campaign_banner',
    );
    expect(bannerViews).toHaveLength(1);
    expect(bannerViews[0]!.properties).toMatchObject({ page: 'studio', scene: 'game' });

    // SPA transition to /explore/community updates V2RouteContext and active page synchronously before child useEffect.
    const beforeNavigation = observedInEffect.length;
    await act(() => navigateWorkspaceHistory('/explore/community'));

    // The route can suspend while its modules load. Assert the first child effect after navigation.
    await act(() => vi.dynamicImportSettled());
    await vi.waitFor(() => expect(observedInEffect.length).toBeGreaterThan(beforeNavigation), { timeout: 5_000 });
    await flushTrackingV2();
    expect(observedInEffect[beforeNavigation]).toEqual({
      ctxPage: 'explore',
      ctxScene: 'community',
      activePage: 'explore',
      activeScene: 'community',
    });
  });

  it('R1 + KeepAlive: inactive KeepAliveSlot freezes V2RouteContext with zero re-renders on foreign route changes and suppresses ghost views', async () => {
    const { events } = stubTrackingFetch();
    configureTrackingV2(v2RuntimeConfig());

    let childRenders = 0;
    const snapshots: Array<{ page: string; scene?: string; suppressed: boolean }> = [];

    const FrozenChild = memo(function FrozenChild() {
      childRenders += 1;
      const routeCtx = useV2RouteContext();
      snapshots.push({ page: routeCtx.page, scene: routeCtx.scene, suppressed: routeCtx.suppressed });
      useEffect(() => {
        if (routeCtx.suppressed) return;
        trackV2ElementViewed(
          { page: routeCtx.page, ...(routeCtx.scene ? { scene: routeCtx.scene } : {}), area: 'template_library', element: 'open_template' },
          { viewKey: 'keepalive_probe' },
        );
      }, [routeCtx.page, routeCtx.scene, routeCtx.suppressed]);
      return createElement('div', null, `${routeCtx.page}:${routeCtx.suppressed}`);
    });

    const visited = new Set<'explore'>(['explore']);
    const exploreCtx: V2RouteContextValue = {
      arrival: { arrivalKey: 'explore', page: 'explore', scene: 'gallery', studio: 'none', workType: 'none' },
      suppressed: false,
    };
    const gameCtx: V2RouteContextValue = {
      arrival: { arrivalKey: 'studio:game', page: 'studio', scene: 'game', studio: 'game', workType: 'game' },
      suppressed: false,
    };
    const mcpCtx: V2RouteContextValue = {
      arrival: { arrivalKey: 'settings:mcp', page: 'settings', scene: 'mcp', studio: 'none', workType: 'none' },
      suppressed: false,
    };

    const renderSlot = (active: boolean, ctx: V2RouteContextValue) =>
      createElement(
        V2RouteContext.Provider,
        { value: ctx },
        createElement(
          KeepAliveSlot,
          { routeId: 'explore', active, visited, keepMounted: true, suspendWhenHidden: true, className: '' },
          createElement(FrozenChild),
        ),
      );

    await act(async () => { root!.render(renderSlot(true, exploreCtx)); });
    expect(childRenders).toBe(1);
    expect(snapshots[0]).toEqual({ page: 'explore', scene: 'gallery', suppressed: false });

    // Transition active -> inactive: KeepAliveFreeze may render once with frozen snapshot { page: 'explore', suppressed: true }.
    await act(async () => { root!.render(renderSlot(false, gameCtx)); });
    const rendersAfterHide = childRenders;
    expect(snapshots[snapshots.length - 1]).toEqual({ page: 'explore', scene: 'gallery', suppressed: true });

    // Subsequent foreign route transition while hidden MUST NOT re-render the hidden memo subtree.
    await act(async () => { root!.render(renderSlot(false, mcpCtx)); });
    expect(childRenders).toBe(rendersAfterHide);

    // Also verify the non-Activity KeepAliveFreeze slot ('agent') freezes with zero foreign re-renders.
    let agentRenders = 0;
    const FrozenAgentChild = memo(function FrozenAgentChild() {
      agentRenders += 1;
      const routeCtx = useV2RouteContext();
      return createElement('div', null, `${routeCtx.page}:${routeCtx.suppressed}`);
    });
    const agentVisited = new Set<'agent'>(['agent']);
    const agentCtx: V2RouteContextValue = {
      arrival: { arrivalKey: 'home:agent', page: 'home', scene: 'composer', studio: 'super_agent', workType: 'none' },
      suppressed: false,
    };
    const renderAgentSlot = (active: boolean, ctx: V2RouteContextValue) =>
      createElement(
        V2RouteContext.Provider,
        { value: ctx },
        createElement(
          KeepAliveSlot,
          { routeId: 'agent', active, visited: agentVisited, className: '' },
          createElement(FrozenAgentChild),
        ),
      );
    await act(async () => { root!.render(renderAgentSlot(true, agentCtx)); });
    expect(agentRenders).toBe(1);
    await act(async () => { root!.render(renderAgentSlot(false, gameCtx)); });
    const agentRendersAfterHide = agentRenders;
    await act(async () => { root!.render(renderAgentSlot(false, mcpCtx)); });
    expect(agentRenders).toBe(agentRendersAfterHide);

    // Explicitly verify mount-time ghost exposures stay suppressed under V2RouteContext.suppressed === true.
    const suppressedCtx: V2RouteContextValue = {
      arrival: { arrivalKey: 'studio:motion', page: 'studio', scene: 'video', studio: 'motion', workType: 'motion' },
      suppressed: true,
    };
    const motionMode = findSuperAgentMode('motion')!;
    await act(async () => {
      root!.render(
        createElement(
          V2RouteContext.Provider,
          { value: suppressedCtx },
          createElement(
            'div',
            null,
            createElement(ModeResourceShowcase, {
              active: true,
              mode: motionMode,
              attachments: [],
              composer: createElement('div'),
              onToggleAttachment: () => {},
              onApplyTemplate: () => {},
              onPickPrompt: () => {},
              onOpenAllResources: () => {},
              onClose: () => {},
            }),
            createElement(ConversationStream, {
              active: true,
              chat: null,
              requestedMode: 'game',
              requestedDesignModule: null,
              loading: false,
              loadFailed: false,
              sending: false,
              sidebarOpen: false,
              viewerOpen: false,
              counts: null,
              attachments: [],
              agents: [],
              selection: { engine: 'codex', model: 'default', reasoning: 'default' },
              permissionMode: 'auto',
              onRetryLoad: () => {},
              onSend: async () => true,
              onCancel: async () => {},
              onAnswer: async () => {},
              onOpenArtifact: () => {},
              onOpenProject: () => {},
              onSelectSelection: () => {},
              onChangePermissionMode: () => {},
              onNewChat: () => {},
              onToggleSidebar: () => {},
              onClearAttachments: () => {},
              onRemoveAttachment: () => {},
              onAddAttachments: () => {},
              onOpenSkills: () => {},
              onOpenMcp: () => {},
              onOpenModelSettings: () => {},
              onOpenAccountSettings: () => {},
              onOpenSubscriptionSettings: () => {},
            }),
            createElement(McpTemplateShowcase, {
              enabled: true,
              brandKitEnabled: false,
              initialCategory: 'all',
              onCopy: async () => true,
              openLibrary: () => {},
              onOpenTarget: () => {},
              onCategory: () => {},
              onPreview: () => {},
            }),
            createElement(PricingEntry, { trackingPage: 'studio' }),
          ),
        ),
      );
    });
    await flushTrackingV2();

    // Only the initial active KeepAlive probe emitted an element_viewed; zero ghost views from suppressed surfaces.
    const views = events.filter(e => e.event_name === 'element_viewed');
    expect(views).toHaveLength(1);
    expect(views[0]!.properties).toMatchObject({ page: 'explore', scene: 'gallery', area: 'template_library' });
  });

  it('R1 + R3: BlackFridayTopBanner emits v2 exposure after delayed activation or redirect settle and never rotates entry_id under v2', async () => {
    const { events } = stubTrackingFetch();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-15T12:00:00+08:00'));

    // 1. Mount BEFORE configureTrackingV2 (v1 impressionReported flips true immediately).
    await act(async () => {
      root!.render(
        createElement(
          V2RouteContext.Provider,
          {
            value: {
              arrival: { arrivalKey: 'studio:game', page: 'studio', scene: 'game', studio: 'game', workType: 'game' },
              suppressed: false,
            },
          },
          createElement(BlackFridayTopBanner, { onClose: () => {}, trackingPage: 'explore' }),
        ),
      );
    });
    // Now activate Tracking v2: onTrackingV2Activated must still emit the banner element_viewed once.
    await act(async () => {
      configureTrackingV2(v2RuntimeConfig());
    });
    await flushTrackingV2();

    const firstViews = events.filter(e => e.event_name === 'element_viewed' && e.properties.area === 'campaign_banner');
    expect(firstViews).toHaveLength(1);
    expect(firstViews[0]!.properties).toMatchObject({
      page: 'studio',
      scene: 'game',
      area: 'campaign_banner',
      element: 'banner',
      hook_id: 'campaign_cta',
    });
    const canonicalEntryId = firstViews[0]!.properties.entry_id as string;
    expect(canonicalEntryId).toBeTruthy();

    // 2. Click CTA twice + click Dismiss: under v2, entry_id MUST NOT rotate into an orphan.
    const cta = host!.querySelector<HTMLAnchorElement>('a[href]')!;
    const dismiss = host!.querySelector<HTMLButtonElement>('button[aria-label]')!;
    expect(cta).toBeTruthy();
    expect(dismiss).toBeTruthy();
    await act(async () => {
      cta.addEventListener('click', ev => ev.preventDefault());
      cta.click();
    });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    await act(async () => { cta.click(); });
    await act(async () => { dismiss.click(); });
    await flushTrackingV2();

    const clicks = events.filter(e => e.event_name === 'element_clicked' && e.properties.area === 'campaign_banner');
    expect(clicks.map(c => c.properties.element)).toEqual(['cta_primary', 'cta_primary', 'dismiss']);
    for (const click of clicks) {
      expect(click.properties.entry_id).toBe(canonicalEntryId);
      expect(click.properties.page).toBe('studio');
      expect(click.properties.scene).toBe('game');
    }

    // 3. Remounting a fresh banner in the same visit deduplicates element_viewed and adopts canonicalEntryId.
    await act(async () => { root!.unmount(); });
    root = createRoot(host!);
    await act(async () => {
      root!.render(
        createElement(
          V2RouteContext.Provider,
          {
            value: {
              arrival: { arrivalKey: 'studio:game', page: 'studio', scene: 'game', studio: 'game', workType: 'game' },
              suppressed: false,
            },
          },
          createElement(BlackFridayTopBanner, { onClose: () => {}, trackingPage: 'explore' }),
        ),
      );
    });
    const remountDismiss = host!.querySelector<HTMLButtonElement>('button[aria-label]')!;
    await act(async () => { remountDismiss.click(); });
    await flushTrackingV2();
    expect(events.filter(e => e.event_name === 'element_viewed' && e.properties.area === 'campaign_banner')).toHaveLength(1);
    const allClicks = events.filter(e => e.event_name === 'element_clicked' && e.properties.area === 'campaign_banner');
    expect(allClicks[allClicks.length - 1]!.properties.entry_id).toBe(canonicalEntryId);

    // 4. Redirecting route (suppressed: true -> false) in a fresh visit emits on the landed route.
    await act(async () => { root!.unmount(); });
    resetTrackingV2ForTests();
    configureTrackingV2(v2RuntimeConfig());
    events.length = 0;
    root = createRoot(host!);
    await act(async () => {
      root!.render(
        createElement(
          V2RouteContext.Provider,
          { value: { arrival: null, suppressed: true } },
          createElement(BlackFridayTopBanner, { onClose: () => {}, trackingPage: 'explore' }),
        ),
      );
    });
    await flushTrackingV2();
    expect(events.filter(e => e.event_name === 'element_viewed')).toHaveLength(0);

    await act(async () => {
      root!.render(
        createElement(
          V2RouteContext.Provider,
          {
            value: {
              arrival: { arrivalKey: 'explore', page: 'explore', scene: 'gallery', studio: 'none', workType: 'none' },
              suppressed: false,
            },
          },
          createElement(BlackFridayTopBanner, { onClose: () => {}, trackingPage: 'explore' }),
        ),
      );
    });
    await flushTrackingV2();
    const landedViews = events.filter(e => e.event_name === 'element_viewed' && e.properties.area === 'campaign_banner');
    expect(landedViews).toHaveLength(1);
    expect(landedViews[0]!.properties).toMatchObject({ page: 'explore', scene: 'gallery' });
  });

  it('R2: chrome surfaces inherit canonical route page, pair toggle_sidebar expand/collapse, retire library, and tag community sign-in scene', async () => {
    const { events } = stubTrackingFetch();
    setCloudFeatureOverridesForTest({ gameStudio: true });
    configureTrackingV2(v2RuntimeConfig());

    const gameCtx: V2RouteContextValue = {
      arrival: { arrivalKey: 'studio:game', page: 'studio', scene: 'game', studio: 'game', workType: 'game' },
      suppressed: false,
    };
    const stubChrome = {
      openAssets: () => {},
      assetsOpen: false,
      openAccountSettings: () => {},
      openModelSettings: () => {},
      openProviderSettings: () => {},
      openSubscriptionSettings: () => {},
    } as unknown as WorkspaceChrome;
    const baseNavProps: AppNavigationProps = {
      currentPage: null,
      activeChatId: null,
      destination: null,
      specialty: null,
      motionActive: false,
      settings: null,
      trackingPage: 'explore',
      onNewTask: () => {},
      onSelectChat: () => {},
      onOpenPage: () => {},
      onNavigate: () => {},
      onChooseStudio: () => {},
      openSettings: () => {},
      openAsset: () => {},
      onCommunity: () => {},
      onSkill: () => {},
    };

    // 1. AppCollapsedTopBar expand + AppSidebar collapse + Library button under Game Studio V2RouteContext.
    await act(async () => {
      root!.render(
        createElement(
          WorkspaceChromeContext.Provider,
          { value: stubChrome },
          createElement(
            V2RouteContext.Provider,
            { value: gameCtx },
            createElement(
              'div',
              null,
              createElement(AppCollapsedTopBar, {
                currentPage: null,
                activeChatId: null,
                destination: null,
                specialty: null,
                motionActive: false,
                trackingPage: 'explore',
                sidebarCollapsed: true,
                onExpand: () => {},
              }),
              createElement(AppSidebar, { ...baseNavProps, onCollapse: () => {} }),
            ),
          ),
        ),
      );
    });

    const expandBtn = host!.querySelector<HTMLButtonElement>('button[aria-label="Open sidebar"]')!;
    const collapseBtn = host!.querySelector<HTMLButtonElement>('button[aria-label="Collapse sidebar"]')!;
    const libraryBtn = [...host!.querySelectorAll<HTMLButtonElement>('button')].find(
      b => b.textContent?.trim() === 'Library',
    )!;
    expect(expandBtn).toBeTruthy();
    expect(collapseBtn).toBeTruthy();
    expect(libraryBtn).toBeTruthy();

    await act(async () => { expandBtn.click(); });
    await act(async () => { collapseBtn.click(); });
    await act(async () => { libraryBtn.click(); });

    // 2. HomeTopNav with currentPage='mcp' fallback emits page: 'settings' (never 'library').
    await act(async () => {
      root!.render(
        createElement(
          MemoryRouter,
          { initialEntries: ['/mcp-setup'] },
          createElement(
            WorkspaceChromeContext.Provider,
            { value: stubChrome },
            createElement(HomeTopNav, { ...baseNavProps, currentPage: 'mcp' }),
          ),
        ),
      );
    });
    const exploreNavBtn = [...host!.querySelectorAll<HTMLButtonElement>('button')].find(
      b => b.textContent?.trim() === 'Explore',
    )!;
    await act(async () => { exploreNavBtn.click(); });

    // 3. McpTemplateShowcase emits page: 'settings', scene: 'mcp', studio: 'none', work_type: 'none' (zero 'library').
    await act(async () => {
      root!.render(
        createElement(
          V2RouteContext.Provider,
          {
            value: {
              arrival: { arrivalKey: 'settings:mcp', page: 'settings', scene: 'mcp', studio: 'none', workType: 'none' },
              suppressed: false,
            },
          },
          createElement(McpTemplateShowcase, {
            enabled: true,
            brandKitEnabled: false,
            initialCategory: 'all',
            onCopy: async () => true,
            openLibrary: () => {},
            onOpenTarget: () => {},
            onCategory: () => {},
            onPreview: () => {},
          }),
        ),
      );
    });
    const copyPromptBtn = [...host!.querySelectorAll<HTMLButtonElement>('button')].find(
      b => b.textContent?.includes('Copy prompt'),
    )!;
    expect(copyPromptBtn).toBeTruthy();
    await act(async () => { copyPromptBtn.click(); });

    // 4. ModeResourceShowcase game_community/sign_in emits scene: 'community' with canonical page: 'studio'.
    requestCommunityFeed();
    const gameMode = findSuperAgentMode('game')!;
    await act(async () => {
      root!.render(
        createElement(
          WorkspaceChromeContext.Provider,
          { value: stubChrome },
          createElement(
            V2RouteContext.Provider,
            { value: gameCtx },
            createElement(ModeResourceShowcase, {
              active: true,
              browseGameTemplates: true,
              mode: gameMode,
              attachments: [],
              composer: createElement('div'),
              onToggleAttachment: () => {},
              onApplyTemplate: () => {},
              onPickPrompt: () => {},
              onOpenAllResources: () => {},
              onClose: () => {},
            }),
          ),
        ),
      );
    });
    const likeBtn = host!.querySelector<HTMLButtonElement>('button.om-game-community-like')!;
    expect(likeBtn).toBeTruthy();
    await act(async () => { likeBtn.click(); });

    await flushTrackingV2();

    const toggleClicks = events.filter(
      e => e.event_name === 'element_clicked' && e.properties.element === 'toggle_sidebar',
    );
    expect(toggleClicks).toHaveLength(2);
    expect(toggleClicks[0]).toMatchObject({
      studio: 'game',
      properties: { page: 'studio', scene: 'game', area: 'workspace_rail', element: 'toggle_sidebar', option_value: 'expand' },
    });
    expect(toggleClicks[1]).toMatchObject({
      studio: 'game',
      properties: { page: 'studio', scene: 'game', area: 'workspace_rail', element: 'toggle_sidebar', option_value: 'collapse' },
    });

    const libraryClick = events.find(
      e => e.event_name === 'element_clicked' && e.properties.option_value === 'library',
    );
    expect(libraryClick?.properties).toMatchObject({
      page: 'studio',
      scene: 'game',
      area: 'workspace_rail',
      element: 'nav_item',
      nav_target: 'home',
      option_value: 'library',
    });

    const topNavClick = events.find(
      e => e.event_name === 'element_clicked' && e.properties.area === 'header' && e.properties.element === 'nav_item',
    );
    expect(topNavClick?.properties).toMatchObject({ page: 'settings', nav_target: 'explore' });

    const mcpView = events.find(
      e => e.event_name === 'element_viewed' && e.properties.area === 'mcp_connect',
    );
    expect(mcpView).toMatchObject({
      studio: 'none',
      work_type: 'none',
      properties: { page: 'settings', scene: 'mcp', area: 'mcp_connect', element: 'open_template' },
    });
    const mcpCopy = events.find(
      e => e.event_name === 'element_clicked' && e.properties.area === 'mcp_connect' && e.properties.element === 'copy_instruction',
    );
    expect(mcpCopy).toMatchObject({
      studio: 'none',
      work_type: 'none',
      properties: { page: 'settings', scene: 'mcp', area: 'mcp_connect', element: 'copy_instruction' },
    });

    const communitySignIn = events.find(
      e => e.event_name === 'element_clicked' && e.properties.area === 'game_community' && e.properties.element === 'sign_in',
    );
    expect(communitySignIn?.properties).toMatchObject({
      page: 'studio',
      scene: 'community',
      area: 'game_community',
      element: 'sign_in',
      hook_id: 'onboarding_signin',
    });

    // Zero legacy page='library' or nav_target='library' anywhere in emitted events.
    for (const ev of events) {
      expect(ev.properties.page).not.toBe('library');
      expect(ev.properties.nav_target).not.toBe('library');
    }
  });

  it('R5: routeRegistry resolves /templates?template=foo, locale-prefixed /zh-CN/explore/community, and shared feature-gate redirects', () => {
    // A004: /templates?template=foo with templatesPage=true resolves template_detail
    expect(
      resolveV2PageArrival(readWorkspacePage('?template=tpl-foo', '', '/templates'), {
        templatesPage: true,
        standaloneMcp: false,
      }),
    ).toMatchObject({
      page: 'template_detail',
      scene: 'templates',
      templateId: 'tpl-foo',
      arrivalKey: 'template_detail:tpl-foo',
    });

    // Locale-prefixed /zh-CN/explore/community matches community scene
    expect(
      resolveV2PageArrival(readWorkspacePage('?page=explore'), {
        templatesPage: false,
        standaloneMcp: false,
        pathname: '/zh-CN/explore/community',
      }),
    ).toMatchObject({
      page: 'explore',
      scene: 'community',
      studio: 'none',
      workType: 'none',
      arrivalKey: 'explore:community',
    });
    expect(
      resolveV2PageArrival(readWorkspacePage('?page=explore'), {
        templatesPage: false,
        standaloneMcp: false,
        pathname: '/zh-CN/explore/community/',
      }),
    ).toMatchObject({
      page: 'explore',
      scene: 'community',
      arrivalKey: 'explore:community',
    });

    // A023: shared resolveWorkspaceRouteRedirect + redirecting=true returns null
    const enabledFlags = {
      modelProvidersEnabled: true,
      localAgentsEnabled: true,
      cloudDiskless: false,
      brandKitEnabled: true,
      designStudioEnabled: true,
      workflowsEnabled: true,
      gameStudioEnabled: true,
    };
    const brandKitPage = readWorkspacePage('', '', '/brand-kit');
    expect(resolveWorkspaceRouteRedirect(brandKitPage, { ...enabledFlags, brandKitEnabled: false })).toEqual({
      kind: 'explore',
    });
    expect(resolveWorkspaceRouteRedirect(brandKitPage, enabledFlags)).toBeNull();
    expect(
      resolveWorkspaceRouteRedirect(readWorkspacePage('', '', '/settings/providers'), {
        ...enabledFlags,
        modelProvidersEnabled: false,
      }),
    ).toEqual({ kind: 'settings', section: 'models' });

    expect(
      resolveV2PageArrival(brandKitPage, { templatesPage: false, standaloneMcp: false, redirecting: true }),
    ).toBeNull();
    expect(
      resolveV2PageArrival(brandKitPage, { templatesPage: false, standaloneMcp: false, redirecting: false }),
    ).toMatchObject({
      page: 'settings',
      scene: 'design',
      arrivalKey: 'settings:brand_kit',
    });
  });

  async function withDocumentReferrer(value: string, fn: () => Promise<void>): Promise<void> {
    const orig = Object.getOwnPropertyDescriptor(document, 'referrer');
    Object.defineProperty(document, 'referrer', { value, configurable: true });
    try { await fn(); } finally {
      Object.defineProperty(document, 'referrer', orig ?? { value: '', configurable: true });
    }
  }

  async function renderWorkspaceFrame(props: { blocked?: boolean; projectId?: string } = {}): Promise<void> {
    await act(async () => {
      root!.render(createElement(WorkspaceFrame, { waitForSaves: async () => {}, ...props }, createElement('div')));
    });
  }

  it('reports the first visible render time even when tracking activates much later', async () => {
    const { events } = stubTrackingFetch();
    window.history.replaceState({}, '', '/editor');
    const clock = vi.spyOn(performance, 'now').mockReturnValue(421.6);
    await renderWorkspaceFrame();
    expect(isTrackingV2Active()).toBe(false);
    clock.mockReturnValue(15_000);
    configureTrackingV2(v2RuntimeConfig());
    await flushTrackingV2();
    expect(events.find(event => event.event_name === 'page_viewed')?.properties.load_ms).toBe(422);
  });

  it('omits the original load time after a project switch before activation', async () => {
    const { events } = stubTrackingFetch();
    window.history.replaceState({}, '', '/editor');
    await renderWorkspaceFrame({ projectId: 'first' });
    await renderWorkspaceFrame({ projectId: 'second' });
    configureTrackingV2(v2RuntimeConfig());
    await flushTrackingV2();
    const views = events.filter(event => event.event_name === 'page_viewed');
    expect(views).toHaveLength(1);
    expect(views[0]!.properties.work_id).toBe('second');
    expect(views[0]!.properties).not.toHaveProperty('load_ms');
  });

  it.each(['before boot', 'during hydration'])('keeps page_viewed without load_ms when hidden %s', async when => {
    const { events } = stubTrackingFetch();
    window.history.replaceState({}, '', '/editor');
    const visibility = vi.spyOn(document, 'visibilityState', 'get')
      .mockReturnValue(when === 'before boot' ? 'hidden' : 'visible');
    try {
      observeStartupVisibility(document);
      if (when === 'before boot') visibility.mockReturnValue('visible');
      await renderWorkspaceFrame({ blocked: true });
      if (when === 'during hydration') {
        const changeVisibility = (target: Document, state: DocumentVisibilityState) => {
          visibility.mockReturnValue(state);
          target.dispatchEvent(new Event('visibilitychange'));
        };
        changeVisibility(document, 'hidden');
        changeVisibility(document, 'visible');
      }
      configureTrackingV2(v2RuntimeConfig());
      await renderWorkspaceFrame({ blocked: false, projectId: 'proj-1' });
      await flushTrackingV2();
      const views = events.filter(event => event.event_name === 'page_viewed');
      expect(views).toHaveLength(1);
      expect(views[0]!.properties).toMatchObject({ page: 'studio', work_id: 'proj-1' });
      expect(views[0]!.properties).not.toHaveProperty('load_ms');
    } finally {
      Reflect.deleteProperty(document, 'studioWasHidden');
    }
  });

  it('R5a: WorkspaceFrame defers blocked /editor arrival, hydrates proj-1 with external referrer, and stamps SPA referrer_kind=internal on project switch', async () => {
    const { events } = stubTrackingFetch();
    await withDocumentReferrer('https://t.co/launch-post', async () => {
      window.history.replaceState({}, '', '/editor');
      configureTrackingV2(v2RuntimeConfig());
      await renderWorkspaceFrame({ blocked: true, projectId: undefined });
      await flushTrackingV2();
      expect(events.filter(e => e.event_name === 'page_viewed')).toHaveLength(0);

      await renderWorkspaceFrame({ blocked: false, projectId: 'proj-1' });
      await flushTrackingV2();
      let pageViews = events.filter(e => e.event_name === 'page_viewed');
      expect(pageViews).toHaveLength(1);
      expect(pageViews[0]!.properties).toMatchObject({ page: 'studio', scene: 'video', work_id: 'proj-1', referrer_kind: 'x' });
      expect(typeof pageViews[0]!.properties.load_ms).toBe('number');

      await renderWorkspaceFrame({ blocked: false, projectId: 'proj-2' });
      await flushTrackingV2();
      pageViews = events.filter(e => e.event_name === 'page_viewed');
      expect(pageViews).toHaveLength(2);
      expect(pageViews[1]!.properties).toMatchObject({ page: 'studio', scene: 'video', work_id: 'proj-2', referrer_kind: 'internal' });
      expect(pageViews[1]!.properties.load_ms).toBeUndefined();
    });
  }, 15_000);

  it('R5b: WorkspaceFrame handles cold /editor with 0 projects before opening a project with referrer_kind=internal', async () => {
    const { events } = stubTrackingFetch();
    await withDocumentReferrer('https://t.co/launch-post', async () => {
      window.history.replaceState({}, '', '/editor');
      configureTrackingV2(v2RuntimeConfig());
      await renderWorkspaceFrame({ blocked: true, projectId: undefined });
      await flushTrackingV2();
      expect(events.filter(e => e.event_name === 'page_viewed')).toHaveLength(0);

      await renderWorkspaceFrame({ blocked: false, projectId: undefined });
      await flushTrackingV2();
      let pageViews = events.filter(e => e.event_name === 'page_viewed');
      expect(pageViews).toHaveLength(1);
      expect(pageViews[0]!.properties).toMatchObject({ page: 'studio', scene: 'video', referrer_kind: 'x' });
      expect(pageViews[0]!.properties.work_id).toBeUndefined();

      await renderWorkspaceFrame({ blocked: false, projectId: 'proj-1' });
      await flushTrackingV2();
      pageViews = events.filter(e => e.event_name === 'page_viewed');
      expect(pageViews).toHaveLength(2);
      expect(pageViews[1]!.properties).toMatchObject({ page: 'studio', scene: 'video', work_id: 'proj-1', referrer_kind: 'internal' });
    });
  }, 15_000);

  it('R5c: WorkspaceFrame skips disabled /brand-kit ghost arrival while preserving external referrer on redirect to /explore', async () => {
    const { events } = stubTrackingFetch();
    await withDocumentReferrer('https://t.co/launch-post', async () => {
      await loadExplorePage();
      configureTrackingV2(v2RuntimeConfig());
      setCloudFeatureOverridesForTest({ brandKit: false });
      window.history.replaceState({}, '', '/brand-kit');
      await renderWorkspaceFrame();
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
      await flushTrackingV2();
      const pageViews = events.filter(e => e.event_name === 'page_viewed');
      expect(pageViews).toHaveLength(1);
      expect(pageViews[0]!.properties).toMatchObject({ page: 'explore', scene: 'gallery', referrer_kind: 'x' });
      expect(pageViews.some(pv => pv.properties.page === 'settings')).toBe(false);
    });
  }, 15_000);

  it('R7: queues live-URL work_detail page_viewed during identity pending for signed-in and guest hydration, keeps click/load blocked, and never poisons arrival dedup when queue is full', async () => {
    // 1. Signed-in hydration path
    const { batches: signedInBatches } = stubTrackingFetch();
    configureTrackingV2(v2RuntimeConfig());
    setTrackingV2IdentityPending(true);

    expect(
      trackV2PageViewed(
        { page: 'work_detail', scene: 'game', work_id: 'g1' },
        { studio: 'game', workType: 'game', arrivalKey: 'work_detail:game:g1' },
      ),
    ).toBe('queued');
    expect(
      trackV2ElementClicked({ page: 'work_detail', area: 'header', element: 'share', work_id: 'g1' }),
    ).toBe('disabled');
    expect(
      trackV2WorkLoadFinished({
        load_id: 'load_r7_1',
        work_id: 'g1',
        load_scene: 'studio_preview',
        outcome: 'success',
        duration_ms: 88,
      }),
    ).toBe('disabled');
    expect(await flushTrackingV2()).toBe('empty');
    expect(signedInBatches).toHaveLength(0);

    syncMotionTrackingIdentity({ signedIn: true, userId: 'acct_r7', workspaceId: 'ws_r7' });
    await flushTrackingV2();
    expect(signedInBatches).toHaveLength(1);
    expect(signedInBatches[0]).toMatchObject({
      expected_authenticated: true,
      expected_account_id: 'acct_r7',
      expected_workspace_id: 'ws_r7',
    });
    const signedInEvents = signedInBatches[0]!.events as Array<{ event_name: string; properties: Record<string, unknown> }>;
    expect(signedInEvents).toHaveLength(1);
    expect(signedInEvents[0]).toMatchObject({
      event_name: 'page_viewed',
      properties: { page: 'work_detail', scene: 'game', work_id: 'g1' },
    });

    // 2. Guest hydration path
    resetMotionTrackingIdentity();
    resetTrackingV2ForTests();
    const { batches: guestBatches } = stubTrackingFetch();
    configureTrackingV2(v2RuntimeConfig());
    setTrackingV2IdentityPending(true);

    expect(
      trackV2PageViewed(
        { page: 'work_detail', scene: 'game', work_id: 'g2' },
        { studio: 'game', workType: 'game', arrivalKey: 'work_detail:game:g2' },
      ),
    ).toBe('queued');
    expect(await flushTrackingV2()).toBe('empty');

    syncMotionTrackingIdentity({ signedIn: false });
    await flushTrackingV2();
    expect(guestBatches).toHaveLength(1);
    expect(guestBatches[0]).toMatchObject({ expected_authenticated: false });
    const guestEvents = guestBatches[0]!.events as Array<{ event_name: string; properties: Record<string, unknown> }>;
    expect(guestEvents).toHaveLength(1);
    expect(guestEvents[0]).toMatchObject({
      event_name: 'page_viewed',
      properties: { page: 'work_detail', scene: 'game', work_id: 'g2' },
    });

    // 3. Queue-full rejection MUST NOT poison lastPageArrivalKey.
    resetMotionTrackingIdentity();
    resetTrackingV2ForTests();
    const { events: retryEvents } = stubTrackingFetch();
    configureTrackingV2(v2RuntimeConfig());
    setTrackingV2IdentityPending(true);
    for (let i = 0; i < 64; i += 1) {
      expect(trackV2ElementClicked({ page: 'explore', area: 'gallery', element: 'card', position: i })).toBe('queued');
    }
    expect(
      trackV2PageViewed({ page: 'explore' }, { arrivalKey: 'explore:full-retry' }),
    ).toBe('full');

    // Clear identity pending + flush queued clicks, then retry the exact same arrivalKey.
    syncMotionTrackingIdentity({ signedIn: false });
    await flushTrackingV2();
    expect(
      trackV2PageViewed({ page: 'explore' }, { arrivalKey: 'explore:full-retry' }),
    ).toBe('queued');
    await flushTrackingV2();
    const retriedViews = retryEvents.filter(e => e.event_name === 'page_viewed');
    expect(retriedViews).toHaveLength(1);
    expect(retriedViews[0]!.properties).toMatchObject({ page: 'explore' });
  });

  it('R1+R2: GameCommunityFeed uses slot V2RouteContext and suppresses ghost views on background store updates while hidden in KeepAliveSlot', async () => {
    const { events } = stubTrackingFetch();
    configureTrackingV2(v2RuntimeConfig());
    resetCommunityServerForTests();

    const agentVisited = new Set<'agent'>(['agent']);
    const gameSlotCtx: V2RouteContextValue = {
      arrival: { arrivalKey: 'studio:game', page: 'studio', scene: 'game', studio: 'game', workType: 'game' },
      suppressed: false,
    };
    const exploreCtx: V2RouteContextValue = {
      arrival: { arrivalKey: 'explore', page: 'explore', scene: 'gallery', studio: 'none', workType: 'none' },
      suppressed: false,
    };

    const renderCommunityInAgentSlot = (active: boolean, ctx: V2RouteContextValue) =>
      createElement(
        V2RouteContext.Provider,
        { value: ctx },
        createElement(
          KeepAliveSlot,
          { routeId: 'agent', active, visited: agentVisited, className: '' },
          createElement(GameCommunityFeed, { items: [] }),
        ),
      );

    // 1. Active in agent KeepAliveSlot -> emits with slot's studio/game context even if global context differs.
    syncV2ActivePageContext({ page: 'explore', scene: 'gallery', studio: 'none', workType: 'none' });
    await act(async () => { root!.render(renderCommunityInAgentSlot(true, gameSlotCtx)); });
    await flushTrackingV2();

    const initialCommunityViews = events.filter(
      e => e.event_name === 'element_viewed' && e.properties.area === 'game_community',
    );
    expect(initialCommunityViews).toHaveLength(1);
    expect(initialCommunityViews[0]).toMatchObject({
      studio: 'game',
      work_type: 'game',
      properties: { page: 'studio', scene: 'community', area: 'game_community', element: 'community_post' },
    });

    // 2. Hide agent KeepAliveSlot as user navigates to Explore, then trigger a background useCommunityServer() update.
    await act(async () => { root!.render(renderCommunityInAgentSlot(false, exploreCtx)); });
    await act(async () => { resetCommunityServerForTests(); });
    await flushTrackingV2();

    const postHideCommunityViews = events.filter(
      e => e.event_name === 'element_viewed' && e.properties.area === 'game_community',
    );
    expect(postHideCommunityViews).toHaveLength(1);
  });
});
