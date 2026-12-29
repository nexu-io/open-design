import { resourceSearchHaystack, isResearchReportTemplate, isResearchBoardTemplate, isResearchDeckTemplate, isResearchTemplate } from './researchTemplates';
import { stageFilterBar } from '../utils/stageFilterBar';
import { ResourceShowcaseThumb } from './ResourceShowcaseThumb';
import { SectionErrorBoundary } from '../components/SectionErrorBoundary';
import { embeddedEditors } from '../gameHostBoundary/editor';
import { MotionTemplatePreview } from './MotionTemplatePreview';
import { useTemplatePlaybackStore } from '../motion/useTemplatePlayback';
import { useGameGallery } from '../motion/game/useGameGallery';
import { isCloudFeatureEnabled, useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useCloudAccountEpoch, useCloudDisklessMode, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { memo, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { TemplateIdentity } from '../motion/TemplateGalleryCard';
import type { GalleryTemplate } from '../../../shared/catalog';
import { motionTemplatePrompt } from './motionTemplatePrompt';
import { designScenarios, isDesignScenario, type DesignScenarioId } from '../../../shared/design-project';
import { galleryGenreId, galleryGenres } from '../../../shared/game-gallery';
import { gameTagLabel } from '../../../shared/game-tags';
import { type GameCard } from '../../../shared/game-contract';
import type { SuperAgentModeId, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { Select } from '../components/ui/Select';
import { Skeleton } from '../components/ui/Skeleton';
import { Tab, TabPanel, Tabs, TabsList } from '../components/ui/Tabs';

import { gameSharePlayCounts } from '../components/webPublishStats';
import { designClient } from '../design/designClient';

import { MotionEditorLink } from '../motion/MotionEditorLink';
import { useI18n } from '../i18n/I18n';
import { isChineseLocale } from '../../../shared/studio-locale';
import { HorizontalRail } from '../motion/HorizontalRail';
import { GamepadIcon } from '../icons/GamepadIcon';
import { MotionSceneIcon } from '../../../packages/design-system/react/MotionSceneIcon';
import { RemixIcon } from '../icons/RemixIcons';
import { groupBrandSeries, rankDiscoverySeries } from '../motion/brandStoryData';
import { cinemaTemplates, type CinemaTemplate } from '../motion/cinemaTemplates';
import { gptImageStory, seedanceStory } from '../motion/exploreModelStories';
import { lazyWithChunkReload } from '../utils/chunkReload';
import { startDirectAccountSignIn } from '../motion/directSignIn';
import { GameAssets3D } from '../motion/game/GameAssets3D';
import { ChipRail } from '../motion/game/ChipRail';
import { DesignModuleDeck } from './DesignModuleDeck';
import { GameGenreDeck } from './GameGenreDeck';
import { useShowcaseTabGlide } from './useShowcaseTabGlide';
import sneakerCover from '../scenario/ad-templates/trend-glacier-sneaker.webp';
import fragranceCover from '../scenario/ad-templates/curated-s-fragrance-duo.webp';
import honeyCover from '../scenario/ad-templates/trend-honey-oil-drip.webp';
import bagCover from '../scenario/ad-templates/tpl-northline-editorial-bag.webp';
import eyewearCover from '../scenario/ad-templates/curated-s-eyewear-film.webp';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import { useV2RouteContext } from '../router/V2RouteContext';
import { normalizeStudio, sanitizeSnakeEnum } from '../../../tracking/v2/contract';
import {
  clearCommunityTabRequest,
  consumeCommunityTabRequest,
  hasUnseenCommunityItemsHint,
  markCommunityTabVisited,
} from '../motion/game/gameCommunityNavigation';

const LazyGameCommunityFeed = lazyWithChunkReload(() =>
  import('../motion/game/GameCommunityFeed').then(m => ({ default: m.GameCommunityFeed })),
);
import { getMotionSignedIn } from '../motion/trackingContext';
import { useOptionalWorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { GameLeaderboards } from '../motion/game/GameLeaderboards';
import { isExternalEmbedRemixBlocked, useExternalPlayableGames } from '../motion/game/externalPlayableGames';
import { readRemixSpec, requestRemixPanelOpen } from '../motion/game/gameSkins';
import { GameSkinStrip } from './GameRemixPanel';
import { GameMasonry, orderGameGalleryDefault } from '../motion/game/GameMasonry';
import {
  communityGames, coverUrl, formatPlays, gameApi, genreCovers,
  genreLabels, isMarketGame, isTopEarningGame, loadBundledGames,
} from '../motion/game/gameCatalogRuntime';
import { starterBundledGames } from '../motion/game/starterBundledGames';
import { localizedGameTitle, toGameResourceAttachment } from '../motion/game/gameSuperAgent';
import {
  buildGameSearchCreatePrompt,
  popularGameSearchTopics,
  searchGamesWithFallback,
} from '../motion/game/gameSearch';
import { GameSearchRecovery } from '../motion/game/GameSearchRecovery';
import { gameStatusBadge, type GameStatusBadge } from '../motion/game/gameStatusBadge';
import {
  GAME_SEARCH_SETTLE_MS,
  isReportableGameSearchQuery,
  reportGameClick,
  reportGameSearch,
  reportGameRemixClick,
  type LeaderboardOrigin,
} from '../motion/game/gameTracking';

import { newTrackingId, optionId as optionFilter } from '../motion/reporting';
import lunarRef from '../motion/scene-art/apollo-11.webp';
import speakerRoomRef from '../motion/scene-art/speaker-room.webp';
import speakerStudioRef from '../motion/scene-art/speaker-studio.webp';
import { sceneExamples } from '../motion/sceneShowcase';
import { prepareTemplateSearchIndex, rankTemplateSearch } from '../motion/templateSearch';
import { motionDiscoveryGroups, motionSceneGroups, motionSearchItem } from './motionDiscovery';
import { useCoveredTemplates } from '../motion/useCoveredTemplates';
import {
  designScenarioOptionsPatch,
  RESEARCH_FORMAT_CHOICES,
  visualizationOptionsPatch,
  VIZ_TYPE_CHOICES,
  type ImageDesignScene,
  type ModeComposerOptions,
  type ResearchDeliverableFormat,
  type VisualizationType,
} from './ModeComposerControls';
import { resourceDisplaySubtitle, resourceDisplayTitle, resourceKey, type ResourceCategoryTab } from './ResourcePickerDialog';
import { fetchWorkspaceResources, subscribeSuperAgentCacheOwner, superAgentCacheOwner } from './superAgentClient';
import { designSkillToAttachment, loadPublicDesignTemplates } from './composerCatalog';
import { PAGE_BATCH_SIZE, useWorkspaceResourceList } from './useWorkspaceResourceList';
import { PublishTargets } from './PublishTargets';
import { useGameCoverLookahead } from './useGameCoverLookahead';
import { collectSelectedFreeGameAssetIds, toggleFreeGameAssetSelection, type FreeGameAssetSummary } from './freeAssetPrompt';
import { RiAddLine, RiArrowRightUpLine, RiBarChartFill, RiBox3Line, RiCheckLine, RiCloseLine, RiExternalLinkLine, RiGamepadLine, RiGridFill, RiGroupLine, RiLoader4Line, RiMoneyCnyCircleFill, RiPlayFill, RiSearchLine, RiShareForwardLine, RiSparklingFill, RiSparklingLine } from 'open-design-ui/icons';

export type SuperAgentCreationModeId = SuperAgentModeId;

export type CuratedReferenceImage = {
  url: string;
  filename: string;
  title: string;
  fallbackUrl?: string;
};

export type MotionGallerySelection = {
  id: string;
  title: string;
  posterUrl?: string;
};

export type PickPromptMeta = {
  motionTemplate?: MotionGallerySelection;
  optionsPatch?: Partial<ModeComposerOptions>;
  referenceImage?: CuratedReferenceImage | null;
  autoSend?: boolean;
  clearGameAttachments?: boolean;
  promptMode?: 'append' | 'remove';
  assetId?: string;
};

export type SuperAgentModeSpec = {
  id: SuperAgentCreationModeId;
  tone: 'coding' | 'agent' | 'image' | 'video' | 'audio';
  icon: string;
  label: string;
  title: string;
  subtitle?: string;
  placeholder: string;
  defaultPrompt: string;
  pickerCategory: ResourceCategoryTab;
  quickIdeas: readonly { title: string; prompt: string; optionsPatch?: Partial<ModeComposerOptions> }[];
};

export const SUPER_AGENT_MODES: readonly SuperAgentModeSpec[] = [
  {
    id: 'design',
    tone: 'image',
    icon: 'palette-line',
    label: 'Design Studio',
    title: 'Design anything, from visuals to live HTML',
    subtitle: 'Switch between HTML Design Studio modules and AI Image design below, attach templates or Brand Kits, and describe what you want to create.',
    placeholder: 'Describe the website, mobile app, slide deck, or visual artwork you want to design…',
    defaultPrompt: 'Design a modern interactive website prototype with a bold hero, interactive feature tabs, pricing toggle, and responsive mobile layout, then open it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      { title: 'AI product landing page', prompt: 'Build a responsive AI product landing page with interactive feature switcher, pricing toggle, and customer proof.' },
      { title: 'Mobile app prototype', prompt: 'Design a mobile app prototype in a 390x844 phone viewport with bottom tab navigation and smooth transitions.' },
      { title: 'Investor pitch deck', prompt: 'Create an 8-slide investor pitch deck covering problem, solution, traction KPIs, and roadmap with speaker notes.' },
    ],
  },
  {
    id: 'coding',
    tone: 'coding',
    icon: 'code-s-slash-line',
    label: 'Coding',
    title: 'Code, debug & ship',
    subtitle: 'Pure coding workspace for inspecting repositories, editing files, running shell commands, and reviewing diffs.',
    placeholder: 'Ask your coding agent to inspect files, fix a bug, refactor, or run tests…',
    defaultPrompt: 'Inspect the working directory, run git status or check the files present, and summarize the structure.',
    pickerCategory: 'all',
    quickIdeas: [
      { title: 'Inspect repo & architecture', prompt: 'Inspect the repository structure and explain the main modules and entry points.' },
      { title: 'Debug & fix an issue', prompt: 'Reproduce and diagnose the bug, apply a minimal clean fix, and verify with tests.' },
      { title: 'Write & run tests', prompt: 'Add focused unit tests for the changed behavior and run the test suite to verify everything passes.' },
      { title: 'Refactor & review diff', prompt: 'Refactor the duplicated logic into a small clean helper, then review the git diff.' },
    ],
  },
  {
    id: 'research',
    tone: 'agent',
    icon: 'book-open-line',
    label: 'Research',
    title: 'Investigate deeply, present clearly',
    subtitle: 'Synthesize sources into visual reports, decision rooms, or research decks with cited charts and structured tables.',
    placeholder: 'Describe the topic, market, paper, or comparison you want to research…',
    defaultPrompt: 'Research the 2026 enterprise AI agent platform landscape with cited market figures, architecture comparisons, and risk tradeoffs, then build an interactive Visual Report in Design Studio and open it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      {
        title: 'Market landscape report',
        prompt: 'Compare the top 6 AI coding and agent platforms on pricing, architecture, latency, and enterprise governance in a Visual Report.',
        optionsPatch: { researchFormat: 'report', researchDepth: 'deep', researchVisuals: true, researchCitations: true },
      },
      {
        title: 'Technical architecture decision room',
        prompt: 'Build an interactive Decision Room comparing local-first SQLite sync engines versus cloud Postgres architectures with an evidence ledger and tradeoff matrix.',
        optionsPatch: { researchFormat: 'decision-room', researchDepth: 'deep', researchVisuals: true, researchCitations: true },
      },
      {
        title: 'Executive research deck',
        prompt: 'Synthesize recent multimodal reasoning benchmarks into an 8-slide Research Deck with comparative charts and speaker notes.',
        optionsPatch: { researchFormat: 'deck', researchDepth: 'balanced', researchVisuals: true, researchCitations: true },
      },
      {
        title: 'Policy & competitive briefing memo',
        prompt: 'Write a concise two-page Briefing Memo analyzing regulatory shifts and competitive responses for executive leadership.',
        optionsPatch: { researchFormat: 'memo', researchDepth: 'quick', researchVisuals: false, researchCitations: true },
      },
    ],
  },
  {
    id: 'visualization',
    tone: 'coding',
    icon: 'bar-chart-box-line',
    label: 'Visualization',
    title: 'Turn data into interactive visuals',
    subtitle: 'Pick a chart, KPI dashboard, editorial infographic, or 3D WebGL scene below and attach live templates or Design Skills.',
    placeholder: 'Describe the dataset, chart type, metrics, or visual story you want to build…',
    defaultPrompt: 'Build an interactive KPI and cohort analytics visualization backed by data.json with responsive D3/SVG charts, hover tooltips, filter controls, and theme parity, then open it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      {
        title: 'Live SaaS telemetry cockpit',
        prompt: 'Build an interactive KPI Dashboard powered by data.json with revenue trends, cohort retention curves, and regional drilldowns.',
        optionsPatch: { ...visualizationOptionsPatch('dashboard'), vizStyle: 'dark-terminal' },
      },
      {
        title: 'Interactive D3 chart story',
        prompt: 'Design an editorial multi-series D3 chart with annotations, hover scrubbing, logarithmic scale toggle, and source footnotes.',
        optionsPatch: { ...visualizationOptionsPatch('chart'), vizStyle: 'editorial' },
      },
      {
        title: 'System architecture & flow map',
        prompt: 'Create an interactive node-and-edge knowledge architecture diagram with clickable subsystems, dataflow highlighting, and search filter.',
        optionsPatch: { ...visualizationOptionsPatch('diagram'), vizStyle: 'minimal' },
      },
      {
        title: '3D spatial & WebGL data field',
        prompt: 'Author an interactive WebGL2 3D point-cloud visualization with orbit camera controls, category color filtering, and fluid point transitions.',
        optionsPatch: { ...visualizationOptionsPatch('webgl'), vizStyle: 'dark-terminal' },
      },
    ],
  },
  {
    id: 'website',
    tone: 'agent',
    icon: 'layout-line',
    label: 'Website & App',
    title: 'Your idea, live on the web',
    subtitle: 'Pick a Design Studio template or Brand Kit below to attach as context, then describe what you want to build.',
    placeholder: 'Describe the website, dashboard, or mobile app you want to build…',
    defaultPrompt: 'Design a modern interactive website prototype with a bold hero, interactive feature tabs, pricing toggle, and responsive mobile layout, then open it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      { title: 'AI product landing page', prompt: 'Build a responsive AI product landing page with interactive feature switcher, pricing toggle, and customer proof.' },
      { title: 'Interactive SaaS dashboard', prompt: 'Create a live analytics dashboard with KPI cards, interactive filters, and trend charts.' },
      { title: 'Mobile app prototype', prompt: 'Design a mobile app prototype in a 390x844 phone viewport with bottom tab navigation and smooth transitions.' },
    ],
  },
  {
    id: 'motion',
    tone: 'video',
    icon: 'movie-line',
    label: 'Motion Video',
    title: 'Direct an editable Motion film',
    subtitle: 'Select Motion Studio templates, Skills, or Brand Kits to feed into Super Agent and generate editable HyperFrames timelines.',
    placeholder: 'Describe the motion video you want to create…',
    defaultPrompt: 'Create an editable 15-second Motion Studio product launch video using HyperFrames HTML and GSAP timelines with bold kinetic typography and smooth transitions, then open it in the Artifact Viewer.',
    pickerCategory: 'motion-template',
    quickIdeas: [
      { title: '15s product launch reel', prompt: 'Create a 15-second product launch video with bold kinetic typography, feature callouts, and a crisp logo outro.' },
      { title: 'Website to launch video', prompt: 'Turn a product story into a fast-paced 20-second launch film with UI screen choreography.' },
      { title: 'Brand commercial intro', prompt: 'Design a sleek 12-second brand commercial opener with bold kinetic typography and crisp geometric transitions.' },
    ],
  },
  {
    id: 'deck',
    tone: 'audio',
    icon: 'slideshow-line',
    label: 'Slides & Docs',
    title: 'Make a deck. Tell it clearly.',
    subtitle: 'Choose a Design Studio presentation or document template to attach, and export to PDF or PPTX anytime.',
    placeholder: 'Describe your presentation or document topic…',
    defaultPrompt: 'Create a clean 8-slide investor pitch deck in Design Studio with speaker notes, KPI visualizations, and keyboard slide navigation, then present it in the Artifact Viewer.',
    pickerCategory: 'design-template',
    quickIdeas: [
      { title: 'Investor pitch deck', prompt: 'Create an 8-slide investor pitch deck covering problem, solution, traction KPIs, and roadmap with speaker notes.' },
      { title: 'Quarterly business review', prompt: 'Build a quarterly performance deck with metric comparisons, key milestones, and next-quarter priorities.' },
      { title: 'Competitor landscape report', prompt: 'Draft a structured competitor analysis report with positioning matrix and executive summary.' },
    ],
  },
  {
    id: 'game',
    tone: 'agent',
    icon: 'gamepad-line',
    label: 'Game Studio',
    title: 'Create and ship playable ads, all in one place',
    placeholder: 'Describe the game you want to make',
    defaultPrompt: 'Build a playable retro neon arcade space-shooter game in HTML5 Canvas with keyboard and mouse controls, score & wave HUD, particle explosions, and a restart button. Preview it in the Artifact Viewer.',
    pickerCategory: 'projects',
    quickIdeas: [],
  },
  {
    id: 'image',
    tone: 'image',
    icon: 'image-line',
    label: 'Image Artwork',
    title: 'Generate or remix visual assets',
    subtitle: 'Start from curated Image Studio cases, or attach your own workspace assets and Brand Kits as visual references.',
    placeholder: 'Describe the image artwork or reference edit you want to generate…',
    defaultPrompt: 'Check my configured image models and generate a cinematic product hero illustration in the workspace asset library, inspect the result, and display it in the Artifact Viewer.',
    pickerCategory: 'asset',
    quickIdeas: [
      { title: 'Cinematic product hero', prompt: 'Generate a studio-lit matte ceramic wireless speaker hero visual with warm rim lighting on a dark slate surface.', optionsPatch: { imageScene: 'text-to-image' } },
      { title: 'Character concept sheet', prompt: 'Create a consistent character concept illustration in 16:9 widescreen framing.', optionsPatch: { imageScene: 'text-to-image' } },
      { title: 'Editorial poster artwork', prompt: 'Design a bold editorial campaign visual with dramatic lighting and clean composition.', optionsPatch: { imageScene: 'text-to-image' } },
    ],
  },
  {
    id: 'media',
    tone: 'video',
    icon: 'clapperboard-line',
    label: 'Cinema Video',
    title: 'Direct cinema shots',
    subtitle: 'Choose a Cinema Studio shot template or Seedance scene to seed your prompt, or switch to Motion graphics anytime.',
    placeholder: 'Describe the cinema video shot, camera motion, and lighting you want to generate…',
    defaultPrompt: 'Inspect my configured video models and help me generate a short cinematic shot in workspace assets, then show it in the Artifact Viewer.',
    pickerCategory: 'asset',
    quickIdeas: [
      { title: 'Cinematic B-roll shot', prompt: 'Generate a 5-second cinematic slow push-in shot of a sunlit minimalist courtyard with drifting leaf shadows.' },
      { title: 'Product slow-motion reveal', prompt: 'Direct a 5-second studio macro slow-motion product reveal with dramatic rim lighting.' },
      { title: 'Multi-shot story sequence', prompt: 'Create a 3-shot cinematic sequence with matching lighting and smooth camera push-in.' },
    ],
  },
  {
    id: 'audio',
    tone: 'audio',
    icon: 'music-2-line',
    label: 'Audio & Sound',
    title: 'Create sound & audio',
    subtitle: 'Compose original soundtracks, studio voiceovers, podcast intros, or crisp sound effects into workspace assets.',
    placeholder: 'Describe the soundtrack, voiceover, podcast, or sound effect you want to create…',
    defaultPrompt: 'Inspect my configured audio models and help me compose a 30-second product launch soundtrack or narration in workspace assets, then preview it in the Artifact Viewer.',
    pickerCategory: 'asset',
    quickIdeas: [
      { title: 'Product launch soundtrack', prompt: 'Compose an upbeat 30-second electronic product launch soundtrack with a clean build-up and crisp finale.', optionsPatch: { audioType: 'music', audioModelId: 'auto' } },
      { title: 'Warm narration voiceover', prompt: 'Every idea deserves to be seen. This is where our story begins.', optionsPatch: { audioType: 'voiceover', audioModelId: 'auto' } },
      { title: 'UI & transition sound effects', prompt: 'Create a soft two-note notification chime with a light airy tail for a UI transition.', optionsPatch: { audioType: 'sfx', audioModelId: 'auto' } },
    ],
  },
];

