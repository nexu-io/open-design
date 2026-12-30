import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { MenuItem } from '../components/ui/Menu';
import { RemixIcon } from '../icons/RemixIcons';
import { useI18n } from '../i18n/I18n';
import type { CreativePage } from './exploreTracking';
import type { AccountSummary } from '../../../shared/provider-directory';
import type { EntitlementHookId } from '../../../shared/entitlement-hooks';
import type { V2OptionValue } from '../../../tracking/v2/enums.ts';
import { useAccountSummary } from './AccountSettings';
import { getHostedSubscriptionAccount, type HostedSubscriptionAccount } from './accountOffer';
import { markExternalCheckoutPending, useCloudWebMode } from './entitlementModalBus';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import { isDesktopApp } from '../utils/platformHost';
import {
  campaignPricingHref,
  campaignPricingUrl,
  campaignRechargeUrl,
  newCampaignEntryId,
  pricingLinkTargetProps,
  productCampaignSource,
  useBlackFridayActive,
} from './campaignAttribution';
import { templateTrackingIds } from './entitlementAttribution';
import { trackMotion } from './tracking';
import {
  isTrackingV2Active,
  isTrackingV2Protocol,
  onTrackingV2Activated,
  trackV2ElementClicked,
  trackV2ElementViewedWithEntryId,
} from './trackingV2';
import { mapCreativePageToV2Page } from '../router/routeRegistry';
import { useV2RouteContext } from '../router/V2RouteContext';
import { openPlansDialogWith, routeUpgradeClick, type UpgradeDestination } from './upgradeRouting';
import { formatPlanDisplayName, isUltraPlanTier } from './yearEndFlagships';
import {
  ACCOUNT_MENU_PROMO_PLACEMENT_ID,
  ACCOUNT_MENU_ULTRA_TOPUP_PLACEMENT_ID,
  accountMenuLowQuotaPlacementId,
  LOW_QUOTA_THRESHOLD,
  resolveHeaderBalanceStatus,
  resolveTierUpgradeOffer,
} from './monetization/highArpuUpsell';
import {
  interactionMethod,
  reportYearEndClick,
  reportYearEndView,
  reportYearEndViewV2,
  useYearEndExposure,
  yearEndExposureKey,
  yearEndFields,
} from './yearEndTracking';
import styles from './BalanceEntry.module.css';
import { formatBalance } from './balanceFormat';
import { RiArrowRightSLine, RiFlashlightFill } from 'open-design-ui/icons';

export { formatBalance, resolveHeaderBalanceStatus };

/** The plan's display name: `free` becomes the Free plan; other tiers are capitalised, with slug separators cleaned up. */
export function planLabel(plan: string, t: (message: string, values?: Record<string, string | number>) => string) {
  const name = plan.trim();
  if (!name || name.toLowerCase() === 'free') return t('Free plan');
  return t('{plan} plan', { plan: formatPlanDisplayName(name) });
}

/** Share of the Design Plan quota left, 0–1, from the account's tightest quota window; null when there is none. */
export function quotaShare(quota?: AccountSummary['quota']) {
  if (!quota || !Number.isFinite(quota.remainingPercent)) return null;
  return Math.min(1, Math.max(0, quota.remainingPercent / 100));
}

/** A full 360-degree circle round the avatar, clockwise from 12 o'clock. */
const OUTLINE = 'M15 1.5 A13.5 13.5 0 1 1 14.999 1.5';
/** Maximum visual arc length so rounded stroke caps leave a crisp 12 o'clock track notch instead of welding shut. */
const MAX_VISUAL_ARC = 94;

/** Remaining credits/quota as a full-circle slim 2px progress ring round the avatar; switches to red danger tone when low/depleted. */
export function BalanceRing({ share, low: lowOverride, depleted }: { share: number; low?: boolean; depleted?: boolean }) {
  const percent = Math.round(share * 100);
  const low = lowOverride ?? share <= LOW_QUOTA_THRESHOLD;
  const isDepleted = depleted ?? percent <= 0;
  const visualArc = isDepleted ? 0 : Math.min(Math.max(percent, 4), MAX_VISUAL_ARC);
  const dashOffset = percent > MAX_VISUAL_ARC ? -(100 - MAX_VISUAL_ARC) / 2 : undefined;
  return (
    <svg
      className={styles.ring}
      viewBox="0 0 30 30"
      aria-hidden="true"
      data-share={percent}
      data-low={low ? 'true' : undefined}
      data-depleted={isDepleted ? 'true' : undefined}
    >
      <path className={styles.ringTrack} data-low={low ? 'true' : undefined} data-depleted={isDepleted ? 'true' : undefined} d={OUTLINE} pathLength={100} />
      {visualArc > 0 && (
        <path
          className={styles.ringFill}
          data-low={low ? 'true' : undefined}
          d={OUTLINE}
          pathLength={100}
          strokeDasharray={`${visualArc} 100`}
          strokeDashoffset={dashOffset}
        />
      )}
    </svg>
  );
}

