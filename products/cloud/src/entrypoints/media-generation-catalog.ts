import type { Model, Modality } from '../../shared/gateway.ts';
import { modelCapabilities } from '../../shared/model-capabilities.ts';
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
  resolvedRefs: readonly { role?: string; modality: string }[];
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

  if (modality === 'video' && resolvedRefs.some(ref => ref.role)) {
    const frames = resolvedRefs[0].role === 'first_frame' &&
      (resolvedRefs.length === 1 || (resolvedRefs.length === 2 && resolvedRefs[1].role === 'last_frame'));
    if (!frames && !resolvedRefs.every(ref => ref.role === 'reference')) {
      throw new CloudError('INVALID_ARGUMENT', 'Use a first frame with an optional end frame, or reference images only.', {
        status: 400, applied: false,
      });
    }
    if (parameters.images !== undefined || resolvedRefs.some(ref => ref.modality !== 'image')) {
      throw new CloudError('INVALID_ARGUMENT', 'Use pinned images only and omit parameters.images.', {
        status: 400, applied: false,
      });
    }
    const models = await loadCatalogModels(true);
    const model = models.find(m => m.modality === 'video' && m.modelId === modelId);
    const video = model && modelCapabilities(model).video;
    if (!video || resolvedRefs.length > video.maxReferences || (frames && resolvedRefs.length === 2 && !video.lastFrame)) {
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
