// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { V2RouteContext } from '../router/V2RouteContext';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } from './trackingV2';
import { exceedsResolutionCap, imageResolutionCap } from '../../../shared/image-resolution-cap';
import { isInsufficientBalanceError, type CloudAccountSummary } from './AccountSettings';
import { AssetGenerationCard } from './AssetCreationVisuals';
import { BLACK_FRIDAY_ENDS_AT, BLACK_FRIDAY_STARTS_AT } from './campaignAttribution';
import { isResolutionLockedForComposer } from '../../../shared/image-resolution-cap';
import { normalizeAccountSummary } from './normalizeAccountSummary';
import { subscribeEntitlementModal, type EntitlementModalRequest } from './entitlementModalBus';
import { AssetsGuestEmptyState } from './EntitlementTouchpointCards';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.clearAllMocks();
});

function signedInAccount(plan: string): CloudAccountSummary {
  return { state: 'signed-in', consoleUrl: 'https://open-design.ai', plan };
}

describe('Account resolution cap and insufficient balance helpers', () => {
  it('reads exact model overrides without inferring limits from a plan or label', () => {
    const account = { ...signedInAccount('Plus'), imageResolutionLimits: { default: '2K', models: { custom: '4K' } } } as const;
    expect(imageResolutionCap(account, 'custom')).toBe('4K');
    expect(imageResolutionCap(account, 'custom-clone')).toBe('2K');
    expect(imageResolutionCap(account, 'constructor')).toBe('2K');
    expect(imageResolutionCap({ ...account, billingUnavailable: true }, 'custom')).toBeUndefined();
    expect(imageResolutionCap(signedInAccount('Max'), 'seedream-5.5')).toBeUndefined();

    expect(exceedsResolutionCap('1.5K', '1K')).toBe(true);
    expect(exceedsResolutionCap('2K', '1K')).toBe(true);
    expect(exceedsResolutionCap('1K', '1K')).toBe(false);
    expect(exceedsResolutionCap('1536x1024', '1K')).toBe(true);
    expect(exceedsResolutionCap('1024x1024', '1K')).toBe(false);
    expect(exceedsResolutionCap('2048x2048', '1K')).toBe(true);
    expect(exceedsResolutionCap('2048x2048', '2K')).toBe(false);
    expect(exceedsResolutionCap('4K', '2K')).toBe(true);
    expect(exceedsResolutionCap('4K', '4K')).toBe(false);
  });

  it('keeps model-only limits authoritative for the legacy composer', () => {
    const account = { ...signedInAccount('Plus'), imageResolutionLimits: { models: { custom: '2K' } } } as const;
    expect(isResolutionLockedForComposer('4K', 'image', account, 'account:custom', 'plus', false, true)).toBe(true);
    expect(isResolutionLockedForComposer('4K', 'image', account, 'account:other', 'plus', false, true)).toBe(false);
  });

  it('uses only signed-in resolution settings and ignores malformed or unavailable billing data', () => {
    const billing = { plan: 'future', imageResolutionLimits: { default: '2K', models: { custom: '4K', broken: 'unknown' } } };
    const user = { id: 'user' };
    const account = normalizeAccountSummary({ authenticated: true, user, billing });
    expect(imageResolutionCap(account, 'custom')).toBe('4K');
    expect(imageResolutionCap(account, 'broken')).toBe('2K');
    expect(normalizeAccountSummary({ authenticated: false, billing }).imageResolutionLimits).toBeUndefined();
    expect(normalizeAccountSummary({ authenticated: true, user, billing: { ...billing, unavailable: true } }).imageResolutionLimits).toBeUndefined();
  });

  it('matches insufficient balance errors and never triggers on 429/503/rate limits', () => {
    expect(isInsufficientBalanceError('Your OpenDesign balance is too low for this request. Top up in OpenDesign Console, then try again.')).toBe(true);
    expect(isInsufficientBalanceError('402 Payment Required: insufficient credits')).toBe(true);
    expect(isInsufficientBalanceError('可用余额不足，请充值')).toBe(true);
    expect(isInsufficientBalanceError('HTTP 503 Service Unavailable')).toBe(false);
    expect(isInsufficientBalanceError('429 Too Many Requests: rate limit exceeded')).toBe(false);
    expect(isInsufficientBalanceError('Request timed out')).toBe(false);
  });
});

describe('AssetsGuestEmptyState touchpoint tracking', () => {
  it('suppresses hidden routes, emits v2 view once across remounts, and pairs sign-in clicks with entry_id', async () => {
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
    const modalRequests: EntitlementModalRequest[] = [];
    const unsubscribe = subscribeEntitlementModal(request => modalRequests.push(request));
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const assetsRoute = {
      arrival: { arrivalKey: 'home:assets', page: 'home' as const, scene: 'assets' as const },
      suppressed: false,
    };
    try {
      act(() => {
        root!.render(
          <I18nProvider initialLocale="en">
            <V2RouteContext.Provider value={{ arrival: assetsRoute.arrival, suppressed: true }}>
              <AssetsGuestEmptyState />
            </V2RouteContext.Provider>
          </I18nProvider>,
        );
      });
      await flushTrackingV2();
      expect(sent.filter(e => e.event_name === 'element_viewed')).toHaveLength(0);

      act(() => { root!.unmount(); });
      root = createRoot(host);
      act(() => {
        root!.render(
          <I18nProvider initialLocale="en">
            <V2RouteContext.Provider value={assetsRoute}>
              <AssetsGuestEmptyState />
            </V2RouteContext.Provider>
          </I18nProvider>,
        );
      });
      const signInButton = host.querySelector<HTMLButtonElement>('button')!;
      act(() => { signInButton.click(); });
      await flushTrackingV2();

      const views = sent.filter(e => e.event_name === 'element_viewed');
      const clicks = sent.filter(e => e.event_name === 'element_clicked');
      expect(views).toHaveLength(1);
      expect(clicks).toHaveLength(1);
      expect(clicks[0]!.properties.entry_id).toBe(views[0]!.properties.entry_id);
      expect(modalRequests[0]).toMatchObject({ mode: 'guest', hookId: 'assets_empty', entryId: views[0]!.properties.entry_id });
    } finally {
      unsubscribe();
      resetTrackingV2ForTests();
      vi.unstubAllGlobals();
    }
  });
});
