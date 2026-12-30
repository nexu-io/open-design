import cloudCopy from "./i18n/cloud.json" with { type: "json" };
import { attachEditorHide } from "./editor-visibility.js";
import projectText from "./project-text.json" with { type: "json" };
import { useChinese } from "./native-options.js";
import { canRestartForUpdate } from "@open-design/desktop-core";
import { connectingAgent } from "./agent-connect.js";
import { cancelUpdateRestart, prepareRestart, quitBudgetMs, registerEditor, updateLocked, type QuitForUpdate } from "./update-restart.js";
import { drainUpdates, reportInstallFailure } from "./updater.js";
import { flushDrafts } from "./draft-status.js";
import { guardClose, confirmLeave, lockForLeave, cancelLeave, lockEditor, unlockEditor, notifyLeaveCancelled } from "./close.js";
import { completeStage, flushDeadline, flushStore } from "./shutdown.js";
import { app, dialog, powerMonitor, type BrowserWindow, type UtilityProcess } from "electron";
import { drainAgentChanges, hasAgentChanges, stopAgentCleanup, fireAndLog } from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";
import { retainTransfers, type Editors } from "./window-downloads.js";
import type { Downloads } from "./downloads.js";

const now = (): number => Math.round(performance.now());

export function stopChild(child: UtilityProcess, graceMs: number, expedite?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let until = now() + graceMs;
    let forced = false;
    function shorten(): void {
      until = Math.min(until, now() + 200);
      clearTimeout(force);
      force = setTimeout(kill, Math.max(0, until - now()));
    }
    function finish(error?: unknown): void {
      clearTimeout(force);
      clearTimeout(deadline);
      expedite?.removeEventListener("abort", shorten);
      child.off("spawn", terminate);
      child.off("exit", exited);
      if (error) reject(error);
      else resolve();
    }
    function exited(): void { finish(); }
    function kill(): void {
      const pid = child.pid;
      if (pid === undefined || forced) return;
      forced = true;
      try { process.kill(pid, "SIGKILL"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") finish(error); }
    }
    function terminate(): void {
      if (now() >= until) kill();
      else {
        try { child.kill(); } catch (error) { finish(error); }
      }
    }
    let force = setTimeout(kill, graceMs);
    expedite?.addEventListener("abort", shorten, { once: true });
    const deadline = setTimeout(() => finish(new Error("Utility did not exit")), graceMs + 1000);
    child.once("exit", exited);
    if (child.pid === undefined) child.once("spawn", terminate);
    else terminate();
  });
}

const updateRequests = new WeakMap<BrowserWindow, QuitForUpdate>();
type RestartCommit = () => void;
const restartRequests = new WeakMap<BrowserWindow, (commit?: RestartCommit) => void>();

export function requestRestart(win: BrowserWindow, commit?: RestartCommit): void {
  if (!win.isDestroyed() && win.isEnabled()) restartRequests.get(win)?.(commit);
}

export function confirmDownloads(win: BrowserWindow, downloads: Downloads & { saveCount?: number }, switching = false, local = false): boolean {
  const count = () => (downloads.directCount ?? 0) + (downloads.saveCount ?? Number(!!downloads.pending));
  const total = count();
  const admissions = downloads.admissions;
  if (!total) return true;
  try {
    const zh = useChinese();
    const cancel = local ? (zh ? projectText.zh.cancel : projectText.en.cancel)
      : switching ? (zh ? "取消下载并切换账号" : "Cancel downloads and switch accounts")
      : (zh ? "取消下载并退出" : "Cancel downloads and quit");
    const choice = dialog.showMessageBoxSync(win, {
      message: zh ? `还有 ${total} 个下载未完成。` : `${total} download${total === 1 ? "" : "s"} still pending.`,
      detail: zh ? "可等下载完成后再试。" : "You can try again when downloads finish.",
      buttons: [zh ? "等待下载完成" : "Wait for downloads", cancel],
      defaultId: 0, cancelId: 0, noLink: true,
    });
    return choice === 1 && downloads.admissions === admissions && count() <= total;
  } catch { return false; }
}

