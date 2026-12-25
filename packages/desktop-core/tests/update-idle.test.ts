import assert from "node:assert/strict";
import { it } from "node:test";
import { canRestartForUpdate } from "../dist/index.js";

it("requires every download and agent activity to be known idle", () => {
  const idle = { direct: 0, children: 0, saving: false, connecting: false, changing: false };
  assert.ok(canRestartForUpdate(idle));
  for (const [field, value] of Object.entries(idle)) {
    for (const busy of [undefined, typeof value === "number" ? 1 : true]) {
      assert.equal(canRestartForUpdate({ ...idle, [field]: busy }), false, field);
    }
  }
});
