import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { chmod, cp, mkdir, rename, symlink, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { promisify } from "node:util";

it("passes a literal codesign requirement and requires the notarized origin line, then aborts extraction", async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "mac-update-")));
  const app = join(root, "OpenDesign.app");
  const team = "ABCD123456";
  const id = "io.open-design.desktop.next.test";
  let controller = new AbortController();
  const contents = join(app, "Contents");
  await mkdir(join(contents, "Resources/app"), { recursive: true });
  await mkdir(join(contents, "MacOS"));
  await writeFile(join(contents, "Resources/app/package.json"), JSON.stringify({ name: "opendesign-next-test", version: "1.0.0-beta.1" }));
  await writeFile(join(contents, "MacOS/OpenDesign"), Buffer.from("cffaedfe0c000001", "hex"));
  const original = childProcess.execFile;
  t.after(async () => {
    childProcess.execFile = original;
    syncBuiltinESMExports();
    await rm(root, { recursive: true, force: true });
  });
  let extract = false, candidate = "";
  let readOnly = false, diskImage = false;
  let origin = "";
  const output = "fixture (" + team + "): accepted\nsource=Notarized Developer ID\n";
  const fake = async (tool: string, args: string[], options: { signal: AbortSignal }) => {
    if (options.signal) assert.equal(options.signal, controller.signal);
    if (tool === "/bin/df") return { stdout: "Filesystem blocks used free capacity mounted\n/dev/disk8s1 42 2 40 5% /Volumes/Data\n" };
    if (tool === "/sbin/mount") return { stdout: "/dev/disk8s1 on /Volumes/Data (apfs, local" + (readOnly ? ", read-only" : "") + ")" };
    if (tool === "/usr/bin/hdiutil") return { stdout: "<key>images</key><array>" +
      (diskImage ? "<dict><key>dev-entry</key><string>/dev/disk8s1</string></dict>" : "") + "</array>" };
    const bundle = args.at(-1)!;
    if (tool === "/usr/bin/codesign") {
      assert.ok(bundle === app || bundle === candidate);
      assert.deepEqual(args, ["--verify", "--strict", "--deep", "-R",
        '=anchor apple generic and identifier "' + id + '" and certificate leaf[subject.OU] = "' + team + '"', bundle]);
    } else if (tool === "/usr/sbin/spctl") {
      assert.deepEqual(args, ["--assess", "--type", "execute", "-vv", bundle]);
      return { stderr: output + origin };
    } else {
      assert.equal(tool, "/usr/bin/ditto");
      if (extract) {
        candidate = join(bundle, "OpenDesign.app");
        await cp(app, candidate, { recursive: true });
        await writeFile(join(candidate, "Contents/Resources/app/package.json"),
          JSON.stringify({ name: "opendesign-next-test", version: "1.0.0-beta.2" }));
        return;
      }
      controller.abort();
      options.signal.throwIfAborted();
    }
  };
  // Bind the adapter to fixture tool responses only in this test process.
  Object.assign(childProcess, { execFile: Object.assign(() => assert.fail(), { [promisify.custom]: fake }) });
  syncBuiltinESMExports();
  const { checkMacLocation, prepareMacUpdate } = await import("../dist/updater/mac.js");
  const prepare = (location = app, downloads?: string) => prepareMacUpdate("fixture.zip", {
    platform: "darwin", arch: "arm64", product: "opendesign-next-test", version: "1.0.0-beta.2",
    size: 1, sha256: "0".repeat(64), notBeforeMs: 0, notAfterMs: Date.now() + 60000,
  }, location, "1.0.0-beta.1", team, id, controller.signal, downloads);
  await assert.rejects(prepare(), /Invalid notarization/);
  origin = "origin=Developer ID Application: Example (OTHER12345)\n";
  await assert.rejects(prepare(), /Invalid notarization/);
  origin = "origin=Developer ID Application: Example (" + team + ")\n";
  await assert.rejects(prepare(), { name: "AbortError" });
  assert.deepEqual(await readdir(root), ["OpenDesign.app"]);
  controller = new AbortController();
  extract = true;
  const translocated = join(root, "AppTranslocation/d/OpenDesign.app");
  await mkdir(translocated, { recursive: true });
  await assert.rejects(prepare(translocated), /Unsafe install location/);
  readOnly = true;
  await assert.rejects(prepare(), /Unsafe install location/);
  readOnly = false;
  diskImage = true;
  await assert.rejects(prepare(), /Unsafe install location/);
  diskImage = false;
  await symlink(root, join(root, "alias"));
  await assert.rejects(prepare(join(root, "alias/OpenDesign.app")), /Unsafe install location/);
  await assert.rejects(prepare(app, join(root, "alias")), /Unsafe install location/);
  await assert.rejects(prepare(app, root), /Unsafe install location/);
  const uid = process.getuid!;
  try {
    process.getuid = () => uid() + 1;
    await assert.rejects(prepare(), /Unsafe install location/);
  } finally { process.getuid = uid; }
  // Exercise the same preflight against real directories on an owned,
  // writable volume. Only the Apple tool responses are simulated.
  const owned = join(root, "Volumes/Data/Owned/OpenDesign.app");
  await mkdir(owned, { recursive: true });
  await checkMacLocation(owned, join(root, "Downloads"), controller.signal);
  const prepared = await prepare();
  await prepared.recheck();
  if (process.getuid?.() !== 0) {
    await chmod(root, 0o500);
    try { await assert.rejects(prepared.recheck(), /Unsafe install location/); }
    finally { await chmod(root, 0o700); }
  }
  for (const path of [app, candidate]) {
    await rename(path, path + ".original");
    await mkdir(path);
    await assert.rejects(prepared.recheck(), /location changed/);
    await assert.rejects(prepared.install(), /location changed/);
    if (path === candidate) await assert.rejects(prepared.discard(), /location changed/);
    await rename(path, path + ".foreign");
    await rename(path + ".original", path);
  }
  await prepared.discard();
});
