// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { currentProductId } from '../../../shared/product-identity';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validPending, validProperties } from '../../../tracking/core.ts';
import { studioEvents } from '../../../tracking/events.ts';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { I18nProvider } from '../i18n/I18n';
import {
  collectOneTapAttribution,
  GOOGLE_GIS_LOAD_TIMEOUT_MS,
  GOOGLE_GIS_SCRIPT_URL,
  MOTION_ONETAP_DELAY_MS,
  MotionGoogleOneTap,
  ONETAP_ANCHOR_ID,
  ONETAP_ATTRIBUTION_STORAGE_ENTRY,
  ONETAP_SUPPRESSED_ONCE_KEY,
  ONETAP_SYNC_STORAGE_KEY,
  persistOneTapLandingAttribution,
  resetOneTapStateForTests,
  retryMotionOneTap,
  syncOneTapAnchorPosition,
  suppressOneTapAfterConfirmedLogout,
  type GoogleAccountsIdInitializeConfig,
  type GooglePromptMomentNotification,
} from './googleOneTap';
import { OD_SILENT_SIGNIN_OPT_OUT_KEY, odSilentSignInFrame } from './odSilentSignIn';
import { WorkspaceGoogleOneTap } from './WorkspaceFrame';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { configureTrackingV2, resetTrackingV2ForTests } from './trackingV2';

const tracked: Array<{ event: string; properties: Record<string, unknown> }> = [];
const syncedIdentities = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('./trackingIdentity', async importOriginal => {
  const actual = await importOriginal<typeof import('./trackingIdentity')>();
  return {
    ...actual,
    syncMotionTrackingIdentity: vi.fn((identity: Record<string, unknown>) => {
      syncedIdentities.push(identity);
    }),
  };
});
vi.mock('./tracking', async importOriginal => {
  const actual = await importOriginal<typeof import('./tracking')>();
  return {
    ...actual,
    trackMotion: vi.fn(async (event: string, properties: Record<string, unknown>) => {
      tracked.push({ event, properties });
      return 'queued';
    }),
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
}

it('masks the separate provider anchor only on documents with embedded sign-in', () => {
  const anchor = syncOneTapAnchorPosition(false)!;
  expect(anchor.hasAttribute('data-clarity-mask')).toBe(false);
  document.head.insertAdjacentHTML('beforeend', '<meta name="openmotion-auth" data-embedded-auth="1">');
  expect(syncOneTapAnchorPosition(false)?.getAttribute('data-clarity-mask')).toBe('true');
});

beforeEach(() => {
  // Node broadcasts across Vitest threads. Only sibling tabs in this test should share logout events.
  const browser = crypto.randomUUID();
  vi.stubGlobal('BroadcastChannel', class extends BroadcastChannel {
    constructor(name: string) { super(browser + ':' + name); }
  });
  setCachedCloudDisklessMode(true);
  vi.useFakeTimers();
  tracked.length = 0;
  resetOneTapStateForTests();
  syncedIdentities.length = 0;
  sessionStorage.clear();
  localStorage.clear();
  document.cookie = 'od_attr=; max-age=0; path=/';
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  delete window.google;
  delete window.__OPENMOTION_HOST__;
  setViewportWidth(1280);
  history.replaceState(null, '', '/templates?ref=INVITE1&shareId=clip.1&channel=qr&utm_source=twitter&utm_campaign=opengame');
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  setCachedCloudDisklessMode(null);
  resetOneTapStateForTests();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete window.google;
  delete window.__OPENMOTION_HOST__;
});

function mountOneTap(props: Partial<Parameters<typeof MotionGoogleOneTap>[0]> = {}) {
  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const fullProps: Parameters<typeof MotionGoogleOneTap>[0] = {
    account: { state: 'signed-out', consoleUrl: 'https://open-design.ai/cloud', authMode: 'oidc' },
    accountError: false,
    bfBannerVisible: false,
    refreshAccount: vi.fn(async () => {}),
    pageAgeMs: () => 0,
    ...props,
  };
  act(() => {
    root!.render(<MotionGoogleOneTap {...fullProps} />);
  });
  return { container, props: fullProps };
}

it('skips Google One Tap completely inside the Electron desktop app', async () => {
  window.__OPENMOTION_HOST__ = {
    info: async () => ({
      hostKind: 'desktop',
      shellVersion: '0.2.1',
      contractVersion: '1.0',
      platform: 'darwin',
      arch: 'arm64',
      releaseChannel: 'stable',
      isPackaged: true,
    }),
    capabilities: async () => [],
    invoke: async () => ({ ok: true, data: {} }),
    subscribe: () => () => {},
  };
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);

  mountOneTap();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS + 1000);
  });

  expect(fetchSpy).not.toHaveBeenCalled();
  expect(document.querySelector(`script[src="${GOOGLE_GIS_SCRIPT_URL}"]`)).toBeNull();
  expect(document.getElementById(ONETAP_ANCHOR_ID)).toBeNull();
});

