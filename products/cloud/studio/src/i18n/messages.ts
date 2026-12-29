import { knownMessageDeltas, legacyZhReverse } from 'virtual:openmotion-i18n/meta';
import {
  I18N_NAMESPACES,
  NON_ENGLISH_LOCALES,
  hashMessageKey,
  isLocale,
  languages,
  type I18nNamespace,
  type Locale,
  type Message,
  type MessageValues,
  type NonEnglishLocale,
  type Translate,
} from './manifest';

export { languages, isLocale, NON_ENGLISH_LOCALES, I18N_NAMESPACES };
export type { Locale, NonEnglishLocale, I18nNamespace, Message, MessageValues, Translate };

const knownKeyHashSet = (() => {
  const set = new Set<number>();
  let acc = 0;
  for (let i = 0; i < knownMessageDeltas.length; i++) {
    acc += knownMessageDeltas[i];
    set.add(acc);
  }
  return set;
})();
const loadedDictionaries: Partial<Record<NonEnglishLocale, Record<string, Message>>> = {};
const loadedNamespaces: Partial<Record<NonEnglishLocale, Set<I18nNamespace>>> = {};
const activatedNamespaces = new Set<I18nNamespace>(['core']);
const pendingLoads = new Map<string, Promise<void>>();
const reverseIndexes: Partial<Record<NonEnglishLocale, Map<string, string>>> = {};
const localeUpdateListeners = new Set<() => void>();
let activeLocale: Locale = 'en';

type NamespaceImporter = () => Promise<{ default: Readonly<Record<string, Message>> }>;

