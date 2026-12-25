import * as electron from "electron";
import type { BrowserWindow, WebContents } from "electron";

export type Cause = "network" | "date" | "proxy" | "denied";

export function studioCause(code: number): Cause {
  if (code === -201) return "date";
  if ([-111, -115, -127, -130, -136, -140, 407].includes(code)) return "proxy";
  return code === 403 ? "denied" : "network";
}

interface Failure { page: string; destination: string; remaining: number }
const failures = new WeakMap<WebContents, Failure>();

export function retryTarget(view: WebContents): string | undefined {
  const failure = failures.get(view);
  return failure && view.getURL() === failure.page ? failure.destination : undefined;
}

export function attachStudioRecovery(win: BrowserWindow, ready: () => boolean, load: (url: string) => void): {
  retry(): void; clear(): void; remember(page: string, destination: string, code: number): void;
} {
  const view = win.webContents;
  const clear = () => failures.delete(view);
  function retry(): void {
    const failure = failures.get(view);
    if (!failure?.remaining || view.isDestroyed() || !ready() || view.isLoadingMainFrame() ||
        !retryTarget(view) || !electron.net.isOnline()) return;
    failure.remaining--;
    load(failure.destination);
  }
  electron.powerMonitor.on("resume", retry);
  win.once("closed", () => {
    clear();
    electron.powerMonitor.off("resume", retry);
  });
  view.on("did-navigate", (_, url) => {
    if (url !== failures.get(view)?.page) clear();
  });
  return {
    retry, clear,
    remember(page: string, destination: string, code: number) {
      const previous = failures.get(view);
      // Only transient transport failures. Never replay HTTP denials, TLS or proxy failures.
      const transient = [-7, -21, -100, -101, -102, -105, -106, -109, -118, -137].includes(code);
      const remaining = previous?.destination === destination ? previous.remaining : 3;
      failures.set(view, { page, destination, remaining: transient ? remaining : 0 });
    },
  };
}
