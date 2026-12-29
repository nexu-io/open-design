import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { designCatalog } from '../shared/design-catalog.ts';
import { loadLibrarySkills } from '../shared/library-skill-catalog.ts';
import { scenarioDefinitions } from '../shared/scenarios.ts';
import {
  CORE_SHELL_PROMOTED_KEYS,
  I18N_EXTENSION_SOURCES,
  I18N_NAMESPACES,
  LEGACY_ZH_EXTRA_SOURCE_KEYS,
  LEGACY_ZH_REVERSE_FILES,
  NON_ENGLISH_LOCALES,
  hashMessageKey,
  type I18nNamespace,
  type Message,
  type NonEnglishLocale,
} from './src/i18n/manifest.ts';

const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

const VIRTUAL_META_ID = 'virtual:openmotion-i18n/meta';
const RESOLVED_META_ID = '\0openmotion-i18n/meta.js';
const VIRTUAL_CORE_KEYS_ID = VIRTUAL_META_ID + '/core-keys';
const RESOLVED_CORE_KEYS_ID = RESOLVED_META_ID.replace('meta.js', 'core-keys.js');
const VIRTUAL_LOCALE_PREFIX = 'virtual:openmotion-i18n/locale/';
const RESOLVED_LOCALE_PREFIX = '\0openmotion-i18n/locale-';

function readJson<T = Record<string, unknown>>(relativePath: string): T {
  const fullPath = path.resolve(repoRoot, relativePath);
  return JSON.parse(readFileSync(fullPath, 'utf8')) as T;
}

function collectSourceFilesForLocale(locale: NonEnglishLocale): string[] {
  const files = [`studio/src/i18n/${locale}.json`];
  for (const source of I18N_EXTENSION_SOURCES) {
    if (source.kind === 'multi-locale-json') {
      files.push(source.path);
    } else if (source.kind === 'mvp-split') {
      files.push(locale === 'zh-CN' ? source.zhPath : source.othersPath);
    } else if (source.kind === 'per-locale-dir') {
      files.push(`${source.dir}/${locale}.json`);
    }
  }
  return files;
}

function readSourceEntries(
  source: typeof I18N_EXTENSION_SOURCES[number],
  locale: NonEnglishLocale,
): Record<string, Message> | undefined {
  if (source.kind === 'multi-locale-json') {
    const data = readJson<Partial<Record<NonEnglishLocale, Record<string, Message>>>>(source.path);
    return data[locale];
  }
  if (source.kind === 'mvp-split') {
    if (locale === 'zh-CN') return readJson<Record<string, Message>>(source.zhPath);
    const data = readJson<Partial<Record<NonEnglishLocale, Record<string, Message>>>>(source.othersPath);
    return data[locale];
  }
  return readJson<Record<string, Message>>(`${source.dir}/${locale}.json`);
}

function collectPromotedCoreKeys(): Set<string> {
  const promoted = new Set<string>(CORE_SHELL_PROMOTED_KEYS);
  for (const scenario of scenarioDefinitions) {
    if (scenario.title) promoted.add(scenario.title);
    if (scenario.tagline) promoted.add(scenario.tagline);
    if (scenario.summary) promoted.add(scenario.summary);
  }
  return promoted;
}

export function buildLocaleDictionary(locale: NonEnglishLocale): Record<string, Message> {
  const merged: Record<string, Message> = {
    ...readJson<Record<string, Message>>(`studio/src/i18n/${locale}.json`),
  };
  for (const source of I18N_EXTENSION_SOURCES) {
    const entries = readSourceEntries(source, locale);
    if (entries) Object.assign(merged, entries);
  }
  return merged;
}

/**
 * Build the canonical key -> namespace ownership map from `zh-CN` (the complete
 * source-of-truth locale) so every non-English locale places each key into the
 * exact same chunk. Any key present in base/`core`, shared across two or more
 * distinct feature namespaces, or listed in `CORE_SHELL_PROMOTED_KEYS` /
 * scenario summaries is assigned to `core` so later feature JSONs can never
 * shadow earlier namespaces and all 11 chunks stay strictly disjoint.
 */
