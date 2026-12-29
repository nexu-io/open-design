import { assertOwnerMayEdit } from '../../src/services/html-community/policy.ts';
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

export function createInMemoryHtmlCommunityStore(): HtmlCommunityStorePort {
  const deployments: { authorId: string; at: number }[] = [];
  const locks = new Map<string, Promise<void>>();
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
    async getSubmissionsByIds(ids) {
      return ids.map((id) => submissions.get(id)).filter((item): item is HtmlCommunityItem => Boolean(item));
    },
    async upsertSubmission(item, actor = 'owner') {
      if (actor !== 'moderator') assertOwnerMayEdit(submissions.get(item.id)?.moderationStatus);
      submissions.set(item.id, item);
      return item;
    },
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
    async appendModerationLog() {
      // No-op in memory test store.
    },
    async withUserLock<T>(userId: string, fn: (scoped: HtmlCommunityStorePort) => Promise<T>): Promise<T> {
      const previous = locks.get(userId);
      const { promise, resolve } = Promise.withResolvers<void>();
      locks.set(userId, promise);
      await previous;
      try {
        return await fn(store);
      } finally {
        resolve();
        if (locks.get(userId) === promise) locks.delete(userId);
      }
    },
  };
  return store;
}
