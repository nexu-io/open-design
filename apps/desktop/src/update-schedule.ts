import * as electron from "electron";
import { SafeJsonFile } from "@open-design/desktop-adapters";
import { join } from "node:path";
import { z } from "zod";

function setting() {
  return new SafeJsonFile({
    filePath: join(electron.app.getPath("userData"), "..", "automatic-updates.json"),
    schema: z.boolean(), currentReaderVersion: 1, currentWriterVersion: 1, lockTimeoutMs: 500,
  });
}

export function automaticChecksEnabled(): boolean {
  try { return setting().read()?.data ?? true; }
  catch { return false; }
}

export function automaticChecksItem(win: Electron.BrowserWindow, zh: boolean): Electron.MenuItemConstructorOptions {
  return {
    type: "checkbox", label: zh ? "自动检查更新" : "Automatically check for updates", checked: automaticChecksEnabled(),
    click(item) {
      if (win.isDestroyed() || !win.isEnabled()) { item.checked = automaticChecksEnabled(); return; }
      try { setting().write(item.checked); }
      catch {
        item.checked = automaticChecksEnabled();
        electron.dialog.showErrorBox("OpenDesign", zh ? "无法保存自动更新选项。" : "Could not save automatic update settings.");
      }
    },
  };
}

// One deadline per account window. A resume replaces the old periodic deadline,
// including a timer that would otherwise fire immediately after a long sleep.
export function scheduleUpdates(win: Electron.BrowserWindow, check: () => Promise<void>, startup: boolean): void {
  const power = electron.powerMonitor;
  let timer: NodeJS.Timeout | undefined;
  let disposed = false;
  let asleep = false;
  let checking = false;
  function schedule(ms = (225 + Math.random() * 30) * 60000): void {
    clearTimeout(timer);
    if (!disposed && !asleep) timer = setTimeout(run, ms);
  }
  function run(): void {
    if (disposed || asleep) return;
    if (checking || !automaticChecksEnabled()) return schedule();
    if (!electron.net.isOnline()) return schedule(30000);
    checking = true;
    schedule();
    void check().finally(() => { checking = false; });
  }
  function suspend(): void { asleep = true; clearTimeout(timer); }
  function resume(): void { asleep = false; schedule(30000); }
  power.on("suspend", suspend);
  power.on("resume", resume);
  win.once("closed", () => {
    disposed = true;
    clearTimeout(timer);
    power.off("suspend", suspend);
    power.off("resume", resume);
  });
  if (startup) run();
  else schedule();
}
