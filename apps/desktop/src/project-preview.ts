import { BrowserWindow, shell } from "electron";
import { fireAndLog } from "@open-design/desktop-adapters";
import { browserTarget } from "./external-link.js";

const previews = new WeakMap<BrowserWindow, BrowserWindow>();

// One static, read-only viewer per editor. Share the login partition, never
// the editor registration, permission grant, job handlers or preload scripts.
export function openProjectPreview(owner: BrowserWindow, url: string): void {
  previews.get(owner)?.destroy();
  const source = owner.webContents;
  const win = new BrowserWindow({
    parent: owner, show: false,
    webPreferences: {
      session: source.session, sandbox: true, contextIsolation: true,
      nodeIntegration: false, javascript: false, navigateOnDragDrop: false,
    },
  });
  previews.set(owner, win);
  const view = win.webContents;
  const close = () => { if (!win.isDestroyed()) win.destroy(); };
  source.once("destroyed", close);
  source.once("did-navigate", close);
  win.once("closed", () => {
    source.off("destroyed", close);
    source.off("did-navigate", close);
    previews.delete(owner);
  });
  // Only forward an actual link activation. Block forms, redirects, nested
  // browsing contexts and any attempt to navigate into an editor.
  let hovered = "";
  view.on("update-target-url", (_, target) => { hovered = target; });
  let activation = -Infinity;
  view.on("before-mouse-event", (_, input) => {
    if (input.type === "mouseUp" && input.button === "left") activation = performance.now();
  });
  view.on("before-input-event", (_, input) => {
    if (input.type === "keyDown" && input.key === "Enter") activation = performance.now();
  });
  function follow(target: string): void {
    if (target !== hovered || performance.now() - activation > 1000 || !win.isFocused()) return;
    activation = -Infinity;
    hovered = "";
    const link = browserTarget(target);
    if (link && !link.billing) fireAndLog(shell.openExternal(link.url), "preview_link");
  }
  view.on("will-redirect", event => event.preventDefault());
  view.on("will-frame-navigate", event => {
    event.preventDefault();
    if (event.isMainFrame) follow(event.url);
  });
  view.setWindowOpenHandler(({ url, postBody }) => {
    if (!postBody) follow(url);
    return { action: "deny" };
  });
  win.once("ready-to-show", () => win.show());
  fireAndLog(win.loadURL(url).catch(close), "preview");
}
