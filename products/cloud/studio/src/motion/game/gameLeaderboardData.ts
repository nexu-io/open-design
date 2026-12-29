// Game market leaderboards: several side-by-side ranked columns, one per dimension.
//
// Data contract. The shape below mirrors the planned `GET /motion-api/game-rankings?board=<id>&window=<7d|30d>`
// response so the UI does not change when the backend arrives:
//   { board, window, updatedAt, formulaVersion, items: [{ rank, prevRank, gameId, metric: { value, unit } }] }
// Until that endpoint exists every board is built in the browser:
//   - `market_trends` ranks compliant OpenGame playable templates using desensitized regional gameplay heat
//     aggregated from public multi-platform market signals (zero third-party commercial names or icons).
//   - `opportunities` highlights high-demand, low-crowding gameplay mechanics where creators can start original games.
//   - `monetize` is a curated list (portrait money-making templates suited to WeChat Mini Games), not a ranking.
//   - `new` and `social` use real catalogue data (template createdAt, views on the creator's original X post).
//   - `origin_earn`, `hot` and `remix` remain in the schema as mock placeholders until cloud remix/chart APIs arrive;
//     the default release tab replaces `origin_earn` with real `market_trends` and `opportunities`.
// TODO(backend): replace `buildGameLeaderboards` with a fetch of /motion-api/game-rankings once it exists, keeping
// the local builder as the offline fallback. Seeded like counts are never used for ranking or display.
import type { GameCard, GameGenre } from '../../../../shared/game-contract';
import {
  getExternalPlayableGamesSnapshot,
  getExternalPlayableMetaById,
  isExternalEmbedRemixBlocked,
} from './externalPlayableGames';
import { communityPostViews, isMarketGame, isTopEarningGame } from './gameCatalogRuntime';
import { gamesByDate } from './gameCatalogValidation';
import {
  bundledMarketTrendsSnapshot,
  type DesensitizedMechanicTrend,
  type MarketTrendRegion,
  type MarketTrendsSnapshot,
  type MechanicId,
} from './gameMarketTrends';

export const leaderboardIds = ['h5_playable', 'market_trends', 'opportunities', 'monetize', 'new', 'social', 'origin_earn', 'hot', 'remix'] as const;
export type LeaderboardId = typeof leaderboardIds[number];
export type LeaderboardData = 'live' | 'curated' | 'mock';
export type LeaderboardMetricUnit = 'h5_source' | 'trend_heat' | 'opportunity_gap' | 'genre' | 'date' | 'views' | 'chart_rank' | 'remixers' | 'remixes';

export interface LeaderboardTrendMeta {
  mechanicId: MechanicId;
  marketHits: number;
  region: MarketTrendRegion;
  seoKeywords: string[];
}

export interface LeaderboardEntry {
  rank: number;
  /** Rank in the previous window; null for a new entry. Only the backend will know this. */
  prevRank: number | null;
  game: GameCard;
  metric: { value: number | string; unit: LeaderboardMetricUnit };
  /** Present on desensitized regional trend rows so the UI can show mechanic heat without third-party IP. */
  trendMeta?: LeaderboardTrendMeta;
}

export interface GameLeaderboard {
  id: LeaderboardId;
  data: LeaderboardData;
  entries: LeaderboardEntry[];
}

export interface OpportunityEntry {
  rank: number;
  mechanicId: MechanicId;
  gameGenre: GameGenre;
  orientation: 'portrait' | 'landscape';
  opportunityScore: number;
  marketHits: number;
  templateCount: number;
  crowdingLevel: 'opportunity' | 'balanced' | 'crowded';
  seoKeywords: string[];
  recommendedTemplateIds: string[];
}

export interface OpportunityLeaderboard {
  id: 'opportunities';
  data: 'live';
  entries: OpportunityEntry[];
}

/** Planned backend response for one board (not implemented yet; see the header comment). */
export interface GameRankingsResponse {
  board: LeaderboardId;
  window: '7d' | '30d';
  updatedAt: string;
  formulaVersion: string;
  items: { rank: number; prevRank: number | null; gameId: string; metric: { value: number | string; unit: LeaderboardMetricUnit } }[];
}

export const LEADERBOARD_SIZE = 10;
export const H5_LEADERBOARD_SIZE = 24;
/** Minimum number of verified external H5 games required to keep `h5_playable` as a standalone sub-tab. */
export const MIN_STANDALONE_H5_BOARD_SIZE = 8;

