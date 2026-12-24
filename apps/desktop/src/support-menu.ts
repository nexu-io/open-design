import { app, dialog, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { join } from "node:path";
import { exportDiagnosticBundle, fireAndLog } from "@open-design/desktop-adapters";
import type { DesktopShellRuntime } from "./main.js";
import { inspectNamespace } from "./legacy.js";

export function supportMenu(win: BrowserWindow, zh: boolean, runtime: DesktopShellRuntime): MenuItemConstructorOptions[] {
  const t = (cn: string, en: string) => zh ? cn : en;
  async function save(defaultPath: string, write: (path: string) => Promise<void> | void) {
    const result = await dialog.showSaveDialog(win, { defaultPath });
    if (result.canceled || !result.filePath || win.isDestroyed()) return;
    await write(result.filePath);
    if (!win.isDestroyed()) await dialog.showMessageBox(win, {
      message: t("已导出", "Export complete"), detail: result.filePath,
    });
  }

  async function legacy() {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: t("选择旧版 namespaces 下的 release-stable 系列目录", "Select a release-stable folder under namespaces"),
      defaultPath: join(app.getPath("appData"), "Open Design", "namespaces"),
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

  function item(label: string, action: () => Promise<unknown>): MenuItemConstructorOptions {
    return { label, click: () => fireAndLog(action().catch(() => {
      if (!win.isDestroyed()) dialog.showErrorBox(label, t(
        "操作失败。请检查源目录，并在旧版目录外选择新的文件名。",
        "Check the source folder and select a new file outside the legacy folder.",
      ));
    }), "support-menu") };
  }
  return [
    item(t("检查更新", "Check for updates"), () => dialog.showMessageBox(win, {
      message: t("内部测试版不自动更新，请装新包", "Internal builds do not update automatically. Install a new package."),
    })),
    item(t("导出诊断信息", "Export diagnostics"), () => save("diagnostics.zip",
      path => exportDiagnosticBundle(path, runtime.getState(), runtime.shellStore))),
    item(t("查看／导出旧版数据", "View or export legacy data"), legacy),
  ];
}
