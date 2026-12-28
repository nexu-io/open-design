import { execFile, spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, readdir, realpath, stat } from "node:fs/promises";
import { userInfo } from "node:os";
import { delimiter, dirname, isAbsolute, join, posix, relative, sep, win32 } from "node:path";

import { localWindowsPath, windowsAgentRoots } from "./agent-windows.js";

export type Agent = "claude" | "codex";
export const endpoint: string = "https://apps.open-design.ai/mcp";

const windows = process.platform === "win32";
const system = windows ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32")] :
  ["/usr/bin", "/bin", "/opt/homebrew/bin", "/usr/local/bin"];

async function versions(root: string, suffix: string): Promise<string[]> {
  try {
    if (windows && (!localPath(root) || win32.relative(root, await realpath(root)))) return [];
    return (await readdir(root)).filter(v => /^v?\d+\.\d+\.\d+$/.test(v))
      .sort((a, b) => b.localeCompare(a, "en", { numeric: true })).slice(0, 12).map(v => join(root, v, suffix));
  } catch { return []; }
}

// npm can nest platform packages under the CLI or hoist them next to it.
// Bundled distributions also resolve vendor directly under @openai/codex.
export function codexBinaries(modules: string, platform: NodeJS.Platform, arch: string): string[] {
  if (arch !== "arm64" && arch !== "x64") return [];
  const os = platform === "win32" ? "pc-windows-msvc" : platform === "darwin" ? "apple-darwin" : "unknown-linux-musl";
  const triple = (arch === "arm64" ? "aarch64-" : "x86_64-") + os;
  const path = platform === "win32" ? win32 : posix;
  const cli = path.join(modules, "@openai", "codex");
  const target = path.join("@openai", "codex-" + platform + "-" + arch);
  const roots = [path.join(cli, "node_modules", target), path.join(modules, target), cli];
  return roots.flatMap(root => ["bin", "codex"].map(bin =>
    path.join(root, "vendor", triple, bin, platform === "win32" ? "codex.exe" : "codex")));
}

// agy is a turn provider only. Never offer it the persistent MCP setup commands.
type Binary = Agent | "agy";
export interface Program<A extends Binary = Agent> {
  agent: A;
  file: string;
  target: string;
  script?: string;
}

function localPath(path: string): boolean {
  if (windows) return localWindowsPath(path);
  return isAbsolute(path) && !path.startsWith("\\\\") && !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(path) &&
    !path.split(/[\\/]/).some(part => part === "." || part === "..");
}

async function executable(path: string, cwd: string, home: string, roots: string[], script = false): Promise<string> {
  const target = await realpath(path);
  const fromCwd = relative(cwd, target);
  if (!localPath(target) || dirname(path) === cwd || dirname(target) === cwd ||
      (cwd !== home && cwd !== "/" && !isAbsolute(fromCwd) && !fromCwd.startsWith(".." + sep)) ||
      target.split(sep).includes(".bin") || !roots.some(root => target.startsWith(root + sep)) ||
      windows && (script ? !/\.js$/i.test(target) : !/\.exe$/i.test(target))) throw Error("Not an installation");
  await access(target, script ? constants.R_OK : constants.X_OK);
  const info = await stat(target);
  if (!info.isFile() || !windows && ((info.mode & 0o022) || (info.uid !== 0 && info.uid !== process.getuid?.()))) throw Error("Unsafe program");
  return target;
}

