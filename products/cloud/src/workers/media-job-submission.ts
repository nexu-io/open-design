import { GatewayError, type GatewaySubmitInput, type GatewayUploadedInput } from '../services/model-gateway.ts';
import type { ParsedGenerationInput } from './media-claim-lifecycle.ts';
import type { GatewayCallContext, PlatformModelGateway } from './media-generate.ts';
import { MediaJobCancelledError } from './media-queue-coordination.ts';

export function jobSubmissionInput(
  jobId: string, spec: ParsedGenerationInput, inputs: readonly GatewayUploadedInput[],
): GatewaySubmitInput {
  return {
    jobId,
    modality: spec.modality,
    mode: spec.mode,
    modelId: spec.modelId,
    prompt: spec.prompt,
    parameters: spec.parameters,
    ...(spec.requireSignupGrant ? { requireSignupGrant: true } : {}),
    ...(spec.preserveVideoParameters ? { preserveVideoParameters: true } : {}),
    inputs: spec.modality === 'video'
      ? inputs.map((item, index) =>
          spec.references[index]?.mimeType.startsWith('video/') ? { ...item, isVideo: true } : item)
      : inputs,
  };
}

/** Preserve the uploaded prefix so AMR checks ownership of cached assets on resume. */
export async function preflightJobReferences(
  gateway: PlatformModelGateway, ctx: GatewayCallContext, jobId: string,
  spec: ParsedGenerationInput, cached: readonly GatewayUploadedInput[],
): Promise<void> {
  if (ctx.signal.aborted) throw new MediaJobCancelledError();
  if (!gateway.preflightReferences) {
    throw new GatewayError('provider_error', 'Missing reference preflight for an SDK job', { status: 502 });
  }
  const inputs = spec.references.map(({ role }, index) => cached[index] ?? {
    remoteAssetId: `asset_placeholder_${index}`,
    ...(role ? { role } : {}),
  });
  await gateway.preflightReferences(ctx, jobSubmissionInput(jobId, spec, inputs), cached.length);
}
