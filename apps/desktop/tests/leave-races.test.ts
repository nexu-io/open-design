import assert from "node:assert/strict";
import { it } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { app, attachMenuNavigation, BrowserWindow, cleanDocument, dialog, pair, setup, studio } from "./account-fixture.ts";

const budget = { timeout: 7000 };
for (const action of ["close", "switch"]) for (const replace of [false, true]) {
  it(`asks about the latest download before ${action}, replacement=${replace}`, budget, async t => {
    const f = await pair(t);
    const view = f.first.webContents;
    cleanDocument(view, true);
    f.first.transitions.length = 0;
    let reads = 0, cancelled = 0, arrived = false;
    const start = () => f.download(() => cancelled++, f.first);
    const old = replace ? start() : undefined;
    const execute = view.executeJavaScriptInIsolatedWorld;
    view.executeJavaScriptInIsolatedWorld = async (world, scripts) => {
      if (scripts[0].code.includes("editRevision") && ++reads === (action === "close" ? 2 : 3)) {
        await tick();
        old?.emit("done", {}, "completed");
        start();
        arrived = true;
      }
      return execute(world, scripts);
    };
    const prompts = [];
    dialog.showMessageBoxSync = (_, options) => {
      if (!options.noLink) return 1;
      prompts.push([arrived, options.message]);
      return arrived ? options.cancelId : 1;
    };
    if (action === "switch") {
      app.candidate = { accountId: "B", commit: assert.fail };
      f.second.webContents.emit("will-navigate", { url: studio + "auth/login", preventDefault() {} });
    } else f.first.emit("close", { preventDefault() {} });
    for (let i = 0; i < 6; i++) await tick();
    assert.equal(arrived, true);
    assert.deepEqual(prompts, [[true, "1 download still pending."]]);
    assert.equal(cancelled, 0);
    assert.equal(f.first.isEnabled(), true);
    assert.deepEqual(f.first.transitions, [false, true]);
    assert.ok(!f.first.isDestroyed() && !f.second.isDestroyed());
    assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
  });
}

for (const action of ["close", "quit", "flush", "cancel", "new document", "watch and read fail"]) {
  it("offers an explicit choice on repeated edit vetoes: " + action, budget, async t => {
    const f = await pair(t);
    const view = f.first.webContents;
    cleanDocument(view);
    cleanDocument(f.second.webContents);
    const execute = view.executeJavaScriptInIsolatedWorld;
    let revision = 0, watch;
    view.executeJavaScriptInIsolatedWorld = async (world, scripts) => {
      const { code } = scripts[0];
      if (action === "flush" && code.includes("watchLeave")) {
        watch = Promise.withResolvers();
        return watch.promise;
      }
      if (action === "watch and read fail" && (code.includes("watchLeave") || (code.includes("editRevision") && revision++))) {
        throw Error("unavailable");
      }
      if (action !== "flush" && code.includes("editRevision")) return ++revision;
      return execute(world, scripts);
    };
    if (action === "flush") view.session.cookies.flushStore = async () => { watch?.resolve(true); await tick(); };
    const prompts = [];
    dialog.showMessageBoxSync = (_, options) => { prompts.push(options); return action === "cancel" ? options.cancelId : 1; };
    const quit = action === "quit" || action === "flush";
    const request = async () => {
      if (quit) f.quit();
      else f.first.emit("close", { preventDefault() {} });
      await tick(); await tick(); await tick();
    };
    await request();
    if (action !== "watch and read fail") {
      assert.ok(!f.first.isDestroyed());
      assert.equal(prompts.length, 0);
      assert.equal(f.runtime.getState().quit.phase, "Idle");
      if (action === "new document") view.emit("did-navigate", {}, view.getURL(), 200);
      await request();
      if (action === "new document") {
        assert.equal(prompts.length, 0);
        assert.ok(!f.first.isDestroyed());
        return;
      }
    }
    assert.equal(prompts.length, 1);
    assert.equal(prompts[0].cancelId, 0);
    assert.equal(prompts[0].buttons[1], action === "watch and read fail" ? "Force close" : "Discard and leave");
    assert.equal(f.first.isDestroyed(), action !== "cancel");
    assert.equal(f.second.isDestroyed(), quit);
  });
}