const LOCALE_NAMESPACE_IMPORTERS: Record<NonEnglishLocale, Record<I18nNamespace, NamespaceImporter>> = {
  'zh-CN': {
    core: () => import('virtual:openmotion-i18n/locale/zh-CN/core'),
    'super-agent': () => import('virtual:openmotion-i18n/locale/zh-CN/super-agent'),
    game: () => import('virtual:openmotion-i18n/locale/zh-CN/game'),
    mcp: () => import('virtual:openmotion-i18n/locale/zh-CN/mcp'),
    scenario: () => import('virtual:openmotion-i18n/locale/zh-CN/scenario'),
    'model-hub': () => import('virtual:openmotion-i18n/locale/zh-CN/model-hub'),
    skills: () => import('virtual:openmotion-i18n/locale/zh-CN/skills'),
    assets: () => import('virtual:openmotion-i18n/locale/zh-CN/assets'),
    settings: () => import('virtual:openmotion-i18n/locale/zh-CN/settings'),
    design: () => import('virtual:openmotion-i18n/locale/zh-CN/design'),
    editor: () => import('virtual:openmotion-i18n/locale/zh-CN/editor'),
  },
  ja: {
    core: () => import('virtual:openmotion-i18n/locale/ja/core'),
    'super-agent': () => import('virtual:openmotion-i18n/locale/ja/super-agent'),
    game: () => import('virtual:openmotion-i18n/locale/ja/game'),
    mcp: () => import('virtual:openmotion-i18n/locale/ja/mcp'),
    scenario: () => import('virtual:openmotion-i18n/locale/ja/scenario'),
    'model-hub': () => import('virtual:openmotion-i18n/locale/ja/model-hub'),
    skills: () => import('virtual:openmotion-i18n/locale/ja/skills'),
    assets: () => import('virtual:openmotion-i18n/locale/ja/assets'),
    settings: () => import('virtual:openmotion-i18n/locale/ja/settings'),
    design: () => import('virtual:openmotion-i18n/locale/ja/design'),
    editor: () => import('virtual:openmotion-i18n/locale/ja/editor'),
  },
  ko: {
    core: () => import('virtual:openmotion-i18n/locale/ko/core'),
    'super-agent': () => import('virtual:openmotion-i18n/locale/ko/super-agent'),
    game: () => import('virtual:openmotion-i18n/locale/ko/game'),
    mcp: () => import('virtual:openmotion-i18n/locale/ko/mcp'),
    scenario: () => import('virtual:openmotion-i18n/locale/ko/scenario'),
    'model-hub': () => import('virtual:openmotion-i18n/locale/ko/model-hub'),
    skills: () => import('virtual:openmotion-i18n/locale/ko/skills'),
    assets: () => import('virtual:openmotion-i18n/locale/ko/assets'),
    settings: () => import('virtual:openmotion-i18n/locale/ko/settings'),
    design: () => import('virtual:openmotion-i18n/locale/ko/design'),
    editor: () => import('virtual:openmotion-i18n/locale/ko/editor'),
  },
  de: {
    core: () => import('virtual:openmotion-i18n/locale/de/core'),
    'super-agent': () => import('virtual:openmotion-i18n/locale/de/super-agent'),
    game: () => import('virtual:openmotion-i18n/locale/de/game'),
    mcp: () => import('virtual:openmotion-i18n/locale/de/mcp'),
    scenario: () => import('virtual:openmotion-i18n/locale/de/scenario'),
    'model-hub': () => import('virtual:openmotion-i18n/locale/de/model-hub'),
    skills: () => import('virtual:openmotion-i18n/locale/de/skills'),
    assets: () => import('virtual:openmotion-i18n/locale/de/assets'),
    settings: () => import('virtual:openmotion-i18n/locale/de/settings'),
    design: () => import('virtual:openmotion-i18n/locale/de/design'),
    editor: () => import('virtual:openmotion-i18n/locale/de/editor'),
  },
  fr: {
    core: () => import('virtual:openmotion-i18n/locale/fr/core'),
    'super-agent': () => import('virtual:openmotion-i18n/locale/fr/super-agent'),
    game: () => import('virtual:openmotion-i18n/locale/fr/game'),
    mcp: () => import('virtual:openmotion-i18n/locale/fr/mcp'),
    scenario: () => import('virtual:openmotion-i18n/locale/fr/scenario'),
    'model-hub': () => import('virtual:openmotion-i18n/locale/fr/model-hub'),
    skills: () => import('virtual:openmotion-i18n/locale/fr/skills'),
    assets: () => import('virtual:openmotion-i18n/locale/fr/assets'),
    settings: () => import('virtual:openmotion-i18n/locale/fr/settings'),
    design: () => import('virtual:openmotion-i18n/locale/fr/design'),
    editor: () => import('virtual:openmotion-i18n/locale/fr/editor'),
  },
  ru: {
    core: () => import('virtual:openmotion-i18n/locale/ru/core'),
    'super-agent': () => import('virtual:openmotion-i18n/locale/ru/super-agent'),
    game: () => import('virtual:openmotion-i18n/locale/ru/game'),
    mcp: () => import('virtual:openmotion-i18n/locale/ru/mcp'),
    scenario: () => import('virtual:openmotion-i18n/locale/ru/scenario'),
    'model-hub': () => import('virtual:openmotion-i18n/locale/ru/model-hub'),
    skills: () => import('virtual:openmotion-i18n/locale/ru/skills'),
    assets: () => import('virtual:openmotion-i18n/locale/ru/assets'),
    settings: () => import('virtual:openmotion-i18n/locale/ru/settings'),
    design: () => import('virtual:openmotion-i18n/locale/ru/design'),
    editor: () => import('virtual:openmotion-i18n/locale/ru/editor'),
  },
  es: {
    core: () => import('virtual:openmotion-i18n/locale/es/core'),
    'super-agent': () => import('virtual:openmotion-i18n/locale/es/super-agent'),
    game: () => import('virtual:openmotion-i18n/locale/es/game'),
    mcp: () => import('virtual:openmotion-i18n/locale/es/mcp'),
    scenario: () => import('virtual:openmotion-i18n/locale/es/scenario'),
    'model-hub': () => import('virtual:openmotion-i18n/locale/es/model-hub'),
    skills: () => import('virtual:openmotion-i18n/locale/es/skills'),
    assets: () => import('virtual:openmotion-i18n/locale/es/assets'),
    settings: () => import('virtual:openmotion-i18n/locale/es/settings'),
    design: () => import('virtual:openmotion-i18n/locale/es/design'),
    editor: () => import('virtual:openmotion-i18n/locale/es/editor'),
  },
  'pt-BR': {
    core: () => import('virtual:openmotion-i18n/locale/pt-BR/core'),
    'super-agent': () => import('virtual:openmotion-i18n/locale/pt-BR/super-agent'),
    game: () => import('virtual:openmotion-i18n/locale/pt-BR/game'),
    mcp: () => import('virtual:openmotion-i18n/locale/pt-BR/mcp'),
    scenario: () => import('virtual:openmotion-i18n/locale/pt-BR/scenario'),
    'model-hub': () => import('virtual:openmotion-i18n/locale/pt-BR/model-hub'),
    skills: () => import('virtual:openmotion-i18n/locale/pt-BR/skills'),
    assets: () => import('virtual:openmotion-i18n/locale/pt-BR/assets'),
    settings: () => import('virtual:openmotion-i18n/locale/pt-BR/settings'),
    design: () => import('virtual:openmotion-i18n/locale/pt-BR/design'),
    editor: () => import('virtual:openmotion-i18n/locale/pt-BR/editor'),
  },
  it: {
    core: () => import('virtual:openmotion-i18n/locale/it/core'),
    'super-agent': () => import('virtual:openmotion-i18n/locale/it/super-agent'),
    game: () => import('virtual:openmotion-i18n/locale/it/game'),
    mcp: () => import('virtual:openmotion-i18n/locale/it/mcp'),
    scenario: () => import('virtual:openmotion-i18n/locale/it/scenario'),
    'model-hub': () => import('virtual:openmotion-i18n/locale/it/model-hub'),
    skills: () => import('virtual:openmotion-i18n/locale/it/skills'),
    assets: () => import('virtual:openmotion-i18n/locale/it/assets'),
    settings: () => import('virtual:openmotion-i18n/locale/it/settings'),
    design: () => import('virtual:openmotion-i18n/locale/it/design'),
    editor: () => import('virtual:openmotion-i18n/locale/it/editor'),
  },
  tr: {
    core: () => import('virtual:openmotion-i18n/locale/tr/core'),
    'super-agent': () => import('virtual:openmotion-i18n/locale/tr/super-agent'),
    game: () => import('virtual:openmotion-i18n/locale/tr/game'),
    mcp: () => import('virtual:openmotion-i18n/locale/tr/mcp'),
    scenario: () => import('virtual:openmotion-i18n/locale/tr/scenario'),
    'model-hub': () => import('virtual:openmotion-i18n/locale/tr/model-hub'),
    skills: () => import('virtual:openmotion-i18n/locale/tr/skills'),
    assets: () => import('virtual:openmotion-i18n/locale/tr/assets'),
    settings: () => import('virtual:openmotion-i18n/locale/tr/settings'),
    design: () => import('virtual:openmotion-i18n/locale/tr/design'),
    editor: () => import('virtual:openmotion-i18n/locale/tr/editor'),
  },
};

