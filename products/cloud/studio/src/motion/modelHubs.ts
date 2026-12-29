import { gemini4Spotlight } from './gemini4Spotlight';
import { gemini4Videos, type HubVideo } from './gemini4Videos';
import { findMediaStudio } from '../../../shared/studio-catalog';
import { studioDestination, type StudioDestination } from './creativeStudios';
import { modelHubCardById } from './modelHubCards';
import { buildGptImageShowcaseCases, buildSeedanceShowcaseCases } from './model-hubs/curatedCases';
import { buildHappywanShowcaseCases } from './model-hubs/happywanCases';
import { buildSeedance26ShowcaseCases } from './model-hubs/seedance26Cases';
import { MODEL_HUB_LATEST_MODELS, MODEL_HUB_MATCHERS } from './modelHubMeta';
import { FABLE_5_2_HUB_ID } from './model-hubs/fableCollection';

export interface HubShowcaseCase {
  id: string;
  title: string;
  tag: string;
  poster: string;
  /** Optional preview video URL; plays strictly on hover/focus in the showcase grid and inside the lightbox. */
  video?: string;
  /** Optional higher-resolution video URL preferred in the full lightbox player, falling back to `video`. */
  videoHd?: string;
  /** Optional community author credit (shown only for attributed creator posts). */
  author?: string;
  /** Optional original post URL paired with `author`. */
  sourceUrl?: string;
  /** Natural width/height ratio used for staggered masonry layout (e.g. 9/16, 4/3, 16/9, 1). */
  aspectRatio: number;
  /** Optional clip duration in seconds for video templates (shown in lightbox metadata chip). */
  durationSec?: number;
  prompt: string;
  destination: StudioDestination;
}

/**
 * Model hubs are editorial landing pages for a model family. Facts come from the
 * vendor's own announcement; availability is always read from the live gateway
 * catalog, so a hub never claims a model is usable before a provider serves it.
 */
export interface ModelHub {
  id: string;
  /** Optional hub surface kind; `'game'` renders the playable game collection & remix showcase, `'showcase'` renders the masonry template gallery, `'nano-banana-3'` renders the dedicated Nano Banana 3 showcase. */
  kind?: 'game' | 'showcase' | 'nano-banana-3';
  title: string;
  /** Full name of the model people can use today, shown wherever access is explained. */
  modelName: string;
  /** Full name of the newest release, shown on the Explore banner. */
  latestModel: string;
  vendor: string;
  eyebrow: string;

  summary: string;

  poster: string;
  /** Matches gateway model ids or model ids served for this family. */
  modelPattern: RegExp;
  /** Matches companion media models from the same vendor already in the catalog. */
  companionPattern: RegExp;
  provider: string;
  /** Optional primary Studio destination when launching directly from the hub hero. */
  primaryDestination?: StudioDestination;
  primaryCta?: string;
  /** Concise capability highlights rendered as chips on game model hubs. */
  highlights?: readonly string[];

  /** Optional Black Friday promo note / bundled models highlighted in the hero. */
  promoModels?: string[];
  promoBadge?: string;

  /** Curated 1-click remixable showcase cases for this model hub. */
  cases?: HubShowcaseCase[];
  casesHeading?: string;

  /** Community videos made with this family; media stays on the original posts. */
  videos: HubVideo[];
}

const cinema = findMediaStudio('cinema')!;
const design = findMediaStudio('design')!;
const cinemaTextToVideo = studioDestination(cinema, 'text-to-video');
const designTextToImage = studioDestination(design, 'text-to-image');

