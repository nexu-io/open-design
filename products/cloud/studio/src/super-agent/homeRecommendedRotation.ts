import type { GameCard } from '../../../shared/game-contract';
import { partitionGameGalleryByDisplayPolicy } from '../../../shared/template-display-policy';

/** Weekly automatic rotation period (7 days). */
export const HOME_ROTATION_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Monday 00:00 UTC anchor for deterministic weekly spotlight rotation so the initial
 * curated cycle starts at rank 0 and advances every Monday 00:00 UTC thereafter.
 */
const HOME_ROTATION_EPOCH_MS = Date.UTC(2026, 11, 21);

export const DEFAULT_HOME_SPOTLIGHT_COUNT = 8;

/** Compute a deterministic weekly rotation slot aligned to Monday 00:00 UTC. */
export function getHomeRotationSlot(nowMs = Date.now()): number {
  if (!Number.isFinite(nowMs) || nowMs < HOME_ROTATION_EPOCH_MS) return 0;
  return Math.floor((nowMs - HOME_ROTATION_EPOCH_MS) / HOME_ROTATION_PERIOD_MS);
}

/** Milliseconds remaining until the next Monday 00:00 UTC rotation boundary (always positive). */
export function msUntilNextHomeRotation(nowMs = Date.now()): number {
  if (!Number.isFinite(nowMs)) return HOME_ROTATION_PERIOD_MS;
  if (nowMs < HOME_ROTATION_EPOCH_MS) {
    return Math.min(HOME_ROTATION_PERIOD_MS, Math.max(1, HOME_ROTATION_EPOCH_MS - nowMs));
  }
  const elapsed = (nowMs - HOME_ROTATION_EPOCH_MS) % HOME_ROTATION_PERIOD_MS;
  return Math.max(1, HOME_ROTATION_PERIOD_MS - elapsed);
}

export interface RotateSpotlightOptions<T> {
  /** Cap rotation to the top-N ranked candidates so tail items never surface on home. */
  maxPoolSize?: number;
  /** How many positions to advance per rotation period. */
  stride?: number;
  /** Optional grouping key used to avoid adjacent cards from the same genre/category. */
  diversityKey?: (item: T) => string | undefined;
  /** Optional identifier getter for deduplication. */
  getId?: (item: T) => string;
}

/**
 * Deterministically rotate a spotlight window over the top-ranked candidates of a catalog
 * while avoiding back-to-back items sharing the same genre/category key.
 */
export function rotateSpotlightWindow<T>(
  pool: readonly T[],
  count: number,
  rotationSlot: number,
  options: RotateSpotlightOptions<T> = {},
): T[] {
  if (count <= 0 || pool.length === 0) return [];
  const { maxPoolSize = 24, stride = 4, diversityKey, getId } = options;

  const deduped: T[] = [];
  const seen = new Set<string>();
  for (const item of pool) {
    const id = getId?.(item);
    if (id !== undefined) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    deduped.push(item);
    if (deduped.length >= Math.max(count, maxPoolSize)) break;
  }
  if (deduped.length <= 1) return deduped.slice(0, count);

  const safeSlot = Number.isFinite(rotationSlot) ? Math.max(0, Math.floor(rotationSlot)) : 0;
  const safeStride = Math.max(1, Math.floor(stride));
  const offset = (safeSlot * safeStride) % deduped.length;
  const remaining = [...deduped.slice(offset), ...deduped.slice(0, offset)];

  if (!diversityKey) return remaining.slice(0, count);

  const picked: T[] = [];
  let lastKey: string | undefined;
  while (picked.length < count && remaining.length > 0) {
    let pickIndex = 0;
    if (lastKey !== undefined) {
      const diverseIndex = remaining.findIndex(item => diversityKey(item) !== lastKey);
      if (diverseIndex !== -1) pickIndex = diverseIndex;
    }
    const [next] = remaining.splice(pickIndex, 1);
    picked.push(next);
    lastKey = diversityKey(next);
  }
  return picked;
}

export interface SelectHomeGamesOptions {
  count?: number;
  rotationSlot?: number;
  maxPoolSize?: number;
  stride?: number;
}

/**
 * Derive the Create home Game spotlight dynamically from the ranked official + community
 * catalogs: landscape-safe covers only, display-policy guarded (locale & visual craft),
 * 3:1 official-first stride, genre-diversified, and rotated weekly.
 */
export function selectHomeSpotlightGames(
  bundledGames: readonly GameCard[],
  communityGames: readonly GameCard[],
  locale?: string | null,
  options: SelectHomeGamesOptions = {},
): GameCard[] {
  const {
    count = DEFAULT_HOME_SPOTLIGHT_COUNT,
    rotationSlot = getHomeRotationSlot(),
    maxPoolSize = 16,
    stride = 3,
  } = options;

  const landscapeOfficial = bundledGames
    .filter(game => game.orientation === 'landscape')
    .map(game => (!game.cover || game.playUrl?.startsWith('bundled:') ? { ...game, cover: 'cover.webp' } : game));
  const eligibleCommunity = communityGames.filter(
    game => Boolean(game.cover && game.external?.embeddable),
  );

  // partitionGameGalleryByDisplayPolicy enforces visual craft, locale cover isolation, and 3:1 official-first stride.
  // Keeping strictly `.eligible` guarantees low-visual and locale-mismatched covers never enter the home rotation pool.
  const { eligible } = partitionGameGalleryByDisplayPolicy(
    [...eligibleCommunity, ...landscapeOfficial],
    locale,
  );
  const poolLimit = Math.min(maxPoolSize, eligible.length);

  return rotateSpotlightWindow(eligible, count, rotationSlot, {
    maxPoolSize: poolLimit,
    stride,
    diversityKey: game => game.genre,
    getId: game => game.id,
  });
}

