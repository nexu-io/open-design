// Keep the probe independent of community data availability.
export async function loadWorkspace() {
  const { SuperAgentWorkspace } = await import("../../../studio/src/super-agent/SuperAgentWorkspace");
  return SuperAgentWorkspace;
}
