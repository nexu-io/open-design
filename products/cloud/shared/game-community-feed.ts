// The community feed's data contract and pure logic, shared by Studio's Community tab and the read-only
// `openmotion_game_community` MCP tool so both rank, filter and tag posts the same way.
//
// Every item is an index entry for a public post: our own short title and summary plus a link to the original.
// Nothing here loads data, touches storage or reaches the network: callers pass the items in.
import { GAME_TAG_ID_PATTERN, gameTag, gameTagsByDimension, isGameTagId, normalizeGameTags } from './game-tags.ts';

export type CommunityFeedType = 'earnings' | 'platform' | 'howto' | 'trend';
export type CommunityFeedSourceType = 'primary' | 'official' | 'reported';
export type CommunityFeedSignal = 'hot' | 'official' | 'evergreen';
export type CommunityFeedGamePlatform =
  | 'wechat' | 'douyin' | 'taptap' | 'telegram' | 'itch' | 'steam' | 'web' | 'roblox' | 'poki' | 'crazygames'
  | 'youtube' | 'discord' | 'mobile' | 'multi';

/** One feed item. Field names match the planned API response. */
export type CommunityFeedItem = {
  id: string;
  type: CommunityFeedType;
  /** Our own wording, never the original headline copied over. */
  title: { en: string; 'zh-CN': string };
  summary: { en: string; 'zh-CN': string };
  sourceUrl: string;
  sourceName: string;
  /** Where the original lives (x, reddit, bilibili, official, ...). Display only. */
  sourceSite: string;
  /** primary: the person it is about; official: the platform itself; reported: someone else's account of it. */
  sourceType: CommunityFeedSourceType;
  /** Language of the original, as a BCP 47 primary tag. */
  lang: string;
  /** Where the author or programme is based: `global`, or a lower-case region code. */
  region: string;
  /** The game platform the item is about. */
  gamePlatform: CommunityFeedGamePlatform;
  genre?: string | null;
  /** When the original was published (YYYY-MM-DD). */
  publishedAt: string;
  /** Why it was admitted: hot on its platform, published by the platform, or a long-cited reference. */
  signal: CommunityFeedSignal;
  /** Counts read on the original on `readAt`; null when the source does not show one. */
  engagement?: { likes: number | null; views: number | null; comments: number | null; readAt: string } | null;
  /** Starting Like count set by operations; otherwise one is derived (see `shared/game-community-presets.ts`). Display only, never ranked on. */
  presetLikes?: number | null;
  /** Starting reaction counts set by operations; otherwise derived from the Like count. Display only, never ranked on. */
  presetReactions?: Partial<Record<string, number>> | null;
  /** True when an amount in the title is only the author's own claim. */
  selfReported: boolean;
  /** True only after someone read the source and confirmed the facts in the title. */
  verified: boolean;
  /**
   * What the post says, in our own words: up to six short points per language. Shown when the post is opened, so a
   * reader gets the substance here and goes to the original for the rest.
   */
  keyPoints?: { en: string[]; 'zh-CN': string[] } | null;
  /** One short sentence quoted from the original (200 characters at most), in its own language, shown with the source's name. */
  excerpt?: { text: string; lang: string } | null;
  /** The author's or publisher's avatar on the source site, when the collection step read one. */
  sourceAvatar?: string | null;
  /** Up to four pictures from the original post, shown as its preview and loaded from the source's own host. */
  images?: string[];
  /** The hot topic this item belongs to (a key of `communityTopics`). */
  topicId?: string | null;
  /** When the item entered this feed (YYYY-MM-DD). Shown as the feed's last update; the order follows `publishedAt`. */
  addedAt?: string;
  /**
   * Tags an editor added by hand, as ids from `shared/game-tags.ts` (monetization, how it was made, stage, ...).
   * Tags that follow from the other fields are derived by `communityItemTags` and need not be repeated here.
   */
  tags?: string[];
};

export const COMMUNITY_FEED_TYPES: CommunityFeedType[] = ['earnings', 'platform', 'howto', 'trend'];

const dayPattern = /^\d{4}-\d{2}-\d{2}$/;

/** Whether an item may be shown: it needs a link to the original and a confirmed read of it. */
export function isDisplayableCommunityItem(item: CommunityFeedItem): boolean {
  return /^https:\/\//.test(item.sourceUrl) && item.verified === true && dayPattern.test(item.publishedAt);
}

