import { BrowserWindow, type Session } from "electron";
import type { CloudMcpAuthorizeRequest } from "@open-design/desktop-adapters";
import oauthCopy from "./i18n/local-agent-oauth.json" with { type: "json" };
import { stagingStudioOrigin } from "./local-agent-origins.js";
import { displayName } from "./next-identity.js";

type AuthorizeDestination = "allow" | "callback" | "external-idp" | "deny";

function isAllowedStagingHost(hostname: string, allowStagingHost: boolean): boolean {
  if (!allowStagingHost) return false;
  const staging = stagingStudioOrigin();
  return staging !== null && URL.parse(staging)?.hostname === hostname;
}

function classifyAuthorizeUrl(
  rawUrl: string,
  redirectOrigin: string,
  redirectPath: string,
  isMainFrame: boolean,
  allowStagingHost: boolean,
): AuthorizeDestination {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return "deny";
  }

  if (isMainFrame && parsed.origin === redirectOrigin && parsed.pathname === redirectPath) {
    return "callback";
  }

  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return "deny";
  }

  if (!isMainFrame) {
    return parsed.hostname === "challenges.cloudflare.com" || parsed.hostname === "brunhild.challenges.cloudflare.com"
      ? "allow"
      : "deny";
  }

  if (isAllowedStagingHost(parsed.hostname, allowStagingHost)) {
    return "allow";
  }

  switch (parsed.hostname) {
    case "apps.open-design.ai":
    case "open-design.ai":
    case "amr-api.open-design.ai":
    case "github.com":
      return "allow";
    case "accounts.google.com":
    case "appleid.apple.com":
      // Google and Apple reject embedded Electron WebViews (RFC 8252 / disallowed_useragent).
      return "external-idp";
    default:
      return "deny";
  }
}

const DEV_SESSION_COOKIE_NAME_RE = /^(?:om_session|om_sso_session(?:_[a-f0-9]{32})?)$/i;

/**
 * Dev-only helper: when running Electron against a local Vite dev proxy (`http://127.0.0.1:<port>`),
 * in-client Cloud MCP OAuth completes against `https://apps.open-design.ai` (or staging).
 * Mirroring only OpenDesign session cookies onto the parent loopback dev URL gives dev testing
 * the exact same shared-session login experience that production Electron already has natively.
 * Strict no-op in production or for non-loopback parent URLs.
 */
export async function mirrorDevSessionCookiesToLoopback(
  profileSession: Session,
  parentUrlRaw: string,
  allowStagingHost: boolean,
): Promise<boolean> {
  if (!allowStagingHost) return false;
  let target: URL;
  try {
    target = new URL(parentUrlRaw);
  } catch {
    // fail-open: ignore unparseable or blank parent URL when deciding dev cookie mirroring
    return false;
  }
  if (target.protocol !== "http:" || (target.hostname !== "127.0.0.1" && target.hostname !== "localhost")) {
    return false;
  }

  const sourceUrls = ["https://apps.open-design.ai"];
  const staging = stagingStudioOrigin();
  if (staging && !sourceUrls.includes(staging)) {
    sourceUrls.push(staging);
  }

  let mirrored = false;
  for (const sourceUrl of sourceUrls) {
    try {
      const cookies = await profileSession.cookies.get({ url: sourceUrl });
      for (const cookie of cookies) {
        if (!DEV_SESSION_COOKIE_NAME_RE.test(cookie.name) || !cookie.value) continue;
        await profileSession.cookies.set({
          url: target.origin,
          name: cookie.name,
          value: cookie.value,
          path: cookie.path || "/",
          httpOnly: cookie.httpOnly ?? true,
          secure: false,
          sameSite: "lax",
          ...(typeof cookie.expirationDate === "number" ? { expirationDate: cookie.expirationDate } : {}),
        });
        mirrored = true;
      }
    } catch {
      // fail-open: dev cookie mirroring is best-effort and never blocks OAuth completion
    }
  }
  return mirrored;
}

export interface OpenInClientOAuthWindowOptions {
  readonly parent: BrowserWindow | null;
  readonly profileSession: Session;
  readonly zh: boolean;
  readonly allowStagingHost?: boolean | undefined;
  readonly request: CloudMcpAuthorizeRequest;
}

/**
 * Opens Cloud MCP OAuth authorization inside a controlled Electron window that shares
 * the active desktop account's Electron session. Automatically hands off to the system
 * browser only if the user selects Google or Apple sign-in (which forbid embedded WebViews).
 */
