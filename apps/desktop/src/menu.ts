import { displayName } from "./next-identity.js";
import { Menu, type MenuItemConstructorOptions } from "electron";

export function installMenu(login: () => void, zh: boolean, support: MenuItemConstructorOptions[]): void {
  const items: MenuItemConstructorOptions[] = [
    { role: "about", label: zh ? `关于 ${displayName}` : `About ${displayName}` },
    { label: zh ? "在浏览器中登录" : "Sign in with browser", click: login },
    ...support,
  ];
  items.push({ type: "separator" }, { role: "quit" });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: displayName, submenu: items }, { role: "editMenu" }, { role: "windowMenu" },
  ]));
}
