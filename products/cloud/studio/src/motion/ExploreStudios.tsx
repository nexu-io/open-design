import { SectionErrorBoundary } from '../components/SectionErrorBoundary';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { Button } from 'open-design-ui/button';
import { HorizontalRail } from './HorizontalRail';
import { collectionFacet, industryCollection } from './templateCollections';
import { TemplateIndustryMenu } from './TemplateIndustryMenu';
import { SkillSubmissionLink } from './SkillSubmissionLink';
import { templateContributionUrl } from './templateContribution';
import { createPortal } from 'react-dom';
import { MediaTabsHost } from './MediaTabsHost';
import { memo, Suspense, useContext, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useExploreScrollRestore, useExploreSkillFilter, useExploreTemplateFilter, type ExploreViewState } from './exploreViewState';
import { exploreCommunities, findMediaStudio, findTechniqueStudio, type CreativeStudio, type ExploreCommunity, type MediaStudio } from '../../../shared/studio-catalog';
import type { GalleryTemplate, TemplatePage } from '../../../shared/catalog';
import { workspacePageHref, type ExploreFilters, type TemplateCollection } from './workspacePageRouting';
import { restoreWorkspaceSource, workspaceHistoryIndex, writeWorkspaceHistory, type WorkspaceSource } from '../utils/workspaceHistory';
import { ensureActiveLocaleNamespaces, useI18n } from '../i18n/I18n';
import { CoverPlaceholder } from '../components/ui/CoverPlaceholder';
import { Tab, TabPanel, Tabs, TabsList } from '../components/ui/Tabs';
import { ExploreCoverImage } from './ExploreCoverImage';
import { ExploreGridPreview } from './ExploreGridPreview';
import { creativeStudios, mediaEditorDestination, mediaLabels, motionStudio, scenesForStudio, studioScenes, type StudioDestination } from './creativeStudios';
import { sceneExamples, type SceneExample } from './sceneShowcase';
import { editingPresets, motionSkills, skillCategories, type SkillCategory, type MotionSkill } from './skillCatalog';
import { useWorkspaceChrome } from './WorkspaceChromeContext';
import { ExploreActionLabel, ExploreTemplateCard, TemplatePromptAction, useExploreTemplates, useExploreTemplateShelf, type ExploreTemplateFilter } from './ExploreTemplates';
import { ExploreFableGames, ExploreGameTemplates, ExploreSeedanceBanner, ModelCollection } from './ExploreStories';
import { StoryCard } from './ModelStoryGallery';
import { gptImageStory, seedanceStory } from './exploreModelStories';
import { ExploreSpotlight, featuredSceneIds } from './ExploreSpotlight';
import { MotionTemplateShelf } from './MotionTemplateShelf';
import { HomeGameShelf } from './HomeGameShelf';
import { HOME_COMMUNITY_I18N_NAMESPACES, HOME_COMMUNITY_PATH } from './homeRoutes';
import { lazyWithChunkReload } from '../utils/chunkReload';
import { useInRouterContext, useLocation } from 'react-router';
import { ExploreBlackFridaySpotlight } from './ExploreBlackFridaySpotlight';
import type { ExploreCampaign } from './campaignAttribution';
import { SkillMedia } from './SkillMedia';
import { ExploreShelf } from './ExploreShelf';
import { TemplateCoverArrow, TemplateGalleryCard, TemplatePoster, TopBrandsLabel } from './TemplateGalleryCard';
import { useMediaCatalog } from './useMediaCatalog';
import { destinationTarget, reportCreativeClick, type CreativeTarget } from './exploreTracking';
import { skillCategoryId } from './pageTracking';
import { optionId, send, slugField } from './reporting';
import { trackV2ElementClicked } from './trackingV2';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import type { DesignTabId } from '../design/scenes/DesignSceneTabs';
import type { ScenarioId } from '../../../shared/scenarios';
import { communityGames, coverUrl, genreLabels } from './game/gameCatalogRuntime';
import { localizedGameTitle } from './game/gameSuperAgent';
import { SiteFooter } from './SiteFooter';
import { resolveExplorePageSections, resolveExploreVisualAttrs, useExplorePageConfig } from './explorePageClient';
import '../../../packages/design-system/studio/discovery.css';
import './sceneDiscovery.css';
import { RiArrowLeftLine, RiArrowRightLine, RiArrowRightUpLine } from 'open-design-ui/icons';

// Home-only blocks load with the page that shows them, keeping model-hub catalogs and the game feed out of Explore's static graph.
const HomeLanding = lazyWithChunkReload(() => import('./HomeLanding').then(m => ({ default: m.HomeLanding })));
const HomeCommunity = lazyWithChunkReload(async () => {
  const [page] = await Promise.all([
    import('./HomeCommunity'),
    ensureActiveLocaleNamespaces(HOME_COMMUNITY_I18N_NAMESPACES).catch(() => {}),
  ]);
  return { default: page.HomeCommunity };
});
// Below-the-fold and tab-specific Explore sections load lazily so designClient and gameCommunityText stay out of Explore's initial bundle.
const HomeDesignShelf = lazyWithChunkReload(() => import('../design/scenes/HomeDesignShelf').then(m => ({ default: m.HomeDesignShelf })));
const ExploreDesignSection = lazyWithChunkReload(() => import('../design/scenes/ExploreDesignSection').then(m => ({ default: m.ExploreDesignSection })));
const GameCommunityExploreSection = lazyWithChunkReload(() => import('./game/GameCommunityExploreSection').then(m => ({ default: m.GameCommunityExploreSection })));
const NewsColumn = lazyWithChunkReload(() => import('./HomeNews').then(m => ({ default: m.NewsColumn })));

