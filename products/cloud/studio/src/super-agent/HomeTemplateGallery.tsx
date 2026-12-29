import { CategoryStrip } from '../motion/CategoryStrip';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { Tab, TabPanel, Tabs, TabsList } from 'open-design-ui/tabs';
import type { GalleryTemplate } from '../../../shared/catalog';
import type { DesignTemplateSummary } from '../../../shared/design-project';
import { isListedGameTemplate, type GameCard } from '../../../shared/game-contract';
import { applyGameGalleryDisplayPolicy } from '../../../shared/template-display-policy';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract';
import { CoverPlaceholder } from '../components/ui/CoverPlaceholder';
import { SearchInput } from '../components/ui/SearchInput';
import { Skeleton } from '../components/ui/Skeleton';
import { HomeDesignCards } from '../design/scenes/HomeDesignShelf';
import { useNearViewport } from '../hooks/useNearViewport';
import { prioritizeVisibleCovers } from './prioritizeVisibleCovers';
import { useI18n } from '../i18n/I18n';
import { useNanoPrompts } from '../motion/model-hubs/useNanoPrompts';
import { isChineseLocale } from '../../../shared/studio-locale';
import type { AssetDraft } from '../motion/AssetComposer';
import { AssetHoverVideo } from '../motion/AssetHoverVideo';
import { HomeGameCard } from '../motion/HomeGameShelf';
import { TemplateGalleryCard } from '../motion/TemplateGalleryCard';
import { TemplateUsageBadge } from '../motion/TemplateUsageBadge';
import { recordTemplateUsage } from '../motion/templateUsageCount';
import { useWorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { communityGames, gameApi, genreLabels, isMarketGame, loadBundledGames } from '../motion/game/gameCatalogRuntime';
import { localizedGameTitle } from '../motion/game/gameSuperAgent';
import { useGameGallery } from '../motion/game/useGameGallery';
import { aspectRatioLabel } from '../motion/showcaseAspectRatio';
import { mediaEditorDestination, type StudioDestination } from '../motion/studioDestinations';
import { useCoveredTemplates } from '../motion/useCoveredTemplates';
import { useLoadMoreOnScroll } from '../motion/useLoadMoreOnScroll';
import { useTemplatePlayback } from '../motion/useTemplatePlayback';
import { newTrackingId } from '../motion/reporting';
import { trackV2ElementClicked, trackV2ElementViewed, trackV2SearchFinished } from '../motion/trackingV2';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { loadDesignTemplateSummaries } from './composerCatalog';
import { HomeSocialGrid } from './HomeSocialCard';
import type { HomeCommunityMediaTemplate } from './homeCommunityMedia';
import { getHomeRotationSlot, msUntilNextHomeRotation, selectHomeSpotlightGames } from './homeRecommendedRotation';
import { buildCinemaCardsByCategory, buildImageCardsByCategory } from './ModeResourceShowcase';
import { useCardHoverVideo } from './useCardHoverVideo';
import { useSocialTemplates } from './useSocialTemplates';
import '../motion/sceneDiscovery.css';
import './homeTemplateGallery.css';
import { RiArrowRightSLine } from 'open-design-ui/icons';

const categories = [
  { id: 'game', label: 'Game' },
  { id: 'image', label: 'Image' },
  { id: 'video', label: 'Video' },
  { id: 'motion', label: 'Motion' },
  { id: 'mobile-app', label: 'App prototype' },
  { id: 'prototype', label: 'Web page' },
  { id: 'deck', label: 'Slides' },
  { id: 'social', label: 'Viral on Social' },
  { id: 'document', label: 'Document' },
  { id: 'webgl', label: 'WebGL' },
] as const;
type Category = typeof categories[number]['id'];
type Filter = 'recommended' | Category;
const extra = new Set<Category>(['document', 'webgl']);
const batch = 24;

// Top-ranked landscape official templates (16:9 / 4:3 safe) in canonical catalog order.
// Service builds retain only a subset of manifests. Match available picks without importing
// the full offline catalog (`gameBundledCatalog.ts`), keeping initial Agent downloads lean (OPEND-8340).
const spotlightOfficialMeta = import.meta.glob(
  '../../../templates/games/{plants-vs-zombies,boba-tea-adventure,dream-kitchen-chef,heroes-tactics-war,assault-duel-combat,zuma-marble-blast,billiards-3d-pro,bear-dash-runner,beach-soccer-pro,hoop-dunk-master,monkey-dash-3d,gold-miner}/game.json',
  { eager: true, import: 'default' },
) as Record<string, Pick<GameCard, 'title' | 'i18n' | 'genre' | 'orientation'>>;
export const spotlightOfficialGameIds = [
  'plants-vs-zombies', 'boba-tea-adventure', 'dream-kitchen-chef', 'heroes-tactics-war',
  'assault-duel-combat', 'zuma-marble-blast', 'billiards-3d-pro', 'bear-dash-runner',
  'beach-soccer-pro', 'hoop-dunk-master', 'monkey-dash-3d', 'gold-miner',
] as const;

export const bundledSpotlightById = new Map<string, GameCard>();
for (const id of spotlightOfficialGameIds) {
  const meta = spotlightOfficialMeta[`../../../templates/games/${id}/game.json`];
  if (meta && isListedGameTemplate(id)) {
    bundledSpotlightById.set(id, {
      id,
      title: meta.title,
      i18n: meta.i18n,
      genre: meta.genre,
      orientation: meta.orientation ?? 'landscape',
      source: 'template',
      cover: 'cover.webp',
      playUrl: `bundled:${id}`,
    } as GameCard);
  }
}

const cloudSpotlightCardCache = new Map<string, GameCard>();

export function clearSpotlightGameCacheForTest() {
  cloudSpotlightCardCache.clear();
}

function resolveSpotlightOfficialGames(cloudCards: ReadonlyMap<string, GameCard>): GameCard[] {
  return spotlightOfficialGameIds.flatMap(id => {
    const cloudCard = cloudCards.get(id);
    if (cloudCard) {
      return [{
        ...cloudCard,
        source: cloudCard.source ?? 'template',
        orientation: cloudCard.orientation ?? 'landscape',
      }];
    }
    const bundled = bundledSpotlightById.get(id);
    return bundled ? [bundled] : [];
  });
}

/**
 * Selects up to `limit` weekly-rotating recommended games for the home gallery.
 * In cloud Docker builds `templates/games/<id>/game.json` is stripped before `vite build`,
 * leaving `officialCandidates` empty or truncated (OPEND-8529); backfill from the live
 * cloud gallery while preserving curated spotlight ranking and weekly rotation.
 */
export function selectRecommendedGames(
  officialCandidates: readonly GameCard[],
  communityCandidates: readonly GameCard[],
  liveGames: readonly GameCard[],
  cloud: boolean,
  locale: string | null | undefined,
  limit: number,
  rotationSlot?: number,
): GameCard[] {
  if (cloud && officialCandidates.length < spotlightOfficialGameIds.length && liveGames.length > 0) {
    const liveOfficial = liveGames.filter(item => item.source !== 'community');
    const liveCommunity = liveGames.filter(item => item.source === 'community');
    const officialById = new Map<string, GameCard>();
    for (const item of liveOfficial) officialById.set(item.id, item);
    for (const item of officialCandidates) officialById.set(item.id, item);

    const orderedOfficial: GameCard[] = [];
    const seenOfficial = new Set<string>();
    for (const id of spotlightOfficialGameIds) {
      const match = officialById.get(id);
      if (!match || seenOfficial.has(match.id)) continue;
      seenOfficial.add(match.id);
      orderedOfficial.push(match);
    }
    for (const item of [...officialCandidates, ...liveOfficial]) {
      if (seenOfficial.has(item.id)) continue;
      seenOfficial.add(item.id);
      orderedOfficial.push(item);
    }

    const mergedCommunity = dedupeById([...communityCandidates, ...liveCommunity]);
    const rotated = selectHomeSpotlightGames(orderedOfficial, mergedCommunity, locale, {
      count: limit,
      rotationSlot,
    });
    if (rotated.length >= limit) return rotated.slice(0, limit);
    const seen = new Set(rotated.map(item => item.id));
    const backfill = liveGames.filter(item => !seen.has(item.id));
    return [...rotated, ...backfill].slice(0, limit);
  }
  return selectHomeSpotlightGames(officialCandidates, communityCandidates, locale, {
    count: limit,
    rotationSlot,
  });
}

// Fast-start 4:3 preview clips retained for cinema templates in the Video tab.
// Use literal keys so Rollup folds __STUDIO_PREVIEW_URLS__ down to these 6 URLs instead of inlining all 256.
declare const __STUDIO_PREVIEW_URLS__: Record<string, string>;
const compactCinemaPreviews = new Map<string, string>([
  ['sd-lilac-ethereal-fantasy-couture-portrait', import.meta.env.DEV ? '/preview-media/home-sd-lilac-ethereal-fantasy-couture-portrait.mp4' : __STUDIO_PREVIEW_URLS__['home-sd-lilac-ethereal-fantasy-couture-portrait.mp4']],
  ['hf-alien-ice-moon-astronaut-giant-eye-below', import.meta.env.DEV ? '/preview-media/home-hf-alien-ice-moon-astronaut-giant-eye-below.mp4' : __STUDIO_PREVIEW_URLS__['home-hf-alien-ice-moon-astronaut-giant-eye-below.mp4']],
  ['sd-crimson-shades-editorial-fashion-film', import.meta.env.DEV ? '/preview-media/home-sd-crimson-shades-editorial-fashion-film.mp4' : __STUDIO_PREVIEW_URLS__['home-sd-crimson-shades-editorial-fashion-film.mp4']],
  ['hf-night-market-courier-animal-mask-thieves', import.meta.env.DEV ? '/preview-media/home-hf-night-market-courier-animal-mask-thieves.mp4' : __STUDIO_PREVIEW_URLS__['home-hf-night-market-courier-animal-mask-thieves.mp4']],
  ['cc-waves-crashing-freezing-into-snow', import.meta.env.DEV ? '/preview-media/home-cc-waves-crashing-freezing-into-snow.mp4' : __STUDIO_PREVIEW_URLS__['home-cc-waves-crashing-freezing-into-snow.mp4']],
  ['sd-4k-pixar-grade-fuzzy-monster-adventure', import.meta.env.DEV ? '/preview-media/home-sd-4k-pixar-grade-fuzzy-monster-adventure.mp4' : __STUDIO_PREVIEW_URLS__['home-sd-4k-pixar-grade-fuzzy-monster-adventure.mp4']],
]);

type MediaTemplate = HomeCommunityMediaTemplate;
type HomeCommunityMediaModule = typeof import('./homeCommunityMedia');

let communityMediaModulePromise: Promise<HomeCommunityMediaModule> | null = null;
function loadHomeCommunityMediaModule(): Promise<HomeCommunityMediaModule> {
  if (!communityMediaModulePromise) {
    communityMediaModulePromise = import('./homeCommunityMedia').catch(error => {
      communityMediaModulePromise = null;
      throw error;
    });
  }
  return communityMediaModulePromise;
}

function dedupeById<T extends { id: string }>(items: readonly T[]): T[] {
  const out: T[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/**
 * Keep the live weekly rotation slot synchronized across Monday 00:00 UTC boundaries
 * while the Create home view remains mounted (e.g. desktop keep-alive tabs).
 */
function useWeeklyRotationSlot(active: boolean, override?: number): number {
  const [liveSlot, setLiveSlot] = useState(() => getHomeRotationSlot());

  useEffect(() => {
    if (override !== undefined || !active) return;
    let timerId: number | null = null;
    const syncAndSchedule = () => {
      const now = Date.now();
      setLiveSlot(getHomeRotationSlot(now));
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(syncAndSchedule, msUntilNextHomeRotation(now));
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncAndSchedule();
    };
    syncAndSchedule();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active, override]);

  return override ?? liveSlot;
}

type GalleryProps = {
  active: boolean;
  /** Optional weekly rotation slot override for deterministic previews and tests. */
  rotationSlot?: number;
  onOpenGame: (id: string) => void;
  onOpenProject: (id: string) => void;
  onNavigate: (target: StudioDestination, draft: AssetDraft) => void;
  onTryPrompt?: (prompt: string) => void;
};

const SEARCH_TRACK_DEBOUNCE_MS = 400;

function mapCategoryToStudio(category: Category): NonNullable<Parameters<typeof trackV2ElementClicked>[1]>['studio'] {
  if (category === 'game') return 'game';
  if (category === 'motion' || category === 'video' || category === 'social') return 'motion';
  return 'design';
}

function mapFilterToV2Category(filter: Filter): Parameters<typeof trackV2SearchFinished>[0]['filter_category'] {
  switch (filter) {
    case 'recommended': return 'all';
    case 'game': return 'game';
    case 'motion': return 'motion';
    case 'social':
    case 'video': return 'video';
    case 'prototype':
    case 'mobile-app': return 'prototype';
    case 'deck': return 'ppt';
    default: return 'design';
  }
}

function trackGalleryTemplateClick(category: Category, templateId: string | undefined, position: number) {
  const cleanId = sanitizeV2EntityId(templateId);
  trackV2ElementClicked(
    {
      page: 'home',
      area: 'template_library',
      element: 'open_template',
      option_value: sanitizeSnakeEnum(category) ?? 'other',
      ...(cleanId ? { template_id: cleanId } : {}),
      position,
    },
    { studio: mapCategoryToStudio(category) },
  );
}

function PromptCard({ active, item, kind, position, onNavigate, withPrompt }: {
  active: boolean; item: MediaTemplate; kind: 'image' | 'video'; position: number; onNavigate: GalleryProps['onNavigate'];
  withPrompt: ReturnType<typeof useNanoPrompts>['withPrompt'];
}) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const [card, setCard] = useState<HTMLButtonElement | null>(null);
  const title = t(item.title);
  const remix = t('Remix');
  // Curated templates list the model first, or the scene for model-independent prompts.
  const badge = item.subtitle[0];
  const cinema = item.cinemaTemplate;
  const community = item.community;
  const clip = cinema?.video ?? community?.video;
  const compactCinemaPreview = cinema?.id ? compactCinemaPreviews.get(cinema.id) : undefined;
  const hoverVideo = item.previewVideo ?? compactCinemaPreview ?? cinema?.video;
  const hoverFallback = compactCinemaPreview && cinema?.video ? cinema.video : undefined;
  const poster = item.poster;
  const { showVideo, stopPlayback, interactionProps } = useCardHoverVideo(active, hoverVideo, card);

  const applyPrompt = () => {
    stopPlayback();
    recordTemplateUsage(item.id);
    trackGalleryTemplateClick(kind, item.id, position);
    const options = item.optionsPatch;
    const model = kind === 'image' ? options?.imageModelId : options?.videoModelId;
    // A model hub denotes a family. Only concrete model IDs can be pinned in the editor URL.
    const modelId = model && !model.startsWith('hub:') ? model : undefined;
    const scene = kind === 'image' ? options?.imageScene ?? 'text-to-image'
      : cinema?.scene ?? item.videoScene ?? (item.referenceImage ? 'image-to-video' : 'text-to-video');
    withPrompt(item.id, t(item.prompt), prompt => onNavigate({ ...mediaEditorDestination(scene, modelId), workspaceRail: true }, {
      modality: kind, prompt, preferredModel: community ? `hub:${community.hubId}` : modelId, references: [],
      source: community && { hubId: community.hubId, templateId: item.id, initialPrompt: prompt, promptEdited: false },
      shotPreferences: community ? { aspect: aspectRatioLabel(community.aspectRatio), duration: community.durationSec }
        : cinema && { aspect: cinema.aspect, duration: cinema.duration },
      guideExample: { title, prompt, poster: item.referenceImage?.url ?? item.poster, posterAspect: community?.aspectRatio, clip },
    }));
  };
  return (
    <Button
      ref={setCard}
      variant="plain" type="button" className="om-home-template-card om-hub-showcase-card"
      aria-label={`${remix} · ${title}`}
      {...interactionProps}
      onClick={applyPrompt}
    >
      <span className="om-hub-showcase-media" aria-hidden="true">
        {poster && !failed ? (
          <img src={poster} alt="" loading="lazy" decoding="async" style={{ objectPosition: item.posterPosition }} onError={() => setFailed(true)} />
        ) : <CoverPlaceholder fill />}
        {showVideo && (
          <AssetHoverVideo
            className="om-hub-showcase-video"
            src={hoverVideo!}
            fallback={hoverFallback ? <AssetHoverVideo className="om-hub-showcase-video" src={hoverFallback} /> : undefined}
          />
        )}
        {badge && <span className="om-hub-showcase-model-tag">{t(badge)}</span>}
        <span className="om-hub-showcase-overlay">
          <strong className="om-hub-showcase-title" title={title}>{title}</strong>
          <span className="om-hub-showcase-cta">{remix}</span>
        </span>
      </span>
      <span className="om-template-card-meta">
        <span className="om-template-card-meta-title" title={title}>{title}</span>
        <TemplateUsageBadge templateId={item.id} />
      </span>
    </Button>
  );
}

function MotionCards({ active, items }: { active: boolean; items: GalleryTemplate[] }) {
  const { openLibrary } = useWorkspaceChrome();
  const root = useRef<HTMLElement | null>(null);
  const setGrid = useCallback((grid: HTMLDivElement | null) => {
    root.current = grid?.closest<HTMLElement>('.om-sa-messages') ?? grid;
  }, []);
  const [priority, setPriority] = useState<string | null>(null);
  const playing = useTemplatePlayback(root, items.map(item => item.id).join('|'), active, true, priority, true);
  return <div ref={setGrid} className="om-home-template-grid">
    {items.map((item, index) => (
      <TemplateGalleryCard key={item.id} template={item} active={playing.has(item.id)} onPriority={setPriority}
        onSelect={(template, trigger) => {
          trackGalleryTemplateClick('motion', template.id, index + 1);
          openLibrary(trigger, template);
        }} />
    ))}
  </div>;
}

type Group = {
  count: number;
  grid: ReactNode;
  pending?: boolean;
  retry?: () => void;
  loadMore?: () => void;
};

function useLocalGameCatalog(enabled: boolean) {
  const [catalog, setCatalog] = useState<GameCard[] | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    // Keep the previous catalog (including an empty Prism result) during refresh.
    const bundle = loadBundledGames().catch(() => null);
    setCatalog(previous => previous === 'failed' ? null : previous);
    void bundle.then(games => {
      if (!disposed && games) setCatalog(previous => previous ?? games);
    });
    void gameApi.catalog().then(result => {
      if (result.games.length || result.templateSource === 'prism') return result.games.filter(isMarketGame);
      return bundle;
    }, () => bundle).then(games => {
      if (!disposed) setCatalog(games ?? 'failed');
    });
    return () => { disposed = true; };
  }, [enabled, attempt]);

  return {
    games: !enabled || catalog === null ? [] : [...communityGames, ...(catalog === 'failed' ? [] : catalog)],
    pending: enabled && catalog === null,
    retry: enabled && catalog === 'failed' ? () => setAttempt(n => n + 1) : undefined,
  };
}

