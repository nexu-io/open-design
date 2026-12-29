export type ResolutionTier = '1K' | '2K' | '4K';

export interface ImageResolutionLimits {
  default?: ResolutionTier;
  models?: Record<string, ResolutionTier>;
}

function isTier(value: unknown): value is ResolutionTier {
  return value === '1K' || value === '2K' || value === '4K';
}

/** The account service supplies selector hints. Unsupported values never infer a tier. */
export function parseImageResolutionLimits(raw: unknown): ImageResolutionLimits | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const limits = raw as Record<string, unknown>;
  const result: ImageResolutionLimits = {};
  if (isTier(limits.default)) result.default = limits.default;
  if (limits.models && typeof limits.models === 'object' && !Array.isArray(limits.models)) {
    const models = Object.entries(limits.models).filter((entry): entry is [string, ResolutionTier] =>
      Boolean(entry[0].trim()) && entry[0] !== '__proto__' && isTier(entry[1]));
    if (models.length) result.models = Object.fromEntries(models);
  }
  return result.default || result.models ? result : undefined;
}

export function imageResolutionCapForModel(limits?: ImageResolutionLimits, modelId?: string): ResolutionTier | undefined {
  if (modelId && limits?.models && Object.hasOwn(limits.models, modelId)) return limits.models[modelId];
  return limits?.default;
}

const RESOLUTION_RANK: Record<ResolutionTier, number> = { '1K': 1, '2K': 2, '4K': 4 };

export function parseResolutionScore(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().toUpperCase();
  const kMatch = /^(\d+(?:\.\d+)?)K$/.exec(trimmed);
  if (kMatch) {
    const score = Number.parseFloat(kMatch[1]!);
    return Number.isFinite(score) && score > 0 ? score : undefined;
  }
  const dimMatch = /^(\d{3,5})\s*[X×]\s*(\d{3,5})$/.exec(trimmed);
  if (dimMatch) {
    const longest = Math.max(Number.parseInt(dimMatch[1]!, 10), Number.parseInt(dimMatch[2]!, 10));
    if (Number.isFinite(longest) && longest > 0) return longest / 1024;
  }
  return undefined;
}

export function imageResolutionCapForPlan(planName?: string | null, modelId?: string): ResolutionTier | undefined {
  const plan = planName?.trim().toLowerCase();
  if (!plan) return undefined;
  if (plan === 'plus' || plan === 'go plus' || plan === 'go_plus') {
    if (modelId === 'gpt-image-2') return '2K';
    return modelId && /gpt[-_\s]?image[-_\s]?2\.0|gpt[-_\s]?2\.0/i.test(modelId) ? '2K' : '1K';
  }
  if (plan === 'pro' || plan === 'go pro' || plan === 'go_pro') return '2K';
  if (plan === 'max' || plan === 'go max' || plan === 'go_max') return '4K';
  return undefined;
}

export type ResolutionAccountLike = {
  imageResolutionLimits?: ImageResolutionLimits;
  state?: string;
  billingUnavailable?: boolean;
  plan?: string | null;
} | null | undefined;

export function imageResolutionCap(account: ResolutionAccountLike, modelId?: string): ResolutionTier | undefined {
  if (account?.state !== 'signed-in' || account.billingUnavailable) return undefined;
  return imageResolutionCapForModel(account.imageResolutionLimits, modelId);
}

export function exceedsResolutionCap(selectedResolution: unknown, cap: ResolutionTier | undefined): boolean {
  if (!cap) return false;
  const score = parseResolutionScore(selectedResolution);
  return Boolean(score !== undefined && score > RESOLUTION_RANK[cap]);
}

export function normalizeBareModelId(modelId?: string): string | undefined {
  if (!modelId) return undefined;
  const colon = modelId.indexOf(':');
  return colon >= 0 ? modelId.slice(colon + 1) : modelId;
}

function requiredPlanForSingleResolution(token: string): 'pro' | 'max' | 'ultra' {
  const score = parseResolutionScore(token);
  if (score !== undefined) {
    if (score > RESOLUTION_RANK['4K']) return 'ultra';
    if (score > RESOLUTION_RANK['2K']) return 'max';
    return 'pro';
  }
  const lower = token.trim().toLowerCase();
  if (/\b(?:8k|4320p)\b/.test(lower)) return 'ultra';
  if (/\b(?:4k|3k|2160p)\b/.test(lower)) return 'max';
  return 'pro';
}

/**
 * Resolves the minimum plan tier required to unlock every resolution in a value or compound label
 * (e.g. "2K" -> "pro", "3K"/"4K"/"3840x2160" -> "max", "8K"/"7680x4320"/"4K / 8K" -> "ultra").
 */
export function requiredPlanForResolution(
  resolutionLabel?: string,
  explicit?: string,
): 'pro' | 'max' | 'ultra' {
  if (explicit === 'ultra' || explicit === 'max' || explicit === 'pro') return explicit;
  const raw = resolutionLabel?.trim() ?? '';
  if (!raw) return 'pro';
  const parts = raw.split(/[\/,|·]+/).map(part => part.trim()).filter(Boolean);
  const tokens = parts.length > 0 ? parts : [raw];
  const plans = tokens.map(requiredPlanForSingleResolution);
  if (plans.includes('ultra')) return 'ultra';
  if (plans.includes('max')) return 'max';
  return 'pro';
}

export function isResolutionLockedForComposer(
  value: string,
  modality: string,
  account: ResolutionAccountLike,
  modelId: string | undefined,
  accountPlan: string | undefined,
  accountNotIncluded: boolean,
  highResLockedForPlan: boolean,
): boolean {
  if (modality === 'image') {
    const bareModelId = normalizeBareModelId(modelId);
    if (account?.imageResolutionLimits) {
      return exceedsResolutionCap(value, imageResolutionCap(account, bareModelId));
    }
    // Legacy composer callers may have only a plan, without account-service limits.
    const cap = (account?.state === 'signed-in' && !account.billingUnavailable
      ? imageResolutionCapForPlan(account.plan, bareModelId) : undefined)
      ?? (!accountNotIncluded && accountPlan ? imageResolutionCapForPlan(accountPlan, bareModelId) : undefined);
    if (cap) return exceedsResolutionCap(value, cap);
  }
  return highResLockedForPlan && /^(2k|4k|8k|2160p|1440p)$/i.test(value.trim());
}
