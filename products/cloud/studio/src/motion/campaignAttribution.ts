import { siteOrigin } from './navigationUrls';
import { appendStudioReturnPage } from './billingReturn';
import { appendLandingAttribution } from '../../../tracking/browser-attribution';
import { useCallback, useEffect, useState } from 'react';
import { attributedEntryId, buildPlacementId, currentProductId, directAttributedBillingUrl, type MonetizationModality } from '../../../shared/product-identity';
import { toPlacementContext } from '../../../shared/template-attribution';
import type { EntitlementHookId } from '../../../tracking/events.ts';
import { pricingLocalePrefix } from '../../../shared/pricing-locales';
import { isDesktopApp } from '../utils/platformHost';
import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { buildCloudSubscriptionUrl, getHostedSubscriptionAccount, type HostedSubscriptionAccount } from './accountOffer';
import { resolveTemplateAttribution } from './entitlementAttribution';
import { appendV2CheckoutParams } from './trackingV2';
import type { ExploreFilters } from './workspacePageRouting';

/**
 * Campaign and monetization links from Studio to the OpenDesign Pricing page.
 *
 * Each link carries the unified 4D `od_*` attribution protocol (`od_origin`, `od_entry_source`, `od_entry_id`,
 * `od_entry_at`, `od_placement_id`, plus the incoming campaign and marketing attribution, with the active campaign as a fallback).
 * Click events keep the raw UUID `entry_id`; OpenGame links add an `opengame-` prefix to `od_entry_id`, which
 * is removed when joining clicks to Pricing visits and payments. No account, installation or device data is
 * placed in the address.
 */
export const BLACK_FRIDAY_CAMPAIGN = 'black_friday_2026';
/**
 * Campaign id of the Year-End window below (`blackFridayActive`): the tracking `campaign_id` of touchpoints 02–12,
 * the Explore Year-End arcade hero and the other entries gated by that window, and the `od_campaign_id` their Pricing
 * links carry by default.
 */
export const YEAR_END_CAMPAIGN = 'year_end_2026';

/**
 * When the Year-End campaign shows: the banner, the Pricing badge, touchpoints 02–12, and the campaign fields on links
 * and events. Scheduled to launch 2026-12-10 17:00 Beijing time and end right after 2027-01-01
 * 23:59:59 Beijing time (2027-01-02 00:00:00+08:00); the end is also the countdown's end.
 * Before launch, teammates/QA can preview all touchpoints via `?preview=yearend` or
 * `localStorage.setItem('opengame.preview.yearend', '1')`.
 */
export const BLACK_FRIDAY_STARTS_AT = Date.parse('2026-12-10T17:00:00+08:00');
export const BLACK_FRIDAY_ENDS_AT = Date.parse('2027-01-02T00:00:00+08:00');
export const YEAR_END_CAMPAIGN_PREVIEW_PARAM = 'yearend';
export const YEAR_END_CAMPAIGN_PREVIEW_KEY = 'opengame.preview.yearend';

export function isYearEndCampaignPreview(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const param = new URLSearchParams(window.location.search).get('preview');
    if (param === YEAR_END_CAMPAIGN_PREVIEW_PARAM) return true;
    if (param === '0' || param === 'off' || param === 'false') return false;
  } catch {
    // Ignore malformed location search.
  }
  try {
    return localStorage.getItem(YEAR_END_CAMPAIGN_PREVIEW_KEY) === '1';
  } catch {
    return false;
  }
}

export function blackFridayActive(now?: number) {
  if (now === undefined && isYearEndCampaignPreview()) return true;
  const timestamp = now ?? Date.now();
  return timestamp >= BLACK_FRIDAY_STARTS_AT && timestamp < BLACK_FRIDAY_ENDS_AT;
}

/**
 * Legacy Explore Black Friday hero takeover window — retired now that the Black Friday promo has ended.
 * Kept exported for compatibility; always returns false so only the Year-End hero can activate.
 */
