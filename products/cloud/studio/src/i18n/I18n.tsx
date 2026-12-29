import { htmlCommunityAvailable } from '../utils/htmlCommunityAvailable';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ensureActiveLocaleNamespaces,
  ensureLocaleLoaded,
  ensureLocaleNamespaces,
  getActivatedI18nNamespaces,
  isLocale,
  isLocaleLoaded,
  languages,
  setActiveLocale,
  subscribeLocaleUpdates,
  translate,
  type I18nNamespace,
  type Locale,
  type MessageValues,
} from './messages';
import { pageMetadata } from '../../../packages/design-system/metadata.js';
import { parseLocalizedHtmlCommunityPath } from '../../../shared/localized-html-community';
export {
  languages,
  isLocale,
  isLocaleLoaded,
  ensureLocaleLoaded,
  ensureLocaleNamespaces,
  ensureActiveLocaleNamespaces,
  translate,
  sourceMessage,
} from './messages';
export type { Locale, I18nNamespace, MessageValues, Translate } from './messages';
import {
  LANDING_LOCALE_STORAGE_KEY,
  LOCALE_STORAGE_KEY,
  landingStorageLocaleChoice,
  persistLocalePreference,
  readLocaleChoice,
  storageLocaleChoice,
  syncStartupLocalePreference,
} from './localePreference';
export { LOCALE_STORAGE_KEY, readLocale, readLocaleChoice } from './localePreference';
import { syncDesktopLocale } from '../utils/platformHost';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
function languageTools(locale: Locale) {
  return {
    locale,
    t: (message: string, values?: MessageValues, context?: string) => translate(locale, message, values, context),
    formatDate: (date: number | Date, options?: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, options).format(date),
    formatNumber: (number: number, options?: Intl.NumberFormatOptions) => new Intl.NumberFormat(locale, options).format(number),
  };
}

type RouteLocaleChange = (next: Locale) => void;

// Standalone upstream components keep English unless a product host provides a locale.
const I18nContext = createContext({
  ...languageTools('en'),
  localeExplicit: true,
  setLocale: (_locale: Locale) => {},
  setRouteLocale: (_locale: Locale, _onChange: RouteLocaleChange) => {},
  clearRouteLocale: () => {},
});
export const useI18n = () => useContext(I18nContext);

const routeMetadataListeners = new Set<() => void>();

export function notifyRouteMetadataChange(): void {
  for (const listener of routeMetadataListeners) listener();
}

