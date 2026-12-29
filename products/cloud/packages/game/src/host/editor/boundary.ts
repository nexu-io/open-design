import { useSyncExternalStore } from 'react';
import { isSimplifiedChineseLocale } from '../../../../../shared/game-publish-locale.ts';
import { getGameHost } from '../binding.ts';

export const embeddedEditors = false;
export function usePublishMarket(locale: string, explicit = true) {
  const { config } = getGameHost();
  const market = useSyncExternalStore(config.subscribe, config.market);
  // The shell supplies the chosen locale. The mounted catalog falls back to English.
  return explicit && isSimplifiedChineseLocale(locale) ? 'cn' : market ?? 'global';
}
