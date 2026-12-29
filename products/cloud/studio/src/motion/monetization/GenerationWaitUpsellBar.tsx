import { useEffect, useMemo, useState } from 'react';
import type { GenerationJob } from '../../../../shared/gateway';
import type { MonetizationModality } from '../../../../shared/product-identity';
import { normalizeStudio } from '../../../../tracking/v2/contract.ts';
import { useI18n } from '../../i18n/I18n';
import { mapCreativePageToV2Page } from '../../router/routeRegistry';
import { safeLocalStorage } from '../../utils/safeStorage';
import { useAccountSummary } from '../AccountSettings';
import type { CreativePage } from '../exploreTracking';
import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch, subscribePrivateStorageInvalidation } from '../swrCache';
import { getV2ActivePageContext } from '../trackingV2';
import { resolveAccountStorageKey, waitUpsellPlacementId } from './highArpuUpsell';
import { InlineUpgradeStrip, resolveTieredUpsellAudience, type UpgradeTargetTier } from './InlineUpgradeStrip';

const WAIT_UPSELL_STORAGE_PREFIX = 'opendesign.e21-wait-upsell.v2:';
/** Auto-exposure cap: at most once every 3 days per account so consecutive jobs never feel spammy. */
export const WAIT_UPSELL_EXPOSURE_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000;
/** Manual dismiss (`×`) silences E21 for 7 full days per account. */
export const WAIT_UPSELL_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

type WaitUpsellRecord = {
  shownAt?: number;
  dismissedUntil?: number;
};

const recordsInMemory = new Map<string, WaitUpsellRecord>();
const activeSlotByAccount = new Map<string, { jobId: string; claimedAt: number }>();
const waitListeners = new Set<() => void>();

subscribePrivateStorageInvalidation(() => {
  recordsInMemory.clear();
  activeSlotByAccount.clear();
  for (const listener of waitListeners) listener();
});

const WAIT_COPY_BY_TIER: Record<UpgradeTargetTier, { title: string; cta: string }> = {
  plus: {
    title: 'Upgrade Plus to unlock cloud AI image, video & audio',
    cta: 'Upgrade Plus',
  },
  pro: {
    title: 'Upgrade Pro for 2K HD images, flagship models & priority queue',
    cta: 'Upgrade Pro',
  },
  max: {
    title: 'Upgrade Max for 4K ultra-HD images & larger quota',
    cta: 'Upgrade Max',
  },
};

function readWaitRecord(accountKey: string): WaitUpsellRecord {
  const inMem = recordsInMemory.get(accountKey);
  try {
    const raw = safeLocalStorage()?.getItem(`${WAIT_UPSELL_STORAGE_PREFIX}${accountKey}`);
    if (raw) {
      const parsed = JSON.parse(raw) as WaitUpsellRecord;
      if (parsed && typeof parsed === 'object') {
        const merged: WaitUpsellRecord = {
          shownAt: typeof parsed.shownAt === 'number' && Number.isFinite(parsed.shownAt) ? parsed.shownAt : inMem?.shownAt,
          dismissedUntil: typeof parsed.dismissedUntil === 'number' && Number.isFinite(parsed.dismissedUntil)
            ? parsed.dismissedUntil
            : inMem?.dismissedUntil,
        };
        if (inMem?.shownAt && (!merged.shownAt || inMem.shownAt > merged.shownAt)) merged.shownAt = inMem.shownAt;
        if (inMem?.dismissedUntil && (!merged.dismissedUntil || inMem.dismissedUntil > merged.dismissedUntil)) {
          merged.dismissedUntil = inMem.dismissedUntil;
        }
        return merged;
      }
    }
  } catch {
    // fail-open: fall back to in-memory state in restricted storage contexts.
  }
  return inMem ? { ...inMem } : {};
}

function writeWaitRecord(accountKey: string, record: WaitUpsellRecord): void {
  recordsInMemory.set(accountKey, record);
  try {
    safeLocalStorage()?.setItem(`${WAIT_UPSELL_STORAGE_PREFIX}${accountKey}`, JSON.stringify(record));
  } catch {
    // fail-open: keep in-memory cap when storage is unavailable.
  }
}

function claimWaitSlot(accountKey: string, jobId: string, now = Date.now()): boolean {
  const record = readWaitRecord(accountKey);
  if (record.dismissedUntil !== undefined && now < record.dismissedUntil) {
    if (activeSlotByAccount.get(accountKey)?.jobId === jobId) activeSlotByAccount.delete(accountKey);
    return false;
  }
  const activeSlot = activeSlotByAccount.get(accountKey);
  if (activeSlot) {
    if (activeSlot.jobId === jobId) return true;
    if (now - activeSlot.claimedAt < WAIT_UPSELL_EXPOSURE_COOLDOWN_MS) return false;
    activeSlotByAccount.delete(accountKey);
  }
  if (record.shownAt !== undefined && now - record.shownAt < WAIT_UPSELL_EXPOSURE_COOLDOWN_MS) {
    return false;
  }
  activeSlotByAccount.set(accountKey, { jobId, claimedAt: now });
  writeWaitRecord(accountKey, { ...record, shownAt: now });
  for (const listener of waitListeners) listener();
  return true;
}

