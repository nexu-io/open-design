// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import rawExternalFeed from '../../../../shared/external-playable-games.json';
import type { GameCard } from '../../../../shared/game-contract';
import { validProperties } from '../../../../tracking/core';
import { studioEvents } from '../../../../tracking/events';
import { loadReportingTransport } from '../reporting';
import { trackMotion } from '../tracking';
import {
  getExternalPlayableGamesSnapshot,
  parseExternalPlayableCatalog,
  resetExternalCoverOriginHealthForTest,
  seedExternalPlayableCatalogForTest,
} from './externalPlayableGames';
import { bundledGames, communityGames, isMarketGame } from './gameCatalog';
import { formatMetric, GameLeaderboards, type OpportunitySelection } from './GameLeaderboards';
import { bundledMarketTrendsSnapshot } from './gameMarketTrends';
import {
  seedLiveMarketTrendsSnapshotForTest,
  seedProductTrendBoardCatalogForTest,
  type ProductTrendBoardCatalog,
} from './gameTrendBoard';

vi.mock('../tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../../i18n/I18n', () => ({
  useI18n: () => ({
    t: (text: string, values?: Record<string, string | number>) =>
      values
        ? text.replace(/\{(\w+)\}/g, (match, key) => (key in values ? String(values[key]) : match))
        : text,
    locale: 'en',
  }),
}));

const parsedExternalFeed = parseExternalPlayableCatalog(rawExternalFeed)!;
const observed = new Map<Element, (ratio: number) => void>();
let hidden = false;
const packets = () => vi.mocked(trackMotion).mock.calls.map(([event, properties]) => ({ event, properties: properties as Record<string, unknown> }));
const boardViews = () => packets().filter(row => row.event === 'surface_view' && row.properties.element === 'leaderboard');
const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const header = (id: string) => document.querySelector(`[data-leaderboard-id="${id}"]`)!;
const intersect = (id: string, ratio: number) => act(() => { observed.get(header(id))!(ratio); });
const boardChip = (id: string) => document.querySelector<HTMLButtonElement>(`[data-board-chip="${id}"]`)!;
const chipOrder = () => [...document.querySelectorAll('[data-board-chip]')].map(node => node.getAttribute('data-board-chip'));
const columnOrder = () => [...document.querySelectorAll('.om-game-boards-scroll > [data-board]')].map(node => node.getAttribute('data-board'));
const SPREAD_ROWS = 10;

const sampleTrendCatalog: ProductTrendBoardCatalog = {
  schemaVersion: 1,
  generatedAt: '2026-12-03T04:00:00.000Z',
  snapshotDate: '2026-12-03',
  surface: 'trend_board',
  totalPublished: 2,
  items: [
    {
      canonicalId: 'wordjamscrewpuzzle',
      title: 'Word Jam - Screw Puzzle',
      tier: 'S',
      ageRating: 'all',
      trendScore7d: 79.3,
      trendScore1d: 66.3,
      rankDelta7d: 16,
      isNewEntry: false,
      pinnedRank: null,
      primaryPlatform: 'google-play-gb',
      platforms: ['google-play-gb', 'ios-us'],
      regions: ['us-eu'],
      embedPlayable: false,
      iconUrl: 'https://releases.open-design.ai/open-game/feeds/covers/tb-screw.jpg',
      trendReason: '7日飙升 +16名 · 2平台共振',
      tags: {
        genre: ['screw-puzzle'],
        mechanic: ['screw-pull'],
        monetization: ['iaa'],
        build_complexity: ['light'],
        art_style: ['cute-2d'],
        view_control: ['portrait-onehand'],
      },
    },
    {
      canonicalId: 'arrowpuzzle',
      title: 'Arrow Puzzle',
      tier: 'A',
      ageRating: 'all',
      trendScore7d: 62.5,
      trendScore1d: 51.0,
      rankDelta7d: -3,
      isNewEntry: false,
      pinnedRank: null,
      primaryPlatform: 'playgama',
      platforms: ['playgama'],
      regions: ['global-h5'],
      embedPlayable: false,
      iconUrl: 'https://releases.open-design.ai/open-game/feeds/covers/tb-arrow.jpg',
      trendReason: '',
      tags: {
        genre: ['parking-sort'],
        monetization: ['iaa'],
        build_complexity: ['light'],
      },
    },
  ],
};

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const openedGames: GameCard[] = [];
const openedOrigins: Array<{ id: string; data: string } | undefined> = [];
const remixedGames: GameCard[] = [];
const createdOpportunities: OpportunitySelection[] = [];

