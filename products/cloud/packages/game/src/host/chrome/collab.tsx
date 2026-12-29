// Standalone @opendesignai/game MFE builds do not load Studio's workspace
// collaboration bar CSS or host-scoped presence endpoints.
export function ProjectPresenceBar(_props: Record<string, unknown>) {
  return null;
}

export function ProjectVisibilityControl(_props: Record<string, unknown>) {
  return null;
}
