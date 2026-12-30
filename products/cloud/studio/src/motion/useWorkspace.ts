import { isCurrentPrivateView, isVerifiedPrivateWorkspace, privateSessionEnabled, readPrivateView } from './privateSession';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { newMotionTarget } from '../utils/motionLane';
import { useI18n } from '../i18n/I18n';
import { confirmedRoute, projectHref, requestedProject, sessionHref, type OpenedPreview, type WorkspaceRoute } from './workspaceRouting';
import { availableSession, type CreativeSession, type CreationMode } from '../../../shared/session';
import { preservePresentation } from '../../../shared/workspace-url';
import { isNotFoundSpaPath, isStandaloneSpaPath } from '../../../shared/spa-routes';
import { activeWorkspaceInterval, subscribeProjectActivity, watchWorkspaceRead } from './workspaceRefresh';
import { getStudioSaveSnapshot, subscribeStudioSaves } from '../utils/studioSaveState';
import { diagnosticFetch } from './diagnosticRequests';
import { initializeWorkspaceHistory, WORKSPACE_LOCATION_CHANGED, workspaceHistoryIndex, workspaceHistorySession, writeWorkspaceHistory } from '../utils/workspaceHistory';
import { readWorkspacePage } from './workspacePageRouting';
import {
  classifyAuthHttpError,
  clearAuthPendingDraft,
  notifyAuthRecovery,
  readAuthPendingDraft,
  saveAuthPendingDraft,
  type AuthRecoveryDetail,
} from './authRecoveryStore';
import { clearPrivateSwrCache, getPrivateAccountLeaveEpoch, getPrivateCacheEpoch, getPrivateSwrIdentity, isCurrentPrivateAccount, readSwrCache, subscribePrivateCacheInvalidation, writeSwrCache } from './swrCache';
import { apiUrl } from '../../../shared/api-paths';
import { getCachedCloudDisklessMode, isKnownCloudGuest, setCloudAuthHint, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { readV2ShareReferral } from './trackingV2';
import { studioPathname, publicUrl } from '../utils/publicBase';
import {
  clearActiveTemplateAttribution,
  rememberActiveTemplateAttribution,
  syncTemplateAttributionForProject,
} from './entitlementAttribution';

const WORKSPACE_CATALOG_CACHE_KEY = 'workspace-catalog';

export type SavedProject = {
  id: string;
  title: string;
  persistedTitle?: string;
  titleKey?: 'OpenMotion Sample Video' | null;
  templateId?: string;
  revision?: string;
  visibility?: 'private' | 'team';
  ownerUserId?: string | null;
  ownerName?: string | null;
  ownerAvatarUrl?: string | null;
  isOwner?: boolean;
  createdAt?: number;
  openedAt?: number;
  trashedAt?: number;
};
export type ActiveAgentTurn = { chatId: string; state: 'running' | 'waiting' };
type Job = { id: string; state: 'pending' | 'running' | 'completed' | 'failed'; error?: string };
export type WorkspaceStatus = { revision: string; projectId: string; projectTitle: string; exportJob: Job | null; activeAgentTurn?: ActiveAgentTurn | null; sessionId?: string;
  historyRestoreError?: { requestId: string; message: string } | null };
export type ProjectCatalog = { activeId: string; projects: SavedProject[]; sessions?: CreativeSession[]; activeSessionId?: string };
const workspaceStatusPath = '/project/status?view=summary';

export type MotionApiError = Error & {
  authRecovery?: AuthRecoveryDetail;
  status?: number;
  code?: string;
  errorCode?: string;
  details?: Record<string, unknown>;
  sessionExpired?: boolean;
};

export type RenameConflictInfo = {
  projectId: string;
  localTitle: string;
  cloudTitle: string | null;
  expectedTitle?: string;
};

export type MotionApiRequestInit = RequestInit & {
  suppressAuthRecovery?: boolean;
};

async function readJsonObject(response: Response): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false }> {
  if (response.status === 204 || response.status === 205) {
    return { ok: true, data: {} };
  }
  try {
    const parsed = await response.json();
    if (parsed && typeof parsed === 'object') {
      return { ok: true, data: parsed as Record<string, unknown> };
    }
  } catch {
    // Non-JSON or truncated response body.
  }
  return { ok: false };
}

function hasProjectCatalog(value: unknown): value is ProjectCatalog {
  return Boolean(value && typeof value === 'object' && Array.isArray((value as { projects?: unknown }).projects));
}

