import { designTrashWarning, type AssetDesignProject, type AssetDesignTrash } from './assetDesignTrash';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { apiPath } from '../../../shared/public-base';
import { publicUrl } from '../utils/publicBase';
import { Button } from 'open-design-ui/button';
import { useCallback, useEffect, useMemo, useState, useRef, useLayoutEffect, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { designRoutes } from '../../../shared/design-project';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import type { GameCard } from '../../../shared/game-contract';
import { designClient } from '../design/designClient';
import { designEditClient } from '../design/designWrites';
import { useI18n } from '../i18n/I18n';
import type { AssetKind } from './AssetBrowser';
import { gameApi } from './game/gameCatalogRuntime';
import { gameProjectUrl } from './game/GameAssetsSection';
import { ProjectDeleteDialog, ProjectEditDialog, type ProjectOwnerFallback } from './ProjectCardPrimitives';
import { SettingsDialog } from './settingsPrimitives';
import { trackV2ElementClicked } from './trackingV2';
import { buildBulkSuperAgentHandoff } from './useAssetsPageUpgrades';
import {
  DesignProjectsGrid,
  DesignProjectsRow,
  MotionProjectsGrid,
  MotionProjectsRow,
  TvProjectsGrid,
  TvProjectsRow,
  designProjectUrl,
  motionProjectUrl,
  useMyDesignProjects,
  useMyMotionProjects,
  useMyTvProjects,
  type AssetCardSize,
  type AssetLibraryViewMode,
  type AssetVisibilityFilter,
  type StudioProjectCardActions,
  type StudioProjectSelection,
  type TvProjectSummary,
} from './StudioProjectsSection';
import {
  TrashedDesignProjectsSection,
  TrashedMotionProjectsSection,
  useTrashedDesignProjects,
  useTrashedMotionProjects,
} from './TrashedStudioProjectsSection';
import { motionApi, type SavedProject } from './useWorkspace';
import { TvAssetsGrid, TvProjectsRow as TvWorkspaceProjectsRow, tvProjectUrl, useMyTvWorkspace, type MyTvWorkspace, type TvProjectCard } from './tv/TvAssetsSection';
import './studioProjects.css';

export {
  DesignProjectsGrid,
  MotionProjectsGrid,
  TvAssetsGrid,
  TvProjectsGrid,
  useMyDesignProjects,
  useMyMotionProjects,
  useMyTvProjects,
  useMyTvWorkspace,
  useTrashedDesignProjects,
  useTrashedMotionProjects,
  type AssetCardSize,
  type AssetLibraryViewMode,
  type AssetVisibilityFilter,
  type MyTvWorkspace,
  type ProjectOwnerFallback,
  type StudioProjectCardActions,
  type TvProjectCard,
  type TvProjectSummary,
};

export type StudioProjectView = 'design' | 'motion' | 'games' | 'tv';

export function useStudioProjectCatalogs({
  active,
  cloudWeb,
  kind,
  studioProjectView,
  workspaceKey,
  designTrash,
  externalWorkspaceId,
}: {
  active: boolean;
  cloudWeb: boolean;
  kind: AssetKind;
  studioProjectView: StudioProjectView | null;
  workspaceKey: string;
  designTrash: AssetDesignTrash;
  externalWorkspaceId?: string | null;
}) {
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const showAll = kind === 'all' && !studioProjectView;
  const design = useMyDesignProjects(active && (studioProjectView === 'design' || showAll), designTrash.key, designTrash.listActive);
  const motion = useMyMotionProjects(active && (studioProjectView === 'motion' || showAll), workspaceKey);
  const tv = useMyTvWorkspace(active && cloudWeb && opentvCloudEnabled && (studioProjectView === 'tv' || showAll), workspaceKey, externalWorkspaceId);
  return { design, motion, tv };
}

export function useAssetsTabSync({
  enabled,
  setStudioProjectView,
  setKind,
}: {
  enabled: boolean;
  setStudioProjectView: Dispatch<SetStateAction<StudioProjectView | null>>;
  setKind: Dispatch<SetStateAction<AssetKind>>;
}) {
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab === 'design' || tab === 'motion' || tab === 'games' || (opentvCloudEnabled && tab === 'tv')) {
      setStudioProjectView(tab);
      setKind(current => (current === 'trash' ? 'all' : current));
    }
  }, [enabled, opentvCloudEnabled, setStudioProjectView, setKind]);
}

