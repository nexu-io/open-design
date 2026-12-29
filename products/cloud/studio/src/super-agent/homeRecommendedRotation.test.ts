import { describe, expect, it } from 'vitest';
import type { GameCard } from '../../../shared/game-contract';
import {
  getHomeRotationSlot,
  HOME_ROTATION_PERIOD_MS,
  msUntilNextHomeRotation,
  rotateSpotlightWindow,
  selectHomeSpotlightGames,
  selectHomeSpotlightImages,
  selectHomeSpotlightVideos,
  type SpotlightImageCandidate,
  type SpotlightVideoCandidate,
} from './homeRecommendedRotation';

function makeGame(
  id: string,
  genre: GameCard['genre'],
  orientation: 'landscape' | 'portrait',
  source: 'official' | 'community' = 'official',
): GameCard {
  return {
    id,
    title: id,
    genre,
    orientation,
    status: 'published',
    source,
    cover: source === 'community' ? `/${id}.webp` : null,
    playUrl: `/play/${id}`,
    updatedAt: '2026-12-25T00:00:00Z',
    ...(source === 'community' ? { external: { url: `https://example.com/${id}`, author: '@dev', embeddable: true } } : {}),
  } as GameCard;
}

describe('getHomeRotationSlot', () => {
  it('advances deterministically every Monday 00:00 UTC', () => {
    const sundayEnd = Date.UTC(2026, 11, 27, 23, 59, 59);
    const mondayStart = Date.UTC(2026, 11, 28, 0, 0, 0);
    const nextMonday = mondayStart + HOME_ROTATION_PERIOD_MS;

    const slotA = getHomeRotationSlot(sundayEnd);
    const slotB = getHomeRotationSlot(mondayStart);
    const slotC = getHomeRotationSlot(nextMonday);

    expect(slotB).toBe(slotA + 1);
    expect(slotC).toBe(slotB + 1);
    expect(getHomeRotationSlot(Number.NaN)).toBe(0);
    expect(msUntilNextHomeRotation(sundayEnd)).toBe(1000);
    expect(msUntilNextHomeRotation(mondayStart)).toBe(HOME_ROTATION_PERIOD_MS);
    expect(msUntilNextHomeRotation(Number.NaN)).toBe(HOME_ROTATION_PERIOD_MS);
  });
});

describe('rotateSpotlightWindow', () => {
  it('rotates within the top-N pool and avoids adjacent duplicate categories', () => {
    const pool = Array.from({ length: 20 }, (_, i) => ({
      id: `item-${i}`,
      cat: i < 4 ? 'same' : `cat-${i % 4}`,
    }));

    const week0 = rotateSpotlightWindow(pool, 6, 0, {
      maxPoolSize: 12,
      stride: 3,
      diversityKey: x => x.cat,
      getId: x => x.id,
    });
    const week1 = rotateSpotlightWindow(pool, 6, 1, {
      maxPoolSize: 12,
      stride: 3,
      diversityKey: x => x.cat,
      getId: x => x.id,
    });

    expect(week0).toHaveLength(6);
    expect(week1).toHaveLength(6);
    expect(week0.map(x => x.id)).not.toEqual(week1.map(x => x.id));
    // Never leaks items outside maxPoolSize (12).
    for (const item of [...week0, ...week1]) {
      expect(Number(item.id.replace('item-', ''))).toBeLessThan(12);
    }
    // Adjacent items avoid identical category when alternatives exist.
    for (let i = 1; i < week0.length; i += 1) {
      expect(week0[i]!.cat).not.toBe(week0[i - 1]!.cat);
    }
  });
});

