import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, lstatSync, mkdirSync, openSync, closeSync, fsyncSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { EntrancePlan } from "./entrances.js";
import type { LocalPreferences } from "./preferences.js";

export const oldId = "io.open-design.desktop.migration-demo";
export const nextId = "io.nexu.openmotion.desktop.migration-demo";
export const origin = "http://127.0.0.1:4173";
export const samples = [
  { id: "poster", title: "Launch poster", file: "index.html", html: "<!doctype html><html><body><div id=\"composition\" data-composition-id=\"poster\" data-width=\"1280\" data-height=\"720\" data-start=\"0\" data-duration=\"5\"><h1>Launch poster</h1></div></body></html>" },
  { id: "story", title: "Product story", file: "index.html", html: "<!doctype html><html><body><div id=\"composition\" data-composition-id=\"story\" data-width=\"1280\" data-height=\"720\" data-start=\"0\" data-duration=\"5\"><h1>Product story</h1></div></body></html>" },
] as const;
export const unsupported = { id: "local-only", title: "Local agent workspace", reason: "Local-only workflow; incompatible with cloud import" };

export interface FixtureConfig {
  schema: 1;
  installationId: string;
  artifactUrl: string;
  sha512: string;
  node: string;
  nextProfile: string;
  cloudOrigin: string;
}

export interface ProjectManifest {
  sourceProjectId: string;
  title: string;
  archiveSha256: string;
  bytes: number;
}

export interface Consent {
  jobId: string;
  projects: ProjectManifest[];
  manifestHash: string;
}

export interface Journal {
  consent: Consent;
  phase: string;
  history: { phase: string; at: string }[];
  nextPid?: number;
  oldPid?: number;
  error?: string;
  receipt?: unknown;
  entrancePlan?: EntrancePlan;
  entranceWriteIntent?: boolean;
  localPreferences?: LocalPreferences;
}

export const hash = (algorithm: "sha256" | "sha512", contents: string | Buffer) => createHash(algorithm).update(contents).digest("hex");

export function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

export function atomicJson(file: string, value: unknown): void {
  const temp = file + "." + randomUUID() + ".new";
  const fd = openSync(temp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, JSON.stringify(value, null, 2) + "\n");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, file);
    syncDirectory(dirname(file));
  } finally {
    rmSync(temp, { force: true });
  }
}

export function syncDirectory(path: string): void {
  const fd = openSync(path, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function fixturePaths(root: string) {
  const nextData = readJson<FixtureConfig>(join(root, "fixture.json")).nextProfile;
  return {
    root,
    config: join(root, "fixture.json"),
    applications: join(root, "Applications"),
    active: join(root, "Applications", "Open Design.app"),
    // Backup name intentionally lacks .app; outside the fake Applications.
    backup: join(root, "old-backup.bundle"),
    discarded: join(root, "next-retained.bundle"),
    staging: join(root, "staging"),
    projects: join(root, "projects"),
    exports: join(root, "exports"),
    preview: join(root, "preview.json"),
    registry: join(root, "entrances.json"),
    registryBackup: join(root, "entrances-before.json"),
    journal: join(root, "transaction.json"),
    consent: join(root, "consent.json"),
    cancel: join(root, "cancel-request"),
    helper: join(root, "helper.js"),
    lock: join(root, "helper.lock"),
    oldData: join(root, "old-profile"),
    preferenceSource: join(root, "old-profile", "migration-preferences-source.json"),
    localPreferences: join(root, "migration-local-preferences.json"),
    nextHome: join(root, "next-home"),
    nextData,
    localPreferencesReceipt: join(nextData, "migration-preferences-receipt.json"),
  };
}

export type Paths = ReturnType<typeof fixturePaths>;

// This executable is intentionally limited to a newly-created disposable fixture.
// It never accepts an installation path, a project root or a destination URL from UI.
export function validateFixture(root: string): Paths {
  if (process.platform !== "darwin" || process.arch !== "arm64") throw new Error("Demo requires macOS arm64");
  const canonical = realpathSync(root);
  if (dirname(canonical) !== realpathSync(tmpdir()) || !/^od-inplace-demo-[A-Za-z0-9]+$/.test(basename(canonical))) {
    throw new Error("Not a disposable migration fixture");
  }
  const configPath = join(canonical, "fixture.json");
  if (!lstatSync(configPath).isFile() || realpathSync(configPath) !== configPath) throw new Error("Unsafe fixture config");
  const paths = fixturePaths(canonical);
  if (dirname(paths.nextData) !== realpathSync(tmpdir()) || !/^openmotion-migration-demo-[A-Za-z0-9]+$/.test(basename(paths.nextData))) {
    throw new Error("Unsafe Next demo profile");
  }
  for (const path of [canonical, paths.applications, paths.projects, paths.exports, paths.staging, paths.oldData, paths.nextHome, paths.nextData]) {
    if (!lstatSync(path).isDirectory() || realpathSync(path) !== path) throw new Error("Unsafe fixture directory");
    if (lstatSync(path).uid !== process.getuid?.()) throw new Error("Fixture ownership mismatch");
  }
  const config = readJson<FixtureConfig>(paths.config);
  if (config.schema !== 1 || !/^[0-9a-f]{128}$/.test(config.sha512)) throw new Error("Malformed fixture config");
  const cloud = new URL(config.cloudOrigin);
  if (cloud.protocol !== "http:" || cloud.hostname !== "127.0.0.1" || cloud.origin !== config.cloudOrigin) throw new Error("Cloud must be loopback");
  const url = new URL(config.artifactUrl);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password || url.search || url.hash) {
    throw new Error("Artifact must be hosted on the local fixture server");
  }
  return paths;
}

export function bundleExecutable(bundle: string, expectedId: string): string {
  if (!lstatSync(bundle).isDirectory() || realpathSync(bundle) !== bundle) throw new Error("Unsafe bundle");
  const plist = join(bundle, "Contents", "Info.plist");
  if (!lstatSync(plist).isFile() || realpathSync(plist) !== plist) throw new Error("Unsafe bundle Info.plist");
  const read = (key: string) => execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :" + key, plist], { encoding: "utf8" }).trim();
  if (read("CFBundleIdentifier") !== expectedId) throw new Error("Unexpected bundle identity");
  const executable = read("CFBundleExecutable");
  if (!executable || basename(executable) !== executable || executable === "." || executable === "..") throw new Error("Invalid bundle executable");
  const full = join(bundle, "Contents", "MacOS", executable);
  if (!lstatSync(full).isFile() || realpathSync(full) !== full) throw new Error("Invalid bundle executable");
  const arches = execFileSync("/usr/bin/lipo", ["-archs", full], { encoding: "utf8" }).trim().split(/\s+/);
  if (!arches.includes("arm64")) throw new Error("Bundle is not arm64");
  return full;
}

export function verifyBundle(bundle: string, expectedId: string): string {
  const full = bundleExecutable(bundle, expectedId);
  // Ad-hoc local demo signing only; this is NOT a Developer ID trust policy.
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle], { stdio: "pipe" });
  return full;
}