function notifyLocaleUpdates(): void {
  for (const listener of localeUpdateListeners) listener();
}

export function subscribeLocaleUpdates(listener: () => void): () => void {
  localeUpdateListeners.add(listener);
  return () => { localeUpdateListeners.delete(listener); };
}

export function setActiveLocale(locale: Locale): void {
  activeLocale = locale;
}

export function getActivatedI18nNamespaces(): readonly I18nNamespace[] {
  return [...activatedNamespaces];
}

let testLocaleSnapshotLoader: ((locale: NonEnglishLocale) => Record<string, Message> | undefined) | null = null;
let testLocaleSnapshotActive = false;

function hydrateTestLocale(locale: Locale): void {
  if (locale === 'en' || !testLocaleSnapshotActive || !testLocaleSnapshotLoader) return;
  if (loadedDictionaries[locale]) return;
  const dictionary = testLocaleSnapshotLoader(locale);
  if (!dictionary) return;
  loadedDictionaries[locale] = { ...dictionary };
  loadedNamespaces[locale] = new Set(I18N_NAMESPACES);
  delete reverseIndexes[locale];
}

export function isLocaleNamespaceLoaded(locale: Locale, namespace: I18nNamespace): boolean {
  if (locale === 'en') return true;
  if (testLocaleSnapshotActive && testLocaleSnapshotLoader) return true;
  return Boolean(loadedNamespaces[locale]?.has(namespace));
}

