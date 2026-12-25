import assert from "node:assert/strict";
import { it } from "node:test";
import { isJobDocumentInScope } from "../dist/index.js";

it("checks the Studio mount independently of route admission, queries and fragments", () => {
  for (const mount of ["https://open-design.ai/studio/", "https://apps.open-design.ai/"]) {
    assert.ok(isJobDocumentInScope(mount));
    assert.ok(isJobDocumentInScope(mount + "assets?next=/auth/#details"));
    for (const suffix of ["auth", "auth/login#x", "%61uth/callback", "auth%2Flogin", "%2561uth/"]) {
      assert.equal(isJobDocumentInScope(mount + suffix), false);
    }
  }
  for (const url of [
    "https://open-design.ai/studio", "https://open-design.ai/studio-preview/#/studio/",
    "https://open-design.ai/pricing#x", "https://other.invalid/studio/", "http://apps.open-design.ai/",
  ]) assert.equal(isJobDocumentInScope(url), false);
});
