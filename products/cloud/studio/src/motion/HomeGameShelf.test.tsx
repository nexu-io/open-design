// @vitest-environment jsdom
import { act, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameCard } from '../../../shared/game-contract';
import { I18nProvider } from '../i18n/I18n';
import {
  buildHomeGameCategories,
  buildHomeGameTags,
  HomeGameShelf,
  resolveGameGenreId,
  sortHomeGames,
} from './HomeGameShelf';
import { gameApi } from './game/gameCatalog';
import * as tracking from './trackingV2';
import type { ExploreViewState } from './exploreViewState';

function makeGame(overrides: Partial<GameCard> & { id: string; title: string }): GameCard {
  return {
    description: 'Playable game template',
    genre: 'casual',
    style: null,
    setting: null,
    multiplayer: false,
    maxPlayers: 1,
    orientation: 'landscape',
    status: 'published',
    cover: `/covers/${overrides.id}.webp`,
    playUrl: `/games/${overrides.id}/index.html`,
    plays: 0,
    likes: 0,
    dislikes: 0,
    reaction: 0,
    favorite: false,
    source: 'template',
    remixOf: null,
    controls: 'Tap to play',
    createdAt: '2026-11-10T00:00:00.000Z',
    updatedAt: '2026-11-10T00:00:00.000Z',
    ...overrides,
  };
}

describe('HomeGameShelf helpers', () => {
  it('resolves fine-grained genreId when registered and falls back to legacy genre', () => {
    expect(resolveGameGenreId({ genre: 'casual', genreId: 'puzzle' })).toBe('puzzle');
    expect(resolveGameGenreId({ genre: 'casual', genreId: 'simulation' })).toBe('simulation');
    expect(resolveGameGenreId({ genre: 'racing', genreId: 'unknown-genre' })).toBe('racing');
    expect(resolveGameGenreId({ genre: 'shooter' })).toBe('shooter');
  });

  it('ranks hot official templates ahead of ordinary community games', () => {
    const communityLow = makeGame({
      id: 'community-obscure',
      title: 'Obscure Community',
      source: 'community',
      genre: 'racing',
      external: { url: 'https://example.com/a', author: '@a', postUrl: 'https://x.com/a', model: 'Opus', embeddable: false },
    });
    const templateHot = makeGame({
      id: 'hot-puzzle-hit',
      title: 'Hot Puzzle Hit',
      genre: 'casual',
      genreId: 'puzzle',
      badges: ['hot'],
      tags: ['TOP赚钱'],
    });
    const templateTopEarn = makeGame({
      id: 'top-earn-sim',
      title: 'Top Earn Sim',
      genre: 'casual',
      genreId: 'simulation',
      tags: ['TOP赚钱'],
    });
    const templateRegular = makeGame({
      id: 'regular-arcade',
      title: 'Regular Arcade',
      genre: 'casual',
      genreId: 'arcade',
    });

    const { ordered, hotBadgeIds } = sortHomeGames(
      [communityLow, templateRegular, templateTopEarn, templateHot],
      'cn',
    );
    expect(hotBadgeIds.has('hot-puzzle-hit')).toBe(true);
    expect(hotBadgeIds.size).toBeLessThanOrEqual(4);
    expect(ordered[0].id).toBe('hot-puzzle-hit');
    expect(ordered.findIndex(item => item.id === 'top-earn-sim')).toBeLessThan(
      ordered.findIndex(item => item.id === 'community-obscure'),
    );
  });

  it('demotes low-visual community covers such as community-tennis-go-wild out of the top fold', () => {
    const pong = makeGame({
      id: 'community-tennis-go-wild',
      title: 'Tennis (Go Wild)',
      source: 'community',
      genre: 'casual',
      external: { url: 'https://example.com/pong', author: '@pong', postUrl: 'https://x.com/pong', model: 'Fable', embeddable: true },
    });
    const templateHot = makeGame({
      id: 'hot-puzzle-hit',
      title: 'Hot Puzzle Hit',
      genre: 'casual',
      genreId: 'puzzle',
      badges: ['hot'],
      tags: ['TOP赚钱'],
    });
    const templateRegular = makeGame({
      id: 'regular-arcade',
      title: 'Regular Arcade',
      genre: 'casual',
      genreId: 'arcade',
    });

    const { ordered, hotBadgeIds } = sortHomeGames([pong, templateRegular, templateHot], 'global', 'en');
    expect(hotBadgeIds.has('community-tennis-go-wild')).toBe(false);
    expect(ordered.at(-1)?.id).toBe('community-tennis-go-wild');
  });

  it('builds informative localized tags without showing noisy Community or repetitive Hot badges', () => {
    const t = (key: string) => key;
    const hotBadgeIds = new Set(['puzzle-template']);
    const template = makeGame({
      id: 'puzzle-template',
      title: 'Screw Master',
      genre: 'casual',
      genreId: 'puzzle',
      tagIds: ['genre-puzzle', 'mechanic-screw-puzzle'],
      badges: ['hot'],
    });
    const zhTags = buildHomeGameTags(template, 'zh-CN', hotBadgeIds, t);
    expect(zhTags.map(tag => tag.label)).toEqual(['热门', '益智解谜', '物理拆螺丝']);
    expect(zhTags[0].tone).toBe('hot');

    const nonHeadliner = buildHomeGameTags(template, 'zh-CN', new Set(), t);
    expect(nonHeadliner.map(tag => tag.label)).toEqual(['益智解谜', '物理拆螺丝']);

    const community = makeGame({
      id: 'community-kart',
      title: 'Turbo Kart',
      source: 'community',
      genre: 'racing',
      style: '3d',
      external: { url: 'https://example.com/kart', author: '@kart', postUrl: 'https://x.com/kart', model: 'Opus', embeddable: true },
    });
    const communityTags = buildHomeGameTags(community, 'zh-CN', new Set(), t);
    expect(communityTags.map(tag => tag.label)).toEqual(['竞速', '3D']);
    expect(communityTags.some(tag => tag.label === '社区' || tag.label === 'Community')).toBe(false);
  });

  it('builds categories with All and fine-grained genres sorted by volume without a redundant Hot tab', () => {
    const t = (key: string) => key;
    const games = [
      makeGame({ id: 'a', title: 'A', genre: 'casual', genreId: 'puzzle' }),
      makeGame({ id: 'b', title: 'B', genre: 'casual', genreId: 'puzzle' }),
      makeGame({ id: 'c', title: 'C', genre: 'casual', genreId: 'simulation' }),
    ];
    const categories = buildHomeGameCategories(games, 'zh-CN', t);
    expect(categories).toEqual([
      ['all', 'All'],
      ['puzzle', '益智解谜'],
      ['simulation', '模拟经营'],
    ]);
  });
});

