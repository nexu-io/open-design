import { randomUUID } from 'node:crypto';
import { sha256Canonical } from '../../../shared/idempotency-key.ts';
import type { HtmlBundleOptimizationSummary } from '../../../shared/html-bundle-treeshake.ts';
import {
  HTML_COMMUNITY_REACTIONS,
  HTML_PROFILE_COVER_PRESETS,
  inferHtmlCategoryFromMetadata,
  isVisibleInPublicHtmlCommunity,
  type HtmlCommentAnchor,
  type HtmlCommunityCategory,
  type HtmlCommunityComment,
  type HtmlCommunityFeedResponse,
  type HtmlCommunityItem,
  type HtmlCommunityReactionId,
  type HtmlCommunitySeoTemplates,
  type HtmlCommunitySortMode,
  type HtmlCommunityStats,
  type HtmlCommunityVisibility,
  type HtmlProfileCoverPreset,
  type HtmlUserEngagementAction,
  type HtmlUserEngagementEvent,
  type HtmlUserFollows,
  type HtmlUserProfile,
  type HtmlUserProfileResponse,
} from '../../../shared/html-community.ts';
import {
  buildDefaultHtmlProfile as defaultProfile,
  mergeHtmlCommunityStats as mergeStats,
  normalizeHtmlCategory,
  normalizeHtmlTags,
} from './helpers.ts';
import { computeHotHtmlItems, computeHotHtmlTopics, computeSuggestedAuthors, rankHtmlCommunityFeed } from '../../../shared/html-community-ranking.ts';
import { type ReviewTarget } from './reviewer-preview.ts';
import {
  automaticReviewSource,
  savePublication,
  canViewItem,
  assertFreeQuotas,
  assertOwnerMayEdit,
  HtmlCommunityError,
  linkPreflight,
  needsManualReview,
  publicationReview,
  assertProfileVersion,
} from './policy.ts';
import { acceptsSeoDraft, displayHtmlItem, seoVersion } from './seo-review.ts';
import { emptyHtmlStats, executeUploadAndDeploy, safeHtmlSlug, type UploadAndDeployInput } from './upload-deploy.ts';
import type { HtmlCloudViewer, HtmlCommunityStorePort, HtmlStatsDelta } from './ports.ts';
import { HtmlModerationService } from './moderation-service.ts';

export { HtmlCommunityError, type UploadAndDeployInput };

const STATEFUL_TOGGLE_ACTIONS = new Set<HtmlUserEngagementAction>(['like', 'bookmark', 'reaction', 'not_interested']);

export class HtmlCommunityService extends HtmlModerationService {
  get maxUploadBytes() {
    return Math.max(this.policy.limits.freeMaxBundleBytes, this.policy.limits.paidMaxBundleBytes);
  }

  private async attachStats(
    seeded: readonly HtmlCommunityItem[],
    submissions: readonly HtmlCommunityItem[],
    store: HtmlCommunityStorePort = this.store,
  ): Promise<HtmlCommunityItem[]> {
    const ids = [...seeded.map((i) => i.id), ...submissions.map((s) => s.id)];
    const statsMap = await store.getStatsByIds(ids);
    const byId = new Map<string, HtmlCommunityItem>();
    for (const item of seeded) {
      byId.set(item.id, { ...item, stats: mergeStats(item.stats, statsMap.get(item.id)) });
    }
    for (const sub of submissions) {
      byId.set(sub.id, { ...displayHtmlItem(sub), stats: statsMap.get(sub.id) ?? sub.stats });
    }
    return [...byId.values()];
  }

  private async readCatalog(requireComplete = false) {
    try {
      return { items: await this.catalog.loadCuratedItems(), partial: false };
    } catch (error) {
      if (requireComplete || !this.catalog.loadFallbackItems) throw error;
      return { items: await this.catalog.loadFallbackItems(), partial: true };
    }
  }

  private async loadPublicCorpus(limit = 500, requireComplete = false): Promise<HtmlCommunityItem[]> {
    const [catalog, submissions] = await Promise.all([
      this.readCatalog(requireComplete),
      this.store.listPublicSubmissions(limit),
    ]);
    return this.attachStats(catalog.items, submissions);
  }

  private async resolveSingleItem(
    idOrSlug: string,
    store: HtmlCommunityStorePort = this.store,
  ): Promise<{ item: HtmlCommunityItem; baseStats: HtmlCommunityStats } | null> {
    const sub = await store.getSubmission(idOrSlug);
    if (sub) {
      const persisted = await store.getStats(sub.id);
      return { item: { ...displayHtmlItem(sub), stats: persisted ?? sub.stats }, baseStats: emptyHtmlStats() };
    }
    const { items, partial } = await this.readCatalog();
    const match = items.find((entry) => entry.id === idOrSlug || entry.slug === idOrSlug);
    if (!match && partial) {
      throw new HtmlCommunityError(503, 'CATALOG_UNAVAILABLE', 'HTML Explore catalog temporarily unavailable');
    }
    if (!match) return null;
    const persisted = await store.getStats(match.id);
    return { item: { ...match, stats: mergeStats(match.stats, persisted) }, baseStats: match.stats };
  }

