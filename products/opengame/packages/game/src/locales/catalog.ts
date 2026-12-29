import { metadata } from 'virtual:game-locale/catalog';
import type { Locale, MessageValues } from '../../../../studio/src/i18n/manifest.ts';
import { languages } from '../host/i18n/manifest.ts';
import { dictionaries, ensureLocaleLoaded, isLocaleLoaded, lookup } from './packs.ts';

export { isKnownMessage } from './known.ts';
export { ensureLocaleLoaded, ensureLocaleNamespaces, isLocaleLoaded } from './packs.ts';
const plurals = new Map(languages.map(({ locale }) => [locale, new Intl.PluralRules(locale)]));
const ambiguous = new Set(metadata.ambiguous);

export function sourceMessage(message: string, locale: Locale = 'zh-CN') {
  if (ambiguous.has(message)) return message;
  if (Object.hasOwn(metadata.reverse, message)) return metadata.reverse[message];
  const preferred = (locale !== 'en' ? dictionaries.get(locale)?.reverse.get(message) : undefined) ?? dictionaries.get('zh-CN')?.reverse.get(message);
  if (preferred) return preferred;
  for (const { locale: other } of languages) {
    const key = other !== 'en' && dictionaries.get(other)?.reverse.get(message);
    if (key) return key;
  }
  return message;
}

export function translate(locale: Locale, message: string, values: MessageValues = {}, context?: string) {
  const key = sourceMessage(message, locale);
  const value = (context ? lookup(locale, `${key} (${context})`) : undefined) ?? lookup(locale, key);
  const category = typeof values.count === 'number' ? plurals.get(locale)?.select(values.count) ?? 'other' : 'other';
  let text = typeof value === 'string' ? value : value?.[category] ?? value?.other ?? key;
  if (locale === 'en' && category === 'one' && Object.hasOwn(metadata.singular, key)) text = metadata.singular[key];
  return text.replace(/\{(\w+)\}/g, (match, name: string) => values[name] === undefined ? match : String(values[name]));
}

export const catalog = { languages, translate, sourceMessage, isLocaleLoaded,
  // fail-open: The shell must still switch locale if only the offline dictionary is available.
  ensureLocaleLoaded: (locale: Locale) => ensureLocaleLoaded(locale).catch(() => undefined),
};
