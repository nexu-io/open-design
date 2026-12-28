import { resolvePublishMarket } from './publishAudience';

export function usePublishMarket(locale: string, explicit?: boolean) {
  return resolvePublishMarket(locale, { localeExplicit: explicit });
}
