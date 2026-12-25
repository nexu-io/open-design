import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { createJournal } from "../dist/telemetry/journal.js";

it("persists clean exit before the host process exits and never recovers it as abnormal", t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "health-exit-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const receiver = JSON.stringify({ product: "opendesign-unified", channel: "beta", purpose: "stability-v2",
    host: "o4507205453414400.ingest.us.sentry.io", project: "4512643265396736", publicKey: "0".repeat(32) });
  const instance = { root, channel: "beta", version: "1.0.0-beta.3", arch: "arm64", chip: "arm64",
    target: createHash("sha256").update(receiver).digest("hex") };
  // Seed consent with an expired session so only the child has a live init.
  assert.equal(createJournal(instance)("allow", Date.now() - 2 * 86_400_000), "on");
  const child = spawnSync(process.execPath, [join(import.meta.dirname, "health-exit.mjs"), root, receiver],
    { encoding: "utf8", timeout: 5000 });
  assert.equal(child.status, 0, child.error?.message ?? child.stderr);
  const read = () => JSON.parse(readFileSync(join(root, "health-beta.json"), "utf8")).data;
  const stopped = read();
  assert.equal(createJournal(instance)("open", Date.now()), "on");
  assert.deepEqual(read().queue.map(p => p.kind), ["exited"]);
  assert.equal(stopped.current, null);
  assert.deepEqual(stopped.queue.map(p => p.kind), ["exited"]);
});