function useTemplateGroups({ active, rotationSlot, onOpenGame, onOpenProject, onNavigate }: GalleryProps,
  enabled: boolean, filter: Filter, query: string, limit: number) {
  const { t, locale } = useI18n();
  const { withPrompt } = useNanoPrompts(locale, active ? filter : null);
  const cloud = useCloudDisklessMode();
  const gamesEnabled = useCloudFeatureEnabled('gameStudio');
  const designEnabled = useCloudFeatureEnabled('designStudio');
  const effectiveRotationSlot = useWeeklyRotationSlot(active, rotationSlot);
  const browseGames = filter === 'game' || (filter === 'recommended' && Boolean(query));
  const local = useLocalGameCatalog(enabled && gamesEnabled && !cloud && browseGames);
  const [cloudSpotlightCards, setCloudSpotlightCards] = useState<ReadonlyMap<string, GameCard>>(
    () => new Map(cloudSpotlightCardCache),
  );
  const [cloudSpotlightPending, setCloudSpotlightPending] = useState(false);
  const [cloudSpotlightSettled, setCloudSpotlightSettled] = useState(false);
  const attemptedSpotlightIdsRef = useRef<Set<string>>(new Set());
  const missingSpotlightIds = useMemo(
    () => spotlightOfficialGameIds.filter(id => !bundledSpotlightById.has(id) && !cloudSpotlightCards.has(id)),
    [cloudSpotlightCards],
  );
  const resolvedOfficialGames = useMemo(
    () => resolveSpotlightOfficialGames(cloudSpotlightCards),
    [cloudSpotlightCards],
  );
  // If cloudCard hydration still leaves missing official spotlight candidates (e.g. a pruned/failing card),
  // fall back to live cloud games so the 2-row rotating shelf stays populated (OPEND-8529).
  const loadCloudRecommendedGames = cloud && filter === 'recommended' && !query && cloudSpotlightSettled
    && resolvedOfficialGames.length < spotlightOfficialGameIds.length;
  const games = useGameGallery(
    enabled && gamesEnabled && cloud && (browseGames || loadCloudRecommendedGames),
    'all',
    query,
    'relevance',
    locale,
  );
  const motion = useCoveredTemplates(locale, enabled, {
    showFirstPage: true, covered: false, firstPageSize: batch,
    firstPageOnly: filter !== 'motion' && !(filter === 'recommended' && query),
  });
  const social = useSocialTemplates(locale, enabled, {
    showFirstPage: true, firstPageSize: batch,
    firstPageOnly: filter !== 'social' && !(filter === 'recommended' && query),
  });
  const [designs, setDesigns] = useState<DesignTemplateSummary[] | null>(null);
  const [designError, setDesignError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [communityModule, setCommunityModule] = useState<HomeCommunityMediaModule | null>(null);
  const [communityError, setCommunityError] = useState(false);
  const [communityAttempt, setCommunityAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || !gamesEnabled || !cloud || browseGames) return;
    const attempted = attemptedSpotlightIdsRef.current;
    const toFetch = missingSpotlightIds.filter(id => !attempted.has(id));
    if (!toFetch.length) return;
    const controller = new AbortController();
    let settled = false;
    for (const id of toFetch) attempted.add(id);
    setCloudSpotlightPending(true);
    void Promise.allSettled(
      toFetch.map(id => gameApi.cloudCard(id, controller.signal)),
    ).then(results => {
      if (controller.signal.aborted) return;
      settled = true;
      let changed = false;
      for (const result of results) {
        if (result.status === 'fulfilled' && result.value?.id) {
          cloudSpotlightCardCache.set(result.value.id, result.value);
          changed = true;
        }
      }
      if (changed) setCloudSpotlightCards(new Map(cloudSpotlightCardCache));
      setCloudSpotlightPending(false);
      setCloudSpotlightSettled(true);
    });
    return () => {
      controller.abort();
      if (!settled) {
        for (const id of toFetch) {
          if (!cloudSpotlightCardCache.has(id)) attempted.delete(id);
        }
      }
    };
  }, [enabled, gamesEnabled, cloud, browseGames, missingSpotlightIds]);

  useEffect(() => {
    if (!enabled || !designEnabled || designs) return;
    let disposed = false;
    setDesignError(false);
    void loadDesignTemplateSummaries().then(items => {
      if (!disposed) setDesigns(items);
    }).catch(() => { if (!disposed) setDesignError(true); });
    return () => { disposed = true; };
  }, [enabled, designEnabled, designs, attempt]);

  useEffect(() => {
    if (!enabled || communityModule) return;
    let disposed = false;
    setCommunityError(false);
    void loadHomeCommunityMediaModule().then(mod => {
      if (!disposed) setCommunityModule(mod);
    }).catch(() => { if (!disposed) setCommunityError(true); });
    return () => { disposed = true; };
  }, [enabled, communityModule, communityAttempt]);

  const spotlightGames = useMemo(
    () => selectRecommendedGames(
      resolvedOfficialGames,
      communityGames,
      games.page.games,
      cloud,
      locale,
      8,
      effectiveRotationSlot,
    ),
    [resolvedOfficialGames, games.page.games, cloud, locale, effectiveRotationSlot],
  );

  const communitySpotlights = useMemo(
    () => communityModule?.buildHomeCommunitySpotlights(isChineseLocale(locale), effectiveRotationSlot) ?? null,
    [communityModule, locale, effectiveRotationSlot],
  );

  const media = useMemo(() => {
    const isZh = isChineseLocale(locale);
    const baseImage = buildImageCardsByCategory('all-image', isZh);
    const baseVideo = buildCinemaCardsByCategory('all-media', isZh, 'motion');
    const featuredImage = communitySpotlights?.images ?? [];
    const featuredVideo = communitySpotlights?.videos ?? [];
    return {
      featuredImage,
      image: dedupeById<MediaTemplate>([...featuredImage, ...baseImage]),
      featuredVideo,
      video: baseVideo,
      searchableVideo: dedupeById<MediaTemplate>([...featuredVideo, ...baseVideo]),
    };
  }, [locale, communitySpotlights]);

  const socialTemplates = social.catalog ?? social.firstPage?.items ?? null;
  const socialVisible = Boolean((socialTemplates && socialTemplates.length > 0) || filter === 'social');
  const available = categories.filter(({ id }) => id === 'game' ? gamesEnabled
    : id === 'social' ? socialVisible
      : id === 'motion' || id === 'image' || id === 'video' || designEnabled);
  const needle = query.toLocaleLowerCase();
  const matches = (...fields: (string | undefined)[]) => !needle || fields.some(field => field?.toLocaleLowerCase().includes(needle));
  const size = filter === 'recommended' ? 8 : limit;

  function group(id: Category): Group {
    if (id === 'game') {
      const loadingFeatured = !browseGames && cloudSpotlightPending && resolvedOfficialGames.length < spotlightOfficialGameIds.length;
      const list = loadingFeatured ? [] : !browseGames ? spotlightGames : cloud ? games.page.games
        : (needle ? local.games : applyGameGalleryDisplayPolicy(local.games, locale)).filter(game =>
            matches(localizedGameTitle(game, locale), game.external?.author, t(genreLabels[game.genre])));
      return {
        count: list.length, pending: !browseGames ? (loadingFeatured || (games.pending && !list.length)) : cloud ? games.pending : local.pending,
        retry: !browseGames ? (games.error && !list.length ? games.fetchPage : undefined) : cloud ? (games.error ? games.fetchPage : undefined) : local.retry,
        loadMore: cloud && browseGames && games.page.nextOffset != null ? games.fetchPage : undefined,
        grid: <div ref={prioritizeVisibleCovers} className="om-home-template-grid">
          {list.slice(0, size).map((game, index) => (
            <HomeGameCard key={game.id} game={game} locale={locale} onOpen={() => {
              trackGalleryTemplateClick('game', game.id, index + 1);
              onOpenGame(game.id);
            }} />
          ))}
        </div>,
      };
    }
    if (id === 'image' || id === 'video') {
      const needsCommunity = filter === 'recommended' && !needle;
      const communityPending = (needsCommunity || Boolean(needle)) && !communitySpotlights && !communityError;
      const source = needle
        ? (id === 'video' ? media.searchableVideo : media.image)
        : needsCommunity
          ? (id === 'image' ? media.featuredImage : media.featuredVideo)
          : (id === 'image' ? media.image : media.video);
      const list = needle ? source.filter(item => matches(t(item.title), ...item.subtitle.map(label => t(label)))) : source;
      return {
        count: list.length,
        pending: communityPending,
        retry: needsCommunity && communityError ? () => setCommunityAttempt(n => n + 1) : undefined,
        grid: <div ref={prioritizeVisibleCovers} className="om-home-template-grid">
          {list.slice(0, size).map((item, index) => <PromptCard key={item.id} active={active} item={item} kind={id} position={index + 1} onNavigate={onNavigate} withPrompt={withPrompt} />)}
        </div>,
      };
    }
    if (id === 'social') {
      const list = (socialTemplates ?? []).filter(item =>
        matches(item.id, item.title, item.tagline, item.summary, item.badge, item.useWhen, ...item.tags),
      );
      return {
        count: list.length,
        pending: !socialTemplates && !social.failed,
        retry: social.failed ? social.retry : undefined,
        grid: (
          <HomeSocialGrid
            active={active}
            items={list.slice(0, size)}
            locale={locale}
            onTrackClick={(templateId, position) => trackGalleryTemplateClick('social', templateId, position)}
          />
        ),
      };
    }
    if (id === 'motion') {
      const templates = motion.catalog ?? motion.firstPage?.items;
      const list = (templates ?? []).filter(item => matches(item.title, item.authorName, item.author, item.brand));
      return {
        count: list.length, pending: !templates && !motion.failed, retry: motion.failed ? motion.retry : undefined,
        grid: <MotionCards active={enabled} items={list.slice(0, size)} />,
      };
    }
    const list = (designs ?? []).filter(item =>
      (item.scenario === id || (id === 'prototype' && item.scenario === 'web-clone')) && matches(item.title, ...item.tags));
    return {
      count: list.length, pending: !designs && !designError,
      retry: designError ? () => setAttempt(n => n + 1) : undefined,
      grid: <div className="om-home-template-grid">
        <HomeDesignCards active={active} items={list.slice(0, size)}
          onPreview={(template, index) => trackGalleryTemplateClick(id, template.id, index + 1)}
          onOpenProject={onOpenProject} />
      </div>,
    };
  }
  return { available, group };
}

