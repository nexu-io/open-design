import { spawn } from "node:child_process";
import { lstat, mkdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { agentEnvironment, findAgent, killAgent } from "./agent-cli.js";
import { createHash } from "node:crypto";

export interface CodexMessage {
  id?: number | string;
  method: string;
  params: Record<string, unknown>;
}

export interface CodexWorker {
  cwd: string;
  request(method: string, params: object): Promise<unknown>;
  send(message: object): void;
  closed: Promise<void>;
}

export class CodexUnavailable extends Error {}
export class CodexSignedOut extends Error {}

const failed = (): Error => Error("Codex worker unavailable");

// Server and renderer identifiers never become path components.
export async function localChatDirectory(root: string, account: string, workspace: string, chat: string): Promise<string> {
  const name = createHash("sha256").update(JSON.stringify([account, workspace, chat])).digest("hex");
  let path = await realpath(root);
  for (const part of ["codex-chats", name]) {
    path = join(path, part);
    await mkdir(path, { recursive: true, mode: 0o700 });
    if (!(await lstat(path)).isDirectory() || await realpath(path) !== path)
      throw Error("Invalid local chat directory");
  }
  return path;
}

// Codex owns its usual login, configuration, skills and MCP servers.
// The desktop never opens the credentials or writes configuration.
export async function startCodexWorker(
  cwd: string, signal: AbortSignal, receive: (message: CodexMessage) => void,
): Promise<CodexWorker> {
  signal.throwIfAborted();
  const home = homedir();
  const program = await findAgent("codex", home);
  if (!program) throw new CodexUnavailable();
  const env = agentEnvironment(program.file, home);
  const args = [...program.script ? [program.script] : [], "app-server", "--listen", "stdio://"];
  if (!isDeepStrictEqual(program, await findAgent("codex", home))) throw new CodexUnavailable();
  signal.throwIfAborted();
  const child = spawn(program.file, args, {
    cwd, env, shell: false, windowsHide: true, detached: process.platform !== "win32", stdio: ["pipe", "pipe", "ignore"],
  });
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
    resolve();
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
  return { cwd, request, send, closed };
}
