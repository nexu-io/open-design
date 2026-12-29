import type { CloudAccountSummary } from './cloudAccountTypes';
import { normalizePlanTier, resolveBillingInterval } from './yearEndFlagships';

/** Use the live summary for both the offer and its checkout binding. */
export function upgradeReadiness(account: CloudAccountSummary | null, hosted: boolean, options?: { annualOffer: boolean }) {
  if (account?.state === 'signed-out') return 'ready';
  if (account?.state !== 'signed-in') return 'pending';
  if (hosted && account.authMode !== 'dev' && (!account.appUserId?.trim() || !account.activeWorkspace?.externalWorkspaceId?.trim())) {
    return 'pending';
  }
  const tier = normalizePlanTier(account.plan);
  if (account.billingUnavailable || !tier || tier === 'other') return 'generic';
  if (options?.annualOffer && tier !== 'free' && !resolveBillingInterval(account)) return 'generic';
  return 'ready';
}