function isWaitSlotOwner(accountKey: string, jobId: string, now = Date.now()): boolean {
  const record = readWaitRecord(accountKey);
  if (record.dismissedUntil !== undefined && now < record.dismissedUntil) return false;
  return activeSlotByAccount.get(accountKey)?.jobId === jobId;
}

function dismissWaitUpsell(accountKey: string, now = Date.now()): void {
  const existing = readWaitRecord(accountKey);
  activeSlotByAccount.delete(accountKey);
  writeWaitRecord(accountKey, {
    shownAt: existing.shownAt ?? now,
    dismissedUntil: now + WAIT_UPSELL_DISMISS_COOLDOWN_MS,
  });
  for (const listener of waitListeners) listener();
}

export function resetGenerationWaitUpsellDismissal(): void {
  recordsInMemory.clear();
  activeSlotByAccount.clear();
  try {
    const storage = safeLocalStorage();
    if (storage) {
      const toRemove: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && key.startsWith(WAIT_UPSELL_STORAGE_PREFIX)) toRemove.push(key);
      }
      for (const key of toRemove) storage.removeItem(key);
    }
  } catch {
    // fail-open: ignore storage cleanup errors in restricted environments.
  }
  for (const listener of waitListeners) listener();
}

type WaitUpsellJobLike = Pick<GenerationJob, 'id' | 'modality' | 'state'>;

/**
 * E21 · Lightweight non-blocking single-line tiered upsell bar during the 15–60s generation wait window.
 * Frequency-capped per account: shown at most once every 3 days (never on consecutive runs), and silenced
 * for 7 days on dismiss. Guest/Free/Go -> Plus, Plus -> Pro, Pro -> Max; Max/Ultra/Team non-Owner -> hidden.
 */
export function GenerationWaitUpsellBar({
  jobs,
  job,
  pageName = 'assets',
  studioId,
}: {
  jobs?: readonly WaitUpsellJobLike[];
  job?: WaitUpsellJobLike;
  pageName?: CreativePage;
  studioId?: string;
}) {
  const { t } = useI18n();
  const { account } = useAccountSummary({ eager: false });
  const accountKey = resolveAccountStorageKey(account);
  const storageEpoch = getPrivateStorageEpoch();
  const effectiveJobs = useMemo(
    () => (jobs ? jobs : job ? [job] : []),
    [jobs, job],
  );

  const activeJob = job && (job.state === 'queued' || job.state === 'running')
    ? job
    : effectiveJobs.find(item => item.state === 'running' || item.state === 'queued');

  const offer = resolveTieredUpsellAudience(account, { allowGuest: true });
  const jobId = activeJob?.id ?? '';
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    if (!offer || !jobId) {
      setAllowed(false);
      return;
    }
    setAllowed(claimWaitSlot(accountKey, jobId));
    const sync = () => setAllowed(isWaitSlotOwner(accountKey, jobId));
    waitListeners.add(sync);
    return () => {
      waitListeners.delete(sync);
    };
  }, [accountKey, jobId, offer]);

  if (!activeJob || !offer || !allowed) return null;

  const activeStudio = studioId
    || getV2ActivePageContext()?.studio
    || (pageName === 'assets' ? 'assets' : 'motion');
  const modality: MonetizationModality =
    activeJob.modality === 'image' || activeJob.modality === 'video' || activeJob.modality === 'audio' ? activeJob.modality : 'all';
  const placementId = waitUpsellPlacementId(activeStudio, modality, offer.targetTier);
  const copy = WAIT_COPY_BY_TIER[offer.targetTier];

  return (
    <InlineUpgradeStrip
      testId="e21-wait-upsell-bar"
      surface="wait"
      compact
      dismissible
      onDismiss={() => {
        if (isCurrentPrivateStorageEpoch(storageEpoch)) {
          dismissWaitUpsell(accountKey);
        } else {
          setAllowed(false);
        }
      }}
      audience={offer.audience}
      requiredPlan={offer.targetTier}
      title={t(copy.title)}
      ctaLabel={t(offer.audience === 'guest' ? 'Sign in to upgrade' : copy.cta)}
      pageName={pageName}
      v2Page={mapCreativePageToV2Page(pageName)}
      v2Area="entitlement_gate"
      v2ViewElement="wait_upsell"
      v2ClickOptionValue={`wait_upsell_${offer.targetTier}`}
      v2DismissOptionValue="wait_upsell"
      studioId={activeStudio}
      v2Studio={normalizeStudio(activeStudio)}
      modality={modality}
      v2HookId="plan_tier_gate"
      entitlementHookId="generation_wait_upsell"
      placementId={placementId}
      viewKey={`wait_upsell:${activeStudio}:${modality}:${offer.targetTier}`}
    />
  );
}
