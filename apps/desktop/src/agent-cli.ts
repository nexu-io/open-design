import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, readdir, realpath, stat } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join, relative, sep } from "node:path";
import { endpoint, type Agent } from "./agent-config.js";

const windows = process.platform === "win32";
const system = windows ? [join(process.env.SystemRoot ?? "C:\\Windows", "System32")] :
  ["/usr/bin", "/bin", "/opt/homebrew/bin", "/usr/local/bin"];

async function versions(root: string, suffix: string): Promise<string[]> {
  try {
    return (await readdir(root)).filter(v => /^v?\d+\.\d+\.\d+$/.test(v))
      .sort((a, b) => b.localeCompare(a, "en", { numeric: true })).slice(0, 12).map(v => join(root, v, suffix));
  } catch { return []; }
}

async function locateAgent(agent: Agent, home: string): Promise<string | undefined> {
  const local = process.env.LOCALAPPDATA ?? join(home, "AppData/Local");
  const dirs = [join(home, ".local/bin"), join(home, ".npm-global/bin"), join(home, ".volta/bin"),
    join(home, ".cargo/bin"), ...system, ...await versions(join(home, ".nvm/versions/node"), "bin"),
    ...await versions(join(home, ".local/share/fnm/node-versions"), "installation/bin"),
    ...await versions(join(home, "Library/Application Support/fnm/node-versions"), "installation/bin")];
  if (windows) dirs.push(join(process.env.APPDATA ?? join(home, "AppData/Roaming"), "npm"),
    join(local, "Programs", agent), join(local, "Volta/bin"), join(local, "Microsoft/WinGet/Links"),
    ...await versions(join(local, "fnm/node-versions"), "installation"),
    ...await versions(join(process.env.APPDATA ?? join(home, "AppData/Roaming"), "nvm"), ""));
  if (process.platform === "darwin" && agent === "codex") dirs.push("/Applications/Codex.app/Contents/Resources",
    join(home, "Applications/Codex.app/Contents/Resources"));
  const cwd = await realpath(process.cwd());
  for (const dir of dirs) {
    if (!isAbsolute(dir) || dir.startsWith("\\\\")) continue;
    const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
    const triple = arch + (windows ? "-pc-windows-msvc" : process.platform === "darwin" ? "-apple-darwin" : "-unknown-linux-musl");
    const modules = windows ? join(dir, "node_modules") : join(dirname(dir), "lib/node_modules");
    const native = agent === "claude" ? [join(modules, "@anthropic-ai/claude-code/bin/claude.exe")] :
      ["bin", "codex"].map(bin => join(modules, "@openai/codex/node_modules/@openai",
        "codex-" + process.platform + "-" + process.arch, "vendor", triple, bin, windows ? "codex.exe" : "codex"));
    for (const candidate of [...native, join(dir, agent + (windows ? ".exe" : ""))]) {
      try {
        const file = await realpath(candidate);
        const fromCwd = relative(cwd, file);
        if (dirname(candidate) === cwd || dirname(file) === cwd || (cwd !== home && cwd !== "/" && !isAbsolute(fromCwd) &&
            !fromCwd.startsWith(".." + sep)) || /[\r\n\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(file) ||
            file.split(sep).includes(".bin") || windows && !file.toLowerCase().endsWith(".exe")) continue;
        await access(file, constants.X_OK);
        const info = await stat(file);
        if (!info.isFile() || !windows && (info.mode & 0o022)) continue;
        // A symlink into an arbitrary checkout is not a global installation.
        const roots = [dir, modules, join(home, ".local/share/claude/versions"), "/opt/homebrew/Cellar",
          "/opt/homebrew/Caskroom", "/usr/local/Cellar", "/usr/local/Caskroom", join(local, "Microsoft/WinGet/Packages")];
        if (roots.some(root => file.startsWith(root + sep))) return file;
      } catch { /* Try the next known installation. */ }
    }
  }
}

export async function findAgent(agent: Agent, home: string): Promise<string | undefined> {
  if (home.split(sep).some(part => part === "." || part === "..")) return;
  if (windows ? !/^[a-z]:\\Users\\[^\\]+/i.test(home) : !/^\/(?:Users|home)\/[^/]+/.test(home)) return;
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([locateAgent(agent, home), new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), 3000);
    })]);
  } finally { clearTimeout(timer); }
}

export type Command = "version" | "help" | "get" | "login" | "logout";
export function args(command: Command): string[] {
  if (command === "version") return ["--version"];
  if (command === "help") return ["mcp", "--help"];
  return ["mcp", command, "opendesign", ...command === "get" ? ["--json"] : []];
}

export function runAgent(file: string, home: string, cwd: string, command: Command, signal: AbortSignal):
  Promise<string> {
  signal.throwIfAborted();
  const env: NodeJS.ProcessEnv = { HOME: home, PATH: [dirname(file), ...system].join(delimiter) };
  for (const key of ["CODEX_HOME", "CLAUDE_CONFIG_DIR", "SystemRoot", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "TEMP", "TMP", "TMPDIR",
    "DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "LANG"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return new Promise((resolve, reject) => {
    const child = spawn(file, args(command), { cwd, env, windowsHide: true, shell: false,
      detached: !windows, stdio: ["ignore", "pipe", "pipe"] });
    let output = "", errors = "", stopped = false;
    function stop(): void {
      stopped = true;
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
      try {
        if (windows) child.kill("SIGKILL");
        else process.kill(-child.pid, "SIGKILL");
      } catch { child.kill("SIGKILL"); }
    }
    const timer = setTimeout(stop, command === "login" ? 180_000 : 15_000);
    signal.addEventListener("abort", stop, { once: true });
    for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => {
      if (stopped || command === "logout") return;
      if (command === "login") {
        if (chunk.includes("isn't an interactive terminal")) errors = "interactive";
        return;
      }
      if (output.length + errors.length + chunk.length > 131072) stop();
      else if (stream === child.stdout) output += chunk.toString();
      else if (command === "get") errors += chunk.toString();
    });
    child.on("error", () => { stopped = true; });
    child.once("close", code => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      if (!stopped && !signal.aborted) {
        if (code === 0) return resolve(output);
        if (command === "login" && errors === "interactive") return resolve("interactive");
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
  return item.name === "opendesign" && item.enabled === true && item.transport?.type === "streamable_http" &&
    item.transport.url === endpoint ? "connected" : "conflict";
}
