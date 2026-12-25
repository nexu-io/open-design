import { dialog, type BrowserWindow, type WebFrameMain } from "electron";
import messages from "./update-messages.json" with { type: "json" };
import { useChinese as prefersChinese } from "./native-options.js";
import { inputCheck } from "./unsent.js";

interface Tree { frame: { id: string; parentId?: string }; childFrames?: Tree[] }
interface World { session: string | undefined; contextId: number }
export interface FrameConsent {
  signal: AbortSignal;
  approved?: { frames: WebFrameMain[]; answered: Set<string> };
}

const replyMs = 1000;
const clean = "!" + inputCheck + "()";
const same = (a: WebFrameMain[], b: WebFrameMain[]) => a.length === b.length && a.every(frame => b.includes(frame));

// WebFrameMain.executeJavaScript runs in the page world. Use a short-lived
// local Chromium session instead. No renderer IPC, preload or debugger port.
// Page.getFrameTree covers local children. Each out-of-process iframe needs
// its own session, including descendants of other out-of-process frames.
export class ChildFrames {
  private readonly frames: WebFrameMain[];
  private readonly worlds = new Map<string, World>();
  private readonly win: BrowserWindow;
  private readonly view: Electron.WebContents;
  private readonly consent: FrameConsent | undefined;
  private readonly onPrompt: ((elapsed: number) => void) | undefined;
  private attached = false;
  private stale = false;
  private notify: (() => void) | undefined;
  // Never detach the debugger reentrantly from Chromium's target teardown.
  private readonly invalidate = (): void => {
    this.stale = true;
    if (this.notify) setImmediate(this.notify);
  };
  private readonly navigation = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>): void => {
    if (event.isMainFrame === false) this.invalidate();
  };
  private readonly abort = (): void => this.dispose();
  private readonly detached = (): void => { this.attached = false; this.invalidate(); };
  private readonly message = (_: Electron.Event, method: string, params: { sessionId: string }): void => {
    if (method === "Target.attachedToTarget") this.collect(params.sessionId);
    if (method === "Target.detachedFromTarget") this.invalidate();
  };

  constructor(win: BrowserWindow, consent?: FrameConsent, onPrompt?: (elapsed: number) => void) {
    this.win = win;
    this.consent = consent;
    this.onPrompt = onPrompt;
    const view = win.webContents;
    this.view = view;
    this.frames = view.mainFrame.framesInSubtree;
    if (this.frames.length < 2) return;
    consent?.signal.addEventListener("abort", this.abort, { once: true });
    view.on("did-frame-navigate", this.invalidate);
    view.on("did-start-navigation", this.navigation);
    const client = view.debugger;
    // Never borrow or detach someone else's session. No sample means
    // the same bounded wait and default-cancel choice as a frozen frame.
    if (client.isAttached()) return;
    try { client.attach(); }
    catch {
      console.warn("Child frame inspection unavailable");
      return;
    }
    this.attached = true;
    client.on("message", this.message);
    client.once("detach", this.detached);
    this.collect();
  }

  private collect(session?: string): void {
    const client = this.view.debugger;
    const visit = async (tree: Tree): Promise<void> => {
      for (const child of tree.childFrames ?? []) void visit(child).catch(this.invalidate);
      if (!this.attached || (!session && !tree.frame.parentId)) return;
      const frameId = tree.frame.id;
      const { executionContextId } = await client.sendCommand("Page.createIsolatedWorld", {
        frameId, worldName: "OpenDesignLeave",
      }, session);
      if (!this.attached) return;
      this.worlds.set(frameId, { session, contextId: executionContextId });
      this.notify?.();
    };
    void client.sendCommand("Target.setAutoAttach", {
      autoAttach: true, flatten: true, waitForDebuggerOnStart: false, filter: [{ type: "iframe" }, { exclude: true }],
    }, session).catch(this.invalidate);
    void client.sendCommand("Page.getFrameTree", {}, session).then(({ frameTree }) => visit(frameTree)).catch(this.invalidate);
  }

  current(): boolean {
    return !this.stale && !this.win.isDestroyed() && same(this.frames, this.view.mainFrame.framesInSubtree);
  }

  dispose(): void {
    const view = this.view;
    this.consent?.signal.removeEventListener("abort", this.abort);
    view.off("did-frame-navigate", this.invalidate);
    view.off("did-start-navigation", this.navigation);
    if (this.frames.length < 2 || view.isDestroyed()) return;
    const client = view.debugger;
    client.off("message", this.message);
    client.off("detach", this.detached);
    if (this.attached) {
      this.attached = false;
      client.detach();
    }
    this.invalidate();
  }

  async check(observer?: string): Promise<boolean> {
    const expression = observer === "decision" ? "window.closeDecision?.then(value => value === true) ?? false"
      : observer ? clean + " && " + observer : clean;
    if (this.frames.length < 2) return true;
    const done = Promise.withResolvers<boolean | null>();
    const pending = new Set<string>(), answered = new Set<string>();
    const timer = setTimeout(() => done.resolve(null), replyMs);
    const run = () => {
      if (!this.current()) return done.resolve(false);
      for (const [id, { session, contextId }] of this.worlds) {
        if (pending.has(id)) continue;
        pending.add(id);
        void this.view.debugger.sendCommand("Runtime.evaluate", {
          contextId, expression, awaitPromise: true, returnByValue: true, silent: true,
        }, session).then(({ result }) => {
          if (result?.value !== true) return done.resolve(false);
          answered.add(id);
          if (answered.size === this.frames.length - 1) done.resolve(true);
        }).catch(this.invalidate);
      }
    };
    this.notify = run;
    run();
    const allowed = await done.promise;
    this.notify = undefined;
    clearTimeout(timer);
    if (allowed !== null) return allowed;
    if (!this.current() || !this.consent || this.consent.signal.aborted) return false;
    // Reuse explicit consent only within this restart and the same frame
    // set. A new nonresponder needs its own decision. Never cache a clean vote.
    const previous = this.consent.approved;
    if (previous && same(previous.frames, this.frames) && [...previous.answered].every(id => answered.has(id))) return true;
    const copy = prefersChinese() ? messages.frameTimeout.zh : messages.frameTimeout.en;
    const started = performance.now();
    const choice = dialog.showMessageBoxSync(this.win, {
      type: "warning", defaultId: 0, cancelId: 0,
      ...copy,
    });
    if (choice !== 1 || this.consent.signal.aborted || !this.current()) return false;
    this.onPrompt?.(performance.now() - started);
    this.consent.approved = { frames: this.frames, answered: new Set(answered) };
    return true;
  }
}
