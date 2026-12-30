/**
 * Native TV Studio staged quote confirmation card rendered inside SuperAgent turns (OPEND-8429).
 *
 * Uses the shared approval layout and Button
 * control. Confirms directly against the same-origin OpenTV endpoint, which immediately
 * dispatches the quoted canvas nodes and streams live progress to the right-side canvas.
 */
import { Button } from 'open-design-ui/button';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { AccountSummary } from '../../../shared/provider-directory';
import { normalizeHookId } from '../../../tracking/v2/contract.ts';
import { useI18n } from '../i18n/I18n';
import { useAccountSummary, type CloudAccountSummary } from '../motion/AccountSettings';
import { formatBalance } from '../motion/balanceFormat';
import { newCampaignEntryId, useBlackFridayActive } from '../motion/campaignAttribution';
import {
  getHostedSubscriptionAccount,
  notifyEntitlementStateChanged,
  resolveWorkspaceBillingNotice,
} from '../motion/monetization/monetizationGateBus';
import {
  reportEntitlementGateClick,
  reportEntitlementGateView,
  reportEntitlementRefresh,
} from '../motion/pageTracking';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import { yearEndFields } from '../motion/yearEndTracking';
import { useV2RouteContext } from '../router/V2RouteContext';
import { BalanceGateActionCard } from './BalanceGateActionCard';
import {
  confirmTvStageQuote,
  fetchTvQuoteConfirmationStatus,
  formatTvQuoteNodeLabel,
  inspectTvStageQuoteLiveState,
  isPartialTvStageQuote,
  isTvQuoteConfirmedCached,
  readTvQuoteRefresh,
  rememberTvQuoteRefresh,
  refreshTvStageQuote,
  resolveTvQuoteWorkspaceId,
  type TvQuoteConfirmErrorKind,
  type TvStageQuoteCardData,
} from './tvStageQuote';
import { RiAlertLine, RiArrowDownSLine, RiCheckLine, RiClapperboardLine, RiRefreshLine } from 'open-design-ui/icons';

export const TV_QUOTE_CREDITS_PER_USD = 10_000;

const FAST_POLL_INTERVAL_MS = 5_000;
const SLOW_POLL_INTERVAL_MS = 15_000;
const FAST_POLL_ATTEMPTS = 36;
const MAX_VISIBLE_POLL_ATTEMPTS = FAST_POLL_ATTEMPTS + 108;
const RETURN_CHECK_DEBOUNCE_MS = 1_500;
const TV_QUOTE_STUDIO_ID = 'tv';
const TV_QUOTE_E07_HOOK_ID = 'failure_card_topup' as const;

export function estimateTvQuoteCostUsd(baselineCost: string): number | null {
  const credits = Number(baselineCost);
  if (!Number.isFinite(credits) || credits < 0) return null;
  return credits / TV_QUOTE_CREDITS_PER_USD;
}

export function resolveTvQuoteUsd(directUsd: number | undefined, rawCredits?: string): number | null {
  if (typeof directUsd === 'number' && Number.isFinite(directUsd) && directUsd >= 0) {
    return directUsd;
  }
  return rawCredits !== undefined ? estimateTvQuoteCostUsd(rawCredits) : null;
}

function parseBalanceUsd(balance: string | number | null | undefined): number | null {
  if (typeof balance === 'number') return Number.isFinite(balance) ? balance : null;
  if (typeof balance !== 'string' || balance.trim() === '') return null;
  const num = Number(balance);
  return Number.isFinite(num) ? num : null;
}

function isUpdatedBalanceSufficient(
  updated: AccountSummary | null | undefined,
  estimatedCostUsd: number | null,
  baselineUsd: number | null,
): boolean {
  if (!updated || updated.state !== 'signed-in' || updated.billingUnavailable) return false;
  const nextBalance = parseBalanceUsd(updated.balance);
  if (nextBalance === null) return false;
  if (estimatedCostUsd !== null && estimatedCostUsd > 0) {
    if (nextBalance < estimatedCostUsd) return false;
    if (baselineUsd !== null && baselineUsd >= estimatedCostUsd) {
      return nextBalance > baselineUsd;
    }
    return true;
  }
  return baselineUsd !== null ? nextBalance > baselineUsd : nextBalance > 0;
}

