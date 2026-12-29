import { describe, expect, it } from 'vitest';
import feedData from '../../../../shared/game-community-feed.json';
import {
  COMMUNITY_FEED_TYPES,
  clearCommunityTabRequest,
  consumeCommunityTabRequest,
  communityEngagement,
  communityFeed,
  communityFeedFacet,
  communityFeedTypeCounts,
  communityGamePlatformLabels,
  communityDemoLikes,
  communityDemoLikesEnabled,
  communityHotPosts,
  communityLikeBase,
  communityHotTopics,
  communityItemTags,
  communityList,
  communityTopics,
  hasUnseenCommunityItems,
  invalidCommunityItemTags,
  isDisplayableCommunityItem,
  newCommunityItemIds,
  newestCommunityAddedAt,
  relatedCommunityGames,
  relatedCommunityPosts,
  requestCommunityTab,
  type CommunityFeedItem,
} from './gameCommunityFeedData';

const shipped = feedData as CommunityFeedItem[];

const item = (patch: Partial<CommunityFeedItem>): CommunityFeedItem => ({
  id: 'sample-item',
  type: 'earnings',
  title: { en: 'A title', 'zh-CN': '标题' },
  summary: { en: 'A summary', 'zh-CN': '摘要' },
  sourceUrl: 'https://example.com/post',
  sourceName: 'Example',
  sourceSite: 'blog',
  sourceType: 'primary',
  lang: 'en',
  region: 'us',
  gamePlatform: 'web',
  publishedAt: '2026-11-20',
  signal: 'hot',
  engagement: null,
  selfReported: false,
  verified: true,
  ...patch,
});

