/**
 * Pure, model-agnostic capability extraction and parameter adaptation helpers for
 * dynamic AMR `/v1/media/models?include_audio=true&expand=schema` catalog entries.
 *
 * Design invariant: NEVER hardcode model-specific resolution, aspect-ratio, or profile
 * allowlists. All constraints flow dynamically from live AMR catalog metadata, with a
 * pre-billing self-healing parser for AMR's `unpublished output profile` error text when
 * a catalog snapshot lags behind live provider changes.
 */

import type { SpeechVoiceOption } from '../../../../../packages/opentv-shared/types.ts';

export interface CloudImageOutputProfile {
  aspect_ratio: string;
  resolution: string;
}

export interface CloudImageProfileSet {
  profiles: CloudImageOutputProfile[];
  default?: CloudImageOutputProfile;
}

export interface CloudModelCapabilities {
  voices?: SpeechVoiceOption[];
  defaultVoice?: string;
  resolutions?: string[];
  defaultResolution?: string;
  durations?: number[];
  defaultDuration?: number;
  aspectRatios?: string[];
  defaultAspectRatio?: string;
  sizes?: string[];
  defaultSize?: string;
  audio?: {
    values: string[];
    default?: string;
  };
  edits?: boolean;
  maxInputImages?: number;
  outputProfiles?: {
    generations?: CloudImageProfileSet;
    edits?: CloudImageProfileSet;
  };
}

