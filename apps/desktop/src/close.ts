import { app, dialog, type BrowserWindow } from "electron";
import type { DesktopShellRuntime } from "./main.js";
import { flushDeadline } from "./shutdown.js";

// Observe the browser's own event after all page handlers have run. A synthetic
// event can be ignored by trusted-only handlers. A navigation to a local 204
// fires beforeunload but cannot commit a new document, even if Chromium stops
// waiting for the renderer. Never start Chromium's destructive close timer.
const observe = `(() => {
  window.closeDecision = new Promise(resolve => {
    function observeUnload(event) {
      if (!event.isTrusted) return;
      window.removeEventListener("beforeunload", observeUnload, true);
      setTimeout(() => resolve(!event.defaultPrevented && event.returnValue === ""), 0);
    }
    window.addEventListener("beforeunload", observeUnload, true);
  });
  return true;
})()`;

export function guardClose(win: BrowserWindow, runtime: DesktopShellRuntime, onConsent: (until: number) => void): void {
  const view = win.webContents;
  const webContentsId = view.id;
  const now = (): number => Math.round(performance.now());
  const protocol = view.session.protocol;
  let registered = false;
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
    const { attempt, consentDeadlineMs } = runtime.getState().quit;
    pending = true;
    let settled = false;
    let vetoed = false;
    function veto(): void { vetoed = true; }
    const probe = "od-close://local/" + webContentsId + "/" + attempt;
    function navigation(event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void {
      if (event.url !== probe) cancel();
    }
    function finish(decision: "cancel" | "allow" | "discard"): void {
      if (settled) return;
      const started = now();
      if (decision === "allow" && (consentDeadlineMs === null || started >= consentDeadlineMs)) return confirmClose();
      settled = true;
      pending = false;
      clearTimeout(timer);
      view.off("did-start-navigation", navigation);
      view.off("will-prevent-unload", veto);
      view.off("render-process-gone", confirmClose);
      const quit = runtime.getState().quit;
      if (quit.phase !== "BeforeUnload" || quit.attempt !== attempt || win.isDestroyed()) return;
      let effects = runtime.dispatch({
        type: "WEBCONTENTS_UNLOAD_ACK", attempt, webContentsId, vetoed: decision === "cancel", monotonicNowMs: started,
      });
      if (decision === "cancel") return;
      // The renderer deadline cannot expire a human decision. Retire the old
      // attempt and start a fresh flush only after explicit discard.
      if (runtime.getState().quit.phase === "BeforeUnload" &&
          quit.consentDeadlineMs !== null && started >= quit.consentDeadlineMs) {
        runtime.dispatch({ type: "BEFOREUNLOAD_TIMEOUT", attempt, monotonicNowMs: started });
        if (decision !== "discard" || runtime.getState().quit.phase !== "Idle") return;
        effects = runtime.dispatch({
          type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: [], monotonicNowMs: started,
        });
      }
      if (runtime.getState().quit.phase === "FlushDrafts") {
        onConsent(flushDeadline(effects, started));
        win.destroy();
      }
    }
    function cancel(): void { finish("cancel"); }
    const timer = setTimeout(confirmClose, prompt.timeoutMs);
    view.on("did-start-navigation", navigation);
    view.once("will-prevent-unload", veto);
    view.once("render-process-gone", confirmClose);
    function confirmClose(): void {
      if (settled || win.isDestroyed() || runtime.getState().quit.phase !== "BeforeUnload") return;
      clearTimeout(timer);
      view.off("render-process-gone", confirmClose);
      const zh = app.getLocale().startsWith("zh");
      let choice: number;
      try {
        choice = dialog.showMessageBoxSync(win, {
          type: "none", defaultId: 0, cancelId: 0,
          message: zh ? "可能有未保存的更改。仍要关闭吗？" : "Close and discard any unsaved changes?",
          buttons: zh ? ["取消", "放弃更改并关闭"] : ["Cancel", "Discard and close"],
        });
      } catch { return cancel(); }
      finish(choice === 1 ? "discard" : "cancel");
    }
    async function decide(): Promise<void> {
      if (view.isCrashed() || view.isLoadingMainFrame() || view.mainFrame.frames.length) return confirmClose();
      if (!registered) {
        protocol.handle("od-close", () => new Response(null, { status: 204 }));
        registered = true;
      }
      const ready: unknown = await view.executeJavaScriptInIsolatedWorld(1001, [{ code: observe }]);
      if (settled || win.isDestroyed()) return;
      if (ready !== true || view.isLoadingMainFrame() || view.isCrashed()) return confirmClose();
      const decision = view.executeJavaScriptInIsolatedWorld(1001, [{ code: "window.closeDecision" }]);
      // Both a veto and the no-content response can reject loadURL. Neither
      // outcome by itself grants permission to discard the current document.
      void view.loadURL(probe).catch(() => undefined);
      const allowed: unknown = await decision;
      if (settled || win.isDestroyed()) return;
      if (vetoed || allowed !== true || view.mainFrame.frames.length) return confirmClose();
      finish("allow");
    }
    void decide().catch(confirmClose);
  }
  win.on("close", request);
  app.on("before-quit", request);
  win.once("closed", () => {
    app.off("before-quit", request);
    if (registered) protocol.unhandle("od-close");
  });
}
