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
import { confirmLeave } from "../dist/close.js";
import { attachDownloads } from "../dist/downloads.js";
import { attachQuit, requestRestart } from "../dist/quit.js";
import { attachUpdater, checkForUpdate, confirmRevealBackup } from "../dist/updater.js";
import { loopback } from "./update-source.mjs";

async function serve(html) {
  const server = createServer((_, res) => res.setHeader("Content-Type", "text/html").end(html));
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
    const sandbox = html => `<iframe sandbox="allow-scripts" srcdoc="${html.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"></iframe>`;
    const html = "<textarea></textarea>";
    const editor = await serve(html);
    const child = mode === "--cross-origin" ? '<iframe src="' + editor.url + '"></iframe>'
      : sandbox(mode === "--frame-nested" ? sandbox(html) : html);
    const parent = await serve(child);
    const view = win.webContents;
    await win.loadURL(parent.url);
    if (view.isLoading()) await once(view, "did-stop-loading");
    let frame = view.mainFrame.framesInSubtree.at(-1);
    assert.ok(await view.executeJavaScript("document.querySelector('iframe').contentDocument === null"));
    assert.ok(await frame.executeJavaScript("typeof require === 'undefined' && typeof process === 'undefined'"));
    const timeout = mode.startsWith("--frame-timeout");
    const late = mode === "--frame-late";
    const replace = mode === "--frame-replaced";
    const remove = mode === "--frame-removed";
    const dirty = mode !== "--frame-empty" && !timeout && !remove;
    const retained = () => frame.executeJavaScript("document.querySelector('textarea').value === 'fixture'");
    const type = async () => {
      assert.ok(await frame.executeJavaScript(`(() => {
        const field = document.querySelector("textarea");
        let trusted = false;
        field.addEventListener("input", event => { trusted = event.isTrusted; });
        field.focus();
        document.execCommand("insertText", false, "fixture");
        return trusted;
      })()`, true));
      assert.ok(await retained());
    };
    if (late) {
      const cookies = view.session.cookies;
      const flush = cookies.flushStore.bind(cookies);
      let writes = 0;
      cookies.flushStore = async () => {
        await flush();
        if (++writes === 2) await type();
      };
    } else if (!replace && (dirty || remove || timeout)) await type();
    // Page scripts cannot hide input or supply a forged unload decision.
    await frame.executeJavaScript("Document.prototype.querySelectorAll = () => []; window.hasUnsent = () => false; true");
    const feed = await loopback(Buffer.from(next), next);
    const target = { platform: "darwin", arch: process.arch, version: old };
    let installs = 0, checks = 0;
    const notices = [];
    if (replace || remove) {
      // Change the frame after Chromium has produced its answer but before
      // the main process can consume it. Neither old answer may be reused.
      const send = view.debugger.sendCommand.bind(view.debugger);
      view.debugger.sendCommand = async (method, ...args) => {
        const answer = await send(method, ...args);
        if (method !== "Runtime.evaluate") return answer;
        view.debugger.sendCommand = send;
        if (remove) await view.executeJavaScript("document.querySelector('iframe').remove()");
        else {
          await view.executeJavaScript(`new Promise(resolve => {
            const child = document.querySelector("iframe");
            child.onload = () => resolve(true);
            child.srcdoc = "<textarea></textarea><script>document.querySelector('textarea').value='fixture'</script>";
          })`);
          frame = view.mainFrame.framesInSubtree.at(-1);
        }
        return answer;
      };
    }
    const attempt = () => checkForUpdate(win, runtime, quit, feed.source, target, async staged => ({
      async install() { installs++; await staged.dispose(); },
      async recheck() { checks++; },
      discard: staged.dispose,
    }), false, async () => {});
    dialog.showMessageBox = async (_, options) => {
      if (options.buttons) decisions++;
      else notices.push(options.message);
      return { response: 1 };
    };
    const zh = mode.endsWith("-zh");
    app.getLocale = () => zh ? "zh-CN" : "en";
    const warnings = [];
    dialog.showMessageBoxSync = (_, options) => {
      warnings.push(options);
      // Reading the warning must not consume the per-probe response budget.
      if (zh && warnings.length === 2) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 4100);
      return warnings.length === 1 ? 0 : 1;
    };
    if (timeout) {
      assert.notEqual(frame.processId, view.mainFrame.processId);
      const stall = async ms => {
        await frame.executeJavaScript(`setTimeout(() => {
          const until = performance.now() + ${ms};
          while (performance.now() < until) {}
        }, 0); true`);
        await delay(30);
      };
      await stall(2200);
      const start = performance.now();
      await attempt();
      const elapsed = performance.now() - start;
      assert.equal(warnings.length, 1, "unresponsive child must prompt");
      assert.ok(elapsed < 3000 && elapsed >= 900, "bounded child probe");
      assert.ok(win.isEnabled() && !win.isDestroyed() && !installs && !checks);
      assert.equal(runtime.getState().quit.phase, "Idle");
      assert.ok(await retained());
      console.log("PASS frame timeout cancelled with draft retained after", Math.round(elapsed), "ms");
      await stall(15000);
    }
    await attempt();
    assert.equal(decisions, timeout ? 2 : 1);
    assert.equal(warnings.length, timeout ? 2 : 0);
    for (const warning of warnings) {
      assert.equal(warning.defaultId, 0);
      assert.equal(warning.cancelId, 0);
      const expected = messagesByLocale.frameTimeout[zh ? "zh" : "en"];
      assert.deepEqual(warning.buttons, expected.buttons);
      assert.equal(warning.message, expected.message);
    }
    const restartWarnings = warnings.length;
    if (dirty) {
      assert.equal(installs, 0);
      assert.equal(checks, late ? 1 : 0);
      assert.deepEqual(notices, [messagesByLocale.paused.en]);
      assert.ok(!win.isDestroyed() && win.isEnabled() && await retained());
      assert.equal(runtime.getState().quit.phase, "Idle");
      assert.equal(view.debugger.isAttached(), false);
      assert.ok(await frame.executeJavaScript("typeof window.closeDecision === 'undefined'"));
      assert.equal(await confirmLeave(win), "cancel", "ordinary close must find the same draft");
      assert.ok(await retained());
    } else {
      assert.equal(installs, 1, "empty or explicitly approved preview must allow installation");
      assert.equal(checks, 1);
      assert.ok(win.isDestroyed());
    }
    editor.close();
    parent.close();
    feed.close();
    console.log("PASS", mode, "rechecks", checks, "installs", installs, "restart warnings", restartWarnings);
    return app.exit(0);
  }
  app.once("quit", () => {
    assert.equal(feedbackDisposals, 1);
    assert.equal(relaunches, 0);
  });
  const fresh = async () => () => {};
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
    dialog.showMessageBox = async (_, options) => { prompt = options; return { response: 1 }; };
    assert.equal(await attempt(), false);
    assert.match(prompt.detail, /draft.pdf/);
    await delay(20);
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
  for (const [code, en, zh] of [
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
  console.log("PASS staged under desktop root outside Chromium profile");
  assert.equal(prompts, 0);
  await check();
  assert.equal(prompts, 0);
  assert.match(locationMessages.pop(), /Update paused|更新已暂停/);
  assert.equal(runtime.getState().quit.pendingUpdateInstall, false);
  assert.equal(await view.executeJavaScript("document.querySelector('textarea').value"), "unsent text");
  assert.ok(!installed && !stopped);
  assert.equal(paused, false);
  assert.deepEqual(failures, [
    "update.stage", "update.stage", // Invalid signature and offline manifest.
    // Each preparation failure runs in the background, then manually in English and Chinese.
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
    assert.equal(checkpoints, 2);
    console.log("PASS retry after unknown activity became idle");
    console.log("PASS Electron", process.versions.electron, old, "->", next, "after stop and disposal");
  });
  await check();
  feed.close();
}).catch(error => { console.error(error); app.exit(1); });
