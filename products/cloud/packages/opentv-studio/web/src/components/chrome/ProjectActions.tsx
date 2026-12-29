import { isCloudGuest, requestHostAuth, subscribeWorkspace } from '../../api/cloud';
import { getHost, menu, projectShortcuts } from '../../host';
import { projectShortcut } from '../../utils/projectShortcuts';
import { createContext, useContext, useEffect, useEffectEvent, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { buildWorkspacePath } from '../../router/paths';
import { confirmCanvasLeave, isCloudWorkspaceReadOnly, useAppStore } from '../../store/useAppStore';

function useProjectActionState() {
  const navigate = useNavigate();
  const locale = useAppStore((s) => s.locale);
  const projects = useAppStore((s) => s.projects);
  const createProject = useAppStore((s) => s.createProject);
  const projectsLoaded = useAppStore((s) => s.projectsLoaded);
  const workspaceReadOnly = useAppStore((s) => isCloudWorkspaceReadOnly(s.accountStatus));
  const pushToast = useAppStore((s) => s.pushToast);
  const guest = useSyncExternalStore(subscribeWorkspace, isCloudGuest);
  const [creating, setCreating] = useState(false);
  const [openingCaseId, setOpeningCaseId] = useState<string | null>(null);
  const busy = creating || openingCaseId !== null || (!projectsLoaded && !guest);

  const navigateToProject = (projectId: string, canvasId?: string | null) => {
    const proj = projects.find((p) => p.id === projectId);
    const targetCanvas = canvasId ?? proj?.activeCanvasId ?? proj?.canvases?.[0]?.id;
    void navigate(buildWorkspacePath(projectId, 'canvas', targetCanvas));
  };

  const handleQuickNew = async () => {
    if (isCloudGuest()) {
      requestHostAuth('/', 'studio_entry');
      return;
    }
    if (workspaceReadOnly) {
      pushToast(
        locale === 'zh-CN'
          ? '当前工作区为只读状态，暂不支持新建项目'
          : 'This workspace is read-only. Creating new projects is disabled.',
        'warning',
      );
      return;
    }
    if (busy || !await confirmCanvasLeave()) return;
    setCreating(true);
    try {
      const num = projects.length + 1;
      const created = await createProject({
        name: locale === 'zh-CN' ? `新建项目 ${num}` : `Project ${num}`,
        kind: 'short-drama',
        aspectRatio: '9:16',
      });
      const cid = useAppStore.getState().activeCanvasId ?? created.activeCanvasId ?? created.canvases?.[0]?.id;
      void navigate(buildWorkspacePath(created.id, 'canvas', cid));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : (locale === 'zh-CN' ? '新建项目失败' : 'Failed to create project'), 'error');
    } finally {
      setCreating(false);
    }
  };

  return { projects, busy, readOnly: workspaceReadOnly, setCreating, openingCaseId, setOpeningCaseId, handleQuickNew, navigateToProject };
}

const ProjectActions = createContext<ReturnType<typeof useProjectActionState> | null>(null);

export function ProjectActionsProvider({ children }: { children: ReactNode }) {
  const actions = useProjectActionState();
  const onMenuAction = useEffectEvent((action: string) => {
    const store = useAppStore.getState();
    if (action === 'new-project') {
      store.closeModal();
      void actions.handleQuickNew();
    }
    if (action === 'link-folder') store.openModal('link-folder');
    if (action === 'open-settings') store.openSettings();
  });

  useEffect(() => {
    const host = getHost();
    const unsubscribe = host.available(menu)
      ? host.subscribe(menu, 'action', (action) => {
          if (typeof action === 'string') onMenuAction(action);
        })
      : undefined;
    if (!host.available(projectShortcuts)) return unsubscribe;

    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey) return;
      const action = projectShortcut(event, event.target as HTMLElement | null, useAppStore.getState(), document);
      if (!action) return;
      event.preventDefault();
      onMenuAction(action);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unsubscribe?.();
    };
  }, []);

  return <ProjectActions.Provider value={actions}>{children}</ProjectActions.Provider>;
}

export function useProjectActions() {
  const actions = useContext(ProjectActions);
  if (!actions) throw new Error('Missing ProjectActionsProvider');
  return actions;
}
