import { usePricingSurface } from '../store/usePricingSurface';
import { usePricingImpression } from '../tracking/usePricingImpression';
import { MembershipView } from '../components/billing/MembershipView';
import { apiFetch, productMediaUrl } from '../api/transport';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Tabs, TabsIndicator, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import snapshot from '../components/billing/go-pricing.json';
import { useEffect, useRef, useState } from 'react';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiInformationLine from 'open-design-ui/icons/information-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import { MAX_CUSTOM_RECHARGE_USD } from '@shared/prism-pricing';
import { type CheckoutIssue, type PendingRecharge, amounts as defaultAmounts, preview, usd, useBilling, useOffers } from '../components/billing/Billing';
import { external, getHost } from '../host';
import { localizedSpec, estimateUnit } from '../i18n/pricing';
import { rates, seedance26 } from '../components/billing/rates';
import { repeatTiers as defaultRepeatTiers } from '../components/billing/bonus';
import { trackUiClick } from '../tracking/tracert';
import { pricingAmount, pricingContext } from '../tracking/pricing';
import { useElementViewed } from '../tracking/useElementViewed';
import { LazyStyle } from '../components/common/LazyStyle';
import pricingCss from './pricing.css?inline';

const knownModels = new Set(snapshot.map(row => row.slug));

function ModelInfo({ slug, name, hint, preset }: {
  slug: string; name: string; hint: string; preset?: number;
}) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [viewed, setViewed] = useState(false);
  const visible = hover || focus;
  useEffect(() => {
    if (preview || !visible) return setViewed(false);
    const timer = window.setTimeout(() => setViewed(true), 500);
    return () => window.clearTimeout(timer);
  }, [visible]);
  useElementViewed(viewed && visible, slug, 'pricing', 'model_info', {
    model_slug: knownModels.has(slug) ? slug : 'other',
    placement: preset == null ? 'catalog' : 'preset',
    ...(preset != null ? { amount_usd: preset } : {}),
  });
  return <Button variant="plain" className="tv-info" aria-label={name + ' · ' + hint} data-icon-tooltip={hint}
    onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
    onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}>
    <RiInformationLine size={13} aria-hidden="true" />
  </Button>;
}

