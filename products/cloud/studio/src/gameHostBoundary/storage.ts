import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';

export type Area = 'local' | 'session';
export type Change = { key: string | null; newValue: string | null };

function storageFor(area: Area): Storage | null {
  return area === 'local' ? safeLocalStorage() : safeSessionStorage();
}

function browserStorage(area: Area): Storage {
  const storage = storageFor(area);
  if (!storage) throw new DOMException('Storage unavailable', 'SecurityError');
  return storage;
}

export function readStorage(area: Area, key: string): string | null {
  return browserStorage(area).getItem(key);
}

export function writeStorage(area: Area, key: string, value: string | null): void {
  const storage = browserStorage(area);
  if (value === null) storage.removeItem(key);
  else storage.setItem(key, value);
}

export function storageKeys(area: Area, prefix: string): readonly string[] {
  const storage = browserStorage(area);
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  return keys;
}

// Native storage events are only sent to other documents.
const localChanges = { local: new EventTarget(), session: new EventTarget() };

export function subscribeStorage(area: Area, listener: (change: Change) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  function receive(event: StorageEvent) {
    if (!event.storageArea || event.storageArea === storageFor(area)) listener(event);
  }
  window.addEventListener('storage', receive);
  localChanges[area].addEventListener('storage', receive as EventListener);
  return () => {
    window.removeEventListener('storage', receive);
    localChanges[area].removeEventListener('storage', receive as EventListener);
  };
}

export function notifyStorage(area: Area, key: string): void {
  if (typeof window === 'undefined') return;
  const storageArea = storageFor(area);
  if (storageArea) localChanges[area].dispatchEvent(new StorageEvent('storage', { key, storageArea }));
}

// Native storage is synchronous and has no pending reads or writes.
export async function hydrateStorage(_area: Area, _keys: readonly string[]): Promise<void> {}
export async function flushStorage(): Promise<void> {}

// Standalone modules live for the whole page.
export function storageLifetime(): AbortSignal | undefined { return undefined; }

// Only the mounted store has an asynchronous write queue and account generations.
export function captureStorageScope(): {
  current(): boolean;
  commit(write: () => boolean): Promise<boolean>;
} | undefined { return undefined; }