for (const action of ["disk full", "retry", "switch", "update", "other sheet"]) {
  it("balances Mac editor sheets on cancellation: " + action, budget, async t => {
    const f = await pair(t);
    const editors = [f.first, f.second];
    for (const win of editors) {
      cleanDocument(win.webContents, action === "switch" && win === f.second);
      win.transitions.length = 0;
    }
    if (action === "switch") {
      dialog.showMessageBoxSync = (win, options) => {
        assert.equal(win, f.second);
        f.events.emit("cancel");
        return options.cancelId;
      };
      await f.attempt("B", "cancel");
    } else if (action === "update") {
      const { prepareRestart } = await import("../dist/update-restart.js");
      const result = await prepareRestart(f.runtime, f.first, async () => {
        assert.ok(editors.every(win => !win.isEnabled()));
        f.second.webContents.emit("did-navigate");
        return assert.fail;
      }, assert.fail);
      assert.equal(result, false);
    } else {
      if (action === "other sheet") f.second.setEnabled(false);
      const atFlush = [], atDialog = [];
      f.runtime.shellStore.checkpointWal = () => {
        atFlush.push(editors.map(win => win.isEnabled()));
        throw Object.assign(Error("disk full"), { code: "ENOSPC" });
      };
      const kept = Promise.withResolvers<void>();
      dialog.showMessageBoxSync = (_, options) => {
        atDialog.push([options.buttons[0], ...editors.map(win => win.isEnabled())]);
        if (action === "retry" && atDialog.length === 1) return 1;
        kept.resolve();
        return 0;
      };
      f.quit();
      f.quit();
      await kept.promise;
      await tick();
      const rounds = action === "retry" ? 2 : 1;
      assert.deepEqual(atFlush, Array(rounds).fill([false, false]));
      assert.deepEqual(atDialog, Array(rounds).fill(["Keep editing", true, false]));
    }
    assert.equal(f.runtime.getState().quit.phase, "Idle");
    assert.deepEqual(f.snapshot(), ["Active", "A", "A"]);
    assert.equal(f.first.isEnabled(), true);
    assert.equal(f.second.isEnabled(), action !== "other sheet");
    assert.deepEqual(f.first.transitions, action === "retry" ? [false, true, false, true] : [false, true]);
    assert.deepEqual(f.second.transitions, action === "switch" ? [] : action === "other sheet" ? [false] : [false, true]);
  });
}

