import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { apiPath } from '../../../shared/public-base';
import { Button } from 'open-design-ui/button';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { designPreviewHref, designPreviewRenewAfterMs } from '../../../shared/design-project';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import { designClient } from '../design/designClient';
import { ScaledPreviewThumb } from '../design/ScaledPreviewThumb';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { useI18n, type Translate } from '../i18n/I18n';
import { Skeleton } from '../components/ui/Skeleton';
import { isKnownCloudGuest, useCloudDisklessMode } from '../utils/cloudRuntime';
import { initializeWorkspaceHistory, workspaceHistoryIndex, writeWorkspaceHistory } from '../utils/workspaceHistory';
import type { AssetDesignProject } from './assetDesignTrash';
import { motionStudioEntry, resolveStudioEntryPatch } from './studioEntryRouting';
import { navigateToStudioEntry, TvProjectsEmptyState } from './studioAssetsEmptyState';
import { workspacePageHref } from './workspacePageRouting';
import { projectHref } from './workspaceRouting';
import { getPrivateSwrIdentity, subscribePrivateCacheInvalidation } from './swrCache';
import { motionApi, type ProjectCatalog, type SavedProject } from './useWorkspace';
import {
  buildProjectMenuCallbacks,
  ProjectCardCaption,
  ProjectCardMoreMenu,
  ProjectCoverVisibilityBadge,
  ProjectCreatorMeta,
  ProjectListRowShell,
  ProjectSelectableTileShell,
  type ProjectCardActionHandlers,
  type ProjectOwnerFallback,
} from './ProjectCardPrimitives';
import './assets.css';
import './studioProjects.css';
import { RiArrowRightSLine, RiClapperboardLine, RiFilmLine, RiLayout2Line } from 'open-design-ui/icons';

export type StudioProjectSelection = {
  active: boolean;
  isSelected: (id: string) => boolean;
  onToggle: (id: string) => void;
  onQuickToggle?: (id: string) => void;
};

export type StudioProjectCardActions<T> = ProjectCardActionHandlers<T>;

export type TvProjectSummary = {
  id: string;
  title: string;
  name?: string;
  visibility?: 'private' | 'team';
  ownerMemberId?: string;
  ownerName?: string | null;
  ownerAvatarUrl?: string | null;
  isOwner?: boolean;
  createdAt?: string | number;
  activeCanvasId?: string | null;
  aspectRatio?: string | null;
  kind?: string | null;
};

export type MyTvProjects = { projects: TvProjectSummary[] | null; error: boolean; retry: () => void; refresh: () => void };

export type AssetLibraryViewMode = 'grid' | 'list';
export type AssetVisibilityFilter = 'all' | 'private' | 'team';
export type AssetCardSize = 'sm' | 'md' | 'lg';

export type AssetTypeFilter =
  | 'all'
  | 'prototype'
  | 'deck'
  | 'document'
  | 'website'
  | 'artifact'
  | 'webgl'
  | 'design-system'
  | 'motion'
  | 'game'
  | 'image'
  | 'video'
  | 'audio';

export const DESIGN_SCENARIO_FILTERS: ReadonlyArray<{
  value: Exclude<AssetTypeFilter, 'all' | 'motion' | 'game' | 'image' | 'video' | 'audio'>;
  scenario: string;
  labelKey: string;
}> = [
  { value: 'prototype', scenario: 'prototype', labelKey: 'Prototype' },
  { value: 'deck', scenario: 'deck', labelKey: 'Slide deck' },
  { value: 'document', scenario: 'document', labelKey: 'Document' },
  { value: 'website', scenario: 'web-clone', labelKey: 'Website clone' },
  { value: 'artifact', scenario: 'live-artifact', labelKey: 'Live artifact' },
  { value: 'webgl', scenario: 'webgl', labelKey: 'WebGL' },
  { value: 'design-system', scenario: 'design-system', labelKey: 'Design system' },
];

export function designScenarioLabel(scenario: string | undefined, t: Translate): string {
  const match = DESIGN_SCENARIO_FILTERS.find(item => item.scenario === scenario || item.value === scenario);
  if (match) return t(match.labelKey);
  if (scenario === 'mobile') return t('Mobile App');
  if (scenario === 'image') return t('Image design');
  if (scenario === 'dashboard') return t('Dashboard');
  return t('Design', undefined, 'asset library');
}

export function formatRelativeTime(timestamp: number | string | undefined, t: Translate): string {
  if (timestamp == null) return '';
  const ms = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp);
  // Ignore non-wall-clock / sentinel timestamps before 2000-01-01.
  if (!Number.isFinite(ms) || ms < 946684800000) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return t('Just now');
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t('{count}m ago', { count: diffMin });
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return t('{count}h ago', { count: diffHour });
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return t('{count}d ago', { count: diffDay });
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return t('{count}mo ago', { count: diffMonth });
  const diffYear = Math.floor(diffDay / 365);
  return t('{count}y ago', { count: diffYear });
}

export function designProjectUrl(id: string): string {
  return new URL(workspacePageHref(location.href, { designScene: 'projects', designProject: id, assets: false }), location.href).href;
}

export function motionProjectUrl(id: string): string {
  return new URL(projectHref(id), location.href).href;
}

function openDesignProject(id: string) {
  const target = new URL(designProjectUrl(id), location.href);
  initializeWorkspaceHistory();
  const index = workspaceHistoryIndex();
  writeWorkspaceHistory(target, false, { page: index === null ? null : { href: location.href, index }, settings: null });
}

function navigateToMotionProject(id: string) {
  const target = new URL(motionProjectUrl(id), location.href);
  initializeWorkspaceHistory();
  const index = workspaceHistoryIndex();
  writeWorkspaceHistory(target, false, { page: index === null ? null : { href: location.href, index }, settings: null });
}

