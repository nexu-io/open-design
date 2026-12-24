import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setImmediate, setTimeout as delay } from "node:timers/promises";
import { it } from "node:test";
import { attachWindowChrome, buildDesktopChromeCss, windowChromeOptions } from "../dist/window-chrome.js";

function fixture(platform = "darwin", banner = false) {
  const sheets = new Map<string, string>();
  let count = 0;
  const webContents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    async insertCSS(css: string, options: unknown) {
      assert.deepEqual(options, { cssOrigin: "user" });
      const key = String(++count);
      sheets.set(key, css);
      return key;
    },
    async removeInsertedCSS(key: string) { sheets.delete(key); },
  });
  const win = Object.assign(new EventEmitter(), { webContents, isFullScreen: () => false });
  attachWindowChrome(win, platform, banner);
  async function navigate() {
    sheets.clear();
    webContents.emit("did-navigate");
    await setImmediate();
    webContents.emit("dom-ready");
    webContents.emit("did-finish-load");
    await setImmediate();
  }
  return { win, sheets, navigate };
}

it("centers native controls in the 34px label or 44px Studio row", () => {
  assert.deepEqual(windowChromeOptions("darwin", true), {
    titleBarStyle: "hiddenInset", minWidth: 720, trafficLightPosition: { x: 16, y: 10 },
  });
  assert.equal(windowChromeOptions("darwin", false).trafficLightPosition.y, 15);
});

it("reserves an independent drag box below the pointer-transparent internal label", () => {
  const css = buildDesktopChromeCss(true, false);
  assert.match(css, /html::before[^}]*height: 34px[^}]*pointer-events: auto[^}]*app-region: drag/);
  assert.match(css, /padding-top: 34px/);
  assert.match(css, /body::before[^}]*height: 34px[^}]*padding-inline: 84px[^}]*white-space: nowrap/);
  assert.match(css, /--om-desktop-safe-top: 34px/);
  assert.doesNotMatch(css, /padding-left|background:|color:/);
  assert.match(buildDesktopChromeCss(true, true), /padding-inline: 0px/);
});

it("keeps a safe draggable strip until Studio mounts a recognized top row", () => {
  const css = buildDesktopChromeCss(false, false);
  assert.match(css, /html:is\(:has\([^{}]+::before[^}]+height: 44px[^}]+app-region: drag/);
  assert.match(css, /padding-top: 44px/);
  for (const selector of [".om-app-brand", ".om-stage-top-right-bar", ".om-app-collapsed-bar", "[data-bf-top-banner]"]) {
    assert.ok(css.includes(selector));
  }
  assert.match(css, /a, button, input[^}]*role=menuitem[^}]*app-region: no-drag/);
  assert.match(css, /\.om-app-sidebar-drawer[^{}]*\{\s*--om-desktop-safe-top: 44px/);
  assert.ok(css.includes(".om-recovery-screen[data-fullscreen=true]"));
});

it("reapplies on reload and navigation and restores insets after fullscreen", async () => {
  const { win, sheets, navigate } = fixture();
  await navigate();
  await navigate();
  assert.deepEqual([...sheets.keys()], ["3"]);
  win.emit("enter-full-screen");
  await setImmediate();
  assert.deepEqual([...sheets.values()], [buildDesktopChromeCss(false, true)]);
  await navigate();
  assert.doesNotMatch([...sheets.values()][0], /padding-left|padding-top/);
  win.emit("leave-full-screen");
  await setImmediate();
  assert.deepEqual([...sheets.values()], [buildDesktopChromeCss(false, false)]);
  assert.match([...sheets.values()][0], /padding-left: 84px/);
});

it("drops stale insertions across rapid fullscreen changes", async () => {
  const { win, sheets, navigate } = fixture();
  await navigate();
  win.emit("enter-full-screen");
  win.emit("leave-full-screen");
  await setImmediate();
  assert.deepEqual([...sheets.values()], [buildDesktopChromeCss(false, false)]);
});

