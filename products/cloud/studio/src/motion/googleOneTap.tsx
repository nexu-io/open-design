import type { GoogleCredentialResponse, GooglePromptMomentNotification } from './googleIdentityTypes';
export type { GoogleAccountsIdApi, GoogleAccountsIdInitializeConfig, GoogleCredentialResponse, GooglePromptMomentNotification } from './googleIdentityTypes';
import { normalizeLoginErrorCode, sanitizeTelemetryCode, type RegisteredLoginErrorCode } from './oneTapErrors';
export type { RegisteredLoginErrorCode } from './oneTapErrors';
import { activeSignupGrant } from '../../../shared/signup-grant';
import { hostedPopupApi, hostedPopupPending, subscribeHostedPopup } from '../utils/hostedPopup';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { normalizeDesktopHandoffPlanTier } from '../../../shared/desktop-auth-handoff';
import { isCloudOneTapDisabled, isEmbeddedAuthEnabled, setCloudAuthHint } from '../utils/cloudRuntime';
import { isDesktopApp } from '../utils/platformHost';
import { hasOneTapGuestEvidence, probeBrowserSession, isOneTapAccountCheckPending, useOneTapAccountCheck } from './oneTapAccountCheck';
import { isOdSilentSignInPending, optOutOfOdSilentSignIn, isOdSilentSignInOptedOut, useOdSilentSignInPending } from './odSilentSignIn';
import type { CloudAccountSummary } from './AccountSettings';
import { campaignPricingHref, newCampaignEntryId, productCampaignSource } from './campaignAttribution';
import { ONETAP_ANCHOR_ID, ONETAP_DESKTOP_MIN_WIDTH, removeOneTapAnchor, syncOneTapAnchorPosition } from './oneTapAnchor';
export { ONETAP_ANCHOR_ID, ONETAP_DESKTOP_MIN_WIDTH, removeOneTapAnchor, syncOneTapAnchorPosition };
import { clearPrivateSwrCache } from './swrCache';
import { clearGuestStudioAutoSubmit } from './authRecoveryStore';
import { trackMotion } from './tracking';
import { syncMotionTrackingIdentity } from './trackingIdentity';
import { buildV2RequestHeaders, getOrCreateV2DeviceId, getV2ActivePageContext, isTrackingV2Active, readV2FirstTouch, readV2LastTouch, trackV2ElementClicked, trackV2ElementViewed } from './trackingV2';
import { readWorkspacePage } from './workspacePageRouting';
import { ENTITLEMENT_MODAL_OPEN_EVENT, isEntitlementModalOpen } from './entitlementModalBus';
import { resolveV2PageArrival } from '../router/routeRegistry';
import { startAmrSessionSync } from './amrSessionSync';
import { runWithRequestTimeout } from './requestTimeout';
import { publicUrl } from '../utils/publicBase';

import { GOOGLE_GIS_LOAD_TIMEOUT_MS, loadGoogleGisScript } from './googleIdentityScript';
export { GOOGLE_GIS_LOAD_TIMEOUT_MS, GOOGLE_GIS_SCRIPT_URL, loadGoogleGisScript } from './googleIdentityScript';
export const MOTION_ONETAP_DELAY_MS = 2000;
export const ONETAP_EXCHANGE_TIMEOUT_MS = 15_000;
export const ONETAP_SUPPRESSED_ONCE_KEY = 'od_onetap_suppressed_once' as const;
export const ONETAP_SUPPRESS_QUERY_PARAM = 'od_onetap_suppress' as const;
export const ONETAP_SYNC_STORAGE_KEY = 'om_onetap_logout_sync' as const;
export const ONETAP_SYNC_CHANNEL_NAME = 'om_onetap_sync' as const;
export const ONETAP_ATTRIBUTION_STORAGE_ENTRY = 'om_onetap_attribution_v1' as const;
export const ONETAP_RETRY_EVENT = 'motion:onetap-retry' as const;
const CRAWLER_UA_RE = /bot\b|crawler|spider|slurp|yandex|bingpreview|facebookexternalhit|twitterbot|linkedinbot|telegrambot|slackbot|discordbot|applebot|semrush|ahrefs|mj12bot|dotbot|lighthouse|pagespeed|gtmetrix|pingdom|uptimerobot/i;

function isTimeoutLikeError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'TimeoutError' || name === 'AbortError';
}

function isKnownCrawler(): boolean {
  try {
    return typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string' && CRAWLER_UA_RE.test(navigator.userAgent);
  } catch {
    return false;
  }
}

function isDocumentHidden(): boolean {
  try {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  } catch {
    return false;
  }
}

type StoredAttribution = {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  referralCode?: string;
  landingPath?: string;
  odOrigin?: string;
  odEntryId?: string;
  odEntrySource?: string;
  odEntryAt?: string;
  odCampaignId?: string;
  odPlacementId?: string;
  odConversionSource?: string;
};

// GIS is a page singleton. A retired run must never cancel a newer button or prompt.
let promptOwner: (() => void) | null = null;
let oneTapGeneration = 0;
let suppressedAfterLogoutInPage = false;
const activeCancelHooks = new Set<() => void>();
subscribeHostedPopup(() => { if (hostedPopupPending()) cancelLocalOneTapRuntime(); });

export function getOneTapGeneration(): number {
  return oneTapGeneration;
}

function cancelLocalOneTapRuntime(): void {
  oneTapGeneration += 1;
  for (const cancel of [...activeCancelHooks]) {
    try {
      cancel();
    } catch {
      // Ignore cancel cleanup errors.
    }
  }
  activeCancelHooks.clear();

  try {
    window.google?.accounts?.id?.disableAutoSelect?.();
  } catch {
    // Ignore GIS unavailable errors.
  }

  try {
    window.google?.accounts?.id?.cancel?.();
  } catch {
    // Ignore GIS cancel errors.
  }

  removeOneTapAnchor();
}

/**
 * Called ONLY after `/auth/logout` returns `response.ok`.
 * Suppresses One Tap on the next render, disables GIS auto-select, cancels any
 * queued prompt timer, invalidates any late GIS credential callback, and syncs
 * cancellation across sibling browser tabs.
 */
