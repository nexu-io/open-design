import * as electron from "electron";
import type { BrowserWindow, WebContents } from "electron";

interface Failure { page: string; destination: string; remaining: number }
const failures = new WeakMap<WebContents, Failure>();

export function retryTarget(view: WebContents): string | undefined {
  const failure = failures.get(view);
  return failure && view.getURL() === failure.page ? failure.destination : undefined;
}

// Clear before a confirmed manual load so even the same project starts a new chain.
export function clearStudioRecovery(view: WebContents): void {
  failures.delete(view);
}

export function attachStudioRecovery(win: BrowserWindow, ready: (destination: string) => boolean, load: (url: string) => void): {
  retry(): void; remember(page: string, destination: string, transient: boolean): void;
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
    if (url !== failures.get(view)?.page) clearStudioRecovery(view);
  });
  return {
    retry,
    remember(page: string, destination: string, transient: boolean) {
      const previous = failures.get(view);
      // Redirects can change the destination without starting a new chain.
      const remaining = previous?.remaining ?? 3;
      failures.set(view, { page, destination, remaining: transient ? remaining : 0 });
    },
  };
}