for (const stage of ["before", "during"]) for (const change of ["recovery", "editor", "other data", "editor then recovery", "sibling edit", "account change"]) {
  it(`validates a confirmed quit across ${change} ${stage} flush`, budget, async t => {
    const f = await pair(t);
    const view = f.first.webContents, sibling = f.second.webContents;
    cleanDocument(sibling);
    const watch = Promise.withResolvers<boolean>();
    const run = sibling.executeJavaScriptInIsolatedWorld;
    sibling.executeJavaScriptInIsolatedWorld = (world, scripts) =>
      scripts[0].code.includes("watchLeave") ? watch.promise : run(world, scripts);
    let prompts = 0, writes = 0;
    const notices = [];
    dialog.showMessageBox = async (_, options) => { notices.push(options.message); return { response: 0 }; };
    const commit = () => {
      if (change.startsWith("editor")) view.emit("did-navigate", {}, view.getURL(), 200);
      if (change !== "editor") {
        view.emit("did-fail-load", {}, -105, "offline", studio, true);
        if (change === "other data") void view.loadURL("data:text/html,<textarea>draft</textarea>");
        view.mainFrame = {};
        view.emit("did-navigate", {}, view.getURL(), 200);
        view.isLoadingMainFrame = () => false;
      }
      if (change === "sibling edit") watch.resolve(true);
      if (change === "account change") f.runtime.dispatch({ type: "ACCOUNT_SWITCH", targetAccountId: "B", monotonicNowMs: 10 });
    };
    dialog.showMessageBoxSync = (_, options) => {
      assert.equal(options.buttons[1], "Discard and leave");
      prompts++;
      if (stage === "before") commit();
      return 1;
    };
    view.session.cookies.flushStore = async () => {
      writes++;
      if (stage === "during") commit();
      await tick();
    };
    f.quit();
    for (let i = 0; i < 6; i++) await tick();
    // After consent the kernel rejects ACCOUNT_SWITCH itself.
    const blockedSwitch = change === "account change" && stage === "during";
    if (blockedSwitch) assert.equal(f.state().activeAccountId, "A");
    const exit = change === "recovery" || blockedSwitch;
    assert.equal(prompts, 1);
    assert.equal(writes, Number(exit || stage === "during"));
    assert.equal(f.first.isDestroyed(), exit);
    assert.equal(f.second.isDestroyed(), exit);
    assert.equal(f.runtime.getState().quit.phase, exit ? "Terminated" : "Idle");
    if (exit) assert.equal(await f.exited, 0);
    else {
      assert.ok(f.first.isEnabled() && f.second.isEnabled());
      assert.equal(notices.length, 1);
      assert.match(notices[0], /cancelled/i);
    }
  });
}

it("reports a stale discard when closing one project without locking its sibling", budget, async t => {
  const f = await pair(t);
  cleanDocument(f.second.webContents, true);
  f.first.transitions.length = 0;
  const notices = [];
  dialog.showMessageBox = async (_, options) => { notices.push(options.message); return { response: 0 }; };
  dialog.showMessageBoxSync = () => {
    const view = f.second.webContents;
    view.emit("did-navigate", {}, view.getURL(), 200);
    return 1;
  };
  f.second.emit("close", { preventDefault() {} });
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(notices.length, 1);
  assert.match(notices[0], /cancelled/i);
  assert.deepEqual(f.first.transitions, []);
  assert.ok(f.second.isEnabled() && !f.second.isDestroyed());
});

for (const mode of ["lost", "edited", "other page", "not committed", "read failed", "edited then read failed",
  "recovery settling", "editor settling"]) {
  it("checks the last editor watch at quit: " + mode, budget, async t => {
    const f = await setup(t, true);
    const win = f.window(), view = win.webContents;
    cleanDocument(view, true);
    const commit = () => {
      if (mode !== "other page" && mode !== "editor settling") view.emit("did-fail-load", {}, -105, "offline", studio, true);
      if (mode === "not committed") return;
      view.mainFrame = {};
      view.emit("did-navigate", {}, view.getURL(), 200);
    };
    const settling = mode.endsWith("settling");
    if (settling) {
      commit();
      view.isLoadingMainFrame = () => true;
    }
    const watch = Promise.withResolvers<boolean>();
    let watches = 0, reads = 0;
    const replace = async () => {
      if (mode.startsWith("edited")) watch.resolve(true);
      else watch.reject(Error("context destroyed"));
      await tick(); // The old context disappears before did-navigate.
      commit();
    };
    const run = view.executeJavaScriptInIsolatedWorld;
    view.executeJavaScriptInIsolatedWorld = (world, scripts) => {
      const code = scripts[0].code;
      if (code.includes("watchLeave")) { watches++; return watch.promise; }
      if (code.includes("editRevision") && ++reads === 2 && mode.endsWith("read failed")) {
        return replace().then(() => { throw Error("context destroyed"); });
      }
      return run(world, scripts);
    };
    if (!settling && !mode.endsWith("read failed")) view.session.cookies.flushStore = replace;
    const prompts = [], notices = [];
    dialog.showMessageBoxSync = (_, options) => {
      prompts.push(options.buttons[1]);
      view.isLoadingMainFrame = () => false;
      return 1;
    };
    dialog.showMessageBox = async (_, options) => { notices.push(options.message); return { response: 0 }; };
    f.quit();
    for (let i = 0; i < 6; i++) await tick();
    const exit = ["lost", "read failed", "recovery settling"].includes(mode);
    assert.deepEqual(prompts, ["Discard and leave"]);
    assert.equal(watches, settling ? 0 : 1);
    assert.equal(win.isDestroyed(), exit);
    assert.equal(notices.length, exit ? 0 : 1);
    if (exit) assert.equal(await f.exited, 0);
    else {
      assert.match(notices[0], /cancelled/i);
      assert.ok(win.isEnabled());
      assert.equal(f.runtime.getState().quit.phase, "Idle");
    }
  });
}

