import { usePricingSurface } from '../../store/usePricingSurface';
import { membershipAction, membershipContext } from '../../tracking/pricing';
import { trackUiClick } from '../../tracking/tracert';
import { usePricingImpression } from '../../tracking/usePricingImpression';
import { preview } from './Billing';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import RiFlashlightFill from 'open-design-ui/icons/flashlight-fill';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiInformationLine from 'open-design-ui/icons/information-line';
import { campaignRate, visiblePlanPerks, type Interval, type MediaGrant } from '@shared/tv-membership';
import { AttributedOutboundLink } from '../common/AttributedOutboundLink';
import { ModelComparison } from './ModelComparison';
import { useMembership } from './useMembership';

const dollars = (n: number, precision = 2) => '$' + Number(n.toFixed(precision)).toLocaleString('en-US', { maximumFractionDigits: precision });
type View = ReturnType<typeof useMembership>;

export function benefitLabel(g: MediaGrant, { text: t, date }: View) {
  const label = g.kind === 'discount' ? t.off(g.discountPercent) : t.unlimited + ' · ' + t.concurrent(g.concurrency);
  return [label, g.maxResolution, g.maxDurationSeconds && g.maxDurationSeconds + 's', t.until + ' ' + date(g.endsBefore)].filter(Boolean).join(' · ');
}

function Switch({ items, label, value, change }: {
  items: [string, string][]; label: string; value: string; change: (next: string) => void;
}) {
  return <Tabs variant="pill" size="sm" value={value} onValueChange={next => change(String(next))}>
    <TabsList aria-label={label}><TabsIndicator />
      {items.map(([id, title]) => <TabsTrigger key={id} value={id}>{title}</TabsTrigger>)}
    </TabsList>
  </Tabs>;
}