export type CommunityFeedFilters = {
  type: CommunityFeedType | 'all';
  gamePlatform: string;
  region: string;
  /** One hot topic, or `all`. */
  topicId?: string;
  /** When set, only items from these communities (the reader's followed list). */
  following?: ReadonlySet<string> | null;
};

export const defaultCommunityFilters: CommunityFeedFilters = { type: 'all', gamePlatform: 'all', region: 'all', topicId: 'all', following: null };

/** Displayable items matching the filters, newest first; equal dates keep catalogue order. */
export function communityFeed(filters: CommunityFeedFilters, items: CommunityFeedItem[]): CommunityFeedItem[] {
  return items
    .filter(isDisplayableCommunityItem)
    .filter(item => filters.type === 'all' || item.type === filters.type)
    .filter(item => filters.gamePlatform === 'all' || item.gamePlatform === filters.gamePlatform)
    .filter(item => filters.region === 'all' || item.region === filters.region)
    .filter(item => !filters.topicId || filters.topicId === 'all' || item.topicId === filters.topicId)
    .filter(item => !filters.following || filters.following.has(item.gamePlatform))
    .map((item, index) => ({ item, index }))
    .sort((a, b) => b.item.publishedAt.localeCompare(a.item.publishedAt) || a.index - b.index)
    .map(entry => entry.item);
}

/** Values of one field that occur in displayable items, most common first, so a filter never offers an empty choice. */
export function communityFeedFacet(field: 'gamePlatform' | 'region', items: CommunityFeedItem[]): string[] {
  const counts = new Map<string, number>();
  for (const item of items.filter(isDisplayableCommunityItem)) counts.set(item[field], (counts.get(item[field]) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value]) => value);
}

/** Display names of the game platforms. Product names are not translated. */
export const communityGamePlatformLabels: Record<CommunityFeedGamePlatform, string> = {
  wechat: 'WeChat Mini Games',
  douyin: 'Douyin Mini Games',
  taptap: 'TapTap',
  telegram: 'Telegram',
  itch: 'itch.io',
  steam: 'Steam',
  web: 'Web',
  roblox: 'Roblox',
  poki: 'Poki',
  crazygames: 'CrazyGames',
  youtube: 'YouTube Playables',
  discord: 'Discord Activities',
  mobile: 'App stores',
  multi: 'Several platforms',
};

/** Region labels as translation keys; unknown codes fall back to the upper-cased code. */
export const communityRegionLabels: Record<string, string> = {
  global: 'Global',
  cn: 'China',
  us: 'United States',
  jp: 'Japan',
  kr: 'South Korea',
  sea: 'Southeast Asia',
  tr: 'Türkiye',
  eu: 'Europe',
  in: 'India',
  br: 'Brazil',
  uk: 'United Kingdom',
  ng: 'Nigeria',
  ca: 'Canada',
  gh: 'Ghana',
};

/** The latest `addedAt` among displayable items; null when none carries one. */
export function newestCommunityAddedAt(items: CommunityFeedItem[]): string | null {
  let newest: string | null = null;
  for (const item of items.filter(isDisplayableCommunityItem)) {
    if (item.addedAt && dayPattern.test(item.addedAt) && (!newest || item.addedAt > newest)) newest = item.addedAt;
  }
  return newest;
}

