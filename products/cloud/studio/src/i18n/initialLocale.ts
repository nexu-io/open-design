import {
  isChineseLocale,
  landingLocaleToStudioLocale,
  normalizeStudioLocale,
  studioLocaleToLandingLocale,
  type LandingLocale,
  type StudioLocale,
} from '../../../shared/studio-locale';
import { isLocale, type Locale } from './manifest';

export const LOCALE_STORAGE_KEY = 'motion.studio.locale';
export const LANDING_LOCALE_STORAGE_KEY = 'od.preferredLocale';
export const LANDING_LOCALE_QUERY_PARAM = 'od_locale';
export const LEGACY_LOCALE_QUERY_PARAM = 'locale';

export {
  isChineseLocale,
  landingLocaleToStudioLocale,
  normalizeStudioLocale,
  studioLocaleToLandingLocale,
  type LandingLocale,
  type StudioLocale,
};

function browserLocale(): Locale | undefined {
  if (typeof navigator === 'undefined') return undefined;
  const preferred = navigator.languages?.length ? navigator.languages : [navigator.language];
  // This also runs inline before Studio loads. Keep page metadata out of the boot bundle.
  for (const language of preferred) {
    const match = landingLocaleToStudioLocale(language);
    if (match) return match;
  }
  return undefined;
}

function readStorageItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch { /* Private browsing can deny storage. */ }
  return null;
}

export function readQueryLocale(): Locale | undefined {
  const search = typeof location !== 'undefined' ? location.search : '';
  if (!search) return undefined;
  try {
    const params = new URLSearchParams(search);
    return (
      landingLocaleToStudioLocale(params.get(LANDING_LOCALE_QUERY_PARAM))
      ?? landingLocaleToStudioLocale(params.get(LEGACY_LOCALE_QUERY_PARAM))
    );
  } catch {
    return undefined;
  }
}

export function readSavedLandingLocale(): Locale | undefined {
  return landingLocaleToStudioLocale(readStorageItem(LANDING_LOCALE_STORAGE_KEY));
}

export function readSavedStudioLocale(): Locale | undefined {
  const saved = readStorageItem(LOCALE_STORAGE_KEY);
  return isLocale(saved) ? saved : undefined;
}

export function resolveLocaleChoice(saved: string | null, _cloud: boolean): { locale: Locale; explicit: boolean } {
  if (isLocale(saved)) return { locale: saved, explicit: true };
  const detected = browserLocale();
  const locale: Locale = detected ?? 'en';
  return { locale, explicit: Boolean(detected) };
}

export function readInitialLocaleChoice(cloud: boolean): { locale: Locale; explicit: boolean } {
  const query = readQueryLocale();
  if (query) return { locale: query, explicit: true };
  // Studio writes both `motion.studio.locale` and `od.preferredLocale` together on every switch,
  // whereas open-design.ai only updates `od.preferredLocale`. When both exist and differ,
  // `od.preferredLocale` carries the more recent landing-site switch.
  const landing = readSavedLandingLocale();
  if (landing) return { locale: landing, explicit: true };
  return resolveLocaleChoice(readStorageItem(LOCALE_STORAGE_KEY), cloud);
}
