import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { registerHooks } from "node:module";
import { mkdtempSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { generateKeyPairSync, createHash } from "node:crypto";
import { signPolicyEnvelope } from "@open-design/desktop-core";
import { UpdateFailure, desktopOptions, signUpdateFeedV2, updateFeedUrl, updateRoot } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../dist/main.js";

const native = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from "node:events";
  export const app = Object.assign(new EventEmitter(), { getLocale: () => "en", quit() {} });
  export const dialog = { showMessageBox: async () => ({ response: 1 }) };
  export const powerMonitor = new EventEmitter(), session = { fromPartition: () => ({ webRequest: { onErrorOccurred() {} } }) }, net = {};
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" ? { url: native, shortCircuit: true } : next(name, context);
  },
});
const { app, dialog, net, powerMonitor } = await import(native);
const { attachQuit, requestRestart } = await import("../dist/quit.js");
const { checkForUpdate } = await import("../dist/updater.js");
const { hasPreviewRisk, prepareRestart, registerEditor, updateLocked } = await import("../dist/update-restart.js");
hooks.deregister();

function fixture(t) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "restart-v2-")));
  app.getPath = () => join(root, "profile");
  const runtime = bootstrapDesktopShell(root);
  const log = [];
  const windows = [];
  const dispatch = runtime.dispatch;
  runtime.dispatch = input => {
    if (input.type === "QUIT_REQUESTED") log.push("timer:" + input.reason);
    return dispatch(input);
  };
  const checkpoint = runtime.shellStore.checkpointWal.bind(runtime.shellStore);
  runtime.shellStore.checkpointWal = budget => { log.push("wal"); return checkpoint(budget); };
  function window(id) {
    const view = Object.assign(new EventEmitter(), {
      id, revision: 0, unsent: false, isLoadingMainFrame: () => false, isCrashed: () => false,
      isDestroyed: () => win.destroyed, getURL: () => "https://example.invalid/",
      session: {
        protocol: { handle() {}, unhandle() {} }, flushStorageData() { log.push("storage:" + id); },
        cookies: { async flushStore() { log.push("cookies:" + id); } },
      },
      async executeJavaScriptInIsolatedWorld(world, [{ code }]) {
        if (world === 999 && code.includes("hasPreviewText")) return !!view.previewText;
        if (world === 999) return code.includes("editRevision") ? view.revision : view.unsent;
        return !(code === "window.closeDecision" && view.veto);
      },
      async loadURL() {},
    });
    view.mainFrame = {};
    view.mainFrame.framesInSubtree = [view.mainFrame];
    const win = Object.assign(new EventEmitter(), {
      enabled: true, destroyed: false, webContents: view, isVisible: () => true, isSimpleFullScreen: () => false,
      isDestroyed: () => win.destroyed, isEnabled: () => win.enabled,
      setEnabled(enabled) { win.enabled = enabled; log.push((enabled ? "unlock:" : "lock:") + id); },
      destroy() { win.destroyed = true; log.push("destroy:" + id); win.emit("closed"); },
    });
    windows.push(win);
    return win;
  }
  const win = window(1);
  t.after(() => {
    for (const w of windows) if (!w.isDestroyed()) w.destroy();
    app.removeAllListeners();
    runtime.appScope.dispose();
    rmSync(root, { force: true, recursive: true });
  });
  return { log, runtime, win, window };
}

