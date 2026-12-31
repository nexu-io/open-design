import { designScenarios, findDesignScenario, type DesignScenarioId } from '../../../shared/design-project';
import type { GameCard, GameGenre, GameSetting, GameStyle } from '../../../shared/game-contract';
import type { GatewayStatus, Modality, Model } from '../../../shared/gateway';
import type { SuperAgentContextTag } from '../../../shared/super-agent';
import type { Translate } from '../i18n/I18n';
import {
  genreLabels,
  settingLabels,
  styleLabels,
  worldSettingLabels,
} from '../motion/game/gameCardMeta';
import { localizedGameTitle } from '../motion/game/gameSuperAgent';
import {
  buildMediaHiddenDirective,
  preferredAudioModelFilters,
  preferredImageModelFilters,
  preferredVideoModelFilter,
  resolveEffectiveMediaModel,
  resolveImageWireParameters,
  resolveSubmittedMediaParameters,
  type ModelFilter,
} from './modelParams';
import type { SuperAgentCreationModeId, SuperAgentModeSpec } from './ModeResourceShowcase';
import type { DesignModeFormat, DesignViewportTarget, DocPaperFormat, HtmlDesignMotion, HtmlDesignStyle, HtmlDesignTheme, ImageDesignBackground, ImageDesignLighting, ImageDesignScene, ImageDesignStyle, LiveArtifactView, ResearchDeliverableFormat, ResearchDepth, VisualizationEngine, VisualizationStyle, VisualizationType, WebCloneFidelity, WebglInteractionType, WebglSceneType } from './modeComposerTypes';

export type { DesignModeFormat, DesignViewportTarget, DocPaperFormat, HtmlDesignMotion, HtmlDesignStyle, HtmlDesignTheme, ImageDesignBackground, ImageDesignLighting, ImageDesignScene, ImageDesignStyle, LiveArtifactView, ResearchDeliverableFormat, ResearchDepth, VisualizationEngine, VisualizationStyle, VisualizationType, WebCloneFidelity, WebglInteractionType, WebglSceneType } from './modeComposerTypes';

export const MOTION_DURATIONS = ['5s', '8s', '10s', '12s', '15s', '20s', '30s'] as const;

export type MotionPresetOptions = Partial<Pick<ModeComposerOptions, 'motionAspect' | 'motionDuration' | 'motionFps' | 'motionEngine' | 'motionStyle'>>;

export type ModeComposerOptions = {
  /** GUI choices confirmed by the user, including choices equal to their defaults. */
  explicitOptionKeys?: string[];
  // Design Studio (unified Image design + HTML Design)
  designSceneExplicit?: boolean;
  designFormat: DesignModeFormat;
  designScenario: DesignScenarioId;
  designViewport: DesignViewportTarget;
  designStyle: HtmlDesignStyle;
  designTheme: HtmlDesignTheme;
  designSystemId: string | null;
  designSystemName: string | null;
  designMotion: HtmlDesignMotion;
  deckSpeakerNotes: boolean;
  docPaper: DocPaperFormat;
  cloneFidelity: WebCloneFidelity;
  liveDataView: LiveArtifactView;
  webglScene: WebglSceneType;
  webglInteraction: WebglInteractionType;

  // Research a topic
  researchFormat: ResearchDeliverableFormat;
  researchDepth: ResearchDepth;
  researchVisuals: boolean;
  researchCitations: boolean;

  // Visualization
  vizType: VisualizationType;
  vizEngine: VisualizationEngine;
  vizStyle: VisualizationStyle;
  vizLiveData: boolean;

  // Image Artwork / Image design
  imageScene: ImageDesignScene;
  imageStyle: ImageDesignStyle;
  imageLighting: ImageDesignLighting;
  imageBackground: ImageDesignBackground;
  imageModelId: string;
  imageParams: Record<string, unknown>;
  imageAspect: 'auto' | '1:1' | '16:9' | '9:16' | '4:3' | '3:4' | '3:2';
  imageQuality: 'standard' | 'high';
  imageCount: 1 | 2 | 4;

  // Cinema Video (also supports switching directly to Motion graphics)
  mediaSubMode: 'video' | 'motion';
  videoModelId: string;
  videoParams: Record<string, unknown>;
  videoAspect: '16:9' | '9:16' | '1:1' | '21:9';
  videoDuration: '5s' | '8s' | '10s' | '15s';
  videoSpeed: 'fast' | 'standard' | 'cinema';

  // Audio & Sound
  audioModelId: string;
  audioType: 'music' | 'voiceover' | 'sfx';
  audioParams: Record<string, unknown>;
  audioDuration: '10s' | '30s' | '60s';

  // Motion Video (also supports switching directly to AI Video models like Seedance)
  motionEngine: 'motion' | 'video-model';
  motionAspect: '16:9' | '9:16' | '1:1' | '4:5';
  motionDuration: `${number}s`;
  motionFps: '24fps' | '25fps' | '30fps' | '60fps';
  motionStyle: 'kinetic' | 'product' | 'editorial' | 'minimal';

  // Slides & Docs
  deckFormat: 'slides' | 'document' | 'report';
  deckSlides: '5-7' | '8-12' | '12-16' | 'auto';
  deckDensity: 'visual' | 'balanced' | 'detailed';

  // Website & App
  webTarget: 'responsive' | 'mobile' | 'dashboard';
  webReferenceUrl: string;

  // Game Studio
  gameGenre: GameGenre | null;
  gameStyle: GameStyle | null;
  gameSetting: GameSetting | null;
  gameOrientation: 'landscape' | 'portrait' | null;
  /** Money-making game mode. Only portrait briefs use the playable-ad format. */
  gamePlayableAd: boolean;
  gameTemplate: GameCard | null;

  // Pure Coding
  codingWorkdir: string;
  codingFocus: 'general' | 'debug' | 'refactor' | 'test' | 'review';
};

/** Preserve direct choices until a dependent control replaces or clears their value. */
export function applyModeOptionPatch(
  previous: ModeComposerOptions,
  patch: Partial<ModeComposerOptions>,
  explicitKeys: readonly string[],
): ModeComposerOptions {
  const next = { ...previous, ...patch };
  const selected = new Set(previous.explicitOptionKeys);
  for (const key of selected) {
    const group = key.split('.', 1)[0] as keyof ModeComposerOptions;
    if (!(group in patch)) continue;
    if (group === 'imageParams' || group === 'videoParams' || group === 'audioParams') {
      const field = key.slice(group.length + 1);
      if (!Object.is(previous[group][field], next[group][field])) selected.delete(key);
    } else if (previous[group] !== next[group]) {
      selected.delete(key);
    }
  }
  for (const key of explicitKeys) {
    const value = next[key as keyof ModeComposerOptions];
    if (value === null || value === '') selected.delete(key);
    else selected.add(key);
  }
  return { ...next, explicitOptionKeys: [...selected] };
}

/** A local template is copied as it is (remix takes only its id), so the ad option cannot apply to it. */
export function canChoosePlayableAd(options: Partial<Pick<ModeComposerOptions, 'gameTemplate'>>): boolean {
  return !options.gameTemplate || Boolean(options.gameTemplate.external);
}

