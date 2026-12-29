import type { AccountSummary } from '../../../../../shared/provider-directory.ts';
export { formatBalance } from '../../../../../studio/src/motion/balanceFormat.ts';

export function quotaShare(quota?: AccountSummary['quota']) {
  if (!quota || !Number.isFinite(quota.remainingPercent)) return null;
  return Math.min(1, Math.max(0, quota.remainingPercent / 100));
}
