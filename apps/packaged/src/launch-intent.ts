import { MCP_BOOTSTRAP_CONTRACT } from "@open-design/sidecar-proto";

/** Background bootstrap intent survives even if a forwarding hop drops --headless. */
export function isPackagedBackgroundRequest(argv: readonly string[]): boolean {
  return argv.includes("--headless") || argv.includes(MCP_BOOTSTRAP_CONTRACT.MANAGED_ARG);
}