function Plans({ view, period, contact }: { view: View; period: Interval; contact: ReactNode }) {
  const { data, current, campaign, grants, text: t, date, now } = view;
  const context = membershipContext(view.signedIn, current, period, campaign?.id);
  const panel = useRef<HTMLDivElement>(null);
  const banner = useRef<HTMLElement>(null);
  const visit = !preview && !view.resolving ? view.scopeKey : undefined;
  usePricingImpression(panel, 'membership', visit, context);
  usePricingImpression(banner, 'membership_campaign', visit && campaign && JSON.stringify([visit, campaign.id]), context);
  const [expanded, setExpanded] = useState(false);
  const paid = current && current.tier !== 'free';
  const label = current?.status;
  const status = label && Object.hasOwn(t.status, label) ? t.status[label as keyof typeof t.status] : label;
  const summary = paid && <div className="tm-active">{[
    t.current + ' · ' + (data?.config?.plans.find(p => p.tier === current.tier)?.name ??
      current.tier.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase())),
    current.interval && (current.interval === 'month' ? t.monthly : t.yearly), status,
    current.periodEnd && t.until + ' ' + date(current.periodEnd),
    current.availableUsd != null && t.remaining + ' ' + dollars(current.availableUsd),
  ].filter(Boolean).join(' · ')}</div>;
  const manage = paid && <AttributedOutboundLink targetKind="billing_plan" hookId="pricing_modal_upgrade"
    area="pricing" element="manage_subscription" placementId="tv_membership_manage"
    membership={membershipAction(context)} variant="plain">{t.access} ↗</AttributedOutboundLink>;
  if (!data?.config) return <div className="tv-membership" ref={panel}>{summary}{manage}{contact}</div>;
  const { config } = data;
  const perks = visiblePlanPerks(config.planPerks, now);
  const liveOffers = data.offers.filter(p => !p.expiresAt || Date.parse(p.expiresAt) > now);
  const plans = config.plans.map(plan => ({
    ...plan, offer: liveOffers.find(p => p.tier === plan.tier && p.interval === period),
    terms: campaign?.terms.filter(term => term.tier === plan.tier) ?? [],
  }));
  const models = config.models.filter(m => campaign?.models.includes(m.id));
  const model = models[0];
  // The reference sample is a comparison example only. It never scopes the model discount.
  const quotes = data.quotes.filter(q => {
    const target = models.find(m => m.id === q.model);
    if (!target || q.campaignId !== campaign?.id || Date.parse(q.expiresAt) <= now) return false;
    const sample = target.referenceExample;
    return !q.referenceSeconds || !sample ||
      (q.referenceSeconds === sample.referenceSeconds && q.durationSeconds === sample.durationSeconds);
  });
  const examples = ['720p', '1080p'].flatMap(resolution => {
    const quote = quotes.find(q => q.model === model?.id && q.resolution === resolution && !q.referenceSeconds);
    return quote ? [quote] : [];
  });
  // Keep the annual headline independent of the card switch. Never substitute a reference-video price.
  const baseline = examples.find(q => q.resolution === '720p');
  const best = baseline && plans.flatMap(plan => {
    const annual = liveOffers.find(p => p.tier === plan.tier && p.interval === 'year');
    if (!annual || !['purchase', 'upgrade', 'switch_to_yearly', 'current'].includes(annual.action)) return [];
    const rate = campaignRate(annual, baseline, plan.terms.find(t => t.model === baseline.model)?.discountPercent);
    return rate ? [{ ...rate, name: plan.name }] : [];
  }).sort((a, b) => a.rate - b.rate)[0];
  const basis = best && baseline && [best.name, t.firstYear, baseline.resolution, t.noVideo, baseline.specification,
    t.price + ' ' + dollars(baseline.officialPerSecondUsd, 6), t.note].join(' · ');
  const left = campaign ? Math.ceil((Date.parse(campaign.endsBefore) - now) / 1000) : 0;
  const clock = (left >= 86400 ? t.days(Math.floor(left / 86400)) + ' ' : '') + [Math.floor(left / 3600) % 24, Math.floor(left / 60) % 60, left % 60].map(n => String(n).padStart(2, '0')).join(':');
  const active = grants.find(g => g.kind === 'discount' && g.campaignId === campaign?.id && campaign.models.includes(g.model));
  const discounts = models.flatMap(model => {
    const groups = new Map<string, string[]>();
    for (const plan of plans) {
      const row = plan.terms.find(r => r.model === model.id);
      if (!row?.discountDays || !row.discountPercent) continue;
      const label = t.promo(row.discountPercent, row.discountDays);
      groups.set(label, [...(groups.get(label) ?? []), plan.name]);
    }
    return Array.from(groups, ([label, names]) =>
      [models.length > 1 && model.name, names.join(' / '), label].filter(Boolean).join(' '));
  });
  return <div className="tv-membership" ref={panel}>
    {campaign && <section className="tm-banner" ref={banner}>
      <div className="tm-copy">
        <strong>{campaign.title}</strong>
        {best && <div className="tm-best">
          {t.from} <b>{dollars(best.rate, 3)}{t.bannerSecond}</b>
          {best.savings > 0 && ' · ' + t.saveUpTo(best.savings)}
          <span className="tv-info" role="img" tabIndex={0} aria-label={basis} data-icon-tooltip={basis}>
            <RiInformationLine size={14} aria-hidden="true" />
          </span>
        </div>}
        {discounts.map(offer => <span key={offer}>{offer}</span>)}
        <p>{campaign.subtitle}</p>
        {active && <p>{config.models.find(m => m.id === active.model)?.name} · {benefitLabel(active, view)}</p>}
      </div>
      <div className="tm-deadline">{t.ends}<time dateTime={campaign.endsBefore}>{clock}</time></div>
    </section>}
    {summary}
    {grants.length > 0 && <details className="tm-active" open>
      <summary>{t.available}</summary>
      {grants.map(g => <div key={JSON.stringify(g)}>
        <strong>{config.models.find(m => m.id === g.model)?.name ?? g.model}</strong> {benefitLabel(g, view)}
      </div>)}
    </details>}
    <div className="tm-grid">
      {plans.map(plan => {
        const { name, tier, tone, offer } = plan;
        const amounts = examples.flatMap(quote => {
          const estimate = campaignRate(offer, quote, plan.terms.find(t => t.model === quote.model)?.discountPercent);
          return estimate ? [{ quote, estimate }] : [];
        });
        const selected = current?.tier === tier && current.interval === period;
        const existing = perks?.find(p => p.tier === tier);
        const unlimited = (existing?.unlimited ?? []).filter(row =>
          !models.some(m => m.id === row.model || m.name === row.name));
        const remaining = unlimited.length - 7;
        const amount = offer && offer.dueUsd / (period === 'year' ? 12 : 1);
        const canChoose = offer && ['upgrade', 'switch_to_yearly', 'purchase'].includes(offer.action);
        return <article key={tier} data-tone={tone}>
          <h2>{name}</h2>
          <div className="tm-price">{amount != null ? dollars(amount) : '—'}<small>{t.month}</small></div>
          <div className="tm-renew">{offer ? [
            period === 'year' && t.due + ' ' + dollars(offer.dueUsd),
            t.renew + ' ' + dollars(offer.renewalUsd) + (period === 'year' ? t.perYear : t.month),
          ].filter(Boolean).join(' · ') : t.unavailable}</div>
          <p>{t.credit} <strong>{offer?.mediaUsd != null ? dollars(offer.mediaUsd) : '—'}</strong></p>
          {amounts.length > 0 && offer && amount != null && <div className="tm-rate">
            <div>{model.name}
              {amounts[0].estimate.savings > 0 && <span>{t.save(amounts[0].estimate.savings)}</span>}
            </div>
            {amounts.map(({ quote, estimate }) => <div key={quote.resolution}>
              <div>{quote.resolution}
                <Button variant="plain" className="tv-info" aria-label={t.effective + ' ' + quote.resolution}
                  data-icon-tooltip={[
                    t.noVideo, quote.specification, t.price + ' ' + dollars(quote.officialPerSecondUsd, 6),
                    t.member + ' ' + dollars(quote.memberPerSecondUsd, 6),
                    quote.durationSeconds + 's ' + t.cost + ' ' + dollars(quote.durationSeconds * quote.memberPerSecondUsd, 6),
                    dollars(quote.memberPerSecondUsd, 6) + ' × ' + dollars(amount) + ' ÷ ' + dollars(offer.mediaUsd!),
                    estimate.renewal && t.renew + ' ' + dollars(estimate.renewal, 4) + t.second,
                    t.note,
                  ].filter(Boolean).join(' · ')}>
                  <RiInformationLine size={14} aria-hidden="true" />
                </Button>
              </div>
              <b>${estimate.rate.toFixed(4)}{t.second}</b>
            </div>)}
          </div>}
          {canChoose && !selected ? <AttributedOutboundLink
            targetKind="billing_plan" hookId="pricing_modal_upgrade" area="pricing" element="subscribe"
            placementId="tv_membership_subscribe" campaign={context.campaign_id} membership={membershipAction(context, offer)}
            recommendedPlan={tier.split('_')[0]} variant="primary" size="md">{t.choose}</AttributedOutboundLink>
            : (selected || offer?.action === 'current') && <Button type="button" variant="secondary" disabled>{t.current}</Button>}
          {unlimited.length > 0 && <div className="tm-benefits">
            <strong>{t.perkCount(unlimited.length)} · {t[plan.queue]}</strong>
            {unlimited.slice(0, expanded ? unlimited.length : 7).map(row =>
              <div key={row.model} className="tm-benefit">
                <span><RiCheckLine size={14} aria-hidden="true" />{row.name}
                  {row.spec && <small>{row.spec}</small>}</span>
                <b>{plan.queue === 'fast' && <RiFlashlightFill size={14} aria-hidden="true" />}{t.days(row[period])} {t.unlimited}</b>
              </div>)}
            {remaining > 0 && <Button variant="plain" size="sm" aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}>{expanded ? t.less : t.more(remaining)}</Button>}
          </div>}
        </article>;
      })}
    </div>
    {contact}
    <ModelComparison plans={plans} config={config} quotes={quotes} period={period} text={t} />
    {manage}
  </div>;
}

