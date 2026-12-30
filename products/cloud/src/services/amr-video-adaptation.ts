import type { GatewaySubmitInput } from './model-gateway.ts';

/** Keep reference order, repeated assets, and explicit roles intact for validation by Vela. */
export function buildAmrVideoSubmitPayload(
  input: GatewaySubmitInput,
  parameters: Record<string, unknown>,
): Record<string, unknown> {
  const images = input.inputs.map((entry) => ({
    asset_id: entry.remoteAssetId,
    role: entry.role ?? (input.inputs.length === 1 ? 'first_frame' : 'reference'),
  }));
  return {
    ...parameters,
    model: input.modelId,
    prompt: input.prompt,
    ...(images.length ? { images } : {}),
  };
}
