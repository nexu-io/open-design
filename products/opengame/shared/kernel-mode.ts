/**
 * Shared OpenDesign Kernel v2 / legacy mode predicates.
 * Kept dependency-free so lightweight onboarding scripts can import it directly.
 */

export function isKernelV2Enabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.OPENDESIGN_MCP_KERNEL?.trim().toLowerCase();
  return raw === 'v2' || raw === '2' || raw === 'opendesign';
}

export function isKernelLegacyExplicit(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.OPENDESIGN_MCP_KERNEL?.trim().toLowerCase();
  return raw === 'legacy' || raw === 'v1' || raw === '1' || raw === 'openmotion';
}

/**
 * Resolve the active kernel mode for surfaces that default to OpenDesign Kernel v2
 * (such as /api/integration, /mcp, installers, and onboarding) while honoring OPENDESIGN_MCP_KERNEL=legacy.
 */
export function resolveDefaultV2KernelMode(env: NodeJS.ProcessEnv = process.env): 'v2' | 'legacy' {
  return isKernelLegacyExplicit(env) ? 'legacy' : 'v2';
}

export function isAutomationEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.OPENDESIGN_ENABLE_AUTOMATION?.trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}
