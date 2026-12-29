// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import rawExternalFeed from '../../../../shared/external-playable-games.json';
import type { GameCard } from '../../../../shared/game-contract';
import {
  getExternalPlayableGamesSnapshot,
  parseExternalPlayableCatalog,
  seedExternalPlayableCatalogForTest,
} from './externalPlayableGames';
import { bundledGames, communityGames, isMarketGame } from './gameCatalog';
import { bundledMarketTrendsSnapshot } from './gameMarketTrends';
import {
  fetchProductTrendBoardCatalog,
  filterAndPaginateTrendBoard,
  formatTrendPlatformLabel,
  getProductTrendBoardSnapshot,
  parseProductTrendBoardCatalog,
  seedProductTrendBoardCatalogForTest,
  shouldShowNewBadge,
  trendBoardItemToOpportunity,
  type ProductTrendBoardCatalog,
  type ProductTrendBoardItem,
} from './gameTrendBoard';
import { MarketTrendBoardSection } from './MarketTrendBoardSection';
import type { OpportunitySelection } from './GameLeaderboards';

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

function makeItem(overrides: Partial<ProductTrendBoardItem> = {}): ProductTrendBoardItem {
  return {
    canonicalId: 'demo-item',
    title: 'Demo Item',
    tier: 'A',
    ageRating: 'all',
    trendScore7d: 65,
    trendScore1d: 50,
    rankDelta7d: 5,
    isNewEntry: false,
    pinnedRank: null,
    primaryPlatform: 'poki',
    platforms: ['poki'],
    regions: ['global-h5'],
    embedPlayable: false,
    iconUrl: 'https://releases.open-design.ai/open-game/feeds/covers/demo.jpg',
    trendReason: '7日飙升 +5名',
    tags: {
      genre: ['puzzle-casual'],
      monetization: ['iaa'],
      build_complexity: ['light'],
    },
    ...overrides,
  };
}

let container: HTMLDivElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  seedExternalPlayableCatalogForTest(parsedExternalFeed);
  seedProductTrendBoardCatalogForTest(null);
});

afterEach(async () => {
  if (root) {
    await act(async () => root!.render(null));
    root = null;
  }
  container?.remove();
  container = null;
  seedExternalPlayableCatalogForTest(null);
  seedProductTrendBoardCatalogForTest(null);
  vi.restoreAllMocks();
});

