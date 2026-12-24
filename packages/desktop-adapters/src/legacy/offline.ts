import { createHash } from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readSync, realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { readLegacyCatalog, type LegacyProject } from "../storage/legacy-catalog.js";

const MiB = 1024 * 1024;
const digest = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

function directory(path: string): string {
  if (!isAbsolute(path) || !lstatSync(path).isDirectory() || realpathSync.native(path) !== path) {
    throw new Error("Unsafe legacy directory");
  }
  return path;
}

function read(path: string, limit: number): Buffer {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || realpathSync.native(path) !== path) throw new Error("Unsafe file");
  if (stat.size > limit) throw new Error("Size limit");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK);
  try {
    const current = fstatSync(fd);
    if (current.dev !== stat.dev || current.ino !== stat.ino || current.size !== stat.size) throw new Error("Changed file");
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const count = readSync(fd, bytes, offset, stat.size - offset, offset);
      if (!count) throw new Error("Truncated file");
      offset += count;
    }
    return bytes;
  } finally {
    closeSync(fd);
  }
}

function catalog(root: string): Buffer {
  const file = join(directory(root), "app.sqlite");
  for (const suffix of ["-wal", "-journal"]) {
    const sidecar = lstatSync(file + suffix, { throwIfNoEntry: false });
    if (sidecar && (!sidecar.isFile() || sidecar.size)) throw new Error("Uncheckpointed legacy database");
  }
  const bytes = read(file, 64 * MiB);
  if (bytes.length < 100 || bytes.toString("latin1", 0, 16) !== "SQLite format 3\0") throw new Error("Invalid database");
  return bytes;
}

interface Entry {
  path: string;
  sha256: string;
  base64: string;
}

function collect(root: string): Entry[] {
  const entries: Entry[] = [];
  let remaining = 32 * MiB;
  let budget = 4096;
  function walk(folder: string, prefix: string, depth: number): void {
    if (depth > 32) throw new Error("Depth limit");
    const dir = opendirSync(directory(folder));
    try {
      for (let item; (item = dir.readSync());) {
        if (--budget < 0) throw new Error("Entry limit");
        const name = item.name;
        if (name.startsWith(".")) continue;
        if (/[\\/:*?"<>|\u0000-\u001f\ufffd]|[ .]$/.test(name)) throw new Error("Unsafe name");
        const path = join(folder, name);
        if (item.isDirectory()) walk(path, prefix + name + "/", depth + 1);
        else {
          const bytes = read(path, Math.min(remaining, 16 * MiB));
          remaining -= bytes.length;
          entries.push({ path: prefix + name, sha256: digest(bytes), base64: bytes.toString("base64") });
        }
      }
    } finally {
      dir.closeSync();
    }
  }
  walk(root, "", 0);
  return entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

export interface OfflinePackage {
  readonly bytes: Buffer;
  readonly sha256: string;
}

export function verifyOffline(bytes: Buffer, expectedSha256: string): boolean {
  if (digest(bytes) !== expectedSha256) return false;
  try {
    const bundle = JSON.parse(bytes.toString("utf8"));
    return bundle.format === "od-project-v1" && Array.isArray(bundle.files) &&
      bundle.files.every((entry: Entry) => digest(Buffer.from(entry.base64, "base64")) === entry.sha256);
  } catch {
    return false;
  }
}

export interface LegacyView {
  readonly projects: readonly LegacyProject[];
  readonly catalogSha256: string;
  exportProject(id: string): OfflinePackage;
}

// Internal host only. The host supplies a canonical product root and version
// from install detection. No receipt, environment override or renderer paths.
export function openLegacy027(productRoot: string, namespace: string, version: string): LegacyView {
  if (!/^0\.27\.(0|[1-9]\d*)$/.test(version)) throw new Error("Unsupported legacy version");
  if (!["release-stable", "release-stable-intel", "release-stable-win"].includes(namespace)) {
    throw new Error("Unknown namespace");
  }
  const root = directory(join(directory(productRoot), "namespaces", namespace, "data"));
  const scratch = realpathSync.native(tmpdir());
  const rel = relative(productRoot, scratch);
  if (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep)) throw new Error("Unsafe scratch");
  const snapshot = catalog(root);
  const catalogSha256 = digest(snapshot);
  const projects = Object.freeze(readLegacyCatalog(snapshot, scratch).map(p => Object.freeze(p)));
  function check(): void {
    if (digest(catalog(root)) !== catalogSha256) throw new Error("Changed catalog");
  }
  check();
  return {
    projects, catalogSha256,
    exportProject(id) {
      const project = projects.find(p => p.id === id);
      if (!project || project.external) throw new Error("Unavailable project");
      check();
      const folder = join(root, "projects", project.id);
      const encode = (): Buffer => Buffer.from(JSON.stringify({
        format: "od-project-v1", version, project, files: collect(folder),
      }));
      const bytes = encode();
      const sha256 = digest(bytes);
      if (digest(encode()) !== sha256) throw new Error("Changed project");
      check();
      return { bytes, sha256 };
    },
  };
}
