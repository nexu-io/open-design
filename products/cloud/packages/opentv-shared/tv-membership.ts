import { z } from 'zod';

const id = z.string().trim().min(1).max(128);
const time = z.string().datetime({ offset: true });
const period = z.object({ startsAt: time, endsBefore: time }).refine(
  v => Date.parse(v.startsAt) < Date.parse(v.endsBefore),
);
const presentation = z.object({
  tier: id, name: id, queue: z.enum(['standard', 'fast']), tone: z.enum(['neutral', 'green', 'violet']).transform(t => t === 'violet' ? 'neutral' : t),
});
const model = z.object({
  id, name: id, isNew: z.boolean().optional(),
  referenceExample: z.object({
    referenceSeconds: z.number().positive(), durationSeconds: z.number().int().positive(),
  }).optional(),
});
const terms = z.object({
  tier: id, model: id,
  discountPercent: z.number().int().min(1).max(99).optional(),
  discountDays: z.number().int().positive().optional(),
}).refine(t => !!t.discountPercent === !!t.discountDays);

// Public merchandising only. No authenticated balances, URLs or checkout amounts.
export const membershipConfig = z.object({
  plans: z.array(presentation).min(1).max(3),
  models: z.array(model).min(1).max(32),
  // Regular monthly capacity is independent of promotional grants and API top-ups.
  outputExamples: z.array(z.object({
    name: id, specification: id, details: id.optional(), unit: z.enum(['second', 'image']),
    microsPerUnit: z.number().int().positive(), model: id.optional(),
    otherSpecs: z.array(z.object({
      specification: id, details: id.optional(), microsPerUnit: z.number().int().positive(),
    })).max(16).optional(),
  })).max(32).optional(),
  campaign: period.and(z.object({
    id, title: id, subtitle: id, models: z.array(id).min(1).max(32),
    terms: z.array(terms).max(192),
  })).optional(),
}).refine(({ plans, models, campaign }) => {
  const tiers = new Set(plans.map(p => p.tier));
  const ids = new Set(models.map(m => m.id));
  return tiers.size === plans.length && ids.size === models.length &&
    (!campaign || (campaign.models.every(m => ids.has(m)) &&
      campaign.terms.every(t => tiers.has(t.tier) && campaign.models.includes(t.model)) &&
      new Set(campaign.terms.map(t => JSON.stringify([t.tier, t.model]))).size === campaign.terms.length));
});
export interface PlanPerks {
  startsAt: string;
  // Rolling public campaigns are removed by disabling them in the shared catalog.
  endsBefore?: string;
  plans: Array<{
    tier: string;
    unlimited: Array<{ model: string; name: string; spec?: string; month: number; year: number }>;
  }>;
}
export type MembershipConfig = z.infer<typeof membershipConfig> & { planPerks?: PlanPerks };
export type Interval = 'month' | 'year';
export const mediaGrant = period.and(z.object({
  model: id, campaignId: id,
  maxResolution: id.optional(), maxDurationSeconds: z.number().positive().optional(),
}).and(z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unlimited'), concurrency: z.number().int().positive() }),
  z.object({ kind: z.literal('discount'), discountPercent: z.number().int().min(1).max(99) }),
])));
export type MediaGrant = z.infer<typeof mediaGrant>;

// Optional verified price comparison. A model's catalog/list price alone is insufficient.
export const comparisonQuote = z.object({
  model: id, campaignId: id, verified: z.literal(true), expiresAt: time,
  referenceSeconds: z.number().nonnegative().optional(),
  resolution: id, specification: z.string().min(1).max(256),
  officialPerSecondUsd: z.number().positive(), memberPerSecondUsd: z.number().positive(),
  durationSeconds: z.number().int().positive(),
});
export type ComparisonQuote = z.infer<typeof comparisonQuote>;
export interface PlanOption {
  tier: string;
  interval: Interval;
  action: string;
  dueUsd: number;
  renewalUsd: number;
  mediaUsd?: number;
  expiresAt?: string;
}
export interface MembershipData {
  config: MembershipConfig | null;
  workspaceId?: string;
  current?: { tier: string; interval: Interval | null; status?: string; availableUsd?: number; periodEnd?: string };
  offers: PlanOption[];
  grants: MediaGrant[];
  quotes: ComparisonQuote[];
  discounts: { model: string; discountPercent: number }[];
}

