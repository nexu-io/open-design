import { useCallback, useEffect, useRef } from 'react';
import type { AccountSummary } from '../../../shared/provider-directory';
import type { yearEndTouchpointIds } from '../../../tracking/events.ts';
import type { V2Area, V2Element, V2HookId, V2Page } from '../../../tracking/v2/enums.ts';
import { sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import { YEAR_END_CAMPAIGN } from './campaignAttribution';
import { send, type Fields } from './reporting';
import { trackV2ElementClicked, trackV2ElementViewed, type V2ClientEventContext } from './trackingV2';
import { normalizePlanTier, resolveBillingInterval } from './yearEndFlagships';

/**
 * Year-End commercialization touchpoint tracking (PR #740, touchpoints 02–12).
 *
 * Every touchpoint reports the same three steps on the existing v1 events, so one PostHog funnel can be split by
 * `touchpoint_id`, the viewer's plan (`plan_tier` + `plan_billing_cycle`) and the recommended offer:
 *   1. exposure  — `surface_view` once per touchpoint mount (or per changed offer), with a fresh `entry_id`;
 *   2. click     — `ui_click` with the same fields and the click's `entry_id` / `hook_id` / `destination`;
 *   3. outcome   — the existing `entitlement_refresh_result` (checkout return) and plans-dialog / Pricing events,
 *                  joined to the click by `entry_id`.
 * `campaign_id` is present only while the campaign window is active, exactly as on the Pricing link, so clicks join
 * Pricing visits and payments.
 *
 * Tracking v2 mirrors exposure and click as `element_viewed` / `element_clicked` with the same `entry_id`
 * (`YEAR_END_V2` below). v2 has no `campaign_id` field; Year-End is told apart by hook + area + `entry_id`.
 */
export type YearEndTouchpoint = Exclude<(typeof yearEndTouchpointIds)[number], 'ye_01'>;
export type YearEndTargetTier = 'plus' | 'pro' | 'max' | 'ultra';
export type YearEndFields = Pick<Fields<'ui_click'>,
  'touchpoint_id' | 'plan_tier' | 'plan_billing_cycle' | 'plan_tier_target' | 'billing_cycle' | 'offer_variant' | 'campaign_id'>;

/** Tracking v2 `billing_cycle` values for the account summary's billing interval. */
const BILLING_CYCLE = { month: 'monthly', year: 'yearly', unknown: 'unknown' } as const;

type AccountLike = Pick<AccountSummary, 'state' | 'plan' | 'billingInterval' | 'billingUnavailable'> | null | undefined;

/** The viewer's current plan and cadence, from the account summary the touchpoint already reads. */
export function yearEndAudience(account: AccountLike): Pick<YearEndFields, 'plan_tier' | 'plan_billing_cycle'> {
  if (!account) return { plan_tier: 'unknown', plan_billing_cycle: 'unknown' };
  if (account.state !== 'signed-in') return { plan_tier: 'guest', plan_billing_cycle: 'unknown' };
  if (account.billingUnavailable) return { plan_tier: 'unknown', plan_billing_cycle: 'unknown' };
  return {
    plan_tier: normalizePlanTier(account.plan) ?? 'unknown',
    plan_billing_cycle: BILLING_CYCLE[resolveBillingInterval(account) ?? 'unknown'],
  };
}

export function yearEndFields(touchpoint: YearEndTouchpoint, options: {
  account?: AccountLike;
  /** The cached gateway plan, used while the account summary has not loaded yet. */
  fallbackPlan?: string | null;
  campaign: boolean;
  targetTier?: YearEndTargetTier;
  targetInterval?: 'month' | 'year';
}): YearEndFields {
  const fallbackTier = !options.account ? normalizePlanTier(options.fallbackPlan ?? undefined) : undefined;
  return {
    touchpoint_id: touchpoint,
    ...yearEndAudience(options.account),
    ...(fallbackTier ? { plan_tier: fallbackTier } : {}),
    ...(options.targetTier ? { plan_tier_target: options.targetTier } : {}),
    ...(options.targetInterval ? { billing_cycle: BILLING_CYCLE[options.targetInterval] } : {}),
    ...(options.campaign ? { campaign_id: YEAR_END_CAMPAIGN } : {}),
  };
}

/**
 * Reports a touchpoint's exposure once while `key` stays the same: a new key (another offer, the campaign starting or
 * ending) counts as a new exposure. `enabled=false` resets, so hiding and showing again counts.
 *
 * Returns `afterExposure(fn)`: runs `fn` now if the exposure has been reported, otherwise right after it is. Entries
 * that replace their id after a click rotate through it, so an exposure that waits for the account read still carries
 * the id the click reported.
 */
export function useYearEndExposure(enabled: boolean, key: string, report: () => void) {
  const reported = useRef<string | null>(null);
  const latest = useRef(report);
  latest.current = report;
  const pending = useRef<Array<() => void>>([]);
  useEffect(() => {
    if (!enabled) { reported.current = null; return; }
    if (reported.current === key) return;
    reported.current = key;
    latest.current();
    for (const fn of pending.current.splice(0)) fn();
  }, [enabled, key]);
  return useCallback((fn: () => void) => {
    if (reported.current !== null) fn();
    else pending.current.push(fn);
  }, []);
}

/** Exposure of a touchpoint rendered by a render function rather than a component of its own. */
export function YearEndExposure({ exposureKey, report }: { exposureKey: string; report: () => void }) {
  useYearEndExposure(true, exposureKey, report);
  return null;
}

/** What makes a new exposure: another offer or the campaign switching. A later, fuller account read alone does not. */
export const yearEndExposureKey = (fields: YearEndFields, variant = '') =>
  [fields.touchpoint_id, variant, fields.plan_tier_target ?? '', fields.billing_cycle ?? '', fields.campaign_id ?? ''].join('|');

export function reportYearEndView(
  page: NonNullable<Fields<'surface_view'>['page_name']>,
  area: NonNullable<Fields<'surface_view'>['area']>,
  element: NonNullable<Fields<'surface_view'>['element']>,
  fields: YearEndFields & Pick<Fields<'surface_view'>, 'hook_id' | 'entry_id' | 'studio_id' | 'modality'>,
) {
  send('surface_view', { page_name: page, area, element, ...fields });
}

export function reportYearEndClick(
  page: NonNullable<Fields<'ui_click'>['page_name']>,
  area: NonNullable<Fields<'ui_click'>['area']>,
  element: NonNullable<Fields<'ui_click'>['element']>,
  fields: YearEndFields & Pick<Fields<'ui_click'>, 'hook_id' | 'entry_id' | 'destination' | 'interaction_method' | 'studio_id' | 'modality' | 'expanded'>,
) {
  send('ui_click', { page_name: page, area, element, ...fields });
}

export const interactionMethod = (event: { detail: number }) => (event.detail === 0 ? 'keyboard' as const : 'pointer' as const);

/**
 * Tracking v2 placement of each Year-End entry that reports through `reportYearEndViewV2` / `reportYearEndClickV2`.
 * Every value is in the v2 dictionary (`tracking/v2/enums.ts`); the dictionary test checks them.
 * - Header Pricing pill (02), sidebar card (04) and account-menu row (06) keep the area / element their v2 click
 *   already reported on cloud/main, so the exposure pairs with it.
 * - Model pickers (05) sit in the creation composer: page `studio` for the media pickers, `chat` for the Agent picker.
 *   The Year-End footer / bar is a Pricing CTA (`pricing_cta`); the locked Plus / Pro rows are a plan gate.
 * - The resolution hint (08) sits in the generation settings of the asset creation form and opens the resolution gate
 *   (no Pricing navigation of its own).
 * - The build-wait strip (09) uses the Game Studio `game_build_wait` area of its other clicks.
 */
export const YEAR_END_V2 = {
  pricing_entry: { area: 'header', element: 'pricing_entry', hook_id: 'pricing_cta', nav_target: 'pricing' },
  sidebar_card: { area: 'sidebar', element: 'pricing_entry', hook_id: 'pricing_cta', nav_target: 'pricing' },
  account_menu: { area: 'user_menu', element: 'upgrade', hook_id: 'pricing_cta', nav_target: 'pricing' },
  media_picker_footer: { area: 'composer', element: 'upgrade', hook_id: 'pricing_cta', nav_target: 'pricing' },
  media_picker_locked: { area: 'composer', element: 'upgrade', hook_id: 'plan_tier_gate', nav_target: 'pricing' },
  agent_picker_bar: { area: 'composer', element: 'upgrade', hook_id: 'pricing_cta', nav_target: 'pricing' },
  resolution_hint: { area: 'asset_create', element: 'upgrade', hook_id: 'plan_tier_gate' },
  build_wait_strip: { area: 'game_build_wait', element: 'upgrade', hook_id: 'pricing_cta', nav_target: 'pricing' },
} as const satisfies Record<string, { area: V2Area; element: V2Element; hook_id: V2HookId; nav_target?: string }>;
export type YearEndV2Entry = keyof typeof YEAR_END_V2;

/** v2 exposure of a Year-End entry. Keyed by entry, so each shown entry is one `element_viewed` per visit. */
export function reportYearEndViewV2(entry: YearEndV2Entry, page: V2Page, entryId: string, ctx: V2ClientEventContext = {},
  ids: { work_id?: string; template_id?: string } = {}) {
  const { area, element, hook_id } = YEAR_END_V2[entry];
  return trackV2ElementViewed({ page, area, element, hook_id, entry_id: sanitizeV2EntityId(entryId), ...ids }, { ...ctx, viewKey: entryId });
}

/** v2 click on a Year-End entry, with the entry_id of its exposure. */
export function reportYearEndClickV2(entry: YearEndV2Entry, page: V2Page, entryId: string, ctx: V2ClientEventContext = {},
  ids: { work_id?: string; template_id?: string } = {}) {
  const { area, element, hook_id, ...rest } = YEAR_END_V2[entry];
  trackV2ElementClicked({ page, area, element, hook_id, entry_id: sanitizeV2EntityId(entryId), ...rest, ...ids }, ctx);
}
