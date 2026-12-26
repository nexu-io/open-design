import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { deriveAccountKey } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../dist/main.js";

// Supply the browser boundary and an already verified login. Use the real
// account, quit and close handlers, kernel, profile file and SQLite store.
const native = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from "node:events";
  export const app = new EventEmitter(), powerMonitor = new EventEmitter();
  export const Menu = {}, dialog = {}, shell = {}, session = {}, net = {}, BrowserWindow = {}, utilityProcess = {}, powerSaveBlocker = {};
  export class Notification extends EventEmitter {
    static isSupported() { return true; }
    show() { app.note = this; }
    close() { this.closed = true; }
  }
  export const requestLogin = () => app.candidate;
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "electron" || name === "./login-action.js" ? { url: native, shortCircuit: true } : next(name, context);
  },
});
const { app, dialog, session, powerMonitor, powerSaveBlocker, net } = await import(native);
const { openAccountWindows } = await import("../dist/account-windows.js");
const { attachStudio, studio } = await import("../dist/studio.js");
hooks.deregister();

async function setup(t: TestContext, withStudio = false) {
  net.isOnline = () => true;
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "account-switch-")));
  const runtime = bootstrapDesktopShell(root);
  const events = new EventEmitter();
  const profiles = new Map();
  const log: string[] = [];
  const state = () => runtime.getState().session;
  const disk = () => JSON.parse(readFileSync(join(root, "studio-profiles.json"), "utf8")).data;
  const snapshot = () => [state().phase, state().activeAccountId, disk().active];
  const quit = () => app.emit("before-quit", { preventDefault() {} });
  const exited = Promise.withResolvers<number>();
  app.exit = exited.resolve;
  app.quit = () => exited.resolve(0);
  app.getLocale = () => "en";
  app.getPath = () => join(root, "profile");
  dialog.showMessageBoxSync = () => 1;
  dialog.showErrorBox = () => events.emit("error", Error("Unexpected sign-in failure"));
  session.fromPartition = (name: string) => {
    if (!profiles.has(name)) profiles.set(name, Object.assign(new EventEmitter(), {
      name, registerPreloadScript() {}, webRequest: { onHeadersReceived() {} },
      cookies: { async remove() {}, async flushStore() {} },
      flushStorageData() {}, async closeAllConnections() {},
    }));
    return profiles.get(name);
  };
  t.after(() => {
    app.removeAllListeners();
    powerMonitor.removeAllListeners();
    runtime.appScope.dispose();
    rmSync(root, { recursive: true, force: true });
  });

  let login: () => void;
  let current;
  await openAccountWindows(root, runtime, (profile, signIn, ready) => {
    login = signIn;
    log.push("window:" + state().phase);
    let destroyed = false, url = "";
    const win = Object.assign(new EventEmitter(), {
      webContents: Object.assign(new EventEmitter(), {
        setWindowOpenHandler() {},
        reload() { log.push("reload:" + url); },
        async loadURL(next: string) { url = next; log.push("load:" + next); },
        id: log.length, session: profile, isCrashed: () => false, isLoadingMainFrame: () => true,
        isDestroyed: () => destroyed, getURL: () => url, navigationHistory: { clear() {} },
      }),
      isDestroyed: () => destroyed, destroy() { destroyed = true; win.emit("closed"); },
      show() {}, setEnabled() {},
      async loadURL(next: string) {
        url = next;
        if (decodeURIComponent(url).includes("Signing in")) events.emit("interim");
        else events.emit("recovery");
      },
    });
    current = win;
    const open = withStudio ? attachStudio(win, true, signIn, false, undefined, undefined, ready) : undefined;
    if (withStudio) t.after(() => { if (!destroyed) win.destroy(); });
    return { win, open: () => { open?.(); events.emit("open", profile); } };
  });
  function download(cancel: () => void) {
    const win = current;
    const url = win.webContents.getURL;
    win.webContents.getURL = () => "https://open-design.ai/studio/";
    const item = Object.assign(new EventEmitter(), {
      setSaveDialogOptions() {}, getFilename: () => "output",
      getURL: () => "blob:https://open-design.ai/id", getInitiatorOrigin: () => "https://open-design.ai",
      getTotalBytes: () => 100, getReceivedBytes: () => 50, getSavePath: () => import.meta.filename,
      isPaused: () => false, cancel,
    });
    win.webContents.session.emit("will-download", { preventDefault: assert.fail }, item, win.webContents);
    win.webContents.getURL = url;
    return item;
  }
  async function attempt(id: string, expected = "open", commit = async () => {}) {
    const ready = once(events, expected);
    app.candidate = { accountId: id, async commit() { log.push("commit:" + state().phase); await commit(); } };
    login();
    const [profile] = await ready;
    await tick();
    return profile;
  }
  return { attempt, download, state, disk, snapshot, quit, events, runtime, log, exited: exited.promise, window: () => current };
}

