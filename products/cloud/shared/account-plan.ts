/**
 * Advisory plan → media-entitlement classification shared by the gateway and Studio.
 * The gateway stays the enforcement point; Studio only uses this to pick the next UI step.
 */
export type PlanMediaEntitlement = 'included' | 'not-included' | 'unknown';

const INCLUDED_PLANS = new Set([
  'plus',
  'pro',
  'max',
  'ultra',
  'go_plus',
  'go_pro',
  'go_max',
  'go_ultra',
  'team_plus',
  'team_pro',
  'team_max',
  'team_ultra',
]);

const NOT_INCLUDED_PLANS = new Set(['free', 'go', 'team_basic', 'team_go']);

export function planMediaEntitlement(plan?: string): PlanMediaEntitlement {
  const normalized = plan?.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!normalized) return 'unknown';
  if (INCLUDED_PLANS.has(normalized)) return 'included';
  if (NOT_INCLUDED_PLANS.has(normalized)) return 'not-included';
  return 'unknown';
}
