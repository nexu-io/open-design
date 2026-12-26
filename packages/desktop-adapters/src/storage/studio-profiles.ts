import { randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { assertNoSymlinkPath } from "../os-security/handle-guard.js";
import { JsonStorageError, SafeJsonFile } from "./safe-json-file.js";
import { layoutPath, repairDesktopDataLayout } from "./data-layout.js";

const schema = z.strictObject({
  guest: z.string().uuid(),
  owner: z.string().regex(/^[0-9a-f]{24}$/).nullable(),
  active: z.string().min(1).nullable(), // Last successfully hydrated account, for startup only.
});

interface Profiles { guest: string; owner: string | null; active: string | null }
const indexPath = (root: string) => join(root, "studio-profiles.json");

export function studioProfiles(root: string, repair = false): { file: SafeJsonFile<Profiles>; initial: Profiles } {
  const file = new SafeJsonFile({ filePath: indexPath(root), schema, currentReaderVersion: 1, currentWriterVersion: 1 });
  if (repair) file.quarantineCorrupt();
  const saved = file.read() ?? file.writeIfMissing({ guest: randomUUID(), owner: null, active: null });
  return { file, initial: saved.data };
}

// A directory name is never proof of a login. A verified account can reclaim
// its exact keyed partition. A guest UUID without an owner cannot be inferred.
export function studioPartition(root: string, mapping: Profiles, key: string | null): { name: string; owner: string | null } {
  let id = "guest-" + mapping.guest;
  if (key && key !== mapping.owner) {
    if (!/^[0-9a-f]{24}$/.test(key)) throw Error("Invalid partition key");
    const path = join(root, "profile", "Partitions", "studio-v2-" + key);
    assertNoSymlinkPath(path);
    const existing = lstatSync(path, { throwIfNoEntry: false });
    if (existing && !existing.isDirectory()) throw Error("Invalid partition directory");
    if (mapping.owner || mapping.active || existing) id = key;
  }
  return { name: "persist:studio-v2-" + id, owner: id === key ? mapping.owner : key ?? mapping.owner };
}

export function startupRepair(root: string, error: JsonStorageError): {
  reason: "layoutDamage" | "profileDamage"; repair(): void;
} | undefined {
  if (error.kind !== "corrupt") return;
  if (error.filePath === layoutPath(root)) {
    return { reason: "layoutDamage", repair: () => repairDesktopDataLayout(root) };
  }
  if (error.filePath === indexPath(root)) {
    return { reason: "profileDamage", repair: () => studioProfiles(root, true) };
  }
}
