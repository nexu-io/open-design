import { nativeTheme, type BrowserWindow } from "electron";
import { isCloseProbe } from "./close.js";
import { isStudioSite } from "./studio.js";

const light = "#f4f4f4";
const dark = "#0c0d0e";

export function attachWindowTheme(win: BrowserWindow): void {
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
}
