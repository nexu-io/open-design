import { SIGNUP_RESTRICTED, signupRestrictionMessage } from './signup-restriction.ts';
import { OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES } from '../../shared/asset-limits.ts';
import { signupGrantSupportsImage, signupGrantUpgradeUrl, signupImageParameters, type SignupGrantModel } from '../../shared/signup-grant.ts';
import { randomUUID } from 'node:crypto';
import { findCapability, imageReferenceHint, imageToolReferenceRange } from '../../shared/capability-registry.ts';
import { modelReferenceLimit, type Model, type Modality } from '../../shared/gateway.ts';
import { getAmrImageReferenceCap, MusicPromptTooLongError } from '../../shared/amr-media-contract.ts';
import {
  assertOpenDesignMediaRequestParameters,
  generationOptions,
  imageToolModel,
  resolveGenerationParameters,
  validateGenerationOptions,
} from '../../shared/generation-options.ts';
import {
  normalizeImagePixelSize,
  completeImageOutputProfile,
  parseImagePixelSize,
  readImageProfileEnvelope,
} from './image-profile-compat.ts';
import { sanitizeSnakeEnum } from '../../tracking/v2/contract.ts';
import type { V2Caller, V2ClientApp, V2Studio, V2WorkType } from '../../tracking/v2/enums.ts';
import type { CloudTrackingHandle } from '../cloud-tracking.ts';
import { CloudError, isCloudError } from '../contracts/errors.ts';

export interface SuggestedAlternativeModel {
  readonly modelId: string;
  readonly id: string;
  readonly label: string;
  readonly maxInputImages?: number;
  readonly supportedAspectRatios?: readonly string[];
}

export interface StructuredInvalidInputMeta {
  readonly errorCode: string;
  readonly invalidField: string;
  readonly errorReason: string;
}

export interface PreflightTrackingContext {
  readonly cloudTracking?: CloudTrackingHandle;
  readonly actorUserId: string;
  readonly externalWorkspaceId: string | null;
  readonly workspaceType: 'personal' | 'team' | 'none';
  readonly email?: string | null;
  readonly studio: V2Studio;
  readonly workType: V2WorkType;
  readonly caller: V2Caller;
  readonly clientApp?: V2ClientApp;
  readonly traceId?: string;
  readonly modality: Modality;
  readonly isSynthetic?: boolean;
  readonly modelId: string;
  readonly modelProvider?: string;
  readonly capabilityId?: string;
  readonly workId?: string | null;
  readonly chatId?: string;
  readonly turnId?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function liveImageRefCap(model: Model, grant = false): number | undefined {
  if (model.supportsSignupGrantReference) return grant ? 1 : 0;
  if (model.nativeOptions?.edits === false || model.supportsImageReference === false) return 0;
  if (model.supportsImageReference) return modelReferenceLimit(model);
  if (typeof model.maxInputImages === 'number') return model.maxInputImages;
  if (typeof model.nativeOptions?.max_input_images === 'number') return model.nativeOptions.max_input_images;
  return getAmrImageReferenceCap(model.modelId);
}

function tokenizeModelId(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/^opendesign:/, '')
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0);
}

function scoreModelSimilarity(requested: string, candidate: string): number {
  const reqLower = requested.toLowerCase();
  const candLower = candidate.toLowerCase();
  if (candLower === reqLower) return 100;
  if (candLower.startsWith(reqLower) || reqLower.startsWith(candLower)) return 50;
  if (candLower.includes(reqLower) || reqLower.includes(candLower)) return 35;
  const reqTokens = new Set(tokenizeModelId(reqLower));
  const candTokens = tokenizeModelId(candLower);
  let overlap = 0;
  for (const token of candTokens) {
    if (reqTokens.has(token)) overlap += token.length >= 3 ? 10 : 3;
  }
  return overlap;
}

