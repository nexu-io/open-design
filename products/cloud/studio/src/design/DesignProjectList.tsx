import { isCurrentPrivateView, readPrivateView, subscribePrivateView } from '../motion/privateSession';
import { isDeferredP2Error } from '../motion/p2Deferred';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Popover } from '@base-ui/react/popover';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../icons/RemixIcons';
import {
  designPreviewHref, designPreviewRenewAfterMs, findDesignScenario,
  type DesignEditorApp, type DesignProject, type DesignScenarioId,
} from '../../../shared/design-project';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { useI18n } from '../i18n/I18n';
import {
  computeGridColumns,
  DEFAULT_VIRTUALIZE_THRESHOLD,
  useVirtualContainerMetrics,
  useVirtualRows,
} from '../hooks/useVirtualGridRows';
import { designClient } from './designClient';
import { ScaledPreviewThumb } from './ScaledPreviewThumb';
import { newTrackingId } from '../motion/reporting';
import { trackV2ElementClicked, trackV2SearchFinished } from '../motion/trackingV2';
import { designScenarioToV2WorkType } from '../../../shared/cloud-tracking-bridge';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import {
  DesignProjectListToolbar,
  filterAndSortDesignProjects,
  mapDesignScenarioToV2FilterCategory,
  type DesignProjectSortKey,
  type DesignProjectSourceFilter,
} from './DesignProjectListToolbar';
import './design.css';
import { RiDeleteBinLine, RiDownload2Line, RiEditLine, RiFileCopyLine, RiMoreLine, RiTimeLine } from 'open-design-ui/icons';

const DESIGN_GRID_MIN_COL = 276;
const DESIGN_GRID_GAP = 16;
const MAX_DESIGN_THUMB_AUTH_REFRESH_RETRIES = 2;
const DESIGN_THUMB_AUTH_REFRESH_COOLDOWN_MS = 10_000;
/** A new expiry at least this long after the last attempt starts a fresh retry-burst budget. */
const DESIGN_THUMB_AUTH_RETRY_WINDOW_MS = 5 * 60_000;

type RenamingState = { id: string; draft: string; original: string } | null;

/**
 * Memoized grid subtree paired with `useDeferredValue` in `DesignProjectList` so urgent
 * keystrokes update the search input without re-running virtual row layout or card diffs.
 */
