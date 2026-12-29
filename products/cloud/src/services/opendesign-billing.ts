import { parseImageResolutionLimits } from '../../shared/image-resolution-cap.ts';
import { normalizePlanTier } from './billing-plan.ts';
import type { GatewayBillingSummary } from './model-gateway.ts';
import {
  activeSignupGrant,
  parseSignupGrant,
  parseSignupGrantUsage,
  signupGrantState,
} from '../../shared/signup-grant.ts';

function parseFiniteNumeric(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return NaN;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
}

function numericString(value: unknown): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed && Number.isFinite(Number(trimmed)) ? trimmed : null;
  }
  return null;
}

export function parseGatewayBillingSummary(
  body: Record<string, unknown>,
  options: { includeScopedSignupGrantUsage: boolean },
): GatewayBillingSummary {
  const walletObj =
    body.wallet && typeof body.wallet === 'object' && !Array.isArray(body.wallet)
      ? (body.wallet as Record<string, unknown>)
      : null;
  const balancesObj =
    body.balances && typeof body.balances === 'object' && !Array.isArray(body.balances)
      ? (body.balances as Record<string, unknown>)
      : null;
  const explicitWalletObjStr = numericString(walletObj?.balanceUsd);
  const bodyBalanceStr = numericString(body.balanceUsd);
  const totalCreditsStr = numericString(body.totalAvailableCreditsUsd);
  const explicitWalletStr = explicitWalletObjStr ?? bodyBalanceStr;
  const rawDebt =
    walletObj?.debtUsd ??
    body.debtUsd ??
    walletObj?.arrearsUsd ??
    body.arrearsUsd;
  const debtNum = parseFiniteNumeric(rawDebt);
  const positiveDebt = Number.isFinite(debtNum) && debtNum > 0 ? debtNum : 0;
  const numericExplicitWallet = parseFiniteNumeric(explicitWalletStr);
  const postDebtWallet = Number.isFinite(numericExplicitWallet)
    ? numericExplicitWallet - positiveDebt
    : NaN;
  const numericTotalCredits = parseFiniteNumeric(totalCreditsStr);
  const hasPositiveTotalCredits = Number.isFinite(numericTotalCredits) && numericTotalCredits > 0;
  // AMR clamps totalAvailableCreditsUsd to 0 when an account is in debt while balanceUsd
  // preserves the signed negative balance (ODC-93). Keep signed debt instead of clamping to 0.00.
  const balanceStr =
    !hasPositiveTotalCredits && Number.isFinite(numericExplicitWallet) && numericExplicitWallet < 0
      ? explicitWalletStr
      : !hasPositiveTotalCredits && Number.isFinite(postDebtWallet) && postDebtWallet < 0
        ? postDebtWallet.toFixed(4)
        : (totalCreditsStr ?? explicitWalletStr);
  const numericBalance = parseFiniteNumeric(balanceStr);
  const numericRechargeCredits = parseFiniteNumeric(balancesObj?.rechargeCredits);
  const postDebtRecharge = Number.isFinite(numericRechargeCredits)
    ? numericRechargeCredits - positiveDebt
    : NaN;
  const tier = normalizePlanTier(body.membershipTier ?? body.plan, {
    hasKnownBalance: balanceStr !== null || Number.isFinite(numericRechargeCredits),
    subscriptionEntitlementStatus: body.subscriptionEntitlementStatus,
  });
  const rawInterval = [
    body.billingInterval,
    body.billingCycle,
    body.subscriptionInterval,
    body.interval,
    body.period,
  ]
    .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
    ?.trim()
    .toLowerCase();
  const billingInterval: 'month' | 'year' | undefined =
    rawInterval && /(year|annual)/.test(rawInterval)
      ? 'year'
      : rawInterval && /month/.test(rawInterval)
        ? 'month'
        : undefined;
  const signupGrant = parseSignupGrant(body.signupGrant);
  // Always parse raw signupGrantUsage for active-grant deduction even when the
  // caller omitted workspace/user scope, so grant-only balances never look like wallet funds.
  const rawSignupGrantUsage = parseSignupGrantUsage(body.signupGrantUsage);
  const signupGrantUsage = options.includeScopedSignupGrantUsage ? rawSignupGrantUsage : undefined;
  const activeUsage = activeSignupGrant(rawSignupGrantUsage);
  const activeLegacyGrant = signupGrant && signupGrantState(signupGrant) === 'active' ? signupGrant : undefined;
  const activeUsageUsd = activeUsage ? parseFiniteNumeric(activeUsage.balanceUsd) : NaN;
  const activeLegacyUsd = activeLegacyGrant ? parseFiniteNumeric(activeLegacyGrant.remainingUsd) : NaN;
  const activeGrantUsd = Math.max(
    Number.isFinite(activeUsageUsd) ? activeUsageUsd : 0,
    Number.isFinite(activeLegacyUsd) ? activeLegacyUsd : 0,
  );
  const hasDedicatedWalletObjBalance = explicitWalletObjStr !== null;
  let hasWalletBalance: boolean | undefined;
  if (hasDedicatedWalletObjBalance) {
    hasWalletBalance = postDebtWallet > 0;
  } else if (tier.plan === 'free' && Number.isFinite(postDebtRecharge)) {
    hasWalletBalance = Number.isFinite(postDebtWallet)
      ? postDebtWallet > 0 && postDebtRecharge > 0
      : postDebtRecharge > 0;
  } else if (Number.isFinite(postDebtWallet)) {
    if (postDebtWallet <= 0) {
      hasWalletBalance = false;
    } else if (activeGrantUsd > 0) {
      hasWalletBalance = postDebtWallet - activeGrantUsd > 1e-6;
    } else {
      hasWalletBalance = true;
    }
  }
  const imageResolutionLimits = parseImageResolutionLimits(body.imageResolutionLimits);
  return {
    ...(imageResolutionLimits ? { imageResolutionLimits } : {}),
    plan: tier.plan,
    mediaEntitlement: tier.mediaEntitlement,
    hasBalance: Number.isFinite(numericBalance) ? numericBalance > 0 : undefined,
    balanceUsd: balanceStr,
    walletBalanceUsd: explicitWalletStr,
    hasWalletBalance,
    ...(billingInterval ? { billingInterval } : {}),
    ...(signupGrant !== undefined ? { signupGrant } : {}),
    ...(signupGrantUsage ? { signupGrantUsage } : {}),
  };
}
