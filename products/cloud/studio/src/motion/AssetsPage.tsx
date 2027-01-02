import { captureChatSubmission, generationSubmission } from './chatOwner';
import { captureGenerationScope } from './generationOwner';
import { useAssetUploadSession } from './useStudioDraftBoundary';
import { addPrefill, asPrefilled, recordSubmission, useAssetDraftContent } from './studioDraftContent';
import { videoReferenceLimits } from '../../../shared/video-reference';
import { AssetGenerationCard } from './AssetCreationVisuals';
import { useHubModelMatch } from './useHubModelMatch';
import { notifyGenerationCompletions } from './generationBalance';
import { useGenerationPlaceholders } from './useGenerationPlaceholders';
import { generationBrowser, generationOutputsChanged, useDesktopJobReturn } from './useDesktopJobReturn';
import { hasUnseenJobOutput } from './unseenJobOutput';
import { Badge } from 'open-design-ui/badge';
import { communityDraftSource } from './seedanceTracking';
import { CategoryStrip } from './CategoryStrip';
import { MediaTabsHost } from './MediaTabsHost';
import { createPortal } from 'react-dom';
import { Button } from 'open-design-ui/button';
import * as tracking from './pageTracking';
import { trackV2ElementClicked, trackV2ElementViewed, trackV2SearchFinished } from './trackingV2';
import { newTrackingId } from './reporting';
import { destinationTarget, reportCreativePageView, reportHubClick } from './exploreTracking';
import { type ComponentProps, type ComponentType, createElement, type CSSProperties, lazy, Suspense, useCallback, useContext, useEffect, useInsertionEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Skeleton } from '../components/ui/Skeleton';
import { ensureActiveLocaleNamespaces } from '../i18n/messages';
import { assetMediaUrl, assetVersion, type AssetReferenceRole, type LibraryAsset } from '../../../shared/asset-library';
import { findCapability } from '../../../shared/capability-registry';
import type { GenerationJob } from '../../../shared/gateway';
import { useReportKeepAliveState } from '../hooks/useReportKeepAliveState';
import { useI18n } from '../i18n/I18n';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { AssetBrowserContent, useAssetBrowser, type AssetKind } from './AssetBrowser';
import { lazyWithChunkReload } from '../utils/chunkReload';
import { AssetsBulkActionBar, AssetsDetailActivityPanel, AssetsInviteBanner, AssetsLibraryDialogs, AssetsLibraryHeader, pickDetailActivityJob } from './AssetsLibraryOverlays';
import type { AssetsReferencePicker as AssetsReferencePickerComponent } from './AssetsReferencePicker';
import { useAssetsLibraryActions } from './useAssetsLibraryActions';
import { openWorkspaceInvite } from './workspaceInvite';
import {
  TEAM_INVITE_COOLDOWN_KEYS,
  dismissInvitePrompt,
  isInvitePromptDismissed,
  openTeamInvitePage,
  shouldShowSoloTeamInvitePrompt,
  trackTeamInviteViewed,
} from './teamInvite';
import { estimateGameRowColumns, GameAssetsGrid, GameAssetsRow, openGameStudio, useMyGames } from './game/GameAssetsSection';
import {
  AllStudioProjectsShelf,
  DesignProjectsGrid,
  MotionProjectsGrid,
  TrashedDesignProjectsPanel,
  TrashedMotionProjectsPanel,
  TvAssetsGrid,
  useAssetsTabSync,
  useStudioProjectCatalogs,
  useStudioProjectCardManager,
  useTrashedDesignProjects,
  useTrashedMotionProjects,
  type AssetCardSize,
  type AssetLibraryViewMode,
  type AssetVisibilityFilter,
  type StudioProjectView,
} from './AssetsProjectsBridge';
import { useAssetDesignTrash } from './assetDesignTrash';
import { useAssetDetailQuickActions, useAssetsLibrarySummary, useProjectShelfSelections, useTrashedProjectBatchActions } from './useAssetsPageUpgrades';
import { mediaEditorDestination, type StudioDestination } from './studioDestinations';
import { readValidTvWorkspaceId } from '../../../shared/tv-studio-host';
import { AssetTaskMenu } from './AssetTaskHistory';
import { assetTasks, newExternalBalanceFailures, rememberActiveJobs, hasSavedGeneration, type ListedGenerationJob, mergeAssetJobs, type AssetChatSummary, type AssetTask, type AssetTaskMode } from './assetTasks';
import { gatewayRequest } from './gatewayClient';
import { peekCachedGateway } from './gatewayCache';
import { assertRetryEpoch, buildRetryAssetRequest } from './videoSubmissionDefaults';
import type { BatchDelivery } from './useGuestStudioSignIn';
import type { AssetComposer as AssetComposerComponent, AssetDraft } from './AssetComposer';
import { AssetGenerationPlaceholder } from './AssetGenerationPlaceholder';
import { MediaGenerationHistory } from './MediaGenerationHistory';
import { useAssetJobRecovery } from './useAssetJobRecovery';
import { assetRequest, uploadLibraryAsset } from './assetClient';
import { requestStudioGeneration } from './studioAssetGeneration';
import { captureVideoLastFrame } from './videoLastFrame';
import { getPrivateAccountLeaveEpoch, getPrivateCacheEpoch, getPrivateStorageEpoch, subscribePrivateCacheInvalidation, subscribePrivateStorageInvalidation } from './swrCache';
import { peekCachedAssetHistory, saveCachedAssetHistory } from './assetCache';
import { AssetUploadError } from './assetUploadError';
import { assetUploadMessage, type AssetUploadSummary } from '../i18n/assetUploadMessages';
import type { AssetDetailWorkspace as AssetDetailWorkspaceComponent } from './AssetDetailWorkspace';
import { ResizablePane } from './ResizablePane';
import type { StudioCreation } from './CreativeWorkspace';
import { sceneLayout } from './sceneShowcase';
import type { StudioIdeas as StudioIdeasComponent } from './StudioIdeas';
import type { AudioStudioLanding as AudioStudioLandingComponent } from './AudioStudioLanding';
import { HomeSoundComposer } from './HomeSoundComposer';
import { mergeDraftReference, openVideoFrameSlots } from './assetReferenceSlots';
import type { SoundStudioWorkspace as SoundStudioWorkspaceComponent } from './SoundStudioWorkspace';
import { resolveAudioModelLabel, resolveSavedVoiceName } from './soundPresets';
import { classifyAudioTrackTab } from './soundTabs';
import { formatDuration } from '../components/sidebar/assetHelpers';
import { useCreationModels } from './useCreationModels';
import { attachableReferenceLimit } from './creationModels';
import { isFeatureScene, usesCreateVideoLayout } from './creativeStudios';
import { type MediaShowcaseHubId } from './mediaHubTargets';
import { resolveCommunityRemixModelSelection, useUnavailableHubModelFallback } from './hubModelFallback';
import type { ShowcaseCaseEntry, ShowcaseRemixMeta } from './ModelShowcaseGallery';
import { isSupportedReferenceMime, OPEN_DESIGN_MAX_REFERENCE_BYTES, prepareReferenceImage, ReferenceImageError } from './compressReferenceImage';
import { isOpenDesignProvider, modelFamilyLabel } from './imageMenuModels';
import { AssetGalleryToolbar } from './AssetGalleryToolbar';
import { assetPromptForReuse } from './assetPromptForReuse';
import { useAccountSummary } from './AccountSettings';
import { useOptionalWorkspaceChrome } from './WorkspaceChromeContext';
import { workspacePageHref, type StudioRouteTab } from './workspacePageRouting';
import { AssetsGuestEmptyState } from './EntitlementTouchpointCards';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { clearGuestStudioAutoSubmit, clearPersistedStudioDraft, readPersistedStudioDrafts } from './authRecoveryStore';
import { openEntitlementModal, useCloudWebMode } from './entitlementModalBus';
import '../../../packages/design-system/studio/mcp.css';
import '../../../packages/design-system/studio/media-detail.css';
import mediaStudioMaterial from '../../../packages/design-system/domains/media-studio.json';
import './assets.css';
import { clearStudioRemixParams, initialStudioMobileView } from './studioUrlPrefill';
import { publicUrl } from '../utils/publicBase';
import { RiFolderOpenLine, RiLoginBoxLine } from 'open-design-ui/icons';

