import { publishedImageProfiles } from '../../shared/generation-options.ts';
import { GatewayError, type GatewaySubmitInput } from './model-gateway.ts';
import type { Model } from '../../shared/gateway.ts';

export type ImageProfileEntry = { aspect_ratio: string; resolution: string };

export type ImageProfileEnvelope = {
  profiles: ImageProfileEntry[];
  defaultProfile?: ImageProfileEntry;
  legacyAliases?: Record<string, ImageProfileEntry>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

/** Parse a WxH / W×H pixel dimension string into width, height, and exact reduced aspect ratio. */
export function parseImagePixelSize(size: string): { width: number; height: number; ratio: string; canonical: string } | null {
  const match = /^\s*(\d+)\s*[x×]\s*(\d+)\s*$/i.exec(size);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const divisor = gcd(width, height);
  return {
    width,
    height,
    ratio: `${width / divisor}:${height / divisor}`,
    canonical: `${width}x${height}`,
  };
}

export function readImageProfileEnvelope(model: Model, hasInputs = false): ImageProfileEnvelope | undefined {
  const envelope = publishedImageProfiles(model, hasInputs);
  if (!envelope) return undefined;
  const legacyAliases = Object.fromEntries(Object.entries(envelope.legacyAliases ?? {})
    .map(([key, profile]) => [key.trim().toLowerCase().replace('×', 'x'), profile]));
  return { profiles: envelope.profiles, defaultProfile: envelope.default, legacyAliases };
}

function readSavedProfileDefaults(model: Model): { aspectRatio?: string; resolution?: string } {
  const defaults = model.defaults;
  if (!isRecord(defaults)) return {};
  const defaultOutput = isRecord(defaults.output) ? defaults.output : undefined;
  return {
    aspectRatio: nonEmptyString(defaults.aspect_ratio) ?? nonEmptyString(defaultOutput?.aspect_ratio),
    resolution: nonEmptyString(defaults.resolution) ?? nonEmptyString(defaultOutput?.resolution),
  };
}

function pickCompletedProfilePair(
  envelope: ImageProfileEnvelope,
  savedDefaults: { aspectRatio?: string; resolution?: string },
  rawRatio: string | undefined,
  rawResolution: string | undefined,
): ImageProfileEntry | undefined {
  const { profiles, defaultProfile } = envelope;
  if (rawRatio && !rawResolution) {
    const matching = profiles.filter((entry) => entry.aspect_ratio === rawRatio);
    if (matching.length === 0) return undefined;
    const chosen =
      (savedDefaults.resolution ? matching.find((entry) => entry.resolution === savedDefaults.resolution) : undefined) ??
      (defaultProfile ? matching.find((entry) => entry.resolution === defaultProfile.resolution) : undefined) ??
      matching[0];
    return chosen;
  }
  if (!rawRatio && rawResolution) {
    const matching = profiles.filter((entry) => entry.resolution === rawResolution);
    if (matching.length === 0) return undefined;
    const chosen =
      (savedDefaults.aspectRatio ? matching.find((entry) => entry.aspect_ratio === savedDefaults.aspectRatio) : undefined) ??
      (defaultProfile ? matching.find((entry) => entry.aspect_ratio === defaultProfile.aspect_ratio) : undefined) ??
      matching.find((entry) => entry.aspect_ratio === '1:1') ??
      matching[0];
    return chosen;
  }
  return undefined;
}

// Legacy MCP callers use these common dimensions even when the catalog omits
// pixel aliases. Never approximate the ratio or switch to another billing tier.
const LEGACY_PIXEL_TIERS = new Map([
  ['1024x1024', '1K'], ['1280x720', '1K'], ['720x1280', '1K'],
  ['1536x1024', '1K'], ['1024x1536', '1K'], ['1600x900', '1K'],
  ['2048x2048', '2K'], ['1920x1080', '2K'], ['1080x1920', '2K'],
  ['4096x4096', '4K'], ['3840x2160', '4K'], ['2160x3840', '4K'],
]);

export function normalizeImagePixelSize(
  model: Model,
  parameters: Record<string, unknown>,
  hasInputs = false,
  allowLegacySizes = true,
): Record<string, unknown> {
  if (model.modality !== 'image' || typeof parameters.size !== 'string') return parameters;
  if (parameters.aspect_ratio !== undefined || parameters.resolution !== undefined || parameters.output !== undefined) {
    return parameters;
  }
  const parsed = parseImagePixelSize(parameters.size);
  if (!parsed) return parameters;
  const envelope = readImageProfileEnvelope(model, hasInputs);
  if (!envelope) return parameters;

  const normalizedSizeKey = parameters.size.trim().toLowerCase().replace('×', 'x');
  const alias = envelope.legacyAliases?.[normalizedSizeKey] ?? envelope.legacyAliases?.[parsed.canonical];
  const tier = allowLegacySizes ? LEGACY_PIXEL_TIERS.get(parsed.canonical) : undefined;
  const profile = alias ?? (tier && envelope.profiles.find(
    (entry) => entry.aspect_ratio === parsed.ratio && entry.resolution === tier,
  ));
  if (!profile) return parameters;
  const { size: _size, ...rest } = parameters;
  return { ...rest, aspect_ratio: profile.aspect_ratio, resolution: profile.resolution };
}

/** Complete a half-specified `aspect_ratio`/`resolution` or `output: { aspect_ratio | resolution }` from the live model catalog defaults. */
export function completeImageOutputProfile(
  model: Model,
  parameters: Record<string, unknown>,
  hasInputs = false,
): Record<string, unknown> {
  if (model.modality !== 'image') return parameters;
  const envelope = readImageProfileEnvelope(model, hasInputs);
  if (!envelope) return parameters;
  const savedDefaults = readSavedProfileDefaults(model);

  if (isRecord(parameters.output)) {
    if (parameters.aspect_ratio !== undefined || parameters.resolution !== undefined || parameters.size !== undefined) {
      return parameters;
    }
    const outRatio = nonEmptyString(parameters.output.aspect_ratio);
    const outRes = nonEmptyString(parameters.output.resolution);
    if (Boolean(outRatio) === Boolean(outRes)) return parameters;
    const completed = pickCompletedProfilePair(envelope, savedDefaults, outRatio, outRes);
    if (!completed) return parameters;
    return {
      ...parameters,
      output: {
        ...parameters.output,
        aspect_ratio: completed.aspect_ratio,
        resolution: completed.resolution,
      },
    };
  }

  if (parameters.output !== undefined || parameters.size !== undefined) return parameters;
  const inRatio = nonEmptyString(parameters.aspect_ratio);
  const inRes = nonEmptyString(parameters.resolution);
  if (Boolean(inRatio) === Boolean(inRes)) return parameters;
  const completed = pickCompletedProfilePair(envelope, savedDefaults, inRatio, inRes);
  if (!completed) return parameters;
  return {
    ...parameters,
    aspect_ratio: completed.aspect_ratio,
    resolution: completed.resolution,
  };
}

/** Normalize image pixel `size` and complete half-specified output profiles in one consistent pipeline. */
export function normalizeImageParameters(
  model: Model,
  parameters: Record<string, unknown>,
  hasInputs = false,
): Record<string, unknown> {
  return completeImageOutputProfile(model, normalizeImagePixelSize(model, parameters, hasInputs), hasInputs);
}

function buildImageWireParameters(parameters: Record<string, unknown>, allowPartial: boolean): Record<string, unknown> {
  const hasRatio = parameters.aspect_ratio !== undefined;
  const hasResolution = parameters.resolution !== undefined;
  if (!hasRatio && !hasResolution) return parameters;
  if (parameters.size !== undefined) {
    throw new GatewayError('invalid_request', 'Cannot combine size with aspect_ratio or resolution.', {
      status: 400,
    });
  }
  if (parameters.output !== undefined) {
    throw new GatewayError('invalid_request', 'Cannot combine output with aspect_ratio or resolution.', {
      status: 400,
    });
  }
  // AMR resolves a top-level resolution against both flat sizes and output
  // profiles. An output object would incorrectly require a published profile.
  if (allowPartial && hasResolution && !hasRatio) return parameters;
  if (!allowPartial && (
    typeof parameters.aspect_ratio !== 'string' ||
    !parameters.aspect_ratio.trim() ||
    typeof parameters.resolution !== 'string' ||
    !parameters.resolution.trim()
  )) {
    throw new GatewayError(
      'invalid_request',
      'OpenDesign Cloud image requests require both aspect_ratio and resolution together, or an explicit output object.',
      { status: 400 },
    );
  }
  const { aspect_ratio, resolution, ...rest } = parameters;
  return { ...rest, output: { ...(hasRatio && { aspect_ratio }), ...(hasResolution && { resolution }) } };
}

// Grant references use edit validation and recovery, but only the dedicated
// generations route can safely submit them to older AMR replicas.
export function imageSubmissionPath(endpoint: string, grant: boolean): string {
  return grant && endpoint === '/images/edits' ? '/images/signup-grant/generations' : endpoint;
}

export function buildImageSubmitRequest(
  input: GatewaySubmitInput,
  resolved: Record<string, unknown>,
  allowPartial: boolean,
  model: Model,
): { endpoint: '/images/edits' | '/images/generations'; payload: Record<string, unknown> } {
  if (model.imageAccess === 'grant' && !input.requireSignupGrant) {
    throw new GatewayError('invalid_request', 'This model requires signup credit.', { status: 403, retryable: false });
  }
  const wireParams = buildImageWireParameters(resolved, allowPartial);
  const imageIds = input.inputs.map((entry) => entry.remoteAssetId);
  const isEdit =
    imageIds.length > 0 || (Array.isArray(resolved.images) && resolved.images.length > 0);
  if (isEdit && !input.requireSignupGrant && (model.supportsSignupGrantReference || model.nativeOptions?.edits === false)) {
    throw new GatewayError('invalid_request', 'This model does not support paid reference edits.', { status: 400 });
  }
  if (input.requireSignupGrant && (resolved.images !== undefined || imageIds.some(id => !id.trim()))) {
    throw new GatewayError('invalid_request', 'Signup image references must use uploaded assets.', { status: 400 });
  }
  const endpoint = isEdit ? '/images/edits' : '/images/generations';
  const payload = {
    ...wireParams,
    model: input.modelId,
    prompt: input.prompt,
    ...(imageIds.length > 0 ? { images: imageIds } : {}),
  };
  return { endpoint, payload };
}
