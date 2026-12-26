import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { z } from "zod";
import { SafeJsonFile, writeOfflinePackageAtomic } from "@open-design/desktop-adapters";

it("publishes exclusively when hard links are unavailable and another save wins", t => {
  using root = fs.mkdtempDisposableSync(join(tmpdir(), "offline-race-"));
  const path = join(fs.realpathSync.native(root.path), "copy.json");
  const bytes = Buffer.from(JSON.stringify({ format: "od-project-v1", version: "0.27.4",
    project: { id: "p.1", name: "Test", external: false }, files: [] }));
  const pkg = { bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
  t.mock.method(fs, "linkSync", () => { throw Object.assign(Error(), { code: "EPERM" }); });
  for (const method of ["renameSync", "copyFileSync"] as const) {
    const publish = fs[method];
    t.mock.method(fs, method, (from, to, flags) => {
      fs.writeFileSync(to, "winner", { flag: "wx" });
      publish(from, to, flags);
    });
  }
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  assert.throws(() => writeOfflinePackageAtomic(path, pkg), { code: "PATH_CONFLICT" });
  assert.equal(fs.readFileSync(path, "utf8"), "winner");
  assert.deepEqual(fs.readdirSync(root.path), ["copy.json"]);
});

const settings = (filePath: string) => new SafeJsonFile({
  filePath, currentReaderVersion: 1, currentWriterVersion: 1, schema: z.string(),
});
const fault = (code: string) => Object.assign(Error(code), { code });

for (const winner of [true, false]) it("never renames over restored settings when linking fails, winner=" + winner, t => {
  using root = fs.mkdtempDisposableSync(join(tmpdir(), "settings-"));
  const path = join(root.path, "state.json");
  const file = settings(path);
  t.mock.method(fs, "linkSync", () => {
    if (winner) fs.writeFileSync(path, JSON.stringify({ minReaderVersion: 1, writerVersion: 1, data: "restored" }), { flag: "wx" });
    throw fault("EPERM");
  });
  t.mock.method(fs, "renameSync", () => assert.fail("create must never replace"));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  if (winner) assert.equal(file.writeIfMissing("initial").data, "restored");
  else assert.throws(() => file.writeIfMissing("initial"), { code: "EPERM" });
  assert.equal(file.read()?.data, winner ? "restored" : undefined);
  assert.equal(fs.readdirSync(root.path).some(name => name.endsWith(".tmp")), false);
});

for (const method of ["writeFileSync", "fsyncSync"] as const) it("cleans up its temporary file after ENOSPC in " + method, t => {
  using root = fs.mkdtempDisposableSync(join(tmpdir(), "settings-"));
  const file = settings(join(root.path, "state.json"));
  file.write("before");
  t.mock.method(fs, method, () => { throw fault("ENOSPC"); });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  assert.throws(() => file.write("after"), { code: "ENOSPC" });
  assert.equal(file.read()?.data, "before");
  assert.equal(fs.readdirSync(root.path).some(name => name.endsWith(".tmp")), false);
});

it("keeps a substituted sibling on a failed settings publish", t => {
  using root = fs.mkdtempDisposableSync(join(tmpdir(), "settings-"));
  const file = settings(join(root.path, "state.json"));
  file.write("before");
  const rename = fs.renameSync;
  let replaced = "";
  t.mock.method(fs, "renameSync", from => {
    replaced = String(from);
    rename(replaced, replaced + ".saved");
    fs.writeFileSync(replaced, "external", { flag: "wx" });
    throw fault("ENOSPC");
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  assert.throws(() => file.write("after"), { code: "ENOSPC" });
  assert.equal(file.read()?.data, "before");
  assert.equal(fs.readFileSync(replaced, "utf8"), "external");
});