const RESEARCH_SKILL_IDS = new Set([
  'research-decision-room',
  'data-report',
  'doc-kami-parchment',
  'article-magazine',
  'writing-guidelines',
  'design-brief',
  'frontend-slides',
  'deck-swiss-international',
]);

const VIZ_SKILL_IDS = new Set([
  'd3-visualization',
  'frame-data-chart-nyt',
  'frame-flowchart-sticky',
  'hand-drawn-diagrams',
  'data-report',
  'algorithmic-art',
]);

function researchFormatToFilter(format: ResearchDeliverableFormat): string {
  if (format === 'decision-room') return 'boards';
  if (format === 'deck') return 'decks';
  return 'reports';
}

function isVizDashboardTemplate(item: SuperAgentResourceAttachment): boolean {
  return item.scenario === 'live-artifact'
    || /dashboard|trading|telemetry|analytics|metrics|matrix/i.test(resourceSearchHaystack(item));
}

function isVizChartOrDiagramTemplate(item: SuperAgentResourceAttachment): boolean {
  return item.scenario === 'live-artifact'
    || /chart|sparkline|graph|d3|data-report|finance-report|pentagram|diagram|blueprint|visualizer|map|flow|orbit|codex|architecture/i.test(resourceSearchHaystack(item));
}

function isVizInfographicTemplate(item: SuperAgentResourceAttachment): boolean {
  return (item.scenario === 'document' && /data|finance|article|critique|eguide/i.test(item.id))
    || /infographic|bauhaus|broadside|cobalt/i.test(resourceSearchHaystack(item));
}

function isVizTemplate(item: SuperAgentResourceAttachment): boolean {
  return item.scenario === 'webgl'
    || isVizDashboardTemplate(item)
    || isVizChartOrDiagramTemplate(item)
    || isVizInfographicTemplate(item);
}

/** Game Studio landing headline variants (`money` = playable ads default, `epic` = non-ad variant). */
type GameHeroTheme = 'money' | 'epic';
const GAME_HERO_TITLES: Record<GameHeroTheme, string> = {
  money: 'Create and ship playable ads, all in one place',
  epic: 'Make your next viral game.',
};

function vizTypeToFilter(type: VisualizationType): string {
  if (type === 'dashboard') return 'dashboards';
  if (type === 'chart' || type === 'diagram') return 'charts';
  if (type === 'webgl') return 'webgl';
  return 'all';
}

export function findSuperAgentMode(id: string | null): SuperAgentModeSpec | null {
  return id ? SUPER_AGENT_MODES.find(item => item.id === id) ?? null : null;
}

type CuratedShowcaseCard = {
  id: string;
  title: string;
  subtitle: string[];
  seconds?: number;
  cinemaTemplate?: CinemaTemplate;
  videoScene?: 'video-camera-control' | 'video-multi-shot';
  poster: string;
  posterPosition?: string;
  prompt: string;
  optionsPatch?: Partial<ModeComposerOptions>;
  referenceImage?: CuratedReferenceImage;
};

export function buildImageCardsByCategory(category: string, isZh: boolean): CuratedShowcaseCard[] {
  const gpt: CuratedShowcaseCard[] = gptImageStory.cases.map((item, idx) => {
    const isEdit = item.destination.scene.id === 'image-edit';
    return {
      id: `gpt-${idx}`,
      title: item.example.title,
      subtitle: ['GPT Image 2.6', 'Image'],
      poster: item.example.poster,
      posterPosition: item.example.posterPosition,
      prompt: item.example.prompt,
      optionsPatch: {
        imageScene: isEdit ? 'image-edit' : 'text-to-image',
        imageModelId: 'gpt-image-2.6-flare',
        imageParams: {},
      },
      ...(isEdit
        ? {
            referenceImage: {
              url: speakerStudioRef,
              filename: 'speaker-studio.webp',
              title: 'Speaker studio reference',
            },
          }
        : {}),
    };
  });
  const t2i: CuratedShowcaseCard[] = sceneExamples['text-to-image'].map((ex, idx) => ({
    id: `t2i-${idx}`,
    title: ex.title,
    subtitle: ['Text to image'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'text-to-image' },
  }));
  const edit: CuratedShowcaseCard[] = sceneExamples['image-edit'].map((ex, idx) => ({
    id: `edit-${idx}`,
    title: ex.title,
    subtitle: ['Image editing'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'image-edit' },
    referenceImage: {
      url: speakerStudioRef,
      filename: 'speaker-studio.webp',
      title: 'Speaker studio reference',
    },
  }));
  const bg: CuratedShowcaseCard[] = sceneExamples['remove-background'].map((ex, idx) => ({
    id: `bg-${idx}`,
    title: ex.title,
    subtitle: ['Remove background'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'remove-background' },
    referenceImage: {
      url: speakerStudioRef,
      filename: 'speaker-studio.webp',
      title: 'Speaker studio reference',
    },
  }));
  const relight: CuratedShowcaseCard[] = sceneExamples.relight.map((ex, idx) => ({
    id: `relight-${idx}`,
    title: ex.title,
    subtitle: ['Relight'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'relight' },
    referenceImage: {
      url: speakerRoomRef,
      filename: 'speaker-room.webp',
      title: 'Speaker room reference',
    },
  }));
  const blend: CuratedShowcaseCard[] = sceneExamples['image-blend'].map((ex, idx) => ({
    id: `image-blend-${idx}`,
    title: ex.title,
    subtitle: ['Image blend'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'image-blend' },
    referenceImage: {
      url: lunarRef,
      filename: 'apollo-11.webp',
      title: 'Astronaut reference',
    },
  }));

  const cinemaStills: CuratedShowcaseCard[] = [
    ...cinemaTemplates
      .filter(tpl => tpl.scene !== 'image-to-video')
      .map(tpl => {
        const copy = isZh ? tpl.zh : tpl.en;
        return {
          id: `still-cinema-${tpl.id}`,
          title: copy.title,
          subtitle: ['Cinema still', 'Visual reference'],
          poster: tpl.poster,
          prompt: copy.prompt,
          optionsPatch: { imageScene: 'text-to-image' as const },
        };
      }),
    ...seedanceStory.cases
      .filter(item => item.destination.scene.id !== 'image-to-video')
      .map((item, idx) => ({
        id: `still-seedance-${idx}`,
        title: item.example.title,
        subtitle: ['Key visual', 'Art direction'],
        poster: item.example.poster,
        posterPosition: item.example.posterPosition,
        prompt: item.example.prompt,
        optionsPatch: { imageScene: 'text-to-image' as const },
      })),
  ];

  if (category === 'gpt-image') return gpt;
  if (category === 'text-to-image') return t2i;
  if (category === 'image-edit') return edit;
  if (category === 'remove-background') return bg;
  if (category === 'image-blend') return blend;
  if (category === 'relight') return relight;

  const seenTitles = new Set<string>();
  const seenPosters = new Set<string>();
  const primary: CuratedShowcaseCard[] = [];
  const secondary: CuratedShowcaseCard[] = [];
  for (const item of [...gpt, ...t2i, ...edit, ...bg, ...blend, ...relight, ...cinemaStills]) {
    if (seenTitles.has(item.title)) continue;
    seenTitles.add(item.title);
    if (item.poster && !seenPosters.has(item.poster)) {
      seenPosters.add(item.poster);
      primary.push(item);
    } else {
      secondary.push(item);
    }
  }
  return [...primary, ...secondary];
}

export function buildCinemaCardsByCategory(
  category: string,
  isZh: boolean,
  modeId?: SuperAgentCreationModeId,
): CuratedShowcaseCard[] {
  const videoOptionsPatch: Partial<ModeComposerOptions> | undefined = modeId === 'motion'
    ? { motionEngine: 'video-model' }
    : modeId === 'media'
      ? { mediaSubMode: 'video' }
      : undefined;
  const cinema: CuratedShowcaseCard[] = cinemaTemplates.map(tpl => {
    const copy = isZh ? tpl.zh : tpl.en;
    const referenceImage: CuratedReferenceImage | undefined = tpl.scene === 'image-to-video'
      ? (tpl.id === 'interior-first-frame'
          ? { url: speakerRoomRef, filename: 'speaker-room.webp', title: 'Interior first frame' }
          : { url: tpl.poster, filename: `${tpl.id}.webp`, title: copy.title, fallbackUrl: speakerStudioRef })
      : undefined;
    return {
      id: `cinema-${tpl.id}`,
      title: copy.title,
      subtitle: [tpl.model.name, tpl.aspect],
      seconds: tpl.duration,
      cinemaTemplate: tpl,
      poster: tpl.poster,
      prompt: copy.prompt,
      optionsPatch: { ...videoOptionsPatch, videoModelId: tpl.model.id, videoParams: {} },
      ...(referenceImage ? { referenceImage } : {}),
    };
  });
  const seedance: CuratedShowcaseCard[] = seedanceStory.cases.map((item, idx) => {
    const referenceImage: CuratedReferenceImage | undefined = item.destination.scene.id === 'image-to-video'
      ? {
          url: item.example.poster,
          filename: 'product-first-frame.webp',
          title: item.example.title,
          fallbackUrl: speakerStudioRef,
        }
      : undefined;
    return {
      id: `seedance-${idx}`,
      title: item.example.title,
      subtitle: ['Seedance 2.5', 'Video'],
      poster: item.example.poster,
      posterPosition: item.example.posterPosition,
      prompt: item.example.prompt,
      optionsPatch: { ...videoOptionsPatch, videoModelId: 'hub:seedance-2-5', videoParams: {} },
      ...(referenceImage ? { referenceImage } : {}),
    };
  });
  const videoScenes: CuratedShowcaseCard[] = (['video-camera-control', 'video-multi-shot'] as const).flatMap(sceneKey =>
    sceneExamples[sceneKey].map((ex, idx) => ({
      id: `${sceneKey}-${idx}`,
      videoScene: sceneKey,
      title: ex.title,
      subtitle: [sceneKey === 'video-camera-control' ? 'Camera control' : 'Multi-shot'],
      poster: ex.poster,
      posterPosition: ex.posterPosition,
      prompt: ex.prompt,
      ...(videoOptionsPatch ? { optionsPatch: videoOptionsPatch } : {}),
    })),
  );
  const music: CuratedShowcaseCard[] = sceneExamples.music.map((ex, idx) => ({
    id: `audio-${idx}`,
    title: ex.title,
    subtitle: ex.model ? [ex.kind ?? 'Audio', ex.model] : [ex.kind ?? 'Audio'],
    seconds: ex.seconds,
    poster: ex.poster,
    prompt: ex.prompt,
    optionsPatch: {
      audioType: ex.kind === 'Sound effect' ? 'sfx' : 'music',
      audioModelId: ex.modelId ?? 'auto',
      audioParams: {},
    },
  }));
  const speech: CuratedShowcaseCard[] = sceneExamples.speech.map((ex, idx) => ({
    id: `speech-${idx}`,
    title: ex.title,
    subtitle: ['Text to speech'],
    poster: ex.poster,
    prompt: ex.prompt,
    optionsPatch: {
      audioType: 'voiceover',
      audioModelId: 'auto',
    },
  }));
  const audio: CuratedShowcaseCard[] = [...music, ...speech];

  const dedupe = (list: CuratedShowcaseCard[]) => {
    const seenTitles = new Set<string>();
    const seenPosters = new Set<string>();
    const primary: CuratedShowcaseCard[] = [];
    const secondary: CuratedShowcaseCard[] = [];
    for (const item of list) {
      if (seenTitles.has(item.title)) continue;
      seenTitles.add(item.title);
      if (item.poster && !seenPosters.has(item.poster)) {
        seenPosters.add(item.poster);
        primary.push(item);
      } else {
        secondary.push(item);
      }
    }
    return [...primary, ...secondary];
  };

  if (category === 'all-media') return dedupe([...cinema, ...seedance, ...videoScenes]);
  if (category === 'ai-video') return dedupe([...cinema, ...seedance, ...videoScenes]);
  if (category === 'cinema') return cinema;
  if (category === 'seedance') return seedance;
  if (category === 'video-scenes') return videoScenes;
  if (category === 'all-audio' || category === 'audio') return dedupe(audio);
  if (category === 'music') return dedupe(music);
  if (category === 'speech') return dedupe(speech);
  return dedupe([...cinema, ...seedance, ...videoScenes]);
}

