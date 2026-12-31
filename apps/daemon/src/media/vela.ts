import { copyFile, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { IMAGE_MODELS, VIDEO_MODELS, type MediaModel } from './models.js';
import { readVelaCredentialRevision } from '../integrations/vela.js';
import {
  runVelaCommand,
  velaCommandStderr,
  velaCommandStdout,
  velaWorkspaceCommandOptions,
} from '../integrations/vela-command.js';

type VelaCommandRunner = typeof runVelaCommand;
type ProgressFn = (message: string) => void;

export type VelaMediaImageRef = {
  abs: string;
};

export interface VelaImageRenderInput {
  aspect: string | undefined;
  /** True when `aspect` came from the caller rather than `defaultAspectFor(surface)`. */
  aspectExplicit?: boolean;
  imageRefs: VelaMediaImageRef[];
  model: string;
  prompt: string;
  /**
   * Published quality tier the caller asked for, or undefined when they did
   * not ask. Undefined must stay undefined all the way to the command line:
   * omitting `--quality` is how the server's own default tier (the cheapest
   * one the model publishes) stays in charge. Inventing a tier here would
   * silently re-price every unqualified request.
   */
  quality: string | undefined;
  /**
   * Published output resolution the caller asked for, or undefined to let the
   * model's default profile decide. Vela's CLI refuses a resolution without an
   * aspect ratio, so this only takes effect alongside `aspect`.
   */
  resolution: string | undefined;
  wireModel: string;
  workspaceId: string | undefined;
}

/**
 * Video shares the image input shape, validating `aspect`, `length`,
 * `resolution`, and input image count against the published video capabilities.
 */
export interface VelaVideoRenderInput extends VelaImageRenderInput {
  length: number | undefined;
  onProgress: ProgressFn | undefined;
}

export interface VelaRenderResult {
  bytes: Buffer;
  providerNote: string;
  suggestedExt?: string;
}

type JsonRecord = Record<string, unknown>;

const VELA_IMAGE_TIMEOUT_MS = 330_000;
const VELA_MODELS_TIMEOUT_MS = 30_000;
const VELA_CATALOGUE_CACHE_TTL_MS = 5 * 60_000;
const VELA_VIDEO_SUBMIT_TIMEOUT_MS = 330_000;
const DEFAULT_VELA_VIDEO_POLL_COMMAND_TIMEOUT_MS = 90_000;
const DEFAULT_VELA_VIDEO_POLL_INTERVAL_MS = 5_000;
const DEFAULT_VELA_VIDEO_TOTAL_TIMEOUT_MS = 15 * 60_000;
const VELA_MAX_INPUT_IMAGES = 5;
const VELA_VIDEO_RATIOS = new Set(['16:9', '9:16', '1:1']);

type VelaVideoFrameRatioRule = 'frame-image-adaptive' | 'frame-image-adaptive-only';

// `vela media models` publishes limits but not the conditional ratio rules
// from each video model's schema, so mirror the live catalog's rules here
// (public media catalog schemas, 2026-12-18). Frame-ratio models require
// `ratio: "adaptive"` when a first_frame/last_frame image is attached;
// frame-only models additionally reject `adaptive` without a frame image.
const VELA_VIDEO_FRAME_RATIO_RULE_BY_MODEL: Partial<Record<string, VelaVideoFrameRatioRule>> = {
  'doubao-seedance-2-5-260628': 'frame-image-adaptive',
  'doubao-seedance-2-5-flash-261115': 'frame-image-adaptive',
  'doubao-seedance-2-6-261215': 'frame-image-adaptive',
  'kling-4.5-preview': 'frame-image-adaptive-only',
  'wan-2.7': 'frame-image-adaptive',
};

/** The installed local media runtime predates Vela's media command surface. */
export const VELA_MEDIA_CLI_INCOMPATIBLE_CODE = 'MEDIA_CLI_INCOMPATIBLE';

const VELA_MEDIA_COMMAND_MISSING_RE =
  /unknown command\s+["'](?:media|image|video)["']\s+for\s+["']vela["']/i;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseJsonObject(stdout: string, command: string): JsonRecord {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error(`Vela ${command} returned no JSON output`);
  }
  try {
    const value: unknown = JSON.parse(trimmed);
    if (!isRecord(value)) {
      throw new Error('expected a JSON object');
    }
    return value;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Vela ${command} returned invalid JSON: ${detail}`);
  }
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function submittedImageTaskIdFromPollingFailure(
  error: unknown,
): string | undefined {
  const match = velaCommandStderr(error).match(
    /(?:^|\r?\n)Error: perform media request GET \/api\/v1\/media\/images\/tasks\/(mit_[A-Za-z0-9_-]+):/,
  );
  return match?.[1];
}

function positiveIntegerFromEnv(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function wireModelForVela(model: string, wireModel: string): string {
  // A configured OD alias is already the provider-facing wire name. Only
  // remove the catalogue namespace when the alias layer left the id intact.
  if (wireModel !== model) return wireModel;
  return model.startsWith('vela/') ? model.slice('vela/'.length) : model;
}

function extensionForImageMime(mime: string): string {
  if (mime === 'image/jpeg') return '.jpg';
  if (mime === 'image/webp') return '.webp';
  if (mime === 'image/png') return '.png';
  throw new Error(`Vela image returned unsupported mime_type ${mime}`);
}

async function readNonEmptyOutput(outputPath: string, label: string): Promise<Buffer> {
  let outputStat;
  try {
    outputStat = await stat(outputPath);
  } catch {
    throw new Error(`Vela ${label} did not write the requested output file`);
  }
  if (!outputStat.isFile() || outputStat.size <= 0) {
    throw new Error(`Vela ${label} wrote an empty output file`);
  }
  return readFile(outputPath);
}

function assertInputImageCount(imageRefs: VelaMediaImageRef[]): void {
  if (imageRefs.length > VELA_MAX_INPUT_IMAGES) {
    throw new Error(
      `Vela media accepts at most ${VELA_MAX_INPUT_IMAGES} input images; received ${imageRefs.length}`,
    );
  }
}

async function stageInputImages(
  imageRefs: VelaMediaImageRef[],
  tempDir: string,
): Promise<VelaMediaImageRef[]> {
  return Promise.all(imageRefs.map(async (image, index) => {
    // Vela CLI may downscale oversized references in place before upload. A
    // project file is user data and also participates in the daemon's artifact
    // diff, so never let a transport optimization mutate the source or make an
    // untouched reference appear as this run's output.
    const extension = path.extname(image.abs);
    const staged = path.join(tempDir, `input-${index + 1}${extension}`);
    await copyFile(image.abs, staged);
    return { abs: staged };
  }));
}

// One (aspect_ratio, resolution) pair from the model's published output
// profiles. Vela publishes these per model and per request kind, and its CLI
// requires both halves together -- an aspect ratio alone is not a request.
interface VelaImageOutputProfile {
  aspectRatio: string;
  resolution: string;
}

interface VelaPublishedImageCapabilities {
  profiles: VelaImageOutputProfile[];
  defaultAspectRatio: string | null;
  defaultResolution: string | null;
  /**
   * The tiers this model publishes, or null when it publishes no quality
   * capability at all. Null and empty mean different things: only some models
   * are tiered (today just gpt-image-2), and asking an untiered model for a
   * tier is rejected by both the CLI and the server.
   */
  qualityValues: string[] | null;
  editsSupported: boolean | null;
  maxInputImages: number | null;
}

function parsePublishedProfiles(
  stdout: string,
  model: string,
  edits: boolean,
): VelaPublishedImageCapabilities | null {
  const response = parseJsonObject(stdout, 'media models');
  const models = Array.isArray(response.models) ? response.models : [];
  const entry = models.find(
    (item): item is JsonRecord =>
      isRecord(item) && item.model === model && item.kind === 'image' && item.enabled !== false,
  );
  if (!entry) return null;
  const capabilities = isRecord(entry.capabilities) ? entry.capabilities : null;
  const editsSupported =
    capabilities && typeof capabilities.edits === 'boolean' ? capabilities.edits : null;
  const maxInputImages =
    capabilities &&
    typeof capabilities.max_input_images === 'number' &&
    Number.isInteger(capabilities.max_input_images) &&
    capabilities.max_input_images >= 0
      ? capabilities.max_input_images
      : null;
  // Quality is published per model, not per request kind, so it is read from
  // the capability root rather than from the generations/edits envelope.
  const qualityValues = capabilities && isRecord(capabilities.quality)
    ? (Array.isArray(capabilities.quality.values) ? capabilities.quality.values : [])
        .map((value) => nonEmptyString(value))
        .filter((value): value is string => value != null)
    : null;
  const byRequestKind = capabilities && isRecord(capabilities.profiles) ? capabilities.profiles : null;
  const envelope = byRequestKind?.[edits ? 'edits' : 'generations'];
  const profiles: VelaImageOutputProfile[] = [];
  if (isRecord(envelope)) {
    const rawProfiles = Array.isArray(envelope.profiles) ? envelope.profiles : [];
    for (const item of rawProfiles) {
      if (!isRecord(item)) continue;
      const aspectRatio = nonEmptyString(item.aspect_ratio);
      const resolution = nonEmptyString(item.resolution);
      if (aspectRatio && resolution) profiles.push({ aspectRatio, resolution });
    }
  }
  const defaultAspectRatio =
    isRecord(envelope) && isRecord(envelope.default)
      ? nonEmptyString(envelope.default.aspect_ratio)
      : null;
  const fallback =
    isRecord(envelope) && isRecord(envelope.default)
      ? nonEmptyString(envelope.default.resolution)
      : null;
  return {
    profiles,
    defaultAspectRatio,
    defaultResolution: fallback,
    qualityValues,
    editsSupported,
    maxInputImages,
  };
}

/**
 * Match a requested value against the catalogue without caring about case, and
 * answer with the catalogue's own spelling.
 *
 * Vela publishes `2K` and `high`; a caller who writes `2k` or `HIGH` means the
 * same thing, and there is no published value that differs only by case for
 * the two to collide over. Rejecting on case alone spends a round trip (and a
 * retry) teaching the caller to shift a letter. What goes on the wire is
 * always the published spelling, never the caller's.
 */
function matchPublishedValue(
  requested: string,
  published: readonly string[],
): string | undefined {
  const folded = requested.toLowerCase();
  return published.find((value) => value.toLowerCase() === folded);
}

/**
 * Turn a requested tier into the `--quality` argument, or into nothing.
 *
 * Three outcomes, and the difference matters for billing: an unqualified
 * request sends no flag and is priced at the model's own default tier; a
 * request for a tier the model publishes sends it verbatim; a request the
 * model cannot honour fails here, before it costs anything, with the tiers it
 * does publish.
 */
function qualityArgs(
  requested: string | undefined,
  published: VelaPublishedImageCapabilities,
  wireModel: string,
): string[] {
  const tier = requested?.trim();
  if (!tier) return [];
  if (!published.qualityValues) {
    throw new Error(
      `Vela model ${wireModel} does not publish a quality capability, so quality ${tier} cannot be requested`,
    );
  }
  const publishedTier = matchPublishedValue(tier, published.qualityValues);
  if (!publishedTier) {
    throw new Error(
      `Vela model ${wireModel} does not publish quality ${tier}; supported: ${published.qualityValues.join(', ')}`,
    );
  }
  return ['--quality', publishedTier];
}

// Vela owns which shapes and tiers a model can actually deliver, so read the
// published capabilities per request instead of caching a copy here: a
// catalogue that gained or lost one must take effect immediately, and one
// extra CLI call is nothing beside the generation it precedes.
async function fetchPublishedImageCapabilities(
  input: VelaImageRenderInput,
  edits: boolean,
  wireModel: string,
  runCommand: VelaCommandRunner,
): Promise<VelaPublishedImageCapabilities | null> {
  let stdout: string;
  try {
    stdout = await runCommand(['media', 'models', '--json'], {
      ...velaWorkspaceCommandOptions(input.workspaceId),
      timeoutMs: VELA_MODELS_TIMEOUT_MS,
    });
  } catch (error) {
    throw velaMediaErrorFromFailure(error, 'media models') ?? error;
  }
  return parsePublishedProfiles(stdout, wireModel, edits);
}

/**
 * Pick the (aspect ratio, resolution) pair to request, or undefined to send no
 * output flags at all and leave the server's default profile in charge.
 *
 * Vela's CLI treats the pair as one indivisible request, so a caller who names
 * only a shape still has to be given a resolution. Which one they get is a
 * pricing decision: the model's own default tier is the only choice that keeps
 * an unqualified request costing what an unqualified request costs.
 */
function selectImageOutputProfile(
  published: VelaPublishedImageCapabilities | null,
  aspect: string | undefined,
  aspectExplicit: boolean,
  requestedResolution: string | undefined,
  wireModel: string,
): VelaImageOutputProfile | undefined {
  const effectiveAspect = aspectExplicit ? aspect : undefined;
  if (!effectiveAspect && !requestedResolution) {
    if (!aspect || !published || published.profiles.length === 0) return undefined;
    // Implicit default aspect (`1:1`) keeps existing CLI output shape when published,
    // or falls back to the catalogue default when the model only publishes other ratios.
    const defaultAspect = published.profiles.some((p) => p.aspectRatio === aspect)
      ? aspect
      : published.defaultAspectRatio ?? published.profiles[0]!.aspectRatio;
    const matching = published.profiles.filter((p) => p.aspectRatio === defaultAspect);
    return matching.find((p) => p.resolution === published.defaultResolution) ?? matching[0];
  }
  if (!published || published.profiles.length === 0) {
    const requested = effectiveAspect ? `aspect ${effectiveAspect}` : `resolution ${requestedResolution}`;
    throw new Error(
      `Vela model ${wireModel} does not publish output profiles, so ${requested} cannot be requested`,
    );
  }
  if (!effectiveAspect && requestedResolution) {
    const supported = [...new Set(published.profiles.map((profile) => profile.resolution))];
    const publishedResolution = matchPublishedValue(requestedResolution, supported);
    if (!publishedResolution) {
      throw new Error(
        `Vela model ${wireModel} does not publish resolution ${requestedResolution}; supported: ${supported.join(', ')}`,
      );
    }
    const matchingByRes = published.profiles.filter((profile) => profile.resolution === publishedResolution);
    return matchingByRes.find((profile) => profile.aspectRatio === published.defaultAspectRatio) ?? matchingByRes[0];
  }
  const matching = published.profiles.filter((profile) => profile.aspectRatio === effectiveAspect);
  if (matching.length === 0) {
    const supported = [...new Set(published.profiles.map((profile) => profile.aspectRatio))];
    throw new Error(
      `Vela model ${wireModel} does not publish aspect ${effectiveAspect}; supported: ${supported.join(', ')}`,
    );
  }
  if (requestedResolution) {
    const supported = matching.map((profile) => profile.resolution);
    const publishedResolution = matchPublishedValue(requestedResolution, supported);
    const exact = matching.find((profile) => profile.resolution === publishedResolution);
    if (!exact) {
      throw new Error(
        `Vela model ${wireModel} does not publish resolution ${requestedResolution} at aspect ${aspect}; supported: ${supported.join(', ')}`,
      );
    }
    return exact;
  }
  // Several resolutions can share one aspect ratio. Prefer the one the model
  // defaults to, so asking only for a shape does not silently change quality
  // tier or price relative to an unqualified request.
  const preferred = matching.find((profile) => profile.resolution === published.defaultResolution);
  return preferred ?? matching[0];
}

function videoTaskError(task: JsonRecord): string {
  const raw = task.error;
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (raw == null) return 'no provider error was returned';
  try {
    return JSON.stringify(raw);
  } catch {
    return String(raw);
  }
}

function wait(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

export async function renderVelaImage(
  input: VelaImageRenderInput,
  runCommand: VelaCommandRunner = runVelaCommand,
): Promise<VelaRenderResult> {
  assertInputImageCount(input.imageRefs);
  const wireModel = wireModelForVela(input.model, input.wireModel);
  const edits = input.imageRefs.length > 0;
  const requestedAspect = input.aspect?.trim() || undefined;
  const aspectExplicit = input.aspectExplicit ?? Boolean(requestedAspect);
  const requestedResolution = input.resolution?.trim() || undefined;
  const requestedQuality = input.quality?.trim();
  const isStaticVelaImage = IMAGE_MODELS.some(
    (model) => model.provider === 'vela' && (model.id === input.model || model.id === `vela/${input.model}`),
  );
  // Read live capabilities whenever parameters, image editing, or a dynamic
  // catalogue model are in play; unqualified static requests stay single-spawn.
  const needsCatalogue = Boolean(
    (aspectExplicit && requestedAspect) || requestedResolution || requestedQuality || edits || !isStaticVelaImage,
  );
  const published = needsCatalogue
    ? await fetchPublishedImageCapabilities(input, edits, wireModel, runCommand)
    : null;
  if (needsCatalogue && !published) {
    throw new Error(
      `Vela model ${wireModel} is not in the published image catalogue${requestedQuality ? `, so quality ${requestedQuality} cannot be requested` : ''}`,
    );
  }
  if (edits && published) {
    if (published.editsSupported === false) {
      throw new Error(`Vela model ${wireModel} does not support image editing`);
    }
    if (published.maxInputImages !== null && input.imageRefs.length > published.maxInputImages) {
      throw new Error(
        `Vela model ${wireModel} accepts at most ${published.maxInputImages} input image(s); received ${input.imageRefs.length}`,
      );
    }
  }
  const profile = selectImageOutputProfile(
    published,
    requestedAspect,
    aspectExplicit,
    requestedResolution,
    wireModel,
  );
  const quality = requestedQuality && published
    ? qualityArgs(requestedQuality, published, wireModel)
    : [];
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'open-design-vela-image-'));
  const outputPath = path.join(tempDir, 'result.bin');
  try {
    const stagedImageRefs = await stageInputImages(input.imageRefs, tempDir);
    const command = edits ? 'edit' : 'gen';
    const args = [
      'image',
      command,
      '--model',
      wireModel,
      '--prompt',
      input.prompt,
      ...stagedImageRefs.flatMap((image) => ['--image', image.abs]),
      ...(profile
        ? ['--aspect-ratio', profile.aspectRatio, '--resolution', profile.resolution]
        : []),
      ...quality,
      '--output',
      outputPath,
      '--json',
    ];
    let stdout: string;
    try {
      stdout = await runCommand(args, {
        ...velaWorkspaceCommandOptions(input.workspaceId),
        timeoutMs: VELA_IMAGE_TIMEOUT_MS,
      });
    } catch (error) {
      // A refused request is a verdict the user can act on, so it must reach
      // them as one. Decode it before transport recovery so a provider verdict
      // can never be mistaken for a retryable polling failure.
      const providerError = velaMediaErrorFromFailure(error, `image ${command}`);
      if (providerError) throw providerError;

      const submittedTaskId = submittedImageTaskIdFromPollingFailure(error);
      if (!submittedTaskId) throw error;

      // `vela image gen --wait` has already submitted (and potentially charged)
      // the remote task before its status GET can time out. Resume that exact
      // task instead of calling `gen` again, which avoids duplicate work and
      // duplicate billing while tolerating a transient poll failure.
      try {
        stdout = await runCommand(
          [
            'image',
            'get',
            submittedTaskId,
            '--wait',
            '--output',
            outputPath,
            '--json',
          ],
          {
            ...velaWorkspaceCommandOptions(input.workspaceId),
            timeoutMs: VELA_IMAGE_TIMEOUT_MS,
          },
        );
      } catch (recoveryError) {
        throw velaMediaErrorFromFailure(recoveryError, 'image get') ?? recoveryError;
      }
    }
    const asset = parseJsonObject(stdout, `image ${command}`);
    const assetId = nonEmptyString(asset.asset_id);
    const status = nonEmptyString(asset.status);
    const kind = nonEmptyString(asset.kind);
    const mime = nonEmptyString(asset.mime_type);
    if (!assetId) throw new Error(`Vela image ${command} response is missing asset_id`);
    if (status !== 'ready') {
      throw new Error(`Vela image ${command} returned non-ready asset status ${status ?? 'missing'}`);
    }
    if (kind !== 'image') {
      throw new Error(`Vela image ${command} returned unexpected kind ${kind ?? 'missing'}`);
    }
    if (!mime?.startsWith('image/')) {
      throw new Error(`Vela image ${command} returned invalid mime_type ${mime ?? 'missing'}`);
    }
    const bytes = await readNonEmptyOutput(outputPath, `image ${command}`);
    return {
      bytes,
      // The tier is part of what the user was charged for, so name it when it
      // was chosen and say so plainly when the server's default decided.
      providerNote: `vela/${wireModel} · ${
        profile ? `${profile.aspectRatio} ${profile.resolution}` : 'model default profile'
      } · ${requestedQuality ?? 'model default quality'} · ${bytes.length} bytes`,
      suggestedExt: extensionForImageMime(mime),
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

/**
 * The stable, provider-neutral code Vela publishes when a content-safety
 * policy refused an image request. It is the same string at every layer from
 * the provider adapter through the API and the CLI, which is what makes it
 * safe to key product behaviour on.
 */
export const VELA_SAFETY_REJECTION_CODE = 'safety_rejection';

/**
 * Optional, non-authoritative hint about what a safety policy objected to.
 * Absent whenever the upstream supplier could not prove it — callers must then
 * fall back to naming both possibilities rather than picking one.
 */
export type VelaSafetySubject = 'prompt' | 'input_image' | 'output_image';

const VELA_SAFETY_SUBJECTS: readonly string[] = [
  'prompt',
  'input_image',
  'output_image',
];

/**
 * A Vela media failure that arrived with a machine-readable verdict rather
 * than only a human sentence.
 *
 * `code` is carried on the error itself because the media task route copies
 * `err.code` straight into the persisted task snapshot; that is what lets the
 * web client render a definite explanation instead of depending on the agent
 * to repeat one correctly.
 */
export class VelaMediaError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly billingReason?: string;
  readonly rechargeUrl?: string;
  readonly subject: VelaSafetySubject | undefined;
  readonly retryable: boolean | undefined;

  constructor(
    message: string,
    detail: {
      code: string;
      status?: number;
      billingReason?: string;
      rechargeUrl?: string;
      subject?: VelaSafetySubject | undefined;
      retryable?: boolean | undefined;
    },
  ) {
    super(message);
    this.name = 'VelaMediaError';
    this.code = detail.code;
    if (detail.status !== undefined) this.status = detail.status;
    if (detail.billingReason) this.billingReason = detail.billingReason;
    if (detail.rechargeUrl) this.rechargeUrl = detail.rechargeUrl;
    this.subject = detail.subject;
    this.retryable = detail.retryable;
  }
}

function safetySubject(value: unknown): VelaSafetySubject | undefined {
  return typeof value === 'string' && VELA_SAFETY_SUBJECTS.includes(value)
    ? (value as VelaSafetySubject)
    : undefined;
}

/**
 * Rebuild a structured failure from a rejected `vela image --json` run.
 *
 * Returns undefined for every failure that carried no task JSON — a CLI
 * validation error, a crash, a timeout — so those keep their existing generic
 * handling. An unrecognised or absent `code` is deliberately NOT promoted to a
 * safety rejection: mislabelling an outage as a policy refusal would send a
 * user off to rewrite a prompt that was never the problem.
 */
export function velaMediaErrorFromFailure(
  error: unknown,
  label: string,
): VelaMediaError | undefined {
  const commandMessage = error instanceof Error ? error.message : '';
  if (VELA_MEDIA_COMMAND_MISSING_RE.test(commandMessage)) {
    return new VelaMediaError(
      'the local media runtime is too old; update it and try again',
      {
        code: VELA_MEDIA_CLI_INCOMPATIBLE_CODE,
        retryable: false,
      },
    );
  }
  const stdout = velaCommandStdout(error).trim();
  if (!stdout) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || !isRecord(parsed.error)) return undefined;
  const code = nonEmptyString(parsed.error.code);
  if (!code) return undefined;
  const message = nonEmptyString(parsed.error.message);
  const retryable =
    typeof parsed.error.retryable === 'boolean' ? parsed.error.retryable : undefined;
  return new VelaMediaError(message ?? `Vela ${label} failed with ${code}`, {
    code,
    ...(typeof parsed.error.statusCode === 'number' ? { status: parsed.error.statusCode } : {}),
    ...(typeof parsed.error.billingReason === 'string' ? { billingReason: parsed.error.billingReason } : {}),
    ...(typeof parsed.error.rechargeUrl === 'string' ? { rechargeUrl: parsed.error.rechargeUrl } : {}),
    subject: safetySubject(parsed.error.subject),
    retryable,
  });
}

export async function renderVelaVideo(
  input: VelaVideoRenderInput,
  runCommand: VelaCommandRunner = runVelaCommand,
): Promise<VelaRenderResult> {
  if (input.length != null && (!Number.isInteger(input.length) || input.length <= 0)) {
    throw new Error(`Vela video duration must be a positive integer; received ${input.length}`);
  }

  const wireModel = wireModelForVela(input.model, input.wireModel);
  let { snapshot, fromCache } = await fetchVelaMediaCatalogueSnapshot(
    { workspaceId: input.workspaceId },
    runCommand,
  );
  let modelEntry = snapshot.videoEntries.find((entry) => entry.model === wireModel);
  if (!modelEntry && fromCache) {
    ({ snapshot } = await fetchVelaMediaCatalogueSnapshot(
      { workspaceId: input.workspaceId, forceRefresh: true },
      runCommand,
    ));
    modelEntry = snapshot.videoEntries.find((entry) => entry.model === wireModel);
  }
  if (!modelEntry) {
    throw new VelaMediaError(`unknown or unavailable video model: ${wireModel}; no generation was submitted`, {
      code: 'MEDIA_MODEL_UNAVAILABLE', retryable: false,
    });
  }

  const maxImages = modelEntry.maxInputImages ?? VELA_MAX_INPUT_IMAGES;
  if (input.imageRefs.length > maxImages) {
    throw new Error(
      `Vela model ${wireModel} accepts at most ${maxImages} input image(s); received ${input.imageRefs.length}`,
    );
  }

  const hasFrameImage = input.imageRefs.length > 0;
  if (modelEntry.frameInputsOnly && input.imageRefs.length > 1) {
    throw new Error(
      `Vela video model ${wireModel} accepts only first-frame/last-frame images, not reference images; last-frame input is not yet supported, so pass at most one image as the first frame.`,
    );
  }

  const requestedAspect = input.aspect?.trim() || undefined;
  const aspectExplicit = input.aspectExplicit ?? Boolean(requestedAspect);
  let matchedRatio: string | undefined;
  if (aspectExplicit && requestedAspect) {
    const allowedRatios = modelEntry.ratios ?? [...VELA_VIDEO_RATIOS];
    matchedRatio = matchPublishedValue(requestedAspect, allowedRatios);
    if (!matchedRatio) {
      throw new Error(
        `Vela video model ${wireModel} does not support aspect ratio ${requestedAspect}; supported: ${allowedRatios.join(', ')}`,
      );
    }
    const frameRatioRule = VELA_VIDEO_FRAME_RATIO_RULE_BY_MODEL[wireModel];
    if (hasFrameImage && matchedRatio !== 'adaptive' && frameRatioRule) {
      throw new Error(
        `Vela video model ${wireModel} requires ratio adaptive when a frame image is attached; omit --aspect or pass --aspect adaptive (received ${requestedAspect})`,
      );
    }
    if (
      !hasFrameImage
      && matchedRatio === 'adaptive'
      && frameRatioRule === 'frame-image-adaptive-only'
    ) {
      throw new Error(
        `Vela video model ${wireModel} only accepts ratio adaptive with a frame image; supported: ${allowedRatios.filter((ratio) => ratio !== 'adaptive').join(', ')}`,
      );
    }
  }

  if (input.length != null) {
    if (!modelEntry.durations) {
      throw new Error(`Vela video catalogue has no usable durations for model ${wireModel}; no generation was submitted`);
    }
    if (!modelEntry.durations.includes(input.length)) {
      throw new Error(
        `Vela video model ${wireModel} does not support duration ${input.length}s; supported: ${modelEntry.durations.join(', ')}`,
      );
    }
  }

  const requestedResolution = input.resolution?.trim() || undefined;
  let matchedResolution: string | undefined;
  if (requestedResolution) {
    if (!modelEntry.resolutions || modelEntry.resolutions.length === 0) {
      throw new Error(
        `Vela video model ${wireModel} does not publish supported resolutions, so resolution ${requestedResolution} cannot be requested`,
      );
    }
    matchedResolution = matchPublishedValue(requestedResolution, modelEntry.resolutions);
    if (!matchedResolution) {
      throw new Error(
        `Vela video model ${wireModel} does not support resolution ${requestedResolution}; supported: ${modelEntry.resolutions.join(', ')}`,
      );
    }
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'open-design-vela-video-'));
  const outputPath = path.join(tempDir, 'result.mp4');
  const startedAt = Date.now();
  const pollIntervalMs = positiveIntegerFromEnv(
    'OD_VELA_VIDEO_POLL_INTERVAL_MS',
    DEFAULT_VELA_VIDEO_POLL_INTERVAL_MS,
  );
  const totalTimeoutMs = positiveIntegerFromEnv(
    'OD_VELA_VIDEO_TIMEOUT_MS',
    DEFAULT_VELA_VIDEO_TOTAL_TIMEOUT_MS,
  );
  const pollCommandTimeoutMs = positiveIntegerFromEnv(
    'OD_VELA_VIDEO_POLL_COMMAND_TIMEOUT_MS',
    DEFAULT_VELA_VIDEO_POLL_COMMAND_TIMEOUT_MS,
  );
  let lastStatus = 'submitted';
  try {
    const stagedImageRefs = await stageInputImages(input.imageRefs, tempDir);
    const [firstFrame, ...references] = stagedImageRefs;
    const submitArgs = [
      'video',
      'gen',
      '--model',
      wireModel,
      '--prompt',
      input.prompt,
      ...(matchedRatio ? ['--ratio', matchedRatio] : []),
      ...(matchedResolution ? ['--resolution', matchedResolution] : []),
      ...(input.length == null ? [] : ['--duration', String(input.length)]),
      ...(firstFrame ? ['--first-frame', firstFrame.abs] : []),
      ...references.flatMap((image) => ['--ref', image.abs]),
      '--no-wait',
      '--json',
    ];
    const submitStdout = await runCommand(submitArgs, {
      ...velaWorkspaceCommandOptions(input.workspaceId),
      timeoutMs: VELA_VIDEO_SUBMIT_TIMEOUT_MS,
    }).catch((error: unknown) => {
      throw velaMediaErrorFromFailure(error, 'video gen') ?? error;
    });
    const submitted = parseJsonObject(submitStdout, 'video gen');
    const taskId = nonEmptyString(submitted.task_id);
    if (!taskId) throw new Error('Vela video gen response is missing task_id');
    lastStatus = nonEmptyString(submitted.status) ?? 'queued';
    input.onProgress?.(`Vela video task ${taskId} accepted; polling status ${lastStatus}`);

    while (Date.now() - startedAt < totalTimeoutMs) {
      await wait(Math.min(pollIntervalMs, Math.max(1, totalTimeoutMs - (Date.now() - startedAt))));
      if (Date.now() - startedAt >= totalTimeoutMs) break;

      const pollStdout = await runCommand(
        ['video', 'get', taskId, '--output', outputPath, '--json'],
        {
          ...velaWorkspaceCommandOptions(input.workspaceId),
          timeoutMs: pollCommandTimeoutMs,
        },
      );
      const task = parseJsonObject(pollStdout, 'video get');
      const returnedTaskId = nonEmptyString(task.task_id);
      if (returnedTaskId !== taskId) {
        throw new Error(
          `Vela video get returned unexpected task_id ${returnedTaskId ?? 'missing'} (expected ${taskId})`,
        );
      }
      lastStatus = nonEmptyString(task.status) ?? 'missing';
      const elapsedSeconds = Math.round((Date.now() - startedAt) / 1000);
      input.onProgress?.(`Vela video status ${lastStatus}; elapsed ${elapsedSeconds}s`);

      if (lastStatus === 'succeeded') {
        const bytes = await readNonEmptyOutput(outputPath, 'video get');
        const ratioLabel = matchedRatio ?? modelEntry.defaultRatio ?? 'model default ratio';
        const durationValue = input.length ?? modelEntry.defaultDuration;
        const durationLabel = durationValue != null ? `${durationValue}s` : 'model default duration';
        const resolutionLabel = matchedResolution ?? modelEntry.defaultResolution ?? 'model default resolution';
        return {
          bytes,
          providerNote: `vela/${wireModel} · ${ratioLabel} · ${durationLabel} · ${resolutionLabel} · ${bytes.length} bytes`,
          suggestedExt: '.mp4',
        };
      }
      if (lastStatus === 'failed' || lastStatus === 'cancelled' || lastStatus === 'canceled') {
        throw new Error(`Vela video task ended with status ${lastStatus}: ${videoTaskError(task)}`);
      }
      if (lastStatus !== 'queued' && lastStatus !== 'running') {
        throw new Error(`Vela video task returned unsupported status ${lastStatus}`);
      }
    }

    throw new Error(
      `Vela video task timed out after ${totalTimeoutMs}ms; last status ${lastStatus}`,
    );
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export interface VelaMediaCatalogue {
  image: MediaModel[];
  video: MediaModel[];
}

interface VelaVideoModelEntry {
  model: string;
  durations: number[] | null;
  defaultDuration: number | null;
  ratios: string[] | null;
  defaultRatio: string | null;
  resolutions: string[] | null;
  defaultResolution: string | null;
  maxInputImages: number | null;
  frameInputsOnly: boolean;
  hasAudio: boolean;
}

interface VelaMediaCatalogueSnapshot extends VelaMediaCatalogue {
  videoEntries: VelaVideoModelEntry[];
}

interface CatalogueCacheBucket {
  cache: Map<string, { snapshot: VelaMediaCatalogueSnapshot; fetchedAt: number }>;
  inFlight: Map<string, Promise<VelaMediaCatalogueSnapshot>>;
}

function createCatalogueCacheBucket(): CatalogueCacheBucket {
  return {
    cache: new Map(),
    inFlight: new Map(),
  };
}

const defaultCatalogueCache = createCatalogueCacheBucket();
let customRunnerCatalogueCaches = new WeakMap<VelaCommandRunner, CatalogueCacheBucket>();

export function resetVelaMediaCatalogueCacheForTests(): void {
  defaultCatalogueCache.cache.clear();
  defaultCatalogueCache.inFlight.clear();
  customRunnerCatalogueCaches = new WeakMap();
}

function catalogueBucketFor(runCommand: VelaCommandRunner): CatalogueCacheBucket {
  if (runCommand === runVelaCommand) return defaultCatalogueCache;
  let bucket = customRunnerCatalogueCaches.get(runCommand);
  if (!bucket) {
    bucket = createCatalogueCacheBucket();
    customRunnerCatalogueCaches.set(runCommand, bucket);
  }
  return bucket;
}

function catalogueCacheKey(workspaceId: string | undefined): string {
  let revisionKey = '';
  try {
    revisionKey = JSON.stringify(readVelaCredentialRevision());
  } catch {
    revisionKey = '';
  }
  return `${revisionKey}|${workspaceId?.trim() ?? ''}`;
}

function parsePublishedNumberEnvelope(
  capabilities: JsonRecord | null,
  field: string,
): { values: number[] | null; defaultValue: number | null } {
  const raw = capabilities?.[field];
  const envelope = isRecord(raw) ? raw : null;
  const rawValues = Array.isArray(raw) ? raw : Array.isArray(envelope?.values) ? envelope.values : null;
  if (!rawValues) return { values: null, defaultValue: null };
  const values = [...new Set(
    rawValues.filter((value): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0),
  )];
  if (values.length === 0) return { values: null, defaultValue: null };
  const defaultValue = typeof envelope?.default === 'number' && values.includes(envelope.default)
    ? envelope.default
    : null;
  return { values, defaultValue };
}

function parsePublishedStringEnvelope(
  capabilities: JsonRecord | null,
  field: string,
): { values: string[] | null; defaultValue: string | null } {
  const raw = capabilities?.[field];
  const envelope = isRecord(raw) ? raw : null;
  const rawValues = Array.isArray(raw) ? raw : Array.isArray(envelope?.values) ? envelope.values : null;
  if (!rawValues) return { values: null, defaultValue: null };
  const values = [...new Set(
    rawValues
      .map((value) => nonEmptyString(value))
      .filter((value): value is string => value != null),
  )];
  if (values.length === 0) return { values: null, defaultValue: null };
  const rawDefault = nonEmptyString(envelope?.default);
  const defaultValue = rawDefault ? matchPublishedValue(rawDefault, values) ?? null : null;
  return { values, defaultValue };
}

function parseVelaMediaCatalogueResponse(stdout: string): VelaMediaCatalogueSnapshot {
  const response = parseJsonObject(stdout, 'media models');
  if (!Array.isArray(response.models)) {
    throw new Error('Vela media catalogue is unavailable: missing models');
  }

  const staticImageByWire = new Map(
    IMAGE_MODELS.filter((model) => model.provider === 'vela').map((model) => [
      model.id.replace(/^vela\//, ''),
      model,
    ]),
  );
  const staticVideoByWire = new Map(
    VIDEO_MODELS.filter((model) => model.provider === 'vela').map((model) => [
      model.id.replace(/^vela\//, ''),
      model,
    ]),
  );

  const seenImages = new Set<string>();
  const seenVideos = new Set<string>();
  const image: MediaModel[] = [];
  const video: MediaModel[] = [];
  const videoEntries: VelaVideoModelEntry[] = [];

  for (const entry of response.models) {
    if (!isRecord(entry) || entry.enabled === false) continue;
    const wire = nonEmptyString(entry.model);
    if (!wire) continue;
    const capabilities = isRecord(entry.capabilities) ? entry.capabilities : null;
    const displayName = nonEmptyString(entry.display_name) ?? nonEmptyString(entry.displayName);
    const description =
      nonEmptyString(entry.description)
      ?? nonEmptyString(entry.llm_description)
      ?? nonEmptyString(entry.llmDescription);

    if (entry.kind === 'image') {
      if (seenImages.has(wire)) continue;
      seenImages.add(wire);
      const known = staticImageByWire.get(wire);
      const edits = capabilities && typeof capabilities.edits === 'boolean' ? capabilities.edits : null;
      const baseCaps = known?.caps ?? ['t2i', 'i2i'];
      const caps = edits === false ? baseCaps.filter((cap) => cap !== 'i2i') : baseCaps;
      image.push({
        id: known?.id ?? `vela/${wire}`,
        label: known?.label ?? `${displayName ?? wire} (Cloud)`,
        hint: known?.hint ?? description ?? 'OpenDesign Cloud · managed image generation and editing',
        provider: 'vela',
        caps,
        ...(known?.default ? { default: true } : {}),
      });
    } else if (entry.kind === 'video') {
      if (seenVideos.has(wire)) continue;
      seenVideos.add(wire);
      const known = staticVideoByWire.get(wire);
      const durationsParsed = parsePublishedNumberEnvelope(capabilities, 'durations');
      const ratiosParsed = parsePublishedStringEnvelope(capabilities, 'ratios');
      const resolutionsParsed = parsePublishedStringEnvelope(capabilities, 'resolutions');
      const maxInputImages =
        capabilities
        && typeof capabilities.max_input_images === 'number'
        && Number.isInteger(capabilities.max_input_images)
        && capabilities.max_input_images >= 0
          ? capabilities.max_input_images
          : null;
      const frameInputsOnly = capabilities?.frame_inputs_only === true;
      const hasAudio = capabilities != null && isRecord(capabilities.audio);

      videoEntries.push({
        model: wire,
        durations: durationsParsed.values,
        defaultDuration: durationsParsed.defaultValue,
        ratios: ratiosParsed.values,
        defaultRatio: ratiosParsed.defaultValue,
        resolutions: resolutionsParsed.values,
        defaultResolution: resolutionsParsed.defaultValue,
        maxInputImages,
        frameInputsOnly,
        hasAudio,
      });

      const baseCaps = known?.caps ?? (hasAudio ? ['t2v', 'i2v', 'audio'] : ['t2v', 'i2v']);
      const caps = maxInputImages === 0 ? baseCaps.filter((cap) => cap !== 'i2v') : baseCaps;
      video.push({
        id: known?.id ?? `vela/${wire}`,
        label: known?.label ?? `${displayName ?? wire} (Cloud)`,
        hint: known?.hint ?? description ?? 'OpenDesign Cloud · managed text/image-to-video',
        provider: 'vela',
        caps,
        ...(known?.default ? { default: true } : {}),
      });
    }
  }

  if (image.length > 0 && !image.some((model) => model.default)) {
    image[0] = { ...image[0]!, default: true };
  }

  return { image, video, videoEntries };
}

async function fetchVelaMediaCatalogueSnapshot(
  options: { workspaceId?: string | undefined; forceRefresh?: boolean } = {},
  runCommand: VelaCommandRunner = runVelaCommand,
): Promise<{ snapshot: VelaMediaCatalogueSnapshot; fromCache: boolean }> {
  const { workspaceId, forceRefresh = false } = options;
  const bucket = catalogueBucketFor(runCommand);
  const key = catalogueCacheKey(workspaceId);
  const cached = bucket.cache.get(key);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < VELA_CATALOGUE_CACHE_TTL_MS) {
    return { snapshot: cached.snapshot, fromCache: true };
  }

  if (!forceRefresh) {
    const existing = bucket.inFlight.get(key);
    if (existing) return { snapshot: await existing, fromCache: true };
  }

  const refreshPromise = (async () => {
    const raw = await runCommand(['media', 'models', '--json'], {
      ...velaWorkspaceCommandOptions(workspaceId),
      timeoutMs: VELA_MODELS_TIMEOUT_MS,
    });
    const snapshot = parseVelaMediaCatalogueResponse(raw);
    bucket.cache.set(key, { snapshot, fetchedAt: Date.now() });
    return snapshot;
  })();

  bucket.inFlight.set(key, refreshPromise);
  try {
    return { snapshot: await refreshPromise, fromCache: false };
  } finally {
    if (bucket.inFlight.get(key) === refreshPromise) {
      bucket.inFlight.delete(key);
    }
  }
}

/** Account/workspace-filtered image & video catalogue with 5-minute TTL cache. */
export async function fetchVelaMediaCatalogue(
  options: { workspaceId?: string | undefined; forceRefresh?: boolean } = {},
  runCommand: VelaCommandRunner = runVelaCommand,
): Promise<VelaMediaCatalogue> {
  const { snapshot } = await fetchVelaMediaCatalogueSnapshot(options, runCommand);
  return { image: snapshot.image, video: snapshot.video };
}

/** Account/workspace-filtered catalogue. Never treat a failed read as an empty catalogue. */
export async function fetchVelaVideoModels(
  workspaceId?: string,
  runCommand: VelaCommandRunner = runVelaCommand,
): Promise<string[]> {
  const { snapshot } = await fetchVelaMediaCatalogueSnapshot({ workspaceId }, runCommand);
  return snapshot.videoEntries.map((entry) => entry.model);
}

/** Account/workspace-filtered image catalogue. Never treat a failed read as an empty catalogue. */
export async function fetchVelaImageModels(
  workspaceId?: string,
  runCommand: VelaCommandRunner = runVelaCommand,
): Promise<MediaModel[]> {
  const { snapshot } = await fetchVelaMediaCatalogueSnapshot({ workspaceId }, runCommand);
  return snapshot.image;
}
