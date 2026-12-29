import { aspectRatioLabel } from './showcaseAspectRatio';
import { nanoBananaHubNotice } from './nanoBananaHubNotice';
import '../../../packages/design-system/studio/discovery.css';
import './sceneDiscovery.css';
import { createPortal } from 'react-dom';
import { useDialogBehavior } from '../components/ui/useDialogBehavior';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { isDesktopApp, openBillingAndRefreshOnFocus } from '../utils/platformHost';
import { useCloudFeatureEnabled, useExternalAgentSetupAvailable } from '../utils/cloudFeatures';
import { GitHubLink } from './GitHubLink';
import { useI18n } from '../i18n/I18n';
import { Skeleton } from '../components/ui/Skeleton';
import { ModelAvatar } from './settingsPrimitives';
import { useMediaCatalog } from './useMediaCatalog';
import { useAccountSummary } from './AccountSettings';
import { yearEndFields } from './yearEndTracking';
import { mediaLabels, sceneDestination, type StudioDestination } from './creativeStudios';
import { hasOpenDesignPreviewForHub, selectModelForHub } from './creationModels';
import type { GameCard } from '../../../shared/game-contract';
import { isModelRunnableOnProvider } from '../../../shared/gateway';
import { isOpenDesignProvider } from './imageMenuModels';
import type { AssetDraft } from './AssetComposer';
import { FableModelHubView } from './FableModelHubView';
import { NanoBananaModelHubView } from './NanoBananaModelHubView';
import type { FableAgentSelectionMatch } from './model-hubs/fableCollection';
import { findModelHub, type HubShowcaseCase } from './modelHubs';
import { communityDraftSource } from './seedanceTracking';
import { HubVideoWall } from './HubVideoWall';
import { reportHubCardImpression, reportHubClick, reportHubPageView, reportHubPromoPillViewV2 } from './exploreTracking';
import { openPlansDialogWith, routeUpgradeClick } from './upgradeRouting';
import { campaignPricingUrl, newCampaignEntryId, pricingLinkTargetProps, useBlackFridayActive } from './campaignAttribution';
import { hasEntitlementModalListeners, openEntitlementModal, useCloudWebMode } from './entitlementModalBus';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import { isUltraPlanTier } from './yearEndFlagships';
import { newTrackingId } from './pageTracking';
import { send, slugField } from './reporting';
import { setPendingAttribution, useCheckoutReturnRefresh } from './entitlementAttribution';
import { useTemplateImpressions } from './useTemplateImpressions';
import { BackToExploreButton } from './BackToExploreButton';
import { X_VIDEO_ESCAPE_EVENT, isXVideoUrl, xVideoDocument } from './xVideoEmbed';
import { RiAccountCircleLine, RiArrowLeftSLine, RiArrowRightLine, RiArrowRightSLine, RiArrowRightUpLine, RiCheckboxCircleFill, RiCloseLine, RiFileCopyLine, RiImageLine, RiMovieLine, RiPlugLine, RiRouteLine, RiSearchLine, RiSparklingLine } from 'open-design-ui/icons';

// Session-scoped showcase card impression deduplication keyed by `<hubId>:<selectedTag>`.
// Persisting across remounts prevents bouncing between ModelHub and Studio from re-reporting the same fold.
const seenShowcaseImpressions = new Map<string, Set<string>>();
/** Test hook: clear page-session showcase card impression deduplication between renders. */
export function resetModelHubCaseImpressions() {
  seenShowcaseImpressions.clear();
}

function columnsForWidth(width: number): number {
  return width >= 1180 ? 4 : width >= 820 ? 3 : width >= 520 ? 2 : 1;
}

