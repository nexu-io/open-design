import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { Button } from 'open-design-ui/button';
import { directAttributedBillingUrl } from '../../../shared/product-identity';
import type { AccountSummary } from '../../../shared/provider-directory';
import type { SuperAgentPilotFailure } from '../../../shared/super-agent';
import { normalizeHookId } from '../../../tracking/v2/contract.ts';
import { useI18n } from '../i18n/I18n';
import { useAccountSummary, type CloudAccountSummary } from '../motion/AccountSettings';
import { quotaShare } from '../motion/BalanceEntry';
import { newCampaignEntryId } from '../motion/campaignAttribution';
import { readAccountPlan } from '../motion/entitlementAttribution';
import { useCloudWebMode } from '../motion/entitlementModalBus';
import {
  buildCloudSubscriptionUrl,
  closeMonetizationGate,
  getHostedSubscriptionAccount,
  notifyEntitlementStateChanged,
  resolveWorkspaceBillingNotice,
} from '../motion/monetization/monetizationGateBus';
import { reportEntitlementGateClick, reportEntitlementGateView, reportEntitlementRefresh } from '../motion/pageTracking';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import { useOptionalWorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { useV2RouteContext } from '../router/V2RouteContext';
import { isDesktopApp, openExternalUrl } from '../utils/platformHost';
import { RiCheckboxCircleLine, RiErrorWarningLine, RiFlashlightLine, RiInformationLine } from 'open-design-ui/icons';
import { trackRetryTaskClick } from './pilotFallbackModel';

const FAST_POLL_INTERVAL_MS = 5000;
const SLOW_POLL_INTERVAL_MS = 15000;
const FAST_POLL_ATTEMPTS = 36;
const MAX_VISIBLE_POLL_ATTEMPTS = FAST_POLL_ATTEMPTS + 108;
const RETURN_CHECK_DEBOUNCE_MS = 1500;

export type BalanceBaseline = {
  plan: string | undefined;
  balance: number | null;
  quota: number | null;
  captured: boolean;
};

function parseBalanceNumber(balance: string | null | undefined): number | null {
  if (typeof balance !== 'string' || balance.trim() === '') return null;
  const num = Number(balance);
  return Number.isFinite(num) ? num : null;
}

function captureBaselineFromSummary(summary: AccountSummary): BalanceBaseline {
  const plan = readAccountPlan(summary);
  const balance = parseBalanceNumber(summary.balance);
  const quota = quotaShare(summary.quota);
  return {
    plan,
    balance,
    quota,
    captured: plan !== undefined || balance !== null || quota !== null,
  };
}

function mergeBaselineFromSummary(
  prev: BalanceBaseline,
  summary: AccountSummary,
  takeMin = false,
): BalanceBaseline {
  const fresh = captureBaselineFromSummary(summary);
  const plan = prev.plan ?? fresh.plan;
  const balance =
    prev.balance === null
      ? fresh.balance
      : takeMin && fresh.balance !== null
        ? Math.min(prev.balance, fresh.balance)
        : prev.balance;
  const quota =
    prev.quota === null
      ? fresh.quota
      : takeMin && fresh.quota !== null
        ? Math.min(prev.quota, fresh.quota)
        : prev.quota;
  return {
    plan,
    balance,
    quota,
    captured: plan !== undefined || balance !== null || quota !== null,
  };
}

export function hasBalanceRecovered(
  baseline: BalanceBaseline,
  updated: AccountSummary | null | undefined,
): boolean {
  if (!baseline.captured) return false;
  if (!updated || updated.state !== 'signed-in' || updated.billingUnavailable) return false;
  const nextPlan = readAccountPlan(updated);
  if (baseline.plan && nextPlan && nextPlan !== baseline.plan) return true;
  const nextBalance = parseBalanceNumber(updated.balance);
  if (baseline.balance !== null && nextBalance !== null && nextBalance > baseline.balance) return true;
  const nextQuota = quotaShare(updated.quota);
  if (baseline.quota !== null && nextQuota !== null && nextQuota > baseline.quota) return true;
  return false;
}
export function PilotFailureCard({
  failure,
  message,
  studioId,
  onChooseModel,
  onResume,
  resumeDisabled,
  fallbackModelLabel,
  onSwitchToFallbackModel,
  disabled,
}: {
  failure: SuperAgentPilotFailure;
  message?: string;
  studioId?: 'game' | 'motion' | 'design' | 'tv' | 'super_agent' | 'odi';
  onChooseModel?: () => void;
  onResume?: () => void | boolean | Promise<unknown>;
  resumeDisabled?: boolean;
  fallbackModelLabel?: string;
  onSwitchToFallbackModel?: () => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const chrome = useOptionalWorkspaceChrome();
  const cloudWeb = useCloudWebMode();
  const routeCtx = useV2RouteContext({ page: 'chat' });
  const resolvedStudio = studioId ?? (routeCtx.studio !== 'none' ? routeCtx.studio : 'super_agent');
  const topUp = failure.guidance === 'top_up';
  const chooseOnly = failure.guidance === 'choose_model';
  const { account, refresh } = useAccountSummary({ eager: topUp });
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
  const billingNotice = resolveWorkspaceBillingNotice(hostedAccount);
  const isTeamMemberTopUp = topUp && billingNotice.isTeamNonOwner;
  const hookId = topUp ? 'failure_card_topup' : 'failure_card_tier_upgrade';
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const [checkoutOpened, setCheckoutOpened] = useState(false);
  const [polling, setPolling] = useState(false);
  const [pollCycle, setPollCycle] = useState(0);
  const [checking, setChecking] = useState(false);
  const [readyToContinue, setReadyToContinue] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [resumed, setResumed] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);

  const reportedRef = useRef(false);
  const mountedRef = useRef(true);
  const checkoutOpenedRef = useRef(false);
  const lastClickedEntryIdRef = useRef<string | null>(null);
  const checkInFlightRef = useRef(false);
  const lastReturnCheckAtRef = useRef(0);
  const pollAttemptsRef = useRef(0);
  const recoveredNotifiedRef = useRef(false);
  const resumingRef = useRef(false);
  const baselineRef = useRef<BalanceBaseline>({
    plan: undefined,
    balance: null,
    quota: null,
    captured: false,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (chooseOnly || reportedRef.current || routeCtx.suppressed) return;
    reportedRef.current = true;
    reportEntitlementGateView('creative_studio', hookId, {
      studio_id: resolvedStudio,
      entry_id: entryId,
    });
    trackV2ElementViewed(
      {
        page: 'chat',
        area: 'entitlement_gate',
        element: 'gate',
        hook_id: normalizeHookId(hookId),
        entry_id: entryId,
      },
      { studio: resolvedStudio },
    );
  }, [chooseOnly, hookId, entryId, resolvedStudio, routeCtx.suppressed]);

  const markRecovered = useCallback(() => {
    if (!mountedRef.current) return;
    setPolling(false);
    setReadyToContinue(true);
    if (!recoveredNotifiedRef.current) {
      recoveredNotifiedRef.current = true;
      reportEntitlementRefresh(
        'creative_studio',
        'failure_card_topup',
        lastClickedEntryIdRef.current ?? entryId,
        'success',
        true,
        { studio_id: resolvedStudio },
      );
      notifyEntitlementStateChanged();
    }
  }, [entryId, resolvedStudio]);

  // Capture the pre-recharge baseline from account summary, and react immediately if another part of
  // the app (e.g. header/settings refresh) already detected that the user's credits or plan recovered.
  useEffect(() => {
    if (!topUp || readyToContinue || resumed) return;
    if (!account || account.state !== 'signed-in' || account.billingUnavailable) return;
    if (hasBalanceRecovered(baselineRef.current, account)) {
      markRecovered();
      return;
    }
    baselineRef.current = mergeBaselineFromSummary(baselineRef.current, account);
  }, [account, markRecovered, readyToContinue, resumed, topUp]);

  // Fetch a fresh baseline on mount so pre-recharge state is accurate even if cached state is stale.
  useEffect(() => {
    if (!topUp || readyToContinue || resumed) return;
    let cancelled = false;
    void refresh(true).then(summary => {
      if (cancelled || !mountedRef.current || recoveredNotifiedRef.current) return;
      if (!summary || summary.state !== 'signed-in' || summary.billingUnavailable) return;
      if (!checkoutOpenedRef.current) {
        const fresh = captureBaselineFromSummary(summary);
        baselineRef.current = fresh.captured
          ? fresh
          : mergeBaselineFromSummary(baselineRef.current, summary);
        return;
      }
      baselineRef.current = mergeBaselineFromSummary(baselineRef.current, summary, true);
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [refresh, readyToContinue, resumed, topUp]);

  const checkBalanceNow = useCallback(async (fromPoll = false) => {
    if (!topUp || readyToContinue || resumed || checkInFlightRef.current) return;
    checkInFlightRef.current = true;
    if (!fromPoll) setChecking(true);
    try {
      const updated = await refresh(true);
      if (!mountedRef.current) return;
      if (hasBalanceRecovered(baselineRef.current, updated)) {
        markRecovered();
        return;
      }
      if (updated && updated.state === 'signed-in' && !updated.billingUnavailable) {
        baselineRef.current = mergeBaselineFromSummary(baselineRef.current, updated);
      }
    } catch {
      // Transient refresh errors leave the card actionable so the user can retry or switch back again.
    } finally {
      checkInFlightRef.current = false;
      if (!fromPoll && mountedRef.current) setChecking(false);
    }
  }, [markRecovered, readyToContinue, refresh, resumed, topUp]);

  // Re-check balance whenever the user returns to this tab (after topping up in the new tab or elsewhere).
  useEffect(() => {
    if (!topUp || readyToContinue || resumed) return;
    const onReturn = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastReturnCheckAtRef.current < RETURN_CHECK_DEBOUNCE_MS) return;
      lastReturnCheckAtRef.current = now;
      if (checkoutOpenedRef.current) {
        pollAttemptsRef.current = 0;
        setPolling(true);
        setPollCycle(cycle => cycle + 1);
      }
      void checkBalanceNow(false);
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [checkBalanceNow, readyToContinue, resumed, topUp]);

  // Bounded visible-tab polling after opening the recharge page so Stripe webhook settlement is picked up automatically.
  useEffect(() => {
    if (!topUp || !polling || readyToContinue || resumed) return;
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
          return;
        }
        void checkBalanceNow(true).finally(() => {
          if (!cancelled && !recoveredNotifiedRef.current && document.visibilityState === 'visible') {
            scheduleNext();
          }
        });
      }, delayMs);
    };

    const onVisibilityPause = () => {
      if (document.visibilityState !== 'visible') clearTimer();
    };

    document.addEventListener('visibilitychange', onVisibilityPause);
    scheduleNext();
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityPause);
      clearTimer();
    };
  }, [checkBalanceNow, pollCycle, polling, readyToContinue, resumed, topUp]);

  const useHostedRechargeHandoff = Boolean(cloudWeb && !isDesktopApp() && hostedAccount?.authMode !== 'dev');
  const buildRechargeHref = useCallback((targetEntryId: string, persistAuthContext: boolean) => (
    useHostedRechargeHandoff
      ? buildCloudSubscriptionUrl(
          { hookId: 'failure_card_topup', entryId: targetEntryId, studioId: resolvedStudio },
          hostedAccount,
          { requireAuth: true, billing: 'recharge', persistAuthContext },
        )
      : directAttributedBillingUrl({
          target: 'r',
          entryId: targetEntryId,
          touchpoint: 'failure_card_topup',
          studioId: resolvedStudio,
        })
  ), [hostedAccount, resolvedStudio, useHostedRechargeHandoff]);

  const rechargeHref = topUp ? buildRechargeHref(entryId, false) : '';

  const handleTopUpClick = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = entryId;
    lastClickedEntryIdRef.current = clickedId;
    reportEntitlementGateClick('creative_studio', 'open_pricing', 'failure_card_topup', {
      studio_id: resolvedStudio,
      entry_id: clickedId,
    });
    trackV2ElementClicked(
      {
        page: 'chat',
        area: 'entitlement_gate',
        element: 'recharge',
        hook_id: normalizeHookId('failure_card_topup'),
        entry_id: clickedId,
      },
      { studio: resolvedStudio },
    );
    // Capture pre-checkout baseline if mount refresh hasn't settled, failed, or lacked numeric balance.
    if (!baselineRef.current.captured || baselineRef.current.balance === null) {
      if (account && account.state === 'signed-in' && !account.billingUnavailable) {
        baselineRef.current = mergeBaselineFromSummary(baselineRef.current, account);
      }
      if (!baselineRef.current.captured || baselineRef.current.balance === null) {
        void refresh(true).then(summary => {
          if (!mountedRef.current || recoveredNotifiedRef.current) return;
          if (!summary || summary.state !== 'signed-in' || summary.billingUnavailable) return;
          baselineRef.current = mergeBaselineFromSummary(baselineRef.current, summary, true);
        }).catch(() => {});
      }
    }
    // Avoid stacking a second balance modal on top of this inline card.
    closeMonetizationGate();
    const targetHref = buildRechargeHref(clickedId, true);
    event.currentTarget.href = targetHref;
    if (isDesktopApp()) {
      event.preventDefault();
      void openExternalUrl(targetHref).catch(() => {});
    }
    checkoutOpenedRef.current = true;
    pollAttemptsRef.current = 0;
    setCheckoutOpened(true);
    setPolling(true);
    setPollCycle(cycle => cycle + 1);
    setEntryId(newCampaignEntryId());
  };

  const handleTeamCheckBalance = () => {
    const clickedId = entryId;
    lastClickedEntryIdRef.current = clickedId;
    reportEntitlementGateClick('creative_studio', 'open_pricing', 'failure_card_topup', {
      studio_id: resolvedStudio,
      entry_id: clickedId,
    });
    trackV2ElementClicked(
      {
        page: 'chat',
        area: 'entitlement_gate',
        element: 'recharge',
        hook_id: normalizeHookId('failure_card_topup'),
        entry_id: clickedId,
      },
      { studio: resolvedStudio },
    );
    void checkBalanceNow(false);
  };

  const handleQuickSwitch = () => {
    if (!onSwitchToFallbackModel) return;
    trackRetryTaskClick(resolvedStudio);
    onSwitchToFallbackModel();
  };

  const handleContinueClick = async () => {
    if (!onResume || resumingRef.current || resumed || resumeDisabled) return;
    resumingRef.current = true;
    setResuming(true);
    setResumeError(null);
    try {
      const result = await onResume();
      if (!mountedRef.current) return;
      if (result === false) {
        resumingRef.current = false;
        setResuming(false);
        setResumeError(t('Could not continue the conversation. Try again.'));
        return;
      }
      setResumed(true);
    } catch (error) {
      if (!mountedRef.current) return;
      resumingRef.current = false;
      setResuming(false);
      setResumeError(
        error instanceof Error && error.message
          ? error.message
          : t('Could not continue the conversation. Try again.'),
      );
    }
  };

  if (resumed) {
    const resumedTitle = t('Continuing your request…');
    return (
      <div
        className="om-sa-action-card om-sa-action-card-inline om-sa-pilot-failure-card"
        data-kind="top_up"
        data-state="done"
        role="status"
        aria-label={resumedTitle}
      >
        <span className="om-sa-action-card-icon" aria-hidden="true">
          <RiCheckboxCircleLine size={15} />
        </span>
        <span className="om-sa-action-card-inline-text">{resumedTitle}</span>
      </div>
    );
  }

  const title = readyToContinue
    ? t('Balance topped up')
    : isTeamMemberTopUp
      ? t('Workspace credits depleted')
      : topUp
        ? t('Top up OpenDesign balance')
        : chooseOnly
          ? t('Selected model unavailable')
          : t('Upgrade plan for this model');

  const hasQuickSwitch = !topUp && Boolean(fallbackModelLabel && onSwitchToFallbackModel);
  const showBodyMessage = Boolean(message) && !(chooseOnly && hasQuickSwitch);

  const statusTag = readyToContinue
    ? { label: t('Ready'), tone: 'done' as const }
    : topUp
      ? { label: t('Credits required'), tone: 'warn' as const }
      : null;

  const footHint = !readyToContinue && topUp && (checking || checkoutOpened)
    ? t(checking ? 'Checking balance…' : 'After topping up, return here to continue.')
    : null;

  return (
    <div
      className="om-sa-action-card om-sa-action-card-structured om-sa-pilot-failure-card"
      data-kind={topUp ? 'top_up' : chooseOnly ? 'choose_model' : 'upgrade_tier'}
      data-state={readyToContinue ? 'ready' : undefined}
      data-paid={topUp && !isTeamMemberTopUp ? 'true' : undefined}
      data-role-notice={isTeamMemberTopUp && !readyToContinue ? 'team-member' : undefined}
      role="group"
      aria-label={title}
    >
      <div className="om-sa-action-card-head">
        <div className="om-sa-action-card-title">
          <span className="om-sa-action-card-icon" aria-hidden="true">
            {readyToContinue ? <RiCheckboxCircleLine size={15} /> : topUp || chooseOnly ? <RiErrorWarningLine size={15} /> : <RiFlashlightLine size={15} />}
          </span>
          <strong>{title}</strong>
        </div>
        {statusTag && (
          <span className="om-sa-action-card-tag" data-tone={statusTag.tone}>
            {statusTag.label}
          </span>
        )}
      </div>
      {(readyToContinue || showBodyMessage || isTeamMemberTopUp || resumeError) && (
        <div className="om-sa-action-card-body om-sa-action-card-copy">
          {readyToContinue ? (
            <p>{t('Your credits are ready. Continue sending your request.')}</p>
          ) : (
            showBodyMessage && message && <p>{t(message)}</p>
          )}
          {!readyToContinue && isTeamMemberTopUp && (
            <div className="om-mg-status" data-tone="warn" role="status" data-testid="pilot-failure-contact-owner">
              <RiInformationLine size={14} />
              <span>
                {billingNotice.workspaceName
                  ? t('Only the owner of "{workspace}" can top up credits or update billing.', { workspace: billingNotice.workspaceName })
                  : t('Only the workspace owner can top up credits or update billing.')}
              </span>
            </div>
          )}
          {resumeError && (
            <div className="om-mg-status" data-tone="warn" role="alert">
              <RiErrorWarningLine size={14} />
              <span>{resumeError}</span>
            </div>
          )}
        </div>
      )}
      <div className="om-sa-action-card-foot" data-has-hint={footHint ? 'true' : undefined}>
        {footHint && <span className="om-sa-action-card-hint">{footHint}</span>}
        <div className="om-sa-action-card-actions">
          {readyToContinue ? (
            onResume && (
              <Button
                variant="plain"
                type="button"
                className="om-sa-deliverable-btn om-sa-action-card-btn"
                data-primary
                data-testid="pilot-failure-continue"
                disabled={resuming || resumeDisabled}
                onClick={() => void handleContinueClick()}
              >
                {resuming ? t('Sending…') : t('Continue sending')}
              </Button>
            )
          ) : (
            <>
              {!isTeamMemberTopUp && !chooseOnly && chrome?.openSubscriptionSettings && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-action-card-ghost om-sa-action-card-btn"
                  onClick={chrome.openSubscriptionSettings}
                >
                  {topUp ? t('Subscription & usage') : t('Upgrade plan')}
                </Button>
              )}
              {!chooseOnly && hasQuickSwitch && onChooseModel && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-action-card-ghost om-sa-action-card-btn"
                  disabled={disabled}
                  onClick={onChooseModel}
                >
                  {t('Choose model')}
                </Button>
              )}
              {isTeamMemberTopUp ? (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-action-card-ghost om-sa-action-card-btn"
                  data-testid="pilot-failure-check-balance"
                  disabled={checking}
                  onClick={handleTeamCheckBalance}
                >
                  {checking ? t('Checking balance…') : t('Check balance')}
                </Button>
              ) : topUp ? (
                <a
                  className="om-sa-deliverable-btn om-sa-action-card-btn"
                  data-primary
                  href={rechargeHref}
                  target="_blank"
                  rel="noreferrer"
                  onClick={handleTopUpClick}
                >
                  {t('Top up credits')}
                </a>
              ) : hasQuickSwitch ? (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-deliverable-btn om-sa-action-card-btn"
                  data-primary
                  disabled={disabled}
                  onClick={handleQuickSwitch}
                >
                  {t('Switch to {model} & retry', { model: fallbackModelLabel! })}
                </Button>
              ) : onChooseModel && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-deliverable-btn om-sa-action-card-btn"
                  data-primary
                  disabled={disabled}
                  onClick={onChooseModel}
                >
                  {t('Choose model')}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
