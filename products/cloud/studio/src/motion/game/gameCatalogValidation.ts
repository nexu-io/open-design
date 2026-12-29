import { gameGenres, gameSettings, gameStyles, isListedGameTemplate, type GameCard, type GameCatalog } from '../../../../shared/game-contract';

function optionalText(value: unknown): boolean {
  return value == null || typeof value === 'string';
}

function validTranslations(i18n: GameCard['i18n']): boolean {
  if (i18n == null) return true;
  return typeof i18n === 'object' && !Array.isArray(i18n) && Object.values(i18n).every(entry =>
    entry != null && typeof entry === 'object' && !Array.isArray(entry)
    && [entry.title, entry.description, entry.controls].every(optionalText));
}

function isGameCardSummary(game: GameCard): boolean {
  return typeof game?.id === 'string' && typeof game.title === 'string'
    && gameGenres.includes(game.genre)
    && ['draft', 'building', 'ready', 'published', 'failed'].includes(game.status)
    && typeof game.playUrl === 'string'
    && [game.cover, game.description, game.controls, game.genreId, game.templatePublicationId].every(optionalText)
    && validTranslations(game.i18n)
    && (game.external == null || (typeof game.external.url === 'string'
      && [game.external.author, game.external.model, game.external.postUrl].every(optionalText)))
    && [game.plays, game.likes, game.dislikes].every(count => count == null || Number.isFinite(count))
    && (game.source === 'template' || game.source === 'community' || game.source === 'mine')
    && [game.tags, game.badges, game.tagIds].every(tags => tags == null || (Array.isArray(tags) && tags.every(tag => typeof tag === 'string')));
}

const isoDate = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export function gameTimestamp(value: unknown): number | null {
  if (typeof value !== 'string' || !isoDate.test(value)) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  // Date.parse rolls impossible dates into the next month. Check the local date before applying its offset.
  const day = Number(value.slice(8, 10));
  if (day > 28 && new Date(value.slice(0, 10)).getUTCDate() !== day) return null;
  return time;
}

export function gamesByDate(games: readonly GameCard[], field: 'createdAt' | 'updatedAt'): GameCard[] {
  // Bundled cards and live updates can bypass catalog normalization. Parse once per card, before sorting.
  return games.map(game => {
    const time = gameTimestamp(game[field]);
    const card = time === null && game[field] !== '' ? { ...game, [field]: '' } : game;
    return { game: card, time: time ?? Number.MIN_SAFE_INTEGER };
  }).sort((a, b) => b.time - a.time).map(item => item.game);
}

export function normalizeGameSummaries(games: GameCard[]): GameCard[] {
  // Keep partial summaries usable for text rendering and sort undated games last.
  return games.filter(isGameCardSummary).map(game => {
    const style = game.style != null && !gameStyles.includes(game.style) ? null : game.style;
    const setting = game.setting != null && !gameSettings.includes(game.setting) ? null : game.setting;
    const createdAt = gameTimestamp(game.createdAt) === null ? '' : game.createdAt;
    const updatedAt = gameTimestamp(game.updatedAt) === null ? '' : game.updatedAt;
    if (createdAt === game.createdAt && updatedAt === game.updatedAt
      && game.description != null && game.controls != null && style === game.style && setting === game.setting) return game;
    return {
      ...game, style, setting, createdAt, updatedAt,
      description: game.description ?? '',
      controls: game.controls ?? '',
    };
  });
}

export function normalizeGameCatalog(catalog: GameCatalog): GameCatalog {
  // Let callers retain their last good or bundled catalog on a malformed refresh.
  if (!Array.isArray(catalog?.games)) throw new Error('Invalid game catalog');
  const games = normalizeGameSummaries(catalog.games)
    .filter(game => game.source !== 'template' || isListedGameTemplate(game.id));
  return { ...catalog, games };
}
