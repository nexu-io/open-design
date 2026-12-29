import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { deriveAccountKey } from "@open-design/desktop-adapters";
import projectText from "../dist/project-text.json" with { type: "json" };
import { bootstrapDesktopShell } from "../dist/main.js";

import { app, BrowserWindow, dialog, net, powerMonitor, powerSaveBlocker, openAccountWindows, studio,
  attachMenuNavigation, desktopMenu, attachLinks, downloadPath, setup, pair, cleanDocument } from "./account-fixture.ts";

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
  win.webContents.isLoadingMainFrame = () => false;
  win.transitions.length = 0;
  dialog.showMessageBoxSync = () => { f.log.push("prompt"); return 1; };
  f.events.on("interim", () => f.log.push("retired"));
  f.events.on("open", () => f.log.push("opened"));
  await f.attempt("A", "refreshed", async () => { f.events.emit("refreshed"); });
  assert.deepEqual(f.log, ["commit:Active"]);
  assert.deepEqual(win.transitions, []);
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
    win.webContents.isLoadingMainFrame = () => false;
    f.events.once("open", () => f.events.emit("waiting"));
    await f.attempt("B", "waiting");
  } else {
    if (action === "quit") f.quit();
    else win.emit("close", { preventDefault() {} });
    await tick();
    await tick();
  }
  assert.match(prompts[0].message, /unsent/);
  if (action === "close" && process.platform === "darwin") {
    assert.equal(prompts.length, 1);
    assert.equal(f.runtime.getState().quit.phase, "Idle");
  } else {
    assert.match(prompts[1].message, /2 downloads/);
    assert.equal(prompts[1].defaultId, 0);
    assert.equal(prompts[1].cancelId, 0);
  }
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

it("closes the last Mac editor to the background and preserves the session until explicit quit", budget, async t => {
  const f = await setup(t);
  await f.attempt("A");
  const win = f.window();
  let cancelled = 0;
  f.download(() => cancelled++);
  mac(t);
  const messages: string[] = [];
  dialog.showMessageBoxSync = (_, options) => { messages.push(options.message); return 1; };
  const hidden = once(f.events, "hidden");
  win.emit("close", { preventDefault() {} });
  await hidden;
  assert.equal(messages.length, 1);
  assert.match(messages[0], /unsent/);
  assert.equal(cancelled, 0);
  assert.equal(f.runtime.getState().quit.phase, "Idle");
  assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
  f.quit();
  assert.equal(await f.exited, 0);
  assert.equal(cancelled, 1);
});

