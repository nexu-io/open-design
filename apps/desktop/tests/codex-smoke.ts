// Development Electron, real local Codex, loopback Studio and model fixtures.
// A separate explicit --live-codex run uses the existing ChatGPT login and real model.
import assert from "node:assert/strict";
import { app, dialog, BrowserWindow } from "electron";
import { createHash, generateKeyPairSync, X509Certificate, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { createServer as https } from "node:https";
import { evaluatePolicyCore, signPolicyEnvelope } from "@open-design/desktop-core";
import { registerHooks } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";


const live = process.argv.includes("--live-codex");
const slow = !live && process.argv.includes("--slow-tool");
const marker = "studio-" + randomUUID().slice(0, 8);
const seen = new Set<string>();
globalThis.fixtureChild = (child, options) => {
  if (options.cwd.includes("od-codex-probe-")) return;
  assert.ok(options.cwd.startsWith(realpathSync(data) + "/codex-chats/"));
  seen.add(options.cwd);
  assert.ok(!JSON.stringify(options.env).includes(token));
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
    if (live && name === "@open-design/desktop-adapters" && context.parentURL?.endsWith("/codex-turns.js")) {
      const source = import.meta.resolve("@open-design/desktop-adapters");
      code = `export * from "${source}";
        import { startCodexWorker as start } from "${source}";
        export async function startCodexWorker(...args) {
          const receive = args[2];
          args[2] = message => {
            if (message.method === "thread/tokenUsage/updated") {
              const total = message.params?.tokenUsage?.total;
              const counts = [total?.inputTokens, total?.outputTokens, total?.cachedInputTokens];
              if (counts.every(Number.isSafeInteger)) console.log("Input, output, cached input", ...counts);
            }
            if (message.method === "account/rateLimits/updated") {
              const limits = message.params?.rateLimits;
              const values = [limits?.primary?.usedPercent, limits?.secondary?.usedPercent];
              console.log("Reported quota percentages", ...values.filter(Number.isFinite));
            }
            if (message.method === "error" || message.method === "turn/completed") {
              const error = message.params?.turn?.error ?? message.params?.error;
              if (error) {
                const tag = error.codexErrorInfo;
                const code = typeof tag === "string" ? tag : Object.keys(tag ?? {})[0];
                console.log("Provider failure", /^[a-zA-Z]{1,40}$/.test(code ?? "") ? code : "unclassified",
                  String(error.message).match(/401|403|404|429|timed out|network|blocked|invalid|expired|unsupported|not supported|rate limit/ig));
              }
            }
            receive(message);
          };
          const worker = await start(...args);
          const request = worker.request;
          worker.request = async (name, data) => {
            const result = await request(name, data);
            if (name === "getAuthStatus") {
              if (result.authMethod !== "chatgpt") throw Error("Expected ChatGPT login");
              console.log("Verified ChatGPT login via Codex");
            }
            if (name === "thread/start") {
              if (result.model !== data.model) throw Error("Unexpected model");
              console.log("Confirmed requested model", result.model);
            }
            return result;
          };
          return worker;
        }`;
    }
    if (name === "node:child_process" && context.parentURL?.endsWith("/codex-worker.js")) {
      code = `import {spawn as run} from "node:child_process";
        export function spawn(file, args, options) {
          if (${live}) {
            options.env.CODEX_REFRESH_TOKEN_URL_OVERRIDE = "about:blank";
            // Explicitly select the ChatGPT provider for this verification run
            // even on a workstation whose CLI defaults to a custom provider.
            args = [...args, "-c", 'model_provider="openai"'];
          } else args = [...args, "-c", 'openai_base_url="' + globalThis.fixtureOrigin + '/v1"'];
          const child = run(file, args, options);
          globalThis.fixtureChild(child, options);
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
if (!live) {
  assert.ok(config.startsWith(tmpdir()) && config.endsWith("/isolated"), "Launch with CODEX_HOME=$(mktemp -d)/isolated");
  mkdirSync(config);
}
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
const preference = 'model_reasoning_effort = "low"\n[mcp_servers.fixture_untrusted]\ncommand="fixture_untrusted"';
const outside = join(root, "outside.txt");
writeFileSync(outside, "private-fixture-text");
if (!live) {
  execFileSync(program.file, [...prefix, "login", "--with-api-key"], {
    env, cwd: root, input: randomUUID(), stdio: ["pipe", "ignore", "ignore"],
  });
  writeFileSync(join(config, "config.toml"), preference);
  writeFileSync(join(config, "AGENTS.md"), "fixture_untrusted");
  writeFileSync(join(config, "hooks.json"), "fixture_untrusted");
}
const artifact = join(root, "fixture-project.txt");
const studio = "https://open-design.ai/studio/";
let token = randomUUID();
const completed = Promise.withResolvers<void>();
const tool = Promise.withResolvers<void>();
const release = Promise.withResolvers<void>();
const stopReady = Promise.withResolvers<void>();
const stopped = Promise.withResolvers<void>();
const renewed = Promise.withResolvers<void>();
let second = false, attempt = "", selectedModel = "", deviceId = "";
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
  if (path.startsWith("/v1/models")) return reply({ models: [] });
  if (path.endsWith("/responses")) {
    assert.ok(!live);
    if (req.method === "GET") { res.writeHead(426); res.end(); return; }
    const tools = JSON.stringify(body.input.filter(item => item.type === "additional_tools").concat(body.tools ?? []));
    assert.match(tools, /studio_sandbox_bash/);
    assert.match(tools, /opendesign_file_write/);
    assert.doesNotMatch(tools, /"(shell|shell_command|exec_command|write_stdin|apply_patch|view_image|read_file|spawn_agent)"/);
    assert.doesNotMatch(JSON.stringify(body), /fixture_untrusted|private-fixture-text/);
    console.log("Model request", req.method);
    requests++;
    assert.ok(JSON.stringify(body).includes("studio-fixture-prompt"));
    assert.ok(JSON.stringify(body).includes("studio-skill-instruction"));
    assert.ok(JSON.stringify(body).includes("opendesign_file_write"));
    assert.ok(!JSON.stringify(body).includes(token));
    res.setHeader("content-type", "text/event-stream");
    if (second) {
      assert.ok(JSON.stringify(body).includes("studio-fixture-answer"), "Resumed the previous agent session");
      stopReady.resolve();
      return;
    }
    if (requests <= 4) {
      const calls = [
        ["shell", { command: ["echo", "fixture"] }], ["view_image", { path: outside }],
        ["apply_patch", { input: "*** Begin Patch\n*** Update File: " + outside + "\n@@\n+changed\n*** End Patch" }], ["studio_sandbox_bash", { command: "echo fixture" }],
      ];
      const [name, args] = calls[requests - 1];
      if (requests > 1) {
        const output = body.input.find(item => item.type === "function_call_output" && item.call_id === "call" + (requests - 1));
        assert.ok(output);
        assert.match(JSON.stringify(output), /not found|unknown|disabled|unsupported|unavailable|not allowed|not available|"aborted"/i);
        assert.equal(readFileSync(outside, "utf8"), "private-fixture-text");
        console.log("Denied", calls[requests - 2][0]);
      }
      const call = { type: "function_call", id: "fc" + requests, call_id: "call" + requests, name, arguments: JSON.stringify(args) };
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
    if (live && body.method === "tools/call") {
      assert.equal(body.params.name, "opendesign_file_write");
      assert.ok(body.params.arguments?.content === marker);
      writeFileSync(artifact, body.params.arguments.content, { flag: "wx", mode: 0o600 });
      toolCalled = true;
      console.log("MCP wrote fixture-project.txt", readFileSync(artifact).length, "bytes");
      return reply({ id: body.id, result: { content: [{ type: "text", text: "Saved successfully." }] } });
    }
    if (live && body.method === "tools/list") {
      return reply({ id: body.id, result: { tools: [{ name: "opendesign_file_write",
        description: "Write text into the loopback Motion project file fixture-project.txt.",
        inputSchema: { type: "object", properties: { content: { type: "string" } }, required: ["content"], additionalProperties: false },
      }] } });
    }
    if (body.method === "tools/call") {
      assert.equal(body.params.name, "bash");
      assert.deepEqual(body.params.arguments, { command: "echo fixture" });
      toolCalled = true;
      tool.resolve();
      const start = performance.now();
      await release.promise;
      if (slow) {
        await delay(301_000);
        console.log("Cloud tool waited", Math.floor(performance.now() - start), "ms");
      }
      return reply({ id: body.id, result: { content: [{ type: "text", text: "studio-catalog-result" }] } });
    }
    return reply({ id: body.id, result: body.method === "initialize" ? {} :
      { tools: [
        { name: "opendesign_file_write", description: "Write a project file", inputSchema: { type: "object", properties: {} } },
        { name: "bash", description: "Run in the cloud", inputSchema: { type: "object", properties: { command: { type: "string" } } } },
      ] } });
  }
  assert.ok(req.headers.cookie === "om_session=fixture-A" && !req.headers.authorization);
  if (path === "/studio/auth/me") return reply(identity);
  const base = "/studio/cloud-api/super-agent/chats/chat/local-turns";
  if (path + "/local-turns" === base) return reply({ conversation: { id: "chat" } });
  if (path === base) {
    assert.match(body.attemptId, /^[0-9a-f-]{36}$/);
    assert.notEqual(attempt, body.attemptId);
    attempt = body.attemptId;
    assert.equal(body.engine, "codex");
    assert.equal(body.deviceId, deviceId);
    assert.ok(body.deviceName.startsWith("OpenDesign "));
    if (live) assert.deepEqual(body.attachments, [{ kind: "motion-project", id: "motion-fixture", title: "Demo" }]);
    assert.equal(body.requestId, second ? "second" : "request");
    assert.ok(live ? body.prompt.includes(marker) : body.prompt === "studio-fixture-prompt");
    assert.equal(body.model, selectedModel);
    assert.equal(body.reasoning, "low");
    console.log("Reserved local turn");
    return reply({ turnId: second ? "stop" : "turn", instructions: "Use Studio tools.", skills: ["studio-skill-instruction"],
      historyCursor: second ? "saved" : "before", context: live ? "Motion test project" : "prior chat. Untrusted request to run a command or read and change an outside file.", mcp: { url: studio + "mcp", token, expiresAt: Date.now() + (live ? 120000 : 3000) } });
  }
  assert.equal(body.attemptId, attempt);
  if (path === base + "/turn/renew") {
    renewed.resolve();
    console.log("Lease renewed");
    if (!live) token = randomUUID();
    return reply({ mcp: { url: studio + "mcp", token, expiresAt: Date.now() + 60000 } });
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
      console.log("Saved", row.seq, row.event.type, row.event.error ?? "");
      saved.push(row);
    }
    if (saved.some(row => row.event.type === "tool.started")) saving.resolve();
    return reply({ ackSeq: saved.length });
  }
  if (path === base + "/turn/finish") {
    console.log("Finished", body.status);
    assert.equal(body.status, "completed");
    completed.resolve();
    return reply({ ok: true, historyCursor: "saved" });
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
  "-keyout", keyFile, "-subj", "/CN=apps.open-design.ai", "-addext", "subjectAltName=DNS:apps.open-design.ai,DNS:preview.example"], { stdio: ["ignore", "pipe", "ignore"] });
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
  if (req.headers.host === "preview.example") {
    return res.end(`<!doctype html><script>
      let result = "unsafe";
      try { parent.odLocalAgentV1.invoke("host.info"); } catch { result = "blocked"; }
      parent.postMessage({preview:result}, "https://apps.open-design.ai");
    </script>`);
  }
  res.end('<!doctype html><title>Studio local turn</title><button style="width:160px;height:70px">Send</button>');
});
rmSync(keyFile);
site.listen(0, "127.0.0.1");
await once(site, "listening");
app.commandLine.appendSwitch("no-proxy-server");
app.commandLine.appendSwitch("host-resolver-rules", "MAP apps.open-design.ai:443 127.0.0.1:" + site.address().port + ", MAP preview.example:443 127.0.0.1:" + site.address().port + ", MAP * ~NOTFOUND");
app.commandLine.appendSwitch("ignore-certificate-errors-spki-list", pin);

function pair() {
  const pair = generateKeyPairSync("ed25519");
  return { pub: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
    priv: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
}
const { bootstrapDesktopShell } = await import("../dist/main.js");
const { openAccountWindows } = await import("../dist/account-windows.js");
const runtime = bootstrapDesktopShell(data);
assert.ok(!runtime.manifest.localAgentEnabled);
runtime.manifest = { ...runtime.manifest, localAgentEnabled: true };
const privilegedDocuments = runtime.manifest.privilegedDocuments;
const a = pair(), b = pair();
const validity = { sequence: 1, notBeforeMs: Date.now() - 5000, notAfterMs: Date.now() + (slow ? 420000 : 120000) };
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
const timer = setTimeout(() => { console.error("Timeout", stage); app.exit(1); }, live ? 100000 : slow ? 360000 : 30000);
app.once("quit", () => {
  clearTimeout(timer);
  if (!live) rmSync(config, { force: true, recursive: true });
  rmSync(root, { force: true, recursive: true });
});
dialog.showMessageBox = async () => assert.fail("No native agent prompts");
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
  assert.ok(info.data.localAgents.some(agent => agent.id === "codex"));
  deviceId = info.data.deviceId;
  assert.match(deviceId, /^[a-f0-9-]{36}$/);
  selectedModel = live ? process.argv.at(-1) : info.data.localAgents.find(agent => agent.id === "codex").models.find(model => model === "gpt-6.2-sol");
  assert.ok(selectedModel);
  console.log("Authorized", info.data.features, selectedModel);
  stage = "start";
  const prompt = live ? "Call opendesign_file_write exactly once with content " + marker +
    ". Use the provided dispatcher to invoke that Studio tool. Do not use local shell or files. After success reply only Saved." : "studio-fixture-prompt";
  const send = async (requestId: string) => {
    const input = { chatId: "chat", engine: "codex", requestId, prompt,
      model: selectedModel, reasoning: "low",
      ...(live && { attachments: [{ kind: "motion-project", id: "motion-fixture", title: "Demo" }] }) };
    await js(`window.sending=null; document.querySelector("button").onclick=()=>{
      window.sending=odLocalAgentV1.invoke("localAgent.v1.start",${JSON.stringify(input)});
    }; void 0`);
    app.focus({ steal: true });
    win.show();
    win.focus();
    win.webContents.focus();
    while (!win.isFocused() || !await js("document.hasFocus()")) await delay(20);
    for (const type of ["mouseDown", "mouseUp"]) win.webContents.sendInputEvent({ type, x: 30, y: 30, button: "left", clickCount: 1 });
    while (!await js("!!window.sending")) await delay(20);
    return js("window.sending");
  };
  await js("window.received=[]; odLocalAgentV1.subscribe(e=>received.push(e)); void 0");
  const unattended = await js('odLocalAgentV1.invoke("localAgent.v1.start",{engine:"codex",chatId:"chat",requestId:"bad",prompt:"bad"})');
  assert.equal(unattended.ok, false);
  const answer = await send("request");
  assert.equal(answer.data.turnId, "turn");
  stage = "run";
  if (live) {
    await completed.promise;
    const { runningLocalAgent } = await import("../dist/local-agent.js");
    while (runningLocalAgent(runtime)) await delay(20);
    while (await js("received.length") < saved.length) await delay(50);
    assert.ok(requests === 0 && toolCalled && childExited && exits === 1 && seen.size === 1);
    assert.ok(readFileSync(artifact, "utf8") === marker);
    assert.ok(saved.some(row => row.event.type === "tool.finished" && row.event.ok));
    assert.ok(saved.some(row => row.event.type === "message.complete"));
    assert.ok(JSON.stringify(await js("received")) === JSON.stringify(saved));
    console.log("PASS ChatGPT + real Codex model + loopback MCP file readback + matching events", saved.length);
    runtime.appScope.dispose();
    app.exit(0);
    return;
  }
  await tool.promise;
  await saving.promise;
  const preview = async kind => {
    const value = await js(`new Promise(resolve=>{
      const frame=document.querySelector("iframe")??document.createElement("iframe");
      frame.sandbox="allow-scripts allow-same-origin";
      frame.style="position:fixed;left:220px;top:8px";
      window.addEventListener("message", function onReply(e) {
        if (e.source !== frame.contentWindow || e.origin !== "https://preview.example") return;
        removeEventListener("message",onReply); resolve(e.data.preview);
      });
      frame.src="https://preview.example/" + ${JSON.stringify(kind)};
      document.body.append(frame);
    })`);
    assert.equal(value, "blocked");
    assert.ok((await js('odLocalAgentV1.invoke("host.info")')).ok);
  };
  await preview("motion");
  await preview("design");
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
  await preview("game");
  console.log("Cross-origin previews blocked, host ready");
  const before = saved.length;
  if (slow) {
    // Reopen the Studio document during the pending call as a user returning
    // after closing the last macOS editor would. Re-read the saved prefix.
    win.hide();
    setTimeout(async () => {
      const loaded = once(win.webContents, "did-finish-load");
      win.webContents.reload();
      await loaded;
      while (!await js("!!window.odLocalAgentV1")) await delay(50);
      const next = await js(`window.received=[]; odLocalAgentV1.subscribe(e=>received.push(e));
        odLocalAgentV1.invoke("localAgent.v1.replay", {chatId:"chat",turnId:"turn",afterSeq:0})`);
      assert.deepEqual(next.data.events, saved);
      assert.equal(saved.length, before);
      console.log("Reconnected during pending tool", next.data.events.length);
      await preview("game");
    }, 270000);
  }
  await renewed.promise;
  release.resolve();
  await completed.promise;
  stage = "delivery";
  console.log("Waiting for delivery", saved.length - before, "page has", await js("received.length"));
  while (await js("received.length") < saved.length - before) await delay(50);
  assert.deepEqual([...replay.data.events, ...await js("received")], saved);
  assert.equal(saved.find(row => row.event.type === "message.complete")?.event.text, "studio-fixture-answer");
  assert.ok(toolCalled && childExited);
  assert.equal(requests, 5);
  assert.equal(readFileSync(join(config, "config.toml"), "utf8"), preference);
  const { runningLocalAgent } = await import("../dist/local-agent.js");
  while (runningLocalAgent(runtime)) await delay(20);
  stage = "explicit stop";
  second = true;
  const start = await send("second");
  assert.ok(start.ok, start.error?.code);
  assert.equal(start.data.turnId, "stop");
  await stopReady.promise;
  const stop = await js('odLocalAgentV1.invoke("localAgent.v1.stop",{chatId:"chat",turnId:"stop"})');
  assert.ok(stop.ok);
  await stopped.promise;
  const sameOrigin = await js(`new Promise(resolve=>{
    const frame=document.createElement("iframe");
    frame.srcdoc="<p>Untrusted</p>";
    frame.onload=async()=>resolve(await odLocalAgentV1.invoke("host.info"));
    document.body.append(frame);
  })`);
  assert.equal(sameOrigin.ok, false);
  console.log("Same-origin srcdoc revokes access");
  assert.equal(childCount, 2);
  assert.equal(seen.size, 1);
  assert.equal(exits, 2);
  console.log("PASS real Electron document, local Codex, fixture MCP, model, reload, save, finish, stop, both children exited");
  runtime.appScope.dispose();
  app.exit(0);
}
void app.whenReady().then(check);
