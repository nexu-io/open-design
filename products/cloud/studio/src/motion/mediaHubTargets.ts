import { isModelRunnableOnProvider, type Modality, type Model, type ProviderState } from '../../../shared/gateway';

export type MediaShowcaseModality = Extract<Modality, 'image' | 'video'>;
export type MediaShowcaseHubId = 'nano-banana-3' | 'gpt-image-2-6' | 'happywan' | 'seedance-2-5' | 'gemini-4' | 'seedance-2-6';

export interface MediaShowcaseHubTarget {
  readonly id: MediaShowcaseHubId;
  readonly label: string;
  readonly modality: MediaShowcaseModality;
  readonly sceneId: 'text-to-image' | 'text-to-video';
  readonly primaryModelPattern: RegExp;
  readonly fallbackModelPattern?: RegExp;
}

/**
 * Lightweight routing and catalog-matching descriptors for Explore's image and video
 * model banners. Kept separate from `modelHubs.ts` so the shell router does not pull
 * showcase artwork metadata into initial bundles.
 */
export const MEDIA_SHOWCASE_HUB_TARGETS: readonly MediaShowcaseHubTarget[] = [
  {
    id: 'nano-banana-3',
    label: 'Nano Banana 3',
    modality: 'image',
    sceneId: 'text-to-image',
    primaryModelPattern: /nano[\s._/-]*banana[\s._/-]*3(?!\d|\.\d)/i,
    fallbackModelPattern: /nano[\s._/-]*banana/i,
  },
  {
    id: 'gpt-image-2-6',
    label: 'GPT Image 2.0',
    modality: 'image',
    sceneId: 'text-to-image',
    primaryModelPattern: /gpt[\s._/-]*image[\s._/-]*v?2[.\s_-][06](?!\d|\.\d)/i,
    fallbackModelPattern: /gpt[\s._/-]*image/i,
  },
  {
    id: 'happywan',
    label: 'HappyWan',
    modality: 'video',
    sceneId: 'text-to-video',
    primaryModelPattern: /happy[\s._/-]*wan/i,
    fallbackModelPattern: /(?:^|[\s:/._-])wan(?:[\s._/-]*v?\d|\b)/i,
  },
  {
    id: 'seedance-2-5',
    label: 'Seedance 2.5',
    modality: 'video',
    sceneId: 'text-to-video',
    primaryModelPattern: /seedance[\s._/-]*v?2[.\s_-]5(?!\d|\.\d)/i,
    fallbackModelPattern: /seedance/i,
  },
  {
    id: 'gemini-4',
    label: 'Gemini 4 Neon',
    modality: 'video',
    sceneId: 'text-to-video',
    primaryModelPattern: /gemini[\s._/-]*4/i,
  },
  {
    id: 'seedance-2-6',
    label: 'Seedance 2.6',
    modality: 'video',
    sceneId: 'text-to-video',
    primaryModelPattern: /seedance[\s._/-]*v?2[.\s_-]6(?!\d|\.\d)/i,
  },
];

const targetById = new Map<string, MediaShowcaseHubTarget>(
  MEDIA_SHOWCASE_HUB_TARGETS.map(target => [target.id, target]),
);

export function findMediaShowcaseHubTarget(id: string | null | undefined): MediaShowcaseHubTarget | undefined {
  return id ? targetById.get(id) : undefined;
}

export function isMediaShowcaseHubId(id: string | null | undefined): id is MediaShowcaseHubId {
  return Boolean(id && targetById.has(id));
}

export function mediaShowcaseHubsForModality(modality: MediaShowcaseModality): readonly MediaShowcaseHubTarget[] {
  return MEDIA_SHOWCASE_HUB_TARGETS.filter(target => target.modality === modality);
}

function modelMatchesPattern(model: Pick<Model, 'id' | 'modelId' | 'label'>, pattern: RegExp): boolean {
  return pattern.test(model.id) || pattern.test(model.modelId) || pattern.test(model.label);
}

function pickBestCandidate(
  models: readonly Model[],
  providers: readonly ProviderState[],
  pattern: RegExp,
  modality: MediaShowcaseModality,
): Model | undefined {
  const candidates = models.filter(model => model.modality === modality && modelMatchesPattern(model, pattern));
  if (!candidates.length) return undefined;
  return candidates
    .map((model, index) => ({
      model,
      index,
      runnable: Number(isModelRunnableOnProvider(model, providers)),
      openDesign: Number(model.provider === 'account' || model.provider === 'opendesign'),
    }))
    .sort((a, b) => b.runnable - a.runnable || b.openDesign - a.openDesign || a.index - b.index)[0]
    ?.model;
}

/**
 * Resolves the active Studio composer model corresponding to a showcase hub.
 * Prefers primary matches in the compatible Studio list (runnable first, then
 * OpenDesign routes), falling back to the broader model family and optional catalog
 * fallbacks so offline or third-party setups still pin the right family.
 */
export function resolveStudioModelForHub(
  hubId: MediaShowcaseHubId,
  compatibleModels: readonly Model[],
  providers: readonly ProviderState[],
  fallbackCatalogModels: readonly Model[] = [],
): Model | undefined {
  const target = findMediaShowcaseHubTarget(hubId);
  if (!target) return undefined;
  const searchPools = fallbackCatalogModels.length
    ? [compatibleModels, fallbackCatalogModels]
    : [compatibleModels];
  for (const pool of searchPools) {
    const exact = pickBestCandidate(pool, providers, target.primaryModelPattern, target.modality);
    if (exact) return exact;
    if (target.fallbackModelPattern) {
      const familyMatch = pickBestCandidate(pool, providers, target.fallbackModelPattern, target.modality);
      if (familyMatch) return familyMatch;
    }
  }
  return undefined;
}
