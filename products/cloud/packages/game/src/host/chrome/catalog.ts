import type { GameCard } from "../../../../../shared/game-contract";

// Hosted Game uses the paged gateway catalog. Never ship the local service's
// fallback HTML or substitute a different revision for an old bundled URL.
export const bundledGames: readonly GameCard[] = Object.freeze([]);

export async function loadBundledGameHtml(): Promise<never> {
  throw new Error("Failed to load templates");
}

export async function loadBundledCatalog() {
  return { bundledGames, loadBundledGameHtml };
}

export async function loadBundledGames() {
  return bundledGames;
}
