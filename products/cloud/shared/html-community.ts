import type { HtmlBundleOptimizationSummary } from './html-bundle-treeshake.ts';
import type { WebPublishStats, WebPublishTargetKind } from './web-publish.ts';

export type { HtmlBundleOptimizationSummary };

export const HTML_COMMUNITY_BRAND_NAME = 'OpenDesign Explore';
export const HTML_COMMUNITY_CANONICAL_BASE = '/html-explore';

export const HTML_COMMUNITY_CATEGORIES = [
  'games',
  'web-apps',
  'decks-reports',
  'tools-dashboards',
  'motion-3d',
  'other',
] as const;

export type HtmlCommunityCategory = typeof HTML_COMMUNITY_CATEGORIES[number];

export const HTML_COMMUNITY_CATEGORY_META: ReadonlyArray<{
  id: HtmlCommunityCategory;
  label: string;
  icon: string;
}> = [
  { id: 'games', label: 'Games & Playables', icon: 'gamepad-line' },
  { id: 'web-apps', label: 'Web & Mobile Apps', icon: 'layout-2-line' },
  { id: 'decks-reports', label: 'Decks & Reports', icon: 'slideshow-line' },
  { id: 'tools-dashboards', label: 'Tools & Dashboards', icon: 'bar-chart-box-line' },
  { id: 'motion-3d', label: 'Motion & 3D', icon: 'sparkling-line' },
  { id: 'other', label: 'Other HTML', icon: 'code-s-slash-line' },
];

export type HtmlCommunityVisibility = 'public' | 'unlisted' | 'private';

export type HtmlCommunityModerationStatus =
  | 'none'
  | 'pending'
  | 'approved'
  | 'featured'
  | 'rejected'
  | 'taken_down';

export type HtmlCommunitySourceKind =
  | 'user-published'
  | 'open-source'
  | 'game-template'
  | 'curated-game'
  | 'design-template'
  | 'motion-template';

export type HtmlCommunityDeploymentMode =
  | 'cloud'
  | 'local_preview'
  | 'builtin';

export const HTML_COMMUNITY_REACTIONS = [
  'love',
  'unicorn',
  'mindblown',
  'hands',
  'fire',
  'money',
] as const;
export type HtmlCommunityReactionId = typeof HTML_COMMUNITY_REACTIONS[number];

export type HtmlCommunitySortMode = 'for_you' | 'trending' | 'latest' | 'following';

export type HtmlRecommendReason =
  | 'followed_category'
  | 'followed_topic'
  | 'followed_author'
  | 'similar_to_remixed'
  | 'similar_to_liked'
  | 'similar_to_viewed'
  | 'featured'
  | 'trending'
  | 'fresh_discovery';

export type HtmlRemixTarget = {
  studio: 'game' | 'design' | 'motion';
  mode: string;
  templateId?: string;
  prompt: string;
};

export type HtmlCommunityStats = {
  views: number;
  plays: number;
  likes: number;
  remixes: number;
  comments: number;
  shares: number;
  reactions: Record<string, number>;
};

export type HtmlCommunityWebPublishRef = {
  targetKind: WebPublishTargetKind;
  targetId: string;
  slug?: string;
  version?: number;
  status: 'published' | 'stopped' | 'local_preview';
  totalBytes?: number;
  fileCount?: number;
  cloudStats?: WebPublishStats;
};

export type HtmlModerationPreflight = {
  listingReview?: { revision: string; reason: 'review' | 'thin' };
  snapshotReview?: { target: string; decision: 'approved' | 'rejected' };
  ok: boolean;
  warnings: string[];
  blockers?: string[];
  autoScore: number;
  fileCount: number;
  totalBytes: number;
  checkedAt: number;
};

export type HtmlCommunitySeoFaq = {
  question: string;
  answer: string;
};

export type HtmlCommunitySeoTemplates = {
  tagTitleTemplate?: string;
  tagDescriptionTemplate?: string;
  detailTitleCategorySuffix?: Partial<Record<HtmlCommunityCategory, string>>;
  detailTitleHtmlPreviewLabel?: string;
  detailDescriptionHtmlSuffix?: string;
  defaultDetailFaqs?: HtmlCommunitySeoFaq[];
};

export type SeoReviewReason = 'review' | 'thin' | 'invalid' | 'link' | 'contact' | 'claim' | 'identity';

