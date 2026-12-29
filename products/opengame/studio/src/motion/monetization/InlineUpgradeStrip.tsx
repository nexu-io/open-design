import { useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import type { MonetizationModality } from '../../../../shared/product-identity';
import type { AccountSummary } from '../../../../shared/provider-directory';
import type { EntitlementHookId } from '../../../../shared/entitlement-hooks';
import type { V2Area, V2Element, V2HookId, V2OptionValue, V2Page, V2PageScene, V2Studio } from '../../../../tracking/v2/enums.ts';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { useV2RouteContext } from '../../router/V2RouteContext';
import { isKnownCloudGuest } from '../../utils/cloudRuntime';
import { currentReturnToPath } from '../authRecoveryStore';
import { newCampaignEntryId, useBlackFridayActive } from '../campaignAttribution';
import type { CloudAccountSummary } from '../cloudAccountTypes';
import { templateTrackingIds } from '../entitlementAttribution';
import { hasEntitlementModalListeners, openEntitlementModal } from '../entitlementModalBus';
import type { CreativePage } from '../exploreTracking';
import { reportEntitlementGateClick, reportEntitlementGateView } from '../pageTracking';
import { isTrackingV2Protocol, trackV2ElementClicked } from '../trackingV2';
import { saveUpgradeIntent } from '../upgradeIntent';
import { normalizePlanTier } from '../yearEndFlagships';
import { openPlanGate, resolveWorkspaceBillingNotice } from './monetizationGateBus';
import { useV2MonetizationImpression } from './useV2Impression';
import './wave2Upsell.css';

export type UpsellAudience = 'guest' | 'free' | null;
export type UpgradeTargetTier = 'plus' | 'pro' | 'max';
export type TieredUpsellAudience = { audience: 'guest' | 'free'; targetTier: UpgradeTargetTier } | null;

/**
 * Resolves whether a user should see a Free/Go/Guest upgrade prompt.
 * Paid Plus/Pro/Max/Ultra accounts, Team non-Owner members, and billingUnavailable states always return null.
 */
export function resolveUpsellAudience(
  account: (AccountSummary | CloudAccountSummary) | null | undefined,
  options?: { allowGuest?: boolean },
): UpsellAudience {
  const allowGuest = options?.allowGuest ?? true;
  if (account?.state === 'signed-in') {
    if (account.billingUnavailable) return null;
    if (resolveWorkspaceBillingNotice(account as CloudAccountSummary).isTeamNonOwner) return null;
    const tier = normalizePlanTier(account.plan);
    return tier === 'free' || tier === 'go' ? 'free' : null;
  }
  if (!allowGuest) return null;
  if (account?.state === 'signed-out' || isKnownCloudGuest()) return 'guest';
  return null;
}

/**
 * Resolves the real tier-by-tier upgrade ladder for E21:
 * Guest/Free/Go -> Plus, Plus -> Pro, Pro -> Max; Max/Ultra/Team non-Owner/Enterprise/unknown -> hidden (fail-closed).
 */
export function resolveTieredUpsellAudience(
  account: (AccountSummary | CloudAccountSummary) | null | undefined,
  options?: { allowGuest?: boolean },
): TieredUpsellAudience {
  const allowGuest = options?.allowGuest ?? true;
  if (account?.state === 'signed-in') {
    if (account.billingUnavailable) return null;
    if (resolveWorkspaceBillingNotice(account as CloudAccountSummary).isTeamNonOwner) return null;
    const tier = normalizePlanTier(account.plan);
    if (tier === 'free' || tier === 'go') {
      return { audience: 'free', targetTier: 'plus' };
    }
    if (tier === 'plus') {
      return { audience: 'free', targetTier: 'pro' };
    }
    if (tier === 'pro') {
      return { audience: 'free', targetTier: 'max' };
    }
    return null;
  }
  if (!allowGuest) return null;
  if (account?.state === 'signed-out' || isKnownCloudGuest()) {
    return { audience: 'guest', targetTier: 'plus' };
  }
  return null;
}

export interface InlineUpgradeStripProps {
  testId: string;
  surface: 'wait' | 'returning';
  title: string;
  subtitle?: string;
  ctaLabel: string;
  audience: Exclude<UpsellAudience, null>;
  compact?: boolean;
  dismissible?: boolean;
  onDismiss?: () => void;
  pageName: CreativePage;
  v2Page: V2Page;
  v2Scene?: V2PageScene;
  v2Area: V2Area;
  v2ViewElement: V2Element;
  v2ClickOptionValue: V2OptionValue;
  v2DismissOptionValue: V2OptionValue;
  studioId: string;
  v2Studio: V2Studio;
  modality?: MonetizationModality;
  v2HookId: V2HookId;
  entitlementHookId: EntitlementHookId;
  placementId: string;
  viewKey: string;
  requiredPlan?: 'plus' | 'pro' | 'max';
  className?: string;
  onGuestAction?: (entryId: string) => void;
}

export function InlineUpgradeStrip({
  testId,
  surface,
  title,
  subtitle,
  ctaLabel,
  audience,
  compact = false,
  dismissible = false,
  onDismiss,
  pageName,
  v2Page,
  v2Scene,
  v2Area,
  v2ViewElement,
  v2ClickOptionValue,
  v2DismissOptionValue,
  studioId,
  v2Studio,
  modality = 'all',
  v2HookId,
  entitlementHookId,
  placementId,
  viewKey,
  requiredPlan = 'plus',
  className,
  onGuestAction,
}: InlineUpgradeStripProps) {
  const { t } = useI18n();
  const campaign = useBlackFridayActive();
  const routeCtx = useV2RouteContext({ page: v2Page, ...(v2Scene ? { scene: v2Scene } : {}) });
  const [entryId, setEntryId] = useState<string>(newCampaignEntryId);
  const entryIdRef = useRef(entryId);
  entryIdRef.current = entryId;

  useV2MonetizationImpression({
    enabled: !routeCtx.suppressed,
    dedupKey: `${viewKey}:${audience}`,
    page: routeCtx.page,
    scene: routeCtx.scene,
    area: v2Area,
    element: v2ViewElement,
    hookId: v2HookId,
    studio: v2Studio,
    viewKey,
    entryIdRef,
    onAdoptEntryId: setEntryId,
    onLegacyView: id => reportEntitlementGateView(pageName, entitlementHookId, {
      ...(studioId !== 'none' ? { studio_id: studioId } : {}),
      ...(modality !== 'all' ? { modality } : {}),
      entry_id: id,
    }),
  });

  const handleAction = () => {
    const clickedId = entryIdRef.current;
    reportEntitlementGateClick(pageName, audience === 'guest' ? 'start_sign_in' : 'open_pricing', entitlementHookId, {
      ...(studioId !== 'none' ? { studio_id: studioId } : {}),
      ...(modality !== 'all' ? { modality } : {}),
      entry_id: clickedId,
    });
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: v2Area,
        element: audience === 'guest' ? 'sign_in' : 'upgrade',
        option_value: v2ClickOptionValue,
        hook_id: v2HookId,
        entry_id: clickedId,
        ...templateTrackingIds(),
      },
      { studio: v2Studio },
    );

    if (audience === 'guest') {
      saveUpgradeIntent(
        {
          hookId: entitlementHookId,
          entryId: clickedId,
          studioId,
          modality,
          placementId,
          recommendedPlan: requiredPlan,
        },
        'upgrade_sign_in_retry',
      );
      if (onGuestAction) {
        onGuestAction(clickedId);
      } else if (hasEntitlementModalListeners()) {
        openEntitlementModal(
          {
            mode: 'guest',
            hookId: entitlementHookId,
            entryId: clickedId,
            signInClickTracked: true,
            preferPopup: true,
            returnTo: currentReturnToPath(),
            attribution: {
              ...(studioId !== 'none' ? { studioId } : {}),
              ...(modality !== 'all' ? { modality } : {}),
              placementId,
              gateReason: 'guest_signin',
            },
          },
          { signInClickReported: true },
        );
      } else {
        openPlanGate({
          pageName,
          studioId,
          modality,
          entryId: clickedId,
          hookId: entitlementHookId,
          placementId,
          requiredPlan,
          recommendedPlan: requiredPlan,
        });
      }
    } else {
      openPlanGate({
        pageName,
        studioId,
        modality,
        entryId: clickedId,
        hookId: entitlementHookId,
        placementId,
        requiredPlan,
        recommendedPlan: requiredPlan,
      });
    }

    if (typeof isTrackingV2Protocol !== 'function' || !isTrackingV2Protocol()) {
      setEntryId(newCampaignEntryId());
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
    onDismiss?.();
  };

  return (
    <div
      className={className ? `om-wave2-upsell-strip ${className}` : 'om-wave2-upsell-strip'}
      role="status"
      data-testid={testId}
      data-surface={surface}
      data-target-plan={requiredPlan}
      data-campaign={campaign ? 'year-end' : 'standard'}
      data-compact={compact ? 'true' : undefined}
      data-placement-id={placementId}
    >
      <div className="om-wave2-upsell-lead">
        <span className="om-wave2-upsell-icon" aria-hidden="true">
          <RemixIcon name={campaign ? 'flashlight-fill' : 'flashlight-line'} size={compact ? 13 : 14} />
        </span>
        <div className="om-wave2-upsell-copy">
          <div className="om-wave2-upsell-title-row">
            <strong className="om-wave2-upsell-title">{title}</strong>
            {campaign && (
              <span className="om-wave2-upsell-discount" aria-hidden="true">
                {t('60% off')}
              </span>
            )}
          </div>
          {subtitle && <span className="om-wave2-upsell-subtitle">{subtitle}</span>}
        </div>
      </div>
      <div className="om-wave2-upsell-actions">
        <Button size="sm" variant="plain" type="button" className="om-wave2-upsell-cta" onClick={handleAction}>
          {ctaLabel}
        </Button>
        {dismissible && onDismiss && (
          <IconButton
            size="sm"
            variant="plain"
            type="button"
            className="om-wave2-upsell-dismiss"
            aria-label={t('Dismiss')}
            onClick={handleDismiss}
            icon={<RemixIcon name="close-line" size={14} />}
          />
        )}
      </div>
    </div>
  );
}
