import { isModelRunnableOnProvider, type Model } from '../../../shared/gateway';
import { mediaEditorDestination, type StudioDestination } from './creativeStudios';
import { isOpenDesignProvider, providerRank, studioModelRank } from './imageMenuModels';
import { MODEL_HUB_MATCHERS, prefersModelHubText, type ModelHubId } from './modelHubMeta';
import { sceneExamples, type SceneExample } from './sceneShowcase';
import type { loadGateway } from './gatewayClient';
import { archivedSkillPoster } from './skillCatalog';
import sunset from './scene-art/komona-sunset.webp';
import character from './scene-art/pepper.webp';
import surrealPoster from './model-hubs/gpt-image-2-6/surreal-3d-poster.avif';

const poster = archivedSkillPoster('retro-print-poster');

const artCredit = 'David Revoy · CC BY 4.0';

type ModelStoryCase = { destination: StudioDestination; example: SceneExample };

export interface ModelStory {
  id: string;
  title: string;
  description: string;
  family: RegExp;
  modality: Model['modality'];
  cases: ModelStoryCase[];
  wideCase?: ModelStoryCase;
}

export const floatingCity: SceneExample = {
  title: 'Fly over a floating city',
  prompt: 'Open on a floating city at sunset. Track a flock of birds past the rooftops as the clouds drift below, in a hand-painted anime style.',
  poster: sunset, credit: artCredit, creditUrl: 'https://www.peppercarrot.com/en/wallpapers/index.html',
};

// Match versioned family names in the installation catalogue, including dated Cloud IDs.
export const seedanceStory: ModelStory = {
  id: 'seedance', modality: 'video', title: 'Seedance 2.5', family: MODEL_HUB_MATCHERS['seedance-2-5'].modelPattern,
  description: 'Create cinematic video.',
  cases: [
    { destination: mediaEditorDestination('text-to-video'), example: floatingCity },
    { destination: mediaEditorDestination('text-to-video'), example: sceneExamples['text-to-video'][0] },
    { destination: mediaEditorDestination('image-to-video'), example: sceneExamples['image-to-video'][0] },
  ],
  wideCase: {
    destination: mediaEditorDestination('video-multi-shot'),
    example: sceneExamples['video-multi-shot'][0],
  },
};

export const gptImageStory: ModelStory = {
  id: 'gpt-image', modality: 'image', title: 'GPT Image 2.6', family: MODEL_HUB_MATCHERS['gpt-image-2-6'].modelPattern,
  description: 'Create and edit images.',
  cases: [
    { destination: mediaEditorDestination('text-to-image'), example: { title: 'Paint an anime character', prompt: 'Paint a young witch in an oversized hat, lit from below by a shower of sparks. Use a dark teal background and keep the silhouette clear.', poster: character, posterPosition: '50% 32%', credit: artCredit, creditUrl: 'https://www.peppercarrot.com/en/viewer/artworks-src__2021-10-10_Pepper_by-David-Revoy.html' } },
    { destination: mediaEditorDestination('text-to-image'), example: { title: 'Two-ink retro print poster', prompt: 'Design a gig poster in two inks on rough paper. Set the band name in tall condensed type above a halftone illustration.', poster } },
    { destination: mediaEditorDestination('image-edit'), example: sceneExamples['image-edit'][0] },
  ],
  wideCase: {
    destination: mediaEditorDestination('text-to-image'),
    example: {
      title: 'Surreal 3D Art Direction',
      prompt: 'Surreal minimalist 3D art direction key visual with sculptural glossy forms, dramatic studio rim light, rich atmospheric contrast, museum exhibition poster composition.',
      poster: surrealPoster,
    },
  },
};

export const modelStories = [seedanceStory, gptImageStory];

export function matchesStory(story: ModelStory, model: Model) {
  return model.modality === story.modality
    && (story.family.test(model.id) || story.family.test(model.modelId) || story.family.test(model.label));
}

const storyHubIds: Record<string, ModelHubId> = {
  seedance: 'seedance-2-5',
  'gpt-image': 'gpt-image-2-6',
};

export function storyModels(story: ModelStory, catalog: Awaited<ReturnType<typeof loadGateway>> | undefined) {
  if (!catalog) return [];
  const hubId = storyHubIds[story.id];
  const providers = catalog.status.providers;
  return catalog.models.filter(model => matchesStory(story, model))
    .sort((a, b) =>
      (hubId ? Number(prefersModelHubText(hubId, [b.id, b.modelId, b.label])) - Number(prefersModelHubText(hubId, [a.id, a.modelId, a.label])) : 0)
      || Number(isModelRunnableOnProvider(b, providers)) - Number(isModelRunnableOnProvider(a, providers))
      || Number(isOpenDesignProvider(b.provider)) - Number(isOpenDesignProvider(a.provider))
      || providerRank(a.provider) - providerRank(b.provider)
      || studioModelRank(a) - studioModelRank(b),
    );
}