/** Defer fetching the ~880 KB community news chunk until the bottom section approaches the viewport. */
function DeferredNewsColumn({ onOpen, onViewAll }: { onOpen: () => void; onViewAll: () => void }) {
  const placeholderRef = useRef<HTMLElement | null>(null);
  const [shouldLoad, setShouldLoad] = useState(() => typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    if (shouldLoad) return;
    const node = placeholderRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return setShouldLoad(true);
    const rect = node.getBoundingClientRect();
    const viewportHeight = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 900;
    // In headless DOM environments without layout (happy-dom/jsdom) rects are 0x0 and IO never fires.
    if ((rect.width === 0 && rect.height === 0) || rect.top <= viewportHeight + 600) {
      setShouldLoad(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      setShouldLoad(true);
      observer.disconnect();
    }, { rootMargin: '600px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [shouldLoad]);

  const placeholder = (
    <section
      ref={placeholderRef}
      className="om-home-card om-home-news"
      aria-labelledby="om-home-news-title"
      style={{ minHeight: 220 }}
    />
  );
  if (!shouldLoad) return placeholder;
  return <Suspense fallback={placeholder}><NewsColumn onOpen={onOpen} onViewAll={onViewAll} /></Suspense>;
}

type ExploreArea = Parameters<typeof reportCreativeClick>[1];
const track = (area: ExploreArea, element: Parameters<typeof reportCreativeClick>[2], target: CreativeTarget = {}) => reportCreativeClick('explore', area, element, target);
/** Feed cards in the main feed report as explore_feed; cards inside a Studio section report that section as the collection. */
const cardArea = (section: string): { area: ExploreArea; collection?: string } => section === 'feed' ? { area: 'explore_feed' } : { area: 'explore_collection', collection: section };

function templateShelfTarget(value: ExploreTemplateFilter | null) {
  if (!value || value === 'all') return { collection_id: 'all' };
  const selectedFacet = collectionFacet(value);
  return {
    ...slugField('collection_id', value),
    ...(selectedFacet ? { filter_group: selectedFacet.key, ...optionId(selectedFacet.value) } : {}),
  };
}

const templateVideoDestination = mediaEditorDestination('text-to-video');
const deprecatedDiscoveryIds = new Set<string>(['3d', 'shorts', 'explainer', 'marketing']);
const discoveryStudios = [motionStudio, ...creativeStudios.filter(s => s.surface !== 'editor' && s.id !== 'game' && !deprecatedDiscoveryIds.has(s.id))];
const mediaCollections = {
  image: { title: 'Image creation', description: 'Create an image from a description or edit a reference image.' },
  video: { title: 'Cinematic shots', description: 'Create a video shot from text or bring a still frame to life.' },
  audio: { title: 'Music and voiceover', description: 'Set a mood with music or turn a script into voiceover.' },
} as const;
const featuredStudios = [
  ['game', findTechniqueStudio('game')!],
  ['motion', motionStudio],
  ['cinema', findMediaStudio('cinema')!],
] as const;
const featuredGames = [
  'community-brushwild', 'community-crosstown', 'community-cloud-stunt-3d',
  'community-voidlight-depths', 'community-er-6-terrain-explorer', 'community-cinderwatch',
]
  .flatMap(id => communityGames.filter(game => game.id === id));
const featuredMotion = [
  'openmotion-isometric-card-flight', 'openmotion-nova-intro', 'openmotion-cinematic-logo',
  'openmotion-surreal-3d-poster', 'openmotion-bubble-field', 'openmotion-storybook-myth',
]
  .flatMap(id => motionSkills.filter(skill => skill.id === id));
const featuredCinema = ['text-to-video', 'video-camera-control', 'video-multi-shot', 'image-to-video'] as const;

const templatePreviewLimit = 8;
const skillFilters = [['all', 'All'], ...skillCategories.map(category => [category, category] as const)] as const;
/** Round-robin covered Skills across categories so the four-column preview fills two complete rows. */
const coveredByCategory = skillCategories.map(category => motionSkills.filter(skill => skill.category === category && skill.cover?.poster));
const featuredSkills = Array.from({ length: Math.max(...coveredByCategory.map(list => list.length)) }, (_, round) =>
  coveredByCategory.flatMap(list => list[round] ?? [])).flat().slice(0, templatePreviewLimit);

type ExploreProps = {
  campaign: ExploreCampaign;
  viewStateRef?: RefObject<ExploreViewState>;
  homeBriefRef?: RefObject<string>;
  initialTemplateCollection?: TemplateCollection | null;
  onSkill: (id: string) => void;
  onChooseStudio: (studio: CreativeStudio) => void;
  onOpenMotionEditor: () => void;
  motionEditorDisabled: boolean;
  onNavigate: (target: StudioDestination, prompt?: string) => void;
  onModel: (id: string) => void;
  onModelHub: (id: string) => void;
  onCreators: (trigger: HTMLElement) => void;
  onOpenBlackFriday: (trigger: HTMLButtonElement) => void;
  onBrandKit?: () => void;
  onMcp?: (client?: 'claude', example?: string) => void;
  onSelectDesignScene?: (scene: DesignTabId) => void;
  onOpenDesignProject?: (projectId: string) => void;
  onStartScenario?: (id: ScenarioId) => void;
  onOpenScenarioHub?: () => void;
  onOpenGameStudio?: (gameId?: string, view?: 'templates' | 'news') => void;
  onBuildGameInSuperAgent?: (prompt?: string) => void;
  /** Opens a new Super Agent chat in its default mode. */
  onOpenAgent?: () => void;
  onMarkGridCheckoutReturn?: (entryId: string) => void;
  active: boolean;
  filters: ExploreFilters;
};

const FeedCard = memo(function FeedCard({ title, action, badge, studioLabel, description, poster, posterPosition, credit, onClick, sceneId, skillId, coverArrow, children }: {
  title: string; action?: 'Use this prompt' | 'Use Skill'; badge?: string; studioLabel?: string; description: string; poster?: string; posterPosition?: string; credit?: string; onClick: () => void; sceneId?: string;
  children?: ReactNode; skillId?: string; coverArrow?: boolean;
}) {
  const summary = <span className="om-feed-card-description">{description}</span>;
  return <Button variant="plain" className="om-scene-tile" data-scene={sceneId} data-skill-id={skillId} onClick={onClick}>
    <span className="om-scene-tile-art">
      {sceneId && <ExploreCoverImage src={poster} position={posterPosition} />}{children}
      {coverArrow && <span className="om-gallery-card-bottom om-feed-cover-arrow"><TemplateCoverArrow /></span>}
    </span>
    <span className="om-feed-template-copy">
      {credit && <small className="om-explore-credit">{credit}</small>}
      <span className="om-feed-card-title">
        <strong>{title}</strong>
        {badge && <span className="om-feed-skill-badge">{badge}</span>}
      </span>
      {studioLabel ? <span className="om-feed-card-meta"><span className="om-feed-card-label">{studioLabel}</span>{summary}</span> : summary}
      {action && <span className="om-nav-item om-feed-prompt-action"><ExploreActionLabel label={action} /></span>}
    </span>
  </Button>;
});

const SceneFeedCard = memo(function SceneFeedCard({ target, example, section, onNavigate, community, compact }: {
  target: StudioDestination; example: SceneExample; section: string; onNavigate: ExploreProps['onNavigate']; community?: string; compact?: boolean;
}) {
  const { t } = useI18n();
  const { scene, studio } = target;
  const handleClick = useCallback(() => {
    const { area, collection } = cardArea(section);
    track(area, 'open_scene', { ...destinationTarget(target), collection, community });
    onNavigate(target, t(example.prompt));
  }, [community, example.prompt, onNavigate, section, t, target]);
  // Name the top tab the card opens, matching the navigation it highlights.
  const destinationLabel = target.landing || target.mediaTab ? t(mediaLabels[studio.surface === 'media' ? studio.primaryModality : scene.modality]) : t(studio.title);
  return <FeedCard sceneId={scene.id} action={compact ? undefined : 'Use this prompt'} title={t(example.title)} coverArrow={compact && section === 'feed'}
    studioLabel={['cinema', 'design', 'feed'].includes(section) ? undefined : destinationLabel + ' · ' + t(scene.label)}
    description={t(scene.hint)} poster={example.poster} posterPosition={example.posterPosition} credit={example.credit}
    onClick={handleClick} />;
});

const threeDCardDescriptions: Partial<Record<string, string>> = {
  'three-js': 'Rotate a globe or product and show it from different camera angles.',
  'babylon-js': 'Light a product turntable and move the camera smoothly.',
  lume: 'Float cards or objects in 3D with lighting and camera movement.',
  blender: 'Animate a character with anticipation and follow-through.',
  'openmotion-isometric-card-flight': 'Fly in tilted UI cards, then straighten and enlarge the main screen.',
  'openmotion-surreal-3d-poster': 'Reveal a product among drifting clay shapes with oversized type behind it.',
};

const SkillFeedCard = memo(function SkillFeedCard({ skill, section, onSkill, community, position }: {
  skill: MotionSkill; section: string; onSkill: ExploreProps['onSkill']; community?: string; position?: number;
}) {
  const { t } = useI18n();
  const onSkillsShelf = section === 'skills';
  const description = section === '3d' ? threeDCardDescriptions[skill.id] ?? skill.tagline : skill.tagline;
  const handleClick = useCallback(() => {
    const { area, collection } = cardArea(section);
    trackV2ElementClicked(
      { page: 'explore', area: 'explore_feed', element: 'open_detail', option_value: sanitizeSnakeEnum(skill.id), ...(position ? { position } : {}) },
      { studio: 'motion', workType: 'motion' },
    );
    track(area, 'open_skill', { skill: skill.id, collection, community });
    onSkill(skill.id);
  }, [community, onSkill, position, section, skill.id]);
  return <FeedCard title={t(skill.title)} badge={onSkillsShelf ? undefined : 'Skill'} action={section === 'feed' ? 'Use Skill' : undefined} description={t(description)}
    skillId={skill.id} onClick={handleClick}>
    <SkillMedia skill={skill} brandedFallback />
  </FeedCard>;
});

const ShelfTemplateCard = memo(function ShelfTemplateCard({
  template,
  brandCredit,
  onSelect,
}: {
  template: GalleryTemplate;
  brandCredit: boolean;
  onSelect: (template: GalleryTemplate, trigger: HTMLButtonElement) => void;
}) {
  return <TemplateGalleryCard template={template} brandedFallback
    brandCredit={brandCredit} creditAboveTitle onSelect={onSelect} />;
});

function CommunitySpotlight({ community, skill, onChooseStudio }: {
  community: ExploreCommunity; skill: MotionSkill | undefined; onChooseStudio: ExploreProps['onChooseStudio'];
}) {
  const { t } = useI18n();
  const lead = creativeStudios.find(studio => studio.id === community.studios[0])!;
  return <section className="om-discovery-hero" aria-label={t(community.label)}>
    <div className="om-community-hero-art"><ExploreCoverImage src={skill?.cover?.poster} eager /></div>
    <div className="om-discovery-hero-copy"><span>{t('Communities')}</span><h2>{t(community.label)}</h2>
      <p>{t(community.description)}</p><Button size="sm" variant="ghost" className="om-button h-auto" data-primary="media" onClick={() => { track('explore_spotlight', 'open_studio', { studio: lead.id, community: community.id }); onChooseStudio(lead); }}>{t(lead.title)}<RiArrowRightLine size={16} /></Button>
    </div>
  </section>;
}

const TemplateSpotlight = memo(function TemplateSpotlight({ item, onTry }: { item: GalleryTemplate; onTry: (prompt: string) => void }) {
  const { t } = useI18n(), { openLibrary } = useWorkspaceChrome();
  const credit = item.authorName || item.author || item.brand;
  return <article className="om-featured-template"><Button variant="plain" className="om-featured-open" aria-label={t('Preview template {title}', { title: item.title })}
    onClick={event => { track('explore_featured', 'open_template', { template: item.id }); openLibrary(event.currentTarget, item); }}>
    <div className="om-featured-cover"><TemplatePoster key={item.id} template={item} eager brandedFallback /></div>
    <div className="om-featured-caption"><span className="om-feed-card-label">{t('Community template')}</span>
      {credit && <small className="om-explore-credit">{credit}</small>}
      <strong>{item.title}<RiArrowRightUpLine size={22} /></strong>
    </div>
  </Button><TemplatePromptAction item={item} onTry={prompt => { track('explore_featured', 'try_prompt', { template: item.id }); onTry(prompt); }} /></article>;
});

const StudioCollection = memo(function StudioCollection({ active, studio, medium, homePreview, onChooseStudio, onSkill, onNavigate, onSelectDesignScene, onOpenDesignProject }: {
  active: boolean; studio: CreativeStudio; medium: ExploreFilters['medium']; homePreview: boolean;
} & Pick<ExploreProps, 'onChooseStudio' | 'onSkill' | 'onNavigate' | 'onSelectDesignScene' | 'onOpenDesignProject'>) {
  const { t } = useI18n();
  const community = exploreCommunities.find(item => item.studios[0] === studio.id);
  let description: string;
  let cards: ReactNode[];
  let title: string;
  if (studio.surface === 'media') {
    const collection = mediaCollections[studio.primaryModality];
    title = collection.title;
    description = collection.description;
    cards = scenesForStudio(studio).filter(scene => !medium || medium === scene.modality).flatMap(scene => {
      const target = mediaEditorDestination(scene);
      const examples = studio.id === 'design' ? sceneExamples[scene.id] : sceneExamples[scene.id].slice(0, 1);
      return examples.map(example => <SceneFeedCard key={scene.id + '/' + example.title} section={studio.id}
        target={target} example={example} onNavigate={onNavigate} compact={homePreview} />);
    });
  } else {
    if (medium && medium !== 'video') return null;
    title = community?.label ?? studio.title;
    description = studio.surface === 'editor' ? 'Animate type and shapes, then edit their timing on the timeline.' : community?.description ?? studio.briefHint;
    const techniques = studio.surface === 'techniques' ? studio.techniques : community?.source === 'templates' ? community.skills : [];
    cards = techniques.slice(0, templatePreviewLimit).flatMap(id => {
      const skill = motionSkills.find(item => item.id === id);
      return skill ? [<SkillFeedCard key={id} section={studio.id} skill={skill} onSkill={onSkill} />] : [];
    });
  }
  if (!cards.length) return null;
  // Image and video generation open the unified Create editors; HTML design work keeps Design Studio as its own collection.
  const imageEditor = studio.id === 'design' ? mediaEditorDestination('text-to-image') : null;
  const videoEditor = studio.id === 'cinema' ? mediaEditorDestination('text-to-video') : null;
  const mediaEditor = imageEditor ?? videoEditor;
  const openCollection = () => {
    if (mediaEditor) { track('explore_collection', 'open_scene', { ...destinationTarget(mediaEditor), collection: imageEditor ? 'image' : 'video' }); onNavigate(mediaEditor); return; }
    track('explore_collection', 'open_studio', { studio: studio.id, collection: studio.id });
    onChooseStudio(studio);
  };
  const collection = <section className="om-studio-collection" aria-label={t(title)} data-studio={imageEditor ? 'image' : videoEditor ? 'video' : studio.id}>
    <header className="om-discovery-heading"><div><h2>{t(title)}</h2><p className="om-muted">{t(description)}</p></div>
      {!homePreview && <Button size="sm" variant="ghost" className="om-button h-auto" onClick={openCollection}>{t(imageEditor ? mediaLabels.image : videoEditor ? mediaLabels.video : studio.title)}<RiArrowRightLine size={16} /></Button>}
    </header>
    {homePreview ? <ExploreGridPreview cards={cards} sectionLabel={title} onViewAll={openCollection} />
      : <HorizontalRail label={title} viewportClassName={imageEditor ? 'om-image-creation-cards' : 'om-studio-collection-cards'}>{cards}</HorizontalRail>}
  </section>;
  if (!imageEditor || !onSelectDesignScene || !onOpenDesignProject) return collection;
  return <>{collection}
    <section className="om-studio-collection" aria-label={t(studio.title)} data-studio={studio.id}>
      <header className="om-discovery-heading"><div><h2>{t(studio.title)}</h2></div>
        <Button size="sm" variant="ghost" className="om-button h-auto" onClick={() => { track('explore_collection', 'open_studio', { studio: studio.id, collection: studio.id }); onChooseStudio(studio); }}>{t(studio.title)}<RiArrowRightLine size={16} /></Button>
      </header>
      <Suspense fallback={null}>
        <ExploreDesignSection active={active} onSelectDesignScene={onSelectDesignScene} onOpenProject={onOpenDesignProject} />
      </Suspense>
    </section>
  </>;
});

function FeaturedStudios({ onOpenGame, onSkill, onNavigate, onChooseStudio }: {
  onOpenGame: (id: string) => void;
} & Pick<ExploreProps, 'onSkill' | 'onNavigate' | 'onChooseStudio'>) {
  const { t, locale } = useI18n();
  const gamesEnabled = useCloudFeatureEnabled('gameStudio');
  const studios = featuredStudios.filter(([id]) => gamesEnabled || id !== 'game');
  const cards = {
    game: featuredGames.map((game, index) => <StoryCard key={game.id}
      title={localizedGameTitle(game, locale)} poster={coverUrl(game) ?? ''} labels={[t(genreLabels[game.genre], undefined, 'game genre')]} coverCaption tryGame
      onClick={() => {
        const gameEntityId = sanitizeV2EntityId(game.id);
        trackV2ElementClicked(
          {
            page: 'explore',
            area: 'explore_collection',
            element: 'open',
            ...(gameEntityId ? { work_id: gameEntityId, template_id: gameEntityId } : {}),
            position: index + 1,
            option_value: 'featured_studios',
          },
          { studio: 'game', workType: 'game' },
        );
        onOpenGame(game.id);
      }} />),
    motion: featuredMotion.map(skill => <StoryCard key={skill.id}
      title={skill.title} poster={skill.cover?.poster ?? ''} labels={[t(skill.category)]} coverCaption onClick={() => {
        track('explore_collection', 'open_skill', { skill: skill.id, collection: 'featured_studios' });
        onSkill(skill.id);
      }} />),
    cinema: featuredCinema.map(scene => {
      const target = mediaEditorDestination(scene);
      const example = sceneExamples[scene][0];
      return <StoryCard key={scene} title={example.title} poster={example.poster} position={example.posterPosition}
        credit={example.credit} creditUrl={example.creditUrl} labels={[t(target.scene.label)]} coverCaption onClick={() => {
          track('explore_collection', 'open_scene', { ...destinationTarget(target), collection: 'featured_studios' });
          onNavigate(target, t(example.prompt));
        }} />;
    }),
  };

  return <section aria-labelledby="explore-featured-studios">
    <Tabs defaultValue={gamesEnabled ? 'game' : 'motion'} className="om-explore-shelf">
      <header className="om-discovery-heading"><h2 id="explore-featured-studios">{t('Featured studios')}</h2></header>
      <HorizontalRail label="Featured studios" className="om-category-strip" viewportClassName="om-category-strip-viewport" plainArrows>
        <TabsList className="om-category-strip-track bg-transparent" aria-labelledby="explore-featured-studios">
          {studios.map(([id, studio]) => <Tab key={id} value={id} className="om-button om-filter-pill h-ctl font-medium">{t(studio.title)}</Tab>)}
        </TabsList>
      </HorizontalRail>
      {studios.map(([id, studio]) => <TabPanel key={id} value={id} className="om-route-surface">
        <ExploreGridPreview cards={cards[id]} sectionLabel={studio.title} className="om-explore-cover-preview om-explore-studio-preview" onViewAll={() => {
          if (id === 'cinema') { const target = mediaEditorDestination('text-to-video'); track('explore_collection', 'open_scene', { ...destinationTarget(target), collection: 'featured_studios' }); onNavigate(target); return; }
          track('explore_collection', 'open_studio', { studio: studio.id, collection: 'featured_studios' });
          onChooseStudio(studio);
        }} />
      </TabPanel>)}
    </Tabs>
  </section>;
}

const ExploreSkillsShelf = memo(function ExploreSkillsShelf({ home, onSkill, viewStateRef }: { home: boolean; onSkill: ExploreProps['onSkill']; viewStateRef?: ExploreProps['viewStateRef'] }) {
  const { openSkills } = useWorkspaceChrome();
  const [skillFilter, setSkillFilter] = useExploreSkillFilter(viewStateRef);
  const shelfSkills = (skillFilter === 'all' ? featuredSkills : motionSkills.filter(skill => skill.category === skillFilter)).slice(0, templatePreviewLimit);
  return (
    <ExploreShelf title="Skills" categoriesLabel="Skill category" categories={skillFilters} selected={skillFilter} plainCategoryArrows animateSelection={home}
      onCategory={next => {
        trackV2ElementClicked(
          {
            page: 'explore',
            area: 'explore_feed',
            element: 'category_select',
            option_value: next === 'all' ? 'all' : skillCategoryId(next),
          },
          { studio: 'motion', workType: 'motion' },
        );
        send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'skill_category', ...(next === 'all' ? {} : { skill_category: skillCategoryId(next) }) });
        setSkillFilter(next);
      }}
      extraAction={<SkillSubmissionLink explore />}>
      <ExploreGridPreview className="om-explore-skills-preview" sectionLabel="Skills" onViewAll={trigger => {
        trackV2ElementClicked(
          {
            page: 'explore',
            area: 'explore_feed',
            element: 'view_all',
            option_value: skillFilter === 'all' ? 'skills' : skillCategoryId(skillFilter),
          },
          { studio: 'motion', workType: 'motion' },
        );
        send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'open_skills', ...(skillFilter === 'all' ? {} : { skill_category: skillCategoryId(skillFilter) }) });
        openSkills(skillFilter === 'all' ? null : skillFilter, trigger);
      }} cards={shelfSkills.map((skill, index) => <SkillFeedCard key={skill.id} skill={skill} section="skills" position={index + 1} onSkill={onSkill} />)} />
    </ExploreShelf>
  );
});