it("does not apply quit consent to a replacement download with the same count", budget, async t => {
  const f = await setup(t);
  await f.attempt("A");
  let cancelled = 0;
  const first = f.download(() => cancelled++);
  const notices = [];
  dialog.showMessageBox = async (_, options) => { notices.push(options.message); return { response: 0 }; };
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
  assert.equal(notices.length, 1);
  assert.match(notices[0], /cancelled/i);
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
  const { allDownloads } = await import("../dist/window-downloads.js");
  const replacement = allDownloads(new Map(), f.runtime);
  if (!fail) assert.ok(replacement.pending, "replace must retain the outgoing save");
  save.reject(Error("destination unavailable"));
  await tick();
  assert.equal(replacement.pending, undefined);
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

for (const locale of ["zh", "en"] as const) {
  it("keeps the guest draft on cancelled same-account sign-in: " + locale, budget, async t => {
    const f = await setup(t, true);
    await f.attempt("A");
    app.getLocale = () => locale;
    const view = f.window().webContents;
    await view.loadURL(studio + "editor/p");
    view.isLoadingMainFrame = () => false;
    f.log.length = 0;
    dialog.showMessageBoxSync = (_, options) => {
      f.events.emit("confirmed", options);
      return 0;
    };
    const prompt = await f.attempt("A", "confirmed");
    assert.equal(prompt.message, projectText[locale].signInLeave);
    assert.deepEqual(prompt.buttons, projectText[locale].signInButtons);
    assert.equal(prompt.defaultId, 0);
    assert.equal(prompt.cancelId, 0);
    assert.deepEqual(f.log, ["commit:Active"]);
  });
}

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
  const f = await expired(t, "editor/p", 200);
  f.view.emit("did-fail-load", {}, -106, "", studio + "editor/p/?private=value#fragment", true);
  assert.match(decodeURIComponent(f.view.getURL()), /检查网络/);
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
    t.mock.method(SafeJsonFile.prototype, "writeIfMissing", () => { throw Object.assign(Error("private"), { code }); });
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
  await tick();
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
    await tick();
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

it("focuses duplicate project requests including pending loads and closes only one sibling", budget, async t => {
  const { first, second, popup, events, runtime } = await pair(t);
  const focused = [];
  events.on("focused", win => focused.push(win));
  await popup(first, "two");
  await popup(second, "one");
  assert.deepEqual(focused, [second, first]);
  const closed = once(first, "closed");
  first.emit("close", { preventDefault() {} });
  await closed;
  assert.equal(second.isDestroyed(), false);
  assert.equal(runtime.getState().quit.phase, "Idle");
});

it("keeps the editor when an in-page repair fails or a full duplicate is declined", budget, async t => {
  const { first, second, events } = await pair(t);
  const focused = [];
  events.on("focused", win => focused.push(win));
  const view = second.webContents;
  view.emit("did-navigate", {}, view.getURL(), 200);
  const target = first.webContents.getURL();
  await view.loadURL(target);
  view.executeJavaScriptInIsolatedWorld = async () => { throw Error("Document changed"); };
  view.emit("did-navigate-in-page", {}, target, true);
  await tick();
  assert.deepEqual(focused, [first]);
  assert.equal(view.getURL(), target);
  const prompts = [];
  dialog.showMessageBoxSync = win => { prompts.push(win); return 0; };
  view.emit("did-navigate", {}, target, 200);
  await tick();
  assert.deepEqual(prompts, [second]);
  assert.equal(view.getURL(), target);
});

it("a veto from the second editor keeps both alive on app quit and switch", budget, async t => {
  const f = await pair(t);
  const prompts = [];
  dialog.showMessageBoxSync = win => { prompts.push(win); return Number(win === f.first); };
  f.quit();
  await tick(); await tick(); await tick();
  assert.deepEqual(prompts.splice(0), [f.first, f.second]);
  assert.equal(f.runtime.getState().quit.phase, "Idle");
  app.candidate = { accountId: "B", commit: assert.fail };
  f.second.webContents.emit("will-navigate", { url: studio + "auth/login", preventDefault() {} });
  await tick(); await tick(); await tick();
  assert.ok(prompts.includes(f.second));
  assert.equal(f.first.isDestroyed() || f.second.isDestroyed(), false);
  assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
});

it("refreshes both expired editors and retires the whole account on switch", budget, async t => {
  const f = await pair(t);
  for (const win of [f.first, f.second]) {
    const view = win.webContents;
    view.isLoadingMainFrame = () => false;
    view.emit("did-navigate", {}, view.getURL(), 401);
    assert.match(decodeURIComponent(view.getURL()), /登录已过期/);
  }
  await f.attempt("A", "refreshed", async () => { f.events.emit("refreshed"); });
  assert.equal(f.first.webContents.getURL(), studio + "editor/one");
  assert.equal(f.second.webContents.getURL(), studio + "editor/two");
  await f.attempt("B");
  assert.ok(f.first.isDestroyed() && f.second.isDestroyed());
  assert.equal(f.window().webContents.getURL(), studio);
});

for (const action of ["close", "quit", "switch"]) it("counts downloads by owner for multi-window " + action, budget, async t => {
  const f = await pair(t);
  let cancelled = 0;
  f.download(() => cancelled++, f.first);
  f.download(() => cancelled++, f.second);
  const prompts = [];
  dialog.showMessageBoxSync = (_, options) => {
    if (!options.noLink) return 1;
    prompts.push(options.message);
    f.events.emit("waiting");
    return options.cancelId;
  };
  if (action === "switch") await f.attempt("B", "waiting");
  else {
    const waiting = once(f.events, "waiting");
    if (action === "quit") f.quit();
    else f.first.emit("close", { preventDefault() {} });
    await waiting;
    await tick();
  }
  assert.deepEqual(prompts, [action === "close" ? "1 download still pending." : "2 downloads still pending."]);
  assert.equal(cancelled, 0);
  assert.equal(f.runtime.getState().quit.phase, "Idle");
  assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
});

it("holds downloads in both windows on failed switch until the original account returns", budget, async t => {
  const f = await pair(t);
  let cancelled = 0;
  f.download(() => cancelled++, f.first);
  f.download(() => cancelled++, f.second);
  await f.attempt("B", "recovery", async () => { throw Error("write failed"); });
  assert.equal(cancelled, 0);
  assert.deepEqual(f.snapshot(), ["SignedOut", null, null]);
  await f.attempt("A");
  assert.equal(cancelled, 0);
  assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
  assert.equal(f.first.webContents.getURL(), studio);
  assert.equal(f.second.webContents.getURL(), studio);
});

it("keeps both projects open when a single-window storage flush fails", budget, async t => {
  const f = await pair(t);
  const warned = Promise.withResolvers();
  dialog.showMessageBox = async () => { warned.resolve(); };
  f.first.webContents.session.flushStorageData = () => { throw Error("storage busy"); };
  f.first.emit("close", { preventDefault() {} });
  await warned.promise;
  await tick();
  assert.equal(f.runtime.getState().quit.phase, "Idle");
  assert.ok(!f.first.isDestroyed() && !f.second.isDestroyed());
});

it("refreshes a live sibling and restores the failed editor after one cookie commit", budget, async t => {
  const f = await pair(t);
  const live = f.first.webContents, failed = f.second.webContents;
  live.reload = () => f.events.emit("liveReload", live.getURL());
  const reloaded = once(f.events, "liveReload");
  live.isLoadingMainFrame = failed.isLoadingMainFrame = () => false;
  failed.emit("did-navigate", {}, failed.getURL() + "?private", 404);
  dialog.showMessageBoxSync = () => 1;
  f.log.length = 0;
  await f.attempt("A", "refreshed", async () => { f.events.emit("refreshed"); });
  assert.equal(failed.getURL(), studio + "editor/two");
  assert.deepEqual(await reloaded, [studio + "editor/one"]);
  assert.equal(f.log.filter(line => line === "commit:Active").length, 1);
});

it("keeps one project owner across automatic and manual recovery in a sibling", budget, async t => {
  const { first, second, events } = await pair(t);
  const focused = [];
  events.on("focused", win => focused.push(win));
  const view = second.webContents;
  view.isLoadingMainFrame = () => false;
  view.emit("did-fail-load", {}, -106, "", studio + "project/one", true);
  const recovery = view.getURL();
  assert.match(recovery, /^data:/);
  powerMonitor.emit("resume");
  assert.equal(view.getURL(), recovery);
  assert.deepEqual(focused, []);
  const retry = () => view.emit("will-navigate", { url: studio, preventDefault() {} });
  retry();
  await tick();
  assert.deepEqual(focused, [first]);
  assert.equal(view.getURL(), recovery);
  first.destroy();
  retry();
  await tick();
  assert.equal(view.getURL(), studio + "project/one");
});

for (const action of ["sign-in", "resume", "manual"]) {
  it("never replays the separate apps editor on " + action, budget, async t => {
    const f = await expired(t, "explore", 200);
    const other = "https://apps.open-design.ai/editor/other?fixture#part";
    if (action === "sign-in") {
      f.view.emit("did-navigate", {}, other, 401);
      await f.attempt("A", "refreshed", async () => { f.events.emit("refreshed"); });
    } else {
      f.view.emit("did-fail-load", {}, -106, "", other, true);
      if (action === "resume") powerMonitor.emit("resume");
      else { f.view.emit("will-navigate", { url: studio, preventDefault() {} }); await tick(); }
    }
    assert.equal(f.view.getURL(), studio);
  });
}

it("counts only issued retries when a sibling already owns the project", budget, async t => {
  const f = await pair(t);
  const view = f.second.webContents;
  view.isLoadingMainFrame = () => false;
  const target = studio + "project/one";
  const fail = () => view.emit("did-fail-load", {}, -106, "", target, true);
  fail();
  view.emit("did-stop-loading");
  f.log.length = 0;
  f.events.on("focused", assert.fail);
  for (let i = 0; i < 3; i++) powerMonitor.emit("resume");
  assert.deepEqual(f.log, []);
  f.first.destroy();
  for (let i = 0; i < 4; i++) {
    powerMonitor.emit("resume");
    fail();
  }
  assert.deepEqual(f.log.filter(line => line === "load:" + target), Array(3).fill("load:" + target));
});

for (const phase of ["cookie write", "load wait"]) {
  it("keeps the surviving editor signed in when a sibling closes during " + phase, budget, async t => {
    const f = await pair(t);
    const a = f.first.webContents, b = f.second.webContents;
    for (const view of [a, b]) {
      view.emit("did-navigate", {}, view.getURL(), 401);
      view.emit("did-stop-loading");
      view.isLoadingMainFrame = () => phase === "load wait";
    }
    const gate = Promise.withResolvers<void>();
    await f.attempt("A", "committing", async () => { f.events.emit("committing"); await gate.promise; });
    if (phase === "load wait") {
      gate.resolve();
      await tick();
    }
    const closed = once(f.first, "closed");
    f.first.emit("close", { preventDefault() {} });
    await closed;
    gate.resolve();
    b.isLoadingMainFrame = () => false;
    b.emit("did-stop-loading");
    await tick();
    assert.equal(b.getURL(), studio + "editor/two");
    assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
  });
}

it("retains an expired destination until the sibling owning it closes", budget, async t => {
  const f = await pair(t);
  const a = f.first.webContents, b = f.second.webContents;
  a.isLoadingMainFrame = b.isLoadingMainFrame = () => false;
  const target = studio + "editor/two";
  b.emit("did-navigate", {}, target, 401);
  const expiredPage = b.getURL();
  b.emit("did-stop-loading");
  await a.loadURL(target);
  a.emit("did-navigate", {}, target, 200);
  const refresh = () => f.attempt("A", "refreshed", async () => { f.events.emit("refreshed"); });
  const focused = once(f.events, "focused");
  await refresh();
  assert.equal((await focused)[0], f.first);
  assert.equal(b.getURL(), expiredPage);
  await tick();
  f.first.destroy();
  await tick();
  await refresh();
  assert.equal(b.getURL(), target);
});

for (const change of ["double click", "close", "new document", "new target", "navigation", "switch account"]) {
  it("rechecks a deferred Studio retry after " + change, budget, async t => {
    const f = await expired(t, "project/p", 200);
    const project = studio + "project/p";
    f.view.emit("did-fail-load", {}, -201, "", project, true);
    const retry = () => f.view.emit("will-navigate", { url: studio, preventDefault() {} });
    f.log.length = 0;
    f.view.isLoadingMainFrame = () => true;
    retry();
    if (change === "double click") {
      retry();
      await tick();
      assert.equal(f.log.length, 0);
    }
    if (change === "close") f.window().destroy();
    if (change === "new document") f.view.emit("did-navigate", {}, f.view.getURL(), -1);
    if (change === "new target") f.view.emit("did-fail-load", {}, -201, "", studio + "project/other", true);
    if (change !== "navigation") f.view.isLoadingMainFrame = () => false;
    if (change === "switch account") await f.attempt("B");
    if (change === "double click") f.view.emit("did-stop-loading");
    await tick();
    assert.equal(f.log.filter(line => line === "load:" + project).length, change === "double click" ? 1 : 0);
    assert.ok(!f.log.includes("load:" + studio + "project/other"));
  });
}

for (const overlap of [false, true]) it("limits duplicate discard to its own navigation, overlap=" + overlap, budget, async t => {
  const { first, second } = await pair(t);
  const view = second.webContents;
  const target = first.webContents.getURL();
  await view.loadURL(target);
  const load = view.loadURL.bind(view);
  view.loadURL = async url => {
    view.emit("did-start-navigation", { url, isMainFrame: true });
    view.emit("did-start-navigation", { url: studio + "other", isMainFrame: overlap });
    let discard = false;
    view.emit("will-prevent-unload", { preventDefault() { discard = true; } });
    if (discard) await load(url);
  };
  dialog.showMessageBoxSync = () => 1;
  view.emit("did-navigate", {}, target, 200);
  await tick();
  assert.equal(view.getURL(), overlap ? target : studio);
  assert.equal(view.listenerCount("will-prevent-unload"), 0);
});

for (const first of ["worker", "save"]) it("blocks updates across account groups when the " + first + " finishes first", budget, async t => {
  const { attachQuit } = await import("../dist/quit.js");
  const { allDownloads } = await import("../dist/window-downloads.js");
  const { runtime } = await setup(t);
  const editors = new Map();
  function editor(id: number, editors: Map<any, any>) {
    const group = { editors, closingOne: false, switching: false };
    let destroyed = false;
    const view = Object.assign(new EventEmitter(), {
      id, session: { flushStorageData() {} }, getURL: () => "", isCrashed: () => false,
      isLoadingMainFrame: () => false, isDestroyed: () => destroyed,
    });
    const win = Object.assign(new EventEmitter(), {
      webContents: view, isDestroyed: () => destroyed, isEnabled: () => true, setEnabled() {},
      destroy() { destroyed = true; editors.delete(win); win.emit("closed"); },
    });
    editors.set(win, { children: new Set(), directCount: 0, saveCount: 0 });
    const upgrade = attachQuit(win, runtime, allDownloads(editors, runtime), undefined, group);
    return { win, upgrade };
  }
  const { win } = editor(1001, editors);
  const sibling = editor(1002, editors);
  const child = new EventEmitter();
  const cleaned = Promise.withResolvers<void>();
  const own = editors.get(win);
  own.children.add(child);
  own.pending = cleaned.promise;
  own.saveCount = 1;
  dialog.showMessageBoxSync = () => 1;
  dialog.showMessageBox = async () => ({ response: 0 });
  const closed = once(win, "closed");
  win.emit("close", { preventDefault() {} });
  await closed;
  assert.equal(await sibling.upgrade(assert.fail, assert.fail), false);
  sibling.win.destroy();
  const replacement = new Map();
  const { upgrade } = editor(1003, replacement);
  const totals = allDownloads(replacement, runtime);
  assert.ok(totals.pending);
  assert.equal(allDownloads(new Map(), {}).pending, undefined);
  assert.equal(await upgrade(assert.fail, assert.fail), false);
  if (first === "worker") child.emit("exit", 0);
  else cleaned.resolve();
  await tick();
  assert.ok(totals.pending);
  assert.equal(await upgrade(assert.fail, assert.fail), false);
  if (first === "save") child.emit("exit", 0);
  else cleaned.resolve();
  await totals.pending;
  assert.equal(totals.pending, undefined);
});

it("probes both siblings before locking consumes the quit budget", budget, async t => {
  const { first, second, runtime } = await pair(t);
  let clock = performance.now();
  t.mock.method(performance, "now", () => clock);
  for (const win of [first, second]) {
    win.webContents.isLoadingMainFrame = () => false;
    win.webContents.getURL = () => "";
  }
  second.setEnabled = enabled => {
    if (!enabled) clock = runtime.getState().quit.consentDeadlineMs + 1;
  };
  let prompts = 0;
  dialog.showMessageBoxSync = () => { prompts++; return 0; };
  app.emit("before-quit", { preventDefault() {} });
  await tick();
  await tick();
  await tick();
  assert.equal(prompts, 0);
  assert.equal(runtime.getState().quit.phase, "Idle");
});

for (const crash of [false, true]) it("opens Studio after first guest sign-in, prior crash=" + crash, budget, async t => {
  const f = await setup(t, true);
  const win = f.window(), view = win.webContents;
  cleanDocument(view);
  view.emit("did-navigate", {}, studio, 200);
  if (crash) {
    view.emit("render-process-gone", {}, { reason: "crashed" });
    assert.match(view.getURL(), /^data:/);
    view.emit("did-navigate", {}, view.getURL(), 200);
  }
  const load = win.loadURL.bind(win);
  win.loadURL = async url => { await load(url); view.emit("did-navigate", {}, url, 200); };
  await f.attempt("A");
  assert.equal(win, f.window());
  assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
  assert.equal(view.getURL(), studio);
});

it("does not resume automatic network retries after the crash limit", budget, async t => {
  const f = await setup(t, true);
  const view = f.window().webContents;
  cleanDocument(view);
  let notices = 0;
  dialog.showErrorBox = () => notices++;
  view.emit("did-fail-load", {}, -106, "", studio + "editor/one", true);
  view.emit("did-navigate", {}, view.getURL(), -1);
  f.log.length = 0;
  for (let i = 0; i < 4; i++) {
    view.emit("render-process-gone", {}, { reason: "crashed" });
    if (i < 3) view.emit("did-navigate", {}, view.getURL(), -1);
  }
  assert.equal(notices, 1);
  powerMonitor.emit("resume");
  assert.equal(f.log.length, 3);
});

function mac(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...original, value: "darwin" });
  t.after(() => Object.defineProperty(process, "platform", original));
}

