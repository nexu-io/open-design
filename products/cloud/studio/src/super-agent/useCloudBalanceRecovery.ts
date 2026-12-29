import { useCallback, useEffect, useRef, useState } from 'react';
import { classifyBalanceGateAudience } from '../../../shared/plan-audience';
import type { AccountSummary } from '../../../shared/provider-directory';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { useAccountSummary } from '../motion/AccountSettings';
import { quotaShare } from '../motion/BalanceEntry';
import { readAccountPlan } from '../motion/entitlementAttribution';
import { notifyProvidersChanged } from '../motion/useProviderDirectory';

const POLL_INTERVAL_MS = 5000;
const MAX_POLL_ATTEMPTS = 36; // 3 minutes
const RETURN_CHECK_THROTTLE_MS = 1500;

type BalanceRecoveryBaseline =
  | { state: 'signed-in'; plan: string | undefined; balance: number | null; quota: number | null }
  | { state: 'signed-out' };

function parseBalanceNumber(balance: string | null | undefined): number | null {
  if (typeof balance !== 'string' || balance.trim() === '') return null;
  const num = Number(balance);
  return Number.isFinite(num) ? num : null;
}

function captureBalanceBaseline(account: AccountSummary | null | undefined): BalanceRecoveryBaseline | null {
  if (!account) return null;
  if (account.state === 'signed-in' && !account.billingUnavailable) {
    return {
      state: 'signed-in',
      plan: readAccountPlan(account),
      balance: parseBalanceNumber(account.balance),
      quota: quotaShare(account.quota),
    };
  }
  if (account.state === 'signed-out') {
    return { state: 'signed-out' };
  }
  return null;
}

function hasBalanceRecoveryImproved(
  baseline: BalanceRecoveryBaseline | null,
  updated: AccountSummary | null | undefined,
): boolean {
  if (!baseline || !updated || updated.state !== 'signed-in' || updated.billingUnavailable) return false;
  const nextPlan = readAccountPlan(updated);
  const nextBalance = parseBalanceNumber(updated.balance);
  const nextQuota = quotaShare(updated.quota);
  if (baseline.state === 'signed-out') {
    return (nextBalance !== null && nextBalance > 0) || classifyBalanceGateAudience(nextPlan) === 'paid';
  }
  if (baseline.plan && nextPlan && nextPlan !== baseline.plan) return true;
  if (baseline.balance !== null && nextBalance !== null && nextBalance > baseline.balance) return true;
  return baseline.quota !== null && nextQuota !== null && nextQuota > baseline.quota;
}

/**
 * Preserves automatic chat recovery when Cloud Web balance-gate anchors open
 * hosted Pricing / Recharge in another tab without opening MonetizationGateModal.
 */
export function useCloudBalanceRecovery({
  enabled,
  account,
  onRecovered,
}: {
  enabled: boolean;
  account: AccountSummary | null | undefined;
  onRecovered?: () => void | Promise<unknown>;
}) {
  // Keep enabled=false so external motion:account-changed broadcasts never supersede our billing refresh.
  const { refresh } = useAccountSummary({ eager: false, enabled: false });
  const [armed, setArmed] = useState(false);
  const [armSeq, setArmSeq] = useState(0);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const accountRef = useRef(account);
  accountRef.current = account;
  const onRecoveredRef = useRef(onRecovered);
  onRecoveredRef.current = onRecovered;

  const baselineRef = useRef<BalanceRecoveryBaseline | null>(null);
  const checkInFlightRef = useRef(false);
  const recoveredRef = useRef(false);
  const pollAttemptsRef = useRef(0);
  const lastReturnCheckAtRef = useRef(0);

  const triggerRecovered = useCallback(() => {
    if (recoveredRef.current) return;
    const callback = onRecoveredRef.current;
    if (!callback) return;
    recoveredRef.current = true;
    notifyProvidersChanged();
    void Promise.resolve()
      .then(() => callback())
      .then(() => {
        if (mountedRef.current) setArmed(false);
      })
      .catch(() => {
        recoveredRef.current = false;
      });
  }, []);

  const evaluateSnapshot = useCallback((updated: AccountSummary | null | undefined) => {
    if (!baselineRef.current) {
      baselineRef.current = captureBalanceBaseline(updated);
      return;
    }
    if (hasBalanceRecoveryImproved(baselineRef.current, updated)) {
      triggerRecovered();
    }
  }, [triggerRecovered]);

  const checkNow = useCallback(async () => {
    if (checkInFlightRef.current || recoveredRef.current) return;
    checkInFlightRef.current = true;
    try {
      const updated = await refresh(true);
      evaluateSnapshot(updated);
    } catch {
      // fail-open: transient billing refresh failures leave recovery armed for the next return or poll.
    } finally {
      checkInFlightRef.current = false;
    }
  }, [refresh, evaluateSnapshot]);

  // Also react if another host (e.g. EntitlementModalHost) already refreshed the shared account store.
  useEffect(() => {
    if (!armed || !enabled || recoveredRef.current) return;
    evaluateSnapshot(account);
  }, [armed, enabled, account, evaluateSnapshot]);

  // Visibility-aware bounded polling: pauses automatically while the checkout tab hides this tab
  // and immediately re-checks on visibilitychange when the user returns.
  useVisibilityPolling(
    async () => {
      if (recoveredRef.current) return;
      pollAttemptsRef.current += 1;
      if (pollAttemptsRef.current > MAX_POLL_ATTEMPTS) {
        if (mountedRef.current) setArmed(false);
        return;
      }
      lastReturnCheckAtRef.current = Date.now();
      await checkNow();
    },
    {
      enabled: armed && enabled,
      intervalMs: POLL_INTERVAL_MS,
      immediate: false,
      runWhenHidden: false,
      resetKey: armSeq,
    },
  );

  // Focus / pageshow covers side-by-side windows where document.hidden never flipped.
  useEffect(() => {
    if (!armed || !enabled) return;
    const onReturn = () => {
      if (document.hidden || recoveredRef.current) return;
      const now = Date.now();
      if (now - lastReturnCheckAtRef.current < RETURN_CHECK_THROTTLE_MS) return;
      lastReturnCheckAtRef.current = now;
      void checkNow();
    };

    window.addEventListener('focus', onReturn);
    window.addEventListener('pageshow', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      window.removeEventListener('pageshow', onReturn);
    };
  }, [armed, enabled, checkNow]);

  const armRecovery = useCallback(() => {
    if (!enabled || !onRecoveredRef.current || recoveredRef.current) return;
    baselineRef.current = captureBalanceBaseline(accountRef.current);
    pollAttemptsRef.current = 0;
    lastReturnCheckAtRef.current = 0;
    setArmSeq(seq => seq + 1);
    setArmed(true);
  }, [enabled]);

  return { armRecovery };
}