/**
 * A portrait, single-player game brief with the ad option on is built as a playable ad
 * (shown to users as a money-making mini game). New briefs start with the option on and no
 * explicit layout. An unset layout counts as portrait when the brief starts from scratch or uses a
 * community template. Built-in template remixes keep the template's layout and format by default.
 */
export function isPlayableAd(options: Pick<ModeComposerOptions, 'gameOrientation' | 'gamePlayableAd'> & Partial<Pick<ModeComposerOptions, 'gameTemplate'>>): boolean {
  const portrait = options.gameOrientation === 'portrait'
    || (options.gameOrientation === null && (!options.gameTemplate || Boolean(options.gameTemplate.external)));
  return portrait && options.gamePlayableAd && canChoosePlayableAd(options);
}

function gameTypeHint(options: ModeComposerOptions): string {
  if (!canChoosePlayableAd(options)) return '';
  const type = options.gamePlayableAd ? 'Ad-revenue game' : 'Viral game';
  const source = options.explicitOptionKeys?.includes('gamePlayableAd') ? 'user selection' : 'UI default, non-binding';
  return `Game type: ${type} (${source})`;
}

/**
 * Follow-up turns (an existing chat or an attached game) keep the game's own layout and format:
 * only an explicit portrait choice turns the playable ad on there, never the new-brief default.
 */
export function withoutImplicitPlayableAd(options: ModeComposerOptions): ModeComposerOptions {
  return options.gameOrientation !== 'portrait' && options.gamePlayableAd && !options.explicitOptionKeys?.includes('gamePlayableAd')
    ? { ...options, gamePlayableAd: false }
    : options;
}

/** The layout a brief is built with: a playable ad is always portrait even before a layout is picked. */
export function effectiveGameOrientation(options: Pick<ModeComposerOptions, 'gameOrientation' | 'gamePlayableAd'> & Partial<Pick<ModeComposerOptions, 'gameTemplate'>>): 'landscape' | 'portrait' | null {
  return isPlayableAd(options) ? 'portrait' : options.gameOrientation;
}

export const DEFAULT_MODE_COMPOSER_OPTIONS: ModeComposerOptions = {
  designSceneExplicit: false,
  designFormat: 'image',
  designScenario: 'prototype',
  designViewport: 'responsive',
  designStyle: 'auto',
  designTheme: 'auto',
  designSystemId: null,
  designSystemName: null,
  designMotion: 'subtle',
  deckSpeakerNotes: true,
  docPaper: 'a4',
  cloneFidelity: 'faithful',
  liveDataView: 'kpi',
  webglScene: 'particles',
  webglInteraction: 'pointer',

  researchFormat: 'report',
  researchDepth: 'balanced',
  researchVisuals: true,
  researchCitations: true,

  vizType: 'dashboard',
  vizEngine: 'html-svg',
  vizStyle: 'editorial',
  vizLiveData: true,

  imageScene: 'text-to-image',
  imageStyle: 'auto',
  imageLighting: 'auto',
  imageBackground: 'auto',
  imageModelId: 'auto',
  imageParams: {},
  imageAspect: '16:9',
  imageQuality: 'standard',
  imageCount: 1,

  mediaSubMode: 'video',
  videoModelId: 'auto',
  videoParams: {},
  videoAspect: '16:9',
  videoDuration: '5s',
  videoSpeed: 'standard',
  audioModelId: 'auto',
  audioType: 'music',
  audioParams: {},
  audioDuration: '30s',

  motionEngine: 'motion',
  motionAspect: '16:9',
  motionDuration: '15s',
  motionFps: '30fps',
  motionStyle: 'kinetic',

  deckFormat: 'slides',
  deckSlides: '8-12',
  deckDensity: 'visual',

  webTarget: 'responsive',
  webReferenceUrl: '',

  gameGenre: null,
  gameStyle: null,
  gameSetting: null,
  gameOrientation: null,
  // New game briefs default to the money-making mini-game format.
  gamePlayableAd: true,
  gameTemplate: null,

  codingWorkdir: '',
  codingFocus: 'general',
};

export const WEB_TARGET_LABELS: Record<ModeComposerOptions['webTarget'], string> = {
  responsive: 'Responsive Web',
  mobile: 'Mobile App',
  dashboard: 'Dashboard',
};

export const DECK_FORMAT_LABELS: Record<ModeComposerOptions['deckFormat'], string> = {
  slides: 'Slides (16:9)',
  document: 'Document (A4)',
  report: 'Visual Report',
};

export const DECK_DENSITY_LABELS: Record<ModeComposerOptions['deckDensity'], string> = {
  visual: 'Visual',
  balanced: 'Balanced',
  detailed: 'Detailed',
};

const MOTION_STYLE_LABELS: Record<ModeComposerOptions['motionStyle'], string> = {
  kinetic: 'Kinetic Type',
  product: 'Product Launch',
  editorial: 'Editorial',
  minimal: 'Minimal',
};

export const AUDIO_TYPE_LABELS: Record<ModeComposerOptions['audioType'], string> = {
  music: 'Music',
  voiceover: 'Voiceover',
  sfx: 'Sound FX',
};

export const CODING_FOCUS_LABELS: Record<ModeComposerOptions['codingFocus'], string> = {
  general: 'General coding',
  debug: 'Debug & fix',
  refactor: 'Refactor',
  test: 'Tests',
  review: 'Code review',
};

export const DESIGN_VIEWPORT_LABELS: Record<DesignViewportTarget, string> = {
  responsive: 'Responsive',
  desktop: 'Desktop',
  tablet: 'Tablet',
  mobile: 'Mobile',
};

export const IMAGE_SCENE_CHOICES: readonly {
  id: ImageDesignScene;
  label: string;
  icon: string;
  description: string;
}[] = [
  { id: 'text-to-image', label: 'Text to image', icon: 'image-line', description: 'Generate original posters, hero visuals & artwork' },
  { id: 'image-edit', label: 'Image edit', icon: 'edit-line', description: 'Modify, restyle, or refine an attached reference image' },
  { id: 'remove-background', label: 'Remove background', icon: 'remove-background-line', description: 'Isolate a crisp subject with transparent or clean backdrop' },
  { id: 'relight', label: 'Relight', icon: 'flashlight-line', description: 'Change lighting mood, direction & atmosphere cleanly' },
  { id: 'image-blend', label: 'Image blend', icon: 'group-line', description: 'Blend subjects, props, and references into one cohesive scene' },
];

export const IMAGE_STYLE_LABELS: Record<ImageDesignStyle, string> = {
  auto: 'Auto',
  photorealistic: 'Photorealistic',
  editorial: 'Editorial',
  '3d-render': '3D Render',
  illustration: 'Illustration',
  poster: 'Poster',
  minimalist: 'Minimalist',
};

export const IMAGE_LIGHTING_LABELS: Record<ImageDesignLighting, string> = {
  auto: 'Auto',
  studio: 'Studio',
  natural: 'Natural',
  dramatic: 'Dramatic',
  neon: 'Neon',
  warm: 'Warm',
};

export const IMAGE_BACKGROUND_LABELS: Record<ImageDesignBackground, string> = {
  auto: 'Auto',
  transparent: 'Transparent',
  solid: 'Clean solid',
};

export const HTML_DESIGN_STYLE_LABELS: Record<HtmlDesignStyle, string> = {
  auto: 'Auto',
  minimal: 'Minimal',
  editorial: 'Editorial',
  saas: 'SaaS Modern',
  bento: 'Bento',
  brutalist: 'Brutalist',
};