const budget = { timeout: 7000 };
it("blocks old START throughout storage drain and commits only after revocation", budget, async t => {
  const f = await setup(t);
  const a = await f.attempt("A");
  f.log.length = 0;
  a.flushStorageData = () => f.log.push("storage:" + f.state().phase);
  a.cookies.flushStore = async () => {
    const effects = f.runtime.dispatch({ type: "OUTBOX_EVENT", outboxId: "job", monotonicNowMs: Math.round(performance.now()),
      event: { kind: "START", accountId: "A", bindRequestId: "r2", expectedRevision: "7" } });
    f.log.push("cookies:" + f.state().phase + ":" + effects.length);
  };
  const load = f.runtime.shellStore.loadOutbox.bind(f.runtime.shellStore);
  f.runtime.shellStore.loadOutbox = id => { f.log.push("hydrate:" + id); return load(id); };
  const b = await f.attempt("B");
  assert.notEqual(a, b);
  assert.deepEqual(f.log, ["storage:Draining", "cookies:Draining:0", "commit:Hydrating", "window:Hydrating", "hydrate:B"]);
  assert.deepEqual(f.snapshot(), ["Active", "B", "B"]);
});

for (const failure of ["commit", "hydrate"]) it(`returns to signed out on B ${failure} failure`, budget, async t => {
  const f = await setup(t);
  await f.attempt("A");
  const fail = async () => { throw Error("storage unavailable"); };
  if (failure === "hydrate") f.runtime.shellStore.loadOutbox = fail;
  await f.attempt("B", "recovery", failure === "commit" ? fail : undefined);
  assert.deepEqual(f.snapshot(), ["SignedOut", null, null]);
  assert.match(f.window().webContents.getURL(), /^data:/);
});

for (const failure of ["commit", "hydrate"]) it(`preserves downloads but retires old notices on failed account ${failure}`, budget, async t => {
  const f = await setup(t);
  const profile = await f.attempt("A");
  const win = f.window();
  const bars: number[] = [];
  let stops = 0, cancelled = 0, focused = 0;
  powerSaveBlocker.start = () => 1;
  powerSaveBlocker.stop = () => stops++;
  Object.assign(win, {
    isFocused: () => false, isMinimized: () => false, focus: () => focused++,
    setProgressBar: (value: number) => bars.push(value),
  });
  f.download(() => cancelled++).emit("done", {}, "completed");
  const note = app.note;
  const active = f.download(() => cancelled++);
  let atCommit;
  profile.closeAllConnections = () => assert.fail("cannot disconnect an active download");
  if (failure === "hydrate") f.runtime.shellStore.loadOutbox = () => { throw Error("storage unavailable"); };
  await f.attempt("B", "recovery", async () => {
    atCommit = [bars.at(-1), stops, cancelled, note.closed];
    if (failure === "commit") throw Error("storage unavailable");
  });
  assert.deepEqual(atCommit, [0.5, 1, 0, true]);
  assert.equal(cancelled, 0);
  active.emit("done", {}, "completed");
  assert.equal(stops, 2);
  assert.equal(app.note, note);
  note.emit("click");
  assert.equal(focused, 0);
  assert.deepEqual(f.snapshot(), ["SignedOut", null, null]);
});