it("locks all editors, checkpoints before the final fetch, then samples idle before starting quit", async t => {
  const { log, win, runtime, window } = fixture(t);
  const second = window(2);
  const downloads = { directCount: 0, children: new Set(), disposeFeedback() {} };
  const quit = attachQuit(win, runtime, downloads);
  attachQuit(second, runtime, { ...downloads });
  const result = await quit(async () => {
    assert.ok(win.destroyed && second.destroyed);
    assert.equal(runtime.getState().quit.phase, "Terminated");
    log.push("installed");
  }, async signal => {
    assert.ok(updateLocked(runtime));
    assert.equal(signal.aborted, false);
    assert.equal(win.enabled || second.enabled, false);
    assert.equal(runtime.getState().quit.phase, "Idle");
    requestRestart(win);
    let prevented = false;
    win.emit("close", { preventDefault() { prevented = true; } });
    assert.ok(prevented);
    log.push("network");
    return () => log.push("fresh");
  });
  assert.equal(result, true);
  const flush = ["storage:1", "cookies:1", "storage:2", "cookies:2", "wal"];
  assert.deepEqual(log.slice(0, 14), ["lock:1", "lock:2", ...flush, "network", ...flush, "fresh"]);
  assert.deepEqual(log.filter(line => line.startsWith("lock:")), ["lock:1", "lock:2"]);
  assert.ok(log.indexOf("timer:auto-update") > log.indexOf("fresh"));
  assert.ok(log.indexOf("timer:auto-update") < log.indexOf("destroy:1"));
  assert.equal(log.at(-1), "installed");
});

it("never starts quit on unsent text, save failure, switching, new work, expiry or changed revision", async t => {
  for (const mode of ["unsent", "cookies", "wal", "busy", "switch", "revision", "expired", "offline", "navigation", "pending navigation", "late veto", "missing revision"]) {
    const { win, runtime, log } = fixture(t);
    const downloads = { directCount: 0, children: new Set(), disposeFeedback: assert.fail };
    const quit = attachQuit(win, runtime, downloads, { switching: () => mode === "switch" });
    const view = win.webContents;
    if (mode === "unsent") view.unsent = true;
    if (mode === "cookies") view.session.cookies.flushStore = async () => { throw Error(mode); };
    if (mode === "wal") runtime.shellStore.checkpointWal = () => ({ busy: 1 });
    const pending = quit(assert.fail, async () => {
      log.push("network");
      if (mode === "revision") view.revision++;
      if (mode === "late veto") view.veto = true;
      if (mode === "pending navigation") view.emit("did-start-navigation", { url: "https://example.invalid/next" });
      if (mode === "missing revision") view.revision = undefined;
      if (mode === "busy") downloads.directCount++;
      if (mode === "navigation") view.emit("did-navigate");
      if (mode === "offline") throw Error(mode);
      return () => { if (mode === "expired") throw Error(mode); };
    });
    if (mode === "missing revision") await assert.rejects(pending, /Unknown editor revision/);
    else if (["cookies", "expired", "offline"].includes(mode)) await assert.rejects(pending, new RegExp(mode));
    else assert.equal(await pending, false, mode);
    assert.equal(log.includes("network"), !["unsent", "cookies", "wal", "switch"].includes(mode), mode);
    assert.equal(runtime.getState().quit.phase, "Idle");
    assert.equal(updateLocked(runtime), false);
    assert.ok(!win.destroyed && win.enabled);
    assert.ok(!log.some(s => s.startsWith("timer:")));
    win.destroy();
  }
});

it("cancels if the final cookie or WAL flush fails after the second unload probe", async t => {
  for (const failure of ["cookie", "wal"]) {
    const { win, runtime, log } = fixture(t);
    registerEditor(runtime, { win, switching: () => false, idle: () => true });
    const pending = prepareRestart(runtime, win, async () => {
      if (failure === "cookie") win.webContents.session.cookies.flushStore = async () => { throw Error("cookie"); };
      else runtime.shellStore.checkpointWal = () => ({ busy: 1 });
      return () => log.push("fresh");
    }, () => log.push("commit"));
    if (failure === "cookie") await assert.rejects(pending, /cookie/);
    else assert.equal(await pending, false);
    assert.ok(!log.includes("commit") && !log.includes("fresh"));
    assert.ok(win.enabled && !win.destroyed && !updateLocked(runtime));
  }
});

