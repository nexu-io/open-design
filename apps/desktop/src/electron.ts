import { attachDownloads } from "./downloads.js";
import { attachQuit } from "./quit.js";
import { app, BrowserWindow, session } from "electron";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { fireAndLog, sanitizeProcessArgv } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell, loadDistributionManifest } from "./main.js";
import { attachStudio, isAuthReturn } from "./studio.js";

const { protocols, appId } = loadDistributionManifest();
const root = join(app.getPath("appData"), appId, "v1");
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
  let onReturn: (() => void) | undefined;
  let pending = args.deepLinks.some(url => isAuthReturn(url, protocols));
  app.on("open-url", (event, url) => {
    event.preventDefault();
    if (!isAuthReturn(url, protocols)) return;
    if (onReturn) onReturn();
    else pending = true;
  });
  app.on("second-instance", (_, argv) => {
    const next = sanitizeProcessArgv(argv, protocols);
    if (next.rejectedFlags.length) return;
    if (next.deepLinks.some(url => isAuthReturn(url, protocols))) {
      if (onReturn) onReturn();
      else pending = true;
    } else BrowserWindow.getAllWindows()[0]?.focus();
  });
  const runtime = bootstrapDesktopShell(root);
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
    const open = attachStudio(win, app.getLocale().startsWith("zh"));
    onReturn = () => {
      if (win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.focus();
      open(true);
    };
    attachQuit(win, runtime, attachDownloads(win, runtime.manifest.storageOrigins));
    open();
    if (pending) onReturn();
  }).catch(() => app.exit(1)), "startup");
}