export const BLACK_FRIDAY_HERO_STARTS_AT = Date.parse('2026-11-25T20:00:00+08:00');
export const BLACK_FRIDAY_HERO_ENDS_AT = Date.parse('2026-12-12T00:00:00+08:00');
export function blackFridayHeroActive(_now = Date.now()) {
  return false;
}

/**
 * Explore Year-End purple arcade hero takeover window: launches 2026-12-10 17:00 Beijing time and ends right at
 * 2027-01-01 00:00 Beijing time. Before launch, teammates can preview it via `?preview=yearend-hero` or
 * `localStorage.setItem('opengame.preview.yearend-hero', '1')`.
 */
export const YEAR_END_HERO_STARTS_AT = Date.parse('2026-12-10T17:00:00+08:00');
export const YEAR_END_HERO_ENDS_AT = Date.parse('2027-01-01T00:00:00+08:00');
export const YEAR_END_HERO_PREVIEW_PARAM = 'yearend-hero';
export const YEAR_END_HERO_PREVIEW_KEY = 'opengame.preview.yearend-hero';

export function isYearEndHeroPreview(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const param = new URLSearchParams(window.location.search).get('preview');
    if (param === YEAR_END_HERO_PREVIEW_PARAM) return true;
    if (param === '0' || param === 'off' || param === 'false') return false;
  } catch {
    // Ignore malformed location search.
  }
  try {
    return localStorage.getItem(YEAR_END_HERO_PREVIEW_KEY) === '1';
  } catch {
    return false;
  }
}

export function yearEndHeroActive(now = Date.now()): boolean {
  if (isYearEndHeroPreview()) return true;
  return now >= YEAR_END_HERO_STARTS_AT && now < YEAR_END_HERO_ENDS_AT;
}

/**
 * Shared 12-hour rolling countdown anchor matching the official OpenDesign Pricing page
 * (`2026-11-21T18:00:00+08:00`, resetting at 06:00 and 18:00 Beijing time) so the Studio
 * top banner, launch modal, and Pricing page stay synchronized to the second (OPEND-8959).
 */
export const COUNTDOWN_CYCLE_ANCHOR_AT = Date.parse('2026-11-21T18:00:00+08:00');
export const COUNTDOWN_CYCLE_SECONDS = 12 * 60 * 60;

export function readRollingCountdown(endsAt: number, now = Date.now(), _startsAt = COUNTDOWN_CYCLE_ANCHOR_AT) {
  const remainingMs = Math.max(0, endsAt - now);
  if (remainingMs <= 0) {
    return { hours: '00', minutes: '00', seconds: '00', datetime: 'PT00H00M00S' };
  }
  const elapsedSec = Math.floor((now - COUNTDOWN_CYCLE_ANCHOR_AT) / 1000);
  const inCycleSec = ((elapsedSec % COUNTDOWN_CYCLE_SECONDS) + COUNTDOWN_CYCLE_SECONDS) % COUNTDOWN_CYCLE_SECONDS;
  const cycleRemaining = COUNTDOWN_CYCLE_SECONDS - 1 - inCycleSec;
  const untilEndSec = Math.floor((remainingMs - 1) / 1000);
  const remaining = Math.min(cycleRemaining, untilEndSec);
  const hours = Math.floor(remaining / 3600);
  const minutes = Math.floor((remaining % 3600) / 60);
  const seconds = remaining % 60;
  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return {
    hours: hh,
    minutes: mm,
    seconds: ss,
    datetime: `PT${hh}H${mm}M${ss}S`,
  };
}

export function readBlackFridayCountdown(now = Date.now()) {
  return readRollingCountdown(BLACK_FRIDAY_ENDS_AT, now);
}

export function readBlackFridayHeroCountdown(now = Date.now()) {
  return readRollingCountdown(BLACK_FRIDAY_HERO_ENDS_AT, now);
}