export function openInClientOAuthWindow(options: OpenInClientOAuthWindowOptions): void {
  const { parent, profileSession, zh, allowStagingHost = false, request } = options;
  if (request.signal.aborted) return;

  const redirect = new URL(request.redirectUri);
  const redirectOrigin = redirect.origin;
  const redirectPath = redirect.pathname;

  // Pre-validate initial authorization URL before attaching the user's profile session cookie jar.
  const initialDest = classifyAuthorizeUrl(request.url, redirectOrigin, redirectPath, true, allowStagingHost);
  if (initialDest === "external-idp") {
    void request.fallbackToSystemBrowser().catch((err) => {
      request.cancel(err instanceof Error ? err.message : "Failed to open system browser for OAuth");
    });
    return;
  }
  if (initialDest !== "allow") {
    request.cancel("Disallowed OAuth authorization URL");
    return;
  }

  const copy = zh ? oauthCopy.zh : oauthCopy.en;
  const authWin = new BrowserWindow({
    ...(parent && !parent.isDestroyed() ? { parent } : {}),
    width: 540,
    height: 740,
    minWidth: 420,
    minHeight: 560,
    title: `${copy.title} — ${displayName}`,
    autoHideMenuBar: true,
    fullscreenable: false,
    webPreferences: {
      session: profileSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false,
      disableDialogs: true,
      navigateOnDragDrop: false,
    },
  });

  let handedOffToBrowser = false;
  let reachedCallback = false;

  const closeWindow = (): void => {
    if (!authWin.isDestroyed()) {
      authWin.close();
    }
  };

  const onAbort = (): void => {
    closeWindow();
  };
  request.signal.addEventListener("abort", onAbort, { once: true });

  const handOffToSystemBrowser = (): void => {
    if (handedOffToBrowser || reachedCallback) return;
    handedOffToBrowser = true;
    closeWindow();
    void request.fallbackToSystemBrowser().catch((err) => {
      request.cancel(err instanceof Error ? err.message : "Failed to open system browser for OAuth");
    });
  };

  const guardNavigation = (event: Electron.Event, nextUrl: string, isMainFrame: boolean): void => {
    const dest = classifyAuthorizeUrl(nextUrl, redirectOrigin, redirectPath, isMainFrame, allowStagingHost);
    if (dest === "callback") {
      return;
    }
    if (dest === "external-idp") {
      event.preventDefault();
      handOffToSystemBrowser();
      return;
    }
    if (dest === "deny") {
      event.preventDefault();
    }
  };

  const view = authWin.webContents;
  view.on("will-navigate", (event, nextUrl) => guardNavigation(event, nextUrl, true));
  view.on("will-frame-navigate", (details) => {
    guardNavigation(details, details.url, details.isMainFrame);
  });
  view.on("will-redirect", (event, nextUrl, _isInPlace, isMainFrame) =>
    guardNavigation(event, nextUrl, isMainFrame),
  );
  view.setWindowOpenHandler(({ url }) => {
    const dest = classifyAuthorizeUrl(url, redirectOrigin, redirectPath, true, allowStagingHost);
    if (dest === "external-idp") {
      handOffToSystemBrowser();
    } else if (dest === "allow" && !authWin.isDestroyed()) {
      void authWin.loadURL(url).catch(() => {
        // fail-open: navigation may be superseded by a newer redirect or window close
      });
    }
    return { action: "deny" };
  });

  view.on("did-navigate", (_event, url) => {
    if (classifyAuthorizeUrl(url, redirectOrigin, redirectPath, true, allowStagingHost) === "callback") {
      reachedCallback = true;
      const parentUrl = parent && !parent.isDestroyed() ? parent.webContents.getURL() : "";
      void mirrorDevSessionCookiesToLoopback(profileSession, parentUrl, allowStagingHost).finally(() => {
        // Close shortly after the loopback callback finishes so the user returns directly to Studio.
        setTimeout(closeWindow, 250).unref();
      });
    }
  });

  authWin.once("closed", () => {
    request.signal.removeEventListener("abort", onAbort);
    if (!handedOffToBrowser && !reachedCallback && !request.signal.aborted) {
      request.cancel(copy.cancelled);
    }
  });

  void authWin.loadURL(request.url).catch((err: { errno?: number; message?: string }) => {
    if (err?.errno === -3 || handedOffToBrowser || reachedCallback || request.signal.aborted) return;
    request.cancel(err?.message || "Failed to load Cloud MCP authorization page");
    closeWindow();
  });
}
