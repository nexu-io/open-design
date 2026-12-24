import { realpathSync, statSync } from "node:fs";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { type LegacyProject, loadLegacyHandoffContract, openLegacy027, writeOfflinePackageAtomic } from "@open-design/desktop-adapters";

// Resolve from the adapter entry so pnpm and the flattened installed tree agree.
export function inspectNamespace(directory: string): {
  projects: readonly LegacyProject[]; skipped: number; save(id: string, target: string): void;
} {
  const entry = import.meta.resolve("@open-design/desktop-adapters");
  const contract = loadLegacyHandoffContract(fileURLToPath(new URL("../../../contracts/legacy-handoff-v1.json", entry)));
  const namespace = basename(directory);
  const root = dirname(dirname(directory));
  if (basename(dirname(directory)) !== "namespaces" || !contract.stableNamespaces.includes(namespace)) {
    throw Error("Select a stable namespace");
  }
  const view = openLegacy027(root, namespace, contract.legacyVersion);
  return {
    projects: view.projects, skipped: view.skipped.length,
    save(id: string, target: string): void {
      // Compare real directory identities, including case aliases and junctions.
      const source = statSync(root, { bigint: true });
      let parent = realpathSync.native(dirname(target));
      for (;;) {
        const current = statSync(parent, { bigint: true });
        if (source.dev === current.dev && source.ino === current.ino) throw Error("Read-only source");
        if (parent === dirname(parent)) break;
        parent = dirname(parent);
      }
      writeOfflinePackageAtomic(target, view.exportProject(id));
    },
  };
}
