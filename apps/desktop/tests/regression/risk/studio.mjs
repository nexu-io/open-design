// Same signed, ephemeral policy and loopback transport as jobs-smoke. No live browser or service.
import { app, shell } from "electron";
import { createServer } from "node:https";
import { get } from "node:http";
import { once } from "node:events";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, X509Certificate } from "node:crypto";
import { signPolicyEnvelope } from "@open-design/desktop-core";
import { studio } from "../../../dist/studio.js";
import assert from "node:assert/strict";

export const taskPage = studio + "create/text-to-image";
const reportDocuments = [taskPage];
function policy() {
  const keys = () => generateKeyPairSync("ed25519", {
    privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const config = keys(), releases = keys();
  const trust = primary => ({ primaryRootPublicKeyPem: primary.publicKey, recoveryRootPublicKeyPem: keys().publicKey });
  const validity = { sequence: 1, notBeforeMs: Date.now() - 5000, notAfterMs: Date.now() + 120000 };
  return {
    source: { endpoint: "https://policy.invalid/jobs", trustAnchors: trust(config), releaseTrustAnchors: trust(releases),
      builtInDefaults: { privilegedDocuments: [], reportDocuments, minBundledConfigSequence: 1,
        minBundledReleasesSequence: 1, defaultShellVersion: "1.0.0" } },
    data: {
      signedConfig: signPolicyEnvelope({ ...validity, privilegedDocuments: [], reportDocuments,
        disableHardwareAcceleration: false }, config.privateKey, "primary"),
      signedReleases: signPolicyEnvelope({ ...validity, recommendedMinShellVersion: "1.0.0", requiredMinShellVersion: "1.0.0",
        arm64MigrationEnabled: { darwin: false, win32: false }, revokedShellVersions: [] }, releases.privateKey, "primary"),
    },
  };
}

export async function fixture() {
  const pem = execFileSync("openssl", ["req", "-x509", "-nodes", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1",
    "-days", "1", "-keyout", "-", "-subj", "/CN=open-design.ai", "-addext", "subjectAltName=DNS:open-design.ai,DNS:policy.invalid"],
    { stdio: ["ignore", "pipe", "ignore"] });
  const cert = pem.subarray(pem.indexOf("-----BEGIN CERTIFICATE"));
  const pin = createHash("sha256").update(new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" })).digest("base64");
  const grant = policy();
  const state = { source: grant.source, next: "A", expired: -1, generates: 0, browsers: 0, serial: 0,
    download: Promise.withResolvers(), release: Promise.withResolvers() };
  const server = createServer({ cert, key: pem }, async (req, res) => {
    const [, id, serial] = req.headers.cookie?.match(/om_session=fixture-([AB])-(\d+)/) ?? [];
    res.setHeader("Cache-Control", "no-store");
    const json = value => res.setHeader("Content-Type", "application/json").end(JSON.stringify(value));
    if (req.url === "/jobs") return json(grant.data);
    if (req.url === "/studio/auth/desktop/exchange") {
      res.setHeader("Set-Cookie", "om_session=fixture-" + state.next + "-" + ++state.serial + "; Max-Age=3600; Secure; HttpOnly; Path=/studio");
      return json({ ok: true, user: { id: state.next }, workspaceId: "workspace" });
    }
    if (req.url === "/studio/auth/me") {
      if (!id || Number(serial) === state.expired) return res.writeHead(401).end();
      return json({ authenticated: true, user: { id }, activeWorkspaceId: "workspace" });
    }
    if (req.url === "/studio/export") {
      res.writeHead(200, { "Content-Disposition": "attachment; filename=risk.txt", "Content-Type": "application/octet-stream",
        "Content-Length": 32774 });
      res.write("x".repeat(32768));
      state.download.resolve();
      await state.release.promise;
      return res.end("second");
    }
    if (req.url === "/studio/motion-api/phase1/call") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const { action } = JSON.parse(raw).arguments;
      if (action === "generate") { state.generates++; return json({ id: "render" }); }
      return json({ job: { id: "render", modality: "image", state: "completed", libraryAssets: [{ assetId: "a", versionId: "b" }] } });
    }
    res.setHeader("X-OD-Desktop-Privilege", "studio-v1");
    res.setHeader("Content-Type", "text/html");
    const index = /^\/studio\/editor\/p(\d+)$/.exec(req.url)?.[1];
    const title = index ? "Project " + (Number(index) + 1) : req.url === "/studio/" ? "Home" : "Image generation";
    res.end(`<!doctype html><meta charset="utf-8"><style>
      body{margin:0;background:#f4f6fa;color:#1a2637;font:17px sans-serif}
      header{background:#182f48;color:white;padding:20px 32px}
      main{padding:20px 32px}h1{font-size:27px}label{display:block;margin:25px 0 10px}
      textarea{box-sizing:border-box;width:100%;height:180px;padding:16px;font:20px sans-serif;
        color:inherit;border:1px solid #8698ad;border-radius:8px;resize:none}
      a{display:inline-block;margin-top:18px;color:#164fa0}
    </style><body data-user="${id ?? "guest"}"><header>Studio · Local test fixture</header>
    <main><h1>${title}</h1><label for="draft">Message</label><textarea id="draft" autofocus></textarea>
    <a href="/studio/export">Export</a></main></body>`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const dest = "127.0.0.1:" + server.address().port;
  app.commandLine.appendSwitch("no-proxy-server");
  app.commandLine.appendSwitch("host-resolver-rules",
    "MAP open-design.ai:443 " + dest + ", MAP policy.invalid:443 " + dest + ", EXCLUDE 127.0.0.1, MAP * ~NOTFOUND");
  app.commandLine.appendSwitch("ignore-certificate-errors-spki-list", pin);
  shell.openExternal = async raw => {
    const start = new URL(raw);
    assert.equal(start.origin + start.pathname, studio + "auth/desktop/start");
    const target = new URL(start.searchParams.get("redirect_uri"));
    assert.equal(target.origin, "http://127.0.0.1:" + target.port);
    state.browsers++;
    target.searchParams.set("code", "test");
    target.searchParams.set("state", start.searchParams.get("state"));
    const response = await new Promise((resolve, reject) => {
      get(target, { headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } }, res => {
        res.resume();
        res.once("end", () => resolve(res.statusCode));
      }).once("error", reject);
    });
    assert.equal(response, 200);
  };
  return state;
}
