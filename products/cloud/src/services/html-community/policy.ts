import type { HtmlCommunityItem, HtmlCommunityVisibility } from '../../../shared/html-community.ts';
import { HTML_COMMUNITY_DEFAULT_QUOTAS } from './helpers.ts';
import { normalizePlanTier } from '../billing-plan.ts';
import type { HtmlCloudViewer, HtmlCommunityQuotaLimits, HtmlCommunityStorePort, HtmlPolicyPort } from './ports.ts';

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

export function needsManualReview(item: HtmlCommunityItem): boolean {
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

export function createHtmlCommunityPolicy(
  overrides?: Partial<HtmlCommunityQuotaLimits>,
): HtmlPolicyPort {
  const limits = readHtmlCommunityQuotaLimits(overrides);

  const isPaidViewer = (viewer: HtmlCloudViewer): boolean => {
    const normalized = normalizePlanTier(viewer.plan, {
      subscriptionEntitlementStatus: viewer.subscriptionStatus,
    });
    return normalized.mediaEntitlement === 'included';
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
        { requiredTier: 'plus' },
      );
    }
  }
}