export interface CatalogModelLookupEntry {
  id: string;
  modality: 'image' | 'video' | 'audio' | 'text';
  capabilities?: CloudModelCapabilities;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function extractStringList(raw: unknown): { values: string[]; default?: string } | undefined {
  if (Array.isArray(raw)) {
    const values = [...new Set(raw.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map(v => v.trim()))];
    return values.length ? { values } : undefined;
  }
  if (isRecord(raw)) {
    const candidate = Array.isArray(raw.values) ? raw.values : Array.isArray(raw.enum) ? raw.enum : undefined;
    const values = candidate
      ? [...new Set(candidate.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map(v => v.trim()))]
      : [];
    const def = typeof raw.default === 'string' && raw.default.trim() ? raw.default.trim() : undefined;
    if (values.length || def) {
      return { values: values.length ? values : def ? [def] : [], ...(def ? { default: def } : {}) };
    }
  }
  return undefined;
}

function extractNumberList(raw: unknown): { values: number[]; default?: number } | undefined {
  const toNum = (v: unknown): number | null => {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
    if (typeof v === 'string' && v.trim()) {
      const n = Number(v.trim());
      if (Number.isFinite(n) && n > 0) return n;
    }
    return null;
  };
  if (Array.isArray(raw)) {
    const values = [...new Set(raw.map(toNum).filter((n): n is number => n !== null))];
    return values.length ? { values } : undefined;
  }
  if (isRecord(raw)) {
    const candidate = Array.isArray(raw.values) ? raw.values : Array.isArray(raw.enum) ? raw.enum : undefined;
    const values = candidate
      ? [...new Set(candidate.map(toNum).filter((n): n is number => n !== null))]
      : [];
    const def = toNum(raw.default) ?? undefined;
    if (values.length || def !== undefined) {
      return { values: values.length ? values : def !== undefined ? [def] : [], ...(def !== undefined ? { default: def } : {}) };
    }
  }
  return undefined;
}

function parseProfileItem(raw: unknown): CloudImageOutputProfile | null {
  if (!isRecord(raw)) return null;
  const aspectRatio =
    typeof raw.aspect_ratio === 'string' && raw.aspect_ratio.trim()
      ? raw.aspect_ratio.trim()
      : typeof raw.aspectRatio === 'string' && raw.aspectRatio.trim()
        ? raw.aspectRatio.trim()
        : '';
  const resolution = typeof raw.resolution === 'string' && raw.resolution.trim() ? raw.resolution.trim() : '';
  if (!aspectRatio || !resolution) return null;
  return { aspect_ratio: aspectRatio, resolution };
}

function parseProfileSet(raw: unknown): CloudImageProfileSet | undefined {
  if (Array.isArray(raw)) {
    const profiles = raw.map(parseProfileItem).filter((p): p is CloudImageOutputProfile => p !== null);
    return profiles.length ? { profiles } : undefined;
  }
  if (!isRecord(raw)) return undefined;
  const rawList = Array.isArray(raw.profiles) ? raw.profiles : Array.isArray(raw.values) ? raw.values : [];
  const profiles = rawList.map(parseProfileItem).filter((p): p is CloudImageOutputProfile => p !== null);
  const def = parseProfileItem(raw.default) ?? undefined;
  if (!profiles.length && !def) return undefined;
  return {
    profiles: profiles.length ? profiles : def ? [def] : [],
    ...(def ? { default: def } : {}),
  };
}

/**
 * Extracts normalized dynamic model capabilities from a raw AMR `/v1/media/models` row.
 * Supports both AMR's `{ values, default }` object envelopes and plain array shapes.
 */
export function extractCloudModelCapabilities(row: Record<string, unknown>): CloudModelCapabilities {
  const caps = isRecord(row.capabilities) ? row.capabilities : {};
  const schemaProps = isRecord(row.input_schema) && isRecord(row.input_schema.properties)
    ? (row.input_schema.properties as Record<string, unknown>)
    : {};
  const params = isRecord(row.parameters) ? row.parameters : {};

  const resolutions =
    extractStringList(caps.resolutions)
    ?? extractStringList(schemaProps.resolution)
    ?? extractStringList(params.resolution);
  const durations =
    extractNumberList(caps.durations)
    ?? extractNumberList(schemaProps.duration)
    ?? extractNumberList(params.duration);
  const ratios =
    extractStringList(caps.ratios)
    ?? extractStringList(caps.aspect_ratios)
    ?? extractStringList(schemaProps.ratio)
    ?? extractStringList(params.ratio);
  const sizes =
    extractStringList(caps.sizes)
    ?? extractStringList(schemaProps.size)
    ?? extractStringList(params.size);

  const audio = (() => {
    if (caps.audio === false) return { values: [] as string[] };
    if (caps.audio === true) return { values: ['on', 'off'] };
    const fromCaps = extractStringList(caps.audio);
    if (fromCaps) return { values: fromCaps.values.map(v => v.toLowerCase()), ...(fromCaps.default ? { default: fromCaps.default.toLowerCase() } : {}) };
    if (isRecord(schemaProps.generate_audio)) {
      const schemaAudio = schemaProps.generate_audio;
      if (Array.isArray(schemaAudio.enum)) {
        const vals = schemaAudio.enum
          .map(v => (v === true || v === 'on' ? 'on' : v === false || v === 'off' ? 'off' : ''))
          .filter(Boolean);
        if (vals.length) return { values: [...new Set(vals)] };
      }
      if (schemaAudio.type === 'boolean') return { values: ['on', 'off'] };
    }
    return undefined;
  })();

  let outputProfiles: CloudModelCapabilities['outputProfiles'];
  if (isRecord(caps.profiles)) {
    const generations = parseProfileSet(caps.profiles.generations);
    const edits = parseProfileSet(caps.profiles.edits);
    if (generations || edits) {
      outputProfiles = {
        ...(generations ? { generations } : {}),
        ...(edits ? { edits } : {}),
      };
    }
  } else if (Array.isArray(caps.profiles)) {
    const flat = parseProfileSet(caps.profiles);
    if (flat) outputProfiles = { generations: flat };
  }

  // Derive top-level aspectRatios & resolutions summaries from outputProfiles when AMR publishes profiles only.
  const allProfiles = [
    ...(outputProfiles?.generations?.profiles ?? []),
    ...(outputProfiles?.edits?.profiles ?? []),
  ];
  const derivedRatios = allProfiles.length ? [...new Set(allProfiles.map(p => p.aspect_ratio))] : undefined;
  const derivedResolutions = allProfiles.length ? [...new Set(allProfiles.map(p => p.resolution))] : undefined;

  const finalRatios = ratios?.values.length ? ratios.values : derivedRatios;
  const finalDefaultRatio = ratios?.default ?? outputProfiles?.generations?.default?.aspect_ratio;
  const finalResolutions = resolutions?.values.length ? resolutions.values : derivedResolutions;
  const finalDefaultResolution = resolutions?.default ?? outputProfiles?.generations?.default?.resolution;

  const maxInputImages =
    typeof caps.max_input_images === 'number' && Number.isInteger(caps.max_input_images) && caps.max_input_images >= 0
      ? caps.max_input_images
      : undefined;

  return {
    ...(finalResolutions?.length ? { resolutions: finalResolutions } : {}),
    ...(finalDefaultResolution ? { defaultResolution: finalDefaultResolution } : {}),
    ...(durations?.values.length ? { durations: durations.values } : {}),
    ...(durations?.default !== undefined ? { defaultDuration: durations.default } : {}),
    ...(finalRatios?.length ? { aspectRatios: finalRatios } : {}),
    ...(finalDefaultRatio ? { defaultAspectRatio: finalDefaultRatio } : {}),
    ...(sizes?.values.length ? { sizes: sizes.values } : {}),
    ...(sizes?.default ? { defaultSize: sizes.default } : {}),
    ...(audio ? { audio } : {}),
    ...(typeof caps.edits === 'boolean' ? { edits: caps.edits } : {}),
    ...(maxInputImages !== undefined ? { maxInputImages } : {}),
    ...(outputProfiles ? { outputProfiles } : {}),
  };
}

export function findCatalogModel<T extends CatalogModelLookupEntry>(
  catalog: readonly T[] | undefined,
  bareModel: string,
  modality?: 'image' | 'video' | 'audio' | 'text',
): T | undefined {
  if (!catalog?.length || !bareModel) return undefined;
  const needle = bareModel.trim().replace(/^opendesign:/i, '').toLowerCase();
  return catalog.find(entry => {
    if (modality && entry.modality !== modality) return false;
    return entry.id.trim().replace(/^opendesign:/i, '').toLowerCase() === needle;
  });
}

function parseAspectRatioNumber(ratio: string): number | null {
  const m = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(ratio.trim());
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null;
  return w / h;
}

function parseResolutionRank(resolution: string): number {
  const trimmed = resolution.trim().toUpperCase();
  const kMatch = /^(\d+(?:\.\d+)?)K$/.exec(trimmed);
  if (kMatch) return Number(kMatch[1]) * 1000;
  const pMatch = /^(\d+)P$/.exec(trimmed);
  if (pMatch) return Number(pMatch[1]);
  return Number.MAX_SAFE_INTEGER;
}

function choosePreferredResolution(
  candidates: readonly CloudImageOutputProfile[],
  requestedResolution: string | undefined,
  defaultResolution?: string,
): CloudImageOutputProfile {
  if (requestedResolution) {
    const exact = candidates.find(p => p.resolution.toUpperCase() === requestedResolution.trim().toUpperCase());
    if (exact) return exact;
  }
  if (defaultResolution) {
    const def = candidates.find(p => p.resolution.toUpperCase() === defaultResolution.trim().toUpperCase());
    if (def) return def;
  }
  // Prefer the closest resolution rank to requested (defaulting toward 1K / lowest economical published tier).
  const targetRank = requestedResolution ? parseResolutionRank(requestedResolution) : 1000;
  return [...candidates].sort((a, b) => {
    const da = Math.abs(parseResolutionRank(a.resolution) - targetRank);
    const db = Math.abs(parseResolutionRank(b.resolution) - targetRank);
    if (da !== db) return da - db;
    return parseResolutionRank(a.resolution) - parseResolutionRank(b.resolution);
  })[0];
}

/**
 * Deterministically picks the best published `{ aspect_ratio, resolution }` image profile:
 *   1. Exact `(aspect_ratio, resolution)` match
 *   2. Exact `aspect_ratio` match with closest/preferred published resolution
 *   3. Closest geometric aspect ratio (strongly preferring same portrait/landscape/square orientation)
 *      with closest/preferred published resolution
 */
export function pickBestImageOutputProfile(
  requestedAspectRatio: string,
  requestedResolution: string | undefined,
  profiles: readonly CloudImageOutputProfile[],
  defaultProfile?: CloudImageOutputProfile,
): CloudImageOutputProfile | undefined {
  if (!profiles.length) return undefined;
  const normRatio = requestedAspectRatio.trim();
  const normRes = requestedResolution?.trim();

  if (normRes) {
    const exact = profiles.find(
      p => p.aspect_ratio === normRatio && p.resolution.toUpperCase() === normRes.toUpperCase(),
    );
    if (exact) return exact;
  }

  const sameRatio = profiles.filter(p => p.aspect_ratio === normRatio);
  if (sameRatio.length) {
    return choosePreferredResolution(sameRatio, normRes, defaultProfile?.resolution);
  }

  const reqNum = parseAspectRatioNumber(normRatio);
  if (reqNum !== null) {
    const reqOrient = reqNum > 1.02 ? 1 : reqNum < 0.98 ? -1 : 0;
    const byRatio = new Map<string, CloudImageOutputProfile[]>();
    for (const p of profiles) {
      const bucket = byRatio.get(p.aspect_ratio) ?? [];
      bucket.push(p);
      byRatio.set(p.aspect_ratio, bucket);
    }
    const rankedRatios = [...byRatio.entries()]
      .map(([ratio, list]) => {
        const num = parseAspectRatioNumber(ratio);
        if (num === null) return { ratio, list, orientPenalty: 2, dist: 1e9 };
        const orient = num > 1.02 ? 1 : num < 0.98 ? -1 : 0;
        const orientPenalty = orient === reqOrient ? 0 : orient === 0 ? 1 : 2;
        const dist = Math.abs(Math.log(num / reqNum));
        return { ratio, list, orientPenalty, dist };
      })
      .sort((a, b) => a.orientPenalty - b.orientPenalty || a.dist - b.dist);
    if (rankedRatios.length) {
      return choosePreferredResolution(rankedRatios[0].list, normRes, defaultProfile?.resolution);
    }
  }

  return defaultProfile ?? profiles[0];
}

/**
 * Resolves the `{ aspect_ratio, resolution }` output object for an OpenTV cloud image node
 * using live AMR catalog profiles when available, falling back to requested/default values offline.
 */
export function resolveCloudImageOutput(
  requestedAspectRatio: string | undefined,
  requestedResolution: string | undefined,
  capabilities: CloudModelCapabilities | undefined,
  hasInputImage: boolean,
): CloudImageOutputProfile {
  const aspectRatio = requestedAspectRatio?.trim() || '9:16';
  const explicitRes = requestedResolution?.trim() || undefined;
  const profileSet = hasInputImage
    ? (capabilities?.outputProfiles?.edits ?? capabilities?.outputProfiles?.generations)
    : (capabilities?.outputProfiles?.generations ?? capabilities?.outputProfiles?.edits);

  if (profileSet?.profiles.length) {
    const picked = pickBestImageOutputProfile(aspectRatio, explicitRes, profileSet.profiles, profileSet.default);
    if (picked) return picked;
  }

  // Fallback when catalog published flat resolution list without full profile tuples.
  if (capabilities?.resolutions?.length) {
    const matchedRes = explicitRes
      ? capabilities.resolutions.find(r => r.toUpperCase() === explicitRes.toUpperCase())
      : undefined;
    const resolution = matchedRes ?? capabilities.defaultResolution ?? capabilities.resolutions[0];
    return { aspect_ratio: aspectRatio, resolution };
  }

  return { aspect_ratio: aspectRatio, resolution: explicitRes ?? '1K' };
}

const AMR_PROFILE_TUPLE_RE = /\{\s*aspect_ratio\s*:\s*"([^"]+)"\s*,\s*resolution\s*:\s*"([^"]+)"\s*\}/gi;

/**
 * Parses published `{ aspect_ratio, resolution }` profiles from AMR's synchronous 400
 * `unpublished output profile (...); supported { aspect_ratio, resolution } profiles: ...` error.
 */
export function parseAmrUnsupportedProfileError(errorMessage: string): CloudImageOutputProfile[] {
  if (!/unpublished\s+output\s+profile/i.test(errorMessage)) return [];
  const supportedIdx = errorMessage.toLowerCase().indexOf('supported');
  const slice = supportedIdx >= 0 ? errorMessage.slice(supportedIdx) : errorMessage;
  const profiles: CloudImageOutputProfile[] = [];
  const seen = new Set<string>();
  AMR_PROFILE_TUPLE_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = AMR_PROFILE_TUPLE_RE.exec(slice)) !== null) {
    const aspect_ratio = match[1].trim();
    const resolution = match[2].trim();
    const key = `${aspect_ratio}|${resolution}`;
    if (aspect_ratio && resolution && !seen.has(key)) {
      seen.add(key);
      profiles.push({ aspect_ratio, resolution });
    }
  }
  return profiles;
}

