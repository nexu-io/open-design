import type { RuntimeCapabilityMap } from './types.js';

export const agentCapabilities = new Map<string, RuntimeCapabilityMap>();

/**
 * Combine capabilities implied by the CLI's major version with the ones a
 * `--help` probe actually observed.
 *
 * Order matters: version defaults come first, probe results win per flag, so a
 * CLI that advertises a subset of its major's contract is still honoured.
 *
 * `null` means "nothing is known". A probe that timed out must pass `null`, not
 * `{}` — an empty map would look like a successful probe that found no flags
 * and would erase the version contract that keeps flags and config schema
 * aligned with the installed major version.
 */
export function mergeRuntimeCapabilities(
  versionCaps: RuntimeCapabilityMap,
  probedCaps: RuntimeCapabilityMap | null,
): RuntimeCapabilityMap | null {
  if (!probedCaps && Object.keys(versionCaps).length === 0) return null;
  return { ...versionCaps, ...(probedCaps ?? {}) };
}