export type MyDesignProjects = { projects: AssetDesignProject[] | null; error: boolean; retry: () => void; refresh: () => void };

function openTvProject(project: Pick<TvProjectSummary, 'id' | 'activeCanvasId'>) {
  const path = project.activeCanvasId
    ? `/studios/tv/projects/${encodeURIComponent(project.id)}/canvas/${encodeURIComponent(project.activeCanvasId)}`
    : `/studios/tv/projects/${encodeURIComponent(project.id)}`;
  const target = new URL(path, location.href);
  initializeWorkspaceHistory();
  const index = workspaceHistoryIndex();
  writeWorkspaceHistory(target, false, { page: index === null ? null : { href: location.href, index }, settings: null });
}

export function useWorkspaceScopeVersion(workspaceKey: string): number {
  const [scope, setScope] = useState(() => ({
    key: workspaceKey,
    hydrated: workspaceKey !== '',
    version: 0,
  }));
  let activeVersion = scope.version;
  if (scope.key !== workspaceKey) {
    const isInitialHydration = !scope.hydrated && scope.key === '' && workspaceKey !== '';
    const nextVersion = isInitialHydration ? scope.version : scope.version + 1;
    activeVersion = nextVersion;
    setScope({
      key: workspaceKey,
      hydrated: scope.hydrated || workspaceKey !== '',
      version: nextVersion,
    });
  }
  return activeVersion;
}

