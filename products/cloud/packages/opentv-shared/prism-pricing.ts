import { API_ENV, desktopEnvironment } from './api-environment.ts';
import type { PlanPerks } from './tv-membership.ts';
import { z } from 'zod';

/**
 * Canonical Prism CMS resource UUIDs for OpenTV pricing and model catalog display.
 * All Prism SDK calls must use immutable Resource UUIDs rather than slugs.
 * Display prices loaded from Prism are reference-only; AMR billing endpoints remain
 * the sole authority for wallet balances, promo eligibility, and checkout settlement.
 */
export const PRISM_COROUTER_MODELS_RESOURCE_ID = '2a6d9b2b-ed89-4877-84f5-a1e1688450c7';
export const PRISM_SHARED_PRICING_RESOURCE_ID = '63c6e3b7-2a61-4532-96d0-da0e15069ad9';
export const OPENTV_PRISM_WORKSPACE_ID = '8a88b13c-652c-42c6-8843-a847c7c876c5';
export const PRISM_DEFAULT_CHANNEL = 'default';

export type PricingPrismEnv = 'prod' | 'dev' | 'off';
export type PricingCheckoutMode = 'direct' | 'console';

export interface GoPricingRow {
  slug: string;
  name: string;
  type: 'video' | 'image' | 'audio' | '3d' | 'llm';
  provider: string;
  icon: string;
  price: string;
  input: string;
  output: string;
}

export interface RepeatBonusTier {
  minimum: number;
  percent: number;
  title?: string;
  badge?: string;
}

export interface DesktopPricingModelSetting {
  label: string;
  micros: number | null;
}

export interface DesktopPricingModelRate {
  slug: string;
  name: string;
  icon: string;
  unit: 'request' | 'clip' | 'image';
  featured: boolean;
  settings: DesktopPricingModelSetting[];
}

export interface OpenTvPricingCmsConfig {
  source: 'prism' | 'fallback';
  environment: PricingPrismEnv;
  locale: string;
  checkoutMode: PricingCheckoutMode;
  membershipResourceId?: string;
  planPerks?: PlanPerks;
  presetsUsd: number[];
  minCustomUsd: number;
  largeAmountThresholdUsd: number;
  firstTopUpBonusPercent: number;
  salesContactEmail: string;
  repeatTiers: RepeatBonusTier[];
  modelMicrosBySlug: Record<string, number>;
  featuredRates?: DesktopPricingModelRate[];
  copyOverrides?: Record<string, string>;
  meta: {
    sharedPricingVersion?: string | null;
    sharedPricingSchemaVersion?: number | null;
    modelsCatalogVersion?: string | null;
    desktopPricingVersion?: string | null;
  };
}

export const DEFAULT_PRESETS_USD = [20, 40, 100, 200, 400] as const;
export const DEFAULT_MIN_CUSTOM_USD = 10;
export const MAX_CUSTOM_RECHARGE_USD = 999_999;
export const DEFAULT_LARGE_AMOUNT_THRESHOLD_USD = 1000;
export const DEFAULT_FIRST_TOPUP_BONUS_PERCENT = 50;
export const DEFAULT_SALES_CONTACT_EMAIL = 'support@open-design.ai';

export const DEFAULT_REPEAT_TIERS: readonly RepeatBonusTier[] = [
  { minimum: 200, percent: 10 },
  { minimum: 500, percent: 15 },
  { minimum: 1000, percent: 20 },
  { minimum: 3000, percent: 25 },
];

export function buildFallbackPricingConfig(
  environment: PricingPrismEnv = 'prod',
  locale = 'en',
): OpenTvPricingCmsConfig {
  return {
    source: 'fallback',
    environment,
    locale,
    checkoutMode: 'direct',
    presetsUsd: [...DEFAULT_PRESETS_USD],
    minCustomUsd: DEFAULT_MIN_CUSTOM_USD,
    largeAmountThresholdUsd: DEFAULT_LARGE_AMOUNT_THRESHOLD_USD,
    firstTopUpBonusPercent: DEFAULT_FIRST_TOPUP_BONUS_PERCENT,
    salesContactEmail: DEFAULT_SALES_CONTACT_EMAIL,
    repeatTiers: DEFAULT_REPEAT_TIERS.map((tier) => ({ ...tier })),
    modelMicrosBySlug: {},
    meta: {},
  };
}

/**
 * Resolve the explicit Prism environment. Production never falls back to dev.
 */
