import { z } from 'zod';
import type { Model } from '../../shared/gateway.ts';
import { isSfxModel } from '../../shared/audio-kind.ts';
import { exactOperationImageProfiles, musicWireParameters, resolveGenerationParameters } from '../../shared/generation-options.ts';
import { CloudError } from '../contracts/errors.ts';
import { buildImageWireParameters } from './amr-image-parameters.ts';
import { GatewayError, type GatewayCallContext, type PlatformModelGateway } from './model-gateway.ts';

const creditsPerUsd = 10_000;
const positiveInteger = z.number().int().positive().safe();
const paidQuote = z.object({
  exact: z.boolean(),
  is_estimate: z.boolean().optional(),
  range: z.literal(false).optional(),
  credits: positiveInteger,
  min_credits: positiveInteger.optional(),
  max_credits: positiveInteger.optional(),
  waiver_applied: z.literal(false).optional(),
  workspace_id: z.string().optional(),
  model: z.string().optional(),
  quote_expires_at: z.iso.datetime({ offset: true }).optional(),
  quote_id: z.string().trim().min(1).max(128).optional(),
}).refine(quote => [quote.min_credits, quote.max_credits].every(bound => bound === undefined || bound === quote.credits))
  // AMR marks every pre-dispatch quote is_estimate=true. Only exact tells
  // us whether the single price is fixed or depends on metered usage.
  .refine(quote => quote.exact || quote.is_estimate === true || (quote.is_estimate === undefined && quote.range === false));

// Only price fields represented by the estimate protocol or known to leave its units unchanged.
// Validate resolved defaults too. In particular, raw asset IDs must never stand in for pinned inputs.
const text = z.string().trim().min(1);
const quoteParameters = {
  image: z.strictObject({
    n: z.literal(1).optional(),
    size: text.optional(),
    output: z.strictObject({ aspect_ratio: text, resolution: text }).optional(),
    quality: text.optional(),
    web_search: z.boolean().optional(),
    thinking_level: z.enum(['minimal', 'low', 'medium', 'high']).optional(),
  }),
  video: z.strictObject({
    duration: positiveInteger.optional(),
    resolution: text.optional(),
    ratio: text.optional(),
    generate_audio: z.boolean().optional(),
    // Estimates have no dynamic range field and default to SDR.
    dynamic_range: z.string().trim().toLowerCase().pipe(z.literal('sdr')).optional(),
  }),
  speech: z.strictObject({ voice: text }),
  music: z.union([z.strictObject({ duration: positiveInteger }), z.strictObject({ music_length_ms: positiveInteger })]),
  sfx: z.strictObject({ duration_seconds: positiveInteger.max(30) }),
};

export function quoteUnavailable(error?: unknown, guidance = '') {
  const status = error instanceof GatewayError ? error.status : undefined;
  const timeout = (error instanceof Error && error.name === 'TimeoutError') || status === 408 || status === 504;
  const unauthorized = status === 401 || status === 403;
  const reason = timeout ? 'upstream_timeout' : unauthorized ? 'upstream_unauthorized'
    : status && status >= 500 ? 'upstream_failure' : 'exact_price_unavailable';
  return new CloudError('SERVICE_UNAVAILABLE', `Media quote unavailable (${reason}). Do not assume generation is free.${guidance}`, {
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

// The audio price envelope describes rates, not whether AMR accepts a toggle.
// Check explicit controls before generation validation and resolved defaults before pricing.
export function assertQuotableAudioToggle(model: Model, parameters: Record<string, unknown>) {
  if (model.modality === 'video' && parameters.generate_audio !== undefined && model.nativeOptions?.supports_audio_toggle !== true) {
    throw quoteUnavailable(undefined, ' This model does not declare generate_audio control. Choose a model that supports audio toggling or ask the user to confirm before omitting generate_audio.');
  }
}

export const modesByModality = {
  image: ['text-to-image'],
  video: ['text-to-video', 'image-to-video'],
  audio: ['text-to-audio', 'text-to-speech'],
};

function pricingSpec(input: MediaQuoteInput, parameters: Record<string, unknown>) {
  const { model, references, prompt, mode } = input;
  if (!modesByModality[model.modality].includes(mode)) throw quoteUnavailable();
  const spec: Record<string, unknown> = { model: model.modelId };
  if (model.modality === 'audio') {
    const kind = mode === 'text-to-speech' ? 'speech' : isSfxModel(model) ? 'sfx' : 'music';
    if (references.length || mode !== model.mode || !quoteParameters[kind].safeParse(parameters).success) throw quoteUnavailable();
    if (kind === 'speech') spec.input_characters = Array.from(prompt).length;
    else if (kind === 'sfx') spec.audio_duration_millis = Number(parameters.duration_seconds) * 1000;
    else spec.audio_duration_millis = musicWireParameters(parameters).music_length_ms;
    return spec;
  }

  if (references.some(ref => ref.modality !== 'image') ||
      (model.maxInputImages !== undefined && references.length > model.maxInputImages)) throw quoteUnavailable();
  spec.input_images = references.length;
  if (model.modality === 'video') {
    if (!quoteParameters.video.safeParse(parameters).success) throw quoteUnavailable();
    spec.has_video_input = false;
    if (parameters.generate_audio !== undefined) {
      assertQuotableAudioToggle(model, parameters);
      spec.audio = parameters.generate_audio ? 'on' : 'off';
    }
    if (parameters.duration !== undefined) spec.duration = parameters.duration;
    if (parameters.resolution !== undefined) spec.resolution = parameters.resolution;
    if (typeof parameters.ratio === 'string') {
      const frame = references.some(ref => ref.role === 'first_frame' || ref.role === 'last_frame')
        || (references.length === 1 && !references[0].role);
      if (!frame || !/^(?:auto|adaptive)$/i.test(parameters.ratio.trim())) spec.ratio = parameters.ratio;
    }
  } else {
    const wire = quoteParameters.image.safeParse(buildImageWireParameters(parameters)).data;
    if (!wire) throw quoteUnavailable();
    const edit = references.length > 0;
    spec.operation = edit ? 'edits' : 'generations';
    // AMR's image worker uses the operation's route-filtered default. Link's
    // estimate can otherwise fall back to the unfiltered catalog profile.
    let output = wire.output;
    if (!output && !wire.size && model.nativeOptions?.profiles !== undefined) {
      output = exactOperationImageProfiles(model, edit)?.default;
      if (!output) throw quoteUnavailable();
    }
    // Without a profile, Link normalizes a missing generation size to 1K.
    spec.size = spec.resolution = output?.resolution ?? wire.size ?? '1K';
    if (output) spec.ratio = output.aspect_ratio;
    if (wire.quality !== undefined) spec.quality = wire.quality;
    if (wire.web_search === true) spec.web_search = true;
    if (wire.thinking_level === 'high') spec.high_thinking = true;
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
  let parameters: Record<string, unknown>;
  try {
    parameters = resolveGenerationParameters(model, input.parameters, references);
  } catch {
    throw quoteUnavailable();
  }
  const quantity = parameters.n ?? parameters.num_images ?? 1;
  if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1 ||
      (parameters.n !== undefined && parameters.num_images !== undefined && parameters.n !== parameters.num_images)) {
    throw new CloudError('INVALID_ARGUMENT', 'Use a single positive integer output count.', { status: 400, applied: false });
  }
  // Hosted MCP limits quotes to one output. Never multiply per-request extras or rounding.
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
    || (quote.quote_expires_at && Date.parse(quote.quote_expires_at) <= Date.now())) throw quoteUnavailable();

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
