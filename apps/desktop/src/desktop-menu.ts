import { setEditorFullScreen } from "./editor-visibility.js";
import projectText from "./project-text.json" with { type: "json" };
import type { MenuItemConstructorOptions as Item } from "electron";
import { displayName } from "./next-identity.js";

export type Action = "new-window" | "new" | "settings" | "back" | "forward" | "reload" | "help";

export function desktopMenu(
  platform: NodeJS.Platform, zh: boolean, login: (switchAccount?: boolean) => void, navigate: (action: Action) => void,
  support: Item[], preferences: Item[], resume?: () => void,
): Item[] {
  const mac = platform === "darwin";
  const separator: Item = { type: "separator" };
  const about: Item = { role: "about", label: zh ? `关于 ${displayName}` : `About ${displayName}` };
  const quit: Item = { role: "quit", label: zh ? "退出" : "Quit", accelerator: "CmdOrCtrl+Q" };
  const command = (id: Action, label: string, accelerator?: string): Item =>
    ({ id, label, ...(accelerator && { accelerator }), click: () => navigate(id) });
  const macRole = (role: NonNullable<Item["role"]>, label: string): Item => zh ? { role, label } : { role };
  // Mirror Electron 46's platform-specific editMenu and windowMenu defaults. Supplying
  // labels on the parent alone leaves the generated submenus in English.
  const edit: Item = { role: "editMenu", label: zh ? "编辑" : "Edit" };
  const windowMenu: Item = { role: "windowMenu", label: zh ? "窗口" : "Window" };
  if (mac && zh) {
    edit.submenu = [
      macRole("undo", "撤销"), macRole("redo", "重做"), separator,
      macRole("cut", "剪切"), macRole("copy", "拷贝"), macRole("paste", "粘贴"),
      macRole("pasteAndMatchStyle", "粘贴并匹配样式"), macRole("delete", "删除"), macRole("selectAll", "全选"), separator,
      { label: "替换", submenu: [
        macRole("showSubstitutions", "显示替换"), separator, macRole("toggleSmartQuotes", "智能引号"),
        macRole("toggleSmartDashes", "智能破折号"), macRole("toggleTextReplacement", "文本替换"),
      ] },
      { label: "语音", submenu: [macRole("startSpeaking", "开始朗读"), macRole("stopSpeaking", "停止朗读")] },
    ];
    windowMenu.submenu = [macRole("minimize", "最小化"), macRole("zoom", "缩放"), separator, macRole("front", "前置全部窗口")];
  } else if (zh) {
    edit.submenu = [
      { role: "undo", label: "撤销" }, { role: "redo", label: "重做" }, separator,
      { role: "cut", label: "剪切" }, { role: "copy", label: "复制" }, { role: "paste", label: "粘贴" },
      { role: "delete", label: "删除" }, separator, { role: "selectAll", label: "全选" },
    ];
    windowMenu.submenu = [
      { role: "minimize", label: "最小化" }, { role: "zoom", label: "缩放" }, { role: "close", label: "关闭" },
    ];
  }
  const account: Item[] = [
    { label: zh ? "登录" : "Sign in", click: () => login() },
    { label: zh ? "换账号…" : "Switch Account…", click: () => login(true) },
    command("settings", zh ? "设置…" : "Settings…", "CmdOrCtrl+,"),
    ...preferences,
  ];
  const items: Item[] = [];
  if (mac) items.push({ label: displayName, submenu: [
    about, separator, ...account, separator, macRole("services", "服务"), separator,
    macRole("hide", `隐藏 ${displayName}`), macRole("hideOthers", "隐藏其他"), macRole("unhide", "全部显示"), separator, quit,
  ] });
  items.push(
    { label: zh ? "文件" : "File", submenu: [
      command("new-window", zh ? projectText.zh.newWindow : projectText.en.newWindow),
      command("new", zh ? "新建…" : "New…", "CmdOrCtrl+N"),
      ...resume ? [{ id: "continue-project", label: zh ? projectText.zh.resume : projectText.en.resume, click: resume }] : [],
      ...mac ? [] : [separator, ...account],
      separator, { role: "close", label: zh ? "关闭窗口" : "Close Window", accelerator: "CmdOrCtrl+W" },
      ...mac ? [] : [separator, quit],
    ] },
    edit,
    { label: zh ? "显示" : "View", submenu: [
      command("reload", zh ? "刷新" : "Reload", "CmdOrCtrl+R"), separator,
      { role: "resetZoom", label: zh ? "实际大小" : "Actual Size", accelerator: "CmdOrCtrl+0" },
      { role: "zoomIn", label: zh ? "放大" : "Zoom In", accelerator: mac ? "Cmd+=" : "Ctrl+Plus" },
      { role: "zoomOut", label: zh ? "缩小" : "Zoom Out", accelerator: "CmdOrCtrl+-" },
      ...mac ? macShortcuts(zh) : [separator, {
        role: "togglefullscreen" as const, label: zh ? "切换全屏" : "Toggle Full Screen", accelerator: "F11",
      }],
    ] },
    { label: zh ? "前往" : "Go", submenu: [
      command("back", zh ? "后退" : "Back", mac ? "Cmd+[" : "Alt+Left"),
      command("forward", zh ? "前进" : "Forward", mac ? "Cmd+]" : "Alt+Right"),
    ] },
    windowMenu,
    { role: "help", label: zh ? "帮助" : "Help", submenu: [
      command("help", zh ? "Studio 帮助" : "Studio Help", mac ? undefined : "F1"),
      separator, ...support, ...mac ? [] : [separator, about],
    ] },
  );
  return items;
}

// AppKit supplies the visible full-screen command. Electron removes hidden
// togglefullscreen roles on menu open, so bind the fallback to the focused window.
function macShortcuts(zh: boolean): Item[] {
  return [
    { role: "zoomIn", label: zh ? "放大" : "Zoom In", accelerator: "Cmd+Shift+=",
      visible: false, acceleratorWorksWhenHidden: true },
    { label: zh ? "切换全屏" : "Toggle Full Screen", accelerator: "Ctrl+Cmd+F",
      visible: false, acceleratorWorksWhenHidden: true,
      click: (_, win) => { if (win && !win.isDestroyed()) setEditorFullScreen(win, !win.isFullScreen()); } },
  ];
}