export function isLocaleLoaded(locale: Locale, namespaces: readonly I18nNamespace[] = ['core']): boolean {
  if (locale === 'en') return true;
  if (testLocaleSnapshotActive && testLocaleSnapshotLoader) return true;
  const loaded = loadedNamespaces[locale];
  if (!loaded || !loaded.has('core')) return false;
  return namespaces.every(ns => loaded.has(ns));
}

function loadSingleNamespace(locale: NonEnglishLocale, namespace: I18nNamespace): Promise<void> {
  if (loadedNamespaces[locale]?.has(namespace)) return Promise.resolve();
  const key = `${locale}:${namespace}`;
  let pending = pendingLoads.get(key);
  if (!pending) {
    pending = LOCALE_NAMESPACE_IMPORTERS[locale][namespace]()
      .then(module => {
        const target = loadedDictionaries[locale] ?? (loadedDictionaries[locale] = {});
        Object.assign(target, module.default);
        const set = loadedNamespaces[locale] ?? (loadedNamespaces[locale] = new Set());
        set.add(namespace);
        delete reverseIndexes[locale];
        if (locale === activeLocale) notifyLocaleUpdates();
      })
      .finally(() => {
        pendingLoads.delete(key);
      });
    pendingLoads.set(key, pending);
  }
  return pending;
}

/** Load `core` plus any requested feature namespaces for `locale` in parallel. */
export function ensureLocaleNamespaces(
  locale: Locale,
  namespaces: readonly I18nNamespace[] = ['core'],
): Promise<void> {
  const unique = new Set<I18nNamespace>(['core']);
  for (const ns of namespaces) {
    activatedNamespaces.add(ns);
    unique.add(ns);
  }
  if (locale === 'en') return Promise.resolve();
  if (testLocaleSnapshotActive && testLocaleSnapshotLoader) {
    hydrateTestLocale(locale);
    return Promise.resolve();
  }
  const tasks: Promise<void>[] = [];
  for (const ns of unique) {
    if (!loadedNamespaces[locale]?.has(ns)) {
      tasks.push(loadSingleNamespace(locale, ns));
    }
  }
  return tasks.length ? Promise.all(tasks).then(() => undefined) : Promise.resolve();
}

/** Warm route-scoped namespaces for the currently active UI locale. */
export function ensureActiveLocaleNamespaces(namespaces: readonly I18nNamespace[]): Promise<void> {
  return ensureLocaleNamespaces(activeLocale, namespaces);
}

/** Load every namespace for `locale` (full dictionary; preserves legacy callers and tests). */
export function ensureLocaleLoaded(locale: Locale): Promise<void> {
  return ensureLocaleNamespaces(locale, I18N_NAMESPACES);
}

/** Preload all non-English locale dictionaries (used in unit/DOM test setup). */
export async function preloadAllLocales(): Promise<void> {
  if (testLocaleSnapshotLoader) {
    testLocaleSnapshotActive = true;
    for (const ns of I18N_NAMESPACES) activatedNamespaces.add(ns);
    return;
  }
  await Promise.all(NON_ENGLISH_LOCALES.map(locale => ensureLocaleLoaded(locale)));
}

/** Register a lazy per-locale snapshot loader for Vitest per-file setup. */
export function registerTestLocaleSnapshotLoader(
  loader: (locale: NonEnglishLocale) => Record<string, Message> | undefined,
): void {
  testLocaleSnapshotLoader = loader;
  testLocaleSnapshotActive = true;
  for (const ns of I18N_NAMESPACES) activatedNamespaces.add(ns);
  if (activeLocale !== 'en') notifyLocaleUpdates();
}

