import hints from "./i18n/recovery.json" with { type: "json" };
import { attachStudioRecovery, retryTarget, clearStudioRecovery, studioCause, type Cause } from "./studio-recovery.js";
import { displayName } from "./next-identity.js";
import { isCloseProbe } from "./close.js";
import { attachProfileScript } from "./profile-scripts.js";
import { projectsFor } from "./project-windows.js";
import { isStudioSite, projectId, studio, studioRole } from "./project-route.js";
import { browserTarget, matchesClick, type LinkClick } from "./external-link.js";
import { net, BrowserWindow, session, shell, dialog, type WebContents } from "electron";
import { fireAndLog, type HealthReports } from "@open-design/desktop-adapters";

export { isStudioSite, studio };
const trustedViews = new WeakSet<WebContents>();

export function installStudioPermissions(view: WebContents): void {
  trustedViews.add(view);
  const profile = view.session;
  const origin = new URL(studio).origin;
  const inStudio = (url: string) => url.startsWith(studio) && isStudioSite(url);
  function allowed(
    contents: WebContents | null, permission: string,
    details: { isMainFrame: boolean; requestingUrl?: string },
  ): boolean {
    return permission === "clipboard-sanitized-write" && !!contents && contents.session === profile && trustedViews.has(contents) && !contents.isDestroyed() &&
      details.isMainFrame === true && !!details.requestingUrl && inStudio(details.requestingUrl) &&
      inStudio(contents.getURL());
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

// Chromium on macOS can crash during accessibility layout on image mouse-down
// when the offscreen footer uses content-visibility: auto. Remove this workaround
// once Chromium ships the upstream fix.
function attachFooterVisibility(view: WebContents): void {
  let documentId = 0;
  let navigating = false;
  let active: string | undefined;
  let inserting: number | undefined;
  const trusted = () => !view.isDestroyed() && isStudioSite(view.getURL());
  view.on("did-start-navigation", event => {
    if (event.isMainFrame && !event.isSameDocument && !isCloseProbe(view, event.url)) navigating = true;
  });
  view.on("did-stop-loading", () => {
    // Downloads and 204 responses stop without committing a new document.
    if (!navigating || view.isDestroyed() || view.isLoadingMainFrame()) return;
    navigating = false;
    fireAndLog(apply(), "studio_footer_visibility");
  });
  view.on("did-navigate", () => {
    documentId++;
    navigating = false;
    active = undefined;
  });
  view.on("did-navigate-in-page", (_, _url, main) => {
    if (!main || view.isDestroyed()) return;
    if (trusted()) return fireAndLog(apply(), "studio_footer_visibility");
    if (!active) return;
    const key = active;
    active = undefined;
    fireAndLog(view.removeInsertedCSS(key), "studio_footer_remove");
  });
  async function apply(): Promise<void> {
    if (active || inserting === documentId || navigating || !trusted()) return;
    const current = documentId;
    inserting = current;
    const key = await view.insertCSS(".om-capability-index { content-visibility: visible !important; }", { cssOrigin: "user" })
      .finally(() => { if (inserting === current) inserting = undefined; });
    if (view.isDestroyed()) return;
    if (current !== documentId || navigating || !trusted()) await view.removeInsertedCSS(key);
    else active = key;
  }
  view.on("dom-ready", () => fireAndLog(apply(), "studio_footer_visibility"));
}

export function attachStudio(win: BrowserWindow, zh: boolean, login: () => void, safe = false, reports?: HealthReports,
  launch?: HealthReports, ready = () => true): (url?: string) => void {
  const view = win.webContents;
  if (process.platform === "darwin") attachFooterVisibility(view);
  const recovery = recoveryPage(zh);
  const expired = recoveryPage(zh, false, true);
  const safePage = safe ? recoveryPage(zh, true) : undefined;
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
  const failed = attachStudioRecovery(win, destination =>
    rebuilds <= 3 && ready() && !projectsFor(win)?.duplicate(destination, false), load);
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
      // Focusing a sibling leaves this document expired and eligible for a later refresh.
      if (projectsFor(win)?.duplicate(destination)) return;
      expiredViews.delete(view);
      load(destination);
    });
  }
  let pendingRetry: (() => void) | undefined;
  function cancelRetry(): void {
    if (pendingRetry) view.off("did-stop-loading", pendingRetry);
    pendingRetry = undefined;
  }
  win.on("close", cancelRetry);
  view.on("did-start-navigation", e => { if (e.isMainFrame && e.url !== studio) cancelRetry(); });
  view.on("did-navigate", cancelRetry);
  view.on("did-navigate-in-page", (_, _url, main) => { if (main) cancelRetry(); });
  function recover(url = view.getURL(), code = 0): void {
    cancelRetry();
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
  attachProfileScript(view, "./payment-preload.cjs", [studio + "*", "https://apps.open-design.ai/*"]);
  // window.open reaches the host synchronously between the two isolated
  // world callbacks. Never compare wall clocks from different processes.
  let documentId = 0;
  let activeButton: number | undefined;
  view.on("dom-ready", () => {
    const current = ++documentId;
    activeButton = undefined;
    if (view.isDestroyed() || !isStudioSite(view.getURL())) return;
    async function observe(edge: "start" | "end") {
      while (current === documentId && !view.isDestroyed()) {
        const id = await view.executeJavaScriptInIsolatedWorld(999, [
          { code: `window.nextButtonBoundary?.("${edge}")` },
        ]).catch(() => undefined);
        if (current !== documentId || !Number.isSafeInteger(id)) return;
        activeButton = edge === "start" ? id : undefined;
      }
    }
    void observe("start");
    void observe("end");
  });
  async function openClicked(raw: string, popupReferrer?: string): Promise<void> {
    const button = popupReferrer === undefined ? undefined : activeButton;
    const sibling = popupReferrer !== undefined && studioRole(raw) ? projectsFor(win) : undefined;
    const target = sibling ? { url: raw, billing: false } : browserTarget(raw);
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
    // Bind Studio anchors to their exact destination. Button popups must
    // arrive synchronously during a trusted main-document click.
    if (sibling && clicked?.href !== undefined) {
      if (clicked.href !== raw) return;
    } else if (!matchesClick(target, clicked, button, popupReferrer === "", ambiguousAt)) return;
    if (view.isDestroyed() || view.mainFrame !== main || view.getURL() !== source) return;
    if (sibling) {
      const url = new URL(raw);
      return sibling.open(projectId(raw) ? url.origin + url.pathname : url.href);
    }
    await openInBrowser(view, raw, zh);
  }
  view.on("will-navigate", e => {
    const target = e.url === studio && retryTarget(view);
    if (target) {
      e.preventDefault();
      // Chromium still counts the cancelled anchor navigation as loading here.
      // A replacement document (even at the same data URL) cancels this click.
      if (pendingRetry || !ready()) return;
      const resume = () => {
        if (pendingRetry !== resume) return;
        cancelRetry();
        if (win.isDestroyed() || view.isDestroyed() || !ready() || view.isLoadingMainFrame() ||
            retryTarget(view) !== target || projectsFor(win)?.duplicate(target)) return;
        clearStudioRecovery(view);
        load(target);
      };
      pendingRetry = resume;
      setImmediate(() => {
        if (pendingRetry !== resume) return;
        if (win.isDestroyed() || view.isDestroyed() || !ready()) return cancelRetry();
        if (view.isLoadingMainFrame()) view.once("did-stop-loading", resume);
        else resume();
      });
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
    else if (!postBody) void openClicked(url, referrer.url);
    return { action: "deny" };
  });
  let initial = true;
  let rebuilds = 0;
  function loadFailed(url: string, code: number): void {
    if (initial) {
      reports?.record("studio.load");
      launch?.record("failed");
    }
    initial = false;
    recover(url, code);
  }
  view.on("did-fail-load", (_, code, _description, url, main) => {
    if (isCloseProbe(view, url)) return;
    if (main && code !== -3 && isStudioSite(url)) loadFailed(url, code);
    else if (main && code !== -3 && url !== recovery) recover();
  });
  view.on("did-navigate", (_, url, status) => {
    if (status >= 200 && status < 400 && isStudioSite(url)) rebuilds = 0;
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
    if (details.reason === "clean-exit" || view.isDestroyed()) return;
    // Only a successful Studio navigation resets the crash budget. Reuse
    // the existing recovery record, including its destination and retries.
    if (++rebuilds > 3) {
      if (rebuilds === 4) dialog.showErrorBox(displayName, t(zh,
        "The page keeps crashing. Quit and reopen OpenDesign.", "页面反复崩溃，请退出并重新打开 OpenDesign。"));
      return;
    }
    const page = view.getURL() || safePage;
    if (page && (retryTarget(view) || page === expired || page === recovery || page === safePage)) load(page);
    else recover();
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
  let firstOpen = true;
  // A renderer crash during account preparation can already have opened
  // recovery. A second navigation here would invalidate close consent.
  return (url = studio) => {
    const first = firstOpen;
    firstOpen = false;
    if (first && rebuilds) return;
    expiredViews.delete(view);
    clearStudioRecovery(view);
    load(safePage ?? url, first ? launch : undefined);
  };
}