/**
 * Games whose name, characters or art imitate a commercial game or film stay in the template grid but are kept off every
 * board until they are renamed or re-skinned (gameplay alone is fine). Source: the IP notes in shared/community-more-games.json
 * and the template names, reviewed 2026-12-01. TODO(content): move this to a per-game `ipStatus` field.
 */
export const LEADERBOARD_IP_EXCLUDED = new Set([
  'plants-vs-zombies', 'merge-plants-zombies', 'archero-bow-legend',
  'tetris-blast-boom', 'tetris-classic-pro', 'sand-tetris',
  'backpack-hero', 'battle-cats-clash', 'catch-goose-3d',
  'watermelon-merge-3d', 'flappy-pixel-bird', 'zuma-marble-blast',
  'totoro-magic-tale', 'monkey-mart-idle', 'cut-the-rope-mini',
  'community-maad-maxxing', 'community-starfall-moba', 'community-rambo-dino',
  'community-i-would-have-gotten-away', 'community-tennis-go-wild', 'community-little-prince',
]);

const listed = (game: GameCard) => isMarketGame(game) && !LEADERBOARD_IP_EXCLUDED.has(game.id);

/** A stable pseudo-random order per board so sample columns do not all show the same games. */
function hashed(id: string, salt: string) {
  let h = 2166136261;
  for (const char of salt + id) h = Math.imul(h ^ char.charCodeAt(0), 16777619);
  return h >>> 0;
}
const sampleOrder = (games: GameCard[], salt: string) => [...games].sort((a, b) => hashed(a.id, salt) - hashed(b.id, salt));

const ranked = (
  games: GameCard[],
  metric: (game: GameCard, index: number) => LeaderboardEntry['metric'],
  limit = LEADERBOARD_SIZE,
): LeaderboardEntry[] =>
  games.slice(0, limit).map((game, index) => ({ rank: index + 1, prevRank: null, game, metric: metric(game, index) }));

/**
 * Build the desensitized Regional Gameplay Trends board: ranks OpenGame's own IP-clean playable templates
 * according to the active region's aggregated gameplay-mechanic heat. Round-robin selection across top
 * mechanics keeps each rank distinct and representative of regional market demand.
 */
export function buildRegionalTrendEntries(
  templates: GameCard[],
  region: MarketTrendRegion = 'global',
  snapshot: MarketTrendsSnapshot = bundledMarketTrendsSnapshot,
): LeaderboardEntry[] {
  const eligible = templates.filter(game => listed(game) && !game.external);
  const byId = new Map<string, GameCard>();
  for (const game of eligible) byId.set(game.id, game);

  const regionalTrends: DesensitizedMechanicTrend[] = [
    ...(snapshot.regions[region] ?? []),
    ...snapshot.regions.global.filter(g => !(snapshot.regions[region] ?? []).some(r => r.mechanicId === g.mechanicId)),
  ];

  const entries: LeaderboardEntry[] = [];
  const used = new Set<string>();
  const maxPasses = 4;

  for (let pass = 0; pass < maxPasses && entries.length < LEADERBOARD_SIZE; pass += 1) {
    for (const trend of regionalTrends) {
      if (entries.length >= LEADERBOARD_SIZE) break;
      const picked = trend.recommendedTemplateIds
        .map(id => byId.get(id))
        .find((game): game is GameCard => Boolean(game) && !used.has(game!.id));
      if (!picked) continue;
      used.add(picked.id);
      const decay = pass * 2;
      entries.push({
        rank: entries.length + 1,
        prevRank: null,
        game: picked,
        metric: { value: Math.max(40, trend.heat - decay), unit: 'trend_heat' },
        trendMeta: {
          mechanicId: trend.mechanicId,
          marketHits: trend.marketHits,
          region,
          seoKeywords: trend.seoKeywords,
        },
      });
    }
  }

  // Fallback for small or custom template subsets whose ids are not in the curated mechanic map.
  if (entries.length < LEADERBOARD_SIZE && eligible.length > used.size && regionalTrends.length > 0) {
    for (const trend of regionalTrends) {
      if (entries.length >= LEADERBOARD_SIZE) break;
      const picked = eligible.find(game => !used.has(game.id) && game.genre === trend.gameGenre)
        ?? eligible.find(game => !used.has(game.id));
      if (!picked) break;
      used.add(picked.id);
      entries.push({
        rank: entries.length + 1,
        prevRank: null,
        game: picked,
        metric: { value: Math.max(40, trend.heat - 4), unit: 'trend_heat' },
        trendMeta: {
          mechanicId: trend.mechanicId,
          marketHits: trend.marketHits,
          region,
          seoKeywords: trend.seoKeywords,
        },
      });
    }
  }

  return entries;
}

