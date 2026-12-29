import { parseImageResolutionLimits } from '../shared/image-resolution-cap.ts';

export function parseAccountBilling(data: Record<string, unknown>) {
  // The account service leaves the tier empty for accounts without a subscription.
  const tier = typeof data.membershipTier === 'string' ? data.membershipTier.trim() : '';
  const availableBalance = typeof data.totalAvailableCreditsUsd === 'string' ? data.totalAvailableCreditsUsd : null;
  const walletBalance = typeof data.balanceUsd === 'string' ? data.balanceUsd : null;
  const availableNum = availableBalance !== null ? Number(availableBalance) : NaN;
  const walletNum = walletBalance !== null ? Number(walletBalance) : NaN;
  // Preserve negative signed debt when totalAvailableCreditsUsd is zero-clamped by AMR (ODC-93).
  const balance =
    Number.isFinite(walletNum) && walletNum < 0 && !(Number.isFinite(availableNum) && availableNum > 0)
      ? walletBalance
      : (availableBalance ?? walletBalance);
  const plan = tier || 'free';
  const rawInterval = [data.billingInterval, data.billingCycle, data.subscriptionInterval, data.interval, data.period]
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
    ?.trim().toLowerCase();
  const billingInterval: 'month' | 'year' | undefined = rawInterval && /(year|annual)/.test(rawInterval)
    ? 'year'
    : rawInterval && /month/.test(rawInterval)
      ? 'month'
      : undefined;
  const rawConcurrency = data.concurrencyLimit ?? data.concurrency_limit;
  const concurrencyLimit = typeof rawConcurrency === 'number' && Number.isFinite(rawConcurrency) && rawConcurrency >= 1
    ? Math.floor(rawConcurrency)
    : typeof rawConcurrency === 'string' && /^\d+$/.test(rawConcurrency.trim()) && Number.parseInt(rawConcurrency.trim(), 10) >= 1
      ? Number.parseInt(rawConcurrency.trim(), 10)
      : undefined;
  return {
    plan, balance,
    ...(billingInterval ? { billingInterval } : {}),
    ...(concurrencyLimit !== undefined ? { concurrencyLimit } : {}),
    limits: parseImageResolutionLimits(data.imageResolutionLimits),
  };
}