  private async resolveProfile(
    viewer: HtmlCloudViewer,
    store: HtmlCommunityStorePort = this.store,
  ): Promise<HtmlUserProfile> {
    if (!viewer.userId) return defaultProfile(viewer);
    return (await store.getProfile(viewer.userId)) ?? defaultProfile(viewer);
  }

  private async saveOwnerSubmission(
    viewer: HtmlCloudViewer, item: HtmlCommunityItem, previous: HtmlCommunityItem | null, expectedRevision?: string, upload = false,
  ) {
    if (!viewer.userId || item.authorId !== viewer.userId) {
      throw new HtmlCommunityError(403, 'FORBIDDEN', 'Only the owner can save this submission');
    }
    const source = await automaticReviewSource(item, this.policy, this.publisher);
    const { saved, screening } = await this.store.withUserLock(viewer.userId, async store => {
      const current = await store.getSubmission(item.id);
      this.assertApprovedRevision(current, expectedRevision);
      assertOwnerMayEdit(current?.moderationStatus);
      if (current?.authorId !== previous?.authorId || current?.updatedAt !== previous?.updatedAt
        || current?.moderationStatus !== previous?.moderationStatus
        || current?.visibility !== previous?.visibility || current?.snapshotRevision !== previous?.snapshotRevision) {
        throw new HtmlCommunityError(409, 'SUBMISSION_CHANGED', 'The submission changed. Refresh and try again.');
      }
      const consumesSlot = upload || !current;
      await assertFreeQuotas(this.policy, store, viewer, item.visibility, current?.visibility, consumesSlot);
      const result = await savePublication(store, item, current, source, !!this.seoLlmConfig?.enabled, upload, this.enqueueReview);
      if (consumesSlot) await store.recordDeployment(item.authorId);
      return result;
    });
    if (screening || acceptsSeoDraft(saved)) this.scheduleSeoEnrichment(saved, source, screening);
    return saved;
  }

  async listPublicSeoItems(options?: { requireComplete?: boolean }): Promise<HtmlCommunityItem[]> {
    const corpus = await this.loadPublicCorpus(1000, options?.requireComplete);
    return corpus.filter((item) => isVisibleInPublicHtmlCommunity(item));
  }

  async findSeoItem(idOrSlug: string): Promise<HtmlCommunityItem | null> {
    const normalized = idOrSlug.trim();
    if (!normalized) return null;
    const resolved = await this.resolveSingleItem(normalized);
    if (!resolved) return null;
    const { item } = resolved;
    if (
      item.visibility === 'private'
      || item.moderationStatus === 'rejected'
      || item.moderationStatus === 'taken_down'
      || needsManualReview(item)
    ) {
      return null;
    }
    return item;
  }

  getLocalizedSeoOverrides(locale: string, category: HtmlCommunityCategory | null): {
    hubCopyOverride: {
      seoTitle: string;
      seoDescription: string;
      heading: string;
      brandSuffix: string;
      seoTemplates?: HtmlCommunitySeoTemplates;
    } | null;
    categoryCopyOverride: { label: string; seoTitle: string; seoDescription: string } | null;
  } {
    return {
      hubCopyOverride: this.catalog.getCachedHubCopy?.(locale) ?? null,
      categoryCopyOverride: category ? (this.catalog.getCachedCategoryCopy?.(locale, category) ?? null) : null,
    };
  }

  readonly createReviewerPreviewUrl = async (target: ReviewTarget): Promise<string> => {
    const url = await this.reviewerPreview?.createReviewerPreviewUrl(target);
    if (!url) throw new HtmlCommunityError(404, 'REVIEW_UNAVAILABLE', 'Review preview unavailable.');
    return url;
  };

  private async authorPreview(viewer: HtmlCloudViewer, id: string) {
    const item = await this.getOwnedSubmission(viewer, id);
    if (!this.isolatedPreview) {
      throw new HtmlCommunityError(503, 'PREVIEW_NOT_CONFIGURED', 'Isolated HTML preview is not configured.');
    }
    return {
      preview: this.isolatedPreview,
      target: { submissionId: item.id, authorId: item.authorId, version: seoVersion(item) },
    };
  }

  async createAuthorPreviewUrl(viewer: HtmlCloudViewer, id: string, confirmUrl: string): Promise<string> {
    const { preview, target } = await this.authorPreview(viewer, id);
    const url = await preview.createAuthorPreviewUrl(target, confirmUrl);
    if (!url) throw new HtmlCommunityError(404, 'NOT_FOUND', 'Private preview unavailable.');
    return url;
  }

