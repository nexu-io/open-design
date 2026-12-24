import { execFile } from "node:child_process";
import { lstat, mkdtemp, open, readFile, realpath, rm, statfs } from "node:fs/promises";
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

export async function prepareMacUpdate(
  file: string, item: UpdateRelease, installed: string, current: string, team: string, identifier: string, signal?: AbortSignal,
): Promise<{ install(): Promise<void>; discard(): Promise<void> }> {
  if (item.platform !== "darwin" || basename(installed) !== "OpenDesign.app") throw Error("Unsupported install");
  signal?.throwIfAborted();
  await verifyBundle(installed, current, item.arch, team, identifier, signal);
  const space = await statfs(dirname(installed));
  if (space.bavail * space.bsize < Math.max(600 * 1024 ** 2, item.size * 3)) throw Error("Insufficient install space");
  signal?.throwIfAborted();
  const folder = await mkdtemp(join(dirname(installed), ".od-rollback-"));
  const candidate = join(folder, basename(installed));
  let retain = false;
  async function discard(): Promise<void> {
    if (!retain) await rm(folder, { recursive: true, force: true });
  }
  try {
    await run("/usr/bin/ditto", ["-x", "-k", file, folder], { ...options, signal });
    await verifyBundle(candidate, item.version, item.arch, team, identifier, signal);
    signal?.throwIfAborted();
    return {
      discard,
      async install() {
        await verifyBundle(installed, current, item.arch, team, identifier);
        await verifyBundle(candidate, item.version, item.arch, team, identifier);
        checkReleaseTime(item);
        // If the helper dies after the syscall, the folder contains the old app.
        const before = await lstat(candidate, { bigint: true });
        retain = true;
        try {
          await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", exchange, installed, candidate], options);
        } catch (error) {
          const after = await lstat(candidate, { bigint: true });
          retain = before.dev !== after.dev || before.ino !== after.ino;
          throw error;
        }
      },
    };
  } catch (error) {
    await discard();
    throw error;
  }
}
