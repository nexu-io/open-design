import type { LocalEngine, HostInfo } from "@open-design/bridge-contract";
import type { LocalAgentDriver } from "./local-driver.js";
import { claudeDriver } from "./claude-turns.js";
import { codexDriver } from "./codex-turns.js";

// agy acp --sandbox restricts terminals but cannot limit built-ins to Studio MCP.
// Leave it unregistered for both discovery and direct starts.
export const drivers: readonly LocalAgentDriver[] = [codexDriver, claudeDriver];

export function localDriver(engine: LocalEngine): LocalAgentDriver | undefined {
  return drivers.find(driver => driver.id === engine);
}

export async function availableAgents(signal?: AbortSignal): Promise<NonNullable<HostInfo["localAgents"]>> {
  const results = await Promise.allSettled(drivers.map(async driver => ({ id: driver.id, ...await driver.probe(signal) })));
  return results.flatMap(result => {
    if (result.status !== "fulfilled") return [];
    const { id, installed, compatible, version, auth, models } = result.value;
    return installed && compatible && auth !== "out" ? [{ id, version, auth, models }] : [];
  });
}
