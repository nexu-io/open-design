import { reportSignInClick } from './pageTracking';
import { buildLoginUrl } from './AccountSettings';
import { navigateToHostedLogin } from './accountLogin';
import { currentReturnToPath, type AuthRecoveryDetail } from './authRecoveryStore';
import { isolatedPreviewOrigin, preparePreviewLease, type PreparedPreviewLease } from "../player/lib/previewLease";
import { EditorOpeningHeadContext, InitialPreviewLeaseContext, useStudioHost } from "./StudioHost";
import { Button } from 'open-design-ui/button';
import { lazyWithChunkReload } from '../utils/chunkReload';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useInRouterContext, useLocation } from 'react-router';
import { useI18n } from '../i18n/I18n';
import { WorkspaceFrame, WorkspaceMenuButton, useWorkspaceChrome } from './WorkspaceFrame';
import { requestedProject, validWorkspaceProject, type WorkspaceRoute } from './workspaceRouting';
import { parseProjectIdFromHash } from '../utils/projectRouting';
import { resolveWorkspaceRoute } from './resolveWorkspaceRoute';
import { preloadMotionProjectEditor } from './MotionProjectEditor';
import { readEditorLoadingLayout, type EditorLoadingLayout } from './EditorLoading';
import { getCachedCloudDisklessMode, isKnownCloudGuest } from '../utils/cloudRuntime';
import { EditorOpeningGateHost, SuspenseOpeningGateMarker } from './editorOpeningGate';
import { RecoveryScreen } from '../components/RecoveryScreen';
import { trackMotion } from './tracking';
import { trackV2WorkLoadFinished } from './trackingV2';
import { sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import { flushStudioPendingEdits } from '../utils/studioPendingEdits';
import { writeWorkspaceHistory } from '../utils/workspaceHistory';
import { editorProjectIdFromPath, isNotFoundSpaPath, isStandaloneSpaPath } from '../../../shared/spa-routes';
import { StudioRouterProvider } from '../router/createAppRouter';
import { peekCachedGateway } from './gatewayClient';
import { useMediaCatalog } from './useMediaCatalog';
import { readWorkspacePage, unresolvedCreateSceneId } from './workspacePageRouting';
import { installUpgradeIntentResume } from './upgradeIntent';
import { publicUrl, studioHref } from '../utils/publicBase';
import { RiLockLine, RiLoginBoxLine, RiWifiOffLine } from "open-design-ui/icons";

// The host registers its full save guard once mounted. Drain listeners even before registration.
async function waitForSaves() {
  const result = await flushStudioPendingEdits();
  if (result.status !== 'clean') throw result.error;
}

const LazyArtifactViewer = lazyWithChunkReload(() =>
  import('./ArtifactViewer').then(module => ({ default: module.ArtifactViewer })),
);

type MotionRouteError =
  | { kind: 'auth_required'; sessionExpired: boolean }
  | { kind: 'auth_unavailable' }
  | { kind: 'workspace_not_found' }
  | { kind: 'generic'; message: string };

function classifyRouteError(err: unknown): MotionRouteError {
  const apiErr = err as Error & {
    status?: number;
    authRecovery?: AuthRecoveryDetail;
  };
  const message = apiErr?.message || 'Workspace connection failed';
  if (apiErr?.authRecovery?.kind === 'auth_required' || apiErr?.status === 401) {
    return {
      kind: 'auth_required',
      sessionExpired: Boolean(apiErr?.authRecovery?.sessionExpired ?? (apiErr as { sessionExpired?: boolean }).sessionExpired),
    };
  }
  if (apiErr?.authRecovery?.kind === 'auth_unavailable') {
    return { kind: 'auth_unavailable' };
  }
  if (apiErr?.status === 404 && /not found in this workspace/i.test(message)) {
    return { kind: 'workspace_not_found' };
  }
  return { kind: 'generic', message };
}

/** Resolve the native service before mounting any editor that could read or save files. */
export function MotionApp() {
  // An upgrade remembered across a sign-in finished elsewhere (header, Settings) opens the plans dialog once.
  useEffect(() => { installUpgradeIntentResume(); }, []);
  const inRouter = useInRouterContext();
  if (!inRouter) {
    return (
      <StudioRouterProvider>
        <MotionAppContent />
      </StudioRouterProvider>
    );
  }
  return <MotionAppContent />;
}

function lookupTarget(projectId: string | null, sessionId: string | null) {
  if (projectId !== null) return `project:${projectId}`;
  return sessionId === null ? null : `session:${sessionId}`;
}

function locationTarget() {
  return lookupTarget(requestedProject(location.search, location.hash, location.pathname), new URLSearchParams(location.search).get('session'));
}

function MotionAppContent() {
  const { t } = useI18n();
  const host = useStudioHost();
  const routerLocation = useLocation();
  const editorId = editorProjectIdFromPath(routerLocation.pathname);
  const [previousEditorId, setPreviousEditorId] = useState(editorId);
  const [route, setRoute] = useState(() => ({
    projectId: editorId ?? requestedProject(routerLocation.search, routerLocation.hash),
    sessionId: new URLSearchParams(routerLocation.search).get('session'),
  }));
  const { projectId, sessionId } = route;
  const pendingCreateScene = unresolvedCreateSceneId(routerLocation.search, routerLocation.hash, routerLocation.pathname);
  const dynamicRouteCatalog = useMediaCatalog(Boolean(pendingCreateScene));
  const routeCapabilities = dynamicRouteCatalog.catalog?.capabilities ?? peekCachedGateway()?.capabilities;
  const resolvingDynamicCreate = Boolean(pendingCreateScene && !routeCapabilities && !dynamicRouteCatalog.failed);
  const settingsPage = isStandaloneSpaPath(routerLocation.pathname, routerLocation.search, routerLocation.hash, routeCapabilities)
    || (!resolvingDynamicCreate && isNotFoundSpaPath(routerLocation.pathname, routerLocation.search, routerLocation.hash));
  const [libraryOnly, setLibraryOnly] = useState(
    () =>
      readWorkspacePage(routerLocation.search, routerLocation.hash, routerLocation.pathname).templates &&
      projectId === null &&
      !sessionId,
  );
  const [ready, setReady] = useState<(WorkspaceRoute & { previewLease?: PreparedPreviewLease }) | null>(null);
  const previewScope = useMemo(() => {
    if (ready?.previewLease) return ready.previewLease;
    const id = ready?.artifact?.projectId;
    const origin = isolatedPreviewOrigin();
    return id && origin ? preparePreviewLease(id, origin) : undefined;
  }, [ready]);
  const [routeError, setRouteError] = useState<MotionRouteError | null>(null);
  const [attempt, retry] = useState(0);
  const surface = useRef<HTMLDivElement>(null);
  const [loadingLayout, setLoadingLayout] = useState<EditorLoadingLayout | null>(null);
  // Asset cards push history directly. Keep a mounted editor until WorkspaceFrame
  // authorizes the change. A pending lookup can be replaced immediately.
  const switchingProject = Boolean(editorId && ready?.artifact && editorId !== ready.artifact.projectId);
  if (previousEditorId !== editorId) {
    setPreviousEditorId(editorId);
    if (editorId && !ready?.artifact && editorId !== projectId) {
      setReady(null);
      setRouteError(null);
      setLibraryOnly(false);
      setRoute({ projectId: editorId, sessionId: new URLSearchParams(routerLocation.search).get('session') });
    }
  }
  const resolvingRoute = !ready && !routeError;
  const onNavigate = useCallback((targetHref?: string, opened?: WorkspaceRoute) => {
    setLoadingLayout(getCachedCloudDisklessMode() ? null : readEditorLoadingLayout(surface.current));
    const target = new URL(studioHref(targetHref ? new URL(targetHref, location.origin).href : location.href));
    const nextPage = readWorkspacePage(target.search, target.hash, target.pathname);
    setReady(opened ?? null);
    setRouteError(null);
    setLibraryOnly(nextPage.templates);
    const next = {
      projectId: editorProjectIdFromPath(target.pathname) ?? requestedProject(target.search, target.hash),
      sessionId: target.searchParams.get('session'),
    };
    // A guarded POP may already have started this lookup in the render above.
    setRoute(current => resolvingRoute && current.projectId === next.projectId && current.sessionId === next.sessionId ? current : next);
  }, [resolvingRoute]);
  const view = useRef({ id: crypto.randomUUID(), started: performance.now(), sent: false });
  useEffect(() => {
    if (view.current.sent || (!ready && !routeError && !libraryOnly)) return;
    view.current.sent = true;
    const embedded = new URLSearchParams(location.search).get('embed') === '1';
    if (ready || libraryOnly) void trackMotion('page_view', { page_name: 'studio', view_id: view.current.id, embedded, has_project: Boolean(ready?.artifact) });
    if (routeError && routeError.kind !== 'auth_required') {
      const durationMs = Math.min(86_400_000, Math.max(0, Math.round(performance.now() - view.current.started)));
      void trackMotion('studio_load_result', {
        load_id: view.current.id,
        outcome: 'failure',
        embedded,
        duration_ms: durationMs,
      });
    }
  }, [projectId, sessionId, ready, routeError, libraryOnly]);
  const v2RouteAttemptKey = `${projectId ?? ''}:${sessionId ?? ''}:${attempt}`;
  const v2RouteLoadRef = useRef<{
    key: string;
    loadId: string;
    started: number;
    reported: boolean;
  }>({ key: v2RouteAttemptKey, loadId: crypto.randomUUID(), started: performance.now(), reported: false });
  const v2LastReportedRouteErrorRef = useRef<MotionRouteError | null>(null);
  if (v2RouteLoadRef.current.key !== v2RouteAttemptKey) {
    v2RouteLoadRef.current = {
      key: v2RouteAttemptKey,
      loadId: crypto.randomUUID(),
      started: performance.now(),
      reported: false,
    };
  }
  useEffect(() => {
    if (!routeError || routeError.kind === 'auth_required' || settingsPage || libraryOnly) return;
    const currentAttempt = v2RouteLoadRef.current;
    if (currentAttempt.reported || routeError === v2LastReportedRouteErrorRef.current) return;
    const v2WorkId = sanitizeV2EntityId(projectId);
    if (!v2WorkId) return;
    currentAttempt.reported = true;
    v2LastReportedRouteErrorRef.current = routeError;
    const durationMs = Math.min(86_400_000, Math.max(0, Math.round(performance.now() - currentAttempt.started)));
    const failureCode = routeError.kind === 'workspace_not_found' ? 'not_found' : 'network_error';
    const failureCategory = routeError.kind === 'workspace_not_found' ? 'user' : 'upstream';
    trackV2WorkLoadFinished(
      {
        load_id: currentAttempt.loadId,
        work_id: v2WorkId,
        load_scene: 'studio_preview',
        is_owner_view: true,
        outcome: 'failure',
        failure_code: failureCode,
        failure_category: failureCategory,
        duration_ms: durationMs,
      },
      { studio: 'motion', workType: 'motion', traceId: currentAttempt.loadId },
    );
  }, [v2RouteAttemptKey, projectId, routeError, settingsPage, libraryOnly]);
  const settingsPageRef = useRef(settingsPage);
  settingsPageRef.current = settingsPage;
  useEffect(() => {
    const onAccountChanged = () => {
      setReady(null);
      setRouteError(null);
      if (settingsPageRef.current && isKnownCloudGuest()) return;
      retry(value => value + 1);
    };
    window.addEventListener('motion:account-changed', onAccountChanged);
    return () => window.removeEventListener('motion:account-changed', onAccountChanged);
  }, []);
  useEffect(() => {
    if (ready || settingsPage || resolvingDynamicCreate) return;
    const controller = new AbortController();
    // onNavigate can start a lookup before history reaches its target.
    const initial = locationTarget();
    const target = lookupTarget(projectId, sessionId);
    const superseded = () => {
      if (controller.signal.aborted) return true;
      if (target === null) return false;
      const current = locationTarget();
      return current !== initial && current !== target;
    };
    let previewLease: PreparedPreviewLease | undefined;
    setRouteError(null);
    async function resolve() {
      const resolved = await resolveWorkspaceRoute(projectId, sessionId, libraryOnly, controller.signal);
      if (!resolved || superseded()) return;
      if (resolved.artifact) {
        const url = new URL(location.href);
        const encodedProject = encodeURIComponent(resolved.artifact.projectId);
        url.pathname = `/editor/${encodedProject}`;
        url.searchParams.delete('page');
        url.searchParams.delete('project');
        url.searchParams.set('session', resolved.sessionId);
        if (!url.hash.startsWith(`#project/${encodedProject}`)) url.hash = `project/${encodedProject}`;
        writeWorkspaceHistory(url, true);
      }
      setReady({ ...resolved, previewLease });
    }
    void resolve().catch(err => {
      if (superseded()) return;
      controller.abort();
      setRouteError(classifyRouteError(err));
    });
    if (projectId && validWorkspaceProject(projectId) && (sessionId === null || validWorkspaceProject(sessionId))
      && new URLSearchParams(location.search).get('templates') !== '1') {
      // Start the small route and grant requests before the editor chunks fill the connection.
      const origin = isolatedPreviewOrigin();
      if (origin) previewLease = preparePreviewLease(projectId, origin, controller.signal);
      preloadMotionProjectEditor();
      void host?.preloadEditorHost?.().catch(() => {}); // The mounted host retries the import.
    }
    return () => controller.abort();
  }, [route, attempt, libraryOnly, settingsPage, resolvingDynamicCreate]);
  const closeLibrary = () => {
    setLibraryOnly(false);
  };
  const onInvalidProject = useCallback((staleId: string) => {
    setRoute(previous => (previous.projectId === staleId ? { ...previous, projectId: null } : previous));
    setReady(previous => (previous?.artifact?.projectId === staleId ? null : previous));
    if (typeof window === 'undefined') return;
    const url = new URL(studioHref());
    if (!isStandaloneSpaPath(url.pathname, url.search, url.hash) && !isNotFoundSpaPath(url.pathname, url.search, url.hash)) {
      return;
    }
    let changed = false;
    if (url.searchParams.get('project') === staleId) {
      url.searchParams.delete('project');
      changed = true;
    }
    if (parseProjectIdFromHash(url.hash) === staleId) {
      url.hash = '';
      changed = true;
    }
    if (changed) {
      writeWorkspaceHistory(url, true);
    }
  }, []);
  const shellLoading = !ready && !routeError && !libraryOnly && !settingsPage;
  return <WorkspaceFrame waitForSaves={waitForSaves} switchingProject={switchingProject} projectId={ready?.artifact?.projectId ?? (routeError ? undefined : projectId ?? undefined)}
    sessionId={libraryOnly ? undefined : ready?.sessionId ?? sessionId ?? undefined} onNavigate={onNavigate}
    onInvalidProject={onInvalidProject}
    blocked={shellLoading || switchingProject} onLibraryClose={libraryOnly ? closeLibrary : undefined}>
    <div ref={surface} className="motion-project-surface">
      <EditorOpeningGateHost
        layout={loadingLayout}
        shellLoading={shellLoading}
        suppressed={Boolean(routeError) || libraryOnly || settingsPage}
        targetProjectId={ready?.artifact?.projectId ?? null}
      >
        {routeError?.kind === 'auth_required' ? (
          <ProjectAuthRequiredScreen sessionExpired={routeError.sessionExpired} />
        ) : routeError?.kind === 'auth_unavailable' ? (
          <ProjectAuthUnavailableScreen onRetry={() => retry(value => value + 1)} />
        ) : routeError?.kind === 'workspace_not_found' ? (
          <ProjectWorkspaceNotFoundScreen onRetry={() => retry(value => value + 1)} />
        ) : routeError ? (
          <>
            <div className="motion-home-navigation"><WorkspaceMenuButton /></div>
            <RecoveryScreen title={t('Could not open project')} message={routeError.message}>
              <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={() => retry(value => value + 1)}>{t('Retry')}</Button>
              <a className="om-button" href="/editor">{t('Open active project')}</a>
            </RecoveryScreen>
          </>
        ) : ready ? ready.artifact ? (
            <InitialPreviewLeaseContext.Provider value={previewScope}>
              <EditorOpeningHeadContext.Provider value={ready.openingHead}>
                <Suspense fallback={<SuspenseOpeningGateMarker />}><LazyArtifactViewer key={ready.artifact.projectId} artifact={ready.artifact} /></Suspense>
              </EditorOpeningHeadContext.Provider>
            </InitialPreviewLeaseContext.Provider>
          ) : <div className="motion-route-state"><WorkspaceMenuButton />{t('Create a project with your Agent to start editing.')}</div>
          : libraryOnly ? <TemplateLibraryLanding /> : null}
      </EditorOpeningGateHost>
    </div>
  </WorkspaceFrame>;
}

function ProjectAuthRequiredScreen({ sessionExpired }: { sessionExpired: boolean }) {
  const { t } = useI18n();
  const handleSignIn = () => {
    const hookId = sessionExpired ? 'session_expired_401' : 'onboarding_signin';
    const returnTo = currentReturnToPath();
    const loginUrl = buildLoginUrl(returnTo, reportSignInClick(hookId, 'entitlement_gate'));
    void navigateToHostedLogin(loginUrl, { hookId });
  };
  return (
    <>
      <div className="motion-home-navigation"><WorkspaceMenuButton /></div>
      <section className="om-recovery-screen" data-testid="project-auth-required">
        <div className="om-recovery-surface">
          <div className="om-recovery-content">
            <RiLockLine size={32} />
            <h1 className="om-title">
              {t(sessionExpired ? 'Sign in again to open this project' : 'Sign in to open this project')}
            </h1>
            <p className="om-muted">
              {t(
                sessionExpired
                  ? 'Your session has expired. Sign in again to open this project.'
                  : 'Sign in with OpenDesign to open this project.',
              )}
            </p>
            <div className="om-recovery-actions">
              <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={handleSignIn}>
                <RiLoginBoxLine size={16} />
                {t(sessionExpired ? 'Sign in again' : 'Sign in with OpenDesign')}
              </Button>
              <a className="om-button" href="/explore">{t('Explore')}</a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function ProjectAuthUnavailableScreen({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <div className="motion-home-navigation"><WorkspaceMenuButton /></div>
      <section className="om-recovery-screen" data-testid="project-auth-unavailable">
        <div className="om-recovery-surface">
          <div className="om-recovery-content">
            <RiWifiOffLine size={32} />
            <p className="om-muted">
              {t('Temporarily unable to verify your login status. Your session and drafts are preserved — please retry shortly.')}
            </p>
            <div className="om-recovery-actions">
              <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={onRetry}>
                {t('Retry')}
              </Button>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function ProjectWorkspaceNotFoundScreen({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  const { openAccountSettings } = useWorkspaceChrome();
  return (
    <>
      <div className="motion-home-navigation"><WorkspaceMenuButton /></div>
      <section className="om-recovery-screen" data-testid="project-workspace-not-found">
        <div className="om-recovery-surface">
          <div className="om-recovery-content">
            <span className="motion-loading-mark om-recovery-mark" aria-hidden="true" />
            <h1 className="om-title">{t('Project not in current workspace')}</h1>
            <p className="om-muted">
              {t('This project is not in your current workspace. Switch workspaces or accounts in Account settings, then try again.')}
            </p>
            <div className="om-recovery-actions">
              {openAccountSettings && (
                <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={openAccountSettings}>
                  {t('Account settings')}
                </Button>
              )}
              <Button size="sm" variant="ghost" className="om-button h-auto" onClick={onRetry}>
                {t('Retry')}
              </Button>
              <a className="om-button" href="/explore">{t('Explore')}</a>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function TemplateLibraryLanding() {
  const { t } = useI18n();
  const { openLibrary } = useWorkspaceChrome();
  return <div className="motion-route-state"><WorkspaceMenuButton /><h1>{t('Template library')}</h1>
    <Button variant="plain" className="motion-button" onClick={event => openLibrary(event.currentTarget)}>{t('View all templates')}</Button>
  </div>;
}
