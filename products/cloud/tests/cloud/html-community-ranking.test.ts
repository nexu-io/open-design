import assert from 'node:assert/strict';
import test from 'node:test';
import { createCloudHtmlCatalog } from '../../src/services/html-community/curated-catalog.ts';
import { seedXoshiro128ss } from '../../shared/game-trial-selection.ts';
import {
  isVisibleInPublicHtmlCommunity,
  type HtmlCommunityCategory,
  type HtmlCommunityItem,
  type HtmlCommunityModerationStatus,
  type HtmlUserProfile,
} from '../../shared/html-community.ts';
import {
  computeHotHtmlItems,
  computeHotHtmlTopics,
  computeSuggestedAuthors,
  rankHtmlCommunityFeed,
} from '../../shared/html-community-ranking.ts';

function makeItem(
  id: string,
  overrides: Partial<HtmlCommunityItem> = {},
): HtmlCommunityItem {
  const now = 1_750_000_000_000;
  return {
    id,
    slug: id,
    title: `HTML Creation ${id}`,
    description: 'Interactive HTML creation',
    category: 'web-apps',
    tags: ['html', 'interactive'],
    sourceKind: 'user-published',
    deploymentMode: 'cloud',
    shareUrl: `https://open-design.app/artifact/${id}`,
    previewUrl: `https://open-design.app/artifact/${id}`,
    coverUrl: null,
    authorId: `author-${id}`,
    authorName: `Author ${id}`,
    authorHandle: `author_${id}`,
    authorAvatar: null,
    visibility: 'public',
    moderationStatus: 'approved',
    moderationReason: null,
    reviewedAt: now - 3600_000,
    allowRemix: true,
    qualityScore: 80,
    createdAt: now - 86_400_000,
    updatedAt: now - 3600_000,
    publishedAt: now - 3600_000,
    stats: {
      views: 100,
      plays: 25,
      likes: 10,
      remixes: 2,
      comments: 1,
      shares: 3,
      reactions: { love: 4, fire: 2 },
    },
    ...overrides,
  };
}

function makeProfile(overrides: Partial<HtmlUserProfile> = {}): HtmlUserProfile {
  return {
    viewerId: 'viewer-1',
    displayName: 'Test Creator',
    handle: '@test_creator',
    bio: '',
    follows: {
      categories: [],
      topics: [],
      authors: [],
    },
    likedIds: [],
    bookmarkedIds: [],
    notInterestedIds: [],
    reactions: {},
    engagements: [],
    updatedAt: 1_750_000_000_000,
    ...overrides,
  };
}

test('isVisibleInPublicHtmlCommunity strictly enforces public visibility and approved/featured moderation', () => {
  const matrix: Array<[HtmlCommunityItem['visibility'], HtmlCommunityModerationStatus, boolean]> = [
    ['public', 'approved', true],
    ['public', 'featured', true],
    ['public', 'pending', false],
    ['public', 'rejected', false],
    ['public', 'none', false],
    ['unlisted', 'approved', false],
    ['unlisted', 'featured', false],
    ['unlisted', 'pending', false],
  ];

  for (const [visibility, moderationStatus, expected] of matrix) {
    assert.equal(
      isVisibleInPublicHtmlCommunity({ sourceKind: 'user-published', visibility, moderationStatus }),
      expected,
      `Expected (${visibility}, ${moderationStatus}) -> ${expected}`,
    );
  }
});

