import storageCopy from "./storage-copy.json" with { type: "json" };
import { probeFolder, folderStatus, selectedFolder } from "./download-folder.js";
import { app, dialog, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { dirname, isAbsolute, join } from "node:path";
import { type DesktopOptions, desktopOptions } from "@open-design/desktop-adapters";

const storage = () => desktopOptions(dirname(app.getPath("userData")));
export function options(): DesktopOptions {
  return storage().read();
}

let language: "system" | "en" | "zh" | undefined;
export function useChinese(): boolean {
  language ??= options().language;
  return language === "system" ? app.getLocale().startsWith("zh") : language === "zh";
}

export function systemFolder(key: "appData" | "downloads" | "documents" | "home"): string | undefined {
  try {
    const path = app.getPath(key);
    if (isAbsolute(path)) return path;
  } catch {
    // fail-open: redirected known folders can be offline. Try the next Save As location.
  }
  return undefined;
}

let warnedDirectory: { path: string | null; status: ReturnType<typeof folderStatus> | "missing" } | undefined;
export function downloadPath(win: BrowserWindow, name: string): string {
  const directory = options().directory;
  const custom = directory ? folderStatus(directory) : "verified";
  const target = directory && custom === "verified" ? directory : systemFolder("downloads");
  if (target && custom === "verified") {
    warnedDirectory = undefined;
    return join(target, name);
  }
  const status = target && custom !== "verified" ? custom : "missing";
  if (directory !== warnedDirectory?.path || (status !== "checking" && warnedDirectory.status !== status)) {
    warnedDirectory = { path: directory, status };
    void dialog.showMessageBox(win, {
      type: status === "unavailable" || status === "missing" ? "warning" : "info",
      message: (useChinese() ? storageCopy.zh : storageCopy.en)[status],
    }).catch(() => {});
  }
  // Save As accepts a bare filename when even the profile cannot be resolved.
  const fallback = target ?? systemFolder("documents") ?? systemFolder("home");
  return fallback ? join(fallback, name) : name;
}

export function nativeOptions(win: BrowserWindow, zh: boolean, available: () => boolean,
  notice: (message: string) => void): MenuItemConstructorOptions[] {
  const file = storage();
  const saved = file.read();
  const t = (cn: string, en: string) => zh ? cn : en;
  let selecting = false;
  const ready = () => !selecting && available();
  function save(change: Partial<DesktopOptions>) {
    if (!ready()) return false;
    try {
      file.save(change);
      if ("directory" in change) {
        selectedFolder(change.directory ?? null);
        warnedDirectory = undefined;
      }
      return true;
    }
    catch { notice(t("无法保存桌面选项。", "Could not save desktop options.")); return false; }
  }
  function toggle(key: "automaticUpdates" | "confirmQuit", label: string): MenuItemConstructorOptions {
    return { type: "checkbox", label, checked: saved[key], click(item) {
      if (!save({ [key]: item.checked })) item.checked = file.read()[key];
    } };
  }
  const languages = ["system", "zh", "en"] as const;
  const labels = [t("跟随系统", "System"), "简体中文", "English"];
  const folderError = t("请选择可写的本地目录。", "Choose a writable local folder.");
  return [
    { type: "separator" },
    { label: t("桌面语言（重启生效）", "Desktop language (after restart)"),
      submenu: languages.map((language, i) => ({
        label: labels[i]!, type: "radio", checked: saved.language === language,
        click(item) {
          if (!save({ language })) {
            item.menu.items[languages.indexOf(file.read().language)]!.checked = true;
          }
        },
      })) },
    { label: t("下载位置", "Download location"), submenu: [
      { label: t("选择文件夹…", "Choose folder…"), async click() {
        if (!ready()) return;
        selecting = true;
        let path;
        try {
          const result = await dialog.showOpenDialog(win, { properties: ["openDirectory", "createDirectory"] });
          if (!result.canceled) path = result.filePaths[0];
          const status = path && await probeFolder(path);
          if (path && status !== "verified") {
            path = undefined;
            if (!win.isDestroyed() && available()) notice(status === "unchecked"
              ? t("暂时无法检查下载目录，请稍后重试。这次可以用另存为选位置。", "Unable to check the download folder right now. Try again later. You can use Save As to choose a location this time.")
              : folderError);
          }
        } catch { notice(folderError); }
        finally { selecting = false; }
        if (!path || !ready()) return;
        if (win.isDestroyed()) return;
        save({ directory: path });
      } },
      { label: t("使用系统下载目录", "Use system Downloads folder"), click() { save({ directory: null }); } },
    ] },
    toggle("automaticUpdates", t("自动检查更新", "Automatically check for updates")),
    toggle("confirmQuit", t("退出前确认", "Confirm before quitting")),
  ];
}
