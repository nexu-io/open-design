import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { verifySignedEnvelope } from "../../packages/desktop-core/dist/index.js";

it("signs the copied beta bytes via stdin and refuses wrong keys and invalid windows", t => {
  const root = mkdtempSync(join(tmpdir(), "feed-cli-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" });
  const pub = join(root, "public.pem");
  writeFileSync(pub, pem);
  const bytes = Buffer.from("fixture");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const version = "1.0.0-beta.999";
  for (const target of ["darwin-arm64", "darwin-x64", "win32-x64"]) {
    const ext = target === "win32-x64" ? ".exe" : ".zip";
    const file = join(root, "input" + ext);
    const out = join(root, target);
    writeFileSync(file, bytes);
    function run(hours, key = privateKey) {
      return spawnSync(process.execPath, [join(import.meta.dirname, "update-feed.mjs"), "sign",
        target, version, pub, file, hours, out + hours], {
        input: key.export({ type: "pkcs8", format: "pem" }), encoding: "utf8",
      });
    }
    for (const result of [run("0"), run("337"), run("1", generateKeyPairSync("ed25519").privateKey)]) {
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.equal(result.stderr, "Update feed failed. Check inputs and release integrity.\n");
    }
    assert.equal(run("336").status, 0);
    const envelope = JSON.parse(readFileSync(join(out + "336", target + ".json")));
    assert.ok(verifySignedEnvelope(envelope, pem, "generic"));
    assert.equal(envelope.payload.sha256, digest);
    assert.equal(envelope.payload.version, version);
    assert.equal(envelope.payload.notAfterMs - envelope.payload.notBeforeMs, 14 * 86400000);
    assert.deepEqual(readFileSync(join(out + "336", digest + ext)), bytes);
  }
});
