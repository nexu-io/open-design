import { describe, expect, it } from 'vitest';
import type { HtmlCommunityCategory, HtmlCommunityItem } from '../../../../shared/html-community';
import { selectShuffledHtmlBatch } from './htmlFeedEngine';

function makeItem(id: string, category: HtmlCommunityCategory, authorId: string): HtmlCommunityItem {
  return {
    id,
    slug: id,
    title: `HTML ${id}`,
    description: 'Sample HTML item',
    category,
    tags: [category],
    sourceKind: 'user-published',
    deploymentMode: 'cloud',
    shareUrl: `https://open-design.app/artifact/${id}`,
    previewUrl: `https://open-design.app/artifact/${id}`,
    coverUrl: null,
    authorId,
    authorName: authorId,
    authorHandle: `@${authorId}`,
    authorAvatar: null,
    visibility: 'public',
    moderationStatus: 'approved',
    moderationReason: null,
    reviewedAt: 1_750_000_000_000,
    allowRemix: true,
    qualityScore: 80,
    createdAt: 1_750_000_000_000,
    updatedAt: 1_750_000_000_000,
    publishedAt: 1_750_000_000_000,
    stats: {
      views: 100,
      plays: 20,
      likes: 15,
      remixes: 3,
      comments: 2,
      shares: 1,
      reactions: {},
    },
  };
}

describe('htmlFeedEngine', () => {
  it('produces deterministic shuffled batches per seed while excluding current & seen items', () => {
    const pool = [
      makeItem('a1', 'games', 'alice'),
      makeItem('a2', 'games', 'alice'),
      makeItem('b1', 'web-apps', 'bob'),
      makeItem('c1', 'decks-reports', 'carol'),
      makeItem('d1', 'tools-dashboards', 'dave'),
    ];

    const run1 = selectShuffledHtmlBatch(pool, { seed: 'seed-1:1', currentId: 'a1' });
    const run2 = selectShuffledHtmlBatch(pool, { seed: 'seed-1:1', currentId: 'a1' });
    const run3 = selectShuffledHtmlBatch(pool, { seed: 'seed-2:1', currentId: 'a1' });

    expect(run1.cycled).toBe(false);
    expect(run1.items.map(i => i.id)).toEqual(run2.items.map(i => i.id));
    expect(run1.items.some(i => i.id === 'a1')).toBe(false);
    expect(run1.items.length).toBe(4);
    expect(run3.items.map(i => i.id)).not.toEqual(run1.items.map(i => i.id));
  });

  it('signals cycled=true when every eligible item has already been seen', () => {
    const pool = [
      makeItem('a1', 'games', 'alice'),
      makeItem('b1', 'web-apps', 'bob'),
    ];

    const exhausted = selectShuffledHtmlBatch(pool, {
      seed: 'seed-1:1',
      currentId: 'a1',
      excludeIds: new Set(['b1']),
    });
    expect(exhausted.items).toEqual([]);
    expect(exhausted.cycled).toBe(true);
  });
});
