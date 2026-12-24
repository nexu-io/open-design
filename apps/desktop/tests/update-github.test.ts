import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { githubStage } from "./update-github.mjs";

it("follows only a single GitHub asset hop for each signed download", async t => {
  const root = await mkdtemp(join(tmpdir(), "github-update-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bytes = Buffer.alloc(100000, 7);
  const staged = await githubStage(root, bytes, { platform: "win32", arch: "x64", version: "1.0.0-beta.1" }, "1.0.0-beta.999");
  assert.deepEqual(await readFile(staged.file), bytes);
  await staged.dispose();
});
