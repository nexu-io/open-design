import * as electronModule from "electron";
import { dialog, protocol, session as electronSession, shell, WebContentsView, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { realpathSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentExecutionMode, NormalizedAgentEvent } from "@open-design/bridge-contract";
import {
  createElectronLocalAgentVault,
  deriveAccountKey,
  fireAndLog,
  LocalAgentRuntime,
  resolveSafeFilePath,
} from "@open-design/desktop-adapters";
import localAgentCopy from "./i18n/local-agent.json" with { type: "json" };
import { registerLocalAgentCapabilities } from "./local-agent-capabilities.js";
import type { DesktopShellRuntime } from "./main.js";

const WORKBENCH_URL = "od-local://workbench/index.html";
const WORKBENCH_PARTITION = "local-agent-workbench";
const ALLOWED_PREVIEW_HOSTS = new Set(["apps.open-design.ai", "open-design.ai", "studio.open-design.ai"]);

const WORKBENCH_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".json": "application/json; charset=utf-8",
};

// Media endpoint strictly restricts to passive binary media MIME types (never HTML/JS/SVG).
const MEDIA_MIME_BY_EXT: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

interface WindowWorkbenchViews {
  readonly win: BrowserWindow;
  readonly zh: boolean;
  workbenchView: WebContentsView | null;
  previewView: WebContentsView | null;
  previewUrl: string | null;
  resizeListener: (() => void) | null;
}

export interface LocalAgentWorkbenchController {
  readonly runtime: LocalAgentRuntime;
  getMode(): AgentExecutionMode;
  attachWindow(win: BrowserWindow, zh: boolean): MenuItemConstructorOptions;
  notifySessionChanged(): void;
  dispose(): Promise<void>;
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.byteLength !== bufB.byteLength) return false;
  return timingSafeEqual(bufA, bufB);
}

function safeResolveUnder(rootDir: string, rawPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath).replace(/^\/+/, "");
  } catch {
    // fail-open: malformed percent-encoding is rejected cleanly
    return null;
  }
  if (!decoded) return null;
  try {
    const canonicalRoot = realpathSync(rootDir);
    return resolveSafeFilePath(resolve(canonicalRoot, decoded), canonicalRoot);
  } catch {
    // fail-open: symlink, missing path, or path traversal attempts are denied
    return null;
  }
}

function isAllowedPreviewUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" && ALLOWED_PREVIEW_HOSTS.has(parsed.hostname);
  } catch {
    // fail-open: invalid URLs are denied
    return false;
  }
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

function uiDistDir(): string {
  return fileURLToPath(new URL("./ui", import.meta.url));
}

let schemeRegistered = false;

/**
 * Must be called before `app.whenReady()` so Chromium treats `od-local://` as a standard,
 * secure, stream-capable scheme supporting ES modules, relative assets, XHR, and EventSource.
 */
export function registerLocalAgentScheme(): void {
  if (schemeRegistered) return;
  schemeRegistered = true;
  protocol.registerSchemesAsPrivileged([
    {
      scheme: "od-local",
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
      },
    },
  ]);
}

