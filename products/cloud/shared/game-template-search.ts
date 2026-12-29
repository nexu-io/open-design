import { listCommunityShowcaseCards } from './community-games.ts';
import type { GameCard } from './game-contract.ts';
import { galleryGenreId } from './game-gallery.ts';
import { searchGameCatalog } from './game-search.ts';

/** Search the same built-in and community template catalog in local and Cloud Agent calls. */
export function searchGameTemplateCards(games: readonly GameCard[], options: { query?: string; category?: string }) {
  const builtIn = games.filter(game => game.source === 'template');
  const ids = new Set(builtIn.map(game => game.id));
  const catalog = [...builtIn, ...listCommunityShowcaseCards().filter(card => !ids.has(card.id))];
  const genre = options.category?.startsWith('genre:') ? options.category.slice(6) : undefined;
  const scoped = genre === undefined ? catalog : catalog.filter(game => galleryGenreId(game) === genre);
  return { ...searchGameCatalog(scoped, options.query), catalogTotal: catalog.length };
}
