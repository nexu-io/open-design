import * as electron from "electron";
import type { BrowserWindow, WebContents } from "electron";

export type Cause = "network" | "server" | "certificate" | "date" | "proxy" | "denied" | "missing" | "timeout" | "limited";

export function studioCause(code: number): Cause {
  if (code === 404) return "missing";
  if (code === 408) return "timeout";
  if (code === 429) return "limited";
  if (code === -201) return "date";
  // Chromium reserves -200 through -299 for certificate errors.
  if (code <= -200 && code > -300) return "certificate";
  if (code >= 500 && code < 600) return "server";
  if ([-111, -115, -127, -130, -136, -140, 407].includes(code)) return "proxy";
  return code === 403 ? "denied" : "network";
}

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
  retry(): void; remember(page: string, destination: string, code: number): void;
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
    remember(page: string, destination: string, code: number) {
      const previous = failures.get(view);
      // Only transient transport failures. Never replay HTTP denials, TLS or proxy failures.
      const transient = [-7, -21, -100, -101, -102, -103, -104, -105, -106, -109, -118, -137].includes(code);
      // Redirects can change the destination without starting a new chain.
      const remaining = previous?.remaining ?? 3;
      failures.set(view, { page, destination, remaining: transient ? remaining : 0 });
    },
  };
}
