import { previewPatterns } from "./project-route.js";
import type { Session, WebContents } from "electron";
import { fileURLToPath } from "node:url";

// Preload registrations affect every future frame in the partition.
const registrations = new WeakMap<Session, Map<string, { id: string; users: number }>>();
export function attachProfileScript(view: WebContents, name: string, matches?: string[]): void {
  const profile = view.session;
  const scripts = registrations.get(profile) ?? new Map<string, { id: string; users: number }>();
  registrations.set(profile, scripts);
  let entry = scripts.get(name);
  if (!entry) {
    const id = profile.registerPreloadScript({
      type: "frame", excludeMatches: previewPatterns, filePath: fileURLToPath(new URL(name, import.meta.url)), ...(matches && { matches }),
    });
    entry = { id, users: 0 };
    scripts.set(name, entry);
  }
  entry.users++;
  view.once("destroyed", () => {
    if (--entry.users) return;
    scripts.delete(name);
    profile.unregisterPreloadScript(entry.id);
  });
}
