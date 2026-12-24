import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { access, constants, lstat, mkdtemp, open, readFile, realpath, rm, statfs } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { checkReleaseTime, type UpdateRelease } from "./feed.js";

const run = promisify(execFile);
const options = {
  timeout: 120000, maxBuffer: 65536, killSignal: "SIGKILL" as const,
  env: { HOME: process.env.HOME, CFFIXED_USER_HOME: process.env.CFFIXED_USER_HOME, TMPDIR: process.env.TMPDIR, PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LC_ALL: "C" },
};

async function verifyBundle(path: string, version: string, arch: string, team: string, identifier: string, signal?: AbortSignal): Promise<void> {
  if (/[\r\n]/.test(path) || !(await lstat(path)).isDirectory() || await realpath(path) !== path ||
      !/^[A-Z0-9]{10}$/.test(team) || !/^[a-zA-Z0-9.-]+$/.test(identifier)) throw Error("Invalid bundle");
  const requirement = '=anchor apple generic and identifier "' + identifier +
    '" and certificate leaf[subject.OU] = "' + team + '"';
  await run("/usr/bin/codesign", ["--verify", "--strict", "--deep", "-R", requirement, path], { ...options, signal });
  const assessment = await run("/usr/sbin/spctl", ["--assess", "--type", "execute", "-vv", path], { ...options, signal });
  const origin = new RegExp("^origin=Developer ID Application: .+ \\(" + team + "\\)$", "m");
  if (!/^source=Notarized Developer ID$/m.test(assessment.stderr) ||
      !origin.test(assessment.stderr)) throw Error("Invalid notarization");
  const contents = join(path, "Contents");
  const pkg = JSON.parse(await readFile(join(contents, "Resources/app/package.json"), "utf8"));
  if (pkg.name !== "opendesign-next-test" || pkg.version !== version) throw Error("Wrong app version");
  const executable = await open(join(contents, "MacOS/OpenDesign"), "r");
  try {
    const header = Buffer.alloc(8);
    await executable.read(header);
    if (header.readUInt32LE() !== 0xfeedfacf ||
        header.readUInt32LE(4) !== (arch === "arm64" ? 0x0100000c : 0x01000007)) throw Error("Wrong architecture");
  } finally { await executable.close(); }
}

// RENAME_SWAP is one filesystem operation. Never emulate it with two moves.
// Arguments are passed as data, including spaces and non-ASCII characters.
const exchange = `
ObjC.bindFunction('renamex_np', ['int', ['char *', 'char *', 'unsigned int']])
function run(argv) {
  if ($.renamex_np(argv[0], argv[1], 2) !== 0) throw Error('Exchange failed')
}`;

export class UpdateLocationError extends Error {
  constructor(message = "Unsafe install location") { super(message); }
}

async function writable(path: string): Promise<void> {
  try { await access(path, constants.W_OK | constants.X_OK); }
  catch { throw new UpdateLocationError(); }
}

// Pin the actual directories across the prompt and quit. Never use a new
// occupant of a path as the staged bundle or as a cleanup target.
async function directory(path: string, systemApplications = false) {
  const entry = await lstat(path, { bigint: true }).catch(() => { throw new UpdateLocationError(); });
  const owner = process.getuid?.();
  if (!entry.isDirectory() || await realpath(path).catch(() => undefined) !== path || owner === undefined ||
      (entry.uid !== BigInt(owner) && !(systemApplications && path === "/Applications" && entry.uid === 0n))) {
    throw new UpdateLocationError();
  }
  return { dev: entry.dev, ino: entry.ino };
}

async function checkDirectory(path: string, expected: Awaited<ReturnType<typeof directory>>, system = false) {
  const actual = await directory(path, system);
  if (actual.dev !== expected.dev || actual.ino !== expected.ino) throw new UpdateLocationError("Install location changed");
}

export async function prepareMacUpdate(
  file: string, item: UpdateRelease, installed: string, current: string, team: string, identifier: string, signal?: AbortSignal,
  downloads: string = join(homedir(), "Downloads"),
): Promise<{ recheck(): Promise<void>; install(): Promise<void>; discard(): Promise<void> }> {
  if (item.platform !== "darwin") throw Error("Unsupported install");
  signal?.throwIfAborted();
  const parent = dirname(installed);
  const inDownloads = [downloads, join(homedir(), "Downloads")].some(path =>
    installed.toLowerCase().startsWith(join(path, "/").toLowerCase()));
  if (basename(installed) !== "OpenDesign.app" || inDownloads || installed.includes("/AppTranslocation/") ||
      installed.startsWith("/Volumes/") || (installed.startsWith("/Users/") && !installed.startsWith(homedir() + "/"))) {
    throw new UpdateLocationError();
  }
  const base = await directory(parent, true);
  const original = await directory(installed);
  if (original.dev !== base.dev) throw new UpdateLocationError();
  await writable(parent);
  await verifyBundle(installed, current, item.arch, team, identifier, signal);
  const space = await statfs(dirname(installed));
  if (space.bavail * space.bsize < Math.max(600 * 1024 ** 2, item.size * 3)) throw Error("Insufficient install space");
  signal?.throwIfAborted();
  const folder = await mkdtemp(join(parent, ".od-rollback-")).catch((error: NodeJS.ErrnoException) => {
    if (["EACCES", "EPERM", "EROFS"].includes(error.code ?? "")) throw new UpdateLocationError();
    throw error;
  });
  const candidate = join(folder, basename(installed));
  const staging = await directory(folder);
  let retain = false;
  let replacement: Awaited<ReturnType<typeof directory>> | undefined;
  async function discard(): Promise<void> {
    if (retain) return;
    await checkDirectory(parent, base, true);
    await checkDirectory(folder, staging);
    if (replacement) await checkDirectory(candidate, replacement);
    await rm(folder, { recursive: true, force: true });
  }
  try {
    await run("/usr/bin/ditto", ["-x", "-k", file, folder], { ...options, signal });
    const next = replacement = await directory(candidate);
    if (next.dev !== base.dev || staging.dev !== base.dev) throw new UpdateLocationError();
    async function recheck(): Promise<void> {
      await checkDirectory(parent, base, true);
      await checkDirectory(folder, staging);
      await writable(parent);
      await writable(folder);
      await checkDirectory(installed, original);
      await checkDirectory(candidate, next);
    }
    await verifyBundle(candidate, item.version, item.arch, team, identifier, signal);
    await recheck();
    signal?.throwIfAborted();
    return {
      discard, recheck,
      async install() {
        await recheck();
        await verifyBundle(installed, current, item.arch, team, identifier);
        await verifyBundle(candidate, item.version, item.arch, team, identifier);
        await recheck();
        checkReleaseTime(item);
        // If the helper dies after the syscall, the folder contains the old app.
        retain = true;
        try {
          await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", exchange, installed, candidate], options);
          await checkDirectory(installed, next);
          await checkDirectory(candidate, original);
        } catch (error) {
          try { await recheck(); retain = false; } catch { /* Preserve both sides of an uncertain exchange. */ }
          throw error;
        }
      },
    };
  } catch (error) {
    await discard();
    throw error;
  }
}