const DesignProjectGrid = memo(function DesignProjectGrid({
  filtered,
  totalCount,
  hasActiveFilters,
  compact,
  loading,
  trashed,
  renaming,
  openActionsId,
  actionsHandle,
  onOpen,
  onClearFilters,
  onRenameDraftChange,
  onCommitRename,
  onCancelRename,
  onRestore,
  onDelete,
  onThumbAuthExpired,
}: {
  filtered: DesignProject[];
  totalCount: number;
  hasActiveFilters: boolean;
  compact: boolean;
  loading: boolean;
  trashed: boolean;
  renaming: RenamingState;
  openActionsId: string | null;
  actionsHandle: ReturnType<typeof Popover.createHandle<DesignProject>>;
  onOpen: (projectId: string) => void;
  onClearFilters: () => void;
  onRenameDraftChange: (draft: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onRestore: (project: DesignProject) => void;
  onDelete: (project: DesignProject) => void;
  onThumbAuthExpired?: () => void;
}) {
  const { t } = useI18n();
  const shouldVirtualize = !compact && !loading && filtered.length > DEFAULT_VIRTUALIZE_THRESHOLD;
  const virtualMetrics = useVirtualContainerMetrics(shouldVirtualize);
  const columns = computeGridColumns(virtualMetrics.containerWidth, DESIGN_GRID_MIN_COL, DESIGN_GRID_GAP);
  const rowCount = Math.ceil(filtered.length / columns);

  const pinnedRowIndexes = useMemo(() => {
    const indexes: number[] = [];
    if (renaming?.id) {
      const idx = filtered.findIndex(p => p.id === renaming.id);
      if (idx >= 0) indexes.push(Math.floor(idx / columns));
    }
    if (openActionsId) {
      const idx = filtered.findIndex(p => p.id === openActionsId);
      if (idx >= 0) indexes.push(Math.floor(idx / columns));
    }
    return indexes;
  }, [filtered, renaming?.id, openActionsId, columns]);

  const estimateRowHeight = useCallback(() => {
    const width = virtualMetrics.containerWidth > 0 ? virtualMetrics.containerWidth : DESIGN_GRID_MIN_COL;
    const cardWidth = Math.max(DESIGN_GRID_MIN_COL, (width - (columns - 1) * DESIGN_GRID_GAP) / columns);
    return Math.round(cardWidth * (10 / 16) + 112);
  }, [virtualMetrics.containerWidth, columns]);

  const getRowKey = useCallback(
    (rowIndex: number) => filtered[rowIndex * columns]?.id ?? rowIndex,
    [filtered, columns],
  );

  const virtualRows = useVirtualRows({
    metrics: virtualMetrics,
    rowCount,
    estimateRowHeight,
    getRowKey,
    gap: DESIGN_GRID_GAP,
    overscan: 3,
    pinnedRowIndexes,
    measureKey: `${columns}|${trashed ? 1 : 0}`,
  });

  const renderProjectCard = (project: DesignProject) => {
    const scen = findDesignScenario(project.scenario);
    const isEditingTitle = renaming?.id === project.id;
    return (
      <article key={project.id} className="om-design-card">
        <ScaledPreviewThumb
          src={designPreviewHref(project, project.entry)}
          title={project.title}
          badge={scen ? t(scen.label) : project.scenario}
          onAuthExpired={onThumbAuthExpired}
        />
        <div className="om-design-card-body">
          {isEditingTitle ? (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <Input
                size="default"
                className="om-design-input min-w-0 flex-1"
                inputClassName="px-0"
                style={{ minWidth: 0 }}
                aria-label={t('Project title')}
                autoFocus
                value={renaming.draft}
                onChange={e => onRenameDraftChange(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') onCommitRename();
                  if (e.key === 'Escape') onCancelRename();
                }}
              />
              <Button type="button" size="xs" variant="primary" onClick={onCommitRename}>{t('Save')}</Button>
            </div>
          ) : (
            <strong className="om-design-card-title">{project.title}</strong>
          )}
          <span className="om-design-muted">{project.versionLabel ?? 'v1'} · {new Date(project.updatedAt).toLocaleDateString()}</span>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 'auto' }}>
            {trashed ? (
              <>
                <Button type="button" size="xs" variant="secondary" onClick={() => onRestore(project)}>{t('Restore')}</Button>
                <Button type="button" size="xs" variant="danger" onClick={() => onDelete(project)}>{t('Delete')}</Button>
              </>
            ) : (
              <>
                <Button type="button" size="xs" variant="primary" onClick={() => onOpen(project.id)}>{t('Open')}</Button>
                <Popover.Trigger
                  handle={actionsHandle}
                  payload={project}
                  render={
                    <Button variant="ghost" size="xs"
                      aria-label={t('Project actions')}
                      data-project-id={project.id}
                      icon={<RiMoreLine size={16} />}
                    />
                  }
                />
              </>
            )}
          </div>
        </div>
      </article>
    );
  };

  if (loading) {
    return <div className="om-design-muted">{t('Loading design projects…')}</div>;
  }
  if (filtered.length === 0) {
    const filteredOut = !trashed && totalCount > 0 && hasActiveFilters;
    return (
      <div className="om-design-item-card om-design-empty-state">
        <p className="om-design-muted" style={{ margin: 0 }}>
          {filteredOut
            ? t('No design projects match your current search or filters.')
            : trashed
              ? t('Trash is empty.')
              : t('No design projects yet. Create one, import an Open Design ZIP, or send a brief to your MCP Agent.')}
        </p>
        {filteredOut && (
          <Button type="button" size="sm" variant="secondary" icon={<RemixIcon name="close-line" size={14} />} onClick={onClearFilters}>
            {t('Clear filters')}
          </Button>
        )}
      </div>
    );
  }
  if (virtualRows.virtualized) {
    return (
      <div
        ref={virtualMetrics.containerRef}
        className="om-design-grid-virtual"
        style={{ height: virtualRows.totalSize }}
      >
        {virtualRows.virtualItems.map(virtualRow => {
          const startIdx = virtualRow.index * columns;
          const rowProjects = filtered.slice(startIdx, startIdx + columns);
          return (
            <div
              key={virtualRow.key}
              ref={virtualRows.measureElement}
              data-index={virtualRow.index}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                display: 'grid',
                gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                columnGap: DESIGN_GRID_GAP,
                transform: `translateY(${virtualRow.start - virtualRows.scrollMargin}px)`,
              }}
            >
              {rowProjects.map(renderProjectCard)}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div ref={virtualMetrics.containerRef} className="om-design-grid">
      {!virtualRows.pending && filtered.map(renderProjectCard)}
    </div>
  );
});

export function DesignProjectList(props: Parameters<typeof ProjectList>[0]) {
  const { revision, guest, owner } = useSyncExternalStore(subscribePrivateView, readPrivateView);
  // The list response itself can establish the first owner. Keep its original mount.
  const [firstOwner, setFirstOwner] = useState(owner);
  if (firstOwner == null && owner != null) setFirstOwner(owner);
  return guest ? null : <ProjectList key={owner === firstOwner ? revision : `${revision}:${owner}`} {...props} />;
}

function ProjectList({
  scenario,
  compact = false,
  onOpen,
  onCreate,
}: {
  scenario?: DesignScenarioId;
  compact?: boolean;
  onOpen: (projectId: string) => void;
  onCreate?: (projectId: string) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const showToast = toast.showToast;
  const reportError = useCallback((error: unknown, fallback: string) => {
    if (error instanceof Error && error.name === 'AbortError') return;
    showToast(error instanceof Error ? error.message : fallback, 'error', 'feedback');
  }, [showToast]);
  const [projects, setProjects] = useState<DesignProject[]>([]);
  const [editors, setEditors] = useState<DesignEditorApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [deferred, setDeferred] = useState(false);
  const [query, setQuery] = useState('');
  const [filterScenario, setFilterScenario] = useState<string>(scenario ?? 'all');
  const [filterSource, setFilterSource] = useState<DesignProjectSourceFilter>('all');
  const [sortBy, setSortBy] = useState<DesignProjectSortKey>('updated_desc');
  const [sortExplicit, setSortExplicit] = useState(false);
  const [trashed, setTrashed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; original: string; draft: string } | null>(null);
  const [confirmProjectAction, setConfirmProjectAction] = useState<{ kind: 'trash' | 'delete'; project: DesignProject } | null>(null);
  const [confirmingProjectAction, setConfirmingProjectAction] = useState(false);
  const [openActionsId, setOpenActionsId] = useState<string | null>(null);
  const actionsHandle = useMemo(() => Popover.createHandle<DesignProject>(), []);

  // Only the newest request's answer is shown, so a slower earlier one (a background refresh, or the list before a
  // filter changed) never replaces it. A user-started load is never skipped; a background refresh waits for it.
  const loadSeq = useRef(0);
  const userLoads = useRef(0);
  // When the shown list arrived, on the viewer's own clock.
  const loadedAt = useRef(0);
  // `silent` refreshes the list in the background (new preview tokens) without a loading state or an error notice.
  const load = useCallback(async (silent = false) => {
    if (silent && userLoads.current > 0) return;
    const request = ++loadSeq.current;
    if (!silent) {
      userLoads.current += 1;
      setLoading(true);
    }
    try {
      const res = await designClient.listProjects({ scenario, trashed });
      if (request !== loadSeq.current) return;
      setDeferred(false);
      if (Array.isArray(res?.projects)) {
        setProjects(res.projects);
        loadedAt.current = Date.now();
      }
    } catch (err) {
      if (request !== loadSeq.current) return;
      if (isDeferredP2Error(err)) {
        setDeferred(true);
        setProjects([]);
      } else if (!silent) {
        reportError(err, t('Could not load design projects'));
      }
    } finally {
      if (!silent) {
        userLoads.current -= 1;
        if (userLoads.current === 0) setLoading(false);
      }
    }
  }, [scenario, trashed, reportError, t]);

  const thumbAuthRefreshRef = useRef({ count: 0, lastAt: 0 });
  useEffect(() => {
    thumbAuthRefreshRef.current = { count: 0, lastAt: 0 };
  }, [scenario, trashed]);

  useEffect(() => { void load(); }, [load]);
  // Cloud thumbnails load from signed preview addresses that end after an hour; reload the list for new ones shortly
  // before they end, so a thumbnail that mounts later (scrolling a virtualized grid, returning to the tab) still loads.
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  useVisibilityPolling(
    async () => {
      const renewAfter = Math.min(...projectsRef.current.map(project => designPreviewRenewAfterMs(project.previewBase) ?? Infinity));
      if (Number.isFinite(renewAfter) && Date.now() - loadedAt.current >= renewAfter) {
        // A scheduled proactive renewal starts a new cycle, clearing any earlier auth-refresh burst count.
        thumbAuthRefreshRef.current = { count: 0, lastAt: Date.now() };
        await load(true);
      }
    },
    { enabled: !deferred && projects.some(project => project.previewBase), intervalMs: 60_000, immediate: true },
  );
  const handleThumbAuthExpired = useCallback(() => {
    const now = Date.now();
    const current = thumbAuthRefreshRef.current;
    if (current.count > 0 && now - current.lastAt >= DESIGN_THUMB_AUTH_RETRY_WINDOW_MS) {
      // The previous token stayed healthy long enough to be a new expiry cycle, not a tight failure burst.
      thumbAuthRefreshRef.current = { count: 0, lastAt: 0 };
    }
    const state = thumbAuthRefreshRef.current;
    if (state.count >= MAX_DESIGN_THUMB_AUTH_REFRESH_RETRIES) return;
    if (now - state.lastAt < DESIGN_THUMB_AUTH_REFRESH_COOLDOWN_MS) return;
    thumbAuthRefreshRef.current = { count: state.count + 1, lastAt: now };
    void load(true);
  }, [load]);

  useEffect(() => {
    designClient.detectEditors().then(res => { if (Array.isArray(res?.editors)) setEditors(res.editors.filter(e => e.available)); }).catch(() => {});
  }, []);

  const handleCreate = async (scen: DesignScenarioId) => {
    const start = readPrivateView();
    try {
      const { project } = await designClient.createProject({ scenario: scen });
      if (!isCurrentPrivateView(start)) return;
      if (onCreate) onCreate(project.id); else onOpen(project.id);
    } catch (err) {
      if (isDeferredP2Error(err)) {
        setDeferred(true);
        showToast(t('Design Studio is coming in Phase 2.'), 'info', 'feedback');
      } else {
        reportError(err, t('Could not create project'));
      }
    }
  };

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const start = readPrivateView();
    setImporting(true);
    try {
      const res = await designClient.importZipFile(file);
      showToast(t('Imported {count} design project(s)', { count: res.projects.length }), 'info', 'feedback');
      await load();
      if (isCurrentPrivateView(start) && res.projects[0]) onOpen(res.projects[0].id);
    } catch (err) {
      if (isDeferredP2Error(err)) {
        setDeferred(true);
        showToast(t('Design Studio is coming in Phase 2.'), 'info', 'feedback');
      } else {
        reportError(err, t('Could not import ZIP'));
      }
    } finally {
      setImporting(false);
    }
  };

  const commitRename = useCallback(async () => {
    if (!renaming) return;
    const next = renaming.draft.trim();
    const target = renaming;
    setRenaming(null);
    if (!next || next === target.original) return;
    try {
      await designClient.renameProject(target.id, next, target.original);
      showToast(t('Project renamed'), 'info', 'feedback');
      await load();
    } catch (err) {
      reportError(err, t('Could not rename project'));
    }
  }, [renaming, reportError, showToast, t, load]);

  const handleRenameDraftChange = useCallback((draft: string) => {
    setRenaming(current => (current ? { ...current, draft } : current));
  }, []);

  const handleCancelRename = useCallback(() => {
    setRenaming(null);
  }, []);

  const handleCommitRename = useCallback(() => {
    void commitRename();
  }, [commitRename]);

  const handleDuplicate = async (project: DesignProject) => {
    try {
      await designClient.duplicateProject(project.id);
      showToast(t('Project duplicated'), 'info', 'feedback');
      await load();
    } catch (err) {
      reportError(err, t('Could not duplicate project'));
    }
  };

  const handleTrash = async (project: DesignProject) => {
    try {
      await designClient.trashProject(project.id);
      showToast(t('Moved to Trash'), 'info', 'feedback');
      await load();
    } catch (err) {
      reportError(err, t('Could not trash project'));
    }
  };

  const handleRestore = useCallback((project: DesignProject) => {
    void (async () => {
      try {
        await designClient.restoreProject(project.id);
        showToast(t('Project restored'), 'info', 'feedback');
        await load();
      } catch (err) {
        reportError(err, t('Could not restore project'));
      }
    })();
  }, [reportError, showToast, t, load]);

  const handleDelete = useCallback((project: DesignProject) => {
    setConfirmProjectAction({ kind: 'delete', project });
  }, []);

  const executeConfirmedProjectAction = async () => {
    if (!confirmProjectAction) return;
    const { kind, project } = confirmProjectAction;
    setConfirmingProjectAction(true);
    try {
      if (kind === 'trash') {
        await handleTrash(project);
      } else {
        await designClient.deleteProject(project.id);
        showToast(t('Project permanently deleted'), 'info', 'feedback');
        await load();
      }
      setConfirmProjectAction(null);
    } catch (err) {
      reportError(err, t('Could not delete project'));
    } finally {
      setConfirmingProjectAction(false);
    }
  };

  const handleExport = async (project: DesignProject, format: 'zip' | 'open-design') => {
    const workId = sanitizeV2EntityId(project.id);
    trackV2ElementClicked(
      {
        page: 'studio',
        scene: 'design',
        area: 'design_studio',
        element: 'export',
        option_value: sanitizeSnakeEnum(format),
        ...(workId ? { work_id: workId } : {}),
      },
      { studio: 'design', workType: designScenarioToV2WorkType(project.scenario) },
    );
    try {
      const filename = await designClient.downloadExport(project.id, { format });
      showToast(t('Exported {filename}', { filename }), 'info', 'feedback');
    } catch (err) {
      reportError(err, t('Export failed'));
    }
  };

  const handleOpenIn = async (project: DesignProject, editor: DesignEditorApp) => {
    try {
      await designClient.openIn(project.id, editor.id);
      showToast(t('Opened in {app}', { app: editor.label }), 'info', 'feedback');
    } catch (err) {
      reportError(err, t('Could not open editor'));
    }
  };

  const deferredQuery = useDeferredValue(query);
  const deferredScenario = useDeferredValue(filterScenario);
  const deferredSource = useDeferredValue(filterSource);

  const labelForScenario = useCallback(
    (scenarioId: DesignScenarioId) => {
      const def = findDesignScenario(scenarioId);
      return def ? t(def.label) : scenarioId;
    },
    [t],
  );

  const filtered = useMemo(() => filterAndSortDesignProjects(projects, {
    query: deferredQuery,
    scenario,
    filterScenario: deferredScenario,
    filterSource: deferredSource,
    sortBy,
    sortExplicit,
    compact,
    labelForScenario,
  }), [projects, deferredQuery, deferredScenario, deferredSource, scenario, sortBy, sortExplicit, compact, labelForScenario]);

  const hasActiveFilters = Boolean(
    query.trim()
    || (!scenario && filterScenario !== 'all')
    || filterSource !== 'all'
    || sortBy !== 'updated_desc',
  );

  const handleSelectScenario = (nextScenario: string) => {
    setFilterScenario(nextScenario);
    trackV2ElementClicked(
      { page: 'studio', scene: 'design', area: 'design_studio', element: 'filter', option_value: sanitizeSnakeEnum(nextScenario) },
      { studio: 'design' },
    );
  };

  const handleSelectSource = (nextSource: DesignProjectSourceFilter) => {
    setFilterSource(nextSource);
    trackV2ElementClicked(
      { page: 'studio', scene: 'design', area: 'design_studio', element: 'filter', option_value: sanitizeSnakeEnum(`source_${nextSource}`) },
      { studio: 'design' },
    );
  };

  const handleSelectSort = (nextSort: DesignProjectSortKey) => {
    setSortBy(nextSort);
    setSortExplicit(true);
    trackV2ElementClicked(
      { page: 'studio', scene: 'design', area: 'design_studio', element: 'sort', option_value: sanitizeSnakeEnum(nextSort) },
      { studio: 'design' },
    );
  };

  const handleClearFilters = useCallback(() => {
    setQuery('');
    if (!scenario) setFilterScenario('all');
    setFilterSource('all');
    setSortBy('updated_desc');
    setSortExplicit(false);
    trackV2ElementClicked(
      { page: 'studio', scene: 'design', area: 'design_studio', element: 'filter_clear' },
      { studio: 'design' },
    );
  }, [scenario]);

  const lastTrackedSearchRef = useRef('');
  useEffect(() => {
    const trimmed = query.trim();
    if (compact || loading || !trimmed) {
      if (!trimmed) lastTrackedSearchRef.current = '';
      return;
    }
    const activeScenario = scenario ?? filterScenario;
    const signature = `${trimmed}|${activeScenario}|${filterSource}|${filtered.length}`;
    if (signature === lastTrackedSearchRef.current) return;
    const timer = window.setTimeout(() => {
      lastTrackedSearchRef.current = signature;
      trackV2SearchFinished(
        {
          search_id: newTrackingId(),
          search_scope: 'work',
          query_text: trimmed,
          result_count: filtered.length,
          duration_ms: 0,
          filter_category: mapDesignScenarioToV2FilterCategory(activeScenario),
        },
        { studio: 'design' },
      );
    }, 400);
    return () => window.clearTimeout(timer);
  }, [compact, loading, query, scenario, filterScenario, filterSource, filtered.length]);

  useEffect(() => {
    if (trashed && openActionsId) {
      actionsHandle.close();
      setOpenActionsId(null);
    }
  }, [trashed, openActionsId, actionsHandle]);

  useEffect(() => {
    if (openActionsId && !filtered.some(p => p.id === openActionsId)) {
      actionsHandle.close();
      setOpenActionsId(null);
    }
  }, [filtered, openActionsId, actionsHandle]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {!compact && (
        <DesignProjectListToolbar
          scenario={scenario}
          query={query}
          filterScenario={filterScenario}
          filterSource={filterSource}
          sortBy={sortBy}
          hasActiveFilters={hasActiveFilters}
          shownCount={filtered.length}
          totalCount={projects.length}
          trashed={trashed}
          deferred={deferred}
          importing={importing}
          onQueryChange={setQuery}
          onSelectScenario={handleSelectScenario}
          onSelectSource={handleSelectSource}
          onSelectSort={handleSelectSort}
          onClearFilters={handleClearFilters}
          onToggleTrashed={() => setTrashed(v => !v)}
          onImportFile={handleImportFile}
          onCreateScenario={scen => void handleCreate(scen)}
        />
      )}

      {deferred ? (
        <div className="om-design-item-card" role="status" data-deferred-p2="true" style={{ padding: 28, alignItems: 'center', textAlign: 'center', gap: 10 }}>
          <RiTimeLine size={24} />
          <strong>{t('Design Studio is coming in Phase 2')}</strong>
          <p className="om-design-muted" style={{ margin: 0, maxWidth: 460 }}>
            {t('Cloud HTML Design Studio projects, version snapshots, and annotations are scheduled for Phase 2. Video editing, templates, media generation, and Streamable HTTP MCP are available now.')}
          </p>
        </div>
      ) : <DesignProjectGrid
        filtered={filtered}
        totalCount={projects.length}
        hasActiveFilters={hasActiveFilters}
        compact={compact}
        loading={loading}
        trashed={trashed}
        renaming={renaming}
        openActionsId={openActionsId}
        actionsHandle={actionsHandle}
        onOpen={onOpen}
        onClearFilters={handleClearFilters}
        onRenameDraftChange={handleRenameDraftChange}
        onCommitRename={handleCommitRename}
        onCancelRename={handleCancelRename}
        onRestore={handleRestore}
        onDelete={handleDelete}
        onThumbAuthExpired={handleThumbAuthExpired}
      />}
      <Popover.Root
        handle={actionsHandle}
        modal={false}
        onOpenChange={(nextOpen, details) => {
          if (!nextOpen) {
            setOpenActionsId(null);
            return;
          }
          setOpenActionsId(details.trigger?.getAttribute('data-project-id') ?? null);
        }}
      >
        {({ payload: project }) => (
          <Popover.Portal>
            <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-150">
              <Popover.Popup className="om-design-popover" style={{ minWidth: 210 }}>
                {!trashed && project && (
                  <>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      style={{ justifyContent: 'flex-start' }}
                      icon={<RiEditLine size={14} />}
                      onClick={() => {
                        actionsHandle.close();
                        setRenaming({ id: project.id, original: project.title, draft: project.title });
                      }}
                    >
                      {t('Rename')}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      style={{ justifyContent: 'flex-start' }}
                      icon={<RiFileCopyLine size={14} />}
                      onClick={() => {
                        actionsHandle.close();
                        void handleDuplicate(project);
                      }}
                    >
                      {t('Duplicate')}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      style={{ justifyContent: 'flex-start' }}
                      icon={<RiDownload2Line size={14} />}
                      onClick={() => {
                        actionsHandle.close();
                        void handleExport(project, 'open-design');
                      }}
                    >
                      {t('Export for Open Design')}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      style={{ justifyContent: 'flex-start' }}
                      icon={<RiDownload2Line size={14} />}
                      onClick={() => {
                        actionsHandle.close();
                        void handleExport(project, 'zip');
                      }}
                    >
                      {t('Export ZIP')}
                    </Button>
                    {editors.slice(0, 3).map(ed => (
                      <Button
                        key={ed.id}
                        type="button"
                        size="xs"
                        variant="ghost"
                        style={{ justifyContent: 'flex-start' }}
                        icon={<RemixIcon name={ed.icon} size={14} />}
                        onClick={() => {
                          actionsHandle.close();
                          void handleOpenIn(project, ed);
                        }}
                      >
                        {t('Open in')} {ed.label}
                      </Button>
                    ))}
                    <Button
                      type="button"
                      size="xs"
                      variant="danger"
                      style={{ justifyContent: 'flex-start' }}
                      icon={<RiDeleteBinLine size={14} />}
                      onClick={() => {
                        actionsHandle.close();
                        setConfirmProjectAction({ kind: 'trash', project });
                      }}
                    >
                      {t('Move to Trash')}
                    </Button>
                  </>
                )}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        )}
      </Popover.Root>
      {confirmProjectAction && (
        <Modal
          open
          size="sm"
          title={confirmProjectAction.kind === 'trash' ? t('Move to Trash') : t('Delete project')}
          confirmVariant="danger"
          confirmLoading={confirmingProjectAction}
          labels={{
            cancel: t('Cancel'),
            confirm: confirmProjectAction.kind === 'trash' ? t('Move to Trash') : t('Delete'),
            close: t('Close'),
          }}
          onOpenChange={open => { if (!open && !confirmingProjectAction) setConfirmProjectAction(null); }}
          onConfirm={async () => {
            await executeConfirmedProjectAction();
            return false;
          }}
        >
          <p className="m-0 text-text-muted">
            {confirmProjectAction.kind === 'trash'
              ? t('Move "{title}" to trash?', { title: confirmProjectAction.project.title })
              : t('Delete "{title}"? This cannot be undone.', { title: confirmProjectAction.project.title })}
          </p>
        </Modal>
      )}
      <StudioToastViewport {...toast} />
    </div>
  );
}