  async confirmAuthorPreview(viewer: HtmlCloudViewer, id: string, challenge: string): Promise<string> {
    const { preview, target } = await this.authorPreview(viewer, id);
    const url = await preview.confirmAuthorPreview(target, challenge);
    if (!url) throw new HtmlCommunityError(404, 'NOT_FOUND', 'Private preview unavailable.');
    return url;
  }

  async getSnapshotAccess(slugOrId: string): Promise<{
    item: HtmlCommunityItem;
    allowIndex: boolean;
  } | null> {
    const sub = await this.store.getSubmission(slugOrId);
    if (!sub || !sub.snapshotRevision) return null;
    // The isolated share host has no authenticated viewer. Keep private files off it.
    if (sub.visibility === 'private') return null;
    if (sub.moderationStatus === 'taken_down' || sub.moderationStatus === 'rejected') {
      throw new HtmlCommunityError(410, 'PUBLICATION_TAKEN_DOWN', 'This HTML publication is no longer available.');
    }
    if (needsManualReview(sub)) return null;
    return {
      item: displayHtmlItem(sub),
      allowIndex: isVisibleInPublicHtmlCommunity(sub),
    };
  }

  readSnapshotFile(snapshotRevision: string, relativePath: string, maxBytes?: number): Promise<Buffer> {
    return this.publisher.readSnapshotFile(snapshotRevision, relativePath, maxBytes);
  }

  readProfileMedia(key: string): Promise<{ bytes: Buffer; contentType: string } | null> {
    return this.publisher.readProfileMedia(key);
  }

  async getFeed(
    viewer: HtmlCloudViewer,
    params: {
      sort?: HtmlCommunitySortMode;
      category?: HtmlCommunityCategory | 'all';
      topic?: string;
      authorId?: string;
      query?: string;
      limit?: number;
      cursor?: string | null;
      excludeIds?: readonly string[];
      seed?: string;
    } = {},
  ): Promise<HtmlCommunityFeedResponse> {
    const [corpus, profile, pendingModerationCount] = await Promise.all([
      this.loadPublicCorpus(500),
      this.resolveProfile(viewer),
      this.store.countPendingModeration(),
    ]);
    const offset = params.cursor ? Math.max(0, Number.parseInt(params.cursor, 10) || 0) : 0;
    const limit = Math.min(60, Math.max(1, params.limit ?? 24));
    const sort: HtmlCommunitySortMode = params.sort ?? 'for_you';
    const works = params.authorId ? corpus.filter(item => item.authorId === params.authorId) : corpus;
    const ranked = rankHtmlCommunityFeed(works, profile, {
      sort,
      category: params.category ?? 'all',
      topic: params.topic,
      query: params.query,
      limit,
      offset,
      seed: params.seed,
      excludeIds: params.excludeIds?.length ? new Set(params.excludeIds) : undefined,
    });

    return {
      items: ranked.items,
      total: ranked.total,
      nextCursor: ranked.nextOffset !== null ? String(ranked.nextOffset) : null,
      sort,
      categoryCounts: ranked.categoryCounts,
      hotItems7d: computeHotHtmlItems(corpus, 7, 5),
      hotItems30d: computeHotHtmlItems(corpus, 30, 5),
      hotTopics: computeHotHtmlTopics(corpus, 12),
      suggestedAuthors: computeSuggestedAuthors(corpus, 6),
      pendingModerationCount,
      viewer: {
        viewerId: profile.viewerId,
        likedIds: profile.likedIds,
        bookmarkedIds: profile.bookmarkedIds,
        reactions: profile.reactions,
        follows: profile.follows,
      },
    };
  }

  async getItem(
    viewer: HtmlCloudViewer,
    idOrSlug: string,
  ): Promise<{
    item: HtmlCommunityItem;
    comments: HtmlCommunityComment[];
    related: HtmlCommunityItem[];
    viewer: { liked: boolean; bookmarked: boolean; reactions: HtmlCommunityReactionId[] };
  }> {
    const [resolved, profile] = await Promise.all([
      this.resolveSingleItem(idOrSlug),
      this.resolveProfile(viewer),
    ]);
    if (!resolved || !canViewItem(resolved.item, viewer)) {
      throw new HtmlCommunityError(404, 'NOT_FOUND', 'HTML creation not found');
    }
    const { item } = resolved;
    const [comments, corpus] = await Promise.all([
      this.store.listComments(item.id),
      this.loadPublicCorpus(200),
    ]);
    const related = corpus
      .filter((entry) => entry.id !== item.id && isVisibleInPublicHtmlCommunity(entry))
      .sort((a, b) => Number(b.category === item.category) - Number(a.category === item.category) || b.stats.likes - a.stats.likes)
      .slice(0, 6);

    return {
      item,
      comments,
      related,
      viewer: {
        liked: profile.likedIds.includes(item.id),
        bookmarked: profile.bookmarkedIds.includes(item.id),
        reactions: profile.reactions[item.id] ?? [],
      },
    };
  }

