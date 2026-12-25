import type { BrowserWindow } from "electron";
import type { DesktopShellRuntime } from "./main.js";

const answered = new WeakSet<DesktopShellRuntime>();
// Studio serves the setup page at mcp/ and the protocol endpoint at mcp.
const route = /^https:\/\/open-design\.ai\/studio\/(?:mcp\/|mcp-setup(?:\/(claude|codex)?)?|settings\/mcp\/?)(?:[?#].*)?$/;

// Compare the serialized authority before URL parsing can discard a default port.
// A client is only an admission check. It never selects an executable or command.
export function isAgentIntent(raw: string): boolean {
  const match = route.exec(raw);
  if (!match || /[\x00-\x20]/.test(raw)) return false;
  const query = new URL(raw).searchParams;
  if ([...query.keys()].some(key => /^(host|client)$/i.test(key) && key !== key.toLowerCase())) return false;
  const hints = [...query.getAll("host"), ...query.getAll("client")];
  return hints.length === 0 || hints.length === 1 && (!match[1] || hints[0] === match[1]) &&
    (hints[0] === "codex" || hints[0] === "claude");
}

export interface AgentIntent {
  current(): boolean;
  shown(): void;
  answered(): void;
}

export function attachAgentIntent(
  win: BrowserWindow, runtime: DesktopShellRuntime, ready: () => boolean, open: (intent: AgentIntent) => Promise<void>,
): void {
  const view = win.webContents;
  let inside = false;
  let validDocument = true;
  let initiatedByMain = false;
  let unattributedLanding = false;
  let last = -Infinity;
  function start(event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void {
    if (!event.isMainFrame || event.isSameDocument) return;
    // Popup forwarding uses loadURL and has no trustworthy frame attribution.
    // Let it navigate normally but never treat it as a request for a dialog.
    initiatedByMain = !!event.initiator && event.initiator === view.mainFrame;
  }
  function visit(_: unknown, url: string, main: boolean): void {
    if (!main || win.isDestroyed() || view.getURL() !== url) return;
    if (!isAgentIntent(url)) { inside = false; unattributedLanding = false; return; }
    if (!validDocument || unattributedLanding || inside || answered.has(runtime) || performance.now() - last < 5000) return;
    const { session, boot, quit } = runtime.getState();
    if (session.phase !== "Active" || !session.activeAccountId || boot.safeModeActive ||
        quit.phase !== "Idle" || !ready() || !win.isEnabled()) return;
    void open({
      current: () => validDocument && !win.isDestroyed() && isAgentIntent(view.getURL()),
      shown() { inside = true; last = performance.now(); },
      answered() { answered.add(runtime); },
    });
  }
  function document(event: unknown, url: string, status: number): void {
    if (win.isDestroyed() || view.getURL() !== url) return;
    const trusted = initiatedByMain;
    initiatedByMain = false;
    validDocument = Number.isInteger(status) && status >= 200 && status < 400;
    unattributedLanding = !trusted && isAgentIntent(url);
    inside = false;
    if (validDocument && trusted) visit(event, url, true);
  }
  view.on("did-start-navigation", start);
  view.on("did-navigate", document);
  view.on("did-navigate-in-page", visit);
  win.once("closed", () => {
    view.off("did-start-navigation", start);
    view.off("did-navigate", document);
    view.off("did-navigate-in-page", visit);
  });
}