type ManagedProjectTarget =
  | { kind: 'design'; project: AssetDesignProject }
  | { kind: 'motion'; project: SavedProject }
  | { kind: 'game'; project: GameCard }
  | { kind: 'tv'; project: TvProjectSummary | TvProjectCard };

async function requestTvJson(path: string, init: RequestInit, tvWorkspaceId?: string) {
  if (!tvWorkspaceId) throw new Error('Workspace required');
  const headers: Record<string, string> = {
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    'x-od-workspace-id': tvWorkspaceId,
  };
  const res = await fetch(apiPath(path), { ...init, credentials: 'include', headers });
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const payload = (await res.json()) as { message?: string; error?: string };
      if (typeof payload?.message === 'string' && payload.message.trim()) message = payload.message;
      else if (typeof payload?.error === 'string' && payload.error.trim()) message = payload.error;
    } catch { /* ignore non-JSON body */ }
    throw new Error(message);
  }
  return res;
}

function resolveProjectHref(target: ManagedProjectTarget): string {
  const path = target.kind === 'design'
    ? designProjectUrl(target.project.id)
    : target.kind === 'motion'
      ? motionProjectUrl(target.project.id)
      : target.kind === 'game'
        ? gameProjectUrl(target.project.id)
        : tvProjectUrl(
            target.project.id,
            'activeCanvasId' in target.project ? target.project.activeCanvasId : undefined,
          );
  const resolvedPath = publicUrl(path);
  if (typeof window === 'undefined') return resolvedPath;
  try {
    return new URL(resolvedPath, window.location.origin).toString();
  } catch {
    return resolvedPath;
  }
}