  async getOwnedSubmission(viewer: HtmlCloudViewer, id: string): Promise<HtmlCommunityItem> {
    if (!viewer.signedIn || !viewer.userId) throw new HtmlCommunityError(401, 'UNAUTHORIZED', 'Sign in required');
    const item = await this.store.getSubmission(id);
    if (!item || item.authorId !== viewer.userId) throw new HtmlCommunityError(404, 'NOT_FOUND', 'Submission not found');
    return item;
  }

  private assertApprovedRevision(item: HtmlCommunityItem | null, expected?: string) {
    if (expected && sha256Canonical(item) !== expected) {
      throw new HtmlCommunityError(409, 'SUBMISSION_CHANGED', 'The submission changed. Request approval again.');
    }
  }

  async uploadAndDeploy(
    viewer: HtmlCloudViewer,
    input: UploadAndDeployInput,
    expectedRevision?: string,
  ): Promise<{
    submission: HtmlCommunityItem;
    optimization: HtmlBundleOptimizationSummary;
  }> {
    if (expectedRevision && input.submissionId) {
      this.assertApprovedRevision(await this.getOwnedSubmission(viewer, input.submissionId), expectedRevision);
    }
    const result = await executeUploadAndDeploy(
      {
        store: this.store,
        publisher: this.publisher,
        policy: this.policy,
        checkUploadQuota: (visibility, previous) => assertFreeQuotas(this.policy, this.store, viewer, visibility, previous, true),
        saveSubmission: (item, previous) => this.saveOwnerSubmission(viewer, item, previous, expectedRevision, true),
      },
      viewer,
      input,
    );
    return result;
  }

  /** Unknown links have no owner, so nobody can submit them. */
  private async findLinkOwner(url: string): Promise<string | null> {
    const [, , kind, slug] = new URL(url).pathname.split('/');
    if (!slug) return null;
    return kind === 'html'
      ? (await this.store.getSubmission(slug))?.authorId ?? null
      : this.store.findPublicationOwner(slug);
  }

  async createSubmission(
    viewer: HtmlCloudViewer,
    input: {
      submissionId?: string;
      snapshotRevision?: string;
      updatedAt?: number;
      title?: string;
      description?: string;
      category?: HtmlCommunityCategory;
      tags?: string[];
      shareUrl?: string;
      previewUrl?: string;
      coverUrl?: string | null;
      visibility?: HtmlCommunityVisibility;
      showShareShell?: boolean;
      allowRemix?: boolean;
      sourceRepoUrl?: string | null;
      sourceLicense?: string | null;
    },
  ): Promise<{ submission: HtmlCommunityItem }> {
    if (!viewer.signedIn || !viewer.userId) {
      throw new HtmlCommunityError(401, 'UNAUTHORIZED', 'Sign in to publish to OpenDesign Explore');
    }
    const existing = input.submissionId ? await this.store.getSubmission(input.submissionId) : null;
    if (input.submissionId && !existing) {
      throw new HtmlCommunityError(404, 'NOT_FOUND', 'Submission not found');
    }
    if (existing && existing.authorId !== viewer.userId) {
      throw new HtmlCommunityError(403, 'FORBIDDEN', 'Only the owner can update this submission');
    }
    assertOwnerMayEdit(existing?.moderationStatus);

    const visibility: HtmlCommunityVisibility = input.visibility ?? (existing?.visibility === 'private' ? 'private' : 'public');
    this.policy.assertCanUseVisibility(viewer, visibility);

    if (existing?.visibility === 'private' && input.visibility === undefined) {
      throw new HtmlCommunityError(409, 'VISIBILITY_REQUIRED', 'Choose public visibility before submitting this work.');
    }
    if (existing?.snapshotRevision && (input.shareUrl || input.snapshotRevision)) assertProfileVersion(existing, input);
    if (existing?.snapshotRevision && input.shareUrl === existing.shareUrl
      && (input.previewUrl === undefined || input.previewUrl === existing.previewUrl)) {
      return this.updateSubmissionSettings(viewer, existing.id, { visibility }, sha256Canonical(existing), 'submit');
    }

    const resolvedTitle = (input.title ?? existing?.title ?? '').trim();
    const resolvedShareUrl = (input.shareUrl ?? existing?.shareUrl ?? '').trim();
    const resolvedPreviewUrl = (input.previewUrl ?? existing?.previewUrl ?? resolvedShareUrl).trim();
    if (!resolvedTitle || !resolvedShareUrl) {
      throw new HtmlCommunityError(400, 'INVALID_ARGUMENT', 'title and shareUrl are required');
    }
    // Security invariant: only allow server-trusted isolated share/preview URLs.
    if (!this.publisher.isTrustedShareUrl(resolvedShareUrl) || !this.publisher.isTrustedShareUrl(resolvedPreviewUrl)) {
      throw new HtmlCommunityError(
        400,
        'UNTRUSTED_SHARE_URL',
        'shareUrl and previewUrl must point to an official isolated OpenDesign share/preview origin.',
      );
    }
    for (const url of new Set([resolvedShareUrl, resolvedPreviewUrl])) {
      if (await this.findLinkOwner(url) !== viewer.userId) {
        throw new HtmlCommunityError(403, 'LINK_NOT_OWNED', 'You can only submit a link that you published.');
      }
    }

    const now = Date.now();
    const id = existing?.id ?? `sub-${randomUUID().slice(0, 12)}`;
    const slug = existing?.slug ?? `${safeHtmlSlug(resolvedTitle)}-${id.slice(-6)}`;
    const tags = normalizeHtmlTags(input.tags ?? existing?.tags ?? []);
    const category = input.category
      ? normalizeHtmlCategory(input.category)
      : existing?.category ?? inferHtmlCategoryFromMetadata({ title: resolvedTitle, description: input.description, tags });

    const savedProfile = await this.store.getProfile(viewer.userId);
    const item: HtmlCommunityItem = {
      id,
      slug,
      title: resolvedTitle,
      description: (input.description ?? existing?.description ?? '').trim(),
      category,
      tags,
      sourceKind: 'user-published',
      deploymentMode: 'cloud',
      shareUrl: resolvedShareUrl,
      previewUrl: resolvedPreviewUrl,
      coverUrl: input.coverUrl !== undefined ? input.coverUrl : (existing?.coverUrl ?? null),
      sourceRepoUrl: input.sourceRepoUrl !== undefined ? input.sourceRepoUrl : (existing?.sourceRepoUrl ?? null),
      sourceLicense: input.sourceLicense !== undefined ? input.sourceLicense : (existing?.sourceLicense ?? null),
      authorId: viewer.userId,
      authorName: savedProfile?.displayName || viewer.displayName,
      authorHandle: savedProfile?.handle || viewer.handle,
      authorAvatar: savedProfile?.avatarUrl ?? viewer.avatarUrl ?? null,
      visibility,
      moderationStatus: 'pending',
      moderationReason: null,
      reviewedAt: null,
      editorialRank: existing?.editorialRank ?? null,
      showShareShell: input.showShareShell ?? existing?.showShareShell ?? false,
      snapshotRevision: existing?.snapshotRevision ?? null,
      entryPath: existing?.entryPath ?? null,
      preflight: linkPreflight(now),
      allowRemix: input.allowRemix ?? existing?.allowRemix ?? true,
      remixOfId: existing?.remixOfId ?? null,
      qualityScore: 0,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      publishedAt: existing?.publishedAt ?? now,
      stats: (await this.store.getStats(id)) ?? emptyHtmlStats(),
    };
    const saved = await this.saveOwnerSubmission(viewer, item, existing);
    return { submission: saved };
  }

