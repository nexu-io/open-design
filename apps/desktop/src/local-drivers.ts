import type { LocalEngine, HostInfo } from "@open-design/bridge-contract";
import type { LocalAgentDriver } from "./local-driver.js";
import { codexDriver } from "./codex-turns.js";

export const drivers: readonly LocalAgentDriver[] = [codexDriver];

export function localDriver(engine: LocalEngine): LocalAgentDriver | undefined {
  return drivers.find(driver => driver.id === engine);
}

export async function availableAgents(signal?: AbortSignal): Promise<Pick<HostInfo, "localAgents" | "localAgentIssues">> {
  const results = await Promise.allSettled(drivers.map(driver => driver.probe(signal)));
  const localAgentIssues: NonNullable<HostInfo["localAgentIssues"]>[number][] = [];
  const localAgents = results.flatMap((result, index) => {
    const id = drivers[index]!.id;
    if (result.status !== "fulfilled") {
      localAgentIssues.push({ id, code: "NETWORK_UNAVAILABLE" });
      return [];
    }
    const { installed, compatible, version, auth, models } = result.value;
    if (!installed || !compatible || auth === "out") {
      localAgentIssues.push({ id, code: !installed ? "NOT_INSTALLED" : auth === "out" ? "SIGNED_OUT" : "INCOMPATIBLE" });
      return [];
    }
    return [{ id, version, auth, models }];
  });
  return { localAgents, localAgentIssues };
}
