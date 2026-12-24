import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setImmediate, setTimeout as delay } from "node:timers/promises";
import { it } from "node:test";
import { attachWindowChrome, buildDesktopChromeCss, windowChromeOptions } from "../dist/window-chrome.js";

function fixture(platform = "darwin") {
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
  attachWindowChrome(win, platform);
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

it("centers native controls in the 44px Studio row without a packaged banner", () => {
  assert.deepEqual(windowChromeOptions("darwin"), {
    titleBarStyle: "hiddenInset", minWidth: 720, trafficLightPosition: { x: 16, y: 15 },
  });
  for (const fullscreen of [false, true]) {
    assert.doesNotMatch(buildDesktopChromeCss(fullscreen), /body::before|34px/);
  }
});

it("keeps a safe draggable strip until Studio mounts a recognized top row", () => {
  const css = buildDesktopChromeCss(false);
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
  assert.deepEqual([...sheets.values()], [buildDesktopChromeCss(true)]);
  await navigate();
  assert.doesNotMatch([...sheets.values()][0], /padding-left|padding-top/);
  win.emit("leave-full-screen");
  await setImmediate();
  assert.deepEqual([...sheets.values()], [buildDesktopChromeCss(false)]);
  assert.match([...sheets.values()][0], /padding-left: 84px/);
});

it("drops stale insertions across rapid fullscreen changes", async () => {
  const { win, sheets, navigate } = fixture();
  await navigate();
  win.emit("enter-full-screen");
  win.emit("leave-full-screen");
  await setImmediate();
  assert.deepEqual([...sheets.values()], [buildDesktopChromeCss(false)]);
});

it("leaves Windows native chrome and content alone", async () => {
  assert.deepEqual(windowChromeOptions("win32"), {});
  const { win, sheets, navigate } = fixture("win32");
  await navigate();
  win.emit("enter-full-screen");
  await setImmediate();
  assert.equal(sheets.size, 0);
});

it("only marks shell-owned boxes draggable and excludes pinned filters and expanded hit areas", () => {
  const css = buildDesktopChromeCss(false);
  const drag = css.split("}").filter(rule => rule.includes("app-region: drag"));
  assert.equal(drag.length, 5);
  for (const rule of drag) {
    assert.match(rule, /::(?:before|after)\s*\{\s*content: ""/);
    assert.doesNotMatch(rule, /data-bf-top-banner\]::before/);
  }
  assert.match(css, /\[data-bf-top-banner\] \*[^{}]+::after[^{}]*\{[^}]*app-region: no-drag/);
  assert.doesNotMatch(buildDesktopChromeCss(true), /app-region: drag/);
  assert.match(css, /html:not\(:has\([^{}]*\[data-stage-filters\]\[data-stage-pinned\][^{}]*\.om-stage-top-right-bar::before/);
  assert.match(css, /\.om-app-collapsed-bar::before,[^{]+\{[^}]*flex: 1 1 0/);
});

it("separates campaign dragging from the stretched link and the close button", () => {
  const css = buildDesktopChromeCss(false);
  assert.match(css, /\[data-bf-top-banner\] \{\s*--od-drag-width: clamp\(128px, 14vw, 184px\)/);
  assert.match(css, /padding-left: var\(--od-drag-width\)[^}]*> div:has\(> a\) \{ position: relative/);
  assert.match(css, /&::after \{[^}]*width: var\(--od-drag-width\)[^}]*app-region: drag/);
  assert.match(css, /\[data-bf-top-banner\] \*[^{}]*::after[^{}]*\{[^}]*app-region: no-drag/);
  assert.doesNotMatch(buildDesktopChromeCss(true), /--od-drag-width|app-region: drag/);
});

it("gives the promoted navigation row full-height drag gaps outside its buttons", () => {
  const css = buildDesktopChromeCss(false);
  const gap = ".om-app-sidebar-head:not(:has(> .om-app-sidebar-head-actions > .om-sidebar-search)) {";
  assert.ok(css.includes(gap), "the campaign sidebar spacer must not compete with inline search");
  assert.match(css.split(gap)[1], /^\s*gap: 0[^}]*order: 1[^}]*\}\s*&::after \{[^}]*align-self: stretch[^}]*app-region: drag/);
  assert.doesNotMatch(css, /\.om-stage-top-right-bar \{[^}]*pointer-events: auto/);
  assert.match(css, /\.om-stage-top-right-bar::before,[^{}]*\.om-app-collapsed-bar::before \{ height: 100%/);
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
  assert.deepEqual([...sheets.values()], [buildDesktopChromeCss(true)]);
});

it("keeps the native sidebar width and puts collapse above the brand and search", () => {
  const css = buildDesktopChromeCss(false);
  assert.doesNotMatch(css, /--om-app-sidebar-width|306px/);
  assert.match(css, /:not\(:has\(\.om-app-shell > \[data-bf-top-banner\][^{]*\.om-app-sidebar-head \{\s*display: grid/);
  assert.match(css, /height: 88px[^}]*repeat\(2, 44px\)/);
  assert.match(css, /button\[data-slot=icon-button\]:not\(\.om-workspace-search-trigger\) \{ grid-area: 1 \/ 3/);
  assert.match(css, /\.om-app-brand \{\s*grid-area: 2 \/ 1/);
  assert.match(css, /\.om-workspace-search-trigger \{ grid-area: 2 \/ 3/);
  assert.match(css, /&::before, &::after \{[^}]*app-region: drag/);
  assert.match(css, /&::before \{ grid-area: 1 \/ 1 \/ 2 \/ 3/);
  assert.match(css, /&::after \{ grid-area: 2 \/ 2/);
  assert.doesNotMatch(buildDesktopChromeCss(true), /grid-area|display: contents/);
});

it("keeps inline search on the second row without moving its close button into the toggle cell", () => {
  const css = buildDesktopChromeCss(false);
  assert.ok(css.includes(".om-app-sidebar-head-actions:last-child > .om-sidebar-search:first-child > input"));
  assert.match(css, /> \.om-sidebar-search \{\s*grid-area: 2 \/ 1 \/ 3 \/ 4[^}]*width: 100%/);
  assert.match(css, /:has\(> \.om-app-sidebar-head-actions > \.om-sidebar-search\)::after \{ display: none/);
  assert.ok(css.includes("> .om-app-sidebar-head-actions > span.contents > button[data-slot=icon-button]:not(.om-workspace-search-trigger)"));
  assert.doesNotMatch(css, /\.om-app-sidebar-head-actions button\[data-slot=icon-button\]/);
});

it("requires two known, single-button slots and constrains the brand before the fixed action column", () => {
  const css = buildDesktopChromeCss(false);
  const fallback = css.split("--om-desktop-safe-top: 44px")[0];
  assert.ok(fallback.includes("> span.contents:first-child > button[data-slot=button].om-workspace-search-trigger:only-child"));
  assert.ok(fallback.includes("> span.contents:nth-child(2):last-child > button[data-slot=icon-button]:not(.om-workspace-search-trigger):only-child"));
  assert.match(css, /minmax\(0, max-content\) 1fr 28px/);
  assert.match(css, /grid-area: 2 \/ 1 !important;[^}]*min-width: 0[^}]*max-width: 100%[^}]*overflow: hidden/);
});

it("ignores only empty Base UI markers between inline search and the final toggle", () => {
  const css = buildDesktopChromeCss(false);
  const markers = "span[data-base-ui-focus-guard]:empty, span[aria-owns]:empty";
  const second = `span.contents:nth-child(2 of :not(${markers})):last-child`;
  const toggle = "button[data-slot=icon-button]:not(.om-workspace-search-trigger):only-child";
  assert.match(css, /\.om-sidebar-search:first-child > input\):has\([^{}]*span\.contents:nth-child\(2 of/);
  assert.ok(css.includes(`> ${second} > ${toggle}`));
  assert.ok(css.includes("span.contents:nth-child(2):last-child"), "closed search still needs exactly two slots");
});