it('preserves all 11 snake_case R2 tag axes while rejecting blocked entries, duplicates, and private URLs', () => {
  const parsed = parseProductTrendBoardCatalog({
    schemaVersion: 1,
    generatedAt: '2026-12-03T04:06:38Z',
    snapshotDate: '2026-12-03',
    surface: 'trend_board',
    totalPublished: 4,
    items: [
      {
        canonicalId: 'wordjamscrewpuzzle',
        title: 'Word Jam - Screw Puzzle',
        tier: 'S',
        ageRating: 'all',
        trendScore7d: 79.34,
        trendScore1d: 66.28,
        rankDelta7d: 16,
        isNewEntry: false,
        primaryPlatform: 'google-play-gb',
        platforms: ['google-play-gb', 'google-play-us', 'ios-us'],
        regions: ['us-eu'],
        iconUrl: 'https://releases.open-design.ai/open-game/feeds/covers/tb-screw.jpg',
        trendReason: '7日飙升 +16名 · 3平台共振',
        tags: {
          region: ['us-eu'],
          genre: ['screw-puzzle'],
          monetization: ['iaa'],
          mechanic: ['screw-pull', 'spot-riddle'],
          audience: ['casual-mass'],
          theme: ['daily-life'],
          art_style: ['cute-2d'],
          view_control: ['portrait-onehand'],
          session: ['stage'],
          viral_hook: ['asmr-satisfaction'],
          build_complexity: ['light'],
        },
      },
      {
        canonicalId: 'wordjamscrewpuzzle',
        title: 'Duplicate Should Be Ignored',
        tier: 'S',
        ageRating: 'all',
        trendScore7d: 99,
      },
      {
        canonicalId: 'blocked-title',
        title: 'Blocked',
        tier: 'S',
        ageRating: 'blocked',
        trendScore7d: 95,
      },
      {
        canonicalId: 'private-icon-item',
        title: 'Private Icon Item',
        tier: 'B',
        ageRating: '12+',
        trendScore7d: 40,
        primaryPlatform: 'steam',
        platforms: ['steam'],
        regions: ['us-eu'],
        iconUrl: 'https://192.168.1.5/evil.png',
        tags: {
          genre: ['slg-sim'],
          build_complexity: ['heavy'],
          __proto__: ['bad'],
          bad_vals: ['NOT A SLUG!', 'valid-slug'],
        },
      },
    ],
  });

  expect(parsed).not.toBeNull();
  expect(parsed!.items).toHaveLength(2);
  const first = parsed!.items[0];
  expect(first.trendScore7d).toBe(79.3);
  expect(first.trendScore1d).toBe(66.3);
  expect(Object.keys(first.tags)).toHaveLength(11);
  expect(first.tags.art_style).toEqual(['cute-2d']);
  expect(first.tags.view_control).toEqual(['portrait-onehand']);
  expect(first.tags.viral_hook).toEqual(['asmr-satisfaction']);
  expect(first.tags.build_complexity).toEqual(['light']);

  const second = parsed!.items[1];
  expect(second.iconUrl).toBeNull();
  expect(second.tags.build_complexity).toEqual(['heavy']);
  expect(second.tags.bad_vals).toEqual(['valid-slug']);

  expect(formatTrendPlatformLabel('google-play-gb')).toBe('Google Play UK');
  expect(formatTrendPlatformLabel('google-play-us')).toBe('Google Play US');
  expect(formatTrendPlatformLabel('steam')).toBe('Steam');
  // Prototype-chain keys must never resolve to Object functions or crash query matching.
  expect(formatTrendPlatformLabel('constructor')).toBe('Constructor');
  expect(formatTrendPlatformLabel('prototype')).toBe('Prototype');
  const protoParsed = parseProductTrendBoardCatalog({
    schemaVersion: 1,
    items: [
      {
        canonicalId: 'proto-safe',
        title: 'Proto Safe',
        tier: 'A',
        ageRating: 'all',
        trendScore7d: 50,
        primaryPlatform: 'constructor',
        platforms: ['constructor', 'poki'],
        tags: { mechanic: ['constructor', 'prototype'], theme: ['constructor'] },
      },
    ],
  });
  expect(protoParsed?.items[0].primaryPlatform).toBe('poki');
  expect(protoParsed?.items[0].platforms).toEqual(['poki']);
  expect(protoParsed?.items[0].tags).toEqual({});
  // Even direct unparsed objects with `constructor` values stay crash-free and never emit `undefined`.
  const hostileItem = makeItem({
    canonicalId: 'hostile-proto',
    title: 'Hostile Proto',
    primaryPlatform: 'constructor',
    platforms: ['constructor'],
    tags: { mechanic: ['constructor'], theme: ['prototype'], art_style: ['constructor'] },
  });
  expect(() => filterAndPaginateTrendBoard([hostileItem], { tier: 'all', region: 'all', query: 'constructor', page: 1 })).not.toThrow();
  const hostileBrief = trendBoardItemToOpportunity(hostileItem, 'en');
  expect(hostileBrief.prompt).not.toContain('undefined');
});

