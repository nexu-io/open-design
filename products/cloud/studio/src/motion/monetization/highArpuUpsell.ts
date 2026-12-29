import type { AccountSummary } from '../../../../shared/provider-directory';
import type { V2Studio } from '../../../../tracking/v2/enums.ts';
import { safeLocalStorage } from '../../utils/safeStorage';
import type { CloudAccountSummary } from '../cloudAccountTypes';
import { formatBalance } from '../balanceFormat';
import { subscribePrivateStorageInvalidation } from '../swrCache';
import { normalizePlanTier, resolveBillingInterval } from '../yearEndFlagships';
import { resolveWorkspaceBillingNotice } from './monetizationGateBus';

export type MonthlyPaidPlan = 'go' | 'plus' | 'pro' | 'max' | 'ultra';
export type TierUpgradeTarget = 'pro' | 'max' | 'ultra';
export type AnnualNudgeStudio = Exclude<V2Studio, 'none'>;

export interface TierUpgradeOffer {
  readonly currentPlan: 'plus' | 'pro' | 'max';
  readonly targetPlan: TierUpgradeTarget;
  readonly targetLabel: 'Pro' | 'Max' | 'Ultra';
  readonly accountTitleKey: string;
  readonly accountCtaKey: string;
  readonly lowQuotaTitleKey: string;
  readonly lowQuotaSubtitleKey: string;
}

export interface HeaderBalanceStatus {
  /** Normalized 0..1 fill for both the concentric avatar ring and the 20-dot dropdown meter. */
  readonly ringShare: number;
  /** Compact value shown inside the top-bar balance pill (e.g. `$128.14`, `$0.08`, or `18%`). */
  readonly pillLabel: string;
  /** Formatted USD wallet string when available (e.g. `$128.14`). */
  readonly walletText: string | null;
  /** Formatted quota percentage when available (e.g. `18%`). */
  readonly percentText: string | null;
  /** True when quota <= 25% or wallet balance <= low USD threshold (triggers red danger ring & urgency copy). */
  readonly low: boolean;
  /** True when remaining quota or wallet balance is exhausted (`0%` or `$0.00`). */
  readonly depleted: boolean;
  /** Number of filled dots out of `BALANCE_METER_DOTS` (20) for the dropdown card. */
  readonly filledDots: number;
}

export const ANNUAL_NUDGE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
export const ANNUAL_NUDGE_DISMISS_MS = 14 * 24 * 60 * 60 * 1000;
export const LOW_QUOTA_THRESHOLD = 0.25;
const LOW_WALLET_USD_THRESHOLD = 1.0;
const LOW_FREE_WALLET_USD_THRESHOLD = 0.03;
export const BALANCE_METER_DOTS = 20;

const ANNUAL_NUDGE_STORAGE_PREFIX = 'opendesign.e25-annual-nudge.v1:';
const ACCOUNT_UPGRADE_DISMISSED_PREFIX = 'opendesign.e26-account-tier-upgrade.dismissed.v1:';

const MONTHLY_PAID_PLANS = new Set<string>(['go', 'plus', 'pro', 'max', 'ultra']);

const REFERENCE_BALANCE_USD_BY_TIER: Record<string, number> = {
  free: 0.1,
  go: 10,
  plus: 20,
  pro: 50,
  max: 100,
  ultra: 200,
};

const TIER_UPGRADE_OFFERS: Record<'plus' | 'pro' | 'max', TierUpgradeOffer> = {
  plus: {
    currentPlan: 'plus',
    targetPlan: 'pro',
    targetLabel: 'Pro',
    accountTitleKey: 'Upgrade to Pro for 2K HD images, flagship models & priority queue',
    accountCtaKey: 'Upgrade to Pro',
    lowQuotaTitleKey: 'Quota running low · Upgrade to Pro',
    lowQuotaSubtitleKey: 'Unlock 2K HD images, flagship models & priority queue',
  },
  pro: {
    currentPlan: 'pro',
    targetPlan: 'max',
    targetLabel: 'Max',
    accountTitleKey: 'Upgrade to Max for 4K ultra-HD images & larger quota',
    accountCtaKey: 'Upgrade to Max',
    lowQuotaTitleKey: 'Quota running low · Upgrade to Max',
    lowQuotaSubtitleKey: 'Unlock 4K ultra-HD images & larger quota',
  },
  max: {
    currentPlan: 'max',
    targetPlan: 'ultra',
    targetLabel: 'Ultra',
    accountTitleKey: 'Upgrade to Ultra for higher concurrency & heavy-duty quota',
    accountCtaKey: 'Upgrade to Ultra',
    lowQuotaTitleKey: 'Quota running low · Upgrade to Ultra',
    lowQuotaSubtitleKey: 'Unlock higher concurrency & heavy-duty quota',
  },
};

