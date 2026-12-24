import { hardwareAccelerationEnabled, preferencesMenu } from "./preferences.js";
import { openAccountWindows } from "./account-windows.js";
import { appId, internalName, displayName } from "./next-identity.js";
import { attachLinks } from "./deep-links.js";
import { armStartup } from "./startup.js";
import { supportMenu } from "./support-menu.js";
import { attachLocalAgents } from "./local-agents.js";
import { app, BrowserWindow } from "electron";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { fireAndLog, sanitizeProcessArgv } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell, loadDistributionManifest } from "./main.js";
import { installMenu } from "./menu.js";
import { attachWindowChrome, windowChromeOptions } from "./window-chrome.js";
import { attachStudio, installStudioPermissions } from "./studio.js";
import { attachContextMenu, configureSpelling } from "./context-menu.js";
import { createWindowState } from "./window-state.js";

const { protocols } = loadDistributionManifest();
const root = join(app.getPath("userData"), "unified-v1");
const profileDir = join(root, "profile");
mkdirSync(profileDir, { recursive: true });
app.setPath("userData", profileDir);
if (app.isReady()) throw Error("Session setup ran after ready");
app.setPath("sessionData", profileDir);
configureSpelling();
const args = sanitizeProcessArgv(process.argv, protocols);
if (app.isPackaged && args.rejectedFlags.length) {
  app.exit(1);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  const testBuild = app.name === internalName;
  const links = attachLinks(args.deepLinks, testBuild);
  const startup = armStartup(root, app.getVersion());
  const attachWindowState = createWindowState(root);
  const runtime = bootstrapDesktopShell(root, undefined, { startup, route: links.route });
  // Multiple failed child processes still represent a single failed launch.
  let crashedBeforeGui = false;
  function recordStartupCrash(): void {
    if (crashedBeforeGui || runtime.getState().boot.guiReady) return;
    crashedBeforeGui = true;
    runtime.dispatch({ type: "BOOT_CRASH_BEFORE_GUI", monotonicNowMs: Math.round(performance.now()) });
  }
  app.on("child-process-gone", (_, details) => {
    if (details.type === "GPU" && details.reason !== "clean-exit") recordStartupCrash();
  });
  app.once("quit", (_, code) => {
    if (code === 0 && !crashedBeforeGui && !runtime.getState().boot.guiReady) startup.restore();
  });
  const safeMode = runtime.getState().boot.safeModeActive;
  app.setAppUserModelId(testBuild ? appId : runtime.manifest.appId);
  const forcedOff = safeMode || runtime.policy.disableHardwareAcceleration;
  if (forcedOff || !hardwareAccelerationEnabled()) app.disableHardwareAcceleration();
  fireAndLog(app.whenReady().then(() => openAccountWindows(root, runtime, (profile, login, ready) => {
    const win = new BrowserWindow({
      minWidth: 480, minHeight: 480,
      ...windowChromeOptions(process.platform),
      show: false, width: 1200, height: 800, title: testBuild ? displayName : runtime.manifest.productName,
      webPreferences: {
        session: profile, sandbox: true, contextIsolation: true, nodeIntegration: false,
        navigateOnDragDrop: false, spellcheck: process.platform === "darwin",
      },
    });
    installStudioPermissions(win.webContents);
    attachWindowState(win);
    attachWindowChrome(win, process.platform);
    win.webContents.on("render-process-gone", (_, details) => {
      if (details.reason !== "clean-exit") recordStartupCrash();
    });
    const zh = app.getLocale().startsWith("zh");
    attachContextMenu(win, zh, runtime.manifest.storageOrigins);
    installMenu(win, login, zh, [...supportMenu(win, zh, runtime), ...attachLocalAgents(win, zh, runtime)],
      ready, [preferencesMenu(win, zh, forcedOff)]);
    const open = attachStudio(win, zh, login, safeMode);
    win.once("ready-to-show", () => {
      // A recovery page can paint after the original renderer has crashed.
      if (crashedBeforeGui) return;
      runtime.dispatch({ type: "BOOT_GUI_HEALTHY", headless: false, monotonicNowMs: Math.round(performance.now()) });
    });
    links.bind(runtime, win, zh);
    return { win, open };
  })).catch(() => app.exit(1)), "startup");
}