it('prefetches the challenge and fixed GIS URL at once, prompts 2000ms after page entry, positions desktop anchor for Black Friday banner, and sends a Free account to Pricing after sign-in', async () => {
  expect(MOTION_ONETAP_DELAY_MS).toBe(2000);
  let initConfig: GoogleAccountsIdInitializeConfig | null = null;
  let promptListener: ((n: GooglePromptMomentNotification) => void) | undefined;

  const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/auth/session') return Response.json({ authenticated: false });
    if (url === '/auth/one-tap/challenge') {
      return Response.json({
        challengeId: 'otc_web_1',
        nonce: 'nonce_web_1',
        clientId: 'gid-client-1',
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      });
    }
    if (url === '/auth/one-tap') {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body.challengeId).toBe('otc_web_1');
      expect(body.idToken).toBe('jwt_google_token');
      expect(body).toMatchObject({ referralCode: 'INVITE1', shareId: 'clip.1', channel: 'qr' });
      expect(body.attribution).toMatchObject({
        utmSource: 'twitter',
        utmCampaign: 'opengame',
        landingPath: '/templates',
      });
      return Response.json({
        authenticated: true,
        user: {
          id: 'om_u1',
          appUserId: 'usr_app_999',
          email: 'ada@example.com',
          displayName: 'Ada',
        },
        activeWorkspaceId: 'ws_1',
        isNewUser: true,
        planTier: 'free',
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', fetchSpy);

  const refreshAccount = vi.fn(async () => {});
  const accountChanged = vi.fn();
  window.addEventListener('motion:account-changed', accountChanged);
  const navigateToPricing = vi.fn((url: string) => {
    expect(accountChanged).toHaveBeenCalledTimes(1);
    expect(tracked.at(-1)?.event).toBe('onetap_login_success');
    return url;
  });

  const { container } = mountOneTap({ bfBannerVisible: true, refreshAccount, navigateToPricing, locale: 'zh-CN' });

  // Immediately -> challenge fetched, then the GIS script appended with the exact constant URL once it succeeds
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(fetchSpy).toHaveBeenCalledWith('/auth/one-tap/challenge', expect.objectContaining({ method: 'POST' }));

  const scriptEl = document.querySelector<HTMLScriptElement>(`script[src="${GOOGLE_GIS_SCRIPT_URL}"]`);
  expect(scriptEl).not.toBeNull();

  // Simulate GIS script loaded
  window.google = {
    accounts: {
      id: {
        initialize: vi.fn((cfg: GoogleAccountsIdInitializeConfig) => {
          initConfig = cfg;
        }),
        prompt: vi.fn(listener => {
          promptListener = listener;
        }),
        disableAutoSelect: vi.fn(),
        cancel: vi.fn(),
      },
    },
  };

  await act(async () => {
    scriptEl!.dispatchEvent(new Event('load'));
    await Promise.resolve();
    await Promise.resolve();
  });

  // Challenge and GIS are ready, but the prompt waits until the page is 2000ms old
  await act(async () => {
    await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS - 1);
  });
  expect(initConfig).toBeNull();
  expect(document.getElementById(ONETAP_ANCHOR_ID)).toBeNull();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });

  // Desktop anchor exists at top: 112px when Black Friday banner is visible
  const anchor = document.getElementById(ONETAP_ANCHOR_ID)!;
  expect(anchor).not.toBeNull();
  expect(anchor.style.right).toBe('16px');
  expect(anchor.style.top).toBe('112px');

  // Re-render with Black Friday banner hidden -> anchor shifts to 64px
  act(() => {
    root!.render(
      <MotionGoogleOneTap
        account={{ state: 'signed-out', consoleUrl: 'https://open-design.ai/cloud', authMode: 'oidc' }}
        accountError={false}
        bfBannerVisible={false}
        refreshAccount={refreshAccount}
        navigateToPricing={navigateToPricing}
        locale="zh-CN"
      />,
    );
  });
  expect(anchor.style.top).toBe('64px');

  // Verify GIS init config contract
  expect(initConfig).not.toBeNull();
  expect(initConfig!.client_id).toBe('gid-client-1');
  expect(initConfig!.nonce).toBe('nonce_web_1');
  expect(initConfig!.auto_select).toBe(false);
  expect(initConfig!.cancel_on_tap_outside).toBe(false);
  expect(initConfig!.prompt_parent_id).toBe(ONETAP_ANCHOR_ID);
  expect('use_fedcm_for_prompt' in (initConfig as object)).toBe(false);

  // Trigger FedCM-compatible moment notification (no reason -> 'unknown')
  promptListener?.({ isDismissedMoment: () => true });

  // Trigger GIS credential callback -> POST /auth/one-tap -> refreshes account/summary + dispatches motion:account-changed
  // -> Free account continues to Pricing through the signed-in upgrade handoff.
  await act(async () => {
    initConfig!.callback({ credential: 'jwt_google_token', select_by: 'user' });
    await vi.advanceTimersByTimeAsync(0);
  });

  expect(syncedIdentities).toEqual([{ signedIn: true, userId: 'usr_app_999', workspaceId: 'ws_1' }]);
  expect(refreshAccount).toHaveBeenCalledTimes(1);
  expect(accountChanged).toHaveBeenCalledTimes(1);
  expect(document.getElementById(ONETAP_ANCHOR_ID)).toBeNull();
  expect(navigateToPricing).toHaveBeenCalledTimes(1);
  const pricingUrl = new URL(navigateToPricing.mock.calls[0][0]);
  expect(pricingUrl.origin).toBe(window.location.origin);
  expect(pricingUrl.pathname).toBe('/auth/upgrade-handoff');
  expect(pricingUrl.searchParams.get('targetPath')).toBe('/zh/pricing');
  expect(pricingUrl.searchParams.get('requireAuth')).toBe('1');
  expect(pricingUrl.searchParams.get('expectedAppUserId')).toBe('usr_app_999');
  expect(pricingUrl.searchParams.get('od_origin')).toBe(currentProductId());
  expect(pricingUrl.searchParams.get('od_entry_source')).toBe('onetap');
  const entryPrefix = currentProductId() === 'openmotion' ? '' : `${currentProductId()}-`;
  expect(pricingUrl.searchParams.get('od_entry_id')).toMatch(new RegExp(`^${entryPrefix}[0-9a-f-]{36}$`));
  expect(pricingUrl.searchParams.get('od_placement_id')).toBe('gui__studio__header__all');
  expect(pricingUrl.searchParams.get('od_entry_at')).toBeTruthy();

  // Verify every emitted event passes tracking registry validation
  const eventNames = tracked.map(item => item.event);
  expect(eventNames).toEqual([
    'onetap_prompt_attempt',
    'onetap_prompt_observed',
    'onetap_credential_received',
    'onetap_login_success',
  ]);
  for (const row of tracked) {
    expect(
      validProperties(studioEvents, row.event as keyof typeof studioEvents, row.properties),
      JSON.stringify(row),
    ).toBe(true);
    expect(
      validPending(studioEvents, {
        event: row.event,
        event_id: crypto.randomUUID(),
        occurred_at: new Date().toISOString(),
        entrypoint: 'studio',
        device_timezone: 'UTC',
        utc_offset_minutes: 0,
        properties: row.properties,
      }),
    ).toBe(true);
  }
  expect(tracked[1].properties).toMatchObject({ outcome: 'dismissed', reason: 'unknown' });
  expect(tracked[3].properties).toMatchObject({
    surface: 'motion_web',
    is_new_user: true,
    plan_tier: 'free',
    post_login_action: 'redirect_pricing',
    ref: 'INVITE1',
    utm_source: 'twitter',
    utm_campaign: 'opengame',
  });

  window.removeEventListener('motion:account-changed', accountChanged);
  expect(container).toBeTruthy();
});