type AccountLike = Pick<AccountSummary, 'state' | 'plan' | 'billingInterval' | 'billingUnavailable' | 'user'> & {
  appUserId?: string | null;
  userId?: string | null;
  activeWorkspace?: CloudAccountSummary['activeWorkspace'];
  workspaces?: CloudAccountSummary['workspaces'];
};

function parseBalanceUsd(balance: string | number | null | undefined): number | null {
  if (balance == null) return null;
  if (typeof balance === 'number') return Number.isFinite(balance) ? Math.max(0, balance) : null;
  const cleaned = balance.replace(/[^0-9.-]/g, '');
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : null;
}

/**
 * Resolves unified balance & urgency state for the top-bar capsule, concentric avatar ring,
 * and Higgsfield-style hover dropdown card. Covers BOTH Design Plan percentage quota AND
 * USD wallet balance so wallet-only accounts always display a visible ring + numeric balance.
 */
export function resolveHeaderBalanceStatus(params: {
  balance: string | null;
  quota?: Pick<NonNullable<AccountSummary['quota']>, 'remainingPercent'>;
  plan?: string | null;
}): HeaderBalanceStatus | null {
  const { balance, quota, plan } = params;
  const quotaRatio = quota && Number.isFinite(quota.remainingPercent)
    ? Math.min(1, Math.max(0, quota.remainingPercent / 100))
    : null;
  const walletUsd = parseBalanceUsd(balance);
  const walletText = balance !== null ? formatBalance(balance) : null;
  const percentText = quotaRatio !== null ? `${Math.round(quotaRatio * 100)}%` : null;

  if (quotaRatio === null && walletUsd === null) return null;

  const tier = normalizePlanTier(plan) ?? 'free';
  const isFreeTier = tier === 'free';
  const lowWalletThreshold = isFreeTier ? LOW_FREE_WALLET_USD_THRESHOLD : LOW_WALLET_USD_THRESHOLD;
  const referenceUsd = REFERENCE_BALANCE_USD_BY_TIER[tier] ?? 20;

  let ringShare: number;
  let low: boolean;
  let depleted: boolean;

  if (quotaRatio !== null) {
    ringShare = quotaRatio;
    depleted = quotaRatio <= 0 && (walletUsd === null || walletUsd <= 0);
    low = quotaRatio <= LOW_QUOTA_THRESHOLD || (walletUsd !== null && walletUsd <= lowWalletThreshold && quotaRatio <= 0.5);
  } else {
    const usd = walletUsd ?? 0;
    depleted = usd <= 0;
    low = usd <= lowWalletThreshold;
    if (depleted) {
      ringShare = 0;
    } else if (low) {
      ringShare = Math.min(LOW_QUOTA_THRESHOLD, Math.max(0.06, usd / Math.max(lowWalletThreshold * 4, 0.1)));
    } else {
      ringShare = Math.min(1, Math.max(0.12, usd / referenceUsd));
    }
  }

  const pillLabel = walletText ?? percentText ?? '$0.00';
  const filledDots = depleted
    ? 0
    : Math.max(1, Math.min(BALANCE_METER_DOTS, Math.round(ringShare * BALANCE_METER_DOTS)));

  return {
    ringShare,
    pillLabel,
    walletText,
    percentText,
    low,
    depleted,
    filledDots,
  };
}

