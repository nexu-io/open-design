declare const __BUNDLED_GAME_IDS__: readonly string[] | undefined;

const bundledGameIdSet = new Set<string>(
  typeof __BUNDLED_GAME_IDS__ !== 'undefined' ? __BUNDLED_GAME_IDS__ : [],
);

export function isBundledGameId(id: string): boolean {
  return bundledGameIdSet.has(id);
}
