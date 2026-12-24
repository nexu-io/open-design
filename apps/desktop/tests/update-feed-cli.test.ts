import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { githubServer } from "./update-github.mjs";
import { it } from "node:test";
import { verifySignedEnvelope } from "@open-design/desktop-core";

// The publish draft runs before install or build. Exercise the CLI here after the desktop build.
const tool = join(import.meta.dirname, "../../../packaging/release/update-feed.mjs");

it("signs the copied beta bytes via stdin and refuses wrong keys and invalid windows", t => {
  const root = mkdtempSync(join(tmpdir(), "feed-cli-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" });
  const pub = join(root, "public.pem");
  writeFileSync(pub, pem);
  const bytes = Buffer.from("fixture");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const version = "1.0.0-beta.998";
  for (const target of ["darwin-arm64", "darwin-x64", "win32-x64"]) {
    const ext = target === "win32-x64" ? ".exe" : ".zip";
    const file = join(root, "input" + ext);
    const out = join(root, target);
    writeFileSync(file, bytes);
    function run(hours, key = privateKey, candidate = version) {
      return spawnSync(process.execPath, [tool, "sign",
        target, candidate, pub, file, hours, out + hours], {
        input: key.export({ type: "pkcs8", format: "pem" }), encoding: "utf8",
      });
    }
    for (const result of [run("24", privateKey, "1.0.0-beta.999"), run("0"), run("337"), run("1", generateKeyPairSync("ed25519").privateKey)]) {
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.equal(result.stderr, "Update feed failed. Check inputs and release integrity.\n");
    }
    const start = Date.now();
    assert.equal(run("336").status, 0);
    const envelope = JSON.parse(readFileSync(join(out + "336", target + ".json")));
    assert.ok(verifySignedEnvelope(envelope, pem, "generic"));
    assert.equal(envelope.payload.sha256, digest);
    assert.equal(envelope.payload.version, version);
    assert.ok(envelope.payload.notBeforeMs >= start - 600000);
    assert.ok(envelope.payload.notBeforeMs <= Date.now() - 600000);
    assert.equal(envelope.payload.notAfterMs - envelope.payload.notBeforeMs, 14 * 86400000);
    assert.deepEqual(readFileSync(join(out + "336", digest + ext)), bytes);
  }
});

it("verifies a signed CLI upload through both asset redirects and rejects unexpected metadata", async t => {
  const root = mkdtempSync(join(tmpdir(), "feed-verify-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pub = join(root, "test.pem"), file = join(root, "test.zip"), out = join(root, "upload");
  const bytes = Buffer.from("signed package fixture");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const target = "darwin-arm64", version = "1.0.0-beta.998";
  const url = "https://github.com/nexu-io/open-design/releases/download/desktop-next-updates/";
  writeFileSync(pub, publicKey.export({ type: "spki", format: "pem" }));
  writeFileSync(file, bytes);
  assert.equal(spawnSync(process.execPath, [tool, "sign", target, version, pub, file, "24", out], {
    input: privateKey.export({ type: "pkcs8", format: "pem" }),
  }).status, 0);
  let requests = 0;
  const { server, cert } = await githubServer(root, (req, res) => {
    requests++;
    const name = req.url.split("/").at(-1);
    assert.ok([target + ".json", digest + ".zip"].includes(name));
    if (req.headers.host === "github.com") {
      return res.writeHead(302, { location: "https://release-assets.githubusercontent.com/" + name }).end();
    }
    assert.equal(req.headers.host, "release-assets.githubusercontent.com");
    res.end(readFileSync(join(out, name)));
  });
  t.after(() => server.close());
  // Keep the production CLI unchanged and route its TLS sockets to the fixture.
  const preload = "data:text/javascript," + encodeURIComponent(`
    import { Agent } from "node:https";
    const connect = Agent.prototype.createConnection;
    Agent.prototype.createConnection = function (options) {
      return connect.call(this, { ...options, host: "127.0.0.1", servername: options.host,
        port: ${server.address().port}, ca: ${JSON.stringify(cert)} });
    };
  `);
  const verify = (expected, sha) => promisify(execFile)(process.execPath,
    ["--import", preload, tool, "verify", target, expected, pub, url, sha], { timeout: 15000 });
  await assert.rejects(verify("1.0.0-beta.999", digest), { code: 1 });
  await assert.rejects(verify(version, "invalid"), { code: 1 });
  assert.equal(requests, 0);
  await assert.rejects(verify("1.0.0-beta.2", digest), { code: 1 });
  await assert.rejects(verify(version, "0".repeat(64)), { code: 1 });
  assert.equal(requests, 4);
  assert.equal((await verify(version, digest)).stdout.trim(), "Update feed OK");
  assert.equal(requests, 8);
});