export default function PricingPage() {
  const {
    t: baseCopy, locale, busy, pending, checkout, signIn, wallet, workspaceId, signedIn,
    pendingRecharge, clearPendingRecharge, cmsConfig, cmsReady, refresh, refreshing, stale, issue,
  } = useBilling();
  const t = cmsConfig.copyOverrides ? { ...baseCopy, ...cmsConfig.copyOverrides } : baseCopy;
  const consoleMode = !preview && cmsConfig.checkoutMode === 'console';
  const presetAmounts = cmsConfig.presetsUsd.length > 0 ? cmsConfig.presetsUsd : defaultAmounts;
  const activeRepeatTiers = cmsConfig.repeatTiers.length > 0 ? cmsConfig.repeatTiers : defaultRepeatTiers;
  const firstInfo = t.firstInfo.replace('{percent}', String(cmsConfig.firstTopUpBonusPercent));
  const repeatThreshold = Math.min(...activeRepeatTiers.map(tier => tier.minimum));
  const minCustomUsd = cmsConfig.minCustomUsd;
  const largeAmountThresholdUsd = cmsConfig.largeAmountThresholdUsd;
  const [category, select] = useState('all');
  const [walletFocusSeq, setWalletFocusSeq] = useState(0);
  const focusWallet = () => setWalletFocusSeq(n => n + 1);
  const [editedAmount, setCustom] = useState<string>();
  const custom = editedAmount ?? String(minCustomUsd);
  const minimumLabel = t.min.replace('{minimum}', usd(minCustomUsd));
  const trimmedCustom = custom.trim();
  const wholeCustom = /^[1-9]\d*$/.test(trimmedCustom);
  const amount = wholeCustom ? Number(trimmedCustom) : Number.NaN;
  const forbidden = wallet?.canRecharge === false || issue === 'forbidden';
  const warning = issue ?? (forbidden ? 'forbidden' : undefined);
  const [failure, setFailure] = useState<{ source: number | 'custom' | 'login'; reason: CheckoutIssue }>();
  const accountNotice = useRef<HTMLDivElement>(null);
  const errorNotice = useRef<HTMLDivElement>(null);
  const submitted = useRef(false);
  const resumedRef = useRef<PendingRecharge | null>(null);
  const prefilledRef = useRef<PendingRecharge | null>(null);
  useEffect(() => {
    setFailure(undefined);
  }, [signedIn, workspaceId]);
  useEffect(() => {
    if (warning) setFailure(undefined);
  }, [warning]);
  useEffect(() => {
    if (busy) return;
    if (warning && submitted.current) accountNotice.current?.scrollIntoView({ block: 'nearest' });
    submitted.current = false;
  }, [busy, warning]);
  useEffect(() => {
    if (!failure) return;
    errorNotice.current?.scrollIntoView({ block: 'nearest' });
    if (failure.reason === 'workspaceRetry' || failure.reason === 'offerChanged') return;
    const timer = window.setTimeout(() => setFailure(undefined), 5000);
    return () => window.clearTimeout(timer);
  }, [failure]);

  async function startCheckout(source: number | 'custom', bonus?: number, overrideAmount?: number) {
    focusWallet();
    setFailure(undefined);
    submitted.current = true;
    const reason = source === 'custom'
      ? await checkout(overrideAmount ?? amount, 'custom', bonus)
      : await checkout(overrideAmount ?? source, 'preset', bonus);
    if (reason) setFailure({ source, reason });
  }

  function feedback(source: number | 'custom') {
    if (warning || failure?.source !== source) return null;
    return <div className="tv-checkout-error" ref={errorNotice} role="alert">
      <span>{t[failure.reason]}</span>
      <Button type="button" variant="plain" aria-label={t.dismiss}
        onClick={() => setFailure(undefined)}><RiCloseLine size={14} /></Button>
    </div>;
  }
  const disabled = busy || stale || forbidden || (signedIn && !wallet);
  const first = Boolean(wallet?.firstTopUp);
  const { repeat, bonusFor } = useOffers(wallet, {
    firstBonusPercent: cmsConfig.firstTopUpBonusPercent,
    repeatTiers: activeRepeatTiers,
  });
  const showOffers = preview || first || repeat;
  const max = first ? wallet?.firstRechargeMaxUsd : undefined;
  const nativeExternal = getHost().available(external);
  const pendingValid = Boolean(
    pendingRecharge &&
    signedIn &&
    wallet?.canRecharge &&
    !stale &&
    !warning &&
    !busy &&
    Date.now() < pendingRecharge.expiresAt &&
    pendingRecharge.amount >= minCustomUsd &&
    (max == null || pendingRecharge.amount <= max),
  );
  const resumeHandlersRef = useRef({ bonusFor, startCheckout, clearPendingRecharge });
  resumeHandlersRef.current = { bonusFor, startCheckout, clearPendingRecharge };
  useEffect(() => () => {
    // Clear stashed signed-out recharge intent when leaving /pricing so returning minutes later never auto-opens Stripe.
    resumeHandlersRef.current.clearPendingRecharge();
  }, []);
  useEffect(() => {
    if (!cmsReady || !pendingRecharge || !signedIn || !wallet?.canRecharge || stale || warning || busy) return;
    const { bonusFor: readBonus, startCheckout: launchCheckout, clearPendingRecharge: clearPending } = resumeHandlersRef.current;
    if (Date.now() >= pendingRecharge.expiresAt) {
      clearPending();
      return;
    }
    const exceedsMax = max != null && pendingRecharge.amount > max;
    if (pendingRecharge.amount < minCustomUsd || exceedsMax) {
      if (pendingRecharge.kind === 'custom') setCustom(String(pendingRecharge.amount));
      clearPending();
      return;
    }
    if (nativeExternal) {
      if (resumedRef.current === pendingRecharge) return;
      resumedRef.current = pendingRecharge;
      clearPending();
      if (pendingRecharge.kind === 'custom') setCustom(String(pendingRecharge.amount));
      const bonus = readBonus(pendingRecharge.amount);
      void launchCheckout(pendingRecharge.kind === 'custom' ? 'custom' : pendingRecharge.amount, bonus, pendingRecharge.amount);
      return;
    }
    if (pendingRecharge.kind === 'custom' && prefilledRef.current !== pendingRecharge) {
      prefilledRef.current = pendingRecharge;
      setCustom(String(pendingRecharge.amount));
    }
  }, [cmsReady, pendingRecharge, signedIn, wallet, stale, warning, busy, max, minCustomUsd, nativeExternal]);
  const aboveLimit = max != null && wholeCustom && amount > max;
  const valid = wholeCustom && amount >= minCustomUsd && amount <= MAX_CUSTOM_RECHARGE_USD && !aboveLimit;
  const topUpLabel = (value: number) => consoleMode ? t.openRecharge : t.topUpAmount.replace('{amount}', usd(value));
  const opening = signedIn ? t.opening : t.openingLogin;
  const customBonus = valid ? bonusFor(amount) : undefined;
  const context = pricingContext(signedIn, stale ? undefined : wallet);
  const blockedReason = forbidden ? 'no_permission' : stale ? 'unavailable' : null;
  const walletVisible = usePricingSurface() === 'wallet' && !preview;
  const walletHeading = useRef<HTMLDivElement>(null);
  usePricingImpression(walletHeading, 'wallet', walletVisible ? workspaceId ?? 'guest' : undefined, { signed_in: signedIn });
  usePricingImpression(accountNotice, 'recharge_blocked',
    walletVisible && signedIn && blockedReason && failure?.source !== 'login'
      ? JSON.stringify([workspaceId, blockedReason]) : undefined,
    { ...context, reason: blockedReason });
  const dirty = useRef(false);
  function commitCustomAmount() {
    if (preview || !dirty.current) return;
    dirty.current = false;
    trackUiClick('pricing', 'custom_amount', {
      ...context,
      validation: valid ? 'valid' : aboveLimit ? 'above_limit'
        : wholeCustom && amount < minCustomUsd ? 'below_minimum' : 'invalid',
      ...(valid ? pricingAmount('custom', amount, customBonus) : {}),
    });
  }
  const customTotal = amount + (customBonus ?? 0) / 100;
  const [catalog, setCatalog] = useState(snapshot);
  useEffect(() => {
    const controller = new AbortController();
    apiFetch('/pricing/go', { signal: controller.signal })
      .then(res => res.ok ? res.json() : null)
      .then(rows => { if (Array.isArray(rows) && rows.length) setCatalog(rows); })
      .catch(() => { /* fail-open: retain the bundled catalog when the remote catalog is unavailable. */ });
    return () => controller.abort();
  }, []);
  const baseRates = cmsConfig.featuredRates?.length ? cmsConfig.featuredRates : rates;
  // A CMS card selection can omit videos that are still listed in the catalog.
  const extraClips = rates
    .filter(m => m.unit === 'clip' && !baseRates.some(rate => rate.slug === m.slug))
    .map(m => ({ ...m, featured: false }));
  const formatMicros = (value: number) => '$' + (value / 1e6).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 6 });
  const models = [...baseRates, ...extraClips].map(model => {
    const baseSetting = model.settings[0];
    const cmsMicros = model.unit === 'image' ? cmsConfig.modelMicrosBySlug[model.slug] : undefined;
    const label = baseSetting.label;
    const micros = typeof cmsMicros === 'number' && cmsMicros > 0 ? cmsMicros : baseSetting.micros;
    const cost = micros ? formatMicros(micros) : t.tokens;
    const output = (total: number) => micros
      ? Math.floor(Math.round(total * 100) * 10000 / micros).toLocaleString(locale)
      : t.request;
    const spec = localizedSpec(label, locale);
    const price = model.unit === 'request' ? cost : cost + ' / ' + (model.unit === 'clip' ? t.clip : t.image);
    const seconds = 'durationSeconds' in baseSetting ? baseSetting.durationSeconds : undefined;
    const perSecond = typeof seconds === 'number' && seconds > 0 && micros ? ' · ' + formatMicros(micros / seconds) + ' / ' + t.sec : '';
    return { ...model, label: spec, micros, cost, output, hint: spec + perSecond + ' · ' + price };
  });

  const cards = models.filter(m => m.featured && m.unit !== 'request');
  const launchClip = cards.find(m => m.name === seedance26.name && m.unit === 'clip');
  const sampleClip = launchClip ?? cards.find(m => m.slug === 'doubao-seedance-2-5-260628');
  const examples = cards.filter(m => m === sampleClip || m.slug === 'magi-2' || m.slug === 'nano-banana-3');
  const groups = [
    ['all', t.all], ['video', t.video], ['image', t.picture],
    ['audio', t.audio], ['3d', '3D'],
  ];
  const units: Record<string, string> = {
    sec: t.sec, img: t.image, '1M vid': t.vid, '1K chars': t.chars,
    'audio min': t.minute, gen: t.generation, credit: 'ElevenLabs credit',
  };
  const media = catalog.filter(row => row.type !== 'llm').map(row => {
    const model = row.type === 'video' && row.name === launchClip?.name ? launchClip : models.find(m => m.slug === row.slug);
    const name = model?.name ?? row.name;
    // The per-clip estimate uses the same setting as the cards. A raw token or
    // per-second rate cannot be relabelled as a clip if the setting is missing.
    const clip = row.type === 'video' && model?.unit === 'clip' && model.micros ? model : undefined;
    const cost = row.type === 'video'
      ? (clip ? clip.cost + ' / ' + t.clip : '—')
      : row.price.replace(/\s*\/\s*(.+)$/, (_, unit) => ' / ' + (units[unit] ?? unit));
    const label = model && model.unit !== 'request'
      ? model.hint
      : row.provider + ' · ' + row.name;
    return { name, cost, label, slug: row.slug, unit: row.type, provider: row.provider,
      icon: model ? productMediaUrl(`/model-icons/${model.icon}.svg`) : productMediaUrl(row.icon) };
  });
  const families = ['Seedance', 'MAGI', 'HappyWan', 'Wan', 'Kling', 'Nano Banana', 'GPT Image', 'Seedream'];
  const rank = (name: string) => families.findIndex(family => name.startsWith(family));
  const order = (unit: string) => groups.findIndex(([key]) => key === unit);
  media.sort((a, b) => order(a.unit) - order(b.unit) || rank(a.name) - rank(b.name) ||
    a.provider.localeCompare(b.provider) || b.name.split(' ')[0].localeCompare(a.name.split(' ')[0]));
  // The price reference may arrive before the model directory refreshes.
  if (launchClip?.micros && !media.some(row => row.slug === launchClip.slug || row.name === launchClip.name)) {
    media.unshift({ name: launchClip.name, slug: launchClip.slug, unit: 'video', provider: 'ByteDance',
      icon: productMediaUrl(`/model-icons/${launchClip.icon}.svg`), cost: launchClip.cost + ' / ' + t.clip, label: launchClip.hint });
  }
  function salesContact(source: 'membership' | 'topup') {
    const membership = source === 'membership';
    const large = !membership && valid && amount >= largeAmountThresholdUsd;
    return <div className="tv-sales" data-large={large}>
      {membership ? t.higherUsage : t.sales.replace('{threshold}', usd(largeAmountThresholdUsd))}
      <a onClick={() => {
        if (!preview) trackUiClick('pricing', 'contact_sales', membership
          ? { signed_in: signedIn, placement: 'membership' }
          : { ...context, large_amount: large });
      }} target="_blank" rel="noopener noreferrer" href={`mailto:${cmsConfig.salesContactEmail}?subject=OpenTV%20team%20purchase`}>
        {membership ? t.contactUs : t.contact} ↗
      </a>
    </div>;
  }
  return <section className="tv-pricing">
    <LazyStyle id="pricing" css={pricingCss} />
    <MembershipView
      busy={signedIn && pending !== undefined}
      walletFocusSeq={walletFocusSeq}
      onTabChange={next => {
        setFailure(undefined);
        if (next === 'plans') clearPendingRecharge();
      }}
      contact={salesContact('membership')}
    >
    <div className="tv-title" ref={walletHeading}>
      <div className="tv-title-heading">
        <h1>{t.title}</h1>
        <Button type="button" variant="plain" className="tv-info tv-expiry" aria-label={t.expiry} data-icon-tooltip={t.expiry}>
          <RiInformationLine size={16} aria-hidden="true" />
        </Button>
      </div>
      <div className="tv-wallet">
        {signedIn ? <div className="tv-wallet-actions">
          <strong aria-live="polite">{t.balance} · {wallet ? '$' + (wallet.balanceCents / 100).toFixed(2) : '—'}</strong>
          <span role="img" tabIndex={0} aria-label={t.balanceHint} data-icon-tooltip={t.balanceHint}>
            <RiInformationLine size={14} aria-hidden="true" />
          </span>
          {!preview && <Button
            variant="ghost" size="xs" type="button" aria-label={t.refresh}
            icon={<RiRefreshLine size={16} aria-hidden="true" />}
            className="tv-refresh" loading={refreshing} disabled={busy || refreshing}
            onClick={() => {
              focusWallet();
              setFailure(undefined);
              trackUiClick('pricing', 'refresh_balance', context);
              refresh();
            }}
          />}
        </div> : <span>{t.signIn}</span>}
      </div>
    </div>
    {signedIn && warning && <div className="tv-warning" role="status" ref={accountNotice}>
      {failure?.source === 'login' ? t.loginFailed : t[warning]}
      {warning === 'expired' && <Button type="button" variant="plain" disabled={busy}
        onClick={async () => {
          focusWallet();
          setFailure(undefined);
          const reason = await signIn('login');
          if (reason) setFailure({ source: 'login', reason });
        }}>{pending === 'login' ? t.openingLogin : t.loginAgain}</Button>}
    </div>}
    {!nativeExternal && pendingValid && pendingRecharge && (
      <div className="tv-resume-banner" role="status" data-testid="pricing-resume-banner">
        <span>{t.resumePrompt.replace('{amount}', usd(pendingRecharge.amount))}</span>
        <div className="tv-resume-actions">
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={disabled}
            onClick={() => {
              const resumed = pendingRecharge;
              clearPendingRecharge();
              if (Date.now() >= resumed.expiresAt) return;
              const bonus = bonusFor(resumed.amount);
              void startCheckout(resumed.kind === 'custom' ? 'custom' : resumed.amount, bonus, resumed.amount);
            }}
          >
            {t.resumeAction.replace('{amount}', usd(pendingRecharge.amount))}
          </Button>
          <Button
            type="button"
            variant="plain"
            aria-label={t.dismiss}
            onClick={clearPendingRecharge}
          >
            <RiCloseLine size={14} />
          </Button>
        </div>
      </div>
    )}
    <p>{preview ? t.scope : consoleMode ? t.checkoutInfo : t.directCheckoutInfo}
      {first && (' ' + firstInfo)}
      {repeat && (' ' + t.repeatInfo)}
    </p>
    {repeat && (
      <ul className="tv-tiers">
        {activeRepeatTiers.map(({ minimum, percent }) => (
          <li key={minimum}>{t.repeatTier.replace('{amount}', usd(minimum)).replace('{percent}', String(percent))}</li>
        ))}
      </ul>
    )}
    <div className="tv-packs">
      {presetAmounts.map(n => {
        const bonus = bonusFor(n);
        const total = n + (bonus ?? 0) / 100;
        return <article key={n}>
          <div className="tv-pack-price">
            <h2>{usd(n)}</h2>
            {showOffers && !!bonus && (
              <span className="tv-bonus">+{usd(bonus / 100)} {first ? t.first : t.repeat}</span>
            )}
          </div>
          {showOffers && !(max != null && n > max) && <div>{signedIn && bonus != null ? (t.receive + ' ') + usd(total) : t.before}</div>}
          <div className="tv-estimates">
            {cards.map(m => <div key={m.slug} data-unit={m.unit}>
              <img src={productMediaUrl(`/model-icons/${m.icon}.svg`)} alt="" />
              <span>{m.name}</span>
              <ModelInfo slug={m.slug} preset={n} name={m.name} hint={m.hint} />
              <b>{m.output(total)}{estimateUnit(locale, m.unit, t.clip, t.image)}</b>
            </div>)}
          </div>
          <Button variant="primary" size="lg" className="tv-pay" aria-busy={pending === n}
            disabled={disabled || (max != null && n > max)} onClick={() => startCheckout(n, bonus)}>
            {pending === n ? opening : max != null && n > max ? t.above : topUpLabel(n)}</Button>
          {feedback(n)}
        </article>;
      })}
    </div>
    <form className="tv-custom" onSubmit={e => {
      e.preventDefault();
      commitCustomAmount();
      if (valid && !disabled) void startCheckout('custom', customBonus);
    }}>
      <div className="tv-custom-heading">
        <label htmlFor="tv-amount">{t.custom}</label>
        <span id="tv-min" aria-live="polite">{aboveLimit ? (t.cap + ' ') + usd(max) :
          !valid ? t.invalid.replace('{minimum}', usd(minCustomUsd)) :
          !signedIn ? (preview ? t.bonusLogin : minimumLabel) :
          first ? t.firstCustom :
          customBonus ? (t.repeatCustom + ' ') + usd(customBonus / 100) :
          repeat ? t.threshold.replace('{threshold}', usd(repeatThreshold)) : minimumLabel}</span>
      </div>
      $
      <Input id="tv-amount" size="large" className="tv-custom-amount" placeholder={minimumLabel} inputMode="numeric" value={custom} aria-invalid={!valid} readOnly={pending === 'custom'}
        onChange={e => {
          focusWallet();
          if (failure?.source === 'custom') setFailure(undefined);
          dirty.current = true;
          setCustom(e.target.value);
        }}
        onBlur={commitCustomAmount} aria-describedby="tv-min" />
      {valid && examples.length > 0 && <output className="tv-examples" htmlFor="tv-amount">
        {examples.map(m => <span key={m.slug} title={m.label + ' · ' + m.cost}>
          <RiCheckLine size={14} aria-hidden="true" />
          <b>{t.approx} {m.output(customTotal)} {m.unit === 'clip' ? t.clips : t.images}</b>
          <img src={productMediaUrl(`/model-icons/${m.icon}.svg`)} alt="" />{m.name}
        </span>)}
      </output>}
      <Button type="submit" variant="primary" size="lg" className="tv-pay" aria-busy={pending === 'custom'} disabled={!valid || disabled}>
        {pending === 'custom' ? opening : consoleMode ? t.openRecharge : valid ? topUpLabel(amount) : t.pay}</Button>
      {feedback('custom')}
    </form>
    {salesContact('topup')}
    <h2>{t.rates}</h2>
    <Tabs variant="pill" size="sm" className="tv-categories otv-od-tabs-scroll"
      value={category} onValueChange={value => {
        const key = String(value);
        if (key === category) return;
        if (!preview) trackUiClick('pricing', 'model_category', { option_value: key });
        select(key);
      }}>
      <TabsList aria-label={t.categories}>
        <TabsIndicator />
        {groups.map(([key, title]) => (
          <TabsTrigger key={key} value={key}>
            <span>{title}</span>
            <span className="otv-pill-count">{media.filter(m => key === 'all' || m.unit === key).length}</span>
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
    <div className="tv-rates">
      <table>
        <thead><tr><th>{t.model}</th><th>{t.price}</th></tr></thead>
        <tbody>{media.filter(m => category === 'all' || category === m.unit).map(m => <tr key={m.slug}>
          <td><img src={m.icon} alt="" loading="lazy" referrerPolicy="no-referrer"
            onError={event => { event.currentTarget.style.visibility = 'hidden'; }} />
            <span className="tv-model-name">{m.name}</span>
            <ModelInfo slug={m.slug} name={m.name} hint={m.label} />
          </td>
          <td>{m.cost}</td>
        </tr>)}</tbody>
      </table>
    </div>
    </MembershipView>
  </section>;
}
