export const coreLocales = ['zh-CN', 'en-US', 'ja-JP', 'ko-KR'] as const;
export type CoreLocale = typeof coreLocales[number];

export const locales = [
  'zh-CN',
  'en-US',
  'ja-JP',
  'ko-KR',
  'de-DE',
  'es-ES',
  'fr-FR',
  'it-IT',
  'pt-BR',
  'ru-RU',
  'tr-TR',
] as const;
export type Locale = typeof locales[number];
export type LanguagePreference = Locale | 'system';

export function toCoreLocale(locale: Locale): CoreLocale {
  if (locale === 'zh-CN' || locale === 'en-US' || locale === 'ja-JP' || locale === 'ko-KR') {
    return locale;
  }
  return 'en-US';
}

export function withLocaleFallback<T>(
  entries: { 'zh-CN': T; 'en-US': T } & Partial<Record<Locale, T>>,
): Record<Locale, T> {
  const result = {} as Record<Locale, T>;
  for (const loc of locales) {
    result[loc] = entries[loc] ?? entries['en-US'];
  }
  return result;
}

export function matchLanguage(tag?: string | null): Locale | undefined {
  const raw = tag?.trim().toLowerCase();
  if (!raw) return undefined;
  const exact = locales.find(locale => locale.toLowerCase() === raw);
  if (exact) return exact;
  const base = raw.split(/[-_]/)[0];
  return locales.find(locale => locale.split('-')[0] === base);
}

export function systemLocale(): Locale {
  if (typeof navigator === 'undefined') return 'en-US';
  for (const tag of [...(navigator.languages ?? []), navigator.language]) {
    const locale = matchLanguage(tag);
    if (locale) return locale;
  }
  return 'en-US';
}

export const languageNames: Record<Locale, string> = {
  'zh-CN': '简体中文',
  'en-US': 'English',
  'ja-JP': '日本語',
  'ko-KR': '한국어',
  'de-DE': 'Deutsch',
  'es-ES': 'Español',
  'fr-FR': 'Français',
  'it-IT': 'Italiano',
  'pt-BR': 'Português (Brasil)',
  'ru-RU': 'Русский',
  'tr-TR': 'Türkçe',
};

export const systemLanguageLabel: Record<Locale, string> = {
  'zh-CN': '跟随系统',
  'en-US': 'System',
  'ja-JP': 'システム設定',
  'ko-KR': '시스템 설정',
  'de-DE': 'System',
  'es-ES': 'Sistema',
  'fr-FR': 'Système',
  'it-IT': 'Sistema',
  'pt-BR': 'Sistema',
  'ru-RU': 'Система',
  'tr-TR': 'Sistem',
};