describe('selectHomeSpotlightGames', () => {
  it('selects landscape official + eligible community games, enforces locale/visual guardrails, and rotates weekly', () => {
    const bundled: GameCard[] = [
      makeGame('portrait-hit', 'casual', 'portrait'),
      makeGame('land-1', 'strategy', 'landscape'),
      makeGame('land-2', 'casual', 'landscape'),
      makeGame('land-3', 'shooter', 'landscape'),
      makeGame('land-4', 'racing', 'landscape'),
      makeGame('land-5', 'platformer', 'landscape'),
      makeGame('land-6', 'casual', 'landscape'),
      makeGame('land-7', 'strategy', 'landscape'),
      makeGame('land-8', 'shooter', 'landscape'),
      makeGame('land-9', 'racing', 'landscape'),
    ];
    const community: GameCard[] = [
      makeGame('community-starfall-moba', 'strategy', 'landscape', 'community'),
      makeGame('community-tennis-go-wild', 'casual', 'landscape', 'community'),
      makeGame('community-little-prince', 'story', 'landscape', 'community'),
      makeGame('community-turbo-kart', 'racing', 'landscape', 'community'),
      makeGame('community-mist-locked-mountain-gate', 'shooter', 'landscape', 'community'),
    ];

    const enWeek0 = selectHomeSpotlightGames(bundled, community, 'en', { count: 8, rotationSlot: 0 });
    const enWeek1 = selectHomeSpotlightGames(bundled, community, 'en', { count: 8, rotationSlot: 1 });
    const zhWeek0 = selectHomeSpotlightGames(bundled, community, 'zh-CN', { count: 8, rotationSlot: 0 });

    expect(enWeek0).toHaveLength(8);
    expect(enWeek0.map(g => g.id)).not.toContain('portrait-hit');
    expect(enWeek0.map(g => g.id)).not.toContain('community-tennis-go-wild');
    expect(enWeek0.map(g => g.id)).not.toContain('community-starfall-moba');
    expect(enWeek0.map(g => g.id)).toContain('community-little-prince');
    // Official bundled picks carry `cover.webp` for direct card rendering.
    expect(enWeek0.find(g => g.id === 'land-1')?.cover).toBe('cover.webp');
    // Weekly rotation changes the spotlight order.
    expect(enWeek0.map(g => g.id)).not.toEqual(enWeek1.map(g => g.id));
    // ZH locale allows zh-CN-only covers while still excluding low-visual covers.
    expect(zhWeek0.map(g => g.id)).not.toContain('community-tennis-go-wild');
    expect(zhWeek0.map(g => g.id)).toContain('community-starfall-moba');
  });
});

describe('selectHomeSpotlightImages', () => {
  it('filters narrow tall crops, balances both collections 1:1, and rotates weekly', () => {
    const gpt: (SpotlightImageCandidate & { src: string })[] = [
      { id: 'gi-tall', aspectRatio: 0.56, category: 'fashion', src: 'gpt' },
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `gi-${i}`, aspectRatio: 1.33, category: `cat-${i % 3}`, src: 'gpt',
      })),
    ];
    const nano: (SpotlightImageCandidate & { src: string })[] = [
      { id: 'nb-tall', aspectRatio: 0.55, category: 'fashion', src: 'nano' },
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `nb-${i}`, aspectRatio: 1.0, category: `cat-${i % 3}`, src: 'nano',
      })),
    ];

    const week0 = selectHomeSpotlightImages(gpt, nano, { count: 8, rotationSlot: 0 });
    const week1 = selectHomeSpotlightImages(gpt, nano, { count: 8, rotationSlot: 1 });

    expect(week0).toHaveLength(8);
    expect(week0.map(x => x.id)).not.toContain('gi-tall');
    expect(week0.map(x => x.id)).not.toContain('nb-tall');
    expect(week0.map(x => x.src)).toEqual(['gpt', 'nano', 'gpt', 'nano', 'gpt', 'nano', 'gpt', 'nano']);
    expect(week0.map(x => x.id)).not.toEqual(week1.map(x => x.id));
  });
});

describe('selectHomeSpotlightVideos', () => {
  it('weaves Seedance 2.6, HappyWan, and Seedance 2.5 widescreen playable clips and rotates weekly', () => {
    const makePool = (prefix: string): (SpotlightVideoCandidate & { hub: string })[] => [
      { id: `${prefix}-novideo`, aspectRatio: 1.78, poster: '/p.webp', video: '', category: 'vfx', hub: prefix },
      { id: `${prefix}-tall`, aspectRatio: 0.56, poster: '/p.webp', video: '/v.mp4', category: 'vfx', hub: prefix },
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `${prefix}-${i}`,
        aspectRatio: 1.78,
        poster: `/${prefix}-${i}.webp`,
        video: `/${prefix}-${i}.mp4`,
        category: `cat-${i % 3}`,
        hub: prefix,
      })),
    ];

    const pools = {
      'seedance-2-6': makePool('sd26'),
      happywan: makePool('hw'),
      'seedance-2-5': makePool('sd25'),
    };

    const week0 = selectHomeSpotlightVideos(pools, { count: 8, rotationSlot: 0 });
    const week1 = selectHomeSpotlightVideos(pools, { count: 8, rotationSlot: 1 });

    expect(week0).toHaveLength(8);
    expect(week0.map(x => x.hub)).toEqual(['sd26', 'hw', 'sd25', 'sd26', 'hw', 'sd25', 'sd26', 'hw']);
    expect(week0.every(x => x.aspectRatio >= 0.9 && Boolean(x.video))).toBe(true);
    expect(week0.map(x => x.id)).not.toEqual(week1.map(x => x.id));
  });
});
