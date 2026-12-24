import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { it } from "node:test";
import { SafeJsonFile } from "@open-design/desktop-adapters";
import { createJournal } from "../dist/telemetry/journal.js";

it("surfaces ENOSPC on both writes and allows a second attempt once there is space", t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "full-disk-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const instance = { root, version: "1.0.0", arch: "arm64", chip: "arm64", target: "b".repeat(64) };
  const journal = createJournal(instance);
  journal("allow", 1);
  const write = t.mock.method(SafeJsonFile.prototype, "write", () => {
    throw Object.assign(Error("disk full"), { code: "ENOSPC" });
  });
  assert.equal(journal("revoke", 2), "failed");
  assert.equal(write.mock.callCount(), 2);
  assert.equal(journal("next", 3), "off");
  write.mock.restore();
  assert.equal(journal("revoke", 4), "saved");
  assert.equal(createJournal(instance)("open", 5), "off");
});
