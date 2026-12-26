import { randomUUID } from "node:crypto";
import { accessSync, constants, lstatSync } from "node:fs";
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

// Beta 1–3 treat a null owner as permission for *any* account to use the
// guest partition. Reserve a valid v1 key when the real owner is unknown.
const unknownOwner = "0".repeat(24);

function partitionExists(root: string, id: string): boolean {
  const path = join(root, "profile", "Partitions", "studio-v2-" + id);
  assertNoSymlinkPath(path);
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (!existing) return false;
  if (!existing.isDirectory()) throw Object.assign(Error("Invalid partition directory"), { code: "ENOTDIR" });
  accessSync(path, constants.R_OK | constants.W_OK | constants.X_OK);
  return true;
}

// A verified account may reclaim its exact keyed partition, never an
// unidentified guest directory. Only a fresh guest can acquire a new owner.
export function studioPartition(root: string, mapping: Profiles, key: string | null): { name: string; owner: string | null } {
  if (key && (key !== mapping.owner || key === unknownOwner)) {
    if (!/^[0-9a-f]{24}$/.test(key)) throw Error("Invalid partition key");
    if (partitionExists(root, key) || mapping.owner || mapping.active) {
      return { name: "persist:studio-v2-" + key, owner: mapping.owner ?? unknownOwner };
    }
  }
  const guest = "guest-" + mapping.guest;
  partitionExists(root, guest);
  return { name: "persist:studio-v2-" + guest, owner: key ?? mapping.owner };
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
