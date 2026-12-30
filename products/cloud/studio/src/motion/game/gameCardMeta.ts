import { apiRelativePath, LEGACY_API_PREFIX } from '../../../../shared/api-paths';
import { gameGenreLabels, gameGenres, gameSettings, gameStyles, type GameBrief, type GameCard, type GameGenre, type GameSetting, type GameStyle } from '../../../../shared/game-contract';
import { gameResourceUrl } from '../../gameHostBoundary/api';

export const genreLabels: Record<GameGenre, string> = gameGenreLabels;
export const styleLabels: Record<GameStyle, string> = { pixel: 'Pixel art', minimal: 'Minimalist', ascii: 'ASCII art', voxel: 'Voxel', anime: 'Anime', '3d': '3D' };
export const settingLabels: Record<GameSetting, string> = { medieval: 'Medieval', cyberpunk: 'Cyberpunk', retro: 'Retro', modern: 'Modern', space: 'Outer space', fantasy: 'Fantasy' };
/** Descriptions of the scenes shown in the world setting picker. */
export const worldSettingLabels: Record<GameSetting, string> = {
  medieval: 'Medieval castle',
  cyberpunk: 'Cyberpunk city',
  retro: 'Retro arcade',
  modern: 'Modern city',
  space: 'Deep space',
  fantasy: 'Enchanted forest',
};
/** Example briefs for each genre and the generic game input placeholder. */
export const genrePlaceholders: Record<GameGenre | 'none', string> = {
  none: 'Describe the game you want to make',
  shooter: 'A wave shooter where you defend a space station',
  platformer: 'A pixel platformer with a boss fight at the end',
  story: 'A branching mystery told through letters',
  casual: 'A one-tap game you can play with one thumb',
  racing: 'A night-time street race with drifting',
  horror: 'A dark maze where something follows your torch',
  strategy: 'A tower defense game where you place turrets to stop enemy waves',
};

/** The brief sent to the Agent: chosen options first, then the user's words. */
export function composeBrief({ prompt, genre, style, setting, multiplayer }: GameBrief) {
  const parts = [style && `${styleLabels[style]} style`, multiplayer && 'with multiplayer', genre && genreLabels[genre], setting && `${settingLabels[setting]} setting`].filter(Boolean);
  return [parts.join(', '), prompt.trim()].filter(Boolean).join('. ');
}

// Covers and figures for the genre, style and setting pickers.
const optionArt = import.meta.glob('./art/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const art = (name: string) => optionArt[`./art/${name}.webp`] ?? null;
export const genreCovers = Object.fromEntries(gameGenres.map(genre => [genre, art('genre-' + genre)])) as Record<GameGenre, string | null>;
// See art/SOURCES.md for the generated genre figures and their provenance.
export const genreFigures = Object.fromEntries(gameGenres.map(genre => [genre, art('genre-figure-' + genre)])) as Record<GameGenre, string | null>;
export const styleCovers = Object.fromEntries(gameStyles.map(style => [style, art('style-' + style)])) as Record<GameStyle, string | null>;
export const settingCovers = Object.fromEntries(gameSettings.map(setting => [setting, art('setting-' + setting)])) as Record<GameSetting, string | null>;

export function gameTrialPath(id: string, templatePublicationId?: string) {
  const path = gameResourceUrl(`${LEGACY_API_PREFIX}/games/${encodeURIComponent(id)}/play/index.html`);
  return templatePublicationId ? `${path}?templatePublicationId=${encodeURIComponent(templatePublicationId)}` : path;
}

export function gameTrialPublication(url?: string) {
  if (!url || !apiRelativePath(url)?.startsWith('/games/')) return undefined;
  return new URL(url, 'https://studio.invalid').searchParams.get('templatePublicationId') || undefined;
}

// A relative cover is a file inside the game folder, served next to the game.
export const coverUrl = (game: Pick<GameCard, 'id' | 'cover'>) => game.cover && !game.cover.startsWith('/') && !/^(blob|data|https?):/.test(game.cover)
  ? gameResourceUrl(`${LEGACY_API_PREFIX}/games/${encodeURIComponent(game.id)}/play/${game.cover}`)
  : game.cover == null ? null : gameResourceUrl(game.cover.replace(/^\/api\//, `${LEGACY_API_PREFIX}/`));

export function formatPlays(value: number, locale: string) {
  return new Intl.NumberFormat(locale, { notation: value >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value);
}
