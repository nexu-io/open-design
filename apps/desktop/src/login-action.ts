import { dialog, shell, type BrowserWindow } from "electron";
import { GatewayError, verifyLogin, type VerifiedLogin } from "./login.js";
import { ChallengeError, LoginCancelled, useSystemBrowser } from "./login-window.js";
import { studio } from "./studio.js";

export async function requestLogin(win: BrowserWindow, zh: boolean, cancel: AbortSignal): Promise<VerifiedLogin | undefined> {
  async function retry(message: string, signal: AbortSignal): Promise<boolean> {
    if (win.isDestroyed() || signal.aborted) return false;
    const result = await dialog.showMessageBox(win, {
      type: "none", message, signal, defaultId: 0, cancelId: 1,
      buttons: zh ? ["重试", "取消"] : ["Retry", "Cancel"],
    });
    return !signal.aborted && result.response === 0;
  }

  while (!cancel.aborted && !win.isDestroyed()) {
    const attempt = new AbortController();
    const timeout = AbortSignal.timeout(300_000);
    const signal = AbortSignal.any([cancel, timeout, attempt.signal]);
    let restart = false;
    let waiting: Promise<void> | undefined;
    // The system browser cannot report a blank error page to Electron.
    const timer = useSystemBrowser && setTimeout(() => {
      waiting = retry(zh ? "请在浏览器中完成登录。如果页面空白或显示 502，可重试。" :
        "Finish signing in in your browser. Retry if the page is blank or shows 502.", signal).then(again => {
        if (signal.aborted) return;
        restart = again;
        attempt.abort();
      }).catch(() => attempt.abort());
    }, 3000);
    try {
      const result = await verifyLogin(studio, useSystemBrowser ? url => shell.openExternal(url) : { parent: win, zh }, signal);
      signal.throwIfAborted();
      return result;
    } catch (error) {
      if (timer) clearTimeout(timer);
      if (cancel.aborted || error instanceof LoginCancelled) return;
      if (attempt.signal.aborted) {
        if (restart) continue;
        return;
      }
      attempt.abort();
      // Native dialogs close asynchronously even after their signal aborts.
      // Do not stack the timeout or failure prompt over the browser prompt.
      await waiting;
      const message = timeout.aborted
        ? (zh ? "登录超时，请重试。" : "Sign-in timed out. Please retry.")
        : error instanceof ChallengeError
          ? (zh ? "人机验证未能加载或验证失败，请检查网络后重试。" : "The security check failed or did not load. Check your connection and retry.")
          : error instanceof GatewayError
            ? (zh ? "登录服务暂时不可用（502），请重试。" : "Sign-in service unavailable (502). Please retry.")
            : (zh ? "登录失败，请检查网络后重试。" : "Sign-in failed. Check your connection and retry.");
      if (!await retry(message, cancel)) return;
    } finally {
      if (timer) clearTimeout(timer);
      attempt.abort();
      await waiting;
    }
  }
  return;
}