for (const action of ["new", "settings", "help", "activate", "open-url", "cancel"]) {
  it("reveals the hidden Mac editor for " + action, budget, async t => {
    const f = await setup(t, true);
    const win = f.window(), view = win.webContents;
    cleanDocument(view);
    mac(t);
    view.setIgnoreMenuShortcuts = () => {};
    BrowserWindow.getFocusedWindow = () => win.isVisible() ? win : null;
    attachLinks(false, "opendesign-next")(f.runtime, win, () => true);
    win.emit("ready-to-show");
    const navigate = attachMenuNavigation(win, false, () => true);
    const menu = desktopMenu("darwin", false, assert.fail, navigate, [], []);
    const hidden = once(win, "hide");
    win.emit("close", { preventDefault() {} });
    await hidden;
    assert.equal(win.isVisible(), false);
    let target = studio;
    if (action === "activate" || action === "open-url") {
      app.emit(action, { preventDefault() {} }, "opendesign-next://open");
    } else {
      const id = action === "cancel" ? "new" : action;
      if (action === "cancel") {
        cleanDocument(view, true);
        dialog.showMessageBoxSync = () => { assert.ok(win.isVisible()); return 0; };
      } else target += { new: "explore", settings: "settings/general", help: "settings/help" }[id];
      menu.flatMap(x => x.submenu ?? []).find(x => x.id === id).click();
      await tick();
      view.emit("did-navigate", {}, view.getURL(), 200);
    }
    assert.equal(f.window(), win);
    assert.ok(win.isVisible());
    assert.equal(view.getURL(), target);
  });
}