it('builds accurate, IP-free multi-axis briefs without falling back to mismatched hardcoded themes', () => {
  // Dig A Hole (simulation without fine mechanic) must NOT become a hardcoded snack shop or leak the title.
  const digHole = makeItem({
    canonicalId: 'digahole',
    title: 'Dig A Hole',
    primaryPlatform: 'crazygames',
    tags: {
      genre: ['simulation'],
      monetization: ['iaa'],
      build_complexity: ['medium'],
      art_style: ['clean-3d'],
      view_control: ['landscape-control'],
    },
  });
  const digZh = trendBoardItemToOpportunity(digHole, 'zh-CN');
  const digZhShort = trendBoardItemToOpportunity(digHole, 'zh');
  const digEn = trendBoardItemToOpportunity(digHole, 'en');
  expect(digZhShort.prompt).toBe(digZh.prompt);
  expect(trendBoardItemToOpportunity(digHole, 'ja').prompt).toBe(digEn.prompt);
  expect(digZh.orientation).toBe('landscape');
  expect(digZh.prompt).not.toContain('小食铺');
  expect(digZh.prompt).not.toContain('Dig A Hole');
  expect(digZh.prompt).toContain('模拟互动与成长升级');
  expect(digZh.prompt).toContain('风格化 3D');
  expect(digEn.prompt).not.toContain('Shop & Kitchen');
  expect(digEn.prompt).not.toContain('Dig A Hole');
  expect(digEn.prompt).toContain('stylized 3D');

  // Chess Pro (word-trivia without fine mechanic) must NOT become a hardcoded word-association game.
  const chessPro = makeItem({
    canonicalId: 'chesspro',
    title: 'Chess Pro',
    primaryPlatform: 'poki',
    tags: { genre: ['word-trivia'], monetization: ['iaa'], build_complexity: ['light'] },
  });
  const chessZh = trendBoardItemToOpportunity(chessPro, 'zh-CN');
  expect(chessZh.prompt).not.toContain('文字联想');
  expect(chessZh.prompt).not.toContain('Chess Pro');
  expect(chessZh.prompt).toContain('棋牌逻辑');

  // Word Jam - Screw Puzzle with rich multi-axis tags produces a targeted screw-unbolting brief.
  const screw = makeItem({
    canonicalId: 'wordjamscrewpuzzle',
    title: 'Word Jam - Screw Puzzle',
    tags: {
      genre: ['screw-puzzle'],
      mechanic: ['screw-pull'],
      art_style: ['cute-2d'],
      view_control: ['portrait-onehand'],
      viral_hook: ['asmr-satisfaction'],
      monetization: ['iaa'],
      build_complexity: ['light'],
    },
  });
  const screwEn = trendBoardItemToOpportunity(screw, 'en');
  expect(screwEn.orientation).toBe('portrait');
  expect(screwEn.prompt).toContain('screw-unbolting');
  expect(screwEn.prompt).toContain('cute 2D');
  expect(screwEn.prompt).toContain('ASMR');
  expect(screwEn.prompt).not.toContain('Word Jam');
});

