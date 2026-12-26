import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { access, constants, lstat, mkdtemp, open, readFile, realpath, rm, statfs } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { canUpdateInPlace } from "@open-design/desktop-core";
import { UpdateFailure } from "./failure.js";
import { loadRecovery, saveRecovery } from "./recovery.js";
import { installDeadline, requireTime, UpdateExpiredError } from "./expiry.js";
import { checkReleaseTime, type UpdateRelease } from "./feed.js";

const run = promisify(execFile);
const options = {
  timeout: 120000, maxBuffer: 65536, killSignal: "SIGKILL" as const,
  env: { HOME: process.env.HOME, CFFIXED_USER_HOME: process.env.CFFIXED_USER_HOME, TMPDIR: process.env.TMPDIR, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LC_ALL: "C" },
};

async function verifyBundle(path: string, version: string, arch: string, team: string, identifier: string, signal?: AbortSignal): Promise<void> {
  if (/[\r\n]/.test(path) || !(await lstat(path)).isDirectory() || await realpath(path) !== path ||
      !/^[A-Z0-9]{10}$/.test(team) || !/^[a-zA-Z0-9.-]+$/.test(identifier)) throw new UpdateFailure("verification", "Invalid bundle");
  const requirement = '=anchor apple generic and identifier "' + identifier +
    '" and certificate leaf[subject.OU] = "' + team + '"';
  const rejected = (): never => {
    signal?.throwIfAborted();
    throw new UpdateFailure("verification", "Bundle verification failed");
  };
  await run("/usr/bin/codesign", ["--verify", "--strict", "--deep", "-R", requirement, path], { ...options, signal }).catch(rejected);
  const assessment = await run("/usr/sbin/spctl", ["--assess", "--type", "execute", "-vv", path], { ...options, signal }).catch(rejected);
  const origin = new RegExp("^origin=Developer ID Application: .+ \\(" + team + "\\)$", "m");
  if (!/^source=Notarized Developer ID$/m.test(assessment.stderr) ||
      !origin.test(assessment.stderr)) throw new UpdateFailure("verification", "Invalid notarization");
  const contents = join(path, "Contents");
  const pkg = JSON.parse(await readFile(join(contents, "Resources/app/package.json"), "utf8"));
  if (pkg.name !== "opendesign-next-test" || pkg.version !== version) throw new UpdateFailure("verification", "Wrong app version");
  const executable = await open(join(contents, "MacOS/OpenDesign"), "r");
  try {
    const header = Buffer.alloc(8);
    await executable.read(header);
    if (header.readUInt32LE() !== 0xfeedfacf ||
        header.readUInt32LE(4) !== (arch === "arm64" ? 0x0100000c : 0x01000007)) throw new UpdateFailure("verification", "Wrong architecture");
  } finally { await executable.close(); }
}

// RENAME_SWAP is one filesystem operation. Never emulate it with two moves.
// Arguments are passed as data, including spaces and non-ASCII characters.
const exchange = `
ObjC.bindFunction('renamex_np', ['int', ['char *', 'char *', 'unsigned int']])
function run(argv) {
  if (argv.length > 2 && !(Date.now() < Number(argv[2]))) return 'expired'
  if ($.renamex_np(argv[0], argv[1], 2) !== 0) throw Error('Exchange failed')
}`;

export class UpdateLocationError extends Error {
  constructor(message = "Unsafe install location") { super(message); }
}

interface Directory { dev: bigint; ino: bigint; uid: bigint }

async function directory(path: string): Promise<Directory> {
  const entry = await lstat(path, { bigint: true }).catch(() => { throw new UpdateLocationError(); });
  if (!entry.isDirectory() || await realpath(path).catch(() => undefined) !== path) throw new UpdateLocationError();
  return { dev: entry.dev, ino: entry.ino, uid: entry.uid };
}

async function checkDirectory(path: string, expected: Directory) {
  const actual = await directory(path);
  if (actual.dev !== expected.dev || actual.ino !== expected.ino || actual.uid !== expected.uid) {
    throw new UpdateLocationError("Install location changed");
  }
}