async function locateAgent<A extends Binary>(agent: A, home: string): Promise<Program<A> | undefined> {
  home = await realpath(home);
  const local = process.env.LOCALAPPDATA ?? join(home, "AppData/Local");
  const roaming = process.env.APPDATA ?? join(home, "AppData/Roaming");
  const dirs = [join(home, ".local/bin"), join(home, ".npm-global/bin"), join(home, ".volta/bin"),
    join(home, ".cargo/bin"), join(home, ".local/share/codex-npm/bin"),
    ...await versions(join(home, ".nvm/versions/node"), "bin"),
    ...await versions(join(home, ".local/share/fnm/node-versions"), "installation/bin"),
    ...await versions(join(home, "Library/Application Support/fnm/node-versions"), "installation/bin")];
  if (windows && localPath(local) && localPath(roaming)) dirs.push(join(roaming, "npm"),
    join(local, "Programs", agent), join(local, "Volta/bin"), join(local, "Microsoft/WinGet/Links"),
    ...await versions(join(local, "fnm/node-versions"), "installation"),
    ...await versions(join(roaming, "nvm"), ""));
  if (windows && agent === "agy" && localPath(local)) dirs.push(join(local, "agy/bin"));
  if (process.platform === "darwin" && agent === "codex") dirs.push("/Applications/Codex.app/Contents/Resources",
    join(home, "Applications/Codex.app/Contents/Resources"));
  dirs.push(...system);
  const cwd = await realpath(process.cwd());
  if (windows) {
    const extra = windowsAgentRoots(home, {
      LOCALAPPDATA: local, APPDATA: roaming, ProgramFiles: process.env.ProgramFiles,
      NPM_CONFIG_PREFIX: process.env.NPM_CONFIG_PREFIX ?? process.env.npm_config_prefix,
      PNPM_HOME: process.env.PNPM_HOME, NVM_HOME: process.env.NVM_HOME, FNM_DIR: process.env.FNM_DIR,
    });
    dirs.push(...extra.bins);
    for (const root of extra.nvm) dirs.push(...await versions(root, ""));
    for (const root of extra.fnm) dirs.push(...await versions(join(root, "node-versions"), "installation"));
  }
  const nodeDirs = [...new Set(dirs.filter(localPath))];
  const trusted = [join(home, ".local/share/claude/versions"), join(home, ".volta/tools"),
    "/opt/homebrew/Cellar", "/opt/homebrew/Caskroom", "/usr/local/Cellar", "/usr/local/Caskroom",
    ...(windows && localPath(local) ? [join(local, "Microsoft/WinGet/Packages"), join(local, "Volta/tools")] : [])];
  for (const dir of nodeDirs) {
    if (agent === "agy") {
      const file = join(dir, windows ? "agy.exe" : "agy");
      try {
        const target = await executable(file, cwd, home, [dir, ...trusted]);
        if (!/\.[cm]?js$/i.test(target)) return { agent, file, target };
      } catch { continue; }
      continue;
    }
    const modules = windows ? join(dir, "node_modules") : join(dirname(dir), "lib/node_modules");
    const native = agent === "claude" ? [join(modules, "@anthropic-ai/claude-code/bin/claude.exe")] :
      codexBinaries(modules, process.platform, process.arch);
    const roots = [dir, modules, ...trusted];
    const js = join(modules, agent === "claude" ? "@anthropic-ai/claude-code/cli.js" : "@openai/codex/bin/codex.js");
    for (const candidate of [...native, join(dir, agent + (windows ? ".exe" : "")), js]) {
      try {
        const target = await executable(candidate, cwd, home, roots, candidate === js);
        if (/\.[cm]?js$/i.test(target)) {
          if (target !== await realpath(js)) continue;
          for (const bin of [dir, ...nodeDirs]) {
            try {
              const file = join(bin, windows ? "node.exe" : "node");
              return { agent, file, target: await executable(file, cwd, home, [bin, ...trusted]), script: target };
            } catch { /* Try the next trusted Node installation. */ }
          }
          continue;
        }
        // Volta dispatches by argv[0]. Keep the validated entry point's name.
        return { agent, file: candidate, target };
      } catch { /* Try the next known installation. */ }
    }
  }
}

