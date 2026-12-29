import { readPublicBase } from '../../../shared/public-base';
import type { Locale } from '../i18n/I18n';

const productionSite = 'https://open-design.ai';

export function siteOrigin(): string {
  return readPublicBase()?.origin ?? productionSite;
}

const routerLanguages: Partial<Record<Locale, string>> = { 'zh-CN': 'zh', ja: 'ja' };

// Match the landing shell's corouterUrl. Only English, Chinese and Japanese have Router pages.
export function routerUrl(locale: Locale): string | null {
  const configured = import.meta.env?.VITE_ROUTER_ORIGIN;
  const origin = configured ?? (siteOrigin() === productionSite ? 'https://router.open-design.ai' : '');
  if (!URL.canParse(origin)) return null;
  const url = new URL(origin);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null;
  const language = routerLanguages[locale] ?? 'en';
  return url.origin + (language === 'en' ? '/' : '/' + language + '/') + '?od_locale=' + language;
}

const OPEN_DESIGN_LOCALE_PREFIX: Partial<Record<Locale, string>> = {
  'zh-CN': '/zh',
  ja: '/ja',
  ko: '/ko',
  de: '/de',
  fr: '/fr',
  ru: '/ru',
  es: '/es',
  'pt-BR': '/pt-br',
  it: '/it',
  tr: '/tr',
};

export function openDesignLocalizedUrl(locale: Locale, path: string): string {
  return `${siteOrigin()}${OPEN_DESIGN_LOCALE_PREFIX[locale] ?? ''}${path}`;
}