for (const action of ["none", "cancel", "hide", "quit", "cancel quit", "destroy"]) {
  it("handles pending browser sign-in during " + action, budget, async t => {
    const f = await setup(t, true);
    const win = f.window(), view = win.webContents;
    cleanDocument(view, true);
    mac(t);
    const result = Promise.withResolvers();
    app.candidate = result.promise;
    let commits = 0;
    dialog.showMessageBoxSync = () => Number(!action.startsWith("cancel"));
    view.popup({ url: studio + "auth/login", referrer: { url: studio } });
    if (action.includes("quit")) f.quit();
    else if (action === "destroy") win.destroy();
    else if (action !== "none") win.emit("close", { preventDefault() {} });
    await tick();
    if (action === "quit") assert.equal(await f.exited, 0);
    if (!win.isDestroyed()) assert.equal(win.isVisible(), action !== "hide");
    dialog.showMessageBoxSync = () => 1;
    const opened = win.isDestroyed() ? tick() : once(f.events, "open");
    result.resolve({ accountId: "A", async commit() { commits++; } });
    await opened;
    assert.equal(commits, action === "quit" || action === "destroy" ? 0 : 1);
    if (commits) assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
  });
}

it("suggests documents, home, then a bare filename when Downloads is unavailable", budget, async t => {
  const f = await setup(t);
  const original = app.getPath;
  const notices = [];
  dialog.showMessageBox = async (_, options) => notices.push(options.message);
  for (const allow of ["documents", "home", "none"]) {
    app.getPath = key => {
      if (key === "userData") return original();
      if (key === allow) return join(tmpdir(), key);
      throw Error("missing");
    };
    assert.equal(downloadPath(f.window(), "out.txt"), allow === "none" ? "out.txt" : join(tmpdir(), allow, "out.txt"));
  }
  assert.equal(notices.length, 1);
});