it('filters heavy titles by default, supports sort modes and monetization filters, and prevents New-badge spam', () => {
  const items: ProductTrendBoardItem[] = [
    makeItem({ canonicalId: 'light-iaa', title: 'Screw Joy', tier: 'S', trendScore7d: 80, trendScore1d: 60, rankDelta7d: 10, platforms: ['poki', 'ios-us'], tags: { genre: ['screw-puzzle'], monetization: ['iaa'], build_complexity: ['light'] } }),
    makeItem({ canonicalId: 'heavy-aaa', title: 'Warhammer 40,000: Dawn of War IV', tier: 'S', trendScore7d: 75, trendScore1d: 72, rankDelta7d: 17, primaryPlatform: 'steam', platforms: ['steam'], tags: { genre: ['slg-sim'], monetization: ['iap'], build_complexity: ['heavy'] } }),
    makeItem({ canonicalId: 'rising-med', title: 'Slime Escape', tier: 'A', trendScore7d: 70, trendScore1d: 90, rankDelta7d: 144, isNewEntry: true, tags: { genre: ['action-arcade'], monetization: ['hybrid'], build_complexity: ['medium'] } }),
    makeItem({ canonicalId: 'late-new', title: 'Late Newcomer', tier: 'B', trendScore7d: 30, trendScore1d: 20, rankDelta7d: null, isNewEntry: true, tags: { genre: ['puzzle-casual'], monetization: ['iaa'], build_complexity: ['light'] } }),
    makeItem({ canonicalId: 'missing-cover', title: 'Missing Cover Mini', tier: 'A', trendScore7d: 78, iconUrl: null, platforms: ['wechat'], regions: ['cn'], tags: { genre: ['puzzle-casual'], monetization: ['iaa'], build_complexity: ['light'] } }),
  ];

  // Default buildable complexity excludes heavy Steam AAA AND items missing cover artwork.
  const def = filterAndPaginateTrendBoard(items, { tier: 'all', region: 'all', query: '', page: 1 });
  expect(def.items.map(e => e.item.canonicalId)).toEqual(['light-iaa', 'rising-med', 'late-new']);
  expect(def.complexityCounts.heavy).toBe(1);
  expect(def.tierCounts.C).toBe(0);
  // Explicit requireCover: false still allows inspecting coverless entries programmatically.
  const withMissing = filterAndPaginateTrendBoard(items, { tier: 'all', region: 'all', requireCover: false, query: '', page: 1 });
  expect(withMissing.items.map(e => e.item.canonicalId)).toContain('missing-cover');

  // Explicit `all` complexity includes heavy.
  const allScopes = filterAndPaginateTrendBoard(items, { tier: 'all', region: 'all', complexity: 'all', query: '', page: 1 });
  expect(allScopes.filteredCount).toBe(4);

  // Rising sort orders by rankDelta7d desc.
  const rising = filterAndPaginateTrendBoard(items, { tier: 'all', region: 'all', sort: 'rising', query: '', page: 1 });
  expect(rising.items.map(e => e.item.canonicalId)).toEqual(['rising-med', 'light-iaa']);

  // 24h breakout sorts by trendScore1d desc.
  const today = filterAndPaginateTrendBoard(items, { tier: 'all', region: 'all', sort: 'today', query: '', page: 1 });
  expect(today.items[0].item.canonicalId).toBe('rising-med');

  // Cross-platform filters to items with >= 2 platforms AND updates popover facet counts accordingly.
  const multi = filterAndPaginateTrendBoard(items, { tier: 'all', region: 'all', sort: 'multi_platform', query: '', page: 1 });
  expect(multi.items.map(e => e.item.canonicalId)).toEqual(['light-iaa']);
  expect(multi.tierCounts).toEqual({ all: 1, S: 1, A: 0, B: 0, C: 0 });
  expect(multi.monetizationCounts).toEqual({ all: 1, iaa: 1, iap: 0, hybrid: 0 });
  expect(multi.complexityCounts).toEqual({ all: 1, buildable: 1, light: 1, medium: 0, heavy: 0 });

  // Monetization filter isolates hybrid.
  const hybrid = filterAndPaginateTrendBoard(items, { tier: 'all', region: 'all', monetization: 'hybrid', query: '', page: 1 });
  expect(hybrid.items.map(e => e.item.canonicalId)).toEqual(['rising-med']);

  // New badge gating: rank > 30 suppresses New on momentum sort, but shows on new_entry sort.
  expect(shouldShowNewBadge(items[3], 55, 'momentum')).toBe(false);
  expect(shouldShowNewBadge(items[3], 55, 'new_entry')).toBe(true);
  expect(shouldShowNewBadge(items[3], 12, 'momentum')).toBe(true);
  // Item with positive delta shows ▲delta instead of New on momentum sort.
  expect(shouldShowNewBadge(items[2], 3, 'momentum')).toBe(false);
});

