import { claudeStatus, readConfig, saveBackup, type Status } from "./agent-config.js";
import { codexStatus, type Agent, type Command } from "../os-security/agent-cli.js";

type Run = (command: Command, signal: AbortSignal) => Promise<string>;
export type Action = "add" | "login" | "remove";

export async function inspect(agent: Agent, path: string, run: Run, signal: AbortSignal): Promise<Status> {
  signal.throwIfAborted();
  const text = readConfig(path);
  return agent === "claude" ? claudeStatus(text) : codexStatus(await run("get", signal));
}

// A window can disappear before its CLI closes. Keep the operation visible
// to shutdown until compensation and backup disposal have both finished.
const pending = new Map<string, { operation: Promise<unknown>; cleanup: AbortController }>();

export function hasAgentChanges(): boolean { return pending.size > 0; }

export function drainAgentChanges(): Promise<unknown> {
  return Promise.allSettled(Array.from(pending.values(), change => change.operation));
}

export function stopAgentCleanup(): void {
  for (const change of pending.values()) change.cleanup.abort();
}

export function backupInUse(path: string): boolean {
  return pending.has(path);
}

export async function changeAgent(
  agent: Agent, path: string, backup: string, action: Action, logout: boolean, run: Run, signal: AbortSignal,
): ReturnType<typeof applyChange> {
  const cleanup = new AbortController();
  const operation = applyChange(agent, path, backup, action, logout, run, signal, cleanup.signal);
  pending.set(backup, { operation, cleanup });
  try { return await operation; }
  finally { pending.delete(backup); }
}

// Run a compensating remove only after the failed child closed. Never replay
// a whole snapshot over edits made by the user or by the agent's migrations.
async function applyChange(
  agent: Agent, path: string, backup: string, action: Action, logout: boolean, run: Run, signal: AbortSignal, shutdown: AbortSignal,
): Promise<"connected" | "removed" | "revoke" | "manual"> {
  const status = (check: AbortSignal) => inspect(agent, path, run, check);
  const requireState = async (expected: Status, check: AbortSignal): Promise<void> => {
    if (await status(check) !== expected) throw Error("Agent entry changed");
    check.throwIfAborted();
  };
  await requireState(action === "add" ? "missing" : "connected", signal);
  if (action === "login") {
    await run("login", signal);
    await requireState("connected", signal);
    return "connected";
  }
  const discard = saveBackup(backup, readConfig(path));
  if (action === "add") {
    try {
      await run("add", signal);
      await requireState("connected", signal);
    } catch (error) {
      const cleanup = AbortSignal.any([shutdown, AbortSignal.timeout(30_000)]);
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
