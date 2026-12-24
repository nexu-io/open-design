import type { MenuItemConstructorOptions as Item } from "electron";
import { displayName } from "./next-identity.js";

export type Action = "new" | "settings" | "back" | "forward" | "reload" | "help";

export function desktopMenu(
  platform: NodeJS.Platform, zh: boolean, login: () => void, navigate: (action: Action) => void,
  support: Item[], preferences: Item[],
): Item[] {
  const mac = platform === "darwin";
  const separator: Item = { type: "separator" };
  const about: Item = { role: "about", label: zh ? `关于 ${displayName}` : `About ${displayName}` };
  const quit: Item = { role: "quit", label: zh ? "退出" : "Quit", accelerator: "CmdOrCtrl+Q" };
  const command = (id: Action, label: string, accelerator?: string): Item =>
    ({ id, label, ...(accelerator && { accelerator }), click: () => navigate(id) });
  const account: Item[] = [
    { label: zh ? "登录" : "Sign in", click: login },
    command("settings", zh ? "设置…" : "Settings…", "CmdOrCtrl+,"),
    ...preferences,
  ];
  const items: Item[] = [];
  if (mac) items.push({ label: displayName, submenu: [
    about, separator, ...account, separator, { role: "services" }, separator,
    { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, separator, quit,
  ] });
  items.push(
    { label: zh ? "文件" : "File", submenu: [
      command("new", zh ? "新建…" : "New…", "CmdOrCtrl+N"),
      ...mac ? [] : [separator, ...account],
      separator, { role: "close", label: zh ? "关闭窗口" : "Close Window", accelerator: "CmdOrCtrl+W" },
      ...mac ? [] : [separator, quit],
    ] },
    { role: "editMenu", label: zh ? "编辑" : "Edit" },
    { label: zh ? "显示" : "View", submenu: [
      command("reload", zh ? "刷新" : "Reload", "CmdOrCtrl+R"), separator,
      { role: "resetZoom", label: zh ? "实际大小" : "Actual Size", accelerator: "CmdOrCtrl+0" },
      { role: "zoomIn", label: zh ? "放大" : "Zoom In", accelerator: mac ? "Cmd+=" : "Ctrl+Plus" },
      { role: "zoomOut", label: zh ? "缩小" : "Zoom Out", accelerator: "CmdOrCtrl+-" }, separator,
      { role: "togglefullscreen", label: zh ? "切换全屏" : "Toggle Full Screen", accelerator: mac ? "Ctrl+Cmd+F" : "F11" },
    ] },
    { label: zh ? "前往" : "Go", submenu: [
      command("back", zh ? "后退" : "Back", mac ? "Cmd+[" : "Alt+Left"),
      command("forward", zh ? "前进" : "Forward", mac ? "Cmd+]" : "Alt+Right"),
    ] },
    { role: "windowMenu", label: zh ? "窗口" : "Window" },
    { role: "help", label: zh ? "帮助" : "Help", submenu: [
      command("help", zh ? "Studio 帮助" : "Studio Help", mac ? undefined : "F1"),
      separator, ...support, ...mac ? [] : [separator, about],
    ] },
  );
  return items;
}