test('rankHtmlCommunityFeed gates unapproved items and boosts followed categories, topics, creators, and remixed tags', () => {
  const now = 1_750_000_000_000;
  const corpus: HtmlCommunityItem[] = [
    makeItem('pending-secret', { moderationStatus: 'pending', qualityScore: 99, tags: ['webgl'] }),
    makeItem('rejected-spam', { moderationStatus: 'rejected', qualityScore: 99 }),
    makeItem('unlisted-only', { visibility: 'unlisted', moderationStatus: 'approved', qualityScore: 99 }),
    makeItem('baseline-game', { category: 'games', tags: ['arcade'], qualityScore: 76 }),
    makeItem('followed-topic-deck', {
      category: 'decks-reports',
      tags: ['pitch', 'quarterly'],
      authorId: 'alice',
      authorName: 'Alice',
      qualityScore: 78,
    }),
    makeItem('followed-author-tool', {
      category: 'tools-dashboards',
      tags: ['sql', 'charts'],
      authorId: 'bob',
      authorName: 'Bob',
      qualityScore: 79,
    }),
    makeItem('seed-remixed', {
      category: 'motion-3d',
      tags: ['shader', 'webgl'],
      qualityScore: 72,
    }),
    makeItem('similar-to-remixed', {
      category: 'motion-3d',
      tags: ['shader', 'webgl', 'threejs'],
      authorId: 'carol',
      authorName: 'Carol',
      qualityScore: 81,
    }),
  ];

  const profile = makeProfile({
    follows: {
      categories: ['decks-reports'],
      topics: ['charts'],
      authors: ['bob'],
    },
    engagements: [
      {
        itemId: 'seed-remixed',
        category: 'motion-3d',
        tags: ['shader', 'webgl'],
        authorId: 'carol',
        action: 'remix',
        at: now - 10_000,
      },
      {
        itemId: 'followed-author-tool',
        category: 'tools-dashboards',
        tags: ['charts'],
        authorId: 'bob',
        action: 'like',
        at: now - 20_000,
      },
    ],
  });

  const result = rankHtmlCommunityFeed(corpus, profile, {
    sort: 'for_you',
    seed: 'session-42',
    now,
  });

  const ids = result.items.map(item => item.id);
  assert.ok(!ids.includes('pending-secret'));
  assert.ok(!ids.includes('rejected-spam'));
  assert.ok(!ids.includes('unlisted-only'));

  const byId = new Map(result.items.map(item => [item.id, item]));
  assert.equal(byId.get('followed-author-tool')?.recommendReason, 'followed_author');
  assert.equal(byId.get('followed-topic-deck')?.recommendReason, 'followed_category');
  assert.ok(
    (byId.get('similar-to-remixed')?.rankingScore ?? 0) > (byId.get('baseline-game')?.rankingScore ?? 0),
  );
  assert.ok(
    ids.indexOf('followed-author-tool') < ids.indexOf('baseline-game'),
    'Followed author/topic item should rank above baseline item',
  );
  assert.ok(
    ids.indexOf('similar-to-remixed') < ids.indexOf('baseline-game'),
    'Item matching user remix signals should rank above baseline item',
  );
});

test('rankHtmlCommunityFeed suppresses not_interested items and negative category affinity', () => {
  const now = 1_750_000_000_000;
  const corpus = [
    makeItem('muted-exact', { category: 'other', tags: ['spammy'] }),
    makeItem('same-negative-cat-1', { category: 'other', tags: ['misc'], qualityScore: 80 }),
    makeItem('same-negative-cat-2', { category: 'other', tags: ['misc2'], qualityScore: 80 }),
    makeItem('healthy-tool', { category: 'tools-dashboards', tags: ['metrics'], qualityScore: 80 }),
  ];
  const profile = makeProfile({
    notInterestedIds: ['muted-exact'],
    engagements: [
      { itemId: 'muted-exact', category: 'other', tags: ['spammy'], authorId: 'author-muted', action: 'not_interested', at: now - 1000 },
      { itemId: 'prev-other', category: 'other', tags: ['misc'], authorId: 'author-other', action: 'not_interested', at: now - 2000 },
    ],
  });

  const result = rankHtmlCommunityFeed(corpus, profile, { sort: 'for_you', seed: 'neg-seed', now });
  const ids = result.items.map(item => item.id);
  assert.ok(!ids.includes('muted-exact'));
  assert.ok(ids.indexOf('healthy-tool') < ids.indexOf('same-negative-cat-1'));
});

test('PostFusionMultiplier and anti-clump diversify prolific authors and category streaks', () => {
  const now = 1_750_000_000_000;
  const prolificStats = {
    views: 500,
    plays: 120,
    likes: 40,
    remixes: 10,
    comments: 4,
    shares: 8,
    reactions: { fire: 12 },
  };
  const corpus: HtmlCommunityItem[] = [
    makeItem('prolific-1', { authorId: 'prolific', category: 'games', qualityScore: 95, stats: prolificStats }),
    makeItem('prolific-2', { authorId: 'prolific', category: 'games', qualityScore: 94, stats: prolificStats }),
    makeItem('prolific-3', { authorId: 'prolific', category: 'games', qualityScore: 93, stats: prolificStats }),
    makeItem('diverse-a', { authorId: 'alice', category: 'web-apps', qualityScore: 90, stats: prolificStats }),
    makeItem('diverse-b', { authorId: 'bob', category: 'tools-dashboards', qualityScore: 89, stats: prolificStats }),
  ];

  const result = rankHtmlCommunityFeed(corpus, makeProfile(), {
    sort: 'for_you',
    seed: 'diversity-seed',
    now,
  });

  const ids = result.items.map(item => item.id);
  assert.equal(ids.length, 5);
  // Prolific author should not monopolize slots 0..2 back-to-back ahead of diverse-a/diverse-b
  const authors = result.items.map(item => item.authorId);
  assert.notDeepEqual(authors.slice(0, 3), ['prolific', 'prolific', 'prolific']);
  assert.ok(result.items[0]!.rankingScore! > result.items[4]!.rankingScore! * 0.5);
});