export function MembershipView({
  children, busy, walletFocusSeq = 0, onTabChange, contact,
}: {
  children: ReactNode; busy?: boolean; walletFocusSeq?: number; onTabChange?: (tab: 'plans' | 'wallet') => void; contact: ReactNode;
}) {
  const view = useMembership();
  const { data, campaign, text: t, error, reload } = view;
  const [chosenPeriod, setPeriod] = useState<Interval>();
  const period = chosenPeriod ?? view.current?.interval ?? 'year';
  const [tab, setTab] = useState<'plans' | 'wallet'>();
  const [lastWalletSeq, setLastWalletSeq] = useState(walletFocusSeq);
  if (walletFocusSeq !== lastWalletSeq) {
    setLastWalletSeq(walletFocusSeq);
    if (tab !== 'wallet') setTab('wallet');
  }
  const walletOnly = !data?.config && !error && (!view.current || view.current.tier === 'free');
  const selected = walletOnly || busy ? 'wallet' : tab ?? (campaign ? 'plans' : 'wallet');
  const surface = view.resolving ? null : selected === 'plans' ? 'plans' : 'wallet';
  useLayoutEffect(() => {
    usePricingSurface.setState(surface);
    return () => usePricingSurface.setState(null);
  }, [surface]);
  if (walletOnly) return children;
  const context = membershipContext(view.signedIn, view.current, period, campaign?.id);
  return <>
    <div className="tm-toolbar">
      <div className="tm-switch">
        <Switch label={t.plans} value={selected} items={[['plans', t.plans], ['wallet', t.wallet]]} change={next => {
          if (busy || next === selected || (next !== 'plans' && next !== 'wallet')) return;
          if (!preview) trackUiClick('pricing', 'switch_tab', { ...context, option_value: next });
          setTab(next);
          onTabChange?.(next);
        }} />
      </div>
      {selected === 'plans' && data?.config && <div className="tm-period">
        <Switch label={t.period} value={period} items={[['month', t.monthly], ['year', t.yearly]]}
          change={next => {
            if (next === period || (next !== 'month' && next !== 'year')) return;
            if (!preview) trackUiClick('pricing', 'switch_period', { ...context, billing_interval: next, option_value: next });
            setPeriod(next);
          }} />
      </div>}
    </div>
    {error && <div className="tm-error" role="status">
      <span>{t.unavailable}</span>
      <Button type="button" variant="plain" onClick={reload}>{t.refresh}</Button>
    </div>}
    {selected === 'plans' ? <Plans view={view} period={period} contact={contact} /> : children}
  </>;
}
