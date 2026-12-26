import { app, BrowserWindow, dialog, net, powerMonitor, utilityProcess } from "electron";
import { registerHooks } from "node:module";
import { createServer } from "node:http";
import { snapshot } from "./children.mjs";
import { once } from "node:events";
import { join } from "node:path";
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { deriveAccountKey } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../../../dist/main.js";
import { attachLinks } from "../../../dist/deep-links.js";
import { attachStudio, studio } from "../../../dist/studio.js";
import { attachMenuNavigation } from "../../../dist/menu-navigation.js";
import { confirmLeave } from "../../../dist/close.js";
import { verifyGeneration, generation } from "./model.mjs";

const root = process.env.OD_SMOKE_ROOT;
const trace = JSON.parse(process.env.CHAOS_TRACE);
app.setPath("userData", root);
const fixture = "od-fixture://local/";
let held;
let discard = false;
const identities = new Map();
const windows = new Map();
const files = [];
let current = "A", action = "boot", target, prompts = 0, logins = 0, errors = 0;
const live = () => [...windows.keys()];
const links = attachLinks(false, "opendesign-next");
dialog.showErrorBox = () => { errors++; };
dialog.showMessageBoxSync = () => { prompts++; return discard ? 1 : 0; };
dialog.showMessageBox = async () => ({ response: 0 });
app.on("session-created", profile => {
  profile.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] }, ({ url }, done) => done({ cancel: new URL(url).hostname !== "127.0.0.1" }));
  profile.protocol.handle("od-fixture", async request => {
    if (held && (!held.homeOnly || request.url === fixture)) { held.started.resolve(); await held.release; }
    return new Response(
    `<textarea autofocus oninput="if (event.isTrusted && this.value==='x') document.title='typed'"></textarea><output>` + identities.get(profile) + '</output>',
    { headers: { "Content-Type": "text/html", "Cache-Control": "no-store" } });
  });
});
// Keep the production handoff, real partitions, SQLite and window group. Replace browser verification only.
globalThis.fixtureLogin = async () => {
  const accountId = target;
  logins++;
  await delay(5);
  return { accountId, async commit(profile) {
    await delay(4);
    if (identities.has(profile)) assert.equal(identities.get(profile), accountId);
    identities.set(profile, accountId);
  } };
};
const hooks = registerHooks({ resolve(name, ctx, next) {
  if (name === "./login-action.js" && ctx.parentURL.endsWith("/account-windows.js"))
    return { shortCircuit: true, url: "data:text/javascript,export const requestLogin = globalThis.fixtureLogin" };
  return next(name, ctx);
} });
const { openAccountWindows } = await import("../../../dist/account-windows.js");
hooks.deregister();
async function until(test) {
  const deadline = performance.now() + 7000;
  while (!await test()) {
    assert.ok(performance.now() < deadline, "deadline");
    await delay(10);
  }
}
const value = "document.querySelector('textarea')";
const read = w => w.webContents.executeJavaScript(value + ".value");
async function type(w) {
  await w.webContents.executeJavaScript(value + ".focus()");
  await w.webContents.insertText("x");
  windows.get(w).draft += "x";
}
async function clear(w) {
  await w.webContents.executeJavaScript(value + ".value = ''");
  windows.get(w).draft = "";
}
const settled = () => live().length && live().every(w => windows.get(w).ready() &&
  w.webContents.getURL().startsWith(studio) && !w.webContents.isLoadingMainFrame());
