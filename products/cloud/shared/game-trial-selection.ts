import { CURATED_TOP_EARNING_ORDER, isListedGameTemplate, type GameCard, type GameGenre } from './game-contract.ts';
import { isTopEarningGame } from './game-gallery.ts';

export const FEED_BATCH_SIZE = 24;
export const CURATED_RANK_MAP = new Map<string, number>(
  CURATED_TOP_EARNING_ORDER.map((id, index) => [id, index]),
);

export interface GameFeedIndexedItem {
  game: GameCard;
  id: string;
  genre: GameGenre;
  style: string;
  orientation: 'portrait' | 'landscape';
  creator: string;
  isTopEarning: boolean;
  curatedRank: number | null;
  featured: boolean;
  qualityScore: number;
}

export interface GameFeedPoolIndex {
  items: GameFeedIndexedItem[];
  byId: Map<string, GameFeedIndexedItem>;
  byGenre: Map<GameGenre, string[]>;
  totalCount: number;
}

function rotl32(value: number, shift: number): number {
  return ((value << shift) | (value >>> (32 - shift))) >>> 0;
}

function mix32(value: number): number {
  let z = (value + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

/**
 * 128-bit xoshiro128** PRNG seeded from an arbitrary string via four
 * FNV-1a/SplitMix32 lanes so every visitor/session receives an unbiased
 * decorrelated permutation while `(seed, round)` stays repeatable.
 */
export function seedXoshiro128ss(seed: string): () => number {
  const lanes: [number, number, number, number] = [
    0x243f6a88, 0x85a308d3, 0x13198a2e, 0x03707344,
  ];
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    const laneIdx = (i & 3) as 0 | 1 | 2 | 3;
    lanes[laneIdx] = Math.imul(lanes[laneIdx] ^ ch, 16777619) >>> 0;
    lanes[((i + 1) & 3) as 0 | 1 | 2 | 3] =
      (lanes[((i + 1) & 3) as 0 | 1 | 2 | 3] + rotl32(ch + i + 1, 7)) >>> 0;
  }
  let s0 = mix32(lanes[0] ^ lanes[2]);
  let s1 = mix32(lanes[1] ^ lanes[3]);
  let s2 = mix32(lanes[2] ^ rotl32(lanes[0], 11));
  let s3 = mix32(lanes[3] ^ rotl32(lanes[1], 19));
  if ((s0 | s1 | s2 | s3) === 0) {
    s0 = 0x9e3779b9;
    s2 = 0x6d2b79f5;
  }
  const nextUint32 = () => {
    const result = Math.imul(rotl32(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (s1 << 9) >>> 0;
    s2 ^= s0;
    s3 ^= s1;
    s1 ^= s2;
    s0 ^= s3;
    s2 ^= t;
    s3 = rotl32(s3, 11);
    return result;
  };
  for (let i = 0; i < 4; i++) nextUint32();
  return () => nextUint32() / 4294967296;
}

export function isGameFeedEligible(game: GameCard): boolean {
  if (game.source === 'template' && !isListedGameTemplate(game.id)) return false;
  if (game.external && !game.external.embeddable) return false;
  if (game.source === 'mine' && game.status !== 'ready' && game.status !== 'published') {
    return false;
  }
  return Boolean(game.id && game.playUrl);
}

export function computeGameQualityScore(game: GameCard): {
  curatedRank: number | null;
  isTopEarning: boolean;
  featured: boolean;
  qualityScore: number;
} {
  const curatedRank = CURATED_RANK_MAP.get(game.id) ?? null;
  const topEarning = isTopEarningGame(game);
  const verifiedExternalEmbed = game.id.startsWith('ext-') && Boolean(game.external?.embeddable);
  let score = 46;
  if (curatedRank !== null) {
    if (curatedRank < 30) score += 34;
    else if (curatedRank < 65) score += 26;
    else score += 18;
  } else if (topEarning) {
    score += 20;
  } else if (verifiedExternalEmbed) {
    // Give verified external H5 embeds balanced visibility alongside OpenGame's top templates.
    score += 26;
  }
  if (game.plays > 0) {
    score += Math.min(12, Math.log10(game.plays + 1) * 4);
  }
  const netLikes = (game.likes || 0) - (game.dislikes || 0);
  if (netLikes > 0) {
    score += Math.min(8, netLikes * 1.5);
  } else if (netLikes < 0) {
    score -= Math.min(18, Math.abs(netLikes) * 3);
  }
  if (!game.external) {
    // Local templates boot immediately via /motion-api with zero external host failures.
    score += 4;
  }
  const clamped = Math.max(10, Math.min(100, Math.round(score)));
  const featured = Boolean((curatedRank !== null && curatedRank < 45) || topEarning || verifiedExternalEmbed);
  return { curatedRank, isTopEarning: topEarning, featured, qualityScore: clamped };
}

export function indexGameFeedPool(games: readonly GameCard[]): GameFeedPoolIndex {
  const items: GameFeedIndexedItem[] = [];
  const byId = new Map<string, GameFeedIndexedItem>();
  const byGenre = new Map<GameGenre, string[]>();

  for (const game of games) {
    if (!isGameFeedEligible(game) || byId.has(game.id)) continue;
    const { curatedRank, isTopEarning, featured, qualityScore } = computeGameQualityScore(game);
    const orientation: 'portrait' | 'landscape' =
      game.orientation === 'portrait' ? 'portrait' : 'landscape';
    const creator = (
      game.external?.author ||
      (game.source === 'mine' ? 'mine' : 'openmotion')
    ).toLowerCase();

    const entry: GameFeedIndexedItem = {
      game,
      id: game.id,
      genre: game.genre,
      style: game.style ?? 'none',
      orientation,
      creator,
      isTopEarning,
      curatedRank,
      featured,
      qualityScore,
    };
    items.push(entry);
    byId.set(entry.id, entry);
    const genreList = byGenre.get(entry.genre);
    if (genreList) genreList.push(entry.id);
    else byGenre.set(entry.genre, [entry.id]);
  }

  return {
    items,
    byId,
    byGenre,
    totalCount: items.length,
  };
}

export interface SelectRandomGameFeedOptions {
  limit?: number;
  seed?: string;
  excludeIds?: ReadonlySet<string> | readonly string[];
  currentId?: string | null;
  reactions?: Record<string, 'like' | 'dislike'>;
}

export interface SelectRandomGameFeedResult {
  items: GameCard[];
  totalAvailable: number;
  cycled: boolean;
}

/**
 * Weighted pseudo-random community feed selector:
 * - Uses 128-bit xoshiro128** + Efraimidis-Spirakis `u^(1/w)` without replacement.
 * - Combines curated/top-earning tier, qualityScore, and subtle local like/dislike affinity.
 * - Runs an 8-candidate lookahead anti-clump pass preventing back-to-back duplicate genres,
 *   A-B-A-B genre ping-pong, 3-in-a-row same orientation, or consecutive same creator/style.
 */
export function selectRandomGameFeed(
  pool: GameFeedPoolIndex,
  options: SelectRandomGameFeedOptions = {},
): SelectRandomGameFeedResult {
  const limit = options.limit ?? FEED_BATCH_SIZE;
  const totalAvailable = pool.items.length;
  if (totalAvailable === 0 || limit <= 0) {
    return { items: [], totalAvailable, cycled: false };
  }

  const excluded =
    options.excludeIds instanceof Set
      ? options.excludeIds
      : new Set(options.excludeIds ?? []);
  const currentId = options.currentId ?? null;

  const unseen = pool.items.filter(entry => !excluded.has(entry.id));
  const cycled = unseen.length === 0;
  let workingPool = cycled
    ? pool.items.filter(entry => entry.id !== currentId)
    : unseen;
  if (workingPool.length === 0) {
    workingPool = pool.items;
  }

  const reactions = options.reactions ?? {};
  const genreLikeBoost = new Map<GameGenre, number>();
  const dislikedIds = new Set<string>();
  for (const [id, reaction] of Object.entries(reactions)) {
    if (reaction === 'dislike') {
      dislikedIds.add(id);
    } else if (reaction === 'like') {
      const entry = pool.byId.get(id);
      if (entry) {
        genreLikeBoost.set(entry.genre, (genreLikeBoost.get(entry.genre) ?? 0) + 1);
      }
    }
  }

  const resolvedSeed = options.seed?.trim() || Math.random().toString(36);
  const rng = seedXoshiro128ss(resolvedSeed);

  const weighted = workingPool
    .map(item => {
      const tierWeight = item.featured ? 2.6 : 1.15;
      const qualityMultiplier = 1 + item.qualityScore / 100;
      const likeHits = Math.min(3, genreLikeBoost.get(item.genre) ?? 0);
      const affinityMultiplier = 1 + likeHits * 0.14;
      const dislikePenalty = dislikedIds.has(item.id) ? 0.15 : 1;
      const weight = Math.max(
        0.05,
        tierWeight * qualityMultiplier * affinityMultiplier * dislikePenalty,
      );
      const u = Math.max(rng(), 1e-12);
      const key = u ** (1 / weight);
      return { item, key };
    })
    .sort((a, b) => b.key - a.key);

  const remaining = weighted.map(w => w.item);
  const picked: GameFeedIndexedItem[] = [];
  const multipleGenres = pool.byGenre.size > 1;

  let lastGenre: GameGenre | null = null;
  let secondLastGenre: GameGenre | null = null;
  let lastOrientation: 'portrait' | 'landscape' | null = null;
  let secondLastOrientation: 'portrait' | 'landscape' | null = null;
  let lastCreator: string | null = null;
  let lastStyle: string | null = null;

  if (currentId) {
    const cur = pool.byId.get(currentId);
    if (cur) {
      lastGenre = cur.genre;
      lastOrientation = cur.orientation;
      lastCreator = cur.creator;
      lastStyle = cur.style;
    }
  }

  while (remaining.length > 0 && picked.length < limit) {
    const windowSize = Math.min(remaining.length, 8);
    let bestIdx = 0;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let idx = 0; idx < windowSize; idx++) {
      const candidate = remaining[idx];
      if (!candidate) continue;
      let penalty = idx * 0.6 + rng() * 0.25;

      if (multipleGenres && candidate.genre === lastGenre) {
        penalty += 100;
      } else if (multipleGenres && candidate.genre === secondLastGenre) {
        penalty += 12;
      }
      if (
        candidate.orientation === lastOrientation &&
        candidate.orientation === secondLastOrientation
      ) {
        penalty += 6;
      }
      if (
        candidate.creator !== 'openmotion' &&
        candidate.creator === lastCreator
      ) {
        penalty += 4;
      }
      if (candidate.style !== 'none' && candidate.style === lastStyle) {
        penalty += 3;
      }
      if (dislikedIds.has(candidate.id)) {
        penalty += 25;
      }

      if (penalty < bestScore) {
        bestScore = penalty;
        bestIdx = idx;
      }
    }

    const [chosen] = remaining.splice(bestIdx, 1);
    if (!chosen) break;
    picked.push(chosen);

    secondLastGenre = lastGenre;
    lastGenre = chosen.genre;
    secondLastOrientation = lastOrientation;
    lastOrientation = chosen.orientation;
    lastCreator = chosen.creator;
    lastStyle = chosen.style;
  }

  return {
    items: picked.map(entry => entry.game),
    totalAvailable,
    cycled,
  };
}