/** Signed-in header avatar (D1): calm neutral disc + initial concentrically framed by the slim 2px remaining-credits ring. */
export function AccountAvatar({
  initial,
  seed,
  share,
  low,
  depleted,
}: {
  initial?: string;
  seed?: string | null;
  avatarUrl?: string | null;
  share: number | null;
  low?: boolean;
  depleted?: boolean;
}) {
  const raw = (initial?.trim() || seed?.trim() || '').trim();
  const glyph = raw ? Array.from(raw)[0]!.toUpperCase() : '';
  return (
    <>
      {share !== null && <BalanceRing share={share} low={low} depleted={depleted} />}
      <span className={styles.face}>{glyph}</span>
    </>
  );
}

/**
 * Account menu row (D2 kept from cloud/opendesign): with a Design Plan quota, shows remaining percentage and a
 * clean single solid progress bar plus wallet balance below; without one, shows wallet balance left. Opens Subscription & usage.
 */
export function BalanceMenuItem({
  balance,
  quota,
  trackingPage,
  openUsage,
}: {
  balance: string | null;
  quota?: AccountSummary['quota'];
  plan?: string | null;
  trackingPage?: CreativePage;
  openUsage: () => void;
}) {
  const { t } = useI18n();
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  const share = quotaShare(quota), wallet = balance === null ? null : formatBalance(balance);
  if (share === null && wallet === null) return null;
  const lowQuota = share !== null && share <= LOW_QUOTA_THRESHOLD;
  const percent = share === null ? null : `${Math.round(share * 100)}%`;
  const label = percent ? t('Plan quota') : t('Available balance'), left = percent ?? wallet!;
  function open(event: MouseEvent) {
    if (trackingPage) {
      void trackMotion('ui_click', { page_name: trackingPage, area: 'header', element: 'open_balance', interaction_method: event.detail === 0 ? 'keyboard' : 'pointer' });
      trackV2ElementClicked({
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'header',
        element: 'manage_subscription',
        nav_target: 'account',
        ...templateTrackingIds(),
      });
    }
    openUsage();
  }
  return <MenuItem className={styles.item} data-account-balance-row="true" onClick={open} aria-label={`${label} · ${t('Remaining')} ${left}${percent && wallet ? ` · ${t('Available balance')} ${wallet}` : ''}`}>
    <span className={styles.row}>
      <span>{label}</span>
      <span className={styles.left} data-low={lowQuota || undefined}>{t('Remaining')} {left}<RiArrowRightSLine size={14} /></span>
    </span>
    {share !== null && <span className={styles.meter} aria-hidden="true"><span className={styles.fill} data-low={lowQuota || undefined} style={{ width: `${Math.round(share * 100)}%` }} /></span>}
    {percent && wallet && <span className={styles.wallet}>{t('Available balance')} {wallet}</span>}
  </MenuItem>;
}