// Continue can wait on autosaves and a status read before it posts the recovered template.
function captureSubmissionOwner() {
  const view = readPrivateView();
  const epoch = getPrivateAccountLeaveEpoch();
  const scope = getPrivateSwrIdentity();
  const labelScope = view.owner ? `label/${view.owner}` : undefined;
  const ownerScope = isVerifiedPrivateWorkspace() && scope ? scope : labelScope;
  const cloud = privateSessionEnabled() || getCachedCloudDisklessMode();
  const guest = !scope && (view.guest || isKnownCloudGuest());
  const current = () => !view.owner || (isCurrentPrivateView(view) && isCurrentPrivateAccount(epoch));
  function save(input: Parameters<typeof saveAuthPendingDraft>[0], error: MotionApiError) {
    if (cloud && !ownerScope && (!guest || error.sessionExpired || readPrivateView().owner)) {
      // A guest attempt may have initiated this write. Do not leave it armed after an unverified expiry.
      if (input.idempotencyKey && readAuthPendingDraft()?.idempotencyKey === input.idempotencyKey) clearAuthPendingDraft();
      return null;
    }
    return saveAuthPendingDraft({ ...input, ownerScope });
  }
  return { save, current };
}

export async function motionApi<T>(path: string, init?: MotionApiRequestInit, projectId?: string): Promise<T> {
  const accountEpoch = getPrivateCacheEpoch();
  const { suppressAuthRecovery, ...fetchInit } = init ?? {};
  const endpoint = !getCachedCloudDisklessMode() && /^\/(?:sessions|modes)(?:[/?]|$)/.test(path) ? '/design-api' + path : apiUrl(path);
  const url = endpoint + (projectId ? (path.includes('?') ? '&' : '?') + 'projectId=' + encodeURIComponent(projectId) : '');
  const method = (fetchInit.method ?? 'GET').toUpperCase();
  const isMutating = method !== 'GET' && method !== 'HEAD';

  // Public template catalogs can finish while the initial account identity is binding.
  const publicCatalog = method === 'GET' && !projectId && /^\/(?:template-catalog|social-templates(?:\/[^/?#]+)?)(?:\?|$)/.test(path);
  let response = await diagnosticFetch(url, fetchInit);
  let body = await readJsonObject(response);
  if (
    response.ok
    && !body.ok
    && method === 'GET'
    && fetchInit.cache !== 'no-store'
    && !fetchInit.signal?.aborted
    && (publicCatalog || accountEpoch === getPrivateCacheEpoch())
  ) {
    // Bypass a potentially desynced browser HTTP cache entry (for example a 304 revalidation
    // hydrated with an empty or truncated body) before failing the request.
    response = await diagnosticFetch(url, { ...fetchInit, cache: 'no-store' });
    body = await readJsonObject(response);
  }
  const data = body.ok ? body.data : {};
  const currentAccount = accountEpoch === getPrivateCacheEpoch();
  // Concurrent denied reads can arrive after the first 401 has already retired
  // the guest's cache. They still need to report their typed auth error to the
  // route's sign-in gate; they must not retire the current account again.
  const alreadyGuest = isKnownCloudGuest() || (!getCachedCloudDisklessMode() && !getPrivateSwrIdentity());
  if (!publicCatalog && !currentAccount && !(response.status === 401 && alreadyGuest)) {
    throw new DOMException('The active workspace changed.', 'AbortError');
  }
  if (!response.ok) {
    if (response.status === 401 && currentAccount && !privateSessionEnabled()) {
      // Stop private polling before notifying invalidation subscribers, including
      // the subscriber that owns this read. Otherwise its immediate refresh can loop on 401.
      if (getCachedCloudDisklessMode()) setCloudAuthHint('guest');
      clearPrivateSwrCache();
    }
    const message = typeof data.error === 'string' && data.error.trim() ? data.error : typeof data.message === 'string' && data.message.trim() ? data.message : 'Workspace connection failed';
    const error: MotionApiError = new Error(message);
    error.status = response.status;
    if (typeof data.code === 'string') error.code = data.code;
    if (typeof data.errorCode === 'string') error.errorCode = data.errorCode;
    if (data.details && typeof data.details === 'object') {
      error.details = { ...(data.details as Record<string, unknown>) };
    }
    if (typeof data.currentTitle === 'string') {
      error.details = { ...(error.details ?? {}), currentTitle: data.currentTitle };
    }
    if (typeof data.sessionExpired === 'boolean') error.sessionExpired = data.sessionExpired;
    const authRecovery = classifyAuthHttpError(response.status, data, message);
    if (authRecovery) error.authRecovery = authRecovery;
    if (currentAccount && authRecovery && (authRecovery.kind === 'auth_unavailable' || (!suppressAuthRecovery && isMutating))) {
      notifyAuthRecovery(authRecovery);
    }
    throw error;
  }
  if (!body.ok && method !== 'HEAD') {
    const error: MotionApiError = new Error('Workspace returned an invalid response');
    error.status = response.status;
    throw error;
  }
  return data as T;
}
export function navigateWorkspace(url: string, replace = false) {
  // A document navigation releases every old edit session, observer and upload handler.
  const target = preservePresentation(url, location.search);
  if (replace) window.location.replace(publicUrl(target));
  else window.location.assign(publicUrl(target));
}
const jsonBody = (body: unknown) => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

type Navigate = (url: string, replace?: boolean, opened?: WorkspaceRoute) => void;
type OpenTarget = { projectId?: string; sessionId?: string };

export function useWorkspace(
  waitForSaves: () => Promise<void>,
  projectId?: string,
  sessionId?: string,
  navigate: Navigate = navigateWorkspace,
  options?: {
    externalHistoryGuard?: boolean;
    allowUnscopedStatusFallback?: boolean;
    onStaleProjectId?: (projectId: string) => void;
  },
) {
  const externalHistoryGuard = Boolean(options?.externalHistoryGuard);
  const allowUnscopedStatusFallbackRef = useRef(Boolean(options?.allowUnscopedStatusFallback));
  allowUnscopedStatusFallbackRef.current = Boolean(options?.allowUnscopedStatusFallback);
  const onStaleProjectIdRef = useRef(options?.onStaleProjectId);
  onStaleProjectIdRef.current = options?.onStaleProjectId;
  const { t } = useI18n();
  const [staleProjectId, setStaleProjectId] = useState<string | null>(null);
  useEffect(() => {
    setStaleProjectId(previous => (previous && previous !== projectId ? null : previous));
  }, [projectId]);
  const effectiveProjectId = projectId && projectId !== staleProjectId ? projectId : undefined;
  const initialCachedCatalog = useRef<ProjectCatalog | null | undefined>(undefined);
  if (initialCachedCatalog.current === undefined) {
    const cached = readSwrCache<ProjectCatalog>('private', WORKSPACE_CATALOG_CACHE_KEY);
    initialCachedCatalog.current = cached && Array.isArray(cached.projects) ? cached : null;
  }
  const [projects, setProjects] = useState<SavedProject[]>(() => initialCachedCatalog.current?.projects ?? []);
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => initialCachedCatalog.current?.activeId ?? null);
  const displayedProjects = useMemo(() => projects.map(project => project.id === 'project' && project.titleKey === 'OpenMotion Sample Video'
    ? { ...project, title: t(project.titleKey), persistedTitle: project.title } : project), [projects, t]);
  const [sessions, setSessions] = useState<CreativeSession[]>(() =>
    [...(initialCachedCatalog.current?.sessions ?? [])].sort((a, b) => (b.openedAt ?? b.createdAt ?? 0) - (a.openedAt ?? a.createdAt ?? 0)),
  );
  const visibleSessions = useMemo(() => {
    const trashed = new Set(projects.filter(project => project.trashedAt).map(project => project.id));
    return sessions.flatMap(session => availableSession(session, trashed) ?? []);
  }, [projects, sessions]);
  const cloudGuest = useIsKnownCloudGuest();
  const [status, setStatus] = useState<WorkspaceStatus | null>(null);
  const [authRequired, setAuthRequired] = useState(() => isKnownCloudGuest());
  const [catalogLoaded, setCatalogLoaded] = useState(() => Boolean(initialCachedCatalog.current));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [navigationError, setNavigationError] = useState<{ message: string } | null>(null);
  const [connectionCheck, setConnectionCheck] = useState(0);
  const [statusRead, setStatusRead] = useState({ attempt: 0, error: '' });
  const [catalogRead, setCatalogRead] = useState({ attempt: 0, error: '' });
  const connectionError = statusRead.error || catalogRead.error;
  const checkingConnection = statusRead.attempt < connectionCheck || catalogRead.attempt < connectionCheck;
  const retryConnection = useCallback(() => setConnectionCheck(value => value + 1), []);
  const refreshWorkspaceCatalog = useRef<((delay: number) => void) | null>(null);
  const refreshWorkspaceStatus = useRef<((delay: number) => void) | null>(null);
  const hadActiveAgentTurnRef = useRef(false);
  const knownCatalog = useRef<readonly SavedProject[] | null>(null);
  const acting = useRef(false);
  const pendingSession = useRef<{ key: string; id: string } | null>(null);
  // Once a project is known, resolving its session does not change the read scope.
  const sessionWithoutProject = effectiveProjectId ? undefined : sessionId;
  useEffect(() => {
    acting.current = false;
    setBusy(false);
    setStatus(null);
    setError('');
    setNavigationError(null);
    setStatusRead(previous => previous.error ? { ...previous, error: '' } : previous);
    if (effectiveProjectId && knownCatalog.current && !knownCatalog.current.some(project => project.id === effectiveProjectId)) {
      refreshWorkspaceCatalog.current?.(0);
    }
  }, [effectiveProjectId, sessionWithoutProject]);
  const request = useCallback(<T,>(path: string, init?: RequestInit) => motionApi<T>(path, init, effectiveProjectId), [effectiveProjectId]);
  const updateCatalog = useCallback((catalog: ProjectCatalog) => {
    if (!hasProjectCatalog(catalog)) return;
    // The catalog keeps project order; opening a project must not move its sidebar row.
    const ordered = catalog.projects;
    knownCatalog.current = ordered;
    setActiveProjectId(catalog.activeId ?? null);
    setProjects(previous => JSON.stringify(previous) === JSON.stringify(ordered) ? previous : ordered);
    const nextSessions = [...(Array.isArray(catalog.sessions) ? catalog.sessions : [])].sort((a, b) => (b.openedAt ?? b.createdAt ?? 0) - (a.openedAt ?? a.createdAt ?? 0));
    setSessions(previous => JSON.stringify(previous) === JSON.stringify(nextSessions) ? previous : nextSessions);
    writeSwrCache('private', WORKSPACE_CATALOG_CACHE_KEY, {
      activeId: catalog.activeId,
      projects: ordered,
      sessions: nextSessions,
      activeSessionId: catalog.activeSessionId,
    });
  }, []);
  useEffect(() => {
    if (navigate === navigateWorkspace || externalHistoryGuard) return;
    initializeWorkspaceHistory();
    let previousUrl = location.href, previousIndex = workspaceHistoryIndex(), previousSession = workspaceHistorySession();
    let cancelled = false, generation = 0;
    let restoringUrl: string | null = null;
    const accepted = () => { previousUrl = location.href; previousIndex = workspaceHistoryIndex(); previousSession = workspaceHistorySession(); generation++; };
    const restore = async () => {
      const target = location.href, targetIndex = workspaceHistoryIndex(), attempt = ++generation;
      if (target === restoringUrl) {
        restoringUrl = null;
        writeWorkspaceHistory(target, true);
        return;
      }
      const previous = new URL(previousUrl), next = new URL(target);
      const sameProject = requestedProject(next.search, next.hash, next.pathname) === requestedProject(previous.search, previous.hash, previous.pathname)
        && next.searchParams.get('session') === previous.searchParams.get('session');
      try {
        if (acting.current) throw new Error(t('Switching projects. Please try again shortly.'));
        // Page switches preserve the mounted editor. Leaving a busy template
        // library or replacing the project still uses the existing save guard.
        if (!sameProject || (readWorkspacePage(previous.search, previous.hash, previous.pathname).templates && !readWorkspacePage(next.search, next.hash, next.pathname).templates)) await waitForSaves();
        if (cancelled || attempt !== generation || location.href !== target) return;
        setNavigationError(null);
        if (sameProject) writeWorkspaceHistory(target, true);
        else navigate(target, true);
      } catch (err) {
        if (cancelled || attempt !== generation || location.href !== target) return;
        // Restore our entry without truncating Forward history. Older/external
        // entries have no index, so replace only that unknown entry as a fallback.
        if (previousSession === workspaceHistorySession() && previousIndex !== null && targetIndex !== null && previousIndex !== targetIndex) {
          restoringUrl = previousUrl;
          history.go(previousIndex - targetIndex);
        }
        else writeWorkspaceHistory(previousUrl, true);
        setNavigationError({ message: (err as Error).message });
      }
    };
    window.addEventListener(WORKSPACE_LOCATION_CHANGED, accepted);
    window.addEventListener('popstate', restore);
    return () => { cancelled = true; window.removeEventListener(WORKSPACE_LOCATION_CHANGED, accepted); window.removeEventListener('popstate', restore); };
  }, [navigate, projectId, sessionId, waitForSaves, externalHistoryGuard]);
  // The project list belongs to the workspace. Keep its in-flight read and refresh
  // schedule when switching between projects in the same mounted workspace.
  const editingProject = Boolean(effectiveProjectId);
  useEffect(() => {
    if (cloudGuest) {
      setAuthRequired(true);
      setCatalogLoaded(false);
      setProjects([]);
      setActiveProjectId(null);
      setSessions([]);
      setCatalogRead({ attempt: connectionCheck, error: '' });
      refreshWorkspaceCatalog.current = null;
      return;
    }
    const controller = new AbortController();
    const openedAt = Date.now();
    const refreshCatalog = watchWorkspaceRead(controller.signal, async () => {
      if (isKnownCloudGuest()) return Infinity;
      const accountEpoch = getPrivateCacheEpoch();
      let catalog: ProjectCatalog;
      try {
        catalog = await motionApi<ProjectCatalog>('/projects', { signal: controller.signal, priority: editingProject ? 'low' : 'auto' });
        if (!hasProjectCatalog(catalog) && !controller.signal.aborted && accountEpoch === getPrivateCacheEpoch()) {
          catalog = await motionApi<ProjectCatalog>('/projects', {
            signal: controller.signal,
            priority: editingProject ? 'low' : 'auto',
            cache: 'no-store',
          });
        }
        if (!hasProjectCatalog(catalog)) {
          throw new Error('Workspace returned an invalid project catalog');
        }
      } catch (err) {
        if ((err as { name?: string } | null)?.name === 'AbortError') return 0;
        const status = (err as { status?: number } | null)?.status;
        if (status === 401) {
          if (!controller.signal.aborted) {
            setAuthRequired(true);
            setCatalogLoaded(false);
            setCatalogRead({ attempt: connectionCheck, error: '' });
          }
          return Infinity;
        }
        throw err;
      }
      if (controller.signal.aborted) return Infinity;
      if (accountEpoch !== getPrivateCacheEpoch()) return 0;
      setAuthRequired(false);
      setCatalogLoaded(true);
      updateCatalog(catalog);
      const awaitingArtifact = sessionWithoutProject
        && !isStandaloneSpaPath(studioPathname(), location.search, location.hash)
        && !isNotFoundSpaPath(studioPathname(), location.search, location.hash);
      if (awaitingArtifact) {
        const saved = catalog.sessions?.find(item => item.id === sessionWithoutProject);
        const session = saved && availableSession(saved, new Set(catalog.projects.filter(project => project.trashedAt).map(project => project.id)));
        const generated = session?.artifacts.find(item => item.id === session.activeArtifactId) ?? session?.artifacts.at(-1);
        if (generated && !acting.current) {
          navigate(sessionHref(sessionWithoutProject!, generated.projectId, true), true);
          return Infinity;
        }
        // Poll quickly for the first result, then cap the cost of an empty draft.
        return Date.now() - openedAt < 30_000 ? activeWorkspaceInterval : 15_000;
      }
      return 60_000;
    }, error => setCatalogRead({ attempt: connectionCheck, error }));

    refreshWorkspaceCatalog.current = refreshCatalog;
    return () => {
      controller.abort();
      refreshWorkspaceCatalog.current = null;
    };
  }, [cloudGuest, editingProject, sessionWithoutProject, updateCatalog, connectionCheck, navigate]);

  useEffect(() => {
    if (cloudGuest) {
      setAuthRequired(true);
      setStatus(null);
      setStatusRead({ attempt: connectionCheck, error: '' });
      return;
    }
    const controller = new AbortController();
    const refreshStatus = watchWorkspaceRead(controller.signal, async () => {
      if (isKnownCloudGuest()) return Infinity;
      const accountEpoch = getPrivateCacheEpoch();
      let data: WorkspaceStatus;
      try {
        data = await request<WorkspaceStatus>(workspaceStatusPath, { signal: controller.signal });
      } catch (err) {
        if ((err as { name?: string } | null)?.name === 'AbortError') return 0;
        const statusCode = (err as { status?: number } | null)?.status;
        if (statusCode === 401) {
          if (!controller.signal.aborted) {
            setAuthRequired(true);
            setStatus(null);
            setStatusRead({ attempt: connectionCheck, error: '' });
          }
          return Infinity;
        }
        if (
          effectiveProjectId
          && allowUnscopedStatusFallbackRef.current
          && (statusCode === 404 || statusCode === 400 || statusCode === 403)
        ) {
          if (!controller.signal.aborted) {
            setStaleProjectId(effectiveProjectId);
            setStatusRead({ attempt: connectionCheck, error: '' });
            onStaleProjectIdRef.current?.(effectiveProjectId);
          }
          return Infinity;
        }
        throw err;
      }
      if (controller.signal.aborted) return Infinity;
      if (accountEpoch !== getPrivateCacheEpoch()) return 0;
      if (effectiveProjectId && data.projectId !== effectiveProjectId && !acting.current && !allowUnscopedStatusFallbackRef.current) {
        throw new Error('项目状态与当前页面不匹配，请重新打开对应项目。');
      }
      setAuthRequired(false);
      setStatus(data);
      const agentActive = Boolean(data.activeAgentTurn);
      if (hadActiveAgentTurnRef.current && !agentActive) {
        refreshWorkspaceCatalog.current?.(0);
      }
      hadActiveAgentTurnRef.current = agentActive;
      const exporting = data.exportJob?.state === 'pending' || data.exportJob?.state === 'running';
      // Save notifications and render events handle changes in the active editor.
      // Keep a bounded reconciliation for missed events and non-editor views.
      return exporting || agentActive ? activeWorkspaceInterval : 120_000;
    }, error => setStatusRead({ attempt: connectionCheck, error }));
    refreshWorkspaceStatus.current = refreshStatus;

    // Local writes and server-backed history both update the project save store.
    let savedAt = getStudioSaveSnapshot(effectiveProjectId ?? null).savedAt;
    const unsubscribeSaves = subscribeStudioSaves(() => {
      const next = getStudioSaveSnapshot(effectiveProjectId ?? null).savedAt;
      if (next === savedAt) return;
      savedAt = next;
      refreshStatus(activeWorkspaceInterval);
    });
    const unsubscribeActivity = subscribeProjectActivity((id, event) => {
      if (id !== effectiveProjectId) return;
      if (event === 'catalog-changed') { refreshWorkspaceCatalog.current?.(0); return; }
      if (event === 'reconnected') {
        refreshStatus(0);
        refreshWorkspaceCatalog.current?.(0);
      } else if (event === 'render-updated' || event === 'history-changed') {
        refreshStatus(activeWorkspaceInterval);
      }
    });
    const refreshForAccount = () => {
      if (isKnownCloudGuest()) return;
      refreshStatus(0);
      refreshWorkspaceCatalog.current?.(0);
    };
    const handleAccountChanged = () => {
      knownCatalog.current = null;
      hadActiveAgentTurnRef.current = false;
      setStatus(null);
      setProjects([]);
      setActiveProjectId(null);
      setSessions([]);
      setAuthRequired(isKnownCloudGuest());
      setCatalogLoaded(false);
      // A scope clear can be caused by the very 401 this watcher is processing.
      // Do not schedule another private read until there is a scope or an explicit
      // account event; otherwise a denied local read could immediately retry forever.
      if (getPrivateSwrIdentity()) refreshForAccount();
    };
    const handleFocus = () => {
      if (isKnownCloudGuest() || document.hidden || !effectiveProjectId) return;
      refreshStatus(0);
    };
    const unsubscribeAccount = subscribePrivateCacheInvalidation(handleAccountChanged);
    window.addEventListener('motion:account-changed', refreshForAccount);
    window.addEventListener('focus', handleFocus);
    return () => {
      controller.abort();
      refreshWorkspaceStatus.current = null;
      unsubscribeSaves();
      unsubscribeActivity();
      unsubscribeAccount();
      window.removeEventListener('motion:account-changed', refreshForAccount);
      window.removeEventListener('focus', handleFocus);
    };
  }, [cloudGuest, effectiveProjectId, request, connectionCheck, sessionWithoutProject]);

  const transition = useCallback(async (path?: string, options?: { instruction?: string; mode?: string; templateId?: string; projectId?: string; requestId?: string; refShareId?: string }, route: { session?: boolean; artifactSessionId?: string; revealArtifact?: boolean; existing?: OpenTarget } = {}) => {
    if (acting.current) return false;
    acting.current = true; setBusy(true); setError('');
    const submission = captureSubmissionOwner();
    try {
      await waitForSaves();
      if (!submission.current()) return false;
      if (!path) { navigate('/'); return true; }
      if (path === '/projects' && !options?.instruction) {
        const target = newMotionTarget();
        if (target) { location.assign(publicUrl(target)); return true; }
      }
      // A supporting cloud server checks the source and activates the target in one request.
      if (route.existing && navigate !== navigateWorkspace && document.head.querySelector('meta[name="openmotion-runtime"][data-editor-open="1"]')) {
        const opened = await request<OpenedPreview>(path + '?view=editor', { method: 'POST', ...jsonBody(options ?? {}) });
        const target = route.existing;
        if ((target.projectId && target.projectId !== opened.projectId) || (target.sessionId && target.sessionId !== opened.sessionId)) {
          throw new Error('项目状态与当前页面不匹配，请重新打开对应项目。');
        }
        const resolved = opened.projectId
          ? confirmedRoute(opened, opened.projectId, target.sessionId ?? null)
          : target.sessionId && opened.artifact === null ? { sessionId: target.sessionId } : null;
        if (!opened.sessionId && !opened.projectId) throw new Error('项目链接无效');
        const href = opened.sessionId
          ? sessionHref(opened.sessionId, opened.projectId, Boolean(route.session && opened.projectId && (route.revealArtifact ?? true)))
          : projectHref(opened.projectId!);
        clearAuthPendingDraft();
        if (opened.projectId) setActiveProjectId(opened.projectId);
        navigate(href, false, resolved ?? undefined);
        return true;
      }
      const current = await request<WorkspaceStatus>(workspaceStatusPath);
      if (effectiveProjectId && current.projectId !== effectiveProjectId) throw new Error('当前项目已切换，请刷新后重试。');
      if (!submission.current()) return false;
      const next = await request<WorkspaceStatus>(path, {
        method: 'POST', ...jsonBody({ expectedRevision: current.revision, expectedProjectId: current.projectId, ...options }),
      });
      if (options?.instruction) { try { localStorage.removeItem('motion.home.draft.v1'); } catch {} }
      clearAuthPendingDraft();
      navigate(route.session && next.sessionId ? sessionHref(next.sessionId, next.projectId, route.revealArtifact ?? true) : projectHref(next.projectId));
      return true;
    } catch (err) {
      const apiErr = err as MotionApiError;
      if (apiErr.status === 401 && (apiErr.errorCode === 'auth_required' || apiErr.code === 'UNAUTHORIZED')) {
        const draft = submission.save({
          action: options?.templateId ? 'use_template' : 'create_project',
          templateId: options?.templateId,
          instruction: options?.instruction,
          projectId: options?.projectId ?? effectiveProjectId,
          artifactSessionId: route.artifactSessionId,
          idempotencyKey: options?.requestId,
        }, apiErr);
        notifyAuthRecovery({ kind: 'auth_required', status: 401, message: apiErr.message, draft });
      }
      setError((err as Error).message);
      return false;
    }
    finally { acting.current = false; setBusy(false); }
  }, [waitForSaves, effectiveProjectId, request, navigate]);
  const open = useCallback((kind: 'templates' | 'projects', id: string) => {
    if (kind === 'templates') {
      rememberActiveTemplateAttribution({ templateId: id, hookOrigin: 'template_open' });
    } else {
      const targetProject = projectsRef.current.find(item => item.id === id);
      syncTemplateAttributionForProject(targetProject ? { templateId: targetProject.templateId } : null);
    }
    const shareReferral = kind === 'templates' ? readV2ShareReferral() : {};
    return transition(
      `/${kind}/${encodeURIComponent(id)}/open`,
      shareReferral.refShareId ? shareReferral : undefined,
      { existing: kind === 'projects' ? { projectId: id } : undefined },
    );
  }, [transition]);
  const followActiveProject = useCallback((id: string) => navigate(projectHref(id), true), [navigate]);
  const create = useCallback((instruction?: string, requestId?: string) => {
    clearActiveTemplateAttribution();
    const payload: { instruction?: string; requestId?: string; refShareId?: string } = { ...readV2ShareReferral() };
    if (instruction?.trim()) payload.instruction = instruction.trim();
    if (requestId) payload.requestId = requestId;
    return transition('/projects', Object.keys(payload).length > 0 ? payload : undefined);
  }, [transition]);
  const home = useCallback(() => transition(), [transition]);
  const startSession = useCallback(async (instruction?: string, templateId?: string, mode: CreationMode = 'motion', requestId?: string) => {
    if (acting.current) return false;
    syncTemplateAttributionForProject(templateId ? { templateId, hookOrigin: 'start_session' } : null);
    acting.current = true; setBusy(true); setError('');
    const submission = captureSubmissionOwner();
    let createdId: string | undefined;
    const options = { mode, ...(instruction?.trim() ? { instruction: instruction.trim() } : {}), ...(templateId ? { templateId } : {}) };
    const key = JSON.stringify(options);
    const preserved = readAuthPendingDraft();
    const preservedId =
      requestId ??
      (preserved && preserved.templateId === templateId && preserved.instruction === (instruction?.trim() || undefined)
        ? preserved.idempotencyKey
        : undefined);
    if (pendingSession.current?.key !== key || (requestId && pendingSession.current.id !== requestId)) {
      pendingSession.current = { key, id: preservedId ?? crypto.randomUUID() };
    }
    try {
      await waitForSaves();
      if (!submission.current()) return false;
      if (!options.instruction && !templateId && mode === 'motion') {
        const target = newMotionTarget();
        if (target) { location.assign(publicUrl(target)); return true; }
      }
      const shareReferral = readV2ShareReferral();
      const created = await motionApi<{ sessionId: string; session: CreativeSession }>('/sessions', { method: 'POST', ...jsonBody({ ...options, ...shareReferral, id: pendingSession.current.id }) });
      createdId = created.sessionId;
      try { localStorage.removeItem('motion.home.draft.v1'); } catch {}
      clearAuthPendingDraft();
      const existing = created.session?.artifacts.find(item => item.id === created.session.activeArtifactId) ?? created.session?.artifacts[0];
      if (existing) { navigate(sessionHref(createdId, existing.projectId, true)); return true; }
      const current = await request<WorkspaceStatus>(workspaceStatusPath);
      if (!submission.current()) return false;
      const next = await request<WorkspaceStatus>(`/sessions/${createdId}/artifacts`, {
        method: 'POST',
        ...jsonBody({
          expectedRevision: current.revision,
          expectedProjectId: current.projectId,
          requestId: pendingSession.current.id,
          ...shareReferral,
          ...(templateId ? { templateId, projectType: 'template' } : {}),
        }),
      });
      navigate(sessionHref(createdId, next.projectId, true)); return true;
    } catch (err) {
      const apiErr = err as MotionApiError;
      if (apiErr.status === 401 && (apiErr.errorCode === 'auth_required' || apiErr.code === 'UNAUTHORIZED')) {
        const draft = submission.save({
          action: templateId ? 'use_template' : 'start_session',
          idempotencyKey: pendingSession.current?.id,
          artifactSessionId: createdId,
          templateId,
          instruction: instruction?.trim() || undefined,
        }, apiErr);
        notifyAuthRecovery({ kind: 'auth_required', status: 401, message: apiErr.message, draft });
      } else if (createdId) {
        try { sessionStorage.setItem(`opendesign.session-error:${createdId}`, (err as Error).message); } catch {}
        navigate(sessionHref(createdId)); return true;
      }
      setError((err as Error).message); return false;
    }
    finally { acting.current = false; setBusy(false); }
  }, [waitForSaves, request, navigate]);
  const openSession = useCallback((id: string, artifactProjectId?: string) => transition(`/sessions/${encodeURIComponent(id)}/open`, artifactProjectId ? { projectId: artifactProjectId } : undefined, { session: true, revealArtifact: Boolean(artifactProjectId), existing: { sessionId: id, projectId: artifactProjectId } }), [transition]);
  const createArtifact = useCallback((id: string, templateId?: string, requestId?: string) => {
    syncTemplateAttributionForProject(templateId ? { templateId, hookOrigin: 'create_artifact' } : null);
    const payload: { templateId?: string; requestId?: string; refShareId?: string } = { ...readV2ShareReferral() };
    if (templateId) payload.templateId = templateId;
    if (requestId) payload.requestId = requestId;
    return transition(`/sessions/${encodeURIComponent(id)}/artifacts`, Object.keys(payload).length > 0 ? payload : undefined, { session: true, artifactSessionId: id });
  }, [transition]);
  const renameItem = useCallback(async (
    id: string,
    title: string,
    kind: 'projects' | 'sessions',
    options?: {
      expectedTitle?: string;
      onConflict?: (conflict: RenameConflictInfo) => void;
      onAgentActive?: () => void;
      suppressConflictError?: boolean;
    },
  ) => {
    if (acting.current) return false;
    acting.current = true; setBusy(true); setError('');
    const expectedTitle = kind === 'projects'
      ? options?.expectedTitle ?? projectsRef.current.find(item => item.id === id)?.title
      : undefined;
    try {
      const body = expectedTitle !== undefined ? { title, expectedTitle } : { title };
      const updated = await motionApi<ProjectCatalog>(`/${kind}/${encodeURIComponent(id)}`, { method: 'PATCH', ...jsonBody(body) });
      if (hasProjectCatalog(updated)) updateCatalog(updated);
      else refreshWorkspaceCatalog.current?.(0);
      return true;
    } catch (err) {
      const apiErr = err as MotionApiError;
      const isAgentActive = kind === 'projects' && (
        apiErr.code === 'PROJECT_AGENT_ACTIVE'
        || apiErr.errorCode === 'PROJECT_AGENT_ACTIVE'
      );
      const isTitleConflict = kind === 'projects' && !isAgentActive && (
        apiErr.status === 409
        || apiErr.code === 'PROJECT_NAME_CONFLICT'
        || apiErr.code === 'VERSION_CONFLICT'
        || apiErr.message.startsWith('PROJECT_NAME_CONFLICT')
      );
      if (isAgentActive) {
        setError('Super Agent is updating this project. Wait for the run to finish before renaming.');
        options?.onAgentActive?.();
        refreshWorkspaceStatus.current?.(0);
        refreshWorkspaceCatalog.current?.(0);
      } else if (isTitleConflict) {
        const cloudTitle = typeof apiErr.details?.currentTitle === 'string' && apiErr.details.currentTitle.trim()
          ? apiErr.details.currentTitle
          : null;
        if (!options?.suppressConflictError) {
          setError('The project name changed. Reload it before renaming.');
        }
        options?.onConflict?.({ projectId: id, localTitle: title, cloudTitle, expectedTitle });
        refreshWorkspaceCatalog.current?.(0);
      } else {
        setError((err as Error).message);
      }
      return false;
    }
    finally { acting.current = false; setBusy(false); }
  }, [updateCatalog]);
  const rename = useCallback((
    id: string,
    title: string,
    options?: {
      expectedTitle?: string;
      onConflict?: (conflict: RenameConflictInfo) => void;
      onAgentActive?: () => void;
      suppressConflictError?: boolean;
    },
  ) => renameItem(id, title, 'projects', options), [renameItem]);
  const renameSession = useCallback((id: string, title: string) => renameItem(id, title, 'sessions'), [renameItem]);
  const clearError = useCallback(() => { setError(''); }, []);
  const refreshCatalog = useCallback(() => { refreshWorkspaceCatalog.current?.(0); }, []);
  const activeProjects = useMemo(() => displayedProjects.filter(project => !project.trashedAt), [displayedProjects]);
  const trashedProjects = useMemo(() => displayedProjects.filter(project => Boolean(project.trashedAt)), [displayedProjects]);
  const currentSession = useMemo(() => visibleSessions.find(item => item.id === sessionId), [visibleSessions, sessionId]);
  return { projects: activeProjects, activeProjectId, trashedProjects, sessions: visibleSessions, session: currentSession, status, authRequired, catalogLoaded, busy, actingRef: acting, navigationError, connectionError, error: error || connectionError, errorSource: error ? 'operation' as const : 'connection' as const, checkingConnection, retryConnection, open, followActiveProject, create, home, rename, startSession, openSession, createArtifact, renameSession, clearError, refreshCatalog };
}
