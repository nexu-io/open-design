import * as electronModule from "electron";
import { net as electronNet, shell, type BrowserWindow, type Session } from "electron";
import type { AgentExecutionMode } from "@open-design/bridge-contract";
import {
  createElectronLocalAgentVault,
  deriveAccountKey,
  fireAndLog,
  LocalAgentRuntime,
  type CloudMcpAuthorizeRequest,
  type HttpTransportFetch,
} from "@open-design/desktop-adapters";
import { cloud } from "./cloud.js";
import { registerLocalAgentCapabilities } from "./local-agent-capabilities.js";
import {
  createLoopbackLocalAgentServer,
  LOCAL_AGENT_DAEMON_PROTOCOL,
} from "./local-agent-loopback.js";
import { mirrorDevSessionCookiesToLoopback, openInClientOAuthWindow } from "./local-agent-oauth-window.js";
import type { DesktopShellRuntime } from "./main.js";
import { isStudioSite } from "./project-route.js";

interface AttachedWindowEntry {
  readonly win: BrowserWindow;
  readonly zh: boolean;
}

export interface LocalAgentDaemonController {
  readonly runtime: LocalAgentRuntime;
  getPort(): number | null;
  getMode(): AgentExecutionMode;
  attachWindow(win: BrowserWindow, zh: boolean): void;
  mintHandshakeNonce(origin: string): { readonly port: number; readonly nonce: string } | null;
  notifySessionChanged(): void;
  dispose(): Promise<void>;
}

function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    // fail-open: reject malformed external URLs
    return false;
  }
}

function createElectronTransportFetch(): HttpTransportFetch {
  return async (input, init) => {
    const response = await electronNet.fetch(input, {
      ...(init?.method ? { method: init.method } : {}),
      ...(init?.headers ? { headers: { ...init.headers } } : {}),
      ...(init?.body !== undefined ? { body: init.body as BodyInit } : {}),
      ...(init?.signal ? { signal: init.signal } : {}),
      redirect: "manual",
      credentials: "omit",
      bypassCustomProtocolHandlers: true,
    });
    return {
      status: response.status,
      headers: response.headers,
      body: response.body,
      arrayBuffer: () => response.arrayBuffer(),
    };
  };
}