function mockNavigationClock(t: TestContext) {
  // Node's native AbortSignal.timeout uses internal timers outside the mock clock.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(AbortSignal, "timeout", ms => {
    const timer = new AbortController();
    setTimeout(() => timer.abort(), ms);
    return timer.signal;
  });
}

it("lets the user decline fresh sign-in consent before locking a loading editor", budget, async t => {
  const { lockForLeave } = await import("../dist/close.js");
  const { first } = await pair(t);
  const prompts: string[] = [];
  dialog.showMessageBoxSync = (_, options) => {
    prompts.push(options.message);
    return Number(prompts.length === 1);
  };
  assert.equal(await lockForLeave(first), undefined);
  assert.equal(first.isEnabled(), true);
  assert.deepEqual(prompts, [projectText.en.signInLeave, projectText.en.signInLeave]);
});

for (const outcome of ["cancel", "discard", "unresponsive"]) {
  it("requires fresh consent for edits while Settings waits 16 seconds: " + outcome, budget, async t => {
    const { first } = await pair(t);
    const view = first.webContents;
    const from = view.getURL();
    BrowserWindow.getFocusedWindow = () => first;
    const notices: string[] = [];
    dialog.showMessageBox = async (_, options) => { notices.push(options.message); return { response: 0 }; };
    let revision = 0, prompts = 0;
    view.isLoadingMainFrame = () => revision === 0;
    view.executeJavaScriptInIsolatedWorld = async (_, [{ code }]) => {
      if (code.includes("editRevision")) return outcome === "unresponsive" ? undefined : revision;
      if (code.includes("watchLeave")) return new Promise(() => {});
      return revision > 0;
    };
    const load = view.loadURL.bind(view);
    view.loadURL = async url => {
      let allowed = false;
      view.emit("will-prevent-unload", { preventDefault() { allowed = true; } });
      if (allowed) await load(url);
    };
    mockNavigationClock(t);
    dialog.showMessageBoxSync = () => {
      t.mock.timers.tick(16000);
      if (++prompts > 1) return Number(outcome === "discard");
      revision++;
      return 1;
    };
    attachMenuNavigation(first, false, () => true)("settings");
    await tick();
    assert.equal(view.getURL(), outcome === "discard" ? studio + "settings/general" : from);
    assert.equal(prompts, outcome === "unresponsive" ? 1 : 2);
    assert.deepEqual(notices, outcome === "unresponsive" ? [projectText.en.unresponsive] : []);
  });
}

