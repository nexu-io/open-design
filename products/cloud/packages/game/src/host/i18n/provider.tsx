import { useLayoutEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { createI18n } from '@opendesignai/shell-sdk/react';
import type { Locale } from '../../../../../studio/src/i18n/manifest.ts';
import { catalog, ensureLocaleNamespaces } from '../../locales/catalog.ts';
import { getGameHost } from '../binding.ts';
import { retryLocale, snapshot, subscribe } from '../../locales/packs.ts';

const adapters = createI18n(catalog);
let active: Locale = 'en';

function ActiveLocale({ children }: { children: ReactNode }) {
  const { locale } = adapters.useI18n();
  useLayoutEffect(() => {
    active = locale;
    const retry = () => retryLocale(locale);
    const view = getGameHost().root.ownerDocument.defaultView;
    view?.addEventListener('online', retry);
    return () => { active = 'en'; view?.removeEventListener('online', retry); };
  }, [locale]);
  return children;
}

export function I18nProvider({ children, initialLocale }: { children: ReactNode; initialLocale?: Locale }) {
  return <adapters.I18nProvider initialLocale={initialLocale}><ActiveLocale>{children}</ActiveLocale></adapters.I18nProvider>;
}

export function useI18n() {
  const tools = adapters.useI18n();
  const revision = useSyncExternalStore(subscribe, snapshot, snapshot);
  return useMemo(() => ({ ...tools, revision, t: tools.t.bind(null) }), [tools, revision]);
}

export const gameI18n = { ...adapters, I18nProvider, useI18n };
export const readLocale = () => active;
export const ensureActiveLocaleNamespaces = (names: readonly string[]) => ensureLocaleNamespaces(active, names);
