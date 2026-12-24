import { app, dialog, type BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { args, codexStatus, findAgent, runAgent, type Command } from "./agent-cli.js";
import { claudeStatus, configuration, connectedConfig, endpoint, readConfig, reconcileClaude, type Agent } from "./agent-config.js";
import { attachAgentIntent } from "./agent-intent.js";
import type { DesktopShellRuntime } from "./main.js";

let busy = false;

export function attachLocalAgents(
  win: BrowserWindow, zh: boolean, runtime: DesktopShellRuntime, ready: () => boolean,
): MenuItemConstructorOptions[] {
  if (runtime.getState().boot.safeModeActive) return [];
  const title = zh ? "连接本机 Agent" : "Connect a local agent";
  const cancel = zh ? "取消" : "Cancel";
  const home = homedir();
  const cwd = join(runtime.dataRootDir, "agent-run");
  let active: AbortController | undefined;
  const stop = (): void => active?.abort();
  app.on("before-quit", stop);
  win.on("close", stop);
  const view = win.webContents;
  view.on("did-navigate", stop);
  win.once("closed", () => { stop(); view.off("did-navigate", stop); app.off("before-quit", stop); });

  async function click(dismiss?: () => void, onPage?: () => boolean): Promise<void> {
    const { phase, activeAccountId, hydrationId } = runtime.getState().session;
    const controller = new AbortController();
    const { signal } = controller;
    function current(): boolean {
      const { session, boot, quit } = runtime.getState();
      return !signal.aborted && (!onPage || onPage()) && !win.isDestroyed() && win.isEnabled() && ready() && !boot.safeModeActive &&
        quit.phase === "Idle" && session.phase !== "Draining" && session.phase === phase &&
        session.activeAccountId === activeAccountId && session.hydrationId === hydrationId;
    }
    if (busy || !current()) return;
    busy = true;
    active = controller;
    let prompting = false;
    const timer = setInterval(() => { if (!current() && !prompting) stop(); }, 100);
    async function ask(message: string, detail: string, buttons = [zh ? "好" : "OK"]): Promise<number> {
      if (!current()) return 0;
      prompting = true;
      const { response } = await dialog.showMessageBox(win, {
        title, message, detail, buttons, noLink: true, defaultId: 0, cancelId: 0, signal,
      });
      prompting = false;
      if (response === 0 && buttons[0] === cancel && !signal.aborted) dismiss?.();
      return current() ? response : 0;
    }
    const account = zh ? "配置对这台电脑的当前系统用户生效，与桌面账号无关。登录的是你在浏览器里选的账号。" :
      "Applies to this computer’s OS user, independently of the desktop account. Sign in with the account you choose in the browser.";
    let backup = "";
    try {
      const agents: Agent[] = ["claude", "codex"];
      const names = ["Claude Code", "Codex"];
      const files = await Promise.all(agents.map(agent => findAgent(agent, home)));
      const paths = [join(process.env.CLAUDE_CONFIG_DIR || home, ".claude.json"),
        join(process.env.CODEX_HOME || join(home, ".codex"), "config.toml")];
      if (paths.some(path => !isAbsolute(path) || path.startsWith("\\\\") || /[\r\n]/.test(path))) throw Error("Unsafe path");
      const options = files.flatMap((file, i) => file ? [i] : []);
      const preview = files.map((file, i) => names[i] + " — " + (file ?
        [file + " --version", file + " mcp --help", ...i ? [file + " mcp get opendesign --json"] : [],
          paths[i]].join("\n") : zh ? "未找到" : "Not found")).join("\n\n");
      const choice = await ask(title, [account, endpoint, preview].join("\n\n"),
        [cancel, ...options.map(i => (zh ? "检查 " : "Check ") + names[i])]);
      const index = options[choice - 1];
      if (index === undefined) return;
      const agent = agents[index]!, file = files[index]!, path = paths[index]!;
      mkdirSync(cwd, { mode: 0o700, recursive: true });
      const run = (command: Command) => {
        if (!current()) throw Error("Cancelled");
        return runAgent(file, home, cwd, command, signal);
      };
      const version = (await run("version")).match(/\b\d+\.\d+\.\d+\b/)?.[0];
      if (!version) throw Error("Unknown version");
      const help = await run("help");
      const config = configuration(agent, path, runtime.dataRootDir);
      backup = config.backup;
      const status = agent === "claude" ? claudeStatus(config.before) : codexStatus(await run("get"));
      const label = names[index] + " " + version;
      if (status === "conflict" || config.present && !config.owned) {
        await ask(label, zh ? "同名项或配置有变化。请在 Agent 中检查并重命名冲突项，核对备份后重试。\n" + backup :
          "Name conflict or changed file. Review the backup and rename any conflicting entry in the agent.\n" + backup);
        return;
      }
      const connected = status === "connected";
      if (connected && !config.owned) {
        await ask(label + (zh ? " · 已连接" : " · Connected"), zh ?
          "此配置由其他程序创建。请在 Agent 中管理登录和断开。" :
          "This entry was added elsewhere. Manage sign-in and disconnection in the agent.");
        return;
      }
      let login = /^\s*login\b/m.test(help);
      const logout = /^\s*logout\b/m.test(help);
      const manual = agent === "claude" ? (zh ? "在 Claude Code 里输入 /mcp 完成登录" : "Enter /mcp in Claude Code to sign in.") :
        (zh ? "请升级 Codex 后登录。" : "Upgrade Codex to sign in.");
      const command = (key: Command) => file + " " + args(key).join(" ");
      const details = [account, path, "opendesign → " + endpoint,
        zh ? "备份至断开成功（0600）" : "Backup until successful disconnect (0600)", backup,
        login ? command("login") : manual];
      const actions = [cancel, connected ? zh ? "登录" : "Sign in" : zh ? "添加并登录" : "Add and sign in"];
      if (config.owned && connected) {
        actions.push(zh ? "断开并恢复" : "Disconnect and restore");
        details.push(logout ? command("logout") : zh ? "此版本需手动退出授权。" : "Sign out manually on this version.");
      }
      const action = await ask(label + (connected ? zh ? " · 已连接" : " · Connected" : ""), details.join("\n"), actions);
      if (!action) return;
      if (await findAgent(agent, home) !== file || !current()) return;
      if (readConfig(path) !== config.before) throw Error("Concurrent edit");
      const disconnect = action === 2 && config.owned && connected;
      const expected = connected ? config.before : connectedConfig(agent, config.before);
      const rollback = connected ? undefined : config.install();
      const undo = (): void => {
        if (agent === "claude" && expected) reconcileClaude(path, expected);
        rollback?.();
      };
      const abort = (): void => { try { undo(); } catch { /* Preserve concurrent edits and backup. */ } };
      signal.addEventListener("abort", abort, { once: true });
      try {
        if (agent === "codex" && codexStatus(await run("get")) !== "connected") throw Error("Mismatch");
        if (disconnect && logout) await run("logout");
        if (!disconnect && login && await run("login") === "interactive") login = false;
        if (!current()) throw Error("Cancelled");
        if (agent === "claude" && expected) reconcileClaude(path, expected);
        if (readConfig(path) !== expected) throw Error("Concurrent edit");
        if (disconnect) config.restore();
      } catch (error) {
        if (!signal.aborted) undo();
        throw error;
      } finally { signal.removeEventListener("abort", abort); }
      await ask(label, disconnect ? zh ? "已恢复原配置。" : "Original configuration restored." :
        login ? zh ? "已连接。" : "Connected." : manual);
    } catch {
      await ask(title, (zh ? "未完成。请检查 Agent 版本、登录和配置。若文件同时被修改，请核对备份。" :
        "Could not finish. Check the agent version, sign-in and configuration. Review the backup if edited concurrently.") +
        "\n" + backup).catch(() => {});
    } finally {
      clearInterval(timer);
      busy = false;
      active = undefined;
    }
  }
  attachAgentIntent(win, runtime, ready, click);
  return [{ label: title, click: () => click() }];
}