export function readYearEndCountdown(now = Date.now()) {
  return readRollingCountdown(YEAR_END_HERO_ENDS_AT, now);
}
// A dismissed banner stays hidden for the rest of that local calendar day and returns the next day.
const DISMISSED_ON_KEY = 'openmotion.black-friday-banner.dismissed-on';
export function localDay(now: Date = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}
// Kept in memory as well, so a dismissal holds for the day in this page even when storage is unavailable.
let dismissedOnInPage: string | null = null;
export function bannerDismissedToday(now = new Date()) {
  const today = localDay(now);
  if (dismissedOnInPage === today) return true;
  try { return localStorage.getItem(DISMISSED_ON_KEY) === today; } catch { return false; }
}
export function dismissBannerToday(now = new Date()) {
  dismissedOnInPage = localDay(now);
  try { localStorage.setItem(DISMISSED_ON_KEY, dismissedOnInPage); } catch { /* The in-page record still applies. */ }
}
/** Test hook: forget an in-page dismissal. */
export function resetBannerDismissal() { dismissedOnInPage = null; }

/**
 * Re-reads a time-dependent condition every minute, so an open page picks up the campaign start and end and a new day
 * without reloading. React skips the update while the value is unchanged.
 */
export function useMinuteCondition(read: () => boolean) {
  const [value, setValue] = useState(read);
  useEffect(() => {
    setValue(read());
    const timer = window.setInterval(() => setValue(read()), 60_000);
    return () => window.clearInterval(timer);
  }, [read]);
  return [value, setValue] as const;
}
const readBlackFridayActive = () => blackFridayActive();
export const useBlackFridayActive = () => useMinuteCondition(readBlackFridayActive)[0];
const readYearEndHeroActive = () => yearEndHeroActive();
export function useExploreCampaign(filters: ExploreFilters) {
  const [yearEndActive, setYearEndActive] = useMinuteCondition(readYearEndHeroActive);
  const expire = useCallback(() => {
    setYearEndActive(false);
  }, [setYearEndActive]);
  const unfiltered = !filters.community && !filters.medium;
  return {
    showHero: yearEndActive && unfiltered,
    showYearEndHero: yearEndActive && unfiltered,
    expire,
  };
}
export type ExploreCampaign = ReturnType<typeof useExploreCampaign>;
export const shouldShowBlackFridayBanner = () => blackFridayActive() && !bannerDismissedToday();

/** Where the click happened: top banner, header Pricing, or a monetization gate/touchpoint. */
export const studioFreeGateSource = 'opengame_studio_free_gate';

export type CampaignEntrySource =
  | 'openmotion_onetap'
  | 'openmotion_bf_banner'
  | 'openmotion_yearend_modal'
  | 'openmotion_header_pricing'
  | 'opengame_onetap'
  | 'opengame_bf_banner'
  | 'opengame_yearend_modal'
  | 'opengame_header_pricing'
  | 'opengame_balance_gate'
  | 'opengame_concurrency_gate'
  | 'opengame_resolution_gate'
  | typeof studioFreeGateSource
  | 'opengame_agent_upgrade'
  | 'opengame_agent_tier_upgrade'
  | 'opengame_agent_billing_attention'
  | 'opengame_publish_unlisted'
  | 'opengame_model_hub_bf_pill'
  | 'opengame_explore_bf_hero'
  | 'opengame_explore_bf_grid'
  | 'balance_gate';

/** Product-scoped entry source for shared Studio chrome (One Tap, Black Friday banner, header Pricing). */
export function productCampaignSource(kind: 'onetap' | 'bf_banner' | 'yearend_modal' | 'header_pricing'): CampaignEntrySource {
  return `${currentProductId()}_${kind}`;
}

