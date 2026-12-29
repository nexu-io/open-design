import { useCloudWebMode } from './entitlementModalBus';
import { isDesktopApp } from '../utils/platformHost';
import { useEffect, useState, type MouseEvent } from 'react';
import { useI18n } from '../i18n/I18n';
import { campaignPricingHref, newCampaignEntryId, pricingLinkTargetProps, productCampaignSource, useBlackFridayActive } from './campaignAttribution';
import { readActiveTemplateAttribution, templateTrackingIds, useCheckoutReturnRefresh } from './entitlementAttribution';
import type { CreativePage } from './exploreTracking';
import { trackMotion } from './tracking';
import { onTrackingV2Activated, trackV2ElementClicked } from './trackingV2';
import { mapCreativePageToV2Page } from '../router/routeRegistry';
import { useV2RouteContext } from '../router/V2RouteContext';
import { routeUpgradeClick, type UpgradeDestination } from './upgradeRouting';
import { useAccountSummary } from './AccountSettings';
import { getHostedSubscriptionAccount, type HostedSubscriptionAccount } from './accountOffer';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import { isMaxPlanTier, isUltraPlanTier } from './yearEndFlagships';
import { reportYearEndView, reportYearEndViewV2, useYearEndExposure, yearEndExposureKey, yearEndFields } from './yearEndTracking';
import styles from './PricingEntry.module.css';
import { RiFlashlightFill, RiFlashlightLine } from 'open-design-ui/icons';