type ShowcaseResource = SuperAgentResourceAttachment & { prompt?: string; hoverVideoUrl?: string; motionTemplate?: GalleryTemplate };

function motionTemplatePromptCard(tpl: GalleryTemplate): ShowcaseResource {
  return {
    id: tpl.id,
    kind: 'motion-template',
    title: tpl.title,
    subtitle: tpl.brand || tpl.subtitle || tpl.collection || 'Motion',
    previewUrl: tpl.posterUrl,
    hoverVideoUrl: tpl.previewUrl,
    motionTemplate: tpl,
    tags: tpl.tags,
    prompt: motionTemplatePrompt(tpl) || tpl.title,
  };
}

function ShowcaseActionCue({ label, selected = false }: { label: string; selected?: boolean }) {
  return (
    <span className="om-sa-showcase-action-cue" data-selected={selected || undefined} aria-hidden="true">
      {selected ? <RiCheckLine size={13} /> : <RiSparklingLine size={13} />}
      <span>{label}</span>
    </span>
  );
}

type FilterOption = { id: string; label: string; count?: number };

type GameSort = 'relevance' | 'plays' | 'newest';

function filterByShowcaseQuery(items: SuperAgentResourceAttachment[], query: string) {
  if (!query) return items;
  return items.filter(item =>
    [item.id, item.title, item.subtitle, item.scenario, ...(item.tags ?? [])]
      .some(text => text?.toLocaleLowerCase().includes(query)),
  );
}

type CoverLoadState = 'loading' | 'loaded' | 'failed';
const MAX_COVER_LOAD_CACHE = 1200;

function GameTilePoster({
  cover,
  title,
  register,
  readCoverState,
  onSettled,
}: {
  cover: string | null;
  title: string;
  register: ReturnType<typeof useGameCoverLookahead>;
  readCoverState?: (cover: string) => 'loaded' | 'failed' | undefined;
  onSettled?: (cover: string, state: 'loaded' | 'failed') => void;
}) {
  const [state, setState] = useState<CoverLoadState>(
    () => (cover ? readCoverState?.(cover) : undefined) ?? 'loading',
  );
  const attachImg = useCallback(
    (node: HTMLImageElement | null) => {
      if (node && cover && node.complete && node.naturalWidth > 0) {
        onSettled?.(cover, 'loaded');
        setState('loaded');
        return;
      }
      return register?.(node);
    },
    [cover, onSettled, register],
  );
  if (!cover || state === 'failed') return (
    <span className="om-sa-game-tile-placeholder">
      <RiGamepadLine size={24} />
      <span>{title}</span>
    </span>
  );
  return <>
    {state === 'loading' && <Skeleton className="om-gallery-poster-skeleton" animated={false} />}
    <img
      ref={state === 'loading' ? attachImg : undefined}
      src={cover}
      alt=""
      loading="lazy"
      decoding="async"
      onLoad={() => {
        onSettled?.(cover, 'loaded');
        setState('loaded');
      }}
      onError={() => {
        onSettled?.(cover, 'failed');
        setState('failed');
      }}
    />
  </>;
}

