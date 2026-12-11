import { execFileSync } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { atomicJson, nextId, oldId, readJson, type Paths } from "./fixture.js";

interface Entrances {
  dock: { path: string; owner: string };
  shortcut: { path: string; owner: string };
  protocols: Record<string, string>;
}

export interface EntrancePlan {
  schemes: string[];
  before: Entrances;
  after: Entrances;
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const schemePattern = /^[a-z][a-z0-9+.-]*$/;
// od is the explicitly declared legacy *demo control*, not a historical
// stable assumption. The published stable scheme is opendesign.
const supportedSchemes = new Set(["od", "opendesign"]);

export function readDeclaredSchemes(bundle: string): string[] {
  const plist = join(bundle, "Contents", "Info.plist");
  if (!lstatSync(plist).isFile() || realpathSync(plist) !== plist) throw new Error("Unsafe installed Info.plist");
  let value: unknown;
  try {
    value = JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", plist], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch { throw new Error("Installed Info.plist cannot be read"); }
  if (!record(value)) throw new Error("Invalid installed Info.plist");
  if (!Object.hasOwn(value, "CFBundleURLTypes")) return [];
  const types = value.CFBundleURLTypes;
  if (!Array.isArray(types)) throw new Error("Invalid installed URL types");
  const schemes = new Set<string>();
  for (const entry of types) {
    if (!record(entry) || !Array.isArray(entry.CFBundleURLSchemes) || entry.CFBundleURLSchemes.length === 0) {
      throw new Error("Invalid installed URL type entry");
    }
    for (const scheme of entry.CFBundleURLSchemes) {
      if (typeof scheme !== "string" || !supportedSchemes.has(scheme) || schemes.has(scheme)) {
        throw new Error("Unsupported or duplicate installed URL scheme");
      }
      schemes.add(scheme);
    }
  }
  return [...schemes].sort();
}

function readEntrances(file: string): Entrances {
  if (!lstatSync(file).isFile() || realpathSync(file) !== file) throw new Error("Unsafe fixture entrance registry");
  let value: unknown;
  try { value = readJson<unknown>(file); }
  catch { throw new Error("Malformed fixture entrance registry"); }
  if (!record(value) || !record(value.dock) || !record(value.shortcut) || !record(value.protocols) ||
      Object.keys(value).some(key => !["dock", "shortcut", "protocols"].includes(key)) ||
      [value.dock, value.shortcut].some(entry => typeof entry.path !== "string" || typeof entry.owner !== "string" ||
        Object.keys(entry).some(key => !["path", "owner"].includes(key))) ||
      Object.entries(value.protocols).some(([scheme, owner]) => !schemePattern.test(scheme) || typeof owner !== "string" || owner.length === 0)) {
    throw new Error("Malformed fixture entrance registry");
  }
  return value as unknown as Entrances;
}

const equal = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

function derivePlan(paths: Paths, schemes: string[], before: Entrances): EntrancePlan {
  if ([before.dock, before.shortcut].some(entry => entry.path !== paths.active || entry.owner !== oldId)) {
    throw new Error("Original slot entrance is not owned by the old fixture");
  }
  const owned = Object.keys(before.protocols).filter(scheme => before.protocols[scheme] === oldId).sort();
  if (!equal(owned, schemes) || Object.values(before.protocols).includes(nextId)) {
    throw new Error("Installed URL declarations and fixture protocol ownership conflict");
  }
  const after: Entrances = {
    dock: { ...before.dock, owner: nextId },
    shortcut: { ...before.shortcut, owner: nextId },
    // Do not claim an undeclared scheme or take over a different app's owner.
    protocols: { ...before.protocols },
  };
  for (const scheme of schemes) after.protocols[scheme] = nextId;
  return { schemes, before, after };
}

export function planEntrances(paths: Paths): EntrancePlan {
  return derivePlan(paths, readDeclaredSchemes(paths.active), readEntrances(paths.registry));
}

export function assertEntrancePlan(paths: Paths, expected: EntrancePlan): void {
  if (!equal(planEntrances(paths), expected)) throw new Error("Fixture entrance ownership changed after preflight");
}

function assertSwapReady(paths: Paths, plan: EntrancePlan): void {
  if (!equal(readDeclaredSchemes(paths.backup), plan.schemes) || !equal(readEntrances(paths.registry), plan.before)) {
    throw new Error("Fixture entrance ownership changed before replacement");
  }
}

export function swapEntrances(paths: Paths, plan: EntrancePlan, recordIntent: () => void, clearIntent: () => void): void {
  assertSwapReady(paths, plan);
  recordIntent();
  // The journal fsync itself creates a window for an external modification.
  // If the second check fails, we have *not written* the registry, so record
  // that fact before recovery. Once atomicJson begins, retain intent even on
  // error: recovery must inspect the actual before/after state.
  try { assertSwapReady(paths, plan); }
  catch (error) { clearIntent(); throw error; }
  atomicJson(paths.registry, plan.after);
  if (!equal(readEntrances(paths.registry), plan.after)) throw new Error("Fixture entrance verification failed");
}

export function restoreEntrances(paths: Paths, plan: EntrancePlan): void {
  const prior = readEntrances(paths.registryBackup);
  const schemes = readDeclaredSchemes(paths.active);
  if (!equal(prior, plan.before) || !equal(schemes, plan.schemes) ||
      !equal(derivePlan(paths, schemes, prior), plan)) {
    throw new Error("Fixture entrance recovery snapshot mismatch");
  }
  const current = readEntrances(paths.registry);
  if (equal(current, prior)) return; // crash before registry replacement
  if (!equal(current, plan.after)) throw new Error("Fixture entrance ownership changed; recovery will not overwrite it");
  atomicJson(paths.registry, prior);
  if (!equal(readEntrances(paths.registry), prior)) throw new Error("Fixture entrance recovery verification failed");
}
