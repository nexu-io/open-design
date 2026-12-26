import { windowCloseAction, type KernelEffect } from "@open-design/desktop-core";
import { useChinese, options } from "./native-options.js";
import { app, dialog, type BrowserWindow } from "electron";
import type { DesktopShellRuntime } from "./main.js";
import { hasUnsent, trackEdits } from "./unsent.js";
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

const now = (): number => Math.round(performance.now());
const registered = new WeakMap<Electron.Session, Set<Electron.WebContents>>();
function attachProbe(view: Electron.WebContents): void {
  const profile = view.session;
  const users = registered.get(profile) ?? new Set<Electron.WebContents>();
  if (users.has(view)) return;
  if (!users.size) {
    profile.protocol.handle("od-close", () => new Response(null, { status: 204 }));
    registered.set(profile, users);
  }
  users.add(view);
  view.once("destroyed", () => {
    users.delete(view);
    if (!users.size) {
      registered.delete(profile);
      profile.protocol.unhandle("od-close");
    }
  });
}

// Aborting consent does not cancel Chromium's 204 navigation. Let it drain
// before a subsequent close or account switch tests the loading state.
const probing = new WeakMap<Electron.WebContents, { url: string; loading: Promise<void> }>();
export function isCloseProbe(view: Electron.WebContents, url: string): boolean {
  return probing.get(view)?.url === url;
}
type Decision = "cancel" | "allow" | "discard";

