// A closed public URL contract, not a catch-all locale prefix for Studio.
// Studio's route tests verify that this list matches the supported UI locales.
export const MODEL_HUB_LOCALES = ['en', 'zh-CN', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-BR', 'it', 'tr'] as const;
export type ModelHubLocale = typeof MODEL_HUB_LOCALES[number];
export const LOCALIZED_MODEL_HUB_SLUGS = ['nano-banana-3'] as const;
export type LocalizedModelHubSlug = typeof LOCALIZED_MODEL_HUB_SLUGS[number];

export function isLocalizedModelHubSlug(value: string | null | undefined): value is LocalizedModelHubSlug {
  return LOCALIZED_MODEL_HUB_SLUGS.some(slug => slug === value);
}

export function localizedModelHubPath(locale: ModelHubLocale, slug: LocalizedModelHubSlug): string {
  return `/${locale}/models/${slug}`;
}

export function parseLocalizedModelHubPath(pathname: string): { locale: ModelHubLocale; slug: LocalizedModelHubSlug } | null {
  const match = /^\/([^/]+)\/models\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  const segment = match[1] === 'zh' ? 'zh-CN' : match[1];
  const locale = MODEL_HUB_LOCALES.find(value => value === segment);
  const slug = match[2];
  return locale && isLocalizedModelHubSlug(slug) ? { locale, slug } : null;
}

export function legacyLocalizedModelHubSlug(pathname: string): LocalizedModelHubSlug | null {
  const match = /^\/(?:model-hub|models\/hub)\/([^/]+)\/?$/.exec(pathname);
  const slug = match?.[1];
  return isLocalizedModelHubSlug(slug) ? slug : null;
}

/** Replace only the pathname; query bytes, hash, and history state belong to the caller. */
export function localizedModelHubRedirect(pathname: string, search: string, hash: string, preferredLocale: ModelHubLocale): string | null {
  const localized = parseLocalizedModelHubPath(pathname);
  const legacy = legacyLocalizedModelHubSlug(pathname);
  const target = localized ? localizedModelHubPath(localized.locale, localized.slug)
    : legacy ? localizedModelHubPath(preferredLocale, legacy) : null;
  return target && target !== pathname ? target + search + hash : null;
}

export type ModelHubSeoLink = { rel: 'canonical' | 'alternate'; href: string; hreflang?: string };

export function localizedModelHubSeoLinks(pathname: string, origin: string): ModelHubSeoLink[] {
  const route = parseLocalizedModelHubPath(pathname);
  if (!route) return [];
  const href = (locale: ModelHubLocale) => new URL(localizedModelHubPath(locale, route.slug), origin).href;
  return [
    { rel: 'canonical', href: href(route.locale) },
    ...MODEL_HUB_LOCALES.map(locale => ({ rel: 'alternate' as const, hreflang: locale, href: href(locale) })),
    { rel: 'alternate', hreflang: 'x-default', href: href('en') },
  ];
}

/** The pre-hydration document and the hydrated route advertise the same canonical variants. */
export function injectLocalizedModelHubSeo(html: string, pathname: string, origin: string): string {
  const locale = parseLocalizedModelHubPath(pathname)?.locale;
  if (!locale) return html;
  const links = localizedModelHubSeoLinks(pathname, origin)
    .map(({ rel, href, hreflang }) => `<link data-localized-model-hub rel="${rel}" href="${href}"${hreflang ? ` hreflang="${hreflang}"` : ''}>`)
    .join('');
  return html.replace(/(<html\b[^>]*\blang=")[^"]*"/, `$1${locale}"`).replace('</head>', `${links}</head>`);
}
