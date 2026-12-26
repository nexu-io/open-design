// Real Electron, Chromium profile, reducer and WAL. Substitute the OS installer and dialog choices.
import { app, BrowserWindow, dialog } from "electron";
import { EventEmitter } from "node:events";
import { readdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";
import { changeAgent, endpoint, UpdateLocationError } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../dist/main.js";
import { armStartup, configureDesktopPaths } from "../dist/startup.js";
import { attachDownloads } from "../dist/downloads.js";
import { attachQuit, requestRestart } from "../dist/quit.js";
import { attachUpdater, checkForUpdate, confirmRevealBackup } from "../dist/updater.js";
import { loopback } from "./update-source.mjs";

let root, profile;
try {
  const base = process.env.OD_SMOKE_ROOT;
  assert.ok(base);
  assert.equal(app.getPath("userData"), base);
  root = configureDesktopPaths(app);
  assert.equal(root, join(base, "unified-v1"));
  profile = join(root, "profile");
  assert.equal(app.getPath("userData"), profile);
  assert.equal(app.getPath("sessionData"), profile);
} catch {
  console.error("Update smoke profile setup failed");
  app.exit(1);
}
const marker = join(root, "installed");
const old = "1.0.0-beta.9", next = "1.0.0-beta.10";
const draft = { draftId: "editor", revision: 1, payloadJson: '"saved text"', updatedAtMs: 1234 };
app.whenReady().then(async () => {
  if (process.argv.includes("--fail-before-window") || process.argv.includes("--safe-mode")) {
    const startup = armStartup(root, next);
    const runtime = bootstrapDesktopShell(root, undefined, { startup });
    assert.equal(process.argv.at(-1), "--safe-mode");
    assert.equal(runtime.getState().boot.safeModeActive, true);
    assert.equal(startup.crashes, 3);
    assert.equal(BrowserWindow.getAllWindows().length, 0);
    assert.equal(await readFile(marker, "utf8"), next);
    assert.deepEqual(runtime.shellStore.getDraft("editor"), draft);
    console.log("PASS --safe-mode fresh process after three failed starts retained the original draft");
    runtime.shutdown();
    return app.exit(0);
  }
  const runtime = bootstrapDesktopShell(root);
  if (process.argv.includes("--restart")) {
    assert.equal(await readFile(marker, "utf8"), next);
    assert.deepEqual(runtime.shellStore.getDraft("editor"), draft);
    console.log("PASS restart", next, "SQLite draft restored");
    runtime.shutdown();
    return app.exit(0);
  }
  const win = new BrowserWindow({ show: false });
  const child = new EventEmitter();
  let stopped = false, disposed = false, installed = false, prompts = 0, decisions = 0;
  Object.assign(child, { pid: 2147483647, kill() { stopped = true; child.emit("exit"); } });
  runtime.appScope.addCleanup(() => { disposed = true; });
  let feedbackDisposals = 0, relaunches = 0;
  app.relaunch = () => { relaunches++; };
  app.once("quit", () => {
    assert.equal(feedbackDisposals, 1);
    assert.equal(relaunches, 0);
  });
  const resumed = Promise.withResolvers();
  const downloads = {
    directCount: 0, closing: false, children: new Set(), disposeFeedback() { feedbackDisposals++; },
  };
  const quit = attachQuit(win, runtime, downloads, { async settle() {}, resume: resumed.resolve });
  const mode = process.argv.at(-1);
  const failures = [];
  let paused = false;
  runtime.reports = {
    record(code) {
      if (code === "update.install") assert.ok(disposed && paused);
      failures.push(code);
    },
    pause(value) { paused = value; },
    finish() { assert.ok(paused); },
  };
  if (mode === "--interleaved") {
    const install = async () => { installed = true; };
    const view = win.webContents;
    await view.loadURL("data:text/html,<textarea></textarea>");
    await view.executeJavaScript("document.querySelector('textarea').focus()");
    await view.insertText("unsent");
    dialog.showMessageBoxSync = () => { prompts++; return 0; };
    requestRestart(win);
    assert.equal(await quit(install), false, "an update cannot override a pending restart");
    await resumed.promise;
    assert.equal(prompts, 1);
    const pending = quit(install);
    requestRestart(win);
    assert.equal(await pending, false);
    assert.equal(prompts, 2);
    assert.equal(runtime.getState().quit.phase, "Idle");
    const close = win.close;
    win.close = () => { throw Error("close failed"); };
    assert.equal(await quit(install), false);
    win.close = close;
    const exit = app.quit;
    app.quit = () => { throw Error("quit failed"); };
    requestRestart(win);
    app.quit = exit;
    await view.executeJavaScript("document.querySelector('textarea').value = ''");
    app.once("quit", () => {
      assert.equal(runtime.getState().quit.reason, "user-quit");
      assert.equal(installed, false);
      assert.equal(prompts, 2);
      console.log("PASS --interleaved veto and exceptions leave ordinary quit free of both actions");
    });
    return win.close();
  }
  if (mode === "--timeout") {
    // The last synchronous allow precedes the deadline. Its ACK microtask
    // lands exactly on the deadline, so the reducer rejects that consent.
    const view = win.webContents;
    const url = view.getURL.bind(view);
    view.getURL = () => {
      view.getURL = url;
      const deadline = runtime.getState().quit.consentDeadlineMs;
      const now = performance.now.bind(performance);
      const offset = deadline - now();
      let first = true;
      performance.now = () => {
        if (first) { first = false; return deadline - 1; }
        performance.now = () => now() + offset;
        return deadline;
      };
      return "";
    };
    const pending = quit(async () => { installed = true; });
    requestRestart(win);
    assert.equal(await pending, false);
    assert.equal(runtime.getState().quit.phase, "Idle");
    app.once("quit", () => {
      assert.equal(runtime.getState().quit.reason, "user-quit");
      assert.equal(installed, false);
      console.log("PASS --timeout releases install request before ordinary quit");
    });
    return win.close();
  }
  if (mode === "--upgrade") {
    runtime.shellStore.saveDraft(draft);
    for (const zh of [true, false]) {
      for (const response of [0, 1]) {
        dialog.showMessageBox = async (_, prompt) => {
          assert.equal(prompt.cancelId, 0);
          assert.equal(prompt.defaultId, 0);
          assert.ok(prompt.message.includes(old));
          assert.match(prompt.detail, zh ? /请勿直接打开/ : /Do not open/);
          assert.equal(prompt.buttons[1], zh ? "在访达中显示" : "Show in Finder");
          return { response };
        };
        assert.equal(await confirmRevealBackup(win, old, zh, new AbortController().signal), response === 1);
      }
    }
    console.log("PASS recovery defaults to close, explicit Finder reveal only");
    let notices = 0, closes = 0;
    dialog.showMessageBox = async () => { notices++; return { response: 0 }; };
    win.on("close", () => { closes++; });
    const attempt = () => quit(async () => assert.fail("busy update"));
    for (const direct of [1, undefined]) {
      downloads.directCount = direct;
      assert.equal(await attempt(), false);
    }
    downloads.directCount = 0;
    downloads.children.add(child);
    assert.equal(await attempt(), false);
    downloads.children.clear();
    downloads.pending = Promise.resolve();
    assert.equal(await attempt(), false);
    downloads.pending = undefined;
    assert.equal(closes, 0);
    win.once("close", () => { downloads.directCount = 1; });
    assert.equal(await attempt(), false);
    assert.equal(notices, 5);
    assert.equal(runtime.getState().quit.phase, "Idle");
    assert.ok(!win.isDestroyed() && !stopped && !downloads.closing);
    downloads.directCount = 0;
    // A human can discard after the renderer deadline. Make the transfer start
    // as the expired attempt retires, before the fresh request without a view.
    const dispatch = runtime.dispatch;
    const clock = performance.now.bind(performance);
    runtime.dispatch = input => {
      const effects = dispatch(input);
      if (input.type === "BEFOREUNLOAD_TIMEOUT") downloads.directCount = 1;
      return effects;
    };
    const getURL = win.webContents.getURL.bind(win.webContents);
    win.webContents.getURL = () => {
      win.webContents.getURL = getURL;
      const deadline = runtime.getState().quit.consentDeadlineMs;
      performance.now = () => deadline;
      return "";
    };
    dialog.showMessageBoxSync = () => 1;
    assert.equal(await attempt(), false);
    performance.now = clock;
    runtime.dispatch = dispatch;
    assert.equal(notices, 6);
    assert.equal(downloads.directCount, 1);
    assert.equal(runtime.getState().quit.phase, "Idle");
    downloads.directCount = 0;
    win.webContents.getURL = () => {
      win.webContents.getURL = getURL;
      const deadline = runtime.getState().quit.consentDeadlineMs;
      performance.now = () => deadline + 1;
      downloads.directCount = 1;
      return "";
    };
    assert.equal(await attempt(), false);
    performance.now = clock;
    assert.equal(runtime.getState().quit.phase, "Idle");
    assert.equal(notices, 7);
    downloads.directCount = 0;
    // The connection is over, but a failed add is still compensating.
    let configured = false;
    const removing = Promise.withResolvers(), release = Promise.withResolvers();
    const change = changeAgent("codex", join(root, "absent"), join(root, "backup"), "add", false, async op => {
      if (op === "add") { configured = true; throw Error("fixture"); }
      if (op === "remove") { removing.resolve(); await release.promise; configured = false; }
      return configured ? JSON.stringify({ name: "opendesign", transport: { type: "streamable_http", url: endpoint } }) : "";
    }, new AbortController().signal);
    await removing.promise;
    assert.equal(await attempt(), false);
    assert.equal(notices, 8);
    release.resolve();
    await assert.rejects(change, /fixture/);
    console.log("PASS pending compensation alone vetoes restart");

    const live = attachDownloads(win, []);
    Object.defineProperty(downloads, "directCount", { get: () => live.directCount });
    downloads.offerInterruptedDownload = live.offerInterruptedDownload;
    const item = Object.assign(new EventEmitter(), {
      setSaveDialogOptions() {},
      getURL: () => "blob:https://open-design.ai/fixture", getInitiatorOrigin: () => "https://open-design.ai",
      isPaused: () => false, getReceivedBytes: () => 1, getTotalBytes: () => 2, getFilename: () => "draft.pdf",
      canResume: () => true, cancel() { item.emit("done", {}, "cancelled"); },
    });
    win.webContents.getURL = () => "https://open-design.ai/studio/";
    win.webContents.session.emit("will-download", { preventDefault: assert.fail }, item, win.webContents);
    win.webContents.getURL = getURL;
    item.emit("updated", {}, "interrupted");
    assert.equal(live.directCount, 1);
    let prompt;
    const cancelled = new Promise(resolve => item.once("done", resolve));
    dialog.showMessageBox = async (_, options) => { prompt = options; return { response: 1 }; };
    assert.equal(await attempt(), false);
    assert.match(prompt.detail, /draft.pdf/);
    await cancelled;
    assert.equal(live.directCount, 0);
    assert.deepEqual(runtime.shellStore.getDraft("editor"), draft);
    console.log("PASS interrupted download named and cancelled before retry");
    console.log("PASS busy and unknown activity veto before close, during consent and on late discard");
  }
  const listeners = win.listenerCount("ready-to-show");
  attachUpdater(win, runtime, quit);
  assert.equal(win.listenerCount("ready-to-show"), listeners);
  const view = win.webContents;
  await view.loadURL("data:text/html,<textarea></textarea>");
  await view.executeJavaScript("document.querySelector('textarea').focus()");
  await view.insertText("unsent text");
  if (mode !== "--upgrade") runtime.shellStore.saveDraft(draft);
  const feed = await loopback(Buffer.from(next), next);
  const target = { platform: "darwin", arch: process.arch, version: old };
  if (mode === "--prepare" || mode === "--install-error") {
    let cleaned = false, failed = false, acknowledged = false;
    const cleanup = Promise.withResolvers();
    runtime.reports.finish = async () => {
      assert.ok(paused);
      await cleanup.promise;
      await delay(25);
      acknowledged = true;
      return true;
    };
    dialog.showMessageBox = async () => ({ response: 1 });
    dialog.showErrorBox = () => { failed = true; };
    await view.executeJavaScript("document.querySelector('textarea').value = ''");
    app.once("quit", () => {
      assert.ok(cleaned);
      assert.ok(acknowledged, "quit must wait for the journal after concurrent updater cleanup");
      assert.equal(failed, mode === "--install-error");
      assert.deepEqual(failures, failed ? ["update.install"] : []);
      assert.ok(!readdirSync(root).some(name => name.startsWith("od-update-")));
      console.log("PASS", mode, "shutdown waited for cleanup");
    });
    await checkForUpdate(win, runtime, quit, feed.source, target, async (staged, _, team, signal) => {
      if (mode === "--prepare") {
        const aborted = new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
        win.close();
        await aborted;
      }
      return {
        async install() { throw Error("install failure"); },
        async discard() { await delay(80); await staged.dispose(); cleaned = true; cleanup.resolve(); },
      };
    }, false, async () => {});
    return feed.close();
  }
  const probeFeed = await loopback(Buffer.from(next), next);
  const messages = [];
  dialog.showMessageBox = async (_, options) => { messages.push(options.message); return { response: 0 }; };
  const probe = (source, manual) => checkForUpdate(win, runtime, quit, source,
    { ...target, version: next }, assert.fail, manual);
  const missing = { ...probeFeed.source, url: probeFeed.source.url + "missing/" };
  await probe(missing, false);
  assert.deepEqual(messages, []);
  await probe(missing, true);
  assert.match(messages.pop(), /No updates available|暂无可用更新/);
  let preflights = 0;
  const rejectLocation = async () => { preflights++; throw new UpdateLocationError(); };
  const withLocation = version => checkForUpdate(win, runtime, quit, feed.source,
    { ...target, version }, assert.fail, false, rejectLocation);
  const originalLocale = app.getLocale;
  await withLocation(next);
  assert.equal(preflights, 0);
  assert.deepEqual(messages, []);
  for (const [locale, expected] of [["en", /move.*Applications/], ["zh-CN", /移到「应用程序」/]]) {
    app.getLocale = () => locale;
    const requests = feed.requests();
    await withLocation(old);
    assert.equal(feed.requests(), requests + 1, "manifest only");
    assert.match(messages.pop(), expected);
  }
  app.getLocale = originalLocale;
  assert.equal(preflights, 2);
  console.log("PASS invalid location: only manifest requested, bilingual notice, no check for current version");
  const wrongKey = { ...probeFeed.source, publicKeyPem: feed.source.publicKeyPem };
  for (const [source, expected] of [[missing, /No updates available|暂无可用更新/],
    [wrongKey, /verified|验证/], [probeFeed.source, /No updates|暂无/]]) {
    const count = probeFeed.requests();
    const startup = probe(source, false);
    await probe(source, true);
    assert.equal(probeFeed.requests(), count + 1);
    assert.equal(messages.length, 1);
    assert.match(messages.pop(), expected);
    await startup;
  }
  console.log("PASS manual checks join startup and report the final result");
  const before = probeFeed.requests();
  await Promise.all([probe(probeFeed.source, true), probe(probeFeed.source, true)]);
  assert.equal(probeFeed.requests(), before + 1);
  probeFeed.close();
  assert.match(messages.shift(), /Checking|正在检查/);
  assert.match(messages.shift(), /No updates|暂无/);
  await probe(probeFeed.source, true);
  assert.match(messages.pop(), /network|网络/);
  for (const [code, en, zh] of [
    ["CERT_HAS_EXPIRED", /system date.*automatic time sync/, /系统日期.*自动对时/],
    ["ENOSPC", /disk space/, /磁盘空间/], ["EDQUOT", /disk space/, /磁盘空间/],
    ["ECONNRESET", /network/, /网络/], ["UNKNOWN", /contact support/, /联系支持/],
  ]) {
    const failure = manual => checkForUpdate(win, runtime, quit, feed.source, target, async () => {
      throw Object.assign(Error("private fixture path"), { code });
    }, manual, async () => {});
    await failure(false);
    assert.deepEqual(messages, []);
    for (const [locale, expected] of [["en", en], ["zh", zh]]) {
      app.getLocale = () => locale;
      await failure(true);
      assert.equal(messages.length, 1);
      const message = messages.pop();
      assert.match(message, expected);
      assert.doesNotMatch(message, /private fixture|ENOSPC|EDQUOT|ECONNRESET|UNKNOWN/);
    }
  }
  app.getLocale = originalLocale;
  console.log("PASS bilingual manual errors, silent background failures, no raw details");
  console.log("PASS silent automatic 404, manual no update, signature and offline failures, single concurrent check");
  const check = () => checkForUpdate(win, runtime, quit, feed.source, target, async staged => {
    assert.equal(dirname(dirname(staged.file)), root);
    assert.ok(!readdirSync(profile).some(name => name.startsWith("od-update-")));
    assert.equal(await readFile(staged.file, "utf8"), next);
    return {
      discard: staged.dispose,
      async install() {
        assert.ok(win.isDestroyed() && !stopped && disposed);
        assert.equal(runtime.getState().quit.phase, "Terminated");
        assert.equal(runtime.getState().quit.reason, "auto-update");
        await writeFile(marker, next, { flag: "wx" });
        await staged.dispose();
        installed = true;
      },
    };
  }, false, async () => {});
  const locationMessages = [];
  dialog.showMessageBox = async (_, options) => {
    if (!options.buttons) { locationMessages.push(options.message); return { response: 0 }; }
    return { response: decisions++ === 0 ? 0 : 1 };
  };
  dialog.showMessageBoxSync = () => { prompts++; return 0; };
  dialog.showErrorBox = () => app.exit(1);
  let rechecked = false, discarded = false, quitCalled = false;
  const moved = () => checkForUpdate(win, runtime, async () => { quitCalled = true; return false; }, feed.source, target, async staged => ({
    async recheck() { rechecked = true; throw new UpdateLocationError(); },
    async discard() { discarded = true; await staged.dispose(); },
    install: assert.fail,
  }), false, async () => {});
  let closes = 0;
  win.on("close", () => { closes++; });
  await moved();
  assert.ok(!rechecked && discarded);
  discarded = false;
  await moved();
  assert.ok(rechecked && discarded && !quitCalled && !win.isDestroyed());
  assert.equal(closes, 0);
  assert.match(locationMessages.pop(), /Applications|应用程序/);
  assert.deepEqual(runtime.shellStore.getDraft("editor"), draft);
  assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "unsent text");
  console.log("PASS location recheck failed before quit, draft preserved and move guidance shown");
  decisions = 0;
  const beforeBlocked = feed.requests();
  const state = runtime.getState();
  for (const blocked of [
    { ...runtime, getState: () => ({ ...state, boot: { ...state.boot, safeModeActive: true } }) },
    { ...runtime, policy: { ...runtime.policy, disableAutoUpdates: true } },
    { ...runtime, policy: { ...runtime.policy, primaryRootRevoked: true } },
  ]) {
    await checkForUpdate(win, blocked, quit, feed.source, target, () => assert.fail("blocked"));
  }
  assert.equal(feed.requests(), beforeBlocked);
  console.log("PASS safe mode and managed disable issued zero requests");
  await check();
  assert.equal(decisions, 1);
  console.log("PASS staged under desktop root outside Chromium profile");
  assert.equal(prompts, 0);
  await check();
  assert.equal(prompts, 1);
  assert.equal(runtime.getState().quit.pendingUpdateInstall, false);
  assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "unsent text");
  assert.ok(!installed && !stopped);
  assert.equal(paused, false);
  assert.deepEqual(failures, [
    "update.stage", "update.stage", // Invalid signature and offline manifest.
    // Each preparation failure runs in the background, then manually in English and Chinese.
    "update.prepare", "update.prepare", "update.prepare", // CERT_HAS_EXPIRED
    "update.prepare", "update.prepare", "update.prepare", // ENOSPC
    "update.prepare", "update.prepare", "update.prepare", // EDQUOT
    "update.prepare", "update.prepare", "update.prepare", // ECONNRESET
    "update.prepare", "update.prepare", "update.prepare", // UNKNOWN
  ]);
  console.log("PASS Later and unsent veto retain editor and old version");
  await view.executeJavaScript("document.querySelector('textarea').value = ''");
  const checkpoint = runtime.shellStore.checkpointWal.bind(runtime.shellStore);
  runtime.shellStore.checkpointWal = () => { throw Error("disk full"); };
  await check();
  assert.equal(prompts, 2);
  assert.equal(runtime.getState().quit.phase, "Idle");
  assert.ok(!installed && !stopped && !win.isDestroyed());
  assert.equal(paused, false);
  console.log("PASS WAL failure cancels installation");
  runtime.shellStore.checkpointWal = checkpoint;
  win.once("close", () => requestRestart(win));
  app.once("quit", () => {
    assert.ok(installed);
    console.log("PASS retry after unknown activity became idle");
    console.log("PASS Electron", process.versions.electron, old, "->", next, "after stop and disposal");
  });
  await check();
  feed.close();
}).catch(error => { console.error(error); app.exit(1); });
