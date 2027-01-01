import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { setImmediate as tick } from "node:timers/promises";

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "electron") return {
      url: `data:text/javascript,import { EventEmitter } from 'node:events'; export const powerMonitor = new EventEmitter(), app = {}, net = {}, BrowserWindow = {}, session = {}, shell = {}, dialog = {};
        export const nativeTheme = new EventEmitter();
        export class WebContentsView {
          constructor(options) { this.preferences = options.webPreferences; }
          webContents = Object.assign(new EventEmitter(), {
            isFocused: () => false,
            loadURL: async url => { this.page = decodeURIComponent(url); },
            close: () => { this.closed = true; }, isDestroyed: () => !!this.closed,
          });
          setBounds(bounds) { this.bounds = bounds; }
          setBackgroundColor(color) { this.color = color; }
        }`,
      shortCircuit: true,
    };
    return next(name, context);
  },
});
const { dialog } = await import("electron");
const { attachStudio, recoveryPage, studio } = await import("../dist/studio.js");
const { retryTarget } = await import("../dist/studio-recovery.js");
const { confirmLeave, isCloseProbe } = await import("../dist/close.js");
const { wordmark } = await import("../dist/loading-wordmark.js");
const { attachWindowTheme } = await import("../dist/window-theme.js");
hooks.deregister();

function editor(t, platform = "darwin", safe = false, login = assert.fail) {
  const inserted = [], removed = [];
  let current = studio, destroyed = false;
  const view = Object.assign(new EventEmitter(), {
    session: { registerPreloadScript() { return "fixture"; }, unregisterPreloadScript() {} },
    getURL: () => current, isDestroyed: () => destroyed, setWindowOpenHandler(handler) { this.openWindow = handler; },
    async executeJavaScriptInIsolatedWorld() { return undefined; },
    async insertCSS(css, options) { inserted.push([css, options]); return "rule-" + inserted.length; },
    async removeInsertedCSS(key) { removed.push(key); },
  });
  const win = Object.assign(new EventEmitter(), { webContents: view, isDestroyed: () => destroyed });
  function close() {
    if (destroyed) return;
    destroyed = true;
    view.emit("destroyed");
    win.emit("closed");
  }
  t.after(close);
  const original = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...original, value: platform });
  let open;
  try { open = attachStudio(win, false, login, safe); }
  finally { Object.defineProperty(process, "platform", original); }
  function navigate(url) {
    view.emit("did-start-navigation", { url, isMainFrame: true, isSameDocument: false });
    current = url;
    view.emit("did-navigate", {}, url, 200);
    view.emit("dom-ready");
  }
  function changeRoute(url) {
    current = url;
    view.emit("did-navigate-in-page", {}, url, true);
  }
  return { win, view, inserted, removed, navigate, changeRoute, close, open };
}

it("applies the user visibility rule in each Mac Studio document, including reloads and siblings", async t => {
  const a = editor(t), b = editor(t);
  assert.deepEqual(a.inserted, []);
  a.navigate(studio + "explore");
  a.navigate(studio + "explore");
  a.navigate("https://apps.open-design.ai/editor/one");
  b.navigate(studio + "editor/two");
  await tick();
  const rule = [".om-capability-index { content-visibility: visible !important; }", { cssOrigin: "user" }];
  assert.deepEqual(a.inserted, [rule, rule, rule]);
  assert.deepEqual(b.inserted, [rule]);
});

it("skips sign-in, recovery and untrusted documents on Mac", async t => {
  const a = editor(t);
  for (const url of [studio + "auth/login", studio + "%61uth/login", "https://apps.open-design.ai/auth/login",
    recoveryPage(false), recoveryPage(false, true), recoveryPage(false, false, true), "https://example.org/studio/",
    "https://open-design.ai/", "https://open-design.ai/studio%2Fexplore"]) a.navigate(url);
  await tick();
  assert.deepEqual(a.inserted, []);
});

for (const platform of ["linux", "win32"]) it("leaves Studio unchanged on " + platform, async t => {
  const a = editor(t, platform);
  a.navigate(studio + "explore");
  await tick();
  assert.deepEqual(a.inserted, []);
});