// Split mutually-exclusive AssetsPage sub-surfaces so /studio/assets, /create/*, and /sound
// only download the workspace UI they actually render. Failures clear the pending cache and
// route through lazyWithChunkReload so RouteErrorBoundary retries recover cleanly.
export function createRetryableSubsurface<T extends ComponentType<any>>(importer: () => Promise<{ default: T }>) {
  let ready: T | undefined;
  let pending: Promise<{ default: T }> | null = null;
  const load = () => {
    if (ready) return Promise.resolve({ default: ready });
    pending ??= importer()
      .then(mod => {
        ready = mod.default;
        return mod;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };
  const Lazy = lazyWithChunkReload(load);
  function Component(props: ComponentProps<T>) {
    // Keep the same component type for the lifetime of a mounted sub-surface so
    // a subsequent render after preload completes never remounts active state.
    const [View] = useState(() => ready ?? Lazy);
    return createElement(View, props);
  }
  return { Component, load };
}

const assetComposerSubsurface = createRetryableSubsurface(
  () => import('./AssetComposer').then(mod => ({ default: mod.AssetComposer })),
);
const LazyAssetComposer = assetComposerSubsurface.Component;

const assetDetailWorkspaceSubsurface = createRetryableSubsurface(
  () => import('./AssetDetailWorkspace').then(mod => ({ default: mod.AssetDetailWorkspace })),
);
const LazyAssetDetailWorkspace = assetDetailWorkspaceSubsurface.Component;

const soundStudioWorkspaceSubsurface = createRetryableSubsurface(
  () => import('./SoundStudioWorkspace').then(mod => ({ default: mod.SoundStudioWorkspace })),
);
const LazySoundStudioWorkspace = soundStudioWorkspaceSubsurface.Component;

const audioStudioLandingSubsurface = createRetryableSubsurface(
  () => import('./AudioStudioLanding').then(mod => ({ default: mod.AudioStudioLanding })),
);
const LazyAudioStudioLanding = audioStudioLandingSubsurface.Component;

const studioIdeasSubsurface = createRetryableSubsurface(
  () => import('./StudioIdeas').then(mod => ({ default: mod.StudioIdeas })),
);
const LazyStudioIdeas = studioIdeasSubsurface.Component;

const assetsReferencePickerSubsurface = createRetryableSubsurface(
  () => import('./AssetsReferencePicker').then(mod => ({ default: mod.AssetsReferencePicker })),
);
const LazyAssetsReferencePicker = assetsReferencePickerSubsurface.Component;

export function preloadAssetsPageSubsurfaces(): Promise<void> {
  return Promise.all([
    assetComposerSubsurface.load(),
    assetDetailWorkspaceSubsurface.load(),
    soundStudioWorkspaceSubsurface.load(),
    audioStudioLandingSubsurface.load(),
    studioIdeasSubsurface.load(),
    assetsReferencePickerSubsurface.load(),
  ]).then(() => {});
}

const LazyVideoCommunityShowcase = lazy(() => Promise.all([
  import('./StudioCommunityShowcase'),
  ensureActiveLocaleNamespaces(['model-hub']),
]).then(([mod]) => ({ default: mod.StudioCommunityShowcase })));

const LazyImageCommunityShowcase = lazy(() => Promise.all([
  import('./StudioCommunityShowcase').then(async mod => {
    await mod.loadNanoCatalog();
    return mod;
  }),
  ensureActiveLocaleNamespaces(['model-hub']),
]).then(([mod]) => ({ default: mod.StudioCommunityShowcase })));
export type LibraryAssetTab = AssetKind | 'games' | 'tv';

export function AssetsPage(props: ComponentProps<typeof WorkspaceAssetsPage>) {
  const ownerEpoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateAccountLeaveEpoch, () => 0);
  return <WorkspaceAssetsPage key={ownerEpoch} {...props} />;
}

function WorkspaceAssetsPage({ active, onKeepAliveStateChange, hasProject = false, studio, routeId, routeVersion, onAssetRoute, onOpenStudio, backLabel, onBackToSource, requestedTab, onOpenBrandKit }: { routeId?: string | null; routeVersion?: string | null; onAssetRoute?: (id: string | null, version: string | null) => void; onOpenStudio?: (studio: StudioDestination, seed?: string | AssetDraft) => void; backLabel?: string; onBackToSource?: () => void; active: boolean; onKeepAliveStateChange?: (retained: boolean) => void; hasProject?: boolean; studio?: StudioCreation; requestedTab?: { kind: LibraryAssetTab; epoch: number } | null; onOpenBrandKit?: (kitId?: string | null) => void }) {
  const { t, locale } = useI18n(), toast = useToast();
  const homeMedia = Boolean(studio?.homeMediaControls);
  const cloudWeb = useCloudWebMode();
  const knownCloudGuest = useIsKnownCloudGuest();
  const { account } = useAccountSummary({ eager: active && !studio });
  const chrome = useOptionalWorkspaceChrome();
  const [promptAppliedToken, setPromptAppliedToken] = useState(0);
  const hostedGuest = cloudWeb && (studio?.guestPreview || knownCloudGuest || account?.state === 'signed-out');
  const gameStudioEnabled = useCloudFeatureEnabled('gameStudio');
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const initialHistory = cloudWeb ? undefined : peekCachedAssetHistory();
  const initialLibraryDraft = !studio && cloudWeb ? readPersistedStudioDrafts<AssetDraft>()['assets/create'] : undefined;
  const [kind, setKind] = useState<AssetKind>(studio?.destination.scene.modality ?? 'all'), [revision, setRevision] = useState(0), [creating, setCreating] = useState(() => Boolean((studio && !studio.openCreate) || initialLibraryDraft)), [picking, setPicking] = useState(false), [pickerMulti, setPickerMulti] = useState(false), [pickerRole, setPickerRole] = useState<AssetReferenceRole | undefined>(undefined), [selected, setSelected] = useState<LibraryAsset>(), [versionId, setVersionId] = useState(''), [jobs, setJobs] = useState<GenerationJob[]>(() => initialHistory?.jobs ?? []), [sessionJobIds, setSessionJobIds] = useState<string[]>([]), [dismissedJobIds, setDismissedJobIds] = useState<Set<string>>(() => new Set());
  const [draft, setDraft] = useState<AssetDraft>(() => studio?.initialDraft ?? initialLibraryDraft ?? { modality: studio?.destination.scene.modality ?? 'image', prompt: '', references: [] });
  const libraryDraftUntouchedRef = useRef(true);
  libraryDraftUntouchedRef.current = !creating && !draft.prompt.trim() && draft.references.length === 0 && !draft.target && !draft.parameters && !(draft.batchCount && draft.batchCount > 1);
  const restoredLibraryDraftRef = useRef(Boolean(initialLibraryDraft));
  useEffect(() => {
    if (studio || !cloudWeb || restoredLibraryDraftRef.current) return;
    restoredLibraryDraftRef.current = true;
    if (!libraryDraftUntouchedRef.current) return;
    const persisted = readPersistedStudioDrafts<AssetDraft>()['assets/create'];
    if (!persisted) return;
    setDraft(persisted);
    setCreating(true);
  }, [studio, cloudWeb]);
  const [draftKeyState, setDraftKeyState] = useState(studio?.draftKey);
  const layout = studio && sceneLayout(studio.destination.scene);
  const [studioTab, setStudioTab] = useState<StudioRouteTab | undefined>(() => studio?.initialTab ?? undefined);
  const [communityHub, setCommunityHub] = useState<MediaShowcaseHubId | null>(() => studio?.communityHub ?? null);
  const prevPropsRouteRef = useRef<{ tab: StudioRouteTab | null; hub: MediaShowcaseHubId | null }>({
    tab: studio?.initialTab ?? null,
    hub: studio?.communityHub ?? null,
  });
  const pendingBannerHubRef = useRef<MediaShowcaseHubId | null>(
    studio?.initialTab === 'community' && !studio.destination.model ? (studio.communityHub ?? null) : null,
  );
  const lastBannerArrivalRef = useRef<number>(studio?.communityHubArrival ?? 0);
  const [mobileView, setMobileView] = useState<'library' | 'create'>(() => initialStudioMobileView(studio?.initialTab, draft));
  const [narrowWorkspace, setNarrowWorkspace] = useState(false);
  const [agentReferences, setAgentReferences] = useState<AssetDraft['references']>([]);
  const [mode, setMode] = useState<AssetTaskMode>('direct'), [taskIds, setTaskIds] = useState<{ direct?: string; agent?: string }>({}), [taskEpoch, setTaskEpoch] = useState(0);
  const draftEpoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateStorageEpoch, () => 0);
  // History and library reads can precede the first summary. Only guest input
  // may follow that sign-in. Check on render so hidden editors reset too.
  if (draft.privateEpoch !== undefined && draft.privateEpoch !== draftEpoch) {
    setDraft({ modality: draft.modality, prompt: '', references: [] });
    setCreating(Boolean(studio && !studio.openCreate));
    setMode('direct');
    setTaskIds({});
    setAgentReferences([]);
    setTaskEpoch(value => value + 1);
  }
  const nextPropTab = studio?.initialTab ?? null;
  const nextPropHub = studio?.communityHub ?? null;
  const nextPropArrival = studio?.communityHubArrival ?? 0;
  if (studio?.draftKey && studio.draftKey !== draftKeyState) {
    setDraftKeyState(studio.draftKey);
    setDraft(studio.initialDraft ?? { modality: studio.destination.scene.modality, prompt: '', references: [] });
    if (studio.destination.scene.modality !== 'audio') {
      prevPropsRouteRef.current = { tab: nextPropTab, hub: nextPropHub };
      lastBannerArrivalRef.current = nextPropArrival;
      pendingBannerHubRef.current = nextPropTab === 'community' && !studio.destination.model ? nextPropHub : null;
      setStudioTab(studio.initialTab ?? undefined);
      setCommunityHub(nextPropHub);
      setMobileView(initialStudioMobileView(studio.initialTab, studio.initialDraft));
      setSelected(undefined);
      setVersionId('');
      setCreating(Boolean(studio) && !studio.openCreate);
      setMode('direct');
      setTaskIds({});
      setTaskEpoch(value => value + 1);
    }
  } else if (
    studio
    && (lastBannerArrivalRef.current !== nextPropArrival
      || prevPropsRouteRef.current.tab !== nextPropTab
      || prevPropsRouteRef.current.hub !== nextPropHub)
  ) {
    const isBannerArrival = lastBannerArrivalRef.current !== nextPropArrival;
    lastBannerArrivalRef.current = nextPropArrival;
    prevPropsRouteRef.current = { tab: nextPropTab, hub: nextPropHub };
    setStudioTab(studio.initialTab ?? undefined);
    setCommunityHub(nextPropHub);
    if (nextPropTab) setMobileView('library');
    if (isBannerArrival) {
      pendingBannerHubRef.current = nextPropTab === 'community' ? nextPropHub : null;
    }
  }
  const [conversations, setConversations] = useState<AssetChatSummary[]>(() => initialHistory?.conversations ?? []), [historyLoading, setHistoryLoading] = useState(() => !initialHistory), [historyError, setHistoryError] = useState<string>(), [historyAuthBlocked, setHistoryAuthBlocked] = useState(false), [historyRetry, setHistoryRetry] = useState(0), [selectingTask, setSelectingTask] = useState(false);
  const studioForm = studio && !selected ? studio : undefined;
  const scoped = Boolean(studio), lastStudioDraft = useRef(draft);
  useLayoutEffect(() => {
    if (studioForm && !studioForm.openCreate && (!studioForm.draftKey || studioForm.draftKey === draftKeyState) && !draft.target && draft.modality === studioForm.destination.scene.modality) {
      if (active && draft.prompt !== lastStudioDraft.current.prompt) clearStudioRemixParams();
      lastStudioDraft.current = draft;
      studioForm.remember(draft);
    }
  }, [active, studioForm, draft, draftKeyState]);
  const selectionRequest = useRef(0);
  const selectedAsset = useRef<LibraryAsset | undefined>(undefined), assetReadRequest = useRef(0);
  const pendingWrites = useRef(new Set<string>()), [updatingAssets, setUpdatingAssets] = useState<Set<string>>(new Set());
  const mediaHost = useContext(MediaTabsHost);
  const mediaGenerations = Boolean(studio && (studio.destination.scene.modality === 'image' || studio.destination.scene.modality === 'video'));
  const browser = useAssetBrowser({ kind, revision, active, lockedSource: mediaGenerations ? 'generated' : undefined });
  const browserDataRef = useRef(browser.settledData);
  browserDataRef.current = browser.settledData;
  const kindRef = useRef(kind);
  kindRef.current = kind;
  // Studio project tabs appear in the library view only, never inside a Studio form.
  const [studioProjectView, setStudioProjectView] = useState<StudioProjectView | null>(null);
  const gamesView = studioProjectView === 'games', designView = studioProjectView === 'design', motionView = studioProjectView === 'motion', tvView = opentvCloudEnabled && studioProjectView === 'tv';
  const lastRequestedTabEpoch = useRef(0);
  useEffect(() => {
    if (studio || !requestedTab || requestedTab.epoch === lastRequestedTabEpoch.current) return;
    lastRequestedTabEpoch.current = requestedTab.epoch;
    if (requestedTab.kind === 'games') {
      if (!gameStudioEnabled) return;
      setStudioProjectView('games');
      setKind(current => (current === 'trash' ? 'all' : current));
    } else if (requestedTab.kind === 'tv') {
      if (!opentvCloudEnabled) return;
      setStudioProjectView('tv');
      setKind(current => (current === 'trash' ? 'all' : current));
    } else {
      setStudioProjectView(null);
      setKind(requestedTab.kind);
    }
    if (selectedAsset.current) {
      selectionRequest.current++;
      assetReadRequest.current++;
      selectedAsset.current = undefined;
      setSelectingTask(false);
      setSelected(undefined);
      setVersionId('');
      setCreating(false);
    }
  }, [studio, requestedTab, gameStudioEnabled, opentvCloudEnabled]);
  const activeWorkspaceKey = account?.activeWorkspace?.id ?? '';
  const myGames = useMyGames(active && !studio && !hostedGuest && gameStudioEnabled, activeWorkspaceKey);
  // One page view each time the library is shown; the page stays mounted while hidden. Inside a Design, Cinema or
  // Sound Studio the same page is that Studio's form, so it reports the Studio and scene instead of the library.
  useEffect(() => {
    if (!active) return;
    if (studio) reportCreativePageView('creative_studio', hasProject, { ...destinationTarget(studio.destination), landing: Boolean(studio.destination.landing) });
    else tracking.reportAssetsPageView(hasProject);
  }, [active, studio?.destination.studio.id, studio?.destination.scene.id, studio?.destination.landing]);
  const audioStudio = studio?.openCreate ? studio : undefined;
  const isImageDockStudio = Boolean(studio && studio.destination.studio.id === 'design' && studio.destination.scene.modality === 'image');
  const isVideoStudio = Boolean(studio && studio.destination.studio.id === 'cinema' && studio.destination.scene.modality === 'video');
  const videoPanels = Boolean(studio?.setSceneTabsHost && creating && !selected && !narrowWorkspace);
  const panelViewTabs = videoPanels || (isImageDockStudio && !narrowWorkspace);
  const hasGuide = Boolean(studio?.destination.landing || layout === 'workbench' || isImageDockStudio || isVideoStudio || draft.guideExample);
  const pageRef = useRef<HTMLDivElement>(null);
  const videoPickerAnchor = useRef<HTMLSpanElement>(null);
  const hasCommunity = isImageDockStudio || isVideoStudio;
  const communityView = hasCommunity && studioTab === 'community';
  useEffect(() => {
    const node = pageRef.current;
    if (!node) return;
    const sync = () => {
      const width = node.clientWidth;
      if (width > 0) setNarrowWorkspace(width <= 799);
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);
  const dockCardRef = useRef<HTMLDivElement>(null);
  const dockShellRef = useRef<HTMLDivElement>(null);
  const gallery = useRef<HTMLElement>(null), galleryScroll = useRef<{ top: number; key: string } | undefined>(undefined);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const lastGalleryScrollTop = useRef(0);
  const manualExpandScrollTop = useRef(0);
  const setDockCollapsedState = useCallback((next: boolean) => {
    setDockCollapsed(next);
    if (!next) {
      manualExpandScrollTop.current = Math.max(gallery.current?.scrollTop ?? 0, pageRef.current?.scrollTop ?? 0);
    }
  }, []);
  const applyPrompt = (prompt: string, privateEpoch = draft.privateEpoch) => {
    setDraft(current => ({ ...current, prompt, privateEpoch, source: undefined }));
    if (!studio) { setMode('direct'); setCreating(true); }
    setMobileView('create');
    setDockCollapsedState(false);
    setPromptAppliedToken(value => value + 1);
    toast.showToast(t(studio?.destination.scene.id === 'speech' ? 'Script loaded into editor' : 'Prompt loaded into editor'), 'info');
  };
  const reusePrompt = (prompt: string) => applyPrompt(isFeatureScene(studio?.destination.scene) ? assetPromptForReuse(prompt, studio!.destination.scene.modality) : prompt, draftEpoch);
  const matchHubModelId = useHubModelMatch(studio, draft.references.length);
  const lastObservedModelRef = useRef<string | null | undefined>(studio?.destination.model);
  const bannerArrivalHandledRef = useRef(false);
  useEffect(() => {
    const pendingHub = pendingBannerHubRef.current;
    const observedModel = studio?.destination.model;
    if (observedModel !== lastObservedModelRef.current) {
      lastObservedModelRef.current = observedModel;
      if (observedModel) {
        pendingBannerHubRef.current = null;
        return;
      }
    }
    if (!hasCommunity || !communityView || !pendingHub || !studio) return;
    if (cloudWeb && pendingHub === 'nano-banana-3') {
      pendingBannerHubRef.current = null;
      bannerArrivalHandledRef.current = true;
      const hubPreferred = `hub:${pendingHub}`;
      if (studio.destination.model || draft.model || draft.preferredModel !== hubPreferred) {
        setDraft(current => ({ ...current, preferredModel: hubPreferred, model: undefined, parameters: undefined, chosenParameterKeys: undefined }));
        if (studio.destination.model) studio.chooseModel(null, true);
      }
      return;
    }
    const loadedCatalog = studio.catalog.catalog;
    if (!loadedCatalog) return;
    const matchedModelId = matchHubModelId(pendingHub);
    if (!matchedModelId) return;
    const matchedModel = loadedCatalog.models.find(item => item.id === matchedModelId);
    // Never pin a guest/preview/builtin hub model ID (such as opendesign:wan-2.7) into the URL or
    // persisted draft on cloud web: after sign-in the live workspace catalog may expose a different
    // model ID (e.g. opendesign:happywan), which would strand the composer with no runnable model (OPEND-8523).
    if (cloudWeb && (studio.guestPreview || matchedModel?.source !== 'live')) {
      pendingBannerHubRef.current = null;
      const hubPreferred = `hub:${pendingHub}`;
      if (studio.destination.model || draft.model || draft.preferredModel !== hubPreferred) {
        setDraft(current => ({ ...current, preferredModel: hubPreferred, model: undefined, parameters: undefined }));
        if (studio.destination.model) studio.chooseModel(null, true);
      }
      return;
    }
    pendingBannerHubRef.current = null;
    bannerArrivalHandledRef.current = true;
    const currentModelId = studio.destination.model ?? draft.model;
    if (currentModelId !== matchedModelId) {
      setDraft(current => ({ ...current, model: matchedModelId, parameters: undefined, chosenParameterKeys: undefined }));
      studio.chooseModel(matchedModelId, true);
    }
  }, [hasCommunity, communityView, communityHub, studio, cloudWeb, draft.model, draft.preferredModel, matchHubModelId]);
  useUnavailableHubModelFallback({ active, studio, draft, setDraft, pendingBannerHubRef, bannerArrivalHandledRef });
  useLayoutEffect(() => {
    if (selected || !gallery.current || !browser.data || !galleryScroll.current) return;
    if (galleryScroll.current.key === browser.data.key) gallery.current.scrollTop = galleryScroll.current.top;
    galleryScroll.current = undefined;
  }, [selected, browser.data]);
  const tasks = assetTasks(jobs, conversations), selectedKey = taskIds[mode] ? `${mode}:${taskIds[mode]}` : undefined;
  const chatChanged = useCallback((chat: AssetChatSummary) => setConversations(current => {
    if ((current.find(item => item.id === chat.id)?.updatedAt ?? -1) > chat.updatedAt) return current;
    return [chat, ...current.filter(item => item.id !== chat.id)];
  }), []);
  const referenceUploadRole = useRef<AssetReferenceRole | undefined>(undefined);
  const referenceUpload = useRef<HTMLInputElement>(null), soundReferenceUpload = useRef<HTMLInputElement>(null), upload = useRef<HTMLInputElement>(null), replace = useRef<HTMLInputElement>(null), knownJobs = useRef<GenerationJob[]>(initialHistory?.jobs ?? []), jobsHydrated = useRef(Boolean(initialHistory)), firstJobsPollFailed = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  const { uploading, uploadingRef, uploadSession, pickerSession, beginUpload, endUpload, extendingVideoId, setExtendingVideoId } = useAssetUploadSession(homeMedia);
  const refresh = useCallback(() => setRevision(v => v + 1), []), onError = useCallback((message: string) => toast.showToast(message), [toast.showToast]), onInfo = useCallback((message: string) => toast.showToast(message, 'info'), [toast.showToast]);
  const referenceUploadPending = useAssetDraftContent(draft, creating && (!studioForm || Boolean(draft.target)), uploading);
  const missingVersion = t('Asset version unavailable');
  const clearPreview = useCallback(() => {
    selectionRequest.current++; assetReadRequest.current++; selectedAsset.current = undefined;
    setSelectingTask(false); setSelected(undefined); setVersionId(''); setCreating(scoped && !studio?.openCreate);
    setPromptAppliedToken(0);
    if (scoped) { setMode('direct'); setDraft(lastStudioDraft.current); setTaskIds({}); }
  }, [scoped, Boolean(studio?.openCreate)]);
  const closePreview = useCallback(() => {
    clearPreview();
    onAssetRoute?.(null, null);
  }, [clearPreview, onAssetRoute]);
  const selectVersion = useCallback((asset: LibraryAsset, id: string) => {
    selectionRequest.current++; assetReadRequest.current++; selectedAsset.current = asset;
    setSelectingTask(false); setSelected(asset); setVersionId(id); setCreating(false); setPromptAppliedToken(0);
  }, []);
  const open = useCallback((asset: LibraryAsset, id = asset.currentVersionId) => {
    if (gallery.current && browser.data) galleryScroll.current = { top: gallery.current.scrollTop, key: browser.data.key };
    selectVersion(asset, id);
    onAssetRoute?.(asset.id, id);
  }, [browser.data, onAssetRoute, selectVersion]);
  useEffect(() => {
    if (!active || !onAssetRoute) return;
    if (!routeId) {
      if (selectedAsset.current) clearPreview();
      return;
    }
    const existing = selectedAsset.current;
    if (existing?.id === routeId && assetVersion(existing, routeVersion ?? existing.currentVersionId)) {
      setVersionId(routeVersion ?? existing.currentVersionId);
      return;
    }
    clearPreview();
    const request = ++selectionRequest.current;
    void assetRequest<{ asset: LibraryAsset }>({ action: 'get', assetId: routeId }).then(({ asset }) => {
      if (request !== selectionRequest.current) return;
      const id = routeVersion ?? asset.currentVersionId;
      if (!assetVersion(asset, id)) throw new Error(missingVersion);
      selectVersion(asset, id);
    }).catch(error => {
      if (request === selectionRequest.current) { onError(error.message); onAssetRoute(null, null); }
    });
    return () => { selectionRequest.current++; };
  }, [active, routeId, routeVersion, onAssetRoute, onError, clearPreview, selectVersion, missingVersion]);
  const updateJobs = useCallback((next: GenerationJob[], includeNew = true) => {
    notifyGenerationCompletions(knownJobs.current, next, includeNew);
    knownJobs.current = next;
    setJobs(next);
  }, []);
  const applyJobs = useCallback((next: GenerationJob[], refreshOutputs = true, includeNew = true) => {
    if (refreshOutputs && generationOutputsChanged(knownJobs.current, next)) refresh();
    updateJobs(next, includeNew);
  }, [refresh, updateJobs]);
  const { mediaReporter, returnedJob, returnedCard, targets, dismissReturn } = useDesktopJobReturn(
    active && !hostedGuest, knownJobs, applyJobs, !selected && mode === 'direct' ? taskIds.direct : undefined, onInfo,
  );
  const knownConversations = useRef<AssetChatSummary[]>(initialHistory?.conversations ?? []);
  knownConversations.current = conversations;
  const { cancelJob, resumeJob } = useAssetJobRecovery({
    jobs, onInfo, onError, refreshHistory: () => setHistoryRetry(value => value + 1),
    updateJob: job => updateJobs(mergeAssetJobs(knownJobs.current, [job])),
  });
  const ownerEpoch = getPrivateAccountLeaveEpoch();
  const composing = creating && mode === 'direct' && !selectingTask;
  // Invalidate history even while Activity has disconnected passive effects.
  useInsertionEffect(() => subscribePrivateCacheInvalidation(() => {
    mediaReporter?.reset();
    // Balance refreshes invalidate history, but session cards still own pending saves and checks.
    const left = ownerEpoch !== getPrivateAccountLeaveEpoch();
    knownJobs.current = left ? [] : knownJobs.current.filter(job => sessionJobIds.includes(job.id));
    setJobs(knownJobs.current);
    if (left) setSessionJobIds([]);
    knownConversations.current = [];
    jobsHydrated.current = false;
    firstJobsPollFailed.current = false;
    dismissReturn();
    setDismissedJobIds(new Set());
    setConversations([]);
    setHistoryError(undefined);
    setHistoryAuthBlocked(false);
    setHistoryLoading(true);
    setHistoryRetry(value => value + 1);
    // Closing an open creator also unmounts its submission and invalidates its reference upload.
    if (!composing || left || (draftEpoch !== getPrivateStorageEpoch() && (selectedAsset.current || draft.privateEpoch !== undefined))) clearPreview();
  }), [clearPreview, mediaReporter, dismissReturn, composing, draftEpoch, draft.privateEpoch, ownerEpoch, sessionJobIds]);
  useVisibilityPolling(
    async signal => {
      const epoch = getPrivateCacheEpoch();
      const reportPoll = mediaReporter?.beginPoll();
      const isCurrent = () => !signal.aborted && epoch === getPrivateCacheEpoch();
      try {
        if (mediaReporter?.connected && !navigator.onLine) {
          if (!jobsHydrated.current) firstJobsPollFailed.current = true;
          setHistoryError('Could not load task history'); return;
        }
        const [jobResult, chatResult] = await Promise.allSettled([assetRequest<{ jobs: ListedGenerationJob[] }>({ action: 'jobs' }), cloudWeb ? Promise.resolve({ conversations: [] as AssetChatSummary[] }) : gatewayRequest<{ conversations: AssetChatSummary[] }>('assets/conversations')]);
        if (!isCurrent()) return;
        let latestConversations = knownConversations.current;
        if (!cloudWeb && chatResult.status === 'fulfilled' && Array.isArray(chatResult.value?.conversations)) {
          latestConversations = chatResult.value.conversations;
          setConversations(current => {
            const merged = new Map(current.map(chat => [chat.id, chat]));
            for (const chat of chatResult.value.conversations) if ((merged.get(chat.id)?.updatedAt ?? 0) <= chat.updatedAt) merged.set(chat.id, chat);
            return [...merged.values()];
          });
        }
        const jobAuthFailed = jobResult.status === 'rejected' && (jobResult.reason?.status === 401 || jobResult.reason?.status === 403);
        const chatAuthFailed = !cloudWeb && chatResult.status === 'rejected' && (chatResult.reason?.status === 401 || chatResult.reason?.status === 403);
        if (jobAuthFailed || chatAuthFailed) {
          mediaReporter?.reset();
          setHistoryAuthBlocked(true);
          setHistoryError(undefined);
          return;
        }
        const localHistoryFailed = !cloudWeb && (chatResult.status === 'rejected' || !Array.isArray(chatResult.value?.conversations));
        setHistoryError((jobResult.status === 'rejected' && jobResult.reason?.status !== 401) || localHistoryFailed ? 'Could not load task history' : undefined);
        if (jobResult.status === 'rejected' || !Array.isArray(jobResult.value?.jobs)) {
          if (!jobsHydrated.current) firstJobsPollFailed.current = true;
          return;
        }
        const wasHydrated = jobsHydrated.current;
        const hadPriorFailure = firstJobsPollFailed.current;
        jobsHydrated.current = true;
        firstJobsPollFailed.current = false;
        const next = mergeAssetJobs(knownJobs.current, jobResult.value.jobs);
        if (reportPoll) {
          const fresh = new Set(jobResult.value.jobs);
          reportPoll(next.filter(job => fresh.has(job)));
        }
        if (JSON.stringify(next) !== JSON.stringify(knownJobs.current)) {
          if (wasHydrated) {
            const failures = newExternalBalanceFailures(knownJobs.current, jobResult.value.jobs);
            if (!homeMedia && failures.length) setSessionJobIds(prev => [...new Set([...prev, ...failures])]);
          }
          const data = browserDataRef.current;
          // A clean cold mount already fetches the list unless hydration discovers newer output.
          applyJobs(next, wasHydrated || Boolean(data && (
            ((data.fromCache || hadPriorFailure) && hasUnseenJobOutput(next, kindRef.current, data))
            || hasUnseenJobOutput(next, kindRef.current, data, { onlyNewerThanLoaded: true })
          )), wasHydrated);
        }
        if (!cloudWeb) saveCachedAssetHistory({ jobs: next, conversations: latestConversations });
      } catch {
        if (isCurrent()) setHistoryError('Could not load task history');
      } finally {
        if (isCurrent()) setHistoryLoading(false);
      }
    },
    { enabled: active && !hostedGuest && !browser.authRequired && !historyAuthBlocked && (!homeMedia || sessionJobIds.length > 0), intervalMs: 2500, immediate: true, resetKey: historyRetry },
  );
  useEffect(() => {
    if (!active || !selected) return; let cancelled = false;
    const request = ++assetReadRequest.current;
    void assetRequest<{ asset: LibraryAsset }>({ action: 'get', assetId: selected.id }).then(({ asset }) => {
      if (cancelled || request !== assetReadRequest.current || selectedAsset.current?.id !== asset.id || pendingWrites.current.has(asset.id)) return;
      if (Boolean(asset.trashedAt) !== Boolean(selectedAsset.current.trashedAt)) { closePreview(); refresh(); return; }
      if (asset.updatedAt < selectedAsset.current.updatedAt) return;
      setVersionId(current => assetVersion(asset, current) ? current : asset.currentVersionId);
      selectedAsset.current = asset; setSelected(asset);
    }).catch(error => { if (!cancelled && request === assetReadRequest.current) onError(error.message); });
    return () => { cancelled = true; };
  }, [active, selected?.id, revision, onError, closePreview, refresh]);
  const importFiles = async (files: File[], newVersion = false, entry: 'library_button' | 'library_drop' | 'library_new_version' | 'other' = newVersion ? 'library_new_version' : 'library_button', onImported?: (asset: LibraryAsset) => void, shouldContinue?: () => boolean) => {
    const targetId = newVersion ? selected?.id : undefined, parentVersionId = newVersion ? versionId : undefined, request = selectionRequest.current;
    if (!uploadingRef.current) referenceUploadPending.current = Boolean(onImported);
    if (newVersion && !targetId) return;
    if (uploadingRef.current || !files.length) return;
    const upload = beginUpload(files);
    if (!upload) return;
    const { session, submission, isCurrent } = upload;
    const summary: AssetUploadSummary = { uploaded: 0, failed: 0, unknown: 0, reasons: new Set() };
    let attempted = 0;
    try {
      for (const file of files) {
        if (!isCurrent() || (shouldContinue && !shouldContinue())) break;
        attempted++;
        try {
          const asset = await uploadLibraryAsset(file, { submission, assetId: targetId, parentVersionId });
          if (!isCurrent()) return;
          summary.uploaded++;
          if (request === selectionRequest.current) onImported?.(asset);
          if (newVersion && request === selectionRequest.current && selectedAsset.current?.id === targetId) open(asset);
        } catch (error) {
          if (error instanceof AssetUploadError && error.outcome === 'rejected') {
            summary.failed++; if (error.reason) summary.reasons.add(error.reason);
            if ((error.reason === 'unsupported' || error.reason === 'unreadable') && (
              file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|avif|svg|heic|heif|tiff?|bmp|psd)$/i.test(file.name)
              || (newVersion && selected?.modality === 'image') || studio?.destination.scene.modality === 'image'
            )) summary.imageFormatHelp = true;
          } else summary.unknown++;
        }
      }
      if (!isCurrent()) return;
      if (summary.uploaded || summary.unknown) refresh();
      if (attempted > 0 && (!shouldContinue || shouldContinue())) {
        toast.showToast(assetUploadMessage(summary), summary.failed || summary.unknown ? 'error' : 'info');
      }
      if (attempted > 0) tracking.reportLibraryImport(entry, attempted, summary.uploaded);
    } finally {
      endUpload(session);
    }
  };
  const persistUpdate = async (assetId: string, changes: Record<string, unknown>) => {
    if (pendingWrites.current.has(assetId)) throw new Error(t('This asset is being updated. Try again in a moment.'));
    pendingWrites.current.add(assetId); setUpdatingAssets(new Set(pendingWrites.current));
    assetReadRequest.current++;
    try {
      const { asset } = await assetRequest<{ asset: LibraryAsset }>({ action: 'update', assetId, changes });
      // A completed write only reconciles its own asset, never a later selection.
      if (selectedAsset.current?.id === assetId && asset.updatedAt >= selectedAsset.current.updatedAt) {
        if (Boolean(asset.trashedAt) !== Boolean(selectedAsset.current.trashedAt)) closePreview();
        else {
          selectedAsset.current = asset; setSelected(asset);
          if (typeof changes.currentVersionId === 'string') setVersionId(changes.currentVersionId);
        }
      }
    } finally {
      assetReadRequest.current++;
      pendingWrites.current.delete(assetId); setUpdatingAssets(new Set(pendingWrites.current));
      refresh();
    }
  };
  const update = async (assetId: string, changes: Record<string, unknown>) => {
    if (pendingWrites.current.has(assetId)) return false;
    const modality = selectedAsset.current?.id === assetId ? selectedAsset.current.modality : undefined;
    try {
      await persistUpdate(assetId, changes);
      tracking.reportAssetUpdate(changes, 'success', modality);
      if (changes.trashed === true) toast.showToast(t('Asset removed'), 'info', undefined, {
        key: `restore:${assetId}`, label: t('Undo'), onClick: async () => {
          try { await persistUpdate(assetId, { trashed: false }); tracking.reportAssetUpdate({ trashed: false }, 'success', modality); }
          catch (error) { tracking.reportAssetUpdate({ trashed: false }, 'failure', modality); throw error; }
          toast.showToast(t('Asset restored'), 'info');
        },
      });
      else toast.showToast(t(changes.trashed === false ? 'Asset restored' : 'Saved'), 'info');
      return true;
    } catch (error) { tracking.reportAssetUpdate(changes, 'failure', modality); onError((error as Error).message); return false; }
  };
  const retrySave = async (job: GenerationJob) => {
    tracking.reportAssetsClick('asset_tasks', 'retry_save', { modality: job.modality });
    try {
      const { job: next } = await assetRequest<{ job: GenerationJob }>({ action: 'retry_save', jobId: job.id, requestId: `save-${job.id}` });
      updateJobs(mergeAssetJobs(knownJobs.current, [next]));
    } catch (error) { onError((error as Error).message.startsWith('SAVE_NOT_AVAILABLE:') ? t('The retained files are missing, changed or unreadable. Saving cannot be retried. No new generation was requested.') : (error as Error).message); }
  };
  const registerGeneratedJob = (job: GenerationJob, { announce = true, batch = [job], submittedDraft, delivery }: { announce?: boolean; batch?: GenerationJob[]; submittedDraft?: AssetDraft; delivery?: BatchDelivery } = {}) => {
    if (studio?.homeMediaControls?.onJobs) {
      setSessionJobIds([]);
      return studio.homeMediaControls.onJobs(batch, submittedDraft, delivery);
    }
    updateJobs(mergeAssetJobs(knownJobs.current, [job])); setTaskIds(current => ({ ...current, direct: job.id }));
    mediaReporter?.created(job);
    setSessionJobIds(prev => prev.includes(job.id) ? prev : [...prev, job.id]);
    setDismissedJobIds(prev => { if (!prev.has(job.id)) return prev; const next = new Set(prev); next.delete(job.id); return next; });
    if (studio) {
      setStudioTab('library');
      studio.onSelectStudioTab?.('library', null, true);
    }
    else if (kind === 'trash' || (kind !== 'all' && kind !== job.modality)) setKind(job.modality);
    if (browser.source === 'upload') browser.setSource('all');
    if (browser.query) browser.setQuery('');
    if (browser.page > 0) browser.setPage(0);
    if (gallery.current) gallery.current.scrollTo({ top: 0, behavior: 'smooth' });
    refresh();
    if (announce) toast.showToast(t(studio ? 'Added to Generations' : 'Generation started. Track it in Tasks.'), 'info');
  };
  const retryFailedJob = async (job: GenerationJob) => {
    const submission = captureChatSubmission();
    const accountEpoch = getPrivateCacheEpoch();
    const request = await buildRetryAssetRequest(job, [...(studio?.catalog.catalog?.models ?? []), ...(peekCachedGateway()?.models ?? [])], getPrivateCacheEpoch, async () => {
      const mod = await import('./gatewayClient');
      return typeof mod.loadGateway === 'function' ? (await mod.loadGateway()).models : undefined;
    });
    assertRetryEpoch(accountEpoch, getPrivateCacheEpoch);
    const { isCurrent } = captureGenerationScope(submission);
    const { job: next } = await requestStudioGeneration(studio, { ...request, draftEpoch, ...(submission ? { [generationSubmission]: submission } : {}) });
    if (!isCurrent()) throw new DOMException('The active workspace changed.', 'AbortError');
    registerGeneratedJob(next);
  };
  const retryFailedSoundJob = async (job: GenerationJob) => {
    const { job: next } = await requestStudioGeneration(studio, {
      action: 'generate', draftEpoch,
      requestId: crypto.randomUUID(),
      modality: 'audio',
      prompt: job.prompt,
      model: job.model.id,
      mode: job.model.mode,
      parameters: job.parameters,
      ...(job.capabilityId ? { capabilityId: job.capabilityId } : {}),
      ...(job.capabilityOptions ? { capabilityOptions: job.capabilityOptions } : {}),
      references: job.library?.references ?? [],
    });
    return next;
  };
  const openReference = async (reference: { assetId: string; versionId: string }) => {
    const request = ++selectionRequest.current;
    try {
      const { asset } = await assetRequest<{ asset: LibraryAsset }>({ action: 'get', assetId: reference.assetId });
      if (request !== selectionRequest.current) return;
      open(asset, reference.versionId);
    } catch (error) { if (request === selectionRequest.current) onError((error as Error).message); }
  };
  const viewJob = (job: GenerationJob) => { if (job.libraryAssets?.[0]) void openReference(job.libraryAssets[0]); };
  const version = selected && assetVersion(selected, versionId);
  const startDraft = (next: AssetDraft, nextMode: AssetTaskMode = 'direct') => {
    setMobileView('create');
    selectionRequest.current++; setSelectingTask(false); setMode(nextMode);
    setDraft(next.target || next.references.length ? { ...next, privateEpoch: draftEpoch } : next);
    if (nextMode === 'agent') setAgentReferences([]);
    setTaskIds(current => ({ ...current, [nextMode]: undefined })); setTaskEpoch(value => value + 1); setPromptAppliedToken(0); setCreating(true);
  };
  const edit = () => {
    if (!selected || !version || selected.modality === '3d') return;
    tracking.reportAssetsClick('asset_detail', 'edit_version', { modality: selected.modality });
    startDraft(asPrefilled({ modality: selected.modality, prompt: version.prompt ?? '', model: version.model, parameters: version.parameters, target: { asset: selected, versionId }, references: selected.modality === 'image' ? [{ reference: { assetId: selected.id, versionId }, name: selected.name }] : [] }));
  };
  const selectTask = async (task: AssetTask) => {
    const request = ++selectionRequest.current; setSelectingTask(true);
    try {
      let nextDraft = draft;
      if (task.mode === 'direct') {
        const job = task.jobs[0], referenceIds = job.library?.references ?? [];
        const references = await Promise.all(referenceIds.map(async reference => {
          const { asset } = await assetRequest<{ asset: LibraryAsset }>({ action: 'get', assetId: reference.assetId });
          if (!assetVersion(asset, reference.versionId)) throw new Error(t('A referenced version is no longer available.'));
          return { reference, name: asset.name };
        }));
        let target: AssetDraft['target'];
        if (job.library?.parentVersionId && !job.library.createNew) {
          const { asset } = await assetRequest<{ asset: LibraryAsset }>({ action: 'get', assetId: job.library.assetId });
          if (!assetVersion(asset, job.library.parentVersionId)) throw new Error(t('A referenced version is no longer available.'));
          target = { asset, versionId: job.library.parentVersionId };
        }
        nextDraft = asPrefilled({ privateEpoch: draftEpoch, modality: job.modality, prompt: job.prompt, model: job.model.id, parameters: job.parameters, references, target });
      }
      if (request !== selectionRequest.current) return;
      setDraft(nextDraft); setMode(task.mode); if (task.mode === 'agent') setAgentReferences([]); setTaskIds(current => ({ ...current, [task.mode]: task.id }));
      setTaskEpoch(value => value + 1); setPromptAppliedToken(0); setCreating(true); setMobileView('create');
    } catch (error) { if (request === selectionRequest.current) onError((error as Error).message); }
    finally { if (request === selectionRequest.current) setSelectingTask(false); }
  };
  const studioModality = studio?.destination.scene.modality;
  useEffect(() => {
    if (!homeMedia) setSessionJobIds(prev => rememberActiveJobs(prev, jobs, studioModality));
  }, [homeMedia, jobs, studioModality]);
  const { placeholderJobs, activePlaceholderCount } = useGenerationPlaceholders(
    jobs, studioModality, kind, sessionJobIds, dismissedJobIds, browser,
  );
  // Cloud guests have no personal history to inspect, so both Image and Video studios default
  // to the guide across landing and sub-scenes; signed-in users with a confirmed empty history
  // also default to the guide. An explicit tab selection always wins.
  const defaultGuide = isImageDockStudio
    ? hostedGuest || (browser.data?.total === 0 && !placeholderJobs.length && !browser.query && !browser.stale && !browser.error)
    : isVideoStudio
      ? hostedGuest || Boolean(studio?.destination.landing) || (browser.data?.total === 0 && !placeholderJobs.length && !browser.query && !browser.stale && !browser.error)
      : studio?.destination.landing || Boolean(draft.guideExample) || browser.data?.total === 0;
  const guide = hasGuide && (studioTab ? studioTab === 'guide' : Boolean(defaultGuide));
  const hasActiveGenerationJob = useMemo(() => jobs.some(job => job.state === 'queued' || job.state === 'running' || Boolean(job.savePending)), [jobs]);
  const dismissJob = useCallback((jobId: string) => setDismissedJobIds(prev => new Set(prev).add(jobId)), []);
  const hasVisiblePendingJob = placeholderJobs.some(job => !hasSavedGeneration(job));
  const showLibraryPlaceholders = hasVisiblePendingJob && (!studio || !guide);
  const showGalleryPlaceholders = showLibraryPlaceholders && browser.page === 0 && !browser.query.trim();
  const leadingPlaceholderTiles = showGalleryPlaceholders
    ? placeholderJobs.map(job => (
      <AssetGenerationPlaceholder
        key={`job:${job.id}`}
        job={job}
        variant="tile"
        active={active}
        pageName={studio ? 'creative_studio' : 'assets'}
        studioId={studio?.destination.studio.id ?? 'assets'}
        onCancel={cancelJob}
        onView={viewJob}
        onRetrySave={retrySave}
        onResume={resumeJob}
        onRetryJob={retryFailedJob}
        onReusePrompt={reusePrompt}
        onDismiss={dismissJob}
      />
    ))
    : undefined;
  const soundWorkbench = studio?.destination.scene.modality === 'audio' && !audioStudio;
  const soundTabId = studio?.soundTab ?? (studio?.destination.scene.id === 'speech' ? 'speech' : 'music');
  const soundCapability = soundWorkbench && soundTabId !== 'sfx'
    ? findCapability(soundTabId, studio?.catalog.catalog?.capabilities)
    : undefined;
  const { resolvedModels, guestGrantSignup } = useCreationModels(
    studioForm?.catalog.catalog, draft, studioForm, account, cloudWeb, hostedGuest,
  );
  const studioModels = studioForm ? resolvedModels : undefined;
  const clips = videoReferenceLimits(studioForm?.homeMediaControls && studioForm.destination.scene.id === 'text-to-video'
    ? studioModels?.selected ?? studioModels?.preferred : undefined);
  const referenceAccept = ['image/*', ...(clips.count ? clips.types : [])].join(',');
  const studioAttachableReferences = soundWorkbench
    ? (soundCapability?.input.maxReferences ?? 0)
    : studioForm && studioModels
      ? Math.min(clips.total, attachableReferenceLimit(studioModels, studioForm.destination.scene, studioForm.catalog.catalog?.capabilities))
      : Infinity;
  const enforceOpenDesignLimits = Boolean(
    studioForm && !soundWorkbench && (
      isFeatureScene(studioForm.destination.scene)
      || (studioModels?.selected ? isOpenDesignProvider(studioModels.selected.provider) : (!studioForm.catalog.catalog && studioForm.destination.scene.modality === 'image'))
    ),
  );
  const attachedReferenceVersionKeys = useMemo(
    () => new Set(draft.references.map(item => `${item.reference.assetId}/${item.reference.versionId}`)),
    [draft.references],
  );
  const validateLibraryReference = (asset: LibraryAsset, chosenVersionId: string, enforceSizeLimit = enforceOpenDesignLimits): string | undefined => {
    const itemVersion = assetVersion(asset, chosenVersionId);
    if (!itemVersion) return t('A referenced version is no longer available.');
    if (soundWorkbench) return asset.modality === 'audio' || asset.modality === 'video'
      ? undefined : t('Choose an audio or video asset.');
    if (!isSupportedReferenceMime(itemVersion.mimeType, itemVersion.filename)) {
      return t('OpenDesign does not accept this reference image format.');
    }
    if (enforceSizeLimit && typeof itemVersion.bytes === 'number' && itemVersion.bytes > OPEN_DESIGN_MAX_REFERENCE_BYTES) {
      return t('The reference image is larger than the 30 MiB OpenDesign limit.');
    }
    return undefined;
  };
  const draftContextRef = useRef({ draftKey: draftKeyState, taskEpoch, sceneId: studioForm?.destination.scene.id, attachLimit: studioAttachableReferences, references: draft.references });
  useLayoutEffect(() => {
    draftContextRef.current = { draftKey: draftKeyState, taskEpoch, sceneId: studioForm?.destination.scene.id, attachLimit: studioAttachableReferences, references: draft.references };
  }, [draftKeyState, taskEpoch, studioForm?.destination.scene.id, studioAttachableReferences, draft.references]);
  const uploadingReferences = uploading;
  const uploadReferenceFiles = async (
    picked: File[],
    entry: 'library_button' | 'library_drop' | 'other' = 'library_button',
    targetRole?: AssetReferenceRole,
    framesTarget?: { mode: 'frames'; supportsEndFrame: boolean },
  ) => {
    if (hostedGuest) { openEntitlementModal({ mode: 'guest', hookId: 'studio_generate' }); return; }
    if (!picked.length || !studioForm) return;
    if (uploadingRef.current) { onInfo(t('Uploading…')); return; }
    const videos = picked.filter(file => file.type.startsWith('video/'));
    for (const file of videos) {
      if (!clips.count || targetRole === 'first_frame' || targetRole === 'last_frame' || framesTarget) { onError(t('Choose an image file.')); return; }
      if (!clips.types.includes(file.type)) { onError(t('Upload failed.') + ' ' + clips.types.join(', ')); return; }
      if (file.size > clips.maxBytes) { onError(t('Upload failed.') + ' · ' + file.name + ' > ' + Number((clips.maxBytes / 1024 ** 2).toFixed(2)) + ' MiB'); return; }
    }
    if (videos.length && videos.length + draft.references.filter(item => item.isVideo).length > clips.count) {
      onError(t('Reference limit reached.')); return;
    }
    const imageFiles = picked.filter(file => !file.type || file.type.startsWith('image/') || file.type.startsWith('video/'));
    if (!imageFiles.length) { onError(t('Choose an image file.')); return; }
    const isFrameReplace = targetRole === 'first_frame' || targetRole === 'last_frame';
    const filesToUpload = isFrameReplace ? imageFiles.slice(0, 1) : imageFiles;
    const live = draftContextRef.current;
    const openFrameRoles = !targetRole && framesTarget?.mode === 'frames'
      ? openVideoFrameSlots(live, framesTarget.supportsEndFrame)
      : undefined;
    if (openFrameRoles) {
      if (!openFrameRoles.length) { onError(t('Reference limit reached.')); return; }
    } else {
      const hasExistingSlot = (targetRole === 'first_frame' && live.references.some(r => r.reference.role !== 'last_frame'))
        || (targetRole === 'last_frame' && live.references.some(r => r.reference.role === 'last_frame'));
      if (!hasExistingSlot && live.references.length >= live.attachLimit) { onError(t('Reference limit reached.')); return; }
    }
    referenceUploadPending.current = true;
    const skippedNonImage = imageFiles.length < picked.length;
    const uploadDraftKey = live.draftKey;
    const uploadEpoch = live.taskEpoch;
    const uploadSceneId = live.sceneId;
    const request = selectionRequest.current;
    const preserveAlpha = studioForm.destination.scene.id === 'remove-background';
    const maxBytes = enforceOpenDesignLimits ? OPEN_DESIGN_MAX_REFERENCE_BYTES : Infinity;
    const upload = beginUpload();
    if (!upload) return;
    const { session, submission, isCurrent } = upload;
    const shouldContinue = () => isCurrent()
      && draftContextRef.current.draftKey === uploadDraftKey
      && draftContextRef.current.taskEpoch === uploadEpoch
      && draftContextRef.current.sceneId === uploadSceneId;
    const attachedInBatch = new Set<string>();
    const currentEffectiveCount = () => {
      const ctx = draftContextRef.current;
      const liveKeys = new Set(ctx.references.map(existing => `${existing.reference.assetId}/${existing.reference.versionId}`));
      let pendingDistinct = 0;
      for (const key of attachedInBatch) if (!liveKeys.has(key)) pendingDistinct++;
      return { count: liveKeys.size + pendingDistinct, liveKeys, attachLimit: ctx.attachLimit };
    };
    const summary: AssetUploadSummary = { uploaded: 0, failed: 0, unknown: 0, reasons: new Set() };
    let attempted = 0;
    let tooLargeCount = 0;
    let unsupportedCount = 0;
    let truncated = false;
    let hitLimit = false;
    let nextFrameRoleIndex = 0;
    try {
      for (const file of filesToUpload) {
        if (!shouldContinue()) break;
        if (openFrameRoles) {
          if (nextFrameRoleIndex >= openFrameRoles.length) { truncated = true; break; }
        } else {
          const beforePrepare = currentEffectiveCount();
          if (!isFrameReplace && beforePrepare.count >= beforePrepare.attachLimit) { truncated = true; break; }
        }
        let ready: File;
        try {
          if (file.type.startsWith('video/')) ready = file;
          else ({ file: ready } = await prepareReferenceImage(file, { maxBytes, preserveAlpha }));
        } catch (error) {
          if (error instanceof ReferenceImageError && error.code === 'too-large') tooLargeCount++;
          else unsupportedCount++;
          continue;
        }
        if (!shouldContinue()) break;
        if (openFrameRoles) {
          if (nextFrameRoleIndex >= openFrameRoles.length) { truncated = true; break; }
        } else {
          const beforeUpload = currentEffectiveCount();
          if (!isFrameReplace && beforeUpload.count >= beforeUpload.attachLimit) { truncated = true; break; }
        }
        attempted++;
        try {
          const asset = await uploadLibraryAsset(ready, {
            submission, ...(ready.type.startsWith('video/') ? { modality: 'video' } : {}),
          });
          summary.uploaded++;
          if (request !== selectionRequest.current || !shouldContinue()) continue;
          if (asset.modality !== (file.type.startsWith('video/') ? 'video' : 'image')) { onError(t('Upload failed.')); continue; }
          const afterUpload = currentEffectiveCount();
          const item = { reference: { assetId: asset.id, versionId: asset.currentVersionId }, name: asset.name, ...(asset.modality === 'video' ? { isVideo: true } : {}) };
          const itemKey = `${asset.id}/${asset.currentVersionId}`;
          const alreadyPresent = afterUpload.liveKeys.has(itemKey) || attachedInBatch.has(itemKey);
          const resolvedRole = openFrameRoles ? openFrameRoles[nextFrameRoleIndex++] : targetRole;
          if (!isFrameReplace && !openFrameRoles && !alreadyPresent) {
            if (afterUpload.count >= afterUpload.attachLimit) { hitLimit = true; continue; }
            attachedInBatch.add(itemKey);
          }
          setDraft(current => ({
            ...current,
            references: mergeDraftReference(current.references, item, resolvedRole, draftContextRef.current.attachLimit),
          }));
        } catch (error) {
          if (error instanceof AssetUploadError && error.outcome === 'rejected') {
            summary.failed++; if (error.reason) summary.reasons.add(error.reason);
            if (error.reason === 'unsupported' || error.reason === 'unreadable') summary.imageFormatHelp = true;
          } else summary.unknown++;
        }
      }
      if (!isCurrent()) return;
      if (summary.uploaded || summary.unknown) refresh();
      if (attempted > 0) {
        toast.showToast(assetUploadMessage(summary), summary.failed || summary.unknown ? 'error' : 'info');
      }
      if (attempted > 0) tracking.reportLibraryImport(entry, attempted, summary.uploaded);
      if (!shouldContinue()) return;
      if (tooLargeCount > 0) onError(t('The reference image is larger than the 30 MiB OpenDesign limit.'));
      if (unsupportedCount > 0) onError(t('OpenDesign does not accept this reference image format.'));
      if (skippedNonImage) onError(t('Choose an image file.'));
      if (truncated || hitLimit) toast.showToast(t('Reference limit reached.'), 'info');
    } finally {
      endUpload(session);
    }
  };
  const openReferencePicker = (targetRole?: AssetReferenceRole) => {
    if (hostedGuest) { openEntitlementModal({ mode: 'guest', hookId: 'studio_generate' }); return; }
    pickerSession.current++;
    if (isVideoStudio) setMobileView('create');
    tracking.reportAssetsClick('asset_create', 'add_reference', { task_mode: mode });
    setPickerRole(targetRole);
    const isFrameSlot = targetRole === 'first_frame' || targetRole === 'last_frame';
    const remainingSlots = studioForm ? Math.max(0, studioAttachableReferences - draft.references.length) : Infinity;
    setPickerMulti(Boolean(!isFrameSlot && studioForm && mode === 'direct' && studioAttachableReferences > 1 && remainingSlots > 1));
    setPicking(true);
  };
  const continueFromVideoLastFrame = async (asset: LibraryAsset, targetVersionId?: string) => {
    if (extendingVideoId) return;
    const targetVersion = assetVersion(asset, targetVersionId) ?? assetVersion(asset);
    if (!targetVersion || asset.modality !== 'video') return;
    const session = uploadSession.current;
    setExtendingVideoId(asset.id);
    try {
      const submission = captureChatSubmission();
      const frameFile = await captureVideoLastFrame(assetMediaUrl(asset.id, targetVersion.id), asset.name);
      if (uploadSession.current !== session) return;
      const uploaded = await uploadLibraryAsset(frameFile, { submission });
      if (uploadSession.current !== session) return;
      refresh();
      const firstFrameItem = {
        reference: { assetId: uploaded.id, versionId: uploaded.currentVersionId, role: 'first_frame' as const },
        name: uploaded.name,
      };
      if (studio?.destination.scene.modality === 'video') {
        if (selected) closePreview();
        setDraft(current => addPrefill(current, { privateEpoch: draftEpoch, modality: 'video', references: [firstFrameItem] }));
        setMobileView('create');
      } else if (studio?.useAsFirstFrame) {
        if (selected) closePreview();
        studio.useAsFirstFrame({ reference: { assetId: uploaded.id, versionId: uploaded.currentVersionId }, name: uploaded.name });
      } else if (onOpenStudio) {
        if (selected) closePreview();
        onOpenStudio(mediaEditorDestination('image-to-video'), asPrefilled({
          modality: 'video',
          privateEpoch: draftEpoch, prompt: targetVersion.prompt ?? '',
          references: [firstFrameItem],
        }));
      } else {
        if (selected) closePreview();
        startDraft(asPrefilled({
          modality: 'video',
          prompt: targetVersion.prompt ?? '',
          references: [firstFrameItem],
        }));
      }
      toast.showToast(t('Last frame loaded as first frame'), 'info');
    } catch (error) {
      if (uploadSession.current === session) onError(error instanceof Error ? error.message : t('Could not extract the video last frame.'));
    } finally {
      if (uploadSession.current === session) setExtendingVideoId(null);
    }
  };

  const attachReference = (item: AssetDraft['references'][number]) => {
    if (draft.references.some(existing => existing.reference.assetId === item.reference.assetId && existing.reference.versionId === item.reference.versionId)) {
      setMobileView('create');
      return;
    }
    const sourceAsset = browser.data?.assets.find(candidate => candidate.id === item.reference.assetId);
    if (sourceAsset) {
      const invalidReason = validateLibraryReference(sourceAsset, item.reference.versionId);
      if (invalidReason) { onError(invalidReason); return; }
    }
    if (draft.references.length >= studioAttachableReferences) {
      onError(t('Reference limit reached.'));
      return;
    }
    setDraft(current => {
      if (current.references.length >= draftContextRef.current.attachLimit) return current;
      if (current.references.some(existing => existing.reference.assetId === item.reference.assetId && existing.reference.versionId === item.reference.versionId)) return current;
      return { ...current, privateEpoch: draftEpoch, references: [...current.references, item] };
    });
    setMobileView('create');
    setDockCollapsedState(false);
  };
  const blankCanvas = (layout === 'canvas' || isImageDockStudio) && browser.data?.total === 0 && !placeholderJobs.length && !browser.query && (mediaGenerations || browser.source === 'all');
  const canCollapseDock = Boolean(!homeMedia && isImageDockStudio && creating && !selected && (communityView || (!guide && !blankCanvas)));
  useEffect(() => {
    if (!canCollapseDock) {
      setDockCollapsed(false);
      lastGalleryScrollTop.current = 0;
      manualExpandScrollTop.current = 0;
    }
  }, [canCollapseDock, draftKeyState, studio?.destination.scene.id]);
  useEffect(() => {
    if (!canCollapseDock) return;
    const targets = [gallery.current, pageRef.current].filter((node): node is HTMLElement => Boolean(node));
    if (!targets.length) return;
    lastGalleryScrollTop.current = Math.max(...targets.map(node => node.scrollTop));
    const onScroll = (event: Event) => {
      const target = event.currentTarget as HTMLElement;
      const top = target.scrollTop;
      const delta = top - lastGalleryScrollTop.current;
      lastGalleryScrollTop.current = top;
      if (top <= 24) {
        setDockCollapsed(false);
        manualExpandScrollTop.current = 0;
        return;
      }
      if (delta < 0) {
        manualExpandScrollTop.current = Math.min(manualExpandScrollTop.current, top);
        return;
      }
      if (delta > 6 && top > 80 && top - manualExpandScrollTop.current > 72) {
        const activeEl = document.activeElement;
        const focusedInDock = Boolean(activeEl && dockShellRef.current?.contains(activeEl));
        const hasOpenOverlay = Boolean(document.querySelector('[role="dialog"], [role="listbox"], .om-media-form-popup'));
        if (!focusedInDock && !hasOpenOverlay && !uploadingRef.current) {
          setDockCollapsed(true);
        }
      }
    };
    for (const node of targets) node.addEventListener('scroll', onScroll, { passive: true });
    return () => { for (const node of targets) node.removeEventListener('scroll', onScroll); };
  }, [canCollapseDock, uploadingRef]);
  const StudioIdeasView = LazyStudioIdeas;
  const AssetComposerView = LazyAssetComposer;
  const AssetDetailWorkspaceView = LazyAssetDetailWorkspace;
  const SoundStudioWorkspaceView = LazySoundStudioWorkspace;
  const AudioStudioLandingView = LazyAudioStudioLanding;
  const AssetsReferencePickerView = LazyAssetsReferencePicker;

  const guideModel = guestGrantSignup ? studioModels?.preferred : studioModels?.selected;
  const studioGuide = studio && <Suspense fallback={null}><StudioIdeasView destination={studio.destination} active={active} onPrompt={applyPrompt}
    featuredExample={isImageDockStudio || isVideoStudio ? undefined : draft.guideExample}
    modelName={(isImageDockStudio || !guide) && guideModel ? modelFamilyLabel(guideModel) : undefined} /></Suspense>;
  const studioEmpty = layout === 'canvas' && !isImageDockStudio ? studioGuide : studio && <p className="om-muted">{t('No assets yet')}</p>;
  const signedOutLibrary = !studio && (account?.state === 'signed-out' || (cloudWeb && (knownCloudGuest || browser.authRequired)));
  const suppressTaskHistory = hostedGuest || browser.authRequired || historyAuthBlocked || (cloudWeb && signedOutLibrary);
  const history = { tasks: suppressTaskHistory ? [] : tasks, selectedKey, loading: !suppressTaskHistory && historyLoading, error: suppressTaskHistory ? undefined : historyError, onRetry: () => { setHistoryAuthBlocked(false); setHistoryLoading(true); setHistoryRetry(value => value + 1); }, onSelect: (task: AssetTask) => { tracking.reportAssetsClick('asset_tasks', 'select_task', { task_mode: task.mode }); void selectTask(task); } };
  const taskMenu = suppressTaskHistory ? null : <AssetTaskMenu {...history} disabled={selectingTask} />;
  const selectedJobInGallery = !selected && showGalleryPlaceholders
    && placeholderJobs.some(job => job.id === taskIds.direct);
  const inDock = (isImageDockStudio || homeMedia) && !selected;
  const composerProps: ComponentProps<typeof AssetComposerComponent> = {
    studio: studioForm, generationStudio: studio, dockCardRef: inDock ? dockCardRef : undefined, composerLayout: inDock ? 'dock' : 'sidebar', dockHeader: inDock ? studio?.dockSceneSwitcher : undefined, dockCollapsed: canCollapseDock && dockCollapsed, canCollapseDock, onDockCollapsedChange: setDockCollapsedState, active, draft, setDraft, promptAppliedToken, agentReferences, setAgentReferences, jobs, showCurrentJob: Boolean(selected) || (!mediaGenerations && !selectedJobInGallery), mode, onMode: next => { if (next !== mode) tracking.reportAssetsClick('asset_create', 'mode_switch', { task_mode: next }); setMode(next); }, taskIds, history, selectingTask,
    onNew: () => {
      if (!studio) { clearGuestStudioAutoSubmit('assets/create'); clearPersistedStudioDraft('assets/create'); }
      startDraft(mode === 'agent' ? draft : { modality: draft.modality, prompt: '', references: [] }, mode);
    }, onChatChanged: chatChanged,
    onChatStarted: id => setTaskIds(current => ({ ...current, agent: id })),
    onHomeRecovery: studio?.homeMediaControls?.onJobs && !studio.homeMediaControls.threadJobs ? batch => {
      updateJobs(mergeAssetJobs(knownJobs.current, batch));
      setSessionJobIds(batch.map(job => job.id));
    } : undefined,
    onCancel: cancelJob, onRetrySave: retrySave, onResume: resumeJob, onRetryJob: retryFailedJob, onView: viewJob, uploadingReferences, onUploadReference: studioForm ? role => {
      if (hostedGuest) return openEntitlementModal({ mode: 'guest', hookId: 'studio_generate' });
      const input = referenceUpload.current;
      if (input) {
        referenceUploadRole.current = role;
        input.multiple = !role && studioAttachableReferences > 1;
        input.click();
      }
    } : undefined, onUploadFiles: studioForm ? (files, source, framesTarget) => { void uploadReferenceFiles(files, source === 'paste' ? 'other' : 'library_drop', undefined, framesTarget); } : undefined, onReference: openReferencePicker, onCreated: (job, batch, submittedDraft = draft, delivery) => {
      if (delivery?.pending) return registerGeneratedJob(job, { batch, submittedDraft, delivery });
      const accepted = (batch ?? [job]).some(item => item.state !== 'failed' && item.state !== 'cancelled');
      const clearHomeMedia = Boolean(homeMedia && accepted);
      const clearedPrompt = ((isImageDockStudio && !submittedDraft.target) || clearHomeMedia) && accepted;
      recordSubmission(
        setDraft,
        clearedPrompt
          ? { ...submittedDraft, prompt: '', ...(clearHomeMedia ? { references: [] } : {}) }
          : submittedDraft,
        job,
      );
      if (!studio) clearPersistedStudioDraft('assets/create');
      registerGeneratedJob(job, { batch, submittedDraft, delivery });
    }, onError, onInfo, onClose: () => {
      if (!studio) { clearGuestStudioAutoSubmit('assets/create'); clearPersistedStudioDraft('assets/create'); }
      selectionRequest.current++; setSelectingTask(false); setCreating(false); setPromptAppliedToken(0);
    } };
  const composer = homeMedia && soundWorkbench && studioForm ? (
    <HomeSoundComposer studio={studioForm} active={active} draft={draft} setDraft={setDraft}
      onCreated={(job, submittedDraft = draft) => {
        const accepted = job.state !== 'failed' && job.state !== 'cancelled';
        recordSubmission(
          setDraft,
          accepted ? { ...submittedDraft, prompt: '', references: [] } : submittedDraft,
          job,
        );
        registerGeneratedJob(job, { submittedDraft });
      }} onError={onError} onPickReference={openReferencePicker}
      onUploadReference={!uploading ? () => {
        if (hostedGuest) return openEntitlementModal({ mode: 'guest', hookId: 'studio_generate' });
        soundReferenceUpload.current?.click();
      } : undefined} />
  ) : <Suspense fallback={null}><AssetComposerView key={taskEpoch} {...composerProps} /></Suspense>;
  const localGuestEntry = signedOutLibrary && !cloudWeb && kind === 'all' && !studioProjectView
    && !browser.query && browser.source === 'all' && !browser.stale && browser.data?.total === 0
    && !leadingPlaceholderTiles && myGames.games?.length === 0;
  const openAccount = useCallback(() => {
    if (chrome?.openAccountSettings) chrome.openAccountSettings();
    else window.location.assign(publicUrl(workspacePageHref(window.location.href, { settings: 'account', assets: false })));
  }, [chrome]);
  const openExplore = useCallback(() => {
    if (chrome?.openHome) chrome.openHome();
    else window.location.assign(publicUrl(workspacePageHref(window.location.href, { explore: true, assets: false })));
  }, [chrome]);
  useAssetsTabSync({ enabled: !studio && active, setStudioProjectView, setKind });
  const [designScenarioFilter, setDesignScenarioFilter] = useState<string | null>(null);
  const selectProjectView = (next: StudioProjectView) => { setStudioProjectView(next); setDesignScenarioFilter(null); if (kind === 'trash') setKind('all'); };
  const [visibilityFilter, setVisibilityFilter] = useState<AssetVisibilityFilter>('all');
  const [viewMode, setViewMode] = useState<AssetLibraryViewMode>('grid');
  const [cardSize, setCardSize] = useState<AssetCardSize>('md');
  const [groupByDate, setGroupByDate] = useState(false);
  const activeWorkspace = account?.activeWorkspace ?? null;
  const activeWorkspaceType = activeWorkspace?.workspaceType
    ?? account?.workspaces?.find(ws => ws.id === activeWorkspace?.id)?.workspaceType;
  const isTeamWorkspace = activeWorkspaceType === 'team';
  const workspaceReadOnly = activeWorkspace?.role === 'viewer';
  const tvWorkspaceId = readValidTvWorkspaceId(activeWorkspace?.externalWorkspaceId ?? activeWorkspace?.id ?? null);
  const currentUserProfile = useMemo(
    () => (account?.user ? { name: account.user.name ?? account.user.email ?? null, avatarUrl: account.user.avatarUrl ?? null } : null),
    [account?.user],
  );
  useEffect(() => {
    setVisibilityFilter('all');
  }, [activeWorkspaceKey, isTeamWorkspace]);
  const canInviteTeammates = shouldShowSoloTeamInvitePrompt(account);
  const [inviteBannerDismissed, setInviteBannerDismissed] = useState(() =>
    isInvitePromptDismissed(TEAM_INVITE_COOLDOWN_KEYS.assetsBanner),
  );
  const showAssetsInviteBanner = !studio && canInviteTeammates && !inviteBannerDismissed;
  useEffect(() => {
    if (!showAssetsInviteBanner) return;
    trackTeamInviteViewed({
      page: 'home',
      scene: 'my_works',
      area: 'banner',
      viewKey: `assets_invite_banner:${activeWorkspaceKey ?? 'none'}`,
    });
  }, [showAssetsInviteBanner, activeWorkspaceKey]);
  const dismissInviteBanner = useCallback(() => {
    trackV2ElementClicked({ page: 'home', scene: 'my_works', area: 'banner', element: 'dismiss', option_value: 'invite_teammates_assets' });
    dismissInvitePrompt(TEAM_INVITE_COOLDOWN_KEYS.assetsBanner, 14);
    setInviteBannerDismissed(true);
  }, []);
  const openInviteTeammates = useCallback(() => {
    const opened = openTeamInvitePage(account, {
      page: 'home',
      scene: 'my_works',
      area: 'banner',
      optionValue: 'invite_teammates_assets',
      source: 'assets_banner',
    });
    if (!opened) {
      openWorkspaceInvite(account?.consoleUrl, activeWorkspace, openAccount, { source: 'assets_banner' });
    }
  }, [account, activeWorkspace, openAccount]);
  const designTrash = useAssetDesignTrash(
    activeWorkspace?.externalWorkspaceId?.trim() || activeWorkspaceKey,
    account?.state === 'signed-in' ? account.appUserId || account.userId || '' : '',
    workspaceReadOnly, activeWorkspaceKey,
  );
  const { design: designCatalog, motion: myMotionProjects, tv: myTvWorkspace } = useStudioProjectCatalogs({
    active: !studio && active && !hostedGuest, cloudWeb, kind, studioProjectView, designTrash, workspaceKey: activeWorkspaceKey, externalWorkspaceId: activeWorkspace?.externalWorkspaceId ?? activeWorkspace?.id ?? null,
  });
  const trashedDesignProjects = useTrashedDesignProjects(!studio && active && !hostedGuest && kind === 'trash', designTrash.key, designTrash.listTrash);
  const trashedMotionProjects = useTrashedMotionProjects(!studio && active && !hostedGuest && kind === 'trash', activeWorkspaceKey);
  const trashProjectActions = useTrashedProjectBatchActions({ designTrash, trashedDesignProjects, trashedMotionProjects, myDesignProjects: designCatalog, myMotionProjects });
  const projectCardManager = useStudioProjectCardManager({
    designTrash, designProjects: designCatalog.projects,
    tvWorkspaceId, isTeamWorkspace, readOnly: workspaceReadOnly, openInSuperAgent: chrome?.openInSuperAgent,
    onInviteTeammates: canInviteTeammates && Boolean(account?.consoleUrl) ? openInviteTeammates : undefined,
    refreshDesign: designCatalog.refresh, refreshMotion: myMotionProjects.refresh,
    refreshGames: myGames.refresh, refreshTv: myTvWorkspace.retry,
    onToast: onInfo, onError,
  });
  const myDesignProjects = { ...designCatalog, projects: projectCardManager.displayDesignProjects };
  const visibleAssets = useMemo(() => (browser.data?.assets ?? []), [browser.data?.assets]);
  const [gameRowColumns, setGameRowColumns] = useState(estimateGameRowColumns);
  const showAllProjectsShelf = !studio && kind === 'all' && browser.source === 'all';
  const {
    trashedProjectCount,
    hasMatchingProjectsInAll,
    activeSearchResultCount,
    hasRenderedProjectCreateAction,
    tabCounts,
    visibleBulkIds,
    unmanageableBulkIds,
  } = useAssetsLibrarySummary({
    studio: Boolean(studio), kind, studioProjectView, designScenarioFilter, visibilityFilter, showAllProjectsShelf, workspaceReadOnly, isTeamWorkspace,
    query: browser.query, source: browser.source, browserTotal: browser.data?.total ?? null, visibleAssets,
    designProjects: myDesignProjects.projects, motionProjects: myMotionProjects.projects,
    games: myGames.games, tvProjects: myTvWorkspace.projects,
    trashedDesignProjects: trashedDesignProjects.projects, trashedMotionProjects: trashedMotionProjects.projects,
    gameStudioEnabled, opentvCloudEnabled, gameRowColumns,
  });
  const libraryActions = useAssetsLibraryActions({
    designTrash, trashedDesignProjects: trashedDesignProjects.projects,
    studio: Boolean(studio), kind, gamesView, designView, motionView, tvView, isTeamWorkspace, workspaceReadOnly, visibleAssets,
    designProjects: myDesignProjects.projects, motionProjects: myMotionProjects.projects, games: myGames.games, tvProjects: myTvWorkspace.projects,
    selectableIds: visibleBulkIds, unmanageableIds: unmanageableBulkIds, trashedProjectCount,
    onRestoreTrashedProject: trashProjectActions.restoreTrashedProjectByKind,
    onDeleteTrashedProjectPermanently: trashProjectActions.deleteTrashedProjectByKind,
    onAfterTrashProjectMutation: trashProjectActions.refreshAfterTrashProjectMutation,
    onRestoreAllProjects: trashProjectActions.restoreAllTrashedProjects,
    onEmptyTrashedProjects: trashProjectActions.emptyTrashedProjects,
    onBulkRemoveProject: projectCardManager.removeProjectByKind, onAfterBulkRemoveProjects: projectCardManager.refreshProjectKinds,
    onContinueFromLastFrame: !workspaceReadOnly ? asset => { void continueFromVideoLastFrame(asset); } : undefined,
    continuingLastFrameAssetId: extendingVideoId,
    selected, selectedAssetRef: selectedAsset, versionId, setSelected, setVersionId, onAssetRoute,
    closePreview, refresh, update, startDraft, openInSuperAgent: chrome?.openInSuperAgent,
    locale, t, showToast: toast.showToast, onError,
  });
  const inProjectTab = !studio && (designView || motionView || (gameStudioEnabled && gamesView) || (opentvCloudEnabled && tvView));
  const renderedMediaAssets = useMemo(
    () => (
      !inProjectTab && kind !== 'trash' && !browser.error && !browser.authRequired && !browser.stale
        ? visibleAssets.filter(asset => !asset.trashedAt)
        : []
    ),
    [inProjectTab, kind, browser.error, browser.authRequired, browser.stale, visibleAssets],
  );
  const hasRenderedCreateAction = useMemo(() => {
    if (studio || workspaceReadOnly || !chrome?.openInSuperAgent || selected || libraryActions.bulkSelecting) return false;
    if (inProjectTab) return hasRenderedProjectCreateAction;
    if (kind === 'trash') return false;
    return renderedMediaAssets.length > 0 || (showAllProjectsShelf && hasRenderedProjectCreateAction);
  }, [studio, workspaceReadOnly, chrome?.openInSuperAgent, selected, libraryActions.bulkSelecting, inProjectTab, hasRenderedProjectCreateAction, kind, renderedMediaAssets, showAllProjectsShelf]);
  const hasRenderedGridLastFrameAction = useMemo(() => {
    if (studio || workspaceReadOnly || selected) return false;
    if (libraryActions.bulkSelecting || inProjectTab || kind === 'trash') return false;
    return renderedMediaAssets.some(asset => asset.modality === 'video');
  }, [studio, workspaceReadOnly, selected, libraryActions.bulkSelecting, inProjectTab, kind, renderedMediaAssets]);
  const reportLastFrameActionViewed = useCallback(() => {
    if (studio || !active || signedOutLibrary || localGuestEntry) return;
    trackV2ElementViewed(
      { page: 'home', scene: 'my_works', area: 'assets_library', element: 'use_as_reference' },
      { studio: 'none', workType: 'none', viewKey: 'assets_library_video_last_frame' },
    );
  }, [studio, active, signedOutLibrary, localGuestEntry]);
  useEffect(() => {
    if (studio || !active || signedOutLibrary || localGuestEntry || !hasRenderedCreateAction) return;
    trackV2ElementViewed(
      { page: 'home', scene: 'my_works', area: 'assets_library', element: 'continue_in_agent' },
      { studio: 'none', workType: 'none', viewKey: 'assets_library_continue_in_agent' },
    );
  }, [studio, active, signedOutLibrary, localGuestEntry, hasRenderedCreateAction]);
  useEffect(() => {
    if (!hasRenderedGridLastFrameAction) return;
    reportLastFrameActionViewed();
  }, [hasRenderedGridLastFrameAction, reportLastFrameActionViewed]);
  const lastReportedSearchKeyRef = useRef<string | null>(null);
  const searchTimingRef = useRef<{ key: string; startedAt: number } | null>(null);
  const trimmedSearchQuery = browser.query.trim();
  const activeSearchKey = trimmedSearchQuery
    ? [
        studioProjectView ?? kind,
        browser.audioKind,
        browser.source,
        browser.sort,
        designScenarioFilter ?? '',
        visibilityFilter,
        trimmedSearchQuery,
        browser.searchSubmitSeq,
      ].join('|')
    : '';
  useEffect(() => {
    if (!trimmedSearchQuery) {
      lastReportedSearchKeyRef.current = null;
      searchTimingRef.current = null;
      return;
    }
    if (searchTimingRef.current?.key !== activeSearchKey) {
      searchTimingRef.current = { key: activeSearchKey, startedAt: Date.now() };
    }
  }, [trimmedSearchQuery, activeSearchKey]);
  const mediaSearchSettled = browser.page === 0
    && Boolean(browser.data)
    && !browser.stale
    && !browser.loading
    && !browser.error
    && !browser.authRequired;
  const designCatalogSettled = myDesignProjects.projects !== null || myDesignProjects.error;
  const motionCatalogSettled = myMotionProjects.projects !== null || myMotionProjects.error;
  const gamesCatalogSettled = !gameStudioEnabled || myGames.games !== null || myGames.error;
  const tvCatalogSettled = !(cloudWeb && opentvCloudEnabled && Boolean(tvWorkspaceId))
    || myTvWorkspace.projects !== null
    || myTvWorkspace.error;
  const activeSearchSettled = !trimmedSearchQuery
    ? false
    : designView
      ? myDesignProjects.projects !== null && !myDesignProjects.error
      : motionView
        ? myMotionProjects.projects !== null && !myMotionProjects.error
        : gameStudioEnabled && gamesView
          ? myGames.games !== null && !myGames.error
          : opentvCloudEnabled && tvView
            ? (!tvWorkspaceId || (myTvWorkspace.projects !== null && !myTvWorkspace.error))
            : mediaSearchSettled && (!showAllProjectsShelf || (designCatalogSettled && motionCatalogSettled && gamesCatalogSettled && tvCatalogSettled));
  useEffect(() => {
    if (studio || !active || signedOutLibrary || localGuestEntry || !trimmedSearchQuery || !activeSearchSettled) return;
    if (lastReportedSearchKeyRef.current === activeSearchKey) return;
    const emitSearch = () => {
      if (lastReportedSearchKeyRef.current === activeSearchKey) return;
      lastReportedSearchKeyRef.current = activeSearchKey;
      const startedAt = searchTimingRef.current?.key === activeSearchKey ? searchTimingRef.current.startedAt : Date.now();
      const filterCategory = designView
        ? 'design'
        : motionView
          ? 'motion'
          : gameStudioEnabled && gamesView
            ? 'game'
            : !inProjectTab && kind === 'all'
              ? 'all'
              : !inProjectTab && kind === 'video'
                ? 'video'
                : 'other';
      try {
        trackV2SearchFinished(
          {
            search_id: newTrackingId(),
            search_scope: 'asset',
            query_text: trimmedSearchQuery,
            result_count: activeSearchResultCount,
            filter_category: filterCategory,
            duration_ms: Math.max(0, Date.now() - startedAt),
          },
          { studio: 'none', workType: 'none' },
        );
      } catch {
        // fail-open: telemetry must not interrupt or discard search results
      }
    };
    if (inProjectTab && !browser.submitted) {
      const timer = setTimeout(emitSearch, 180);
      return () => clearTimeout(timer);
    }
    emitSearch();
  }, [
    studio,
    active,
    signedOutLibrary,
    localGuestEntry,
    trimmedSearchQuery,
    activeSearchSettled,
    activeSearchKey,
    activeSearchResultCount,
    inProjectTab,
    browser.submitted,
    designView,
    motionView,
    gameStudioEnabled,
    gamesView,
    kind,
  ]);
  const totalTrashCount = libraryActions.trashAssets.length + trashedProjectCount;
  const { bulkSelectedIdSet, toggleBulkSelectId, quickToggleSelectId } = libraryActions;
  useReportKeepAliveState(!studio && Boolean(creating || uploading || hasActiveGenerationJob || extendingVideoId || updatingAssets.size > 0 || libraryActions.importUrlBusy || libraryActions.bulkDeleting || libraryActions.bulkActionBusy || libraryActions.deletingBusy || libraryActions.trashingBusy || draft.prompt.trim() || draft.references.length > 0 || agentReferences.length > 0), onKeepAliveStateChange);
  const shelfSelecting = !studio && !workspaceReadOnly && libraryActions.bulkSelecting;
  const shelfSelections = useProjectShelfSelections(shelfSelecting, bulkSelectedIdSet, toggleBulkSelectId, !studio && !workspaceReadOnly ? quickToggleSelectId : undefined);
  const bulkActionBar = <AssetsBulkActionBar kind={kind} workspaceReadOnly={workspaceReadOnly} visibleAssets={visibleAssets} selectableIds={visibleBulkIds} totalTrashCount={totalTrashCount} actions={libraryActions} onExitTrash={() => { setKind('all'); libraryActions.setBulkSelecting(false); libraryActions.setBulkSelectedIds([]); }} />;
  const libraryToolbar = <AssetGalleryToolbar
    browser={browser} hideSearch={!studio}
    tabCounts={!studio ? tabCounts : undefined}
    design={!studio && designView} onDesign={!studio ? () => selectProjectView('design') : undefined}
    designScenarioFilter={!studio ? designScenarioFilter : null} onDesignScenarioFilterChange={!studio ? setDesignScenarioFilter : undefined}
    motion={!studio && motionView} onMotion={!studio ? () => selectProjectView('motion') : undefined}
    games={gameStudioEnabled && gamesView} onGames={gameStudioEnabled ? () => selectProjectView('games') : undefined}
    tv={!studio && tvView} onTv={!studio && opentvCloudEnabled ? () => selectProjectView('tv') : undefined}
    onBrandKits={!studio && onOpenBrandKit ? () => onOpenBrandKit(null) : undefined}
    visibilityFilter={inProjectTab ? visibilityFilter : undefined}
    onVisibilityFilterChange={inProjectTab && isTeamWorkspace ? setVisibilityFilter : undefined}
    viewMode={!studio ? viewMode : undefined} onViewModeChange={!studio ? setViewMode : undefined}
    cardSize={!studio ? cardSize : undefined} onCardSizeChange={!studio ? setCardSize : undefined}
    groupByDate={!studio ? groupByDate : undefined} onGroupByDateChange={!studio ? setGroupByDate : undefined}
    selecting={!studio && kind !== 'trash' && libraryActions.bulkSelecting}
    onToggleSelecting={!studio && kind !== 'trash' && !workspaceReadOnly && visibleBulkIds.length > 0 ? () => {
      libraryActions.setBulkSelecting(prev => { if (prev) libraryActions.setBulkSelectedIds([]); return !prev; });
    } : undefined}
    onKindChange={next => {
      if (next !== kind || studioProjectView) tracking.reportAssetsClick('assets_library', next === 'trash' ? 'trash_view' : 'kind_filter', { asset_kind: next });
      setStudioProjectView(null); setDesignScenarioFilter(null); setKind(next);
    }}
  />;
  const { copySelectedUrl, copySelectedImage, handleQuickStudioAction } = useAssetDetailQuickActions({
    selected,
    version,
    onOpenStudio: onOpenStudio && ((destination, seed) => onOpenStudio(destination, seed && { ...seed, privateEpoch: draftEpoch })),
    validateLibraryReference,
    reportUseAsReference: () => tracking.reportAssetsClick('asset_detail', 'use_as_reference', { modality: 'image' }),
    onToastInfo: onInfo,
    onError,
    t,
  });
  const detailModels = studio?.catalog.catalog?.models;
  const detailAudioKind = selected?.modality === 'audio' && version ? classifyAudioTrackTab(version.model, detailModels, version.source, version.audioKind) : undefined;
  const detailModelLabel = selected?.modality === 'audio' && version ? resolveAudioModelLabel(version.model, detailModels) : undefined;
  const detailVoiceName = detailAudioKind === 'speech' && version ? resolveSavedVoiceName(version.parameters?.voice, version.model, detailModels, true) : undefined;
  const detailDurationLabel = version?.duration && version.duration > 0 ? formatDuration(version.duration) : undefined;
  const editSoundAsset = () => {
    if (!selected || !version || !studio) return;
    tracking.reportAssetsClick('asset_detail', 'edit_version', { modality: selected.modality });
    const classified = classifyAudioTrackTab(version.model, detailModels, version.source, version.audioKind);
    const targetTab = classified === 'upload' ? (studio.soundTab === 'sfx' || studio.soundTab === 'speech' ? studio.soundTab : 'music') : classified;
    const nextDraft = asPrefilled({
      privateEpoch: draftEpoch, modality: 'audio', prompt: version.prompt ?? '', model: version.model, parameters: version.parameters, references: [],
    });
    closePreview();
    if (studio.selectSoundTab) {
      if (targetTab === (studio.soundTab ?? (studio.destination.scene.id === 'speech' ? 'speech' : 'music'))) setDraft(nextDraft);
      studio.selectSoundTab(targetTab, nextDraft, version.model ?? null);
    } else if (studio.reuseInScene) {
      studio.reuseInScene(targetTab === 'speech' ? 'speech' : 'music', nextDraft, version.model ?? null);
    } else {
      setDraft(nextDraft);
    }
    setMobileView('create');
    toast.showToast(t('Prompt and settings loaded'), 'info');
  };
  const selectStudioTab = (nextTab: StudioRouteTab, nextHub: MediaShowcaseHubId | null = nextTab === 'community' ? communityHub : null) => {
    const resolvedHub = nextTab === 'community' ? nextHub : null;
    pendingBannerHubRef.current = null;
    dismissReturn();
    setStudioTab(nextTab);
    setMobileView('library');
    if (nextTab === 'community') {
      setCommunityHub(nextHub);
      void ensureActiveLocaleNamespaces(['model-hub']);
    }
    studio?.onSelectStudioTab?.(nextTab, resolvedHub, true);
    setDockCollapsedState(false);
    gallery.current?.scrollTo({ top: 0 });
  };
  const handleSelectCommunityHub = (nextHub: MediaShowcaseHubId | null) => {
    pendingBannerHubRef.current = null;
    setCommunityHub(nextHub);
    studio?.onSelectStudioTab?.('community', nextHub, true);
    setDockCollapsedState(false);
    gallery.current?.scrollTo({ top: 0 });
  };
  const handleCommunityRemix = (
    item: ShowcaseCaseEntry,
    promptText: string,
    sourceHubId: MediaShowcaseHubId | null,
    aspectLabel: string,
    meta?: ShowcaseRemixMeta,
  ) => {
    if (!studio) return;
    pendingBannerHubRef.current = null;
    const targetDestination = item.destination;
    const targetScene = targetDestination.scene;
    const nextModality = targetScene.modality;
    const isCloudNb3Hub = cloudWeb && sourceHubId === 'nano-banana-3';
    const matchedModelId = sourceHubId ? matchHubModelId(sourceHubId, targetDestination, 0) : undefined;
    const trimmedPrompt = promptText.trim();
    const source = communityDraftSource(sourceHubId, item.id, trimmedPrompt, t(item.prompt).trim(), meta);
    if (sourceHubId) {
      const area = meta?.area === 'detail' ? 'hub_video_detail' : 'hub_videos';
      reportHubClick(sourceHubId, area, 'start_use', {
        signedIn: account?.state === 'signed-in',
        template: item.id,
        remixSource: source.remixSource,
        ...(meta && meta.position > 0 ? { position: meta.position } : {}),
        model: matchedModelId ?? sourceHubId,
        promptEdited: source.promptEdited,
      });
    }
    const sameScene = targetScene.id === studio.destination.scene.id;
    const { nextModelId, nextPreferredModel, clearUnavailablePinnedModel } = resolveCommunityRemixModelSelection({
      isCloudNb3Hub,
      sourceHubId,
      matchedModelId,
      sameScene,
      targetScene,
      studio,
      draft,
    });
    const duration = nextModality === 'video' ? Math.round(item.durationSec ?? 5) : undefined;
    const nextDraft: AssetDraft = {
      modality: nextModality,
      prompt: trimmedPrompt,
      preferredModel: nextPreferredModel,
      model: nextModelId,
      shotPreferences: { aspect: aspectLabel, duration },
      references: [],
      source,
    };
    if (!sameScene && studio.reuseInScene) {
      studio.reuseInScene(targetScene.id, nextDraft, nextModelId ?? null);
      setMobileView('create');
    } else {
      startDraft(nextDraft);
      if (isCloudNb3Hub || (!matchedModelId && clearUnavailablePinnedModel)) {
        if (studio.destination.model) studio.chooseModel(null, true);
      } else if (matchedModelId && (studio.destination.model ?? draft.model) !== matchedModelId) {
        studio.chooseModel(matchedModelId, true);
      }
    }
    setDockCollapsedState(false);
    toast.showToast(t('Prompt and settings loaded'), 'info');
    requestAnimationFrame(() => {
      document.querySelector<HTMLTextAreaElement>('.om-assets-page textarea')?.focus();
    });
  };
  const detailActivityJob = useMemo(
    () => pickDetailActivityJob({ selected, versionId, jobs, directJobId: taskIds.direct, sessionJobIds }),
    [selected, versionId, jobs, taskIds.direct, sessionJobIds],
  );
  const detailActivity = detailActivityJob ? (
    <AssetsDetailActivityPanel job={detailActivityJob} jobs={jobs} pageName={studio ? 'creative_studio' : 'assets'} studioId={studio?.destination.studio.id} onCancel={cancelJob} onView={viewJob} onRetrySave={retrySave} onResume={resumeJob} onRetryJob={retryFailedJob} />
  ) : undefined;
  return <div ref={pageRef} className={homeMedia ? "om-home-media" : "om-assets-page"} style={isImageDockStudio || isVideoStudio ? mediaStudioMaterial.tokens as CSSProperties : undefined} data-community={communityView || undefined} data-scene={studio?.destination.scene.id} data-scene-layout={layout} data-image-dock={inDock && creating ? 'true' : undefined} data-dock-collapsed={canCollapseDock && dockCollapsed ? 'true' : undefined}
    data-studio-tab={studio && (communityView ? 'community' : guide ? 'guide' : 'library')}
    data-create-video-layout={(studio && usesCreateVideoLayout(studio.destination)) || undefined}
    data-video-panels={videoPanels || undefined} data-video-studio={isVideoStudio ? 'true' : undefined} data-creating={creating} data-previewing={Boolean(selected)} data-mobile-view={mobileView}>
    {!homeMedia && targets(id => {
      if (selected) closePreview();
      selectStudioTab('library');
      setMode('direct'); setTaskIds(current => ({ ...current, direct: id }));
    })}
    {homeMedia ? <>
      {composer}
      {jobs.filter(job => sessionJobIds.includes(job.id)).map(job => (
        <AssetGenerationCard key={job.id} job={job} studioId={studio?.destination.studio.id} pageName="creative_studio"
          onCancel={cancelJob} onRetrySave={retrySave} onResume={resumeJob} onRetryJob={retryFailedJob}
          onView={item => {
            const result = item.libraryAssets?.[0];
            if (result) window.open(assetMediaUrl(result.assetId, result.versionId), '_blank', 'noopener');
          }} />
      ))}
    </> : selected ? <Suspense fallback={null}><AssetDetailWorkspaceView asset={selected} versionId={versionId} active={active} uploading={uploading} saving={updatingAssets.has(selected.id)} readOnly={workspaceReadOnly} editor={creating && !workspaceReadOnly ? composer : undefined} activity={!creating ? detailActivity : undefined} taskControls={soundWorkbench ? undefined : taskMenu}
      backLabel={soundWorkbench ? t('Audio') : backLabel}
      modelDisplayName={detailModelLabel}
      voiceName={detailVoiceName}
      durationLabel={detailDurationLabel}
      editLabel={soundWorkbench ? t('Recreate') : undefined}
      navigation={<AssetBrowserContent browser={browser} onOpen={open} compact selectedId={selected.id} />}
      onBack={() => {
        tracking.reportAssetsClick('asset_detail', 'close_detail', { modality: selected.modality });
        if (!soundWorkbench && onBackToSource) onBackToSource();
        else closePreview();
      }} onVersion={id => { if (id !== versionId) tracking.reportAssetsClick('asset_detail', 'switch_version', { modality: selected.modality }); setVersionId(id); onAssetRoute?.(selected.id, id); }} onUpdate={workspaceReadOnly ? undefined : changes => update(selected.id, changes)} onDeleteVersion={workspaceReadOnly ? undefined : libraryActions.handleDeleteAssetVersion} onEdit={workspaceReadOnly ? undefined : (soundWorkbench ? editSoundAsset : edit)}
      onReference={!workspaceReadOnly && selected.modality === 'image' ? () => {
        const invalidReason = validateLibraryReference(selected, versionId, true);
        if (invalidReason) { onError(invalidReason); return; }
        tracking.reportAssetsClick('asset_detail', 'use_as_reference', { modality: 'image' });
        startDraft({ modality: 'image', prompt: '', references: [{ reference: { assetId: selected.id, versionId }, name: selected.name }] });
      } : undefined}
      onFirstFrame={!workspaceReadOnly && studio?.useAsFirstFrame && selected.modality === 'image' && version ? () => {
        const invalidReason = validateLibraryReference(selected, version.id, true);
        if (invalidReason) { onError(invalidReason); return; }
        studio.useAsFirstFrame?.({ reference: { assetId: selected.id, versionId: version.id }, name: selected.name });
      } : undefined}
      onContinueFromLastFrame={!workspaceReadOnly && selected.modality === 'video' && version ? () => {
        if (studio) {
          trackV2ElementClicked(
            {
              page: 'studio',
              scene: 'video',
              area: 'assets_library',
              element: 'use_as_reference',
              option_value: 'video',
            },
            { studio: 'motion', workType: 'motion' },
          );
        } else {
          trackV2ElementClicked({
            page: 'home',
            scene: 'my_works',
            area: 'assets_library',
            element: 'use_as_reference',
            option_value: 'video',
            nav_target: 'studio',
          });
        }
        void continueFromVideoLastFrame(selected, version.id);
      } : undefined}
      continuingLastFrame={extendingVideoId === selected.id}
      onLastFrameActionVisible={!studio && active && !signedOutLibrary && !localGuestEntry ? reportLastFrameActionViewed : undefined}
      onOpenReference={reference => { void openReference(reference); }}
      onUpload={workspaceReadOnly ? undefined : () => { tracking.reportAssetsClick('asset_detail', 'upload', { modality: selected.modality }); replace.current?.click(); }}
      onDownload={() => { tracking.reportAssetsClick('asset_detail', 'download_asset', { modality: selected.modality }); toast.showToast(t('Download started'), 'info'); }}
      onCopyImage={selected.modality === 'image' ? () => { void copySelectedImage(); } : undefined}
      onCopyUrl={() => { void copySelectedUrl(); }}
      onQuickStudioAction={!workspaceReadOnly && selected.modality === 'image' && onOpenStudio ? handleQuickStudioAction : undefined} /></Suspense> : soundWorkbench && studio ? <Suspense fallback={null}><SoundStudioWorkspaceView
        key={taskEpoch}
        active={active}
        readOnly={workspaceReadOnly}
        studio={studio}
        draft={draft}
        setDraft={setDraft}
        browser={browser}
        jobs={jobs}
        observedJobIds={sessionJobIds}
        uploading={uploading}
        updatingAssets={updatingAssets}
        mobileView={mobileView}
        setMobileView={setMobileView}
        onUploadClick={workspaceReadOnly ? undefined : () => { tracking.reportAssetsClick('assets_library', 'upload'); upload.current?.click(); }}
        onPickReference={workspaceReadOnly ? undefined : () => { tracking.reportAssetsClick('asset_create', 'add_reference', { task_mode: 'direct' }); setPickerMulti(false); setPicking(true); }}
        onUploadReference={!workspaceReadOnly && !uploading ? () => soundReferenceUpload.current?.click() : undefined}
        onDropFiles={workspaceReadOnly ? undefined : files => { void importFiles(files, false, 'library_drop'); }}
        onOpenAsset={asset => { tracking.reportAssetsClick('assets_library', 'open_asset', { modality: asset.modality }); open(asset); }}
        onTrashAsset={workspaceReadOnly ? undefined : assetId => update(assetId, { trashed: true })}
        onCancelJob={cancelJob}
        onRetrySave={retrySave}
        onResumeJob={resumeJob}
        onRetryJob={retryFailedSoundJob}
        onViewJob={viewJob}
        onCreated={job => {
          updateJobs(mergeAssetJobs(knownJobs.current, [job])); setTaskIds(current => ({ ...current, direct: job.id }));
          refresh();
        }}
        onError={onError}
        onNotify={message => toast.showToast(message, 'info')}
        onDownload={() => { tracking.reportAssetsClick('assets_library', 'download_asset', { modality: 'audio' }); toast.showToast(t('Download started'), 'info'); }}
      /></Suspense> : <>
    {creating && !isImageDockStudio && <div className="om-assets-view-switch" role="group" aria-label={t('Workspace assets')}><div className="om-choice-tabs">
      <Button variant="plain" className="om-nav-item" aria-pressed={mobileView === 'library'} onClick={() => setMobileView('library')}>{t(hasGuide ? 'Guide & assets' : 'Asset library')}</Button>
      <Button variant="plain" className="om-nav-item" aria-pressed={mobileView === 'create'} onClick={() => setMobileView('create')}>{t('AI Create')}</Button>
    </div></div>}
    <div className="om-assets-library">
    {creating && studio && !isImageDockStudio && <ResizablePane className="om-creator-pane" storageKey="motion-studio-controls-width" initial={studio.setSceneTabsHost ? 312 : isVideoStudio ? 328 : 378} min={isVideoStudio ? 296 : 310} max={isVideoStudio ? 520 : 650} edge="right" label={t('Resize creator')}>
      {isVideoStudio && <span ref={videoPickerAnchor} className="om-video-picker-anchor" aria-hidden="true" />}
      {videoPanels && !mediaHost && <div className="om-video-panel-modes" ref={studio.setSceneTabsHost} />}
      {composer}
    </ResizablePane>}
    <main ref={gallery} className="om-assets-main" hidden={!active} onDragOver={e => { if (!workspaceReadOnly && !mediaGenerations && e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={e => { if (!workspaceReadOnly && !mediaGenerations && e.dataTransfer.files.length) { e.preventDefault(); if (hostedGuest) { openEntitlementModal({ mode: 'guest', hookId: 'assets_empty' }); return; } void importFiles(Array.from(e.dataTransfer.files), false, 'library_drop'); } }}>
      {audioStudio?.openCreate ? <Suspense fallback={null}><AudioStudioLandingView destination={audioStudio.destination} active={active} onPrompt={audioStudio.openCreate} onCreate={() => audioStudio.openCreate?.()} /></Suspense> : (() => {
      const studioHeadingTabs = studio && (hasGuide || hasCommunity) ? (
        <div className="om-choice-tabs" role="group" aria-label={t('Guide & assets')}>
          {hasGuide && <Button variant="plain" className="om-nav-item" aria-pressed={guide} onClick={() => selectStudioTab('guide')}>{t('How it works')}</Button>}
          <Button variant="plain" className="om-nav-item" aria-pressed={!guide && !communityView} onClick={() => selectStudioTab('library')}>{t('Generations')}{activePlaceholderCount > 0 && <Badge count={activePlaceholderCount} size="sm" variant="inverted" className="om-tab-count" role="status" />}</Button>
          {hasCommunity && <Button variant="plain" className="om-nav-item" aria-pressed={communityView} onClick={() => selectStudioTab('community', communityHub)}>{t('Community', undefined, 'home nav')}</Button>}
        </div>
      ) : undefined;
      return <>
      {active && mediaGenerations && !(isVideoStudio && studio?.destination.landing) && mediaHost && studioHeadingTabs ? createPortal(
        <CategoryStrip label="Guide & assets" selection={guide ? 'guide' : communityView ? 'community' : 'library'} plainArrows>
          <div className="om-studio-bar-views">{studioHeadingTabs}</div>
        </CategoryStrip>, mediaHost,
      ) : studio ? <header className={panelViewTabs ? 'om-assets-heading om-studio-bar-views' : 'om-assets-heading'}>{studioHeadingTabs ?? <h2 className="om-subtitle">{t('Generations')}</h2>}{!mediaGenerations && <div className="om-asset-actions">{taskMenu}</div>}</header> : <AssetsLibraryHeader
        kind={kind}
        isTeamWorkspace={isTeamWorkspace}
        activeWorkspaceName={activeWorkspace?.name}
        signedOutLibrary={signedOutLibrary}
        localGuestEntry={localGuestEntry}
        hostedGuest={hostedGuest}
        workspaceReadOnly={workspaceReadOnly}
        uploading={uploading}
        designView={designView}
        motionView={motionView}
        gamesView={gamesView}
        tvView={tvView}
        browser={browser}
        taskControls={taskMenu}
        onOpenTrash={() => setKind('trash')}
        onGuestUpload={() => openEntitlementModal({ mode: 'guest', hookId: 'assets_empty' })}
        onUploadLocal={() => { tracking.reportAssetsClick('assets_library', 'upload'); upload.current?.click(); }}
        onOpenImportUrl={() => { libraryActions.setImportUrlError(null); libraryActions.setImportUrlOpen(true); }}
      />}
      {showAssetsInviteBanner && (
        <AssetsInviteBanner onInvite={openInviteTeammates} onDismiss={dismissInviteBanner} />
      )}

      {returnedJob && !communityView && !guide && (
        <div ref={returnedCard} tabIndex={-1} aria-current="true">
          <AssetGenerationCard job={returnedJob} onCancel={cancelJob} onView={viewJob} onRetrySave={retrySave} onResume={resumeJob} />
          <Button variant="ghost" onClick={dismissReturn}>{t('Close')}</Button>
        </div>
      )}
      {communityView && studio && (studio.destination.scene.modality === 'image' || studio.destination.scene.modality === 'video') ? (
        <Suspense fallback={<div className="om-studio-community-loading"><Skeleton className="om-featured-template-skeleton" /></div>}>
          {(() => {
            const CommunityShowcaseView = studio.destination.scene.modality === 'image'
              ? LazyImageCommunityShowcase
              : LazyVideoCommunityShowcase;
            return (
              <CommunityShowcaseView
                modality={studio.destination.scene.modality}
                selectedHubId={communityHub}
                catalog={studio.catalog.catalog}
                visible={active && (isImageDockStudio || !narrowWorkspace || mobileView === 'library')}
                onSelectHub={handleSelectCommunityHub}
                onRemix={handleCommunityRemix}
                onToast={(message, tone) => toast.showToast(message, tone, 'feedback')}
              />
            );
          })()}
        </Suspense>
      ) : signedOutLibrary && cloudWeb ? <AssetsGuestEmptyState onExplore={openExplore} /> : localGuestEntry ? (
        <section className="om-assets-guest-empty" aria-label={t('Sign in to generate with OpenDesign models')}>
          <div className="om-assets-guest-icon" aria-hidden="true"><RiFolderOpenLine size={28} /></div>
          <h2 className="om-title">{t('Sign in to generate with OpenDesign models')}</h2>
          <p className="om-muted">{t('Upload your own media or create an image, video or audio asset.')}</p>
          <Button variant="plain" className="om-button h-auto" data-primary onClick={openAccount}>
            <RiLoginBoxLine size={16} />{t('Sign in with OpenDesign')}
          </Button>
        </section>
      ) : guide ? studioGuide : studio && (studio.destination.scene.modality === 'image' || studio.destination.scene.modality === 'video') ? (
        <MediaGenerationHistory
          modality={studio.destination.scene.modality}
          browser={generationBrowser(browser, returnedJob)}
          active={active} models={studio.catalog.catalog?.models}
          placeholderJobs={returnedJob ? placeholderJobs.filter(job => job.id !== returnedJob.id) : placeholderJobs}
          hasReturnedJob={Boolean(returnedJob)}
          emptyContent={studioEmpty}
          blankCanvas={blankCanvas}
          alwaysShowHeader={isImageDockStudio}
          onOpenDetail={(asset, id) => { tracking.reportAssetsClick('assets_library', 'open_asset', { modality: asset.modality }); open(asset, id); }}
          onReusePrompt={reusePrompt}
          onUseReference={studio.destination.scene.modality === 'image' ? attachReference : undefined}
          onUseFirstFrame={studio.useAsFirstFrame}
          onContinueFromLastFrame={studio.destination.scene.modality === 'video' ? continueFromVideoLastFrame : undefined}
          extendingAssetId={extendingVideoId}
          onCancelJob={cancelJob}
          onViewJob={viewJob}
          onRetrySave={retrySave}
          onResumeJob={resumeJob}
          onRetryJob={retryFailedJob}
          onDismissJob={dismissJob}
          onDownload={() => { tracking.reportAssetsClick('assets_library', 'download_asset', { modality: studio.destination.scene.modality }); toast.showToast(t('Download started'), 'info'); }}
        />
      ) : !studio && designView ? <section aria-label={t('Design', undefined, 'asset library')}>{libraryToolbar}{bulkActionBar}<div className="om-asset-results"><DesignProjectsGrid data={myDesignProjects} query={browser.query} scenarioFilter={designScenarioFilter} visibilityFilter={visibilityFilter} cardSize={cardSize} isTeamWorkspace={isTeamWorkspace} readOnly={workspaceReadOnly} currentUser={currentUserProfile} actions={projectCardManager.designActions} selection={shelfSelections.design} sort={browser.sort} viewMode={viewMode} active={active} /></div></section>
      : !studio && motionView ? <section aria-label="Motion">{libraryToolbar}{bulkActionBar}<div className="om-asset-results"><MotionProjectsGrid data={myMotionProjects} query={browser.query} visibilityFilter={visibilityFilter} cardSize={cardSize} isTeamWorkspace={isTeamWorkspace} readOnly={workspaceReadOnly} currentUser={currentUserProfile} actions={projectCardManager.motionActions} selection={shelfSelections.motion} sort={browser.sort} viewMode={viewMode} active={active} /></div></section>
      : !studio && gameStudioEnabled && gamesView ? <section aria-label={t('Games')}>{libraryToolbar}{bulkActionBar}<div className="om-asset-results"><GameAssetsGrid data={myGames} query={browser.query} visibilityFilter={visibilityFilter} cardSize={cardSize} isTeamWorkspace={isTeamWorkspace} readOnly={workspaceReadOnly} currentUser={currentUserProfile} actions={projectCardManager.gameActions} selection={shelfSelections.game} sort={browser.sort} viewMode={viewMode} /></div></section>
      : !studio && tvView ? <section aria-label={t('TV', undefined, 'asset library')}>{libraryToolbar}{bulkActionBar}<div className="om-asset-results"><TvAssetsGrid data={myTvWorkspace} query={browser.query} visibilityFilter={visibilityFilter} cardSize={cardSize} isTeamWorkspace={isTeamWorkspace} readOnly={workspaceReadOnly} currentUser={currentUserProfile} actions={projectCardManager.tvActions} selection={shelfSelections.tv} sort={browser.sort} viewMode={viewMode} /></div></section> : <><AssetBrowserContent browser={browser} cardSize={!studio ? cardSize : 'md'} groupByDate={!studio && kind !== 'trash' && groupByDate} isTeamWorkspace={!studio && isTeamWorkspace} currentUserId={account?.userId ?? null} suppressEmptyWhenFiltered={!studio && Boolean(hasMatchingProjectsInAll || (kind === 'trash' && trashedProjectCount > 0))} cardActions={libraryActions.libraryCardActions} selectable={!studio && !workspaceReadOnly && libraryActions.bulkSelecting} selectedIds={libraryActions.bulkSelectedIdSet} onToggleSelect={libraryActions.toggleBulkSelect} onQuickToggleSelect={!studio && !workspaceReadOnly ? libraryActions.quickToggleSelect : undefined} onToggleDaySelect={!studio && !workspaceReadOnly ? libraryActions.toggleBulkSelectIds : undefined} viewMode={!studio ? viewMode : 'grid'} onExitTrash={!studio ? () => { setKind('all'); libraryActions.setBulkSelecting(false); libraryActions.setBulkSelectedIds([]); } : undefined} hoverPreview={active} leadingTiles={leadingPlaceholderTiles} emptyContent={studioEmpty} toolbar={studio ? (blankCanvas ? <></> : undefined) : <>{libraryToolbar}{bulkActionBar}<TrashedDesignProjectsPanel key={designTrash.key} designTrash={designTrash} active={!studio && active && kind === 'trash'} cardSize={cardSize} readOnly={workspaceReadOnly} trashed={trashedDesignProjects} selection={shelfSelections.trashedDesign} onQuickToggleSelect={!workspaceReadOnly ? id => quickToggleSelectId(`trash-design:${id}`) : undefined} onRestored={myDesignProjects.refresh} onToast={message => toast.showToast(message, 'info')} onError={onError} /><TrashedMotionProjectsPanel active={!studio && active && kind === 'trash'} workspaceKey={activeWorkspaceKey} cardSize={cardSize} readOnly={workspaceReadOnly} trashed={trashedMotionProjects} selection={shelfSelections.trashedMotion} onQuickToggleSelect={!workspaceReadOnly ? id => quickToggleSelectId(`trash-motion:${id}`) : undefined} onRestored={myMotionProjects.refresh} onToast={message => toast.showToast(message, 'info')} onError={onError} />{showAllProjectsShelf && <AllStudioProjectsShelf designData={myDesignProjects} motionData={myMotionProjects} tvData={myTvWorkspace} query={browser.query} cardSize={cardSize} isTeamWorkspace={isTeamWorkspace} readOnly={workspaceReadOnly} currentUser={currentUserProfile} designActions={projectCardManager.designActions} motionActions={projectCardManager.motionActions} tvActions={projectCardManager.tvActions} designSelection={shelfSelections.design} motionSelection={shelfSelections.motion} tvSelection={shelfSelections.tv} onViewAllDesign={() => selectProjectView('design')} onViewAllMotion={() => selectProjectView('motion')} onViewAllTv={() => selectProjectView('tv')} extraRow={gameStudioEnabled ? <GameAssetsRow data={myGames} query={browser.query} cardSize={cardSize} isTeamWorkspace={isTeamWorkspace} readOnly={workspaceReadOnly} currentUser={currentUserProfile} actions={projectCardManager.gameActions} selection={shelfSelections.game} onColumnsChange={setGameRowColumns} onViewAll={() => selectProjectView('games')} /> : null} />}</>} onOpen={asset => { tracking.reportAssetsClick('assets_library', 'open_asset', { modality: asset.modality }); open(asset); }} onOpenGame={studio ? undefined : game => openGameStudio(game.id)} onCreate={studio || workspaceReadOnly ? undefined : modality => { tracking.reportAssetsClick('assets_library', 'create_asset', { modality }); startDraft({ modality, prompt: '', references: [] }); }} /></>}
      <AssetsLibraryDialogs workspaceReadOnly={workspaceReadOnly} totalTrashCount={totalTrashCount} actions={libraryActions} />
      {!studio && !workspaceReadOnly && projectCardManager.dialogs}
      </>;
      })()}
    </main>
    {creating && isImageDockStudio && <div ref={dockShellRef} className="om-image-dock-shell" data-collapsed={canCollapseDock && dockCollapsed ? 'true' : undefined}>{composer}</div>}
    {creating && !studio && <ResizablePane className="om-creator-pane" storageKey="motion-assets-creator-width" initial={460} min={340} max={800} edge="left" label={t('Resize creator')}>{composer}</ResizablePane>}
    </div>
    </>}
    <input ref={upload} type="file" multiple accept={studio ? studio.destination.scene.modality + '/*' : 'image/*,video/*,audio/*'} hidden onChange={e => { void importFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
    <input ref={referenceUpload} data-reference-upload="true" type="file" multiple={studioAttachableReferences > 1} accept={referenceAccept} hidden onChange={event => {
      const picked = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = '';
      void uploadReferenceFiles(picked, 'library_button', referenceUploadRole.current);
      referenceUploadRole.current = undefined;
    }} />
    <input ref={soundReferenceUpload} type="file" accept="audio/*,video/*" hidden onChange={event => {
      const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
      if (!file) return;
      void importFiles([file], false, 'library_button', asset => {
        if (asset.modality !== 'audio' && asset.modality !== 'video') {
          onError(t('Choose an audio or video asset.'));
          return;
        }
        const item = { reference: { assetId: asset.id, versionId: asset.currentVersionId }, name: asset.name };
        setDraft(current => {
          const filtered = current.references.filter(r => r.reference.assetId !== item.reference.assetId);
          if (filtered.length >= draftContextRef.current.attachLimit) {
            onError(t('Reference limit reached.'));
            return current;
          }
          return { ...current, references: [...filtered, item] };
        });
      });
    }} />
    <input ref={replace} type="file" accept={`${selected?.modality ?? 'image'}/*`} hidden onChange={e => { void importFiles(Array.from(e.target.files ?? []), true); e.target.value = ''; }} />
    {active && picking && <Suspense fallback={null}><AssetsReferencePickerView pickerRole={pickerRole} pickerMulti={pickerMulti} studioForm={Boolean(studioForm)} studioAttachableReferences={studioAttachableReferences} isVideoStudio={isVideoStudio} isImageDockStudio={isImageDockStudio} creating={creating} soundWorkbench={soundWorkbench} mode={mode} videoPickerAnchor={videoPickerAnchor} dockCardRef={dockCardRef} attachedReferenceVersionKeys={attachedReferenceVersionKeys} uploadingReferences={uploading} revision={revision} draft={draft} setDraft={setDraft} agentReferences={agentReferences} setAgentReferences={setAgentReferences} draftContextRef={draftContextRef} pickerSessionRef={pickerSession} mountedRef={mountedRef} enforceOpenDesignLimits={enforceOpenDesignLimits} validateLibraryReference={validateLibraryReference} mergeDraftReference={mergeDraftReference} uploadReferenceFiles={uploadReferenceFiles} onClose={() => { setPicking(false); setPickerRole(undefined); }} onError={onError} onInfo={message => toast.showToast(message, 'info')} /></Suspense>}
    <StudioToastViewport {...toast} />
  </div>;
}
