// Development Electron, real local Codex, loopback Studio and model fixtures.
// All substitutions live outside dist. Never open the host's Codex profile.
import assert from "node:assert/strict";
import { app, dialog, BrowserWindow } from "electron";
import { createHash, generateKeyPairSync, X509Certificate, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { createServer as https } from "node:https";
import { evaluatePolicyCore, signPolicyEnvelope } from "@open-design/desktop-core";
import { registerHooks } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";


globalThis.fixtureChild = child => {
  childCount++;
  child.once("exit", () => { childExited = true; exits++; });
};
registerHooks({
  resolve(name, context, next) {
    let code;
    if (name === "node:https" && context.parentURL?.endsWith("/local-http.js")) {
      code = `import {request as send} from "node:http";
        export function request(url, options) {
          if (!url.startsWith("https://open-design.ai/studio/")) throw Error("Unexpected origin");
          return send(url.replace("https://open-design.ai", globalThis.fixtureOrigin), options);
        }`;
    }
    if (name === "node:child_process" && context.parentURL?.endsWith("/codex-worker.js")) {
      code = `import {spawn as run} from "node:child_process";
        export function spawn(file, args, options) {
          const child = run(file, [...args, "-c", 'openai_base_url="' + globalThis.fixtureOrigin + '/v1"'], options);
          globalThis.fixtureChild(child);
          return child;
        }`;
    }
    if (code) return { url: "data:text/javascript," + encodeURIComponent(code), shortCircuit: true };
    return next(name, context);
  },
});
const { deriveAccountKey, findAgent, agentPaths } = await import("@open-design/desktop-adapters");
const root = mkdtempSync(join(tmpdir(), "desktop-codex-smoke-"));
app.setPath("userData", root);
app.commandLine.appendSwitch("lang", "en-US");
const config = dirname(agentPaths().codex);
assert.ok(config.startsWith(tmpdir()) && config.endsWith("/isolated"), "Launch with CODEX_HOME=$(mktemp -d)/isolated");
mkdirSync(config);
const data = join(root, "unified-v1");
mkdirSync(data);
writeFileSync(join(data, "studio-profiles.json"), JSON.stringify({
  minReaderVersion: 1, writerVersion: 1, data: { guest: randomUUID(), owner: deriveAccountKey("A"), active: "A" },
}));
const program = await findAgent("codex", homedir());
assert.ok(program);
const prefix = program.script ? [program.script] : [];
const env = { HOME: root, CODEX_HOME: config, PATH: "/usr/bin:/bin" };
const version = execFileSync(program.file, [...prefix, "--version"], { env, cwd: root, encoding: "utf8" });
console.log("Found", version.trim());
execFileSync(program.file, [...prefix, "login", "--with-api-key"], {
  env, cwd: root, input: randomUUID(), stdio: ["pipe", "ignore", "ignore"],
});
const poison = "this is invalid TOML";
writeFileSync(join(config, "config.toml"), poison);
const studio = "https://open-design.ai/studio/";
const token = randomUUID();
const completed = Promise.withResolvers<void>();
const tool = Promise.withResolvers<void>();
const release = Promise.withResolvers<void>();
const stopReady = Promise.withResolvers<void>();
const stopped = Promise.withResolvers<void>();
const renewed = Promise.withResolvers<void>();
let second = false;
let childCount = 0;
let exits = 0;
const saving = Promise.withResolvers<void>();
const saved = [];
let requests = 0, childExited = false, toolCalled = false;
const identity = { authenticated: true, user: { id: "A" }, activeWorkspaceId: "w" };
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
  const path = req.url.split("?")[0];
  const reply = value => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(value)); };
  const frame = (event, value) => res.write("event: " + event + "\r\ndata: " + JSON.stringify(value) + "\r\n\r\n");
  if (path.endsWith("/responses")) {
    if (req.method === "GET") { res.writeHead(426); res.end(); return; }
    console.log("Model request", req.method);
    requests++;
    assert.ok(JSON.stringify(body).includes("studio-fixture-prompt"));
    assert.ok(JSON.stringify(body).includes("studio-skill-instruction"));
    assert.ok(JSON.stringify(body).includes("opendesign_catalog"));
    assert.ok(!JSON.stringify(body).includes(token));
    res.setHeader("content-type", "text/event-stream");
    if (second) {
      stopReady.resolve();
      return;
    }
    if (requests === 1) {
      const call = { type: "function_call", id: "fc1", call_id: "call1", name: "opendesign_catalog", arguments: "{}" };
      frame("response.created", { type: "response.created", response: { id: "r0", status: "in_progress" } });
      frame("response.output_item.done", { type: "response.output_item.done", output_index: 0, item: call });
      frame("response.completed", { type: "response.completed", response: { id: "r0", status: "completed", output: [call] } });
      return res.end();
    }
    assert.ok(JSON.stringify(body).includes("studio-catalog-result"));
    const item = { type: "message", role: "assistant", id: "m1", status: "completed",
      content: [{ type: "output_text", text: "studio-fixture-answer", annotations: [] }] };
    for (const event of [
      { type: "response.created", response: { id: "r1", status: "in_progress" } },
      { type: "response.output_item.added", output_index: 0, item: { ...item, content: [] } },
      { type: "response.output_text.delta", item_id: "m1", output_index: 0, content_index: 0, delta: "studio-fixture-answer" },
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response: { id: "r1", status: "completed", output: [item] } },
    ]) frame(event.type, event);
    res.end();
    return;
  }
  if (path === "/studio/mcp") {
    assert.ok(req.headers.authorization === "Bearer " + token && !req.headers.cookie);
    console.log("MCP", body.method);
    if (body.method === "notifications/initialized") return res.writeHead(202).end();
    if (body.method === "tools/call") {
      assert.equal(body.params.name, "opendesign_catalog");
      toolCalled = true;
      tool.resolve();
      await release.promise;
      return reply({ id: body.id, result: { content: [{ type: "text", text: "studio-catalog-result" }] } });
    }
    return reply({ id: body.id, result: body.method === "initialize" ? {} :
      { tools: [{ name: "opendesign_catalog", description: "Studio skills", inputSchema: { type: "object", properties: {} } }] } });
  }
  assert.ok(req.headers.cookie === "om_session=fixture-A" && !req.headers.authorization);
  if (path === "/studio/auth/me") return reply(identity);
  const base = "/studio/cloud-api/super-agent/chats/chat/local-turns";
  if (path === base) {
    assert.deepEqual(body, { engine: "codex", requestId: second ? "second" : "request" });
    console.log("Reserved local turn");
    return reply({ turnId: second ? "stop" : "turn", instructions: "Use Studio tools.", skills: ["studio-skill-instruction"],
      context: "prior chat", mcp: { url: studio + "mcp", token, expiresAt: Date.now() + 3000 } });
  }
  if (path === base + "/turn/renew") {
    renewed.resolve();
    console.log("Lease renewed");
    return reply({ mcp: { url: studio + "mcp", token: randomUUID(), expiresAt: Date.now() + 60000 } });
  }
  if (path === base + "/stop/events") return reply({ ackSeq: body.events.at(-1).seq });
  if (path === base + "/stop/finish") {
    assert.equal(body.status, "stopped");
    stopped.resolve();
    return reply({ ok: true });
  }
  if (path === base + "/turn/events") {
    for (const row of body.events) {
      assert.equal(row.seq, saved.length + 1);
      assert.ok(!JSON.stringify(row).includes(token));
      console.log("Saved", row.seq, row.event.type);
      saved.push(row);
    }
    saving.resolve();
    return reply({ ackSeq: saved.length });
  }
  if (path === base + "/turn/finish") {
    console.log("Finished", body.status);
    assert.equal(body.status, "completed");
    completed.resolve();
    return reply({ ok: true });
  }
  assert.fail("Unexpected route");
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
globalThis.fixtureOrigin = "http://127.0.0.1:" + server.address().port;