export function confirmLeave(win: BrowserWindow, deadline: number = now() + 5000, signal?: AbortSignal, mode: "leave" | "update" | "hide" = "leave"): Promise<Decision> {
  const updating = mode === "update";
  const view = win.webContents;
  return new Promise(resolve => {
    let settled = false;
    let vetoed = false;
    function veto(): void { vetoed = true; }
    const probe = "od-close://local/" + view.id + "/" + deadline;
    function navigation(event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void {
      if (event.url !== probe && !isCloseProbe(view, event.url)) cancel();
    }
    function finish(decision: "cancel" | "allow" | "discard"): void {
      if (settled) return;
      const started = now();
      if (decision === "allow" && started >= deadline) return confirmClose();
      settled = true;
      clearTimeout(timer);
      view.off("did-start-navigation", navigation);
      view.off("will-prevent-unload", veto);
      view.off("render-process-gone", confirmClose);
      win.off("closed", cancel);
      signal?.removeEventListener("abort", cancel);
      resolve(decision);
    }
    win.once("closed", cancel);
    function cancel(): void { finish("cancel"); }
    const timer = setTimeout(confirmClose, Math.max(0, deadline - now()));
    signal?.addEventListener("abort", cancel, { once: true });
    view.on("did-start-navigation", navigation);
    view.once("render-process-gone", confirmClose);
    function confirmClose(): void {
      if (settled || win.isDestroyed()) return;
      clearTimeout(timer);
      view.off("render-process-gone", confirmClose);
      if (updating) return cancel();
      const zh = useChinese();
      let choice: number;
      try {
        choice = dialog.showMessageBoxSync(win, {
          type: "none", defaultId: 0, cancelId: 0,
          message: mode === "hide"
            ? (zh ? "可能还有未发送的内容或未保存的更改。仍要关闭窗口并在后台运行吗？" : "You may have unsent text or unsaved changes. Close the window and keep running in the background?")
            : zh ? "可能还有未发送的内容或未保存的更改，离开后会丢失。仍要离开吗？" : "Leaving will discard any unsent text or unsaved changes. Leave anyway?",
          buttons: mode === "hide" ? (zh ? ["取消", "关闭窗口"] : ["Cancel", "Close Window"])
            : zh ? ["取消", "放弃更改并离开"] : ["Cancel", "Discard and leave"],
        });
      } catch { return cancel(); }
      finish(choice === 1 ? "discard" : "cancel");
    }
    async function decide(): Promise<void> {
      const previous = probing.get(view);
      if (previous) await previous.loading;
      if (settled || win.isDestroyed()) return;
      if (view.isCrashed() || view.isLoadingMainFrame()) return confirmClose();
      // No editor exists while the initial partition is being prepared.
      if (!view.getURL()) return finish("allow");
      if (await hasUnsent(view, updating)) return confirmClose();
      if (settled || win.isDestroyed()) return;
      attachProbe(view);
      // Preview risk is part of the single update question. Only ordinary
      // leave requests still ask each child for its unload decision.
      const frames = updating ? [view.mainFrame] : view.mainFrame.framesInSubtree;
      const run = (frame: Electron.WebFrameMain, code: string) => frame === view.mainFrame
        ? view.executeJavaScriptInIsolatedWorld(1001, [{ code }])
        : frame.executeJavaScript(code);
      const ready = await Promise.all(frames.map(frame => run(frame, observe)));
      if (settled || win.isDestroyed()) return;
      if (!ready.every(value => value === true) || view.isLoadingMainFrame() || view.isCrashed()) return confirmClose();
      const decision = Promise.all(frames.map(frame => run(frame, "window.closeDecision")));
      // Both a veto and the no-content response can reject loadURL. Neither
      // outcome by itself grants permission to discard the current document.
      view.once("will-prevent-unload", veto);
      // Register before loadURL can synchronously emit did-start-navigation.
      const loading = Promise.resolve().then(() => view.loadURL(probe)).catch(() => undefined);
      probing.set(view, { url: probe, loading });
      void loading.then(() => { if (probing.get(view)?.loading === loading) probing.delete(view); });
      const allowed: unknown = await decision;
      if (settled || win.isDestroyed()) return;
      const current = updating ? [view.mainFrame] : view.mainFrame.framesInSubtree;
      if (vetoed || !Array.isArray(allowed) || !allowed.every(value => value === true) ||
          frames.length !== current.length || frames.some(frame => !current.includes(frame))) return confirmClose();
      // Also catch edits made while a slow beforeunload handler ran.
      if (await hasUnsent(view, updating)) return confirmClose();
      finish("allow");
    }
    setImmediate(() => {
      if (!settled) void decide().catch(confirmClose);
    });
  });
}

export function guardClose(
  win: BrowserWindow, runtime: DesktopShellRuntime, onConsent: (until: number) => void, onCancel?: () => void,
  update?: { locked?(): boolean; restarting?(): boolean; requested(): boolean; idle(): boolean },
  downloads?: { confirm(): boolean; revision(): number },
  group?: { windows(): BrowserWindow[]; closeOne(action: "close" | "hide"): void; busy(): boolean },
): void {
  const view = win.webContents;
  trackEdits(view);
  const windows = () => group?.windows() ?? [win];
  let pending = false;
  function request(event: Electron.Event, local = false): void {
    if (win.isDestroyed() || runtime.getState().quit.phase === "Terminated") return;
    event.preventDefault();
    if (pending || update?.locked?.() || runtime.getState().quit.phase !== "Idle") return;
    const reason = update?.requested() ? "auto-update" : "user-quit";
    if (group?.busy()) return;
    if (local && group && reason === "user-quit" && !update?.restarting?.()) {
      const action = windowCloseAction(process.platform, windows().length);
      if (action !== "quit") return group.closeOne(action);
    }
    begin(reason, reason === "user-quit" && !update?.restarting?.() && options().confirmQuit);
  }
  function confirmQuit(): boolean {
    try {
      const zh = useChinese();
      return dialog.showMessageBoxSync(win, {
        message: zh ? "退出 OpenDesign？" : "Quit OpenDesign?",
        buttons: zh ? ["取消", "退出"] : ["Cancel", "Quit"], defaultId: 0, cancelId: 0,
      }) === 1;
    } catch { return false; }
  }
  function begin(reason: "user-quit" | "auto-update", askQuit: boolean, approved?: number): void {
    const editors = windows();
    const ids = editors.map(editor => editor.webContents.id);
    const effects = runtime.dispatch({
      type: "QUIT_REQUESTED", reason, webContentsIds: ids, monotonicNowMs: now(),
    });
    const prompt = effects.find(effect => effect.type === "ASK_WEBCONTENTS_BEFOREUNLOAD");
    if (!prompt) return onCancel?.();
    runtime.reports?.pause(true);
    const { attempt, consentDeadlineMs } = runtime.getState().quit;
    pending = true;
    async function consent(): Promise<Decision> {
      let result: Decision = "allow";
      for (const editor of editors) {
        if (editor.isDestroyed() || runtime.getState().quit.attempt !== attempt) return "cancel";
        // A human discard may outlast the kernel attempt. Give each remaining
        // renderer its own probe budget, then retire expired consent below.
        const decision = await confirmLeave(editor, result === "discard" ? undefined : consentDeadlineMs ?? now());
        if (decision === "cancel" || editor.isDestroyed()) return "cancel";
        if (decision === "discard") result = decision;
        if (editors.length > 1) editor.setEnabled(false);
      }
      return result;
    }
    void consent().catch(() => "cancel" as const).then(decision => {
      pending = false;
      const quit = runtime.getState().quit;
      if (quit.phase !== "BeforeUnload" || quit.attempt !== attempt || win.isDestroyed()) {
        if (quit.phase === "Idle" && !win.isDestroyed()) onCancel?.();
        return;
      }
      // Keep the editor intact until all requested decisions succeed.
      const revision = downloads?.revision();
      const vetoed = decision === "cancel" || (askQuit && !confirmQuit()) ||
        (reason === "auto-update" ? !update?.idle()
          : approved === undefined ? downloads?.confirm() === false : approved !== revision);
      const current = runtime.getState().quit;
      if (win.isDestroyed() || current.phase !== "BeforeUnload" || current.attempt !== attempt) return;
      const started = now();
      let effects: readonly KernelEffect[] = [];
      for (const webContentsId of ids) {
        effects = runtime.dispatch({
          type: "WEBCONTENTS_UNLOAD_ACK", attempt, webContentsId, vetoed, monotonicNowMs: started,
        });
        if (vetoed) break;
      }
      if (vetoed) return onCancel?.();
      // The renderer deadline cannot expire a human decision. Retire the old
      // attempt and start a fresh flush only after explicit discard.
      if (runtime.getState().quit.phase === "BeforeUnload" &&
          quit.consentDeadlineMs !== null && started >= quit.consentDeadlineMs) {
        runtime.dispatch({ type: "BEFOREUNLOAD_TIMEOUT", attempt, monotonicNowMs: started });
        if (runtime.getState().quit.phase !== "Idle") return onCancel?.();
        // Refresh the clean editor check after slow native prompts. Reuse
        // consent only for the same downloads, never for an update.
        if (decision === "allow" && reason === "user-quit" && approved === undefined && (askQuit || revision)) {
          return begin(reason, false, revision);
        }
        if (decision !== "discard") return onCancel?.();
        if (reason === "auto-update" && !update?.idle()) return onCancel?.();
        effects = runtime.dispatch({
          type: "QUIT_REQUESTED", reason, webContentsIds: [], monotonicNowMs: started,
        });
      }
      if (runtime.getState().quit.phase !== "FlushDrafts") return onCancel?.();
      onConsent(flushDeadline(effects, started));
    });
  }
  const quit = (event: Electron.Event) => {
    if (windows()[0] === win) request(event);
  };
  win.on("close", event => request(event, true));
  app.on("before-quit", quit);
  win.once("closed", () => {
    app.off("before-quit", quit);
  });
}