test('xoshiro128** determinism yields reproducible feed order for identical seeds', () => {
  const rngA = seedXoshiro128ss('visitor-1:for_you');
  const rngB = seedXoshiro128ss('visitor-1:for_you');
  const rngC = seedXoshiro128ss('visitor-2:for_you');

  const seqA = Array.from({ length: 6 }, () => rngA());
  const seqB = Array.from({ length: 6 }, () => rngB());
  const seqC = Array.from({ length: 6 }, () => rngC());

  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, seqC);

  const now = 1_750_000_000_000;
  const corpus = Array.from({ length: 8 }, (_, idx) => {
    const categories: HtmlCommunityCategory[] = ['games', 'web-apps', 'decks-reports', 'tools-dashboards'];
    return makeItem(`item-${idx}`, { category: categories[idx % categories.length]!, qualityScore: 80 });
  });

  const run1 = rankHtmlCommunityFeed(corpus, makeProfile(), { sort: 'for_you', seed: 'fixed-seed', now });
  const run2 = rankHtmlCommunityFeed(corpus, makeProfile(), { sort: 'for_you', seed: 'fixed-seed', now });
  assert.deepEqual(run1.items.map(i => i.id), run2.items.map(i => i.id));
});

test('hot leaderboard, topics, and suggested authors filter unapproved works and aggregate counts', () => {
  const now = 1_750_000_000_000;
  const corpus = [
    makeItem('approved-hot', {
      category: 'games',
      tags: ['arcade', 'retro'],
      authorId: 'creator-a',
      moderationStatus: 'featured',
      publishedAt: now - 2 * 86_400_000,
      stats: { views: 2000, plays: 500, likes: 120, remixes: 30, comments: 12, shares: 20, reactions: { fire: 15 } },
    }),
    makeItem('approved-warm', {
      category: 'tools-dashboards',
      tags: ['arcade', 'metrics'],
      authorId: 'creator-b',
      moderationStatus: 'approved',
      publishedAt: now - 10 * 86_400_000,
      stats: { views: 600, plays: 80, likes: 30, remixes: 5, comments: 2, shares: 4, reactions: { love: 5 } },
    }),
    makeItem('pending-hidden', {
      category: 'games',
      tags: ['secret'],
      moderationStatus: 'pending',
      publishedAt: now - 1000,
      stats: { views: 99999, plays: 99999, likes: 9999, remixes: 999, comments: 100, shares: 100, reactions: {} },
    }),
  ];

  const hot7d = computeHotHtmlItems(corpus, 7, 1, now);
  assert.equal(hot7d.length, 1);
  assert.equal(hot7d[0]!.id, 'approved-hot');

  const hot30d = computeHotHtmlItems(corpus, 30, 5, now);
  assert.deepEqual(hot30d.map(i => i.id), ['approved-hot', 'approved-warm']);

  const topics = computeHotHtmlTopics(corpus, 5, now);
  const arcade = topics.find(t => t.tag === 'arcade');
  assert.ok(arcade);
  assert.equal(arcade.count, 2);
  assert.equal(topics.find(t => t.tag === 'secret'), undefined);

  const authors = computeSuggestedAuthors(corpus, 5);
  assert.equal(authors.length, 2);
  assert.equal(authors[0]!.authorId, 'creator-a');
});

