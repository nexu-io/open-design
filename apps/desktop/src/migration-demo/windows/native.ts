import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { entryIds, identity, plannedEntries, sameEntry, type Entry, type EntryId } from "./entrances.js";
import { digest, durableJson, fixturePaths, readJson, restore, takeover, verifyFiles, type Digests, type WindowsHost } from "./transaction.js";

type Version = keyof typeof identity;
export interface Artifacts {
  schema: 1;
  old: { installer: string; files: Digests };
  next: { installer: string; files: Digests };
}
const installerName = (version: Version) => version + "-stage.exe";
const fixtureName = /^od-inplace-win-poc-[A-Za-z0-9]+$/;
const trueTemp = () => realpathSync(tmpdir());
const bridge = fileURLToPath(new URL("./native-bridge.ps1", import.meta.url));
function validateManifest(value: Artifacts) {
  if (value.schema !== 1) throw new Error("Unknown artifact schema");
  for (const version of ["old", "next"] as const) {
    const manifest = value[version];
    if (JSON.stringify(Object.keys(manifest.files).sort()) !== JSON.stringify([identity[version].exe, identity[version].uninstall].sort()) ||
      ![manifest.installer, ...Object.values(manifest.files)].every(x => /^[a-f0-9]{128}$/.test(x))) throw new Error("Invalid fixture artifact manifest");
  }
  return value;
}
function validatedRoot(input: string) {
  const root = realpathSync(input);
  if (dirname(root) !== trueTemp() || !fixtureName.test(basename(root))) throw new Error("Not a disposable Windows fixture");
  const marker = join(root, "fixture.json");
  if (!lstatSync(marker).isFile() || realpathSync(marker) !== marker) throw new Error("Unsafe fixture marker");
  return root;
}

class NativeHost implements WindowsHost {
  constructor(private root: string, private artifacts: Artifacts) {}
  private call<T>(action: string, id?: EntryId, value?: Entry, expected?: Entry, mode?: "forward" | "restore"): T {
    // Fixed script only; data passed via stdin. Do not bypass execution policy.
    const systemRoot = process.env.SystemRoot;
    if (!systemRoot) throw new Error("Missing Windows system root");
    const powershell = join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const result = execFileSync(powershell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", bridge], {
      input: JSON.stringify({ action, id, value, expected, mode, root: this.root, tempRoot: trueTemp() }), encoding: "utf8", timeout: 30_000, windowsHide: true,
    });
    return JSON.parse(result) as T;
  }
  read(id: EntryId): Entry { return this.call("read", id); }
  write(id: EntryId, value: Entry, expected: Entry, mode: "forward" | "restore"): void { this.call("write", id, value, expected, mode); }
  assertEligible(): void { this.call("eligible"); }
  assertIdle(): void { this.call("idle"); }
  installStage(version: Version, target: string): void {
    if (target !== join(this.root, version === "old" ? "active" : "stage")) throw new Error("Unexpected fixture stage path");
    const setup = join(this.root, installerName(version));
    if (!lstatSync(setup).isFile() || realpathSync(setup) !== setup || digest(readFileSync(setup)) !== this.artifacts[version].installer) throw new Error("Stage installer hash mismatch");
    mkdirSync(target);
    writeFileSync(join(target, ".stage-marker"), "isolated stage\n", { flag: "wx" });
    // NSIS requires /D= last and unquoted, even for paths containing spaces.
    const result = spawnSync(setup, ["/S", "/D=" + target], { argv0: '"' + setup + '"', windowsVerbatimArguments: true, timeout: 60_000 });
    if (result.error || result.status !== 0) throw new Error("Stage installer failed");
    verifyFiles(target, this.artifacts[version].files);
  }
  launchAndVerify(version: Version, slot: string): void {
    if (slot !== join(this.root, "active")) throw new Error("Unexpected active slot");
    verifyFiles(slot, this.artifacts[version].files);
    const receipt = join(this.root, "last-launch.txt");
    rmSync(receipt, { force: true });
    const executable = join(slot, identity[version].exe);
    execFileSync(executable, [], { timeout: 30_000 });
    if (!lstatSync(receipt).isFile() || realpathSync(receipt) !== receipt) throw new Error("Missing fixture readiness receipt");
    const ready = readFileSync(receipt, "utf16le").replace(/^\uFEFF/, "").trim();
    if (ready.toLowerCase() !== (version + "|" + executable).toLowerCase()) throw new Error("Wrong active-slot readiness receipt");
  }
}

function init(artifactDir: string, desktop: boolean) {
  const artifacts = validateManifest(readJson<Artifacts>(join(artifactDir, "artifacts.json")));
  const root = mkdtempSync(join(trueTemp(), "od-inplace-win-poc-"));
  const paths = fixturePaths(root);
  const host = new NativeHost(root, artifacts);
  durableJson(join(root, "fixture.json"), artifacts);
  console.log(root);
  host.assertEligible();
  host.assertIdle();
  for (const id of entryIds) if (host.read(id) !== null) throw new Error("Reserved fixture entrance already exists: " + id);
  for (const version of ["old", "next"] as const) {
    const setup = installerName(version);
    copyFileSync(join(artifactDir, setup), join(root, setup));
    if (digest(readFileSync(join(root, setup))) !== artifacts[version].installer) throw new Error("Installer hash mismatch");
  }
  host.installStage("old", paths.active);
  const entries = plannedEntries(paths.active, "old", true, desktop);
  // Initial fixture creation only; on failure use the disposable VM snapshot.
  for (const id of entryIds) {
    if (entries[id] !== null) host.write(id, entries[id], null, "forward");
    if (!sameEntry(host.read(id), entries[id])) throw new Error("Fixture initial readback failed: " + id);
  }
  writeFileSync(join(root, "local-project.txt"), "Synthetic project; no upload or cloud login.\n", { flag: "wx" });
  host.launchAndVerify("old", paths.active);
  console.log("Old fixture ready.");
}

function main() {
  if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Native PoC requires Windows x64");
  const [action, input, ...flags] = process.argv.slice(2);
  if (!input || !flags.includes("--disposable-windows-vm")) throw new Error("Use only on a clean disposable Windows VM; explicit --disposable-windows-vm required");
  if (action === "init" && flags.every(f => ["--disposable-windows-vm", "--no-desktop"].includes(f))) {
    init(input, !flags.includes("--no-desktop"));
    return;
  }
  const root = validatedRoot(input);
  const artifacts = validateManifest(readJson<Artifacts>(join(root, "fixture.json")));
  const host = new NativeHost(root, artifacts);
  const paths = fixturePaths(root);
  if (action === "takeover" && flags.includes("--confirm-upgrade-only") && flags.every(f => ["--disposable-windows-vm", "--confirm-upgrade-only"].includes(f))) {
    takeover(paths, host, paths.active, artifacts.old.files, artifacts.next.files);
  } else if (action === "restore" && flags.length === 1) {
    if (!existsSync(paths.journal)) throw new Error("No takeover journal");
    restore(paths, host, paths.active, artifacts.old.files, artifacts.next.files);
  } else throw new Error("Expected init, takeover --confirm-upgrade-only, or restore");
}
if (basename(process.argv[1] ?? "") === "native.js") {
  try { main(); } catch { console.error("Windows fixture operation failed. Inspect the disposable fixture journal and machine state."); process.exitCode = 1; }
}
