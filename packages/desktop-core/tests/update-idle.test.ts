import assert from "node:assert/strict";
import { it } from "node:test";
import { canRestartForUpdate, needsPreviewWarning } from "../dist/index.js";

it("requires every download and agent activity to be known idle", () => {
  const idle = { direct: 0, children: 0, saving: false, connecting: false, changing: false };
  assert.ok(canRestartForUpdate(idle));
  for (const [field, value] of Object.entries(idle)) {
    for (const busy of [undefined, typeof value === "number" ? 1 : true]) {
      assert.equal(canRestartForUpdate({ ...idle, [field]: busy }), false, field);
    }
  }
});

it("warns before restart for an unreadable preview even when both origins are opaque", () => {
  const origin = "https://editor.invalid";
  assert.equal(needsPreviewWarning(origin, origin), false);
  for (const child of ["", "null", origin + ":8443", "https://preview.invalid"]) {
    assert.equal(needsPreviewWarning(origin, child), true);
  }
  assert.equal(needsPreviewWarning("null", "null"), true);
});
