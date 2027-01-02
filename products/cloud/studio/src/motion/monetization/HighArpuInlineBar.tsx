import { useRef, useState, type MouseEvent } from 'react';
import { Button } from 'open-design-ui/button';
import type { EntitlementHookId as SharedEntitlementHookId } from '../../../../shared/entitlement-hooks';
import type { V2Area, V2Element, V2HookId, V2OptionValue, V2Page, V2Studio } from '../../../../tracking/v2/enums.ts';
import { useI18n } from '../../i18n/I18n';
import { RiCloseLine, RiFlashlightFill, RiFlashlightLine } from 'open-design-ui/icons';
import { useV2RouteContext } from '../../router/V2RouteContext';
import type { HostedSubscriptionAccount } from '../accountOffer';
import {
  campaignPricingUrl,
  newCampaignEntryId,
  pricingLinkTargetProps,
  productCampaignSource,
  useBlackFridayActive,
} from '../campaignAttribution';
import { templateTrackingIds, useCheckoutReturnRefresh } from '../entitlementAttribution';
import { markExternalCheckoutPending, useCloudWebMode } from '../entitlementModalBus';
import type { CreativePage } from '../exploreTracking';
import { reportEntitlementGateClick, reportEntitlementGateView } from '../pageTracking';
import { isTrackingV2Protocol, trackV2ElementClicked } from '../trackingV2';
import { openPlansDialogWith, routeUpgradeClick } from '../upgradeRouting';
import { useV2MonetizationImpression } from './useV2Impression';
import styles from './HighArpuUpsellBar.module.css';

export interface HighArpuInlineBarProps {
  testId: string;
  surface: 'deliverable' | 'account';
  ariaLabel: string;
  copy: string;
  ctaLabel: string;
  showCampaignDiscountBadge?: boolean;
  account: HostedSubscriptionAccount | null;
  accountKey: string;
  pageName: CreativePage;
  v2Page: V2Page;
  v2Area: V2Area;
  v2ViewElement: V2Element;
  v2ClickOptionValue: V2OptionValue;
  v2DismissOptionValue: V2OptionValue;
  v2HookId: V2HookId;
  v2Studio: V2Studio;
  studioId: string;
  v1HookId: SharedEntitlementHookId;
  v1IncludeStudio?: boolean;
  viewKey: string;
  placementId: string;
  recommendedPlan?: 'plus' | 'pro' | 'max' | 'ultra';
  billingCycle: 'monthly' | 'yearly';
  dataAttributes?: Record<string, string | undefined>;
  onDismiss: () => void;
}

/**
 * Shared inline monetization bar powering E25 (deliverable annual nudge) and E26 Placement A
 * (/settings/subscription tier upgrade). Aligns with #1936 direct-to-AMR-Plans routing on Cloud Web
 * while keeping attributed fallback URLs for desktop / non-cloud environments.
 */