it('cross-matches playable external H5 games, expands inline detail drawer with localized reason and related templates', async () => {
  const externalGames = getExternalPlayableGamesSnapshot();
  const sampleExternal = externalGames[0];
  const catalog: ProductTrendBoardCatalog = {
    schemaVersion: 1,
    generatedAt: '2026-12-03T04:00:00.000Z',
    snapshotDate: '2026-12-03',
    surface: 'trend_board',
    totalPublished: 2,
    items: [
      makeItem({
        canonicalId: 'heavy-aaa-top',
        title: 'Heavy AAA Top',
        tier: 'S',
        trendScore7d: 99,
        primaryPlatform: 'steam',
        platforms: ['steam'],
        regions: ['us-eu'],
        tags: { genre: ['slg-sim'], monetization: ['iap'], build_complexity: ['heavy'] },
      }),
      makeItem({
        canonicalId: 'matched-playgama',
        title: sampleExternal.title,
        tier: 'S',
        trendScore7d: 82.4,
        trendScore1d: 71.2,
        rankDelta7d: 18,
        primaryPlatform: 'playgama',
        platforms: ['playgama', 'poki'],
        regions: ['global-h5'],
        trendReason: '7日飙升 +18名 · 2平台共振',
        tags: {
          genre: ['screw-puzzle'],
          mechanic: ['screw-pull'],
          monetization: ['iaa'],
          build_complexity: ['light'],
          art_style: ['cute-2d'],
        },
      }),
      makeItem({
        canonicalId: 'same-title-different-platform',
        title: sampleExternal.title,
        tier: 'A',
        trendScore7d: 60.0,
        rankDelta7d: 2,
        primaryPlatform: 'ios-us',
        platforms: ['ios-us'],
        regions: ['us-eu'],
        tags: { genre: ['match-merge'], monetization: ['iaa'], build_complexity: ['light'] },
      }),
      makeItem({
        canonicalId: 'dropping-item',
        title: 'Falling Hit',
        tier: 'A',
        trendScore7d: 55.0,
        rankDelta7d: -4,
        primaryPlatform: 'google-play-gb',
        platforms: ['google-play-gb'],
        regions: ['us-eu'],
        tags: { genre: ['match-merge'], monetization: ['hybrid'], build_complexity: ['medium'] },
      }),
    ],
  };

  const opened: GameCard[] = [];
  const remixed: GameCard[] = [];
  const created: OpportunitySelection[] = [];
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);

  await act(async () => root!.render(
    <MarketTrendBoardSection
      catalog={catalog}
      status="ready"
      games={[...communityGames, ...bundledGames].filter(isMarketGame)}
      externalGames={externalGames}
      trendsSnapshot={bundledMarketTrendsSnapshot}
      getTitle={g => g.title}
      region="all"
      onOpenGame={g => opened.push(g)}
      onRemixGame={g => remixed.push(g)}
      onCreate={opp => created.push(opp)}
    />,
  ));

  // Heavy AAA #1 is filtered out by default; remaining visible items keep consecutive 1, 2, 3 display ranks & top ribbons.
  expect(container.querySelector('[data-trend-item="heavy-aaa-top"]')).toBeNull();
  const visibleRanks = [...container.querySelectorAll('.om-trend-board-row .om-game-board-rank')].map(n => n.textContent);
  expect(visibleRanks).toEqual(['1', '2', '3']);
  // Custom S/A/B tier badges, weighted score readouts, and header subtitles are hidden to keep the UI jargon-free.
  expect(container.querySelector('.om-trend-board-tier')).toBeNull();
  expect(container.querySelector('.om-trend-board-score')).toBeNull();
  expect(container.querySelector('.om-trend-board-subtitle')).toBeNull();
  expect(container.querySelector('[data-tier-option]')).toBeNull();

  // Matched Playgama title exposes instant Play button alongside Create a game,
  // while an unrelated platform (ios-us) sharing the same title does NOT falsely link to Playgama.
  const matchedRow = container.querySelector('[data-trend-item="matched-playgama"]')!;
  const playBtn = matchedRow.querySelector<HTMLButtonElement>('.om-trend-board-play')!;
  expect(playBtn).toBeTruthy();
  const nonPlaygamaRow = container.querySelector('[data-trend-item="same-title-different-platform"]')!;
  expect(nonPlaygamaRow.querySelector('.om-trend-board-play')).toBeNull();
  await act(async () => playBtn.click());
  expect(opened).toHaveLength(1);
  expect(opened[0].id).toBe(sampleExternal.id);

  // Negative delta renders visibly as ▼4.
  const fallingRow = container.querySelector('[data-trend-item="dropping-item"]')!;
  expect(fallingRow.querySelector('.om-trend-board-delta[data-kind="down"]')?.textContent).toBe('▼4');

  // Clicking the row toggles the inline progressive-disclosure detail drawer.
  const rowMain = matchedRow.querySelector<HTMLButtonElement>('.om-trend-board-row-main')!;
  await act(async () => rowMain.click());
  const detail = container.querySelector('[data-trend-detail="matched-playgama"]')!;
  expect(detail).toBeTruthy();
  // English locale synthesizes localized reason instead of showing raw Chinese `trendReason`.
  const reason = detail.querySelector('.om-trend-board-reason')?.textContent ?? '';
  expect(reason).toContain('Up 18 ranks in 7d');
  expect(reason).toContain('Trending on 2 platforms');
  expect(reason).not.toMatch(/[\u4e00-\u9fff]/);
  // Related playable OpenGame templates appear with Play + Remix actions.
  const relatedRemix = detail.querySelector<HTMLButtonElement>('.om-trend-board-related-remix')!;
  expect(relatedRemix).toBeTruthy();
  await act(async () => relatedRemix.click());
  expect(remixed).toHaveLength(1);

  // Clicking Create a game launches IP-safe multi-axis brief.
  const createBtn = matchedRow.querySelector<HTMLButtonElement>('.om-trend-board-cta')!;
  await act(async () => createBtn.click());
  expect(created).toHaveLength(1);
  expect(created[0].prompt).not.toContain(sampleExternal.title);
  expect(created[0].prompt).toContain('screw-unbolting');
});

