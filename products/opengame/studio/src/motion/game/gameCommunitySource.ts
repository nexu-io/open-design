import type { CommunityLocalePack } from '../../../../shared/game-community-page';
export { default as feedData } from '../../../../shared/game-community-feed.json';

// Standalone Studio can run against an older server or a local desktop install.
export const pagedCommunity = false;
const loaders = import.meta.glob('./community-feed-locales/*.json', { import: 'default' }) as Record<string, () => Promise<CommunityLocalePack>>;
export const loaderFor = (locale: string) => loaders[`./community-feed-locales/${locale}.json`];
