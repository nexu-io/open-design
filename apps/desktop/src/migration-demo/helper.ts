import { createHash, randomUUID } from "node:crypto";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, lstatSync, mkdirSync, realpathSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { atomicJson, bundleExecutable, hash, journalPhase, nextId, oldId, readJson, selectedBytes, syncDirectory, validateFixture, verifyBundle, type Consent, type FixtureConfig, type Journal, type Paths, type ProjectManifest } from "./fixture.js";
import { awaitCondition, CloudJob, receiptMatches, type ReadyReceipt } from "./cloud.js";
import { assertEntrancePlan, planEntrances, restoreEntrances, swapEntrances } from "./entrances.js";
import { snapshotLocalPreferences, validLocalPreferences, verifyLocalPreferencesReceipt, type LocalPreferences } from "./preferences.js";

function syncRename(from: string, to: string): void {
  if (existsSync(to)) throw new Error("Unexpected occupied bundle path");
  renameSync(from, to);
  syncDirectory(dirname(from));
  if (dirname(to) !== dirname(from)) syncDirectory(dirname(to));
}

function checkCanceled(paths: Paths) {
  if (existsSync(paths.cancel)) throw new Error("Canceled by user");
}

async function stage(paths: Paths, config: FixtureConfig): Promise<string> {
  const zip = join(paths.staging, "next.zip");
  const response = await fetch(config.artifactUrl, { redirect: "error", signal: AbortSignal.timeout(180_000) });
  if (!response.ok || !response.body) throw new Error("Download failed");
  const sha = createHash("sha512");
  let size = 0;
  await pipeline(
    Readable.fromWeb(response.body as import("node:stream/web").ReadableStream),
    new Transform({
      transform(chunk: Buffer, _enc, done) {
        if (existsSync(paths.cancel)) return done(new Error("Canceled by user"));
        size += chunk.length;
        if (size > 700 * 1024 * 1024) return done(new Error("Demo artifact too large"));
        sha.update(chunk);
        done(null, chunk);
      },
    }),
    createWriteStream(zip, { flags: "wx", mode: 0o600 }),
  );
  if (sha.digest("hex") !== config.sha512) throw new Error("Next SHA512 mismatch");
  // Locally built and explicitly pinned artifact, not an arbitrary archive URL.
  const entries = execFileSync("/usr/bin/unzip", ["-Z1", zip], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).trim().split("\n");
  if (entries.some(e => e.startsWith("/") || e.split("/").includes(".."))) throw new Error("Unsafe archive entry");
  const unpack = join(paths.staging, "unpacked");
  mkdirSync(unpack, { mode: 0o700 });
  execFileSync("/usr/bin/ditto", ["-x", "-k", zip, unpack]);
  const bundles = readdirSync(unpack).filter(x => x.endsWith(".app"));
  if (bundles.length !== 1) throw new Error("Expected one Next bundle");
  const staged = join(unpack, bundles[0]!);
  verifyBundle(staged, nextId);
  return staged;
}

function minimalEnv(paths: Paths) {
  return { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: paths.nextHome, TMPDIR: dirname(paths.root), LANG: "en_US.UTF-8",
    MOTION_MIGRATION_DEMO: "1", MOTION_MIGRATION_DEMO_AUTH: "mock", MOTION_DESKTOP_CHANNEL: "dev" };
}