it("allows B to inherit the guest partition after A fails to commit", budget, async t => {
  const f = await setup(t);
  const guest = f.window().webContents.session;
  await f.attempt("A", "recovery", async () => { throw Error("disk"); });
  assert.equal(f.disk().owner, null);
  assert.equal(await f.attempt("B"), guest);
  assert.equal(f.disk().owner, deriveAccountKey("B"));
  assert.deepEqual(f.snapshot(), ["Active", "B", "B"]);
});

it("resumes the verified login when quit is cancelled during the interim navigation", budget, async t => {
  const f = await setup(t);
  let prompts = 0;
  dialog.showMessageBoxSync = () => ++prompts === 1 ? 1 : 0;
  f.events.once("interim", f.quit);
  await f.attempt("A");
  assert.equal(prompts, 2);
  assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
  assert.equal(f.runtime.getState().quit.phase, "Idle");
});

for (const discard of [false, true]) it(discard ? "discards a stalled cookie write with one prompt" :
  "does not persist B when quitting during its cookie write", budget, async t => {
  const f = await setup(t);
  await f.attempt("A");
  const gate = Promise.withResolvers<void>();
  let prompts = 0;
  dialog.showMessageBoxSync = (_, options) => options.buttons.length === 3 ? (++prompts === 1 ? 2 : 0) : 1;
  const closed = f.attempt("B", "committing", async () => { f.events.emit("committing"); await gate.promise; });
  await closed;
  f.quit();
  await tick();
  assert.equal(f.runtime.getState().quit.phase, "FlushDrafts");
  if (!discard) gate.resolve();
  assert.equal(await f.exited, 0);
  assert.equal(prompts, Number(discard));
  assert.equal(f.window().isDestroyed(), true);
  assert.equal(f.runtime.getState().quit.phase, "Terminated");
  assert.equal(f.state().activeAccountId, null);
  assert.equal(f.disk().active, null);
});

it("refreshes a verified active account without retiring a non-Studio document", budget, async t => {
  const f = await setup(t);
  await f.attempt("A");
  const win = f.window();
  f.log.length = 0;
  dialog.showMessageBoxSync = () => { f.log.push("prompt"); return 1; };
  f.events.on("interim", () => f.log.push("retired"));
  f.events.on("open", () => f.log.push("opened"));
  await f.attempt("A", "refreshed", async () => { f.events.emit("refreshed"); });
  assert.deepEqual(f.log, ["commit:Active"]);
  assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
  assert.equal(f.window(), win);
});

for (const action of ["close", "quit", "switch"]) it(action + " asks about edits first and defaults to waiting for downloads", budget, async t => {
  const f = await setup(t);
  await f.attempt("A");
  const win = f.window();
  let cancelled = 0;
  f.download(() => cancelled++);
  f.download(() => cancelled++);
  const prompts: Electron.MessageBoxSyncOptions[] = [];
  dialog.showMessageBoxSync = (_, options) => {
    prompts.push(options);
    if (prompts.length === 2) f.events.emit("waiting");
    return prompts.length === 1 ? 1 : options.cancelId;
  };
  if (action === "switch") {
    f.events.once("open", () => f.events.emit("waiting"));
    await f.attempt("B", "waiting");
  } else {
    if (action === "quit") f.quit();
    else win.emit("close", { preventDefault() {} });
    await tick();
    await tick();
  }
  assert.match(prompts[0].message, /unsent/);
  assert.match(prompts[1].message, /2 downloads/);
  assert.equal(prompts[1].defaultId, 0);
  assert.equal(prompts[1].cancelId, 0);
  assert.equal(cancelled, 0);
  assert.equal(win.isDestroyed(), false);
  assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
  if (action === "switch") {
    dialog.showMessageBoxSync = () => 1;
    await f.attempt("B");
  } else {
    dialog.showMessageBoxSync = () => 1;
    f.quit();
    assert.equal(await f.exited, 0);
  }
  assert.equal(cancelled, 2);
});