/** Hot topics: an editorial grouping of items about the same thing. Labels are content, written in two languages. */
export const communityTopics: Record<string, { en: string; 'zh-CN': string }> = {
  'steam-rules': { en: 'Steam review queue and new rules', 'zh-CN': 'Steam 审核排队与新规' },
  'ai-built-overnight': { en: 'Games built with AI overnight', 'zh-CN': 'AI 一晚做出一款游戏' },
  'wechat-minigame-money': { en: 'What WeChat Mini Games really earn', 'zh-CN': '微信小游戏到底能赚多少' },
  'ai-as-gameplay': { en: 'When the AI is the gameplay', 'zh-CN': '把 AI 做成玩法' },
  'roblox-creator-updates': { en: 'New Roblox creator tools', 'zh-CN': 'Roblox 创作者新功能' },
  'web-game-homes': { en: 'New homes for web games', 'zh-CN': '网页小游戏的新去处' },
  'china-licence-filing': { en: 'Licences and filing in China', 'zh-CN': '国内版号与备案' },
  'steam-launch-week-numbers': { en: 'Steam launch-week numbers', 'zh-CN': 'Steam 首周卖了多少' },
  'browser-toys-on-hn': { en: 'Browser toys that hit Hacker News', 'zh-CN': '冲上 HN 的网页小玩具' },
  'ai-made-games-reality': { en: 'What AI-made games actually earn', 'zh-CN': 'AI 做的游戏实际赚多少' },
  'engine-and-tool-updates': { en: 'Engine and tool updates', 'zh-CN': '引擎与工具更新' },
  'steam-demo-wishlist-data': { en: 'Steam demo and wishlist data', 'zh-CN': 'Steam 试玩与愿望单数据' },
  'ai-clone-wave': { en: 'AI clones of unreleased games', 'zh-CN': '游戏还没发售就被 AI 仿做' },
  'mini-game-platform-rules': { en: 'Mini-game platform rules', 'zh-CN': '小游戏平台规则' },
  'apps-in-toss-games': { en: 'Mini games inside Korea\'s Toss app', 'zh-CN': '韩国 Toss 里的小游戏' },
  'douyin-minigame-money': { en: 'What Douyin mini games pay', 'zh-CN': '抖音小游戏怎么分钱' },
  'taptap-ai-maker-jams': { en: 'TapTap\'s AI maker and game jams', 'zh-CN': 'TapTap 制造与创作赛' },
  'game-jams': { en: 'Game jams and contests', 'zh-CN': 'Game Jam 与创作赛' },
  'app-store-rules': { en: 'New app store rules', 'zh-CN': '应用商店新规' },
  'daily-web-puzzles': { en: 'Daily web puzzles', 'zh-CN': '每日一题网页小游戏' },
};

/** A heat index for how much a post was discussed where it was published: comments x30, likes x10, views /100. An index, not a count. */
export function communityHeat(item: CommunityFeedItem): number {
  const e = item.engagement;
  if (!e) return 0;
  return (e.comments ?? 0) * 30 + (e.likes ?? 0) * 10 + Math.round((e.views ?? 0) / 100);
}

export type CommunityHotTopic = { id: string; heat: number; count: number; lead: CommunityFeedItem; image: string | null };

/**
 * Topics ranked by the summed engagement of their items published in the `days` days up to the newest post. The lead item is the
 * most discussed one; the picture is the first any item of the topic carries.
 */
export function communityHotTopics(items: CommunityFeedItem[], until?: Date, days = 30, limit = 6): CommunityHotTopic[] {
  const shown = items.filter(isDisplayableCommunityItem);
  // The window ends at the newest post, so a feed that has not been refreshed for a while still shows its topics.
  const since = communityWindowStart(shown, days, until);
  const topics = new Map<string, CommunityFeedItem[]>();
  for (const item of shown) {
    if (!item.topicId || !communityTopics[item.topicId] || item.publishedAt < since) continue;
    topics.set(item.topicId, [...(topics.get(item.topicId) ?? []), item]);
  }
  return [...topics.entries()]
    .map(([id, group]) => {
      const ranked = [...group].sort((a, b) => communityHeat(b) - communityHeat(a) || b.publishedAt.localeCompare(a.publishedAt));
      return {
        id,
        heat: group.reduce((sum, item) => sum + communityHeat(item), 0),
        count: group.length,
        lead: ranked[0],
        image: ranked.find(item => item.images?.length)?.images?.[0] ?? null,
      };
    })
    .sort((a, b) => b.heat - a.heat || b.count - a.count || a.id.localeCompare(b.id))
    .slice(0, limit);
}

