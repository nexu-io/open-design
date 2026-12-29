/// <reference types="vite/client" />
import { isTrustedStripeCheckoutUrl, rechargeIntentUrl } from '@shared/link-billing';
import {
  DEFAULT_MIN_CUSTOM_USD,
  DEFAULT_PRESETS_USD,
  MAX_CUSTOM_RECHARGE_USD,
} from '@shared/prism-pricing';
import { apiFetch } from '../../api/transport';
import { external, getHost } from '../../host';
import { isCloud } from '@/api/cloud';
import { isHostChromeMode } from '../../utils/hostChrome';
import { createBalancePolling } from './balancePolling';
import { pricingText } from '../../i18n/pricing';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { createTrackingEntryId, trackEvent, trackUiClick } from '../../tracking/tracert';
import { pricingAmount, pricingContext } from '../../tracking/pricing';
import {
  accountIssue,
  createClientOperationId,
  createUseManagedPricingCms,
  createUseOffers,
  createUsePricingCms,
  readErrorCode,
  readErrorPayload,
  type ActiveDirectOrder,
  type CheckoutIssue,
  type OfferOptions,
  type PendingRecharge,
  type Wallet,
  type WalletIssue,
} from './billingHelpers';

export type { CheckoutIssue, OfferOptions, PendingRecharge };

export const amounts = [...DEFAULT_PRESETS_USD];
export const preview = import.meta.env.DEV && import.meta.env.MODE === 'pricing';
declare const __OPENTV_MOUNTED__: boolean;
const mounted = typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__;
export function canOpenPricingPage(standalone: boolean, hostChrome = false) {
  return !isCloud() && !mounted && standalone && !hostChrome && !isHostChromeMode();
}
export const usd = (value: number) => '$' + value.toLocaleString('en-US', {
  minimumFractionDigits: value % 1 === 0 ? 0 : 2,
  maximumFractionDigits: 2,
});
const scenario = preview ? new URLSearchParams(window.location.search).get('account') : null;
const guestPreview = scenario === 'guest';
const sample: Wallet = {
  workspaceId: 'preview', workspaceName: 'Personal workspace', balanceCents: 2000,
  firstTopUp: scenario !== 'repeat' && scenario !== 'inactive', bonusCents: {},
  repeatCampaign: scenario === 'repeat' ? { startsAt: '2000-01-01T00:00:00Z', endsBefore: '2100-01-01T00:00:00Z' } : undefined,
};

export const useOffers = createUseOffers(preview);
export const usePricingCms = createUsePricingCms(preview);
const useManagedPricingCms = createUseManagedPricingCms(preview);

const PENDING_RECHARGE_TTL_MS = 10 * 60_000;

function loginInProgress(state: ReturnType<typeof useAppStore.getState>) {
  return state.loginPolling || state.loginNotice === 'starting';
}