export function billingCycle(value?: string | null): Interval | null {
  if (value === 'monthly' || value === 'month') return 'month';
  if (value === 'yearly' || value === 'year') return 'year';
  return null;
}

export function visiblePlanPerks(perks: PlanPerks | undefined, now: number) {
  if (!perks || !(Date.parse(perks.startsAt) <= now)) return;
  if (perks.endsBefore !== undefined && !(now < Date.parse(perks.endsBefore))) return;
  return perks.plans;
}

export function activePeriod(item: { startsAt: string; endsBefore: string }, now: number) {
  return Date.parse(item.startsAt) <= now && now < Date.parse(item.endsBefore);
}

export function activeGrants(grants: MediaGrant[], now: number) {
  const result = new Map<string, MediaGrant>();
  for (const grant of grants) {
    if (!activePeriod(grant, now)) continue;
    const key = JSON.stringify([grant.model, grant.kind, grant.campaignId, grant.maxResolution, grant.maxDurationSeconds,
      grant.kind === 'discount' ? grant.discountPercent : grant.concurrency]);
    const old = result.get(key);
    if (!old || Date.parse(grant.endsBefore) > Date.parse(old.endsBefore)) result.set(key, grant);
  }
  return [...result.values()].sort((a, b) => Number(b.kind === 'unlimited') - Number(a.kind === 'unlimited') ||
    Date.parse(b.endsBefore) - Date.parse(a.endsBefore));
}

export function equivalentRate(offer: PlanOption, quote: ComparisonQuote, renewal = false) {
  return effectiveUnitPrice(offer, quote.memberPerSecondUsd, renewal);
}

export function effectiveUnitPrice(offer: PlanOption | undefined, unitUsd: number, renewal = false) {
  if (!offer?.mediaUsd || offer.mediaUsd <= 0 || !Number.isFinite(offer.mediaUsd)) return;
  const perMonth = (renewal ? offer.renewalUsd : offer.dueUsd) / (offer.interval === 'year' ? 12 : 1);
  const rate = unitUsd * perMonth / offer.mediaUsd;
  return rate > 0 && Number.isFinite(rate) ? rate : undefined;
}

export function outputCount(mediaUsd: number | undefined, microsPerUnit: number) {
  if (!mediaUsd || mediaUsd <= 0 || !Number.isFinite(mediaUsd) || !Number.isSafeInteger(microsPerUnit) || microsPerUnit <= 0) return;
  return Math.floor(Math.round(mediaUsd * 1e6) / microsPerUnit);
}

export function campaignRate(offer: PlanOption | undefined, quote: ComparisonQuote, percent?: number) {
  if (!offer || !percent || !quote.verified ||
    Math.abs(quote.officialPerSecondUsd * (1 - percent / 100) - quote.memberPerSecondUsd) >= 0.000001) return;
  const rate = equivalentRate(offer, quote);
  if (!rate || !Number.isFinite(rate)) return;
  const savings = Math.round(1000 * (1 - rate / quote.officialPerSecondUsd)) / 10;
  const renewal = offer.interval === 'month' && offer.dueUsd !== offer.renewalUsd
    ? equivalentRate(offer, quote, true) : undefined;
  return { rate, savings, renewal };
}

// A bare zero can also mean an unpriced model. Require a scoped, expiring waiver.
export function confirmedWaiver(raw: unknown, workspaceId: string, model: string, now: number) {
  const parsed = z.object({
    exact: z.literal(true), credits: z.literal(0), range: z.literal(false).optional(),
    waiver_applied: z.literal(true), quote_expires_at: time, max_concurrent_tasks: z.number().int().positive().nullish(),
    workspace_id: id, model: id,
  }).safeParse(raw);
  if (!parsed.success) return;
  const q = parsed.data;
  if (q.workspace_id !== workspaceId || q.model !== model || Date.parse(q.quote_expires_at) <= now) return;
  return {
    costUsd: 0 as const,
    ...(q.max_concurrent_tasks ? { concurrency: q.max_concurrent_tasks } : {}),
    expiresAt: q.quote_expires_at,
  };
}