/** Pure top-up menu row for Ultra subscribers when balance is low/depleted (never mixes upgrade wording). */
export function UltraLowBalanceTopUpMenuItem({
  trackingPage,
}: {
  trackingPage?: CreativePage;
}) {
  const { t } = useI18n();
  const { account } = useAccountSummary({ eager: false });
  const cloudWeb = useCloudWebMode();
  const isTeamNonOwner = resolveWorkspaceBillingNotice(account).isTeamNonOwner;
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  const routeCtxRef = useRef(routeCtx);
  routeCtxRef.current = routeCtx;
  const [entryId, setEntryId] = useState<string>(newCampaignEntryId);
  const entryIdRef = useRef(entryId);
  entryIdRef.current = entryId;
  const v2ViewedRef = useRef(false);

  useEffect(() => {
    if (isTeamNonOwner || !trackingPage || routeCtx.suppressed || v2ViewedRef.current) return;
    const emitView = () => {
      const currentRoute = routeCtxRef.current;
      if (currentRoute.suppressed || v2ViewedRef.current) return;
      if (typeof trackV2ElementViewedWithEntryId !== 'function') return;
      const result = trackV2ElementViewedWithEntryId(
        {
          page: currentRoute.page,
          ...(currentRoute.scene ? { scene: currentRoute.scene } : {}),
          area: 'user_menu',
          element: 'low_balance_recharge',
          hook_id: 'insufficient_balance_gate',
          entry_id: entryIdRef.current,
          ...templateTrackingIds(),
        },
        { viewKey: 'user_menu_low_balance_recharge' },
      );
      if (result?.status === 'queued' || result?.status === 'duplicate') {
        v2ViewedRef.current = true;
        if (result.status === 'duplicate' && result.entryId && result.entryId !== entryIdRef.current) {
          entryIdRef.current = result.entryId;
          setEntryId(result.entryId);
        }
      }
    };
    if (typeof isTrackingV2Active !== 'function' || isTrackingV2Active()) {
      emitView();
      return;
    }
    return typeof onTrackingV2Activated === 'function' ? onTrackingV2Activated(emitView) : undefined;
  }, [isTeamNonOwner, routeCtx.page, routeCtx.scene, routeCtx.suppressed, trackingPage]);

  if (isTeamNonOwner) return null;

  const buildRechargeHref = (id: string, persistAuthContext = false) =>
    campaignRechargeUrl(productCampaignSource('header_pricing'), id, {
      hookId: 'user_menu_ultra_topup',
      studioId: 'account_menu',
      modality: 'all',
      placementId: ACCOUNT_MENU_ULTRA_TOPUP_PLACEMENT_ID,
      account,
      ...(persistAuthContext ? { persistAuthContext: true } : {}),
    });

  const fallbackHref = buildRechargeHref(entryId);

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = entryIdRef.current;
    const targetHref = buildRechargeHref(clickedId, true);
    event.currentTarget.href = targetHref;
    if (trackingPage) {
      trackV2ElementClicked({
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'user_menu',
        element: 'recharge',
        option_value: 'low_balance_recharge_ultra',
        nav_target: 'pricing',
        hook_id: 'insufficient_balance_gate',
        entry_id: clickedId,
        ...templateTrackingIds(),
      });
    }
    if (cloudWeb) {
      event.preventDefault();
      markExternalCheckoutPending('user_menu_ultra_topup', clickedId, { studioId: 'account_menu' });
      void openPlansDialogWith({
        hookId: 'user_menu_ultra_topup',
        entryId: clickedId,
        studioId: 'account_menu',
        modality: 'all',
        placementId: ACCOUNT_MENU_ULTRA_TOPUP_PLACEMENT_ID,
        billing: 'recharge',
      }).catch(() => {
        window.open(targetHref, '_blank', 'noopener,noreferrer');
      });
    }
  };

  return (
    <MenuItem
      className={styles.ultraTopUpItem}
      data-sidebar-upgrade-control="true"
      data-testid="account-ultra-topup"
      data-placement-id={ACCOUNT_MENU_ULTRA_TOPUP_PLACEMENT_ID}
      render={
        <a
          href={fallbackHref}
          {...pricingLinkTargetProps()}
          onClick={handleClick}
          onAuxClick={event => { if (event.button === 1) handleClick(event); }}
        />
      }
    >
      <span className={styles.yearEndRow}>
        <span className={styles.yearEndMain}>
          <RemixIcon name="coin-line" size={16} />
          <span className={styles.yearEndCopy}>
            <strong>{t('Top up balance')}</strong>
            <span>{t('Add credits to keep running without interruption')}</span>
          </span>
        </span>
        <RemixIcon name="arrow-right-up-line" size={14} />
      </span>
    </MenuItem>
  );
}

