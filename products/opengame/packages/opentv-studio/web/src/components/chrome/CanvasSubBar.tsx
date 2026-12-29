import { cloudEnabled, isCloud } from '@/api/cloud';
import { resolveMultiCanvasUiState } from './multiCanvasPolicy';
import { postSuperAgentHandoff } from '../home/cloudLaunch';
import { isStudioEmbed, isStudioPaneEmbed } from '@/utils/studioEmbed';
import { getInteractiveStudioCopy } from '@/i18n/interactive-studio';
import { getTaskQueueCopy } from '@/i18n/task-queue';
import { BRAND } from '@shared/brand';
import { PortalContainer } from '../../productRoot';
import { formatUserError } from '../../utils/errorDisplay';
import { use, useEffect, useMemo, useRef, useState } from 'react';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiArchiveStackLine from 'open-design-ui/icons/archive-stack-line';
import RiArrowLeftLine from 'open-design-ui/icons/arrow-left-line';
import RiArtboard2Line from 'open-design-ui/icons/artboard-2-line';
import RiListCheck3 from 'open-design-ui/icons/list-check-3';
import RiListUnordered from 'open-design-ui/icons/list-unordered';
import RiArrowGoBackLine from 'open-design-ui/icons/arrow-go-back-line';
import RiArrowGoForwardLine from 'open-design-ui/icons/arrow-go-forward-line';
import RiBookmark2Line from 'open-design-ui/icons/bookmark-2-line';
import RiDeleteBinLine from 'open-design-ui/icons/delete-bin-line';
import RiMoreLine from 'open-design-ui/icons/more-line';
import RiPencilLine from 'open-design-ui/icons/pencil-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiShareLine from 'open-design-ui/icons/share-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import { Badge } from 'open-design-ui/badge';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import { Dropdown, DropdownContent, DropdownItem, DropdownSeparator, DropdownTrigger } from 'open-design-ui/dropdown';
import { Input } from 'open-design-ui/input';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from 'open-design-ui/popover';
import { useLocation, useNavigate } from 'react-router';
import { buildWorkspacePath, parseWorkspacePath } from '../../router/paths';
import { projectCanvasTaskState } from '../../store/taskQueueEngine';
import { canOpenExport, confirmCanvasLeave, isCloudWorkspaceReadOnly, retryCanvasSave, useAppStore, useCanvasSaveStatus } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { trackUiClick } from '../../tracking/tracert';
import { useElementViewed } from '../../tracking/useElementViewed';
import '../../styles/loading.css';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { OpenTvMark } from '../common/OpenTvMark';
import { SelectDropdown } from '../common/SelectDropdown';
import { RenameCanvasDialog } from './RenameCanvasDialog';
import { TaskQueuePopover } from './TaskQueuePopover';
import { TvProjectCollabControls } from './TvProjectCollabControls';
import { LazyStyle } from '../common/LazyStyle';
import canvasSubbarCss from './canvas-subbar.css?inline';

interface PendingCanvasDelete {
  projectId: string;
  canvasId: string;
  name: string;
  positionIndex: number;
  nodeCount: number;
  isActive: boolean;
  hasDuplicateName: boolean;
}

// Keep aligned 1-to-1 with @container canvas-subbar breakpoints in canvas-subbar.css.
const SUBBAR_BP = {
  LABELS_MD: 1320,
  OVERFLOW_SECONDARY: 1220,
  COMPACT_CHROME: 960,
  COMPACT_ACTIONS: 820,
  COMPACT_PRIMARY: 680,
  COLLAPSE_UTILITIES: 580,
  ULTRA_NARROW: 460,
} as const;

