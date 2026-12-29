import { cloud } from "./cloud.js";
import { BrowserWindow, dialog, type Session } from "electron";
import { displayName } from "./next-identity.js";

// Keep the isolated window available for a build-time rollback.
export const useSystemBrowser: boolean = true;

export class ChallengeError extends Error {}
export class LoginCancelled extends Error {}
export class GatewayError extends Error {}

type Destination = "login" | "callback" | "studio" | "google" | "apple" | "deny";

// URL parsing normalizes backslashes and encoded dot segments. Inspect the
// original path first. OAuth query values may legitimately contain escapes.
function ambiguousPath(raw: string): boolean {
  const address = raw.split(/[?#]/, 1)[0]!;
  return !/^https:\/\//i.test(address) || /\\|\/\/|%(?:25)*(?:2f|5c|2e)/i.test(address.slice(8));
}

export function loginDestination(raw: string, main = true): Destination {
  const url = URL.parse(raw);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return "deny";
  const path = url.pathname;
  if (ambiguousPath(raw) || path.includes("%")) return "deny";
  if (!main) {
    return url.hostname === "challenges.cloudflare.com" && path.startsWith("/cdn-cgi/challenge-platform/")
      ? "login" : "deny";
  }
  switch (url.hostname) {
    case "open-design.ai":
      if (/^\/studio\/?$/.test(path)) return "studio";
      if (/^\/studio\/auth\/callback\/?$/.test(path)) return "callback";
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
      return "google";
    case "appleid.apple.com":
      if (path === "/auth/authorize") return "apple";
      break;
  }
  return "deny";
}

// Static assets and the provider configuration are never document destinations.
export function allowLoginResource(raw: string): boolean {
  const url = URL.parse(raw);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port) return false;
  if ((url.hostname === "open-design.ai" || url.hostname === "amr-api.open-design.ai") && ambiguousPath(raw)) return false;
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
  if (cloud !== "production") throw new LoginCancelled();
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
  let explanation: Promise<void> | undefined;
  let challengePage = false;
  let challengeTimer: NodeJS.Timeout | undefined;
  const challengeFailed = () => result.reject(new ChallengeError());
  function stopChallengeTimer(): void {
    clearTimeout(challengeTimer);
    challengeTimer = undefined;
  }

  function leaveChallengePage(): void {
    challengePage = false;
    stopChallengeTimer();
  }
  function watchChallenge(): void {
    if (challengePage) challengeTimer ??= setTimeout(challengeFailed, 20_000);
  }
  function load(url: string): void {
    if (win.isDestroyed()) return;
    leaveChallengePage();
    void win.loadURL(url).catch(error => {
      // A newer navigation or a blocked redirect can interrupt loadURL.
      if (error?.errno !== -3) fail();
    });
  }
  function explainEmail(target: "google" | "apple"): void {
    if (explanation) return;
    leaveChallengePage();
    const provider = target === "google" ? "Google" : "Apple";
    explanation = dialog.showMessageBox(win, {
      type: "info", signal, buttons: [zh ? "知道了" : "OK"],
      message: zh ? `${provider} 用户请输入同一个邮箱，收验证码设一个密码，就能进原来的账号。` +
        (target === "apple" ? "\n\n当时选了「隐藏邮件地址」的，这一版还进不了原来的账号；换别的邮箱会新建一个账号。" : "") :
        `Use the same ${provider} email address, verify the code we send you and set a password to access your existing account.` +
        (target === "apple" ? "\n\nIf you chose Hide My Email, this beta can't open that account yet. Using a different email creates a new account." : ""),
      detail: zh ? "已经设过密码的用户直接输入密码即可。" : "If you already have a password, enter it directly.",
    }).then(() => {
      // The provider button can leave the page waiting for a redirect.
      if (!signal.aborted) load(start);
    }).catch(fail).finally(() => { explanation = undefined; });
  }
  function blocked(target: Destination): boolean {
    return target === "deny" || target === "google" || target === "apple" || (target === "studio" && !callback);
  }
  function guard(event: Electron.Event<{ url: string; isMainFrame: boolean }>, redirect: boolean): void {
    const target = loginDestination(event.url, event.isMainFrame);
    if (blocked(target)) {
      event.preventDefault();
      if (target === "google" || target === "apple") explainEmail(target);
      else if (redirect && event.isMainFrame) fail();
      return;
    }
    if (event.isMainFrame) {
      leaveChallengePage();
      if (target !== "studio") callback = target === "callback";
    } else watchChallenge();
  }
  function arrived(url: string, inPage = false): void {
    leaveChallengePage();
    const target = loginDestination(url);
    if (target === "studio" && callback) {
      void readCookie().then(result.resolve, fail);
      return;
    }
    if (target !== "login" && target !== "callback") return fail();
    callback = target === "callback";
    const page = new URL(url);
    domain = page.hostname;
    challengePage = domain === "open-design.ai" && /^\/cloud\/(login|register|forgot-password)\/?$/.test(page.pathname);
    // A history update can reuse a completed widget. Only start a fresh
    // in-page deadline when a new Turnstile script or frame actually loads.
    if (!inPage) watchChallenge();
    win.setTitle(title(domain));
  }

  try {
    process.prependListener("warning", redactNavigationWarning);
    // Observe only the widget transport. The site owns the verification result.
    // A 401 during Cloudflare's optional private access token probe is normal.
    const challenge = { urls: ["https://challenges.cloudflare.com/*"] };
    pending.webRequest.onCompleted(challenge, ({ resourceType, statusCode }) => {
      if (!challengePage) return;
      if (resourceType === "subFrame" && statusCode >= 200 && statusCode < 300) stopChallengeTimer();
      if (statusCode >= 400 && (resourceType === "script" || resourceType === "subFrame" ||
          (resourceType === "xhr" && statusCode !== 401))) challengeFailed();
    });
    pending.webRequest.onErrorOccurred(challenge, ({ resourceType, error }) => {
      if (challengePage && error !== "net::ERR_ABORTED" &&
          (resourceType === "script" || resourceType === "subFrame" || resourceType === "xhr")) challengeFailed();
    });
    pending.webRequest.onBeforeRequest(({ resourceType, url }, respond) => {
      if (resourceType === "mainFrame" || resourceType === "subFrame") {
        const target = loginDestination(url, resourceType === "mainFrame");
        const cancel = blocked(target);
        if (!cancel && resourceType === "mainFrame") leaveChallengePage();
        if (!cancel && resourceType === "subFrame") watchChallenge();
        respond({ cancel });
      } else {
        if (resourceType === "script" && url.startsWith("https://challenges.cloudflare.com/turnstile/")) watchChallenge();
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
      if (target === "google" || target === "apple") explainEmail(target);
      return { action: "deny" };
    });
    view.on("did-navigate", (_, url, status) => {
      if (status === 502) result.reject(new GatewayError());
      else if (status >= 400) fail();
      else arrived(url);
    });
    view.on("did-navigate-in-page", (_, url, main) => { if (main) arrived(url, true); });
    view.on("did-fail-load", (_, code, _description, _url, main) => {
      if (main && code !== -3) fail();
    });
    view.once("render-process-gone", fail);
    load(start);
    return await result.promise;
  } finally {
    leaveChallengePage();
    signal.removeEventListener("abort", fail);
    if (!win.isDestroyed()) win.destroy();
    pending.webRequest.onBeforeRequest(null);
    pending.webRequest.onCompleted(null);
    pending.webRequest.onErrorOccurred(null);
    pending.off("will-download", denyDownload);
    // Warnings emitted while destroying the window run on the next tick.
    await new Promise<void>(resolve => setImmediate(resolve));
    process.off("warning", redactNavigationWarning);
    await explanation;
  }
}
