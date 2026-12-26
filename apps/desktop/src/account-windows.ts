import { retryStartup } from "./startup-storage.js";
import { useChinese } from "./native-options.js";
import { displayName } from "./next-identity.js";
import { app, type BrowserWindow, dialog, session, type Session } from "electron";
import { EventEmitter, once } from "node:events";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { deriveAccountKey, fireAndLog, SafeJsonFile } from "@open-design/desktop-adapters";
import type { KernelEffect } from "@open-design/desktop-core";
import type { DesktopShellRuntime } from "./main.js";
import { attachProjectWindows } from "./project-windows.js";
import { desktopJobs } from "./desktop-jobs.js";
import { nativeProgress } from "./job-feedback.js";
import { allDownloads, retainTransfers, type Editors } from "./window-downloads.js";
import { attachDownloads } from "./downloads.js";
import { attachUpdater } from "./updater.js";
import { updateLocked } from "./update-restart.js";
import { attachQuit, confirmDownloads, stopChild } from "./quit.js";
import { cancelMenuNavigation } from "./menu-navigation.js";
import { confirmLeave } from "./close.js";
import { flushStore } from "./shutdown.js";
import { requestLogin } from "./login-action.js";
import { isStudioSite, resumeExpiredStudio, studio } from "./studio.js";

