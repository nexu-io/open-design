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
  const fix = error instanceof JsonStorageError ? startupRepair(root, error) : undefined;
  const reason = issue === "open" ? await checkDestination(root, 1) ?? issue : issue;
  const fatal = issue === "future" || issue === "corrupt" || issue === "database";
  const quit = text.startupButtons[1]!;
  const buttons = fix ? [text.repairButtons[fix.reason], quit] : fatal ? [quit] : text.startupButtons;
  const choice = dialog.showMessageBoxSync({
    type: "error", message: text.startup, detail: text.startupReason[fix?.reason ?? reason],
    buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true,
  });
  if (choice !== 0 || !fix) return choice === 0 && !fatal;
  try { fix.repair(); return true; }
  catch (failure) {
    const next = startupIssue(failure);
    if (next && next !== "corrupt") return retryStartup(failure, root);
    dialog.showMessageBoxSync({ type: "error", message: text.startup, detail: text.startupReason.open });
    return false;
  }
}

// Profile setup and SQLite can fail before dialogs are available. Restart
// cleanly so neither the instance lock nor a partial shell is reused.
export function startDesktop(start: () => void): void {
  // A fully covered Windows window can miss its first frame even after activation.
  if (process.platform === "win32") {
    const feature = "CalculateNativeWinOcclusion";
    const disabled = app.commandLine.getSwitchValue("disable-features");
    if (!disabled.split(",").includes(feature)) {
      app.commandLine.removeSwitch("disable-features");
      app.commandLine.appendSwitch("disable-features", disabled ? disabled + "," + feature : feature);
    }
  }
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
