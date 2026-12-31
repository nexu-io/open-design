import { assertAmrMusicPromptLength } from '../../shared/amr-media-contract.ts';
import type { Model } from '../../shared/gateway.ts';
import { resolveGenerationParameters, validateGenerationOptions } from '../../shared/generation-options.ts';
import { buildAmrVideoSubmitPayload } from './amr-video-adaptation.ts';
import { buildImageSubmitRequest, normalizeImageParameters } from './image-profile-compat.ts';
import { GatewayError, type GatewaySubmitInput } from './model-gateway.ts';
import { buildAudioSubmitRequest } from './opendesign-audio-routing.ts';
import type { VelaMediaEndpoint } from './vela-prepare.ts';

/** Apply the same wire format to a provisional check and the final submission. */
export function buildMediaSubmitRequest(
  input: GatewaySubmitInput,
  modelForValidation: Model,
  useSdk: boolean,
): { endpoint: VelaMediaEndpoint; payload: Record<string, unknown> } {
  const hasInputs = input.inputs.length > 0;
  let resolved: Record<string, unknown>;
  try {
    // Persisted jobs may have been queued before the current preflight rules.
    if (input.modality === 'audio') assertAmrMusicPromptLength(input.modelId, input.prompt);
    if (hasInputs && input.parameters.images !== undefined) {
      throw new Error('Cannot combine uploaded images with parameters.images.');
    }
    const clips = input.modality === 'video' ? input.inputs.filter(entry => entry.isVideo) : [];
    if (useSdk) {
      resolved = input.parameters;
    } else {
      resolved = resolveGenerationParameters(
        modelForValidation,
        clips.length
          ? { ...input.parameters, videos: clips.map(entry => ({ asset_id: entry.remoteAssetId })) }
          : normalizeImageParameters(modelForValidation, input.parameters, hasInputs),
        input.inputs,
      );
      validateGenerationOptions(modelForValidation, resolved, hasInputs);
    }
  } catch (error) {
    if (error instanceof GatewayError) throw error;
    throw new GatewayError(
      'invalid_request',
      error instanceof Error ? error.message : 'Invalid generation parameters',
      { status: 400, retryable: false },
    );
  }

  if (input.modality === 'audio') {
    return buildAudioSubmitRequest({
      modelId: input.modelId,
      prompt: input.prompt,
      model: modelForValidation,
      resolvedParameters: resolved,
    });
  }
  if (input.modality === 'image') return buildImageSubmitRequest(input, resolved, useSdk, modelForValidation);
  return { endpoint: '/videos/tasks', payload: buildAmrVideoSubmitPayload(input, resolved) };
}
