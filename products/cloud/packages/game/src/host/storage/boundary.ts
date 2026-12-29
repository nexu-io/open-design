import { draftKey, readDraft, writeDraft } from "../account/draft.ts";
import { getGameHost, isCurrentGameHost } from "../binding.ts";
import type { Area, Change } from "../types.ts";
import type { createGameStorage } from "./index.ts";

type MountedStorage = Awaited<ReturnType<typeof createGameStorage>>;

export const readStorage = (area: Area, key: string) =>
  area === "session" && key === draftKey ? readDraft() : getGameHost().storage.read(area, key);
export const writeStorage = (area: Area, key: string, value: string | null) =>
  area === "session" && key === draftKey ? writeDraft(value) : getGameHost().storage.write(area, key, value);
export const storageKeys = (area: Area, prefix: string) => getGameHost().storage.keys(area, prefix);
export const subscribeStorage = (area: Area, listener: (event: Change) => void) => getGameHost().storage.subscribe(area, listener);
export const hydrateStorage = (area: Area, keys: readonly string[]) => getGameHost().storage.hydrate(area, keys);
export const flushStorage = () => getGameHost().storage.flush();
export const storageLifetime = () => getGameHost().signal;
export function captureStorageScope() {
  const host = getGameHost();
  const storage = host.storage as MountedStorage;
  const epoch = storage.generation();
  const current = () => isCurrentGameHost(host) && epoch === storage.generation();
  return {
    current,
    remixChanged(snapshot: () => boolean) {
      if (current()) storage.remixChanged(snapshot);
    },
    async commit(write: () => boolean) {
      if (!current() || !write()) return false;
      try {
        await host.storage.flush();
        return current();
      } catch {
        // fail-open: The caller shows its unsaved warning and keeps the theme in memory.
        return false;
      }
    },
  };
}
export const notifyStorage = (area: Area, key: string) => {
  const storage = getGameHost().storage as MountedStorage;
  storage.notify(area, key);
};
