import { parseAccept } from 'hono/utils/accept';
import { injectCloudPageMetadata, matchStudioLocale } from '../../packages/design-system/metadata.js';
import { injectLocalizedModelHubSeo, parseLocalizedModelHubPath } from '../../shared/localized-model-hub.ts';

export function localizeStudioDocument(html: string, pathname: string, origin: string, acceptLanguage?: string) {
  const locale = parseLocalizedModelHubPath(pathname)?.locale ?? matchStudioLocale(
    parseAccept(acceptLanguage ?? '').filter(({ q }) => q > 0).map(({ type }) => type),
  );
  return injectCloudPageMetadata(injectLocalizedModelHubSeo(html, pathname, origin), locale);
}
