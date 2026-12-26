import type { BrowserWindow, PowerMonitor } from "electron";

// Only signal an already admitted document. No job IDs or submit/retry path.
export function attachJobReturn(win: BrowserWindow, power: PowerMonitor, signal: () => void): () => void {
  let locked = false;
  let away = !win.isFocused();
  let timer: NodeJS.Timeout | undefined;
  function blur(): void {
    away = true;
    clearTimeout(timer);
  }
  function lock(): void { locked = true; blur(); }
  function focus(): void {
    if (!away || locked) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (locked || win.isDestroyed() || !win.isFocused()) return;
      away = false;
      signal();
    }, 300);
  }
  function resume(): void { away = true; focus(); }
  function unlock(): void { locked = false; resume(); }
  win.on("focus", focus);
  win.on("blur", blur);
  power.on("lock-screen", lock);
  power.on("unlock-screen", unlock);
  power.on("resume", resume);
  return () => {
    clearTimeout(timer);
    win.off("focus", focus);
    win.off("blur", blur);
    power.off("lock-screen", lock);
    power.off("unlock-screen", unlock);
    power.off("resume", resume);
  };
}