/**
 * Resolves the signed-in user's current paid tier ONLY when they are on a monthly billing cadence.
 * Annual subscribers, Free/Guest accounts, Team non-Owner members, and billingUnavailable states return `null`.
 */
export function resolveMonthlyToAnnualPlan(account: AccountLike | null | undefined): MonthlyPaidPlan | null {
  if (!account || account.state !== 'signed-in' || account.billingUnavailable) return null;
  if (resolveWorkspaceBillingNotice(account as CloudAccountSummary).isTeamNonOwner) return null;
  if (resolveBillingInterval(account) !== 'month') return null;
  const tier = normalizePlanTier(account.plan);
  if (!tier || !MONTHLY_PAID_PLANS.has(tier)) return null;
  return tier as MonthlyPaidPlan;
}

/**
 * Resolves the E26 tier-upgrade recommendation for signed-in Plus / Pro / Max subscribers.
 * Ultra, Free, Go, Guest, Team non-Owner members, and billingUnavailable states return `null`.
 */
export function resolveTierUpgradeOffer(account: AccountLike | null | undefined): TierUpgradeOffer | null {
  if (!account || account.state !== 'signed-in' || account.billingUnavailable) return null;
  if (resolveWorkspaceBillingNotice(account as CloudAccountSummary).isTeamNonOwner) return null;
  const tier = normalizePlanTier(account.plan);
  if (tier === 'plus' || tier === 'pro' || tier === 'max') {
    return TIER_UPGRADE_OFFERS[tier];
  }
  return null;
}

export function deliverableAnnualStudioId(artifactKind: string): AnnualNudgeStudio {
  if (artifactKind === 'game-project' || artifactKind === 'asset-3d') return 'game';
  if (artifactKind === 'design-project' || artifactKind === 'brand-kit' || artifactKind === 'asset-image') return 'design';
  if (
    artifactKind === 'motion-project'
    || artifactKind === 'motion-export'
    || artifactKind === 'asset-video'
    || artifactKind === 'asset-audio'
  ) {
    return 'motion';
  }
  return 'super_agent';
}

export type WaitUpsellTargetTier = 'plus' | 'pro' | 'max';

export function waitUpsellPlacementId(
  studio: string,
  modality: 'image' | 'video' | 'audio' | 'all',
  targetPlan: WaitUpsellTargetTier,
): string {
  const cleanStudio = studio.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'motion';
  return `cloud_web__wait_upsell__${cleanStudio}__${modality}__e21_upgrade_${targetPlan}`;
}

export function returningUpsellPlacementId(studio: string): string {
  const cleanStudio = studio.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_') || 'super_agent';
  return `cloud_web__returning_upsell__${cleanStudio}__all__e22_upgrade_plus`;
}

export function annualNudgePlacementId(studio: AnnualNudgeStudio): string {
  return `cloud_web__deliverable_upsell__${studio}__all__e25_switch_annual`;
}

export function accountTierUpgradePlacementId(targetPlan: TierUpgradeTarget): string {
  return `cloud_web__subscription_page__account__all__e26_tier_upgrade_${targetPlan}`;
}

export function accountMenuLowQuotaPlacementId(targetPlan: 'plus' | TierUpgradeTarget): string {
  return `cloud_web__user_menu__header__all__e26_low_balance_upgrade_${targetPlan}`;
}

export const ACCOUNT_MENU_PROMO_PLACEMENT_ID = 'cloud_web__user_menu__header__all__ye06_promo_upgrade' as const;
export const ACCOUNT_MENU_ULTRA_TOPUP_PLACEMENT_ID = 'cloud_web__user_menu__header__all__e26_low_balance_topup_ultra' as const;

export function resolveAccountStorageKey(account: AccountLike | null | undefined): string {
  if (!account || account.state !== 'signed-in') return 'anonymous';
  const raw =
    account.appUserId?.trim()
    || account.userId?.trim()
    || account.user?.email?.trim().toLowerCase()
    || account.user?.name?.trim().toLowerCase();
  return raw || 'signed-in';
}

type AnnualNudgeRecord = {
  shownAt?: number;
  dismissedUntil?: number;
};

