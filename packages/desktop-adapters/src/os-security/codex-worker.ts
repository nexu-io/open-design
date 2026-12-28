import { spawn } from "node:child_process";
import { lstat, mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { agentEnvironment, findAgent, killAgent } from "./agent-cli.js";
import { localWindowsPath } from "./agent-windows.js";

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

// Codex receives only stdio messages and a minimal environment. Studio cookies
// and the turn-scoped MCP credential remain in the desktop host.
export async function startCodexWorker(
  host: string, signal: AbortSignal, receive: (message: CodexMessage) => void,
): Promise<CodexWorker> {
  const home = homedir();
  const program = await findAgent("codex", home);
  if (!program) throw new CodexUnavailable();
  const auth = join(host, "auth.json");
  if (!(process.platform === "win32" ? localWindowsPath(host) : isAbsolute(host)) ||
      !(await lstat(auth, { throwIfNoEntry: false }))?.isFile()) throw new CodexSignedOut();
  signal.throwIfAborted();
  const root = await mkdtemp(join(await realpath(tmpdir()), "opendesign-codex-"));
  const cleanup = () => rm(root, { force: true, recursive: true, maxRetries: 3 });
  try {
    const cwd = join(root, "work"), config = join(root, "codex");
    await mkdir(cwd);
    await mkdir(config, { mode: 0o700 });
    // Only the CLI opens the existing login. Never fall back to copying credentials.
    await symlink(auth, join(config, "auth.json"), "file");
    const env: NodeJS.ProcessEnv = {
      HOME: root, USERPROFILE: root, CODEX_HOME: config, ...agentEnvironment(program.file),
      TMPDIR: root, TEMP: root, TMP: root,
    };
    const disabled = ["shell_tool", "unified_exec", "view_image", "apps", "plugins", "multi_agent", "shell_snapshot"];
    const args = [...program.script ? [program.script] : [], "app-server", "--listen", "stdio://",
      ...disabled.flatMap(name => ["--disable", name]), "-c", 'web_search="disabled"'];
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
      void cleanup().then(resolve, () => {
        console.warn("Could not remove temporary Codex profile");
        resolve();
      });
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
  } catch (error) {
    await cleanup();
    throw error;
  }
}
