import catalog from "./i18n/diagnostics.json" with { type: "json" };
import { nativeOptions } from "./native-options.js";
import { app, dialog, Menu, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { dirname, join } from "node:path";
import { z } from "zod";
import { type HealthReports, quarantineCorruptFile, SafeJsonFile } from "@open-design/desktop-adapters";
import { loginItem } from "./login-item.js";
import { requestRestart } from "./quit.js";

const schema = z.object({
  hardwareAcceleration: z.boolean().catch(true),
  downloadNotifications: z.boolean().catch(true),
});
const preferencePath = () => join(dirname(app.getPath("userData")), "preferences.json");

function storage() {
  return new SafeJsonFile({
    filePath: preferencePath(), schema,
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

export function diagnosticsDisabled(env: Pick<NodeJS.ProcessEnv, "DO_NOT_TRACK" | "OD_TELEMETRY_DISABLED">): boolean {
  return env.DO_NOT_TRACK === "1" || env.OD_TELEMETRY_DISABLED === "1";
}

export function desktopEnvironment(): { localAppData: string | undefined; telemetryDisabled: boolean } {
  const { LOCALAPPDATA, DO_NOT_TRACK, OD_TELEMETRY_DISABLED } = process.env;
  return { localAppData: LOCALAPPDATA, telemetryDisabled: diagnosticsDisabled({ DO_NOT_TRACK, OD_TELEMETRY_DISABLED }) };
}

export function preferencesMenu(win: BrowserWindow, zh: boolean, forcedOff: boolean, reports?: HealthReports): MenuItemConstructorOptions {
  const login = loginItem(app, process.platform, process.execPath, desktopEnvironment().localAppData);
  let showing = false;
  const available = () => !win.isDestroyed() && win.isEnabled() && !showing;
  async function prompt(options: Electron.MessageBoxOptions, onConfirm?: () => void): Promise<void> {
    if (!available()) return;
    showing = true;
    try {
      const { response } = await dialog.showMessageBox(win, options);
      if (response === 1 && !win.isDestroyed() && win.isEnabled()) onConfirm?.();
    } catch { /* A closing window can dismiss its sheet. */ }
    finally { showing = false; }
  }
  const notice = (message: string): void => {
    void prompt({ type: "warning", message, buttons: [zh ? "好" : "OK"] });
  };
  const messages = {
    install: process.platform === "darwin"
      ? (zh ? "请先将应用移到“应用程序”文件夹并重新打开。" : "Move the app to Applications and reopen it first.")
      : (zh ? "请先安装应用，再从安装目录打开。" : "Install the app and open the installed copy first."),
    approval: zh ? "请在“系统设置”→“通用”→“登录项与扩展”中允许此应用。" : "Allow this app in System Settings → General → Login Items & Extensions.",
    denied: zh ? "无法更改开机启动，请检查系统启动项设置。" : "Could not change startup. Check your system login or startup settings.",
  };
  function toggle(key: keyof z.infer<typeof schema>, item: Electron.MenuItem): void {
    if (!available()) {
      item.checked = !item.checked;
      return;
    }
    try {
      const file = storage();
      let current;
      try { current = file.read(); }
      catch { quarantineCorruptFile(preferencePath(), schema); }
      if (current && current.writerVersion !== 1) throw Error("Unknown preferences version");
      file.write({ ...(current?.data ?? schema.parse({})), [key]: item.checked });
    } catch {
      item.checked = read()[key];
      return notice(zh ? "无法保存桌面选项。" : "Could not save desktop options.");
    }
    if (key === "hardwareAcceleration") void prompt({
      message: zh ? "重启应用后，硬件加速设置才会生效。" : "Restart the app to apply hardware acceleration changes.",
      buttons: zh ? ["稍后", "立即重启"] : ["Later", "Restart now"], defaultId: 0, cancelId: 0,
    }, () => requestRestart(win));
  }
  const prefs = read();
  const items: MenuItemConstructorOptions[] = [
    {
      type: "checkbox", label: zh ? "开机启动" : "Open at login",
      click(item) {
        if (!available()) return refresh();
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
  ];
  const copy = zh ? catalog.zh : catalog.en;
  const reportLabel = copy.toggle;
  if (reports) items.push({
    label: reportLabel,
    type: "checkbox",
    async click(item) {
      refresh();
      if (!available() || !item.enabled) return;
      const allow = reports.status === "off";
      showing = true;
      try {
        if (allow) {
          const { response } = await dialog.showMessageBox(win, {
            message: copy.share,
            detail: copy.detail,
            buttons: copy.permission, defaultId: 0, cancelId: 0,
          });
          if (response !== 1 || win.isDestroyed() || !win.isEnabled()) return;
        }
        const saved = reports.consent(allow);
        refresh();
        if (!await saved && !win.isDestroyed()) {
          await dialog.showMessageBox(win, {
            type: "warning",
            message: copy.warning,
          });
        }
      } catch { /* A closing window can dismiss the sheet. */ }
      finally { showing = false; refresh(); }
    },
  });
  if (reports) items.push({
    label: copy.upload,
    async click() {
      if (!available() || reports.status !== "on") return;
      const id = await reports.upload();
      if (!id) return notice(copy.full);
      await prompt({
        message: copy.queued,
        detail: copy.ticket.replace("{id}", id),
        buttons: [copy.done],
      });
    },
  });
  items.push(...nativeOptions(win, zh, available, notice));
  const submenu = Menu.buildFromTemplate(items);
  function refresh(): void {
    if (reports) {
      const item = submenu.items[3]!;
      submenu.items[4]!.enabled = reports.status === "on";
      item.checked = reports.status === "on";
      item.enabled = reports.status !== "loading" && reports.status !== "saving";
      item.label = reports.status === "uncertain" ? (zh ? "重试关闭诊断共享" : "Retry turning off diagnostics") :
        reports.status === "saving" ? (zh ? "正在保存，请勿退出…" : "Saving, keep the app open…") :
        reportLabel;
    }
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
  return { label: zh ? "桌面选项" : "Desktop Options", submenu };
}