  async updateSubmissionSettings(
    viewer: HtmlCloudViewer,
    id: string,
    patch: {
      visibility?: HtmlCommunityVisibility;
      showShareShell?: boolean;
      allowRemix?: boolean;
      title?: string;
      description?: string;
    },
    expectedRevision?: string,
    intent: 'settings' | 'submit' = 'settings',
  ): Promise<{ submission: HtmlCommunityItem }> {
    if (!viewer.signedIn || !viewer.userId) {
      throw new HtmlCommunityError(401, 'UNAUTHORIZED', 'Sign in required');
    }
    const existing = await this.store.getSubmission(id);
    if (!existing) throw new HtmlCommunityError(404, 'NOT_FOUND', 'Submission not found');
    if (existing.authorId !== viewer.userId) {
      throw new HtmlCommunityError(403, 'FORBIDDEN', 'Only the owner can update this submission');
    }
    assertOwnerMayEdit(existing?.moderationStatus);
    const nextVisibility = patch.visibility ?? existing.visibility;
    this.policy.assertCanUseVisibility(viewer, nextVisibility);

    const updated: HtmlCommunityItem = {
      ...existing,
      title: patch.title?.trim().slice(0, 160) || existing.title,
      description: patch.description !== undefined ? patch.description.trim().slice(0, 2000) : existing.description,
      visibility: nextVisibility,
      ...publicationReview(existing, nextVisibility, intent),
      showShareShell: patch.showShareShell ?? existing.showShareShell ?? false,
      allowRemix: patch.allowRemix ?? existing.allowRemix,
      updatedAt: Date.now(),
    };
    const saved = await this.saveOwnerSubmission(viewer, updated, existing, expectedRevision);
    return { submission: displayHtmlItem(saved) };
  }

