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
  const runtime = bootstrapDesktopShell(root);
  app.setAppUserModelId(runtime.manifest.appId);
  if (runtime.policy.disableHardwareAcceleration) app.disableHardwareAcceleration();
  fireAndLog(app.whenReady().then(() => {
    const profile = session.fromPartition("persist:studio-v1");
    profile.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
    profile.setPermissionCheckHandler(() => false);
    const win = new BrowserWindow({
      width: 1200, height: 800, title: runtime.manifest.productName,
      webPreferences: {
        session: profile, sandbox: true, contextIsolation: true, nodeIntegration: false,
        navigateOnDragDrop: false,
      },
    });
    const zh = app.getLocale().startsWith("zh");
    const login = installMenu(win, zh);
    const open = attachStudio(win, zh, login);
    attachQuit(win, runtime, attachDownloads(win, runtime.manifest.storageOrigins));
    open();
  }).catch(() => app.exit(1)), "startup");
}