const ShowcaseGameTile = memo(function ShowcaseGameTile({
  game,
  coverAspectRatio,
  preview,
  locale,
  isSelected,
  isPlaying,
  status,
  canPlay,
  canDeploy,
  showSharePlayStats,
  registerGameCover,
  readCoverState,
  onCoverSettled,
  onPlay,
  onDeploy,
  onRemix,
  onOpenSkin,
}: {
  game: GameCard;
  coverAspectRatio: number;
  preview: ReactNode;
  locale: string;
  isSelected: boolean;
  isPlaying: boolean;
  status: GameStatusBadge | null;
  canPlay: boolean;
  canDeploy: boolean;
  showSharePlayStats: boolean;
  registerGameCover: ReturnType<typeof useGameCoverLookahead>;
  readCoverState: (cover: string) => 'loaded' | 'failed' | undefined;
  onCoverSettled: (cover: string, state: 'loaded' | 'failed') => void;
  onPlay: (game: GameCard) => void;
  onDeploy: (game: GameCard) => void;
  onRemix: (game: GameCard, isSelected: boolean) => void;
  onOpenSkin: (game: GameCard) => void;
}) {
  const { t } = useI18n();
  const title = localizedGameTitle(game, locale);
  const cover = coverUrl(game) ?? (game.source === 'mine' ? genreCovers[game.genre] : null);
  const isMine = game.source === 'mine';
  const reskinTemplate = useMemo(
    () => (!isMine && !game.multiplayer && canPlay ? readRemixSpec(game) : null),
    [canPlay, game, isMine],
  );
  const isTopEarning = isTopEarningGame(game);
  const subtitleParts = [
    t(genreLabels[game.genre]),
    isTopEarning ? t('Top earning') : null,
    !game.external && game.plays > 0 ? formatPlays(game.plays, locale) : null,
  ].filter((part): part is string => Boolean(part));

  return (
    <article
      className="om-sa-game-tile om-sa-game-showcase-card"
      data-card-style="gallery"
      data-orientation={game.orientation ?? 'landscape'}
      data-game-preview-id={!isMine ? game.id : undefined}
      data-selected={isSelected || undefined}
      data-playing={isPlaying || undefined}
    >
      <div className="om-sa-game-tile-media">
        <Button
          variant="plain"
          type="button"
          className="om-sa-game-tile-cover"
          style={{ aspectRatio: coverAspectRatio }}
          aria-label={canPlay ? t('Try game: {title}', { title }) : t('Play {title}', { title })}
          disabled={game.multiplayer && !canPlay}
          onClick={() => onPlay(game)}
        >
          <GameTilePoster
            key={cover ?? ''}
            cover={cover}
            title={title}
            register={registerGameCover}
            readCoverState={readCoverState}
            onSettled={onCoverSettled}
          />
          {preview}
          {status && (
            <span className="om-sa-game-status" data-tone={game.status}>
              {game.status === 'building' && <RiLoader4Line size={12} />}
              {t(status)}
            </span>
          )}
          {game.external && !game.external.embeddable && (
            <span className="om-sa-game-status">
              <RiExternalLinkLine size={12} />
              {t('External link')}
            </span>
          )}
          {game.multiplayer && !status && (
            <span className="om-sa-game-status">
              <RiGroupLine size={12} />
              {t('{count} players', { count: game.maxPlayers })}
            </span>
          )}
        </Button>

        {(!game.multiplayer || canDeploy) && (
          <div className="om-sa-game-tile-actions" data-visible={isSelected || undefined}>
            {canDeploy && (game.status === 'ready' || game.status === 'published') && (
              <Button
                variant="plain"
                type="button"
                className="om-sa-game-tile-deploy"
                title={t('Share')}
                aria-label={`${t('Share')}: ${title}`}
                onClick={() => onDeploy(game)}
              >
                <RiShareForwardLine size={13} />
              </Button>
            )}
            {/* The 1-click reskin entry sits between share and remix and opens the template detail directly. */}
            {reskinTemplate && (
              <GameSkinStrip
                template={reskinTemplate}
                onOpen={() => onOpenSkin(game)}
              />
            )}
            {!game.multiplayer && !isExternalEmbedRemixBlocked(game.id) && (
              <Button
                variant="plain"
                type="button"
                className="om-sa-game-tile-remix"
                data-composer-source
                data-selected={isSelected ? true : undefined}
                aria-pressed={isSelected}
                title={`${isMine ? t('Attach') : t('Remix', undefined, 'game')}: ${title}`}
                aria-label={`${isMine ? t('Attach') : t('Remix', undefined, 'game')}: ${title}`}
                onClick={() => onRemix(game, isSelected)}
              >
                <RemixIcon
                  name={isMine ? (isSelected ? 'check-line' : 'add-line') : 'sparkling-line'}
                  size={12}
                />
                <span>
                  {isMine ? (isSelected ? t('Selected') : t('Attach')) : t('Remix', undefined, 'game')}
                </span>
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="om-sa-game-tile-meta">
        <div className="om-sa-showcase-meta">
          <strong title={title}>{title}</strong>
          {showSharePlayStats && isMine && game.shareStats?.status === 'published' ? (
            <small className="om-sa-game-tile-plays" data-testid="sa-game-tile-live-stats">
              {gameSharePlayCounts(game.shareStats).plays > 0 ? (
                t('{players} players · {plays} plays', {
                  players: gameSharePlayCounts(game.shareStats).uniquePlayers.toLocaleString(locale),
                  plays: gameSharePlayCounts(game.shareStats).plays.toLocaleString(locale),
                })
              ) : t('Live')}
            </small>
          ) : subtitleParts.length > 0 && (
            <small title={subtitleParts.join(' · ')}>{subtitleParts.join(' · ')}</small>
          )}
        </div>
        <div className="om-sa-game-tile-play-meta">
          <span
            className="om-sa-showcase-action-cue"
            data-playing={isPlaying || undefined}
            aria-hidden="true"
          >
            <RiPlayFill size={12} />
            <span>{isPlaying ? t('Playing') : t('Try game')}</span>
          </span>
        </div>
      </div>
    </article>
  );
});

const LazyOpenDesignCatalogSurface = lazyWithChunkReload(
  () => import('../opendesign/OpenDesignStudioSurface'),
);

function TemplateSearchField({ value, label, onChange }: {
  value: string;
  label: string;
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  return (
    <Input
      size="default"
      className="om-sa-game-search om-sa-design-search"
      prefix={<RiSearchLine size={14} className="text-text-muted" />}
      suffix={value ? (
        <Button
          variant="plain"
          className="om-sa-game-search-clear"
          aria-label={t('Clear')}
          onClick={() => onChange('')}
        >
          <RiCloseLine size={12} />
        </Button>
      ) : undefined}
      value={value}
      placeholder={label}
      aria-label={label}
      onChange={event => onChange(event.target.value)}
    />
  );
}

export function ModeResourceShowcase({
  active = true,
  browseGameTemplates = false,
  browseGameNews = false,
  mode,
  attachments,
  composerText = '',
  modeOptions,
  playingGameId = null,
  onChangeModeOptions,
  onToggleAttachment,
  onPlayGame,
  onDeployGame,
  latestRemixedGame = null,
  onSurpriseMe,
  onGameLibraryCount,
  onPreloadGameFeed,
  composer,
  showTabSweep = false,
  motionScenes,
  onApplyTemplate,
  onFocusComposer,
  onPickPrompt,
  onOpenAllResources,
  onOpenGameStudio,
  onOpenInDesignStudio,
  onOpenMotionEditor,
  motionEditorDisabled = false,
}: {
  active?: boolean;
  browseGameTemplates?: boolean;
  browseGameNews?: boolean;
  mode: SuperAgentModeSpec;
  attachments: SuperAgentResourceAttachment[];
  composerText?: string;
  modeOptions?: ModeComposerOptions;
  playingGameId?: string | null;
  onChangeModeOptions?: (patch: Partial<ModeComposerOptions>, explicitKeys?: readonly string[]) => void;
  onToggleAttachment: (item: SuperAgentResourceAttachment) => boolean | void;
  onPlayGame?: (game: GameCard, leaderboardOrigin?: LeaderboardOrigin) => void;
  onDeployGame?: (game: GameCard) => void;
  /** Copy a template into the user's own games straight from the tile. */
  onRemixGame?: (game: GameCard) => void | Promise<GameCard | null | void>;
  /** Most recently remixed game created outside or inside the showcase so "My games" stays fresh. */
  latestRemixedGame?: GameCard | null;
  onSurpriseMe?: () => void | Promise<void>;
  onGameLibraryCount?: (count: number | undefined) => void;
  onPreloadGameFeed?: (target?: 'surprise') => void;
  composer: ReactNode;
  showTabSweep?: boolean;
  motionScenes?: {
    selectedIndex: number;
    showSweep: boolean;
    disabled: boolean;
    onSelect: (index: number) => void;
    tabs: ReturnType<typeof import('./studioPromptStarters').getMotionSceneTabs>;
  };
  onApplyTemplate: (options?: { remix?: boolean }) => void;
  onFocusComposer?: () => void;
  onPickPrompt: (prompt: string, meta?: PickPromptMeta) => void;
  onOpenAllResources: (category: ResourceCategoryTab) => void;
  onOpenGameStudio?: () => void;
  onOpenInDesignStudio?: (projectId: string) => void;
  onOpenMotionEditor?: (projectId: string) => void;
  motionEditorDisabled?: boolean;
}) {
  const { t, locale } = useI18n();
  const isZh = isChineseLocale(locale);
  const templateHeadingId = useId();

  // Motion & Cinema modes share Explore's full covered Motion template catalog.
  const coveredMotion = useCoveredTemplates(locale, mode.id === 'motion' || mode.id === 'media', { showFirstPage: true });
  const canCreateFromQuery = !composerText.trim() && !attachments.length;
  const [motionQuery, setMotionQuery] = useState('');
  const motionCatalog = useMemo(
    () => coveredMotion.catalog ?? coveredMotion.firstPage?.items ?? [],
    [coveredMotion.catalog, coveredMotion.firstPage],
  );
  const searchingMotion = Boolean(motionQuery.trim());
  const sceneTabs = motionScenes?.tabs;
  const scene = motionScenes?.tabs[motionScenes.selectedIndex]?.scene;
  const motionGroups = useMemo(() => sceneTabs
    ? motionSceneGroups(motionCatalog, sceneTabs, t)
    : motionDiscoveryGroups(motionCatalog, t), [motionCatalog, sceneTabs, t]);
  const motionBrands = useMemo(() => rankDiscoverySeries(groupBrandSeries(motionCatalog)).slice(0, 100), [motionCatalog]);

  // Catalogs loaded when the associated mode or tab needs them.
  const [designTemplates, setDesignTemplates] = useState<SuperAgentResourceAttachment[] | null>(null);
  const [designProjects, setDesignProjects] = useState<SuperAgentResourceAttachment[] | null>(null);
  const [designSkills, setDesignSkills] = useState<SuperAgentResourceAttachment[] | null>(null);
  const cloud = useCloudDisklessMode();
  const cloudGuest = useIsKnownCloudGuest();
  const accountEpoch = useCloudAccountEpoch();
  const cacheOwner = useSyncExternalStore(subscribeSuperAgentCacheOwner, superAgentCacheOwner, superAgentCacheOwner);
  const designStudioEnabled = useCloudFeatureEnabled('designStudio');
  const opendesignCloudEnabled = cloud && useCloudFeatureEnabled('opendesignCloud');
  const [catalogToolsHost, setCatalogToolsHost] = useState<HTMLDivElement | null>(null);
  const useOpenDesignCloudCatalog = mode.id === 'design' && opendesignCloudEnabled && modeOptions?.designFormat !== 'image';
  const sharePlayStatsEnabled = useCloudFeatureEnabled('sharePlayStats');
  const [gameCatalog, setGameCatalog] = useState<GameCard[]>(() => (cloud ? communityGames : [...communityGames, ...starterBundledGames]));
  // External H5 single games stay isolated from Explore's template grid and only feed the dedicated leaderboard column.
  const externalPlayableGames = useExternalPlayableGames(mode.id === 'game');
  const [pickingTrial, setPickingTrial] = useState(false);
  const [loadingKind, setLoadingKind] = useState<string | null>(null);

  useEffect(() => {
    if (!latestRemixedGame) return;
    setGameCatalog(prev => [latestRemixedGame, ...prev.filter(item => item.id !== latestRemixedGame.id)]);
  }, [latestRemixedGame]);

  const [activeFilter, setActiveFilter] = useState<string>('all');
  const scopedMotionTemplates = useMemo(() => {
    if (activeFilter === 'all') return motionCatalog;
    if (activeFilter === 'top-100-brands') return motionBrands.map(brand => brand.items[0]);
    return motionGroups.find(group => group.id === activeFilter)?.items ?? [];
  }, [activeFilter, motionCatalog, motionBrands, motionGroups]);
  const motionIndex = useMemo(() => searchingMotion
    ? prepareTemplateSearchIndex(scopedMotionTemplates.map(motionSearchItem), t) : [], [scopedMotionTemplates, searchingMotion, t]);
  const matchingMotionTemplates = useMemo(() => searchingMotion
    ? rankTemplateSearch(motionIndex, motionQuery).map(result => result.item)
    : scopedMotionTemplates, [searchingMotion, motionIndex, motionQuery, scopedMotionTemplates]);
  const [gameShowcaseTab, setGameShowcaseTab] = useState('templates');
  const gameDiscoveryAvailable = isCloudFeatureEnabled('gameStudio', cloud);
  const showGameTemplates = mode.id === 'game' && gameShowcaseTab === 'templates';
  const showGameNews = mode.id === 'game' && gameShowcaseTab === 'news';
  const needsGameCatalog = gameShowcaseTab === 'leaderboards' || showGameNews || (showGameTemplates && activeFilter === 'community');
  // The Community tab carries a dot until it is opened once after new items arrive.
  const communityChrome = useOptionalWorkspaceChrome();
  const [communityUnseen, setCommunityUnseen] = useState(() => hasUnseenCommunityItemsHint());
  useEffect(() => {
    if (showGameNews || activeFilter === 'community') {
      markCommunityTabVisited();
      setCommunityUnseen(false);
    }
  }, [showGameNews, activeFilter]);
  // A request that has been answered must not steer the next visit (e.g. Explore → "View all" a few seconds later).
  useEffect(() => { if (!active || mode.id !== 'game') clearCommunityTabRequest(); }, [active, mode.id]);
  const handleCloudNavigateDesign = useCallback(({ projectId: nextProjectId }: { projectId: string | null }) => {
    if (nextProjectId) onOpenInDesignStudio?.(nextProjectId);
  }, [onOpenInDesignStudio]);
  const lastAutoTemplatePromptRef = useRef<string | null>(null);
  const handleCloudAttachResource = useCallback((item: SuperAgentResourceAttachment) => {
    if (onToggleAttachment(item)) {
      if (item.kind === 'design-template' && item.prompt) {
        const current = composerText.trim();
        if (!current || current === lastAutoTemplatePromptRef.current) {
          lastAutoTemplatePromptRef.current = item.prompt.trim();
          onPickPrompt(item.prompt, { referenceImage: null });
        }
      }
      onApplyTemplate();
      onFocusComposer?.();
    }
  }, [composerText, onToggleAttachment, onPickPrompt, onApplyTemplate, onFocusComposer]);
  const [designQuery, setDesignQuery] = useState('');
  const [gameQuery, setGameQuery] = useState('');
  const [committedGameQuery, setCommittedGameQuery] = useState('');
  const [gameSearchComposing, setGameSearchComposing] = useState(false);
  const gameSearchComposingRef = useRef(false);
  const applyGameQuery = useCallback((next: string) => {
    setGameQuery(next);
    if (!gameSearchComposingRef.current) setCommittedGameQuery(next);
  }, []);
  const commitGameQuery = useCallback((next: string) => {
    gameSearchComposingRef.current = false;
    setGameSearchComposing(false);
    setGameQuery(next);
    setCommittedGameQuery(next);
  }, []);
  const [gameSort, setGameSort] = useState<GameSort>('relevance');
  const pagedGames = cloud && mode.id === 'game';
  const gallery = useGameGallery(Boolean(active && pagedGames && activeFilter !== 'community' && showGameTemplates), activeFilter, committedGameQuery, gameSort, locale);
  const galleryCounts = gallery.counts;
  const [visibleCount, setVisibleCount] = useState(PAGE_BATCH_SIZE);
  const [showcaseBarStuck, setShowcaseBarStuck] = useState(false);
  const gameTitleRef = useRef<HTMLDivElement>(null);
  const showcaseSectionRef = useRef<HTMLElement | null>(null);
  const registerGameCover = useGameCoverLookahead(showcaseSectionRef, pagedGames && active && activeFilter !== 'community' && showGameTemplates);
  const showcaseBarSentinelRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const scrollToShowcase = useCallback((destination: 'templates' | 'game-title', navigation?: 'instant' | 'smooth') => {
    const target = destination === 'templates' ? showcaseSectionRef.current : gameTitleRef.current;
    if (!target) return;
    const reducedMotion = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = navigation === 'instant' ? 'instant' : reducedMotion ? 'auto' : 'smooth';
    const scroller = target.closest<HTMLElement>('.om-sa-messages');
    if (scroller && typeof scroller.scrollTo === 'function') {
      const viewportTop = scroller.getBoundingClientRect().top;
      const compactHeader = navigation
        ? scroller.closest('.om-sa-stream')?.querySelector('.om-sa-stream-head[data-compact-landing]')
        : null;
      const topInset = compactHeader
        ? Math.max(16, compactHeader.getBoundingClientRect().bottom - viewportTop + 8)
        : 16;
      const offset = target.getBoundingClientRect().top - viewportTop - topInset;
      if (!navigation && destination === 'templates' && offset <= 32) return;
      if (Math.abs(offset) > 1) {
        scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + offset), behavior });
      }
      return;
    }
    target.scrollIntoView?.({ behavior, block: 'start' });
  }, []);

  const publishedGameTemplates = useMemo(
    () => gameCatalog.filter(isMarketGame),
    [gameCatalog],
  );
  // Random trials include external games that aren't in the template library.
  const libraryCount = pagedGames ? galleryCounts.all : publishedGameTemplates.length;
  useEffect(() => {
    if (active && mode.id === 'game') onGameLibraryCount?.(libraryCount);
  }, [active, mode.id, onGameLibraryCount, libraryCount]);
  const gameTheme: GameHeroTheme = modeOptions?.gamePlayableAd === false ? 'epic' : 'money';
  const myGames = useMemo(
    () => gameCatalog.filter(g => g.source === 'mine').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [gameCatalog],
  );


  const isVideoMode = mode.id === 'motion' || mode.id === 'media';
  const isMotionGraphicsView =
    (mode.id === 'motion' && modeOptions?.motionEngine !== 'video-model')
    || (mode.id === 'media' && modeOptions?.mediaSubMode === 'motion');
  const isPureVideoView = isVideoMode && !isMotionGraphicsView;
  const effectiveHeroMode = isPureVideoView
    ? (findSuperAgentMode('media') ?? mode)
    : isMotionGraphicsView
      ? (findSuperAgentMode('motion') ?? mode)
      : mode;
  // Build real categories & live counts per mode.
  const filters = useMemo<FilterOption[]>(() => {
    const motionGraphicsFilters = (): FilterOption[] => {
      if (!motionCatalog.length) return [];
      const hasFull = Boolean(coveredMotion.catalog);
      return [
        { id: 'all', label: 'All templates', count: hasFull ? motionCatalog.length : undefined },
        ...(sceneTabs || motionBrands.length ? [{ id: 'top-100-brands', label: 'TOP 100 brands' }] : []),
        ...motionGroups.map(group => ({ id: group.id, label: group.label, count: hasFull ? group.items.length : undefined })),
      ];
    };
    const pureVideoFilters = (): FilterOption[] => [
      { id: 'all-media', label: 'All video', count: buildCinemaCardsByCategory('all-media', isZh).length },
      { id: 'cinema', label: 'Cinema Studio', count: cinemaTemplates.length },
      { id: 'seedance', label: 'Seedance 2.5', count: seedanceStory.cases.length },
      { id: 'video-scenes', label: 'Camera & multi-shot', count: buildCinemaCardsByCategory('video-scenes', isZh).length },
      { id: 'asset', label: 'Workspace Assets' },
    ];
    switch (mode.id) {
      case 'design': {
        if (modeOptions?.designFormat === 'image') {
          return [
            { id: 'all-image', label: 'All image scenes', count: buildImageCardsByCategory('all-image', isZh).length },
            { id: 'gpt-image', label: 'GPT Image 2.6', count: gptImageStory.cases.length },
            { id: 'text-to-image', label: 'Text to image', count: sceneExamples['text-to-image'].length },
            { id: 'image-edit', label: 'Image edit', count: sceneExamples['image-edit'].length },
            { id: 'remove-background', label: 'Remove background', count: sceneExamples['remove-background'].length },
            { id: 'relight', label: 'Relight', count: sceneExamples.relight.length },
            { id: 'image-blend', label: 'Image blend', count: sceneExamples['image-blend'].length },
            { id: 'asset', label: 'Workspace Assets' },
            { id: 'brand-kit', label: 'Brand Kits' },
          ];
        }
        return [
          { id: 'all', label: 'All templates', count: designTemplates ? designTemplates.length : undefined },
          ...designScenarios.map(sc => ({
            id: sc.id,
            label: sc.label,
            count: designTemplates ? designTemplates.filter(i => i.scenario === sc.id).length : undefined,
          })),
          ...(designProjects && designProjects.length > 0
            ? [{ id: 'my-designs', label: 'My designs', count: designProjects.length }]
            : []),
          { id: 'brand-kit', label: 'Brand Kits' },
          { id: 'design-skill', label: 'Design Skills', count: designSkills?.length },
        ];
      }
      case 'coding':
        return [];
      case 'research': {
        const all = (designTemplates ?? []).filter(isResearchTemplate);
        const reports = all.filter(isResearchReportTemplate);
        const boards = all.filter(isResearchBoardTemplate);
        const decks = all.filter(isResearchDeckTemplate);
        return [
          { id: 'all', label: 'All templates', count: designTemplates ? all.length : undefined },
          { id: 'reports', label: 'Reports & Memos', count: designTemplates ? reports.length : undefined },
          { id: 'boards', label: 'Decision Boards', count: designTemplates ? boards.length : undefined },
          { id: 'decks', label: 'Research Decks', count: designTemplates ? decks.length : undefined },
          ...(designProjects && designProjects.length > 0
            ? [{ id: 'my-designs', label: 'My designs', count: designProjects.length }]
            : []),
          { id: 'brand-kit', label: 'Brand Kits' },
          { id: 'design-skill', label: 'Design Skills', count: designSkills?.length },
        ];
      }
      case 'visualization': {
        const all = (designTemplates ?? []).filter(isVizTemplate);
        const dashboards = all.filter(isVizDashboardTemplate);
        const charts = all.filter(isVizChartOrDiagramTemplate);
        const webgl = all.filter(item => item.scenario === 'webgl');
        return [
          { id: 'all', label: 'All templates', count: designTemplates ? all.length : undefined },
          { id: 'dashboards', label: 'Dashboards', count: designTemplates ? dashboards.length : undefined },
          { id: 'charts', label: 'Charts & Diagrams', count: designTemplates ? charts.length : undefined },
          { id: 'webgl', label: '3D & WebGL', count: designTemplates ? webgl.length : undefined },
          ...(designProjects && designProjects.length > 0
            ? [{ id: 'my-designs', label: 'My designs', count: designProjects.length }]
            : []),
          { id: 'brand-kit', label: 'Brand Kits' },
          { id: 'design-skill', label: 'Design Skills', count: designSkills?.length },
        ];
      }
      case 'website': {
        const all = (designTemplates ?? []).filter(i => i.scenario !== 'deck' && i.scenario !== 'document' && i.scenario !== 'webgl');
        const proto = (designTemplates ?? []).filter(i => i.scenario === 'prototype');
        const mobile = (designTemplates ?? []).filter(i => i.scenario === 'mobile-app');
        const live = (designTemplates ?? []).filter(i => i.scenario === 'live-artifact');
        const clone = (designTemplates ?? []).filter(i => i.scenario === 'web-clone');
        return [
          { id: 'all', label: 'All templates', count: designTemplates ? all.length : undefined },
          { id: 'prototype', label: 'Prototype', count: designTemplates ? proto.length : undefined },
          { id: 'mobile-app', label: 'Mobile App', count: designTemplates ? mobile.length : undefined },
          { id: 'live-artifact', label: 'Live artifact', count: designTemplates ? live.length : undefined },
          ...(clone.length ? [{ id: 'web-clone', label: 'Website clone', count: clone.length }] : []),
          { id: 'brand-kit', label: 'Brand Kits' },
          { id: 'design-skill', label: 'Design Skills', count: designSkills?.length },
        ];
      }
      case 'deck':
      case 'document': {
        const decks = (designTemplates ?? []).filter(i => i.scenario === 'deck');
        const docs = (designTemplates ?? []).filter(i => i.scenario === 'document');
        return [
          { id: 'all', label: 'All templates', count: designTemplates ? decks.length + docs.length : undefined },
          { id: 'deck', label: 'Slide deck', count: designTemplates ? decks.length : undefined },
          { id: 'document', label: 'Document', count: designTemplates ? docs.length : undefined },
          { id: 'brand-kit', label: 'Brand Kits' },
          { id: 'design-skill', label: 'Design Skills', count: designSkills?.length },
        ];
      }
      case 'game': {
        const topEarningCount = pagedGames ? galleryCounts['top-earning'] : publishedGameTemplates.filter(isTopEarningGame).length;
        const portraitCount = pagedGames ? galleryCounts.portrait : publishedGameTemplates.filter(g => g.orientation === 'portrait').length;
        return [
          { id: 'all', label: 'All games', count: libraryCount },
          ...(!gameDiscoveryAvailable ? [{ id: 'community', label: 'Community' }] : []),
          ...(topEarningCount > 0 ? [{ id: 'top-earning', label: 'Top earning', count: topEarningCount }] : []),
          ...((pagedGames ? galleryCounts.mine : myGames.length) > 0 ? [{ id: 'mine', label: 'My games', count: pagedGames ? galleryCounts.mine : myGames.length }] : []),
          ...galleryGenres.map(({ id, tag }) => ({
            id: `genre:${id}`,
            label: gameTagLabel(tag, locale),
            count: pagedGames ? galleryCounts['genre:' + id] ?? 0 : publishedGameTemplates.filter(item => galleryGenreId(item) === id).length,
          })),
          { id: 'portrait', label: 'Playable ads', count: portraitCount },
        ];
      }
      case 'motion':
      case 'media': {
        return isPureVideoView ? pureVideoFilters() : motionGraphicsFilters();
      }
      case 'image': {
        return [
          { id: 'all-image', label: 'All image scenes', count: buildImageCardsByCategory('all-image', isZh).length },
          { id: 'gpt-image', label: 'GPT Image 2.6', count: gptImageStory.cases.length },
          { id: 'text-to-image', label: 'Text to image', count: sceneExamples['text-to-image'].length },
          { id: 'image-edit', label: 'Image editing', count: sceneExamples['image-edit'].length },
          { id: 'remove-background', label: 'Remove background', count: sceneExamples['remove-background'].length },
          { id: 'image-blend', label: 'Image blend', count: sceneExamples['image-blend'].length },
          { id: 'relight', label: 'Relight', count: sceneExamples.relight.length },
          { id: 'design-template', label: 'Design templates', count: designTemplates?.length },
          { id: 'asset', label: 'Workspace Assets' },
          { id: 'brand-kit', label: 'Brand Kits' },
        ];
      }
      case 'audio': {
        return [
          { id: 'all-audio', label: 'All audio', count: buildCinemaCardsByCategory('all-audio', isZh).length },
          { id: 'music', label: 'Music & Soundtracks', count: sceneExamples.music.length },
          { id: 'speech', label: 'Voiceover & Speech', count: sceneExamples.speech.length },
          { id: 'asset', label: 'Workspace Audio' },
        ];
      }
      case 'tv':
        return [];
    }
  }, [mode.id, modeOptions?.designFormat, isPureVideoView, designTemplates, designProjects, designSkills, publishedGameTemplates, myGames, pagedGames, galleryCounts, libraryCount, gameDiscoveryAvailable, coveredMotion.catalog, motionCatalog, motionGroups, motionBrands, sceneTabs, isZh, locale]);

  const brandKitList = useWorkspaceResourceList('brand-kit', active && filters.some(filter => filter.id === 'brand-kit'));
  const resourceQuery = mode.id === 'design' || mode.id === 'research' || mode.id === 'visualization' || isMotionGraphicsView
    ? designQuery.trim().toLocaleLowerCase()
    : '';
  const assetModality = mode.id === 'audio' ? 'audio' : isPureVideoView ? 'video' : 'image';
  const assetList = useWorkspaceResourceList('asset', active && filters.some(filter => filter.id === 'asset'), assetModality, resourceQuery);
  const brandKits = useMemo(() => brandKitList.state.status === 'ready'
    ? filterByShowcaseQuery(brandKitList.state.items, resourceQuery)
    : null, [brandKitList.state, resourceQuery]);
  const assets = assetList.state.status === 'ready' ? assetList.state.items : null;
  const activeResourceList = activeFilter === 'brand-kit' ? brandKitList : activeFilter === 'asset' ? assetList : null;
  const workspaceCounts: Record<string, number | undefined> = {
    'brand-kit': brandKits?.length,
    asset: assetList.state.status === 'ready' ? assetList.state.total : undefined,
  };

  // Reset active tab when switching mode.
  useEffect(() => {
    if (mode.id !== 'design' && mode.id !== 'game' && !isVideoMode) {
      setActiveFilter(filters[0]?.id ?? 'all');
    }
    setDesignQuery('');
    commitGameQuery('');
    setGameSort('relevance');
    setVisibleCount(PAGE_BATCH_SIZE);
  }, [mode.id]);

  // Resolve both URL views and entry requests here so a mode reset cannot overwrite News.
  useEffect(() => {
    if (!active || mode.id !== 'game') return;
    const wantsNews = browseGameNews || consumeCommunityTabRequest();
    setGameShowcaseTab(wantsNews && gameDiscoveryAvailable ? 'news' : 'templates');
    setActiveFilter(wantsNews && !gameDiscoveryAvailable ? 'community' : 'all');
    commitGameQuery('');
    setGameSort('relevance');
    if (!wantsNews && !browseGameTemplates) return;
    const frame = requestAnimationFrame(() => scrollToShowcase('templates', wantsNews ? 'smooth' : 'instant'));
    return () => cancelAnimationFrame(frame);
  }, [active, mode.id, browseGameTemplates, browseGameNews, gameDiscoveryAvailable, commitGameQuery, scrollToShowcase]);

  // Only a new scene or mode selects a filter. Browsing the gallery never changes the composer.
  useEffect(() => {
    if (!isVideoMode) return;
    setMotionQuery('');
    setActiveFilter(isPureVideoView ? 'all-media' : scene ? 'motion-' + scene : 'all');
  }, [isVideoMode, isPureVideoView, scene]);

  const prevAudioTypeRef = useRef(modeOptions?.audioType);
  useEffect(() => {
    const nextAudioType = modeOptions?.audioType;
    const prevAudioType = prevAudioTypeRef.current;
    prevAudioTypeRef.current = nextAudioType;
    if (mode.id === 'audio' && nextAudioType && prevAudioType && nextAudioType !== prevAudioType) {
      setActiveFilter(nextAudioType === 'voiceover' ? 'speech' : 'music');
    }
  }, [mode.id, modeOptions?.audioType]);

  const prevImageSceneRef = useRef<ImageDesignScene | undefined>(modeOptions?.imageScene);

  // Sync Design Studio showcase filter with the selected design medium & module.
  useEffect(() => {
    if (mode.id !== 'design') return;
    setActiveFilter(
      modeOptions?.designFormat === 'image'
        ? 'all-image'
        : (modeOptions?.designScenario ?? 'prototype'),
    );
  }, [mode.id, modeOptions?.designFormat, modeOptions?.designScenario]);

  // Sync Image scene pill changes into the Image showcase tab.
  useEffect(() => {
    const nextScene = modeOptions?.imageScene;
    const prevScene = prevImageSceneRef.current;
    prevImageSceneRef.current = nextScene;
    if (mode.id === 'design' && modeOptions?.designFormat === 'image' && nextScene && prevScene && nextScene !== prevScene) {
      setActiveFilter(nextScene);
    }
  }, [mode.id, modeOptions?.designFormat, modeOptions?.imageScene]);

  useEffect(() => {
    if (mode.id === 'design') setDesignQuery('');
  }, [mode.id, modeOptions?.designFormat]);

  const prevResearchFormatRef = useRef<ResearchDeliverableFormat | undefined>(modeOptions?.researchFormat);
  useEffect(() => {
    const next = modeOptions?.researchFormat;
    const prev = prevResearchFormatRef.current;
    prevResearchFormatRef.current = next;
    if (mode.id === 'research' && next && prev && next !== prev) {
      setActiveFilter(researchFormatToFilter(next));
    }
  }, [mode.id, modeOptions?.researchFormat]);

  const prevVizTypeRef = useRef<VisualizationType | undefined>(modeOptions?.vizType);
  useEffect(() => {
    const next = modeOptions?.vizType;
    const prev = prevVizTypeRef.current;
    prevVizTypeRef.current = next;
    if (mode.id === 'visualization' && next && prev && next !== prev) {
      setActiveFilter(vizTypeToFilter(next));
    }
  }, [mode.id, modeOptions?.vizType]);

  // Reset visible scroll window when filter changes.
  useEffect(() => {
    setVisibleCount(PAGE_BATCH_SIZE);
  }, [activeFilter, designQuery, motionQuery, committedGameQuery, gameSort]);

  // A sign-in must replace the guest's empty design catalogs with the real workspace lists, and an
  // in-place sign-out must drop the previous account's private designs and skills. KeepAliveSlot
  // keeps this component mounted, so nothing else would re-read them across the transition.
  useEffect(() => {
    setDesignTemplates(null);
    setDesignProjects(null);
    setDesignSkills(null);
  }, [cloudGuest, accountEpoch, cacheOwner, designStudioEnabled]);

  // Fetch the remaining design and game catalogs as needed.
  useEffect(() => {
    let cancelled = false;
    const ensure = async (kind: 'design-template' | 'design-project' | 'design-skill') => {
      if (kind === 'design-template' && designTemplates !== null) return;
      if (kind === 'design-project' && designProjects !== null) return;
      if (kind === 'design-skill' && designSkills !== null) return;
      if (cloudGuest) {
        if (kind === 'design-project') {
          setDesignProjects([]);
          return;
        }
        if (!embeddedEditors || (mode.id === 'design' && !designStudioEnabled)) {
          if (kind === 'design-template') setDesignTemplates([]);
          if (kind === 'design-skill') setDesignSkills([]);
          return;
        }
        setLoadingKind(kind);
        try {
          if (kind === 'design-template') {
            const items = await loadPublicDesignTemplates();
            if (!cancelled) setDesignTemplates(items);
          } else if (kind === 'design-skill') {
            const { skills } = await designClient.listSkills();
            if (!cancelled) setDesignSkills(skills.map(designSkillToAttachment));
          }
        } catch (error: unknown) {
          if (cancelled || (error instanceof Error && error.name === 'AbortError')) return;
          if (kind === 'design-template') setDesignTemplates([]);
          if (kind === 'design-skill') setDesignSkills([]);
        } finally {
          if (!cancelled) setLoadingKind(prev => (prev === kind ? null : prev));
        }
        return;
      }
      setLoadingKind(kind);
      try {
        const res = await fetchWorkspaceResources({ kind, limit: 600 });
        if (cancelled) return;
        if (kind === 'design-template') setDesignTemplates(res.items);
        if (kind === 'design-project') setDesignProjects(res.items);
        if (kind === 'design-skill') setDesignSkills(res.items);
      } catch (error: unknown) {
        // An in-flight workspace-owner change (e.g. cold-start identity hydration) throws AbortError;
        // leave the state unset so the cacheOwner reset re-fetches cleanly instead of pinning [].
        if (cancelled || (error instanceof Error && error.name === 'AbortError')) return;
        if (cancelled) return;
        if (kind === 'design-template') setDesignTemplates([]);
        if (kind === 'design-project') setDesignProjects([]);
        if (kind === 'design-skill') setDesignSkills([]);
      } finally {
        if (!cancelled) setLoadingKind(prev => (prev === kind ? null : prev));
      }
    };

    if (mode.id === 'design') {
      if (modeOptions?.designFormat !== 'image' && !useOpenDesignCloudCatalog) {
        void ensure('design-template');
        void ensure('design-project');
        void ensure('design-skill');
      }
    } else if (mode.id === 'website' || mode.id === 'deck' || mode.id === 'research' || mode.id === 'visualization') {
      void ensure('design-template');
      if (mode.id === 'research' || mode.id === 'visualization') {
        void ensure('design-project');
      }
      void ensure('design-skill');
    } else if (mode.id === 'game' && (!pagedGames || needsGameCatalog)) {
      const applyBundledFallback = () => {
        if (cloud) return;
        void loadBundledGames().then(
          bundled => { if (!cancelled) setGameCatalog([...communityGames, ...bundled]); },
          () => { /* fail-open: offline bundled catalog failure keeps communityGames */ },
        );
      };
      void gameApi.catalog(cloud ? locale : undefined).then(res => {
        if (cancelled || !Array.isArray(res?.games)) return;
        if (pagedGames || res.games.length || res.templateSource === 'prism') {
          setGameCatalog([...communityGames, ...res.games]);
        } else {
          applyBundledFallback();
        }
      }).catch(() => applyBundledFallback());
    } else if (mode.id === 'image' && activeFilter === 'design-template') {
      void ensure('design-template');
    }

    return () => {
      cancelled = true;
    };
  }, [mode.id, modeOptions?.designFormat, useOpenDesignCloudCatalog, activeFilter, needsGameCatalog, designTemplates, designProjects, designSkills, pagedGames, cloud, cloudGuest, cacheOwner, designStudioEnabled, locale]);

  // Resolve active curated cards (Image / Cinema / Audio / AI Video).
  const curatedCards = useMemo<CuratedShowcaseCard[] | null>(() => {
    if (mode.id === 'design' && modeOptions?.designFormat === 'image' && activeFilter !== 'asset' && activeFilter !== 'brand-kit') {
      const base = buildImageCardsByCategory(activeFilter, isZh);
      const needle = designQuery.trim().toLocaleLowerCase();
      if (!needle) return base;
      return base.filter(card =>
        [card.title, t(card.title), ...(Array.isArray(card.subtitle) ? card.subtitle : [card.subtitle]), card.prompt]
          .some(text => text.toLocaleLowerCase().includes(needle)),
      );
    }
    if (mode.id === 'image' && activeFilter !== 'asset' && activeFilter !== 'brand-kit' && activeFilter !== 'design-template') {
      return buildImageCardsByCategory(activeFilter, isZh);
    }
    if ((isPureVideoView || mode.id === 'audio') && activeFilter !== 'asset') {
      return buildCinemaCardsByCategory(activeFilter, isZh, mode.id);
    }
    return null;
  }, [mode.id, modeOptions?.designFormat, isPureVideoView, activeFilter, designQuery, isZh, t]);

  // Resolve full resource items for all other tabs (NO 12-item cap!).
  const resourceItems = useMemo<ShowcaseResource[]>(() => {
    if (curatedCards) return [];
    const applyDesignSearch = (items: SuperAgentResourceAttachment[]) => filterByShowcaseQuery(items, resourceQuery);
    if ((mode.id === 'design' || mode.id === 'research' || mode.id === 'visualization') && activeFilter === 'my-designs') {
      return applyDesignSearch(designProjects ?? []);
    }
    if (activeFilter === 'brand-kit') return brandKits ?? [];
    if (activeFilter === 'design-template') return applyDesignSearch(designTemplates ?? []);
    if (activeFilter === 'design-skill') {
      const all = designSkills ?? [];
      if (mode.id === 'design') {
        const activeScen = modeOptions?.designScenario ?? 'prototype';
        return applyDesignSearch([...all].sort((a, b) => Number(b.scenario === activeScen) - Number(a.scenario === activeScen)));
      }
      if (mode.id === 'research') {
        const score = (s: SuperAgentResourceAttachment) =>
          (RESEARCH_SKILL_IDS.has(s.id) ? 2 : 0) + (s.scenario === 'document' || s.scenario === 'deck' ? 1 : 0);
        return applyDesignSearch([...all].sort((a, b) => score(b) - score(a)));
      }
      if (mode.id === 'visualization') {
        const score = (s: SuperAgentResourceAttachment) =>
          (VIZ_SKILL_IDS.has(s.id) ? 2 : 0) + (s.scenario === 'live-artifact' || s.scenario === 'webgl' ? 1 : 0);
        return applyDesignSearch([...all].sort((a, b) => score(b) - score(a)));
      }
      if (mode.id === 'deck') {
        const scoped = all.filter(s => s.scenario === 'deck' || s.scenario === 'document');
        return scoped.length ? scoped : all;
      }
      if (mode.id === 'game') {
        const scoped = all.filter(s => s.scenario === 'webgl' || s.scenario === 'live-artifact' || s.scenario === 'prototype');
        return scoped.length ? scoped : all;
      }
      return all;
    }
    if (activeFilter === 'asset') return assets ?? [];
    if (isMotionGraphicsView) {
      return matchingMotionTemplates.map(motionTemplatePromptCard);
    }
    // Design templates (design / research / visualization / website / deck / game)
    const all = designTemplates ?? [];
    if (mode.id === 'design') {
      const scoped = activeFilter === 'all' ? all : all.filter(i => i.scenario === activeFilter);
      return applyDesignSearch(scoped);
    }
    if (mode.id === 'research') {
      const scoped = activeFilter === 'reports'
        ? all.filter(isResearchReportTemplate)
        : activeFilter === 'boards'
          ? all.filter(isResearchBoardTemplate)
          : activeFilter === 'decks'
            ? all.filter(isResearchDeckTemplate)
            : all.filter(isResearchTemplate);
      return applyDesignSearch(scoped);
    }
    if (mode.id === 'visualization') {
      const scoped = activeFilter === 'dashboards'
        ? all.filter(isVizDashboardTemplate)
        : activeFilter === 'charts'
          ? all.filter(isVizChartOrDiagramTemplate)
          : activeFilter === 'webgl'
            ? all.filter(i => i.scenario === 'webgl')
            : all.filter(isVizTemplate);
      return applyDesignSearch(scoped);
    }
    if (activeFilter !== 'all') return all.filter(i => i.scenario === activeFilter);
    if (mode.id === 'deck') return all.filter(i => i.scenario === 'deck' || i.scenario === 'document');
    if (mode.id === 'game') return all.filter(i => i.scenario === 'webgl' || i.scenario === 'live-artifact' || i.scenario === 'prototype');
    return all.filter(i => i.scenario !== 'deck' && i.scenario !== 'document' && i.scenario !== 'webgl');
  }, [curatedCards, activeFilter, mode.id, modeOptions?.designFormat, modeOptions?.designScenario, isMotionGraphicsView, resourceQuery, brandKits, designSkills, assets, matchingMotionTemplates, designTemplates, designProjects]);

  const showGameCards = mode.id === 'game' && activeFilter !== 'brand-kit';

  const gameSearchOutcome = useMemo(() => {
    if (pagedGames) return { matches: gallery.page.games, fallbackKind: 'none' as const, fallbackGames: [] as GameCard[] };
    if (!showGameCards || activeFilter === 'leaderboard') {
      return { matches: [] as GameCard[], fallbackKind: 'none' as const, fallbackGames: [] as GameCard[] };
    }
    const needle = committedGameQuery.trim();
    const base = activeFilter === 'mine'
      ? myGames
      : activeFilter === 'top-earning'
        ? publishedGameTemplates.filter(isTopEarningGame)
        : activeFilter === 'portrait'
          ? publishedGameTemplates.filter(g => g.orientation === 'portrait')
          : activeFilter.startsWith('genre:')
            ? publishedGameTemplates.filter(item => galleryGenreId(item) === activeFilter.slice(6))
            : publishedGameTemplates;
    const result = searchGamesWithFallback(base, publishedGameTemplates, needle, {
      locale,
      t,
      isFilteredCategory: activeFilter !== 'all' && activeFilter !== 'mine',
    });
    const matched = activeFilter === 'mine'
      ? [...result.matches]
      : gameSort === 'plays'
        ? [...result.matches].sort((a, b) => b.plays - a.plays)
        : gameSort === 'newest'
          ? [...result.matches].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          : needle
            ? [...result.matches]
            : orderGameGalleryDefault(result.matches, locale);
    return {
      matches: matched,
      fallbackKind: result.fallbackKind,
      fallbackGames: result.fallbackGames,
    };
  }, [pagedGames, gallery.page.games, showGameCards, activeFilter, publishedGameTemplates, myGames, committedGameQuery, gameSort, locale, t]);
  const filteredGames = gameSearchOutcome.matches;
  const popularGameTopics = useMemo(() => popularGameSearchTopics(locale), [locale]);

  const totalCount = showGameCards
    ? pagedGames ? gallery.page.total : filteredGames.length
    : curatedCards
      ? curatedCards.length
      : resourceItems.length;
  const assetPage = activeFilter === 'asset' && assetList.state.status === 'ready' ? assetList.state : null;
  const hasMore = pagedGames ? gallery.page.nextOffset !== null || gallery.error : assetPage ? assetPage.nextOffset !== null : visibleCount < totalCount;
  const loadMore = useCallback(() => {
    if (pagedGames) void gallery.fetchPage();
    else if (assetPage) assetList.loadMore();
    else setVisibleCount(prev => Math.min(totalCount, prev + PAGE_BATCH_SIZE));
  }, [pagedGames, gallery.fetchPage, assetPage, assetList.loadMore, totalCount]);

  // Automatic continuous scrolling via IntersectionObserver.
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || (pagedGames && (gallery.error || gallery.pending)) || assetPage?.pageError || typeof IntersectionObserver === 'undefined') return;
    const root = node.closest<HTMLElement>('.om-sa-messages');
    const ahead = root?.clientHeight || window.innerHeight;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          loadMore();
        }
      },
      { root, rootMargin: `0px 0px ${Math.max(280, ahead)}px 0px` },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [assetPage?.pageError, hasMore, loadMore, pagedGames, gallery.pending, gallery.error, gallery.page.nextOffset]);

  // Track when the game showcase filter bar pins to the top of the scroll viewport so it gains a frosted backdrop only while stuck.
  useEffect(() => {
    if (!showGameTemplates) {
      setShowcaseBarStuck(false);
      return;
    }
    const sentinel = showcaseBarSentinelRef.current;
    const scroller = sentinel?.closest<HTMLElement>('.om-sa-messages') ?? null;
    if (!sentinel || !scroller) return;
    const syncStuck = () => {
      const next = sentinel.getBoundingClientRect().top <= scroller.getBoundingClientRect().top + 1;
      setShowcaseBarStuck(prev => (prev === next ? prev : next));
    };
    syncStuck();
    scroller.addEventListener('scroll', syncStuck, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(syncStuck) : null;
    observer?.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', syncStuck);
      observer?.disconnect();
    };
  }, [showGameTemplates]);

  const isLoading = activeResourceList ? activeResourceList.state.status === 'loading' : !curatedCards
    && (
      (isMotionGraphicsView && !coveredMotion.catalog && !matchingMotionTemplates.length && !coveredMotion.failed)
      || (activeFilter === 'design-skill' && designSkills === null)
      || (activeFilter === 'my-designs' && designProjects === null)
      || ((mode.id === 'website' || mode.id === 'deck' || mode.id === 'research' || mode.id === 'visualization' || (mode.id === 'design' && modeOptions?.designFormat !== 'image'))
        && activeFilter !== 'design-skill'
        && activeFilter !== 'my-designs'
        && designTemplates === null)
      || (loadingKind !== null && totalCount === 0)
    );

  const selectedKeys = useMemo(() => new Set(attachments.map(resourceKey)), [attachments]);
  const isSelectedGameTemplate = (game: GameCard) => modeOptions?.gameTemplate?.id === game.id
    && modeOptions.gameTemplate.templatePublicationId === game.templatePublicationId;
  const selectGameForAgent = (game: GameCard) => {
    if (game.multiplayer || isExternalEmbedRemixBlocked(game.id)) return;
    const title = localizedGameTitle(game, locale);
    if (game.source === 'mine') {
      const att = toGameResourceAttachment(game, title);
      const alreadyAttached = selectedKeys.has(resourceKey(att));
      onToggleAttachment(att);
      if (!alreadyAttached) {
        onApplyTemplate();
        onFocusComposer?.();
      }
      return;
    }
    const isSelected = isSelectedGameTemplate(game);
    onChangeModeOptions?.({ gameTemplate: isSelected ? null : game });
    if (!isSelected) {
      onApplyTemplate({ remix: true });
      onFocusComposer?.();
    }
  };
  const playShowcaseGame = (game: GameCard, options?: { clickAlreadyReported?: boolean; position?: number; leaderboardOrigin?: LeaderboardOrigin }) => {
    if (!options?.clickAlreadyReported) {
      reportGameClick('game_market', 'open_game', game, options?.position === undefined ? {} : { position: options.position });
    }
    if (!onPlayGame) selectGameForAgent(game);
    else if (options?.leaderboardOrigin) onPlayGame(game, options.leaderboardOrigin);
    else onPlayGame(game);
  };
  const lastGameSearchKeyRef = useRef('');
  const gameSearchTimerRef = useRef<number | null>(null);
  const clearGameSearchTimer = () => {
    if (gameSearchTimerRef.current !== null) {
      window.clearTimeout(gameSearchTimerRef.current);
      gameSearchTimerRef.current = null;
    }
  };
  const searchReady = !pagedGames || (gallery.settled && !gallery.error);
  const matchCount = pagedGames ? gallery.page.total : filteredGames.length;
  const flushSettledGameSearch = () => {
    if (!searchReady || !showGameCards || !showGameTemplates || activeFilter === 'community' || gameSearchComposingRef.current) return;
    const trimmed = committedGameQuery.trim();
    if (!isReportableGameSearchQuery(trimmed)) return;
    const categoryKey = activeFilter.startsWith('genre:') ? activeFilter.slice(6) : activeFilter;
    const key = `${trimmed}\0${categoryKey}\0${matchCount}`;
    if (key === lastGameSearchKeyRef.current) return;
    clearGameSearchTimer();
    lastGameSearchKeyRef.current = key;
    reportGameSearch(newTrackingId(), trimmed, matchCount, categoryKey);
  };
  useEffect(() => {
    if (!searchReady || !showGameCards || !showGameTemplates || activeFilter === 'community' || gameSearchComposing) return;
    const trimmed = committedGameQuery.trim();
    if (!trimmed) {
      lastGameSearchKeyRef.current = '';
      return;
    }
    if (!isReportableGameSearchQuery(trimmed)) return;
    const categoryKey = activeFilter.startsWith('genre:') ? activeFilter.slice(6) : activeFilter;
    const key = `${trimmed}\0${categoryKey}\0${matchCount}`;
    if (key === lastGameSearchKeyRef.current) return;
    gameSearchTimerRef.current = window.setTimeout(() => {
      gameSearchTimerRef.current = null;
      lastGameSearchKeyRef.current = key;
      reportGameSearch(newTrackingId(), trimmed, matchCount, categoryKey);
    }, GAME_SEARCH_SETTLE_MS);
    return clearGameSearchTimer;
  }, [showGameCards, showGameTemplates, committedGameQuery, gameSearchComposing, activeFilter, matchCount, searchReady]);
  const isImageMode = mode.id === 'image' || (mode.id === 'design' && modeOptions?.designFormat === 'image');
  const showPromptCue = isImageMode || isVideoMode;
  function applyCardPrompt(card: CuratedShowcaseCard) {
    onPickPrompt(t(card.prompt), { optionsPatch: card.optionsPatch, referenceImage: card.referenceImage ?? null });
    onApplyTemplate();
  }
  const visibleGames = useMemo(
    () => (showGameCards ? (pagedGames ? gallery.previousGames ?? filteredGames : filteredGames.slice(0, visibleCount)) : null),
    [showGameCards, pagedGames, gallery.previousGames, filteredGames, visibleCount],
  );
  const gameCatalogById = useMemo(
    () => new Map(gameCatalog.map(item => [item.id, item])),
    [gameCatalog],
  );
  // Retain settled poster states across virtual unmount/remount cycles within this session
  // so scrolling back over previously decoded or failed covers avoids redundant skeleton flashes.
  const coverLoadStatesRef = useRef<Map<string, 'loaded' | 'failed'>>(new Map());
  const readCoverState = useCallback(
    (cover: string) => coverLoadStatesRef.current.get(cover),
    [],
  );
  const rememberCoverState = useCallback((cover: string, state: 'loaded' | 'failed') => {
    const cache = coverLoadStatesRef.current;
    if (cache.get(cover) === state) return;
    if (cache.size >= MAX_COVER_LOAD_CACHE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(cover, state);
  }, []);
  const tileActionsRef = useRef({
    playShowcaseGame,
    onDeployGame,
    selectGameForAgent,
    visibleGames,
    fallbackGames: gameSearchOutcome.fallbackGames,
  });
  tileActionsRef.current = {
    playShowcaseGame,
    onDeployGame,
    selectGameForAgent,
    visibleGames,
    fallbackGames: gameSearchOutcome.fallbackGames,
  };
  const handlePlayMainTile = useCallback((game: GameCard) => {
    const list = tileActionsRef.current.visibleGames ?? [];
    const position = list.indexOf(game);
    tileActionsRef.current.playShowcaseGame(game, position >= 0 ? { position } : undefined);
  }, []);
  const handlePlayFallbackTile = useCallback((game: GameCard) => {
    const list = tileActionsRef.current.fallbackGames;
    const position = list.indexOf(game);
    tileActionsRef.current.playShowcaseGame(game, position >= 0 ? { position } : undefined);
  }, []);
  const handleDeployTile = useCallback((game: GameCard) => {
    tileActionsRef.current.onDeployGame?.(game);
  }, []);
  const handleRemixTile = useCallback((game: GameCard, isSelected: boolean) => {
    if (game.source !== 'mine' && !isSelected) reportGameClick('game_market', 'remix_game', game);
    tileActionsRef.current.selectGameForAgent(game);
  }, []);
  const handleOpenSkinTile = useCallback((game: GameCard) => {
    requestRemixPanelOpen(game.id, game.templatePublicationId);
    reportGameRemixClick('skin_option', game, 'open');
    tileActionsRef.current.playShowcaseGame(game, { clickAlreadyReported: true });
  }, []);
  const canPlayGame = Boolean(onPlayGame);
  const canDeployGame = Boolean(onDeployGame);
  const selectedTemplateId = modeOptions?.gameTemplate?.id ?? null;
  const selectedTemplatePubId = modeOptions?.gameTemplate?.templatePublicationId;

  const buildShowcaseGameCard = useCallback(
    (
      game: GameCard,
      coverAspectRatio: number,
      preview: ReactNode,
      onPlay: (target: GameCard) => void,
    ) => {
      const isMine = game.source === 'mine';
      const isSelected = isMine
        ? selectedKeys.has(resourceKey(toGameResourceAttachment(game, localizedGameTitle(game, locale))))
        : selectedTemplateId === game.id && selectedTemplatePubId === game.templatePublicationId;
      const isPlaying = playingGameId === game.id;
      // Tiles here play the game on click, so a remix draft copied from a playable game is not "waiting".
      const status = isMine
        ? gameStatusBadge(game, game.remixOf ? gameCatalogById.get(game.remixOf) : undefined)
        : null;
      return (
        <ShowcaseGameTile
          key={game.id}
          game={game}
          coverAspectRatio={coverAspectRatio}
          preview={preview}
          locale={locale}
          isSelected={isSelected}
          isPlaying={isPlaying}
          status={status}
          canPlay={canPlayGame}
          canDeploy={canDeployGame}
          showSharePlayStats={sharePlayStatsEnabled}
          registerGameCover={registerGameCover}
          readCoverState={readCoverState}
          onCoverSettled={rememberCoverState}
          onPlay={onPlay}
          onDeploy={handleDeployTile}
          onRemix={handleRemixTile}
          onOpenSkin={handleOpenSkinTile}
        />
      );
    },
    [
      canDeployGame,
      canPlayGame,
      gameCatalogById,
      handleDeployTile,
      handleOpenSkinTile,
      handleRemixTile,
      locale,
      playingGameId,
      readCoverState,
      sharePlayStatsEnabled,
      registerGameCover,
      rememberCoverState,
      selectedKeys,
      selectedTemplateId,
      selectedTemplatePubId,
    ],
  );
  const renderMainGameCard = useCallback((game: GameCard, coverAspectRatio: number, preview: ReactNode) => buildShowcaseGameCard(game, coverAspectRatio, preview, handlePlayMainTile), [buildShowcaseGameCard, handlePlayMainTile]);
  const renderFallbackGameCard = useCallback((game: GameCard, coverAspectRatio: number, preview: ReactNode) => buildShowcaseGameCard(game, coverAspectRatio, preview, handlePlayFallbackTile), [buildShowcaseGameCard, handlePlayFallbackTile]);
  const visibleCurated = !showGameCards && curatedCards ? curatedCards.slice(0, visibleCount) : null;
  const visibleResources = !showGameCards && !curatedCards
    ? assetPage ? resourceItems : resourceItems.slice(0, visibleCount)
    : [];

  const motionVideoIds = visibleResources.filter(item => item.hoverVideoUrl).map(item => item.id).join(',');
  const motionEnabled = active && isMotionGraphicsView && Boolean(motionVideoIds);
  const motionPlayback = useTemplatePlaybackStore(showcaseSectionRef, motionVideoIds, motionEnabled, true, true, 1);

  const prefillGameBrief = (prompt: string) => { onPickPrompt(prompt, { optionsPatch: { gameTemplate: null }, clearGameAttachments: true }); onApplyTemplate(); onFocusComposer?.(); };
  const selectedFreeGameAssetIds = useMemo(() => collectSelectedFreeGameAssetIds(attachments), [attachments]);
  const handleToggleFreeGameAsset = (prompt: string, asset: FreeGameAssetSummary) => toggleFreeGameAssetSelection({ prompt, asset, composerText, onToggleAttachment, onPickPrompt, onApplyTemplate, onFocusComposer });

  const routeCtx = useV2RouteContext({ page: 'studio', studio: normalizeStudio(mode.id) });

  useEffect(() => {
    if (!active || mode.id === 'game' || mode.id === 'coding' || routeCtx.suppressed) return;
    trackV2ElementViewed(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'template_library',
        element: 'open_template',
      },
      { viewKey: `mode_resource_showcase:${mode.id}`, studio: routeCtx.studio },
    );
  }, [active, mode.id, routeCtx.suppressed, routeCtx.page, routeCtx.scene, routeCtx.studio]);

  const renderGameNews = () => <Suspense fallback={
    <div className="om-sa-showcase-grid" data-game-community="loading" role="status" aria-label={t('Loading…')}>
      <Skeleton className="om-sa-showcase-skeleton" />
    </div>
  }>
    <SectionErrorBoundary section="showcase-game-community" resetKey={locale}>
      <LazyGameCommunityFeed
        suppressed={!active || routeCtx.suppressed}
        signedIn={cloud ? !cloudGuest : getMotionSignedIn()}
        onRequireSignIn={() => {
          trackV2ElementClicked({
            page: routeCtx.page,
            scene: 'community',
            area: 'game_community',
            element: 'sign_in',
            hook_id: 'onboarding_signin',
            entry_id: newTrackingId(),
          }, { studio: routeCtx.studio, workType: routeCtx.workType });
          void startDirectAccountSignIn('community_signin', communityChrome?.openAccountSettings);
        }}
        games={publishedGameTemplates}
        getGameTitle={game => localizedGameTitle(game, locale)}
        onPlayGame={game => playShowcaseGame(game)}
        onCreate={({ prompt }) => prefillGameBrief(prompt)}
      />
    </SectionErrorBoundary>
  </Suspense>;

  function renderShowcaseTabs(templates: ReactNode) {
    if (mode.id !== 'game') return templates;
    return (
      <Tabs
        value={gameShowcaseTab}
        className="om-sa-game-showcase"
        onValueChange={tab => {
          if (tab === gameShowcaseTab) return;
          setGameShowcaseTab(tab);
          if (tab === 'leaderboards') {
            reportGameClick('game_market', 'category_select', null, optionFilter('leaderboard'));
          } else if (tab === 'assets' || tab === 'news') {
            reportGameClick('game_market', 'category_select', null, optionFilter(tab === 'assets' ? '3d-assets' : 'news'));
          }
        }}
      >
        <div className="om-sa-game-showcase-nav">
          <TabsList className="om-sa-game-showcase-tabs flex rounded-none bg-transparent" aria-label={t('Game Studio')}>
            <Tab value="leaderboards" className="om-sa-game-showcase-tab">
              <span className="om-sa-tab-rank-icon" aria-hidden="true"><RiBarChartFill size={15} /><RiSparklingFill size={8} /></span>
              {t('Leaderboards')}
            </Tab>
            <Tab value="templates" className="om-sa-game-showcase-tab">
              <RiGridFill size={15} />
              {t('Templates')}
            </Tab>
            {gameDiscoveryAvailable && <>
              <Tab value="news" className="om-sa-game-showcase-tab">
                <RiGroupLine size={15} />
                {t('Community', undefined, 'game community')}
                {communityUnseen && !showGameNews && <span className="om-game-community-tab-dot" aria-hidden="true" />}
              </Tab>
              <Tab value="assets" className="om-sa-game-showcase-tab">
                <RiBox3Line size={15} />
                {t('Free assets')}
              </Tab>
            </>}
          </TabsList>
          {onSurpriseMe && (
            <Button size="sm"
              variant="ghost"
              type="button"
              className="om-sa-game-bar-surprise"
              onPointerEnter={() => onPreloadGameFeed?.('surprise')}
              onFocus={() => onPreloadGameFeed?.('surprise')}
              icon={<GamepadIcon size={14} />}
              aria-busy={pickingTrial}
              loading={pickingTrial}
              onClick={async () => {
                setPickingTrial(true);
                try { await onSurpriseMe(); }
                finally { setPickingTrial(false); }
              }}
            >
              <span>{t('Play a random game')}</span>
            </Button>
          )}
        </div>
        <TabPanel value="leaderboards">
          <SectionErrorBoundary section="showcase-game-leaderboards" resetKey={locale}>
            <GameLeaderboards
              games={publishedGameTemplates}
              externalGames={externalPlayableGames}
              onPreloadGameFeed={onPreloadGameFeed}
              getTitle={game => localizedGameTitle(game, locale)}
              onOpen={(game, leaderboardOrigin) => playShowcaseGame(game, { clickAlreadyReported: true, leaderboardOrigin })}
              onRemix={game => {
                if (game.multiplayer || isExternalEmbedRemixBlocked(game.id)) return;
                // Attach the template as a reference, prefill an editable prompt, and focus the composer
                // so the user can review or customize their request before sending.
                onChangeModeOptions?.({ gameTemplate: game });
                onApplyTemplate({ remix: true });
                onFocusComposer?.();
              }}
              onCreateFromTrend={(opportunity) => {
                onPickPrompt(opportunity.prompt, {
                  optionsPatch: {
                    gameGenre: opportunity.gameGenre,
                    gameOrientation: opportunity.orientation,
                    gameTemplate: null,
                  },
                  clearGameAttachments: true,
                  autoSend: true,
                });
                onApplyTemplate();
              }}
            />
          </SectionErrorBoundary>
        </TabPanel>
        <TabPanel value="templates" className="om-sa-game-template-panel">
          <SectionErrorBoundary section="showcase-templates" resetKey={activeFilter}>{templates}</SectionErrorBoundary>
        </TabPanel>
        {gameDiscoveryAvailable && <>
          <TabPanel value="assets"><SectionErrorBoundary section="showcase-game-assets"><GameAssets3D onUse={handleToggleFreeGameAsset} selectedIds={selectedFreeGameAssetIds} /></SectionErrorBoundary></TabPanel>
          <TabPanel value="news">{renderGameNews()}</TabPanel>
        </>}
      </Tabs>
    );
  }

  const filterLayoutSig = `${locale}:${filters.map(f => `${f.id}:${workspaceCounts[f.id] ?? f.count ?? ''}`).join(',')}`;
  const { trackRef: filterTrackRef, pill: filterGlidePill } = useShowcaseTabGlide(
    activeFilter,
    `${mode.id}:${modeOptions?.designFormat ?? ''}:${gameShowcaseTab}`,
    filterLayoutSig,
  );
  const filterGlideIndicator = filterGlidePill && (
    <span
      className="om-sa-showcase-tab-glide"
      data-featured={filterGlidePill.featured || undefined}
      data-instant={filterGlidePill.instant || undefined}
      aria-hidden="true"
      style={{
        transform: `translate3d(${filterGlidePill.x}px, ${filterGlidePill.y}px, 0)`,
        width: `${filterGlidePill.width}px`,
        height: `${filterGlidePill.height}px`,
      }}
    />
  );

  const heroCopy = (
    <div
      className="om-sa-mode-hero-copy"
      key={mode.id === 'game' ? `copy-${gameTheme}` : undefined}
      ref={mode.id === 'game' ? gameTitleRef : undefined}
    >
      <h2>{t(mode.id === 'game' ? GAME_HERO_TITLES[gameTheme] : effectiveHeroMode.title)}</h2>
      {mode.id === 'game' && <PublishTargets />}
      {mode.id !== 'design' && mode.id !== 'motion' && effectiveHeroMode.subtitle && <p className="om-muted">{t(effectiveHeroMode.subtitle)}</p>}
    </div>
  );

  return (
    <div
      className="om-sa-mode-showcase"
      data-motion-layout={motionScenes ? 'tabs' : undefined}
      data-design-layout={mode.id === 'design' ? 'tabs' : undefined}
      data-game-layout={mode.id === 'game' ? 'tabs' : undefined}
    >
      {useOpenDesignCloudCatalog && <div className="om-sa-design-tools-slot" ref={setCatalogToolsHost} />}
      {(mode.id !== 'game' || !playingGameId) && <div
        className="om-sa-mode-hero"
        data-game-theme={mode.id === 'game' ? gameTheme : undefined}
      >
        {mode.id !== 'game' && mode.id !== 'design' && mode.id !== 'motion' && (
          <span className="om-creation-icon om-sa-mode-hero-icon" data-tone={effectiveHeroMode.tone} aria-hidden="true">
            <RemixIcon name={effectiveHeroMode.icon} size={22} />
          </span>
        )}
        {mode.id === 'media' && isMotionGraphicsView && (
          <div className="om-sa-motion-covers" aria-hidden="true">
            {[sneakerCover, fragranceCover, honeyCover, bagCover, eyewearCover].map(src => (
              <img key={src} src={src} alt="" draggable={false} />
            ))}
          </div>
        )}
        {heroCopy}

        {mode.id === 'research' && (() => {
          const activeFormat = modeOptions?.researchFormat ?? 'report';
          return (
            <div className="om-sa-design-module-strip" role="group" aria-label={t('Deliverable')}>
              {RESEARCH_FORMAT_CHOICES.map(choice => {
                const selected = activeFormat === choice.id;
                return (
                  <Button
                    key={choice.id}
                    variant="plain"
                    type="button"
                    className="om-sa-design-module-card"
                    aria-pressed={selected}
                    data-active={selected || undefined}
                    onClick={() => {
                      onChangeModeOptions?.({ researchFormat: choice.id });
                      setActiveFilter(researchFormatToFilter(choice.id));
                    }}
                  >
                    <span className="om-sa-design-module-icon" aria-hidden="true">
                      <RemixIcon name={choice.icon} size={15} />
                    </span>
                    <span>{t(choice.label)}</span>
                  </Button>
                );
              })}
            </div>
          );
        })()}

        {mode.id === 'visualization' && (() => {
          const activeType = modeOptions?.vizType ?? 'dashboard';
          return (
            <div className="om-sa-design-module-strip" data-cols="5" role="group" aria-label={t('Visual type')}>
              {VIZ_TYPE_CHOICES.map(choice => {
                const selected = activeType === choice.id;
                return (
                  <Button
                    key={choice.id}
                    variant="plain"
                    type="button"
                    className="om-sa-design-module-card"
                    aria-pressed={selected}
                    data-active={selected || undefined}
                    onClick={() => {
                      onChangeModeOptions?.(visualizationOptionsPatch(choice.id), ['vizType']);
                      setActiveFilter(vizTypeToFilter(choice.id));
                    }}
                  >
                    <span className="om-sa-design-module-icon" aria-hidden="true">
                      <RemixIcon name={choice.icon} size={15} />
                    </span>
                    <span>{t(choice.label)}</span>
                  </Button>
                );
              })}
            </div>
          );
        })()}

      </div>}
      <div className="om-sa-mode-composer-group">
        {mode.id === 'game' && !playingGameId && (
          <GameGenreDeck
            selectedGenre={modeOptions?.gameGenre ?? null}
            showSweep={showTabSweep}
            onSelectGenre={id => onChangeModeOptions?.({ gameGenre: modeOptions?.gameGenre === id ? null : id })}
          />
        )}
        {mode.id === 'design' && (
          <DesignModuleDeck
            isHtml={modeOptions?.designFormat !== 'image'}
            activeScenario={modeOptions?.designScenario ?? 'prototype'}
            showSweep={showTabSweep}
            onSelectImage={() => {
              onChangeModeOptions?.({ designSceneExplicit: true, designFormat: 'image' }, ['designFormat']);
              setActiveFilter('all-image');
            }}
            onSelectScenario={scenario => {
              onChangeModeOptions?.({ ...designScenarioOptionsPatch(scenario), designSceneExplicit: true }, ['designScenario']);
              setActiveFilter(scenario);
            }}
          />
        )}
        {motionScenes && (
          <div
            className="om-sa-motion-tabs"
            data-sweep={motionScenes.showSweep || undefined}
            role="group"
            aria-label={t('Motion graphics')}
          >
            {motionScenes.tabs.map((tab, index) => (
              <Button
                key={tab.icon}
                variant="plain"
                type="button"
                className="om-sa-motion-tab"
                aria-pressed={motionScenes.selectedIndex === index}
                disabled={motionScenes.disabled}
                onClick={() => motionScenes.onSelect(index)}
              >
                <span className="om-sa-motion-tab-icon" aria-hidden="true">
                  <MotionSceneIcon scene={tab.scene} />
                </span>
                {tab.label}
              </Button>
            ))}
          </div>
        )}
        {composer}
        {mode.id === 'motion' && onOpenMotionEditor && (
          <MotionEditorLink onOpen={onOpenMotionEditor} disabled={motionEditorDisabled} />
        )}
        {mode.id !== 'game' && mode.id !== 'design' && !(mode.id === 'motion' && isMotionGraphicsView) && (
          <div className="om-sa-mode-ideas" data-composer-source>
            {effectiveHeroMode.quickIdeas.map(idea => (
              <Button
                key={idea.title}
                variant="plain"
                type="button"
                className="om-sa-idea-chip"
                onClick={() => onPickPrompt(t(idea.prompt), {
                  ...(idea.optionsPatch ? { optionsPatch: idea.optionsPatch } : {}),
                  referenceImage: null,
                })}
              >
                <span className="om-sa-tone-icon" data-tone={effectiveHeroMode.tone} aria-hidden="true">
                  <RiSparklingLine size={12} />
                </span>
                <span>{t(idea.title)}</span>
              </Button>
            ))}
          </div>
        )}
      </div>

      {mode.id !== 'coding' && (
      <section
        ref={showcaseSectionRef}
        className="om-sa-showcase-panel"
        aria-labelledby={useOpenDesignCloudCatalog ? undefined : templateHeadingId}
      >
        {mode.id === 'design' && opendesignCloudEnabled && (
          <div hidden={!useOpenDesignCloudCatalog}>
            <Suspense
              fallback={
                <div className="om-sa-showcase-grid" aria-busy="true">
                  {[0, 1, 2, 3, 4].map(slot => (
                    <div key={slot} className="om-sa-showcase-skeleton">
                      <Skeleton style={{ aspectRatio: '16 / 10' }} />
                    </div>
                  ))}
                </div>
              }
            >
              <LazyOpenDesignCatalogSurface
                scene="prototype"
                projectId={null}
                catalogOnly
                catalogToolsHost={catalogToolsHost}
                activeScenario={modeOptions?.designSceneExplicit ? (modeOptions.designScenario ?? 'prototype') : 'all'}
                onNavigateDesign={handleCloudNavigateDesign}
                onAttachResource={handleCloudAttachResource}
                onSelectImageCategory={() => {
                  onChangeModeOptions?.({ designSceneExplicit: true, designFormat: 'image' }, ['designFormat']);
                  setActiveFilter('all-image');
                }}
                onSelectScenarioCategory={next => {
                  if (next === 'all') {
                    onChangeModeOptions?.({ designSceneExplicit: false, designFormat: 'html', designScenario: 'prototype' }, []);
                    setActiveFilter('all');
                    return;
                  }
                  const mapped = next as DesignScenarioId;
                  onChangeModeOptions?.({ ...designScenarioOptionsPatch(mapped), designSceneExplicit: true }, ['designScenario']);
                  setActiveFilter(mapped);
                }}
              />
            </Suspense>
          </div>
        )}
        {!useOpenDesignCloudCatalog && (<>
        <h3 id={templateHeadingId} className={mode.id === 'game' ? 'sr-only' : 'om-sa-showcase-heading'}>{t('Discover templates')}</h3>
        {renderShowcaseTabs(<>
        {mode.id === 'game' && (
          <div ref={showcaseBarSentinelRef} className="om-sa-showcase-bar-sentinel" aria-hidden="true" />
        )}
        <div ref={mode.id === 'game' ? stageFilterBar : undefined} className="om-sa-showcase-bar" data-stuck={mode.id === 'game' && showcaseBarStuck ? 'true' : undefined}>
          {(() => {
            const tablistClass = mode.id === 'game' ? 'om-sa-showcase-tabs om-game-category-tabs' : 'om-sa-showcase-tabs';
            const tabButtons = filters.map(({ id, label, count = workspaceCounts[id] }) => (
              <Button
                key={id}
                variant="plain"
                type="button"
                role="tab"
                aria-selected={activeFilter === id}
                data-active={activeFilter === id || undefined}
                data-featured={id === 'top-earning' || id === 'community' || undefined}
                className="om-sa-showcase-tab"
                onClick={() => {
                  if (mode.id === 'game' && activeFilter !== id) {
                    const categoryKey = id.startsWith('genre:') ? id.slice(6) : id;
                    reportGameClick('game_market', 'category_select', null, optionFilter(categoryKey));
                  } else if (mode.id !== 'game' && activeFilter !== id) {
                    trackV2ElementClicked({
                      page: routeCtx.page,
                      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                      area: 'template_library',
                      element: 'filter',
                      option_value: sanitizeSnakeEnum(id) ?? 'other',
                    }, { studio: routeCtx.studio });
                  }
                  setActiveFilter(id);
                  if (mode.id === 'design') {
                    if (modeOptions?.designFormat === 'image') {
                      if (
                        id === 'text-to-image'
                        || id === 'image-edit'
                        || id === 'remove-background'
                        || id === 'relight'
                        || id === 'image-blend'
                      ) {
                        onChangeModeOptions?.({ imageScene: id });
                      }
                    } else if (isDesignScenario(id)) {
                      onChangeModeOptions?.(designScenarioOptionsPatch(id), ['designScenario']);
                    }
                  } else if (mode.id === 'image') {
                    if (
                      id === 'text-to-image'
                      || id === 'image-edit'
                      || id === 'remove-background'
                      || id === 'relight'
                      || id === 'image-blend'
                    ) {
                      onChangeModeOptions?.({ imageScene: id });
                    }
                  } else if (mode.id === 'audio') {
                    if (id === 'music') {
                      onChangeModeOptions?.({ audioType: 'music', audioModelId: 'auto' }, ['audioType']);
                    } else if (id === 'speech') {
                      onChangeModeOptions?.({ audioType: 'voiceover', audioModelId: 'auto' }, ['audioType']);
                    }
                  }
                }}
              >
                {id === 'top-earning' && <RiMoneyCnyCircleFill size={14} />}
                {id === 'community' && <RiGroupLine size={15} />}
                <span>{id.startsWith('genre:') ? label : id === 'community' ? t(label, undefined, 'game community') : t(label)}</span>
                {id === 'community' && communityUnseen && activeFilter !== 'community' && <span className="om-game-community-tab-dot" aria-hidden="true" />}
                {typeof count === 'number' && <span className="om-sa-tab-count">{count}</span>}
              </Button>
            ));
            return mode.id === 'game'
              ? (
                <ChipRail
                  trackRef={filterTrackRef}
                  className={tablistClass}
                  role="tablist"
                  aria-label={t('Template filters')}
                  data-glide-ready={filterGlidePill ? 'true' : undefined}
                >
                  {filterGlideIndicator}
                  {tabButtons}
                </ChipRail>
              )
              : (
                <HorizontalRail
                  label="Template filters"
                  className="om-category-strip om-sa-showcase-tabs-rail"
                  viewportClassName="om-category-strip-viewport"
                  selection={activeFilter}
                  plainArrows
                >
                  <div
                    ref={filterTrackRef}
                    className={tablistClass}
                    role="tablist"
                    aria-label={t('Template filters')}
                    data-glide-ready={filterGlidePill ? 'true' : undefined}
                  >
                    {filterGlideIndicator}
                    {tabButtons}
                  </div>
                </HorizontalRail>
              );
          })()}
          {(isMotionGraphicsView || mode.id === 'design' || mode.id === 'research' || mode.id === 'visualization') ? (
            <div className="om-sa-design-bar-controls">
              <TemplateSearchField
                value={isMotionGraphicsView ? motionQuery : designQuery}
                label={t('Filter templates…')}
                onChange={isMotionGraphicsView ? setMotionQuery : setDesignQuery}
              />
              {!isMotionGraphicsView && mode.id !== 'design' && (
                <Button
                  variant="plain"
                  type="button"
                  className="om-sa-showcase-more"
                  onClick={() => onOpenAllResources(
                    activeFilter === 'brand-kit' ? 'brand-kit'
                      : activeFilter === 'asset' ? 'asset'
                      : activeFilter === 'skills' || activeFilter === 'design-skill' ? 'skills'
                      : activeFilter === 'my-designs' ? 'projects'
                      : mode.pickerCategory,
                  )}
                >
                  <span>{t('View all')}</span>
                  <RiArrowRightUpLine size={13} />
                </Button>
              )}
            </div>
          ) : showGameCards ? (
            <div className="om-sa-game-bar-controls">
              <Input
                size="default"
                className="om-sa-game-search"
                prefix={<RiSearchLine size={14} className="text-text-muted" />}
                suffix={gameQuery ? (
                  <Button
                    variant="plain"
                    className="om-sa-game-search-clear"
                    aria-label={t('Clear')}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => commitGameQuery('')}
                  >
                    <RiCloseLine size={12} />
                  </Button>
                ) : undefined}
                value={gameQuery}
                placeholder={t('Search')}
                aria-label={t('Search games')}
                onFocus={() => reportGameClick('game_market', 'search_focus')}
                onBlur={event => {
                  const nextFocus = event.relatedTarget as Element | null;
                  if (nextFocus?.closest('.om-sa-game-search-clear')) return;
                  flushSettledGameSearch();
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing && !gameSearchComposingRef.current) {
                    flushSettledGameSearch();
                  }
                }}
                onCompositionStart={() => { gameSearchComposingRef.current = true; setGameSearchComposing(true); }}
                onCompositionEnd={event => {
                  commitGameQuery(event.currentTarget.value);
                  if (activeFilter === 'community') setActiveFilter('all');
                }}
                onChange={event => {
                  applyGameQuery(event.target.value);
                  if (activeFilter === 'community') setActiveFilter('all');
                }}
              />
              {activeFilter !== 'mine' && (
                <div className="om-sa-game-sort">
                  <Select
                    label={t('Sort')}
                    value={gameSort}
                    onCommit={next => {
                      if (next !== gameSort) reportGameClick('game_market', 'sort_option', null, optionFilter(next));
                      setGameSort(next as GameSort);
                      if (activeFilter === 'community') setActiveFilter('all');
                    }}
                    options={[
                      { value: 'relevance', label: t('Default sort') },
                      { value: 'plays', label: t('Most played') },
                      { value: 'newest', label: t('Newest') },
                    ]}
                  />
                </div>
              )}
            </div>
          ) : !isImageMode && (
            <Button
              variant="plain"
              type="button"
              className="om-sa-showcase-more"
              onClick={() => {
                onOpenAllResources(
                  activeFilter === 'brand-kit' ? 'brand-kit'
                    : activeFilter === 'asset' ? 'asset'
                    : activeFilter === 'skills' || activeFilter === 'design-skill' ? 'skills'
                    : isPureVideoView ? 'asset'
                    : isMotionGraphicsView ? 'motion-template'
                    : mode.pickerCategory,
                );
              }}
            >
              <span>{t('View all')}</span>
              <RiArrowRightUpLine size={13} />
            </Button>
          )}
        </div>

        {mode.id === 'game' && activeFilter === 'community' ? (
          renderGameNews()
        ) : visibleGames ? (
          pagedGames && gallery.pending && visibleGames.length === 0 ? (
            <div className="om-sa-showcase-grid" aria-busy="true">
              {[0, 1, 2, 3].map(slot => <div key={slot} className="om-sa-showcase-skeleton"><Skeleton style={{ aspectRatio: '16 / 9' }} /></div>)}
            </div>
          ) : visibleGames.length === 0 ? (
            !gallery.error && committedGameQuery.trim() ? (
              <div className="om-game-search-recovery" data-fallback-kind={gameSearchOutcome.fallbackKind}>
                <GameSearchRecovery
                  fallbackKind={gameSearchOutcome.fallbackKind}
                  query={committedGameQuery}
                  topics={popularGameTopics}
                  showAllCategories={activeFilter !== 'all'}
                  onCreateWithAi={() => {
                    const draft = buildGameSearchCreatePrompt(committedGameQuery.trim(), locale);
                    if (!draft) return;
                    onPickPrompt(draft);
                    onApplyTemplate();
                    onFocusComposer?.();
                  }}
                  onShowAllCategories={() => setActiveFilter('all')}
                  onClear={() => commitGameQuery('')}
                  onPickTopic={topic => {
                    setActiveFilter('all');
                    commitGameQuery(topic);
                  }}
                />
                {gameSearchOutcome.fallbackGames.length > 0 && (
                  <GameMasonry
                    onPreloadGameFeed={onPreloadGameFeed}
                    games={gameSearchOutcome.fallbackGames}
                    active={active}
                    minColumn={220}
                    gap={8}
                    fixedAspectRatio={16 / 10}
                    extraCardHeight={62}
                    className="om-sa-game-masonry"
                    columnClassName="om-sa-game-masonry-column"
                    render={renderFallbackGameCard}
                  />
                )}
              </div>
            ) : (
              <div className="om-sa-showcase-empty">
                <p className="om-muted">{t(pagedGames && gallery.error ? 'Failed to load templates' : 'No matching games')}</p>
              </div>
            )
          ) : (
            <GameMasonry
              onPreloadGameFeed={onPreloadGameFeed}
              games={visibleGames}
              active={active && !gallery.previousGames}
              pending={Boolean(gallery.previousGames)}
              minColumn={220}
              gap={8}
              fixedAspectRatio={16 / 10}
              extraCardHeight={62}
              className="om-sa-game-masonry"
              columnClassName="om-sa-game-masonry-column"
              render={renderMainGameCard}
            />
          )
        ) : (
        <div className="om-sa-showcase-grid" aria-busy={isLoading}>
          {visibleCurated && visibleCurated.length > 0 ? (
            visibleCurated.map(card => (
              <Button
                key={card.id}
                variant="plain"
                type="button"
                className="om-sa-showcase-card"
                data-composer-source
                aria-label={showPromptCue ? `${t('Use this prompt')}: ${t(card.title)}` : undefined}
                onClick={() => applyCardPrompt(card)}
              >
                <div className="om-sa-showcase-thumb" aria-hidden="true">
                  <img
                    src={card.poster}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    style={card.posterPosition ? { objectPosition: card.posterPosition } : undefined}
                  />
                  {showPromptCue && <ShowcaseActionCue label={t('Use this prompt')} />}
                </div>
                {!showPromptCue && (
                  <span className="om-sa-showcase-check" aria-hidden="true"><RiArrowRightUpLine size={13} /></span>
                )}
                <div className="om-sa-showcase-meta">
                  <strong>{t(card.title)}</strong>
                  <small>{[...card.subtitle.map(label => t(label)), ...(card.seconds ? [t('{count}s', { count: card.seconds })] : [])].join(' · ')}</small>
                </div>
              </Button>
            ))
          ) : visibleCurated ? (
            <div className="om-sa-showcase-empty">
              <p className="om-muted">{t('No matching resources found')}</p>
              {designQuery && (
                <Button size="sm"
                  variant="ghost"
                  className="om-button h-auto"
                  onClick={() => setDesignQuery('')}
                >
                  {t('Clear')}
                </Button>
              )}
            </div>
          ) : isLoading ? (
            Array.from({ length: 10 }, (_, idx) => (
              <div key={idx} className="om-sa-showcase-skeleton">
                <Skeleton style={{ width: '100%', height: 130 }} />
              </div>
            ))
          ) : activeResourceList?.state.status === 'error' ? (
            <div className="om-sa-showcase-empty">
              <p className="om-muted" role="status">{t('Could not load workspace resources')}</p>
              <Button size="sm" variant="ghost" type="button" className="om-button h-auto" onClick={activeResourceList.retry}>
                {t('Retry')}
              </Button>
            </div>
          ) : isMotionGraphicsView && searchingMotion && !visibleResources.length ? (
            <div className="om-sa-showcase-empty om-game-search-fallback">
              <p className="om-muted" role="status">{t('No matching Motion templates')}</p>
              <div className="om-game-search-fallback-actions">
                <Button variant="primary" size="sm" type="button" onClick={() => {
                  const query = motionQuery.trim();
                  const prompt = t('Create an editable motion video about “{query}”.', { query });
                  onPickPrompt(prompt, { autoSend: canCreateFromQuery });
                  onApplyTemplate();
                  onFocusComposer?.();
                }}>
                  <RemixIcon name="sparkling-line" size={14} />
                  {canCreateFromQuery
                    ? t('Create with AI')
                    : t('Add to prompt')}
                </Button>
                <Button variant="plain" type="button" onClick={() => setMotionQuery('')}>
                  {t('Clear')}
                </Button>
              </div>
            </div>
          ) : !visibleResources.length ? (
            <div className="om-sa-showcase-empty">
              <p className="om-muted">{t('No matching resources found')}</p>
              {designQuery ? (
                <Button size="sm"
                  variant="ghost"
                  className="om-button h-auto"
                  onClick={() => setDesignQuery('')}
                >
                  {t('Clear')}
                </Button>
              ) : (
                <Button size="sm"
                  variant="ghost"
                  className="om-button h-auto"
                  onClick={() => onOpenAllResources(activeFilter === 'asset' || activeFilter === 'brand-kit' ? activeFilter : mode.pickerCategory)}
                >
                  {t('Browse workspace resources')}
                </Button>
              )}
            </div>
          ) : (
            visibleResources.map(item => {
              const isSelected = !item.prompt && selectedKeys.has(resourceKey(item));
              const mediaTemplate = showPromptCue && (item.kind === 'motion-template' || item.kind === 'design-template');
              const actionLabel = item.motionTemplate ? t('Remix') : item.prompt ? t('Use this prompt') : isSelected ? t('Selected') : t('Attach');
              const subtitle = resourceDisplaySubtitle(item, t);
              return (
                <Button
                  key={resourceKey(item)}
                  data-playback-id={item.hoverVideoUrl ? item.id : undefined}
                  onPointerEnter={item.hoverVideoUrl ? event => {
                    if (event.pointerType !== 'touch') motionPlayback.setPriority(item.id);
                  } : undefined}
                  onPointerLeave={item.hoverVideoUrl ? () => motionPlayback.setPriority(null) : undefined}
                  onFocus={item.hoverVideoUrl ? event => {
                    if (event.currentTarget.matches(':focus-visible')) motionPlayback.setPriority(item.id);
                  } : undefined}
                  onBlur={item.hoverVideoUrl ? () => motionPlayback.setPriority(null) : undefined}
                  variant="plain"
                  type="button"
                  className="om-sa-showcase-card"
                  data-composer-source
                  aria-pressed={item.prompt ? undefined : isSelected}
                  aria-label={mediaTemplate ? `${actionLabel}: ${resourceDisplayTitle(item, t)}` : undefined}
                  data-selected={isSelected || undefined}
                  onClick={() => {
                    if (item.prompt) {
                      const template = mode.id === 'motion' ? item.motionTemplate : undefined;
                      onPickPrompt(item.prompt, {
                        referenceImage: null,
                        ...(template && {
                          motionTemplate: {
                            id: template.id, title: template.title, posterUrl: template.posterUrl,
                          },
                        }),
                      });
                      onApplyTemplate();
                    } else if (onToggleAttachment(item)) {
                      onApplyTemplate();
                      onFocusComposer?.();
                    }
                  }}
                >
                  <ResourceShowcaseThumb item={item} active={active}>
                    {item.hoverVideoUrl && <MotionTemplatePreview key={item.hoverVideoUrl} id={item.id} src={item.hoverVideoUrl} playback={motionPlayback} active={motionEnabled} />}
                    {mediaTemplate && !item.motionTemplate && <ShowcaseActionCue label={actionLabel} selected={isSelected} />}
                  </ResourceShowcaseThumb>
                  {!mediaTemplate && (
                    <span className="om-sa-showcase-check" aria-hidden="true">{isSelected ? <RiCheckLine size={13} /> : <RiAddLine size={13} />}</span>
                  )}
                  {item.motionTemplate ? (
                    <div className="om-sa-motion-card-footer">
                      <div className="om-sa-showcase-meta">
                        <strong title={item.title}>{resourceDisplayTitle(item, t)}</strong>
                        {subtitle && <small title={subtitle}>
                          <TemplateIdentity template={item.motionTemplate} brand={Boolean(item.motionTemplate.brandLogoUrl)} />
                          <span>{subtitle}</span>
                        </small>}
                      </div>
                      {mediaTemplate && (
                        <span className="om-sa-showcase-action-cue" aria-hidden="true">{actionLabel}</span>
                      )}
                    </div>
                  ) : (
                    <div className="om-sa-showcase-meta">
                      <strong>{resourceDisplayTitle(item, t)}</strong>
                      {subtitle && <small>{subtitle}</small>}
                    </div>
                  )}
                </Button>
              );
            })
          )}
        </div>
        )}

        {hasMore && (
          <div ref={sentinelRef} className="om-sa-showcase-load-more">
            <Button
              variant="plain"
              type="button"
              className="om-sa-load-more-btn"
              disabled={pagedGames ? gallery.pending : Boolean(assetPage && assetList.loadingMore)}
              onClick={loadMore}
            >
              <span>{(pagedGames && gallery.error) || assetPage?.pageError ? t('Retry') : t('Load more')}</span>
              <span className="om-sa-tab-count">{assetPage ? Math.max(0, assetPage.total - assetPage.items.length) : totalCount - (pagedGames ? gallery.page.games.length : visibleCount)}</span>
            </Button>
          </div>
        )}
        {pagedGames && gallery.pending && gallery.page.games.length > 0 && (
          <div className="om-sa-showcase-grid" aria-busy="true">
            {[0, 1, 2, 3].map(slot => <div key={slot} className="om-sa-showcase-skeleton"><Skeleton style={{ aspectRatio: '16 / 9' }} /></div>)}
          </div>
        )}
        </>)}
        </>)}
      </section>
      )}
    </div>
  );
}
