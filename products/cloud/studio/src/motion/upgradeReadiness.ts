import { getHostedSubscriptionAccount, type HostedAccountSummary } from './accountOffer';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import { normalizePlanTier, resolveBillingInterval } from './yearEndFlagships';

/** Use the live summary for both the offer and its checkout binding. */
export function upgradeReadiness(account: HostedAccountSummary | null, hosted: boolean, options?: { annualOffer: boolean }) {
  if (!hosted && account?.state === 'reauth-required') return 'reauth';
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

// Never fill a partial identity with fields from another account or workspace.
export function readUpgradeOffer(summary: HostedAccountSummary | null, hosted: boolean) {
  const account = summary ?? getHostedSubscriptionAccount();
  const readiness = upgradeReadiness(account, hosted);
  const billingNotice = resolveWorkspaceBillingNotice(account);
  return { account, readiness, billingNotice };
}

export function upgradeBillingCycle(account: HostedAccountSummary | null): 'monthly' | 'yearly' {
  return account?.billingInterval === 'month' ? 'monthly' : 'yearly';
}