function useCloudProjectList<T>(
  active: boolean,
  load: () => Promise<T[]>,
  workspaceKey = '',
): { projects: T[] | null; error: boolean; retry: () => void; refresh: () => void } {
  const scopeVersion = useWorkspaceScopeVersion(workspaceKey);
  const [state, setState] = useState<{ scopeVersion: number; projects: T[] | null; error: boolean }>({
    scopeVersion,
    projects: null,
    error: false,
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => subscribePrivateCacheInvalidation(() => {
    setState(current => ({ scopeVersion: current.scopeVersion, projects: null, error: false }));
    // Mirror useWorkspace.ts: a scope clear can be triggered by a 401 on this very read.
    // Only re-arm the fetch when an authenticated private scope still exists; otherwise a
    // denied non-diskless read would loop forever on 401.
    if (getPrivateSwrIdentity()) setAttempt(v => v + 1);
  }), []);
  useEffect(() => {
    setState(current => (
      current.scopeVersion === scopeVersion
        ? current
        : { scopeVersion, projects: null, error: false }
    ));
  }, [scopeVersion]);
  useEffect(() => {
    if (!active) return;
    if (isKnownCloudGuest()) {
      setState({ scopeVersion, projects: [], error: false });
      return;
    }
    let cancelled = false;
    void load()
      .then(list => {
        if (cancelled) return;
        setState({ scopeVersion, projects: list, error: false });
      })
      .catch(err => {
        if (cancelled) return;
        const status = err && typeof err === 'object' && 'status' in err ? (err as { status?: number }).status : undefined;
        if (status === 401) {
          setState({ scopeVersion, projects: [], error: false });
          return;
        }
        setState(current => ({
          scopeVersion,
          projects: current.scopeVersion === scopeVersion ? current.projects : null,
          error: true,
        }));
      });
    return () => { cancelled = true; };
  }, [active, attempt, load, scopeVersion]);
  const currentScopeMatch = state.scopeVersion === scopeVersion;
  const triggerReload = useCallback(() => {
    setState(current => ({ ...current, error: false }));
    setAttempt(v => v + 1);
  }, []);
  return {
    projects: currentScopeMatch ? state.projects : null,
    error: currentScopeMatch ? state.error : false,
    retry: triggerReload,
    refresh: triggerReload,
  };
}

const MAX_DESIGN_THUMB_AUTH_REFRESH_RETRIES = 2;
const DESIGN_THUMB_AUTH_REFRESH_COOLDOWN_MS = 10_000;
/** A new expiry at least this long after the last attempt starts a fresh retry-burst budget. */
const DESIGN_THUMB_AUTH_RETRY_WINDOW_MS = 5 * 60_000;

function useBoundedThumbAuthRefresh(refresh: () => void, resetKey?: unknown): () => void {
  const stateRef = useRef({ count: 0, lastAt: 0 });
  useEffect(() => {
    stateRef.current = { count: 0, lastAt: 0 };
  }, [resetKey]);
  return useCallback(() => {
    const now = Date.now();
    const current = stateRef.current;
    if (current.count > 0 && now - current.lastAt >= DESIGN_THUMB_AUTH_RETRY_WINDOW_MS) {
      // The previous token stayed healthy long enough to be a new expiry cycle, not a tight failure burst.
      stateRef.current = { count: 0, lastAt: 0 };
    }
    const state = stateRef.current;
    if (state.count >= MAX_DESIGN_THUMB_AUTH_REFRESH_RETRIES) return;
    if (now - state.lastAt < DESIGN_THUMB_AUTH_REFRESH_COOLDOWN_MS) return;
    stateRef.current = { count: state.count + 1, lastAt: now };
    refresh();
  }, [refresh]);
}

const loadMyDesignProjects = (): Promise<AssetDesignProject[]> =>
  designClient.listProjects().then(res => (Array.isArray(res.projects) ? res.projects : []));

export function useMyDesignProjects(active: boolean, workspaceKey = '', load = loadMyDesignProjects): MyDesignProjects {
  const result = useCloudProjectList(active, load, workspaceKey);
  const loadedAtRef = useRef(0);
  const projectsRef = useRef(result.projects);
  if (projectsRef.current !== result.projects) {
    projectsRef.current = result.projects;
    if (result.projects) loadedAtRef.current = Date.now();
  }
  const hasSignedPreview = Boolean(result.projects?.some(project => project.previewBase));
  useVisibilityPolling(
    () => {
      const list = projectsRef.current;
      if (!list?.length) return;
      const renewAfter = Math.min(...list.map(project => designPreviewRenewAfterMs(project.previewBase) ?? Infinity));
      if (Number.isFinite(renewAfter) && Date.now() - loadedAtRef.current >= renewAfter) {
        result.refresh();
      }
    },
    { enabled: active && hasSignedPreview, intervalMs: 60_000, immediate: true, resetKey: workspaceKey },
  );
  return result;
}

export type MyMotionProjects = { projects: SavedProject[] | null; error: boolean; retry: () => void; refresh: () => void };

const loadMyMotionProjects = () =>
  motionApi<ProjectCatalog>('/projects', { suppressAuthRecovery: true })
    .then(data => (Array.isArray(data?.projects) ? data.projects : []).filter(item => !item.trashedAt));

export function useMyMotionProjects(active: boolean, workspaceKey = ''): MyMotionProjects {
  return useCloudProjectList(active, loadMyMotionProjects, workspaceKey);
}

async function fetchMyTvProjects(tvWorkspaceId?: string): Promise<TvProjectSummary[]> {
  if (!tvWorkspaceId) return [];
  const headers = { 'x-od-workspace-id': tvWorkspaceId };
  const res = await fetch(apiPath('/api/opentv/projects'), { credentials: 'include', headers });
  if (res.status === 401) {
    throw Object.assign(new Error('Unauthorized'), { status: 401 });
  }
  if (res.status === 404 || res.status === 501) {
    return [];
  }
  if (!res.ok) {
    throw Object.assign(new Error(`Failed to load TV projects (${res.status})`), { status: res.status });
  }
  const payload = (await res.json().catch(() => null)) as { projects?: unknown } | null;
  if (!Array.isArray(payload?.projects)) return [];
  return payload.projects.filter((item): item is TvProjectSummary =>
    Boolean(item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string'),
  ).map(item => ({
    ...item,
    title: typeof item.title === 'string' && item.title.trim()
      ? item.title
      : typeof item.name === 'string' && item.name.trim()
        ? item.name
        : 'Untitled Short Drama Project',
  }));
}

export function useMyTvProjects(active: boolean, workspaceKey = '', tvWorkspaceId?: string): MyTvProjects {
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const load = useCallback(() => fetchMyTvProjects(tvWorkspaceId), [tvWorkspaceId]);
  return useCloudProjectList(active && opentvCloudEnabled && Boolean(tvWorkspaceId), load, workspaceKey);
}

export function ProjectSkeletonGrid({ previewKind }: { previewKind?: string } = {}) {
  return (
    <div className="om-asset-grid" aria-busy="true">
      {Array.from({ length: 6 }, (_, idx) => (
        <div key={idx} className="om-asset-tile om-card om-asset-skeleton-tile" aria-hidden="true">
          <div className="om-asset-open">
            <span className="om-asset-preview om-media-surface" data-kind={previewKind}>
              <Skeleton className="om-asset-poster-skeleton" />
            </span>
            <span className="om-asset-tile-caption">
              <Skeleton className="om-asset-skeleton-line" style={{ width: '72%' }} />
              <Skeleton className="om-asset-skeleton-subline" style={{ width: '48%' }} />
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

export function DesignProjectsGrid({
  data,
  query,
  scenarioFilter,
  visibilityFilter = 'all',
  cardSize = 'md',
  isTeamWorkspace = false,
  readOnly = false,
  currentUser,
  actions,
  selection,
  sort,
  viewMode,
  active = true,
}: {
  data: MyDesignProjects;
  query: string;
  scenarioFilter: string | null;
  visibilityFilter?: AssetVisibilityFilter;
  cardSize?: AssetCardSize;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<AssetDesignProject>;
  selection?: StudioProjectSelection;
  sort: string;
  viewMode: AssetLibraryViewMode;
  active?: boolean;
}) {
  const { t } = useI18n();
  const cloudDiskless = useCloudDisklessMode();
  const designStudioEnabled = useCloudFeatureEnabled('designStudio');
  const opendesignCloudFeatureEnabled = useCloudFeatureEnabled('opendesignCloud');
  const opendesignCloudEnabled = cloudDiskless && opendesignCloudFeatureEnabled;
  const handleThumbAuthExpired = useBoundedThumbAuthRefresh(data.refresh, data.projects?.length ?? 0);
  const shown = useMemo(() => {
    const base = (data.projects ?? []).filter(project => {
      const scenarioOk = !scenarioFilter
        || project.scenario === scenarioFilter
        || (scenarioFilter === 'design-system' && Boolean(project.scenario && project.designSystemId));
      if (!scenarioOk) return false;
      if (visibilityFilter === 'all') return true;
      if (visibilityFilter === 'team') return project.visibility === 'team';
      return project.visibility !== 'team';
    });
    const filtered: AssetDesignProject[] = query.trim()
      ? rankSearchResults(base, query, project => ({
          id: project.id,
          title: project.title,
          subtitle: designScenarioLabel(project.scenario, t),
          tags: [project.scenario ?? 'design'],
        })).map(entry => entry.item)
      : base;
    return [...filtered].sort((a, b) => {
      if (sort === 'name') return a.title.localeCompare(b.title);
      if (sort === 'oldest') return (a.updatedAt ?? a.createdAt ?? 0) - (b.updatedAt ?? b.createdAt ?? 0);
      return (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0);
    });
  }, [data.projects, scenarioFilter, visibilityFilter, query, sort, t]);

  const loadError = data.error && (
    <div className="om-asset-empty">
      <p>{t('Could not load design projects')}</p>
      <Button size="sm" variant="secondary" onClick={data.retry}>{t('Retry')}</Button>
    </div>
  );
  if (loadError && !shown.length) return loadError;
  if (!data.projects) return <ProjectSkeletonGrid />;
  if (shown.length === 0) {
    return (
      <div className="om-empty om-asset-empty">
        <RiLayout2Line size={36} />
        <h2 className="om-subtitle">{query.trim() ? t('No matching design projects') : t('No design projects yet')}</h2>
        {!query.trim() && (
          <Button
            size="sm"
            variant="primary"
            onClick={() => navigateToStudioEntry(
              resolveStudioEntryPatch('design', {
                cloudDiskless,
                designStudioEnabled,
                opendesignCloudEnabled,
                gameStudioEnabled: false,
                opentvCloudEnabled: false,
                openAdsEnabled: false,
              }),
            )}
          >
            {t('Create in Design Studio')}
          </Button>
        )}
      </div>
    );
  }

  if (viewMode === 'list') {
    const selecting = Boolean(selection?.active);
    const list = (
      <div className="om-asset-list" role="list" aria-label={t('Design projects')}>
        {shown.map(project => {
          const canManage = !readOnly && (isTeamWorkspace ? project.isOwner !== false : true);
          return (
            <ProjectListRowShell
              key={project.id}
              title={project.title}
              thumb={<RiLayout2Line size={18} />}
              ownerName={project.ownerName}
              ownerAvatarUrl={project.ownerAvatarUrl}
              isOwner={project.isOwner}
              currentUser={currentUser}
              fallbackLabel={t('Design Studio')}
              timeLabel={formatRelativeTime(project.updatedAt ?? project.createdAt, t)}
              visibility={project.visibility}
              isTeamWorkspace={isTeamWorkspace}
              typePill={`# ${designScenarioLabel(project.scenario, t)}`}
              selecting={selecting}
              canManage={canManage}
              canSelect={!readOnly && Boolean(project.scenario)}
              isSelected={selecting && !readOnly && Boolean(project.scenario && selection?.isSelected(project.id))}
              onToggle={() => selection?.onToggle(project.id)}
              onOpen={() => openDesignProject(project.id)}
              menu={
                <ProjectCardMoreMenu
                  variant="list"
                  visibility={project.visibility}
                  isTeamWorkspace={isTeamWorkspace}
                  canToggleVisibility={canManage}
                  canRename={canManage}
                  canDelete={canManage && project.canManageProject !== false}
                  callbacks={buildProjectMenuCallbacks(project, actions, 'trash')}
                />
              }
            />
          );
        })}
      </div>
    );
    return <>{loadError}{list}</>;
  }

  const grid = (
    <div className="om-asset-grid" data-card-size={cardSize} aria-label={t('Design projects')}>
      {shown.map(project => (
        <DesignProjectTile
          key={project.id}
          project={project}
          isTeamWorkspace={isTeamWorkspace}
          readOnly={readOnly}
          currentUser={currentUser}
          actions={actions}
          selection={selection}
          active={active}
          onAuthExpired={handleThumbAuthExpired}
          t={t}
        />
      ))}
    </div>
  );
  return <>{loadError}{grid}</>;
}

const motionThumbStateCache = new Map<string, 'ready' | 'missing'>();
const MOTION_THUMB_RETRY_DELAYS_MS = [1500, 2500, 4000, 6000, 8000];

export function MotionProjectThumb({
  project,
  isTeamWorkspace = false,
  active = true,
}: {
  project: SavedProject;
  isTeamWorkspace?: boolean;
  active?: boolean;
}) {
  const cloudWeb = useCloudDisklessMode();
  const cacheKey = `${project.id}:${project.revision ?? ''}`;
  const thumbUrl = useMemo(() => {
    const params = new URLSearchParams({ w: '640', h: '360', t: '1.2' });
    if (project.revision) params.set('rev', project.revision);
    return `/api/projects/${encodeURIComponent(project.id)}/thumbnail?${params.toString()}`;
  }, [project.id, project.revision]);
  const hostRef = useRef<HTMLSpanElement>(null);
  const [inView, setInView] = useState(false);
  const [status, setStatus] = useState<'idle' | 'pending' | 'ready' | 'missing'>(() => {
    if (!cloudWeb) return 'missing';
    return motionThumbStateCache.get(cacheKey) ?? 'idle';
  });

  useEffect(() => {
    if (!cloudWeb) {
      setStatus('missing');
      return;
    }
    setStatus(motionThumbStateCache.get(cacheKey) ?? 'idle');
  }, [cloudWeb, cacheKey]);

  useEffect(() => {
    const el = hostRef.current;
    if (!cloudWeb || !el || !active) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setInView(true);
      },
      { rootMargin: '160px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [cloudWeb, active]);

  useEffect(() => {
    if (!cloudWeb || !active || !inView) return;
    const cached = motionThumbStateCache.get(cacheKey);
    if (cached === 'ready') {
      setStatus('ready');
      return;
    }
    if (cached === 'missing') {
      setStatus('missing');
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const pollHead = async (attempt: number) => {
      try {
        const res = await fetch(thumbUrl, { method: 'HEAD', credentials: 'include', redirect: 'manual' });
        if (cancelled) return;
        if (res.type === 'opaqueredirect' || res.status === 302 || res.ok) {
          motionThumbStateCache.set(cacheKey, 'ready');
          setStatus('ready');
          return;
        }
        if (res.status === 401 || res.status === 403 || res.status >= 500) {
          setStatus('missing');
          return;
        }
      } catch {
        if (cancelled) return;
        setStatus('missing');
        return;
      }
      if (attempt < MOTION_THUMB_RETRY_DELAYS_MS.length) {
        timer = setTimeout(() => { void pollHead(attempt + 1); }, MOTION_THUMB_RETRY_DELAYS_MS[attempt]);
      } else {
        setStatus('missing');
      }
    };
    const trigger = async () => {
      try {
        const res = await fetch(thumbUrl, { method: 'GET', credentials: 'include', redirect: 'manual' });
        if (cancelled) return;
        if (res.type === 'opaqueredirect' || res.status === 302 || res.status === 200) {
          motionThumbStateCache.set(cacheKey, 'ready');
          setStatus('ready');
          return;
        }
        if (res.status === 202) {
          setStatus('pending');
          timer = setTimeout(() => { void pollHead(0); }, MOTION_THUMB_RETRY_DELAYS_MS[0]);
          return;
        }
        setStatus('missing');
      } catch {
        if (!cancelled) setStatus('missing');
      }
    };
    void trigger();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [cloudWeb, active, inView, thumbUrl, cacheKey]);

  return (
    <span ref={hostRef} className="om-asset-preview om-media-surface" data-kind="motion">
      {status === 'ready' ? (
        <img
          src={thumbUrl}
          alt=""
          className="om-asset-motion-thumb"
          loading="lazy"
          decoding="async"
          onError={() => {
            motionThumbStateCache.set(cacheKey, 'missing');
            setStatus('missing');
          }}
        />
      ) : status === 'pending' ? (
        <Skeleton className="om-asset-poster-skeleton" />
      ) : (
        <RiFilmLine size={30} />
      )}
      <ProjectCoverVisibilityBadge visibility={project.visibility} isTeamWorkspace={isTeamWorkspace} />
    </span>
  );
}

function DesignProjectTile({
  project,
  isTeamWorkspace,
  readOnly = false,
  currentUser,
  actions,
  selection,
  active = true,
  onAuthExpired,
  t,
}: {
  project: AssetDesignProject;
  isTeamWorkspace: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<AssetDesignProject>;
  selection?: StudioProjectSelection;
  active?: boolean;
  onAuthExpired?: () => void;
  t: Translate;
}) {
  const timeLabel = formatRelativeTime(project.updatedAt ?? project.createdAt, t);
  const typeLabel = designScenarioLabel(project.scenario, t);
  const previewSrc = designPreviewHref(project, project.entry);
  const canManage = !readOnly && (isTeamWorkspace ? project.isOwner !== false : true);
  const canSelect = !readOnly && Boolean(project.scenario);
  const selecting = Boolean(selection?.active);
  const isSelected = selecting && canSelect && Boolean(selection?.isSelected(project.id));
  return (
    <ProjectSelectableTileShell
      selecting={selecting}
      canManage={canManage}
      canSelect={canSelect}
      isSelected={isSelected}
      onOpen={() => openDesignProject(project.id)}
      onToggle={() => selection?.onToggle(project.id)}
      onQuickToggle={selection?.onQuickToggle ? () => selection.onQuickToggle!(project.id) : undefined}
      onQuickCreate={actions?.onCreateWithProject ? () => actions.onCreateWithProject!(project) : undefined}
      preview={
        <span className="om-asset-preview om-media-surface" data-kind="design">
          {previewSrc ? (
            <ScaledPreviewThumb
              src={previewSrc}
              title={project.title}
              active={active}
              viewport={project.scenario === 'deck' ? { width: 1280, height: 720 } : undefined}
              className="om-asset-design-thumb"
              onAuthExpired={onAuthExpired}
            />
          ) : (
            <RiLayout2Line size={30} />
          )}
          <ProjectCoverVisibilityBadge visibility={project.visibility} isTeamWorkspace={isTeamWorkspace} />
        </span>
      }
      caption={
        <span className="om-asset-tile-caption">
          <strong title={project.title}>{project.title}</strong>
          <ProjectCreatorMeta
            ownerName={project.ownerName}
            ownerAvatarUrl={project.ownerAvatarUrl}
            isOwner={project.isOwner}
            currentUser={currentUser}
            fallbackLabel={t('Design Studio')}
            timeLabel={timeLabel}
          />
          <span className="om-asset-tile-meta">
            <span className="om-asset-type-pill">{`# ${typeLabel}`}</span>
          </span>
        </span>
      }
      menu={
        <ProjectCardMoreMenu
          visibility={project.visibility}
          isTeamWorkspace={isTeamWorkspace}
          canToggleVisibility={canManage}
          canRename={canManage}
          canDelete={canManage && project.canManageProject !== false}
          callbacks={buildProjectMenuCallbacks(project, actions, 'trash')}
        />
      }
    />
  );
}

function MotionProjectTile({
  project,
  badge,
  isTeamWorkspace = false,
  readOnly = false,
  currentUser,
  actions,
  selection,
  active = true,
  t,
}: {
  project: SavedProject;
  badge: string;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<SavedProject>;
  selection?: StudioProjectSelection;
  active?: boolean;
  t: Translate;
}) {
  const timeLabel = formatRelativeTime(project.openedAt ?? project.createdAt, t);
  const canToggleVisibility = !readOnly && (isTeamWorkspace ? project.isOwner !== false : false);
  const canMutate = !readOnly && (isTeamWorkspace ? project.isOwner !== false : true);
  const canSelect = !readOnly;
  const selecting = Boolean(selection?.active);
  const isSelected = selecting && canSelect && Boolean(selection?.isSelected(project.id));
  return (
    <ProjectSelectableTileShell
      selecting={selecting}
      canManage={canMutate}
      canSelect={canSelect}
      isSelected={isSelected}
      onOpen={() => navigateToMotionProject(project.id)}
      onToggle={() => selection?.onToggle(project.id)}
      onQuickToggle={selection?.onQuickToggle ? () => selection.onQuickToggle!(project.id) : undefined}
      onQuickCreate={actions?.onCreateWithProject ? () => actions.onCreateWithProject!(project) : undefined}
      preview={<MotionProjectThumb project={project} isTeamWorkspace={isTeamWorkspace} active={active} />}
      caption={
        <span className="om-asset-tile-caption">
          <strong title={project.title}>{project.title}</strong>
          <ProjectCreatorMeta
            ownerName={project.ownerName}
            ownerAvatarUrl={project.ownerAvatarUrl}
            isOwner={project.isOwner}
            currentUser={currentUser}
            fallbackLabel="Motion Studio"
            timeLabel={timeLabel}
          />
          <span className="om-asset-tile-meta">
            <span className="om-asset-type-pill">{badge}</span>
          </span>
        </span>
      }
      menu={
        <ProjectCardMoreMenu
          visibility={project.visibility}
          isTeamWorkspace={isTeamWorkspace}
          canToggleVisibility={canToggleVisibility}
          canRename={canMutate}
          canDelete={canMutate}
          callbacks={buildProjectMenuCallbacks(project, actions, 'trash')}
        />
      }
    />
  );
}

function tvProjectTag(project: TvProjectSummary, isZh: boolean, t: Translate): string {
  switch (project.kind) {
    case 'short-drama': return isZh ? '# 短剧' : '# Short Drama';
    case 'comic-drama': return isZh ? '# 漫剧' : '# Comic Drama';
    case 'commercial': return isZh ? '# 商业广告' : '# Commercial';
    case 'music-video': return isZh ? '# 音乐 MV' : '# Music Video';
    case 'video': return isZh ? '# 视频' : '# Video';
    default: return `# ${t('Short Drama')}`;
  }
}

function TvProjectTile({
  project,
  isTeamWorkspace = false,
  readOnly = false,
  currentUser,
  actions,
  t,
  isZh,
}: {
  project: TvProjectSummary;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<TvProjectSummary>;
  t: Translate;
  isZh: boolean;
}) {
  const timeLabel = formatRelativeTime(project.createdAt, t);
  const canManage = !readOnly && (isTeamWorkspace ? project.isOwner !== false : true);
  return (
    <div className="om-asset-tile om-card" data-project-card="">
      <Button variant="plain" className="om-nav-item om-asset-open" onClick={() => openTvProject(project)}>
        <span className="om-asset-preview om-media-surface" data-kind="tv">
          <span className="om-project-tv-thumb" aria-hidden="true">
            <RiClapperboardLine size={30} />
            {project.aspectRatio && <span className="om-project-tv-ratio">{project.aspectRatio}</span>}
          </span>
          <ProjectCoverVisibilityBadge visibility={project.visibility} isTeamWorkspace={isTeamWorkspace} />
        </span>
        <ProjectCardCaption
          title={project.title}
          ownerName={project.ownerName}
          ownerAvatarUrl={project.ownerAvatarUrl}
          isOwner={project.isOwner}
          currentUser={currentUser}
          fallbackLabel={t('Short Drama Studio')}
          timeLabel={timeLabel}
          typePill={tvProjectTag(project, isZh, t)}
        />
      </Button>
      <ProjectCardMoreMenu
        visibility={project.visibility}
        isTeamWorkspace={isTeamWorkspace}
        canToggleVisibility={canManage}
        canRename={canManage}
        canDelete={canManage}
        callbacks={buildProjectMenuCallbacks(project, actions, 'delete')}
      />
    </div>
  );
}

function selectShelfProjects<T extends { id: string; title: string }>(
  items: T[] | null | undefined,
  query: string,
  toSearchable: (item: T) => { id: string; title: string; subtitle?: string; tags?: string[] },
  getTimestamp: (item: T) => number,
): T[] {
  const base = items ?? [];
  const matched = query.trim()
    ? rankSearchResults(base, query, toSearchable).map(entry => entry.item)
    : [...base].sort((a, b) => getTimestamp(b) - getTimestamp(a));
  return matched.slice(0, 5);
}

function StudioProjectsShelfRow({
  heading,
  viewAllLabel,
  cardSize = 'md',
  onViewAll,
  children,
}: {
  heading: string;
  viewAllLabel: string;
  cardSize?: AssetCardSize;
  onViewAll: () => void;
  children: ReactNode;
}) {
  return (
    <section className="om-asset-games" aria-label={heading}>
      <header className="om-asset-games-heading">
        <h2 className="om-subtitle">{heading}</h2>
        <Button variant="plain" className="om-nav-item" data-compact onClick={onViewAll}>
          {viewAllLabel}
          <RiArrowRightSLine size={14} />
        </Button>
      </header>
      <div className="om-asset-grid" data-card-size={cardSize}>{children}</div>
    </section>
  );
}

export function MotionProjectsRow({
  data,
  query = '',
  cardSize = 'md',
  isTeamWorkspace = false,
  readOnly = false,
  currentUser,
  actions,
  selection,
  onViewAll,
}: {
  data: MyMotionProjects;
  query?: string;
  cardSize?: AssetCardSize;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<SavedProject>;
  selection?: StudioProjectSelection;
  onViewAll: () => void;
}) {
  const { t, locale } = useI18n();
  const isZh = (locale ?? '').toLowerCase().startsWith('zh');
  const items = useMemo(
    () => selectShelfProjects(
      data.projects,
      query,
      project => ({ id: project.id, title: project.title, subtitle: 'Motion' }),
      project => project.openedAt ?? project.createdAt ?? 0,
    ),
    [data.projects, query],
  );
  if (!items.length) return null;
  const heading = isZh ? 'Motion 项目' : 'Motion projects';
  const badge = isZh ? '# Motion 动效' : '# Motion';
  return (
    <StudioProjectsShelfRow heading={heading} viewAllLabel={t('View all')} cardSize={cardSize} onViewAll={onViewAll}>
      {items.map(project => (
        <MotionProjectTile
          key={project.id}
          project={project}
          badge={badge}
          isTeamWorkspace={isTeamWorkspace}
          readOnly={readOnly}
          currentUser={currentUser}
          actions={actions}
          selection={selection}
          t={t}
        />
      ))}
    </StudioProjectsShelfRow>
  );
}

export function DesignProjectsRow({
  data,
  query = '',
  cardSize = 'md',
  isTeamWorkspace = false,
  readOnly = false,
  currentUser,
  actions,
  selection,
  onViewAll,
}: {
  data: MyDesignProjects;
  query?: string;
  cardSize?: AssetCardSize;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<AssetDesignProject>;
  selection?: StudioProjectSelection;
  onViewAll: () => void;
}) {
  const { t, locale } = useI18n();
  const isZh = (locale ?? '').toLowerCase().startsWith('zh');
  const items = useMemo(
    () => selectShelfProjects(
      data.projects,
      query,
      project => ({
        id: project.id,
        title: project.title,
        subtitle: designScenarioLabel(project.scenario, t),
        tags: [project.scenario ?? 'design'],
      }),
      project => project.updatedAt ?? project.createdAt ?? 0,
    ),
    [data.projects, query, t],
  );
  const handleThumbAuthExpired = useBoundedThumbAuthRefresh(data.refresh, data.projects?.length ?? 0);
  if (!items.length) return null;
  const heading = isZh ? '设计项目' : 'Design projects';
  return (
    <StudioProjectsShelfRow heading={heading} viewAllLabel={t('View all')} cardSize={cardSize} onViewAll={onViewAll}>
      {items.map(project => (
        <DesignProjectTile
          key={project.id}
          project={project}
          isTeamWorkspace={isTeamWorkspace}
          readOnly={readOnly}
          currentUser={currentUser}
          actions={actions}
          selection={selection}
          onAuthExpired={handleThumbAuthExpired}
          t={t}
        />
      ))}
    </StudioProjectsShelfRow>
  );
}

function tvProjectTimestamp(project: TvProjectSummary): number {
  if (typeof project.createdAt === 'number') return project.createdAt;
  if (typeof project.createdAt === 'string') {
    const parsed = Date.parse(project.createdAt);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function TvProjectsRow({
  data,
  isTeamWorkspace = false,
  readOnly = false,
  currentUser,
  actions,
  onViewAll,
}: {
  data: MyTvProjects;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<TvProjectSummary>;
  onViewAll: () => void;
}) {
  const { t, locale } = useI18n();
  const isZh = (locale ?? '').toLowerCase().startsWith('zh');
  const items = useMemo(
    () => [...(data.projects ?? [])]
      .sort((a, b) => tvProjectTimestamp(b) - tvProjectTimestamp(a))
      .slice(0, 5),
    [data.projects],
  );
  if (!items.length) return null;
  const heading = t('Short Drama projects');
  return (
    <StudioProjectsShelfRow heading={heading} viewAllLabel={t('View all')} onViewAll={onViewAll}>
      {items.map(project => (
        <TvProjectTile
          key={project.id}
          project={project}
          isTeamWorkspace={isTeamWorkspace}
          readOnly={readOnly}
          currentUser={currentUser}
          actions={actions}
          t={t}
          isZh={isZh}
        />
      ))}
    </StudioProjectsShelfRow>
  );
}

export function MotionProjectsGrid({
  data,
  query,
  visibilityFilter = 'all',
  cardSize = 'md',
  isTeamWorkspace = false,
  readOnly = false,
  currentUser,
  actions,
  selection,
  sort,
  viewMode,
  active = true,
}: {
  data: MyMotionProjects;
  query: string;
  visibilityFilter?: AssetVisibilityFilter;
  cardSize?: AssetCardSize;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<SavedProject>;
  selection?: StudioProjectSelection;
  sort: string;
  viewMode: AssetLibraryViewMode;
  active?: boolean;
}) {
  const { t } = useI18n();
  const shown = useMemo(() => {
    const base = (data.projects ?? []).filter(project => {
      if (visibilityFilter === 'all') return true;
      if (visibilityFilter === 'team') return project.visibility === 'team';
      return project.visibility !== 'team';
    });
    const filtered: SavedProject[] = query.trim()
      ? rankSearchResults(base, query, project => ({
          id: project.id,
          title: project.title,
          subtitle: 'Motion',
        })).map(entry => entry.item)
      : base;
    return [...filtered].sort((a, b) => {
      if (sort === 'name') return a.title.localeCompare(b.title);
      if (sort === 'oldest') return (a.openedAt ?? a.createdAt ?? 0) - (b.openedAt ?? b.createdAt ?? 0);
      return (b.openedAt ?? b.createdAt ?? 0) - (a.openedAt ?? a.createdAt ?? 0);
    });
  }, [data.projects, visibilityFilter, query, sort]);

  if (data.error && !data.projects) {
    return (
      <div className="om-asset-empty">
        <p>{t('Could not load Motion projects')}</p>
        <Button size="sm" variant="secondary" onClick={data.retry}>{t('Retry')}</Button>
      </div>
    );
  }
  if (!data.projects) return <ProjectSkeletonGrid />;
  if (shown.length === 0) {
    return (
      <div className="om-empty om-asset-empty">
        <RiFilmLine size={36} />
        <h2 className="om-subtitle">{query.trim() || visibilityFilter !== 'all' ? t('No matching Motion projects') : t('No Motion projects yet')}</h2>
        {!query.trim() && visibilityFilter === 'all' && (
          <Button size="sm" variant="primary" onClick={() => navigateToStudioEntry(motionStudioEntry)}>
            {t('Create in Motion Studio')}
          </Button>
        )}
      </div>
    );
  }

  const badge = '# Motion';
  if (viewMode === 'list') {
    const selecting = Boolean(selection?.active);
    return (
      <div className="om-asset-list" role="list" aria-label={t('Motion projects')}>
        {shown.map(project => {
          const canToggleVisibility = !readOnly && (isTeamWorkspace ? project.isOwner !== false : false);
          const canMutate = !readOnly && (isTeamWorkspace ? project.isOwner !== false : true);
          return (
            <ProjectListRowShell
              key={project.id}
              title={project.title}
              thumb={<RiFilmLine size={18} />}
              ownerName={project.ownerName}
              ownerAvatarUrl={project.ownerAvatarUrl}
              isOwner={project.isOwner}
              currentUser={currentUser}
              fallbackLabel="Motion Studio"
              timeLabel={formatRelativeTime(project.openedAt ?? project.createdAt, t)}
              visibility={project.visibility}
              isTeamWorkspace={isTeamWorkspace}
              typePill={badge}
              selecting={selecting}
              canManage={canMutate}
              canSelect={!readOnly}
              isSelected={selecting && !readOnly && Boolean(selection?.isSelected(project.id))}
              onToggle={() => selection?.onToggle(project.id)}
              onOpen={() => navigateToMotionProject(project.id)}
              menu={
                <ProjectCardMoreMenu
                  variant="list"
                  visibility={project.visibility}
                  isTeamWorkspace={isTeamWorkspace}
                  canToggleVisibility={canToggleVisibility}
                  canRename={canMutate}
                  canDelete={canMutate}
                  callbacks={buildProjectMenuCallbacks(project, actions, 'trash')}
                />
              }
            />
          );
        })}
      </div>
    );
  }

  return (
    <div className="om-asset-grid" data-card-size={cardSize} aria-label={t('Motion projects')}>
      {shown.map(project => (
        <MotionProjectTile
          key={project.id}
          project={project}
          badge={badge}
          isTeamWorkspace={isTeamWorkspace}
          readOnly={readOnly}
          currentUser={currentUser}
          actions={actions}
          selection={selection}
          active={active}
          t={t}
        />
      ))}
    </div>
  );
}

export function TvProjectsGrid({
  data,
  query,
  visibilityFilter = 'all',
  cardSize = 'md',
  isTeamWorkspace = false,
  readOnly = false,
  currentUser,
  actions,
  sort,
  viewMode,
}: {
  data: MyTvProjects;
  query: string;
  visibilityFilter?: AssetVisibilityFilter;
  cardSize?: AssetCardSize;
  isTeamWorkspace?: boolean;
  readOnly?: boolean;
  currentUser?: ProjectOwnerFallback | null;
  actions?: StudioProjectCardActions<TvProjectSummary>;
  sort: string;
  viewMode: AssetLibraryViewMode;
}) {
  const { t, locale } = useI18n();
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const isZh = (locale ?? '').toLowerCase().startsWith('zh');
  const shown = useMemo(() => {
    const base = (data.projects ?? []).filter(project => {
      if (visibilityFilter === 'all') return true;
      if (visibilityFilter === 'team') return project.visibility === 'team';
      return project.visibility !== 'team';
    });
    const filtered: TvProjectSummary[] = query.trim()
      ? rankSearchResults(base, query, project => ({
          id: project.id,
          title: project.title,
          subtitle: project.kind ?? 'TV',
          tags: [project.kind ?? '', project.aspectRatio ?? ''].filter(Boolean),
        })).map(entry => entry.item)
      : base;
    return [...filtered].sort((a, b) => {
      if (sort === 'name') return a.title.localeCompare(b.title);
      if (sort === 'oldest') return tvProjectTimestamp(a) - tvProjectTimestamp(b);
      return tvProjectTimestamp(b) - tvProjectTimestamp(a);
    });
  }, [data.projects, visibilityFilter, query, sort]);

  if (data.error && !data.projects) {
    return (
      <div className="om-asset-empty">
        <p>{t('Could not load Short Drama projects')}</p>
        <Button size="sm" variant="secondary" onClick={data.retry}>{t('Retry')}</Button>
      </div>
    );
  }
  if (!data.projects) return <ProjectSkeletonGrid />;
  if (shown.length === 0) {
    return (
      <TvProjectsEmptyState
        icon={<RiClapperboardLine size={36} />}
        filtered={Boolean(query.trim() || visibilityFilter !== 'all')}
        opentvCloudEnabled={opentvCloudEnabled}
        t={t}
      />
    );
  }

  if (viewMode === 'list') {
    return (
      <div className="om-asset-list" role="list" aria-label={t('Short Drama projects')}>
        {shown.map(project => {
          const canManage = !readOnly && (isTeamWorkspace ? project.isOwner !== false : true);
          return (
            <ProjectListRowShell
              key={project.id}
              title={project.title}
              thumb={<RiClapperboardLine size={18} />}
              ownerName={project.ownerName}
              ownerAvatarUrl={project.ownerAvatarUrl}
              isOwner={project.isOwner}
              currentUser={currentUser}
              fallbackLabel={t('Short Drama Studio')}
              timeLabel={formatRelativeTime(project.createdAt, t)}
              visibility={project.visibility}
              isTeamWorkspace={isTeamWorkspace}
              typePill={tvProjectTag(project, isZh, t)}
              onOpen={() => openTvProject(project)}
              menu={
                <ProjectCardMoreMenu
                  variant="list"
                  visibility={project.visibility}
                  isTeamWorkspace={isTeamWorkspace}
                  canToggleVisibility={canManage}
                  canRename={canManage}
                  canDelete={canManage}
                  callbacks={buildProjectMenuCallbacks(project, actions, 'delete')}
                />
              }
            />
          );
        })}
      </div>
    );
  }

  return (
    <div className="om-asset-grid" data-card-size={cardSize} aria-label={t('Short Drama projects')}>
      {shown.map(project => (
        <TvProjectTile
          key={project.id}
          project={project}
          isTeamWorkspace={isTeamWorkspace}
          readOnly={readOnly}
          currentUser={currentUser}
          actions={actions}
          t={t}
          isZh={isZh}
        />
      ))}
    </div>
  );
}