/** Canonical semantic touchpoint (`EntitlementHookId`) for each Pricing link source. */
const entrySourceHookId: Record<CampaignEntrySource, EntitlementHookId> = {
  openmotion_onetap: 'onetap',
  openmotion_bf_banner: 'bf_banner',
  openmotion_yearend_modal: 'yearend_modal',
  openmotion_header_pricing: 'header_pricing',
  opengame_onetap: 'onetap',
  opengame_bf_banner: 'bf_banner',
  opengame_yearend_modal: 'yearend_modal',
  opengame_header_pricing: 'header_pricing',
  opengame_balance_gate: 'balance_gate_topup',
  opengame_concurrency_gate: 'concurrency_gate_upgrade',
  opengame_resolution_gate: 'studio_res_gate',
  opengame_studio_free_gate: 'studio_free_gate',
  opengame_agent_upgrade: 'studio_free_gate',
  opengame_agent_tier_upgrade: 'failure_card_tier_upgrade',
  opengame_agent_billing_attention: 'failure_card_billing_attention',
  opengame_publish_unlisted: 'game_publish_unlisted_upgrade',
  opengame_model_hub_bf_pill: 'model_hub_bf_pill',
  opengame_explore_bf_hero: 'explore_bf_hero',
  opengame_explore_bf_grid: 'explore_bf_grid',
  balance_gate: 'balance_gate_topup',
};

/** Every Pricing link source, for checks that must cover each campaign and upgrade entry. */
export const CAMPAIGN_ENTRY_SOURCES = Object.keys(entrySourceHookId) as CampaignEntrySource[];

/** Product-owned unlisted publish upgrade source without repeating a product token in shell components. */
export const publishUnlistedSource: CampaignEntrySource =
  CAMPAIGN_ENTRY_SOURCES.find(source => entrySourceHookId[source] === 'game_publish_unlisted_upgrade')!;

export const CAMPAIGN_MODAL_STUDIO = 'super_agent';

const defaultStudioForSource: Record<CampaignEntrySource, string> = {
  openmotion_onetap: 'header',
  openmotion_bf_banner: 'header',
  openmotion_yearend_modal: CAMPAIGN_MODAL_STUDIO,
  openmotion_header_pricing: 'header',
  opengame_onetap: 'header',
  opengame_bf_banner: 'header',
  opengame_yearend_modal: CAMPAIGN_MODAL_STUDIO,
  opengame_header_pricing: 'header',
  opengame_balance_gate: 'unknown',
  opengame_concurrency_gate: 'unknown',
  opengame_resolution_gate: 'unknown',
  opengame_studio_free_gate: 'assets',
  opengame_agent_upgrade: 'game',
  opengame_agent_tier_upgrade: 'game',
  opengame_agent_billing_attention: 'game',
  opengame_publish_unlisted: 'game',
  opengame_model_hub_bf_pill: 'model_hub',
  opengame_explore_bf_hero: 'explore',
  opengame_explore_bf_grid: 'explore',
  balance_gate: 'super_agent',
};

export type CampaignPricingContext = {
  hookId?: EntitlementHookId;
  studioId?: string;
  modality?: MonetizationModality;
  placementId?: string;
  gameId?: string;
  templateId?: string;
  hubId?: string;
  skillId?: string;
  subGate?: string;
  recommendedPlan?: 'plus' | 'pro' | 'max' | 'ultra';
  billingCycle?: 'monthly' | 'yearly';
  utmContent?: string;
  at?: Date;
  campaign?: boolean;
  campaignId?: string;
  persistAuthContext?: boolean;
  /**
   * The account the entry renders for, when it reads one itself. Defaults to the shared hosted account summary.
   * Decides whether a hosted-web link goes through the upgrade handoff and which account and workspace it binds.
   */
  account?: HostedSubscriptionAccount | null;
};

function pricingTargetPath(locale: string | undefined) {
  return `${pricingLocalePrefix(locale)}/pricing`;
}

/**
 * True when Pricing must open through this deployment's same-origin `/auth/upgrade-handoff`: a hosted (cloud) web
 * build, outside the desktop app and outside local dev auth. The handoff keeps the visitor in the deployment's own
 * environment (signed-out guests land on its configured public Pricing) and binds a signed-in click to the account and
 * its active workspace.
 */