async function run() {
  await app.whenReady();
  const server = createServer((_, res) => res.end("local payload"));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const local = "http://127.0.0.1:" + server.address().port;
  const fork = utilityProcess.fork;
  utilityProcess.fork = (...args) => {
    const child = fork(...args);
    const post = child.postMessage.bind(child);
    child.postMessage = data => post({ ...data, url: local });
    return child;
  };
  const runtime = bootstrapDesktopShell(root);
  writeFileSync(join(root, "studio-profiles.json"), JSON.stringify({ writerVersion: 1, minReaderVersion: 1,
    data: { guest: crypto.randomUUID(), owner: deriveAccountKey(current), active: current } }));
  await openAccountWindows(root, runtime, (profile, login, ready) => {
    if (!identities.size) identities.set(profile, current);
    const win = new BrowserWindow({ show: false, webPreferences: { session: profile } });
    const view = win.webContents;
    const load = view.loadURL.bind(view), url = view.getURL.bind(view), on = view.on.bind(view);
    view.loadURL = raw => load(raw.replace(studio, fixture));
    view.getURL = () => url().replace(fixture, studio);
    view.on = (name, fn) => name === "did-navigate"
      ? on(name, (e, raw, ...args) => fn(e, raw.replace(fixture, studio), ...args)) : on(name, fn);
    windows.set(win, { login, ready, draft: "", navigate: attachMenuNavigation(win, false, ready) });
    win.once("closed", () => windows.delete(win));
    links(runtime, win, ready);
    return { win, open: attachStudio(win, false, login) };
  });
  await until(settled);
  let count = 1;
  for (const [op, n, interval] of trace) {
    action = op;
    await delay(interval);
    const w = live()[n % count], state = windows.get(w), view = w.webContents;
    const before = prompts;
    switch (op) {
      case "open": {
        const { projectsFor } = await import("../../../dist/project-windows.js");
        const url = studio + "editor/shared";
        const exists = live().some(editor => editor.webContents.getURL() === url);
        for (const editor of live()) projectsFor(editor).open(url);
        projectsFor(w).open(url);
        if (!exists) count++;
        await until(settled);
        assert.equal(live().filter(editor => editor.webContents.getURL() === url).length, 1);
        break;
      }
      case "input": await type(w); break;
      case "clear": await clear(w); break;
      case "close":
        if (count > 1) {
          w.close();
          w.close();
          if (!state.draft) count--;
          await until(() => state.draft ? prompts > before : w.isDestroyed());
        } else {
          if (!state.draft) await type(w);
          w.close();
          await until(() => prompts > before);
        }
        break;
      case "quit":
        if (!state.draft) await type(w);
        app.quit();
        app.quit();
        await until(() => prompts > before && runtime.getState().quit.phase === "Idle");
        break;
      case "late-refresh":
      case "late-menu":
      case "late-duplicate":
      case "late-switch":
      case "late-close":
      case "late-retry":
      case "late-auto":
      case "late-update": {
        const { duringConsent, duringNavigation, duringRetry, duringUpdate } = await import("./late-input.mjs");
        const hold = release => {
          held = { started: Promise.withResolvers(), release };
          return held.started.promise;
        };
        if (op === "late-update") {
          await duringUpdate(w, runtime);
          state.draft = "x";
        } else if (op === "late-retry" || op === "late-auto") {
          const sibling = live().find(editor => editor !== w);
          await duringRetry(w, sibling, op === "late-auto", hold);
          windows.get(sibling).draft = "x";
        } else if (op === "late-close" || op === "late-switch") {
          target = "B";
          const accepted = await duringConsent(w, () => op === "late-close" ? w.close() : state.login(true),
            () => until(() => w.isDestroyed() || state.ready()));
          if (accepted) state.draft = "x";
          else if (op === "late-close" && w.isDestroyed()) count--;
          else if (op === "late-switch" && w.isDestroyed()) current = target;
        } else {
          target = current;
          const accepted = await duringNavigation(w, release => {
            const started = hold(release);
            if (op === "late-menu") state.navigate("settings");
            else if (op === "late-duplicate") {
              held.homeOnly = true;
              discard = true;
              void view.loadURL(studio + "editor/shared").catch(() => {});
            }
            else state.login(false);
            return started;
          });
          if (accepted) state.draft = "x";
        }
        held = undefined;
        break;
      }
      case "switch":
      case "refresh": {
        target = op === "refresh" ? current : current === "A" ? "B" : "A";
        const dirty = live().some(editor => windows.get(editor).draft);
        const calls = logins;
        for (const editor of live()) windows.get(editor).login(op === "switch");
        state.login(op === "switch");
        await until(settled);
        assert.equal(logins, calls + 1);
        if (dirty) assert.ok(prompts > before);
        if (!dirty && op === "switch") { current = target; count = 1; }
        break;
      }
      case "reload": {
        if (!state.draft) await type(w);
        for (const editor of live()) editor.hide();
        state.navigate("reload");
        state.navigate("reload");
        await until(() => prompts > before);
        w.show();
        break;
      }
      case "link": app.emit("open-url", { preventDefault() {} }, "opendesign-next://open"); break;
      case "minimize": w.minimize(); await delay(interval); w.restore(); break;
      case "fullscreen":
        w.setFullScreen(true);
        if (process.platform === "darwin") await until(() => w.isFullScreen());
        await delay(interval);
        w.setFullScreen(false);
        if (process.platform === "darwin") await until(() => !w.isFullScreen());
        break;
      case "sleep": powerMonitor.emit("suspend"); powerMonitor.emit("resume"); break;
      case "offline": {
        const online = net.isOnline;
        net.isOnline = () => false;
        powerMonitor.emit("resume");
        await delay(interval);
        net.isOnline = online;
        powerMonitor.emit("resume");
        break;
      }
      case "ipc": {
        if (!state.draft) await type(w);
        const execute = view.executeJavaScriptInIsolatedWorld.bind(view);
        let calls = 0;
        view.executeJavaScriptInIsolatedWorld = async (...args) => {
          const result = await execute(...args);
          await delay(++calls === 1 ? 50 : 1);
          return result;
        };
        const order = [];
        const ask = id => confirmLeave(w).then(d => { order.push(id); return d; });
        assert.deepEqual(await Promise.all([ask(1), ask(2)]), ["cancel", "cancel"]);
        assert.deepEqual(order, [2, 1]);
        view.executeJavaScriptInIsolatedWorld = execute;
        break;
      }
      case "cancel-quit":
      case "cancel-update":
      case "cancel-switch": {
        const editors = live();
        assert.equal(editors.length, 2);
        for (const editor of editors) editor.show();
        const probe = (await import("./quota.mjs")).observeQuota(runtime, editors);
        await delay(250);
        probe.record("before");
        if (op === "cancel-update") {
          const { prepareRestart, cancelUpdateRestart } = await import("../../../dist/update-restart.js");
          let rechecked = false;
          const installed = await prepareRestart(runtime, editors[0], async () => {
            rechecked = true;
            assert.ok(probe.record("cancel-update").every(s => !s.enabled));
            cancelUpdateRestart(runtime);
            return () => assert.fail("unexpected install");
          }, () => assert.fail("unexpected commit"));
          assert.ok(rechecked && !installed);
        } else {
          await type(editors[1]);
          const calls = logins;
          if (op === "cancel-quit") app.quit();
          else { target = "B"; windows.get(editors[0]).login(true); }
          await until(() => prompts > before && settled() && runtime.getState().quit.phase === "Idle");
          assert.equal(prompts, before + 1);
          if (op === "cancel-switch") assert.equal(logins, calls + 1);
          assert.equal(await read(editors[1]), "x");
        }
        await probe.verify(editors.map(editor => windows.get(editor).draft));
        for (const editor of editors) windows.get(editor).draft = "";
        break;
      }
      case "full":
      case "slow": {
        // Enter through ordinary quit, with clean editors and an outstanding WAL checkpoint.
        assert.ok(live().every(editor => !windows.get(editor).draft));
        for (const editor of live()) editor.show();
        const probe = op === "full" ? (await import("./quota.mjs")).observeQuota(runtime, live()) : undefined;
        if (probe) { await delay(250); probe.record("before"); }
        const checkpoint = runtime.shellStore.checkpointWal.bind(runtime.shellStore);
        let attempts = 0;
        runtime.shellStore.checkpointWal = () => {
          attempts++;
          probe?.record("ENOSPC");
          if (op === "full") throw Object.assign(Error("disk full"), { code: "ENOSPC" });
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 125);
          return { busy: 1 };
        };
        app.quit();
        app.quit();
        await until(() => prompts > before && runtime.getState().quit.phase === "Idle");
        runtime.shellStore.checkpointWal = checkpoint;
        await probe?.verify();
        // AppKit may finish re-enabling sibling windows on its next event loop.
        // Record the immediate state as well as the bounded user-visible outcome.
        if (!live().every(editor => editor.isEnabled())) console.log("OBSERVED deferred-enable");
        try { await until(() => live().every(editor => editor.isEnabled())); }
        catch (error) {
          const states = live().map(editor => editor.isEnabled() ? "enabled" : "disabled");
          console.log("FAIL " + op + "." + states.join("."));
          throw error;
        }
        assert.equal(attempts, 1);
        assert.equal(prompts, before + 1);
        break;
      }
      case "update": await (await import("./feed.mjs")).update(live(), runtime, ["server", "oversize", "json", "stall"][n % 4]); break;
      case "generate": assert.equal(verifyGeneration(generation(n)), "SUCCEEDED"); break;
      case "download": {
        const path = join(root, "download-" + files.length);
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
        view.session.emit("will-download", { preventDefault() {} }, {
          getInitiatorOrigin: () => new URL(studio).origin, getURL: () => runtime.manifest.storageOrigins[0] + "/file",
          getFilename: () => "fixture",
        }, view);
        await until(() => existsSync(path));
        files.push(path);
        break;
      }
      default: throw Error("unknown action");
    }
    await until(settled);
    assert.equal(errors, 0);
    assert.equal(runtime.getState().session.activeAccountId, current, "owner");
    assert.equal(runtime.getState().quit.phase, "Idle", "quit unavailable");
    assert.equal(live().length, count, "window count");
    for (const [editor, model] of windows) {
      assert.ok(editor.isEnabled());
      assert.equal(identities.get(editor.webContents.session), current, "partition");
      assert.equal(await editor.webContents.executeJavaScript("document.querySelector('output').innerText"), current);
      assert.equal(await read(editor), model.draft, "draft");
    }
    for (const path of files) assert.equal(readFileSync(path, "utf8"), "local payload");
  }
  action = "exit";
  // A vetoed close can prompt again after the retention assertions and cleanup.
  if (trace.some(([op]) => op === "late-close")) discard = true;
  snapshot(app, root);
  for (const w of live()) await clear(w);
  server.close();
  app.on("will-quit", () => {
    if (runtime.getState().quit.phase === "Terminated" && !live().length) console.log("PASS sequence");
  });
  app.quit();
}
run().catch(error => { console.log("FAIL " + action + "." + (error.stack.match(/sequence.mjs:(\d+)/)?.[1] ?? "unknown")); console.error(error); app.exit(1); });
