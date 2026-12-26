import hints from "./i18n/recovery.json" with { type: "json" };
import { attachStudioRecovery, retryTarget, clearStudioRecovery, studioCause, type Cause } from "./studio-recovery.js";
import { displayName } from "./next-identity.js";
import { fileURLToPath } from "node:url";
import { browserTarget, matchesClick, type LinkClick } from "./external-link.js";
import { net, BrowserWindow, session, shell, dialog, type WebContents } from "electron";
import { fireAndLog, type HealthReports } from "@open-design/desktop-adapters";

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

export function recoveryPage(zh: boolean, safe = false, expired = false, cause: Cause = "network"): string {
  const title = expired ? t(zh, "Your session has expired. Please sign in again.", "登录已过期，请重新登录")
    : safe ? t(zh,"Safe mode","安全模式") : t(zh,"Studio is unavailable","暂时无法打开 Studio");
  const action = expired ? t(zh, "Sign in again", "重新登录")
    : safe || cause === "denied" ? t(zh,"Open Studio","打开 Studio") : t(zh,"Try again","重试");
  return "data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html>
<html lang="${zh ? "zh" : "en"}"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${displayName}</title><style>
body{margin:0;display:grid;place-items:center;height:100vh;background:#f7f8fa;color:#1d2430;font:16px system-ui,sans-serif}
main{width:min(430px,85vw)}b{font-size:15px}h1{letter-spacing:-.04em;margin:28px 0 10px;font-size:32px}
p{line-height:1.6;color:#576171;margin:0 0 28px}a{display:inline-block;background:#233dd4;color:white;border-radius:9px;padding:12px 22px;text-decoration:none}
</style><main><b>${displayName}</b><h1>${title}</h1>
<p>${expired ? t(zh, "Continue in your browser.", "请在系统浏览器中完成登录。") : safe ? t(zh,
  "Three startups failed. Hardware acceleration is off. Open Studio here or restart to try normal mode. Export diagnostics from the menu if the problem returns.",
  "连续三次启动失败，已关闭硬件加速。可在此打开 Studio，或重启恢复正常模式。若再次失败，请从菜单导出诊断信息。") : cause === "network" ? t(zh,"Check your connection and try again. Your local data is still on this device.","请检查网络连接后重试。本地数据仍保留在这台设备上。") : hints[cause][zh ? 0 : 1]}</p>
<a href="${expired ? studio + "auth/login" : studio}">${action}</a></main></html>`);
}

// The popup, navigation and native context menu paths share one per-view cooldown.
const recent = new WeakMap<WebContents, Set<string>>();

export async function openInBrowser(view: WebContents, raw: string, zh: boolean, live?: () => boolean): Promise<void> {
  const target = browserTarget(raw);
  if (!target || view.isDestroyed() || !isStudioSite(view.getURL()) ||
      (target.billing && !view.getURL().startsWith(studio))) return;
  const opened = recent.get(view) ?? new Set<string>();
  if (opened.has(target.url)) return;
  recent.set(view, opened);
  opened.add(target.url);
  setTimeout(() => opened.delete(target.url), 1500).unref();
  try {
    await shell.openExternal(target.url);
  } catch {
    if (view.isDestroyed() || (live && !live())) return;
    dialog.showErrorBox(displayName, target.billing ? t(zh,
      "Could not open the browser. Please visit open-design.ai/pricing.",
      "无法打开浏览器，请前往 open-design.ai/pricing 操作。") :
      t(zh, "Could not open the browser.", "无法打开浏览器。"));
  }
}

const expiredViews = new WeakMap<WebContents, () => void>();

export function resumeExpiredStudio(view: WebContents): void {
  expiredViews.get(view)?.();
}

export function attachStudio(win: BrowserWindow, zh: boolean, login: () => void, safe = false, reports?: HealthReports,
  launch?: HealthReports, ready = () => true): () => void {
  const view = win.webContents;
  const recovery = recoveryPage(zh);
  const expired = recoveryPage(zh, false, true);
  function load(url: string, first?: HealthReports): void {
    if (view.isDestroyed()) return;
    // did-fail-load owns recovery. Never log a URL carrying authentication details.
    fireAndLog(view.loadURL(url).then(() => {
      if (first && !view.isDestroyed()) first.record(isStudioSite(view.getURL()) ? "loaded" : "failed");
    }, error => {
      if (error?.code !== "ERR_ABORTED" && !view.isDestroyed()) first?.record("failed");
    }), "studio");
  }
  function checkpoint(): void {
    // Recovery must remain usable even when the same storage failure just
    // cancelled quit. The next interactive close still requires a full flush.
    try { view.session.flushStorageData(); }
    catch { console.warn("Studio storage flush unavailable during offline recovery."); }
  }
  const failed = attachStudioRecovery(win, ready, load);
  function destinationFor(raw: string): string {
    const url = URL.parse(raw);
    const project = url && raw.startsWith(studio) && isStudioSite(raw) &&
      /^\/studio\/((?:editor|project)\/[A-Za-z0-9_-]{1,128})\/?$/.exec(url.pathname);
    return project ? studio + project[1] : studio;
  }
  function remember(page: string, url: string): void {
    const destination = destinationFor(url);
    expiredViews.set(view, () => {
      if (view.isDestroyed() || view.getURL() !== page || view.isLoadingMainFrame()) return;
      expiredViews.delete(view);
      load(destination);
    });
  }
  function recover(url = view.getURL(), code = 0): void {
    if (view.isDestroyed()) return;
    const page = recoveryPage(zh, false, false, studioCause(code));
    if (view.getURL() === page && !code) return;
    if (studioCause(code) === "network") remember(page, url);
    failed.remember(page, code === 403 ? studio : destinationFor(url), code);
    checkpoint();
    load(page);
  }
  function isLogin(raw: string): boolean {
    const url = URL.parse(raw);
    return !!url && !url.username && !url.password && url.origin === new URL(studio).origin &&
      /^\/studio\/auth\/login\/?$/.test(url.pathname);
  }
  const profile = view.session;
  const preload = profile.registerPreloadScript({
    type: "frame", matches: [studio + "*", "https://apps.open-design.ai/*"],
    filePath: fileURLToPath(new URL("./payment-preload.cjs", import.meta.url)),
  });
  view.once("destroyed", () => profile.unregisterPreloadScript(preload));
  async function openClicked(raw: string, popupReferrer?: string): Promise<void> {
    const popupAt = popupReferrer === undefined ? undefined : Date.now();
    const target = browserTarget(raw);
    const source = view.getURL();
    if (!target || !isStudioSite(source) || (target.billing && !source.startsWith(studio))) return;
    // Cross-origin links normally send only the origin. Billing keeps the
    // stricter same-document check, including its existing noreferrer rules.
    if (popupReferrer && popupReferrer.split("#")[0] !== source.split("#")[0] &&
        (target.billing || popupReferrer !== new URL(source).origin + "/")) return;
    const main = view.mainFrame;
    const ambiguous = target.billing && popupReferrer && main.framesInSubtree.some(frame => frame !== main &&
      frame.origin === main.origin && (frame.url.startsWith("about:") || frame.url.split("#")[0] === main.url.split("#")[0]));
    const ambiguousAt = ambiguous ? Date.now() : undefined;
    const clicked: LinkClick | undefined = await view.executeJavaScriptInIsolatedWorld(999, [
      { code: "window.takeLinkClick?.()" },
    ]).catch(() => undefined);
    if (!matchesClick(target, clicked, popupAt, popupReferrer === "", ambiguousAt)) return;
    if (view.isDestroyed() || view.mainFrame !== main || view.getURL() !== source) return;
    await openInBrowser(view, raw, zh);
  }
  view.on("will-navigate", e => {
    const target = e.url === studio && retryTarget(view);
    if (target) {
      e.preventDefault();
      if (ready() && !view.isLoadingMainFrame()) {
        clearStudioRecovery(view);
        load(target);
      }
      return;
    }
    if (!isStudioSite(e.url)) e.preventDefault();
    if (isLogin(e.url)) login();
    else if (e.isMainFrame && e.initiator === view.mainFrame) void openClicked(e.url);
  });
  view.on("will-redirect", e => {
    if (!e.isMainFrame || isStudioSite(e.url)) return;
    e.preventDefault();
    if (isLogin(e.url)) login();
  });
  view.setWindowOpenHandler(({ url, postBody, referrer }) => {
    if (isLogin(url)) login();
    else if (isStudioSite(url)) load(url);
    else if (!postBody) void openClicked(url, referrer.url);
    return { action: "deny" };
  });
  let initial = true;
  function loadFailed(url: string, code: number): void {
    if (initial) {
      reports?.record("studio.load");
      launch?.record("failed");
    }
    initial = false;
    recover(url, code);
  }
  view.on("did-fail-load", (_, code, _description, url, main) => {
    if (main && code !== -3 && isStudioSite(url)) loadFailed(url, code);
    else if (main && code !== -3 && url !== recovery) recover();
  });
  view.on("did-navigate", (_, url, status) => {
    if (url !== expired && url !== recovery) expiredViews.delete(view);
    if (status !== 401 || !url.startsWith(studio) || !isStudioSite(url)) {
      if (status >= 400 && isStudioSite(url)) loadFailed(url, status);
      else initial = false;
      return;
    }
    if (initial) reports?.record("studio.load");
    initial = false;

    // Keep only the canonical deep-link path, never a query, fragment or arbitrary return URL.
    remember(expired, url);
    checkpoint();
    load(expired);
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
      failed.retry();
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
  let firstOpen = launch;
  return () => {
    clearStudioRecovery(view);
    const first = firstOpen;
    firstOpen = undefined;
    load(safe ? recoveryPage(zh, true) : studio, first);
  };
}