it("unlocks on timeout even if a provider ignores cancellation and settles late", async t => {
  const { win, runtime } = fixture(t);
  registerEditor(runtime, { win, switching: () => false, idle: () => true });
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  const result = prepareRestart(runtime, win, signal => { started.resolve(signal); return pending.promise; }, assert.fail, { budgetMs: 150 });
  const signal = await started.promise;
  assert.equal(await result, false);
  assert.ok(win.enabled && signal.aborted && !updateLocked(runtime));
  pending.resolve(assert.fail);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.getState().quit.phase, "Idle");
});

for (const mode of ["helper timeout", "helper exited", "helper edit", "helper consent", "helper switch", "helper close", "helper open", "helper transient",
  "runtime floor", "manual floor", "busy first", "busy late", "withdrawn", "short", "boundary", "shorter", "longer", "during quit", "v1 changed", "v1 missing", "v1 stale", "v2 stale", "v1 good"]) {
  it("rechecks a staged Chromium download before restart: " + mode, t => checkRestart(t, mode));
}

async function checkRestart(t, mode) {
  const { runtime, log, win, window } = fixture(t);
  const second = window(2);
  const manual = mode === "manual floor";
  if (manual) desktopOptions(runtime.dataRootDir).save({ automaticUpdates: false });
  const start = Date.now();
  let now = start;
  t.mock.method(Date, "now", () => now);
  const original = start + 3600000;
  const refreshed = start + (mode === "short" ? 1 : mode === "boundary" ? 669000 :
    mode === "longer" ? 7200000 : 1800000);
  const installed = [], notices = [], launches = [];
  const stopped = Promise.withResolvers();
  t.mock.method(app, "quit", () => stopped.resolve());
  app.relaunch = options => launches.push(options);
  dialog.showErrorBox = (_, text) => notices.push(text);
  win.once("closed", () => { if (mode === "during quit") now = refreshed; });
  const pair = generateKeyPairSync("ed25519");
  const v1 = mode.startsWith("v1");
  const publicKeyPem = pair.publicKey.export({ type: "spki", format: "pem" });
  const source = v1 ? { url: updateFeedUrl, publicKeyPem } : { channel: "test", url: updateRoot("test"), publicKeyPem };
  const target = { platform: "darwin", arch: process.arch, version: "1.0.0-beta.3" };
  const version = "1.0.0-beta.4", bytes = Buffer.of(1, 2);
  const item = { arch: process.arch, version, filename: "OpenDesign-" + version + "-darwin-" + process.arch + ".zip",
    size: 2, sha256: createHash("sha256").update(bytes).digest("hex") };
  let count = 0, discarded = false;
  net.request = ({ url }) => {
    const request = Object.assign(new EventEmitter(), {
      abort() {},
      end() {
        const missing = mode === "v1 missing" && count === 1 && url.endsWith(".json");
        const response = Object.assign(new PassThrough(), { statusCode: missing ? 404 : 200 });
        request.emit("response", response);
        if (url.endsWith(".json")) {
          const revoked = ++count === 2 && mode === "withdrawn";
          if (count === 2) assert.ok(!win.enabled && log.includes("wal"));
          if (missing) return response.end();
          if (v1) {
            const payload = {
              product: "opendesign-next-test", version, platform: target.platform, arch: item.arch, size: item.size,
              sha256: count === 2 && mode === "v1 changed" ? "0".repeat(64) : item.sha256,
              notBeforeMs: now - 5000, notAfterMs: count === 1 ? original : mode === "v1 stale" ? now : refreshed,
            };
            return response.end(JSON.stringify(signPolicyEnvelope(payload,
              pair.privateKey.export({ type: "pkcs8", format: "pem" }), "primary")));
          }
          response.write(signUpdateFeedV2({
            channel: "test", schema: 2, sequence: count, product: "opendesign-next-test",
            notBeforeMs: Date.now() - 5000, notAfterMs: count === 1 ? original : mode === "v2 stale" ? now : refreshed,
            darwin: { paused: revoked, percentage: revoked ? 0 : 100, revoked: revoked ? [version] : [], minVersion: mode.endsWith(" floor") ? version : null, targets: [item] },
            win32: { paused: false, percentage: 0, revoked: [], minVersion: null, targets: [] },
          }, pair.privateKey.export({ type: "pkcs8", format: "pem" })));
        } else response.write(bytes);
        response.end();
      },
    });
    return request;
  };
  const downloads = { directCount: 0, children: new Set(), disposeFeedback() {} };
  if (mode === "busy first") downloads.directCount = 1;
  const quit = attachQuit(win, runtime, downloads);
  attachQuit(second, runtime, { ...downloads });
  const preview = mode === "helper edit" || mode === "helper consent";
  if (preview) {
    const main = second.webContents.mainFrame;
    main.origin = "https://example.invalid";
    main.framesInSubtree.push({ origin: mode === "helper edit" ? main.origin : "null" });
  }
  const prompts = [];
  dialog.showMessageBox = async (_, options) => {
    prompts.push(options.message);
    if (preview && options.type === "warning") {
      log.push("warning");
      return { response: mode === "helper edit" ? 0 : 1 };
    }
    if (mode.endsWith(" floor")) {
      if (manual) assert.equal(options.detail, undefined);
      else assert.match(options.detail, /next launch/);
      assert.equal(options.buttons[0], "Later");
      return { response: 0 };
    }
    return { response: 1 };
  };
  let title = "Project";
  win.getTitle = () => title;
  win.setTitle = value => { title = value; };
  const failures = [];
  if (mode === "helper timeout") runtime.reports = { update() {}, record: phase => failures.push(phase) };
  await checkForUpdate(win, runtime, quit, source, target, async staged => ({
    start: mode.startsWith("helper ") ? async () => {
      assert.equal(win.getTitle(), "Updating…");
      assert.ok(win.enabled && second.enabled && !updateLocked(runtime));
      if (mode === "helper timeout") throw new UpdateFailure("launch", mode);
      await new Promise(resolve => setImmediate(resolve));
      if (preview) second.webContents.previewText = "new draft";
      if (mode === "helper switch") {
        runtime.dispatch({ type: "ACCOUNT_SWITCH", targetAccountId: "B", monotonicNowMs: 1 });
        runtime.dispatch({ type: "SESSION_HYDRATED", accountId: "B", hydrationId: runtime.getState().session.hydrationId, outbox: [], monotonicNowMs: 2 });
      }
      if (mode === "helper close") second.destroy();
      if (mode === "helper open" || mode === "helper transient") {
        const third = window(3);
        attachQuit(third, runtime, { ...downloads });
        if (mode === "helper transient") third.destroy();
      }
      log.push("ready");
      return () => { if (mode === "helper exited" && updateLocked(runtime)) throw new UpdateFailure("launch", mode); };
    } : undefined,
    async recheck() { if (mode === "busy late") downloads.directCount = 1; },
    async install(expiry) { installed.push(expiry); await staged.dispose(); },
    async discard() { discarded = true; await staged.dispose(); },
  }), manual, async () => {});
  if (mode.endsWith(" floor")) {
    assert.equal(prompts.length, 1);
    assert.ok(discarded && !installed.length && win.enabled && second.enabled && !updateLocked(runtime));
    assert.equal(runtime.getState().quit.phase, "Idle");
    return;
  }
  if (mode.startsWith("busy ")) {
    assert.equal(prompts.length, 2);
    assert.match(prompts[1], /Downloads or agent/);
    assert.ok(discarded && !installed.length);
    return;
  }
  if (mode === "helper timeout") assert.deepEqual(failures, ["update.prepare"]);
  if (preview) {
    assert.match(prompts[0], /Restart to install/);
    assert.match(prompts[1], /Unsaved changes in previews/);
    assert.ok(log.indexOf("warning") > log.indexOf("ready"));
  }
  if (["helper edit", "helper switch", "helper close", "helper open", "helper transient"].includes(mode)) {
    if (mode === "helper switch") assert.equal(runtime.getState().session.activeAccountId, "B");
    if (mode === "helper edit") assert.equal(second.webContents.previewText, "new draft");
    assert.equal(count, 1);
    assert.equal(title, "Project");
    assert.ok(discarded && !installed.length && !win.destroyed && win.enabled && !updateLocked(runtime));
    assert.ok(!log.some(s => s.startsWith("lock:") || s.startsWith("timer:")));
    assert.equal(runtime.getState().quit.phase, "Idle");
    return;
  }
  assert.equal(count, mode === "helper timeout" ? 1 : 2);
  if (mode === "withdrawn" || mode === "v1 changed") assert.match(prompts.at(-1), /no longer available/);
  if (mode.endsWith("stale")) assert.match(prompts.at(-1), /system date.*automatic time sync|系统日期.*自动对时/);
  if (mode === "helper timeout" || mode === "helper exited") {
    assert.equal(title, "Project");
    assert.match(prompts.at(-1), /update did not start/);
    assert.ok(!log.some(s => s.startsWith("timer:")));
  }
  if (["helper timeout", "helper exited", "short", "boundary", "withdrawn", "v1 changed", "v1 missing", "v1 stale", "v2 stale"].includes(mode)) {
    assert.ok(discarded && win.enabled && !win.destroyed && second.enabled && !second.destroyed);
    assert.equal(runtime.getState().quit.phase, "Idle");
    assert.ok(!updateLocked(runtime));
    assert.deepEqual(installed, []);
    return;
  }
  await stopped.promise;
  assert.ok(win.destroyed && second.destroyed);
  if (mode === "during quit") {
    assert.ok(discarded);
    assert.deepEqual(installed, []);
    assert.deepEqual(launches, [{ args: [] }]);
    assert.match(notices[0], /not installed/);
  } else {
    assert.deepEqual(installed, [Math.min(original, refreshed)]);
    assert.deepEqual(launches, []);
  }
}

