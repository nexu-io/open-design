import copy from "./storage-copy.json" with { type: "json" };
import { checkDestination } from "./storage-check.js";
import { IncompatibleSqliteSchemaError, SqliteRecoveryRequiredError, JsonStorageError, startupRepair } from "@open-design/desktop-adapters";
import { dirname } from "node:path";
import { app, dialog } from "electron";
import { useChinese as chinese } from "./native-options.js";
import { startupFailure } from "@open-design/desktop-core";

function startupIssue(error: unknown) {
  if (error instanceof IncompatibleSqliteSchemaError) return "future";
  if (error instanceof SqliteRecoveryRequiredError) return "database";
  if (error instanceof JsonStorageError) return error.kind;
  return startupFailure(error);
}

export function notifyDatabaseRecovery(): void {
  const text = chinese() ? copy.zh : copy.en;
  dialog.showMessageBoxSync({ type: "warning", message: text.rebuilt, detail: text.backup });
}

export async function retryStartup(error: unknown, root: string): Promise<boolean> {
  const issue = startupIssue(error);
  if (!issue) return false;
  const text = chinese() ? copy.zh : copy.en;
  if (issue === "future" || issue === "corrupt" || issue === "database") {
    const repairable = error instanceof JsonStorageError ? startupRepair(root, error) : undefined;
    const choice = dialog.showMessageBoxSync({
      type: "error", message: text.startup,
      detail: repairable ? text[repairable.reason] : text[issue],
      buttons: repairable ? [text.repairButtons[repairable.reason], text.startupButtons[1]!] : [text.startupButtons[1]!],
      defaultId: 0, cancelId: repairable ? 1 : 0, noLink: true,
    });
    if (!repairable || choice !== 0) return false;
    try { repairable.repair(); return true; }
    catch (failure) {
      if (startupIssue(failure) && startupIssue(failure) !== "corrupt") {
        return retryStartup(failure, root);
      }
      dialog.showMessageBoxSync({ type: "error", message: text.startup, detail: text.startupReason.open });
      return false;
    }
  }
  const reason = issue === "open" ? await checkDestination(root, 1) ?? "open" : issue;
  return dialog.showMessageBoxSync({
    type: "error", message: text.startup,
    detail: text.startupReason[reason], defaultId: 0, cancelId: 1, noLink: true,
    buttons: text.startupButtons,
  }) === 0;
}

// Profile setup and SQLite can fail before dialogs are available. Restart
// cleanly so neither the instance lock nor a partial shell is reused.
export function startDesktop(start: () => void): void {
  try { start(); }
  catch (error) {
    if (!startupIssue(error)) throw error;
    void app.whenReady().then(async () => {
      try {
        if (await retryStartup(error, dirname(app.getPath("userData")))) {
          app.relaunch(app.isPackaged ? { args: [] } : {});
        }
      } finally { app.exit(1); }
    });
  }
}