/**
 * Defense-in-depth Layer 2: adapts an image request JSON body using AMR's synchronous 400
 * `unpublished output profile` error text so dynamic model profile changes never fail a run.
 * Returns `null` if the error is not a profile error or no better published profile exists.
 */
export function adaptImageBodyFromAmrProfileError(bodyStr: string, errorMessage: string): string | null {
  if (!errorMessage.trim()) return null;
  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(bodyStr);
    if (!isRecord(raw)) return null;
    parsed = raw;
  } catch {
    return null;
  }

  const supported = parseAmrUnsupportedProfileError(errorMessage);
  if (supported.length > 0) {
    const currentOutput = isRecord(parsed.output) ? parsed.output : {};
    const reqRatio = typeof currentOutput.aspect_ratio === 'string' && currentOutput.aspect_ratio.trim()
      ? currentOutput.aspect_ratio.trim()
      : '9:16';
    const reqRes = typeof currentOutput.resolution === 'string' && currentOutput.resolution.trim()
      ? currentOutput.resolution.trim()
      : undefined;
    const picked = pickBestImageOutputProfile(reqRatio, reqRes, supported);
    if (
      picked
      && (picked.aspect_ratio !== currentOutput.aspect_ratio || picked.resolution !== currentOutput.resolution)
    ) {
      return JSON.stringify({
        ...parsed,
        output: { aspect_ratio: picked.aspect_ratio, resolution: picked.resolution },
      });
    }
  }

  // Dynamic pre-billing recovery for image input count limits or models that disallow edits.
  if (Array.isArray(parsed.images) && parsed.images.length > 0) {
    if (/does not support.*edit|edits?.*(?:not supported|unsupported|disabled)/i.test(errorMessage)) {
      const next = { ...parsed };
      delete next.images;
      return JSON.stringify(next);
    }
    const limitMatch = /(?:at most|max(?:imum)?|up to|limit(?:ed)? to|max_input_images\s*[:=]?)\s*(\d+)\s*(?:input\s*)?images?/i.exec(errorMessage);
    if (limitMatch) {
      const limit = Number(limitMatch[1]);
      if (Number.isInteger(limit) && limit >= 1 && parsed.images.length > limit) {
        return JSON.stringify({
          ...parsed,
          images: parsed.images.slice(0, limit),
        });
      }
    }
  }
  return null;
}