export function useStudioProjectCardManager({
  designTrash,
  designProjects,
  tvWorkspaceId,
  isTeamWorkspace = false,
  readOnly = false,
  openInSuperAgent,
  onInviteTeammates,
  refreshDesign,
  refreshMotion,
  refreshGames,
  refreshTv,
  onToast,
  onError,
}: {
  designTrash: AssetDesignTrash;
  designProjects: AssetDesignProject[] | null;
  tvWorkspaceId?: string;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  openInSuperAgent?: (handoff: SuperAgentHandoffPayload) => void;
  onInviteTeammates?: () => void;
  refreshDesign: () => void;
  refreshMotion: () => void;
  refreshGames?: () => void;
  refreshTv: () => void;
  onToast: (message: string) => void;
  onError: (message: string) => void;
}) {
  const { locale, t } = useI18n();
  const isZh = (locale ?? '').toLowerCase().startsWith('zh');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<ManagedProjectTarget | null>(null);
  const [deleting, setDeleting] = useState<ManagedProjectTarget | null>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  // Keep the original objects for workspace-bound trash checks. Show confirmed
  // renames until a successful catalog load replaces the list.
  const [catalog, setCatalog] = useState({ source: designProjects, projects: designProjects });
  if (catalog.source !== designProjects) {
    setCatalog({ source: designProjects, projects: designProjects });
  }

  const confirming = useRef(false);
  useLayoutEffect(() => {
    setEditing(null);
    setDeleting(null);
    setDialogBusy(false);
    setDialogError(null);
    confirming.current = false;
  }, [designTrash]);

  const openInNewTab = useCallback((target: ManagedProjectTarget) => {
    const url = resolveProjectHref(target);
    window.open(url, '_blank', 'noopener,noreferrer');
  }, []);

  const copyLink = useCallback(async (target: ManagedProjectTarget) => {
    const url = resolveProjectHref(target);
    try {
      await navigator.clipboard.writeText(url);
      onToast(t('Project link copied'));
    } catch {
      onError(t('Could not copy link'));
    }
  }, [onError, onToast, t]);

  const createWithProject = useCallback((target: ManagedProjectTarget) => {
    if (readOnly || !openInSuperAgent) return;
    let attachment: SuperAgentResourceAttachment;
    let optionValue: 'design' | 'motion' | 'game' | 'video';
    if (target.kind === 'design') {
      const p = target.project;
      optionValue = 'design';
      attachment = {
        kind: 'design-project',
        id: p.id,
        title: p.title,
        scenario: p.scenario,
        subtitle: p.scenario,
        updatedAt: p.updatedAt,
        previewUrl: p.previewBase ? p.previewBase + p.entry : designRoutes.raw(p.id, p.entry),
      };
    } else if (target.kind === 'motion') {
      const p = target.project;
      optionValue = 'motion';
      attachment = {
        kind: 'motion-project',
        id: p.id,
        title: p.title,
        subtitle: 'Video',
        updatedAt: p.openedAt ?? p.createdAt,
      };
    } else if (target.kind === 'game') {
      const g = target.project;
      const updatedAt = Date.parse(g.updatedAt);
      optionValue = 'game';
      attachment = {
        kind: 'game-project',
        id: g.id,
        title: g.title,
        subtitle: 'Game project',
        ...(Number.isFinite(updatedAt) ? { updatedAt } : {}),
        ...(g.playableAd !== undefined ? { playableAd: g.playableAd } : {}),
      };
    } else {
      const p = target.project;
      const rawUpdated = ('updatedAt' in p ? p.updatedAt : undefined) ?? p.createdAt;
      const updatedAt = typeof rawUpdated === 'string' ? Date.parse(rawUpdated) : undefined;
      optionValue = 'video';
      attachment = {
        kind: 'tv-project',
        id: p.id,
        title: p.title,
        subtitle: 'Short Drama Studio',
        ...(typeof updatedAt === 'number' && Number.isFinite(updatedAt) ? { updatedAt } : {}),
      };
    }
    const handoff = buildBulkSuperAgentHandoff([attachment], locale, t);
    if (!handoff) return;
    trackV2ElementClicked({
      page: 'home',
      scene: 'my_works',
      area: 'assets_library',
      element: 'continue_in_agent',
      work_id: target.project.id,
      option_value: optionValue,
      nav_target: 'chat',
    });
    openInSuperAgent(handoff);
  }, [locale, openInSuperAgent, readOnly, t]);

  const toggleVisibility = useCallback(async (target: ManagedProjectTarget, nextVisibility: 'private' | 'team') => {
    const id = target.project.id;
    setBusyId(id);
    try {
      if (target.kind === 'design') {
        const design = await designEditClient();
        await design.updateProjectVisibility(id, nextVisibility);
        refreshDesign();
      } else if (target.kind === 'motion') {
        await motionApi(`/projects/${encodeURIComponent(id)}/visibility`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ visibility: nextVisibility }),
        });
        refreshMotion();
      } else if (target.kind === 'game') {
        await gameApi.updateVisibility(id, nextVisibility);
        refreshGames?.();
      } else {
        await requestTvJson(
          `/api/opentv/projects/${encodeURIComponent(id)}/visibility`,
          { method: 'PATCH', body: JSON.stringify({ visibility: nextVisibility }) },
          tvWorkspaceId,
        );
        refreshTv();
      }
      onToast(
        nextVisibility === 'team'
          ? (isZh ? '已设为团队可见' : 'Shared with team')
          : (isZh ? '已设为仅自己可见' : 'Set to private'),
      );
    } catch (error) {
      onError((error as Error).message || (isZh ? '修改可见范围失败' : 'Failed to update visibility.'));
    } finally {
      setBusyId(current => (current === id ? null : current));
    }
  }, [isZh, onError, onToast, refreshDesign, refreshGames, refreshMotion, refreshTv, tvWorkspaceId]);

  const submitEdit = useCallback(async (nextTitle: string, nextVisibility?: 'private' | 'team') => {
    if (!editing || dialogBusy) return;
    const titleChanged = nextTitle !== editing.project.title;
    const currentVisibility = editing.project.visibility ?? 'private';
    const visibilityChanged = Boolean(isTeamWorkspace && nextVisibility && nextVisibility !== currentVisibility);
    if (!titleChanged && !visibilityChanged) {
      setEditing(null);
      return;
    }
    setDialogBusy(true);
    setDialogError(null);
    const isCurrent = () => editing.kind !== 'design' || designTrash.isCurrent();
    let renamedDesign = false;
    try {
      const id = editing.project.id;
      const design = editing.kind === 'design' ? await designEditClient() : null;
      if (!isCurrent()) return;
      if (titleChanged) {
        if (design) {
          await design.renameProject(id, nextTitle);
          if (!isCurrent()) return;
          renamedDesign = true;
          setCatalog(current => ({
            ...current,
            projects: current.projects?.map(project => project.id === id ? { ...project, title: nextTitle } : project) ?? null,
          }));
        } else if (editing.kind === 'motion') {
          await motionApi(`/projects/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: nextTitle }),
          });
        } else if (editing.kind === 'game') {
          await gameApi.rename(id, nextTitle);
        } else {
          await requestTvJson(
            `/api/opentv/projects/${encodeURIComponent(id)}`,
            { method: 'PATCH', body: JSON.stringify({ title: nextTitle }) },
            tvWorkspaceId,
          );
        }
      }
      if (visibilityChanged && nextVisibility) {
        if (design) {
          await design.updateProjectVisibility(id, nextVisibility);
          if (!isCurrent()) return;
        } else if (editing.kind === 'motion') {
          await motionApi(`/projects/${encodeURIComponent(id)}/visibility`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ visibility: nextVisibility }),
          });
        } else if (editing.kind === 'game') {
          await gameApi.updateVisibility(id, nextVisibility);
        } else {
          await requestTvJson(
            `/api/opentv/projects/${encodeURIComponent(id)}/visibility`,
            { method: 'PATCH', body: JSON.stringify({ visibility: nextVisibility }) },
            tvWorkspaceId,
          );
        }
      }
      if (editing.kind === 'design') refreshDesign();
      else if (editing.kind === 'motion') refreshMotion();
      else if (editing.kind === 'game') refreshGames?.();
      else refreshTv();
      setEditing(null);
      if (titleChanged && visibilityChanged) {
        onToast(t('Project updated'));
      } else if (visibilityChanged && nextVisibility) {
        onToast(nextVisibility === 'team' ? t('Shared with team') : t('Set to private'));
      } else {
        onToast(t('Project renamed'));
      }
    } catch (error) {
      if (!isCurrent()) return;
      if (renamedDesign) {
        refreshDesign();
        setDialogError(t('Project renamed. Failed to update visibility.'));
      } else {
        setDialogError((error as Error).message || t('Failed to update project.'));
      }
    } finally {
      if (isCurrent()) setDialogBusy(false);
    }
  }, [designTrash, dialogBusy, editing, isTeamWorkspace, isZh, onToast, refreshDesign, refreshGames, refreshMotion, refreshTv, t, tvWorkspaceId]);

  const confirmDelete = useCallback(async () => {
    if (!deleting || dialogBusy || confirming.current || readOnly) return;
    confirming.current = true;
    setDialogBusy(true);
    setDialogError(null);
    try {
      const id = deleting.project.id;
      if (deleting.kind === 'design') {
        await designTrash.change(designProjects?.find(project => project.id === id));
        if (!designTrash.isCurrent()) return;
        onToast(isZh ? '已移入回收站，可在回收站恢复' : 'Moved to trash');
      } else if (deleting.kind === 'motion') {
        await motionApi(`/projects/${encodeURIComponent(id)}/trash`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        refreshMotion();
        onToast(isZh ? '已移入回收站，可在回收站恢复' : 'Moved to trash');
      } else if (deleting.kind === 'game') {
        await gameApi.delete(id);
        refreshGames?.();
        onToast(isZh ? '已删除游戏项目' : 'Game deleted');
      } else {
        await requestTvJson(
          `/api/opentv/projects/${encodeURIComponent(id)}`,
          { method: 'DELETE' },
          tvWorkspaceId,
        );
        refreshTv();
        onToast(t('Short Drama project deleted'));
      }
      setDeleting(null);
    } catch (error) {
      if (deleting.kind === 'design') {
        if (designTrash.isCurrent()) {
          setDeleting(null);
          onError(t((error as Error).message));
        }
        return;
      }
      setDialogError((error as Error).message || (isZh ? '删除项目失败' : 'Failed to delete project.'));
    } finally {
      if (designTrash.isCurrent()) {
        if (deleting.kind === 'design') refreshDesign();
        confirming.current = false;
        setDialogBusy(false);
      }
    }
  }, [designTrash, designProjects, readOnly, onError, deleting, dialogBusy, isZh, onToast, refreshDesign, refreshGames, refreshMotion, refreshTv, t, tvWorkspaceId]);

  const canCreateWithAgent = !readOnly && Boolean(openInSuperAgent);

  const designActions = useMemo<StudioProjectCardActions<AssetDesignProject>>(() => ({
    busyId,
    onOpenInNewTab: project => openInNewTab({ kind: 'design', project }),
    onCopyLink: project => void copyLink({ kind: 'design', project }),
    onCreateWithProject: canCreateWithAgent ? project => createWithProject({ kind: 'design', project }) : undefined,
    onToggleVisibility: (project, next) => void toggleVisibility({ kind: 'design', project }, next),
    onEdit: project => { setDialogError(null); setEditing({ kind: 'design', project }); },
    onRename: project => { setDialogError(null); setEditing({ kind: 'design', project }); },
    onDelete: project => { setDialogError(null); setDeleting({ kind: 'design', project }); },
  }), [busyId, canCreateWithAgent, copyLink, createWithProject, openInNewTab, toggleVisibility]);

  const motionActions = useMemo<StudioProjectCardActions<SavedProject>>(() => ({
    busyId,
    onOpenInNewTab: project => openInNewTab({ kind: 'motion', project }),
    onCopyLink: project => void copyLink({ kind: 'motion', project }),
    onCreateWithProject: canCreateWithAgent ? project => createWithProject({ kind: 'motion', project }) : undefined,
    onToggleVisibility: (project, next) => void toggleVisibility({ kind: 'motion', project }, next),
    onEdit: project => { setDialogError(null); setEditing({ kind: 'motion', project }); },
    onRename: project => { setDialogError(null); setEditing({ kind: 'motion', project }); },
    onDelete: project => { setDialogError(null); setDeleting({ kind: 'motion', project }); },
  }), [busyId, canCreateWithAgent, copyLink, createWithProject, openInNewTab, toggleVisibility]);

  const gameActions = useMemo<StudioProjectCardActions<GameCard>>(() => ({
    busyId,
    onOpenInNewTab: project => openInNewTab({ kind: 'game', project }),
    onCopyLink: project => void copyLink({ kind: 'game', project }),
    onCreateWithProject: canCreateWithAgent ? project => createWithProject({ kind: 'game', project }) : undefined,
    onToggleVisibility: (project, next) => void toggleVisibility({ kind: 'game', project }, next),
    onEdit: project => { setDialogError(null); setEditing({ kind: 'game', project }); },
    onRename: project => { setDialogError(null); setEditing({ kind: 'game', project }); },
    onDelete: project => { setDialogError(null); setDeleting({ kind: 'game', project }); },
  }), [busyId, canCreateWithAgent, copyLink, createWithProject, openInNewTab, toggleVisibility]);

  const tvActions = useMemo<StudioProjectCardActions<TvProjectSummary | TvProjectCard>>(() => ({
    busyId,
    onOpenInNewTab: project => openInNewTab({ kind: 'tv', project }),
    onCopyLink: project => void copyLink({ kind: 'tv', project }),
    onCreateWithProject: canCreateWithAgent ? project => createWithProject({ kind: 'tv', project }) : undefined,
    onToggleVisibility: (project, next) => void toggleVisibility({ kind: 'tv', project }, next),
    onEdit: project => { setDialogError(null); setEditing({ kind: 'tv', project }); },
    onRename: project => { setDialogError(null); setEditing({ kind: 'tv', project }); },
    onDelete: project => { setDialogError(null); setDeleting({ kind: 'tv', project }); },
  }), [busyId, canCreateWithAgent, copyLink, createWithProject, openInNewTab, toggleVisibility]);

  const dialogs = (
    <>
      {editing && (
        <ProjectEditDialog
          title={t('Edit project')}
          initialValue={editing.project.title}
          initialVisibility={editing.project.visibility ?? 'private'}
          isTeamWorkspace={isTeamWorkspace}
          canToggleVisibility={isTeamWorkspace && editing.project.isOwner !== false}
          onInviteTeammates={onInviteTeammates}
          busy={dialogBusy}
          error={dialogError}
          onClose={() => { setEditing(null); setDialogError(null); }}
          onSubmit={(nextTitle, nextVisibility) => void submitEdit(nextTitle, nextVisibility)}
        />
      )}
      {deleting && (
        <ProjectDeleteDialog
          title={
            deleting.kind === 'design' || deleting.kind === 'motion'
              ? t('Move to trash?')
              : (isZh ? '删除项目？' : 'Delete project?')
          }
          description={
            deleting.kind === 'design' || deleting.kind === 'motion'
              ? t('Move "{title}" to trash?', { title: deleting.project.title })
                + (deleting.kind === 'design' && designTrash.remote ? ' ' + t(designTrashWarning) : '')
              : (isZh
                  ? `确定要删除「${deleting.project.title}」吗？此操作无法撤销。`
                  : `Delete "${deleting.project.title}"? This action cannot be undone.`)
          }
          confirmLabel={
            deleting.kind === 'design' || deleting.kind === 'motion'
              ? t('Move to trash')
              : (isZh ? '删除' : 'Delete')
          }
          busy={dialogBusy}
          error={dialogError}
          onClose={() => { setDeleting(null); setDialogError(null); }}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </>
  );

  const removeProjectByKind = useCallback(async (kind: 'design' | 'motion' | 'game' | 'tv', id: string) => {
    if (kind === 'design') {
      await designTrash.change(designProjects?.find(project => project.id === id));
    } else if (kind === 'motion') {
      await motionApi(`/projects/${encodeURIComponent(id)}/trash`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
    } else if (kind === 'game') {
      await gameApi.delete(id);
    } else {
      await requestTvJson(
        `/api/opentv/projects/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
        tvWorkspaceId,
      );
    }
  }, [designTrash, designProjects, tvWorkspaceId]);

  const refreshProjectKinds = useCallback((kinds: ReadonlySet<'design' | 'motion' | 'game' | 'tv'>) => {
    if (kinds.has('design')) refreshDesign();
    if (kinds.has('motion')) refreshMotion();
    if (kinds.has('game')) refreshGames?.();
    if (kinds.has('tv')) refreshTv();
  }, [refreshDesign, refreshGames, refreshMotion, refreshTv]);

  return { displayDesignProjects: catalog.projects, designActions, motionActions, gameActions, tvActions, removeProjectByKind, refreshProjectKinds, dialogs };
}

function TrashedProjectsPanelBase<T extends { id: string; title: string }>({
  active,
  trashed,
  onRestoreApi,
  onDeleteApi,
  restoreErrorMessage,
  deleteSuccessMessage,
  deleteErrorMessage,
  deleteDialogTitle,
  deleteConfirmMessage,
  renderSection,
  onRestored,
  onToast,
  onError,
}: {
  active: boolean;
  trashed: { projects: T[]; refresh: () => void };
  onRestoreApi: (project: T) => Promise<void>;
  onDeleteApi: (project: T) => Promise<void>;
  restoreErrorMessage: string;
  deleteSuccessMessage: string;
  deleteErrorMessage: string;
  deleteDialogTitle: string;
  deleteConfirmMessage: (project: T) => string;
  renderSection: (props: {
    projects: T[];
    onRestore: (project: T) => void;
    onDeletePermanently: (project: T) => void;
  }) => ReactNode;
  onRestored?: () => void;
  onToast: (message: string) => void;
  onError: (message: string) => void;
}) {
  const { t } = useI18n();
  const [deletingProject, setDeletingProject] = useState<T | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const handleRestore = async (project: T) => {
    try {
      await onRestoreApi(project);
      onToast(t('Restored "{title}"', { title: project.title }));
      trashed.refresh();
      onRestored?.();
    } catch (error) {
      onError((error as Error).message || restoreErrorMessage);
    }
  };

  const confirmDelete = async () => {
    if (!deletingProject || deletingBusy) return;
    setDeletingBusy(true);
    try {
      await onDeleteApi(deletingProject);
      onToast(deleteSuccessMessage);
      setDeletingProject(null);
      trashed.refresh();
    } catch (error) {
      onError((error as Error).message || deleteErrorMessage);
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <>
      {active && trashed.projects.length > 0 && renderSection({
        projects: trashed.projects,
        onRestore: project => void handleRestore(project),
        onDeletePermanently: project => setDeletingProject(project),
      })}
      {deletingProject && (
        <SettingsDialog
          onClose={() => { if (!deletingBusy) setDeletingProject(null); }}
          title={deleteDialogTitle}
        >
          <div className="om-asset-action-dialog">
            <p className="om-muted">{deleteConfirmMessage(deletingProject)}</p>
            <div className="om-asset-action-dialog-foot">
              <Button size="sm" type="button" variant="ghost" disabled={deletingBusy} onClick={() => setDeletingProject(null)}>
                {t('Cancel')}
              </Button>
              <Button size="sm" type="button" variant="danger" loading={deletingBusy} onClick={() => void confirmDelete()}>
                {t('Delete permanently')}
              </Button>
            </div>
          </div>
        </SettingsDialog>
      )}
    </>
  );
}

export function TrashedDesignProjectsPanel({
  active,
  designTrash,
  cardSize = 'md',
  readOnly,
  trashed,
  selection,
  onQuickToggleSelect,
  onRestored,
  onToast,
  onError,
}: {
  active: boolean;
  designTrash: AssetDesignTrash;
  cardSize?: AssetCardSize;
  readOnly: boolean;
  trashed: ReturnType<typeof useTrashedDesignProjects>;
  selection?: StudioProjectSelection;
  onQuickToggleSelect?: (projectId: string) => void;
  onRestored: () => void;
  onToast: (message: string) => void;
  onError: (message: string) => void;
}) {
  const { t } = useI18n();
  const pending = useRef(new Set<string>());
  if (!active) return null;
  if (trashed.error) {
    return (
      <div className="om-asset-empty">
        <p>{t('Could not load design projects')}</p>
        <Button size="sm" variant="secondary" onClick={trashed.refresh}>{t('Retry')}</Button>
      </div>
    );
  }
  if (!trashed.projects.length) return null;
  return (
    <TrashedDesignProjectsSection
      projects={trashed.projects}
      cardSize={cardSize}
      readOnly={readOnly}
      selection={selection}
      onQuickToggleSelect={onQuickToggleSelect}
      onRestore={async project => {
        if (pending.current.has(project.id)) return;
        pending.current.add(project.id);
        try {
          await designTrash.change(project);
          if (designTrash.isCurrent()) onToast(t('Restored "{title}"', { title: project.title }));
        } catch (error) {
          if (designTrash.isCurrent()) onError(t((error as Error).message));
        } finally {
          pending.current.delete(project.id);
          if (designTrash.isCurrent()) {
            trashed.refresh();
            onRestored();
          }
        }
      }}
    />
  );
}

export function TrashedMotionProjectsPanel({
  active,
  workspaceKey = '',
  cardSize = 'md',
  readOnly,
  trashed: externalTrashed,
  selection,
  onQuickToggleSelect,
  onRestored,
  onToast,
  onError,
}: {
  active: boolean;
  workspaceKey?: string;
  cardSize?: AssetCardSize;
  readOnly: boolean;
  trashed?: ReturnType<typeof useTrashedMotionProjects>;
  selection?: StudioProjectSelection;
  onQuickToggleSelect?: (projectId: string) => void;
  onRestored?: () => void;
  onToast: (message: string) => void;
  onError: (message: string) => void;
}) {
  const { t } = useI18n();
  const internalTrashed = useTrashedMotionProjects(active && !externalTrashed, workspaceKey);
  const trashed = externalTrashed ?? internalTrashed;
  return (
    <TrashedProjectsPanelBase
      active={active}
      trashed={trashed}
      onRestoreApi={async project => {
        await motionApi(`/projects/${encodeURIComponent(project.id)}/restore`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
      }}
      onDeleteApi={async project => {
        await motionApi(`/projects/${encodeURIComponent(project.id)}`, { method: 'DELETE' });
      }}
      restoreErrorMessage={t('Failed to restore Motion project.')}
      deleteSuccessMessage={t('Motion project deleted permanently')}
      deleteErrorMessage={t('Failed to delete Motion project.')}
      deleteDialogTitle={t('Delete Motion project permanently')}
      deleteConfirmMessage={project => t('Permanently delete Motion project "{title}"? This action cannot be undone.', { title: project.title })}
      renderSection={({ projects, onRestore, onDeletePermanently }) => (
        <TrashedMotionProjectsSection
          projects={projects}
          cardSize={cardSize}
          readOnly={readOnly}
          selection={selection}
          onQuickToggleSelect={onQuickToggleSelect}
          onRestore={onRestore}
          onDeletePermanently={onDeletePermanently}
        />
      )}
      onRestored={onRestored}
      onToast={onToast}
      onError={onError}
    />
  );
}

export function AllStudioProjectsShelf({
  designData,
  motionData,
  tvData,
  query = '',
  cardSize = 'md',
  isTeamWorkspace,
  readOnly = false,
  currentUser,
  designActions,
  motionActions,
  tvActions,
  designSelection,
  motionSelection,
  tvSelection,
  onViewAllDesign,
  onViewAllMotion,
  onViewAllTv,
  extraRow,
}: {
  designData: ReturnType<typeof useMyDesignProjects>;
  motionData: ReturnType<typeof useMyMotionProjects>;
  tvData?: MyTvWorkspace;
  query?: string;
  cardSize?: AssetCardSize;
  isTeamWorkspace: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  designActions?: StudioProjectCardActions<AssetDesignProject>;
  motionActions?: StudioProjectCardActions<SavedProject>;
  tvActions?: StudioProjectCardActions<TvProjectCard>;
  designSelection?: StudioProjectSelection;
  motionSelection?: StudioProjectSelection;
  tvSelection?: StudioProjectSelection;
  onViewAllDesign: () => void;
  onViewAllMotion: () => void;
  onViewAllTv?: () => void;
  extraRow?: ReactNode;
}) {
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  return (
    <>
      <DesignProjectsRow
        data={designData}
        query={query}
        cardSize={cardSize}
        isTeamWorkspace={isTeamWorkspace}
        readOnly={readOnly}
        currentUser={currentUser}
        actions={designActions}
        selection={designSelection}
        onViewAll={onViewAllDesign}
      />
      <MotionProjectsRow
        data={motionData}
        query={query}
        cardSize={cardSize}
        isTeamWorkspace={isTeamWorkspace}
        readOnly={readOnly}
        currentUser={currentUser}
        actions={motionActions}
        selection={motionSelection}
        onViewAll={onViewAllMotion}
      />
      {extraRow}
      {opentvCloudEnabled && tvData && onViewAllTv && (
        <TvWorkspaceProjectsRow
          data={tvData}
          query={query}
          cardSize={cardSize}
          isTeamWorkspace={isTeamWorkspace}
          readOnly={readOnly}
          currentUser={currentUser}
          actions={tvActions}
          selection={tvSelection}
          onViewAll={onViewAllTv}
        />
      )}
    </>
  );
}
