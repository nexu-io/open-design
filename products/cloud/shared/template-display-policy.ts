import type { GameCard } from './game-contract.ts';

/**
 * Shared display-policy guardrails for template & game discovery surfaces.
 *
 * Prevents three recurring quality regressions observed in production:
 * 1. Non-ZH locales displaying covers with prominent Chinese text when no localized cover exists.
 * 2. Low-visual / raw minimalist screenshots (e.g., black-and-white Pong) dominating home or first-fold grids.
 * 3. External community links flooding ahead of all official curated templates on default browse views.
 */

export type CoverLocale = 'global' | 'zh-CN';

/**
 * Community or template IDs whose cover artwork currently contains prominent Chinese text
 * and lacks a global/English cover replacement. In non-ZH locales these cards are excluded
 * from homepage spotlight rails and demoted below globally localized covers in gallery browse.
 *
 * Entries upgraded to clean English key art should be removed from this map (or marked `'global'`).
 */
const COVER_LOCALE_BY_GAME_ID: Readonly<Record<string, CoverLocale>> = {
  // Static community cover still contains prominent Chinese UI text ("星陨战纪 / 开始对战");
  // excluded from homepage spotlight slots and demoted in non-ZH locales until replaced with global art.
  'community-starfall-moba': 'zh-CN',
};

/**
 * Cards whose static thumbnail fails homepage visual craft standards (e.g. raw black-and-white Pong,
 * bare debug HUD screenshots, or text-heavy menu captures). They remain searchable and directly
 * playable by ID/link, but are excluded from homepage spotlight rails and demoted out of first-fold browse.
 */
const LOW_VISUAL_COVER_GAME_IDS: ReadonlySet<string> = new Set([
  'community-tennis-go-wild',
  'community-rambo-dino',
  'community-i-would-have-gotten-away',
]);

/** Default stride for interleaving visual, locale-appropriate community hits into official templates (3 official : 1 community). */
const COMMUNITY_INTERLEAVE_STRIDE = 3;

function isZhLocale(locale?: string | null): boolean {
  const normalized = locale?.trim().toLowerCase() ?? '';
  return normalized === 'zh' || normalized.startsWith('zh-');
}

function gameCoverLocale(game: Pick<GameCard, 'id'> & { coverLocale?: CoverLocale }): CoverLocale {
  return game.coverLocale ?? COVER_LOCALE_BY_GAME_ID[game.id] ?? 'global';
}

/** Returns true when a card's cover text matches the viewer's locale (global covers match every locale). */
function isCoverLocaleEligible(
  game: Pick<GameCard, 'id'> & { coverLocale?: CoverLocale },
  locale?: string | null,
): boolean {
  const coverLocale = gameCoverLocale(game);
  if (coverLocale === 'global') return true;
  if (coverLocale === 'zh-CN') return isZhLocale(locale);
  return true;
}

/** Returns true when a card satisfies both visual craft and cover-locale guardrails for homepage / first-fold slots. */
export function isHomepageEligibleGame(
  game: Pick<GameCard, 'id' | 'source' | 'external'> & { coverLocale?: CoverLocale },
  locale?: string | null,
): boolean {
  if (LOW_VISUAL_COVER_GAME_IDS.has(game.id)) return false;
  if (!isCoverLocaleEligible(game, locale)) return false;
  if (game.source === 'community' && game.external && !game.external.embeddable) return false;
  return true;
}

/** Interleave primary and secondary lists at a fixed stride while preserving relative order inside each group. */
function interleaveByStride<T>(primary: readonly T[], secondary: readonly T[], stride: number): T[] {
  if (!primary.length) return [...secondary];
  if (!secondary.length) return [...primary];
  const step = Math.max(1, Math.floor(stride));
  const merged: T[] = [];
  let secondIndex = 0;
  for (let i = 0; i < primary.length; i += 1) {
    merged.push(primary[i]);
    if ((i + 1) % step === 0 && secondIndex < secondary.length) {
      merged.push(secondary[secondIndex]);
      secondIndex += 1;
    }
  }
  while (secondIndex < secondary.length) {
    merged.push(secondary[secondIndex]);
    secondIndex += 1;
  }
  return merged;
}

export function partitionGameGalleryByDisplayPolicy<
  T extends Pick<GameCard, 'id' | 'source' | 'external'> & { coverLocale?: CoverLocale },
>(
  games: readonly T[],
  locale?: string | null,
  stride = COMMUNITY_INTERLEAVE_STRIDE,
  transformPool?: (pool: T[]) => T[],
): { eligible: T[]; demoted: T[] } {
  const officialPrimary: T[] = [];
  const officialDemoted: T[] = [];
  const communityFeatured: T[] = [];
  const communityDemoted: T[] = [];

  for (const game of games) {
    const eligible = isHomepageEligibleGame(game, locale);
    if (game.source === 'community') {
      if (eligible) communityFeatured.push(game);
      else communityDemoted.push(game);
    } else if (eligible) {
      officialPrimary.push(game);
    } else {
      officialDemoted.push(game);
    }
  }

  const balancedOfficial = transformPool ? transformPool(officialPrimary) : officialPrimary;
  const balancedCommunity = transformPool ? transformPool(communityFeatured) : communityFeatured;

  return {
    eligible: interleaveByStride(balancedOfficial, balancedCommunity, stride),
    demoted: [...officialDemoted, ...communityDemoted],
  };
}

/**
 * Apply display-policy ordering to default relevance-sorted game gallery lists:
 * 1. Official templates lead (preserving their multi-dimensional curated/play order), with low-visual or
 *    locale-mismatched cards pushed to the tail of the official pool.
 * 2. Visually clean, locale-appropriate embeddable community hits are interleaved at `COMMUNITY_INTERLEAVE_STRIDE`
 *    instead of dumping all external links ahead of official templates.
 * 3. Low-visual or locale-mismatched community cards are appended at the tail so they stay reachable without
 *    polluting first-fold discovery.
 */
export function applyGameGalleryDisplayPolicy<
  T extends Pick<GameCard, 'id' | 'source' | 'external'> & { coverLocale?: CoverLocale },
>(games: readonly T[], locale?: string | null, stride = COMMUNITY_INTERLEAVE_STRIDE): T[] {
  const { eligible, demoted } = partitionGameGalleryByDisplayPolicy(games, locale, stride);
  return [...eligible, ...demoted];
}