for (const outcome of ["reload", "failure", "cancel", "abort", "close", "unresponsive", "timeout"]) {
  it("handles same-account sign-in after 16 seconds of deliberation: " + outcome, budget, async t => {
    const { navigateEditor } = await import("../dist/close.js");
    const { first } = await pair(t);
    const view = first.webContents;
    view.isLoadingMainFrame = () => false;
    app.getLocale = () => "en";
    const notices: string[] = [];
    dialog.showMessageBox = async (_, options) => { notices.push(options.message); return { response: 0 }; };
    mockNavigationClock(t);
    const external = new AbortController();
    let prompts = 0, reloads = 0;
    const execute = view.executeJavaScriptInIsolatedWorld;
    view.executeJavaScriptInIsolatedWorld = async (world, scripts) => {
      if (outcome === "unresponsive" && prompts && scripts[0].code.includes("editRevision")) throw Error("unavailable");
      return execute(world, scripts);
    };
    dialog.showMessageBoxSync = () => {
      if (++prompts > 1) return 0;
      t.mock.timers.tick(16000);
      return Number(outcome !== "cancel");
    };
    view.reload = () => {
      reloads++;
      if (outcome === "close") first.emit("close", { preventDefault() {} });
      else if (outcome === "timeout") t.mock.timers.tick(15000);
      else if (outcome === "abort") external.abort();
      else view.emit(outcome === "failure" ? "did-stop-loading" : "did-navigate", {}, view.getURL());
    };
    const loaded = await navigateEditor(first, () => true, () => view.reload(), { signal: external.signal, reason: "signIn" });
    await tick();
    assert.equal(prompts, outcome === "close" ? 2 : 1);
    assert.equal(first.isDestroyed(), false);
    assert.equal(reloads, Number(outcome !== "cancel" && outcome !== "unresponsive"));
    assert.equal(loaded, outcome === "reload");
    assert.deepEqual(notices, outcome === "unresponsive" ? [projectText.en.unresponsive] :
      outcome === "failure" || outcome === "timeout" ? [projectText.en.signInCancelled] : []);
  });
}

for (const cause of ["edit", "request failure", "timeout", "close", "revision change"]) {
  it("releases only the affected navigation after " + cause, budget, async t => {
    const { navigateEditor } = await import("../dist/close.js");
    const { first, second } = await pair(t);
    const view = first.webContents;
    const deadline = new AbortController();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    t.mock.method(AbortSignal, "timeout", ms => ms === 15000 ? deadline.signal : timeout(ms));
    const changed = Promise.withResolvers<boolean>();
    let stopped = 0, started = 0, samples = 0;
    view.isLoadingMainFrame = () => false;
    view.stop = () => { stopped++; };
    view.executeJavaScriptInIsolatedWorld = async (_, [{ code }]) => {
      if (code.includes("watchLeave")) return changed.promise;
      if (code.includes("editRevision")) return cause === "revision change" ? ++samples : 0;
      return true;
    };
    const previous = view.getURL();
    const listeners = ["did-navigate", "did-stop-loading", "did-navigate-in-page", "will-prevent-unload"];
    const counts = () => listeners.map(event => view.listenerCount(event));
    const before = counts();
    const pending = navigateEditor(first, () => true, () => {
      started++;
      if (cause === "request failure") return Promise.reject(Error("offline"));
      if (cause === "edit") changed.resolve(true);
      if (cause === "timeout") deadline.abort();
      if (cause === "close") first.destroy();
    });
    assert.equal(await navigateEditor(first, () => true, assert.fail), false);
    assert.equal(await pending, false);
    assert.equal(started, Number(cause !== "revision change"));
    assert.equal(stopped, Number(cause === "edit" || cause === "timeout"));
    if (!first.isDestroyed()) {
      assert.equal(view.getURL(), previous);
      assert.deepEqual(counts(), before);
    }
    assert.equal(second.isDestroyed(), false);
    assert.equal(second.webContents.getURL(), studio + "editor/two");
  });
}

