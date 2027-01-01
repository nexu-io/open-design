import './signupGrant.css';
import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { planMediaEntitlement } from '../../../shared/account-plan';
import { activeSignupGrant, defaultSignupGrantImageModel, type SignupGrantUsage } from '../../../shared/signup-grant';
import { normalizeHookId } from '../../../tracking/v2/contract';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { mapCreativePageToV2Page } from '../router/routeRegistry';
import { useV2RouteContext } from '../router/V2RouteContext';
import { safeLocalStorage } from '../utils/safeStorage';
import { publicUrl } from '../utils/publicBase';
import { useAccountSummary, type CloudAccountSummary } from './AccountSettings';
import { startSignupGrantLogin } from './accountLogin';
import { templateTrackingIds } from './entitlementAttribution';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import { reportEntitlementGateClick, reportEntitlementGateView } from './pageTracking';
import { newTrackingId } from './reporting';
import { signupImageFamilies } from './signupImageFamilies';
import { subscribePrivateStorageInvalidation } from './swrCache';
import { trackV2ElementClicked, trackV2ElementViewedWithEntryId } from './trackingV2';
import { useSignupGrantOffer } from './useSignupGrantOffer';
import styles from './SidebarLoginBonusCard.module.css';
import { RiArrowRightLine } from 'open-design-ui/icons';

const ACTIVE_CARD_DISMISSED_UNTIL_KEY = 'signup-grant-active-card-dismissed-until';
const ACTIVE_CARD_DISMISS_TTL_MS = 24 * 60 * 60 * 1000;
let activeDismissedUntilMemory = 0;
const activeCardDismissalListeners = new Set<() => void>();

function notifyActiveCardDismissalListeners(): void {
  for (const listener of activeCardDismissalListeners) listener();
}

subscribePrivateStorageInvalidation(() => {
  activeDismissedUntilMemory = 0;
  notifyActiveCardDismissalListeners();
});

function readActiveCardDismissed(): boolean {
  const now = Date.now();
  if (activeDismissedUntilMemory > now) return true;
  try {
    const raw = safeLocalStorage()?.getItem(ACTIVE_CARD_DISMISSED_UNTIL_KEY);
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) && parsed > now;
  } catch {
    // fail-open: show the free trial card when storage is unavailable
    return false;
  }
}

function writeActiveCardDismissed(): void {
  const until = Date.now() + ACTIVE_CARD_DISMISS_TTL_MS;
  activeDismissedUntilMemory = until;
  try {
    safeLocalStorage()?.setItem(ACTIVE_CARD_DISMISSED_UNTIL_KEY, String(until));
  } catch {
    // fail-open: keep in-memory dismissal when localStorage is unavailable
  }
  notifyActiveCardDismissalListeners();
}

/** Test hook: clear post-login signup grant activation card dismissal state. */
export function resetSignupGrantActiveCardDismissal(): void {
  activeDismissedUntilMemory = 0;
  try {
    safeLocalStorage()?.removeItem(ACTIVE_CARD_DISMISSED_UNTIL_KEY);
  } catch {
    // fail-open: ignore storage cleanup errors in restricted environments
  }
  notifyActiveCardDismissalListeners();
}

function useSignupGrantActiveCardDismissed(): boolean {
  const [dismissed, setDismissed] = useState(readActiveCardDismissed);
  useEffect(() => {
    const sync = () => setDismissed(readActiveCardDismissed());
    sync();
    activeCardDismissalListeners.add(sync);
    return () => {
      activeCardDismissalListeners.delete(sync);
    };
  }, []);
  return dismissed;
}

/** Returns the active, spendable signup grant for signed-in Free/Go accounts, or undefined. */
function isActiveSignupGrantEligible(account?: CloudAccountSummary | null): SignupGrantUsage | undefined {
  if (
    account?.state === 'signed-in'
    && !account.billingUnavailable
    && !resolveWorkspaceBillingNotice(account).isTeamNonOwner
    && planMediaEntitlement(account.plan) === 'not-included'
  ) {
    const grant = activeSignupGrant(account.signupGrantUsage);
    if (grant && Number(grant.balanceUsd) > 0) return grant;
  }
  return undefined;
}

/**
 * Reactive single source of truth for whether the post-login `$0.1` signup grant sidebar card
 * is currently active. Used by both `SidebarLoginBonusCard` and `SidebarUpgradeCard` to guarantee
 * zero card stacking in `AppSidebar` and instant restoration after dismissal or exhaustion.
 */
