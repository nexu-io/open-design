import { once } from "node:events";
import { ensureEditorVisible, revealEditor, signalBackgroundLogin } from "./editor-visibility.js";
import { app, dialog, shell, BrowserWindow } from "electron";
import { GatewayError, verifyLogin, type VerifiedLogin } from "./login.js";
import { ChallengeError, LoginCancelled, useSystemBrowser } from "./login-window.js";
import { studio } from "./studio.js";

export async function requestLogin(win: BrowserWindow, zh: boolean, cancel: AbortSignal, switchAccount = false): Promise<VerifiedLogin | undefined> {
  function foreground(verified: boolean): void {
    if (!useSystemBrowser || cancel.aborted || win.isDestroyed()) return;
    if (process.platform === "win32" && !verified) return;
    const external = process.platform === "win32" && !BrowserWindow.getFocusedWindow();
    revealEditor(win);
    signalBackgroundLogin(win, external);
    if (process.platform === "darwin") app.focus({ steal: true });
  }
  async function retry(message: string, signal: AbortSignal): Promise<boolean> {
    if (win.isDestroyed() || signal.aborted) return false;
    // A Windows modal can itself activate the editor over the browser.
    // Keep retry available when the user returns, even for a failed exchange.
    if (process.platform === "win32" && useSystemBrowser && !win.isFocused()) {
      try { await once(win, "focus", { signal }); }
      catch (error) {
        if (signal.aborted) return false;
        throw error;
      }
      if (signal.aborted || win.isDestroyed() || !win.isFocused()) return false;
    }
    const result = await dialog.showMessageBox(ensureEditorVisible(win), {
      type: "none", message, signal, defaultId: 0, cancelId: 1,
      buttons: zh ? ["重试", "取消"] : ["Retry", "Cancel"],
    });
    return !signal.aborted && result.response === 0;
  }

  if (switchAccount && useSystemBrowser && !cancel.aborted && !win.isDestroyed()) {
    const choice = await dialog.showMessageBox(ensureEditorVisible(win), {
      type: "question", signal: cancel, defaultId: 0, cancelId: 1,
      buttons: zh ? ["换账号", "取消"] : ["Switch Account", "Cancel"],
      message: zh ? "继续后，浏览器会先退出当前的 Studio 账号。即使中途取消，也不会恢复原来的登录。" :
        "Your browser will sign out of Studio first. Canceling later won’t sign you back in.",
    });
    if (choice.response !== 0) return;
  }
  while (!cancel.aborted && !win.isDestroyed()) {
    const attempt = new AbortController();
    const timeout = AbortSignal.timeout(300_000);
    const signal = AbortSignal.any([cancel, timeout, attempt.signal]);
    const returned = new AbortController();
    const waitingSignal = AbortSignal.any([signal, returned.signal]);
    let restart = false;
    let waiting: Promise<void> | undefined;
    // The system browser cannot report a blank error page to Electron.
    const timer = useSystemBrowser && setTimeout(() => {
      waiting = retry(zh ? "正在等待浏览器完成登录。如果已关闭登录页或页面打不开，请点重试。" :
        "Waiting for browser sign-in. If the page closed or won’t load, choose Retry.", waitingSignal).then(again => {
        if (waitingSignal.aborted) return;
        restart = again;
        attempt.abort();
      }).catch(() => { if (!waitingSignal.aborted) attempt.abort(); });
    }, 3000);
    try {
      const result = await verifyLogin(studio, useSystemBrowser ? url => shell.openExternal(url) : { parent: win, zh }, signal,
        switchAccount, () => {
          if (timer) clearTimeout(timer);
          returned.abort();
        });
      await waiting;
      signal.throwIfAborted();
      foreground(true);
      return result;
    } catch (error) {
      if (timer) clearTimeout(timer);
      if (cancel.aborted || error instanceof LoginCancelled) return;
      if (attempt.signal.aborted) {
        if (restart) continue;
        foreground(false);
        return;
      }
      attempt.abort();
      // Native dialogs close asynchronously even after their signal aborts.
      // Do not stack the timeout or failure prompt over the browser prompt.
      await waiting;
      foreground(false);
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
