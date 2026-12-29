import { parseAccept } from 'hono/utils/accept';
import { injectCloudPageMetadata, matchStudioLocale } from '../../packages/design-system/metadata.js';
import { parseLocalizedHtmlCommunityPath } from '../../shared/localized-html-community.ts';
import { injectLocalizedModelHubSeo, parseLocalizedModelHubPath } from '../../shared/localized-model-hub.ts';

export function localizeStudioDocument(html: string, pathname: string, origin: string, acceptLanguage?: string) {
  const htmlRoute = parseLocalizedHtmlCommunityPath(pathname);
  const locale = parseLocalizedModelHubPath(pathname)?.locale
    ?? (htmlRoute?.explicitLocalePrefix ? htmlRoute.locale : undefined)
    ?? matchStudioLocale(
      parseAccept(acceptLanguage ?? '').filter(({ q }) => q > 0).map(({ type }) => type),
    );
  return injectCloudPageMetadata(injectLocalizedModelHubSeo(html, pathname, origin), locale, pathname);
}
