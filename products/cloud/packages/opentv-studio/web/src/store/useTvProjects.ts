import { useMemo } from 'react';
import { tvStudioProjects } from '@shared/project-source';
import { useAppStore } from './useAppStore';

// The editor still needs direct access to every project, including the one
// opened in a home conversation. Only scope the Studio's browsing lists.
export function useTvProjects() {
  const projects = useAppStore(s => s.projects);
  const homeIds = useAppStore(s => s.homeCanvasProjectIds);
  return useMemo(() => tvStudioProjects(projects, homeIds), [projects, homeIds]);
}
