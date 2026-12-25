import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { attachMenuNavigation } from "./menu-navigation.js";
import { desktopMenu } from "./desktop-menu.js";

const menus = new Map<BrowserWindow, Menu>();

export function installMenu(
  win: BrowserWindow, login: (switchAccount?: boolean) => void, zh: boolean, support: MenuItemConstructorOptions[], ready: () => boolean,
  preferences: MenuItemConstructorOptions[] = [],
): void {
  const navigate = attachMenuNavigation(win, zh, ready);
  const template = desktopMenu(process.platform, zh, login, navigate, support, preferences);
  const menu = Menu.buildFromTemplate(template);
  function activate() {
    menus.delete(win);
    menus.set(win, menu);
    Menu.setApplicationMenu(menu);
  }
  win.once("closed", () => {
    menus.delete(win);
    const previous = [...menus.values()].at(-1);
    if (previous && Menu.getApplicationMenu() === menu) Menu.setApplicationMenu(previous);
  });
  win.on("focus", activate);
  activate();
}
