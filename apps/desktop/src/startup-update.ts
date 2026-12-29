import { cloudTitle, markCloudWindow } from "./cloud.js";
import { app, BrowserWindow, dialog, net, session } from "electron";
import {
  checkUpdateLocation, checkUpdateV2, exportDiagnosticBundle, installBudgetMs, prepareUpdate, readUpdateAttempt, startupUpdateStatus,
  type ClientSource, type UpdateRelease, type UpdateTarget,
} from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";
import { options, useChinese as chinese } from "./native-options.js";
import { attachDownloads } from "./downloads.js";
import { attachQuit } from "./quit.js";
import { checkForUpdate, startupChecked, updateTarget } from "./updater.js";
import { packagedSource } from "./update-source.js";
import { readUpdate } from "./update-network.js";
import { quitBudgetMs } from "./update-restart.js";
import copy from "./update-messages.json" with { type: "json" };

function page(version: string, zh: boolean): string {
  const { title, update, diagnostics, quit, detail } = copy.startup[zh ? "zh" : "en"];
  // Version has passed the strict signed beta schema. No preload bridge,
  // remote resources, page scripts, editable controls or Studio partition.
  return "data:text/html;charset=utf-8," + encodeURIComponent(`<!doctype html><html lang="${zh ? "zh" : "en"}">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <title>OpenDesign</title><style>
    :root{color-scheme:light dark;font:15px system-ui}body{margin:38px}h1{font-size:26px;margin:12px 0}
    p{line-height:1.6;margin-bottom:28px}small{opacity:.75}nav{display:flex;gap:12px;align-items:center}
    a{color:inherit;padding:10px;text-decoration:underline}a:first-child{background:#3456ce;color:white;
    border-radius:8px;text-decoration:none;padding:11px 16px}a:hover{opacity:.8}
    </style><small>OpenDesign · ${version}</small><h1>${title}</h1><p>${detail}</p><nav>
    <a href="od-update://install/">${update}</a><a href="od-update://export/">${diagnostics}</a>
    <a href="od-update://quit/">${quit}</a></nav></html>`);
}

// True means that the ordinary quit machinery owns shutdown. Every failed
// probe returns control to the original Studio startup in the same process.
export async function beforeStudio(runtime: DesktopShellRuntime, opening: AbortSignal, target?: UpdateTarget): Promise<boolean> {
  try {
    target ??= updateTarget();
    if (!target || opening.aborted || runtime.getState().boot.safeModeActive || runtime.policy.disableAutoUpdates ||
        runtime.policy.primaryRootRevoked || !options().automaticUpdates || !net.isOnline()) return false;
    const source = packagedSource(target.version);
    if (!("channel" in source)) return false;
    if (startupUpdateStatus(runtime.dataRootDir, source.channel, target) !== "probe") return false;
    const attempt = readUpdateAttempt(runtime.dataRootDir);
    if (attempt && attempt.next !== target.version) return false;
    return await startupMinimum(runtime, opening, target, source);
  } catch { return runtime.getState().quit.phase !== "Idle"; }
}