/**
 * Display order of the live/curated leaderboard columns for the active region.
 * China-located users see WeChat Mini Game earners alongside China trends; other regions
 * surface Global H5, regional trends, blue-ocean opportunities, social hits, and new games first.
 */
export function boardOrderForRegion(region: MarketTrendRegion): readonly LeaderboardId[] {
  return region === 'cn'
    ? ['h5_playable', 'market_trends', 'monetize', 'opportunities', 'social', 'new']
    : ['h5_playable', 'market_trends', 'opportunities', 'social', 'new', 'monetize'];
}

/**
 * Build the Blue-Ocean Opportunity board from desensitized supply-gap metrics so creators can spot
 * underserved high-demand mechanics and start a 100% original game in one click.
 * For non-global regions, mechanics with reliable regional blue-ocean demand (>= 2 regional hits
 * and low template supply) receive a regional relevance boost, while regionally crowded mechanics
 * are damped so high-supply categories or isolated single-hit observations cannot invert the
 * supply-gap ordering.
 */
export function buildOpportunityBoard(
  region: MarketTrendRegion = 'global',
  snapshot: MarketTrendsSnapshot = bundledMarketTrendsSnapshot,
): OpportunityLeaderboard {
  const regionMap = new Map(
    (snapshot.regions[region] ?? []).map(item => [item.mechanicId, item]),
  );
  const candidates = snapshot.opportunities.map((opp, index) => {
    const regional = regionMap.get(opp.mechanicId);
    const hasReliableRegional = region !== 'global' && Boolean(regional && regional.marketHits >= 2);
    const isRegionalOpportunity = hasReliableRegional && regional?.crowdingLevel === 'opportunity';
    const regionalBoost = isRegionalOpportunity && regional ? Math.round(regional.opportunityScore * 0.25) : 0;
    const crowdingPenalty =
      hasReliableRegional && regional?.crowdingLevel === 'crowded'
        ? Math.round((100 - regional.opportunityScore) * 0.2)
        : 0;
    const sortScore = opp.opportunityScore + regionalBoost - crowdingPenalty;
    return {
      index,
      sortScore,
      regionalHits: hasReliableRegional && regional ? regional.marketHits : 0,
      regionalHeat: hasReliableRegional && regional ? regional.heat : 0,
      entry: {
        rank: index + 1,
        mechanicId: opp.mechanicId,
        gameGenre: opp.gameGenre,
        orientation: opp.orientation,
        opportunityScore: opp.opportunityScore,
        marketHits: hasReliableRegional && regional ? regional.marketHits : opp.marketHits,
        templateCount: opp.templateCount,
        crowdingLevel: hasReliableRegional && regional ? regional.crowdingLevel : opp.crowdingLevel,
        seoKeywords: hasReliableRegional && regional?.seoKeywords?.length ? regional.seoKeywords : opp.seoKeywords,
        recommendedTemplateIds: opp.recommendedTemplateIds,
      },
    };
  });

  if (region !== 'global') {
    candidates.sort(
      (a, b) =>
        b.sortScore - a.sortScore
        || b.regionalHeat - a.regionalHeat
        || b.regionalHits - a.regionalHits
        || a.index - b.index,
    );
  }

  const entries: OpportunityEntry[] = candidates
    .slice(0, LEADERBOARD_SIZE)
    .map((item, idx) => ({ ...item.entry, rank: idx + 1 }));
  return { id: 'opportunities', data: 'live', entries };
}

