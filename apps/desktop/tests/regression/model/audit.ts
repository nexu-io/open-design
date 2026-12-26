import { buildPlan, parseRegistry, product, type Registry } from "./features.ts";
import { catalogPath, discover, snapshot, type Snapshot } from "./surfaces.ts";

export function audit(files: Snapshot, definitions: Registry = product) {
  const { surfaces, dynamic } = discover(files);
  const owners = new Map<string, string>();
  const errors = [...dynamic];
  for (const [key, spec] of Object.entries(definitions)) {
    for (const id of spec.surfaces) {
      if (owners.has(id)) errors.push("Duplicate surface " + id);
      owners.set(id, key);
      if (!surfaces.has(id)) errors.push("Removed surface " + id + " from " + key);
    }
    for (const path of spec.sources ?? []) if (!files.has(path)) errors.push("Removed source " + path + " from " + key);
  }
  for (const [key, s] of surfaces) if (!owners.has(key)) errors.push("New surface " + key + " in " + s.file);
  if (errors.length) errors.push("Edit " + catalogPath + ": register new keys in surfaces with cases, remove deleted keys, then rerun features.");
  return { errors, owners, surfaces, ...buildPlan(definitions) };
}

export function readRegistry(files: Snapshot) {
  const data = files.get(catalogPath);
  if (!data) return product;
  const parsed = JSON.parse(data);
  // Releases before the one-file registry have a display-only array catalog.
  if (Object.values(parsed).every(Array.isArray) && Object.keys(parsed).length) return product;
  return parseRegistry(parsed);
}

export function inspect(commit?: string) {
  const files = snapshot(commit);
  const definitions = readRegistry(files);
  const { errors, surfaces, rows, exclusions } = audit(files, definitions);
  return { commit, errors, surfaces: surfaces.size, rows, exclusions, definitions };
}
