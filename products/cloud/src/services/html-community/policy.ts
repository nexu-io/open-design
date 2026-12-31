import { sha256Canonical } from '../../../shared/idempotency-key.ts';
import type { HtmlCommunityItem, HtmlCommunityVisibility } from '../../../shared/html-community.ts';
import { HTML_COMMUNITY_DEFAULT_QUOTAS } from './helpers.ts';
import { seoVersion } from './seo-review.ts';
import { extractHtmlSeoSignals, hasThinContent } from './seo-enrichment.ts';
import { normalizePlanTier } from '../billing-plan.ts';
import type { HtmlArtifactPublisherPort, HtmlCloudViewer, HtmlCommunityQuotaLimits, HtmlCommunityStorePort, HtmlPolicyPort } from './ports.ts';

export class HtmlCommunityError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function linkPreflight(now: number): HtmlCommunityItem['preflight'] {
  // A link has no complete bundle manifest. Never attest to a previous upload's checks.
  return {
    ok: false,
    warnings: ['Review the submitted links manually or upload the complete bundle for automated checks.'],
    autoScore: 0,
    checkedAt: now,
    fileCount: 0,
    totalBytes: 0,
  };
}

export function snapshotTarget(item: HtmlCommunityItem) {
  return sha256Canonical([item.id, item.snapshotRevision, item.entryPath, item.shareUrl, item.previewUrl]);
}

// A listing decision and permission to serve the reviewed files have different lifetimes.
export function reviewedPreflight(item: HtmlCommunityItem, decision = item.moderationStatus): HtmlCommunityItem['preflight'] {
  let check = item.preflight;
  if (check?.listingReview && decision !== 'pending' && decision !== 'none') {
    check = { ...check };
    delete check.listingReview;
  }
  if (!item.snapshotRevision || !check?.fileCount) return check;
  if (decision === 'rejected' || decision === 'taken_down') {
    return { ...check, snapshotReview: { target: snapshotTarget(item), decision: 'rejected' } };
  }
  if (decision === 'approved' || decision === 'featured') {
    if (check.ok && !check.snapshotReview) return check;
    return { ...check, snapshotReview: { target: snapshotTarget(item), decision: 'approved' } };
  }
  return check;
}

export function needsManualReview(item: HtmlCommunityItem): boolean {
  const review = item.preflight?.snapshotReview;
  if (review) return review.decision !== 'approved' || review.target !== snapshotTarget(item);
  return item.preflight?.ok === false && item.moderationStatus !== 'approved' && item.moderationStatus !== 'featured';
}

export function canViewItem(item: HtmlCommunityItem, viewer: HtmlCloudViewer): boolean {
  if (item.moderationStatus === 'taken_down') return false;
  if (viewer.userId && item.authorId === viewer.userId) return true;
  if (needsManualReview(item) || item.visibility === 'private' || item.moderationStatus === 'rejected') return false;
  if (item.visibility === 'public' && item.sourceKind === 'user-published') {
    return item.moderationStatus === 'approved' || item.moderationStatus === 'featured';
  }
  return true;
}

export function publicationReview(
  item: HtmlCommunityItem, visibility: HtmlCommunityVisibility, intent: 'settings' | 'submit' | 'withdraw',
): Pick<HtmlCommunityItem, 'moderationStatus' | 'moderationReason' | 'reviewedAt' | 'preflight'> {
  const preflight = reviewedPreflight(item);
  const previous = item.moderationStatus;
  let status = previous;
  if (visibility === 'public') {
    if (previous === 'none' || (previous === 'rejected' && intent === 'submit')) status = 'pending';
  } else if (intent === 'withdraw' || previous === 'pending') {
    if (previous === 'rejected' || preflight?.snapshotReview?.decision === 'rejected') status = 'rejected';
    else status = needsManualReview(item) ? 'pending' : 'none';
  }
  return {
    preflight, moderationStatus: status,
    moderationReason: status === previous ? item.moderationReason : null,
    reviewedAt: status === previous ? item.reviewedAt : null,
  };
}

export async function readReviewSource(item: HtmlCommunityItem, publisher: HtmlArtifactPublisherPort): Promise<string | null> {
  if (!item.snapshotRevision || !item.entryPath) return null;
  try {
    const entry = await publisher.readSnapshotFile(item.snapshotRevision, item.entryPath);
    return entry.toString('utf8');
  } catch {
    console.warn('HTML review source unavailable');
    return null;
  }
}

