import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkIdentity, checkProfile, checkProjects } from "./checks.mjs";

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