function ExploreCollection({ community, firstPages, blackFridayHero, ...props }: ExploreProps & { firstPages: Map<string, TemplatePage>; community?: ExploreCommunity; blackFridayHero: boolean }) {
  const { t, locale } = useI18n();
  const gamesEnabled = useCloudFeatureEnabled('gameStudio');
  const workflowsEnabled = useCloudFeatureEnabled('workflows');
  const openAdsEnabled = useCloudFeatureEnabled('openAds');
  const opentvCloudEnabled = useCloudFeatureEnabled('opentvCloud');
  const { active, onNavigate, onChooseStudio, onSkill, filters, onOpenGameStudio, onBuildGameInSuperAgent } = props;
  const { openLibrary } = useWorkspaceChrome();
  const [templateFilter, setTemplateFilter] = useExploreTemplateFilter(props.viewStateRef, props.initialTemplateCollection);
  const specialty = community?.source === 'techniques' ? findTechniqueStudio(community.studio) : undefined;
  const skillIds = specialty?.techniques ?? (community?.source === 'templates' ? community.skills : undefined);
  const skills = skillIds ? skillIds.flatMap(id => motionSkills.filter(skill => skill.id === id)) : editingPresets;
  const medium = community ? null : filters.medium;
  const home = !community && !medium;
  const showTemplateSpotlight = Boolean(community) && !blackFridayHero;
  const showModelStories = !community && medium !== 'audio';
  const gateway = useMediaCatalog(active && showModelStories);
  const scenes = studioScenes.filter(scene => (!medium || scene.modality === medium) && (!community ||
    (community.source === 'templates' && community.scenes.some(id => id === scene.id))));
  const showMotion = !medium || medium === 'video';
  const showTemplates = showMotion && !specialty;
  const shelfPreviewLimit = home ? 12 : templatePreviewLimit;
  const firstPageLimit = home ? shelfPreviewLimit : community ? templatePreviewLimit : templatePreviewLimit + 2;
  const templates = useExploreTemplates(community?.source === 'techniques' ? undefined : community?.category ?? 'all', locale, { limit: firstPageLimit, firstPages });
  const showShelves = !community && showMotion;
  const shelf = useExploreTemplateShelf(templateFilter, locale, showShelves, active, templates, shelfPreviewLimit);
  const shelfItems = shelf.items;
  const facet = collectionFacet(shelf.collection);
  const firstTemplatePage = templates.pages[0];
  const firstPage = firstTemplatePage?.items ?? [];
  const featuredTemplate = medium ? undefined : firstPage[0];
  const initialTemplateError = templates.error && !firstTemplatePage;
  const communityId = community?.id;
  const viewCommunityTemplates = (trigger: HTMLButtonElement) => {
    track('explore_feed', 'view_all_templates', { community: communityId });
    openLibrary(trigger);
  };
  const tryVideoPrompt = useCallback((prompt: string) => onNavigate(templateVideoDestination, prompt), [onNavigate]);
  const handleCommunityTemplateOpen = useCallback((item: GalleryTemplate) => {
    track('explore_feed', 'open_template', { template: item.id, community: communityId });
  }, [communityId]);
  const handleCommunityTemplateTry = useCallback((prompt: string, item?: GalleryTemplate) => {
    track('explore_feed', 'try_prompt', { template: item?.id, community: communityId });
    tryVideoPrompt(prompt);
  }, [communityId, tryVideoPrompt]);
  const shelfCollection = shelf.collection;
  const handleSelectShelfTemplate = useCallback((template: GalleryTemplate, trigger: HTMLButtonElement) => {
    trackV2ElementClicked(
      {
        page: 'explore',
        area: 'explore_feed',
        element: 'open_template',
        template_id: sanitizeV2EntityId(template.id),
        option_value: sanitizeSnakeEnum(shelfCollection ?? undefined),
      },
      { studio: 'motion', workType: 'motion' },
    );
    send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'open_template', ...slugField('template_id', template.id), ...(shelfCollection ? templateShelfTarget(shelfCollection) : {}) });
    openLibrary(trigger, template);
  }, [openLibrary, shelfCollection]);
  const sceneCards = scenes.filter(scene => community || medium || !featuredSceneIds.includes(scene.id)).map(scene => {
    return <SceneFeedCard key={scene.id} section="feed" target={mediaEditorDestination(scene)} example={sceneExamples[scene.id][0]}
      onNavigate={onNavigate} community={communityId} compact={home} />;
  });
  const skillCards = community && showMotion ? skills.map(skill => <SkillFeedCard key={skill.id} section="feed" skill={skill}
    onSkill={onSkill} community={communityId} />) : [];
  const templateCard = (item: GalleryTemplate) => <ExploreTemplateCard key={item.id} item={item}
    onOpen={handleCommunityTemplateOpen} onTry={home ? undefined : handleCommunityTemplateTry} />;
  const feedStart = showTemplateSpotlight && featuredTemplate ? 1 : 0;
  const firstTemplates = showTemplates ? firstPage.slice(feedStart).map(templateCard) : [];

  // Reserve the template slots so the scene and Skill beside each one stay in place on first load.
  if (showTemplates && templates.loading && !firstTemplatePage) {
    for (let i = 0; i < Math.max(sceneCards.length, skillCards.length, 1); i++) {
      firstTemplates.push(<div key={'pending-' + i} className="om-gallery-card" aria-hidden="true"><CoverPlaceholder className="om-feed-template-placeholder" /></div>);
    }
  }
  const firstGroup: ReactNode[] = [];
  for (let i = 0; i < Math.max(sceneCards.length, firstTemplates.length, skillCards.length); i++) {
    firstGroup.push(...[firstTemplates[i], sceneCards[i], skillCards[i]].filter(Boolean));
  }
  const openGameStudio = useCallback((gameId?: string, view?: 'templates' | 'news') => {
    track('explore_featured', 'open_studio', { studio: 'game' });
    if (onOpenGameStudio) {
      onOpenGameStudio(gameId, view);
      return;
    }
    const studio = findTechniqueStudio('game');
    if (studio) onChooseStudio(studio);
  }, [onChooseStudio, onOpenGameStudio]);
  const openGameCommunity = useCallback(() => {
    trackV2ElementClicked(
      {
        page: 'explore',
        area: 'explore_featured',
        element: 'open',
        option_value: 'game_community',
        nav_target: 'studio',
      },
      { studio: 'game', workType: 'game' },
    );
    if (onOpenGameStudio) {
      onOpenGameStudio(undefined, 'news');
      return;
    }
    const studio = findTechniqueStudio('game');
    if (studio) onChooseStudio(studio);
  }, [onChooseStudio, onOpenGameStudio]);
  const openGameInSuperAgent = useMemo(() => onBuildGameInSuperAgent
    ? () => {
        track('explore_featured', 'open_studio', { studio: 'game', navTarget: 'super_agent' });
        onBuildGameInSuperAgent();
      }
    : undefined, [onBuildGameInSuperAgent]);
  const studioSection = (studio: CreativeStudio) => <StudioCollection key={studio.id} active={active} studio={studio} medium={medium}
    homePreview={home}
    onSelectDesignScene={home ? undefined : props.onSelectDesignScene} onOpenDesignProject={home ? undefined : props.onOpenDesignProject}
    onNavigate={onNavigate} onChooseStudio={onChooseStudio} onSkill={onSkill} />;
  const initialLoading = templates.loading && !firstTemplatePage;
  const feedLoading = templates.loading && (medium || firstTemplatePage);
  const feedError = templates.error && (!showTemplateSpotlight || !initialTemplateError);
  const feedEmpty = !templates.error && !templates.loading && !firstPage.length;
  const templateError = <div className="om-discovery-empty"><span>{t('Templates could not be loaded.')}</span><Button size="sm" variant="ghost" className="om-button h-auto" onClick={templates.retry}>{t('Retry')}</Button></div>;
  const showFeatureSplit = showTemplateSpotlight && Boolean(featuredTemplate || initialTemplateError || initialLoading);
  return <>
    {!medium && <div className="om-explore-features" data-split={showFeatureSplit}>
      {community ? <CommunitySpotlight community={community} skill={skills[0]} onChooseStudio={onChooseStudio} /> :
        blackFridayHero ? <ExploreBlackFridaySpotlight active={active} onOpenBlackFriday={props.onOpenBlackFriday} onNavigate={onNavigate}
          onOpenMotionEditor={props.onOpenMotionEditor} motionEditorDisabled={props.motionEditorDisabled} onModelHub={props.onModelHub} onOpenGame={openGameStudio} /> :
        <ExploreSpotlight active={active} onOpenBlackFriday={props.onOpenBlackFriday} onNavigate={onNavigate}
          onOpenMotionEditor={props.onOpenMotionEditor} motionEditorDisabled={props.motionEditorDisabled} onModelHub={props.onModelHub} onStartScenario={props.onStartScenario}
          onOpenGameStudio={openGameStudio} onBuildGameInSuperAgent={openGameInSuperAgent} />}
      {showTemplateSpotlight && featuredTemplate && <TemplateSpotlight item={featuredTemplate} onTry={tryVideoPrompt} />}
      {showTemplateSpotlight && initialTemplateError && templateError}
      {showTemplateSpotlight && initialLoading && <CoverPlaceholder className="om-featured-template-skeleton" />}
    </div>}
    {home && <>
      {gamesEnabled && <>
      <ExploreGameTemplates onOpenGame={openGameStudio} />
      <Suspense fallback={null}><GameCommunityExploreSection onOpen={openGameCommunity} /></Suspense>
      <ExploreFableGames onOpenGame={openGameStudio} onOpenCollection={props.onModelHub} />
      </>}
    </>}
    {showModelStories && medium !== 'image' && <ModelCollection story={seedanceStory} gateway={gateway} onNavigate={onNavigate} onModel={props.onModel} />}
    {home && studioSection(findMediaStudio('design')!)}
    {showModelStories && medium !== 'video' && <ModelCollection story={gptImageStory} gateway={gateway} onNavigate={onNavigate} onModel={props.onModel} />}
    {home && <FeaturedStudios onOpenGame={openGameStudio} onSkill={onSkill} onNavigate={onNavigate} onChooseStudio={onChooseStudio} />}
    <section className="om-explore-feed" aria-labelledby="om-feed-heading">
      <header className="om-discovery-heading">
        <div><h2 id="om-feed-heading">{t(community?.id === '3d-motion' ? '3D techniques' : 'Communities')}</h2>
          {specialty && <p className="om-muted">{t(specialty.briefHint)}</p>}
        </div>
        {!home && showTemplates && <div className="om-control-row">
          <Button size="sm" type="button" variant="secondary" className="om-button" onClick={event => viewCommunityTemplates(event.currentTarget)}>{t('View all templates')}<RiArrowRightLine size={16} /></Button>
          <Button size="sm" type="button" variant="secondary" className="om-button" onClick={event => { track('explore_feed', 'creators', { community: communityId }); props.onCreators(event.currentTarget); }}>{t('Creators')}<RiArrowRightLine size={16} /></Button>
        </div>}
      </header>
      {home ? <ExploreGridPreview cards={firstGroup} sectionLabel="Communities" fullRows={2} onViewAll={viewCommunityTemplates} />
        : <div className="om-feed-group">{firstGroup}</div>}
      {showTemplates && (feedLoading || feedError || feedEmpty) && <div className="om-feed-status">
        {feedLoading && <div className="om-feed-loading" aria-label={t('Loading templates…')} role="status">{[0, 1, 2].map(n => <CoverPlaceholder key={n} />)}</div>}
        {feedError && templateError}
        {feedEmpty && <span className="om-muted">{t('No templates available. Open the library or try again later.')}</span>}
      </div>}
    </section>
    {showShelves && <>
      <ExploreShelf title="Templates" categoriesLabel="Template categories" categories={shelf.categories} selected={templateFilter} plainCategoryArrows animateSelection={home}
        filters={(!home || facet?.key === 'industries') && <TemplateIndustryMenu portal industries={shelf.industries} selected={facet?.key === 'industries' ? [facet.value] : undefined}
          onSelect={value => {
            const next = value ? industryCollection(value) : 'all';
            trackV2ElementClicked(
              {
                page: 'explore',
                area: 'explore_feed',
                element: 'filter',
                option_value: sanitizeSnakeEnum(value ?? 'all'),
              },
              { studio: 'motion', workType: 'motion' },
            );
            send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'category_select', filter_group: 'industries', ...(value ? optionId(value) : { filter_value: 'all' }), ...slugField('collection_id', next) });
            setTemplateFilter(next);
          }} />}
        renderCategory={id => id === 'top-100-brands' ? <TopBrandsLabel /> : undefined}
        onCategory={next => {
          trackV2ElementClicked(
            {
              page: 'explore',
              area: 'explore_feed',
              element: 'category_select',
              option_value: sanitizeSnakeEnum(next),
            },
            { studio: 'motion', workType: 'motion' },
          );
          send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'category_select', ...templateShelfTarget(next) });
          setTemplateFilter(next);
        }}
        extraAction={!home && <a className="om-button" data-primary data-borderless href={templateContributionUrl} target="_blank" rel="noopener noreferrer"
          onClick={() => track('explore_feed', 'submit_video')}>{t('Submit template')}<RiArrowRightUpLine size={15} className="motion-icon" /></a>}>
        {shelf.error && <div className="om-discovery-empty" role="alert"><span>{t('Templates could not be loaded.')}</span><Button size="sm" type="button" variant="secondary" className="om-button" onClick={shelf.retry}>{t('Retry')}</Button></div>}
        {!shelf.error && !shelf.loading && !shelfItems.length && <p className="om-muted">{t('No templates available. Open the library or try again later.')}</p>}
        <div aria-busy={shelf.loading} aria-label={shelf.loading ? t('Loading templates…') : undefined}>
          <ExploreGridPreview sectionLabel="Templates" fullRows={home ? 2 : 1} onViewAll={trigger => {
            trackV2ElementClicked(
              {
                page: 'explore',
                area: 'explore_feed',
                element: 'view_all',
                option_value: sanitizeSnakeEnum(shelf.collection ?? 'all'),
              },
              { studio: 'motion', workType: 'motion' },
            );
            send('ui_click', { page_name: 'explore', area: 'explore_feed', element: 'view_all_templates', ...templateShelfTarget(shelf.collection) });
            openLibrary(trigger, undefined, shelf.collection ?? undefined);
          }} cards={shelf.loading ? Array.from({ length: shelfPreviewLimit }, (_, n) => <CoverPlaceholder key={n} className="om-feed-template-placeholder" />)
            : shelfItems.map(item => <ShelfTemplateCard key={item.id} template={item}
              brandCredit={shelf.collection === 'top-100-brands' || facet?.key === 'industries'} onSelect={handleSelectShelfTemplate} />)} />
        </div>
      </ExploreShelf>
      <ExploreSkillsShelf home={home} onSkill={onSkill} viewStateRef={props.viewStateRef} />
    </>}
    {!community && !home && discoveryStudios.filter(studio => (openAdsEnabled || studio.id !== 'ads') && (opentvCloudEnabled || studio.id !== 'tv')).map(studioSection)}
  </>;
}