function buildCanonicalNamespaceOwners(): Map<string, I18nNamespace> {
  const promotedCore = collectPromotedCoreKeys();
  const base = readJson<Record<string, Message>>('studio/src/i18n/zh-CN.json');
  const owner = new Map<string, I18nNamespace>();

  for (const key of Object.keys(base)) {
    owner.set(key, 'core');
  }
  for (const source of I18N_EXTENSION_SOURCES) {
    const entries = readSourceEntries(source, 'zh-CN');
    if (!entries) continue;
    for (const key of Object.keys(entries)) {
      const existing = owner.get(key);
      if (
        source.namespace === 'core'
        || promotedCore.has(key)
        || existing === 'core'
        || (existing !== undefined && existing !== source.namespace)
      ) {
        owner.set(key, 'core');
      } else {
        owner.set(key, source.namespace);
      }
    }
  }
  return owner;
}

/**
 * Partition one locale's canonical merged dictionary into disjoint per-namespace
 * chunks using the shared ownership map while preserving exact final-override
 * values from `I18N_EXTENSION_SOURCES`.
 */
function buildLocaleNamespaces(
  locale: NonEnglishLocale,
  canonicalOwners: Map<string, I18nNamespace> = buildCanonicalNamespaceOwners(),
): Record<I18nNamespace, Record<string, Message>> {
  const promotedCore = collectPromotedCoreKeys();
  const base = readJson<Record<string, Message>>(`studio/src/i18n/${locale}.json`);
  const merged: Record<string, Message> = { ...base };
  const localOwner = new Map<string, I18nNamespace>();

  for (const key of Object.keys(base)) {
    localOwner.set(key, 'core');
  }
  for (const source of I18N_EXTENSION_SOURCES) {
    const entries = readSourceEntries(source, locale);
    if (!entries) continue;
    for (const [key, value] of Object.entries(entries)) {
      merged[key] = value;
      const existing = localOwner.get(key);
      if (
        source.namespace === 'core'
        || promotedCore.has(key)
        || existing === 'core'
        || (existing !== undefined && existing !== source.namespace)
      ) {
        localOwner.set(key, 'core');
      } else {
        localOwner.set(key, source.namespace);
      }
    }
  }

  const buckets = Object.fromEntries(
    I18N_NAMESPACES.map(ns => [ns, {} as Record<string, Message>]),
  ) as Record<I18nNamespace, Record<string, Message>>;
  for (const [key, value] of Object.entries(merged)) {
    const target = canonicalOwners.get(key) ?? localOwner.get(key) ?? 'core';
    buckets[target][key] = value;
  }
  return buckets;
}

function parseLocaleRequest(specifier: string): { locale: NonEnglishLocale; namespace?: I18nNamespace } | null {
  const slash = specifier.indexOf('/');
  if (slash === -1) {
    const locale = specifier as NonEnglishLocale;
    return NON_ENGLISH_LOCALES.includes(locale) ? { locale } : null;
  }
  const locale = specifier.slice(0, slash) as NonEnglishLocale;
  const namespace = specifier.slice(slash + 1) as I18nNamespace;
  if (!NON_ENGLISH_LOCALES.includes(locale) || !I18N_NAMESPACES.includes(namespace)) return null;
  return { locale, namespace };
}

function parseResolvedLocaleId(id: string): { locale: NonEnglishLocale; namespace?: I18nNamespace } | null {
  if (!id.startsWith(RESOLVED_LOCALE_PREFIX) || !id.endsWith('.js')) return null;
  const stem = id.slice(RESOLVED_LOCALE_PREFIX.length, -3);
  for (const locale of NON_ENGLISH_LOCALES) {
    if (stem === locale) return { locale };
    if (stem.startsWith(`${locale}-`)) {
      const namespace = stem.slice(locale.length + 1) as I18nNamespace;
      if (I18N_NAMESPACES.includes(namespace)) return { locale, namespace };
    }
  }
  return null;
}

