import { fireAndLog } from "@open-design/desktop-adapters";
import projectText from "./project-text.json" with { type: "json" };
import { draftAnswer, unchangedDraft, unchangedEditor, windowCloseAction, type KernelEffect } from "@open-design/desktop-core";
import { useChinese, options } from "./native-options.js";
import { app, dialog, type BrowserWindow } from "electron";
import type { DesktopShellRuntime } from "./main.js";
import { hasUnsent, trackEdits } from "./unsent.js";
import { readDrafts, settleDrafts } from "./draft-status.js";
import type { DraftStatus } from "@open-design/bridge-contract";
import { isStudioRecovery } from "./studio-recovery.js";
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
const probeUrls = new WeakMap<Electron.WebContents, Set<string>>();
// Views whose main frame is loading only because a 204 has not finished.
const stalled = new WeakSet<Electron.WebContents>();
function attachProbe(view: Electron.WebContents): void {
  const profile = view.session;
  const users = registered.get(profile) ?? new Set<Electron.WebContents>();
  if (users.has(view)) return;
  if (!users.size) {
    profile.protocol.handle("od-close", () => new Response(null, { status: 204 }));
    registered.set(profile, users);
  }
  users.add(view);
  probeUrls.set(view, new Set());
  view.on("did-start-navigation", event => {
    if (event.isMainFrame && !event.isSameDocument && !isCloseProbe(view, event.url)) stalled.delete(view);
  });
  view.once("destroyed", () => {
    probeUrls.delete(view);
    users.delete(view);
    if (!users.size) {
      registered.delete(profile);
      profile.protocol.unhandle("od-close");
    }
  });
}

// Bound the wait for the previous 204 independently of its URL. Chromium
// can still report navigation events after the next leave check starts.
const draining = new WeakMap<Electron.WebContents, Promise<void>>();
export function isCloseProbe(view: Electron.WebContents, url: string): boolean {
  return probeUrls.get(view)?.has(url) ?? false;
}

// Register before loadURL can synchronously emit did-start-navigation.
function loadProbe(view: Electron.WebContents, url: string): Promise<void> {
  const urls = probeUrls.get(view)!;
  urls.add(url);
  stalled.add(view);
  function complete(): void {
    urls.delete(url);
    if (!urls.size) stalled.delete(view);
  }
  return Promise.resolve().then(() => view.loadURL(url)).then(complete, complete);
}

// Electron holds page scripts until an unfinished 204 ends, and stop() would
// abort the page's own saves. A new 204 replaces it and leaves them running.
async function replaceProbe(view: Electron.WebContents): Promise<void> {
  await loadProbe(view, "od-close://local/" + view.id + "/" + ++nextLeave);
  // A page veto rejects loadURL just before Chromium clears the loading state.
  await new Promise(resolve => setImmediate(resolve));
}

// Each disable queues a sheet on macOS. Reuse our lock through flush and
// release only sheets we installed, never another dialog's disabled state.
const lockedEditors = new WeakSet<BrowserWindow>();
export function lockEditor(win: BrowserWindow): void {
  cancelLeave(win);
  if (!win.isEnabled()) return;
  win.setEnabled(false);
  lockedEditors.add(win);
}

export function unlockEditor(win: BrowserWindow): void {
  if (lockedEditors.delete(win) && !win.isDestroyed()) win.setEnabled(true);
}

type Decision = "cancel" | "allow" | "discard";
type Answer = Decision | "ask" | "unresponsive";
type Snapshot = {
  win: BrowserWindow;
  revision?: number | null;
  drafts: DraftStatus | null;
  unresponsive?: boolean;
  forced: boolean;
  retry: boolean;
  capture(includeDraft?: boolean): Promise<void>;
  current(): boolean;
  valid(includeDraft?: boolean, closing?: boolean | "probe"): Promise<boolean>;
};

