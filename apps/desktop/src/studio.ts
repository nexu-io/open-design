import { displayName } from "./next-identity.js";
import { fileURLToPath } from "node:url";
import { paymentUrl } from "./payment.js";
import { net, BrowserWindow, session, shell, dialog, type WebContents } from "electron";
import { fireAndLog } from "@open-design/desktop-adapters";

export const studio: string = "https://open-design.ai/studio/";

export function isStudioSite(raw: string): boolean {
  const url = URL.parse(raw);
  if (!url || url.username || url.password || /%2f|%5c/i.test(url.pathname)) return false;
  let path = url.pathname;
  if (url.origin === new URL(studio).origin && path.startsWith("/studio/")) {
    path = path.slice("/studio".length);
  } else if (url.origin !== "https://apps.open-design.ai") return false;
  try {
    return !/^\/+auth(?:\/|$)/i.test(decodeURIComponent(path));
  } catch { return false; }
}

export function installStudioPermissions(view: WebContents): void {
  const profile = view.session;
  const origin = new URL(studio).origin;
  const inStudio = (url: string) => url.startsWith(studio) && isStudioSite(url);
  function allowed(
    contents: WebContents | null, permission: string,
    details: { isMainFrame: boolean; requestingUrl?: string },
  ): boolean {
    return permission === "clipboard-sanitized-write" && contents === view && !view.isDestroyed() &&
      details.isMainFrame === true && !!details.requestingUrl && inStudio(details.requestingUrl) &&
      inStudio(view.getURL());
  }
  // Only checks supply a separate origin. Requests identify the document by URL and frame.
  profile.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
    (requestingOrigin === origin || requestingOrigin === origin + "/") && allowed(contents, permission, details));
  profile.setPermissionRequestHandler((contents, permission, respond, details) =>
    respond(allowed(contents, permission, details)));
}

function t(zh: boolean, en: string, cn: string): string {
  return zh ? cn : en;
}