it("routes a sibling update through the primary and honors edits in either project", async t => {
  const { win, window, runtime, log } = fixture(t);
  const second = window(2);
  const downloads = { directCount: 0, children: new Set(), disposeFeedback() {} };
  const group = { editors: new Map([[win, downloads], [second, { ...downloads }]]), closingOne: false, switching: false };
  attachQuit(win, runtime, downloads, undefined, group);
  const quit = attachQuit(second, runtime, downloads, undefined, group);
  for (const editor of [win, second]) {
    assert.equal(await quit(assert.fail, async () => {
      assert.ok(!win.enabled && !second.enabled);
      editor.webContents.revision++;
      return assert.fail;
    }, true), false);
    assert.ok(win.enabled && second.enabled && !win.destroyed && !second.destroyed);
  }
  assert.equal(log.filter(line => line === "cookies:2").length, 4);
  assert.equal(runtime.getState().quit.phase, "Idle");
});

it("bounds a stalled main renderer before showing the preview confirmation", async t => {
  const { runtime, win } = fixture(t);
  registerEditor(runtime, { win });
  win.webContents.mainFrame.framesInSubtree.push({ origin: "https://example.invalid" });
  win.webContents.executeJavaScriptInIsolatedWorld = () => new Promise(() => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = hasPreviewRisk(runtime);
  t.mock.timers.tick(5000);
  assert.equal(await pending, true);
});

for (const action of ["quit", "os", "busy", "update", "unsent", "full", "entering", "reopen"]) {
  it("retains the last Mac editor during " + action, { timeout: 3000 }, async t => {
    const { win, log, runtime } = fixture(t);
    const downloads = { directCount: Number(action === "busy"), children: new Set(), disposeFeedback() {} };
    const group = { editors: new Map([[win, downloads]]), closingOne: false, switching: false };
    const upgrade = attachQuit(win, runtime, downloads, undefined, group);
    const exit = Promise.withResolvers();
    app.exit = exit.resolve;
    app.quit = () => exit.resolve(0);
    dialog.showMessageBoxSync = () => 1;
    const hidden = Promise.withResolvers();
    win.isFullScreen = () => action === "full" || action === "entering" || action === "reopen";
    win.setFullScreen = flag => { log.push("fullscreen:" + flag); };
    win.hide = () => { log.push("hide"); hidden.resolve(); };
    if (action === "unsent") win.webContents.unsent = true;
    if (action === "entering") win.webContents.emit("enter-html-full-screen");
    const original = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { ...original, value: "darwin" });
    try { win.emit("close", { preventDefault() {} }); }
    finally { Object.defineProperty(process, "platform", original); }
    if (win.isFullScreen()) {
      await new Promise(resolve => setImmediate(resolve));
      if (action === "entering") {
        assert.deepEqual(log, []);
        win.emit("enter-full-screen");
      }
      assert.deepEqual(log, ["fullscreen:false"]);
      win.emit("leave-full-screen");
      if (action === "reopen") {
        const { revealEditor } = await import("../dist/editor-visibility.js");
        Object.assign(win, { isMinimized: () => false, show() {}, focus() {} });
        revealEditor(win);
        win.emit("leave-full-screen");
        await new Promise(resolve => setImmediate(resolve));
        assert.ok(!log.includes("hide"));
        return;
      }
    }
    await hidden.promise;
    assert.equal(runtime.getState().quit.phase, "Idle");
    assert.equal(win.destroyed, false);
    if (win.isFullScreen()) return;
    if (action === "os") powerMonitor.emit("shutdown", { preventDefault() {} });
    else if (action === "update" || action === "busy" || action === "unsent") {
      const result = await upgrade(async () => log.push("install"), async () => {
        log.push("recheck");
        return () => log.push("fresh");
      }, false);
      assert.equal(result, action === "update");
      if (!result) return assert.equal(win.destroyed, false);
      assert.equal(log.filter(x => x === "wal").length, 2);
    } else app.emit("before-quit", { preventDefault() {} });
    assert.equal(await exit.promise, 0);
    assert.ok(log.includes("wal") && log.includes("storage:1") && log.includes("cookies:1"));
    assert.equal(runtime.getState().quit.phase, "Terminated");
  });
}

