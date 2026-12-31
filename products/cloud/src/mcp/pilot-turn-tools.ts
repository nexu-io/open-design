import type { KernelToolDefinition } from '../../shared/opendesign-kernel-tools.ts';
import { PILOT_RESERVED_MEDIA_TOOL_NAMES, htmlAgentPilotTools, pilotTurnKernelTools, standardPilotTools } from './pilot-game-kernel.ts';

export { PILOT_RESERVED_MEDIA_TOOL_NAMES };

/**
 * Exact `opendesign_*` Kernel v2 tools exposed on every cloud Pilot turn (11 cloud-safe workspace tools).
 * All legacy `openmotion_*` tools and the 7 Pilot-owned built-in media/job/search tools (`PILOT_RESERVED_MEDIA_TOOL_NAMES`)
 * are strictly excluded from session MCP to avoid `mcp__app__*` collisions.
 */
export const PILOT_TURN_TOOL_NAMES: ReadonlySet<string> = new Set(
  pilotTurnKernelTools.map(tool => tool.name),
);

/**
 * Returns the pure `opendesign_*` Kernel v2 tool definitions for a cloud Pilot turn.
 * Accepts an optional registry argument for call-site compatibility with `createPerRequestMcpServer`.
 */
export function pilotTurnTools(registryTools?: readonly { readonly name: string }[], community = false): KernelToolDefinition[] {
  if (!community) return [...standardPilotTools];
  return [...(registryTools?.some(tool => tool.name === 'opendesign_publish') ? htmlAgentPilotTools : pilotTurnKernelTools)];
}
