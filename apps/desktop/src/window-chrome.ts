import type { BrowserWindow, BrowserWindowConstructorOptions } from "electron";

const bannerHeight = 34;
const rowHeight = 44;

export function windowChromeOptions(platform: NodeJS.Platform, banner: boolean): BrowserWindowConstructorOptions {
  if (platform !== "darwin") return {};
  return {
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: ((banner ? bannerHeight : rowHeight) - 14) / 2 },
  };
}

const notice = ".om-app-shell > [data-bf-top-banner]";
const firstRow = ".om-app-shell > .om-app-shell-body:first-child";
const collapsed = ".om-app-collapsed-bar";
const sidebar = ".om-app-sidebar-head";
const stage = ".om-stage-top-right-bar";
const details = ".om-media-detail-surface, .om-design-tpl-detail-popup, .om-game-project, .om-gen-lightbox";
const controls = `a, button, input, textarea, select, summary, [contenteditable], [tabindex],
  [role=button], [role=link], [role=menu], [role=menuitem], [role=dialog], [role=combobox]`;

// The internal label is a pointer-transparent body::before. Reserve its own
// space above Studio (including the promotion link) and drag on a separate box.
function reserveTop(scope: string, height: number): string {
  return `
    ${scope}::before {
      content: "" !important; position: fixed !important; inset: 0 0 auto !important;
      height: ${height}px !important; z-index: 2147483646 !important;
      pointer-events: auto !important; -webkit-app-region: drag !important;
    }
    ${scope} body {
      box-sizing: border-box !important; padding-top: ${height}px !important;
    }
    ${scope} :is(${details}) {
      top: ${height}px !important; height: calc(100dvh - ${height}px) !important;
    }
    ${scope} #root, ${scope} .om-application {
      height: calc(100dvh - ${height}px) !important; min-height: 0 !important;
    }`;
}

export function buildDesktopChromeCss(banner: boolean, fullscreen: boolean): string {
  // :has follows async mounts, in-page navigation and promo dismissal without
  // executing scripts in the remote document. Unknown layouts keep a safe row.
  const expanded = `:has(${firstRow} ${sidebar} .om-app-brand):has(${firstRow} ${stage})`;
  const unknown = `html:is(:has(${details}), :not(:has(${notice}, ${firstRow} ${collapsed})):not(${expanded}))`;
  const drag = `
    :is(${notice}, ${sidebar}, ${stage}, ${collapsed}) {
      -webkit-app-region: drag !important; user-select: none !important;
    }
    :is(${controls}) { -webkit-app-region: no-drag !important; }`;
  if (banner) return drag + reserveTop("html", bannerHeight);
  if (fullscreen) return drag;
  return drag + reserveTop(unknown, rowHeight) + `
    ${notice}, ${firstRow} ${collapsed}, html${expanded} ${firstRow} ${sidebar} {
      padding-left: 84px !important;
    }
    /* The stock 232px rail cannot fit the full wordmark and both controls. */
    html${expanded} ${firstRow} .om-app-sidebar-slot {
      --om-app-sidebar-width: 306px !important;
    }`;
}

export function attachWindowChrome(win: BrowserWindow, platform: NodeJS.Platform, banner: boolean): void {
  if (platform !== "darwin") return;
  win.on("page-title-updated", event => event.preventDefault());
  const view = win.webContents;
  let fullscreen = win.isFullScreen();
  let generation = 0;
  let key: string | undefined;
  async function apply(current: number, retry: boolean): Promise<void> {
    const next = await view.insertCSS(buildDesktopChromeCss(banner, fullscreen), { cssOrigin: "user" })
      .catch(error => {
        if (!retry) throw error;
        return undefined;
      });
    if (next === undefined) {
      if (current === generation && !view.isDestroyed()) await apply(current, false);
      return;
    }
    if (view.isDestroyed()) return;
    const stale = current !== generation;
    const previous = stale ? next : key;
    if (!stale) key = next;
    if (previous && previous !== key) await view.removeInsertedCSS(previous);
  }
  function update(): void {
    void apply(++generation, true).catch(() => {
      if (!view.isDestroyed()) console.warn("Window chrome unavailable during navigation.");
    });
  }
  view.on("dom-ready", () => {
    key = undefined;
    update();
  });
  win.on("enter-full-screen", () => { fullscreen = true; update(); });
  win.on("leave-full-screen", () => { fullscreen = false; update(); });
}
