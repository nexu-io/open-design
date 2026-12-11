import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, lstatSync, mkdirSync, openSync, closeSync, fsyncSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { classifyFrozenArchive, type PreflightTool, type Reason, type SourceKind } from "./preflight.js";

export const oldId = "io.open-design.desktop.migration-demo";
export const nextId = "io.nexu.openmotion.desktop.migration-demo";
export const origin = "http://127.0.0.1:4173";
interface Sample { id: string; title: string; file: string; html: string; kind: SourceKind }
const motion = (id: string, body: string) =>
  '<!doctype html><html><body><div id="composition" data-composition-id="' + id +
  '" data-width="1280" data-height="720" data-start="0" data-duration="5" data-no-timeline>' +
  body + '</div></body></html>';
const timed = (title: string) => '<div id="title" class="clip" data-start="0" data-duration="5" data-track-index="0">' + title + '</div>';
export const samples: readonly Sample[] = [
  { id: "poster", title: "Launch poster", file: "index.html", html: motion("poster", timed("Launch poster")), kind: "motion" },
  { id: "story", title: "Product story", file: "index.html", html: motion("story", timed("Product story")), kind: "motion" },
  { id: "broken-motion", title: "Missing image", file: "index.html", html: motion("broken", '<img id="image" src="missing.png" data-start="0" data-duration="5" data-track-index="0">'), kind: "motion" },
  { id: "design", title: "Design prototype", file: "index.html", html: "<!doctype html><html><body><h1>Design prototype</h1></body></html>", kind: "unsupported" },
  { id: "deck", title: "Design deck", file: "index.html", html: "<!doctype html><html><body><section>Slide</section></body></html>", kind: "unsupported" },
  { id: "game", title: "Game project", file: "index.html", html: "<!doctype html><html><body><h1>Game project</h1></body></html>", kind: "unsupported" },
  { id: "local-only", title: "Local agent workspace", file: "notes.txt", html: "Synthetic local-only project; never uploaded.\n", kind: "unsupported" },
];

export interface FixtureConfig {
  schema: 1;
  installationId: string;
  artifactUrl: string;
  sha512: string;
  node: string;
  nextProfile: string;
  cloudOrigin: string;
  preflightSha256: string;
  ffmpegSha256: string;
}

export interface ProjectManifest {
  sourceProjectId: string;
  title: string;
  archiveSha256: string;
  bytes: number;
}

export interface StayOnOldProject { sourceProjectId: string; title: string; reason: Reason }
export interface ProjectPreview { projects: ProjectManifest[]; stayOnOld: StayOnOldProject[] }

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
    checker: join(root, "source-preflight.cjs"),
    ffmpeg: join(root, "preflight-ffmpeg"),
    lock: join(root, "helper.lock"),
    oldData: join(root, "old-profile"),
    nextHome: join(root, "next-home"),
    nextData: readJson<FixtureConfig>(join(root, "fixture.json")).nextProfile,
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
  if (config.schema !== 1 || !/^[0-9a-f]{128}$/.test(config.sha512) || !/^[a-f0-9]{64}$/.test(config.preflightSha256) || !/^[a-f0-9]{64}$/.test(config.ffmpegSha256)) throw new Error("Malformed fixture config");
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

function tool(paths: Paths): PreflightTool {
  const cfg = readJson<FixtureConfig>(paths.config);
  return { node: cfg.node, checker: paths.checker, checkerSha256: cfg.preflightSha256, ffmpeg: paths.ffmpeg, ffmpegSha256: cfg.ffmpegSha256 };
}

export function snapshotProjects(paths: Paths): ProjectPreview {
  const preview: ProjectPreview = { projects: [], stayOnOld: [] };
  for (const sample of samples) {
    const source = join(paths.projects, sample.id, sample.file);
    try {
      const expected = Buffer.from(sample.html);
      if (realpathSync(source) !== source || !readFileSync(source).equals(expected)) {
        preview.stayOnOld.push({ sourceProjectId: sample.id, title: sample.title, reason: "ARCHIVE_MISMATCH" });
        continue;
      }
      const archive = join(paths.exports, sample.id + ".zip");
      // Export only the explicitly allowlisted synthetic file.
      execFileSync("/usr/bin/zip", ["-q", "-X", archive, sample.file], { cwd: dirname(source) });
      const data = readFileSync(archive);
      const spec = { sourceProjectId: sample.id, title: sample.title, archiveSha256: hash("sha256", data), bytes: data.length };
      const result = classifyFrozenArchive(tool(paths), spec, data, sample.kind);
      if (result.outcome === "eligible") preview.projects.push(spec);
      else preview.stayOnOld.push({ sourceProjectId: sample.id, title: sample.title, reason: result.reason });
    } catch {
      preview.stayOnOld.push({ sourceProjectId: sample.id, title: sample.title, reason: "PREFLIGHT_UNAVAILABLE" });
    }
  }
  return preview;
}

export function selectedBytes(paths: Paths, project: ProjectManifest): Buffer {
  const sample = samples.find(x => x.id === project.sourceProjectId);
  if (!sample || sample.kind !== "motion" || sample.title !== project.title) throw new Error("Non-fixture project");
  const source = join(paths.projects, sample.id, sample.file);
  if (realpathSync(source) !== source || !readFileSync(source).equals(Buffer.from(sample.html))) throw new Error("Synthetic source changed after consent");
  const archive = join(paths.exports, sample.id + ".zip");
  if (realpathSync(archive) !== archive) throw new Error("Unsafe archive");
  const bytes = readFileSync(archive);
  if (bytes.length !== project.bytes || hash("sha256", bytes) !== project.archiveSha256) throw new Error("Consent snapshot changed");
  // Verify the only entry is the known synthetic file and its content.
  const entries = execFileSync("/usr/bin/unzip", ["-Z1", archive], { encoding: "utf8" }).trim();
  if (entries !== sample.file || !execFileSync("/usr/bin/unzip", ["-p", archive, sample.file]).equals(Buffer.from(sample.html))) {
    throw new Error("Archive contains data outside the synthetic fixture");
  }
  const result = classifyFrozenArchive(tool(paths), project, bytes, sample.kind);
  if (result.outcome !== "eligible") throw new Error("Preflight rejected project; stay on old: " + result.reason);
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
}
