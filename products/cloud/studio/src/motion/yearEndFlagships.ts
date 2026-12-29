/**
 * Shared helpers for the OpenGame Year-End campaign (up to 60% off · 10 flagships up to 365 days unlimited).
 * Keeps plan tier checks, billing cadence resolution, and flagship-model matching consistent across all touchpoints.
 */

export type NormalizedPlanTier = 'free' | 'go' | 'plus' | 'pro' | 'max' | 'ultra' | 'other';

export function normalizePlanTier(plan: string | null | undefined): NormalizedPlanTier | undefined {
  const raw = plan?.trim().toLowerCase();
  if (!raw) return undefined;
  const base = raw
    .replace(/[-_\s]*(annual|yearly|year|monthly|month)$/i, '')
    .replace(/[-_\s]+\d+$/i, '');
  if (base === 'free') return 'free';
  if (base === 'go') return 'go';
  if (base === 'plus' || base === 'go_plus' || base === 'go-plus') return 'plus';
  if (base === 'pro' || base === 'go_pro' || base === 'go-pro') return 'pro';
  if (base === 'max' || base === 'go_max' || base === 'go-max') return 'max';
  if (base === 'ultra' || base === 'go_ultra' || base === 'go-ultra') return 'ultra';
  return 'other';
}

export function resolveBillingInterval(
  account: { plan?: string | null; billingInterval?: 'month' | 'year' } | null | undefined,
): 'month' | 'year' | undefined {
  if (!account) return undefined;
  if (account.billingInterval === 'year' || account.billingInterval === 'month') return account.billingInterval;
  const raw = account.plan?.trim().toLowerCase() ?? '';
  if (/(annual|yearly|year)/.test(raw)) return 'year';
  if (/month/.test(raw)) return 'month';
  return undefined;
}

export function isAnnualPlanSubscriber(
  account: { plan?: string | null; billingInterval?: 'month' | 'year' } | null | undefined,
): boolean {
  return resolveBillingInterval(account) === 'year';
}

export function isUltraPlanTier(plan: string | null | undefined): boolean {
  return normalizePlanTier(plan) === 'ultra';
}

export function isMaxPlanTier(plan: string | null | undefined): boolean {
  return normalizePlanTier(plan) === 'max';
}

export function isProPlanTier(plan: string | null | undefined): boolean {
  return normalizePlanTier(plan) === 'pro';
}

export function isGoOrPlusPlanTier(plan: string | null | undefined): boolean {
  const tier = normalizePlanTier(plan);
  return tier === 'go' || tier === 'plus';
}

/**
 * The 10 flagship models included in the Year-End unlimited perk (up to 365 days),
 * aligned with open-design.ai/pricing:
 * Nano Banana 3, Magi-2, HappyWan, GLM-5.4, MiniMax M4, Muse Ember 1.1,
 * DeepSeek V4.1 Flash, DeepSeek V4.1 Flash Eco, Seedream 5.5, Seedream 5.0.
 */
export const YEAR_END_UNLIMITED_MODELS = [
  'Nano Banana 3',
  'Magi-2',
  'HappyWan',
  'GLM-5.4',
  'MiniMax M4',
  'Muse Ember 1.1',
  'DeepSeek V4.1 Flash',
  'DeepSeek V4.1 Flash Eco',
  'Seedream 5.5',
  'Seedream 5.0',
] as const;

export const YEAR_END_UNLIMITED_FLAGSHIP_COUNT = YEAR_END_UNLIMITED_MODELS.length;

const YEAR_END_UNLIMITED_PATTERNS: readonly RegExp[] = [
  /nano[-_.\s]?banana[-_.\s]?3(?:$|[-_.\s/])/i,
  /\bmagi[-_.\s]?2\b/i,
  /\bhappy[-_.\s]?wan\b/i,
  /\bglm[-_.\s]?5[.-]4\b/i,
  /minimax[-_.\s]?m4(?:$|[-_.\s/])/i,
  /muse[-_.\s]?ember[-_.\s]?1[.-]1(?:$|[-_.\s/])/i,
  /deepseek[-_.\s]?v4[.-]1[-_.\s]?flash(?:$|[-_.\s/])/i,
  /deepseek[-_.\s]?v4[.-]1[-_.\s]?flash[-_.\s]?eco(?:$|[-_.\s/])/i,
  /seedream[-_.\s]?5[.-]5(?:$|[-_.\s/])/i,
  /seedream[-_.\s]?5[.-]0(?:$|[-_.\s/])/i,
];

export function isYearEndUnlimitedModel(identifier: string | undefined, label?: string): boolean {
  const candidates = [identifier, label].filter((value): value is string => Boolean(value && value.trim()));
  return candidates.some(value => YEAR_END_UNLIMITED_PATTERNS.some(pattern => pattern.test(value)));
}

/** Human-readable plan display name (e.g. `ultra_400` -> `Ultra 400`, `pro-annual` -> `Pro Annual`). */
export function formatPlanDisplayName(plan: string): string {
  return plan
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .split(' ')
    .map(part => (part ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(' ');
}
