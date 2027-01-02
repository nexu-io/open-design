import '../../../packages/design-system/studio/mcp.css';
import './assets.css';
import { CategoryStrip } from './CategoryStrip';
import { MediaTabsHost } from './MediaTabsHost';
import './sceneDiscovery.css';
import { StudioComingSoon } from './StudioComingSoon';
import { studioComingSoon } from './creativeStudios';
import { Button } from 'open-design-ui/button';
import { createPortal } from 'react-dom';
import type { TechniqueStudio } from '../../../shared/studio-catalog';
import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { WorkspaceResourceActions } from './WorkspaceResourceActions';
import { BackToExploreButton } from './BackToExploreButton';
import { AssetsPage } from './AssetsPage';
import { findCinemaTemplate, type CinemaTemplate } from './cinemaTemplates';
import type { BatchDelivery } from './useGuestStudioSignIn';
import type { AssetDraft } from './AssetComposer';
import { useMediaCatalog } from './useMediaCatalog';
import { guestMediaCatalog } from './guestMediaCatalog';
import { useOptionalWorkspaceChrome } from './WorkspaceChromeContext';
import { destinationTarget, reportCreativeClick } from './exploreTracking';
import { isFeatureScene, mediaEditorDestination, mediaLabels, scenesForStudio, studioIconTone, studioDestination, studioDraftKey, supportsScene, usesCreateVideoLayout, type StudioDestination, type StudioScene } from './creativeStudios';
import { DesignSceneTabs, type DesignTabId } from '../design/scenes/DesignSceneTabs';
import { SoundSceneTabs } from './SoundSceneTabs';
import { findSoundTab, isSfxModel, type SoundLiveTabId, type SoundTabId } from './soundTabs';
import { getPrivateStorageEpoch } from './swrCache';
import { clearGuestStudioAutoSubmit, readPersistedStudioDrafts, savePersistedStudioDraft } from './authRecoveryStore';
import { applyStudioUrlPrefill, clearStudioUrlPrefillParams, readStudioUrlPrefill } from './studioUrlPrefill';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import type { MediaShowcaseHubId } from './mediaHubTargets';
import type { StudioRouteTab } from './workspacePageRouting';

export type StudioMediaCatalog = Omit<ReturnType<typeof useMediaCatalog>, 'settled'> & {
  settled?: boolean;
};

export type StudioCreation = {
  guestPreview?: boolean;
  destination: StudioDestination;
  catalog: StudioMediaCatalog;
  initialDraft?: AssetDraft;
  draftKey?: string;
  initialTab?: StudioRouteTab | null;
  communityHub?: MediaShowcaseHubId | null;
  /** Incremented only when arriving from an Explore model banner card click, signaling a one-shot composer model sync. */
  communityHubArrival?: number;
  onSelectStudioTab?: (tab: StudioRouteTab | null, hub?: MediaShowcaseHubId | null, replace?: boolean) => void;
  soundTab?: SoundTabId;
  selectSoundTab?: (tabId: SoundTabId, nextDraft?: AssetDraft, model?: string | null) => void;
  remember: (draft: AssetDraft, options?: { persist?: boolean }) => void;
  useAsFirstFrame?: (reference: AssetDraft['references'][number]) => void;
  reuseInScene?: (sceneId: StudioScene['id'], draft: AssetDraft, model?: string | null) => void;
  chooseModel: (model: string | null, replace?: boolean) => void;
  /** Opens the scene's generation page, optionally with a prompt already filled in. */
  openCreate?: (prompt?: string, tab?: SoundLiveTabId, modelId?: string) => void;
  /** Scene switcher rendered directly above the floating dock in Image Studio. */
  dockSceneSwitcher?: ReactNode;
  homeMediaControls?: {
    scrollRef: RefObject<HTMLDivElement | null>; mode: ReactNode; feature: ReactNode;
    threadJobs?: ReadonlyMap<string, import('../../../shared/gateway').GenerationJob>;
    mergeThreadJobs?: (jobs: import('../../../shared/gateway').GenerationJob[]) => void;
    onJobs?: (jobs: import('../../../shared/gateway').GenerationJob[], submittedDraft?: AssetDraft, delivery?: BatchDelivery) => void;
  };
  setSceneTabsHost?: (element: HTMLDivElement | null) => void;
};

