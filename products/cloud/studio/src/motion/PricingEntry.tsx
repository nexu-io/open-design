import { readUpgradeOffer, upgradeBillingCycle } from './upgradeReadiness';
import { useCloudWebMode } from './entitlementModalBus';
import { isDesktopApp } from '../utils/platformHost';
import { useEffect, useState, type MouseEvent } from 'react';
import { useI18n } from '../i18n/I18n';
import { campaignPricingHref, hostedPricingBinding, newCampaignEntryId, pricingLinkTargetProps, productCampaignSource, useBlackFridayActive } from './campaignAttribution';
import { readActiveTemplateAttribution, templateTrackingIds, useCheckoutReturnRefresh } from './entitlementAttribution';
import type { CreativePage } from './exploreTracking';
import { trackMotion } from './tracking';
import { onTrackingV2Activated, trackV2ElementClicked } from './trackingV2';
import { mapCreativePageToV2Page } from '../router/routeRegistry';
import { useV2RouteContext } from '../router/V2RouteContext';
import { routeUpgradeClick, type UpgradeDestination } from './upgradeRouting';
import { useAccountSummary } from './AccountSettings';
import { isMaxPlanTier, isUltraPlanTier } from './yearEndFlagships';
import { reportYearEndView, reportYearEndViewV2, useYearEndExposure, yearEndExposureKey, yearEndFields } from './yearEndTracking';
import styles from './PricingEntry.module.css';
import { RiFlashlightFill, RiFlashlightLine } from 'open-design-ui/icons';

export function PricingEntry({
  trackingPage,
  layout = 'header',
  onCheckout,
}: {
  trackingPage: CreativePage;
  layout?: 'header' | 'sidebar';
  onCheckout?: (entryId: string) => void;
}) {
  const { locale, t } = useI18n();
  // Each click is its own Pricing entry: its id is on the link and on the click event, then replaced.
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const markCheckoutReturn = useCheckoutReturnRefresh(trackingPage, 'header_pricing', undefined, { enabled: !onCheckout });
  // Outside the campaign window (or on Ultra), the entry falls back to a neutral Pricing/Upgrade button without campaign badge.
  const campaign = useBlackFridayActive();
  const { account: summary } = useAccountSummary();
  const cloudWeb = useCloudWebMode();
  const hosted = cloudWeb && !isDesktopApp();
  function readEntry() {
    const { account, readiness, billingNotice } = readUpgradeOffer(summary, hosted);
    const signedIn = account?.state === 'signed-in';
    const hidden = readiness === 'pending' || (signedIn && billingNotice.isTeamNonOwner);
    const activePlan = signedIn && readiness === 'ready' ? account.plan : undefined;
    const showCampaignOffer = campaign && readiness === 'ready' && !isUltraPlanTier(activePlan);
    const isMax = isMaxPlanTier(activePlan);
    const selection = showCampaignOffer && isMax
      ? { recommendedPlan: 'ultra' as const, billingCycle: upgradeBillingCycle(account) }
      : {};
    const pricingHref = (persistAuthContext: boolean) => campaignPricingHref(
      locale, productCampaignSource('header_pricing'), entryId, hosted && account?.authMode !== 'dev',
      { ...hostedPricingBinding(account), ...selection, campaign: showCampaignOffer, neutral: readiness !== 'ready', persistAuthContext },
    );
    return { account, readiness, signedIn, hidden, isMax, showCampaignOffer, pricingHref, selection };
  }
  const { account, readiness, signedIn, hidden, isMax, showCampaignOffer, pricingHref } = readEntry();
  const label = readiness === 'reauth' ? t('Sign in again')
    : readiness === 'generic' ? t('View plans')
    : t(showCampaignOffer && signedIn ? 'Upgrade' : 'Pricing');
  const aria = showCampaignOffer
    ? (isMax
      ? `${t('Upgrade to Ultra')} · ${t('Up to 60% Off')}`
      : t('{label} · Year-End up to 60% off', { label }))
    : label;
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  // Touchpoint 02. Max sees "Upgrade to Ultra"; other campaign states point at the annual plans in general.
  const yearEnd = yearEndFields('ye_02', { account, campaign: showCampaignOffer, ...(showCampaignOffer && isMax ? { targetTier: 'ultra' as const } : {}) });
  // Waits for the account read, so one mount reports one exposure with the viewer's plan (v1 and v2, one entry_id).
  // Keyed by entry: the entry a click rotates in is shown, so it is an exposure of its own.
  const afterExposure = useYearEndExposure(!routeCtx.suppressed && !hidden, yearEndExposureKey(yearEnd, `${readiness}|${entryId}`), () => {
    reportYearEndView(trackingPage, 'header', 'pricing_entry', { ...yearEnd, hook_id: 'header_pricing', entry_id: entryId });
  });
  // Retry only the V2 impression if the tracking config arrives after the account.
  useEffect(() => {
    if (routeCtx.suppressed || hidden) return;
    const report = () => reportYearEndViewV2(
      layout === 'sidebar' ? 'sidebar_card' : 'pricing_entry', routeCtx.page, entryId, {}, templateTrackingIds(),
    );
    if (report() === 'disabled') return onTrackingV2Activated(report);
  }, [hidden, readiness, routeCtx.suppressed, routeCtx.page, routeCtx.scene, layout, entryId]);

  function open(event: MouseEvent<HTMLAnchorElement>) {
    const live = readEntry();
    if (live.hidden) {
      event.preventDefault();
      return;
    }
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
    event.currentTarget.href = live.pricingHref(true);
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
    else routeUpgradeClick(event, productCampaignSource('header_pricing'), clickedEntryId, {
      signedIn: live.readiness === 'reauth' ? false : undefined,
      context: { studioId: 'header', modality: 'all', ...readActiveTemplateAttribution(), ...live.selection },
      report,
    });
    // Rotate once this entry's exposure is reported, so both carry one id.
    window.setTimeout(() => afterExposure(() => setEntryId(newCampaignEntryId())), 0);
  }

  if (hidden) return null;

  return (
    <a
      className={layout === 'sidebar' ? `${styles.trigger} ${styles.sidebar}` : styles.trigger}
      data-layout={layout}
      data-campaign={showCampaignOffer ? 'year-end' : 'standard'}
      href={pricingHref(false)}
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
          <span className={styles.badgeText}>{t('60% off')}</span>
        </span>
      ) : null}
    </a>
  );
}
