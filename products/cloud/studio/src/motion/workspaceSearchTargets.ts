import type { AppNavigationProps } from './AppSidebar';
import type { WorkspaceSearchProps } from './WorkspaceSearch';

type SearchNavigation = Pick<AppNavigationProps,
  | (keyof AppNavigationProps & keyof WorkspaceSearchProps)
  | 'openSettings' | 'openAsset' | 'onNavigate' | 'onChooseStudio' | 'onNewTask' | 'onSelectChat'
> & { openAssets: WorkspaceSearchProps['onLibrary'] };

export function workspaceSearchTargets({
  openAssets, openSettings, openAsset, onNavigate, onChooseStudio, onNewTask, onSelectChat, onOpenScenario, ...targets
}: SearchNavigation): WorkspaceSearchProps {
  return {
    ...targets,
    onLibrary: openAssets,
    onAccount: () => openSettings('account'),
    onAsset: openAsset,
    onScene: onNavigate,
    onStudio: onChooseStudio,
    onNewAgentChat: onNewTask,
    onAgentChat: onSelectChat,
    onOpenSettings: openSettings,
    onOpenScenario: id => onOpenScenario?.(id),
  };
}
