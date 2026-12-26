import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { verify } from "./regression/package.mjs";

test("installer evidence is bound to the exact digest and contained path", async t => {
  const root = mkdtempSync(join(tmpdir(), "regression-digest-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, "stage");
  mkdirSync(folder);
  const path = "sample file";
  writeFileSync(join(folder, path), "reviewed");
  writeFileSync(join(root, path), "reviewed");
  const sha256 = createHash("sha256").update("reviewed").digest("hex");
  await verify(folder, { path, sha256 });
  await assert.rejects(verify(folder, { path: "../" + path, sha256 }), /outside/);
  await assert.rejects(verify(folder, { path, sha256: "" }), /SHA-256/);
  writeFileSync(join(folder, path), "replaced");
  await assert.rejects(verify(folder, { path, sha256 }), /mismatch/);
});
