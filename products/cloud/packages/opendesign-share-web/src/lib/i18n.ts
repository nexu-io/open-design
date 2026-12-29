import shareMessages from './share-messages.json';
import type { Locale } from './i18n-locale-packs';

export type I18nKey = keyof (typeof shareMessages)['en-US'];

export const messages = shareMessages as Record<Locale, Record<I18nKey, string>>;

export function translateShareMessage(
  locale: Locale,
  key: I18nKey,
  params?: Record<string, string | number>,
): string {
  const dict = messages[locale] ?? messages['en-US'];
  let template = dict[key] ?? messages['en-US'][key] ?? String(key);
  if (params) {
    for (const [paramKey, paramValue] of Object.entries(params)) {
      template = template.replaceAll(`{${paramKey}}`, String(paramValue));
    }
  }
  return template;
}
