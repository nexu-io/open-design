import storageCopy from "./storage-copy.json" with { type: "json" };
import { dialog, shell, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { join } from "node:path";
import { exportDiagnosticBundle, fireAndLog } from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";
import { manualUpdate, updateTarget } from "./updater.js";
import { systemFolder } from "./native-options.js";
import { inspectNamespace } from "./legacy.js";

// Match od-landing shared/prod-shell/chrome.ts. Never take a URL from the page.
const destinations = {
  releases: "https://github.com/nexu-io/open-design/releases",
  feedback: "https://github.com/nexu-io/open-design/issues/new",
  feishu: "https://applink.feishu.cn/client/chat/chatter/add_by_link?link_token=693u7bdb-f9f2-42b3-8622-03c0ce94e9c2",
  discord: "https://discord.com/invite/M7NnHS9gNa",
} as const;

export function supportMenu(win: BrowserWindow, zh: boolean, runtime: DesktopShellRuntime): MenuItemConstructorOptions[] {
  const t = (cn: string, en: string) => zh ? cn : en;
  async function save(defaultPath: string, write: (path: string) => Promise<void> | void, title?: string) {
    const result = await dialog.showSaveDialog(win, title ? { defaultPath, title } : { defaultPath });
    if (result.canceled || !result.filePath || win.isDestroyed()) return;
    await write(result.filePath);
    if (!win.isDestroyed()) await dialog.showMessageBox(win, {
      message: t("已导出", "Export complete"), detail: result.filePath,
    });
  }

  async function legacy() {
    const appData = systemFolder("appData");
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: t("选择旧版 namespaces 下的 release-stable 系列目录", "Select a release-stable folder under namespaces"),
      ...(appData && { defaultPath: join(appData, "Open Design", "namespaces") }),
      properties: ["openDirectory"],
    });
    if (canceled || !filePaths[0] || win.isDestroyed()) return;
    const view = inspectNamespace(filePaths[0]);
    const count = view.projects.length;
    const summary = t(`旧版项目共 ${count} 个，跳过 ${view.skipped} 个`, `${count} legacy projects, ${view.skipped} skipped`);
    if (!count) {
      await dialog.showMessageBox(win, { message: summary });
      return;
    }
    let index = 0;
    while (!win.isDestroyed()) {
      const project = view.projects[index]!;
      const buttons = [t("关闭", "Close")];
      if (!project.external) buttons.push(t("导出离线包", "Export offline package"));
      const next = buttons.length;
      const note = project.external ? t("（外部项目，仅查看）", " (external, view only)") : "";
      if (count > 1) buttons.push(t("下一个", "Next"), t("上一个", "Previous"));
      const { response } = await dialog.showMessageBox(win, {
        message: summary, detail: `${index + 1}/${count}\n${project.name}\n${project.id}${note}`,
        buttons, cancelId: 0, defaultId: 0,
      });
      if (response === 0 || win.isDestroyed()) return;
      if (!project.external && response === 1) return save("legacy-project.json", path => view.save(project.id, path));
      index = (index + (response === next ? 1 : -1) + count) % count;
    }
  }

  function diagnosticError(error: unknown): string {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === "INVALID_FILENAME") return (zh ? storageCopy.zh : storageCopy.en).invalidName;
    return code === "EEXIST"
      ? t("文件已存在，未覆盖。请使用新的文件名。", "File already exists. Choose a new name. The original file was preserved.")
      : t("诊断信息导出失败。请检查目标目录的写入权限和可用空间。", "Could not export diagnostics. Check folder permissions and free space.");
  }

  function item(label: string, action: () => Promise<unknown>, describe?: (error: unknown) => string): MenuItemConstructorOptions {
    return { label, click: () => fireAndLog(action().catch(error => {
      if (!win.isDestroyed()) dialog.showErrorBox(label, describe?.(error) ?? t(
        "操作失败。请检查源目录，并在旧版目录外选择新的文件名。",
        "Check the source folder and select a new file outside the legacy folder.",
      ));
    }), "support-menu") };
  }
  function link(label: string, target: keyof typeof destinations) {
    return item(label, async () => shell.openExternal(destinations[target]),
      () => t("无法打开默认浏览器。", "Could not open the default browser."));
  }
  const updates: MenuItemConstructorOptions[] = [];
  if (updateTarget()) {
    updates.push({
      label: t("检查更新…", "Check for updates…"),
      click(entry) {
        const check = manualUpdate(win);
        if (!check) return;
        entry.enabled = false;
        entry.label = t("正在检查更新…", "Checking for updates…");
        fireAndLog(check().finally(() => {
          entry.label = t("检查更新…", "Check for updates…");
          entry.enabled = true;
        }), "manual-update");
      },
    });
  }
  return [
    ...updates,
    link(t("更新日志", "Release notes"), "releases"),
    link(t("提交反馈", "Send feedback"), "feedback"),
    link(t("加入飞书群", "Join Feishu group"), "feishu"),
    link(t("加入 Discord", "Join Discord"), "discord"),
    item(t("导出诊断信息", "Export diagnostics"), () => save("diagnostics.zip",
      path => exportDiagnosticBundle(path, runtime.getState(), runtime.shellStore),
      t("导出诊断信息（请选择新文件，不覆盖已有文件）", "Export diagnostics to a new file (no overwrite)")), diagnosticError),
    item(t("查看／导出旧版数据", "View or export legacy data"), legacy),
  ];
}
