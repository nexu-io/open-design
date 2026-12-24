import type { BrowserWindow, BrowserWindowConstructorOptions } from "electron";
import { setTimeout as delay } from "node:timers/promises";

const bannerHeight = 34;
const rowHeight = 44;

export function windowChromeOptions(platform: NodeJS.Platform, banner: boolean): BrowserWindowConstructorOptions {
  if (platform !== "darwin") return {};
  return {
    titleBarStyle: "hiddenInset",
    minWidth: 720,
    trafficLightPosition: { x: 16, y: ((banner ? bannerHeight : rowHeight) - 14) / 2 },
  };
}

const notice = ".om-app-shell > [data-bf-top-banner]";
const row = ".om-app-shell > .om-app-shell-body";
const collapsed = ".om-app-collapsed-bar";
const sidebar = ".om-app-sidebar-head";
const stage = ".om-stage-top-right-bar";
const details = ".om-media-detail-surface, .om-design-tpl-detail-popup, .om-game-project, .om-gen-lightbox";
const portals = ".om-app-sidebar-drawer, .motion-sidebar-drawer, .om-sa-sidebar-drawer, .om-recovery-screen[data-fullscreen=true]";

// Include stretched link pseudo-elements and potential shadow hosts. The
// document stylesheet cannot select controls inside a shadow root.
const controls = `:is(a, button, input, textarea, select, summary, [contenteditable], [tabindex],
  [role=button], [role=link], [role=menu], [role=menuitem], [role=dialog], [role=combobox],
  [data-bf-top-banner], [data-bf-top-banner] *, [data-stage-filters], [data-stage-filters] *,
  ${stage} > *, ${collapsed} > *, ${sidebar} > *)`;
const noDrag = `
  ${controls}, ${controls}::before, ${controls}::after { -webkit-app-region: no-drag !important; }`;

// The internal label is a pointer-transparent body::before. Our drag box
// occupies its own row, never the promotion or the pinned filters below it.
function reserveTop(scope: string, height: number, fullscreen = false): string {
  return `
    ${scope} { --om-desktop-safe-top: ${height}px !important; }
    ${fullscreen ? "" : `${scope}::before {
      content: "" !important; position: fixed !important; inset: 0 0 auto !important;
      height: ${height}px !important; z-index: 2147483646 !important;
      pointer-events: auto !important; -webkit-app-region: drag !important;
    }`}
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
  if (banner) return noDrag + reserveTop("html", bannerHeight, fullscreen) + `
    body::before {
      box-sizing: border-box !important; height: ${bannerHeight}px !important;
      padding-inline: ${fullscreen ? 0 : 84}px !important; white-space: nowrap !important;
      overflow: hidden !important; text-overflow: ellipsis !important;
    }`;
  if (fullscreen) return noDrag;

  // A transparent navigation overlay passes clicks through to pinned filters.
  // Only use a flex spacer on a normal row. Portals and unknown layouts get
  // their own top strip, including when mounted after navigation.
  const expanded = `:has(${row} ${sidebar} .om-app-brand):has(${row} ${stage})`;
  const compact = `:has(${row} ${collapsed} .om-app-collapsed-bar-left)`;
  const overlay = `:has(${details}, ${portals}, [data-stage-filters][data-stage-pinned],
    ${collapsed}[data-variant=overlay])`;
  const fallback = `html:is(${overlay}, :not(${compact}):not(${expanded}))`;
  const normal = `html:not(${overlay})`;
  const inset = `${normal}:not(:has(${notice}))`;
  return noDrag + reserveTop(fallback, rowHeight) + `
    ${normal} ${notice}, ${inset}${compact} ${row} ${collapsed},
    ${inset}${expanded} ${row} ${sidebar} {
      padding-left: 84px !important;
    }
    /* The stock 232px rail cannot fit the full wordmark and both controls. */
    ${inset}${expanded} ${row} .om-app-sidebar-slot {
      --om-app-sidebar-width: 306px !important;
    }
    ${normal}${compact} ${row} .om-app-collapsed-bar-left { order: -1 !important; }
    ${normal}${compact} ${row} ${collapsed}::before,
    ${normal}${expanded} ${row} ${stage}::before {
      content: "" !important; flex: 1 1 0 !important; height: 32px !important;
      pointer-events: auto !important; -webkit-app-region: drag !important;
    }`;
}

export function attachWindowChrome(win: BrowserWindow, platform: NodeJS.Platform, banner: boolean): void {
  if (platform !== "darwin") return;
  win.on("page-title-updated", event => event.preventDefault());
  const view = win.webContents;
  let fullscreen = win.isFullScreen();
  let generation = 0;
  let key: string | undefined;
  async function apply(current: number): Promise<void> {
    const css = buildDesktopChromeCss(banner, fullscreen);
    const next = await view.insertCSS(css, { cssOrigin: "user" });
    if (view.isDestroyed()) return;
    const stale = current !== generation;
    const previous = stale ? next : key;
    if (!stale) key = next;
    // A document replacement can invalidate its CSS keys before cleanup.
    if (previous && previous !== key) await view.removeInsertedCSS(previous).catch(() => undefined);
  }
  function update(): void {
    const current = ++generation;
    void apply(current).catch(async () => {
      await delay(100);
      if (current === generation && !view.isDestroyed()) await apply(current);
    }).catch(() => {
      if (current === generation && !view.isDestroyed()) console.warn("Window chrome unavailable during navigation.");
    });
  }
  // Cover the initial blank document during account hydration and the new
  // main frame as soon as it commits, before remote scripts reach DOM ready.
  update();
  view.on("did-navigate", () => {
    key = undefined;
    update();
  });
  function ensureChrome(): void {
    if (!key) update();
  }
  view.on("dom-ready", ensureChrome);
  view.on("did-finish-load", ensureChrome);
  win.on("enter-full-screen", () => { fullscreen = true; update(); });
  win.on("leave-full-screen", () => { fullscreen = false; update(); });
}