it('guards against stale in-flight writes on epoch reset and preserves populated data on transient empty refreshes', async () => {
  let resolveFetch: ((res: Response) => void) | null = null;
  const mockFetch = vi.fn(() => new Promise<Response>(resolve => { resolveFetch = resolve; }));
  vi.stubGlobal('fetch', mockFetch);

  try {
    // Default endpoint + globalThis.fetch exercises the real store write and epoch guard.
    const pending = fetchProductTrendBoardCatalog();
    seedProductTrendBoardCatalogForTest({
      schemaVersion: 1,
      generatedAt: '2026-12-03T05:00:00Z',
      snapshotDate: '2026-12-03',
      surface: 'trend_board',
      totalPublished: 1,
      items: [makeItem({ canonicalId: 'fresh-seeded', title: 'Fresh Seeded' })],
    });

    resolveFetch!(new Response(JSON.stringify({
      schemaVersion: 1,
      generatedAt: '2026-12-02T00:00:00Z',
      snapshotDate: '2026-12-02',
      surface: 'trend_board',
      totalPublished: 1,
      items: [makeItem({ canonicalId: 'stale-remote', title: 'Stale Remote' })],
    }), { status: 200 }));
    await pending;

    expect(getProductTrendBoardSnapshot().catalog.items.map(i => i.canonicalId)).toEqual(['fresh-seeded']);

    // Populate live state via fetch, advance past TTL, then receive an offline empty payload:
    // previously populated items must be preserved instead of wiped.
    vi.useFakeTimers();
    seedProductTrendBoardCatalogForTest(null);
    const livePayload = {
      schemaVersion: 1,
      generatedAt: '2026-12-03T06:00:00Z',
      snapshotDate: '2026-12-03',
      surface: 'trend_board',
      totalPublished: 1,
      items: [makeItem({ canonicalId: 'live-cached', title: 'Live Cached' })],
    };
    const emptyPayload = {
      schemaVersion: 1,
      generatedAt: '2026-12-03T06:10:00Z',
      snapshotDate: '',
      surface: 'trend_board',
      totalPublished: 0,
      items: [],
    };
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(livePayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(emptyPayload), { status: 200 })));

    await fetchProductTrendBoardCatalog();
    expect(getProductTrendBoardSnapshot().catalog.items.map(i => i.canonicalId)).toEqual(['live-cached']);

    vi.advanceTimersByTime(6 * 60 * 1000);
    await fetchProductTrendBoardCatalog();
    expect(getProductTrendBoardSnapshot().catalog.items.map(i => i.canonicalId)).toEqual(['live-cached']);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