const annualNudgeRecordsInMemory = new Map<string, AnnualNudgeRecord>();
const activeAnnualNudgeSlotByAccount = new Map<string, { slotId: string; claimedAt: number }>();
const annualNudgeListeners = new Set<() => void>();
let nextAnnualNudgeMountSeq = 0;

export function createAnnualNudgeMountToken(artifactId: string): string {
  return `${artifactId}#${++nextAnnualNudgeMountSeq}`;
}

const accountUpgradeDismissedInMemory = new Set<string>();
const accountUpgradeListeners = new Set<() => void>();

subscribePrivateStorageInvalidation(() => {
  annualNudgeRecordsInMemory.clear();
  activeAnnualNudgeSlotByAccount.clear();
  accountUpgradeDismissedInMemory.clear();
  for (const listener of annualNudgeListeners) listener();
  for (const listener of accountUpgradeListeners) listener();
});

function readAnnualNudgeRecord(accountKey: string): AnnualNudgeRecord {
  const inMemory = annualNudgeRecordsInMemory.get(accountKey);
  try {
    const raw = safeLocalStorage()?.getItem(`${ANNUAL_NUDGE_STORAGE_PREFIX}${accountKey}`);
    if (raw) {
      const parsed = JSON.parse(raw) as AnnualNudgeRecord;
      if (parsed && typeof parsed === 'object') {
        const merged: AnnualNudgeRecord = {
          shownAt: typeof parsed.shownAt === 'number' && Number.isFinite(parsed.shownAt)
            ? parsed.shownAt
            : inMemory?.shownAt,
          dismissedUntil: typeof parsed.dismissedUntil === 'number' && Number.isFinite(parsed.dismissedUntil)
            ? parsed.dismissedUntil
            : inMemory?.dismissedUntil,
        };
        if (inMemory?.shownAt && (!merged.shownAt || inMemory.shownAt > merged.shownAt)) {
          merged.shownAt = inMemory.shownAt;
        }
        if (inMemory?.dismissedUntil && (!merged.dismissedUntil || inMemory.dismissedUntil > merged.dismissedUntil)) {
          merged.dismissedUntil = inMemory.dismissedUntil;
        }
        return merged;
      }
    }
  } catch {
    // fail-open: fall back to in-memory record if storage is unavailable or corrupted.
  }
  return inMemory ? { ...inMemory } : {};
}

function writeAnnualNudgeRecord(accountKey: string, record: AnnualNudgeRecord): void {
  annualNudgeRecordsInMemory.set(accountKey, record);
  try {
    safeLocalStorage()?.setItem(`${ANNUAL_NUDGE_STORAGE_PREFIX}${accountKey}`, JSON.stringify(record));
  } catch {
    // fail-open: keep in-memory state when storage is unavailable.
  }
}

export function isAnnualNudgeBlocked(accountKey: string, slotId: string, now = Date.now()): boolean {
  const record = readAnnualNudgeRecord(accountKey);
  if (record.dismissedUntil !== undefined && now < record.dismissedUntil) return true;
  const activeSlot = activeAnnualNudgeSlotByAccount.get(accountKey);
  if (activeSlot) {
    if (activeSlot.slotId === slotId) return false;
    if (now - activeSlot.claimedAt < ANNUAL_NUDGE_COOLDOWN_MS) return true;
  }
  if (record.shownAt !== undefined && now - record.shownAt < ANNUAL_NUDGE_COOLDOWN_MS) return true;
  return false;
}

export function isAnnualNudgeSlotOwner(accountKey: string, slotId: string, now = Date.now()): boolean {
  const record = readAnnualNudgeRecord(accountKey);
  if (record.dismissedUntil !== undefined && now < record.dismissedUntil) return false;
  return activeAnnualNudgeSlotByAccount.get(accountKey)?.slotId === slotId;
}