describe('game community feed', () => {
  it('ships only verified items with an https source and every required field', () => {
    const ids = new Set<string>();
    for (const entry of shipped) {
      expect(entry.verified, entry.id).toBe(true);
      expect(entry.sourceUrl, entry.id).toMatch(/^https:\/\//);
      // The same bound tracking applies to `news_item_id`; a longer id would be shown but dropped from every event.
      expect(entry.id, entry.id).toMatch(/^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(ids.has(entry.id), entry.id).toBe(false);
      ids.add(entry.id);
      expect(COMMUNITY_FEED_TYPES, entry.id).toContain(entry.type);
      expect(['primary', 'official', 'reported'], entry.id).toContain(entry.sourceType);
      expect(['hot', 'official', 'evergreen'], entry.id).toContain(entry.signal);
      expect(Object.keys(communityGamePlatformLabels), entry.id).toContain(entry.gamePlatform);
      expect(entry.region, entry.id).toMatch(/^[a-z]{2,6}$/);
      expect(entry.publishedAt, entry.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(typeof entry.selfReported, entry.id).toBe('boolean');
      for (const text of [entry.title.en, entry.title['zh-CN'], entry.summary.en, entry.summary['zh-CN'], entry.sourceName]) {
        expect(text.trim().length, entry.id).toBeGreaterThan(0);
      }
      // Index entries only: a summary long enough to stand in for the original is a copy, not a pointer.
      expect(entry.summary.en.length, entry.id).toBeLessThanOrEqual(320);
      expect(entry.summary['zh-CN'].length, entry.id).toBeLessThanOrEqual(160);
      if (entry.lang === 'en') {
        // English posts appear on Explore in every locale; their source labels must not embed Chinese editorial suffixes.
        expect(entry.sourceName, entry.id).not.toMatch(/[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]/);
      }
    }
  });

  it('only carries hand-added tags that exist in the shared tag table', () => {
    for (const entry of shipped) {
      expect(invalidCommunityItemTags(entry), entry.id).toEqual([]);
      // Every shipped item is at least tagged with its type, platform and admission signal.
      expect(communityItemTags(entry), entry.id).toEqual(expect.arrayContaining([`type-${entry.type}`, `platform-${entry.gamePlatform}`, `signal-${entry.signal}`]));
    }
    expect(invalidCommunityItemTags(item({ tags: ['monetization-ads', 'Monetization Ads', 'not-a-tag'] }))).toEqual(['Monetization Ads', 'not-a-tag']);
  });

  it('hides items without a confirmed read, an https link or a full date', () => {
    expect(isDisplayableCommunityItem(item({}))).toBe(true);
    expect(isDisplayableCommunityItem(item({ verified: false }))).toBe(false);
    expect(isDisplayableCommunityItem(item({ sourceUrl: 'http://example.com' }))).toBe(false);
    expect(isDisplayableCommunityItem(item({ publishedAt: '2026-11' }))).toBe(false);
  });

  it('orders newest first and keeps catalogue order for equal dates', () => {
    const items = [
      item({ id: 'a', publishedAt: '2026-11-01' }),
      item({ id: 'b', publishedAt: '2026-11-30' }),
      item({ id: 'c', publishedAt: '2026-11-30' }),
      item({ id: 'hidden', publishedAt: '2026-12-01', verified: false }),
    ];
    expect(communityFeed(undefined, items).map(entry => entry.id)).toEqual(['b', 'c', 'a']);
  });

  it('filters by type, game platform and region together', () => {
    const items = [
      item({ id: 'a', type: 'earnings', gamePlatform: 'web', region: 'us' }),
      item({ id: 'b', type: 'platform', gamePlatform: 'wechat', region: 'cn' }),
      item({ id: 'c', type: 'platform', gamePlatform: 'wechat', region: 'us' }),
    ];
    expect(communityFeed({ type: 'platform', gamePlatform: 'wechat', region: 'cn' }, items).map(entry => entry.id)).toEqual(['b']);
    expect(communityFeed({ type: 'all', gamePlatform: 'wechat', region: 'all' }, items).map(entry => entry.id)).toEqual(['b', 'c']);
    expect(communityFeed({ type: 'howto', gamePlatform: 'all', region: 'all' }, items)).toEqual([]);
  });

  it('offers only filter values that have displayable items, most common first', () => {
    const items = [
      item({ id: 'a', gamePlatform: 'web' }),
      item({ id: 'b', gamePlatform: 'wechat' }),
      item({ id: 'c', gamePlatform: 'wechat' }),
      item({ id: 'd', gamePlatform: 'steam', verified: false }),
    ];
    expect(communityFeedFacet('gamePlatform', items)).toEqual(['wechat', 'web']);
    expect(communityFeedTypeCounts(items)).toEqual({ all: 3, earnings: 3, platform: 0, howto: 0, trend: 0 });
  });

  it('shows the count the source displayed and nothing when it displayed none', () => {
    expect(communityEngagement(item({ engagement: null }))).toBeNull();
    expect(communityEngagement(item({ engagement: { likes: null, views: null, comments: null, readAt: '2026-12-02' } }))).toBeNull();
    expect(communityEngagement(item({ engagement: { likes: 12, views: 900, comments: 3, readAt: '2026-12-02' } }))).toEqual({ kind: 'views', value: 900 });
    expect(communityEngagement(item({ engagement: { likes: 12, views: null, comments: 3, readAt: '2026-12-02' } }))).toEqual({ kind: 'likes', value: 12 });
  });

  it('ranks hot topics by the engagement of their recent items and leads with the most discussed one', () => {
    const now = new Date('2026-12-02T00:00:00Z');
    const items = [
      item({ id: 'a', topicId: 'steam-rules', publishedAt: '2026-11-30', engagement: { likes: 10, views: null, comments: 5, readAt: '2026-12-02' }, images: ['https://example.com/a.jpg'] }),
      item({ id: 'b', topicId: 'steam-rules', publishedAt: '2026-11-20', engagement: { likes: 100, views: null, comments: 50, readAt: '2026-12-02' } }),
      item({ id: 'c', topicId: 'ai-built-overnight', publishedAt: '2026-11-25', engagement: { likes: 400, views: null, comments: 0, readAt: '2026-12-02' } }),
      item({ id: 'old', topicId: 'ai-built-overnight', publishedAt: '2026-09-01', engagement: { likes: 9000, views: null, comments: 900, readAt: '2026-12-02' } }),
      item({ id: 'unknown', topicId: 'not-a-topic', publishedAt: '2026-11-25' }),
    ];
    const topics = communityHotTopics(items, now);
    expect(topics.map(topic => [topic.id, topic.count, topic.lead.id, topic.image])).toEqual([
      ['ai-built-overnight', 1, 'c', null],
      ['steam-rules', 2, 'b', 'https://example.com/a.jpg'],
    ]);
  });

  it('ranks hot posts by engagement inside the window and skips posts with none', () => {
    const items = [
      item({ id: 'quiet', publishedAt: '2026-11-30', engagement: null }),
      item({ id: 'warm', publishedAt: '2026-11-29', engagement: { likes: 10, views: null, comments: 2, readAt: '2026-12-02' } }),
      item({ id: 'hot', publishedAt: '2026-11-20', engagement: { likes: 5, views: null, comments: 40, readAt: '2026-12-02' } }),
    ];
    expect(communityHotPosts(items, undefined, 30).map(entry => entry.id)).toEqual(['hot', 'warm']);
    expect(communityHotPosts(items, undefined, 7).map(entry => entry.id)).toEqual(['warm']);
  });

  it('lists communities by how many items they hold and leaves out the catch-all', () => {
    const items = [item({ id: 'a', gamePlatform: 'steam' }), item({ id: 'b', gamePlatform: 'steam' }), item({ id: 'c', gamePlatform: 'wechat' }), item({ id: 'd', gamePlatform: 'multi' })];
    expect(communityList(items)).toEqual([{ id: 'steam', count: 2 }, { id: 'wechat', count: 1 }]);
  });

  it('narrows the feed to one topic or to followed communities', () => {
    const items = [
      item({ id: 'a', gamePlatform: 'steam', topicId: 'steam-rules' }),
      item({ id: 'b', gamePlatform: 'wechat', topicId: 'wechat-minigame-money' }),
    ];
    const base = { type: 'all' as const, gamePlatform: 'all', region: 'all' };
    expect(communityFeed({ ...base, topicId: 'steam-rules' }, items).map(entry => entry.id)).toEqual(['a']);
    expect(communityFeed({ ...base, following: new Set(['wechat']) }, items).map(entry => entry.id)).toEqual(['b']);
    expect(communityFeed({ ...base, following: new Set<string>() }, items)).toEqual([]);
  });

  it('marks items the last visit did not show, including ones added later the same day, and nothing on a first visit', () => {
    const items = [
      item({ id: 'old', addedAt: '2026-12-02' }),
      item({ id: 'same-day', addedAt: '2026-12-02' }),
      item({ id: 'hidden', addedAt: '2026-12-05', verified: false }),
    ];
    expect(newestCommunityAddedAt(items)).toBe('2026-12-02');
    expect([...newCommunityItemIds(null, items)]).toEqual([]);
    expect([...newCommunityItemIds(new Set(['old']), items)]).toEqual(['same-day']);
    expect(hasUnseenCommunityItems(items, null)).toBe(true);
    expect(hasUnseenCommunityItems(items, new Set(['old']))).toBe(true);
    expect(hasUnseenCommunityItems(items, new Set(['old', 'same-day']))).toBe(false);
    expect(hasUnseenCommunityItems([item({ id: 'hidden', verified: false })], null)).toBe(false);
  });

  it('ships pictures as https links, at most four per item, and only known topics', () => {
    for (const entry of shipped) {
      expect((entry.images ?? []).length, entry.id).toBeLessThanOrEqual(4);
      for (const src of entry.images ?? []) expect(src, entry.id).toMatch(/^https:\/\//);
      if (entry.topicId) expect(Object.keys(communityTopics), entry.id).toContain(entry.topicId);
    }
  });

  it('keeps key points short and quoted passages brief, so an opened post never stands in for the original', () => {
    for (const entry of shipped) {
      for (const language of ['en', 'zh-CN'] as const) {
        const points = entry.keyPoints?.[language] ?? [];
        expect(points.length, entry.id).toBeLessThanOrEqual(6);
        for (const point of points) expect(point.length, entry.id).toBeLessThanOrEqual(language === 'en' ? 240 : 120);
      }
      // One short verbatim sentence at most: the key points carry the substance, the quote only shows the source's voice.
      if (entry.excerpt) expect(entry.excerpt.text.length, entry.id).toBeLessThanOrEqual(200);
    }
  });

  it('gives every shipped item the day it entered the feed', () => {
    for (const entry of shipped) expect(entry.addedAt, entry.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('relates posts by topic first, then by game platform', () => {
    const items = [
      item({ id: 'self', topicId: 'steam-rules', gamePlatform: 'steam', publishedAt: '2026-11-30' }),
      item({ id: 'platform', topicId: null, gamePlatform: 'steam', publishedAt: '2026-11-29' }),
      item({ id: 'topic', topicId: 'steam-rules', gamePlatform: 'web', publishedAt: '2026-11-01' }),
      item({ id: 'other', topicId: 'ai-as-gameplay', gamePlatform: 'wechat', publishedAt: '2026-11-28' }),
    ];
    expect(relatedCommunityPosts(items[0], items).map(entry => entry.id)).toEqual(['topic', 'platform']);
  });

  it('suggests games of the same genre first, then ones that fit the platform', () => {
    const game = (id: string, genre: string, orientation: 'portrait' | 'landscape', plays: number) => ({ id, genre, orientation, plays }) as never;
    const games = [game('a', 'racing', 'landscape', 900), game('b', 'puzzle', 'landscape', 10), game('c', 'racing', 'portrait', 50)];
    const post = item({ genre: 'puzzle', gamePlatform: 'wechat' });
    expect(relatedCommunityGames(post, games).map(entry => entry.id)).toEqual(['b', 'c', 'a']);
  });

  it('seeds Like counts by default, stable per post and higher for hotter posts, and can show the real ones', () => {
    const quiet = item({ id: 'quiet-post', engagement: null });
    const hot = item({ id: 'hot-post', engagement: { likes: null, views: 500000, comments: 900, readAt: '2026-12-02' } });
    expect(communityDemoLikesEnabled('')).toBe(true);
    expect(communityDemoLikesEnabled('?community=real')).toBe(false);
    expect(communityLikeBase(quiet, false)).toBe(0);
    for (const entry of [quiet, hot]) {
      const value = communityDemoLikes(entry);
      expect(value).toBeGreaterThanOrEqual(200);
      expect(value).toBeLessThanOrEqual(3000);
      expect(communityDemoLikes(entry)).toBe(value);
    }
    expect(communityDemoLikes(hot)).toBeGreaterThan(communityDemoLikes(quiet));
    const real = item({ id: 'real', engagement: { likes: 42, views: null, comments: null, readAt: '2026-12-02' } });
    expect(communityLikeBase(real, true)).toBe(42);
  });
});

describe('Community tab request', () => {
  it('stays answered while the page settles and is forgotten once the game page is put away', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
    const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    Object.defineProperty(globalThis, 'sessionStorage', { value: storage, configurable: true });
    try {
      clearCommunityTabRequest();
      expect(consumeCommunityTabRequest(1_000)).toBe(false);
      requestCommunityTab();
      expect(consumeCommunityTabRequest(2_000)).toBe(true);
      expect(consumeCommunityTabRequest(3_000)).toBe(true);
      clearCommunityTabRequest();
      expect(consumeCommunityTabRequest(4_000)).toBe(false);
      // Clearing before consumption also removes the pending flag from sessionStorage.
      requestCommunityTab();
      clearCommunityTabRequest();
      expect(consumeCommunityTabRequest(5_000)).toBe(false);
    } finally {
      if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
      else delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
    }
  });
});
