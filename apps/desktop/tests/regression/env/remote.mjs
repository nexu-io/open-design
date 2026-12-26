// Deterministic monitor transitions, including a minimized RDP reconnect.
// Keep the real window state writer and read the result back in a fresh attachment.
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const screen = new EventEmitter();
globalThis.remoteDisplay = { app: new EventEmitter(), screen, powerMonitor: new EventEmitter() };
const hook = registerHooks({ resolve(name, context, next) {
  return name === "electron" ? { shortCircuit: true,
    url: "data:text/javascript,export const {app,screen,powerMonitor}=globalThis.remoteDisplay" } : next(name, context);
} });
const { createWindowState } = await import("../../../dist/window-state.js");
hook.deregister();
delete globalThis.remoteDisplay;

export function register(add) {
  for (const mode of ["rdp", "rdp-minimized", "dpi-change"]) {
    add(mode, "native", { display: mode }, "Title bar remains reachable after display change and restart", () => {
      const root = mkdtempSync(join(tmpdir(), "od-display-"));
      try {
        let workArea = { x: 1920, y: 0, width: 2560, height: 1440 };
        screen.getPrimaryDisplay = () => ({ workArea });
        screen.getAllDisplays = () => [{ workArea }];
        let minimized = false;
        function attach() {
          const win = Object.assign(new EventEmitter(), {
            setBounds(value) { this.frame = value; }, getBounds() { return this.frame; },
            isFullScreen: () => false, isDestroyed: () => false,
            isMaximized: () => false, isMinimized: () => minimized,
          });
          createWindowState(root)(win);
          return win;
        }
        function visible(win) {
          const { x, y, width, height } = win.getBounds();
          return width >= 480 && height >= 480 && x >= workArea.x && y >= workArea.y &&
            x + width <= workArea.x + workArea.width && y + height <= workArea.y + workArea.height;
        }
        const win = attach();
        minimized = mode === "rdp-minimized";
        workArea = { x: mode === "dpi-change" ? 1920 : 0, y: 0, width: 960, height: 520 };
        screen.emit(mode === "dpi-change" ? "display-metrics-changed" : "display-removed");
        if (minimized) { minimized = false; win.emit("restore"); }
        win.emit("close");
        win.emit("closed");
        const reopened = attach();
        reopened.emit("closed");
        if (!visible(win) || !visible(reopened)) return "Window is off screen or exceeds remote desktop";
      } finally { rmSync(root, { recursive: true, force: true, maxRetries: 3 }); }
    });
  }
}

// Check what the installer requests before a runner with admin rights can
// accidentally mask a dependency on elevation or on the default drive.
export function installerContract(add) {
  const source = file => readFileSync(new URL("../../../../../packaging/rehearsal/" + file, import.meta.url), "utf8");
  const setup = source("beta.nsi");
  const registration = source("registration.ps1");
  add("per-user", "install", { targetOS: "win32", check: "manifest" },
    "Setup requests user privileges and registers uninstall in the current user's hive", () => {
      if (!/^RequestExecutionLevel user\s*$/m.test(setup) || !registration.includes('$key = "HKCU:\\Software\\') ||
          /\b(?:RunAs|Start-Process\s+.*-Verb\s+RunAs)\b/i.test(registration))
        return "Per-user installation contract lost";
    });
  add("drive", "install", { targetOS: "win32", check: "known-folders" },
    "Installer, shortcut destination and PowerShell lookup use the selected system folders", () => {
      if (!setup.includes("$WINDIR\\Sysnative\\") || !setup.includes("$LOCALAPPDATA\\Programs") ||
          !registration.includes("GetFolderPath('LocalApplicationData')") || !registration.includes("GetFolderPath($folder)") ||
          /\bC:\\/i.test(setup + registration + source("setup-files.ps1") + source("transaction.ps1")))
        return "Installer assumes a fixed drive or profile location";
    });
}
