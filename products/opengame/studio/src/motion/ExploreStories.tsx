import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { isReadyBuiltInTemplate, type GameCard } from '../../../shared/game-contract';
import { ExploreGridPreview } from './ExploreGridPreview';
import { HorizontalRail } from './HorizontalRail';
import { ensureLocaleNamespaces, useI18n, type Locale } from '../i18n/I18n';
import { CoverPlaceholder } from '../components/ui/CoverPlaceholder';
import { Skeleton } from '../components/ui/Skeleton';
import { Tab, TabPanel, Tabs, TabsList } from '../components/ui/Tabs';
import { ModelStoryGallery, StoryCard } from './ModelStoryGallery';
import { useWorkspaceChrome } from './WorkspaceChromeContext';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import type { useMediaCatalog } from './useMediaCatalog';
import { storyModels, type ModelStory } from './exploreModelStories';
import { reportCreativeClick, reportExploreCollectionBannerView } from './exploreTracking';
import { trackV2ElementClicked, trackV2ElementViewed } from './trackingV2';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import { useCardImpressions } from './useTemplateImpressions';
import { mediaEditorDestination, supportsScene, type StudioDestination } from './creativeStudios';
import {
  safePrismMediaUrl,
  type ExploreFableBannerConfig,
  type ExploreSeedanceBannerConfig,
} from './explorePageClient';
import { communityGames, coverUrl, gameApi, genreLabels, isMarketGame, loadBundledGames } from './game/gameCatalogRuntime';
import { buildGameLeaderboards, LEADERBOARD_IP_EXCLUDED } from './game/gameLeaderboardData';
import { localizedGameTitle } from './game/gameSuperAgent';
import { FABLE_5_2_HUB_ID, getFableCollectionGames } from './model-hubs/fableCollection';
import { RiArrowLeftSLine, RiArrowRightLine, RiArrowRightSLine } from 'open-design-ui/icons';

function useExploreMarquee(locale: Locale, namespaces: Parameters<typeof ensureLocaleNamespaces>[1]) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const hoveredRef = useRef(false);
  const focusedRef = useRef(false);
  const manualPauseUntilRef = useRef(0);
  const [inView, setInView] = useState(() => typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    void ensureLocaleNamespaces(locale, namespaces);
  }, [locale, namespaces]);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        setInView(entries.some(entry => entry.isIntersecting));
      },
      { rootMargin: '120px 0px' },
    );
    observer.observe(section);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!inView || !scroller || typeof window === 'undefined') return;
    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;

    let frame = 0;
    let lastTime = 0;
    let carry = 0;
    const speedPxPerSec = 52;

    const tick = (now: number) => {
      if (lastTime > 0 && !hoveredRef.current && !focusedRef.current && now >= manualPauseUntilRef.current) {
        const dt = Math.min(now - lastTime, 64);
        const half = scroller.scrollWidth / 2;
        if (half > scroller.clientWidth) {
          carry += (dt / 1000) * speedPxPerSec;
          const step = Math.floor(carry);
          if (step >= 1) {
            carry -= step;
            let next = scroller.scrollLeft + step;
            if (next >= half) next -= half;
            scroller.scrollLeft = next;
          }
        }
      }
      lastTime = now;
      frame = window.requestAnimationFrame(tick);
    };

    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [inView]);

  const stepCarousel = useCallback((direction: -1 | 1) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const half = scroller.scrollWidth / 2;
    const firstCard = scroller.querySelector<HTMLElement>('.om-fable-marquee-card');
    const step = (firstCard?.offsetWidth ?? 320) + 16;
    manualPauseUntilRef.current = performance.now() + 1400;
    if (half > scroller.clientWidth) {
      if (direction < 0 && scroller.scrollLeft < step) {
        scroller.scrollLeft += half;
      } else if (direction > 0 && scroller.scrollLeft + step >= half) {
        scroller.scrollLeft -= half;
      }
    }
    scroller.scrollBy?.({ left: direction * step, behavior: 'smooth' });
  }, []);

  return { sectionRef, scrollerRef, hoveredRef, focusedRef, inView, stepCarousel };
}

