import * as electron from "electron";
import { options } from "./native-options.js";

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
    if (checking || !options().automaticUpdates) return schedule();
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
