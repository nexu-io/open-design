import { dialog, net, BrowserWindow } from "electron";
import { fireAndLog, parseExternalDeepLink } from "@open-design/desktop-adapters";

export const studio: string = "https://open-design.ai/studio/";
const origins = new Set(["https://open-design.ai", "https://apps.open-design.ai"]);

export function isStudioSite(raw: string): boolean {
  const url = URL.parse(raw);
  return !!url && url.protocol === "https:" && !url.username && !url.password && origins.has(url.origin);
}

export function isAuthReturn(raw: string, protocols: readonly string[]): boolean {
  const link = parseExternalDeepLink(raw, protocols);
  return link.ok && link.host === "auth" && link.pathname === "/callback" &&
    /^\w+:\/\/auth\/callback(?:\?|$)/.test(raw) && !raw.includes("#");
}

function t(zh: boolean, en: string, cn: string): string {
  return zh ? cn : en;
}

export function recoveryPage(zh: boolean): string {
  return "data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html>
<html lang="${zh ? "zh" : "en"}"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Open Design</title><style>
body{margin:0;display:grid;place-items:center;height:100vh;background:#f7f8fa;color:#1d2430;font:16px system-ui,sans-serif}
main{width:min(430px,85vw)}b{font-size:15px}h1{letter-spacing:-.04em;margin:28px 0 10px;font-size:32px}
p{line-height:1.6;color:#576171;margin:0 0 28px}a{display:inline-block;background:#233dd4;color:white;border-radius:9px;padding:12px 22px;text-decoration:none}
</style><main><b>Open Design</b><h1>${t(zh,"Studio is unavailable","暂时无法打开 Studio")}</h1>
<p>${t(zh,"Check your connection and try again. Your local data is still on this device.","请检查网络连接后重试。本地数据仍保留在这台设备上。")}</p>
<a href="${studio}">${t(zh,"Try again","重试")}</a></main></html>`);
}

export function attachStudio(win: BrowserWindow, zh: boolean): (callback?: boolean) => void {
  const view = win.webContents;
  const recovery = recoveryPage(zh);
  function load(url: string): void {
    if (view.isDestroyed()) return;
    // did-fail-load owns recovery. Never log a URL carrying authentication details.
    fireAndLog(view.loadURL(url).catch(() => undefined), "studio");
  }
  function recover(): void {
    if (!view.isDestroyed() && view.getURL() !== recovery) load(recovery);
  }
  view.on("will-navigate", e => { if (!isStudioSite(e.url)) e.preventDefault(); });
  view.on("will-redirect", e => { if (e.isMainFrame && !isStudioSite(e.url)) e.preventDefault(); });
  view.setWindowOpenHandler(({ url }) => {
    if (isStudioSite(url)) load(url);
    return { action: "deny" };
  });
  view.on("did-fail-load", (_, code, _description, url, main) => {
    if (main && code !== -3 && url !== recovery) recover();
  });
  view.on("did-navigate", (_, url, status) => {
    if (status >= 400 && isStudioSite(url)) recover();
  });
  view.on("render-process-gone", (_, details) => {
    if (details.reason !== "clean-exit") recover();
  });
  // Preserve the live editor and its pending writes during a temporary disconnect.
  let offline: BrowserWindow | undefined;
  const check = setInterval(() => {
    if (net.isOnline()) {
      offline?.close();
    } else if (!offline && !view.isDestroyed() && isStudioSite(view.getURL()) && !view.isLoading()) {
      view.session.flushStorageData();
      const panel = new BrowserWindow({
        parent: win, width: 600, height: 400, autoHideMenuBar: true,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      offline = panel;
      panel.once("closed", () => { offline = undefined; });
      panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      panel.webContents.on("will-navigate", event => {
        event.preventDefault();
        if (net.isOnline()) panel.close();
      });
      fireAndLog(panel.loadURL(recovery), "offline");
    }
  }, 3000);
  win.once("closed", () => { clearInterval(check); offline?.destroy(); });
  return (callback = false) => {
    if (callback && dialog.showMessageBoxSync(win, {
      message: t(zh,"Return to Studio to check sign-in?","返回 Studio 检查登录状态？"),
      buttons: [t(zh,"Cancel","取消"), t(zh,"Return","返回")], cancelId: 0, defaultId: 0,
    }) !== 1) return;
    load(studio);
  };
}
