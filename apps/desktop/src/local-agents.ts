import { app, dialog, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { lstat } from "node:fs/promises";
import { userInfo } from "node:os";
import { join, parse, sep } from "node:path";
import type { DesktopShellRuntime } from "./main.js";

const LOCAL_AGENTS_ENABLED = false;
const agents = [
  ["Claude Code", ".claude/", ".claude.json"],
  ["Codex", ".codex/"],
  ["Cursor", ".cursor/"],
  ["Windsurf", ".codeium/windsurf/"],
  ["OpenCode", ".config/opencode/"],
  ["Antigravity", ".gemini/antigravity/mcp_config.json", ".gemini/config/mcp_config.json"],
] as const;

type Trace = "found" | "missing" | "unknown";

// Check every ancestor, including the OS profile. Never resolve links or read contents.
async function probe(home: string, relative: string, current: () => boolean): Promise<Trace> {
  const root = parse(home).root;
  const profile = home.slice(root.length).split(sep);
  const parts = [...profile, ...relative.split("/").filter(Boolean)];
  let path = root;
  for (const [index, part] of parts.entries()) {
    if (!current()) return "unknown";
    path = join(path, part);
    try {
      const entry = await lstat(path);
      if (!current() || entry.isSymbolicLink()) return "unknown";
      if (index === parts.length - 1 && !relative.endsWith("/")) {
        return entry.isFile() && entry.nlink === 1 ? "found" : "unknown";
      }
      if (!entry.isDirectory()) return "unknown";
    } catch (error) {
      return index >= profile.length && (error as NodeJS.ErrnoException)?.code === "ENOENT"
        ? "missing" : "unknown";
    }
  }
  return "found";
}

async function scan(current: () => boolean): Promise<Trace[]> {
  const results: Trace[] = agents.map(() => "unknown");
  let home: string;
  try { home = userInfo().homedir; } catch { return results; }
  // Reject UNC/device paths, drive roots and system homes before any filesystem call.
  if (process.platform === "win32" ? !/^[a-z]:\\Users(?:\\[^\\/:]*[^\\/: .])+$/i.test(home)
    : !/^\/(?:Users|home)\/[^/]+(?:\/[^/]+)*$/.test(home)) return results;
  if (home.split(sep).some(part => part === "." || part === "..")) return results;

  // One outstanding stat at a time. A deadline cannot interrupt a blocked OS call.
  let expired = false;
  let timer: NodeJS.Timeout | undefined;
  const live = (): boolean => !expired && current();
  async function collect(): Promise<void> {
    for (const [index, [, ...paths]] of agents.entries()) {
      for (const path of paths) {
        const trace = await probe(home, path, live);
        if (!live()) return;
        results[index] = trace;
        if (trace !== "missing") break;
      }
    }
  }
  try {
    await Promise.race([collect(), new Promise<void>(resolve => {
      timer = setTimeout(() => { expired = true; resolve(); }, 2000);
    })]);
    return results;
  } finally {
    clearTimeout(timer);
  }
}

export function attachLocalAgents(
  win: BrowserWindow, zh: boolean, runtime: DesktopShellRuntime, enabled: boolean = LOCAL_AGENTS_ENABLED,
): MenuItemConstructorOptions[] {
  if (app.isPackaged || !enabled || runtime.getState().boot.safeModeActive) return [];
  const label = zh ? "本机 Agent" : "Local agents";
  let busy = false;
  let revision = 0;
  const invalidate = (): void => { revision++; };
  const view = win.webContents;
  view.on("did-navigate", invalidate);
  win.once("closed", () => {
    invalidate();
    view.off("did-navigate", invalidate);
  });

  async function click(): Promise<void> {
    const { phase, activeAccountId, hydrationId } = runtime.getState().session;
    const start = revision;
    function current(): boolean {
      const { boot, quit, session } = runtime.getState();
      return start === revision && !win.isDestroyed() && win.isEnabled() &&
        !boot.safeModeActive && quit.phase === "Idle" && session.phase !== "Draining" &&
        session.phase === phase && session.activeAccountId === activeAccountId &&
        session.hydrationId === hydrationId;
    }
    if (busy || !current()) return;
    busy = true;
    try {
      const { response } = await dialog.showMessageBox(win, {
        title: label, noLink: true, defaultId: 0, cancelId: 0,
        message: zh ? "检查本机 Agent 的安装痕迹？" : "Check for traces of local agents?",
        detail: zh ? "只检查文件和目录是否存在，不读取内容或运行程序。"
          : "Checks files and folders without reading contents or running programs.",
        buttons: zh ? ["取消", "仅检测"] : ["Cancel", "Scan only"],
      });
      if (!current() || response !== 1) return;
      const traces = await scan(current);
      if (!current()) return;
      const text = zh ? { found: "发现痕迹", missing: "未发现", unknown: "无法确认" }
        : { found: "Found traces", missing: "No traces", unknown: "Unknown" };
      await dialog.showMessageBox(win, {
        title: label, noLink: true, buttons: [zh ? "好" : "OK"],
        message: zh ? "痕迹不能证明已安装或连接。请在 Agent 中确认并授权。"
          : "Traces do not confirm installation or connection. Check and authorize in the agent.",
        detail: traces.map((trace, i) => agents[i]![0] + " — " + text[trace]).join("\n"),
      });
    } catch {
      // A closing window can reject a native prompt. Never expose raw OS errors.
    } finally { busy = false; }
  }
  return [{ label, click }];
}