it('prompts as soon as the challenge and GIS are ready when the page is already older than the entry delay', async () => {
  const fetchSpy = vi.fn(async () =>
    Response.json({
      challengeId: 'otc_late',
      nonce: 'nonce_late',
      clientId: 'gid-late',
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
    }),
  );
  vi.stubGlobal('fetch', fetchSpy);
  const initialize = vi.fn();
  const prompt = vi.fn();

  mountOneTap({ pageAgeMs: () => MOTION_ONETAP_DELAY_MS + 3000 });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  const scriptEl = document.querySelector<HTMLScriptElement>(`script[src="${GOOGLE_GIS_SCRIPT_URL}"]`);
  expect(scriptEl).not.toBeNull();

  window.google = { accounts: { id: { initialize, prompt, disableAutoSelect: vi.fn(), cancel: vi.fn() } } };
  await act(async () => {
    scriptEl!.dispatchEvent(new Event('load'));
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

  // No timer advance needed: the page-entry delay has already elapsed
  expect(initialize).toHaveBeenCalledWith(expect.objectContaining({ client_id: 'gid-late', nonce: 'nonce_late' }));
  expect(prompt).toHaveBeenCalledTimes(1);
});

it('never requests the Google GIS script when the challenge is unavailable or rejected (404 not configured, 403 origin check)', async () => {
  for (const status of [404, 403]) {
    resetOneTapStateForTests();
    const fetchSpy = vi.fn(async () =>
      Response.json({ code: 'ONE_TAP_UNAVAILABLE', message: 'unavailable' }, { status }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    mountOneTap();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS + GOOGLE_GIS_LOAD_TIMEOUT_MS);
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith('/auth/one-tap/challenge', expect.objectContaining({ method: 'POST' }));
    expect(document.querySelector(`script[src="${GOOGLE_GIS_SCRIPT_URL}"]`)).toBeNull();
    expect(document.getElementById(ONETAP_ANCHOR_ID)).toBeNull();
    expect(tracked.some(entry => entry.event === 'onetap_login_failed')).toBe(false);
    const observed = tracked.find(entry => entry.event === 'onetap_prompt_observed');
    expect(observed?.properties).toMatchObject({
      surface: 'motion_web',
      outcome: 'challenge_failed',
      reason: 'ONE_TAP_UNAVAILABLE',
    });
    expect(validProperties(studioEvents, 'onetap_prompt_observed', observed!.properties)).toBe(true);

    act(() => root?.unmount());
    root = undefined;
    tracked.length = 0;
  }
});

it('omits prompt_parent_id on mobile viewports (< 768px) and reports script_load_failed on 5000ms timeout', async () => {
  setViewportWidth(390);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        challengeId: 'otc_mob',
        nonce: 'nonce_mob',
        clientId: 'gid-mob',
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      }),
    ),
  );

  mountOneTap();
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  // Never dispatch 'load' on script (requested at once) -> still waiting at 4999ms, times out at 5000ms
  await act(async () => {
    await vi.advanceTimersByTimeAsync(GOOGLE_GIS_LOAD_TIMEOUT_MS - 1);
    await Promise.resolve();
  });
  expect(tracked).toHaveLength(0);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
    await Promise.resolve();
  });

  expect(document.getElementById(ONETAP_ANCHOR_ID)).toBeNull();
  expect(tracked).toHaveLength(1);
  expect(tracked[0].event).toBe('onetap_prompt_observed');
  expect(tracked[0].properties).toMatchObject({
    surface: 'motion_web',
    outcome: 'script_load_failed',
    reason: 'script_load_failed',
  });
});

it('suppresses prompts after confirmed logout, cancels queued prompts, and discards late GIS callbacks', async () => {
  let capturedInit: GoogleAccountsIdInitializeConfig | null = null;
  const disableAutoSelect = vi.fn();
  const cancel = vi.fn();
  window.google = {
    accounts: {
      id: {
        initialize: vi.fn(cfg => {
          capturedInit = cfg;
        }),
        prompt: vi.fn(),
        disableAutoSelect,
        cancel,
      },
    },
  };

  const fetchSpy = vi.fn(async (url: string) => {
    if (url === '/auth/one-tap/challenge') {
      return Response.json({
        challengeId: 'otc_late',
        nonce: 'nonce_late',
        clientId: 'gid-late',
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      });
    }
    throw new Error(`Should not exchange after logout: ${url}`);
  });
  vi.stubGlobal('fetch', fetchSpy);

  mountOneTap();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(capturedInit).not.toBeNull();

  // Confirmed logout fires before a late GIS credential callback arrives
  suppressOneTapAfterConfirmedLogout();
  expect(sessionStorage.getItem(ONETAP_SUPPRESSED_ONCE_KEY)).toBe('1');
  expect(disableAutoSelect).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledTimes(1);

  // Late GIS callback must be silently discarded (never calls POST /auth/one-tap)
  await act(async () => {
    capturedInit!.callback({ credential: 'stale_late_jwt', select_by: 'user' });
    await Promise.resolve();
  });
  expect(fetchSpy).toHaveBeenCalledTimes(1);

  // First remount consumes od_onetap_suppressed_once without prompting
  act(() => root!.unmount());
  tracked.length = 0;
  mountOneTap();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS + 100);
  });
  expect(sessionStorage.getItem(ONETAP_SUPPRESSED_ONCE_KEY)).toBeNull();
  expect(fetchSpy).toHaveBeenCalledTimes(1);
  expect(tracked.map(e => e.event)).toEqual(['onetap_prompt_attempt', 'onetap_prompt_observed']);
  expect(tracked[0].properties.suppressed).toBe(true);
  expect(tracked[1].properties).toMatchObject({
    outcome: 'suppressed_after_logout',
    reason: 'suppressed_after_logout',
  });

  // A manual refresh still honors a confirmed Studio sign-out.
  act(() => root!.unmount());
  mountOneTap();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS);
    await Promise.resolve();
  });
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

it('reports onetap_login_failed and invokes onError without clearing drafts when backend rejects login', async () => {
  let capturedInit: GoogleAccountsIdInitializeConfig | null = null;
  window.google = {
    accounts: {
      id: {
        initialize: vi.fn(cfg => {
          capturedInit = cfg;
        }),
        prompt: vi.fn(),
      },
    },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/auth/session') return Response.json({ authenticated: false });
      if (url === '/auth/one-tap/challenge') {
        return Response.json({
          challengeId: 'otc_ban',
          nonce: 'nonce_ban',
          clientId: 'gid-ban',
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
        });
      }
      return Response.json({ code: 'ACCOUNT_BANNED', message: 'Your account is suspended.' }, { status: 403 });
    }),
  );

  const onError = vi.fn();
  mountOneTap({ onError });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS);
    await Promise.resolve();
    await Promise.resolve();
  });

  await act(async () => {
    capturedInit!.callback({ credential: 'banned_jwt', select_by: 'user' });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(onError).toHaveBeenCalledWith('Your account is suspended.', 'ACCOUNT_BANNED');
  const failed = tracked.find(item => item.event === 'onetap_login_failed');
  expect(failed?.properties).toMatchObject({
    surface: 'motion_web',
    error_code: 'ACCOUNT_BANNED',
  });
  expect(validProperties(studioEvents, 'onetap_login_failed', failed!.properties)).toBe(true);
});

