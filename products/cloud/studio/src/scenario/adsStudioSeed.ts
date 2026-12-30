import type { AssetReference } from '../../../shared/asset-library';
import { STUDIO_LOGOUT_REVISION } from '../../../shared/draft-carry';
import type { ScenarioId } from '../../../shared/scenarios';
import { activeSignupGrant, signupGrantSupportsImage, type SignupGrantUsage } from '../../../shared/signup-grant';
import type { WorkflowChannelPack } from '../../../shared/workflow-channel';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';

const MARKETING_STUDIO_USED_PREFIX = 'om.marketingStudio.used.v2:';

export function productUrlGuidance(urlPart: string | undefined, starter: boolean, hasPhoto: boolean) {
  if (!urlPart) return null;
  if (!starter) {
    if (hasPhoto) {
      return `- Product URL guidance: Ground visuals primarily in the uploaded product photo/screenshot. Use ${urlPart} only for verifiable product facts, and skip inaccessible pages without blocking generation.`;
    }
    return `- Product URL guidance: Inspect ${urlPart} using available web/browser tools to ground the exact product name, appearance, selling points, price, and official product photos (import useful product photos into the asset library for visual consistency). If the site hits an anti-bot wall, rate limit, login wall, CAPTCHA, or empty shell with no verifiable product details, stop immediately without fabricating product details or generating substitute generic artwork — reply in 1–2 plain jargon-free sentences asking the user to paste or upload a product photo or product-page screenshot (or send the product name and key selling points).`;
  }
  if (hasPhoto) return `- Product URL guidance: Keep the uploaded photo as the sole reference. Use ${urlPart} only for verifiable product facts. Skip inaccessible pages.`;
  return `- Product URL guidance: Inspect ${urlPart} for verified product facts and an official image. Respect access restrictions. Follow the starter credit rules above if the page or image is unavailable.`;
}

export function heroSignupGrantGuidance(
  usage: SignupGrantUsage | undefined,
  input: 'brief' | 'photo' | 'url',
): string | null {
  const grant = activeSignupGrant(usage);
  if (!grant) return null;
  const modelsFor = (count: 0 | 1) => grant.models
    .filter(model => signupGrantSupportsImage(model, count))
    .map(model => model.modelId || model.publicModelId)
    .filter(Boolean)
    .join(', ');
  const withPhoto = input === 'brief' ? '' : modelsFor(1);
  const withoutPhoto = input === 'photo' ? '' : modelsFor(0);
  if (!withPhoto && !withoutPhoto) {
    return '- No starter credit image model supports this input. Explain the limitation without invoking paid generation or dropping the product reference.';
  }
  const guidance = [
    '- Free starter credit: Use only an eligible image model with its allowed default quality and size. Do not switch to paid generation.',
    'Agent calls can consume credits even when no image is generated. Report only verified charges and do not claim the balance is unchanged.',
    'Deliver the generated image directly as the only artwork. Put the headline and bullet points in the reply. Skip separate layouts, exports, and duplicate imports.',
    'Use only published aspect ratio and resolution pairs for the selected operation. Omit optional size settings when unsure.',
  ];
  if (input === 'photo') {
    guidance.push(`Use the uploaded product photo as the sole reference with: ${withPhoto}.`);
  } else if (withPhoto) {
    guidance.push(`After importing one product photo, use it as the sole reference with: ${withPhoto}.`);
    guidance.push('If import fails, stop and in 1–2 plain sentences ask the user to upload a product photo or product-page screenshot (exactly one photo, do not suggest multiple uploads).');
  }
  if (input === 'url') {
    guidance.push('If the product cannot be verified, stop. Never invent product details or generate a substitute.');
    if (!withPhoto) guidance.push('In 1–2 plain sentences ask the user to paste key product details if the page is inaccessible.');
  }
  if (withoutPhoto) guidance.push(`Without a reference, use: ${withoutPhoto}.`);
  return guidance.join(' ');
}

export function resolveMarketingStudioAccountKey(
  account: { state?: string; userId?: string; appUserId?: string | null; user?: { email?: string } } | null | undefined,
  cloudGuest: boolean,
): string | null {
  if (cloudGuest || !account) return null;
  if (account.state && account.state !== 'signed-in') return null;
  const raw = account.userId?.trim() || account.appUserId?.trim() || account.user?.email?.trim();
  return raw ? raw.toLowerCase() : null;
}

export function hasUsedMarketingStudio(accountKey: string | null | undefined): boolean {
  if (typeof window === 'undefined' || !accountKey) return false;
  try {
    return safeLocalStorage()?.getItem(`${MARKETING_STUDIO_USED_PREFIX}${accountKey}`) === '1';
  } catch {
    // fail-open: localStorage may be unavailable in restricted contexts
    return false;
  }
}