it("does not apply quit consent to a replacement download with the same count", budget, async t => {
  const f = await setup(t);
  await f.attempt("A");
  let cancelled = 0;
  const first = f.download(() => cancelled++);
  dialog.showMessageBoxSync = (_, options) => {
    if (options.message.includes("download")) {
      first.emit("done", {}, "cancelled");
      f.download(() => cancelled++);
    }
    return 1;
  };
  f.quit();
  await tick();
  await tick();
  assert.equal(f.runtime.getState().quit.phase, "Idle");
  assert.equal(cancelled, 0);
});

for (const fail of [true, false]) it("pending save after account " + (fail ? "failure" : "success"), budget, async t => {
  const f = await setup(t);
  const profile = await f.attempt("A");
  const win = f.window();
  const url = win.webContents.getURL;
  win.webContents.getURL = () => "https://open-design.ai/studio/";
  const save = Promise.withResolvers<{ canceled: boolean }>();
  dialog.showSaveDialog = () => save.promise;
  let errors = 0;
  dialog.showErrorBox = () => errors++;
  profile.emit("will-download", { preventDefault() {} }, {
    getURL: () => "https://assets.open-design.ai/file", getInitiatorOrigin: () => "https://open-design.ai",
    getFilename: () => "export.txt",
  }, win.webContents);
  win.webContents.getURL = url;
  await f.attempt("B", fail ? "recovery" : "open", async () => { if (fail) throw Error("disk"); });
  save.reject(Error("destination unavailable"));
  await tick();
  assert.equal(errors, 0);
});

it("suspends A's queue on B failure and resumes only on return to A", budget, async t => {
  const f = await setup(t);
  const profile = await f.attempt("A");
  const win = f.window();
  Object.assign(win, { isFocused: () => false, setProgressBar() {} });
  app.note = undefined;
  let cancelled = 0;
  const active = f.download(() => cancelled++);
  const url = win.webContents.getURL;
  win.webContents.getURL = () => "https://open-design.ai/studio/";
  const first = Promise.withResolvers<{ canceled: boolean }>();
  let prompts = 0;
  dialog.showSaveDialog = async () => ++prompts === 1 ? first.promise : { canceled: true };
  for (const n of [1, 2]) profile.emit("will-download", { preventDefault() {} }, {
    getURL: () => "https://assets.open-design.ai/" + n, getInitiatorOrigin: () => "https://open-design.ai",
    getFilename: () => "asset" + n,
  }, win.webContents);
  win.webContents.getURL = url;
  await f.attempt("B", "recovery", async () => { throw Error("storage unavailable"); });
  first.resolve({ canceled: true });
  await tick();
  assert.equal(prompts, 1);
  assert.equal(cancelled, 0);
  await f.attempt("A");
  assert.equal(prompts, 2);
  assert.equal(cancelled, 0);
  active.emit("done", {}, "completed");
  assert.equal(app.note, undefined);
});

it("never renews notice eligibility when an old direct item restarts on recovery", budget, async t => {
  const f = await setup(t);
  await f.attempt("A");
  Object.assign(f.window(), { isFocused: () => false, setProgressBar() {} });
  app.note = undefined;
  const active = f.download(assert.fail);
  await f.attempt("B", "recovery", async () => { throw Error("storage unavailable"); });
  active.emit("updated", {}, "interrupted");
  active.emit("updated", {}, "progressing");
  active.emit("done", {}, "completed");
  assert.equal(app.note, undefined);
});

it("renews a clean editor check after slow download consent", budget, async t => {
  const f = await setup(t);
  const win = f.window();
  win.webContents.isLoadingMainFrame = () => false;
  let prompts = 0;
  const now = performance.now.bind(performance);
  t.mock.method(performance, "now", () => now() + prompts * 10000);
  let cancelled = 0;
  f.download(() => cancelled++);
  dialog.showMessageBoxSync = () => { prompts++; return 1; };
  f.quit();
  await tick();
  await tick();
  await tick();
  assert.equal(prompts, 1);
  assert.equal(cancelled, 1);
  assert.equal(await f.exited, 0);
});