/** Build every game-entry board from the games the market already has. `all` is the market list (community games first). */
export function buildGameLeaderboards(
  all: GameCard[],
  options?: { region?: MarketTrendRegion; snapshot?: MarketTrendsSnapshot; externalGames?: readonly GameCard[] },
): GameLeaderboard[] {
  const region = options?.region ?? 'global';
  const snapshot = options?.snapshot ?? bundledMarketTrendsSnapshot;
  const games = all.filter(listed);
  const templates = games.filter(game => !game.external);

  // External playable H5 single games (OnlineGames.io & Playgama, served via GET /motion-api/games/external-feed).
  const rawExternal = options?.externalGames ?? getExternalPlayableGamesSnapshot();
  const externalCandidates = rawExternal.length
    ? rawExternal.filter(listed)
    : games.filter(game => isExternalEmbedRemixBlocked(game.id) && Boolean(game.external?.embeddable));
  const h5Playable = externalCandidates
    .slice()
    .sort((a, b) => (getExternalPlayableMetaById(a.id)?.rank ?? 999) - (getExternalPlayableMetaById(b.id)?.rank ?? 999));

  // Market trends: compliant OpenGame playable templates ranked by desensitized regional mechanic heat.
  const marketTrends = buildRegionalTrendEntries(templates, region, snapshot);

  // Monetize: portrait money-making templates in the catalogue's curated order, the format WeChat Mini Games use.
  const monetize = templates.filter(game => game.orientation === 'portrait' && isTopEarningGame(game));

  // New: most recently added OpenGame templates/community entries (keep external H5 feed on its dedicated board).
  const fresh = gamesByDate(games.filter(game => !isExternalEmbedRemixBlocked(game.id)), 'createdAt');

  // Social: views on the creator's original post, for games that play inside OpenGame.
  const social = games.filter(game => (communityPostViews.get(game.id) ?? 0) > 0)
    .sort((a, b) => (communityPostViews.get(b.id) ?? 0) - (communityPostViews.get(a.id) ?? 0));

  // Sample boards kept for backend contract parity; replaced on the default release surface by market_trends.
  const originEarn = sampleOrder(templates.filter(isTopEarningGame), 'origin_earn');
  const hot = sampleOrder(templates, 'hot');
  const remix = sampleOrder(templates, 'remix');

  return [
    {
      id: 'h5_playable',
      data: 'live',
      entries: ranked(h5Playable, game => ({
        value: game.genre,
        unit: 'h5_source',
      }), H5_LEADERBOARD_SIZE),
    },
    { id: 'market_trends', data: 'live', entries: marketTrends },
    { id: 'monetize', data: 'curated', entries: ranked(monetize, game => ({ value: game.genre, unit: 'genre' })) },
    { id: 'new', data: 'live', entries: ranked(fresh, game => ({ value: game.createdAt, unit: 'date' })) },
    { id: 'social', data: 'live', entries: ranked(social, game => ({ value: communityPostViews.get(game.id) ?? 0, unit: 'views' })) },
    { id: 'origin_earn', data: 'mock', entries: ranked(originEarn, (_, index) => ({ value: index + 1 + Math.floor(index / 3), unit: 'chart_rank' })) },
    { id: 'hot', data: 'mock', entries: ranked(hot, (_, index) => ({ value: Math.round(1280 * 0.78 ** index), unit: 'remixers' })) },
    { id: 'remix', data: 'mock', entries: ranked(remix, (_, index) => ({ value: Math.max(3, Math.round(64 * 0.74 ** index)), unit: 'remixes' })) },
  ];
}

/**
 * When strict external H5 quality gating leaves fewer than `MIN_STANDALONE_H5_BOARD_SIZE` verified games,
 * fold them into the `social` board instead of showing a sparse standalone H5 sub-tab.
 * Automatically restores the standalone `h5_playable` sub-tab once external H5 supply reaches the threshold.
 */
export function resolvePlayableBoardsForDisplay(
  boardsById: ReadonlyMap<GameLeaderboard['id'], GameLeaderboard>,
): {
  boardsById: Map<GameLeaderboard['id'], GameLeaderboard>;
  h5MergedIntoSocial: boolean;
} {
  const next = new Map(boardsById);
  const h5 = next.get('h5_playable');
  if (!h5 || h5.entries.length === 0 || h5.entries.length >= MIN_STANDALONE_H5_BOARD_SIZE) {
    return { boardsById: next, h5MergedIntoSocial: false };
  }
  const social = next.get('social');
  const existingIds = new Set((social?.entries ?? []).map(entry => entry.game.id));
  const mergedEntries: LeaderboardEntry[] = [
    ...(social?.entries ?? []),
    ...h5.entries.filter(entry => !existingIds.has(entry.game.id)),
  ].map((entry, index) => ({ ...entry, rank: index + 1 }));
  next.set('social', {
    id: 'social',
    data: social?.data ?? 'live',
    entries: mergedEntries,
  });
  next.set('h5_playable', {
    ...h5,
    entries: [],
  });
  return { boardsById: next, h5MergedIntoSocial: true };
}

/**
 * Attribution for a leaderboard entry: community and external games display their verified creator/provider,
 * while official built-in templates display `OpenGame` instead of fabricated placeholder handles.
 */
export function leaderboardAuthor(game: GameCard): { handle: string; mock: boolean } {
  if (game.external?.author) return { handle: game.external.author, mock: false };
  return { handle: 'OpenGame', mock: false };
}