export function usesHostedPricingHandoff(account: HostedSubscriptionAccount | null | undefined = getHostedSubscriptionAccount()): boolean {
  return getCachedCloudDisklessMode() && !isDesktopApp() && account?.authMode !== 'dev';
}

type PricingHandoffBinding = { requireAuth?: boolean; expectedAppUserId?: string | null; expectedExternalWorkspaceId?: string | null };

/** The handoff expectations for a signed-in account: it must still be the same account and the same active workspace. */
export function hostedPricingBinding(account: HostedSubscriptionAccount | null | undefined): PricingHandoffBinding | undefined {
  return account?.state === 'signed-in'
    ? { requireAuth: true, expectedAppUserId: account.appUserId, expectedExternalWorkspaceId: account.activeWorkspace?.externalWorkspaceId }
    : undefined;
}

function pricingHandoffUrl(locale: string | undefined, direct: string, binding?: PricingHandoffBinding) {
  const params = new URLSearchParams();
  params.set('targetPath', pricingTargetPath(locale));
  appendStudioReturnPage(params);
  if (binding?.requireAuth) {
    if (binding.expectedExternalWorkspaceId && currentProductId() === 'opengame') {
      params.set('expectedExternalWorkspaceId', binding.expectedExternalWorkspaceId);
    }
    params.set('requireAuth', '1');
    if (binding.expectedAppUserId) {
      params.set('expectedAppUserId', binding.expectedAppUserId);
    }
  }
  for (const [key, value] of new URL(direct).searchParams.entries()) {
    params.set(key, value);
  }
  const relative = `/auth/upgrade-handoff?${params.toString()}`;
  const baseOrigin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  return baseOrigin ? new URL(relative, baseOrigin).href : relative;
}

export function newCampaignEntryId() {
  return crypto.randomUUID();
}

/**
 * The Pricing link for a campaign or upgrade entry. Hosted web builds get this deployment's same-origin upgrade
 * handoff, bound to the signed-in account and active workspace, so no hosted entry can open the production Pricing
 * site from another environment; desktop and local dev builds get the public Pricing page.
 */
export function campaignPricingUrl(
  locale: string | undefined,
  source: CampaignEntrySource,
  entryId: string,
  atOrContext?: Date | CampaignPricingContext,
  campaignOverride?: boolean,
  contextOverride?: Pick<CampaignPricingContext, 'studioId' | 'modality' | 'gameId' | 'templateId' | 'hubId' | 'skillId' | 'subGate' | 'placementId'>,
) {
  const direct = publicCampaignPricingUrl(locale, source, entryId, atOrContext, campaignOverride, contextOverride);
  const context = atOrContext instanceof Date ? undefined : atOrContext;
  const account = context && 'account' in context ? context.account : getHostedSubscriptionAccount();
  return usesHostedPricingHandoff(account) ? pricingHandoffUrl(locale, direct, hostedPricingBinding(account)) : direct;
}