test('selectRankedFeed surfaces 12 unique authors up front ahead of prolific repeats', () => {
  const now = 1_750_000_000_000;
  const categories: HtmlCommunityCategory[] = ['games', 'web-apps', 'decks-reports', 'tools-dashboards', 'motion-3d'];
  const corpus: HtmlCommunityItem[] = [];

  for (let i = 0; i < 15; i += 1) {
    corpus.push(
      makeItem(`prolific-${i}`, {
        authorId: 'prolific-studio',
        authorName: 'Prolific Studio',
        category: categories[i % categories.length]!,
        moderationStatus: 'featured',
        qualityScore: 95,
        stats: {
          views: 2500,
          plays: 900,
          likes: 180,
          remixes: 40,
          comments: 8,
          shares: 15,
          reactions: { fire: 20 },
        },
      }),
    );
  }

  for (let i = 0; i < 12; i += 1) {
    corpus.push(
      makeItem(`indie-${i}`, {
        authorId: `indie-${i}`,
        authorName: `@indie_${i}`,
        category: categories[i % categories.length]!,
        moderationStatus: i < 4 ? 'featured' : 'approved',
        qualityScore: 84,
        stats: {
          views: 900,
          plays: 400,
          likes: 65,
          remixes: 12,
          comments: 3,
          shares: 6,
          reactions: { love: 6 },
        },
      }),
    );
  }

  const res = rankHtmlCommunityFeed(corpus, makeProfile(), {
    sort: 'for_you',
    limit: 21,
    seed: 'unique-authors-seed',
    now,
  });

  const first12Authors = res.items.slice(0, 12).map(item => item.authorId);
  assert.equal(new Set(first12Authors).size, 12);
});

test('cold-start real catalog initializes randomly across diverse categories with no decks-reports dominance', async () => {
  const corpus = await createCloudHtmlCatalog().loadCuratedItems();
  const coldA = rankHtmlCommunityFeed(corpus, makeProfile(), {
    sort: 'for_you',
    limit: 21,
    seed: 'cold-refresh-alpha',
  });
  const coldB = rankHtmlCommunityFeed(corpus, makeProfile(), {
    sort: 'for_you',
    limit: 21,
    seed: 'cold-refresh-beta',
  });
  const coldA2 = rankHtmlCommunityFeed(corpus, makeProfile(), {
    sort: 'for_you',
    limit: 21,
    seed: 'cold-refresh-alpha',
  });

  // Identical seeds stay deterministic; distinct refresh seeds shuffle initial discovery
  assert.deepEqual(coldA.items.slice(0, 6).map(i => i.id), coldA2.items.slice(0, 6).map(i => i.id));
  assert.notDeepEqual(coldA.items.slice(0, 6).map(i => i.id), coldB.items.slice(0, 6).map(i => i.id));

  for (const run of [coldA, coldB]) {
    const top6Cats = run.items.slice(0, 6).map(i => i.category);
    assert.ok(new Set(top6Cats).size >= 3, `Expected >= 3 distinct categories in top 6, got: ${top6Cats.join(', ')}`);
    const decksCount = top6Cats.filter(c => c === 'decks-reports').length;
    assert.ok(decksCount <= 2, `Expected at most 2 decks-reports in top 6, got ${decksCount}`);
  }
});

test('click history shifts subsequent refresh toward viewed category while keeping exploration diversity', async () => {
  const curated = await createCloudHtmlCatalog().loadCuratedItems();
  const now = Date.now();
  const extraGames = Array.from({ length: 6 }, (_, i) =>
    makeItem(`extra-game-${i}`, {
      category: 'games',
      authorId: `game-dev-${i}`,
      tags: ['arcade', 'canvas', 'game'],
      qualityScore: 90,
      publishedAt: now - (i + 1) * 3_600_000,
    }),
  );
  const corpus = [...curated, ...extraGames];
  const gameItems = corpus.filter(item => item.category === 'games').slice(0, 4);
  assert.ok(gameItems.length >= 3);

  const clickedIds = gameItems.slice(0, 3).map(i => i.id);
  const profileAfterClicks = makeProfile({
    engagements: clickedIds.map((itemId, idx) => ({
      itemId,
      category: 'games',
      tags: gameItems[idx]!.tags,
      authorId: gameItems[idx]!.authorId,
      action: 'view',
      at: now - (idx + 1) * 1000,
    })),
  });

  const refreshed = rankHtmlCommunityFeed(corpus, profileAfterClicks, {
    sort: 'for_you',
    limit: 21,
    seed: 'after-clicks-refresh-seed',
    now,
  });

  const top6 = refreshed.items.slice(0, 6);
  const unseenGamesInTop6 = top6.filter(item => item.category === 'games' && !clickedIds.includes(item.id));
  const nonGamesInTop6 = top6.filter(item => item.category !== 'games');

  assert.ok(unseenGamesInTop6.length >= 2, `Expected >= 2 unseen games in top 6 after clicking games, got ${unseenGamesInTop6.length}`);
  assert.ok(nonGamesInTop6.length >= 1, 'Expected at least 1 non-games exploration slot in top 6');
  assert.equal(unseenGamesInTop6[0]!.recommendReason, 'similar_to_viewed');
});
