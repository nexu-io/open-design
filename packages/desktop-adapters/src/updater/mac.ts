import { execFile } from "node:child_process";
import { lstat, mkdtemp, open, readFile, realpath, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { checkReleaseTime, type UpdateRelease } from "./feed.js";

const run = promisify(execFile);
const options = { timeout: 120000, maxBuffer: 65536 };

async function verifyBundle(path: string, version: string, arch: string, team: string, identifier: string): Promise<void> {
  if (!(await lstat(path)).isDirectory() || await realpath(path) !== path ||
      !/^[A-Z0-9]{10}$/.test(team) || !/^[a-zA-Z0-9.-]+$/.test(identifier)) throw Error("Invalid bundle");
  const requirement = 'anchor apple generic and identifier "' + identifier +
    '" and certificate leaf[subject.OU] = "' + team + '"';
  await run("/usr/bin/codesign", ["--verify", "--strict", "--deep", "-R", requirement, path], options);
  const assessment = await run("/usr/sbin/spctl", ["--assess", "--type", "execute", "--verbose=4", path], options);
  if (!assessment.stderr.includes("source=Notarized Developer ID") ||
      !assessment.stderr.includes("(" + team + ")")) throw Error("Invalid notarization");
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
  file: string, item: UpdateRelease, installed: string, current: string, team: string, identifier: string,
): Promise<{ install(): Promise<void>; discard(): Promise<void> }> {
  if (item.platform !== "darwin" || basename(installed) !== "OpenDesign.app") throw Error("Unsupported install");
  await verifyBundle(installed, current, item.arch, team, identifier);
  const folder = await mkdtemp(join(dirname(installed), ".od-rollback-"));
  const candidate = join(folder, basename(installed));
  let retain = false;
  async function discard(): Promise<void> {
    if (!retain) await rm(folder, { recursive: true, force: true });
  }
  try {
    await run("/usr/bin/ditto", ["-x", "-k", file, folder], options);
    await verifyBundle(candidate, item.version, item.arch, team, identifier);
    return {
      discard,
      async install() {
        await verifyBundle(installed, current, item.arch, team, identifier);
        await verifyBundle(candidate, item.version, item.arch, team, identifier);
        checkReleaseTime(item);
        // If the helper dies after the syscall, the folder contains the old app.
        retain = true;
        await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", exchange, installed, candidate], options);
      },
    };
  } catch (error) {
    await discard();
    throw error;
  }
}
