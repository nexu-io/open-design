import { completeStage, quitAttempt } from "./shutdown.js";
import { app, dialog, powerMonitor, type BrowserWindow, type UtilityProcess } from "electron";
import { fireAndLog } from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";
import type { Downloads } from "./downloads.js";

const now = (): number => Math.round(performance.now());

export function stopChild(child: UtilityProcess, graceMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const until = now() + graceMs;
    function finish(error?: unknown): void {
      clearTimeout(force);
      clearTimeout(deadline);
      child.off("spawn", terminate);
      child.off("exit", exited);
      if (error) reject(error);
      else resolve();
    }
    function exited(): void { finish(); }
    function kill(): void {
      const pid = child.pid;
      if (pid === undefined) return;
      try { process.kill(pid, "SIGKILL"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") finish(error); }
    }
    function terminate(): void {
      if (now() >= until) kill();
      else {
        try { child.kill(); } catch (error) { finish(error); }
      }
    }
    const force = setTimeout(kill, graceMs);
    const deadline = setTimeout(() => finish(new Error("Utility did not exit")), graceMs + 1000);
    child.once("exit", exited);
    if (child.pid === undefined) child.once("spawn", terminate);
    else terminate();
  });
}

async function within(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work.then(() => true, () => false),
      new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), ms); }),
    ]);
  } finally { clearTimeout(timer); }
}

export function attachQuit(win: BrowserWindow, runtime: DesktopShellRuntime, downloads: Downloads): void {
  const view = win.webContents;
  const webContentsId = view.id;
  const profile = view.session;
  const { dispatch, getState } = runtime;
  let closing = false;
  let fast = false;
  let deadline: NodeJS.Timeout | undefined;
  win.on("close", () => {
    if (closing || getState().quit.phase !== "Idle") return;
    const effects = dispatch({ type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: [webContentsId], monotonicNowMs: now() });
    const prompt = effects.find(effect => effect.type === "ASK_WEBCONTENTS_BEFOREUNLOAD");
    if (!prompt) return;
    const attempt = quitAttempt(runtime);
    function finish(vetoed: boolean): void {
      clearTimeout(timer);
      view.off("will-prevent-unload", veto);
      win.off("closed", closed);
      const ack = { type: "WEBCONTENTS_UNLOAD_ACK" as const, attempt, webContentsId, vetoed, monotonicNowMs: now() };
      dispatch(ack);
    }
    function veto(event: Electron.Event): void {
      clearTimeout(timer);
      if (fast) { event.preventDefault(); return; }
      const zh = app.getLocale().startsWith("zh");
      const choice = dialog.showMessageBoxSync(win, {
        type: "warning", defaultId: 0, cancelId: 0,
        message: zh ? "有未保存的更改。仍要关闭吗？" : "Close and discard unsaved changes?",
        buttons: zh ? ["取消", "放弃更改并关闭"] : ["Cancel", "Discard and close"],
      });
      if (choice === 1) event.preventDefault();
      else finish(true);
    }
    const closed = (): void => finish(false);
    const timer = setTimeout(() => finish(true), prompt.timeoutMs);
    view.once("will-prevent-unload", veto);
    win.once("closed", closed);
  });

  function begin(system: boolean): void {
    if (getState().quit.phase === "Terminated") return;
    if (system && !fast) {
      fast = true;
      clearTimeout(deadline);
      deadline = setTimeout(() => app.exit(1), 3000);
    }
    if (closing) return;
    closing = downloads.closing = true;
    deadline ??= setTimeout(() => app.exit(1), 9000);
    fireAndLog(shutdown().catch(() => app.exit(1)), "shutdown");
  }
  win.on("query-session-end", () => begin(true));
  win.on("session-end", () => begin(true));
  powerMonitor.on("shutdown", (event?: Electron.Event) => { event?.preventDefault(); begin(true); });
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", event => {
    if (getState().quit.phase === "Terminated") return;
    event.preventDefault();
    begin(false);
  });

  async function shutdown(): Promise<void> {
    if (fast || getState().quit.phase === "Idle") {
      dispatch({ type: "QUIT_REQUESTED", reason: fast ? "os-session-end" : "user-quit", webContentsIds: [], monotonicNowMs: now() });
    }
    const attempt = quitAttempt(runtime);
    let ok = true;
    // Stop transfers immediately so a stalled cookie store cannot delay cleanup.
    const stopping = Promise.allSettled([
      ...Array.from(downloads.children, child => stopChild(child, fast ? 200 : 1500)),
      downloads.pending,
    ]).then(results => { if (results.some(result => result.status === "rejected")) ok = false; });
    try { profile.flushStorageData(); } catch { ok = false; }
    // SQLite commits already live in the WAL. Close the store via appScope below.
    // A synchronous TRUNCATE here can block the event loop for the 5s busy timeout.
    const drain = completeStage(runtime, attempt, "flush-drafts").find(effect => effect.type === "DRAIN_IO");
    if (!await within(Promise.resolve().then(() => profile.cookies.flushStore()), drain?.budgetMs ?? 0)) ok = false;
    const stop = completeStage(runtime, attempt, "drain-io").find(effect => effect.type === "STOP_PROCESSES");
    if (!await within(stopping, stop?.budgetMs ?? 0)) ok = false;
    completeStage(runtime, attempt, "stop-processes");
    runtime.appScope.dispose("shell_shutdown");
    clearTimeout(deadline);
    if (!ok || getState().quit.phase !== "Terminated") app.exit(1);
    else if (fast) app.exit(0);
    else app.quit();
  }
}
