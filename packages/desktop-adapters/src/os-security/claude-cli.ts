import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { agentEnvironment, findAgent, killAgent, type Program } from "./agent-cli.js";

type SendFrame = (frame: object) => void;

// Deliberately omit stderr from errors, diagnostics and the renderer.
export async function runClaudeCli(
  program: Program, cwd: string, args: string[], signal: AbortSignal,
  start: (send: SendFrame) => void,
  line: (text: string, send: SendFrame) => boolean,
  proxy?: string,
): Promise<void> {
  const home = homedir();
  if (program.agent !== "claude" || !isDeepStrictEqual(program, await findAgent("claude", home))) throw Error("Installation changed");
  signal.throwIfAborted();
  // Keep the CLI's own login. Do not let @file mentions, project instructions
  // or profile discovery read additional local content on behalf of a prompt.
  const env = {
    ...agentEnvironment(program.file, home),
    ...(proxy && { HTTPS_PROXY: proxy, HTTP_PROXY: proxy, NO_PROXY: "localhost,127.0.0.1,::1" }),
    CLAUDE_CODE_RESTRICTED: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    ENABLE_TOOL_SEARCH: "false", DISABLE_AUTOUPDATER: "1",
    // HTTP MCP defaults to a 60s request deadline. Leave room for a 5-minute
    // sandbox operation plus the host response and transport overhead.
    MCP_TOOL_TIMEOUT: "360000", CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: "360000",
    CLAUDE_CODE_DISABLE_ATTACHMENTS: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_ARTIFACT: "1", ENABLE_CLAUDEAI_MCP_SERVERS: "false",
    CLAUDE_CODE_AUTO_CONNECT_IDE: "0", CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL: "1",
  };
  const child = spawn(program.file, [...program.script ? [program.script] : [], ...args], {
    cwd, env, shell: false, windowsHide: true, detached: process.platform !== "win32",
    stdio: ["pipe", "pipe", "ignore"],
  });
  const closed = new Promise<number | null>(resolve => child.once("close", resolve));
  const stop = () => killAgent(child, env);
  const send = (frame: object) => child.stdin.write(JSON.stringify(frame) + "\n");
  signal.addEventListener("abort", stop, { once: true });
  child.stdin.on("error", stop);
  child.on("error", stop);
  // If the leader crashes, a descendant can still hold the stdio pipes open.
  child.once("exit", () => {
    if (process.platform !== "win32" && child.pid) {
      try { process.kill(-child.pid, "SIGKILL"); } catch { /* No remaining group. */ }
    }
  });
  try {
    start(send);
    let buffer = "";
    for await (const chunk of child.stdout.setEncoding("utf8")) {
      signal.throwIfAborted();
      buffer += chunk;
      if (buffer.length > 4_000_000) throw Error("Oversized agent frame");
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      for (const frame of lines) if (frame.trim() && line(frame, send)) return;
    }
    signal.throwIfAborted();
    if (buffer.trim() && line(buffer, send)) return;
    if (await closed !== 0) throw Error("Agent process failed");
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    await closed;
  }
}