function publicCampaignPricingUrl(
  locale: string | undefined,
  source: CampaignEntrySource,
  entryId: string,
  atOrContext?: Date | CampaignPricingContext,
  campaignOverride?: boolean,
  contextOverride?: Pick<CampaignPricingContext, 'studioId' | 'modality' | 'gameId' | 'templateId' | 'hubId' | 'skillId' | 'subGate' | 'placementId'>,
) {
  const isDate = atOrContext instanceof Date;
  const context: CampaignPricingContext | undefined = isDate ? contextOverride : (atOrContext ?? contextOverride);
  const at = isDate ? atOrContext : (context?.at ?? new Date());
  const campaignId = context?.campaignId ?? YEAR_END_CAMPAIGN;
  const campaign = context?.campaignId ? true : (campaignOverride ?? context?.campaign ?? blackFridayActive(at.getTime()));
  const { gameId, templateId, hubId, skillId } = resolveTemplateAttribution(context) ?? {};
  const effectiveHookId = context?.hookId ?? entrySourceHookId[source];
  const customPlacementId = context?.placementId?.trim();
  const placementId =
    customPlacementId && /^[A-Za-z0-9_-]{1,128}$/.test(customPlacementId)
      ? customPlacementId
      : buildPlacementId(
          'gui',
          'studio',
          context?.studioId ?? defaultStudioForSource[source],
          context?.modality ?? 'all',
          toPlacementContext({ gameId, templateId, hubId, skillId, subGate: context?.subGate }),
        );
  const url = new URL(pricingTargetPath(locale) + '/', siteOrigin());
  const searchParams = new URLSearchParams({
    od_origin: currentProductId(),
    od_entry_source: effectiveHookId,
    od_entry_id: attributedEntryId(entryId),
    od_entry_at: at.toISOString(),
    od_placement_id: placementId,
    ...(campaign ? { od_campaign_id: campaignId } : {}),
    ...(context?.recommendedPlan ? { plan: context.recommendedPlan, plan_id: context.recommendedPlan } : {}),
    ...(context?.billingCycle ? { interval: context.billingCycle, billing_interval: context.billingCycle, billing_cycle: context.billingCycle } : {}),
    ...(gameId ? { game_id: gameId } : {}),
    ...(templateId ? { template_id: templateId } : {}),
    ...(hubId ? { hub_id: hubId } : {}),
  });
  appendLandingAttribution(searchParams);
  if (context?.utmContent?.trim() && !searchParams.has('utm_content')) {
    searchParams.set('utm_content', context.utmContent.trim());
  }
  appendV2CheckoutParams(searchParams, {
    hookId: effectiveHookId,
    entryId,
    studio: context?.studioId ?? defaultStudioForSource[source],
    workType: context?.modality === 'video' ? 'motion' : context?.studioId === 'game' ? 'game' : undefined,
    persistAuthContext: context?.persistAuthContext,
  });
  url.search = searchParams.toString();
  return url.toString();
}

/**
 * Direct one-time credits recharge URL (`billing=recharge`), routed through same-origin
 * `/auth/upgrade-handoff` on hosted Cloud Web and falling back to direct attributed billing URL
 * in local/dev/desktop builds.
 */
export function campaignRechargeUrl(
  source: CampaignEntrySource,
  entryId: string,
  context?: Pick<
    CampaignPricingContext,
    'hookId' | 'studioId' | 'modality' | 'gameId' | 'templateId' | 'placementId' | 'persistAuthContext' | 'account'
  >,
): string {
  const hookId = context?.hookId ?? entrySourceHookId[source];
  const studioId = context?.studioId ?? defaultStudioForSource[source];
  const modality = context?.modality ?? 'all';
  const account = context && 'account' in context ? context.account : getHostedSubscriptionAccount();
  if (usesHostedPricingHandoff(account)) {
    return buildCloudSubscriptionUrl(
      {
        hookId,
        entryId,
        studioId,
        modality,
        ...(context?.gameId ? { gameId: context.gameId } : {}),
        ...(context?.templateId ? { templateId: context.templateId } : {}),
      },
      account,
      {
        requireAuth: true,
        loginForGuest: true,
        billing: 'recharge',
        persistAuthContext: context?.persistAuthContext ?? false,
        ...(context?.placementId ? { placementId: context.placementId } : {}),
      },
    );
  }
  const direct = directAttributedBillingUrl({
    target: 'r',
    entryId,
    channel: 'gui',
    host: 'studio',
    touchpoint: hookId,
    studioId,
    modality,
    ...(context?.placementId ? { placementId: context.placementId } : {}),
  });
  const url = new URL(direct);
  appendLandingAttribution(url.searchParams);
  appendV2CheckoutParams(url.searchParams, {
    hookId,
    entryId,
    studio: studioId,
    workType: modality === 'video' ? 'motion' : studioId === 'game' ? 'game' : undefined,
    persistAuthContext: context?.persistAuthContext,
  });
  return url.toString();
}