const getGames = () => [...communityGames, ...bundledGames].filter(isMarketGame);

async function renderBoards(props: Partial<Parameters<typeof GameLeaderboards>[0]> = {}) {
  await act(async () => root.render(
    <GameLeaderboards
      games={getGames()}
      externalGames={getExternalPlayableGamesSnapshot()}
      getTitle={game => game.title}
      onOpen={(game, origin) => { openedGames.push(game); openedOrigins.push(origin); }}
      onRemix={game => remixedGames.push(game)}
      onCreateFromTrend={opp => createdOpportunities.push(opp)}
      defaultRegion="global"
      {...props}
    />,
  ));
}

beforeEach(async () => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  resetExternalCoverOriginHealthForTest();
  seedExternalPlayableCatalogForTest(parsedExternalFeed);
  seedProductTrendBoardCatalogForTest(null);
  seedLiveMarketTrendsSnapshotForTest(bundledMarketTrendsSnapshot);
  observed.clear();
  hidden = false;
  openedGames.length = 0;
  openedOrigins.length = 0;
  remixedGames.length = 0;
  createdOpportunities.length = 0;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
    observe(target: Element) { observed.set(target, ratio => this.callback([{ target, isIntersecting: ratio > 0, intersectionRatio: ratio }])); }
    disconnect() {}
  });
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.useFakeTimers();
  await loadReportingTransport();
  vi.mocked(trackMotion).mockClear();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  await renderBoards();
});

