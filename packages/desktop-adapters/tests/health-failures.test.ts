import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { it } from "node:test";
import { Worker } from "node:worker_threads";
import { startReports } from "../dist/telemetry/reporting.js";
import { SafeJsonFile } from "@open-design/desktop-adapters";
import { createJournal } from "../dist/telemetry/journal.js";

it("surfaces ENOSPC on both writes and allows a second attempt once there is space", t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "full-disk-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const instance = { root, channel: "beta", version: "1.0.0", arch: "arm64", chip: "arm64", target: "b".repeat(64) };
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

it("shares one finish promise and releases shutdown at 450 ms without a worker reply", async t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "health-timeout-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const post = Worker.prototype.postMessage;
  const commands = [];
  t.mock.method(Worker.prototype, "postMessage", function (command) {
    if (command === "open") {
      t.after(() => this.terminate());
      return post.call(this, command);
    }
    commands.push(command);
  });
  const host = { root, version: "1.0.0-beta.3", arch: "arm64", packaged: true, platform: "darwin",
    translated: false, product: "opendesign-unified", testBuild: false, online: () => true };
  const reports = startReports(host, { product: "opendesign-unified", channel: "beta", purpose: "stability-v2",
    host: "o4507205453414400.ingest.us.sentry.io", project: "4512643265396736", publicKey: "0".repeat(32) });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = reports.finish(true);
  assert.equal(reports.finish(false), first);
  assert.deepEqual(commands, ["exit"]);
  t.mock.timers.tick(449);
  assert.equal(await Promise.race([first, Promise.resolve("pending")]), "pending");
  t.mock.timers.tick(1);
  assert.equal(await first, false);
});
