import { revealEditor } from "./editor-visibility.js";
import { app, type BrowserWindow } from "electron";
import { activationRequest } from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";

// Any site can ask the OS to launch us. Never forward a URL to a renderer.
export function attachLinks(cold: boolean, scheme: string, opening?: () => void): (
  runtime: DesktopShellRuntime, win: BrowserWindow, ready: () => boolean,
) => void {
  if (cold) opening?.();
  let pending: "plain" | "open" | undefined = cold ? "open" : undefined;
  const live = new Set<(plain?: boolean) => void>();
  let first = true;
  let last = -Infinity;
  let focus: (plain?: boolean) => void = plain => {
    if (!plain) opening?.();
    if (plain || !pending) pending = plain ? "plain" : "open";
  };
  if (process.platform === "darwin") app.on("activate", () => focus(true));
  app.on("open-url", (event, url) => {
    event.preventDefault();
    if (activationRequest([url], scheme) === "open") focus();
  });
  app.on("second-instance", (_, argv, _cwd, data) => {
    // Electron can reorder argv and insert its own switches. Use the decision
    // made before the other process requested the single-instance lock.
    const action = data && typeof data === "object" && "activation" in data ? data.activation :
      activationRequest(argv.slice(1), scheme);
    if (action === "open" || action === "plain") focus(action === "plain");
  });
  return (runtime, win, ready) => {
    const initial = first;
    first = false;
    let shown = false;
    let awaitingInput = false;
    win.webContents.on("before-input-event", (_, key) => {
      if (key.type === "keyDown") awaitingInput = false;
    });
    win.webContents.on("before-mouse-event", (_, mouse) => {
      if (mouse.type === "mouseDown") awaitingInput = false;
    });
    function activate(plain = false): void {
      const { boot, session, quit } = runtime.getState();
      if (quit.phase !== "Idle" || win.isDestroyed()) return;
      if (!plain) {
        if (boot.safeModeActive || !ready()) return;
        if (!shown) {
          if (initial) pending ??= "open";
          return;
        }
        if (!win.isEnabled() || !["Active", "SignedOut"].includes(session.phase)) return;
        const now = performance.now();
        if (now - last < 1000 || awaitingInput) return;
        awaitingInput = true;
        last = now;
      }
      revealEditor(win);
    }
    function select() {
      live.delete(activate);
      live.add(activate);
      focus = activate;
    }
    select();
    win.on("focus", select);
    if (process.platform === "darwin") win.on("hide", () => { awaitingInput = false; });
    win.once("ready-to-show", () => {
      shown = true;
      if (focus !== activate) return;
      if (initial && pending) activate(pending === "plain");
      pending = undefined;
    });
    win.once("closed", () => {
      live.delete(activate);
      if (focus === activate) {
        pending = undefined;
        focus = [...live].at(-1) ?? (() => {});
      }
    });
  };
}