function useWallet() {
  const loggingIn = useAppStore(loginInProgress);
  const loginIncomplete = useAppStore(s => s.loginIncomplete);
  const account = useAppStore(s => s.accountStatus);
  const standalone = useAppStore(s => s.standalone);
  const toast = useAppStore(s => s.pushToast);
  const locale = useAppStore(s => s.locale);
  const t = pricingText(locale);
  const enabled = useAppStore(s => s.runtimeConfig.featureFlags.pricingPageEnabled) && canOpenPricingPage(standalone);
  const signedIn = preview ? !guestPreview : !!account?.signedIn;
  const workspaceConfirmationRequired = !preview && Boolean(account?.workspaceConfirmationRequired);
  const scope = signedIn ? account?.accountScope : undefined;
  const workspaceId = account?.workspaceId;
  const [result, setResult] = useState<{ scope: string; wallet?: Wallet; issue?: WalletIssue }>();
  const [bonusOverrides, setBonusOverrides] = useState<{ scope: string; workspaceId: string; byAmount: Record<number, number> }>();
  const { pricingConfigVersion, cmsConfig, cmsReady, mountPricingSurface, bumpPricingConfig, syncObservedCheckoutMode } =
    useManagedPricingCms(locale, enabled);
  const [pending, setPending] = useState<number | 'custom' | 'login'>();
  const [pendingRecharge, setPendingRecharge] = useState<PendingRecharge>();
  const [refreshing, setRefreshing] = useState(false);
  const lock = useRef(false);
  const polling = useRef<ReturnType<typeof createBalancePolling> | null>(null);
  const activeOrdersRef = useRef<Map<string, ActiveDirectOrder>>(new Map());
  const lastIdentityRef = useRef<{ userId?: string; email?: string }>({});
  const setActiveOrder = (wsId: string, order: ActiveDirectOrder) => {
    const map = activeOrdersRef.current;
    map.delete(wsId);
    if (map.size >= 32) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(wsId, order);
  };
  const lastKnownBalanceRef = useRef<{ scope: string; workspaceId: string; balanceCents: number; promoKey: string } | null>(null);
  const lastAccountSyncAtRef = useRef(0);
  const syncAccountBalance = (force = false) => {
    const now = Date.now();
    if (!force && now - lastAccountSyncAtRef.current < 500) return;
    lastAccountSyncAtRef.current = now;
    void useAppStore.getState().refreshAccount(true, { skipModels: true });
  };
  const syncAccountBalanceRef = useRef(syncAccountBalance);
  syncAccountBalanceRef.current = syncAccountBalance;
  const tRef = useRef(t);
  tRef.current = t;
  const wasSignedIn = useRef(signedIn);
  const wasLoggingIn = useRef(loggingIn);
  const cached = !workspaceConfirmationRequired && scope && result?.scope === scope && result.wallet?.workspaceId === workspaceId
    ? result.wallet
    : undefined;
  const activeOverrides = scope && workspaceId && bonusOverrides?.scope === scope && bonusOverrides.workspaceId === workspaceId
    ? bonusOverrides.byAmount
    : undefined;
  const wallet = useMemo(() => (
    preview
      ? (guestPreview ? undefined : sample)
      : cached && activeOverrides
        ? { ...cached, bonusCents: { ...cached.bonusCents, ...activeOverrides } }
        : cached
  ), [cached, activeOverrides]);
  const issue = preview || !signedIn ? undefined
    : workspaceConfirmationRequired || !scope || !workspaceId ? 'workspaceChanged'
    : result?.scope === scope ? result.issue : undefined;
  const stale = !!issue;

  useEffect(() => {
    if (wasSignedIn.current && !signedIn) {
      setPendingRecharge(undefined);
    }
    wasSignedIn.current = signedIn;
  }, [signedIn]);

  useEffect(() => {
    if (loginIncomplete || (wasLoggingIn.current && !loggingIn && !signedIn)) {
      setPendingRecharge(undefined);
    }
    wasLoggingIn.current = loggingIn;
  }, [loginIncomplete, loggingIn, signedIn]);

  useEffect(() => {
    if (!pendingRecharge) return;
    const remaining = pendingRecharge.expiresAt - Date.now();
    if (remaining <= 0) {
      setPendingRecharge(undefined);
      return;
    }
    const timer = window.setTimeout(() => setPendingRecharge(undefined), remaining);
    return () => window.clearTimeout(timer);
  }, [pendingRecharge]);

  useEffect(() => {
    if (wallet && wallet.canRecharge === false) {
      setPendingRecharge(undefined);
    }
  }, [wallet]);

  useEffect(() => {
    if (!signedIn) {
      activeOrdersRef.current.clear();
      lastIdentityRef.current = {};
      return;
    }
    const nextUserId = account?.userId?.trim() || undefined;
    const nextEmail = account?.email?.trim().toLowerCase() || undefined;
    const prev = lastIdentityRef.current;
    const identityChanged = Boolean(
      (prev.userId && nextUserId && prev.userId !== nextUserId) ||
      (prev.email && nextEmail && prev.email !== nextEmail),
    );
    if (identityChanged) {
      activeOrdersRef.current.clear();
      lastIdentityRef.current = { userId: nextUserId, email: nextEmail };
    } else {
      lastIdentityRef.current = {
        userId: nextUserId ?? prev.userId,
        email: nextEmail ?? prev.email,
      };
    }
  }, [signedIn, account?.userId, account?.email]);

  useEffect(() => {
    setResult(undefined);
    setBonusOverrides(undefined);
    setRefreshing(false);
    lastKnownBalanceRef.current = null;
    if (!enabled || preview || !scope || !workspaceId || workspaceConfirmationRequired) return;
    const existingForWorkspace = activeOrdersRef.current.get(workspaceId);
    if (existingForWorkspace) {
      existingForWorkspace.scope = scope;
    }
    const controller = createBalancePolling({
      window,
      document,
      hasPendingOrder: () => Boolean(activeOrdersRef.current.get(workspaceId)?.operationId),
      onCheckoutTimeout() {
        const tracked = activeOrdersRef.current.get(workspaceId);
        if (!tracked?.operationId) return;
        // Only show delayed-credit notice when payment was actually observed or status checks failed.
        if (tracked.paidObserved || tracked.statusUncertain) {
          toast(tRef.current.rechargeDelayed, 'info');
        }
      },
      async refresh(signal, pollOptions) {
        setRefreshing(true);
        const readBalanceJson = async (reconcile = false): Promise<Wallet | 'issue' | 'error'> => {
          const res = await apiFetch(reconcile ? '/billing/balance?reconcile=1' : '/billing/balance', {
            signal, headers: { 'X-OpenTV-Account-Scope': scope }, cache: 'no-store',
          });
          if (signal.aborted) return 'error';
          const errorCode = res.status === 409 ? await readErrorCode(res) : undefined;
          if (signal.aborted) return 'error';
          const problem = accountIssue(res.status, errorCode);
          if (problem) {
            if (problem === 'accountChanged' || problem === 'expired') {
              activeOrdersRef.current.clear();
            } else {
              activeOrdersRef.current.delete(workspaceId);
            }
            controller.clearCheckout();
            setResult({ scope, issue: problem });
            return 'issue';
          }
          if (!res.ok) {
            setResult(prev => ({ scope, wallet: prev?.scope === scope ? prev.wallet : undefined,
              issue: res.status === 429 ? 'rateLimited' : 'stale' }));
            return 'error';
          }
          const data: Wallet = await res.json();
          if (signal.aborted) return 'error';
          if (data.workspaceId !== workspaceId || !Number.isSafeInteger(data.balanceCents)) {
            setResult({ scope, issue: data.workspaceId !== workspaceId ? 'workspaceChanged' : 'stale' });
            return 'issue';
          }
          setResult({ scope, wallet: data });
          const promoKey = `${Boolean(data.firstTopUp)}:${data.firstRechargeMaxUsd ?? ''}:${data.repeatCampaign?.startsAt ?? ''}:${data.repeatCampaign?.endsBefore ?? ''}`;
          const prevKnown = lastKnownBalanceRef.current;
          const sameKnown = Boolean(prevKnown && prevKnown.scope === scope && prevKnown.workspaceId === workspaceId);
          const balanceChanged = Boolean(sameKnown && prevKnown!.balanceCents !== data.balanceCents);
          const promoChanged = Boolean(sameKnown && prevKnown!.promoKey !== promoKey);
          const storedCloudUsd = useAppStore.getState().accountStatus?.billing?.balanceUsd;
          const cloudLagsBehindApiWallet =
            !prevKnown && typeof storedCloudUsd === 'number' && data.balanceCents / 100 > storedCloudUsd + 0.0001;
          lastKnownBalanceRef.current = { scope, workspaceId, balanceCents: data.balanceCents, promoKey };
          if (promoChanged) {
            setBonusOverrides(undefined);
          }
          if (data.settledCreditOperationId) {
            syncAccountBalanceRef.current(true);
          } else if (balanceChanged || cloudLagsBehindApiWallet) {
            syncAccountBalanceRef.current(balanceChanged);
          }
          return data;
        };

        try {
          const walletData = await readBalanceJson(Boolean(pollOptions?.reconcile));
          if (typeof walletData !== 'object') {
            const pendingOrder = activeOrdersRef.current.get(workspaceId);
            if (walletData === 'error' && !signal.aborted && pendingOrder?.operationId) {
              pendingOrder.statusUncertain = true;
            }
            return;
          }
          if (walletData.settledCreditOperationId) {
            const trackedSettled = activeOrdersRef.current.get(workspaceId);
            const matchesTracked = Boolean(
              trackedSettled &&
              (!trackedSettled.operationId ||
                trackedSettled.operationId.toLowerCase() === walletData.settledCreditOperationId.toLowerCase()),
            );
            setBonusOverrides(undefined);
            if (!trackedSettled || matchesTracked) {
              controller.clearCheckout();
            }
            if (matchesTracked) {
              activeOrdersRef.current.delete(workspaceId);
              if (!signal.aborted) {
                toast(tRef.current.rechargeCredited, 'success');
              }
            }
            return walletData.balanceCents;
          }
          let checkedPendingInBalance = false;
          if (walletData.pendingOperation?.operationId) {
            const pendingOp = walletData.pendingOperation;
            const existing = activeOrdersRef.current.get(workspaceId);
            if (!existing || existing.operationId?.toLowerCase() !== pendingOp.operationId.toLowerCase()) {
              setActiveOrder(workspaceId, {
                scope,
                workspaceId,
                amount: pendingOp.amountUsd ?? 0,
                expectedBonusCents: pendingOp.expectedBonusCents ?? 0,
                clientOperationId: pendingOp.clientOperationId ?? createClientOperationId(),
                operationId: pendingOp.operationId,
                baselineBalanceCents: walletData.balanceCents,
                paidObserved: pendingOp.paymentStatus === 'paid',
                statusUncertain: false,
              });
              controller.startCheckoutPolling();
            } else if (pendingOp.paymentStatus === 'paid' && !existing.paidObserved) {
              existing.paidObserved = true;
              existing.statusUncertain = false;
              controller.startCheckoutPolling();
            }
            checkedPendingInBalance = Boolean(pendingOp.paymentStatus);
          }
          const tracked = activeOrdersRef.current.get(workspaceId);
          if (!checkedPendingInBalance && tracked?.operationId && tracked.scope === scope && tracked.workspaceId === workspaceId) {
            const opId = tracked.operationId;
            try {
              const statusRes = await apiFetch(`/billing/recharge/${encodeURIComponent(opId)}`, {
                signal, headers: { 'X-OpenTV-Account-Scope': scope }, cache: 'no-store',
              });
              if (signal.aborted || activeOrdersRef.current.get(workspaceId)?.operationId !== opId) {
                return walletData.balanceCents;
              }
              if (statusRes.status === 404) {
                activeOrdersRef.current.delete(workspaceId);
                controller.clearCheckout();
              } else {
                const statusErrorCode = statusRes.status === 409 ? await readErrorCode(statusRes) : undefined;
                if (signal.aborted || activeOrdersRef.current.get(workspaceId)?.operationId !== opId) {
                  return walletData.balanceCents;
                }
                const problem = accountIssue(statusRes.status, statusErrorCode);
                if (problem) {
                  if (problem === 'accountChanged' || problem === 'expired') {
                    activeOrdersRef.current.clear();
                  } else {
                    activeOrdersRef.current.delete(workspaceId);
                  }
                  controller.clearCheckout();
                  setResult({ scope, issue: problem });
                  return;
                }
                if (statusRes.ok) {
                  const statusData = (await statusRes.json()) as {
                    operationId?: string;
                    paymentStatus?: string;
                    entitlementStatus?: string;
                  };
                  if (signal.aborted || activeOrdersRef.current.get(workspaceId)?.operationId !== opId) {
                    return walletData.balanceCents;
                  }
                  const paid = statusData.paymentStatus === 'paid';
                  const applied = statusData.entitlementStatus === 'applied';
                  if (paid && applied) {
                    activeOrdersRef.current.delete(workspaceId);
                    setBonusOverrides(undefined);
                    controller.clearCheckout();
                    let finalBalance = walletData.balanceCents;
                    let balanceRefreshed = false;
                    try {
                      const refreshed = await readBalanceJson();
                      if (typeof refreshed === 'object') {
                        finalBalance = refreshed.balanceCents;
                        balanceRefreshed = true;
                      }
                    } catch (error) {
                      if (!signal.aborted) {
                        setResult(prev => ({
                          scope,
                          wallet: prev?.scope === scope ? prev.wallet : undefined,
                          issue: error instanceof TypeError ? 'network' : 'stale',
                        }));
                      }
                    }
                    if (!signal.aborted) {
                      if (balanceRefreshed) {
                        syncAccountBalanceRef.current(true);
                        toast(tRef.current.rechargeCredited, 'success');
                      } else {
                        toast(tRef.current.rechargeCreditedRefreshPending, 'info');
                      }
                    }
                    return finalBalance;
                  }
                  if (statusData.paymentStatus === 'expired' || statusData.paymentStatus === 'failed') {
                    activeOrdersRef.current.delete(workspaceId);
                    controller.clearCheckout();
                  } else if (paid) {
                    const firstPaid = !tracked.paidObserved;
                    tracked.paidObserved = true;
                    tracked.statusUncertain = false;
                    if (firstPaid) controller.startCheckoutPolling();
                  } else {
                    tracked.statusUncertain = false;
                  }
                } else {
                  tracked.statusUncertain = true;
                }
              }
            } catch {
              // fail-open: keep polling on transient status check errors.
              if (!signal.aborted && activeOrdersRef.current.get(workspaceId)?.operationId === opId) {
                tracked.statusUncertain = true;
              }
            }
          }
          return walletData.balanceCents;
        } catch (error) {
          if (!signal.aborted) {
            const pendingOrder = activeOrdersRef.current.get(workspaceId);
            if (pendingOrder?.operationId) {
              pendingOrder.statusUncertain = true;
            }
            setResult(prev => ({ scope, wallet: prev?.scope === scope ? prev.wallet : undefined,
              issue: error instanceof TypeError ? 'network' : 'stale' }));
          }
        } finally {
          if (!signal.aborted) setRefreshing(false);
        }
      },
    });
    polling.current = controller;
    if (existingForWorkspace?.operationId) {
      if (existingForWorkspace.paidObserved || existingForWorkspace.statusUncertain) {
        controller.startCheckoutPolling();
      } else {
        controller.markCheckout();
      }
    }
    return () => {
      controller.dispose();
      polling.current = null;
    };
  }, [enabled, scope, workspaceId, workspaceConfirmationRequired, toast]);

  async function signIn(source: number | 'custom' | 'login', entryId?: string): Promise<CheckoutIssue | undefined> {
    if (lock.current || loginInProgress(useAppStore.getState())) return;
    lock.current = true;
    setPending(source);
    try {
      const hookId = source === 'login' && issue === 'expired' ? 'session_expired_401' : 'pricing_modal_signin';
      const started = await useAppStore.getState().loginOpenDesign({
        hookId, entryId, inlineError: true,
      });
      if (!started) return 'loginFailed';
      if (useAppStore.getState().accountStatus?.signedIn) {
        polling.current?.refresh({ force: true });
      }
    } catch {
      return 'loginFailed';
    } finally {
      lock.current = false;
      setPending(undefined);
    }
  }

  async function checkout(amount: number, kind: 'preset' | 'custom', bonusCents?: number): Promise<CheckoutIssue | undefined> {
    if (!enabled || lock.current) return;
    if (!Number.isSafeInteger(amount) || amount < DEFAULT_MIN_CUSTOM_USD || amount > MAX_CUSTOM_RECHARGE_USD) return 'selectionInvalid';
    if (guestPreview) { toast(t.guest); return; }
    if (preview) { toast(t.demo.replace('{amount}', usd(amount))); return; }
    // Browser authorization can outlive the login POST and its local lock.
    if (!signedIn && loginInProgress(useAppStore.getState())) return;
    const entryId = createTrackingEntryId();
    const blocked = !wallet?.canRecharge || !scope || stale || workspaceConfirmationRequired;
    trackUiClick('pricing', 'top_up', {
      entry_id: entryId,
      ...pricingContext(signedIn, stale ? undefined : wallet),
      ...pricingAmount(kind, amount, bonusCents),
      next_step: !signedIn ? 'login' : blocked ? 'blocked' : 'amr',
      nav_target: signedIn && blocked ? 'none' : 'external',
    });
    if (!signedIn) {
      setPendingRecharge({ amount, kind, expiresAt: Date.now() + PENDING_RECHARGE_TTL_MS });
      const loginIssue = await signIn(kind === 'custom' ? kind : amount, entryId);
      if (loginIssue) setPendingRecharge(undefined);
      return loginIssue;
    }
    if (blocked) return 'unavailable';
    setPendingRecharge(undefined);
    lock.current = true;
    setPending(kind === 'custom' ? kind : amount);
    const controller = polling.current;
    const expectedBonusCents =
      typeof bonusCents === 'number' && Number.isSafeInteger(bonusCents) && bonusCents >= 0 ? bonusCents : 0;
    const existingOrder = activeOrdersRef.current.get(wallet.workspaceId) ?? null;
    const sameAmountOrder =
      existingOrder &&
      existingOrder.amount === amount &&
      existingOrder.expectedBonusCents === expectedBonusCents
        ? existingOrder
        : null;
    const previousOperationId =
      sameAmountOrder
        ? sameAmountOrder.pendingCancelOperationId
        : (existingOrder?.operationId ?? existingOrder?.pendingCancelOperationId);
    const clientOperationId = sameAmountOrder?.clientOperationId ?? createClientOperationId();
    const attemptOrder: ActiveDirectOrder = {
      scope,
      workspaceId: wallet.workspaceId,
      amount,
      expectedBonusCents,
      clientOperationId,
      operationId: sameAmountOrder?.operationId,
      pendingCancelOperationId: previousOperationId,
      baselineBalanceCents: existingOrder?.baselineBalanceCents ?? wallet.balanceCents,
    };
    let tab: Window | null = null;
    let stage: 'prepare' | 'popup' | 'request' | 'response' | 'scope_changed' | 'open' | 'dispatched' = 'prepare';
    let requestSent = false;
    let aborted = false;
    try {
      const host = getHost();
      const native = host.available(external);
      if (!native) {
        // Reserve the tab while the click still has transient user activation.
        stage = 'popup';
        tab = window.open('about:blank', '_blank');
        if (!tab) throw new Error('Top-up tab blocked');
        tab.opener = null;
        const meta = tab.document.createElement('meta');
        meta.name = 'referrer';
        meta.content = 'no-referrer';
        tab.document.head.append(meta);
      }
      // Record the in-flight attempt after popup reservation succeeds so retries reuse the
      // same clientOperationId and carry forward any pendingCancelOperationId.
      setActiveOrder(wallet.workspaceId, attemptOrder);
      stage = 'request';
      requestSent = true;
      const res = await apiFetch('/billing/recharge', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-OpenTV-Account-Scope': scope },
        body: JSON.stringify({
          workspaceId: wallet.workspaceId,
          amountUsd: amount,
          expectedBonusCents,
          clientOperationId,
          ...(previousOperationId ? { previousOperationId } : {}),
          locale,
        }),
      });
      if (controller !== polling.current) {
        stage = 'scope_changed';
        return;
      }
      if (!res.ok) {
        if (res.status === 409) {
          const payload = await readErrorPayload(res);
          const conflictCode = typeof payload?.error === 'string' ? payload.error : undefined;
          if (controller !== polling.current) {
            stage = 'scope_changed';
            return;
          }
          if (conflictCode === 'offer_changed') {
            stage = 'response';
            aborted = true;
            activeOrdersRef.current.delete(wallet.workspaceId);
            controller?.clearCheckout();
            tab?.close();
            tab = null;
            const rawActual = payload?.actualBonusCents;
            if (typeof rawActual === 'number' && Number.isSafeInteger(rawActual) && rawActual >= 0) {
              setBonusOverrides(prev => ({
                scope,
                workspaceId: wallet.workspaceId,
                byAmount: {
                  ...(prev?.scope === scope && prev.workspaceId === wallet.workspaceId ? prev.byAmount : {}),
                  [amount]: rawActual,
                },
              }));
            } else {
              setBonusOverrides(prev => {
                if (!prev || prev.scope !== scope || prev.workspaceId !== wallet.workspaceId || !(amount in prev.byAmount)) return prev;
                const { [amount]: _removed, ...rest } = prev.byAmount;
                return Object.keys(rest).length > 0 ? { ...prev, byAmount: rest } : undefined;
              });
            }
            bumpPricingConfig();
            await controller?.refresh({ force: true });
            if (controller === polling.current) return 'offerChanged';
            return;
          }
          if (conflictCode === 'order_conflict') {
            activeOrdersRef.current.delete(wallet.workspaceId);
            controller?.clearCheckout();
            tab?.close();
            tab = null;
            await controller?.refresh({ force: true });
            if (controller === polling.current) return 'unavailable';
            return;
          }
          if (conflictCode === 'account_changed') {
            stage = 'scope_changed';
            activeOrdersRef.current.clear();
            controller?.clearCheckout();
            setResult({ scope, issue: 'accountChanged' });
            return;
          }
          if (conflictCode === 'workspace_changed') {
            stage = 'scope_changed';
            if (existingOrder) setActiveOrder(wallet.workspaceId, existingOrder);
            else activeOrdersRef.current.delete(wallet.workspaceId);
            controller?.clearCheckout();
            setResult({ scope, issue: 'workspaceChanged' });
            // Close the reserved tab now. A successful wallet refresh must not silently
            // discard the interrupted selection or automatically restart checkout.
            tab?.close();
            tab = null;
            await controller?.refresh({ force: true });
            if (controller === polling.current) return 'workspaceRetry';
            return;
          }
          activeOrdersRef.current.delete(wallet.workspaceId);
          controller?.clearCheckout();
          setResult({ scope, issue: 'workspaceChanged' });
          return;
        }
        const problem = accountIssue(res.status);
        if (problem) {
          if (problem === 'expired' || problem === 'accountChanged') {
            activeOrdersRef.current.clear();
          } else {
            activeOrdersRef.current.delete(wallet.workspaceId);
          }
          controller?.clearCheckout();
          setResult({ scope, issue: problem });
          return;
        }
        if (res.status === 400) {
          if (existingOrder) setActiveOrder(wallet.workspaceId, existingOrder);
          else activeOrdersRef.current.delete(wallet.workspaceId);
          void controller?.refresh({ force: true });
          return 'selectionInvalid';
        }
        if (res.status === 502) {
          const payload: unknown = await res.json().catch(() => {
            // fail-open: treat non-JSON 502 bodies as transient upstream errors and preserve order idempotency.
            return null;
          });
          const badResponseCode =
            payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
              ? payload.error
              : undefined;
          if (badResponseCode === 'invalid_checkout_url' || badResponseCode === 'invalid_intent') {
            activeOrdersRef.current.delete(wallet.workspaceId);
          }
          return 'unavailable';
        }
        if (res.status === 429) return 'rateLimited';
        if (res.status === 503) bumpPricingConfig();
        return 'unavailable';
      }
      stage = 'response';
      const data = (await res.json()) as Record<string, unknown>;
      if (!controller || controller !== polling.current) {
        stage = 'scope_changed';
        return;
      }
      if (data.mode === 'already_paid') {
        syncObservedCheckoutMode('direct');
        tab?.close();
        tab = null;
        aborted = true;
        const paidOpId = typeof data.operationId === 'string' && data.operationId.trim()
          ? data.operationId.trim()
          : previousOperationId;
        const paymentStatus = typeof data.paymentStatus === 'string' ? data.paymentStatus : 'paid';
        const entitlementStatus = typeof data.entitlementStatus === 'string' ? data.entitlementStatus : undefined;
        const baseline = existingOrder?.baselineBalanceCents ?? wallet.balanceCents;
        if (paymentStatus === 'paid' && entitlementStatus === 'applied') {
          activeOrdersRef.current.delete(wallet.workspaceId);
          setBonusOverrides(undefined);
          controller.clearCheckout();
          const refreshedBalance = await controller.refresh({ force: true });
          if (controller !== polling.current) return;
          if (typeof refreshedBalance === 'number') {
            syncAccountBalanceRef.current(true);
            toast(tRef.current.rechargeCredited, 'success');
          } else {
            toast(tRef.current.rechargeCreditedRefreshPending, 'info');
          }
          return;
        }
        if (paidOpId) {
          const trackedOrder: ActiveDirectOrder = {
            ...attemptOrder,
            amount: existingOrder?.amount ?? amount,
            expectedBonusCents: existingOrder?.expectedBonusCents ?? expectedBonusCents,
            clientOperationId: existingOrder?.clientOperationId ?? attemptOrder.clientOperationId,
            operationId: paidOpId,
            pendingCancelOperationId: undefined,
            baselineBalanceCents: baseline,
            paidObserved: paymentStatus === 'paid',
            statusUncertain: false,
          };
          setActiveOrder(wallet.workspaceId, trackedOrder);
          await controller.refresh({ force: true });
          if (controller !== polling.current) return;
          if (activeOrdersRef.current.get(wallet.workspaceId) === trackedOrder) {
            controller.startCheckoutPolling();
            toast(tRef.current.rechargeDelayed, 'info');
          }
        } else {
          activeOrdersRef.current.delete(wallet.workspaceId);
          controller.clearCheckout();
          await controller.refresh({ force: true });
          if (controller !== polling.current) return;
          toast(tRef.current.rechargeDelayed, 'info');
        }
        return;
      }
      let url: string;
      if (data.mode === 'direct') {
        const operationId = typeof data.operationId === 'string' ? data.operationId.trim() : '';
        if (!operationId || !isTrustedStripeCheckoutUrl(data.checkoutUrl)) {
          activeOrdersRef.current.delete(wallet.workspaceId);
          throw new Error('Invalid checkout URL');
        }
        syncObservedCheckoutMode('direct');
        setActiveOrder(wallet.workspaceId, {
          ...attemptOrder,
          operationId,
          pendingCancelOperationId: undefined,
          paidObserved: false,
          statusUncertain: false,
        });
        url = data.checkoutUrl;
      } else {
        const intentId = typeof data.intentId === 'string' ? data.intentId.trim() : '';
        if (!intentId) throw Error();
        activeOrdersRef.current.delete(wallet.workspaceId);
        syncObservedCheckoutMode('console');
        url = rechargeIntentUrl(intentId, typeof data.loginBaseUrl === 'string' ? data.loginBaseUrl : undefined);
      }
      stage = 'open';
      if (native) {
        const opened = await host.invoke<{ ok: boolean }>(external, 'openExternal', { url });
        if (!opened.ok || !opened.data.ok) throw Error();
      } else {
        if (!tab || tab.closed || tab.location.href !== 'about:blank') throw new Error('Top-up tab unavailable');
        tab.location.replace(url);
        tab = null;
      }
      stage = 'dispatched';
      controller.markCheckout();
    } catch {
      if (controller !== polling.current) {
        stage = 'scope_changed';
        return;
      }
      if (stage === 'popup') return 'popupBlocked';
      if (stage === 'request') return 'network';
      if (stage === 'open') return 'failed';
      return 'unavailable';
    } finally {
      tab?.close();
      lock.current = false;
      setPending(undefined);
      // Dispatch only. The client cannot observe AMR/Stripe page load or payment completion here.
      trackEvent('external_navigation_result', {
        page: 'pricing', target: 'amr_recharge', entry_id: entryId, request_sent: requestSent,
        result: stage === 'dispatched' ? 'dispatched' : (stage === 'scope_changed' || aborted) ? 'aborted' : 'failed',
        stage,
      });
    }
  }
  return {
    wallet, workspaceId, busy: pending !== undefined || !enabled || loggingIn, pending, checkout, signIn, locale, t, signedIn, stale, issue,
    pendingRecharge, clearPendingRecharge: () => setPendingRecharge(undefined), pricingConfigVersion, cmsConfig, cmsReady, mountPricingSurface,
    refreshing, refresh: () => {
      bumpPricingConfig();
      const pendingRefresh = polling.current?.refresh({ force: true, reconcile: true });
      if (!pendingRefresh) {
        syncAccountBalanceRef.current();
        return undefined;
      }
      return pendingRefresh.finally(() => syncAccountBalanceRef.current());
    },
  };
}

const Billing = createContext<ReturnType<typeof useWallet> | null>(null);
function StandaloneBilling({ children }: { children: ReactNode }) {
  return <Billing.Provider value={useWallet()}>{children}</Billing.Provider>;
}

export function BillingProvider({ children }: { children: ReactNode }) {
  return mounted ? children : <StandaloneBilling>{children}</StandaloneBilling>;
}

export function useDisplayedWallet() {
  return useContext(Billing)?.wallet;
}
export function useBilling() {
  const billing = useContext(Billing);
  if (!billing) throw Error('Missing BillingProvider');
  const { mountPricingSurface } = billing;
  useEffect(() => mountPricingSurface(), [mountPricingSurface]);
  return billing;
}