// Like jobs-smoke, pin only the disposable loopback certificate. Use the
// actual policy evaluator and actual document response evidence.
const keyFile = join(root, "fixture.pem");
const pem = execFileSync("openssl", ["req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1",
  "-keyout", keyFile, "-subj", "/CN=apps.open-design.ai", "-addext", "subjectAltName=DNS:apps.open-design.ai"], { stdio: ["ignore", "pipe", "ignore"] });
const cert = pem.subarray(pem.indexOf("-----BEGIN CERTIFICATE"));
const pin = createHash("sha256").update(new X509Certificate(cert).publicKey
  .export({ type: "spki", format: "der" })).digest("base64");
const site = https({ cert, key: readFileSync(keyFile) }, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.url === "/auth/me") {
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify(identity));
  }
  res.setHeader("Content-Type", "text/html");
  res.setHeader("X-OD-Desktop-Privilege", "studio-v1");
  res.end("<!doctype html><title>Studio local turn</title><p>Studio</p>");
});
rmSync(keyFile);
site.listen(0, "127.0.0.1");
await once(site, "listening");
app.commandLine.appendSwitch("no-proxy-server");
app.commandLine.appendSwitch("host-resolver-rules", "MAP apps.open-design.ai:443 127.0.0.1:" + site.address().port + ", MAP * ~NOTFOUND");
app.commandLine.appendSwitch("ignore-certificate-errors-spki-list", pin);