// Same-site reloads can reuse a frame. Reset on commits, never 204 probes.
const documents = new WeakMap<Electron.WebContents, { retry: boolean; editor: object; recovery?: Electron.WebFrameMain }>();
export function editorSnapshot(win: BrowserWindow, allowRecovery = false): Snapshot {
  const view = win.webContents;
  if (!documents.has(view)) {
    function commit(url: string): void {
      // Only a shell-owned, read-only replacement carries the editor's identity.
      documents.set(view, isStudioRecovery(view, url)
        ? { retry: false, editor: documents.get(view)?.editor ?? {}, recovery: view.mainFrame }
        : { retry: false, editor: {} });
    }
    commit(view.getURL());
    view.on("did-navigate", (_, url) => commit(url));
  }
  const document = documents.get(view)!;
  const frame = view.mainFrame;
  let edited = false, watchLost = false, checked = false;
  const recovered = () => {
    const current = documents.get(view)!;
    return allowRecovery && current.editor === document.editor && !!current.recovery && current.recovery === view.mainFrame;
  };
  const sameDocument = () => !win.isDestroyed() && view === win.webContents &&
    ((documents.get(view) === document && view.mainFrame === frame) || recovered());
  async function read(includeDraft: boolean) {
    const code = includeDraft ? "window.editRevision?.(true)" : "window.editRevision?.()";
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 5000); });
    const value: unknown = await Promise.race([view.executeJavaScriptInIsolatedWorld(999, [{ code }]), timeout])
      .finally(() => clearTimeout(timer));
    if (value === null && !includeDraft) return null;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw Error("Unknown editor revision");
    return value;
  }
  return {
    win, forced: false, retry: document.retry, drafts: null,
    current() {
      if (!sameDocument()) return false;
      // The old context can disappear before did-navigate. Only a committed
      // recovery page can explain a lost watch, never an observed edit.
      if (this.forced || (!edited && (!watchLost || recovered()))) return true;
      document.retry = true;
      return false;
    },
    async capture(includeDraft = true) {
      this.drafts = includeDraft ? await readDrafts(view) : await settleDrafts(view, 5000);
      this.revision = await read(includeDraft || draftAnswer(this.drafts, false) === "saved");
    },
    async valid(includeDraft = true, closing: boolean | "probe" = false) {
      if (this.forced || checked) return this.current();
      if (!this.current()) return false;
      if (recovered()) return true;
      if (this.revision === undefined) return !view.getURL() || view.isCrashed() || view.isLoadingMainFrame();
      try {
        // Subscribe before the last read. A flush must never wait for a renderer.
        if (closing) void view.executeJavaScriptInIsolatedWorld(999, [{ code: `window.watchLeave(${this.revision},${++nextLeave})` }])
          .then(changed => { if (changed === true) edited = true; }, () => { watchLost = true; });
        const editor = await read(includeDraft || draftAnswer(this.drafts, false) === "saved");
        const unchanged = unchangedEditor(this.revision, editor) &&
          (!this.drafts || unchangedDraft(this.drafts, await readDrafts(view)));
        if (closing && !unchanged) edited = true;
        checked = closing === "probe" && unchanged;
        return this.current() && unchanged;
      } catch (error) {
        if (!win.isDestroyed() && recovered()) return this.current();
        if (closing === "probe" || !includeDraft) throw error;
        if (!sameDocument()) return false;
        this.unresponsive = true;
        return decide(win, "unresponsive", closing ? this : undefined) === "discard" && this.current();
      }
    },
  };
}
export async function allValid(snapshots: Snapshot[], includeDraft = true, closing = false): Promise<boolean> {
  return (await Promise.all(snapshots.map(s => s.valid(includeDraft, closing)))).every(Boolean);
}
export type Permission = { snapshot: Snapshot; decision: "discard" | "allow" };

