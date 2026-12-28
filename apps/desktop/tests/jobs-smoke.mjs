// Run in Electron with an empty temporary directory as the last argument.
// Only a loopback HTTPS server, ephemeral in-memory fixture keys and simulated
// native UI. Chromium supplies real loader IDs, frames and isolated worlds.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:https";
import { once } from "node:events";
import { X509Certificate, createHash, generateKeyPairSync } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow, Notification, powerMonitor, session } from "electron";
import { signPolicyEnvelope } from "@open-design/desktop-core";
import { bootstrapDesktopShell } from "../dist/main.js";
import { attachQuit } from "../dist/quit.js";
import { reportSourceFromPins } from "../dist/job-source.js";
import { desktopJobs } from "../dist/desktop-jobs.js";
import { nativeProgress } from "../dist/job-feedback.js";
import { preferencesMenu, taskNotificationsEnabled } from "../dist/preferences.js";

function keys() {
  const pair = generateKeyPairSync("ed25519");
  return {
    pub: pair.publicKey.export({ type: "spki", format: "pem" }).toString(),
    priv: pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}
const [config, releases, recovery, fallback] = [keys(), keys(), keys(), keys()];
const url = "https://open-design.ai/studio/create/text-to-image";
const design = "https://open-design.ai/studio/design/image-edit";
const create = "https://open-design.ai/studio/create/image-edit";
const cinema = "https://open-design.ai/studio/cinema/image-to-video";
const reportDocuments = [url, design, create, cinema];
const endpoint = "https://policy.invalid/jobs";
const root = process.argv.at(-1);
assert.ok(root && root !== import.meta.filename);
mkdirSync(join(root, "profile"));
app.setPath("userData", join(root, "profile"));
app.getLoginItemSettings = () => ({ status: "not-registered" });
const pinned = reportSourceFromPins({
  config: { primaryRootPublicKeyPem: config.pub, recoveryRootPublicKeyPem: recovery.pub },
  releases: { primaryRootPublicKeyPem: releases.pub, recoveryRootPublicKeyPem: fallback.pub },
  allowPublicStudio: true, minBundledConfigSequence: 1, minBundledReleasesSequence: 1,
}, "1.0.0");
assert.ok(pinned);
const source = { ...pinned, endpoint };
const validity = { sequence: 1, notBeforeMs: Date.now() - 5000, notAfterMs: Date.now() + 120000 };
const pair = {
  signedConfig: signPolicyEnvelope({ ...validity, privilegedDocuments: [], reportDocuments,
    disableHardwareAcceleration: false }, config.priv, "primary"),
  signedReleases: signPolicyEnvelope({ ...validity, recommendedMinShellVersion: "1.0.0",
    requiredMinShellVersion: "1.0.0", arm64MigrationEnabled: { darwin: false, win32: false },
    revokedShellVersions: [] }, releases.priv, "primary"),
};
// As in clipboard-smoke, pin just the loopback fixture and deny other hosts.
const pem = execFileSync("openssl", ["req", "-x509", "-nodes", "-newkey", "rsa:2048",
  "-days", "1", "-keyout", "-", "-subj", "/CN=open-design.ai",
  "-addext", "subjectAltName=DNS:open-design.ai,DNS:policy.invalid"], { stdio: ["ignore", "pipe", "ignore"] });
const cert = pem.subarray(pem.indexOf("-----BEGIN CERTIFICATE"));
const pin = createHash("sha256").update(new X509Certificate(cert).publicKey
  .export({ type: "spki", format: "der" })).digest("base64");
const bars = [], notes = [], requests = [];
let marked = false, withdrawn = false, focused = false, clicks = 0, worker = false, otherUser = false;
let activeWorkspaceId = "workspace", slowIdentity = false, identityUnavailable = false, identityChecks = 0;
const job = { id: "render", modality: "image", state: "completed", updatedAt: 3, libraryAssets: [{ assetId: "a", versionId: "b" }] };
const server = createServer({ cert, key: pem }, async (request, response) => {
  response.setHeader("Cache-Control", "no-store");
  if (request.url === "/studio/" || reportDocuments.some(doc => new URL(doc).pathname === request.url)) {
    response.setHeader("Content-Type", "text/html");
    if (marked) response.setHeader("X-OD-Desktop-Privilege", "studio-v1");
    return response.end('<!doctype html><title>Studio</title><script>window.returns=0;addEventListener("od-jobs-v1-reconcile",()=>returns++)</script>');
  }
  response.setHeader("Content-Type", "application/json");
  if (request.url === "/studio/motion-api/phase1/call" && request.method === "POST") {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    let action;
    try {
      action = JSON.parse(raw)?.arguments?.action;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      action = "malformed";
    }
    requests.push(action);
    if (action === "generate") return response.end(JSON.stringify({ id: "library" }));
    if (action === "status") return response.end(JSON.stringify({ job: { ...job, id: "library" } }));
    return response.end(JSON.stringify({ jobs: [job, { ...job, id: "unversioned", updatedAt: undefined }] }));
  }
  if (request.url === "/studio/fixture-switch" && request.method === "POST") {
    activeWorkspaceId = "changed";
    return response.end("{}");
  }
  if (request.url === "/studio/auth/me") {
    identityChecks++;
    if (identityUnavailable) return response.writeHead(503).end();
    if (slowIdentity) await delay(120);
  }
  if (request.url === "/studio/auth/me") return response.end(JSON.stringify({
    authenticated: true, user: { id: otherUser ? "other" : "account" }, activeWorkspaceId,
  }));
  if (request.url === "/jobs") return response.end(JSON.stringify(withdrawn ? {} : pair));
  response.writeHead(404).end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const dest = "127.0.0.1:" + server.address().port;
app.commandLine.appendSwitch("no-proxy-server");
app.commandLine.appendSwitch("host-resolver-rules",
  "MAP open-design.ai:443 " + dest + ", MAP policy.invalid:443 " + dest + ", MAP * ~NOTFOUND");
app.commandLine.appendSwitch("ignore-certificate-errors-spki-list", pin);
app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(root);
  const profile = session.fromPartition("jobs");
  const win = new BrowserWindow({ show: false, webPreferences: { session: profile, sandbox: true,
    contextIsolation: true, nodeIntegration: false } });
  const view = win.webContents;
  const js = code => view.executeJavaScript(code);
  const isolated = view.executeJavaScriptInIsolatedWorld.bind(view);
  let embeddedId = false;
  view.executeJavaScriptInIsolatedWorld = (world, scripts, ...rest) => {
    if (scripts.some(script => script.code.includes("opengame/image/render"))) embeddedId = true;
    return isolated(world, scripts, ...rest);
  };
  view.debugger.on("message", (_, method, data) => {
    if (method === "Network.responseReceived" && worker) data.response.fromServiceWorker = true;
  });
  win.setProgressBar = n => bars.push(n);
  win.isFocused = () => focused;
  win.focus = () => { clicks++; };
  Notification.isSupported = () => true;
  Notification.prototype.show = function () { notes.push(this); };
  Notification.prototype.close = function () {};
  const effects = runtime.dispatch({ type: "ACCOUNT_SWITCH", targetAccountId: "account", monotonicNowMs: 1 });
  await runtime.runAccountEffect(effects.find(e => e.type === "HYDRATE_ACCOUNT"));
  assert.equal(desktopJobs(runtime), undefined);
  assert.equal(taskNotificationsEnabled(), false);
  const menu = preferencesMenu(win, false, false, undefined, true).submenu;
  const toggle = menu.items.find(item => item.label === "Notify when tasks finish");
  toggle.click();
  assert.equal(taskNotificationsEnabled(), true);
  const bar = nativeProgress(win);
  const jobs = desktopJobs(runtime, source);
  const switchStart = jobs.attach(win, bar);
  const group = { editors: new Map(), closingOne: false, switching: false };
  function bind(editor) {
    const downloads = { directCount: 0, saveCount: 0, children: new Set(), disposeFeedback() {} };
    group.editors.set(editor, downloads);
    editor.once("closed", () => group.editors.delete(editor));
    return attachQuit(editor, runtime, downloads, undefined, group);
  }
  bind(win);
  await win.loadURL(url);
  await delay(120);
  assert.equal(await js("typeof window.odJobsV1"), "undefined");
  marked = true;
  worker = true;
  await win.loadURL(url);
  await delay(120);
  assert.equal(await js("typeof window.odJobsV1"), "undefined");
  worker = false;
  otherUser = true;
  await win.loadURL(url);
  await delay(120);
  assert.equal(await js("typeof window.odJobsV1"), "undefined");
  otherUser = false;
  console.log("PASS no grant for unmarked HTML, service-worker provenance, or another identity");
  async function load(full = true, page = url) {
    if (full) await win.loadURL(page);
    else await js("history.pushState({}, '', '/studio/create/text-to-image?from=home')");
    await ready();
  }
  async function ready() {
    await js(`new Promise(resolve => {
      if (window.odJobsV1) return resolve(true);
      window.addEventListener("od-jobs-v1-ready", () => resolve(true), { once:true });
      setTimeout(() => resolve(false), 2000);
    })`).then(value => assert.equal(value, true, "missing authorized report method"));
    assert.deepEqual(await js("Object.keys(window.odJobsV1)"), ["report"]);
  }
  await win.loadURL("https://open-design.ai/studio/");
  assert.equal(await js("typeof window.odJobsV1"), "undefined");
  await load(false);
  await js("window.stale = odJobsV1.report; void 0");
  assert.ok((await js("stale({jobId:'opengame/image/spa',state:'RUNNING',seq:0,progress:0.2})")).ok);
  assert.equal(bars.at(-1), 0.2);
  await js("history.pushState({}, '', '/studio/assets')");
  await delay(100);
  assert.equal(bars.at(-1), -1);
  assert.equal((await js("stale({jobId:'opengame/image/spa',state:'RUNNING',seq:1})")).ok, false);
  await load(false);
  assert.equal((await js("stale({jobId:'opengame/image/spa',state:'RUNNING',seq:2})")).ok, false);
  console.log("PASS home denied, same-loader creation allowed, assets cleared, return reopened, stale handle denied");
  const send = (seq, state, progress, id = "image/render") =>
    js('window.odJobsV1?.report(' + JSON.stringify({ jobId: "opengame/" + id, state, seq, progress }) + ') ?? {ok:false}');
  for (const invalid of ["1n", "(() => { const cycle = {}; cycle.self = cycle; return cycle; })()"]) {
    assert.deepEqual(await js("odJobsV1.report(" + invalid + ")"), { ok: false, error: { retryable: false } });
  }
  const update = seq => send(seq, "RUNNING", 0.3, "video/rate");
  assert.ok((await update(0)).ok);
  assert.ok((await update(1)).ok);
  assert.deepEqual(await update(2), { ok: false, error: { retryable: true } });
  await delay(1050);
  assert.ok((await update(2)).ok);
  assert.deepEqual(await update(2), { ok: false, error: { retryable: false } });
  assert.ok((await send(3, "CANCELLED", undefined, "video/rate")).ok);
  console.log("PASS temporary job throttle retryable, identical update accepted after one second and replay refused");
  for (const [method, outside] of [
    ["pushState", "/pricing"], ["replaceState", "/studio/auth/login#sign-in"],
    ["pushState", "/studio-preview/#return"], ["replaceState", "/pricing#details"],
  ]) {
    assert.ok((await send(0, "RUNNING", 0.2, "video/depart")).ok);
    await js(`window.departed = odJobsV1;
      window.reopened = 0;
      addEventListener("od-jobs-v1-ready", () => reopened++);
      history.${method}({}, "", ${JSON.stringify(outside)});
      history.${method}({}, "", "/studio/create/text-to-image")`);
    await delay(250);
    assert.equal(bars.at(-1), -1);
    assert.equal(await js("typeof window.odJobsV1"), "undefined", outside);
    assert.equal(await js("reopened"), 0);
    assert.equal((await js('departed.report({ jobId:"opengame/video/depart", state:"RUNNING", seq:1 })')).ok, false);
    const loaded = once(view, "did-finish-load");
    view.reload();
    await loaded;
    await ready();
  }
  console.log("PASS leaving Studio or entering auth revokes the loader across history returns until a verified reload");
  assert.equal((await send(0, "RUNNING", 0.4, "audio/song")).ok, false);
  assert.ok((await send(0, "RUNNING", 0.4)).ok);
  assert.equal(bars.at(-1), 0.4);
  assert.deepEqual(await send(0, "RUNNING", 0.9), { ok: false, error: { retryable: false } });
  // Fail the fixture immediately if an exception escapes the main-process listener.
  process.once("uncaughtExceptionMonitor", error => {
    console.error(error.name, "escaped the desktop job observer");
    app.exit(1);
  });
  const invalid = ["null", "[]", "42", '"jobs"', "true", "false", "{}", "bad"];
  for (const body of invalid) {
    await js('fetch("/studio/motion-api/phase1/call", {method:"POST", body:' +
      JSON.stringify(body) + '}).then(r => r.json())');
  }
  for (const value of [null, [], 42, "jobs", true, false]) {
    assert.deepEqual(await js("odJobsV1.report(" + JSON.stringify(value) + ")"), { ok: false, error: { retryable: false } });
  }
  assert.equal(requests.length, invalid.length);
  assert.equal(notes.length, 0);
  assert.equal(bars.at(-1), 0.4);
  console.log("PASS non-object and malformed requests ignored with the active job intact");
  bar.downloads(0.7);
  assert.ok((await send(0, "QUEUED", undefined, "video/clip")).ok);
  assert.equal(bars.at(-1), 0.7);
  bar.downloads(-1);
  assert.equal(bars.at(-1), 2);
  await send(1, "CANCELLED", undefined, "video/clip");
  assert.equal(bars.at(-1), 0.4);
  await js(`fetch("/studio/motion-api/phase1/call", { method: "POST", body: JSON.stringify({
    name: "openmotion_assets_use", channel: "gui", arguments: { action: "jobs" }
  }) }).then(r => r.json())`);
  assert.ok((await send(0, "RUNNING", 0.4, "image/unversioned")).ok);
  assert.ok((await send(1, "SUCCEEDED", undefined, "image/unversioned")).ok);
  await delay(120);
  assert.equal(notes.length, 0, "a result without updatedAt cannot notify");
  assert.ok((await send(1, "SUCCEEDED")).ok);
  assert.equal(bars.at(-1), -1);
  for (let i = 0; i < 100 && !notes.length; i++) await delay(20);
  assert.equal(notes.length, 1);
  await js(`document.body.innerHTML =
    '<input value="abc"><div tabindex="-1" data-od-job-id="opengame/image/other"></div>' +
    '<div tabindex="-1" data-od-job-id="opengame/image/render"></div>';
    window.editor = document.querySelector("input");
    editor.focus();
    editor.setSelectionRange(1, 2);
    window.selected = [];
    editor.addEventListener("blur", () => selected.push("unexpected blur"));
    document.addEventListener("od-desktop-job-return", e => selected.push([e.target.dataset.odJobId, e.bubbles, "detail" in e]));
    document.addEventListener("click", () => selected.push("unexpected click"))`);
  toggle.click();
  assert.equal(taskNotificationsEnabled(), false);
  powerMonitor.emit("resume");
  notes[0].emit("close", { reason: "timedOut" });
  notes[0].emit("click");
  notes[0].emit("click");
  for (let i = 0; i < 100 && !await js("selected.length"); i++) await delay(20);
  assert.deepEqual(await js("selected"), [["opengame/image/render", true, false]]);
  assert.deepEqual(await js("[document.activeElement === editor, editor.selectionStart, editor.selectionEnd]"), [true, 1, 2]);
  assert.equal(embeddedId, false, "a job ID must never appear in executable source");
  toggle.click();
  assert.equal(taskNotificationsEnabled(), true);
  assert.equal(clicks, 1);
  console.log("PASS marker required, image 0.4, download 0.7, video indeterminate, restored 0.4, confirmed, cleared, one click");
  win.emit("blur");
  powerMonitor.emit("lock-screen");
  powerMonitor.emit("resume");
  focused = true;
  win.emit("focus");
  powerMonitor.emit("unlock-screen");
  await delay(550);
  assert.equal(await js("returns"), 1);
  assert.equal(requests.length, invalid.length + 1);
  assert.equal((await send(2, "SUCCEEDED")).ok, false);
  assert.ok((await send(0, "RUNNING", 0.1, "video/test")).ok);
  await js("location.hash='preview'");
  await delay(100);
  assert.equal(bars.at(-1), -1);
  assert.equal((await send(1, "SUCCEEDED", undefined, "video/test")).ok, false);
  await load();
  assert.ok((await send(0, "RUNNING", 0.1, "video/test")).ok);
  switchStart();
  assert.equal(bars.at(-1), -1);
  assert.equal((await send(1, "RUNNING", 0.5, "video/test")).ok, false);
  const sibling = new BrowserWindow({ show: false, webPreferences: { session: profile, sandbox: true,
    contextIsolation: true, nodeIntegration: false } });
  await sibling.loadURL(url);
  focused = false;
  for (const change of ["workspace", "account", "unavailable"]) {
    await load();
    assert.ok((await send(0, "RUNNING", 0.4)).ok);
    await js(`fetch("/studio/motion-api/phase1/call", { method: "POST", body: JSON.stringify({
      name: "openmotion_assets_use", channel: "gui", arguments: { action: "jobs" }
    }) }).then(r => r.json())`);
    if (change === "workspace") {
      await sibling.webContents.executeJavaScript('fetch("/studio/fixture-switch", {method:"POST"}).then(r => r.ok)');
      assert.equal(activeWorkspaceId, "changed");
    }
    otherUser = change === "account";
    identityUnavailable = change === "unavailable";
    const before = identityChecks;
    await send(1, "SUCCEEDED");
    for (let i = 0; i < 100 && await js("!!window.odJobsV1"); i++) await delay(20);
    assert.equal(await js("typeof window.odJobsV1"), "undefined");
    assert.equal(identityChecks, before + 1);
    assert.equal(notes.length, 1);
    assert.equal(bars.at(-1), -1);
    activeWorkspaceId = "workspace";
    otherUser = identityUnavailable = false;
  }
  sibling.destroy();
  focused = true;
  console.log("PASS no delivery after a sibling workspace switch, account change or unavailable identity");
  // Real Electron and loopback HTTPS. This local page simulates Studio's
  // created -> library switch, without loading the OpenGame web app.
  async function libraryHandoff(from, to, awaitFirst) {
    const library = new BrowserWindow({ show: false, webPreferences: { session: profile, sandbox: true,
      contextIsolation: true, nodeIntegration: false } });
    const run = code => library.webContents.executeJavaScript(code);
    let foreground = true, siblingClicks = 0;
    library.focus = () => { siblingClicks++; };
    const progress = [], start = requests.length, before = notes.length;
    library.setProgressBar = n => progress.push(n);
    library.isFocused = () => foreground;
    jobs.attach(library, nativeProgress(library));
    const upgrade = bind(library);
    await library.loadURL(from);
    await run(`new Promise(resolve => {
      if (window.odJobsV1) return resolve(true);
      addEventListener("od-jobs-v1-ready", () => resolve(true), { once:true });
      setTimeout(() => resolve(false), 2000);
    })`).then(value => assert.ok(value));
    slowIdentity = !awaitFirst;
    const queued = await run(`(async () => {
      window.initial = odJobsV1;
      window.call = (action, id) => fetch("/studio/motion-api/phase1/call", {
        method: "POST", body: JSON.stringify({ name:"openmotion_assets_use", channel:"gui", arguments:{ action, jobId:id } })
      }).then(r => r.json());
      const { id } = await call("generate");
      window.execution = id;
      window.jobId = "opengame/image/" + id;
      const first = initial.report({ jobId, state:"QUEUED", seq:0 });
      if (${awaitFirst}) await first;
      history.pushState({}, "", ${JSON.stringify(to + "?tab=library")});
      if (!${awaitFirst}) window.early = call("status", execution);
      return first;
    })()`);
    slowIdentity = false;
    assert.ok(queued.ok, "library transition lost the initial report");
    assert.equal(library.webContents.getURL(), to + "?tab=library");
    assert.equal(progress.at(-1), 2);
    foreground = false;
    library.emit("blur");
    assert.ok(await run(`(async () => {
      const { job } = await (window.early ?? call("status", execution));
      if (job.id !== execution || job.state !== "completed" || initial !== window.odJobsV1) return false;
      // A further library filter change must not erase the completed response.
      if (${awaitFirst}) history.replaceState({}, "", "?tab=library&filter=images");
      return (await initial.report({ jobId, state:"SUCCEEDED", seq:1 })).ok;
    })()`), "lost the original channel or completion");
    assert.equal((await run('initial.report({ jobId, state:"SUCCEEDED", seq:2 })')).ok, false);
    assert.equal(progress.at(-1), -1);
    for (let i = 0; i < 100 && notes.length === before; i++) await delay(20);
    assert.equal(notes.length, before + 1);
    assert.deepEqual(requests.slice(start), ["generate", "status"]);
    const note = notes.at(-1);
    if (awaitFirst) {
      await load();
      assert.ok((await send(0, "RUNNING", 0.5, "video/sibling")).ok);
      assert.ok((await run('initial.report({ jobId:"opengame/image/next", state:"RUNNING", seq:0, progress:0.8 })')).ok);
      assert.equal(progress.at(-1), 0.8);
      assert.equal(bars.at(-1), 0.5);
      const windows = [win, library];
      const urls = windows.map(editor => editor.webContents.getURL());
      await assert.rejects(upgrade(assert.fail, async () => { throw Error("withdrawn"); }, false), /withdrawn/);
      assert.deepEqual(windows.map(editor => editor.webContents.getURL()), urls);
      assert.ok(windows.every(editor => editor.isEnabled()));
      assert.deepEqual([bars.at(-1), progress.at(-1)], [0.5, 0.8]);
      assert.ok((await send(1, "RUNNING", 0.6, "video/sibling")).ok);
      assert.ok((await run('initial.report({ jobId:"opengame/image/next", state:"RUNNING", seq:1, progress:0.9 })')).ok);
      assert.deepEqual([bars.at(-1), progress.at(-1)], [0.6, 0.9]);
      console.log("PASS withdrawn update preserves both live job channels and progress");
      jobs.clearAll();
      assert.equal(progress.at(-1), -1);
      assert.equal(bars.at(-1), -1);
      assert.equal((await send(2, "RUNNING", 0.7, "video/sibling")).ok, false);
      assert.equal((await run('initial.report({ jobId:"opengame/image/next", state:"RUNNING", seq:2 })')).ok, false);
    }
    if (!awaitFirst) await run(`document.body.innerHTML =
      '<div tabindex="-1" data-od-job-id="opengame/image/library"></div>'.repeat(2);
      window.selected = false;
      document.addEventListener("od-desktop-job-return", () => { selected = true; });
      document.addEventListener("focusin", () => { selected = true; })`);
    note.emit("click");
    if (!awaitFirst) {
      for (let i = 0; i < 100 && !siblingClicks; i++) await delay(20);
      assert.equal(await run("selected"), false, "ambiguous anchors must not select a task");
    }
    assert.equal(siblingClicks, awaitFirst ? 0 : 1);
    assert.equal(clicks, 1, "a sibling notification cannot focus the original editor");
    library.destroy();
  }
  await libraryHandoff(url, url, false);
  await libraryHandoff(design, create, true);
  console.log("PASS simulated Studio to library, query and design-to-create, one generate, one completed poll and one notification each");
  await load();
  assert.ok((await send(0, "RUNNING", 0.5, "video/navigation")).ok);
  await win.loadURL("about:blank");
  assert.equal(bars.at(-1), -1);
  assert.equal(await js("typeof window.odJobsV1"), "undefined");
  await load(true, cinema);
  assert.ok((await send(0, "RUNNING", 0.3, "video/active")).ok);
  await js(`window.original = odJobsV1;
    history.replaceState({}, "", "?tab=library");
    history.pushState({}, "", "?tab=library&view=all")`);
  assert.ok((await send(1, "RUNNING", 0.6, "video/active")).ok);
  assert.ok(await js("original === window.odJobsV1"));
  assert.equal(bars.at(-1), 0.6);
  await js(`new Promise(resolve => {
    addEventListener("od-jobs-v1-ready", () => resolve(true), { once:true });
    history.pushState({}, "", "/studio/create/image-edit");
    setTimeout(() => resolve(false), 2000);
  })`).then(value => assert.ok(value));
  assert.equal(bars.at(-1), -1);
  assert.equal((await js('original.report({ jobId:"opengame/video/active", state:"SUCCEEDED", seq:2 })')).ok, false);
  assert.ok((await send(0, "RUNNING", 0.3)).ok);
  await load(true, create);
  assert.equal(bars.at(-1), -1);
  assert.ok((await send(0, "RUNNING", 0.4)).ok);
  activeWorkspaceId = "changed";
  await js('window.original = odJobsV1; history.pushState({}, "", "?tab=library")');
  assert.equal((await js('original.report({ jobId:"opengame/image/render", state:"SUCCEEDED", seq:1 })')).ok, false);
  assert.equal(bars.at(-1), -1);
  activeWorkspaceId = "workspace";
  console.log("PASS rapid video tab changes preserve the channel, scene change, reload and workspace change clear it");
  await load();
  assert.ok((await send(0, "RUNNING", 0.3)).ok);
  withdrawn = true;
  powerMonitor.emit("resume");
  await delay(100);
  assert.equal(bars.at(-1), -1);
  assert.equal((await send(1, "SUCCEEDED")).ok, false);
  console.log("PASS one reconcile, no added task request, duplicate, account switch and policy withdrawal rejected");
  win.destroy();
  runtime.appScope.dispose();
  server.close();
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
