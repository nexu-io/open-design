import { app, dialog, type BrowserWindow } from "electron";
import type { DesktopShellRuntime } from "./main.js";
import { flushDeadline } from "./shutdown.js";

// Query without starting Chromium's own close timer. Use the DOM's actual
// BeforeUnloadEvent so both returnValue and legacy handler returns are honored.
const query = `(() => {
  const event = document.createEvent("BeforeUnloadEvent");
  event.initEvent("beforeunload", false, true);
  return window.dispatchEvent(event) && !event.defaultPrevented && event.returnValue === "";
})()`;

export function guardClose(win: BrowserWindow, runtime: DesktopShellRuntime, onConsent: (until: number) => void): void {
  const view = win.webContents;
  const webContentsId = view.id;
  const now = (): number => Math.round(performance.now());
  let pending = false;
  function request(event: Electron.Event): void {
    if (win.isDestroyed() || runtime.getState().quit.phase === "Terminated") return;
    event.preventDefault();
    if (pending || runtime.getState().quit.phase !== "Idle") return;
    const effects = runtime.dispatch({
      type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: [webContentsId], monotonicNowMs: now(),
    });
    const prompt = effects.find(effect => effect.type === "ASK_WEBCONTENTS_BEFOREUNLOAD");
    if (!prompt) return;
    const { attempt } = runtime.getState().quit;
    pending = true;
    let settled = false;
    function finish(discard: boolean): void {
      if (settled) return;
      settled = true;
      pending = false;
      clearTimeout(timer);
      view.off("did-start-navigation", cancel);
      view.off("render-process-gone", cancel);
      const quit = runtime.getState().quit;
      if (quit.phase !== "BeforeUnload" || quit.attempt !== attempt || win.isDestroyed()) return;
      const started = now();
      let effects = runtime.dispatch({
        type: "WEBCONTENTS_UNLOAD_ACK", attempt, webContentsId, vetoed: !discard, monotonicNowMs: started,
      });
      if (!discard) return;
      // The renderer deadline cannot expire a human decision. Retire the old
      // attempt and start a fresh flush only after explicit discard.
      if (runtime.getState().quit.phase === "BeforeUnload" &&
          quit.consentDeadlineMs !== null && started >= quit.consentDeadlineMs) {
        runtime.dispatch({ type: "BEFOREUNLOAD_TIMEOUT", attempt, monotonicNowMs: started });
        if (runtime.getState().quit.phase !== "Idle") return;
        effects = runtime.dispatch({
          type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: [], monotonicNowMs: started,
        });
      }
      if (runtime.getState().quit.phase === "FlushDrafts") {
        onConsent(flushDeadline(effects, started));
        win.destroy();
      }
    }
    function cancel(): void { finish(false); }
    const timer = setTimeout(cancel, prompt.timeoutMs);
    view.once("did-start-navigation", cancel);
    view.once("render-process-gone", cancel);
    async function decide(): Promise<void> {
      // Synthetic events cannot prove consent (trusted-only handlers and child
      // frames may ignore them). Only the user's discard choice can authorize close.
      let vetoed = false;
      if (!view.isLoadingMainFrame() && !view.isCrashed()) {
        const allowed: unknown = await view.executeJavaScriptInIsolatedWorld(999, [{ code: query }]);
        if (settled || win.isDestroyed() || typeof allowed !== "boolean") return cancel();
        vetoed = !allowed;
      }
      clearTimeout(timer);
      const zh = app.getLocale().startsWith("zh");
      const choice = dialog.showMessageBoxSync(win, {
        type: "none", defaultId: 0, cancelId: 0,
        message: vetoed
          ? (zh ? "页面有未保存的更改。仍要关闭吗？" : "Discard the page’s unsaved changes?")
          : zh ? "可能有未保存的更改。仍要关闭吗？" : "Close and discard any unsaved changes?",
        buttons: zh ? ["取消", "放弃更改并关闭"] : ["Cancel", "Discard and close"],
      });
      finish(choice === 1);
    }
    void decide().catch(cancel);
  }
  win.on("close", request);
  app.on("before-quit", request);
  win.once("closed", () => app.off("before-quit", request));
}
