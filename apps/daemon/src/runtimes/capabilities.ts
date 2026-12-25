import type { RuntimeCapabilityMap } from './types.js';

export const agentCapabilities = new Map<string, RuntimeCapabilityMap>();

/**
 * Combine capabilities implied by the CLI version with those observed from
 * `--help` / hidden-flag probes. Version defaults come first; observed probe
 * flags override per key. Returns `null` when neither source knows anything so
 * callers do not cache an empty map after a failed probe.
 */
export function mergeRuntimeCapabilities(
  versionCaps: RuntimeCapabilityMap,
  probedCaps: RuntimeCapabilityMap | null,
): RuntimeCapabilityMap | null {
  if (!probedCaps && Object.keys(versionCaps).length === 0) return null;
  return { ...versionCaps, ...(probedCaps ?? {}) };
}
