import { app, dialog, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { mkdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { agentPaths, recoveryWarning } from "./agent-recovery.js";
import { findAgent, invocation, runAgent, type Command, type Program } from "./agent-cli.js";
import { backupPath, endpoint, type Agent } from "./agent-config.js";
import { changeAgent, inspect, type Action } from "./agent-change.js";
import { attachAgentIntent, type AgentIntent } from "./agent-intent.js";
import type { DesktopShellRuntime } from "./main.js";

let busy = false;
export function connectingAgent(): boolean { return busy; }

const command = (program: Program, key: Command): string =>
  invocation(program, key).map(arg => /\s/.test(arg) ? JSON.stringify(arg) : arg).join(" ");

export function attachLocalAgents(
  win: BrowserWindow, zh: boolean, runtime: DesktopShellRuntime, ready: () => boolean,
): MenuItemConstructorOptions[] {
  if (runtime.getState().boot.safeModeActive) return [];
  const title = zh ? "连接本机 Agent" : "Connect a local agent";
  const cancel = zh ? "取消" : "Cancel";
  const { home, claude, codex } = agentPaths();
  const cwd = join(runtime.dataRootDir, "agent-run");
  let active: AbortController | undefined;
  let confirmed = false;
  const stop = (): void => active?.abort();
  const navigate = (): void => { if (!confirmed) stop(); };
  app.on("before-quit", stop);
  win.on("close", stop);
  const view = win.webContents;
  view.on("did-navigate", navigate);
  win.once("closed", () => { stop(); view.off("did-navigate", navigate); app.off("before-quit", stop); });

  async function click(intent?: AgentIntent): Promise<void> {
    const { phase, activeAccountId, hydrationId } = runtime.getState().session;
    const controller = new AbortController();
    const { signal } = controller;
    let prompting = false;
    function current(): boolean {
      const { session, boot, quit } = runtime.getState();
      // Other modal sheets temporarily disable the parent during a confirmed command.
      return !signal.aborted && (!intent || confirmed || intent.current()) && !win.isDestroyed() &&
        (confirmed || prompting || win.isEnabled()) && ready() && !boot.safeModeActive &&
        quit.phase === "Idle" && session.phase !== "Draining" && session.phase === phase &&
        session.activeAccountId === activeAccountId && session.hydrationId === hydrationId;
    }
    if (busy || !current()) return;
    busy = true;
    active = controller;
    const leave = (_: unknown, _url: string, main: boolean): void => {
      if (main && intent && !confirmed && !intent.current()) stop();
    };
    view.on("did-navigate-in-page", leave);
    const timer = setInterval(() => { if (!current()) stop(); }, 100);
    async function ask(message: string, detail: string, buttons = [zh ? "好" : "OK"]): Promise<number> {
      if (!current()) return 0;
      prompting = true;
      let response: number;
      try {
        const prompt = dialog.showMessageBox(win, {
          title, message, detail, buttons, noLink: true, defaultId: 0, cancelId: 0, signal,
        });
        intent?.shown();
        ({ response } = await prompt);
      } finally { prompting = false; }
      if (!current()) return 0;
      intent?.answered();
      return response;
    }
    const account = zh ? "连接对本机系统用户生效，与桌面账号无关。登录的是你在浏览器里选的账号。" :
      "This connection belongs to your OS user, independently of the desktop account. Choose your account in the browser.";
    let backup = "";
    try {
      const agents: Agent[] = ["claude", "codex"];
      const names = ["Claude Code", "Codex"];
      const files = await Promise.all(agents.map(agent => findAgent(agent, home)));
      const paths = [claude, codex];
      const options = files.flatMap((file, i) => file ? [i] : []);
      const preview = files.map((file, i) => names[i] + " — " + (file ?
        [command(file, "version"), command(file, "help"), ...i ? [command(file, "get")] : [],
          paths[i]].join("\n") : zh ? "未找到" : "Not found")).join("\n\n");
      const choice = await ask(title, [account, endpoint, recoveryWarning(runtime.dataRootDir, zh), preview].filter(Boolean).join("\n\n"),
        [cancel, ...options.map(i => (zh ? "检查 " : "Check ") + names[i])]);
      const index = options[choice - 1];
      if (index === undefined) return;
      const agent = agents[index]!, file = files[index]!, path = paths[index]!;
      if (!isAbsolute(path) || path.startsWith("\\\\") || /[\r\n]/.test(path)) throw Error("Unsafe path");
      mkdirSync(cwd, { mode: 0o700, recursive: true });
      const run = async (key: Command, check: AbortSignal): Promise<string> => {
        if (!isDeepStrictEqual(await findAgent(agent, home), file)) throw Error("Agent changed");
        if (check === signal && !current()) controller.abort();
        return runAgent(file, home, cwd, key, check);
      };
      const version = (await run("version", signal)).match(/\b\d+\.\d+\.\d+\b/)?.[0];
      if (!version) throw Error("Unknown version");
      const help = await run("help", signal);
      const status = await inspect(agent, path, run, signal);
      const label = names[index] + " " + version;
      if (status === "conflict") {
        await ask(label, (zh ? "请先在 Agent 中重命名指向其他地址的 opendesign 项。" :
          "Rename the conflicting opendesign entry in the agent first.") + "\n" + path);
        return;
      }
      const connected = status === "connected";
      const login = agent === "codex" && /^\s*login\b/m.test(help);
      const logout = /^\s*logout\b/m.test(help);
      const manual = agent === "claude" ? (zh ? "在 Claude Code 里输入 /mcp 完成登录" : "Enter /mcp in Claude Code to sign in.") :
        (zh ? "请升级 Codex 后登录。" : "Upgrade Codex to sign in.");
      const revoke = zh ? "本机配置已移除。未确认退出登录，请在授权服务中撤销授权。" :
        "Local entry removed. Sign-out was not confirmed. Revoke access with the authorization service.";
      backup = backupPath(runtime.dataRootDir, agent);
      const details = [account, path, "opendesign → " + endpoint,
        zh ? "仅添加或断开时临时备份，失败时保留供手动恢复" : "Backup for add or disconnect only. Keep for manual recovery on failure.", backup];
      const actions: Action[] = [];
      const buttons = [cancel];
      if (!connected) {
        actions.push("add");
        buttons.push(zh ? "添加并登录" : "Add and sign in");
        details.push(command(file, "add"), agent === "claude" ? manual :
          zh ? "Codex 添加时会尝试打开浏览器登录。" : "Codex may open the browser during setup.");
        details.push(zh ? "失败时回滚" : "Rollback on failure", command(file, "remove"));
      } else {
        if (login) {
          actions.push("login");
          buttons.push(zh ? "登录" : "Sign in");
          details.push(command(file, "login"));
        } else details.push(manual);
        actions.push("remove");
        buttons.push(zh ? "断开" : "Disconnect");
        if (logout) details.push(command(file, "logout"));
        details.push(command(file, "remove"));
      }
      const answer = await ask(label + (connected ? zh ? " · 已连接" : " · Connected" : ""), details.join("\n"), buttons);
      const action = actions[answer - 1];
      if (!action || !current()) return;
      if (action === "login") backup = "";
      confirmed = true;
      const result = await changeAgent(agent, path, backup, action, logout, run, signal);
      await ask(label, result === "manual" ? manual : result === "revoke" ? revoke :
        result === "removed" ? zh ? "已移除本机配置。" : "Local entry removed." : zh ? "已连接。" : "Connected.");
    } catch {
      if (backup) backup = recoveryWarning(runtime.dataRootDir, zh, backup) ?? "";
      await ask(title, (zh ? "未完成。请检查版本和配置。" : "Could not finish. Check the version and configuration.") +
        (backup ? "\n" + backup : "")).catch(() => {});
    } finally {
      clearInterval(timer);
      view.off("did-navigate-in-page", leave);
      confirmed = false;
      busy = false;
      active = undefined;
    }
  }
  attachAgentIntent(win, runtime, () => !busy && ready(), click);
  return [{ label: title, click: () => click() }];
}