/**
 * Dynamically resolves a video resolution against live AMR catalog capabilities (if published).
 */
export function resolveCloudVideoResolution(
  requestedResolution: string | undefined,
  capabilities: CloudModelCapabilities | undefined,
  fallbackWhenOmitted?: string,
): string | undefined {
  const trimmed = requestedResolution?.trim() || undefined;
  const published = capabilities?.resolutions;
  if (!published?.length) {
    return trimmed ?? fallbackWhenOmitted;
  }
  if (trimmed) {
    const exact = published.find(r => r.toLowerCase() === trimmed.toLowerCase());
    if (exact) return exact;
    const reqRank = parseResolutionRank(trimmed);
    return [...published].sort(
      (a, b) => Math.abs(parseResolutionRank(a) - reqRank) - Math.abs(parseResolutionRank(b) - reqRank),
    )[0];
  }
  if (capabilities?.defaultResolution) {
    const def = published.find(r => r.toLowerCase() === capabilities.defaultResolution!.toLowerCase());
    if (def) return def;
  }
  if (fallbackWhenOmitted) {
    const exactFallback = published.find(r => r.toLowerCase() === fallbackWhenOmitted.toLowerCase());
    if (exactFallback) return exactFallback;
  }
  return published[0];
}

/**
 * Dynamically resolves a video duration against live AMR catalog durations (if published).
 */
