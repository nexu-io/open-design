import { appId, internalName, displayName } from "./next-identity.js";
import { attachLinks } from "./deep-links.js";
import { armStartup } from "./startup.js";
import { supportMenu } from "./support-menu.js";
import { attachDownloads } from "./downloads.js";
import { attachQuit } from "./quit.js";
import { app, BrowserWindow, session } from "electron";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { fireAndLog, sanitizeProcessArgv } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell, loadDistributionManifest } from "./main.js";
import { installMenu } from "./menu.js";
import { attachStudio } from "./studio.js";

const { protocols } = loadDistributionManifest();
const root = join(app.getPath("userData"), "unified-v1");
const profileDir = join(root, "profile");
mkdirSync(profileDir, { recursive: true });
app.setPath("userData", profileDir);
if (app.isReady()) throw Error("Session setup ran after ready");
app.setPath("sessionData", profileDir);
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
  const runtime = bootstrapDesktopShell(root, undefined, { startup, route: links.route });
  app.once("quit", (_, code) => {
    if (code === 0 && !runtime.getState().boot.guiReady) startup.clear();
  });
  const safeMode = runtime.getState().boot.safeModeActive;
  app.setAppUserModelId(testBuild ? appId : runtime.manifest.appId);
  if (safeMode || runtime.policy.disableHardwareAcceleration) app.disableHardwareAcceleration();
  fireAndLog(app.whenReady().then(() => {
    const profile = session.fromPartition("persist:studio-v1");
    profile.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
    profile.setPermissionCheckHandler(() => false);
    const win = new BrowserWindow({
      width: 1200, height: 800, title: testBuild ? displayName : runtime.manifest.productName,
      webPreferences: {
        session: profile, sandbox: true, contextIsolation: true, nodeIntegration: false,
        navigateOnDragDrop: false,
      },
    });
    const zh = app.getLocale().startsWith("zh");
    const login = installMenu(win, zh, supportMenu(win, zh, runtime));
    const open = attachStudio(win, zh, login, safeMode);
    attachQuit(win, runtime, attachDownloads(win, runtime.manifest.storageOrigins));
    win.once("ready-to-show", () => {
      runtime.dispatch({ type: "BOOT_GUI_HEALTHY", headless: false, monotonicNowMs: Math.round(performance.now()) });
    });
    open();
    links.bind(runtime, win, zh);
  }).catch(() => app.exit(1)), "startup");
}