  async withdrawSubmission(viewer: HtmlCloudViewer, id: string, expectedRevision?: string): Promise<{ submission: HtmlCommunityItem }> {
    if (!viewer.signedIn || !viewer.userId) throw new HtmlCommunityError(401, 'UNAUTHORIZED', 'Sign in required');
    const existing = await this.store.getSubmission(id);
    if (!existing) throw new HtmlCommunityError(404, 'NOT_FOUND', 'Submission not found');
    if (existing.authorId !== viewer.userId) throw new HtmlCommunityError(403, 'FORBIDDEN', 'Only the owner can withdraw this submission');
    assertOwnerMayEdit(existing?.moderationStatus);
    const updated: HtmlCommunityItem = {
      ...existing, visibility: 'unlisted', updatedAt: Date.now(),
      ...publicationReview(existing, 'unlisted', 'withdraw'),
    };
    const saved = await this.saveOwnerSubmission(viewer, updated, existing, expectedRevision);
    return { submission: displayHtmlItem(saved) };
  }

  async deleteSubmission(viewer: HtmlCloudViewer, id: string): Promise<{ deleted: boolean }> {
    if (!viewer.signedIn || !viewer.userId) throw new HtmlCommunityError(401, 'UNAUTHORIZED', 'Sign in required');
    return this.store.withUserLock(viewer.userId, async store => {
      const existing = await store.getSubmission(id);
      if (!existing) throw new HtmlCommunityError(404, 'NOT_FOUND', 'Submission not found');
      if (existing.authorId !== viewer.userId) throw new HtmlCommunityError(403, 'FORBIDDEN', 'Only the owner can delete this submission');
      assertOwnerMayEdit(existing?.moderationStatus);
      return { deleted: await store.deleteSubmission(existing.id) };
    });
  }

  async interact(
    viewer: HtmlCloudViewer,
    itemId: string,
    input: { action: HtmlUserEngagementAction; on?: boolean; reaction?: HtmlCommunityReactionId; dwellMs?: number },
  ): Promise<{ item: HtmlCommunityItem; viewer: HtmlUserProfile }> {
    if (STATEFUL_TOGGLE_ACTIONS.has(input.action) && (!viewer.signedIn || !viewer.userId)) {
      throw new HtmlCommunityError(401, 'UNAUTHORIZED', 'Sign in to like, react, or bookmark creations');
    }

    const execute = async (scopedStore: HtmlCommunityStorePort) => {
      const resolved = await this.resolveSingleItem(itemId, scopedStore);
      if (!resolved || !canViewItem(resolved.item, viewer)) {
        throw new HtmlCommunityError(404, 'NOT_FOUND', 'HTML creation not found');
      }
      const { item: target, baseStats } = resolved;
      const profile = await this.resolveProfile(viewer, scopedStore);
      const toggleOn = input.on ?? true;
      const delta: HtmlStatsDelta = {};

      if (input.action === 'view') delta.views = 1;
      else if (input.action === 'share') delta.shares = 1;
      else if (input.action === 'remix') delta.remixes = 1;
      else if (input.action === 'like') {
        const hasLiked = profile.likedIds.includes(target.id);
        if (toggleOn && !hasLiked) { profile.likedIds = [...profile.likedIds, target.id]; delta.likes = 1; }
        else if (!toggleOn && hasLiked) { profile.likedIds = profile.likedIds.filter((i) => i !== target.id); delta.likes = -1; }
      } else if (input.action === 'bookmark') {
        const hasBookmarked = profile.bookmarkedIds.includes(target.id);
        if (toggleOn && !hasBookmarked) profile.bookmarkedIds = [...profile.bookmarkedIds, target.id];
        else if (!toggleOn && hasBookmarked) profile.bookmarkedIds = profile.bookmarkedIds.filter((i) => i !== target.id);
      } else if (input.action === 'not_interested') {
        if (!profile.notInterestedIds.includes(target.id)) profile.notInterestedIds = [...profile.notInterestedIds, target.id];
      } else if (input.action === 'reaction' && input.reaction && (HTML_COMMUNITY_REACTIONS as readonly string[]).includes(input.reaction)) {
        const list = new Set(profile.reactions[target.id] ?? []);
        if (toggleOn && !list.has(input.reaction)) { list.add(input.reaction); delta.reactionDelta = { id: input.reaction, delta: 1 }; }
        else if (!toggleOn && list.has(input.reaction)) { list.delete(input.reaction); delta.reactionDelta = { id: input.reaction, delta: -1 }; }
        profile.reactions[target.id] = [...list];
      }

      const persistedStats = await scopedStore.incrementStats(target.id, delta);
      if (viewer.signedIn && viewer.userId) {
        const event: HtmlUserEngagementEvent = {
          itemId: target.id,
          category: target.category,
          tags: target.tags,
          authorId: target.authorId,
          action: input.action,
          ...(typeof input.dwellMs === 'number' ? { dwellMs: Math.max(0, Math.min(3_600_000, input.dwellMs)) } : {}),
          at: Date.now(),
        };
        profile.engagements = [...profile.engagements.slice(-199), event];
        profile.updatedAt = Date.now();
        await scopedStore.saveProfile(profile);
      }
      return { item: { ...target, stats: mergeStats(baseStats, persistedStats) }, viewer: profile };
    };

    return viewer.signedIn && viewer.userId ? this.store.withUserLock(viewer.userId, execute) : execute(this.store);
  }