export const HTML_DESIGN_THEME_LABELS: Record<HtmlDesignTheme, string> = {
  auto: 'Auto',
  light: 'Light',
  dark: 'Dark',
  both: 'Light & Dark',
};

export const HTML_DESIGN_MOTION_LABELS: Record<HtmlDesignMotion, string> = {
  subtle: 'Subtle',
  expressive: 'Expressive',
};

export const DOC_PAPER_LABELS: Record<DocPaperFormat, string> = {
  a4: 'A4 Portrait',
  letter: 'Letter',
  report: 'Visual Report',
};

export const CLONE_FIDELITY_LABELS: Record<WebCloneFidelity, string> = {
  faithful: 'Faithful clone',
  'brand-remix': 'Brand remix',
  'responsive-refresh': 'Responsive refresh',
};

export const LIVE_DATA_VIEW_LABELS: Record<LiveArtifactView, string> = {
  kpi: 'KPI Dashboard',
  charts: 'Charts & Filters',
  table: 'Table & Drilldown',
};

export const WEBGL_SCENE_LABELS: Record<WebglSceneType, string> = {
  particles: 'Particle field',
  'product-3d': '3D Product stage',
  shader: 'Fluid shader',
  hero: 'Interactive hero',
};

export const WEBGL_INTERACTION_LABELS: Record<WebglInteractionType, string> = {
  pointer: 'Pointer',
  orbit: 'Orbit',
  scroll: 'Scroll',
};

export const RESEARCH_FORMAT_CHOICES: readonly {
  id: ResearchDeliverableFormat;
  label: string;
  icon: string;
  description: string;
}[] = [
  { id: 'report', label: 'Visual Report', icon: 'file-text-line', description: 'Editorial analysis report with charts, KPIs, and sources' },
  { id: 'decision-room', label: 'Decision Room', icon: 'layout-2-line', description: 'Interactive evidence ledger, confidence matrix, and tradeoffs' },
  { id: 'deck', label: 'Research Deck', icon: 'slideshow-line', description: 'Presentation slides synthesizing key findings and narrative' },
  { id: 'memo', label: 'Briefing Memo', icon: 'book-open-line', description: 'Crisp executive summary brief ready for PDF export' },
];

export const RESEARCH_DEPTH_CHOICES: readonly {
  id: ResearchDepth;
  label: string;
  description: string;
}[] = [
  { id: 'quick', label: 'Quick brief', description: 'Fast executive synthesis highlighting the key takeaways' },
  { id: 'balanced', label: 'Balanced', description: 'Structured multi-source comparison with data tables' },
  { id: 'deep', label: 'Deep dive', description: 'Thorough investigation with full evidence and citations' },
];

export const VIZ_TYPE_CHOICES: readonly {
  id: VisualizationType;
  label: string;
  icon: string;
  description: string;
}[] = [
  { id: 'dashboard', label: 'KPI Dashboard', icon: 'grid-line', description: 'Multi-metric cockpit backed by interactive data filters' },
  { id: 'chart', label: 'Chart & Graph', icon: 'bar-chart-box-line', description: 'Custom interactive D3/SVG charts with tooltips and zoom' },
  { id: 'infographic', label: 'Infographic', icon: 'layout-2-line', description: 'Editorial visual story combining callouts and graphics' },
  { id: 'diagram', label: 'Diagram & Map', icon: 'route-line', description: 'Architecture flows, knowledge graphs, and visual maps' },
  { id: 'webgl', label: '3D & WebGL', icon: 'sparkling-line', description: 'GPU-accelerated spatial scenes and particle fields' },
];

export const VIZ_ENGINE_LABELS: Record<VisualizationEngine, string> = {
  'html-svg': 'Interactive HTML & SVG',
  d3: 'D3.js',
  webgl: 'Canvas / WebGL',
};

export const VIZ_STYLE_LABELS: Record<VisualizationStyle, string> = {
  editorial: 'Editorial NYT',
  minimal: 'Minimal Swiss',
  'dark-terminal': 'Dark Terminal',
  bento: 'Bento SaaS',
};

export function researchDesignScenario(format: ResearchDeliverableFormat): DesignScenarioId {
  if (format === 'deck') return 'deck';
  if (format === 'decision-room') return 'prototype';
  return 'document';
}

export function visualizationDesignScenario(type: VisualizationType): DesignScenarioId {
  if (type === 'webgl') return 'webgl';
  if (type === 'dashboard' || type === 'chart') return 'live-artifact';
  return 'prototype';
}

export function visualizationOptionsPatch(type: VisualizationType): Partial<ModeComposerOptions> {
  return {
    vizType: type,
    vizEngine: type === 'webgl' ? 'webgl' : type === 'chart' ? 'd3' : 'html-svg',
    vizLiveData: type === 'dashboard' || type === 'chart',
  };
}

export const DESIGN_VIEWPORT_CHOICES: readonly {
  id: DesignViewportTarget;
  label: string;
  icon: string;
  badge: string;
  description: string;
}[] = [
  {
    id: 'responsive',
    label: 'Responsive',
    icon: 'layout-line',
    badge: 'Fluid',
    description: 'Fluid layout across desktop & mobile',
  },
  {
    id: 'desktop',
    label: 'Desktop',
    icon: 'computer-line',
    badge: '1440px',
    description: '1440px widescreen desktop canvas',
  },
  {
    id: 'tablet',
    label: 'Tablet',
    icon: 'tablet-line',
    badge: '820×1180',
    description: '820×1180 tablet viewport',
  },
  {
    id: 'mobile',
    label: 'Mobile',
    icon: 'smartphone-line',
    badge: '390×844',
    description: '390×844 mobile phone frame',
  },
];

export function cloneReferenceHost(value: string): string {
  const url = value.trim();
  if (!url || /\s/.test(url)) return '';
  try {
    const hasProtocol = /^https?:\/\//i.test(url);
    const { hostname } = new URL(hasProtocol ? url : 'https://' + url);
    return hasProtocol || hostname.includes('.') || hostname === 'localhost' || hostname.startsWith('[')
      ? hostname
      : '';
  } catch (error) {
    console.debug('Invalid clone reference URL', error);
    return '';
  }
}

export function designReferenceUrl(options: ModeComposerOptions): string {
  if (options.designFormat !== 'html' || options.designScenario !== 'web-clone') return '';
  const url = options.webReferenceUrl.trim();
  return cloneReferenceHost(url) ? url : '';
}

export function hasDesignViewportPicker(scenario: DesignScenarioId): boolean {
  return scenario === 'web-clone' || scenario === 'live-artifact' || scenario === 'webgl';
}

export function hasDesignMotion(scenario: DesignScenarioId): boolean {
  return scenario === 'prototype' || scenario === 'mobile-app';
}

export function designScenarioOptionsPatch(scenario: DesignScenarioId): Partial<ModeComposerOptions> {
  if (scenario === 'mobile-app') {
    return { designFormat: 'html', designScenario: scenario, designViewport: 'mobile' };
  }
  if (scenario === 'deck') {
    return { designFormat: 'html', designScenario: scenario, deckFormat: 'slides' };
  }
  if (scenario === 'document') {
    return { designFormat: 'html', designScenario: scenario, deckFormat: 'document' };
  }
  return { designFormat: 'html', designScenario: scenario, designViewport: 'responsive' };
}