/** Synchronously validate that `modelId` exists in the live catalog when the live catalog is non-empty. */
export function validateCatalogModelExists(input: {
  readonly modelId: string;
  readonly modality: Modality;
  readonly catalogModels: readonly Model[];
  readonly requireSignupGrant?: boolean;
  readonly signupGrantModelIds?: readonly string[];
}): Model | undefined {
  const { modelId, modality, catalogModels, requireSignupGrant, signupGrantModelIds } = input;
  if (catalogModels.length === 0) return undefined;
  const liveModalityModels = catalogModels.filter((m) => m.modality === modality);
  if (liveModalityModels.length === 0) return undefined;
  if (liveModalityModels.every((m) => m.modelId.startsWith('mock-'))) return undefined;

  const exact = liveModalityModels.find((m) => m.modelId === modelId || m.id === `opendesign:${modelId}`);
  if (exact) return exact;

  const grantSet = new Set((signupGrantModelIds ?? []).map((id) => id.replace(/^opendesign:/, '')));
  const ranked = [...liveModalityModels]
    .map((m) => ({
      model: m,
      score: scoreModelSimilarity(modelId, m.modelId) + (grantSet.has(m.modelId) ? 20 : 0),
    }))
    .sort((a, b) => b.score - a.score || a.model.modelId.localeCompare(b.model.modelId));

  const closeMatches = ranked.filter((entry) => entry.score > 0).slice(0, 5).map((entry) => entry.model);
  const suggested = (closeMatches.length > 0 ? closeMatches : ranked.slice(0, 5).map((entry) => entry.model)).map(
    (m): SuggestedAlternativeModel => ({
      modelId: m.modelId,
      id: m.id,
      label: m.label,
    }),
  );

  const availableIds = liveModalityModels.map((m) => m.modelId);
  const grantEligibleIds = availableIds.filter((id) => grantSet.has(id));
  const grantHint =
    (requireSignupGrant || grantEligibleIds.length > 0) && grantEligibleIds.length > 0
      ? ` Signup-grant eligible models: ${grantEligibleIds.join(', ')}.`
      : '';
  const suggestionHint =
    suggested.length > 0 ? ` Suggested models: ${suggested.map((m) => m.modelId).join(', ')}.` : '';
  const message =
    `Model '${modelId}' is not available in the live ${modality} catalog.${suggestionHint}${grantHint}`
    + ` Available ${modality} models: ${availableIds.slice(0, 12).join(', ')}.`;

  throw new CloudError('INVALID_ARGUMENT', message, {
    status: 400,
    applied: false,
    retryable: false,
    details: {
      rejectedField: 'model',
      invalidField: 'model',
      errorCode: 'unknown_model',
      errorReason: 'model_not_in_catalog',
      requestedModel: modelId,
      modality,
      availableModels: availableIds,
      suggestedModels: suggested,
      ...(grantEligibleIds.length > 0 ? { signupGrantModels: grantEligibleIds } : {}),
    },
  });
}

/** Synchronously reject reference counts above the live model's cap and dynamically recommend models supporting that count. */
export function validateImageReferencesWithGuidance(input: {
  readonly grant?: boolean;
  readonly model: Model;
  readonly refCount: number;
  readonly catalogModels: readonly Model[];
}): void {
  const { model, refCount, catalogModels } = input;
  if (model.modality !== 'image' || refCount <= 0) return;
  const refCap = liveImageRefCap(model, input.grant);
  if (refCap === undefined || (refCap > 0 && refCount <= refCap)) return;

  const suggestedModels: SuggestedAlternativeModel[] = catalogModels
    .filter((candidate) => candidate.modality === 'image' && candidate.modelId !== model.modelId)
    .map((candidate) => ({ candidate, cap: liveImageRefCap(candidate) }))
    .filter((entry): entry is { candidate: Model; cap: number } => typeof entry.cap === 'number' && entry.cap >= refCount)
    .sort((a, b) => a.cap - b.cap || a.candidate.modelId.localeCompare(b.candidate.modelId))
    .slice(0, 5)
    .map(({ candidate, cap }) => ({
      modelId: candidate.modelId,
      id: candidate.id,
      label: candidate.label,
      maxInputImages: cap,
    }));

  const altHint =
    suggestedModels.length > 0
      ? ` Alternative models supporting ${refCount}+ reference images: ${suggestedModels.map((m) => `${m.modelId} (up to ${m.maxInputImages})`).join(', ')}.`
      : '';
  const baseMessage =
    refCap === 0
      ? `Model ${model.id} does not accept reference images (max_input_images is 0; reference images are never silently dropped).`
      : `Model ${model.id} accepts at most ${refCap} reference image${refCap === 1 ? '' : 's'} (got ${refCount}; reference images are never silently dropped).`;

  throw new CloudError('INVALID_ARGUMENT', `${baseMessage}${altHint}`, {
    status: 400,
    applied: false,
    retryable: false,
    details: {
      rejectedField: 'references',
      invalidField: 'references',
      errorCode: 'reference_count_exceeded',
      errorReason: refCap === 0 ? 'references_not_supported' : 'too_many_references',
      maxReferences: refCap,
      requestedReferences: refCount,
      suggestedModels,
    },
  });
}

