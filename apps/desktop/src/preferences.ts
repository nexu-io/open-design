import { app, dialog, Menu, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { join } from "node:path";
import { z } from "zod";
import { SafeJsonFile } from "@open-design/desktop-adapters";
import { loginItem } from "./login-item.js";
import { requestRestart } from "./quit.js";

const schema = z.object({
  hardwareAcceleration: z.boolean().catch(true),
  downloadNotifications: z.boolean().catch(true),
});
function storage() {
  return new SafeJsonFile({
    filePath: join(app.getPath("userData"), "preferences.json"), schema,
    currentReaderVersion: 1, currentWriterVersion: 1,
  });
}
function read() {
  try {
    const saved = storage().read();
    if (saved?.writerVersion === 1) return saved.data;
  } catch { /* Preferences must never block boot. */ }
  return schema.parse({});
}

export function downloadNotificationsEnabled(): boolean {
  return read().downloadNotifications;
}

export function hardwareAccelerationEnabled(): boolean {
  return read().hardwareAcceleration;
}

export function preferencesMenu(win: BrowserWindow, zh: boolean, forcedOff: boolean): MenuItemConstructorOptions {
  const login = loginItem(app, process.platform, process.execPath, process.env.LOCALAPPDATA);
  const notice = (message: string): void => {
    dialog.showMessageBoxSync(win, { type: "warning", message, buttons: [zh ? "好" : "OK"] });
  };
  const messages = {
    install: process.platform === "darwin"
      ? (zh ? "请先将应用移到“应用程序”文件夹并重新打开。" : "Move the app to Applications and reopen it first.")
      : (zh ? "请先安装应用，再从安装目录打开。" : "Install the app and open the installed copy first."),
    approval: zh ? "请在“系统设置”→“通用”→“登录项”中允许此应用。" : "Allow this app in System Settings → General → Login Items.",
    denied: zh ? "无法更改开机启动，请检查系统启动项设置。" : "Could not change startup. Check your system login or startup settings.",
  };
  function toggle(key: keyof z.infer<typeof schema>, item: Electron.MenuItem): void {
    if (win.isDestroyed()) return;
    const file = storage();
    try {
      const current = file.read();
      if (current && current.writerVersion !== 1) throw Error("Unknown preferences version");
      file.write({ ...(current?.data ?? schema.parse({})), [key]: item.checked });
    } catch {
      item.checked = read()[key];
      return notice(zh ? "无法保存偏好设置。" : "Could not save preferences.");
    }
    if (key === "hardwareAcceleration" && dialog.showMessageBoxSync(win, {
      message: zh ? "重启应用后，硬件加速设置才会生效。" : "Restart the app to apply hardware acceleration changes.",
      buttons: zh ? ["稍后", "立即重启"] : ["Later", "Restart now"], defaultId: 0, cancelId: 0,
    }) === 1) requestRestart(win);
  }
  const prefs = read();
  const submenu = Menu.buildFromTemplate([
    {
      type: "checkbox", label: zh ? "开机启动" : "Open at login",
      click(item) {
        if (win.isDestroyed()) return;
        const error = login.set(item.checked);
        refresh();
        if (error) notice(messages[error]);
      },
    },
    {
      type: "checkbox", label: zh ? "硬件加速" : "Hardware acceleration",
      checked: !forcedOff && prefs.hardwareAcceleration, enabled: !forcedOff,
      click: item => toggle("hardwareAcceleration", item),
    },
    {
      type: "checkbox", label: zh ? "下载完成通知" : "Notify when downloads finish",
      checked: prefs.downloadNotifications, click: item => toggle("downloadNotifications", item),
    },
  ]);
  function refresh(): void {
    const state = login.read();
    const item = submenu.items[0]!;
    item.checked = state?.enabled ?? false;
    item.enabled = login.supported && !!state;
  }
  refresh();
  win.on("focus", refresh);
  submenu.on("menu-will-show", refresh);
  win.once("closed", () => {
    win.off("focus", refresh);
    submenu.off("menu-will-show", refresh);
  });
  return { label: zh ? "偏好设置" : "Preferences", submenu };
}
