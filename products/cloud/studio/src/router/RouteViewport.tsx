import { CreationSkillsContext, type CreationLibrary } from './CreationSkillsContext';
import { htmlCommunityAvailable } from '../utils/htmlCommunityAvailable';
import type { ExploreCampaign } from '../motion/campaignAttribution';
import { Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { DeferredHomeTemplateGallery } from './DeferredHomeTemplateGallery';
import type { AdsStudioDraft } from '../scenario/ScenarioHub';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { ShortDramaPreview } from './ShortDramaPreview';
import type { GameCard } from '../../../shared/game-contract';
import { creativeStudios, type CreativeStudio, type TechniqueStudio } from '../../../shared/studio-catalog';
import type { ScenarioId } from '../../../shared/scenarios';
import { findScenarioRouting } from '../motion/routingMeta';
import { useI18n } from '../i18n/I18n';
import type { AssetDraft } from '../motion/AssetComposer';
import { hasSkillBriefContent, hasUnsentStudioDrafts } from '../motion/studioDraftContent';
import { useUnsentContent } from '../motion/unsentContent';
import type { LibraryAssetTab } from '../motion/AssetsPage';
import { mediaEditorDestination, motionStudio, type StudioDestination } from '../motion/studioDestinations';
import { reportCreativeClick } from '../motion/exploreTracking';
import { useExploreClarity } from '../motion/exploreClarity';
import type { McpClient } from '../motion/mcpClients';
import type { McpEntry } from '../motion/pageTracking';
import { SettingsSurfaceBoundary } from '../motion/SettingsSurfaceBoundary';
import type { SkillParameters } from '../motion/skillCatalog';
import type { SoundTabId } from '../motion/soundTabs';
import { getPrivateAccountLeaveEpoch } from '../motion/swrCache';
import { queueSuperAgentHandoff } from '../motion/superAgentHandoff';
import {
  buildTvCanvasArtifactUrl,
  isAllowedTvHandoffFile,
  parseTvStudioWorkspaceSubPath,
  readValidTvWorkspaceId,
  resolveTvLaunchTurn,
  TV_HANDOFF_MAX_FILES,
  TV_HANDOFF_MAX_TOTAL_BYTES,
  TV_HANDOFF_UPLOAD_TIMEOUT_MS,
} from '../../../shared/tv-studio-host';
import { hasTvDraft } from '../../../shared/tv-draft-storage';
import { safeLocalStorage } from '../utils/safeStorage';
import type { SuperAgentContextTag, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { useAccountSummary } from '../motion/AccountSettings';
import { uploadSuperAgentFile } from '../super-agent/superAgentClient';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useCheckoutReturnRefresh } from '../motion/entitlementAttribution';
import { WorkspaceBreadcrumb, isSeedanceFromCreate } from '../motion/WorkspaceBreadcrumb';
import type { WorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { motionStudioEntry, type ExploreFilters, type SettingsSection, type StudioRouteFlags, type WorkspacePage, type WorkspacePagePatch } from '../motion/workspacePageRouting';
import { resolveGameStudioLaunchPatch, resolveViewportBackStudioName, resolveViewportModeChange, useStableSuperAgentChatIdChange } from './routeViewportRouting';
import { gameShellEnabled } from '../utils/gameShell';
import type { ProviderSetupEntry } from '../../../shared/workspace-url';
import type { FableAgentSelectionMatch } from '../motion/model-hubs/fableCollection';
import { restoreWorkspaceSource, type WorkspaceSource } from '../utils/workspaceHistory';
import {
  LazyAssetsPage,
  LazyCinemaStudioPage,
  LazyCreativeWorkspace,
  LazyDesignProjectEditor, LazyDesignScenePage,
  LazyExploreStudios,
  LazySuperAgentWorkspace,
  LazyMcpConnectionPage,
  LazyModelHub, LazyModelOverview,
  LazyMotionStudioPage,
  LazyNotFoundPage,
  LazyAssetAccessNoticePage,
  LazyPluginsPage,
  LazyScenarioHub, LazyScenarioWorkspace,
  LazySkillsPage,
  LazyTvStudioPage,
  LazyWorkflowAppPage,
} from './lazyPages';
import { KeepAliveSlot } from './KeepAliveOutlet';
import { useWorkspaceKeepAlive } from './useKeepAliveRetain';
import { RouteLoadingFallback, RouteSurface, RouteViewportSettings } from './RouteViewportSettings';
import { HtmlCommunityRoutes } from './HtmlCommunityRoutes';
import { resolveActiveWorkspaceRoute } from './routeRegistry';
import type { ProductDomain } from '@openmotion/observability/browser';
import { useCloudFeatureEnabled, useExternalAgentSetupAvailable } from '../utils/cloudFeatures';
import { GameBuildReadyNotice } from '../super-agent/GameBuildReadyNotice';
import { OdiRouteSurface } from './OdiRouteSurface';

function studioProductDomain(studioId: string | undefined): ProductDomain {
  if (studioId === 'design') return 'design';
  if (studioId === 'game') return 'game';
  if (studioId === 'tv') return 'opentv';
  return 'media';
}
export type RouteViewportProps = {
  page: WorkspacePage;
  routeTransitionPending?: boolean;
  projectId?: string;
  source: WorkspaceSource | null;
  fromExplore: boolean;
  fromSuperAgent: boolean;
  fromSuperAgentStudio?: 'game' | 'motion' | 'design' | 'tv' | 'agent' | null;
  hostChrome: boolean;
  templatesPage: boolean;
  connectionsOpen: boolean;
  lastExplore: ExploreFilters;
  exploreCampaign: ExploreCampaign;
  motionEditorDisabled: boolean;
  motionTemplatesOpen: boolean;
  standaloneMcp: boolean;
  visibleSettings: SettingsSection | null;
  showStudioBackToExplore: boolean;
  connectionEntry: McpEntry;
  studioVisit: number;
  assetLibraryEpoch: number;
  communityHubArrival: number;
  agentHomeVisit: number;
  selectedAgentMode?: string | null;
  studioDrafts: RefObject<Map<string, AssetDraft>>;
  skillBriefs: RefObject<Map<string, SkillParameters>>;
  libraryTrigger: RefObject<HTMLElement | null>;
  openLibrary: WorkspaceChrome['openLibrary'];
  openModelSettings: () => void;
  openProviderSettings?: (provider?: string, entryFrom?: ProviderSetupEntry) => void;
  navigatePage: (patch: WorkspacePagePatch, replace?: boolean, mode?: 'from-page' | 'keep') => void;
  openHome: () => void;
  openSettings: (section: SettingsSection, entry?: McpEntry) => void;
  closeSettings: () => void;
  openMcp: (client?: McpClient, example?: string, fromPage?: boolean) => void;
  openSkill: (skill: string) => void;
  closeSkills: () => void;
  openStudio: (studio: StudioDestination | null, seed?: string | AssetDraft, mode?: 'from-page') => void;
  openStudioFromPage: (studio: StudioDestination, seed?: string | AssetDraft) => void;
  chooseStudio: (entry: CreativeStudio, kind?: 'image' | 'video' | 'audio', mode?: 'from-page') => void;
  openModelFromPage: (id: string) => void;
  openModelHub: (id: string) => void;
  openScenarioHub: (fromPage?: boolean) => void;
  openScenario: (scenario: ScenarioId, runId?: string, fromPage?: boolean, entry?: WorkspacePage['scenarioEntry']) => void;
  openMotionEditor: (targetId?: string) => Promise<void>;
  openMotionProject: (id: string) => Promise<boolean>;
  returnToExplore: () => void;
  returnToSuperAgent: () => void;
  selectAssetRoute: (assetId: string | null, assetVersion: string | null) => void;
  onActiveGameChange?: (id: string | null) => void;
  onNotify?: (message: string, variant?: 'info' | 'error') => void;
};

export function RouteViewport({
  page,
  routeTransitionPending = false,
  projectId,
  source,
  fromExplore,
  fromSuperAgent,
  fromSuperAgentStudio = null,
  hostChrome,
  templatesPage,
  connectionsOpen,
  lastExplore,
  exploreCampaign,
  motionEditorDisabled,
  motionTemplatesOpen,
  standaloneMcp,
  visibleSettings,
  showStudioBackToExplore,
  connectionEntry,
  studioVisit,
  assetLibraryEpoch,
  communityHubArrival,
  agentHomeVisit,
  selectedAgentMode,
  studioDrafts,
  skillBriefs,
  libraryTrigger,
  openLibrary,
  openModelSettings,
  openProviderSettings,
  navigatePage,
  openHome,
  openSettings,
  closeSettings,
  openMcp,
  openSkill,
  closeSkills,
  openStudio,
  openStudioFromPage,
  chooseStudio,
  openModelFromPage,
  openModelHub,
  openScenarioHub,
  openScenario,
  openMotionEditor,
  openMotionProject,
  returnToExplore,
  returnToSuperAgent,
  selectAssetRoute,
  onNotify,
  onActiveGameChange,
}: RouteViewportProps) {
  const gameStudioEnabled = useCloudFeatureEnabled('gameStudio');
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const externalAgentSetup = useExternalAgentSetupAvailable();
  const workflowsEnabled = useCloudFeatureEnabled('workflows');
  const openAdsEnabled = useCloudFeatureEnabled('openAds');
  const designStudioEnabled = useCloudFeatureEnabled('designStudio');
  const cloudDiskless = useCloudDisklessMode();
  const opendesignCloudFeatureEnabled = useCloudFeatureEnabled('opendesignCloud');
  const opendesignCloudEnabled = cloudDiskless && opendesignCloudFeatureEnabled;
  const brandKitEnabled = useCloudFeatureEnabled('brandKit');
  const studioRouteFlags: StudioRouteFlags = { cloudDiskless, designStudioEnabled, opendesignCloudEnabled, gameStudioEnabled, opentvCloudEnabled, openAdsEnabled, gameShellEnabled: gameShellEnabled() };
  const { t, locale } = useI18n();
  const backToStudioName = resolveViewportBackStudioName(fromSuperAgentStudio, t);
  const { account } = useAccountSummary({ eager: false });
  const activeTvWorkspaceId = readValidTvWorkspaceId(
    account?.activeWorkspace?.externalWorkspaceId ?? account?.activeWorkspace?.id ?? null,
  );
  const { toasts, showToast, dismissToast } = useToast();
  const isZh = locale.toLowerCase().startsWith('zh');
  const exploreClarityActive = Boolean(page.explore && !templatesPage && !page.settings && !connectionsOpen);
  useExploreClarity(exploreClarityActive, {
    locale,
    pathname: typeof window !== 'undefined' ? window.location.pathname : undefined,
  });
  // Refresh the plan even if checkout finishes after leaving Explore.
  const markGridCheckoutReturn = useCheckoutReturnRefresh('explore', 'explore_bf_grid');
  const [externalGameRemixSeed, setExternalGameRemixSeed] = useState<{ id: number; game: GameCard } | null>(null);
  const [externalSelectionSeed, setExternalSelectionSeed] = useState<{
    id: number;
    preferredSelection?: FableAgentSelectionMatch | null;
    targetLabel?: string;
  } | null>(null);
  const remixSeedSeqRef = useRef(0);
  const tvHandoffAbortRef = useRef<AbortController | null>(null);
  const tvWorkspaceRef = useRef<string | undefined>(undefined);
  const openGameStudioDetail = (gameId?: string, view?: 'templates' | 'news') => {
    const gameStudio = creativeStudios.find(
      (s): s is TechniqueStudio => s.surface === 'techniques' && s.id === 'game',
    );
    if (gameStudioEnabled && gameStudio) {
      navigatePage(
        { specialty: gameStudio, ...(!gameId && !view ? { selectedAgentMode: 'game' as const } : {}), gameId: gameId ?? null, gameTemplates: view === 'templates', gameNews: view === 'news', skill: null, templates: false, ...lastExplore },
        false,
        'from-page',
      );
    }
  };
  const returnFromGameStudio = () => {
    if (source) {
      try {
        if (new URL(source.href).pathname.startsWith('/model-hub/') && restoreWorkspaceSource(source)) return;
      } catch {
        // Ignore malformed source href and fall back to Explore.
      }
    }
    returnToExplore();
  };
  const { settings, assets: assetsOpen, skills: skillsOpen } = page;
  const [libraryTabRequest, setLibraryTabRequest] = useState<{ kind: LibraryAssetTab; epoch: number } | null>(null);
  const openLibraryBrandKit = useCallback((kitId?: string | null) => {
    navigatePage({ settings: 'brand-kit', brandKit: kitId ?? null, templates: false });
  }, [navigatePage]);
  const openLibraryAssetTab = useCallback((kind: LibraryAssetTab) => {
    setLibraryTabRequest(prev => ({ kind, epoch: (prev?.epoch ?? 0) + 1 }));
    navigatePage({ assets: true, settings: null, brandKit: null, templates: false });
  }, [navigatePage]);
  const activeRoute = resolveActiveWorkspaceRoute(page, { templatesPage, standaloneMcp });
  const designStudioCloudActive = Boolean(
    designStudioEnabled && opendesignCloudEnabled && page.designScene && !templatesPage && !settings,
  );
  const tvWorkspaceRouteTarget = opentvCloudEnabled && page.specialty?.id === 'tv' && !skillsOpen && !settings && !templatesPage
    ? parseTvStudioWorkspaceSubPath(page.tvPath)
    : null;
  const tvCanvasKind = tvWorkspaceRouteTarget?.kind ?? null;
  const tvCanvasProjectId = tvWorkspaceRouteTarget?.projectId ?? null;
  const tvCanvasId = tvWorkspaceRouteTarget?.canvasId ?? null;
  const tvStoryId = tvWorkspaceRouteTarget?.kind === 'interactive' ? (tvWorkspaceRouteTarget.storyId ?? null) : null;
  const tvInteractiveMode = tvWorkspaceRouteTarget?.kind === 'interactive' ? (tvWorkspaceRouteTarget.mode ?? null) : null;
  const tvCanvasCompanionActive = Boolean(tvCanvasProjectId);
  const requestedTvCanvas = useMemo(
    () => (tvCanvasProjectId
      ? {
          kind: tvCanvasKind ?? ('canvas' as const),
          projectId: tvCanvasProjectId,
          ...(tvCanvasId ? { canvasId: tvCanvasId } : {}),
          ...(tvStoryId ? { storyId: tvStoryId } : {}),
          ...(tvInteractiveMode ? { mode: tvInteractiveMode } : {}),
          ...(activeTvWorkspaceId ? { workspaceId: activeTvWorkspaceId } : {}),
        }
      : null),
    [tvCanvasKind, tvCanvasProjectId, tvCanvasId, tvStoryId, tvInteractiveMode, activeTvWorkspaceId],
  );
  const tvStudioActive = opentvCloudEnabled && page.specialty?.id === 'tv' && !skillsOpen && !settings && !templatesPage && !tvCanvasCompanionActive;
  useLayoutEffect(() => {
    tvWorkspaceRef.current = tvStudioActive ? activeTvWorkspaceId : undefined;
    return () => {
      // Invalidate the request even if the user switches back before an upload resolves.
      tvWorkspaceRef.current = undefined;
      tvHandoffAbortRef.current?.abort();
      tvHandoffAbortRef.current = null;
    };
  }, [tvStudioActive, activeTvWorkspaceId]);
  const keepAliveRouteId = activeRoute.id === 'game' || designStudioCloudActive || tvCanvasCompanionActive ? 'agent' : activeRoute.id;
  const { visited: keepAliveVisited, setAgentRetained, setAssetsRetained, exploreViewStateRef } = useWorkspaceKeepAlive(keepAliveRouteId, [
    ...(page.superAgent || (gameStudioEnabled && page.specialty?.id === 'game') || designStudioCloudActive || tvCanvasCompanionActive ? (['agent'] as const) : []),
    ...(opentvCloudEnabled && page.specialty?.id === 'tv' && !tvCanvasCompanionActive ? (['tv'] as const) : []),
    ...(assetsOpen ? (['assets'] as const) : []),
  ]);
  const superAgentActive = page.superAgent && !templatesPage && !settings && !page.odi;
  const gameStudioActive = gameStudioEnabled && page.specialty?.id === 'game' && !skillsOpen && !settings && !templatesPage;
  const adsStudioActive = openAdsEnabled && page.specialty?.id === 'ads' && !skillsOpen && !settings && !templatesPage;
  // Media pages unmount for Settings, but the workspace still owns their drafts.
  useUnsentContent(() => hasUnsentStudioDrafts(studioDrafts.current, keepAliveVisited.has('assets')));
  // Retain the brief and the last template form without keeping the media-heavy hub mounted.
  const skillBriefEpoch = useRef(assetLibraryEpoch);
  if (skillBriefEpoch.current !== assetLibraryEpoch) {
    skillBriefEpoch.current = assetLibraryEpoch;
    skillBriefs.current.clear();
  }
  const homeBriefRef = useMemo(() => ({ current: '' }), [assetLibraryEpoch]);
  const adsDraft = useMemo<AdsStudioDraft>(() => ({
    brief: { current: null }, template: { current: null },
  }), [assetLibraryEpoch]);
  useUnsentContent(() => Boolean(homeBriefRef.current.trim()) || Boolean(adsDraft.brief.current?.heroUrl.trim()) || [...skillBriefs.current.values()].some(hasSkillBriefContent));
  // Film & Drama saves its text, which the user can leave behind without opening that page again.
  useUnsentContent(() => opentvCloudEnabled && hasTvDraft(safeLocalStorage()), { restored: true });
  const designProjectCompanionActive = Boolean(designStudioCloudActive && page.designProject);
  const [creationLibrary, setCreationLibrary] = useState<(CreationLibrary & { visit: number; detailOpen?: boolean }) | null>(null);
  const showCreationSkills = creationLibrary !== null && creationLibrary.visit === agentHomeVisit
    && superAgentActive && !page.superAgentChat && !page.superAgentMode && !assetsOpen;
  const openCreationSkills = useCallback((library: CreationLibrary) => {
    setCreationLibrary({ visit: agentHomeVisit, ...library });
    return () => setCreationLibrary(current => current?.render === library.render ? null : current);
  }, [agentHomeVisit]);
  useLayoutEffect(() => {
    if (creationLibrary && !showCreationSkills) setCreationLibrary(null);
  }, [creationLibrary, showCreationSkills]);
  const closeCreationSkills = () => {
    setCreationLibrary(null);
    requestAnimationFrame(() => creationLibrary?.trigger.focus({ preventScroll: true }));
  };
  const showSkillDialog = showCreationSkills && Boolean(creationLibrary?.detailOpen);
  const unifiedSuperAgentActive = superAgentActive || gameStudioActive || designStudioCloudActive || tvCanvasCompanionActive;
  const handleSuperAgentChatIdChange = useStableSuperAgentChatIdChange({
    navigatePage, page, studioRouteFlags, lastExplore,
    isSpecialtyLanding: gameStudioActive || designStudioCloudActive || tvCanvasCompanionActive,
  });
  const exploreActive = page.explore && !templatesPage;
  const assetsActive = assetsOpen && !settings && !templatesPage;
  const hostedSharedDomain: ProductDomain = gameStudioActive
    ? 'game'
    : designStudioCloudActive
      ? 'design'
      : tvCanvasCompanionActive
        ? 'opentv'
        : 'agent';
  const sharedDomainRef = useRef<ProductDomain>('agent');
  if (unifiedSuperAgentActive) sharedDomainRef.current = hostedSharedDomain;
  const sharedBoundaryDomain = unifiedSuperAgentActive ? hostedSharedDomain : sharedDomainRef.current;
  const sharedHiddenRouteTemplate = !unifiedSuperAgentActive
    ? sharedBoundaryDomain === 'game'
      ? '/studios/game'
      : sharedBoundaryDomain === 'design'
        ? '/design'
        : sharedBoundaryDomain === 'opentv'
          ? '/studios/tv'
          : '/agent'
    : undefined;
  const designWorkflowEntry = page.scenarioEntry === 'design';
  const mcpPage = settings === 'mcp' && (
    <LazyMcpConnectionPage
      entry={connectionEntry}
      projectId={projectId}
      hasProject={Boolean(projectId)}
      previewsEnabled={!connectionsOpen}
      openLibrary={openLibrary}
      openProviders={provider => provider && openProviderSettings ? openProviderSettings(provider) : openModelSettings()}
      route={page}
      onRouteChange={navigatePage}
      inSettings={page.mcpInSettings}
      breadcrumb={page.mcpInSettings && source && <WorkspaceBreadcrumb source={source} destination="MCP" />}
      footerNav={{
        onNavigate: openStudioFromPage,
        onChooseStudio: studio => chooseStudio(studio, undefined, 'from-page'),
        onModelHub: openModelHub,
        onOpenAgent: () => navigatePage({ superAgent: true, superAgentChat: null, superAgentMode: null, templates: false }),
        onBrandKit: () => openSettings('brand-kit'),
        onMcp: () => openMcp(undefined, undefined, true),
        onStartScenario: id => openScenario(id, undefined, true),
        onOpenScenarioHub: () => openScenarioHub(true),
      }}
    />
  );

  // A single always-mounted Suspense boundary lets React's startTransition keep
  // the currently visible route painted while the next lazy chunk resolves,
  // avoiding blank flashes or skeleton flickers on in-app navigation.
  return (
    <>
    <Suspense fallback={<RouteLoadingFallback />}>
      {page.notFound && !templatesPage && <RouteSurface surface="not_found"><LazyNotFoundPage onExplore={openHome} /></RouteSurface>}
      {page.assetAccess && !templatesPage && (
        <RouteSurface surface="asset_access">
          <LazyAssetAccessNoticePage
            reason={page.assetAccessReason ?? 'unavailable'}
            returnTo={page.assetAccessReturnTo}
            authenticated={account?.state === 'signed-in'}
            onExplore={openHome}
            onOpenOdi={() => navigatePage({ odi: true, templates: false })}
            onOpenChannels={() => openSettings('channels')}
          />
        </RouteSurface>
      )}
      <KeepAliveSlot routeId="explore" active={exploreActive} visited={keepAliveVisited} keepMounted={page.explore} suspendWhenHidden className="om-explore-host">
        <RouteSurface surface="explore" keepAlive domain="platform" routeTemplate={!exploreActive ? '/explore' : undefined}>
          <LazyExploreStudios
            campaign={exploreCampaign}
            viewStateRef={exploreViewStateRef}
            homeBriefRef={homeBriefRef}
            onMarkGridCheckoutReturn={markGridCheckoutReturn}
            initialTemplateCollection={page.templateCollection}
            onModel={openModelFromPage}
            onModelHub={openModelHub}
            onOpenMotionEditor={() => void openMotionEditor()}
            motionEditorDisabled={motionEditorDisabled}
            onOpenBlackFriday={trigger => {
              openLibrary(trigger);
            }}
            onCreators={trigger => {
              libraryTrigger.current = trigger;
              navigatePage({ templates: true, creators: true, creator: null, template: null });
            }}
            onBrandKit={brandKitEnabled ? () => openSettings('brand-kit') : undefined}
            onMcp={externalAgentSetup ? (client, example) => openMcp(client, example, true) : undefined}
            onSelectDesignScene={
              designStudioEnabled
                ? designScene => navigatePage({
                    designScene,
                    designProject: null,
                    ...(designScene !== 'projects' ? { selectedAgentMode: 'design' as const } : {}),
                    templates: false,
                    ...lastExplore,
                  })
                : undefined
            }
            onOpenDesignProject={
              designStudioEnabled
                ? id => navigatePage({ designScene: 'projects', designProject: id, templates: false, ...lastExplore })
                : undefined
            }
            onStartScenario={workflowsEnabled ? id => openScenario(id, undefined, true) : undefined}
            onOpenScenarioHub={workflowsEnabled ? () => openScenarioHub(true) : undefined}
            onOpenGameStudio={openGameStudioDetail}
            onOpenAgent={() => {
              navigatePage({ superAgent: true, superAgentChat: null, superAgentMode: null, templates: false });
            }}
            onBuildGameInSuperAgent={prompt => {
              const trimmed = prompt?.trim();
              if (trimmed) {
                queueSuperAgentHandoff({
                  prompt: trimmed,
                  mode: 'game',
                  newChat: true,
                  autoSend: true,
                });
              }
              navigatePage(resolveGameStudioLaunchPatch(studioRouteFlags, lastExplore, Boolean(trimmed)));
            }}
            filters={lastExplore}
            onChooseStudio={studio => chooseStudio(studio, undefined, 'from-page')}
            active={page.explore && !templatesPage && !connectionsOpen}
            onNavigate={openStudioFromPage}
            onSkill={openSkill}
          />
        </RouteSurface>
      </KeepAliveSlot>

      {htmlCommunityAvailable() && (page.htmlCommunity || page.profile) && !templatesPage && !settings && (
        <HtmlCommunityRoutes page={page} locale={locale} navigatePage={navigatePage} openMcp={openMcp} onNotify={onNotify} />
      )}
      {((workflowsEnabled && page.scenarioHub) || adsStudioActive) && !templatesPage && !settings && (
        <div className="om-explore-host om-route-surface">
          <RouteSurface surface="scenario_hub">
            <LazyScenarioHub
              key={`${adsStudioActive ? 'ads' : 'workflows'}-${assetLibraryEpoch}`}
              draft={adsStudioActive ? adsDraft : undefined}
              category={page.scenarioCategory}
              active={!connectionsOpen}
              onCategory={scenarioCategory => navigatePage({ scenarioCategory }, true)}
              onOpenScenario={(id, runId) => openScenario(id, runId, true)}
              isMarketingRoute={adsStudioActive}
              skillId={adsStudioActive ? page.skill : null}
              onSkillChange={skill => navigatePage({ skill })}
              onCreate={openStudioFromPage}
              skillBriefs={skillBriefs.current}
              hasProject={Boolean(projectId)}
            />
          </RouteSurface>
        </div>
      )}

      {workflowsEnabled && page.scenario && !templatesPage && !settings && (
        <div className={`om-assets-host om-scenario-host${designWorkflowEntry ? '' : ' om-route-surface'}`} style={{ padding: 0 }}>
          <RouteSurface surface="scenario">
            <LazyScenarioWorkspace
              key={`${page.scenario}:${designWorkflowEntry}:${assetLibraryEpoch}`}
              scenarioId={page.scenario}
              designEntry={designWorkflowEntry}
              runId={page.scenarioRun}
              stepId={page.scenarioStep}
              mode={page.scenarioMode}
              active={!connectionsOpen}
              onRoute={(patch, replace) =>
                navigatePage(
                  {
                    ...(patch.run !== undefined ? { scenarioRun: patch.run } : {}),
                    ...(patch.step !== undefined ? { scenarioStep: patch.step } : {}),
                    ...(patch.mode !== undefined ? { scenarioMode: patch.mode } : {}),
                  },
                  Boolean(replace),
                )
              }
              onExplore={returnToExplore}
              onOpenHub={() => openScenarioHub()}
              breadcrumb={
                source && !fromExplore ? (
                  <WorkspaceBreadcrumb
                    source={source}
                    destination={
                      page.scenario
                        ? (() => {
                            const meta = findScenarioRouting(page.scenario);
                            if (!meta) return t('Marketing Studio');
                            return designWorkflowEntry ? t(meta.title) : (isZh ? meta.studioZhTitle : meta.studioTitle);
                          })()
                        : t('Marketing Studio')
                    }
                  />
                ) : undefined
              }
              onOpenDesignProject={id =>
                navigatePage(
                  { designScene: 'projects', designProject: id, templates: false, ...lastExplore },
                  false,
                  'from-page',
                )
              }
              onOpenMotionProject={id => openMotionProject(id)}
              onOpenModelHub={openModelHub}
              onOpenBlackFriday={trigger => {
                openLibrary(trigger);
              }}
              onOpenTemplateLibrary={trigger => openLibrary(trigger)}
              onOpenStudioScene={(target, prompt) => openStudioFromPage(target, prompt)}
              onOpenProviders={provider => {
                if (provider && openProviderSettings) openProviderSettings(provider);
                else openModelSettings();
              }}
              onOpenMcp={example => openMcp(undefined, example, true)}
            />
          </RouteSurface>
        </div>
      )}

      {page.shortDrama && !opentvCloudEnabled && !templatesPage && !settings && (
        <div className="om-explore-host om-route-surface">
          <ShortDramaPreview locale={locale} title={t('Short Drama Studio')} />
        </div>
      )}

      {page.cinemaLanding && !templatesPage && !settings && (
        <div className="om-explore-host om-route-surface">
          <RouteSurface surface="cinema">
            <LazyCinemaStudioPage
              onStart={() => openStudioFromPage(mediaEditorDestination('text-to-video'))}
              onTemplate={(template, position) => {
                reportCreativeClick('creative_studio', 'studio_bar', 'try_prompt', {
                  studio: 'cinema',
                  scene: template.scene,
                  template: template.id,
                  position,
                });
                navigatePage(
                  {
                    studio: mediaEditorDestination(template.scene),
                    cinemaTemplate: template.id,
                    templates: false,
                    ...lastExplore,
                  },
                  false,
                  'from-page',
                );
              }}
            />
          </RouteSurface>
        </div>
      )}

      {motionTemplatesOpen && (
        <div className="om-explore-host om-route-surface">
          <RouteSurface surface="motion">
            <LazyMotionStudioPage
              active={!connectionsOpen}
              onOpenEditor={openMotionEditor}
              editorDisabled={motionEditorDisabled}
              onOpenSkill={openSkill}
              onBackToExplore={fromExplore ? returnToExplore : undefined}
              onOpenAgent={() => navigatePage(motionStudioEntry)}
            />
          </RouteSurface>
        </div>
      )}

      {page.modelHub && (gameStudioEnabled || page.modelHub !== 'fable-5-2') && !templatesPage && (
        <div className="om-explore-host om-route-surface">
          <RouteSurface surface="model_hub">
            <LazyModelHub
              key={assetLibraryEpoch}
              id={page.modelHub}
              hasProject={Boolean(projectId)}
              backLabel={fromSuperAgent ? t('Back to {studio}', { studio: backToStudioName ?? t('Game Studio') }) : undefined}
              onExplore={fromSuperAgent ? returnToSuperAgent : returnToExplore}
              onModel={openModelFromPage}
              onSettings={openSettings}
              onProvider={provider => navigatePage({ settings: 'providers', provider, templates: false })}
              onOpenMcp={() => openMcp(undefined, undefined, true)}
              onScene={openStudioFromPage}
              onUse={() => chooseStudio(motionStudio)}
              onStartScenario={
                workflowsEnabled && page.modelHub === 'gemini-4' ? () => openScenario('gemini-4-neon', undefined, true) : undefined
              }
              onPlayGame={game => openGameStudioDetail(game.id)}
              onBuildGame={preferredSelection => {
                setExternalSelectionSeed({ id: ++remixSeedSeqRef.current, preferredSelection, targetLabel: 'Claude Fable 5.2' });
                navigatePage(resolveGameStudioLaunchPatch(studioRouteFlags, lastExplore, true));
              }}
              onRemixGame={game => {
                setExternalGameRemixSeed({ id: ++remixSeedSeqRef.current, game });
                navigatePage(resolveGameStudioLaunchPatch(studioRouteFlags, lastExplore, true));
              }}
            />
          </RouteSurface>
        </div>
      )}

      {page.modelOverview && !templatesPage && (
        <div className="om-explore-host om-route-surface">
          <RouteSurface surface="model_overview">
            <LazyModelOverview
              id={page.modelOverview}
              source={source}
              onExplore={hostChrome ? returnToExplore : undefined}
              onProvider={provider => navigatePage({ settings: 'providers', provider: provider ?? null, templates: false })}
              onScene={(studio, prompt, soundTab) =>
                soundTab
                  ? navigatePage(
                      {
                        studio,
                        soundTab,
                        skill: null,
                        settings: null,
                        assets: false,
                        skills: false,
                        templates: false,
                        ...lastExplore,
                      },
                      false,
                      'from-page',
                    )
                  : openStudioFromPage(studio, prompt)
              }
            />
          </RouteSurface>
        </div>
      )}

      {page.studio && (openAdsEnabled || page.studio.studio.id !== 'ads') && (gameStudioEnabled || page.studio.studio.id !== 'game') && (
        <div className="om-workspace-layer" hidden={templatesPage} aria-hidden={templatesPage} inert={templatesPage}>
          <RouteSurface surface="creative_studio" domain={studioProductDomain(page.studio?.studio.id)}>
            <LazyCreativeWorkspace
              onOpenBrandKit={hostChrome && brandKitEnabled ? () => openSettings('brand-kit') : undefined}
              soundTab={page.soundTab ?? null}
              skill={page.skill}
              onCollection={(specialty: TechniqueStudio, replace?: boolean) =>
                navigatePage({ specialty, templates: false }, Boolean(replace))
              }
              onSelectDesignScene={
                designStudioEnabled
                  ? designScene => navigatePage({
                    designScene,
                    designProject: null,
                    selectedAgentMode: 'design',
                    templates: false,
                    ...lastExplore,
                  })
                  : undefined
              }
              breadcrumb={
                source && !showStudioBackToExplore && !isSeedanceFromCreate(page, source) ? (
                  <WorkspaceBreadcrumb
                    source={source}
                    destination={t(page.studio.landing ? page.studio.scene.label : page.studio.studio.title)}
                  />
                ) : undefined
              }
              onBackToExplore={showStudioBackToExplore || (hostChrome && !source) ? returnToExplore : undefined}
              onExplore={returnToExplore}
              drafts={studioDrafts}
              active={!connectionsOpen}
              destination={page.studio}
              studioTab={page.studioTab ?? null}
              communityHub={page.communityHub ?? null}
              communityHubArrival={communityHubArrival}
              onSelectStudioTab={(studioTab, communityHub = null, replace = true) =>
                navigatePage({ studioTab, communityHub }, replace, 'keep')
              }
              visit={studioVisit}
              hasProject={Boolean(projectId)}
              cinemaTemplateId={page.cinemaTemplate}
              onOpenStudio={studio => navigatePage({ studio, studioTab: null, communityHub: null, templates: false }, false, 'from-page')}
              onNavigate={(studio: StudioDestination, soundTab?: SoundTabId | null, replace = false) =>
                navigatePage(
                  {
                    studio,
                    soundTab: soundTab ?? null,
                    templates: false,
                    cinemaTemplate:
                      studio.scene.modality === 'video' && studio.scene.id === page.studio?.scene.id
                        ? page.cinemaTemplate
                        : null,
                  },
                  replace,
                  'keep',
                )
              }
            />
          </RouteSurface>
        </div>
      )}

      {designStudioEnabled && page.designScene && !templatesPage && !designStudioCloudActive && (
        <div className="om-assets-host om-route-surface" style={{ padding: 0 }}>
          <RouteSurface surface="design">
            {page.designProject ? (
              <LazyDesignProjectEditor
                projectId={page.designProject}
                onBack={() => navigatePage({ designScene: page.designScene, designProject: null, templates: false })}
                onOpenMcp={() => openMcp(undefined, undefined, true)}
              />
            ) : (
              <LazyDesignScenePage
                key={assetLibraryEpoch}
                scene={page.designScene}
                onSelectDesignScene={designScene =>
                  navigatePage({ designScene, designProject: null, templates: false })
                }
                onOpenProject={id =>
                  navigatePage({ designScene: page.designScene ?? 'projects', designProject: id, templates: false })
                }
                onExplore={returnToExplore}
                onOpenMcp={() => openMcp(undefined, undefined, true)}
                onStartScenario={workflowsEnabled ? () => openScenario('design-full-chain', undefined, true, 'design') : undefined}
              />
            )}
          </RouteSurface>
        </div>
      )}

      {page.workflowApps && !templatesPage && (
        <div className="om-assets-host om-route-surface" style={{ padding: 0 }}>
          <RouteSurface surface="apps">
            <LazyWorkflowAppPage
              key={assetLibraryEpoch}
              slug={page.workflowAppSlug}
              onSelectApp={nextSlug => navigatePage({ workflowApps: true, workflowAppSlug: nextSlug, templates: false })}
              onBack={returnToExplore}
            />
          </RouteSurface>
        </div>
      )}

      <KeepAliveSlot
        key={assetLibraryEpoch}
        routeId="assets"
        active={assetsActive}
        visited={keepAliveVisited}
        className="om-assets-host"
      >
        <RouteSurface surface="assets" keepAlive domain="platform" routeTemplate={!assetsActive ? '/assets' : undefined}>
          <LazyAssetsPage
            hasProject={Boolean(projectId)}
            active={assetsActive}
            onKeepAliveStateChange={setAssetsRetained}
            routeId={page.assetId}
            routeVersion={page.assetVersion}
            onAssetRoute={selectAssetRoute}
            onOpenStudio={openStudioFromPage}
            requestedTab={libraryTabRequest}
            onOpenBrandKit={brandKitEnabled ? openLibraryBrandKit : undefined}
            backLabel={fromSuperAgent ? t('Back to {studio}', { studio: backToStudioName ?? 'Super Agent' }) : undefined}
            onBackToSource={fromSuperAgent ? returnToSuperAgent : undefined}
          />
        </RouteSurface>
      </KeepAliveSlot>

      <KeepAliveSlot
        routeId="agent"
        covered={showCreationSkills}
        active={unifiedSuperAgentActive}
        visited={keepAliveVisited}
        className="om-super-agent-host"
      >
        <CreationSkillsContext.Provider value={openCreationSkills}>
        <RouteSurface surface="agent" keepAlive domain={sharedBoundaryDomain} routeTemplate={sharedHiddenRouteTemplate}>
          <LazySuperAgentWorkspace
            active={unifiedSuperAgentActive}
            handoffDeferred={routeTransitionPending}
            onKeepAliveStateChange={setAgentRetained}
            chatId={gameStudioActive || designStudioCloudActive || tvCanvasCompanionActive ? null : page.superAgentChat}
            homeVisit={agentHomeVisit}
            requestedModeExplicit={Boolean(selectedAgentMode && selectedAgentMode === (gameStudioActive ? 'game' : designStudioCloudActive ? 'design' : tvCanvasCompanionActive ? 'tv' : page.superAgentMode))}
            requestedMode={gameStudioActive ? 'game' : designStudioCloudActive ? 'design' : tvCanvasCompanionActive ? 'tv' : (page.superAgentMode ?? null)}
            requestedDesignModule={
              gameStudioActive || tvCanvasCompanionActive
                ? null
                : designStudioCloudActive
                  ? (page.designScene && page.designScene !== 'projects' ? page.designScene : 'prototype')
                  : (page.superAgentDesignModule ?? null)
            }
            requestedDesignProjectId={designProjectCompanionActive ? (page.designProject ?? null) : null}
            onCloseDesignProject={
              designProjectCompanionActive
                ? () => navigatePage({ designScene: page.designScene && page.designScene !== 'projects' ? page.designScene : 'prototype', designProject: null, templates: false })
                : undefined
            }
            requestedTvCanvas={requestedTvCanvas}
            onCloseTvCanvas={
              tvCanvasCompanionActive
                ? () => navigatePage({ specialty: page.specialty, tvPath: null, templates: false })
                : undefined
            }
            requestedGameId={(gameStudioActive || (page.superAgent && page.superAgentMode === 'game')) ? (page.gameId ?? null) : null}
            onActiveGameChange={onActiveGameChange}
            requestedGamePublicationId={gameStudioActive ? page.gamePublicationId : undefined}
            onRequestedGameIdChange={nextGameId => {
              // Outside Game Studio, only sync an existing Game-mode selection.
              if (!gameStudioActive && !(page.superAgent && page.superAgentMode === 'game' && page.gameId)) return;
              if ((page.gameId ?? null) === nextGameId) return;
              navigatePage({ gameId: nextGameId }, true);
            }}
            browseGameTemplates={page.gameTemplates}
            browseGameNews={page.gameNews}
            isGameStudioRoute={gameStudioActive}
            onChangeRequestedMode={(mode, designModule) => {
              const { patch, replace } = resolveViewportModeChange({ mode, designModule, page, studioRouteFlags, isSpecialtyLanding: gameStudioActive || designStudioCloudActive || tvCanvasCompanionActive, lastExplore });
              navigatePage(patch, replace);
            }}
            onChatIdChange={handleSuperAgentChatIdChange}
            onOpenDesignProject={id => navigatePage({ designScene: 'projects', designProject: id, templates: false })}
            onOpenMotionProject={id => { void openMotionProject(id); }}
            onOpenMotionEditor={openMotionEditor}
            motionEditorDisabled={motionEditorDisabled}
            externalGameRemixSeed={externalGameRemixSeed}
            externalSelectionSeed={externalSelectionSeed}
            onOpenAsset={(assetId, assetVersion) => navigatePage(
              { assets: true, assetId, assetVersion: assetVersion ?? null, templates: false },
              false,
              'from-page',
            )}
            onOpenBrandKit={kitId => { if (brandKitEnabled) navigatePage({ settings: 'brand-kit', brandKit: kitId && !kitId.startsWith('catalog:') ? kitId : null, templates: false }); }}
            onOpenAgentSettings={() => openSettings('local')}
            onOpenModelSettings={() => openSettings('models')}
            onOpenProviderSettings={openProviderSettings}
            onOpenAccountSettings={() => openSettings('account')}
            onOpenMcp={() => openMcp(undefined, undefined, true)}
            // "Play while you wait" opens a community game on the game templates page.
            onOpenGameStudio={gameStudioEnabled ? openGameStudioDetail : undefined}
            onOpenModelHub={openModelHub}
            homeTemplates={
              <DeferredHomeTemplateGallery
                active={unifiedSuperAgentActive}
                onOpenGame={openGameStudioDetail}
                onNavigate={openStudio}
                onOpenProject={id => navigatePage({ designScene: 'projects', designProject: id, templates: false })}
                onTryPrompt={prompt => {
                  queueSuperAgentHandoff({ prompt, newChat: true, autoSend: false });
                  document.querySelector<HTMLElement>('.om-sa-home-hero')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
                }}
              />
            }
          />
        </RouteSurface>
        </CreationSkillsContext.Provider>
      </KeepAliveSlot>

      {opentvCloudEnabled && <KeepAliveSlot
        routeId="tv"
        active={tvStudioActive}
        visited={keepAliveVisited}
        className="om-tv-studio-host"
      >
        <RouteSurface surface="tv" keepAlive domain="opentv" routeTemplate={!tvStudioActive ? '/studios/tv' : undefined}>
          <LazyTvStudioPage
            // The embedded app keeps drafts in memory, so it must not outlive the account.
            key={assetLibraryEpoch}
            active={tvStudioActive}
            subPath={tvCanvasCompanionActive ? '/' : (page.tvPath ?? null)}
            onSubPathChange={nextPath => navigatePage({ tvPath: nextPath }, true)}
            onOpenSuperAgent={async launch => {
              const sourceWorkspaceId = activeTvWorkspaceId;
              const sourceEpoch = getPrivateAccountLeaveEpoch();
              const inSourceWorkspace = () => !!sourceWorkspaceId && tvWorkspaceRef.current === sourceWorkspaceId
                && sourceEpoch === getPrivateAccountLeaveEpoch();
              const cancelled = () => ({ ok: false, error: t('Upload cancelled after leaving Short Drama Studio') });
              if (!inSourceWorkspace()) return cancelled();
              const prompt = launch.prompt.trim();
              const files = launch.files ?? [];
              const tvProjectId = launch.projectId?.trim() || undefined;
              const tvCanvasId = launch.canvasId?.trim() || undefined;
              const hasTvCanvas = Boolean(tvProjectId && tvCanvasId);
              if (!prompt && files.length === 0 && !hasTvCanvas) {
                return { ok: false, error: t('Empty launch request') };
              }
              if (tvHandoffAbortRef.current) {
                return { ok: false, error: t('A previous handoff is still uploading') };
              }
              if (files.length > TV_HANDOFF_MAX_FILES) {
                const msg = t('At most {count} files can be attached at once', { count: TV_HANDOFF_MAX_FILES });
                showToast(msg, 'error');
                return { ok: false, error: msg };
              }
              let totalBytes = 0;
              for (const file of files) {
                const verdict = isAllowedTvHandoffFile(file);
                if (!verdict.ok) {
                  const detail =
                    verdict.reason === 'too_large'
                      ? t('File exceeds maximum size (50 MB)')
                      : verdict.reason === 'empty'
                        ? t('Uploaded file cannot be empty')
                        : t('Unsupported file type');
                  const msg = t('Could not upload {name}: {error}', { name: file.name || t('file'), error: detail });
                  showToast(msg, 'error');
                  return { ok: false, error: msg };
                }
                totalBytes += file.size;
              }
              if (totalBytes > TV_HANDOFF_MAX_TOTAL_BYTES) {
                const msg = t('Total attachment size exceeds maximum limit (100 MB)');
                showToast(msg, 'error');
                return { ok: false, error: msg };
              }

              const uploadController = new AbortController();
              let timedOut = false;
              const uploadTimeoutId = window.setTimeout(() => {
                timedOut = true;
                uploadController.abort();
              }, TV_HANDOFF_UPLOAD_TIMEOUT_MS);
              tvHandoffAbortRef.current = uploadController;
              const interrupted = () => uploadController.signal.aborted || !inSourceWorkspace();
              const interruption = () => {
                if (!timedOut) return cancelled();
                const error = t('Upload timed out. Please retry with fewer or smaller files.');
                showToast(error, 'error');
                return { ok: false, error };
              };
              try {
                const uploadedAttachments: SuperAgentResourceAttachment[] = [];
                for (const file of files) {
                  if (interrupted()) return interruption();
                  try {
                    uploadedAttachments.push(await uploadSuperAgentFile(file, undefined, { signal: uploadController.signal }));
                  } catch (error) {
                    if (interrupted()) return interruption();
                    const detail = error instanceof Error && error.message ? error.message : t('Upload failed');
                    const msg = t('Could not upload {name}: {error}', { name: file.name || t('file'), error: detail });
                    showToast(msg, 'error');
                    return { ok: false, error: msg };
                  }
                }
                if (interrupted()) return interruption();

                const turn = resolveTvLaunchTurn(launch, t);
                const { title, ratioSource } = turn;
                const attachments: SuperAgentResourceAttachment[] = [...uploadedAttachments];
                if (tvProjectId) {
                  attachments.push({
                    id: tvProjectId,
                    kind: 'tv-project',
                    title,
                    subtitle: 'Short Drama Studio',
                  });
                }

                const contextTags: SuperAgentContextTag[] = [];
                if (launch.aspectRatio) {
                  contextTags.push({
                    kind: 'param',
                    optionKey: 'tvAspectRatio',
                    label: launch.aspectRatio,
                    source: ratioSource,
                  });
                }
                if (launch.executionMode && launch.executionMode !== 'auto') {
                  contextTags.push({
                    kind: 'param',
                    optionKey: 'tvExecutionMode',
                    label: launch.executionMode,
                    source: 'explicit',
                  });
                }

                const shouldAutoSend = typeof launch.autoSend === 'boolean'
                  ? launch.autoSend
                  : Boolean(prompt || files.length > 0);
                if (interrupted()) return interruption();
                queueSuperAgentHandoff({
                  prompt: turn.prompt,
                  title,
                  mode: 'tv',
                  hiddenInstructions: turn.hiddenInstructions,
                  newChat: true,
                  autoSend: shouldAutoSend,
                  ...(attachments.length > 0 ? { attachments } : {}),
                  ...(contextTags.length > 0 ? { contextTags } : {}),
                  ...(launch.permissionMode ? { permissionMode: launch.permissionMode } : {}),
                  ...(launch.modelId ? { modelId: launch.modelId } : {}),
                  interactionTrack: turn.interactionTrack,
                  supportsChoiceCard: turn.supportsChoiceCard,
                  ...(hasTvCanvas
                    ? {
                        initialArtifact: {
                          id: `tv:${tvProjectId}:${tvCanvasId}`,
                          kind: 'web',
                          title,
                          subtitle: 'Short Drama Studio',
                          url: buildTvCanvasArtifactUrl(tvProjectId!, tvCanvasId!, sourceWorkspaceId),
                        },
                      }
                    : {}),
                });
                if (interrupted()) return interruption();
                navigatePage({ superAgent: true, superAgentChat: null, superAgentMode: null, templates: false });
                if (interrupted()) return interruption();
                return { ok: true };
              } finally {
                window.clearTimeout(uploadTimeoutId);
                if (tvHandoffAbortRef.current === uploadController) {
                  tvHandoffAbortRef.current = null;
                }
              }
            }}
          />
        </RouteSurface>
      </KeepAliveSlot>}

      {showCreationSkills && (
        <div className="om-skills-host om-route-surface" inert={showSkillDialog}>
          <RouteSurface surface="skills">
            {creationLibrary.render(closeCreationSkills, detailOpen => {
              setCreationLibrary(current => current && { ...current, detailOpen });
            })}
          </RouteSurface>
        </div>
      )}

      {(skillsOpen || page.specialty) &&
        !(page.specialty?.id === 'game' && !skillsOpen) &&
        !(page.specialty?.id === 'tv' && !skillsOpen) &&
        !(page.specialty?.id === 'ads' && !skillsOpen) &&
        !settings &&
        !templatesPage && (
          <div className="om-skills-host om-route-surface">
            <RouteSurface surface="skills">
              <LazySkillsPage
                previewsEnabled={!connectionsOpen}
                briefs={skillBriefs.current}
                onCreate={openStudioFromPage}
                key={`${assetLibraryEpoch}:${page.specialty?.id ?? 'skills'}`}
                studio={page.specialty ?? undefined}
                onExplore={returnToExplore}
                onClose={skillsOpen ? closeSkills : undefined}
                skillId={page.skill}
                routeCategory={page.skills ? page.skillCategory : undefined}
                onCategoryChange={skillCategory => navigatePage({ skillCategory }, true)}
                onSkillChange={skill => navigatePage({ skill })}
                hasProject={Boolean(projectId)}
              />
            </RouteSurface>
          </div>
        )}

      {page.plugins && !settings && !templatesPage && (
        <div className="om-skills-host om-route-surface">
          <RouteSurface surface="plugins">
            <LazyPluginsPage
              previewsEnabled={!connectionsOpen}
              skillId={page.skill}
              onSkillChange={skill => navigatePage({ skill })}
              onOpenMcp={client => openMcp(client, undefined, true)}
              onOpenAllSkills={() => navigatePage({ skills: true, skill: null, skillCategory: null, templates: false }, false, 'from-page')}
              hasProject={Boolean(projectId)}
            />
          </RouteSurface>
        </div>
      )}

      {standaloneMcp && !templatesPage && <SettingsSurfaceBoundary surface="mcp">{mcpPage}</SettingsSurfaceBoundary>}
      {page.odi && !templatesPage && !visibleSettings && <OdiRouteSurface openSettings={openSettings} navigatePage={navigatePage} />}

      <RouteViewportSettings
        visibleSettings={visibleSettings}
        brandKitEnabled={brandKitEnabled}
        hostChrome={hostChrome}
        source={source}
        page={page}
        connectionsOpen={connectionsOpen}
        projectId={projectId}
        mcpPage={mcpPage}
        returnToExplore={returnToExplore}
        openHome={openHome}
        closeSettings={closeSettings}
        openSettings={openSettings}
        openLibraryAssetTab={openLibraryAssetTab}
        openStudioFromPage={openStudioFromPage}
        navigatePage={navigatePage}
      />
    </Suspense>
    {gameStudioEnabled && <GameBuildReadyNotice
      viewingChatId={superAgentActive ? page.superAgentChat ?? null : null}
      onOpenChat={chat => navigatePage({ superAgent: true, superAgentChat: chat, superAgentMode: null, templates: false })}
    />}
    <StudioToastViewport toasts={toasts} dismissToast={dismissToast} />
    </>
  );
}