it("rejects the previous document's permission after a same-URL commit", budget, async t => {
  const { editorSnapshot } = await import("../dist/close.js");
  const { first, second } = await pair(t);
  const snapshot = editorSnapshot(first);
  await snapshot.capture();
  second.webContents.emit("did-navigate", {}, second.webContents.getURL(), 200);
  assert.equal(await snapshot.valid(), true);
  first.webContents.emit("did-navigate", {}, first.webContents.getURL(), 200);
  assert.equal(await snapshot.valid(), false);
});

for (const action of ["close", "quit", "cancel", "switch", "slow"]) {
  it("limits unresponsive-window consent to an explicit close or quit: " + action, budget, async t => {
    const f = await pair(t);
    const view = f.first.webContents;
    f.second.webContents.getURL = () => "";
    f.second.webContents.isLoadingMainFrame = view.isLoadingMainFrame = () => false;
    view.mainFrame = {};
    view.mainFrame.framesInSubtree = [view.mainFrame];
    view.session.protocol = { handle() {}, unhandle() {} };
    view.loadURL = async () => {};
    let reads = 0;
    const prompts = [], notices = [];
    dialog.showMessageBox = async (_, options) => { notices.push(options.message); return { response: 0 }; };
    dialog.showMessageBoxSync = (_, options) => {
      prompts.push(options);
      return Number(action !== "cancel");
    };
    view.executeJavaScriptInIsolatedWorld = async (world, [{ code }]) => {
      if (world !== 999) return true;
      if (code.includes("watchLeave")) return new Promise(() => {});
      if (!code.includes("editRevision")) return false;
      reads++;
      assert.equal(f.runtime.getState().quit.phase === "FlushDrafts", false);
      if (action === "slow") {
        await new Promise(resolve => setTimeout(resolve, 2050));
        return 0;
      }
      if (action === "quit") return new Promise(() => {});
      return undefined;
    };
    if (action === "switch") {
      app.candidate = { accountId: "B", commit: assert.fail };
      f.first.webContents.emit("will-navigate", { url: studio + "auth/login", preventDefault() {} });
    } else if (action === "close" || action === "cancel") {
      f.first.emit("close", { preventDefault() {} });
    } else {
      f.quit();
      assert.equal(await f.exited, 0);
    }
    await tick(); await tick(); await tick();
    assert.equal(reads, action === "slow" ? 2 : 1);
    assert.equal(prompts.length, Number(action !== "switch" && action !== "slow"));
    if (prompts.length) {
      assert.match(prompts[0].message, /not responding.*unsent text/i);
      assert.equal(prompts[0].buttons[1], "Force close");
      assert.equal(prompts[0].cancelId, 0);
    }
    assert.equal(f.first.isDestroyed(), !["cancel", "switch"].includes(action));
    if (action === "switch") {
      assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
      assert.match(notices[0], /not responding.*cancelled/i);
    }
    if (action === "close") assert.equal(f.second.isDestroyed(), false);
  });
}

// Known limits from the independent review. These require an input barrier
// that preserves in-progress composition, beyond the bounded quit fix.
for (const gap of ["live editor still loading", "input after the last reply across windows",
  "new nested or loading same-origin frames", "queued IME composition"]) {
  it.todo("leave protection: " + gap);
}

for (const action of ["close-last", "quit-one", "quit-two", "final-hang", "final-missing"]) {
  it("shares the five-second deadline through the last renderer reply: " + action, budget, async t => {
    const f = await pair(t);
    if (action !== "quit-two") f.second.destroy();
    else {
      f.second.webContents.isLoadingMainFrame = () => false;
      const sibling = f.second.webContents;
      sibling.mainFrame = {};
      sibling.mainFrame.framesInSubtree = [sibling.mainFrame];
      sibling.loadURL = async () => {};
      sibling.executeJavaScriptInIsolatedWorld = async (world, [{ code }]) => {
        if (world !== 999) return true;
        if (code.includes("watchLeave")) return new Promise(() => {});
        return code.includes("editRevision") ? 0 : false;
      };
    }
    const view = f.first.webContents;
    if (action === "close-last" && process.platform === "darwin") {
      cleanDocument(view);
      const hidden = once(f.first, "hide");
      f.first.emit("close", { preventDefault() {} });
      await hidden;
      assert.ok(!f.first.isVisible() && !f.first.isDestroyed() && f.first.isEnabled());
      assert.equal(f.runtime.getState().quit.phase, "Idle");
      return;
    }
    view.isLoadingMainFrame = () => false;
    view.mainFrame = {};
    view.mainFrame.framesInSubtree = [view.mainFrame];
    view.session.protocol = { handle() {}, unhandle() {} };
    view.loadURL = async () => {};
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let clock = Math.ceil(performance.now()), prompts = 0, reads = 0;
    t.mock.method(performance, "now", () => clock);
    dialog.showMessageBoxSync = (owner, options) => {
      assert.equal(owner, f.first);
      assert.equal(options.buttons[1], "Force close");
      assert.equal(options.cancelId, 0);
      return Number(++prompts === 2);
    };
    view.executeJavaScriptInIsolatedWorld = async (world, [{ code }]) => {
      if (world !== 999) return true;
      if (code.includes("watchLeave")) return new Promise(() => {});
      if (code.includes("editRevision")) {
        if (++reads % 2 === 0) {
          if (action === "final-hang") return new Promise(() => {});
          if (action === "final-missing") return undefined;
        }
        await new Promise(resolve => setTimeout(resolve, 2000));
        return 0;
      }
      await new Promise(resolve => setTimeout(resolve, 600));
      return false;
    };
    for (const attempt of [1, 2]) {
      if (action === "close-last") f.first.emit("close", { preventDefault() {} });
      else f.quit();
      await tick();
      // The initial clean answer takes 3200 ms. Only 1800 ms remain for the final read.
      for (const ms of [2000, 600, 600, 1800]) {
        clock += ms;
        t.mock.timers.tick(ms);
        await tick();
      }
      assert.equal(reads, attempt * 2);
      assert.equal(prompts, attempt);
      if (attempt === 1) {
        assert.equal(f.runtime.getState().quit.phase, "Idle");
        assert.ok(!f.first.isDestroyed());
      }
    }
    assert.equal(await f.exited, 0);
    assert.ok(f.first.isDestroyed() && f.second.isDestroyed());
  });
}