for (const change of ["edit before confirmation", "edit during flush", "navigation during flush"]) {
  it("scopes force close to the unresponsive document: " + change, budget, async t => {
    const f = await setup(t, true);
    const win = f.window(), view = win.webContents;
    cleanDocument(view, true);
    const watch = Promise.withResolvers<boolean>();
    const run = view.executeJavaScriptInIsolatedWorld;
    const prompts = [], notices = [];
    const cancelled = Promise.withResolvers<void>();
    let reads = 0, watches = 0, writes = 0;
    view.executeJavaScriptInIsolatedWorld = (world, scripts) => {
      const code = scripts[0].code;
      if (code.includes("watchLeave")) { watches++; return watch.promise; }
      if (code.includes("editRevision") && ++reads === 2) return new Promise(() => {});
      return run(world, scripts);
    };
    dialog.showMessageBoxSync = (_, options) => { prompts.push(options.buttons[1]); return 1; };
    dialog.showMessageBox = async (_, options) => {
      notices.push(options.message);
      cancelled.resolve();
      return { response: 0 };
    };
    view.session.cookies.flushStore = async () => {
      writes++;
      if (change === "edit during flush") watch.resolve(true);
      if (change === "navigation during flush") view.emit("did-navigate", {}, studio + "editor/other", 200);
      await tick();
    };
    t.mock.timers.enable({ apis: ["setTimeout"] });
    f.quit();
    await tick();
    assert.deepEqual([reads, watches], [2, 1]);
    if (change === "edit before confirmation") watch.resolve(true);
    await tick();
    assert.deepEqual(prompts, ["Discard and leave"]);
    t.mock.timers.tick(5000);
    await Promise.race([f.exited, cancelled.promise]);
    assert.deepEqual(prompts, ["Discard and leave", "Force close"]);
    const exit = change !== "navigation during flush";
    assert.equal(win.isDestroyed(), exit);
    assert.equal(writes, 1);
    assert.equal(notices.length, exit ? 0 : 1);
    if (exit) assert.equal(await f.exited, 0);
    else {
      assert.match(notices[0], /cancelled/i);
      assert.ok(win.isEnabled());
      assert.equal(f.runtime.getState().quit.phase, "Idle");
    }
  });
}