afterEach(async () => {
  await act(async () => root.render(null));
  container.remove();
  seedExternalPlayableCatalogForTest(null);
  seedProductTrendBoardCatalogForTest(null);
  seedLiveMarketTrendsSnapshotForTest(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('omits the date label for undated games and never echoes a malformed metric', () => {
  const t = (key: string, values?: Record<string, string | number>) => key.replace('{date}', String(values?.date));
  const label = (value: string) => formatMetric({ unit: 'date', value }, 'en', t);
  expect(label('')).toBe('');
  expect(label('not-a-date')).toBe('');
  expect(label('2026-02-30')).toBe('');
  expect(label('1970-01-01T00:00:00Z')).toBe('Added Jan 1');
});

it('lays every board out on one level, blue-ocean second and the market pulse last, without view tabs', async () => {
  expect(packets().filter(row => row.properties.element === 'library')).toHaveLength(1);
  // No second row of view tabs: one row of chips, one row of columns.
  expect(document.querySelector('.om-game-boards [role="tab"]')).toBeNull();
  expect(document.querySelector('[data-view-tab]')).toBeNull();
  expect(document.querySelector('.om-game-board-subtabs')).toBeNull();
  expect(document.querySelector('[data-playable-sort]')).toBeNull();
  // Offline/unseeded trend board: no market pulse column.
  expect(chipOrder()).toEqual(['market_trends', 'opportunities', 'social', 'new', 'h5_playable', 'monetize']);
  expect(columnOrder()).toEqual(chipOrder());
  expect(document.querySelector('.om-game-boards-chips')?.getAttribute('aria-label')).toBe('Jump to a leaderboard');
  expect(boardChip('market_trends').getAttribute('aria-pressed')).toBe('true');
  for (const section of document.querySelectorAll('.om-game-boards-scroll > section.om-game-board')) {
    expect(section.querySelectorAll('.om-game-board-row').length).toBeLessThanOrEqual(SPREAD_ROWS);
  }

  await renderBoards({ defaultRegion: 'cn', trendBoardCatalog: sampleTrendCatalog });
  // Regional ordering promotes WeChat earners right after the blue-ocean column for cn; the market pulse comes last.
  expect(chipOrder()).toEqual(['market_trends', 'opportunities', 'monetize', 'social', 'new', 'h5_playable', 'trend_board']);
  expect(columnOrder()).toEqual(chipOrder());
  expect(boardChip('trend_board').textContent).toBe('Market pulse');
  expect(document.querySelector('[data-board="trend_board"]')?.getAttribute('aria-label')).toBe('Market pulse');
  expect(document.querySelector('[data-board="trend_board"]')?.childElementCount).toBeGreaterThan(0);

  // Jumping to the market pulse and back reports each chip once.
  vi.mocked(trackMotion).mockClear();
  await act(async () => { boardChip('trend_board').click(); });
  expect(boardChip('trend_board').getAttribute('aria-pressed')).toBe('true');
  expect(boardChip('market_trends').getAttribute('aria-pressed')).toBe('false');
  await act(async () => { boardChip('market_trends').click(); });
  expect(packets().filter(row => row.event === 'ui_click')).toEqual([
    { event: 'ui_click', properties: expect.objectContaining({ element: 'collection_tab', leaderboard_id: 'trend_board', leaderboard_data: 'live' }) },
    { event: 'ui_click', properties: expect.objectContaining({ element: 'collection_tab', leaderboard_id: 'market_trends' }) },
  ]);
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties)).toBe(true);
});

it('counts a board only after its header stays at least half visible for one second and pauses when hidden', async () => {
  // Every column header is mounted at once and tracked on its own; nothing counts until a header is actually seen.
  for (const id of chipOrder()) expect(observed.has(header(id!))).toBe(true);
  advance(3000);
  expect(boardViews()).toHaveLength(0);

  intersect('social', 0.49); advance(1500);
  expect(boardViews()).toHaveLength(0);
  intersect('social', 0.5); advance(999);
  expect(boardViews()).toHaveLength(0);
  advance(1);
  expect(boardViews()).toEqual([{ event: 'surface_view', properties: expect.objectContaining({ area: 'game_leaderboard', leaderboard_id: 'social', leaderboard_data: 'live' }) }]);
  intersect('social', 0); intersect('social', 1); advance(2000);
  expect(boardViews()).toHaveLength(1);

  hidden = true;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  intersect('h5_playable', 1); advance(1500);
  expect(boardViews()).toHaveLength(1);
  hidden = false;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  advance(1000);
  expect(boardViews()).toHaveLength(2);
  expect(boardViews()[1]).toEqual({ event: 'surface_view', properties: expect.objectContaining({ leaderboard_id: 'h5_playable', leaderboard_data: 'live' }) });

  // A second visible column counts independently, once.
  intersect('opportunities', 1); advance(1000);
  intersect('opportunities', 0); intersect('opportunities', 1); advance(2000);
  expect(boardViews().map(row => row.properties.leaderboard_id)).toEqual(['social', 'h5_playable', 'opportunities']);
});

it('opens verified external H5 games directly in frame and never exposes Remix on any H5 row', async () => {
  vi.mocked(trackMotion).mockClear();

  const h5Actions = [...document.querySelectorAll<HTMLButtonElement>('[data-board="h5_playable"] .om-game-board-action')];
  expect(h5Actions.length).toBe(Math.min(parsedExternalFeed.games.length, SPREAD_ROWS));
  for (const btn of h5Actions) {
    expect(btn.getAttribute('data-action')).toBe('play');
    expect(btn.textContent).toContain('Play');
  }
  expect(document.querySelector('[data-board="h5_playable"] .om-game-board-action[data-action="remix"]')).toBeNull();

  const playgamaRow = document.querySelector('[data-board="h5_playable"] .om-game-board-row[data-provider="playgama"]')!;
  const actionBtn = playgamaRow.querySelector<HTMLButtonElement>('.om-game-board-action')!;
  await act(async () => actionBtn.click());
  expect(openedGames).toHaveLength(1);
  expect(openedGames[0].external?.embeddable).toBe(true);
  expect(remixedGames).toHaveLength(0);
  const clicks = packets().filter(row => row.event === 'ui_click');
  expect(clicks).toEqual([
    { event: 'ui_click', properties: expect.objectContaining({ area: 'game_leaderboard', element: 'open_game', leaderboard_id: 'h5_playable' }) },
  ]);
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties)).toBe(true);
});