export type MediaPromptExtra = {
  routes?: GatewayStatus['routes'];
  providers?: GatewayStatus['providers'];
  hasInputImage?: boolean;
  attachedImageReferences?: { assetId: string; versionId: string }[];
};

export function buildDesignHiddenDirective(
  options: ModeComposerOptions,
  mediaModels: Model[] = [],
  extra?: MediaPromptExtra,
): string {
  if (options.designFormat === 'image') {
    const imageFilter = preferredImageModelFilters(options.imageScene, Boolean(extra?.hasInputImage));
    const effectiveModel = resolveEffectiveMediaModel(
      mediaModels,
      extra?.routes,
      'image',
      options.imageModelId,
      imageFilter,
      extra?.providers,
    );
    const submitted = resolveSubmittedMediaParameters(
      effectiveModel,
      options.imageParams,
      'image',
      Boolean(extra?.hasInputImage),
    );
    const { hasNativeBackground, wireParameters } = resolveImageWireParameters(
      options.imageScene,
      submitted.schema.fields,
      submitted.wireParameters,
    );
    const artNotes: string[] = [];
    if (options.imageStyle !== 'auto') artNotes.push(`style=${IMAGE_STYLE_LABELS[options.imageStyle]}`);
    if (options.imageLighting !== 'auto') artNotes.push(`lighting=${IMAGE_LIGHTING_LABELS[options.imageLighting]}`);
    if (!hasNativeBackground && options.imageBackground !== 'auto') {
      artNotes.push(`background=${IMAGE_BACKGROUND_LABELS[options.imageBackground]}`);
    }
    return buildMediaHiddenDirective({
      modality: 'image',
      effectiveModel,
      selectedModelId: options.imageModelId,
      wireParameters,
      hasInputImage: extra?.hasInputImage,
      attachedImageReferences: extra?.attachedImageReferences,
      sceneNote: options.imageScene !== 'text-to-image' ? `scene="${options.imageScene}"` : undefined,
      styleNotes: artNotes,
    });
  }

  const refUrl = designReferenceUrl(options);
  const detailNotes: string[] = [];
  if (options.designStyle !== 'auto') detailNotes.push(`style=${HTML_DESIGN_STYLE_LABELS[options.designStyle]}`);
  if (options.designTheme !== 'auto') detailNotes.push(`theme=${HTML_DESIGN_THEME_LABELS[options.designTheme]}`);
  if (options.designSystemId) detailNotes.push(`designSystemId="${options.designSystemId}"`);
  if (hasDesignMotion(options.designScenario)) {
    detailNotes.push(`motion=${HTML_DESIGN_MOTION_LABELS[options.designMotion]}`);
  } else if (options.designScenario === 'deck') {
    detailNotes.push(options.deckSpeakerNotes ? 'include speaker notes' : 'omit speaker notes');
  } else if (options.designScenario === 'document') {
    detailNotes.push(`pageFormat=${DOC_PAPER_LABELS[options.docPaper]}`);
  } else if (options.designScenario === 'web-clone') {
    detailNotes.push(`rebuildMode=${CLONE_FIDELITY_LABELS[options.cloneFidelity]}`);
  } else if (options.designScenario === 'live-artifact') {
    detailNotes.push(`dataView=${LIVE_DATA_VIEW_LABELS[options.liveDataView]}`);
  } else if (options.designScenario === 'webgl') {
    detailNotes.push(`webglScene=${WEBGL_SCENE_LABELS[options.webglScene]}`);
    detailNotes.push(`interaction=${WEBGL_INTERACTION_LABELS[options.webglInteraction]}`);
  }
  return `Design Studio HTML mode (scenario="${options.designScenario}"): load the matching in-memory Skill via read_skill if needed (do not browse full catalogs when an attachment already gives the templateId or designSystemId); if the active or attached design-project is mounted read-only (writable=false), do not overwrite it or fall back to editing a different project—explain clearly that it is read-only and instruct the user to click Fork first; otherwise if a writable design-project is already attached or open in this conversation, edit its mounted files directly instead of creating a duplicate, or create via opendesign_project_write(action="create", studio="design", scenario="${options.designScenario}") passing any attached templateId/designSystemId directly${detailNotes.length ? ` (${detailNotes.join(', ')})` : ''}${refUrl ? `, inspect reference URL ${refUrl} when adapting layout/brand` : ''}; call opendesign_present(target="artifact", studio="design", projectId=...) right after writing your initial complete entry file so the live preview opens immediately.`;
}

