import { audit, readRegistry } from "./audit.ts";
import { catalogPath, snapshot, type Snapshot } from "./surfaces.ts";
import type { Registry } from "./features.ts";

function version(files: Snapshot, definitions: Registry) {
  const { surfaces, owners } = audit(files, definitions);
  const known = new Set<string>();
  const links = new Map<string, Map<string, string>>();
  for (const [key, spec] of Object.entries(definitions)) {
    const items = new Map<string,string>();
    for (const id of spec.surfaces) {
      const entry = surfaces.get(id);
      if (entry) {
        items.set(id, entry.digest);
        known.add(entry.file);
      }
    }
    for (const path of spec.sources ?? []) {
      const body = files.get(path);
      if (body !== undefined) { items.set(path, body); known.add(path); }
    }
    if (items.size || (!spec.surfaces.length && !spec.sources && files.has(catalogPath))) links.set(key, items);
  }
  // Keep unclassified historical entries visible with zero inferred cases.
  for (const [id, entry] of surfaces) if (!owners.has(id)) links.set(id, new Map([[id,entry.digest]]));
  return { links, known };
}

export function compare(before: Snapshot, after: Snapshot) {
  const prior = readRegistry(before);
  const current = readRegistry(after);
  const a = version(before, prior);
  const b = version(after, current);
  const uncertain = [...new Set([...before.keys(), ...after.keys()])].filter(file =>
    file !== catalogPath && before.get(file) !== after.get(file) && !a.known.has(file) && !b.known.has(file));
  const changes = [];
  for (const key of new Set([...a.links.keys(), ...b.links.keys()])) {
    const old = a.links.get(key);
    const next = b.links.get(key);
    const kind = !old ? "added" : !next ? "removed" : "changed";
    const affected = [...new Set([...old?.keys() ?? [], ...next?.keys() ?? []])]
      .filter(id => old?.get(id) !== next?.get(id));
    if (kind === "changed" && !affected.length && JSON.stringify(prior[key]) === JSON.stringify(current[key])) continue;
    const spec = kind === "removed" ? prior[key] : current[key];
    changes.push({ key, kind, name: spec?.name ?? key, cases: spec?.cases ?? [], affected });
  }
  return { scope: "full", historical: !before.has(catalogPath) || !after.has(catalogPath), uncertain, changes };
}
export function releaseChanges(previous: string, commit: string) {
  return { previous, commit, ...compare(snapshot(previous), snapshot(commit)) };
}
export type Changes = ReturnType<typeof releaseChanges>;
