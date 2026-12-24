import { app, Notification, powerSaveBlocker, shell, type BrowserWindow } from "electron";
import { existsSync } from "node:fs";
import { basename } from "node:path";

type Outcome = { state: "completed"; path: string } | { state: "failed" | "cancelled" };
interface Transfer {
  progress(received: number, total: number): void;
  finish(outcome: Outcome): void;
}

export function attachDownloadFeedback(win: BrowserWindow): { start(): Transfer; dispose(): void } {
  const active = new Set<{ received: number; total: number }>();
  let blocker: number | undefined;
  let disposed = false;

  function update(): void {
    try { refresh(); } catch { /* Native feedback must not interrupt a transfer. */ }
  }

  function refresh(): void {
    if (!active.size && blocker !== undefined) {
      powerSaveBlocker.stop(blocker);
      blocker = undefined;
    }
    if (win.isDestroyed()) return;
    let received = 0, total = 0;
    for (const entry of active) {
      if (!(entry.total > 0)) {
        win.setProgressBar(2, { mode: "indeterminate" });
        return;
      }
      received += entry.received;
      total += entry.total;
    }
    win.setProgressBar(total ? Math.min(1, received / total) : -1);
  }

  function complete(path: string): void {
    if (win.isDestroyed()) return;
    app.dock?.bounce("informational");
    if (!path || win.isFocused() || !Notification.isSupported()) return;
    const note = new Notification({
      title: app.getLocale().startsWith("zh") ? "下载完成" : "Download complete",
      body: basename(path),
    });
    note.once("click", () => {
      if (disposed || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      try { if (existsSync(path)) shell.showItemInFolder(path); } catch { /* File moved or removed. */ }
    });
    note.show();
  }

  function start(): Transfer {
    const entry = { received: 0, total: 0 };
    if (!disposed) {
      active.add(entry);
      try { blocker ??= powerSaveBlocker.start("prevent-app-suspension"); } catch { /* Unavailable on this host. */ }
      update();
    }
    return {
      progress(received, total) {
        if (!active.has(entry)) return;
        entry.received = received;
        entry.total = total;
        update();
      },
      finish(outcome) {
        if (!active.delete(entry)) return;
        update();
        if (outcome.state === "completed") {
          try { complete(outcome.path); } catch { /* Native feedback is optional. */ }
        }
      },
    };
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    if (!active.size) return;
    active.clear();
    update();
  }
  win.once("closed", dispose);
  return { start, dispose };
}
