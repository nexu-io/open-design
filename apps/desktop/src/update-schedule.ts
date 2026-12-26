import * as electron from "electron";
import { options } from "./native-options.js";

type Check = (retry: () => void) => Promise<void>;
let scheduleOwner: { run(): void; stop(): void } | undefined;
const windows = new Map<Electron.BrowserWindow, Check>();

// One deadline for the shell. A resume replaces the old periodic deadline,
// including a timer that would otherwise fire immediately after a long sleep.
export function scheduleUpdates(win: Electron.BrowserWindow, check: Check, startup: boolean): void {
  windows.set(win, check);
  win.once("closed", () => {
    windows.delete(win);
    if (!windows.size) scheduleOwner?.stop();
  });
  if (scheduleOwner) {
    // A sibling may register while startup is acknowledging an installation.
    if (startup) scheduleOwner.run();
    return;
  }
  const power = electron.powerMonitor;
  let timer: NodeJS.Timeout | undefined;
  let disposed = false;
  let asleep = false;
  let checking = false;
  let failures = 0;
  // Online is a hint. A network interface can wake up before DNS or a
  // corporate tunnel. Bound retries even if Chromium never reports offline.
  const backoff = [30000, 120000, 600000];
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
    let disconnected = false;
    const owner = windows.values().next().value!;
    void owner(() => { disconnected = true; }).catch(() => {
      console.warn("Automatic update check unavailable");
    }).finally(() => {
      checking = false;
      if (!disconnected) failures = 0;
      else if (failures < backoff.length) schedule(backoff[failures++]);
    });
  }
  function suspend(): void { asleep = true; clearTimeout(timer); }
  function resume(): void { asleep = false; failures = 0; schedule(30000); }
  power.on("suspend", suspend);
  power.on("resume", resume);
  function stop(): void {
    scheduleOwner = undefined;
    disposed = true;
    clearTimeout(timer);
    power.off("suspend", suspend);
    power.off("resume", resume);
  }
  scheduleOwner = { run, stop };
  if (startup) run();
  else schedule();
}
