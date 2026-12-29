import { z } from 'zod';
import { Hono } from 'hono';
import { endpoints } from '../../../packages/opentv-shared/api-environment.ts';
import { resolvePricingPrismEnv, toPrismPricingLocale } from '../../../packages/opentv-shared/prism-pricing.ts';
import {
  billingCycle, comparisonQuote, mediaGrant, membershipConfig,
  type MembershipConfig, type MembershipData, type PlanOption,
} from '../../../packages/opentv-shared/tv-membership.ts';
import { pricingClient } from './pricing-client.ts';
import { getOpenTvPricingConfig } from './pricing-cms.ts';
import type { ProviderService } from './providers/store.ts';
import { fetchOpenDesignJson, getOpenDesignBearer, OPENDESIGN_WORKSPACES_PATH } from './providers/opendesign.ts';

const usd = z.string().regex(/^\d+(?:\.\d{1,6})?$/).transform(Number).pipe(z.number().nonnegative());
const timestamp = z.string().datetime({ offset: true });
const interval = z.enum(['month', 'year', 'monthly', 'yearly']).transform(billingCycle);
const price = z.object({
  amountUsd: usd,
  offer: z.object({ finalPriceUsd: usd, annualOfferExpiresAt: timestamp.optional() }).optional(),
});
const action = z.object({ kind: z.string() });
const catalog = z.object({
  currency: z.literal('usd'),
  current: z.object({ tier: z.string(), interval: interval.nullable() }),
  plans: z.array(z.object({
    tier: z.string(), prices: z.object({ month: price, year: price }),
    actions: z.object({ month: action, year: action }),
    monthlyPaygCredits: z.string().regex(/^\d+$/).optional(),
  })),
});
// A new grant type or an unverified quote must not hide valid sibling rows.
function validatedRows<T extends z.ZodType>(schema: T) {
  return z.array(schema.optional().catch(undefined))
    .transform(rows => rows.filter(row => row !== undefined)).optional().catch(undefined);
}
const snapshot = z.object({
  workspaceId: z.string(), plan: z.object({
    tier: z.string(), interval: z.string().nullish(), status: z.string().nullish(), currentPeriodEnd: timestamp.nullish(),
  }).optional(),
  walletBreakdown: z.array(z.object({ kind: z.string(), amountUsd: usd })).optional().catch(undefined),
  mediaBenefits: validatedRows(mediaGrant),
  mediaQuotes: validatedRows(comparisonQuote),
});
const modelDiscounts = z.object({
  workspaceId: z.string(),
  data: z.array(z.object({ model: z.string(), discountPercent: z.number().int().positive().max(100) })),
});
const cents = z.number().int().nonnegative();
const publicCatalog = z.object({
  currency: z.literal('USD'), plans: z.array(z.object({
    key: z.string(), audience: z.string(), availability: z.string(),
    offers: z.array(z.object({
      interval: z.enum(['monthly', 'yearly']), billingPeriodMonths: z.union([z.literal(1), z.literal(12)]),
      introBillingAmountMinor: cents.nullable(), renewalBillingAmountMinor: cents, creditGrantMinor: cents,
    })),
  })),
});

export async function readMembershipConfig(locale: string, resourceId?: string) {
  const env = resolvePricingPrismEnv();
  if (env === 'off' || !resourceId || !z.uuid().safeParse(resourceId).success) return null;
  const result = await pricingClient(env).resource(resourceId, {
    locale: toPrismPricingLocale(locale), parse: raw => membershipConfig.parse(raw),
  });
  return result.data;
}

type Workspace = { token: string; apiUrl: string; workspaceId: string };

