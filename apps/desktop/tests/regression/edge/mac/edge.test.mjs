import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { generate, minimize, pool } from "./plan.mjs";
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