export function resolveCloudVideoDuration(
  requestedDuration: number | undefined,
  capabilities: CloudModelCapabilities | undefined,
): number | undefined {
  if (requestedDuration === undefined) return capabilities?.defaultDuration;
  const published = capabilities?.durations;
  if (!published?.length) return Math.max(1, Math.round(requestedDuration));
  if (published.includes(requestedDuration)) return requestedDuration;
  return [...published].sort((a, b) => Math.abs(a - requestedDuration) - Math.abs(b - requestedDuration))[0];
}

// Fallback video audio constraints when live AMR `/v1/media/models` rows omit `capabilities.audio`.
// Shared SSOT across both quote estimation (`pilot/media.ts`) and execution (`workers/gen/plan.ts`).
export const NO_AUDIO_PARAM_VIDEO_MODELS: ReadonlySet<string> = new Set(['wan-2.7', 'kling-4.5-preview']);
export const ALWAYS_ON_AUDIO_VIDEO_MODELS: ReadonlySet<string> = new Set(['magi-2']);

/**
 * Dynamically resolves `generate_audio` against live AMR catalog `capabilities.audio`,
 * falling back to known model wire constraints when `capabilities.audio` is omitted.
 * Returns `undefined` when the parameter/value is unsupported.
 */
export function resolveCloudVideoAudioParam(
  requestedGenerateAudio: boolean | undefined,
  capabilities: CloudModelCapabilities | undefined,
  bareModel?: string,
): { handled: boolean; value: boolean | undefined } {
  const audioCap = capabilities?.audio;
  if (audioCap) {
    if (audioCap.values.length === 0) return { handled: true, value: undefined };
    if (requestedGenerateAudio === undefined) return { handled: true, value: undefined };
    const token = requestedGenerateAudio ? 'on' : 'off';
    if (!audioCap.values.includes(token)) return { handled: true, value: undefined };
    return { handled: true, value: requestedGenerateAudio };
  }
  const normalized = bareModel?.trim().replace(/^opendesign:/i, '').toLowerCase() ?? '';
  if (normalized) {
    if (NO_AUDIO_PARAM_VIDEO_MODELS.has(normalized)) {
      return { handled: true, value: undefined };
    }
    if (ALWAYS_ON_AUDIO_VIDEO_MODELS.has(normalized) && requestedGenerateAudio === false) {
      return { handled: true, value: undefined };
    }
  }
  return { handled: false, value: requestedGenerateAudio };
}

