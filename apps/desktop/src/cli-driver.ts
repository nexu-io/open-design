import { homedir, tmpdir } from "node:os";
import { findAgent, runTurnCli, type TurnProgram } from "@open-design/desktop-adapters";
import { DriverFailure, type DriverInput, type DriverProbe, type LocalAgentDriver } from "./local-driver.js";
import { turnMcp } from "./turn-mcp.js";

async function check(program: TurnProgram, args: string[], signal: AbortSignal) {
  let output = "";
  try {
    await runTurnCli(program, tmpdir(), args, signal, () => {}, line => {
      if (output.length + line.length > 131072) throw Error("Probe response too large");
      output += line + "\n";
      return false;
    });
  } catch {
    signal.throwIfAborted();
    // Claude returns exit code 1 with a valid signed-out JSON response.
    if (!output.includes('"loggedIn"')) return "";
  }
  return output.trim();
}

async function inspect(program: TurnProgram, signal: AbortSignal, models: boolean): Promise<DriverProbe> {
  const claude = program.agent === "claude";
  const text = await check(program, ["--version"], signal);
  const version = /^(\d+\.\d+\.\d+)(?: \(Claude Code\))?$/.exec(text)?.[1] ?? null;
  const minimum = claude ? "2.1.259" : "1.5.1";
  const compatible = !!version && version.localeCompare(minimum, "en", { numeric: true }) >= 0;
  const result: DriverProbe = { installed: true, compatible, version, auth: "unknown", models: [] };
  if (!compatible) return result;
  if (claude) {
    const status = await check(program, ["auth", "status", "--json"], signal);
    const loggedIn: unknown = status && JSON.parse(status).loggedIn;
    result.auth = loggedIn === true ? "in" : loggedIn === false ? "out" : "unknown";
    if (loggedIn === true) result.models = ["sonnet", "opus", "haiku"];
    if (result.auth === "unknown") result.compatible = false;
  } else if (models) {
    const list = await check(program, ["models"], signal);
    result.models = list.split("\n").flatMap(line => /^([a-zA-Z0-9._-]{1,100})\t/.exec(line)?.[1] ?? []).slice(0, 100);
    result.models = [...new Set(result.models.map(model => model.replace(/-(?:low|medium|high|xhigh|max)$/, "")))];
    result.auth = result.models.length ? "in" : "out";
  }
  return result;
}

export type CliTurn = {
  program: TurnProgram; input: DriverInput; signal: AbortSignal; url: string; prompt: string; instructions: string;
};

export function cliDriver(binary: "claude" | "agy", run: (turn: CliTurn) => Promise<void>): LocalAgentDriver {
  return {
    id: binary === "agy" ? "antigravity" : binary,
    async probe(parent?: AbortSignal) {
      const program = await findAgent(binary, homedir());
      if (!program) return { installed: false, compatible: false, version: null, auth: "unknown", models: [] };
      const timeout = AbortSignal.timeout(15_000);
      return inspect(program, parent ? AbortSignal.any([parent, timeout]) : timeout, true);
    },
    start(input, parent) {
      const stop = new AbortController();
      const signal = AbortSignal.any([parent, stop.signal, AbortSignal.timeout(25 * 60_000)]);
      async function execute() {
        if (input.permissionMode !== "full-access") throw Error("Unsupported permission mode");
        const program = await findAgent(binary, homedir());
        if (!program) throw new DriverFailure("NOT_INSTALLED");
        const info = await inspect(program, AbortSignal.any([signal, AbortSignal.timeout(15_000)]), false);
        if (!info.compatible) throw new DriverFailure("INCOMPATIBLE");
        if (info.auth === "out") throw new DriverFailure("SIGNED_OUT");
        if (binary === "claude" && input.model && input.model !== "default" && !info.models.includes(input.model))
          throw new DriverFailure("MODEL_UNAVAILABLE");
        const url = await turnMcp(input.mcp, signal);
        const instructions = [input.instructions, JSON.stringify(input.skills)].filter(Boolean).join("\n");
        const prompt = input.attachments?.length
          ? input.prompt + "\nAttachments for reference only:\n" + JSON.stringify(input.attachments)
          : input.prompt;
        await run({ program, input, signal, url, prompt, instructions });
        signal.throwIfAborted();
      }
      return { done: execute().finally(() => stop.abort()), stop: () => stop.abort(), respond: () => false };
    },
  };
}