export function snapshotProjects(paths: Paths): ProjectManifest[] {
  return samples.map(sample => {
    const source = join(paths.projects, sample.id, sample.file);
    const expected = Buffer.from(sample.html);
    if (realpathSync(source) !== source || !readFileSync(source).equals(expected)) throw new Error("Synthetic source modified; rebuild fixture");
    const archive = join(paths.exports, sample.id + ".zip");
    // ZIP only the explicitly allowlisted synthetic file (never walk a real tree).
    execFileSync("/usr/bin/zip", ["-q", "-X", archive, sample.file], { cwd: dirname(source) });
    const data = readFileSync(archive);
    return { sourceProjectId: sample.id, title: sample.title, archiveSha256: hash("sha256", data), bytes: data.length };
  });
}

export function selectedBytes(paths: Paths, project: ProjectManifest): Buffer {
  const sample = samples.find(x => x.id === project.sourceProjectId);
  if (!sample || sample.title !== project.title) throw new Error("Non-fixture project");
  const archive = join(paths.exports, sample.id + ".zip");
  if (realpathSync(archive) !== archive) throw new Error("Unsafe archive");
  const bytes = readFileSync(archive);
  if (bytes.length !== project.bytes || hash("sha256", bytes) !== project.archiveSha256) throw new Error("Consent snapshot changed");
  // Verify the only entry is the known synthetic file and its content.
  const entries = execFileSync("/usr/bin/unzip", ["-Z1", archive], { encoding: "utf8" }).trim();
  if (entries !== sample.file || !execFileSync("/usr/bin/unzip", ["-p", archive, sample.file]).equals(Buffer.from(sample.html))) {
    throw new Error("Archive contains data outside the synthetic fixture");
  }
  return bytes;
}

export function journalPhase(paths: Paths, journal: Journal, phase: string): void {
  journal.phase = phase;
  journal.history.push({ phase, at: new Date().toISOString() });
  atomicJson(paths.journal, journal);
}

export function prepareDirectories(paths: Paths): void {
  for (const p of [paths.applications, paths.staging, paths.projects, paths.exports, paths.oldData, paths.nextHome]) mkdirSync(p, { mode: 0o700 });
  for (const sample of samples) {
    const dir = join(paths.projects, sample.id);
    mkdirSync(dir, { mode: 0o700 });
    writeFileSync(join(dir, sample.file), sample.html, { mode: 0o600 });
  }
  mkdirSync(join(paths.projects, unsupported.id), { mode: 0o700 });
  writeFileSync(join(paths.projects, unsupported.id, "notes.txt"), "Synthetic local-only project; never uploaded.\n");
  atomicJson(paths.preferenceSource, {
    "open-design:locale": "en",
    "open-design:locale-source": "manual",
    "open-design:config": JSON.stringify({ theme: "light", recentLinkedDirs: ["SYNTHETIC_EXCLUDED_PATH"] }),
  });
}
