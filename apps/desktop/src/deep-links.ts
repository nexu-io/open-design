import { app, dialog, type BrowserWindow } from "electron";
import { fireAndLog, parseExternalDeepLink, sanitizeProcessArgv } from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";
import { studio } from "./studio.js";

const projectLink = /^od:\/\/studio\/project\/[A-Za-z0-9_-]{1,128}$/;

export function registerOd(client: Pick<typeof app, "getApplicationNameForProtocol" | "setAsDefaultProtocolClient">): boolean {
  // Never replace an existing handler, including a 0.27.x installation.
  if (client.getApplicationNameForProtocol("od://studio")) return false;
  return client.setAsDefaultProtocolClient("od", process.execPath, process.platform === "win32" ? ["--"] : []);
}

export function attachLinks(cold: readonly string[]): {
  route(url: string): void;
  bind(runtime: DesktopShellRuntime, win: BrowserWindow, zh: boolean): void;
} {
  const pending = [...cold];
  let receive = (raw: string) => { pending.push(raw); };
  let route: (url: string) => void;
  app.on("open-url", (event, url) => { event.preventDefault(); receive(url); });
  app.on("second-instance", (_, argv) => {
    for (const url of sanitizeProcessArgv(argv, ["od"]).deepLinks) receive(url);
  });
  return {
    route: url => route(url),
    bind(runtime, win, zh) {
      if (app.isPackaged && !process.argv.includes("--internal-install-smoke")) {
        try {
          if (!app.isDefaultProtocolClient("od") && !registerOd(app)) console.warn("od: handler unchanged");
        } catch { console.warn("od: registration unavailable"); }
      }
      const unavailable = () => {
        if (!win.isDestroyed()) dialog.showErrorBox("Open Design", zh ? "无法打开此链接，请在 Studio 中打开项目。" :
          "Cannot open this link. Open the project in Studio.");
      };
      route = url => {
        if (win.isDestroyed()) return;
        if (!projectLink.test(url) || runtime.getState().boot.safeModeActive) return unavailable();
        const owner = runtime.getState().session;
        const target = new URL(new URL(url).pathname.slice(1), studio);
        fireAndLog(dialog.showMessageBox(win, {
          message: zh ? "在 Studio 中打开链接？请先保存当前更改。" : "Open in Studio? Save current changes first.",
          detail: target.href, buttons: zh ? ["取消", "打开"] : ["Cancel", "Open"], defaultId: 0, cancelId: 0,
        }).then(({ response }) => {
          if (response !== 1 || win.isDestroyed()) return;
          const { quit, session } = runtime.getState();
          if (quit.phase !== "Idle" || session.activeAccountId !== owner.activeAccountId ||
              session.hydrationId !== owner.hydrationId || session.phase !== owner.phase) return unavailable();
          return win.loadURL(target.href);
        }).catch(unavailable), "studio-link");
      };
      function dispatch(raw: string, source: "cold" | "second-instance") {
        const link = parseExternalDeepLink(raw, ["od"]);
        // Only project identifiers cross the URL boundary. Never queue auth or command payloads.
        if (!link.ok || link.disposition !== "focus-and-route" ||
            !projectLink.test(raw)) return unavailable();
        const before = runtime.getState().session.deferredDeepLinks;
        const effects = runtime.dispatch({ type: "DEEPLINK", url: link.normalizedUrl, source,
          monotonicNowMs: Math.round(performance.now()) });
        if (!effects.some(e => e.type === "ROUTE_DEEPLINK") &&
            runtime.getState().session.deferredDeepLinks.length <= before.length) unavailable();
      }
      receive = raw => dispatch(raw, "second-instance");
      for (const raw of pending.splice(0)) dispatch(raw, "cold");
    },
  };
}