export function recoveryPage(zh: boolean, safe = false): string {
  return "data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html>
<html lang="${zh ? "zh" : "en"}"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${displayName}</title><style>
body{margin:0;display:grid;place-items:center;height:100vh;background:#f7f8fa;color:#1d2430;font:16px system-ui,sans-serif}
main{width:min(430px,85vw)}b{font-size:15px}h1{letter-spacing:-.04em;margin:28px 0 10px;font-size:32px}
p{line-height:1.6;color:#576171;margin:0 0 28px}a{display:inline-block;background:#233dd4;color:white;border-radius:9px;padding:12px 22px;text-decoration:none}
</style><main><b>${displayName}</b><h1>${safe ? t(zh,"Safe mode","安全模式") : t(zh,"Studio is unavailable","暂时无法打开 Studio")}</h1>
<p>${safe ? t(zh,
  "Three startups failed. Hardware acceleration is off. Open Studio here or restart to try normal mode. Export diagnostics from the menu if the problem returns.",
  "连续三次启动失败，已关闭硬件加速。可在此打开 Studio，或重启恢复正常模式。若再次失败，请从菜单导出诊断信息。") : t(zh,"Check your connection and try again. Your local data is still on this device.","请检查网络连接后重试。本地数据仍保留在这台设备上。")}</p>
<a href="${studio}">${safe ? t(zh,"Open Studio","打开 Studio") : t(zh,"Try again","重试")}</a></main></html>`);
}

export function attachStudio(win: BrowserWindow, zh: boolean, login: () => void, safe = false): () => void {
  const view = win.webContents;
  const recovery = recoveryPage(zh);
  function load(url: string): void {
    if (view.isDestroyed()) return;
    // did-fail-load owns recovery. Never log a URL carrying authentication details.
    fireAndLog(view.loadURL(url).catch(() => undefined), "studio");
  }
  function checkpoint(): void {
    // Recovery must remain usable even when the same storage failure just
    // cancelled quit. The next interactive close still requires a full flush.
    try { view.session.flushStorageData(); }
    catch { console.warn("Studio storage flush unavailable during offline recovery."); }
  }
  function recover(): void {
    if (view.isDestroyed() || view.getURL() === recovery) return;
    checkpoint();
    load(recovery);
  }
  function isLogin(raw: string): boolean {
    const url = URL.parse(raw);
    return !!url && !url.username && !url.password && url.origin === new URL(studio).origin &&
      /^\/studio\/auth\/login\/?$/.test(url.pathname);
  }
  const profile = view.session;
  const preload = profile.registerPreloadScript({
    type: "frame", matches: [studio + "*"],
    filePath: fileURLToPath(new URL("./payment-preload.cjs", import.meta.url)),
  });
  view.once("destroyed", () => profile.unregisterPreloadScript(preload));
  const recent = new Set<string>();
  async function openPayment(raw: string, popupReferrer?: string): Promise<void> {
    const url = paymentUrl(raw);
    const source = view.getURL();
    if (!url || !isStudioSite(source) || !source.startsWith(studio)) return;
    // will-navigate gives us the initiator. For popups require the referring
    // Studio document. With noreferrer, bind anchor clicks to their destination.
    if (popupReferrer && (!isStudioSite(popupReferrer) ||
        popupReferrer.split("#")[0] !== source.split("#")[0])) return;
    const noReferrer = popupReferrer === "";
    // Same-origin srcdoc/about:blank frames can inherit the parent's exact
    // referrer. In that case accept only a synchronous popup or a matching link.
    const main = view.mainFrame;
    const ambiguous = popupReferrer && main.framesInSubtree.some(frame => frame !== main &&
      frame.origin === main.origin && (frame.url.startsWith("about:") || frame.url.split("#")[0] === main.url.split("#")[0]));
    const code = `window.takePaymentClick?.(${noReferrer}, ${ambiguous ? Date.now() : "undefined"})`;
    const clicked: unknown = await view.executeJavaScriptInIsolatedWorld(999, [{ code }])
      .catch(() => false);
    if (typeof clicked === "string" ? paymentUrl(clicked) !== url : clicked !== true) return;
    if (view.isDestroyed() || view.getURL() !== source || recent.has(url)) return;
    recent.add(url);
    setTimeout(() => recent.delete(url), 1500).unref();
    try {
      await shell.openExternal(url);
    } catch {
      dialog.showErrorBox(displayName, t(zh,
        "Could not open the browser. Please visit open-design.ai/pricing.",
        "无法打开浏览器，请前往 open-design.ai/pricing 操作。"));
    }
  }
  view.on("will-navigate", e => {
    if (!isStudioSite(e.url)) e.preventDefault();
    if (isLogin(e.url)) login();
    else if (e.isMainFrame && e.initiator === view.mainFrame) void openPayment(e.url);
  });
  view.on("will-redirect", e => {
    if (!e.isMainFrame || isStudioSite(e.url)) return;
    e.preventDefault();
    if (isLogin(e.url)) login();
  });
  view.setWindowOpenHandler(({ url, postBody, referrer }) => {
    if (isLogin(url)) login();
    else if (isStudioSite(url)) load(url);
    else if (!postBody) void openPayment(url, referrer.url);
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
  let notified = false;
  const check = setInterval(() => {
    if (net.isOnline()) {
      notified = false;
      offline?.close();
    } else if (!notified && !offline && !view.isDestroyed() && isStudioSite(view.getURL()) && !view.isLoading()) {
      checkpoint();
      notified = true;
      const panel = new BrowserWindow({
        parent: win, width: 600, height: 400, autoHideMenuBar: true,
        webPreferences: {
          session: session.fromPartition("offline", { cache: false }),
          sandbox: true, contextIsolation: true, nodeIntegration: false,
        },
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
  return () => load(safe ? recoveryPage(zh, true) : studio);
}
