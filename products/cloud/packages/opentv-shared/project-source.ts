export type ProjectCreationSource = 'home' | 'tv';

// Only pre-migration projects need a fallback. Opening a TV canvas in
// SuperAgent must never change its original entry point.
export function tvStudioProjects<T extends { id: string; creationSource?: ProjectCreationSource | null }>(
  projects: T[], legacyHomeIds: ReadonlySet<string> | undefined,
) {
  return projects.filter(project => project.creationSource === 'tv'
    || (project.creationSource == null && !legacyHomeIds?.has(project.id)));
}