export type HtmlCommunitySeoEnrichment = {
  partial?: boolean;
  review?: {
    version: string;
    digest: string;
    reasons: SeoReviewReason[];
    status: 'pending' | 'automatic' | 'approved' | 'rejected';
  };
  seoTitle?: string;
  seoDescription?: string;
  seoOverview?: string;
  faqs?: HtmlCommunitySeoFaq[];
  suggestedCategory?: HtmlCommunityCategory;
  suggestedTags?: string[];
  failureReason?: string;
  contentHash?: string;
  suggestedTranslations?: HtmlCommunityItem['i18n'];
  techSignals?: string[];
  qualityScore?: number;
  moderationHint?: 'clean' | 'review' | 'thin';
  source: 'llm' | 'heuristic';
  model?: string | null;
  enrichedAt: number;
};

export type HtmlCommunityItem = {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: HtmlCommunityCategory;
  tags: string[];
  sourceKind: HtmlCommunitySourceKind;
  deploymentMode: HtmlCommunityDeploymentMode;
  shareUrl: string;
  previewUrl: string;
  previewVideoUrl?: string | null;
  coverUrl?: string | null;
  sourceRepoUrl?: string | null;
  sourceLicense?: string | null;
  authorId: string;
  authorName: string;
  authorHandle?: string | null;
  authorAvatar?: string | null;
  visibility: HtmlCommunityVisibility;
  moderationStatus: HtmlCommunityModerationStatus;
  moderationReason?: string | null;
  reviewedAt?: number | null;
  editorialRank?: number | null;
  showShareShell?: boolean;
  snapshotRevision?: string | null;
  entryPath?: string | null;
  preflight?: HtmlModerationPreflight;
  seoEnrichment?: HtmlCommunitySeoEnrichment | null;
  seoDisplay?: { overview?: string; faqs?: HtmlCommunitySeoFaq[] };
  allowRemix: boolean;
  remixOfId?: string | null;
  remixTarget?: HtmlRemixTarget;
  qualityScore: number;
  createdAt: number;
  updatedAt: number;
  publishedAt: number;
  stats: HtmlCommunityStats;
  webPublish?: HtmlCommunityWebPublishRef;
  i18n?: Record<string, { title?: string; description?: string; seoOverview?: string; faqs?: HtmlCommunitySeoFaq[] }>;
  recommendReason?: HtmlRecommendReason | null;
  rankingScore?: number;
};

export type HtmlCommentAnchor = {
  /** Horizontal position in percent (0-100) relative to the preview stage. */
  x: number;
  /** Vertical position in percent (0-100) relative to the preview stage. */
  y: number;
  /** Optional short element/region label. */
  label?: string;
};

export type HtmlCommunityComment = {
  id: string;
  itemId: string;
  parentId: string | null;
  authorId: string;
  authorName: string;
  body: string;
  anchor?: HtmlCommentAnchor | null;
  createdAt: number;
};

export type HtmlUserEngagementAction =
  | 'view'
  | 'dwell'
  | 'like'
  | 'reaction'
  | 'bookmark'
  | 'remix'
  | 'share'
  | 'comment'
  | 'not_interested';

export type HtmlUserEngagementEvent = {
  itemId: string;
  category: HtmlCommunityCategory;
  tags: string[];
  authorId: string;
  action: HtmlUserEngagementAction;
  dwellMs?: number;
  at: number;
};

export type HtmlUserFollows = {
  categories: HtmlCommunityCategory[];
  topics: string[];
  authors: string[];
};

export const HTML_PROFILE_COVER_PRESETS = ['aurora', 'cosmos', 'sunset', 'emerald', 'prism'] as const;
export type HtmlProfileCoverPreset = typeof HTML_PROFILE_COVER_PRESETS[number];

export type HtmlUserProfile = {
  viewerId: string;
  displayName: string;
  handle: string;
  bio: string;
  avatarUrl?: string | null;
  coverUrl?: string | null;
  coverPreset?: HtmlProfileCoverPreset;
  website?: string | null;
  follows: HtmlUserFollows;
  likedIds: string[];
  bookmarkedIds: string[];
  notInterestedIds: string[];
  reactions: Record<string, HtmlCommunityReactionId[]>;
  engagements: HtmlUserEngagementEvent[];
  updatedAt: number;
};

export type HtmlCommunityViewerState = {
  viewerId: string;
  likedIds: string[];
  bookmarkedIds: string[];
  reactions: Record<string, HtmlCommunityReactionId[]>;
  follows: HtmlUserFollows;
};

