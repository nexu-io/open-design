// Run one mode per Electron process. All data, including the browser callback, stays local.
import { app, BrowserWindow, dialog, shell } from "electron";
import assert from "node:assert/strict";
import { get } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { bootstrapDesktopShell } from "../dist/main.js";
import { openAccountWindows } from "../dist/account-windows.js";
import { deriveAccountKey } from "@open-design/desktop-adapters";

const mode = process.argv.at(-1);
const root = process.env.OD_SMOKE_ROOT;
app.setPath("userData", root);
const exit = app.exit.bind(app);
const fixture = fileURLToPath(new URL("./editor-fixture.html", import.meta.url));
const disk = () => JSON.parse(readFileSync(join(root, "studio-profiles.json"), "utf8")).data;
const gate = Promise.withResolvers(), started = Promise.withResolvers(), done = Promise.withResolvers();
let runtime, login, win, account = "A", prompts = 0, opens = 0;
const log = [];
const state = () => runtime.getState().session;
const snapshot = () => [state().phase, state().activeAccountId, disk().active];
shell.openExternal = url => new Promise((resolve, reject) => {
  const params = new URL(url).searchParams;
  const target = new URL(params.get("redirect_uri"));
  target.searchParams.set("code", "test");
  target.searchParams.set("state", params.get("state"));
  get(target, { headers: { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" } }, res => {
    res.resume();
    resolve();
  }).on("error", reject);
});
dialog.showErrorBox = () => {};
dialog.showMessageBoxSync = () => {
  prompts++;
  if (mode === "quit-during-commit") return 1;
  return mode === "discard-loop" && prompts <= 2 ? 2 : 0;
};
app.on("session-created", profile => {
  profile.webRequest.onBeforeRequest({ urls: ["https://*/*", "http://*/*"] }, (_, cb) => cb({ cancel: true }));
  const set = profile.cookies.set.bind(profile.cookies);
  profile.fetch = async url => {
    if (url.endsWith("/exchange")) {
      await set({ url: "https://open-design.ai/studio/", name: "om_session", value: "fixture-" + account,
        httpOnly: true, secure: true, path: "/studio", expirationDate: Date.now() / 1000 + 300 });
      return Response.json({ ok: true, user: { id: account }, workspaceId: "w" });
    }
    return Response.json({ authenticated: true, user: { id: account }, activeWorkspaceId: "w" });
  };
  if (!profile.storagePath) return;
  profile.cookies.set = async cookie => {
    log.push("commit:" + state().phase);
    if (mode === "kill-before-commit") process.kill(process.pid, "SIGKILL");
    if ((mode === "owner-hijack" && account === "A") || (mode === "commit-fail" && account === "B")) throw Error("disk");
    if (mode === "discard-loop" || (mode === "quit-during-commit" && account === "B")) {
      started.resolve();
      await gate.promise;
    }
    return set(cookie);
  };
});
async function check() {
  runtime = bootstrapDesktopShell(root);
  const load = runtime.shellStore.loadOutbox.bind(runtime.shellStore);
  runtime.shellStore.loadOutbox = async id => {
    log.push("hydrate:" + id);
    if (mode === "hydrate-fail" && id === "B") throw Error("load");
    return load(id);
  };
  await openAccountWindows(root, runtime, (profile, action) => {
    login = action;
    win = new BrowserWindow({ show: false, webPreferences: { session: profile } });
    log.push("window:" + state().phase);
    return { win, open() { opens++; void win.loadFile(fixture); } };
  });
  await win.webContents.executeJavaScript("ready.then(() => true)");
  const guest = win.webContents.session;
  if (mode === "restart-guest") {
    assert.equal(disk().owner, null);
    account = "B";
  } else {
    await win.webContents.executeJavaScript("localStorage.draft='guest'");
    guest.flushStorageData();
  }
  if (mode === "interim-stuck") {
    const loadURL = win.loadURL.bind(win);
    win.loadURL = async url => {
      await loadURL(url);
      if (!decodeURIComponent(url).includes("Signing in")) return;
      const view = win.webContents;
      const loading = view.isLoadingMainFrame.bind(view);
      view.isLoadingMainFrame = () => true;
      win.close();
      await delay(100);
      view.isLoadingMainFrame = loading;
    };
  }
  login();
  if (mode === "discard-loop") {
    await started.promise;
    app.quit = () => done.resolve(0);
    app.exit = code => done.resolve(code);
    win.close();
    const result = await Promise.race([done.promise, delay(4500, "timeout")]);
    assert.deepEqual([prompts, runtime.getState().quit.phase, win.isDestroyed(), result], [1, "Terminated", true, 0]);
    return;
  }
  await delay(600);
  if (mode === "interim-stuck") {
    assert.deepEqual([prompts, opens, ...snapshot()], [1, 2, "Active", "A", "A"]);
    assert.ok(win.isEnabled());
    return;
  }
  if (mode === "owner-hijack" || mode === "restart-guest") {
    if (mode === "owner-hijack") {
      assert.deepEqual([disk().owner, ...snapshot()], [null, "SignedOut", null, null]);
      account = "B";
      login();
      await delay(550);
    }
    assert.equal(win.webContents.session, guest);
    assert.equal(await win.webContents.executeJavaScript("localStorage.draft"), "guest");
    assert.equal(disk().owner, deriveAccountKey("B"));
    assert.deepEqual(snapshot(), ["Active", "B", "B"]);
    return;
  }
  assert.deepEqual(snapshot(), ["Active", "A", "A"]);
  log.length = 0;
  const flush = guest.flushStorageData.bind(guest);
  guest.flushStorageData = () => { log.push("storage:" + state().phase); flush(); };
  const cookies = guest.cookies.flushStore.bind(guest.cookies);
  guest.cookies.flushStore = () => {
    const effects = runtime.dispatch({ type: "OUTBOX_EVENT", outboxId: "job-1", monotonicNowMs: Math.round(performance.now()),
      event: { kind: "START", accountId: "A", bindRequestId: "r2", expectedRevision: "7" } });
    log.push("cookies:" + state().phase + ":" + effects.length);
    return cookies();
  };
  account = "B";
  login();
  if (mode === "quit-during-commit") {
    await started.promise;
    app.quit = () => done.resolve(0);
    app.exit = code => done.resolve(code);
    if (mode === "quit-during-commit") win.webContents.isLoadingMainFrame = () => true;
    win.close();
    await delay(200);
    gate.resolve();
    assert.equal(await done.promise, 0);
    assert.equal(runtime.getState().quit.phase, "Terminated");
    assert.equal(state().activeAccountId, disk().active);
    assert.notEqual(disk().active, "B");
  } else {
    await delay(600);
    if (mode === "outbox-during-drain") {
      assert.deepEqual(log, ["storage:Draining", "cookies:Draining:0", "commit:Hydrating", "window:Hydrating", "hydrate:B"]);
      assert.deepEqual(snapshot(), ["Active", "B", "B"]);
    } else {
      assert.deepEqual(snapshot(), ["SignedOut", null, null]);
      assert.equal(opens, 2);
      assert.match(win.webContents.getURL(), /^data:/);
      assert.equal(win.isEnabled(), true);
    }
  }
}
app.whenReady().then(check).then(() => {
  console.log("PASS transition", mode, JSON.stringify(log));
  exit(0);
}).catch(error => { console.error(error, log); exit(1); });
