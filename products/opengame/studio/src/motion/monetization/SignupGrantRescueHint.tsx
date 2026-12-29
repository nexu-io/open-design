import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { planMediaEntitlement } from '../../../../shared/account-plan';
import { activeSignupGrant, defaultSignupGrantImageModel } from '../../../../shared/signup-grant';
import { normalizeHookId } from '../../../../tracking/v2/contract';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { useV2RouteContext } from '../../router/V2RouteContext';
import { publicUrl } from '../../utils/publicBase';
import { useAccountSummary } from '../AccountSettings';
import { useOptionalWorkspaceChrome } from '../WorkspaceChromeContext';
import { newCampaignEntryId } from '../campaignAttribution';
import { templateTrackingIds } from '../entitlementAttribution';
import { reportEntitlementGateClick, reportEntitlementGateView } from '../pageTracking';
import { trackV2ElementClicked, trackV2ElementViewedWithEntryId } from '../trackingV2';
import { resolveWorkspaceBillingNotice } from './monetizationGateBus';
import styles from './SignupGrantRescueHint.module.css';

export interface SignupGrantRescueHintProps {
  studioId?: string;
  onNavigateFreeImage?: (modelId?: string | null) => void;
  className?: string;
}

/**
 * Secondary rescue link shown inside `/agent` balance/upgrade gates when a signed-in Free user
 * still has unused signup grant image credit, routing them directly to Design Image (`text-to-image`).
 */
export function SignupGrantRescueHint({
  studioId = 'super_agent',
  onNavigateFreeImage,
  className,
}: SignupGrantRescueHintProps) {
  const { t } = useI18n();
  const { account } = useAccountSummary({ eager: false });
  const chrome = useOptionalWorkspaceChrome();
  const routeCtx = useV2RouteContext({ page: 'chat' });
  const [entryId, setEntryId] = useState<string>(newCampaignEntryId);
  const entryIdRef = useRef(entryId);
  entryIdRef.current = entryId;
  const viewedRef = useRef(false);

  const billingNotice = resolveWorkspaceBillingNotice(account);
  const activeGrant = account?.state === 'signed-in'
    && !account.billingUnavailable
    && !billingNotice.isTeamNonOwner
    && planMediaEntitlement(account.plan) === 'not-included'
    ? activeSignupGrant(account.signupGrantUsage)
    : undefined;
  const eligible = Boolean(activeGrant && Number(activeGrant.balanceUsd) > 0);
  const v2HookId = normalizeHookId('balance_gate_grant_rescue') ?? 'insufficient_balance_gate';

  useEffect(() => {
    if (!eligible || routeCtx.suppressed || viewedRef.current) return;
    viewedRef.current = true;
    const v2Result = trackV2ElementViewedWithEntryId(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: 'activate_trial',
        hook_id: v2HookId,
        entry_id: entryIdRef.current,
        ...templateTrackingIds(),
      },
      { studio: studioId, viewKey: `balance_gate_grant_rescue:${entryIdRef.current}` },
    );
    const effectiveEntryId =
      v2Result?.status === 'duplicate' && v2Result.entryId ? v2Result.entryId : entryIdRef.current;
    if (effectiveEntryId !== entryIdRef.current) {
      entryIdRef.current = effectiveEntryId;
      setEntryId(effectiveEntryId);
    }
    reportEntitlementGateView('creative_studio', 'balance_gate_grant_rescue', {
      studio_id: studioId,
      modality: 'image',
      entry_id: effectiveEntryId,
    });
  }, [eligible, routeCtx.suppressed, routeCtx.page, routeCtx.scene, studioId, v2HookId]);

  if (!eligible || !activeGrant) return null;

  const amountVal = Number(activeGrant.balanceUsd);
  const amount = `$${Number.isFinite(amountVal) ? amountVal.toFixed(2) : activeGrant.balanceUsd}`;
  const defaultModel = defaultSignupGrantImageModel(activeGrant);
  const defaultModelId = defaultModel?.modelId ?? defaultModel?.publicModelId ?? null;

  function handleClick() {
    const clickedId = entryIdRef.current;
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: 'activate_trial',
        option_value: 'balance_gate_grant_rescue',
        hook_id: v2HookId,
        entry_id: clickedId,
        ...templateTrackingIds(),
      },
      { studio: studioId },
    );
    reportEntitlementGateClick('creative_studio', 'open_studio', 'balance_gate_grant_rescue', {
      studio_id: studioId,
      modality: 'image',
      entry_id: clickedId,
    });
    if (onNavigateFreeImage) {
      onNavigateFreeImage(defaultModelId);
    } else if (chrome?.openFreeImageStudio) {
      chrome.openFreeImageStudio(defaultModelId);
    } else if (typeof window !== 'undefined') {
      window.location.assign(publicUrl('/create/text-to-image'));
    }
  }

  return (
    <Button
      variant="plain"
      type="button"
      className={className ? `${styles.hint} ${className}` : styles.hint}
      data-testid="balance-gate-grant-rescue"
      onClick={handleClick}
    >
      <span className={styles.lead}>
        <RemixIcon name="sparkling-line" size={13} className={styles.icon} />
        <span>{t('You still have {amount} free AI image credit → Try free image', { amount })}</span>
      </span>
      <RemixIcon name="arrow-right-s-line" size={14} className={styles.icon} />
    </Button>
  );
}