export async function startupMinimum(
  runtime: DesktopShellRuntime, opening: AbortSignal, target: UpdateTarget, source: ClientSource,
  prepare: typeof prepareUpdate = prepareUpdate, preflight: typeof checkUpdateLocation = checkUpdateLocation,
): Promise<boolean> {
  const client = {
    source, target, root: runtime.dataRootDir, read: readUpdate,
    state: () => ({ policy: runtime.policy, effectiveArch: runtime.getState().updater.effectiveArch }),
  };
  const probe = (expected?: UpdateRelease) => checkUpdateV2(client,
    AbortSignal.any([opening, AbortSignal.timeout(3000)]), expected);
  const offered = await probe();
  if (!offered) startupChecked(runtime);
  if (!offered?.requiredAtStartup || opening.aborted || runtime.getState().boot.safeModeActive ||
      offered.notAfterMs <= Date.now() + quitBudgetMs + installBudgetMs) return false;
  startupChecked(runtime);
  const zh = chinese();
  const { diagnostics, updating, failed } = copy.startup[zh ? "zh" : "en"];
  const win = new BrowserWindow({
    show: false, width: 580, height: 340, minWidth: 560, minHeight: 325, autoHideMenuBar: true,
    webPreferences: { session: session.fromPartition("startup-update", { cache: false }),
      sandbox: true, nodeIntegration: false, contextIsolation: true, navigateOnDragDrop: false },
  });
  markCloudWindow(win, zh);
  const view = win.webContents;
  const stopped = new AbortController();
  const signal = AbortSignal.any([opening, stopped.signal]);
  const focus = () => { if (!win.isDestroyed()) { win.show(); win.focus(); } };
  let action = Promise.withResolvers<"install" | "export" | "leave">();
  const leave = () => action.resolve("leave");
  let settled = Promise.withResolvers<void>();
  win.once("closed", () => { stopped.abort(); settled.resolve(); });
  view.once("render-process-gone", () => stopped.abort());
  signal.addEventListener("abort", leave);
  app.on("activate", focus);
  try {
    const quit = attachQuit(win, runtime, attachDownloads(win, [], runtime), {
      async settle() {},
      resume() { settled.resolve(); settled = Promise.withResolvers(); },
    });
    view.setWindowOpenHandler(() => ({ action: "deny" }));
    view.on("will-navigate", event => {
      event.preventDefault();
      if (signal.aborted || !win.isEnabled()) return;
      if (event.url === "od-update://quit/") app.quit();
      if (event.url === "od-update://export/") action.resolve("export");
      if (event.url === "od-update://install/") action.resolve("install");
    });
    await win.loadURL(page(offered.version, zh));
    if (!signal.aborted) focus();
    while (!signal.aborted) {
      // Revoke a stale gate even if the user has left the page untouched.
      const timer = setTimeout(leave, 30000);
      const choice = await action.promise;
      clearTimeout(timer);
      action = Promise.withResolvers();
      if (signal.aborted) break;
      if (choice === "leave") {
        const fresh = await probe(offered);
        if (!fresh?.requiredAtStartup || fresh.notAfterMs <= Date.now() + quitBudgetMs + installBudgetMs) break;
      } else if (choice === "export") {
        try {
          const file = await dialog.showSaveDialog(win, { title: diagnostics, defaultPath: "diagnostics.zip" });
          if (!file.canceled && file.filePath && !signal.aborted)
            await exportDiagnosticBundle(file.filePath, runtime.getState(), runtime.shellStore, { signal });
        } catch {
          if (!signal.aborted) await dialog.showMessageBox(win, { message: failed });
        }
      } else {
        win.setTitle(cloudTitle(zh, updating));
        win.setProgressBar(2);
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(120000)]);
        let failure: string | undefined;
        for (let attempt = 0; attempt < 2 && !deadline.aborted; attempt++) {
          let retry = false;
          failure = undefined;
          await checkForUpdate(win, runtime, quit, source, target, prepare, false, preflight,
            () => { retry = true; }, { signal: deadline, expected: offered, explain(message) { failure = message; } });
          if (!retry || !net.isOnline()) break;
        }
        if (!signal.aborted && (failure || deadline.aborted)) {
          const message = failure ?? copy.network[zh ? "zh" : "en"];
          await dialog.showMessageBox(win, { message, signal });
        }
        break;
      }
    }
  } finally {
    app.off("activate", focus);
    signal.removeEventListener("abort", leave);
    // A close may race a failed download. If the user cancels that quit,
    // resume Studio instead of leaving an inert window behind.
    if (!win.isDestroyed() && runtime.getState().quit.phase !== "Idle") await settled.promise;
    if (!win.isDestroyed() && runtime.getState().quit.phase === "Idle") {
      // Keep Electron alive across the handoff to the first account window.
      const keepAlive = () => {};
      app.on("window-all-closed", keepAlive);
      win.destroy();
      app.off("window-all-closed", keepAlive);
    }
  }
  return runtime.getState().quit.phase !== "Idle";
}
