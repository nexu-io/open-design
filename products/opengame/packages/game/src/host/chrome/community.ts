import versions from 'virtual:game-locale/community';
import type { CommunityLocalePack } from '../../../../../shared/game-community-page.ts';
import { fetchLocaleJson } from '../../locales/packs.ts';

export { default as feedData } from 'virtual:game-locale/offline-feed';
export const pagedCommunity = true;

// Only unpaged snapshots need a separate translation pack.
export function loaderFor(locale: string) {
  if (!Object.hasOwn(versions, locale)) return;
  return () => fetchLocaleJson<CommunityLocalePack>(versions[locale]);
}
