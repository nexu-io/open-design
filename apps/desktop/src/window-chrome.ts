import type { BrowserWindow, BrowserWindowConstructorOptions } from "electron";
import { setTimeout as delay } from "node:timers/promises";

const rowHeight = 44;

export function windowChromeOptions(platform: NodeJS.Platform): BrowserWindowConstructorOptions {
  if (platform !== "darwin") return {};
  return {
    titleBarStyle: "hiddenInset",
    minWidth: 720,
    trafficLightPosition: { x: 16, y: (rowHeight - 14) / 2 },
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

// Reserve a separate drag strip when no safe navigation spacer is available.
function reserveTop(scope: string): string {
  return `
    ${scope} { --om-desktop-safe-top: ${rowHeight}px !important; }
    ${scope}::before {
      content: "" !important; position: fixed !important; inset: 0 0 auto !important;
      height: ${rowHeight}px !important; z-index: 2147483646 !important;
      pointer-events: auto !important; -webkit-app-region: drag !important;
    }
    ${scope} body {
      box-sizing: border-box !important; padding-top: ${rowHeight}px !important;
    }
    ${scope} :is(${details}) {
      top: ${rowHeight}px !important; height: calc(100dvh - ${rowHeight}px) !important;
    }
    ${scope} #root, ${scope} .om-application {
      height: calc(100dvh - ${rowHeight}px) !important; min-height: 0 !important;
    }`;
}

export function buildDesktopChromeCss(fullscreen: boolean): string {
  if (fullscreen) return noDrag;

  // Search replaces the first tooltip with an inline editor. Match exactly
  // two action slots so an extra control cannot share a grid cell.
  const actions = ".om-app-sidebar-head-actions";
  const search = "button[data-slot=button].om-workspace-search-trigger";
  const toggle = "button[data-slot=icon-button]:not(.om-workspace-search-trigger)";
  const slots = `${row} ${sidebar} > .om-app-brand:first-child + ${actions}:last-child`;
  const closed = `:has(${slots} > span.contents:first-child > ${search}:only-child)` +
    `:has(${slots} > span.contents:nth-child(2):last-child > ${toggle}:only-child)`;
  // Base UI inserts empty focus and ownership markers while results are open.
  // Count every other sibling so a third action still triggers the safe strip.
  const markers = "span[data-base-ui-focus-guard]:empty, span[aria-owns]:empty";
  const editing = `:has(${slots} > .om-sidebar-search:first-child > input)` +
    `:has(${slots} > span.contents:nth-child(2 of :not(${markers})):last-child > ${toggle}:only-child)`;
  const expanded = `:is(${closed}, ${editing}):has(${row} ${stage})`;
  const compact = `:has(${row} ${collapsed} .om-app-collapsed-bar-left)`;
  const overlay = `:has(${details}, ${portals}, [data-stage-filters][data-stage-pinned],
    ${collapsed}[data-variant=overlay])`;
  // Pinned filters only overlay the stage. The sidebar still has room for
  // native controls, so scrolling must not add a third row or shift the menu.
  const twoRows = `${expanded}:not(:has(${notice}, ${details}, ${portals})):not(${compact})`;
  const fallback = `html:is(${overlay}, :not(${compact}):not(${expanded})):not(${twoRows})`;
  const normal = `html:not(${overlay})`;
  const inset = `${normal}:not(:has(${notice}))`;
  const promoted = `${normal}:has(${notice})`;
  return noDrag + reserveTop(fallback) + `
    /* The campaign link stretches to its positioned ancestor. Confine it
       to the content and reserve a real drag target beside the lights. */
    ${normal} ${notice} {
      --od-drag-width: clamp(128px, 14vw, 184px);
      padding-left: var(--od-drag-width) !important;
      & > div:has(> a) { position: relative !important; }
      &::after {
        content: "" !important; position: absolute !important; inset: 0 auto 0 0 !important;
        width: var(--od-drag-width) !important; pointer-events: auto !important;
        -webkit-app-region: drag !important;
      }
    }
    /* Inline search replaces the logo and needs the entire flex row. */
    ${promoted}${expanded} ${row} ${sidebar}:not(:has(> ${actions} > .om-sidebar-search)) {
      gap: 0 !important;
      & > ${actions} { order: 1 !important; }
      &::after {
        content: "" !important; flex: 1 1 0 !important; align-self: stretch !important;
        -webkit-app-region: drag !important;
      }
    }
    ${inset}${compact} ${row} ${collapsed} {
      padding-left: 84px !important;
    }
    /* Keep the original action group reachable even if its shape changes. */
    ${fallback} ${row} ${sidebar} > .om-app-brand {
      flex-shrink: 1 !important; min-width: 0 !important; overflow: hidden !important;
    }
    html${twoRows} ${row} ${sidebar} {
      display: grid !important; height: ${2 * rowHeight}px !important;
      grid-template: repeat(2, ${rowHeight}px) / minmax(0, max-content) 1fr 28px !important;
      gap: 0 !important; align-items: center !important;
      & > ${actions}, & > ${actions} > span.contents { display: contents !important; }
      & > ${actions} > span.contents > ${toggle} { grid-area: 1 / 3 !important; }
      & > .om-app-brand {
        grid-area: 2 / 1 !important; min-width: 0 !important;
        max-width: 100% !important; overflow: hidden !important;
      }
      & > ${actions} > span.contents > ${search} { grid-area: 2 / 3 !important; }
      & > ${actions} > .om-sidebar-search {
        grid-area: 2 / 1 / 3 / 4 !important; width: 100% !important; min-width: 0 !important;
      }
      &:has(> ${actions} > .om-sidebar-search)::after { display: none !important; }
      /* Only the two unoccupied grid cells can start window drags. */
      &::before, &::after {
        content: "" !important; height: 100% !important;
        -webkit-app-region: drag !important;
      }
      &::before { grid-area: 1 / 1 / 2 / 3 !important; }
      &::after { grid-area: 2 / 2 !important; }
    }
    ${promoted}${expanded} ${row} ${stage}::before,
    ${promoted}${compact} ${row} ${collapsed}::before { height: 100% !important; }
    ${normal}${compact} ${row} .om-app-collapsed-bar-left { order: -1 !important; }
    ${normal}${compact} ${row} ${collapsed}::before,
    ${normal}${expanded} ${row} ${stage}::before {
      content: "" !important; flex: 1 1 0 !important; height: 32px !important;
      pointer-events: auto !important; -webkit-app-region: drag !important;
    }`;
}

export function attachWindowChrome(win: BrowserWindow, platform: NodeJS.Platform): void {
  if (platform !== "darwin") return;
  win.on("page-title-updated", event => event.preventDefault());
  const view = win.webContents;
  let fullscreen = win.isFullScreen();
  let generation = 0;
  let key: string | undefined;
  async function apply(current: number): Promise<void> {
    const css = buildDesktopChromeCss(fullscreen);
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
