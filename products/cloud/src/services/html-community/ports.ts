import type {
  HtmlCommunityComment,
  HtmlCommunityItem,
  HtmlCommunityModerationStatus,
  HtmlCommunitySeoTemplates,
  HtmlCommunityStats,
  HtmlUserProfile,
} from '../../../shared/html-community.ts';

export type HtmlCloudViewer = {
  userId: string | null;
  displayName: string;
  handle: string;
  email?: string | null;
  plan?: string | null;
  subscriptionStatus?: string | null;
  avatarUrl?: string | null;
  signedIn: boolean;
};

export type HtmlStatsDelta = {
  views?: number;
  plays?: number;
  likes?: number;
  remixes?: number;
  comments?: number;
  shares?: number;
  reactionDelta?: { id: string; delta: number };
};

export type HtmlModerationDecision = Exclude<HtmlCommunityModerationStatus, 'none'>;

export interface HtmlCommunityStorePort {
  listPublicSubmissions(limit?: number): Promise<HtmlCommunityItem[]>;
  listAuthorSubmissions(authorId: string, limit?: number): Promise<HtmlCommunityItem[]>;
  getSubmissionsByIds(ids: readonly string[]): Promise<HtmlCommunityItem[]>;
  listModerationQueue(options?: { status?: HtmlCommunityModerationStatus; limit?: number }): Promise<HtmlCommunityItem[]>;
  countPendingModeration(): Promise<number>;
  recordDeployment(authorId: string): Promise<void>;
  countAuthorDailyDeploys(authorId: string, sinceMs: number): Promise<number>;
  countAuthorPublicLinks(authorId: string): Promise<number>;
  withFingerprintLock<T>(fingerprint: string, fn: () => Promise<T>): Promise<T>;
  hasDuplicateFingerprint(fingerprint: string, excludeId?: string): Promise<boolean>;
  getSubmission(idOrSlug: string): Promise<HtmlCommunityItem | null>;
  /** Viewer ID of whoever currently publishes this design, game or motion link. */
  findPublicationOwner(slug: string): Promise<string | null>;
  listSeoReviews(limit: number, offset: number): Promise<HtmlCommunityItem[]>;
  updateSeoDraft(expected: HtmlCommunityItem, draft: NonNullable<HtmlCommunityItem['seoEnrichment']>, approvedAt?: number): Promise<HtmlCommunityItem | null>;
  upsertSubmission(item: HtmlCommunityItem & { expected?: HtmlCommunityItem }, actor?: 'owner' | 'moderator'): Promise<HtmlCommunityItem>;
  enqueueReviewCard(submissionId: string, version: string, screening: boolean): Promise<void>;
  finishReviewScreening(submissionId: string, version: string, superseded: boolean): Promise<void>;
  deleteSubmission(id: string): Promise<boolean>;
  getStatsByIds(itemIds: readonly string[]): Promise<Map<string, HtmlCommunityStats>>;
  getStats(itemId: string): Promise<HtmlCommunityStats | null>;
  incrementStats(itemId: string, delta: HtmlStatsDelta): Promise<HtmlCommunityStats>;
  listComments(itemId: string): Promise<HtmlCommunityComment[]>;
  insertComment(comment: HtmlCommunityComment): Promise<HtmlCommunityComment>;
  getProfile(userId: string): Promise<HtmlUserProfile | null>;
  saveProfile(profile: HtmlUserProfile): Promise<HtmlUserProfile>;
  withUserLock<T>(userId: string, fn: (scopedStore: HtmlCommunityStorePort) => Promise<T>): Promise<T>;
  withModerationTransaction<T>(fn: (store: HtmlCommunityStorePort) => Promise<T>): Promise<T>;
  appendModerationLog(entry: {
    itemId: string;
    decision: HtmlModerationDecision;
    reason: string | null;
    actorId: string;
  }): Promise<void>;
}

export interface PublishedHtmlSnapshot {
  snapshotRevision: string;
  contentFingerprint: string;
  shareUrl: string;
  previewUrl: string;
  entryPath: string;
  fileCount: number;
  totalBytes: number;
}

export interface HtmlArtifactPublisherPort {
  readonly shareOrigin: string;
  readonly shareShellOrigin?: string | null;
  publishBundle(input: {
    slug: string;
    entryPath: string;
    files: ReadonlyMap<string, Uint8Array>;
  }): Promise<PublishedHtmlSnapshot>;
  readSnapshotFile(snapshotRevision: string, relativePath: string, maxBytes?: number): Promise<Buffer>;
  uploadProfileMedia(input: {
    userId: string;
    kind: 'avatar' | 'cover';
    bytes: Buffer;
    mime: string;
  }): Promise<{ url: string; key: string }>;
  readProfileMedia(key: string): Promise<{ bytes: Buffer; contentType: string } | null>;
  isTrustedShareUrl(rawUrl: string): boolean;
}

export interface HtmlCommunityQuotaLimits {
  readonly freeMaxBundleBytes: number;
  readonly paidMaxBundleBytes: number;
  readonly freeDailyDeployLimit: number;
  readonly freeMaxPublicLinks: number;
  readonly autoApproveEnabled: boolean;
  readonly autoApproveMinScore: number;
}

export interface HtmlPolicyPort {
  readonly limits: HtmlCommunityQuotaLimits;
  isPaidViewer(viewer: HtmlCloudViewer): boolean;
  maxBundleBytesFor(viewer: HtmlCloudViewer): number;
  assertCanUseVisibility(viewer: HtmlCloudViewer, visibility: 'public' | 'unlisted' | 'private'): void;
  shouldAutoApprove(preflightOk: boolean, autoScore: number): boolean;
}

export interface HtmlCatalogPort {
  loadCuratedItems(): Promise<HtmlCommunityItem[]>;
  loadFallbackItems?(): Promise<HtmlCommunityItem[]>;
  getCachedHubCopy?(locale: string): {
    seoTitle: string;
    seoDescription: string;
    heading: string;
    brandSuffix: string;
    seoTemplates?: HtmlCommunitySeoTemplates;
  } | null;
  getCachedCategoryCopy?(locale: string, category: HtmlCommunityItem['category']): {
    label: string;
    seoTitle: string;
    seoDescription: string;
  } | null;
}
