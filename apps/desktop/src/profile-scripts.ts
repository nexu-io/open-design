import { accessOrigin, cloud, studio } from "./cloud.js";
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
    const excludeMatches = previewPatterns();
    excludeMatches.push(accessOrigin + "/*");
    if (cloud === "test") excludeMatches.push(new URL("/cdn-cgi/*", studio).href);
    // Electron globs include the port. Keep local previews and preload
    // admission pinned to the same exact loopback authority as navigation.
    const filters = cloud === "local"
      ? { excludeGlobs: excludeMatches, ...(matches && { includeGlobs: matches }) }
      : { excludeMatches, ...(matches && { matches }) };
    const id = profile.registerPreloadScript({
      type: "frame", ...filters, filePath: fileURLToPath(new URL(name, import.meta.url)),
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