it("keeps beta.5 on v2 and explains missing, invalid and stale manifests without restarting", async t => {
  const { runtime, win } = fixture(t);
  const { packagedSource } = await import("../dist/update-source.js");
  const target = { platform: "darwin", arch: process.arch, version: "1.0.0-beta.5" };
  const pair = generateKeyPairSync("ed25519");
  const source = { ...packagedSource(target.version), publicKeyPem: pair.publicKey.export({ type: "spki", format: "pem" }) };
  const empty = { paused: false, percentage: 0, minVersion: null, revoked: [], targets: [] };
  const stale = signUpdateFeedV2({
    channel: "beta", schema: 2, sequence: 1, product: "opendesign-next-test",
    notBeforeMs: Date.now() - 5000, notAfterMs: Date.now(), darwin: empty, win32: empty,
  }, pair.privateKey.export({ type: "pkcs8", format: "pem" }));
  const invalid = Buffer.from(JSON.stringify({ ...JSON.parse(stale), signatureBase64: "invalid" }));
  for (const [body, guidance] of [[null, /missing/], [invalid, /signature/], [stale, /system date/]]) {
    const prompts = [], urls = [];
    dialog.showMessageBox = async (_, options) => { prompts.push(options.message); };
    net.request = ({ url }) => {
      urls.push(url);
      const request = Object.assign(new EventEmitter(), {
        abort() {},
        end() {
          const response = Object.assign(new PassThrough(), { statusCode: body ? 200 : 404 });
          request.emit("response", response);
          response.end(body);
        },
      });
      return request;
    };
    for (const manual of [false, true]) {
      await checkForUpdate(win, runtime, assert.fail, source, target, assert.fail, manual, assert.fail);
      assert.equal(prompts.length, Number(manual));
    }
    assert.match(prompts[0], guidance);
    assert.deepEqual(urls, Array(2).fill(updateRoot("beta") + "feed-v2.json"));
    assert.ok(win.enabled && !win.destroyed && runtime.getState().quit.phase === "Idle");
  }
});