export async function queuePendingReview(store: HtmlCommunityStorePort, saved: HtmlCommunityItem, screening: boolean) {
  if (saved.visibility === 'public' && saved.moderationStatus === 'pending') {
    await store.enqueueReviewCard(saved.id, seoVersion(saved), screening);
  }
}

export async function retainListingReview(
  store: HtmlCommunityStorePort, item: HtmlCommunityItem, reason: 'review' | 'thin',
  enqueue?: typeof queuePendingReview,
): Promise<HtmlCommunityItem> {
  const revision = item.snapshotRevision;
  if (!revision || !item.authorId) return item;
  return store.withUserLock(item.authorId, async scoped => {
    const current = await scoped.getSubmission(item.id);
    if (!current?.preflight || current.snapshotRevision !== revision || current.reviewedAt !== item.reviewedAt ||
        (current.moderationStatus !== 'pending' && current.moderationStatus !== 'none')) return current ?? item;
    const saved = await scoped.upsertSubmission({
      ...current, expected: current,
      preflight: { ...current.preflight, listingReview: { revision, reason } },
      updatedAt: Math.max(Date.now(), current.updatedAt + 1),
    }, 'moderator');
    // Recording a manual hold advances the version. Queue that version in the same transaction.
    if (enqueue) await enqueue(scoped, saved, false);
    return saved;
  });
}

export async function automaticReviewSource(
  item: HtmlCommunityItem, policy: HtmlPolicyPort, publisher: HtmlArtifactPublisherPort,
): Promise<string | null> {
  const check = item.preflight;
  if (item.visibility !== 'public' || item.moderationStatus !== 'pending' ||
      !check?.fileCount || !item.snapshotRevision || !item.entryPath || check.snapshotReview?.decision === 'rejected' ||
      check.listingReview?.revision === item.snapshotRevision || !policy.shouldAutoApprove(check.ok, check.autoScore)) return null;

  const html = await readReviewSource(item, publisher);
  if (!html) return null;
  return hasThinContent(item.title, item.description, extractHtmlSeoSignals(html, true).textExcerpt) ? null : html;
}

export async function savePublication(
  store: HtmlCommunityStorePort, item: HtmlCommunityItem, current: HtmlCommunityItem | null,
  source: string | null, screen: boolean, upload: boolean, enqueue?: typeof queuePendingReview,
) {
  const write = async (duplicate: boolean) => {
    const hold = current?.preflight?.listingReview;
    const keepReview = hold && hold.revision === item.snapshotRevision;
    const eligible = source !== null && !duplicate && !keepReview;
    const check = keepReview && item.preflight ? { ...item.preflight, listingReview: hold } : item.preflight;
    const preflight = duplicate && upload && check ? {
      ...check,
      warnings: [...check.warnings, 'Duplicate bundle detected; requires editorial review before public listing.'],
      autoScore: Math.max(30, check.autoScore - 25),
    } : check;
    const saved = await store.upsertSubmission({
      ...item, preflight, qualityScore: upload && preflight ? preflight.autoScore : item.qualityScore,
      ...(eligible && !screen ? { moderationStatus: 'approved', reviewedAt: Date.now() } : {}),
      updatedAt: Math.max(item.updatedAt, (current?.updatedAt ?? 0) + 1), expected: current ?? undefined,
    });
    if (enqueue) await enqueue(store, saved, eligible && screen);
    return { saved, screening: eligible && screen };
  };
  const fingerprint = item.snapshotRevision;
  if (!fingerprint || (!upload && source === null)) return write(false);
  return store.withFingerprintLock(fingerprint, async () =>
    write(await store.hasDuplicateFingerprint(fingerprint, item.id)));
}

export function assertProfileVersion(item: HtmlCommunityItem, input: { snapshotRevision?: string; updatedAt?: number }) {
  // Older profile cards without a revision are valid only for the original upload.
  const changed = input.snapshotRevision === undefined
    ? !item.preflight || (item.preflight.fileCount > 0 && item.preflight.checkedAt > item.createdAt)
    : input.snapshotRevision !== item.snapshotRevision;
  if (changed || (input.updatedAt !== undefined && input.updatedAt !== item.updatedAt)) {
    throw new HtmlCommunityError(409, 'SUBMISSION_CHANGED', 'This work has changed. Refresh and check the latest version before submitting.');
  }
}

