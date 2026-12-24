import { app, type BrowserWindow, dialog, session, type Session } from "electron";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { deriveAccountKey, fireAndLog, SafeJsonFile } from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";
import { attachDownloads } from "./downloads.js";
import { attachQuit } from "./quit.js";
import { confirmLeave } from "./close.js";
import { flushStore } from "./shutdown.js";
import { requestLogin } from "./login-action.js";

const schema = z.strictObject({
  guest: z.string().uuid(),
  owner: z.string().regex(/^[0-9a-f]{24}$/).nullable(),
  active: z.string().min(1).nullable(),
});
const now = (): number => Math.round(performance.now());

async function activate(runtime: DesktopShellRuntime, targetAccountId: string): Promise<void> {
  let effects = runtime.dispatch({ type: "ACCOUNT_SWITCH", targetAccountId, monotonicNowMs: now() });
  if (runtime.getState().session.phase === "Draining") {
    // The previous window and its listeners were already flushed and revoked.
    effects = runtime.dispatch({ type: "SESSION_DRAIN_COMPLETE", monotonicNowMs: now() });
  }
  const hydrate = effects.find(effect => effect.type === "HYDRATE_ACCOUNT");
  if (hydrate) await runtime.runAccountEffect(hydrate);
  const current = runtime.getState().session;
  if (current.phase !== "Active" || current.activeAccountId !== targetAccountId) throw new Error("Account unavailable");
}

export async function openAccountWindows(
  root: string, runtime: DesktopShellRuntime,
  createWindow: (profile: Session, login: () => void) => { win: BrowserWindow; open: () => void },
): Promise<void> {
  const file = new SafeJsonFile({
    filePath: join(root, "studio-profiles.json"), schema, currentReaderVersion: 1, currentWriterVersion: 1,
  });
  // Never assign the old mixed studio-v1 storage to an unverified account.
  let state = file.read()?.data ?? file.write({ guest: randomUUID(), owner: null, active: null }).data;
  const zh = app.getLocale().startsWith("zh");
  let signingIn: AbortController | undefined;
  let committing: Promise<void> | undefined;
  let deferred: (() => Promise<void>) | undefined;
  const idle = (): boolean => runtime.getState().quit.phase === "Idle";

  function create(key: string | null) {
    // Studio assigns anonymous drafts to the first confirmed identity. Pin
    // that key to the guest partition instead of copying live IndexedDB files.
    const partition = !key || !state.owner || key === state.owner ? "guest-" + state.guest : key;
    const profile = session.fromPartition("persist:studio-v2-" + partition);
    const { win, open } = createWindow(profile, login);
    const downloads = attachDownloads(win, runtime.manifest.storageOrigins);
    const cancel = (): void => signingIn?.abort();
    app.on("before-quit", cancel);
    win.on("close", cancel);
    win.once("closed", () => app.off("before-quit", cancel));
    attachQuit(win, runtime, downloads, {
      async settle() { cancel(); await committing; },
      resume() {
        if (!win.isDestroyed()) win.setEnabled(true);
        const action = deferred;
        deferred = undefined;
        if (action) fireAndLog(action(), "resume-sign-in");
      },
    });
    function login(): void {
      if (signingIn || !idle() || win.isDestroyed()) return;
      signingIn = new AbortController();
      fireAndLog(change(signingIn.signal).catch(() => {
        if (!win.isDestroyed() && idle()) dialog.showErrorBox("Open Design", zh ?
          "无法切换账号。请检查本地存储后重试。" : "Cannot switch accounts. Check local storage and retry.");
      }).finally(() => { signingIn = undefined; }), "sign-in");
    }

    async function change(signal: AbortSignal): Promise<void> {
      const candidate = await requestLogin(win, zh, signal);
      if (!candidate || signal.aborted || !idle()) return;
      if (downloads.pending) {
        dialog.showErrorBox("Open Design", zh ? "请在下载完成后重新登录。" : "Sign in again when the download finishes.");
        return;
      }
      const decision = await confirmLeave(win, undefined, signal);
      if (decision === "cancel" || signal.aborted || !idle()) return;
      win.setEnabled(false);
      try {
        profile.flushStorageData();
        await profile.cookies.flushStore();
        if (signal.aborted || !idle() || win.isDestroyed()) return;
        if (downloads.pending || flushStore(runtime, now() + 2000) !== "complete") throw new Error("Storage busy");
        const target = deriveAccountKey(candidate.accountId);
        let next = { win, open };
        if (!state.owner || key === target || (!key && state.owner === target)) {
          // Studio stores the guest's pending intent in sessionStorage. Retire
          // the document while preserving this tab's storage namespace.
          const interim = "data:text/html;charset=utf-8," + encodeURIComponent(
            `<meta http-equiv="Content-Security-Policy" content="default-src 'none'"><p>${zh ? "正在登录…" : "Signing in…"}</p>`);
          const allow = (event: Electron.Event): void => event.preventDefault();
          if (decision === "discard") win.webContents.once("will-prevent-unload", allow);
          try { await win.loadURL(interim); }
          finally { if (!win.isDestroyed()) win.webContents.off("will-prevent-unload", allow); }
          if (win.isDestroyed() || signal.aborted || !idle() || win.webContents.getURL() !== interim) return;
          win.webContents.navigationHistory.clear();
          if (!state.owner) state = file.write({ ...state, owner: target }).data;
        } else {
          next = create(target);
          win.destroy();
          next.win.show();
        }
        if (!win.isDestroyed() && idle()) win.setEnabled(true);
        async function publish(success: boolean): Promise<void> {
          if (next.win.isDestroyed()) return;
          // The kernel suspends new account switches while a quit flush runs.
          // Publish once if that quit is subsequently cancelled.
          if (!idle()) {
            deferred = () => publish(success);
            return;
          }
          if (success) {
            try {
              await activate(runtime, targetId);
              next.open();
              return;
            } catch { /* Keep the new partition off Studio until activation succeeds. */ }
          }
          const message = zh ? "登录未完成，请从菜单重新登录。" : "Sign-in incomplete. Retry from the menu.";
          await next.win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(
            `<meta http-equiv="Content-Security-Policy" content="default-src 'none'"><p>${message}</p>`));
        }
        const targetId = candidate.accountId;
        committing = candidate.commit(next.win.webContents.session).then(() => {
          state = file.write({ ...state, active: targetId }).data;
        });
        try {
          await committing;
        } catch {
          return publish(false);
        } finally { committing = undefined; }
        await publish(true);
      } finally {
        if (!win.isDestroyed() && idle()) win.setEnabled(true);
      }
    }
    return { win, open };
  }

  if (state.active) await activate(runtime, state.active);
  const initial = create(state.active ? deriveAccountKey(state.active) : null);
  initial.win.show();
  initial.open();
}
