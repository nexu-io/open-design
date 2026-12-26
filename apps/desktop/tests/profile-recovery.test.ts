import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { deriveAccountKey, studioProfiles } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../dist/main.js";
import { app, dialog, session, setup, publicShell } from "./account-fixture.ts";

const budget = { timeout: 7000 };
for (const mode of ["truncated", "schema", "reader", "writer", "layout"]) it("handles startup layout " + mode + " without changing user data", async t => {
  const { retryStartup } = await import("../dist/startup-storage.js");
  const { initializeDesktopDataLayout } = await import("@open-design/desktop-adapters");
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "layout-retry-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  app.getPath = () => join(root, "profile");
  app.getLocale = () => "en";
  const { paths, manifest } = initializeDesktopDataLayout(root);
  const files = [join(paths.profileDir, "session"), join(paths.draftsRootDir, "draft"), paths.shellStateDbPath];
  for (const file of files) writeFileSync(file, "untouched");
  const bytes = mode === "truncated" ? "{" : JSON.stringify({
    minReaderVersion: mode === "reader" ? 2 : 1, writerVersion: mode === "writer" ? 2 : 1,
    data: mode === "schema" ? null : { ...manifest, layoutVersion: mode === "layout" ? 2 : 1 },
  });
  writeFileSync(paths.dataLayoutFile, bytes);
  let error: unknown;
  try { bootstrapDesktopShell(root).appScope.dispose(); } catch (cause) { error = cause; }
  const damaged = mode === "schema" || mode === "truncated";
  let prompts = 0;
  dialog.showMessageBoxSync = options => {
    prompts++;
    assert.match(options.detail, damaged ? /damaged|损坏/ : /update|更新/i);
    assert.equal(options.buttons.length, damaged ? 2 : 1);
    return 0;
  };
  assert.equal(await retryStartup(error, root), damaged);
  assert.equal(prompts, 1);
  const backups = readdirSync(root).filter(name => name.startsWith("data-layout.json.corrupt-"));
  assert.equal(backups.length, damaged ? 1 : 0);
  assert.equal(readFileSync(damaged ? join(root, backups[0]) : paths.dataLayoutFile, "utf8"), bytes);
  if (damaged) assert.deepEqual(JSON.parse(readFileSync(paths.dataLayoutFile, "utf8")).data, manifest);
  for (const file of files) assert.equal(readFileSync(file, "utf8"), "untouched");
});

it("repairs a truncated profile index without assigning an unknown guest or guessing the active account", budget, async t => {
  const key = deriveAccountKey("B");
  const oldGuest = "guest-00000000-0000-4000-8000-000000000001";
  let prompts = 0;
  const f = await setup(t, false, root => {
    for (const id of [key, oldGuest]) {
      const dir = join(root, "profile", "Partitions", "studio-v2-" + id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "marker"), id);
    }
    writeFileSync(join(root, "studio-profiles.json"), "{");
    dialog.showMessageBoxSync = options => {
      assert.match(options.detail, /sign in again|重新登录/i);
      prompts++;
      return 0;
    };
  });
  assert.equal(prompts, 1);
  assert.equal(f.disk().active, null);
  assert.equal(f.disk().owner, null);
  assert.notEqual("guest-" + f.disk().guest, oldGuest);
  const root = f.runtime.dataRootDir;
  const backup = readdirSync(root).find(name => name.startsWith("studio-profiles.json.corrupt-"));
  dialog.showMessageBoxSync = () => 1;
  assert.equal(readFileSync(join(root, backup!), "utf8"), "{");
  assert.equal((await f.attempt("B")).name, "persist:studio-v2-" + key);
  assert.equal((await f.attempt("A")).name, "persist:studio-v2-" + deriveAccountKey("A"));
  assert.equal((await f.attempt("B")).name, "persist:studio-v2-" + key);
  for (const id of [key, oldGuest]) {
    assert.equal(readFileSync(join(root, "profile", "Partitions", "studio-v2-" + id, "marker"), "utf8"), id);
  }
});