// A loading document can acquire edits before its first revision is readable.
// Bind discard consent to that revision before locking or navigating the editor.
async function confirmLoadedEditor(snapshot: Snapshot, signal?: AbortSignal, reason?: "signIn"): Promise<boolean> {
  const { win } = snapshot;
  if (!win.webContents.getURL() || win.webContents.isCrashed()) return true;
  const cancelled = Promise.withResolvers<void>();
  const cancel = () => cancelled.resolve();
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    await Promise.race([snapshot.capture(), cancelled.promise]);
    if (signal?.aborted) return false;
    if (!snapshot.current()) {
      if (reason) notifyLeaveCancelled(win, reason);
      return false;
    }
    return decide(win, "ask", reason) === "discard";
  } catch {
    if (!signal?.aborted) decide(win, "unresponsive");
    return false;
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

export async function lockForLeave(win: BrowserWindow, signal?: AbortSignal, closing = false): Promise<Permission | undefined> {
  const snapshot = editorSnapshot(win, closing);
  const decision = decide(win, await probeLeave(win, now() + 5000, signal, false, snapshot, closing, !closing), closing ? snapshot : "signIn");
  if (decision === "cancel" || signal?.aborted || win.isDestroyed()) return;
  if (!closing && decision === "discard" && snapshot.revision === undefined) {
    if (!await confirmLoadedEditor(snapshot, signal, "signIn") || signal?.aborted || win.isDestroyed()) return;
  }
  if (!closing || decision === "discard") lockEditor(win);
  if (closing || await snapshot.valid()) return { snapshot, decision };
  if (!signal?.aborted && !snapshot.unresponsive) notifyLeaveCancelled(win, "signIn");
}

export async function confirmLeave(
  win: BrowserWindow, deadline: number = now() + 5000, signal?: AbortSignal, mode: "probe" | "update" | "hide" = "probe",
): Promise<Decision> {
  return decide(win, await probeLeave(win, deadline, signal, mode === "update"), mode === "hide" ? "hide" : undefined);
}

function decide(win: BrowserWindow, answer: Answer, closing?: Snapshot | "hide" | "signIn"): Decision {
  const force = answer === "unresponsive";
  if (win.isDestroyed()) return "cancel";
  if (!force && answer !== "ask") return answer;
  const text = useChinese() ? projectText.zh : projectText.en;
  try {
    if (force && (!closing || closing === "signIn")) {
      fireAndLog(dialog.showMessageBox(win, { message: text.unresponsive }), "leave_unresponsive");
      return "cancel";
    }
    const [message, buttons] = closing === "signIn" ? [text.signInLeave, text.signInButtons]
      : closing === "hide" ? [text.hide, text.hideButtons]
      : force ? [text.force, text.forceButtons]
      : [text.leave, text.leaveButtons];
    const choice = dialog.showMessageBoxSync(win, {
      type: "none", defaultId: 0, cancelId: 0,
      message, buttons,
    });
    if (choice !== 1) return "cancel";
    if (typeof closing === "object" && (force || closing.retry)) closing.forced = true;
    return "discard";
  } catch { return "cancel"; }
}

function probeLeave(win: BrowserWindow, deadline: number, signal?: AbortSignal, updating = false, snapshot?: Snapshot, closing = false, switching = false): Promise<Answer> {
  const view = win.webContents;
  return new Promise(resolve => {
    let settled = false;
    let vetoed = false;
    let releaseProbe: (() => void) | undefined;
    let drainTimer: NodeJS.Timeout | undefined;
    function veto(): void { vetoed = true; }
    const probe = "od-close://local/" + view.id + "/" + ++nextLeave;
    function navigation(event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void {
      if (event.url !== probe && !isCloseProbe(view, event.url)) cancel();
    }
    function finish(decision: Answer, expired = false): void {
      if (settled) return;
      if (decision === "allow" && now() >= deadline) return unavailable();
      settled = true;
      clearTimeout(timer);
      // A cancelled unload can still start its 204 shortly afterwards. Give it
      // a brief chance to drain, never the next leave attempt's entire budget.
      if (releaseProbe) {
        if (expired || win.isDestroyed()) releaseProbe();
        else drainTimer = setTimeout(releaseProbe, 1000);
      }
      view.off("did-start-navigation", navigation);
      view.off("will-prevent-unload", veto);
      view.off("render-process-gone", confirmClose);
      win.off("closed", cancel);
      signal?.removeEventListener("abort", cancel);
      resolve(decision);
    }
    function cancel(): void { finish("cancel"); }
    win.once("closed", cancel);
    const timer = setTimeout(unavailable, Math.max(0, deadline - now()));
    signal?.addEventListener("abort", cancel, { once: true });
    view.on("did-start-navigation", navigation);
    view.once("render-process-gone", confirmClose);
    function unavailable(): void { finish(updating ? "cancel" : snapshot ? "unresponsive" : "ask", true); }
    function confirmClose(): void { finish(updating ? "cancel" : "ask"); }
    async function inspect(): Promise<void> {
      const previous = draining.get(view);
      if (previous) await previous;
      if (settled || win.isDestroyed()) return;
      if (stalled.has(view) && !view.isCrashed() && view.isLoadingMainFrame()) {
        await replaceProbe(view);
        if (settled || win.isDestroyed()) return;
      }
      if (view.isCrashed() || view.isLoadingMainFrame()) return confirmClose();
      // No editor exists while the initial partition is being prepared.
      if (!view.getURL()) {
        finish("allow");
        if (closing) lockEditor(win);
        return;
      }
      await snapshot?.capture();
      if (settled || win.isDestroyed()) return;
      // A late edit vetoed the last close. Give the user an explicit way
      // out of a moving revision, scoped to that same document only.
      if (closing && snapshot?.retry) {
        documents.get(view)!.retry = false;
        lockEditor(win);
        return confirmClose();
      }
      // Leave time for the page's own unload handlers after a slow save.
      const drafts = await settleDrafts(view, deadline - now() - 1500, switching);
      if (snapshot) snapshot.drafts = drafts;
      if (settled || win.isDestroyed()) return;
      const answer = draftAnswer(drafts, switching);
      if (answer === "unsaved") return confirmClose();
      const saved = answer === "saved";
      if (await hasUnsent(view, updating, saved)) return confirmClose();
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
      if (!ready.every(value => value === true)) return unavailable();
      if (view.isLoadingMainFrame() || view.isCrashed()) return confirmClose();
      const decision = Promise.all(frames.map(frame => run(frame, "window.closeDecision")));
      // Both a veto and the no-content response can reject loadURL. Neither
      // outcome by itself grants permission to discard the current document.
      view.once("will-prevent-unload", veto);
      const { promise: loading, resolve: drained } = Promise.withResolvers<void>();
      draining.set(view, loading);
      releaseProbe = () => {
        if (draining.get(view) === loading) draining.delete(view);
        releaseProbe = undefined;
        clearTimeout(drainTimer);
        drained();
      };
      void loadProbe(view, probe).then(() => releaseProbe?.());
      const allowed: unknown = await decision;
      if (settled || win.isDestroyed()) return;
      const current = updating ? [view.mainFrame] : view.mainFrame.framesInSubtree;
      if (!Array.isArray(allowed) || allowed.some(value => typeof value !== "boolean")) return unavailable();
      if (vetoed || !allowed.every(Boolean) ||
          frames.length !== current.length || frames.some(frame => !current.includes(frame))) return confirmClose();
      // Also catch edits made while a slow beforeunload handler ran.
      if (saved && !unchangedDraft(drafts, await readDrafts(view))) return confirmClose();
      if (await hasUnsent(view, updating, saved)) return confirmClose();
      if (settled || win.isDestroyed()) return;
      // Keep the same timer through the final read. Each clean window can
      // finish and watch for edits while its siblings are still responding.
      if (closing && snapshot) {
        lockEditor(win);
        if (!await snapshot.valid(true, "probe")) return cancel();
      }
      finish("allow");
    }
    setImmediate(() => {
      if (!settled) void inspect().catch(unavailable);
    });
  });
}

export function notifyLeaveCancelled(win: BrowserWindow, reason?: "signIn"): void {
  // Let the caller restore the native window before presenting a new sheet.
  setImmediate(() => {
    if (win.isDestroyed()) return;
    const text = useChinese() ? projectText.zh : projectText.en;
    fireAndLog(dialog.showMessageBox(win, { message: reason === "signIn" ? text.signInCancelled : text.leaveCancelled }), "leave_cancelled");
  });
}

export function guardClose(
  win: BrowserWindow, runtime: DesktopShellRuntime, onConsent: (until: number, valid: () => boolean) => void, onCancel?: () => void,
  update?: { locked?(): boolean; restarting?(): boolean },
  downloads?: { confirm(): boolean; revision(): number },
  group?: { windows(): BrowserWindow[]; closeOne(action: "close" | "hide"): void; busy(): boolean },
): void {
  const view = win.webContents;
  trackEdits(view);
  const windows = () => group?.windows() ?? [win];
  const resume = onCancel ?? (() => {
    for (const editor of windows()) unlockEditor(editor);
  });
  let pending = false;
  function request(event: Electron.Event, local = false): void {
    if (win.isDestroyed() || runtime.getState().quit.phase === "Terminated") return;
    event.preventDefault();
    if (pending || update?.locked?.() || runtime.getState().quit.phase !== "Idle") return;
    const restarting = update?.restarting?.();
    if (group?.busy()) return;
    if (local && group && !restarting) {
      const action = windowCloseAction(process.platform, windows().length);
      if (action !== "quit") return group.closeOne(action);
    }
    for (const editor of windows()) cancelLeave(editor);
    begin(!restarting && options().confirmQuit);
  }
  function confirmQuit(): boolean {
    try {
      const text = useChinese() ? projectText.zh : projectText.en;
      return dialog.showMessageBoxSync(win, {
        message: text.quit, buttons: text.quitButtons, defaultId: 0, cancelId: 0,
      }) === 1;
    } catch { return false; }
  }
  function begin(askQuit: boolean, approved?: number): void {
    const editors = windows();
    const ids = editors.map(editor => editor.webContents.id);
    const effects = runtime.dispatch({
      type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: ids, monotonicNowMs: now(),
    });
    const prompt = effects.find(effect => effect.type === "ASK_WEBCONTENTS_BEFOREUNLOAD");
    if (!prompt) return resume();
    runtime.reports?.pause(true);
    const { attempt, consentDeadlineMs } = runtime.getState().quit;
    pending = true;
    const snapshots = editors.map(editor => editorSnapshot(editor, true));
    const account = runtime.getState().session;
    let invalidated = false;
    const valid = () => {
      const session = runtime.getState().session;
      return session.activeAccountId === account.activeAccountId && session.pendingAccountId === account.pendingAccountId &&
        session.hydrationId === account.hydrationId && snapshots.every(snapshot => snapshot.current());
    };
    async function consent(): Promise<Decision> {
      // Probe concurrently under the kernel deadline, then ask in window order.
      const deadline = consentDeadlineMs ?? now();
      const answers = await Promise.all(snapshots.map(snapshot =>
        probeLeave(snapshot.win, deadline, undefined, false, snapshot, true)));
      let result: Decision = "allow";
      for (const [index, editor] of editors.entries()) {
        if (editor.isDestroyed() || runtime.getState().quit.attempt !== attempt) return "cancel";
        const decision = decide(editor, answers[index]!, snapshots[index]);
        if (decision === "cancel" || editor.isDestroyed()) return "cancel";
        if (decision === "discard") {
          result = decision;
          lockEditor(editor);
        }
      }
      if (!await allValid(snapshots, true, true) || !valid()) {
        invalidated = result === "discard" || approved !== undefined || snapshots.some(s => s.forced);
        return "cancel";
      }
      return snapshots.some(s => s.forced) ? "discard" : result;
    }
    void consent().catch(() => "cancel" as const).then(decision => {
      pending = false;
      const quit = runtime.getState().quit;
      if (quit.phase !== "BeforeUnload" || quit.attempt !== attempt || win.isDestroyed()) {
        if (quit.phase === "Idle" && !win.isDestroyed()) resume();
        return;
      }
      // Keep the editor intact until all requested decisions succeed.
      const revision = downloads?.revision();
      const vetoed = decision === "cancel" || (askQuit && !confirmQuit()) ||
        (approved === undefined ? downloads?.confirm() === false : approved !== revision);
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
      if (vetoed) {
        resume();
        if (invalidated || (approved ?? revision) !== downloads?.revision()) notifyLeaveCancelled(win);
        return;
      }
      // The renderer deadline cannot expire a human decision. Retire the old
      // attempt and start a fresh flush only after explicit discard.
      if (runtime.getState().quit.phase === "BeforeUnload" &&
          quit.consentDeadlineMs !== null && started >= quit.consentDeadlineMs) {
        runtime.dispatch({ type: "BEFOREUNLOAD_TIMEOUT", attempt, monotonicNowMs: started });
        if (runtime.getState().quit.phase !== "Idle") return resume();
        // Refresh the clean editor check after slow native prompts. Reuse
        // consent only for the same downloads, never for an update.
        if (decision === "allow" && approved === undefined && (askQuit || revision)) {
          return begin(false, revision);
        }
        if (decision !== "discard") return resume();
        effects = runtime.dispatch({
          type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: [], monotonicNowMs: started,
        });
      }
      if (runtime.getState().quit.phase !== "FlushDrafts") return resume();
      onConsent(flushDeadline(effects, started), () => {
        const current = valid() && revision === downloads?.revision();
        if (!current && (decision === "discard" || askQuit || approved !== undefined || revision)) notifyLeaveCancelled(win);
        return current;
      });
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

let nextLeave = 0;
const moving = new WeakMap<BrowserWindow, () => void>();

export function cancelLeave(win: BrowserWindow): void {
  moving.get(win)?.();
}

// Start observing in the isolated world before Chromium starts loading. Once
// loading begins a new executeJavaScript call may wait for the next document.
export async function navigateEditor(
  win: BrowserWindow, valid: () => boolean, start: () => void | Promise<void>,
  { signal, reason, approved, destination = win.webContents.getURL(), history = false }: {
    signal?: AbortSignal; reason?: "signIn"; approved?: Permission; destination?: string; history?: boolean;
  } = {},
): Promise<boolean> {
  const view = win.webContents;
  if (moving.has(win) || signal?.aborted || win.isDestroyed()) return false;
  const from = view.getURL();
  const token = ++nextLeave;
  const settled = Promise.withResolvers<boolean>();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  let until = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
  let signInApproved = false, completed = false;
  let started = false, watching = false;
  const allow = (event: Electron.Event) => event.preventDefault();
  let requested = false;
  function navigation(event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) {
    if (!event.isMainFrame || event.isSameDocument || isCloseProbe(view, event.url)) return;
    if (requested || event.url !== destination) view.off("will-prevent-unload", allow);
    if (requested) stopped();
    requested = true;
  }
  const done = () => settled.resolve(true);
  const stopped = () => settled.resolve(false);
  const inPage = (_: Electron.Event, url: string, main: boolean) => {
    if (history && main && url === destination && !requested) done();
  };
  function failed(_: Electron.Event, _code: number, _message: string, url: string, main: boolean): void {
    if (main && !isCloseProbe(view, url)) stopped();
  }
  function abort(): void {
    stopped();
    if (started && !win.isDestroyed() && !view.isDestroyed()) view.stop();
  }
  // An account handoff already holds the editor lock. A cancelled quit must
  // let its local interim document finish loading.
  const owner = approved ? () => {} : () => controller.abort("cancelLeave");
  moving.set(win, owner);
  win.once("closed", cancel);
  let snapshot: Snapshot | undefined;
  try {
    snapshot = approved?.snapshot ?? editorSnapshot(win);
    if (snapshot.win !== win) return false;
    const answer = approved?.decision ?? await probeLeave(win, now() + 5000, until, false, snapshot);
    const decision = decide(win, answer, reason);
    if (decision === "cancel") return false;
    if (until.aborted || win.isDestroyed()) return false;
    if (decision === "discard" && snapshot.revision === undefined) {
      if (!await confirmLoadedEditor(snapshot, until, reason) || until.aborted || win.isDestroyed()) return false;
    }
    signInApproved = reason === "signIn" && decision === "discard";
    // The probe has its own deadline. Start the navigation budget after the native prompt.
    until = AbortSignal.any([until, AbortSignal.timeout(15000)]);
    until.addEventListener("abort", abort, { once: true });
    const before = snapshot.revision;
    if (before != null) {
      watching = true;
      // Destruction rejects isolated-world calls. Only positive edits stop a live load.
      void view.executeJavaScriptInIsolatedWorld(999, [{ code: `window.watchLeave(${before},${token})` }])
        .then(edited => { if (edited && moving.get(win) === owner) cancel(); }, () => { if (!started) cancel(); });
    }
    if (!await Promise.race([snapshot.valid(decision === "discard"), settled.promise.then(() => false)])) return false;
    if (until.aborted || win.isDestroyed() || view.getURL() !== from || !valid()) return false;
    if (decision === "discard") view.once("will-prevent-unload", allow);
    view.on("did-start-navigation", navigation);
    view.once("did-stop-loading", stopped);
    view.once("render-process-gone", stopped);
    view.on("did-fail-load", failed);
    view.once("did-navigate", done);
    view.on("did-navigate-in-page", inPage);
    started = true;
    const loading = start();
    if (loading) void loading.then(done, stopped);
    completed = await settled.promise;
    return completed;
  } catch {
    stopped();
    return false;
  } finally {
    moving.delete(win);
    if (signInApproved && !completed && until.reason !== "cancelLeave" && !signal?.aborted && !snapshot?.unresponsive) {
      notifyLeaveCancelled(win, "signIn");
    }
    until.removeEventListener("abort", abort);
    win.off("closed", cancel);
    view.off("will-prevent-unload", allow);
    view.off("did-start-navigation", navigation);
    view.off("did-stop-loading", stopped);
    view.off("render-process-gone", stopped);
    view.off("did-fail-load", failed);
    view.off("did-navigate", done);
    view.off("did-navigate-in-page", inPage);
    if (watching && !win.isDestroyed() && !view.isDestroyed()) {
      fireAndLog(view.executeJavaScriptInIsolatedWorld(999, [{ code: `window.releaseLeave?.(${token})` }]), "release_leave");
    }
  }
}
