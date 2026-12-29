import { metadata } from 'virtual:game-locale/catalog';
import type { Locale, Message, NonEnglishLocale } from '../../../../studio/src/i18n/manifest.ts';
import { getGameHost } from '../host/binding.ts';
import { keyHash } from './key.ts';

type Dictionary = Record<string, Message>;
type Pack = { name: string; version: string; keys: number[] };
type Index = { messages: Dictionary; packs: Pack[] };
type Loaded = { messages: Dictionary; reverse: Map<string, string>; routes: Map<number, Pack>; packs: Pack[] };
export const dictionaries = new Map<NonEnglishLocale, Loaded>();
const listeners = new Set<() => void>();
let revision = 0;
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const snapshot = () => revision;
const requests = new WeakMap<AbortSignal, Map<string, Promise<void>>>();
const failed = new Map<string, number>();
const queued = new Set<Pack>();

export async function fetchLocaleJson<T>(version: string): Promise<T> {
  const { signal, api } = getGameHost();
  if (!/^[a-f0-9]{64}$/.test(version)) throw new Error('Invalid locale version');
  const response = await api.request(metadata.base + version + '.json', {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Game translation unavailable');
  const body = await response.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', body);
  const hash = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  if (hash !== version) throw new Error('Stale Game translation');
  signal.throwIfAborted();
  return JSON.parse(new TextDecoder().decode(body)) as T;
}

async function read<T>(version: string, apply: (data: T) => void) {
  const { signal } = getGameHost();
  const pending = requests.get(signal) ?? new Map<string, Promise<void>>();
  requests.set(signal, pending);
  const current = pending.get(version);
  if (current) return current;
  const task = (async () => {
    apply(await fetchLocaleJson<T>(version));
    failed.delete(version);
    revision++;
    listeners.forEach(listener => listener());
  })().catch(error => {
    if (!signal.aborted) failed.set(version, Date.now());
    throw error;
  }).finally(() => pending.delete(version));
  pending.set(version, task);
  return task;
}

function add(state: Loaded, messages: Dictionary) {
  Object.assign(state.messages, messages);
  for (const [key, value] of Object.entries(messages)) {
    for (const text of typeof value === 'string' ? [value] : Object.values(value)) {
      if (text) state.reverse.set(text, key);
    }
  }
}

export const isLocaleLoaded = (locale: Locale) => locale === 'en' || dictionaries.has(locale);
export async function ensureLocaleLoaded(locale: Locale) {
  if (locale === 'en' || dictionaries.has(locale)) return;
  await read<Index>(metadata.versions[locale], ({ messages, packs }) => {
    const state: Loaded = { messages: Object.create(null), reverse: new Map(), routes: new Map(), packs };
    add(state, messages);
    for (const pack of packs) for (const key of pack.keys) state.routes.set(key, pack);
    dictionaries.set(locale, state);
  });
}

function load(state: Loaded, pack: Pack) {
  return read<Dictionary>(pack.version, entries => {
    add(state, entries);
    for (const key of pack.keys) state.routes.delete(key);
  });
}

export async function ensureLocaleNamespaces(locale: Locale, names: readonly string[]) {
  if (locale === 'en') return;
  await ensureLocaleLoaded(locale);
  const state = dictionaries.get(locale)!;
  await Promise.all(state.packs.filter(pack => names.includes(pack.name) && state.routes.has(pack.keys[0]))
    .map(pack => load(state, pack)));
}

export function lookup(locale: Locale, key: string) {
  if (locale === 'en') return;
  const state = dictionaries.get(locale);
  const pack = state?.routes.get(keyHash(key));
  if (state && pack && !queued.has(pack) && Date.now() - (failed.get(pack.version) ?? 0) > 30000) {
    queued.add(pack);
    queueMicrotask(() => {
      queued.delete(pack);
      // fail-open: The source or boot label stays visible until the feature becomes available.
      if (state.routes.has(pack.keys[0])) void load(state, pack).catch(() => undefined);
    });
  }
  return state?.messages[key] ?? (Object.hasOwn(metadata.boot[locale], key) ? metadata.boot[locale][key] : undefined);
}

export function retryLocale(locale: Locale) {
  failed.clear();
  revision++;
  listeners.forEach(listener => listener());
  // fail-open: Keep the boot dictionary when reconnecting to an unavailable network.
  void ensureLocaleLoaded(locale).catch(() => undefined);
}