export function suppressOneTapAfterConfirmedLogout(): void {
  optOutOfOdSilentSignIn();
  suppressedAfterLogoutInPage = true;
  cancelLocalOneTapRuntime();

  try {
    window.sessionStorage.setItem(ONETAP_SUPPRESSED_ONCE_KEY, '1');
  } catch {
    // Ignore storage unavailability (private browsing, etc.).
  }

  // Notify sibling tabs on the same origin so queued prompts and late callbacks are discarded there too.
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(ONETAP_SYNC_CHANNEL_NAME);
      channel.postMessage({ type: 'logout', at: Date.now() });
      channel.close();
    }
  } catch {
    // Ignore BroadcastChannel errors.
  }

  try {
    window.localStorage.setItem(ONETAP_SYNC_STORAGE_KEY, String(Date.now()));
  } catch {
    // Ignore localStorage unavailability.
  }
}

/**
 * Triggers a fresh in-place One Tap attempt (acquiring a new anti-replay challenge)
 * without reloading the page or losing local drafts/filters.
 */
export function retryMotionOneTap(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(ONETAP_RETRY_EVENT));
}

/**
 * Checks and consumes the one-shot post-logout suppression flag from sessionStorage
 * or the optional `od_onetap_suppress=1` cross-origin query hint.
 */