const schema = z.strictObject({
  guest: z.string().uuid(),
  owner: z.string().regex(/^[0-9a-f]{24}$/).nullable(),
  active: z.string().min(1).nullable(), // Last successfully hydrated account, for startup only.
});
const now = (): number => Math.round(performance.now());
const localPage = (message: string): string => "data:text/html;charset=utf-8," + encodeURIComponent(
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'"><p>${message}</p>`);

export async function openAccountWindows(
  root: string, runtime: DesktopShellRuntime,
  createWindow: (profile: Session, login: (switchAccount?: boolean) => void, ready: () => boolean) => { win: BrowserWindow; open: (url?: string) => void },
): Promise<void> {
  const file = new SafeJsonFile({
    filePath: join(root, "studio-profiles.json"), schema, currentReaderVersion: 1, currentWriterVersion: 1,
  });
  let initial;
  for (;;) {
    try {
      initial = file.read()?.data ?? file.write({ guest: randomUUID(), owner: null, active: null }).data;
      break;
    } catch (error) {
      if (!await retryStartup(error, root)) throw error;
    }
  }
  const zh = useChinese();
  const recovery = localPage(zh ? "登录未完成，请从菜单重新登录。" : "Sign-in incomplete. Retry from the menu.");
  const interim = localPage(zh ? "正在登录…" : "Signing in…");
  let signingIn: AbortController | undefined;
  let committing: Promise<void> | undefined;
  const cancel = (): void => signingIn?.abort();
  app.on("before-quit", cancel);
  runtime.appScope.addCleanup(() => { app.off("before-quit", cancel); });
  const lifecycle = new EventEmitter();
  const jobs = desktopJobs(runtime);
  const idle = (): boolean => !updateLocked(runtime) && runtime.getState().quit.phase === "Idle";
  const start = (targetAccountId: string | null) =>
    runtime.dispatch({ type: "ACCOUNT_SWITCH", targetAccountId, monotonicNowMs: now() });
  const drained = () => runtime.dispatch({ type: "SESSION_DRAIN_COMPLETE", monotonicNowMs: now() });

  // Only the kernel owns the pending account and replays interrupted completions.
  // A window waiting for quit cancellation may continue only while it still exists.
  function waitForIdle(win: BrowserWindow): Promise<boolean> {
    if (win.isDestroyed() || idle()) return Promise.resolve(!win.isDestroyed());
    return new Promise(resolve => {
      function settle(): void {
        win.off("closed", settle);
        lifecycle.off("resume", settle);
        resolve(!win.isDestroyed() && idle());
      }
      win.once("closed", settle);
      lifecycle.once("resume", settle);
    });
  }

  function profileFor(key: string | null): Session {
    const { guest, owner } = file.read()!.data;
    const partition = !key || !owner || key === owner ? "guest-" + guest : key;
    return session.fromPartition("persist:studio-v2-" + partition);
  }

  async function hydrate(effects: readonly KernelEffect[], id: string, win: BrowserWindow): Promise<boolean> {
    const load = effects.find(effect => effect.type === "HYDRATE_ACCOUNT");
    if (load) await runtime.runAccountEffect(load);
    if (!await waitForIdle(win)) return false;
    const current = runtime.getState().session;
    if (current.phase !== "Active" || current.activeAccountId !== id) throw Error("Account unavailable");
    return true;
  }

  function create(profile: Session, group = {
    editors: new Map() as Editors, owners: new Map<BrowserWindow, string | undefined>(),
    closingOne: false, switching: false, suspendedAccount: null as string | null,
  }): { win: BrowserWindow; open(url?: string): void } {
    const ready = () => !signingIn && !group.closingOne && idle();
    const { win, open } = createWindow(profile, login, ready);
    const editors = group.editors;
    const bar = nativeProgress(win);
    jobs?.attach(win, bar);
    editors.set(win, attachDownloads(win, runtime.manifest.storageOrigins, runtime, bar));
    const downloads = allDownloads(editors, runtime);
    const detachProjects = attachProjectWindows(win, zh, group.owners, () => ready() && !runtime.getState().boot.safeModeActive &&
      isStudioSite(win.webContents.getURL()) && !group.suspendedAccount &&
      ["Active", "SignedOut"].includes(runtime.getState().session.phase),
      () => create(profile, group));
    win.on("close", () => { if (editors.size === 1) cancel(); });
    win.once("closed", () => {
      detachProjects();
      editors.delete(win);
    });
    const quitForUpdate = attachQuit(win, runtime, downloads, {
      switching: () => !!signingIn || !!committing,
      async settle() { cancel(); await committing; },
      resume() {
        if (!win.isDestroyed()) {
          win.setEnabled(true);
          lifecycle.emit("resume");
        }
      },
    }, group);
    attachUpdater(win, runtime, quitForUpdate);
    function login(switchAccount = false): void {
      if (!ready() || win.isDestroyed()) return;
      for (const editor of editors.keys()) cancelMenuNavigation(editor);
      signingIn = new AbortController();
      win.once("close", cancel);
      fireAndLog(change(signingIn.signal, switchAccount).catch(() => {
        if (!win.isDestroyed() && idle()) dialog.showErrorBox(displayName, zh ?
          "无法切换账号。请检查本地存储后重试。" : "Cannot switch accounts. Check local storage and retry.");
      }).finally(() => {
        win.off("close", cancel);
        signingIn = undefined;
        group.switching = false;
        if (idle()) for (const editor of editors.keys()) editor.setEnabled(true);
      }), "sign-in");
    }

    async function change(signal: AbortSignal, switchAccount: boolean): Promise<void> {
      const candidate = await requestLogin(win, zh, signal, switchAccount);
      if (!candidate || signal.aborted || !idle()) return;
      const session = runtime.getState().session;
      if (session.phase === "Active" && session.activeAccountId === candidate.accountId) {
        // requestLogin already verified the identity in a separate partition.
        // A verified refresh belongs to all siblings. Only quitting the group
        // should cancel it, even when the initiating editor closes.
        win.off("close", cancel);
        committing = candidate.commit(profile);
        try { await committing; }
        finally { committing = undefined; }
        await Promise.all([...editors.keys()].map(async editor => {
          if (signal.aborted || !idle() || editor.isDestroyed()) return;
          const view = editor.webContents;
          const url = view.getURL();
          // An old-cookie request can navigate again to local recovery. Bound the
          // entire wait so a stalled document cannot block another sign-in.
          if (view.isLoadingMainFrame()) {
            const closed = new AbortController();
            const stopWaiting = () => closed.abort();
            const until = AbortSignal.any([signal, closed.signal, AbortSignal.timeout(5000)]);
            editor.once("closed", stopWaiting);
            try {
              do {
                await once(view, "did-stop-loading", { signal: until });
                if (until.aborted || !idle() || editor.isDestroyed()) return;
              } while (view.isLoadingMainFrame());
            } catch { return; }
            finally { editor.off("closed", stopWaiting); }
          }
          const current = view.getURL();
          if (!isStudioSite(current)) return resumeExpiredStudio(view);
          if (current !== url) return;
          const decision = await confirmLeave(editor, undefined, signal);
          if (decision === "cancel" || signal.aborted || !idle() || editor.isDestroyed() || view.getURL() !== url) return;
          if (decision === "discard") {
            const allow = (event: Electron.Event): void => event.preventDefault();
            view.once("will-prevent-unload", allow);
            view.once("did-stop-loading", () => view.off("will-prevent-unload", allow));
          }
          view.reload();
        }));
        return;
      }
      const decisions = new Map<BrowserWindow, "allow" | "discard">();
      for (const editor of editors.keys()) {
        const decision = await confirmLeave(editor, undefined, signal);
        if (decision === "cancel" || signal.aborted || !idle()) return;
        decisions.set(editor, decision);
        if (editors.size > 1) editor.setEnabled(false);
      }
      const returning = group.suspendedAccount === candidate.accountId;
      if (!returning && !confirmDownloads(win, downloads, true)) return;
      if (signal.aborted || !idle() || win.isDestroyed()) return;
      const previous = runtime.getState().session.activeAccountId;
      const target = deriveAccountKey(candidate.accountId);
      let next = { win, open };
      let retired = false;
      // Block new admissions, but keep existing transfers alive until commit and hydration succeed.
      group.switching = true;
      jobs?.clearAll();
      downloads.suspend();
      win.setEnabled(false);
      try {
        let effects = start(candidate.accountId);
        const flush = effects.find(effect => effect.type === "FLUSH_SQLITE");
        const until = now() + (flush?.budgetMs ?? 2000);
        profile.flushStorageData();
        await profile.cookies.flushStore();
        if (!await waitForIdle(win)) return;
        if (flushStore(runtime, until) !== "complete") throw Error("Storage busy");

        // Revoke the outgoing editor without losing the guest tab's sessionStorage.
        // The local document also keeps quit and recovery available during commit.
        const allow = (event: Electron.Event): void => event.preventDefault();
        for (const [editor, decision] of decisions) {
          if (decision === "discard") editor.webContents.once("will-prevent-unload", allow);
          try { await editor.loadURL(interim); }
          finally { if (!editor.isDestroyed()) editor.webContents.off("will-prevent-unload", allow); }
          if (editor.isDestroyed()) return;
          if (editor.webContents.getURL() !== interim) throw Error("Editor still active");
          editor.webContents.navigationHistory.clear();
        }
        retired = true;
        group.suspendedAccount ??= previous;
        if (!await waitForIdle(win)) return;
        if (effects.some(effect => effect.type === "REVOKE_ACCOUNT_SCOPE")) {
          effects = drained();
        }
        let deferDisconnect = false;
        if (effects.some(effect => effect.type === "CLEAR_SESSION_PARTITIONS")) {
          // Retire the restart pointer in the same turn as the kernel. A quit
          // may complete while Chromium disconnects the old network session.
          file.write({ ...file.read()!.data, active: null });
          deferDisconnect = downloads.directCount > 0;
          if (!deferDisconnect) await profile.closeAllConnections();
          if (!await waitForIdle(win)) return;
        }
        const destination = profileFor(target);
        win.setEnabled(true);
        committing = candidate.commit(destination);
        try { await committing; }
        finally { committing = undefined; }
        if (!await waitForIdle(win)) return;
        // Preserve the normal window binding order unless retiring the old
        // window would cancel a transfer before hydration can fail.
        const retire = (): void => {
          for (const [editor, own] of editors) {
            if (destination !== profile || editor !== win) retainTransfers(runtime, own);
          }
          for (const child of downloads.children) fireAndLog(stopChild(child, 1500), "download_stop");
        };
        const replace = (): void => {
          retire();
          next = create(destination);
          for (const editor of decisions.keys()) editor.destroy();
          next.win.show();
        };
        if (destination !== profile && !downloads.directCount && !downloads.pending) replace();
        if (!await hydrate(effects, candidate.accountId, next.win)) return;
        const mapping = file.read()!.data;
        file.write({ ...mapping, owner: mapping.owner ?? target, active: candidate.accountId });
        if (returning) {
          downloads.restore();
          for (const editor of editors.keys()) if (editor !== win) {
            fireAndLog(editor.loadURL(studio), "restore_editor");
          }
        } else if (next.win === win) {
          if (destination !== profile) replace();
          else {
            retire();
            downloads.disposeFeedback();
            for (const editor of decisions.keys()) if (editor !== win) editor.destroy();
          }
        }
        group.suspendedAccount = null;
        if (deferDisconnect) fireAndLog(profile.closeAllConnections(), "profile_disconnect");
        next.open();
      } catch (error) {
        if (!await waitForIdle(next.win)) return;
        if (!retired && previous) {
          // A failed sibling navigation may leave only some editors on the interim page.
          const effects = start(previous);
          await hydrate(runtime.getState().session.phase === "Draining" ? drained() : effects, previous, win);
          for (const editor of editors.keys()) if (editor.webContents.getURL() === interim) await editor.loadURL(studio);
          throw error;
        }
        start(null);
        if (runtime.getState().session.phase === "Draining") drained();
        if (!retired) {
          for (const editor of editors.keys()) if (editor.webContents.getURL() === interim) await editor.loadURL(studio);
          throw error;
        }
        for (const editor of editors.keys()) if (editor !== next.win) await editor.loadURL(recovery);
        await next.win.loadURL(recovery);
        const mapping = file.read()!.data;
        if (mapping.active) file.write({ ...mapping, active: null });
      } finally {
        if (!retired && !group.suspendedAccount) downloads.restore();
        if (!next.win.isDestroyed() && idle()) next.win.setEnabled(true);
      }
    }
    return { win, open };
  }

  const profile = profileFor(initial.active ? deriveAccountKey(initial.active) : null);
  const effects = initial.active ? start(initial.active) : [];
  const first = create(profile);
  first.win.show();
  if (initial.active) {
    try {
      if (await hydrate(effects, initial.active, first.win)) first.open();
      return;
    } catch {
      start(null);
      file.write({ ...initial, active: null });
    }
  } else if (!initial.owner) {
    // A process can die between Chromium committing a cookie and the ownership write.
    await profile.cookies.remove(studio, "om_session");
    if (await waitForIdle(first.win)) first.open();
    return;
  }

  if (!await waitForIdle(first.win)) return;
  try {
    runtime.reports?.record("failed");
    await first.win.loadURL(recovery);
  } catch (error) {
    // Destroying the window during quit aborts its pending navigation.
    if (!first.win.isDestroyed()) throw error;
  }
}