export type CloudVideoImageRole = 'first_frame' | 'last_frame' | 'reference';

export interface CloudVideoImageInput {
  role: CloudVideoImageRole;
  key?: string;
}

const REFERENCE_PREFERRING_VIDEO_MODES = new Set([
  'reference-to-video',
  'omni-reference',
  'video-to-video',
  'video-extend',
]);

/**
 * Reconciles video image & video inputs against AMR `/v1/media/videos/tasks` global wire rules:
 * AMR strictly forbids mixing `first_frame`/`last_frame` with `reference` images or `videos`.
 *
 * Driven purely by live AMR `capabilities.maxInputImages` and node `mode` (zero model hardcoding):
 * 1. Deduplicates identical assets (preferring frame role over redundant reference).
 * 2. When no conflict exists, preserves roles and caps image count to `maxInputImages`.
 * 3. When both frame role(s) and reference/video inputs exist:
 *    - If `videos` are present or `mode` prefers reference/V2V/extend -> promotes all images to `reference`.
 *    - Else if there is NO `last_frame` and the model publishes `maxInputImages > 2` (multi-ref capable) ->
 *      promotes `first_frame` to `reference` (placed first) so keyframe + style/character refs all survive.
 *    - Else (explicit first+last frame transition, or frame-only model with `maxInputImages <= 2`) ->
 *      preserves frame roles (`first_frame` / `last_frame`) and drops conflicting `reference` images & `videos`.
 */