it("removes a late rule after navigation and tolerates failed cleanup", async t => {
  const a = editor(t);
  const pending = Promise.withResolvers<string>();
  a.view.insertCSS = () => pending.promise;
  a.view.removeInsertedCSS = async key => { a.removed.push(key); throw Error("Document gone"); };
  a.navigate(studio);
  a.navigate(studio + "auth/login");
  pending.resolve("old");
  await tick();
  assert.deepEqual(a.removed, ["old"]);
});

it("ignores a stale ready event while leaving Studio and removes the rule on an in-page login", async t => {
  const a = editor(t);
  a.navigate(studio);
  await tick();
  a.changeRoute(studio + "auth/login");
  assert.deepEqual(a.removed, ["rule-1"]);
  a.navigate(studio + "explore");
  await tick();
  a.view.emit("did-start-navigation", { url: "https://example.org", isMainFrame: true, isSameDocument: false });
  a.view.emit("dom-ready");
  await tick();
  assert.equal(a.inserted.length, 2);
});

it("handles a rejected insertion after destruction without touching the retired view", async t => {
  const a = editor(t);
  const pending = Promise.withResolvers<string>();
  a.view.insertCSS = () => pending.promise;
  a.navigate(studio);
  a.close();
  pending.reject(Error("View gone"));
  await tick();
  assert.deepEqual(a.removed, []);
});

it("keeps the main document eligible during subframe navigation", async t => {
  const a = editor(t);
  a.view.emit("did-start-navigation", { url: "https://example.org/", isMainFrame: false, isSameDocument: false });
  a.view.emit("dom-ready");
  await tick();
  assert.equal(a.inserted.length, 1);
});

it("never calls a destroyed view when insertion resolves late or ready fires again", async t => {
  const a = editor(t);
  const pending = Promise.withResolvers<string>();
  let calls = 0;
  a.view.insertCSS = () => { calls++; return pending.promise; };
  a.navigate(studio);
  a.close();
  pending.resolve("old");
  a.view.emit("dom-ready");
  await tick();
  assert.equal(calls, 1);
  assert.deepEqual(a.removed, []);
});

it("ignores only the active close probe and still recovers an ordinary main-frame failure", async t => {
  const { view, win, navigate } = editor(t);
  const loads = [];
  const frame = { framesInSubtree: [] };
  frame.framesInSubtree.push(frame);
  Object.assign(view.session, { protocol: { handle() {}, unhandle() {} }, flushStorageData() {} });
  Object.assign(view, {
    id: 1, mainFrame: frame, isCrashed: () => false, isLoadingMainFrame: () => false,
    executeJavaScriptInIsolatedWorld: async (_, [{ code }]) => !code.includes("hasUnsent"),
    async loadURL(url) {
      loads.push(url);
      if (isCloseProbe(view, url)) {
        view.emit("did-start-navigation", { url, isMainFrame: true, isSameDocument: false });
        view.emit("did-fail-load", {}, -2, "", url, true);
      }
    },
  });
  navigate(studio + "explore");
  assert.equal(await confirmLeave(win), "allow");
  assert.equal(loads.length, 1);
  assert.match(loads[0], /^od-close:\/\/local\//);
  view.emit("did-fail-load", {}, -106, "", studio + "explore", true);
  assert.equal(loads[1], recoveryPage(false));
});

it("rebuilds a crashed recovery document without resetting the project or the crash budget", async t => {
  const { view, navigate } = editor(t, "win32");
  const loads = [];
  const project = studio + "editor/keep";
  view.session.flushStorageData = () => {};
  view.loadURL = async url => { loads.push(url); navigate(url); };
  let notices = 0;
  dialog.showErrorBox = () => notices++;
  navigate(project);
  view.emit("did-fail-load", {}, -106, "", project, true);
  for (let i = 0; i < 6; i++) view.emit("render-process-gone", {}, { reason: "crashed" });
  assert.equal(retryTarget(view), project);
  assert.deepEqual(loads, Array(4).fill(recoveryPage(false)));
  assert.equal(notices, 1);
  navigate(project);
  view.emit("render-process-gone", {}, { reason: "crashed" });
  assert.equal(loads.length, 5);
});

for (const safe of [false, true]) it(`preserves early crash recovery through account initialization (safe=${safe})`, t => {
  const { view, open } = editor(t, "linux", safe);
  view.getURL = () => "";
  const loads = [];
  view.session.flushStorageData = () => {};
  view.loadURL = async url => { loads.push(url); };
  view.emit("render-process-gone", {}, { reason: "crashed" });
  open();
  assert.deepEqual(loads, [recoveryPage(false, safe)]);
});

function opening(t, platform = "win32", zh = false) {
  const login = t.mock.fn();
  let dismiss;
  const { win, view, close, navigate } = editor(t, platform, false, () => { dismiss(); login(); });
  const children = new Set(), paint = Promise.withResolvers();
  const size = { width: 800, height: 600 };
  Object.assign(win, {
    contentView: { addChildView: child => children.add(child), removeChildView: child => children.delete(child) },
    isFocused: () => true, getContentBounds: () => size, setBackgroundColor(color) { this.color = color; },
  });
  view.session.flushStorageData = () => {};
  view.loadURL = async () => {};
  view.getBackgroundThrottling = () => true;
  view.setBackgroundThrottling = t.mock.fn();
  view.invalidate = t.mock.fn();
  view.focus = t.mock.fn();
  view.mainFrame = { executeJavaScript: t.mock.fn(() => paint.promise) };
  const original = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...original, value: platform });
  try { dismiss = attachWindowTheme(win, zh); }
  finally { Object.defineProperty(process, "platform", original); }
  return { win, view, close, navigate, children, hint: [...children][0], size, paint, login };
}

