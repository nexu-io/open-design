import catalogUrl from './gameBundledCatalog.ts?url';
import type { bundledGames, loadBundledGameHtml } from './gameBundledCatalog';
import type { GameCard } from '../../../../shared/game-contract';

type BundledCatalog = {
  bundledGames: typeof bundledGames;
  loadBundledGameHtml: typeof loadBundledGameHtml;
};
let catalogLoad: Promise<BundledCatalog> | undefined;
let catalogAttempt = 0;

export function loadBundledCatalog(): Promise<BundledCatalog> {
  // Browsers cache failed module loads by URL. Share an in-flight attempt and
  // retry once with a fresh URL, leaving the next interaction free to try again.
  const load = (): Promise<BundledCatalog> => {
    // Only production builds emit a compiled chunk URL. Let Vite resolve the
    // source module on the first development load, including file-based runners.
    if (import.meta.env.DEV && catalogAttempt === 0) {
      catalogAttempt++;
      return import('./gameBundledCatalog');
    }
    const url = new URL(catalogUrl, import.meta.url);
    if (catalogAttempt > 0) url.searchParams.set('retry', String(catalogAttempt));
    catalogAttempt++;
    return import(/* @vite-ignore */ url.href);
  };
  return catalogLoad ??= load().catch(load).catch(error => {
    catalogLoad = undefined;
    throw error;
  });
}

export const loadBundledGames = async (): Promise<GameCard[]> => (await loadBundledCatalog()).bundledGames;
