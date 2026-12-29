import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useI18n } from '../../i18n/I18n';
import { useAccountSummary, type CloudAccountSummary } from '../AccountSettings';
import { getHostedSubscriptionAccount } from '../accountOffer';
import { useCloudDisklessMode } from '../../utils/cloudRuntime';
import { resolveWorkspaceBillingNotice } from './monetizationGateBus';
import {
  campaignPricingUrl,
  newCampaignEntryId,
  pricingLinkTargetProps,
  useBlackFridayActive,
} from '../campaignAttribution';
import { markExternalCheckoutPending, type EntitlementAttributionContext } from '../entitlementModalBus';
import { routeUpgradeClick, type UpgradeDestination } from '../upgradeRouting';
import { useCheckoutReturnRefresh } from '../entitlementAttribution';
import * as tracking from '../pageTracking';
import { send } from '../reporting';
import {
  isTrackingV2Active,
  isTrackingV2Protocol,
  onTrackingV2Activated,
  trackV2ElementClicked,
  trackV2ElementViewedWithEntryId,
} from '../trackingV2';
import { mapCreativePageToV2Page } from '../../router/routeRegistry';
import { useV2RouteContext } from '../../router/V2RouteContext';
import { yearEndFields } from '../yearEndTracking';
import styles from './StudioFreeGateCard.module.css';
import { RiFlashlightFill, RiFlashlightLine } from 'open-design-ui/icons';

const gameIdPattern = /^[A-Za-z0-9_.-]{1,128}$/;

export interface StudioFreeGateCardProps {
  pageName: 'creative_studio' | 'assets' | 'studio';
  studioId?: string;
  modality?: tracking.AttributionModality;
  gameId?: string;
  testId?: string;
  iconSize?: number;
  planRestricted?: boolean;
  cloudCheckout?: Pick<EntitlementAttributionContext, 'modality' | 'userPlan'>;
  /** Suppresses `element_viewed` when wrapped by an outer host that already tracks exposure. */
  suppressViewTracking?: boolean;
  entryId?: string;
  /** Kept optional for caller compatibility; pre-work inline bar surfaces a single direct upgrade action. */
  onManageSubscription?: () => void;
  /** Optional callback fired before navigating to pricing (e.g., to pin the targeted account model across upgrade return). */
  onUpgrade?: () => void;
}

/**
 * Proactive pre-generation inline upgrade bar rendered inside editors when a Free account enters a studio.
 * Follows Layer B campaign violet-gradient styling during promotions and falls back to borderless dark + brand-green CTA outside campaigns.
 */