/** Hydrate pre-serialized locale dictionaries directly during Vitest per-file setup. */
export function hydrateAllLocalesForTest(
  dictionaries: Readonly<Partial<Record<NonEnglishLocale, Readonly<Record<string, Message>>>>>,
): void {
  for (const locale of NON_ENGLISH_LOCALES) {
    const dictionary = dictionaries[locale];
    if (!dictionary) continue;
    loadedDictionaries[locale] = { ...dictionary };
    loadedNamespaces[locale] = new Set(I18N_NAMESPACES);
    delete reverseIndexes[locale];
  }
  for (const ns of I18N_NAMESPACES) activatedNamespaces.add(ns);
  if (activeLocale !== 'en') notifyLocaleUpdates();
}

/** Clear cached locale dictionaries so tests can exercise cold lazy-loading paths. */
export function resetLoadedLocalesForTest(): void {
  testLocaleSnapshotActive = false;
  for (const locale of NON_ENGLISH_LOCALES) {
    delete loadedDictionaries[locale];
    delete loadedNamespaces[locale];
    delete reverseIndexes[locale];
  }
  activatedNamespaces.clear();
  activatedNamespaces.add('core');
  pendingLoads.clear();
  activeLocale = 'en';
}

function getReverseIndex(locale: Locale): Map<string, string> | undefined {
  if (locale === 'en') return undefined;
  const cached = reverseIndexes[locale];
  if (cached) return cached;
  const dictionary = loadedDictionaries[locale];
  if (!dictionary) return undefined;
  const index = new Map<string, string>();
  for (const [source, value] of Object.entries(dictionary)) {
    const texts = typeof value === 'string' ? [value] : Object.values(value);
    for (const text of texts) {
      if (text) index.set(text, source);
    }
  }
  reverseIndexes[locale] = index;
  return index;
}

const singular: Record<string, string> = {
  '{count} clips': '{count} clip',
  '{count} of your tasks await approval': '{count} of your tasks awaits approval',
  '{count} renders': '{count} render', '{count} layers': '{count} layer',
  '{count} works': '{count} work',
  '{count} images': '{count} image',
  '{count} effects': '{count} effect', '{count} elements': '{count} element',
  '{count} errors': '{count} error', '{count} warnings': '{count} warning',
  '{count} runtime errors': '{count} runtime error',
  ' and its {count} slides': ' and its {count} slide', '{count} lint findings': '{count} lint finding',
  '{description} ({count} effects)': '{description} ({count} effect)', '{count} files': '{count} file',
  '{count} tools': '{count} tool', '{count} elements selected': '{count} element selected',
  '{count} active effects': '{count} active effect', '{count} tracks': '{count} track',
  '{count} capabilities': '{count} capability', '{count} resources': '{count} resource',
  '{count} checks': '{count} check',
  'Work so far is saved ({count} files changed). Continue picks up in the same session instead of starting over.':
    'Work so far is saved ({count} file changed). Continue picks up in the same session instead of starting over.',
};
const pluralRules = Object.fromEntries(languages.map(({ locale }) => [locale, new Intl.PluralRules(locale)]));

const MCP_RECOVERY_PRODUCTS = new Set(['opengame', 'openmotion']);
const MCP_RECOVERY_MESSAGE_TEMPLATES = [
  {
    prefix: 'Your OpenDesign balance is too low for this request. Top up or upgrade at ',
    suffix: ', then try again.',
    hookId: 'mcp_balance_low',
    placementId: 'local_app__mcp__all__media__mcp_402',
    template: 'Your OpenDesign balance is too low for this request. Top up or upgrade at {url}, then try again.',
  },
  {
    prefix: 'You have used up your OpenDesign plan quota. Top up or upgrade at ',
    suffix: ', then try again.',
    hookId: 'mcp_balance_low',
    placementId: 'local_app__mcp__all__media__mcp_402',
    template: 'You have used up your OpenDesign plan quota. Top up or upgrade at {url}, then try again.',
  },
  {
    prefix: 'Your OpenDesign plan does not include this model. Multimodal generation requires Plus or above — choose another model or upgrade at ',
    suffix: '.',
    hookId: 'mcp_plan_upgrade',
    placementId: 'local_app__mcp__all__media__mcp_plan_gate',
    template: 'Your OpenDesign plan does not include this model. Multimodal generation requires Plus or above — choose another model or upgrade at {url}.',
  },
] as const;

