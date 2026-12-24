import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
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
  const controller = new AbortController();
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
  let origin = "";
  const output = "fixture (" + team + "): accepted\nsource=Notarized Developer ID\n";
  const fake = async (tool: string, args: string[], options: { signal: AbortSignal }) => {
    assert.equal(options.signal, controller.signal);
    if (tool === "/usr/bin/codesign") {
      assert.deepEqual(args, ["--verify", "--strict", "--deep", "-R",
        '=anchor apple generic and identifier "' + id + '" and certificate leaf[subject.OU] = "' + team + '"', app]);
    } else if (tool === "/usr/sbin/spctl") {
      assert.deepEqual(args, ["--assess", "--type", "execute", "-vv", app]);
      return { stderr: output + origin };
    } else {
      assert.equal(tool, "/usr/bin/ditto");
      controller.abort();
      options.signal.throwIfAborted();
    }
  };
  // Bind the adapter to fixture tool responses only in this test process.
  Object.assign(childProcess, { execFile: Object.assign(() => assert.fail(), { [promisify.custom]: fake }) });
  syncBuiltinESMExports();
  const { prepareMacUpdate } = await import("../dist/updater/mac.js");
  const prepare = () => prepareMacUpdate("fixture.zip", {
    platform: "darwin", arch: "arm64", product: "opendesign-next-test", version: "1.0.0-beta.2",
    size: 1, sha256: "0".repeat(64), notBeforeMs: 0, notAfterMs: Date.now() + 60000,
  }, app, "1.0.0-beta.1", team, id, controller.signal);
  await assert.rejects(prepare(), /Invalid notarization/);
  origin = "origin=Developer ID Application: Example (OTHER12345)\n";
  await assert.rejects(prepare(), /Invalid notarization/);
  origin = "origin=Developer ID Application: Example (" + team + ")\n";
  await assert.rejects(prepare(), { name: "AbortError" });
  assert.deepEqual(await readdir(root), ["OpenDesign.app"]);
});