export const modelHubs: ModelHub[] = [
  {
    ...modelHubCardById['seedance-2-6'],
    modelName: 'Seedance 2.6',
    latestModel: MODEL_HUB_LATEST_MODELS['seedance-2-6'],
    eyebrow: 'Template Collection',
    summary: 'Choose a template and remix its prompt with Seedance 2.6.',
    provider: 'opendesign',
    modelPattern: MODEL_HUB_MATCHERS['seedance-2-6'].modelPattern,
    companionPattern: /seedance|seedream|kling|veo|wan/i,
    primaryDestination: cinemaTextToVideo,
    primaryCta: 'Start Creating',
    casesHeading: '1-Click Cinema Templates',
    cases: buildSeedance26ShowcaseCases(cinemaTextToVideo),
    videos: [],
  },
  {
    ...modelHubCardById['nano-banana-3'],
    modelName: 'Nano Banana 3',
    latestModel: MODEL_HUB_LATEST_MODELS['nano-banana-3'],
    eyebrow: 'Shared Open Design Wallet',

    summary: 'Up to 8K photorealistic image generation, layered editing & up to 14 reference images.',

    provider: 'opendesign',
    modelPattern: MODEL_HUB_MATCHERS['nano-banana-3'].modelPattern,
    companionPattern: /nano-banana|gpt[\s._/-]*image|seedream|imagen|flux/i,
    primaryDestination: designTextToImage,
    primaryCta: 'Create Image',
    promoBadge: 'Shared Open Design Wallet',

    videos: [],
  },
  {
    ...modelHubCardById['happywan'],
    modelName: 'HappyWan',
    latestModel: MODEL_HUB_LATEST_MODELS['happywan'],
    eyebrow: 'New model',

    summary: 'Expressive AI video generation with natural motion, cinematic lighting & reference-driven control.',

    provider: 'opendesign',
    modelPattern: MODEL_HUB_MATCHERS['happywan'].modelPattern,
    companionPattern: /wan|seedance|magi|kling|veo/i,
    primaryDestination: cinemaTextToVideo,
    primaryCta: 'Start Creating',

    promoBadge: 'Up to 60% Off',

    casesHeading: '1-Click Cinema Templates',

    cases: buildHappywanShowcaseCases(cinemaTextToVideo),
    videos: [],
  },
  {
    ...modelHubCardById['seedance-2-5'],
    modelName: 'Seedance 2.5',
    latestModel: MODEL_HUB_LATEST_MODELS['seedance-2-5'],
    eyebrow: 'Template Collection',

    summary: 'Multi-shot cinema video generation · Unlock with Plus or above.',

    provider: 'opendesign',
    modelPattern: MODEL_HUB_MATCHERS['seedance-2-5'].modelPattern,
    companionPattern: /seedream|kling|veo|wan/i,
    primaryDestination: cinemaTextToVideo,
    primaryCta: 'Start Creating',

    promoBadge: 'Up to 60% Off',

    casesHeading: '1-Click Cinema Templates',

    cases: buildSeedanceShowcaseCases(cinemaTextToVideo),
    videos: [],
  },
  {
    ...modelHubCardById['gpt-image-2-6'],
    modelName: 'GPT Image 2.6',
    latestModel: MODEL_HUB_LATEST_MODELS['gpt-image-2-6'],
    eyebrow: 'Template Collection',

    summary: '35 curated image recipes · 1-click remix',

    provider: 'opendesign',
    modelPattern: MODEL_HUB_MATCHERS['gpt-image-2-6'].modelPattern,
    companionPattern: /seedream|nano-banana|flux|imagen/i,
    primaryDestination: designTextToImage,
    primaryCta: 'Create Image',

    promoModels: ['GPT Image 2.6', 'Nano Banana 3', 'Seedream 5.5'],
    promoBadge: 'Up to 60% Off',

    casesHeading: 'Featured Image Recipes',

    cases: buildGptImageShowcaseCases(designTextToImage),
    videos: [],
  },
  {
    ...modelHubCardById[FABLE_5_2_HUB_ID],
    modelName: 'Claude Fable 5.2',
    eyebrow: 'New model',

    summary: 'Turn one prompt into a playable 3D or web game. Try real games built with Fable 5.2 below, or start making your own.',

    provider: 'opendesign',
    modelPattern: /fable[\s._/-]*5[.\s_-]2(?!\d|\.\d)/i,
    companionPattern: /claude|sonnet|opus/i,
    primaryCta: 'Build with Fable 5.2',
    highlights: [
      'One-prompt 3D & web games',
      'Play right in your browser',
      'One-click remix any game',
    ],
    videos: [],
  },
  {
    ...gemini4Spotlight,
    companionPattern: /google\/|nano-banana|veo|imagen/i,
    videos: gemini4Videos,
  },
];

export const findModelHub = (id: string | null | undefined) => modelHubs.find(hub => hub.id === id) ?? null;
