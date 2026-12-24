import assert from "node:assert/strict";
import { createHash, createPublicKey } from "node:crypto";
import { source } from "../dist/update-source.js";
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

it("pins the reviewed GitHub release directory and Ed25519 SPKI", () => {
  assert.equal(source.url, "https://github.com/nexu-io/open-design/releases/download/desktop-next-updates/");
  const key = createPublicKey(source.publicKeyPem);
  assert.equal(key.asymmetricKeyType, "ed25519");
  assert.equal(createHash("sha256").update(key.export({ type: "spki", format: "der" })).digest("hex"),
    "7c6e1e240326a29a987437b18bc71f416bb69dd80edc69db4e263b2b57d93d3d");
});
