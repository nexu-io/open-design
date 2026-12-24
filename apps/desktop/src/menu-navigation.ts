import { app, BrowserWindow, net } from "electron";
import { confirmLeave } from "./close.js";
import type { Action } from "./desktop-menu.js";
import { isStudioSite, recoveryPage, studio } from "./studio.js";

// Match Studio's WorkspaceFrame desktop actions and workspacePageRouting paths.
const pages = { new: "explore", settings: "settings/general", help: "settings/help" };

export function attachMenuNavigation(win: BrowserWindow, zh: boolean, ready: () => boolean): (action: Action) => void {
  const view = win.webContents;
  const recovery = recoveryPage(zh);
  let pending: AbortController | undefined;
  const cancel = (): void => pending?.abort();
  app.on("before-quit", cancel);
  win.on("close", cancel);
  win.once("closed", () => { cancel(); app.off("before-quit", cancel); });

  function target(action: Action): string | undefined {
    const url = view.getURL();
    if (url === recovery && action === "reload") return studio;
    if (!isStudioSite(url)) return;
    if (action === "reload") return url;
    if (action !== "back" && action !== "forward") return new URL(pages[action], studio).href;
    // Never cross an account handoff, auth or recovery entry. The account
    // owner also clears Chromium history before committing a new identity.
    const history = view.navigationHistory;
    const offset = action === "back" ? -1 : 1;
    if (!history.canGoToOffset(offset)) return;
    const entry = history.getEntryAtIndex(history.getActiveIndex() + offset);
    if (entry && isStudioSite(entry.url)) return entry.url;
  }

  async function leave(action: Action, signal: AbortSignal): Promise<void> {
    const from = view.getURL();
    const destination = target(action);
    if (!destination) return;
    const decision = await confirmLeave(win, undefined, signal);
    if (decision === "cancel" || signal.aborted || win.isDestroyed() || !ready() ||
        view.getURL() !== from || target(action) !== destination) return;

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
      else if (action === "reload" && from !== recovery) view.reload();
      else void view.loadURL(destination).catch(cleanup);
      await settled.promise;
    } catch { cleanup(); } // attachStudio handles failed loads.
  }

  function navigate(action: Action): void {
    if (pending || win.isDestroyed() || !ready()) return;
    const focused = BrowserWindow.getFocusedWindow();
    if (focused && focused !== win) {
      // The temporary offline panel's retry link only dismisses the panel
      // once connectivity returns. Never reload the live editor behind it.
      if (action === "reload" && focused.getParentWindow() === win &&
          focused.webContents.getURL() === recovery && net.isOnline()) focused.close();
      return;
    }
    const request = new AbortController();
    pending = request;
    void leave(action, request.signal).catch(() => undefined).finally(() => { pending = undefined; });
  }

  view.on("before-input-event", (event, input) => {
    const composing = input.isComposing || input.key === "Process" || (input.alt && input.control);
    view.setIgnoreMenuShortcuts(composing);
    // Studio also handles this chord. Check unsent edits before its handler runs.
    if (!composing && input.type === "keyDown" && !input.shift && !input.alt &&
        (input.meta || input.control) && input.key === ",") {
      event.preventDefault();
      if (!input.isAutoRepeat) navigate("settings");
    }
  });
  return navigate;
}
