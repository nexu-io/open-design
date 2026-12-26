// Witness Chromium's trusted input on the old document. Never synthesize DOM events or set the text value.
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { powerMonitor, net } from "electron";
import { studio } from "../../../dist/studio.js";

async function watch(win) {
  const view = win.webContents;
  win.show();
  win.focus();
  view.focus();
  await view.executeJavaScript(`{
    const input = document.querySelector('textarea');
    input.focus();
    input.oninput = e => { if (e.isTrusted && input.value === 'x') document.title = 'typed'; };
  } true`);
  const typed = Promise.withResolvers();
  view.on("page-title-updated", (_, title) => { if (title === "typed") typed.resolve(true); });
  return async () => {
    if (!win.isEnabled()) return false;
    win.focus();
    view.focus();
    // A committed duplicate replaces the document that watch() focused.
    // Click the visible textarea in the current document before typing.
    for (const type of ["mouseDown", "mouseUp"])
      view.sendInputEvent({ type, x: 20, y: 18, button: "left", clickCount: 1 });
    view.sendInputEvent({ type: "char", keyCode: "x" });
    assert.ok(await Promise.race([typed.promise, delay(1200, false)]), "trusted input not witnessed");
    console.log("WITNESS trusted edit");
    return true;
  };
}
const retained = async view => {
  assert.ok(!view.isDestroyed(), "editor destroyed with late input");
  assert.equal(await view.executeJavaScript("document.querySelector('textarea')?.value"), "x", "late draft lost");
};

// Slow the replacement response, leaving the old document in place after consent.
export async function duringNavigation(win, start) {
  const enter = await watch(win);
  const view = win.webContents;
  let loaded;
  const release = Promise.withResolvers();
  let accepted;
  try {
    await start(release.promise);
    loaded = once(view, "did-finish-load");
    await delay(100);
    accepted = await enter();
  } finally { release.resolve(); }
  await Promise.race([loaded, delay(1500)]);
  if (accepted) await retained(view);
  if (accepted) console.log("WITNESS retained");
  return accepted;
}

// Delay delivery of the last clean reply. The result of the renderer probe is unchanged.
export async function duringConsent(win, start, settled) {
  const enter = await watch(win);
  const view = win.webContents;
  const execute = view.executeJavaScriptInIsolatedWorld.bind(view);
  let reads = 0;
  const measured = Promise.withResolvers();
  view.executeJavaScriptInIsolatedWorld = async (world, scripts, ...args) => {
    const result = await execute(world, scripts, ...args);
    if (world === 999 && scripts[0].code.includes("hasUnsent") && ++reads === 2) {
      try { measured.resolve(await enter()); } catch (error) { measured.reject(error); }
    }
    return result;
  };
  start();
  const accepted = await measured.promise;
  await settled();
  if (accepted) await retained(view);
  if (accepted) console.log("WITNESS retained");
  if (!view.isDestroyed()) view.executeJavaScriptInIsolatedWorld = execute;
  return accepted;
}

export async function duringRetry(win, sibling, auto, hold) {
  const view = win.webContents;
  const page = once(view, "did-finish-load");
  view.emit("did-fail-load", {}, -106, "", studio, true);
  await page;
  assert.ok(view.getURL().startsWith("data:"));
  assert.equal(await view.executeJavaScript("document.querySelectorAll('input,textarea,[contenteditable]').length"), 0);
  const enter = await watch(sibling);
  const online = net.isOnline;
  const release = Promise.withResolvers();
  const loaded = once(view, "did-finish-load");
  try {
    const started = hold(release.promise);
    net.isOnline = () => true;
    if (auto) powerMonitor.emit("resume");
    else await view.executeJavaScript("document.querySelector('a').click()");
    await started;
    assert.ok(await enter());
  } finally { release.resolve(); net.isOnline = online; }
  await loaded;
  await retained(sibling.webContents);
}

export async function duringUpdate(win, runtime) {
  const { prepareRestart } = await import("../../../dist/update-restart.js");
  await watch(win);
  let rechecked = false, committed = false;
  const result = await prepareRestart(runtime, win, async () => {
    rechecked = true;
    assert.equal(win.isEnabled(), false);
    // Model an already queued keystroke even though the OS window is disabled.
    win.webContents.sendInputEvent({ type: "char", keyCode: "x" });
    await retained(win.webContents);
    return () => {};
  }, () => { committed = true; });
  assert.ok(rechecked && !committed && !result && win.isEnabled());
  await retained(win.webContents);
}
