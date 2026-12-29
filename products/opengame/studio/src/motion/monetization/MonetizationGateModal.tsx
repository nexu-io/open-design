import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Button } from 'open-design-ui/button';
import { planMediaEntitlement } from '../../../../shared/account-plan';
import { classifyBalanceGateAudience } from '../../../../shared/plan-audience';
import { directAttributedBillingUrl } from '../../../../shared/product-identity';
import type { AccountSummary } from '../../../../shared/provider-directory';
import { useI18n } from '../../i18n/I18n';
import { isDesktopApp, openExternalUrl } from '../../utils/platformHost';
import { RemixIcon } from '../../icons/RemixIcons';
import { useAccountSummary, type CloudAccountSummary } from '../AccountSettings';
import { buildCloudSubscriptionUrl, getHostedSubscriptionAccount } from '../accountOffer';
import { useOptionalWorkspaceChrome } from '../WorkspaceChromeContext';
import { workspacePageHref } from '../workspacePageRouting';
import { yearEndFields } from '../yearEndTracking';
import { formatBalance, planLabel, quotaShare } from '../BalanceEntry';
import { campaignPlansAttribution, campaignPricingUrl, newCampaignEntryId, useBlackFridayActive } from '../campaignAttribution';
import { useCloudWebMode } from '../entitlementModalBus';
import { routeUpgradeClick } from '../upgradeRouting';
import { isGoOrPlusPlanTier, isMaxPlanTier, isProPlanTier, isUltraPlanTier } from '../yearEndFlagships';
import { evaluateEntitlementRefresh, readAccountPlan, resolveTemplateAttribution, templateTrackingIds } from '../entitlementAttribution';
import { peekCachedGateway } from '../gatewayCache';
import { gatewayRequest } from '../gatewayClient';
import { reportEntitlementModalClick, reportEntitlementModalView, reportEntitlementRefresh } from '../pageTracking';
import { trackV2ElementClicked, trackV2ElementViewedWithEntryId } from '../trackingV2';
import { mapCreativePageToV2Page } from '../../router/routeRegistry';
import { useV2RouteContext } from '../../router/V2RouteContext';
import { normalizeHookId } from '../../../../tracking/v2/contract.ts';
import { notifyProvidersChanged } from '../useProviderDirectory';
import {
  closeMonetizationGate,
  defaultGateHookId,
  gateTemplateContextExtras,
  gateTemplateTrackingIds,
  notifyEntitlementStateChanged,
  openMonetizationGate,
  readPreviewGateFromSearch,
  requiredPlanForResolution,
  resolveWorkspaceBillingNotice,
  useMonetizationGate,
  type MonetizationGateKind,
  type MonetizationGateRequest,
} from './monetizationGateBus';
import { adsBalanceDescription, adsPlanDescription, gateBundlePerk, gateHighResPerk, gateYearEndPromoCopy, isMarketingStudioGate } from './monetizationGateCopy';
import { describePlanGate, resolvePlanGateTier, type GatePresentation, type PlanGateTier } from './planGatePresentation';
import './monetizationGate.css';
import { RiCheckLine, RiCheckboxCircleFill, RiCloseLine, RiErrorWarningLine, RiFlashlightFill, RiInformationLine, RiLoader4Line, RiRefreshLine } from 'open-design-ui/icons';

const FAST_POLL_INTERVAL_MS = 5000;
const SLOW_POLL_INTERVAL_MS = 15000;
const FAST_POLL_ATTEMPTS = 36; // 3 minutes at 5s while tab is visible
const MAX_VISIBLE_POLL_ATTEMPTS = FAST_POLL_ATTEMPTS + 108; // ~30 minutes bounded while visible; focus/visibility always re-arms
const RETURN_CHECK_DEBOUNCE_MS = 1500;
const MAX_TRACKED_RESUMED_ENTRIES = 64;

// Checkout-scoped idempotency set keyed by caller-provided `entryId` (or per-opening token)
// so concurrent return events or modal remounts for the same recharge cannot auto-resume twice,
// while a later distinct recharge in the same session always resumes normally.
const resumedCheckoutKeys = new Set<string>();
let nextGateOpeningSeq = 0;

function rememberResumedCheckout(key: string): void {
  if (!key) return;
  resumedCheckoutKeys.add(key);
  if (resumedCheckoutKeys.size > MAX_TRACKED_RESUMED_ENTRIES) {
    const oldest = resumedCheckoutKeys.values().next().value;
    if (oldest !== undefined) resumedCheckoutKeys.delete(oldest);
  }
}

export function resetResumedCheckoutsForTests(): void {
  resumedCheckoutKeys.clear();
}

function parseBalanceNumber(balance: string | null | undefined): number | null {
  if (typeof balance !== 'string' || balance.trim() === '') return null;
  const num = Number(balance);
  return Number.isFinite(num) ? num : null;
}

function hasEntitlementImproved(
  gateKind: MonetizationGateKind, prevPlan: string | undefined, prevBalance: number | null, prevQuota: number | null,
  updated: AccountSummary | null | undefined, options?: { reason?: MonetizationGateRequest['reason']; requiredPlan?: MonetizationGateRequest['requiredPlan']; resolutionLabel?: string },
): boolean {
  if (!updated || updated.state !== 'signed-in' || updated.billingUnavailable) return false;
  const { planChanged } = evaluateEntitlementRefresh(prevPlan, updated);
  const nextPlan = readAccountPlan(updated);
  const effectiveKind: MonetizationGateKind =
    gateKind === 'balance' && options?.reason === 'plan_not_included' ? 'plan' : gateKind;
  switch (effectiveKind) {
    case 'plan':
      if (options?.requiredPlan === 'go') return planChanged && Boolean(nextPlan && nextPlan !== 'free');
      if (options?.requiredPlan === 'pro') return planChanged && !['free', 'go', 'plus'].includes(nextPlan ?? '');
      if (options?.requiredPlan === 'max') return planChanged && !['free', 'go', 'plus', 'pro'].includes(nextPlan ?? '');
      if (options?.requiredPlan === 'ultra') return planChanged && isUltraPlanTier(nextPlan);
      return planChanged && planMediaEntitlement(nextPlan) !== 'not-included';
    case 'resolution': {
      const needed = requiredPlanForResolution(options?.resolutionLabel, options?.requiredPlan);
      if (needed === 'ultra') return planChanged && isUltraPlanTier(nextPlan);
      if (needed === 'max') return planChanged && !['free', 'go', 'plus', 'pro'].includes(nextPlan ?? '');
      return planChanged && !['free', 'go', 'plus'].includes(nextPlan ?? '');
    }
    case 'concurrency':
      return planChanged;
    case 'balance': {
      if (planChanged) return true;
      const nextBalance = parseBalanceNumber(updated.balance);
      if (prevBalance !== null && nextBalance !== null && nextBalance > prevBalance) return true;
      const nextQuota = quotaShare(updated.quota);
      return prevQuota !== null && nextQuota !== null && nextQuota > prevQuota;
    }
  }
}

