import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { chmod, cp, mkdir, rename, symlink, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { it } from "node:test";
import { promisify } from "node:util";

it("verifies Mac location, notarization, extraction cancellation and exchange recovery", async t => {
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
  const record = join(root, "update-recovery.json");
  let exchange: "before" | "after" = "before", calls = 0;
  let onSignature = () => {};
  let helperDeadline = 0;
  const output = "fixture (" + team + "): accepted\nsource=Notarized Developer ID\n";
  const fake = async (tool: string, args: string[], options: { signal: AbortSignal }) => {
    if (options.signal) assert.equal(options.signal, controller.signal);
    if (tool === "/bin/df") return { stdout: "Filesystem blocks used free capacity mounted\n/dev/disk8s1 42 2 40 5% /Volumes/Data\n" };
    if (tool === "/sbin/mount") return { stdout: "/dev/disk8s1 on /Volumes/Data (apfs, local" + (readOnly ? ", read-only" : "") + ")" };
    if (tool === "/usr/bin/hdiutil") return { stdout: "<key>images</key><array>" +
      (diskImage ? "<dict><key>dev-entry</key><string>/dev/disk8s1</string></dict>" : "") + "</array>" };
    const bundle = args.at(-1)!;
    if (tool === "/usr/bin/osascript") {
      if (helperDeadline) {
        assert.equal(args.at(-1), String(helperDeadline));
        assert.match(args[3], /Date.now.*argv\[2\].*expired[\s\S]*renamex_np/);
        return { stdout: "expired\n" };
      }
      calls++;
      const saved = JSON.parse(await readFile(record, "utf8"));
      assert.equal(saved.data.pending, true);
      assert.equal(saved.data.previous, "1.0.0-beta.1");
      assert.equal(saved.data.next, "1.0.0-beta.2");
      assert.equal(saved.data.folder, basename(dirname(candidate)));
      if (exchange === "after") {
        // Model the resulting layout on Linux, then lose the helper reply.
        await rename(app, app + ".swap");
        await rename(candidate, app);
        await rename(app + ".swap", candidate);
      }
      throw Error("helper interrupted");
    }
    if (tool === "/usr/bin/codesign") {
      assert.ok(bundle === app || bundle === candidate);
      assert.deepEqual(args, ["--verify", "--strict", "--deep", "-R",
        '=anchor apple generic and identifier "' + id + '" and certificate leaf[subject.OU] = "' + team + '"', bundle]);
    } else if (tool === "/usr/sbin/spctl") {
      assert.deepEqual(args, ["--assess", "--type", "execute", "-vv", bundle]);
      onSignature();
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
  const { updateFailureKind } = await import("../dist/updater/failure.js");
  const { checkMacLocation, prepareMacUpdate, locateUpdateBackup } = await import("../dist/updater/mac.js");
  const prepare = (location = app, downloads?: string) => prepareMacUpdate("fixture.zip", {
    platform: "darwin", arch: "arm64", product: "opendesign-next-test", version: "1.0.0-beta.2",
    size: 1, sha256: "0".repeat(64), notBeforeMs: Date.now() - 1000, notAfterMs: Date.now() + 60000,
  }, location, "1.0.0-beta.1", team, id, root, controller.signal, downloads);
  await assert.rejects(prepare(), error => updateFailureKind(error) === "verification");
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

  const host = {
    platform: "darwin", arch: "arm64", version: "1.0.0-beta.2", dataRoot: root, team,
    identifier: id, execPath: join(contents, "MacOS/OpenDesign"),
  };
  const locate = () => locateUpdateBackup(host, controller.signal);
  const version = async (path: string) => JSON.parse(await readFile(join(path, "Contents/Resources/app/package.json"), "utf8")).version;
  const { HardenedSqliteStore } = await import("../dist/index.js");
  const database = join(root, "drafts.db");
  const draft = { draftId: "a", revision: 1, payloadJson: '"saved"', updatedAtMs: 1 };
  const store = HardenedSqliteStore.open(database);
  store.saveDraft(draft);
  store.close();
  const assertDraft = () => {
    const reopened = HardenedSqliteStore.open(database);
    try { assert.deepEqual(reopened.getDraft("a"), draft); } finally { reopened.close(); }
  };
  await t.test("a shorter recheck window expires during signature verification", async test => {
    const staged = await prepare();
    const start = Date.now();
    let now = start;
    test.mock.method(Date, "now", () => now);
    onSignature = () => { now = start + 1000; };
    await assert.rejects(staged.install(start + 1000), /Update expired/);
    onSignature = () => {};
    assert.equal(calls, 0);
    assert.equal(await version(app), "1.0.0-beta.1");
    assertDraft();
    await staged.discard();
  });
  await t.test("the recovery write must succeed before invoking the helper", async () => {
    assert.equal(await locate(), undefined);
    await mkdir(record);
    const failed = await prepare();
    await assert.rejects(failed.install(), /non-regular|not a regular file/);
    assert.equal(calls, 0);
    assert.equal(await version(app), "1.0.0-beta.1");
    assertDraft();
    await failed.discard();
    await rename(record, record + ".blocked");
  });
  await t.test("the swap helper receives the shorter deadline and can refuse the exchange", async () => {
    const staged = await prepare();
    helperDeadline = Date.now() + 30000;
    await assert.rejects(staged.install(helperDeadline), /Update expired/);
    helperDeadline = 0;
    assert.equal(calls, 0);
    assert.equal(await version(app), "1.0.0-beta.1");
    assertDraft();
    await staged.discard();
  });
  await t.test("interruption before exchange leaves the new app hidden, never offered for recovery", async () => {
    const before = await prepare();
    await assert.rejects(before.install(), /helper interrupted/);
    assert.equal(calls, 1);
    assert.equal(await version(app), "1.0.0-beta.1");
    assert.equal(await version(candidate), "1.0.0-beta.2");
    assert.equal(await locate(), undefined);
    assertDraft();
    await before.discard();
  });
  await t.test("failed new launch preserves the old bundle and draft even without a helper reply", async () => {
    exchange = "after";
    const after = await prepare();
    const { handOffUpdate } = await import("../dist/updater/recovery.js");
    await mkdir(join(root, "profile"));
    try {
      const failure = await handOffUpdate(root, "1.0.0-beta.1", host.version, "darwin", async () => {
        try { await after.install(); }
        finally { await chmod(root, 0o500); }
      }).catch(error => error);
      assert.match(failure.cause.message, /helper interrupted/);
      await failure.acknowledge();
    } finally { await chmod(root, 0o700); }
    await after.discard();
    assert.equal(calls, 2);
    assert.equal(await version(app), "1.0.0-beta.2");
    assert.equal(await version(candidate), "1.0.0-beta.1");
    assert.deepEqual(await locate(), { path: candidate, previous: "1.0.0-beta.1" });
    assert.equal(await locateUpdateBackup({ ...host, version: "1.0.0-beta.3" }, controller.signal), undefined);
    origin = "";
    assert.equal(await locate(), undefined);
    origin = "origin=Developer ID Application: Example (" + team + ")\n";
    const { readUpdateAttempt } = await import("../dist/index.js");
    assert.equal(readUpdateAttempt(root), undefined, "rejected Mac install was already reported");
    assert.equal(JSON.parse(await readFile(record, "utf8")).data.pending, undefined);
    assert.deepEqual(await locate(), { path: candidate, previous: "1.0.0-beta.1" });
    const saved = JSON.parse(await readFile(record, "utf8"));
    for (const data of [{ folder: "../sibling" }, { previousInode: "0" }, { previous: "1.0.0-beta.0" }]) {
      await writeFile(record, JSON.stringify({ ...saved, data: { ...saved.data, ...data } }));
      assert.equal(await locate(), undefined);
    }
    await writeFile(record, "{");
    assert.equal(await locate(), undefined);
    await rename(record, record + ".broken");
    await symlink(database, record);
    assert.equal(await locate(), undefined);
    assertDraft();
  });
});