function ExploreMarqueeStage({
  marquee,
  prevLabel,
  nextLabel,
  children,
}: {
  marquee: ReturnType<typeof useExploreMarquee>;
  prevLabel: string;
  nextLabel: string;
  children: ReactNode;
}) {
  return (
    <div
      className="om-fable-marquee-stage"
      onMouseEnter={() => { marquee.hoveredRef.current = true; }}
      onMouseLeave={() => { marquee.hoveredRef.current = false; }}
      onFocusCapture={() => { marquee.focusedRef.current = true; }}
      onBlurCapture={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) marquee.focusedRef.current = false;
      }}
    >
      <Button
        type="button"
        variant="plain"
        className="om-fable-marquee-arrow om-fable-marquee-arrow-prev"
        aria-label={prevLabel}
        onClick={() => marquee.stepCarousel(-1)}
      >
        <RiArrowLeftSLine size={20} aria-hidden="true" />
      </Button>

      <div ref={marquee.scrollerRef} className="om-fable-marquee-scroller">
        <div className="om-fable-marquee-track">{children}</div>
      </div>

      <Button
        type="button"
        variant="plain"
        className="om-fable-marquee-arrow om-fable-marquee-arrow-next"
        aria-label={nextLabel}
        onClick={() => marquee.stepCarousel(1)}
      >
        <RiArrowRightSLine size={20} aria-hidden="true" />
      </Button>
    </div>
  );
}

const FABLE_LOCALE_NAMESPACES = ['game', 'model-hub'] as const;
const SEEDANCE_LOCALE_NAMESPACES = ['model-hub'] as const;

type StoryActions = {
  onNavigate: (target: StudioDestination, prompt: string) => void;
  onModel: (id: string) => void;
};

function ModelFeature({ heading, title, tone, description, action, children }: {
  heading: string; title: string; tone: string; description?: string;
  action: ReactNode; children: ReactNode;
}) {
  return <section className="om-model-feature" aria-labelledby={heading} data-tone={tone}>
    <header className="om-model-feature-copy">
      <h2 id={heading} tabIndex={-1}>{title}</h2>
      {description && <p>{description}</p>}
      {action}
    </header>
    <div className="om-model-feature-examples">{children}</div>
  </section>;
}

export const ModelCollection = memo(function ModelCollection({ story, gateway, onNavigate, onModel }: {
  story: ModelStory; gateway: ReturnType<typeof useMediaCatalog>;
} & Pick<StoryActions, 'onNavigate' | 'onModel'>) {
  const { t } = useI18n(), { openModelSettings } = useWorkspaceChrome();
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const models = storyModels(story, gateway.catalog);
  const loading = !gateway.catalog && !gateway.failed;
  const previewStory = story.wideCase ? { ...story, cases: [...story.cases, story.wideCase] } : story;
  const featured = models.find(model => supportsScene(model, story.cases[0].destination.scene))
    ?? models.find(model => story.cases.some(c => supportsScene(model, c.destination.scene)));
  const action = loading ? <Skeleton className="om-story-action-skeleton" />
    : gateway.failed ? <Button size="sm" type="button" variant="secondary" className="om-button" onClick={gateway.retry}>{t('Retry loading models')}</Button>
      : featured
        ? <Button type="button" variant="ghost" size="md" className="text-step-14" onClick={() => {
          trackV2ElementClicked({
            page: 'explore',
            area: 'explore_collection',
            element: 'open',
            option_value: sanitizeSnakeEnum(story.id),
            nav_target: 'explore',
          });
          onModel(featured.id);
        }}>{t('View examples')}<RiArrowRightLine size={18} /></Button>
        : modelProvidersEnabled ? <Button size="sm" type="button" variant="secondary" className="om-button" onClick={() => {
          trackV2ElementClicked({
            page: 'explore',
            area: 'explore_collection',
            element: 'connect_provider',
            option_value: sanitizeSnakeEnum(story.id),
            nav_target: 'settings',
          });
          openModelSettings();
        }}>{t('Manage providers')}<RiArrowRightLine size={16} /></Button> : null;
  return <ModelFeature heading={'explore-' + story.id} title={story.title} tone={story.modality} description={t(story.description)} action={action}>
    <ModelStoryGallery story={previewStory} models={models} loading={loading} onNavigate={onNavigate} brandedFallback showLabels={false} preview />
  </ModelFeature>;
});

