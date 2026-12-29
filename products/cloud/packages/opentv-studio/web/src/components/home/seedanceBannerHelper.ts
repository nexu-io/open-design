import type { AspectRatio, CanvasNodeData, ModelDescriptor } from '../../../../../../packages/opentv-shared/types.ts';
import {
  isModelAvailable,
  modelMatchesMediaMode,
  reconcileNodeParamsForModel,
} from '../../../../../../packages/opentv-shared/model-capabilities.ts';

export const SEEDANCE_BANNER_CASE_ID = 'seedance-2-6-banner';

export interface SeedanceBannerMedia {
  readonly videoUrl: string;
  readonly posterUrl: string;
}

/**
 * Single high-tension 16:9 looping Seedance 2.5 preview clip streamed over HTTPS
 * (no repository video bloat). Labeled in the banner UI as a Seedance 2.5 sample
 * until an official Seedance 2.6 showcase clip replaces it.
 */
export const SEEDANCE_BANNER_MEDIA: SeedanceBannerMedia = {
  posterUrl:
    'https://cdn.higgsfield.ai/user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261011_012825_b782232a-dedf-4548-8e83-e6700478ca17_thumbnail.webp',
  videoUrl:
    'https://d8j0ntlcm91z4.cloudfront.net/user_3JFqEqbrpqYoeiEdPRoTRUXa4sN/hf_20261011_012825_b782232a-dedf-4548-8e83-e6700478ca17.mp4',
};

const SEEDANCE_2_6_RE = /seedance[\s._/-]*v?2[.\s_-]6(?!\d|\.\d)/i;
const SEEDANCE_2_5_RE = /seedance[\s._/-]*v?2[.\s_-]5(?!\d|\.\d)/i;
const SEEDANCE_ANY_RE = /seedance/i;
const FLASH_RE = /flash/i;

export type SeedanceMatchTier = 'exact-2-6' | 'fallback-seedance' | 'none';

export interface SeedanceBannerModelMatch {
  readonly model: ModelDescriptor | undefined;
  readonly tier: SeedanceMatchTier;
}

function modelSearchText(model: ModelDescriptor): string {
  return [model.id, model.name, model.displayName, ...(model.aliases ?? [])].join(' ');
}

function seedanceRank(model: ModelDescriptor): number {
  const text = modelSearchText(model);
  const isFlash = FLASH_RE.test(text);
  if (SEEDANCE_2_6_RE.test(text)) return isFlash ? 1 : 0;
  if (SEEDANCE_2_5_RE.test(text)) return isFlash ? 3 : 2;
  if (SEEDANCE_ANY_RE.test(text)) return isFlash ? 5 : 4;
  return -1;
}

/**
 * Selects the best available Seedance video model from the live catalog:
 * Seedance 2.6 Flagship -> 2.6 Flash -> 2.5 Flagship -> 2.5 Flash -> any Seedance.
 * Prefers models explicitly advertising text-to-video, falling back to any available
 * Seedance video model before returning none so the banner never silently drops to H3.
 */
export function resolveSeedanceBannerModel(
  models: readonly ModelDescriptor[],
): SeedanceBannerModelMatch {
  const rankCandidates = (requireT2V: boolean) =>
    models
      .map((model, index) => ({
        model,
        index,
        rank:
          isModelAvailable(model) &&
          model.modality === 'video' &&
          (!requireT2V || modelMatchesMediaMode(model, 'video', 'text-to-video'))
            ? seedanceRank(model)
            : -1,
      }))
      .filter((entry) => entry.rank >= 0);

  const t2vCandidates = rankCandidates(true);
  const candidates = t2vCandidates.length > 0 ? t2vCandidates : rankCandidates(false);

  if (candidates.length === 0) {
    return { model: undefined, tier: 'none' };
  }

  candidates.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const aOd = a.model.providerKind === 'opendesign-account' ? 0 : 1;
    const bOd = b.model.providerKind === 'opendesign-account' ? 0 : 1;
    if (aOd !== bOd) return aOd - bOd;
    return a.index - b.index;
  });

  const winner = candidates[0];
  return {
    model: winner.model,
    tier: winner.rank <= 1 ? 'exact-2-6' : 'fallback-seedance',
  };
}

/**
 * True when the resolved banner model fell back to a Seedance 2.5 variant
 * (matching both dotted `2.5` and hyphenated cloud IDs like `doubao-seedance-2-5-flash-261115`).
 */
export function isSeedance25FallbackModel(match: SeedanceBannerModelMatch): boolean {
  if (match.tier !== 'fallback-seedance' || !match.model) return false;
  return SEEDANCE_2_5_RE.test(modelSearchText(match.model));
}

export function buildSeedanceBannerNodeData(input: {
  readonly label: string;
  readonly prompt: string;
  readonly aspectRatio?: AspectRatio;
  readonly model?: ModelDescriptor;
}): Partial<CanvasNodeData> {
  const aspectRatio: AspectRatio = input.aspectRatio ?? '16:9';
  if (!input.model) {
    // Preserve banner aspect ratio and HD resolution even when no Seedance model is matched.
    return {
      label: input.label,
      mode: 'text-to-video',
      aspectRatio,
      resolution: '1080p',
      durationSec: 5,
      prompt: input.prompt,
    };
  }
  const preferredMode =
    !input.model.supportedModes?.length || modelMatchesMediaMode(input.model, 'video', 'text-to-video')
      ? 'text-to-video'
      : input.model.supportedModes[0];
  const withModel: Partial<CanvasNodeData> = {
    label: input.label,
    mode: preferredMode,
    aspectRatio,
    resolution: '1080p',
    durationSec: 5,
    generateAudio: true,
    prompt: input.prompt,
    model: input.model.id,
    providerId: input.model.providerId,
  };
  return {
    ...withModel,
    ...reconcileNodeParamsForModel('video', withModel, input.model),
    prompt: input.prompt,
    label: input.label,
  };
}
