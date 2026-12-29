import { bundledGames } from './gameBundledCatalog';
import { readRemixSpec, type GameSkinTemplate } from './gameSkins';

const templates = new Map<string, GameSkinTemplate | null>();

/** The looks and numbers a built-in template declares, or null when it declares none. */
export function remixTemplateFor(gameId: string | null | undefined): GameSkinTemplate | null {
  if (!gameId) return null;
  if (!templates.has(gameId)) templates.set(gameId, readRemixSpec(bundledGames.find(game => game.id === gameId)));
  return templates.get(gameId) ?? null;
}
