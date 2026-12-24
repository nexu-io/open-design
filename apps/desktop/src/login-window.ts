import { BrowserWindow, dialog, type Session } from "electron";
import { displayName } from "./next-identity.js";

// Switch back after the website can redirect to the loopback callback (#804).
export const useSystemBrowser: boolean = false;

export class LoginCancelled extends Error {}
export class GatewayError extends Error {}

type Destination = "login" | "callback" | "studio" | "google" | "deny";

export function loginDestination(raw: string, main = true): Destination {
  const url = URL.parse(raw);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return "deny";
  const path = url.pathname;
  if (/%|\\|\/\//.test(path)) return "deny";
  switch (url.hostname) {
    case "open-design.ai":
      if (/^\/studio\/?$/.test(path) && main) return "studio";
      if (/^\/studio\/auth\/callback\/?$/.test(path) && main) return "callback";
      if (/^\/studio\/auth\/login\/?$/.test(path) ||
          /^\/cloud\/(login|register|verify-email|forgot-password|reset-password(?:\/[\w-]+)?)\/?$/.test(path)) return "login";
      break;
    case "amr-api.open-design.ai":
      if (path.startsWith("/api/auth/")) return "login";
      break;
    case "github.com":
      if (/^\/(login|session|sessions|login\/oauth\/authorize)\/?$/.test(path) ||
          /^\/(login|sessions)\/(two-factor|verified-device|trusted-device|passkey|webauthn)(\/[\w-]+)*\/?$/.test(path)) return "login";
      break;
    case "accounts.google.com":
      if (main) return "google";
      break;
    case "challenges.cloudflare.com":
      if (!main && path.startsWith("/cdn-cgi/challenge-platform/")) return "login";
      break;
  }
  return "deny";
}

// Static assets and the provider configuration are never document destinations.
export function allowLoginResource(raw: string): boolean {
  const url = URL.parse(raw);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return false;
  switch (url.hostname) {
    case "open-design.ai":
      return url.pathname.startsWith("/cloud/") || /^\/studio\/auth\/(login|callback|me|session)\/?$/.test(url.pathname);
    case "amr-api.open-design.ai":
      return url.pathname === "/api/v1/auth/providers" || url.pathname.startsWith("/api/auth/");
    case "github.com":
      return loginDestination(raw) === "login";
    case "github.githubassets.com":
    case "avatars.githubusercontent.com":
    case "challenges.cloudflare.com":
    case "brunhild.challenges.cloudflare.com":
      return true;
    default:
      return false;
  }
}

// Electron 46 emits a Node warning containing the full failed navigation URL
// before did-fail-load. Redact it before Node writes the warning to stderr.
function redactNavigationWarning(warning: Error): void {
  if (warning.name !== "electron" || !warning.message.startsWith("Failed to load URL: ")) return;
  warning.message = "Failed to load URL (redacted during sign-in)";
  warning.stack = warning.name + ": " + warning.message;
}

export async function signInWindow(
  parent: BrowserWindow, zh: boolean, pending: Session, signal: AbortSignal,
  readCookie: () => Promise<Electron.Cookie>,
): Promise<Electron.Cookie> {
  signal.throwIfAborted();
  pending.setPermissionRequestHandler((_view, _permission, respond) => respond(false));
  pending.setPermissionCheckHandler(() => false);
  pending.setDevicePermissionHandler(() => false);
  const denyDownload = (event: Electron.Event) => event.preventDefault();
  pending.on("will-download", denyDownload);
  const title = (domain: string) => `${domain} — ${displayName}`;
  const win = new BrowserWindow({
    parent, width: 560, height: 780, title: title("open-design.ai"), autoHideMenuBar: true,
    fullscreenable: false,
    webPreferences: {
      session: pending, sandbox: true, contextIsolation: true, nodeIntegration: false,
      devTools: false, navigateOnDragDrop: false, disableDialogs: true,
    },
  });
  const view = win.webContents;
  const result = Promise.withResolvers<Electron.Cookie>();
  const fail = () => result.reject(new Error("Sign-in window failed"));
  const cancel = () => result.reject(new LoginCancelled());
  const start = "https://open-design.ai/studio/auth/login";
  let callback = false;
  let domain = "open-design.ai";
  let explaining = false;

  function load(url: string): void {
    if (win.isDestroyed()) return;
    void win.loadURL(url).catch(error => {
      // A newer navigation or a blocked redirect can interrupt loadURL.
      if (error?.errno !== -3) fail();
    });
  }
  function explainGoogle(): void {
    if (explaining) return;
    explaining = true;
    void dialog.showMessageBox(win, {
      type: "info", signal, buttons: [zh ? "知道了" : "OK"],
      message: zh ? "Google 不支持在应用内登录。请用 Google 账号的邮箱登录。" :
        "Google doesn’t support in-app sign-in. Enter your Google email address instead.",
      detail: zh ? "已有密码就输入密码。还没设过密码，请用邮件验证码验证后设置密码，仍是原来的账号。" :
        "Use your existing password. If you haven’t set one, verify your email and create a password for the same account.",
    }).then(() => {
      explaining = false;
      // The provider button can leave the page waiting for a redirect.
      if (!signal.aborted) load(start);
    }).catch(fail);
  }
  function blocked(target: Destination): boolean {
    return target === "deny" || target === "google" || (target === "studio" && !callback);
  }
  function guard(event: Electron.Event<{ url: string; isMainFrame: boolean }>, redirect: boolean): void {
    const target = loginDestination(event.url, event.isMainFrame);
    if (blocked(target)) {
      event.preventDefault();
      if (target === "google") explainGoogle();
      else if (redirect && event.isMainFrame) fail();
      return;
    }
    if (event.isMainFrame && target !== "studio") callback = target === "callback";
  }
  function arrived(url: string): void {
    const target = loginDestination(url);
    if (target === "studio" && callback) {
      void readCookie().then(result.resolve, fail);
      return;
    }
    if (target !== "login" && target !== "callback") return fail();
    callback = target === "callback";
    domain = new URL(url).hostname;
    win.setTitle(title(domain));
  }

  try {
    process.prependListener("warning", redactNavigationWarning);
    pending.webRequest.onBeforeRequest(({ resourceType, url }, respond) => {
      if (resourceType === "mainFrame" || resourceType === "subFrame") {
        const target = loginDestination(url, resourceType === "mainFrame");
        respond({ cancel: blocked(target) });
      } else {
        respond({ cancel: !allowLoginResource(url) });
      }
    });
    signal.addEventListener("abort", fail, { once: true });
    win.once("closed", cancel);
    win.on("page-title-updated", event => event.preventDefault());
    // The internal distribution also sets a generic title on did-finish-load.
    view.on("did-finish-load", () => win.setTitle(title(domain)));
    view.on("console-message", event => event.preventDefault());
    view.on("will-frame-navigate", event => guard(event, false));
    view.on("will-redirect", event => guard(event, true));
    view.setWindowOpenHandler(({ url }) => {
      const target = loginDestination(url);
      if (target === "login") load(url);
      if (target === "google") explainGoogle();
      return { action: "deny" };
    });
    view.on("did-navigate", (_, url, status) => {
      if (status === 502) result.reject(new GatewayError());
      else if (status >= 400) fail();
      else arrived(url);
    });
    view.on("did-navigate-in-page", (_, url, main) => { if (main) arrived(url); });
    view.on("did-fail-load", (_, code, _description, _url, main) => {
      if (main && code !== -3) fail();
    });
    view.once("render-process-gone", fail);
    load(start);
    return await result.promise;
  } finally {
    signal.removeEventListener("abort", fail);
    if (!win.isDestroyed()) win.destroy();
    pending.webRequest.onBeforeRequest(null);
    pending.off("will-download", denyDownload);
    // Warnings emitted while destroying the window run on the next tick.
    await new Promise<void>(resolve => setImmediate(resolve));
    process.off("warning", redactNavigationWarning);
  }
}