/** Synchronously reject image reference inputs above OpenDesign's 30 MiB source cap before queueing worker jobs. */
export function validateReferenceSizesWithGuidance(input: {
  readonly resolvedRefs: readonly {
    readonly assetId?: string;
    readonly modality?: string;
    readonly sizeBytes?: number;
  }[];
  readonly maxSourceBytes?: number;
}): void {
  const maxBytes = input.maxSourceBytes ?? OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES;
  const maxMiB = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
  for (const ref of input.resolvedRefs) {
    if (ref.modality !== undefined && ref.modality !== 'image') continue;
    if (typeof ref.sizeBytes !== 'number' || !Number.isFinite(ref.sizeBytes) || ref.sizeBytes <= 0) continue;
    if (ref.sizeBytes > maxBytes) {
      const actualMiB = (ref.sizeBytes / (1024 * 1024)).toFixed(1);
      throw new CloudError(
        'ASSET_TOO_LARGE',
        `Reference image (${actualMiB} MiB) exceeds the ${maxMiB} MiB OpenDesign reference limit. Resize or compress the image before retrying.`,
        {
          status: 413,
          applied: false,
          retryable: false,
          details: {
            rejectedField: 'references',
            invalidField: 'references',
            errorCode: 'asset_too_large',
            errorReason: 'reference_exceeds_max_bytes',
            maxBytes,
            actualBytes: ref.sizeBytes,
            ...(ref.assetId ? { assetId: ref.assetId } : {}),
          },
        },
      );
    }
  }
}

function findAlternativeModelsForAspectRatio(input: {
  readonly currentModelId: string;
  readonly aspectRatio: string;
  readonly resolution?: string;
  readonly requireExactResolution?: boolean;
  readonly hasInputs: boolean;
  readonly refCount: number;
  readonly catalogModels: readonly Model[];
}): SuggestedAlternativeModel[] {
  const { currentModelId, aspectRatio, resolution, hasInputs, refCount, catalogModels } = input;
  const matches: Array<{ model: Model; exactRes: boolean; ratios: string[] }> = [];
  for (const candidate of catalogModels) {
    if (candidate.modality !== 'image' || candidate.modelId === currentModelId) continue;
    if (refCount > 0) {
      const cap = liveImageRefCap(candidate);
      if (cap === 0 || (typeof cap === 'number' && cap < refCount)) continue;
    }
    const envelope = readImageProfileEnvelope(candidate, hasInputs);
    if (!envelope) continue;
    const ratioProfiles = envelope.profiles.filter((p) => p.aspect_ratio === aspectRatio);
    if (ratioProfiles.length === 0) continue;
    const exactRes = Boolean(resolution && ratioProfiles.some((p) => p.resolution === resolution));
    if (input.requireExactResolution && !exactRes) continue;
    matches.push({
      model: candidate,
      exactRes,
      ratios: [...new Set(envelope.profiles.map((p) => p.aspect_ratio))],
    });
  }
  return matches
    .sort((a, b) => Number(b.exactRes) - Number(a.exactRes) || a.model.modelId.localeCompare(b.model.modelId))
    .slice(0, 5)
    .map(({ model, ratios }) => ({
      modelId: model.modelId,
      id: model.id,
      label: model.label,
      supportedAspectRatios: ratios,
    }));
}