it("leaves Windows native chrome and content alone", async () => {
  assert.deepEqual(windowChromeOptions("win32", true), {});
  const { win, sheets, navigate } = fixture("win32", true);
  await navigate();
  win.emit("enter-full-screen");
  await setImmediate();
  assert.equal(sheets.size, 0);
});

it("only marks shell-owned boxes draggable and excludes pinned filters and expanded hit areas", () => {
  for (const banner of [true, false]) {
    const css = buildDesktopChromeCss(banner, false);
    const drag = css.split("}").filter(rule => rule.includes("app-region: drag"));
    assert.equal(drag.length, banner ? 1 : 2);
    for (const rule of drag) {
      assert.match(rule, /::before\s*\{\s*content: ""/);
      assert.doesNotMatch(rule, /data-bf-top-banner\]::before/);
    }
    assert.match(css, /\[data-bf-top-banner\] \*[^{}]+::after[^{}]*\{[^}]*app-region: no-drag/);
    assert.doesNotMatch(buildDesktopChromeCss(banner, true), /app-region: drag/);
  }
  const css = buildDesktopChromeCss(false, false);
  assert.match(css, /html:not\(:has\([^{}]*\[data-stage-filters\]\[data-stage-pinned\][^{}]*\.om-stage-top-right-bar::before/);
  assert.match(css, /\.om-app-collapsed-bar::before,[^{]+\{[^}]*flex: 1 1 0/);
});

it("covers the cold blank window and committed page before DOM ready", async () => {
  const { win, sheets } = fixture();
  await setImmediate();
  assert.match([...sheets.values()][0], /app-region: drag/);
  sheets.clear();
  win.webContents.emit("did-navigate");
  await setImmediate();
  assert.deepEqual([...sheets.keys()], ["2"]);
});

it("retries on load completion after DOM-ready injection fails", async () => {
  const { win, sheets } = fixture();
  await setImmediate();
  sheets.clear();
  const view = win.webContents;
  const insert = view.insertCSS;
  view.insertCSS = async () => { throw Error("frame unavailable"); };
  view.emit("did-navigate");
  view.emit("dom-ready");
  await setImmediate();
  assert.equal(sheets.size, 0);
  view.insertCSS = insert;
  view.emit("did-finish-load");
  await setImmediate();
  assert.deepEqual([...sheets.keys()], ["2"]);
  await delay(125);
  assert.deepEqual([...sheets.keys()], ["2"]);
});

it("backs off transient failures even when the page has not finished loading", async () => {
  const { win, sheets } = fixture();
  await setImmediate();
  sheets.clear();
  const view = win.webContents;
  const insert = view.insertCSS;
  view.insertCSS = async () => { throw Error("frame unavailable"); };
  view.emit("did-navigate");
  await setImmediate();
  view.insertCSS = insert;
  assert.equal(sheets.size, 0);
  await delay(125);
  assert.deepEqual([...sheets.keys()], ["2"]);
});

it("keeps the current sheet when a late frame returns an invalid cleanup key", async () => {
  const { win, sheets, navigate } = fixture();
  await setImmediate();
  const view = win.webContents;
  const insert = view.insertCSS;
  const remove = view.removeInsertedCSS;
  const late = Promise.withResolvers<string>();
  view.insertCSS = () => late.promise;
  view.emit("did-navigate");
  view.insertCSS = insert;
  const cleanup: string[] = [];
  view.removeInsertedCSS = async key => {
    cleanup.push(key);
    if (key === "disposed") throw Error("document gone");
    await remove(key);
  };
  await navigate();
  late.resolve("disposed");
  await setImmediate();
  assert.deepEqual(cleanup, ["disposed"]);
  assert.deepEqual([...sheets.keys()], ["2"]);
  win.emit("enter-full-screen");
  await setImmediate();
  assert.deepEqual(cleanup, ["disposed", "2"]);
  assert.deepEqual([...sheets.values()], [buildDesktopChromeCss(false, true)]);
});