export function CanvasSubBar({ hostChrome = false, inert = false }: { hostChrome?: boolean; inert?: boolean }) {
  const t = useI18n();
  const location = useLocation();
  const navigate = useNavigate();
  const locale = useAppStore((s) => s.locale);
  const projects = useAppStore((s) => s.projects);
  const project = useAppStore((s) => s.getActiveProject());
  const activeProjectId = project?.id;
  const createProject = useAppStore((s) => s.createProject);
  const workspaceReadOnly = useAppStore((s) => isCloudWorkspaceReadOnly(s.accountStatus));
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const exportEnabled = useAppStore(canOpenExport);
  const loadedCanvases = useAppStore((s) => s.canvases);
  const viewMode = useAppStore((s) => s.viewMode);
  const saveStatus = useCanvasSaveStatus();
  const projectSync = useAppStore((s) => s.syncState);
  const syncState = saveStatus === 'synced' ? projectSync : saveStatus;
  const { chrome: copy, isZh } = getInteractiveStudioCopy(locale);
  const allJobs = useAppStore((s) => s.jobs);
  const agentTasks = useAppStore((s) => s.agentTasks);
  const canUndo = useAppStore((s) => s.canUndo);
  const canRedo = useAppStore((s) => s.canRedo);

  const createCanvas = useAppStore((s) => s.createCanvas);
  const deleteCanvas = useAppStore((s) => s.deleteCanvas);
  const multiCanvasEnabled = cloudEnabled('MultiCanvas');
  const undo = useAppStore((s) => s.undo);
  const redo = useAppStore((s) => s.redo);
  const refreshProjectJobs = useAppStore((s) => s.refreshProjectJobs);
  const saveTemplate = useAppStore((s) => s.saveTemplate);
  const openModal = useAppStore((s) => s.openModal);
  const portalContainer = use(PortalContainer);

  const [canvasMenuOpen, setCanvasMenuOpen] = useState(false);
  const [creatingCanvas, setCreatingCanvas] = useState(false);
  const [jobsMenuOpen, setJobsMenuOpen] = useState(false);
  const [saveTemplateOpen, setSaveTemplateOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [moreMenuWidth, setMoreMenuWidth] = useState(1440);
  const [overflowAnchor, setOverflowAnchor] = useState<'jobs' | null>(null);
  const [templateName, setTemplateName] = useState('');
  const [templateDesc, setTemplateDesc] = useState('');
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [saveTemplateError, setSaveTemplateError] = useState<string | null>(null);
  const savingTemplateRef = useRef(false);
  const [row2El, setRow2El] = useState<HTMLDivElement | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ projectId: string; id: string } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingCanvasDelete | null>(null);
  const [deletingCanvas, setDeletingCanvas] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deletingRef = useRef(false);
  const switcherBtnRef = useRef<HTMLButtonElement | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!pendingDelete || deletingCanvas) return;
    const targetStillExists = Boolean(
      project &&
        project.id === pendingDelete.projectId &&
        (project.canvases ?? []).some((c) => c.id === pendingDelete.canvasId),
    );
    if (!targetStillExists) {
      setPendingDelete(null);
      setDeleteError(null);
    }
  }, [pendingDelete, deletingCanvas, project]);

  useElementViewed(
    Boolean(project && jobsMenuOpen),
    project && jobsMenuOpen ? `canvas_header:jobs:${project.id}` : null,
    'canvas_header',
    'jobs_popover',
    activeProjectId ? { work_id: activeProjectId } : undefined,
  );
  useElementViewed(
    Boolean(project && saveTemplateOpen),
    project && saveTemplateOpen ? `canvas_header:save_template:${project.id}` : null,
    'canvas_header',
    'save_template_popover',
    activeProjectId ? { work_id: activeProjectId } : undefined,
  );

  const activeCanvasDoc = activeProjectId && activeCanvasId
    ? loadedCanvases[`${activeProjectId}:${activeCanvasId}`]
    : undefined;
  const taskProjection = useMemo(
    () =>
      projectCanvasTaskState({
        projectId: activeProjectId,
        canvasId: activeCanvasId,
        canvas: activeCanvasDoc,
        jobs: allJobs,
        locale,
        workspaceReadOnly,
        isCloudMode: isCloud(),
        canRunDirector: cloudEnabled('CanvasDirector'),
      }),
    [activeProjectId, activeCanvasId, activeCanvasDoc, allJobs, locale, workspaceReadOnly],
  );

  if (!project) return null;

  const canvases = project.canvases ?? [];
  const currentCanvas = canvases.find(c => c.id === activeCanvasId);
  const currentViewMode = parseWorkspacePath(location.pathname)?.viewMode ?? viewMode;
  const suffix = currentViewMode === 'interactive' ? location.search : '';
  const canvasNameCounts = new Map<string, number>();
  for (const c of canvases) {
    canvasNameCounts.set(c.name, (canvasNameCounts.get(c.name) ?? 0) + 1);
  }
  const cd = t.modals.canvasDelete;

  const handleCancelDelete = () => {
    if (deletingRef.current) return;
    setPendingDelete(null);
    setDeleteError(null);
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete || deletingRef.current) return;
    deletingRef.current = true;
    setDeletingCanvas(true);
    setDeleteError(null);
    const target = pendingDelete;
    try {
      const result = await deleteCanvas(target.projectId, target.canvasId, { silentError: true });
      if (result.cancelled) {
        setPendingDelete(null);
        return;
      }
      if (!result.ok) {
        setDeleteError(
          result.error
            ? formatUserError(result.error, useAppStore.getState().locale)
            : cd.deleteErrorFallback,
        );
        return;
      }
      trackUiClick('canvas_header', 'delete_canvas', { work_id: target.projectId });
      setPendingDelete(null);
      setDeleteError(null);
      if (target.canvasId === activeCanvasId && result.activeCanvasId) {
        const path = buildWorkspacePath(target.projectId, currentViewMode, result.activeCanvasId);
        void navigate(path + suffix, { replace: true });
      }
    } finally {
      deletingRef.current = false;
      setDeletingCanvas(false);
    }
  };
  const activeAgentTasks = agentTasks.filter((t) => t.state === 'running' || t.state === 'waiting');
  const totalRunningCount = taskProjection.activeJobCount + activeAgentTasks.length;
  const unresolvedFailedCount = taskProjection.unresolvedFailedCount;

  const exportHint = t.workspace.addNodeBeforeExport;
  const tqCopy = getTaskQueueCopy(locale);
  const syncLabel = syncState === 'error' ? t.workspace.syncFailed
    : syncState === 'syncing' ? t.workspace.syncing : t.workspace.synced;
  const jobsLabel = t.workspace.activityLabel;
  const jobsTitle =
    totalRunningCount > 0 && unresolvedFailedCount > 0
      ? `${jobsLabel} · ${tqCopy.triggerRunningAndFailed(totalRunningCount, unresolvedFailedCount)}`
      : totalRunningCount > 0
        ? `${jobsLabel} (${totalRunningCount})`
        : unresolvedFailedCount > 0
          ? `${jobsLabel} · ${tqCopy.triggerFailed(unresolvedFailedCount)}`
          : jobsLabel;
  const anyPopoverOpen = canvasMenuOpen || jobsMenuOpen || saveTemplateOpen;

  const paneEmbed = isStudioPaneEmbed();
  const showSyncInMore = moreMenuWidth <= SUBBAR_BP.COMPACT_ACTIONS && saveStatus !== 'error';
  const showUndoRedoInMore = moreMenuWidth <= SUBBAR_BP.COLLAPSE_UTILITIES;
  const showJobsInMore =
    moreMenuWidth <= SUBBAR_BP.ULTRA_NARROW &&
    totalRunningCount === 0 &&
    unresolvedFailedCount === 0;
  const showShareInMore = !hostChrome && moreMenuWidth <= SUBBAR_BP.COLLAPSE_UTILITIES;

  return (
    <div
      ref={setRow2El}
      className="otv-row2" inert={inert}
      data-testid="canvas-sub-bar"
      data-host-chrome={hostChrome ? 'true' : undefined}
      data-popover-open={anyPopoverOpen ? 'true' : undefined}
    >
      <div className="otv-row2-inner">
      <LazyStyle id="canvas-subbar" css={canvasSubbarCss} />
      <div className="otv-row2-left">
        {paneEmbed && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            title={t.app.refresh}
            aria-label={t.app.refresh}
            icon={<RiRefreshLine size={14} aria-hidden="true" />}
            onClick={async () => {
              if (await confirmCanvasLeave()) window.location.reload();
            }}
          />
        )}
        {isCloud() && !paneEmbed && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="gap-1"
            data-testid="canvas-back-home-btn"
            title={isZh ? '返回首页' : 'Back to Home'}
            aria-label={isZh ? '返回首页' : 'Back to Home'}
            icon={<RiArrowLeftLine size={14} aria-hidden="true" />}
            onClick={async () => {
              if (!await confirmCanvasLeave()) return;
              void navigate('/');
            }}
          >
            <span>{isZh ? '首页' : 'Home'}</span>
          </Button>
        )}

        {!hostChrome && (
        <div
          className="otv-brand-emblem"
          title={`${BRAND.displayName} Studio`}
          style={{ padding: 0, border: 'none', background: 'transparent', color: 'var(--otv-text-1)' }}
        >
          <OpenTvMark size={24} decorative={false} title={BRAND.displayName} style={{ display: 'block' }} />
        </div>
        )}

        {hostChrome && !paneEmbed && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--od-space-4)' }}>
            <SelectDropdown
              size="xs"
              variant="ghost"
              style={{ maxWidth: 180 }}
              menuStyle={{ maxWidth: 260 }}
              value={project.id}
              ariaLabel={copy.switchProject}
              onValueChange={(nextId) => {
                trackUiClick('project_tab_bar', 'switch_project_tab', {
                  work_id: nextId,
                  trigger: 'host_select',
                });
                void navigate(buildWorkspacePath(nextId, viewMode));
              }}
              options={projects.map((p) => ({ value: p.id, label: p.name }))}
            />
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={workspaceReadOnly}
              title={copy.newProject}
              aria-label={copy.newProject}
              icon={<RiAddLine size={13} aria-hidden="true" />}
              onClick={async () => {
                if (workspaceReadOnly || !await confirmCanvasLeave()) return;
                trackUiClick('project_create', 'create_blank', { trigger: 'host_subbar' });
                const created = await createProject({
                  name: copy.projectName(projects.length + 1),
                  kind: 'short-drama',
                  aspectRatio: '9:16',
                });
                if (created) void navigate(buildWorkspacePath(created.id, viewMode, created.activeCanvasId));
              }}
            />
          </div>
        )}

        {(() => {
          const { canCreateCanvas, showCanvasSwitcher } = resolveMultiCanvasUiState(multiCanvasEnabled, canvases.length);
          return (
            <>
              {showCanvasSwitcher && currentCanvas && (
                <div className="otv-current-canvas" title={currentCanvas.name}>
                  <RiArtboard2Line size={14} aria-hidden="true" />
                  <span className="otv-tab-label">{currentCanvas.name}</span>
                </div>
              )}
              {canCreateCanvas && (
                <Button
                  type="button"
                  variant="plain"
                  size="xs"
                  className="otv-canvas-action"
                  icon={<RiAddLine size={16} aria-hidden="true" />}
                  aria-label={t.workspace.addCanvas}
                  data-testid="add-canvas-btn"
                  disabled={workspaceReadOnly}
                  loading={creatingCanvas}
                  onClick={async () => {
                    if (workspaceReadOnly) return;
                    setCanvasMenuOpen(false);
                    trackUiClick('canvas_header', 'create_canvas', {
                      work_id: project.id,
                      trigger: 'header_bar',
                    });
                    setCreatingCanvas(true);
                    try {
                      const created = await createCanvas(project.id);
                      if (created) void navigate(buildWorkspacePath(project.id, viewMode, created.id) + suffix);
                    } finally {
                      setCreatingCanvas(false);
                    }
                  }}
                />
              )}
              {showCanvasSwitcher && (
                <Popover
                  open={canvasMenuOpen}
                  onOpenChange={(nextOpen) => {
                    if (nextOpen) {
                      trackUiClick('canvas_header', 'open_canvas_switcher', { work_id: project.id });
                    }
                    setCanvasMenuOpen(nextOpen);
                  }}
                >
                  <PopoverTrigger
                    render={
                      <Button
                        ref={switcherBtnRef}
                        type="button"
                        variant="plain"
                        size="xs"
                        className="otv-canvas-action"
                        aria-label={copy.switchCanvas}
                        data-icon-tooltip={copy.canvasCount(canvases.length)}
                        data-canvas-count={canvases.length}
                        icon={<RiListUnordered size={16} aria-hidden="true" />}
                        data-testid="canvas-switcher-btn"
                      />
                    }
                  />
                  <PopoverContent
                    placement="bottom-end"
                    arrow={false}
                    sideOffset={6}
                    container={row2El}
                    positionerClassName="otv-od-positioner"
                    className="otv-popover otv-canvas-switcher-popover"
                    data-testid="canvas-switcher-popover"
                  >
                    <PopoverTitle className="otv-canvas-switcher-title">
                      {copy.allCanvases}
                    </PopoverTitle>
                    {canvases.map((c, idx) => {
                      const isActive = c.id === activeCanvasId;
                      const liveDoc = loadedCanvases[`${project.id}:${c.id}`];
                      const displayNodeCount = liveDoc ? liveDoc.nodes.length : (c.nodeCount ?? 0);
                      const hasDuplicateName = (canvasNameCounts.get(c.name) ?? 0) > 1;
                      const positionIndex = idx + 1;
                      const deleteAria = hasDuplicateName
                        ? cd.deleteButtonDuplicateAria
                            .replace('{n}', String(positionIndex))
                            .replace('{name}', c.name)
                        : cd.deleteButtonAria.replace('{name}', c.name);
                      return (
                        <div key={c.id} className={cn('otv-form-row otv-canvas-switcher-row', isActive && 'active')}>
                          <Button
                            type="button"
                            variant="plain"
                            className="otv-canvas-switcher-item"
                            aria-current={isActive ? 'page' : undefined}
                            title={c.name}
                            data-testid={`canvas-menu-item-${c.id}`}
                            onClick={() => {
                              setCanvasMenuOpen(false);
                              if (!isActive) {
                                trackUiClick('canvas_header', 'switch_canvas', {
                                  work_id: project.id,
                                  trigger: 'switcher_menu',
                                });
                              }
                              void navigate(buildWorkspacePath(project.id, viewMode, c.id) + suffix);
                            }}
                          >
                            <span className="otv-canvas-switcher-name-group">
                              <RiArtboard2Line size={14} aria-hidden="true" />
                              <span className="otv-tab-label">{c.name}</span>
                              {hasDuplicateName && (
                                <span className="otv-canvas-switcher-ordinal">#{positionIndex}</span>
                              )}
                            </span>
                            <span className="otv-canvas-switcher-count">{displayNodeCount}</span>
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            title={copy.renameCanvas}
                            aria-label={copy.renameLabel(positionIndex, c.name)}
                            data-testid={`rename-canvas-btn-${c.id}`}
                            icon={<RiPencilLine size={13} aria-hidden="true" />}
                            onClick={() => {
                              setCanvasMenuOpen(false);
                              setRenameTarget({ projectId: project.id, id: c.id });
                            }}
                          />
                          {canvases.length > 1 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              onClick={() => {
                                setCanvasMenuOpen(false);
                                setDeleteError(null);
                                setPendingDelete({
                                  projectId: project.id,
                                  canvasId: c.id,
                                  name: c.name,
                                  positionIndex,
                                  nodeCount: displayNodeCount,
                                  isActive,
                                  hasDuplicateName,
                                });
                              }}
                              title={deleteAria}
                              aria-label={deleteAria}
                              data-testid={`delete-canvas-btn-${c.id}`}
                              icon={<RiDeleteBinLine size={13} aria-hidden="true" />}
                            />
                          )}
                        </div>
                      );
                    })}
                  </PopoverContent>
                </Popover>
              )}
            </>
          );
        })()}
      </div>

      <div className="otv-row2-right">
        {isCloud() && isStudioEmbed() && !paneEmbed && typeof window !== 'undefined' && window.self !== window.top && activeCanvasId && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="gap-1"
            data-testid="canvas-ai-chat-btn"
            title={isZh ? '在 AI 对话中继续编辑当前画布' : 'Continue editing this canvas with AI Chat'}
            icon={<RiSparkling2Line size={14} aria-hidden="true" />}
            onClick={() => {
              postSuperAgentHandoff({
                prompt: '',
                projectId: project.id,
                canvasId: activeCanvasId,
              });
            }}
          >
            <span>{isZh ? 'AI 对话' : 'AI Chat'}</span>
          </Button>
        )}

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="otv-subbar-undo-btn"
          disabled={!canUndo}
          onClick={() => {
            trackUiClick('canvas_header', 'undo', { work_id: project.id });
            undo();
          }}
          title={`${t.workspace.undo} (Cmd/Ctrl+Z)`}
          aria-label={t.workspace.undo}
          icon={<RiArrowGoBackLine size={14} aria-hidden="true" />}
          data-testid="undo-btn"
        />

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="otv-subbar-redo-btn"
          disabled={!canRedo}
          onClick={() => {
            trackUiClick('canvas_header', 'redo', { work_id: project.id });
            redo();
          }}
          title={`${t.workspace.redo} (Cmd/Ctrl+Shift+Z)`}
          aria-label={t.workspace.redo}
          icon={<RiArrowGoForwardLine size={14} aria-hidden="true" />}
          data-testid="redo-btn"
        />

        {saveStatus === 'error' ? (
          <Button
            type="button"
            variant="plain"
            className="otv-badge otv-badge-danger otv-subbar-sync-error-btn"
            data-testid="retry-canvas-save"
            onClick={() => {
              trackUiClick('canvas_header', 'retry_sync', { work_id: project.id });
              void retryCanvasSave();
            }}
          >
            {copy.saveFailed} · {copy.retry}
          </Button>
        ) : (
          <span
            className={cn(
              'otv-subbar-sync-pill',
              syncState === 'syncing' && 'is-syncing',
              syncState === 'error' && 'is-error',
            )}
            role="status"
            aria-label={syncLabel}
            data-icon-tooltip={syncLabel}
            title={project.rootDir}
          >
            <Badge
              dot
              size="sm"
              variant={syncState === 'synced' ? 'success' : syncState === 'syncing' ? 'warning' : 'danger'}
            />
            <span className="otv-hide-label-md">{syncLabel}</span>
          </span>
        )}

        <Popover
          open={jobsMenuOpen}
          onOpenChange={(nextOpen) => {
            if (nextOpen) {
              trackUiClick('canvas_header', 'open_jobs', { work_id: project.id });
              void refreshProjectJobs(project.id);
            }
            setJobsMenuOpen(nextOpen);
            if (!nextOpen && overflowAnchor === 'jobs') {
              setOverflowAnchor(null);
            }
          }}
        >
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="plain"
                data-testid="canvas-jobs-trigger"
                data-failed-count={unresolvedFailedCount}
                data-running-count={totalRunningCount}
                className={cn(
                  'otv-badge otv-subbar-jobs-pill',
                  totalRunningCount === 0 && unresolvedFailedCount === 0 && 'otv-subbar-jobs-idle',
                  totalRunningCount > 0 && unresolvedFailedCount === 0 && 'otv-badge-accent otv-subbar-jobs-running',
                  totalRunningCount === 0 && unresolvedFailedCount > 0 && 'otv-badge-danger otv-subbar-jobs-has-error',
                  totalRunningCount > 0 && unresolvedFailedCount > 0 && 'otv-subbar-jobs-mixed otv-subbar-jobs-has-error',
                )}
                title={jobsTitle}
                aria-label={jobsTitle}
              >
                <span className="otv-subbar-jobs-icon-wrap">
                  <RiListCheck3 size={12} aria-hidden="true" />
                  {unresolvedFailedCount > 0 && (
                    <span
                      className="otv-subbar-jobs-error-dot"
                      data-testid="jobs-failed-dot"
                      aria-hidden="true"
                    />
                  )}
                </span>
                {totalRunningCount > 0 && (
                  <Badge count={totalRunningCount} variant="brand" size="sm" />
                )}
                {totalRunningCount > 0 && unresolvedFailedCount > 0 && (
                  <span className="otv-subbar-jobs-sep" aria-hidden="true">·</span>
                )}
                {unresolvedFailedCount > 0 && (
                  <Badge
                    count={unresolvedFailedCount}
                    variant="danger"
                    size="sm"
                    data-testid="jobs-failed-count"
                  />
                )}
                <span
                  className={cn(
                    'otv-hide-label-md',
                    unresolvedFailedCount > 0 && 'otv-subbar-jobs-failed-text',
                  )}
                >
                  {totalRunningCount > 0 && unresolvedFailedCount > 0
                    ? tqCopy.eyebrowFailed
                    : totalRunningCount > 0
                      ? t.workspace.runningJobs
                      : unresolvedFailedCount > 0
                        ? tqCopy.eyebrowFailed
                        : jobsLabel}
                </span>
              </Button>
            }
          />
          <PopoverContent
            placement="bottom-end"
            arrow={false}
            sideOffset={6}
            initialFocus={false}
            anchor={overflowAnchor === 'jobs' ? moreBtnRef : undefined}
            container={row2El}
            positionerClassName="otv-od-positioner"
            className="otv-popover otv-tq-popover"
          >
            <TaskQueuePopover
              project={project}
              activeCanvasId={activeCanvasId}
              loadedCanvases={loadedCanvases}
              jobs={allJobs}
              projection={taskProjection}
              agentTasks={agentTasks}
              locale={locale}
              isZh={isZh}
              workspaceReadOnly={workspaceReadOnly}
              agentTasksHeading={copy.agentTasks}
              stopTaskLabel={copy.stopTask}
              onClose={() => setJobsMenuOpen(false)}
            />
          </PopoverContent>
        </Popover>

        <Popover
          open={saveTemplateOpen}
          onOpenChange={(nextOpen) => {
            if (!nextOpen && savingTemplateRef.current) return;
            setSaveTemplateOpen(nextOpen);
            if (!nextOpen) setSaveTemplateError(null);
          }}
        >
          <PopoverContent
            placement="bottom-end"
            arrow={false}
            sideOffset={6}
            anchor={moreBtnRef}
            container={row2El}
            positionerClassName="otv-od-positioner"
            className="otv-popover"
            style={{
              width: 'min(260px, calc(100vw - 24px))',
              padding: 'var(--od-space-10)',
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--od-space-8)',
            }}
          >
            <PopoverTitle style={{ fontSize: 'var(--od-text-sm)' }}>{t.workspace.saveTemplate}</PopoverTitle>
            <Input
              value={templateName}
              disabled={savingTemplate}
              onChange={(e) => {
                setTemplateName(e.target.value);
                if (saveTemplateError) setSaveTemplateError(null);
              }}
              placeholder={copy.templateName}
            />
            <Input
              value={templateDesc}
              disabled={savingTemplate}
              onChange={(e) => setTemplateDesc(e.target.value)}
              placeholder={copy.description}
            />
            {saveTemplateError && (
              <div
                role="alert"
                style={{
                  fontSize: 'var(--od-text-xs)',
                  color: 'var(--od-color-danger, #dc2626)',
                  lineHeight: 1.4,
                }}
              >
                {saveTemplateError}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--od-space-6)' }}>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={savingTemplate}
                onClick={() => {
                  setSaveTemplateOpen(false);
                  setSaveTemplateError(null);
                }}
              >
                {t.app.cancel}
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                className="otv-btn-primary"
                loading={savingTemplate}
                disabled={savingTemplate || !templateName.trim()}
                data-testid="save-template-submit"
                onClick={async () => {
                  const trimmedName = templateName.trim();
                  if (savingTemplateRef.current || !trimmedName) return;
                  const category = project.kind === 'comic-drama' ? 'comic-drama' : 'short-drama';
                  trackUiClick('canvas_header', 'save_template', {
                    option_value: category,
                    work_id: project.id,
                  });
                  savingTemplateRef.current = true;
                  setSavingTemplate(true);
                  setSaveTemplateError(null);
                  try {
                    const saved = await saveTemplate({
                      name: trimmedName,
                      description: templateDesc.trim() || undefined,
                      category,
                    });
                    if (saved) {
                      setSaveTemplateOpen(false);
                    } else {
                      setSaveTemplateError(isZh ? '保存模板失败，请重试' : 'Failed to save template. Please retry.');
                    }
                  } catch {
                    setSaveTemplateError(isZh ? '保存模板失败，请重试' : 'Failed to save template. Please retry.');
                  } finally {
                    savingTemplateRef.current = false;
                    setSavingTemplate(false);
                  }
                }}
              >
                {savingTemplate ? (isZh ? '保存中…' : 'Saving…') : t.app.save}
              </Button>
            </div>
          </PopoverContent>
        </Popover>

        <TvProjectCollabControls project={project} isZh={isZh} />

        {!hostChrome && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="otv-subbar-share-btn"
            onClick={() => {
              trackUiClick('canvas_header', 'open_export', {
                option_value: 'bundle',
                ...(activeProjectId ? { work_id: activeProjectId } : {}),
              });
              openModal('export', 'bundle');
            }}
            disabled={!exportEnabled}
            title={exportEnabled ? t.modals.exportTitle : exportHint}
            aria-label={t.modals.exportTitle}
            data-testid="share-bundle-btn"
          >
            {t.modals.exportTitle}
          </Button>
        )}

        <Button
          type="button"
          variant="primary"
          size={hostChrome ? 'xs' : 'sm'}
          className="otv-subbar-export-btn"
          onClick={() => {
            trackUiClick('canvas_header', 'open_export', {
              option_value: 'video',
              ...(activeProjectId ? { work_id: activeProjectId } : {}),
            });
            openModal('export', 'video');
          }}
          disabled={!exportEnabled}
          title={exportEnabled ? t.workspace.exportSettings : exportHint}
          aria-label={t.workspace.exportSettings}
          data-testid="export-settings-btn"
        >
          {hostChrome ? copy.export : t.workspace.exportSettings}
        </Button>

        <Dropdown
          open={moreMenuOpen}
          onOpenChange={(open) => {
            if (open) {
              trackUiClick('canvas_header', 'open_more_menu', { work_id: project.id });
              if (row2El) {
                setMoreMenuWidth(row2El.clientWidth);
              }
            }
            setMoreMenuOpen(open);
          }}
        >
          <DropdownTrigger
            render={
              <Button
                ref={moreBtnRef}
                type="button"
                variant="ghost"
                size="sm"
                className="otv-subbar-more-btn"
                title={t.workspace.moreActions}
                aria-label={t.workspace.moreActions}
                data-testid="canvas-subbar-more-btn"
                icon={<RiMoreLine size={15} aria-hidden="true" />}
              />
            }
          />
          <DropdownContent
            container={portalContainer}
            placement="bottom-end"
            positionerClassName="otv-od-positioner"
            className="otv-subbar-more-menu"
            data-testid="canvas-subbar-more-menu"
          >
            {showSyncInMore && (
              <>
                <div className="otv-subbar-more-status" title={project.rootDir}>
                  <Badge
                    dot
                    size="sm"
                    variant={syncState === 'synced' ? 'success' : syncState === 'syncing' ? 'warning' : 'danger'}
                  />
                  <span>{syncLabel}</span>
                </div>
                <DropdownSeparator />
              </>
            )}

            {showUndoRedoInMore && (
              <>
                <DropdownItem
                  icon={<RiArrowGoBackLine size={14} aria-hidden="true" />}
                  disabled={!canUndo}
                  data-testid="more-menu-undo"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    trackUiClick('canvas_header', 'undo', {
                      work_id: project.id,
                      trigger: 'more_menu',
                    });
                    undo();
                  }}
                >
                  {t.workspace.undo}
                </DropdownItem>
                <DropdownItem
                  icon={<RiArrowGoForwardLine size={14} aria-hidden="true" />}
                  disabled={!canRedo}
                  data-testid="more-menu-redo"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    trackUiClick('canvas_header', 'redo', {
                      work_id: project.id,
                      trigger: 'more_menu',
                    });
                    redo();
                  }}
                >
                  {t.workspace.redo}
                </DropdownItem>
                <DropdownSeparator />
              </>
            )}

            {showJobsInMore && (
              <DropdownItem
                icon={<RiListCheck3 size={14} aria-hidden="true" />}
                data-testid="more-menu-jobs"
                onClick={() => {
                  setMoreMenuOpen(false);
                  trackUiClick('canvas_header', 'open_jobs', {
                    work_id: project.id,
                    trigger: 'more_menu',
                  });
                  setOverflowAnchor('jobs');
                  setJobsMenuOpen(true);
                }}
              >
                {jobsTitle}
              </DropdownItem>
            )}
            <DropdownItem
              icon={<RiBookmark2Line size={14} aria-hidden="true" />}
              data-testid="more-menu-save-template"
              onClick={() => {
                setMoreMenuOpen(false);
                trackUiClick('canvas_header', 'open_save_template', {
                  work_id: project.id,
                  trigger: 'more_menu',
                });
                setTemplateName(copy.defaultTemplateName(project.name));
                setTemplateDesc(project.description ?? '');
                setSaveTemplateOpen(true);
              }}
            >
              {t.workspace.saveTemplate}
            </DropdownItem>
            {showShareInMore && (
              <DropdownItem
                icon={<RiShareLine size={14} aria-hidden="true" />}
                data-testid="more-menu-share"
                disabled={!exportEnabled}
                title={exportEnabled ? undefined : exportHint}
                onClick={() => {
                  setMoreMenuOpen(false);
                  trackUiClick('canvas_header', 'open_export', {
                    option_value: 'bundle',
                    trigger: 'more_menu',
                    work_id: project.id,
                  });
                  openModal('export', 'bundle');
                }}
              >
                {t.modals.exportTitle}
              </DropdownItem>
            )}
            {!isCloud() && <DropdownItem icon={<RiArchiveStackLine size={14} aria-hidden="true" />}
              data-testid="more-menu-models"
              onClick={() => {
                setMoreMenuOpen(false);
                trackUiClick('canvas_header', 'open_budget_models', {
                  work_id: project.id,
                  trigger: 'more_menu',
                });
                openModal('settings', 'models');
              }}
            >
              {t.settings.modelManager}
            </DropdownItem>}
          </DropdownContent>
        </Dropdown>
      </div>
      </div>

      {renameTarget && project.id === renameTarget.projectId && (
        <RenameCanvasDialog
          {...renameTarget}
          isZh={isZh}
          onClose={() => setRenameTarget(null)}
          returnFocus={switcherBtnRef}
        />
      )}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={cd.title}
        details={
          pendingDelete ? (
            <div
              className="otv-canvas-delete-summary"
              data-testid="delete-canvas-confirm-summary"
            >
              <div className="otv-canvas-delete-summary-head">
                <span className="otv-canvas-delete-name">{pendingDelete.name}</span>
                {pendingDelete.isActive && (
                  <span className="otv-canvas-switcher-active-pill">{cd.activeBadge}</span>
                )}
              </div>
              <div className="otv-canvas-delete-meta">
                <span>
                  {pendingDelete.nodeCount === 0
                    ? cd.emptyCanvasCount
                    : pendingDelete.nodeCount === 1
                      ? cd.nodeCountSingle
                      : cd.nodeCountPlural.replace('{count}', String(pendingDelete.nodeCount))}
                </span>
                {pendingDelete.hasDuplicateName && (
                  <>
                    <span className="otv-canvas-delete-meta-sep" aria-hidden="true">
                      ·
                    </span>
                    <span>
                      {cd.tabOrderLabel.replace('{n}', String(pendingDelete.positionIndex))}
                    </span>
                  </>
                )}
              </div>
              {pendingDelete.hasDuplicateName && (
                <p className="otv-canvas-delete-note">
                  {cd.duplicateHint.replace('{n}', String(pendingDelete.positionIndex))}
                </p>
              )}
              {pendingDelete.isActive && (
                <p className="otv-canvas-delete-note">{cd.switchActiveNotice}</p>
              )}
            </div>
          ) : null
        }
        description={
          pendingDelete
            ? pendingDelete.nodeCount === 0
              ? cd.impactEmpty
              : pendingDelete.nodeCount === 1
                ? cd.impactWithSingleNode
                : cd.impactWithNodes.replace('{count}', String(pendingDelete.nodeCount))
            : ''
        }
        error={deleteError}
        confirmLabel={deleteError ? cd.retryAction : cd.confirmAction}
        loadingLabel={cd.deleting}
        cancelLabel={t.app.cancel}
        closeLabel={t.app.close}
        confirmVariant="danger"
        loading={deletingCanvas}
        testId="delete-canvas-confirm-dialog"
        popupAttrs={pendingDelete ? { 'data-canvas-id': pendingDelete.canvasId } : undefined}
        finalFocusRef={switcherBtnRef}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={handleCancelDelete}
      />
    </div>
  );
}