for (const [status, hint, english] of [[404, /找不到/, /not found/i], [408, /超时/, /timed out/i], [429, /频繁/, /too many requests/i]] as const) {
  it("explains HTTP " + status + " in both languages without replay", budget, async t => {
    const f = await expired(t, "project/p", status);
    const { recoveryPage } = await import("../dist/studio.js");
    const { studioFailure } = await import("@open-design/desktop-core");
    assert.match(decodeURIComponent(f.page), hint);
    assert.match(decodeURIComponent(recoveryPage(false, false, false, studioFailure(studio, status, true).cause)), english);
    powerMonitor.emit("resume");
    assert.equal(f.view.getURL(), f.page);
  });
}

for (const code of [-103, -104]) it("resumes a transport failure " + code, budget, async t => {
  const f = await expired(t, "project/p", 200);
  f.view.emit("did-fail-load", {}, code, "", studio + "project/p?q", true);
  powerMonitor.emit("resume");
  assert.equal(f.view.getURL(), studio + "project/p");
});

it("does not load another recovery document if recovery itself fails", budget, async t => {
  const f = await expired(t, "project/p", 503);
  f.view.loadURL = assert.fail;
  f.view.emit("did-fail-load", {}, -104, "", f.page, true);
});

it("shows a sanitized non-Studio failure without replaying its URL", budget, async t => {
  const f = await expired(t, "project/old", 200);
  f.view.emit("did-fail-load", {}, -201, "", "https://user:pw@example.org/path?private#fragment", true);
  const page = decodeURIComponent(f.view.getURL());
  assert.match(page, /https:\/\/example.org \(-201\)/);
  assert.match(page, /系统日期/);
  assert.doesNotMatch(page, /user:pw|\/path|private|fragment/);
  f.view.emit("will-navigate", { url: studio, preventDefault() {} });
  await tick();
  assert.equal(f.view.getURL(), studio);
});

for (const account of ["A", "B"]) it("after manual expiry-page reload restores the original project only for the same account " + account, budget, async t => {
  const f = await expired(t);
  f.view.reload();
  f.view.emit("did-navigate", {}, f.page, -1);
  assert.equal(f.view.getURL(), f.page);
  if (account === "A") await f.attempt("A", "refreshed", async () => { f.events.emit("refreshed"); });
  else await f.attempt("B");
  assert.equal(f.window().webContents.getURL(), account === "A" ? studio + "project/p_1-2" : studio);
});

for (const failure of ["changed", "unresponsive"]) for (const changedAt of [2, 3]) {
  it("reports one sign-in notice for " + failure + " revision at read " + changedAt, budget, async t => {
    const f = await setup(t);
    const win = f.window();
    const view = win.webContents;
    await view.loadURL(studio);
    cleanDocument(view, true);
    let reads = 0;
    const execute = view.executeJavaScriptInIsolatedWorld;
    view.executeJavaScriptInIsolatedWorld = async (world, scripts) => {
      if (!scripts[0].code.includes("editRevision")) return execute(world, scripts);
      if (++reads < changedAt) return 0;
      return failure === "changed" ? 1 : undefined;
    };
    const notices: string[] = [];
    dialog.showMessageBox = async (_, options) => { notices.push(options.message); return { response: 0 }; };
    dialog.showMessageBoxSync = (_, options) => {
      f.events.emit("confirmed", options);
      return 1;
    };
    const prompt = await f.attempt("A", "confirmed");
    await tick();
    assert.equal(win.isEnabled(), true);
    assert.deepEqual(f.snapshot(), ["SignedOut", null, null]);
    assert.deepEqual(notices, [failure === "changed" ? projectText.en.signInCancelled : projectText.en.unresponsive]);
    assert.match(prompt.message, /may.*unsent/i);
    assert.equal(prompt.defaultId, 0);
  });
}
