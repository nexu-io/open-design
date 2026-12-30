import type { GatewaySubmitInput } from './model-gateway.ts';

/** Keep reference order, repeated assets, and explicit roles intact for validation by Vela. */
export function buildAmrVideoSubmitPayload(
  input: GatewaySubmitInput,
  parameters: Record<string, unknown>,
): Record<string, unknown> {
  const clips = input.inputs.filter((entry) => entry.isVideo);
  const imageInputs = input.inputs.filter((entry) => !entry.isVideo);
  const images = imageInputs.map((entry) => ({
    asset_id: entry.remoteAssetId,
    role: entry.role ?? (imageInputs.length === 1 && clips.length === 0 ? 'first_frame' : 'reference'),
  }));
  const videos = clips.map((entry) => ({ asset_id: entry.remoteAssetId }));
  return {
    ...parameters,
    model: input.modelId,
    prompt: input.prompt,
    ...(images.length ? { images } : {}),
    ...(videos.length ? { videos } : {}),
  };
}