/** The start of the board window: `days` days before the newest post (or before `until`). */
function communityWindowStart(shown: CommunityFeedItem[], days: number, until?: Date): string {
  const newest = shown.reduce((latest, item) => (item.publishedAt > latest ? item.publishedAt : latest), '');
  const end = until ?? (newest ? new Date(`${newest}T00:00:00Z`) : new Date());
  return new Date(end.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/** Posts ranked by how much they were discussed where they were published, within the same window as the topics. */
export function communityHotPosts(items: CommunityFeedItem[], until?: Date, days = 30, limit = 8): CommunityFeedItem[] {
  const shown = items.filter(isDisplayableCommunityItem);
  const since = communityWindowStart(shown, days, until);
  return shown
    .filter(item => item.publishedAt >= since && communityHeat(item) > 0)
    .sort((a, b) => communityHeat(b) - communityHeat(a) || b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

// Tags

/**
 * Tags a topic implies for every item filed under it. Only what holds for each of its items: a topic about money
 * also collects how-tos and rules, so it implies no stage (earnings posts get `stage-monetize` from their type).
 */
const topicTags: Record<string, string[]> = {
  'ai-built-overnight': ['build-ai-generated', 'stage-build'],
  'ai-as-gameplay': ['mechanic-ai-native'],
  'china-licence-filing': ['stage-launch'],
  'ai-made-games-reality': ['build-ai-generated'],
  'daily-web-puzzles': ['genre-puzzle'],
};

/**
 * Tags that follow from the fields an item already has. Deterministic: the same item always gives the same list,
 * and only ids present in the tag table are returned, so a value the table does not know (a new region code,
 * a free-text genre such as `other`) simply adds no tag.
 */
export function deriveCommunityItemTags(item: CommunityFeedItem): string[] {
  return normalizeGameTags([
    `type-${item.type}`,
    `platform-${item.gamePlatform}`,
    `region-${item.region}`,
    item.genre ? `genre-${item.genre}` : null,
    item.type === 'earnings' ? 'stage-monetize' : null,
    ...(item.topicId ? topicTags[item.topicId] ?? [] : []),
    `signal-${item.signal}`,
    item.selfReported ? 'signal-self-reported' : null,
  ]);
}

/** Every tag of an item: the derived ones merged with the ones an editor added, known ids only, no duplicates. */
export function communityItemTags(item: CommunityFeedItem): string[] {
  return normalizeGameTags([...deriveCommunityItemTags(item), ...(Array.isArray(item.tags) ? item.tags : [])]);
}

// Search (the MCP tool's query surface)

export type CommunityFeedView = 'posts' | 'hot_posts' | 'hot_topics' | 'tags';
export const COMMUNITY_FEED_VIEWS: CommunityFeedView[] = ['posts', 'hot_posts', 'hot_topics', 'tags'];

export type CommunityFeedQuery = {
  view?: CommunityFeedView;
  /** One post by id; other filters are ignored. */
  id?: string;
  query?: string;
  type?: CommunityFeedType;
  gamePlatform?: CommunityFeedGamePlatform;
  region?: string;
  topicId?: string;
  /** Tag ids; a post must carry all of them. */
  tags?: string[];
  /** Inclusive `publishedAt` bounds (YYYY-MM-DD). */
  since?: string;
  until?: string;
  /** Hot boards only: the window length in days, ending at the newest matching post. */
  days?: number;
  limit?: number;
  offset?: number;
};

/** A query the caller got wrong (unknown tag, topic or id). Carries the offending field for a recoverable error. */
export class CommunityFeedQueryError extends Error {
  field: string;
  constructor(message: string, field: string) {
    super(message);
    this.name = 'CommunityFeedQueryError';
    this.field = field;
  }
}

export const COMMUNITY_FEED_NOTICE =
  'Index of external public posts: each title and summary is our own wording and sourceUrl links to the original. '
  + 'Cite sourceUrl when you use a post. Revenue and user numbers may be the author\'s own claim (selfReported=true) '
  + 'and are never a promise of earnings. Use posts for ideas only: build with original art, names and levels.';

export type CommunityPost = {
  id: string;
  title: { en: string; 'zh-CN': string };
  summary: { en: string; 'zh-CN': string };
  /** Our own short points about the post; null when none were written. */
  keyPoints: { en: string[]; 'zh-CN': string[] } | null;
  sourceUrl: string;
  sourceName: string;
  sourceType: CommunityFeedSourceType;
  lang: string;
  publishedAt: string;
  type: CommunityFeedType;
  gamePlatform: CommunityFeedGamePlatform;
  region: string;
  genre: string | null;
  topicId: string | null;
  topic: { en: string; 'zh-CN': string } | null;
  tags: string[];
  engagement: { likes: number | null; views: number | null; comments: number | null; readAt: string } | null;
  heat: number;
  selfReported: boolean;
};

/**
 * The fields of an item an agent may use. Pictures stay out: they are hotlinked previews, not assets to reuse. The quoted
 * excerpt stays out too: it is the original's wording, and the agent should read and cite the original instead.
 */
export function communityPost(item: CommunityFeedItem): CommunityPost {
  const topicId = item.topicId && communityTopics[item.topicId] ? item.topicId : null;
  return {
    id: item.id,
    title: item.title,
    summary: item.summary,
    keyPoints: item.keyPoints && Array.isArray(item.keyPoints.en) && Array.isArray(item.keyPoints['zh-CN'])
      && item.keyPoints.en.every(entry => typeof entry === 'string')
      && item.keyPoints['zh-CN'].every(entry => typeof entry === 'string')
      ? item.keyPoints
      : null,
    sourceUrl: item.sourceUrl,
    sourceName: item.sourceName,
    sourceType: item.sourceType,
    lang: item.lang,
    publishedAt: item.publishedAt,
    type: item.type,
    gamePlatform: item.gamePlatform,
    region: item.region,
    genre: item.genre ?? null,
    topicId,
    topic: topicId ? communityTopics[topicId] : null,
    tags: communityItemTags(item),
    engagement: item.engagement ?? null,
    heat: communityHeat(item),
    selfReported: item.selfReported,
  };
}

function searchableText(item: CommunityFeedItem): string {
  const topic = item.topicId ? communityTopics[item.topicId] : undefined;
  const tags = communityItemTags(item).flatMap(id => [id, gameTag(id)?.en, gameTag(id)?.['zh-CN']]);
  return [
    item.id, item.title.en, item.title['zh-CN'], item.summary.en, item.summary['zh-CN'], item.sourceName, item.genre,
    ...(Array.isArray(item.keyPoints?.en) ? item.keyPoints.en.filter((entry): entry is string => typeof entry === 'string') : []),
    ...(Array.isArray(item.keyPoints?.['zh-CN']) ? item.keyPoints['zh-CN'].filter((entry): entry is string => typeof entry === 'string') : []),
    communityGamePlatformLabels[item.gamePlatform], topic?.en, topic?.['zh-CN'], ...tags,
  ].filter(Boolean).join('\n').toLowerCase();
}

function matchingCommunityItems(query: CommunityFeedQuery, items: CommunityFeedItem[]): CommunityFeedItem[] {
  const tags = query.tags ?? [];
  for (const id of tags) {
    if (!isGameTagId(id)) {
      throw new CommunityFeedQueryError(
        `Unknown tag "${String(id)}". Tag ids look like "platform-wechat" or "stage-launch"; call view="tags" for the full list.`, 'tags');
    }
  }
  if (query.topicId && !communityTopics[query.topicId]) {
    throw new CommunityFeedQueryError(`Unknown topicId "${query.topicId}". Call view="tags" (or view="hot_topics") for the topic ids.`, 'topicId');
  }
  for (const field of ['since', 'until'] as const) {
    if (query[field] && !dayPattern.test(query[field])) throw new CommunityFeedQueryError(`${field} must be a YYYY-MM-DD date.`, field);
  }
  const terms = (query.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = communityFeed({
    type: query.type ?? 'all', gamePlatform: query.gamePlatform ?? 'all', region: query.region ?? 'all', topicId: query.topicId ?? 'all',
  }, items);
  return filtered.filter(item => {
    if (query.since && item.publishedAt < query.since) return false;
    if (query.until && item.publishedAt > query.until) return false;
    if (tags.length) {
      const own = new Set(communityItemTags(item));
      if (!tags.every(id => own.has(id))) return false;
    }
    if (!terms.length) return true;
    const text = searchableText(item);
    return terms.every(term => text.includes(term));
  });
}

const clamp = (value: unknown, fallback: number, min: number, max: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : fallback;

/** Where the list came from: the snapshot shipped with the installation, or the server's configured remote feed. */
export type CommunityFeedSourceKind = 'bundled' | 'remote';

function dataSource(items: CommunityFeedItem[], kind: CommunityFeedSourceKind) {
  return { kind, itemCount: items.filter(isDisplayableCommunityItem).length, updatedAt: newestCommunityAddedAt(items) };
}

/**
 * The read-only query behind `openmotion_game_community`. `posts` is the filtered feed, newest first, paged with
 * `offset`/`limit`. `hot_posts` and `hot_topics` rank the same filtered items with the Community tab's own heat
 * formula and window. `tags` lists the tag table, topics and filter values with how many posts each has.
 */
export function searchCommunityFeed(query: CommunityFeedQuery, items: CommunityFeedItem[], sourceKind: CommunityFeedSourceKind = 'bundled') {
  const source = dataSource(items, sourceKind);
  if (query.id) {
    const item = items.filter(isDisplayableCommunityItem).find(entry => entry.id === query.id);
    if (!item) throw new CommunityFeedQueryError(`No community post with id "${query.id}".`, 'id');
    return { view: 'post' as const, post: communityPost(item), notice: COMMUNITY_FEED_NOTICE, dataSource: source };
  }
  const view = query.view ?? 'posts';
  if (view === 'tags') return { view, ...communityFeedVocabulary(items), notice: COMMUNITY_FEED_NOTICE, dataSource: source };

  const matched = matchingCommunityItems(query, items);
  if (view === 'hot_posts') {
    const limit = clamp(query.limit, 8, 1, 50);
    const days = clamp(query.days, 30, 1, 365);
    const ranked = communityHotPosts(matched, undefined, days, limit);
    return {
      view, days, total: ranked.length,
      items: ranked.map((item, index) => ({ rank: index + 1, ...communityPost(item) })),
      notice: COMMUNITY_FEED_NOTICE, dataSource: source,
    };
  }
  if (view === 'hot_topics') {
    const limit = clamp(query.limit, 6, 1, 50);
    const days = clamp(query.days, 30, 1, 365);
    const ranked = communityHotTopics(matched, undefined, days, limit);
    return {
      view, days, total: ranked.length,
      topics: ranked.map((topic, index) => ({
        rank: index + 1, id: topic.id, label: communityTopics[topic.id], heat: topic.heat, postCount: topic.count, lead: communityPost(topic.lead),
      })),
      notice: COMMUNITY_FEED_NOTICE, dataSource: source,
    };
  }
  const limit = clamp(query.limit, 10, 1, 50);
  const offset = clamp(query.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const page = matched.slice(offset, offset + limit);
  const nextOffset = offset + limit < matched.length ? offset + limit : null;
  return {
    view, total: matched.length, offset, limit, nextOffset,
    items: page.map(communityPost),
    notice: COMMUNITY_FEED_NOTICE, dataSource: source,
  };
}

/** The filter values that exist in the feed, each with its post count, so a caller never has to guess an id. */
export function communityFeedVocabulary(items: CommunityFeedItem[]) {
  const shown = items.filter(isDisplayableCommunityItem);
  const tagCounts = new Map<string, number>();
  const topicCounts = new Map<string, number>();
  for (const item of shown) {
    for (const id of communityItemTags(item)) tagCounts.set(id, (tagCounts.get(id) ?? 0) + 1);
    if (item.topicId && communityTopics[item.topicId]) topicCounts.set(item.topicId, (topicCounts.get(item.topicId) ?? 0) + 1);
  }
  return {
    dimensions: gameTagsByDimension().map(dimension => ({
      id: dimension.id, en: dimension.en, 'zh-CN': dimension['zh-CN'], description: dimension.description,
      tags: dimension.tags.map(entry => ({ id: entry.id, en: entry.en, 'zh-CN': entry['zh-CN'], postCount: tagCounts.get(entry.id) ?? 0 })),
    })),
    topics: Object.entries(communityTopics)
      .map(([id, label]) => ({ id, ...label, postCount: topicCounts.get(id) ?? 0 }))
      .sort((a, b) => b.postCount - a.postCount || a.id.localeCompare(b.id)),
    types: COMMUNITY_FEED_TYPES.map(type => ({ id: type, postCount: shown.filter(item => item.type === type).length })),
    gamePlatforms: communityFeedFacet('gamePlatform', shown).map(id => ({ id, postCount: shown.filter(item => item.gamePlatform === id).length })),
    regions: communityFeedFacet('region', shown).map(id => ({ id, postCount: shown.filter(item => item.region === id).length })),
  };
}

/** Problems with an item's hand-added tags; empty when they are all known ids. Used by the data check. */
export function invalidCommunityItemTags(item: CommunityFeedItem): string[] {
  if (item.tags === undefined) return [];
  if (!Array.isArray(item.tags)) return ['tags must be an array'];
  return item.tags.filter(id => typeof id !== 'string' || !GAME_TAG_ID_PATTERN.test(id) || !isGameTagId(id)).map(id => String(id));
}