export type HtmlCommunityHotBoardItem = {
  i18n?: HtmlCommunityItem['i18n'];
  id: string;
  title: string;
  category: HtmlCommunityCategory;
  authorName: string;
  coverUrl?: string | null;
  sourceKind?: HtmlCommunitySourceKind;
  score: number;
  likes: number;
  views: number;
  remixes: number;
};

export type HtmlCommunityHotTopic = {
  tag: string;
  count: number;
  heat: number;
};

export type HtmlCommunitySuggestedAuthor = {
  authorId: string;
  authorName: string;
  authorAvatar?: string | null;
  itemCount: number;
  totalLikes: number;
  primaryCategory: HtmlCommunityCategory;
};

export type HtmlCommunityFeedResponse = {
  items: HtmlCommunityItem[];
  total: number;
  nextCursor: string | null;
  sort: HtmlCommunitySortMode;
  categoryCounts: Record<string, number>;
  hotItems7d: HtmlCommunityHotBoardItem[];
  hotItems30d: HtmlCommunityHotBoardItem[];
  hotTopics: HtmlCommunityHotTopic[];
  suggestedAuthors: HtmlCommunitySuggestedAuthor[];
  pendingModerationCount: number;
  viewer: HtmlCommunityViewerState;
};

export type HtmlUserProfileResponse = {
  profile: HtmlUserProfile;
  account: {
    signedIn: boolean;
    name?: string | null;
    email?: string | null;
    plan?: string | null;
    avatarUrl?: string | null;
  };
  metrics: {
    publishedCount: number;
    cloudLiveCount: number;
    approvedCommunityCount: number;
    pendingReviewCount: number;
    totalViews: number;
    totalLikes: number;
    totalRemixes: number;
    totalComments: number;
  };
  publications: HtmlCommunityItem[];
  savedItems: HtmlCommunityItem[];
  likedItems: HtmlCommunityItem[];
  followedAuthors?: Array<{
    authorId: string;
    authorName: string;
    authorHandle?: string;
    authorAvatar?: string | null;
  }>;
};

/**
 * Hard visibility gate for the public OpenDesign Explore feed & SEO indexing.
 * Curated open-source & built-in templates are visible unless rejected or taken down;
 * user-published items MUST have public visibility AND approved/featured moderation status.
 */
export function isVisibleInPublicHtmlCommunity(
  item: Pick<HtmlCommunityItem, 'visibility' | 'moderationStatus'> & { sourceKind?: HtmlCommunitySourceKind },
): boolean {
  if (item.moderationStatus === 'rejected' || item.moderationStatus === 'taken_down') {
    return false;
  }
  if (
    item.sourceKind === 'game-template'
    || item.sourceKind === 'curated-game'
    || item.sourceKind === 'design-template'
    || item.sourceKind === 'motion-template'
  ) {
    return item.visibility === 'public';
  }
  return (
    item.visibility === 'public'
    && (item.moderationStatus === 'approved' || item.moderationStatus === 'featured')
  );
}

export function inferHtmlCategoryFromMetadata(input: {
  scenario?: string | null;
  title?: string | null;
  description?: string | null;
  tags?: readonly string[];
}): HtmlCommunityCategory {
  const scenario = (input.scenario ?? '').trim().toLowerCase();
  if (scenario === 'game') return 'games';
  if (scenario === 'prototype' || scenario === 'mobile-app' || scenario === 'web-clone') return 'web-apps';
  if (scenario === 'deck' || scenario === 'document') return 'decks-reports';
  if (scenario === 'live-artifact') return 'tools-dashboards';
  if (scenario === 'webgl' || scenario === 'motion') return 'motion-3d';

  const haystack = [
    input.title ?? '',
    input.description ?? '',
    ...(input.tags ?? []),
  ].join(' ').toLowerCase();

  if (/\b(game|arcade|puzzle|shooter|rpg|platformer|chess|tetris|snake|3d-game|playable)\b/.test(haystack)) {
    return 'games';
  }
  if (/\b(deck|slides|presentation|pitch|report|document|resume|newsletter|invoice|whitepaper)\b/.test(haystack)) {
    return 'decks-reports';
  }
  if (/\b(dashboard|chart|analytics|calculator|converter|formatter|editor|timer|planner|kanban|tool)\b/.test(haystack)) {
    return 'tools-dashboards';
  }
  if (/\b(webgl|threejs|shader|canvas|animation|motion|particles|generative|3d)\b/.test(haystack)) {
    return 'motion-3d';
  }
  if (/\b(app|landing|saas|portfolio|profile|ecommerce|checkout|mobile|website|prototype|ui)\b/.test(haystack)) {
    return 'web-apps';
  }
  return 'other';
}