export function HighArpuInlineBar({
  testId,
  surface,
  ariaLabel,
  copy,
  ctaLabel,
  showCampaignDiscountBadge = false,
  account,
  accountKey,
  pageName,
  v2Page,
  v2Area,
  v2ViewElement,
  v2ClickOptionValue,
  v2DismissOptionValue,
  v2HookId,
  v2Studio,
  studioId,
  v1HookId,
  v1IncludeStudio = false,
  viewKey,
  placementId,
  recommendedPlan,
  billingCycle,
  dataAttributes,
  onDismiss,
}: HighArpuInlineBarProps) {
  const { locale, t } = useI18n();
  const campaign = useBlackFridayActive();
  const cloudWeb = useCloudWebMode();

  const [entryId, setEntryId] = useState<string>(newCampaignEntryId);
  const entryIdRef = useRef(entryId);
  entryIdRef.current = entryId;

  const routeCtx = useV2RouteContext({ page: v2Page });

  const markCheckoutReturn = useCheckoutReturnRefresh(
    pageName,
    v1HookId,
    { studioId, modality: 'all' },
    { enabled: !cloudWeb },
  );

  useV2MonetizationImpression({
    enabled: !routeCtx.suppressed,
    dedupKey: `${accountKey}:${viewKey}`,
    page: routeCtx.page,
    scene: routeCtx.scene,
    area: v2Area,
    element: v2ViewElement,
    hookId: v2HookId,
    studio: v2Studio,
    viewKey,
    entryIdRef,
    onAdoptEntryId: setEntryId,
    onLegacyView: id => reportEntitlementGateView(pageName, v1HookId, {
      ...(v1IncludeStudio ? { studio_id: studioId } : {}),
      entry_id: id,
    }),
  });

  const source = productCampaignSource('header_pricing');
  const buildHref = (id: string, persistAuthContext = false) =>
    campaignPricingUrl(locale, source, id, {
      hookId: v1HookId,
      studioId,
      modality: 'all',
      placementId,
      ...(recommendedPlan ? { recommendedPlan } : {}),
      billingCycle,
      account,
      ...(persistAuthContext ? { persistAuthContext: true } : {}),
    });

  const href = buildHref(entryId);

  const handleUpgrade = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = entryIdRef.current;
    reportEntitlementGateClick(pageName, 'open_pricing', v1HookId, {
      ...(v1IncludeStudio ? { studio_id: studioId } : {}),
      entry_id: clickedId,
    });
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: v2Area,
        element: 'upgrade',
        option_value: v2ClickOptionValue,
        hook_id: v2HookId,
        nav_target: 'pricing',
        entry_id: clickedId,
        ...templateTrackingIds(),
      },
      { studio: v2Studio },
    );
    const fallbackUrl = buildHref(clickedId, cloudWeb);
    event.currentTarget.href = fallbackUrl;
    if (cloudWeb) {
      event.preventDefault();
      markExternalCheckoutPending(v1HookId, clickedId, { studioId });
      void openPlansDialogWith({
        hookId: v1HookId,
        entryId: clickedId,
        studioId,
        modality: 'all',
        placementId,
        billing: 'plan',
        ...(recommendedPlan ? { recommendedPlan } : {}),
        billingCycle,
      }).catch(() => {
        window.open(fallbackUrl, '_blank', 'noopener,noreferrer');
      });
    } else {
      markCheckoutReturn(clickedId);
      routeUpgradeClick(event, source, clickedId, {
        context: {
          hookId: v1HookId,
          studioId,
          modality: 'all',
          placementId,
          ...(recommendedPlan ? { recommendedPlan } : {}),
          billingCycle,
        },
        signedIn: true,
      });
    }
    if (!isTrackingV2Protocol()) {
      window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
    }
  };

  const handleDismiss = () => {
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: v2Area,
        element: 'dismiss',
        option_value: v2DismissOptionValue,
        hook_id: v2HookId,
        entry_id: entryIdRef.current,
        ...templateTrackingIds(),
      },
      { studio: v2Studio },
    );
    onDismiss();
  };

  return (
    <div
      className={styles.bar}
      role="status"
      aria-label={ariaLabel}
      data-testid={testId}
      data-surface={surface}
      data-campaign={campaign ? 'year-end' : 'standard'}
      data-placement-id={placementId}
      {...dataAttributes}
    >
      <div className={styles.lead}>
        <span className={styles.icon} aria-hidden="true">
          {campaign ? <RiFlashlightFill size={13} /> : <RiFlashlightLine size={13} />}
        </span>
        <div className={styles.copyGroup}>
          <p className={styles.copy}>{copy}</p>
          {showCampaignDiscountBadge && campaign && (
            <span className={styles.discount}>{t('Up to 60% off')}</span>
          )}
        </div>
      </div>
      <div className={styles.actions}>
        <a
          className={styles.cta}
          href={href}
          {...(cloudWeb ? { target: '_blank', rel: 'noopener noreferrer' } : pricingLinkTargetProps())}
          onClick={handleUpgrade}
          onAuxClick={event => {
            if (event.button === 1) handleUpgrade(event);
          }}
        >
          {ctaLabel}
        </a>
        <Button
          size="sm"
          variant="plain"
          type="button"
          className={styles.dismiss}
          aria-label={t('Dismiss')}
          onClick={handleDismiss}
          icon={<RiCloseLine size={14} />}
        />
      </div>
    </div>
  );
}