export function useIsActiveSignupGrantCardVisible(
  account: CloudAccountSummary | null | undefined,
  suppressed = false,
): boolean {
  const dismissed = useSignupGrantActiveCardDismissed();
  const routeCtx = useV2RouteContext();
  const isTextToImageScene = routeCtx.page === 'studio' && routeCtx.scene === 'image';
  return Boolean(!suppressed && !dismissed && !isTextToImageScene && isActiveSignupGrantEligible(account));
}

function formatGrantUsd(balanceUsd: string): string {
  const value = Number(balanceUsd);
  return Number.isFinite(value) ? value.toFixed(2) : balanceUsd;
}

function formatGrantExpiry(
  expiresAt: string | null | undefined,
  t: ReturnType<typeof useI18n>['t'],
): string | null {
  if (!expiresAt) return null;
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed)) return null;
  const diffMs = parsed - Date.now();
  if (diffMs <= 0) return null;
  if (diffMs >= 24 * 60 * 60 * 1000) {
    const days = Math.ceil(diffMs / 86_400_000);
    return t('{days}d left', { days });
  }
  const hours = Math.max(1, Math.ceil(diffMs / 3_600_000));
  return t('{hours}h left', { hours });
}

export function SidebarLoginBonusCard({
  guest,
  oneTapSettled,
  suppressed = false,
  page,
  onActivateFreeImage,
}: {
  guest: boolean;
  oneTapSettled: boolean;
  suppressed?: boolean;
  page: Parameters<typeof reportEntitlementGateView>[0];
  onActivateFreeImage?: (modelId?: string | null) => void;
}) {
  const { t } = useI18n();
  const offer = useSignupGrantOffer(guest);
  const { account } = useAccountSummary({ eager: false });
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(page) });
  const [guestEntryId, setGuestEntryId] = useState<string>(newTrackingId);
  const guestEntryIdRef = useRef(guestEntryId);
  guestEntryIdRef.current = guestEntryId;
  const guestViewedKeyRef = useRef<string | null>(null);
  const [activeEntryId, setActiveEntryId] = useState<string>(newTrackingId);
  const activeEntryIdRef = useRef(activeEntryId);
  activeEntryIdRef.current = activeEntryId;
  const activeViewedRef = useRef(false);

  const showGuestCard = !suppressed && guest && oneTapSettled && Boolean(defaultSignupGrantImageModel(offer));
  const activeGrant = !guest ? isActiveSignupGrantEligible(account) : undefined;
  const showActiveCard = useIsActiveSignupGrantCardVisible(
    guest ? undefined : account,
    suppressed || showGuestCard,
  );

  useEffect(() => {
    if (!showGuestCard || routeCtx.suppressed) {
      guestViewedKeyRef.current = null;
      return;
    }
    const viewKey = `explore_grant_float_card:${page}`;
    if (guestViewedKeyRef.current === viewKey) return;
    guestViewedKeyRef.current = viewKey;
    const v2Result = trackV2ElementViewedWithEntryId(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: 'sign_in',
        hook_id: normalizeHookId('explore_grant_float_card') ?? 'onboarding_signin',
        entry_id: guestEntryIdRef.current,
        ...templateTrackingIds(),
      },
      { viewKey },
    );
    const effectiveEntryId =
      v2Result?.status === 'duplicate' && v2Result.entryId ? v2Result.entryId : guestEntryIdRef.current;
    if (effectiveEntryId !== guestEntryIdRef.current) {
      guestEntryIdRef.current = effectiveEntryId;
      setGuestEntryId(effectiveEntryId);
    }
    reportEntitlementGateView(page, 'explore_grant_float_card', { entry_id: effectiveEntryId });
  }, [showGuestCard, routeCtx.suppressed, routeCtx.page, routeCtx.scene, page]);

  useEffect(() => {
    if (!showActiveCard || routeCtx.suppressed || activeViewedRef.current) return;
    activeViewedRef.current = true;
    const v2Result = trackV2ElementViewedWithEntryId(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: 'activate_trial',
        hook_id: normalizeHookId('sidebar_grant_activate_card') ?? 'free_limit_gate',
        entry_id: activeEntryIdRef.current,
        ...templateTrackingIds(),
      },
      { studio: 'design', viewKey: `sidebar_grant_activate_card:${activeEntryIdRef.current}` },
    );
    const effectiveEntryId =
      v2Result?.status === 'duplicate' && v2Result.entryId ? v2Result.entryId : activeEntryIdRef.current;
    if (effectiveEntryId !== activeEntryIdRef.current) {
      activeEntryIdRef.current = effectiveEntryId;
      setActiveEntryId(effectiveEntryId);
    }
    reportEntitlementGateView(page, 'sidebar_grant_activate_card', {
      studio_id: 'design',
      modality: 'image',
      entry_id: effectiveEntryId,
    });
  }, [showActiveCard, routeCtx.suppressed, routeCtx.page, routeCtx.scene, page]);

  if (showGuestCard) {
    const families = signupImageFamilies(offer);
    const handleGuestSignIn = () => {
      const clickedId = guestEntryIdRef.current;
      trackV2ElementClicked({
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: 'sign_in',
        option_value: 'explore_grant_float_card',
        hook_id: normalizeHookId('explore_grant_float_card') ?? 'onboarding_signin',
        entry_id: clickedId,
        ...templateTrackingIds(),
      });
      void startSignupGrantLogin('explore_grant_float_card', page, clickedId);
    };
    return (
      <section className={styles.card} aria-label={t('Sign in for ~5 free images')} data-testid="sidebar-login-bonus-card">
        <div className={styles.body}>
          <h3 className={styles.title}>{t('Sign in for ~5 free images')}</h3>
          {families && <p className={styles.subtitle}>{t('Supports {models}', { models: families })}</p>}
        </div>
        <Button
          variant="plain"
          type="button"
          className={styles.cta}
          data-sidebar-upgrade-control="true"
          onClick={handleGuestSignIn}
        >
          <span>{t('Go to sign in')}</span><RemixIcon name="arrow-right-line" size={13} className={styles.ctaArrow} />
        </Button>
      </section>
    );
  }

  if (!showActiveCard || !activeGrant) return null;

  const activeFamilies = signupImageFamilies(activeGrant);
  const amount = formatGrantUsd(activeGrant.balanceUsd);
  const expiryLabel = formatGrantExpiry(activeGrant.expiresAt, t);
  const defaultModel = defaultSignupGrantImageModel(activeGrant);
  const defaultModelId = defaultModel?.modelId ?? defaultModel?.publicModelId ?? null;

  function handleActivateTrial() {
    const clickedId = activeEntryIdRef.current;
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: 'activate_trial',
        option_value: 'sidebar_grant_activate_card',
        hook_id: normalizeHookId('sidebar_grant_activate_card') ?? 'free_limit_gate',
        entry_id: clickedId,
        ...templateTrackingIds(),
      },
      { studio: 'design' },
    );
    reportEntitlementGateClick(page, 'open_studio', 'sidebar_grant_activate_card', {
      studio_id: 'design',
      modality: 'image',
      entry_id: clickedId,
    });
    if (onActivateFreeImage) {
      onActivateFreeImage(defaultModelId);
    } else if (typeof window !== 'undefined') {
      window.location.assign(publicUrl('/create/text-to-image'));
    }
  }

  function handleDismissActiveCard() {
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: 'dismiss',
        option_value: 'sidebar_grant_activate_card',
        hook_id: normalizeHookId('sidebar_grant_activate_card') ?? 'free_limit_gate',
        entry_id: activeEntryIdRef.current,
        ...templateTrackingIds(),
      },
      { studio: 'design' },
    );
    writeActiveCardDismissed();
  }

  return (
    <section
      className={styles.card}
      aria-label={t('Free AI image trial ready')}
      data-testid="sidebar-signup-grant-active-card"
    >
      <IconButton
        size="sm"
        variant="plain"
        type="button"
        className={styles.dismissBtn}
        data-sidebar-upgrade-control="true"
        aria-label={t('Dismiss')}
        onClick={handleDismissActiveCard}
        icon={<RemixIcon name="close-line" size={14} />}
      />
      <div className={styles.body}>
        <h3 className={styles.title}>{t('Free AI image trial ready')}</h3>
        <p className={styles.subtitle}>
          {activeFamilies && (
            <>
              <span>{t('Supports {models}', { models: activeFamilies })}</span>
              {' · '}
            </>
          )}
          <span className={styles.nowrap} data-testid="signup-grant-balance">
            {t('${amount} left', { amount })}
          </span>
          {expiryLabel && (
            <>
              {' · '}
              <span className={styles.nowrap} data-testid="signup-grant-expiry">{expiryLabel}</span>
            </>
          )}
        </p>
      </div>
      <Button
        variant="plain"
        type="button"
        className={styles.cta}
        data-sidebar-upgrade-control="true"
        onClick={handleActivateTrial}
      >
        <span>{t('Try free image')}</span>
        <RiArrowRightLine size={13} className={styles.ctaArrow} />
      </Button>
    </section>
  );
}
