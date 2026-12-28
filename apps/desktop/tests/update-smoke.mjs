// Real Electron, Chromium profile, reducer and WAL. Substitute the OS installer and dialog choices.
import { app, BrowserWindow, dialog, session } from "electron";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:http";
import { readdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";
import { changeAgent, endpoint, UpdateLocationError } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../dist/main.js";
import { armStartup, configureDesktopPaths } from "../dist/startup.js";
import messagesByLocale from "../dist/update-messages.json" with { type: "json" };
import { attachDownloads } from "../dist/downloads.js";
import { attachQuit, requestRestart } from "../dist/quit.js";
import { attachUpdater, checkForUpdate, confirmRevealBackup } from "../dist/updater.js";
import { loopback } from "./update-source.mjs";

async function serve(html, slow) {
  const server = createServer((req, res) => {
    if (slow && req.url === "/slow") return slow.resolve(res);
    res.setHeader("Content-Type", "text/html").end(html);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { url: "http://127.0.0.1:" + server.address().port, close: () => server.close() };
}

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
  if (process.argv.includes("--proxy")) {
    // Keep the entire proxy and TLS fixture on loopback. No trust overrides.
    const { connect } = await import("node:net");
    const { githubServer } = await import("./update-github.mjs");
    const { readUpdate } = await import("../dist/update-network.js");
    const tls = await githubServer(root, assert.fail);
    let stalls = 0;
    const proxy = createServer((req, res) => {
      if (req.url === "http://fixture.invalid/stall") { stalls++; return; }
      if (req.url !== "http://fixture.invalid/file") return res.writeHead(403).end();
      assert.equal(req.headers.cookie, undefined);
      assert.equal(req.headers.authorization, undefined);
      assert.equal(req.headers["cache-control"], "no-cache");
      res.write(Buffer.alloc(75000));
      res.end(Buffer.alloc(25000));
    });
    proxy.on("connect", (req, socket) => {
      if (req.url === "auth.invalid:443") {
        return socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="test"\r\nContent-Length: 0\r\n\r\n');
      }
      if (req.url !== "tls.invalid:443") return socket.destroy();
      const out = connect(tls.server.address().port, "127.0.0.1", () => {
        socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        out.pipe(socket);
        socket.pipe(out);
      });
      out.on("error", () => socket.destroy());
      socket.on("error", () => out.destroy());
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    const ses = session.fromPartition("desktop-update", { cache: false });
    await ses.setProxy({ mode: "fixed_servers", proxyRules: "127.0.0.1:" + proxy.address().port });
    let bytes = 0;
    const read = url => readUpdate(url, AbortSignal.timeout(5000), async chunk => { bytes += chunk.length; });
    await read("http://fixture.invalid/file");
    assert.equal(bytes, 100000);
    await assert.rejects(read("https://auth.invalid/file"), { kind: "proxy" });
    await assert.rejects(read("https://tls.invalid/file"), { kind: "certificate" });
    const stall = "http://fixture.invalid/stall";
    await assert.rejects(readUpdate(stall, AbortSignal.timeout(300), assert.fail), { kind: "offline" });
    assert.ok(stalls > 0);
    const cancel = new AbortController();
    const pending = readUpdate(stall, cancel.signal, assert.fail);
    cancel.abort();
    await assert.rejects(pending, { name: "AbortError" });
    console.log("PASS --proxy Chromium 100000 bytes, proxy authentication, untrusted certificate, timeout and cancellation");
    return app.exit(0);
  }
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
    const saved = await session.defaultSession.cookies.get({ url: "http://127.0.0.1/", name: "secondProbe" });
    assert.ok(saved.length === 1 && saved[0].value === "saved");
    console.log("PASS restart", next, "SQLite draft restored and second unload write recovered");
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
  const resumed = Promise.withResolvers();
  const downloads = {
    directCount: 0, closing: false, children: new Set(), disposeFeedback() { feedbackDisposals++; },
  };
  const quit = attachQuit(win, runtime, downloads, { async settle() {}, resume: resumed.resolve });
  const mode = process.argv.at(-1);
  if (mode === "--cross-origin" || mode.startsWith("--frame-")) {
    const slow = mode === "--frame-slow" ? Promise.withResolvers() : undefined;
    const same = slow !== undefined || ["--frame-controlled", "--frame-cleared", "--frame-late",
      "--frame-prefilled", "--frame-rich", "--frame-inactive"].includes(mode);
    const late = mode === "--frame-late";
    const cancel = !!slow || ["--cross-origin", "--frame-dirty", "--frame-nested", "--frame-controlled"].includes(mode);
    const warning = !late && mode !== "--frame-cleared" && mode !== "--frame-inactive";
    const stall = mode === "--frame-stall";
    const zh = mode === "--frame-nested" || stall;
    app.getLocale = () => zh ? "zh-CN" : "en";
    const sandbox = html => `<iframe sandbox="allow-scripts" srcdoc="${html.replaceAll('"', "&quot;")}"></iframe>`;
    const html = "<textarea></textarea>";
    const editor = await serve(html);
    const child = mode === "--cross-origin" ? '<iframe src="' + editor.url + '"></iframe>'
      : slow ? '<iframe srcdoc="<textarea></textarea><img src=/slow>"></iframe>'
      : late ? '<iframe srcdoc="<textarea></textarea>"></iframe>'
      : mode === "--frame-rich" ? '<iframe srcdoc="<div contenteditable>prefilled</div>"></iframe>'
      : mode === "--frame-prefilled" ? '<iframe srcdoc="<input value=prefilled>"></iframe>'
      : mode === "--frame-inactive" ? '<iframe srcdoc="<textarea readonly>x</textarea><input hidden value=x><input disabled value=x>"></iframe>'
      : same ? '<iframe srcdoc="<textarea>prefilled</textarea>"></iframe>'
      : mode === "--frame-nested" ? sandbox(sandbox(html))
      : sandbox(html).repeat(mode === "--frame-multiple" || stall ? 2 : 1);
    const parent = await serve(child, slow);
    const view = win.webContents;
    const loaded = win.loadURL(parent.url);
    const image = await slow?.promise;
    if (!image) await loaded;
    const frame = view.mainFrame.framesInSubtree.at(-1);
    const retained = () => frame.executeJavaScript("document.querySelector('textarea').value === 'fixture'");
    const type = async () => {
      assert.ok(await frame.executeJavaScript(`(() => {
        const field = document.querySelector("textarea");
        let trusted = false;
        field.addEventListener("input", event => {
          trusted = event.isTrusted;
          field.defaultValue = field.value;
        });
        field.focus();
        field.select();
        document.execCommand("insertText", false, "fixture");
        return trusted && field.defaultValue === field.value;
      })()`, true));
      assert.ok(await retained());
    };
    if (image) {
      await frame.executeJavaScript(`document.readyState === "loading"
        ? new Promise(resolve => addEventListener("DOMContentLoaded", () => resolve(true), { once: true })) : true`);
      await type();
      assert.equal(await frame.executeJavaScript("document.readyState"), "interactive");
      image.end();
      await loaded;
      assert.ok(await retained());
      console.log(mode, "trusted input before load, default synchronized, text retained after load");
    }
    if (view.isLoading()) await once(view, "did-stop-loading");
    assert.equal(await view.executeJavaScript("document.querySelector('iframe').contentDocument !== null"), same);
    if (late) {
      const cookies = view.session.cookies;
      const flush = cookies.flushStore.bind(cookies);
      let writes = 0;
      cookies.flushStore = async () => {
        await flush();
        if (++writes === 2) await type();
      };
    } else if (!slow && (cancel || mode === "--frame-cleared")) {
      await type();
      if (mode === "--frame-cleared") await frame.executeJavaScript("document.querySelector('textarea').value = ''");
    }
    if (stall) {
      assert.notEqual(frame.processId, view.mainFrame.processId);
      await frame.executeJavaScript(`setTimeout(() => {
        const until = performance.now() + 15000;
        while (performance.now() < until) {}
      }, 0); true`);
      await delay(30);
    }
    const feed = await loopback(Buffer.from(next), next);
    const target = { platform: "darwin", arch: process.arch, version: old };
    let installs = 0, checks = 0;
    const questions = [], notices = [];
    dialog.showMessageBox = async (_, options) => {
      if (options.buttons) questions.push(options);
      else notices.push(options.message);
      return { response: cancel && options.type === "warning" ? 0 : 1 };
    };
    dialog.showMessageBoxSync = (_, options) => { questions.push(options); return 1; };
    await checkForUpdate(win, runtime, quit, feed.source, target, async staged => ({
      async install() { installs++; await staged.dispose(); },
      async recheck() { checks++; },
      discard: staged.dispose,
    }), false, async () => {});
    console.log(mode, "questions", questions.length, "rechecks", checks, "installs", installs, "destroyed", win.isDestroyed());
    assert.equal(questions.length, 1);
    assert.equal(questions[0].defaultId, 0);
    assert.equal(questions[0].cancelId, 0);
    assert.equal(installs, cancel || late ? 0 : 1);
    assert.equal(questions[0].type, warning ? "warning" : "info");
    if (warning) {
      const expected = messagesByLocale.preview[zh ? "zh" : "en"];
      assert.equal(questions[0].message, expected.message);
      assert.deepEqual(questions[0].buttons, expected.buttons);
    }
    if (cancel || late) {
      assert.equal(checks, late ? 1 : 0);
      assert.deepEqual(notices, cancel ? [] : [messagesByLocale.paused.en]);
      assert.ok(!win.isDestroyed() && win.isEnabled() && await retained());
      assert.equal(runtime.getState().quit.phase, "Idle");
    } else {
      assert.equal(checks, 1);
      assert.ok(win.isDestroyed());
    }
    editor.close();
    parent.close();
    feed.close();
    console.log("PASS", mode);
    return app.exit(0);
  }
  app.once("quit", () => {
    assert.equal(feedbackDisposals, 1);
    assert.equal(relaunches, 0);
  });
  const fresh = async () => () => {};
  const failures = [];
  const outcomes = [];
  let paused = false;
  runtime.reports = {
    update(code, version) { assert.equal(version, next); outcomes.push(code); },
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
    assert.equal(await quit(install, fresh), false, "an update cannot override a pending restart");
    await resumed.promise;
    assert.equal(prompts, 1);
    const pending = quit(install, fresh);
    requestRestart(win);
    assert.equal(await pending, false);
    assert.equal(prompts, 1);
    assert.equal(runtime.getState().quit.phase, "Idle");
    const close = win.close;
    win.close = () => { throw Error("close failed"); };
    assert.equal(await quit(install, fresh), false);
    win.close = close;
    const exit = app.quit;
    app.quit = () => { throw Error("quit failed"); };
    requestRestart(win);
    app.quit = exit;
    await view.executeJavaScript("document.querySelector('textarea').value = ''");
    app.once("quit", () => {
      assert.equal(runtime.getState().quit.reason, "user-quit");
      assert.equal(installed, false);
      assert.equal(prompts, 1);
      console.log("PASS --interleaved veto and exceptions leave ordinary quit free of both actions");
    });
    return win.close();
  }
  if (mode === "--timeout") {
    await win.loadURL("data:text/html,<textarea></textarea>");
    const clock = performance.now.bind(performance);
    const pending = quit(async () => { installed = true; }, async () => {
      performance.now = () => clock() + 31000;
      return assert.fail;
    });
    requestRestart(win);
    assert.equal(await pending, false);
    performance.now = clock;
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
    const attempt = (recheck = fresh) => quit(async () => assert.fail("busy update"), recheck);
    await win.loadURL("data:text/html,<textarea></textarea>");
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
    // New direct transfers, pending saves and queued exports all veto at
    // the final check, even if they arrived after the initial idle sample.
    const getURL = win.webContents.getURL.bind(win.webContents);
    for (const [key, value] of [["directCount", 1], ["pending", Promise.resolve()], ["saveCount", 1]]) {
      const before = downloads[key];
      assert.equal(await attempt(async () => {
        assert.equal(win.isEnabled(), false);
        downloads[key] = value;
        return assert.fail;
      }), false);
      assert.equal(runtime.getState().quit.phase, "Idle");
      assert.ok(win.isEnabled() && !win.isDestroyed() && !stopped && !downloads.closing);
      downloads[key] = before;
    }
    assert.equal(closes, 0);
    assert.equal(notices, 7);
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

    const live = attachDownloads(win, [], runtime);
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
    console.log("PASS busy and unknown activity veto before restart and during recheck");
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
      assert.deepEqual(outcomes, ["download-success", failed ? "upgrade-failure" : "upgrade-cancelled"]);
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
        async recheck() {},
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
  assert.deepEqual(outcomes, [], "manifest checks are not package transfers");
  for (const [request, status] of [[2, 403], [2, 500], [3, 500]]) {
    const bad = await loopback(Buffer.from(next), next, n => n === request ? status : 200);
    const facts = [];
    const observer = { ...runtime, reports: { record() {}, update: fact => facts.push(fact) } };
    const prompt = dialog.showMessageBox;
    dialog.showMessageBox = async (_, options) => options.buttons ? { response: 1 } : prompt(_, options);
    const restart = async (_, recheck) => { await recheck(new AbortController().signal); assert.fail(); };
    await checkForUpdate(win, observer, restart, bad.source, target, async staged => ({
      recheck: assert.fail, install: assert.fail, discard: staged.dispose,
    }), true, async () => {});
    dialog.showMessageBox = prompt;
    bad.close();
    assert.equal(bad.requests(), request);
    assert.match(messages.pop(), /network|网络/);
    assert.deepEqual(facts, request === 2 ? ["download-failure"] : ["download-success", "upgrade-failure"]);
  }
  console.log("PASS package 403/500 and manifest recheck 500 count as service failures");
  for (const offline of [false, true]) {
    const bytes = Buffer.from(next);
    const bad = await loopback(bytes, next);
    const facts = [];
    const observer = { ...runtime, reports: { record() {}, update: fact => facts.push(fact) } };
    await checkForUpdate(win, observer, quit, bad.source, target, assert.fail, false, async () => {
      if (offline) bad.close();
      else bytes[0] ^= 1; // Change the payload after the manifest was signed.
    });
    if (!offline) bad.close();
    assert.deepEqual(facts, [offline ? "download-offline" : "download-failure"]);
  }
  console.log("PASS corrupt and disconnected package downloads excluded from success");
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
  assert.equal(outcomes.filter(code => code === "download-success").length, 15);
  assert.equal(outcomes.filter(code => code === "upgrade-offline").length, 3);
  assert.equal(outcomes.filter(code => code === "upgrade-failure").length, 12);
  console.log("PASS bilingual manual errors, silent background failures, no raw details");
  console.log("PASS silent automatic 404, manual no update, signature and offline failures, single concurrent check");
  const check = () => checkForUpdate(win, runtime, quit, feed.source, target, async staged => {
    assert.equal(dirname(dirname(staged.file)), root);
    assert.ok(!readdirSync(profile).some(name => name.startsWith("od-update-")));
    assert.equal(await readFile(staged.file, "utf8"), next);
    return {
      discard: staged.dispose,
      async recheck() {},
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
  let rechecked = false, discarded = false;
  await view.executeJavaScript("document.querySelector('textarea').value = ''");
  const moved = () => checkForUpdate(win, runtime, quit, feed.source, target, async staged => ({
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
  assert.ok(rechecked && discarded && win.isEnabled() && !win.isDestroyed());
  assert.equal(closes, 0);
  assert.match(locationMessages.pop(), /Applications|应用程序/);
  assert.deepEqual(runtime.shellStore.getDraft("editor"), draft);
  await view.insertText("unsent text");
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
  assert.deepEqual(outcomes.slice(-2), ["download-success", "upgrade-later"]);
  console.log("PASS staged under desktop root outside Chromium profile");
  assert.equal(prompts, 0);
  await check();
  assert.equal(prompts, 0);
  assert.match(locationMessages.pop(), /Update paused|更新已暂停/);
  assert.equal(runtime.getState().quit.pendingUpdateInstall, false);
  assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "unsent text");
  assert.ok(!installed && !stopped);
  assert.equal(paused, false);
  assert.deepEqual(outcomes.slice(-2), ["download-success", "upgrade-cancelled"]);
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
  assert.equal(prompts, 0);
  assert.match(locationMessages.pop(), /Update paused|更新已暂停/);
  assert.equal(runtime.getState().quit.phase, "Idle");
  assert.ok(!installed && !stopped && !win.isDestroyed());
  assert.equal(paused, false);
  console.log("PASS WAL failure cancels installation");
  let checkpoints = 0;
  runtime.shellStore.checkpointWal = budget => { checkpoints++; return checkpoint(budget); };
  // Only the second real unload handler writes this persistent marker. The
  // clean same-origin child must not block the update.
  const page = await serve(`
    <iframe srcdoc="<textarea></textarea>"></iframe>
    <script>
      let probes = 0;
      addEventListener("beforeunload", () => {
        if (++probes === 2) document.cookie = "secondProbe=saved; Max-Age=3600";
      });
    </script>`);
  await win.loadURL(page.url);
  page.close();
  win.once("close", () => requestRestart(win));
  app.once("quit", () => {
    assert.ok(installed);
    assert.deepEqual(outcomes.slice(-2), ["download-success", "handoff"]);
    assert.equal(checkpoints, 2);
    console.log("PASS retry after unknown activity became idle");
    console.log("PASS Electron", process.versions.electron, old, "->", next, "after stop and disposal");
  });
  await check();
  feed.close();
}).catch(error => { console.error(error); app.exit(1); });
