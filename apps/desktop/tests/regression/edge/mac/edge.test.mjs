import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { distribute, generate, minimize, pool } from "./plan.mjs";
import { sandbox, inside } from "./sandbox.mjs";
import { staging } from "./staging.mjs";

test("seed expansion is stable, unique and retains previous corpus", () => {
  const first = generate("release", 32);
  assert.deepEqual(first, generate("release", 32));
  const keys = new Set(first.map(x => x.key));
  assert.equal(keys.size, first.length);
  assert(generate("20261226", 12).every(c => keys.has(c.key)));
  assert(Object.keys(pool).every(name => first.some(c => c.parts.includes(name))));
});
test("minimization finds the shortest reproducing subsequence", async () => {
  const parts = await minimize(["nfc", "spaces", "zh", "nfd"], async p =>
    p.includes("nfd") || (p.includes("nfc") && p.includes("zh")));
  assert.deepEqual(parts, ["nfd"]);
});
test("rejects a path beyond the temporary root", async () => {
  await sandbox([], async box => assert.throws(() => inside(box.root, join(box.root, ".."))));
});
for (const variant of ["ownership", "encoding", "collision"]) {
  test("detect " + variant + " mutation then verify clean behavior", async () => {
    const child = spawnSync(process.execPath, [join(import.meta.dirname, "mutation.mjs"), variant],
      { timeout: 20000, encoding: "utf8" });
    assert.equal(child.status, 0);
    await sandbox(["zh", "emoji"], b => staging("collision", b));
  });
}

test("release sampling retains every original case and assigns each to one shard", () => {
  const all = generate("20261227", 1000);
  const plans = all.map(c => ({ id: c.key, axes: { action: c.action } }));
  const previous = new Set(generate("20261227", 100).map(c => c.key));
  const costs = Object.fromEntries(plans.map((p, i) => [p.id, (i % 19) + 1]));
  const byCost = distribute(plans, 3, costs);
  assert.deepEqual(byCost, distribute(plans, 3, costs));
  const loads = byCost.map(shard => shard.reduce((sum, row) => sum + costs[row.id], 0));
  assert(Math.max(...loads) - Math.min(...loads) <= 19);
  const ids = new Set(byCost.flat().map(c => c.id));
  assert.equal(ids.size, plans.length);
  assert([...previous].every(id => ids.has(id)));
  assert(all.length - generate("20261226", 100).length >= 1000);
});

test("pure location policy uses a reproducible mixed distribution", async () => {
  const { policy } = await import("./policy.mjs");
  const run = policy("20261227");
  assert.equal(run.accepted + run.rejected, 100000);
  assert(run.accepted > 10000 && run.rejected > 50000);
  assert.deepEqual(run, policy("20261227"));
});

test("startup preserves live stages, reclaims an exited writer’s ZIP and verifies a fresh download", async () => {
  const { cleanUpdateStaging, stageUpdate } = await import("@open-design/desktop-adapters");
  const { existsSync, readFileSync } = await import("node:fs");
  const { loopback } = await import("../../../update-source.mjs");
  const { target, next } = await import("./staging.mjs");
  await sandbox([], async box => {
    const bytes = Buffer.from("release");
    const feed = await loopback(bytes, next);
    const stage = () => stageUpdate(feed.source, target, box.data, AbortSignal.timeout(10000), () => true);
    try {
      const live = await stage();
      // Receipt ownership includes the writer PID. Only an exited writer is stale.
      const script = `
        import { stageUpdate } from ${JSON.stringify(import.meta.resolve("@open-design/desktop-adapters"))};
        const [source, target, data] = JSON.parse(process.argv[1]);
        const result = await stageUpdate(source, target, data, AbortSignal.timeout(10000), () => true);
        process.stdout.write(result.file);`;
      const { stdout: stale } = await promisify(execFile)(process.execPath, [
        "--input-type=module", "-e", script, JSON.stringify([feed.source, target, box.data]),
      ], { timeout: 15000 });
      assert(existsSync(stale));
      await cleanUpdateStaging(box.data);
      assert.throws(() => readFileSync(stale), { code: "ENOENT" });
      assert.deepEqual(readFileSync(live.file), bytes);
      await live.dispose();
      const fresh = await stage();
      assert.notEqual(fresh.file, stale);
      assert.deepEqual(readFileSync(fresh.file), bytes);
      await fresh.dispose();
    } finally { feed.close(); }
  });
});

test("isolate application, home and working paths from the control", async () => {
  for (const action of ["plain-control", "only-install", "only-home", "only-cwd"]) {
    await sandbox(["symbols"], async box => {
      assert.equal(box.apps.includes(pool.symbols), action === "only-install");
      assert.equal(box.home.includes(pool.symbols), action === "only-home");
      assert.equal(box.cwd.includes(pool.symbols), action === "only-cwd");
    }, action);
  }
});

test("native evidence removes local paths, remote addresses and identities", async () => {
  const { redact } = await import("./evidence.mjs");
  assert.equal(redact("ditto: /Users/example/folder/file.zip: missing"), "ditto: [path]: missing");
  assert.equal(redact("https://example.invalid/path?q=1 a@example.invalid"), "[url] [account]");
});

test("known upstream failures require both the isolated variable and captured signature", async () => {
  const { knownLimit } = await import("./limitations.mjs");
  const node = "node::LoadEnvironment -[NSAlert runModal]";
  const timeout = "launch-timeout during launch-no-profile-no-frame";
  assert.match(knownLimit("only-install", ["backslash"], timeout, node), /Node ESM/);
  assert.equal(knownLimit("only-cwd", ["backslash"], timeout, node), undefined);
  assert.equal(knownLimit("only-install", ["backslash"], timeout, ""), undefined);
  const gpu = "sandbox initialization failed: unexpected ^ operator\nGPU process isn't usable";
  assert.match(knownLimit("only-home", ["caret"], "launch-SIGTRAP", gpu), /Chromium/);
  assert.equal(knownLimit("only-home", ["caret"], "launch-SIGTRAP", ""), undefined);
});

test("long cwd crosses 260 bytes without exceeding the smoke database path budget", async () => {
  const row = generate("release", 5).find(r => r.action === "only-cwd" && r.parts.includes("long"));
  await sandbox(row.parts, async box => {
    assert(Buffer.byteLength(box.cwd) > 260);
    assert(Buffer.byteLength(join(box.data, "desktop.sqlite-wal")) < 512);
  }, row.action);
});
