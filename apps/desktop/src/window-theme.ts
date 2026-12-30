import { nativeTheme, WebContentsView, type BrowserWindow } from "electron";
import hints from "./i18n/recovery.json" with { type: "json" };
import { wordmark } from "./loading-wordmark.js";
import { isCloseProbe } from "./close.js";
import { isStudioSite } from "./studio.js";

const light = "#f4f4f4";
const dark = "#0c0d0e";

export function attachWindowTheme(win: BrowserWindow, zh: boolean): () => void {
  const view = win.webContents;
  let hint: ReturnType<typeof showLoadingHint> | undefined;
  if (process.platform === "win32") hint = showLoadingHint(win, zh, () => { hint = undefined; });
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
    hint?.view.setBackgroundColor(color);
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
  return () => hint?.dismiss();
}

// The local page has its own history and never navigates the editor.
function showLoadingHint(win: BrowserWindow, zh: boolean, dismissed: () => void) {
  const view = win.webContents;
  const hint = new WebContentsView({
    webPreferences: {
      partition: "studio-loading", sandbox: true, contextIsolation: true, nodeIntegration: false,
      navigateOnDragDrop: false, focusOnNavigation: false,
    },
  });
  const contents = hint.webContents;
  function resize(): void {
    const { width, height } = win.getContentBounds();
    hint.setBounds({ x: 0, y: 0, width, height });
  }
  // Native window occlusion is separate. Keep Studio painting under the
  // sibling loading view until we can dismiss it on first contentful paint.
  const throttling = view.getBackgroundThrottling();
  view.setBackgroundThrottling(false);
  win.contentView.addChildView(hint);
  resize();
  win.on("resize", resize);
  let deadline: NodeJS.Timeout | undefined;
  let probe: NodeJS.Timeout | undefined;
  let closed = false;
  let hadFocus = false;
  function revealStudio(): void {
    if (closed) return;
    // A click can leave focus on the hint despite the immediate focus request.
    const restore = hadFocus || (!contents.isDestroyed() && contents.isFocused());
    dismiss();
    if (restore && !win.isDestroyed() && win.isFocused() && !view.isDestroyed() && isStudioSite(view.getURL())) {
      view.focus();
    }
  }
  function dismiss(): void {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    clearTimeout(probe);
    view.off("dom-ready", ready);
    dismissed();
    win.off("resize", resize);
    win.off("closed", dismiss);
    view.off("did-navigate", observe);
    view.off("did-fail-provisional-load", failed);
    view.off("did-fail-load", failed);
    view.off("render-process-gone", dismiss);
    if (!win.isDestroyed()) win.contentView.removeChildView(hint);
    if (!contents.isDestroyed()) contents.close();
    if (!view.isDestroyed()) {
      view.setBackgroundThrottling(throttling);
      view.invalidate();
    }
  }
  function failed(_event: Electron.Event, _code: number, _description: string, url: string, main: boolean): void {
    if (main && !isCloseProbe(view, url)) dismiss();
  }
  function ready(): void {
    // Give a missing paint entry two seconds after DOM readiness. A round trip
    // to the renderer keeps the hint up if shader compilation blocks its thread.
    probe = setTimeout(() => {
      if (!view.isDestroyed()) void view.mainFrame.executeJavaScript("void 0").then(revealStudio, dismiss);
    }, 2000);
  }
  function observe(_event: Electron.Event, url: string, status: number): void {
    if (status < 200 || status >= 400 || !isStudioSite(url)) return dismiss();
    // Allow the observed 34s Windows shader stall plus 6s of margin from commit.
    if (deadline) return;
    deadline = setTimeout(revealStudio, 40000);
    view.once("dom-ready", ready);
    // Observe the committed frame directly so slow subresources cannot delay handoff.
    void view.mainFrame.executeJavaScript(`new Promise(resolve => {
      const observer = new PerformanceObserver(list => {
        if (!list.getEntriesByName("first-contentful-paint").length) return;
        observer.disconnect();
        resolve();
      });
      observer.observe({ type: "paint", buffered: true });
    })`).then(revealStudio, dismiss);
  }
  win.once("closed", dismiss);
  contents.on("focus", () => {
    hadFocus = true;
    if (!closed && win.isFocused() && !view.isDestroyed()) view.focus();
  });
  contents.once("render-process-gone", dismiss);
  view.once("render-process-gone", dismiss);
  view.on("did-fail-provisional-load", failed);
  view.on("did-fail-load", failed);
  view.on("did-navigate", observe);
  const page = `<!doctype html><html lang="${zh ? "zh" : "en"}"><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <style>body{margin:0;display:grid;place-items:center;height:100vh;user-select:none}
    svg{width:min(192px,68vw);height:32px}</style>
    <body role="status" aria-label="${hints.loading[zh ? 0 : 1]}">${wordmark}</body></html>`;
  void contents.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(page)).catch(dismiss);
  return { view: hint, dismiss };
}
