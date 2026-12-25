import projectText from "./project-text.json" with { type: "json" };
import { dialog, type BrowserWindow } from "electron";
import { fireAndLog } from "@open-design/desktop-adapters";
import { projectId, studio } from "./project-route.js";

type Routing = {
  open(url?: string): void;
  duplicate(url: string): boolean;
};
const routes = new WeakMap<BrowserWindow, Routing>();
export const projectsFor = (win: BrowserWindow): Routing | undefined => routes.get(win);

export function attachProjectWindows(
  win: BrowserWindow, zh: boolean, owners: Map<BrowserWindow, string | undefined>, ready: () => boolean,
  create: () => { win: BrowserWindow; open(url?: string): void },
): () => void {
  const view = win.webContents;
  owners.set(win, undefined);
  function focus(id: string, includeSelf: boolean): boolean {
    for (const [other, reserved] of owners) {
      if ((!includeSelf && other === win) || other.isDestroyed()) continue;
      if (reserved !== id && projectId(other.webContents.getURL()) !== id) continue;
      if (other.isMinimized()) other.restore();
      other.show();
      other.focus();
      return true;
    }
    return false;
  }
  function duplicate(url: string): boolean {
    const id = projectId(url);
    return !!id && focus(id, false);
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
  function committed(url: string, inPage: boolean) {
    owners.set(win, undefined);
    const history = view.navigationHistory;
    const index = history.getActiveIndex?.() ?? -1;
    if (!duplicate(url)) {
      lastIndex = index;
      return;
    }
    // pushState cannot be cancelled by will-navigate. Traverse within the same
    // document so its live controls and unsent text survive the rejected route.
    if (inPage && lastIndex >= 0 && index !== lastIndex) {
      history.goToIndex(lastIndex);
      return;
    }
    // fail-open: attachStudio handles failed loads and offline recovery.
    void view.loadURL(studio).catch(() => {});
  }
  view.on("did-navigate", (_, url) => committed(url, false));
  view.on("did-navigate-in-page", (_, url, main) => { if (main) committed(url, true); });
  return () => { routes.delete(win); owners.delete(win); };
}
