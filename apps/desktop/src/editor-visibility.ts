import type { BrowserWindow } from "electron";

// A foreground action supersedes a close waiting for an AppKit Space.
const hiding = new WeakSet<BrowserWindow>();
const entering = new WeakSet<Electron.BaseWindow>();

export function setEditorFullScreen(win: Electron.BaseWindow, full: boolean): void {
  if (full) entering.add(win);
  win.setFullScreen(full);
}

export function revealEditor(win: BrowserWindow): void {
  hiding.delete(win);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// Chromium may mark a window active on our thread even when Windows denies
// SetForegroundWindow. Remember external focus *before* show/restore. Request
// one bounded native flash sequence and cancel it on the next editor focus.
const flashing = new WeakSet<BrowserWindow>();
export function signalBackgroundLogin(win: BrowserWindow, external: boolean): void {
  if (process.platform !== "win32" || win.isDestroyed() || (!external && win.isFocused())) return;
  if (!flashing.has(win)) {
    flashing.add(win);
    win.once("focus", () => {
      flashing.delete(win);
      if (!win.isDestroyed()) win.flashFrame(false);
    });
  }
  win.flashFrame(true);
}

export function showLoginReplacement(previous: BrowserWindow, next: BrowserWindow): void {
  next.show();
  signalBackgroundLogin(next, flashing.has(previous));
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
