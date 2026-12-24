import { app, BrowserWindow, session } from "electron";
import { join } from "node:path";
import { bootstrapDesktopShell } from "./main.js";

const studio = "https://open-design.ai/studio/";
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(start);
}

function start(): void {
  const runtime = bootstrapDesktopShell(join(app.getPath("userData"), "unified-v1"));
  const profile = session.fromPartition("persist:studio-v1");
  profile.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  profile.setPermissionCheckHandler(() => false);
  const window = new BrowserWindow({
    width: 1200, height: 800, title: runtime.manifest.productName,
    webPreferences: {
      session: profile, sandbox: true, contextIsolation: true, nodeIntegration: false,
      navigateOnDragDrop: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  app.on("second-instance", () => {
    if (window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.once("will-quit", () => {
    profile.flushStorageData();
    runtime.shutdown();
  });
  void window.loadURL(studio).catch(() => {
    if (!window.isDestroyed()) void window.loadURL("data:text/html,<h1>Studio is unavailable</h1>");
  });
}