export interface SpotlightImageCandidate {
  id: string;
  aspectRatio: number;
  category?: string;
}

export interface SelectHomeImagesOptions {
  count?: number;
  rotationSlot?: number;
  minAspectRatio?: number;
  perSourcePoolSize?: number;
  perSourceStride?: number;
}

/**
 * Derive the Create home Image spotlight dynamically from the ranked GPT Image & Nano Banana
 * catalogs: filters out narrow tall crops for 4:3 cards, rotates each collection weekly over
 * its top tier, and interleaves 1:1 across both models.
 */
export function selectHomeSpotlightImages<T extends SpotlightImageCandidate>(
  gptItems: readonly T[],
  nanoItems: readonly T[],
  options: SelectHomeImagesOptions = {},
): T[] {
  const {
    count = DEFAULT_HOME_SPOTLIGHT_COUNT,
    rotationSlot = getHomeRotationSlot(),
    minAspectRatio = 0.72,
    perSourcePoolSize = 12,
    perSourceStride = 2,
  } = options;

  const half = Math.ceil(count / 2);
  const filterPool = (items: readonly T[]) => {
    const clean = items.filter(item => item.aspectRatio >= minAspectRatio);
    return clean.length >= half ? clean : items;
  };

  const gptPicks = rotateSpotlightWindow(filterPool(gptItems), half, rotationSlot, {
    maxPoolSize: perSourcePoolSize,
    stride: perSourceStride,
    diversityKey: item => item.category,
    getId: item => item.id,
  });
  const nanoPicks = rotateSpotlightWindow(filterPool(nanoItems), half, rotationSlot, {
    maxPoolSize: perSourcePoolSize,
    stride: perSourceStride,
    diversityKey: item => item.category,
    getId: item => item.id,
  });

  const merged: T[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < Math.max(gptPicks.length, nanoPicks.length); i += 1) {
    for (const candidate of [gptPicks[i], nanoPicks[i]]) {
      if (!candidate || seen.has(candidate.id)) continue;
      seen.add(candidate.id);
      merged.push(candidate);
      if (merged.length >= count) return merged;
    }
  }
  return merged;
}

export interface SpotlightVideoCandidate {
  id: string;
  aspectRatio: number;
  poster?: string;
  video?: string;
  category?: string;
}

export type HomeVideoHubKey = 'seedance-2-6' | 'happywan' | 'seedance-2-5';

const DEFAULT_HOME_VIDEO_HUB_SEQUENCE: readonly HomeVideoHubKey[] = [
  'seedance-2-6',
  'happywan',
  'seedance-2-5',
  'seedance-2-6',
  'happywan',
  'seedance-2-5',
  'seedance-2-6',
  'happywan',
];

export interface SelectHomeVideosOptions {
  count?: number;
  rotationSlot?: number;
  minAspectRatio?: number;
  perHubPoolSize?: number;
  perHubStride?: number;
  hubSequence?: readonly HomeVideoHubKey[];
}

/**
 * Derive the Create home Video spotlight dynamically from the ranked flagship video hubs
 * (Seedance 2.6, HappyWan, Seedance 2.5): prefers widescreen/square playable clips with both
 * poster and hover MP4, rotates each hub weekly over its top tier, and weaves by priority.
 */
export function selectHomeSpotlightVideos<T extends SpotlightVideoCandidate>(
  poolsByHub: Readonly<Record<HomeVideoHubKey, readonly T[]>>,
  options: SelectHomeVideosOptions = {},
): T[] {
  const {
    count = DEFAULT_HOME_SPOTLIGHT_COUNT,
    rotationSlot = getHomeRotationSlot(),
    minAspectRatio = 0.9,
    perHubPoolSize = 12,
    perHubStride = 2,
    hubSequence = DEFAULT_HOME_VIDEO_HUB_SEQUENCE,
  } = options;

  const queues = new Map<HomeVideoHubKey, T[]>();
  const hubs: HomeVideoHubKey[] = ['seedance-2-6', 'happywan', 'seedance-2-5'];

  for (const hub of hubs) {
    const raw = poolsByHub[hub] ?? [];
    const playable = raw.filter(item => Boolean(item.poster && item.video));
    const widePlayable = playable.filter(item => item.aspectRatio >= minAspectRatio);
    const qualified = widePlayable.length >= 3 ? widePlayable : playable;
    queues.set(
      hub,
      rotateSpotlightWindow(qualified, Math.min(count, Math.max(qualified.length, 4)), rotationSlot, {
        maxPoolSize: perHubPoolSize,
        stride: perHubStride,
        diversityKey: item => item.category,
        getId: item => item.id,
      }),
    );
  }

  const picked: T[] = [];
  const seen = new Set<string>();
  const takeFromHub = (hub: HomeVideoHubKey): boolean => {
    const queue = queues.get(hub);
    if (!queue) return false;
    while (queue.length > 0) {
      const next = queue.shift()!;
      if (seen.has(next.id)) continue;
      seen.add(next.id);
      picked.push(next);
      return true;
    }
    return false;
  };

  for (const hub of hubSequence) {
    if (picked.length >= count) break;
    takeFromHub(hub);
  }

  // Backfill if any hub had fewer items than requested by the weighted sequence.
  while (picked.length < count) {
    let progressed = false;
    for (const hub of hubs) {
      if (picked.length >= count) break;
      if (takeFromHub(hub)) progressed = true;
    }
    if (!progressed) break;
  }

  return picked;
}