export function CreativeWorkspace({ destination, soundTab, studioTab, communityHub, communityHubArrival, onSelectStudioTab, skill, visit, onNavigate, onOpenStudio, breadcrumb, onBackToExplore, onExplore, onCollection, onOpenBrandKit, onSelectDesignScene, hasProject, active, drafts, cinemaTemplate: explicitCinemaTemplate, cinemaTemplateId }: {
  cinemaTemplate?: CinemaTemplate;
  cinemaTemplateId?: string | null;
  studioTab?: StudioRouteTab | null;
  communityHub?: MediaShowcaseHubId | null;
  communityHubArrival?: number;
  onSelectStudioTab?: (tab: StudioRouteTab | null, hub?: MediaShowcaseHubId | null, replace?: boolean) => void;
  onOpenBrandKit?: () => void;
  onSelectDesignScene?: (scene: DesignTabId) => void;
  soundTab?: SoundTabId | null;
  onOpenStudio: (next: StudioDestination) => void; breadcrumb?: ReactNode; onBackToExplore?: () => void;
  skill: string | null; onCollection: (studio: TechniqueStudio, replace?: boolean) => void; onExplore: () => void; drafts: RefObject<Map<string, AssetDraft>>; destination: StudioDestination | null; active: boolean; visit: number; onNavigate: (next: StudioDestination, nextSoundTab?: SoundTabId | null, replace?: boolean) => void; hasProject: boolean;
}) {
  const { t, locale } = useI18n();
  const mediaHost = useContext(MediaTabsHost);
  const soundEffectsEnabled = useCloudFeatureEnabled('soundEffects');
  const landingTabsRef = useRef<HTMLElement>(null);
  const [sceneTabsHost, setSceneTabsHost] = useState<HTMLDivElement | null>(null);
  const [urlPrefillEpoch, setUrlPrefillEpoch] = useState(0);
  const mountedDraftKeyRef = useRef<string | null>(null);
  const comingSoon = studioComingSoon(destination?.studio);
  const guestPreview = Boolean(useOptionalWorkspaceChrome()?.guestMode);
  const liveCatalog = useMediaCatalog(active && Boolean(destination) && !comingSoon && !guestPreview,
    destination?.studio.id === 'design' || destination?.studio.id === 'cinema');
  const catalog: StudioMediaCatalog = guestPreview
    ? { ...liveCatalog, failed: false, settled: true, catalog: guestMediaCatalog }
    : liveCatalog;
  const landingSceneId = destination?.landing ? destination.scene.id : null;
  useEffect(() => {
    if (!landingSceneId) return;
    const activeTab = landingTabsRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    activeTab?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [landingSceneId]);
  const cinemaTemplate = explicitCinemaTemplate ?? findCinemaTemplate(cinemaTemplateId ?? undefined);
  const isSoundStudio = destination?.studio.id === 'sound';
  const effectiveSoundTab: SoundTabId | null | undefined = !soundEffectsEnabled && soundTab === 'sfx' ? null : soundTab;
  const activeSoundTab: SoundTabId | undefined = destination && isSoundStudio
    ? (destination.landing ? (destination.scene.id === 'speech' ? 'speech' : 'music') : (effectiveSoundTab ?? (destination.scene.id === 'speech' ? 'speech' : 'music')))
    : undefined;
  const draftKey = destination
    ? (activeSoundTab ? `sound/${activeSoundTab}` : studioDraftKey(destination, skill) + (cinemaTemplate ? '/' + cinemaTemplate.id : ''))
    : '';
  const persistedDraft = draftKey && !drafts.current.has(draftKey)
    ? readPersistedStudioDrafts<AssetDraft>()[draftKey]
    : undefined;
  const storedDraft = draftKey ? (drafts.current.get(draftKey) ?? persistedDraft) : undefined;
  const urlPrefill = active && destination && !destination.home && typeof window !== 'undefined'
    ? readStudioUrlPrefill(new URLSearchParams(window.location.search), destination.scene.modality)
    : null;
  // Revoke the previous intent before the composer's passive sign-in effect can run.
  useLayoutEffect(() => {
    if (active && draftKey && (urlPrefill || new URLSearchParams(window.location.search).has('remix'))) {
      clearGuestStudioAutoSubmit(draftKey);
    }
  });
  const baseInitialDraft: AssetDraft | undefined = storedDraft
    ? (cinemaTemplate && !storedDraft.preferredModel
      ? { ...storedDraft, preferredModel: cinemaTemplate.model.id }
      : storedDraft)
    : (cinemaTemplate && {
      modality: 'video',
      prompt: (locale === 'zh-CN' ? cinemaTemplate.zh : cinemaTemplate.en).prompt,
      preferredModel: cinemaTemplate.model.id,
      shotPreferences: { aspect: cinemaTemplate.aspect, duration: cinemaTemplate.duration },
      references: [],
    });
  const initialDraft: AssetDraft | undefined = urlPrefill && destination
    ? applyStudioUrlPrefill(destination.scene.modality, baseInitialDraft, urlPrefill, destination.model)
    : baseInitialDraft;
  const prefillDraftRef = useRef<{ key: string; draft: AssetDraft } | null>(null);
  prefillDraftRef.current = urlPrefill && initialDraft && draftKey ? { key: draftKey, draft: initialDraft } : null;
  useEffect(() => {
    if (!active || !destination || destination.home) return;
    const pending = prefillDraftRef.current;
    if (pending && clearStudioUrlPrefillParams()) {
      drafts.current.set(pending.key, pending.draft);
      savePersistedStudioDraft(pending.key, pending.draft);
      if (mountedDraftKeyRef.current === pending.key) {
        setUrlPrefillEpoch(value => value + 1);
      }
    }
    mountedDraftKeyRef.current = draftKey || null;
  }, [active, destination, draftKey, visit, drafts]);
  if (!destination) return null;
  const { scene, studio } = destination;
  if (comingSoon && studio.surface === 'techniques') return <div className="om-assets-host om-creative-workspace"><StudioComingSoon studio={studio} onExploreSkills={() => onCollection(studio, true)} /></div>;
  const firstFrameScene = studio.scenes.find(id => id === 'image-to-video');
  const useAsFirstFrame = scene.modality === 'image' ? (reference: AssetDraft['references'][number]) => {
    const next = destination.landing || !firstFrameScene ? mediaEditorDestination('image-to-video') : studioDestination(studio, firstFrameScene);
    const key = studioDraftKey(next, skill);
    const previous = drafts.current.get(key);
    const firstFrameRef: AssetDraft['references'][number] = {
      ...reference,
      reference: { ...reference.reference, role: 'first_frame' },
    };
    drafts.current.set(key, { ...previous, privateEpoch: getPrivateStorageEpoch(), modality: 'video', prompt: previous?.prompt ?? '', references: [firstFrameRef] });
    onOpenStudio(next);
  } : undefined;
  const reuseInScene = (sceneId: StudioScene['id'], nextDraft: AssetDraft, model: string | null = null) => {
    const next = destination.landing || destination.mediaTab ? mediaEditorDestination(sceneId, model) : studioDestination(studio, sceneId, model);
    drafts.current.set(studioDraftKey(next, skill), nextDraft);
    onNavigate(next);
  };
  const pinned = catalog.catalog?.models.find(model => model.id === destination.model);
  const openCreate = destination.home ? (prompt?: string, targetTab: SoundLiveTabId = scene.id === 'speech' ? 'speech' : 'music', modelId?: string) => {
    const resolvedTab: SoundLiveTabId = !soundEffectsEnabled && targetTab === 'sfx' ? 'music' : targetTab;
    const next = mediaEditorDestination(findSoundTab(resolvedTab)!.backingScene, prompt === undefined ? destination.model : null);
    if (prompt !== undefined) {
      const key = `sound/${resolvedTab}`;
      const previous = drafts.current.get(key) ?? readPersistedStudioDrafts<AssetDraft>()[key];
      const draft: AssetDraft = {
        ...previous,
        modality: 'audio',
        prompt,
        references: previous?.references ?? [],
        ...(modelId && resolvedTab === targetTab ? { preferredModel: modelId, model: undefined, parameters: undefined, chosenParameterKeys: undefined } : {}),
      };
      drafts.current.set(key, draft);
      savePersistedStudioDraft(key, draft);
    }
    onNavigate(next, resolvedTab === 'sfx' ? resolvedTab : null);
  } : undefined;
  const selectSoundTab = isSoundStudio ? (tabId: SoundTabId, nextDraft?: AssetDraft, model?: string | null) => {
    const resolvedTab: SoundTabId = !soundEffectsEnabled && tabId === 'sfx' ? 'music' : tabId;
    const tabDef = findSoundTab(resolvedTab);
    if (!tabDef) return;
    if (nextDraft) drafts.current.set(`sound/${resolvedTab}`, nextDraft);
    const targetScene = scenesForStudio(studio).find(item => item.id === tabDef.backingScene) ?? scene;
    const keepPinned = model !== undefined
      ? model
      : pinned && supportsScene(pinned, targetScene) && (resolvedTab === 'sfx' ? isSfxModel(pinned) : resolvedTab === 'music' ? !isSfxModel(pinned) : true)
        ? pinned.id
        : null;
    const next: StudioDestination = { studio, scene: targetScene, model: keepPinned, ...(destination.mediaTab ? { mediaTab: true as const } : {}) };
    reportCreativeClick('creative_studio', 'studio_bar', 'scene_tab', destinationTarget(next));
    onNavigate(next, resolvedTab === 'music' || resolvedTab === 'speech' ? null : resolvedTab);
  } : undefined;
  const showSoundBar = isSoundStudio && !destination.landing && !destination.home;
  const isImageStudio = studio.id === 'design' && scene.modality === 'image';
  const showImageBar = isImageStudio && destination.landing;
  const isVideoStudio = studio.id === 'cinema' && scene.modality === 'video';
  const showVideoBar = isVideoStudio && destination.landing;
  const useCreateVideoPanels = destination.landing && usesCreateVideoLayout(destination);
  const panelTabsHost = useCreateVideoPanels ? sceneTabsHost : null;
  const showMediaBar = showImageBar || showVideoBar;
  const hideHeading = showSoundBar || isImageStudio || showVideoBar;
  // Unify Create video & Image to video in the Video Studio top bar while preserving /create/image-to-video deep links.
  const barScenes = scenesForStudio(studio).filter(item => !(isVideoStudio && item.id === 'image-to-video'));
  const isBarSceneActive = (item: StudioScene) =>
    item.id === scene.id || (isVideoStudio && item.id === 'text-to-video' && scene.id === 'image-to-video');
  const heading = destination.landing ? scene.label : destination.mediaTab ? mediaLabels[scene.modality] : studio.title;
  const imageDockTabs = isImageStudio ? (
    <CategoryStrip label="Scenes" selection={scene.id} plainArrows>
      <nav ref={landingTabsRef} className="om-dock-scene-tabs" aria-label={t('Scenes')}>
        {scenesForStudio(studio).map(item => (
          <Button
            variant="plain"
            className="om-nav-item om-dock-scene-tab"
            key={item.id}
            aria-current={item.id === scene.id ? 'page' : undefined}
            onClick={() => {
              if (item.id === scene.id) return;
              const next = destination.landing
                ? mediaEditorDestination(item, !isFeatureScene(item) && pinned && supportsScene(pinned, item) ? pinned.id : null)
                : { studio, scene: item, model: pinned && supportsScene(pinned, item) ? pinned.id : null };
              reportCreativeClick('creative_studio', 'studio_bar', 'scene_tab', destinationTarget(next));
              onNavigate(next);
            }}
          >
            <RemixIcon name={item.icon} size={14} />
            <span>{t(item.label)}</span>
          </Button>
        ))}
        {!destination.landing && onSelectDesignScene && <DesignSceneTabs activeTab={null} onSelectDesignScene={onSelectDesignScene} />}
      </nav>
    </CategoryStrip>
  ) : undefined;
  const landingSceneTabs = destination.landing && !isImageStudio ? (
    <nav ref={landingTabsRef} className="om-asset-tabs" aria-label={t('Scenes')}>{barScenes.map(item => <Button variant="plain" className={showImageBar ? 'om-nav-item om-image-scene-tab' : showVideoBar ? 'om-nav-item om-video-scene-tab' : 'om-nav-item'} key={item.id}
        aria-current={isBarSceneActive(item) ? 'page' : undefined} onClick={() => {
        if (isBarSceneActive(item)) return;
        // Feature scenes open without a pin so their defaults apply, as in the Image and Video menus.
        const next = mediaEditorDestination(item, !isFeatureScene(item) && pinned && supportsScene(pinned, item) ? pinned.id : null);
        reportCreativeClick('creative_studio', 'studio_bar', 'scene_tab', destinationTarget(next));
        onNavigate(next);
      }}>
        {showMediaBar && !useCreateVideoPanels && <RemixIcon name={item.icon} size={14} />}
        {t(item.label)}
      </Button>)}</nav>
  ) : null;
  const sceneTabs = showVideoBar ? (
    <CategoryStrip label="Scenes" selection={scene.id} plainArrows>{landingSceneTabs}</CategoryStrip>
  ) : landingSceneTabs;
  const soundTabs = showSoundBar && activeSoundTab && selectSoundTab ? (
    <CategoryStrip label="Scenes" selection={activeSoundTab} plainArrows>
      <nav className="om-asset-tabs om-sound-studio-tabs" aria-label={t('Scenes')}>
        <SoundSceneTabs activeTab={activeSoundTab} capabilities={catalog.catalog?.capabilities} onSelectTab={tabId => selectSoundTab(tabId)} />
      </nav>
    </CategoryStrip>
  ) : null;
  const headerTabs = active && mediaHost && (showVideoBar ? sceneTabs : soundTabs);
  const renderedTabs = headerTabs && mediaHost
    ? createPortal(<div className="om-studio-bar">{headerTabs}</div>, mediaHost)
    : panelTabsHost ? createPortal(sceneTabs, panelTabsHost) : sceneTabs ?? soundTabs;
  const videoBackToExplore = showVideoBar && !destination.workspaceRail ? onBackToExplore : undefined;
  const showTopStudioBar = (!isImageStudio && !panelTabsHost) || Boolean(onBackToExplore || onOpenBrandKit);
  return <div className="om-assets-host om-creative-workspace">
    {!destination.home && <>
    {!headerTabs && breadcrumb}
    <header className="om-studio-bar" data-sound-bar={showSoundBar || undefined} data-image-bar={showImageBar || undefined} data-video-bar={showVideoBar || undefined} data-image-dock-bar={isImageStudio || undefined} data-empty={!showTopStudioBar || (!!headerTabs && !onOpenBrandKit && !videoBackToExplore) || undefined}>
      {!showSoundBar && !showVideoBar && onBackToExplore && <BackToExploreButton onClick={onBackToExplore} />}
      <h1 className={hideHeading ? 'sr-only' : 'om-subtitle'}>
        {!hideHeading && <span className="om-studio-heading-icon" data-tone={destination.landing ? scene.modality : studioIconTone(studio)}><RemixIcon name={destination.landing ? scene.icon : studio.icon} size={18} /></span>}
        {t(heading)}
      </h1>
      {isImageStudio ? null : destination.landing || soundTabs ? renderedTabs : <nav className="om-asset-tabs" aria-label={t('Scenes')}>{barScenes.map(item => <Button variant="plain" className="om-nav-item" key={item.id}
        aria-current={isBarSceneActive(item) ? 'page' : undefined} onClick={() => {
        if (isBarSceneActive(item)) return;
        const next = { studio, scene: item, model: pinned && supportsScene(pinned, item) ? pinned.id : null };
        reportCreativeClick('creative_studio', 'studio_bar', 'scene_tab', destinationTarget(next));
        onNavigate(next);
      }}>{t(item.label)}</Button>)}{studio.id === 'design' && onSelectDesignScene && <DesignSceneTabs activeTab={null} onSelectDesignScene={onSelectDesignScene} />}</nav>}
      {videoBackToExplore && <BackToExploreButton onClick={videoBackToExplore} />}
      {onOpenBrandKit && <div className="om-control-row om-studio-library-link"><WorkspaceResourceActions onBrandKit={onOpenBrandKit} /></div>}
    </header>
    </>}
    <div key={`${studio.id}:${scene.modality}`} className="om-creative-workspace-body om-route-surface">
    <AssetsPage key={(isSoundStudio ? `sound/${visit}${destination.home ? ':home' : ''}` : `${studio.id}:${scene.modality}:${skill ?? ''}:${cinemaTemplate?.id ?? ''}:${visit}`) + (urlPrefillEpoch ? `:prefill-${urlPrefillEpoch}` : '')} active={active} hasProject={hasProject} studio={{ destination, catalog, guestPreview, draftKey, initialTab: studioTab, communityHub, communityHubArrival, onSelectStudioTab, soundTab: activeSoundTab, selectSoundTab, useAsFirstFrame, reuseInScene, initialDraft, dockSceneSwitcher: imageDockTabs, setSceneTabsHost: useCreateVideoPanels ? setSceneTabsHost : undefined,
      remember: draft => {
        drafts.current.set(draftKey, draft);
        savePersistedStudioDraft(draftKey, draft);
      }, chooseModel: (model, replace) => onNavigate({ ...destination, model }, activeSoundTab === 'music' || activeSoundTab === 'speech' ? null : activeSoundTab, replace), openCreate }} />
    </div>
  </div>;
}
