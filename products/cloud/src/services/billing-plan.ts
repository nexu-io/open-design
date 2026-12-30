// AMR billing summaries report a tier only while paid coverage lasts. Inside that
// window the entitlement can already be canceled (auto-renew turned off) or
// past_due (payment retry grace), and both keep the paid tier until it expires.
const ENTITLING_SUBSCRIPTION_STATUSES = new Set(['active', 'past_due', 'canceled']);

export function normalizePlanTier(
  raw: unknown,
  options?: {
    hasKnownBalance?: boolean;
    subscriptionEntitlementStatus?: unknown;
  },
): {
  plan: string;
  mediaEntitlement: 'included' | 'not-included' | 'unknown';
} {
  const entitlementStatus =
    typeof options?.subscriptionEntitlementStatus === 'string'
      ? options.subscriptionEntitlementStatus.trim().toLowerCase()
      : null;
  if (entitlementStatus && !ENTITLING_SUBSCRIPTION_STATUSES.has(entitlementStatus)) {
    return { plan: 'free', mediaEntitlement: 'not-included' };
  }
  if (typeof raw !== 'string' || !raw.trim()) {
    // AMR `/api/internal/billing/summary/:appUserId` returns `membershipTier: null`
    // for accounts on the Free tier without an active paid subscription.
    if (options?.hasKnownBalance) {
      return { plan: 'free', mediaEntitlement: 'not-included' };
    }
    return { plan: 'unknown', mediaEntitlement: 'unknown' };
  }
  const tier = raw.trim().toLowerCase();
  if (
    ['plus', 'pro', 'max', 'ultra_200', 'ultra_300', 'ultra_400', 'team', 'enterprise'].includes(tier) ||
    tier.startsWith('team_')
  ) {
    return { plan: tier, mediaEntitlement: 'included' };
  }
  if (['free', 'go'].includes(tier)) {
    return { plan: tier, mediaEntitlement: 'not-included' };
  }
  return { plan: tier, mediaEntitlement: 'unknown' };
}
