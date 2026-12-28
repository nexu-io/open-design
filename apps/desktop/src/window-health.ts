import { processFault } from "@open-design/desktop-core";
import type { App, BrowserWindow } from "electron";
import type { HealthReports } from "@open-design/desktop-adapters";

// Create once per process, and attach only to account windows. Login, offline
// and other child renderers still have independent diagnostic fault codes.
export function trackMainWindows(reports?: HealthReports): (win: BrowserWindow) => HealthReports | undefined {
  let first = reports;
  return win => {
    const launch = first;
    first = undefined;
    if (launch) win.once("show", () => launch.record("shown"));
    if (reports) win.webContents.on("render-process-gone", (_, { reason }) => {
      if (reason === "crashed" || reason === "oom") reports.record("window-crash");
      else if (reason === "launch-failed") launch?.record("failed");
    });
    return launch;
  };
}

export function attachReportEvents(app: App, reports: HealthReports): void {
  process.once("uncaughtExceptionMonitor", error => reports.record("main.crashed", error));
  app.on("render-process-gone", (_, _view, details) => reports.record(processFault("renderer", details.reason)));
}
