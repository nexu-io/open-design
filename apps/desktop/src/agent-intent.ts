import type { BrowserWindow } from "electron";
import type { DesktopShellRuntime } from "./main.js";

const dismissed = new WeakSet<DesktopShellRuntime>();
const route = /^https:\/\/open-design\.ai\/studio\/(?:mcp-setup(?:\/(?:claude|codex))?|settings\/mcp)(?:[?#].*)?$/;

// Compare the serialized authority before URL parsing can discard a default port.
// A client is only an admission check. It never selects an executable or command.
export function isAgentIntent(raw: string): boolean {
  if (!route.test(raw) || /[\x00-\x20]/.test(raw)) return false;
  const query = new URL(raw).searchParams;
  const hints = [...query.getAll("host"), ...query.getAll("client")];
  return hints.length === 0 || hints.length === 1 && (hints[0] === "codex" || hints[0] === "claude");
}

export function attachAgentIntent(
  win: BrowserWindow, runtime: DesktopShellRuntime, ready: () => boolean,
  open: (dismiss: () => void, current: () => boolean) => Promise<void>,
): void {
  const view = win.webContents;
  let inside = false;
  let last = -Infinity;
  function visit(_: unknown, url: string, main: boolean): void {
    if (!main || win.isDestroyed() || view.getURL() !== url) return;
    const wasInside = inside;
    inside = isAgentIntent(url);
    if (!inside || wasInside || dismissed.has(runtime) || performance.now() - last < 5000) return;
    const { session, boot, quit } = runtime.getState();
    if (session.phase !== "Active" || !session.activeAccountId || boot.safeModeActive ||
        quit.phase !== "Idle" || !ready() || !win.isEnabled()) return;
    last = performance.now();
    void open(() => dismissed.add(runtime), () => inside && !win.isDestroyed() && isAgentIntent(view.getURL()));
  }
  const document = (event: unknown, url: string): void => visit(event, url, true);
  view.on("did-navigate", document);
  view.on("did-navigate-in-page", visit);
  win.once("closed", () => {
    view.off("did-navigate", document);
    view.off("did-navigate-in-page", visit);
  });
}