function throwUnsupportedAspectRatio(input: {
  readonly model: Model;
  readonly effectiveRatio: string;
  readonly requestedResolution?: string;
  readonly requestedSize?: string;
  readonly hasInputs: boolean;
  readonly refCount: number;
  readonly catalogModels: readonly Model[];
  readonly supportedSizes?: readonly string[];
  readonly supportedAspectRatios?: readonly string[];
  readonly supportedProfiles?: readonly { aspect_ratio: string; resolution: string }[];
}): never {
  const suggestedModels = findAlternativeModelsForAspectRatio({
    currentModelId: input.model.modelId,
    aspectRatio: input.effectiveRatio,
    resolution: input.requestedResolution,
    hasInputs: input.hasInputs,
    refCount: input.refCount,
    catalogModels: input.catalogModels,
  });
  const altHint =
    suggestedModels.length > 0
      ? ` Alternative models supporting ${input.effectiveRatio}: ${suggestedModels.map((m) => m.modelId).join(', ')}.`
      : '';
  const rejectedField = input.requestedSize ? 'size' : 'aspect_ratio';
  const requestedDesc = input.requestedSize
    ? `size '${input.requestedSize}' (${input.effectiveRatio})`
    : `aspect_ratio '${input.effectiveRatio}'`;
  const message = input.supportedSizes
    ? `Model ${input.model.id} only accepts fixed sizes (${input.supportedSizes.join(', ')}) and does not support ${requestedDesc} (requests are never silently cropped).${altHint}`
    : `Model ${input.model.id} does not support ${requestedDesc} (requests are never silently cropped). Supported profiles: ${(input.supportedProfiles ?? []).map((p) => `${p.aspect_ratio}@${p.resolution}`).join(', ')}.${altHint}`;
  throw new CloudError('INVALID_ARGUMENT', message, {
    status: 400,
    applied: false,
    retryable: false,
    details: {
      rejectedField,
      invalidField: rejectedField,
      errorCode: 'unsupported_aspect_ratio',
      errorReason: 'aspect_ratio_not_supported_by_model',
      requestedAspectRatio: input.effectiveRatio,
      ...(input.requestedSize ? { requestedSize: input.requestedSize } : {}),
      ...(input.supportedSizes ? { supportedSizes: input.supportedSizes } : {}),
      ...(input.supportedAspectRatios ? { supportedAspectRatios: input.supportedAspectRatios } : {}),
      ...(input.supportedProfiles ? { supportedProfiles: input.supportedProfiles } : {}),
      suggestedModels,
    },
  });
}

