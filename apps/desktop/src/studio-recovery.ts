import * as electron from "electron";
import type { BrowserWindow, WebContents } from "electron";

export type Cause = "network" | "date" | "proxy" | "denied";

export function failureHint(cause: Cause, zh: boolean): string {
  switch (cause) {
    case "date": return zh
      ? "证书可能尚未生效或已过期。请核对系统日期，开启自动对时后重试。若日期正确，请联系网站管理员。"
      : "The certificate may have expired or may not be valid yet. Check the system date, enable automatic time sync and retry. If the date is correct, contact the site administrator.";
    case "proxy": return zh
      ? "无法通过代理连接。请检查系统代理设置和代理登录状态，或联系公司网络管理员。"
      : "Could not connect through the proxy. Check your system proxy settings and proxy sign-in, or contact your network administrator.";
    case "denied": return zh
      ? "当前账号可能没有访问权限。请确认账号或联系项目所有者。"
      : "This account may not have access. Check your account or contact the project owner.";
    case "network": return zh ? "请检查网络连接后重试。本地数据仍保留在这台设备上。"
      : "Check your connection and try again. Your local data is still on this device.";
  }
}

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