for (const platform of ["darwin", "linux"]) it("skips the loading view on " + platform, t => {
  assert.equal(opening(t, platform).children.size, 0);
});

it("covers the Windows content area with the Studio wordmark without taking focus", t => {
  const { win, view, hint, size } = opening(t);
  assert.equal(hint.preferences.focusOnNavigation, false);
  win.isFocused = () => false;
  hint.webContents.emit("focus");
  assert.equal(view.focus.mock.callCount(), 0);
  win.isFocused = () => true;
  hint.webContents.emit("focus");
  assert.equal(view.focus.mock.callCount(), 1);
  assert.equal(hint.color, win.color);
  assert.deepEqual(hint.bounds, { x: 0, y: 0, ...size });
  size.width = 1024;
  win.emit("resize");
  assert.deepEqual(hint.bounds, { x: 0, y: 0, ...size });
  assert.match(hint.page, /role="status" aria-label="Loading Studio…"/);
  assert.match(opening(t, "win32", true).hint.page, /aria-label="正在加载 Studio…"/);
  assert.match(hint.page, /width:min\(192px,68vw\);height:32px/);
  const svg = hint.page.match(/<svg\b[^>]*>.*?<\/svg>/s)?.[0];
  assert.ok(svg);
  assert.match(svg, /^<svg width="1705" height="291" viewBox="0 0 1705 291"/);
  assert.equal(svg.match(/<path\b[^>]* d="M[^"]+"/g)?.length, 12);
});

for (const focused of [true, false]) {
  it(`returns focus after a wordmark click only in the active window (focused=${focused})`, async t => {
    const { win, view, hint, navigate, paint, children } = opening(t);
    navigate(studio);
    hint.webContents.emit("focus");
    // The immediate focus request can be lost while the hint is still attached.
    view.focus = t.mock.fn(() => assert.equal(children.size, 0));
    win.isFocused = () => focused;
    paint.resolve();
    await tick();
    assert.ok(hint.closed);
    assert.equal(view.focus.mock.callCount(), focused ? 1 : 0);
  });
}

const cloud = new URL("../../../products/cloud/", import.meta.url);
if (existsSync(cloud)) it("matches the Cloud loading wordmark exactly", () => {
  const svg = readFileSync(new URL("packages/design-system/brand/loading-wordmark.svg", cloud), "utf8");
  assert.equal(wordmark, svg.trim().replaceAll("\r\n", "\n"));
});

it("waits through slow loads and removes the wordmark on buffered first contentful paint", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { view, navigate, children, paint, hint } = opening(t);
  assert.deepEqual(view.setBackgroundThrottling.mock.calls[0].arguments, [false]);
  view.emit("did-fail-load", {}, -106, "", studio, false);
  t.mock.timers.tick(60000);
  assert.equal(children.size, 1);
  navigate(studio);
  const [code] = view.mainFrame.executeJavaScript.mock.calls[0].arguments;
  assert.match(code, /first-contentful-paint/);
  assert.match(code, /buffered: true/);
  assert.equal(children.size, 1);
  paint.resolve();
  await tick();
  assert.deepEqual(view.setBackgroundThrottling.mock.calls[1].arguments, [true]);
  assert.equal(view.invalidate.mock.callCount(), 1);
  assert.equal(view.focus.mock.callCount(), 0);
  assert.equal(children.size, 0);
  assert.ok(hint.closed);
});