export function consumeOneTapLogoutSuppression(): boolean {
  let suppressed = false;
  if (suppressedAfterLogoutInPage) {
    suppressedAfterLogoutInPage = false;
    suppressed = true;
  }

  try {
    if (window.sessionStorage.getItem(ONETAP_SUPPRESSED_ONCE_KEY) === '1') {
      let isManualReload = false;
      try {
        const navEntries =
          typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function'
            ? (performance.getEntriesByType('navigation') as Array<{ type?: string }>)
            : [];
        isManualReload = Boolean(navEntries[0] && navEntries[0].type === 'reload');
      } catch {
        isManualReload = false;
      }
      window.sessionStorage.removeItem(ONETAP_SUPPRESSED_ONCE_KEY);
      // On manual page reload after in-place logout, restore One Tap eligibility immediately (SHOW-04).
      if (!isManualReload) {
        suppressed = true;
      }
    }
  } catch {
    // Ignore storage read errors.
  }

  try {
    const currentUrl = new URL(window.location.href);
    if (currentUrl.searchParams.get(ONETAP_SUPPRESS_QUERY_PARAM) === '1') {
      currentUrl.searchParams.delete(ONETAP_SUPPRESS_QUERY_PARAM);
      const nextRelative = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`;
      window.history.replaceState(window.history.state, '', nextRelative || '/');
      suppressed = true;
    }
  } catch {
    // Ignore history/URL manipulation errors.
  }

  return suppressed;
}

function readCleanString(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 && trimmed.length <= 256 ? trimmed : undefined;
}

function parseStoredAttribution(raw: string | null): StoredAttribution {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return {
      utmSource: readCleanString(parsed.utmSource ?? parsed.utm_source),
      utmMedium: readCleanString(parsed.utmMedium ?? parsed.utm_medium),
      utmCampaign: readCleanString(parsed.utmCampaign ?? parsed.utm_campaign),
      utmContent: readCleanString(parsed.utmContent ?? parsed.utm_content),
      utmTerm: readCleanString(parsed.utmTerm ?? parsed.utm_term),
      referralCode: readCleanString(parsed.referralCode ?? parsed.ref),
      landingPath: readCleanString(parsed.landingPath ?? parsed.landing_path),
      odOrigin: readCleanString(parsed.odOrigin ?? parsed.od_origin ?? parsed.sourceProduct),
      odEntryId: readCleanString(parsed.odEntryId ?? parsed.od_entry_id ?? parsed.entryId),
      odEntrySource: readCleanString(parsed.odEntrySource ?? parsed.od_entry_source ?? parsed.sourceDetail),
      odEntryAt: readCleanString(parsed.odEntryAt ?? parsed.od_entry_at ?? parsed.entryOccurredAt),
      odCampaignId: readCleanString(parsed.odCampaignId ?? parsed.od_campaign_id ?? parsed.campaignId),
      odPlacementId: readCleanString(parsed.odPlacementId ?? parsed.od_placement_id ?? parsed.placementId),
      odConversionSource: readCleanString(
        parsed.odConversionSource ?? parsed.od_conversion_source ?? parsed.conversionSource,
      ),
    };
  } catch {
    return {};
  }
}

function parseOdAttrCookie(raw: string | null): StoredAttribution {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    // od-landing writes compact keys { s, m, c, ct, tm, lp, ref } where `ref` is the
    // organic referrer hostname (NOT an invite referralCode).
    let utmSource = readCleanString(parsed.utmSource ?? parsed.utm_source ?? parsed.s);
    let utmMedium = readCleanString(parsed.utmMedium ?? parsed.utm_medium ?? parsed.m);
    const utmCampaign = readCleanString(parsed.utmCampaign ?? parsed.utm_campaign ?? parsed.c);
    const utmContent = readCleanString(parsed.utmContent ?? parsed.utm_content ?? parsed.ct);
    const utmTerm = readCleanString(parsed.utmTerm ?? parsed.utm_term ?? parsed.tm);
    const landingPath = readCleanString(parsed.landingPath ?? parsed.landing_path ?? parsed.lp);
    if (!utmSource) {
      const refHost = readCleanString(parsed.ref);
      if (refHost) {
        utmSource = refHost;
        utmMedium = 'referrer';
      }
    }
    return {
      ...(utmSource ? { utmSource } : {}),
      ...(utmMedium ? { utmMedium } : {}),
      ...(utmCampaign ? { utmCampaign } : {}),
      ...(utmContent ? { utmContent } : {}),
      ...(utmTerm ? { utmTerm } : {}),
      ...(landingPath ? { landingPath } : {}),
      // Only honor explicit referralCode in cookie (never `ref`, which is organic referrer host).
      ...(readCleanString(parsed.referralCode) ? { referralCode: readCleanString(parsed.referralCode) } : {}),
      ...(readCleanString(parsed.odOrigin ?? parsed.od_origin ?? parsed.sourceProduct)
        ? { odOrigin: readCleanString(parsed.odOrigin ?? parsed.od_origin ?? parsed.sourceProduct) }
        : {}),
      ...(readCleanString(parsed.odEntryId ?? parsed.od_entry_id ?? parsed.entryId)
        ? { odEntryId: readCleanString(parsed.odEntryId ?? parsed.od_entry_id ?? parsed.entryId) }
        : {}),
      ...(readCleanString(parsed.odEntrySource ?? parsed.od_entry_source ?? parsed.sourceDetail)
        ? { odEntrySource: readCleanString(parsed.odEntrySource ?? parsed.od_entry_source ?? parsed.sourceDetail) }
        : {}),
      ...(readCleanString(parsed.odEntryAt ?? parsed.od_entry_at ?? parsed.entryOccurredAt)
        ? { odEntryAt: readCleanString(parsed.odEntryAt ?? parsed.od_entry_at ?? parsed.entryOccurredAt) }
        : {}),
      ...(readCleanString(parsed.odCampaignId ?? parsed.od_campaign_id ?? parsed.campaignId)
        ? { odCampaignId: readCleanString(parsed.odCampaignId ?? parsed.od_campaign_id ?? parsed.campaignId) }
        : {}),
      ...(readCleanString(parsed.odPlacementId ?? parsed.od_placement_id ?? parsed.placementId)
        ? { odPlacementId: readCleanString(parsed.odPlacementId ?? parsed.od_placement_id ?? parsed.placementId) }
        : {}),
      ...(readCleanString(parsed.odConversionSource ?? parsed.od_conversion_source ?? parsed.conversionSource)
        ? {
            odConversionSource: readCleanString(
              parsed.odConversionSource ?? parsed.od_conversion_source ?? parsed.conversionSource,
            ),
          }
        : {}),
    };
  } catch {
    return {};
  }
}

function readOdAttrCookie(): StoredAttribution {
  if (typeof document === 'undefined' || !document.cookie) return {};
  for (const part of document.cookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    if (name !== 'od_attr') continue;
    const value = part.slice(idx + 1).trim();
    try {
      return parseOdAttrCookie(decodeURIComponent(value));
    } catch {
      return parseOdAttrCookie(value);
    }
  }
  return {};
}

function readUrlAttribution(): StoredAttribution {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(window.location.search);
  const utmSource = readCleanString(params.get('utm_source'));
  const utmMedium = readCleanString(params.get('utm_medium'));
  const utmCampaign = readCleanString(params.get('utm_campaign'));
  const utmContent = readCleanString(params.get('utm_content'));
  const utmTerm = readCleanString(params.get('utm_term'));
  const referralCode = readCleanString(params.get('ref'));
  const odOrigin = readCleanString(params.get('od_origin'));
  const odEntryId = readCleanString(params.get('od_entry_id'));
  const odEntrySource = readCleanString(params.get('od_entry_source'));
  const odEntryAt = readCleanString(params.get('od_entry_at'));
  const odCampaignId = readCleanString(params.get('od_campaign_id'));
  const odPlacementId = readCleanString(params.get('od_placement_id'));
  const odConversionSource = readCleanString(params.get('od_conversion_source'));
  const hasAny = Boolean(
    utmSource ||
      utmMedium ||
      utmCampaign ||
      utmContent ||
      utmTerm ||
      referralCode ||
      odOrigin ||
      odEntryId ||
      odEntrySource ||
      odEntryAt ||
      odCampaignId ||
      odPlacementId ||
      odConversionSource,
  );
  return {
    ...(utmSource ? { utmSource } : {}),
    ...(utmMedium ? { utmMedium } : {}),
    ...(utmCampaign ? { utmCampaign } : {}),
    ...(utmContent ? { utmContent } : {}),
    ...(utmTerm ? { utmTerm } : {}),
    ...(referralCode ? { referralCode } : {}),
    ...(odOrigin ? { odOrigin } : {}),
    ...(odEntryId ? { odEntryId } : {}),
    ...(odEntrySource ? { odEntrySource } : {}),
    ...(odEntryAt ? { odEntryAt } : {}),
    ...(odCampaignId ? { odCampaignId } : {}),
    ...(odPlacementId ? { odPlacementId } : {}),
    ...(odConversionSource ? { odConversionSource } : {}),
    ...(hasAny ? { landingPath: window.location.pathname || '/' } : {}),
  };
}

/**
 * Captures UTM / `ref` / `od_*` params from the current URL into localStorage so
 * subsequent in-app navigation before One Tap fires does not lose landing attribution.
 * The OpenDesign device ID (`od_device_id`) is never read or stored.
 */
export function persistOneTapLandingAttribution(): void {
  if (typeof window === 'undefined') return;
  const fromUrl = readUrlAttribution();
  if (Object.values(fromUrl).every(v => v === undefined)) return;
  try {
    const existing = parseStoredAttribution(window.localStorage.getItem(ONETAP_ATTRIBUTION_STORAGE_ENTRY));
    const merged: StoredAttribution = { ...existing, ...fromUrl };
    window.localStorage.setItem(ONETAP_ATTRIBUTION_STORAGE_ENTRY, JSON.stringify(merged));
  } catch {
    // Ignore storage unavailability.
  }
}

/**
 * Resolves attribution using strict priority:
 * 1. Current URL query parameters
 * 2. Persisted localStorage (`om_onetap_attribution_v1` / `od_attr`)
 * 3. `od_attr` cookie
 * No device ID is ever included.
 */
export function collectOneTapAttribution() {
  const fromUrl = readUrlAttribution();
  let fromStorage: StoredAttribution = {};
  let fromOdAttrStorage: StoredAttribution = {};
  try {
    fromStorage = parseStoredAttribution(window.localStorage.getItem(ONETAP_ATTRIBUTION_STORAGE_ENTRY));
    fromOdAttrStorage = parseStoredAttribution(window.localStorage.getItem('od_attr'));
  } catch {
    // Ignore storage unavailability.
  }
  const fromOdAttrCookie = readOdAttrCookie();

  const pick = <K extends keyof StoredAttribution>(key: K): string | undefined =>
    fromUrl[key] ?? fromStorage[key] ?? fromOdAttrStorage[key] ?? fromOdAttrCookie[key];

  const utmSource = pick('utmSource');
  const utmMedium = pick('utmMedium');
  const utmCampaign = pick('utmCampaign');
  const utmContent = pick('utmContent');
  const utmTerm = pick('utmTerm');
  const referralCode = pick('referralCode');
  const landingPath =
    fromUrl.landingPath ??
    fromStorage.landingPath ??
    fromOdAttrStorage.landingPath ??
    fromOdAttrCookie.landingPath ??
    (typeof window !== 'undefined' ? window.location.pathname || '/' : '/');

  const sourceProduct = pick('odOrigin');
  const entryId = pick('odEntryId');
  const sourceDetail = pick('odEntrySource');
  const entryOccurredAt = pick('odEntryAt');
  const campaignId = pick('odCampaignId');
  const placementId = pick('odPlacementId');
  const conversionSource = pick('odConversionSource');

  const odEntry =
    sourceProduct ||
    entryId ||
    sourceDetail ||
    entryOccurredAt ||
    campaignId ||
    placementId ||
    conversionSource
      ? {
          ...(sourceProduct ? { sourceProduct } : {}),
          ...(entryId ? { entryId } : {}),
          ...(sourceDetail ? { sourceDetail } : {}),
          ...(entryOccurredAt ? { entryOccurredAt } : {}),
          ...(campaignId ? { campaignId } : {}),
          ...(placementId ? { placementId } : {}),
          ...(conversionSource ? { conversionSource } : {}),
        }
      : undefined;

  const attribution = {
    ...(utmSource ? { utmSource } : {}),
    ...(utmMedium ? { utmMedium } : {}),
    ...(utmCampaign ? { utmCampaign } : {}),
    ...(utmContent ? { utmContent } : {}),
    ...(utmTerm ? { utmTerm } : {}),
    landingPath,
    ...(odEntry ? { odEntry } : {}),
  };

  return { attribution, referralCode, utmSource, utmMedium, utmCampaign, utmContent, utmTerm };
}

export interface UseMotionGoogleOneTapOptions {
  account: CloudAccountSummary | null;
  readAccountState?: () => CloudAccountSummary['state'] | null;
  accountError: boolean;
  bfBannerVisible: boolean;
  refreshAccount: () => Promise<CloudAccountSummary | void>;
  onPromptSettled?: (settled: boolean) => void;
  hostChrome?: boolean;
  onError?: (message: string, errorCode?: RegisteredLoginErrorCode) => void;
  onSuccess?: () => void | Promise<void>;
  /** Studio locale; selects the localized Pricing page for Free/Go accounts after sign-in. */
  locale?: string;
  /** Opens Pricing after a Free/Go sign-in. Defaults to a same-tab navigation. */
  navigateToPricing?: (url: string) => void;
  stayOnPage?: boolean | (() => boolean);
  onChallengeReady?: (challengeId: string) => void;
  onButtonReady?: () => void;
  explicitButton?: HTMLElement | null;
  /** Milliseconds since the page was entered; the prompt waits until the page is `delayMs` old. */
  pageAgeMs?: () => number;
  delayMs?: number;
  loadTimeoutMs?: number;
  exchangeTimeoutMs?: number;
}

function navigateCurrentTab(url: string): void {
  window.location.assign(publicUrl(url));
}

function currentPageAgeMs(): number {
  return typeof performance === 'undefined' ? Number.POSITIVE_INFINITY : performance.now();
}

export function useMotionGoogleOneTap({
  account,
  accountError,
  readAccountState,
  bfBannerVisible,
  refreshAccount,
  hostChrome = false,
  onError,
  onSuccess,
  onPromptSettled,
  locale = 'en',
  navigateToPricing = navigateCurrentTab,
  stayOnPage = false,
  onChallengeReady,
  onButtonReady,
  explicitButton = null,
  pageAgeMs = currentPageAgeMs,
  delayMs = MOTION_ONETAP_DELAY_MS,
  loadTimeoutMs = GOOGLE_GIS_LOAD_TIMEOUT_MS,
  exchangeTimeoutMs = ONETAP_EXCHANGE_TIMEOUT_MS,
}: UseMotionGoogleOneTapOptions): void {
  const bfBannerRef = useRef(bfBannerVisible);
  bfBannerRef.current = bfBannerVisible;
  const refreshRef = useRef(refreshAccount);
  refreshRef.current = refreshAccount;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const onPromptSettledRef = useRef(onPromptSettled);
  onPromptSettledRef.current = onPromptSettled;
  const accountRef = useRef(account);
  accountRef.current = account;
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const navigateToPricingRef = useRef(navigateToPricing);
  navigateToPricingRef.current = navigateToPricing;
  const pageAgeRef = useRef(pageAgeMs);
  pageAgeRef.current = pageAgeMs;
  const [retrySeq, setRetrySeq] = useState(0);
  const [documentVisible, setDocumentVisible] = useState(() => !isDocumentHidden());
  const sessionConflict = useRef(false);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibilityChange = () => {
      if (isDocumentHidden()) sessionConflict.current = false;
      setDocumentVisible(!isDocumentHidden());
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  // Capture landing attribution on initial mount before user navigates within Studio.
  useEffect(() => {
    persistOneTapLandingAttribution();
  }, []);

  // Listen for cross-tab logout broadcasts and in-place retry requests.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(ONETAP_SYNC_CHANNEL_NAME);
        channel.addEventListener('message', event => {
          if (event.data && typeof event.data === 'object' && (event.data as { type?: string }).type === 'logout') {
            cancelLocalOneTapRuntime();
          }
        });
      }
    } catch {
      channel = null;
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key === ONETAP_SYNC_STORAGE_KEY && event.newValue) {
        cancelLocalOneTapRuntime();
      }
    };
    const onRetry = () => {
      sessionConflict.current = false;
      setRetrySeq(prev => prev + 1);
    };

    window.addEventListener('storage', onStorage);
    window.addEventListener(ONETAP_RETRY_EVENT, onRetry);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(ONETAP_RETRY_EVENT, onRetry);
      channel?.close();
    };
  }, []);

  const popupPending = useSyncExternalStore(subscribeHostedPopup, hostedPopupPending, () => false);
  const silentSyncPending = useOdSilentSignInPending();
  const accountCheck = useOneTapAccountCheck();
  const retryAccount = accountError || (Boolean(readAccountState) && accountCheck === 'invalid');
  const [modalOpen, setModalOpen] = useState(isEntitlementModalOpen);
  useEffect(() => {
    const update = () => setModalOpen(isEntitlementModalOpen());
    window.addEventListener(ENTITLEMENT_MODAL_OPEN_EVENT, update);
    return () => window.removeEventListener(ENTITLEMENT_MODAL_OPEN_EVENT, update);
  }, []);
  const challengeReadyRef = useRef(onChallengeReady), buttonReadyRef = useRef(onButtonReady), stayOnPageRef = useRef(stayOnPage);
  challengeReadyRef.current = onChallengeReady;
  buttonReadyRef.current = onButtonReady;
  stayOnPageRef.current = stayOnPage;
  const oneTapSupported =
    ((!silentSyncPending && accountCheck !== 'pending') || Boolean(explicitButton)) &&
    (!isEmbeddedAuthEnabled() || !modalOpen || Boolean(explicitButton)) &&
    !hostChrome &&
    !isDesktopApp() &&
    !isCloudOneTapDisabled() &&
    typeof window !== 'undefined' &&
    window.parent === window &&
    !isKnownCrawler() && !popupPending && !(hostedPopupApi && modalOpen);
  const eligible = oneTapSupported && documentVisible && !accountError &&
    (!readAccountState || Boolean(explicitButton) || hasOneTapGuestEvidence()) &&
    account?.state === 'signed-out' &&
    account.authMode !== 'dev';

  useEffect(() => {
    if (oneTapSupported && documentVisible && !explicitButton && retryAccount &&
        accountRef.current?.state === 'signed-out' && !isOdSilentSignInOptedOut()) {
      void refreshRef.current();
    }
  }, [retryAccount, documentVisible, oneTapSupported, explicitButton]);

  // Keep desktop anchor top offset synced with Black Friday banner state and viewport resizes.
  useEffect(() => {
    if (!eligible) {
      removeOneTapAnchor();
      return;
    }
    const existingAnchor = document.getElementById(ONETAP_ANCHOR_ID);
    if (existingAnchor) {
      syncOneTapAnchorPosition(bfBannerVisible);
    }
    const onResize = () => {
      if (document.getElementById(ONETAP_ANCHOR_ID) || window.innerWidth >= ONETAP_DESKTOP_MIN_WIDTH) {
        syncOneTapAnchorPosition(bfBannerRef.current);
      }
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, [eligible, bfBannerVisible]);

  useEffect(() => {
    if (!eligible || (sessionConflict.current && !explicitButton)) {
      if (accountRef.current?.state === 'signed-out' && (!oneTapSupported || accountRef.current.authMode === 'dev')) {
        onPromptSettledRef.current?.(true);
      }
      return;
    }
    onPromptSettledRef.current?.(false);

    const isExplicitRetry = retrySeq > 0 || Boolean(explicitButton);
    const attemptId = crypto.randomUUID();
    const oneTapEntryId = crypto.randomUUID();
    const resolveCurrentV2Context = () => {
      const active = getV2ActivePageContext();
      if (active) return active;
      try {
        const route = readWorkspacePage(window.location.search, window.location.hash, window.location.pathname);
        const arrival = resolveV2PageArrival(route, {
          templatesPage: route.templates,
          standaloneMcp: route.settings === 'mcp' && !route.mcpInSettings,
          pathname: window.location.pathname,
        });
        if (arrival) {
          return {
            page: arrival.page,
            ...(arrival.scene ? { scene: arrival.scene } : {}),
            studio: arrival.studio,
            workType: arrival.workType,
          };
        }
      } catch {
        // Fall back to explore when URL parsing fails.
      }
      return { page: 'explore' as const, studio: 'none' as const, workType: 'none' as const };
    };
    const deviceType: 'desktop' | 'mobile' =
      window.innerWidth >= ONETAP_DESKTOP_MIN_WIDTH ? 'desktop' : 'mobile';

    // After a manual Studio sign-out One Tap stays hidden until the user signs in again (product requirement:
    // signing out must not invite an immediate re-login); the one-shot flag still covers in-place logout.
    if (!isExplicitRetry && (consumeOneTapLogoutSuppression() || isOdSilentSignInOptedOut())) {
      void trackMotion('onetap_prompt_attempt', {
        surface: 'motion_web',
        attempt_id: attemptId,
        device_type: deviceType,
        suppressed: true,
      });
      void trackMotion('onetap_prompt_observed', {
        surface: 'motion_web',
        attempt_id: attemptId,
        outcome: 'suppressed_after_logout',
        reason: 'suppressed_after_logout',
      });
      onPromptSettledRef.current?.(true);
      return;
    }

    const generationAtStart = oneTapGeneration;
    let disposed = false;
    let timerId: number | null = null;
    let expiryTimer: number | undefined;
    const abortController = new AbortController();

    const cancelRun = () => {
      if (disposed) return;
      disposed = true;
      window.clearTimeout(expiryTimer);
      if (timerId !== null) {
        window.clearTimeout(timerId);
        timerId = null;
      }
      abortController.abort();
      if (promptOwner === cancelRun) {
        promptOwner = null;
        // Logout already cancels the entire GIS runtime.
        if (generationAtStart === oneTapGeneration) {
          try { window.google?.accounts?.id?.cancel?.(); } catch { /* GIS may be unavailable. */ }
        }
      }
    };
    activeCancelHooks.add(cancelRun);
    window.addEventListener('pagehide', cancelRun);

    const isStale = () => disposed || generationAtStart !== oneTapGeneration;
    const stillGuest = () => !isStale() && (Boolean(explicitButton) || (
      !isDocumentHidden() && !isOdSilentSignInPending() && !isOneTapAccountCheckPending() &&
      (isExplicitRetry || !isOdSilentSignInOptedOut()) &&
      (!isEmbeddedAuthEnabled() || !isEntitlementModalOpen()) &&
      accountRef.current?.state === 'signed-out' && accountRef.current.authMode !== 'dev' &&
      (!readAccountState || (hasOneTapGuestEvidence() && readAccountState() === 'signed-out'))
    ));
    let credentialReceived = false, settled = false;
    const settleWithoutSignIn = () => { if (!settled && !isStale()) { settled = true; onPromptSettledRef.current?.(true); } };
    const syncExistingSession = () => {
      sessionConflict.current = true; // A recovered summary must not restart the challenge in this visit.
      settleWithoutSignIn();
      cancelRun();
      void refreshRef.current();
    };
    const postOneTap = (path: string, init: RequestInit, onHeaders?: (ok: boolean) => void) => runWithRequestTimeout(async signal => {
      const response = await fetch(path, { ...init, signal });
      if (!signal.aborted) onHeaders?.(response.ok);
      const body: unknown = await response.json().catch(() => null);
      return { response, body };
    }, exchangeTimeoutMs, abortController.signal);
    // Business pages prompt no earlier than `delayMs` after the page was entered (an explicit retry prompts at
    // once). The challenge and then the GIS script are fetched right away, so their round trips overlap that wait
    // instead of following it.
    const promptNotBefore = Date.now() + (isExplicitRetry ? 0 : Math.max(0, delayMs - pageAgeRef.current()));

    void (async () => {
      // Let the account effect start its silent check before requesting a binding.
      await Promise.resolve();
      if (!stillGuest()) return;
      const startedAt = Date.now();
      const startedMono = performance.now();
      let lifetimeMs: number;
      // Acquire a one-time anti-replay challenge bound to a same-origin HttpOnly cookie.
      let challenge: { challengeId: string; nonce: string; clientId: string };
      try {
        const { response: challengeRes, body } = await postOneTap('/auth/one-tap/challenge', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ attemptId, ...(explicitButton ? { explicit: true } : {}) }),
        });
        if (!challengeRes.ok) {
          if (!isStale()) {
            const errData = body as {
              code?: string;
              message?: string;
              error?: string;
            } | null;
            if (!isStale() && !explicitButton && errData?.code === 'SESSION_ACTIVE') return syncExistingSession();
            if (!isStale()) {
              void trackMotion('onetap_prompt_observed', {
                surface: 'motion_web',
                attempt_id: attemptId,
                outcome: 'challenge_failed',
                reason: normalizeLoginErrorCode(errData?.code ?? 'AUTH_UNAVAILABLE'),
              });
            }
            // Prompt was never shown and the user never clicked One Tap; degrade
            // silently without showing a failure alert (ERR-01/06).
          }
          settleWithoutSignIn();
          return;
        }
        const payload = body as (Partial<typeof challenge> & { expiresAt?: string }) | null;
        // HTTP Date has second precision. Count network time against the lifetime
        // and use the earlier of wall and monotonic deadlines after a clock change.
        const serverDate = Date.parse(challengeRes.headers.get('date') ?? '');
        const issuedAt = Number.isFinite(serverDate) ? serverDate + 1000 : startedAt;
        const expiry = typeof payload?.expiresAt === 'string' ? Date.parse(payload.expiresAt) : NaN;
        lifetimeMs = Math.min(900_000, expiry - issuedAt);
        if (!payload?.challengeId || !payload.nonce || !payload.clientId || !Number.isFinite(lifetimeMs) || lifetimeMs <= 0) {
          if (!isStale()) {
            void trackMotion('onetap_prompt_observed', {
              surface: 'motion_web',
              attempt_id: attemptId,
              outcome: 'challenge_failed',
              reason: 'CHALLENGE_INVALID',
            });
          }
          settleWithoutSignIn();
          return;
        }
        challenge = {
          challengeId: payload.challengeId,
          nonce: payload.nonce,
          clientId: payload.clientId,
        };
      } catch (err) {
        if (!isStale()) {
          const isTimeout = isTimeoutLikeError(err);
          void trackMotion('onetap_prompt_observed', {
            surface: 'motion_web',
            attempt_id: attemptId,
            outcome: 'challenge_failed',
            reason: isTimeout ? 'NETWORK_TIMEOUT' : 'AUTH_UNAVAILABLE',
          });
        }
        settleWithoutSignIn();
        return;
      }

      if (isStale()) return;
      const remainingMs = () => lifetimeMs - Math.max(Date.now() - startedAt, performance.now() - startedMono);
      const expired = () => {
        if (remainingMs() > 0) return false;
        if (!isStale()) {
          settleWithoutSignIn();
          cancelRun();
          if (explicitButton) onErrorRef.current?.('Sign-in expired. Please try again.', 'CHALLENGE_INVALID');
        }
        return true;
      };
      if (expired()) return;
      if (explicitButton) challengeReadyRef.current?.(challenge.challengeId);

      // Contact Google only once a valid challenge shows One Tap is available here (5000ms load timeout).
      const gis = await loadGoogleGisScript(loadTimeoutMs, abortController.signal).then(
        api => api,
        () => null,
      );
      if (!gis) {
        if (!isStale()) {
          void trackMotion('onetap_prompt_observed', {
            surface: 'motion_web',
            attempt_id: attemptId,
            outcome: 'script_load_failed',
            reason: 'script_load_failed',
          });
        }
        settleWithoutSignIn();
        return;
      }

      if (isStale()) return;

      // Wait out the rest of the page-entry delay before showing the prompt.
      const remainingDelayMs = promptNotBefore - Date.now();
      if (remainingDelayMs > 0) {
        await new Promise<void>(resolve => {
          timerId = window.setTimeout(() => {
            timerId = null;
            resolve();
          }, remainingDelayMs);
          abortController.signal.addEventListener('abort', () => resolve(), { once: true });
        });
      }

      if (!stillGuest()) return settleWithoutSignIn();
      const isDesktopViewport = window.innerWidth >= ONETAP_DESKTOP_MIN_WIDTH;
      const currentDeviceType: 'desktop' | 'mobile' = isDesktopViewport ? 'desktop' : 'mobile';
      if (isDesktopViewport) {
        syncOneTapAnchorPosition(bfBannerRef.current);
      } else {
        removeOneTapAnchor();
      }

      const observedOutcomes = new Set<string>();
      const reportObserved = (
        outcome: 'displayed' | 'dismissed' | 'skipped',
        rawReason?: string,
      ) => {
        if (observedOutcomes.has(outcome)) return;
        observedOutcomes.add(outcome);
        void trackMotion('onetap_prompt_observed', {
          surface: 'motion_web',
          attempt_id: attemptId,
          outcome,
          reason: sanitizeTelemetryCode(rawReason) ?? 'unknown',
        });
        if (outcome === 'displayed') {
          const v2Ctx = resolveCurrentV2Context();
          trackV2ElementViewed({
            page: v2Ctx.page,
            ...(v2Ctx.scene ? { scene: v2Ctx.scene } : {}),
            area: 'onetap_prompt',
            element: 'prompt',
            hook_id: 'onetap_prompt',
            entry_id: oneTapEntryId,
          });
        } else if (outcome === 'dismissed') {
          const v2Ctx = resolveCurrentV2Context();
          trackV2ElementClicked({
            page: v2Ctx.page,
            ...(v2Ctx.scene ? { scene: v2Ctx.scene } : {}),
            area: 'onetap_prompt',
            element: 'dismiss',
            option_value: 'close_button',
            hook_id: 'onetap_prompt',
            entry_id: oneTapEntryId,
          });
        }
      };

      const scheduleExpiry = () => {
        if (isStale() || expired()) return;
        expiryTimer = window.setTimeout(scheduleExpiry, Math.max(1, Math.ceil(remainingMs())));
      };
      scheduleExpiry();
      if (isStale()) return;

      // Initialize GIS (no deprecated use_fedcm_for_prompt; auto_select=false; cancel_on_tap_outside=false).
      promptOwner?.();
      gis.initialize({
        ...(explicitButton ? { use_fedcm_for_button: true } : {}),
        client_id: challenge.clientId,
        nonce: challenge.nonce,
        auto_select: false,
        cancel_on_tap_outside: false,
        ...(isDesktopViewport ? { prompt_parent_id: ONETAP_ANCHOR_ID } : {}),
        callback: (credentialResponse: GoogleCredentialResponse) => {
          if (credentialReceived || !stillGuest() || expired()) return;
          const idToken = credentialResponse?.credential?.trim();
          if (!idToken) { settleWithoutSignIn(); return; }
          credentialReceived = true;
          onPromptSettledRef.current?.(false);

          void trackMotion('onetap_credential_received', {
            surface: 'motion_web',
            attempt_id: attemptId,
            select_by: sanitizeTelemetryCode(credentialResponse.select_by) ?? 'unknown',
          });

          void (async () => {
            const { attribution, referralCode, utmSource, utmMedium, utmCampaign, utmContent, utmTerm } =
              collectOneTapAttribution();

            let exchangeOk: boolean;
            let exchangeBody: unknown;
            try {
              const v2Active = isTrackingV2Active();
              const v2DeviceId = v2Active ? getOrCreateV2DeviceId() : undefined;
              const v2FirstTouch = v2Active ? readV2FirstTouch() : undefined;
              const v2LastTouch = v2Active ? readV2LastTouch() : undefined;
              const v2Headers = v2Active
                ? buildV2RequestHeaders({
                    deviceId: v2DeviceId,
                    hookId: 'onetap_prompt',
                    entryId: oneTapEntryId,
                    attemptId,
                  })
                : {};
              if (!explicitButton) {
                const state = await runWithRequestTimeout(probeBrowserSession, exchangeTimeoutMs, abortController.signal);
                if (!stillGuest()) return;
                if (state === 'authenticated') return syncExistingSession();
                if (state !== 'guest') return settleWithoutSignIn();
              }
              if (expired()) return;
              // The server owns an exchange once submitted. Do not abort a valid
              // sign-in or its account confirmation when the prompt deadline passes.
              window.clearTimeout(expiryTimer);
              let accepted: boolean | undefined;
              const exchange = await postOneTap('/auth/one-tap', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'content-type': 'application/json', ...v2Headers },
                body: JSON.stringify({
                  challengeId: challenge.challengeId,
                  idToken,
                  attribution,
                  ...(referralCode ? { referralCode } : {}),
                  ...(v2Active
                    ? {
                        ...(v2DeviceId ? { deviceId: v2DeviceId } : {}),
                        hookId: 'onetap_prompt',
                        entryId: oneTapEntryId,
                        attemptId,
                        ...(v2FirstTouch ? { firstTouch: v2FirstTouch } : {}),
                        ...(v2LastTouch ? { lastTouch: v2LastTouch } : {}),
                      }
                    : {}),
                }),
              }, ok => { accepted = ok; }).then(({ response, body }) => ({ ok: response.ok, body }), async error => {
                if (isStale() || accepted === false || !isTimeoutLikeError(error)) throw error;
                // The browser can commit the cookie before the body arrives. Never replay the credential.
                const state = await runWithRequestTimeout(probeBrowserSession, exchangeTimeoutMs, abortController.signal);
                if (state !== 'authenticated') throw error;
                // Without response headers a different tab may have established the session.
                return accepted ? { ok: true, body: { authenticated: true } } : null;
              });
              if (isStale()) return;
              if (!exchange) return syncExistingSession();
              ({ ok: exchangeOk, body: exchangeBody } = exchange);
            } catch (err) {
              if (isStale()) return;
              const isTimeout = isTimeoutLikeError(err);
              const errorCode: RegisteredLoginErrorCode = isTimeout ? 'NETWORK_TIMEOUT' : 'AUTH_UNAVAILABLE';
              void trackMotion('onetap_login_failed', {
                surface: 'motion_web',
                attempt_id: attemptId,
                error_code: errorCode,
              });
              settleWithoutSignIn();
              onErrorRef.current?.(
                'Sign-in failed. Please try again or choose another sign-in method.',
                errorCode,
              );
              return;
            }

            if (isStale()) return;

            const data = exchangeBody as {
              authenticated?: boolean;
              user?: { id?: string; appUserId?: string | null; email?: string | null; displayName?: string };
              activeWorkspaceId?: string;
              isNewUser?: boolean;
              planTier?: string;
              code?: string;
              message?: string;
              error?: string;
            } | null;

            if (!explicitButton && data?.code === 'SESSION_ACTIVE') return syncExistingSession();
            if (!exchangeOk || !data?.authenticated) {
              const errorCode = normalizeLoginErrorCode(data?.code);
              void trackMotion('onetap_login_failed', {
                surface: 'motion_web',
                attempt_id: attemptId,
                error_code: errorCode,
              });
              const fallbackMessage =
                errorCode === 'ACCOUNT_BANNED'
                  ? data?.message || 'Account temporarily suspended. We detected abnormal payment risk on this account and have temporarily suspended account access. If you believe this is a mistake, please contact support@open-design.ai and we will help investigate.'
                  : 'Sign-in failed. Please try again or choose another sign-in method.';
              settleWithoutSignIn();
              onErrorRef.current?.(fallbackMessage, errorCode);
              return;
            }

            if (isStale()) return;

            // The explicit modal owns server-backed session confirmation and draft restoration.
            // Avoid a competing global refresh or a growth navigation before that confirmation.
            if (explicitButton) {
              await onSuccessRef.current?.();
              return;
            }

            // Identify the new account before reporting the sign-in so Tracert attributes it; PostHog
            // attribution comes from the session cookie this exchange just set.
            const appUserId = data.user?.appUserId ?? null;
            if (appUserId) {
              syncMotionTrackingIdentity({
                signedIn: true,
                userId: appUserId,
                ...(data.activeWorkspaceId ? { workspaceId: data.activeWorkspaceId } : {}),
              });
            }

            const safeRef = sanitizeTelemetryCode(referralCode);
            const safeUtmSource = sanitizeTelemetryCode(utmSource);
            const safeUtmMedium = sanitizeTelemetryCode(utmMedium);
            const safeUtmCampaign = sanitizeTelemetryCode(utmCampaign);
            const safeUtmContent = sanitizeTelemetryCode(utmContent);
            const safeUtmTerm = sanitizeTelemetryCode(utmTerm);

            // OPEND-5751 post-login destination: Free and Go accounts continue to Pricing, while paid accounts and
            // unknown tiers stay signed in on the current page.
            const planTier = normalizeDesktopHandoffPlanTier(data.planTier);
            removeOneTapAnchor();
            onSuccessRef.current?.();
            clearPrivateSwrCache();
            setCloudAuthHint('authenticated');
            const refreshedAccount = await refreshRef.current();
            window.dispatchEvent(new Event('motion:account-changed'));
            const grant = activeSignupGrant(refreshedAccount?.signupGrantUsage);

            const stay = Boolean(grant) || (typeof stayOnPageRef.current === 'function' ? stayOnPageRef.current() : stayOnPageRef.current);
            const redirectToPricing = !stay && (planTier === 'free' || planTier === 'go');
            if (stay) clearGuestStudioAutoSubmit();

            const successTracked = trackMotion('onetap_login_success', {
              surface: 'motion_web',
              attempt_id: attemptId,
              is_new_user: Boolean(data.isNewUser),
              plan_tier: planTier,
              post_login_action: redirectToPricing ? 'redirect_pricing' : 'in_place',
              ...(safeRef ? { ref: safeRef } : {}),
              ...(safeUtmSource ? { utm_source: safeUtmSource } : {}),
              ...(safeUtmMedium ? { utm_medium: safeUtmMedium } : {}),
              ...(safeUtmCampaign ? { utm_campaign: safeUtmCampaign } : {}),
              ...(safeUtmContent ? { utm_content: safeUtmContent } : {}),
              ...(safeUtmTerm ? { utm_term: safeUtmTerm } : {}),
            });

            startAmrSessionSync();
            // Refresh before Pricing so Back shows the signed-in state. Only a later logout cancels the redirect.
            if (!redirectToPricing || generationAtStart !== oneTapGeneration) return;
            await successTracked.catch(() => undefined);
            if (generationAtStart !== oneTapGeneration) return;
            const currentAccount = accountRef.current;
            const useUpgradeHandoff =
              currentAccount?.authMode !== 'dev' && currentAccount?.upgradeHandoffEnabled !== false;
            navigateToPricingRef.current(
              campaignPricingHref(localeRef.current, productCampaignSource('onetap'), newCampaignEntryId(), useUpgradeHandoff, {
                requireAuth: true,
                expectedAppUserId: appUserId,
                expectedExternalWorkspaceId: currentAccount?.appUserId === appUserId ? currentAccount?.activeWorkspace?.externalWorkspaceId : undefined,
                persistAuthContext: true,
              }),
            );
          })();
        },
      });

      if (isStale()) return;

      void trackMotion('onetap_prompt_attempt', {
        surface: 'motion_web',
        attempt_id: attemptId,
        device_type: currentDeviceType,
        suppressed: false,
      });

      if (explicitButton) {
        if (gis.renderButton) {
          gis.renderButton(explicitButton, {
            type: 'standard', theme: 'outline', size: 'large', text: 'continue_with',
            width: Math.min(400, Math.max(200, explicitButton.clientWidth)),
          });
          buttonReadyRef.current?.();
        }
        return;
      }
      if (!stillGuest()) return settleWithoutSignIn();
      promptOwner = cancelRun;
      gis.prompt((notification: GooglePromptMomentNotification) => {
        if (isStale()) return;
        if (notification?.isDisplayed?.()) {
          reportObserved('displayed', 'displayed');
        } else if (notification?.isDismissedMoment?.()) {
          const reason = notification.getDismissedReason?.();
          reportObserved('dismissed', reason);
          if (!credentialReceived && reason !== 'credential_returned') settleWithoutSignIn();
        } else if (notification?.isNotDisplayed?.()) {
          reportObserved('skipped', notification.getNotDisplayedReason?.());
          if (!credentialReceived) settleWithoutSignIn();
        } else if (notification?.isSkippedMoment?.()) {
          reportObserved('skipped', notification.getSkippedReason?.());
          if (!credentialReceived) settleWithoutSignIn();
        }
      });
    })().catch(settleWithoutSignIn);

    return () => {
      window.removeEventListener('pagehide', cancelRun);
      activeCancelHooks.delete(cancelRun);
      cancelRun();
      explicitButton?.replaceChildren();
    };
  }, [eligible, oneTapSupported, delayMs, loadTimeoutMs, exchangeTimeoutMs, retrySeq, explicitButton, readAccountState]);
}

export function MotionGoogleOneTap(props: UseMotionGoogleOneTapOptions) {
  useMotionGoogleOneTap(props);
  return null;
}

export function resetOneTapStateForTests(): void {
  oneTapGeneration = 0;
  suppressedAfterLogoutInPage = false;
  for (const cancel of [...activeCancelHooks]) {
    try {
      cancel();
    } catch {
      // Ignore cleanup errors.
    }
  }
  activeCancelHooks.clear();
  removeOneTapAnchor();
}