/** Synchronously validate image aspect_ratio/resolution/size against live model profiles and recommend live alternatives when out of bounds. */
export function validateImageProfileWithGuidance(input: {
  readonly model: Model;
  readonly parameters: Record<string, unknown>;
  readonly hasInputs: boolean;
  readonly refCount: number;
  readonly catalogModels: readonly Model[];
}): void {
  const { model, parameters, hasInputs, refCount, catalogModels } = input;
  if (model.modality !== 'image') return;
  const outputObj = isRecord(parameters.output) ? parameters.output : undefined;
  const requestedRatio = nonEmptyString(outputObj?.aspect_ratio ?? parameters.aspect_ratio);
  const requestedResolution = nonEmptyString(outputObj?.resolution ?? parameters.resolution);
  const requestedSize = nonEmptyString(parameters.size);
  const parsedSize = requestedSize ? parseImagePixelSize(requestedSize) : null;
  const effectiveRatio = requestedRatio ?? parsedSize?.ratio;

  const envelope = readImageProfileEnvelope(model, hasInputs);
  if (!envelope) {
    const rawSizes = model.nativeOptions?.sizes;
    const sizeValues = Array.isArray(rawSizes)
      ? rawSizes.filter((v): v is string => typeof v === 'string')
      : isRecord(rawSizes) && Array.isArray(rawSizes.values)
        ? rawSizes.values.filter((v): v is string => typeof v === 'string')
        : [];
    if (sizeValues.length > 0) {
      const normalizedAllowedSizes = sizeValues.map((s) => s.trim().toLowerCase().replace('×', 'x'));
      if (
        requestedSize
        && (sizeValues.includes(requestedSize)
          || normalizedAllowedSizes.includes(requestedSize.trim().toLowerCase().replace('×', 'x'))
          || (parsedSize && normalizedAllowedSizes.includes(parsedSize.canonical)))
      ) {
        return;
      }
      if (effectiveRatio) {
        throwUnsupportedAspectRatio({
          model,
          effectiveRatio,
          requestedResolution,
          requestedSize,
          hasInputs,
          refCount,
          catalogModels,
          supportedSizes: sizeValues,
        });
      }
    }
    return;
  }

  const supportedRatios = [...new Set(envelope.profiles.map((p) => p.aspect_ratio))];
  const supportedProfiles = envelope.profiles.map((p) => `${p.aspect_ratio}@${p.resolution}`);

  if (effectiveRatio && !supportedRatios.includes(effectiveRatio)) {
    throwUnsupportedAspectRatio({
      model,
      effectiveRatio,
      requestedResolution,
      requestedSize,
      hasInputs,
      refCount,
      catalogModels,
      supportedAspectRatios: supportedRatios,
      supportedProfiles: envelope.profiles,
    });
  }

  if (requestedRatio && requestedResolution) {
    const validPair = envelope.profiles.some(
      (p) => p.aspect_ratio === requestedRatio && p.resolution === requestedResolution,
    );
    if (!validPair) {
      const legalForRatio = envelope.profiles.filter((p) => p.aspect_ratio === requestedRatio).map((p) => p.resolution);
      const suggestedModels = findAlternativeModelsForAspectRatio({
        currentModelId: model.modelId,
        aspectRatio: requestedRatio,
        resolution: requestedResolution,
        requireExactResolution: true,
        hasInputs,
        refCount,
        catalogModels,
      });
      const altHint =
        suggestedModels.length > 0
          ? ` Alternative models: ${suggestedModels.map((m) => m.modelId).join(', ')}.`
          : '';
      const message =
        `Resolution '${requestedResolution}' is not supported for aspect_ratio '${requestedRatio}' on ${model.id}.`
        + ` Supported resolutions for ${requestedRatio}: ${legalForRatio.join(', ')}.`
        + ` Use parameters.output=${JSON.stringify({ aspect_ratio: requestedRatio, resolution: legalForRatio[0] })} or omit sizing.`
        + ` All supported profiles: ${supportedProfiles.join(', ')}.${altHint}`;
      throw new CloudError('INVALID_ARGUMENT', message, {
        status: 400,
        applied: false,
        retryable: false,
        details: {
          rejectedField: 'resolution',
          invalidField: 'resolution',
          errorCode: 'unsupported_resolution',
          errorReason: 'resolution_not_supported_for_ratio',
          requestedAspectRatio: requestedRatio,
          requestedResolution,
          supportedResolutions: legalForRatio,
          supportedProfiles: envelope.profiles,
          suggestedModels,
        },
      });
    }
  }
}

