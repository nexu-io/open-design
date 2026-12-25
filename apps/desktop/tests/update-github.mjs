import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { Agent, createServer } from "node:https";
import { join } from "node:path";
import { signPolicyEnvelope } from "@open-design/desktop-core";
import { stageUpdate } from "@open-design/desktop-adapters";

const base = "https://github.com/nexu-io/open-design/releases/download/desktop-next-updates/";
const assets = "release-assets.githubusercontent.com";

export async function githubServer(root, handle) {
  const config = join(root, "tls.cnf");
  await writeFile(config, `[req]
distinguished_name=dn
prompt=no
x509_extensions=ext
[dn]
CN=github.com
[ext]
subjectAltName=DNS:github.com,DNS:${assets}
`);
  const tls = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "-",
    "-config", config, "-days", "1"]);
  assert.equal(tls.status, 0);
  const key = tls.stdout;
  const cert = new X509Certificate(key.subarray(key.indexOf("-----BEGIN CERTIFICATE-----"))).toString();
  const server = createServer({ key, cert }, handle);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, cert };
}

export async function githubStage(root, bytes, target, version, stage = stageUpdate) {
  const pair = generateKeyPairSync("ed25519");
  const source = { url: base, publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }) };
  const item = {
    ...target, version, product: "opendesign-next-test", size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    notBeforeMs: Date.now() - 1000, notAfterMs: Date.now() + 1800000,
  };
  const sign = changes => signPolicyEnvelope({ ...item, ...changes },
    pair.privateKey.export({ type: "pkcs8", format: "pem" }), "primary");
  const manifest = target.platform + "-" + target.arch + ".json";
  const file = item.sha256 + (target.platform === "darwin" ? ".zip" : ".exe");
  let mode, requests;
  const { server, cert } = await githubServer(root, (req, res) => {
    requests++;
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers.authorization, undefined);
    const json = req.url.includes(manifest);
    const name = json ? manifest : mode === "sha" ? "0".repeat(64) + file.slice(64) : file;
    if (req.headers.host === "github.com") {
      assert.equal(req.url, new URL(name, base).pathname);
      const location = {
        host: "https://" + assets + ".invalid/",
        downgrade: "http://" + assets + "/",
        legacy: "https://objects.githubusercontent.com/",
        standardPort: "https://" + assets + ":443/",
        user: "https://user:pass@" + assets + "/",
        port: "https://" + assets + ":444/",
      }[mode] ?? "https://" + assets + "/" + name + "?signed=fixture";
      return res.writeHead(302, { location, "set-cookie": "fixture=yes" }).end();
    }
    assert.equal(req.headers.host, assets);
    assert.equal(req.url, "/" + name + "?signed=fixture");
    if (mode === (json ? "manifest-404" : "package-404")) return res.writeHead(404).end();
    if (mode === (json ? "manifest-hop" : "package-hop")) {
      return res.writeHead(302, { location: "https://" + assets + "/again" }).end();
    }
    if (!json) {
      if (mode === "oversize") res.write(Buffer.from([0]));
      return res.end(bytes);
    }
    if (mode === "large-json") return res.end(Buffer.alloc(16385));
    const envelope = sign(mode === "sha" ? { sha256: "0".repeat(64) } :
      mode === "rollback" ? { version: "0.0.0-beta.0" } : {});
    if (mode === "signature") envelope.signatureBase64 = Buffer.alloc(64).toString("base64");
    res.end(JSON.stringify(envelope));
  });
  // Route only sockets to loopback. Keep the real HTTPS request, SNI and hostname checks.
  const connect = Agent.prototype.createConnection;
  Agent.prototype.createConnection = function (options) {
    assert.equal(options.rejectUnauthorized, true);
    return connect.call(this, { ...options, ca: cert, servername: options.host,
      host: "127.0.0.1", port: server.address().port });
  };
  const check = () => stage(source, target, root, new AbortController().signal, () => true);
  try {
    requests = 0;
    for (const url of [base.replace("github.com", "github.com:443"), base.replace("github.com", "user@github.com"),
      base.replace("github.com", "other.invalid"), base.replace("https:", "http:"), base + "other/"]) {
      await assert.rejects(stage({ ...source, url }, target, root, new AbortController().signal,
        () => true), /Invalid update source/);
    }
    assert.equal(requests, 0);
    for (mode of ["host", "downgrade", "user", "port", "standardPort", "legacy", "manifest-hop", "package-hop", "large-json",
      "manifest-404", "package-404", "oversize", "sha", "signature", "rollback", "good"]) {
      requests = 0;
      if (mode === "good") {
        const staged = await check();
        assert.ok(staged);
        assert.equal(requests, 4);
        return staged;
      }
      if (mode === "rollback" || mode === "manifest-404") assert.equal(await check(), undefined);
      else await assert.rejects(check(), /redirect|unavailable|Oversized|Invalid update bytes|signature/);
      assert.equal(requests, ["host", "downgrade", "user", "port", "standardPort", "legacy"].includes(mode) ? 1 :
        ["package-hop", "package-404", "oversize", "sha"].includes(mode) ? 4 : 2, mode);
    }
  } finally {
    Agent.prototype.createConnection = connect;
    server.close();
  }
}
