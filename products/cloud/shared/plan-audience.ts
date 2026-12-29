/**
 * Shared subscription audience classification for monetization touchpoints (E07).
 *
 * Pure module with zero DOM or React dependencies so Studio cards and modals
 * stay aligned on Free/Go vs. Plus/Pro/Max/Ultra/Team audiences.
 */

export type BalanceGateAudience = 'free_or_go' | 'paid';

function normalizeRawPlan(plan: string | null | undefined): string {
  const raw = (plan ?? '').trim().toLowerCase();
  if (!raw) return '';
  return raw.replace(/[-_\s]*(annual|yearly|year|monthly|month)$/i, '');
}

/**
 * Returns true when the account plan represents an active paid subscription tier
 * (Plus, Pro, Max, Ultra, Team, Enterprise) rather than Free or Go.
 */
function isPaidSubscriberPlan(plan: string | null | undefined): boolean {
  const base = normalizeRawPlan(plan);
  if (!base) return false;
  if (
    base === 'free'
    || base === 'free_trial'
    || base === 'trial'
    || base === 'go'
    || base === 'team_basic'
    || base === 'team-basic'
    || base === 'team_go'
    || base === 'team-go'
  ) {
    return false;
  }
  return (
    base === 'plus'
    || base === 'go_plus'
    || base === 'go-plus'
    || base === 'pro'
    || base === 'go_pro'
    || base === 'go-pro'
    || base === 'max'
    || base === 'go_max'
    || base === 'go-max'
    || base === 'ultra'
    || base === 'go_ultra'
    || base === 'go-ultra'
    || base === 'enterprise'
    || base === 'team'
    || base.startsWith('team_')
    || base.startsWith('team-')
  );
}

/** Classifies the user into `free_or_go` (new/entry tier) vs. `paid` (Plus+ / Team subscriber). */
export function classifyBalanceGateAudience(plan: string | null | undefined): BalanceGateAudience {
  return isPaidSubscriberPlan(plan) ? 'paid' : 'free_or_go';
}

/** Suggests the next higher tier for an existing paid subscriber viewing upgrade options. */
export function nextHigherPlanForSubscriber(plan: string | null | undefined): 'pro' | 'max' | undefined {
  const base = normalizeRawPlan(plan);
  if (base === 'plus' || base === 'go_plus' || base === 'go-plus' || base === 'team_plus' || base === 'team-plus') {
    return 'pro';
  }
  if (base === 'pro' || base === 'go_pro' || base === 'go-pro' || base === 'team_pro' || base === 'team-pro') {
    return 'max';
  }
  return undefined;
}