const loadFallbackGameCatalog = async (): Promise<GameCard[]> => {
  const bundledGames = await loadBundledGames();
  return [...communityGames, ...bundledGames.map(game => ({ ...game, cover: null }))];
};
const exploreGameTabs = [
  { id: 'money', label: 'Money-making games' },
  { id: 'play', label: 'For players' },
  { id: 'make', label: 'For creators' },
] as const;
const exploreGameLimit = 8;
const loadingGameCards = Array.from({ length: exploreGameLimit }, (_, index) => <CoverPlaceholder key={index} />);

export const ExploreGameTemplates = memo(function ExploreGameTemplates({ onOpenGame }: { onOpenGame: (id?: string, view?: 'templates') => void }) {
  const { t, locale } = useI18n();
  const [catalog, setCatalog] = useState<GameCard[] | null>(null);
  const loadedLocaleRef = useRef<string | null>(null);

  useEffect(() => {
    if (loadedLocaleRef.current === locale) return;
    let active = true;
    const applyFallback = () => {
      void loadFallbackGameCatalog().then(entries => {
        if (active) setCatalog(entries);
      }).catch(() => {
        if (active) setCatalog(communityGames);
      });
    };
    void gameApi.catalog(locale).then(({ games, templateSource }) => {
      if (!active) return;
      loadedLocaleRef.current = locale;
      if (games.length || templateSource === 'prism') {
        setCatalog([...communityGames, ...games]);
      } else {
        applyFallback();
      }
    }).catch(() => {
      if (active) applyFallback();
    });
    return () => { active = false; };
  }, [locale]);

  const gamesByTab = useMemo(() => {
    if (!catalog) return null;
    const boards = buildGameLeaderboards(catalog);
    const gamesOn = (id: 'monetize' | 'social') =>
      (boards.find(board => board.id === id)?.entries ?? []).slice(0, exploreGameLimit).map(entry => entry.game);
    const templates = catalog.filter(game => game.source === 'template' && isMarketGame(game) && !LEADERBOARD_IP_EXCLUDED.has(game.id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { money: gamesOn('monetize'), play: gamesOn('social'), make: templates.slice(0, exploreGameLimit) };
  }, [catalog]);

  return <section aria-labelledby="explore-game-templates">
    <Tabs
      defaultValue="money"
      className="om-explore-shelf"
      onValueChange={next => {
        trackV2ElementClicked(
          {
            page: 'explore',
            area: 'explore_collection',
            element: 'leaderboard_tab',
            option_value: sanitizeSnakeEnum(String(next)),
          },
          { studio: 'game', workType: 'game' },
        );
      }}
    >
      <header className="om-discovery-heading">
        <h2 id="explore-game-templates">{t('Game leaderboards')}</h2>
      </header>
      <HorizontalRail label="Game leaderboards" className="om-category-strip" viewportClassName="om-category-strip-viewport" plainArrows>
        <TabsList className="om-category-strip-track bg-transparent" aria-labelledby="explore-game-templates">
          {exploreGameTabs.map(tab => <Tab key={tab.id} value={tab.id} className="om-button om-filter-pill h-ctl font-medium">{t(tab.label)}</Tab>)}
        </TabsList>
      </HorizontalRail>
      {exploreGameTabs.map(tab => {
        const games = gamesByTab?.[tab.id];
        return <TabPanel key={tab.id} value={tab.id} className="om-route-surface" aria-busy={!games}>
          {games?.length === 0 && <p className="om-muted">{t('No games yet')}</p>}
          <ExploreGridPreview
            sectionLabel="Game templates"
            className="om-explore-cover-preview"
            onViewAll={() => {
              trackV2ElementClicked(
                {
                  page: 'explore',
                  area: 'explore_collection',
                  element: 'view_all',
                  option_value: sanitizeSnakeEnum(tab.id),
                },
                { studio: 'game', workType: 'game' },
              );
              onOpenGame(undefined, 'templates');
            }}
            cards={games?.map((game, index) => (
              <StoryCard key={game.id} title={localizedGameTitle(game, locale)} labels={[t(genreLabels[game.genre], undefined, 'game genre')]}
                featureLabel={!game.multiplayer && isReadyBuiltInTemplate(game) ? '1-Click Remix' : undefined}
                poster={coverUrl(game) ?? ''} rank={index < 3 ? index + 1 : undefined} coverCaption tryGame
                onClick={() => {
                  trackV2ElementClicked(
                    {
                      page: 'explore',
                      area: 'explore_collection',
                      element: 'open',
                      work_id: sanitizeV2EntityId(game.id),
                      position: index + 1,
                      option_value: sanitizeSnakeEnum(tab.id),
                    },
                    { studio: 'game', workType: 'game' },
                  );
                  onOpenGame(game.id);
                }} />
            )) ?? loadingGameCards} />
        </TabPanel>;
      })}
    </Tabs>
  </section>;
});

const fableShowcaseGames = getFableCollectionGames({ requireModelLabel: true });
// Keep Lanternfall's darker gameplay cover after the games with clearer cropped previews.
const lanternfallIndex = fableShowcaseGames.findIndex(game => game.id === 'community-lanternfall');
if (lanternfallIndex !== -1) fableShowcaseGames.push(...fableShowcaseGames.splice(lanternfallIndex, 1));

export const ExploreFableGames = memo(function ExploreFableGames({ bannerConfig, onOpenGame, onOpenCollection }: {
  bannerConfig?: ExploreFableBannerConfig;
  onOpenGame: (id: string) => void;
  onOpenCollection: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const hubId = bannerConfig?.hubId || FABLE_5_2_HUB_ID;
  const displayGames = useMemo(() => {
    const pinned = bannerConfig?.pinnedGameIds;
    if (!pinned?.length) return fableShowcaseGames;
    const byId = new Map(fableShowcaseGames.map(game => [game.id, game]));
    const ordered: typeof fableShowcaseGames = [];
    const seen = new Set<string>();
    for (const id of pinned) {
      const match = byId.get(id);
      if (match && !seen.has(match.id)) {
        ordered.push(match);
        seen.add(match.id);
      }
    }
    for (const game of fableShowcaseGames) {
      if (!seen.has(game.id)) ordered.push(game);
    }
    return ordered;
  }, [bannerConfig?.pinnedGameIds]);
  const bannerRef = useRef<HTMLElement | null>(null);
  const marquee = useExploreMarquee(locale, FABLE_LOCALE_NAMESPACES);

  useCardImpressions(bannerRef, FABLE_5_2_HUB_ID, true, FABLE_5_2_HUB_ID, id => {
    reportExploreCollectionBannerView(id);
    return true;
  }, 'data-collection-banner');

  const playLabel = bannerConfig?.playLabel || t('Play', undefined, 'game');
  const openCollection = () => {
    reportCreativeClick('explore', 'explore_collection', 'open_collection', { collection: hubId });
    onOpenCollection(hubId);
  };

  const renderCard = (game: typeof fableShowcaseGames[number], index: number, clone: boolean) => {
    const poster = coverUrl(game);
    const title = localizedGameTitle(game, locale);
    return (
      <Button
        key={clone ? `${game.id}-clone` : game.id}
        type="button"
        variant="plain"
        className="om-fable-marquee-card"
        data-marquee-clone={clone ? 'true' : undefined}
        aria-hidden={clone || undefined}
        tabIndex={clone ? -1 : undefined}
        onClick={() => {
          trackV2ElementClicked(
            {
              page: 'explore',
              area: 'explore_fable',
              element: 'open',
              work_id: sanitizeV2EntityId(game.id),
              position: index + 1,
            },
            { studio: 'game', workType: 'game' },
          );
          onOpenGame(game.id);
        }}
      >
        <span className="om-fable-marquee-media">
          {poster ? (
            <img src={poster} alt="" loading="lazy" decoding="async" />
          ) : (
            <CoverPlaceholder className="om-fable-marquee-placeholder" />
          )}
        </span>
        <span className="om-fable-marquee-scrim" aria-hidden="true" />
        <span className="om-fable-marquee-play" aria-hidden="true">{playLabel}</span>
        <span className="om-fable-marquee-caption">
          <strong>{title}</strong>
          <span className="om-fable-marquee-chip">{t(genreLabels[game.genre], undefined, 'game genre')}</span>
        </span>
      </Button>
    );
  };

  return (
    <section ref={marquee.sectionRef} className="om-fable-marquee-banner" data-prism-scope="featureBanners.fable" aria-labelledby="explore-claude">
      <div className="om-fable-marquee-grid-bg" aria-hidden="true" />
      <header ref={bannerRef} data-collection-banner={hubId} className="om-fable-marquee-head">
        <div className="om-fable-marquee-center">
          <h2 id="explore-claude" tabIndex={-1} className="sr-only">{bannerConfig?.heading || t('Fable 5.2 Game Showcase')}</h2>
          <div className="om-fable-marquee-emblem" lang="en" aria-hidden="true">
            <span className="om-fable-marquee-emblem-main" data-prism-field="emblemMain">{bannerConfig?.emblemMain || 'FABLE'}</span>
            <span className="om-fable-marquee-emblem-ver" data-prism-field="emblemVersion">{bannerConfig?.emblemVersion || '5.2'}</span>
          </div>
          <p className="om-fable-marquee-sub" data-prism-field="subtitle">
            {bannerConfig?.subtitle || t('Generate complete 3D and web games from a single prompt, or play curated Fable 5.2 creations')}
          </p>
          <Button
            type="button"
            variant="plain"
            className="om-fable-marquee-cta"
            data-prism-field="ctaLabel"
            aria-label={t('View all') + ' · ' + (bannerConfig?.heading || t('Fable 5.2 Game Showcase'))}
            onClick={openCollection}
          >
            {bannerConfig?.ctaLabel || t('Explore Fable 5.2')}
          </Button>
        </div>
      </header>

      <ExploreMarqueeStage marquee={marquee} prevLabel={t('Previous')} nextLabel={t('Next')}>
        {displayGames.map((game, index) => renderCard(game, index, false))}
        {displayGames.map((game, index) => renderCard(game, index, true))}
      </ExploreMarqueeStage>
    </section>
  );
});

const SEEDANCE_2_5_HUB_ID = 'seedance-2-5';
const seedanceShowcaseClips = [
  {
    id: 'hyperspace-neon-tunnel',
    title: '4K Hyperspace Neon Ring Tunnel',
    category: 'Cinema & VFX',
    destination: mediaEditorDestination('text-to-video'),
    prompt: 'A lone technician sprints across the curved outer shell of a colossal floating engine-world, vast pink-and-blue energy conduits.',
    poster: 'https://cdn.higgsfield.ai/user_3DM3djpjYDVEDT5wTH9U4EZR2R3/hf_20260623_191601_6a124dce-97fb-4709-b78b-7e9daffb2a06_thumbnail.webp',
    video: 'https://cdn.higgsfield.ai/user_3DM3djpjYDVEDT5wTH9U4EZR2R3/hf_20260623_191601_6a124dce-97fb-4709-b78b-7e9daffb2a06_min.mp4',
  },
  {
    id: 'sunset-palm-f1',
    title: 'Sunset Palm Formula 1 Racing Cinema',
    category: 'Motion & Speed',
    destination: mediaEditorDestination('text-to-video'),
    prompt: 'Sunset Palm Formula 1 Racing Cinema, cinematic 4K motion, dramatic lighting',
    poster: 'https://static-public-media.higgsfield.ai/katana-presets/743ea835-6137-4c3a-a372-d031a9ba54f4.webp',
    video: 'https://static-public-media.higgsfield.ai/katana-presets/cfe8b60e-b588-40c7-bd72-6367b6c3ddb1.mp4',
  },
  {
    id: 'cyan-ice-dragon',
    title: '4K Cyan Ice Dragon Cloud Battle',
    category: 'Cinema & VFX',
    destination: mediaEditorDestination('image-to-video'),
    prompt: 'single continuous shot, one take no cuts, cinematic FPV oner, 4K ultra-detailed, photorealistic macro detail, anamorphic film look.',
    poster: 'https://cdn.higgsfield.ai/user_3F618kxxnh0N3gYgUuqNnkKCcN5/hf_20260623_140111_fe2726bd-7e63-4fa6-87fa-98692219e0c7_thumbnail.webp',
    video: 'https://cdn.higgsfield.ai/user_3F618kxxnh0N3gYgUuqNnkKCcN5/hf_20260623_140111_fe2726bd-7e63-4fa6-87fa-98692219e0c7_min.mp4',
  },
  {
    id: 'glowing-snow-spray',
    title: 'Glowing Snow-Spray Extreme Snowboarding',
    category: 'Motion & Speed',
    destination: mediaEditorDestination('video-multi-shot'),
    prompt: 'Glowing Snow-Spray Extreme Snowboarding, cinematic 4K motion, dramatic lighting',
    poster: 'https://static-public-media.higgsfield.ai/katana-presets/ca5b7b18-27be-487c-9cd2-f31a745e7973.webp',
    video: 'https://static-public-media.higgsfield.ai/katana-presets/c9dd2917-0e56-4c10-a805-5ff4137182bc.mp4',
  },
  {
    id: 'interstellar-rings',
    title: '4K Interstellar Planetary Rings Horizon',
    category: 'Cinema & VFX',
    destination: mediaEditorDestination('text-to-video'),
    prompt: 'A breathtaking view in orbit above a vast ringed gas-giant planet glowing with swirling amber and teal storm bands, its icy rings.',
    poster: 'https://cdn.higgsfield.ai/8a939ef5-e085-4678-aac3-d1688a9810c8.webp',
    video: 'https://cdn.higgsfield.ai/user_3Bu8iUt8Z18vHzF7CZ97RTvmPwE/hf_20260622_203156_b3512a1f-3311-4cd0-8ee1-9e80d09f656a_min.mp4',
  },
  {
    id: 'fiery-speedforce',
    title: '4K Fiery Speedforce Energy Vortex',
    category: 'Motion & Speed',
    destination: mediaEditorDestination('text-to-video'),
    prompt: 'Style: 8K cinematic. Photorealistic — no 3D render, no game engine, no game-cutscene aesthetic. Cinematography: Pure unobstructed.',
    poster: 'https://cdn.higgsfield.ai/user_3BtgqLKXbGTRO6kN2doujsOccrj/hf_20260623_164618_3815ba7d-b6c5-444f-9574-205b270d97d1_thumbnail.webp',
    video: 'https://cdn.higgsfield.ai/user_3BtgqLKXbGTRO6kN2doujsOccrj/hf_20260623_164618_3815ba7d-b6c5-444f-9574-205b270d97d1_min.mp4',
  },
  {
    id: 'neon-street-walk',
    title: 'Neon Street Walk Cinematic Tracking Shot',
    category: 'Cinema & VFX',
    destination: mediaEditorDestination('image-to-video'),
    prompt: 'Cinematic tracking shot following a pink-haired protagonist walking through a rain-slicked neon night street, glowing shop signs reflecting on wet asphalt, anamorphic bokeh and 35mm film grain.',
    poster: 'https://static.higgsfield.ai/seedance-2.5/v2/showcase/showcase-1-thumbnail.webp',
    video: 'https://static.higgsfield.ai/seedance-2.5/v2/showcase/showcase-1.mp4',
  },
] as const;

export const ExploreSeedanceBanner = memo(function ExploreSeedanceBanner({ bannerConfig, onNavigate, onOpenCollection }: {
  bannerConfig?: ExploreSeedanceBannerConfig;
  onNavigate: (target: StudioDestination, prompt: string) => void;
  onOpenCollection: (id: string) => void;
}) {
  const { t, locale } = useI18n();
  const hubId = bannerConfig?.hubId || SEEDANCE_2_5_HUB_ID;
  const clips = useMemo(() => {
    if (!bannerConfig?.clips?.length) {
      return seedanceShowcaseClips.map(clip => ({ ...clip, prelocalized: false }));
    }
    return bannerConfig.clips
      .map(clip => {
        const poster = safePrismMediaUrl(clip.posterUrl);
        const video = safePrismMediaUrl(clip.videoUrl);
        if (!poster || !video) return null;
        return {
          id: clip.id,
          title: clip.title,
          category: clip.category,
          destination: mediaEditorDestination(clip.sceneId),
          prompt: clip.prompt,
          poster,
          video,
          prelocalized: true,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [bannerConfig?.clips]);
  const bannerRef = useRef<HTMLElement | null>(null);
  const marquee = useExploreMarquee(locale, SEEDANCE_LOCALE_NAMESPACES);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);

  useCardImpressions(bannerRef, SEEDANCE_2_5_HUB_ID, true, SEEDANCE_2_5_HUB_ID, id => {
    trackV2ElementViewed(
      { page: 'explore', area: 'explore_seedance', element: 'banner' },
      { viewKey: sanitizeSnakeEnum(id) },
    );
    return true;
  }, 'data-collection-banner');

  const reducedMotion = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const actionLabel = bannerConfig?.actionLabel || t('Use prompt');
  const openCollection = () => {
    reportCreativeClick('explore', 'explore_collection', 'open_collection', { collection: hubId });
    onOpenCollection(hubId);
  };

  const renderCard = (clip: typeof clips[number], index: number, clone: boolean) => {
    const playClip = !clone && marquee.inView && !reducedMotion && activeClipId === clip.id;
    return (
      <Button
        key={clone ? `${clip.id}-clone` : clip.id}
        type="button"
        variant="plain"
        className="om-fable-marquee-card"
        data-marquee-clone={clone ? 'true' : undefined}
        aria-hidden={clone || undefined}
        tabIndex={clone ? -1 : undefined}
        onPointerEnter={clone ? undefined : () => setActiveClipId(clip.id)}
        onPointerLeave={clone ? undefined : () => setActiveClipId(current => (current === clip.id ? null : current))}
        onFocus={clone ? undefined : () => setActiveClipId(clip.id)}
        onBlur={clone ? undefined : () => setActiveClipId(current => (current === clip.id ? null : current))}
        onClick={() => {
          trackV2ElementClicked(
            {
              page: 'explore',
              area: 'explore_seedance',
              element: 'try_prompt',
              template_id: sanitizeV2EntityId(clip.id),
              position: index + 1,
            },
            { studio: 'motion', workType: 'motion' },
          );
          onNavigate(clip.destination, clip.prompt);
        }}
      >
        <span className="om-fable-marquee-media">
          {playClip ? (
            <video
              src={clip.video}
              poster={clip.poster}
              autoPlay
              muted
              loop
              playsInline
              preload="metadata"
            />
          ) : (
            <img src={clip.poster} alt="" loading="lazy" decoding="async" />
          )}
        </span>
        <span className="om-fable-marquee-scrim" aria-hidden="true" />
        <span className="om-fable-marquee-play" aria-hidden="true">{actionLabel}</span>
        <span className="om-fable-marquee-caption" data-prism-clip-id={clone ? undefined : clip.id}>
          <strong data-prism-field={clone ? undefined : 'title'}>{clip.prelocalized ? clip.title : t(clip.title)}</strong>
          <span className="om-fable-marquee-chip" data-prism-field={clone ? undefined : 'category'}>{clip.prelocalized ? clip.category : t(clip.category)}</span>
        </span>
      </Button>
    );
  };

  return (
    <section ref={marquee.sectionRef} className="om-fable-marquee-banner" data-theme="seedance" data-prism-scope="featureBanners.seedance" aria-labelledby="explore-seedance-banner">
      <div className="om-fable-marquee-grid-bg" aria-hidden="true" />
      <header ref={bannerRef} data-collection-banner={hubId} className="om-fable-marquee-head">
        <div className="om-fable-marquee-center">
          <h2 id="explore-seedance-banner" tabIndex={-1} className="sr-only">{bannerConfig?.heading || 'Seedance 2.5'}</h2>
          <div className="om-fable-marquee-emblem" lang="en" aria-hidden="true">
            <span className="om-fable-marquee-emblem-main" data-prism-field="emblemMain">{bannerConfig?.emblemMain || 'SEEDANCE'}</span>
            <span className="om-fable-marquee-emblem-ver" data-prism-field="emblemVersion">{bannerConfig?.emblemVersion || '2.5'}</span>
          </div>
          <p className="om-fable-marquee-sub" data-prism-field="subtitle">
            {bannerConfig?.subtitle || t('The most capable video model yet! Generate cinematic 4K multi-shot films from a single prompt')}
          </p>
          <Button
            type="button"
            variant="plain"
            className="om-fable-marquee-cta"
            data-prism-field="ctaLabel"
            aria-label={t('View all') + ' · ' + (bannerConfig?.heading || 'Seedance 2.5')}
            onClick={openCollection}
          >
            {bannerConfig?.ctaLabel || t('Explore Seedance 2.5')}
          </Button>
        </div>
      </header>

      <ExploreMarqueeStage marquee={marquee} prevLabel={t('Previous')} nextLabel={t('Next')}>
        {clips.map((clip, index) => renderCard(clip, index, false))}
        {clips.map((clip, index) => renderCard(clip, index, true))}
      </ExploreMarqueeStage>
    </section>
  );
});