describe('HomeGameShelf component', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    if (typeof globalThis.ResizeObserver === 'undefined') {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await act(async () => root.unmount());
    container.remove();
  });

  it('opens the full game library once from the shelf header with the original tracking event', async () => {
    const games = Array.from({ length: 10 }, (_, index) => makeGame({ id: 'game-' + index, title: 'Game ' + index }));
    vi.spyOn(gameApi, 'catalog').mockResolvedValue({ games, available: true });
    const track = vi.spyOn(tracking, 'trackV2ElementClicked').mockReturnValue('disabled');
    const openAll = vi.fn();
    await act(async () => root.render(<I18nProvider initialLocale="en">
      <HomeGameShelf onOpenGame={vi.fn()} onOpenAll={openAll} leaderboardConfig={null} />
    </I18nProvider>));
    expect(container.querySelectorAll('.om-home-game-card')).toHaveLength(8);
    const viewAll = container.querySelector<HTMLButtonElement>('header button')!;
    expect(viewAll.textContent).toBe('View all');
    expect([...container.querySelectorAll('button')].filter(button => button.textContent === 'View all')).toEqual([viewAll]);
    await act(async () => viewAll.click());
    expect(openAll).toHaveBeenCalledOnce();
    expect(track).toHaveBeenCalledExactlyOnceWith({
      page: 'explore', area: 'game_gallery', element: 'cta_secondary', option_value: 'all_templates',
    }, { studio: 'game' });
  });

  it('filters by fine-grained categories and updates the hover play cue position with mouse movement', async () => {
    const games = [
      makeGame({
        id: 'hot-puzzle-1',
        title: 'Hot Screw Puzzle',
        genre: 'casual',
        genreId: 'puzzle',
        tagIds: ['genre-puzzle', 'mechanic-screw-puzzle'],
        badges: ['hot'],
      }),
      makeGame({
        id: 'sim-cafe-1',
        title: 'Cafe Tycoon',
        genre: 'casual',
        genreId: 'simulation',
        tagIds: ['genre-simulation', 'mechanic-simulation'],
      }),
    ];
    vi.spyOn(gameApi, 'catalog').mockResolvedValue({ games, available: true });

    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <HomeGameShelf onOpenGame={vi.fn()} onOpenAll={vi.fn()} />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    const pills = [...container.querySelectorAll<HTMLButtonElement>('.om-filter-pill')];
    expect(pills[0]?.textContent).toMatch(/^All\d+$/);
    expect(pills[0]?.querySelector('.om-filter-pill-count')?.getAttribute('aria-hidden')).toBe('true');
    expect(pills.map(pill => pill.textContent)).not.toContain('Hot');
    expect(pills.map(pill => pill.textContent)).toContain('Puzzle');
    expect(pills.map(pill => pill.textContent)).toContain('Simulation');

    // No card should render the noisy Community tag.
    const badges = [...container.querySelectorAll('.om-badge')].map(node => node.textContent);
    expect(badges).not.toContain('Community');

    // Clicking Puzzle narrows the shelf to Puzzle games.
    const puzzlePill = pills.find(pill => pill.textContent === 'Puzzle')!;
    await act(async () => puzzlePill.click());
    const cards = container.querySelectorAll('.om-home-game-card');
    expect(cards.length).toBeGreaterThanOrEqual(1);
    expect(cards[0].querySelector('.om-gallery-card-caption strong')?.textContent).toBe('Hot Screw Puzzle');

    // Mouse hover and movement over the cover updates the floating green Play now cue.
    const card = cards[0] as HTMLElement;
    const cover = card.querySelector<HTMLButtonElement>('.om-gallery-cover')!;
    const cue = card.querySelector<HTMLSpanElement>('.om-home-game-play-cue')!;
    expect(cue.textContent).toContain('Play now');

    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 200,
      right: 400,
      bottom: 380,
      width: 300,
      height: 180,
      x: 100,
      y: 200,
      toJSON: () => ({}),
    });

    await act(async () => {
      cover.dispatchEvent(new PointerEvent('pointerover', {
        bubbles: true,
        pointerType: 'mouse',
        clientX: 140,
        clientY: 250,
      }));
      cover.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true,
        pointerType: 'mouse',
        clientX: 160,
        clientY: 270,
      }));
    });
    expect(cue.style.translate).toBe('72px 82px');
    expect(cue.hasAttribute('data-following')).toBe(true);
  });

  it('persists selected genre in viewStateRef across unmount and remount, falling back to All if absent', async () => {
    const games = [
      makeGame({
        id: 'shooter-1',
        title: 'Neon Starfighter',
        genre: 'shooter',
        genreId: 'shooter',
        tagIds: ['genre-shooter'],
      }),
      makeGame({
        id: 'sim-1',
        title: 'Cafe Tycoon',
        genre: 'casual',
        genreId: 'simulation',
        tagIds: ['genre-simulation'],
      }),
    ];
    const catalogSpy = vi.spyOn(gameApi, 'catalog').mockResolvedValue({ games, available: true });
    const viewStateRef: RefObject<ExploreViewState> = { current: {} };

    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <HomeGameShelf viewStateRef={viewStateRef} onOpenGame={vi.fn()} onOpenAll={vi.fn()} />
        </I18nProvider>,
      );
    });
    await act(async () => { await Promise.resolve(); });

    const shooterPill = [...container.querySelectorAll<HTMLButtonElement>('.om-filter-pill')]
      .find(pill => pill.textContent === 'Shooter')!;
    expect(shooterPill).toBeTruthy();
    await act(async () => shooterPill.click());
    expect(viewStateRef.current.gameCategory).toBe('shooter');
    expect(shooterPill.getAttribute('aria-pressed')).toBe('true');

    await act(async () => root.unmount());
    root = createRoot(container);

    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <HomeGameShelf viewStateRef={viewStateRef} onOpenGame={vi.fn()} onOpenAll={vi.fn()} />
        </I18nProvider>,
      );
    });
    await act(async () => { await Promise.resolve(); });

    const restoredPill = [...container.querySelectorAll<HTMLButtonElement>('.om-filter-pill')]
      .find(pill => pill.textContent === 'Shooter')!;
    expect(restoredPill.getAttribute('aria-pressed')).toBe('true');
    const restoredTitles = [...container.querySelectorAll('.om-home-game-card .om-gallery-card-caption strong')]
      .map(node => node.textContent);
    expect(restoredTitles).toContain('Neon Starfighter');
    expect(restoredTitles).not.toContain('Cafe Tycoon');

    // If a saved genre is absent from the newly loaded catalog, fall back to All cleanly.
    viewStateRef.current.gameCategory = 'nonexistent-genre';
    catalogSpy.mockResolvedValue({ games: [games[1]], available: true });
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <HomeGameShelf viewStateRef={viewStateRef} onOpenGame={vi.fn()} onOpenAll={vi.fn()} />
        </I18nProvider>,
      );
    });
    await act(async () => { await Promise.resolve(); });

    const allPill = container.querySelector<HTMLButtonElement>('.om-filter-pill')!;
    expect(allPill.getAttribute('aria-pressed')).toBe('true');
  });
});
