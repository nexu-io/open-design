import { app, dialog } from "electron";
import { useChinese } from "./native-options.js";
import { storageFailure, storageMessage } from "./storage-errors.js";

export function retryStartup(error: unknown): boolean {
  const reason = storageFailure(error);
  if (!reason) return false;
  const zh = useChinese();
  return dialog.showMessageBoxSync({
    type: "error", message: zh ? "OpenDesign 无法启动" : "OpenDesign could not start",
    detail: storageMessage(reason, zh, true), defaultId: 0, cancelId: 1, noLink: true,
    buttons: zh ? ["重试", "退出"] : ["Retry", "Quit"],
  }) === 0;
}

// Profile setup and SQLite can fail before dialogs are available. Restart
// cleanly so neither the instance lock nor a partial shell is reused.
export function startDesktop(start: () => void): void {
  try { start(); }
  catch (error) {
    if (!storageFailure(error)) throw error;
    void app.whenReady().then(() => {
      try { if (retryStartup(error)) app.relaunch(app.isPackaged ? { args: [] } : {}); }
      finally { app.exit(1); }
    });
  }
}