export async function findAgent<A extends Binary>(agent: A, home: string): Promise<Program<A> | undefined> {
  if (!localPath(home) || dirname(home) === home || !windows && dirname(home) === "/") return;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([locateAgent(agent, home).catch(() => undefined), new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), 3000);
    })]);
  } finally { clearTimeout(timer); }
}

export type Command = "version" | "help" | "get" | "login" | "logout" | "add" | "remove";
export function args(agent: Agent, command: Command): string[] {
  if (command === "version") return ["--version"];
  if (command === "help") return ["mcp", "--help"];
  if (command === "add") return agent === "codex" ? ["mcp", "add", "opendesign", "--url", endpoint] :
    ["mcp", "add", "--scope", "user", "--transport", "http", "opendesign", endpoint];
  if (command === "remove" && agent === "claude") return ["mcp", "remove", "--scope", "user", "opendesign"];
  return ["mcp", command, "opendesign", ...command === "get" ? ["--json"] : []];
}

export function invocation(program: Program, command: Command): string[] {
  return [program.file, ...program.script ? [program.script] : [], ...args(program.agent, command)];
}

export function killAgent(child: import("node:child_process").ChildProcess, env: NodeJS.ProcessEnv): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (windows) {
      execFile(join(system[0]!, "taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"],
        { windowsHide: true, timeout: 3000, env }, error => { if (error) child.kill("SIGKILL"); });
    }
    else process.kill(-child.pid, "SIGKILL");
  } catch { child.kill("SIGKILL"); }
}

export function agentEnvironment(file: string, home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { HOME: home, PATH: [dirname(file), ...system].join(delimiter) };
  // Claude Code uses USER to select the same Keychain account as the terminal.
  const accountKeys = windows ? ["USER", "LOGNAME", "USERNAME"] : ["USER", "LOGNAME"];
  for (const key of [...accountKeys, "CODEX_HOME", "CLAUDE_CONFIG_DIR", "SystemRoot", "USERPROFILE", "LOCALAPPDATA", "APPDATA",
    "TEMP", "TMP", "TMPDIR", "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "LANG"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  if (accountKeys.some(key => !env[key])) {
    try {
      const { username } = userInfo();
      if (username) for (const key of accountKeys) env[key] ??= username;
    } catch { /* Leave unavailable names unset. */ }
  }
  return env;
}

export function runAgent(program: Program, home: string, cwd: string, command: Command, signal: AbortSignal):
  Promise<string> {
  signal.throwIfAborted();
  const { file } = program;
  const env = agentEnvironment(file, home);
  return new Promise((resolve, reject) => {
    const child = spawn(file, invocation(program, command).slice(1), { cwd, env, windowsHide: true, shell: false,
      detached: !windows, stdio: ["ignore", "pipe", "pipe"] });
    let output = "", errors = "", stopped = false;
    function stop(): void {
      stopped = true;
      killAgent(child, env);
    }
    const timer = setTimeout(stop, command === "login" || command === "add" ? 180_000 : 15_000);
    signal.addEventListener("abort", stop, { once: true });
    for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => {
      if (stopped || command === "logout" || command === "add" || command === "remove" || command === "login") return;
      if (output.length + errors.length + chunk.length > 131072) stop();
      else if (stream === child.stdout) output += chunk.toString();
      else if (command === "get") errors += chunk.toString();
    });
    child.on("error", () => { stopped = true; });
    child.once("close", code => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      if (!stopped && !signal.aborted) {
        if (code === 0 && (command !== "get" || output.trim())) return resolve(output);
        if (command === "get" && code === 1 && /^Error: No MCP server named 'opendesign' found\.$/m.test(errors))
          return resolve("");
      }
      reject(Error("Agent command failed"));
    });
  });
}

export function codexStatus(result: string): "missing" | "conflict" | "connected" {
  if (!result) return "missing";
  const item = JSON.parse(result);
  return item.name === "opendesign" && item.transport?.type === "streamable_http" &&
    item.transport.url === endpoint ? "connected" : "conflict";
}
