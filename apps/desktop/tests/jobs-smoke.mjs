// No live DNS, credentials, packaging or OS notification delivery. Chromium
// supplies document IDs, frames, fetches and isolated worlds. Only TLS metadata,
// the signed fixture service, identity and native notification UI are local doubles.
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow, net, Notification, powerMonitor, session } from "electron";
import { signPolicyEnvelope } from "@open-design/desktop-core";
import { bootstrapDesktopShell } from "../dist/main.js";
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
const url = "https://open-design.ai/studio/media";
const endpoint = "https://policy.invalid/jobs";
const root = process.argv.at(-1);
assert.ok(root && root !== import.meta.filename);
mkdirSync(join(root, "profile"));
app.setPath("userData", join(root, "profile"));
app.getLoginItemSettings = () => ({ status: "not-registered" });
const source = {
  endpoint,
  trustAnchors: { primaryRootPublicKeyPem: config.pub, recoveryRootPublicKeyPem: recovery.pub },
  releaseTrustAnchors: { primaryRootPublicKeyPem: releases.pub, recoveryRootPublicKeyPem: fallback.pub },
  builtInDefaults: {
    privilegedDocuments: [], reportDocuments: [url], minBundledConfigSequence: 1,
    minBundledReleasesSequence: 1, defaultShellVersion: "1.0.0",
  },
};
const validity = { sequence: 1, notBeforeMs: Date.now() - 5000, notAfterMs: Date.now() + 120000 };
const pair = {
  signedConfig: signPolicyEnvelope({ ...validity, privilegedDocuments: [], reportDocuments: [url],
    disableHardwareAcceleration: false }, config.priv, "primary"),
  signedReleases: signPolicyEnvelope({ ...validity, recommendedMinShellVersion: "1.0.0",
    requiredMinShellVersion: "1.0.0", arm64MigrationEnabled: { darwin: false, win32: false },
    revokedShellVersions: [] }, releases.priv, "primary"),
};
function json(url, data) { return Object.defineProperty(Response.json(data), "url", { value: url }); }
app.whenReady().then(async () => {
  const runtime = bootstrapDesktopShell(root);
  const profile = session.fromPartition("jobs");
  const win = new BrowserWindow({ show: false, webPreferences: { session: profile, sandbox: true,
    contextIsolation: true, nodeIntegration: false } });
  const view = win.webContents;
  const js = code => view.executeJavaScript(code);
  const bars = [], notes = [], requests = [];
  let marked = false, withdrawn = false, focused = false, clicks = 0, worker = false, otherUser = false;
  const job = { id: "render", modality: "image", state: "completed", libraryAssets: [{ assetId: "a", versionId: "b" }] };
  profile.protocol.handle("https", request => {
    if (request.url === url) return new Response('<!doctype html><title>Studio</title><script>window.returns=0;addEventListener("od-jobs-v1-reconcile",()=>returns++)</script>', {
      headers: { "Content-Type": "text/html", "Cache-Control": "no-store",
        ...(marked && { "X-OD-Desktop-Privilege": "studio-v1" }) },
    });
    if (request.url === new URL("motion-api/phase1/call", url).href && request.method === "POST") {
      requests.push("jobs");
      return Response.json({ jobs: [job] });
    }
    return new Response("", { status: 404 });
  });
  profile.fetch = async target => {
    assert.equal(target, new URL("auth/me", url).href);
    return json(target, { authenticated: true, user: { id: otherUser ? "other" : "account" }, activeWorkspaceId: "workspace" });
  };
  net.fetch = async target => {
    assert.equal(target, endpoint);
    return json(target, withdrawn ? {} : pair);
  };
  view.debugger.on("message", (_, method, data) => {
    if (method === "Network.responseReceived") Object.assign(data.response, {
      securityState: "secure", remoteIPAddress: "127.0.0.1", fromServiceWorker: worker,
    });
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
  menu.items.find(item => item.label === "Notify when tasks finish").click();
  assert.equal(taskNotificationsEnabled(), true);
  const bar = nativeProgress(win);
  const switchStart = desktopJobs(runtime, source).attach(win, bar);
  await delay(100);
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
  async function load() {
    await win.loadURL(url);
    await js(`new Promise(resolve => {
      if (window.odJobsV1) return resolve(true);
      window.addEventListener("od-jobs-v1-ready", () => resolve(true), { once:true });
      setTimeout(() => resolve(false), 2000);
    })`).then(value => assert.equal(value, true, "missing authorized report method"));
    assert.deepEqual(await js("Object.keys(window.odJobsV1)"), ["report"]);
  }
  await load();
  const send = (seq, state, progress, id = "image/render") =>
    js('odJobsV1.report(' + JSON.stringify({ jobId: "opengame/" + id, state, seq, progress }) + ')');
  assert.equal((await send(0, "RUNNING", 0.4, "audio/song")).ok, false);
  assert.ok((await send(0, "RUNNING", 0.4)).ok);
  assert.equal(bars.at(-1), 0.4);
  assert.equal((await send(0, "RUNNING", 0.9)).ok, false);
  bar.downloads(0.7);
  assert.ok((await send(0, "QUEUED", undefined, "video/clip")).ok);
  assert.equal(bars.at(-1), 0.7);
  bar.downloads(-1);
  assert.equal(bars.at(-1), 2);
  await send(1, "CANCELLED", undefined, "video/clip");
  assert.equal(bars.at(-1), 0.4);
  await js(`fetch("motion-api/phase1/call", { method: "POST", body: JSON.stringify({
    name: "openmotion_assets_use", channel: "gui", arguments: { action: "jobs" }
  }) }).then(r => r.json())`);
  assert.ok((await send(1, "SUCCEEDED")).ok);
  assert.equal(bars.at(-1), -1);
  assert.equal(notes.length, 1);
  notes[0].emit("click");
  notes[0].emit("click");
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
  assert.deepEqual(requests, ["jobs"]);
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
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