export function createLocalAgentDaemonController(
  root: string,
  shellRuntime: DesktopShellRuntime,
): LocalAgentDaemonController {
  const windows = new Map<BrowserWindow, AttachedWindowEntry>();
  let focusedWindow: BrowserWindow | null = null;
  let mode: AgentExecutionMode = "cloud";
  let started = false;
  let startPromise: Promise<void> | null = null;

  const vault = createElectronLocalAgentVault(
    electronModule as unknown as Parameters<typeof createElectronLocalAgentVault>[0],
  );

  const getActiveWindowEntry = (): AttachedWindowEntry | undefined => {
    if (focusedWindow && !focusedWindow.isDestroyed()) {
      const found = windows.get(focusedWindow);
      if (found) return found;
    }
    for (const entry of windows.values()) {
      if (!entry.win.isDestroyed()) return entry;
    }
    return undefined;
  };

  const openAuthorizeInClient = async (request: CloudMcpAuthorizeRequest): Promise<void> => {
    const active = getActiveWindowEntry();
    if (!active || active.win.isDestroyed()) {
      await request.fallbackToSystemBrowser();
      return;
    }
    const profileSession: Session = active.win.webContents.session;
    openInClientOAuthWindow({
      parent: active.win,
      profileSession,
      zh: active.zh,
      allowStagingHost: cloud !== "production",
      request,
    });
  };

  const localRuntime = new LocalAgentRuntime({
    dataRoot: root,
    secretVault: vault,
    transportFetch: createElectronTransportFetch(),
    openAuthorizeUrl: openAuthorizeInClient,
    openExternalUrl: async (url) => {
      if (isAllowedExternalUrl(url)) {
        await shell.openExternal(url);
      }
    },
    getMode: () => mode,
    setMode: (next) => {
      mode = next;
    },
    getAccountContext: () => {
      const accountId = shellRuntime.getState().session.activeAccountId;
      return {
        accountKey: accountId ? deriveAccountKey(accountId) : "anonymous",
        accountId,
      };
    },
  });

  mode = shellRuntime.getState().boot.safeModeActive ? "cloud" : localRuntime.getPersistedExecutionMode();

  const loopback = createLoopbackLocalAgentServer({
    runtime: localRuntime,
    shellRuntime,
    allowLoopbackDevOrigins: cloud !== "production",
  });

  const unsubscribeEvents = localRuntime.subscribe((event) => {
    loopback.broadcast(event);
  });

  async function ensureStarted(): Promise<void> {
    if (started) return;
    if (startPromise) return startPromise;
    startPromise = (async () => {
      await localRuntime.start();
      await loopback.start();
      started = true;
    })().finally(() => {
      startPromise = null;
    });
    return startPromise;
  }

  registerLocalAgentCapabilities(shellRuntime.transport, localRuntime, {
    requestModeSwitch: async (next) => {
      if (next === "local" && shellRuntime.getState().boot.safeModeActive) {
        return "cloud";
      }
      await localRuntime.setExecutionMode(next);
      return mode;
    },
    openStudioPreview: async (url) => ({ opened: true, url }),
    closeStudioPreview: async () => ({ closed: true }),
    openExternalUrl: async (url) => {
      if (!isAllowedExternalUrl(url)) return { opened: false };
      await shell.openExternal(url);
      return { opened: true };
    },
  });

  shellRuntime.appScope.addCleanup(() => {
    void dispose();
  });

  async function deliverHandshakeToWindow(win: BrowserWindow): Promise<void> {
    if (win.isDestroyed() || shellRuntime.getState().boot.safeModeActive) return;
    const url = win.webContents.getURL();
    if (!isStudioSite(url)) return;
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      // fail-open: ignore non-HTTP URLs such as recovery data pages
      return;
    }
    await ensureStarted();
    if (win.isDestroyed() || win.webContents.getURL() !== url) return;
    const mirroredDevAuth = await mirrorDevSessionCookiesToLoopback(
      win.webContents.session,
      url,
      cloud !== "production",
    );
    if (win.isDestroyed() || win.webContents.getURL() !== url) return;
    const minted = loopback.mintNonce(origin);
    if (!minted) return;
    const detail = JSON.stringify({
      port: minted.port,
      nonce: minted.nonce,
      protocolVersion: LOCAL_AGENT_DAEMON_PROTOCOL,
    });
    const notifyAuthSnippet = mirroredDevAuth
      ? ` window.dispatchEvent(new Event("motion:account-changed"));`
      : "";
    await win.webContents
      .executeJavaScript(
        `(() => { const d = ${detail}; window.__OD_LOCAL_AGENT_HANDSHAKE__ = d; window.dispatchEvent(new CustomEvent("od:local-agent-handshake", { detail: d }));${notifyAuthSnippet} })();`,
        false,
      )
      .catch(() => {
        // fail-open: page may have navigated away before script ran
      });
  }

  async function dispose(): Promise<void> {
    unsubscribeEvents();
    windows.clear();
    await loopback.stop();
    await localRuntime.dispose();
  }

  return {
    runtime: localRuntime,
    getPort: () => loopback.getPort(),
    getMode: () => mode,
    attachWindow(win: BrowserWindow, zh: boolean): void {
      windows.set(win, { win, zh });
      if (!focusedWindow) focusedWindow = win;

      win.on("focus", () => {
        focusedWindow = win;
      });
      win.once("closed", () => {
        windows.delete(win);
        if (focusedWindow === win) {
          focusedWindow = [...windows.keys()][0] ?? null;
        }
      });

      const pushHandshake = (): void => {
        fireAndLog(deliverHandshakeToWindow(win), "local_agent_daemon_handshake");
      };
      // `dom-ready` fires once per full document navigation/reload without duplicating `did-navigate`.
      win.webContents.on("dom-ready", pushHandshake);

      if (!shellRuntime.getState().boot.safeModeActive) {
        fireAndLog(ensureStarted(), "local_agent_daemon_start");
      }
    },
    mintHandshakeNonce(origin: string) {
      return loopback.mintNonce(origin);
    },
    notifySessionChanged(): void {
      const state = shellRuntime.getState();
      const normalizedPhase =
        state.session.phase === "OfflineReadOnly"
          ? "SignedOut"
          : state.session.phase === "Switching"
            ? "Draining"
            : state.session.phase;
      // Fail-closed: immediately invalidate all loopback session tokens and active SSE streams
      // whenever the account signs out, drains, or switches, then re-handshake active windows.
      loopback.revokeAllSessions();
      fireAndLog(
        localRuntime
          .handleAccountSessionChange({
            nextAccountId: state.session.activeAccountId,
            nextSessionPhase: normalizedPhase,
          })
          .then(async () => {
            if (normalizedPhase === "Active") {
              for (const entry of windows.values()) {
                if (!entry.win.isDestroyed()) {
                  await deliverHandshakeToWindow(entry.win);
                }
              }
            }
          }),
        "local_agent_account_sync",
      );
    },
    dispose,
  };
}
