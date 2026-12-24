import { app, dialog, type BrowserWindow, type UtilityProcess } from "electron";
import { fireAndLog } from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";

const now = (): number => Math.round(performance.now());

export function stopChild(child: UtilityProcess, graceMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const force = setTimeout(() => {
      // Electron 46 only sends SIGTERM on POSIX. Never retain a PID after exit.
      const pid = child.pid;
      if (pid !== undefined) {
        try { process.kill(pid, "SIGKILL"); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") reject(error); }
      }
    }, graceMs);
    const deadline = setTimeout(() => reject(new Error("Utility did not exit")), graceMs + 1000);
    child.once("exit", () => {
      clearTimeout(force);
      clearTimeout(deadline);
      resolve();
    });
    if (child.pid === undefined) child.once("spawn", () => child.kill());
    else child.kill();
  });
}

export function attachQuit(win: BrowserWindow, runtime: DesktopShellRuntime, children: Set<UtilityProcess>): void {
  const view = win.webContents;
  const webContentsId = view.id;
  const profile = view.session;
  const { dispatch, getState } = runtime;
  function currentAttempt(): number {
    const { quit } = getState();
    return "attempt" in quit && typeof quit.attempt === "number" ? quit.attempt : 0;
  }
  win.on("close", () => {
    if (getState().quit.phase !== "Idle") return;
    const effects = dispatch({ type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: [webContentsId], monotonicNowMs: now() });
    const prompt = effects.find(effect => effect.type === "ASK_WEBCONTENTS_BEFOREUNLOAD");
    if (!prompt) return;
    const attempt = currentAttempt();
    function finish(vetoed: boolean): void {
      clearTimeout(timer);
      view.off("will-prevent-unload", veto);
      win.off("closed", closed);
      const ack = { type: "WEBCONTENTS_UNLOAD_ACK" as const, attempt, webContentsId, vetoed, monotonicNowMs: now() };
      dispatch(ack);
    }
    const veto = (): void => finish(true);
    const closed = (): void => finish(false);
    const timer = setTimeout(veto, prompt.timeoutMs);
    view.once("will-prevent-unload", veto);
    win.once("closed", closed);
  });

  let closing = false;
  app.on("window-all-closed", () => app.quit());
  app.on("will-quit", event => {
    if (getState().quit.phase === "Terminated") return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    fireAndLog(shutdown().catch(() => {
      dialog.showErrorBox("Open Design", app.getLocale().startsWith("zh")
        ? "未能正常退出。请重新打开应用，检查本地数据。" : "Shutdown failed. Reopen the app to check local data.");
      app.exit(1);
    }), "shutdown");
  });
  async function shutdown(): Promise<void> {
    if (getState().quit.phase === "Idle") {
      dispatch({ type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: [], monotonicNowMs: now() });
    }
    const attempt = currentAttempt();
    function complete(stage: "flush-drafts" | "drain-io" | "stop-processes"): void {
      const input = { type: "QUIT_STAGE_COMPLETE" as const, attempt, stage, monotonicNowMs: now() };
      dispatch(input);
    }
    if (getState().quit.phase !== "FlushDrafts") throw new Error("Unload pending");
    profile.flushStorageData();
    runtime.shellStore.checkpointWal();
    complete("flush-drafts");
    await profile.cookies.flushStore();
    complete("drain-io");
    await Promise.all(Array.from(children, child => stopChild(child, 1500)));
    runtime.appScope.dispose("shell_shutdown");
    complete("stop-processes");
    if (getState().quit.phase !== "Terminated") throw new Error("Shutdown incomplete");
    app.quit();
  }
}
