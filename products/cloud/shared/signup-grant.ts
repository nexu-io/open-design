import { canonicalPricingHref } from './pricing-locales.ts';

// AMR owns the grant and its funding rules. This projection never authorizes a request.
export type SignupGrant = {
  status: 'active' | 'exhausted' | 'expired';
  remainingUsd: string;
  expiresAt: string;
  allowedModels: string[];
};

export type SignupGrantState = SignupGrant['status'] | 'none' | 'unknown';

export const NB3_LITE_MODEL = 'nano-banana-3-lite';
export const NB3_FLAGSHIP_MODEL = 'nano-banana-3';

export function parseSignupGrant(value: unknown): SignupGrant | null | undefined {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  if (row.status !== 'active' && row.status !== 'exhausted' && row.status !== 'expired') return undefined;
  if (typeof row.remainingUsd !== 'string' || !/^\d+(?:\.\d+)?$/.test(row.remainingUsd) || !Number.isFinite(Number(row.remainingUsd))) return undefined;
  if (typeof row.expiresAt !== 'string' || !Number.isFinite(Date.parse(row.expiresAt))) return undefined;
  if (!Array.isArray(row.allowedModels) || !row.allowedModels.every(model => typeof model === 'string' && model.length > 0)) return undefined;
  return { status: row.status, remainingUsd: row.remainingUsd, expiresAt: row.expiresAt, allowedModels: row.allowedModels };
}

export function signupGrantState(grant: SignupGrant | null | undefined, now = Date.now()): SignupGrantState {
  if (grant === undefined) return 'unknown';
  if (grant === null) return 'none';
  if (grant.status !== 'active') return grant.status;
  if (Date.parse(grant.expiresAt) <= now) return 'expired';
  return Number(grant.remainingUsd) > 0 ? 'active' : 'exhausted';
}
export const SIGNUP_GRANT_LOW_BALANCE_USD = 0.03;

export function signupGrantUpgradeUrl(consoleUrl: string): string {
  return canonicalPricingHref(new URL('/pricing', consoleUrl));
}

export type SignupGrantParameters = Partial<Record<'quality' | 'size', {
  defaultValue: string;
  allowedValues: string[];
}>>;

export type SignupGrantModel = {
  publicModelId: string;
  modelId?: string;
  requestKind: 'chat_completions' | 'image_generations';
  parameters?: SignupGrantParameters;
  textToImage?: boolean;
  imageToImage?: boolean;
  maxInputImages?: number;
  maxOutputImages?: number;
};

export type SignupGrantOffer = {
  enabled: boolean;
  defaultImageModelId: string | null;
  models: SignupGrantModel[];
};

export type SignupGrantUsage = SignupGrantOffer & {
  status: 'ineligible' | 'active' | 'exhausted' | 'expired';
  balanceUsd: string;
  expiresAt: string | null;
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function parseModel(value: unknown): SignupGrantModel | undefined {
  const row = record(value);
  if (!row || typeof row.publicModelId !== 'string' || !row.publicModelId
    || (row.requestKind !== 'chat_completions' && row.requestKind !== 'image_generations')) return;
  const capabilities: Partial<SignupGrantModel> = {};
  if (row.requestKind === 'image_generations') {
    for (const key of ['textToImage', 'imageToImage'] as const) {
      const flag = row[key];
      if (flag === undefined) continue;
      if (typeof flag !== 'boolean') return;
      capabilities[key] = flag;
    }
    for (const key of ['maxInputImages', 'maxOutputImages'] as const) {
      const limit = row[key];
      if (limit === undefined) continue;
      if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 0) return;
      capabilities[key] = limit;
    }
  }
  const parameters: SignupGrantParameters = {};
  const input = record(row.parameters);
  for (const key of ['quality', 'size'] as const) {
    const parameter = record(input?.[key]);
    if (!parameter) continue;
    const { defaultValue, allowedValues } = parameter;
    if (typeof defaultValue !== 'string' || !Array.isArray(allowedValues)
      || allowedValues.some(value => typeof value !== 'string') || !allowedValues.includes(defaultValue)) return;
    parameters[key] = { defaultValue, allowedValues };
  }
  return {
    publicModelId: row.publicModelId,
    ...(typeof row.modelId === 'string' && row.modelId ? { modelId: row.modelId } : {}),
    requestKind: row.requestKind,
    ...capabilities,
    ...(Object.keys(parameters).length ? { parameters } : {}),
  };
}