async function stalledPreview(t, reason?: string) {
  const { cancelLeave, isCloseProbe } = await import("../dist/close.js");
  const f = await setup(t, true);
  const win = f.window(), view = win.webContents;
  cleanDocument(view);
  BrowserWindow.getFocusedWindow = () => win;
  const navigate = attachMenuNavigation(win, false, () => true);
  const notices = [], prompts = [];
  dialog.showMessageBox = async (_, options) => { notices.push(options.message); return { response: 0 }; };
  dialog.showMessageBoxSync = (_, options) => { prompts.push(options.buttons[1]); return options.cancelId; };
  // The preview hasn't answered beforeunload and Chromium hasn't finished the 204.
  const pending = new Promise(() => {});
  const loading = Promise.withResolvers<void>();
  view.mainFrame.framesInSubtree.push({
    executeJavaScript: async code => code === "window.closeDecision" ? pending : true,
  });
  const load = view.loadURL;
  let probe;
  view.loadURL = url => {
    if (probe || !isCloseProbe(view, url)) return load(url);
    probe = url;
    return loading.promise;
  };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const project = { kind: "design", id: "coffee" };
  navigate(project);
  await tick();
  assert.ok(probe);
  if (reason) {
    if (reason === "cancel") cancelLeave(win);
    t.mock.timers.tick(reason === "cancel" ? 1001 : 5000);
    await tick();
  }
  return { f, win, view, navigate, project, probe, loading, notices, prompts, isCloseProbe };
}

for (const action of ["retry", "quit", "cancel then quit with draft"]) {
  it("recovers from a stalled preview leave check on " + action, budget, async t => {
    const { f, win, view, navigate, project, probe, notices, prompts, isCloseProbe } = await stalledPreview(t);
    const draft = action === "cancel then quit with draft";
    if (!draft) t.mock.timers.tick(5000);
    await tick();
    assert.equal(notices.length, draft ? 0 : 1);
    if (!draft) assert.match(notices[0], /not responding/);

    cleanDocument(view, draft);
    await view.loadURL(studio);
    if (action === "retry") navigate(project);
    else f.quit();
    await tick();
    // Quit cancels the menu action and can already be waiting for its 204.
    if (draft) {
      assert.deepEqual(prompts, []);
      t.mock.timers.tick(1000);
      await tick();
    }
    assert.deepEqual(prompts, draft ? ["Discard and leave"] : []);
    assert.equal(isCloseProbe(view, probe), action !== "quit");
    if (draft) {
      assert.equal(view.getURL(), studio);
      assert.equal(f.runtime.getState().quit.phase, "Idle");
      assert.ok(win.isEnabled() && !win.isDestroyed());
      cleanDocument(view);
      f.quit();
      assert.equal(await f.exited, 0);
      assert.equal(isCloseProbe(view, probe), false);
    } else if (action === "quit") {
      assert.equal(f.runtime.getState().quit.phase, "Terminated");
      assert.equal(await f.exited, 0);
    } else {
      assert.equal(notices.length, 1);
      assert.equal(view.getURL(), studio + "design/projects/coffee");
    }
  });
}

for (const reason of ["timeout", "cancel"]) {
  it("keeps a declined draft in the editor after a late probe failure: " + reason, budget, async t => {
    const { view, navigate, project, probe, loading, prompts, isCloseProbe } = await stalledPreview(t, reason);
    cleanDocument(view, true);
    navigate(project);
    await tick();
    assert.deepEqual(prompts, ["Discard and leave"]);
    view.emit("did-fail-load", {}, -2, "failed", probe, true);
    loading.reject(Error("failed"));
    await tick();
    assert.equal(view.getURL(), studio);
    assert.equal(isCloseProbe(view, probe), false);
    navigate(project);
    await tick();
    assert.deepEqual(prompts, ["Discard and leave", "Discard and leave"]);
  });

  for (const stage of ["check", "load"]) it(`ignores a late probe start during the retry ${stage}: ${reason}`, budget, async t => {
    const { navigateEditor } = await import("../dist/close.js");
    const { win, view, probe, loading, prompts, isCloseProbe } = await stalledPreview(t, reason);
    cleanDocument(view);
    const destination = studio + "design/projects/coffee";
    const start = url => view.emit("did-start-navigation", { url, isMainFrame: true, isSameDocument: false });
    const load = view.loadURL;
    let retry;
    view.loadURL = url => {
      if (isCloseProbe(view, url)) {
        retry = url;
        if (stage === "check") start(probe);
      } else {
        start(url);
        if (stage === "load") start(probe);
      }
      return load(url);
    };
    assert.ok(await navigateEditor(win, () => true, () => view.loadURL(destination), { destination }));
    assert.ok(retry);
    assert.equal(view.getURL(), destination);
    assert.deepEqual(prompts, []);
    assert.equal(isCloseProbe(view, retry), false);
    assert.equal(isCloseProbe(view, probe), true);
    loading.resolve();
    await tick();
    assert.equal(isCloseProbe(view, probe), false);
  });
}