export function buildModeHiddenDirective(
  mode: SuperAgentModeSpec,
  options: ModeComposerOptions,
  mediaModels: Model[] = [],
  extra?: MediaPromptExtra,
): string | undefined {
  if (mode.id === 'design') {
    return buildDesignHiddenDirective(options, mediaModels, extra);
  }
  if (mode.id === 'research') {
    const scenario = researchDesignScenario(options.researchFormat);
    const refUrl = options.webReferenceUrl.trim();
    const skillHint = options.researchFormat === 'decision-room'
      ? 'research-decision-room'
      : options.researchFormat === 'deck'
        ? 'frontend-slides'
        : 'data-report';
    return `Research a topic mode (deliverable="${options.researchFormat}", depth="${options.researchDepth}", scenario="${scenario}"): gather and verify facts from available tools, workspace files, or URLs without fabricating citations; inspect "${skillHint}" and the "${scenario}" guide via opendesign_catalog(kind="skills", studio="design"); build a clean, editorial-grade HTML artifact using opendesign_project_write(action="create", studio="design", scenario="${scenario}") and opendesign_file_write(action="write", studio="design") (${options.researchVisuals ? 'include comparison matrices and data visualizations' : 'focus on crisp structured prose'}, ${options.researchCitations ? 'include explicit source attributions and confidence notes' : 'concise synthesis'}${refUrl ? `, incorporate reference URL ${refUrl}` : ''}); finish by calling opendesign_present(target="artifact", studio="design", projectId=...) so it opens in the Artifact Viewer.`;
  }
  if (mode.id === 'visualization') {
    const scenario = visualizationDesignScenario(options.vizType);
    const refUrl = options.webReferenceUrl.trim();
    const skillHint = options.vizEngine === 'd3' ? 'd3-visualization' : 'frame-data-chart-nyt';
    return `Visualization mode (type="${options.vizType}", engine="${options.vizEngine}", style="${VIZ_STYLE_LABELS[options.vizStyle]}", scenario="${scenario}"): consult "${skillHint}" and the "${scenario}" guide via opendesign_catalog(kind="skills", studio="design"); author a publication-grade interactive visualization using opendesign_project_write(action="create", studio="design", scenario="${scenario}") and opendesign_file_write(action="write", studio="design") with clear typography, color-coded legends, interactive tooltips/filters${options.vizLiveData ? ', and a structured data.json file backing the charts' : ''}${refUrl ? `, grounded on reference URL ${refUrl}` : ''}; finish by calling opendesign_present(target="artifact", studio="design", projectId=...) so it opens in the Artifact Viewer.`;
  }
  if ((mode.id === 'motion' && options.motionEngine !== 'video-model') || (mode.id === 'media' && options.mediaSubMode === 'motion')) {
    return `Editable Motion graphics mode (aspect="${options.motionAspect}", duration="${options.motionDuration}", fps="${options.motionFps}", style="${MOTION_STYLE_LABELS[options.motionStyle]}"): read opendesign://workflow/motion/start via opendesign_catalog(kind="workflows", action="get", id="motion/start") if needed; if a motion-project is already attached or open in this conversation, inspect and edit that existing project directly via opendesign_file_write(action="write", studio="motion") instead of creating a duplicate, otherwise create via opendesign_project_write(action="create", studio="motion") and edit HTML/CSS/GSAP files with opendesign_file_write(action="write", studio="motion"), and ensure opendesign_present(target="artifact", studio="motion", projectId=...) is presented so the Motion Studio Editor updates live in the Artifact Viewer.`;
  }
  if (mode.id === 'game') {
    const layout = effectiveGameOrientation(options);
    const details = [
      options.gameGenre ? `genre="${options.gameGenre}"` : '',
      options.gameStyle ? `style="${options.gameStyle}"` : '',
      options.gameSetting ? `setting="${options.gameSetting}"` : '',
      layout ? `orientation="${layout}"` : '',
      gameTypeHint(options),
    ].filter(Boolean);
    return `Game Studio mode${details.length ? ` (${details.join(', ')})` : ''}: prioritize the user's explicit request over neutral UI composer metadata—if the user is asking a question, comparing templates or named games, inspecting local code, or asking to align before building, answer or inspect first without creating a game project: for named games or template/genre references, search opendesign_catalog(kind="templates", action="search", studio="game") and inspect matches via action="get", referencePath="original" for original-game questions before answering from memory (retry 0 hits once with split/alternate English/Chinese terms, fetch paged candidates before summarizing, use official localized titles, never fabricate unverified tech stacks or suggest APK unpacking, and mention single-player or paid-generation limits only when multiplayer or paid generation is asked). When building a new game (and no game-project is already attached), read opendesign://workflow/game/start via opendesign_catalog(kind="workflows", action="get", id="game/start"), create the workspace game via opendesign_project_write(action="create", studio="game"), write and verify its files, and finish by calling opendesign_present(target="artifact", studio="game", projectId=...) so the playable game opens in the Browser Artifact Viewer; if a game-project is already attached or open in this conversation, edit that existing game directly instead of creating a duplicate.`;
  }
  if (mode.id === 'image') {
    const imageFilter = preferredImageModelFilters(options.imageScene, Boolean(extra?.hasInputImage));
    const effectiveModel = resolveEffectiveMediaModel(
      mediaModels,
      extra?.routes,
      'image',
      options.imageModelId,
      imageFilter,
      extra?.providers,
    );
    const submitted = resolveSubmittedMediaParameters(
      effectiveModel,
      options.imageParams,
      'image',
      Boolean(extra?.hasInputImage),
    );
    const { wireParameters } = resolveImageWireParameters(
      options.imageScene,
      submitted.schema.fields,
      submitted.wireParameters,
    );
    return buildMediaHiddenDirective({
      modality: 'image',
      effectiveModel,
      selectedModelId: options.imageModelId,
      wireParameters,
      hasInputImage: extra?.hasInputImage,
      attachedImageReferences: extra?.attachedImageReferences,
      sceneNote: options.imageScene !== 'text-to-image' ? `scene="${options.imageScene}"` : undefined,
    });
  }
  if ((mode.id === 'media' && options.mediaSubMode === 'video') || (mode.id === 'motion' && options.motionEngine === 'video-model')) {
    const videoFilter = preferredVideoModelFilter(Boolean(extra?.hasInputImage));
    const effectiveModel = resolveEffectiveMediaModel(
      mediaModels,
      extra?.routes,
      'video',
      options.videoModelId,
      videoFilter,
      extra?.providers,
    );
    const submitted = resolveSubmittedMediaParameters(
      effectiveModel,
      options.videoParams,
      'video',
      Boolean(extra?.hasInputImage),
    );
    return buildMediaHiddenDirective({
      modality: 'video',
      effectiveModel,
      selectedModelId: options.videoModelId,
      wireParameters: submitted.wireParameters,
      hasInputImage: extra?.hasInputImage,
      attachedImageReferences: extra?.attachedImageReferences,
      inputImageRatioLocked: submitted.schema.inputImageRatioLocked,
      alwaysOnAudio: submitted.schema.alwaysOnAudio,
    });
  }
  if (mode.id === 'audio') {
    const audioFilter = preferredAudioModelFilters(options.audioType);
    const effectiveModel = resolveEffectiveMediaModel(
      mediaModels,
      extra?.routes,
      'audio',
      options.audioModelId,
      audioFilter,
      extra?.providers,
    );
    const submitted = resolveSubmittedMediaParameters(
      effectiveModel,
      options.audioParams,
      'audio',
      false,
      options.audioType,
    );
    return buildMediaHiddenDirective({
      modality: 'audio',
      effectiveModel,
      selectedModelId: options.audioModelId,
      wireParameters: submitted.wireParameters,
      sceneNote: `audioType=${AUDIO_TYPE_LABELS[options.audioType]}`,
    });
  }
  return undefined;
}

export function getModeComposerPlaceholder(
  mode: SuperAgentModeSpec | null,
  options: ModeComposerOptions,
  t: (text: string) => string,
): string {
  if (!mode) return t('Ask Super Agent to build a game, website, video, deck, or asset…');
  if (mode.id === 'design') {
    if (options.designFormat === 'image') {
      switch (options.imageScene) {
        case 'image-edit':
          return t('Attach a reference image and describe the edits, restyling, or details to change…');
        case 'remove-background':
          return t('Attach an image and describe the subject to isolate or new backdrop to use…');
        case 'relight':
          return t('Attach a photo and describe the target lighting mood, direction, and color tone…');
        case 'image-blend':
          return t('Attach reference images and describe how to blend subjects, style, and scene together…');
        default:
          return t('Describe the poster, illustration, product visual, or image edit you want to generate…');
      }
    }
    switch (options.designScenario) {
      case 'prototype':
        return t('Describe the website, landing page, or interactive web prototype you want to build…');
      case 'mobile-app':
        return t('Describe the mobile app flows, screens, and navigation you want to prototype…');
      case 'deck':
        return t('Describe the slide deck topic, key narrative, and slide count…');
      case 'document':
        return t('Describe the document, resume, or visual report you want to create…');
      case 'poster':
        return t('Describe the promotional poster, key visual, or social card layout you want to design…');
      case 'web-clone':
        return designReferenceUrl(options)
          ? t('Describe any changes you want to make (optional)…')
          : t('Paste a website URL or describe the page layout you want to rebuild in editable HTML…');
      case 'live-artifact':
        return t('Describe the live data dashboard, metrics, and interactive filters driven by data.json…');
      case 'webgl':
        return t('Describe the interactive WebGL shader, 3D stage, or particle scene you want to build…');
    }
  }
  if (mode.id === 'research') {
    return t('Enter a topic, market question, or source URL to research and turn into a visual deliverable…');
  }
  if (mode.id === 'visualization') {
    return t('Describe the chart, KPI dashboard, infographic, or interactive diagram you want to build…');
  }
  if (mode.id === 'coding') {
    if (options.codingFocus === 'debug') return t('Describe the bug, stack trace, or failing behavior to investigate and fix…');
    if (options.codingFocus === 'refactor') return t('Describe the module or code pattern to refactor cleanly…');
    if (options.codingFocus === 'test') return t('Describe the tests to write or run in this repository…');
    if (options.codingFocus === 'review') return t('Describe the diff, branch, or files to review…');
    return t(mode.placeholder);
  }
  if (mode.id === 'media') {
    if (options.mediaSubMode === 'motion') {
      return t('Describe the editable Motion graphics film you want to build…');
    }
    return t('Describe the cinema video shot, camera motion, and lighting you want to generate…');
  }
  if (mode.id === 'audio') {
    if (options.audioType === 'voiceover') {
      return t('Write the narration script or describe the voiceover tone you want to generate…');
    }
    if (options.audioType === 'sfx') {
      return t('Describe the sound effects or foley audio cues you want to generate…');
    }
    return t('Describe the soundtrack, mood, tempo, or audio you want to create…');
  }
  if (mode.id === 'motion' && options.motionEngine === 'video-model') {
    return t('Describe the AI video shot you want to generate with Seedance or your video model…');
  }
  return t(mode.placeholder);
}

