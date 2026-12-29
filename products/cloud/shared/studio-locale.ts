const STUDIO_TO_LANDING_LOCALE = {
  en: 'en',
  'zh-CN': 'zh',
  ja: 'ja',
  ko: 'ko',
  de: 'de',
  fr: 'fr',
  ru: 'ru',
  es: 'es',
  'pt-BR': 'pt-br',
  it: 'it',
  tr: 'tr',
} as const;

export type StudioLocale = keyof typeof STUDIO_TO_LANDING_LOCALE;
export type LandingLocale = (typeof STUDIO_TO_LANDING_LOCALE)[StudioLocale];

const LANDING_TO_STUDIO_LOCALE: Readonly<Record<LandingLocale, StudioLocale>> = {
  en: 'en',
  zh: 'zh-CN',
  ja: 'ja',
  ko: 'ko',
  de: 'de',
  fr: 'fr',
  ru: 'ru',
  es: 'es',
  'pt-br': 'pt-BR',
  it: 'it',
  tr: 'tr',
};

export function studioLocaleToLandingLocale(locale: StudioLocale): LandingLocale {
  return STUDIO_TO_LANDING_LOCALE[locale];
}

export function landingLocaleToStudioLocale(value: string | null | undefined): StudioLocale | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const normalized = trimmed.toLowerCase().replaceAll('_', '-');
  if (Object.hasOwn(LANDING_TO_STUDIO_LOCALE, normalized)) {
    return LANDING_TO_STUDIO_LOCALE[normalized as LandingLocale];
  }
  // Accept standard BCP-47 variants emitted by handoff links or legacy storage
  // (e.g. zh-CN, zh-Hans, zh-TW, en-US, ja-JP, pt-BR, pt), matching od-landing's normalizeLocale.
  const primary = normalized.split('-')[0];
  if (primary === 'pt') return 'pt-BR';
  if (Object.hasOwn(LANDING_TO_STUDIO_LOCALE, primary)) {
    return LANDING_TO_STUDIO_LOCALE[primary as LandingLocale];
  }
  return undefined;
}

/** Normalize any UI or BCP-47 locale tag (e.g. `zh`, `zh-Hans`, `pt-br`, `ja-JP`) to a supported Studio locale, defaulting to `en`. */
export function normalizeStudioLocale(value: string | null | undefined): StudioLocale {
  return landingLocaleToStudioLocale(value) ?? 'en';
}

/** True when `value` normalizes to Simplified Chinese (`zh-CN`, `zh`, `zh-Hans`, `zh_CN`, etc.). */
export function isChineseLocale(value: string | null | undefined): boolean {
  return normalizeStudioLocale(value) === 'zh-CN';
}