export function claimAnnualNudgeSlot(accountKey: string, slotId: string, now = Date.now()): boolean {
  const record = readAnnualNudgeRecord(accountKey);
  if (record.dismissedUntil !== undefined && now < record.dismissedUntil) {
    if (activeAnnualNudgeSlotByAccount.get(accountKey)?.slotId === slotId) {
      activeAnnualNudgeSlotByAccount.delete(accountKey);
    }
    return false;
  }
  const activeSlot = activeAnnualNudgeSlotByAccount.get(accountKey);
  if (activeSlot) {
    if (activeSlot.slotId === slotId) return true;
    if (now - activeSlot.claimedAt < ANNUAL_NUDGE_COOLDOWN_MS) return false;
    activeAnnualNudgeSlotByAccount.delete(accountKey);
  }
  if (record.shownAt !== undefined && now - record.shownAt < ANNUAL_NUDGE_COOLDOWN_MS) {
    return false;
  }
  activeAnnualNudgeSlotByAccount.set(accountKey, { slotId, claimedAt: now });
  writeAnnualNudgeRecord(accountKey, { ...record, shownAt: now });
  for (const listener of annualNudgeListeners) listener();
  return true;
}

export function dismissAnnualNudge(accountKey: string, now = Date.now()): void {
  const existing = readAnnualNudgeRecord(accountKey);
  activeAnnualNudgeSlotByAccount.delete(accountKey);
  writeAnnualNudgeRecord(accountKey, {
    shownAt: existing.shownAt ?? now,
    dismissedUntil: now + ANNUAL_NUDGE_DISMISS_MS,
  });
  for (const listener of annualNudgeListeners) listener();
}

export function subscribeAnnualNudgeChange(listener: () => void): () => void {
  annualNudgeListeners.add(listener);
  return () => {
    annualNudgeListeners.delete(listener);
  };
}

export function resetAnnualNudgeStateForTest(): void {
  annualNudgeRecordsInMemory.clear();
  activeAnnualNudgeSlotByAccount.clear();
  try {
    const storage = safeLocalStorage();
    if (storage) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && key.startsWith(ANNUAL_NUDGE_STORAGE_PREFIX)) keysToRemove.push(key);
      }
      for (const key of keysToRemove) storage.removeItem(key);
    }
  } catch {
    // fail-open: ignore restricted storage in test environments.
  }
  for (const listener of annualNudgeListeners) listener();
}

function accountUpgradeStorageKey(accountKey: string, targetPlan: TierUpgradeTarget): string {
  return `${ACCOUNT_UPGRADE_DISMISSED_PREFIX}${accountKey}:${targetPlan}`;
}

export function isAccountTierUpgradeDismissed(accountKey: string, targetPlan: TierUpgradeTarget): boolean {
  const key = accountUpgradeStorageKey(accountKey, targetPlan);
  if (accountUpgradeDismissedInMemory.has(key)) return true;
  try {
    return safeLocalStorage()?.getItem(key) === '1';
  } catch {
    // fail-open: treat inaccessible storage as not dismissed so the upgrade bar remains usable.
    return false;
  }
}

export function dismissAccountTierUpgrade(accountKey: string, targetPlan: TierUpgradeTarget): void {
  const key = accountUpgradeStorageKey(accountKey, targetPlan);
  accountUpgradeDismissedInMemory.add(key);
  try {
    safeLocalStorage()?.setItem(key, '1');
  } catch {
    // fail-open: keep in-memory dismissal when storage is unavailable.
  }
  for (const listener of accountUpgradeListeners) listener();
}

export function subscribeAccountTierUpgradeChange(listener: () => void): () => void {
  accountUpgradeListeners.add(listener);
  return () => {
    accountUpgradeListeners.delete(listener);
  };
}

export function resetAccountTierUpgradeStateForTest(): void {
  accountUpgradeDismissedInMemory.clear();
  try {
    const storage = safeLocalStorage();
    if (storage) {
      const keysToRemove: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && key.startsWith(ACCOUNT_UPGRADE_DISMISSED_PREFIX)) keysToRemove.push(key);
      }
      for (const key of keysToRemove) storage.removeItem(key);
    }
  } catch {
    // fail-open: ignore restricted storage in test environments.
  }
  for (const listener of accountUpgradeListeners) listener();
}
