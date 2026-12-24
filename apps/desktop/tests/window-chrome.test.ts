import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setImmediate } from "node:timers/promises";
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
    webContents.emit("dom-ready");
    await setImmediate();
  }
  return { win, sheets, navigate };
}

it("centers native controls in the 34px label or 44px Studio row", () => {
  assert.deepEqual(windowChromeOptions("darwin", true), {
    titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 10 },
  });
  assert.equal(windowChromeOptions("darwin", false).trafficLightPosition.y, 15);
});

it("reserves an independent drag box below the pointer-transparent internal label", () => {
  const css = buildDesktopChromeCss(true, false);
  assert.match(css, /html::before[^}]*height: 34px[^}]*pointer-events: auto[^}]*app-region: drag/);
  assert.match(css, /padding-top: 34px/);
  assert.doesNotMatch(css, /body::before|padding-left/);
  assert.equal(buildDesktopChromeCss(true, true), css);
});

it("keeps a safe draggable strip until Studio mounts a recognized top row", () => {
  const css = buildDesktopChromeCss(false, false);
  assert.match(css, /html:is\(:has\([^{}]+::before[^}]+height: 44px[^}]+app-region: drag/);
  assert.match(css, /padding-top: 44px/);
  for (const selector of [".om-app-brand", ".om-stage-top-right-bar", ".om-app-collapsed-bar", "[data-bf-top-banner]"]) {
    assert.ok(css.includes(selector));
  }
  assert.match(css, /a, button, input[^}]*role=menuitem[^}]*app-region: no-drag/);
});

it("reapplies on reload and navigation and restores insets after fullscreen", async () => {
  const { win, sheets, navigate } = fixture();
  await navigate();
  await navigate();
  assert.deepEqual([...sheets.keys()], ["2"]);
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
