import seedanceHeroPoster from './model-hubs/seedance-2-5/hero.webp?no-inline';
import gptImageHeroPoster from './model-hubs/gpt-image-2-6/hero.webp?no-inline';
import nanoBanana3HeroPoster from './model-hubs/nano-banana-3/hero.webp?no-inline';
import happywanHeroPoster from './model-hubs/happywan/hero.jpg?no-inline';
import seedance26HeroPoster from './model-hubs/seedance-2-6/hero.webp?no-inline';
import castleValleyPoster from './game/community/omw-castle-valley.webp';
import { gemini4Spotlight } from './gemini4Spotlight';
import type { ModelHubRouteId } from './modelHubRoutes';

export interface ModelHubCardMeta {
  readonly id: ModelHubRouteId;
  /** Identifies the layout for game collections, masonry galleries, and the dedicated Nano Banana 3 hub. */
  readonly kind?: 'game' | 'showcase' | 'nano-banana-3';
  readonly title: string;
  /** Full name of the newest release, shown on the Explore banner. */
  readonly latestModel: string;
  readonly vendor: string;
  readonly poster: string;
}

/**
 * Lightweight card metadata for the Explore featured model strip.
 * Kept separate from `modelHubs.ts` so `/explore` never downloads or evaluates
 * full showcase prompt catalogs until a visitor opens a `/model-hub/:id` page.
 */
export const modelHubCards: readonly ModelHubCardMeta[] = [
  {
    id: 'seedance-2-6',
    kind: 'showcase',
    title: 'Seedance 2.6',
    latestModel: 'Seedance 2.6',
    vendor: 'ByteDance',
    poster: seedance26HeroPoster,
  },
  {
    id: 'nano-banana-3',
    kind: 'nano-banana-3',
    title: 'Nano Banana 3',
    latestModel: 'Nano Banana 3',
    vendor: 'Google DeepMind',
    poster: nanoBanana3HeroPoster,
  },
  {
    id: 'happywan',
    kind: 'showcase',
    title: 'HappyWan',
    latestModel: 'HappyWan',
    vendor: 'Alibaba',
    poster: happywanHeroPoster,
  },
  {
    id: 'seedance-2-5',
    kind: 'showcase',
    title: 'Seedance 2.5',
    latestModel: 'Seedance 2.5',
    vendor: 'ByteDance',
    poster: seedanceHeroPoster,
  },
  {
    id: 'gpt-image-2-6',
    kind: 'showcase',
    title: 'GPT Image 2.0',
    latestModel: 'GPT Image 2.0',
    vendor: 'OpenAI',
    poster: gptImageHeroPoster,
  },
  {
    id: 'fable-5-2',
    kind: 'game',
    title: 'Claude Fable 5.2',
    latestModel: 'Claude Fable 5.2',
    vendor: 'Anthropic',
    poster: castleValleyPoster,
  },
  {
    id: gemini4Spotlight.id as ModelHubRouteId,
    title: gemini4Spotlight.title,
    latestModel: gemini4Spotlight.latestModel,
    vendor: gemini4Spotlight.vendor,
    poster: gemini4Spotlight.poster,
  },
];

export const modelHubCardById = Object.fromEntries(
  modelHubCards.map(card => [card.id, card]),
) as Record<ModelHubRouteId, ModelHubCardMeta>;
