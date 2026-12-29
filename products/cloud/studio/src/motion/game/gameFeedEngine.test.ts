// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { gameApi } from './gameCatalog';
import * as gameCatalogRuntime from './gameCatalogRuntime';
import { initialLocalFeedTemplates } from './starterBundledGames';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { CURATED_TOP_EARNING_ORDER, type GameCard, type GameGenre } from '../../../../shared/game-contract';
import {
  buildRoundFeedSeed,
  computeSeededLikeBaseline,
  formatFeedLikeCount,
  indexGameFeedPool,
  mergeCatalogIntoPool,
  seedXoshiro128ss,
  selectRandomGameFeed,
  useGameFeedController,
  type GameFeedController,
} from './gameFeedEngine';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeGame(
  id: string,
  overrides: Partial<GameCard> = {},
): GameCard {
  return {
    id,
    title: `Game ${id}`,
    description: `Description for ${id}`,
    genre: 'casual',
    style: 'pixel',
    setting: 'retro',
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'portrait',
    status: 'published',
    cover: `/api/games/${id}/play/cover.png`,
    playUrl: `/api/games/${id}/play/index.html`,
    plays: 10,
    likes: 2,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: 'Tap to play',
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('gameFeedEngine', () => {
  it('merges the live catalog and filters non-embeddable games and unready drafts', () => {
    const live = [
      makeGame('zuma-marble', { tags: ['TOP赚钱'], cover: '/api/games/zuma-marble/play/cover.png' }),
      makeGame('draft-game', { source: 'mine', status: 'draft' }),
      makeGame('ready-mine', { source: 'mine', status: 'ready' }),
    ];
    const bundled = [
      makeGame('zuma-marble', { cover: '/bundled/fallback.webp' }),
      makeGame('brick-breaker', { genre: 'shooter', orientation: 'landscape' }),
    ];
    const community = [
      makeGame('community-open', {
        source: 'community',
        cover: '/comm/open.jpg',
        external: {
          url: 'https://example.com/game',
          author: '@creator',
          postUrl: 'https://x.com/creator/1',
          model: 'Test',
          embeddable: true,
        },
      }),
      makeGame('community-blocked', {
        source: 'community',
        external: {
          url: 'https://claude.ai/artifact/blocked',
          author: '@blocked',
          postUrl: 'https://x.com/blocked/1',
          model: 'Test',
          embeddable: false,
        },
      }),
    ];

    const merged = mergeCatalogIntoPool(live, bundled, community);
    expect(merged.map(g => g.id)).toEqual([
      'zuma-marble',
      'ready-mine',
      'brick-breaker',
      'community-open',
    ]);

    const pool = indexGameFeedPool(merged);
    expect(pool.totalCount).toBe(4);
    expect(pool.byId.get('zuma-marble')?.isTopEarning).toBe(true);
    expect(pool.byId.get('zuma-marble')?.featured).toBe(true);
  });

  it('produces deterministic sequences for the same seed and distinct sequences across rounds/salts', () => {
    const genres: GameGenre[] = ['casual', 'shooter', 'platformer', 'racing', 'story', 'horror'];
    const games = Array.from({ length: 30 }, (_, idx) =>
      makeGame(`g-${idx}`, {
        genre: genres[idx % genres.length],
        orientation: idx % 3 === 0 ? 'landscape' : 'portrait',
        style: idx % 2 === 0 ? 'pixel' : '3d',
      }),
    );
    const pool = indexGameFeedPool(games);

    const rngA = seedXoshiro128ss('visitor-seed-alpha:1');
    const rngB = seedXoshiro128ss('visitor-seed-alpha:1');
    expect([rngA(), rngA(), rngA()]).toEqual([rngB(), rngB(), rngB()]);

    const first = selectRandomGameFeed(pool, {
      limit: 12,
      seed: buildRoundFeedSeed('visitor-seed-alpha', 1),
    });
    const firstRepeat = selectRandomGameFeed(pool, {
      limit: 12,
      seed: buildRoundFeedSeed('visitor-seed-alpha', 1),
    });
    const nextRound = selectRandomGameFeed(pool, {
      limit: 12,
      seed: buildRoundFeedSeed('visitor-seed-alpha', 2),
    });
    const reverseDeck = selectRandomGameFeed(pool, {
      limit: 12,
      seed: buildRoundFeedSeed('visitor-seed-alpha', 1, 'prev'),
    });

    expect(first.items.map(g => g.id)).toEqual(firstRepeat.items.map(g => g.id));
    expect(nextRound.items.map(g => g.id)).not.toEqual(first.items.map(g => g.id));
    expect(reverseDeck.items.map(g => g.id)).not.toEqual(first.items.map(g => g.id));
  });

  it('avoids consecutive duplicate genres and avoids repeating currentId on cycle wrap-around', () => {
    const genres: GameGenre[] = ['casual', 'shooter', 'platformer', 'racing'];
    const games = Array.from({ length: 24 }, (_, idx) =>
      makeGame(`anti-${idx}`, {
        genre: genres[idx % genres.length],
        orientation: idx % 2 === 0 ? 'portrait' : 'landscape',
      }),
    );
    const pool = indexGameFeedPool(games);

    const result = selectRandomGameFeed(pool, {
      limit: 16,
      seed: 'anti-clump-seed:1',
    });
    for (let i = 1; i < result.items.length; i++) {
      expect(result.items[i].genre).not.toBe(result.items[i - 1].genre);
    }

    // When all items have been seen, cycled=true and currentId is not first.
    const allIds = games.map(g => g.id);
    const wrapped = selectRandomGameFeed(pool, {
      limit: 6,
      seed: 'anti-clump-seed:2',
      excludeIds: allIds,
      currentId: 'anti-5',
    });
    expect(wrapped.cycled).toBe(true);
    expect(wrapped.items.length).toBeGreaterThan(0);
    expect(wrapped.items[0].id).not.toBe('anti-5');
  });

  it('down-ranks disliked games behind neutral candidates', () => {
    const games = [
      makeGame('disliked-1', { genre: 'casual' }),
      makeGame('neutral-1', { genre: 'shooter' }),
      makeGame('neutral-2', { genre: 'platformer' }),
      makeGame('neutral-3', { genre: 'racing' }),
      makeGame('neutral-4', { genre: 'story' }),
    ];
    const pool = indexGameFeedPool(games);
    const res = selectRandomGameFeed(pool, {
      limit: 4,
      seed: 'dislike-test-seed:1',
      reactions: { 'disliked-1': 'dislike' },
    });
    expect(res.items.slice(0, 3).map(g => g.id)).not.toContain('disliked-1');
  });

  it('computes deterministic tiered like baselines and formats sub-10K counts with exact +1 steps', () => {
    const topId = CURATED_TOP_EARNING_ORDER[0] ?? 'top-curated-0';
    const topGame = makeGame(topId, { plays: 0, likes: 0 });
    const communityGame = makeGame('community-viral', { source: 'community', plays: 0, likes: 0 });
    const templateGame = makeGame('plain-template', { source: 'template', plays: 0, likes: 0 });
    const myGame = makeGame('my-creation', { source: 'mine', plays: 0, likes: 0 });

    const topA = computeSeededLikeBaseline(topGame);
    const topB = computeSeededLikeBaseline(topGame);
    expect(topA).toBe(topB);
    expect(topA).toBeGreaterThanOrEqual(1850);
    expect(computeSeededLikeBaseline(communityGame)).toBeGreaterThanOrEqual(1150);
    expect(computeSeededLikeBaseline(templateGame)).toBeGreaterThanOrEqual(186);
    expect(computeSeededLikeBaseline(myGame)).toBeGreaterThanOrEqual(68);
    expect(topA).toBeGreaterThan(computeSeededLikeBaseline(myGame));

    expect(formatFeedLikeCount(2418, 'en')).toBe('2,418');
    expect(formatFeedLikeCount(2419, 'en')).toBe('2,419');
    expect(formatFeedLikeCount(12400, 'en')).toBe('12.4K');
  });

  it('exposes pre-indexed nextGame and previousGame for zero-latency warm switching', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    let controller: GameFeedController | null = null;

    function Probe() {
      controller = useGameFeedController({ enabled: false, currentGameId: null });
      return null;
    }

    try {
      await act(async () => {
        root.render(createElement(Probe));
      });
      const seedGame = controller!.poolIndex.items[0]!.game;
      await act(async () => {
        controller!.syncExternalGame(seedGame);
      });
      expect(controller!.nextGame).not.toBeNull();
      expect(controller!.nextGame?.id).not.toBe(seedGame.id);
      expect(controller!.nextGames).toHaveLength(2);
      expect(controller!.nextGames[0]?.id).toBe(controller!.nextGame?.id);
      expect(controller!.nextGames[1]?.id).not.toBe(controller!.nextGames[0]?.id);
      expect(controller!.nextGames[1]?.id).not.toBe(seedGame.id);
      // At index 0, Previous is disabled and does not invent random history.
      expect(controller!.previousGame).toBeNull();
      expect(controller!.canGoPrevious).toBe(false);
      let blockedPrev: GameCard | null = seedGame;
      await act(async () => {
        blockedPrev = controller!.goPrevious();
      });
      expect(blockedPrev).toBeNull();

      // Advance 3 games (pseudo-random tail), walk back 3 (deterministic), then forward 4 (3 deterministic + 1 new random).
      const g1Expected = controller!.nextGame!.id;
      let g1: GameCard | null = null;
      let g2: GameCard | null = null;
      let g3: GameCard | null = null;
      await act(async () => {
        g1 = controller!.goNext();
      });
      expect(g1!.id).toBe(g1Expected);
      expect(controller!.previousGame?.id).toBe(seedGame.id);
      expect(controller!.canGoPrevious).toBe(true);
      expect(controller!.nextGame?.id).not.toBe(g1Expected);

      await act(async () => {
        g2 = controller!.goNext();
        g3 = controller!.goNext();
      });
      expect(new Set([seedGame.id, g1!.id, g2!.id, g3!.id]).size).toBe(4);

      let back2: GameCard | null = null;
      let back1: GameCard | null = null;
      let back0: GameCard | null = null;
      let backBlocked: GameCard | null = seedGame;
      await act(async () => {
        back2 = controller!.goPrevious();
        back1 = controller!.goPrevious();
        back0 = controller!.goPrevious();
        backBlocked = controller!.goPrevious();
      });
      expect(back2!.id).toBe(g2!.id);
      expect(back1!.id).toBe(g1!.id);
      expect(back0!.id).toBe(seedGame.id);
      expect(backBlocked).toBeNull();
      expect(controller!.canGoPrevious).toBe(false);
      expect(controller!.previousGame).toBeNull();

      let fwd1: GameCard | null = null;
      let fwd2: GameCard | null = null;
      let fwd3: GameCard | null = null;
      let fwd4: GameCard | null = null;
      await act(async () => {
        fwd1 = controller!.goNext();
        fwd2 = controller!.goNext();
        fwd3 = controller!.goNext();
        fwd4 = controller!.goNext();
      });
      expect(fwd1!.id).toBe(g1!.id);
      expect(fwd2!.id).toBe(g2!.id);
      expect(fwd3!.id).toBe(g3!.id);
      expect(new Set([seedGame.id, g1!.id, g2!.id, g3!.id]).has(fwd4!.id)).toBe(false);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it('coalesces intent and click into one server pick, then buffers upcoming games without the full catalog', async () => {
    setCachedCloudDisklessMode(true);
    const catalog = vi.spyOn(gameApi, 'catalog');
    const first = makeGame('first-pick');
    const second = makeGame('second-pick');
    const picks = vi.spyOn(gameApi, 'randomTrial').mockImplementation(async request => ({
      items: request.limit === 1 ? [first] : [second], totalAvailable: 500, cycled: false,
    }));
    const root = createRoot(document.createElement('div'));
    let controller: GameFeedController;
    function Probe() {
      controller = useGameFeedController({ enabled: true, currentGameId: null });
      return null;
    }
    try {
      await act(async () => { root.render(createElement(Probe)); });
      expect(picks).not.toHaveBeenCalled();
      await act(async () => {
        const intent = controller.preparePool();
        expect((await controller.pickSurpriseGame())?.id).toBe(first.id);
        await intent;
      });
      expect(picks.mock.calls.map(([request]) => request.limit)).toEqual([1, 6]);
      expect(picks.mock.calls[1][0].excludeIds).toContain(first.id);
      expect(controller!.totalPoolCount).toBe(500);
      await act(async () => { expect(controller.goNext()?.id).toBe(second.id); });
      await act(async () => { expect(controller.goPrevious()?.id).toBe(first.id); });
      expect(catalog).not.toHaveBeenCalled();
    } finally {
      await act(async () => { root.unmount(); });
      picks.mockRestore();
      catalog.mockRestore();
      setCachedCloudDisklessMode(null);
    }
  });

  it('seeds forward lookahead on landing when enabled and dispatches warm preview-url prewarm requests', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ url: null, games: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    let controller: GameFeedController | null = null;

    function Probe() {
      controller = useGameFeedController({ enabled: true, currentGameId: null });
      return null;
    }

    try {
      await act(async () => {
        root.render(createElement(Probe));
        await Promise.resolve();
      });

      expect(controller!.nextGames).toHaveLength(2);
      await act(async () => {
        vi.advanceTimersByTime(1300);
        await Promise.resolve();
      });
      const warmUrls = fetchMock.mock.calls
        .map(args => String(args[0]))
        .filter(url => url.includes('preview-url?warm=1'));
      expect(warmUrls.length).toBeGreaterThanOrEqual(1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it('preserves initial starter templates when loadBundledGames rejects in non-cloud mode', async () => {
    setCachedCloudDisklessMode(false);
    const catalog = vi.spyOn(gameApi, 'catalog').mockRejectedValue(new Error('offline'));
    const loadBundled = vi.spyOn(gameCatalogRuntime, 'loadBundledGames').mockRejectedValue(new Error('chunk failed'));
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    let controller: GameFeedController | null = null;

    function Probe() {
      controller = useGameFeedController({ enabled: true, currentGameId: null });
      return null;
    }

    try {
      await act(async () => {
        root.render(createElement(Probe));
        await Promise.resolve();
        await Promise.resolve();
      });
      await act(async () => {
        await controller!.preparePool();
      });
      const poolIds = new Set(controller!.poolIndex.items.map(item => item.game.id));
      for (const starter of initialLocalFeedTemplates) {
        expect(poolIds.has(starter.id)).toBe(true);
      }
      expect(controller!.totalPoolCount).toBeGreaterThanOrEqual(initialLocalFeedTemplates.length);
    } finally {
      await act(async () => { root.unmount(); });
      container.remove();
      catalog.mockRestore();
      loadBundled.mockRestore();
      setCachedCloudDisklessMode(null);
    }
  });
});