/** Account menu Year-End promo / E26 low-balance tiered upgrade card (D3, suppressed for Ultra & Team non-Owner). */
export function YearEndAccountMenuItem({
  plan,
  billingInterval,
  share,
  balance,
  trackingPage,
  onCheckout,
}: {
  plan?: string | null;
  billingInterval?: 'month' | 'year';
  share: number | null;
  balance?: string | null;
  trackingPage?: CreativePage;
  /** Arms the checkout-return refresh in the always-mounted account chrome: this row unmounts when the menu closes. */
  onCheckout?: (entryId: string) => void;
}) {
  const { locale, t } = useI18n();
  const campaign = useBlackFridayActive();
  const cloudWeb = useCloudWebMode();
  const { account } = useAccountSummary();
  const [entryId, setEntryId] = useState<string>(newCampaignEntryId);
  const entryIdRef = useRef(entryId);
  entryIdRef.current = entryId;
  const isTeamNonOwner = resolveWorkspaceBillingNotice(account).isTeamNonOwner;
  const balanceStatus = resolveHeaderBalanceStatus({
    balance: balance ?? null,
    quota: share !== null ? { remainingPercent: share * 100 } : undefined,
    plan,
  });
  const lowQuota = Boolean(balanceStatus?.low) || (share !== null && share <= LOW_QUOTA_THRESHOLD);
  const tierOffer = lowQuota
    ? resolveTierUpgradeOffer({
        state: 'signed-in',
        plan: plan ?? undefined,
        activeWorkspace: account?.activeWorkspace,
        workspaces: account?.workspaces,
      })
    : null;
  const shown = !isUltraPlanTier(plan) && !isTeamNonOwner && (campaign || lowQuota);
  const lowBalanceTargetTier = tierOffer?.targetPlan ?? 'plus';
  const placementId = lowQuota
    ? accountMenuLowQuotaPlacementId(lowBalanceTargetTier)
    : ACCOUNT_MENU_PROMO_PLACEMENT_ID;
  const checkoutHookId: EntitlementHookId = lowQuota ? 'user_menu_low_balance_upgrade' : 'header_pricing';
  const v2HookId = lowQuota ? 'insufficient_balance_gate' as const : 'pricing_cta' as const;
  const v2ClickOptionValue: V2OptionValue = lowQuota
    ? `low_balance_upgrade_${lowBalanceTargetTier}`
    : 'year_end_promo';
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  const routeCtxRef = useRef(routeCtx);
  routeCtxRef.current = routeCtx;
  const v2LowBalanceViewedKeyRef = useRef<string | null>(null);
  // Touchpoint 06: the row is rendered only while the account menu is open, so each opening is one exposure.
  const yearEnd = yearEndFields('ye_06', {
    account: { state: 'signed-in', plan: plan ?? undefined, billingInterval },
    campaign,
    ...(tierOffer ? { targetTier: tierOffer.targetPlan, targetInterval: 'year' as const } : {}),
  });
  const offerVariant = lowQuota ? { offer_variant: 'low_quota' as const } : {};
  const exposureVariant = tierOffer ? `low_quota_${tierOffer.targetPlan}` : (lowQuota ? 'low_quota' : 'promo');
  useYearEndExposure(
    shown && !routeCtx.suppressed && Boolean(trackingPage),
    yearEndExposureKey(yearEnd, exposureVariant),
    () => {
      if (!trackingPage) return;
      reportYearEndView(trackingPage, 'account_menu', 'upgrade', {
        ...yearEnd,
        hook_id: checkoutHookId,
        entry_id: entryIdRef.current,
        ...offerVariant,
      });
      if (!lowQuota) {
        reportYearEndViewV2('account_menu', routeCtx.page, entryIdRef.current, {}, templateTrackingIds());
      }
    },
  );
  useEffect(() => {
    if (!shown || !lowQuota || !trackingPage || routeCtx.suppressed) return;
    const dedupKey = `user_menu_low_balance_upgrade:${lowBalanceTargetTier}`;
    const emitLowBalanceView = () => {
      const currentRoute = routeCtxRef.current;
      if (currentRoute.suppressed || v2LowBalanceViewedKeyRef.current === dedupKey) return;
      if (typeof trackV2ElementViewedWithEntryId !== 'function') return;
      const result = trackV2ElementViewedWithEntryId(
        {
          page: currentRoute.page,
          ...(currentRoute.scene ? { scene: currentRoute.scene } : {}),
          area: 'user_menu',
          element: 'low_balance_upgrade',
          hook_id: 'insufficient_balance_gate',
          entry_id: entryIdRef.current,
          ...templateTrackingIds(),
        },
        { viewKey: dedupKey },
      );
      if (result?.status === 'queued' || result?.status === 'duplicate') {
        v2LowBalanceViewedKeyRef.current = dedupKey;
        if (result.status === 'duplicate' && result.entryId && result.entryId !== entryIdRef.current) {
          entryIdRef.current = result.entryId;
          setEntryId(result.entryId);
        }
      }
    };
    if (typeof isTrackingV2Active !== 'function' || isTrackingV2Active()) {
      emitLowBalanceView();
      return;
    }
    return typeof onTrackingV2Activated === 'function' ? onTrackingV2Activated(emitLowBalanceView) : undefined;
  }, [lowBalanceTargetTier, lowQuota, routeCtx.page, routeCtx.scene, routeCtx.suppressed, shown, trackingPage]);

  if (!shown) return null;
  const source = productCampaignSource('header_pricing');
  const resolveBinding = (targetAccount: HostedSubscriptionAccount | null) =>
    targetAccount?.state === 'signed-in'
      ? {
          requireAuth: true,
          expectedAppUserId: targetAccount.appUserId,
          expectedExternalWorkspaceId: targetAccount.activeWorkspace?.externalWorkspaceId,
        }
      : {};
  const buildUpgradeHref = (id: string, targetAccount: HostedSubscriptionAccount | null, persistAuthContext = false) => {
    const handoff = cloudWeb && !isDesktopApp() && targetAccount?.authMode !== 'dev';
    if (handoff) {
      return campaignPricingHref(locale, source, id, true, {
        ...resolveBinding(targetAccount),
        hookId: checkoutHookId,
        studioId: 'account_menu',
        placementId,
        ...(lowQuota ? { recommendedPlan: lowBalanceTargetTier, billingCycle: 'yearly' as const } : {}),
        ...(persistAuthContext ? { persistAuthContext: true } : {}),
      });
    }
    return campaignPricingUrl(locale, source, id, {
      hookId: checkoutHookId,
      studioId: 'account_menu',
      modality: 'all',
      placementId,
      ...(lowQuota ? { recommendedPlan: lowBalanceTargetTier, billingCycle: 'yearly' as const } : {}),
      account: targetAccount,
      ...(persistAuthContext ? { persistAuthContext: true } : {}),
    });
  };
  const resolvedAccount = (account as HostedSubscriptionAccount | null) ?? getHostedSubscriptionAccount();
  const href = buildUpgradeHref(entryId, resolvedAccount);
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = entryIdRef.current;
    const method = interactionMethod(event);
    const liveAccount = (account as HostedSubscriptionAccount | null) ?? getHostedSubscriptionAccount();
    // Cloud Web has no local account refresh: the hosted checkout return is followed through markExternalCheckoutPending.
    if (cloudWeb) markExternalCheckoutPending(checkoutHookId, clickedId, { studioId: 'account_menu' });
    else onCheckout?.(clickedId);
    if (trackingPage) {
      trackV2ElementClicked({
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'user_menu',
        element: 'upgrade',
        option_value: v2ClickOptionValue,
        nav_target: 'pricing',
        hook_id: v2HookId,
        entry_id: clickedId,
        ...templateTrackingIds(),
      });
    }
    event.currentTarget.href = buildUpgradeHref(clickedId, liveAccount, true);
    const report = (destination: UpgradeDestination) => {
      if (trackingPage) {
        reportYearEndClick(trackingPage, 'account_menu', 'open_pricing', {
          ...yearEnd,
          ...offerVariant,
          hook_id: checkoutHookId,
          entry_id: clickedId,
          destination,
          interaction_method: method,
        });
      }
    };
    if (cloudWeb) {
      report('landing_pricing');
    } else {
      routeUpgradeClick(event, source, clickedId, {
        context: {
          hookId: checkoutHookId,
          studioId: 'account_menu',
          modality: 'all',
          placementId,
          ...(lowQuota ? { recommendedPlan: lowBalanceTargetTier, billingCycle: 'yearly' as const } : {}),
        },
        report,
      });
    }
    if (typeof isTrackingV2Protocol !== 'function' || !isTrackingV2Protocol()) {
      window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
    }
  };

  const titleText = tierOffer
    ? t(tierOffer.lowQuotaTitleKey)
    : lowQuota
      ? t('Quota running low · Up to 60% off')
      : t('Year-End Sale');
  const subtitleText = tierOffer
    ? t(tierOffer.lowQuotaSubtitleKey)
    : t('10 flagships · up to 365d unlimited');

  return (
    <MenuItem
      className={styles.yearEndItem}
      data-sidebar-upgrade-control="true"
      data-low-quota={lowQuota ? 'true' : undefined}
      data-target-plan={tierOffer?.targetPlan}
      data-placement-id={placementId}
      data-testid="account-yearend-offer"
      render={
        <a
          href={href}
          {...pricingLinkTargetProps()}
          onClick={open}
          onAuxClick={event => { if (event.button === 1) open(event); }}
        />
      }
    >
      <span className={styles.yearEndCard}>
        <span className={styles.yearEndHead}>
          <span className={styles.yearEndTitle}>
            <RiFlashlightFill size={14} className={styles.yearEndIcon} />
            <strong>{titleText}</strong>
          </span>
          {campaign && <span className={styles.yearEndBadge}>{lowQuota ? t('60% off') : t('Up to 60% off')}</span>}
        </span>
        <span className={styles.yearEndSub}>{subtitleText}</span>
      </span>
    </MenuItem>
  );
}