it("waits for the renderer to respond after DOM readiness when paint is missing", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { view, navigate, children, hint } = opening(t);
  navigate(studio);
  const response = Promise.withResolvers();
  view.mainFrame.executeJavaScript = t.mock.fn(() => response.promise);
  t.mock.timers.tick(1999);
  assert.equal(view.mainFrame.executeJavaScript.mock.callCount(), 0);
  t.mock.timers.tick(1);
  assert.equal(view.mainFrame.executeJavaScript.mock.callCount(), 1);
  t.mock.timers.tick(32000);
  assert.equal(children.size, 1);
  hint.webContents.isFocused = () => true;
  response.resolve();
  await tick();
  assert.equal(children.size, 0);
  assert.equal(view.focus.mock.callCount(), 1);
});

it("bounds the Windows loading view after commit even if paint never arrives", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { view, navigate, children, hint } = opening(t);
  t.mock.timers.tick(30000);
  navigate(studio);
  t.mock.timers.tick(34000);
  assert.equal(children.size, 1);
  hint.webContents.isFocused = () => true;
  t.mock.timers.tick(6000);
  assert.equal(view.focus.mock.callCount(), 1);
  assert.deepEqual(view.setBackgroundThrottling.mock.calls[1].arguments, [true]);
  assert.equal(children.size, 0);
  assert.ok(hint.closed);
});

for (const path of ["will-redirect", "will-navigate", "window.open"]) {
  it("uncovers sign-in before first paint via " + path, async t => {
    const { view, children, login, navigate, hint, paint } = opening(t);
    hint.webContents.emit("focus");
    view.focus.mock.resetCalls();
    if (path !== "will-redirect") navigate(studio);
    const url = studio + "auth/login";
    if (path === "window.open") assert.deepEqual(view.openWindow({ url }), { action: "deny" });
    else view.emit(path, { url, isMainFrame: true, preventDefault() {} });
    assert.equal(login.mock.callCount(), 1);
    assert.equal(children.size, 0);
    paint.resolve();
    await tick();
    assert.equal(view.focus.mock.callCount(), 0);
  });
}

for (const reason of ["failure", "401", "503", "recovery", "login", "crash", "hint crash", "closed"]) {
  it("immediately closes the loading view on " + reason, t => {
    const { view, children, hint, close } = opening(t);
    hint.webContents.emit("focus");
    view.focus.mock.resetCalls();
    switch (reason) {
      case "failure": view.emit("did-fail-load", {}, -106, "", studio, true); break;
      case "401": case "503": view.emit("did-navigate", {}, studio, Number(reason)); break;
      case "recovery": view.emit("did-navigate", {}, recoveryPage(false), 200); break;
      case "login": view.emit("did-navigate", {}, studio + "auth/login", 200); break;
      case "crash": view.emit("render-process-gone", {}, { reason: "crashed" }); break;
      case "hint crash": hint.webContents.emit("render-process-gone"); break;
      case "closed": close(); break;
    }
    assert.ok(hint.closed);
    assert.equal(view.focus.mock.callCount(), 0);
    if (reason !== "closed") assert.equal(children.size, 0);
    assert.equal(view.mainFrame.executeJavaScript.mock.callCount(), 0);
  });
}