function useMasonryColumns(containerRef: React.RefObject<HTMLElement | null>) {
  const [count, setCount] = useState(() => columnsForWidth(typeof window !== 'undefined' ? window.innerWidth : 1280));
  useEffect(() => {
    const sync = () => {
      const width = containerRef.current?.clientWidth || window.innerWidth;
      const next = columnsForWidth(width);
      setCount(prev => (prev === next ? prev : next));
    };
    sync();
    const el = containerRef.current;
    const ro = el && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    if (el) ro?.observe(el);
    window.addEventListener('resize', sync);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [containerRef]);
  return count;
}

function packMasonryColumns(items: HubShowcaseCase[], columnCount: number): HubShowcaseCase[][] {
  const columns: HubShowcaseCase[][] = Array.from({ length: columnCount }, () => []);
  const heights = new Array<number>(columnCount).fill(0);
  for (const item of items) {
    const target = heights.indexOf(Math.min(...heights));
    columns[target].push(item);
    heights[target] += 1 / Math.max(0.5, item.aspectRatio || 16 / 9) + 0.06;
  }
  return columns;
}

function ShowcaseHoverVideo({ src, poster }: { src: string; poster: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  useEffect(() => {
    const video = ref.current;
    if (!video || failed || isXVideoUrl(src)) return;
    void video.play().catch(() => { /* Static poster stays visible if autoplay is blocked. */ });
    return () => {
      video.pause();
    };
  }, [src, failed]);
  if (isXVideoUrl(src)) {
    return (
      <iframe
        className="om-hub-showcase-video"
        srcDoc={xVideoDocument(src, poster, false, true)}
        sandbox="allow-scripts"
        allow="autoplay"
        tabIndex={-1}
        aria-hidden="true"
        title=""
      />
    );
  }
  if (failed) return null;
  return (
    <video
      ref={ref}
      className="om-hub-showcase-video"
      src={src}
      poster={poster}
      muted
      loop
      playsInline
      autoPlay
      preload="metadata"
      aria-hidden="true"
      onError={() => setFailed(true)}
    />
  );
}

/** Aggregates one model family: what it is, what to make with it, and whether this installation can use it. */
export function ModelHub({ id, backLabel, onExplore, onProvider, onOpenMcp, onModel, onUse, onScene, onSettings, onStartScenario, onPlayGame, onBuildGame, onRemixGame, hasProject = false }: {
  id: string; backLabel?: string; onOpenMcp?: () => void; hasProject?: boolean; onExplore: () => void; onProvider: (provider: string) => void; onModel: (id: string) => void;
  onUse: () => void; onScene?: (destination: StudioDestination, seed?: string | AssetDraft) => void; onSettings: (section: 'account' | 'subscription') => void; onStartScenario?: () => void;
  onPlayGame?: (game: GameCard) => void; onBuildGame?: (preferredSelection?: FableAgentSelectionMatch | null) => void; onRemixGame?: (game: GameCard) => void;
}) {
  const { t, locale } = useI18n();
  const cloudWeb = useCloudWebMode();
  const providersEnabled = useCloudFeatureEnabled('modelProviders');
  const bfActive = useBlackFridayActive();
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const [query, setQuery] = useState('');
  const [mcpConnected, setMcpConnected] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);
  const [hoveredCaseId, setHoveredCaseId] = useState<string | null>(null);
  const [failedVideoUrls, setFailedVideoUrls] = useState<ReadonlySet<string>>(() => new Set());
  const [reducedMotion, setReducedMotion] = useState(() => (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ));
  const [lightboxPrompt, setLightboxPrompt] = useState('');
  const toast = useToast();
  const pageRef = useRef<HTMLElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const lightboxIframeRef = useRef<HTMLIFrameElement>(null);
  const [iframeDismissToken] = useState(newCampaignEntryId);
  useDialogBehavior({ open: Boolean(activeCaseId), containerRef: dialogRef, onClose: () => setActiveCaseId(null) });
  useEffect(() => {
    if (!activeCaseId) return;
    const onMessage = (event: MessageEvent) => {
      if (
        event.source === lightboxIframeRef.current?.contentWindow
        && event.data?.type === X_VIDEO_ESCAPE_EVENT
        && event.data?.token === iframeDismissToken
      ) {
        setActiveCaseId(null);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeCaseId, iframeDismissToken]);
  const showcaseRef = useRef<HTMLElement>(null);
  const masonryCount = useMasonryColumns(showcaseRef);
  const tabsRef = useRef<HTMLDivElement>(null);
  const [tabIndicator, setTabIndicator] = useState<{ left: number; top: number; width: number; ready: boolean }>({ left: 0, top: 0, width: 0, ready: false });
  const search = useRef<HTMLInputElement>(null);
  const searchShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  const hub = findModelHub(id);
  const { catalog, failed, retry } = useMediaCatalog(Boolean(hub && hub.kind !== 'game'));
  const account = useAccountSummary();
  const signedIn = account.account?.state === 'signed-in';
  const refreshAccount = account.refresh;
  useEffect(() => {
    if (cloudWeb && id === 'nano-banana-3' && signedIn) void refreshAccount(true, true);
  }, [cloudWeb, id, signedIn, refreshAccount]);
  const externalAgentSetup = useExternalAgentSetupAvailable();
  const activeWorkspaceId = account.account?.activeWorkspace?.id;
  useEffect(() => {
    if (!externalAgentSetup || !signedIn) {
      setMcpConnected(false);
      return;
    }
    const controller = new AbortController();
    void fetch('/motion-api/connections', { credentials: 'same-origin', signal: controller.signal })
      .then(res => (res.ok ? res.json() : null))
      .then((data: { connections?: Array<{ workspaceId?: string; activeTokenCount?: number }> } | null) => {
        if (controller.signal.aborted) return;
        const connected = Boolean(
          Array.isArray(data?.connections) &&
            data.connections.some(
              item =>
                (!activeWorkspaceId || !item?.workspaceId || item.workspaceId === activeWorkspaceId) &&
                typeof item?.activeTokenCount === 'number' &&
                item.activeTokenCount > 0,
            ),
        );
        setMcpConnected(connected);
      })
      .catch(() => {
        if (!controller.signal.aborted) setMcpConnected(false);
      });
    return () => { controller.abort(); };
  }, [signedIn, activeWorkspaceId, externalAgentSetup]);
  const isUltra = signedIn && !account.account?.billingUnavailable && isUltraPlanTier(account.account?.plan);
  const viewed = useRef<string | null>(null);
  const accountKnown = account.account !== null || account.error;
  useEffect(() => {
    setSelectedTag('all');
    setActiveCaseId(null);
    setHoveredCaseId(null);
    setFailedVideoUrls(new Set());
  }, [id]);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const pref = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(pref.matches);
    pref.addEventListener('change', onChange);
    return () => pref.removeEventListener('change', onChange);
  }, []);
  useEffect(() => {
    if (!activeCaseId || !hub?.cases) return;
    const found = hub.cases.find(item => item.id === activeCaseId);
    if (found) {
      setLightboxPrompt(t(found.prompt));
    }
  }, [activeCaseId, hub, t]);
  useEffect(() => {
    if (!activeCaseId || !hub?.cases) return;
    const pool = hub.cases.filter(item => selectedTag === 'all' || item.tag === selectedTag);
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'TEXTAREA' || tag === 'INPUT') return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const idx = pool.findIndex(item => item.id === activeCaseId);
        if (idx === -1 || pool.length <= 1) return;
        event.preventDefault();
        const nextIdx = (idx + (event.key === 'ArrowRight' ? 1 : -1) + pool.length) % pool.length;
        setActiveCaseId(pool[nextIdx].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeCaseId, hub, selectedTag]);
  useLayoutEffect(() => {
    const sync = () => {
      const container = tabsRef.current;
      if (!container) return;
      const active = container.querySelector<HTMLButtonElement>('[data-active="true"]');
      if (!active) return;
      setTabIndicator(prev => ({
        left: active.offsetLeft,
        top: active.offsetTop + active.offsetHeight,
        width: active.offsetWidth,
        ready: prev.width > 0 || prev.ready,
      }));
    };
    sync();
    const raf = requestAnimationFrame(() => {
      setTabIndicator(prev => (prev.width > 0 ? { ...prev, ready: true } : prev));
    });
    const container = tabsRef.current;
    const ro = container && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null;
    if (container) ro?.observe(container);
    window.addEventListener('resize', sync);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', sync);
    };
  }, [selectedTag, id, locale]);
  const isShowcaseHub = Boolean(hub && (hub.kind === 'showcase' || (hub.cases && hub.cases.length > 0 && hub.videos.length === 0)));
  const promoBadgeText = hub?.promoBadge ? t(hub.promoBadge) : undefined;
  const markBfPillCheckoutReturn = useCheckoutReturnRefresh('model_hub', 'model_hub_bf_pill');
  const markPlansCheckoutReturn = useCheckoutReturnRefresh('model_hub', 'model_hub_upgrade');
  const bfPillReportedRef = useRef<string | null>(null);
  const bfPillImpressionEntryRef = useRef<{ hubId: string; entryId: string } | null>(null);
  const isTeamNonOwner = resolveWorkspaceBillingNotice(account.account).isTeamNonOwner;
  const showBfPill = Boolean(hub && bfActive && !isUltra && !isTeamNonOwner && ((isShowcaseHub && promoBadgeText) || hub.kind === 'game'));
  useEffect(() => {
    if (!hub || !showBfPill) { bfPillImpressionEntryRef.current = null; return; }
    if (bfPillImpressionEntryRef.current?.hubId !== hub.id) {
      bfPillImpressionEntryRef.current = { hubId: hub.id, entryId };
    }
  }, [hub, showBfPill, entryId]);
  useEffect(() => {
    if (!hub || viewed.current === hub.id || !accountKnown) return;
    viewed.current = hub.id;
    reportHubPageView(hub.id, hasProject, signedIn);
  }, [hub, accountKnown, signedIn, hasProject]);
  useEffect(() => {
    if (!hub || !showBfPill) { bfPillReportedRef.current = null; return; }
    if (!accountKnown || bfPillReportedRef.current === hub.id) return;
    bfPillReportedRef.current = hub.id;
    const impressionEntryId = bfPillImpressionEntryRef.current?.hubId === hub.id
      ? bfPillImpressionEntryRef.current.entryId
      : entryId;
    send('surface_view', {
      page_name: 'model_hub',
      area: 'hub_header',
      element: 'banner',
      hook_id: 'model_hub_bf_pill',
      ...yearEndFields('ye_07', { account: account.account, campaign: true }),
      entry_id: impressionEntryId,
      ...slugField('hub_id', hub.id),
      signed_in: signedIn,
    });
    reportHubPromoPillViewV2(hub.id, impressionEntryId);
  }, [hub, showBfPill, accountKnown, entryId, signedIn]);
  const normalizedQuery = query.trim().toLowerCase();
  const filteredCases: HubShowcaseCase[] = (hub?.cases ?? []).filter(item => {
    if (isShowcaseHub && selectedTag !== 'all' && item.tag !== selectedTag) return false;
    if (!normalizedQuery) return true;
    return [item.title, t(item.title), item.tag, t(item.tag), item.prompt, t(item.prompt)]
      .some(field => field.toLowerCase().includes(normalizedQuery));
  });
  const impressionResultKey = `${hub?.id ?? ''}:${selectedTag}`;
  const impressionCatalogKey = `${impressionResultKey}:${masonryCount}:${filteredCases.map(item => item.id).join(',')}`;
  useTemplateImpressions(
    pageRef,
    impressionCatalogKey,
    isShowcaseHub && filteredCases.length > 0 && !activeCaseId && accountKnown,
    impressionResultKey,
    templateId => {
      if (!hub || activeCaseId || !accountKnown) return false;
      let seen = seenShowcaseImpressions.get(impressionResultKey);
      if (seen?.has(templateId)) return true;
      const index = filteredCases.findIndex(entry => entry.id === templateId);
      if (index < 0) return false;
      if (!seen) {
        seen = new Set();
        seenShowcaseImpressions.set(impressionResultKey, seen);
      }
      seen.add(templateId);
      reportHubCardImpression(hub.id, templateId, index + 1, signedIn, selectedTag);
      return true;
    },
    'data-template-id',
  );
  if (!hub) return <main className="om-explore"><div className="om-discovery-page">
    <div><BackToExploreButton onClick={onExplore} /></div>
    <section><h1 className="om-title">{t('Page unavailable')}</h1><p className="om-muted">{id}</p></section>
  </div></main>;
  if (hub.kind === 'game') {
    return (
      <FableModelHubView
        hub={hub}
        signedIn={signedIn}
        bfEntryId={entryId}
        onRotateBfEntryId={() => setEntryId(newCampaignEntryId())}
        backLabel={backLabel}
        onExplore={onExplore}
        onProvider={onProvider}
        onSettings={onSettings}
        onUse={onUse}
        onPlayGame={onPlayGame}
        onBuildGame={onBuildGame}
        onRemixGame={onRemixGame}
      />
    );
  }
  const providers = catalog?.status.providers ?? [];
  const served = (catalog?.models ?? [])
    .filter(model => hub.modelPattern.test(model.id) || hub.modelPattern.test(model.modelId) || hub.modelPattern.test(model.label))
    .sort((a, b) => {
      const aOpen = Number(isOpenDesignProvider(a.provider));
      const bOpen = Number(isOpenDesignProvider(b.provider));
      if (bOpen !== aOpen) return bOpen - aOpen;
      const aAvail = Number(isModelRunnableOnProvider(a, providers));
      const bAvail = Number(isModelRunnableOnProvider(b, providers));
      return bAvail - aAvail;
    });
  const companions = catalog?.models.filter(model => !served.includes(model) && (hub.companionPattern.test(model.id) || hub.companionPattern.test(model.modelId))) ?? [];
  const provider = catalog?.status.providers.find(item => item.id === hub.provider);
  const gateway = catalog?.status.providers.find(item => item.id === 'opendesign') ?? catalog?.status.providers[0];
  const matchHubModel = (scene?: StudioDestination['scene']) =>
    selectModelForHub(hub.id, catalog?.models ?? [], scene, catalog?.status.providers);
  const primaryMatchedModel = matchHubModel(hub.primaryDestination?.scene);
  const track = (area: Parameters<typeof reportHubClick>[1], element: Parameters<typeof reportHubClick>[2], fields: Parameters<typeof reportHubClick>[3] = {}) =>
    reportHubClick(hub.id, area, element, { signedIn, ...fields });

  const openDestination = (destination: StudioDestination, seed?: string | AssetDraft) => {
    const matched = matchHubModel(destination.scene);
    // Resolve NB3 against the signed-in catalog after navigation, not a guest/old-plan preview.
    const nb3Hub = cloudWeb && hub.id === 'nano-banana-3';
    const resolved = sceneDestination(destination.scene, destination, nb3Hub ? null : matched?.id ?? null);
    const keepHubHint = nb3Hub || (!matched && ((!catalog && !failed) || hasOpenDesignPreviewForHub(hub.id, catalog, destination.scene)));
    const nextSeed = seed ?? (keepHubHint ? {
      modality: destination.scene.modality, prompt: '', preferredModel: `hub:${hub.id}`, references: [], source: { hubId: hub.id },
    } satisfies AssetDraft : !matched && catalog ? {
      modality: destination.scene.modality, prompt: '', references: [], source: { hubId: hub.id },
    } satisfies AssetDraft : undefined);
    if (onScene) onScene(resolved, nextSeed);
    else onUse();
  };

  const launchShowcaseRemix = (
    item: HubShowcaseCase, area: 'hub_videos' | 'hub_video_detail', position: number, promptOverride?: string,
  ) => {
    const defaultPrompt = t(item.prompt).trim();
    const prompt = (promptOverride ?? defaultPrompt).trim();
    const source = communityDraftSource(hub.id, item.id, prompt, defaultPrompt, {
      area: area === 'hub_video_detail' ? 'detail' : 'card', position, promptEdited: prompt !== defaultPrompt,
    });
    const modality = item.destination.scene.modality;
    const matched = matchHubModel(item.destination.scene);
    const keepHubHint = (cloudWeb && hub.id === 'nano-banana-3')
      || (!matched && ((!catalog && !failed) || hasOpenDesignPreviewForHub(hub.id, catalog, item.destination.scene)));
    const draft: AssetDraft = {
      modality,
      prompt,
      preferredModel: keepHubHint ? `hub:${hub.id}` : matched?.id,
      shotPreferences: { aspect: aspectRatioLabel(item.aspectRatio), duration: modality === 'video' ? Math.round(item.durationSec ?? 5) : undefined },
      guideExample: {
        title: t(item.title),
        prompt,
        poster: item.poster,
        clip: modality === 'video' ? item.videoHd || item.video : undefined,
        posterAspect: item.aspectRatio,
      },
      references: [],
      source,
    };
    setActiveCaseId(null);
    track(area, 'start_use', {
      template: item.id,
      ...(position >= 1 ? { position } : {}),
      model: matched?.id ?? primaryMatchedModel?.id ?? hub.id,
      promptEdited: source.promptEdited,
      remixSource: source.remixSource,
    });
    openDestination(item.destination, draft);
  };

  const openShowcaseDetail = (item: HubShowcaseCase, position: number) => {
    track('hub_videos', 'open_detail', {
      template: item.id,
      ...(position >= 1 ? { position } : {}),
      filter: selectedTag,
    });
    setActiveCaseId(item.id);
  };

  const selectShowcaseCategory = (nextTag: string) => {
    if (nextTag === selectedTag) return;
    track('hub_videos', 'category_select', { filter: nextTag });
    setSelectedTag(nextTag);
  };

  const eyebrowText = t(hub.eyebrow);
  const notice = cloudWeb && hub.id === 'nano-banana-3' ? nanoBananaHubNotice(account, catalog, locale, t) : undefined;
  const summaryText = t(hub.summary);

  if (hub.kind === 'nano-banana-3') {
    const nb3PreferredModel = cloudWeb ? `hub:${hub.id}` : primaryMatchedModel?.id;
    return (
      <NanoBananaModelHubView
        hub={hub}
        preferredModelId={nb3PreferredModel}
        pinDestinationModel={!cloudWeb}
        cloudNotice={notice ? { summary: summaryText, gift: notice.gift } : undefined}
        onLaunchDraft={(destination, draft) => {
          track('hub_hero', 'open_in_studio', { model: primaryMatchedModel?.id ?? hub.id });
          if (onScene) onScene(destination, draft);
          else onUse();
        }}
      />
    );
  }
  const primaryCtaText = hub.primaryCta ? t(hub.primaryCta) : t('Open in {studio}', { studio: t('Motion Studio') });
  const pricingHref = campaignPricingUrl(locale, 'opengame_model_hub_bf_pill', entryId);
  const claimBfOffer = (event: MouseEvent<HTMLAnchorElement>) => {
    if (isTeamNonOwner) { event.preventDefault(); return; }
    const clickedId = entryId;
    if (bfPillImpressionEntryRef.current?.hubId !== hub.id) {
      bfPillImpressionEntryRef.current = { hubId: hub.id, entryId: clickedId };
    }
    markBfPillCheckoutReturn(clickedId);
    event.currentTarget.href = campaignPricingUrl(locale, 'opengame_model_hub_bf_pill', clickedId, {
      persistAuthContext: true,
    });
    routeUpgradeClick(event, 'opengame_model_hub_bf_pill', clickedId, { report: destination => track('hub_header', 'claim_offer', {
      hookId: 'model_hub_bf_pill',
      entryId: clickedId,
      yearEnd: yearEndFields('ye_07', { account: account.account, campaign: true }),
      destination,
    }) });
    window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
  };
  // Signed in, "View plans" opens the console plans dialog directly; before, it went to Settings › Subscription first.
  const viewPlans = () => {
    const entryId = newTrackingId();
    if (!signedIn) {
      setPendingAttribution('sign_in', 'model_hub_signin', entryId);
      track('hub_availability', 'sign_in', { hookId: 'model_hub_signin', entryId });
      onSettings('account');
      return;
    }
    if (isTeamNonOwner) return;
    markPlansCheckoutReturn(entryId);
    void openPlansDialogWith({ hookId: 'model_hub_upgrade', entryId, studioId: 'model_hub', modality: 'all', billing: 'plan' }).then(
      () => track('hub_availability', 'view_plans', { hookId: 'model_hub_upgrade', entryId, destination: 'amr_plans' }),
      () => {
        // The local service could not open it: fall back to Settings › Subscription, as before (no plans destination).
        track('hub_availability', 'view_plans', { hookId: 'model_hub_upgrade', entryId });
        setPendingAttribution('subscription', 'model_hub_upgrade', entryId);
        onSettings('subscription');
      },
    );
  };

  const showcaseTags = Array.from(new Map(
    (hub.cases ?? []).map(item => [item.tag, t(item.tag)])
  ).entries());

  const caseIndexById = new Map(filteredCases.map((item, idx) => [item.id, idx]));
  const masonryColumns = packMasonryColumns(filteredCases, Math.min(masonryCount, Math.max(1, filteredCases.length)));

  const claimPromo = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (isTeamNonOwner) { event.preventDefault(); return; }
    const clickedEntryId = entryId;
    markBfPillCheckoutReturn(clickedEntryId);
    track('hub_header', 'claim_offer', {
      yearEnd: yearEndFields('ye_07', { account: account.account, campaign: true }),
      hookId: 'model_hub_bf_pill',
      entryId: clickedEntryId,
      interactionMethod: event.detail === 0 ? 'keyboard' : 'pointer',
    });
    const targetUrl = campaignPricingUrl(locale, 'opengame_model_hub_bf_pill', clickedEntryId, {
      persistAuthContext: true,
    });
    event.currentTarget.href = targetUrl;
    window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
    if (isDesktopApp() && (event.button === 0 || event.button === 1)) {
      event.preventDefault();
      void openBillingAndRefreshOnFocus(targetUrl, undefined, { dispatchAccountChanged: false });
    }
  };

  if (isShowcaseHub) {
    return (
      <main ref={pageRef} className="om-explore om-model-hub-page">
        <div className="om-discovery-page om-model-hub om-model-hub-showcase" data-hub={hub.id}>
          <header className="om-hub-editorial-header">
            <div className="om-hub-editorial-main">
              <div className="om-hub-editorial-title-block">
                <div className="om-hub-editorial-heading-row">
                  <h1>{hub.latestModel}</h1>
                  {bfActive && !isUltra && !isTeamNonOwner && promoBadgeText && (
                    <a
                      className="om-hub-promo-pill"
                      href={pricingHref}
                      {...pricingLinkTargetProps()}
                      onAuxClick={event => { if (event.button === 1) (cloudWeb ? claimPromo : claimBfOffer)(event); }}
                      onClick={cloudWeb ? claimPromo : claimBfOffer}
                    >
                      {promoBadgeText}
                    </a>
                  )}
                </div>
                <p>{summaryText}</p>
              </div>

              <div className="om-hub-editorial-controls">
                {showcaseTags.length > 1 && (
                  <div ref={tabsRef} className="om-hub-editorial-tabs" role="tablist" aria-label={t('Showcase categories')}>
                    <Button
                      type="button"
                      variant="plain"
                      role="tab"
                      aria-selected={selectedTag === 'all'}
                      className="om-hub-editorial-tab"
                      data-active={selectedTag === 'all' ? 'true' : undefined}
                      onClick={() => selectShowcaseCategory('all')}
                    >
                      {t('All')}
                    </Button>
                    {showcaseTags.map(([tagKey, tagLabel]) => (
                      <Button
                        key={tagKey}
                        type="button"
                        variant="plain"
                        role="tab"
                        aria-selected={selectedTag === tagKey}
                        className="om-hub-editorial-tab"
                        data-active={selectedTag === tagKey ? 'true' : undefined}
                        onClick={() => selectShowcaseCategory(tagKey)}
                      >
                        {tagLabel}
                      </Button>
                    ))}
                    <span
                      className="om-hub-editorial-indicator"
                      aria-hidden="true"
                      data-ready={tabIndicator.ready ? 'true' : undefined}
                      style={{
                        width: `${tabIndicator.width}px`,
                        transform: `translate3d(${tabIndicator.left}px, ${tabIndicator.top}px, 0)`,
                        opacity: tabIndicator.width > 0 ? 1 : 0,
                      }}
                    />
                  </div>
                )}

                {hub.primaryDestination && (
                  <>
                    {showcaseTags.length > 1 && <span className="om-hub-editorial-divider" aria-hidden="true" />}
                    <Button
                      type="button"
                      variant="plain"
                      className="om-hub-editorial-cta"
                      onClick={() => {
                        track('hub_hero', 'open_in_studio');
                        openDestination(hub.primaryDestination!);
                      }}
                    >
                      <span>{primaryCtaText}</span>
                    </Button>
                  </>
                )}
              </div>
            </div>
          </header>

          <section ref={showcaseRef} className="om-hub-showcase" aria-label={hub.latestModel}>
            {filteredCases.length > 0 ? (
              <div key={`${hub.id}-${selectedTag}`} className="om-hub-masonry">
                {masonryColumns.map((column, colIndex) => (
                  <div
                    key={colIndex}
                    className="om-hub-masonry-col"
                    style={{ animationDelay: `${colIndex * 28}ms` }}
                  >
                    {column.map((item, rowIndex) => {
                      const itemTitle = t(item.title);
                      const itemIndex = caseIndexById.get(item.id);
                      const itemPosition = itemIndex === undefined ? 0 : itemIndex + 1;
                      const isVideo = item.destination.scene.modality === 'video';
                      const eagerPoster = rowIndex < 2;
                      const kindLabel = t(isVideo ? 'Video template' : 'Image template');
                      const playingHoverVideo = Boolean(
                        isVideo && item.video && hoveredCaseId === item.id && !activeCaseId && !reducedMotion,
                      );
                      return (
                        <div
                          key={item.id}
                          className="om-hub-showcase-card"
                          data-template-id={item.id}
                          data-playing={playingHoverVideo ? 'true' : undefined}
                          onMouseEnter={() => setHoveredCaseId(item.id)}
                          onMouseLeave={() => setHoveredCaseId(prev => (prev === item.id ? null : prev))}
                          onFocus={() => setHoveredCaseId(item.id)}
                          onBlur={event => {
                            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                              setHoveredCaseId(prev => (prev === item.id ? null : prev));
                            }
                          }}
                        >
                          <div className="om-hub-showcase-media" style={{ aspectRatio: String(item.aspectRatio) }}>
                            <Button
                              type="button"
                              variant="plain"
                              className="om-hub-showcase-open"
                              aria-label={itemTitle}
                              onClick={() => openShowcaseDetail(item, itemPosition)}
                            >
                              <img src={item.poster} alt="" loading={eagerPoster ? 'eager' : 'lazy'} referrerPolicy="no-referrer" />
                              <span
                                className="om-hub-showcase-kind"
                                data-kind={isVideo ? 'video' : 'image'}
                                title={kindLabel}
                              >
                                {isVideo ? <RiMovieLine size={11} /> : <RiImageLine size={11} />}
                              </span>
                            </Button>
                            {playingHoverVideo && item.video && (
                              <div className="om-hub-showcase-preview" aria-hidden="true">
                                <ShowcaseHoverVideo src={item.video} poster={item.poster} />
                              </div>
                            )}
                            <div className="om-hub-showcase-overlay">
                              <strong className="om-hub-showcase-title" title={itemTitle} aria-hidden="true">{itemTitle}</strong>
                              <Button
                                type="button"
                                variant="plain"
                                className="om-hub-showcase-cta"
                                onClick={() => launchShowcaseRemix(item, 'hub_videos', itemPosition)}
                              >
                                <span>{t('Remix this')}</span>
                                <RiArrowRightUpLine size={13} />
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            ) : (
              <div className="om-hub-showcase-empty">
                {hub.primaryDestination?.scene.modality === 'video' ? <RiMovieLine size={24} /> : <RiImageLine size={24} />}
                <strong>{t('Templates coming soon')}</strong>
                <p>{t('Curated {model} templates will appear here soon. You can start creating in the studio right now.', { model: hub.latestModel })}</p>
                {hub.primaryDestination && (
                  <Button
                    type="button"
                    variant="plain"
                    className="om-hub-editorial-cta"
                    onClick={() => {
                      track('hub_hero', 'open_in_studio');
                      openDestination(hub.primaryDestination!);
                    }}
                  >
                    <span>{primaryCtaText}</span>
                  </Button>
                )}
              </div>
            )}
          </section>
        </div>

        {activeCaseId && (() => {
          const currentIndex = filteredCases.findIndex(entry => entry.id === activeCaseId);
          const activeCase = currentIndex >= 0 ? filteredCases[currentIndex] : hub.cases?.find(entry => entry.id === activeCaseId);
          if (!activeCase) return null;
          const activeTitle = t(activeCase.title);
          const activeAspect = aspectRatioLabel(activeCase.aspectRatio);
          const isVideoCase = activeCase.destination.scene.modality === 'video';
          const videoCandidates = [activeCase.videoHd, activeCase.video]
            .filter((url, idx, list): url is string => Boolean(url) && list.indexOf(url) === idx);
          const activeVideoUrl = videoCandidates.find(url => !failedVideoUrls.has(url)) ?? null;
          const canCycle = filteredCases.length > 1 && currentIndex >= 0;
          const stepCase = (delta: number) => {
            if (!canCycle) return;
            const nextIdx = (currentIndex + delta + filteredCases.length) % filteredCases.length;
            setActiveCaseId(filteredCases[nextIdx].id);
          };
          const handleCopyPrompt = async () => {
            const text = lightboxPrompt.trim();
            if (!text) return;
            try {
              await navigator.clipboard.writeText(text);
              track('hub_video_detail', 'copy_prompt', { template: activeCase.id, copyStatus: 'clipboard_written' });
              toast.showToast(t('Copied'), 'info', 'feedback');
            } catch {
              track('hub_video_detail', 'copy_prompt', { template: activeCase.id, copyStatus: 'failed' });
              toast.showToast(t('Could not copy. Select and copy the text manually.'), 'error', 'feedback');
            }
          };
          return createPortal(
            <div ref={dialogRef} tabIndex={-1}
              className="om-hub-lightbox-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label={activeTitle}
              onClick={event => {
                if (event.target === event.currentTarget) setActiveCaseId(null);
              }}
            >
              <div
                className="om-hub-lightbox-shell"
                onClick={event => {
                  if (event.target === event.currentTarget) setActiveCaseId(null);
                }}
              >
                {canCycle && (
                  <Button
                    type="button"
                    variant="plain"
                    className="om-hub-lightbox-nav"
                    aria-label={t('Previous showcase')}
                    onClick={() => stepCase(-1)}
                  >
                    <RiArrowLeftSLine size={22} />
                  </Button>
                )}

                <div className="om-hub-lightbox">
                  <img
                    className="om-hub-lightbox-aura"
                    src={activeCase.poster}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                  />
                  <div className="om-hub-lightbox-stage">
                    <div
                      className="om-hub-lightbox-media"
                      data-portrait={activeCase.aspectRatio < 0.9 ? 'true' : undefined}
                      style={{ aspectRatio: String(activeCase.aspectRatio) }}
                    >
                      {activeVideoUrl ? (
                        isXVideoUrl(activeVideoUrl) ? (
                          <iframe
                            ref={lightboxIframeRef}
                            key={activeVideoUrl}
                            className="om-hub-lightbox-video"
                            srcDoc={xVideoDocument(activeVideoUrl, activeCase.poster, true, !reducedMotion, iframeDismissToken)}
                            sandbox="allow-scripts"
                            allow="autoplay; fullscreen"
                            title={activeTitle}
                          />
                        ) : (
                          <video
                            key={activeVideoUrl}
                            className="om-hub-lightbox-video"
                            src={activeVideoUrl}
                            poster={activeCase.poster}
                            controls
                            autoPlay={!reducedMotion}
                            loop
                            muted
                            playsInline
                            onError={() => {
                              setFailedVideoUrls(prev => {
                                if (prev.has(activeVideoUrl)) return prev;
                                const next = new Set(prev);
                                next.add(activeVideoUrl);
                                return next;
                              });
                            }}
                          />
                        )
                      ) : (
                        <img src={activeCase.poster} alt={activeTitle} referrerPolicy="no-referrer" />
                      )}
                    </div>
                  </div>

                  <aside className="om-hub-lightbox-panel">
                    <div className="om-hub-lightbox-top">
                      <span className="om-hub-lightbox-index">
                        {currentIndex >= 0
                          ? `${String(currentIndex + 1).padStart(2, '0')} / ${String(filteredCases.length).padStart(2, '0')}`
                          : hub.latestModel}
                      </span>
                      <div className="om-hub-lightbox-top-actions">
                        {canCycle && (
                          <div className="om-hub-lightbox-top-nav">
                            <Button
                              type="button"
                              variant="plain"
                              className="om-hub-lightbox-close"
                              aria-label={t('Previous showcase')}
                              onClick={() => stepCase(-1)}
                            >
                              <RiArrowLeftSLine size={18} />
                            </Button>
                            <Button
                              type="button"
                              variant="plain"
                              className="om-hub-lightbox-close"
                              aria-label={t('Next showcase')}
                              onClick={() => stepCase(1)}
                            >
                              <RiArrowRightSLine size={18} />
                            </Button>
                          </div>
                        )}
                        <Button
                          type="button"
                          variant="plain"
                          className="om-hub-lightbox-close"
                          aria-label={t('Close preview')}
                          onClick={() => setActiveCaseId(null)}
                        >
                          <RiCloseLine size={18} />
                        </Button>
                      </div>
                    </div>

                    <div className="om-hub-lightbox-heading">
                      <h2 className="om-hub-lightbox-title">{activeTitle}</h2>
                      <div className="om-hub-lightbox-chips">
                        <span>{hub.latestModel}</span>
                        <span>{activeAspect}</span>
                        {isVideoCase && <span>{t('{seconds}s', { seconds: Math.round(activeCase.durationSec ?? 5) })}</span>}
                        {activeCase.author && activeCase.sourceUrl && (
                          <a
                            className="om-hub-lightbox-credit"
                            href={activeCase.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <span>{activeCase.author}</span>
                            <RiArrowRightUpLine size={12} />
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="om-hub-lightbox-prompt-box">
                      <div className="om-hub-lightbox-prompt-head">
                        <span>{t('Prompt')}</span>
                        <Button type="button" variant="plain" className="om-hub-lightbox-copy" onClick={handleCopyPrompt}>
                          <RiFileCopyLine size={13} />
                          <span>{t('Copy')}</span>
                        </Button>
                      </div>
                      <div
                        className="om-hub-lightbox-prompt-field"
                        onMouseDown={event => {
                          if (event.target === event.currentTarget) {
                            event.preventDefault();
                            event.currentTarget.querySelector('textarea')?.focus();
                          }
                        }}
                      >
                        <textarea
                          className="om-hub-lightbox-prompt"
                          value={lightboxPrompt}
                          onChange={event => setLightboxPrompt(event.target.value)}
                          rows={5}
                          aria-label={t('Showcase prompt')}
                        />
                      </div>
                    </div>

                    <div className="om-hub-lightbox-actions">
                      <Button
                        type="button"
                        variant="plain"
                        className="om-hub-lightbox-cta"
                        onClick={() => launchShowcaseRemix(activeCase, 'hub_video_detail', currentIndex >= 0 ? currentIndex + 1 : 0, lightboxPrompt)}
                      >
                        <span>{t('Remix this look')}</span>
                      </Button>
                    </div>
                  </aside>
                </div>

                {canCycle && (
                  <Button
                    type="button"
                    variant="plain"
                    className="om-hub-lightbox-nav"
                    aria-label={t('Next showcase')}
                    onClick={() => stepCase(1)}
                  >
                    <RiArrowRightSLine size={22} />
                  </Button>
                )}
              </div>
            </div>, document.body
          );
        })()}
        <StudioToastViewport {...toast} />
      </main>
    );
  }

  return <main className="om-explore om-model-hub-page" onKeyDown={event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); search.current?.focus(); }
  }}>
    <div className="om-gallery-sticky-header"><header className="om-gallery-header">
      <div className="om-gallery-wordmark"><BackToExploreButton onClick={() => { track('hub_header', 'back_to_explore'); onExplore(); }} /><span className="om-gallery-page-label">{hub.latestModel}</span></div>
      <div className="om-control-row om-gallery-header-actions">
        <Input ref={search} size="default" type="search" className="om-search-field" prefix={<RiSearchLine size={16} className="motion-icon text-text-muted" />} suffix={<kbd>{searchShortcut}</kbd>} maxLength={200} value={query} onChange={event => setQuery(event.target.value)} onFocus={() => track('hub_header', 'search_focus')}
          placeholder={t('Search videos, creators, scenes…')} aria-label={t('Search videos')} />
        <GitHubLink className="om-button" />
      </div>
    </header></div>
    <div className="om-discovery-page om-model-hub" data-hub={hub.id}>

    <header className="om-model-hub-hero">
      <img src={hub.poster} alt="" />
      <div className="om-model-hub-hero-copy">
        <span className="om-model-hub-eyebrow"><RiSparklingLine size={16} />{eyebrowText} · {hub.vendor}</span>
        <h1>{hub.latestModel}</h1>
        <p>{summaryText}</p>
        <div className="om-model-hub-actions">
          <Button size="sm"
            variant="ghost"
            className="om-button h-auto"
            data-primary="media"
            onClick={() => {
              if (signedIn) {
                track('hub_hero', 'open_in_studio');
                onUse();
                return;
              }
              const entryId = newTrackingId();
              track('hub_hero', 'sign_in', { hookId: 'model_hub_signin', entryId });
              if (cloudWeb && !isDesktopApp() && hasEntitlementModalListeners()) {
                openEntitlementModal({ mode: 'guest', hookId: 'model_hub_signin', entryId }, { signInClickReported: true });
                return;
              }
              setPendingAttribution('sign_in', 'model_hub_signin', entryId);
              onSettings('account');
            }}
          >
            {t('Open in {studio}', { studio: t('Motion Studio') })}
            <RiArrowRightLine size={16} />
          </Button>
          {externalAgentSetup && (signedIn && mcpConnected ? (
            <Button
              variant="plain"
              className="om-button om-model-hub-connected"
              onClick={() => {
                track('hub_hero', 'manage_connection');
                if (onOpenMcp) onOpenMcp();
                else onProvider('opendesign');
              }}
              title={t('Connect MCP')}
            >
              <RiCheckboxCircleFill size={16} />
              {t('Connected to {provider}', { provider: gateway?.label ?? 'OpenDesign' })} · MCP
            </Button>
          ) : (
            <Button size="sm"
              variant="ghost"
              className="om-button h-auto"
              onClick={() => {
                track('hub_hero', 'manage_connection');
                if (onOpenMcp) onOpenMcp();
                else onProvider('opendesign');
              }}
            >
              <RiPlugLine size={16} />
              {t('Connect MCP')}
            </Button>
          ))}
          {onStartScenario && (
            <Button size="sm" variant="ghost" type="button" className="om-button h-auto" onClick={() => { track('hub_hero', 'open_in_studio'); onStartScenario(); }}>
              <RiRouteLine size={16} />{t('Start Gemini 4 Neon workflow')}
            </Button>
          )}
        </div>
      </div>
    </header>

    {hub.videos.length > 0 && <HubVideoWall hubId={hub.id} signedIn={accountKnown ? signedIn : undefined} videos={hub.videos} query={query} title={hub.title} />}

    <section aria-live="polite">
      <h2 className="om-subtitle">{t('Availability in OpenMotion')}</h2>
      {failed ? <Button size="sm" variant="ghost" className="om-button h-auto" onClick={retry}>{t('Retry loading models')}</Button>
        : !catalog ? <Skeleton className="om-featured-template-skeleton" />
        : served.length ? <div className="om-model-hub-models">{served.map((model, index) => <Button variant="plain" key={model.id} className="om-model-hub-model" onClick={() => { track('hub_availability', 'select_model', { model: model.id, position: index + 1 }); onModel(model.id); }}>
            <ModelAvatar name={model.label} modelId={model.modelId} provider={{ id: model.provider, custom: model.source === 'custom' }} />
            <span><strong>{model.label}</strong><small>{model.provider} · {model.modelId}</small></span><RiArrowRightSLine size={16} />
          </Button>)}</div>
        : <div className="om-model-hub-paths">
            {providersEnabled && <p className="om-muted">{t('Two ways to use {model}:', { model: hub.modelName })}</p>}
            <div className="om-model-hub-path" data-recommended="true">
              <span className="om-model-hub-path-label">{t('Recommended')}</span>
              {/* Signed-in people are never asked to sign in again; they see what their plan needs instead. */}
              <strong><RiAccountCircleLine size={16} />{t(signedIn ? 'Use it with your OpenDesign plan' : 'Sign in and subscribe')}</strong>
              <p>{t(signedIn && isTeamNonOwner ? 'Contact your workspace owner to upgrade the workspace plan and use {model}. No API key needed.' : signedIn ? '{model} appears here as soon as OpenDesign serves it on your plan. No API key needed.' : 'Sign in to OpenDesign with a paid plan and use {model} right away. No API key needed.', { model: hub.modelName })}</p>
              {!(signedIn && isTeamNonOwner) && <Button size="sm" variant="ghost" className="om-button h-auto" data-primary onClick={viewPlans}>{t(signedIn ? 'View plans' : 'Sign in')}<RiArrowRightLine size={16} /></Button>}
            </div>
            {providersEnabled && <div className="om-model-hub-path">
              <strong><RiPlugLine size={16} />{t('Connect your own API key')}</strong>
              <p>{t(provider?.available ? 'Your Gemini API key is connected. {model} appears here once your key has access.' : 'Add a Gemini API key with paid access. Usage is billed by Google.', { model: hub.modelName })}</p>
              <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => { track('hub_availability', provider?.available ? 'manage_connection' : 'connect_key'); onProvider(hub.provider); }}><RiPlugLine size={16} />{t(provider?.available ? 'Model providers' : 'Connect {provider}', { provider: provider?.label ?? 'Gemini' })}</Button>
            </div>}
          </div>}
    </section>

    {companions.length > 0 && <section>
      <h2 className="om-subtitle">{t('Pair with {vendor} media models', { vendor: 'Google' })}</h2>
      <div className="om-model-hub-models">{companions.map((model, index) => <Button variant="plain" key={model.id} className="om-model-hub-model" onClick={() => { track('hub_availability', 'select_model', { model: model.id, position: served.length + index + 1 }); onModel(model.id); }}>
        <ModelAvatar name={model.label} modelId={model.modelId} provider={{ id: model.provider, custom: model.source === 'custom' }} />
        <span><strong>{model.label}</strong><small>{t(mediaLabels[model.modality])} · {model.provider}</small></span><RiArrowRightSLine size={16} />
      </Button>)}</div>
    </section>}

  </div></main>;
}