export async function loadMembership(config: MembershipConfig, auth?: Workspace): Promise<MembershipData> {
  const signal = AbortSignal.timeout(6000);
  const root = (auth?.apiUrl ?? endpoints.api).replace(/\/+$/, '') + OPENDESIGN_WORKSPACES_PATH;
  const get = async (path: string) => {
    if (!auth) return;
    const res = await fetchOpenDesignJson(new URL(path.slice(1), root + '/').href, auth.token, { signal, workspaceId: auth.workspaceId });
    return res.ok ? res.data : undefined;
  };
  const billing = '/' + encodeURIComponent(auth?.workspaceId ?? '') + '/billing/';
  const [plans, state, discounts, published] = await Promise.all([
    get(billing + 'commerce/catalog').then(data => catalog.safeParse(data).data),
    get(billing + 'snapshot').then(data => snapshot.safeParse(data).data),
    get('/../billing/model-discounts').then(data => modelDiscounts.safeParse(data).data),
    fetchOpenDesignJson(new URL('../public/pricing/latest', root + '/').href, '', { signal })
      .then(res => res.ok ? publicCatalog.safeParse(res.data).data : undefined),
  ]);
  if (auth && (!state || state.workspaceId !== auth.workspaceId ||
    (plans && state.plan && plans.current.tier !== state.plan.tier))) throw new Error('Membership workspace changed');
  const offers: PlanOption[] = [];
  for (const { tier } of config.plans) {
    const entry = plans?.plans.find(p => p.tier === tier);
    const product = published?.plans.find(p => p.key === tier && p.audience === 'personal' && p.availability === 'available');
    for (const period of ['month', 'year'] as const) {
      const reference = product?.offers.find(p => p.interval === (period === 'year' ? 'yearly' : 'monthly')
        && p.billingPeriodMonths === (period === 'year' ? 12 : 1));
      const mediaUsd = entry?.monthlyPaygCredits !== undefined ? Number(entry.monthlyPaygCredits) / 10000
        : reference && reference.creditGrantMinor / 100 / reference.billingPeriodMonths;
      if (entry) {
        const { amountUsd, offer } = entry.prices[period];
        offers.push({ tier, interval: period, action: entry.actions[period].kind,
          dueUsd: offer?.finalPriceUsd ?? amountUsd, renewalUsd: amountUsd, mediaUsd,
          expiresAt: offer?.annualOfferExpiresAt });
      } else if (!auth && reference) {
        offers.push({ tier, interval: period, action: 'purchase', mediaUsd,
          dueUsd: (reference.introBillingAmountMinor ?? reference.renewalBillingAmountMinor) / 100,
          renewalUsd: reference.renewalBillingAmountMinor / 100 });
      }
    }
  }
  const lots = state?.walletBreakdown?.filter(lot => lot.kind === 'plan_grant');
  const current = plans?.current ?? (state?.plan && { tier: state.plan.tier, interval: null });
  // Match campaign IDs and full model IDs. Other campaigns keep their own grants.
  const campaign = config.campaign;
  const matchesCampaign = (row: { campaignId: string; model: string }) =>
    campaign?.id === row.campaignId && campaign.models.includes(row.model);
  const listed = new Set(config.models.map(m => m.id));
  return { config, workspaceId: auth?.workspaceId, offers,
    current: current && { ...current, interval: current.interval ?? billingCycle(state?.plan?.interval),
      status: state?.plan?.status ?? undefined, periodEnd: state?.plan?.currentPeriodEnd ?? undefined,
      availableUsd: lots?.reduce((sum, lot) => sum + lot.amountUsd, 0) },
    grants: state?.mediaBenefits?.filter(g => g.campaignId !== campaign?.id || matchesCampaign(g)) ?? [],
    quotes: state?.mediaQuotes?.filter(matchesCampaign) ?? [],
    discounts: discounts && discounts.workspaceId === auth?.workspaceId ? discounts.data.filter(d => listed.has(d.model)) : [],
  };
}

export function membershipRoutes(
  providers: ProviderService, report: (error: unknown) => void,
  readConfig: (locale: string) => Promise<MembershipConfig | null> = async locale => {
    const { membershipResourceId, planPerks } = await getOpenTvPricingConfig({ locale, onFailure: report });
    const membership = await readMembershipConfig(locale, membershipResourceId);
    return membership && { ...membership, planPerks };
  },
) {
  return new Hono().get('/membership', async c => {
    c.header('Cache-Control', 'no-store');
    try {
      const config = await readConfig(c.req.query('locale') ?? '');
      if (!config) return c.json({ config: null });
      const scope = c.req.header('X-OpenTV-Account-Scope');
      if (!scope) return c.json(await loadMembership(config));
      const data = await providers.withWorkflowAccount(scope, async () => {
        const auth = await getOpenDesignBearer(undefined, scope);
        if (auth?.workspaceId) return loadMembership(config, { ...auth, workspaceId: auth.workspaceId });
      });
      const current = await providers.getAccountStatus();
      if (!data || current.accountScope !== scope || current.workspaceId !== data.workspaceId)
        return c.json({ error: 'workspace_changed' }, 409);
      return c.json(data);
    } catch (error) {
      report(error);
      return c.json({ error: 'membership_unavailable' }, 503);
    }
  });
}