it('reports board chip jumps, game opens, inline Remix, and blue-ocean creation within the tracking contract', async () => {
  const firstRemix = document.querySelectorAll<HTMLButtonElement>('[data-board="market_trends"] .om-game-board-action')[0];
  await act(async () => firstRemix.click());
  expect(remixedGames).toHaveLength(1);

  await act(async () => boardChip('social').click());
  expect(boardChip('social').getAttribute('aria-pressed')).toBe('true');
  expect(boardChip('market_trends').getAttribute('aria-pressed')).toBe('false');
  const secondPlay = document.querySelectorAll<HTMLButtonElement>('[data-board="social"] .om-game-board-main')[1];
  await act(async () => secondPlay.click());
  expect(openedGames).toHaveLength(1);
  expect(openedOrigins[0]).toEqual({ id: 'social', data: 'live' });

  await act(async () => boardChip('opportunities').click());
  const firstOppCta = document.querySelectorAll<HTMLButtonElement>('[data-board="opportunities"] .om-game-board-action')[0];
  await act(async () => firstOppCta.click());
  expect(createdOpportunities).toHaveLength(1);
  expect(createdOpportunities[0].mechanicId).toBe('stone-gacha');
  expect(createdOpportunities[0].prompt).toContain('original');

  const clicks = packets().filter(row => row.event === 'ui_click');
  expect(clicks).toEqual([
    { event: 'ui_click', properties: expect.objectContaining({ element: 'remix_game', leaderboard_id: 'market_trends', position: 1 }) },
    { event: 'ui_click', properties: expect.objectContaining({ element: 'collection_tab', leaderboard_id: 'social' }) },
    { event: 'ui_click', properties: expect.objectContaining({ element: 'open_game', leaderboard_id: 'social', position: 2 }) },
    { event: 'ui_click', properties: expect.objectContaining({ element: 'collection_tab', leaderboard_id: 'opportunities' }) },
    { event: 'ui_click', properties: expect.objectContaining({ element: 'try_prompt', leaderboard_id: 'opportunities', position: 1, filter_value: 'stone-gacha' }) },
  ]);
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties)).toBe(true);
});

it('prevents duplicate Remix/Create triggers on rapid double clicks and avoids dead opportunity CTAs without onCreateFromTrend', async () => {
  const firstRemix = document.querySelectorAll<HTMLButtonElement>('[data-board="market_trends"] .om-game-board-action')[0];
  await act(async () => {
    firstRemix.click();
    firstRemix.click();
  });
  expect(remixedGames).toHaveLength(1);

  const firstOpp = document.querySelectorAll<HTMLButtonElement>('[data-board="opportunities"] .om-game-board-action')[0];
  await act(async () => {
    firstOpp.click();
    firstOpp.click();
  });
  expect(createdOpportunities).toHaveLength(1);

  vi.mocked(trackMotion).mockClear();
  await renderBoards({ onCreateFromTrend: undefined });
  expect(document.querySelector('[data-opportunity="stone-gacha"]')).toBeNull();
  const oppAction = document.querySelector<HTMLButtonElement>('[data-board="opportunities"] .om-game-board-action')!;
  expect(oppAction.textContent).toContain('Play');
  await act(async () => oppAction.click());
  expect(openedGames).toHaveLength(1);
  expect(packets().filter(row => row.event === 'ui_click')).toEqual([
    { event: 'ui_click', properties: expect.objectContaining({ element: 'open_game', leaderboard_id: 'opportunities', position: 1 }) },
  ]);
  for (const row of packets()) expect(validProperties(studioEvents, row.event, row.properties)).toBe(true);
});

it('shows one pointing-hand cue on a visible top-3 CTA and dismisses automatically', () => {
  expect(document.querySelector('.om-game-board-guide-hand')).toBeNull();
  const topAction = document.querySelector('[data-board="market_trends"] .om-game-board-row[data-top] .om-game-board-action')!;
  act(() => { observed.get(topAction)!(1); });
  const hands = document.querySelectorAll('.om-game-board-guide-hand');
  expect(hands).toHaveLength(1);
  expect(hands[0].querySelector('img')?.getAttribute('src')).toBeTruthy();
  const guidedRow = hands[0].closest('.om-game-board-row')!;
  expect(guidedRow.getAttribute('data-top')).toBe('true');
  expect(guidedRow.querySelector('.om-game-board-main')?.nextElementSibling?.contains(topAction)).toBe(true);
  const example = document.querySelector('[data-board="opportunities"] .om-game-board-secondary-action')!;
  const opportunity = example.closest('.om-game-board-row')!;
  const actions = opportunity.querySelector('.om-game-board-main')?.nextElementSibling;
  expect(actions?.classList.contains('om-game-board-action-wrap')).toBe(true);
  expect(actions?.querySelectorAll('button')).toHaveLength(2);
  advance(5000);
  expect(document.querySelector('.om-game-board-guide-hand')).toBeNull();
});