/** Extract bounded snake_case `error_code`, `invalid_field`, and `error_reason` for Tracking v2 `generation_finished`. */
export function extractInvalidInputTrackingFields(errorOrCode: unknown): StructuredInvalidInputMeta {
  if (errorOrCode instanceof MusicPromptTooLongError) {
    return { errorCode: 'prompt_too_long', invalidField: 'prompt', errorReason: 'prompt_too_long' };
  }
  if (isCloudError(errorOrCode) && errorOrCode.details) {
    const details = errorOrCode.details;
    const errorCode = sanitizeSnakeEnum(typeof details.errorCode === 'string' ? details.errorCode : undefined);
    const invalidField = sanitizeSnakeEnum(
      typeof details.invalidField === 'string'
        ? details.invalidField
        : typeof details.rejectedField === 'string'
          ? details.rejectedField
          : undefined,
    );
    const errorReason = sanitizeSnakeEnum(typeof details.errorReason === 'string' ? details.errorReason : undefined);
    if (errorCode || invalidField || errorReason) {
      return {
        errorCode: errorCode ?? 'invalid_input',
        invalidField: invalidField ?? 'parameters',
        errorReason: errorReason ?? errorCode ?? 'validation_failed',
      };
    }
  }

  const rawCode = typeof errorOrCode === 'string' ? errorOrCode : isCloudError(errorOrCode) ? errorOrCode.code : '';
  const upperCode = rawCode.trim().toUpperCase();

  if (upperCode.includes('MODEL_NOT_FOUND') || upperCode.includes('INVALID_MODEL') || upperCode.includes('UNKNOWN_MODEL')) {
    return { errorCode: 'unknown_model', invalidField: 'model', errorReason: 'model_not_in_catalog' };
  }
  if (upperCode.includes('REFERENCE') || upperCode.includes('MAX_INPUT_IMAGES')) {
    return { errorCode: 'reference_count_exceeded', invalidField: 'references', errorReason: 'reference_limit_exceeded' };
  }
  if (upperCode.includes('ASPECT_RATIO')) {
    return { errorCode: 'unsupported_aspect_ratio', invalidField: 'aspect_ratio', errorReason: 'aspect_ratio_not_supported' };
  }
  if (upperCode.includes('RESOLUTION')) {
    return { errorCode: 'unsupported_resolution', invalidField: 'resolution', errorReason: 'resolution_not_supported' };
  }
  if (upperCode === 'ASSET_TOO_LARGE') {
    return { errorCode: 'asset_too_large', invalidField: 'references', errorReason: 'reference_exceeds_max_bytes' };
  }
  if (upperCode.includes('SIZE')) {
    return { errorCode: 'unsupported_size', invalidField: 'size', errorReason: 'size_not_supported' };
  }
  if (upperCode.includes('PROMPT')) {
    return { errorCode: 'invalid_prompt', invalidField: 'prompt', errorReason: 'prompt_validation_failed' };
  }
  if (upperCode === 'UNSUPPORTED_MEDIA_TYPE') {
    return { errorCode: 'unsupported_media_type', invalidField: 'references', errorReason: 'unsupported_media_type' };
  }
  const safeCode = sanitizeSnakeEnum(rawCode);
  return {
    errorCode: safeCode && safeCode !== 'invalid_argument' ? safeCode : 'invalid_parameters',
    invalidField: 'parameters',
    errorReason: 'parameter_validation_failed',
  };
}

function emitPreflightFailure(ctx: PreflightTrackingContext | undefined, error: unknown): void {
  if (!ctx?.cloudTracking) return;
  try {
    const meta = isCloudError(error) && error.details?.legacyCode === SIGNUP_RESTRICTED
      ? undefined : extractInvalidInputTrackingFields(error);
    const safeModelId =
      String(ctx.modelId || 'unknown').trim().replace(/https?:\/\/\S+/gi, '').replace(/\s+/g, '_').slice(0, 128) || 'unknown';
    const safeProvider =
      String(ctx.modelProvider || 'opendesign_gateway').trim().replace(/https?:\/\/\S+/gi, '').replace(/\s+/g, '_').slice(0, 64) || 'opendesign_gateway';
    ctx.cloudTracking.trackGenerationFinished(
      {
        accountId: ctx.actorUserId,
        workspaceId: ctx.externalWorkspaceId,
        workspaceType: ctx.workspaceType,
        email: ctx.email ?? null,
        studio: ctx.studio,
        workType: ctx.workType,
        surface: ctx.caller === 'external_client' ? 'external_mcp' : 'cloud_web',
        traceId: ctx.traceId ?? randomUUID(),
        ...(ctx.isSynthetic ? { isSynthetic: true } : {}),
      },
      {
        generation_id: randomUUID(),
        attempt_no: 1,
        modality: ctx.modality,
        model_id: safeModelId,
        model_provider: safeProvider,
        ...(ctx.capabilityId ? { capability_id: ctx.capabilityId } : {}),
        billing_route: 'platform',
        caller: ctx.caller,
        ...(ctx.clientApp ? { client_app: ctx.clientApp } : {}),
        outcome: 'failure',
        failure_stage: 'validation',
        ...(meta ? {
          failure_code: 'invalid_input' as const,
          failure_category: 'product' as const,
          error_code: meta.errorCode,
          invalid_field: meta.invalidField,
          error_reason: meta.errorReason,
        } : {
          failure_code: 'entitlement_required' as const,
          failure_category: 'user' as const,
          error_code: SIGNUP_RESTRICTED,
        }),
        duration_ms: 0,
        queue_ms: 0,
        ...(ctx.workId ? { work_id: ctx.workId } : {}),
        ...(ctx.chatId ? { chat_id: ctx.chatId } : {}),
        ...(ctx.turnId ? { turn_id: ctx.turnId } : {}),
      },
    );
  } catch {
    // fail-open: best-effort validation telemetry must never mask synchronous preflight errors
  }
}

