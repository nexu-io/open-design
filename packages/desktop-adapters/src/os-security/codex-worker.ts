import { spawn } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, realpath, rename, rm, symlink } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { localWindowsPath } from "./agent-windows.js";
import { agentEnvironment, findAgent, killAgent, runAgent } from "./agent-cli.js";
import { assertNoSymlinkPath } from "./handle-guard.js";
import { createHash, randomUUID } from "node:crypto";

export interface CodexMessage {
  id?: number | string;
  method: string;
  params: Record<string, unknown>;
}

export interface CodexWorker {
  cwd: string;
  version: string;
  request(method: string, params: object): Promise<unknown>;
  send(message: object): void;
  closed: Promise<void>;
}

export class CodexUnavailable extends Error {}
export class CodexSignedOut extends Error {}
export class CodexIncompatible extends Error {}

const failed = (): Error => Error("Codex worker unavailable");

// Server and renderer identifiers never become path components.
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

async function owned(root: string, ids: string[]): Promise<string> {
  const path = join(await realpath(root), "codex-chats", ...ids.map(hash));
  assertNoSymlinkPath(path);
  return path;
}

export async function localChatDirectory(root: string, account: string, workspace: string, chat: string): Promise<string> {
  const path = join(await owned(root, [account, workspace, chat]), "draft");
  assertNoSymlinkPath(path);
  await mkdir(path, { recursive: true, mode: 0o700 });
  if (!(await lstat(path)).isDirectory() || await realpath(path) !== path) throw failed();
  return path;
}

export async function retireLocalChats(root: string, account: string, chat?: { workspace: string; id: string }): Promise<void> {
  const base = await owned(root, []);
  const target = await owned(root, chat ? [account, chat.workspace, chat.id] : [account]);
  const retired = join(base, ".retired-" + randomUUID());
  try { await rename(target, retired); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  await rm(retired, { recursive: true, force: true });
}

export async function sweepLocalChats(root: string, account: string, workspace: string,
  visit: (metadata: string, matches: (id: string) => boolean) => Promise<void>): Promise<void> {
  const base = await owned(root, []);
  const dir = await owned(root, [account, workspace]);
  for (const path of [base, dir]) {
    const entries = await readdir(path, { withFileTypes: true }).catch(error => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (path === base && /^\.retired-[a-f0-9-]{36}$/.test(entry.name))
        await rm(join(base, entry.name), { recursive: true, force: true });
      if (path === dir && /^[a-f0-9]{64}$/.test(entry.name))
        await visit(join(dir, entry.name, "chat.json"), id => hash(id) === entry.name);
    }
  }
}

// app-server lacks exec's --ignore-user-config. Never read or copy login data.
// The supported CLI resolves the auth symlink before committing a refresh.
// The only persistent CLI state shared across launches is this chat's sessions.
export async function startCodexWorker(
  cwd: string, signal: AbortSignal, receive: (message: CodexMessage) => void, probe = false, proxy?: string,
): Promise<CodexWorker> {
  signal.throwIfAborted();
  const home = homedir();
  const program = await findAgent("codex", home);
  if (!program) throw new CodexUnavailable();
  const base = agentEnvironment(program.file, home);
  const source = base.CODEX_HOME || join(home, ".codex");
  const auth = join(source, "auth.json");
  if (!(process.platform === "win32" ? localWindowsPath(source) : isAbsolute(source)) ||
      !(await lstat(auth, { throwIfNoEntry: false }))?.isFile()) throw new CodexSignedOut();
  // 0.177.3 is the first build verified for refresh and isolation here.
  const version = (await runAgent(program, home, cwd, "version", signal)).trim();
  const match = /^codex-cli (\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match || version.localeCompare("codex-cli 0.177.3", "en", { numeric: true }) < 0) throw new CodexIncompatible();
  const root = await mkdtemp(join(await realpath(tmpdir()), "od-studio-profile-"));
  const cleanup = () => rm(root, { recursive: true, force: true, maxRetries: 3 });
  const config = join(root, ".codex");
  const env = {
    ...base, ...(proxy && { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: "localhost,127.0.0.1,::1" }),
    HOME: root, USERPROFILE: root, CODEX_HOME: config,
    CLAUDE_CONFIG_DIR: root, APPDATA: root, LOCALAPPDATA: root, TMPDIR: root, TMP: root, TEMP: root,
  };
  const disabled = ["shell_tool", "unified_exec", "view_image", "apps", "plugins", "multi_agent",
    "multi_agent_v2", "shell_snapshot", "hooks", "code_mode", "skill_mcp_dependency_install"];
  const args = [...program.script ? [program.script] : [], "app-server", "--listen", "stdio://",
    ...disabled.flatMap(name => ["--disable", name]), "--enable", "skip_host_skill_discovery",
    "-c", 'web_search="disabled"', "-c", "project_doc_max_bytes=0", "-c", 'approval_policy="never"',
    "-c", "agents.enabled=false", "-c", 'sandbox_mode="read-only"'];
  let child: import("node:child_process").ChildProcessByStdio<import("node:stream").Writable, import("node:stream").Readable, null>;
  try {
    await mkdir(config, { mode: 0o700 });
    await symlink(auth, join(config, "auth.json"), "file");
    if (!probe) {
      const sessions = cwd + "-sessions";
      await mkdir(sessions, { recursive: true, mode: 0o700 });
      if (!(await lstat(sessions)).isDirectory() || await realpath(sessions) !== sessions) throw failed();
      await symlink(sessions, join(config, "sessions"), "dir");
    }
    if (!isDeepStrictEqual(program, await findAgent("codex", home))) throw new CodexUnavailable();
    signal.throwIfAborted();
    child = spawn(program.file, args, {
      cwd, env, shell: false, windowsHide: true, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "ignore"],
    });
  } catch (error) {
    await cleanup();
    throw error;
  }
  let sequence = 0, buffer = "", stopped = false;
  const pending = new Map<number, PromiseWithResolvers<unknown>>();
  function stop(): void {
    if (stopped) return;
    stopped = true;
    for (const call of pending.values()) call.reject(failed());
    pending.clear();
    killAgent(child, env);
  }
  const closed = new Promise<void>(resolve => child.once("close", () => {
    stop();
    signal.removeEventListener("abort", stop);
    void cleanup().catch(() => console.warn("Codex profile cleanup failed")).then(resolve);
  }));
  signal.addEventListener("abort", stop, { once: true });
  child.once("error", stop);
  child.stdin.on("error", stop);
  child.stdout.on("error", stop);
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    if (stopped) return;
    buffer += chunk;
    if (buffer.length > 4_000_000) return stop();
    try {
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const msg = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (typeof msg.method === "string") receive(msg);
        else if (pending.has(msg.id)) {
          const call = pending.get(msg.id)!;
          pending.delete(msg.id);
          if (msg.error) call.reject(failed());
          else call.resolve(msg.result);
        }
      }
    } catch { stop(); }
  });
  function send(message: object): void {
    if (stopped) throw failed();
    child.stdin.write(JSON.stringify(message) + "\n");
  }
  async function request(method: string, params: object): Promise<unknown> {
    const id = ++sequence;
    const call = Promise.withResolvers<unknown>();
    send({ id, method, params });
    pending.set(id, call);
    const timer = setTimeout(stop, 20_000);
    try { return await call.promise; }
    finally { clearTimeout(timer); }
  }
  return { cwd, version: version.slice("codex-cli ".length), request, send, closed };
}
