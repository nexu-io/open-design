import { DEFAULT_REPEAT_TIERS, type RepeatBonusTier } from '../../../../../../packages/opentv-shared/prism-pricing.ts';

// Cloud applies the highest matching tier to the whole purchase, not marginal bands.
export const repeatTiers: RepeatBonusTier[] = DEFAULT_REPEAT_TIERS.map((tier) => ({ ...tier }));

export function repeatPercent(amount: number, tiers: readonly RepeatBonusTier[] = repeatTiers) {
  const descending = [...tiers].sort((a, b) => b.minimum - a.minimum);
  return descending.find((tier) => amount >= tier.minimum)?.percent ?? 0;
}