/** Run full synchronous pre-queue validation (live catalog model, reference cap, profile normalization & out-of-bounds guidance). */
export function runMediaGenerationPreflight(input: {
  readonly modelForValidation: Model;
  readonly toolRequest?: { capabilityId?: string };
  readonly matchedCatalogModel?: Model;
  readonly catalogModels: readonly Model[];
  readonly parameters: Record<string, unknown>;
  readonly prompt: string;
  readonly resolvedRefs: readonly { role?: string; assetId?: string; modality?: string; sizeBytes?: number }[];
  readonly requireSignupGrant?: boolean;
  readonly signupGrantModelIds?: readonly string[];
  readonly sdkMode?: 'quote' | 'submit';
  readonly signup?: { rule: SignupGrantModel; consoleUrl: string };
  readonly tracking?: PreflightTrackingContext;
}): Record<string, unknown> {
  const {
    matchedCatalogModel,
    catalogModels,
    prompt,
    resolvedRefs,
    requireSignupGrant,
    signupGrantModelIds,
    tracking,
  } = input;
  const modelForValidation = input.toolRequest ? imageToolModel(input.modelForValidation) : input.modelForValidation;
  const hasInputRefs = resolvedRefs.length > 0;
  try {
    if (!matchedCatalogModel && catalogModels.length > 0) {
      validateCatalogModelExists({
        modelId: modelForValidation.modelId,
        modality: modelForValidation.modality,
        catalogModels,
        requireSignupGrant,
        signupGrantModelIds,
      });
    }
    const verifiedGrant = Boolean(requireSignupGrant && input.signup);
    if (modelForValidation.modality === 'image' && modelForValidation.imageAccess === 'grant' && !verifiedGrant) {
      throw new CloudError('FORBIDDEN', 'This model requires signup credit.', {
        status: 403, applied: false, retryable: false, details: { legacyCode: SIGNUP_RESTRICTED },
      });
    }
    validateImageReferencesWithGuidance({
      grant: verifiedGrant,
      model: modelForValidation,
      refCount: resolvedRefs.length,
      catalogModels,
    });
    const capability = input.toolRequest?.capabilityId && findCapability(input.toolRequest.capabilityId);
    if (capability && modelForValidation.modality === 'image' && matchedCatalogModel) {
      const { min, max } = imageToolReferenceRange(capability, modelForValidation);
      if (resolvedRefs.length < min || resolvedRefs.length > max) {
        throw new CloudError('INVALID_ARGUMENT',
          `Model ${modelForValidation.id} capability ${capability.id} requires ${min}..${max} reference images.`
          + imageReferenceHint(capability.id, resolvedRefs.length, modelForValidation), {
            status: 400, applied: false, retryable: false,
            details: {
              invalidField: 'references',
              errorCode: resolvedRefs.length < min ? 'reference_required' : 'reference_count_exceeded',
              minReferences: min,
              maxReferences: max,
            },
          });
      }
    }
    validateReferenceSizesWithGuidance({ resolvedRefs });
    // Resolve pixel aliases before checking grant tiers, but prefer grant defaults over catalog defaults.
    let parameters = normalizeImagePixelSize(
      modelForValidation, input.parameters, hasInputRefs, !input.sdkMode,
    );
    let explicitParameters = input.parameters;
    const nativeParameters = matchedCatalogModel?.nativeOptions?.parameters;
    if (modelForValidation.modality === 'image' && parameters.n !== undefined
      && isRecord(nativeParameters) && !Object.hasOwn(nativeParameters, 'n')) {
      if (parameters.n !== 1) {
        throw new CloudError('INVALID_ARGUMENT',
          'This model supports one image per request. Omit parameters.n and request a new quote.', {
            status: 400, applied: false, retryable: false, details: { invalidField: 'n' },
          });
      }
      parameters = { ...parameters };
      delete parameters.n;
      explicitParameters = { ...input.parameters };
      delete explicitParameters.n;
    }
    function applyGrantLimits(candidate: Record<string, unknown>): Record<string, unknown> {
      if (!input.signup) return candidate;
      const { rule, consoleUrl } = input.signup;
      const options = modelForValidation.generationOptions ?? generationOptions(modelForValidation);
      const eligible = signupImageParameters(rule, candidate, !!options?.fields.some(field => field.key === 'resolution'), resolvedRefs.length);
      if (eligible) return eligible;
      const invalidCount = [candidate.n, candidate.num_images].some(count => count !== undefined && count !== 1);
      const message = invalidCount || !signupGrantSupportsImage(rule, resolvedRefs.length) || candidate.images !== undefined
        ? 'Signup credit requires one output and a supported input. Use only pinned references for image-to-image.'
        : signupRestrictionMessage(rule.parameters);
      throw new CloudError('FORBIDDEN', message, {
        status: 403, applied: false, retryable: false,
        details: { legacyCode: SIGNUP_RESTRICTED, upgradeUrl: signupGrantUpgradeUrl(consoleUrl) },
      });
    }
    parameters = applyGrantLimits(parameters);
    // Pricing needs the validated profile. Only SDK submission defers defaults to the SDK.
    const preserveExplicit = input.sdkMode === 'submit' && !input.signup;
    const isProfileDependentUnmatchedImage =
      modelForValidation.modality === 'image'
      && !matchedCatalogModel
      && (parameters.aspect_ratio !== undefined) !== (parameters.resolution !== undefined)
      && parameters.size === undefined
      && parameters.output === undefined
      && !/^(?:gpt-image-2\.6-|seedream-5\.(?:0(?:-(?:flash|pro))?|5)$)/.test(modelForValidation.modelId);
    if (isProfileDependentUnmatchedImage) {
      assertOpenDesignMediaRequestParameters(modelForValidation, parameters, prompt);
      return preserveExplicit ? explicitParameters : parameters;
    }
    const normalizedParameters = completeImageOutputProfile(modelForValidation, parameters, hasInputRefs);
    validateImageProfileWithGuidance({
      model: modelForValidation,
      parameters: normalizedParameters,
      hasInputs: hasInputRefs,
      refCount: resolvedRefs.length,
      catalogModels,
    });
    const resolvedParams = resolveGenerationParameters(modelForValidation, normalizedParameters, resolvedRefs);
    // Catalog defaults must not add raw image IDs or change the funded output after validation.
    applyGrantLimits(resolvedParams);
    validateGenerationOptions(modelForValidation, resolvedParams, hasInputRefs);
    assertOpenDesignMediaRequestParameters(modelForValidation, resolvedParams, prompt);
    return preserveExplicit ? explicitParameters : normalizedParameters;
  } catch (error) {
    emitPreflightFailure(tracking, error);
    if (isCloudError(error)) throw error;
    const meta = extractInvalidInputTrackingFields(error);
    throw new CloudError(
      'INVALID_ARGUMENT',
      error instanceof Error ? error.message : 'Invalid generation parameters',
      {
        status: 400,
        applied: false,
        retryable: false,
        details: {
          rejectedField: meta.invalidField,
          invalidField: meta.invalidField,
          errorCode: meta.errorCode,
          errorReason: meta.errorReason,
        },
      },
    );
  }
}
