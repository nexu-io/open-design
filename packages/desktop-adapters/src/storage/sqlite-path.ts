import { toNamespacedPath } from "node:path";
import { pathToFileURL } from "node:url";

// Keep OS paths for identity and link checks. Only SQLite receives this URI.
// Escape the entire Windows path (including the namespace '?') and retain
// normal VFS locking for the DB, its sidecars, the probe and the lock DBs.
export function sqlitePath(file: string, mode?: "immutable"): string {
  if (process.platform !== "win32") return mode ? pathToFileURL(file).href + "?immutable=1" : file;
  const path = encodeURIComponent(toNamespacedPath(file));
  return "file:" + path + "?vfs=win32-longpath" + (mode ? "&immutable=1" : "");
}
