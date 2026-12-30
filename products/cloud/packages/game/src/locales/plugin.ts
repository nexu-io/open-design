import { globSync, lstatSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { communityPackLocales } from '../../../../shared/game-community-page.ts';
import { hashMessageKey } from '../../../../shared/message-key.ts';
import { keyHash } from './key.ts';
import { apiUrl } from '../../../../shared/api-paths.ts';
import { communityFeed, defaultCommunityFilters } from '../../../../shared/game-community-feed.ts';
import ts from 'typescript';
import type { Plugin } from 'vite';
import {
  languages, CHAT_CONFLICT_KEYS, I18N_EXTENSION_SOURCES, I18N_NAMESPACES, LEGACY_ZH_EXTRA_SOURCE_KEYS,
  LEGACY_ZH_REVERSE_FILES, NON_ENGLISH_LOCALES, type I18nNamespace, type Message, type NonEnglishLocale,
} from '../../../../studio/src/i18n/manifest.ts';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const prefix = 'virtual:game-locale/';
type Dictionary = Record<string, Message>;
type Watch = (file: string) => void;

function workspaceKeys(watch: Watch) {
  const keys = new Set<string>(LEGACY_ZH_EXTRA_SOURCE_KEYS);
  for (const file of globSync([
    'packages/game/src/**/*.{ts,tsx}',
    'studio/src/{super-agent,motion/game,motion/gameAssetPreview,components/ui}/**/*.{ts,tsx}',
    'studio/src/components/{WebPublishPopover,GameShareStatsCard,WebPublishStatsStrip,StudioToast}.tsx',
    'studio/src/motion/ModelAssetPreview.tsx',
    'studio/src/motion/MediaModelPopover.tsx',
    'studio/src/motion/ModelPickerMenu.tsx',
    'studio/src/motion/monetization/StudioFreeGateCard.tsx',
  ], { cwd: root })) {
    if (file.includes('.test.') || /\/(?:views|agent|feedback)-test-[^/]+\//.test(file)) continue;
    const path = resolve(root, file);
    watch(path);
    const source = ts.createSourceFile(file, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest);
    function visit(node: ts.Node) {
      if (ts.isStringLiteralLike(node)) keys.add(node.text);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return keys;
}

// Read only the authored English singular forms, never the Studio runtime.
function singularForms(watch: Watch) {
  const path = resolve(root, 'studio/src/i18n/messages.ts');
  watch(path);
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest);
  const table = source.statements.filter(ts.isVariableStatement)
    .flatMap(item => item.declarationList.declarations)
    .find(item => ts.isIdentifier(item.name) && item.name.text === 'singular')?.initializer;
  if (!table || !ts.isObjectLiteralExpression(table)) throw new Error('Missing English singular message table');
  return Object.fromEntries(table.properties.map(property => {
    if (!ts.isPropertyAssignment(property) || !ts.isStringLiteral(property.name) || !ts.isStringLiteral(property.initializer)) {
      throw new Error('Expected literal singular messages');
    }
    return [property.name.text, property.initializer.text];
  }));
}

// Follow manifest order for overrides. Keep complete feature tables for dynamic
// publish steps, model labels, upload guidance and server-generated messages.
function dictionary(locale: NonEnglishLocale, keys: Set<string>, watch: Watch) {
  const selected = new Set<string>();
  const merged: Dictionary = {};
  const features = new Map<string, string>();
  function add(path: string, namespace: I18nNamespace, multi = false) {
    const file = resolve(root, path);
    watch(file);
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const entries: Dictionary = multi ? raw[locale] ?? {} : raw;
    const whole = ['game', 'super-agent', 'settings', 'assets'].includes(namespace)
      || path.includes('/game-') || LEGACY_ZH_REVERSE_FILES.includes(path);
    for (const [key, value] of Object.entries(entries)) {
      merged[key] = value;
      features.set(key, path.includes('/game-publish-') ? 'publish'
        : path.includes('/game-community-') ? 'community' : namespace);
      if (whole || keys.has(key) || keys.has(key.replace(/ \([^)]+\)$/, ''))) selected.add(key);
    }
  }
  add(`studio/src/i18n/${locale}.json`, 'core');
  for (const source of I18N_EXTENSION_SOURCES) {
    if (source.kind === 'multi-locale-json') add(source.path, source.namespace, true);
    else if (source.kind === 'per-locale-dir') add(`${source.dir}/${locale}.json`, source.namespace);
    else add(locale === 'zh-CN' ? source.zhPath : source.othersPath, source.namespace, locale !== 'zh-CN');
  }
  return { features, messages: Object.fromEntries([...selected].map(key => [key, merged[key]])) };
}

function reverseLabels(zh: Dictionary) {
  const reverse: Record<string, string> = {};
  const legacy = new Set<string>(LEGACY_ZH_EXTRA_SOURCE_KEYS);
  for (const file of LEGACY_ZH_REVERSE_FILES) {
    const entries = JSON.parse(readFileSync(resolve(root, file), 'utf8'))['zh-CN'];
    for (const key of Object.keys(entries ?? {})) legacy.add(key);
  }
  for (const key of legacy) {
    const value = zh[key];
    for (const text of typeof value === 'string' ? [value] : Object.values(value ?? {})) {
      if (text && text !== key) reverse[text] = key;
    }
  }
  return reverse;
}

const startup = [
  ...CHAT_CONFLICT_KEYS,
  'Game Studio', 'Page not found', 'Games', 'Game', 'New game', 'New task', 'Tasks', 'Explore',
  'Describe the game you want to make', 'All games', 'Templates', 'Community', 'Leaderboards',
  'Play', 'Preview', 'Code', 'Publish', 'Remix', 'Share', 'Sign in', 'Settings', 'Search', 'Send',
  'Cancel', 'Close', 'Retry', 'Try again', 'Loading…', 'Loading...', 'Back', 'Next', 'Previous',
  'Surprise me', 'Copy', 'Save', 'Delete', 'Edit', 'Download', 'Upload', 'Continue', 'Done',
  'Could not open project', 'Failed to load templates', 'Something went wrong', 'You are offline',
];

const base = apiUrl('games/locales/');
const output = resolve(root, 'packages/game/locale-assets');

function compile(watch: Watch) {
  const keys = workspaceKeys(watch);
  const files = new Map<string, string>();
  const boot: Record<string, Dictionary> = {};
  const versions: Record<string, string> = {};
  const community: Record<string, string> = {};
  const known = new Set<string>();
  const translated = new Set<string>();
  function emit(value: unknown) {
    const body = JSON.stringify(value);
    const hash = createHash('sha256').update(body).digest('hex');
    files.set(hash + '.json', body);
    return hash;
  }
  for (const locale of communityPackLocales) {
    const file = resolve(root, 'studio/src/motion/game/community-feed-locales', locale + '.json');
    watch(file);
    community[locale] = emit(JSON.parse(readFileSync(file, 'utf8')));
  }
  let reverse = {};
  for (const locale of NON_ENGLISH_LOCALES) {
    const { features, messages } = dictionary(locale, keys, watch);
    if (locale === 'zh-CN') reverse = reverseLabels(messages);
    boot[locale] = Object.fromEntries(startup.filter(key => key in messages).map(key => [key, messages[key]]));
    const groups = new Map<string, Dictionary>();
    const routes = new Map<number, string>();
    for (const [key, value] of Object.entries(messages)) {
      known.add(key);
      for (const text of typeof value === 'string' ? [value] : Object.values(value)) {
        if (text && text !== key) translated.add(text);
      }
      const feature = features.get(key)!;
      const group = groups.get(feature) ?? Object.create(null);
      group[key] = value;
      groups.set(feature, group);
      const hash = keyHash(key);
      if (routes.has(hash) && routes.get(hash) !== feature) throw new Error('Game locale hash collision: ' + key);
      routes.set(hash, feature);
    }
    const packs = [...groups].filter(([name]) => name !== 'core').map(([name, entries]) => ({
      name, version: emit(entries), keys: Object.keys(entries).map(keyHash),
    }));
    versions[locale] = emit({ messages: groups.get('core'), packs });
  }
  // Only ambiguous reverse labels affect translation at startup. The larger
  // offline index belongs to the workspace's error and toast consumers.
  const ambiguous = [...known].filter(key => translated.has(key));
  const hashes = [...known].map(hashMessageKey).sort((a, b) => a - b);
  const deltas = hashes.map((hash, i) => {
    if (hash === hashes[i - 1]) throw new Error('Game message hash collision');
    return i ? hash - hashes[i - 1] : hash;
  });
  const metadata = { languages, I18N_NAMESPACES, NON_ENGLISH_LOCALES, boot, versions, reverse, ambiguous, singular: singularForms(watch) };
  return { metadata, files, community, deltas };
}

function pinnedDigests(archive: string) {
  const { sources } = JSON.parse(readFileSync(resolve(archive, 'manifest.json'), 'utf8'));
  if (!Array.isArray(sources) || !sources.length) throw new Error('Missing Game locale sources');
  const digests = new Set<string>();
  for (const pin of sources) {
    if (typeof pin?.version !== 'string' || !/^[a-f0-9]{64}$/.test(pin.version)
      || typeof pin.source !== 'string' || !/^[a-f0-9]{40}$/.test(pin.source)
      || !Array.isArray(pin.digests) || !pin.digests.length) throw new Error('Invalid Game locale source');
    for (const digest of pin.digests) {
      if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid pinned locale digest');
      digests.add(digest);
    }
  }
  return digests;
}

export function releaseLocaleFiles(current: Map<string, string>, archive = resolve(root, 'packages/game/locale-archive')) {
  const files = new Map<string, string | Buffer>(current);
  for (const digest of pinnedDigests(archive)) {
    const file = digest + '.json';
    if (files.has(file)) continue;
    const path = resolve(archive, file);
    if (!lstatSync(path).isFile()) throw new Error('Expected a regular archived locale file: ' + file);
    const body = readFileSync(path);
    if (createHash('sha256').update(body).digest('hex') !== digest) throw new Error('Invalid archived locale: ' + file);
    files.set(file, body);
  }
  return files;
}

function writeLocales(result: ReturnType<typeof compile>, outDir: string) {
  mkdirSync(outDir, { recursive: true });
  const assets = [...releaseLocaleFiles(result.files)].map(([file, body]) => {
    writeFileSync(resolve(outDir, file), body);
    return {
      file, url: base + file, sha256: file.slice(0, -5), bytes: Buffer.byteLength(body),
      rollbackOnly: result.files.has(file) ? undefined : true,
    };
  });
  writeFileSync(resolve(outDir, 'manifest.json'), JSON.stringify({ versions: result.metadata.versions, assets }, null, 2));
}

// Cloud and local server images build Studio without installing the mounted package's peers.
export function buildGameLocales(outDir = output) {
  writeLocales(compile(() => {}), outDir);
}

if (import.meta.main) buildGameLocales();

export function gameLocalePlugin(outDir = output, devPrefix?: string): Plugin {
  let result: ReturnType<typeof compile> | undefined;
  return {
    name: 'game:locale-json',
    buildStart() { result = undefined; },
    watchChange() { result = undefined; },
    configureServer(server) {
      const path = devPrefix ? devPrefix + '/games/locales' : base.slice(0, -1);
      server.middlewares.use(path, (req, res, next) => {
        if (req.method !== 'GET') return next();
        const body = result?.files.get(req.url?.slice(1) ?? '');
        if (!body) return next();
        res.setHeader('Content-Type', 'application/json');
        res.end(body);
      });
    },
    resolveId(id) {
      if (['catalog', 'offline-feed', 'community', 'known'].some(name => id === prefix + name)) return '\0' + id;
    },
    load(id) {
      if (id === '\0' + prefix + 'offline-feed') {
        const path = resolve(root, 'shared/game-community-feed.json');
        this.addWatchFile(path);
        const items = communityFeed(defaultCommunityFilters, JSON.parse(readFileSync(path, 'utf8')));
        return 'export default ' + JSON.stringify(items.slice(0, 3));
      }
      if (!id.startsWith('\0' + prefix)) return;
      result ??= compile(file => this.addWatchFile(file));
      if (id === '\0' + prefix + 'known') return 'export default ' + JSON.stringify(result.deltas);
      if (id === '\0' + prefix + 'community') return 'export default ' + JSON.stringify(result.community);
      const metadata = { ...result.metadata, base };
      return 'export const metadata = ' + JSON.stringify(metadata);
    },
    writeBundle() {
      if (result) writeLocales(result, outDir);
    },
  };
}