export function HomeTemplateGallery(props: GalleryProps) {
  const { active } = props;
  const { t } = useI18n();
  const titleId = useId();
  const [section, setSection] = useState<HTMLElement | null>(null);
  const [directSocialPreview] = useState(() =>
    typeof window !== 'undefined'
    && new URLSearchParams(window.location.search).get('preview') === 'social',
  );
  const [filter, setFilter] = useState<Filter>(directSocialPreview ? 'social' : 'recommended');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(batch);
  const near = useNearViewport(section, active, { rootMargin: '360px' });
  const [started, setStarted] = useState(directSocialPreview);
  useEffect(() => {
    if (!directSocialPreview || !section) return;
    const frame = requestAnimationFrame(() => {
      section.scrollIntoView?.({ block: 'start' });
      section.querySelector<HTMLElement>('[data-tab-id="social"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [directSocialPreview, section]);
  useEffect(() => { if (near && section) setStarted(true); }, [near, section]);
  useEffect(() => {
    if (!active || !started) return;
    trackV2ElementViewed(
      { page: 'home', area: 'template_library', element: 'card' },
      { viewKey: 'home_template_gallery', studio: 'super_agent' },
    );
  }, [active, started]);
  const { available, group } = useTemplateGroups(props, active && started, filter, search.trim(), limit);
  const selected = available.some(item => item.id === filter) ? filter : 'recommended';
  const recommended = selected === 'recommended';
  const title = (item: typeof categories[number]) => item.id === 'motion' ? item.label : t(item.label);
  const tabs = useRef<HTMLDivElement>(null);

  const choose = (next: Filter) => {
    setLimit(batch);
    setFilter(next);
    section?.scrollIntoView?.({ block: 'start' });
    requestAnimationFrame(() => {
      tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    });
  };

  const trimmedSearch = search.trim();
  const groups = (recommended ? available : available.filter(item => item.id === selected))
    .map(item => ({ id: item.id, label: title(item), ...group(item.id) }))
    .filter(item => item.count || item.pending || (item.retry && !(recommended && trimmedSearch)));

  const searchPending = groups.some(item => item.pending);
  const searchResultCount = groups.reduce((total, item) => total + item.count, 0);
  const searchStartedAtRef = useRef<number>(Date.now());
  const lastTrackedSearchRef = useRef<string>('');
  useEffect(() => {
    if (!active || !started || !trimmedSearch || searchPending) return;
    const key = `${selected}::${trimmedSearch}::${searchResultCount}`;
    if (lastTrackedSearchRef.current === key) return;
    const timer = window.setTimeout(() => {
      lastTrackedSearchRef.current = key;
      trackV2SearchFinished(
        {
          search_id: newTrackingId(),
          search_scope: 'template',
          query_text: trimmedSearch,
          result_count: searchResultCount,
          filter_category: mapFilterToV2Category(selected),
          duration_ms: Math.max(0, Date.now() - searchStartedAtRef.current),
        },
        { studio: 'super_agent' },
      );
    }, SEARCH_TRACK_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [active, started, trimmedSearch, searchPending, searchResultCount, selected]);

  const current = recommended ? undefined : groups[0];
  const hasMore = current && !current.pending && !current.retry && (limit < current.count || Boolean(current.loadMore));
  const loadNext = () => {
    if (!current || !hasMore) return;
    if (limit >= current.count) void current.loadMore?.();
    setLimit(n => n + batch);
  };
  const root = useRef<HTMLElement | null>(null);
  useEffect(() => { root.current = section?.closest<HTMLElement>('.om-sa-messages') ?? null; }, [section]);
  const sentinel = useLoadMoreOnScroll(root, active && Boolean(hasMore), loadNext, [selected, search, limit, current?.count].join('/'));

  return (
    <section ref={setSection} className="om-sa-home-templates" aria-labelledby={titleId}>
      <Tabs ref={tabs} variant="rounded" className="gap-0" value={selected} onValueChange={next => {
        const nextFilter = next as Filter;
        if (nextFilter !== selected) {
          trackV2ElementClicked(
            {
              page: 'home',
              area: 'template_library',
              element: 'category_select',
              option_value: sanitizeSnakeEnum(nextFilter) ?? 'other',
            },
            { studio: 'super_agent' },
          );
        }
        choose(nextFilter);
      }}>
        <div className="om-home-template-toolbar">
          <div className="om-home-template-heading">
            <h3 id={titleId}>{t('Discover templates')}</h3>
            <SearchInput className="om-home-template-search" aria-label={t('Search templates')} placeholder={t('Search templates')}
              value={search} onChange={event => { searchStartedAtRef.current = Date.now(); setSearch(event.target.value); setLimit(batch); }}
              onKeyDown={event => { if (event.key === 'Escape') setSearch(''); }} />
          </div>
          <CategoryStrip label="Template filters" selection={selected} plainArrows>
            <TabsList className="om-home-template-tabs" aria-labelledby={titleId} activateOnFocus>
              <Tab value="recommended" data-tab-id="recommended">{t('Recommended')}</Tab>
              {available.filter(item => !extra.has(item.id) || item.id === selected).map(item => (
                <Tab key={item.id} value={item.id} data-tab-id={item.id}>{title(item)}</Tab>
              ))}
            </TabsList>
          </CategoryStrip>
        </div>
        <TabPanel value={selected} className="om-home-template-panel">
          {groups.map(({ id, label, grid, count, pending, retry }) => (
            <section className="om-home-template-group" aria-label={label} key={id} data-category={id} data-recommended={recommended || undefined}>
              {recommended && (
                <div className="om-home-template-group-heading">
                  <h4>{label}</h4>
                  <Button type="button" variant="plain" className="om-home-template-more" onClick={() => {
                    trackV2ElementClicked(
                      {
                        page: 'home',
                        area: 'template_library',
                        element: 'view_all',
                        option_value: sanitizeSnakeEnum(id) ?? 'other',
                      },
                      { studio: 'super_agent' },
                    );
                    choose(id);
                  }}>
                    {t('More')}<RiArrowRightSLine size={16} />
                  </Button>
                </div>
              )}
              {pending && count === 0 ? (
                <div className="om-home-template-grid">
                  {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="om-home-template-skeleton" />)}
                </div>
              ) : grid}
              {retry && <Button type="button" variant="plain" className="om-home-template-more" onClick={retry}>{t('Try again')}</Button>}
              {hasMore && <div ref={sentinel}>
                <Button variant="plain" type="button" className="om-home-template-more" onClick={loadNext}>{t('Load more')}</Button>
              </div>}
            </section>
          ))}
          {!groups.length && (
            <div className="om-home-template-empty" role="status">
              <p className="om-muted">{t('No matching templates. Try another name or category.')}</p>
              <div className="om-home-template-empty-actions">
                {trimmedSearch && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setSearch('');
                      setFilter('recommended');
                      setLimit(batch);
                    }}
                  >
                    {t('Clear search')}
                  </Button>
                )}
                {trimmedSearch && props.onTryPrompt && (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => props.onTryPrompt?.(trimmedSearch)}
                  >
                    {t('Create with AI')}
                  </Button>
                )}
              </div>
            </div>
          )}
        </TabPanel>
      </Tabs>
    </section>
  );
}