export function resolvePricingPrismEnv(override?: string): PricingPrismEnv {
  const raw = (override ?? process.env.OPENTV_PRISM_ENV ?? 'prod').trim().toLowerCase();
  if (raw === 'off' || raw === '0' || raw === 'false' || raw === 'disabled') return 'off';
  if (API_ENV === 'test') return 'dev';
  if (desktopEnvironment) return 'prod';
  if (raw === 'dev') return 'dev';
  return 'prod';
}

export function toPrismPricingLocale(locale?: string): string {
  const normalized = (locale ?? '').trim().toLowerCase();
  if (normalized.startsWith('zh')) return 'zh';
  if (normalized.startsWith('ja')) return 'ja';
  if (normalized.startsWith('ko')) return 'ko';
  return 'en';
}

const TRUSTED_ICON_ORIGINS = new Set(['https://go.open-design.ai', 'https://r.open-design.ai']);

function resolveTrustedIconUrl(rawIcon: string | undefined): string {
  if (!rawIcon?.trim()) return '';
  try {
    const resolved = new URL(rawIcon.trim(), 'https://go.open-design.ai');
    return TRUSTED_ICON_ORIGINS.has(resolved.origin) ? resolved.href : '';
  } catch {
    // fail-open: drop malformed or untrusted model icon URLs so the UI falls back cleanly.
    return '';
  }
}

const corouterImageTierRowSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  rate: z.number().positive(),
});

const corouterModelRowSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  type: z.enum(['video', 'image', 'audio', '3d', 'llm']),
  provider: z.string().min(1),
  icon: z.string().optional(),
  status: z.string().optional(),
  priceSummary: z.string().optional(),
  input: z.number().nonnegative().nullable().optional(),
  output: z.number().nonnegative().nullable().optional(),
  minRate: z.number().positive().nullable().optional(),
  imageGenRows: z.array(corouterImageTierRowSchema).nullable().optional(),
});

const corouterModelsContentSchema = z.object({
  models: z.array(corouterModelRowSchema).min(1),
});

function formatUsdCompact(value: number): string {
  return '$' + Number(value.toFixed(6)).toString();
}

function normalizeUnitSummary(summary: string): string {
  return summary.trim().replace(/\/1M\s+vid\s+tok$/i, '/1M vid');
}

function deriveImageMicros(model: z.infer<typeof corouterModelRowSchema>): number | null {
  if (model.type !== 'image') return null;
  if (model.imageGenRows?.length) {
    // Prefer default/1K/medium tier when available so card estimates match standard quality.
    const preferred =
      model.imageGenRows.find((r) => /\bdefault\b/i.test(r.label)) ??
      model.imageGenRows.find((r) => /^(1k|medium|standard)$/i.test(r.key.trim())) ??
      model.imageGenRows[0];
    if (preferred && Number.isFinite(preferred.rate) && preferred.rate > 0) {
      return Math.round(preferred.rate * 1_000_000);
    }
  }
  if (typeof model.minRate === 'number' && Number.isFinite(model.minRate) && model.minRate > 0) {
    return Math.round(model.minRate * 1_000_000);
  }
  return null;
}

/**
 * Parse Prism `corouterModels` content into OpenTV Go pricing rows and structured image micros.
 */
export function parseCorouterModelsContent(content: unknown): {
  rows: GoPricingRow[];
  imageMicrosBySlug: Record<string, number>;
} {
  const parsed = corouterModelsContentSchema.safeParse(content);
  if (!parsed.success) {
    throw new Error('Invalid Prism corouterModels payload');
  }
  const rows: GoPricingRow[] = [];
  const imageMicrosBySlug: Record<string, number> = {};
  const seen = new Set<string>();

  for (const model of parsed.data.models) {
    if (seen.has(model.slug)) continue;
    if (model.status && model.status !== 'active') continue;

    if (model.type === 'llm') {
      if (typeof model.input !== 'number' || typeof model.output !== 'number') continue;
      seen.add(model.slug);
      rows.push({
        slug: model.slug,
        name: model.name,
        type: 'llm',
        provider: model.provider,
        icon: resolveTrustedIconUrl(model.icon),
        price: '',
        input: formatUsdCompact(model.input),
        output: formatUsdCompact(model.output),
      });
      continue;
    }

    const price = model.priceSummary ? normalizeUnitSummary(model.priceSummary) : '';
    if (!price) continue;
    seen.add(model.slug);
    rows.push({
      slug: model.slug,
      name: model.name,
      type: model.type,
      provider: model.provider,
      icon: resolveTrustedIconUrl(model.icon),
      price,
      input: '',
      output: '',
    });

    const micros = deriveImageMicros(model);
    if (micros !== null) {
      imageMicrosBySlug[model.slug] = micros;
    }
  }

  const requiredTypes: Array<GoPricingRow['type']> = ['video', 'image', 'audio', '3d', 'llm'];
  if (!requiredTypes.every((type) => rows.some((row) => row.type === type))) {
    throw new Error('Incomplete Prism corouterModels catalog');
  }
  return { rows, imageMicrosBySlug };
}