async function expired(t: TestContext, path = "project/p_1-2/?private=value#fragment", status = 401) {
  const f = await setup(t, true);
  await f.attempt("A");
  const view = f.window().webContents;
  view.isLoadingMainFrame = () => false;
  f.log.length = 0;
  view.emit("did-navigate", {}, studio + path, status);
  return { ...f, view, page: view.getURL() };
}

it("offers sign-in for a Studio 401 and restores only the project after the same account commits", budget, async t => {
  const f = await expired(t);
  const html = decodeURIComponent(f.page);
  assert.match(html, /登录已过期，请重新登录/);
  assert.doesNotMatch(html, /检查网络|private|fragment|p_1/);
  const url = html.match(/href="([^"]+)">重新登录</)?.[1];
  assert.equal(url, studio + "auth/login");
  let prevented = false;
  const gate = Promise.withResolvers<void>();
  app.candidate = { accountId: "A", commit: () => gate.promise };
  f.view.emit("will-navigate", { url, preventDefault() { prevented = true; }, isMainFrame: true });
  await tick();
  assert.equal(prevented, true);
  assert.equal(f.view.getURL(), f.page);
  gate.resolve();
  await tick();
  assert.equal(f.view.getURL(), studio + "project/p_1-2");
});

it("reloads the live editor after consent without stopping a download", budget, async t => {
  const f = await setup(t, true);
  await f.attempt("A");
  const view = f.window().webContents;
  await view.loadURL(studio + "editor/p");
  f.download(() => assert.fail("download cancelled"));
  f.log.length = 0;
  dialog.showMessageBoxSync = () => { f.log.push("discard"); return 1; };
  view.reload = () => { f.log.push("reload"); f.events.emit("reloaded"); };
  await f.attempt("A", "written", async () => { f.events.emit("written"); });
  assert.deepEqual(f.log, ["commit:Active"]);
  view.isLoadingMainFrame = () => false;
  const reloaded = once(f.events, "reloaded");
  assert.ok(view.listenerCount("did-stop-loading") > 0, "wait for the active document");
  view.emit("did-stop-loading");
  await reloaded;
  assert.deepEqual(f.log, ["commit:Active", "discard", "reload"]);
});

it("opens home in the new account without replaying an expired project", budget, async t => {
  const f = await expired(t);
  await f.attempt("B");
  assert.equal(f.window().webContents.getURL(), studio);
  assert.deepEqual(f.snapshot(), ["Active", "B", "B"]);
  assert.ok(!f.log.some(line => line.includes("project/")));
});

for (const path of ["settings/general", "project/a/b", "project/%41", "project/" + "x".repeat(129)]) {
  it("falls back to home for a non-project or noncanonical path: " + path.slice(0, 24), budget, async t => {
    const f = await expired(t, path);
    await f.attempt("A", "refreshed", async () => { f.events.emit("refreshed"); });
    assert.equal(f.view.getURL(), studio);
  });
}

for (const status of [500, 503]) it("explains HTTP " + status + " without retrying on resume or sign-in", budget, async t => {
  const f = await expired(t, "project/p", status);
  assert.match(decodeURIComponent(f.page), /服务器/);
  powerMonitor.emit("resume");
  assert.equal(f.view.getURL(), f.page);
  await f.attempt("A", "refreshed", async () => { f.events.emit("refreshed"); });
  assert.equal(f.view.getURL(), f.page);
});

it("retries the canonical editor after a successful refresh on network recovery", budget, async t => {
  const f = await expired(t, "editor/p/?private=value#fragment", 404);
  assert.match(decodeURIComponent(f.page), /检查网络/);
  await f.attempt("A", "refreshed", async () => { f.events.emit("refreshed"); });
  assert.equal(f.view.getURL(), studio + "editor/p");
});