it('resolves full od_* product entry attribution by URL -> localStorage -> od_attr priority and never reads, stores or forwards od_device_id', () => {
  localStorage.setItem(
    'od_attr',
    JSON.stringify({
      utm_source: 'cookie_src',
      utm_medium: 'od_attr_med',
      od_entry_id: 'entry_attr',
      od_conversion_source: 'pricing_banner',
      od_device_id: 'dev_from_od_attr',
    }),
  );
  document.cookie = `od_attr=${encodeURIComponent(JSON.stringify({ od_device_id: 'dev_from_cookie' }))}; path=/`;
  history.replaceState(
    null,
    '',
    '/explore?utm_source=url_src&od_origin=open_design&od_entry_source=openmotion_manage_subscription&od_entry_at=2026-11-24T01:30:00.000Z&od_campaign_id=black_friday_2026&od_placement_id=hero_slot&od_device_id=dev_123',
  );
  persistOneTapLandingAttribution();

  // Product entry metadata survives navigation, but older sources must not fill campaign gaps.
  history.replaceState(null, '', '/templates');
  const collected = collectOneTapAttribution();
  expect(collected.attribution.utmMedium).toBeUndefined();
  expect(collected.attribution).toMatchObject({
    utmSource: 'url_src',
    landingPath: '/explore',
    odEntry: {
      sourceProduct: 'open_design',
      entryId: 'entry_attr',
      sourceDetail: 'openmotion_manage_subscription',
      entryOccurredAt: '2026-11-24T01:30:00.000Z',
      campaignId: 'black_friday_2026',
      placementId: 'hero_slot',
      conversionSource: 'pricing_banner',
    },
  });
  // No device id from the URL, persisted storage, od_attr storage or the od_attr cookie is ever forwarded.
  expect(collected.attribution.odEntry).not.toHaveProperty('odDeviceId');
  expect(collected.attribution.odEntry).not.toHaveProperty('odDeviceIdConsent');
  expect(JSON.stringify(collected)).not.toMatch(/dev_123|dev_from_od_attr|dev_from_cookie/);
  const stored = localStorage.getItem(ONETAP_ATTRIBUTION_STORAGE_ENTRY);
  expect(stored).toBeTruthy();
  expect(stored).not.toContain('dev_123');

  // A URL carrying only od_device_id records no landing attribution at all.
  localStorage.removeItem(ONETAP_ATTRIBUTION_STORAGE_ENTRY);
  history.replaceState(null, '', '/explore?od_device_id=dev_only');
  persistOneTapLandingAttribution();
  expect(localStorage.getItem(ONETAP_ATTRIBUTION_STORAGE_ENTRY)).toBeNull();
  document.cookie = 'od_attr=; max-age=0; path=/';
});

it('consumes cross-origin od_onetap_suppress=1 on first landing, cleans the URL, and resumes prompting after refresh', async () => {
  history.replaceState(null, '', '/templates?od_onetap_suppress=1&utm_source=logout');
  const fetchSpy = vi.fn(async () =>
    Response.json({
      challengeId: 'otc_after_refresh',
      nonce: 'nonce_after_refresh',
      clientId: 'gid-refresh',
      expiresAt: new Date(Date.now() + 900_000).toISOString(),
    }),
  );
  vi.stubGlobal('fetch', fetchSpy);

  // First load: suppressed once and query param stripped cleanly
  mountOneTap();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS + 100);
  });
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(window.location.search).toBe('?utm_source=logout');
  expect(tracked.map(e => e.event)).toEqual(['onetap_prompt_attempt', 'onetap_prompt_observed']);
  expect(tracked[1].properties).toMatchObject({
    outcome: 'suppressed_after_logout',
    reason: 'suppressed_after_logout',
  });

  // Subsequent mount (simulated refresh): resumes prompting normally
  act(() => root!.unmount());
  mountOneTap();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS);
    await Promise.resolve();
  });
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

