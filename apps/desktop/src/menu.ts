import { Menu, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { attachMenuNavigation } from "./menu-navigation.js";
import { desktopMenu } from "./desktop-menu.js";

export function installMenu(
  win: BrowserWindow, login: (switchAccount?: boolean) => void, zh: boolean, support: MenuItemConstructorOptions[], ready: () => boolean,
  preferences: MenuItemConstructorOptions[] = [],
): void {
  const navigate = attachMenuNavigation(win, zh, ready);
  Menu.setApplicationMenu(Menu.buildFromTemplate(desktopMenu(process.platform, zh, login, navigate, support, preferences)));
}
