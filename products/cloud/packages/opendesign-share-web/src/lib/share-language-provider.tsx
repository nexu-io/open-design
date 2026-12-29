import * as React from 'react';
import { translateShareMessage, type I18nKey } from './i18n';
import { intlLocaleMap, LanguageContext, type TranslationParams } from './i18n-context';
import { supportedLocales, type Locale } from './i18n-locale-packs';

const STORAGE_KEY = 'vela-locale';

function normalizeLocale(raw: string | null | undefined): Locale | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if ((supportedLocales as readonly string[]).includes(trimmed)) return trimmed as Locale;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('zh-tw') || lower.startsWith('zh-hk') || lower.startsWith('zh-hant')) return 'zh-TW';
  if (lower.startsWith('zh')) return 'zh-CN';
  if (lower.startsWith('en')) return 'en-US';
  const short = lower.split('-')[0];
  if (short && (supportedLocales as readonly string[]).includes(short)) return short as Locale;
  return null;
}

function getInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'en-US';
  try {
    const saved = normalizeLocale(window.localStorage.getItem(STORAGE_KEY));
    if (saved) return saved;
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
  const nav = normalizeLocale(window.navigator.language);
  return nav ?? 'en-US';
}

function nextLocaleOnToggle(locale: Locale): Locale {
  if (locale === 'zh-CN' || locale === 'zh-TW') return 'en-US';
  if (locale === 'en-US') return 'zh-CN';
  return locale;
}

export function ShareLanguageProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = React.useState<Locale>(getInitialLocale);

  const setLocale = React.useCallback((nextLocale: Locale) => {
    setLocaleState(nextLocale);
    try {
      window.localStorage.setItem(STORAGE_KEY, nextLocale);
    } catch {
      // Ignore storage failures.
    }
    document.documentElement.lang = intlLocaleMap[nextLocale];
  }, []);

  React.useEffect(() => {
    document.documentElement.lang = intlLocaleMap[locale];
  }, [locale]);

  const toggleLocale = React.useCallback(() => {
    setLocale(nextLocaleOnToggle(locale));
  }, [locale, setLocale]);

  const t = React.useCallback(
    (key: I18nKey, params?: TranslationParams) => translateShareMessage(locale, key, params),
    [locale],
  );

  const formatMoney = React.useCallback((value: number | string) => String(value), []);

  const value = React.useMemo(
    () => ({ locale, setLocale, toggleLocale, t, formatMoney }),
    [locale, setLocale, toggleLocale, t, formatMoney],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}