export function formatModePromptPrefix(
  mode: SuperAgentModeSpec,
  options: ModeComposerOptions,
  mediaModels: Model[],
  extra?: MediaPromptExtra,
): string {
  const parts: string[] = [];
  const findModelLabel = (id: string) => {
    if (!id || id === 'auto') return null;
    const found = mediaModels.find(item => item.id === id);
    return found ? `${found.label} (${found.id})` : id;
  };
  const appendMediaParamParts = (
    modality: Modality,
    selectedId: string,
    rawValues: Record<string, unknown>,
    preferredFilter?: ModelFilter | readonly ModelFilter[],
    audioType?: 'music' | 'voiceover' | 'sfx',
    includeBackgroundStyle?: boolean,
  ) => {
    const effectiveModel = resolveEffectiveMediaModel(
      mediaModels,
      extra?.routes,
      modality,
      selectedId,
      preferredFilter,
      extra?.providers,
    );
    const modelLabel = effectiveModel ? `${effectiveModel.label} (${effectiveModel.id})` : findModelLabel(selectedId);
    const labelKey = modality === 'image' ? 'Image Model' : modality === 'video' ? 'Video Model' : 'Audio Model';
    if (modelLabel) parts.push(`${labelKey}: ${modelLabel}`);

    const submitted = resolveSubmittedMediaParameters(
      effectiveModel,
      rawValues,
      modality,
      Boolean(extra?.hasInputImage),
      audioType,
    );
    if (includeBackgroundStyle) {
      const hasNativeBackground = submitted.schema.fields.some(
        field => field.standardKey === 'background' || field.key === 'background',
      );
      if (!hasNativeBackground && options.imageBackground !== 'auto') {
        parts.push(`Background: ${IMAGE_BACKGROUND_LABELS[options.imageBackground]}`);
      }
    }
    if (submitted.schema.inputImageRatioLocked) {
      parts.push('Aspect ratio: Follows first frame');
    }
    if (submitted.schema.alwaysOnAudio) {
      parts.push('Native audio: On');
    }
    for (const entry of submitted.entries) {
      if (entry.tier === 'primary' || entry.isOverride) {
        parts.push(`${entry.label}: ${entry.displayValue}`);
      }
    }
  };

  if (mode.id === 'design') {
    if (options.designFormat === 'image') {
      parts.push('Mode: Design Studio · Image Artwork');
      const sceneMeta = IMAGE_SCENE_CHOICES.find(item => item.id === options.imageScene);
      if (sceneMeta) parts.push(`Scene: ${sceneMeta.label}`);
      if (options.imageStyle !== 'auto') parts.push(`Style: ${IMAGE_STYLE_LABELS[options.imageStyle]}`);
      if (options.imageLighting !== 'auto') parts.push(`Lighting: ${IMAGE_LIGHTING_LABELS[options.imageLighting]}`);
      appendMediaParamParts(
        'image',
        options.imageModelId,
        options.imageParams,
        preferredImageModelFilters(options.imageScene, Boolean(extra?.hasInputImage)),
        undefined,
        true,
      );
    } else {
      const scenario = findDesignScenario(options.designScenario) ?? designScenarios[0];
      parts.push('Mode: Design Studio · HTML Design');
      parts.push(`Module: ${scenario.label} (scenario=${scenario.id})`);
      if (scenario.id === 'deck') {
        parts.push('Format: Slides (16:9)');
        if (options.deckSlides !== 'auto') parts.push(`Length: ${options.deckSlides} slides`);
        parts.push(`Density: ${DECK_DENSITY_LABELS[options.deckDensity]}`);
        parts.push(`Speaker Notes: ${options.deckSpeakerNotes ? 'Included' : 'None'}`);
      } else if (scenario.id === 'document') {
        parts.push(`Format: ${DOC_PAPER_LABELS[options.docPaper]}`);
        parts.push(`Density: ${DECK_DENSITY_LABELS[options.deckDensity]}`);
      } else {
        if (scenario.id === 'mobile-app' || hasDesignViewportPicker(scenario.id)) {
          const viewport = scenario.id === 'mobile-app' ? 'mobile' : options.designViewport;
          parts.push(`Viewport: ${DESIGN_VIEWPORT_LABELS[viewport]}`);
        }
        if (hasDesignMotion(scenario.id)) {
          parts.push(`Motion: ${HTML_DESIGN_MOTION_LABELS[options.designMotion]}`);
        } else if (scenario.id === 'web-clone') {
          parts.push(`Rebuild: ${CLONE_FIDELITY_LABELS[options.cloneFidelity]}`);
        } else if (scenario.id === 'live-artifact') {
          parts.push(`Data View: ${LIVE_DATA_VIEW_LABELS[options.liveDataView]}`);
        } else if (scenario.id === 'webgl') {
          parts.push(`Scene: ${WEBGL_SCENE_LABELS[options.webglScene]}`);
          parts.push(`Controls: ${WEBGL_INTERACTION_LABELS[options.webglInteraction]}`);
        }
      }
      if (options.designStyle !== 'auto') parts.push(`Style: ${HTML_DESIGN_STYLE_LABELS[options.designStyle]}`);
      if (options.designTheme !== 'auto') parts.push(`Theme: ${HTML_DESIGN_THEME_LABELS[options.designTheme]}`);
      const refUrl = designReferenceUrl(options);
      if (refUrl) parts.push(`Reference URL: ${refUrl}`);
    }
  } else if (mode.id === 'research') {
    const fmtMeta = RESEARCH_FORMAT_CHOICES.find(item => item.id === options.researchFormat) ?? RESEARCH_FORMAT_CHOICES[0];
    const depthMeta = RESEARCH_DEPTH_CHOICES.find(item => item.id === options.researchDepth) ?? RESEARCH_DEPTH_CHOICES[1];
    parts.push('Mode: Research a topic');
    parts.push(`Deliverable: ${fmtMeta.label} (scenario=${researchDesignScenario(options.researchFormat)})`);
    parts.push(`Depth: ${depthMeta.label}`);
    parts.push(`Visuals: ${options.researchVisuals ? 'Charts & matrices' : 'Text focused'}`);
    parts.push(`Citations: ${options.researchCitations ? 'Included' : 'Minimal'}`);
    if (options.webReferenceUrl.trim()) parts.push(`Reference URL: ${options.webReferenceUrl.trim()}`);
  } else if (mode.id === 'visualization') {
    const vizMeta = VIZ_TYPE_CHOICES.find(item => item.id === options.vizType) ?? VIZ_TYPE_CHOICES[0];
    parts.push('Mode: Visualization');
    parts.push(`Type: ${vizMeta.label} (scenario=${visualizationDesignScenario(options.vizType)})`);
    parts.push(`Engine: ${VIZ_ENGINE_LABELS[options.vizEngine]}`);
    parts.push(`Style: ${VIZ_STYLE_LABELS[options.vizStyle]}`);
    if (options.designTheme !== 'auto') parts.push(`Theme: ${HTML_DESIGN_THEME_LABELS[options.designTheme]}`);
    if (options.vizLiveData) parts.push('Data: Live data.json');
    if (options.webReferenceUrl.trim()) parts.push(`Reference URL: ${options.webReferenceUrl.trim()}`);
  } else if (mode.id === 'image') {
    parts.push('Mode: Image Artwork');
    appendMediaParamParts(
      'image',
      options.imageModelId,
      options.imageParams,
      preferredImageModelFilters(options.imageScene, Boolean(extra?.hasInputImage)),
    );
  } else if (mode.id === 'media') {
    if (options.mediaSubMode === 'motion') {
      parts.push('Mode: Motion graphics (Editable HyperFrames Code)');
      parts.push(`Format: ${options.motionAspect} · ${options.motionDuration} · ${options.motionFps}`);
      parts.push(`Style: ${MOTION_STYLE_LABELS[options.motionStyle]}`);
    } else {
      parts.push('Mode: AI Cinema Video (Video Model)');
      appendMediaParamParts('video', options.videoModelId, options.videoParams, preferredVideoModelFilter(Boolean(extra?.hasInputImage)));
    }
  } else if (mode.id === 'audio') {
    parts.push('Mode: Audio & Sound');
    parts.push(`Type: ${AUDIO_TYPE_LABELS[options.audioType]}`);
    appendMediaParamParts(
      'audio',
      options.audioModelId,
      options.audioParams,
      preferredAudioModelFilters(options.audioType),
      options.audioType,
    );
  } else if (mode.id === 'motion') {
    if (options.motionEngine === 'video-model') {
      parts.push('Mode: AI Cinema Video (Video Model)');
      appendMediaParamParts('video', options.videoModelId, options.videoParams, preferredVideoModelFilter(Boolean(extra?.hasInputImage)));
    } else {
      parts.push('Mode: Motion graphics (Editable HyperFrames Code)');
      parts.push(`Format: ${options.motionAspect} · ${options.motionDuration} · ${options.motionFps}`);
      parts.push(`Style: ${MOTION_STYLE_LABELS[options.motionStyle]}`);
    }
  } else if (mode.id === 'deck') {
    parts.push('Mode: Slides & Docs');
    parts.push(`Format: ${DECK_FORMAT_LABELS[options.deckFormat]}`);
    if (options.deckSlides !== 'auto') parts.push(`Length: ${options.deckSlides} slides`);
    parts.push(`Style: ${DECK_DENSITY_LABELS[options.deckDensity]}`);
  } else if (mode.id === 'website') {
    parts.push('Mode: Website & App');
    parts.push(`Target: ${WEB_TARGET_LABELS[options.webTarget]}`);
    if (options.webReferenceUrl.trim()) parts.push(`Reference URL: ${options.webReferenceUrl.trim()}`);
  } else if (mode.id === 'coding') {
    if (options.codingFocus === 'general') return '';
    return `[Coding: ${CODING_FOCUS_LABELS[options.codingFocus]}]`;
  } else if (mode.id === 'game') {
    parts.push('Mode: Game Studio');
    if (options.gameGenre) parts.push(`Genre: ${genreLabels[options.gameGenre]}`);
    if (options.gameStyle) parts.push(`Style: ${styleLabels[options.gameStyle]}`);
    if (options.gameSetting) parts.push(`Setting: ${settingLabels[options.gameSetting]}`);
    const layout = effectiveGameOrientation(options);
    if (layout) {
      parts.push(`Layout: ${layout === 'portrait' ? 'Portrait (9:16)' : 'Landscape (16:9)'}`);
    }
    parts.push('Players: Single player (UI default, non-binding)');
    const typeHint = gameTypeHint(options);
    if (typeHint) parts.push(typeHint);
    if (options.gameTemplate) parts.push(`Template: ${options.gameTemplate.title}`);
  } else {
    parts.push(`Mode: ${mode.label}`);
  }

  return `[${parts.join(' | ')}]`;
}

