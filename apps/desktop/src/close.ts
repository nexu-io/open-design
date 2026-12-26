import { unchangedEditor, type KernelEffect } from "@open-design/desktop-core";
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
export function lockEditor(win: BrowserWindow): void {
  cancelLeave(win);
  win.setEnabled(false);
}

async function revision(win: BrowserWindow, includeDraft = false): Promise<number | null> {
  const code = includeDraft ? "window.editRevision?.(true)" : "window.editRevision?.()";
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 5000); });
  const value: unknown = await Promise.race([
    win.webContents.executeJavaScriptInIsolatedWorld(999, [{ code }]), timeout,
  ]).finally(() => clearTimeout(timer));
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw Error("Unknown editor revision");
  return value;
}

type Decision = "cancel" | "allow" | "discard";

// Frame identity can survive a same-site reload. Count committed documents,
// never provisional requests, 204 probes or history changes.
const documents = new WeakMap<Electron.WebContents, number>();
interface Snapshot {
  win: BrowserWindow;
  readonly revision: number | null | undefined;
  capture(includeDraft?: boolean): Promise<void>;
  valid(includeDraft?: boolean): Promise<boolean>;
}
export function editorSnapshot(win: BrowserWindow): Snapshot {
  const view = win.webContents;
  if (!documents.has(view)) {
    documents.set(view, 0);
    view.on("did-navigate", () => documents.set(view, documents.get(view)! + 1));
  }
  const document = documents.get(view);
  const frame = view.mainFrame;
  let before: number | null | undefined;
  const current = () => !win.isDestroyed() && view === win.webContents &&
    documents.get(view) === document && view.mainFrame === frame;
  return {
    win,
    get revision() { return before; },
    async capture(includeDraft = true) { before = await revision(win, includeDraft); },
    async valid(includeDraft = true) {
      if (!current()) return false;
      // Empty, crashed and still-loading pages have no readable revision.
      // Only the existing explicit discard path may retire an unreadable page.
      if (before === undefined) return !view.getURL() || view.isCrashed() || view.isLoadingMainFrame();
      const after = await revision(win, includeDraft);
      return current() && unchangedEditor(before, after);
    },
  };
}
export type Permission = { snapshot: Snapshot; decision: "discard" | "allow" };

export async function lockForLeave(win: BrowserWindow, signal?: AbortSignal): Promise<Permission | undefined> {
  const snapshot = editorSnapshot(win);
  const answer = await probeLeave(win, now() + 5000, signal, false, snapshot);
  const decision = answer === "ask" ? askDiscard(win) : answer;
  if (decision === "cancel" || signal?.aborted || win.isDestroyed()) return;
  lockEditor(win);
  if (await snapshot.valid()) return { snapshot, decision };
}

export async function confirmLeave(
  win: BrowserWindow, deadline: number = now() + 5000, signal?: AbortSignal, mode: "probe" | "update" = "probe",
): Promise<Decision> {
  const result = await probeLeave(win, deadline, signal, mode === "update");
  return result === "ask" ? askDiscard(win) : result;
}

function askDiscard(win: BrowserWindow): Decision {
  if (win.isDestroyed()) return "cancel";
  const zh = useChinese();
  let choice: number;
  try {
    choice = dialog.showMessageBoxSync(win, {
      type: "none", defaultId: 0, cancelId: 0,
      message: zh ? "可能还有未发送的内容或未保存的更改，离开后会丢失。仍要离开吗？" : "Leaving will discard any unsent text or unsaved changes. Leave anyway?",
      buttons: zh ? ["取消", "放弃更改并离开"] : ["Cancel", "Discard and leave"],
    });
  } catch { return "cancel"; }
  return choice === 1 ? "discard" : "cancel";
}