  async addComment(
    viewer: HtmlCloudViewer,
    itemId: string,
    input: { body: string; parentId?: string | null; anchor?: HtmlCommentAnchor | null },
  ): Promise<{ comment: HtmlCommunityComment; comments: HtmlCommunityComment[] }> {
    if (!viewer.signedIn || !viewer.userId) throw new HtmlCommunityError(401, 'UNAUTHORIZED', 'Sign in to post comments');
    const resolved = await this.resolveSingleItem(itemId);
    if (!resolved || !canViewItem(resolved.item, viewer)) throw new HtmlCommunityError(404, 'NOT_FOUND', 'HTML creation not found');

    const body = input.body.trim();
    if (!body || body.length > 2000) throw new HtmlCommunityError(400, 'INVALID_ARGUMENT', 'Comment body must be 1..2000 characters');

    let anchor: HtmlCommentAnchor | null = null;
    if (input.anchor) {
      const { x, y, label } = input.anchor;
      if (Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 100 && y >= 0 && y <= 100) {
        anchor = {
          x: Math.round(x * 100) / 100,
          y: Math.round(y * 100) / 100,
          ...(label?.trim() ? { label: label.trim().slice(0, 64) } : {}),
        };
      }
    }

    const comment: HtmlCommunityComment = {
      id: `cmt-${randomUUID().slice(0, 12)}`,
      itemId: resolved.item.id,
      parentId: input.parentId?.trim() || null,
      authorId: viewer.userId,
      authorName: viewer.displayName,
      body,
      anchor,
      createdAt: Date.now(),
    };
    await this.store.insertComment(comment);
    await this.store.incrementStats(resolved.item.id, { comments: 1 });
    return { comment, comments: await this.store.listComments(resolved.item.id) };
  }

  async getProfile(viewer: HtmlCloudViewer): Promise<HtmlUserProfileResponse> {
    const [profile, authorSubs, { items: seeded }] = await Promise.all([
      this.resolveProfile(viewer),
      viewer.userId ? this.store.listAuthorSubmissions(viewer.userId, 200) : Promise.resolve([]),
      this.readCatalog(),
    ]);

    const referencedIds = new Set([...profile.bookmarkedIds, ...profile.likedIds]);
    const seededMap = new Map(seeded.map((item) => [item.id, item]));
    const authorSubMap = new Map(authorSubs.map((sub) => [sub.id, sub]));
    const missingIds = [...referencedIds].filter((id) => !seededMap.has(id) && !authorSubMap.has(id));
    // Batched lookup eliminates N+1 database queries.
    const extraSubmissions = await this.store.getSubmissionsByIds(missingIds);

    const allRelevantIds = [
      ...authorSubs.map((s) => s.id),
      ...extraSubmissions.map((s) => s.id),
      ...[...referencedIds].filter((id) => seededMap.has(id)),
    ];
    const statsMap = await this.store.getStatsByIds(allRelevantIds);

    const publications = authorSubs.map((sub) => ({ ...displayHtmlItem(sub), stats: statsMap.get(sub.id) ?? sub.stats }));
    const itemLookup = new Map<string, HtmlCommunityItem>();
    for (const item of publications) itemLookup.set(item.id, item);
    for (const sub of extraSubmissions) itemLookup.set(sub.id, { ...displayHtmlItem(sub), stats: statsMap.get(sub.id) ?? sub.stats });
    for (const id of referencedIds) {
      const seed = seededMap.get(id);
      if (seed && !itemLookup.has(id)) itemLookup.set(id, { ...seed, stats: mergeStats(seed.stats, statsMap.get(id)) });
    }

    const savedItems = profile.bookmarkedIds
      .map((id) => itemLookup.get(id))
      .filter((item): item is HtmlCommunityItem => Boolean(item && canViewItem(item, viewer)));
    const likedItems = profile.likedIds
      .map((id) => itemLookup.get(id))
      .filter((item): item is HtmlCommunityItem => Boolean(item && canViewItem(item, viewer)));

    return {
      profile,
      account: {
        signedIn: viewer.signedIn,
        name: viewer.displayName,
        email: viewer.email ?? null,
        plan: viewer.plan ?? null,
        avatarUrl: viewer.avatarUrl ?? null,
      },
      metrics: {
        publishedCount: publications.length,
        cloudLiveCount: publications.filter((p) => p.deploymentMode === 'cloud').length,
        approvedCommunityCount: publications.filter((p) => isVisibleInPublicHtmlCommunity(p)).length,
        pendingReviewCount: publications.filter((p) => p.moderationStatus === 'pending').length,
        totalViews: publications.reduce((sum, p) => sum + p.stats.views, 0),
        totalLikes: publications.reduce((sum, p) => sum + p.stats.likes, 0),
        totalRemixes: publications.reduce((sum, p) => sum + p.stats.remixes, 0),
        totalComments: publications.reduce((sum, p) => sum + p.stats.comments, 0),
      },
      publications,
      savedItems,
      likedItems,
    };
  }

