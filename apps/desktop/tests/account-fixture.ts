import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { bootstrapDesktopShell } from "../dist/main.js";

// Supply the browser boundary and an already verified login. Use the real
// account, quit and close handlers, kernel, profile file and SQLite store.
const native = "data:text/javascript," + encodeURIComponent(`
  import { EventEmitter } from "node:events";
  export const app = new EventEmitter(), powerMonitor = new EventEmitter();
  export const Menu = {}, dialog = {}, shell = {}, session = {}, net = {}, utilityProcess = {}, powerSaveBlocker = {};
  export class BrowserWindow extends EventEmitter {}
  export class Notification extends EventEmitter {
    static isSupported() { return true; }
    show() { app.note = this; }
    close() { this.closed = true; }
  }
  export const requestLogin = () => app.candidate;
`);
const intercept = () => registerHooks({
  resolve(name, context, next) {
    return name === "electron" || name === "./login-action.js" ? { url: native, shortCircuit: true } : next(name, context);
  },
});
const hooks = intercept();
export const { BrowserWindow, app, dialog, session, powerMonitor, powerSaveBlocker, net } = await import(native);
export const { openAccountWindows } = await import("../dist/account-windows.js");
const { attachStudio, studio } = await import("../dist/studio.js");
export { studio };
export const { attachMenuNavigation } = await import("../dist/menu-navigation.js");
export const { desktopMenu } = await import("../dist/desktop-menu.js");
export const { attachLinks } = await import("../dist/deep-links.js");
export const { downloadPath } = await import("../dist/native-options.js");
hooks.deregister();

export async function publicShell(dir: string) {
  const hooks = intercept();
  try {
    const { openAccountWindows } = await import(pathToFileURL(join(dir, "dist/account-windows.js")).href);
    const { bootstrapDesktopShell } = await import(pathToFileURL(join(dir, "dist/main.js")).href);
    return { openAccountWindows, bootstrapDesktopShell };
  } finally { hooks.deregister(); }
}