/** Explore reads the route to tell home from its Community page; it also renders outside a router (embeds, tests). */
export function ExploreStudios(props: ExploreProps) {
  return useInRouterContext() ? <RoutedExploreStudios {...props} /> : <ExploreStudiosView {...props} pathname={window.location.pathname} />;
}

function RoutedExploreStudios(props: ExploreProps) {
  const { pathname } = useLocation();
  // While Explore sits hidden behind another page, keep the route it was showing, so returning to the
  // community feed finds its open post and filters instead of a freshly mounted home.
  const shown = useRef(pathname);
  // Only Explore's own paths count: on the way out the location changes before `active` turns off.
  if (props.active && (pathname === '/' || pathname === '/explore' || pathname.startsWith('/explore/'))) shown.current = pathname;
  return <ExploreStudiosView {...props} pathname={shown.current} />;
}

function ExploreStudiosView({ pathname, ...props }: ExploreProps & { pathname: string }) {
  const { t, locale } = useI18n();
  const [firstPages] = useState(() => new Map<string, TemplatePage>());
  const { showHero: showBlackFridayHero, showYearEndHero, expire: expireHeroCampaign } = props.campaign;
  const community = exploreCommunities.find(item => item.id === props.filters.community);
  const gamesEnabled = useCloudFeatureEnabled('gameStudio');
  const isExploreHome = !community && !props.filters.medium;
  const showHotGames = showYearEndHero && gamesEnabled;
  const { config: exploreConfig } = useExplorePageConfig(locale, isExploreHome);
  const { prismLoaded, editorialPicks, showEditorialPicks, fableBannerConfig, showFableBanner, seedanceBannerConfig, showSeedanceBanner, leaderboardConfig } = resolveExplorePageSections(exploreConfig, { showHotGames, gamesEnabled });
  const openGame = (gameId?: string, view?: 'templates' | 'news') => {
    if (props.onOpenGameStudio) props.onOpenGameStudio(gameId, view);
    else { const studio = findTechniqueStudio('game'); if (studio) props.onChooseStudio(studio); }
  };
  const homeTemplatesRoot = useRef<HTMLDivElement>(null);
  const landingScrollRef = useExploreScrollRestore(props.viewStateRef, `${community?.id ?? ''}:${props.filters.medium ?? ''}`);
  const footer = (
    <SiteFooter
      active={props.active}
      onNavigate={props.onNavigate}
      onChooseStudio={props.onChooseStudio}
      onModelHub={props.onModelHub}
      onOpenAgent={props.onOpenAgent}
      onBrandKit={props.onBrandKit}
      onMcp={props.onMcp}
      onStartScenario={props.onStartScenario}
      onOpenScenarioHub={props.onOpenScenarioHub}
    />
  );
  const newsSource = useRef<WorkspaceSource | null>(null);
  const showingCommunity = gamesEnabled && isExploreHome && pathname.replace(/\/$/, '') === HOME_COMMUNITY_PATH;
  const workspaceRail = new URLSearchParams(location.search).get('entry') === 'workspace';
  const inspirationHref = () => workspacePageHref(location.href, { explore: true, workspaceRail, community: null, medium: null });
  const openNews = () => {
    const index = workspaceHistoryIndex();
    newsSource.current = index === null ? null : { href: location.href, index };
    const target = new URL(inspirationHref(), location.origin);
    target.pathname = HOME_COMMUNITY_PATH;
    writeWorkspaceHistory(target);
  };
  const backToInspiration = () => {
    const source = newsSource.current;
    if (source && workspaceHistoryIndex() === source.index + 1
      && (new URL(source.href).searchParams.get('entry') === 'workspace') === workspaceRail
      && restoreWorkspaceSource(source)) return;
    writeWorkspaceHistory(inspirationHref(), true);
  };
  const headerHost = useContext(MediaTabsHost);
  const backButton = (
    <Button type="button" variant="plain" className="om-community-back" onClick={backToInspiration}>
      <RiArrowLeftLine size={16} />
      {t('Back to {studio}', { studio: t('Explore inspiration') })}
    </Button>
  );
  const feed = showingCommunity && (
    <main className="om-explore" data-home-community>
      {workspaceRail && props.active && headerHost ? createPortal(backButton, headerHost) : backButton}
      <SectionErrorBoundary section="explore-home-community" resetKey={locale}><Suspense fallback={null}><HomeCommunity footer={footer} onOpenGame={id => openGame(id)} onOpenAgent={() => props.onBuildGameInSuperAgent ? props.onBuildGameInSuperAgent() : openGame()} /></Suspense></SectionErrorBoundary>
    </main>
  );
  // Keep the scrolled News shelf mounted only when Community was opened from it.
  if (showingCommunity && !newsSource.current) return feed;
  const landing = <main ref={landingScrollRef} className="om-explore" hidden={showingCommunity} data-home-landing={isExploreHome || undefined} {...resolveExploreVisualAttrs(isExploreHome && !showingCommunity, prismLoaded, locale)}>
    {isExploreHome && <SectionErrorBoundary section="explore-home-landing" resetKey={locale}><Suspense fallback={<div data-home-landing-placeholder="true" style={{ minHeight: '960px' }} aria-hidden="true" />}><HomeLanding showCampaignHero={showBlackFridayHero} modelsFirst={showHotGames} exploreConfig={exploreConfig} active={props.active} homeBriefRef={props.homeBriefRef} onExpireCampaign={expireHeroCampaign}
      onMarkGridCheckoutReturn={props.onMarkGridCheckoutReturn}
      onOpenModelHub={props.onModelHub} onOpenModel={target => props.onNavigate(target)}
      afterModelsSlot={showEditorialPicks ? (
        <div className="om-discovery-page om-home-editorial-band" data-prism-scope="editorialPicks">
          <header className="om-discovery-heading om-discovery-heading-compact">
            <h2 className="om-editorial-picks-heading" data-prism-field="heading">{editorialPicks?.heading || t('Play Hot Games, Remix in 1 Click')}</h2>
          </header>
          <ExploreBlackFridaySpotlight active={props.active} segments={editorialPicks?.segments} sectionLabel={editorialPicks?.heading} onOpenBlackFriday={props.onOpenBlackFriday} onNavigate={props.onNavigate} onOpenMotionEditor={props.onOpenMotionEditor} motionEditorDisabled={props.motionEditorDisabled} onModelHub={props.onModelHub} onOpenGame={openGame} />
        </div>
      ) : undefined}
      onOpenAgent={() => props.onOpenAgent ? props.onOpenAgent() : props.onBuildGameInSuperAgent?.()} /></Suspense></SectionErrorBoundary>}
    {isExploreHome ? <div className="om-discovery-page om-home-templates" ref={homeTemplatesRoot}>
      {showFableBanner && <SectionErrorBoundary section="explore-fable-games" resetKey={locale}>
        <ExploreFableGames bannerConfig={fableBannerConfig} onOpenGame={id => openGame(id)} onOpenCollection={props.onModelHub} />
      </SectionErrorBoundary>}
      {gamesEnabled && <SectionErrorBoundary section="explore-home-game-shelf" resetKey={locale}>
        <HomeGameShelf active={props.active} leaderboardConfig={leaderboardConfig} viewStateRef={props.viewStateRef} onOpenGame={id => openGame(id)} onOpenAll={() => openGame(undefined, 'templates')} />
      </SectionErrorBoundary>}
      {showSeedanceBanner && <SectionErrorBoundary section="explore-seedance-banner">
        <ExploreSeedanceBanner bannerConfig={seedanceBannerConfig} onNavigate={props.onNavigate} onOpenCollection={props.onModelHub} />
      </SectionErrorBoundary>}
      <SectionErrorBoundary section="explore-motion-template-shelf" resetKey={locale}>
        <MotionTemplateShelf root={homeTemplatesRoot} active={props.active} maxItems={8} viewStateRef={props.viewStateRef} onOpenSkill={props.onSkill} tracking={{ page: 'explore', area: 'explore_feed' }} />
      </SectionErrorBoundary>
      {props.onSelectDesignScene && props.onOpenDesignProject && (
        <Suspense fallback={null}>
          <SectionErrorBoundary section="explore-home-design-shelf" resetKey={locale}>
            <HomeDesignShelf active={props.active} viewStateRef={props.viewStateRef} onSelectDesignScene={props.onSelectDesignScene} onOpenProject={props.onOpenDesignProject} />
          </SectionErrorBoundary>
        </Suspense>
      )}
      <SectionErrorBoundary section="explore-skills-shelf" resetKey={locale}>
        <ExploreSkillsShelf home onSkill={props.onSkill} viewStateRef={props.viewStateRef} />
      </SectionErrorBoundary>
      {gamesEnabled && <SectionErrorBoundary section="explore-home-news" resetKey={locale}>
        <DeferredNewsColumn onOpen={() => openGame(undefined, 'news')} onViewAll={openNews} />
      </SectionErrorBoundary>}
    </div> :     <div className="om-discovery-page">
      <header className={showBlackFridayHero ? 'om-discovery-heading om-discovery-heading-compact' : 'om-discovery-heading'}>
        {!showBlackFridayHero && <h1 className="om-explore-title">{t(!community && props.filters.medium ? mediaLabels[props.filters.medium] : 'Explore')}</h1>}
      </header>
      <div className="om-explore-sections" data-explore-home={isExploreHome}>
        <SectionErrorBoundary section="explore-collection" key={locale + '/' + (community?.id ?? '')} resetKey={props.filters.medium}>
          <ExploreCollection firstPages={firstPages} community={community} blackFridayHero={showBlackFridayHero} {...props} />
        </SectionErrorBoundary>
      </div>
    </div>}
    {!showingCommunity && footer}
  </main>;
  return <>{feed}{landing}</>;
}