  async updateProfile(
    viewer: HtmlCloudViewer,
    patch: {
      displayName?: string;
      handle?: string;
      bio?: string;
      website?: string | null;
      avatarUrl?: string | null;
      coverUrl?: string | null;
      coverPreset?: HtmlProfileCoverPreset;
    },
  ): Promise<{ profile: HtmlUserProfile }> {
    if (!viewer.signedIn || !viewer.userId) throw new HtmlCommunityError(401, 'UNAUTHORIZED', 'Sign in to update profile');
    return this.store.withUserLock(viewer.userId, async (scopedStore) => {
      const profile = await this.resolveProfile(viewer, scopedStore);
      const updated: HtmlUserProfile = {
        ...profile,
        displayName: patch.displayName?.trim().slice(0, 64) || profile.displayName,
        handle: patch.handle?.trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 32) || profile.handle,
        bio: patch.bio !== undefined ? patch.bio.trim().slice(0, 280) : profile.bio,
        website: patch.website !== undefined ? (patch.website?.trim().slice(0, 256) || null) : profile.website,
        avatarUrl: patch.avatarUrl !== undefined ? (patch.avatarUrl?.trim().slice(0, 512) || null) : profile.avatarUrl,
        coverUrl: patch.coverUrl !== undefined ? (patch.coverUrl?.trim().slice(0, 512) || null) : profile.coverUrl,
        coverPreset:
          patch.coverPreset && (HTML_PROFILE_COVER_PRESETS as readonly string[]).includes(patch.coverPreset)
            ? patch.coverPreset
            : profile.coverPreset,
        updatedAt: Date.now(),
      };
      const saved = await scopedStore.saveProfile(updated);
      // The store adds a suffix when a default handle is taken. A handle the user typed must not change silently.
      if (updated.handle !== profile.handle && saved.handle !== updated.handle) {
        throw new HtmlCommunityError(409, 'HANDLE_TAKEN', 'That handle is already in use. Choose another handle.');
      }
      return { profile: saved };
    });
  }

  async uploadProfileMedia(
    viewer: HtmlCloudViewer,
    input: { kind: 'avatar' | 'cover'; dataBase64: string; mime: string },
  ): Promise<{ url: string; profile: HtmlUserProfile }> {
    if (!viewer.signedIn || !viewer.userId) throw new HtmlCommunityError(401, 'UNAUTHORIZED', 'Sign in to upload profile media');
    const cleaned = input.dataBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
    if (!cleaned || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
      throw new HtmlCommunityError(400, 'INVALID_ARGUMENT', 'Invalid base64 image payload');
    }
    const bytes = Buffer.from(cleaned, 'base64');
    // Persist binary to S3/R2 object storage and store only the short CDN/media URL in PostgreSQL.
    const uploaded = await this.publisher.uploadProfileMedia({
      userId: viewer.userId,
      kind: input.kind,
      bytes,
      mime: input.mime,
    });
    return this.store.withUserLock(viewer.userId, async (scopedStore) => {
      const profile = await this.resolveProfile(viewer, scopedStore);
      const saved = await scopedStore.saveProfile({
        ...profile,
        ...(input.kind === 'avatar' ? { avatarUrl: uploaded.url } : { coverUrl: uploaded.url }),
        updatedAt: Date.now(),
      });
      return { url: uploaded.url, profile: saved };
    });
  }

  async updateFollows(
    viewer: HtmlCloudViewer,
    patch: { category?: HtmlCommunityCategory; topic?: string; authorId?: string; on?: boolean; resetRecommendations?: boolean },
  ): Promise<{ follows: HtmlUserFollows }> {
    if (!viewer.signedIn || !viewer.userId) throw new HtmlCommunityError(401, 'UNAUTHORIZED', 'Sign in to update follows');
    return this.store.withUserLock(viewer.userId, async (scopedStore) => {
      const profile = await this.resolveProfile(viewer, scopedStore);
      const on = patch.on ?? true;
      const toggle = <T extends string>(arr: T[], value: T): T[] =>
        on ? (arr.includes(value) ? arr : [...arr, value]) : arr.filter((v) => v !== value);
      if (patch.category) profile.follows.categories = toggle(profile.follows.categories, normalizeHtmlCategory(patch.category));
      if (patch.topic?.trim()) profile.follows.topics = toggle(profile.follows.topics, patch.topic.trim().toLowerCase());
      if (patch.authorId?.trim()) profile.follows.authors = toggle(profile.follows.authors, patch.authorId.trim());
      if (patch.resetRecommendations) { profile.notInterestedIds = []; profile.engagements = []; }
      profile.updatedAt = Date.now();
      await scopedStore.saveProfile(profile);
      return { follows: profile.follows };
    });
  }
}