/**
 * The Pricing link for an entry that decides the handoff itself (`useUpgradeHandoff`, usually from
 * `usesHostedPricingHandoff`) and passes its own signed-in expectations.
 */
export function campaignPricingHref(
  locale: string | undefined,
  source: CampaignEntrySource,
  entryId: string,
  useUpgradeHandoff: boolean,
  signedInBinding?: PricingHandoffBinding & {
    hookId?: EntitlementHookId;
    persistAuthContext?: boolean;
    studioId?: string;
    placementId?: string;
    recommendedPlan?: 'plus' | 'pro' | 'max' | 'ultra';
    billingCycle?: 'monthly' | 'yearly';
  },
): string {
  const directContext: CampaignPricingContext | undefined =
    signedInBinding?.hookId
    || signedInBinding?.persistAuthContext
    || signedInBinding?.studioId
    || signedInBinding?.placementId
    || signedInBinding?.recommendedPlan
    || signedInBinding?.billingCycle
      ? {
          ...(signedInBinding.hookId ? { hookId: signedInBinding.hookId } : {}),
          ...(signedInBinding.persistAuthContext ? { persistAuthContext: true } : {}),
          ...(signedInBinding.studioId ? { studioId: signedInBinding.studioId } : {}),
          ...(signedInBinding.placementId ? { placementId: signedInBinding.placementId } : {}),
          ...(signedInBinding.recommendedPlan ? { recommendedPlan: signedInBinding.recommendedPlan } : {}),
          ...(signedInBinding.billingCycle ? { billingCycle: signedInBinding.billingCycle } : {}),
        }
      : undefined;
  const direct = publicCampaignPricingUrl(locale, source, entryId, directContext);
  return useUpgradeHandoff ? pricingHandoffUrl(locale, direct, signedInBinding) : direct;
}

/**
 * The attribution a signed-in upgrade click sends to the local `settings/account/subscription` service, which opens the
 * console plans dialog (`/dashboard?billing=plan`) with the same `od_entry_source`, `od_entry_id` (product-prefixed) and
 * `od_placement_id` this entry's Pricing link carries.
 */
export function campaignPlansAttribution(
  source: CampaignEntrySource,
  entryId: string,
  context?: Pick<
    CampaignPricingContext,
    'studioId' | 'modality' | 'placementId' | 'recommendedPlan' | 'billingCycle' | 'gameId' | 'templateId' | 'hubId' | 'skillId' | 'subGate' | 'campaignId' | 'hookId'
  >,
) {
  const { gameId, templateId, hubId, skillId } = resolveTemplateAttribution(context) ?? {};
  return {
    hookId: context?.hookId ?? entrySourceHookId[source],
    entryId,
    studioId: context?.studioId ?? defaultStudioForSource[source],
    modality: context?.modality ?? 'all',
    ...(context?.placementId ? { placementId: context.placementId } : {}),
    ...(context?.recommendedPlan ? { recommendedPlan: context.recommendedPlan } : {}),
    ...(context?.billingCycle ? { billingCycle: context.billingCycle } : {}),
    ...(gameId ? { gameId } : {}),
    ...(templateId ? { templateId } : {}),
    ...(hubId ? { hubId } : {}),
    ...(skillId ? { skillId } : {}),
    ...(context?.subGate ? { subGate: context.subGate } : {}),
    ...(context?.campaignId ? { campaignId: context.campaignId } : {}),
  };
}

/**
 * In a top-level browser tab, navigate to Pricing in the same tab so the browser Back button returns straight to
 * OpenMotion. In the Electron desktop app or an embedded iframe, open externally in a new window/tab so the app
 * shell stays intact and X-Frame-Options never blocks the Pricing page.
 */
export function pricingLinkTargetProps(): { target?: '_blank'; rel?: 'noopener noreferrer' } {
  if (typeof window === 'undefined') return {};
  if (isDesktopApp() || window.parent !== window) {
    return { target: '_blank', rel: 'noopener noreferrer' };
  }
  return {};
}
