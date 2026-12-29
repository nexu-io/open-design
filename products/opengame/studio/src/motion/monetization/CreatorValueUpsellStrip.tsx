import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { planMediaEntitlement } from '../../../../shared/account-plan';
import type { AccountSummary } from '../../../../shared/provider-directory';
import { activeSignupGrant } from '../../../../shared/signup-grant';
import { normalizeHookId } from '../../../../tracking/v2/contract';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { mapCreativePageToV2Page } from '../../router/routeRegistry';
import { useV2RouteContext } from '../../router/V2RouteContext';
import { safeLocalStorage } from '../../utils/safeStorage';
import { useAccountSummary } from '../AccountSettings';
import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch, subscribePrivateStorageInvalidation } from '../swrCache';
import { newCampaignEntryId } from '../campaignAttribution';
import { templateTrackingIds } from '../entitlementAttribution';
import { reportEntitlementGateClick, reportEntitlementGateView } from '../pageTracking';
import { isTrackingV2Protocol, trackV2ElementClicked, trackV2ElementViewedWithEntryId } from '../trackingV2';
import { openPlanGate, resolveWorkspaceBillingNotice } from './monetizationGateBus';
import styles from './CreatorValueUpsellStrip.module.css';

export interface CreatorValueUpsellStripProps {
  studioId?: 'game' | 'design' | 'motion';
  pageName?: Parameters<typeof reportEntitlementGateView>[0];
  className?: string;
}

const HOOK_ID = 'my_works_deliverable_upgrade' as const;
const DISMISSED_KEY_PREFIX = 'creator-my-works-upsell-dismissed-v1:';
const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const dismissedUntilInMemory = new Map<string, number>();
const dismissalListeners = new Set<() => void>();

subscribePrivateStorageInvalidation(() => {
  dismissedUntilInMemory.clear();
  for (const listener of dismissalListeners) listener();
});

function accountKeyFor(account?: AccountSummary | null): string {
  if (!account || account.state !== 'signed-in') return 'anonymous';
  const appUserId = (account as AccountSummary & { appUserId?: string | null }).appUserId?.trim();
  return appUserId || account.user?.email?.trim().toLowerCase() || account.user?.name?.trim().toLowerCase() || 'signed-in';
}

function readMyWorksDismissed(accountKey: string): boolean {
  const now = Date.now();
  const inMemUntil = dismissedUntilInMemory.get(accountKey) ?? 0;
  if (inMemUntil > now) return true;
  try {
    const raw = safeLocalStorage()?.getItem(`${DISMISSED_KEY_PREFIX}${accountKey}`);
    const until = raw ? Number(raw) : 0;
    return Number.isFinite(until) && until > now;
  } catch {
    // fail-open: show creator upsell strip when localStorage is unavailable
    return false;
  }
}

function writeMyWorksDismissed(accountKey: string): void {
  const until = Date.now() + DISMISS_TTL_MS;
  dismissedUntilInMemory.set(accountKey, until);
  try {
    safeLocalStorage()?.setItem(`${DISMISSED_KEY_PREFIX}${accountKey}`, String(until));
  } catch {
    // fail-open: keep in-memory dismissal when localStorage is unavailable
  }
  for (const listener of dismissalListeners) listener();
}

/** Test hook: clear per-account My Works creator upsell dismissal state. */
export function resetCreatorValueUpsellDismissal(): void {
  dismissedUntilInMemory.clear();
  try {
    const storage = safeLocalStorage();
    if (storage) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && key.startsWith(DISMISSED_KEY_PREFIX)) keysToRemove.push(key);
      }
      for (const key of keysToRemove) storage.removeItem(key);
    }
  } catch {
    // fail-open: ignore storage cleanup failures in restricted environments
  }
  for (const listener of dismissalListeners) listener();
}

/**
 * Non-blocking inline Plus creator bar shown inside the Motion "All projects" modal (`ProjectArchives`)
 * for signed-in Free/Go creators who have ≥1 project and no unused `$0.1` signup grant remaining.
 */