it("allows retry after a cancelled or failed refresh without navigating early", budget, async t => {
  const f = await expired(t);
  app.candidate = undefined;
  const click = () => f.view.emit("will-navigate", { url: studio + "auth/login", preventDefault() {} });
  click();
  await tick();
  assert.equal(f.view.getURL(), f.page);
  dialog.showErrorBox = () => f.events.emit("failed");
  await f.attempt("A", "failed", async () => { throw Error("fixture"); });
  assert.equal(f.view.getURL(), f.page);
  await f.attempt("A", "refreshed", async () => { f.events.emit("refreshed"); });
  assert.equal(f.view.getURL(), studio + "project/p_1-2");
});

for (const pending of [true, false]) it("leaves a newer navigation alone, pending=" + pending, budget, async t => {
  const f = await expired(t);
  await f.attempt("A", "refreshed", async () => {
    if (pending) f.view.isLoadingMainFrame = () => true;
    else {
      await f.view.loadURL(studio + "project/other");
      f.view.emit("did-navigate", {}, f.view.getURL(), 200);
    }
    f.events.emit("refreshed");
  });
  assert.equal(f.view.getURL(), pending ? f.page : studio + "project/other");
});

it("never replays a project from the separate apps origin", budget, async t => {
  const f = await expired(t);
  f.view.emit("did-navigate", {}, "https://apps.open-design.ai/studio/project/other", 401);
  const page = f.view.getURL();
  assert.match(decodeURIComponent(page), /检查网络/);
  await f.attempt("A", "refreshed", async () => { f.events.emit("refreshed"); });
  assert.equal(f.view.getURL(), studio);
});

it("offers a neutral retry for SQLite CANTOPEN on a writable volume without exposing the file", async t => {
  const { retryStartup } = await import("../dist/startup-storage.js");
  const root = mkdtempSync(join(tmpdir(), "startup-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  app.getPath = () => join(root, "profile");
  app.getLocale = () => "en";
  dialog.showMessageBoxSync = options => {
    assert.match(options.detail, /could not open|无法打开/i);
    assert.doesNotMatch(options.detail, /private|permission|space|read-only/i);
    return 0;
  };
  assert.equal(await retryStartup({ code: "ERR_SQLITE_ERROR", errcode: 14, message: "private" }, root), true);
  assert.equal(await retryStartup(Error("unrelated"), root), false);
});

for (const [code, detail] of [["ENOSPC", "space"], ["EROFS", "read-only"], ["EACCES", "permission"]]) {
  it("retries first profile creation after " + code + " before opening any window", async t => {
    const { SafeJsonFile } = await import("@open-design/desktop-adapters");
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "profile-retry-")));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const runtime = bootstrapDesktopShell(root);
    t.after(() => runtime.appScope.dispose());
    app.getPath = () => join(root, "profile");
    app.getLocale = () => "en";
    let prompts = 0;
    dialog.showMessageBoxSync = options => {
      assert.ok(options.detail.includes(detail));
      assert.deepEqual(options.buttons, ["Retry", "Quit"]);
      assert.equal(options.cancelId, 1);
      return prompts++;
    };
    t.mock.method(SafeJsonFile.prototype, "write", () => { throw Object.assign(Error("private"), { code }); });
    await assert.rejects(openAccountWindows(root, runtime, assert.fail), { code });
    assert.equal(prompts, 2);
  });
}

for (const [code, message] of [[-200, /证书/], [-202, /证书/], [-201, /系统日期.*自动对时/], [-130, /代理/], [-111, /代理/]] as const) {
  it("explains Studio error " + code + " without automatic retries", budget, async t => {
    const f = await expired(t, "project/p", 200);
    f.view.emit("did-fail-load", {}, code, "", studio + "project/p?private", true);
    const page = f.view.getURL();
    assert.match(decodeURIComponent(page), message);
    assert.doesNotMatch(decodeURIComponent(page), /private/);
    powerMonitor.emit("resume");
    assert.equal(f.view.getURL(), page);
  });
}

