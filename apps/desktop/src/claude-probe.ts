import { homedir, tmpdir } from "node:os";
import { session } from "electron";
import { findAgent, runClaudeCli, type Program } from "@open-design/desktop-adapters";
import { DriverFailure, type DriverProbe } from "./local-driver.js";
import { systemProxy } from "./local-proxy.js";

export interface ClaudeInstallation {
  program: Program;
  proxy: string | undefined;
}

async function locate(): Promise<ClaudeInstallation | undefined> {
  const program = await findAgent("claude", homedir());
  if (!program) return;
  const profile = session.defaultSession;
  const proxy = profile && await systemProxy(url => profile.resolveProxy(url), "https://api.anthropic.com/")
    .catch(() => { throw new DriverFailure("NETWORK_UNAVAILABLE"); });
  return { program, proxy };
}

async function check({ program, proxy }: ClaudeInstallation, args: string[], signal: AbortSignal) {
  let output = "";
  try {
    await runClaudeCli(program, tmpdir(), args, signal, () => {}, line => {
      if (output.length + line.length > 131072) throw Error("Probe response too large");
      output += line + "\n";
      return false;
    }, proxy);
  } catch {
    signal.throwIfAborted();
    // Claude returns exit code 1 with a valid signed-out JSON response.
    if (!output.includes('"loggedIn"')) return "";
  }
  return output.trim();
}

async function inspect(cli: ClaudeInstallation, signal: AbortSignal): Promise<DriverProbe> {
  const text = await check(cli, ["--version"], signal);
  const version = /^(\d+\.\d+\.\d+)(?: \(Claude Code\))?$/.exec(text)?.[1] ?? null;
  // --restricted requires 2.1.248. Keep the tested stream-json baseline.
  const compatible = !!version && version.localeCompare("2.1.259", "en", { numeric: true }) >= 0;
  const result: DriverProbe = { installed: true, compatible, version, auth: "unknown", models: [] };
  if (!compatible) return result;
  const status = await check(cli, ["auth", "status", "--json"], signal);
  const loggedIn: unknown = status && JSON.parse(status).loggedIn;
  result.auth = loggedIn === true ? "in" : loggedIn === false ? "out" : "unknown";
  if (loggedIn === true) result.models = ["sonnet", "opus", "haiku"];
  if (result.auth === "unknown") result.compatible = false;
  return result;
}

export async function probeClaude(signal?: AbortSignal): Promise<DriverProbe> {
  const cli = await locate();
  if (!cli) return { installed: false, compatible: false, version: null, auth: "unknown", models: [] };
  const timeout = AbortSignal.timeout(15_000);
  return inspect(cli, signal ? AbortSignal.any([signal, timeout]) : timeout);
}

export async function checkedClaude(model: string | undefined, signal: AbortSignal): Promise<ClaudeInstallation> {
  const cli = await locate();
  if (!cli) throw new DriverFailure("NOT_INSTALLED");
  const info = await inspect(cli, AbortSignal.any([signal, AbortSignal.timeout(15_000)]));
  if (!info.compatible) throw new DriverFailure("INCOMPATIBLE");
  if (info.auth === "out") throw new DriverFailure("SIGNED_OUT");
  if (model && model !== "default" && !info.models.includes(model)) throw new DriverFailure("MODEL_UNAVAILABLE");
  return cli;
}