export function CreatorValueUpsellStrip({
  studioId = 'motion',
  pageName = 'projects',
  className,
}: CreatorValueUpsellStripProps) {
  const { t } = useI18n();
  const { account } = useAccountSummary({ eager: false });
  const accountKey = accountKeyFor(account);
  const storageEpoch = getPrivateStorageEpoch();
  const [dismissed, setDismissed] = useState(() => readMyWorksDismissed(accountKey));
  const [entryId, setEntryId] = useState<string>(newCampaignEntryId);
  const entryIdRef = useRef(entryId);
  entryIdRef.current = entryId;
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(pageName) });
  const viewedSigRef = useRef<string | null>(null);

  useEffect(() => {
    const sync = () => setDismissed(readMyWorksDismissed(accountKey));
    sync();
    dismissalListeners.add(sync);
    return () => {
      dismissalListeners.delete(sync);
    };
  }, [accountKey]);

  const activeGrant = account?.state === 'signed-in' ? activeSignupGrant(account.signupGrantUsage) : undefined;
  const hasActiveSignupGrant = Boolean(activeGrant && Number(activeGrant.balanceUsd) > 0);
  const billingNotice = resolveWorkspaceBillingNotice(account);

  const eligible = Boolean(
    !dismissed
      && !hasActiveSignupGrant
      && !billingNotice.isTeamNonOwner
      && account?.state === 'signed-in'
      && !account.billingUnavailable
      && planMediaEntitlement(account.plan) === 'not-included',
  );

  const v2HookId = normalizeHookId(HOOK_ID) ?? 'artifact_upgrade';

  useEffect(() => {
    if (!eligible || routeCtx.suppressed) return;
    const sig = `${studioId}:${accountKey}`;
    if (viewedSigRef.current === sig) return;
    viewedSigRef.current = sig;
    const v2Result = trackV2ElementViewedWithEntryId(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: HOOK_ID,
        hook_id: v2HookId,
        entry_id: entryIdRef.current,
        ...templateTrackingIds(),
      },
      { studio: studioId, viewKey: `${HOOK_ID}:${studioId}` },
    );
    const effectiveEntryId =
      v2Result?.status === 'duplicate' && v2Result.entryId ? v2Result.entryId : entryIdRef.current;
    if (effectiveEntryId !== entryIdRef.current) {
      entryIdRef.current = effectiveEntryId;
      setEntryId(effectiveEntryId);
    }
    reportEntitlementGateView(pageName, HOOK_ID, {
      studio_id: studioId,
      modality: 'all',
      entry_id: effectiveEntryId,
    });
  }, [
    eligible,
    routeCtx.suppressed,
    routeCtx.page,
    routeCtx.scene,
    studioId,
    accountKey,
    pageName,
    v2HookId,
  ]);

  if (!eligible) return null;

  function handleUpgrade() {
    const clickedId = entryIdRef.current;
    reportEntitlementGateClick(pageName, 'open_pricing', HOOK_ID, {
      studio_id: studioId,
      modality: 'all',
      entry_id: clickedId,
    });
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: 'upgrade',
        option_value: HOOK_ID,
        hook_id: v2HookId,
        entry_id: clickedId,
        ...templateTrackingIds(),
      },
      { studio: studioId },
    );
    openPlanGate({
      pageName,
      studioId,
      modality: 'all',
      entryId: clickedId,
      hookId: HOOK_ID,
      subGate: 'my_works_deliverable',
      requiredPlan: 'plus',
      recommendedPlan: 'plus',
    });
    if (typeof isTrackingV2Protocol !== 'function' || !isTrackingV2Protocol()) {
      setEntryId(newCampaignEntryId());
    }
  }

  function handleDismiss() {
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: 'dismiss',
        option_value: HOOK_ID,
        hook_id: v2HookId,
        entry_id: entryIdRef.current,
        ...templateTrackingIds(),
      },
      { studio: studioId },
    );
    if (isCurrentPrivateStorageEpoch(storageEpoch)) writeMyWorksDismissed(accountKey);
  }

  return (
    <div
      className={className ? `${styles.creatorBar} ${className}` : styles.creatorBar}
      role="status"
      data-testid="creator-upsell-my-works"
    >
      <div className={styles.creatorCopy}>
        <RemixIcon name="sparkling-line" size={15} className={styles.icon} />
        <span>{t('Upgrade to Plus for hosted AI image, video & audio')}</span>
      </div>
      <div className={styles.creatorActions}>
        <Button size="sm" variant="primary" type="button" onClick={handleUpgrade}>
          {t('Upgrade to Plus')}
        </Button>
        <IconButton
          size="sm"
          variant="plain"
          type="button"
          className={styles.dismissBtn}
          aria-label={t('Dismiss')}
          onClick={handleDismiss}
          icon={<RemixIcon name="close-line" size={14} />}
        />
      </div>
    </div>
  );
}
