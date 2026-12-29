import { useState } from 'react';
import { Button } from 'open-design-ui/button';
import RiInformationLine from 'open-design-ui/icons/information-line';
import {
  campaignRate, effectiveUnitPrice, outputCount,
  type ComparisonQuote, type Interval, type MembershipConfig, type PlanOption,
} from '@shared/tv-membership';
import type { useMembership } from './useMembership';

const clipSeconds = 5;

type Plan = MembershipConfig['plans'][number] & {
  offer?: PlanOption;
  terms: NonNullable<MembershipConfig['campaign']>['terms'];
};
type Row = {
  name: string;
  specification: string;
  unit: 'second' | 'image';
  values: (number | undefined)[];
  promo?: ComparisonQuote;
  details?: string;
};

export function ModelComparison({ plans, config, quotes, period, text: t }: {
  plans: Plan[]; config: MembershipConfig; quotes: ComparisonQuote[]; period: Interval;
  text: ReturnType<typeof useMembership>['text'];
}) {
  const [expanded, setExpanded] = useState(false);
  if (!plans.some(p => p.offer?.mediaUsd)) return null;
  // Older catalog entries include the input mode in the label as well as the tooltip.
  const referenceSuffix = ' · ' + t.withReference;
  function specLabel(spec: string) {
    return spec.endsWith(referenceSuffix) ? spec.slice(0, -referenceSuffix.length) : spec;
  }

  const examples = config.outputExamples ?? [];
  const outputs: Row[] = examples.map(row => {
    const reference = config.models.find(m => m.id === row.model)?.referenceExample;
    const sample = reference && row.otherSpecs?.find(spec => specLabel(spec.specification) === '720p');
    const rate = sample?.microsPerUnit ?? row.microsPerUnit;
    const cost = row.unit === 'second' ? rate * clipSeconds : rate;
    return { ...row, ...sample, values: plans.map(p => outputCount(p.offer?.mediaUsd, cost)) };
  });
  const prices: Row[] = [];
  // The launch table compares one video-reference sample per resolution. The
  // annual headline and cards use separate no-input quotes for their examples.
  const comparisons = config.models.flatMap(model => {
    const rows = quotes.filter(q => q.model === model.id);
    if (!model.referenceExample) return rows.map(quote => ({ model, quote }));
    return ['720p', '1080p', '4K'].flatMap(resolution => {
      const quote = rows.find(q => q.resolution === resolution && q.referenceSeconds);
      return quote ? [{ model, quote }] : [];
    });
  });
  for (const { model, quote } of comparisons) {
    const values = plans.map(p => campaignRate(p.offer, quote,
      p.terms.find(term => term.model === quote.model)?.discountPercent)?.rate);
    if (values.some(v => v != null)) prices.push({
      name: model.name, unit: 'second', specification: quote.resolution,
      promo: quote, values, details: [quote.specification, t.price + ' $' + quote.officialPerSecondUsd,
        t.member + ' $' + quote.memberPerSecondUsd].join(' · '),
    });
  }
  // A regular output example must never stand in for a missing campaign quote.
  const promoIds = new Set(plans.flatMap(p => p.terms.map(term => term.model)));
  const promoNames = new Set(config.models.filter(m => promoIds.has(m.id)).map(m => m.name));
  const regular = examples.filter(row => !(row.model ? promoIds.has(row.model) : promoNames.has(row.name)));
  for (const row of regular) {
    const specs = expanded && row.otherSpecs
      ? [row, ...row.otherSpecs].sort((a, b) => a.specification.localeCompare(b.specification, 'en', { numeric: true }))
      : [row];
    for (const spec of specs) {
      prices.push({
        name: row.name, unit: row.unit, specification: spec.specification, details: spec.details,
        values: plans.map(p => effectiveUnitPrice(p.offer, spec.microsPerUnit / 1e6)),
      });
    }
  }

  function table(rows: Row[], pricing: boolean) {
    if (!rows.length) return null;
    const title = pricing ? t.prices : t.capacity;
    const billing = period === 'year' ? t.yearly : t.monthly;
    return <section className={pricing ? 'tm-table tm-prices' : 'tm-table tm-output'}>
      <header>
        <h2>{title}</h2>
        {pricing && regular.some(r => r.otherSpecs?.length) &&
          <Button variant="plain" size="sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? t.less : t.specs}
          </Button>}
      </header>
      <div className="tm-output-scroll"><table aria-label={title}>
        <thead><tr>
          <th>{pricing ? (period === 'year' ? t.firstYear : t.firstMonth) + ' · ' + t.useAll : billing + ' · ' + t.budget}</th>
          {plans.map(p => <th key={p.tier} scope="col">{p.name}
            {!pricing && <b>{p.offer?.mediaUsd ? '$' + p.offer.mediaUsd.toLocaleString() : '—'}</b>}
          </th>)}
        </tr></thead>
        {(['second', 'image'] as const).map(unit => {
          const group = rows.filter(row => row.unit === unit);
          const video = unit === 'second';
          const label = video ? (pricing ? t.video : t.videoClips(clipSeconds)) : t.image;
          const format = (value: number) => pricing
            ? '$' + value.toFixed(4) + (video ? t.second : t.perImage)
            : video ? t.clips(value) : value.toLocaleString() + t.imgs;
          return group.length > 0 && <tbody key={unit}>
            <tr><th colSpan={plans.length + 1} scope="rowgroup">{label}</th></tr>
            {group.map(({ name, specification, promo, values, details }) =>
              <tr key={JSON.stringify([name, specification, promo?.specification])} data-promo={promo ? true : undefined}>
                <th scope="row">{name} <small>{specLabel(specification)}</small>
                  {promo && <b>{t.promoRate}</b>}
                  {details && <Button variant="plain" className="tv-info" aria-label={details} data-icon-tooltip={details}>
                    <RiInformationLine size={14} aria-hidden="true" />
                  </Button>}
                </th>
                {values.map((value, i) => <td key={plans[i].tier}>
                  {value == null ? '—' : format(value)}
                </td>)}
              </tr>)}
          </tbody>;
        })}
      </table></div>
    </section>;
  }
  return <>{table(prices, true)}{table(outputs, false)}</>;
}