export interface TvStageQuoteFocusPayload {
  projectId: string;
  canvasId: string;
  nodeIds: string[];
  artifactId?: string;
}

export interface TvStageQuoteCardProps {
  card: TvStageQuoteCardData;
  isLatest?: boolean;
  continueDisabled?: boolean;
  onOpenArtifactId?: (artifactId: string) => void;
  onFocusTvCanvasNodes?: (payload: TvStageQuoteFocusPayload) => void;
  onAdjustTvQuote?: (draft: string) => void;
  onContinueTvWorkflow?: (prompt: string) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}

type CardState = 'ready' | 'confirming' | 'confirmed' | 'covered' | 'dismissed';

const STAGE_LABEL_KEYS: Record<string, string> = {
  casting: 'Visual references',
  keyframes: 'Keyframes',
  production: 'Production',
  video: 'Shot videos',
  audio: 'Audio',
  stitch: 'Final stitch',
  retake: 'Retake',
};

export function formatTvQuoteUsd(raw: string, directUsd?: number): string {
  const usd = resolveTvQuoteUsd(directUsd, raw);
  if (usd === null) return raw;
  return formatBalance(String(usd));
}

export function TvStageQuoteCard(props: TvStageQuoteCardProps) {
  const { account, refresh } = useAccountSummary();
  const accountWorkspaceId = account?.activeWorkspace?.externalWorkspaceId ?? account?.activeWorkspace?.id ?? null;
  const workspaceId = resolveTvQuoteWorkspaceId(props.card, accountWorkspaceId);
  // A timeline update can recreate a card without changing the signed quote.
  return <TvStageQuoteSession key={JSON.stringify([workspaceId, props.card.quoteId])} {...props}
    workspaceId={workspaceId} account={account} refresh={refresh} />;
}