for (const [error, hint] of [
  [{ code: "ERR_SQLITE_ERROR", errcode: 5 }, /in use|占用/],
  [{ code: "ERR_SQLITE_ERROR", errcode: 261 }, /in use|占用/],
  [{ code: "ENOTSUP" }, /does not support|不支持/], [{ code: "EXDEV" }, /does not support|不支持/],
  [{ code: "ENOSYS" }, /does not support|不支持/],
  [{ code: "ENAMETOOLONG" }, /too long|路径过长/],
  [{ code: "ENOTDIR" }, /file|文件/], [{ code: "EEXIST" }, /file|文件/],
] as const) it("offers a retry without repair for " + JSON.stringify(error), async () => {
  const { retryStartup } = await import("../dist/startup-storage.js");
  dialog.showMessageBoxSync = options => {
    assert.match(options.detail, hint);
    assert.equal(options.buttons.length, 2);
    return 0;
  };
  assert.equal(await retryStartup(error, tmpdir()), true);
});

// Run against the three extracted release Resources/app directories as positional arguments.
const releases = process.argv.slice(2);
if (releases.length) assert.equal(releases.length, 3);
for (const [index, dir] of releases.entries()) {
  const version = "1.0.0-beta." + (index + 1);
  assert.equal(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version, version);
  const shell = await publicShell(dir);
  for (const state of ["missing", "repaired"]) for (const upgrade of [false, true]) {
    it(`${state} → B → ${version} → ${upgrade ? "upgrade → " : ""}A`, budget, async t => {
      const a = await setup(t, false, root => {
        mkdirSync(join(root, "profile", "Partitions", "studio-v2-" + deriveAccountKey("B")), { recursive: true });
        if (state === "repaired") writeFileSync(join(root, "studio-profiles.json"), "{");
        dialog.showMessageBoxSync = () => 0;
      });
      const root = a.runtime.dataRootDir;
      dialog.showMessageBoxSync = () => 1;
      const expected = (await a.attempt("B")).name;
      a.stop();
      const b = await setup(t, false, undefined, root, shell);
      assert.deepEqual(b.snapshot(), ["Active", "B", "B"]);
      const first = b.window().webContents.session;
      await b.attempt("B", "refresh", async () => { b.events.emit("refresh"); });
      const path = name => join(root, "profile", "Partitions", name.slice("persist:".length));
      mkdirSync(path(first.name), { recursive: true });
      writeFileSync(join(path(first.name), "marker"), "B");
      if (upgrade) b.stop();
      const current = upgrade ? await setup(t, false, undefined, root) : b;
      const restored = current.window().webContents.session.name;
      const active = await current.attempt("A");
      assert.deepEqual(current.snapshot(), ["Active", "A", "A"]);
      assert.notEqual(active.name, first.name);
      assert.equal(first.name, expected);
      assert.equal(restored, expected);
      assert.equal(active.name, "persist:studio-v2-" + deriveAccountKey("A"));
      assert.equal(existsSync(join(path(active.name), "marker")), false);
      assert.equal(readFileSync(join(path(expected), "marker"), "utf8"), "B");
    });
  }
}

it("treats invalid UTF-8 inside the active id as damage and preserves its bytes", budget, async t => {
  let bytes, prompts = 0;
  const f = await setup(t, false, root => {
    const { file, initial } = studioProfiles(root);
    file.write({ ...initial, owner: deriveAccountKey("B"), active: "broken" });
    const path = join(root, "studio-profiles.json");
    bytes = readFileSync(path);
    bytes[bytes.indexOf("broken")] = 255;
    writeFileSync(path, bytes);
    dialog.showMessageBoxSync = options => { prompts++; assert.match(options.detail, /damaged/); return 0; };
  });
  assert.equal(prompts, 1);
  assert.equal(f.disk().active, null);
  const root = f.runtime.dataRootDir;
  const backup = readdirSync(root).find(name => name.startsWith("studio-profiles.json.corrupt-"));
  assert.deepEqual(readFileSync(join(root, backup!)), bytes);
});

