import { buildGptImageShowcaseCases, buildSeedanceShowcaseCases } from '../motion/model-hubs/curatedCases';
import { HAPPYWAN_TEMPLATE_ENTRIES } from '../motion/model-hubs/happywanCases';
import nanoCatalog from '../motion/model-hubs/nano-banana-3/catalog.json';
import { buildSeedance26ShowcaseCases } from '../motion/model-hubs/seedance26Cases';
import { MODEL_HUB_LATEST_MODELS, type ModelHubId } from '../motion/modelHubMeta';
import { mediaEditorDestination } from '../motion/studioDestinations';
import {
  DEFAULT_HOME_SPOTLIGHT_COUNT,
  getHomeRotationSlot,
  selectHomeSpotlightImages,
  selectHomeSpotlightVideos,
  type SpotlightImageCandidate,
  type SpotlightVideoCandidate,
} from './homeRecommendedRotation';
import type { buildImageCardsByCategory } from './ModeResourceShowcase';

declare const __MODEL_HUB_COMPACT_VIDEO_KEYS__: readonly string[];
const COMPACT_HOVER_VIDEO_KEYS = new Set<string>(__MODEL_HUB_COMPACT_VIDEO_KEYS__);

function compactHoverPreviewUrl(id: string, videoUrl?: string): string | undefined {
  if (!videoUrl) return undefined;
  return COMPACT_HOVER_VIDEO_KEYS.has(`hub-${id}.mp4`) ? videoUrl : undefined;
}

export type HomeCommunityMediaTemplate = ReturnType<typeof buildImageCardsByCategory>[number] & {
  previewVideo?: string;
  community?: { hubId: ModelHubId; aspectRatio: number; video?: string; durationSec?: number };
};

export interface HomeCommunitySpotlightBundle {
  images: HomeCommunityMediaTemplate[];
  videos: HomeCommunityMediaTemplate[];
}

type RankedImageEntry = SpotlightImageCandidate & {
  template: HomeCommunityMediaTemplate;
};

type RankedVideoEntry = SpotlightVideoCandidate & {
  template: HomeCommunityMediaTemplate;
};

type RawVideoSourceItem = {
  id: string;
  title: string;
  tag?: string;
  poster: string;
  video?: string;
  aspectRatio: number;
  durationSec?: number;
  prompt: string;
};

function toRankedVideoEntries(
  items: readonly RawVideoSourceItem[],
  hubId: 'seedance-2-6' | 'happywan' | 'seedance-2-5',
  allowCompactHover: boolean,
): RankedVideoEntry[] {
  const modelLabel = MODEL_HUB_LATEST_MODELS[hubId];
  return items.map(item => ({
    id: item.id,
    aspectRatio: item.aspectRatio,
    poster: item.poster,
    video: item.video,
    category: item.tag,
    template: {
      id: item.id,
      title: item.title,
      poster: item.poster,
      ...(allowCompactHover ? { previewVideo: compactHoverPreviewUrl(item.id, item.video) } : {}),
      prompt: item.prompt,
      subtitle: [modelLabel],
      community: {
        hubId,
        aspectRatio: item.aspectRatio,
        video: item.video,
        durationSec: item.durationSec,
      },
    },
  }));
}

/**
 * Build the Create home Recommended Image & Video shelves dynamically from the ranked
 * ModelHub catalogs. Loaded via dynamic `import()` from `HomeTemplateGallery` so cold `/`
 * never statically bundles heavy ModelHub showcase data.
 */
export function buildHomeCommunitySpotlights(
  isZh: boolean,
  rotationSlot = getHomeRotationSlot(),
  count = DEFAULT_HOME_SPOTLIGHT_COUNT,
): HomeCommunitySpotlightBundle {
  const imageDest = mediaEditorDestination('text-to-image');
  const videoDest = mediaEditorDestination('text-to-video');

  const gptEntries: RankedImageEntry[] = buildGptImageShowcaseCases(imageDest).map(item => ({
    id: item.id,
    aspectRatio: item.aspectRatio,
    category: item.tag,
    template: {
      id: item.id,
      title: item.title,
      poster: item.poster,
      prompt: item.prompt,
      subtitle: [MODEL_HUB_LATEST_MODELS['gpt-image-2-6']],
      community: { hubId: 'gpt-image-2-6', aspectRatio: item.aspectRatio },
    },
  }));

  const nanoEntries: RankedImageEntry[] = nanoCatalog.aestheticTemplates.map(item => ({
    id: item.id,
    aspectRatio: item.aspectRatio,
    category: item.category,
    template: {
      id: item.id,
      title: isZh ? item.titleZh : item.titleEn,
      poster: item.imageUrl,
      prompt: item.prompt,
      subtitle: [MODEL_HUB_LATEST_MODELS['nano-banana-3']],
      community: { hubId: 'nano-banana-3', aspectRatio: item.aspectRatio },
    },
  }));

  const images = selectHomeSpotlightImages(gptEntries, nanoEntries, { count, rotationSlot })
    .map(entry => entry.template);

  const videos = selectHomeSpotlightVideos(
    {
      'seedance-2-6': toRankedVideoEntries(buildSeedance26ShowcaseCases(videoDest), 'seedance-2-6', true),
      happywan: toRankedVideoEntries(HAPPYWAN_TEMPLATE_ENTRIES, 'happywan', false),
      'seedance-2-5': toRankedVideoEntries(buildSeedanceShowcaseCases(videoDest), 'seedance-2-5', true),
    },
    { count, rotationSlot },
  ).map(entry => entry.template);

  return { images, videos };
}