export function markMarketingStudioUsed(accountKey: string | null | undefined): void {
  if (typeof window === 'undefined' || !accountKey) return;
  try {
    safeLocalStorage()?.setItem(`${MARKETING_STUDIO_USED_PREFIX}${accountKey}`, '1');
  } catch {
    // fail-open: localStorage may be unavailable or full
  }
}

export type UploadedSeedReference = {
  reference: AssetReference;
  name: string;
};

export type GameDeliverySlotId =
  | 'cover'
  | 'social'
  | 'store-shots'
  | 'promo-video'
  | 'in-game-offers';

export type AdsChannelPackId = WorkflowChannelPack;

export type AdsHeroGuestDraft = {
  heroUrl: string;
  channelId: AdsChannelPackId;
  styleId: string;
  styleTemplateId?: string;
  createdAt: number;
};

export type AdsStudioSeed = {
  targetScenarioId?: ScenarioId;
  url?: string;
  brand?: string;
  idea?: string;
  salePrice?: string;
  originalPrice?: string;
  promoCode?: string;
  commerceGoal?: string;
  aspect?: string;
  sizePack?: string;
  channelPack?: AdsChannelPackId;
  channelLabel?: string;
  stylePresetId?: string;
  isGameSeed?: boolean;
  targetDeliverySlot?: GameDeliverySlotId;
  preselectedSpecId?: string;
  batchCount?: number;
  sourceTemplateId?: string;
  sourceTemplateTitle?: string;
  sourceTemplatePoster?: string;
  customProductPreview?: string | null;
  uploadedReference?: UploadedSeedReference | null;
  uploadedReferences?: UploadedSeedReference[];
  preferredSourceMode?: 'upload' | 'url';
  /** Explicitly starts a blank new draft without auto-resuming the latest historical run. */
  startBlank?: boolean;
  createdAt: number;
};

export type PersistedVisualSeed = {
  sourceTemplateId?: string;
  sourceTemplateTitle?: string;
  sourceTemplatePoster?: string;
  customProductPreview?: string | null;
  brand?: string;
  isGameSeed?: boolean;
  targetDeliverySlot?: GameDeliverySlotId;
  preselectedSpecId?: string;
};

const SEED_STORAGE_KEY = 'om-ads-studio-seed';
const HERO_GUEST_DRAFT_KEY = 'om-ads-hero-guest-draft';
const HERO_GUEST_DRAFT_TTL_MS = 30 * 60 * 1000;
export const RUN_VISUAL_PREFIX = 'om-ads-run-visual:';
const RUN_PANEL_STORAGE_PREFIX = 'om-ads-run-panel:';
const SEED_TTL_MS = 10 * 60 * 1000;
const STRICT_MODE_REPLAY_MS = 1500;

export function readSavedOutputsPanelPref(runId: string | null | undefined): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('view') === 'outputs') return true;
    const effectiveRunId = runId || params.get('run');
    if (!effectiveRunId) return false;
    return safeSessionStorage()?.getItem(RUN_PANEL_STORAGE_PREFIX + effectiveRunId) === 'outputs';
  } catch {
    // fail-open: Restricted browser storage should never block opening the deliverables board.
    return false;
  }
}

export function saveAdsHeroGuestDraft(draft: Omit<AdsHeroGuestDraft, 'createdAt'>): void {
  if (typeof window === 'undefined') return;
  try {
    safeSessionStorage()?.setItem(
      HERO_GUEST_DRAFT_KEY,
      JSON.stringify({ ...draft, createdAt: Date.now(), revision: safeLocalStorage()?.getItem(STUDIO_LOGOUT_REVISION) }),
    );
  } catch {
    // fail-open: browser storage may be unavailable
  }
}

export function consumeAdsHeroGuestDraft(): AdsHeroGuestDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const storage = safeSessionStorage();
    const raw = storage?.getItem(HERO_GUEST_DRAFT_KEY);
    if (!raw) return null;
    storage?.removeItem(HERO_GUEST_DRAFT_KEY);
    const parsed = JSON.parse(raw) as AdsHeroGuestDraft & { revision?: string | null };
    if (!parsed || typeof parsed.createdAt !== 'number') return null;
    if (parsed.revision !== safeLocalStorage()?.getItem(STUDIO_LOGOUT_REVISION)) return null;
    if (Date.now() - parsed.createdAt > HERO_GUEST_DRAFT_TTL_MS) return null;
    return parsed;
  } catch {
    // fail-open: sessionStorage may be unavailable or contain corrupt draft JSON
    return null;
  }
}

export function clearAdsHeroGuestDraft(): void {
  if (typeof window === 'undefined') return;
  try {
    safeSessionStorage()?.removeItem(HERO_GUEST_DRAFT_KEY);
  } catch {
    // fail-open
  }
}