it('degrades silently on pre-display challenge failure, shows localized failure alert + Go-to-Login CTA on post-click failure, and preserves drafts/filters (ERR-06/07)', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  let challengeSeq = 0;
  let capturedInit: GoogleAccountsIdInitializeConfig | null = null;
  window.google = {
    accounts: {
      id: {
        initialize: vi.fn(cfg => {
          capturedInit = cfg;
        }),
        prompt: vi.fn(),
        disableAutoSelect: vi.fn(),
        cancel: vi.fn(),
      },
    },
  };

  let exchangeMode: 'invalid' | 'banned' = 'invalid';
  let accountSummaryFetches = 0;
  const fetchSpy = vi.fn(async (url: string) => {
    if (String(url).includes('account/summary')) {
      accountSummaryFetches += 1;
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (url === '/auth/session') return Response.json({ authenticated: false });
    if (url === '/auth/one-tap/challenge') {
      challengeSeq += 1;
      if (challengeSeq === 1) {
        return Response.json(
          { code: 'AUTH_UNAVAILABLE', message: 'One Tap temporarily unavailable' },
          { status: 503 },
        );
      }
      return Response.json({
        challengeId: `otc_ui_retry_${challengeSeq}`,
        nonce: `nonce_ui_retry_${challengeSeq}`,
        clientId: 'gid-ui-retry',
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      });
    }
    if (url === '/auth/one-tap') {
      if (exchangeMode === 'banned') {
        return Response.json(
          { code: 'ACCOUNT_BANNED', message: 'This account has been banned.' },
          { status: 403 },
        );
      }
      return Response.json(
        { code: 'INVALID_ID_TOKEN', message: 'Invalid Google ID token.' },
        { status: 401 },
      );
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', fetchSpy);

  const loginNavigations: string[] = [];
  function StudioErrorRecoveryHarness() {
    const toast = useToast();
    const [draft, setDraft] = useState('My unsaved storyboard brief');
    const [filter, setFilter] = useState('cinema');
    return (
      <I18nProvider initialLocale="zh-CN">
        <WorkspaceGoogleOneTap
          bfBannerVisible={false}
          hostChrome={false}
          showToast={toast.showToast}
          dismissToast={toast.dismissToast}
          navigateToLogin={url => loginNavigations.push(url)}
        />
        <StudioToastViewport {...toast} />
        <textarea
          aria-label="Draft brief"
          value={draft}
          onChange={e => setDraft(e.target.value)}
        />
        <select
          aria-label="Category filter"
          value={filter}
          onChange={e => setFilter(e.target.value)}
        >
          <option value="all">All</option>
          <option value="cinema">Cinema</option>
        </select>
      </I18nProvider>
    );
  }

  const container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root!.render(<StudioErrorRecoveryHarness />);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(accountSummaryFetches).toBeGreaterThanOrEqual(1);

  // 1. Pre-display challenge 503 MUST degrade silently without rendering any alert (ERR-06)
  await act(async () => {
    await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(challengeSeq).toBe(1);
  expect(document.body.querySelector('[role="alert"]')).toBeNull();

  // 2. Trigger fresh prompt and simulate post-click ordinary verification failure -> localized copy + 「去登录」 CTA (ERR-06/07)
  await act(async () => {
    retryMotionOneTap();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(challengeSeq).toBe(2);
  expect(capturedInit).not.toBeNull();

  await act(async () => {
    capturedInit!.callback({ credential: 'jwt_invalid', select_by: 'user' });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  const alertEl = document.body.querySelector('[role="alert"]');
  expect(alertEl?.textContent).toContain('登录失败，请重试或选择其他方式登录');
  const goLoginBtn = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
    btn => btn.textContent?.includes('去登录'),
  );
  expect(goLoginBtn).toBeTruthy();

  await act(async () => {
    goLoginBtn!.click();
  });
  expect(loginNavigations).toHaveLength(1);
  expect(loginNavigations[0]).toMatch(/^\/auth\/login\?returnTo=/);

  // 3. Post-click ACCOUNT_BANNED -> displays banned copy (ERR-06)
  exchangeMode = 'banned';
  await act(async () => retryMotionOneTap());
  expect(challengeSeq).toBe(3);
  await act(async () => {
    capturedInit!.callback({ credential: 'jwt_banned', select_by: 'user' });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(500);
  });
  const bannedAlertText = document.body.querySelector('[role="alert"]')?.textContent ?? '';
  expect(bannedAlertText).toContain('账号已临时停用');
  expect(bannedAlertText).toContain('异常支付风险');
  expect(bannedAlertText).toContain('support@open-design.ai');
  expect(bannedAlertText).toContain('去登录');

  // Draft and filter state stay 100% intact across failures
  expect(container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Draft brief"]')?.value).toBe(
    'My unsaved storyboard brief',
  );
  expect(container.querySelector<HTMLSelectElement>('select[aria-label="Category filter"]')?.value).toBe(
    'cinema',
  );
});

it('restores One Tap eligibility immediately on manual page reload after in-page logout (SHOW-04)', async () => {
  sessionStorage.setItem(ONETAP_SUPPRESSED_ONCE_KEY, '1');
  const getEntriesSpy = vi
    .spyOn(performance, 'getEntriesByType')
    .mockReturnValue([{ type: 'reload' } as PerformanceEntry]);
  window.google = {
    accounts: {
      id: {
        initialize: vi.fn(),
        prompt: vi.fn(),
        disableAutoSelect: vi.fn(),
        cancel: vi.fn(),
      },
    },
  };
  const fetchSpy = vi.fn(async (url: string) => {
    if (url === '/auth/one-tap/challenge') {
      return Response.json({
        challengeId: 'otc_reload_ok',
        nonce: 'nonce_reload_ok',
        clientId: 'gid-reload',
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', fetchSpy);

  try {
    mountOneTap();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(sessionStorage.getItem(ONETAP_SUPPRESSED_ONCE_KEY)).toBeNull();
    expect(fetchSpy).toHaveBeenCalledWith('/auth/one-tap/challenge', expect.objectContaining({ method: 'POST' }));
  } finally {
    getEntriesSpy.mockRestore();
  }
});

it('parses real od-landing compact od_attr cookie keys (s/m/c/ct/tm/lp) and treats ref as organic referrer without forwarding as referralCode', () => {
  history.replaceState(null, '', '/explore');
  document.cookie = `od_attr=${encodeURIComponent(
    JSON.stringify({ s: 'x_launch', m: 'social', c: 'bf2026', ct: 'hero', tm: 'motion', lp: '/zh/motion/' }),
  )}; path=/`;
  const compact = collectOneTapAttribution();
  expect(compact.attribution.utmSource).toBe('x_launch');
  expect(compact.attribution.utmMedium).toBe('social');
  expect(compact.attribution.utmCampaign).toBe('bf2026');
  expect(compact.attribution.utmContent).toBe('hero');
  expect(compact.attribution.utmTerm).toBe('motion');
  expect(compact.attribution.landingPath).toBe('/zh/motion/');
  expect(compact.referralCode).toBeUndefined();

  // Organic referrer fallback when `s` is absent: `ref` is referrer hostname, NEVER an invite referralCode
  document.cookie = `od_attr=${encodeURIComponent(JSON.stringify({ ref: 'google.com', lp: '/pricing/' }))}; path=/`;
  const organic = collectOneTapAttribution();
  expect(organic.attribution.utmSource).toBe('google.com');
  expect(organic.attribution.utmMedium).toBe('referrer');
  expect(organic.attribution.landingPath).toBe('/pricing/');
  expect(organic.referralCode).toBeUndefined();
});

it('supports cross-tab logout cancellation and in-place retry with a fresh challenge', async () => {
  vi.spyOn(odSilentSignInFrame, 'run').mockResolvedValue(false);
  let challengeSeq = 0;
  let capturedInit: GoogleAccountsIdInitializeConfig | null = null;
  const disableAutoSelect = vi.fn();
  window.google = {
    accounts: {
      id: {
        initialize: vi.fn(cfg => {
          capturedInit = cfg;
        }),
        prompt: vi.fn(),
        disableAutoSelect,
        cancel: vi.fn(),
      },
    },
  };

  let failFirstExchange = true;
  const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/auth/session') return Response.json({ authenticated: false });
    if (url === '/auth/one-tap/challenge') {
      challengeSeq += 1;
      return Response.json({
        challengeId: `otc_retry_${challengeSeq}`,
        nonce: `nonce_retry_${challengeSeq}`,
        clientId: 'gid-retry',
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      });
    }
    if (url === '/auth/one-tap') {
      const body = JSON.parse(String(init?.body)) as { challengeId: string };
      if (failFirstExchange) {
        failFirstExchange = false;
        return Response.json({ code: 'AUTH_UNAVAILABLE', message: 'Temporary outage' }, { status: 503 });
      }
      expect(body.challengeId).toBe('otc_retry_2');
      return Response.json({
        authenticated: true,
        user: { id: 'om_u2', appUserId: 'usr_app_retry', email: 'retry@example.com', displayName: 'Retry' },
        activeWorkspaceId: 'ws_2',
        isNewUser: false,
        planTier: 'plus',
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', fetchSpy);

  const onError = vi.fn();
  const refreshAccount = vi.fn(async () => {});
  const navigateToPricing = vi.fn();
  mountOneTap({ onError, refreshAccount, navigateToPricing });

  await act(async () => {
    await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS);
    await Promise.resolve();
    await Promise.resolve();
  });

  // First attempt fails transiently with 503
  await act(async () => {
    capturedInit!.callback({ credential: 'jwt_1', select_by: 'user' });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(onError).toHaveBeenCalledWith(
    'Sign-in failed. Please try again or choose another sign-in method.',
    'AUTH_UNAVAILABLE',
  );

  // Trigger in-place retry -> fetches a fresh challenge (otc_retry_2) and succeeds
  act(() => {
    retryMotionOneTap();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(challengeSeq).toBe(2);

  await act(async () => {
    capturedInit!.callback({ credential: 'jwt_2', select_by: 'user' });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(refreshAccount).toHaveBeenCalledTimes(1);
  expect(syncedIdentities.at(-1)).toEqual({ signedIn: true, userId: 'usr_app_retry', workspaceId: 'ws_2' });
  // Paid accounts stay signed in on the current page.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(navigateToPricing).not.toHaveBeenCalled();
  expect(tracked.find(row => row.event === 'onetap_login_success')?.properties).toMatchObject({
    plan_tier: 'plus',
    post_login_action: 'in_place',
  });

  // Cross-tab logout storage event cancels local runtime and disables auto-select
  window.dispatchEvent(
    new StorageEvent('storage', { key: ONETAP_SYNC_STORAGE_KEY, newValue: String(Date.now()) }),
  );
  expect(disableAutoSelect).toHaveBeenCalled();
});

it('reports pre-prompt challenge failures as onetap_prompt_observed(challenge_failed) instead of onetap_login_failed', async () => {
  // 1. 503 challenge error
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ code: 'AUTH_UNAVAILABLE' }, { status: 503 })),
  );
  mountOneTap();
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(tracked.some(e => e.event === 'onetap_login_failed')).toBe(false);
  const errObserved = tracked.find(e => e.event === 'onetap_prompt_observed');
  expect(errObserved?.properties).toMatchObject({
    surface: 'motion_web',
    outcome: 'challenge_failed',
    reason: 'AUTH_UNAVAILABLE',
  });
  expect(validProperties(studioEvents, 'onetap_prompt_observed', errObserved!.properties)).toBe(true);

  // 2. Malformed challenge payload -> CHALLENGE_INVALID
  act(() => root?.unmount());
  root = undefined;
  tracked.length = 0;
  resetOneTapStateForTests();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ challengeId: 'only-id' }, { status: 200 })));
  mountOneTap();
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(tracked.some(e => e.event === 'onetap_login_failed')).toBe(false);
  const invalidObserved = tracked.find(e => e.event === 'onetap_prompt_observed');
  expect(invalidObserved?.properties).toMatchObject({
    surface: 'motion_web',
    outcome: 'challenge_failed',
    reason: 'CHALLENGE_INVALID',
  });
  expect(validProperties(studioEvents, 'onetap_prompt_observed', invalidObserved!.properties)).toBe(true);

  // 3. Network timeout -> NETWORK_TIMEOUT
  act(() => root?.unmount());
  root = undefined;
  tracked.length = 0;
  resetOneTapStateForTests();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new DOMException('timed out', 'TimeoutError');
    }),
  );
  mountOneTap();
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(tracked.some(e => e.event === 'onetap_login_failed')).toBe(false);
  const timeoutObserved = tracked.find(e => e.event === 'onetap_prompt_observed');
  expect(timeoutObserved?.properties).toMatchObject({
    surface: 'motion_web',
    outcome: 'challenge_failed',
    reason: 'NETWORK_TIMEOUT',
  });
  expect(validProperties(studioEvents, 'onetap_prompt_observed', timeoutObserved!.properties)).toBe(true);
});

it('suppresses pre-prompt challenge and error telemetry for crawler UAs, hidden tabs, and pagehide navigation', async () => {
  // 1. Known crawler UAs never request /auth/one-tap/challenge or emit telemetry
  const originalUa = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
  try {
    for (const ua of [
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
    ]) {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: ua });
      const fetchSpy = vi.fn(async () => Response.json({ code: 'AUTH_UNAVAILABLE' }, { status: 503 }));
      vi.stubGlobal('fetch', fetchSpy);
      mountOneTap();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS + 500);
      });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(tracked).toEqual([]);
      act(() => root?.unmount());
      root = undefined;
      resetOneTapStateForTests();
    }
  } finally {
    if (originalUa) Object.defineProperty(navigator, 'userAgent', originalUa);
    else delete (navigator as { userAgent?: string }).userAgent;
  }

  // 2. Hidden tab defers challenge prefetch until visibilityState becomes visible
  const originalVis = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  let visState: DocumentVisibilityState = 'hidden';
  try {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visState,
    });
    const initialize = vi.fn();
    const prompt = vi.fn();
    window.google = { accounts: { id: { initialize, prompt, disableAutoSelect: vi.fn(), cancel: vi.fn() } } };
    const fetchSpy = vi.fn(async () =>
      Response.json({
        challengeId: 'otc_vis',
        nonce: 'nonce_vis',
        clientId: 'gid-vis',
        expiresAt: '2099-01-01T00:00:00Z',
      }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    mountOneTap({ pageAgeMs: () => 5000 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS + 500);
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    visState = 'visible';
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledTimes(1);
  } finally {
    if (originalVis) Object.defineProperty(document, 'visibilityState', originalVis);
    else delete (document as { visibilityState?: string }).visibilityState;
    act(() => root?.unmount());
    root = undefined;
    tracked.length = 0;
    resetOneTapStateForTests();
  }

  // 3. pagehide during in-flight challenge emits zero error telemetry
  let rejectFetch!: (err: unknown) => void;
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise<Response>((_resolve, reject) => {
          rejectFetch = reject;
        }),
    ),
  );
  mountOneTap();
  await act(async () => {
    await Promise.resolve();
  });
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'));
    rejectFetch(new TypeError('Failed to fetch'));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(tracked).toEqual([]);
});

it('stays hidden after a manual Studio sign-out, across refreshes, until the user signs in again', async () => {
  const fetchSpy = vi.fn(async () =>
    Response.json({ challengeId: 'otc_opt_out', nonce: 'nonce_opt_out', clientId: 'gid-opt-out', expiresAt: new Date(Date.now() + 900_000).toISOString() }),
  );
  vi.stubGlobal('fetch', fetchSpy);
  localStorage.setItem(OD_SILENT_SIGNIN_OPT_OUT_KEY, '1');

  for (let load = 0; load < 2; load += 1) {
    tracked.length = 0;
    mountOneTap();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS + 100);
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(tracked[1]?.properties).toMatchObject({ outcome: 'suppressed_after_logout' });
    act(() => root!.unmount());
  }

  // Signing in again (the next signed-in account summary) clears the opt-out and One Tap may prompt later.
  localStorage.removeItem(OD_SILENT_SIGNIN_OPT_OUT_KEY);
  mountOneTap();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS);
    await Promise.resolve();
  });
  expect(fetchSpy).toHaveBeenCalledTimes(1);
});