export function buildModeContextTags(
  mode: SuperAgentModeSpec,
  options: ModeComposerOptions,
  mediaModels: Model[],
  t: Translate,
  locale = 'en',
  extra?: MediaPromptExtra,
): SuperAgentContextTag[] {
  const selected = new Set(options.explicitOptionKeys);
  const source = (key: string): 'explicit' | 'default' => selected.has(key) ? 'explicit' : 'default';
  const useVideoModel = (mode.id === 'media' && options.mediaSubMode === 'video')
    || (mode.id === 'motion' && options.motionEngine === 'video-model');
  const videoEntry = mode.id === 'motion' || mode.id === 'media';
  const modeLabels: Partial<Record<SuperAgentCreationModeId, string>> = {
    game: 'Game', research: 'Research a topic', image: 'Image', audio: 'Audio',
  };
  const tags: SuperAgentContextTag[] = [{
    kind: 'mode', optionKey: 'mode', source: source('mode'),
    label: t(videoEntry ? (useVideoModel ? 'Video' : 'Motion') : modeLabels[mode.id] ?? mode.label),
    icon: videoEntry ? (useVideoModel ? 'clapperboard-line' : 'movie-line') : mode.icon,
    tone: mode.tone,
    ...(mode.id === 'design' && options.designFormat === 'html' ? { designScenario: options.designScenario } : {}),
  }];
  const add = (optionKey: string, label: string) => {
    if (label) tags.push({ kind: 'param', optionKey, label, source: source(optionKey) });
  };
  const addChoice = (key: keyof ModeComposerOptions, label: string) => {
    if (options[key] !== 'auto' || selected.has(key)) add(key, t(label));
  };
  const addReference = () => add('webReferenceUrl', options.webReferenceUrl.trim());
  const addMedia = (
    modality: 'image' | 'video' | 'audio',
    preferredFilter?: ModelFilter | readonly ModelFilter[],
  ) => {
    const modelKey = `${modality}ModelId` as const;
    const paramsKey = `${modality}Params` as const;
    const modelId = options[modelKey];
    const effective = resolveEffectiveMediaModel(mediaModels, extra?.routes, modality, modelId, preferredFilter, extra?.providers);
    if (modelId === 'auto' && selected.has(modelKey)) {
      add(modelKey, t('Auto'));
    } else {
      const label = modelId === 'auto' ? effective?.label : mediaModels.find(model => model.id === modelId)?.label ?? modelId;
      if (label) add(modelKey, label);
    }
    const submitted = resolveSubmittedMediaParameters(
      effective, options[paramsKey], modality, Boolean(extra?.hasInputImage), modality === 'audio' ? options.audioType : undefined,
    );
    if (submitted.schema.inputImageRatioLocked) add(`${paramsKey}.inputImageRatioLocked`, t('Follows first frame'));
    for (const entry of submitted.entries) {
      const key = `${paramsKey}.${entry.key}`;
      if (!entry.isOverride && entry.tier !== 'primary' && !selected.has(key)) continue;
      const value = ['Auto', 'On', 'Off', 'Custom'].includes(entry.displayValue) ? t(entry.displayValue) : entry.displayValue;
      const label = entry.standardKey === 'count' ? `${entry.value}×`
        : typeof entry.value === 'boolean' || entry.tier === 'advanced' ? `${t(entry.label)}: ${value}` : value;
      add(key, label);
    }
    return submitted.schema;
  };

  if (mode.id === 'game') {
    if (options.gameGenre) add('gameGenre', t(genreLabels[options.gameGenre]));
    if (options.gameStyle) add('gameStyle', t(styleLabels[options.gameStyle]));
    if (options.gameSetting) add('gameSetting', t(worldSettingLabels[options.gameSetting]));
    const layout = effectiveGameOrientation(options);
    if (layout) add('gameOrientation', layout === 'portrait' ? '9:16' : '16:9');
    if (canChoosePlayableAd(options)) add('gamePlayableAd', t(options.gamePlayableAd ? 'Ad-revenue game' : 'Viral game'));
    if (options.gameTemplate) {
      const title = localizedGameTitle(options.gameTemplate, locale);
      add('gameTemplate', `${t('Remix', undefined, 'game')} · ${title}`);
    }
  } else if (mode.id === 'design' && options.designFormat === 'html') {
    const scenario = findDesignScenario(options.designScenario);
    if (selected.has('designFormat')) add('designFormat', t('HTML Design'));
    if (scenario) add('designScenario', t(scenario.label));
    if (options.designScenario === 'deck' || options.designScenario === 'document') {
      if (options.designScenario === 'deck') {
        addChoice('deckSlides', options.deckSlides);
        add('deckSpeakerNotes', `${t('Speaker notes')}: ${t(options.deckSpeakerNotes ? 'Included' : 'Off')}`);
      } else {
        add('docPaper', t(DOC_PAPER_LABELS[options.docPaper]));
      }
      add('deckDensity', t(DECK_DENSITY_LABELS[options.deckDensity]));
    } else {
      if (options.designScenario === 'mobile-app' || hasDesignViewportPicker(options.designScenario)) {
        const viewport = options.designScenario === 'mobile-app' ? 'mobile' : options.designViewport;
        add('designViewport', t(DESIGN_VIEWPORT_LABELS[viewport]));
      }
      if (hasDesignMotion(options.designScenario)) {
        add('designMotion', t(HTML_DESIGN_MOTION_LABELS[options.designMotion]));
      } else if (options.designScenario === 'web-clone') {
        add('cloneFidelity', t(CLONE_FIDELITY_LABELS[options.cloneFidelity]));
      } else if (options.designScenario === 'live-artifact') {
        add('liveDataView', t(LIVE_DATA_VIEW_LABELS[options.liveDataView]));
      } else if (options.designScenario === 'webgl') {
        add('webglScene', t(WEBGL_SCENE_LABELS[options.webglScene]));
        add('webglInteraction', t(WEBGL_INTERACTION_LABELS[options.webglInteraction]));
      }
    }
    addChoice('designStyle', HTML_DESIGN_STYLE_LABELS[options.designStyle]);
    addChoice('designTheme', HTML_DESIGN_THEME_LABELS[options.designTheme]);
    if (options.designSystemId) {
      tags.push({
        kind: 'param',
        optionKey: 'designSystemId',
        label: options.designSystemName || options.designSystemId,
        designSystemId: options.designSystemId,
        source: source('designSystemId'),
      });
    }
    add('webReferenceUrl', designReferenceUrl(options));
  } else if (mode.id === 'design' || mode.id === 'image') {
    if (mode.id === 'design') add('designFormat', t('Image design'));
    const scene = IMAGE_SCENE_CHOICES.find(item => item.id === options.imageScene);
    if (scene) add('imageScene', t(scene.label));
    const schema = addMedia('image', preferredImageModelFilters(options.imageScene, Boolean(extra?.hasInputImage)));
    if (mode.id === 'design') {
      addChoice('imageStyle', IMAGE_STYLE_LABELS[options.imageStyle]);
      addChoice('imageLighting', IMAGE_LIGHTING_LABELS[options.imageLighting]);
      if (!schema.fields.some(field => field.standardKey === 'background' || field.key === 'background')) {
        addChoice('imageBackground', IMAGE_BACKGROUND_LABELS[options.imageBackground]);
      }
    }
  } else if (videoEntry) {
    add(mode.id === 'media' ? 'mediaSubMode' : 'motionEngine', t(useVideoModel ? 'AI Video' : 'Motion graphics'));
    if (useVideoModel) {
      addMedia('video', preferredVideoModelFilter(Boolean(extra?.hasInputImage)));
    } else {
      add('motionAspect', options.motionAspect);
      add('motionDuration', options.motionDuration);
      add('motionFps', options.motionFps);
      add('motionStyle', t(MOTION_STYLE_LABELS[options.motionStyle]));
    }
  } else if (mode.id === 'audio') {
    add('audioType', t(AUDIO_TYPE_LABELS[options.audioType]));
    addMedia('audio', preferredAudioModelFilters(options.audioType));
  } else if (mode.id === 'research') {
    const format = RESEARCH_FORMAT_CHOICES.find(item => item.id === options.researchFormat);
    const depth = RESEARCH_DEPTH_CHOICES.find(item => item.id === options.researchDepth);
    if (format) add('researchFormat', t(format.label));
    if (depth) add('researchDepth', t(depth.label));
    add('researchVisuals', t(options.researchVisuals ? 'Charts & matrices' : 'Text focused'));
    add('researchCitations', `${t('Citations')}: ${t(options.researchCitations ? 'Included' : 'Minimal')}`);
    addReference();
  } else if (mode.id === 'visualization') {
    const type = VIZ_TYPE_CHOICES.find(item => item.id === options.vizType);
    if (type) add('vizType', t(type.label));
    add('vizEngine', t(VIZ_ENGINE_LABELS[options.vizEngine]));
    add('vizStyle', t(VIZ_STYLE_LABELS[options.vizStyle]));
    add('vizLiveData', `${t('Live data.json')}: ${t(options.vizLiveData ? 'On' : 'Off')}`);
    addChoice('designTheme', HTML_DESIGN_THEME_LABELS[options.designTheme]);
    addReference();
  } else if (mode.id === 'deck') {
    add('deckFormat', t(DECK_FORMAT_LABELS[options.deckFormat]));
    addChoice('deckSlides', options.deckSlides);
    add('deckDensity', t(DECK_DENSITY_LABELS[options.deckDensity]));
  } else if (mode.id === 'website') {
    add('webTarget', t(WEB_TARGET_LABELS[options.webTarget]));
    addReference();
  } else if (mode.id === 'coding') {
    add('codingFocus', t(CODING_FOCUS_LABELS[options.codingFocus]));
    add('codingWorkdir', options.codingWorkdir.trim());
  }
  return tags;
}

