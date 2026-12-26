import { expected } from "./expected.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkIdentity, checkProfile, checkProjects, checkDigest, observed } from "./checks.mjs";

// Mutate only in-memory copies of the actual built modules. No working-tree edits.
async function product(file, from, replacement) {
  const path = new URL("../../../../dist/" + file + ".js", import.meta.url);
  const code = readFileSync(path, "utf8");
  assert(code.includes(from));
  const changed = code.replace(from, replacement);
  assert.notEqual(changed, code);
  return [await import(path), await import("data:text/javascript," + encodeURIComponent(changed))];
}
test("reject a Mac build using the legacy application identifier", async () => {
  const [real, broken] = await product("next-identity", "io.open-design.desktop.next.test", "io.open-design.desktop");
  checkIdentity(real.appId);
  assert.throws(() => checkIdentity(broken.appId), assert.AssertionError);
  checkIdentity(real.appId);
});
test("catch two projects routed to the same editor", async () => {
  const [real, broken] = await product("project-route", "match[1]", '"one"');
  const check = module => checkProjects(module.projectId, real.studio + "editor/one", real.studio + "editor/two");
  check(real);
  assert.throws(() => check(broken), assert.AssertionError);
  check(real);
});
test("reject a new guest or a foreign active session on restart", () => {
  const data = { guest: crypto.randomUUID(), owner: null, active: null };
  const guest = checkProfile(data);
  checkProfile(data, guest);
  assert.throws(() => checkProfile({ ...data, guest: crypto.randomUUID() }, guest));
  assert.throws(() => checkProfile({ ...data, active: "other" }, guest));
});

test("the Mac manifest has independent IDs even when both architectures are aggregated", () => {
  const ids = new Set(["darwin-arm64", "darwin-x64"].flatMap(platform => expected(platform)).map(row => row.id));
  assert.equal(ids.size, 40);
  assert(ids.has("mac.upgrade.darwin-x64"));
  assert(ids.has("mac.image.darwin-arm64"));
});

test("reject a substituted image before mounting it", () => {
  const digest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  checkDigest(Buffer.from("abc"), digest);
  assert.throws(() => checkDigest(Buffer.from("abd"), digest));
  assert.throws(() => checkDigest(Buffer.from("abc"), digest.slice(1)));
});

test("signed replacements and live updates have separate six-step plans without a login", () => {
  for (const platform of ["darwin-arm64", "darwin-x64"]) {
    const plan = ["replace", "feed"].flatMap(mode => expected(platform, mode));
    assert.equal(new Set(plan.map(item => item.id)).size, 12);
    assert.deepEqual([...new Set(plan.map(item => item.flow))], ["install", "update", "quit", "uninstall"]);
    assert.equal(plan.filter(item => item.flow === "update").length, 2);
  }
});

test("each verified step has a concrete assertion description", () => {
  for (const mode of ["standard", "replace", "feed"]) {
    for (const item of expected("darwin-x64", mode)) {
      assert(observed(item.id.split(".").at(-2), { arch: "x64" }).length > 10);
    }
  }
});
