import projectText from "./project-text.json" with { type: "json" };
import { dialog, type BrowserWindow } from "electron";
import { fireAndLog } from "@open-design/desktop-adapters";
import { confirmLeave } from "./close.js";
import { projectId, studio } from "./project-route.js";

type Routing = {
  open(url?: string): void;
  duplicate(url: string, activate?: boolean): boolean;
};
const routes = new WeakMap<BrowserWindow, Routing>();
export const projectsFor = (win: BrowserWindow): Routing | undefined => routes.get(win);

export function attachProjectWindows(
  win: BrowserWindow, zh: boolean, owners: Map<BrowserWindow, string | undefined>, ready: () => boolean,
  create: () => { win: BrowserWindow; open(url?: string): void },
): () => void {
  const view = win.webContents;
  owners.set(win, undefined);
  function focus(id: string, includeSelf: boolean, activate = true): boolean {
    for (const [other, reserved] of owners) {
      if ((!includeSelf && other === win) || other.isDestroyed()) continue;
      if (reserved !== id && projectId(other.webContents.getURL()) !== id) continue;
      if (!activate) return true;
      if (other.isMinimized()) other.restore();
      other.show();
      other.focus();
      return true;
    }
    return false;
  }
  function duplicate(url: string, activate = true): boolean {
    const id = projectId(url);
    return !!id && focus(id, false, activate);
  }
  function open(url?: string) {
    if (win.isDestroyed() || !ready()) return;
    const id = url && projectId(url);
    if (url && (!id || focus(id, true))) return;
    // Bound popup fan-out even when a page loops window.open.
    if (owners.size >= 8) {
      if (!url) fireAndLog(dialog.showMessageBox(win, {
        message: (zh ? projectText.zh : projectText.en).limit,
      }), "window_limit");
      return;
    }
    const next = create();
    owners.set(next.win, id);
    next.win.show();
    next.open(url);
  }
  routes.set(win, { open, duplicate });
  function intercept(event: Electron.Event<{ url: string; isMainFrame: boolean }>) {
    if (!event.isMainFrame) return;
    if (duplicate(event.url)) event.preventDefault();
    else if (projectId(event.url)) owners.set(win, projectId(event.url));
  }
  view.on("will-navigate", intercept);
  view.on("will-redirect", intercept);
  view.on("did-stop-loading", () => owners.set(win, undefined));
  let lastIndex = -1;
  let lastPath: string | undefined;

  async function leaveDuplicate(url: string) {
    if (!ready()) return;
    const decision = await confirmLeave(win);
    if (decision === "cancel" || win.isDestroyed() || !ready() ||
        view.getURL() !== url || !duplicate(url)) return;
    if (decision !== "discard") return view.loadURL(studio);
    const allow = (event: Electron.Event) => event.preventDefault();
    let started = false;
    function navigation(event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) {
      if (!event.isMainFrame) return;
      if (started || event.url !== studio) cleanup();
      started = true;
    }
    function cleanup() {
      view.off("did-start-navigation", navigation);
      clearTimeout(timer);
      view.off("will-prevent-unload", allow);
      view.off("did-navigate", cleanup);
      view.off("did-navigate-in-page", cleanup);
    }
    const timer = setTimeout(cleanup, 5000);
    view.on("did-start-navigation", navigation);
    view.once("will-prevent-unload", allow);
    view.once("did-navigate", cleanup);
    view.once("did-navigate-in-page", cleanup);
    try { await view.loadURL(studio); }
    finally { cleanup(); }
  }

  function committed(url: string, inPage: boolean) {
    owners.set(win, undefined);
    const history = view.navigationHistory;
    const index = history.getActiveIndex?.() ?? -1;
    if (!duplicate(url)) {
      lastIndex = index;
      lastPath = projectId(url) || url === studio ? new URL(url).pathname : undefined;
      return;
    }
    if (!inPage) {
      lastIndex = -1;
      lastPath = undefined;
      fireAndLog(leaveDuplicate(url), "duplicate_project");
      return;
    }
    // Keep the document alive even if Chromium declines the history repair.
    // pushState adds an entry, whereas replaceState overwrites the live one.
    if (lastIndex >= 0 && index !== lastIndex) {
      history.goToIndex(lastIndex);
    } else if (lastPath) {
      const path = new URL(url).pathname;
      const code = `if (location.pathname === ${JSON.stringify(path)}) {
        history.replaceState(history.state, "", ${JSON.stringify(lastPath)});
      }`;
      // fail-open: a rejected repair must never unload the current editor.
      void view.executeJavaScriptInIsolatedWorld(1001, [{ code }]).catch(() => {});
    }
  }
  view.on("did-navigate", (_, url) => committed(url, false));
  view.on("did-navigate-in-page", (_, url, main) => { if (main) committed(url, true); });
  return () => { routes.delete(win); owners.delete(win); };
}
