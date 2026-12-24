import { Menu, type MenuItemConstructorOptions } from "electron";

export function installMenu(login: () => void, zh: boolean, support: MenuItemConstructorOptions[]): void {
  const items: MenuItemConstructorOptions[] = [
    { label: zh ? "在浏览器中登录" : "Sign in with browser", click: login },
    ...support,
  ];
  items.push({ type: "separator" }, { role: "quit" });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: "Open Design", submenu: items }, { role: "editMenu" }, { role: "windowMenu" },
  ]));
}