export function writeSavedOutputsPanelPref(runId: string | null | undefined, open: boolean): void {
  if (!runId || typeof window === 'undefined') return;
  try {
    const storage = safeSessionStorage();
    if (open) storage?.setItem(RUN_PANEL_STORAGE_PREFIX + runId, 'outputs');
    else storage?.removeItem(RUN_PANEL_STORAGE_PREFIX + runId);
  } catch {
    // fail-open: Persisting the outputs panel view preference is optional.
  }
}

let memorySeed: AdsStudioSeed | null = null;
let lastConsumed: { scenarioId: ScenarioId; seed: AdsStudioSeed; consumedAt: number } | null = null;

export function setAdsStudioSeed(seed: Omit<AdsStudioSeed, 'createdAt'>): void {
  const payload: AdsStudioSeed = { ...seed, createdAt: Date.now() };
  memorySeed = payload;
  lastConsumed = null;
  try {
    window.sessionStorage.setItem(SEED_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // fail-open: sessionStorage may be unavailable in private mode or quota-exceeded contexts
  }
}

export function seedAdsStudioFromTemplate(
  scenarioId: ScenarioId,
  payload: {
    brand: string;
    sellingPoint: string;
    priceTag: string;
    aspect: string;
    template: { id: string; titleZh: string; titleEn: string; poster: string };
    customProductPreview?: string | null;
    uploadedReference?: UploadedSeedReference | null;
  },
  isZh: boolean,
): void {
  setAdsStudioSeed({
    targetScenarioId: scenarioId,
    ...(payload.brand.trim() ? { brand: payload.brand.trim() } : {}),
    ...(payload.sellingPoint.trim() ? { idea: payload.sellingPoint.trim() } : {}),
    salePrice: payload.priceTag.trim() || undefined,
    aspect: payload.aspect,
    sourceTemplateId: payload.template.id,
    sourceTemplateTitle: isZh ? payload.template.titleZh : payload.template.titleEn,
    sourceTemplatePoster: payload.template.poster,
    customProductPreview: payload.customProductPreview,
    uploadedReference: payload.uploadedReference,
  });
}

export function peekAdsStudioSeed(scenarioId: ScenarioId): AdsStudioSeed | null {
  return readAdsStudioSeed(scenarioId, false);
}

export function consumeAdsStudioSeed(scenarioId: ScenarioId): AdsStudioSeed | null {
  return readAdsStudioSeed(scenarioId, true);
}

function readAdsStudioSeed(scenarioId: ScenarioId, consume: boolean): AdsStudioSeed | null {
  let candidate = memorySeed;
  if (!candidate) {
    try {
      const raw = window.sessionStorage.getItem(SEED_STORAGE_KEY);
      if (raw) candidate = JSON.parse(raw) as AdsStudioSeed;
    } catch {
      candidate = null;
    }
  }
  if (!candidate) {
    // React 18 StrictMode runs mount effects twice in dev; replay the just-consumed seed
    if (
      lastConsumed &&
      lastConsumed.scenarioId === scenarioId &&
      Date.now() - lastConsumed.consumedAt < STRICT_MODE_REPLAY_MS
    ) {
      return lastConsumed.seed;
    }
    return null;
  }
  if (Date.now() - candidate.createdAt > SEED_TTL_MS) {
    if (consume) clearAdsStudioSeed();
    return null;
  }
  if (candidate.targetScenarioId && candidate.targetScenarioId !== scenarioId) {
    return null;
  }
  if (!consume) return candidate;
  lastConsumed = { scenarioId, seed: candidate, consumedAt: Date.now() };
  memorySeed = null;
  try {
    window.sessionStorage.removeItem(SEED_STORAGE_KEY);
  } catch {
    // ignore
  }
  return candidate;
}

export function clearAdsStudioSeed(): void {
  memorySeed = null;
  lastConsumed = null;
  try {
    window.sessionStorage.removeItem(SEED_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function saveRunVisualSeed(key: string, seed: PersistedVisualSeed | null): void {
  try {
    if (!seed) {
      window.sessionStorage.removeItem(`${RUN_VISUAL_PREFIX}${key}`);
      return;
    }
    window.sessionStorage.setItem(`${RUN_VISUAL_PREFIX}${key}`, JSON.stringify(seed));
  } catch {
    // fail-open: sessionStorage may be unavailable in private mode or quota-exceeded contexts
  }
}

export function readRunVisualSeed(key: string): PersistedVisualSeed | null {
  try {
    const raw = window.sessionStorage.getItem(`${RUN_VISUAL_PREFIX}${key}`);
    return raw ? (JSON.parse(raw) as PersistedVisualSeed) : null;
  } catch {
    // fail-open: sessionStorage may be unavailable or contain corrupt visual seed JSON
    return null;
  }
}
