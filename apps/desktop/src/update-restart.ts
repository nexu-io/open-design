import type { BrowserWindow } from "electron";
import type { DesktopShellRuntime } from "./main.js";
import { confirmLeave, isCloseProbe } from "./close.js";
import { ChildFrames, type FrameConsent } from "./child-frames.js";
import { hasUnsent } from "./unsent.js";
import { flushStore } from "./shutdown.js";

export const quitBudgetMs = 9000;
export type Recheck = (signal: AbortSignal) => Promise<() => void>;
interface Editor {
  win: BrowserWindow;
  switching(): boolean;
  idle(): boolean;
  retire(): void;
}
const editors = new WeakMap<DesktopShellRuntime, Set<Editor>>();
const locks = new WeakMap<DesktopShellRuntime, AbortController>();

export function registerEditor(runtime: DesktopShellRuntime, editor: Editor): void {
  const group = editors.get(runtime) ?? new Set<Editor>();
  editors.set(runtime, group);
  group.add(editor);
  editor.win.once("closed", () => group.delete(editor));
}

export function updateLocked(runtime: DesktopShellRuntime): boolean {
  return locks.has(runtime);
}

export function cancelUpdateRestart(runtime: DesktopShellRuntime): void {
  locks.get(runtime)?.abort();
}

async function revision(win: BrowserWindow): Promise<number | null> {
  const view = win.webContents;
  const value: unknown = await view.executeJavaScriptInIsolatedWorld(999, [{ code: "window.editRevision?.()" }]);
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw Error("Unknown editor revision");
  return value;
}

// No production editor save acknowledgement exists yet. A clean unload
// probe and an unchanged local edit counter are mandatory. Never discard.
export async function prepareRestart(
  runtime: DesktopShellRuntime, owner: BrowserWindow, recheck: Recheck,
  commit: (others: readonly Editor[]) => void, budgetMs = 30000,
): Promise<boolean> {
  const group = editors.get(runtime);
  if (!group || locks.has(runtime) || ![...group].some(e => e.win === owner)) return false;
  const windows = [...group];
  if (windows.some(e => e.win.isDestroyed() || !e.win.isEnabled() || e.switching())) return false;
  const controller = new AbortController();
  const { signal } = controller;
  const consent = new Map<BrowserWindow, FrameConsent>(windows.map(({ win }) => [win, { signal }]));
  const account = runtime.getState().session.activeAccountId;
  const until = performance.now() + budgetMs;
  const cancel = () => { if (!committed) controller.abort(); };
  const navigation = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
    if (event.isMainFrame === false) {
      for (const state of consent.values()) delete state.approved;
      return;
    }
    if (!windows.some(({ win }) => !win.isDestroyed() && isCloseProbe(win.webContents, event.url))) cancel();
  };
  const timer = setTimeout(cancel, budgetMs);
  const cancelled = new Promise<false>(resolve => signal.addEventListener("abort", () => resolve(false), { once: true }));
  let committed = false;
  const locked: BrowserWindow[] = [];
  function stable(): boolean {
    const { boot, quit, session } = runtime.getState();
    return !boot.safeModeActive && !signal.aborted && performance.now() < until && quit.phase === "Idle" &&
      session.activeAccountId === account && (session.phase === "Active" || session.phase === "SignedOut") &&
      group?.size === windows.length && windows.every(e => group.has(e) && !e.switching() &&
        !e.win.isDestroyed() && !e.win.isEnabled() && !e.win.webContents.isCrashed());
  }
  async function probeAndFlush(): Promise<boolean> {
    for (const { win } of windows) {
      if (!stable()) return false;
      const decision = await confirmLeave(win, Math.min(until, performance.now() + 5000), signal, consent.get(win));
      if (decision !== "allow" || !stable()) return false;
      const profile = win.webContents.session;
      profile.flushStorageData();
      await profile.cookies.flushStore();
    }
    return stable() && flushStore(runtime, Math.min(until, performance.now() + 2000)) === "complete" && stable();
  }
  async function verify(): Promise<boolean> {
    const revisions = await Promise.all(windows.map(e => revision(e.win)));
    if (revisions.includes(null) || !await probeAndFlush()) return false;
    const fresh = await recheck(signal);
    // The second beforeunload can veto or write more state after the
    // network and native checks. Flush those writes before committing.
    if (!await probeAndFlush()) return false;
    const unchanged = await Promise.all(windows.map(async ({ win }, index) => {
      do {
        const children = new ChildFrames(win, consent.get(win));
        try {
          const clear = await children.check();
          if (!stable()) return false;
          const current = await hasUnsent(win.webContents) ? null : await revision(win);
          if (children.current()) return clear && current === revisions[index];
        } finally { children.dispose(); }
        if (win.webContents.isLoading()) {
          const view = win.webContents;
          const loaded = Promise.withResolvers<void>();
          view.once("did-stop-loading", loaded.resolve);
          await Promise.race([loaded.promise, cancelled]);
          view.off("did-stop-loading", loaded.resolve);
        }
      } while (stable());
      return false;
    }));
    if (!unchanged.every(Boolean) || !stable() || windows.some(e => e.win.webContents.isLoadingMainFrame())) return false;
    if (!windows.every(e => e.idle())) return false;
    fresh();
    if (!stable()) return false;
    // Window destruction inside commit must not settle the cancellation
    // promise before the installer completes.
    committed = true;
    try { commit(windows.filter(e => e.win !== owner)); }
    catch (error) { committed = false; throw error; }
    return true;
  }
  locks.set(runtime, controller);
  try {
    for (const { win } of windows) {
      locked.push(win);
      win.once("closed", cancel);
      win.webContents.once("render-process-gone", cancel);
      win.webContents.on("did-start-navigation", navigation);
      win.webContents.on("did-navigate", cancel);
      win.setEnabled(false);
    }
    return await Promise.race([verify(), cancelled]);
  } finally {
    clearTimeout(timer);
    locks.delete(runtime);
    if (!committed) cancel();
    for (const win of locked) {
      win.off("closed", cancel);
      if (win.isDestroyed()) continue;
      win.webContents.off("render-process-gone", cancel);
      win.webContents.off("did-start-navigation", navigation);
      win.webContents.off("did-navigate", cancel);
      if (!committed) win.setEnabled(true);
    }
  }
}
