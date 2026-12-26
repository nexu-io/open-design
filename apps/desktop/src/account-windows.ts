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
import { attachDownloads } from "./downloads.js";
import { attachUpdater } from "./updater.js";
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
  createWindow: (profile: Session, login: (switchAccount?: boolean) => void, ready: () => boolean) => { win: BrowserWindow; open: () => void },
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
  const lifecycle = new EventEmitter();
  const idle = (): boolean => runtime.getState().quit.phase === "Idle";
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

  function create(profile: Session) {
    const { win, open } = createWindow(profile, login, () => !signingIn && idle());
    const downloads = attachDownloads(win, runtime.manifest.storageOrigins);
    let suspendedAccount: string | null = null;
    const cancel = (): void => signingIn?.abort();
    app.on("before-quit", cancel);
    win.on("close", cancel);
    win.once("closed", () => app.off("before-quit", cancel));
    const quitForUpdate = attachQuit(win, runtime, downloads, {
      async settle() { cancel(); await committing; },
      resume() {
        if (!win.isDestroyed()) {
          win.setEnabled(true);
          lifecycle.emit("resume");
        }
      },
    });
    attachUpdater(win, runtime, quitForUpdate);
    function login(switchAccount = false): void {
      if (signingIn || !idle() || win.isDestroyed()) return;
      cancelMenuNavigation(win);
      signingIn = new AbortController();
      fireAndLog(change(signingIn.signal, switchAccount).catch(() => {
        if (!win.isDestroyed() && idle()) dialog.showErrorBox(displayName, zh ?
          "无法切换账号。请检查本地存储后重试。" : "Cannot switch accounts. Check local storage and retry.");
      }).finally(() => { signingIn = undefined; }), "sign-in");
    }

    async function change(signal: AbortSignal, switchAccount: boolean): Promise<void> {
      const candidate = await requestLogin(win, zh, signal, switchAccount);
      if (!candidate || signal.aborted || !idle()) return;
      const session = runtime.getState().session;
      if (session.phase === "Active" && session.activeAccountId === candidate.accountId) {
        // requestLogin already verified the identity in a separate partition.
        // Refresh the cookie in place and let quit wait for the write.
        committing = candidate.commit(profile);
        try { await committing; }
        finally { committing = undefined; }
        if (signal.aborted || !idle() || win.isDestroyed()) return;
        const view = win.webContents;
        const url = view.getURL();
        // An old-cookie request can navigate again to local recovery. Bound the
        // entire wait so a stalled document cannot block another sign-in.
        if (view.isLoadingMainFrame()) {
          const until = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
          win.once("closed", cancel);
          try {
            do {
              await once(view, "did-stop-loading", { signal: until });
              if (until.aborted || !idle() || win.isDestroyed()) return;
            } while (view.isLoadingMainFrame());
          } catch { return; }
          finally { win.off("closed", cancel); }
        }
        const current = view.getURL();
        if (!isStudioSite(current)) return resumeExpiredStudio(view);
        if (current !== url) return;
        const decision = await confirmLeave(win, undefined, signal);
        if (decision === "cancel" || signal.aborted || !idle() || win.isDestroyed() || view.getURL() !== url) return;
        if (decision === "discard") {
          const allow = (event: Electron.Event): void => event.preventDefault();
          view.once("will-prevent-unload", allow);
          view.once("did-stop-loading", () => view.off("will-prevent-unload", allow));
        }
        view.reload();
        return;
      }
      const decision = await confirmLeave(win, undefined, signal);
      if (decision === "cancel" || signal.aborted || !idle()) return;
      const returning = suspendedAccount === candidate.accountId;
      if (!returning && !confirmDownloads(win, downloads, true)) return;
      if (signal.aborted || !idle() || win.isDestroyed()) return;
      const previous = runtime.getState().session.activeAccountId;
      const target = deriveAccountKey(candidate.accountId);
      let next = { win, open };
      let retired = false;
      // Block new admissions, but keep existing transfers alive until commit and hydration succeed.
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
        if (decision === "discard") win.webContents.once("will-prevent-unload", allow);
        try { await win.loadURL(interim); }
        finally { if (!win.isDestroyed()) win.webContents.off("will-prevent-unload", allow); }
        if (win.isDestroyed()) return;
        if (win.webContents.getURL() !== interim) throw Error("Editor still active");
        retired = true;
        suspendedAccount ??= previous;
        win.webContents.navigationHistory.clear();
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
        const replace = (): void => {
          next = create(destination);
          win.destroy();
          next.win.show();
        };
        if (destination !== profile && !downloads.directCount && !downloads.pending) replace();
        if (!await hydrate(effects, candidate.accountId, next.win)) return;
        const mapping = file.read()!.data;
        file.write({ ...mapping, owner: mapping.owner ?? target, active: candidate.accountId });
        if (returning) downloads.restore();
        else if (next.win === win) {
          if (destination !== profile) replace();
          else downloads.disposeFeedback();
          for (const child of downloads.children) fireAndLog(stopChild(child, 1500), "download_stop");
        }
        suspendedAccount = null;
        if (deferDisconnect) fireAndLog(profile.closeAllConnections(), "profile_disconnect");
        next.open();
      } catch (error) {
        if (!await waitForIdle(next.win)) return;
        if (!retired && previous) {
          // The old document is intact. Retarget the drain to restore its projection.
          const effects = start(previous);
          await hydrate(runtime.getState().session.phase === "Draining" ? drained() : effects, previous, win);
          throw error;
        }
        start(null);
        if (runtime.getState().session.phase === "Draining") drained();
        if (!retired) throw error;
        await next.win.loadURL(recovery);
        const mapping = file.read()!.data;
        if (mapping.active) file.write({ ...mapping, active: null });
      } finally {
        if (!retired && !suspendedAccount) downloads.restore();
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