function buildMetaModule(commonCore: Set<string>, coreOnly: boolean): string {
  const zhDictionary = buildLocaleDictionary('zh-CN');
  const knownKeys = Object.keys(zhDictionary);
  const hashSet = new Set<number>();
  const sortedHashes: number[] = [];
  for (const key of knownKeys) {
    const digest = hashMessageKey(key);
    if (hashSet.has(digest)) {
      throw new Error(`openmotion-i18n: hash collision detected while indexing message key "${key}"`);
    }
    hashSet.add(digest);
    if (commonCore.has(key) === coreOnly) sortedHashes.push(digest);
  }
  sortedHashes.sort((a, b) => a - b);
  const knownMessageDeltas: number[] = [];
  let prev = 0;
  for (const digest of sortedHashes) {
    knownMessageDeltas.push(digest - prev);
    prev = digest;
  }

  const keys = `export const knownMessageDeltas = ${JSON.stringify(knownMessageDeltas)};`;
  if (coreOnly) return keys;

  const legacyZhReverse: Record<string, string> = {};
  const recordReverse = (sourceKey: string, value: Message | undefined) => {
    if (!value) return;
    const texts = typeof value === 'string' ? [value] : Object.values(value);
    for (const text of texts) {
      if (text && text !== sourceKey) legacyZhReverse[text] = sourceKey;
    }
  };

  for (const file of LEGACY_ZH_REVERSE_FILES) {
    const data = readJson<Partial<Record<NonEnglishLocale, Record<string, Message>>>>(file);
    const zhEntries = data['zh-CN'];
    if (!zhEntries) continue;
    for (const [sourceKey, value] of Object.entries(zhEntries)) {
      recordReverse(sourceKey, value);
    }
  }
  for (const sourceKey of LEGACY_ZH_EXTRA_SOURCE_KEYS) {
    recordReverse(sourceKey, zhDictionary[sourceKey]);
  }

  return `${keys}\nexport const legacyZhReverse = ${JSON.stringify(legacyZhReverse)};`;
}

const watchedLocaleRelativePaths = new Set<string>([
  ...NON_ENGLISH_LOCALES.map(locale => `studio/src/i18n/${locale}.json`),
  ...I18N_EXTENSION_SOURCES.flatMap(source => {
    if (source.kind === 'multi-locale-json') return [source.path];
    if (source.kind === 'mvp-split') return [source.zhPath, source.othersPath];
    return NON_ENGLISH_LOCALES.map(locale => `${source.dir}/${locale}.json`);
  }),
]);

function isLocaleJsonFile(absolutePath: string): boolean {
  const relative = path.relative(repoRoot, absolutePath).split(path.sep).join('/');
  return watchedLocaleRelativePaths.has(relative)
    || (relative.startsWith('studio/src/i18n/') && relative.endsWith('.json'));
}

/**
 * Transposes module-split i18n JSON files into per-locale namespace lazy
 * chunks (`locale-zh-CN-core-*.js`, `locale-zh-CN-design-*.js`, ...) plus a
 * shared asynchronous metadata module for `isKnownMessage()` and legacy Chinese backend
 * reverse lookups.
 */
