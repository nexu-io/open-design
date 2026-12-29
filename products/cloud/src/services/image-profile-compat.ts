import { publishedImageProfiles } from '../../shared/generation-options.ts';
import type { Model } from '../../shared/gateway.ts';

export type ImageProfileEntry = { aspect_ratio: string; resolution: string };

export type ImageProfileEnvelope = {
  profiles: ImageProfileEntry[];
  defaultProfile?: ImageProfileEntry;
  legacyAliases?: Record<string, ImageProfileEntry>;
};

const APPROXIMATE_RATIO_TOLERANCE = 0.025;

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

function parseAspectRatioValue(ratio: string): number | undefined {
  const match = /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/.exec(ratio);
  if (!match) return undefined;
  const w = Number(match[1]);
  const h = Number(match[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return undefined;
  return w / h;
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

function matchSupportedAspectRatio(entries: readonly ImageProfileEntry[], parsed: { width: number; height: number; ratio: string }): string | undefined {
  if (entries.some((entry) => entry.aspect_ratio === parsed.ratio)) return parsed.ratio;
  const targetValue = parsed.width / parsed.height;
  let bestRatio: string | undefined;
  let bestDiff = APPROXIMATE_RATIO_TOLERANCE;
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.aspect_ratio)) continue;
    seen.add(entry.aspect_ratio);
    const candidateValue = parseAspectRatioValue(entry.aspect_ratio);
    if (candidateValue === undefined) continue;
    const relDiff = Math.abs(candidateValue - targetValue) / Math.max(candidateValue, targetValue);
    if (relDiff <= bestDiff) {
      bestDiff = relDiff;
      bestRatio = entry.aspect_ratio;
    }
  }
  return bestRatio;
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

/** Convert common MCP pixel sizes (e.g. `1024x1024`, `1920x1080`, `1080×1920`) to the live catalog's image profile shape without silent cropping. */
export function normalizeImagePixelSize(
  model: Model,
  parameters: Record<string, unknown>,
  hasInputs = false,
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
  if (alias) {
    const { size: _size, ...rest } = parameters;
    return { ...rest, aspect_ratio: alias.aspect_ratio, resolution: alias.resolution };
  }

  const matchedRatio = matchSupportedAspectRatio(envelope.profiles, parsed);
  if (!matchedRatio) return parameters;

  const matching = envelope.profiles.filter((entry) => entry.aspect_ratio === matchedRatio);
  const estimated = Math.max(parsed.width, parsed.height) >= 3000 ? '4K' : Math.max(parsed.width, parsed.height) >= 1800 ? '2K' : '1K';
  const modelDefaultRes = nonEmptyString(model.defaults?.resolution);
  const chosen =
    matching.find((entry) => entry.resolution === estimated) ??
    (envelope.defaultProfile ? matching.find((entry) => entry.resolution === envelope.defaultProfile!.resolution) : undefined) ??
    (modelDefaultRes ? matching.find((entry) => entry.resolution === modelDefaultRes) : undefined) ??
    matching[0];
  if (!chosen) return parameters;

  const { size: _size, ...rest } = parameters;
  return { ...rest, aspect_ratio: chosen.aspect_ratio, resolution: chosen.resolution };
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