export function reconcileCloudVideoMediaInputs<
  TImage extends CloudVideoImageInput,
  TVideo = unknown,
>(
  images: readonly TImage[],
  videos: readonly TVideo[],
  opts?: {
    mode?: string;
    maxInputImages?: number;
  },
): { images: TImage[]; videos: TVideo[]; hasFrameInput: boolean } {
  const maxImages =
    typeof opts?.maxInputImages === 'number' && Number.isInteger(opts.maxInputImages) && opts.maxInputImages >= 0
      ? opts.maxInputImages
      : undefined;
  const cap = <T>(list: T[]): T[] => (maxImages !== undefined ? list.slice(0, maxImages) : list);

  // 1. Deduplicate by asset key, letting first_frame/last_frame supersede a duplicate reference.
  const deduped: TImage[] = [];
  const keyToIndex = new Map<string, number>();
  for (const img of images) {
    if (!img.key) {
      deduped.push(img);
      continue;
    }
    const existingIdx = keyToIndex.get(img.key);
    if (existingIdx === undefined) {
      keyToIndex.set(img.key, deduped.length);
      deduped.push(img);
    } else if (
      deduped[existingIdx].role === 'reference'
      && (img.role === 'first_frame' || img.role === 'last_frame')
    ) {
      deduped[existingIdx] = img;
    }
  }

  const frames = deduped.filter(img => img.role === 'first_frame' || img.role === 'last_frame');
  const refs = deduped.filter(img => img.role === 'reference');
  const hasLastFrame = frames.some(img => img.role === 'last_frame');
  const hasConflict = frames.length > 0 && (refs.length > 0 || videos.length > 0);

  if (!hasConflict) {
    const finalImages = cap(deduped);
    const hasFrameInput = finalImages.some(img => img.role === 'first_frame' || img.role === 'last_frame');
    return { images: finalImages, videos: [...videos], hasFrameInput };
  }

  const normMode = (opts?.mode ?? '').trim().toLowerCase();
  const promoteAllToReference =
    videos.length > 0
    || REFERENCE_PREFERRING_VIDEO_MODES.has(normMode)
    || (!hasLastFrame && maxImages !== undefined && maxImages > 2);

  if (promoteAllToReference) {
    // Keep first_frame leading the reference array so shot composition stays anchored.
    const ordered: TImage[] = [
      ...frames.map(img => ({ ...img, role: 'reference' as const })),
      ...refs,
    ];
    return { images: cap(ordered), videos: [...videos], hasFrameInput: false };
  }

  const finalFrames = cap(frames);
  return {
    images: finalFrames,
    videos: [],
    hasFrameInput: finalFrames.length > 0,
  };
}

/**
 * Defense-in-depth Layer 2 (pre-billing, synchronous HTTP 400):
 * Dynamically adapts a cloud video submission JSON body based on AMR's synchronous 400
 * validation error message so future model schema changes or unexpected role/param rules
 * self-heal without billing or hardcoded model allowlists.
 */
