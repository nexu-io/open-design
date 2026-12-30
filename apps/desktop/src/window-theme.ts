import { nativeTheme, WebContentsView, type BrowserWindow } from "electron";
import hints from "./i18n/recovery.json" with { type: "json" };
import { isCloseProbe } from "./close.js";
import { isStudioSite } from "./studio.js";

const light = "#f4f4f4";
const dark = "#0c0d0e";

export function attachWindowTheme(win: BrowserWindow, zh: boolean): void {
  const view = win.webContents;
  let committed = false;
  let preferred: string | undefined;
  let timer: NodeJS.Timeout | undefined;
  let previous: string | undefined;
  let next = 0;
  function paint(): void {
    timer = undefined;
    if (win.isDestroyed() || view.isDestroyed()) return;
    const color = (committed && isStudioSite(view.getURL()) && preferred) ||
      (nativeTheme.shouldUseDarkColors ? dark : light);
    if (previous === color) return;
    win.setBackgroundColor(color);
    previous = color;
    next = performance.now() + 250;
  }
  function schedule(): void {
    if (timer) return;
    const delay = next - performance.now();
    if (delay <= 0) paint();
    else timer = setTimeout(paint, Math.ceil(delay));
  }
  function reset(): void {
    committed = false;
    preferred = undefined;
    schedule();
  }
  view.on("did-start-navigation", event => {
    if (event.isMainFrame && !event.isSameDocument && !isCloseProbe(view, event.url)) reset();
  });
  view.on("did-navigate", (_, url, status) => {
    committed = status >= 200 && status < 400 && isStudioSite(url);
    preferred = undefined;
    schedule();
  });
  view.on("render-process-gone", reset);
  view.on("did-change-theme-color", (_, color) => {
    if (!committed || !isStudioSite(view.getURL())) return;
    const value = color?.toLowerCase();
    preferred = value === light || value === dark ? value : undefined;
    schedule();
  });
  nativeTheme.on("updated", schedule);
  win.once("closed", () => {
    clearTimeout(timer);
    nativeTheme.off("updated", schedule);
  });
  paint();
  showLoadingHint(win, zh);
}

// Keep the editor's first navigation, history and ready-to-show signal independent
// of the local hint. Child WebContents must be closed explicitly with their host.
function showLoadingHint(win: BrowserWindow, zh: boolean): void {
  const view = win.webContents;
  const hint = new WebContentsView({
    webPreferences: {
      partition: "studio-loading", sandbox: true, contextIsolation: true, nodeIntegration: false, navigateOnDragDrop: false,
    },
  });
  const contents = hint.webContents;
  hint.setBackgroundColor(nativeTheme.shouldUseDarkColors ? dark : light);
  function center(): void {
    const { width, height } = win.getContentBounds();
    hint.setBounds({ x: Math.floor(width / 2) - 110, y: Math.floor(height / 2) - 24, width: 220, height: 48 });
  }
  win.contentView.addChildView(hint);
  center();
  win.on("resize", center);
  let fallback: NodeJS.Timeout | undefined;
  function dismiss(): void {
    if (contents.isDestroyed()) return;
    clearTimeout(fallback);
    win.off("resize", center);
    win.off("closed", dismiss);
    view.off("dom-ready", observe);
    view.off("did-finish-load", finished);
    view.off("render-process-gone", dismiss);
    if (!win.isDestroyed()) win.contentView.removeChildView(hint);
    contents.close();
  }
  function observe(): void {
    if (!isStudioSite(view.getURL())) return dismiss();
    void view.executeJavaScriptInIsolatedWorld(999, [{ code: `new Promise(resolve => {
      const observer = new PerformanceObserver(list => {
        if (!list.getEntriesByName("first-contentful-paint").length) return;
        observer.disconnect();
        resolve();
      });
      observer.observe({ type: "paint", buffered: true });
    })` }]).then(dismiss, dismiss);
  }
  function finished(): void {
    // A document can finish loading before its first contentful paint, or stay empty.
    fallback = setTimeout(dismiss, 3000);
  }
  win.once("closed", dismiss);
  contents.once("render-process-gone", dismiss);
  view.once("render-process-gone", dismiss);
  view.once("dom-ready", observe);
  view.once("did-finish-load", finished);
  const page = `<!doctype html><html lang="${zh ? "zh" : "en"}"><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <style>body{margin:0;display:grid;place-items:center;height:100vh;font:15px system-ui,sans-serif;
    background:${light};color:#41454b}@media(prefers-color-scheme:dark){body{background:${dark};color:#ddd}}</style>
    <body role="status">${hints.loading[zh ? 0 : 1]}</body></html>`;
  void contents.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(page)).catch(dismiss);
}