it("retries only a failed project on resume and stops after three attempts", budget, async t => {
  const f = await expired(t, "project/p", 200);
  const project = studio + "project/p_1-2";
  const fail = () => f.view.emit("did-fail-load", {}, -106, "", project + "/?private#fragment", true);
  for (let i = 0; i < 3; i++) {
    fail();
    const page = f.view.getURL();
    assert.doesNotMatch(decodeURIComponent(page), /private|fragment|p_1/);
    f.view.emit("did-navigate", {}, page, -1);
    powerMonitor.emit("resume");
    assert.equal(f.view.getURL(), project);
  }
  fail();
  const last = f.view.getURL();
  powerMonitor.emit("resume");
  assert.equal(f.view.getURL(), last);
  await f.attempt("B");
  powerMonitor.emit("resume");
  assert.equal(f.window().webContents.getURL(), studio);
});

it("retries on reconnect but leaves a denied project and a live editor alone", budget, async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = await expired(t, "project/p", 200);
  let online = false;
  net.isOnline = () => online;
  const project = studio + "project/p";
  f.view.emit("did-fail-load", {}, -106, "", project, true);
  t.mock.timers.tick(3000);
  assert.match(f.view.getURL(), /^data:/);
  online = true;
  t.mock.timers.tick(3000);
  assert.equal(f.view.getURL(), project);
  f.view.emit("did-navigate", {}, project, 403);
  const denied = f.view.getURL();
  assert.match(decodeURIComponent(denied), /权限/);
  assert.match(decodeURIComponent(denied), /打开 Studio/);
  powerMonitor.emit("resume");
  t.mock.timers.tick(30000);
  assert.equal(f.view.getURL(), denied);
  await f.view.loadURL(project);
  f.view.emit("did-navigate", {}, project, 200);
  f.log.length = 0;
  powerMonitor.emit("resume");
  t.mock.timers.tick(30000);
  assert.deepEqual(f.log, []);
});

it("retires a pending offline retry before another account can resume", budget, async t => {
  const f = await expired(t, "project/p", 200);
  f.view.emit("did-fail-load", {}, -106, "", studio + "project/old", true);
  const switching = f.attempt("B");
  // requestLogin has started, but the outgoing document is still visible.
  powerMonitor.emit("resume");
  await switching;
  powerMonitor.emit("resume");
  assert.equal(f.window().webContents.getURL(), studio);
  assert.ok(!f.log.some(line => line.includes("project/old")));
});

it("keeps manual retry on the canonical project and never replays a subframe", budget, async t => {
  const f = await expired(t, "project/p", 200);
  const project = studio + "project/active";
  f.view.emit("did-fail-load", {}, -106, "", project + "?private#state", true);
  f.view.emit("did-fail-load", {}, -106, "", studio + "project/frame", false);
  let prevented = false;
  f.view.emit("will-navigate", { url: studio, preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(f.view.getURL(), project);
});

for (const initial of ["certificate", "exhausted"]) {
  it("gives a manual retry a fresh budget after " + initial, budget, async t => {
    const f = await expired(t, "project/p", 200);
    const project = studio + "project/p";
    const fail = (code: number) => f.view.emit("did-fail-load", {}, code, "", project, true);
    if (initial === "certificate") fail(-201);
    else {
      for (let i = 0; i < 3; i++) {
        fail(-106);
        powerMonitor.emit("resume");
      }
      fail(-106);
    }
    f.log.length = 0;
    f.view.emit("will-navigate", { url: studio, preventDefault() {} });
    assert.equal(f.view.getURL(), project);
    for (let i = 0; i < 4; i++) {
      fail(-106);
      powerMonitor.emit("resume");
    }
    assert.equal(f.log.filter(line => line === "load:" + project).length, 4);
  });
}

it("shares three automatic attempts across changing redirect targets and wake sources", budget, async t => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const f = await expired(t, "project/a", 200);
  for (let i = 0; i < 10; i++) {
    const project = studio + (i % 2 ? "project/b" : "project/a");
    f.view.emit("did-fail-load", {}, -106, "", project, true);
    f.view.emit("did-navigate", {}, f.view.getURL(), -1);
    if (i % 2) t.mock.timers.tick(3000);
    else powerMonitor.emit("resume");
  }
  assert.deepEqual(f.log.filter(line => line.startsWith("load:" + studio)),
    ["a", "b", "a"].map(id => "load:" + studio + "project/" + id));
});