it.each([
  ['?tracking=off', '?tracking=off', '?tracking=off'],
  ['', '?tracking=off', ''],
  ['?tracking=off', '', '?tracking=off'],
])('reads the current tracking preference for challenge "%s", session probe "%s" and exchange "%s"', async (challenge, probe, exchange) => {
  history.replaceState(null, '', '/studio/' + challenge);
  let config: GoogleAccountsIdInitializeConfig;
  window.google = { accounts: { id: {
    initialize: value => { config = value; },
    prompt: vi.fn(), cancel: vi.fn(), disableAutoSelect: vi.fn(),
  } } };
  const fetcher = vi.fn(async (url: string) => {
    const path = url.split('?')[0];
    if (path === '/auth/one-tap/challenge') {
      return Response.json({ challengeId: 'fixture', nonce: 'nonce', clientId: 'client', expiresAt: new Date(Date.now() + 900_000).toISOString() });
    }
    if (path === '/auth/session') {
      history.replaceState(null, '', '/studio/' + exchange);
      return Response.json({ authenticated: false });
    }
    if (path === '/auth/one-tap') return Response.json({ authenticated: true, planTier: 'plus' });
    throw new Error(`Unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', fetcher);
  const { props } = mountOneTap();
  await act(async () => vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS));
  history.replaceState(null, '', '/studio/' + probe);
  await act(async () => config.callback({ credential: 'fixture' }));
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    '/auth/one-tap/challenge' + challenge, '/auth/session' + probe, '/auth/one-tap' + exchange,
  ]);
  expect(props.refreshAccount).toHaveBeenCalledOnce();
});

it('Round 4 Fix 3: One Tap never mints od_device_id or forwards v2 touch cookies when tracking is disabled or GPC-only is active', async () => {
  const runCase = async (mode: 'disabled' | 'gpc') => {
    resetTrackingV2ForTests();
    resetOneTapStateForTests();
    localStorage.clear();
    document.cookie = 'od_device_id=; Path=/; Max-Age=0';
    document.cookie = `od_first_touch=${encodeURIComponent(JSON.stringify({ utm_source: 'ads' }))}; Path=/`;
    document.cookie = `od_last_touch=${encodeURIComponent(JSON.stringify({ ref_share_id: 'sh_1' }))}; Path=/`;

    const origDnt = Object.getOwnPropertyDescriptor(navigator, 'doNotTrack');
    const origGpc = Object.getOwnPropertyDescriptor(navigator, 'globalPrivacyControl');
    if (mode === 'gpc') {
      Object.defineProperty(navigator, 'doNotTrack', { value: '0', configurable: true });
      Object.defineProperty(navigator, 'globalPrivacyControl', { value: true, configurable: true });
    }
    try {
      configureTrackingV2(
        buildBrowserTrackingRuntimeConfig({
          posthogEnabled: mode === 'gpc',
          allowlistEnabled: mode === 'gpc',
          protocol: 'v2',
          env: 'test',
          surface: 'cloud_web',
          appVersion: '2.0.0',
          appCommit: '1234567',
        }),
      );

      let capturedInit: GoogleAccountsIdInitializeConfig | null = null;
      window.google = {
        accounts: {
          id: {
            initialize: vi.fn(cfg => { capturedInit = cfg; }),
            prompt: vi.fn(),
            disableAutoSelect: vi.fn(),
            cancel: vi.fn(),
          },
        },
      };

      const exchangeCalls: Array<{ body: Record<string, unknown>; headers: Record<string, string> }> = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string, init?: RequestInit) => {
          if (url === '/auth/session?tracking=off') return Response.json({ authenticated: false });
          if (url === '/auth/one-tap/challenge?tracking=off') {
            return Response.json({
              challengeId: `otc_${mode}`,
              nonce: `nonce_${mode}`,
              clientId: `gid-${mode}`,
              expiresAt: new Date(Date.now() + 900_000).toISOString(),
            });
          }
          if (url === '/auth/one-tap?tracking=off') {
            const headers: Record<string, string> = {};
            new Headers(init?.headers).forEach((v, k) => { headers[k.toLowerCase()] = v; });
            exchangeCalls.push({
              body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
              headers,
            });
            return Response.json({
              authenticated: true,
              user: { id: 'om_u_gpc', appUserId: `usr_${mode}`, email: 'u@example.test', displayName: 'U' },
              activeWorkspaceId: 'ws_gpc',
              isNewUser: false,
              planTier: 'plus',
            });
          }
          throw new Error(`Unexpected fetch: ${url}`);
        }),
      );

      mountOneTap();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS);
        await Promise.resolve();
        await Promise.resolve();
      });
      await act(async () => {
        capturedInit!.callback({ credential: `jwt_${mode}`, select_by: 'user' });
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(exchangeCalls).toHaveLength(1);
      expect(exchangeCalls[0]!.body.deviceId).toBeUndefined();
      expect(exchangeCalls[0]!.body.firstTouch).toBeUndefined();
      expect(exchangeCalls[0]!.body.lastTouch).toBeUndefined();
      expect(exchangeCalls[0]!.headers['x-od-device-id']).toBeUndefined();
      expect(document.cookie).not.toMatch(/od_device_id=[^;]+/);
      expect(localStorage.getItem('openmotion:tracking:device_id')).toBeNull();
    } finally {
      if (root) {
        act(() => root!.unmount());
      }
      if (origDnt) Object.defineProperty(navigator, 'doNotTrack', origDnt);
      else delete (navigator as { doNotTrack?: unknown }).doNotTrack;
      if (origGpc) Object.defineProperty(navigator, 'globalPrivacyControl', origGpc);
      else delete (navigator as { globalPrivacyControl?: unknown }).globalPrivacyControl;
      document.cookie = 'od_first_touch=; Path=/; Max-Age=0';
      document.cookie = 'od_last_touch=; Path=/; Max-Age=0';
      resetTrackingV2ForTests();
    }
  };

  await runCase('disabled');
  await runCase('gpc');
});

it.each(['free', 'go'])('keeps a %s account on its authoring page after One Tap', async tier => {
  let config: GoogleAccountsIdInitializeConfig | undefined;
  const refreshAccount = vi.fn(async () => {});
  const navigateToPricing = vi.fn();
  window.google = { accounts: { id: {
    initialize: value => { config = value; },
    prompt: vi.fn(), cancel: vi.fn(), disableAutoSelect: vi.fn(),
  } } };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/auth/session'
    ? Response.json({ authenticated: false })
    : url === '/auth/one-tap/challenge'
    ? Response.json({ challengeId: 'fixture', nonce: 'fixture-nonce', clientId: 'fixture-client', expiresAt: new Date(Date.now() + 900_000).toISOString() })
    : Response.json({ authenticated: true, user: { appUserId: 'fixture-user' }, activeWorkspaceId: 'fixture-workspace', planTier: tier })));
  mountOneTap({ stayOnPage: true, refreshAccount, navigateToPricing });
  await act(async () => { await vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS); });
  expect(config).toBeDefined();
  await act(async () => {
    config!.callback({ credential: 'fixture-google-credential', select_by: 'user' });
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(refreshAccount).toHaveBeenCalledTimes(1);
  expect(navigateToPricing).not.toHaveBeenCalled();
  expect(tracked.find(event => event.event === 'onetap_login_success')?.properties).toMatchObject({ plan_tier: tier, post_login_action: 'in_place' });
});

it('uses the official GIS button in the explicit modal and delegates session confirmation to the modal', async () => {
  let config: GoogleAccountsIdInitializeConfig | undefined;
  const prompt = vi.fn();
  const renderButton = vi.fn();
  const onSuccess = vi.fn(async () => {});
  const refreshAccount = vi.fn(async () => {});
  const navigateToPricing = vi.fn();
  const button = document.createElement('div');
  document.body.append(button);
  window.google = { accounts: { id: {
    initialize: value => { config = value; }, renderButton, prompt, cancel: vi.fn(),
  } } };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/auth/one-tap/challenge'
    ? Response.json({ challengeId: 'fixture', nonce: 'fixture-nonce', clientId: 'fixture-client', expiresAt: new Date(Date.now() + 900_000).toISOString() })
    : Response.json({ authenticated: true, user: { appUserId: 'fixture-user' }, activeWorkspaceId: 'fixture-workspace', planTier: 'free' })));
  mountOneTap({ explicitButton: button, stayOnPage: true, onSuccess, refreshAccount, navigateToPricing });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(config?.use_fedcm_for_button).toBe(true);
  expect(renderButton).toHaveBeenCalledWith(button, expect.objectContaining({ type: 'standard', text: 'continue_with' }));
  expect(prompt).not.toHaveBeenCalled();
  await act(async () => {
    config!.callback({ credential: 'fixture-google-credential' });
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(onSuccess).toHaveBeenCalledTimes(1);
  expect(refreshAccount).not.toHaveBeenCalled();
  expect(navigateToPricing).not.toHaveBeenCalled();
  button.remove();
});

it.each(['dismiss', 'eligible-success'] as const)('settles the registration bonus after One Tap %s', async outcome => {
  let config: GoogleAccountsIdInitializeConfig | undefined;
  let moment: ((notification: GooglePromptMomentNotification) => void) | undefined;
  window.google = { accounts: { id: {
    initialize: value => { config = value; },
    prompt: listener => { moment = listener; },
    cancel: vi.fn(),
  } } };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/auth/session') return Response.json({ authenticated: false });
    if (url === '/auth/one-tap/challenge') return Response.json({ challengeId: 'signup', nonce: 'signup-nonce', clientId: 'client', expiresAt: new Date(Date.now() + 900_000).toISOString() });
    if (url === '/auth/one-tap') return Response.json({ authenticated: true, user: { appUserId: 'signup-user' }, planTier: 'free' });
    throw new Error('Unexpected One Tap fixture request');
  }));
  const onPromptSettled = vi.fn();
  const navigateToPricing = vi.fn();
  const refreshAccount = vi.fn(async () => ({
    state: 'signed-in' as const, consoleUrl: 'https://open-design.ai', signupGrantUsage: {
      enabled: true, status: 'active' as const, balanceUsd: '0.1', expiresAt: null, defaultImageModelId: null, models: [],
    },
  }));
  mountOneTap({ onPromptSettled, navigateToPricing, refreshAccount, pageAgeMs: () => MOTION_ONETAP_DELAY_MS + 1 });
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(moment).toBeTypeOf('function');
  expect(onPromptSettled.mock.calls).toEqual([[false]]);
  if (outcome === 'dismiss') {
    act(() => moment?.({ isDismissedMoment: () => true }));
    expect(onPromptSettled.mock.calls).toEqual([[false], [true]]);
    act(() => moment?.({ isSkippedMoment: () => true }));
    expect(onPromptSettled.mock.calls).toEqual([[false], [true]]);
    expect(refreshAccount).not.toHaveBeenCalled();
  } else {
    act(() => moment?.({ isDismissedMoment: () => true, getDismissedReason: () => 'credential_returned' }));
    expect(onPromptSettled.mock.calls).toEqual([[false]]);
    await act(async () => {
      config?.callback({ credential: 'fixture-token' });
      moment?.({ isSkippedMoment: () => true });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(onPromptSettled).not.toHaveBeenCalledWith(true);
    expect(refreshAccount).toHaveBeenCalledTimes(1);
    expect(navigateToPricing).not.toHaveBeenCalled();
    expect(tracked.at(-1)?.properties.post_login_action).toBe('in_place');
  }
});

it.each(['user_cancel', 'tap_outside'] as const)('settles without sign-in on One Tap %s dismissal so signup grant card can render', async reason => {
  let moment: ((notification: GooglePromptMomentNotification) => void) | undefined;
  window.google = { accounts: { id: {
    initialize: vi.fn(),
    prompt: listener => { moment = listener; },
    cancel: vi.fn(),
  } } };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/auth/one-tap/challenge') return Response.json({
      challengeId: 'dismiss', nonce: 'dismiss-nonce', clientId: 'client', expiresAt: new Date(Date.now() + 900_000).toISOString(),
    });
    throw new Error('Unexpected One Tap fixture request');
  }));
  const onPromptSettled = vi.fn();
  mountOneTap({ onPromptSettled, pageAgeMs: () => MOTION_ONETAP_DELAY_MS + 1 });
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(onPromptSettled.mock.calls).toEqual([[false]]);
  act(() => moment?.({ isDismissedMoment: () => true, getDismissedReason: () => reason }));
  expect(onPromptSettled.mock.calls).toEqual([[false], [true]]);
});

it('ends a stalled One Tap challenge at the configured deadline', async () => {
  const fetcher = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}));
  vi.stubGlobal('fetch', fetcher);
  mountOneTap({ exchangeTimeoutMs: 15000 });
  await act(async () => vi.advanceTimersByTimeAsync(14999));
  const signal = fetcher.mock.calls.find(([url]) => url === '/auth/one-tap/challenge')?.[1]?.signal;
  expect(signal?.aborted).toBe(false);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(signal?.aborted).toBe(true);
  expect(tracked.find(e => e.event === 'onetap_prompt_observed')?.properties).toMatchObject({
    outcome: 'challenge_failed', reason: 'NETWORK_TIMEOUT',
  });
});

it.each(['authenticated', 'guest', 'unavailable', 'rejected', 'no headers'] as const)(
  'attributes a stalled One Tap exchange only after a successful response and session check (%s)',
  async outcome => {
    let config: GoogleAccountsIdInitializeConfig | undefined;
    const onSuccess = vi.fn();
    const onError = vi.fn();
    const refreshAccount = vi.fn(async () => {});
    let posts = 0;
    const probes: string[] = [];
    window.google = { accounts: { id: {
      initialize: value => { config = value; },
      prompt: vi.fn(), cancel: vi.fn(), disableAutoSelect: vi.fn(),
    } } };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.startsWith('/auth/session')) {
        probes.push(url);
        if (!posts) return Response.json({ authenticated: false });
        return outcome === 'unavailable' ? new Response(null, { status: 503 })
          : Response.json({ authenticated: outcome !== 'guest' });
      }
      if (url === '/auth/one-tap/challenge') return Response.json({ challengeId: 'test', nonce: 'test', clientId: 'test', expiresAt: new Date(Date.now() + 900_000).toISOString() });
      if (url !== '/auth/one-tap') return Response.json({});
      posts++;
      history.replaceState(null, '', '/studio/?tracking=off');
      if (outcome === 'no headers') return new Promise<Response>(() => {});
      return new Response(new ReadableStream(), { status: outcome === 'rejected' ? 403 : 200 });
    }));
    mountOneTap({ onSuccess, onError, refreshAccount, stayOnPage: true, exchangeTimeoutMs: 1000 });
    await act(async () => vi.advanceTimersByTimeAsync(MOTION_ONETAP_DELAY_MS));
    await act(async () => {
      config!.callback({ credential: crypto.randomUUID(), select_by: 'user' });
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(posts).toBe(1);
    expect(probes).toEqual(outcome === 'rejected' ? ['/auth/session'] : ['/auth/session', '/auth/session?tracking=off']);
    const syncOnly = outcome === 'no headers';
    const success = outcome === 'authenticated';
    expect(onSuccess).toHaveBeenCalledTimes(success ? 1 : 0);
    expect(refreshAccount).toHaveBeenCalledTimes(success || syncOnly ? 1 : 0);
    expect(onError).toHaveBeenCalledTimes(success || syncOnly ? 0 : 1);
    expect(tracked.filter(e => e.event === 'onetap_login_failed')).toHaveLength(success || syncOnly ? 0 : 1);
    expect(tracked.filter(e => e.event === 'onetap_login_success')).toHaveLength(success ? 1 : 0);
  },
);
