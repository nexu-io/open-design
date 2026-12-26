import { projectsFor } from "./project-windows.js";
import * as electron from "electron";
import type { BrowserWindow, WebContents } from "electron";

type Recovery = "expired" | { retryOnline: boolean; resumeAfterLogin: boolean };
interface Failure { page: string; destination: string; remaining: number; recovery: Recovery; resume(): void }
const failures = new WeakMap<WebContents, Failure>();

export function isStudioRecovery(view: WebContents, url: string): boolean {
  return !!url && failures.get(view)?.page === url;
}

export function retryTarget(view: WebContents): string | undefined {
  const failure = failures.get(view);
  return failure && failure.recovery !== "expired" && view.getURL() === failure.page ? failure.destination : undefined;
}

export function resumeExpiredStudio(view: WebContents): void {
  const failure = failures.get(view);
  if (!failure || view.isDestroyed() || view.isLoadingMainFrame() || view.getURL() !== failure.page) return;
  failure.resume();
}

// Clear before a confirmed manual load so even the same project starts a new chain.
export function clearStudioRecovery(view: WebContents): void {
  failures.delete(view);
}

export function attachStudioRecovery(win: BrowserWindow, ready: (destination: string) => boolean, load: (url: string) => void): {
  retry(): void; remember(page: string, destination: string, recovery: Recovery): void;
} {
  const view = win.webContents;
  function retry(): void {
    const failure = failures.get(view);
    if (!failure?.remaining || view.isDestroyed() || view.isLoadingMainFrame() ||
        !retryTarget(view) || !electron.net.isOnline() || !ready(failure.destination)) return;
    failure.remaining--;
    load(failure.destination);
  }
  electron.powerMonitor.on("resume", retry);
  win.once("closed", () => {
    clearStudioRecovery(view);
    electron.powerMonitor.off("resume", retry);
  });
  view.on("did-navigate", (_, url) => {
    if (!isStudioRecovery(view, url)) clearStudioRecovery(view);
  });
  return {
    retry,
    remember(page: string, destination: string, recovery: Recovery) {
      // Redirects can change the destination without starting a new chain.
      const remaining = recovery !== "expired" && recovery.retryOnline ? failures.get(view)?.remaining ?? 3 : 0;
      failures.set(view, { page, destination, remaining, recovery, resume() {
        if (recovery !== "expired" && !recovery.resumeAfterLogin) return;
        // Focusing a sibling leaves this document eligible for a later refresh.
        if (projectsFor(win)?.duplicate(destination)) return;
        clearStudioRecovery(view);
        load(destination);
      } });
    },
  };
}