export function attachQuit(
  win: BrowserWindow, runtime: DesktopShellRuntime, downloads: Downloads,
  login?: { switching?(): boolean; settle(): Promise<void>; resume(): void },
  group?: { editors: Editors; closingOne: boolean; switching: boolean },
): QuitForUpdate {
  const zh = useChinese();
  const windows = () => group ? [...group.editors.keys()] : [win];
  const primary = () => windows()[0] === win;
  const view = win.webContents;
  const profile = view.session;
  const { dispatch, getState } = runtime;
  const expedite = new AbortController();
  let closing = false;
  let prevalidated = false;
  let fast = false;
  let deadline: NodeJS.Timeout | undefined;
  let expires = Infinity;
  let tighten: (() => void) | undefined;
  // Leave time for scope disposal even if a pending operation never settles.
  async function within(work: Promise<unknown>, budgetMs: number): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    let until = now() + budgetMs;
    const timeout = new Promise<false>(resolve => {
      tighten = () => {
        clearTimeout(timer);
        until = Math.min(until, expires - 150, fast ? now() + 1000 : Infinity);
        timer = setTimeout(() => resolve(false), Math.max(0, until - now()));
      };
      tighten();
    });
    try { return await Promise.race([work.then(() => true, () => false), timeout]); }
    finally { clearTimeout(timer); tighten = undefined; }
  }

  let flushUntil = 0;
  // One window can own only one post-quit action. Late responses from
  // another dialog must not replace an in-flight or ordinary close.
  let intent: "restart" | { install(): Promise<void>; finish(installed: boolean): void } | undefined;
  let commitRestart: RestartCommit | undefined;
  function clearIntent(): void {
    commitRestart = undefined;
    if (intent && intent !== "restart") intent.finish(false);
    intent = undefined;
  }
  function resume(): void {
    clearIntent();
    validLeave = undefined;
    for (const editor of windows()) if (!group?.switching || editor === win) unlockEditor(editor);
    runtime.reports?.pause(false);
    login?.resume();
  }
  function canRequest(): boolean {
    return !updateLocked(runtime) && !group?.closingOne && !group?.switching && !closing && !intent && !win.isDestroyed() && getState().quit.phase === "Idle";
  }
  restartRequests.set(win, commit => {
    if (!canRequest()) return;
    if (!primary()) return requestRestart(windows()[0]!, commit);
    commitRestart = commit;
    intent = "restart";
    try { app.quit(); } catch { resume(); }
  });
  function idleForUpdate(onBusy?: () => void): boolean {
    try {
      if (canRestartForUpdate({
        direct: downloads.directCount, children: downloads.children.size, saving: downloads.pending !== undefined || downloads.saveCount > 0,
        connecting: connectingAgent(), changing: hasAgentChanges(),
      })) return true;
    } catch { /* Unknown activity must keep the window open. */ }
    onBusy?.();
    try {
      if (downloads.offerInterruptedDownload?.()) return false;
    } catch { /* Fall back to the generic notice. */ }
    const message = zh
      ? "更新已暂停，暂时无法确认下载和 Agent 操作均已结束。请等操作完成后，在「帮助」中再次检查更新。"
      : "Update paused. Downloads or agent operations may still be running. Once they finish, check for updates again in Help.";
    try { fireAndLog(dialog.showMessageBox(win, { message }), "update_busy"); }
    catch { /* A failed notice must still veto the close. */ }
    return false;
  }
  const hideEditor = attachEditorHide(win);
  async function closeOne(action: "close" | "hide"): Promise<void> {
    const own = group?.editors.get(win);
    if (!group || !own || group.closingOne) return;
    group.closingOne = true;
    try {
      cancelLeave(win);
      // Hiding keeps the editor, pending sign-in and transfers alive.
      if (action === "hide") {
        const choice = await confirmLeave(win, undefined, undefined, "hide");
        if (choice !== "cancel" && !win.isDestroyed() && getState().quit.phase === "Idle") hideEditor();
        return;
      }
      const permission = await lockForLeave(win, undefined, true);
      if (!permission || win.isDestroyed() || getState().quit.phase !== "Idle") return;
      try { profile.flushStorageData(); }
      catch {
        await dialog.showMessageBox(win, { message: (zh ? projectText.zh : projectText.en).saveFailed });
        return;
      }
      if (!await permission.snapshot.valid(true, true) || getState().quit.phase !== "Idle") {
        if (permission.decision === "discard") notifyLeaveCancelled(win);
        return;
      }
      const revision = own.admissions;
      if (!confirmDownloads(win, own, false, true)) {
        if (own.admissions !== revision) notifyLeaveCancelled(win);
        return;
      }
      if (!permission.snapshot.current() || getState().quit.phase !== "Idle") return notifyLeaveCancelled(win);
      own.closing = true;
      retainTransfers(runtime, own);
      for (const child of own.children) fireAndLog(stopChild(child, 1500), "download_stop");
      win.destroy();
    } finally {
      group.closingOne = false;
      if (action === "close" && !group.switching) unlockEditor(win);
    }
  }
  registerEditor(runtime, {
    win, switching: () => !!group?.closingOne || !!group?.switching || closing || !!intent || !!login?.switching?.(), idle: idleForUpdate,
    retire() { downloads.closing = true; downloads.disposeFeedback(); win.destroy(); },
  });
  let validLeave: (() => boolean) | undefined;
  guardClose(win, runtime, (until, valid) => { flushUntil = until; validLeave = valid; begin(false); }, resume, {
    locked: () => updateLocked(runtime), restarting: () => intent === "restart",
  }, { confirm: () => confirmDownloads(win, downloads), revision: () => downloads.admissions ?? 0 },
  group && { windows, busy: () => group.closingOne || group.switching && group.editors.size > 1,
    closeOne: action => fireAndLog(closeOne(action), "close_window") });

  function begin(system: boolean, discard = false): void {
    if (getState().quit.phase === "Terminated") return;
    if (system && (fast || (!primary() && !closing))) return;
    runtime.reports?.pause(true);
    if (system) { cancelUpdateRestart(runtime); clearIntent(); }
    if (system || !closing) {
      fast = system;
      expires = Math.min(expires, now() + (fast ? 3000 : quitBudgetMs));
      clearTimeout(deadline);
      deadline = setTimeout(() => app.exit(1), Math.max(0, expires - now()));
      if (closing) {
        dispatch({ type: "QUIT_REQUESTED", reason: "os-session-end", webContentsIds: [], monotonicNowMs: now() });
        tighten?.();
        expedite.abort();
      }
    }
    if (closing) return;
    closing = downloads.closing = true;
    fireAndLog(shutdown(discard).catch(() => { clearIntent(); app.exit(1); }), "shutdown");
  }
  win.on("query-session-end", () => begin(true));
  win.on("session-end", () => begin(true));
  function systemQuit(event?: Electron.Event): void { event?.preventDefault(); begin(true); }
  function allClosed(): void {
    if (!closing) setImmediate(() => app.quit());
  }
  function willQuit(event: Electron.Event): void {
    if (!primary()) return;
    if (getState().quit.phase === "Terminated") return;
    event.preventDefault();
    begin(false);
  }
  powerMonitor.on("shutdown", systemQuit);
  app.on("window-all-closed", allClosed);
  app.on("will-quit", willQuit);
  win.once("closed", () => {
    restartRequests.delete(win);
    updateRequests.delete(win);
    if (closing) return;
    clearIntent();
    powerMonitor.off("shutdown", systemQuit);
    app.off("window-all-closed", allClosed);
    app.off("will-quit", willQuit);
  });

  function failed(attempt: number): void {
    clearIntent();
    clearTimeout(deadline);
    expires = Infinity;
    dispatch({ type: "QUIT_FLUSH_FAILED", attempt, monotonicNowMs: now() });
    unlockEditor(win);
    let choice = 0;
    try {
      choice = dialog.showMessageBoxSync(win, {
        type: "none", defaultId: 0, cancelId: 0,
        message: zh ? "无法保存本地数据。退出可能会丢失更改。" : "Local data could not be saved. Quitting may lose changes.",
        buttons: zh ? ["继续编辑", "重试", "放弃更改并退出"] : ["Keep editing", "Retry", "Discard and quit"],
      });
    } catch { /* Keep the editor open. */ }
    closing = downloads.closing = false;
    if (choice === 1 || choice === 2) begin(false, choice === 2);
    else resume();
  }

  async function shutdown(discard: boolean): Promise<void> {
    if (fast || getState().quit.phase === "Idle") {
      const started = now();
      const effects = dispatch({ type: "QUIT_REQUESTED", reason: fast ? "os-session-end" : prevalidated ? "auto-update" : "user-quit", webContentsIds: [], monotonicNowMs: started });
      flushUntil = flushDeadline(effects, started);
    }
    const { attempt } = getState().quit;
    let ok = true;
    const interactive = !fast && !view.isDestroyed();
    if (interactive) for (const editor of windows()) lockEditor(editor);
    // The system does not wait for a question. Save what the page still can.
    // The local store shares the same second, so the page gets half of it.
    if (fast) await within(Promise.all(windows().map(editor => flushDrafts(editor.webContents, 500))), 500);
    if (!discard && !prevalidated) {
      if (login && !await within(login.settle(), flushUntil - now())) ok = false;
      try { profile.flushStorageData(); } catch { ok = false; }
      if (flushStore(runtime, Math.min(flushUntil, expires - 150)) !== "complete") ok = false;
      if (interactive && ok && !await within(Promise.resolve().then(() => profile.cookies.flushStore()), flushUntil - now())) ok = false;
    }
    if (!discard && !ok && interactive && !fast) return failed(attempt);
    if (!fast && !prevalidated && validLeave && !validLeave()) {
      clearTimeout(deadline);
      expires = Infinity;
      dispatch({ type: "QUIT_FLUSH_FAILED", attempt, monotonicNowMs: now() });
      closing = downloads.closing = false;
      return resume();
    }
    const drain = completeStage(runtime, attempt, "flush-drafts").find(effect => effect.type === "DRAIN_IO");
    downloads.disposeFeedback();
    const children = downloads.children;
    const pending = downloads.pending;
    if (interactive) for (const editor of windows()) if (!editor.isDestroyed()) editor.destroy();
    const stopping = Promise.allSettled([
      ...Array.from(children, child => stopChild(child, fast ? 200 : 1500, expedite.signal)),
      pending,
    ]).then(results => { if (results.some(result => result.status === "rejected")) ok = false; });
    if (!interactive && !await within(Promise.resolve().then(() => profile.cookies.flushStore()), drain?.budgetMs ?? 0)) ok = false;
    const stop = completeStage(runtime, attempt, "drain-io").find(effect => effect.type === "STOP_PROCESSES");
    const stopUntil = now() + (stop?.budgetMs ?? 0);
    if (!await within(stopping, stop?.budgetMs ?? 0)) ok = false;
    // An ordinary quit can leave a recovery backup. Never install over unfinished cleanup.
    const settled = !fast && await within(drainAgentChanges(), stopUntil - now());
    if (!settled) stopAgentCleanup();
    dispatch({ type: "QUIT_AGENT_CLEANUP", attempt, settled, monotonicNowMs: now() });
    const install = completeStage(runtime, attempt, "stop-processes")
      .some(effect => effect.type === "QUIT_AND_INSTALL" && effect.installUpdate && effect.attempt === attempt);
    runtime.appScope.dispose("shell_shutdown");
    const terminated = getState().quit.phase === "Terminated";
    let installFailure: { error: unknown } | undefined;
    const commit = commitRestart;
    const restart = intent === "restart" && !install && interactive && !discard;
    if (ok && terminated && !fast && install && typeof intent === "object") {
      const update = intent;
      clearTimeout(deadline);
      expires = Infinity;
      try {
        await update.install();
        update.finish(true);
        intent = undefined;
      } catch (error) {
        clearIntent();
        runtime.reports?.record("update.install", error);
        installFailure = { error };
      }
    } else clearIntent();
    // Resolve the install decision before waiting for the updater's finally.
    // Ordinary quit also aborts preparations in any retired account window.
    // The journal has its own 450 ms deadline. Do not delay updater cleanup
    // or turn a lost diagnostic into a failed quit or installation.
    await within(Promise.all([
      // drainUpdates synchronously records cancellation before finish closes
      // the journal. The two bounded cleanup operations still run together.
      drainUpdates(),
      runtime.reports?.finish(ok && terminated),
    ]), 2500);
    clearTimeout(deadline);
    if (!ok || !terminated) app.exit(1);
    else if (fast) app.exit(0);
    else {
      if (installFailure) await reportInstallFailure(installFailure.error);
      else if (restart) {
        try {
          // Never persist a switch on veto, interrupted flush or system shutdown.
          commit?.();
          app.relaunch(app.isPackaged ? { args: [] } : {});
        } catch {
          const text = zh ? cloudCopy.zh : cloudCopy.en;
          dialog.showErrorBox(text.restartFailed, text.reopen);
        }
      }
      app.quit();
    }
  }

  const upgrade: QuitForUpdate = (install, recheck, previewConfirmed, onBusy) => new Promise((resolve, reject) => {
    if (!canRequest() || !idleForUpdate(onBusy) || !recheck) return resolve(false);
    void prepareRestart(runtime, win, recheck, others => {
      for (const editor of others) editor.retire();
      intent = { install, finish: resolve };
      prevalidated = true;
      begin(false);
    }, { previewConfirmed, onBusy }).then(started => { if (!started) resolve(false); }, reject);
  });
  updateRequests.set(win, upgrade);
  // A single live window owns the process timers and OS shutdown escalation.
  return (install, recheck, previewConfirmed, onBusy) => {
    const owner = windows()[0];
    if (!owner || win.isDestroyed()) return Promise.resolve(false);
    return updateRequests.get(owner)?.(install, recheck, previewConfirmed, onBusy) ?? Promise.resolve(false);
  };
}