export function assertOwnerMayEdit(status: string | undefined): void {
  if (status === 'taken_down') {
    throw new HtmlCommunityError(410, 'PUBLICATION_TAKEN_DOWN', 'This HTML publication is no longer available.');
  }
}

function readHtmlCommunityQuotaLimits(
  overrides?: Partial<HtmlCommunityQuotaLimits>,
): HtmlCommunityQuotaLimits {
  return {
    freeMaxBundleBytes: overrides?.freeMaxBundleBytes ?? HTML_COMMUNITY_DEFAULT_QUOTAS.freeMaxBundleBytes,
    paidMaxBundleBytes: overrides?.paidMaxBundleBytes ?? HTML_COMMUNITY_DEFAULT_QUOTAS.paidMaxBundleBytes,
    freeDailyDeployLimit: overrides?.freeDailyDeployLimit ?? HTML_COMMUNITY_DEFAULT_QUOTAS.freeDailyDeployLimit,
    freeMaxPublicLinks: overrides?.freeMaxPublicLinks ?? HTML_COMMUNITY_DEFAULT_QUOTAS.freeMaxPublicLinks,
    autoApproveEnabled: overrides?.autoApproveEnabled ?? false,
    autoApproveMinScore: overrides?.autoApproveMinScore ?? 75,
  };
}

// Media eligibility can expand independently of private hosting and publishing quotas.
const PAID_HTML_HOSTING_PLANS = new Set(['plus', 'pro', 'max', 'team', 'enterprise']);

export function createHtmlCommunityPolicy(
  overrides?: Partial<HtmlCommunityQuotaLimits>,
): HtmlPolicyPort {
  const limits = readHtmlCommunityQuotaLimits(overrides);

  const isPaidViewer = (viewer: HtmlCloudViewer): boolean => {
    const { plan } = normalizePlanTier(viewer.plan, {
      subscriptionEntitlementStatus: viewer.subscriptionStatus,
    });
    return PAID_HTML_HOSTING_PLANS.has(plan) || plan.startsWith('team_');
  };

  return {
    limits,
    isPaidViewer,
    maxBundleBytesFor(viewer) {
      return isPaidViewer(viewer) ? limits.paidMaxBundleBytes : limits.freeMaxBundleBytes;
    },
    assertCanUseVisibility(viewer, visibility) {
      if (visibility === 'private' && !isPaidViewer(viewer)) {
        throw new HtmlCommunityError(
          402,
          'PLAN_UPGRADE_REQUIRED',
          'Private HTML hosting requires a Plus or higher plan. Public and Unlisted hosting remain free.',
          { requiredTier: 'plus', visibility: 'private' },
        );
      }
    },
    shouldAutoApprove(preflightOk, autoScore) {
      return limits.autoApproveEnabled && preflightOk && autoScore >= limits.autoApproveMinScore;
    },
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export async function assertFreeQuotas(
  policy: HtmlPolicyPort,
  store: HtmlCommunityStorePort,
  viewer: HtmlCloudViewer,
  visibility: HtmlCommunityVisibility,
  previousVisibility: HtmlCommunityVisibility | undefined,
  deploying: boolean,
): Promise<void> {
  if (!viewer.userId || policy.isPaidViewer(viewer)) return;
  if (deploying) {
    const daily = await store.countAuthorDailyDeploys(viewer.userId, Date.now() - DAY_MS);
    if (daily >= policy.limits.freeDailyDeployLimit) {
      throw new HtmlCommunityError(
        429,
        'DAILY_DEPLOY_QUOTA_EXCEEDED',
        `Free accounts can deploy up to ${policy.limits.freeDailyDeployLimit} HTML creations per 24 hours.`,
        { limit: policy.limits.freeDailyDeployLimit },
      );
    }
  }
  if (visibility === 'public' && previousVisibility !== 'public') {
    const publicCount = await store.countAuthorPublicLinks(viewer.userId);
    if (publicCount >= policy.limits.freeMaxPublicLinks) {
      throw new HtmlCommunityError(
        402,
        'PUBLIC_LINK_QUOTA_EXCEEDED',
        `Free accounts can keep up to ${policy.limits.freeMaxPublicLinks} public HTML links active.`,
        { requiredTier: 'plus', limit: policy.limits.freeMaxPublicLinks },
      );
    }
  }
}
