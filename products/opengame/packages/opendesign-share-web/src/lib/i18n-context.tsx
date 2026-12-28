import * as React from "react";
import type { I18nKey } from "./i18n";
import type { Locale } from "./i18n-locale-packs";
export type { I18nKey } from "./i18n";
export type { Locale } from "./i18n-locale-packs";
export type TranslationParams = Record<string, string | number>;

interface LanguageContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  t: (key: I18nKey, params?: TranslationParams) => string;
  formatMoney: (value: number | string) => string;
}

export const LanguageContext = React.createContext<
  LanguageContextValue | undefined
>(undefined);

export const intlLocaleMap: Record<Locale, string> = {
  "zh-CN": "zh-CN",
  "en-US": "en-US",
  "zh-TW": "zh-TW",
  pt: "pt-PT",
  es: "es-ES",
  ru: "ru-RU",
  fr: "fr-FR",
  ko: "ko-KR",
  de: "de-DE",
  ja: "ja-JP",
};

export function useI18n() {
  const context = React.useContext(LanguageContext);
  if (!context) {
    throw new Error("useI18n must be used within LanguageProvider");
  }
  return context;
}

export function formatTranslationTemplate(
  template: string,
  params?: TranslationParams,
) {
  if (!params) return template;
  let formatted = template;
  for (const [paramKey, value] of Object.entries(params)) {
    formatted = formatted.split(`{${paramKey}}`).join(String(value));
  }
  return formatted;
}