function describeGatePresentation(
  gate: MonetizationGateRequest,
  t: ReturnType<typeof useI18n>['t'],
  planTier?: PlanGateTier,
): GatePresentation {
  switch (gate.kind) {
    case 'plan': {
      const base = describePlanGate(planTier, t);
      return isMarketingStudioGate(gate.studioId) && planTier === 'plus'
        ? { ...base, description: adsPlanDescription(t) }
        : base;
    }
    case 'balance': {
      const isPastDue = gate.reason === 'billing_past_due';
      return {
        tone: isPastDue ? 'danger' : 'warning',
        icon: isPastDue ? 'lock-line' : 'flashlight-line',
        badge: t('OpenGame Credits'),
        title: isPastDue ? t('Billing needs attention') : t('Credits required to continue'),
        description: isMarketingStudioGate(gate.studioId)
          ? adsBalanceDescription(t, { isPastDue })
          : isPastDue
            ? t('Your OpenDesign billing needs attention before continuing hosted AI generation.')
            : t('Your available credits or weekly quota are depleted. Add credits or upgrade to keep creating across all studios.'),
        perksTitle: t('Included with OpenDesign Plus & above'),
        ctaLabel: t('Top up or upgrade'),
      };
    }
    case 'resolution': {
      const resLabel = gate.resolutionLabel?.toUpperCase() || '2K / 4K';
      const resTier = requiredPlanForResolution(gate.resolutionLabel, gate.requiredPlan);
      return {
        tone: 'accent',
        icon: 'image-line',
        badge: t('High Resolution'),
        title: t('Upgrade to unlock {resolution} output', { resolution: resLabel }),
        description: resTier === 'ultra'
          ? t('{resolution} high-resolution image and video generation requires OpenDesign Ultra. Your current resolution stays selected until you upgrade.', { resolution: resLabel })
          : resTier === 'max'
            ? t('{resolution} high-resolution image and video generation requires OpenDesign Max or above. Your current resolution stays selected until you upgrade.', { resolution: resLabel })
            : t('{resolution} high-resolution image and video generation requires OpenDesign Pro or above. Your current resolution stays selected until you upgrade.', { resolution: resLabel }),
        perksTitle: resTier === 'ultra'
          ? t('Included with OpenDesign Ultra')
          : resTier === 'max'
            ? t('Included with OpenDesign Max & above')
            : t('Included with OpenDesign Pro & above'),
        ctaLabel: resTier === 'ultra' ? t('Upgrade to Ultra') : t('Upgrade plan'),
      };
    }
    case 'concurrency':
      return {
        tone: 'warning',
        icon: 'stack-line',
        badge: t('Parallel Builds'),
        title: t('Concurrency limit reached'),
        description: gate.activeCount != null && gate.limitCount != null
          ? t('You have {active} of {limit} concurrent tasks running. Wait for a task to finish or upgrade for higher concurrency.', {
              active: gate.activeCount,
              limit: gate.limitCount,
            })
          : t('Your current plan reached its concurrent task limit. Wait a moment or upgrade for more parallel builds.'),
        perksTitle: t('Included with OpenDesign Plus & above'),
        ctaLabel: t('Upgrade plan'),
      };
  }
}

function gateEntrySource(gate: Pick<MonetizationGateRequest, 'kind' | 'reason' | 'hookId'>) {
  if (gate.hookId === 'failure_card_tier_upgrade') return 'opengame_agent_tier_upgrade' as const;
  if (gate.reason === 'billing_past_due' || gate.hookId === 'failure_card_billing_attention') return 'opengame_agent_billing_attention' as const;
  if (gate.kind === 'plan' || gate.reason === 'plan_not_included') return 'opengame_studio_free_gate' as const;
  if (gate.kind === 'balance') return 'opengame_balance_gate' as const;
  if (gate.kind === 'resolution') return 'opengame_resolution_gate' as const;
  return 'opengame_concurrency_gate' as const;
}

/**
 * Global monetization gate modal for OpenGame (balance depleted / concurrency limit / 2K-4K resolution upgrade).
 * Opening checkout starts a 5s entitlement poll + focus refresh and auto-closes once credits or plan recover.
 */
/** The cached gateway plan, for Year-End fields reported before the account summary loads. */
const cachedAccountPlan = () => peekCachedGateway()?.status.providers.find(provider => provider.id === 'account')?.plan;