async function volumeFacts(parent: string, signal?: AbortSignal) {
  const probe = { ...options, timeout: 5000, maxBuffer: 1024 * 1024, signal };
  // Match the exact device, including APFS slices. A disk image can itself
  // be writable, and /Volumes can also contain a normal local data disk.
  const { stdout } = await run("/bin/df", ["-P", parent], probe);
  const device = stdout.split("\n")[1]?.split(/\s+/)[0];
  if (!device || !/^\/dev\/disk\d+(?:s\d+)*$/.test(device)) throw new UpdateLocationError();
  const [mounts, images] = await Promise.all([
    run("/sbin/mount", [], probe), run("/usr/bin/hdiutil", ["info", "-plist"], probe),
  ]);
  const line = mounts.stdout.split("\n").find(row => row.startsWith(device + " on "));
  const flags = /\(([^()]*)\)$/.exec(line ?? "")?.[1]?.split(/, */);
  if (!flags || !images.stdout.includes("<key>images</key>")) throw new UpdateLocationError();
  return {
    local: flags.includes("local"), readOnly: flags.includes("read-only"),
    diskImage: images.stdout.includes("<string>" + device + "</string>"),
  };
}

export async function checkMacLocation(
  installed: string, downloads: string, signal?: AbortSignal,
): Promise<{ base: Directory; original: Directory }> {
  const parent = dirname(installed);
  try {
    if (basename(installed) !== "OpenDesign.app" || !downloads) throw new UpdateLocationError();
    const base = await directory(parent);
    const original = await directory(installed);
    const uid = process.getuid?.();
    const paths = new Set([downloads, join(homedir(), "Downloads")]);
    for (const path of [...paths]) {
      try { paths.add(await realpath(path)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
    const writable = await access(parent, constants.W_OK | constants.X_OK).then(() => true, () => false);
    if (!canUpdateInPlace({
      ...await volumeFacts(parent, signal), writable, sameVolume: base.dev === original.dev,
      parentOwner: base.uid, bundleOwner: original.uid, user: uid === undefined ? undefined : BigInt(uid),
      systemApplications: parent === "/Applications", translocated: installed.includes("/AppTranslocation/"),
      foreignHome: installed.startsWith("/Users/") && !installed.startsWith(homedir() + "/"),
      inDownloads: [...paths].some(path => installed.toLowerCase().startsWith(join(path, "/").toLowerCase())),
    })) throw new UpdateLocationError();
    return { base, original };
  } catch {
    signal?.throwIfAborted();
    throw new UpdateLocationError();
  }
}

export async function prepareMacUpdate(
  file: string, item: UpdateRelease, installed: string, current: string, team: string, identifier: string,
  dataRoot: string, signal?: AbortSignal, downloads: string = join(homedir(), "Downloads"),
): Promise<{ recheck(deadline?: AbortSignal): Promise<void>; install(expires?: number): Promise<void>; discard(): Promise<void> }> {
  if (item.platform !== "darwin") throw Error("Unsupported install");
  signal?.throwIfAborted();
  const parent = dirname(installed);
  const { base, original } = await checkMacLocation(installed, downloads, signal);
  await verifyBundle(installed, current, item.arch, team, identifier, signal);
  const space = await statfs(dirname(installed));
  if (space.bavail * space.bsize < Math.max(600 * 1024 ** 2, item.size * 3)) throw new UpdateFailure("disk", "Insufficient install space");
  signal?.throwIfAborted();
  const folder = await mkdtemp(join(parent, ".od-rollback-")).catch((error: NodeJS.ErrnoException) => {
    if (["EACCES", "EPERM", "EROFS"].includes(error.code ?? "")) throw new UpdateLocationError();
    throw error;
  });
  const candidate = join(folder, basename(installed));
  const staging = await directory(folder);
  let retain = false;
  let replacement: Directory | undefined;
  async function discard(): Promise<void> {
    if (retain) return;
    await checkDirectory(parent, base);
    await checkDirectory(folder, staging);
    if (replacement) await checkDirectory(candidate, replacement);
    await rm(folder, { recursive: true, force: true });
  }
  try {
    await run("/usr/bin/ditto", ["-x", "-k", file, folder], { ...options, signal });
    const next = replacement = await directory(candidate);
    if (next.dev !== base.dev || staging.dev !== base.dev || next.uid !== original.uid || staging.uid !== original.uid) throw new UpdateLocationError();
    async function checkIdentities(): Promise<void> {
      await checkDirectory(parent, base);
      await checkDirectory(folder, staging);
      await access(folder, constants.W_OK | constants.X_OK).catch(() => { throw new UpdateLocationError(); });
      await checkDirectory(installed, original);
      await checkDirectory(candidate, next);
    }
    await verifyBundle(candidate, item.version, item.arch, team, identifier, signal);
    await checkIdentities();
    signal?.throwIfAborted();
    return {
      discard,
      async recheck(deadline) {
        await checkMacLocation(installed, downloads, deadline ?? signal);
        if (deadline) {
          await verifyBundle(installed, current, item.arch, team, identifier, deadline);
          await verifyBundle(candidate, item.version, item.arch, team, identifier, deadline);
        }
        await checkIdentities();
      },
      async install(expires) {
        const deadline = installDeadline(item.notAfterMs, expires);
        await checkMacLocation(installed, downloads);
        await checkIdentities();
        await verifyBundle(installed, current, item.arch, team, identifier);
        await verifyBundle(candidate, item.version, item.arch, team, identifier);
        await checkIdentities();
        if (expires !== undefined) requireTime(deadline);
        checkReleaseTime(item);
        await saveRecovery(dataRoot, {
          previous: current, next: item.version, folder: basename(folder),
          previousInode: original.ino.toString(), nextInode: next.ino.toString(),
        });
        await checkIdentities();
        if (expires !== undefined) requireTime(deadline);
        checkReleaseTime(item);
        // If the helper dies after the syscall, the folder contains the old app.
        retain = true;
        try {
          const args = ["-l", "JavaScript", "-e", exchange, installed, candidate];
          if (expires !== undefined) args.push(String(deadline));
          const result = await run("/usr/bin/osascript", args, options);
          if (result.stdout.trim() === "expired") throw new UpdateExpiredError();
          await checkDirectory(installed, next);
          await checkDirectory(candidate, original);
        } catch (error) {
          try { await checkIdentities(); retain = false; } catch { /* Preserve both sides of an uncertain exchange. */ }
          throw error;
        }
      },
    };
  } catch (error) {
    await discard();
    throw error;
  }
}

// A record describes an attempted swap. Only the versions, signatures and
// identities on disk can confirm which side contains the previous build.
export async function locateUpdateBackup(host: {
  platform: string; arch: string; version: string; execPath: string;
  dataRoot: string; team: string; identifier: string;
}, signal: AbortSignal): Promise<{ path: string; previous: string } | undefined> {
  if (host.platform !== "darwin" || (host.arch !== "arm64" && host.arch !== "x64")) return;
  try {
    const saved = await loadRecovery(host.dataRoot);
    if (!saved || saved.next !== host.version || saved.previous === saved.next) return;
    const installed = resolve(host.execPath, "../../..");
    if (basename(installed) !== "OpenDesign.app") return;
    const folder = join(dirname(installed), saved.folder);
    const path = join(folder, "OpenDesign.app");
    const parent = await directory(folder);
    const current = await directory(installed);
    const previous = await directory(path);
    const uid = process.getuid?.();
    if (uid === undefined || parent.uid !== BigInt(uid) || previous.uid !== parent.uid || current.uid !== parent.uid ||
        parent.dev !== current.dev || previous.dev !== current.dev ||
        previous.ino.toString() !== saved.previousInode || current.ino.toString() !== saved.nextInode) return;
    await verifyBundle(installed, saved.next, host.arch, host.team, host.identifier, signal);
    await verifyBundle(path, saved.previous, host.arch, host.team, host.identifier, signal);
    await checkDirectory(folder, parent);
    await checkDirectory(installed, current);
    await checkDirectory(path, previous);
    return { path, previous: saved.previous };
  } catch { return; } // Missing or unverifiable evidence must never block startup.
}