export function parseSignupGrantOffer(value: unknown): SignupGrantOffer | undefined {
  const row = record(value);
  if (!row || typeof row.enabled !== 'boolean' || !Array.isArray(row.models)
    || (row.defaultImageModelId !== null && typeof row.defaultImageModelId !== 'string')) return;
  return {
    enabled: row.enabled,
    defaultImageModelId: typeof row.defaultImageModelId === 'string' ? row.defaultImageModelId : null,
    models: row.models.flatMap(value => {
      const model = parseModel(value);
      return model ? [model] : [];
    }),
  };
}

export function parseSignupGrantUsage(value: unknown): SignupGrantUsage | undefined {
  const offer = parseSignupGrantOffer(value);
  const row = record(value);
  if (!offer || !row) return;
  const { status, balanceUsd, expiresAt } = row;
  if ((status !== 'ineligible' && status !== 'active' && status !== 'exhausted' && status !== 'expired')
    || typeof balanceUsd !== 'string' || !/^\d+(?:\.\d+)?$/.test(balanceUsd)
    || (expiresAt !== null && (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt))))) return;
  return { ...offer, status, balanceUsd, expiresAt: typeof expiresAt === 'string' ? expiresAt : null };
}

export function signupGrantImageModel(offer: SignupGrantOffer | undefined, modelId: string): SignupGrantModel | undefined {
  return offer?.enabled ? offer.models.find(model =>
    model.requestKind === 'image_generations' && (model.modelId === modelId || model.publicModelId === modelId)) : undefined;
}

export function defaultSignupGrantImageModel(offer: SignupGrantOffer | undefined): SignupGrantModel | undefined {
  if (!offer?.enabled) return;
  const images = offer.models.filter(model => model.requestKind === 'image_generations');
  return images.find(model => model.publicModelId === offer.defaultImageModelId || model.modelId === offer.defaultImageModelId) ?? images[0];
}

export function activeSignupGrant(usage: SignupGrantUsage | undefined): SignupGrantUsage | undefined {
  return usage && signupUsageState(usage) === 'active' ? usage : undefined;
}

// A pending reservation can temporarily hold the entire spendable balance.
// Only the billing service can mark that grant exhausted after settlement.
export function signupUsageState(usage: SignupGrantUsage): SignupGrantState {
  if (!usage.enabled || usage.status === 'ineligible') return 'none';
  if (usage.status === 'active' && usage.expiresAt && Date.parse(usage.expiresAt) <= Date.now()) return 'expired';
  return usage.status;
}

// This phase supports one output and at most one pinned input, even on a broader AMR offer.
export function signupGrantSupportsImage(rule: SignupGrantModel, referenceCount: number, outputCount = 1): boolean {
  if (rule.requestKind !== 'image_generations' || outputCount !== 1 || (rule.maxOutputImages ?? 1) < 1) return false;
  if (referenceCount === 0) return rule.textToImage !== false;
  return referenceCount === 1 && rule.imageToImage === true && (rule.maxInputImages ?? 0) >= 1;
}

export function signupImageSizeAllowed(rule: SignupGrantModel, selected: unknown): boolean {
  const size = rule.parameters?.size;
  return !size || (typeof selected === 'string' && size.allowedValues.some(value => value.toLowerCase() === selected.toLowerCase()));
}

// Option locks must not depend on whether a draft already has the required reference.
export function signupImageParameterAllowed(rule: SignupGrantModel, field: string, value: string): boolean {
  if (field === 'size' || field === 'resolution') return signupImageSizeAllowed(rule, value);
  if (field === 'quality') return rule.parameters?.quality?.allowedValues.includes(value) ?? true;
  if (field === 'n' || field === 'num_images') return value === '1';
  return true;
}

// Match the billing service's quality and size limits before pinning a job.
// Never replace a caller's explicit choice with a cheaper setting.
export function signupImageParameters(
  rule: SignupGrantModel,
  input: Record<string, unknown>,
  useResolution: boolean,
  referenceCount = 0,
): Record<string, unknown> | undefined {
  if (input.images !== undefined || !signupGrantSupportsImage(rule, referenceCount)) return;
  if ([input.n, input.num_images].some(count => count !== undefined && count !== 1)) return;
  const { quality, size } = rule.parameters ?? {};
  const output = record(input.output);
  const selectedSize = output?.resolution ?? input.resolution ?? input.size;
  if (quality && input.quality !== undefined
    && (typeof input.quality !== 'string' || !quality.allowedValues.includes(input.quality))) return;
  if (selectedSize !== undefined && !signupImageSizeAllowed(rule, selectedSize)) return;
  const result = { ...input };
  if (quality) result.quality ??= quality.defaultValue;
  if (size && selectedSize === undefined && input.output === undefined) {
    result[useResolution || input.aspect_ratio !== undefined ? 'resolution' : 'size'] = size.defaultValue;
  }
  return result;
}