export function StudioFreeGateCard({
  pageName,
  studioId,
  modality,
  gameId,
  planRestricted,
  testId = 'studio-free-gate',
  cloudCheckout,
  suppressViewTracking = false,
  entryId: externalEntryId,
  onUpgrade,
}: StudioFreeGateCardProps) {
  const { locale, t } = useI18n();
  const cloud = useCloudDisklessMode();
  const { account } = useAccountSummary({ eager: false });
  const isTeamNonOwner = resolveWorkspaceBillingNotice(account as CloudAccountSummary | null).isTeamNonOwner;
  const awaitingCloudAccount = cloud && !account && !getHostedSubscriptionAccount();
  const suppressImpressions = isTeamNonOwner || awaitingCloudAccount;
  const suppressImpressionsRef = useRef(suppressImpressions);
  suppressImpressionsRef.current = suppressImpressions;
  const campaign = useBlackFridayActive();
  const [entryId, setEntryId] = useState(() => externalEntryId ?? newCampaignEntryId());
  const entryIdRef = useRef(entryId);
  entryIdRef.current = entryId;
  useEffect(() => {
    if (externalEntryId && externalEntryId !== entryIdRef.current) {
      entryIdRef.current = externalEntryId;
      setEntryId(externalEntryId);
    }
  }, [externalEntryId]);
  const effectiveStudioId = studioId ?? (pageName === 'assets' ? 'assets' : 'unknown');
  const validGameId = gameId && gameIdPattern.test(gameId) ? gameId : undefined;
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(pageName) });
  const routeCtxRef = useRef(routeCtx);
  routeCtxRef.current = routeCtx;
  const markCheckoutReturn = useCheckoutReturnRefresh(pageName, 'studio_free_gate', {
    studioId: effectiveStudioId,
    ...(modality ? { modality } : {}),
    ...(validGameId ? { gameId: validGameId } : {}),
  }, { enabled: !cloudCheckout });
  const reportedRef = useRef(false);
  const v2ReportedRef = useRef(false);
  // Touchpoint 10: shown to Free accounts entering a Studio; the offer is Plus.
  const yearEnd = yearEndFields('ye_10', { campaign, targetTier: 'plus' });

  useEffect(() => {
    if (suppressImpressions || reportedRef.current) return;
    reportedRef.current = true;
    tracking.reportEntitlementGateView(pageName, 'studio_free_gate', {
      studio_id: effectiveStudioId,
      ...(modality ? { modality } : {}),
      ...(validGameId ? { game_id: validGameId } : {}),
      entry_id: entryIdRef.current,
      ...yearEnd,
    });
  }, [suppressImpressions, pageName, effectiveStudioId, modality, validGameId, campaign]);

  useEffect(() => {
    if (suppressImpressions || suppressViewTracking || routeCtx.suppressed || v2ReportedRef.current) return;
    const emitV2View = () => {
      const currentRoute = routeCtxRef.current;
      if (v2ReportedRef.current || currentRoute.suppressed) return;
      const result = trackV2ElementViewedWithEntryId(
        {
          page: currentRoute.page,
          ...(currentRoute.scene ? { scene: currentRoute.scene } : {}),
          area: 'entitlement_gate',
          element: 'gate',
          hook_id: 'free_limit_gate',
          entry_id: entryIdRef.current,
          ...(validGameId ? { work_id: validGameId } : {}),
        },
        {
          studio: effectiveStudioId,
          viewKey: `studio_free_gate_inline:${effectiveStudioId}`,
        },
      );
      if (result.status === 'queued' || result.status === 'duplicate') {
        v2ReportedRef.current = true;
        if (result.status === 'duplicate' && result.entryId && result.entryId !== entryIdRef.current) {
          entryIdRef.current = result.entryId;
          setEntryId(result.entryId);
        }
      }
    };
    if (isTrackingV2Active()) {
      emitV2View();
      return;
    }
    return onTrackingV2Activated(emitV2View);
  }, [suppressImpressions, suppressViewTracking, routeCtx.suppressed, routeCtx.page, routeCtx.scene, effectiveStudioId, validGameId]);

  if (awaitingCloudAccount) return null;
  if (isTeamNonOwner) {
    return planRestricted ? (
      <div className={styles.bar} role="status" data-testid={testId}>
        <p className={styles.copy}>{t('Only the workspace owner can upgrade the plan or manage billing.')}</p>
      </div>
    ) : null;
  }

  const liveAccount = (account as CloudAccountSummary | null) ?? getHostedSubscriptionAccount();
  const billingCycle = liveAccount?.billingInterval === 'month' ? 'monthly' : 'yearly';

  const upgrade = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = entryIdRef.current;
    onUpgrade?.();
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: 'upgrade',
        hook_id: 'free_limit_gate',
        entry_id: clickedId,
        ...(validGameId ? { work_id: validGameId } : {}),
      },
      { studio: effectiveStudioId },
    );
    const report = (destination: UpgradeDestination) => send('ui_click', {
      page_name: pageName,
      area: 'asset_create',
      element: 'open_pricing',
      hook_id: 'studio_free_gate',
      entry_id: clickedId,
      destination,
      ...yearEnd,
      studio_id: effectiveStudioId,
      ...(modality ? { modality } : {}),
      ...(validGameId ? { game_id: validGameId } : {}),
    });
    if (cloudCheckout) {
      event.currentTarget.href = campaignPricingUrl(locale, 'opengame_studio_free_gate', clickedId, {
        studioId: effectiveStudioId,
        modality: modality ?? 'all',
        recommendedPlan: 'plus',
        billingCycle,
        account: liveAccount,
        ...(validGameId ? { gameId: validGameId } : {}),
        persistAuthContext: true,
      });
      markExternalCheckoutPending('studio_free_gate', clickedId, { ...cloudCheckout, studioId: effectiveStudioId });
      report('landing_pricing');
    } else {
      markCheckoutReturn(clickedId);
      routeUpgradeClick(event, 'opengame_studio_free_gate', clickedId, {
        context: {
          studioId: effectiveStudioId,
          modality: modality ?? 'all',
          recommendedPlan: 'plus',
          billingCycle,
          ...(validGameId ? { gameId: validGameId } : {}),
        },
        report,
      });
    }
    if (!isTrackingV2Protocol()) {
      window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
    }
  };

  return (
    <div
      className={styles.bar}
      data-campaign={campaign ? 'year-end' : 'standard'}
      role="status"
      data-testid={testId}
    >
      <div className={styles.lead}>
        <span className={styles.icon} aria-hidden="true">
          {campaign ? <RiFlashlightFill size={13} /> : <RiFlashlightLine size={13} />}
        </span>
        <p className={styles.copy}>
          {planRestricted ? t('Available with Plus or higher') : campaign
            ? t('Unlock AI creation with Plus · 10 flagships unlimited up to 365 days')
            : studioId === 'cinema' && modality === 'video'
              ? t('Upgrade to Plus to unlock hosted image, video & audio generation')
              : t('Unlock AI image, audio & 3D generation with Plus')}
        </p>
        {campaign && (
          <span className={styles.discount} aria-hidden="true" lang="en">
            -60%
          </span>
        )}
      </div>
      <div className={styles.actions}>
        <a
          className={styles.cta}
          href={campaignPricingUrl(locale, 'opengame_studio_free_gate', entryId, {
            studioId: effectiveStudioId,
            modality: modality ?? 'all',
            recommendedPlan: 'plus',
            billingCycle,
            account: liveAccount,
            ...(validGameId ? { gameId: validGameId } : {}),
          })}
          {...(cloudCheckout ? { target: '_blank', rel: 'noopener noreferrer' } : pricingLinkTargetProps())}
          onAuxClick={event => { if (event.button === 1) upgrade(event); }}
          onClick={upgrade}
        >
          {campaign ? t('Upgrade now') : t('Upgrade to Plus')}
        </a>
      </div>
    </div>
  );
}
