import { claudeStatus, readConfig, saveBackup, type Agent, type Status } from "./agent-config.js";
import { codexStatus, type Command } from "./agent-cli.js";

type Run = (command: Command, signal: AbortSignal) => Promise<string>;
export type Action = "add" | "login" | "remove";

export async function inspect(agent: Agent, path: string, run: Run, signal: AbortSignal): Promise<Status> {
  signal.throwIfAborted();
  const text = readConfig(path);
  return agent === "claude" ? claudeStatus(text) : codexStatus(await run("get", signal));
}

// Run a compensating remove only after the failed child closed. Never replay
// a whole snapshot over edits made by the user or by the agent's migrations.
export async function changeAgent(
  agent: Agent, path: string, backup: string, action: Action, logout: boolean, run: Run, signal: AbortSignal,
): Promise<"connected" | "removed" | "revoke" | "manual"> {
  const status = (check: AbortSignal) => inspect(agent, path, run, check);
  const requireState = async (expected: Status, check: AbortSignal): Promise<void> => {
    if (await status(check) !== expected) throw Error("Agent entry changed");
    check.throwIfAborted();
  };
  await requireState(action === "add" ? "missing" : "connected", signal);
  const discard = saveBackup(backup, readConfig(path));
  if (action === "add") {
    try {
      await run("add", signal);
      await requireState("connected", signal);
    } catch (error) {
      const cleanup = AbortSignal.timeout(30_000);
      const after = await status(cleanup);
      if (after === "connected") {
        await run("remove", cleanup);
        await requireState("missing", cleanup);
      } else if (after !== "missing") throw error;
      discard();
      throw error;
    }
    discard();
    // Codex add starts OAuth itself. Claude requires an interactive terminal.
    return agent === "claude" ? "manual" : "connected";
  }
  if (action === "login") {
    await run("login", signal);
    await requireState("connected", signal);
    discard();
    return "connected";
  }
  let revoke = !logout;
  if (logout) {
    try { await run("logout", signal); }
    catch { signal.throwIfAborted(); revoke = true; }
  }
  await requireState("connected", signal);
  await run("remove", signal);
  await requireState("missing", signal);
  discard();
  return revoke ? "revoke" : "removed";
}
