import type { Model, Modality } from '../../shared/gateway.ts';
import { modelCapabilities } from '../../shared/model-capabilities.ts';
import { videoReferenceLimits } from '../../shared/video-reference.ts';
import type { AuthContext } from '../contracts/auth.ts';
import { CloudError } from '../contracts/errors.ts';
import { modesByModality, quoteUnavailable } from '../services/media-quote.ts';
import { gatewayCallContextFromAuth, type PlatformModelGateway } from '../services/model-gateway.ts';
import { resolveGenerationModeAndModel, type ResolvedGenerationMode } from './media-job-response.ts';

export async function resolveGenerationCatalog(input: {
  gateway: PlatformModelGateway;
  auth: AuthContext;
  modality: Modality;
  requestedMode: ResolvedGenerationMode;
  modelId: string;
  resolvedRefs: readonly { role?: string; modality: string; mimeType?: string; sizeBytes?: number }[];
  parameters: Record<string, unknown>;
  hasVideoImageInputs: boolean;
  quoting: boolean;
}) {
  const { gateway, auth, modality, requestedMode, modelId, resolvedRefs, parameters, hasVideoImageInputs, quoting } = input;
  if (!modesByModality[modality].includes(requestedMode)) {
    throw new CloudError('INVALID_ARGUMENT', `For ${modality}, use mode ${modesByModality[modality].join(' or ')}.`, {
      status: 400, applied: false,
    });
  }
  let cachedCatalogModels: Model[] | null = null;
  const loadCatalogModels = async (propagateError = false): Promise<Model[]> => {
    if (cachedCatalogModels !== null) return cachedCatalogModels;
    try {
      cachedCatalogModels = await gateway.listMediaModels(gatewayCallContextFromAuth(auth));
    } catch (error) {
      if (quoting) throw quoteUnavailable(error);
      if (propagateError) throw error;
      cachedCatalogModels = [];
    }
    return cachedCatalogModels;
  };

  if (modality === 'video' && resolvedRefs.some(ref => ref.role || ref.modality === 'video')) {
    const frames = resolvedRefs[0].role === 'first_frame' &&
      (resolvedRefs.length === 1 || (resolvedRefs.length === 2 && resolvedRefs[1].role === 'last_frame'));
    if (!frames && !resolvedRefs.every(ref => ref.role === 'reference')) {
      throw new CloudError('INVALID_ARGUMENT', 'Use a first frame with an optional end frame, or reference media.', {
        status: 400, applied: false,
      });
    }
    if (parameters.images !== undefined || resolvedRefs.some(ref => ref.modality !== 'image' && (frames || ref.modality !== 'video'))) {
      throw new CloudError('INVALID_ARGUMENT', 'Use pinned reference media and omit parameters.images.', {
        status: 400, applied: false,
      });
    }
    const models = await loadCatalogModels(true);
    const model = models.find(m => m.modality === 'video' && m.modelId === modelId);
    const video = model && modelCapabilities(model).video;
    const clips = resolvedRefs.filter(ref => ref.modality === 'video');
    const limits = videoReferenceLimits(model);
    if (clips.length && (parameters.videos !== undefined || clips.length > limits.count || resolvedRefs.length > limits.total
      || clips.some(ref => !ref.mimeType || !limits.types.includes(ref.mimeType) || (ref.sizeBytes ?? 0) > limits.maxBytes))) {
      throw new CloudError('INVALID_ARGUMENT', 'Unsupported video reference format, size or count.', { status: 400, applied: false });
    }
    if (!video || resolvedRefs.length - clips.length > video.maxReferences || (frames && resolvedRefs.length === 2 && !video.lastFrame)) {
      throw new CloudError('INVALID_ARGUMENT', 'The selected video model does not support these image inputs.', {
        status: 400, applied: false,
      });
    }
  }

  if (modality === 'image' && resolvedRefs.some(ref => ref.modality !== 'image')) {
    throw new CloudError('INVALID_ARGUMENT', 'Image generation only accepts image references.', {
      status: 400,
      applied: false,
    });
  }

  const catalogModels = await loadCatalogModels();
  const matchedCatalogModel =
    catalogModels.find((m) => m.modelId === modelId && m.modality === modality && m.mode === requestedMode) ??
    catalogModels.find((m) => m.modelId === modelId && m.modality === modality);
  const { mode, modelForValidation } = resolveGenerationModeAndModel({
    modality,
    requestedMode,
    modelId,
    matchedCatalogModel,
    hasImageInputs: hasVideoImageInputs,
  });
  return { catalogModels, matchedCatalogModel, mode, modelForValidation };
}
