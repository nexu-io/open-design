import manifest from '../../../open-design.json' with { type: 'json' };
import {
  LEGACY_STORAGE_PREFIXES,
  UI_PREFERENCES_SYNCED_STORAGE_KEY,
} from '../../../../../packages/opentv-shared/ui-preferences.ts';

export const storagePrefix = `od.${manifest.name}.v${manifest.od.storage.schemaVersion}.`;

export interface Preferences {
  hasStoredData?(): boolean;
  get(key: string): string | null;
  set(key: string, value: string): void;
}

function legacyCandidateKeys(key: string): string[] {
  if (key === UI_PREFERENCES_SYNCED_STORAGE_KEY) return [];
  const candidates = [`${manifest.name}.${key}`];
  for (const prefix of LEGACY_STORAGE_PREFIXES) {
    const candidate = prefix + key;
    if (candidate !== storagePrefix + key && !candidates.includes(candidate)) {
      candidates.push(candidate);
    }
  }
  return candidates;
}

export function localPreferences(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> & { length?: number }): Preferences {
  const physical = (key: string) => storagePrefix + key;
  // Keep user and workspace identifiers out of physical storage keys. Read the
  // current record on each write so another tab's drafts are preserved.
  const draftRecord = physical('homeDrafts');
  function readDrafts() {
    const drafts = new Map<string, string>();
    const saved = getStorage().getItem(draftRecord);
    if (saved) {
      try {
        for (const entry of JSON.parse(saved)) {
          if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'string') {
            drafts.set(entry[0], entry[1]);
          }
        }
      } catch {
        // fail-open: a damaged draft must not prevent the home page from opening.
      }
    }
    return drafts;
  }
  function getStorage() {
    return storage ?? localStorage;
  }
  return {
    hasStoredData() {
      try {
        return Boolean(getStorage().length);
      } catch {
        // fail-open: the native profile snapshot is still available.
        return false;
      }
    },
    get(key) {
      if (key.startsWith('homeDraft.')) return readDrafts().get(key) ?? null;
      const target = getStorage();
      const value = target.getItem(physical(key));
      if (value !== null) return value;
      for (const legacy of legacyCandidateKeys(key)) {
        const old = target.getItem(legacy);
        if (old !== null) {
          try {
            target.setItem(physical(key), old);
            target.removeItem(legacy);
          } catch {
            // fail-open: keep using the old value if storage is full or read-only.
          }
          return old;
        }
      }
      return null;
    },
    set(key, value) {
      const target = getStorage();
      if (!key.startsWith('homeDraft.')) return target.setItem(physical(key), value);
      const drafts = readDrafts();
      if (value) drafts.set(key, value);
      else drafts.delete(key);
      if (drafts.size) target.setItem(draftRecord, JSON.stringify([...drafts]));
      else target.removeItem(draftRecord);
    },
  };
}

export function tabStorage() {
  return window.sessionStorage;
}
