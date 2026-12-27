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

// Chromium's IsActive compares GetActiveWindow (thread-local), which can be
// true even if SetForegroundWindow failed. WM_ACTIVATEAPP tracks the desktop
// transition for all editors on the UI thread, including across replacement.
const WM_ACTIVATEAPP = 0x001c;
let background = false;
const flashing = new WeakSet<BrowserWindow>();

export function trackLoginActivation(win: BrowserWindow): void {
  if (process.platform !== "win32") return;
  function stop(): void {
    if (!background && !win.isDestroyed() && win.isFocused() && flashing.delete(win)) win.flashFrame(false);
  }
  win.hookWindowMessage(WM_ACTIVATEAPP, active => {
    background = active.readUInt32LE() === 0;
    if (!background) queueMicrotask(stop);
  });
  win.on("focus", stop);
}

export function signalBackgroundLogin(win: BrowserWindow): void {
  if (process.platform !== "win32" || win.isDestroyed() || flashing.has(win)) return;
  if (!background && win.isFocused()) return;
  flashing.add(win);
  win.flashFrame(true);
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
