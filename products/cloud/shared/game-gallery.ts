import { type GameCard, gameGenreLabels } from './game-contract.ts';
import { gameBadge, gameGenreTag, gameTag, gameTagLabel, gameTags } from './game-tags.ts';
import { rankSearchResults, type SearchDocumentInput } from './fuzzy-search.ts';
import { partitionGameGalleryByDisplayPolicy } from './template-display-policy.ts';

export const TOP_EARNING_TAG = 'TOP赚钱';

export const galleryGenres = gameTags.filter(tag => tag.dimension === 'genre')
  .map(tag => ({ id: tag.id.slice('genre-'.length), tag }));

type CatalogTaxonomy = {
  genre: string;
  genreId?: string;
  tagIds?: readonly string[];
  badges?: readonly string[];
};

export function galleryGenreId(game: Pick<CatalogTaxonomy, 'genre' | 'genreId'>): string {
  return game.genreId && gameGenreTag(game.genreId) ? game.genreId : game.genre;
}

/** Search endpoints without a selected locale accept labels in every supported language. */
export function taxonomySearchTerms(game: CatalogTaxonomy, locale?: string): string[] {
  const tags = Array.isArray(game.tagIds) ? game.tagIds : [];
  const badges = Array.isArray(game.badges) ? game.badges : [];
  const entries = [
    gameTag('genre-' + galleryGenreId(game)),
    ...tags.map(gameTag),
    ...badges.map(gameBadge),
  ];
  const terms = new Set<string>([...tags, ...badges].filter(id => typeof id === 'string'));
  for (const entry of entries) {
    if (!entry) continue;
    terms.add(entry.id);
    terms.add(entry.en);
    if (locale) terms.add(gameTagLabel(entry, locale));
    else {
      terms.add(entry['zh-CN']);
      for (const label of Object.values(entry.i18n ?? {})) terms.add(label);
    }
  }
  return [...terms];
}

/** Published editorial badge and legacy curation tags both select the top-earning collection. */
export function isTopEarningGame(game: Pick<GameCard, 'tags' | 'badges'>): boolean {
  const needle = TOP_EARNING_TAG.toLowerCase();
  return Array.isArray(game.badges) && game.badges.includes('top-earning')
    || Array.isArray(game.tags) && game.tags.some(tag => tag.trim().toLowerCase() === needle);
}

/** Spreads portrait games through the list (one after every two landscape games) so both orientations show up together. */
function interleavePortrait(list: GameCard[]): GameCard[] {
  const portrait = list.filter(game => game.orientation === 'portrait');
  const others = list.filter(game => game.orientation !== 'portrait');
  if (!portrait.length || !others.length) return list;
  const mixed: GameCard[] = [];
  others.forEach((game, index) => {
    mixed.push(game);
    if (index % 2 === 1 && portrait.length) mixed.push(portrait.shift()!);
  });
  return [...mixed, ...portrait];
}

/**
 * Default relevance ordering for game galleries: partition by display-policy guardrails,
 * balance orientations inside the official and community pools before applying the 3:1
 * official-first stride, then append demoted cards at the tail so neither community nor
 * demoted landscape cards can displace top official templates.
 */
export function orderGameGalleryDefault(list: readonly GameCard[], locale?: string | null): GameCard[] {
  const { eligible, demoted } = partitionGameGalleryByDisplayPolicy(list, locale, undefined, interleavePortrait);
  return [...eligible, ...demoted];
}

export type GameHeroCover = Pick<GameCard, 'id' | 'cover' | 'tags' | 'badges'>;

/** Keep only the requested locale (and its base language tag) inside `card.i18n` to shrink large catalog responses. */
export function slimGameCardsForLocale<T extends Pick<GameCard, 'i18n'>>(
  games: readonly T[],
  locale?: string | null,
): T[] {
  const clean = locale?.trim();
  if (!clean) return [...games];
  const lower = clean.toLowerCase();
  const base = lower.split('-')[0];
  return games.map(game => {
    if (!game.i18n || typeof game.i18n !== 'object') return game;
    const filtered: Record<string, NonNullable<GameCard['i18n']>[string]> = {};
    let kept = 0;
    for (const [key, value] of Object.entries(game.i18n)) {
      const keyLower = key.toLowerCase();
      if (keyLower === lower || keyLower === base) {
        filtered[key] = value;
        kept += 1;
      }
    }
    if (kept === 0) {
      const { i18n: _dropped, ...rest } = game;
      return rest as T;
    }
    return { ...game, i18n: filtered };
  });
}

/**
 * Adds a content version to a mutable play asset URL so a new game version gets a new URL.
 * Edge caches may keep the unversioned play path for hours. `rev`/`revision` are reserved: the play route reads them
 * as a Shelf revision pin. `updatedAt` matches the cache-busting parameter Studio deliverable cards already use, so a
 * card never adds a second one.
 */
export function versionedPlayAssetUrl(url: string, version: string | undefined): string {
  if (!version) return url;
  return `${url}${url.includes('?') ? '&' : '?'}updatedAt=${encodeURIComponent(version)}`;
}

/**
 * Relative assets and the entry point share the selected publication's directory. Publication paths are immutable;
 * pass `coverVersion` for a person's own game, whose cover file changes in place.
 */