export function MonetizationGateModal() {
  const { locale, t } = useI18n();
  const cloudWeb = useCloudWebMode();
  const gate = useMonetizationGate();
  const openSubscriptionSettings = useOptionalWorkspaceChrome()?.openSubscriptionSettings;
  const { account, refresh } = useAccountSummary({ eager: false });
  const campaign = useBlackFridayActive();
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(gate?.pageName ?? 'creative_studio') });
  const routeCtxRef = useRef(routeCtx);
  routeCtxRef.current = routeCtx;
  const initialEntryId = useMemo(() => gate?.entryId ?? newCampaignEntryId(), [gate]);
  const [adoptedEntry, setAdoptedEntry] = useState<{ gate: MonetizationGateRequest; entryId: string } | null>(null);
  const resolvedEntryId = gate && adoptedEntry?.gate === gate ? adoptedEntry.entryId : initialEntryId;
  const resolvedEntryIdRef = useRef(resolvedEntryId);
  resolvedEntryIdRef.current = resolvedEntryId;
  const [checkoutOpened, setCheckoutOpened] = useState(false);
  const [polling, setPolling] = useState(false);
  const [pollCycle, setPollCycle] = useState(0);
  const [pollTimedOut, setPollTimedOut] = useState(false);
  const [checking, setChecking] = useState(false);
  const [recovered, setRecovered] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [retryingResume, setRetryingResume] = useState(false);

  const baselineRef = useRef<{ plan: string | undefined; balance: number | null; quota: number | null }>({ plan: undefined, balance: null, quota: null });
  const checkoutOpenedRef = useRef(false);
  const checkoutKeyRef = useRef('');
  const pollAttemptsRef = useRef(0);
  const checkInFlightRef = useRef(false);
  const lastReturnCheckAtRef = useRef(0);
  const recoveredNotifiedRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const activeGateRef = useRef<MonetizationGateRequest | null>(null);
  const reportedGateRef = useRef<MonetizationGateRequest | null>(null);
  activeGateRef.current = gate;

  // Allow QA / PM preview via `?previewGate=balance` or `?previewGate=concurrency`.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const preview = readPreviewGateFromSearch(window.location.search);
    if (preview) openMonetizationGate(preview);
  }, []);

  useEffect(() => () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, [gate]);

  // Reset state and record the impression once for each gate opening.
  useEffect(() => {
    if (!gate) {
      reportedGateRef.current = null;
      checkoutOpenedRef.current = false;
      setCheckoutOpened(false);
      setPolling(false);
      setPollTimedOut(false);
      setChecking(false);
      setRecovered(false);
      setResumeError(null);
      setRetryingResume(false);
      pollAttemptsRef.current = 0;
      return;
    }
    if (reportedGateRef.current === gate) return;
    reportedGateRef.current = gate;
    nextGateOpeningSeq += 1;
    checkoutKeyRef.current = gate.entryId ? `entry:${gate.entryId}` : `opening:${nextGateOpeningSeq}`;
    checkoutOpenedRef.current = false;
    setCheckoutOpened(false);
    setPolling(false);
    setPollTimedOut(false);
    setRecovered(false);
    setResumeError(null);
    setRetryingResume(false);
    recoveredNotifiedRef.current = false;
    pollAttemptsRef.current = 0;
    lastReturnCheckAtRef.current = 0;
    baselineRef.current = account && account.state === 'signed-in' && !account.billingUnavailable
      ? {
          plan: readAccountPlan(account),
          balance: parseBalanceNumber(account.balance),
          quota: quotaShare(account.quota),
        }
      : { plan: undefined, balance: null, quota: null };

    const hookId = gate.hookId ?? (gate.reason === 'plan_not_included' ? 'studio_free_gate' : defaultGateHookId(gate.kind));
    const currentRoute = routeCtxRef.current;
    const viewKey = gate.entryId
      ? `monetization_gate_modal:${gate.kind}:${gate.entryId}`
      : `monetization_gate_modal:${gate.kind}:${gate.reason ?? 'default'}`;
    const v2Result = trackV2ElementViewedWithEntryId(
      {
        page: currentRoute.page,
        ...(currentRoute.scene ? { scene: currentRoute.scene } : {}),
        area: 'entitlement_gate',
        element: 'gate',
        hook_id: normalizeHookId(hookId),
        entry_id: resolvedEntryIdRef.current,
        ...templateTrackingIds(gate),
      },
      { studio: gate.studioId, viewKey },
    );
    const effectiveEntryId =
      v2Result.status === 'duplicate' && v2Result.entryId ? v2Result.entryId : resolvedEntryIdRef.current;
    if (effectiveEntryId !== resolvedEntryIdRef.current) {
      resolvedEntryIdRef.current = effectiveEntryId;
      setAdoptedEntry({ gate, entryId: effectiveEntryId });
    }
    reportEntitlementModalView(gate.pageName ?? 'creative_studio', hookId, {
      ...(gate.studioId ? { studio_id: gate.studioId } : {}),
      ...(gate.modality ? { modality: gate.modality } : {}),
      ...gateTemplateTrackingIds(resolveTemplateAttribution(gate)),
      entry_id: effectiveEntryId,
      ...yearEndFields('ye_11', { account, fallbackPlan: cachedAccountPlan(), campaign }),
    });

    void refresh(true).then(summary => {
      if (activeGateRef.current !== gate || recoveredNotifiedRef.current) return;
      if (!summary || summary.state !== 'signed-in' || summary.billingUnavailable) return;
      const nextPlan = readAccountPlan(summary);
      const nextBalance = parseBalanceNumber(summary.balance);
      const nextQuota = quotaShare(summary.quota);
      if (!checkoutOpenedRef.current) {
        baselineRef.current = { plan: nextPlan, balance: nextBalance, quota: nextQuota };
        return;
      }
      // If the user clicked checkout before this pre-checkout refresh returned, still populate
      // missing baseline fields or adopt a lower real server balance/quota, without ever raising
      // an already-known baseline with a post-payment balance.
      const prev = baselineRef.current;
      baselineRef.current = {
        plan: prev.plan ?? nextPlan,
        balance:
          prev.balance === null
            ? nextBalance
            : nextBalance !== null
              ? Math.min(prev.balance, nextBalance)
              : prev.balance,
        quota:
          prev.quota === null
            ? nextQuota
            : nextQuota !== null
              ? Math.min(prev.quota, nextQuota)
              : prev.quota,
      };
    });
  }, [gate, campaign, initialEntryId, refresh]);

  const runOnRecovered = useCallback(async (target: MonetizationGateRequest) => {
    const scheduleClose = () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        if (activeGateRef.current === target) closeMonetizationGate();
      }, 900);
    };
    if (!target.onRecovered) {
      scheduleClose();
      return;
    }
    setResumeError(null);
    setRetryingResume(true);
    try {
      await target.onRecovered();
      if (activeGateRef.current === target) {
        scheduleClose();
      }
    } catch (error) {
      if (activeGateRef.current === target) {
        setResumeError(
          error instanceof Error && error.message
            ? error.message
            : t('Could not continue the conversation. Try again.'),
        );
      }
    } finally {
      if (activeGateRef.current === target) {
        setRetryingResume(false);
      }
    }
  }, [t]);

  const checkEntitlementNow = useCallback(async (fromPoll = false) => {
    const current = activeGateRef.current;
    if (!current || checkInFlightRef.current) return;
    checkInFlightRef.current = true;
    const hookId = current.hookId ?? defaultGateHookId(current.kind);
    const pageName = current.pageName ?? 'creative_studio';
    if (!fromPoll) setChecking(true);
    try {
      const updated = cloudWeb
        ? await refresh(true)
        : await gatewayRequest<AccountSummary>('settings/account?refresh=true');
      const { billingOk, planChanged } = evaluateEntitlementRefresh(baselineRef.current.plan, updated);
      const improved = hasEntitlementImproved(
        current.kind,
        baselineRef.current.plan,
        current.mediaFailure && current.reason === 'quota_exceeded' ? null : baselineRef.current.balance,
        current.mediaFailure && current.reason === 'insufficient_balance' ? null : baselineRef.current.quota,
        updated,
        { reason: current.reason, requiredPlan: current.requiredPlan, resolutionLabel: current.resolutionLabel },
      );
      const refreshExtra = {
        ...(current.studioId ? { studio_id: current.studioId } : {}),
        ...(current.modality ? { modality: current.modality } : {}),
      };
      if (!fromPoll || improved) {
        reportEntitlementRefresh(pageName, hookId, resolvedEntryIdRef.current, billingOk ? 'success' : 'failure', planChanged || improved, refreshExtra);
      }
      if (billingOk) {
        notifyEntitlementStateChanged();
      }
      if (improved) {
        setPolling(false);
        setPollTimedOut(false);
        setRecovered(true);
        const alreadyRecoveredHere = recoveredNotifiedRef.current;
        recoveredNotifiedRef.current = true;
        const checkoutKey = checkoutKeyRef.current;
        if (!alreadyRecoveredHere) {
          if (!resumedCheckoutKeys.has(checkoutKey)) {
            rememberResumedCheckout(checkoutKey);
            void runOnRecovered(current);
          } else {
            // Another instance already executed onRecovered for this exact checkout entryId;
            // close cleanly without duplicating the generation resume.
            if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
            closeTimerRef.current = window.setTimeout(() => {
              closeTimerRef.current = null;
              if (activeGateRef.current === current) closeMonetizationGate();
            }, 900);
          }
        }
      }
    } catch {
      if (!fromPoll) {
        reportEntitlementRefresh(pageName, hookId, resolvedEntryIdRef.current, 'failure', false, {
          ...(current.studioId ? { studio_id: current.studioId } : {}),
          ...(current.modality ? { modality: current.modality } : {}),
        });
      }
    } finally {
      checkInFlightRef.current = false;
      if (!fromPoll) setChecking(false);
    }
  }, [cloudWeb, refresh, runOnRecovered]);

  // Always re-check when returning to the tab after opening checkout (even after >3 minutes away),
  // and re-arm a fresh fast 5s polling cycle so post-return Stripe webhook settlement resumes once.
  useEffect(() => {
    if (!gate || !checkoutOpened || recovered) return;
    const onReturn = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastReturnCheckAtRef.current < RETURN_CHECK_DEBOUNCE_MS) return;
      lastReturnCheckAtRef.current = now;
      pollAttemptsRef.current = 0;
      setPollTimedOut(false);
      setPolling(true);
      setPollCycle(cycle => cycle + 1);
      void checkEntitlementNow(false);
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [gate, checkoutOpened, recovered, checkEntitlementNow]);

  // Adaptive visible-tab polling after checkout opens: 5s for the first 3 minutes visible, then
  // 15s backoff up to ~30 minutes visible. Truly pauses timers while hidden (no background spin or race).
  useEffect(() => {
    if (!gate || !polling || recovered) return;
    let cancelled = false;
    let timer: number | null = null;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const scheduleNext = () => {
      if (cancelled || recoveredNotifiedRef.current || document.visibilityState !== 'visible') return;
      clearTimer();
      const delayMs = pollAttemptsRef.current < FAST_POLL_ATTEMPTS ? FAST_POLL_INTERVAL_MS : SLOW_POLL_INTERVAL_MS;
      timer = window.setTimeout(() => {
        timer = null;
        if (cancelled || recoveredNotifiedRef.current || document.visibilityState !== 'visible') return;
        pollAttemptsRef.current += 1;
        if (pollAttemptsRef.current > MAX_VISIBLE_POLL_ATTEMPTS) {
          setPolling(false);
          setPollTimedOut(true);
          return;
        }
        void checkEntitlementNow(true).finally(() => {
          if (!cancelled && !recoveredNotifiedRef.current && document.visibilityState === 'visible') {
            scheduleNext();
          }
        });
      }, delayMs);
    };

    const onVisibilityPause = () => {
      if (document.visibilityState !== 'visible') {
        clearTimer();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityPause);
    scheduleNext();
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityPause);
      clearTimer();
    };
  }, [gate, polling, pollCycle, recovered, checkEntitlementNow]);

  if (!gate) return null;

  const isPlanNotIncluded = gate.kind === 'plan' || (gate.kind === 'balance' && gate.reason === 'plan_not_included');
  const chatModel = gate.hookId === 'model_picker_upgrade' && gate.modality === 'all' && isPlanNotIncluded;
  const requiresGoPlan = chatModel && gate.requiredPlan === 'go';
  const isBalance = gate.kind === 'balance';
  const isResolution = gate.kind === 'resolution';
  const isPastDue = gate.kind === 'balance' && gate.reason === 'billing_past_due';
  const isMediaQuota = gate.mediaFailure && gate.reason === 'quota_exceeded';
  const isMediaTopUp = gate.mediaFailure && gate.reason === 'insufficient_balance';
  const hookId = gate.hookId ?? (isPlanNotIncluded ? 'studio_free_gate' : defaultGateHookId(gate.kind));
  const source = gateEntrySource(gate);
  const pageName = gate.pageName ?? 'creative_studio';
  const storedHostedAccount = getHostedSubscriptionAccount();
  const rawCloudAccount = account as CloudAccountSummary | null;
  const hostedAccount = rawCloudAccount
    ? {
        ...storedHostedAccount,
        ...rawCloudAccount,
        appUserId: rawCloudAccount.appUserId ?? storedHostedAccount?.appUserId,
        activeWorkspace: rawCloudAccount.activeWorkspace ?? storedHostedAccount?.activeWorkspace,
        authMode: rawCloudAccount.authMode ?? storedHostedAccount?.authMode,
      }
    : storedHostedAccount;
  const accountPlanRaw = account?.state === 'signed-in' ? account.plan : undefined;
  const isPaidAccount = classifyBalanceGateAudience(accountPlanRaw) === 'paid';
  const isUltra = isUltraPlanTier(accountPlanRaw);
  const isMax = isMaxPlanTier(accountPlanRaw);
  const isPro = isProPlanTier(accountPlanRaw);
  const isGoOrPlus = isGoOrPlusPlanTier(accountPlanRaw);
  const effectivePlanTier = isPlanNotIncluded
    ? resolvePlanGateTier({ requiredPlan: gate.requiredPlan, isPaidAccount, isGoOrPlus, isPro, isMax, isUltra })
    : undefined;
  const explicitTargetTier = gate.requiredPlan === 'pro' || gate.requiredPlan === 'max' || gate.requiredPlan === 'ultra'
    ? gate.requiredPlan
    : undefined;
  const resolutionTargetTier = isResolution
    ? requiredPlanForResolution(gate.resolutionLabel, gate.requiredPlan)
    : undefined;
  const resolvedRecommendedPlan = gate.recommendedPlan
    ?? (isResolution
      ? resolutionTargetTier
      : isPlanNotIncluded && !requiresGoPlan
        ? (explicitTargetTier ?? (!isPaidAccount ? 'plus' : undefined))
        : undefined);
  const gateContextExtras = gateTemplateContextExtras(resolveTemplateAttribution(gate), gate.subGate, gate.placementId);
  const useHostedRechargeHandoff = Boolean(isMediaTopUp && cloudWeb && !isDesktopApp() && hostedAccount?.authMode !== 'dev');
  const pricingHref = isMediaTopUp
    ? useHostedRechargeHandoff
      ? buildCloudSubscriptionUrl(
          { hookId, entryId: resolvedEntryId, studioId: gate.studioId, modality: gate.modality, ...gateContextExtras },
          hostedAccount, { requireAuth: true, billing: 'recharge', persistAuthContext: false },
        )
      : directAttributedBillingUrl({
          target: 'r', entryId: resolvedEntryId, touchpoint: hookId, studioId: gate.studioId, modality: gate.modality, ...gateContextExtras,
        })
    : campaignPricingUrl(locale, source, resolvedEntryId, {
        hookId, studioId: gate.studioId ?? 'unknown', modality: gate.modality ?? 'all', ...gateContextExtras,
        ...(resolvedRecommendedPlan ? { recommendedPlan: resolvedRecommendedPlan } : {}),
        ...(gate.billingCycle ? { billingCycle: gate.billingCycle } : {}),
      });
  const useCloudNativeHandoff = cloudWeb && !isDesktopApp() && !isMediaTopUp;
  const primaryHref = useCloudNativeHandoff
    ? buildCloudSubscriptionUrl(
      campaignPlansAttribution(source, resolvedEntryId, {
        hookId, studioId: gate.studioId ?? 'unknown', modality: gate.modality ?? 'all', ...gateContextExtras,
      }),
      undefined,
      { requireAuth: true, persistAuthContext: false, ...(resolvedRecommendedPlan ? { recommendedPlan: resolvedRecommendedPlan } : {}), ...(gate.billingCycle ? { billingCycle: gate.billingCycle } : {}) },
    )
    : pricingHref;
  const isUltraMediaQuota = isUltra && isMediaQuota;
  const currentPlan = account?.state === 'signed-in' && account.plan ? planLabel(account.plan, t) : t('Free plan');
  const balanceText = account?.state === 'signed-in' && account.balance != null ? formatBalance(account.balance) : null;
  const quotaPercent = account?.state === 'signed-in' ? quotaShare(account.quota) : null;
  const billingNotice = resolveWorkspaceBillingNotice(hostedAccount);
  const isTeamMemberBillingBlocked = billingNotice.isTeamNonOwner;
  const isTeamMemberPlanGate = isTeamMemberBillingBlocked && (!isBalance || isPlanNotIncluded || chatModel);
  const isUltraTopUpOnly = isUltra && isBalance && !isPlanNotIncluded && !isPastDue && !isMediaQuota;
  const presentation = describeGatePresentation(isPlanNotIncluded ? { ...gate, kind: 'plan' } : gate, t, effectivePlanTier);
  const title = isTeamMemberBillingBlocked
    ? isTeamMemberPlanGate
      ? (chatModel ? t('Upgrade plan for this model') : presentation.title)
      : (isPastDue ? t('Contact workspace owner about billing') : t('Workspace credits depleted'))
    : chatModel ? t('Upgrade plan for this model') : isMediaQuota ? t('Plan quota') : presentation.title;
  let description: string | undefined = chatModel ? undefined : presentation.description;
  if (isTeamMemberBillingBlocked) {
    description = isTeamMemberPlanGate
      ? t('This team workspace needs a higher plan to unlock this feature. Contact the workspace owner to upgrade, then click Check now to continue.')
      : isPastDue
        ? t('This team workspace has a billing issue. Contact the workspace owner to update payment so generation can resume.')
        : t('This team workspace is out of credits. Contact the workspace owner to top up credits, then click Check balance to continue.');
  } else if (isMediaQuota) {
    description = isUltraMediaQuota ? undefined : t('Higher weekly quota and parallel builds with zero API key setup');
  } else if (isMediaTopUp) {
    description = undefined;
  } else if (isUltraTopUpOnly) {
    description = isMarketingStudioGate(gate.studioId)
      ? adsBalanceDescription(t, { topUpOnly: true })
      : t('Your available credits or weekly quota are depleted. Add credits to keep creating across all studios.');
  }

  function handleDismiss(method: 'close_button' | 'backdrop' | 'escape_key' = 'close_button') {
    const activeEntryId = resolvedEntryIdRef.current;
    reportEntitlementModalClick(pageName, 'close_modal', hookId, {
      ...(gate?.studioId ? { studio_id: gate.studioId } : {}),
      ...(gate?.modality ? { modality: gate.modality } : {}),
      ...gateTemplateTrackingIds(resolveTemplateAttribution(gate)),
      entry_id: activeEntryId,
      ...yearEndFields('ye_11', { account, fallbackPlan: cachedAccountPlan(), campaign }),
    });
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: 'dismiss',
        option_value: method,
        ...templateTrackingIds(gate),
        hook_id: normalizeHookId(hookId),
        entry_id: activeEntryId,
      },
      { studio: gate?.studioId },
    );
    checkoutOpenedRef.current = false;
    setCheckoutOpened(false);
    setPolling(false);
    closeMonetizationGate();
  }

  function startCheckoutTracking() {
    checkoutOpenedRef.current = true;
    pollAttemptsRef.current = 0;
    setCheckoutOpened(true);
    setPollTimedOut(false);
    setPolling(true);
    setPollCycle(cycle => cycle + 1);
  }

  function handleOpenPricing(event: MouseEvent<HTMLAnchorElement>) {
    const activeEntryId = resolvedEntryIdRef.current;
    const activeTpl = resolveTemplateAttribution(gate);
    const clickContextExtras = gateTemplateContextExtras(activeTpl, gate?.subGate, gate?.placementId);
    const clickTrackingIds = gateTemplateTrackingIds(activeTpl);
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'entitlement_gate',
        element: isBalance && !isPlanNotIncluded && !isMediaQuota ? 'recharge' : 'upgrade',
        ...templateTrackingIds(activeTpl),
        hook_id: normalizeHookId(hookId),
        entry_id: activeEntryId,
      },
      { studio: gate?.studioId },
    );
    if (isMediaTopUp) {
      if (useHostedRechargeHandoff) {
        event.currentTarget.href = buildCloudSubscriptionUrl(
          { hookId, entryId: activeEntryId, studioId: gate?.studioId, modality: gate?.modality, ...clickContextExtras },
          hostedAccount,
          { requireAuth: true, billing: 'recharge', persistAuthContext: true },
        );
      } else if (isDesktopApp()) {
        event.preventDefault();
        void openExternalUrl(pricingHref).catch(() => {});
      }
      startCheckoutTracking();
      return;
    }
    if (useCloudNativeHandoff) {
      event.currentTarget.href = buildCloudSubscriptionUrl(
        campaignPlansAttribution(source, activeEntryId, {
          hookId,
          studioId: gate?.studioId ?? 'unknown',
          modality: gate?.modality ?? 'all',
          ...clickContextExtras,
        }),
        undefined,
        { requireAuth: true, ...(resolvedRecommendedPlan ? { recommendedPlan: resolvedRecommendedPlan } : {}), ...(gate?.billingCycle ? { billingCycle: gate.billingCycle } : {}) },
      );
      reportEntitlementModalClick(pageName, 'open_pricing', hookId, {
        ...(gate?.studioId ? { studio_id: gate.studioId } : {}),
        ...(gate?.modality ? { modality: gate.modality } : {}),
        ...clickTrackingIds,
        entry_id: activeEntryId,
        destination: 'amr_plans',
        ...yearEndFields('ye_11', { account, fallbackPlan: cachedAccountPlan(), campaign }),
      });
      startCheckoutTracking();
      return;
    }
    event.currentTarget.href = campaignPricingUrl(locale, source, activeEntryId, {
      ...clickContextExtras,
      hookId,
      studioId: gate?.studioId,
      modality: gate?.modality,
      ...(resolvedRecommendedPlan ? { recommendedPlan: resolvedRecommendedPlan } : {}),
      ...(gate?.billingCycle ? { billingCycle: gate.billingCycle } : {}),
      ...(cloudWeb ? { persistAuthContext: true } : {}),
    });
    routeUpgradeClick(event, source, activeEntryId, {
      context: {
        hookId,
        studioId: gate?.studioId ?? 'unknown',
        modality: gate?.modality ?? 'all',
        ...clickContextExtras,
        ...(resolvedRecommendedPlan ? { recommendedPlan: resolvedRecommendedPlan } : {}),
        ...(gate?.billingCycle ? { billingCycle: gate.billingCycle } : {}),
      },
      report: destination => reportEntitlementModalClick(pageName, 'open_pricing', hookId, {
        ...(gate?.studioId ? { studio_id: gate.studioId } : {}),
        ...(gate?.modality ? { modality: gate.modality } : {}),
        ...clickTrackingIds,
        entry_id: activeEntryId,
        destination,
        ...yearEndFields('ye_11', { account, fallbackPlan: cachedAccountPlan(), campaign }),
      }),
    });
    startCheckoutTracking();
  }

  function handleManualCheck() {
    reportEntitlementModalClick(pageName, 'check_balance', hookId, {
      ...(gate?.studioId ? { studio_id: gate.studioId } : {}),
      ...(gate?.modality ? { modality: gate.modality } : {}),
      entry_id: resolvedEntryIdRef.current,
      ...yearEndFields('ye_11', { account, fallbackPlan: cachedAccountPlan(), campaign }),
    });
    setPollTimedOut(false);
    void checkEntitlementNow(false);
  }

  const showPerks = !isTeamMemberBillingBlocked && !chatModel && !isPastDue && !isUltraTopUpOnly && !isMediaTopUp && !isUltraMediaQuota && !(isPaidAccount && !isResolution && !isMax && !isPro && !isGoOrPlus);
  const showCampaignPromo = campaign && !isTeamMemberBillingBlocked && !isPastDue && !isUltra && !isMediaTopUp;

  const gatePerks = !showPerks
    ? []
    : isResolution
      ? campaign
        ? [
            t('Nano Banana 3 up to 4K & Magi-2 1080p unlimited'),
            t('10 flagships unlimited up to 365 days across studios'),
            t('Annual Pro, Max & Ultra up to 60% off'),
          ]
        : [gateHighResPerk(gate, t), t('Higher weekly quota and parallel builds with zero API key setup')]
      : isMax
        ? [
            t('4K output & up to 100 parallel builds on priority queue'),
            t('Up to $8,000/mo quota pool & 365-day unlimited flagship models'),
            campaign ? t('Go Ultra 60% off · from $200/mo') : t('Highest priority cloud builds with zero API key setup'),
          ]
        : isPro
          ? [
              t('4K output, higher monthly quota pool & more parallel builds'),
              t('10 flagships unlimited up to 365 days across studios'),
              campaign ? t('Annual Max & Ultra up to 60% off') : t('Priority cloud queue with zero API key setup'),
            ]
          : isGoOrPlus
            ? [
                isBalance ? t('10 flagships 0-credit unlimited up to 365 days') : t('Higher parallel builds & priority queue (up to 100 on Ultra)'),
                gateHighResPerk(gate, t),
                campaign ? t('Annual Pro, Max & Ultra up to 60% off') : t('Higher weekly quota and parallel builds with zero API key setup'),
              ]
            : campaign
              ? isBalance
                ? [t('10 flagships 0-credit unlimited up to 365 days'), gateBundlePerk(gate, true, t), t('Go from $7/mo · Pro, Max & Ultra up to 60% off')]
                : [t('Higher parallel builds & priority queue (up to 100 on Ultra)'), t('10 flagships unlimited up to 365 days across studios'), t('Annual Pro, Max & Ultra up to 60% off')]
              : [gateBundlePerk(gate, false, t), t('Higher weekly quota and parallel builds with zero API key setup'), t('Unlisted share links and faster cloud publishing')];

  const perksTitle = isResolution
    ? resolutionTargetTier === 'ultra'
      ? campaign
        ? t('Year-End · Upgrade to Ultra')
        : t('Included with OpenDesign Ultra')
      : resolutionTargetTier === 'max'
        ? campaign
          ? t('Year-End · Upgrade to Max or Ultra')
          : t('Included with OpenDesign Max & above')
        : campaign
          ? t('Year-End · Unlock with Pro, Max or Ultra')
          : t('Included with OpenDesign Pro & above')
    : isMax
      ? campaign
        ? t('Year-End · Upgrade to Ultra')
        : t('Included with OpenDesign Ultra')
      : isPro
        ? campaign
          ? t('Year-End · Upgrade to Max or Ultra')
          : t('Included with OpenDesign Max & above')
        : isGoOrPlus
          ? campaign
            ? t('Year-End · Upgrade to Pro, Max or Ultra')
            : t('Included with OpenDesign Pro & above')
          : campaign
            ? t('Year-End · Included with Go & above')
            : t('Included with OpenDesign Plus & above');

  const headerIconName = isPastDue
    ? 'lock-line'
    : isPlanNotIncluded
      ? 'flashlight-line'
      : isBalance
        ? 'bank-card-line'
        : isResolution
          ? 'image-line'
          : 'stack-line';

  const resolutionRequiredLabel = resolutionTargetTier === 'ultra'
    ? 'Ultra'
    : resolutionTargetTier === 'max'
      ? t('Max or above')
      : t('Pro or above');

  const headerTag = requiresGoPlan ? { label: 'Go', tone: 'neutral' as const } : isPastDue
    ? { label: t('Payment due'), tone: 'danger' as const }
    : isMediaQuota
      ? { label: t('Weekly quota'), tone: 'warn' as const }
      : isBalance && !isPlanNotIncluded
        ? { label: t('Credits required'), tone: 'warn' as const }
        : isResolution
          ? { label: resolutionRequiredLabel, tone: 'neutral' as const }
          : isPlanNotIncluded
            ? { label: presentation.badge, tone: 'neutral' as const }
            : { label: t('Parallel Builds'), tone: 'neutral' as const };

  const kvRows: Array<{ label: string; value: string; tone?: 'warn' | 'danger' }> = [
    { label: t('Current plan'), value: currentPlan },
  ];
  if (isPastDue) {
    kvRows.push({ label: t('Billing status'), value: t('Payment method required'), tone: 'danger' });
  } else if (isPlanNotIncluded) {
    if (presentation.requiredPlanLabel) {
      kvRows.push({ label: t('Required plan'), value: presentation.requiredPlanLabel });
    }
  } else if (isResolution) {
    kvRows.push({ label: t('Required plan'), value: resolutionRequiredLabel });
  } else if (!isBalance && gate.activeCount != null && gate.limitCount != null) {
    kvRows.push({ label: t('Active tasks'), value: `${gate.activeCount} / ${gate.limitCount}`, tone: 'warn' });
  } else if (isBalance) {
    if (balanceText !== null && !isMediaQuota) {
      kvRows.push({
        label: t('Current balance'),
        value: balanceText,
        tone: 'warn',
      });
    }
    if (quotaPercent !== null && (gate.reason === 'quota_exceeded' || quotaPercent <= 0.25)) {
      kvRows.push({
        label: t('Weekly quota'),
        value: `${Math.round(quotaPercent * 100)}%`,
        tone: 'warn',
      });
    }
  }

  const primaryLabel = isPastDue
    ? t('Update payment')
    : isUltraTopUpOnly || isMediaTopUp
      ? t('Top up credits')
      : isBalance && !isPlanNotIncluded && !isMediaQuota
        ? t('Top up or upgrade')
        : isMax
          ? t('Upgrade to Ultra')
          : t('Upgrade plan');

  return (
    <Dialog.Root open onOpenChange={(open, details) => { if (!open) handleDismiss(details.reason === 'escape-key' ? 'escape_key' : 'backdrop'); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="om-mg-backdrop" />
        <Dialog.Popup
          ref={popupRef}
          tabIndex={-1}
          initialFocus={popupRef}
          className="om-mg-popup"
          data-paid={isTeamMemberBillingBlocked ? undefined : 'true'}
          data-role-notice={isTeamMemberBillingBlocked ? 'team-member' : undefined}
          data-campaign={campaign && !isTeamMemberBillingBlocked ? 'year-end' : undefined}
          data-testid={`${gate.kind}-gate-dialog`}
        >
          <header className="om-mg-head">
            <div className="om-mg-head-title">
              <span className="om-mg-head-icon" data-tone={isPastDue ? 'danger' : undefined} aria-hidden="true">
                <RemixIcon name={headerIconName} size={15} />
              </span>
              <Dialog.Title className="om-mg-title">{title}</Dialog.Title>
            </div>
            <div className="om-mg-head-end">
              <span className="om-mg-tag" data-tone={headerTag.tone}>{headerTag.label}</span>
              <Button variant="plain" type="button" className="om-mg-close" aria-label={t('Close')} onClick={() => handleDismiss('close_button')}>
                <RiCloseLine size={16} />
              </Button>
            </div>
          </header>

          <div className="om-mg-body">
            {description && <p className="om-mg-copy">{description}</p>}

            {kvRows.length > 0 && (
              <div className="om-mg-kv-list">
                {kvRows.map(row => (
                  <div key={row.label} className="om-mg-kv">
                    <span>{row.label}</span>
                    <strong data-tone={row.tone}>{row.value}</strong>
                  </div>
                ))}
              </div>
            )}

            {showPerks && gatePerks.length > 0 && (
              <div className="om-mg-perks" data-campaign={campaign && !isTeamMemberBillingBlocked ? 'year-end' : undefined}>
                <p className="om-mg-perks-title">{perksTitle}</p>
                <ul className="om-mg-perks-list">
                  {gatePerks.map(perk => (
                    <li key={perk}><RiCheckLine size={13} /><span>{perk}</span></li>
                  ))}
                </ul>
              </div>
            )}

            {showCampaignPromo && (
              <div className="om-mg-promo" data-testid="monetization-gate-promo">
                <span className="om-mg-promo-copy">
                  <RiFlashlightFill size={13} className="om-mg-promo-icon" />
                  <span>{gateYearEndPromoCopy(gate, isMax, t)}</span>
                </span>
                <span className="om-mg-promo-badge">{t('60% off')}</span>
              </div>
            )}

            {isTeamMemberBillingBlocked && !recovered && (
              <div className="om-mg-status" data-tone="warn" role="status" data-testid="monetization-gate-contact-owner">
                <RiInformationLine size={15} />
                <span>
                  {isTeamMemberPlanGate
                    ? billingNotice.workspaceName
                      ? t('Only the owner of "{workspace}" can upgrade the plan or manage billing.', { workspace: billingNotice.workspaceName })
                      : t('Only the workspace owner can upgrade the plan or manage billing.')
                    : billingNotice.workspaceName
                      ? t('Only the owner of "{workspace}" can top up credits or update billing.', { workspace: billingNotice.workspaceName })
                      : t('Only the workspace owner can top up credits or update billing.')}
                </span>
              </div>
            )}

            {recovered && !resumeError && (
              <div className="om-mg-status" data-tone="success" role="status" data-testid="monetization-gate-recovered">
                <RiCheckboxCircleFill size={15} />
                <span>{t('Plan updated! Returning to your workspace…')}</span>
              </div>
            )}

            {resumeError && (
              <div className="om-mg-status" data-tone="danger" role="alert" data-testid="monetization-gate-resume-error">
                <RiErrorWarningLine size={15} />
                <span>{resumeError}</span>
                {gate.onRecovered && (
                  <Button
                    variant="plain"
                    type="button"
                    className="om-mg-inline-btn"
                    disabled={retryingResume}
                    onClick={() => void runOnRecovered(gate)}
                  >
                    {t('Try again')}
                  </Button>
                )}
              </div>
            )}

            {polling && !recovered && (
              <div className="om-mg-status" data-tone="accent" role="status" data-testid="monetization-gate-polling">
                <RiLoader4Line size={15} className="animate-spin motion-reduce:animate-none" />
                <span>{t('Checking every 5s. Returning after checkout resumes automatically.')}</span>
                <Button variant="plain" type="button" className="om-mg-inline-btn" disabled={checking} onClick={handleManualCheck}>
                  {t('Check now')}
                </Button>
              </div>
            )}

            {pollTimedOut && !polling && !recovered && (
              <div className="om-mg-status" role="status" data-testid="monetization-gate-poll-timeout">
                <RiRefreshLine size={15} />
                <span>{t('Auto-check paused. Click to recheck after checkout.')}</span>
                <Button variant="plain" type="button" className="om-mg-inline-btn" disabled={checking} onClick={handleManualCheck}>
                  {t('Check now')}
                </Button>
              </div>
            )}
          </div>

          <footer className="om-mg-foot">
            <Button variant="plain" type="button" className="om-mg-secondary" onClick={() => handleDismiss('close_button')}>
              {isTeamMemberBillingBlocked || isUltraTopUpOnly || isUltraMediaQuota ? t('Close') : t('Not now')}
            </Button>
            {isTeamMemberBillingBlocked ? (
              <Button
                variant="plain"
                type="button"
                className="om-mg-primary"
                data-testid="monetization-gate-member-check"
                disabled={checking}
                onClick={handleManualCheck}
              >
                <span>{isTeamMemberPlanGate ? t('Check now') : t('Check balance')}</span>
              </Button>
            ) : (
              <>
                {isPastDue && gate.onRecovered && !recovered && (
                  <Button
                    variant="plain"
                    type="button"
                    className="om-mg-secondary"
                    data-testid="monetization-gate-billing-continue"
                    disabled={retryingResume}
                    onClick={() => void runOnRecovered(gate)}
                  >
                    {t("I've updated payment — continue")}
                  </Button>
                )}
                {isUltraMediaQuota ? <a
                  className="om-mg-primary"
                  href={workspacePageHref(window.location.href, { settings: 'subscription' })}
                  onClick={event => {
                    if (openSubscriptionSettings && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                      event.preventDefault();
                      closeMonetizationGate();
                      openSubscriptionSettings();
                    }
                  }}
                  data-testid="monetization-gate-cta"
                >
                  {t('Subscription & usage')}
                </a> : <a
                  className="om-mg-primary"
                  href={primaryHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleOpenPricing}
                  onAuxClick={event => { if (event.button === 1) handleOpenPricing(event); }}
                  data-testid="monetization-gate-cta"
                >
                  <span>{primaryLabel}</span>
                </a>}
              </>
            )}
          </footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