export function openmotionI18nPlugin(): Plugin {
  let commonCore: Set<string> | null = null;
  let cachedCanonicalOwners: Map<string, I18nNamespace> | null = null;
  const cachedLocaleNamespaces = new Map<NonEnglishLocale, Record<I18nNamespace, Record<string, Message>>>();
  const clearCache = () => {
    commonCore = null;
    cachedCanonicalOwners = null;
    cachedLocaleNamespaces.clear();
  };
  const getLocaleNamespaces = (locale: NonEnglishLocale) => {
    let buckets = cachedLocaleNamespaces.get(locale);
    if (!buckets) {
      cachedCanonicalOwners ??= buildCanonicalNamespaceOwners();
      buckets = buildLocaleNamespaces(locale, cachedCanonicalOwners);
      cachedLocaleNamespaces.set(locale, buckets);
    }
    return buckets;
  };
  return {
    name: 'openmotion-i18n',
    buildStart() {
      clearCache();
    },
    async generateBundle() {
      const dictionary = buildLocaleDictionary('zh-CN');
      const resources = [...scenarioDefinitions, ...await loadLibrarySkills(repoRoot), ...designCatalog().skills({})];
      const titles = new Set(resources.map(resource => resource.title));
      const translations = Object.fromEntries(Object.entries(dictionary).filter(([title, value]) => titles.has(title) && typeof value === 'string'));
      // The resource endpoint searches before applying its result limit.
      this.emitFile({ type: 'asset', fileName: 'super-agent-search-titles.zh-CN.json', source: JSON.stringify(translations) });
    },
    resolveId(id) {
      if (id === VIRTUAL_CORE_KEYS_ID) return RESOLVED_CORE_KEYS_ID;
      if (id === VIRTUAL_META_ID) return RESOLVED_META_ID;
      if (id.startsWith(VIRTUAL_LOCALE_PREFIX)) {
        const parsed = parseLocaleRequest(id.slice(VIRTUAL_LOCALE_PREFIX.length));
        if (parsed) {
          return parsed.namespace
            ? `${RESOLVED_LOCALE_PREFIX}${parsed.locale}-${parsed.namespace}.js`
            : `${RESOLVED_LOCALE_PREFIX}${parsed.locale}.js`;
        }
      }
      return null;
    },
    load(id) {
      if (id === RESOLVED_META_ID || id === RESOLVED_CORE_KEYS_ID) {
        for (const file of watchedLocaleRelativePaths) this.addWatchFile(path.resolve(repoRoot, file));
        // Every non-English startup already downloads core. Only English needs
        // a separate index for those keys. Keep partial translations in meta.
        if (!commonCore) {
          const cores = NON_ENGLISH_LOCALES.map(locale => getLocaleNamespaces(locale).core);
          commonCore = new Set(Object.keys(cores[0]).filter(key => cores.every(core => Object.hasOwn(core, key))));
        }
        return buildMetaModule(commonCore, id === RESOLVED_CORE_KEYS_ID);
      }
      const parsed = parseResolvedLocaleId(id);
      if (parsed) {
        for (const file of collectSourceFilesForLocale(parsed.locale)) {
          this.addWatchFile(path.resolve(repoRoot, file));
        }
        if (parsed.namespace && parsed.locale !== 'zh-CN') {
          for (const file of collectSourceFilesForLocale('zh-CN')) {
            this.addWatchFile(path.resolve(repoRoot, file));
          }
        }
        const dictionary = parsed.namespace
          ? getLocaleNamespaces(parsed.locale)[parsed.namespace]
          : buildLocaleDictionary(parsed.locale);
        return `export default ${JSON.stringify(dictionary)};`;
      }
      return null;
    },
    handleHotUpdate(context) {
      if (!isLocaleJsonFile(context.file)) return;
      clearCache();
      const invalidated = [];
      const ids = [
        RESOLVED_META_ID,
        RESOLVED_CORE_KEYS_ID,
        ...NON_ENGLISH_LOCALES.flatMap(locale => [
          `${RESOLVED_LOCALE_PREFIX}${locale}.js`,
          ...I18N_NAMESPACES.map(ns => `${RESOLVED_LOCALE_PREFIX}${locale}-${ns}.js`),
        ]),
      ];
      for (const id of ids) {
        const mod = context.server.moduleGraph.getModuleById(id);
        if (mod) {
          context.server.moduleGraph.invalidateModule(mod);
          invalidated.push(mod);
        }
      }
      return invalidated;
    },
  };
}