it('loads external H5 covers directly with no-referrer, falls back to the cover proxy, and uses branded placeholder on failure', async () => {
  const externalCards = getExternalPlayableGamesSnapshot();
  expect(externalCards.length).toBeGreaterThanOrEqual(5);
  for (const card of externalCards) {
    expect(card.cover).toMatch(/^\/cloud-api\/games\/external-cover\/ext-/);
  }
  const imgs = [...document.querySelectorAll<HTMLImageElement>('[data-board="h5_playable"] .om-game-board-thumb img')];
  expect(imgs.length).toBe(Math.min(parsedExternalFeed.games.length, SPREAD_ROWS));
  for (const img of imgs) {
    expect(img.getAttribute('src')).toMatch(/^https:\/\/releases\.open-design\.ai\/open-game\/feeds\/covers\//);
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
  }
  expect(imgs[0].getAttribute('loading')).toBe('eager');
  expect(imgs[6]?.getAttribute('loading')).toBe('lazy');

  act(() => {
    imgs[0].dispatchEvent(new Event('error'));
    imgs[1].dispatchEvent(new Event('error'));
    imgs[2].dispatchEvent(new Event('error'));
  });
  for (const img of imgs) {
    expect(img.getAttribute('src')).toMatch(/^\/cloud-api\/games\/external-cover\/ext-/);
  }

  act(() => {
    imgs[0].dispatchEvent(new Event('error'));
    imgs[1].dispatchEvent(new Event('error'));
    imgs[2].dispatchEvent(new Event('error'));
  });
  expect(document.querySelectorAll('[data-board="h5_playable"] .om-game-board-thumb img')).toHaveLength(0);
  expect(document.querySelectorAll('[data-board="h5_playable"] .om-game-board-thumb-placeholder')).toHaveLength(imgs.length);
});

it('keeps region select labels clean and hides custom scores, tier ratings, and small-print clutter', async () => {
  const trigger = document.querySelector<HTMLButtonElement>('.om-game-region-select')!;
  expect(trigger.textContent?.trim()).toBe('All regions');
  expect(trigger.textContent).not.toMatch(/\(\d/);

  await act(async () => trigger.click());
  const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  expect(options.map(option => option.textContent?.trim())).toEqual([
    'All regions',
    'China',
    'United States',
    'Japan & Korea',
    'Global H5',
  ]);
  for (const option of options) {
    expect(option.textContent).not.toMatch(/\(\d/);
  }
  // No confusing heat scores, sample counts, subtitles, or redundant footers.
  expect(document.querySelector('.om-game-boards-footnote')).toBeNull();
  expect(document.querySelector('.om-game-board-subtitle')).toBeNull();
  expect(document.body.textContent).not.toMatch(/heat \d+|chart hits|Based on public chart samples/i);

  const chinaOption = options.find(option => option.textContent?.trim() === 'China')!;
  await act(async () => chinaOption.click());
  expect(trigger.textContent?.trim()).toBe('China');

  // Blue-ocean opportunities (a column in the boards spread) show plain crowding status without arbitrary numeric scores or hit/template ratios.
  expect(document.querySelector('[data-board="opportunities"]')).not.toBeNull();
  expect(document.querySelector('.om-game-opp-bar-track')).toBeNull();
  const oppBadges = [...document.querySelectorAll('.om-game-opp-badge')].map(el => el.textContent?.trim() ?? '');
  expect(oppBadges.length).toBeGreaterThan(0);
  for (const text of oppBadges) {
    expect(text).not.toMatch(/\d/);
  }
  expect(document.querySelector('[data-board="opportunities"]')?.textContent).not.toMatch(/market hits|templates/i);
});

it('preloads the viewer chunk and debounces studio template prewarm on leaderboard row hover', async () => {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ url: null }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  const onPreloadGameFeed = vi.fn();
  const games = [...communityGames, ...bundledGames].filter(isMarketGame);
  const externalGames = getExternalPlayableGamesSnapshot();

  await act(async () => root.render(
    <GameLeaderboards
      key="hover-prewarm"
      games={games}
      externalGames={externalGames}
      getTitle={game => game.title}
      onOpen={(game, origin) => { openedGames.push(game); openedOrigins.push(origin); }}
      onPreloadGameFeed={onPreloadGameFeed}
      trendBoardCatalog={sampleTrendCatalog}
      defaultRegion="global"
    />,
  ));

  const templateRow = document.querySelector<HTMLElement>('[data-board="market_trends"] .om-game-board-row')!;
  const gameId = templateRow.getAttribute('data-game-id')!;
  expect(gameId).toBeTruthy();

  // Quick hover + leave cancels debounced template prewarm so fast sweeps do not flood the queue.
  await act(async () => {
    templateRow.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
  });
  expect(onPreloadGameFeed).not.toHaveBeenCalled();
  await act(async () => {
    templateRow.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }));
    vi.advanceTimersByTime(150);
    await Promise.resolve();
  });
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes(`/games/${encodeURIComponent(gameId)}/preview-url?warm=1`))).toBe(false);

  // Sustained hover (120ms) dispatches a warm preview-url prefetch for that template.
  await act(async () => {
    templateRow.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    vi.advanceTimersByTime(120);
    await Promise.resolve();
  });
  expect(onPreloadGameFeed).toHaveBeenCalledTimes(1);
  const hint = document.head.querySelector<HTMLLinkElement>('link[rel="prefetch"]')!;
  expect(hint.href).toContain(`/games/${encodeURIComponent(gameId)}/play/index.html`);
  hint.dispatchEvent(new Event('load'));
  expect(openedGames).toHaveLength(0);
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes(`/games/${encodeURIComponent(gameId)}/preview-url?warm=1`))).toBe(true);
});