// Electron reports the unfinished 204 as main-frame loading and holds isolated
// calls until it ends. Only a newer navigation ends it here; stop() must not.
async function pendingProbe(t, reason: string) {
  const s = await stalledPreview(t, reason);
  const { view, loading, isCloseProbe } = s;
  cleanDocument(view);
  await view.loadURL(studio);
  let pending = true;
  const end = () => { pending = false; };
  const ended = loading.promise.then(end, end);
  view.isLoadingMainFrame = () => pending;
  view.stop = () => assert.fail("stop() aborts the page's own saves");
  const run = view.executeJavaScriptInIsolatedWorld, load = view.loadURL;
  let revision = 0;
  view.executeJavaScriptInIsolatedWorld = async (world, scripts) => {
    if (pending) await ended;
    return scripts[0].code.includes("editRevision") ? revision : run(world, scripts);
  };
  view.loadURL = async url => {
    if (isCloseProbe(view, url)) loading.reject(Error("ERR_ABORTED"));
    return load(url);
  };
  const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };
  return { ...s, settle, edit: () => { revision++; } };
}

for (const reason of ["timeout", "cancel"]) {
  it("retries cleanly while Electron still loads the abandoned probe: " + reason, budget, async t => {
    const { view, navigate, project, prompts, settle } = await pendingProbe(t, reason);
    navigate(project);
    await settle();
    assert.deepEqual(prompts, []);
    assert.equal(view.getURL(), studio + "design/projects/coffee");
  });

  for (const saves of [true, false]) it(`settles drafts on quit while the abandoned probe loads: ${reason}, saves=${saves}`, budget, async t => {
    const { f, win, view, prompts, notices, settle, edit } = await pendingProbe(t, reason);
    let state = "unsaved", flushes = 0;
    view.mainFrame.executeJavaScript = async code => {
      if (code.includes("flush")) { flushes++; if (saves) state = "saved"; return null; }
      return { state, revision: 1 };
    };
    notices.length = 0;
    f.quit();
    await settle();
    assert.equal(flushes, 1);
    if (saves) {
      assert.deepEqual(prompts, []);
      assert.equal(await f.exited, 0);
      return;
    }
    const kept = () => {
      assert.equal(view.getURL(), studio);
      assert.equal(f.runtime.getState().quit.phase, "Idle");
      assert.ok(win.isEnabled() && !win.isDestroyed());
    };
    assert.deepEqual(prompts, ["Discard and leave"]);
    kept();

    // Consent covers the revision it was asked about, not a later edit.
    dialog.showMessageBoxSync = (_, options) => { prompts.push(options.buttons[1]); edit(); return 1; };
    f.quit();
    await settle();
    assert.equal(prompts.length, 2);
    assert.equal(notices.length, 1);
    kept();
    dialog.showMessageBoxSync = (_, options) => { prompts.push(options.buttons[1]); return options.cancelId; };
    f.quit();
    await settle();
    assert.equal(prompts.length, 3);
    kept();
  });

  it("still asks when a real navigation replaced the abandoned probe: " + reason, budget, async t => {
    const { view, navigate, project, prompts, settle } = await pendingProbe(t, reason);
    view.emit("did-start-navigation", { url: studio + "other", isMainFrame: true, isSameDocument: false });
    navigate(project);
    await settle();
    assert.deepEqual(prompts, ["Discard and leave"]);
    assert.equal(view.getURL(), studio);
  });
}
