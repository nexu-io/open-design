import copy from "./storage-copy.json" with { type: "json" };
import { checkDestination } from "./storage-check.js";
import { dirname } from "node:path";
import { app, dialog } from "electron";
import { useChinese as chinese } from "./native-options.js";
import { storageFailure } from "./storage-errors.js";

function cannotOpen(error: unknown): boolean {
  const e = error as { code?: string; errcode?: number } | null;
  return e?.code === "ERR_SQLITE_ERROR" && ((e.errcode ?? 0) & 255) === 14;
}

export async function retryStartup(error: unknown, root: string): Promise<boolean> {
  const reason = storageFailure(error) ?? (cannotOpen(error) ? await checkDestination(root, 1) : undefined);
  if (!reason && !cannotOpen(error)) return false;
  const text = chinese() ? copy.zh : copy.en;
  return dialog.showMessageBoxSync({
    type: "error", message: text.startup,
    detail: text.startupReason[reason ?? "open"], defaultId: 0, cancelId: 1, noLink: true,
    buttons: text.startupButtons,
  }) === 0;
}

// Profile setup and SQLite can fail before dialogs are available. Restart
// cleanly so neither the instance lock nor a partial shell is reused.
export function startDesktop(start: () => void): void {
  try { start(); }
  catch (error) {
    if (!storageFailure(error) && !cannotOpen(error)) throw error;
    void app.whenReady().then(async () => {
      try {
        if (await retryStartup(error, dirname(app.getPath("userData")))) {
          app.relaunch(app.isPackaged ? { args: [] } : {});
        }
      } finally { app.exit(1); }
    });
  }
}
