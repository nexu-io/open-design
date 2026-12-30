import { needsPreviewWarning } from "@open-design/desktop-core";
import type { BrowserWindow } from "electron";
import type { DesktopShellRuntime } from "./main.js";
import { allValid, confirmLeave, isCloseProbe, editorSnapshot, lockEditor, unlockEditor } from "./close.js";
import { flushStore } from "./shutdown.js";

export const quitBudgetMs = 9000;
type Recheck = (signal: AbortSignal) => Promise<() => void>;
export type QuitForUpdate = (install: () => Promise<void>, recheck: Recheck, previewConfirmed: boolean, onBusy?: () => void) => Promise<boolean>;
interface Editor {
  win: BrowserWindow;
  switching(): boolean;
  idle(onBusy?: () => void): boolean;
  retire(): void;
}
const editors = new WeakMap<DesktopShellRuntime, Set<Editor> & { revision: number }>();
const locks = new WeakMap<DesktopShellRuntime, AbortController>();

export function registerEditor(runtime: DesktopShellRuntime, editor: Editor): void {
  const group = editors.get(runtime) ?? Object.assign(new Set<Editor>(), { revision: 0 });
  editors.set(runtime, group);
  group.add(editor);
  group.revision++;
  editor.win.once("closed", () => { group.delete(editor); group.revision++; });
}

// A window opened and closed while PowerShell starts also invalidates the request.
export function restartContext(runtime: DesktopShellRuntime): () => boolean {
  const revision = editors.get(runtime)?.revision;
  const { activeAccountId, hydrationId } = runtime.getState().session;
  return () => {
    const session = runtime.getState().session;
    return editors.get(runtime)?.revision === revision &&
      session.activeAccountId === activeAccountId && session.hydrationId === hydrationId;
  };
}

export function updateLocked(runtime: DesktopShellRuntime): boolean {
  return locks.has(runtime);
}

export function cancelUpdateRestart(runtime: DesktopShellRuntime): void {
  locks.get(runtime)?.abort();
}

// Chromium exposes the effective origin even when a sandboxed preview
// does not respond. No script has to run inside the preview.
export async function hasPreviewRisk(runtime: DesktopShellRuntime, signal?: AbortSignal): Promise<boolean> {
  const deadline = performance.now() + 5000;
  for (const { win } of editors.get(runtime) ?? []) {
    const main = win.webContents.mainFrame;
    const origins = main.framesInSubtree.filter(frame => frame !== main).map(frame => frame.origin);
    if (!origins.length) continue;
    if (signal?.aborted) return true;
    const stalled = Promise.withResolvers<true>();
    const warn = () => stalled.resolve(true);
    const timer = setTimeout(warn, Math.max(0, deadline - performance.now()));
    signal?.addEventListener("abort", warn, { once: true });
    try {
      const hasText = await Promise.race([stalled.promise,
        win.webContents.executeJavaScriptInIsolatedWorld(999, [{ code: "window.hasPreviewText?.()" }])]);
      if (needsPreviewWarning(main.origin, origins, hasText !== false)) return true;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", warn);
    }
  }
  return false;
}

// Studio's save state only replaces the shell's scan of its own fields. A clean
// unload probe and an unchanged main editor revision stay mandatory.
export async function prepareRestart(
  runtime: DesktopShellRuntime, owner: BrowserWindow, recheck: Recheck,
  commit: (others: readonly Editor[]) => void,
  { budgetMs = 30000, previewConfirmed = false, onBusy }: { budgetMs?: number; previewConfirmed?: boolean; onBusy?: (() => void) | undefined } = {},
): Promise<boolean> {
  const group = editors.get(runtime);
  if (!group || locks.has(runtime) || ![...group].some(e => e.win === owner)) return false;
  const windows = [...group];
  if (windows.some(e => e.win.isDestroyed() || !e.win.isEnabled() || e.switching())) return false;
  const controller = new AbortController();
  const { signal } = controller;
  const account = runtime.getState().session.activeAccountId;
  const until = performance.now() + budgetMs;
  const cancel = () => { if (!committed) controller.abort(); };
  const navigation = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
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
      const decision = await confirmLeave(win, Math.min(until, performance.now() + 5000), signal, "update");
      if (decision !== "allow" || !stable()) return false;
      const profile = win.webContents.session;
      profile.flushStorageData();
      await profile.cookies.flushStore();
    }
    return stable() && flushStore(runtime, Math.min(until, performance.now() + 2000)) === "complete" && stable();
  }
  async function verify(): Promise<boolean> {
    // If risk appears after an ordinary confirmation, stop without asking twice.
    if (!previewConfirmed && await hasPreviewRisk(runtime, signal)) return false;
    const snapshots = windows.map(e => editorSnapshot(e.win));
    await Promise.all(snapshots.map(snapshot => snapshot.capture(false)));
    if (snapshots.some(snapshot => snapshot.revision === null) || !await probeAndFlush()) return false;
    const fresh = await recheck(signal);
    // The second beforeunload can veto or write more state after the
    // network and native checks. Flush those writes before committing.
    if (!await probeAndFlush()) return false;
    if (!previewConfirmed && await hasPreviewRisk(runtime, signal)) return false;
    if (!await allValid(snapshots, false) || !stable() || windows.some(e => e.win.webContents.isLoadingMainFrame())) return false;
    if (!windows.every(e => e.idle(onBusy))) return false;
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
      lockEditor(win);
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
      if (!committed) unlockEditor(win);
    }
  }
}