export function adaptVideoBodyFromAmrError(bodyStr: string, errorMessage: string): string | null {
  if (!errorMessage.trim()) return null;
  let parsed: Record<string, unknown>;
  try {
    const raw = JSON.parse(bodyStr);
    if (!isRecord(raw)) return null;
    parsed = raw;
  } catch {
    return null;
  }

  const lower = errorMessage.toLowerCase();
  const next: Record<string, unknown> = { ...parsed };
  let changed = false;

  // 1. Mixed frame + reference/video conflict
  if (
    /first_frame.*cannot be combined|last_frame.*cannot be combined|cannot be combined with reference/i.test(errorMessage)
    && Array.isArray(parsed.images)
  ) {
    const imgs = (parsed.images as Array<Record<string, unknown>>)
      .filter(isRecord)
      .map(item => ({
        ...item,
        role: (item.role === 'first_frame' || item.role === 'last_frame' ? item.role : 'reference') as CloudVideoImageRole,
        key: typeof item.asset_id === 'string' ? item.asset_id : undefined,
      }));
    const vids = Array.isArray(parsed.videos) ? parsed.videos : [];
    const hasLast = imgs.some(i => i.role === 'last_frame');
    // Prefer promoting to all-reference when videos exist or only first_frame + refs exist;
    // preserve explicit first+last frames otherwise.
    const reconciled = reconcileCloudVideoMediaInputs(imgs, vids, {
      mode: vids.length > 0 || !hasLast ? 'reference-to-video' : 'first-last-frame',
    });
    next.images = reconciled.images.map(({ key: _k, ...rest }) => rest);
    if (reconciled.videos.length > 0) next.videos = reconciled.videos;
    else delete next.videos;
    changed = true;
  }

  // 2. Model rejected `reference` image role (frame-only model whose catalog lacked max_input_images <= 2)
  if (
    !changed
    && /reference.*not supported|does not support reference|unsupported.*role.*reference/i.test(errorMessage)
    && Array.isArray(parsed.images)
    && parsed.images.length > 0
  ) {
    const first = parsed.images.find(isRecord);
    if (first && typeof first.asset_id === 'string') {
      next.images = [{ asset_id: first.asset_id, role: 'first_frame' }];
      delete next.videos;
      changed = true;
    }
  }

  // 3. Too many input images (e.g. "at most 2 images" / "max_input_images: 2")
  if (!changed && Array.isArray(parsed.images)) {
    const limitMatch = /(?:at most|max(?:imum)?|up to|limit(?:ed)? to|max_input_images\s*[:=]?)\s*(\d+)\s*(?:input\s*)?images?/i.exec(errorMessage);
    if (limitMatch) {
      const limit = Number(limitMatch[1]);
      if (Number.isInteger(limit) && limit >= 1 && parsed.images.length > limit) {
        next.images = parsed.images.slice(0, limit);
        changed = true;
      }
    }
  }

  // 4. Unsupported generate_audio parameter or value
  if ('generate_audio' in next && /generate_audio|audio.*not supported|unsupported.*audio/i.test(errorMessage)) {
    delete next.generate_audio;
    changed = true;
  }

  // 5. Ratio rejected when frame inputs are attached (or must be omitted / adaptive),
  //    or conversely required when omitted on a future provider.
  if (
    'ratio' in next
    && (
      (lower.includes('ratio')
        && (lower.includes('first_frame') || lower.includes('last_frame') || lower.includes('adaptive') || lower.includes('not supported') || lower.includes('unsupported') || lower.includes('invalid')))
      || (!changed && Array.isArray(parsed.images) && parsed.images.length > 0 && /invalid_request|check the request parameters/i.test(errorMessage))
    )
  ) {
    if (lower.includes('adaptive') && next.ratio !== 'adaptive') {
      next.ratio = 'adaptive';
    } else {
      delete next.ratio;
    }
    changed = true;
  } else if (
    !('ratio' in next)
    && lower.includes('ratio')
    && /(required|missing|must be)/i.test(errorMessage)
  ) {
    next.ratio = 'adaptive';
    changed = true;
  }

  // 6. Resolution rejected with supported list in message (e.g. "supported resolutions: 480p, 1080p")
  if (typeof next.resolution === 'string' && lower.includes('resolution')) {
    const matches = [...errorMessage.matchAll(/\b(\d{3,4}p|\d+k)\b/gi)]
      .map(m => m[1])
      .filter(r => r.toLowerCase() !== String(next.resolution).toLowerCase());
    if (matches.length > 0) {
      const snapped = resolveCloudVideoResolution(String(next.resolution), { resolutions: [...new Set(matches)] });
      if (snapped && snapped.toLowerCase() !== String(next.resolution).toLowerCase()) {
        next.resolution = snapped;
        changed = true;
      }
    }
  }

  // 7. Unsupported video reference input on a model that does not accept `videos`
  if (
    !changed
    && Array.isArray(parsed.videos)
    && parsed.videos.length > 0
    && /videos?.*(?:not supported|unsupported)|does not support.*videos?/i.test(errorMessage)
  ) {
    delete next.videos;
    changed = true;
  }

  if (!changed) return null;
  const serialized = JSON.stringify(next);
  return serialized === bodyStr ? null : serialized;
}