function pair() {
  const pair = generateKeyPairSync("ed25519");
  return { pub: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
    priv: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
}
const { bootstrapDesktopShell } = await import("../dist/main.js");
const { openAccountWindows } = await import("../dist/account-windows.js");
const runtime = bootstrapDesktopShell(data);
const privilegedDocuments = runtime.manifest.privilegedDocuments;
const a = pair(), b = pair();
const validity = { sequence: 1, notBeforeMs: Date.now() - 5000, notAfterMs: Date.now() + 120000 };
runtime.policy = evaluatePolicyCore({
  builtInDefaults: { privilegedDocuments, minBundledConfigSequence: 1, minBundledReleasesSequence: 1, defaultShellVersion: "1.0.0" },
  wallClockMs: Date.now(),
  trustAnchors: { primaryRootPublicKeyPem: a.pub, recoveryRootPublicKeyPem: pair().pub },
  releaseTrustAnchors: { primaryRootPublicKeyPem: b.pub, recoveryRootPublicKeyPem: pair().pub },
  signedConfig: signPolicyEnvelope({ ...validity, privilegedDocuments, disableHardwareAcceleration: false }, a.priv, "primary"),
  signedReleases: signPolicyEnvelope({ ...validity, recommendedMinShellVersion: "1.0.0", requiredMinShellVersion: "1.0.0",
    arm64MigrationEnabled: { darwin: false, win32: false }, revokedShellVersions: [] }, b.priv, "primary"),
});
assert.equal(runtime.policy.source, "verified-envelopes");
let stage = "window";
process.on("unhandledRejection", error => {
  console.error("Fixture rejected", stage, error?.stack?.split("\n").find(line => line.includes("codex-smoke")));
  app.exit(1);
});
const timer = setTimeout(() => { console.error("Timeout", stage); app.exit(1); }, 30000);
app.once("quit", () => {
  clearTimeout(timer);
  rmSync(config, { force: true, recursive: true });
  rmSync(root, { force: true, recursive: true });
});
dialog.showMessageBox = async (_, options) => {
  console.log("Native consent");
  assert.equal(options.defaultId, 0);
  return { response: 1 };
};
async function check() {
  const opened = Promise.withResolvers();
  await openAccountWindows(data, runtime, profile => {
    const win = new BrowserWindow({ show: false, webPreferences: { session: profile,
      sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const open = async () => {
      await profile.cookies.set({ url: studio, name: "om_session", value: "fixture-A", httpOnly: true, secure: true, path: "/studio" });
      await win.loadURL("https://apps.open-design.ai/agent");
      opened.resolve(win);
    };
    return { win, open };
  });
  const win = await opened.promise;
  app.focus({ steal: true });
  win.focus();
  const js = code => win.webContents.executeJavaScript(code);
  stage = "document authorization";
  while (!await js("!!window.odLocalAgentV1") || !win.isFocused()) await delay(50);
  const info = await js('odLocalAgentV1.invoke("host.info")');
  assert.ok(info.ok && info.data.features.includes("localAgent.v1"));
  console.log("Authorized", info.data.features);
  stage = "start";
  const answer = await js(`window.received=[]; odLocalAgentV1.subscribe(e=>received.push(e));
    odLocalAgentV1.invoke("localAgent.v1.start",{chatId:"chat",requestId:"request",prompt:"studio-fixture-prompt",model:"gpt-5.4"})`);
  assert.equal(answer.data.turnId, "turn");
  stage = "run";
  await tool.promise;
  await saving.promise;
  stage = "reload";
  const { exportDiagnosticBundle } = await import("@open-design/desktop-adapters");
  const zip = join(data, "diagnostics.zip");
  await exportDiagnosticBundle(zip, runtime.getState(), runtime.shellStore);
  assert.ok(!readFileSync(zip).includes(token));
  const loaded = once(win.webContents, "did-finish-load");
  win.webContents.reload();
  await loaded;
  while (!await js("!!window.odLocalAgentV1")) await delay(50);
  const replay = await js(`window.received=[]; odLocalAgentV1.subscribe(e=>received.push(e));
    odLocalAgentV1.invoke("localAgent.v1.replay", {chatId:"chat",turnId:"turn",afterSeq:0})`);
  assert.deepEqual(replay.data.events, saved);
  console.log("Reload replay", replay.data.events.length);
  const before = saved.length;
  await renewed.promise;
  release.resolve();
  await completed.promise;
  stage = "delivery";
  while (await js("received.length") < saved.length - before) await delay(50);
  assert.deepEqual([...replay.data.events, ...await js("received")], saved);
  assert.equal(saved.find(row => row.event.type === "message.complete")?.event.text, "studio-fixture-answer");
  assert.ok(toolCalled && childExited);
  assert.equal(requests, 2);
  assert.equal(readFileSync(join(config, "config.toml"), "utf8"), poison);
  stage = "explicit stop";
  second = true;
  const start = await js(`odLocalAgentV1.invoke("localAgent.v1.start", {
    chatId:"chat",requestId:"second",prompt:"studio-fixture-prompt",model:"gpt-5.4"})`);
  assert.equal(start.data.turnId, "stop");
  await stopReady.promise;
  const stop = await js('odLocalAgentV1.invoke("localAgent.v1.stop",{chatId:"chat",turnId:"stop"})');
  assert.ok(stop.ok);
  await stopped.promise;
  assert.equal(childCount, 2);
  assert.equal(exits, 2);
  console.log("PASS real Electron document, local Codex, fixture MCP, model, reload, save, finish, stop, both children exited");
  runtime.appScope.dispose();
  app.exit(0);
}
void app.whenReady().then(check);
