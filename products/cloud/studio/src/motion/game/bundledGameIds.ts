declare const __COMMUNITY_GAME_IDS__: readonly string[] | undefined;

const communityGameIds = new Set(typeof __COMMUNITY_GAME_IDS__ !== 'undefined' ? __COMMUNITY_GAME_IDS__ : []);

export function isCommunityGameId(id: string): boolean {
  return communityGameIds.has(id);
}

declare const __BUNDLED_GAME_IDS__: readonly string[] | undefined;

const bundledGameIdSet = new Set<string>(
  typeof __BUNDLED_GAME_IDS__ !== 'undefined' ? __BUNDLED_GAME_IDS__ : [],
);

export function isBundledGameId(id: string): boolean {
  return bundledGameIdSet.has(id);
}