export async function setup(t: TestContext, withStudio = false, prepare?: (root: string) => void,
  reuse?: string, shell = { openAccountWindows, bootstrapDesktopShell }) {
  net.isOnline = () => true;
  const root = reuse ?? realpathSync.native(mkdtempSync(join(tmpdir(), "account-switch-")));
  const runtime = shell.bootstrapDesktopShell(root);
  const events = new EventEmitter();
  const profiles = new Map();
  const log: string[] = [];
  const state = () => runtime.getState().session;
  const disk = () => JSON.parse(readFileSync(join(root, "studio-profiles.json"), "utf8")).data;
  const snapshot = () => [state().phase, state().activeAccountId, disk().active];
  const quit = () => app.emit("before-quit", { preventDefault() {} });
  const exited = Promise.withResolvers<number>();
  app.exit = exited.resolve;
  app.quit = () => exited.resolve(0);
  app.getLocale = () => "en";
  app.getPath = () => join(root, "profile");
  dialog.showMessageBoxSync = () => 1;
  dialog.showErrorBox = () => events.emit("error", Error("Unexpected sign-in failure"));
  session.fromPartition = (name: string) => {
    if (!profiles.has(name)) profiles.set(name, Object.assign(new EventEmitter(), {
      name, registerPreloadScript() {}, unregisterPreloadScript() {}, webRequest: { onHeadersReceived() {} },
      cookies: { async remove() {}, async flushStore() {} },
      flushStorageData() {}, async closeAllConnections() {},
    }));
    return profiles.get(name);
  };
  function stop() {
    app.removeAllListeners();
    powerMonitor.removeAllListeners();
    runtime.appScope.dispose();
  }
  t.after(() => {
    stop();
    if (!reuse) rmSync(root, { recursive: true, force: true });
  });

  prepare?.(root);
  let login: () => void;
  let current;
  await shell.openAccountWindows(root, runtime, (profile, signIn, ready) => {
    login = signIn;
    log.push("window:" + state().phase);
    let destroyed = false, visible = false, url = "", sheets = 0;
    const win = Object.assign(new EventEmitter(), {
      webContents: Object.assign(new EventEmitter(), {
        async executeJavaScriptInIsolatedWorld(_, [{ code }]) {
          if (code.includes("editRevision")) return 0;
          if (code.includes("watchLeave")) return new Promise(() => {});
          return true;
        },
        setWindowOpenHandler(handler) { this.popup = handler; },
        reload() { log.push("reload:" + url); },
        stop() { log.push("stop:" + url); },
        async loadURL(next: string) { url = next; log.push("load:" + next); },
        id: log.length, session: profile, isCrashed: () => false, isLoadingMainFrame: () => !reuse,
        isDestroyed: () => destroyed, getURL: () => url, navigationHistory: { clear() {} },
      }),
      isDestroyed: () => destroyed, destroy() { destroyed = true; win.webContents.emit("destroyed"); win.emit("closed"); },
      isFullScreen: () => false, isSimpleFullScreen: () => false, isEnabled: () => sheets === 0,
      // AppKit queues one sheet per disable. Enabling dismisses only one.
      transitions: [] as boolean[],
      setEnabled(enabled: boolean) {
        sheets = enabled ? Math.max(0, sheets - 1) : sheets + 1;
        this.transitions.push(enabled);
      },
      flashFrame(on: boolean) { log.push("flash:" + on); },
      isFocused: () => visible, isVisible: () => visible, show() { visible = true; win.emit("show"); },
      hide() { visible = false; win.emit("hide"); events.emit("hidden"); }, isMinimized: () => false, focus() { events.emit("focused", win); },
      async loadURL(next: string) {
        url = next;
        if (decodeURIComponent(url).includes("Signing in")) events.emit("interim");
        else events.emit("recovery");
      },
    });
    current = win;
    const open = withStudio ? attachStudio(win, true, signIn, false, undefined, undefined, ready) : undefined;
    if (withStudio) t.after(() => { if (!destroyed) win.destroy(); });
    return { win, open: (url?: string) => { open?.(url); events.emit("open", profile); } };
  });
  function download(cancel: () => void, win = current) {
    const url = win.webContents.getURL;
    win.webContents.getURL = () => "https://open-design.ai/studio/";
    const item = Object.assign(new EventEmitter(), {
      setSaveDialogOptions() {}, getFilename: () => "output",
      getURL: () => "blob:https://open-design.ai/id", getInitiatorOrigin: () => "https://open-design.ai",
      getTotalBytes: () => 100, getReceivedBytes: () => 50, getSavePath: () => import.meta.filename,
      isPaused: () => false, cancel,
    });
    win.webContents.session.emit("will-download", { preventDefault: assert.fail }, item, win.webContents);
    win.webContents.getURL = url;
    return item;
  }
  async function attempt(id: string, expected = "open", commit = async () => {}) {
    const ready = once(events, expected);
    app.candidate = { accountId: id, async commit() { log.push("commit:" + state().phase); await commit(); } };
    login();
    const [profile] = await ready;
    await tick();
    return profile;
  }
  return { stop, attempt, download, state, disk, snapshot, quit, events, runtime, log, exited: exited.promise, window: () => current };
}

export async function pair(t: TestContext) {
  const f = await setup(t, true);
  await f.attempt("A");
  const first = f.window();
  const popup = async (win, id) => {
    const url = studio + "editor/" + id;
    const view = win.webContents;
    view.executeJavaScriptInIsolatedWorld = async (_, [{ code }]) => code.includes("editRevision") ? 0 :
      code.includes("watchLeave") ? new Promise(() => {}) : code.includes("hasUnsent") ? true : { href: url };
    const decision = view.popup({ url, referrer: { url: view.getURL() } });
    await tick();
    return decision;
  };
  await first.webContents.loadURL(studio + "editor/one");
  first.webContents.emit("did-navigate", {}, first.webContents.getURL(), 200);
  assert.equal((await popup(first, "two")).action, "deny");
  const second = f.window();
  assert.notEqual(first, second, "project popup needs its own window");
  assert.equal(first.webContents.getURL(), studio + "editor/one");
  assert.equal(second.webContents.getURL(), studio + "editor/two");
  assert.equal(first.webContents.session, second.webContents.session);
  return { ...f, first, second, popup };
}

export function cleanDocument(view, unsent = false) {
  view.isLoadingMainFrame = () => false;
  view.mainFrame = {};
  view.mainFrame.framesInSubtree = [view.mainFrame];
  view.session.protocol = { handle() {}, unhandle() {} };
  view.executeJavaScriptInIsolatedWorld = async (world, [{ code }]) => {
    if (code.includes("editRevision")) return 0;
    if (code.includes("watchLeave")) return new Promise(() => {});
    return world === 1001 || unsent;
  };
  const load = view.loadURL.bind(view);
  view.loadURL = async url => { if (!url.startsWith("od-close:")) await load(url); };
}
