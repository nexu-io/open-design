import { ensureEditorVisible } from "./editor-visibility.js";
import { projectsFor } from "./project-windows.js";
import { app, BrowserWindow, net } from "electron";
import { retryTarget, clearStudioRecovery } from "./studio-recovery.js";
import { confirmLeave } from "./close.js";
import type { Action } from "./desktop-menu.js";
import { isStudioSite, recoveryPage, studio } from "./studio.js";

// Match Studio's WorkspaceFrame desktop actions and workspacePageRouting paths.
const pages = { new: "explore", settings: "settings/general", help: "settings/help" };

type Destination = Action | { id: string };
const pending = new WeakMap<BrowserWindow, AbortController>();

export function cancelMenuNavigation(win: BrowserWindow): void {
  pending.get(win)?.abort();
}

export function attachMenuNavigation(win: BrowserWindow, zh: boolean, ready: () => boolean): (action: Destination) => void {
  const view = win.webContents;
  const recovery = recoveryPage(zh);
  const cancel = (): void => cancelMenuNavigation(win);
  app.on("before-quit", cancel);
  win.on("close", cancel);
  win.once("closed", () => { cancel(); app.off("before-quit", cancel); });

  function target(action: Destination): string | undefined {
    const url = view.getURL();
    if (!isStudioSite(url)) {
      if (action === "reload") return retryTarget(view) ?? (url === recovery ? studio : undefined);
      if (typeof action === "object" && (url === recovery || retryTarget(view))) return studio + "editor/" + action.id;
      return;
    }
    if (action === "new-window") return;
    if (typeof action === "object") return studio + "editor/" + action.id;
    if (action === "reload") return url;
    if (action !== "back" && action !== "forward") {
      const base = new URL(url).origin === new URL(studio).origin ? studio : new URL("/", url);
      return new URL(pages[action], base).href;
    }
    // Never cross an account handoff, auth or recovery entry. The account
    // owner also clears Chromium history before committing a new identity.
    const history = view.navigationHistory;
    const offset = action === "back" ? -1 : 1;
    if (!history.canGoToOffset(offset)) return;
    const entry = history.getEntryAtIndex(history.getActiveIndex() + offset);
    if (entry && isStudioSite(entry.url)) return entry.url;
  }

  async function leave(action: Destination, signal: AbortSignal): Promise<void> {
    const from = view.getURL();
    const destination = target(action);
    if (!destination || projectsFor(win)?.duplicate(destination)) return;
    const decision = await confirmLeave(win, undefined, signal);
    if (decision === "cancel" || signal.aborted || win.isDestroyed() || !ready() ||
        view.getURL() !== from || target(action) !== destination || projectsFor(win)?.duplicate(destination)) return;

    const settled = Promise.withResolvers<void>();
    const allow = (event: Electron.Event): void => event.preventDefault();
    // reload and history traversal return void. Bound the override even if
    // Chromium rejects a request or traverses within the same document.
    function cleanup(): void {
      clearTimeout(timer);
      view.off("will-prevent-unload", allow);
      view.off("did-stop-loading", cleanup);
      view.off("did-navigate", cleanup);
      view.off("did-navigate-in-page", cleanup);
      signal.removeEventListener("abort", cleanup);
      settled.resolve();
    }
    const timer = setTimeout(cleanup, 5000);
    signal.addEventListener("abort", cleanup, { once: true });
    if (decision === "discard") view.once("will-prevent-unload", allow);
    view.once("did-stop-loading", cleanup);
    view.once("did-navigate", cleanup);
    view.once("did-navigate-in-page", cleanup);
    try {
      if (action === "back" || action === "forward") view.navigationHistory.goToOffset(action === "back" ? -1 : 1);
      else if (action === "reload" && isStudioSite(from)) view.reload();
      else {
        if (action === "reload") clearStudioRecovery(view);
        void view.loadURL(destination).catch(cleanup);
      }
      await settled.promise;
    } catch { cleanup(); } // attachStudio handles failed loads.
  }

  function navigate(action: Destination): void {
    if (pending.has(win) || win.isDestroyed() || !ready()) return;
    const focused = BrowserWindow.getFocusedWindow();
    if (!focused && win.isVisible()) return;
    if (focused && focused !== win) {
      // The temporary offline panel's retry link only dismisses the panel
      // once connectivity returns. Never reload the live editor behind it.
      if (action === "reload" && focused.getParentWindow() === win &&
          focused.webContents.getURL() === recovery && net.isOnline()) focused.close();
      return;
    }
    if (action === "new-window") return projectsFor(win)?.open();
    ensureEditorVisible(win);
    if (action === "reload" && win.getChildWindows().some(child => child.webContents.getURL() === recovery)) return;
    const request = new AbortController();
    pending.set(win, request);
    void leave(action, request.signal).catch(() => undefined).finally(() => { pending.delete(win); });
  }

  const mac = process.platform === "darwin";
  // AppKit resolves key equivalents before Chromium sees the next key.
  // Never latch its menu off when composition ends in a native candidate UI.
  const restore = (): void => { if (!view.isDestroyed()) view.setIgnoreMenuShortcuts(false); };
  win.on("blur", restore);
  view.on("blur", restore);
  view.on("did-navigate", restore);
  view.on("did-navigate-in-page", restore);
  view.on("before-mouse-event", (_, mouse) => { if (mouse.type === "mouseDown") restore(); });
  view.on("before-input-event", (event, input) => {
    const composing = input.isComposing || input.key === "Process" || (input.alt && input.control);
    if (!mac) view.setIgnoreMenuShortcuts(composing);
    // Studio also handles this chord. Check unsent edits before its handler runs.
    if (!composing && input.type === "keyDown" && !input.shift && !input.alt &&
        (mac ? input.meta && !input.control : input.control && !input.meta) && input.key === ",") {
      event.preventDefault();
      if (!input.isAutoRepeat) navigate("settings");
    }
  });
  return navigate;
}