it('merges sparse (<8) external H5 games into the social column and keeps external rows Play-only', async () => {
  const games = [...communityGames, ...bundledGames].filter(isMarketGame);
  const sparseExternal = getExternalPlayableGamesSnapshot().slice(0, 3);

  await act(async () => root.render(
    <GameLeaderboards
      key="sparse-h5-merge"
      games={games}
      externalGames={sparseExternal}
      getTitle={game => game.title}
      onOpen={(game, origin) => { openedGames.push(game); openedOrigins.push(origin); }}
      onRemix={game => remixedGames.push(game)}
      trendBoardCatalog={sampleTrendCatalog}
      defaultRegion="global"
    />,
  ));

  expect(document.querySelector('[data-board-chip="h5_playable"]')).toBeNull();
  expect(document.querySelector('[data-board="h5_playable"]')).toBeNull();
  expect(boardChip('social').textContent?.trim()).toBe('Social & H5 playable');
  expect(document.querySelector('[data-board="social"]')?.getAttribute('aria-label')).toBe('Social & H5 playable');

  // The merged column is capped at SPREAD_ROWS like every other column, but social rows give way so
  // every merged H5 game stays on the page, in order, after the social rows. Each one is Play-only.
  const sparseIds = new Set(sparseExternal.map(ext => ext.id));
  const socialRows = [...document.querySelectorAll<HTMLElement>('[data-board="social"] .om-game-board-row')];
  expect(socialRows.length).toBeLessThanOrEqual(SPREAD_ROWS);
  const externalRows = socialRows.filter(row => sparseIds.has(row.getAttribute('data-game-id')!));
  expect(externalRows.map(row => row.getAttribute('data-game-id'))).toEqual(sparseExternal.map(ext => ext.id));
  expect(socialRows.slice(-externalRows.length)).toEqual(externalRows);
  for (const row of externalRows) {
    expect(row.querySelector('[data-action="play"]')).not.toBeNull();
    expect(row.querySelector('[data-action="remix"]')).toBeNull();
  }
});