export function gameCardUrls(id: string, api: string, cover: string | null, cleanPath: (file: string) => string, publicationId?: string, coverVersion?: string) {
  const base = `${api}/games/${id}/play/` + (publicationId ? `.publication/${publicationId}/` : '');
  const relative = cover && !/^(?:[a-z]+:|\/)/i.test(cover);
  return {
    playUrl: base + 'index.html',
    cover: relative ? versionedPlayAssetUrl(base + cleanPath(cover), publicationId ? undefined : coverVersion) : cover ?? null,
  };
}

/** Expose gallery fields without authoring metadata or account-specific state. */
export function templateGalleryCard(stored: GameCard, id: string, urls: Pick<GameCard, 'cover' | 'playUrl'>, publicationId?: string): GameCard {
  const { title, description, genre, style, setting, multiplayer, maxPlayers, orientation, playableAd,
    status, controls, i18n, tags, genreId, tagIds, badges, external, createdAt, updatedAt } = stored;
  if (i18n?.['pt-br']) i18n['pt-BR'] ??= i18n['pt-br'];
  return { id, title, description, genre, style, setting, multiplayer, maxPlayers, orientation, playableAd,
    status, controls, i18n, tags, genreId, tagIds, badges, external, createdAt, updatedAt, ...(stored.remix ? { remix: stored.remix } : {}), ...urls,
    source: 'template', templatePublicationId: publicationId, remixOf: stored.remixOf ?? null,
    plays: stored.plays ?? 0, likes: stored.likes ?? 0, dislikes: stored.dislikes ?? 0, reaction: 0, favorite: false };
}
export const gameHeroCoverIds = ['catch-fish', 'snow-dash-runner', 'daily-drift-3d'] as const;

export type GameGalleryPage = {
  hero?: GameHeroCover[];
  publicationId?: string;
  games: GameCard[];
  total: number;
  nextOffset: number | null;
  counts: Record<string, number>;
};

export function buildGameSearchDoc(game: GameCard, locale: string, translate = (label: string) => label): SearchDocumentInput {
  return {
    id: game.id,
    title: game.i18n?.[locale]?.title || game.title,
    subtitle: translate(gameGenreLabels[game.genre]),
    description: game.i18n?.[locale]?.description || game.description,
    tags: [game.genre, gameGenreLabels[game.genre], game.style, game.setting, ...(game.tags ?? []),
      ...taxonomySearchTerms(game, locale), ...(isTopEarningGame(game) ? [TOP_EARNING_TAG, translate('Top earning')] : [])],
    aliases: [game.title, game.description, ...Object.values(game.i18n ?? {}).flatMap(t => [t?.title ?? '', t?.description ?? ''])],
  };
}

export function gameGalleryPage(games: GameCard[], params: URLSearchParams): GameGalleryPage {
  const category = params.get('category') || 'all';
  const sort = params.get('sort') || 'relevance';
  const locale = params.get('locale') || 'en';
  const query = params.get('query')?.trim() || '';
  const offset = Number(params.get('offset') || 0);
  const limit = Number(params.get('limit') || 24);
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new RangeError('Invalid game gallery pagination');
  }
  const counts: Record<string, number> = { all: 0, mine: 0, portrait: 0, 'top-earning': 0 };
  const matches: GameCard[] = [];
  for (const g of games) {
    const keys: string[] = [];
    if (g.source === 'mine') keys.push('mine');
    else if (g.status === 'published') {
      keys.push('all', 'genre:' + galleryGenreId(g));
      if (isTopEarningGame(g)) keys.push('top-earning');
      if (g.orientation === 'portrait') keys.push('portrait');
    }
    for (const key of keys) counts[key] = (counts[key] || 0) + 1;
    if (keys.includes(category)) matches.push(g);
  }
  if (category === 'mine') matches.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  let ranked = query ? rankSearchResults(matches, query, g => buildGameSearchDoc(g, locale)).map(hit => hit.item) : matches;
  if (category !== 'mine') {
    if (sort === 'plays') ranked.sort((a, b) => b.plays - a.plays);
    else if (sort === 'newest') ranked.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    else if (!query) ranked = orderGameGalleryDefault(ranked, locale);
  }
  const items = ranked.slice(offset, offset + limit).map(({ i18n, ...game }) => {
    const translation = i18n?.[locale];
    return translation ? { ...game, i18n: { [locale]: translation } } : game;
  });
  // Hero art stays stable across filters and never requires sending the full index.
  let hero: GameHeroCover[] | undefined;
  if (offset === 0) {
    const published = games.filter(g => g.source !== 'mine' && g.status === 'published' && (g.cover || g.source === 'community'));
    const selected = new Set([
      ...published.filter(g => gameHeroCoverIds.some(id => id === g.id)),
      ...published.filter(isTopEarningGame).slice(0, 2),
      ...published.filter(g => !isTopEarningGame(g)).slice(0, 2),
    ]);
    hero = [...selected].map(({ id, cover, tags, badges }) => ({ id, cover, tags, badges }));
  }
  return { games: items, counts, hero, total: ranked.length, nextOffset: offset + limit < ranked.length ? offset + limit : null };
}
