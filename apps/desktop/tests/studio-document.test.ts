import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { setImmediate as tick } from "node:timers/promises";

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "electron") return {
      url: `data:text/javascript,import { EventEmitter } from 'node:events'; export const powerMonitor = new EventEmitter(), app = {}, net = {}, BrowserWindow = {}, session = {}, shell = {}, dialog = {};
        export const nativeTheme = new EventEmitter();
        export class WebContentsView {
          webContents = Object.assign(new EventEmitter(), {
            loadURL: async url => { this.page = decodeURIComponent(url); },
            close: () => { this.closed = true; }, isDestroyed: () => !!this.closed,
          });
          setBounds() {}
          setBackgroundColor() {}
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
const { attachWindowTheme } = await import("../dist/window-theme.js");
hooks.deregister();

function editor(t, platform = "darwin", safe = false) {
  const inserted = [], removed = [];
  let current = studio, destroyed = false;
  const view = Object.assign(new EventEmitter(), {
    session: { registerPreloadScript() { return "fixture"; }, unregisterPreloadScript() {} },
    getURL: () => current, isDestroyed: () => destroyed, setWindowOpenHandler() {},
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
  try { open = attachStudio(win, false, assert.fail, safe); }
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

function opening(t, zh = false) {
  const { win, view, open, navigate, close } = editor(t, "win32");
  const children = new Set(), history = [];
  Object.assign(win, {
    contentView: { addChildView: child => children.add(child), removeChildView: child => children.delete(child) },
    getContentBounds: () => ({ width: 800, height: 600 }), setBackgroundColor() {},
  });
  view.session.flushStorageData = () => {};
  view.loadURL = async url => { history.push(url); };
  attachWindowTheme(win, zh);
  win.emit("show");
  return { view, open, navigate, close, children, history };
}

it("shows a local hint before opening each editor and never adds it to Back history", async t => {
  const a = opening(t), b = opening(t, true);
  assert.equal(a.children.size, 1);
  const [hint] = a.children;
  assert.match(hint.page, /Loading Studio/);
  assert.match(hint.page, /prefers-color-scheme:dark/);
  assert.match([...b.children][0].page, /正在加载 Studio/);
  assert.deepEqual(a.history, []);
  const project = studio + "editor/keep";
  a.open(project);
  b.open();
  const paint = Promise.withResolvers();
  a.view.executeJavaScriptInIsolatedWorld = async (_, [{ code }]) =>
    code.includes("first-contentful-paint") ? paint.promise : undefined;
  a.navigate(project);
  await tick();
  assert.equal(a.children.size, 1);
  paint.resolve();
  await tick();
  assert.equal(a.children.size, 0);
  assert.ok(hint.closed);
  assert.deepEqual(a.history, [project]);
  assert.equal(b.children.size, 1);
  assert.deepEqual(b.history, [studio]);
  const [other] = b.children;
  b.close();
  assert.ok(other.closed);
});

it("reveals the existing offline recovery page when the initial Studio load fails", t => {
  const a = opening(t);
  a.open();
  a.view.emit("did-fail-load", {}, -106, "", studio, false);
  assert.equal(a.children.size, 1);
  a.view.emit("did-fail-load", {}, -106, "", studio, true);
  assert.deepEqual(a.history, [studio, recoveryPage(false)]);
  a.navigate(a.history[1]);
  assert.equal(a.children.size, 0);
});

it("dismisses the hint even if a finished document never reports a paint", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const a = opening(t);
  a.open();
  a.view.executeJavaScriptInIsolatedWorld = () => new Promise(() => {});
  a.navigate(studio);
  a.view.emit("did-finish-load");
  t.mock.timers.tick(3000);
  assert.equal(a.children.size, 0);
});
