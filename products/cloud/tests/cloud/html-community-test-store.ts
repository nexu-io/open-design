import { assertOwnerMayEdit, HtmlCommunityError } from '../../src/services/html-community/policy.ts';
import type {
  HtmlCommunityComment,
  HtmlCommunityItem,
  HtmlCommunityStats,
  HtmlUserProfile,
} from '../../shared/html-community.ts';
import { isVisibleInPublicHtmlCommunity } from '../../shared/html-community.ts';
import type { HtmlCommunityStorePort, HtmlStatsDelta } from '../../src/services/html-community/ports.ts';

function emptyStats(): HtmlCommunityStats {
  return { views: 0, plays: 0, likes: 0, remixes: 0, comments: 0, shares: 0, reactions: {} };
}

/** Published design, game and motion links by slug. */
export const publicationOwners = new Map<string, string>();

export function createInMemoryHtmlCommunityStore(): HtmlCommunityStorePort {
  const deployments: { authorId: string; at: number }[] = [];
  const locks = new Map<string, Promise<void>>();
  async function serialize<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const previous = locks.get(key);
    const { promise, resolve } = Promise.withResolvers<void>();
    locks.set(key, promise);
    await previous;
    try {
      return await fn();
    } finally {
      resolve();
      if (locks.get(key) === promise) locks.delete(key);
    }
  }

  const submissions = new Map<string, HtmlCommunityItem>();
  const profiles = new Map<string, HtmlUserProfile>();
  const comments = new Map<string, HtmlCommunityComment[]>();
  const stats = new Map<string, HtmlCommunityStats>();

  const store: HtmlCommunityStorePort = {
    async listPublicSubmissions(limit = 500) {
      return [...submissions.values()]
        .filter((item) => isVisibleInPublicHtmlCommunity(item))
        .sort((a, b) => b.publishedAt - a.publishedAt)
        .slice(0, limit);
    },
    async listAuthorSubmissions(authorId, limit = 200) {
      return [...submissions.values()]
        .filter((item) => item.authorId === authorId)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, limit);
    },
    async listModerationQueue({ status, limit = 100 } = {}) {
      return [...submissions.values()]
        .filter((item) => !status || item.moderationStatus === status)
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, limit);
    },
    async getSubmission(idOrSlug) {
      return submissions.get(idOrSlug) ?? [...submissions.values()].find((item) => item.slug === idOrSlug) ?? null;
    },
    async findPublicationOwner(slug) {
      return publicationOwners.get(slug) ?? null;
    },
    async getSubmissionsByIds(ids) {
      return ids.map((id) => submissions.get(id)).filter((item): item is HtmlCommunityItem => Boolean(item));
    },
    async listSeoReviews(limit, offset) {
      return [...submissions.values()].filter(item => isVisibleInPublicHtmlCommunity(item) &&
        item.seoEnrichment?.review?.status === 'pending').slice(offset, offset + limit);
    },
    async updateSeoDraft(expected, draft, approvedAt) {
      const current = submissions.get(expected.id);
      if (!current || JSON.stringify(current.seoEnrichment) !== JSON.stringify(expected.seoEnrichment) ||
          current.updatedAt !== expected.updatedAt ||
          current.snapshotRevision !== expected.snapshotRevision ||
          current.visibility !== expected.visibility || current.moderationStatus !== expected.moderationStatus) return null;
      const saved = { ...current, seoEnrichment: draft,
        ...(approvedAt ? { moderationStatus: 'approved' as const, reviewedAt: approvedAt, updatedAt: approvedAt } : {}) };
      submissions.set(expected.id, saved);
      return saved;
    },
    async upsertSubmission({ expected, ...item }, actor = 'owner') {
      const current = submissions.get(item.id);
      if (actor === 'owner') assertOwnerMayEdit(current?.moderationStatus);
      if ((actor === 'moderator' && !expected) || (expected && (!current || current.updatedAt !== expected.updatedAt ||
          current.snapshotRevision !== expected.snapshotRevision || current.visibility !== expected.visibility ||
          current.moderationStatus !== expected.moderationStatus))) {
        throw new HtmlCommunityError(409, 'SUBMISSION_CHANGED', 'The submission changed. Refresh and try again.');
      }
      const saved = actor === 'moderator' && current ? {
        ...current, moderationStatus: item.moderationStatus, moderationReason: item.moderationReason,
        reviewedAt: item.reviewedAt, editorialRank: item.editorialRank, preflight: item.preflight, updatedAt: item.updatedAt,
      } : expected ? { ...item, seoEnrichment: undefined } : item;
      submissions.set(item.id, saved);
      return saved;
    },
    async enqueueReviewCard() {},
    async finishReviewScreening() {},
    async deleteSubmission(id) {
      assertOwnerMayEdit(submissions.get(id)?.moderationStatus);
      if (!submissions.has(id)) return false;
      submissions.delete(id);
      comments.delete(id);
      stats.delete(id);
      return true;
    },
    async countPendingModeration() {
      return [...submissions.values()].filter((item) => item.moderationStatus === 'pending').length;
    },
    async recordDeployment(authorId) {
      deployments.push({ authorId, at: Date.now() });
    },
    async countAuthorDailyDeploys(authorId, sinceMs) {
      return deployments.filter(item => item.authorId === authorId && item.at >= sinceMs).length;
    },
    async countAuthorPublicLinks(authorId) {
      return [...submissions.values()].filter(
        (item) => item.authorId === authorId && item.visibility === 'public' && item.moderationStatus !== 'taken_down',
      ).length;
    },
    async hasDuplicateFingerprint(fingerprint, excludeSubmissionId) {
      return [...submissions.values()].some(
        (item) => item.snapshotRevision === fingerprint && item.id !== excludeSubmissionId && item.moderationStatus !== 'taken_down',
      );
    },
    async getProfile(userId) {
      return profiles.get(userId) ?? null;
    },
    async saveProfile(profile) {
      profiles.set(profile.viewerId, profile);
      return profile;
    },
    async listComments(itemId, limit = 200) {
      return (comments.get(itemId) ?? []).slice(0, limit);
    },
    async insertComment(comment) {
      const list = comments.get(comment.itemId) ?? [];
      list.push(comment);
      comments.set(comment.itemId, list);
      return comment;
    },
    async getStats(itemId) {
      return stats.get(itemId) ?? null;
    },
    async getStatsByIds(itemIds) {
      const map = new Map<string, HtmlCommunityStats>();
      for (const id of itemIds) {
        const s = stats.get(id);
        if (s) map.set(id, s);
      }
      return map;
    },
    async incrementStats(itemId, delta: HtmlStatsDelta) {
      const prev = stats.get(itemId) ?? emptyStats();
      const reactions = { ...prev.reactions };
      if (delta.reactionDelta) {
        const nextVal = Math.max(0, (reactions[delta.reactionDelta.id] ?? 0) + delta.reactionDelta.delta);
        if (nextVal > 0) reactions[delta.reactionDelta.id] = nextVal;
        else delete reactions[delta.reactionDelta.id];
      }
      const next: HtmlCommunityStats = {
        views: Math.max(0, prev.views + (delta.views ?? 0)),
        plays: Math.max(0, prev.plays + (delta.plays ?? 0)),
        likes: Math.max(0, prev.likes + (delta.likes ?? 0)),
        remixes: Math.max(0, prev.remixes + (delta.remixes ?? 0)),
        comments: Math.max(0, prev.comments + (delta.comments ?? 0)),
        shares: Math.max(0, prev.shares + (delta.shares ?? 0)),
        reactions,
      };
      stats.set(itemId, next);
      return next;
    },
    withModerationTransaction(fn) {
      return fn(store);
    },
    async appendModerationLog() {
      // No-op in memory test store.
    },
    withUserLock(userId, fn) {
      return serialize('author:' + userId, () => fn(store));
    },
    withFingerprintLock(fingerprint, fn) {
      return serialize('content:' + fingerprint, fn);
    },
  };
  return store;
}
