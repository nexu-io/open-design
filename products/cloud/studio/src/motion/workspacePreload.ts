import { preloadAllWorkspacePages, preloadStudioRoute } from '../router/lazyPages';
import { preloadSidebarFlyoutMenus } from './AppSidebar';
import type { WorkspaceSurfaceKey } from './WorkspaceChromeContext';

export function preloadWorkspaceSurface(surface: WorkspaceSurfaceKey): void {
  preloadStudioRoute(surface === 'scenarios' ? 'workflows' : surface);
}

export async function preloadAllWorkspaceSurfaces(): Promise<void> {
  await Promise.all([preloadAllWorkspacePages(), preloadSidebarFlyoutMenus()]);
}
