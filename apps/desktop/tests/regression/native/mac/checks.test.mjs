import { test } from "node:test";
import assert from "node:assert/strict";
import { checkProgress, checkSave } from "./checks.mjs";
import { assertions, expected, probes } from "./expected.mjs";

test("every architecture includes three controls and three candidate saves", () => {
  const all = ["darwin-arm64", "darwin-x64"].flatMap(expected);
  assert.equal(new Set(all.map((r) => r.id)).size, all.length);
  assert.equal(all.filter((r) => /\.(before|after)\dsave\./.test(r.id)).length, 12);
});
test("reject missing, stuck and uncleared progress", () => {
  const bar = (width) => {
    const bytes = Buffer.alloc(40 * 40 * 4);
    for (let y = 30; y < 34; y++) bytes.fill(255, y * 160, y * 160 + width * 4);
    return bytes;
  };
  const check = (a, b, c) => checkProgress(bar(0), bar(a), bar(b), bar(c), 40, 40);
  check(10, 30, 0);
  for (const args of [
    [0, 0, 0],
    [10, 10, 0],
    [10, 30, 30],
  ])
    assert.throws(() => check(...args));
});
test("reject a truncated image or a discarded draft", () => {
  checkSave("<svg/>", "<svg/>", "Blue landscape");
  assert.throws(() => checkSave("<sv", "<svg/>", "Blue landscape"));
  assert.throws(() => checkSave("<svg/>", "<svg/>", ""));
});
test("each executable probe has a named user-facing assertion", () => {
  assert.deepEqual(Object.keys(assertions).sort(), Object.keys(probes).sort());
});
import { groups } from "./expected.mjs";
test("every runnable case belongs to exactly one bounded host", () => {
  assert.deepEqual(["install", ...Object.values(groups).flat()].sort(), Object.keys(probes).sort());
  assert(Object.values(groups).every((group) => group.length <= 5));
});
