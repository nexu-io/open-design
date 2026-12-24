import { app, dialog, Menu, shell, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import * as adapters from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";
import { signIn } from "./login.js";
import { studio } from "./studio.js";

// Optional until the adapters in #10100 land on next.
interface NativeActions {
  exportDiagnosticBundle?(path: string, state: ReturnType<DesktopShellRuntime["getState"]>, store: DesktopShellRuntime["shellStore"]): Promise<void>;
  checkLocalUpdate?(options: {
    port: number; stagingDir: string; currentVersion: string; expectedVersion: string; expectedSha256: string;
  }): Promise<{ phase: string }>;
}

export function installMenu(win: BrowserWindow, runtime: DesktopShellRuntime, zh: boolean): () => void {
  const actions: NativeActions & typeof adapters = adapters;
  const profile = win.webContents.session;
  const cancel = new AbortController();
  win.once("closed", () => cancel.abort());
  let active = false;
  function login(): void {
    if (active || win.isDestroyed()) return;
    active = true;
    const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(300_000)]);
    adapters.fireAndLog(signIn(studio, profile, url => shell.openExternal(url), signal).then(() => {
      if (win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.focus();
      return win.loadURL(studio);
    }).catch(() => {
      if (!win.isDestroyed()) dialog.showErrorBox("Open Design", zh ? "登录未完成，请重试。" : "Sign-in did not complete. Please try again.");
    }).finally(() => { active = false; }), "login");
  }
  const items: MenuItemConstructorOptions[] = [
    { label: zh ? "在浏览器中登录" : "Sign in with browser", click: login },
  ];
  const bundle = actions.exportDiagnosticBundle;
  if (bundle) items.push({
    id: "diagnostics", label: zh ? "导出诊断包…" : "Export diagnostics…",
    click: () => adapters.fireAndLog(dialog.showSaveDialog(win, { defaultPath: "diagnostics.zip" }).then(result => {
      if (!result.canceled && !win.isDestroyed()) return bundle(result.filePath, runtime.getState(), runtime.shellStore);
    }).catch(() => dialog.showErrorBox("Open Design", zh ? "请另选新文件。" : "Choose a new file.")), "diagnostics"),
  });
  const check = actions.checkLocalUpdate;
  const [port, expectedVersion, expectedSha256] = !app.isPackaged
    ? app.commandLine.getSwitchValue("od-update-fixture").split(",") : [];
  if (check && port && expectedVersion && expectedSha256) items.push({
    id: "fixture", label: zh ? "检查本地测试更新" : "Check local test update",
    click: () => adapters.fireAndLog(check({
      port: Number(port), expectedVersion, expectedSha256,
      currentVersion: runtime.manifest.minReleaseVersion, stagingDir: app.getPath("userData"),
    }).then(result => dialog.showMessageBox(win, { message: result.phase }))
      .catch(() => dialog.showErrorBox("Open Design", zh ? "更新检查失败。" : "Update check failed.")), "fixture"),
  });
  items.push({ type: "separator" }, { role: "quit" });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "Open Design", submenu: items }, { role: "editMenu" }, { role: "windowMenu" },
  ]));
  return login;
}
