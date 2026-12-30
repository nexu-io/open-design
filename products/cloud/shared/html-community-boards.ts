import {
  isVisibleInPublicHtmlCommunity,
  type HtmlCommunityCategory,
  type HtmlCommunityHotBoardItem,
  type HtmlCommunityHotTopic,
  type HtmlCommunityItem,
  type HtmlCommunitySuggestedAuthor,
} from './html-community.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

export function computeHtmlTrendingScore(item: HtmlCommunityItem, now = Date.now()): number {
  const { views, plays, likes, remixes, comments, shares, reactions } = item.stats;
  const reactionTotal = Object.values(reactions).reduce((a, b) => a + b, 0);
  const editorialBonus =
    typeof item.editorialRank === 'number' && Number.isFinite(item.editorialRank) && item.editorialRank > 0
      ? Math.max(5, 45 - item.editorialRank * 2)
      : 0;
  const engagement =
    likes * 3
    + remixes * 6
    + shares * 4.5
    + comments * 3.5
    + reactionTotal * 1.5
    + Math.log1p(views + plays) * 2
    + (item.moderationStatus === 'featured' ? 25 : 0)
    + editorialBonus
    + item.qualityScore * 0.4;
  const ageDays = Math.max(0.5, (now - item.publishedAt) / DAY_MS);
  return engagement / Math.pow(ageDays + 2, 0.85);
}

export function computeHotHtmlItems(
  corpus: readonly HtmlCommunityItem[],
  windowDays: number,
  limit = 5,
  now = Date.now(),
): HtmlCommunityHotBoardItem[] {
  const visible = corpus.filter(item => isVisibleInPublicHtmlCommunity(item));
  const isMonthly = windowDays > 7;

  const scored = visible.map(item => {
    const ageDays = Math.max(0, (now - item.publishedAt) / DAY_MS);
    const hasCover = Boolean(item.coverUrl && item.coverUrl.trim()) || item.sourceKind === 'curated-game';
    const reactionCount = Object.values(item.stats.reactions).reduce((a, b) => a + b, 0);
    const weeklyEngagement =
      item.stats.likes * 0.9
      + item.stats.remixes * 8
      + item.stats.comments * 5
      + item.stats.shares * 4
      + reactionCount * 2
      + (item.stats.views + item.stats.plays) * 0.02;
    const weeklyScore = (weeklyEngagement / Math.pow(ageDays + 1.5, 1.35)) + item.qualityScore * 0.35;
    const monthlyEngagement =
      item.stats.likes * 2.2
      + item.stats.remixes * 10
      + item.stats.shares * 4
      + item.stats.comments * 3
      + reactionCount * 1.5
      + (item.stats.views + item.stats.plays) * 0.05;
    const monthlyScore = (monthlyEngagement / Math.pow(ageDays + 14, 0.25)) + item.qualityScore * 0.2;
    return {
      item,
      hasCover,
      score: Math.round(isMonthly ? monthlyScore : weeklyScore),
    };
  });

  scored.sort((a, b) => {
    if (a.hasCover !== b.hasCover) return a.hasCover ? -1 : 1;
    return b.score - a.score;
  });

  const picked: typeof scored = [];
  const seenAuthors = new Set<string>();
  const deferred: typeof scored = [];

  for (const entry of scored) {
    if (picked.length >= limit) break;
    const authorKey = entry.item.authorId || entry.item.authorName;
    if (!seenAuthors.has(authorKey)) {
      seenAuthors.add(authorKey);
      picked.push(entry);
    } else {
      deferred.push(entry);
    }
  }
  for (const entry of deferred) {
    if (picked.length >= limit) break;
    picked.push(entry);
  }

  return picked.map(({ item, score }) => ({
    id: item.id,
    title: item.title,
    i18n: item.i18n,
    category: item.category,
    authorName: item.authorName,
    coverUrl: item.coverUrl ?? null,
    sourceKind: item.sourceKind,
    score,
    likes: item.stats.likes,
    views: item.stats.views + item.stats.plays,
    remixes: item.stats.remixes,
  }));
}

export function computeHotHtmlTopics(
  corpus: readonly HtmlCommunityItem[],
  limit = 14,
  now = Date.now(),
): HtmlCommunityHotTopic[] {
  const map = new Map<string, { count: number; heat: number }>();
  for (const item of corpus) {
    if (!isVisibleInPublicHtmlCommunity(item)) continue;
    const score = computeHtmlTrendingScore(item, now);
    for (const rawTag of item.tags) {
      const tag = rawTag.toLowerCase();
      const prev = map.get(tag) ?? { count: 0, heat: 0 };
      prev.count += 1;
      prev.heat += score;
      map.set(tag, prev);
    }
  }
  return [...map.entries()]
    .map(([tag, info]) => ({ tag, count: info.count, heat: Math.round(info.heat) }))
    .sort((a, b) => b.heat - a.heat || b.count - a.count)
    .slice(0, limit);
}

export function computeSuggestedAuthors(
  corpus: readonly HtmlCommunityItem[],
  limit = 6,
): HtmlCommunitySuggestedAuthor[] {
  const map = new Map<string, {
    authorId: string;
    authorName: string;
    authorAvatar: string | null;
    itemCount: number;
    totalLikes: number;
    categories: Map<HtmlCommunityCategory, number>;
  }>();
  for (const item of corpus) {
    if (!isVisibleInPublicHtmlCommunity(item)) continue;
    const entry = map.get(item.authorId) ?? {
      authorId: item.authorId,
      authorName: item.authorName,
      authorAvatar: item.authorAvatar ?? null,
      itemCount: 0,
      totalLikes: 0,
      categories: new Map(),
    };
    if (!entry.authorAvatar && item.authorAvatar) {
      entry.authorAvatar = item.authorAvatar;
    }
    entry.itemCount += 1;
    entry.totalLikes += item.stats.likes;
    entry.categories.set(item.category, (entry.categories.get(item.category) ?? 0) + 1);
    map.set(item.authorId, entry);
  }
  return [...map.values()]
    .map((entry) => {
      let primaryCategory: HtmlCommunityCategory = 'other';
      let topCount = -1;
      for (const [cat, count] of entry.categories.entries()) {
        if (count > topCount) {
          topCount = count;
          primaryCategory = cat;
        }
      }
      return {
        authorId: entry.authorId,
        authorName: entry.authorName,
        authorAvatar: entry.authorAvatar,
        itemCount: entry.itemCount,
        totalLikes: entry.totalLikes,
        primaryCategory,
      };
    })
    .sort((a, b) => b.totalLikes - a.totalLikes || b.itemCount - a.itemCount)
    .slice(0, limit);
}