export function PricingEntry({
  trackingPage,
  layout = 'header',
  inlineOffer = false,
  onCheckout,
}: {
  trackingPage: CreativePage;
  layout?: 'header' | 'sidebar';
  inlineOffer?: boolean;
  onCheckout?: (entryId: string) => void;
}) {
  const { locale, t } = useI18n();
  // Each click is its own Pricing entry: its id is on the link and on the click event, then replaced.
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const markCheckoutReturn = useCheckoutReturnRefresh(trackingPage, 'header_pricing', undefined, { enabled: !onCheckout });
  // Outside the campaign window (or on Ultra), the entry falls back to a neutral Pricing/Upgrade button without campaign badge.
  const campaign = useBlackFridayActive();
  const { account } = useAccountSummary();
  const cloudWeb = useCloudWebMode();
  const resolvedAccount = (account as HostedSubscriptionAccount | null) ?? getHostedSubscriptionAccount();
  const handoff = cloudWeb && !isDesktopApp() && resolvedAccount?.authMode !== 'dev';
  const signedIn = resolvedAccount?.state === 'signed-in';
  const isTeamNonOwner = account?.state === 'signed-in' && resolveWorkspaceBillingNotice(account).isTeamNonOwner;
  const activePlan = account?.state === 'signed-in' && !account.billingUnavailable ? account.plan : undefined;
  const isUltra = isUltraPlanTier(activePlan);
  const isMax = isMaxPlanTier(activePlan);
  const showCampaignOffer = campaign && !isUltra;
  const ultraTarget = showCampaignOffer && isMax
    ? {
        recommendedPlan: 'ultra' as const,
        billingCycle: (resolvedAccount?.billingInterval === 'month' ? 'monthly' : 'yearly') as 'monthly' | 'yearly',
      }
    : undefined;
  const resolveBinding = (targetAccount: HostedSubscriptionAccount | null) => ({
    ...(targetAccount?.state === 'signed-in'
      ? {
          requireAuth: true,
          expectedAppUserId: targetAccount.appUserId,
          expectedExternalWorkspaceId: targetAccount.activeWorkspace?.externalWorkspaceId,
        }
      : {}),
    ...ultraTarget,
  });
  const href = campaignPricingHref(locale, productCampaignSource('header_pricing'), entryId, handoff, resolveBinding(resolvedAccount));
  const label = t(showCampaignOffer && signedIn ? 'Upgrade' : 'Pricing');
  const floatingOffer = layout === 'header' && showCampaignOffer && !inlineOffer;
  const shortOffer = floatingOffer ? t('Up to 60% off') : null;
  const aria = showCampaignOffer
    ? (shortOffer || isMax
      ? `${isMax ? t('Upgrade to Ultra') : label} · ${shortOffer ?? t('Up to 60% Off')}`
      : t('{label} · Year-End up to 60% off', { label }))
    : label;
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  // Touchpoint 02. Max sees "Upgrade to Ultra"; other campaign states point at the annual plans in general.
  const yearEnd = yearEndFields('ye_02', { account, campaign: showCampaignOffer, ...(showCampaignOffer && isMax ? { targetTier: 'ultra' as const } : {}) });
  // Waits for the account read, so one mount reports one exposure with the viewer's plan (v1 and v2, one entry_id).
  // Keyed by entry: the entry a click rotates in is shown, so it is an exposure of its own.
  const afterExposure = useYearEndExposure(!routeCtx.suppressed && account !== null && !isTeamNonOwner, yearEndExposureKey(yearEnd, entryId), () => {
    reportYearEndView(trackingPage, 'header', 'pricing_entry', { ...yearEnd, hook_id: 'header_pricing', entry_id: entryId });
  });
  // Retry only the V2 impression if the tracking config arrives after the account.
  const accountReady = account !== null;
  useEffect(() => {
    if (routeCtx.suppressed || !accountReady || isTeamNonOwner) return;
    const report = () => reportYearEndViewV2(
      layout === 'sidebar' ? 'sidebar_card' : 'pricing_entry', routeCtx.page, entryId, {}, templateTrackingIds(),
    );
    if (report() === 'disabled') return onTrackingV2Activated(report);
  }, [accountReady, isTeamNonOwner, routeCtx.suppressed, routeCtx.page, routeCtx.scene, layout, entryId]);

  function open(event: MouseEvent<HTMLAnchorElement>) {
    const clickedEntryId = entryId;
    (onCheckout ?? markCheckoutReturn)(clickedEntryId);
    const interactionMethod = event.detail === 0 ? 'keyboard' as const : 'pointer' as const;
    trackV2ElementClicked({
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: layout === 'sidebar' ? 'sidebar' : 'header',
      element: 'pricing_entry',
      nav_target: 'pricing',
      hook_id: 'pricing_cta',
      entry_id: clickedEntryId,
      ...templateTrackingIds(),
    });
    const liveAccount = (account as HostedSubscriptionAccount | null) ?? getHostedSubscriptionAccount();
    const liveHandoff = cloudWeb && !isDesktopApp() && liveAccount?.authMode !== 'dev';
    // Stamp the click time on the address the browser is about to open, then replace the id for the next click.
    event.currentTarget.href = campaignPricingHref(locale, productCampaignSource('header_pricing'), clickedEntryId, liveHandoff, {
      ...resolveBinding(liveAccount),
      persistAuthContext: true,
    });
    const report = (destination: UpgradeDestination) => void trackMotion('ui_click', {
      page_name: trackingPage,
      area: 'header',
      element: 'open_pricing',
      ...yearEnd,
      hook_id: 'header_pricing',
      entry_id: clickedEntryId,
      destination,
      interaction_method: interactionMethod,
    });
    if (cloudWeb) report('landing_pricing');
    else routeUpgradeClick(event, productCampaignSource('header_pricing'), clickedEntryId, { context: { studioId: 'header', modality: 'all', ...readActiveTemplateAttribution() }, report });
    // Rotate once this entry's exposure is reported (it may still wait for the account read), so both carry one id.
    window.setTimeout(() => afterExposure(() => setEntryId(newCampaignEntryId())), 0);
  }

  if (isTeamNonOwner) return null;

  const triggerClass = floatingOffer ? `om-header-action ${styles.header}` : styles.trigger;

  return (
    <a
      className={layout === 'sidebar' ? `${styles.trigger} ${styles.sidebar}` : triggerClass}
      data-layout={layout}
      data-campaign={showCampaignOffer ? 'year-end' : 'standard'}
      href={href}
      {...pricingLinkTargetProps()}
      aria-label={aria}
      onClick={open}
      onAuxClick={event => { if (event.button === 1) open(event); }}
    >
      <span className={styles.icon} aria-hidden="true">
        {showCampaignOffer ? <RiFlashlightFill size={12} /> : <RiFlashlightLine size={12} />}
      </span>
      <span className={styles.label}>{label}</span>
      {showCampaignOffer ? (
        <span className={styles.badge} aria-hidden="true">
          <span className={styles.badgeText}>{shortOffer ?? t('60% off')}</span>
        </span>
      ) : null}
    </a>
  );
}