const sharedPricingTopupTierSchema = z.object({
  title: z.string().min(1).optional(),
  badge: z.string().min(1).optional(),
  amountUsd: z.number().int().positive(),
  bonusPercent: z.number().int().positive().max(200),
});

const pricingCheckoutModeSchema = z.enum(['direct', 'console']);

const sharedPricingContentSchema = z.object({
  checkoutMode: z.unknown().optional(),
  desktopCheckoutMode: z.unknown().optional(),
  campaign: z
    .object({
      enabled: z.boolean().optional(),
      topup: z
        .object({
          checkoutMode: z.unknown().optional(),
          tiers: z.array(sharedPricingTopupTierSchema).min(1).optional(),
        })
        .optional(),
    })
    .optional(),
});

/**
 * Tolerant parser for the remote checkout mode fallback switch on the shared Pricing
 * resource (`campaign.topup.checkoutMode`, top-level `desktopCheckoutMode`, or `checkoutMode`).
 * Returns null if absent or unrecognized so v5/v6 payloads remain fully compatible.
 */
export function parseSharedPricingCheckoutMode(content: unknown): PricingCheckoutMode | null {
  if (!content || typeof content !== 'object') return null;
  const record = content as Record<string, unknown>;
  const campaign = record.campaign && typeof record.campaign === 'object'
    ? (record.campaign as Record<string, unknown>)
    : undefined;
  const topup = campaign?.topup && typeof campaign.topup === 'object'
    ? (campaign.topup as Record<string, unknown>)
    : undefined;
  for (const candidate of [topup?.checkoutMode, record.desktopCheckoutMode, record.checkoutMode]) {
    const parsed = pricingCheckoutModeSchema.safeParse(candidate);
    if (parsed.success) return parsed.data;
  }
  return null;
}

/**
 * Dual-compatible v5/v6 parser for the shared Pricing resource (read-only).
 * Returns null cleanly on v5 payloads that do not yet carry `campaign.topup.tiers`.
 */
export function parseSharedPricingRepeatTiers(content: unknown): RepeatBonusTier[] | null {
  const parsed = sharedPricingContentSchema.safeParse(content);
  if (!parsed.success) return null;
  const tiers = parsed.data.campaign?.topup?.tiers;
  if (!tiers?.length) return null;
  return [...tiers]
    .sort((a, b) => a.amountUsd - b.amountUsd)
    .map((tier) => ({
      minimum: tier.amountUsd,
      percent: tier.bonusPercent,
      ...(tier.title ? { title: tier.title } : {}),
      ...(tier.badge ? { badge: tier.badge } : {}),
    }));
}

const desktopModelRateSchema = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  icon: z.string().min(1),
  unit: z.enum(['request', 'clip', 'image']),
  featured: z.boolean().default(true),
  settings: z
    .array(
      z.object({
        label: z.string().min(1),
        micros: z.number().int().positive().nullable(),
      }),
    )
    .min(1),
});

/**
 * Single-locale English camelCase schema for an optional dedicated `opentv-pricing`
 * Prism resource hosted under the `od-motion` workspace.
 */
export const desktopPricingResourceSchema = z.object({
  checkoutMode: z.enum(['direct', 'console']).optional(),
  membershipResourceId: z.uuid().optional().catch(undefined),
  presetsUsd: z.array(z.number().int().min(DEFAULT_MIN_CUSTOM_USD)).min(1).max(10).optional(),
  minCustomUsd: z.number().int().min(1).max(10_000).transform(value => Math.max(DEFAULT_MIN_CUSTOM_USD, value)).optional(),
  largeAmountThresholdUsd: z.number().int().min(100).optional(),
  firstTopUpBonusPercent: z.number().int().min(1).max(200).optional(),
  salesContactEmail: z.string().email().optional(),
  featuredModels: z.array(desktopModelRateSchema).min(1).optional(),
  copy: z.record(z.string(), z.string()).optional(),
});

export type DesktopPricingResourceContent = z.infer<typeof desktopPricingResourceSchema>;
