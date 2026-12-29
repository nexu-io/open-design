import * as serverIndex from 'virtual:openmotion-i18n/meta';
import * as serverCore from 'virtual:openmotion-i18n/meta/core-keys';
import { hashMessageKey, type Locale, type Message } from './manifest';

const hashes = new Set<number>();
let reverse: typeof serverIndex.legacyZhReverse = {};
let coreKeys: Readonly<Record<string, Message>> | undefined;
let shared: Promise<void> | undefined;
let english: Promise<void> | undefined;

function addKeys({ knownMessageDeltas }: typeof serverCore) {
  let hash = 0;
  for (const delta of knownMessageDeltas) {
    hash += delta;
    hashes.add(hash);
  }
}

function installIndex(index: typeof serverIndex) {
  addKeys(index);
  reverse = index.legacyZhReverse;
}

// SSR has no browser bootstrap. Vite drops both static references in client builds.
if (import.meta.env.SSR) {
  installIndex(serverIndex);
  addKeys(serverCore);
}

export async function ensureMessageIndex(locale: Locale): Promise<void> {
  if (import.meta.env.SSR) return;
  shared ??= import('virtual:openmotion-i18n/meta').then(installIndex).catch(error => {
    shared = undefined;
    throw error;
  });
  if (locale !== 'en' || coreKeys) return shared;
  english ??= import('virtual:openmotion-i18n/meta/core-keys').then(addKeys).catch(error => {
    english = undefined;
    throw error;
  });
  await Promise.all([shared, english]);
}

// The first loaded dictionary remains cached across locale switches. Its keys
// cover the intersection omitted from the shared index, including in English.
export function registerCoreKeys(dictionary: Readonly<Record<string, Message>>) {
  coreKeys ??= dictionary;
}

export function isIndexedMessage(message: string): boolean {
  return Boolean(coreKeys && Object.hasOwn(coreKeys, message)) || hashes.has(hashMessageKey(message));
}

export function legacySource(message: string): string | undefined {
  return Object.hasOwn(reverse, message) ? reverse[message] : undefined;
}