export function I18nProvider({ children, initialLocale, initialRouteLocale }: {
  children: ReactNode;
  initialLocale?: Locale;
  initialRouteLocale?: Locale;
}) {
  const cloudDiskless = useCloudDisklessMode();
  const initialChoice = useMemo(
    () => (initialLocale ? { locale: initialLocale, explicit: true } : readLocaleChoice()),
    // Initial mount reads persisted/browser locale once unless initialLocale is supplied.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [locale, updateLocale] = useState<Locale>(initialRouteLocale ?? initialChoice.locale);
  const [localeExplicit, setLocaleExplicit] = useState<boolean>(initialRouteLocale !== undefined || initialChoice.explicit);
  // The opt-in editorial route override must not replace the user's preference.
  const preferredChoice = useRef(initialChoice);
  const routeOverride = useRef<{ onChange?: RouteLocaleChange } | null>(initialRouteLocale ? {} : null);
  const [loadedVersion, setLoadedVersion] = useState(0);
  const requestSeq = useRef(0);

  useEffect(() => {
    if (!initialLocale) syncStartupLocalePreference();
    // Align storage once on mount when the provider resolves its own startup preference.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setActiveLocale(locale);
  }, [locale]);

  useEffect(() => subscribeLocaleUpdates(() => {
    setLoadedVersion(version => version + 1);
  }), []);

  const applyLocale = useCallback((next: Locale) => {
    const seq = ++requestSeq.current;
    const requiredNamespaces = getActivatedI18nNamespaces();
    if (isLocaleLoaded(next, requiredNamespaces)) {
      setActiveLocale(next);
      updateLocale(next);
      return;
    }
    // Keep the currently rendered locale painted while the target locale chunks
    // download so switching languages never flashes raw English fallback copy.
    void ensureLocaleNamespaces(next, requiredNamespaces)
      .then(() => {
        if (requestSeq.current !== seq) return;
        setActiveLocale(next);
        updateLocale(next);
        setLoadedVersion(version => version + 1);
      })
      .catch(() => { /* Keep the active locale intact if chunk loading fails. */ });
  }, []);

  const setRouteLocale = useCallback((next: Locale, onChange: RouteLocaleChange) => {
    routeOverride.current = { onChange };
    setLocaleExplicit(true);
    applyLocale(next);
  }, [applyLocale]);

  const clearRouteLocale = useCallback(() => {
    if (!routeOverride.current) return;
    routeOverride.current = null;
    const preferred = preferredChoice.current;
    setLocaleExplicit(preferred.explicit);
    applyLocale(preferred.locale);
  }, [applyLocale]);

  const setLocale = useCallback((next: Locale) => {
    if (!isLocale(next)) return;
    persistLocalePreference(next);
    preferredChoice.current = { locale: next, explicit: true };
    setLocaleExplicit(true);
    const onRouteChange = routeOverride.current?.onChange;
    if (onRouteChange) onRouteChange(next);
    else applyLocale(next);
  }, [applyLocale]);

  useEffect(() => {
    const requiredNamespaces = getActivatedI18nNamespaces();
    if (isLocaleLoaded(locale, requiredNamespaces)) return;
    let cancelled = false;
    void ensureLocaleNamespaces(locale, requiredNamespaces)
      .then(() => {
        if (!cancelled) setLoadedVersion(version => version + 1);
      })
      .catch(() => { /* Fallback to English source keys if the initial chunk fails. */ });
    return () => { cancelled = true; };
  }, [locale]);

  useEffect(() => {
    const syncMetadata = () => {
      document.documentElement.lang = locale;
      // Expose the canonical 11-locale Prism code on <html> so non-URL-locale Prism Visual
      // sessions resolve the active SPA language immediately without route prefixes.
      const prismLocale = locale === 'zh-CN' ? 'zh' : locale === 'pt-BR' ? 'pt-br' : locale.toLowerCase();
      document.documentElement.setAttribute('data-prism-locale', prismLocale);
      syncDesktopLocale(locale);
      const pathname = typeof window !== 'undefined' ? (window.location?.pathname ?? '/') : '/';
      const isHtmlCommunityRoute =
        typeof window !== 'undefined'
        && htmlCommunityAvailable() && parseLocalizedHtmlCommunityPath(pathname) !== null;
      if (isHtmlCommunityRoute) return;
      const metadata = pageMetadata(locale, cloudDiskless, pathname);
      document.title = metadata.title;
      for (const attribute of ['name', 'property'] as const) {
        for (const [key, value] of Object.entries(metadata[attribute])) {
          let element = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
          if (!element) {
            element = document.createElement('meta');
            element.setAttribute(attribute, key);
            document.head.append(element);
          }
          element.content = value;
        }
      }
    };
    syncMetadata();
    window.addEventListener('popstate', syncMetadata);
    routeMetadataListeners.add(syncMetadata);
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea && event.storageArea !== localStorage) return;
      if (event.key === LOCALE_STORAGE_KEY || event.key === null) {
        const preferred = storageLocaleChoice(event.newValue);
        preferredChoice.current = preferred;
        if (routeOverride.current) return;
        setLocaleExplicit(preferred.explicit);
        applyLocale(preferred.locale);
        return;
      }
      if (event.key === LANDING_LOCALE_STORAGE_KEY) {
        const preferred = landingStorageLocaleChoice(event.newValue);
        preferredChoice.current = preferred;
        if (routeOverride.current) return;
        setLocaleExplicit(preferred.explicit);
        applyLocale(preferred.locale);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('popstate', syncMetadata);
      routeMetadataListeners.delete(syncMetadata);
      window.removeEventListener('storage', onStorage);
    };
  }, [locale, applyLocale, cloudDiskless]);

  const value = useMemo(() => ({ ...languageTools(locale), localeExplicit, setLocale, setRouteLocale, clearRouteLocale }),
    [locale, localeExplicit, setLocale, setRouteLocale, clearRouteLocale, loadedVersion]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
