import { displayName } from "./next-identity.js";
import { dialog, Menu, shell, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { fireAndLog } from "@open-design/desktop-adapters";
import { signIn } from "./login.js";
import { studio } from "./studio.js";

export function installMenu(win: BrowserWindow, zh: boolean, support: MenuItemConstructorOptions[] = []): () => void {
  const profile = win.webContents.session;
  const cancel = new AbortController();
  win.once("closed", () => cancel.abort());
  let active = false;
  function login(): void {
    if (active || win.isDestroyed()) return;
    active = true;
    const signal = AbortSignal.any([cancel.signal, AbortSignal.timeout(300_000)]);
    fireAndLog(signIn(studio, profile, url => shell.openExternal(url), signal).then(() => {
      if (win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.focus();
      // Navigation failures belong to the recovery page after sign-in commits.
      return win.loadURL(studio).catch(() => undefined);
    }).catch(() => {
      if (!win.isDestroyed()) dialog.showErrorBox(displayName, zh ? "登录未完成，请重试。" : "Sign-in did not complete. Please try again.");
    }).finally(() => { active = false; }), "login");
  }
  const items: MenuItemConstructorOptions[] = [
    { role: "about", label: zh ? `关于 ${displayName}` : `About ${displayName}` },
    { label: zh ? "在浏览器中登录" : "Sign in with browser", click: login },
    ...support,
  ];
  items.push({ type: "separator" }, { role: "quit" });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: displayName, submenu: items }, { role: "editMenu" }, { role: "windowMenu" },
  ]));
  return login;
}
