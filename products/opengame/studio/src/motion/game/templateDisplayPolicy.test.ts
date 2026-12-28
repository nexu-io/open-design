import { describe, expect, it } from 'vitest';
import type { GameCard } from '../../../../shared/game-contract';
import { gameGalleryPage, orderGameGalleryDefault } from '../../../../shared/game-gallery';
import {
  applyGameGalleryDisplayPolicy,
  isHomepageEligibleGame,
} from '../../../../shared/template-display-policy';

function makeCard(id: string, overrides: Partial<GameCard> = {}): GameCard {
  return {
    id,
    title: id,
    description: `${id} description`,
    genre: 'casual',
    style: '3d',
    setting: 'modern',
    multiplayer: false,
    maxPlayers: 1,
    status: 'published',
    cover: 'cover.webp',
    playUrl: `/games/${id}/play/index.html`,
    plays: 0,
    likes: 0,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: 'Tap',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeCommunity(id: string, embeddable = true): GameCard {
  return makeCard(id, {
    source: 'community',
    external: {
      url: `https://example.com/${id}`,
      author: '@creator',
      postUrl: `https://x.com/creator/status/1`,
      model: 'Opus',
      embeddable,
    },
  });
}

describe('template display policy guardrails', () => {
  it('blocks zh-CN-only covers in non-ZH locales while allowing them in zh variants', () => {
    const zhOnlyCard = { ...makeCommunity('community-zh-sample', true), coverLocale: 'zh-CN' as const };
    const globalCard = { ...makeCommunity('community-global-sample', true), coverLocale: 'global' as const };
    const starfall = makeCommunity('community-starfall-moba', true);

    expect(isHomepageEligibleGame(zhOnlyCard, 'en')).toBe(false);
    expect(isHomepageEligibleGame(zhOnlyCard, 'en-US')).toBe(false);
    expect(isHomepageEligibleGame(zhOnlyCard, 'ja')).toBe(false);
    expect(isHomepageEligibleGame(zhOnlyCard, undefined)).toBe(false);
    expect(isHomepageEligibleGame(zhOnlyCard, 'zh')).toBe(true);
    expect(isHomepageEligibleGame(zhOnlyCard, 'zh-CN')).toBe(true);
    expect(isHomepageEligibleGame(zhOnlyCard, 'zh-TW')).toBe(true);

    expect(isHomepageEligibleGame(globalCard, 'en')).toBe(true);
    expect(isHomepageEligibleGame(globalCard, 'zh-CN')).toBe(true);
    expect(isHomepageEligibleGame(starfall, 'en')).toBe(false);
    expect(isHomepageEligibleGame(starfall, 'zh-CN')).toBe(true);
  });

  it('excludes low-visual thumbnails and non-embeddable community links from homepage eligibility', () => {
    const pong = makeCommunity('community-tennis-go-wild', true);
    const kart = makeCommunity('community-turbo-kart', true);
    const nonEmbeddable = makeCommunity('community-external-only', false);

    expect(isHomepageEligibleGame(pong, 'en')).toBe(false);
    expect(isHomepageEligibleGame(pong, 'zh-CN')).toBe(false);
    expect(isHomepageEligibleGame(kart, 'en')).toBe(true);
    expect(isHomepageEligibleGame(nonEmbeddable, 'en')).toBe(false);
  });

  it('puts official templates first, interleaves eligible community hits, and demotes low-visual or locale-mismatched cards', () => {
    const official = ['official-1', 'official-2', 'official-3', 'official-4', 'official-5', 'official-6'].map(id => makeCard(id));
    const community = [
      makeCommunity('community-tennis-go-wild'),
      makeCommunity('community-turbo-kart'),
      { ...makeCommunity('community-zh-only-cover'), coverLocale: 'zh-CN' as const },
      makeCommunity('community-papertrails'),
    ];

    const enOrdered = applyGameGalleryDisplayPolicy([...community, ...official], 'en', 3);
    expect(enOrdered.map(c => c.id)).toEqual([
      'official-1',
      'official-2',
      'official-3',
      'community-turbo-kart',
      'official-4',
      'official-5',
      'official-6',
      'community-papertrails',
      'community-tennis-go-wild',
      'community-zh-only-cover',
    ]);

    const zhOrdered = applyGameGalleryDisplayPolicy([...community, ...official], 'zh-CN', 3);
    expect(zhOrdered.map(c => c.id)).toEqual([
      'official-1',
      'official-2',
      'official-3',
      'community-turbo-kart',
      'official-4',
      'official-5',
      'official-6',
      'community-zh-only-cover',
      'community-papertrails',
      'community-tennis-go-wild',
    ]);
  });

  it('applies display policy on default relevance browse while keeping search and explicit sorts intact', () => {
    const official = ['official-1', 'official-2', 'official-3', 'official-4'].map((id, i) =>
      makeCard(id, { plays: 10 + i, createdAt: `2026-12-0${i + 1}T00:00:00.000Z` }),
    );
    const pong = makeCommunity('community-tennis-go-wild');
    pong.plays = 999;
    const kart = makeCommunity('community-turbo-kart');

    const relevance = gameGalleryPage([pong, kart, ...official], new URLSearchParams({
      category: 'all',
      sort: 'relevance',
      locale: 'en',
      limit: '24',
    }));
    expect(relevance.games.slice(0, 4).map(g => g.id)).toEqual([
      'official-1',
      'official-2',
      'official-3',
      'community-turbo-kart',
    ]);
    expect(relevance.games.at(-1)?.id).toBe('community-tennis-go-wild');

    const byPlays = gameGalleryPage([pong, kart, ...official], new URLSearchParams({
      category: 'all',
      sort: 'plays',
      locale: 'en',
      limit: '24',
    }));
    expect(byPlays.games[0]?.id).toBe('community-tennis-go-wild');

    const searchPong = gameGalleryPage([pong, kart, ...official], new URLSearchParams({
      category: 'all',
      sort: 'relevance',
      locale: 'en',
      query: 'tennis-go-wild',
      limit: '24',
    }));
    expect(searchPong.games[0]?.id).toBe('community-tennis-go-wild');
  });

  it('never lets portrait interleaving promote a demoted landscape cover ahead of eligible portrait templates', () => {
    const portraits = Array.from({ length: 12 }, (_, i) =>
      makeCard(`portrait-${i + 1}`, { orientation: 'portrait' }),
    );
    const pong = makeCommunity('community-tennis-go-wild');
    pong.orientation = 'landscape';
    const starfall = makeCommunity('community-starfall-moba');
    starfall.orientation = 'landscape';

    const ordered = orderGameGalleryDefault([pong, starfall, ...portraits], 'en');
    expect(ordered[0]?.id).toBe('portrait-1');
    expect(ordered.slice(-2).map(g => g.id)).toEqual([
      'community-tennis-go-wild',
      'community-starfall-moba',
    ]);

    const firstPage = gameGalleryPage([pong, starfall, ...portraits], new URLSearchParams({
      category: 'all',
      sort: 'relevance',
      locale: 'en',
      limit: '1',
    }));
    expect(firstPage.games[0]?.id).toBe('portrait-1');
  });

  it('balances orientations inside official and community pools before interleaving so 3:1 official-first stride holds', () => {
    const official = [
      makeCard('catch-goose-3d', { orientation: 'portrait' }),
      makeCard('plants-vs-zombies', { orientation: 'landscape' }),
      makeCard('screw-puzzle', { orientation: 'portrait' }),
      makeCard('dream-kitchen-chef', { orientation: 'landscape' }),
      makeCard('billiards-3d-pro', { orientation: 'landscape' }),
      makeCard('gold-miner', { orientation: 'landscape' }),
    ];
    const community = [
      makeCommunity('community-little-prince'),
      makeCommunity('community-turbo-kart'),
    ].map(card => ({ ...card, orientation: 'landscape' as const }));

    const ordered = orderGameGalleryDefault([...community, ...official], 'en');
    // First 3 slots stay strictly official (balanced 2 landscape + 1 portrait); first community card lands at slot 4.
    expect(ordered.slice(0, 8).map(g => g.id)).toEqual([
      'plants-vs-zombies',
      'dream-kitchen-chef',
      'catch-goose-3d',
      'community-little-prince',
      'billiards-3d-pro',
      'gold-miner',
      'screw-puzzle',
      'community-turbo-kart',
    ]);
  });
});