function probeLeave(win: BrowserWindow, deadline: number, signal?: AbortSignal, updating = false, snapshot?: Snapshot): Promise<Decision | "ask"> {
  const view = win.webContents;
  return new Promise(resolve => {
    let settled = false;
    let vetoed = false;
    function veto(): void { vetoed = true; }
    const probe = "od-close://local/" + view.id + "/" + deadline;
    function navigation(event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void {
      if (event.url !== probe && !isCloseProbe(view, event.url)) cancel();
    }
    function finish(decision: Decision | "ask"): void {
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
      finish(updating ? "cancel" : "ask");
    }
    async function decide(): Promise<void> {
      const previous = probing.get(view);
      if (previous) await previous.loading;
      if (settled || win.isDestroyed()) return;
      if (view.isCrashed() || view.isLoadingMainFrame()) return confirmClose();
      // No editor exists while the initial partition is being prepared.
      if (!view.getURL()) return finish("allow");
      if (snapshot) {
        await snapshot.capture();
        if (snapshot.revision === null) return cancel();
      }
      if (settled || win.isDestroyed()) return;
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
  win: BrowserWindow, runtime: DesktopShellRuntime, onConsent: (until: number, valid: () => Promise<boolean>) => void, onCancel?: () => void,
  update?: { locked?(): boolean; restarting?(): boolean; requested(): boolean; idle(): boolean },
  downloads?: { confirm(): boolean; revision(): number },
  group?: { windows(): BrowserWindow[]; closeOne(): void; busy(): boolean },
): void {
  const view = win.webContents;
  trackEdits(view);
  const windows = () => group?.windows() ?? [win];
  const resume = onCancel ?? (() => {
    for (const editor of windows()) if (!editor.isDestroyed()) editor.setEnabled(true);
  });
  let pending = false;
  function request(event: Electron.Event, local = false): void {
    if (win.isDestroyed() || runtime.getState().quit.phase === "Terminated") return;
    event.preventDefault();
    if (pending || update?.locked?.() || runtime.getState().quit.phase !== "Idle") return;
    const reason = update?.requested() ? "auto-update" : "user-quit";
    if (group?.busy()) return;
    if (local && group && windows().length > 1 && reason === "user-quit") return group.closeOne();
    for (const editor of windows()) cancelLeave(editor);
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
    if (!prompt) return resume();
    const { attempt, consentDeadlineMs } = runtime.getState().quit;
    pending = true;
    const snapshots = editors.map(editorSnapshot);
    const valid = async () => (await Promise.all(snapshots.map(snapshot => snapshot.valid()))).every(Boolean);
    async function consent(): Promise<Decision> {
      // Probe concurrently under the kernel deadline, then ask in window order.
      const deadline = consentDeadlineMs ?? now();
      const answers = await Promise.all(editors.map(async (editor, index) => {
        const answer = await probeLeave(editor, deadline, undefined, false, snapshots[index]);
        if (answer === "allow" && !editor.isDestroyed()) lockEditor(editor);
        return answer;
      }));
      let result: Decision = "allow";
      for (const [index, editor] of editors.entries()) {
        if (editor.isDestroyed() || runtime.getState().quit.attempt !== attempt) return "cancel";
        const decision = answers[index] === "ask" ? askDiscard(editor) : answers[index];
        if (decision === "cancel" || editor.isDestroyed()) return "cancel";
        if (decision === "discard") result = decision;
        if (decision === "discard") lockEditor(editor);
      }
      return await valid() ? result : "cancel";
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
      if (vetoed) return resume();
      // The renderer deadline cannot expire a human decision. Retire the old
      // attempt and start a fresh flush only after explicit discard.
      if (runtime.getState().quit.phase === "BeforeUnload" &&
          quit.consentDeadlineMs !== null && started >= quit.consentDeadlineMs) {
        runtime.dispatch({ type: "BEFOREUNLOAD_TIMEOUT", attempt, monotonicNowMs: started });
        if (runtime.getState().quit.phase !== "Idle") return resume();
        // Refresh the clean editor check after slow native prompts. Reuse
        // consent only for the same downloads, never for an update.
        if (decision === "allow" && reason === "user-quit" && approved === undefined && (askQuit || revision)) {
          return begin(reason, false, revision);
        }
        if (decision !== "discard") return resume();
        if (reason === "auto-update" && !update?.idle()) return resume();
        effects = runtime.dispatch({
          type: "QUIT_REQUESTED", reason, webContentsIds: [], monotonicNowMs: started,
        });
      }
      if (runtime.getState().quit.phase !== "FlushDrafts") return resume();
      onConsent(flushDeadline(effects, started), valid);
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
  { signal, approved, destination = win.webContents.getURL(), history = false }: {
    signal?: AbortSignal; approved?: Permission; destination?: string; history?: boolean;
  } = {},
): Promise<boolean> {
  const view = win.webContents;
  if (moving.has(win) || signal?.aborted || win.isDestroyed()) return false;
  const from = view.getURL();
  const token = ++nextLeave;
  const settled = Promise.withResolvers<boolean>();
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const until = AbortSignal.any([controller.signal, AbortSignal.timeout(15000), ...(signal ? [signal] : [])]);
  let started = false, watching = false;
  const allow = (event: Electron.Event) => event.preventDefault();
  let requested = false;
  function navigation(event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) {
    if (!event.isMainFrame || event.isSameDocument) return;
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
  const owner = approved ? () => {} : cancel;
  moving.set(win, owner);
  win.once("closed", cancel);
  until.addEventListener("abort", abort, { once: true });
  try {
    const snapshot = approved?.snapshot ?? editorSnapshot(win);
    if (snapshot.win !== win) return false;
    const answer = approved?.decision ?? await probeLeave(win, now() + 5000, until, false, snapshot);
    const decision = answer === "ask" ? askDiscard(win) : answer;
    if (decision === "cancel" || until.aborted || win.isDestroyed()) return false;
    // Duplicate routing can start at did-navigate, before the new document
    // accepts script execution. Arm its observer before starting another load.
    if (snapshot.revision === undefined && from && !view.isCrashed()) {
      await Promise.race([snapshot.capture(), settled.promise]);
      if (until.aborted || win.isDestroyed()) return false;
    }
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
    return await settled.promise;
  } catch { return false; }
  finally {
    moving.delete(win);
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
      void view.executeJavaScriptInIsolatedWorld(999, [{ code: `window.releaseLeave?.(${token})` }]).catch(() => {});
    }
  }
}
