import { wasStartupHidden } from '../utils/initialPageLoad';
import { WorkspaceSidebar } from './WorkspaceSidebar';
import { captureReturnFocusTarget, focusReturnTarget, type ReturnFocusTarget } from './exploreViewState';
import { RouteLoadingFallback } from '../router/RouteViewportSettings';
import { beginGuestAction } from './guestAction';
import { useGuestLoginReturn, useGuestLoginStatus, useStudioDraftBoundary } from './useStudioDraftBoundary';
import { preloadWorkspaceSurface } from './workspacePreload';
import { motionLaneEnabled } from '../utils/motionLane';
import { useGenerationBalanceRefresh } from './generationBalance';
import { queueSuperAgentHandoff } from './superAgentHandoff';
import { type SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { parseTvStudioWorkspaceSubPath } from '../../../shared/tv-studio-host';
import { AuthRecoveryNotice } from './authRecovery';
import { hostedPopupApi } from '../utils/hostedPopup';
import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch, subscribePrivateStorageInvalidation } from './swrCache';
import { clearAuthPendingDraft, currentReturnToPath, hasPreservedUnsavedDraft, isHomeBriefDraftAction, matchesAuthReturnPath, readAuthPendingDraft, saveAuthPendingDraft, type AuthPendingDraft } from './authRecoveryStore';
import { navigateToHostedLogin } from './accountLogin';
import { buildLoginUrl, useAccountSummary } from './AccountSettings';
import { ArtifactViewActive } from './ArtifactViewState';
import { isCloudFeatureEnabled, useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { gameShellEnabled } from '../utils/gameShell';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { parseProjectIdFromHash } from '../utils/projectRouting';
import { getStudioSaveSnapshot, subscribeStudioSaves, type StudioSaveSnapshot } from '../utils/studioSaveState';
import { MotionLoading } from './MotionLoading';
import { locationTarget, projectHref, sameTarget, sessionHref, type WorkspaceRoute } from './workspaceRouting';
import isMobile from 'ismobilejs';
import { Button } from 'open-design-ui/button';
import type { SkillCategory } from './skillCategories';
import { useProjectArchives } from './ProjectArchives';
import type { GalleryTemplate } from '../../../shared/catalog';
import type { EntitlementHookId } from '../../../shared/entitlement-hooks';
import type { McpClient } from './mcpClients';
import { creativeStudios, type CreativeStudio, type TechniqueStudio } from '../../../shared/studio-catalog';
import type { Modality } from '../../../shared/gateway';
import { mediaEditorDestination, scenesForStudio, studioDestination, studioDraftKey, type StudioDestination } from './studioDestinations';
import { findMediaShowcaseHubTarget } from './mediaHubTargets';
import type { AssetDraft } from './AssetComposer';
import type { SkillParameters } from './skillCatalog';
import { OptionalModalErrorBoundary } from './OptionalModalErrorBoundary';
import { Suspense, useState, useRef, useCallback, useEffect, useLayoutEffect, useMemo, useTransition, type ReactNode } from 'react';
import { useInRouterContext, useLocation } from 'react-router';
import { isLocalizedStudioRedirectPath, isPricingRedirectPath } from '../router/createAppRouter';
import { useI18n } from '../i18n/I18n';
import { navigateWorkspace, useWorkspace } from './useWorkspace';
import { Tooltip } from '../components/ui/Tooltip';
import { Dialog } from '@base-ui/react/dialog';
import { StudioConnectionToast } from '../components/StudioConnectionToast';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { isConnectionFailure } from '../components/ui/errorNoticeMessage';
import { preservePresentation, workspacePresentation, type ProviderSetupEntry } from '../../../shared/workspace-url';
import type { DesktopMenuAction } from '../../../shared/platform-host';
import { HOST_CAPABILITIES } from '../../../shared/desktop-contract';
import {
  exportDesktopDiagnosticBundle,
  getDesktopHostBridge,
  isDesktopApp,
  openExternalUrl,
  subscribeDesktopMenuActions,
} from '../utils/platformHost';
import { discord, feishu } from './CommunityLink';
import { GITHUB_REPOSITORY } from './githubRepository';
import { setObservabilityContext } from '@openmotion/observability/browser';
import { captureV2AttributionFromLocation, isTrackingV2Active, clearV2ActivePageContext, onTrackingV2Activated, syncV2ActivePageContext, trackV2PageViewed } from './trackingV2';
import { ApplicationAccountMenu } from './ApplicationChrome';
import { AppCollapsedTopBar, AppSidebar, DesktopWindowControls, type AppNavigationProps } from './AppSidebar';
import { HOME_COMMUNITY_PATH } from './homeRoutes';
import { MediaTabsHost } from './MediaTabsHost';
import { SessionActionsContext } from '../contexts/SessionActions';
import { SessionHeaderActions } from './SessionHeaderActions';
import { HelpMenu, StageTopRightBar } from './AppsCornerEntries';
import { AgentTasksProvider } from '../super-agent/AgentTasksContext';
import type { WorkspaceSearchProps } from './WorkspaceSearch';
import { BlackFridayTopBanner } from './BlackFridayTopBanner';
import { lazyWithChunkReload } from '../utils/chunkReload';
import { isMagi2ModalOpen, MAGI2_MODAL_OPEN_EVENT } from './magi2LaunchModalConfig';
import { isMagi2ModalRouteSuppressed } from './magi2LaunchModalSuppression';
import { SidebarLoginBonusCard } from './SidebarLoginBonusCard';
import { WorkspaceGoogleOneTap } from './WorkspaceGoogleOneTap';
import { MonetizationGateModal } from './monetization/MonetizationGateModal';
import { dismissBannerToday, shouldShowBlackFridayBanner, useExploreCampaign, useMinuteCondition } from './campaignAttribution';
import { reportSignInClick, type McpEntry } from './pageTracking';
import { WorkspaceProjectsButton } from './WorkspaceProjectsButton';
import { resolveCollapsedPageTitle, resolveWorkspaceActivePage } from './workspaceFrameTitles';
import { changesWorkspaceDestination, isLegacyWorkspaceHref, isUnsettledModelHubHref, readWorkspacePage, resolveAgentModeRoutePatch, shouldDeferSuperAgentHandoffAnnounce, unresolvedCreateSceneId, workspacePageHref, type DesignSceneTarget, type SettingsSection, type StudioRouteFlags, type SuperAgentRouteMode, type WorkspacePage, type WorkspacePagePatch } from './workspacePageRouting';
import { deriveSuperAgentReturnSource, resolveChooseStudioCanonicalPatch, resolveOpenDesignScenePatch, resolveScenarioHubPatch, resolveSuperAgentReturnPatch } from './workspaceFrameRouting';
import { peekCachedGateway } from './gatewayClient';
import { useCheckoutReturnRefresh } from './entitlementAttribution';
import { studioHref } from '../utils/publicBase';
import { useMediaCatalog } from './useMediaCatalog';
import type { SoundTabId } from './soundTabs';
import { WORKSPACE_LOCATION_CHANGED, initializeWorkspaceHistory, navigateWorkspaceHistory, readLocationWorkspaceSource, restoreWorkspaceSource, workspaceHistoryIndex, workspaceHistorySource, workspaceSelectedAgentMode, workspaceSettingsSource, writeWorkspaceHistory } from '../utils/workspaceHistory';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { clickMethod, trackStudioClick } from './editorTracking';
import { reportCreativePageView } from './exploreTracking';
import type { ScenarioId } from '../../../shared/scenarios';
import { isWorkspacePageOpen, resolveNavTrackingPage, resolveRouteArrival, resolveV2PageArrival, resolveWorkspaceRouteDomain, resolveWorkspaceRouteRedirect, routeArrivalTarget } from '../router/routeRegistry';
import { V2RouteContext, type V2RouteContextValue } from '../router/V2RouteContext';
import { RouteViewport } from '../router/RouteViewport';
import { OverlayLayer } from '../router/OverlayLayer';
import { SignoutConfirmation } from './SignoutConfirmation';
import { RouteBriefsContext, useUnsentContent, type RouteBriefs } from './unsentContent';
import { EntitlementModalHost } from './EntitlementModalHost';
import { SourceUpdateNotice } from './SourceUpdateNotice';
import { hasEntitlementModalListeners, openEntitlementModal, requiresInvitationRedirect, useCloudWebMode } from './entitlementModalBus';
import { StudioRouterProvider } from '../router/createAppRouter';
import { useWorkspaceBlocker } from '../router/useWorkspaceBlocker';
import { LazyDesktopUpdatePrompt, LazyMobileEditorDesktopGuide } from '../router/lazyPages';
import { scheduleIdleRouteWarmup } from '../router/routePrefetch';

import { WorkspaceChromeContext, useWorkspaceChrome, type WorkspaceChrome, type EditorGuard, type GuestSignInIntent } from './WorkspaceChromeContext';
import { RiCloseLine, RiInformationLine, RiSideBarLine } from "open-design-ui/icons";
export { WorkspaceGoogleOneTap };
export type { WorkspaceSurfaceKey } from './WorkspaceChromeContext';

// The home top bar pulls in the studio scene catalog, so it loads on demand instead of with the entry shell.
const LazyHomeTopNav = lazyWithChunkReload(() => import('./HomeTopNav').then(m => ({ default: m.HomeTopNav })));

const LazyMagi2LaunchModal = lazyWithChunkReload(() =>
  import('./Magi2LaunchModal').then(m => ({ default: m.Magi2LaunchModal })),
);

export { preloadWorkspaceSurface, preloadAllWorkspaceSurfaces } from './workspacePreload';
export { useWorkspaceChrome, useOptionalWorkspaceChrome, type EditorGuard } from './WorkspaceChromeContext';

// Right after sign-in the API can briefly answer 503 (for example while a new pod loads the
// template catalog). Retry the saved intent with its idempotency key before asking the user.
const AUTO_RESUME_RETRY_DELAYS_MS = [1_000, 3_000, 6_000] as const;

type WorkspaceFrameProps = {
  switchingProject?: boolean;
  children: ReactNode; waitForSaves: () => Promise<void>; projectId?: string; sessionId?: string; blocked?: boolean; message?: string; saveState?: string; onLibraryClose?: () => void; onNavigate?: (targetHref?: string, opened?: WorkspaceRoute) => void; onInvalidProject?: (projectId: string) => void;
};

function WorkspaceBriefs({ epoch, children }: { epoch: number; children: ReactNode }) {
  const briefs = useMemo<RouteBriefs>(() => ({ epoch }), [epoch]);
  useUnsentContent(() => Boolean(briefs.odi || briefs.captions?.size || briefs.reviews?.size || briefs.workflows?.size));
  return <RouteBriefsContext.Provider value={briefs}>{children}</RouteBriefsContext.Provider>;
}

export function WorkspaceFrame(props: WorkspaceFrameProps) {
  const inRouter = useInRouterContext();
  const frame = <WorkspaceFrameInner {...props} />;
  return inRouter ? frame : <StudioRouterProvider>{frame}</StudioRouterProvider>;
}

function WorkspaceFrameInner({ children, switchingProject = false, waitForSaves, projectId, sessionId, blocked = false, message = '', saveState = '', onLibraryClose, onNavigate, onInvalidProject }: WorkspaceFrameProps) {
  const { t, locale } = useI18n();
  const cloudDiskless = useCloudDisklessMode();
  const localAgentsEnabled = useCloudFeatureEnabled('localAgents');
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const gameStudioEnabled = useCloudFeatureEnabled('gameStudio');
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const workflowsEnabled = useCloudFeatureEnabled('workflows');
  const openAdsEnabled = useCloudFeatureEnabled('openAds');
  const designStudioEnabled = useCloudFeatureEnabled('designStudio');
  const opendesignCloudFeatureEnabled = useCloudFeatureEnabled('opendesignCloud');
  const opendesignCloudEnabled = cloudDiskless && opendesignCloudFeatureEnabled;
  const brandKitEnabled = useCloudFeatureEnabled('brandKit');
  const soundEffectsEnabled = useCloudFeatureEnabled('soundEffects');
  const studioRouteFlags: StudioRouteFlags = { cloudDiskless, designStudioEnabled, opendesignCloudEnabled, gameStudioEnabled, opentvCloudEnabled, openAdsEnabled, gameShellEnabled: gameShellEnabled() };
  const routerLocation = useLocation();
  const pendingCreateScene = unresolvedCreateSceneId(routerLocation.search, routerLocation.hash, routerLocation.pathname);
  const dynamicRouteCatalog = useMediaCatalog(Boolean(pendingCreateScene));
  const routeCapabilities = dynamicRouteCatalog.catalog?.capabilities ?? peekCachedGateway()?.capabilities;
  const routeCapabilitiesRef = useRef(routeCapabilities);
  routeCapabilitiesRef.current = routeCapabilities;
  const [page, setPage] = useState(() => readWorkspacePage(routerLocation.search, routerLocation.hash, routerLocation.pathname, routeCapabilities));
  const [navPage, setNavPage] = useState(page);
  const [selectedAgentMode, setSelectedAgentMode] = useState<string | null>(() => routerLocation.state?.selectedAgentMode ?? null);
  const [source, setSource] = useState(() => readLocationWorkspaceSource(routerLocation.state));
  const [isRoutePending, startRouteTransition] = useTransition();
  const routeTransitionPending = isRoutePending || (navPage !== page && JSON.stringify(navPage) !== JSON.stringify(page));
  const sourceUrl = source ? new URL(source.href) : null;
  const sourcePage = sourceUrl && readWorkspacePage(sourceUrl.search, sourceUrl.hash, sourceUrl.pathname, routeCapabilities);
  const fromExplore = sourcePage?.explore && !sourcePage.templates && !sourcePage.template;
  const returnSource = deriveSuperAgentReturnSource(sourcePage, studioRouteFlags);
  const { fromSuperAgent, fromSuperAgentStudio } = returnSource;
  const { settings, assets: assetsOpen, skills: skillsOpen, templates: libraryRequested } = page;
  const standaloneMcp = settings === 'mcp' && !page.mcpInSettings;
  const detailOnly = Boolean(page.template) && !libraryRequested;
  const connectionsOpen = libraryRequested || detailOnly;
  const hostChrome = window.parent !== window && new URLSearchParams(routerLocation.search).get('hostChrome') === '1';
  const showProjectNavigation = !hostChrome;
  const templatesPage = libraryRequested && !hostChrome;
  const creationLanding = !templatesPage && !settings && (
    (page.superAgent && !page.superAgentChat) || (page.specialty?.id === 'game' && !skillsOpen)
  );
  // Resource pages cover the editor without unmounting it.
  const pageOpen = isWorkspacePageOpen(page, templatesPage);
  const editorRoute = !settings && !pageOpen;
  const lastExplore = useRef({ community: page.community, medium: page.medium });
  if (page.explore) lastExplore.current = { community: page.community, medium: page.medium };
  // Keep the hidden composer in its conversation scope while Settings has no chat ID.
  const lastAgentChat = useRef<string | null>(page.superAgentChat);
  if (page.superAgent) lastAgentChat.current = page.superAgentChat ?? null;
  const agentRouteSnapshot = useRef({ page, templatesPage, gameStudioEnabled, designStudioEnabled, opendesignCloudEnabled, opentvCloudEnabled });
  agentRouteSnapshot.current = { page, templatesPage, gameStudioEnabled, designStudioEnabled, opendesignCloudEnabled, opentvCloudEnabled };
  const skillBriefs = useRef(new Map<string, SkillParameters>());
  const { setStudioVisit, ...draftBoundary } = useStudioDraftBoundary(routerLocation.pathname);
  const [communityHubArrival, setCommunityHubArrival] = useState(0);
  const [agentHomeVisit, setAgentHomeVisit] = useState(0);
  const libraryOpen = useRef(libraryRequested);
  const libraryClosed = useRef(onLibraryClose); libraryClosed.current = onLibraryClose;
  const lastSyncKeyRef = useRef<string | null>(null);
  const lastSyncCapsRef = useRef<unknown>(undefined);
  useEffect(() => {
    const sync = (search: string, hash: string, pathname: string, locationState?: unknown) => {
      const capabilities = routeCapabilitiesRef.current ?? peekCachedGateway()?.capabilities;
      const syncKey = `${pathname}|${search}|${hash}`;
      const nextSource = locationState !== undefined ? readLocationWorkspaceSource(locationState) : workspaceHistorySource();
      if (lastSyncKeyRef.current === syncKey && lastSyncCapsRef.current === capabilities) {
        startRouteTransition(() => {
          setSelectedAgentMode(workspaceSelectedAgentMode());
          setSource(previous => previous?.index === nextSource?.index
            && previous?.href === nextSource?.href
            && previous?.sidebarSearch === nextSource?.sidebarSearch ? previous : nextSource);
        });
        return;
      }
      lastSyncKeyRef.current = syncKey;
      lastSyncCapsRef.current = capabilities;
      const next = readWorkspacePage(search, hash, pathname, capabilities);
      if (libraryOpen.current && !next.templates) libraryClosed.current?.();
      libraryOpen.current = next.templates;
      const nextSerialized = JSON.stringify(next);
      setNavPage(previous => JSON.stringify(previous) === nextSerialized ? previous : next);
      startRouteTransition(() => {
        // Keep the mode metadata on the same route as the composer. An eager update
        // would reset the outgoing studio's options while the next page is loading.
        setSelectedAgentMode(workspaceSelectedAgentMode());
        setPage(previous => JSON.stringify(previous) === nextSerialized ? previous : next);
        setSource(previous => previous?.index === nextSource?.index
          && previous?.href === nextSource?.href
          && previous?.sidebarSearch === nextSource?.sidebarSearch ? previous : nextSource);
      });
    };
    sync(routerLocation.search, routerLocation.hash, routerLocation.pathname, routerLocation.state);
    const onLocationChanged = () => sync(location.search, location.hash, location.pathname);
    window.addEventListener(WORKSPACE_LOCATION_CHANGED, onLocationChanged);
    return () => {
      window.removeEventListener(WORKSPACE_LOCATION_CHANGED, onLocationChanged);
    };
  }, [routerLocation, routeCapabilities]);
  useEffect(() => scheduleIdleRouteWarmup(), []);
  useEffect(() => {
    const capabilities = routeCapabilitiesRef.current ?? peekCachedGateway()?.capabilities;
    if (isLegacyWorkspaceHref(location.search, page, location.pathname)) writeWorkspaceHistory(workspacePageHref(location.href, { studio: page.studio }, capabilities), true);
    else if (isUnsettledModelHubHref(location.search, location.hash, location.pathname)) writeWorkspaceHistory(workspacePageHref(location.href, {}, capabilities), true);
  }, [page]);
  const navigatePage = useCallback((patch: WorkspacePagePatch, replace = false, mode?: 'from-page' | 'keep' | 'sidebar-search') => {
    const current = new URL(studioHref());
    const capabilities = routeCapabilitiesRef.current ?? peekCachedGateway()?.capabilities;
    const fromSearch = mode === 'sidebar-search';
    const target = new URL(workspacePageHref(current.href, fromSearch ? { ...patch, workspaceRail: true } : patch, capabilities), current);
    initializeWorkspaceHistory();
    const index = workspaceHistoryIndex();
    const origin = !replace && index !== null && target.href !== current.href ? { href: current.href, index } : null;
    let nextSource = workspaceHistorySource();
    if (mode === 'from-page' || fromSearch) {
      if (origin) nextSource = fromSearch ? { ...origin, sidebarSearch: true } : origin;
    } else if (mode !== 'keep' && changesWorkspaceDestination(patch)) {
      nextSource = null;
    }
    const isSettingsCenter = (url: URL) => {
      const parsed = readWorkspacePage(url.search, url.hash, url.pathname);
      return Boolean(parsed.settings) && parsed.settings !== 'brand-kit' && (parsed.settings !== 'mcp' || parsed.mcpInSettings);
    };
    let settingsSource = null;
    if (isSettingsCenter(target)) {
      settingsSource = isSettingsCenter(current) ? workspaceSettingsSource() : origin;
    }
    const selectedAgentMode = patch.selectedAgentMode ?? (changesWorkspaceDestination(patch) ? null : workspaceSelectedAgentMode());
    writeWorkspaceHistory(target, replace, { page: nextSource, settings: settingsSource, selectedAgentMode });
  }, []);
  const pendingCreateSceneUnsettled = Boolean(pendingCreateScene && !dynamicRouteCatalog.catalog && !dynamicRouteCatalog.failed);
  const routeRedirect = resolveWorkspaceRouteRedirect(page, {
    modelProvidersEnabled,
    localAgentsEnabled,
    cloudDiskless,
    brandKitEnabled,
    designStudioEnabled,
    workflowsEnabled,
    openAdsEnabled,
    gameStudioEnabled,
    pendingCreateSceneUnsettled,
  });
  const redirectKind = routeRedirect?.kind ?? null;
  const redirectSettingsSection = routeRedirect?.kind === 'settings' ? routeRedirect.section : null;
  useEffect(() => {
    if (
      readWorkspacePage(routerLocation.search, routerLocation.hash, routerLocation.pathname, routeCapabilities).notFound
      && !pendingCreateSceneUnsettled
      && !isPricingRedirectPath(routerLocation.pathname)
      && !isLocalizedStudioRedirectPath(routerLocation.pathname)
    ) {
      if (routerLocation.pathname !== '/404') {
        navigatePage({ notFound: true, templates: false }, true);
      }
      return;
    }
    if (redirectKind === 'pending') return;
    if (redirectKind === 'settings' && redirectSettingsSection) {
      navigatePage({ settings: redirectSettingsSection, provider: null, mcpInSettings: false, assets: false, skills: false, templates: false }, true);
      return;
    }
    if (page.studio?.studio.id === 'sound' && page.soundTab === 'sfx' && !soundEffectsEnabled) {
      navigatePage({ soundTab: null }, true);
      return;
    }
    if (redirectKind === 'explore') {
      navigatePage({ explore: true, templates: false, ...lastExplore.current }, true);
    }
  }, [routerLocation.pathname, routerLocation.search, routerLocation.hash, routeCapabilities, pendingCreateSceneUnsettled, redirectKind, redirectSettingsSection, page.studio?.studio.id, page.soundTab, soundEffectsEnabled, navigatePage]);
  const presentation = workspacePresentation(location.search);
  const guard = useRef<EditorGuard | null>(null);
  const [editorState, setEditorState] = useState<Pick<EditorGuard, 'blocked' | 'saveState' | 'message'> | null>(null);
  const registerEditor = useCallback((value: EditorGuard | null) => {
    guard.current = value;
    setEditorState(previous => previous?.blocked === value?.blocked && previous?.saveState === value?.saveState && previous?.message === value?.message ? previous : value);
  }, []);
  const beforeViewChange = useCallback(async () => {
    if (guard.current?.blocked) throw new Error(guard.current.message || t('Working…'));
    await (guard.current?.waitForSaves ?? waitForSaves)();
  }, [waitForSaves, t]);
  const navigate = useCallback((url: string, replace = false, opened?: WorkspaceRoute) => {
    if (!onNavigate) { navigateWorkspace(url, replace); return; }
    const target = preservePresentation(url, location.search);
    void navigateWorkspaceHistory(target, replace).then(() => {
      onNavigate(target, opened);
    });
  }, [onNavigate]);
  const workspace = useWorkspace(beforeViewChange, projectId, sessionId, navigate, {
    externalHistoryGuard: Boolean(onNavigate),
    allowUnscopedStatusFallback: !editorRoute,
    onStaleProjectId: onInvalidProject,
  });
  const fallbackActingRef = useRef(false);
  const [blockerError, setBlockerError] = useState<{ message: string } | null>(null);
  useEffect(() => { setBlockerError(null); }, [projectId, sessionId]);
  const handleBlockedError = useCallback((errorMessage: string | null) => {
    setBlockerError(errorMessage ? { message: errorMessage } : null);
  }, []);
  const reportedFailure = useRef<StudioSaveSnapshot | null>(null);
  const waitForProjectChange = useCallback((signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    if (!projectId) return resolve();
    let unsubscribe: (() => void) | undefined;
    let finished = false;
    const cleanup = () => {
      finished = true;
      unsubscribe?.();
      window.clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
    };
    const cancel = () => { cleanup(); resolve(); };
    const fail = () => {
      if (finished) return;
      cleanup();
      // Report a rolled-back edit once without clearing the Not saved badge.
      reportedFailure.current = getStudioSaveSnapshot(projectId);
      reject(new Error(t('Changes could not be saved. Check the connection and project before continuing.')));
    };
    // Release only the navigation guard on timeout, leaving the writer alive.
    const timeout = window.setTimeout(fail, 15_000);
    signal.addEventListener('abort', cancel);
    const checkProjectSaves = () => {
      if (finished) return;
      const snapshot = getStudioSaveSnapshot(projectId);
      if (snapshot.pending) {
        unsubscribe ??= subscribeStudioSaves(checkProjectSaves);
        return;
      }
      if (snapshot.failed && snapshot !== reportedFailure.current) return fail();
      cleanup();
      resolve();
    };
    void beforeViewChange().then(checkProjectSaves, fail);
  }), [projectId, beforeViewChange, t]);
  useWorkspaceBlocker({
    enabled: Boolean(onNavigate),
    actingRef: workspace.actingRef ?? fallbackActingRef,
    waitForSaves: (target, signal) => projectId && target && target !== projectId
      ? waitForProjectChange(signal) : beforeViewChange(),
    onBlockedError: handleBlockedError,
    onProjectChangeProceed: onNavigate,
  });
  const navigationError = blockerError ?? workspace.navigationError;
  const navigationToast = useToast();
  const { showToast: showNavigationToast } = navigationToast;
  useEffect(() => {
    if (!switchingProject || !projectId || !onNavigate) return;
    const target = locationTarget();
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && sameTarget(locationTarget(), target);
    void waitForProjectChange(controller.signal).then(() => {
      if (current()) onNavigate(location.href);
    }, error => {
      if (!current()) return;
      const previous = sessionId ? sessionHref(sessionId, projectId) : projectHref(projectId);
      writeWorkspaceHistory(preservePresentation(previous, location.search), true);
      showNavigationToast(error.message, 'error', 'feedback');
    });
    return () => controller.abort();
  }, [switchingProject, routerLocation, projectId, sessionId, waitForProjectChange, onNavigate, showNavigationToast]);
  useEffect(() => {
    if (!navigationError) return;
    const id = navigationToast.showToast(navigationError.message, 'error', 'feedback');
    return () => navigationToast.dismissToast(id);
  }, [navigationError, navigationToast.showToast, navigationToast.dismissToast]);
  const connectionEntry = useRef<McpEntry>('direct_link');
  // A later visit through history or a pasted link has no control behind it.
  useEffect(() => { if (settings !== 'mcp') connectionEntry.current = 'direct_link'; }, [settings]);
  const libraryTrigger = useRef<HTMLElement | null>(null);
  const skillsTrigger = useRef<ReturnFocusTarget | null>(null);
  const skillsReturnFocus = useRef<ReturnFocusTarget | null>(null);
  useEffect(() => {
    if (skillsOpen) return;
    const target = skillsReturnFocus.current; skillsReturnFocus.current = null; skillsTrigger.current = null;
    if (page.explore && !page.templates) focusReturnTarget(target);
  }, [skillsOpen, page.explore, page.templates]);
  const cardPreview = useRef<{ template: GalleryTemplate; locale: string } | null>(null);
  const closeStandalonePreview = () => {
    // A card pushes one preview entry. Copied links start a new history session at index zero.
    if (onNavigate && (workspaceHistoryIndex() ?? 0) > 0) history.back();
    else writeWorkspaceHistory(workspacePageHref(location.href, { template: null }, routeCapabilitiesRef.current ?? peekCachedGateway()?.capabilities), true);
  };
  const collectionSkillTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (page.skill) return;
    if (page.templateCollection === 'black-friday') collectionSkillTrigger.current?.focus({ preventScroll: true });
    collectionSkillTrigger.current = null;
  }, [page.templateCollection, page.skill]);
  const [narrow, setNarrow] = useState(() => window.innerWidth < 768);
  const [mobileViewport, setMobileViewport] = useState(() => window.innerWidth < 640);
  const [phone] = useState(() => isMobile(window.navigator).phone);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [appSidebarOpen, setAppSidebarOpen] = useState(() => {
    try {
      const saved = localStorage.getItem('openmotion.app-sidebar.open');
      if (saved === '0' || saved === 'false') return false;
      if (saved === '1' || saved === 'true') return true;
    } catch { /* Ignore unavailable storage. */ }
    return true;
  });
  const [appSidebarDrawerOpen, setAppSidebarDrawerOpen] = useState(false);
  useEffect(() => setAppSidebarDrawerOpen(false), [routerLocation.key]);
  const updateAppSidebarOpen = useCallback((next: boolean) => {
    setAppSidebarOpen(next);
    if (!narrow) {
      try { localStorage.setItem('openmotion.app-sidebar.open', next ? '1' : '0'); } catch { /* Ignore unavailable storage. */ }
    }
  }, [narrow]);
  const [bfBannerShown, setBfBannerShown] = useMinuteCondition(shouldShowBlackFridayBanner);
  const exploreCampaign = useExploreCampaign(lastExplore.current);
  const closeBfBanner = useCallback(() => { dismissBannerToday(); setBfBannerShown(false); }, [setBfBannerShown]);
  const expireBfBanner = useCallback(() => setBfBannerShown(false), [setBfBannerShown]);
  const [projectQuery, setProjectQuery] = useState('');
  useLayoutEffect(() => {
    setObservabilityContext({
      projectId: projectId ?? null,
      sessionId: sessionId ?? null,
      page: resolveWorkspaceActivePage(page, settings, assetsOpen, skillsOpen, templatesPage),
      domain: resolveWorkspaceRouteDomain(page, { templatesPage, standaloneMcp }),
    });
  }, [projectId, sessionId, settings, page, assetsOpen, skillsOpen, templatesPage, standaloneMcp]);
  const editorActive = editorRoute && !connectionsOpen;
  const mobileEditorGate = phone && mobileViewport && editorRoute && !hostChrome;
  const desktopEditorVisible = editorRoute && !mobileEditorGate && !switchingProject;
  const motionTemplatesOpen = page.motion && !templatesPage && !settings;
  const previousOperationError = useRef('');
  useEffect(() => {
    const currentError = workspace.errorSource === 'operation' ? workspace.error : '';
    const previousError = previousOperationError.current;
    previousOperationError.current = currentError;
    if (!currentError || currentError === previousError || !motionTemplatesOpen) return;
    navigationToast.showToast(currentError, 'error', 'feedback');
    workspace.clearError();
  }, [motionTemplatesOpen, workspace.errorSource, workspace.error, workspace.clearError, navigationToast.showToast]);
  useEffect(() => setSidebarOpen(false), [editorRoute]);
  const navigationCollapsed = !editorActive;
  const toggleSidebar = useCallback(() => setSidebarOpen(open => !open), []);
  const openEditor = useCallback(() => { navigatePage({ motion: false, templates: false }); if (narrow) setSidebarOpen(false); }, [navigatePage, narrow]);
  const openAssets = useCallback(() => { navigatePage({ assets: true, assetId: null, assetVersion: null, templates: false }); }, [navigatePage]);
  const openAsset = useCallback((assetId: string, assetVersion: string | null) => { navigatePage({ assets: true, assetId, assetVersion, templates: false }); }, [navigatePage]);
  const openSkills = useCallback((skillCategory: SkillCategory | null = null, trigger?: HTMLElement) => {
    skillsTrigger.current = captureReturnFocusTarget(trigger);
    navigatePage({ skills: true, skill: null, skillCategory, templates: false });
  }, [navigatePage]);
  const openSettings = useCallback((section: SettingsSection, entry?: McpEntry) => {
    if (entry) connectionEntry.current = entry;
    const localEnabled = isCloudFeatureEnabled('localAgents');
    const providersEnabled = isCloudFeatureEnabled('modelProviders');
    const resolvedSection: SettingsSection =
      section === 'providers' && !providersEnabled
        ? 'models'
        : section === 'local' && !localEnabled
          ? (providersEnabled ? 'providers' : 'models')
          : section;
    navigatePage({ settings: resolvedSection, mcpInSettings: resolvedSection === 'mcp', assets: false, skills: false, templates: false },
      false, entry ? 'from-page' : undefined);
  }, [navigatePage]);
  const applicationRef = useRef<HTMLDivElement>(null);
  const openHome = useCallback(() => {
    navigatePage({ explore: true, community: null, medium: null, templates: false });
    requestAnimationFrame(() => applicationRef.current?.querySelector<HTMLButtonElement>('.om-app-sidebar-slot:not([data-collapsed="true"]) .om-app-brand, .om-app-collapsed-bar .om-app-brand, .om-app-collapsed-bar button')?.focus());
  }, [navigatePage]);
  const openHtmlCommunity = useCallback((itemId?: string | null, workspaceRail = false) => {
    navigatePage({ htmlCommunity: true, htmlCommunityItem: itemId ?? null, workspaceRail, settings: null, templates: false, template: null });
  }, [navigatePage]);
  const openProfile = useCallback((tab?: 'links' | 'saved' | 'following') => navigatePage({ profile: true, profileTab: tab ?? null, settings: null, templates: false, template: null }), [navigatePage]);
  const closeSettings = () => {
    const settingsSource = workspaceSettingsSource();
    if (!settingsSource || !restoreWorkspaceSource(settingsSource)) openHome();
  };
  useEffect(() => {
    const open = () => openSettings(
      isCloudFeatureEnabled('localAgents')
        ? 'local'
        : isCloudFeatureEnabled('modelProviders')
          ? 'providers'
          : 'models',
    );
    window.addEventListener('motion:agents-open', open);
    return () => window.removeEventListener('motion:agents-open', open);
  }, [openSettings]);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const mobileQuery = window.matchMedia('(max-width: 639px)');
    const update = () => {
      // Close the desktop list in the same render that enables the modal drawer.
      if (query.matches) {
        setSidebarOpen(false);
      }
      setAppSidebarDrawerOpen(false);
      setNarrow(query.matches);
      setMobileViewport(mobileQuery.matches);
    };
    query.addEventListener('change', update);
    mobileQuery.addEventListener('change', update);
    return () => {
      query.removeEventListener('change', update);
      mobileQuery.removeEventListener('change', update);
    };
  }, []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === ',') { event.preventDefault(); openSettings('general'); }
      if (showProjectNavigation && editorActive && event.altKey && event.key.toLowerCase() === 'b') { event.preventDefault(); toggleSidebar(); }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [showProjectNavigation, editorActive, openSettings, toggleSidebar]);
  const cloudWeb = useCloudWebMode();
  const [mediaTabsHost, setMediaTabsHost] = useState<HTMLDivElement | null>(null);
  const [gameTriggerHost, setGameTriggerHost] = useState<HTMLSpanElement | null>(null);
  const [sidebarTriggerHost, setSidebarTriggerHost] = useState<HTMLSpanElement | null>(null);
  const [activeGameId, setActiveGameId] = useState<string | null>(null);
  const [oneTapSettled, setOneTapSettled] = useState(false);
  const [campaignModalOpen, setCampaignModalOpen] = useState(isMagi2ModalOpen);
  useEffect(() => {
    const update = () => setCampaignModalOpen(isMagi2ModalOpen());
    window.addEventListener(MAGI2_MODAL_OPEN_EVENT, update);
    return () => window.removeEventListener(MAGI2_MODAL_OPEN_EVENT, update);
  }, []);
  const [sourceUpdateAnchor, setSourceUpdateAnchor] = useState<HTMLElement | null>(null);
  const loginStatus = useGuestLoginStatus();
  const summary = useAccountSummary({ eager: Boolean(loginStatus) });
  const { account: hostedAccount, refresh: refreshHostedAccount } = summary;
  const checkingLogin = useGuestLoginReturn(loginStatus, summary);
  useGenerationBalanceRefresh(cloudWeb && hostedAccount?.state === 'signed-in', refreshHostedAccount);
  const guestMode = cloudWeb && Boolean(workspace.authRequired);
  useEffect(() => {
    if (!guestMode || typeof window === 'undefined') return;
    if (!window.location.hash.startsWith('#project/')) return;
    if (!page.explore && !page.motion && !page.settings && !page.assets && !page.studio) return;
    const hashProject = parseProjectIdFromHash(window.location.hash);
    if (hashProject && onInvalidProject) {
      onInvalidProject(hashProject);
      return;
    }
    const cleanUrl = `${window.location.pathname}${window.location.search}`;
    try {
      window.history.replaceState(window.history.state, '', cleanUrl);
    } catch {
      // Ignore history API restrictions in embedded frames.
    }
  }, [guestMode, onInvalidProject, page.explore, page.motion, page.settings, page.assets, page.studio]);
  const [opening, setOpening] = useState<{ draft: AuthPendingDraft; epoch: number } | null>(null);
  useEffect(() => subscribePrivateStorageInvalidation(() => setOpening(null)), []);
  useEffect(() => {
    if (opening && !matchesAuthReturnPath(opening.draft.returnTo)) setOpening(null);
  }, [opening, routerLocation.pathname, routerLocation.search, routerLocation.hash]);
  const startGuestSignIn = useCallback((intent: GuestSignInIntent) => {
    const returnTo = currentReturnToPath();
    const isHomeBrief = isHomeBriefDraftAction(intent.action);
    const hookId: EntitlementHookId = intent.hookId
      ?? (intent.action === 'use_template' ? 'template_use' : intent.action === 'open_editor' ? 'other_hook' : 'studio_generate');
    const pendingRedirectDraft = {
      action: intent.action,
      ...(intent.templateId ? { templateId: intent.templateId } : {}),
      ...(intent.instruction ? { instruction: intent.instruction } : {}),
    };
    const persistDraft = () => saveAuthPendingDraft({ ...pendingRedirectDraft, idempotencyKey: intent.idempotencyKey, returnTo, autoResume: true });
    if (cloudWeb && !isDesktopApp() && hasEntitlementModalListeners()) {
      const manual = hostedPopupApi && (intent.action === 'open_editor' || intent.action === 'use_template') && !requiresInvitationRedirect();
      const offerOpening = async () => {
        if (!matchesAuthReturnPath(returnTo)) return;
        const epoch = getPrivateStorageEpoch();
        const parent = new URL(returnTo, location.origin);
        if (parent.searchParams.has('template')) {
          parent.searchParams.delete('template');
          await navigateWorkspaceHistory(parent, true);
        }
        const target = parent.pathname + parent.search + parent.hash;
        if (!isCurrentPrivateStorageEpoch(epoch) || !matchesAuthReturnPath(target)) return;
        setOpening({ epoch, draft: { action: intent.action, templateId: intent.templateId, returnTo: target, idempotencyKey: intent.idempotencyKey ?? crypto.randomUUID(), savedAt: Date.now() } });
      };
      const saved = !manual ? persistDraft() : null;
      const resolvedEntryId = intent.entryId ?? (isHomeBrief ? saved?.idempotencyKey : undefined);
      openEntitlementModal({
        mode: 'guest', hookId, returnTo,
        ...(resolvedEntryId ? { entryId: resolvedEntryId } : {}),
        ...(intent.signInClickTracked ? { signInClickTracked: true } : {}),
        ...(isHomeBrief ? { pendingRedirectDraft, onBeforeAuthRedirect: persistDraft } : {}),
        ...(intent.onAuthSuccess ? { onAuthSuccess: intent.onAuthSuccess } : {}),
        ...(manual ? { onOfferContinue: offerOpening } : {}),
      });
      return;
    }
    const saved = persistDraft();
    const attribution = intent.signInClickTracked && intent.entryId ? { hookId, entryId: intent.entryId } : reportSignInClick(hookId, 'entitlement_gate');
    if (saved.action === 'create_brief') beginGuestAction(saved.idempotencyKey, attribution.entryId);
    const loginUrl = buildLoginUrl(returnTo, attribution);
    void navigateToHostedLogin(loginUrl, { returnTo, hookId, action: intent.action });
  }, [cloudWeb]);
  const resumePendingDraft = useCallback(async (draft: AuthPendingDraft): Promise<boolean> => {
    if (isHomeBriefDraftAction(draft.action)) return false;
    if (draft.action === 'game_reaction' || draft.action === 'game_favorite') {
      const GAME_INTERACTION_RESUME_TTL_MS = 5 * 60_000;
      if (Date.now() - draft.savedAt > GAME_INTERACTION_RESUME_TTL_MS) return true;
      // Only auto-replay if the user is still on the originating route (including canonical
      // redirect equivalents such as `/agent?mode=game&game=x` -> `/studios/game?game=x`).
      if (typeof window !== 'undefined' && !matchesAuthReturnPath(draft.returnTo, { ignoreHash: true })) {
        return true;
      }
      if (!draft.gameId) return true;
      if (draft.action === 'game_reaction' && draft.reactionValue === undefined) return true;
      if (draft.action === 'game_favorite' && draft.favoriteValue === undefined) return true;
      try {
        const { gameApi } = await import('./game/gameCatalogRuntime');
        if (draft.action === 'game_reaction') {
          await gameApi.react(draft.gameId, draft.reactionValue!, draft.gameSource, { suppressAuthRecovery: true });
        } else {
          await gameApi.favorite(draft.gameId, draft.favoriteValue!, draft.gameSource, { suppressAuthRecovery: true });
        }
        window.dispatchEvent(new Event('motion:account-changed'));
        return true;
      } catch (error: unknown) {
        const status =
          error && typeof error === 'object' && 'status' in error
            ? Number((error as { status?: unknown }).status)
            : 0;
        // Fail fast on permanent 4xx errors instead of retrying 3 times.
        if (status >= 400 && status < 500 && status !== 429) {
          return true;
        }
        return false;
      }
    }
    if (!matchesAuthReturnPath(draft.returnTo)) return false;
    if (draft.action === 'use_template' && draft.templateId) {
      return sessionId
        ? workspace.createArtifact(sessionId, draft.templateId, draft.idempotencyKey)
        : workspace.startSession(draft.instruction, draft.templateId, 'motion', draft.idempotencyKey);
    }
    if (draft.action === 'create_project') {
      return workspace.create(draft.instruction, draft.idempotencyKey);
    }
    if (draft.action === 'open_editor') {
      const target = workspace.projects[0];
      if (target) {
        if (target.id === projectId) {
          openEditor();
          return true;
        }
        return workspace.open('projects', target.id);
      }
      return workspace.create(undefined, draft.idempotencyKey);
    }
    if (draft.templateId) {
      return sessionId
        ? workspace.createArtifact(sessionId, draft.templateId, draft.idempotencyKey)
        : workspace.startSession(draft.instruction, draft.templateId, 'motion', draft.idempotencyKey);
    }
    if (draft.instruction) {
      return workspace.startSession(draft.instruction, undefined, 'motion', draft.idempotencyKey);
    }
    return true;
  }, [navigatePage, sessionId, workspace.createArtifact, workspace.startSession, workspace.create, workspace.open, workspace.projects, projectId, openEditor]);
  const autoResumeRef = useRef<{ key: string; failures: number; waiting: boolean } | null>(null);
  const autoResumeTimer = useRef<number | undefined>(undefined);
  const [autoResumeRetry, setAutoResumeRetry] = useState(0);
  useEffect(() => () => window.clearTimeout(autoResumeTimer.current), []);
  useEffect(() => {
    const pending = readAuthPendingDraft();
    if (!pending?.autoResume) return;
    if (isHomeBriefDraftAction(pending.action) || pending.action === 'remix_game') return;
    const isGameDraft = pending.action === 'game_reaction' || pending.action === 'game_favorite';
    const hostedSignedOut =
      hostedAccount?.state === 'signed-out' || hostedAccount?.state === 'reauth-required';
    if (isGameDraft) {
      if (guestMode || hostedSignedOut || (hostedAccount?.state !== 'signed-in' && !workspace.status)) return;
    } else {
      if (!workspace.status || guestMode || workspace.busy) return;
      if (!matchesAuthReturnPath(pending.returnTo)) {
        // Desktop sign-in can finish after the user leaves the source page.
        // Preserve the draft for an explicit Continue on that page, never replay it here.
        window.clearTimeout(autoResumeTimer.current);
        autoResumeRef.current = null;
        saveAuthPendingDraft({ ...pending, autoResume: false });
        return;
      }
      if (pending.action === 'open_editor' && !workspace.catalogLoaded) return;
    }
    const previous = autoResumeRef.current?.key === pending.idempotencyKey ? autoResumeRef.current : null;
    if (previous?.waiting) return;
    const attempt = { key: pending.idempotencyKey, failures: previous?.failures ?? 0, waiting: true };
    autoResumeRef.current = attempt;
    // A finished chain must not block a later sign-in that re-saves the same intent and key.
    const release = () => { if (autoResumeRef.current === attempt) autoResumeRef.current = null; };
    void resumePendingDraft(pending).then(ok => {
      const latest = readAuthPendingDraft();
      if (!latest || latest.idempotencyKey !== pending.idempotencyKey) {
        release();
        return;
      }
      if (ok) {
        release();
        clearAuthPendingDraft();
      } else if (!isGameDraft && !matchesAuthReturnPath(latest.returnTo)) {
        release();
        if (latest.autoResume) saveAuthPendingDraft({ ...latest, autoResume: false });
      } else if (latest.autoResume && attempt.failures < AUTO_RESUME_RETRY_DELAYS_MS.length) {
        // A sign-in failure replaces the intent without autoResume, so only other failures retry here.
        autoResumeTimer.current = window.setTimeout(() => {
          attempt.failures += 1;
          attempt.waiting = false;
          setAutoResumeRetry(value => value + 1);
        }, AUTO_RESUME_RETRY_DELAYS_MS[attempt.failures]);
      } else {
        release();
        if (latest.action === 'game_reaction' || latest.action === 'game_favorite') {
          clearAuthPendingDraft();
          return;
        }
        // Closing the inert template dialog is an intentional route change.
        // Bind the manual retry to its parent so the Continue prompt is usable there.
        const retryReturnTo = readWorkspacePage(location.search, location.hash, location.pathname).template
          ? workspacePageHref(location.href, { template: null })
          : latest.returnTo;
        saveAuthPendingDraft({
          action: latest.action,
          returnTo: retryReturnTo,
          idempotencyKey: latest.idempotencyKey,
          templateId: latest.templateId,
          instruction: latest.instruction,
          projectId: latest.projectId,
          homeDraftSnapshot: latest.homeDraftSnapshot,
          autoResume: false,
        });
        // The template detail is a modal dialog that makes the Continue prompt behind it inert.
        if (retryReturnTo !== latest.returnTo) writeWorkspaceHistory(retryReturnTo, true);
      }
    });
  }, [workspace.status, workspace.catalogLoaded, hostedAccount?.state, guestMode, workspace.busy, resumePendingDraft, autoResumeRetry, routerLocation.pathname, routerLocation.search, routerLocation.hash]);
  const libraryBusy = workspace.busy || blocked || Boolean(editorState?.blocked);
  const switchingDisabled = libraryBusy || (!workspace.status && !guestMode);
  const canReturnToBlockedEditor = Boolean(editorState?.blocked && projectId && !workspace.busy && !blocked);
  const motionEditorBusy = workspace.busy || blocked || (Boolean(editorState?.blocked) && !canReturnToBlockedEditor);
  const motionEditorDisabled =
    motionEditorBusy
    || (!guestMode && (!workspace.status || (!workspace.catalogLoaded && workspace.projects.length === 0)));
  const openMotionEditor = async (targetId?: string) => {
    if (!targetId && motionLaneEnabled()) {
      navigatePage({ motion: true, templates: false });
      return;
    }
    if (motionEditorDisabled) return;
    if (guestMode) {
      startGuestSignIn({ action: 'open_editor', hookId: 'other_hook' });
      return;
    }
    if (canReturnToBlockedEditor) {
      openEditor();
      return;
    }
    const current = targetId ?? projectId ?? workspace.activeProjectId;
    const target = workspace.projects.find(project => project.id === current)
      ?? (targetId ? undefined : workspace.projects[0]);
    if (!target) {
      if (targetId) {
        navigationToast.showToast(t('Could not open project'), 'error', 'feedback');
        return;
      }
      if (!await workspace.create() && !motionTemplatesOpen) {
        navigationToast.showToast(t('Could not open project'), 'error', 'feedback');
      }
      return;
    }
    if (target.id === projectId) openEditor();
    else if (!await workspace.open('projects', target.id) && !motionTemplatesOpen) {
      navigationToast.showToast(t('Could not open project'), 'error', 'feedback');
    }
  };
  const archives = useProjectArchives(
    workspace,
    beforeViewChange,
    switchingDisabled,
    () => { if (narrow) setSidebarOpen(false); },
  );
  const reconnecting = Boolean(workspace.connectionError && isConnectionFailure(workspace.connectionError));
  const workspaceNotice = workspace.errorSource === 'connection' && reconnecting ? '' : workspace.error;
  const notice = workspaceNotice || message || editorState?.message || "";
  const agentLockNotice = notice === 'Super Agent is updating this project. Editing is locked until the run finishes.'
    || notice === 'Super Agent is updating this project. Wait for the run to finish before renaming.';
  const [dismissedNotice, setDismissedNotice] = useState<string | null>(null);
  const noticeKey = `${workspaceNotice ? workspace.errorSource : 'editor'}:${notice || ''}`;
  // Hiding a notice never clears an editor's write guard. New errors reset the dismissal.
  const visibleNotice = notice && dismissedNotice !== noticeKey;
  const dismissNotice = () => {
    setDismissedNotice(noticeKey);
    if (workspaceNotice) workspace.clearError();
  };
  if (!notice && dismissedNotice !== null) setDismissedNotice(null);
  const openLibraryImplRef = useRef<WorkspaceChrome['openLibrary']>(() => {});
  const openLibraryFrom = (sidebarSearch = false): WorkspaceChrome['openLibrary'] => (trigger, template, collection, industry) => {
    if (templatesPage && !page.creators && page.templateCollection === (collection ?? null) && page.templateIndustry === industry && !template) return;
    libraryTrigger.current = trigger ?? null;
    workspace.clearError();
    const openCollection = Boolean(collection) || !template;
    cardPreview.current = !openCollection && template ? { template, locale } : null;
    navigatePage({ templates: openCollection, template: template?.id ?? null, templateCollection: openCollection ? (collection ?? null) : null, templateIndustry: industry, creators: false, creator: null, ...(sidebarSearch && { workspaceRail: true }), ...(page.templateCollection === 'black-friday' && { skill: null }) },
      false, collection === 'black-friday' && page.explore && !connectionsOpen ? 'from-page' : undefined);
  };
  openLibraryImplRef.current = openLibraryFrom();
  const openLibrary: WorkspaceChrome['openLibrary'] = useCallback((trigger, template, collection, industry) => {
    openLibraryImplRef.current(trigger, template, collection, industry);
  }, []);
  const openMotionTemplates = useCallback((trigger?: HTMLElement) => {
    openLibrary(trigger);
    if (narrow) setSidebarOpen(false);
  }, [openLibrary, narrow]);
  const openInSuperAgent = useCallback((payload: SuperAgentHandoffPayload) => {
    const targetChatId = payload.newChat === false ? lastAgentChat.current : null;
    const deferAnnounce = shouldDeferSuperAgentHandoffAnnounce({ ...agentRouteSnapshot.current, targetChatId });
    queueSuperAgentHandoff(payload, deferAnnounce ? { announce: false } : undefined);
    preloadWorkspaceSurface('agent');
    navigatePage({
      superAgent: true, superAgentChat: targetChatId,
      settings: null, assets: false, skills: false, templates: false, template: null,
    });
  }, [navigatePage]);
  const openSuperAgentChat = useCallback((chatId: string) => {
    preloadWorkspaceSurface('agent');
    navigatePage({ superAgent: true, superAgentChat: chatId, settings: null, assets: false, skills: false, templates: false, template: null });
  }, [navigatePage]);
  const openConnections = useCallback((entry: McpEntry) => {
    connectionEntry.current = entry;
    navigatePage({ settings: 'mcp', templates: false }, false, 'from-page');
  }, [navigatePage]);
  const openModelSettings = useCallback(() => openSettings('providers'), [openSettings]);
  const openProviderSettings = useCallback((provider?: string, entryFrom?: ProviderSetupEntry) => navigatePage(
    { settings: 'providers', provider: provider ?? null, ...(entryFrom ? { entryFrom } : {}), assets: false, skills: false, templates: false },
    false,
    entryFrom ? 'from-page' : undefined,
  ), [navigatePage]);
  const openAccountSettings = useCallback(() => openSettings('account'), [openSettings]);
  const openSubscriptionSettings = useCallback(() => openSettings('subscription'), [openSettings]);
  const openFreeImageStudio = useCallback((modelId?: string | null) => navigatePage({ studio: mediaEditorDestination('text-to-image', modelId ? `opendesign:${modelId}` : null), skill: null, studioTab: null, communityHub: null, settings: null, assets: false, skills: false, templates: false, ...lastExplore.current }, false, 'from-page'), [navigatePage]);
  const effectiveSaveState = editorState?.saveState || saveState;
  const chromeAssetsOpen = assetsOpen && !settings && !templatesPage;
  const chromeSkillsOpen = skillsOpen && !settings;
  const chromeSettingsOpen = Boolean(settings) || pageOpen || mobileEditorGate;
  const projectNavigation = useMemo(() => (
    showProjectNavigation && editorActive ? <span className="motion-project-navigation-trigger" hidden={sidebarOpen && !narrow}>
      <WorkspaceProjectsButton applicationRef={applicationRef} expanded={sidebarOpen} previewEnabled={!narrow && !sidebarOpen} onToggle={toggleSidebar}>
        {close => <WorkspaceSidebar archives={archives} currentId={projectId} close={close} expand={() => { close(); toggleSidebar(); }} onNavigate={close} query={projectQuery} setQuery={setProjectQuery} openSettings={openSettings} openTemplates={openMotionTemplates} />}
      </WorkspaceProjectsButton>
    </span> : null
  ), [showProjectNavigation, editorActive, sidebarOpen, narrow, toggleSidebar, archives, projectId, projectQuery, openSettings, openMotionTemplates]);
  const value: WorkspaceChrome = useMemo(() => ({
    workspace,
    switchingDisabled,
    guestMode,
    startGuestSignIn,
    setSourceUpdateAnchor,
    setSidebarTriggerHost,
    setGameTriggerHost,
    saveState: effectiveSaveState,
    registerEditor,
    beforeViewChange,
    openLibrary,
    openConnections,
    openModelSettings,
    openProviderSettings,
    openAccountSettings, openSubscriptionSettings, openFreeImageStudio,
    openHome, openHtmlCommunity, openProfile, openAssets, openAsset,
    openInSuperAgent,
    openSuperAgentChat,
    preloadSurface: preloadWorkspaceSurface,
    assetsOpen: chromeAssetsOpen,
    openSkills,
    skillsOpen: chromeSkillsOpen,
    toggleSidebar,
    sidebarOpen,
    navigationCollapsed,
    projectNavigation,
    settingsOpen: chromeSettingsOpen,
  }), [
    workspace,
    switchingDisabled,
    guestMode,
    startGuestSignIn,
    effectiveSaveState,
    registerEditor,
    beforeViewChange,
    openLibrary,
    openConnections,
    openModelSettings,
    openProviderSettings,
    openAccountSettings, openSubscriptionSettings, openFreeImageStudio,
    openHome, openHtmlCommunity, openProfile, openAssets, openAsset,
    openInSuperAgent,
    openSuperAgentChat,
    chromeAssetsOpen,
    openSkills,
    chromeSkillsOpen,
    toggleSidebar,
    sidebarOpen,
    navigationCollapsed,
    projectNavigation,
    chromeSettingsOpen,
  ]);
  const openSkill = (skill: string, mode?: 'sidebar-search') => {
    const specialty = openAdsEnabled ? creativeStudios.find((entry): entry is TechniqueStudio => entry.id === 'ads' && entry.surface === 'techniques' && entry.techniques.some(id => id === skill)) : undefined;
    navigatePage({ ...(specialty ? { specialty } : { skills: true }), skill, templates: false, ...lastExplore.current }, false, mode);
  };
  const selectAssetRoute = useCallback((assetId: string | null, assetVersion: string | null) => {
    if (readWorkspacePage(location.search, location.hash, location.pathname).assets) navigatePage({ assetId, assetVersion });
  }, [navigatePage]);
  const openStudio = (studio: StudioDestination | null, seed?: string | AssetDraft, mode?: 'from-page' | 'sidebar-search') => {
    if (studio?.studio.id === 'tv' && !opentvCloudEnabled) return;
    // A brief started from a technique studio keeps its Skill so its draft stays separate from other studios' briefs.
    const skill = typeof seed === 'object' && (studio?.studio.surface === 'techniques' || (studio?.landing && page.specialty)) ? page.skill : null;
    if (studio && seed) {
      const key = studioDraftKey(studio, skill);
      const existing = draftBoundary.studioDrafts.current.get(key);
      const nextDraft: AssetDraft = typeof seed === 'string'
        ? { modality: studio.scene.modality, prompt: seed, references: [] }
        : (!seed.prompt && !seed.guideExample && !seed.references.length && existing?.prompt
          ? { ...existing, model: undefined, source: undefined, preferredModel: seed.preferredModel ?? existing.preferredModel }
          : seed);
      draftBoundary.studioDrafts.current.set(key, nextDraft);
      setStudioVisit(number => number + 1);
    }
    navigatePage({ studio, skill, studioTab: null, communityHub: null, settings: null, assets: false, skills: false, templates: false, ...lastExplore.current },
      false, mode);
  };
  const openStudioFromPage = (studio: StudioDestination, seed?: string | AssetDraft) => openStudio(studio, seed, 'from-page');
  const chooseStudio = (entry: CreativeStudio, kind?: Modality, mode?: 'from-page' | 'sidebar-search') => {
    const canonical = resolveChooseStudioCanonicalPatch(entry, kind, studioRouteFlags, lastExplore.current);
    if (canonical.handled || entry.surface === 'editor') { if (canonical.patch) navigatePage(canonical.patch, false, mode); return; }
    if (entry.surface === 'techniques') navigatePage({ specialty: entry, skill: null, templates: false, ...lastExplore.current }, false, mode);
    else if (entry.id === 'cinema' && !kind) openStudio(mediaEditorDestination('text-to-video'), undefined, mode);
    else if (entry.id === 'sound' || kind === 'audio') {
      const keepCurrent = page.studio?.studio.id === entry.id && page.studio.scene.modality === 'audio';
      const target = {
        ...studioDestination(entry, keepCurrent ? page.studio!.scene.id : scenesForStudio(entry).find(scene => scene.modality === 'audio')?.id, keepCurrent ? page.studio!.model : null),
        mediaTab: true as const,
        ...(dockWorkspaceRail ? { workspaceRail: true as const } : {}),
      };
      navigatePage({ studio: target, soundTab: keepCurrent ? page.soundTab ?? null : null, skill: null, settings: null, assets: false, skills: false, templates: false, ...lastExplore.current },
        false, mode);
    } else if (page.studio?.studio.id === entry.id && (!kind || page.studio.scene.modality === kind)) {
      openStudio(studioDestination(entry, page.studio.scene.id, page.studio.model), undefined, mode);
    } else openStudio(studioDestination(entry, scenesForStudio(entry).find(scene => scene.modality === kind)?.id), undefined, mode);
  };
  const openAudioNav = (studio: StudioDestination, soundTab?: SoundTabId | null) => {
    navigatePage({ studio, soundTab: soundTab ?? null, skill: null, settings: null, assets: false, skills: false, templates: false, ...lastExplore.current });
  };
  const openModel = (modelOverview: string, fromPage = false) =>
    navigatePage({ modelOverview, templates: false, ...lastExplore.current }, false, fromPage ? 'from-page' : undefined);
  const openModelFromPage = (id: string) => openModel(id, true);
  const openStandaloneModelHub = (modelHub: string) => {
    navigatePage({ modelHub, templates: false, ...lastExplore.current }, false, 'from-page');
  };
  const openModelHub = (modelHub: string) => {
    const mediaTarget = findMediaShowcaseHubTarget(modelHub);
    if (mediaTarget) {
      setCommunityHubArrival(value => value + 1);
      navigatePage({
        studio: mediaEditorDestination(mediaTarget.sceneId),
        studioTab: 'community',
        communityHub: mediaTarget.id,
        skill: null,
        settings: null,
        assets: false,
        skills: false,
        templates: false,
        ...lastExplore.current,
      }, false, 'from-page');
      return;
    }
    openStandaloneModelHub(modelHub);
  };
  const openScenarioHub = useCallback((fromPage = false) => {
    navigatePage(resolveScenarioHubPatch(openAdsEnabled, lastExplore.current), false, fromPage ? 'from-page' : undefined);
  }, [navigatePage, openAdsEnabled]);
  const openScenario = useCallback((scenario: ScenarioId, runId?: string, fromPage = false, scenarioEntry?: WorkspacePage['scenarioEntry']) => {
    navigatePage({ scenario, scenarioEntry, scenarioRun: runId ?? null, scenarioStep: null, templates: false, ...lastExplore.current }, false, fromPage ? 'from-page' : undefined);
  }, [navigatePage]);
  // Count arrivals to template and discovery pages. Media forms report their own scene views.
  const routeView = resolveRouteArrival(page, templatesPage);
  useEffect(() => {
    if (!routeView) return;
    const hasProject = Boolean(projectId);
    if (routeView === 'explore') reportCreativePageView('explore', hasProject, { community: page.community, medium: page.medium ?? 'all' });
    else if (routeView.startsWith('model:')) reportCreativePageView('model_overview', hasProject, { model: page.modelOverview });
    else reportCreativePageView('creative_studio', hasProject, routeArrivalTarget(routeView, page));
    // Only an arrival counts; filter changes within Explore are reported as clicks.
  }, [routeView]);
  // Centralized Tracking v2 route arrival (`page_viewed`):
  // - Single route-level emitter for the entire Studio SPA (Section 7.1 Rule 2).
  // - Embedded hostChrome sub-views NEVER emit `page_viewed`.
  // - In-page tab/filter changes keep `v2RouteArrival.arrivalKey` stable and never duplicate.
  // - Disabled feature-gated routes redirecting to another route resolve to `null` (no ghost arrival).
  const v2RouteArrival = resolveV2PageArrival(
    page,
    {
      templatesPage,
      standaloneMcp,
      pathname: routerLocation.pathname,
      redirecting: routeRedirect !== null,
    },
    projectId,
  );
  const editorPendingHydration = Boolean(v2RouteArrival?.arrivalKey === 'studio:editor:default' && blocked);
  const v2RouteContextValue = useMemo<V2RouteContextValue>(
    () => ({
      arrival: v2RouteArrival,
      suppressed: v2RouteArrival === null,
    }),
    [
      v2RouteArrival?.arrivalKey,
      v2RouteArrival?.page,
      v2RouteArrival?.scene,
      v2RouteArrival?.studio,
      v2RouteArrival?.workType,
      v2RouteArrival?.workId,
      v2RouteArrival?.templateId,
    ],
  );
  // Sync module-level active page context synchronously before any child `useEffect` runs
  // so mount-time `element_viewed` calls inherit the exact current `{ page, scene, studio, workType }`.
  useLayoutEffect(() => {
    if (!hostChrome) {
      syncV2ActivePageContext(v2RouteArrival);
    }
  }, [
    hostChrome,
    v2RouteArrival?.arrivalKey,
    v2RouteArrival?.page,
    v2RouteArrival?.scene,
    v2RouteArrival?.studio,
    v2RouteArrival?.workType,
  ]);
  const v2InitialLoadReportedRef = useRef(false);
  const initialLoad = useRef<{ key: string; ms: number | undefined; hydrating: boolean } | null>(null);
  const v2RouteArrivalRef = useRef(v2RouteArrival);
  v2RouteArrivalRef.current = v2RouteArrival;
  const editorPendingHydrationRef = useRef(editorPendingHydration);
  editorPendingHydrationRef.current = editorPendingHydration;
  useEffect(() => {
    // Measure the first rendered arrival independently of tracking activation
    // and editor identity hydration. Keep attribution even for discarded timings.
    const key = v2RouteArrivalRef.current?.arrivalKey;
    const first = initialLoad.current;
    if (!first && key && !hostChrome && typeof performance !== 'undefined') {
      initialLoad.current = { key, ms: Math.max(0, Math.round(performance.now())), hydrating: editorPendingHydration };
    } else if (first) {
      // Resolving the initial editor identity is still the same arrival. A later
      // navigation (even back to the original key) must never inherit its time.
      if (first.hydrating && key?.startsWith('studio:editor:')) first.key = key;
      if (first.key !== key) first.ms = undefined;
      first.hydrating &&= editorPendingHydration;
    }
    const emitArrival = () => {
      const arrival = v2RouteArrivalRef.current;
      if (!arrival) {
        clearV2ActivePageContext();
        return;
      }
      if (hostChrome || editorPendingHydrationRef.current || !isTrackingV2Active()) return;
      const isInitialArrival = !v2InitialLoadReportedRef.current;
      const attr = captureV2AttributionFromLocation();
      const loadMs = isInitialArrival && initialLoad.current?.key === arrival.arrivalKey && !wasStartupHidden()
        ? initialLoad.current?.ms
        : undefined;
      const status = trackV2PageViewed(
        {
          page: arrival.page,
          ...(arrival.scene ? { scene: arrival.scene } : {}),
          ...(arrival.workId ? { work_id: arrival.workId } : {}),
          ...(arrival.templateId ? { template_id: arrival.templateId } : {}),
          referrer_kind: isInitialArrival ? attr.referrerKind : 'internal',
          ...(attr.utmSource ? { utm_source: attr.utmSource } : {}),
          ...(attr.utmMedium ? { utm_medium: attr.utmMedium } : {}),
          ...(attr.utmCampaign ? { utm_campaign: attr.utmCampaign } : {}),
          ...(attr.utmContent ? { utm_content: attr.utmContent } : {}),
          ...(attr.utmTerm ? { utm_term: attr.utmTerm } : {}),
          ...(attr.refShareId ? { ref_share_id: attr.refShareId } : {}),
          ...(attr.refWorkId ? { ref_work_id: attr.refWorkId } : {}),
          ...(attr.referralCode ? { referral_code: attr.referralCode } : {}),
          ...(loadMs !== undefined ? { load_ms: loadMs } : {}),
        },
        {
          studio: arrival.studio,
          workType: arrival.workType,
          arrivalKey: arrival.arrivalKey,
        },
      );
      if (status === 'queued') {
        v2InitialLoadReportedRef.current = true;
      }
    };
    if (isTrackingV2Active()) {
      emitArrival();
      return;
    }
    return onTrackingV2Activated(() => {
      emitArrival();
    });
  }, [v2RouteArrival?.arrivalKey, v2RouteArrival?.page, v2RouteArrival?.scene, hostChrome, editorPendingHydration]);
  // Where the top navigation is shown, so its clicks segment by the page the user was on.
  const navTrackingPage = resolveNavTrackingPage(page, { templatesPage, standaloneMcp });
  // Keep listening for checkout returns after the sidebar drawer closes.
  const markPricingCheckout = useCheckoutReturnRefresh(navTrackingPage, 'header_pricing', undefined, { enabled: !hostChrome });
  const returnToExplore = () => {
    if (source && (fromExplore || source.sidebarSearch) && restoreWorkspaceSource(source)) return;
    const filters = page.motion || page.cinemaLanding || page.modelOverview || page.modelHub || page.specialty || page.scenarioHub || page.scenario || page.studio || page.skills
      ? { community: page.community, medium: page.medium } : lastExplore.current;
    navigatePage({ explore: true, workspaceRail: page.workspaceRail || source?.sidebarSearch, templates: false, ...filters });
  };
  const returnToSuperAgent = () => {
    if (source && fromSuperAgent && restoreWorkspaceSource(source)) return;
    navigatePage(resolveSuperAgentReturnPatch(sourcePage, returnSource, lastAgentChat.current));
  };
  const closeSkills = () => {
    skillsReturnFocus.current = skillsTrigger.current;
    returnToExplore();
  };
  const openMcp = (client?: McpClient, example?: string, fromPage = false, keepWorkspaceRail = false) => {
    connectionEntry.current = 'app_header';
    navigatePage({ settings: 'mcp', templates: false, mcpExample: example ?? null, ...(client && { client, setup: 'agent' }), ...(keepWorkspaceRail && { workspaceRail: true }) }, false, fromPage ? 'from-page' : undefined);
  };
  const openPage = (target: 'explore' | 'inspiration' | 'html-community' | 'profile' | 'mcp' | 'plugins' | 'agent', client?: McpClient, example?: string) => {
    if (target === 'explore') { openHome(); return; }
    if (target === 'inspiration') {
      navigatePage({ explore: true, workspaceRail: true, community: null, medium: null, templates: false });
      return;
    }
    if (target === 'html-community') { openHtmlCommunity(null, dockWorkspaceRail); return; }
    if (target === 'profile') { openProfile(); return; }
    if (target === 'plugins') {
      navigatePage({ plugins: true, skill: null, settings: null, templates: false, template: null });
      return;
    }
    if (target === 'agent') {
      if (!navSuperAgentActive && lastAgentChat.current) {
        navigatePage({ superAgent: true, superAgentChat: lastAgentChat.current, superAgentMode: null, settings: null, templates: false, template: null });
        return;
      }
      navigatePage({ superAgent: true, superAgentChat: null, superAgentMode: null, settings: null, templates: false, template: null });
      setAgentHomeVisit(visit => visit + 1);
      return;
    }
    openMcp(client, example, false, navCurrentPage === 'mcp' ? Boolean(navPage.workspaceRail) : dockWorkspaceRail);
  };
  const openAgentStart = (mode: SuperAgentRouteMode | null) => {
    navigatePage(
      resolveAgentModeRoutePatch(mode, studioRouteFlags, {
        explicit: true,
        exploreFilters: lastExplore.current,
      }),
    );
  };
  const desktopMenuHandlerRef = useRef<(action: DesktopMenuAction) => void>(() => {});
  desktopMenuHandlerRef.current = action => {
    if (action === 'open-settings') openSettings('general');
    else if (action === 'open-about') openSettings('about');
    else if (action === 'open-help') openSettings('help');
    else if (action === 'open-agent-runtimes') openSettings('local');
    else if (action === 'open-mcp-connect') openMcp();
    else if (action === 'new-project') navigatePage({ explore: true, templates: false });
    else if (action === 'check-updates') {
      void getDesktopHostBridge()?.invoke(HOST_CAPABILITIES.UPDATER, 'checkForUpdates');
      openSettings('about');
    } else if (action === 'export-logs') {
      void exportDesktopDiagnosticBundle().then(result => {
        if (result.ok) {
          navigationToast.showToast(t('Diagnostic logs exported'), 'info', 'feedback');
        } else if (!result.canceled) {
          navigationToast.showToast(
            result.error || t('Could not export diagnostics. Use the command line if Studio cannot connect.'),
            'error',
            'feedback',
          );
        }
      });
    } else if (action === 'report-issue') {
      void openExternalUrl(`${GITHUB_REPOSITORY}/issues/new/choose`);
    } else if (action === 'join-community-feishu' || action === 'join-community-discord') {
      void openExternalUrl(action === 'join-community-feishu' ? feishu.href : discord.href);
    } else if (action === 'reload-app') {
      window.location.reload();
    }
  };
  useEffect(() => subscribeDesktopMenuActions(action => desktopMenuHandlerRef.current(action)), []);
  const blockedSettings = settings === 'local' && !localAgentsEnabled;
  const visibleSettings = templatesPage || standaloneMcp || blockedSettings ? null : settings;
  const showStudioBackToExplore = (page.studio?.scene.modality === 'image' || page.studioTab === 'community') && fromExplore && !sourcePage.community && !sourcePage.medium;
  const openTemplateFromOverlay = (id: string) => {
    if (switchingDisabled) return;
    if (guestMode) {
      startGuestSignIn({ action: 'use_template', templateId: id });
      return;
    }
    void (sessionId ? workspace.createArtifact(sessionId, id) : workspace.startSession(undefined, id));
  };
  const overlaySharedProps = {
    page,
    projectId,
    sessionId,
    locale,
    connectionsOpen,
    templatesPage,
    detailOnly,
    libraryBusy,
    switchingDisabled,
    guestMode,
    onGuestTemplateSignIn: (templateId: string, requestId: string) =>
      startGuestSignIn({ action: 'use_template', templateId, idempotencyKey: requestId }),
    workspaceError: guestMode && workspace.errorSource === 'connection' ? '' : workspace.error,
    cardPreview,
    libraryTrigger,
    collectionSkillTrigger,
    navigatePage,
    beforeViewChange,
    closeStandalonePreview,
    returnToExplore,
    openSkill,
    openScenario: workflowsEnabled ? openScenario : undefined,
    openProject: (id: string) => workspace.open('projects', id),
    openTemplate: openTemplateFromOverlay,
  };
  const navTemplatesPage = navPage.templates && !hostChrome;
  const navConnectionsOpen = navPage.templates || (Boolean(navPage.template) && !navPage.templates);
  const navStandaloneMcp = navPage.settings === 'mcp' && !navPage.mcpInSettings;
  const navSettings = navTemplatesPage || navStandaloneMcp ? null : navPage.settings;
  const navSuperAgentActive = navPage.superAgent && !navSettings && !navTemplatesPage;
  const navOdiActive = Boolean(navPage.odi) && !navSettings && !navTemplatesPage;
  // The embedded TV hub owns the bottom-right Help button. Project canvases open in Agent.
  const tvHubActive = opentvCloudEnabled && navPage.specialty?.id === 'tv'
    && !navPage.skills && !navPage.settings && !navTemplatesPage && !parseTvStudioWorkspaceSubPath(navPage.tvPath);
  const helpInSidebar = navPage.htmlCommunity || navPage.workflowApps || tvHubActive
    || (narrow && (navSuperAgentActive || (!navSettings && !navTemplatesPage && navPage.specialty?.id === 'game')));
  const navCurrentPage = navTemplatesPage || navPage.explore || ((Boolean(navPage.modelHub) || Boolean(navPage.modelOverview)) && !navSettings) || (navPage.skills && !navSettings) ? 'explore' : (navPage.htmlCommunity && !navSettings) ? 'html-community' : (navPage.profile && !navSettings) ? 'profile' : navStandaloneMcp ? 'mcp' : (navPage.plugins && !navSettings) ? 'plugins' : navSuperAgentActive ? 'agent' : null;
  const navEditorRoute = !navStandaloneMcp && !navSettings && !isWorkspacePageOpen(navPage, navTemplatesPage);
  const navEditorActive = navEditorRoute && !navConnectionsOpen;

  const openNewAgentTask = useCallback(() => {
    navigatePage({ superAgent: true, superAgentChat: null, superAgentMode: null, settings: null, assets: false, skills: false, templates: false, template: null });
    // Reset alongside the destination route, never in the studio we're leaving.
    startRouteTransition(() => setAgentHomeVisit(visit => visit + 1));
  }, [navigatePage]);
  const openOdi = useCallback(() => {
    navigatePage({ odi: true, settings: null, assets: false, skills: false, templates: false, template: null });
  }, [navigatePage]);

  const navDesignWorkflow = navPage.scenarioEntry === 'design';
  const collapsedPageTitle = resolveCollapsedPageTitle({
    navPage, navSettings, navTemplatesPage, navCurrentPage, navDesignWorkflow, navEditorActive, t,
  });
  const showMobileNavigation = narrow && !hostChrome;
  // Browse pages (Explore home, Model hubs, Community, MCP, Plugins, Skills) and standalone media generators
  // (Image, Video, Audio) show the global horizontal top bar with full-bleed width.
  // Browse destinations reached from Create and its search keep the workspace sidebar docked.
  // Entering Studios, Super Agent, Library, or Settings switches to Studio Mode: hides the top bar
  // and docks the full-height left workspace panel.
  const desktopShell = !hostChrome && !narrow;
  const isMediaToolPage = !navSettings && !navPage.designScene && !navPage.specialty && !navPage.cinemaLanding
    && (Boolean(navPage.soundTab) || Boolean(navPage.studio?.scene.modality));
  const isExploreBrowseTemplateLibrary = navTemplatesPage
    && !navPage.odi
    && !navPage.motion
    && !navPage.superAgent
    && !navPage.specialty
    && !navPage.designScene
    && !navPage.shortDrama
    && !navPage.cinemaLanding
    && !navPage.scenario
    && !navPage.scenarioHub
    && !navPage.workflowApps
    && !navPage.assets
    && !navSettings;
  const isBrowseFullWidth = !navPage.workspaceRail && (isExploreBrowseTemplateLibrary
    || (!navTemplatesPage
      && ((navPage.explore && !navSettings)
        || (navPage.htmlCommunity && !navSettings)
        || (navPage.profile && !navSettings)
        || ((Boolean(navPage.modelHub) || Boolean(navPage.modelOverview)) && !navSettings)
        || (navPage.cinemaLanding && !navSettings)
        || navCurrentPage === 'plugins'
        || (navPage.skills && !navSettings)
        || isMediaToolPage)));
  const dockWorkspaceRail = desktopShell && !isBrowseFullWidth;
  const showHomeTopNav = desktopShell && !dockWorkspaceRail;
  const prevDockWorkspaceRailRef = useRef(dockWorkspaceRail);
  useEffect(() => {
    const wasDocked = prevDockWorkspaceRailRef.current;
    prevDockWorkspaceRailRef.current = dockWorkspaceRail;
    // Entering a Studio/workspace from a full-width page (e.g. Explore) always expands the workspace rail.
    if (!wasDocked && dockWorkspaceRail && !appSidebarOpen) {
      updateAppSidebarOpen(true);
    }
  }, [dockWorkspaceRail, appSidebarOpen, updateAppSidebarOpen]);
  const showCollapsedWorkspaceBar = dockWorkspaceRail && !appSidebarOpen;
  const showTopHeader = showMobileNavigation || showCollapsedWorkspaceBar;
  const communityHeader = navPage.workspaceRail && routerLocation.pathname.replace(/\/$/, '') === HOME_COMMUNITY_PATH;
  const workspaceExplore = navPage.workspaceRail && !navTemplatesPage && !navSettings
    && (navPage.explore || navPage.htmlCommunity) && !communityHeader;
  const mediaTabs = (isMediaToolPage || communityHeader) && !showHomeTopNav ? <div data-media-tabs ref={setMediaTabsHost} /> : null;
  const gamePreviewHeader = !hostChrome && !navSettings && !navTemplatesPage && (navPage.specialty?.id === 'game' || Boolean(navPage.superAgent && navPage.superAgentMode === 'game')) && activeGameId != null;
  const sessionHeader = gamePreviewHeader || (!hostChrome && navSuperAgentActive && Boolean(navPage.superAgentChat));
  const bfBannerVisible = !hostChrome && bfBannerShown;
  const desktopApp = isDesktopApp();
  useEffect(() => {
    const appEl = applicationRef.current;
    if (!appEl) return;
    let lastTop = -1;
    let rafId: number | null = null;
    const syncWorkspaceTop = () => {
      const workspaceEl = appEl.querySelector<HTMLElement>('.om-app-stage-body > .motion-workspace');
      if (!workspaceEl) return;
      const top = Math.max(0, Math.round(workspaceEl.getBoundingClientRect().top));
      if (top === lastTop) return;
      lastTop = top;
      document.documentElement.style.setProperty('--om-workspace-top', `${top}px`);
    };
    const scheduleSync = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncWorkspaceTop();
      });
    };
    syncWorkspaceTop();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(scheduleSync);
    observer.observe(appEl);
    const stage = appEl.querySelector('.om-app-stage');
    const workspaceElement = appEl.querySelector('.om-app-stage-body > .motion-workspace');
    if (stage) observer.observe(stage);
    if (workspaceElement) observer.observe(workspaceElement);
    return () => {
      observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [bfBannerVisible, hostChrome]);

  const openGame = (gameId: string, mode?: 'sidebar-search') => {
    if (gameStudioEnabled) {
      const gameStudio = creativeStudios.find((entry): entry is TechniqueStudio => entry.id === 'game' && entry.surface === 'techniques');
      if (gameStudio) {
        navigatePage({ specialty: gameStudio, skill: null, gameId, templates: false, ...lastExplore.current }, false, mode);
        return;
      }
    }
    navigatePage({
      superAgent: true,
      superAgentChat: null,
      superAgentMode: 'game',
      gameId,
      settings: null,
      assets: false,
      skills: false,
      templates: false,
      template: null,
    }, false, mode);
  };
  const openDesignScene = (designScene: DesignSceneTarget, mode?: 'sidebar-search') => {
    const patch = resolveOpenDesignScenePatch(designScene, studioRouteFlags, lastExplore.current);
    if (patch) navigatePage(patch, false, mode);
  };
  // Only the rail and its narrow drawer override the shared top navigation search actions.
  const sidebarSearchNavigation: Partial<WorkspaceSearchProps> = {
    onBrowseTemplates: openLibraryFrom(true),
    onSkill: id => openSkill(id, 'sidebar-search'),
    onScene: scene => openStudio(scene, undefined, 'sidebar-search'),
    onStudio: studio => chooseStudio(studio, undefined, 'sidebar-search'),
    onCommunity: feed => navigatePage({ explore: true, community: feed.id, medium: null, templates: false }, false, 'sidebar-search'),
    onOpenGame: id => openGame(id, 'sidebar-search'),
    onOpenBrandKit: brandKitEnabled ? id => navigatePage({ settings: 'brand-kit', brandKit: id ?? null, templates: false }, false, 'sidebar-search') : undefined,
    onOpenMcp: () => {
      connectionEntry.current = 'app_header';
      navigatePage({ settings: 'mcp', templates: false }, false, 'sidebar-search');
    },
    onOpenScenario: workflowsEnabled ? scenario => navigatePage({ scenario, templates: false, ...lastExplore.current }, false, 'sidebar-search') : undefined,
    onOpenScenarioHub: workflowsEnabled ? () => navigatePage(resolveScenarioHubPatch(openAdsEnabled, lastExplore.current), false, 'sidebar-search') : () => openPage('inspiration'),
    onOpenDesignScene: designScene => openDesignScene(designScene, 'sidebar-search'),
  };
  const appNavProps: AppNavigationProps = {
    currentPage: navCurrentPage,
    activeChatId: navPage.superAgent ? navPage.superAgentChat : null,
    activeGameId: !navTemplatesPage && !navSettings && navPage.specialty?.id === 'game' ? (navPage.gameId ?? null) : null,
    destination: navTemplatesPage ? null : navPage.studio,
    soundTab: navTemplatesPage ? null : navPage.soundTab ?? null,
    specialty: navPage.specialty,
    motionActive: !navTemplatesPage && (navPage.motion || navEditorActive || (navSuperAgentActive && !navPage.superAgentChat && navPage.superAgentMode === 'motion')),
    designActive: !navTemplatesPage && (Boolean(navPage.designScene) || navDesignWorkflow || (navSuperAgentActive && !navPage.superAgentChat && navPage.superAgentMode === 'design')),
    shortDramaActive: !navTemplatesPage && navPage.shortDrama,
    onOpenShortDrama: () => navigatePage({ shortDrama: true, templates: false }),
    cinemaActive: !navTemplatesPage && navPage.cinemaLanding,
    scenarioActive: !navTemplatesPage && !navSettings && !navDesignWorkflow
      ? (navPage.scenario ?? (navPage.scenarioHub ? 'hub' : null))
      : null,
    settings: navSettings,
    odiActive: navOdiActive,
    trackingPage: navTrackingPage,
    onNewTask: openNewAgentTask,
    onOpenOdi: openOdi,
    onOpenAgentStart: openAgentStart,
    onSelectChat: chatId => navigatePage({ superAgent: true, superAgentChat: chatId, superAgentMode: null, settings: null, assets: false, skills: false, templates: false, template: null }),
    onOpenPage: openPage,
    onNavigate: openStudio,
    onNavigateSound: openAudioNav,
    onChooseStudio: chooseStudio,
    onOpenScenario: workflowsEnabled ? (id, runId) => openScenario(id, runId) : undefined,
    onOpenScenarioHub: workflowsEnabled ? () => openScenarioHub() : undefined,
    openSettings,
    openAsset,
    onCommunity: feed => navigatePage({ explore: true, workspaceRail: dockWorkspaceRail, community: feed.id, medium: null, templates: false }),
    onSkill: openSkill,
    onOpenDesignScene: openDesignScene,
    onOpenDesignProject: (id, designScene = 'projects') => navigatePage({ designScene, designProject: id, templates: false, ...lastExplore.current }),
    onOpenMotionProject: id => { void workspace.open('projects', id); },
    onOpenGame: openGame,
    onOpenBrandKit: brandKitEnabled ? kitId => navigatePage({ settings: 'brand-kit', brandKit: kitId ?? null, assets: false, skills: false, templates: false }) : undefined,
    onOpenMcp: () => openMcp(undefined, undefined, false),
    onOpenModelHub: openStandaloneModelHub,
    onNotify: (msg, tone = 'info') => navigationToast.showToast(msg, tone, 'feedback'),
  };

  const sidebarProps = {
    ...appNavProps, pathname: routerLocation.pathname, searchNavigation: sidebarSearchNavigation,
    showHelp: !editorRoute && helpInSidebar, onPricingCheckout: markPricingCheckout,
  };

  const magi2Suppressed = hostChrome || presentation.embedded || isMagi2ModalRouteSuppressed(page);
  const magi2SeenParam = typeof location !== 'undefined' && /[?&]od_bf_seen=/.test(location.search);
  const [magi2Activated, setMagi2Activated] = useState(!magi2Suppressed || magi2SeenParam);
  useEffect(() => {
    if ((!magi2Suppressed || magi2SeenParam) && !magi2Activated) setMagi2Activated(true);
  }, [magi2Suppressed, magi2SeenParam, magi2Activated]);

  return <AgentTasksProvider activeChatId={page.superAgent ? page.superAgentChat : null}>
    <V2RouteContext.Provider value={v2RouteContextValue}>
    <WorkspaceChromeContext.Provider value={value}>
    <SignoutConfirmation>
    <WorkspaceBriefs epoch={draftBoundary.assetLibraryEpoch}>
    {cloudWeb && <WorkspaceGoogleOneTap
      bfBannerVisible={bfBannerVisible} hostChrome={hostChrome}
      stayOnPage={() => Boolean(editorActive || page.assetAccess || page.motion || page.shortDrama || page.gameId || page.superAgent || page.studio || page.designScene || page.designProject || page.specialty || page.cinemaLanding || page.scenario || page.scenarioHub || page.workflowApps || (page.explore && hasPreservedUnsavedDraft(null, readAuthPendingDraft())))}
      onPromptSettled={setOneTapSettled}
      showToast={navigationToast.showToast} dismissToast={navigationToast.dismissToast}
    />}
    <StudioToastViewport {...navigationToast} />
    <StudioConnectionToast reconnecting={reconnecting} />
    {isDesktopApp() && <Suspense fallback={null}><LazyDesktopUpdatePrompt /></Suspense>}
    {archives.manager}
    <div ref={applicationRef} className="om-application" data-embedded={presentation.embedded} data-host-chrome={hostChrome} data-has-bf-banner={bfBannerVisible || undefined} data-navigation-collapsed={navigationCollapsed}>
      <div
        className="om-app-shell"
        data-unified-nav={showHomeTopNav || undefined}
        data-agent-landing={navSuperAgentActive && !navPage.superAgentChat ? navPage.superAgentMode ?? undefined : undefined}
      >
        {bfBannerVisible && (!showHomeTopNav || !desktopApp) && (
          <BlackFridayTopBanner trackingPage={navTrackingPage} onClose={closeBfBanner} onExpire={expireBfBanner} />
        )}
        {showHomeTopNav && (
          <Suspense fallback={<div className="om-home-topnav-placeholder" style={{ height: 52, minHeight: 52, flex: '0 0 auto' }} aria-hidden="true" />}>
            <LazyHomeTopNav {...appNavProps} />
          </Suspense>
        )}
        {bfBannerVisible && showHomeTopNav && desktopApp && (
          <BlackFridayTopBanner trackingPage={navTrackingPage} onClose={closeBfBanner} onExpire={expireBfBanner} />
        )}
        <div className="om-app-shell-body">
          {dockWorkspaceRail && (
            <div
              className="om-app-sidebar-slot"
              data-collapsed={!appSidebarOpen || undefined}
              aria-hidden={!appSidebarOpen || undefined}
              inert={!appSidebarOpen || undefined}
            >
              <AppSidebar
                {...sidebarProps}
                workspaceOnly
                showFooterAccount={editorRoute}
                visible={appSidebarOpen}
                onCollapse={() => updateAppSidebarOpen(false)}
                loginBonus={cloudWeb && !hostChrome && !presentation.embedded && !narrow && appSidebarOpen ? <SidebarLoginBonusCard page={navTrackingPage} guest={hostedAccount?.state === 'signed-out'} oneTapSettled={oneTapSettled && !campaignModalOpen} suppressed={campaignModalOpen} onActivateFreeImage={openFreeImageStudio} /> : undefined}
              />
            </div>
          )}
          {showMobileNavigation && (
            <Dialog.Root open={appSidebarDrawerOpen} onOpenChange={setAppSidebarDrawerOpen}>
              <Dialog.Portal>
                <Dialog.Backdrop className="hf-overlay-backdrop" />
                <Dialog.Popup
                  className="om-app-sidebar-drawer"
                  aria-label={t('Application navigation')}
                  onKeyDown={event => event.stopPropagation()}
                >
                  <AppSidebar
                    {...sidebarProps}
                    inDrawer
                    showMediaShortcuts={isBrowseFullWidth}
                    onCollapse={() => setAppSidebarDrawerOpen(false)}
                    onAfterNavigate={() => setAppSidebarDrawerOpen(false)}
                  />
                </Dialog.Popup>
              </Dialog.Portal>
            </Dialog.Root>
          )}
          <div className="om-app-stage">
            {cloudWeb && <AuthRecoveryNotice
              signedIn={!guestMode && Boolean(workspace.status)}
              onRetry={workspace.retryConnection}
              opening={opening && (opening.draft.action !== 'open_editor' || workspace.catalogLoaded) ? opening : null}
              onDismissOpening={() => setOpening(null)}
              onResumePendingDraft={resumePendingDraft}
            />}
            <div className="om-app-stage-body" data-workspace-explore={workspaceExplore || undefined}>
              {!hostChrome && !showTopHeader && !showHomeTopNav && <DesktopWindowControls floating />}
              {!hostChrome && !showTopHeader && !showHomeTopNav && !editorRoute && !sessionHeader && <StageTopRightBar mediaTabs={mediaTabs} trackingPage={navTrackingPage}>
                <ApplicationAccountMenu variant="header" settings={settings} openSettings={openSettings} trackingPage={navTrackingPage} />
              </StageTopRightBar>}
              {showTopHeader && (
                <AppCollapsedTopBar
                  {...appNavProps}
                  mediaTabs={mediaTabs}
                  underTopNav={showHomeTopNav}
                  triggerHost={gamePreviewHeader ? gameTriggerHost ?? sidebarTriggerHost : (showCollapsedWorkspaceBar || sessionHeader) && navSuperAgentActive ? sidebarTriggerHost : null}
                  sidebarCollapsed={!appSidebarOpen || narrow}
                  onExpand={() => narrow ? setAppSidebarDrawerOpen(true) : updateAppSidebarOpen(true)}
                  pageTitle={collapsedPageTitle}
                />
              )}
              <div className="motion-workspace">
                {cloudWeb && !hostChrome && !presentation.embedded && !navPage.workflowApps && !navOdiActive && navSettings !== 'channels' && (!dockWorkspaceRail || !appSidebarOpen || narrow) && <div className="om-app-floating-login-bonus">
                  <SidebarLoginBonusCard page={navTrackingPage} guest={hostedAccount?.state === 'signed-out'} oneTapSettled={oneTapSettled && !campaignModalOpen} suppressed={campaignModalOpen} onActivateFreeImage={openFreeImageStudio} />
                </div>}
      {isRoutePending && <div className="motion-route-progress" role="progressbar" aria-hidden="true" />}
      <Dialog.Root open={showProjectNavigation && sidebarOpen && narrow && editorActive && !mobileEditorGate} onOpenChange={setSidebarOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="hf-overlay-backdrop motion-sidebar-backdrop" />
          <Dialog.Popup id="om-project-navigation" className="motion-sidebar-drawer" aria-label={t('Project list')} onKeyDown={event => event.stopPropagation()}>
            <WorkspaceSidebar archives={archives} currentId={projectId} close={() => setSidebarOpen(false)} query={projectQuery} setQuery={setProjectQuery} openSettings={openSettings} openTemplates={openMotionTemplates} />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      {showProjectNavigation && !narrow && editorRoute && <div id="om-project-navigation" className="om-project-navigation om-collapsible" data-collapsed={!sidebarOpen || navigationCollapsed} aria-hidden={!sidebarOpen || navigationCollapsed} inert={!sidebarOpen || navigationCollapsed}>
        <WorkspaceSidebar archives={archives} currentId={projectId} close={() => setSidebarOpen(false)} query={projectQuery} setQuery={setProjectQuery} openSettings={openSettings} openTemplates={openMotionTemplates} />
      </div>}
      {switchingProject && editorRoute && <MotionLoading label={t('Saving…')} />}
      <div className="motion-workspace-content" hidden={!desktopEditorVisible} aria-hidden={!desktopEditorVisible} inert={!desktopEditorVisible}>
        {visibleNotice && (agentLockNotice ? (
          <div key={noticeKey} className="motion-agent-lock-notice">
            <div className="motion-agent-lock-status" role="status">
              <RiInformationLine size={16} />
              <span title={t(notice)}>{t(notice)}</span>
            </div>
            <Button type="button" variant="ghost" size="xs" className="size-ctl-sm" aria-label={t('Dismiss notice')}
              onClick={dismissNotice} icon={<RiCloseLine size={14} />} />
          </div>
        ) : <ErrorNotice key={noticeKey} message={notice} onDismiss={dismissNotice} />)}
        <ArtifactViewActive.Provider value={desktopEditorVisible}>
          {children}
        </ArtifactViewActive.Provider>
      </div>
      {mobileEditorGate && (
        <div className="om-explore-host">
          <Suspense fallback={null}><LazyMobileEditorDesktopGuide
            href={location.href}
            onExplore={openHome}
            onCopyFeedback={(feedbackMessage, tone) => navigationToast.showToast(feedbackMessage, tone, 'feedback')}
          /></Suspense>
        </div>
      )}
      <SessionActionsContext.Provider value={sessionHeader ? (
        <SessionHeaderActions settings={settings} openSettings={openSettings} trackingPage={navTrackingPage} onOpenMcp={gamePreviewHeader ? () => openPage('mcp') : undefined} />
      ) : null}>
      <MediaTabsHost.Provider value={mediaTabsHost}>
      {checkingLogin ? <RouteLoadingFallback /> : <RouteViewport
        page={settings && lastAgentChat.current ? { ...page, superAgentChat: lastAgentChat.current } : page}
        routeTransitionPending={routeTransitionPending}
        projectId={projectId}
        source={source}
        fromExplore={Boolean(fromExplore)}
        fromSuperAgent={fromSuperAgent}
        fromSuperAgentStudio={fromSuperAgentStudio}
        hostChrome={hostChrome}
        templatesPage={templatesPage}
        connectionsOpen={connectionsOpen}
        lastExplore={lastExplore.current}
        exploreCampaign={exploreCampaign}
        motionEditorDisabled={motionEditorDisabled}
        motionTemplatesOpen={motionTemplatesOpen}
        standaloneMcp={standaloneMcp}
        visibleSettings={visibleSettings}
        showStudioBackToExplore={Boolean(showStudioBackToExplore)}
        connectionEntry={connectionEntry.current}
        onActiveGameChange={setActiveGameId}
        {...draftBoundary}
        communityHubArrival={communityHubArrival}
        agentHomeVisit={agentHomeVisit}
        selectedAgentMode={selectedAgentMode}
        skillBriefs={skillBriefs}
        libraryTrigger={libraryTrigger}
        openLibrary={value.openLibrary}
        openModelSettings={value.openModelSettings}
        openProviderSettings={value.openProviderSettings}
        navigatePage={navigatePage}
        openHome={openHome}
        openSettings={openSettings}
        closeSettings={closeSettings}
        openMcp={openMcp}
        openSkill={openSkill}
        closeSkills={closeSkills}
        openStudio={openStudio}
        openStudioFromPage={openStudioFromPage}
        chooseStudio={chooseStudio}
        openModelFromPage={openModelFromPage}
        openModelHub={openModelHub}
        openScenarioHub={openScenarioHub}
        openScenario={openScenario}
        openMotionEditor={openMotionEditor}
        openMotionProject={id => workspace.open('projects', id)}
        returnToExplore={returnToExplore}
        returnToSuperAgent={returnToSuperAgent}
        selectAssetRoute={selectAssetRoute}
        onNotify={appNavProps.onNotify}
      />}
      </MediaTabsHost.Provider>
      </SessionActionsContext.Provider>
      <OverlayLayer {...overlaySharedProps} placement="in-workspace" />
      {!cloudWeb && !hostChrome && (
        <SourceUpdateNotice
          anchor={sourceUpdateAnchor}
          hidden={creationLanding}
          onNotify={appNavProps.onNotify}
        />
      )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <OverlayLayer {...overlaySharedProps} placement="portal" />
    {!editorRoute && !hostChrome && !helpInSidebar && !navOdiActive && <HelpMenu />}
    {cloudWeb && <EntitlementModalHost />}
    <MonetizationGateModal />
    {magi2Activated && (
      <OptionalModalErrorBoundary>
        <Suspense fallback={null}>
          <LazyMagi2LaunchModal trackingPage={navTrackingPage} suppressed={magi2Suppressed} />
        </Suspense>
      </OptionalModalErrorBoundary>
    )}
    </WorkspaceBriefs>
  </SignoutConfirmation>
  </WorkspaceChromeContext.Provider>
  </V2RouteContext.Provider>
  </AgentTasksProvider>;
}

export function WorkspaceMenuButton() {
  const { t } = useI18n();
  const { toggleSidebar, sidebarOpen, navigationCollapsed, workspace } = useWorkspaceChrome();
  const visible = sidebarOpen && !navigationCollapsed;
  // Collapsing the docked navigation is a toggle, not a dismiss, so the icon-only
  // control keeps its tooltip in both states like the app-sidebar toggle.
  return <Tooltip label={t(visible ? 'Collapse project list' : 'Open project list')} wrap><Button variant="plain" className="motion-icon-button motion-workspace-menu" onClick={event => { if (!visible) trackStudioClick('header', 'open_project_drawer', workspace.status?.projectId, clickMethod(event)); toggleSidebar(); }} aria-expanded={visible} aria-label={t(visible ? 'Collapse project list' : 'Open project list')}><RiSideBarLine size={16} className="motion-icon" /></Button></Tooltip>;
}
