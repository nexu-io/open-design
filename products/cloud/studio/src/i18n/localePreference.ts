import { getCachedCloudDisklessMode } from '../utils/cloudRuntime';
import {
  LANDING_LOCALE_QUERY_PARAM,
  LANDING_LOCALE_STORAGE_KEY,
  LEGACY_LOCALE_QUERY_PARAM,
  LOCALE_STORAGE_KEY,
  landingLocaleToStudioLocale,
  readInitialLocaleChoice,
  readQueryLocale,
  readSavedLandingLocale,
  readSavedStudioLocale,
  resolveLocaleChoice,
  studioLocaleToLandingLocale,
} from './initialLocale';
import type { Locale } from './manifest';

export { LANDING_LOCALE_STORAGE_KEY, LOCALE_STORAGE_KEY } from './initialLocale';

function writeStorageItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch { /* Private browsing or storage quota limits must not break switching. */ }
}

export function persistLocalePreference(locale: Locale): void {
  writeStorageItem(LOCALE_STORAGE_KEY, locale);
  writeStorageItem(LANDING_LOCALE_STORAGE_KEY, studioLocaleToLandingLocale(locale));
}

export function syncStartupLocalePreference(): void {
  const queryLocale = readQueryLocale();
  if (queryLocale) {
    persistLocalePreference(queryLocale);
    try {
      if (typeof location !== 'undefined' && typeof history !== 'undefined' && typeof history.replaceState === 'function') {
        const params = new URLSearchParams(location.search);
        if (params.has(LANDING_LOCALE_QUERY_PARAM) || params.has(LEGACY_LOCALE_QUERY_PARAM)) {
          params.delete(LANDING_LOCALE_QUERY_PARAM);
          params.delete(LEGACY_LOCALE_QUERY_PARAM);
          const nextSearch = params.toString();
          const nextUrl = `${location.pathname}${nextSearch ? `?${nextSearch}` : ''}${location.hash}`;
          history.replaceState(history.state, '', nextUrl);
        }
      }
    } catch { /* Restricted history environments still keep the resolved locale. */ }
    return;
  }
  const landingLocale = readSavedLandingLocale();
  if (landingLocale && readSavedStudioLocale() !== landingLocale) {
    writeStorageItem(LOCALE_STORAGE_KEY, landingLocale);
  }
}

export function readLocaleChoice() {
  return readInitialLocaleChoice(getCachedCloudDisklessMode());
}

export function storageLocaleChoice(value: string | null) {
  return resolveLocaleChoice(value, getCachedCloudDisklessMode());
}

export function landingStorageLocaleChoice(value: string | null) {
  const mapped = landingLocaleToStudioLocale(value);
  if (mapped) return { locale: mapped, explicit: true };
  return resolveLocaleChoice(readSavedStudioLocale() ?? null, getCachedCloudDisklessMode());
}

export function readLocale(): Locale {
  return readLocaleChoice().locale;
}
