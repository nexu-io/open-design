import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { feedFixture } from "./feed-fixture.mjs";
import { githubServer } from "./update-github.mjs";
import { it } from "node:test";
import { verifySignedEnvelope } from "@open-design/desktop-core";

// The publish draft runs before install or build. Exercise the CLI here after the desktop build.
const tool = join(import.meta.dirname, "../../../packaging/release/update-feed.mjs");

it("renews beta.4 with unchanged arguments and refuses wrong keys and invalid windows", t => {
  const root = mkdtempSync(join(tmpdir(), "feed-cli-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ type: "spki", format: "pem" });
  const pub = join(root, "public.pem");
  writeFileSync(pub, pem);
  const bytes = Buffer.from("fixture");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const version = "1.0.0-beta.4";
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
  writeFileSync(join(root, "OpenDesign-" + version + "-" + target + ".dmg"), "fixture");
  const installer = createHash("sha256").update("fixture").digest("hex");
  assert.equal(spawnSync(process.execPath, [...feedFixture(version, target, installer), tool, "sign", target, version, pub, file, "24", out, "--run", "42"], {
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

it("binds new v1 signatures to the successful run, selected installer and exact staged bytes", t => {
  const root = mkdtempSync(join(tmpdir(), "feed-proof-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pub = join(root, "public.pem");
  writeFileSync(pub, publicKey.export({ type: "spki", format: "pem" }));
  const version = "1.0.0-beta.5", win = "win32-x64", mac = "darwin-arm64";
  const hash = createHash("sha256").update("fixture").digest("hex");
  const file = join(root, "input.exe");
  writeFileSync(file, "fixture");
  let index = 0;
  function sign(target: string, path: string, expected: number, fault = "", selected = target, run = "42", candidate = version) {
    const out = join(root, String(++index));
    const options = run ? ["--run", run] : [];
    const result = spawnSync(process.execPath, [...feedFixture(version, selected, hash, fault), tool,
      "sign", target, candidate, pub, path, "24", out, ...options], {
      input: privateKey.export({ type: "pkcs8", format: "pem" }), encoding: "utf8",
    });
    assert.equal(result.status, expected, fault + result.stderr);
    assert.equal(existsSync(join(out, target + ".json")), expected === 0);
  }
  const check = (candidate: string, selected = win) => spawnSync(process.execPath,
    [...feedFixture(version, selected, hash), tool, "check", win, candidate, file, "--run", "42"]);
  assert.equal(check(version).status, 0);
  assert.equal(check(version, mac).status, 1);
  assert.equal(check("1.0.0-beta.4").status, 1);
  sign(win, file, 1, "", win, "42", "1.0.0-beta.4");
  sign(win, file, 1, "", mac);
  sign(win, file, 1, "", win, "");
  sign(win, file, 1, "", win, "43");
  sign(win, file, 1, "", win, "42", "1.0.0-beta.6");
  for (const fault of ["run", "stamp", "branch", "workflow", "retry", "gate", "mac-only", "native", "digest", "mixed", "tag"])
    sign(win, file, 1, fault);
  sign(win, file, 0);
  writeFileSync(file, "changed");
  sign(win, file, 1);
  const dmg = join(root, "OpenDesign-" + version + "-" + mac + ".dmg");
  const zip = join(root, "app.zip");
  writeFileSync(dmg, "fixture");
  writeFileSync(zip, "fixture");
  sign(mac, zip, 0);
  writeFileSync(zip, "changed");
  sign(mac, zip, 1);
  writeFileSync(zip, "fixture");
  writeFileSync(dmg, "changed");
  sign(mac, zip, 1);
});
