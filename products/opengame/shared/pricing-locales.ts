const LANDING_PRICING_LOCALES = [
  'zh',
  'ja',
  'ko',
  'de',
  'fr',
  'ru',
  'es',
  'pt-br',
  'it',
  'tr',
] as const;

const LOCALE_PREFIX_BY_TAG: Record<string, string> = {
  zh: '/zh',
  'zh-cn': '/zh',
  'zh-hans': '/zh',
  'zh-tw': '/zh',
  'zh-hant': '/zh',
  ja: '/ja',
  'ja-jp': '/ja',
  ko: '/ko',
  'ko-kr': '/ko',
  de: '/de',
  fr: '/fr',
  ru: '/ru',
  es: '/es',
  pt: '/pt-br',
  'pt-br': '/pt-br',
  it: '/it',
  tr: '/tr',
};

export const LOCALIZED_PRICING_PREFIXES = LANDING_PRICING_LOCALES.map(
  (locale) => `/${locale}/pricing`,
);

export function pricingLocalePrefix(locale: string | undefined): string {
  const norm = (locale ?? '').trim().toLowerCase();
  if (!norm) return '';
  return LOCALE_PREFIX_BY_TAG[norm] ?? LOCALE_PREFIX_BY_TAG[norm.split('-')[0]] ?? '';
}

/** Canonicalize only final links to the public site. AMR ticket paths and other origins keep their own routing. */
export function canonicalPricingHref(url: URL): string {
  if (url.origin !== 'https://open-design.ai' ||
      (url.pathname !== '/pricing' && !LOCALIZED_PRICING_PREFIXES.includes(url.pathname))) {
    return url.href;
  }
  const canonical = new URL(url.href);
  canonical.pathname += '/';
  return canonical.href;
}
