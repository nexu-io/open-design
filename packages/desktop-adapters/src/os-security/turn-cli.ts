import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { agentEnvironment, findAgent, killAgent, type Program } from "./agent-cli.js";

export type TurnProgram = Program<"claude" | "agy">;
export type SendFrame = (frame: object) => void;

// Deliberately omit stderr from errors, diagnostics and the renderer.
export async function runTurnCli(
  program: TurnProgram, cwd: string, args: string[], signal: AbortSignal,
  start: (send: SendFrame) => void,
  line: (text: string, send: SendFrame) => boolean,
): Promise<void> {
  const home = homedir();
  if (!isDeepStrictEqual(program, await findAgent(program.agent, home))) throw Error("Installation changed");
  signal.throwIfAborted();
  const env = agentEnvironment(program.file, home);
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