export function createLocalAgentWorkbenchController(
  root: string,
  shellRuntime: DesktopShellRuntime,
): LocalAgentWorkbenchController {
  const windows = new Map<BrowserWindow, WindowWorkbenchViews>();
  const sseStreams = new Set<ReadableStreamDefaultController<Uint8Array>>();
  const encoder = new TextEncoder();
  const workbenchToken = randomBytes(24).toString("hex");

  let workbenchPartitionSession: Electron.Session | null = null;
  let focusedWindow: BrowserWindow | null = null;
  let mode: AgentExecutionMode = "cloud";

  const vault = createElectronLocalAgentVault(
    electronModule as unknown as Parameters<typeof createElectronLocalAgentVault>[0],
  );

  const localRuntime = new LocalAgentRuntime({
    dataRoot: root,
    secretVault: vault,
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

  // Never auto-enter Local Agent mode during Safe Mode recovery.
  mode = shellRuntime.getState().boot.safeModeActive ? "cloud" : localRuntime.getPersistedExecutionMode();

  const unsubscribeEvents = localRuntime.subscribe((event: NormalizedAgentEvent) => {
    const chunk = encoder.encode(`data: ${JSON.stringify(event)}\n\n`);
    for (const controller of sseStreams) {
      try {
        controller.enqueue(chunk);
      } catch {
        // fail-open: prune closed SSE stream controllers
        sseStreams.delete(controller);
      }
    }
  });

  function getWorkbenchSession(): Electron.Session {
    if (workbenchPartitionSession) return workbenchPartitionSession;
    // Register `od-local` exclusively on a dedicated non-persisted partition so neither
    // `defaultSession` nor authenticated Studio sessions can reach `/rpc` or read the token.
    const isolated = electronSession.fromPartition(WORKBENCH_PARTITION, { cache: false });
    workbenchPartitionSession = isolated;
    const distDir = uiDistDir();
    const mediaDir = localRuntime.getMediaRootDir();

    isolated.protocol.handle("od-local", async (request) => {
      let parsed: URL;
      try {
        parsed = new URL(request.url);
      } catch {
        return new Response("Invalid URL", { status: 400 });
      }

      const host = parsed.hostname;
      if (host === "workbench" && parsed.pathname === "/rpc" && request.method === "POST") {
        const token = request.headers.get("x-workbench-token") ?? "";
        if (!constantTimeEquals(token, workbenchToken)) {
          return new Response(JSON.stringify({ ok: false, error: { code: "UNAUTHORIZED" } }), {
            status: 401,
            headers: { "content-type": "application/json; charset=utf-8" },
          });
        }
        let body: { capability?: unknown; input?: unknown } = {};
        try {
          body = (await request.json()) as { capability?: unknown; input?: unknown };
        } catch {
          return new Response(JSON.stringify({ ok: false, error: { code: "INVALID_INPUT" } }), {
            status: 400,
            headers: { "content-type": "application/json; charset=utf-8" },
          });
        }
        const capabilityName = typeof body.capability === "string" ? body.capability : "";
        const state = shellRuntime.getState();
        const reply = await shellRuntime.transport.dispatch(
          capabilityName,
          {
            caller: {
              kind: "web-frame",
              viewRole: "local-agent-workbench",
              frameToken: "od-local:workbench",
              docGeneration: 1,
            },
            origin: "od-local://workbench",
            pathname: "/index.html",
            edgePrivilegeHeader: "local-workbench-v1",
            accountId: state.session.activeAccountId,
            workspaceId: null,
            isPrivilegedView: true,
            isMainFrame: true,
            safeMode: state.boot.safeModeActive,
            sessionPhase: state.session.phase,
            rawInput: body.input ?? {},
            monotonicNowMs: Math.round(performance.now()),
          },
          {
            source: shellRuntime.policy.source,
            privilegedDocuments: shellRuntime.policy.privilegedDocuments,
            effectivePolicyDigest: shellRuntime.policy.effectivePolicyDigest,
          },
        );
        return new Response(JSON.stringify(reply), {
          status: 200,
          headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
        });
      }

      if (host === "workbench" && parsed.pathname === "/events" && request.method === "GET") {
        const token = parsed.searchParams.get("token") ?? "";
        if (!constantTimeEquals(token, workbenchToken)) {
          return new Response("Unauthorized", { status: 401 });
        }
        let ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            ctrl = controller;
            sseStreams.add(controller);
            controller.enqueue(encoder.encode(": connected\n\n"));
          },
          cancel() {
            if (ctrl) sseStreams.delete(ctrl);
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-cache",
          },
        });
      }

      if (host === "media") {
        const token = parsed.searchParams.get("token") ?? request.headers.get("x-workbench-token") ?? "";
        if (!constantTimeEquals(token, workbenchToken)) {
          return new Response("Unauthorized", { status: 401 });
        }
        const filePath = safeResolveUnder(mediaDir, parsed.pathname);
        if (!filePath) return new Response("Forbidden", { status: 403 });
        const contentType = MEDIA_MIME_BY_EXT[extname(filePath).toLowerCase()];
        if (!contentType) return new Response("Unsupported media type", { status: 415 });
        try {
          const info = await stat(filePath);
          if (!info.isFile()) return new Response("Not found", { status: 404 });
          const bytes = await readFile(filePath);
          return new Response(bytes, {
            status: 200,
            headers: {
              "content-type": contentType,
              "cache-control": "no-store",
              "x-content-type-options": "nosniff",
            },
          });
        } catch {
          // fail-open: return 404 for missing or deleted media file
          return new Response("Not found", { status: 404 });
        }
      }

      if (host !== "workbench") {
        return new Response("Not found", { status: 404 });
      }

      const reqPath = parsed.pathname === "/" || parsed.pathname === "" ? "/index.html" : parsed.pathname;
      const filePath = safeResolveUnder(distDir, reqPath);
      if (!filePath) return new Response("Forbidden", { status: 403 });

      try {
        const info = await stat(filePath);
        if (!info.isFile()) return new Response("Not found", { status: 404 });
        const bytes = await readFile(filePath);
        const contentType = WORKBENCH_MIME_BY_EXT[extname(filePath).toLowerCase()] ?? "application/octet-stream";
        const headers: Record<string, string> = {
          "content-type": contentType,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        };
        if (contentType.startsWith("text/html")) {
          headers["content-security-policy"] =
            "default-src 'self' od-local://workbench; script-src 'self' od-local://workbench; style-src 'self' 'unsafe-inline' od-local://workbench; img-src 'self' od-local://workbench od-local://media data: blob: https:; media-src 'self' od-local://media data: blob:; font-src 'self' od-local://workbench data:; connect-src 'self' od-local://workbench;";
          const html = bytes
            .toString("utf8")
            .replace("</head>", `<meta name="od-workbench-token" content="${workbenchToken}" /></head>`);
          return new Response(html, { status: 200, headers });
        }
        return new Response(bytes, { status: 200, headers });
      } catch {
        // fail-open: return 404 for missing bundled asset
        return new Response("Not found", { status: 404 });
      }
    });

    return isolated;
  }

  function layoutEntry(entry: WindowWorkbenchViews): void {
    if (entry.win.isDestroyed() || !entry.workbenchView) return;
    const [width, height] = entry.win.getContentSize();
    if (!width || !height) return;
    if (entry.previewView) {
      const leftWidth = Math.max(460, Math.round(width * 0.52));
      const rightWidth = Math.max(320, width - leftWidth);
      entry.workbenchView.setBounds({ x: 0, y: 0, width: leftWidth, height });
      entry.previewView.setBounds({ x: leftWidth, y: 0, width: rightWidth, height });
    } else {
      entry.workbenchView.setBounds({ x: 0, y: 0, width, height });
    }
  }

  function mountLocalViews(entry: WindowWorkbenchViews): void {
    if (entry.win.isDestroyed() || entry.workbenchView || mode !== "local") return;
    if (shellRuntime.getState().boot.safeModeActive) return;
    const isolatedSession = getWorkbenchSession();

    const wb = new WebContentsView({
      webPreferences: {
        session: isolatedSession,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        navigateOnDragDrop: false,
        spellcheck: false,
      },
    });
    wb.webContents.setWindowOpenHandler(({ url }) => {
      if (isAllowedExternalUrl(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    wb.webContents.on("will-navigate", (ev, url) => {
      if (!url.startsWith("od-local://workbench/")) {
        ev.preventDefault();
      }
    });

    entry.workbenchView = wb;
    entry.win.contentView.addChildView(wb);

    const onResize = (): void => layoutEntry(entry);
    entry.resizeListener = onResize;
    entry.win.on("resize", onResize);
    layoutEntry(entry);

    const langParam = entry.zh ? "zh" : "en";
    fireAndLog(wb.webContents.loadURL(`${WORKBENCH_URL}?lang=${langParam}`), "local_agent_load");
  }

  function unmountPreviewView(entry: WindowWorkbenchViews): void {
    if (!entry.previewView) return;
    const pv = entry.previewView;
    entry.previewView = null;
    entry.previewUrl = null;
    if (!entry.win.isDestroyed()) {
      entry.win.contentView.removeChildView(pv);
    }
    if (!pv.webContents.isDestroyed()) {
      pv.webContents.close();
    }
    layoutEntry(entry);
  }

  function unmountLocalViews(entry: WindowWorkbenchViews): void {
    unmountPreviewView(entry);
    if (entry.resizeListener && !entry.win.isDestroyed()) {
      entry.win.off("resize", entry.resizeListener);
    }
    entry.resizeListener = null;
    if (!entry.workbenchView) return;
    const wb = entry.workbenchView;
    entry.workbenchView = null;
    if (!entry.win.isDestroyed()) {
      entry.win.contentView.removeChildView(wb);
    }
    if (!wb.webContents.isDestroyed()) {
      wb.webContents.close();
    }
  }

  async function applyModeSwitch(nextMode: AgentExecutionMode, triggeringWin?: BrowserWindow): Promise<AgentExecutionMode> {
    if (nextMode === "local" && shellRuntime.getState().boot.safeModeActive) {
      return "cloud";
    }
    if (nextMode === mode) {
      if (mode === "local") {
        for (const entry of windows.values()) mountLocalViews(entry);
      }
      return mode;
    }

    const hostWin = triggeringWin ?? focusedWindow ?? [...windows.keys()][0];
    if (nextMode === "cloud" && localRuntime.isTurnActive() && hostWin && !hostWin.isDestroyed()) {
      const entry = windows.get(hostWin);
      const copy = entry?.zh ? localAgentCopy.zh.menu : localAgentCopy.en.menu;
      const { response } = await dialog.showMessageBox(hostWin, {
        type: "question",
        message: copy.confirmAbortTitle,
        detail: copy.confirmAbortDetail,
        buttons: [copy.confirmAbortCancel, copy.confirmAbortOk],
        defaultId: 0,
        cancelId: 0,
      });
      if (response !== 1) return mode;
    }

    mode = await localRuntime.setExecutionMode(nextMode);
    if (mode === "local") {
      await localRuntime.start();
      if (mode === "local") {
        for (const entry of windows.values()) {
          mountLocalViews(entry);
        }
      }
    } else {
      for (const entry of windows.values()) {
        unmountLocalViews(entry);
      }
    }
    return mode;
  }

  async function openStudioPreviewInActiveWindow(url: string): Promise<{ readonly opened: boolean; readonly url: string }> {
    if (!isAllowedPreviewUrl(url)) {
      return { opened: false, url };
    }
    const targetWin = focusedWindow ?? [...windows.keys()][0];
    const entry = targetWin ? windows.get(targetWin) : undefined;
    if (!entry || entry.win.isDestroyed() || mode !== "local") {
      return { opened: false, url };
    }

    if (!entry.previewView) {
      const pv = new WebContentsView({
        webPreferences: {
          session: entry.win.webContents.session,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          navigateOnDragDrop: false,
        },
      });
      pv.webContents.setWindowOpenHandler(({ url: nextUrl }) => {
        if (isAllowedExternalUrl(nextUrl)) void shell.openExternal(nextUrl);
        return { action: "deny" };
      });
      // Enforce Studio origin boundary on authenticated shared-session preview navigations & redirects.
      const guardNavigation = (ev: Electron.Event, nextUrl: string): void => {
        if (isAllowedPreviewUrl(nextUrl)) return;
        ev.preventDefault();
        if (isAllowedExternalUrl(nextUrl)) {
          void shell.openExternal(nextUrl);
        }
      };
      pv.webContents.on("will-navigate", guardNavigation);
      pv.webContents.on("will-redirect", guardNavigation);
      entry.previewView = pv;
      entry.win.contentView.addChildView(pv);
    }
    entry.previewUrl = url;
    layoutEntry(entry);
    fireAndLog(entry.previewView.webContents.loadURL(url), "local_agent_preview_load");
    return { opened: true, url };
  }

  async function closeStudioPreviewInActiveWindow(): Promise<{ readonly closed: boolean }> {
    const targetWin = focusedWindow ?? [...windows.keys()][0];
    const entry = targetWin ? windows.get(targetWin) : undefined;
    if (!entry) return { closed: false };
    unmountPreviewView(entry);
    return { closed: true };
  }

  registerLocalAgentCapabilities(shellRuntime.transport, localRuntime, {
    requestModeSwitch: (next) => applyModeSwitch(next),
    openStudioPreview: (url) => openStudioPreviewInActiveWindow(url),
    closeStudioPreview: () => closeStudioPreviewInActiveWindow(),
    openExternalUrl: async (url) => {
      if (!isAllowedExternalUrl(url)) return { opened: false };
      await shell.openExternal(url);
      return { opened: true };
    },
  });

  shellRuntime.appScope.addCleanup(() => {
    void dispose();
  });

  async function dispose(): Promise<void> {
    unsubscribeEvents();
    for (const ctrl of sseStreams) {
      try {
        ctrl.close();
      } catch {
        // fail-open: stream already closed
      }
    }
    sseStreams.clear();
    for (const entry of windows.values()) {
      unmountLocalViews(entry);
    }
    windows.clear();
    await localRuntime.dispose();
  }

  return {
    runtime: localRuntime,
    getMode: () => mode,
    attachWindow(win: BrowserWindow, zh: boolean): MenuItemConstructorOptions {
      const entry: WindowWorkbenchViews = {
        win,
        zh,
        workbenchView: null,
        previewView: null,
        previewUrl: null,
        resizeListener: null,
      };
      windows.set(win, entry);
      if (!focusedWindow) focusedWindow = win;

      win.on("focus", () => {
        focusedWindow = win;
      });
      win.once("closed", () => {
        unmountLocalViews(entry);
        windows.delete(win);
        if (focusedWindow === win) {
          focusedWindow = [...windows.keys()][0] ?? null;
        }
      });

      if (mode === "local" && !shellRuntime.getState().boot.safeModeActive) {
        fireAndLog(
          localRuntime.start().then(() => {
            if (mode === "local" && !win.isDestroyed()) {
              mountLocalViews(entry);
            }
          }),
          "local_agent_auto_mount",
        );
      }

      const menuCopy = zh ? localAgentCopy.zh.menu : localAgentCopy.en.menu;
      return {
        id: "local-agent-mode-toggle",
        type: "checkbox",
        label: menuCopy.label,
        accelerator: "CmdOrCtrl+Shift+L",
        checked: mode === "local",
        enabled: !shellRuntime.getState().boot.safeModeActive,
        click: (item) => {
          // Derive target from authoritative `mode` so accelerator works even when menu checkbox state is stale.
          const target: AgentExecutionMode = mode === "local" ? "cloud" : "local";
          fireAndLog(
            applyModeSwitch(target, win).then((resultingMode) => {
              item.checked = resultingMode === "local";
            }),
            "local_agent_mode_toggle",
          );
        },
      };
    },
    notifySessionChanged(): void {
      const session = shellRuntime.getState().session;
      const phase =
        session.phase === "SignedOut" ||
        session.phase === "Hydrating" ||
        session.phase === "Active" ||
        session.phase === "Draining"
          ? session.phase
          : "Active";
      fireAndLog(
        localRuntime.handleAccountSessionChange({
          nextAccountId: session.activeAccountId,
          nextSessionPhase: phase,
        }).then((changed) => {
          if (!changed) return;
          // Clear cross-account preview pane and reload workbench view to re-bootstrap under the new account.
          for (const entry of windows.values()) {
            unmountPreviewView(entry);
            if (entry.workbenchView && !entry.workbenchView.webContents.isDestroyed()) {
              const langParam = entry.zh ? "zh" : "en";
              fireAndLog(
                entry.workbenchView.webContents.loadURL(`${WORKBENCH_URL}?lang=${langParam}`),
                "local_agent_account_reload",
              );
            }
          }
        }),
        "local_agent_session_change",
      );
    },
    dispose,
  };
}
