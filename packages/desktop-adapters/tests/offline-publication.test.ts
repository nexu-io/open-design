import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { writeOfflinePackageAtomic } from "@open-design/desktop-adapters";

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