function TvStageQuoteSession({
  workspaceId, account, refresh,
  card,
  isLatest = false,
  continueDisabled = false,
  onOpenArtifactId,
  onFocusTvCanvasNodes,
  onAdjustTvQuote,
  onContinueTvWorkflow,
  onNotify,
}: TvStageQuoteCardProps & Pick<ReturnType<typeof useAccountSummary>, 'account' | 'refresh'> & { workspaceId?: string }) {
  const { t } = useI18n();
  const routeCtx = useV2RouteContext({ page: 'chat' });
  const campaign = useBlackFridayActive();
  const e07DescriptionId = useId();
  const [updatedCard, setActiveCard] = useState<TvStageQuoteCardData>();
  const activeCard = updatedCard ?? card;
  const [verifiedId, setVerifiedId] = useState('');
  const submitting = useRef(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [localState, setState] = useState<CardState>('ready');
  const state = activeCard.alreadyExecutedInChat || isTvQuoteConfirmedCached(activeCard.quoteId, workspaceId)
    ? 'confirmed' : activeCard.allCovered ? 'covered' : localState;
  const [errorInfo, setErrorInfo] = useState<{ kind: TvQuoteConfirmErrorKind; message: string } | null>(null);
  const [balanceBlockedByConfirm, setBalanceBlockedByConfirm] = useState(false);
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const [checkoutOpened, setCheckoutOpened] = useState(false);
  const [polling, setPolling] = useState(false);
  const [pollCycle, setPollCycle] = useState(0);
  const [checkingBalance, setCheckingBalance] = useState(false);

  const mountedRef = useRef(true);
  const e07ReportedRef = useRef(false);
  const checkoutOpenedRef = useRef(false);
  const lastClickedEntryIdRef = useRef<string | null>(null);
  const checkInFlightRef = useRef(false);
  const lastReturnCheckAtRef = useRef(0);
  const pollAttemptsRef = useRef(0);
  const balanceBaselineRef = useRef<number | null>(null);
  const recoveryNotifiedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setBalanceBlockedByConfirm(false);
    setCheckoutOpened(false);
    setPolling(false);
    checkoutOpenedRef.current = false;
    e07ReportedRef.current = false;
    recoveryNotifiedRef.current = false;
    balanceBaselineRef.current = null;
  }, [card.id, card.quoteId, card.alreadyExecutedInChat, workspaceId]);

  const storedHostedAccount = getHostedSubscriptionAccount();
  const rawCloudAccount = account as CloudAccountSummary | null;
  const hostedAccount = useMemo(() => (
    rawCloudAccount
      ? {
          ...storedHostedAccount,
          ...rawCloudAccount,
          appUserId: rawCloudAccount.appUserId ?? storedHostedAccount?.appUserId,
          activeWorkspace: rawCloudAccount.activeWorkspace ?? storedHostedAccount?.activeWorkspace,
          authMode: rawCloudAccount.authMode ?? storedHostedAccount?.authMode,
        }
      : storedHostedAccount
  ), [rawCloudAccount, storedHostedAccount]);
  const billingNotice = resolveWorkspaceBillingNotice(hostedAccount);
  const isTeamMemberBillingCard = billingNotice.isTeamNonOwner;
  const isSignedInWithBilling = account?.state === 'signed-in' && !account.billingUnavailable;
  const balanceUsd = isSignedInWithBilling ? parseBalanceUsd(account.balance) : null;
  const estimatedCostUsd = useMemo(
    () => resolveTvQuoteUsd(activeCard.baselineCostUsd, activeCard.baselineCost),
    [activeCard.baselineCostUsd, activeCard.baselineCost],
  );
  const isConfirmed = state === 'confirmed';
  const isCovered = state === 'covered';
  const isSettled = isConfirmed || isCovered;
  const checkingQuote = activeCard.canConfirmInChat && !!workspaceId && state === 'ready'
    && verifiedId !== activeCard.quoteId;
  const isPrecheckBalanceLow = Boolean(
    !isSettled
    && state !== 'dismissed'
    && estimatedCostUsd !== null
    && estimatedCostUsd > 0
    && balanceUsd !== null
    && balanceUsd < estimatedCostUsd,
  );
  const showE07 = isLatest && !checkingQuote && activeCard.canConfirmInChat && !errorInfo && !isSettled && state !== 'dismissed' && (isPrecheckBalanceLow || balanceBlockedByConfirm);

  const yearEnd = useMemo(
    () => yearEndFields('ye_12', { campaign }),
    [campaign],
  );

  // Verify live server confirmation state on mount for every visible card so historical cards
  // remain accurate across follow-up turns and page reloads, downgrading already-completed cards
  // (OPEND-8697) and proactively surfacing Refresh quote when the canvas changed (OPEND-8758).
  useEffect(() => {
    if (!activeCard.canConfirmInChat || !activeCard.quoteId || !workspaceId || state !== 'ready') return;
    let cancelled = false;
    const verify = async () => {
      const receipt = await readTvQuoteRefresh(workspaceId, activeCard);
      if (cancelled) return;
      if (receipt === 'unknown') {
        setCheckFailed(true);
        return;
      }
      if (receipt) {
        setActiveCard(receipt);
        return;
      }
      const status = await fetchTvQuoteConfirmationStatus(activeCard.quoteId, workspaceId);
      if (cancelled) return;
      if (status === 'confirmed') {
        setState('confirmed');
        setErrorInfo(null);
        setBalanceBlockedByConfirm(false);
        return;
      }
      if (!isLatest) return;
      if (status === 'unknown') {
        setCheckFailed(true);
        return;
      }
      if (activeCard.projectId && activeCard.canvasId) {
        const live = await inspectTvStageQuoteLiveState(activeCard, workspaceId);
        if (cancelled) return;
        setVerifiedId(activeCard.quoteId);
        if (live.kind === 'all_covered') {
          setState('covered');
          setErrorInfo(null);
          setBalanceBlockedByConfirm(false);
          return;
        }
        if (live.kind === 'revision_stale') {
          if (live.activeNodeIds.length > 0 || live.completedNodeIds.length > 0) {
            setActiveCard((prev) => ({
              ...(prev ?? card),
              activeNodeIds: live.activeNodeIds,
              completedNodeIds: live.completedNodeIds,
            }));
          }
          setErrorInfo({
            kind: 'expired_or_conflict',
            message: t('The canvas changed or this quote expired. Refresh the quote to continue.'),
          });
          return;
        }
        if (live.kind === 'ready' && (live.labels || live.activeNodeIds.length || live.completedNodeIds.length)) {
          setActiveCard((prev) => ({
            ...(prev ?? card),
            pricedNodeLabels: { ...live.labels, ...(prev ?? card).pricedNodeLabels },
            activeNodeIds: live.activeNodeIds,
            completedNodeIds: live.completedNodeIds,
          }));
        }
      }
    };
    void verify();
    return () => {
      cancelled = true;
    };
  }, [activeCard.canConfirmInChat, activeCard.canvasId, activeCard.expectedRevision, activeCard.projectId, activeCard.quoteId, state, t, workspaceId, isLatest, checkAttempt]);

  const handleBalanceRecovered = useCallback(() => {
    if (!mountedRef.current) return;
    setPolling(false);
    setCheckoutOpened(false);
    checkoutOpenedRef.current = false;
    setBalanceBlockedByConfirm(false);
    setErrorInfo(null);
    balanceBaselineRef.current = null;
    if (!recoveryNotifiedRef.current) {
      recoveryNotifiedRef.current = true;
      reportEntitlementRefresh(
        'creative_studio',
        TV_QUOTE_E07_HOOK_ID,
        lastClickedEntryIdRef.current ?? entryId,
        'success',
        true,
        { studio_id: TV_QUOTE_STUDIO_ID },
      );
      notifyEntitlementStateChanged();
    }
  }, [entryId]);

  // Reset E07 exposure latch when leaving E07 so a subsequent shortage reports a fresh exposure.
  useEffect(() => {
    if (!showE07) {
      e07ReportedRef.current = false;
      return;
    }
    recoveryNotifiedRef.current = false;
    if (e07ReportedRef.current || routeCtx.suppressed) return;
    e07ReportedRef.current = true;
    reportEntitlementGateView('creative_studio', TV_QUOTE_E07_HOOK_ID, {
      studio_id: TV_QUOTE_STUDIO_ID,
      entry_id: entryId,
      ...yearEnd,
    });
    trackV2ElementViewed(
      {
        page: 'chat',
        area: 'entitlement_gate',
        element: 'gate',
        hook_id: normalizeHookId(TV_QUOTE_E07_HOOK_ID),
        entry_id: entryId,
      },
      { studio: TV_QUOTE_STUDIO_ID },
    );
  }, [entryId, routeCtx.suppressed, showE07, yearEnd]);

  // React immediately if another part of the app refreshes the account summary to a sufficient balance.
  useEffect(() => {
    if (!showE07) return;
    if (isUpdatedBalanceSufficient(account, estimatedCostUsd, balanceBaselineRef.current)) {
      handleBalanceRecovered();
    }
  }, [account, estimatedCostUsd, handleBalanceRecovered, showE07]);

  const checkBalanceNow = useCallback(async (fromPoll = false) => {
    if (!showE07 || checkInFlightRef.current) return;
    checkInFlightRef.current = true;
    if (!fromPoll) setCheckingBalance(true);
    try {
      const updated = await refresh(true);
      if (!mountedRef.current) return;
      if (isUpdatedBalanceSufficient(updated, estimatedCostUsd, balanceBaselineRef.current)) {
        handleBalanceRecovered();
      }
    } catch {
      // fail-open: transient refresh errors leave the E07 card actionable so the user can retry or switch back again.
    } finally {
      checkInFlightRef.current = false;
      if (!fromPoll && mountedRef.current) setCheckingBalance(false);
    }
  }, [estimatedCostUsd, handleBalanceRecovered, refresh, showE07]);

  // Re-check balance whenever the user returns to this tab after topping up or upgrading.
  useEffect(() => {
    if (!showE07) return;
    const onReturn = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastReturnCheckAtRef.current < RETURN_CHECK_DEBOUNCE_MS) return;
      lastReturnCheckAtRef.current = now;
      if (checkoutOpenedRef.current) {
        pollAttemptsRef.current = 0;
        setPolling(true);
        setPollCycle((cycle) => cycle + 1);
      }
      void checkBalanceNow(false);
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [checkBalanceNow, showE07]);

  // Bounded visible-tab polling after clicking Top up / More plans so Stripe settlement is picked up automatically.
  useEffect(() => {
    if (!showE07 || !polling) return;
    let cancelled = false;
    let timer: number | null = null;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const scheduleNext = () => {
      if (cancelled || recoveryNotifiedRef.current || document.visibilityState !== 'visible') return;
      clearTimer();
      const delayMs = pollAttemptsRef.current < FAST_POLL_ATTEMPTS ? FAST_POLL_INTERVAL_MS : SLOW_POLL_INTERVAL_MS;
      timer = window.setTimeout(() => {
        timer = null;
        if (cancelled || recoveryNotifiedRef.current || document.visibilityState !== 'visible') return;
        pollAttemptsRef.current += 1;
        if (pollAttemptsRef.current > MAX_VISIBLE_POLL_ATTEMPTS) {
          setPolling(false);
          return;
        }
        void checkBalanceNow(true).finally(() => {
          if (!cancelled && !recoveryNotifiedRef.current && document.visibilityState === 'visible') {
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
  }, [checkBalanceNow, pollCycle, polling, showE07]);

  const handleCheckoutOpened = useCallback((clickedId: string) => {
    lastClickedEntryIdRef.current = clickedId;
    checkoutOpenedRef.current = true;
    pollAttemptsRef.current = 0;
    setCheckoutOpened(true);
    setPolling(true);
    setPollCycle((cycle) => cycle + 1);
  }, []);

  const handleTeamCheckBalance = () => {
    const clickedId = entryId;
    lastClickedEntryIdRef.current = clickedId;
    reportEntitlementGateClick('creative_studio', 'open_pricing', TV_QUOTE_E07_HOOK_ID, {
      studio_id: TV_QUOTE_STUDIO_ID,
      entry_id: clickedId,
      ...yearEnd,
    });
    trackV2ElementClicked(
      {
        page: 'chat',
        area: 'entitlement_gate',
        element: 'recharge',
        hook_id: normalizeHookId(TV_QUOTE_E07_HOOK_ID),
        entry_id: clickedId,
      },
      { studio: TV_QUOTE_STUDIO_ID },
    );
    void checkBalanceNow(false);
  };

  const focusNodeIds = useMemo(() => {
    if (activeCard.nodeIds?.length) return activeCard.nodeIds;
    if (activeCard.nodeId) return [activeCard.nodeId];
    return activeCard.pricedNodeIds;
  }, [activeCard.nodeId, activeCard.nodeIds, activeCard.pricedNodeIds]);

  const amountLabel = formatTvQuoteUsd(activeCard.baselineCost, activeCard.baselineCostUsd);
  const retakeCapUsd = resolveTvQuoteUsd(activeCard.retakeCapUsd, activeCard.retakeCap);
  const hasRetakeCap = retakeCapUsd !== null && retakeCapUsd > 0;
  const retakeCapLabel = formatTvQuoteUsd(activeCard.retakeCap, activeCard.retakeCapUsd);
  const usageBilledTextNodeCount = activeCard.usageBilledTextNodeCount ?? 0;
  const isTokenBilledOnly = usageBilledTextNodeCount > 0 && (estimatedCostUsd ?? 0) === 0;
  const hasMixedTokenBilledText = usageBilledTextNodeCount > 0 && (estimatedCostUsd ?? 0) > 0;
  const stageKey = activeCard.stage ? STAGE_LABEL_KEYS[activeCard.stage.toLowerCase()] : undefined;
  const nodeCount = activeCard.pricedNodeIds.length || focusNodeIds.length;
  const isPartial = isPartialTvStageQuote(activeCard);
  const moreExpected = isPartial && activeCard.remainingUnfinishedNodeCount !== 0;
  const heading = stageKey ? t(stageKey) : isPartial ? t('This batch') : t('Full canvas');
  const nodeNames = activeCard.pricedNodeIds.map(id => formatTvQuoteNodeLabel(id, activeCard.pricedNodeLabels));
  const showNames = nodeNames.length > 0 && nodeNames.length <= 4 &&
    nodeNames.every((name, i) => name !== activeCard.pricedNodeIds[i] && name.length <= 32);
  const activeOverlapCount = activeCard.activeNodeIds?.length ?? 0;
  const completedOverlapCount = activeCard.completedNodeIds?.length ?? 0;
  const overlapWarning = !isSettled && (activeOverlapCount > 0 || completedOverlapCount > 0)
    ? (activeOverlapCount > 0 && completedOverlapCount > 0
      ? t('Overlap warning: {active} node(s) are already running and {completed} are already completed. Confirming will regenerate and bill them again.', {
          active: activeOverlapCount,
          completed: completedOverlapCount,
        })
      : activeOverlapCount > 0
        ? t('Overlap warning: {active} node(s) are already running on this canvas. Confirming will run and bill them again.', {
            active: activeOverlapCount,
          })
        : t('Overlap warning: {completed} node(s) are already completed. Confirming will regenerate and bill them again.', {
            completed: completedOverlapCount,
          }))
    : undefined;


  if (showE07) {
    const footHint = checkingBalance || checkoutOpened
      ? t(checkingBalance ? 'Checking balance…' : 'After topping up, return here to continue.')
      : null;

    return (
      <BalanceGateActionCard
        descriptionId={e07DescriptionId}
        hookId={TV_QUOTE_E07_HOOK_ID}
        entryId={entryId}
        resolvedStudio={TV_QUOTE_STUDIO_ID}
        account={account}
        directLinks
        footHint={footHint}
        rootAttributes={{ 'data-tv-quote-e07': 'true' }}
        teamMember={isTeamMemberBillingCard ? {
          workspaceName: billingNotice.workspaceName,
          checking: checkingBalance,
          onCheckBalance: handleTeamCheckBalance,
          noticeTestId: 'tv-quote-contact-owner',
          checkButtonTestId: 'tv-quote-check-balance',
        } : undefined}
        onCheckoutOpened={handleCheckoutOpened}
        onRotateEntryId={() => setEntryId(newCampaignEntryId())}
      />
    );
  }

  const focusCanvas = () => {
    if (activeCard.projectId && onFocusTvCanvasNodes) {
      onFocusTvCanvasNodes({
        projectId: activeCard.projectId,
        canvasId: activeCard.canvasId,
        nodeIds: focusNodeIds,
        artifactId: activeCard.canvasArtifactId,
      });
      return;
    }
    if (activeCard.canvasArtifactId && onOpenArtifactId) {
      onOpenArtifactId(activeCard.canvasArtifactId);
    }
  };

  const handleConfirm = async () => {
    if (!isLatest || !workspaceId || state !== 'ready' || !activeCard.canConfirmInChat
      || submitting.current || refreshing || checkingQuote || errorInfo?.kind === 'expired_or_conflict') return;
    submitting.current = true;
    setState('confirming');
    setErrorInfo(null);
    const result = await confirmTvStageQuote(activeCard, workspaceId);
    if (result.ok) {
      rememberTvQuoteRefresh(workspaceId, card, activeCard);
      setState('confirmed');
      onNotify?.(t('TV canvas stage confirmed and running on the right canvas.'), 'info');
      focusCanvas();
      return;
    }
    submitting.current = false;
    setVerifiedId('');
    setState('ready');
    if (result.kind === 'balance') {
      balanceBaselineRef.current = balanceUsd;
      setBalanceBlockedByConfirm(true);
      setErrorInfo(null);
      return;
    }
    if (result.kind === 'expired_or_conflict') {
      setErrorInfo({
        kind: 'expired_or_conflict',
        message: t('The canvas changed or this quote expired. Refresh the quote to continue.'),
      });
      return;
    }
    if (result.kind === 'auth') {
      setErrorInfo({
        kind: 'auth',
        message: t('Sign in or check workspace write permission before confirming this stage.'),
      });
      return;
    }
    setErrorInfo({
      kind: 'generic',
      message: result.message || t('Could not confirm this TV canvas quote. Please try again.'),
    });
  };

  const handleRefreshQuote = async () => {
    if (!isLatest || !workspaceId || refreshing || state !== 'ready' || checkingQuote) return;
    setRefreshing(true);
    const result = await refreshTvStageQuote(activeCard, workspaceId);
    setRefreshing(false);
    if (result.ok) {
      setCheckFailed(false);
      setActiveCard(result.card);
      setErrorInfo(null);
      if (result.card.allCovered) {
        setState('covered');
        setBalanceBlockedByConfirm(false);
        return;
      }
      setState('ready');
      onNotify?.(t('Quote refreshed with latest canvas state. Review the estimate and confirm.'), 'info');
      return;
    }
    if (result.kind === 'auth') {
      setErrorInfo({
        kind: 'auth',
        message: t('Sign in or check workspace write permission before confirming this stage.'),
      });
      return;
    }
    setErrorInfo({
      kind: result.kind,
      message: result.message || t('Could not refresh this TV canvas quote. Ask Super Agent to re-quote.'),
    });
  };

  const locked = state === 'confirming' || refreshing;
  const focusAvailable = Boolean((activeCard.projectId && onFocusTvCanvasNodes) || (activeCard.canvasArtifactId && onOpenArtifactId));
  const focusAction = focusAvailable && (
    <Button variant="plain" type="button" className="om-sa-approval-btn" data-quiet disabled={locked} onClick={focusCanvas}>
      {isSettled ? t('Focus on canvas') : t('Open canvas')}
    </Button>
  );
  const estimate = isTokenBilledOnly
    ? t('Billed by actual token usage')
    : t('Estimate: {amount}', { amount: amountLabel });
  const reserve = hasRetakeCap && t('Retakes may cost up to {amount} extra.', { amount: retakeCapLabel });
  const tokenNote = hasMixedTokenBilledText && t('Includes {count} text node(s) billed separately by actual token usage.', {
    count: usageBilledTextNodeCount,
  });
  const scope = nodeCount > 0 ? t('Items: {count}', { count: nodeCount }) : null;
  const items = nodeNames.length > 0 && (
    <ul className="om-sa-tv-items">{nodeNames.map((name, i) => <li key={activeCard.pricedNodeIds[i]}>{name}</li>)}</ul>
  );

  // Keep the original quote in its turn. A confirmation is not a charge or a completion receipt.
  if (!isLatest || isSettled || state === 'dismissed') {
    const status = isConfirmed ? t('Quote confirmed') : isCovered ? t('No confirmation needed')
      : isLatest ? t('Generation paused') : t('Previous quote');
    const canContinue = isLatest && isConfirmed && moreExpected && onContinueTvWorkflow;
    return (
      <section className="om-sa-tv-quote om-sa-tv-record" aria-label={status}
        data-tv-quote-state={isConfirmed ? 'confirmed' : isCovered ? 'covered' : isLatest ? 'paused' : 'history'}>
        <details className="om-sa-approval-details">
          <summary className="om-sa-approval-details-toggle">
            {isConfirmed && <RiCheckLine size={16} aria-hidden="true" />}
            <span>{heading} · {status}</span>
            <strong>{estimate}</strong>
            <RiArrowDownSLine size={16} aria-hidden="true" />
          </summary>
          {items}
          {reserve && <div className="om-sa-tv-note">{reserve}</div>}
          {tokenNote && <div className="om-sa-tv-note">{tokenNote}</div>}
          {!isLatest && focusAction}
        </details>
        {isLatest && (
          <div className="om-sa-approval-actions">
            {canContinue && (
              <Button variant="plain" type="button" className="om-sa-approval-btn" data-primary
                disabled={continueDisabled}
                onClick={() => onContinueTvWorkflow(t('The current TV canvas stage has started. Please check progress and quote/generate the remaining unfinished nodes in this workflow.'))}>
                {t('Continue remaining nodes')}
              </Button>
            )}
            {!isSettled && (
              <Button variant="plain" type="button" className="om-sa-approval-btn" onClick={() => setState('ready')}>
                {t('Review quote')}
              </Button>
            )}
            {focusAction}
          </div>
        )}
      </section>
    );
  }

  const needsRefresh = errorInfo?.kind === 'expired_or_conflict';
  const canReview = activeCard.canConfirmInChat && workspaceId;
  const showPriceInAction = canReview && !needsRefresh && !checkingQuote && !locked && !isTokenBilledOnly;
  const fullEstimateUsdValue = resolveTvQuoteUsd(activeCard.fullEstimateUsd, activeCard.fullEstimate);
  const showFullEstimate =
    (activeCard.fullEstimate || activeCard.fullEstimateUsd !== undefined)
    && !(isTokenBilledOnly && (fullEstimateUsdValue ?? 0) === 0);
  const budget = showFullEstimate && t('Full canvas estimate: {amount}', {
    amount: formatTvQuoteUsd(activeCard.fullEstimate ?? '', activeCard.fullEstimateUsd),
  });
  return (
    <section className="om-sa-approval om-sa-tv-quote" aria-label={heading}
      data-tv-quote-state={errorInfo || checkFailed ? 'error' : checkingQuote ? 'checking' : state}>
      <div className="om-sa-approval-title-row">
        <RiClapperboardLine size={17} aria-hidden="true" />
        <h3 className="om-sa-approval-title">{heading}</h3>
        <Button variant="plain" type="button" className="om-sa-approval-btn" data-quiet
          disabled={locked} onClick={() => { setVerifiedId(''); setCheckFailed(false); setState('dismissed'); }}>
          {t('Generate later')}
        </Button>
      </div>
      {showNames ? items : items && (
        <details className="om-sa-approval-details">
          <summary className="om-sa-approval-details-toggle">
            {scope}<RiArrowDownSLine size={15} aria-hidden="true" />
          </summary>
          {items}
        </details>
      )}
      <div className="om-sa-tv-cost">
        {!showPriceInAction && <strong>{estimate}</strong>}
        {budget && <span>{budget}</span>}
        {reserve && <span className="om-sa-tv-note">{reserve}</span>}
        {tokenNote && <span className="om-sa-tv-note">{tokenNote}</span>}
        {moreExpected && <span className="om-sa-tv-note">{t('Other items require separate confirmation.')}</span>}
      </div>
      {(errorInfo || overlapWarning) && (
        <div className="om-sa-tv-quote-error" role="alert">
          <RiAlertLine size={14} aria-hidden="true" />
          <span>{errorInfo?.message || overlapWarning}</span>
        </div>
      )}
      <div className="om-sa-approval-actions">
        {!canReview ? (
          focusAvailable && <Button variant="plain" type="button" className="om-sa-approval-btn" data-primary onClick={focusCanvas}>
            {t('Open canvas to confirm')}
          </Button>
        ) : checkingQuote ? (
          <Button variant="plain" type="button" className="om-sa-approval-btn" disabled={!checkFailed}
            onClick={() => { setCheckFailed(false); setCheckAttempt(n => n + 1); }}>
            {checkFailed ? t('Recheck quote') : t('Checking…')}
          </Button>
        ) : needsRefresh ? (
          <Button variant="plain" type="button" className="om-sa-approval-btn" data-primary disabled={locked}
            onClick={() => { void handleRefreshQuote(); }}>
            <RiRefreshLine size={15} aria-hidden="true" />
            {refreshing ? t('Refreshing quote…') : t('Refresh quote')}
          </Button>
        ) : (
          <Button variant="plain" type="button" className="om-sa-approval-btn" data-primary disabled={locked}
            onClick={() => { void handleConfirm(); }}>
            {locked
              ? t('Confirming…')
              : isTokenBilledOnly
                ? t('Confirm & run')
                : t('Confirm & run · {amount}', { amount: amountLabel })}
          </Button>
        )}
        {onAdjustTvQuote && (
          <Button variant="plain" type="button" className="om-sa-approval-btn" disabled={locked || continueDisabled} onClick={() =>
            onAdjustTvQuote(t('Before generating, revise this batch and quote it again. Changes:') + ' ')}>
            {t('Adjust plan')}
          </Button>
        )}
        {canReview && (!onAdjustTvQuote || checkFailed || errorInfo) && focusAction}
      </div>
      {onAdjustTvQuote && showPriceInAction && stageKey === 'Visual references' && showNames
        && nodeNames.length > 1 && !overlapWarning && !errorInfo && new Set(nodeNames).size === nodeNames.length && (
        <Button variant="plain" type="button" className="om-sa-approval-btn om-sa-tv-trial" data-quiet
          disabled={continueDisabled}
          onClick={() => onAdjustTvQuote(t('Please quote only “{name}” first. Wait for my confirmation before generating.', { name: nodeNames[0] }))}>
          {t('Quote only “{name}”', { name: nodeNames[0] })}
        </Button>
      )}
    </section>
  );
}
