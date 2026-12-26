import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
