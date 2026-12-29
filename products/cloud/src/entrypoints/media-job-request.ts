import { createHash } from 'node:crypto';
import type { MediaJobSubmissionContext } from '../routes/models.ts';
import type { AssetLibraryService } from '../services/asset-library-service.ts';
import type { GatewaySubmitInput } from '../services/model-gateway.ts';

export function splitCloudModelIdentity(rawModel: string): { modelProvider: string; modelId: string } {
  const trimmed = rawModel.trim();
  const colonIndex = trimmed.indexOf(':');
  if (colonIndex > 0 && colonIndex < trimmed.length - 1) {
    return {
      modelProvider: trimmed.slice(0, colonIndex).trim().toLowerCase(),
      modelId: trimmed.slice(colonIndex + 1).trim(),
    };
  }
  return {
    modelProvider: 'opendesign',
    modelId: trimmed,
  };
}

type MediaRequest = Pick<GatewaySubmitInput, 'modality' | 'mode' | 'modelId' | 'prompt' | 'parameters'> & {
  projectId: string | null;
  resolvedRefs: Awaited<ReturnType<AssetLibraryService['resolveReferences']>>;
};

export function mediaGenerationIdentity(input: MediaRequest, grantOnly: boolean, context?: MediaJobSubmissionContext) {
  const { modality, mode, modelId, prompt, parameters, projectId, resolvedRefs } = input;
  const videoPolicy = modality === 'video' && context?.preserveVideoParameters === true
    ? { preserveVideoParameters: true as const }
    : {};
  // Persisted jobs compare this ordered representation when a caller replays a request ID.
  const requestHash = createHash('sha256').update(JSON.stringify({
    ...(grantOnly ? { requireSignupGrant: true } : {}),
    ...videoPolicy,
    modality,
    mode,
    modelId,
    prompt,
    parameters,
    projectId,
    resolvedRefs,
  })).digest('hex');
  return { requestHash, videoPolicy };
}