function launchNext(paths: Paths, bundle: string, jobId: string, receipt: string, phase: "pair" | "activate", cloudOrigin: string, preferences?: LocalPreferences): ChildProcess {
  const executable = verifyBundle(bundle, nextId);
  if (realpathSync(dirname(receipt)) !== paths.nextData) throw new Error("Unsafe receipt path");
  if (preferences !== undefined && !validLocalPreferences(preferences)) throw new Error("Invalid local preference handoff");
  const env: NodeJS.ProcessEnv = minimalEnv(paths);
  // Local launch handoff only. Neither these values nor the old config are
  // added to the cloud manifest, archive, identity or receipt.
  if (phase === "activate" && preferences !== undefined) env.MOTION_MIGRATION_DEMO_PREFERENCES = JSON.stringify(preferences);
  const child = spawn(executable, [
    "--studio-url=" + cloudOrigin, "--migration-demo-job=" + jobId,
    "--migration-demo-user-data=" + paths.nextData, "--migration-demo-receipt=" + receipt, "--migration-demo-phase=" + phase,
  ], { env, cwd: paths.root, detached: true, stdio: ["ignore", "ignore", "ignore"] });
  child.on("error", () => { /* readiness/process exit will fail closed */ });
  return child;
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function command(pid: number): string {
  try { return execFileSync("/bin/ps", ["-ww", "-p", String(pid), "-o", "command="], { encoding: "utf8" }).trim(); }
  catch { return ""; }
}

function isOldProcess(paths: Paths, pid: number): boolean {
  if (!alive(pid)) return false;
  try {
    const executable = bundleExecutable(paths.active, oldId);
    const cmd = command(pid);
    return cmd === executable || cmd.startsWith(executable + " ");
  } catch {
    return false;
  }
}

function signal(pid: number, kind: NodeJS.Signals): void {
  try { process.kill(pid, kind); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

function processesUsing(executable: string): number[] {
  try {
    return execFileSync("/usr/sbin/lsof", ["-t", executable], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .trim().split(/\s+/).map(Number).filter(p => Number.isSafeInteger(p) && p > 1);
  } catch { return []; }
}

async function stopNext(paths: Paths, journal: Journal) {
  const candidates = new Set<number>();
  const matches = (cmd: string) => cmd.startsWith(paths.root + "/") &&
    cmd.includes("--migration-demo-job=" + journal.consent.jobId) && cmd.includes("--migration-demo-user-data=" + paths.nextData);
  if (journal.nextPid && alive(journal.nextPid) && matches(command(journal.nextPid))) candidates.add(journal.nextPid);
  // Covers crash between spawn and PID journal write. Limit lsof to executable
  // paths in this fixture; do not scan unrelated users/process arguments.
  const staged = join(paths.staging, "unpacked");
  for (const bundle of [paths.active, ...(existsSync(staged) ? readdirSync(staged).filter(x => x.endsWith(".app")).map(x => join(staged, x)) : [])]) {
    if (!existsSync(bundle)) continue;
    let executable: string;
    try { executable = bundleExecutable(bundle, nextId); } catch { continue; }
    for (const pid of processesUsing(executable)) candidates.add(pid);
  }
  for (const pid of candidates) {
    if (!alive(pid)) continue;
    const cmd = command(pid);
    if (!alive(pid)) continue;
    // Never signal a real install or unrelated/reused PID. Require the exact
    // unique profile and job args from this fixture.
    if (!matches(cmd)) throw new Error("Close the demo Next process before recovery");
    signal(pid, "SIGTERM");
    try {
      await awaitCondition(async () => alive(pid) ? undefined : true, 10_000);
    } catch {
      // Hung demo app, never signal a reused PID. No real app can match this
      // disposable executable + profile + job reference.
      if (alive(pid) && command(pid) === cmd) {
        signal(pid, "SIGKILL");
        await awaitCondition(async () => alive(pid) ? undefined : true, 10_000);
      } else if (alive(pid)) throw new Error("Fixture process changed; recovery stopped");
    }
  }
}

async function waitReceipt(child: ChildProcess, path: string, expected: ReadyReceipt) {
  return await awaitCondition(async () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) throw new Error("Next exited before readiness");
    if (!existsSync(path)) return undefined;
    const actual = readJson<ReadyReceipt>(path);
    if (!receiptMatches(actual, expected)) throw new Error("Next readiness receipt mismatch");
    return actual;
  }, 180_000);
}

export function launchOld(paths: Paths): void {
  const executable = verifyBundle(paths.active, oldId);
  const child = spawn(executable, ["--od-demo-root=" + paths.root], {
    env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: paths.oldData, TMPDIR: dirname(paths.root), LANG: "en_US.UTF-8" },
    cwd: paths.root, detached: true, stdio: "ignore",
  });
  child.on("error", () => { /* old bundle remains recoverable from the shortcut */ });
  child.unref();
}

export async function restore(paths: Paths, journal: Journal, reopen = true): Promise<void> {
  const wasOldOpen = journal.oldPid != null && isOldProcess(paths, journal.oldPid);
  journalPhase(paths, journal, "restoring");
  await stopNext(paths, journal);
  // Inspect filesystem as well as last phase: a crash can occur between
  // rename and the durable phase write.
  if (existsSync(paths.backup)) {
    verifyBundle(paths.backup, oldId);
    if (existsSync(paths.active)) {
      // A broken or tampered Next bundle must not prevent a verified old
      // backup from being restored. Preserve it for inspection; never delete.
      if (!lstatSync(paths.active).isDirectory() || realpathSync(paths.active) !== paths.active) throw new Error("Unsafe active fixture slot");
      syncRename(paths.active, paths.discarded);
    }
    syncRename(paths.backup, paths.active);
  }
  verifyBundle(paths.active, oldId);
  // A preflight or later conflict before writing ownership must never
  // overwrite another owner's changes. Once intent is durable, compensate
  // only the exact planned state (or verify it was never replaced).
  if (journal.entranceWriteIntent) {
    try {
      if (!journal.entrancePlan) throw new Error("Missing fixture entrance recovery plan");
      restoreEntrances(paths, journal.entrancePlan);
    } catch {
      // The signed old bundle is already back. Keep the unknown external
      // owner untouched and allow the direct old shortcut to reopen rather
      // than wedging this fixture forever in "restoring".
      delete journal.nextPid;
      journal.error = "Old bundle restored; fixture entrance conflict requires review. Registry was not overwritten.";
      journalPhase(paths, journal, "restored-entrance-conflict");
      if (reopen && !wasOldOpen) launchOld(paths);
      throw new Error("Old bundle restored; entrance conflict requires review");
    }
  }
  delete journal.nextPid;
  journalPhase(paths, journal, "restored");
  if (reopen && !wasOldOpen) launchOld(paths);
}

export async function migrate(paths: Paths, consent: Consent, oldPid?: number): Promise<void> {
  if (existsSync(paths.journal)) throw new Error("A demo fixture supports one migration; rebuild to repeat");
  if (!/^[0-9a-f-]{36}$/.test(consent.jobId) || hash("sha256", JSON.stringify(consent.projects)) !== consent.manifestHash ||
      new Set(consent.projects.map(p => p.sourceProjectId)).size !== consent.projects.length) throw new Error("Invalid consent manifest");
  const config = readJson<FixtureConfig>(paths.config);
  const journal: Journal = { consent, phase: "preflight", history: [], oldPid };
  journalPhase(paths, journal, "preflight");
  let entrancePlan: NonNullable<Journal["entrancePlan"]>;
  let preferences: LocalPreferences;
  try {
    const currentExecutable = verifyBundle(paths.active, oldId);
    if (oldPid == null && processesUsing(currentExecutable).length) throw new Error("Close the old fixture before CLI migration");
    // Read the installed, verified bundle rather than a version threshold or
    // a guessed scheme. No network or entry mutation precedes this gate.
    entrancePlan = planEntrances(paths);
    preferences = snapshotLocalPreferences(paths);
    atomicJson(paths.registryBackup, entrancePlan.before);
    journal.entrancePlan = entrancePlan;
    journal.localPreferences = preferences;
    journalPhase(paths, journal, "confirmed");
  } catch (error) {
    journal.error = "Preflight failed; stay on old version: " + (error instanceof Error ? error.message : "invalid fixture");
    journalPhase(paths, journal, "stayed-old");
    throw new Error("Preflight failed; stay on old version");
  }
  const cloud = new CloudJob(consent, config.installationId, config.cloudOrigin);
  let started = false;
  try {
    consent.projects.forEach(p => selectedBytes(paths, p));
    journalPhase(paths, journal, "downloading");
    const staged = await stage(paths, config);
    checkCanceled(paths);
    journalPhase(paths, journal, "verified");
    assertEntrancePlan(paths, entrancePlan);
    await cloud.begin();
    started = true;
    journalPhase(paths, journal, "awaiting-account");
    const stagedReceipt = join(paths.nextData, "receipt.json");
    const stagedChild = launchNext(paths, staged, consent.jobId, stagedReceipt, "pair", config.cloudOrigin);
    journal.nextPid = stagedChild.pid;
    journalPhase(paths, journal, "awaiting-account");
    const identity = await cloud.authorized(() => {
      checkCanceled(paths);
      if ((stagedChild.exitCode !== null && stagedChild.exitCode !== 0) || stagedChild.signalCode !== null) throw new Error("Staged Next pairing failed");
    });
    journalPhase(paths, journal, "account-confirmed");
    await awaitCondition(async () => {
      checkCanceled(paths);
      if (stagedChild.exitCode === 0) return true;
      if (stagedChild.exitCode !== null || stagedChild.signalCode !== null) throw new Error("Staged Next pairing failed");
      return undefined;
    }, 30_000);
    delete journal.nextPid;
    assertEntrancePlan(paths, entrancePlan);
    for (const p of consent.projects) {
      checkCanceled(paths);
      journalPhase(paths, journal, "importing:" + p.sourceProjectId);
      await cloud.upload(paths, p, identity);
    }
    checkCanceled(paths);
    const expected = await cloud.finalize(identity);
    checkCanceled(paths);
    journal.receipt = expected;
    journalPhase(paths, journal, "cloud-ready");

    // Ask fixture UI to close; CLI flow requires the old slot not running.
    journalPhase(paths, journal, "close-old");
    if (oldPid != null) await awaitCondition(async () => alive(oldPid) ? undefined : true, 30_000);
    assertEntrancePlan(paths, entrancePlan);
    journalPhase(paths, journal, "backup-intent");
    syncRename(paths.active, paths.backup);
    journalPhase(paths, journal, "backup-created");
    syncRename(staged, paths.active);
    journalPhase(paths, journal, "bundle-replaced");
    swapEntrances(paths, entrancePlan, () => {
      journal.entranceWriteIntent = true;
      journalPhase(paths, journal, "entrances-intent");
    }, () => {
      delete journal.entranceWriteIntent;
      journalPhase(paths, journal, "entrances-conflict-before-write");
    });
    journalPhase(paths, journal, "entrances-replaced");
    const finalReceipt = join(paths.nextData, "migration-receipt.json");
    const child = launchNext(paths, paths.active, consent.jobId, finalReceipt, "activate", config.cloudOrigin, preferences);
    journal.nextPid = child.pid;
    journalPhase(paths, journal, "next-started");
    await waitReceipt(child, finalReceipt, expected);
    verifyLocalPreferencesReceipt(paths, consent.jobId, preferences);
    journalPhase(paths, journal, "committed");
    child.unref();
  } catch (error) {
    journal.error = error instanceof Error ? error.message : "Migration failed";
    // Error strings from child commands can include paths but never credentials.
    journalPhase(paths, journal, "failed");
    if (started) await cloud.cancel().catch(() => undefined);
    await restore(paths, journal);
    throw new Error("Migration did not commit; old slot restored");
  }
}

export async function withLock<T>(paths: Paths, action: () => Promise<T>): Promise<T> {
  // Local single-helper lock, including recovery. A dead PID allows crash
  // recovery; never silently steal a live migration.
  if (existsSync(paths.lock)) {
    const { pid } = readJson<{ pid: number }>(paths.lock);
    if (alive(pid)) throw new Error("A migration helper is still active");
    rmSync(paths.lock);
  }
  writeFileSync(paths.lock, JSON.stringify({ pid: process.pid }), { flag: "wx", mode: 0o600 });
  try { return await action(); } finally { rmSync(paths.lock, { force: true }); }
}

async function openCurrent(paths: Paths) {
  if (!existsSync(paths.journal)) return launchOld(paths);
  const journal = readJson<Journal>(paths.journal);
  if (["restored", "restored-entrance-conflict", "stayed-old"].includes(journal.phase)) return launchOld(paths);
  if (journal.phase !== "committed") {
    // Reopening after a helper crash is also an opportunity to recover.
    return await restore(paths, journal);
  }
  if (journal.nextPid && alive(journal.nextPid) &&
      command(journal.nextPid).includes("--migration-demo-user-data=" + paths.nextData)) return;
  const receipt = join(paths.nextData, "receipt.json");
  rmSync(receipt, { force: true });
  const config = readJson<FixtureConfig>(paths.config);
  const expected = journal.receipt as ReadyReceipt;
  const child = launchNext(paths, paths.active, journal.consent.jobId, receipt, "activate", config.cloudOrigin, journal.localPreferences);
  journal.nextPid = child.pid;
  journalPhase(paths, journal, "reopening-next");
  try {
    await waitReceipt(child, receipt, expected);
    if (journal.localPreferences !== undefined) verifyLocalPreferencesReceipt(paths, journal.consent.jobId, journal.localPreferences);
    journalPhase(paths, journal, "committed");
    child.unref();
  } catch {
    journal.error = "Next could not reopen from original fixture shortcut";
    await restore(paths, journal);
  }
}

async function main() {
  const [action, root, arg, ...rest] = process.argv.slice(2);
  if (!root) throw new Error("Fixture root required");
  const paths = validateFixture(root);
  if (action === "cancel") {
    const journal = readJson<Journal>(paths.journal);
    if (["confirmed", "downloading", "verified", "awaiting-account", "account-confirmed", "cloud-ready"].includes(journal.phase) || journal.phase.startsWith("importing:")) {
      writeFileSync(paths.cancel, "cancel\n", { mode: 0o600 });
    }
    return;
  }
  if (action === "preview") {
    console.log(JSON.stringify(readJson<ProjectManifest[]>(paths.preview)));
    return;
  }
  await withLock(paths, async () => {
    if (action === "confirm") {
      // Same frozen manifest as the activity UI. Explicit --confirm required,
      // and no IDs means upgrade only.
      if (arg !== "--confirm" || existsSync(paths.journal) || new Set(rest).size !== rest.length) throw new Error("Explicit consent required");
      const preview = readJson<ProjectManifest[]>(paths.preview);
      if (!rest.every(id => preview.some(p => p.sourceProjectId === id))) throw new Error("Unknown project");
      const projects = preview.filter(p => rest.includes(p.sourceProjectId));
      const consent: Consent = { jobId: randomUUID(), projects, manifestHash: hash("sha256", JSON.stringify(projects)) };
      atomicJson(paths.consent, consent);
      await migrate(paths, consent);
    } else if (action === "run") {
      const consent = readJson<Consent>(paths.consent);
      const pid = arg ? Number(arg) : undefined;
      if (pid !== undefined && (!Number.isSafeInteger(pid) || !isOldProcess(paths, pid))) {
        throw new Error("Old process not a fixture");
      }
      await migrate(paths, consent, pid);
    } else if (action === "restore") {
      if (existsSync(paths.journal)) {
        const journal = readJson<Journal>(paths.journal);
        if (journal.phase === "stayed-old" || journal.phase === "restored-entrance-conflict") launchOld(paths);
        else await restore(paths, journal);
      }
      else launchOld(paths);
    } else if (action === "open-current") {
      await openCurrent(paths);
    } else {
      throw new Error("Supported commands: preview, confirm --confirm [project IDs], run, cancel, restore, open-current");
    }
  });
}

if (basename(process.argv[1] ?? "") === "helper.js") {
  void main().catch((error: unknown) => {
    process.exitCode = 1;
    console.error(error instanceof Error && error.message === "Preflight failed; stay on old version"
      ? "Preflight failed; stay on old version. Read the disposable transaction journal."
      : "Migration helper failed. Read the disposable transaction journal.");
  });
}
