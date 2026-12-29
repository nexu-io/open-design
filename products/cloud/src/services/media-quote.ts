import { z } from 'zod';
import type { Model } from '../../shared/gateway.ts';
import { defaultVideoAudioEnabled, resolveGenerationParameters } from '../../shared/generation-options.ts';
import { CloudError } from '../contracts/errors.ts';
import { buildImageWireParameters } from './amr-image-parameters.ts';
import { GatewayError, type GatewayCallContext, type PlatformModelGateway } from './model-gateway.ts';

const creditsPerUsd = 10_000;
const paidQuote = z.object({
  exact: z.boolean(),
  is_estimate: z.boolean().optional(),
  range: z.literal(false).optional(),
  credits: z.number().int().positive().safe(),
  workspace_id: z.string().optional(),
  model: z.string().optional(),
  quote_expires_at: z.iso.datetime({ offset: true }).optional(),
  quote_id: z.string().trim().min(1).max(128).optional(),
});

export function quoteUnavailable(error?: unknown) {
  const status = error instanceof GatewayError ? error.status : undefined;
  const timeout = (error instanceof Error && error.name === 'TimeoutError') || status === 408 || status === 504;
  const unauthorized = status === 401 || status === 403;
  const reason = timeout ? 'upstream_timeout' : unauthorized ? 'upstream_unauthorized'
    : status && status >= 500 ? 'upstream_failure' : 'exact_price_unavailable';
  return new CloudError('SERVICE_UNAVAILABLE', `Media quote unavailable (${reason}). Do not assume generation is free.`, {
    status: timeout ? 504 : 503,
    applied: false,
    retryable: timeout || reason === 'upstream_failure',
    details: { legacyCode: 'quote_unavailable', reason, ...(status ? { upstreamStatus: status } : {}) },
  });
}

interface MediaQuoteInput {
  model: Model;
  mode: Model['mode'];
  parameters: Record<string, unknown>;
  prompt: string;
  references: readonly { role?: string; modality: string }[];
}

function pricingSpec(input: MediaQuoteInput, parameters: Record<string, unknown>) {
  const { model, references, prompt, mode } = input;
  const spec: Record<string, unknown> = { model: model.modelId };
  if (model.modality === 'audio') {
    if (mode === 'text-to-speech') spec.input_characters = Array.from(prompt).length;
    else {
      const seconds = parameters.duration_seconds ?? parameters.duration;
      const millis = parameters.music_length_ms ?? (typeof seconds === 'number' ? Math.round(seconds * 1000) : undefined);
      if (millis !== undefined) spec.audio_duration_millis = millis;
    }
    return spec;
  }

  // Uploaded video duration is unknown before submission. Never price it as text-only.
  if (parameters.videos !== undefined || references.some(ref => ref.modality !== 'image')) throw quoteUnavailable();
  const images = references.length || (Array.isArray(parameters.images) ? parameters.images.length : 0);
  spec.input_images = images;
  if (model.modality === 'video') {
    spec.has_video_input = false;
    if (parameters.duration === -1) throw quoteUnavailable();
    spec.audio = (parameters.generate_audio ?? defaultVideoAudioEnabled(model)) ? 'on' : 'off';
    if (parameters.duration !== undefined) spec.duration = parameters.duration;
    if (parameters.resolution !== undefined) spec.resolution = parameters.resolution;
    if (typeof parameters.ratio === 'string' && !/^(?:auto|adaptive)$/i.test(parameters.ratio)) spec.ratio = parameters.ratio;
  } else {
    const output = buildImageWireParameters(parameters).output as { resolution?: string; aspect_ratio?: string } | undefined;
    const resolution = output?.resolution ?? parameters.size;
    const ratio = output?.aspect_ratio;
    spec.operation = images ? 'edits' : 'generations';
    if (resolution !== undefined) Object.assign(spec, { resolution, size: resolution });
    if (ratio !== undefined) spec.ratio = ratio;
    if (parameters.quality !== undefined) spec.quality = parameters.quality;
    if (parameters.web_search === true || parameters.enable_web_search === true) spec.web_search = true;
    if (parameters.high_thinking === true || String(parameters.thinking_level).trim().toLowerCase() === 'high') spec.high_thinking = true;
  }
  return spec;
}

export async function quoteMediaGeneration(
  gateway: Pick<PlatformModelGateway, 'estimateMedia'>,
  ctx: GatewayCallContext,
  input: MediaQuoteInput,
) {
  const { model, mode, references } = input;
  if (!ctx.externalWorkspaceId || !gateway.estimateMedia) throw quoteUnavailable();
  const parameters = resolveGenerationParameters(model, input.parameters, references);
  const quantity = parameters.n ?? parameters.num_images ?? 1;
  if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1 ||
      (parameters.n !== undefined && parameters.num_images !== undefined && parameters.n !== parameters.num_images)) {
    throw new CloudError('INVALID_ARGUMENT', 'Use a single positive integer output count.', { status: 400, applied: false });
  }
  // AMR estimates one output. Multiplying would repeat per-request extras and rounding.
  if (quantity !== 1) throw quoteUnavailable();
  const spec = pricingSpec(input, parameters);
  let raw: unknown;
  try {
    raw = await gateway.estimateMedia(ctx, spec);
  } catch (error) {
    throw quoteUnavailable(error);
  }
  const quote = paidQuote.safeParse(raw).data;
  if (!quote || (quote.workspace_id !== undefined && quote.workspace_id !== ctx.externalWorkspaceId)
    || (quote.model !== undefined && quote.model !== model.modelId)
    || (quote.quote_expires_at && Date.parse(quote.quote_expires_at) <= Date.now())
    || (!quote.exact && quote.is_estimate !== true)) throw quoteUnavailable();

  return {
    model: model.id, modality: model.modality, mode, parameters, quantity,
    inputImages: spec.input_images ?? 0,
    ...(spec.input_characters !== undefined ? { inputCharacters: spec.input_characters } : {}),
    ...(quote.exact ? { exact: true as const, totalUsd: quote.credits / creditsPerUsd } : {
      exact: false as const, estimatedUsd: quote.credits / creditsPerUsd,
      warning: 'Exact quote unavailable. This is an estimate. Final charges depend on actual provider usage.',
    }),
    ...(quote.quote_expires_at ? { expiresAt: quote.quote_expires_at } : {}),
    ...(quote.quote_id ? { quoteId: quote.quote_id } : {}),
  };
}
