import jobsCopy from "./job-copy.json" with { type: "json" };
import { nativeOptions } from "./native-options.js";
import { app, dialog, Menu, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { dirname, join } from "node:path";
import { z } from "zod";
import { type HealthReports, SafeJsonFile } from "@open-design/desktop-adapters";
import { loginItem } from "./login-item.js";
import { requestRestart } from "./quit.js";

const schema = z.object({
  hardwareAcceleration: z.boolean().catch(true),
  downloadNotifications: z.boolean().catch(true),
  taskNotifications: z.boolean().catch(false),
});

function storage() {
  return new SafeJsonFile({
    filePath: join(dirname(app.getPath("userData")), "preferences.json"), schema,
    currentReaderVersion: 1, currentWriterVersion: 1,
  });
}

function read() {
  try {
    const saved = storage().read();
    if (saved) return saved.data;
  } catch { /* Preferences must never block boot. */ }
  return schema.parse({});
}

export function downloadNotificationsEnabled(): boolean {
  return read().downloadNotifications;
}

export function taskNotificationsEnabled(): boolean {
  return read().taskNotifications;
}

export function hardwareAccelerationEnabled(): boolean {
  return read().hardwareAcceleration;
}

export function preferencesMenu(
  win: BrowserWindow,
  zh: boolean,
  forcedOff: boolean,
  reports?: HealthReports,
  jobs = false,
  localAgentMenu?: { readonly item: MenuItemConstructorOptions; readonly isLocalMode: () => boolean },
): MenuItemConstructorOptions {
  const login = loginItem(app, process.platform, process.execPath, process.env.LOCALAPPDATA);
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
      catch { file.quarantineCorrupt(); }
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
  const reportLabel = zh ? "分享崩溃与稳定性报告" : "Share crash and stability reports";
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
            message: zh ? "允许发送稳定性报告？" : "Share stability reports?",
            detail: zh
              ? `向 Sentry 的 refly-ai/open-design-web 项目发送错误代码、次数、版本、渠道、系统、架构、时间、随机编号及更新包下载和升级结果。下次启动起还会发送启动和会话结果。应用异常最多附带 8 帧代码位置（包内文件、行列、函数名和构建编号）。不含作品、账号、本机路径或设备标识。接收方可见 IP，保留时间待确认。本机待发记录 24 小时后过期。可随时关闭，已发送的数据无法撤回。`
              : `Send error codes, counts, version, channel, OS, architecture, times, random IDs and update download and upgrade outcomes to refly-ai/open-design-web in Sentry. Launch and session outcomes start on the next launch. App errors may include up to 8 code frames (package files, lines, columns, function names and build IDs). No work, accounts, local paths or device IDs. Sentry sees your IP. Retention is pending confirmation. Local reports expire after 24 hours. Turn off anytime. Sent reports cannot be recalled.`,
            buttons: zh ? ["取消", "允许"] : ["Cancel", "Allow"], defaultId: 0, cancelId: 0,
          });
          if (response !== 1 || win.isDestroyed() || !win.isEnabled()) return;
        }
        const saved = reports.consent(allow);
        refresh();
        if (!await saved && !win.isDestroyed()) {
          await dialog.showMessageBox(win, {
            type: "warning",
            message: zh ? "本次已停发。无法确认保存，重启后可能恢复发送。请重试关闭。" :
              "Sending stopped for now. Saving could not be confirmed. Reports may resume after restart. Retry turning them off.",
          });
        }
      } catch { /* A closing window can dismiss the sheet. */ }
      finally { showing = false; refresh(); }
    },
  });
  const jobText = jobsCopy[zh ? "zh" : "en"];
  if (jobs) items.push({
    id: "task-notifications", type: "checkbox", label: jobText.notify,
    checked: prefs.taskNotifications, click: item => toggle("taskNotifications", item),
  }, {
    label: jobText.help,
    click: () => void prompt({
      message: jobText.notify,
      detail: process.platform === "win32" ? jobText.windows : process.platform === "darwin" ? jobText.mac : jobText.other,
      buttons: [jobText.ok],
    }),
  });
  items.push(...nativeOptions(win, zh, available, notice));
  if (localAgentMenu) {
    items.push({ type: "separator" }, localAgentMenu.item);
  }
  const submenu = Menu.buildFromTemplate(items);
  function refresh(): void {
    if (localAgentMenu) {
      const toggleItem = submenu.items.find((entry) => entry.id === "local-agent-mode-toggle");
      if (toggleItem) toggleItem.checked = localAgentMenu.isLocalMode();
    }
    if (reports) {
      const item = submenu.items[3]!;
      item.checked = reports.status === "on";
      item.enabled = reports.status !== "loading" && reports.status !== "saving";
      item.label = reports.status === "uncertain" ? (zh ? "重试关闭稳定性报告" : "Retry turning off stability reports") :
        reports.status === "saving" ? (zh ? "正在保存，请勿退出…" : "Saving, keep the app open…") :
        reportLabel;
    }
    const task = submenu.items.find(entry => entry.id === "task-notifications");
    if (task) task.checked = taskNotificationsEnabled();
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
