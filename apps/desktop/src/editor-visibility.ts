import type { BrowserWindow } from "electron";

// A foreground action supersedes a close waiting for an AppKit Space.
const hiding = new WeakSet<BrowserWindow>();
const entering = new WeakSet<Electron.BaseWindow>();

export function showNewEditor(win: BrowserWindow): void {
  if (process.platform !== "win32") return win.show();

  // Showing before the first main-frame commit can leave Chromium hidden on Windows.
  const view = win.webContents;
  const timer = setTimeout(show, 3000);
  function cancel(): void {
    clearTimeout(timer);
    view.off("did-navigate", show);
    view.off("did-fail-load", failed);
    view.off("render-process-gone", show);
    win.off("show", cancel);
    win.off("closed", cancel);
  }
  function show(): void {
    cancel();
    if (!win.isDestroyed()) win.show();
  }
  function failed(_event: Electron.Event, _code: number, _description: string, _url: string, main: boolean): void {
    if (main) show();
  }
  view.once("did-navigate", show);
  view.on("did-fail-load", failed);
  view.once("render-process-gone", show);
  win.once("show", cancel);
  win.once("closed", cancel);
}

export function setEditorFullScreen(win: Electron.BaseWindow, full: boolean): void {
  if (full) entering.add(win);
  win.setFullScreen(full);
}

export function revealEditor(win: BrowserWindow, reason?: "login"): void {
  hiding.delete(win);
  if (win.isMinimized()) win.restore();
  const returning = reason === "login" && process.platform === "win32";
  // Windows can deny foreground activation. Raise the owner in Z order
  // without keeping it pinned while the consent dialog is open.
  const temporarilyOnTop = returning && !win.isAlwaysOnTop();
  try {
    if (temporarilyOnTop) win.setAlwaysOnTop(true);
    win.show();
    if (returning) win.moveTop();
    win.focus();
  } finally {
    if (temporarilyOnTop && !win.isDestroyed()) win.setAlwaysOnTop(false);
  }
  if (returning && !win.isDestroyed() && !win.isFocused()) {
    win.flashFrame(true);
    win.once("focus", () => win.flashFrame(false));
  }
}

export function ensureEditorVisible(win: BrowserWindow): BrowserWindow {
  if (process.platform === "darwin" && (hiding.has(win) || !win.isVisible())) revealEditor(win);
  return win;
}

export function attachEditorHide(win: BrowserWindow): () => void {
  const hide = () => {
    if (hiding.delete(win) && !win.isDestroyed()) win.hide();
  };
  const leave = () => {
    if (win.isSimpleFullScreen()) win.setSimpleFullScreen(false);
    else if (win.isFullScreen()) win.setFullScreen(false);
    else hide();
  };
  win.webContents.on("enter-html-full-screen", () => { entering.add(win); });
  win.webContents.on("leave-html-full-screen", () => { entering.delete(win); });
  win.on("enter-full-screen", () => {
    entering.delete(win);
    if (hiding.has(win)) leave();
  });
  win.on("leave-full-screen", () => {
    entering.delete(win);
    // Let the saved zoom restore before ordering the window out.
    if (hiding.has(win)) setImmediate(hide);
  });
  return () => {
    hiding.add(win);
    if (!entering.has(win)) leave();
  };
}
