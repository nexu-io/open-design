import { nativeProgress } from "./job-feedback.js";
import { useChinese } from "./native-options.js";
import { app, Notification, powerSaveBlocker, shell, type BrowserWindow } from "electron";
import { access } from "node:fs/promises";
import { basename, isAbsolute } from "node:path";
import { downloadNotificationsEnabled } from "./preferences.js";

type Outcome = { state: "completed"; path: string } | { state: "failed" | "cancelled" };
interface Transfer {
  progress(received: number, total: number): void;
  finish(outcome: Outcome): void;
}

export function attachDownloadFeedback(win: BrowserWindow, progress: ReturnType<typeof nativeProgress> = nativeProgress(win)): { readonly generation: number; start(owner: number): Transfer; retireNotices(): void; reset(): void } {
  const active = new Set<{ received: number; total: number }>();
  let blocker: number | undefined;
  const notes = new Set<Notification>();

  function update(): void {
    try { refresh(); } catch { /* Native feedback must not interrupt a transfer. */ }
  }

  function refresh(): void {
    if (!active.size && blocker !== undefined) {
      try {
        powerSaveBlocker.stop(blocker);
        blocker = undefined;
      } catch { /* Retain the handle for another stop attempt on reset. */ }
    }
    if (win.isDestroyed()) return;
    let received = 0, total = 0;
    for (const entry of active) {
      if (!(entry.total > 0)) {
        progress.downloads(2);
        return;
      }
      received += entry.received;
      total += entry.total;
    }
    progress.downloads(total ? Math.min(1, received / total) : -1);
  }

  function complete(path: string): void {
    if (!isAbsolute(path) || win.isDestroyed() || win.isFocused() || !downloadNotificationsEnabled()) return;
    app.dock?.bounce("informational");
    if (!Notification.isSupported()) return;
    const note = new Notification({
      title: useChinese() ? "下载完成" : "Download complete",
      body: basename(path).replace(/[\p{Bidi_Control}\p{Cc}]/gu, "_"),
    });
    const forget = (): void => { notes.delete(note); };
    note.once("close", event => {
      // A timed-out Windows banner can still be clicked or cleared in Action Center.
      if (event?.reason !== "timedOut") forget();
    });
    note.once("failed", forget);
    note.once("click", () => {
      if (!notes.delete(note) || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      if (process.platform === "darwin") app.focus({ steal: true });
      const owner = generation;
      void access(path).then(() => {
        if (owner === generation && !win.isDestroyed()) shell.showItemInFolder(path);
      }).catch(() => {});
    });
    notes.add(note);
    try { note.show(); } catch { forget(); }
  }

  let generation = 0;
  function start(owner: number): Transfer {
    const entry = { received: 0, total: 0 };
    if (!win.isDestroyed()) {
      active.add(entry);
      try { blocker ??= powerSaveBlocker.start("prevent-app-suspension"); } catch { /* Unavailable on this host. */ }
      update();
    }
    return {
      progress(received, total) {
        if (!active.has(entry)) return;
        entry.total = Number.isSafeInteger(total) && total > 0 ? total : 0;
        entry.received = Number.isFinite(received) ? Math.max(0, Math.min(received, entry.total)) : 0;
        update();
      },
      finish(outcome) {
        if (!active.delete(entry)) return;
        update();
        if (owner === generation && outcome.state === "completed") {
          try { complete(outcome.path); } catch { /* Native feedback is optional. */ }
        }
      },
    };
  }

  function retireNotices(): void {
    generation++;
    for (const note of notes) {
      notes.delete(note);
      try { note.close(); } catch { /* Already dismissed by the OS. */ }
    }
  }

  function reset(): void {
    retireNotices();
    if (!active.size && blocker === undefined) return;
    active.clear();
    update();
  }
  return { get generation() { return generation; }, start, retireNotices, reset };
}
