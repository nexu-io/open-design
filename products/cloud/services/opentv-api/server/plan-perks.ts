import { z } from 'zod';
import type { PlanPerks } from '../../../packages/opentv-shared/tv-membership.ts';

const label = z.string().min(1).max(128);
const days = z.number().int().positive();
const duration = { monthlyUnlimitedDays: days, yearlyUnlimitedDays: days };
const variant = z.object({
  id: label, ...duration, imageSpec: label, videoSpec: label,
});
const access = z.object({
  modelId: label, available: z.boolean(), perk: z.string().optional(),
  specLabel: label.optional(), ultraSpecBind: z.string().optional(),
});
const catalog = z.object({
  campaign: z.object({
    enabled: z.literal(true), startsAt: z.string().datetime({ offset: true }), endsAt: z.string().datetime({ offset: true }).optional(),
    unlimitedPerks: z.object({ highlightModelIds: z.array(label) }),
  }),
  models: z.array(z.object({ id: label, name: label, kind: z.string().optional() })),
  plans: z.array(z.object({
    id: label, variants: z.array(variant).optional(),
    campaignPerks: z.object({ eligible: z.boolean(), ...duration }).partial().optional(),
    modelGroups: z.array(z.object({ models: z.array(access) })),
  })),
});

// Read the same eligible rows and variant-specific caps as the public pricing cards.
// This is an offer description only. Active workspace grants still come from billing.
export function readPlanPerks(raw: unknown): PlanPerks | undefined {
  const data = catalog.safeParse(raw).data;
  if (!data) return;
  const { unlimitedPerks, startsAt, endsAt } = data.campaign;
  const models = new Map(data.models.map(m => [m.id, m]));
  const mediaFirst = (id: string) => {
    const kind = models.get(id)?.kind;
    return kind === 'video' ? 0 : kind === 'image' ? 1 : kind === 'audio' ? 2 : 3;
  };
  const highlights = [...new Set(unlimitedPerks.highlightModelIds)]
    .filter(id => ['video', 'image', 'audio', '3d'].includes(models.get(id)?.kind ?? ''))
    .sort((a, b) => mediaFirst(a) - mediaFirst(b));
  const plans: PlanPerks['plans'] = [];
  for (const plan of data.plans) {
    const perks = plan.campaignPerks;
    if (!perks?.eligible) continue;
    const entries = plan.modelGroups.flatMap(group => group.models);
    for (const v of plan.variants?.length ? plan.variants : [undefined]) {
      const month = v?.monthlyUnlimitedDays ?? perks.monthlyUnlimitedDays;
      const year = v?.yearlyUnlimitedDays ?? perks.yearlyUnlimitedDays;
      if (!month || !year) continue;
      const unlimited = highlights.flatMap(model => {
        const name = models.get(model)?.name;
        const item = entries.find(m => m.modelId === model && m.available && m.perk === 'unlimited');
        if (!item || !name) return [];
        const spec = item.ultraSpecBind === 'imgSpec' ? v?.imageSpec :
          item.ultraSpecBind === 'happywanSpec' ? v?.videoSpec : item.specLabel;
        return [{ model, name, spec, month, year }];
      });
      plans.push({ tier: v?.id ?? plan.id, unlimited });
    }
  }
  return { startsAt, endsBefore: endsAt, plans };
}