function matchMcpRecoveryMessage(message: string): { template: string; url: string } | null {
  for (const entry of MCP_RECOVERY_MESSAGE_TEMPLATES) {
    if (!message.startsWith(entry.prefix) || !message.endsWith(entry.suffix)) continue;
    const url = message.slice(entry.prefix.length, message.length - entry.suffix.length);
    const urlPrefix = `https://apps.open-design.ai/account?hook_id=${entry.hookId}&od_origin=`;
    const urlSuffix = `&od_placement_id=${entry.placementId}`;
    if (!url.startsWith(urlPrefix) || !url.endsWith(urlSuffix)) continue;
    const product = url.slice(urlPrefix.length, url.length - urlSuffix.length);
    if (MCP_RECOVERY_PRODUCTS.has(product)) {
      return { template: entry.template, url };
    }
  }
  return null;
}

const isKnownKey = (message: string): boolean => {
  const zh = loadedDictionaries['zh-CN'];
  if (zh && Object.hasOwn(zh, message)) return true;
  return knownKeyHashSet.has(hashMessageKey(message));
};

export const isKnownMessage = (message: string): boolean => {
  if (isKnownKey(message)) return true;
  const mcp = matchMcpRecoveryMessage(message);
  return mcp ? isKnownKey(mcp.template) : false;
};

/** Accept legacy Chinese labels and already-localized built-in labels. */
export function sourceMessage(message: string, locale: Locale = 'zh-CN'): string {
  if (isKnownMessage(message)) return message;
  if (Object.hasOwn(legacyZhReverse, message)) return legacyZhReverse[message];
  if (locale !== 'en') {
    hydrateTestLocale(locale);
    const fromRequested = getReverseIndex(locale)?.get(message);
    if (fromRequested) return fromRequested;
  }
  if (locale !== 'zh-CN' && (loadedDictionaries['zh-CN'] || /[\u3400-\u9fff]/.test(message))) {
    hydrateTestLocale('zh-CN');
    const fromZh = getReverseIndex('zh-CN')?.get(message);
    if (fromZh) return fromZh;
  }
  for (const loadedLocale of NON_ENGLISH_LOCALES) {
    if (loadedLocale === locale || loadedLocale === 'zh-CN' || !loadedDictionaries[loadedLocale]) continue;
    const match = getReverseIndex(loadedLocale)?.get(message);
    if (match) return match;
  }
  return message;
}

export function translate(locale: Locale, message: string, values: MessageValues = {}, context?: string): string {
  // Prism returns a legacy Chinese warning followed by an untouched diagnostic.
  const warningPrefix = '模板更新失败，使用已缓存目录：';
  if (message.startsWith(warningPrefix)) return translate(locale, 'Template update failed; using cached catalogue: {message}', { message: message.slice(warningPrefix.length) });
  if (Object.keys(values).length === 0) {
    const mcp = matchMcpRecoveryMessage(message);
    if (mcp) return translate(locale, mcp.template, { url: mcp.url }, context);
  }
  message = sourceMessage(message, locale);
  hydrateTestLocale(locale);
  const dictionary = locale === 'en' ? undefined : loadedDictionaries[locale];
  const value = (context ? dictionary?.[`${message} (${context})`] : undefined) ?? dictionary?.[message];
  const category = typeof values.count === 'number' ? pluralRules[locale].select(values.count) : 'other';
  let text = typeof value === 'string' ? value : value?.[category] ?? value?.other ?? message;
  if (locale === 'en' && category === 'one') text = singular[message] ?? text;
  return text.replace(/\{(\w+)\}/g, (match, key: string) => values[key] === undefined ? match : String(values[key]));
}