for (const fault of ["file", "link", "parent", "leaf", "busy"]) {
  it("retries the same signed-in partition after " + fault, {
    ...budget, skip: ["parent", "leaf"].includes(fault) && (process.platform === "win32" || process.getuid?.() === 0),
  }, async t => {
    const key = deriveAccountKey("B");
    let prompts = 0;
    const f = await setup(t, false, root => {
      const { file, initial } = studioProfiles(root);
      file.write({ ...initial, owner: deriveAccountKey("A"), active: "B" });
      const parent = join(root, "profile", "Partitions"), path = join(parent, "studio-v2-" + key);
      mkdirSync(parent, { recursive: true });
      const target = fault === "parent" ? parent : path;
      const original = session.fromPartition;
      if (fault === "file") writeFileSync(path, "keep");
      else if (fault === "link") symlinkSync(root, path, "junction");
      else if (fault === "busy") session.fromPartition = () => { throw Object.assign(Error("busy"), { code: "EBUSY" }); };
      else {
        mkdirSync(path);
        chmodSync(target, 0);
      }
      dialog.showMessageBoxSync = options => {
        assert.equal(++prompts, 1);
        assert.deepEqual(options.buttons, ["Retry", "Quit"]);
        assert.match(options.detail, fault === "busy" ? /in use/ : ["file", "link"].includes(fault) ? /file/ : /permission/);
        if (fault === "file") assert.equal(readFileSync(path, "utf8"), "keep");
        if (["file", "link"].includes(fault)) rmSync(path);
        else if (fault === "busy") session.fromPartition = original;
        else chmodSync(target, 0o700);
        return 0;
      };
    });
    assert.equal(prompts, 1);
    assert.deepEqual(f.snapshot(), ["Active", "B", "B"]);
    assert.equal(f.window().webContents.session.name, "persist:studio-v2-" + key);
    assert.equal(f.log.length, 1);
  });
}

it("normalizes an existing ownerless active index before a switch", budget, async t => {
  const f = await setup(t, false, root => {
    const { file, initial } = studioProfiles(root);
    file.write({ ...initial, active: "B" });
  });
  assert.deepEqual(f.snapshot(), ["Active", "B", "B"]);
  assert.match(f.disk().owner, /^[0-9a-f]{24}$/);
  assert.notEqual(f.disk().owner, deriveAccountKey("B"));
  assert.equal(f.window().webContents.session.name, "persist:studio-v2-" + deriveAccountKey("B"));
  assert.equal((await f.attempt("A")).name, "persist:studio-v2-" + deriveAccountKey("A"));
});

it("leaves the index and blocking guest file intact on quit", budget, async t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "profile-conflict-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { file, initial } = studioProfiles(root);
  file.write({ ...initial, owner: deriveAccountKey("B"), active: "B" });
  const index = join(root, "studio-profiles.json"), bytes = readFileSync(index);
  const parent = join(root, "profile", "Partitions");
  mkdirSync(parent, { recursive: true });
  const path = join(parent, "studio-v2-guest-" + initial.guest);
  writeFileSync(path, "keep");
  let prompts = 0;
  await assert.rejects(setup(t, false, () => {
    dialog.showMessageBoxSync = options => { prompts++; return options.cancelId; };
  }, root), { code: "ENOTDIR" });
  assert.equal(prompts, 1);
  assert.deepEqual(readFileSync(index), bytes);
  assert.equal(readFileSync(path, "utf8"), "keep");
});

it("only offers an upgrade notice for an incompatible SQLite store", async () => {
  const { retryStartup } = await import("../dist/startup-storage.js");
  const { IncompatibleSqliteSchemaError } = await import("@open-design/desktop-adapters");
  app.getLocale = () => "en";
  let prompts = 0;
  dialog.showMessageBoxSync = options => {
    prompts++;
    assert.match(options.detail, /update/i);
    assert.deepEqual(options.buttons, ["Quit"]);
    return 0;
  };
  assert.equal(await retryStartup(new IncompatibleSqliteSchemaError(1, 2), tmpdir()), false);
  assert.equal(prompts, 1);
});

it("refuses a newer profile with invalid UTF-8 without offering repair", budget, async t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "profile-future-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { initial } = studioProfiles(root);
  const index = join(root, "studio-profiles.json");
  const bytes = Buffer.from(JSON.stringify({ minReaderVersion: 2, writerVersion: 2,
    data: { ...initial, owner: deriveAccountKey("A"), active: "broken" } }));
  bytes[bytes.indexOf("broken")] = 255;
  writeFileSync(index, bytes);
  const dir = join(root, "profile", "Partitions", "studio-v2-guest-" + initial.guest);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "marker"), "A");
  const prompts = [];
  await assert.rejects(setup(t, false, () => {
    dialog.showMessageBoxSync = options => { prompts.push(options); return 0; };
  }, root), { kind: "future" });
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].detail, /update/i);
  assert.deepEqual(prompts[0].buttons, ["Quit"]);
  assert.deepEqual(readFileSync(index), bytes);
  assert.equal(readFileSync(join(dir, "marker"), "utf8"), "A");
  assert.ok(!readdirSync(root).some(name => name.startsWith("studio-profiles.json.corrupt-")));
});
